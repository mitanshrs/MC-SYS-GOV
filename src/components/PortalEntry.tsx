import React, { useState } from 'react';
import { ArrowRight, Building2, Database, KeyRound, LogOut, ShieldCheck, UserCheck } from 'lucide-react';
import { useCivic } from '../context/CivicContext';

export function PortalEntry() {
  const {
    user,
    authReady,
    registryReady,
    busy,
    registry,
    citizens,
    workers,
    shops,
    signInWithGoogle,
    signOutGoogle,
    signInCitizenWithSetupCode,
    signInOperator,
    signInAsBootstrapAdmin,
    seedStarterWorld,
  } = useCivic();

  const [mode, setMode] = useState<'citizen' | 'gov'>('citizen');
  const [czIdentifier, setCzIdentifier] = useState('');
  const [setupCode, setSetupCode] = useState('');
  const [czError, setCzError] = useState('');

  const [staffMark, setStaffMark] = useState('');
  const [staffPin, setStaffPin] = useState('');
  const [staffError, setStaffError] = useState('');
  const [showDirectory, setShowDirectory] = useState(false);

  const handleCitizenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCzError('');
    const res = await signInCitizenWithSetupCode(czIdentifier, setupCode);
    if (!res.ok) setCzError(res.error || 'Unable to sign in');
  };

  const handleGovSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setStaffError('');
    const res = signInOperator(staffMark, staffPin);
    if (!res.ok) setStaffError(res.error || 'Invalid credentials');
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
            CZ Identity · Plots · Transit · Banking
          </span>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8">
            <p className="text-xs font-mono text-blue-700 mb-2">Cloud Registry Access</p>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight mb-2">
              Connect to your server government
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed mb-6">
              Sign in with Google to connect your browser to the live Firebase database, then enter your Citizen ID (<span className="font-mono text-slate-800">CZ</span>) with your Setup Code or access Government Tools.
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

  const allSellers = shops.flatMap((shop) =>
    (shop.sellers || []).map((s) => ({ ...s, shopName: shop.name }))
  );

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-6 py-4 flex items-center justify-between gap-8">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          {registry?.name || 'Federal Civic Registry'}
        </span>
        <div className="flex items-center gap-4 text-xs text-slate-600 shrink-0">
          <span className="hidden sm:inline truncate max-w-[200px]">{user.email}</span>
          <button
            onClick={() => void signOutGoogle()}
            className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Disconnect</span>
          </button>
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-lg space-y-5">
          {/* Empty-world one-click starter seed */}
          {citizens.length === 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Fresh Cloud Registry Detected
                </p>
                <p className="text-xs text-slate-600 mt-1">
                  Load the Marcus (MC) &amp; Briani (BA) starter network with Doc Offices (<span className="font-mono">MC-02-GOV-CK-028</span>), Field Checkers (<span className="font-mono">WRK-MC-02-00028</span>), Agents (<span className="font-mono">MC-01-ATS-02</span>), and starter CZ citizens—or enter Government Tools to build from zero.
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
              {/* Primary Card: Sign in to CZ */}
              <div className="bg-white border border-slate-200 rounded-xl p-8">
                <div className="flex items-center gap-2 text-xs font-mono text-blue-700 mb-2">
                  <UserCheck className="w-4 h-4" />
                  <span>Citizen Portal · View-Only CZ Dossier</span>
                </div>
                <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                  Sign in to your CZ
                </h1>
                <p className="text-sm text-slate-600 mt-1.5 mb-6">
                  View your Citizen ID, owned plots, active passes, postpaid tab, memberships, civic bank balance, and tax bills using the Setup Code given by a Government Doc Office or Agent Shop.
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
                      className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      CZ Maker Setup Code
                    </label>
                    <input
                      type="text"
                      value={setupCode}
                      onChange={(e) => setSetupCode(e.target.value)}
                      placeholder="CZS-ALEX-101"
                      className="w-full px-3.5 py-2.5 text-sm font-mono uppercase bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>

                  {czError && (
                    <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                      {czError}
                    </p>
                  )}

                  <button
                    type="submit"
                    className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors cursor-pointer"
                  >
                    <span>Sign in to CZ</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>

                {citizens.length > 0 && (
                  <div className="mt-5 pt-4 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setShowDirectory((v) => !v)}
                      className="text-xs text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
                    >
                      {showDirectory ? 'Hide issued CZ setup codes' : 'View issued CZ setup codes (quick fill)'}
                    </button>
                    {showDirectory && (
                      <div className="mt-3 space-y-1.5">
                        {citizens.slice(0, 6).map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              setCzIdentifier(c.docId);
                              setSetupCode(c.setupCode);
                              setCzError('');
                            }}
                            className="w-full text-left px-3 py-2 text-xs bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg flex items-center justify-between gap-2 transition-colors cursor-pointer"
                          >
                            <span className="font-medium text-slate-900">
                              {c.username} <span className="font-mono text-slate-500">· {c.docId}</span>
                            </span>
                            <span className="font-mono text-blue-700">{c.setupCode}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Secondary Button Below: Access Government Tools */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Gov Doc Offices, Field Checkers &amp; Agent Sellers
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Sign in with your Username or ID (<span className="font-mono">WRK-MC-02-00028</span>, <span className="font-mono">MC-02-GOV-CK-028</span>, <span className="font-mono">MC-01-ATS-02</span>).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMode('gov');
                    setShowDirectory(false);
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
            <div className="bg-white border border-slate-200 rounded-xl p-8">
              <div className="flex items-center justify-between gap-4 mb-2">
                <div className="flex items-center gap-2 text-xs font-mono text-slate-700">
                  <ShieldCheck className="w-4 h-4 text-blue-700" />
                  <span>Gov Workers, Doc Offices &amp; Agent Login</span>
                </div>
                <button
                  type="button"
                  onClick={() => setMode('citizen')}
                  className="text-xs text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
                >
                  Back to CZ Sign-In
                </button>
              </div>
              <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                Access Government &amp; Agent Tools
              </h1>
              <p className="text-sm text-slate-600 mt-1.5 mb-4">
                Enter your Minecraft username or official worker/agent ID to open your assigned terminal:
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

              <form onSubmit={handleGovSubmit} className="space-y-4">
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
                    Access PIN <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    type="password"
                    value={staffPin}
                    onChange={(e) => setStaffPin(e.target.value)}
                    placeholder="Leave blank to sign in by Username / ID"
                    className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>

                {staffError && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {staffError}
                  </p>
                )}

                <div className="flex flex-col sm:flex-row gap-3 pt-1">
                  <button
                    type="submit"
                    className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" />
                    <span>Sign In to Assigned Tools</span>
                  </button>
                  <button
                    type="button"
                    onClick={signInAsBootstrapAdmin}
                    className="px-4 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    Enter as Admin
                  </button>
                </div>
              </form>

              {(workers.length > 0 || allSellers.length > 0) && (
                <div className="mt-5 pt-4 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowDirectory((v) => !v)}
                    className="text-xs text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
                  >
                    {showDirectory ? 'Hide registered staff, checker & agent IDs' : 'View registered staff, checker & agent IDs (quick fill)'}
                  </button>
                  {showDirectory && (
                    <div className="mt-3 space-y-1.5 max-h-60 overflow-y-auto pr-1">
                      {workers.map((w) => (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => {
                            setStaffMark(w.officialMark);
                            setStaffPin('');
                            setStaffError('');
                          }}
                          className="w-full text-left px-3 py-2 text-xs bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg flex items-center justify-between gap-2 transition-colors cursor-pointer"
                        >
                          <span className="min-w-0 truncate">
                            <span className="font-mono font-medium text-slate-900">{w.officialMark}</span>
                            <span className="text-slate-500"> · {w.rank} ({w.username})</span>
                          </span>
                          {w.assignedCheckpointCode && (
                            <span className="font-mono text-[11px] text-blue-700 shrink-0">
                              {w.assignedCheckpointCode}
                            </span>
                          )}
                        </button>
                      ))}
                      {allSellers.map((sl) => (
                        <button
                          key={sl.officialMark}
                          type="button"
                          onClick={() => {
                            setStaffMark(sl.officialMark);
                            setStaffPin('');
                            setStaffError('');
                          }}
                          className="w-full text-left px-3 py-2 text-xs bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg flex items-center justify-between gap-2 transition-colors cursor-pointer"
                        >
                          <span className="min-w-0 truncate">
                            <span className="font-mono font-medium text-slate-900">{sl.officialMark}</span>
                            <span className="text-slate-500"> · Agent Seller ({sl.username})</span>
                          </span>
                          <span className="font-mono text-[11px] text-slate-500 shrink-0">Shop</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
