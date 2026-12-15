import { BankTransaction, CardNetwork, FinanceRecord } from '../types/civic';
import { getCardLimits } from './bankLimits';

/**
 * ---------------------------------------------------------------------------
 * 1. CARD CHARGE VERIFICATION THRESHOLDS (POS)
 * ---------------------------------------------------------------------------
 * - Below expThresholdPct (11%–30%, user-set, default 20%): Card Number only
 * - expThresholdPct to < 50%: Card Number + EXP required
 * - >= 50%: Card Number + EXP + Card PIN required
 */
export const MIN_CARD_EXP_THRESHOLD_PCT = 11;
export const MAX_CARD_EXP_THRESHOLD_PCT = 30;
export const DEFAULT_CARD_EXP_THRESHOLD_PCT = 20;
export const CARD_PIN_REQUIRED_THRESHOLD_PCT = 50;

export function clampCardExpThresholdPct(value?: number | null): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_CARD_EXP_THRESHOLD_PCT;
  return Math.min(
    MAX_CARD_EXP_THRESHOLD_PCT,
    Math.max(MIN_CARD_EXP_THRESHOLD_PCT, Math.round(num))
  );
}

export type CardVerificationTier = 'number_only' | 'exp_required' | 'pin_required';

export interface CardVerificationCheck {
  tier: CardVerificationTier;
  requiresExp: boolean;
  requiresPin: boolean;
  expThresholdPct: number;
  pinThresholdPct: number;
  baseLimitEmr: number;
  expThresholdEmr: number;
  pinThresholdEmr: number;
  pctOfLimit: number;
}

export function getCardVerificationRequirement(
  card: FinanceRecord,
  chargeAmountEmr: number
): CardVerificationCheck {
  const limits = getCardLimits(card);
  const expThresholdPct = clampCardExpThresholdPct(card.cardExpThresholdPct);
  const baseLimitEmr = limits.isCredit
    ? limits.bankSpendingLimitEmr
    : limits.transactionLimitEmr;

  const safeLimit = Math.max(1, baseLimitEmr);
  const pctOfLimit = (Math.max(0, chargeAmountEmr) / safeLimit) * 100;

  const expThresholdEmr = Math.round(((safeLimit * expThresholdPct) / 100) * 100) / 100;
  const pinThresholdEmr =
    Math.round(((safeLimit * CARD_PIN_REQUIRED_THRESHOLD_PCT) / 100) * 100) / 100;

  let tier: CardVerificationTier = 'number_only';
  if (pctOfLimit >= CARD_PIN_REQUIRED_THRESHOLD_PCT) {
    tier = 'pin_required';
  } else if (pctOfLimit >= expThresholdPct) {
    tier = 'exp_required';
  }

  return {
    tier,
    requiresExp: tier === 'exp_required' || tier === 'pin_required',
    requiresPin: tier === 'pin_required',
    expThresholdPct,
    pinThresholdPct: CARD_PIN_REQUIRED_THRESHOLD_PCT,
    baseLimitEmr: safeLimit,
    expThresholdEmr,
    pinThresholdEmr,
    pctOfLimit: Math.round(pctOfLimit * 10) / 10,
  };
}

/**
 * ---------------------------------------------------------------------------
 * 2. CREDIT CARD INTEREST RATES (NETWORK-BASED)
 * ---------------------------------------------------------------------------
 */
export const CREDIT_CARD_MONTHLY_INTEREST_PCT: Record<CardNetwork, number> = {
  RuPay: 1.5, // Domestic network — lowest rate (18% APR)
  Visa: 2.5, // Standard international (30% APR)
  Mastercard: 3.0, // Premium international (36% APR)
};

