import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Building2,
  Calculator,
  Download,
  ExternalLink,
  Fingerprint,
  KeyRound,
  Landmark,
  Lock,
  LogOut,
  MessageSquare,
  MoreHorizontal,
  Receipt,
  Send,
  ShieldCheck,
  Store,
  X,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { verifySecret } from '../lib/security';
import {
  getCitizenOtpDigits,
  getOtpLockStatus,
  isCitizenOtpMode,
  issueOrReuseOtpChallenge,
  verifyAndConsumeOtpPin,
} from '../lib/otpPin';
import {
  hasAnyDeviceAuthCredential,
  isAutoDeviceAuthEnabled,
  verifyDeviceAuth,
} from '../lib/deviceAuth';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { CivicBankView } from './CivicBankView';
import { BankPayView } from './BankPayView';
import { BankRequestsAlertsView } from './BankRequestsAlertsView';
import { BankSecurityPinsPanel } from './BankSecurityPinsPanel';
import { InstallAppsModal, PWAInstallButton } from './InstallAppsHub';
import { MoneyItemCalculatorPanel } from './MoneyItemCalculatorPanel';
import { CitizenBillsAndHistoryView } from './CitizenBillsAndHistoryView';
import { UiThemeButton } from './UiThemeProvider';
import { MessagesView } from './MessagesView';
import { getUnreadMessageCountForCitizen } from '../lib/messages';

type BankAppTab = 'banking' | 'pay' | 'messages' | 'bills' | 'alerts' | 'calculator' | 'security';

