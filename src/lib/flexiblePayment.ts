import {
  ApprovalRequest,
  BankTransaction,
  Citizen,
  FinanceRecord,
  FlexiblePaymentMethod,
  RegistryMeta,
} from '../types/civic';
import {
  getBankAccountLimits,
  getCardLimits,
  isQuickPayNetworkEligible,
} from './bankLimits';
import {
  CARD_PIN_REQUIRED_THRESHOLD_PCT,
  calculateCardPaymentTax,
  getCardVerificationRequirement,
} from './bankEconomics';
import { verifySecret } from './security';
import { generateBankTxId, generateDocId, ionToEmr } from './currency';
import { queueCardCashbackIfEligible } from './cardRewards';

export type PaymentSourceMode =
  | 'own_bank'
  | 'cash'
  | 'mat_vault'
  | 'quick_pay'
  | 'charge_card'
  | 'payment_number';

export type CitizenDefaultPayMethod =
  | 'own_bank'
  | 'mat_vault'
  | 'quick_pay'
  | 'charge_card'
  | 'payment_number';

export const CITIZEN_DEFAULT_PAY_METHOD_LABELS: Record<CitizenDefaultPayMethod, string> = {
  own_bank: 'Bank Account',
  mat_vault: 'MAT Vault',
  quick_pay: 'Quick Pay (Q Pay)',
  charge_card: 'Charge Card',
  payment_number: 'Payment Number (Pay #)',
};

export function resolveCitizenDefaultBank(
  banks: FinanceRecord[],
  citizen?: Citizen | null
): FinanceRecord | undefined {
  if (banks.length === 0) return undefined;
  if (citizen?.defaultBankAccountId) {
    const chosen = banks.find((b) => b.id === citizen.defaultBankAccountId);
    if (chosen) return chosen;
  }
  return banks.find((b) => b.isDefaultUsernameReceive) || banks[0];
}

export function resolveCitizenDefaultPayMethod(
  citizen: Citizen | null | undefined,
  options: {
    allowCash?: boolean;
    allowMatVault?: boolean;
    allowAgentPos?: boolean;
    fallback?: PaymentSourceMode;
  }
): PaymentSourceMode {
  const pref = citizen?.defaultPayMethod;
  const fallback = options.fallback ?? (options.allowCash ? 'cash' : 'own_bank');
  if (!pref) return fallback;
  if (pref === 'own_bank') return 'own_bank';
  if (pref === 'mat_vault') return options.allowMatVault ? 'mat_vault' : fallback;
  if (pref === 'quick_pay' || pref === 'charge_card' || pref === 'payment_number') {
    return options.allowAgentPos ? pref : fallback;
  }
  return fallback;
}

export type PriorityTierChoice = 'Standard' | 'Express' | 'Urgent' | 'Custom';

export const PRIORITY_PRESETS: {
  tier: PriorityTierChoice;
  label: string;
  feeIon: number;
  desc: string;
}[] = [
  { tier: 'Standard', label: 'Standard', feeIon: 0, desc: 'Normal chronological queue' },
  { tier: 'Express', label: 'Express Priority', feeIon: 25, desc: 'Stays above Standard docs' },
  { tier: 'Urgent', label: 'Urgent Top-Tier', feeIon: 75, desc: 'Top-of-queue expedited review' },
  { tier: 'Custom', label: 'Custom Boost Bid', feeIon: 100, desc: 'Pay more to sit highest on list' },
];

export function sortApprovalsByPriority<T extends ApprovalRequest>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const aPending = a.status === 'Pending' ? 0 : 1;
    const bPending = b.status === 'Pending' ? 0 : 1;
    if (aPending !== bPending) return aPending - bPending;

    const aFee = Number(a.priorityFeeIon ?? (a.isPriority ? 25 : 0));
    const bFee = Number(b.priorityFeeIon ?? (b.isPriority ? 25 : 0));
    if (aFee !== bFee) return bFee - aFee;

    const aPrio = a.isPriority ? 1 : 0;
    const bPrio = b.isPriority ? 1 : 0;
    if (aPrio !== bPrio) return bPrio - aPrio;

    return b.id.localeCompare(a.id);
  });
}

export interface FlexibleChargeSelection {
  mode: PaymentSourceMode;
  bankId?: string;
  enteredPin?: string;
  // Agent / Gov Checkout POS fields
  quickPayCode?: string;
  cardNumber?: string;
  cardExp?: string;
  cardPin?: string;
  chargeCardPaymentTax?: boolean;
  paymentRequestDocId?: string;
}

