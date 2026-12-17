export type QuickResignAppChoice = 'cz' | 'bank' | 'worker';

export interface SavedQuickAccount {
  id: string;
  kind: 'citizen' | 'worker' | 'agent';
  targetId: string;
  docId: string;
  displayName: string;
  subtitle: string;
  googleQuickResign: boolean;
  googleEmail?: string;
  preferredApp?: QuickResignAppChoice;
  savedAt: string;
}

export interface QuickResignPrefs {
  accounts: SavedQuickAccount[];
  dontAskIds: string[];
  dontAskGlobal: boolean;
}

export interface PostSignInPromptState {
  account: SavedQuickAccount;
  askSave: boolean;
  askAppChooser: boolean;
  defaultApp: QuickResignAppChoice;
}

const STORAGE_KEY = 'civic_quick_resign_v1';

const EMPTY_PREFS: QuickResignPrefs = {
  accounts: [],
  dontAskIds: [],
  dontAskGlobal: false,
};

export function loadQuickResignPrefs(): QuickResignPrefs {
  if (typeof window === 'undefined') return EMPTY_PREFS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_PREFS;
    const parsed = JSON.parse(raw) as Partial<QuickResignPrefs>;
    return {
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts.slice(0, 20) : [],
      dontAskIds: Array.isArray(parsed.dontAskIds) ? parsed.dontAskIds.slice(0, 60) : [],
      dontAskGlobal: Boolean(parsed.dontAskGlobal),
    };
  } catch {
    return EMPTY_PREFS;
  }
}

export function saveQuickResignPrefs(prefs: QuickResignPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function shouldPromptToSaveAccount(
  prefs: QuickResignPrefs,
  accountId: string
): boolean {
  if (prefs.dontAskGlobal) return false;
  if (prefs.dontAskIds.includes(accountId)) return false;
  if (prefs.accounts.some((a) => a.id === accountId)) return false;
  return true;
}