export function CivicBankApp() {
  const {
    registry,
    activeCitizen,
    bankAccounts,
    bankCards,
    bankRequests,
    bankAlerts,
    messages,
    operatorSession,
    lockedAppMode,
    switchWorkspace,
    signOutCitizen,
    upsertDoc,
    notify,
  } = useCivic();

  const { isInstalled } = usePWAInstall();
  const [tab, setTab] = useState<BankAppTab>('banking');
  const [showAppsModal, setShowAppsModal] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);

  // Lock screen state (enforced whenever Bank PIN, One-Time PIN, or Device Auth is configured)
  const isOtpMode = isCitizenOtpMode(activeCitizen);
  const otpDigits = getCitizenOtpDigits(activeCitizen);
  const hasBankPin = Boolean(activeCitizen?.bankPinSet && activeCitizen?.bankPinHash);
  const hasPinMethod = hasBankPin || isOtpMode;
  const hasDeviceAuthReady = Boolean(
    activeCitizen?.deviceAuthEnabled &&
      activeCitizen?.docId &&
      hasAnyDeviceAuthCredential(activeCitizen.docId, activeCitizen.passkeys)
  );
  const lockEnabled = hasPinMethod || hasDeviceAuthReady;

  const [unlocked, setUnlocked] = useState<boolean>(() => !lockEnabled);
  const [enteredPin, setEnteredPin] = useState('');
  const [lockError, setLockError] = useState('');
  const [lockHint, setLockHint] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [otpSending, setOtpSending] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const autoLockPromptedRef = useRef(false);
  const autoOtpSentRef = useRef(false);
  const isLockedRef = useRef(!unlocked);
  isLockedRef.current = !unlocked;

  const otpLock = useMemo(
    () => getOtpLockStatus(activeCitizen, nowMs),
    [activeCitizen, nowMs]
  );

  useEffect(() => {
    if (unlocked || !isOtpMode) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [unlocked, isOtpMode]);

  const handleSendLockOtp = useCallback(
    async (forceNotify: boolean) => {
      if (!activeCitizen || !isOtpMode) return;
      setOtpSending(true);
      setLockError('');
      try {
        const res = await issueOrReuseOtpChallenge({
          citizen: activeCitizen,
          actionLabel: 'Unlock Civic Bank App',
          upsertDoc,
          forceNotify,
        });
        setLockHint(
          res.reused
            ? `Active ${res.digits}-digit One-Time PIN re-sent via push notification.`
            : `${res.digits}-digit One-Time PIN sent via push notification & locked for 2 minutes.`
        );
      } catch {
        setLockError('Could not send One-Time PIN alert. Tap Resend to retry.');
      } finally {
        setOtpSending(false);
      }
    },
    [activeCitizen, isOtpMode, upsertDoc]
  );

  // If citizen switches or lock wasn't set initially, keep in sync safely
  useEffect(() => {
    if (!lockEnabled) {
      setUnlocked(true);
    }
  }, [lockEnabled]);

  const handleBiometricUnlock = useCallback(
    async (isAutoTrigger = false) => {
      if (!activeCitizen) return;
      setLockError('');
      setLockHint('');
      setUnlockBusy(true);
      try {
        const res = await verifyDeviceAuth(activeCitizen.docId, activeCitizen.passkeys);
        if (!isLockedRef.current) return;
        if (!res.ok) {
          if (isAutoTrigger && res.cancelled) {
            setLockHint(
              'Device Auth was dismissed. Tap "Unlock with Device Auth" or enter your Bank PIN.'
            );
          } else {
            setLockError(res.error || 'Device authentication failed.');
          }
          return;
        }
        setUnlocked(true);
        notify('Unlocked Civic Bank with Device Auth', 'success');
      } finally {
        setUnlockBusy(false);
      }
    },
    [activeCitizen, notify]
  );

  // Auto-press Device Auth & send One-Time PIN whenever the Bank App lock screen is shown
  useEffect(() => {
    if (unlocked) {
      autoLockPromptedRef.current = false;
      autoOtpSentRef.current = false;
      return;
    }
    if (lockEnabled && isOtpMode && !autoOtpSentRef.current) {
      autoOtpSentRef.current = true;
      void handleSendLockOtp(false);
    }
    if (
      lockEnabled &&
      hasDeviceAuthReady &&
      isAutoDeviceAuthEnabled() &&
      !autoLockPromptedRef.current
    ) {
      autoLockPromptedRef.current = true;
      void handleBiometricUnlock(true);
    }
  }, [unlocked, lockEnabled, isOtpMode, hasDeviceAuthReady, handleBiometricUnlock, handleSendLockOtp]);

  const myBanks = useMemo(
    () =>
      activeCitizen
        ? bankAccounts.filter((b) => b.citizenDocId === activeCitizen.docId)
        : [],
    [bankAccounts, activeCitizen]
  );

  const myCards = useMemo(
    () =>
      activeCitizen
        ? bankCards.filter((c) => c.citizenDocId === activeCitizen.docId)
        : [],
    [bankCards, activeCitizen]
  );

  if (!activeCitizen) return null;

  const emrPerIon = registry?.emrPerIon ?? 1;
  const totalEmr = myBanks.reduce((sum, b) => sum + (b.emeraldBalance ?? 0), 0);

  const myPendingOtps = bankRequests.filter(
    (r) =>
      r.citizenDocId === activeCitizen.docId &&
      (r.requestType === 'WithdrawalCode' || r.requestType === 'AgentAccess') &&
      r.status === 'Pending'
  );
  const myPendingTransfers = bankRequests.filter(
    (r) =>
      r.citizenDocId === activeCitizen.docId &&
      r.requestType === 'BranchTransfer' &&
      r.status === 'Pending'
  );
  const myUnreadAlerts = bankAlerts.filter(
    (a) => a.citizenDocId === activeCitizen.docId && !a.read
  );
  const alertBadge =
    myPendingOtps.length + myPendingTransfers.length + myUnreadAlerts.length;
  const unreadMessagesBadge = getUnreadMessageCountForCitizen(messages, activeCitizen.docId);

  const handlePinUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setLockError('');
    setUnlockBusy(true);
    try {
      if (isOtpMode) {
        const res = await verifyAndConsumeOtpPin({
          citizen: activeCitizen,
          enteredPin: enteredPin.trim(),
          upsertDoc,
        });
        if (!res.ok) {
          setLockError(res.error || 'Incorrect One-Time PIN.');
          setEnteredPin('');
          return;
        }
        setEnteredPin('');
        setUnlocked(true);
        notify('Unlocked Civic Bank with One-Time PIN (PIN rotated)', 'success');
        return;
      }

      if (!activeCitizen.bankPinHash) {
        setLockError('No Bank PIN configured. Use Device Auth to unlock.');
        return;
      }
      const ok = await verifySecret(enteredPin.trim(), activeCitizen.bankPinHash);
      if (!ok) {
        setLockError('Incorrect Bank PIN. Please try again.');
        setEnteredPin('');
        return;
      }
      setEnteredPin('');
      setUnlocked(true);
    } finally {
      setUnlockBusy(false);
    }
  };

  // Dedicated Bank App Lock Screen (PC & Mobile scaled)
  if (!unlocked && lockEnabled) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4 sm:p-6 pt-safe pb-safe">
        <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm space-y-5">
          <div className="text-center space-y-2">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-700 text-white flex items-center justify-center shadow-xs">
              <Landmark className="w-7 h-7" />
            </div>
            <p className="text-[11px] font-mono font-semibold text-emerald-700">
              Civic Bank &amp; UPI · App Locked
            </p>
            <h1 className="text-xl font-bold text-slate-900">
              {activeCitizen.username}
            </h1>
            <p className="text-xs font-mono text-slate-500">
              {activeCitizen.docId} · {myBanks.length} account{myBanks.length === 1 ? '' : 's'}
            </p>
          </div>

          {hasDeviceAuthReady && (
            <div className="space-y-2">
              <button
                type="button"
                disabled={unlockBusy}
                onClick={() => void handleBiometricUnlock(false)}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl disabled:opacity-60 cursor-pointer transition-colors"
              >
                <Fingerprint className="w-5 h-5" />
                <span>{unlockBusy ? 'Verifying Device...' : 'Unlock with Device Auth'}</span>
              </button>
              {lockHint && (
                <p className="text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-center">
                  {lockHint}
                </p>
              )}
            </div>
          )}

          {hasPinMethod && (
            <form onSubmit={(e) => void handlePinUnlock(e)} className="space-y-3">
              {hasDeviceAuthReady && (
                <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-slate-400">
                  <div className="flex-1 h-px bg-slate-200" />
                  <span>{isOtpMode ? 'or unlock with One-Time PIN' : 'or unlock with Bank PIN'}</span>
                  <div className="flex-1 h-px bg-slate-200" />
                </div>
              )}
              {isOtpMode && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5 text-center space-y-1.5">
                  <p className="text-[11px] font-semibold text-amber-900">
                    {otpSending
                      ? 'Sending One-Time PIN via push...'
                      : otpLock.locked
                        ? `One-Time PIN locked · ${Math.floor(otpLock.secondsRemaining / 60)}:${String(otpLock.secondsRemaining % 60).padStart(2, '0')} left`
                        : 'One-Time PIN expired'}
                  </p>
                  <button
                    type="button"
                    disabled={otpSending}
                    onClick={() => void handleSendLockOtp(true)}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-white text-amber-900 border border-amber-300 rounded-lg hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
                  >
                    {otpLock.locked ? 'Resend Push Code' : 'Send New Push Code'}
                  </button>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5 text-center">
                  {isOtpMode
                    ? `Enter ${otpDigits}-Digit One-Time PIN`
                    : 'Enter Bank App PIN (4–6 digits)'}
                </label>
                <input
                  type={isOtpMode ? 'text' : 'password'}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={isOtpMode ? otpDigits : 6}
                  autoFocus={!hasDeviceAuthReady}
                  required
                  value={enteredPin}
                  onChange={(e) =>
                    setEnteredPin(
                      e.target.value
                        .replace(/\D/g, '')
                        .slice(0, isOtpMode ? otpDigits : 6)
                    )
                  }
                  placeholder={'•'.repeat(isOtpMode ? otpDigits : 4)}
                  autoComplete={isOtpMode ? 'one-time-code' : 'off'}
                  className="w-full px-4 py-3 text-center text-xl font-mono tracking-[0.25em] sm:tracking-[0.55em] bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                />
              </div>

              {lockError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-center">
                  {lockError}
                </p>
              )}

              <button
                type="submit"
                disabled={unlockBusy || enteredPin.length < (isOtpMode ? otpDigits : 4)}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl disabled:opacity-50 cursor-pointer"
              >
                <Lock className="w-4 h-4" />
                <span>
                  {unlockBusy
                    ? 'Unlocking...'
                    : isOtpMode
                      ? 'Verify & Rotate PIN'
                      : 'Unlock Civic Bank'}
                </span>
              </button>
            </form>
          )}

          {!hasPinMethod && lockError && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-center">
              {lockError}
            </p>
          )}

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <button
              type="button"
              onClick={() => switchWorkspace('cz', 'citizen')}
              className="hover:text-blue-700 cursor-pointer"
            >
              Open CZ Portal
            </button>
            <button
              type="button"
              onClick={signOutCitizen}
              className="hover:text-red-700 cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const essentialNavItems: {
    id: BankAppTab;
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }[] = [
    { id: 'banking', label: 'Accounts & Cards', mobileLabel: 'Accounts', icon: Landmark },
    { id: 'pay', label: 'Pay & Transfer', mobileLabel: 'Pay', icon: Send },
    {
      id: 'messages',
      label: 'Messages',
      mobileLabel: 'Chats',
      icon: MessageSquare,
      count: unreadMessagesBadge > 0 ? unreadMessagesBadge : undefined,
    },
    { id: 'bills', label: 'Bills & Dues', mobileLabel: 'Bills', icon: Receipt },
    {
      id: 'alerts',
      label: 'Requests & Alerts',
      mobileLabel: 'Alerts',
      icon: Bell,
      count: alertBadge > 0 ? alertBadge : undefined,
    },
  ];

  const isInMoreTab = tab === 'calculator' || tab === 'security';
  const activeTabLabel =
    tab === 'calculator'
      ? 'Item & Carry Calculator'
      : tab === 'security'
        ? 'PINs, OTP & Push Alerts'
        : essentialNavItems.find((n) => n.id === tab)?.label || 'Accounts & Cards';

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row overflow-x-clip max-w-full">
      {/* Desktop / Tablet Sidebar Rail */}
      <aside className="hidden lg:flex flex-col w-60 shrink-0 sticky top-0 h-screen bg-white border-r border-slate-200">
        <div className="px-5 py-4 border-b border-slate-200 bg-emerald-700 text-white">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-white/15 flex items-center justify-center shrink-0">
              <Landmark className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <p className="font-display text-sm font-bold truncate">Civic Bank &amp; UPI</p>
              <p className="text-[11px] font-mono text-emerald-100 truncate">
                {activeCitizen.username} · {activeCitizen.docId}
              </p>
            </div>
          </div>
          <div className="mt-3 pt-2.5 border-t border-emerald-600/70">
            <p className="text-[10px] uppercase tracking-wider text-emerald-100">Total Balance</p>
            <p className="text-lg font-bold font-mono tabular-nums">
              {totalEmr.toLocaleString()} EMR
            </p>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
          {essentialNavItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setShowMoreMenu(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-emerald-50 text-emerald-900'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-emerald-700' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.count !== undefined && (
                  <span className="font-mono text-[11px] font-semibold text-red-700">
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}

          <div className="pt-2 mt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setShowMoreMenu(true)}
              className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                isInMoreTab
                  ? 'bg-emerald-50 text-emerald-900'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <MoreHorizontal
                  className={`w-4 h-4 shrink-0 ${
                    isInMoreTab ? 'text-emerald-700' : 'text-slate-400'
                  }`}
                />
                <span className="truncate">
                  {isInMoreTab ? `More (${activeTabLabel})` : 'More Tools & Settings'}
                </span>
              </span>
            </button>
          </div>
        </nav>

        <div className="p-3 border-t border-slate-200 space-y-1.5">
          {lockEnabled && (
            <button
              type="button"
              onClick={() => setUnlocked(false)}
              className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg cursor-pointer whitespace-nowrap"
            >
              <Lock className="w-4 h-4" />
              <span>Lock Bank App</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowMoreMenu(true)}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <ExternalLink className="w-4 h-4 text-slate-400" />
            <span>Apps, Portal &amp; Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top App Bar (Mobile + Desktop) */}
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex items-center justify-between gap-3 sticky top-0 z-20 pt-safe">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="lg:hidden w-8 h-8 rounded-lg bg-emerald-700 text-white flex items-center justify-center shrink-0">
              <Landmark className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-slate-900 truncate lg:hidden">
                Civic Bank · {totalEmr.toLocaleString()} EMR
              </p>
              <p className="text-[11px] font-mono text-slate-500 truncate lg:hidden">
                {activeCitizen.username} ({activeCitizen.docId})
              </p>
              <div className="hidden lg:block text-xs text-slate-500 truncate">
                <span className="font-semibold text-emerald-700">Civic Bank App</span>
                <span className="mx-2">/</span>
                <span className="font-semibold text-slate-900">{activeTabLabel}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden md:inline text-xs font-mono text-slate-500 tabular-nums">
              1 ION = {emrPerIon} EMR
            </span>
            <UiThemeButton compact className="hidden sm:inline-flex" />
            {lockEnabled && (
              <button
                type="button"
                onClick={() => setUnlocked(false)}
                className="lg:hidden p-2 text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg cursor-pointer"
                aria-label="Lock Bank App"
                title="Lock Bank App"
              >
                <Lock className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowAppsModal(true)}
              className="lg:hidden p-2 text-slate-600 bg-slate-50 border border-slate-200 rounded-lg cursor-pointer"
              aria-label="Switch or Install Apps"
              title="Switch or Install Apps"
            >
              <Download className="w-4 h-4" />
            </button>
            <PWAInstallButton compact />
          </div>
        </header>

        {/* Scrollable Content with safe bottom padding on mobile */}
        <main className="flex-1 min-w-0 max-w-6xl w-full mx-auto p-4 sm:p-6 pb-24 lg:pb-8 space-y-5 overflow-x-clip">
          {/* Prompt to set Bank PIN / Device Auth if not configured yet */}
          {!lockEnabled && tab !== 'security' && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-emerald-950">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  <strong>Secure Your Civic Bank App:</strong> Set a Bank PIN, UPI PIN, Card PIN, and enable <strong>Device Auth</strong> (biometrics / screen lock).
                </span>
              </div>
              <button
                type="button"
                onClick={() => setTab('security')}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
              >
                Set PINs &amp; Device Auth →
              </button>
            </div>
          )}

          {/* Live 6-digit OTP Banner */}
          {myPendingOtps.length > 0 && tab !== 'alerts' && (
            <div className="bg-blue-50 border border-blue-300 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-blue-950">
                <Bell className="w-4 h-4 text-blue-700 shrink-0" />
                <span>
                  <strong>Bank App Verification Code Ready:</strong> {myPendingOtps.length} active withdrawal code waiting.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setTab('alerts')}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
              >
                View Code →
              </button>
            </div>
          )}

          {tab === 'pay' && <BankPayView citizen={activeCitizen} viewScope="pay" />}

          {tab === 'messages' && (
            <MessagesView citizen={activeCitizen} onOpenPay={() => setTab('pay')} />
          )}

          {tab === 'bills' && (
            <CitizenBillsAndHistoryView
              scopedCitizen={activeCitizen}
              allowCashRegistration
            />
          )}

          {tab === 'banking' && (
            <CivicBankView
              scopedCitizenDocId={activeCitizen.docId}
              readOnly
              hideSecuritySection
            />
          )}

          {tab === 'alerts' && (
            <BankRequestsAlertsView scopedCitizenDocId={activeCitizen.docId} />
          )}

          {tab === 'calculator' && (
            <MoneyItemCalculatorPanel emrPerIon={emrPerIon} />
          )}

          {tab === 'security' && (
            <BankSecurityPinsPanel
              citizen={activeCitizen}
              citizenBanks={myBanks}
              citizenCards={myCards}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (Essentials + More) */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 pb-safe">
        <div className="grid grid-cols-6 h-14">
          {essentialNavItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setShowMoreMenu(false);
                }}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
                  active ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {item.count !== undefined && (
                    <span className="absolute -top-1 -right-2 min-w-4 h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-mono font-bold flex items-center justify-center">
                      {item.count}
                    </span>
                  )}
                </div>
                <span className="truncate whitespace-nowrap">{item.mobileLabel}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setShowMoreMenu(true)}
            className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
              isInMoreTab || showMoreMenu ? 'text-emerald-700' : 'text-slate-500'
            }`}
          >
            <MoreHorizontal className="w-5 h-5" />
            <span className="truncate whitespace-nowrap">More</span>
          </button>
        </div>
      </nav>

      {/* More Menu Drawer / Modal */}
      {showMoreMenu && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
          onClick={() => setShowMoreMenu(false)}
        >
          <div
            className="w-full max-h-[88vh] overflow-y-auto sm:max-w-sm bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl p-5 pb-safe space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">More Bank Tools &amp; Menu</h2>
                <p className="text-[11px] text-slate-500">
                  Secondary settings, calculators, and workspace switches
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMoreMenu(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                aria-label="Close more menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-1">
                Tools &amp; Security
              </p>
              <button
                type="button"
                onClick={() => {
                  setTab('security');
                  setShowMoreMenu(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-xs font-semibold rounded-xl cursor-pointer text-left ${
                  tab === 'security'
                    ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                    : 'text-slate-800 hover:bg-slate-50 border border-transparent'
                }`}
              >
                <KeyRound className="w-4 h-4 text-emerald-700 shrink-0" />
                <div className="min-w-0">
                  <p>PINs, One-Time OTP &amp; Push Alerts</p>
                  <p className="text-[10px] font-normal text-slate-500">
                    Fixed/30s PIN, Device Auth &amp; alert preferences
                  </p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => {
                  setTab('calculator');
                  setShowMoreMenu(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 text-xs font-semibold rounded-xl cursor-pointer text-left ${
                  tab === 'calculator'
                    ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                    : 'text-slate-800 hover:bg-slate-50 border border-transparent'
                }`}
              >
                <Calculator className="w-4 h-4 text-blue-700 shrink-0" />
                <div className="min-w-0">
                  <p>Item &amp; Carry Calculator</p>
                  <p className="text-[10px] font-normal text-slate-500">
                    Convert money, ION &amp; EMR to item quantities
                  </p>
                </div>
              </button>
              <div className="pt-1">
                <UiThemeButton className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5" />
              </div>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-slate-100">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 px-1">
                Other Apps &amp; Workspaces
              </p>
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  switchWorkspace('cz', 'citizen');
                }}
                className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-xl cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <Store className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Merchants &amp; POS (in CZ Portal)</span>
                </span>
                <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  switchWorkspace('cz', 'citizen');
                }}
                className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-xl cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <ExternalLink className="w-4 h-4 text-slate-500 shrink-0" />
                  <span>{lockedAppMode ? 'Open CZ App' : 'Open Full CZ Portal'}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  switchWorkspace('worker', 'gov');
                }}
                className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-xl cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  <Building2 className="w-4 h-4 text-slate-500 shrink-0" />
                  <span>
                    {lockedAppMode
                      ? 'Open Work App'
                      : operatorSession
                        ? 'Switch to Work'
                        : 'Open Gov Worker'}
                  </span>
                </span>
                {operatorSession && !lockedAppMode && (
                  <span className="text-[10px] font-mono text-emerald-700 font-semibold">Live</span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  setShowAppsModal(true);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-xl cursor-pointer"
              >
                <Download className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>{isInstalled ? 'Switch / Install Apps' : 'Install Bank / CZ / Worker'}</span>
              </button>
            </div>

            <div className="space-y-1.5 pt-2 border-t border-slate-100">
              {lockEnabled && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMoreMenu(false);
                    setUnlocked(false);
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-xl cursor-pointer"
                >
                  <Lock className="w-4 h-4 shrink-0" />
                  <span>Lock Bank App</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  signOutCitizen();
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-medium text-red-700 hover:bg-red-50 rounded-xl cursor-pointer"
              >
                <LogOut className="w-4 h-4 shrink-0" />
                <span>Sign Out CZ</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <InstallAppsModal open={showAppsModal} onClose={() => setShowAppsModal(false)} />
    </div>
  );
}
