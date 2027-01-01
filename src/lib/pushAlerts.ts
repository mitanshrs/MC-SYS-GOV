import { BankTransaction, Citizen, FinanceRecord } from '../types/civic';
import { formatMat, generateDocId } from './currency';

export type PushAlertCategory =
  | 'otp_pin'
  | 'withdrawal'
  | 'deposit'
  | 'upi_transfer'
  | 'cards_pos'
  | 'requests_codes'
  | 'bills_taxes'
  | 'security_account'
  | 'transit_gov'
  | 'messages';

export interface PushCategoryMeta {
  id: PushAlertCategory;
  label: string;
  description: string;
}

export const PUSH_CATEGORY_META: PushCategoryMeta[] = [
  {
    id: 'otp_pin',
    label: 'One-Time PIN Codes',
    description: '30s rotating transaction PINs & 2-minute lock alerts',
  },
  {
    id: 'withdrawal',
    label: 'Cash Withdrawals',
    description: 'Branch withdrawals with verification method & amount',
  },
  {
    id: 'deposit',
    label: 'Cash Deposits',
    description: 'Deposits, chest verifications & deposit reversals',
  },
  {
    id: 'upi_transfer',
    label: 'UPI & Bank Transfers',
    description: 'UPI sends/receives, bank transfers, payment# & branch moves',
  },
  {
    id: 'cards_pos',
    label: 'Cards, Quick Pay & Rewards',
    description: 'Debit/credit spends, Quick Pay, cashback, points & freezes',
  },
  {
    id: 'requests_codes',
    label: 'Authorization Codes & Requests',
    description: 'Withdrawal OTPs, agent access codes, branch transfers & disputes',
  },
  {
    id: 'bills_taxes',
    label: 'Bills, Taxes & Refunds',
    description: 'Itemized purchase/sale bills, taxes, postpaid & refunds',
  },
  {
    id: 'security_account',
    label: 'Security & Account Changes',
    description: 'PIN mode changes, limits, passkeys, interest & warnings',
  },
  {
    id: 'transit_gov',
    label: 'Transit, Plots & Civic Records',
    description: 'Passes, approvals, plot claims, bans, clearances & payouts',
  },
  {
    id: 'messages',
    label: 'Direct & Group Messages',
    description: 'In-app & web alerts for new chats, encrypted messages, and photos',
  },
];

export interface PushNotificationPrefs {
  enabled: boolean;
  browserPush: boolean;
  soundChime: boolean;
  categories: Record<PushAlertCategory, boolean>;
}

const PREFS_STORAGE_KEY = 'civic_push_prefs_v1';

export function getDefaultPushPrefs(): PushNotificationPrefs {
  return {
    enabled: true,
    browserPush: true,
    soundChime: true,
    categories: {
      otp_pin: true,
      withdrawal: true,
      deposit: true,
      upi_transfer: true,
      cards_pos: true,
      requests_codes: true,
      bills_taxes: true,
      security_account: true,
      transit_gov: true,
      messages: true,
    },
  };
}

export function loadPushPrefs(): PushNotificationPrefs {
  const defaults = getDefaultPushPrefs();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PushNotificationPrefs>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : defaults.enabled,
      browserPush:
        typeof parsed.browserPush === 'boolean'
          ? parsed.browserPush
          : defaults.browserPush,
      soundChime:
        typeof parsed.soundChime === 'boolean' ? parsed.soundChime : defaults.soundChime,
      categories: {
        ...defaults.categories,
        ...(parsed.categories || {}),
      },
    };
  } catch {
    return defaults;
  }
}

export function savePushPrefs(prefs: PushNotificationPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    window.dispatchEvent(new CustomEvent('civic-push-prefs-changed', { detail: prefs }));
  } catch {
    // Ignore storage quota errors
  }
}

