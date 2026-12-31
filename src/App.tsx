/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  ArrowRight,
  BellOff,
  Building2,
  CheckCircle2,
  Compass,
  ExternalLink,
  Landmark,
  Loader2,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { CivicProvider, useCivic } from './context/CivicContext';
import { INSTALLABLE_APPS } from './hooks/usePWAInstall';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PortalEntry } from './components/PortalEntry';
import { CitizenPortal } from './components/CitizenPortal';
import { GovToolsPortal } from './components/GovToolsPortal';
import { PushNotificationManager } from './components/PushNotificationManager';
import { CivicBankApp } from './components/CivicBankApp';
import { OfflineIndicator } from './components/InstallAppsHub';
import { UiThemeButton, UiThemeProvider } from './components/UiThemeProvider';

function AppSwitchOverlay() {
  const { appSwitchPrompt, dismissAppSwitchPrompt } = useCivic();
  if (!appSwitchPrompt) return null;

  const targetCfg = INSTALLABLE_APPS[appSwitchPrompt.targetApp];
  const sourceCfg = INSTALLABLE_APPS[appSwitchPrompt.sourceApp];
  const isChecking = appSwitchPrompt.phase === 'checking';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-sm max-h-[92vh] overflow-y-auto bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={targetCfg.icon192}
              alt={targetCfg.shortName}
              className="w-11 h-11 rounded-xl border border-slate-200 shrink-0"
            />
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-slate-900 truncate">
                {isChecking
                  ? `Opening ${targetCfg.shortName}...`
                  : `${targetCfg.shortName} App Not Detected`}
              </h2>
              <p className="text-[11px] font-mono text-slate-500 truncate">
                Stay isolated in {sourceCfg.shortName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissAppSwitchPrompt}
            className="p-1 text-slate-400 hover:text-slate-800 cursor-pointer shrink-0"
            aria-label={`Stay in ${sourceCfg.shortName}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {isChecking ? (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
              <Loader2 className="w-4 h-4 animate-spin text-blue-700 shrink-0" />
              <span>Trying to open the installed {targetCfg.shortName} app</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-relaxed">
              {appSwitchPrompt.installedHint
                ? `Detected ${targetCfg.shortName} on this device — switching now. `
                : ''}
              If you switch away, {sourceCfg.shortName} stays ready here. If you stay, we&apos;ll open {targetCfg.shortName} in your web browser.
            </p>
          </div>
        ) : (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-3.5 space-y-1.5">
            <p className="text-xs font-semibold text-amber-950">
              Open {targetCfg.shortName} in your web browser instead
            </p>
            <p className="text-[11px] text-amber-900 leading-relaxed">
              Installed standalone apps stay separate and can&apos;t switch inside this window. Launch {targetCfg.shortName} in the browser, or return to {sourceCfg.shortName}.
            </p>
          </div>
        )}

        <div className="flex flex-col gap-2">
          {!isChecking && (
            <a
              href={appSwitchPrompt.webUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={dismissAppSwitchPrompt}
              className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white rounded-xl transition-colors ${targetCfg.accentBg}`}
            >
              <ExternalLink className="w-4 h-4" />
              <span>Open {targetCfg.shortName} in Web</span>
            </a>
          )}
          <button
            type="button"
            onClick={dismissAppSwitchPrompt}
            className="w-full py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-xl cursor-pointer transition-colors"
          >
            {isChecking ? `Stay in ${sourceCfg.shortName}` : `Back to ${sourceCfg.shortName}`}
          </button>
        </div>
      </div>
    </div>
  );
}