export interface PreparedPaymentPlan {
  ok: boolean;
  error?: string;
  paymentChoice: FlexiblePaymentMethod;
  amountEmr: number;
  customerTotalEmr: number;
  cardTaxEmr: number;
  cardTaxPaidBy: 'Free' | 'Customer' | 'Merchant';
  amountIon: number;
  payerCitizen?: Citizen;
  payerBank?: FinanceRecord;
  payerCard?: FinanceRecord;
  quickPayRecord?: FinanceRecord;
  paymentRequestRecord?: FinanceRecord;
  payerLabel: string;
  methodLabel: string;
  needsVerification: boolean;
  verificationMode: 'none' | 'bank_pin' | 'card_pin';
  expectedPinHash?: string;
}

function normalizeDigits(raw?: string): string {
  return (raw || '').replace(/\D/g, '');
}

export function validateFlexiblePaymentPlan(params: {
  selection: FlexibleChargeSelection;
  subjectCitizen: Citizen;
  amountEmr: number;
  amountIon: number;
  bankAccounts: FinanceRecord[];
  allowCash?: boolean;
  allowMatVault?: boolean;
  allowAgentPos?: boolean;
  skipLimitCheckForTaxOrBill?: boolean;
  citizens?: Citizen[];
  bankCards?: FinanceRecord[];
  quickPayCodes?: FinanceRecord[];
  paymentRequests?: FinanceRecord[];
}): PreparedPaymentPlan {
  const {
    selection,
    subjectCitizen,
    amountEmr,
    amountIon,
    bankAccounts,
    allowCash = false,
    allowMatVault = false,
    allowAgentPos = false,
    skipLimitCheckForTaxOrBill = false,
    citizens = [],
    bankCards = [],
    quickPayCodes = [],
    paymentRequests = [],
  } = params;

  const myBanks = bankAccounts.filter(
    (b) => b.citizenDocId === subjectCitizen.docId && (b.status || 'Active') === 'Active'
  );

  // ---------------------------------------------------------------------------
  // 1. Cash at Counter / Shop
  // ---------------------------------------------------------------------------
  if (selection.mode === 'cash') {
    if (!allowCash) {
      return {
        ok: false,
        error: 'Cash counter payment is only available at an Agent Shop or Doc Office.',
        paymentChoice: 'Cash',
        amountEmr,
        customerTotalEmr: amountEmr,
        cardTaxEmr: 0,
        cardTaxPaidBy: 'Free',
        amountIon,
        payerCitizen: subjectCitizen,
        payerLabel: `${subjectCitizen.username} (Cash)`,
        methodLabel: 'Cash at Counter',
        needsVerification: false,
        verificationMode: 'none',
      };
    }
    return {
      ok: true,
      paymentChoice: 'Cash',
      amountEmr,
      customerTotalEmr: amountEmr,
      cardTaxEmr: 0,
      cardTaxPaidBy: 'Free',
      amountIon,
      payerCitizen: subjectCitizen,
      payerLabel: `${subjectCitizen.username} (${subjectCitizen.docId})`.slice(0, 120),
      methodLabel: 'Cash (Agent / Counter)',
      needsVerification: false,
      verificationMode: 'none',
    };
  }

  // ---------------------------------------------------------------------------
  // 2. Quick Pay (Tap Code POS — Direct to Gov Treasury)
  // ---------------------------------------------------------------------------
  if (selection.mode === 'quick_pay') {
    const failQp = (error: string): PreparedPaymentPlan => ({
      ok: false,
      error,
      paymentChoice: 'DebitCard',
      amountEmr,
      customerTotalEmr: amountEmr,
      cardTaxEmr: 0,
      cardTaxPaidBy: 'Free',
      amountIon,
      payerCitizen: subjectCitizen,
      payerLabel: `${subjectCitizen.username} (Quick Pay)`,
      methodLabel: 'Quick Pay (POS)',
      needsVerification: false,
      verificationMode: 'none',
    });

    if (!allowAgentPos) {
      return failQp('Quick Pay POS receiving is only available for Agent & Operator checkouts.');
    }

    const cleanCode = normalizeDigits(selection.quickPayCode);
    if (cleanCode.length < 6) {
      return failQp('Enter the customer’s 6–8 digit Quick Pay tap code.');
    }

    const qp = quickPayCodes.find((q) => q.quickPayCode === cleanCode);
    if (!qp) {
      return failQp('No matching Quick Pay code found. Check the 6–8 digit code.');
    }
    if (qp.status !== 'Active') {
      return failQp(`This Quick Pay code is ${qp.status} and cannot be charged.`);
    }

    const customer = citizens.find((c) => c.docId === qp.citizenDocId) || subjectCitizen;
    const card = qp.cardId ? bankCards.find((c) => c.id === qp.cardId) || undefined : undefined;
    const customerBank =
      bankAccounts.find((b) => b.id === qp.bankAccountId) ||
      (card ? bankAccounts.find((b) => b.id === card.bankAccountId) : undefined);

    if (!card || card.status !== 'Active' || !isQuickPayNetworkEligible(card)) {
      return failQp(
        'Declined — Quick Pay (Q Pay) is strictly available on active Visa and Mastercard cards only.'
      );
    }

    const cardLimits = getCardLimits(card);
    if (!cardLimits.quickPayEnabled) {
      return failQp(
        `Declined — Quick Pay is disabled on ${card.cardNetwork} •••• ${card.cardLast4}. Customer must enable Q Pay in Bank App.`
      );
    }

    const effectiveQPayCapEmr =
      qp.maxAmountEmr && qp.maxAmountEmr > 0
        ? Math.min(qp.maxAmountEmr, cardLimits.quickPayLimitEmr)
        : cardLimits.quickPayLimitEmr;

    const taxCalc = calculateCardPaymentTax(
      amountEmr,
      card.cardNetwork,
      Boolean(selection.chargeCardPaymentTax)
    );
    const customerChargeEmr = taxCalc.customerTotalEmr;

    if (customerChargeEmr > effectiveQPayCapEmr) {
      return failQp(
        `Charge (${customerChargeEmr.toLocaleString()} EMR) exceeds card Quick Pay limit of ${effectiveQPayCapEmr.toLocaleString()} EMR.`
      );
    }
    if (customerChargeEmr > cardLimits.transactionLimitEmr) {
      return failQp(
        `Charge exceeds card Transaction Limit (${cardLimits.transactionLimitEmr.toLocaleString()} EMR).`
      );
    }

    if (card.cardType === 'Credit') {
      const avail = Math.max(0, cardLimits.bankSpendingLimitEmr - (card.creditUsedEmr ?? 0));
      if (customerChargeEmr > avail) {
        return failQp(
          `Declined — exceeds customer's available card credit (${avail.toLocaleString()} EMR).`
        );
      }
    } else {
      if (!customerBank) {
        return failQp('Linked customer bank account not found.');
      }
      if ((customerBank.emeraldBalance ?? 0) < customerChargeEmr) {
        return failQp(
          `Declined — insufficient customer bank balance (${(customerBank.emeraldBalance ?? 0).toLocaleString()} EMR available).`
        );
      }
    }

    return {
      ok: true,
      paymentChoice: card.cardType === 'Credit' ? 'CreditCard' : 'DebitCard',
      amountEmr,
      customerTotalEmr: customerChargeEmr,
      cardTaxEmr: taxCalc.cardTaxEmr,
      cardTaxPaidBy: taxCalc.paidBy,
      amountIon,
      payerCitizen: customer,
      payerBank: customerBank,
      payerCard: card,
      quickPayRecord: qp,
      payerLabel: `${customer.username} · Quick Pay ${card.cardNetwork} •••• ${card.cardLast4}`.slice(
        0,
        120
      ),
      methodLabel: `Quick Pay (${qp.codeType}) · ${card.cardNetwork} •••• ${card.cardLast4}`,
      needsVerification: false,
      verificationMode: 'none',
    };
  }

  // ---------------------------------------------------------------------------
  // 3. Charge Card POS (Card Number + Tiered EXP + Tiered Card PIN)
  // ---------------------------------------------------------------------------
  if (selection.mode === 'charge_card') {
    const failCard = (error: string): PreparedPaymentPlan => ({
      ok: false,
      error,
      paymentChoice: 'DebitCard',
      amountEmr,
      customerTotalEmr: amountEmr,
      cardTaxEmr: 0,
      cardTaxPaidBy: 'Free',
      amountIon,
      payerCitizen: subjectCitizen,
      payerLabel: `${subjectCitizen.username} (Card POS)`,
      methodLabel: 'Charge Card (POS)',
      needsVerification: false,
      verificationMode: 'none',
    });

    if (!allowAgentPos) {
      return failCard('Card POS charging is only available for Agent & Operator checkouts.');
    }

    const digits = normalizeDigits(selection.cardNumber);
    if (digits.length < 12) {
      return failCard('Enter the customer’s 16-digit Debit or Credit Card number.');
    }

    const card = bankCards.find((c) => normalizeDigits(c.cardNumber) === digits);
    if (!card) {
      return failCard('No card matched that Card Number. Check the 16-digit card number.');
    }
    if (card.status !== 'Active') {
      return failCard(`Card ${card.docId} is ${card.status} and cannot be charged.`);
    }

    const customer = citizens.find((c) => c.docId === card.citizenDocId) || subjectCitizen;
    const linkedBank =
      bankAccounts.find((b) => b.id === card.bankAccountId) ||
      bankAccounts.find((b) => b.docId === card.bankDocId);

    const cardLimits = getCardLimits(card);
    const taxCalc = calculateCardPaymentTax(
      amountEmr,
      card.cardNetwork,
      Boolean(selection.chargeCardPaymentTax)
    );
    const customerChargeEmr = taxCalc.customerTotalEmr;

    if (customerChargeEmr > cardLimits.transactionLimitEmr) {
      return failCard(
        `Declined — total (${customerChargeEmr.toLocaleString()} EMR) exceeds card Transaction Limit (${cardLimits.transactionLimitEmr.toLocaleString()} EMR).`
      );
    }

    let remainingLimitEmr = 0;
    if (card.cardType === 'Credit') {
      remainingLimitEmr = Math.max(
        0,
        cardLimits.bankSpendingLimitEmr - (card.creditUsedEmr ?? 0)
      );
    } else {
      if (!linkedBank) {
        return failCard('Card linked bank account not found.');
      }
      remainingLimitEmr = Math.min(
        Math.max(0, linkedBank.emeraldBalance ?? 0),
        cardLimits.transactionLimitEmr
      );
    }

    if (customerChargeEmr > remainingLimitEmr) {
      return failCard(
        `Declined — total (${customerChargeEmr.toLocaleString()} EMR) exceeds remaining card limit (${remainingLimitEmr.toLocaleString()} EMR).`
      );
    }

    const authCheck = getCardVerificationRequirement(card, customerChargeEmr);
    if (authCheck.requiresExp) {
      const expClean = (selection.cardExp || '').trim().toLowerCase();
      const expectedExp = (card.cardExpiry || '').trim().toLowerCase();
      if (expClean.length < 4 || expClean !== expectedExp) {
        return failCard(
          `Charge is ${authCheck.pctOfLimit}% of limit (≥ ${authCheck.expThresholdPct}%). Enter valid card EXP (MM/YY) to authorize.`
        );
      }
    }

    if (authCheck.requiresPin && (!card.cardPinSet || !card.cardPinHash)) {
      return failCard(
        `Charge is ${authCheck.pctOfLimit}% of limit (≥ ${CARD_PIN_REQUIRED_THRESHOLD_PCT}%). Customer Card PIN is required, but none is set.`
      );
    }

    return {
      ok: true,
      paymentChoice: card.cardType === 'Credit' ? 'CreditCard' : 'DebitCard',
      amountEmr,
      customerTotalEmr: customerChargeEmr,
      cardTaxEmr: taxCalc.cardTaxEmr,
      cardTaxPaidBy: taxCalc.paidBy,
      amountIon,
      payerCitizen: customer,
      payerBank: linkedBank,
      payerCard: card,
      payerLabel: `${customer.username} · ${card.cardNetwork} •••• ${card.cardLast4}`.slice(
        0,
        120
      ),
      methodLabel: `${card.cardNetwork} ${card.cardType} •••• ${card.cardLast4}`,
      needsVerification: authCheck.requiresPin,
      verificationMode: authCheck.requiresPin ? 'card_pin' : 'none',
      expectedPinHash: authCheck.requiresPin ? card.cardPinHash : undefined,
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Payment Number / Dynamic UPI QR (Direct to Gov Treasury)
  // ---------------------------------------------------------------------------
  if (selection.mode === 'payment_number') {
    const failPn = (error: string): PreparedPaymentPlan => ({
      ok: false,
      error,
      paymentChoice: 'Online',
      amountEmr,
      customerTotalEmr: amountEmr,
      cardTaxEmr: 0,
      cardTaxPaidBy: 'Free',
      amountIon,
      payerCitizen: subjectCitizen,
      payerLabel: `${subjectCitizen.username} (Payment #)`,
      methodLabel: 'Payment Number / UPI Request',
      needsVerification: false,
      verificationMode: 'none',
    });

    if (!allowAgentPos) {
      return failPn('POS Payment Number checkout is only available to Agents & Government operators.');
    }

    const query = (selection.paymentRequestDocId || '').trim();
    const queryLower = query.toLowerCase();
    const queryDigits = normalizeDigits(query);

    const pr = query
      ? paymentRequests.find(
          (r) =>
            r.id === query ||
            r.docId.toLowerCase() === queryLower ||
            (queryDigits.length >= 6 && normalizeDigits(r.paymentNumber) === queryDigits)
        )
      : undefined;

    if (!pr) {
      return failPn(
        'Generate a Checkout Payment Number (or enter an existing Paid Payment Number) first.'
      );
    }

    if (pr.status !== 'Paid') {
      return failPn(
        `Payment # ${pr.paymentNumber || pr.docId} is ${pr.status}. Wait for the customer to pay ${
          (pr.amountEmr ?? amountEmr).toLocaleString()
        } EMR in Civic Bank Pay → Pay #.`
      );
    }

    if ((pr.amountEmr ?? 0) + 0.001 < amountEmr) {
      return failPn(
        `Paid amount (${(pr.amountEmr ?? 0).toLocaleString()} EMR) is less than the order total (${amountEmr.toLocaleString()} EMR). Generate a new Payment Number for the full amount.`
      );
    }

    const paidByCitizen =
      (pr.paidByCitizenDocId &&
        citizens.find((c) => c.docId === pr.paidByCitizenDocId)) ||
      subjectCitizen;
    const paidByBank = pr.paidByBankDocId
      ? bankAccounts.find((b) => b.docId === pr.paidByBankDocId)
      : undefined;
    const paidByCard =
      pr.paidByCardLast4 && pr.paidByCitizenDocId
        ? bankCards.find(
            (c) =>
              c.citizenDocId === pr.paidByCitizenDocId &&
              c.cardLast4 === pr.paidByCardLast4 &&
              c.cardType === 'Credit'
          )
        : undefined;

    return {
      ok: true,
      paymentChoice: 'Online',
      amountEmr,
      customerTotalEmr: pr.amountEmr ?? amountEmr,
      cardTaxEmr: 0,
      cardTaxPaidBy: 'Free',
      amountIon,
      payerCitizen: paidByCitizen,
      payerBank: paidByBank,
      payerCard: paidByCard,
      paymentRequestRecord: pr,
      payerLabel: `${pr.paidByName || paidByCitizen.username} (Pay # ${pr.paymentNumber || pr.docId})`.slice(
        0,
        120
      ),
      methodLabel: `Payment # ${pr.paymentNumber || pr.docId} (${pr.paidMethod || 'Online'})`,
      needsVerification: false,
      verificationMode: 'none',
    };
  }

  // ---------------------------------------------------------------------------
  // 5. MAT Vault
  // ---------------------------------------------------------------------------
  if (selection.mode === 'mat_vault') {
    const bank =
      myBanks.find((b) => b.id === selection.bankId) ||
      resolveCitizenDefaultBank(myBanks, subjectCitizen);
    if (!allowMatVault) {
      return {
        ok: false,
        error: 'MAT Vault payment is not enabled for this action.',
        paymentChoice: 'MATVault',
        amountEmr,
        customerTotalEmr: amountEmr,
        cardTaxEmr: 0,
        cardTaxPaidBy: 'Free',
        amountIon,
        payerCitizen: subjectCitizen,
        payerLabel: subjectCitizen.username,
        methodLabel: 'MAT Vault',
        needsVerification: false,
        verificationMode: 'none',
      };
    }
    if (bank && amountIon > 0 && (bank.matVaultIon ?? 0) < amountIon) {
      return {
        ok: false,
        error: `Insufficient MAT Vault in ${bank.docId} (need ${amountIon} ION).`,
        paymentChoice: 'MATVault',
        amountEmr,
        customerTotalEmr: amountEmr,
        cardTaxEmr: 0,
        cardTaxPaidBy: 'Free',
        amountIon,
        payerCitizen: subjectCitizen,
        payerBank: bank,
        payerLabel: `${subjectCitizen.username} · ${bank.docId}`.slice(0, 120),
        methodLabel: 'MAT Vault',
        needsVerification: false,
        verificationMode: 'none',
      };
    }
    return {
      ok: true,
      paymentChoice: 'MATVault',
      amountEmr,
      customerTotalEmr: amountEmr,
      cardTaxEmr: 0,
      cardTaxPaidBy: 'Free',
      amountIon,
      payerCitizen: subjectCitizen,
      payerBank: bank,
      payerLabel: (
        bank ? `${subjectCitizen.username} · ${bank.docId}` : `${subjectCitizen.username} (MAT)`
      ).slice(0, 120),
      methodLabel: 'MAT Materials',
      needsVerification: Boolean(bank?.upiPinSet && bank?.upiPinHash),
      verificationMode: bank?.upiPinSet && bank?.upiPinHash ? 'bank_pin' : 'none',
      expectedPinHash: bank?.upiPinSet ? bank.upiPinHash : undefined,
    };
  }

  // ---------------------------------------------------------------------------
  // 6. Own Bank Account (Default)
  // ---------------------------------------------------------------------------
  const targetBank =
    myBanks.find((b) => b.id === selection.bankId) ||
    resolveCitizenDefaultBank(myBanks, subjectCitizen);
  if (!targetBank) {
    return {
      ok: false,
      error: 'No active Civic Bank account found for this citizen.',
      paymentChoice: 'BankAccount',
      amountEmr,
      customerTotalEmr: amountEmr,
      cardTaxEmr: 0,
      cardTaxPaidBy: 'Free',
      amountIon,
      payerCitizen: subjectCitizen,
      payerLabel: subjectCitizen.username,
      methodLabel: 'Bank Account',
      needsVerification: false,
      verificationMode: 'none',
    };
  }

  if (!skipLimitCheckForTaxOrBill) {
    const bankLimits = getBankAccountLimits(targetBank);
    if (amountEmr > bankLimits.upiPayLimitEmr) {
      return {
        ok: false,
        error: `Exceeds ${targetBank.docId} UPI / Online Pay Limit (${bankLimits.upiPayLimitEmr.toLocaleString()} EMR).`,
        paymentChoice: 'BankAccount',
        amountEmr,
        customerTotalEmr: amountEmr,
        cardTaxEmr: 0,
        cardTaxPaidBy: 'Free',
        amountIon,
        payerCitizen: subjectCitizen,
        payerBank: targetBank,
        payerLabel: `${subjectCitizen.username} · ${targetBank.docId}`.slice(0, 120),
        methodLabel: 'Bank Account (UPI / EMR)',
        needsVerification: false,
        verificationMode: 'none',
      };
    }
  }

  if ((targetBank.emeraldBalance ?? 0) < amountEmr) {
    return {
      ok: false,
      error: `Insufficient EMR in ${targetBank.docId} (${(targetBank.emeraldBalance ?? 0).toLocaleString()} EMR available, need ${amountEmr.toLocaleString()} EMR).`,
      paymentChoice: 'BankAccount',
      amountEmr,
      customerTotalEmr: amountEmr,
      cardTaxEmr: 0,
      cardTaxPaidBy: 'Free',
      amountIon,
      payerCitizen: subjectCitizen,
      payerBank: targetBank,
      payerLabel: `${subjectCitizen.username} · ${targetBank.docId}`.slice(0, 120),
      methodLabel: 'Bank Account (UPI / EMR)',
      needsVerification: false,
      verificationMode: 'none',
    };
  }

  const bankPinHash = targetBank.upiPinSet ? targetBank.upiPinHash : undefined;
  return {
    ok: true,
    paymentChoice: 'BankAccount',
    amountEmr,
    customerTotalEmr: amountEmr,
    cardTaxEmr: 0,
    cardTaxPaidBy: 'Free',
    amountIon,
    payerCitizen: subjectCitizen,
    payerBank: targetBank,
    payerLabel: `${subjectCitizen.username} (${targetBank.docId})`.slice(0, 120),
    methodLabel: `Bank ${targetBank.docId} (${targetBank.accountLabel || targetBank.accountType || 'Savings'})`,
    needsVerification: Boolean(bankPinHash),
    verificationMode: bankPinHash ? 'bank_pin' : 'none',
    expectedPinHash: bankPinHash,
  };
}

export async function verifyFlexiblePlanInline(
  plan: PreparedPaymentPlan,
  enteredPin: string
): Promise<{ ok: boolean; error?: string }> {
  if (plan.verificationMode === 'bank_pin') {
    if (!plan.expectedPinHash) return { ok: true };
    const clean = enteredPin.trim();
    if (!clean) {
      return {
        ok: false,
        error: 'Enter your UPI PIN to authorize this payment.',
      };
    }
    const valid = await verifySecret(clean, plan.expectedPinHash);
    if (!valid) {
      return { ok: false, error: 'Incorrect PIN. Payment not authorized.' };
    }
    return { ok: true };
  }

  if (plan.verificationMode === 'card_pin') {
    if (!plan.expectedPinHash) return { ok: true };
    const clean = enteredPin.trim();
    if (!/^\d{4,6}$/.test(clean)) {
      return {
        ok: false,
        error: `Charge is ≥ ${CARD_PIN_REQUIRED_THRESHOLD_PCT}% of card limit. Enter the customer’s 4–6 digit Card PIN.`,
      };
    }
    const valid = await verifySecret(clean, plan.expectedPinHash);
    if (!valid) {
      return { ok: false, error: 'Incorrect Customer Card PIN. Transaction declined.' };
    }
    return { ok: true };
  }

  return { ok: true };
}

export async function executeFlexibleDebit(params: {
  plan: PreparedPaymentPlan;
  upsertDoc: (
    subcollection: string,
    id: string,
    data: Record<string, unknown>,
    isCreate?: boolean
  ) => Promise<void>;
  removeDoc?: (subcollection: string, id: string) => Promise<void>;
  txPrefix: 'UP' | 'CC' | 'PN' | 'PR' | 'QP';
  txType: BankTransaction['type'];
  counterparty: string;
  note: string;
  upiId?: string;
  merchantId?: string;
  merchantDocId?: string;
  merchantName?: string;
  registry?: RegistryMeta | null;
}): Promise<{ txId: string; timestamp: string }> {
  const {
    plan,
    upsertDoc,
    removeDoc,
    txPrefix,
    txType,
    counterparty,
    note,
    upiId,
    merchantId,
    merchantDocId,
    merchantName,
    registry,
  } = params;

  const timestamp = new Date().toISOString();

  // Payment Number was already paid & debited inside Civic Bank Pay; delete the temporary doc to free the number
  if (plan.paymentRequestRecord) {
    if (removeDoc) {
      try {
        await removeDoc('finance', plan.paymentRequestRecord.id);
      } catch {
        // Ignore cleanup failure if already deleted
      }
    }
    return {
      txId:
        plan.paymentRequestRecord.paidTxId ||
        generateBankTxId('PN', 'GOV'),
      timestamp,
    };
  }

  const effectivePrefix = plan.quickPayRecord
    ? 'QP'
    : plan.payerCard
      ? 'CC'
      : txPrefix;
  const txId = generateBankTxId(
    effectivePrefix,
    plan.payerBank?.branchCode || 'PAY'
  );
  const amtEmr = plan.customerTotalEmr || plan.amountEmr;
  const amtIon = plan.amountIon;

  if (plan.paymentChoice === 'Cash') {
    return { txId, timestamp };
  }

  // MAT Vault Debit
  if (plan.paymentChoice === 'MATVault' && plan.payerBank) {
    const outTx: BankTransaction = {
      id: `tx_${Date.now()}_mat`,
      txId,
      timestamp,
      type: txType,
      amountIon: -amtIon,
      counterparty,
      branchCode: plan.payerBank.branchCode,
      note,
    };
    await upsertDoc('finance', plan.payerBank.id, {
      matVaultIon: Math.max(0, (plan.payerBank.matVaultIon ?? 0) - amtIon),
      lastMovementAt: timestamp,
      transactions: [outTx, ...(plan.payerBank.transactions || [])].slice(0, 100),
    });
    return { txId, timestamp };
  }

  // Quick Pay or Card POS Debit (Credit Card or Debit Card)
  if (plan.payerCard) {
    const card = plan.payerCard;
    const isQp = Boolean(plan.quickPayRecord);
    const resolvedTxType: BankTransaction['type'] = isQp
      ? 'QuickPay'
      : 'CreditCardSpend';
    const methodTag: BankTransaction['paymentMethod'] = isQp
      ? 'QuickPay'
      : 'CardPOS';
    const taxSuffix =
      plan.cardTaxEmr > 0
        ? ` · Card Tax ${plan.cardTaxEmr} EMR (${plan.cardTaxPaidBy})`
        : card.cardNetwork === 'RuPay'
          ? ' · RuPay 0% Card Tax'
          : '';
    const fullNote = `${note}${taxSuffix}`.slice(0, 200);

    if (card.cardType === 'Credit') {
      await upsertDoc('finance', card.id, {
        creditUsedEmr: Number(((card.creditUsedEmr ?? 0) + amtEmr).toFixed(2)),
      });
      if (plan.payerBank) {
        const custTx: BankTransaction = {
          id: `tx_${Date.now()}_cardc`,
          txId,
          timestamp,
          type: resolvedTxType,
          amountEmr: -amtEmr,
          counterparty: `${counterparty} · Government Treasury`,
          branchCode: plan.payerBank.branchCode,
          cardId: card.id,
          cardLast4: card.cardLast4,
          cardNetwork: card.cardNetwork,
          merchantId,
          merchantDocId,
          merchantName: merchantName || counterparty,
          paymentMethod: methodTag,
          cardTaxEmr: plan.cardTaxEmr,
          cardTaxPaidBy: plan.cardTaxPaidBy,
          note: fullNote,
        };
        await upsertDoc('finance', plan.payerBank.id, {
          lastMovementAt: timestamp,
          transactions: [custTx, ...(plan.payerBank.transactions || [])].slice(0, 100),
        });
      }
    } else if (plan.payerBank) {
      const custTx: BankTransaction = {
        id: `tx_${Date.now()}_cardd`,
        txId,
        timestamp,
        type: resolvedTxType,
        amountEmr: -amtEmr,
        counterparty: `${counterparty} · Government Treasury`,
        branchCode: plan.payerBank.branchCode,
        cardId: card.id,
        cardLast4: card.cardLast4,
        cardNetwork: card.cardNetwork,
        merchantId,
        merchantDocId,
        merchantName: merchantName || counterparty,
        paymentMethod: methodTag,
        cardTaxEmr: plan.cardTaxEmr,
        cardTaxPaidBy: plan.cardTaxPaidBy,
        note: fullNote,
      };
      await upsertDoc('finance', plan.payerBank.id, {
        emeraldBalance: Number(
          Math.max(0, (plan.payerBank.emeraldBalance ?? 0) - amtEmr).toFixed(2)
        ),
        lastMovementAt: timestamp,
        transactions: [custTx, ...(plan.payerBank.transactions || [])].slice(0, 100),
      });
    }

    if (plan.quickPayRecord) {
      const qp = plan.quickPayRecord;
      await upsertDoc('finance', qp.id, {
        status: qp.codeType === 'OneTime' ? 'Used' : 'Active',
        usesCount: (qp.usesCount ?? 0) + 1,
        lastUsedAt: timestamp.slice(0, 40),
        lastMerchantName: (merchantName || counterparty).slice(0, 100),
      });
    }

    if (plan.payerBank) {
      const threshold = plan.payerBank.bigPaymentAlertEmr ?? 500;
      if (threshold > 0 && amtEmr >= threshold) {
        try {
          const alrDocId = generateDocId('ALR', plan.payerBank.branchCode || 'BNK');
          await upsertDoc(
            'finance',
            `alr_${alrDocId.toLowerCase()}`,
            {
              kind: 'bank_alert',
              docId: alrDocId.slice(0, 40),
              citizenDocId: (plan.payerBank.citizenDocId || '').slice(0, 40),
              bankAccountId: plan.payerBank.id.slice(0, 128),
              bankDocId: plan.payerBank.docId.slice(0, 40),
              branchCode: (plan.payerBank.branchCode || 'BR-MAIN').slice(0, 32),
              alertType: 'BigPayment',
              severity: 'high',
              title: `Big ${isQp ? 'Quick Pay' : 'Card'} Charge (${amtEmr.toLocaleString()} EMR)`.slice(0, 120),
              message: `${amtEmr.toLocaleString()} EMR charged on ${card.cardNetwork} •••• ${card.cardLast4} for ${counterparty}. Receipt ${txId}.`.slice(0, 320),
              amountEmr: amtEmr,
              read: false,
              status: 'Active',
              madeByMark: (merchantName || 'GOV-POS').slice(0, 80),
            },
            true
          );
        } catch {
          // Non-fatal alert error
        }
      }
    }

    if (plan.payerBank && (card.cardNetwork === 'Visa' || card.cardNetwork === 'Mastercard')) {
      await queueCardCashbackIfEligible({
        upsertDoc,
        card,
        bankAccount: plan.payerBank,
        txId,
        amountEmr: amtEmr,
        merchantDocId,
        merchantName: merchantName || counterparty,
        registry,
        earnedAtIso: timestamp,
      });
    }

    return { txId, timestamp };
  }

  // Bank Account Debit
  if (plan.payerBank) {
    const outTx: BankTransaction = {
      id: `tx_${Date.now()}_bnk`,
      txId,
      timestamp,
      type: txType,
      amountEmr: -amtEmr,
      counterparty,
      upiId,
      branchCode: plan.payerBank.branchCode,
      merchantId,
      merchantDocId,
      merchantName,
      paymentMethod: txType === 'PaymentRequest' ? 'PaymentNumber' : 'UPI',
      cardTaxEmr: 0,
      cardTaxPaidBy: 'Free',
      note,
    };
    await upsertDoc('finance', plan.payerBank.id, {
      emeraldBalance: Number(
        Math.max(0, (plan.payerBank.emeraldBalance ?? 0) - amtEmr).toFixed(2)
      ),
      lastMovementAt: timestamp,
      transactions: [outTx, ...(plan.payerBank.transactions || [])].slice(0, 100),
    });
  }

  return { txId, timestamp };
}

export function formatChargeEmrFromIon(ion: number, emrPerIon: number): number {
  return ionToEmr(ion, emrPerIon);
}
