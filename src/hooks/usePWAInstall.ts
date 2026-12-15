import { useCallback, useEffect, useState } from 'react';

export type InstallableAppMode = 'bank' | 'cz' | 'worker';
export type AppMode = 'hub' | InstallableAppMode;

export interface AppModeConfig {
  id: InstallableAppMode;
  name: string;
  shortName: string;
  tagline: string;
  description: string;
  startUrl: string;
  manifestUrl: string;
  icon192: string;
  themeColor: string;
  accentBg: string;
  accentText: string;
  accentBorder: string;
}

export const INSTALLABLE_APPS: Record<InstallableAppMode, AppModeConfig> = {
  bank: {
    id: 'bank',
    name: 'Civic Bank & UPI',
    shortName: 'Civic Bank',
    tagline: 'Standalone Banking, UPI, Cards & PIN Security',
    description:
      'Opens directly into your personal Civic Bank & UPI app with Bank PIN / Device Auth lock, RuPay Credit UPI, Cards, and Requests & Alerts.',
    startUrl: '/?app=bank',
    manifestUrl: '/manifest-bank.webmanifest',
    icon192: '/icons/bank-192.png',
    themeColor: '#047857',
    accentBg: 'bg-emerald-700 hover:bg-emerald-800',
    accentText: 'text-emerald-700',
    accentBorder: 'border-emerald-200',
  },
  cz: {
    id: 'cz',
    name: 'CZ Citizen Portal',
    shortName: 'CZ Portal',
    tagline: 'Citizen ID, Plots, Transit Passes & Banking',
    description:
      'Install the full Citizen Portal on your phone or PC to check your CZ dossier, land coordinates, passes, postpaid trips, and bank accounts.',
    startUrl: '/?app=cz',
    manifestUrl: '/manifest-cz.webmanifest',
    icon192: '/icons/cz-192.png',
    themeColor: '#1d4ed8',
    accentBg: 'bg-blue-700 hover:bg-blue-800',
    accentText: 'text-blue-700',
    accentBorder: 'border-blue-200',
  },
  worker: {
    id: 'worker',
    name: 'Gov Worker Terminal',
    shortName: 'Gov Worker',
    tagline: 'Checkpoints, Doc Office, Bank Branch & Agents',
    description:
      'Opens directly to the Gov Worker & Agent login so field checkers, bank branch tellers, and doc office clerks launch straight into their tools.',
    startUrl: '/?app=worker',
    manifestUrl: '/manifest-worker.webmanifest',
    icon192: '/icons/worker-192.png',
    themeColor: '#0f172a',
    accentBg: 'bg-slate-900 hover:bg-slate-800',
    accentText: 'text-slate-900',
    accentBorder: 'border-slate-300',
  },
};

export function getCurrentAppMode(): AppMode {
  if (typeof window === 'undefined') return 'hub';
  const param = new URLSearchParams(window.location.search).get('app');
  if (param === 'bank' || param === 'cz' || param === 'worker') {
    return param;
  }
  return 'hub';
}

export function navigateToAppMode(mode: InstallableAppMode | 'hub'): void {
  if (typeof window === 'undefined') return;
  const target = mode === 'hub' ? '/' : `/?app=${mode}`;
  window.location.assign(target);
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

// Preserve event globally across re-renders / component mounts
let cachedDeferredPrompt: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<() => void>();

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    cachedDeferredPrompt = e as BeforeInstallPromptEvent;
    promptListeners.forEach((fn) => fn());
  });
  window.addEventListener('appinstalled', () => {
    cachedDeferredPrompt = null;
    promptListeners.forEach((fn) => fn());
  });
}

export function usePWAInstall() {
  const [hasPrompt, setHasPrompt] = useState(() => Boolean(cachedDeferredPrompt));
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [appMode] = useState<AppMode>(() => getCurrentAppMode());

  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(standalone);

    const ua = navigator.userAgent || '';
    const ios =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    setIsIOS(ios);
    setIsMobile(/Android|iPhone|iPad|iPod|Mobile/i.test(ua));

    const onPromptChange = () => {
      setHasPrompt(Boolean(cachedDeferredPrompt));
    };
    promptListeners.add(onPromptChange);

    const onInstalled = () => {
      setIsInstalled(true);
      setHasPrompt(false);
    };
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      promptListeners.delete(onPromptChange);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const install = useCallback(async () => {
    if (!cachedDeferredPrompt) return 'unavailable' as const;
    await cachedDeferredPrompt.prompt();
    const { outcome } = await cachedDeferredPrompt.userChoice;
    cachedDeferredPrompt = null;
    setHasPrompt(false);
    return outcome;
  }, []);

  return {
    appMode,
    canInstallNatively: hasPrompt && !isInstalled,
    isInstalled,
    isIOS,
    isMobile,
    install,
  };
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}
