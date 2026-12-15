import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Database,
  Download,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,
  Landmark,
  Lock,
  LogOut,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  getCurrentAppMode,
  INSTALLABLE_APPS,
  navigateToAppMode,
} from '../hooks/usePWAInstall';
import {
  authenticateCitizenPasskey,
  isConditionalPasskeySupported,
  isPasskeySupported,
} from '../lib/deviceAuth';
import { InstallAppsModal, PWAInstallButton } from './InstallAppsHub';

export function PortalEntry() {
  const {
    user,
    authReady,
    registryReady,
    busy,
    registry,
    citizens,
    isRegistryOwner,
    adminLockConfigured,
    signInWithGoogle,
    signOutGoogle,
    signInCitizenWithSetupCode,
    signInCitizenWithPasskey,
    completeCitizenPasskeySignIn,
    signInOperator,
    setupAdminLockPasscode,
    unlockAdminPanel,
    seedStarterWorld,
  } = useCivic();

  const appMode = getCurrentAppMode();
  const [mode, setMode] = useState<'citizen' | 'gov'>(() =>
    appMode === 'worker' ? 'gov' : 'citizen'
  );
  const [showInstallHub, setShowInstallHub] = useState(false);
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

  // Locked Admin Panel state
  const [showAdminUnlock, setShowAdminUnlock] = useState(false);
  const [adminPasscode, setAdminPasscode] = useState('');
  const [adminConfirmPasscode, setAdminConfirmPasscode] = useState('');
  const [adminError, setAdminError] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);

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
    // Abort any background conditional passkey listener before launching modal prompt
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
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 text-center">
          <div className="w-8 h-8 border-2 border-blue-700 border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className="text-sm font-medium text-slate-900">Connecting to Federal Civic Registry</p>
          <p className="text-xs text-slate-500 mt-1">Synchronizing Firebase project mc-gov-sys</p>
        </div>
      </div>
    );
  }

  // Step 1: Firebase Cloud Authentication Gate
  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Federal Civic Registry
          </span>
          <span className="text-xs font-mono text-slate-500 hidden sm:inline">
            CZ Identity · Plots · Transit · Banking &amp; UPI
          </span>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8">
            <p className="text-xs font-mono text-blue-700 mb-2">Cloud Registry Access</p>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight mb-2">
              Connect to your server government
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed mb-6">
              Sign in with Google to connect to the live Firebase database, then enter your Citizen ID (<span className="font-mono text-slate-800">CZ</span>) with your Setup Code or private password, or access Government Tools.
            </p>
            <button
              onClick={() => void signInWithGoogle()}
              disabled={busy}
              className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>{busy ? 'Connecting...' : 'Sign in with Google'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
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
        <div className="flex items-center gap-2.5 sm:gap-4 text-xs text-slate-600 shrink-0">
          <PWAInstallButton compact />
          <span className="hidden md:inline truncate max-w-[180px]">{user.email}</span>
          <button
            onClick={() => void signOutGoogle()}
            className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Disconnect</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 pb-safe">
        <div className="w-full max-w-lg space-y-5">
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

          {mode === 'citizen' ? (
            <>
              {/* Primary Card: Sign in to CZ / Civic Bank */}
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
                      ? 'Civic Bank App · Bank PIN, UPI PIN, Cards & Device Auth'
                      : 'Citizen Portal · CZ Dossier & UPI Pay'}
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

              {/* Secondary Button Below: Access Government Tools */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Gov Doc Offices, Field Checkers &amp; Agent Sellers
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Sign in with your Username or Official ID and private PIN.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMode('gov');
                    setStaffError('');
                    setAdminError('');
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Building2 className="w-4 h-4 text-slate-700" />
                  <span>Access Government Tools</span>
                </button>
              </div>
            </>
          ) : (
            /* Government Tools Login Card */
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-xl p-8">
                <div className="flex items-center justify-between gap-4 mb-2">
                  <div className="flex items-center gap-2 text-xs font-mono text-slate-700">
                    <ShieldCheck className="w-4 h-4 text-blue-700" />
                    <span>Gov Workers, Doc Offices &amp; Agent Login</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('citizen');
                      setShowAdminUnlock(false);
                    }}
                    className="text-xs text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Back to CZ Sign-In
                  </button>
                </div>
                <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                  Access Government &amp; Agent Tools
                </h1>
                <p className="text-sm text-slate-600 mt-1.5 mb-4">
                  Enter your Minecraft username or official worker/agent ID to open only your assigned tools:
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
                    disabled={staffBusy}
                    className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>{staffBusy ? 'Verifying...' : 'Sign In to Assigned Tools'}</span>
                  </button>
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

          {/* Installable Standalone Apps Bar (PC & Mobile) */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-slate-900">
                  Install as Dedicated Apps (PC &amp; Mobile)
                </p>
                <p className="text-[11px] text-slate-500">
                  Launch or install Civic Bank, CZ Portal, and Gov Worker separately on your home screen or desktop.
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
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => navigateToAppMode(key)}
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
                    <span className="text-[11px] font-semibold leading-tight">
                      {cfg.shortName}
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
