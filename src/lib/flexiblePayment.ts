import {
  ApprovalRequest,
  BankTransaction,
  Citizen,
  FinanceRecord,
  FlexiblePaymentMethod,
} from '../types/civic';
import { getBankAccountLimits, getCardLimits } from './bankLimits';
import { verifySecret } from './security';
import { generateBankTxId, ionToEmr } from './currency';

export type PaymentSourceMode = 'own_bank' | 'own_card' | 'other_payer' | 'cash' | 'mat_vault';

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

export interface ResolvedSponsorResult {
  citizen: Citizen | null;
  banks: FinanceRecord[];
  cards: FinanceRecord[];
  matchedCard?: FinanceRecord;
  matchedBank?: FinanceRecord;
}

export function resolveSponsorPayer(
  query: string,
  citizens: Citizen[],
  bankAccounts: FinanceRecord[],
  bankCards: FinanceRecord[]
): ResolvedSponsorResult {
  const raw = query.trim().toLowerCase();
  if (!raw) return { citizen: null, banks: [], cards: [] };

  const cleanDigits = raw.replace(/\D/g, '');
  if (cleanDigits.length >= 12) {
    const matchedCard = bankCards.find(
      (c) => (c.cardNumber || '').replace(/\D/g, '') === cleanDigits && c.status === 'Active'
    );
    if (matchedCard) {
      const owner = citizens.find((c) => c.docId === matchedCard.citizenDocId) || null;
      const banks = bankAccounts.filter(
        (b) => b.citizenDocId === matchedCard.citizenDocId && (b.status || 'Active') === 'Active'
      );
      const cards = bankCards.filter(
        (c) => c.citizenDocId === matchedCard.citizenDocId && c.status === 'Active'
      );
      return { citizen: owner, banks, cards, matchedCard };
    }
  }

  let matchedBank: FinanceRecord | undefined;
  let owner: Citizen | undefined;

  if (raw.includes('@')) {
    matchedBank = bankAccounts.find(
      (b) =>
        (b.status || 'Active') === 'Active' &&
        (b.upiIds || []).some((u) => u.toLowerCase() === raw)
    );
    if (matchedBank) {
      owner = citizens.find((c) => c.docId === matchedBank!.citizenDocId);
    }
  }

  if (!matchedBank) {
    const byDoc = bankAccounts.find(
      (b) => (b.status || 'Active') === 'Active' && b.docId.toLowerCase() === raw
    );
    if (byDoc) {
      matchedBank = byDoc;
      owner = citizens.find((c) => c.docId === byDoc.citizenDocId);
    }
  }

  if (!owner) {
    owner = citizens.find(
      (c) => c.docId.toLowerCase() === raw || c.username.toLowerCase() === raw
    );
  }

  if (!owner) return { citizen: null, banks: [], cards: [] };

  const banks = bankAccounts.filter(
    (b) => b.citizenDocId === owner!.docId && (b.status || 'Active') === 'Active'
  );
  const cards = bankCards.filter(
    (c) => c.citizenDocId === owner!.docId && c.status === 'Active'
  );

  return {
    citizen: owner,
    banks,
    cards,
    matchedBank:
      matchedBank ||
      banks.find((b) => b.isDefaultUsernameReceive) ||
      banks[0],
  };
}

export interface FlexibleChargeSelection {
  mode: PaymentSourceMode;
  // For own_bank or other_payer bank
  bankId?: string;
  // For own_card or other_payer card
  cardId?: string;
  // For other_payer
  sponsorQuery?: string;
  sponsorMethod?: 'bank' | 'card';
  // Optional verification inputs when paying by card or sponsor
  enteredPin?: string;
  enteredExp?: string;
}

export interface PreparedPaymentPlan {
  ok: boolean;
  error?: string;
  paymentChoice: FlexiblePaymentMethod;
  amountEmr: number;
  amountIon: number;
  payerCitizen?: Citizen;
  payerBank?: FinanceRecord;
  payerCard?: FinanceRecord;
  payerLabel: string;
  methodLabel: string;
  needsVerification: boolean;
  verificationMode: 'none' | 'bank_pin' | 'card_pin' | 'card_exp' | 'sponsor_secret';
  expectedPinHash?: string;
  expectedExp?: string;
  sponsorMustVerify: boolean;
}