function PostSignInOverlay() {
  const {
    user,
    postSignInPrompt,
    dismissPostSignInPrompt,
    saveQuickResignAccount,
    setDontAskQuickResignAccount,
    setDontAskQuickResignGlobal,
    signInWithGoogle,
    switchWorkspace,
    lockedAppMode,
    notify,
  } = useCivic();
  const [selectedHubApp, setSelectedHubApp] = useState<'cz' | 'bank' | 'worker' | null>(null);
  const [savingGoogle, setSavingGoogle] = useState(false);

  if (!postSignInPrompt) return null;

  const { account, askSave, askAppChooser } = postSignInPrompt;
  const isOperator = account.kind === 'worker' || account.kind === 'agent';

  const finishAndOpen = (targetApp?: 'cz' | 'bank' | 'worker') => {
    dismissPostSignInPrompt();
    if (targetApp === 'bank') {
      switchWorkspace('bank', 'citizen');
    } else if (targetApp === 'cz') {
      switchWorkspace('cz', 'citizen');
    } else if (targetApp === 'worker') {
      switchWorkspace('worker', 'gov');
    }
  };

  const handleSave = async (withGoogle: boolean) => {
    let linkedEmail = account.googleEmail;
    if (withGoogle) {
      const current = user;
      if (!current || current.isAnonymous || !current.emailVerified) {
        setSavingGoogle(true);
        try {
          const gUser = await signInWithGoogle();
          if (!gUser) {
            notify('Google sign-in was cancelled. Saved without Google lock instead.', 'info');
            saveQuickResignAccount({ ...account, googleQuickResign: false });
            if (!askAppChooser) finishAndOpen();
            return;
          }
          linkedEmail = gUser.email || undefined;
        } finally {
          setSavingGoogle(false);
        }
      } else {
        linkedEmail = current.email || linkedEmail;
      }
    }

    saveQuickResignAccount({
      ...account,
      googleQuickResign: withGoogle,
      googleEmail: linkedEmail,
    });
    if (!askAppChooser) {
      finishAndOpen(selectedHubApp || undefined);
    }
  };

  const handleDontAskAccount = () => {
    setDontAskQuickResignAccount(account.id, true);
    notify(`Quick Re-Sign save prompts disabled for ${account.displayName}.`, 'info');
    if (!askAppChooser) finishAndOpen(selectedHubApp || undefined);
  };

  const handleDontAskAll = () => {
    setDontAskQuickResignGlobal(true);
    notify('Quick Re-Sign save prompts disabled for all accounts.', 'info');
    if (!askAppChooser) finishAndOpen(selectedHubApp || undefined);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white border border-slate-200 rounded-2xl p-6 space-y-5 shadow-lg">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-mono font-semibold text-blue-700 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <span>Signed in as {account.displayName}</span>
            </p>
            <h2 className="font-display text-lg font-bold text-slate-900 mt-1">
              {askAppChooser ? 'Where would you like to open?' : 'Save Account for Quick Re-Sign?'}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">{account.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => finishAndOpen()}
            className="p-1.5 text-slate-400 hover:text-slate-800 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {askSave && (
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <p className="text-xs font-semibold text-slate-900">
              Save this account on this device for 1-tap Quick Re-Sign next time?
            </p>
            <p className="text-[11px] text-slate-600">
              You can turn on <strong>Google Quick Re-Sign</strong> to verify via Google when re-entering, or disable prompts for this account or all accounts anytime.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={savingGoogle}
                onClick={() => void handleSave(false)}
                className="px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
              >
                Yes, Save (1-Tap Quick Re-Sign)
              </button>
              <button
                type="button"
                disabled={savingGoogle}
                onClick={() => void handleSave(true)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded-lg cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                <span>{savingGoogle ? 'Linking Google...' : 'Save + Google Quick Re-Sign'}</span>
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
              <button
                type="button"
                onClick={handleDontAskAccount}
                className="text-slate-600 hover:text-slate-900 hover:underline cursor-pointer"
              >
                Don&apos;t ask for this account
              </button>
              <button
                type="button"
                onClick={handleDontAskAll}
                className="inline-flex items-center gap-1 text-red-700 hover:underline cursor-pointer"
              >
                <BellOff className="w-3 h-3" />
                <span>Disable prompts for all accounts</span>
              </button>
            </div>
          </div>
        )}

        {askAppChooser && (
          <div className="space-y-2.5">
            <p className="text-xs font-semibold text-slate-800">
              Choose App / Redirect Destination
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {!isOperator ? (
                <>
                  {(!lockedAppMode || lockedAppMode === 'cz') && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedHubApp('cz');
                        finishAndOpen('cz');
                      }}
                      className={`${
                        lockedAppMode === 'cz' ? 'sm:col-span-2' : ''
                      } flex items-center justify-between gap-2 p-3 rounded-xl border border-blue-200 bg-blue-50/70 hover:bg-blue-100 text-left cursor-pointer`}
                    >
                      <div className="flex items-center gap-2.5">
                        <UserCheck className="w-5 h-5 text-blue-700 shrink-0" />
                        <div>
                          <p className="text-xs font-bold text-slate-900">CZ Citizen Portal</p>
                          <p className="text-[11px] text-slate-600">
                            ID, World Map, Plots &amp; Passes
                          </p>
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-blue-700 shrink-0" />
                    </button>
                  )}
                  {(!lockedAppMode || lockedAppMode === 'bank') && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedHubApp('bank');
                        finishAndOpen('bank');
                      }}
                      className={`${
                        lockedAppMode === 'bank' ? 'sm:col-span-2' : ''
                      } flex items-center justify-between gap-2 p-3 rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 text-left cursor-pointer`}
                    >
                      <div className="flex items-center gap-2.5">
                        <Landmark className="w-5 h-5 text-emerald-700 shrink-0" />
                        <div>
                          <p className="text-xs font-bold text-slate-900">Civic Bank &amp; UPI</p>
                          <p className="text-[11px] text-slate-600">
                            Pay, Quick Pay, Cards &amp; Item Calc
                          </p>
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-emerald-700 shrink-0" />
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedHubApp('worker');
                    finishAndOpen('worker');
                  }}
                  className="sm:col-span-2 flex items-center justify-between gap-2 p-3.5 rounded-xl border border-slate-300 bg-slate-900 text-white hover:bg-slate-800 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <Building2 className="w-5 h-5 text-blue-300 shrink-0" />
                    <div>
                      <p className="text-xs font-bold">Open Gov Worker / Agent Terminal</p>
                      <p className="text-[11px] text-slate-300">
                        Checkpoints, Doc Office, Bank Branch &amp; World Atlas
                      </p>
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => finishAndOpen()}
              className="w-full py-2 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer flex items-center justify-center gap-1.5"
            >
              <Compass className="w-3.5 h-3.5" />
              <span>Stay Here &amp; Open Current Workspace</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function RegistryShell() {
  const {
    user,
    authReady,
    registryReady,
    activeCitizen,
    operatorSession,
    activeWorkspace,
    lockedAppMode,
    toast,
  } = useCivic();
  const cloudReady = Boolean(authReady && user && registryReady);

  const renderWorkspace = () => {
    if (!cloudReady) return <PortalEntry />;
    // Strict standalone PWA isolation: each installed app can only render its own workspace.
    if (lockedAppMode === 'bank') {
      return activeCitizen ? <CivicBankApp /> : <PortalEntry />;
    }
    if (lockedAppMode === 'cz') {
      return activeCitizen ? <CitizenPortal /> : <PortalEntry />;
    }
    if (lockedAppMode === 'worker') {
      return operatorSession ? <GovToolsPortal /> : <PortalEntry />;
    }
    if (activeWorkspace === 'worker') {
      return operatorSession ? <GovToolsPortal /> : <PortalEntry />;
    }
    if (activeWorkspace === 'bank') {
      return activeCitizen ? <CivicBankApp /> : <PortalEntry />;
    }
    if (activeWorkspace === 'cz') {
      return activeCitizen ? <CitizenPortal /> : <PortalEntry />;
    }
    return <PortalEntry />;
  };

  const isShowingPortalEntry =
    !cloudReady ||
    (lockedAppMode === 'bank' && !activeCitizen) ||
    (lockedAppMode === 'cz' && !activeCitizen) ||
    (lockedAppMode === 'worker' && !operatorSession) ||
    (!lockedAppMode && activeWorkspace === 'worker' && !operatorSession) ||
    (!lockedAppMode && (activeWorkspace === 'bank' || activeWorkspace === 'cz') && !activeCitizen) ||
    (!lockedAppMode && activeWorkspace !== 'worker' && activeWorkspace !== 'bank' && activeWorkspace !== 'cz');

  return (
    <>
      <OfflineIndicator />

      {cloudReady && <PushNotificationManager />}

      {isShowingPortalEntry && (
        <div className="fixed top-3 right-3 z-40 pt-safe">
          <UiThemeButton compact className="shadow-sm" />
        </div>
      )}

      {renderWorkspace()}

      {cloudReady && (activeCitizen || operatorSession) && <PostSignInOverlay />}

      <AppSwitchOverlay />

      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 lg:bottom-5 right-4 left-4 sm:left-auto sm:right-5 z-50 sm:max-w-md px-4 py-3 text-xs font-medium rounded-lg border shadow-sm transition-all break-words max-h-[40vh] overflow-y-auto ${
            toast.tone === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
              : toast.tone === 'error'
              ? 'bg-red-50 text-red-900 border-red-200'
              : 'bg-white text-slate-900 border-slate-200'
          }`}
        >
          {toast.message}
        </div>
      )}
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <UiThemeProvider>
        <CivicProvider>
          <RegistryShell />
        </CivicProvider>
      </UiThemeProvider>
    </ErrorBoundary>
  );
}
