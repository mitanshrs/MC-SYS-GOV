import { FinanceRecord } from '../types/civic';

/**
 * Hard System Maximums & Default Payment/Card Limits (EMR)
 */
export const MAX_CREDIT_SPENDING_LIMIT_EMR = 50000;
export const MIN_CREDIT_SPENDING_LIMIT_EMR = 100;

export const MAX_DEBIT_TRANSACTION_LIMIT_EMR = 5000;
export const DEFAULT_DEBIT_TRANSACTION_LIMIT_EMR = 1500;

export const DEBIT_WITHDRAWAL_MAX_PCT = 0.7; // 70% of linked Bank Account balance for all Debit cards
export const DEFAULT_DEBIT_WITHDRAWAL_LIMIT_EMR = 800;

export const CREDIT_WITHDRAWAL_MAX_PCT = 0.3; // 30% of Credit Card Bank Spending Limit
export const QPAY_MAX_PCT_OF_TX_LIMIT = 0.5; // 50% of Card Transaction Limit

export const MAX_BANK_UPI_PAY_LIMIT_EMR = 10000;
export const DEFAULT_BANK_UPI_PAY_LIMIT_EMR = 2000;

export const MAX_USERNAME_WITHDRAW_LIMIT_EMR = 1000;
export const MAX_APP_CODE_WITHDRAW_LIMIT_EMR = 10000;
export const MAX_BIG_PAYMENT_ALERT_EMR = 50000;

/**
 * Quick Pay (Q Pay) is strictly available on Visa and Mastercard networks only.
 */
export function isQuickPayNetworkEligible(card?: Pick<FinanceRecord, 'cardNetwork'> | null): boolean {
  if (!card) return false;
  return card.cardNetwork === 'Visa' || card.cardNetwork === 'Mastercard';
}

export function getMaxDebitWithdrawalLimitEmr(linkedBankBalanceEmr?: number | null): number {
  if (linkedBankBalanceEmr === undefined || linkedBankBalanceEmr === null) {
    return 0;
  }
  const bal = Math.max(0, Number(linkedBankBalanceEmr) || 0);
  return Math.floor(bal * DEBIT_WITHDRAWAL_MAX_PCT);
}

/**
 * Computes all effective limits and hard maximums for a Debit or Credit Card.
 */
