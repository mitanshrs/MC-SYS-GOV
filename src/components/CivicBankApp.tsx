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
  Receipt,
  Send,
  ShieldCheck,
  Store,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { verifySecret } from '../lib/security';
import {
  hasAnyDeviceAuthCredential,
  isAutoDeviceAuthEnabled,
  verifyDeviceAuth,
} from '../lib/deviceAuth';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { CivicBankView } from './CivicBankView';
import { BankPayView } from './BankPayView';
import { MerchantHubView } from './MerchantHubView';
import { BankRequestsAlertsView } from './BankRequestsAlertsView';
import { BankSecurityPinsPanel } from './BankSecurityPinsPanel';
import { InstallAppsModal, PWAInstallButton } from './InstallAppsHub';
import { MoneyItemCalculatorPanel } from './MoneyItemCalculatorPanel';
import { CitizenBillsAndHistoryView } from './CitizenBillsAndHistoryView';

type BankAppTab = 'pay' | 'bills' | 'merchant' | 'banking' | 'alerts' | 'calculator' | 'security';

export function CivicBankApp() {
  const {
    registry,
    activeCitizen,
    bankAccounts,
    bankCards,
    bankRequests,
    bankAlerts,
    operatorSession,
    lockedAppMode,
    switchWorkspace,
    signOutCitizen,
    notify,
  } = useCivic();

  const { isInstalled } = usePWAInstall();
  const [tab, setTab] = useState<BankAppTab>('banking');
  const [showAppsModal, setShowAppsModal] = useState(false);

  // Lock screen state (enforced whenever Bank PIN or Device Auth is configured)
  const hasBankPin = Boolean(activeCitizen?.bankPinSet && activeCitizen?.bankPinHash);
  const hasDeviceAuthReady = Boolean(
    activeCitizen?.deviceAuthEnabled &&
      activeCitizen?.docId &&
      hasAnyDeviceAuthCredential(activeCitizen.docId, activeCitizen.passkeys)
  );
  const lockEnabled = hasBankPin || hasDeviceAuthReady;

  const [unlocked, setUnlocked] = useState<boolean>(() => !lockEnabled);
  const [enteredPin, setEnteredPin] = useState('');
  const [lockError, setLockError] = useState('');
  const [lockHint, setLockHint] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);

  const autoLockPromptedRef = useRef(false);
  const isLockedRef = useRef(!unlocked);
  isLockedRef.current = !unlocked;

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

  // Auto-press Device Auth whenever the Bank App lock screen is shown
  useEffect(() => {
    if (unlocked) {
      autoLockPromptedRef.current = false;
      return;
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
  }, [unlocked, lockEnabled, hasDeviceAuthReady, handleBiometricUnlock]);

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

  const handlePinUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setLockError('');
    if (!activeCitizen.bankPinHash) {
      setLockError('No Bank PIN configured. Use Device Auth to unlock.');
      return;
    }
    setUnlockBusy(true);
    try {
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

          {hasBankPin && (
            <form onSubmit={(e) => void handlePinUnlock(e)} className="space-y-3">
              {hasDeviceAuthReady && (
                <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-slate-400">
                  <div className="flex-1 h-px bg-slate-200" />
                  <span>or unlock with Bank PIN</span>
                  <div className="flex-1 h-px bg-slate-200" />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5 text-center">
                  Enter Bank App PIN (4–6 digits)
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={6}
                  autoFocus={!hasDeviceAuthReady}
                  required
                  value={enteredPin}
                  onChange={(e) =>
                    setEnteredPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="••••"
                  autoComplete="off"
                  className="w-full px-4 py-3 text-center text-xl font-mono tracking-[0.55em] bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/20 focus:border-emerald-700"
                />
              </div>

              {lockError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-center">
                  {lockError}
                </p>
              )}

              <button
                type="submit"
                disabled={unlockBusy || enteredPin.length < 4}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl disabled:opacity-50 cursor-pointer"
              >
                <Lock className="w-4 h-4" />
                <span>{unlockBusy ? 'Unlocking...' : 'Unlock Civic Bank'}</span>
              </button>
            </form>
          )}

          {!hasBankPin && lockError && (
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

  const navItems: {
    id: BankAppTab;
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }[] = [
    { id: 'banking', label: 'Accounts, Cards & UPI', mobileLabel: 'Accounts', icon: Landmark },
    { id: 'pay', label: 'Pay & Quick Pay', mobileLabel: 'Pay', icon: Send },
    { id: 'bills', label: 'Bills & All History', mobileLabel: 'Bills', icon: Receipt },
    { id: 'merchant', label: 'Merchant & POS', mobileLabel: 'Merchant', icon: Store },
    { id: 'calculator', label: 'Item & Carry Calc', mobileLabel: 'Calc', icon: Calculator },
    {
      id: 'alerts',
      label: 'Requests & Alerts',
      mobileLabel: 'Alerts',
      icon: Bell,
      count: alertBadge > 0 ? alertBadge : undefined,
    },
    { id: 'security', label: 'PINs & Device Auth', mobileLabel: 'PINs', icon: KeyRound },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Desktop / Tablet Sidebar Rail */}
      <aside className="hidden lg:flex flex-col w-64 shrink-0 sticky top-0 h-screen bg-white border-r border-slate-200">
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
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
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
            onClick={() => setShowAppsModal(true)}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4 text-emerald-700" />
            <span>{isInstalled ? 'Switch / Install Apps' : 'Install Bank / CZ / Worker'}</span>
          </button>
          <button
            type="button"
            onClick={() => switchWorkspace('cz', 'citizen')}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <span className="flex items-center gap-2">
              <ExternalLink className="w-4 h-4" />
              <span>{lockedAppMode ? 'Open CZ App' : 'Open Full CZ Portal'}</span>
            </span>
          </button>
          <button
            type="button"
            onClick={() => switchWorkspace('worker', 'gov')}
            className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <span className="flex items-center gap-2">
              <Building2 className="w-4 h-4 text-slate-500" />
              <span>
                {lockedAppMode
                  ? 'Open Work App'
                  : operatorSession
                  ? 'Switch to Work'
                  : 'Open Gov Worker'}
              </span>
            </span>
            {lockedAppMode ? (
              <ExternalLink className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            ) : (
              operatorSession && (
                <span className="text-[10px] font-mono text-emerald-700 font-semibold">Live</span>
              )
            )}
          </button>
          <button
            type="button"
            onClick={signOutCitizen}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out CZ</span>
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
                <span className="font-semibold text-slate-900">
                  {navItems.find((n) => n.id === tab)?.label}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden md:inline text-xs font-mono text-slate-500 tabular-nums">
              1 ION = {emrPerIon} EMR
            </span>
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
        <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-8 max-w-6xl w-full mx-auto space-y-5">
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

          {tab === 'pay' && <BankPayView citizen={activeCitizen} />}

          {tab === 'bills' && (
            <CitizenBillsAndHistoryView
              scopedCitizen={activeCitizen}
              allowCashRegistration
            />
          )}

          {tab === 'merchant' && (
            <MerchantHubView scopedCitizenDocId={activeCitizen.docId} />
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

      {/* Mobile Bottom Navigation Bar (Thumb-Friendly, Safe Area Aware) */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 pb-safe">
        <div className="grid grid-cols-7 h-14">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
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
        </div>
      </nav>

      <InstallAppsModal open={showAppsModal} onClose={() => setShowAppsModal(false)} />
    </div>
  );
}