export function getCreditCardInterestRatePct(
  card?: Pick<FinanceRecord, 'cardNetwork' | 'interestRatePct'> | null
): number {
  if (!card) return CREDIT_CARD_MONTHLY_INTEREST_PCT.RuPay;
  if (typeof card.interestRatePct === 'number' && card.interestRatePct > 0) {
    return card.interestRatePct;
  }
  const net = card.cardNetwork ?? 'RuPay';
  return CREDIT_CARD_MONTHLY_INTEREST_PCT[net] ?? 2.0;
}

export function calculateMonthlyCreditCardInterest(card: FinanceRecord): {
  ratePct: number;
  annualAprPct: number;
  principalUsedEmr: number;
  accruedInterestEmr: number;
  nextCycleInterestEmr: number;
  totalDueEmr: number;
} {
  const ratePct = getCreditCardInterestRatePct(card);
  const annualAprPct = Math.round(ratePct * 12 * 10) / 10;
  const principalUsedEmr = Math.max(0, Number(card.creditUsedEmr ?? 0));
  const storedInterestEmr = Math.max(0, Number(card.creditInterestAccruedEmr ?? 0));
  const nextCycleInterestEmr =
    principalUsedEmr > 0
      ? Math.round(((principalUsedEmr * ratePct) / 100) * 100) / 100
      : 0;
  // Automatically apply the card network's interest to unpaid balances without double-charging stored accrual
  const accruedInterestEmr =
    principalUsedEmr > 0
      ? Math.max(storedInterestEmr, nextCycleInterestEmr)
      : storedInterestEmr;
  const totalDueEmr = Math.round((principalUsedEmr + accruedInterestEmr) * 100) / 100;

  return {
    ratePct,
    annualAprPct,
    principalUsedEmr,
    accruedInterestEmr,
    nextCycleInterestEmr,
    totalDueEmr,
  };
}

/**
 * ---------------------------------------------------------------------------
 * 3. CARD PAYMENT PROCESSING TAX (MDR) — RuPay & UPI ARE FREE (0%)
 * ---------------------------------------------------------------------------
 */
export const CARD_PAYMENT_TAX_PCT: Record<CardNetwork, number> = {
  RuPay: 0, // Free like IRL
  Visa: 2.0,
  Mastercard: 2.5,
};

export const UPI_PAYMENT_TAX_PCT = 0; // Free like IRL

export function getCardPaymentTaxRatePct(network?: CardNetwork | null): number {
  if (!network) return 0;
  return CARD_PAYMENT_TAX_PCT[network] ?? 0;
}

export function calculateCardPaymentTax(
  subtotalEmr: number,
  network?: CardNetwork | null,
  chargeCustomer?: boolean
): {
  taxRatePct: number;
  isFreeNetwork: boolean;
  cardTaxEmr: number;
  customerTotalEmr: number;
  merchantNetEmr: number;
  paidBy: 'Free' | 'Customer' | 'Merchant';
} {
  const safeSubtotal = Math.max(0, Number(subtotalEmr) || 0);
  const taxRatePct = getCardPaymentTaxRatePct(network);
  const isFreeNetwork = taxRatePct === 0;
  const cardTaxEmr = isFreeNetwork
    ? 0
    : Math.round(((safeSubtotal * taxRatePct) / 100) * 100) / 100;

  if (isFreeNetwork || cardTaxEmr <= 0) {
    return {
      taxRatePct: 0,
      isFreeNetwork: true,
      cardTaxEmr: 0,
      customerTotalEmr: safeSubtotal,
      merchantNetEmr: safeSubtotal,
      paidBy: 'Free',
    };
  }

  if (chargeCustomer) {
    return {
      taxRatePct,
      isFreeNetwork: false,
      cardTaxEmr,
      customerTotalEmr: Math.round((safeSubtotal + cardTaxEmr) * 100) / 100,
      merchantNetEmr: safeSubtotal,
      paidBy: 'Customer',
    };
  }

  return {
    taxRatePct,
    isFreeNetwork: false,
    cardTaxEmr,
    customerTotalEmr: safeSubtotal,
    merchantNetEmr: Math.max(0, Math.round((safeSubtotal - cardTaxEmr) * 100) / 100),
    paidBy: 'Merchant',
  };
}

