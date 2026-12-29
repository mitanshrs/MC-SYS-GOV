import { BankTransaction, FinanceRecord } from '../types/civic';
import {
  emrToRewardPoints,
  generateBankTxId,
  generateDocId,
  roundIonTenths,
  roundRewardPoints,
} from './currency';

export type RefundScope = 'both' | 'single';

export type RefundUpsertDocFn = (
  subcollection: string,
  rawId: string,
  data: Record<string, unknown>,
  isCreate?: boolean
) => Promise<void>;

export interface RefundEligibility {
  refundable: boolean;
  reason: string;
  isQuickPayBlocked?: boolean;
}

const NON_REFUNDABLE_TYPES = new Set<BankTransaction['type']>([
  'Refund',
  'DepositReversal',
  'GambleRefund',
]);

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function parseRedeemedPointsFromNote(note?: string): number {
  if (!note) return 0;
  const m = note.match(/Redeemed\s+([\d,]+(?:\.\d+)?)\s*pts/i);
  if (!m) return 0;
  const val = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(val) && val > 0 ? roundRewardPoints(val) : 0;
}

function parseSalesTaxFromNote(note?: string): number {
  if (!note) return 0;
  const m = note.match(/Sales tax\s+([\d,]+(?:\.\d+)?)\s*EMR/i);
  if (!m) return 0;
  const val = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(val) && val > 0 ? round2(val) : 0;
}

function isCreditSpendLeg(tx: BankTransaction): boolean {
  return (
    tx.type === 'CreditCardSpend' ||
    tx.type === 'CreditCardUPI' ||
    tx.paymentMethod === 'CreditSpend'
  );
}

function isPointsEarningSpendLeg(tx: BankTransaction): boolean {
  return (
    (tx.amountEmr ?? 0) < 0 &&
    (tx.type === 'UPIPayment' ||
      tx.type === 'CreditCardUPI' ||
      tx.type === 'CreditCardSpend' ||
      tx.type === 'QuickPay' ||
      tx.paymentMethod === 'CardPOS' ||
      tx.paymentMethod === 'PaymentNumber')
  );
}

export function isTransactionRefundable(
  tx: BankTransaction,
  merchants: FinanceRecord[],
  opts?: { allowBusinessQuickPayRefund?: boolean }
): RefundEligibility {
  if (tx.refunded || tx.disputeStatus === 'Refunded') {
    return { refundable: false, reason: 'Already refunded.' };
  }
  if (NON_REFUNDABLE_TYPES.has(tx.type)) {
    return { refundable: false, reason: `${tx.type} entries cannot be refunded again.` };
  }
  const isQuickPay = tx.type === 'QuickPay' || tx.paymentMethod === 'QuickPay';
  if (isQuickPay && !opts?.allowBusinessQuickPayRefund) {
    const linkedMerchant = tx.merchantDocId
      ? merchants.find((m) => m.docId === tx.merchantDocId)
      : undefined;
    if (!linkedMerchant?.fraudFlagged) {
      return {
        refundable: false,
        reason: 'Quick Pay is non-refundable (unless merchant is fraud-flagged or merchant initiates refund).',
        isQuickPayBlocked: true,
      };
    }
  }
  return { refundable: true, reason: 'Refundable' };
}

export interface CounterpartyLegRef {
  bank: FinanceRecord;
  tx: BankTransaction;
}

export function findCounterpartyLegs(
  tx: BankTransaction,
  sourceBank: FinanceRecord,
  bankAccounts: FinanceRecord[]
): CounterpartyLegRef[] {
  const txId = tx.txId?.trim();
  if (!txId) return [];
  const results: CounterpartyLegRef[] = [];
  for (const bank of bankAccounts) {
    for (const candidate of bank.transactions || []) {
      if (bank.id === sourceBank.id && candidate.id === tx.id) continue;
      if (candidate.txId && candidate.txId.trim() === txId && !NON_REFUNDABLE_TYPES.has(candidate.type)) {
        results.push({ bank, tx: candidate });
      }
    }
  }
  return results;
}

export interface RefundBankPatch {
  bank: FinanceRecord;
  originalTxIdsToMark: string[];
  refundTx: BankTransaction;
  emeraldDelta: number;
  matIonDelta: number;
  pointsDelta: number;
  pointsEarnedDelta: number;
  pointsRedeemedDelta: number;
}