export function isBrowserPushSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getBrowserPushPermission(): NotificationPermission | 'unsupported' {
  if (!isBrowserPushSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestBrowserPushPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (!isBrowserPushSupported()) return 'unsupported';
  try {
    const perm = await Notification.requestPermission();
    return perm;
  } catch {
    return Notification.permission;
  }
}

export function playPushChime(severity: 'info' | 'warning' | 'high' = 'info'): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const baseFreq = severity === 'high' ? 880 : severity === 'warning' ? 660 : 587.33;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.25, now + 0.08);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.07, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
    osc.onended = () => {
      void ctx.close();
    };
  } catch {
    // Audio playback can be blocked prior to user gesture
  }
}

export async function showNativeBrowserNotification(params: {
  title: string;
  body: string;
  tag?: string;
  severity?: 'info' | 'warning' | 'high';
}): Promise<boolean> {
  if (!isBrowserPushSupported() || Notification.permission !== 'granted') {
    return false;
  }
  const options: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
    body: params.body,
    tag: params.tag || `civic-${Date.now()}`,
    icon: '/icons/bank-192.png',
    badge: '/icons/bank-192.png',
    requireInteraction: params.severity === 'high',
    silent: false,
  };
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(params.title, options);
        return true;
      }
    }
  } catch {
    // Fall through to window Notification
  }
  try {
    new Notification(params.title, options);
    return true;
  } catch {
    return false;
  }
}

export interface InAppPushBannerItem {
  id: string;
  dedupeKey?: string;
  category: PushAlertCategory;
  severity: 'info' | 'warning' | 'high';
  title: string;
  message: string;
  code?: string;
  timestamp: number;
  amountEmr?: number;
}

type PushBannerListener = (item: InAppPushBannerItem) => void;
const bannerListeners = new Set<PushBannerListener>();
const recentDedupeMap = new Map<string, number>();

export function extractVerificationCode(text: string): string | undefined {
  if (!text) return undefined;
  const match =
    text.match(/\bcode\s+([0-9]{4,8})\b/i) ||
    text.match(/\bpin\s+([0-9]{4,8})\b/i) ||
    text.match(/\botp[:\s]+([0-9]{4,8})\b/i);
  return match ? match[1] : undefined;
}

export function subscribeInAppPushBanners(listener: PushBannerListener): () => void {
  bannerListeners.add(listener);
  return () => {
    bannerListeners.delete(listener);
  };
}

export function dispatchPushAlert(params: {
  dedupeKey?: string;
  category: PushAlertCategory;
  severity?: 'info' | 'warning' | 'high';
  title: string;
  message: string;
  code?: string;
  amountEmr?: number;
  skipPrefs?: boolean;
}): void {
  const prefs = loadPushPrefs();
  if (!params.skipPrefs) {
    if (!prefs.enabled) return;
    if (prefs.categories[params.category] === false) return;
  }

  const now = Date.now();
  if (params.dedupeKey) {
    const prev = recentDedupeMap.get(params.dedupeKey);
    if (prev && now - prev < 8000) return;
    recentDedupeMap.set(params.dedupeKey, now);
    if (recentDedupeMap.size > 200) {
      for (const [k, ts] of recentDedupeMap.entries()) {
        if (now - ts > 60000) recentDedupeMap.delete(k);
      }
    }
  }

  const severity = params.severity || 'info';
  const code = params.code || extractVerificationCode(params.message);
  const item: InAppPushBannerItem = {
    id: `push_${now}_${Math.random().toString(36).slice(2, 8)}`,
    dedupeKey: params.dedupeKey,
    category: params.category,
    severity,
    title: params.title,
    message: params.message,
    code,
    timestamp: now,
    amountEmr: params.amountEmr,
  };

  bannerListeners.forEach((cb) => {
    try {
      cb(item);
    } catch {
      // Ignore individual listener errors
    }
  });

  if (prefs.soundChime) {
    playPushChime(severity);
  }
  if (prefs.browserPush) {
    void showNativeBrowserNotification({
      title: params.title,
      body: params.message,
      tag: params.dedupeKey || item.id,
      severity,
    });
  }
}

