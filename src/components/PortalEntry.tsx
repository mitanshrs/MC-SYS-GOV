import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BellOff,
  Building2,
  Calendar,
  CheckCircle2,
  Compass,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Landmark,
  Lock,
  LogOut,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  XCircle,
  Zap,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  getCurrentAppMode,
  INSTALLABLE_APPS,
} from '../hooks/usePWAInstall';
import {
  authenticateCitizenPasskey,
  isConditionalPasskeySupported,
  isPasskeySupported,
} from '../lib/deviceAuth';
import {
  evaluateLegalDocValidity,
  findLegalDocByExactId,
  formatValidityDisplay,
  getLegalDocStatusBadge,
  getLegalDocStopStatus,
  getPhysicalDisputeWindow,
} from '../lib/legalDocs';
import { SavedQuickAccount } from '../lib/quickResign';
import { StaffRecord } from '../types/civic';
import { InstallAppsModal, PWAInstallButton } from './InstallAppsHub';

function AppOpeningScreen({ appMode }: { appMode: 'hub' | 'bank' | 'cz' | 'worker' }) {
  const theme =
    appMode === 'bank'
      ? {
          bg: 'bg-gradient-to-br from-emerald-950 via-emerald-900 to-slate-950',
          badge: 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200',
          iconWrap: 'bg-emerald-600/30 border-emerald-400/50 text-emerald-100',
          bar: 'bg-emerald-400',
          title: 'Civic Bank & UPI',
          subtitle: 'Initializing encrypted Vaults, UPI Rails & Item Calculators...',
          tag: 'Bank Security Terminal',
          Icon: Landmark,
        }
      : appMode === 'worker'
      ? {
          bg: 'bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950',
          badge: 'bg-indigo-500/20 border-indigo-400/40 text-indigo-200',
          iconWrap: 'bg-indigo-600/25 border-indigo-400/40 text-indigo-100',
          bar: 'bg-indigo-400',
          title: 'Gov Worker Terminal',
          subtitle: 'Mounting Checkpoints, Bank Branch Desk & Civic World Atlas...',
          tag: 'Municipal Operations Console',
          Icon: Building2,
        }
      : appMode === 'cz'
      ? {
          bg: 'bg-gradient-to-br from-blue-950 via-slate-900 to-slate-950',
          badge: 'bg-blue-500/20 border-blue-400/40 text-blue-200',
          iconWrap: 'bg-blue-600/25 border-blue-400/40 text-blue-100',
          bar: 'bg-blue-400',
          title: 'CZ Citizen Portal',
          subtitle: 'Preparing your Citizen ID, Plots, World Map & Transit Passes...',
          tag: 'Citizen Services Portal',
          Icon: UserCheck,
        }
      : {
          bg: 'bg-gradient-to-br from-slate-950 via-blue-950 to-emerald-950',
          badge: 'bg-white/10 border-white/20 text-slate-100',
          iconWrap: 'bg-white/10 border-white/25 text-white',
          bar: 'bg-emerald-400',
          title: 'Federal Civic Registry',
          subtitle: 'Opening Universal Civic Sign-In, Land Atlas & Banking Gateway...',
          tag: 'Unified Nation Network',
          Icon: Compass,
        };

  const Icon = theme.Icon;

  return (
    <div className={`min-h-screen ${theme.bg} text-white flex items-center justify-center p-6`}>
      <div className="w-full max-w-md bg-white/5 backdrop-blur-md border border-white/15 rounded-2xl p-8 text-center space-y-5 shadow-2xl">
        <div
          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-[11px] font-mono ${theme.badge}`}
        >
          <Sparkles className="w-3 h-3" />
          <span>{theme.tag}</span>
        </div>

        <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
          <div className="absolute inset-0 rounded-2xl border border-white/20 animate-ping opacity-20" />
          <div
            className={`relative w-16 h-16 rounded-2xl border flex items-center justify-center ${theme.iconWrap}`}
          >
            {appMode !== 'hub' ? (
              <img
                src={INSTALLABLE_APPS[appMode].icon192}
                alt={theme.title}
                className="w-10 h-10 rounded-lg"
              />
            ) : (
              <Icon className="w-8 h-8" />
            )}
          </div>
        </div>

        <div className="space-y-1.5">
          <h1 className="font-display text-xl font-bold tracking-tight text-white">
            {theme.title}
          </h1>
          <p className="text-xs text-slate-300 leading-relaxed">{theme.subtitle}</p>
        </div>

        <div className="w-full h-1.5 bg-white/10 rounded-full overflow-hidden">
          <div className={`h-full w-1/2 ${theme.bar} rounded-full animate-pulse`} />
        </div>
      </div>
    </div>
  );
}

export function PortalEntry() {
  const {
    user,
    authReady,
    registryReady,
    busy,
    anonAuthError,
    registry,
    citizens,
    staff,
    legalDocs,
    activeCitizen,
    operatorSession,
    linkedWorkersForActiveCitizen,
    entryTab,
    lockedAppMode,
    switchWorkspace,
    isRegistryOwner,
    adminLockConfigured,
    signInWithGoogle,
    connectAnonymously,
    signOutGoogle,
    quickResignPrefs,
    removeQuickResignAccount,
    toggleAccountGoogleQuickResign,
    setDontAskQuickResignAccount,
    setDontAskQuickResignGlobal,
    signInWithQuickResign,
    signInCitizenWithSetupCode,
    signInCitizenWithPasskey,
    completeCitizenPasskeySignIn,
    signInOperator,
    signInWorkerViaLinkedCitizen,
    signInWorkerWithCitizenPasskey,
    signInWorkerWithPasskey,
    setupAdminLockPasscode,
    unlockAdminPanel,
    seedStarterWorld,
  } = useCivic();

  const appMode = lockedAppMode || getCurrentAppMode();
  const [mode, setMode] = useState<'citizen' | 'gov'>(() =>
    lockedAppMode
      ? lockedAppMode === 'worker'
        ? 'gov'
        : 'citizen'
      : entryTab || (appMode === 'worker' ? 'gov' : 'citizen')
  );
  useEffect(() => {
    if (lockedAppMode) {
      setMode(lockedAppMode === 'worker' ? 'gov' : 'citizen');
      return;
    }
    setMode(entryTab);
  }, [entryTab, lockedAppMode]);
  const [showInstallHub, setShowInstallHub] = useState(false);
  const [showSavedPrefs, setShowSavedPrefs] = useState(false);
  const [showLegalVerify, setShowLegalVerify] = useState(false);
  const [verifyDocInput, setVerifyDocInput] = useState('');
  const [verifyDocSubmitted, setVerifyDocSubmitted] = useState('');
  const [quickBusyId, setQuickBusyId] = useState<string | null>(null);
  const [quickError, setQuickError] = useState('');

  const [czIdentifier, setCzIdentifier] = useState('');
  const [czSecret, setCzSecret] = useState('');
  const [showCzSecret, setShowCzSecret] = useState(false);
  const [czError, setCzError] = useState('');
  const [czBusy, setCzBusy] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const conditionalAbortRef = useRef<AbortController | null>(null);

  const passkeySupported = useMemo(() => isPasskeySupported(), []);
  const anyPasskeyEnrolled = useMemo(
    () => citizens.some((c) => (c.passkeys || []).length > 0),
    [citizens]
  );
  const anyWorkerPasskeyEnrolled = useMemo(
    () => staff.some((s) => s.kind === 'worker' && s.active && (s.passkeys || []).length > 0),
    [staff]
  );

  // Silent WebAuthn Conditional UI (Passkey Autofill inside CZ ID input when supported)
  useEffect(() => {
    if (!user || !registryReady || mode !== 'citizen' || !passkeySupported || !anyPasskeyEnrolled) {
      return;
    }
    let active = true;
    const controller = new AbortController();
    conditionalAbortRef.current = controller;

    void isConditionalPasskeySupported().then(async (condOk) => {
      if (!active || !condOk) return;
      const res = await authenticateCitizenPasskey(citizens, {
        conditional: true,
        signal: controller.signal,
      });
      if (!active || !res.ok || !res.citizen || !res.passkey) return;
      await completeCitizenPasskeySignIn(res.citizen, res.passkey.id);
    });

    return () => {
      active = false;
      controller.abort();
      if (conditionalAbortRef.current === controller) {
        conditionalAbortRef.current = null;
      }
    };
  }, [user, registryReady, mode, passkeySupported, anyPasskeyEnrolled, citizens, completeCitizenPasskeySignIn]);

  const [staffMark, setStaffMark] = useState('');
  const [staffPin, setStaffPin] = useState('');
  const [showStaffPin, setShowStaffPin] = useState(false);
  const [staffError, setStaffError] = useState('');
  const [staffBusy, setStaffBusy] = useState(false);
  const [workerPasskeyBusy, setWorkerPasskeyBusy] = useState(false);
  const [czWorkerPasskeyBusy, setCzWorkerPasskeyBusy] = useState(false);
  const [czPasskeyChoices, setCzPasskeyChoices] = useState<StaffRecord[]>([]);
  const [czPasskeyVerifiedLabel, setCzPasskeyVerifiedLabel] = useState('');

  // Locked Admin Panel state
  const [showAdminUnlock, setShowAdminUnlock] = useState(false);
  const [adminPasscode, setAdminPasscode] = useState('');
  const [adminConfirmPasscode, setAdminConfirmPasscode] = useState('');
  const [adminError, setAdminError] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);

  const handleQuickResignClick = async (account: SavedQuickAccount) => {
    setQuickError('');
    setQuickBusyId(account.id);
    try {
      const res = await signInWithQuickResign(account);
      if (!res.ok) {
        setQuickError(res.error || 'Quick Re-Sign failed.');
      }
    } finally {
      setQuickBusyId(null);
    }
  };

  const handleCitizenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCzError('');
    setCzBusy(true);
    try {
      const res = await signInCitizenWithSetupCode(czIdentifier, czSecret);
      if (!res.ok) setCzError(res.error || 'Unable to sign in');
    } finally {
      setCzBusy(false);
    }
  };

  const handleCitizenPasskeySignIn = async () => {
    setCzError('');
    if (conditionalAbortRef.current) {
      conditionalAbortRef.current.abort();
      conditionalAbortRef.current = null;
    }
    setPasskeyBusy(true);
    try {
      const res = await signInCitizenWithPasskey(czIdentifier);
      if (!res.ok) {
        setCzError(res.error || 'Passkey sign-in failed.');
      }
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleGovSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStaffError('');
    setStaffBusy(true);
    try {
      const res = await signInOperator(staffMark, staffPin);
      if (!res.ok) setStaffError(res.error || 'Invalid credentials');
    } finally {
      setStaffBusy(false);
    }
  };

  const handleLinkedWorkerAutoSignIn = (workerId: string) => {
    setStaffError('');
    const res = signInWorkerViaLinkedCitizen(workerId);
    if (!res.ok) {
      setStaffError(res.error || 'Could not auto sign in to linked Gov Worker.');
    }
  };

  const handleWorkerPasskeySignIn = async () => {
    setStaffError('');
    setCzPasskeyChoices([]);
    setWorkerPasskeyBusy(true);
    try {
      const res = await signInWorkerWithPasskey(staffMark);
      if (!res.ok) {
        setStaffError(res.error || 'Gov Worker Passkey sign-in failed.');
      }
    } finally {
      setWorkerPasskeyBusy(false);
    }
  };

  const handleCzPasskeyForWorker = async () => {
    setStaffError('');
    setCzPasskeyChoices([]);
    setCzPasskeyVerifiedLabel('');
    setCzWorkerPasskeyBusy(true);
    try {
      const res = await signInWorkerWithCitizenPasskey(staffMark);
      if (!res.ok) {
        setStaffError(res.error || 'CZ Passkey sign-in for Gov Worker failed.');
        return;
      }
      if (res.needsWorkerChoice && res.matchedWorkers && res.citizen) {
        setCzPasskeyVerifiedLabel(`${res.citizen.username} (${res.citizen.docId})`);
        setCzPasskeyChoices(res.matchedWorkers);
      }
    } finally {
      setCzWorkerPasskeyBusy(false);
    }
  };

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminError('');
    setAdminBusy(true);
    try {
      if (!adminLockConfigured) {
        if (!isRegistryOwner) {
          setAdminError('Only the registry owner can initialize the Admin Panel Lock.');
          return;
        }
        if (adminPasscode.trim().length < 6) {
          setAdminError('Choose an Admin Lock Passcode of at least 6 characters.');
          return;
        }
        if (adminPasscode !== adminConfirmPasscode) {
          setAdminError('Passcodes do not match.');
          return;
        }
        const setupRes = await setupAdminLockPasscode(adminPasscode);
        if (!setupRes.ok) {
          setAdminError(setupRes.error || 'Could not configure Admin Panel Lock.');
          return;
        }
        const unlockRes = await unlockAdminPanel(adminPasscode);
        if (!unlockRes.ok) {
          setAdminError(unlockRes.error || 'Passcode set — try unlocking again.');
        }
        setAdminPasscode('');
        setAdminConfirmPasscode('');
      } else {
        const res = await unlockAdminPanel(adminPasscode);
        if (!res.ok) {
          setAdminError(res.error || 'Incorrect Admin Lock Passcode.');
          return;
        }
        setAdminPasscode('');
      }
    } finally {
      setAdminBusy(false);
    }
  };

  if (!authReady || (user && !registryReady)) {
    return <AppOpeningScreen appMode={appMode} />;
  }

  // Fallback Cloud Session Screen (shown only if disconnected or Anonymous Sign-In failed/disabled)
  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 truncate min-w-0">
            {appMode !== 'hub' ? INSTALLABLE_APPS[appMode].name : 'Federal Civic Registry'}
          </span>
          <span className="text-xs font-mono text-slate-500 hidden sm:inline">
            CZ Identity · World Atlas · Transit · Banking &amp; UPI
          </span>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-8 space-y-5">
            <div>
              <p className="text-xs font-mono text-blue-700 mb-1.5">Cloud Session Connection</p>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                Connect to Civic Cloud
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed mt-2">
                Use instant Anonymous Guest access to jump straight into the Universal CZ &amp; Worker Sign-In menu, or optionally connect with your Google account.
              </p>
            </div>

            {anonAuthError && (
              <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 text-xs text-amber-950 space-y-1">
                <p className="font-semibold">Anonymous Sign-In Unavailable</p>
                <p>{anonAuthError}</p>
              </div>
            )}

            <div className="space-y-2.5">
              <button
                onClick={() => void connectAnonymously()}
                disabled={busy}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <span>{busy ? 'Connecting...' : 'Continue Anonymously (Recommended)'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                onClick={() => void signInWithGoogle()}
                disabled={busy}
                className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <span>Sign in with Google (Optional)</span>
              </button>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3 pt-safe">
        <div className="flex items-center gap-2.5 min-w-0">
          {appMode !== 'hub' && (
            <img
              src={INSTALLABLE_APPS[appMode].icon192}
              alt={INSTALLABLE_APPS[appMode].shortName}
              className="w-7 h-7 rounded-lg border border-slate-200 shrink-0"
            />
          )}
          <span className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-900 truncate">
            {appMode === 'bank'
              ? 'Civic Bank & UPI'
              : appMode === 'worker'
              ? 'Gov Worker Terminal'
              : registry?.name || 'Federal Civic Registry'}
          </span>
        </div>
        <div className="flex items-center gap-2 sm:gap-3 text-xs text-slate-600 shrink-0">
          <PWAInstallButton compact />
          {user.isAnonymous ? (
            <button
              type="button"
              onClick={() => void signInWithGoogle()}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Google Sign-In (Optional)</span>
              <span className="sm:hidden">Google</span>
            </button>
          ) : (
            <span className="hidden md:inline truncate max-w-[180px] font-mono text-[11px]">
              {user.email}
            </span>
          )}
          <button
            onClick={() => void signOutGoogle()}
            className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            title="Disconnect session"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Disconnect</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 pb-safe">
        <div className="w-full max-w-lg space-y-5">
          {/* Active Co-Existing Session Banner (Never forces re-sign-in when switching!) */}
          {(activeCitizen || operatorSession) && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-2.5 text-xs">
              <div className="min-w-0">
                <p className="font-semibold text-emerald-950">Active Sessions Kept Alive</p>
                <p className="text-[11px] text-emerald-800 truncate">
                  {activeCitizen ? `CZ: ${activeCitizen.username} (${activeCitizen.docId})` : ''}
                  {activeCitizen && operatorSession ? ' · ' : ''}
                  {operatorSession ? `Work: ${operatorSession.officialMark}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {activeCitizen && (
                  <>
                    <button
                      type="button"
                      onClick={() => switchWorkspace('cz', 'citizen')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-800 bg-white border border-blue-200 hover:bg-blue-50 rounded-md cursor-pointer"
                    >
                      <span>{lockedAppMode && lockedAppMode !== 'cz' ? 'Open CZ App' : 'Open CZ'}</span>
                      {lockedAppMode && lockedAppMode !== 'cz' && <ExternalLink className="w-3 h-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => switchWorkspace('bank', 'citizen')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 bg-white border border-emerald-200 hover:bg-emerald-100 rounded-md cursor-pointer"
                    >
                      <span>{lockedAppMode && lockedAppMode !== 'bank' ? 'Open Bank App' : 'Open Bank'}</span>
                      {lockedAppMode && lockedAppMode !== 'bank' && <ExternalLink className="w-3 h-3" />}
                    </button>
                  </>
                )}
                {operatorSession && (
                  <button
                    type="button"
                    onClick={() => switchWorkspace('worker', 'gov')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer"
                  >
                    <span>{lockedAppMode && lockedAppMode !== 'worker' ? 'Open Work App' : 'Open Work'}</span>
                    {lockedAppMode && lockedAppMode !== 'worker' && <ExternalLink className="w-3 h-3" />}
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Empty-world one-click starter seed (Owner only) */}
          {citizens.length === 0 && isRegistryOwner && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Fresh Cloud Registry Detected
                </p>
                <p className="text-xs text-slate-600 mt-1">
                  Load the Marcus (MC) &amp; Briani (BA) starter network with Bank Branches, Doc Offices, Field Checkers, Agents, and starter CZ citizens.
                </p>
              </div>
              <button
                onClick={() => void seedStarterWorld()}
                disabled={busy}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Database className="w-3.5 h-3.5" />
                <span>{busy ? 'Loading...' : 'Load Starter Network'}</span>
              </button>
            </div>
          )}

          {/* Universal Quick Re-Sign Saved Accounts Card */}
          {(quickResignPrefs.accounts.length > 0 ||
            quickResignPrefs.dontAskGlobal ||
            quickResignPrefs.dontAskIds.length > 0) && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Zap className="w-4 h-4 text-blue-700" />
                  <p className="text-xs font-bold text-slate-900">
                    Quick Re-Sign Saved Accounts ({quickResignPrefs.accounts.length})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSavedPrefs((v) => !v)}
                  className="text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
                >
                  {showSavedPrefs ? 'Hide Settings' : 'Prompt Settings'}
                </button>
              </div>

              {quickResignPrefs.accounts.length > 0 && (
                <div className="space-y-2">
                  {quickResignPrefs.accounts.map((acct) => (
                    <div
                      key={acct.id}
                      className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-slate-900 truncate">
                          {acct.displayName}{' '}
                          <span className="font-mono text-[10px] text-slate-500">
                            ({acct.kind === 'citizen' ? 'CZ' : acct.kind === 'agent' ? 'Agent' : 'Worker'})
                          </span>
                        </p>
                        <p className="text-[11px] font-mono text-slate-500 truncate">
                          {acct.subtitle}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            toggleAccountGoogleQuickResign(
                              acct.id,
                              !acct.googleQuickResign,
                              !user.isAnonymous ? user.email || undefined : undefined
                            )
                          }
                          title="Toggle Google Sign-In verification on Quick Re-Sign"
                          className={`px-2 py-1 text-[10px] font-semibold rounded border cursor-pointer ${
                            acct.googleQuickResign
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                              : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                          }`}
                        >
                          {acct.googleQuickResign ? 'Google: ON' : 'Google: OFF'}
                        </button>
                        <button
                          type="button"
                          disabled={quickBusyId === acct.id}
                          onClick={() => void handleQuickResignClick(acct)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded disabled:opacity-60 cursor-pointer"
                        >
                          <span>
                            {quickBusyId === acct.id ? 'Signing in...' : 'Quick Re-Sign'}
                          </span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeQuickResignAccount(acct.id)}
                          aria-label={`Remove ${acct.displayName}`}
                          className="p-1 text-slate-400 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {quickError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {quickError}
                </p>
              )}

              {showSavedPrefs && (
                <div className="pt-2 border-t border-slate-200 space-y-2 text-[11px] text-slate-600">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5">
                      <BellOff className="w-3.5 h-3.5 text-slate-500" />
                      <span>
                        Save Prompts:{' '}
                        <strong className="text-slate-900">
                          {quickResignPrefs.dontAskGlobal ? 'Disabled for All Accounts' : 'Enabled'}
                        </strong>
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setDontAskQuickResignGlobal(!quickResignPrefs.dontAskGlobal)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>
                        {quickResignPrefs.dontAskGlobal
                          ? 'Re-enable Prompts for All'
                          : 'Deactivate Prompts for All'}
                      </span>
                    </button>
                  </div>
                  {quickResignPrefs.dontAskIds.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span>Muted accounts:</span>
                      {quickResignPrefs.dontAskIds.map((mutedId) => (
                        <button
                          key={mutedId}
                          type="button"
                          onClick={() => setDontAskQuickResignAccount(mutedId, false)}
                          className="px-2 py-0.5 font-mono text-[10px] bg-slate-100 hover:bg-blue-50 border border-slate-300 rounded cursor-pointer"
                          title="Click to re-enable save prompt for this account"
                        >
                          {mutedId} ×
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Universal Portal Mode Switcher (web browser only — installed standalone apps stay locked) */}
          {!lockedAppMode && (
            <div className="grid grid-cols-2 gap-2 p-1 bg-white border border-slate-200 rounded-xl">
              <button
                type="button"
                onClick={() => {
                  setMode('citizen');
                  switchWorkspace('entry', 'citizen');
                  setCzError('');
                }}
                className={`flex items-center justify-center gap-2 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  mode === 'citizen'
                    ? appMode === 'bank'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-blue-700 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                {appMode === 'bank' ? (
                  <Landmark className="w-4 h-4" />
                ) : (
                  <UserCheck className="w-4 h-4" />
                )}
                <span>{appMode === 'bank' ? 'Civic Bank Sign-In' : 'Universal CZ Sign-In'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('gov');
                  switchWorkspace('entry', 'gov');
                  setStaffError('');
                  setAdminError('');
                }}
                className={`flex items-center justify-center gap-2 py-2 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  mode === 'gov'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Building2 className="w-4 h-4" />
                <span>Gov Workers &amp; Agents</span>
              </button>
            </div>
          )}

          {mode === 'citizen' ? (
            <>
              {/* Primary Card: Universal Sign in to CZ / Civic Bank */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
                <div
                  className={`flex items-center gap-2 text-xs font-mono mb-2 ${
                    appMode === 'bank' ? 'text-emerald-700' : 'text-blue-700'
                  }`}
                >
                  {appMode === 'bank' ? (
                    <Landmark className="w-4 h-4" />
                  ) : (
                    <UserCheck className="w-4 h-4" />
                  )}
                  <span>
                    {appMode === 'bank'
                      ? 'Civic Bank App · Redirects straight to Banking & Item Calc'
                      : appMode === 'cz'
                      ? 'Citizen Portal · Redirects straight to CZ & World Map'
                      : 'Universal CZ Sign-In · Choose Citizen Portal or Civic Bank after login'}
                  </span>
                </div>
                <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                  {appMode === 'bank' ? 'Sign in to Civic Bank' : 'Sign in to your CZ'}
                </h1>
                <p className="text-sm text-slate-600 mt-1.5 mb-6">
                  {appMode === 'bank'
                    ? 'Sign in with your Citizen ID (CZ) or Minecraft username to open your standalone Civic Bank & UPI app with Bank PIN and Device Auth.'
                    : 'First-time citizens sign in using the Setup Code given by a CZ Maker, then create a private password only you know.'}
                </p>

                <form onSubmit={(e) => void handleCitizenSubmit(e)} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Citizen ID (CZ) or Minecraft Username
                    </label>
                    <input
                      type="text"
                      value={czIdentifier}
                      onChange={(e) => setCzIdentifier(e.target.value)}
                      placeholder="CZ-MC01-1001 or AlexBuilder"
                      autoComplete="username webauthn"
                      className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Setup Code or Private Password
                    </label>
                    <div className="relative">
                      <input
                        type={showCzSecret ? 'text' : 'password'}
                        value={czSecret}
                        onChange={(e) => setCzSecret(e.target.value)}
                        placeholder="Enter Setup Code (first login) or your Private Password"
                        autoComplete="current-password"
                        className="w-full pl-3.5 pr-10 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCzSecret((v) => !v)}
                        aria-label={showCzSecret ? 'Hide secret' : 'Show secret'}
                        className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showCzSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {czError && (
                    <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                      {czError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={czBusy || passkeyBusy}
                    className={`w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white rounded-lg disabled:opacity-60 transition-colors cursor-pointer ${
                      appMode === 'bank'
                        ? 'bg-emerald-700 hover:bg-emerald-800'
                        : 'bg-blue-700 hover:bg-blue-800'
                    }`}
                  >
                    <span>
                      {czBusy
                        ? 'Verifying...'
                        : appMode === 'bank'
                        ? 'Open Civic Bank App'
                        : 'Sign in to CZ'}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  {passkeySupported && (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-slate-400">
                        <div className="flex-1 h-px bg-slate-200" />
                        <span>or 1-tap CZ Passkey</span>
                        <div className="flex-1 h-px bg-slate-200" />
                      </div>
                      <button
                        type="button"
                        disabled={czBusy || passkeyBusy}
                        onClick={() => void handleCitizenPasskeySignIn()}
                        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        <Fingerprint className="w-4 h-4 text-blue-700" />
                        <span>
                          {passkeyBusy
                            ? 'Waiting for Passkey...'
                            : czIdentifier.trim()
                            ? `Sign in as ${czIdentifier.trim()} with Passkey`
                            : 'Sign in with Passkey'}
                        </span>
                      </button>
                      <p className="text-[11px] text-slate-500 text-center">
                        {anyPasskeyEnrolled
                          ? 'Use Face ID, Touch ID, Windows Hello, or a synced Passkey — no password needed.'
                          : 'Sign in once with your password, then add a Passkey in My Citizen ID.'}
                      </p>
                    </div>
                  )}
                </form>
              </div>
            </>
          ) : (
            /* Government Tools Login Card */
            <div className="space-y-4">
              {/* Linked Gov Worker Auto-Auth via Active CZ Session (PINless) */}
              {activeCitizen && (
                <div className="bg-blue-50/80 border border-blue-200 rounded-xl p-4 sm:p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-blue-950 flex items-center gap-1.5">
                        <UserCheck className="w-4 h-4 text-blue-700" />
                        <span>CZ-Linked Gov Workers · PINless Auto-Auth</span>
                      </p>
                      <p className="text-[11px] text-blue-800 mt-0.5">
                        Signed in as <strong>{activeCitizen.username}</strong> ({activeCitizen.docId}). Your CZ session stays active when you open Work.
                      </p>
                    </div>
                  </div>

                  {linkedWorkersForActiveCitizen.length > 0 ? (
                    <div className="space-y-2">
                      {linkedWorkersForActiveCitizen.map((w) => (
                        <div
                          key={w.id}
                          className="flex flex-wrap items-center justify-between gap-2 bg-white border border-blue-200 rounded-lg px-3 py-2.5 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">
                              {w.name}{' '}
                              <span className="font-mono text-[10px] text-slate-500">
                                ({w.rank || 'Gov Worker'})
                              </span>
                            </p>
                            <p className="text-[11px] font-mono text-blue-700 truncate">
                              {w.officialMark} · {w.docId}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleLinkedWorkerAutoSignIn(w.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer shrink-0"
                          >
                            <Zap className="w-3 h-3" />
                            <span>Sign In (No PIN)</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-blue-800 bg-white/70 border border-blue-200/70 rounded-lg px-3 py-2">
                      No active Gov Worker accounts are linked to <span className="font-mono">{activeCitizen.docId}</span> yet. You can still sign in below with a Worker ID/PIN, Worker Passkey, or CZ Passkey.
                    </p>
                  )}
                </div>
              )}

              {/* CZ Passkey Multi-Worker Picker */}
              {czPasskeyChoices.length > 0 && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-2.5">
                  <p className="text-xs font-bold text-emerald-950">
                    CZ Passkey Verified ({czPasskeyVerifiedLabel}) — Choose Gov Worker
                  </p>
                  <div className="space-y-1.5">
                    {czPasskeyChoices.map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => handleLinkedWorkerAutoSignIn(w.id)}
                        className="w-full flex items-center justify-between gap-2 bg-white border border-emerald-200 hover:bg-emerald-100 rounded-lg px-3 py-2 text-left text-xs cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 truncate">{w.name}</p>
                          <p className="text-[11px] font-mono text-emerald-800 truncate">
                            {w.officialMark} · {w.rank || 'Gov Worker'}
                          </p>
                        </div>
                        <ArrowRight className="w-4 h-4 text-emerald-700 shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
                <div className="flex items-center justify-between gap-4 mb-2">
                  <div className="flex items-center gap-2 text-xs font-mono text-slate-700">
                    <ShieldCheck className="w-4 h-4 text-blue-700" />
                    <span>Gov Workers, Doc Offices &amp; Agent Login</span>
                  </div>
                </div>
                <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                  Access Government &amp; Agent Tools
                </h1>
                <p className="text-sm text-slate-600 mt-1.5 mb-4">
                  Separate from your CZ/Bank login — both can stay signed in at the same time so you can switch freely.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-5 text-[11px]">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2">
                    <p className="font-semibold text-slate-800">Field Checkers</p>
                    <p className="font-mono text-blue-700 mt-0.5">WRK-MC-02-00028</p>
                    <p className="text-slate-500 mt-0.5">Highway · Station · City Entry</p>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2">
                    <p className="font-semibold text-slate-800">Gov Doc Office</p>
                    <p className="font-mono text-emerald-700 mt-0.5">MC-02-GOV-CK-028</p>
                    <p className="text-slate-500 mt-0.5">Issue &amp; approve docs</p>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-2">
                    <p className="font-semibold text-slate-800">Agent Sellers</p>
                    <p className="font-mono text-slate-700 mt-0.5">MC-01-ATS-02</p>
                    <p className="text-slate-500 mt-0.5">Same login · 5% shop desk</p>
                  </div>
                </div>

                <form onSubmit={(e) => void handleGovSubmit(e)} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Username or Official ID
                    </label>
                    <input
                      type="text"
                      value={staffMark}
                      onChange={(e) => setStaffMark(e.target.value)}
                      placeholder="WRK-MC-02-00028, MC-02-GOV-CK-028, MC-01-ATS-02, or username"
                      autoComplete="off"
                      className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Personal Access PIN{' '}
                      <span className="font-normal text-slate-400">
                        (required if you have set a PIN)
                      </span>
                    </label>
                    <div className="relative">
                      <input
                        type={showStaffPin ? 'text' : 'password'}
                        value={staffPin}
                        onChange={(e) => setStaffPin(e.target.value)}
                        placeholder="Enter your private PIN"
                        autoComplete="current-password"
                        className="w-full pl-3.5 pr-10 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                      />
                      <button
                        type="button"
                        onClick={() => setShowStaffPin((v) => !v)}
                        aria-label={showStaffPin ? 'Hide PIN' : 'Show PIN'}
                        className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showStaffPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {staffError && (
                    <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                      {staffError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={staffBusy || workerPasskeyBusy || czWorkerPasskeyBusy}
                    className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>{staffBusy ? 'Verifying...' : 'Sign In to Assigned Tools'}</span>
                  </button>

                  {passkeySupported && (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-slate-400">
                        <div className="flex-1 h-px bg-slate-200" />
                        <span>or sign in with Passkey</span>
                        <div className="flex-1 h-px bg-slate-200" />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={staffBusy || workerPasskeyBusy || czWorkerPasskeyBusy}
                          onClick={() => void handleWorkerPasskeySignIn()}
                          className="flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg disabled:opacity-60 transition-colors cursor-pointer"
                        >
                          <Fingerprint className="w-4 h-4 text-slate-700 shrink-0" />
                          <span>{workerPasskeyBusy ? 'Waiting...' : 'Worker Passkey'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={staffBusy || workerPasskeyBusy || czWorkerPasskeyBusy}
                          onClick={() => void handleCzPasskeyForWorker()}
                          className="flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg disabled:opacity-60 transition-colors cursor-pointer"
                        >
                          <UserCheck className="w-4 h-4 text-blue-700 shrink-0" />
                          <span>{czWorkerPasskeyBusy ? 'Verifying CZ...' : 'Linked CZ Passkey'}</span>
                        </button>
                      </div>
                      <p className="text-[11px] text-slate-500 text-center">
                        {anyWorkerPasskeyEnrolled || anyPasskeyEnrolled
                          ? 'Use a Gov Worker Passkey, or verify with your CZ Passkey to unlock linked worker accounts.'
                          : 'Sign in first to add a Gov Worker Passkey or CZ Passkey.'}
                      </p>
                    </div>
                  )}
                </form>
              </div>

              {/* Locked Admin Panel Gate — Hidden from non-owners until initialized, Passcode-locked once configured */}
              {(isRegistryOwner || adminLockConfigured) && (
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <Lock className="w-4 h-4 text-slate-700 shrink-0" />
                      <div>
                        <p className="text-xs font-semibold text-slate-900">
                          {adminLockConfigured ? 'Admin Panel (Passcode Locked)' : 'Initialize Admin Panel Lock'}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {adminLockConfigured
                            ? 'Protected by an encrypted passcode. Only authorized administrators with the passcode can unlock.'
                            : 'Registry owner setup: set a private passcode to lock the Admin Panel before use.'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAdminUnlock((v) => !v);
                        setAdminError('');
                      }}
                      className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {showAdminUnlock
                        ? 'Close'
                        : adminLockConfigured
                        ? 'Unlock Admin'
                        : 'Set Admin Lock'}
                    </button>
                  </div>

                  {showAdminUnlock && (
                    <form onSubmit={(e) => void handleAdminSubmit(e)} className="mt-4 pt-4 border-t border-slate-100 space-y-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {adminLockConfigured ? 'Admin Lock Passcode' : 'Create Admin Lock Passcode (min 6 chars)'}
                        </label>
                        <input
                          type="password"
                          required
                          value={adminPasscode}
                          onChange={(e) => setAdminPasscode(e.target.value)}
                          placeholder={adminLockConfigured ? 'Enter encrypted Admin Passcode' : 'Choose a strong passcode'}
                          autoComplete="off"
                          className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                        />
                      </div>

                      {!adminLockConfigured && (
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Confirm Admin Lock Passcode
                          </label>
                          <input
                            type="password"
                            required
                            value={adminConfirmPasscode}
                            onChange={(e) => setAdminConfirmPasscode(e.target.value)}
                            placeholder="Re-enter passcode"
                            autoComplete="off"
                            className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                          />
                        </div>
                      )}

                      {adminError && (
                        <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                          {adminError}
                        </p>
                      )}

                      <button
                        type="submit"
                        disabled={adminBusy}
                        className="w-full flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>
                          {adminBusy
                            ? 'Verifying...'
                            : adminLockConfigured
                            ? 'Unlock Admin Panel'
                            : 'Save Passcode & Unlock Admin Panel'}
                        </span>
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Verify Legal Doc by Exact Full ID (Public, strict exact match ONLY) */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900">
                    Verify Legal Doc by Full ID
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Exact full Doc ID required — no partial search or browsing.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowLegalVerify((v) => !v)}
                className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                {showLegalVerify ? 'Hide' : 'Verify Doc'}
              </button>
            </div>

            {showLegalVerify && (() => {
              const matched = verifyDocSubmitted
                ? findLegalDocByExactId(legalDocs, verifyDocSubmitted)
                : null;
              const report = matched ? evaluateLegalDocValidity(matched) : null;
              const badge = report ? getLegalDocStatusBadge(report.computedStatus) : null;
              const win = matched?.signMode === 'physical' ? getPhysicalDisputeWindow(matched) : null;
              return (
                <div className="pt-3 border-t border-slate-100 space-y-3">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      setVerifyDocSubmitted(verifyDocInput.trim());
                    }}
                    className="flex flex-col sm:flex-row gap-2"
                  >
                    <input
                      type="text"
                      autoComplete="off"
                      value={verifyDocInput}
                      onChange={(e) => {
                        setVerifyDocInput(e.target.value);
                        if (!e.target.value.trim()) setVerifyDocSubmitted('');
                      }}
                      placeholder="Enter exact full Legal Doc ID (e.g., LG-PHY-...)"
                      className="flex-1 min-w-0 px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-700"
                    />
                    <button
                      type="submit"
                      className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Check
                    </button>
                  </form>

                  {verifyDocSubmitted && !matched && (
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 flex items-start gap-2">
                      <XCircle className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                      <p className="break-words">
                        No Legal Doc matched exact full ID <span className="font-mono font-semibold">{verifyDocSubmitted}</span>.
                      </p>
                    </div>
                  )}

                  {matched && report && badge && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${badge.className}`}>
                          {badge.label}
                        </span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-700">
                          {matched.signMode === 'physical' ? 'Physical Sign' : 'E-Sign'}
                        </span>
                        {report.hasSignMismatchFlag && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-300">
                            Not Validated · Verification Pending
                          </span>
                        )}
                      </div>
                      <p className="font-bold text-slate-900 break-words">{matched.title}</p>
                      <p className="text-[11px] font-mono text-slate-600 break-all">
                        ID: {matched.docId} · Creator: {matched.creatorName}
                      </p>
                      <p className="text-[11px] font-semibold text-slate-700 flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-indigo-700 shrink-0" />
                        <span className="break-words">{formatValidityDisplay(matched)}</span>
                      </p>
                      {(() => {
                        const mStop = getLegalDocStopStatus(matched);
                        if (mStop.state === 'stopping') {
                          return (
                            <p className="text-[11px] font-bold text-orange-800 break-words">
                              {mStop.label}
                            </p>
                          );
                        }
                        if (mStop.state === 'stopped') {
                          return (
                            <p className="text-[11px] font-bold text-slate-700 break-words">
                              {mStop.label}
                            </p>
                          );
                        }
                        return (
                          <p className="text-[11px] text-slate-500 break-words">
                            {mStop.label}
                          </p>
                        );
                      })()}
                      {win && (
                        <p className={`text-[11px] font-medium ${win.isOpen ? 'text-amber-800' : 'text-slate-600'}`}>
                          {win.label}
                        </p>
                      )}
                      <p className="text-[11px] text-slate-800 whitespace-pre-wrap break-words bg-white border border-slate-200 rounded-lg p-2">
                        {matched.info}
                      </p>
                      {matched.status !== 'Revoked' && report.checks.length > 0 && (
                        <div className="space-y-1">
                          {report.checks.map((ck) => (
                            <div key={ck.key} className="flex items-start gap-1.5 text-[11px]">
                              {ck.passed ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                              ) : (
                                <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0 mt-0.5" />
                              )}
                              <span className="text-slate-800 break-words">{ck.label}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })()}
          </div>

          {/* Dedicated Apps & Launchers Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  Dedicated Civic Apps (PC &amp; Mobile)
                </p>
                <p className="text-[11px] text-slate-500">
                  {lockedAppMode
                    ? 'Apps run separately — tapping another app tries to launch it, or opens it in web.'
                    : 'Open directly into Civic Bank, CZ Portal, or Gov Worker Terminal — or install individually.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowInstallHub(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Install Guide</span>
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(['bank', 'cz', 'worker'] as const).map((key) => {
                const cfg = INSTALLABLE_APPS[key];
                const active = appMode === key;
                const isExternalSwitch = Boolean(lockedAppMode && lockedAppMode !== key);
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      switchWorkspace(key, key === 'worker' ? 'gov' : 'citizen')
                    }
                    className={`flex flex-col items-center gap-1.5 p-2.5 rounded-xl border text-center transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                    }`}
                  >
                    <img
                      src={cfg.icon192}
                      alt={cfg.shortName}
                      className="w-8 h-8 rounded-lg"
                    />
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold leading-tight">
                      <span>{cfg.shortName}</span>
                      {isExternalSwitch && <ExternalLink className="w-2.5 h-2.5 opacity-70" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </main>

      <InstallAppsModal open={showInstallHub} onClose={() => setShowInstallHub(false)} />
    </div>
  );
}