/**
 * ---------------------------------------------------------------------------
 * 4. FRAUD REPORTABILITY & REFUND POLICY
 * ---------------------------------------------------------------------------
 * - Quick Pay: NON-REFUNDABLE unless merchant is flagged as fraud OR proof of
 *   fraud / non-user transaction is submitted and verified.
 * - Credit Card: Transactions >= 10% of TOTAL credit limit (NOT remaining) are
 *   reportable as fraud and refundable.
 */
export const CREDIT_FRAUD_REPORT_MIN_PCT = 10;

export interface TransactionDisputePolicy {
  canOpenDispute: boolean;
  disputeSourceType: 'QuickPay' | 'CreditCard' | null;
  isQuickPay: boolean;
  isCreditCard: boolean;
  nonRefundableByDefault: boolean;
  requiresFraudProof: boolean;
  merchantFlaggedFraud: boolean;
  creditMinThresholdEmr?: number;
  creditPctOfTotalLimit?: number;
  policyLabel: string;
}

export function evaluateTransactionDisputePolicy(
  tx: BankTransaction,
  cards: FinanceRecord[],
  merchants: FinanceRecord[]
): TransactionDisputePolicy {
  const isQuickPay =
    tx.type === 'QuickPay' || tx.paymentMethod === 'QuickPay';

  const matchedCard = tx.cardId
    ? cards.find((c) => c.id === tx.cardId || c.docId === tx.cardId)
    : undefined;

  const isCreditCard =
    !isQuickPay &&
    (tx.type === 'CreditCardSpend' ||
      tx.type === 'CreditCardUPI' ||
      tx.paymentMethod === 'CreditSpend' ||
      (tx.paymentMethod === 'CardPOS' && matchedCard?.cardType === 'Credit'));

  const matchedMerchant =
    tx.merchantId || tx.merchantDocId
      ? merchants.find(
          (m) =>
            (tx.merchantId && m.id === tx.merchantId) ||
            (tx.merchantDocId && m.docId === tx.merchantDocId)
        )
      : undefined;

  const merchantFlaggedFraud = Boolean(matchedMerchant?.fraudFlagged);
  const txAmountEmr = Math.abs(Number(tx.amountEmr ?? 0));

  if (isQuickPay) {
    return {
      canOpenDispute: txAmountEmr > 0 && tx.disputeStatus !== 'Pending' && !tx.refunded,
      disputeSourceType: 'QuickPay',
      isQuickPay: true,
      isCreditCard: false,
      nonRefundableByDefault: true,
      requiresFraudProof: !merchantFlaggedFraud,
      merchantFlaggedFraud,
      policyLabel: merchantFlaggedFraud
        ? 'Merchant Flagged Fraud — Refund Eligible'
        : 'Non-Refundable (Fraud / Non-User Proof Required)',
    };
  }

  if (isCreditCard) {
    const totalLimit = matchedCard
      ? getCardLimits(matchedCard).bankSpendingLimitEmr
      : 1000;
    const minThresholdEmr =
      Math.round(((totalLimit * CREDIT_FRAUD_REPORT_MIN_PCT) / 100) * 100) / 100;
    const pctOfTotal = Math.round(((txAmountEmr / Math.max(1, totalLimit)) * 100) * 10) / 10;
    const meetsThreshold = txAmountEmr >= minThresholdEmr && txAmountEmr > 0;

    return {
      canOpenDispute:
        meetsThreshold && tx.disputeStatus !== 'Pending' && !tx.refunded,
      disputeSourceType: 'CreditCard',
      isQuickPay: false,
      isCreditCard: true,
      nonRefundableByDefault: false,
      requiresFraudProof: false,
      merchantFlaggedFraud,
      creditMinThresholdEmr: minThresholdEmr,
      creditPctOfTotalLimit: pctOfTotal,
      policyLabel: meetsThreshold
        ? `Fraud Reportable & Refundable (${pctOfTotal}% of ${totalLimit} EMR total limit)`
        : `Below 10% total limit threshold (${minThresholdEmr} EMR min)`,
    };
  }

  return {
    canOpenDispute: false,
    disputeSourceType: null,
    isQuickPay: false,
    isCreditCard: false,
    nonRefundableByDefault: false,
    requiresFraudProof: false,
    merchantFlaggedFraud: false,
    policyLabel: 'Standard Ledger Entry',
  };
}