export function mapAlertTypeToCategory(
  alertType?: FinanceRecord['alertType']
): PushAlertCategory {
  switch (alertType) {
    case 'OtpPin':
      return 'otp_pin';
    case 'Withdrawal':
      return 'withdrawal';
    case 'Deposit':
    case 'DepositMismatch':
      return 'deposit';
    case 'Transfer':
    case 'PaymentRequest':
    case 'BigPayment':
      return 'upi_transfer';
    case 'CardActivity':
    case 'CardReward':
      return 'cards_pos';
    case 'WithdrawalCode':
    case 'AgentAccess':
    case 'FraudDispute':
    case 'BranchChange':
      return 'requests_codes';
    case 'Bill':
      return 'bills_taxes';
    case 'Transit':
      return 'transit_gov';
    case 'LimitChange':
    case 'InterestPayout':
    case 'Security':
    case 'Account':
    default:
      return 'security_account';
  }
}

export function formatTxPushAlert(
  tx: BankTransaction,
  bank: FinanceRecord,
  citizen?: Citizen
): {
  category: PushAlertCategory;
  severity: 'info' | 'warning' | 'high';
  title: string;
  message: string;
  amountEmr?: number;
} {
  const amt = Number(tx.amountEmr ?? 0);
  const ion = Number(tx.amountIon ?? 0);
  const amtText =
    amt > 0
      ? `${formatMat(amt)} EMR`
      : ion > 0
        ? `${formatMat(ion)} ION`
        : 'Transaction';
  const branchText = tx.branchCode ? ` at ${tx.branchCode}` : '';
  const counterparty = tx.counterparty ? ` · ${tx.counterparty}` : '';
  const acct = bank.docId || 'Bank Account';
  const noteLower = (tx.note || '').toLowerCase();

  let verifyHint = '';
  if (noteLower.includes('device auth') || noteLower.includes('passkey')) {
    verifyHint = ' with Device Auth verification';
  } else if (noteLower.includes('otp') || noteLower.includes('one-time')) {
    verifyHint = ' with One-Time PIN verification';
  } else if (noteLower.includes('code')) {
    verifyHint = ' with App Code verification';
  } else if (noteLower.includes('username')) {
    verifyHint = ' with username verification';
  } else if (noteLower.includes('pin')) {
    verifyHint = ' with PIN verification';
  } else if (citizen?.username && (tx.type === 'Withdrawal' || tx.type === 'Deposit')) {
    verifyHint = ` with ${citizen.username} verification`;
  }

  switch (tx.type) {
    case 'Withdrawal':
      return {
        category: 'withdrawal',
        severity: amt >= 500 ? 'high' : 'warning',
        title: `${amtText} Withdrawn`,
        message: `${amtText} withdrawn from ${acct}${verifyHint}${branchText}.${tx.note ? ` ${tx.note}` : ''}`,
        amountEmr: amt || undefined,
      };
    case 'Deposit':
      return {
        category: 'deposit',
        severity: 'info',
        title: `${amtText} Deposited`,
        message: `${amtText} deposited to ${acct}${branchText}.${tx.note ? ` ${tx.note}` : ''}`,
        amountEmr: amt || undefined,
      };
    case 'DepositReversal':
      return {
        category: 'deposit',
        severity: 'high',
        title: `Deposit Reversed (${amtText})`,
        message: `${amtText} reversed on ${acct} due to verification mismatch.${tx.note ? ` ${tx.note}` : ''}`,
        amountEmr: amt || undefined,
      };
    case 'UPIPayment':
      return {
        category: 'upi_transfer',
        severity: amt >= 500 ? 'warning' : 'info',
        title: `UPI Payment · ${amtText}`,
        message: `${amtText} on ${acct}${counterparty}${verifyHint}. ${tx.note || ''}`.trim(),
        amountEmr: amt || undefined,
      };
    case 'CreditCardUPI':
      return {
        category: 'upi_transfer',
        severity: 'info',
        title: `Credit Card UPI · ${amtText}`,
        message: `${amtText} via RuPay Credit UPI${counterparty}${tx.cardLast4 ? ` (••${tx.cardLast4})` : ''}.`,
        amountEmr: amt || undefined,
      };
    case 'Transfer':
      return {
        category: 'upi_transfer',
        severity: amt >= 500 ? 'warning' : 'info',
        title: `Bank Transfer · ${amtText}`,
        message: `${amtText} on ${acct}${counterparty}. ${tx.note || ''}`.trim(),
        amountEmr: amt || undefined,
      };
    case 'BranchTransfer':
      return {
        category: 'requests_codes',
        severity: 'info',
        title: `Branch Changed`,
        message: `${acct} branch updated${branchText}. ${tx.note || ''}`.trim(),
      };
    case 'PaymentRequest':
      return {
        category: 'upi_transfer',
        severity: 'info',
        title: `Payment # Settled · ${amtText}`,
        message: `${amtText} on ${acct}${counterparty}. ${tx.note || ''}`.trim(),
        amountEmr: amt || undefined,
      };
    case 'QuickPay':
      return {
        category: 'cards_pos',
        severity: 'info',
        title: `Quick Pay · ${amtText}`,
        message: `${amtText} paid via Quick Pay${tx.merchantName ? ` to ${tx.merchantName}` : counterparty}.`,
        amountEmr: amt || undefined,
      };
    case 'CreditCardSpend':
      return {
        category: 'cards_pos',
        severity: amt >= 500 ? 'warning' : 'info',
        title: `Card Spend · ${amtText}`,
        message: `${amtText} charged to ${tx.cardNetwork || 'Card'}${tx.cardLast4 ? ` ••${tx.cardLast4}` : ''}${tx.merchantName ? ` at ${tx.merchantName}` : counterparty}.`,
        amountEmr: amt || undefined,
      };
    case 'CreditCardBill':
      return {
        category: 'bills_taxes',
        severity: 'info',
        title: `Credit Card Bill Paid · ${amtText}`,
        message: `${amtText} paid from ${acct}${tx.cardLast4 ? ` toward card ••${tx.cardLast4}` : ''}.`,
        amountEmr: amt || undefined,
      };
    case 'MerchantSale':
      return {
        category: 'bills_taxes',
        severity: 'info',
        title: `Sale Received · ${amtText}`,
        message: `${amtText} received by ${tx.merchantName || acct}${counterparty}.`,
        amountEmr: amt || undefined,
      };
    case 'Exchange':
      return {
        category: 'upi_transfer',
        severity: 'info',
        title: `Currency Exchange`,
        message: `${acct}: ${tx.note || amtText}`,
        amountEmr: amt || undefined,
      };
    case 'TaxPayment':
      return {
        category: 'bills_taxes',
        severity: 'info',
        title: `Tax Paid · ${amtText}`,
        message: `${amtText} paid from ${acct}. ${tx.note || ''}`.trim(),
        amountEmr: amt || undefined,
      };
    case 'CardPaymentTax':
      return {
        category: 'bills_taxes',
        severity: 'info',
        title: `Card Payment Tax · ${amtText}`,
        message: `${amtText} card tax recorded on ${acct}. ${tx.note || ''}`.trim(),
        amountEmr: amt || undefined,
      };
    case 'PostpaidSettlement':
      return {
        category: 'bills_taxes',
        severity: 'info',
        title: `Postpaid Bill Settled · ${amtText}`,
        message: `${amtText} settled on ${acct}. ${tx.note || ''}`.trim(),
        amountEmr: amt || undefined,
      };
    case 'PassPurchase':
      return {
        category: 'transit_gov',
        severity: 'info',
        title: `Transit Pass Paid · ${amtText}`,
        message: `${amtText} paid from ${acct} for transit pass.`,
        amountEmr: amt || undefined,
      };
    case 'PriorityFee':
      return {
        category: 'transit_gov',
        severity: 'info',
        title: `Priority Fee Paid · ${amtText}`,
        message: `${amtText} priority processing fee charged on ${acct}.`,
        amountEmr: amt || undefined,
      };
    case 'CommissionPayout':
      return {
        category: 'transit_gov',
        severity: 'info',
        title: `Commission Received · ${amtText}`,
        message: `${amtText} commission credited to ${acct}.`,
        amountEmr: amt || undefined,
      };
    case 'InterestPayout':
      return {
        category: 'security_account',
        severity: 'info',
        title: `Interest Credited · ${amtText}`,
        message: `${amtText} savings interest added to ${acct}.`,
        amountEmr: amt || undefined,
      };
    case 'CreditInterest':
      return {
        category: 'security_account',
        severity: 'warning',
        title: `Credit Interest Accrued · ${amtText}`,
        message: `${amtText} interest applied on card${tx.cardLast4 ? ` ••${tx.cardLast4}` : ''}.`,
        amountEmr: amt || undefined,
      };
    case 'Refund':
    case 'GambleRefund':
      return {
        category: 'bills_taxes',
        severity: 'info',
        title: `Refund Credited · ${amtText}`,
        message: `${amtText} refunded to ${acct}. ${tx.note || ''}`.trim(),
        amountEmr: amt || undefined,
      };
    case 'CashbackPayout':
    case 'TierReward':
      return {
        category: 'cards_pos',
        severity: 'info',
        title: `Card Reward · ${amtText}`,
        message: `${amtText} reward credited on ${acct}. ${tx.note || ''}`.trim(),
        amountEmr: amt || undefined,
      };
    case 'PointsRedeem':
    case 'PointsEarned':
      return {
        category: 'cards_pos',
        severity: 'info',
        title: tx.type === 'PointsRedeem' ? `Reward Points Redeemed` : `Reward Points Earned`,
        message: `${acct}: ${tx.note || amtText}`,
        amountEmr: amt || undefined,
      };
    default:
      return {
        category: 'upi_transfer',
        severity: 'info',
        title: `Account Activity · ${amtText}`,
        message: `${acct}: ${tx.note || tx.type}`,
        amountEmr: amt || undefined,
      };
  }
}

