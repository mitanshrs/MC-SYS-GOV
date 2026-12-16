import {
  ApprovalRequest,
  BankTransaction,
  Citizen,
  FinanceRecord,
  FlexiblePaymentMethod,
} from '../types/civic';
import { getBankAccountLimits } from './bankLimits';
import { verifySecret } from './security';
import { generateBankTxId, ionToEmr } from './currency';

export type PaymentSourceMode = 'own_bank' | 'cash' | 'mat_vault';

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
  verificationMode: 'none' | 'bank_pin';
  expectedPinHash?: string;
}

export function validateFlexiblePaymentPlan(params: {
  selection: FlexibleChargeSelection;
  subjectCitizen: Citizen;
  amountEmr: number;
  amountIon: number;
  bankAccounts: FinanceRecord[];
  allowCash?: boolean;
  allowMatVault?: boolean;
  skipLimitCheckForTaxOrBill?: boolean;
}): PreparedPaymentPlan {
  const {
    selection,
    subjectCitizen,
    amountEmr,
    amountIon,
    bankAccounts,
    allowCash = false,
    allowMatVault = false,
    skipLimitCheckForTaxOrBill = false,
  } = params;

  const myBanks = bankAccounts.filter(
    (b) => b.citizenDocId === subjectCitizen.docId && (b.status || 'Active') === 'Active'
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
    };
  }

  // Own Bank Account
  const targetBank = myBanks.find((b) => b.id === selection.bankId) || myBanks[0];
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
        amountIon,
        payerCitizen: subjectCitizen,
        payerBank: targetBank,
        payerLabel: `${subjectCitizen.username} · ${targetBank.docId}`,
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
      amountIon,
      payerCitizen: subjectCitizen,
      payerBank: targetBank,
      payerLabel: `${subjectCitizen.username} · ${targetBank.docId}`,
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
    amountIon,
    payerCitizen: subjectCitizen,
    payerBank: targetBank,
    payerLabel: `${subjectCitizen.username} (${targetBank.docId})`,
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

  const txId = generateBankTxId(txPrefix, plan.payerBank?.branchCode || 'PAY');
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
