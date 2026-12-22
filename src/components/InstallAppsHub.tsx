import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Landmark,
  Monitor,
  ShieldCheck,
  Smartphone,
  UserCheck,
  WifiOff,
  X,
} from 'lucide-react';
import {
  INSTALLABLE_APPS,
  InstallableAppMode,
  navigateToAppMode,
  useOnlineStatus,
  usePWAInstall,
} from '../hooks/usePWAInstall';
import { useCivic } from '../context/CivicContext';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed top-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-4 py-2 rounded-xl bg-amber-950 text-amber-50 text-xs font-medium shadow-lg border border-amber-800"
    >
      <WifiOff className="w-3.5 h-3.5 text-amber-300 shrink-0" />
      <span>You are offline — cached app shell active. Live sync resumes when online.</span>
    </div>
  );
}

export function InstallAppsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { lockedAppMode, switchWorkspace } = useCivic();
  const { appMode, canInstallNatively, isInstalled, isIOS, isMobile, install } =
    usePWAInstall();
  const [statusNote, setStatusNote] = useState<string>('');
  const [selectedGuide, setSelectedGuide] = useState<'mobile' | 'pc'>(
    isMobile ? 'mobile' : 'pc'
  );

  if (!open) return null;

  const appOrder: InstallableAppMode[] = ['bank', 'cz', 'worker'];

  const handleOpenOtherApp = (target: InstallableAppMode) => {
    if (lockedAppMode) {
      onClose();
      switchWorkspace(target, target === 'worker' ? 'gov' : 'citizen');
      return;
    }
    navigateToAppMode(target);
  };

  const handleInstallAction = async (target: InstallableAppMode) => {
    setStatusNote('');
    // To install a specific app manifest on PC/Mobile, the browser must be on that app's URL (?app=...)
    const activeManifestMode = appMode === 'hub' ? 'cz' : appMode;
    if (activeManifestMode !== target) {
      handleOpenOtherApp(target);
      return;
    }

    if (canInstallNatively) {
      const outcome = await install();
      if (outcome === 'accepted') {
        setStatusNote(`${INSTALLABLE_APPS[target].name} is installing to your device!`);
      } else if (outcome === 'dismissed') {
        setStatusNote('Install prompt dismissed. You can tap Install again anytime.');
      }
      return;
    }

    if (isIOS) {
      setStatusNote(
        `On iPhone/iPad Safari: tap the Share button (↑), then tap "Add to Home Screen" to install ${INSTALLABLE_APPS[target].shortName}.`
      );
      return;
    }

    setStatusNote(
      `Ready on ${INSTALLABLE_APPS[target].startUrl}: click the Install icon in your browser address bar (PC Chrome/Edge) or browser menu → "Install app" / "Add to Home screen" (Android).`
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden my-auto">
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-mono font-semibold text-blue-700">
              Standalone Multi-App Suite · PC &amp; Mobile
            </p>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 mt-0.5">
              Install Civic Apps (Bank · CZ Portal · Gov Worker)
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Install each app separately on Windows, macOS, Android, or iPhone/iPad. Each app has its own icon, theme, and direct start screen.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-700 cursor-pointer p-1 shrink-0"
            aria-label="Close install apps"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
          {isInstalled && appMode !== 'hub' && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex items-center gap-2.5 text-xs text-emerald-900">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                You are currently running <strong>{INSTALLABLE_APPS[appMode].name}</strong> in standalone app mode.
                {lockedAppMode ? ' Switching apps tries the installed app first, then opens web if needed.' : ''}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            {appOrder.map((key) => {
              const cfg = INSTALLABLE_APPS[key];
              const isCurrentMode =
                appMode === key || (appMode === 'hub' && key === 'cz');
              const alreadyStandaloneThis = isInstalled && appMode === key;
              const Icon =
                key === 'bank'
                  ? Landmark
                  : key === 'cz'
                  ? UserCheck
                  : ShieldCheck;

              return (
                <div
                  key={key}
                  className={`flex flex-col justify-between bg-white border rounded-xl p-4 space-y-3 ${
                    isCurrentMode
                      ? `${cfg.accentBorder} ring-2 ring-slate-900/5`
                      : 'border-slate-200'
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-3">
                      <img
                        src={cfg.icon192}
                        alt={cfg.name}
                        className="w-11 h-11 rounded-xl border border-slate-200 shadow-xs shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-slate-900 truncate">
                          {cfg.shortName}
                        </p>
                        <p className={`text-[11px] font-mono ${cfg.accentText} truncate`}>
                          {cfg.startUrl}
                        </p>
                      </div>
                    </div>
                    <p className="text-xs font-medium text-slate-800 flex items-center gap-1.5">
                      <Icon className={`w-3.5 h-3.5 shrink-0 ${cfg.accentText}`} />
                      <span>{cfg.tagline}</span>
                    </p>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                      {cfg.description}
                    </p>
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-slate-100">
                    {alreadyStandaloneThis ? (
                      <div className="w-full py-2 px-3 text-center text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
                        Installed &amp; Active
                      </div>
                    ) : isCurrentMode ? (
                      <button
                        type="button"
                        onClick={() => void handleInstallAction(key)}
                        className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer transition-colors ${cfg.accentBg}`}
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>
                          {canInstallNatively
                            ? `Install ${cfg.shortName}`
                            : isIOS
                            ? `Add ${cfg.shortName} (iOS)`
                            : `Install ${cfg.shortName}`}
                        </span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleOpenOtherApp(key)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg cursor-pointer transition-colors"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>
                          {lockedAppMode ? `Open ${cfg.shortName} App` : `Open ${cfg.shortName} Mode`}
                        </span>
                      </button>
                    )}
                    {!isCurrentMode && (
                      <p className="text-[10px] text-slate-400 text-center">
                        {lockedAppMode
                          ? `Launches ${cfg.shortName} app, or opens web`
                          : `Switches manifest so you can install ${cfg.shortName}`}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {statusNote && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-xs text-blue-950">
              {statusNote}
            </div>
          )}

          {/* Device-specific install instructions for PC & Mobile */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-900">
                How to install on your device
              </p>
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSelectedGuide('mobile')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                    selectedGuide === 'mobile'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Smartphone className="w-3 h-3" />
                  <span>Mobile (iOS / Android)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedGuide('pc')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                    selectedGuide === 'pc'
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Monitor className="w-3 h-3" />
                  <span>PC (Windows / Mac)</span>
                </button>
              </div>
            </div>

            {selectedGuide === 'mobile' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-600">
                <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-1">
                  <p className="font-semibold text-slate-900">Android (Chrome / Edge)</p>
                  <p>
                    1. Open the app mode you want above (<span className="font-mono">Civic Bank</span>, <span className="font-mono">CZ Portal</span>, or <span className="font-mono">Gov Worker</span>).
                  </p>
                  <p>2. Tap <strong>Install</strong> above or menu <strong>⋮ → Install app</strong>.</p>
                </div>
                <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-1">
                  <p className="font-semibold text-slate-900">iPhone / iPad (Safari)</p>
                  <p>1. Open the app mode you want above in Safari.</p>
                  <p>
                    2. Tap the <strong>Share</strong> icon (square with arrow), then select{' '}
                    <strong>Add to Home Screen</strong>.
                  </p>
                </div>
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-lg p-3 text-xs text-slate-600 space-y-1">
                <p className="font-semibold text-slate-900">PC / Laptop (Chrome, Edge, Brave)</p>
                <p>
                  1. Click <strong>Open ... Mode</strong> for Civic Bank, CZ Portal, or Gov Worker so the browser loads its dedicated app manifest.
                </p>
                <p>
                  2. Click <strong>Install</strong> above, or click the <strong>Install App</strong> icon in the right side of the browser address bar to pin it to your Desktop, Start Menu, or Dock.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function PWAInstallButton({
  compact = false,
  className = '',
}: {
  compact?: boolean;
  className?: string;
}) {
  const { isInstalled, appMode } = usePWAInstall();
  const [open, setOpen] = useState(false);

  // If already installed in standalone mode for a specific app, keep button subtle as "Apps" switcher
  const label = isInstalled && appMode !== 'hub' ? 'Switch / Apps' : 'Install Apps';

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          className ||
          `inline-flex items-center justify-center gap-1.5 ${
            compact ? 'px-2.5 py-1.5 text-xs' : 'px-3 py-2 text-xs'
          } font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0`
        }
      >
        <Download className="w-3.5 h-3.5 text-blue-700 shrink-0" />
        <span>{label}</span>
      </button>
      <InstallAppsModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