/**
 * ---------------------------------------------------------------------------
 * 5. BANK ACCOUNT AUTOMATIC IDLE-BALANCE INTEREST (2% -> 10% CURVE)
 * ---------------------------------------------------------------------------
 * Money in the bank that does not move in the last 30 days earns automatic
 * interest starting at 2.00% and scaling slowly up to a 10.00% cap.
 * Reaching 8.00% or above is intentionally very hard (requires 500,000+ EMR idle).
 */
export const BANK_INTEREST_TIERS: Array<{
  minIdleEmr: number;
  ratePct: number;
  tierName: string;
}> = [
  { minIdleEmr: 0, ratePct: 2.0, tierName: 'Base Saver' },
  { minIdleEmr: 1000, ratePct: 2.6, tierName: 'Steady Reserve' },
  { minIdleEmr: 5000, ratePct: 3.2, tierName: 'Silver Vault' },
  { minIdleEmr: 15000, ratePct: 4.0, tierName: 'Emerald Reserve' },
  { minIdleEmr: 50000, ratePct: 5.2, tierName: 'Federal Vault' },
  { minIdleEmr: 150000, ratePct: 6.5, tierName: 'Treasury Reserve' },
  { minIdleEmr: 300000, ratePct: 7.4, tierName: 'High Treasury' },
  { minIdleEmr: 500000, ratePct: 8.0, tierName: 'Sovereign Elite (8%+)' },
  { minIdleEmr: 1000000, ratePct: 9.0, tierName: 'Crown Reserve' },
  { minIdleEmr: 2000000, ratePct: 10.0, tierName: 'Apex Cap (10%)' },
];

const OUTGOING_TX_TYPES = new Set<string>([
  'Withdrawal',
  'Transfer',
  'UPIPayment',
  'QuickPay',
  'CreditCardBill',
  'TaxPayment',
  'PostpaidSettlement',
  'PassPurchase',
  'CardPaymentTax',
]);

export function computeBankInterestRatePct(idleEmr: number): {
  ratePct: number;
  tierName: string;
  nextTierMinEmr: number | null;
  nextTierRatePct: number | null;
  nextTierName: string | null;
} {
  const safeIdle = Math.max(0, Number(idleEmr) || 0);
  if (safeIdle <= 0) {
    return {
      ratePct: 2.0,
      tierName: BANK_INTEREST_TIERS[0].tierName,
      nextTierMinEmr: BANK_INTEREST_TIERS[1].minIdleEmr,
      nextTierRatePct: BANK_INTEREST_TIERS[1].ratePct,
      nextTierName: BANK_INTEREST_TIERS[1].tierName,
    };
  }

  const lastTier = BANK_INTEREST_TIERS[BANK_INTEREST_TIERS.length - 1];
  if (safeIdle >= lastTier.minIdleEmr) {
    return {
      ratePct: lastTier.ratePct,
      tierName: lastTier.tierName,
      nextTierMinEmr: null,
      nextTierRatePct: null,
      nextTierName: null,
    };
  }

  for (let i = 0; i < BANK_INTEREST_TIERS.length - 1; i++) {
    const cur = BANK_INTEREST_TIERS[i];
    const next = BANK_INTEREST_TIERS[i + 1];
    if (safeIdle >= cur.minIdleEmr && safeIdle < next.minIdleEmr) {
      const span = next.minIdleEmr - cur.minIdleEmr;
      const progress = span > 0 ? (safeIdle - cur.minIdleEmr) / span : 0;
      const interpolated = cur.ratePct + progress * (next.ratePct - cur.ratePct);
      return {
        ratePct: Math.round(interpolated * 100) / 100,
        tierName: cur.tierName,
        nextTierMinEmr: next.minIdleEmr,
        nextTierRatePct: next.ratePct,
        nextTierName: next.tierName,
      };
    }
  }

  return {
    ratePct: 2.0,
    tierName: BANK_INTEREST_TIERS[0].tierName,
    nextTierMinEmr: BANK_INTEREST_TIERS[1].minIdleEmr,
    nextTierRatePct: BANK_INTEREST_TIERS[1].ratePct,
    nextTierName: BANK_INTEREST_TIERS[1].tierName,
  };
}