export function validateFlexiblePaymentPlan(params: {
  selection: FlexibleChargeSelection;
  subjectCitizen: Citizen;
  amountEmr: number;
  amountIon: number;
  citizens: Citizen[];
  bankAccounts: FinanceRecord[];
  bankCards: FinanceRecord[];
  allowCash?: boolean;
  allowMatVault?: boolean;
  skipLimitCheckForTaxOrBill?: boolean;
}): PreparedPaymentPlan {
  const {
    selection,
    subjectCitizen,
    amountEmr,
    amountIon,
    citizens,
    bankAccounts,
    bankCards,
    allowCash = false,
    allowMatVault = false,
    skipLimitCheckForTaxOrBill = false,
  } = params;

  const myBanks = bankAccounts.filter(
    (b) => b.citizenDocId === subjectCitizen.docId && (b.status || 'Active') === 'Active'
  );
  const myCards = bankCards.filter(
    (c) => c.citizenDocId === subjectCitizen.docId && c.status === 'Active'
  );

  if (selection.mode === 'cash') {
    if (!allowCash) {
      return {
        ok: false,
        error: 'Cash counter payment is only available at an Agent Shop or Doc Office.',
        paymentChoice: 'Cash',
        amountEmr,
        amountIon,
        payerCitizen: subjectCitizen,
        payerLabel: `${subjectCitizen.username} (Cash)`,
        methodLabel: 'Cash at Counter',
        needsVerification: false,
        verificationMode: 'none',
        sponsorMustVerify: false,
      };
    }
    return {
      ok: true,
      paymentChoice: 'Cash',
      amountEmr,
      amountIon,
      payerCitizen: subjectCitizen,
      payerLabel: `${subjectCitizen.username} (${subjectCitizen.docId})`,
      methodLabel: 'Cash (Agent / Counter)',
      needsVerification: false,
      verificationMode: 'none',
      sponsorMustVerify: false,
    };
  }

  if (selection.mode === 'mat_vault') {
    const bank = myBanks.find((b) => b.id === selection.bankId) || myBanks[0];
    if (!allowMatVault) {
      return {
        ok: false,
        error: 'MAT Vault payment is not enabled for this action.',
        paymentChoice: 'MATVault',
        amountEmr,
        amountIon,
        payerCitizen: subjectCitizen,
        payerLabel: subjectCitizen.username,
        methodLabel: 'MAT Vault',
        needsVerification: false,
        verificationMode: 'none',
        sponsorMustVerify: false,
      };
    }
    if (bank && amountIon > 0 && (bank.matVaultIon ?? 0) < amountIon) {
      return {
        ok: false,
        error: `Insufficient MAT Vault in ${bank.docId} (need ${amountIon} ION).`,
        paymentChoice: 'MATVault',
        amountEmr,
        amountIon,
        payerCitizen: subjectCitizen,
        payerBank: bank,
        payerLabel: `${subjectCitizen.username} · ${bank.docId}`,
        methodLabel: 'MAT Vault',
        needsVerification: false,
        verificationMode: 'none',
        sponsorMustVerify: false,
      };
    }
    return {
      ok: true,
      paymentChoice: 'MATVault',
      amountEmr,
      amountIon,
      payerCitizen: subjectCitizen,
      payerBank: bank,
      payerLabel: bank ? `${subjectCitizen.username} · ${bank.docId}` : `${subjectCitizen.username} (MAT)`,
      methodLabel: 'MAT Materials',
      needsVerification: Boolean(bank?.upiPinSet && bank?.upiPinHash),
      verificationMode: bank?.upiPinSet && bank?.upiPinHash ? 'bank_pin' : 'none',
      expectedPinHash: bank?.upiPinSet ? bank.upiPinHash : undefined,
      sponsorMustVerify: false,
    };
  }

  let targetCitizen: Citizen | null = subjectCitizen;
  let targetBank: FinanceRecord | undefined;
  let targetCard: FinanceRecord | undefined;
  let isSponsor = false;

  if (selection.mode === 'own_bank') {
    targetBank = myBanks.find((b) => b.id === selection.bankId) || myBanks[0];
    if (!targetBank) {
      return {
        ok: false,
        error: 'No active Civic Bank account found for this citizen.',
        paymentChoice: 'BankAccount',
        amountEmr,
        amountIon,
        payerCitizen: subjectCitizen,
        payerLabel: subjectCitizen.username,
        methodLabel: 'Bank Account',
        needsVerification: false,
        verificationMode: 'none',
        sponsorMustVerify: false,
      };
    }
  } else if (selection.mode === 'own_card') {
    targetCard = myCards.find((c) => c.id === selection.cardId) || myCards[0];
    if (!targetCard) {
      return {
        ok: false,
        error: 'No active Debit or Credit card found for this citizen.',
        paymentChoice: 'DebitCard',
        amountEmr,
        amountIon,
        payerCitizen: subjectCitizen,
        payerLabel: subjectCitizen.username,
        methodLabel: 'Card',
        needsVerification: false,
        verificationMode: 'none',
        sponsorMustVerify: false,
      };
    }
    targetBank =
      bankAccounts.find((b) => b.id === targetCard!.bankAccountId) ||
      bankAccounts.find((b) => b.docId === targetCard!.bankDocId);
  } else if (selection.mode === 'other_payer') {
    isSponsor = true;
    const resolved = resolveSponsorPayer(
      selection.sponsorQuery || '',
      citizens,
      bankAccounts,
      bankCards
    );
    if (!resolved.citizen) {
      return {
        ok: false,
        error: 'Enter the paying citizen’s valid CZ ID, MC username, UPI ID, or Card Number.',
        paymentChoice: 'OtherPayerBank',
        amountEmr,
        amountIon,
        payerLabel: 'Another Payer',
        methodLabel: 'Paid by Another CZ',
        needsVerification: false,
        verificationMode: 'none',
        sponsorMustVerify: true,
      };
    }
    targetCitizen = resolved.citizen;
    const useCard =
      selection.sponsorMethod === 'card' ||
      (!selection.sponsorMethod && Boolean(resolved.matchedCard));

    if (useCard) {
      targetCard =
        resolved.cards.find((c) => c.id === selection.cardId) ||
        resolved.matchedCard ||
        resolved.cards[0];
      if (!targetCard) {
        return {
          ok: false,
          error: `${resolved.citizen.username} has no active Debit/Credit card.`,
          paymentChoice: 'OtherPayerCard',
          amountEmr,
          amountIon,
          payerCitizen: resolved.citizen,
          payerLabel: resolved.citizen.username,
          methodLabel: 'Paid by Another Card',
          needsVerification: false,
          verificationMode: 'none',
          sponsorMustVerify: true,
        };
      }
      targetBank =
        bankAccounts.find((b) => b.id === targetCard!.bankAccountId) ||
        bankAccounts.find((b) => b.docId === targetCard!.bankDocId);
    } else {
      targetBank =
        resolved.banks.find((b) => b.id === selection.bankId) ||
        resolved.matchedBank ||
        resolved.banks[0];
      if (!targetBank) {
        return {
          ok: false,
          error: `${resolved.citizen.username} has no active Civic Bank account.`,
          paymentChoice: 'OtherPayerBank',
          amountEmr,
          amountIon,
          payerCitizen: resolved.citizen,
          payerLabel: resolved.citizen.username,
          methodLabel: 'Paid by Another Bank',
          needsVerification: false,
          verificationMode: 'none',
          sponsorMustVerify: true,
        };
      }
    }
  }

  // Validate balances & limits
  if (targetCard) {
    const limits = getCardLimits(targetCard);
    if (amountEmr > limits.transactionLimitEmr) {
      return {
        ok: false,
        error: `Exceeds ${targetCard.cardNetwork} •••• ${targetCard.cardLast4} transaction limit (${limits.transactionLimitEmr.toLocaleString()} EMR).`,
        paymentChoice: isSponsor
          ? 'OtherPayerCard'
          : targetCard.cardType === 'Credit'
            ? 'CreditCard'
            : 'DebitCard',
        amountEmr,
        amountIon,
        payerCitizen: targetCitizen || undefined,
        payerBank: targetBank,
        payerCard: targetCard,
        payerLabel: `${targetCitizen?.username || ''} (${targetCard.cardNetwork} •••• ${targetCard.cardLast4})`,
        methodLabel: `${targetCard.cardNetwork} ${targetCard.cardType}`,
        needsVerification: false,
        verificationMode: 'none',
        sponsorMustVerify: isSponsor,
      };
    }

    if (targetCard.cardType === 'Credit') {
      const avail = Math.max(0, limits.bankSpendingLimitEmr - (targetCard.creditUsedEmr ?? 0));
      if (amountEmr > avail) {
        return {
          ok: false,
          error: `Exceeds available Credit limit on ${targetCard.cardNetwork} •••• ${targetCard.cardLast4} (${avail.toLocaleString()} EMR remaining).`,
          paymentChoice: isSponsor ? 'OtherPayerCard' : 'CreditCard',
          amountEmr,
          amountIon,
          payerCitizen: targetCitizen || undefined,
          payerBank: targetBank,
          payerCard: targetCard,
          payerLabel: `${targetCitizen?.username || ''} (${targetCard.cardNetwork} •••• ${targetCard.cardLast4})`,
          methodLabel: `${targetCard.cardNetwork} Credit`,
          needsVerification: false,
          verificationMode: 'none',
          sponsorMustVerify: isSponsor,
        };
      }
    } else {
      if (!targetBank || (targetBank.emeraldBalance ?? 0) < amountEmr) {
        return {
          ok: false,
          error: `Insufficient linked bank balance for Debit •••• ${targetCard.cardLast4} (${(targetBank?.emeraldBalance ?? 0).toLocaleString()} EMR available).`,
          paymentChoice: isSponsor ? 'OtherPayerCard' : 'DebitCard',
          amountEmr,
          amountIon,
          payerCitizen: targetCitizen || undefined,
          payerBank: targetBank,
          payerCard: targetCard,
          payerLabel: `${targetCitizen?.username || ''} (Debit •••• ${targetCard.cardLast4})`,
          methodLabel: `${targetCard.cardNetwork} Debit`,
          needsVerification: false,
          verificationMode: 'none',
          sponsorMustVerify: isSponsor,
        };
      }
    }

    const cardPinHash = targetCard.cardPinSet ? targetCard.cardPinHash : undefined;
    const fallbackBankPinHash =
      targetBank?.upiPinSet ? targetBank.upiPinHash : undefined;
    const expectedHash = cardPinHash || fallbackBankPinHash;

    return {
      ok: true,
      paymentChoice: isSponsor
        ? 'OtherPayerCard'
        : targetCard.cardType === 'Credit'
          ? 'CreditCard'
          : 'DebitCard',
      amountEmr,
      amountIon,
      payerCitizen: targetCitizen || undefined,
      payerBank: targetBank,
      payerCard: targetCard,
      payerLabel: `${targetCitizen?.username || targetCard.citizenDocId} (${targetCard.cardNetwork} ${targetCard.cardType} •••• ${targetCard.cardLast4})`,
      methodLabel: `${isSponsor ? `Paid by ${targetCitizen?.username} · ` : ''}${targetCard.cardNetwork} ${targetCard.cardType} •••• ${targetCard.cardLast4}`,
      needsVerification: Boolean(expectedHash || isSponsor || targetCard.cardExpiry),
      verificationMode: expectedHash
        ? 'card_pin'
        : isSponsor || targetCard.cardExpiry
          ? 'card_exp'
          : 'none',
      expectedPinHash: expectedHash,
      expectedExp: targetCard.cardExpiry,
      sponsorMustVerify: isSponsor,
    };
  }

  // Bank Account plan
  if (!targetBank) {
    return {
      ok: false,
      error: 'No valid bank account selected.',
      paymentChoice: isSponsor ? 'OtherPayerBank' : 'BankAccount',
      amountEmr,
      amountIon,
      payerLabel: 'Bank Account',
      methodLabel: 'Bank Account',
      needsVerification: false,
      verificationMode: 'none',
      sponsorMustVerify: isSponsor,
    };
  }

  if (!skipLimitCheckForTaxOrBill) {
    const bankLimits = getBankAccountLimits(targetBank);
    if (amountEmr > bankLimits.upiPayLimitEmr) {
      return {
        ok: false,
        error: `Exceeds ${targetBank.docId} UPI / Online Pay Limit (${bankLimits.upiPayLimitEmr.toLocaleString()} EMR).`,
        paymentChoice: isSponsor ? 'OtherPayerBank' : 'BankAccount',
        amountEmr,
        amountIon,
        payerCitizen: targetCitizen || undefined,
        payerBank: targetBank,
        payerLabel: `${targetCitizen?.username || ''} · ${targetBank.docId}`,
        methodLabel: 'Bank Account (UPI / EMR)',
        needsVerification: false,
        verificationMode: 'none',
        sponsorMustVerify: isSponsor,
      };
    }
  }

  if ((targetBank.emeraldBalance ?? 0) < amountEmr) {
    return {
      ok: false,
      error: `Insufficient EMR in ${targetBank.docId} (${(targetBank.emeraldBalance ?? 0).toLocaleString()} EMR available, need ${amountEmr.toLocaleString()} EMR).`,
      paymentChoice: isSponsor ? 'OtherPayerBank' : 'BankAccount',
      amountEmr,
      amountIon,
      payerCitizen: targetCitizen || undefined,
      payerBank: targetBank,
      payerLabel: `${targetCitizen?.username || ''} · ${targetBank.docId}`,
      methodLabel: 'Bank Account (UPI / EMR)',
      needsVerification: false,
      verificationMode: 'none',
      sponsorMustVerify: isSponsor,
    };
  }

  const bankPinHash = targetBank.upiPinSet ? targetBank.upiPinHash : undefined;
  return {
    ok: true,
    paymentChoice: isSponsor ? 'OtherPayerBank' : 'BankAccount',
    amountEmr,
    amountIon,
    payerCitizen: targetCitizen || undefined,
    payerBank: targetBank,
    payerLabel: `${targetCitizen?.username || targetBank.citizenDocId} (${targetBank.docId})`,
    methodLabel: isSponsor
      ? `Paid by ${targetCitizen?.username || targetBank.citizenDocId} · Bank ${targetBank.docId}`
      : `Bank ${targetBank.docId} (${targetBank.accountLabel || targetBank.accountType || 'Savings'})`,
    needsVerification: Boolean(bankPinHash),
    verificationMode: bankPinHash ? 'bank_pin' : 'none',
    expectedPinHash: bankPinHash,
    sponsorMustVerify: isSponsor,
  };
}