export interface RefundCardPatch {
  card: FinanceRecord;
  creditUsedDelta: number;
}

export interface RefundMerchantPatch {
  merchant: FinanceRecord;
  totalSalesDelta: number;
  totalTaxAccruedDelta: number;
  cardTaxCollectedDelta: number;
  cardTaxPaidDelta: number;
}

export interface TransactionRefundPlan {
  refundReceiptId: string;
  originalTxId: string;
  scope: RefundScope;
  bankPatches: RefundBankPatch[];
  cardPatches: RefundCardPatch[];
  merchantPatches: RefundMerchantPatch[];
  summaryLines: string[];
}

export function buildTransactionRefundPlan(params: {
  tx: BankTransaction;
  sourceBank: FinanceRecord;
  scope: RefundScope;
  bankAccounts: FinanceRecord[];
  bankCards: FinanceRecord[];
  merchants: FinanceRecord[];
  reason?: string;
  actorMark: string;
  allowBusinessQuickPayRefund?: boolean;
}): TransactionRefundPlan {
  const {
    tx,
    sourceBank,
    scope,
    bankAccounts,
    bankCards,
    merchants,
    reason,
    actorMark,
    allowBusinessQuickPayRefund,
  } = params;

  const check = isTransactionRefundable(tx, merchants, { allowBusinessQuickPayRefund });
  if (!check.refundable) {
    throw new Error(check.reason);
  }

  const legsToRefund: CounterpartyLegRef[] = [{ bank: sourceBank, tx }];
  if (scope === 'both') {
    const others = findCounterpartyLegs(tx, sourceBank, bankAccounts);
    for (const o of others) {
      if (!o.tx.refunded && o.tx.disputeStatus !== 'Refunded') {
        legsToRefund.push(o);
      }
    }
  }

  const nowIso = new Date().toISOString();
  const refundReceiptId = generateBankTxId('RF', sourceBank.branchCode || 'REF');
  const cleanReason = reason?.trim() || 'Transaction refunded';

  const bankPatchMap = new Map<string, RefundBankPatch>();
  const cardPatchMap = new Map<string, RefundCardPatch>();
  const merchantPatchMap = new Map<string, RefundMerchantPatch>();
  const summaryLines: string[] = [];

  for (const leg of legsToRefund) {
    const { bank, tx: legTx } = leg;
    const rawEmr = typeof legTx.amountEmr === 'number' && Number.isFinite(legTx.amountEmr) ? legTx.amountEmr : 0;
    const rawIon = typeof legTx.amountIon === 'number' && Number.isFinite(legTx.amountIon) ? legTx.amountIon : 0;

    let emeraldDelta = 0;
    let matIonDelta = 0;
    let pointsDelta = 0;
    let pointsEarnedDelta = 0;
    let pointsRedeemedDelta = 0;

    const isCredit = isCreditSpendLeg(legTx);
    if (isCredit && rawEmr < 0) {
      const card = legTx.cardId ? bankCards.find((c) => c.id === legTx.cardId) : undefined;
      if (card) {
        const cur = cardPatchMap.get(card.id) || { card, creditUsedDelta: 0 };
        cur.creditUsedDelta = round2(cur.creditUsedDelta + rawEmr); // reduces creditUsedEmr
        cardPatchMap.set(card.id, cur);
        summaryLines.push(`Card •••• ${card.cardLast4} balance reduced by ${Math.abs(rawEmr).toLocaleString()} EMR`);
      } else {
        emeraldDelta = -rawEmr;
      }
    } else {
      emeraldDelta = -rawEmr;
    }

    // Only reverse MAT Vault balance when this leg actually moved MAT Vault (not EMR-denominated dual displays)
    const isMatLeg =
      rawIon !== 0 &&
      (legTx.type === 'PointsRedeem' ||
        rawEmr === 0 ||
        (legTx.note || '').toLowerCase().includes('mat'));
    if (isMatLeg) {
      matIonDelta = round2(-rawIon);
    }

    if (legTx.type === 'PointsRedeem') {
      const restoredPts = parseRedeemedPointsFromNote(legTx.note);
      if (restoredPts > 0) {
        pointsDelta += restoredPts;
        pointsRedeemedDelta -= restoredPts;
      }
    } else if (isPointsEarningSpendLeg(legTx)) {
      const earned =
        typeof legTx.pointsEarned === 'number' && legTx.pointsEarned > 0
          ? legTx.pointsEarned
          : emrToRewardPoints(Math.abs(rawEmr));
      if (earned > 0) {
        pointsDelta -= earned;
        pointsEarnedDelta -= earned;
      }
    }

    if (legTx.type === 'MerchantSale' && legTx.merchantDocId) {
      const mr = merchants.find((m) => m.docId === legTx.merchantDocId);
      if (mr) {
        const curMr = merchantPatchMap.get(mr.id) || {
          merchant: mr,
          totalSalesDelta: 0,
          totalTaxAccruedDelta: 0,
          cardTaxCollectedDelta: 0,
          cardTaxPaidDelta: 0,
        };
        const grossSale = Math.abs(rawEmr);
        curMr.totalSalesDelta = round2(curMr.totalSalesDelta - grossSale);
        const taxAmt = parseSalesTaxFromNote(legTx.note);
        if (taxAmt > 0) curMr.totalTaxAccruedDelta = round2(curMr.totalTaxAccruedDelta - taxAmt);
        if ((legTx.cardTaxEmr ?? 0) > 0) {
          if (legTx.cardTaxPaidBy === 'Customer') {
            curMr.cardTaxCollectedDelta = round2(curMr.cardTaxCollectedDelta - (legTx.cardTaxEmr ?? 0));
          } else if (legTx.cardTaxPaidBy === 'Merchant') {
            curMr.cardTaxPaidDelta = round2(curMr.cardTaxPaidDelta - (legTx.cardTaxEmr ?? 0));
          }
        }
        merchantPatchMap.set(mr.id, curMr);
      }
    }

    const existingPatch = bankPatchMap.get(bank.id);
    if (existingPatch) {
      existingPatch.originalTxIdsToMark.push(legTx.id);
      existingPatch.emeraldDelta = round2(existingPatch.emeraldDelta + emeraldDelta);
      existingPatch.matIonDelta = round2(existingPatch.matIonDelta + matIonDelta);
      existingPatch.pointsDelta = round2(existingPatch.pointsDelta + pointsDelta);
      existingPatch.pointsEarnedDelta = round2(existingPatch.pointsEarnedDelta + pointsEarnedDelta);
      existingPatch.pointsRedeemedDelta = round2(existingPatch.pointsRedeemedDelta + pointsRedeemedDelta);
    } else {
      const refundTx: BankTransaction = {
        id: `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        txId: refundReceiptId,
        refundOfTxId: legTx.txId || legTx.id,
        timestamp: nowIso,
        type: 'Refund',
        ...(emeraldDelta !== 0 ? { amountEmr: round2(emeraldDelta) } : {}),
        ...(matIonDelta !== 0 ? { amountIon: round2(matIonDelta) } : {}),
        counterparty: `Refund · ${legTx.counterparty || legTx.type}`.slice(0, 80),
        branchCode: bank.branchCode,
        tellerMark: actorMark.slice(0, 80),
        merchantDocId: legTx.merchantDocId,
        note: `Refund of ${legTx.txId || legTx.type} (${scope === 'both' ? 'Both Sides' : 'Single Side'}): ${cleanReason}`.slice(0, 320),
      };
      bankPatchMap.set(bank.id, {
        bank,
        originalTxIdsToMark: [legTx.id],
        refundTx,
        emeraldDelta: round2(emeraldDelta),
        matIonDelta: round2(matIonDelta),
        pointsDelta: round2(pointsDelta),
        pointsEarnedDelta: round2(pointsEarnedDelta),
        pointsRedeemedDelta: round2(pointsRedeemedDelta),
      });
    }

    const parts: string[] = [];
    if (emeraldDelta !== 0) parts.push(`${emeraldDelta > 0 ? '+' : ''}${emeraldDelta.toLocaleString()} EMR`);
    if (matIonDelta !== 0) parts.push(`${matIonDelta > 0 ? '+' : ''}${matIonDelta} ION MAT`);
    if (pointsDelta !== 0) parts.push(`${pointsDelta > 0 ? '+' : ''}${pointsDelta} pts`);
    summaryLines.push(`${bank.docId}: ${parts.join(', ') || 'marked refunded'}`);
  }

  return {
    refundReceiptId,
    originalTxId: tx.txId || tx.id,
    scope,
    bankPatches: Array.from(bankPatchMap.values()),
    cardPatches: Array.from(cardPatchMap.values()),
    merchantPatches: Array.from(merchantPatchMap.values()),
    summaryLines,
  };
}

export async function executeTransactionRefundPlan(
  plan: TransactionRefundPlan,
  upsertDoc: RefundUpsertDocFn,
  actorMark: string
): Promise<void> {
  const nowIso = new Date().toISOString();

  for (const bp of plan.bankPatches) {
    const markSet = new Set(bp.originalTxIdsToMark);
    const updatedOriginalTxs = (bp.bank.transactions || []).map((t) =>
      markSet.has(t.id)
        ? { ...t, refunded: true, disputeStatus: 'Refunded' as const }
        : t
    );
    const nextTxs = [bp.refundTx, ...updatedOriginalTxs].slice(0, 100);
    const patch: Record<string, unknown> = {
      transactions: nextTxs,
      lastMovementAt: nowIso,
    };
    if (bp.emeraldDelta !== 0) {
      patch.emeraldBalance = Math.max(0, Math.round((bp.bank.emeraldBalance ?? 0) + bp.emeraldDelta));
    }
    if (bp.matIonDelta !== 0) {
      patch.matVaultIon = Math.max(0, roundIonTenths((bp.bank.matVaultIon ?? 0) + bp.matIonDelta));
    }
    if (bp.pointsDelta !== 0) {
      patch.rewardPoints = Math.max(0, roundRewardPoints((bp.bank.rewardPoints ?? 0) + bp.pointsDelta));
    }
    if (bp.pointsEarnedDelta !== 0) {
      patch.totalRewardPointsEarned = Math.max(
        0,
        roundRewardPoints((bp.bank.totalRewardPointsEarned ?? 0) + bp.pointsEarnedDelta)
      );
    }
    if (bp.pointsRedeemedDelta !== 0) {
      patch.totalRewardPointsRedeemed = Math.max(
        0,
        roundRewardPoints((bp.bank.totalRewardPointsRedeemed ?? 0) + bp.pointsRedeemedDelta)
      );
    }

    await upsertDoc('finance', bp.bank.id, patch, false);

    try {
      const alrDocId = generateDocId('ALR', bp.bank.branchCode || 'REF');
      await upsertDoc(
        'finance',
        `fin_alr_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        {
          kind: 'bank_alert',
          docId: alrDocId.slice(0, 40),
          citizenDocId: (bp.bank.citizenDocId || '').slice(0, 40),
          bankAccountId: bp.bank.id.slice(0, 128),
          bankDocId: bp.bank.docId.slice(0, 40),
          branchCode: (bp.bank.branchCode || 'BR-MAIN').slice(0, 32),
          alertType: 'CardActivity',
          severity: 'info',
          title: `Refund Processed: ${plan.originalTxId}`.slice(0, 120),
          message: `Receipt ${plan.refundReceiptId} (${plan.scope === 'both' ? 'both sides' : 'single side'}) on ${bp.bank.docId}. ${bp.refundTx.note}`.slice(0, 320),
          ...(bp.emeraldDelta !== 0 ? { amountEmr: Math.abs(bp.emeraldDelta) } : {}),
          read: false,
          status: 'Active',
          madeByMark: actorMark.slice(0, 80),
        },
        true
      );
    } catch {
      // Non-fatal alert error
    }
  }

  for (const cp of plan.cardPatches) {
    await upsertDoc(
      'finance',
      cp.card.id,
      {
        creditUsedEmr: Math.max(0, round2((cp.card.creditUsedEmr ?? 0) + cp.creditUsedDelta)),
      },
      false
    );
  }

  for (const mp of plan.merchantPatches) {
    await upsertDoc(
      'finance',
      mp.merchant.id,
      {
        totalSalesEmr: Math.max(0, round2((mp.merchant.totalSalesEmr ?? 0) + mp.totalSalesDelta)),
        totalTaxAccruedEmr: Math.max(0, round2((mp.merchant.totalTaxAccruedEmr ?? 0) + mp.totalTaxAccruedDelta)),
        cardTaxCollectedEmr: Math.max(0, round2((mp.merchant.cardTaxCollectedEmr ?? 0) + mp.cardTaxCollectedDelta)),
        cardTaxPaidEmr: Math.max(0, round2((mp.merchant.cardTaxPaidEmr ?? 0) + mp.cardTaxPaidDelta)),
      },
      false
    );
  }
}