export function computeBankIdleInterestSummary(bank?: FinanceRecord | null): {
  totalBalanceEmr: number;
  movedLast30DaysEmr: number;
  idleEligibleEmr: number;
  ratePct: number;
  tierName: string;
  nextTierMinEmr: number | null;
  nextTierRatePct: number | null;
  nextTierName: string | null;
  projectedMonthlyInterestEmr: number;
  totalInterestEarnedEmr: number;
  lastInterestCreditedAt?: string;
  daysSinceLastCredit: number | null;
  cycleReady: boolean;
} {
  const totalBalanceEmr = Math.max(0, Number(bank?.emeraldBalance ?? 0));
  const nowMs = Date.now();
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
  const txs = bank?.transactions ?? [];

  let movedLast30DaysEmr = 0;
  for (const tx of txs) {
    const txMs = Date.parse(tx.timestamp);
    if (!Number.isFinite(txMs) || nowMs - txMs > thirtyDaysMs) continue;
    const rawAmt = Number(tx.amountEmr ?? 0);
    // Count negative ledger movements or known outgoing transaction types
    if (rawAmt < 0) {
      movedLast30DaysEmr += Math.abs(rawAmt);
    } else if (OUTGOING_TX_TYPES.has(tx.type) && !tx.note.toLowerCase().includes('received')) {
      movedLast30DaysEmr += rawAmt;
    }
  }

  movedLast30DaysEmr = Math.round(movedLast30DaysEmr * 100) / 100;
  const idleEligibleEmr = Math.max(
    0,
    Math.round((totalBalanceEmr - movedLast30DaysEmr) * 100) / 100
  );

  const tier = computeBankInterestRatePct(idleEligibleEmr);
  const projectedMonthlyInterestEmr =
    idleEligibleEmr > 0
      ? Math.round(((idleEligibleEmr * tier.ratePct) / 100) * 100) / 100
      : 0;

  let daysSinceLastCredit: number | null = null;
  let cycleReady = true;
  if (bank?.lastInterestCreditedAt) {
    const lastMs = Date.parse(bank.lastInterestCreditedAt);
    if (Number.isFinite(lastMs)) {
      daysSinceLastCredit = Math.floor((nowMs - lastMs) / (24 * 60 * 60 * 1000));
      cycleReady = nowMs - lastMs >= thirtyDaysMs;
    }
  }

  return {
    totalBalanceEmr,
    movedLast30DaysEmr,
    idleEligibleEmr,
    ratePct: tier.ratePct,
    tierName: tier.tierName,
    nextTierMinEmr: tier.nextTierMinEmr,
    nextTierRatePct: tier.nextTierRatePct,
    nextTierName: tier.nextTierName,
    projectedMonthlyInterestEmr,
    totalInterestEarnedEmr: Math.max(0, Number(bank?.totalInterestEarnedEmr ?? 0)),
    lastInterestCreditedAt: bank?.lastInterestCreditedAt,
    daysSinceLastCredit,
    cycleReady,
  };
}