export async function verifyFlexiblePlanInline(
  plan: PreparedPaymentPlan,
  enteredPin: string,
  enteredExp: string
): Promise<{ ok: boolean; error?: string }> {
  if (plan.verificationMode === 'bank_pin' || plan.verificationMode === 'card_pin') {
    if (!plan.expectedPinHash) return { ok: true };
    const clean = enteredPin.trim();
    if (!clean) {
      return {
        ok: false,
        error: plan.sponsorMustVerify
          ? `Enter ${plan.payerCitizen?.username || 'the payer'}'s PIN to authorize this payment.`
          : 'Enter PIN to authorize this payment.',
      };
    }
    const valid = await verifySecret(clean, plan.expectedPinHash);
    if (!valid) {
      return { ok: false, error: 'Incorrect PIN. Payment not authorized.' };
    }
    return { ok: true };
  }

  if (plan.verificationMode === 'card_exp' && plan.expectedExp) {
    if (plan.sponsorMustVerify || plan.payerCard) {
      const cleanExp = enteredExp.trim().toLowerCase();
      if (!cleanExp) {
        return {
          ok: false,
          error: `Enter expiry date (MM/YY) for •••• ${plan.payerCard?.cardLast4 || ''}.`,
        };
      }
      if (cleanExp !== plan.expectedExp.trim().toLowerCase()) {
        return { ok: false, error: 'Incorrect Card Expiry Date (MM/YY).' };
      }
    }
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
  txPrefix: 'UP' | 'CC' | 'PN' | 'PR';
  txType: BankTransaction['type'];
  counterparty: string;
  note: string;
  upiId?: string;
  merchantId?: string;
  merchantDocId?: string;
  merchantName?: string;
}): Promise<{ txId: string; timestamp: string }> {
  const {
    plan,
    upsertDoc,
    txPrefix,
    txType,
    counterparty,
    note,
    upiId,
    merchantId,
    merchantDocId,
    merchantName,
  } = params;

  const txId = generateBankTxId(
    plan.payerCard ? 'CC' : txPrefix,
    plan.payerBank?.branchCode || 'PAY'
  );
  const timestamp = new Date().toISOString();
  const amtEmr = plan.amountEmr;
  const amtIon = plan.amountIon;

  if (plan.paymentChoice === 'Cash') {
    return { txId, timestamp };
  }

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

  if (plan.payerCard) {
    if (plan.payerCard.cardType === 'Credit') {
      await upsertDoc('finance', plan.payerCard.id, {
        creditUsedEmr: Number(((plan.payerCard.creditUsedEmr ?? 0) + amtEmr).toFixed(2)),
      });
      if (plan.payerBank) {
        const cardTx: BankTransaction = {
          id: `tx_${Date.now()}_crd`,
          txId,
          timestamp,
          type: txType,
          amountEmr: -amtEmr,
          counterparty,
          upiId,
          branchCode: plan.payerBank.branchCode,
          cardId: plan.payerCard.id,
          cardLast4: plan.payerCard.cardLast4,
          cardNetwork: plan.payerCard.cardNetwork,
          merchantId,
          merchantDocId,
          merchantName,
          paymentMethod: txType === 'PaymentRequest' ? 'PaymentNumber' : 'CreditSpend',
          cardTaxEmr: 0,
          cardTaxPaidBy: 'Free',
          note: `${note} (${plan.payerCard.cardNetwork} Credit •••• ${plan.payerCard.cardLast4})`,
        };
        await upsertDoc('finance', plan.payerBank.id, {
          transactions: [cardTx, ...(plan.payerBank.transactions || [])].slice(0, 100),
        });
      }
      return { txId, timestamp };
    }

    // Debit Card
    if (plan.payerBank) {
      const debTx: BankTransaction = {
        id: `tx_${Date.now()}_deb`,
        txId,
        timestamp,
        type: txType,
        amountEmr: -amtEmr,
        counterparty,
        upiId,
        branchCode: plan.payerBank.branchCode,
        cardId: plan.payerCard.id,
        cardLast4: plan.payerCard.cardLast4,
        cardNetwork: plan.payerCard.cardNetwork,
        merchantId,
        merchantDocId,
        merchantName,
        paymentMethod: txType === 'PaymentRequest' ? 'PaymentNumber' : 'CardPOS',
        cardTaxEmr: 0,
        cardTaxPaidBy: 'Free',
        note: `${note} (${plan.payerCard.cardNetwork} Debit •••• ${plan.payerCard.cardLast4})`,
      };
      await upsertDoc('finance', plan.payerBank.id, {
        emeraldBalance: Number(
          Math.max(0, (plan.payerBank.emeraldBalance ?? 0) - amtEmr).toFixed(2)
        ),
        lastMovementAt: timestamp,
        transactions: [debTx, ...(plan.payerBank.transactions || [])].slice(0, 100),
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