export function getCardLimits(card: FinanceRecord, linkedBankBalanceEmr?: number | null) {
  const isCredit = card.cardType === 'Credit';
  const qPayEligible = isQuickPayNetworkEligible(card);

  // Bank-set Spending Limit (Credit cards only)
  const bankSpendingLimitEmr = isCredit
    ? Math.min(
        MAX_CREDIT_SPENDING_LIMIT_EMR,
        Math.max(MIN_CREDIT_SPENDING_LIMIT_EMR, card.creditLimitEmr ?? 1000)
      )
    : 0;

  // Max Transaction Limit
  const maxTransactionLimitEmr = isCredit
    ? bankSpendingLimitEmr
    : MAX_DEBIT_TRANSACTION_LIMIT_EMR;

  const rawTxLimit =
    card.transactionLimitEmr ??
    (isCredit ? bankSpendingLimitEmr : DEFAULT_DEBIT_TRANSACTION_LIMIT_EMR);
  const transactionLimitEmr = Math.min(
    maxTransactionLimitEmr,
    Math.max(1, Number(rawTxLimit) || maxTransactionLimitEmr)
  );

  // Max Withdrawal Limit:
  // - Credit Card: 30% of Bank Spending Limit
  // - Debit Card: 70% of linked Bank Account balance (or saved custom limit when balance isn't supplied)
  const hasBankBalance =
    linkedBankBalanceEmr !== undefined &&
    linkedBankBalanceEmr !== null &&
    Number.isFinite(Number(linkedBankBalanceEmr));

  const maxWithdrawalLimitEmr = isCredit
    ? Math.max(1, Math.floor(bankSpendingLimitEmr * CREDIT_WITHDRAWAL_MAX_PCT))
    : hasBankBalance
      ? getMaxDebitWithdrawalLimitEmr(linkedBankBalanceEmr)
      : Math.max(0, Number(card.cardWithdrawalLimitEmr ?? DEFAULT_DEBIT_WITHDRAWAL_LIMIT_EMR));

  const rawWithdrawLimit =
    card.cardWithdrawalLimitEmr ??
    (isCredit ? maxWithdrawalLimitEmr : Math.min(maxWithdrawalLimitEmr, DEFAULT_DEBIT_WITHDRAWAL_LIMIT_EMR));
  const withdrawalLimitEmr = Math.min(
    maxWithdrawalLimitEmr,
    Math.max(0, Number(rawWithdrawLimit) || 0)
  );

  // Quick Pay (Q Pay): Visa & Mastercard only, disabled by default, max 50% of Transaction Limit
  const maxQuickPayLimitEmr = qPayEligible
    ? Math.max(1, Math.floor(transactionLimitEmr * QPAY_MAX_PCT_OF_TX_LIMIT))
    : 0;

  const quickPayEnabled = qPayEligible && card.quickPayEnabled === true;

  const rawQPayLimit = card.quickPayLimitEmr ?? maxQuickPayLimitEmr;
  const quickPayLimitEmr = qPayEligible
    ? Math.min(maxQuickPayLimitEmr, Math.max(1, Number(rawQPayLimit) || maxQuickPayLimitEmr))
    : 0;

  // UPI Pay Limit (RuPay Credit Cards): capped by Transaction Limit
  const isRuPayCreditUpi =
    isCredit && card.cardNetwork === 'RuPay' && card.upiCreditEnabled !== false;
  const maxUpiPayLimitEmr = isRuPayCreditUpi ? transactionLimitEmr : 0;
  const rawUpiLimit = card.upiPayLimitEmr ?? maxUpiPayLimitEmr;
  const upiPayLimitEmr = isRuPayCreditUpi
    ? Math.min(maxUpiPayLimitEmr, Math.max(1, Number(rawUpiLimit) || maxUpiPayLimitEmr))
    : 0;

  return {
    isCredit,
    qPayEligible,
    bankSpendingLimitEmr,
    maxBankSpendingLimitEmr: MAX_CREDIT_SPENDING_LIMIT_EMR,
    transactionLimitEmr,
    maxTransactionLimitEmr,
    withdrawalLimitEmr,
    maxWithdrawalLimitEmr,
    quickPayEnabled,
    quickPayLimitEmr,
    maxQuickPayLimitEmr,
    isRuPayCreditUpi,
    upiPayLimitEmr,
    maxUpiPayLimitEmr,
  };
}

/**
 * Computes effective bank account UPI Pay Limit and Withdrawal Limits.
 */
export function getBankAccountLimits(bank?: FinanceRecord | null) {
  const upiPayLimitEmr = Math.min(
    MAX_BANK_UPI_PAY_LIMIT_EMR,
    Math.max(1, bank?.upiPayLimitEmr ?? DEFAULT_BANK_UPI_PAY_LIMIT_EMR)
  );
  const usernameWithdrawLimitEmr = Math.min(
    MAX_USERNAME_WITHDRAW_LIMIT_EMR,
    Math.max(0, bank?.usernameWithdrawLimitEmr ?? 250)
  );
  const appCodeWithdrawLimitEmr = Math.min(
    MAX_APP_CODE_WITHDRAW_LIMIT_EMR,
    Math.max(usernameWithdrawLimitEmr, bank?.appCodeWithdrawLimitEmr ?? 1500)
  );
  const bigPaymentAlertEmr = Math.min(
    MAX_BIG_PAYMENT_ALERT_EMR,
    Math.max(0, bank?.bigPaymentAlertEmr ?? 500)
  );

  return {
    upiPayLimitEmr,
    maxUpiPayLimitEmr: MAX_BANK_UPI_PAY_LIMIT_EMR,
    usernameWithdrawLimitEmr,
    maxUsernameWithdrawLimitEmr: MAX_USERNAME_WITHDRAW_LIMIT_EMR,
    appCodeWithdrawLimitEmr,
    maxAppCodeWithdrawLimitEmr: MAX_APP_CODE_WITHDRAW_LIMIT_EMR,
    bigPaymentAlertEmr,
    maxBigPaymentAlertEmr: MAX_BIG_PAYMENT_ALERT_EMR,
  };
}