export type UpsertDocFn = (
  coll:
    | 'citizens'
    | 'officers'
    | 'approvals'
    | 'passes'
    | 'properties'
    | 'finance'
    | 'registry'
    | 'transit'
    | 'bills',
  id: string,
  data: Record<string, unknown>,
  isCreate?: boolean
) => Promise<void>;

export async function emitCivicAlert(
  upsertDoc: UpsertDocFn,
  params: {
    citizenDocId: string;
    alertType: NonNullable<FinanceRecord['alertType']>;
    severity?: 'info' | 'warning' | 'high';
    title: string;
    message: string;
    amountEmr?: number;
    bankAccountId?: string;
    bankDocId?: string;
    branchCode?: string;
    madeByMark?: string;
    status?: string;
    code?: string;
    dispatchLocal?: boolean;
  }
): Promise<string> {
  const alertDocId = generateDocId('ALR');
  const alertId = `alr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const safeTitle = params.title.trim().slice(0, 118);
  const safeMessage = params.message.trim().slice(0, 315);
  const severity = params.severity || 'info';

  const payload: Record<string, unknown> = {
    kind: 'bank_alert',
    docId: alertDocId,
    citizenDocId: params.citizenDocId,
    alertType: params.alertType.slice(0, 32),
    severity: severity.slice(0, 16),
    title: safeTitle,
    message: safeMessage,
    read: false,
    status: (params.status || 'Active').slice(0, 40),
    madeByMark: (params.madeByMark || params.citizenDocId || 'SYSTEM').slice(0, 100),
  };
  if (typeof params.amountEmr === 'number' && Number.isFinite(params.amountEmr)) {
    payload.amountEmr = params.amountEmr;
  }
  if (params.bankAccountId) payload.bankAccountId = params.bankAccountId.slice(0, 80);
  if (params.bankDocId) payload.bankDocId = params.bankDocId.slice(0, 40);
  if (params.branchCode) payload.branchCode = params.branchCode.slice(0, 32);

  await upsertDoc('finance', alertId, payload, true);

  if (params.dispatchLocal !== false) {
    dispatchPushAlert({
      dedupeKey: `alert:${alertId}`,
      category: mapAlertTypeToCategory(params.alertType),
      severity,
      title: safeTitle,
      message: safeMessage,
      code: params.code,
      amountEmr: params.amountEmr,
    });
  }

  return alertDocId;
}
