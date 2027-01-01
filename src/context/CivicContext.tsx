import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInAnonymously,
  signInWithPopup,
  signOut as fbSignOut,
} from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  ApprovalRequest,
  CardRewardRule,
  CardTierDef,
  CardTierFixedReward,
  Citizen,
  CivicMessage,
  CivicMessageGroup,
  CivicRole,
  DiscountConfig,
  FinanceRecord,
  GalleryTerrainItem,
  Highway,
  MapFeature,
  OperatorSession,
  PermanentAgentGrant,
  Plot,
  RailLine,
  RegistryMeta,
  RewardRedemptionItem,
  RewardTierDef,
  StaffRecord,
  Station,
  Territory,
  TierConfig,
  ToolPermission,
  LegalDocRecord,
  TransactionBill,
  TransitPass,
} from '../types/civic';
import {
  loadQuickResignPrefs,
  PostSignInPromptState,
  QuickResignAppChoice,
  QuickResignPrefs,
  SavedQuickAccount,
  saveQuickResignPrefs,
  shouldPromptToSaveAccount,
} from '../lib/quickResign';
import {
  buildAppWebUrl,
  checkRelatedInstalledApp,
  getCurrentAppMode,
  getLockedStandaloneApp,
  INSTALLABLE_APPS,
  InstallableAppMode,
  openExternalAnchor,
} from '../hooks/usePWAInstall';
import {
  buildStarterSeed,
  DEFAULT_DISCOUNT_CONFIG,
  DEFAULT_ROLES,
  DEFAULT_TIER_CONFIGS,
} from '../lib/seedData';
import {
  generateDocId,
  generateVerificationCode,
  ionToEmr,
  normalizeStaffIdentifier,
  registerKnownCivicIds,
  sanitizeDocKey,
} from '../lib/currency';
import { hashSecret, verifySecret } from '../lib/security';
import {
  authenticateCitizenPasskey,
  authenticateWorkerPasskey,
  registerCitizenPasskey,
  registerWorkerPasskey,
} from '../lib/deviceAuth';
import { ensureCzEncryptionKey } from '../lib/chatKeyBootstrap';

const REGISTRY_ID = 'main';
const ADMIN_OWNER_EMAIL = 'mitanshrs@gmail.com';

export function isFieldCheckerRank(rank?: string): boolean {
  return (
    rank === 'Highway Checker' ||
    rank === 'Station Checker' ||
    rank === 'City Entry Checker' ||
    rank === 'Checkpoint Worker'
  );
}

export function isBankBranchRank(rank?: string): boolean {
  return (
    rank === 'Bank Branch Teller' ||
    rank === 'Bank Deposit Checker' ||
    rank === 'Bank Branch Manager'
  );
}

function sanitizeFirestoreValue(val: unknown): unknown {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : 0;
  }
  if (Array.isArray(val)) {
    return val
      .map((item) => sanitizeFirestoreValue(item))
      .filter((item) => item !== undefined);
  }
  if (typeof val === 'object') {
    const proto = Object.getPrototypeOf(val);
    if (proto !== Object.prototype && proto !== null) {
      // Preserve Firestore FieldValue, Timestamp, Date, etc.
      return val;
    }
    const cleanObj: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      const cleaned = sanitizeFirestoreValue(v);
      if (cleaned !== undefined) {
        cleanObj[k] = cleaned;
      }
    }
    return cleanObj;
  }
  return val;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  return sanitizeFirestoreValue(obj) as Record<string, unknown>;
}

function formatWriteError(err: unknown, contextLabel?: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('permission-denied') || raw.includes('Missing or insufficient permissions')) {
    const email = auth.currentUser?.email || 'not signed in';
    const verified = auth.currentUser?.emailVerified ? 'verified' : 'unverified';
    const target = contextLabel ? ` on ${contextLabel}` : '';
    return `Permission denied${target} (${email}, ${verified}).`;
  }
  if (raw.includes('Quota exceeded')) {
    return 'Firestore daily quota exceeded. Please try again after midnight Pacific.';
  }
  if (raw.includes('Unsupported field value')) {
    return 'Invalid field value blocked by Firestore. Please check your inputs and try again.';
  }
  return raw.length > 180 ? `${raw.slice(0, 177)}...` : raw;
}

function resolveRoleForWorker(
  worker: StaffRecord,
  allRoles: CivicRole[]
): CivicRole {
  if (worker.roleId) {
    const exact = allRoles.find((r) => r.id === worker.roleId);
    if (exact) return exact;
  }
  if (worker.rank === 'Official Gov') {
    return allRoles.find((r) => r.id === 'role_official_gov') || DEFAULT_ROLES[0];
  }
  if (worker.rank === 'Bank Branch Manager') {
    return {
      id: `dynamic_bank_mgr_${worker.assignedCheckpointCode || 'all'}`,
      code: `BANK-MGR-${worker.assignedCheckpointCode || 'ALL'}`,
      name: worker.assignedCheckpointCode
        ? `Bank Branch Manager (${worker.assignedCheckpointCode})`
        : 'Bank Branch Manager',
      allowedTools: ['bank', 'approvals'],
      allowedCheckpointCodes: worker.assignedCheckpointCode ? [worker.assignedCheckpointCode] : [],
      allowedLaneCodes: [],
      canApproveGovWorker: true,
      canApproveOfficialGov: false,
      canDeleteOrTransfer: false,
      instantApproval: true,
    };
  }
  if (worker.rank === 'Bank Deposit Checker') {
    const chkRole = allRoles.find((r) => r.id === 'role_bank_deposit_checker');
    if (chkRole) {
      return {
        ...chkRole,
        allowedCheckpointCodes:
          worker.assignedCheckpointCode
            ? [worker.assignedCheckpointCode]
            : chkRole.allowedCheckpointCodes,
      };
    }
    return {
      id: `dynamic_bank_chk_${worker.assignedCheckpointCode || 'branch'}`,
      code: `BANK-CHK-${worker.assignedCheckpointCode || 'BRANCH'}`,
      name: worker.assignedCheckpointCode
        ? `Bank Deposit Checker (${worker.assignedCheckpointCode})`
        : 'Bank Deposit Checker',
      allowedTools: ['bank'],
      allowedCheckpointCodes: worker.assignedCheckpointCode ? [worker.assignedCheckpointCode] : [],
      allowedLaneCodes: [],
      canApproveGovWorker: false,
      canApproveOfficialGov: false,
      canDeleteOrTransfer: false,
      instantApproval: false,
    };
  }
  if (isBankBranchRank(worker.rank)) {
    return {
      id: `dynamic_bank_${worker.assignedCheckpointCode || 'branch'}`,
      code: `BANK-${worker.assignedCheckpointCode || 'BRANCH'}`,
      name: worker.assignedCheckpointCode
        ? `Bank Branch Teller (${worker.assignedCheckpointCode})`
        : 'Bank Branch Teller',
      allowedTools: ['bank'],
      allowedCheckpointCodes: worker.assignedCheckpointCode ? [worker.assignedCheckpointCode] : [],
      allowedLaneCodes: [],
      canApproveGovWorker: false,
      canApproveOfficialGov: false,
      canDeleteOrTransfer: false,
      instantApproval: false,
    };
  }
  if (isFieldCheckerRank(worker.rank)) {
    const label =
      worker.rank === 'Station Checker'
        ? 'Station Ticket Checker'
        : worker.rank === 'City Entry Checker'
        ? 'City Entry Checker'
        : 'Highway Ticket Checker';
    return {
      id: `dynamic_cp_${worker.assignedCheckpointCode || 'any'}`,
      code: `CHK-${worker.assignedCheckpointCode || 'WORKER'}`,
      name: worker.assignedCheckpointCode
        ? `${label} (${worker.assignedCheckpointCode})`
        : label,
      allowedTools: ['vip_lane'],
      allowedCheckpointCodes: worker.assignedCheckpointCode ? [worker.assignedCheckpointCode] : [],
      allowedLaneCodes: [],
      canApproveGovWorker: false,
      canApproveOfficialGov: false,
      canDeleteOrTransfer: false,
      instantApproval: false,
    };
  }
  return allRoles.find((r) => r.id === 'role_gov_clerk') || DEFAULT_ROLES[1];
}

function resolveRoleForAgent(
  roleId: string | undefined,
  allRoles: CivicRole[]
): CivicRole {
  if (roleId) {
    const exact = allRoles.find((r) => r.id === roleId);
    if (exact) return exact;
  }
  return allRoles.find((r) => r.id === 'role_agent_seller') || DEFAULT_ROLES[DEFAULT_ROLES.length - 1];
}

export interface AgentCzAccessResult {
  allowed: boolean;
  needsCode: boolean;
  permanent?: boolean;
  reason?: string;
}

export interface AppSwitchPromptState {
  targetApp: InstallableAppMode;
  sourceApp: InstallableAppMode;
  phase: 'checking' | 'fallback_web';
  webUrl: string;
  launchUrl: string;
  installedHint: boolean | null;
}

export interface CivicContextValue {
  // Firebase Auth & Bootstrap
  user: User | null;
  authReady: boolean;
  registryReady: boolean;
  busy: boolean;
  anonAuthError: string | null;
  toast: { message: string; tone: 'info' | 'success' | 'error' } | null;
  notify: (message: string, tone?: 'info' | 'success' | 'error') => void;
  signInWithGoogle: () => Promise<User | null>;
  connectAnonymously: () => Promise<void>;
  signOutGoogle: () => Promise<void>;

  // Universal Quick Re-Sign & Post-Sign-In Chooser
  quickResignPrefs: QuickResignPrefs;
  postSignInPrompt: PostSignInPromptState | null;
  dismissPostSignInPrompt: () => void;
  saveQuickResignAccount: (account: Omit<SavedQuickAccount, 'savedAt'>) => void;
  removeQuickResignAccount: (accountId: string) => void;
  toggleAccountGoogleQuickResign: (accountId: string, enabled: boolean, googleEmail?: string) => void;
  setDontAskQuickResignAccount: (accountId: string, dontAsk: boolean) => void;
  setDontAskQuickResignGlobal: (dontAskGlobal: boolean) => void;
  signInWithQuickResign: (account: SavedQuickAccount) => Promise<{ ok: boolean; error?: string }>;

  // Portal Sessions (Citizen CZ/Bank & Gov Worker/Agent co-exist independently)
  lockedAppMode: InstallableAppMode | null;
  appSwitchPrompt: AppSwitchPromptState | null;
  dismissAppSwitchPrompt: () => void;
  requestOpenTargetApp: (target: InstallableAppMode) => void;
  activeWorkspace: 'entry' | 'cz' | 'bank' | 'worker';
  entryTab: 'citizen' | 'gov';
  switchWorkspace: (
    target: 'entry' | 'cz' | 'bank' | 'worker',
    tab?: 'citizen' | 'gov'
  ) => void;
  isRegistryOwner: boolean;
  adminLockConfigured: boolean;
  activeCitizenId: string | null;
  activeCitizen: Citizen | null;
  operatorSession: OperatorSession | null;
  linkedWorkersForActiveCitizen: StaffRecord[];
  hasTool: (tool: ToolPermission) => boolean;
  checkAgentCzAccess: (citizen: Citizen | null, enteredAccessCode?: string) => AgentCzAccessResult;
  sendAgentAppCode: (
    citizen: Citizen
  ) => Promise<{ ok: boolean; error?: string; docId?: string }>;
  unlockPermanentAgentAccess: (
    citizen: Citizen,
    agentAccessCode: string,
    appVerificationCode: string
  ) => Promise<{ ok: boolean; error?: string }>;
  revokePermanentAgentAccess: (
    citizen: Citizen,
    officialMark: string
  ) => Promise<{ ok: boolean; error?: string }>;
  signInCitizenWithSetupCode: (
    identifier: string,
    secret: string
  ) => Promise<{ ok: boolean; error?: string; needsPasswordSetup?: boolean }>;
  signInCitizenWithPasskey: (
    identifier?: string
  ) => Promise<{ ok: boolean; error?: string; cancelled?: boolean }>;
  completeCitizenPasskeySignIn: (
    citizen: Citizen,
    passkeyId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  registerCitizenPasskeyForAccount: (
    citizenId: string,
    label?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  removeCitizenPasskey: (
    citizenId: string,
    passkeyId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  setCitizenPrivatePassword: (
    citizenId: string,
    newPassword: string,
    currentPassword?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  signOutCitizen: () => void;
  signInOperator: (markOrUsername: string, pin: string) => Promise<{ ok: boolean; error?: string }>;
  signInWorkerViaLinkedCitizen: (workerId: string) => { ok: boolean; error?: string };
  signInWorkerWithCitizenPasskey: (preferredWorkerQuery?: string) => Promise<{
    ok: boolean;
    error?: string;
    cancelled?: boolean;
    needsWorkerChoice?: boolean;
    matchedWorkers?: StaffRecord[];
    citizen?: Citizen;
  }>;
  signInWorkerWithPasskey: (
    identifier?: string
  ) => Promise<{ ok: boolean; error?: string; cancelled?: boolean }>;
  completeWorkerPasskeySignIn: (
    worker: StaffRecord,
    passkeyId: string
  ) => Promise<{ ok: boolean; error?: string }>;
  registerCurrentWorkerPasskey: (label?: string) => Promise<{ ok: boolean; error?: string }>;
  removeCurrentWorkerPasskey: (passkeyId: string) => Promise<{ ok: boolean; error?: string }>;
  setupAdminLockPasscode: (
    newPasscode: string,
    currentPasscode?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  unlockAdminPanel: (passcode: string) => Promise<{ ok: boolean; error?: string }>;
  changeOwnOperatorPin: (
    currentPin: string,
    newPin: string
  ) => Promise<{ ok: boolean; error?: string }>;
  signOutOperator: () => void;

  // Live Firestore Data
  registry: RegistryMeta | null;
  roles: CivicRole[];
  hasStoredRoles: boolean;
  territories: Territory[];
  citizens: Citizen[];
  plots: Plot[];
  mapFeatures: MapFeature[];
  stations: Station[];
  railLines: RailLine[];
  highways: Highway[];
  passes: TransitPass[];
  staff: StaffRecord[];
  approvals: ApprovalRequest[];
  finance: FinanceRecord[];
  bills: TransactionBill[];
  legalDocs: LegalDocRecord[];
  messages: CivicMessage[];
  messageGroups: CivicMessageGroup[];
  galleryTerrain: GalleryTerrainItem[];

  // Derived helpers
  buildings: StaffRecord[];
  workers: StaffRecord[];
  shops: StaffRecord[];
  branches: FinanceRecord[];
  bankAccounts: FinanceRecord[];
  bankCards: FinanceRecord[];
  bankRequests: FinanceRecord[];
  bankAlerts: FinanceRecord[];
  merchants: FinanceRecord[];
  quickPayCodes: FinanceRecord[];
  paymentRequests: FinanceRecord[];
  depositChecks: FinanceRecord[];
  cardCashbacks: FinanceRecord[];
  cardGambles: FinanceRecord[];
  taxBills: FinanceRecord[];
  scanLogs: FinanceRecord[];

  // Actions
  seedStarterWorld: () => Promise<void>;
  seedDefaultRoles: () => Promise<void>;
  updateRegistrySettings: (
    patch: Partial<
      Pick<
        RegistryMeta,
        | 'name'
        | 'emrPerIon'
        | 'tierConfigs'
        | 'discountConfig'
        | 'worldSeed'
        | 'worldVersion'
        | 'worldEdition'
        | 'disableSeedViewForEveryone'
        | 'nonRenderCutoffChunks'
        | 'nonRenderChunkKeys'
        | 'renderOriginChunkX'
        | 'renderOriginChunkZ'
        | 'cardTiers'
        | 'rewardTiers'
        | 'cardRewardRules'
        | 'cardTierRewards'
        | 'rewardCatalog'
      >
    >
  ) => Promise<void>;
  upsertDoc: (subcollection: string, id: string, data: Record<string, unknown>, isCreate?: boolean) => Promise<void>;
  removeDoc: (subcollection: string, id: string) => Promise<void>;
  approveRequest: (req: ApprovalRequest, approverMark: string, note?: string) => Promise<void>;
  declineRequest: (req: ApprovalRequest, approverMark: string, note: string) => Promise<void>;
  exportRegistryJson: () => string;
  importRegistryJson: (raw: string) => Promise<void>;
  refreshMessagesNow: () => Promise<void>;
}

const CivicContext = createContext<CivicContextValue | null>(null);

export function CivicProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [registryReady, setRegistryReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ message: string; tone: 'info' | 'success' | 'error' } | null>(null);

  const [registry, setRegistry] = useState<RegistryMeta | null>(null);
  const [rawRoles, setRawRoles] = useState<CivicRole[]>([]);
  const [territories, setTerritories] = useState<Territory[]>([]);
  const [citizens, setCitizens] = useState<Citizen[]>([]);
  const [plots, setPlots] = useState<Plot[]>([]);
  const [mapFeatures, setMapFeatures] = useState<MapFeature[]>([]);
  const [bills, setBills] = useState<TransactionBill[]>([]);
  const [legalDocs, setLegalDocs] = useState<LegalDocRecord[]>([]);
  const [messages, setMessages] = useState<CivicMessage[]>([]);
  const [messageGroups, setMessageGroups] = useState<CivicMessageGroup[]>([]);
  const [stations, setStations] = useState<Station[]>([]);
  const [railLines, setRailLines] = useState<RailLine[]>([]);
  const [highways, setHighways] = useState<Highway[]>([]);
  const [passes, setPasses] = useState<TransitPass[]>([]);
  const [staff, setStaff] = useState<StaffRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [rawFinance, setRawFinance] = useState<FinanceRecord[]>([]);
  const [dedicatedDepositChecks, setDedicatedDepositChecks] = useState<FinanceRecord[]>([]);
  const [galleryTerrain, setGalleryTerrain] = useState<GalleryTerrainItem[]>([]);
  const [anonAuthError, setAnonAuthError] = useState<string | null>(null);
  const [manualDisconnect, setManualDisconnect] = useState<boolean>(false);
  const [quickResignPrefs, setQuickResignPrefs] = useState<QuickResignPrefs>(() =>
    loadQuickResignPrefs()
  );
  const [postSignInPrompt, setPostSignInPrompt] = useState<PostSignInPromptState | null>(null);
  const anonAttemptedRef = useRef(false);

  const finance = useMemo(() => {
    const byId = new Map<string, FinanceRecord>();
    for (const item of rawFinance) {
      byId.set(item.id, item);
    }
    for (const dc of dedicatedDepositChecks) {
      byId.set(dc.id, dc);
    }
    return Array.from(byId.values());
  }, [rawFinance, dedicatedDepositChecks]);

  const [activeCitizenId, setActiveCitizenId] = useState<string | null>(() => {
    try {
      return localStorage.getItem('civic_active_cz_id');
    } catch {
      return null;
    }
  });

  const [rawOperatorSession, setRawOperatorSession] = useState<OperatorSession | null>(() => {
    try {
      const saved = localStorage.getItem('civic_operator_session');
      return saved ? (JSON.parse(saved) as OperatorSession) : null;
    } catch {
      return null;
    }
  });

  const [lockedAppMode] = useState<InstallableAppMode | null>(() =>
    getLockedStandaloneApp()
  );
  const [appSwitchPrompt, setAppSwitchPrompt] = useState<AppSwitchPromptState | null>(null);
  const appSwitchCleanupRef = useRef<(() => void) | null>(null);

  const [activeWorkspace, setActiveWorkspace] = useState<'entry' | 'cz' | 'bank' | 'worker'>(() => {
    const locked = getLockedStandaloneApp();
    if (locked) return locked;
    const mode = getCurrentAppMode();
    if (mode === 'bank') return 'bank';
    if (mode === 'cz') return 'cz';
    if (mode === 'worker') return 'worker';
    try {
      const hasCz = Boolean(localStorage.getItem('civic_active_cz_id'));
      const hasWorker = Boolean(localStorage.getItem('civic_operator_session'));
      if (hasCz) return 'cz';
      if (hasWorker) return 'worker';
    } catch {
      // ignore
    }
    return 'entry';
  });

  const [entryTab, setEntryTab] = useState<'citizen' | 'gov'>(() => {
    const locked = getLockedStandaloneApp();
    if (locked) return locked === 'worker' ? 'gov' : 'citizen';
    return getCurrentAppMode() === 'worker' ? 'gov' : 'citizen';
  });

  const notify = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setToast({ message, tone });
  }, []);

  const dismissAppSwitchPrompt = useCallback(() => {
    if (appSwitchCleanupRef.current) {
      appSwitchCleanupRef.current();
      appSwitchCleanupRef.current = null;
    }
    setAppSwitchPrompt(null);
  }, []);

  useEffect(() => {
    return () => {
      if (appSwitchCleanupRef.current) {
        appSwitchCleanupRef.current();
        appSwitchCleanupRef.current = null;
      }
    };
  }, []);

  /**
   * Called inside an installed standalone PWA when the user tries to open another app.
   * Keeps the current app locked in-place, attempts to launch the target installed app,
   * detects whether the user left (visibilitychange / blur / pagehide) or stayed:
   * - If the user leaves → cancels fallback and returns cleanly to the current app.
   * - If the user stays → opens the web fallback and shows a 1-tap web link sheet.
   */
  const requestOpenTargetApp = useCallback(
    (target: InstallableAppMode) => {
      const source: InstallableAppMode = lockedAppMode || 'bank';
      if (target === source) return;

      if (appSwitchCleanupRef.current) {
        appSwitchCleanupRef.current();
        appSwitchCleanupRef.current = null;
      }

      const launchUrl = buildAppWebUrl(target, false);
      const webUrl = buildAppWebUrl(target, true);
      const targetName = INSTALLABLE_APPS[target].shortName;
      const sourceName = INSTALLABLE_APPS[source].shortName;

      let settled = false;
      let timerId: ReturnType<typeof setTimeout> | null = null;

      const cleanup = () => {
        if (timerId !== null) {
          clearTimeout(timerId);
          timerId = null;
        }
        document.removeEventListener('visibilitychange', onLeave);
        window.removeEventListener('blur', onLeave);
        window.removeEventListener('pagehide', onLeave);
      };

      const onLeave = () => {
        if (settled) return;
        // Wait a tiny beat on blur to confirm user actually left rather than spurious event
        if (document.visibilityState === 'hidden' || !document.hasFocus()) {
          settled = true;
          cleanup();
          appSwitchCleanupRef.current = null;
          setAppSwitchPrompt(null);
          notify(`Opened ${targetName}. You're back in ${sourceName}.`, 'info');
        }
      };

      document.addEventListener('visibilitychange', onLeave);
      window.addEventListener('blur', onLeave);
      window.addEventListener('pagehide', onLeave);
      appSwitchCleanupRef.current = cleanup;

      setAppSwitchPrompt({
        targetApp: target,
        sourceApp: source,
        phase: 'checking',
        webUrl,
        launchUrl,
        installedHint: null,
      });

      // Attempt to launch the installed target app inside the user click gesture
      openExternalAnchor(launchUrl);

      // Check Chromium's related apps API in parallel for accurate messaging
      void checkRelatedInstalledApp(target).then((installed) => {
        if (settled || installed === null) return;
        setAppSwitchPrompt((prev) =>
          prev && prev.targetApp === target ? { ...prev, installedHint: installed } : prev
        );
      });

      // If the user is still inside this app after 1.8s, the target app didn't launch → open web fallback
      timerId = setTimeout(() => {
        if (settled) return;
        if (document.visibilityState === 'hidden' || !document.hasFocus()) {
          onLeave();
          return;
        }
        settled = true;
        cleanup();
        appSwitchCleanupRef.current = null;
        setAppSwitchPrompt({
          targetApp: target,
          sourceApp: source,
          phase: 'fallback_web',
          webUrl,
          launchUrl,
          installedHint: false,
        });
        openExternalAnchor(webUrl);
      }, 1800);
    },
    [lockedAppMode, notify]
  );

  const switchWorkspace = useCallback(
    (target: 'entry' | 'cz' | 'bank' | 'worker', tab?: 'citizen' | 'gov') => {
      // Standalone installed apps are strictly isolated: cannot switch into another app in-place
      if (lockedAppMode) {
        if (target === 'entry') {
          setActiveWorkspace('entry');
          setEntryTab(lockedAppMode === 'worker' ? 'gov' : 'citizen');
          return;
        }
        if (target !== lockedAppMode) {
          requestOpenTargetApp(target);
          return;
        }
        setActiveWorkspace(lockedAppMode);
        setEntryTab(lockedAppMode === 'worker' ? 'gov' : 'citizen');
        return;
      }

      // Regular web browser: allow seamless in-tab switching across all apps
      setActiveWorkspace(target);
      if (tab) {
        setEntryTab(tab);
      } else if (target === 'worker') {
        setEntryTab('gov');
      } else if (target === 'cz' || target === 'bank') {
        setEntryTab('citizen');
      }
      if (typeof window !== 'undefined') {
        const nextUrl =
          target === 'bank'
            ? '/?app=bank'
            : target === 'cz'
            ? '/?app=cz'
            : target === 'worker'
            ? '/?app=worker'
            : '/';
        try {
          window.history.replaceState(null, '', nextUrl);
        } catch {
          // ignore
        }
      }
    },
    [lockedAppMode, requestOpenTargetApp]
  );

  useEffect(() => {
    if (!toast) return;
    const ms = toast.tone === 'error' ? 10000 : 4000;
    const t = setTimeout(() => setToast(null), ms);
    return () => clearTimeout(t);
  }, [toast]);

  const lastUidRef = useRef<string | null>(null);
  const ensuredMemberUidsRef = useRef<Set<string>>(new Set());

  const ensureRegistryMember = useCallback(async (fbUser: User) => {
    const regRef = doc(db, 'registries', REGISTRY_ID);
    const memRef = doc(db, 'registries', REGISTRY_ID, 'members', fbUser.uid);
    const safeDisplayName = (fbUser.displayName || fbUser.email || 'Civic User').slice(0, 100);

    const regSnap = await getDoc(regRef);
    if (!regSnap.exists()) {
      await setDoc(regRef, {
        name: 'Federal Civic Registry',
        openAccess: true,
        emrPerIon: 1,
        seeded: false,
        ownerId: fbUser.uid,
        tierConfigs: DEFAULT_TIER_CONFIGS,
        discountConfig: DEFAULT_DISCOUNT_CONFIG,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await setDoc(memRef, {
        uid: fbUser.uid,
        displayName: safeDisplayName,
        role: 'owner',
        joinedAt: serverTimestamp(),
      });
    } else {
      const regData = regSnap.data();
      const isOwner =
        regData?.ownerId === fbUser.uid ||
        fbUser.email?.toLowerCase() === ADMIN_OWNER_EMAIL;
      if (isOwner && regData?.openAccess !== true) {
        await updateDoc(regRef, {
          openAccess: true,
          updatedAt: serverTimestamp(),
        });
      }
      const memSnap = await getDoc(memRef);
      if (!memSnap.exists()) {
        await setDoc(memRef, {
          uid: fbUser.uid,
          displayName: safeDisplayName,
          role: isOwner ? 'owner' : 'editor',
          joinedAt: serverTimestamp(),
        });
      }
    }
    ensuredMemberUidsRef.current.add(fbUser.uid);
  }, []);

  // 1. Auth Readiness Gate + Auto Anonymous Connection
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      const nextUid = fbUser?.uid ?? null;
      if (nextUid !== lastUidRef.current) {
        lastUidRef.current = nextUid;
        setRegistryReady(false);
        if (!fbUser) {
          setRegistry(null);
        }
      }
      if (fbUser) {
        setAnonAuthError(null);
      }
      setUser(fbUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!authReady || user || manualDisconnect || anonAttemptedRef.current) return;
    anonAttemptedRef.current = true;
    void signInAnonymously(auth).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes('operation-not-allowed') ||
        msg.includes('admin-restricted-operation')
      ) {
        setAnonAuthError(
          'Anonymous Sign-In is not enabled in Firebase Console yet. Use Google Sign-In below or enable Authentication → Sign-in method → Anonymous.'
        );
      } else {
        setAnonAuthError(`Guest cloud connection paused: ${msg}`);
      }
    });
  }, [authReady, user, manualDisconnect]);

  // 2. Ensure Root Registry + Member Master Gate once signed in
  useEffect(() => {
    if (!authReady || !user) return;
    let cancelled = false;

    async function bootstrapRegistry() {
      if (!user) return;
      try {
        await ensureRegistryMember(user);
        if (!cancelled) setRegistryReady(true);
      } catch (err) {
        if (!cancelled) {
          notify(
            `Registry connection failed: ${formatWriteError(err, `join registries/${REGISTRY_ID}`)}`,
            'error'
          );
        }
      }
    }

    void bootstrapRegistry();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, ensureRegistryMember, notify]);

  // 3. Real-time bounded listeners gated on authReady && user && registryReady
  useEffect(() => {
    if (!authReady || !user || !registryReady) return;

    const unsubs: (() => void)[] = [];

    const regPath = `registries/${REGISTRY_ID}`;
    unsubs.push(
      onSnapshot(
        doc(db, 'registries', REGISTRY_ID),
        (snap) => {
          if (snap.exists()) {
            const d = snap.data();
            setRegistry({
              id: snap.id,
              name: d.name || 'Federal Civic Registry',
              openAccess: Boolean(d.openAccess),
              emrPerIon: Number(d.emrPerIon ?? 1),
              seeded: Boolean(d.seeded),
              ownerId: d.ownerId || '',
              adminPasscodeHash: typeof d.adminPasscodeHash === 'string' ? d.adminPasscodeHash : undefined,
              worldSeed: typeof d.worldSeed === 'string' ? d.worldSeed : undefined,
              worldVersion: typeof d.worldVersion === 'string' ? d.worldVersion : undefined,
              worldEdition:
                d.worldEdition === 'Bedrock' || d.worldEdition === 'Java'
                  ? d.worldEdition
                  : undefined,
              disableSeedViewForEveryone: Boolean(d.disableSeedViewForEveryone),
              nonRenderCutoffChunks:
                typeof d.nonRenderCutoffChunks === 'number' ? d.nonRenderCutoffChunks : undefined,
              nonRenderChunkKeys: Array.isArray(d.nonRenderChunkKeys)
                ? d.nonRenderChunkKeys.filter((k): k is string => typeof k === 'string').slice(0, 200)
                : undefined,
              renderOriginChunkX:
                typeof d.renderOriginChunkX === 'number' ? d.renderOriginChunkX : undefined,
              renderOriginChunkZ:
                typeof d.renderOriginChunkZ === 'number' ? d.renderOriginChunkZ : undefined,
              tierConfigs: (d.tierConfigs as TierConfig[]) || DEFAULT_TIER_CONFIGS,
              discountConfig: (d.discountConfig as DiscountConfig) || DEFAULT_DISCOUNT_CONFIG,
              cardTiers: Array.isArray(d.cardTiers)
                ? (d.cardTiers as CardTierDef[])
                : undefined,
              rewardTiers: Array.isArray(d.rewardTiers)
                ? (d.rewardTiers as RewardTierDef[])
                : undefined,
              cardRewardRules: Array.isArray(d.cardRewardRules)
                ? (d.cardRewardRules as CardRewardRule[])
                : undefined,
              cardTierRewards: Array.isArray(d.cardTierRewards)
                ? (d.cardTierRewards as CardTierFixedReward[])
                : undefined,
              rewardCatalog: Array.isArray(d.rewardCatalog)
                ? (d.rewardCatalog as RewardRedemptionItem[])
                : undefined,
            });
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, regPath)
      )
    );

    const bindCol = <T extends { id: string }>(
      sub: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      maxDocs = 250
    ) => {
      const path = `registries/${REGISTRY_ID}/${sub}`;
      const q = query(collection(db, 'registries', REGISTRY_ID, sub), limit(maxDocs));
      unsubs.push(
        onSnapshot(
          q,
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as Omit<T, 'id'>),
              id: d.id,
            })) as T[];
            setter(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, path)
        )
      );
    };

    bindCol<CivicRole>('roles', setRawRoles, 100);
    bindCol<Territory>('territories', setTerritories, 200);
    bindCol<Citizen>('citizens', setCitizens, 300);
    bindCol<Plot>('plots', setPlots, 300);
    bindCol<MapFeature>('mapFeatures', setMapFeatures, 400);
    bindCol<Station>('stations', setStations, 200);
    bindCol<RailLine>('railLines', setRailLines, 200);
    bindCol<Highway>('highways', setHighways, 200);
    bindCol<TransitPass>('passes', setPasses, 400);
    bindCol<StaffRecord>('staff', setStaff, 250);
    bindCol<ApprovalRequest>('approvals', setApprovals, 400);
    bindCol<FinanceRecord>('finance', setRawFinance, 600);
    bindCol<TransactionBill>('bills', setBills, 400);
    bindCol<LegalDocRecord>('legalDocs', setLegalDocs, 300);

    // Dedicated bounded listener for deposit_check records so high-volume alerts/scans never clip chest deposits
    const depositChecksPath = `registries/${REGISTRY_ID}/finance`;
    const depositChecksQuery = query(
      collection(db, 'registries', REGISTRY_ID, 'finance'),
      where('kind', '==', 'deposit_check'),
      limit(300)
    );
    unsubs.push(
      onSnapshot(
        depositChecksQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({
            ...(d.data() as Omit<FinanceRecord, 'id'>),
            id: d.id,
          })) as FinanceRecord[];
          setDedicatedDepositChecks(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, depositChecksPath)
      )
    );

    const galleryQuery = query(collection(db, 'gallery'), limit(100));
    unsubs.push(
      onSnapshot(
        galleryQuery,
        (snap) => {
          const list = snap.docs.map((d) => ({
            ...(d.data() as Omit<GalleryTerrainItem, 'id'>),
            id: d.id,
          })) as GalleryTerrainItem[];
          setGalleryTerrain(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'gallery')
      )
    );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, user, registryReady]);

  // Active citizen doc ID (uppercase) used strictly for private chat session binding & scoped queries
  const activeCitizenDocId = useMemo(
    () =>
      citizens
        .find((c) => c.id === activeCitizenId)
        ?.docId?.trim()
        .toUpperCase() || '',
    [citizens, activeCitizenId]
  );

  const citizensRef = useRef<Citizen[]>(citizens);
  useEffect(() => {
    citizensRef.current = citizens;
  }, [citizens]);

  const chatSessionEstablishedRef = useRef<string>('');

  const refreshMessagesNow = useCallback(async () => {
    if (!authReady || !user || !registryReady || !activeCitizenDocId) return;
    try {
      const [msgSnap, grpSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'registries', REGISTRY_ID, 'messages'),
            where('participants', 'array-contains', activeCitizenDocId),
            limit(250)
          )
        ),
        getDocs(
          query(
            collection(db, 'registries', REGISTRY_ID, 'messageGroups'),
            where('memberCitizenDocIds', 'array-contains', activeCitizenDocId),
            limit(100)
          )
        ),
      ]);
      setMessages(
        msgSnap.docs.map((d) => ({
          ...(d.data() as Omit<CivicMessage, 'id'>),
          id: d.id,
        })) as CivicMessage[]
      );
      setMessageGroups(
        grpSnap.docs.map((d) => ({
          ...(d.data() as Omit<CivicMessageGroup, 'id'>),
          id: d.id,
        })) as CivicMessageGroup[]
      );
    } catch {
      // keep existing live snapshot data on transient failure
    }
  }, [authReady, user, registryReady, activeCitizenDocId]);

  // Fast foreground / focus / reconnect refresh for both web tabs and installed PWA apps
  useEffect(() => {
    if (!authReady || !user || !registryReady || !activeCitizenDocId) return;
    const handleWake = () => {
      if (document.visibilityState === 'visible') {
        void refreshMessagesNow();
      }
    };
    window.addEventListener('focus', handleWake);
    window.addEventListener('online', handleWake);
    document.addEventListener('visibilitychange', handleWake);
    return () => {
      window.removeEventListener('focus', handleWake);
      window.removeEventListener('online', handleWake);
      document.removeEventListener('visibilitychange', handleWake);
    };
  }, [authReady, user, registryReady, activeCitizenDocId, refreshMessagesNow]);

  // Private messages & group chats: bind ONLY for the currently signed-in citizen (no global fetch)
  useEffect(() => {
    if (!authReady || !user || !registryReady || !activeCitizenDocId) {
      chatSessionEstablishedRef.current = '';
      setMessages([]);
      setMessageGroups([]);
      if (authReady && user && registryReady && !activeCitizenDocId) {
        void deleteDoc(
          doc(db, 'registries', REGISTRY_ID, 'chatSessions', user.uid)
        ).catch(() => {
          // ignore if missing or offline
        });
      }
      return;
    }

    let cancelled = false;
    const unsubs: (() => void)[] = [];
    const sessionKey = `${user.uid}::${activeCitizenDocId}`;
    const sessionRef = doc(
      db,
      'registries',
      REGISTRY_ID,
      'chatSessions',
      user.uid
    );

    const attachListeners = () => {
      if (cancelled) return;

      // Auto-create CZ ID stored encryption key by default once chat session is active
      const activeCzObj = citizensRef.current.find(
        (c) => c.docId.trim().toUpperCase() === activeCitizenDocId
      );
      if (activeCzObj) {
        void ensureCzEncryptionKey({
          citizen: activeCzObj,
          upsertDoc: async (subcollection, id, data) => {
            await updateDoc(doc(db, 'registries', REGISTRY_ID, subcollection, id), {
              ...data,
              updatedAt: serverTimestamp(),
            });
          },
        });
      }

      const messagesPath = `registries/${REGISTRY_ID}/messages`;
      const messagesQuery = query(
        collection(db, 'registries', REGISTRY_ID, 'messages'),
        where('participants', 'array-contains', activeCitizenDocId),
        limit(250)
      );
      unsubs.push(
        onSnapshot(
          messagesQuery,
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as Omit<CivicMessage, 'id'>),
              id: d.id,
            })) as CivicMessage[];
            setMessages(list);
          },
          (err) => {
            if (!cancelled) {
              console.warn('Private messages listener error:', messagesPath, err);
            }
          }
        )
      );

      const groupsPath = `registries/${REGISTRY_ID}/messageGroups`;
      const groupsQuery = query(
        collection(db, 'registries', REGISTRY_ID, 'messageGroups'),
        where('memberCitizenDocIds', 'array-contains', activeCitizenDocId),
        limit(100)
      );
      unsubs.push(
        onSnapshot(
          groupsQuery,
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as Omit<CivicMessageGroup, 'id'>),
              id: d.id,
            })) as CivicMessageGroup[];
            setMessageGroups(list);
          },
          (err) => {
            if (!cancelled) {
              console.warn('Private messageGroups listener error:', groupsPath, err);
            }
          }
        )
      );
    };

    if (chatSessionEstablishedRef.current === sessionKey) {
      attachListeners();
    } else {
      void setDoc(sessionRef, {
        citizenDocId: activeCitizenDocId,
        updatedAt: serverTimestamp(),
      })
        .then(() => {
          chatSessionEstablishedRef.current = sessionKey;
          attachListeners();
        })
        .catch((err) => {
          if (!cancelled) {
            console.warn('Failed to establish private chat session:', err);
            setMessages([]);
            setMessageGroups([]);
          }
        });
    }

    return () => {
      cancelled = true;
      unsubs.forEach((u) => u());
    };
  }, [authReady, user, registryReady, activeCitizenDocId]);

  // Keep in-memory ID collision registry synced with all loaded Civic IDs & Transaction IDs
  useEffect(() => {
    const ids: string[] = [];
    for (const c of citizens) {
      ids.push(c.docId);
      for (const rec of c.civicRecords || []) ids.push(rec.docId);
    }
    for (const p of plots) ids.push(p.docId);
    for (const mf of mapFeatures) ids.push(mf.docId);
    for (const ps of passes) ids.push(ps.docId);
    for (const s of staff) {
      ids.push(s.docId);
      for (const sh of s.settlementHistory || []) {
        if (sh.txId) ids.push(sh.txId);
      }
    }
    for (const a of approvals) {
      ids.push(a.targetDocId);
      if (a.paymentTxId) ids.push(a.paymentTxId);
      if (a.priorityTxId) ids.push(a.priorityTxId);
    }
    for (const f of finance) {
      ids.push(f.docId);
      if (f.depositTxId) ids.push(f.depositTxId);
      if (f.reversalTxId) ids.push(f.reversalTxId);
      if (f.refundTxId) ids.push(f.refundTxId);
      if (f.paidTxId) ids.push(f.paidTxId);
      for (const tx of f.transactions || []) {
        if (tx.txId) ids.push(tx.txId);
      }
    }
    for (const b of bills) {
      ids.push(b.docId);
      if (b.txId) ids.push(b.txId);
    }
    for (const ld of legalDocs) {
      if (ld.docId) ids.push(ld.docId);
      if (ld.creatorLegalDocId) ids.push(ld.creatorLegalDocId);
      if (ld.creatorDocAprId) ids.push(ld.creatorDocAprId);
    }
    registerKnownCivicIds(ids);
  }, [citizens, plots, mapFeatures, passes, staff, approvals, finance, bills, legalDocs]);

  const roles = useMemo(() => (rawRoles.length > 0 ? rawRoles : DEFAULT_ROLES), [rawRoles]);

  const signInWithGoogle = useCallback(async (): Promise<User | null> => {
    setBusy(true);
    setManualDisconnect(false);
    setAnonAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      notify(`Connected via Google (${cred.user.email || 'Verified'})`, 'success');
      return cred.user;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Google sign-in failed', 'error');
      return null;
    } finally {
      setBusy(false);
    }
  }, [notify]);

  const connectAnonymously = useCallback(async () => {
    setBusy(true);
    setManualDisconnect(false);
    setAnonAuthError(null);
    try {
      await signInAnonymously(auth);
      notify('Connected with Anonymous Cloud Session', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes('operation-not-allowed') ||
        msg.includes('admin-restricted-operation')
      ) {
        setAnonAuthError(
          'Anonymous Sign-In is disabled in Firebase Console. Enable Anonymous Auth or use Google Sign-In.'
        );
      } else {
        setAnonAuthError(msg);
      }
      notify('Could not start anonymous session', 'error');
    } finally {
      setBusy(false);
    }
  }, [notify]);

  const signOutGoogle = useCallback(async () => {
    setManualDisconnect(true);
    setPostSignInPrompt(null);
    setMessages([]);
    setMessageGroups([]);
    const uid = auth.currentUser?.uid;
    if (uid) {
      try {
        await deleteDoc(doc(db, 'registries', REGISTRY_ID, 'chatSessions', uid));
      } catch {
        // ignore if missing or offline
      }
    }
    await fbSignOut(auth);
    setActiveCitizenId(null);
    setRawOperatorSession(null);
    try {
      localStorage.removeItem('civic_active_cz_id');
      localStorage.removeItem('civic_operator_session');
    } catch {
      // ignore
    }
  }, []);

  const updateQuickPrefs = useCallback(
    (updater: (prev: QuickResignPrefs) => QuickResignPrefs) => {
      setQuickResignPrefs((prev) => {
        const next = updater(prev);
        saveQuickResignPrefs(next);
        return next;
      });
    },
    []
  );

  const dismissPostSignInPrompt = useCallback(() => {
    setPostSignInPrompt(null);
  }, []);

  const saveQuickResignAccount = useCallback(
    (account: Omit<SavedQuickAccount, 'savedAt'>) => {
      const nowIso = new Date().toISOString();
      updateQuickPrefs((prev) => {
        const filtered = prev.accounts.filter((a) => a.id !== account.id);
        return {
          ...prev,
          dontAskIds: prev.dontAskIds.filter((x) => x !== account.id),
          accounts: [{ ...account, savedAt: nowIso }, ...filtered].slice(0, 20),
        };
      });
      notify(
        account.googleQuickResign
          ? `Saved ${account.displayName} with Google Quick Re-Sign`
          : `Saved ${account.displayName} for Quick Re-Sign on this device`,
        'success'
      );
    },
    [updateQuickPrefs, notify]
  );

  const removeQuickResignAccount = useCallback(
    (accountId: string) => {
      updateQuickPrefs((prev) => ({
        ...prev,
        accounts: prev.accounts.filter((a) => a.id !== accountId),
      }));
      notify('Removed saved account from Quick Re-Sign', 'info');
    },
    [updateQuickPrefs, notify]
  );

  const toggleAccountGoogleQuickResign = useCallback(
    (accountId: string, enabled: boolean, googleEmail?: string) => {
      updateQuickPrefs((prev) => ({
        ...prev,
        accounts: prev.accounts.map((a) =>
          a.id === accountId
            ? {
                ...a,
                googleQuickResign: enabled,
                googleEmail: enabled ? googleEmail || a.googleEmail : a.googleEmail,
              }
            : a
        ),
      }));
    },
    [updateQuickPrefs]
  );

  const setDontAskQuickResignAccount = useCallback(
    (accountId: string, dontAsk: boolean) => {
      updateQuickPrefs((prev) => ({
        ...prev,
        dontAskIds: dontAsk
          ? Array.from(new Set([...prev.dontAskIds, accountId])).slice(0, 60)
          : prev.dontAskIds.filter((x) => x !== accountId),
      }));
    },
    [updateQuickPrefs]
  );

  const setDontAskQuickResignGlobal = useCallback(
    (dontAskGlobal: boolean) => {
      updateQuickPrefs((prev) => ({
        ...prev,
        dontAskGlobal,
      }));
    },
    [updateQuickPrefs]
  );

  const upsertDoc = useCallback(
    async (subcollection: string, rawId: string, data: Record<string, unknown>, isCreate = false) => {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        const msg = 'Not connected to cloud session. Please reconnect and try again.';
        notify(`Save failed: ${msg}`, 'error');
        throw new Error(msg);
      }
      if (!ensuredMemberUidsRef.current.has(currentUser.uid)) {
        try {
          await ensureRegistryMember(currentUser);
        } catch {
          // Proceed to write; openAccess rule may still allow it or surface exact error
        }
      }

      const id = sanitizeDocKey(rawId);
      const path = `registries/${REGISTRY_ID}/${subcollection}/${id}`;
      const ref = doc(db, 'registries', REGISTRY_ID, subcollection, id);
      const clean = stripUndefined(data);
      delete clean.id;
      let opType = isCreate ? OperationType.CREATE : OperationType.UPDATE;

      let lastExistingData: Record<string, unknown> | undefined;
      const isFsTimestamp = (v: unknown): boolean =>
        v instanceof Timestamp ||
        (typeof v === 'object' && v !== null && typeof (v as { toMillis?: unknown }).toMillis === 'function');

      const performWrite = async () => {
        if (isCreate) {
          await setDoc(ref, {
            ...clean,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const snap = await getDoc(ref);
          if (!snap.exists()) {
            opType = OperationType.CREATE;
            await setDoc(ref, {
              ...clean,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            const existingData = snap.data();
            lastExistingData = existingData;
            const patchPayload: Record<string, unknown> = {
              ...clean,
              updatedAt: serverTimestamp(),
            };
            if (!isFsTimestamp(existingData?.createdAt)) {
              patchPayload.createdAt = serverTimestamp();
            }
            await updateDoc(ref, patchPayload);
          }
        }
      };

      const changedKeys = Object.keys(clean).join(', ');
      const getDiagLabel = (): string => {
        const base = `${opType} ${subcollection}/${id}${changedKeys ? ` [${changedKeys}]` : ''}`;
        if (!lastExistingData) return base;
        const kindStr = typeof lastExistingData.kind === 'string' ? lastExistingData.kind : typeof lastExistingData.kind;
        const docIdLen = typeof lastExistingData.docId === 'string' ? lastExistingData.docId.length : -1;
        const hasTs = isFsTimestamp(lastExistingData.createdAt);
        return `${base} (existing kind=${kindStr}, docIdLen=${docIdLen}, hasCreatedAtTs=${hasTs}, existingKeys=${Object.keys(lastExistingData).length})`;
      };

      try {
        await performWrite();
      } catch (err) {
        const rawErr = err instanceof Error ? err.message : String(err);
        if (
          rawErr.includes('permission-denied') ||
          rawErr.includes('Missing or insufficient permissions')
        ) {
          try {
            ensuredMemberUidsRef.current.delete(currentUser.uid);
            await ensureRegistryMember(currentUser);
            await performWrite();
            return;
          } catch (retryErr) {
            const diag = getDiagLabel();
            notify(
              `Save failed: ${formatWriteError(retryErr, diag)}`,
              'error'
            );
            handleFirestoreError(retryErr, opType, path, diag);
          }
        }
        const diag = getDiagLabel();
        notify(`Save failed: ${formatWriteError(err, diag)}`, 'error');
        handleFirestoreError(err, opType, path, diag);
      }
    },
    [notify, ensureRegistryMember]
  );

  const removeDoc = useCallback(
    async (subcollection: string, rawId: string) => {
      const currentUser = auth.currentUser;
      if (!currentUser) {
        const msg = 'Not connected to cloud session. Please reconnect and try again.';
        notify(`Delete failed: ${msg}`, 'error');
        throw new Error(msg);
      }
      if (!ensuredMemberUidsRef.current.has(currentUser.uid)) {
        try {
          await ensureRegistryMember(currentUser);
        } catch {
          // Proceed to delete
        }
      }
      const id = sanitizeDocKey(rawId);
      const path = `registries/${REGISTRY_ID}/${subcollection}/${id}`;
      try {
        await deleteDoc(doc(db, 'registries', REGISTRY_ID, subcollection, id));
      } catch (err) {
        notify(`Delete failed: ${formatWriteError(err, `delete ${subcollection}/${id}`)}`, 'error');
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [notify, ensureRegistryMember]
  );

  const updateRegistrySettings = useCallback(
    async (
      patch: Partial<
        Pick<
          RegistryMeta,
          | 'name'
          | 'emrPerIon'
          | 'tierConfigs'
          | 'discountConfig'
          | 'worldSeed'
          | 'worldVersion'
          | 'worldEdition'
          | 'disableSeedViewForEveryone'
          | 'nonRenderCutoffChunks'
          | 'nonRenderChunkKeys'
          | 'renderOriginChunkX'
          | 'renderOriginChunkZ'
          | 'cardTiers'
          | 'rewardTiers'
          | 'cardRewardRules'
          | 'cardTierRewards'
          | 'rewardCatalog'
        >
      >
    ) => {
      if (!auth.currentUser) {
        const msg = 'Not connected to cloud session. Please reconnect and try again.';
        notify(`Settings update failed: ${msg}`, 'error');
        throw new Error(msg);
      }
      const path = `registries/${REGISTRY_ID}`;
      try {
        await updateDoc(doc(db, 'registries', REGISTRY_ID), {
          ...stripUndefined(patch as Record<string, unknown>),
          updatedAt: serverTimestamp(),
        });
        notify('Registry settings saved to Firebase', 'success');
      } catch (err) {
        notify(`Settings update failed: ${formatWriteError(err, 'update registries/main')}`, 'error');
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [notify]
  );

  const seedStarterWorld = useCallback(async () => {
    if (!user) return;
    setBusy(true);
    try {
      const bundle = buildStarterSeed();
      const batch = writeBatch(db);

      const addMany = (sub: string, items: { id: string }[]) => {
        for (const item of items) {
          const clean = stripUndefined(item as unknown as Record<string, unknown>);
          delete clean.id;
          batch.set(doc(db, 'registries', REGISTRY_ID, sub, sanitizeDocKey(item.id)), {
            ...clean,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      };

      addMany('roles', bundle.roles);
      addMany('territories', bundle.territories);
      addMany('citizens', bundle.citizens);
      addMany('plots', bundle.plots);
      addMany('stations', bundle.stations);
      addMany('railLines', bundle.railLines);
      addMany('highways', bundle.highways);
      addMany('passes', bundle.passes);
      addMany('staff', bundle.staff);
      addMany('approvals', bundle.approvals);
      addMany('finance', bundle.finance);

      batch.update(doc(db, 'registries', REGISTRY_ID), {
        seeded: true,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      notify('Marcus & Briani starter government network loaded into Firestore', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `registries/${REGISTRY_ID}/seed`);
    } finally {
      setBusy(false);
    }
  }, [user, notify]);

  const seedDefaultRoles = useCallback(async () => {
    if (!user) return;
    try {
      const batch = writeBatch(db);
      for (const role of DEFAULT_ROLES) {
        const clean = stripUndefined(role as unknown as Record<string, unknown>);
        delete clean.id;
        batch.set(doc(db, 'registries', REGISTRY_ID, 'roles', sanitizeDocKey(role.id)), {
          ...clean,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      notify('Default Civic Roles saved to Firestore', 'success');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `registries/${REGISTRY_ID}/roles`);
    }
  }, [user, notify]);

  const isRegistryOwner = Boolean(
    user &&
      (user.email?.toLowerCase() === ADMIN_OWNER_EMAIL ||
        (registry?.ownerId && registry.ownerId === user.uid))
  );
  const adminLockConfigured = Boolean(registry?.adminPasscodeHash);

  const maybePromptAfterSignIn = useCallback(
    (
      account: Omit<SavedQuickAccount, 'savedAt'>,
      defaultApp: QuickResignAppChoice,
      forceNoSavePrompt = false
    ) => {
      const appMode = getCurrentAppMode();
      const askSave =
        !forceNoSavePrompt && shouldPromptToSaveAccount(quickResignPrefs, account.id);
      const askAppChooser = appMode === 'hub';
      if (askSave || askAppChooser) {
        setPostSignInPrompt({
          account: { ...account, savedAt: new Date().toISOString() },
          askSave,
          askAppChooser,
          defaultApp,
        });
      }
    },
    [quickResignPrefs]
  );

  const signInCitizenWithSetupCode = useCallback(
    async (identifier: string, secret: string) => {
      const q = identifier.trim().toLowerCase();
      const rawSecret = secret.trim();
      if (!q || !rawSecret) {
        return {
          ok: false,
          error: 'Enter both your CZ ID (or MC username) and your Setup Code or Private Password.',
        };
      }
      const match = citizens.find(
        (c) => c.docId.toLowerCase() === q || c.username.toLowerCase() === q
      );
      if (!match) {
        return { ok: false, error: 'No Citizen ID (CZ) found matching that ID or Minecraft username.' };
      }
      if (match.approvalStatus === 'Declined') {
        return { ok: false, error: 'This Citizen ID application was declined by the government.' };
      }

      const hasPassword = Boolean(match.passwordHash && match.passwordSet);
      if (hasPassword) {
        const validPw = await verifySecret(rawSecret, match.passwordHash);
        if (!validPw) {
          return {
            ok: false,
            error:
              'Incorrect private password. If you forgot your password, ask a Government Doc Office to reset your Setup Code.',
          };
        }
      } else {
        if (match.setupCode.toUpperCase() !== rawSecret.toUpperCase()) {
          return {
            ok: false,
            error:
              'Invalid Setup Code. Ask your CZ Maker (Agent or Gov Worker) for your Setup Code.',
          };
        }
        if (!match.setupClaimed) {
          await upsertDoc('citizens', match.id, { setupClaimed: true }, false);
        }
      }

      setActiveCitizenId(match.id);
      try {
        localStorage.setItem('civic_active_cz_id', match.id);
      } catch {
        // ignore
      }
      const modeNow = getCurrentAppMode();
      if (modeNow === 'bank') {
        switchWorkspace('bank', 'citizen');
      } else {
        switchWorkspace('cz', 'citizen');
      }
      maybePromptAfterSignIn(
        {
          id: `cz_${match.docId}`,
          kind: 'citizen',
          targetId: match.id,
          docId: match.docId,
          displayName: match.username,
          subtitle: `${match.docId} · Home ${match.homeAreaCode}`,
          googleQuickResign: false,
          googleEmail:
            user && !user.isAnonymous && user.emailVerified ? user.email || undefined : undefined,
        },
        modeNow === 'bank' ? 'bank' : 'cz'
      );
      notify(
        hasPassword
          ? `Signed in to Citizen Portal as ${match.username} (${match.docId})`
          : `Welcome ${match.username} — please create your private password now.`,
        'success'
      );
      return { ok: true, needsPasswordSetup: !hasPassword };
    },
    [citizens, upsertDoc, notify, maybePromptAfterSignIn, switchWorkspace, user]
  );

  const completeCitizenPasskeySignIn = useCallback(
    async (match: Citizen, passkeyId: string) => {
      if (match.approvalStatus === 'Declined') {
        return { ok: false, error: 'This Citizen ID application was declined by the government.' };
      }

      // Best-effort update of passkey lastUsedAt timestamp
      const existingPasskeys = match.passkeys || [];
      if (existingPasskeys.some((pk) => pk.id === passkeyId)) {
        const nowIso = new Date().toISOString();
        const updatedPasskeys = existingPasskeys.map((pk) =>
          pk.id === passkeyId ? { ...pk, lastUsedAt: nowIso } : pk
        );
        try {
          await upsertDoc(
            'citizens',
            match.id,
            { passkeys: updatedPasskeys, setupClaimed: true },
            false
          );
        } catch {
          // Do not block sign-in if lastUsedAt timestamp write fails
        }
      }

      setActiveCitizenId(match.id);
      try {
        localStorage.setItem('civic_active_cz_id', match.id);
      } catch {
        // ignore
      }
      const modeNow = getCurrentAppMode();
      if (modeNow === 'bank') {
        switchWorkspace('bank', 'citizen');
      } else {
        switchWorkspace('cz', 'citizen');
      }
      maybePromptAfterSignIn(
        {
          id: `cz_${match.docId}`,
          kind: 'citizen',
          targetId: match.id,
          docId: match.docId,
          displayName: match.username,
          subtitle: `${match.docId} · Home ${match.homeAreaCode}`,
          googleQuickResign: false,
          googleEmail:
            user && !user.isAnonymous && user.emailVerified ? user.email || undefined : undefined,
        },
        modeNow === 'bank' ? 'bank' : 'cz'
      );
      notify(`Signed in with Passkey as ${match.username} (${match.docId})`, 'success');
      return { ok: true };
    },
    [upsertDoc, notify, maybePromptAfterSignIn, switchWorkspace, user]
  );

  const signInCitizenWithPasskey = useCallback(
    async (identifier?: string) => {
      const q = (identifier || '').trim().toLowerCase();
      let targetCitizen: Citizen | undefined;
      if (q) {
        targetCitizen = citizens.find(
          (c) => c.docId.toLowerCase() === q || c.username.toLowerCase() === q
        );
        if (!targetCitizen) {
          return {
            ok: false,
            error: 'No Citizen ID (CZ) found matching that ID or Minecraft username.',
          };
        }
      }

      const authRes = await authenticateCitizenPasskey(citizens, { targetCitizen });
      if (!authRes.ok || !authRes.citizen || !authRes.passkey) {
        return {
          ok: false,
          error: authRes.error || 'Passkey sign-in failed.',
          cancelled: authRes.cancelled,
        };
      }

      return await completeCitizenPasskeySignIn(authRes.citizen, authRes.passkey.id);
    },
    [citizens, completeCitizenPasskeySignIn]
  );

  const registerCitizenPasskeyForAccount = useCallback(
    async (citizenId: string, label?: string) => {
      const target = citizens.find((c) => c.id === citizenId);
      if (!target) {
        return { ok: false, error: 'Citizen record not found.' };
      }
      const currentPasskeys = target.passkeys || [];
      if (currentPasskeys.length >= 10) {
        return {
          ok: false,
          error: 'Maximum of 10 Passkeys per CZ account reached. Remove an older Passkey first.',
        };
      }

      const regRes = await registerCitizenPasskey(
        target.docId,
        target.username,
        label,
        currentPasskeys
      );
      if (!regRes.ok || !regRes.passkey) {
        return { ok: false, error: regRes.error || 'Could not register Passkey.' };
      }

      const nextPasskeys = [...currentPasskeys, regRes.passkey].slice(0, 10);
      await upsertDoc(
        'citizens',
        target.id,
        {
          passkeys: nextPasskeys,
          setupClaimed: true,
        },
        false
      );
      notify(
        `Passkey "${regRes.passkey.label}" added for ${target.username} (${target.docId}).`,
        'success'
      );
      return { ok: true };
    },
    [citizens, upsertDoc, notify]
  );

  const removeCitizenPasskey = useCallback(
    async (citizenId: string, passkeyId: string) => {
      const target = citizens.find((c) => c.id === citizenId);
      if (!target) {
        return { ok: false, error: 'Citizen record not found.' };
      }
      const nextPasskeys = (target.passkeys || []).filter((pk) => pk.id !== passkeyId);
      await upsertDoc('citizens', target.id, { passkeys: nextPasskeys }, false);
      notify('Passkey removed from your CZ account.', 'info');
      return { ok: true };
    },
    [citizens, upsertDoc, notify]
  );

  const setCitizenPrivatePassword = useCallback(
    async (citizenId: string, newPassword: string, currentPassword?: string) => {
      const target = citizens.find((c) => c.id === citizenId);
      if (!target) {
        return { ok: false, error: 'Citizen record not found.' };
      }
      const cleanNew = newPassword.trim();
      if (cleanNew.length < 4 || cleanNew.length > 64) {
        return { ok: false, error: 'Password must be between 4 and 64 characters.' };
      }
      if (target.passwordHash && target.passwordSet) {
        const curOk = await verifySecret((currentPassword || '').trim(), target.passwordHash);
        if (!curOk) {
          return { ok: false, error: 'Current password is incorrect.' };
        }
      }
      const hashed = await hashSecret(cleanNew);
      await upsertDoc(
        'citizens',
        target.id,
        {
          passwordHash: hashed,
          passwordSet: true,
          setupClaimed: true,
        },
        false
      );
      notify('Private password saved. Only you know it — it cannot be viewed anywhere.', 'success');
      return { ok: true };
    },
    [citizens, upsertDoc, notify]
  );

  const signOutCitizen = useCallback(() => {
    setActiveCitizenId(null);
    setPostSignInPrompt(null);
    setMessages([]);
    setMessageGroups([]);
    if (user?.uid) {
      void deleteDoc(
        doc(db, 'registries', REGISTRY_ID, 'chatSessions', user.uid)
      ).catch(() => {
        // ignore if missing or offline
      });
    }
    try {
      localStorage.removeItem('civic_active_cz_id');
    } catch {
      // ignore
    }
    setActiveWorkspace((prev) => (prev === 'cz' || prev === 'bank' ? 'entry' : prev));
    setEntryTab((prev) =>
      lockedAppMode
        ? lockedAppMode === 'worker'
          ? 'gov'
          : 'citizen'
        : rawOperatorSession
        ? prev
        : 'citizen'
    );
  }, [rawOperatorSession, lockedAppMode, user]);

  const buildWorkerSession = useCallback(
    (worker: StaffRecord): OperatorSession => {
      const bld = staff.find((s) => s.kind === 'building' && s.id === worker.buildingId);
      const role = resolveRoleForWorker(worker, roles);
      const lockedCheckpoints =
        role.allowedCheckpointCodes.length > 0
          ? role.allowedCheckpointCodes
          : (isFieldCheckerRank(worker.rank) || isBankBranchRank(worker.rank)) &&
            worker.assignedCheckpointCode
          ? [worker.assignedCheckpointCode]
          : [];
      return {
        type: 'worker',
        staffId: worker.id,
        officialMark: worker.officialMark,
        username: worker.username || worker.name,
        displayName: worker.name,
        rank: worker.rank || 'Doc Office Worker',
        linkedCitizenDocId: worker.linkedCitizenDocId,
        roleId: role.id,
        roleName: role.name,
        allowedTools: role.allowedTools,
        allowedCheckpointCodes: lockedCheckpoints,
        allowedLaneCodes: role.allowedLaneCodes || [],
        canApproveGovWorker: role.canApproveGovWorker,
        canApproveOfficialGov: role.canApproveOfficialGov,
        canDeleteOrTransfer: role.canDeleteOrTransfer,
        buildingId: worker.buildingId,
        instantApproval: Boolean(role.instantApproval || bld?.instantApproval || worker.instantApproval),
        handlesIntercity: Boolean(role.canApproveOfficialGov || worker.rank === 'Official Gov'),
        assignedCheckpointCode: worker.assignedCheckpointCode || lockedCheckpoints[0],
      };
    },
    [staff, roles]
  );

  const signInOperator = useCallback(
    async (markOrUsername: string, pin: string) => {
      const q = normalizeStaffIdentifier(markOrUsername);
      const p = pin.trim();
      if (!q) {
        return {
          ok: false,
          error: 'Enter your Username or Official ID (e.g. WRK-MC-02-00028, MC-02-GOV-CK-028, or MC-01-ATS-02).',
        };
      }

      // Check Gov Workers (Field Checkers, Doc Office Workers, Official Gov)
      const worker = staff.find(
        (s) =>
          s.kind === 'worker' &&
          s.active &&
          (normalizeStaffIdentifier(s.officialMark) === q ||
            normalizeStaffIdentifier(s.username || '') === q ||
            normalizeStaffIdentifier(s.docId) === q)
      );
      if (worker) {
        if (worker.pinHash) {
          if (!p) {
            return { ok: false, error: 'Enter your private PIN to unlock this worker account.' };
          }
          const ok = await verifySecret(p, worker.pinHash);
          if (!ok) {
            return { ok: false, error: 'Incorrect Access PIN for this Government Worker.' };
          }
        } else if (worker.accessPin) {
          if (!p || worker.accessPin !== p) {
            return { ok: false, error: 'Incorrect Access PIN for this Government Worker.' };
          }
        }
        const sess = buildWorkerSession(worker);
        setRawOperatorSession(sess);
        try {
          localStorage.setItem('civic_operator_session', JSON.stringify(sess));
        } catch {
          // ignore
        }
        switchWorkspace('worker', 'gov');
        maybePromptAfterSignIn(
          {
            id: `worker_${worker.officialMark}`,
            kind: 'worker',
            targetId: worker.id,
            docId: worker.officialMark,
            displayName: worker.name,
            subtitle: `${worker.officialMark} · ${sess.roleName}`,
            googleQuickResign: false,
            googleEmail:
              user && !user.isAnonymous && user.emailVerified
                ? user.email || undefined
                : undefined,
          },
          'worker'
        );
        notify(`Government Tools unlocked — ${sess.officialMark} (${sess.roleName})`, 'success');
        return { ok: true };
      }

      // Check Agent Sellers inside Shops (same username or ID login flow)
      for (const shop of staff.filter((s) => s.kind === 'shop' && s.active)) {
        const seller = (shop.sellers || []).find(
          (sl) =>
            sl.active &&
            (normalizeStaffIdentifier(sl.officialMark) === q ||
              normalizeStaffIdentifier(sl.username) === q)
        );
        if (seller) {
          if (seller.pinHash) {
            if (!p) {
              return { ok: false, error: 'Enter your private PIN to unlock this Agent Seller account.' };
            }
            const ok = await verifySecret(p, seller.pinHash);
            if (!ok) {
              return { ok: false, error: 'Incorrect Access PIN for this Agent Seller.' };
            }
          } else if (seller.accessPin) {
            if (!p || seller.accessPin !== p) {
              return { ok: false, error: 'Incorrect Access PIN for this Agent Seller.' };
            }
          }
          const role = resolveRoleForAgent(seller.roleId, roles);
          const sess: OperatorSession = {
            type: 'agent',
            staffId: `${shop.id}::${seller.sellerNumber}`,
            officialMark: seller.officialMark,
            username: seller.username,
            displayName: `${seller.username} (${shop.name})`,
            rank: 'Agent Seller',
            linkedCitizenDocId: seller.linkedCitizenDocId,
            roleId: role.id,
            roleName: role.name,
            allowedTools: role.allowedTools,
            allowedCheckpointCodes: role.allowedCheckpointCodes || [],
            allowedLaneCodes: role.allowedLaneCodes || [],
            canApproveGovWorker: false,
            canApproveOfficialGov: false,
            canDeleteOrTransfer: false, // Agents can NEVER delete or change ownership
            shopId: shop.id,
            instantApproval: false,
            handlesIntercity: false,
          };
          setRawOperatorSession(sess);
          try {
            localStorage.setItem('civic_operator_session', JSON.stringify(sess));
          } catch {
            // ignore
          }
          switchWorkspace('worker', 'gov');
          maybePromptAfterSignIn(
            {
              id: `agent_${seller.officialMark}`,
              kind: 'agent',
              targetId: shop.id,
              docId: seller.officialMark,
              displayName: `${seller.username} (${shop.name})`,
              subtitle: `${seller.officialMark} · ${role.name}`,
              googleQuickResign: false,
              googleEmail:
                user && !user.isAnonymous && user.emailVerified
                  ? user.email || undefined
                  : undefined,
            },
            'worker'
          );
          notify(`Agent Seller Desk unlocked — ${sess.officialMark} (${sess.roleName})`, 'success');
          return { ok: true };
        }
      }

      return {
        ok: false,
        error: 'No active Field Checker, Doc Office Worker, or Agent Seller matched that Username or ID.',
      };
    },
    [staff, roles, buildWorkerSession, notify, maybePromptAfterSignIn, switchWorkspace, user]
  );

  const signInWorkerViaLinkedCitizen = useCallback(
    (workerId: string) => {
      const currentCz = citizens.find((c) => c.id === activeCitizenId);
      if (!currentCz) {
        return {
          ok: false,
          error: 'Sign in to your Citizen ID (CZ) first to use PINless linked worker auto-auth.',
        };
      }
      const worker = staff.find(
        (s) => s.kind === 'worker' && s.active && (s.id === workerId || s.docId === workerId)
      );
      if (!worker) {
        return { ok: false, error: 'Gov Worker account not found or is inactive.' };
      }
      const linkedId = (worker.linkedCitizenDocId || '').trim().toUpperCase();
      if (!linkedId || linkedId !== currentCz.docId.toUpperCase()) {
        return {
          ok: false,
          error: `This worker account is not linked to ${currentCz.docId}.`,
        };
      }
      const sess = buildWorkerSession(worker);
      setRawOperatorSession(sess);
      try {
        localStorage.setItem('civic_operator_session', JSON.stringify(sess));
      } catch {
        // ignore
      }
      switchWorkspace('worker', 'gov');
      notify(
        `Signed in PINlessly via CZ (${currentCz.docId}) as ${sess.officialMark} (${sess.roleName})`,
        'success'
      );
      return { ok: true };
    },
    [citizens, activeCitizenId, staff, buildWorkerSession, switchWorkspace, notify]
  );

  const completeWorkerPasskeySignIn = useCallback(
    async (worker: StaffRecord, passkeyId: string) => {
      if (worker.kind !== 'worker' || !worker.active) {
        return { ok: false, error: 'This Gov Worker account is inactive or unavailable.' };
      }
      const existingPasskeys = worker.passkeys || [];
      if (existingPasskeys.some((pk) => pk.id === passkeyId)) {
        const nowIso = new Date().toISOString();
        const updatedPasskeys = existingPasskeys.map((pk) =>
          pk.id === passkeyId ? { ...pk, lastUsedAt: nowIso } : pk
        );
        try {
          await upsertDoc('staff', worker.id, { passkeys: updatedPasskeys }, false);
        } catch {
          // Do not block sign-in if lastUsedAt timestamp update fails
        }
      }
      const sess = buildWorkerSession(worker);
      setRawOperatorSession(sess);
      try {
        localStorage.setItem('civic_operator_session', JSON.stringify(sess));
      } catch {
        // ignore
      }
      switchWorkspace('worker', 'gov');
      notify(`Signed in with Worker Passkey as ${sess.officialMark} (${sess.roleName})`, 'success');
      return { ok: true };
    },
    [upsertDoc, buildWorkerSession, switchWorkspace, notify]
  );

  const signInWorkerWithPasskey = useCallback(
    async (identifier?: string) => {
      const q = normalizeStaffIdentifier(identifier || '');
      const workerPool = staff.filter((s) => s.kind === 'worker' && s.active);
      let targetWorker: StaffRecord | undefined;
      if (q) {
        targetWorker = workerPool.find(
          (s) =>
            normalizeStaffIdentifier(s.officialMark) === q ||
            normalizeStaffIdentifier(s.username || '') === q ||
            normalizeStaffIdentifier(s.docId) === q
        );
        if (!targetWorker) {
          return {
            ok: false,
            error: 'No active Gov Worker matched that Username or Official ID.',
          };
        }
      }
      const authRes = await authenticateWorkerPasskey(workerPool, { targetWorker });
      if (!authRes.ok || !authRes.worker || !authRes.passkey) {
        return {
          ok: false,
          error: authRes.error || 'Gov Worker Passkey sign-in failed.',
          cancelled: authRes.cancelled,
        };
      }
      return await completeWorkerPasskeySignIn(authRes.worker, authRes.passkey.id);
    },
    [staff, completeWorkerPasskeySignIn]
  );

  const signInWorkerWithCitizenPasskey = useCallback(
    async (preferredWorkerQuery?: string) => {
      const authRes = await authenticateCitizenPasskey(citizens);
      if (!authRes.ok || !authRes.citizen || !authRes.passkey) {
        return {
          ok: false,
          error: authRes.error || 'CZ Passkey verification failed.',
          cancelled: authRes.cancelled,
        };
      }
      const verifiedCz = authRes.citizen;
      const czDocUpper = verifiedCz.docId.toUpperCase();
      const linked = staff.filter(
        (s) =>
          s.kind === 'worker' &&
          s.active &&
          (s.linkedCitizenDocId || '').trim().toUpperCase() === czDocUpper
      );

      // Update CZ passkey lastUsedAt best-effort
      const existingCzPks = verifiedCz.passkeys || [];
      if (existingCzPks.some((pk) => pk.id === authRes.passkey!.id)) {
        const nowIso = new Date().toISOString();
        try {
          await upsertDoc(
            'citizens',
            verifiedCz.id,
            {
              passkeys: existingCzPks.map((pk) =>
                pk.id === authRes.passkey!.id ? { ...pk, lastUsedAt: nowIso } : pk
              ),
              setupClaimed: true,
            },
            false
          );
        } catch {
          // ignore
        }
      }

      if (linked.length === 0) {
        return {
          ok: false,
          error: `Verified CZ ${verifiedCz.username} (${verifiedCz.docId}), but no active Gov Worker accounts are linked to this CZ yet.`,
        };
      }

      const q = normalizeStaffIdentifier(preferredWorkerQuery || '');
      let chosen: StaffRecord | undefined;
      if (q) {
        chosen = linked.find(
          (w) =>
            normalizeStaffIdentifier(w.officialMark) === q ||
            normalizeStaffIdentifier(w.username || '') === q ||
            normalizeStaffIdentifier(w.docId) === q
        );
      }
      if (!chosen && linked.length === 1) {
        chosen = linked[0];
      }

      if (!chosen) {
        // Also keep CZ signed in if none was active so the picker can use PINless sign-in seamlessly
        if (!activeCitizenId) {
          setActiveCitizenId(verifiedCz.id);
          try {
            localStorage.setItem('civic_active_cz_id', verifiedCz.id);
          } catch {
            // ignore
          }
        }
        return {
          ok: true,
          needsWorkerChoice: true,
          matchedWorkers: linked,
          citizen: verifiedCz,
        };
      }

      const sess = buildWorkerSession(chosen);
      setRawOperatorSession(sess);
      try {
        localStorage.setItem('civic_operator_session', JSON.stringify(sess));
      } catch {
        // ignore
      }
      switchWorkspace('worker', 'gov');
      notify(
        `Signed in via CZ Passkey (${verifiedCz.docId}) as ${sess.officialMark} (${sess.roleName})`,
        'success'
      );
      return { ok: true, citizen: verifiedCz, matchedWorkers: [chosen] };
    },
    [citizens, staff, upsertDoc, activeCitizenId, buildWorkerSession, switchWorkspace, notify]
  );

  const registerCurrentWorkerPasskey = useCallback(
    async (label?: string) => {
      if (!rawOperatorSession || rawOperatorSession.type !== 'worker') {
        return { ok: false, error: 'Sign in as a Gov Worker to add a Worker Passkey.' };
      }
      if (
        rawOperatorSession.staffId === 'admin_panel' ||
        rawOperatorSession.staffId === 'bootstrap_admin'
      ) {
        return { ok: false, error: 'Passkeys can only be added to individual Gov Worker profiles.' };
      }
      const worker = staff.find(
        (s) =>
          s.kind === 'worker' &&
          (s.id === rawOperatorSession.staffId ||
            s.officialMark.toLowerCase() === rawOperatorSession.officialMark.toLowerCase())
      );
      if (!worker) {
        return { ok: false, error: 'Gov Worker record not found.' };
      }
      const currentPasskeys = worker.passkeys || [];
      if (currentPasskeys.length >= 10) {
        return {
          ok: false,
          error: 'Maximum of 10 Passkeys per Gov Worker reached. Remove an older Passkey first.',
        };
      }
      const regRes = await registerWorkerPasskey(
        worker.docId,
        worker.name || worker.officialMark,
        label,
        currentPasskeys
      );
      if (!regRes.ok || !regRes.passkey) {
        return { ok: false, error: regRes.error || 'Could not register Gov Worker Passkey.' };
      }
      const nextPasskeys = [...currentPasskeys, regRes.passkey].slice(0, 10);
      await upsertDoc('staff', worker.id, { passkeys: nextPasskeys }, false);
      notify(
        `Gov Worker Passkey "${regRes.passkey.label}" added for ${worker.officialMark}.`,
        'success'
      );
      return { ok: true };
    },
    [rawOperatorSession, staff, upsertDoc, notify]
  );

  const removeCurrentWorkerPasskey = useCallback(
    async (passkeyId: string) => {
      if (!rawOperatorSession || rawOperatorSession.type !== 'worker') {
        return { ok: false, error: 'Sign in as a Gov Worker to manage Passkeys.' };
      }
      const worker = staff.find(
        (s) =>
          s.kind === 'worker' &&
          (s.id === rawOperatorSession.staffId ||
            s.officialMark.toLowerCase() === rawOperatorSession.officialMark.toLowerCase())
      );
      if (!worker) {
        return { ok: false, error: 'Gov Worker record not found.' };
      }
      const nextPasskeys = (worker.passkeys || []).filter((pk) => pk.id !== passkeyId);
      await upsertDoc('staff', worker.id, { passkeys: nextPasskeys }, false);
      notify('Passkey removed from your Gov Worker account.', 'info');
      return { ok: true };
    },
    [rawOperatorSession, staff, upsertDoc, notify]
  );

  const setupAdminLockPasscode = useCallback(
    async (newPasscode: string, currentPasscode?: string) => {
      if (!isRegistryOwner) {
        return { ok: false, error: 'Only the registry owner can configure or rotate the Admin Panel Lock.' };
      }
      const cleanNew = newPasscode.trim();
      if (cleanNew.length < 6 || cleanNew.length > 64) {
        return { ok: false, error: 'Admin Lock Passcode must be between 6 and 64 characters.' };
      }
      if (registry?.adminPasscodeHash) {
        const curOk = await verifySecret((currentPasscode || '').trim(), registry.adminPasscodeHash);
        if (!curOk) {
          return { ok: false, error: 'Current Admin Lock Passcode is incorrect.' };
        }
      }
      const hashed = await hashSecret(cleanNew);
      try {
        await updateDoc(doc(db, 'registries', REGISTRY_ID), {
          adminPasscodeHash: hashed,
          updatedAt: serverTimestamp(),
        });
        notify('Admin Panel Lock Passcode updated and encrypted.', 'success');
        return { ok: true };
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `registries/${REGISTRY_ID}`);
        return { ok: false, error: 'Failed to update Admin Lock Passcode.' };
      }
    },
    [isRegistryOwner, registry?.adminPasscodeHash, notify]
  );

  const unlockAdminPanel = useCallback(
    async (passcode: string) => {
      if (!registry?.adminPasscodeHash) {
        return {
          ok: false,
          error: 'Admin Panel Lock has not been configured by the registry owner yet.',
        };
      }
      const clean = passcode.trim();
      if (!clean) {
        return { ok: false, error: 'Enter the Admin Lock Passcode.' };
      }
      const valid = await verifySecret(clean, registry.adminPasscodeHash);
      if (!valid) {
        return { ok: false, error: 'Incorrect Admin Lock Passcode.' };
      }

      const adminRole = roles.find((r) => r.id === 'role_official_gov') || DEFAULT_ROLES[0];
      const allAdminTools = Array.from(
        new Set<ToolPermission>([
          ...adminRole.allowedTools,
          'overview',
          'doc_search',
          'vip_lane',
          'routes',
          'citizens',
          'plots',
          'transit',
          'passes',
          'approvals',
          'staff_roles',
          'shops',
          'bank',
          'taxes',
          'settings',
        ])
      );
      const sess: OperatorSession = {
        type: 'worker',
        staffId: 'admin_panel',
        officialMark: 'Admin',
        username: 'Admin',
        displayName: user?.displayName ? `${user.displayName} (Admin)` : 'Admin',
        rank: 'Official Gov',
        roleId: adminRole.id,
        roleName: 'Admin',
        allowedTools: allAdminTools,
        allowedCheckpointCodes: [],
        allowedLaneCodes: [],
        canApproveGovWorker: true,
        canApproveOfficialGov: true,
        canDeleteOrTransfer: true,
        instantApproval: true,
        handlesIntercity: true,
      };
      setRawOperatorSession(sess);
      try {
        localStorage.setItem('civic_operator_session', JSON.stringify(sess));
      } catch {
        // ignore
      }
      switchWorkspace('worker', 'gov');
      if (getCurrentAppMode() === 'hub') {
        maybePromptAfterSignIn(
          {
            id: 'worker_Admin',
            kind: 'worker',
            targetId: 'admin_panel',
            docId: 'Admin',
            displayName: sess.displayName,
            subtitle: 'Admin · Admin Panel',
            googleQuickResign: false,
          },
          'worker',
          true
        );
      }
      notify('Admin Panel unlocked — all actions stamped as Admin', 'success');
      return { ok: true };
    },
    [registry?.adminPasscodeHash, roles, user, notify, maybePromptAfterSignIn, switchWorkspace]
  );

  const signInWithQuickResign = useCallback(
    async (account: SavedQuickAccount): Promise<{ ok: boolean; error?: string }> => {
      if (account.googleQuickResign) {
        const current = auth.currentUser;
        const emailMatches =
          !account.googleEmail ||
          (current?.email || '').toLowerCase() === account.googleEmail.toLowerCase();
        if (!current || current.isAnonymous || !current.emailVerified || !emailMatches) {
          const gUser = await signInWithGoogle();
          if (!gUser) {
            return {
              ok: false,
              error: 'Google Quick Re-Sign verification was cancelled.',
            };
          }
          if (
            account.googleEmail &&
            (gUser.email || '').toLowerCase() !== account.googleEmail.toLowerCase()
          ) {
            return {
              ok: false,
              error: `Expected Google account ${account.googleEmail}, signed in as ${gUser.email || 'another account'}.`,
            };
          }
        }
      }

      if (account.kind === 'citizen') {
        const match = citizens.find(
          (c) => c.id === account.targetId || c.docId.toLowerCase() === account.docId.toLowerCase()
        );
        if (!match) {
          return { ok: false, error: 'Saved Citizen record was not found in registry.' };
        }
        if (match.approvalStatus === 'Declined') {
          return { ok: false, error: 'This Citizen ID application was declined by the government.' };
        }
        setActiveCitizenId(match.id);
        try {
          localStorage.setItem('civic_active_cz_id', match.id);
        } catch {
          // ignore
        }
        const modeNow = getCurrentAppMode();
        if (modeNow === 'bank') {
          switchWorkspace('bank', 'citizen');
        } else {
          switchWorkspace('cz', 'citizen');
        }
        if (modeNow === 'hub') {
          setPostSignInPrompt({
            account,
            askSave: false,
            askAppChooser: true,
            defaultApp: 'cz',
          });
        }
        notify(`Quick Re-Signed as ${match.username} (${match.docId})`, 'success');
        return { ok: true };
      }

      if (account.kind === 'worker') {
        if (
          account.targetId === 'admin_panel' ||
          account.targetId === 'bootstrap_admin' ||
          account.docId === 'Admin'
        ) {
          if (!isRegistryOwner) {
            return { ok: false, error: 'Use Admin Panel Unlock to re-verify your passcode.' };
          }
          const adminRole = roles.find((r) => r.id === 'role_official_gov') || DEFAULT_ROLES[0];
          const adminSess: OperatorSession = {
            type: 'worker',
            staffId: 'admin_panel',
            officialMark: 'Admin',
            username: 'Admin',
            displayName: user?.displayName ? `${user.displayName} (Admin)` : 'Admin',
            rank: 'Official Gov',
            roleId: adminRole.id,
            roleName: 'Admin',
            allowedTools: Array.from(
              new Set<ToolPermission>([
                ...adminRole.allowedTools,
                'overview',
                'doc_search',
                'vip_lane',
                'routes',
                'citizens',
                'plots',
                'transit',
                'passes',
                'approvals',
                'staff_roles',
                'shops',
                'bank',
                'taxes',
                'settings',
              ])
            ),
            allowedCheckpointCodes: [],
            allowedLaneCodes: [],
            canApproveGovWorker: true,
            canApproveOfficialGov: true,
            canDeleteOrTransfer: true,
            instantApproval: true,
            handlesIntercity: true,
          };
          setRawOperatorSession(adminSess);
          try {
            localStorage.setItem('civic_operator_session', JSON.stringify(adminSess));
          } catch {
            // ignore
          }
          switchWorkspace('worker', 'gov');
          if (getCurrentAppMode() === 'hub') {
            setPostSignInPrompt({
              account,
              askSave: false,
              askAppChooser: true,
              defaultApp: 'worker',
            });
          }
          notify('Quick Re-Signed as Admin', 'success');
          return { ok: true };
        }
        const worker = staff.find(
          (s) =>
            s.kind === 'worker' &&
            s.active &&
            (s.id === account.targetId ||
              normalizeStaffIdentifier(s.officialMark) === normalizeStaffIdentifier(account.docId))
        );
        if (!worker) {
          return { ok: false, error: 'Saved Worker account is inactive or no longer exists.' };
        }
        const sess = buildWorkerSession(worker);
        setRawOperatorSession(sess);
        try {
          localStorage.setItem('civic_operator_session', JSON.stringify(sess));
        } catch {
          // ignore
        }
        switchWorkspace('worker', 'gov');
        if (getCurrentAppMode() === 'hub') {
          setPostSignInPrompt({
            account,
            askSave: false,
            askAppChooser: true,
            defaultApp: 'worker',
          });
        }
        notify(`Quick Re-Signed as ${sess.displayName} (${sess.officialMark})`, 'success');
        return { ok: true };
      }

      // Agent Seller Quick Re-Sign
      for (const shop of staff.filter((s) => s.kind === 'shop' && s.active)) {
        const seller = (shop.sellers || []).find(
          (sl) =>
            sl.active &&
            normalizeStaffIdentifier(sl.officialMark) === normalizeStaffIdentifier(account.docId)
        );
        if (seller) {
          const role = resolveRoleForAgent(seller.roleId, roles);
          const sess: OperatorSession = {
            type: 'agent',
            staffId: `${shop.id}::${seller.sellerNumber}`,
            officialMark: seller.officialMark,
            username: seller.username,
            displayName: `${seller.username} (${shop.name})`,
            rank: 'Agent Seller',
            linkedCitizenDocId: seller.linkedCitizenDocId,
            roleId: role.id,
            roleName: role.name,
            allowedTools: role.allowedTools,
            allowedCheckpointCodes: role.allowedCheckpointCodes || [],
            allowedLaneCodes: role.allowedLaneCodes || [],
            canApproveGovWorker: false,
            canApproveOfficialGov: false,
            canDeleteOrTransfer: false,
            shopId: shop.id,
            instantApproval: false,
            handlesIntercity: false,
          };
          setRawOperatorSession(sess);
          try {
            localStorage.setItem('civic_operator_session', JSON.stringify(sess));
          } catch {
            // ignore
          }
          switchWorkspace('worker', 'gov');
          if (getCurrentAppMode() === 'hub') {
            setPostSignInPrompt({
              account,
              askSave: false,
              askAppChooser: true,
              defaultApp: 'worker',
            });
          }
          notify(`Quick Re-Signed Agent Desk — ${sess.officialMark}`, 'success');
          return { ok: true };
        }
      }

      return { ok: false, error: 'Saved Agent Seller profile is inactive or removed.' };
    },
    [citizens, staff, roles, buildWorkerSession, signInWithGoogle, isRegistryOwner, user, notify, switchWorkspace]
  );

  const changeOwnOperatorPin = useCallback(
    async (currentPin: string, newPin: string) => {
      if (!rawOperatorSession) {
        return { ok: false, error: 'No active staff or agent session.' };
      }
      const cleanNew = newPin.trim();
      if (cleanNew.length < 4 || cleanNew.length > 32) {
        return { ok: false, error: 'PIN must be between 4 and 32 characters.' };
      }
      const hashed = await hashSecret(cleanNew);

      if (rawOperatorSession.type === 'worker') {
        const worker = staff.find(
          (s) =>
            s.kind === 'worker' &&
            (s.id === rawOperatorSession.staffId ||
              s.officialMark.toLowerCase() === rawOperatorSession.officialMark.toLowerCase())
        );
        if (!worker) {
          return { ok: false, error: 'Worker profile not found in registry.' };
        }
        if (worker.pinHash) {
          const curOk = await verifySecret(currentPin.trim(), worker.pinHash);
          if (!curOk) return { ok: false, error: 'Current PIN is incorrect.' };
        } else if (worker.accessPin) {
          if (currentPin.trim() !== worker.accessPin) {
            return { ok: false, error: 'Current PIN is incorrect.' };
          }
        }
        await upsertDoc(
          'staff',
          worker.id,
          { pinHash: hashed, accessPin: '' },
          false
        );
        notify('Your personal Access PIN has been updated and encrypted.', 'success');
        return { ok: true };
      }

      // Agent Seller PIN update
      const shop = staff.find(
        (s) => s.kind === 'shop' && s.id === rawOperatorSession.shopId
      );
      if (!shop) {
        return { ok: false, error: 'Agent shop record not found.' };
      }
      const seller = (shop.sellers || []).find(
        (sl) => sl.officialMark.toLowerCase() === rawOperatorSession.officialMark.toLowerCase()
      );
      if (!seller) {
        return { ok: false, error: 'Agent seller profile not found.' };
      }
      if (seller.pinHash) {
        const curOk = await verifySecret(currentPin.trim(), seller.pinHash);
        if (!curOk) return { ok: false, error: 'Current PIN is incorrect.' };
      } else if (seller.accessPin) {
        if (currentPin.trim() !== seller.accessPin) {
          return { ok: false, error: 'Current PIN is incorrect.' };
        }
      }
      const nextSellers = (shop.sellers || []).map((sl) =>
        sl.officialMark.toLowerCase() === seller.officialMark.toLowerCase()
          ? { ...sl, pinHash: hashed, accessPin: '' }
          : sl
      );
      await upsertDoc('staff', shop.id, { sellers: nextSellers }, false);
      notify('Your Agent Seller PIN has been updated and encrypted.', 'success');
      return { ok: true };
    },
    [rawOperatorSession, staff, upsertDoc, notify]
  );

  const signOutOperator = useCallback(() => {
    setRawOperatorSession(null);
    setPostSignInPrompt(null);
    try {
      localStorage.removeItem('civic_operator_session');
    } catch {
      // ignore
    }
    setActiveWorkspace((prev) => (prev === 'worker' ? 'entry' : prev));
    setEntryTab(lockedAppMode ? (lockedAppMode === 'worker' ? 'gov' : 'citizen') : 'gov');
  }, [lockedAppMode]);

  // Hydrate operator session live against Firestore staff + roles so role changes apply immediately
  const operatorSession = useMemo<OperatorSession | null>(() => {
    if (!rawOperatorSession) return null;
    if (rawOperatorSession.type === 'worker') {
      if (
        rawOperatorSession.staffId === 'admin_panel' ||
        rawOperatorSession.staffId === 'bootstrap_admin' ||
        rawOperatorSession.officialMark === 'Admin'
      ) {
        const adminRole = roles.find((r) => r.id === 'role_official_gov') || DEFAULT_ROLES[0];
        return {
          ...rawOperatorSession,
          staffId: 'admin_panel',
          officialMark: 'Admin',
          username: 'Admin',
          displayName: user?.displayName ? `${user.displayName} (Admin)` : 'Admin',
          rank: 'Official Gov',
          roleId: adminRole.id,
          roleName: 'Admin',
          allowedTools: Array.from(
            new Set<ToolPermission>([
              ...adminRole.allowedTools,
              'overview',
              'doc_search',
              'vip_lane',
              'routes',
              'citizens',
              'plots',
              'transit',
              'passes',
              'approvals',
              'staff_roles',
              'shops',
              'bank',
              'taxes',
              'settings',
            ])
          ),
          allowedCheckpointCodes: [],
          allowedLaneCodes: [],
          canApproveGovWorker: true,
          canApproveOfficialGov: true,
          canDeleteOrTransfer: true,
          instantApproval: true,
          handlesIntercity: true,
        };
      }
      const worker = staff.find(
        (s) =>
          s.kind === 'worker' &&
          (s.id === rawOperatorSession.staffId ||
            s.officialMark.toLowerCase() === rawOperatorSession.officialMark.toLowerCase())
      );
      if (worker) {
        return buildWorkerSession(worker);
      }
      // Fallback for pre-load session
      const adminRole = roles.find((r) => r.id === 'role_official_gov') || DEFAULT_ROLES[0];
      return {
        ...rawOperatorSession,
        roleId: rawOperatorSession.roleId || adminRole.id,
        roleName: rawOperatorSession.roleName || adminRole.name,
        allowedTools: rawOperatorSession.allowedTools?.length
          ? rawOperatorSession.allowedTools
          : adminRole.allowedTools,
        allowedCheckpointCodes: rawOperatorSession.allowedCheckpointCodes || [],
        allowedLaneCodes: rawOperatorSession.allowedLaneCodes || [],
        canApproveGovWorker: rawOperatorSession.canApproveGovWorker ?? true,
        canApproveOfficialGov: rawOperatorSession.canApproveOfficialGov ?? true,
        canDeleteOrTransfer: rawOperatorSession.canDeleteOrTransfer ?? true,
      };
    }

    // Agent seller live hydration
    for (const shop of staff.filter((s) => s.kind === 'shop')) {
      const seller = (shop.sellers || []).find(
        (sl) => sl.officialMark.toLowerCase() === rawOperatorSession.officialMark.toLowerCase()
      );
      if (seller) {
        const role = resolveRoleForAgent(seller.roleId, roles);
        return {
          ...rawOperatorSession,
          linkedCitizenDocId: seller.linkedCitizenDocId,
          roleId: role.id,
          roleName: role.name,
          allowedTools: role.allowedTools,
          allowedCheckpointCodes: role.allowedCheckpointCodes || [],
          allowedLaneCodes: role.allowedLaneCodes || [],
          canApproveGovWorker: false,
          canApproveOfficialGov: false,
          canDeleteOrTransfer: false,
        };
      }
    }
    const fallbackAgentRole = resolveRoleForAgent(rawOperatorSession.roleId, roles);
    return {
      ...rawOperatorSession,
      roleId: rawOperatorSession.roleId || fallbackAgentRole.id,
      roleName: rawOperatorSession.roleName || fallbackAgentRole.name,
      allowedTools: rawOperatorSession.allowedTools?.length
        ? rawOperatorSession.allowedTools
        : fallbackAgentRole.allowedTools,
      allowedCheckpointCodes: rawOperatorSession.allowedCheckpointCodes || [],
      allowedLaneCodes: rawOperatorSession.allowedLaneCodes || [],
      canApproveGovWorker: false,
      canApproveOfficialGov: false,
      canDeleteOrTransfer: false,
    };
  }, [rawOperatorSession, staff, roles, buildWorkerSession]);

  const hasTool = useCallback(
    (tool: ToolPermission): boolean => {
      if (!operatorSession) return false;
      return operatorSession.allowedTools.includes(tool);
    },
    [operatorSession]
  );

  const checkAgentCzAccess = useCallback(
    (citizen: Citizen | null, enteredAccessCode = ''): AgentCzAccessResult => {
      if (!operatorSession || operatorSession.type !== 'agent') {
        return { allowed: true, needsCode: false, permanent: true };
      }
      if (!citizen) {
        return { allowed: false, needsCode: false, reason: 'Enter a valid Citizen CZ ID first.' };
      }
      const markLower = operatorSession.officialMark.toLowerCase();
      if (citizen.madeByMark.toLowerCase() === markLower) {
        return { allowed: true, needsCode: false, permanent: true };
      }
      const hasPermanentGrant = (citizen.authorizedAgentGrants || []).some(
        (g) => g.officialMark.toLowerCase() === markLower
      );
      if (hasPermanentGrant) {
        return { allowed: true, needsCode: false, permanent: true };
      }
      if (!citizen.agentAccessCode) {
        return {
          allowed: false,
          needsCode: true,
          reason:
            'This citizen does not have a Fixed Agent Access Code yet. A Government Doc Office can issue one.',
        };
      }
      const match =
        enteredAccessCode.trim().toUpperCase() ===
        citizen.agentAccessCode.trim().toUpperCase();
      return match
        ? { allowed: true, needsCode: true, permanent: false }
        : {
            allowed: false,
            needsCode: true,
            permanent: false,
            reason:
              'Fixed Agent Access Code required for CZs created by someone else.',
          };
    },
    [operatorSession]
  );

  const sendAgentAppCode = useCallback(
    async (
      citizen: Citizen
    ): Promise<{ ok: boolean; error?: string; docId?: string }> => {
      if (!operatorSession || operatorSession.type !== 'agent') {
        return { ok: false, error: 'Sign in as an Agent Seller to send an App Code.' };
      }
      const markLower = operatorSession.officialMark.toLowerCase();
      const shop = staff.find(
        (s) => s.kind === 'shop' && s.id === operatorSession.shopId
      );
      const shopLabel = shop ? `${shop.name} (${shop.officialMark})` : operatorSession.officialMark;

      // Expire any stale pending AgentAccess code requests from this same agent for this citizen
      const priorPending = finance.filter(
        (f) =>
          f.kind === 'bank_request' &&
          f.requestType === 'AgentAccess' &&
          f.citizenDocId === citizen.docId &&
          f.status === 'Pending' &&
          (f.madeByMark || '').toLowerCase() === markLower
      );
      for (const old of priorPending) {
        await upsertDoc(
          'finance',
          old.id,
          { status: 'Expired', reason: 'Superseded by newer Agent App Code request' },
          false
        );
      }

      const code = generateVerificationCode();
      const reqDocId = generateDocId('AAC', 'APP');
      const nowStamp = Date.now();

      await upsertDoc(
        'finance',
        `fin_aac_${nowStamp}`,
        {
          kind: 'bank_request',
          requestType: 'AgentAccess',
          docId: reqDocId,
          citizenDocId: citizen.docId.slice(0, 40),
          verificationCode: code,
          reason: `Permanent CZ access requested by ${operatorSession.displayName} · ${shopLabel}`.slice(
            0,
            240
          ),
          status: 'Pending',
          madeByMark: operatorSession.officialMark.slice(0, 80),
        },
        true
      );

      await upsertDoc(
        'finance',
        `fin_alr_${nowStamp}_aac`,
        {
          kind: 'bank_alert',
          docId: generateDocId('ALR', 'AGT'),
          citizenDocId: citizen.docId.slice(0, 40),
          alertType: 'AgentAccess',
          severity: 'warning',
          title: `Agent Access Code · ${operatorSession.officialMark}`.slice(0, 120),
          message: `Use code ${code} to authorize permanent agent access for ${operatorSession.displayName} (${operatorSession.officialMark}) on ${citizen.docId}.`.slice(
            0,
            320
          ),
          read: false,
          status: 'Active',
          madeByMark: operatorSession.officialMark.slice(0, 80),
        },
        true
      );

      notify(
        `App Code (${reqDocId}) sent to ${citizen.username}'s Bank App & Citizen Portal. Enter both their Fixed Agent Code and the 6-digit App Code to unlock permanent access.`,
        'success'
      );
      return { ok: true, docId: reqDocId };
    },
    [operatorSession, staff, finance, upsertDoc, notify]
  );

  const unlockPermanentAgentAccess = useCallback(
    async (
      citizen: Citizen,
      agentAccessCode: string,
      appVerificationCode: string
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!operatorSession || operatorSession.type !== 'agent') {
        return { ok: false, error: 'Only Agent Sellers can claim permanent CZ access.' };
      }
      if (!citizen.agentAccessCode) {
        return {
          ok: false,
          error: 'This citizen does not have a Fixed Agent Access Code issued yet.',
        };
      }
      const cleanAgentCode = agentAccessCode.trim().toUpperCase();
      if (!cleanAgentCode || cleanAgentCode !== citizen.agentAccessCode.trim().toUpperCase()) {
        return {
          ok: false,
          error: 'Fixed Agent Access Code is incorrect.',
        };
      }

      const cleanAppCode = appVerificationCode.replace(/\D/g, '').trim();
      if (cleanAppCode.length !== 6) {
        return {
          ok: false,
          error: 'Enter the 6-digit App Verification Code sent to the citizen.',
        };
      }

      const markLower = operatorSession.officialMark.toLowerCase();
      const matchingReq = finance.find(
        (f) =>
          f.kind === 'bank_request' &&
          f.requestType === 'AgentAccess' &&
          f.citizenDocId === citizen.docId &&
          f.status === 'Pending' &&
          (f.madeByMark || '').toLowerCase() === markLower &&
          (f.verificationCode || '').trim() === cleanAppCode
      );
      if (!matchingReq) {
        return {
          ok: false,
          error: 'Invalid or expired 6-digit App Verification Code for this citizen.',
        };
      }

      const shop = staff.find(
        (s) => s.kind === 'shop' && s.id === operatorSession.shopId
      );
      const nextGrant: PermanentAgentGrant = {
        officialMark: operatorSession.officialMark,
        agentUsername: operatorSession.username,
        shopName: shop?.name,
        grantedAt: new Date().toISOString().slice(0, 16).replace('T', ' '),
      };
      const existingGrants = (citizen.authorizedAgentGrants || []).filter(
        (g) => g.officialMark.toLowerCase() !== markLower
      );
      const nextGrants = [nextGrant, ...existingGrants].slice(0, 40);

      await upsertDoc(
        'citizens',
        citizen.id,
        { authorizedAgentGrants: nextGrants },
        false
      );

      await upsertDoc(
        'finance',
        matchingReq.id,
        {
          status: 'Approved',
          approvedByMark: `CITIZEN-${citizen.docId}`,
          approvalStatus: 'Approved',
        },
        false
      );

      await upsertDoc(
        'finance',
        `fin_alr_${Date.now()}_aac_ok`,
        {
          kind: 'bank_alert',
          docId: generateDocId('ALR', 'AGT'),
          citizenDocId: citizen.docId.slice(0, 40),
          alertType: 'AgentAccess',
          severity: 'info',
          title: `Permanent Agent Access Activated (${operatorSession.officialMark})`.slice(0, 120),
          message: `${operatorSession.displayName} (${operatorSession.officialMark}) verified your App Code + Agent Code and now has permanent access to create and manage tickets/plots under ${citizen.docId}. You can revoke this anytime in Citizen Portal.`.slice(
            0,
            320
          ),
          read: false,
          status: 'Active',
          madeByMark: operatorSession.officialMark.slice(0, 80),
        },
        true
      );

      notify(
        `Permanent access granted for ${citizen.username} (${citizen.docId})! You no longer need to re-enter codes for this citizen.`,
        'success'
      );
      return { ok: true };
    },
    [operatorSession, finance, staff, upsertDoc, notify]
  );

  const revokePermanentAgentAccess = useCallback(
    async (
      citizen: Citizen,
      officialMark: string
    ): Promise<{ ok: boolean; error?: string }> => {
      const targetLower = officialMark.trim().toLowerCase();
      const nextGrants = (citizen.authorizedAgentGrants || []).filter(
        (g) => g.officialMark.toLowerCase() !== targetLower
      );
      await upsertDoc(
        'citizens',
        citizen.id,
        { authorizedAgentGrants: nextGrants },
        false
      );
      notify(`Revoked permanent agent access for ${officialMark}.`, 'info');
      return { ok: true };
    },
    [upsertDoc, notify]
  );

  const approveRequest = useCallback(
    async (req: ApprovalRequest, approverMark: string, note = 'Approved via Government Queue') => {
      try {
        const emrPerIon = registry?.emrPerIon ?? 1;
        const isOnlineOrder = Boolean(
          req.isAgentSubmission &&
            req.paymentMethod === 'Online' &&
            req.amountIon > 0 &&
            !req.paidOnSubmit
        );
        const neededEmr = isOnlineOrder ? ionToEmr(req.amountIon, emrPerIon) : 0;

        let payerBank: FinanceRecord | undefined;
        let payerCard: FinanceRecord | undefined;
        if (isOnlineOrder) {
          if (req.payerCardId) {
            payerCard = finance.find(
              (f) => f.kind === 'card' && f.id === req.payerCardId && f.status === 'Active'
            );
            if (!payerCard) {
              notify(`Cannot approve ${req.targetDocId}: selected payment card is unavailable or inactive.`, 'error');
              return;
            }
            if (payerCard.cardType === 'Credit') {
              const availCredit = Math.max(
                0,
                (payerCard.creditLimitEmr ?? 5000) - (payerCard.creditUsedEmr ?? 0)
              );
              if (availCredit < neededEmr) {
                notify(
                  `Cannot approve ${req.targetDocId}: card needs ${neededEmr} EMR available credit (${availCredit} EMR left).`,
                  'error'
                );
                return;
              }
              payerBank = finance.find(
                (f) => f.kind === 'bank' && f.id === payerCard!.bankAccountId
              );
            } else {
              payerBank = finance.find(
                (f) =>
                  f.kind === 'bank' &&
                  (f.id === payerCard!.bankAccountId || f.docId === payerCard!.bankDocId) &&
                  (f.status || 'Active') === 'Active'
              );
              if (!payerBank || (payerBank.emeraldBalance ?? 0) < neededEmr) {
                notify(
                  `Cannot approve ${req.targetDocId}: Debit card bank account needs at least ${neededEmr} EMR.`,
                  'error'
                );
                return;
              }
            }
          } else {
            const payerCz = req.payerCitizenDocId || req.citizenDocId;
            const citizenBanks = finance.filter(
              (f) =>
                f.kind === 'bank' &&
                f.citizenDocId === payerCz &&
                (f.status || 'Active') === 'Active'
            );
            payerBank =
              (req.payerBankAccountId
                ? finance.find(
                    (f) =>
                      f.kind === 'bank' &&
                      f.id === req.payerBankAccountId &&
                      (f.status || 'Active') === 'Active'
                  )
                : undefined) ||
              citizenBanks.find((b) => (b.emeraldBalance ?? 0) >= neededEmr) ||
              citizenBanks[0];

            if (!payerBank || (payerBank.emeraldBalance ?? 0) < neededEmr) {
              notify(
                `Cannot approve ${req.targetDocId}: payer online bank account needs at least ${neededEmr} EMR.`,
                'error'
              );
              return;
            }
          }
        }

        const batch = writeBatch(db);
        const aprRef = doc(db, 'registries', REGISTRY_ID, 'approvals', req.id);
        batch.update(aprRef, {
          status: 'Approved',
          approvedByMark: approverMark,
          reviewNote: note,
          ...(isOnlineOrder || req.paidOnSubmit ? { paidViaOnline: true } : {}),
          updatedAt: serverTimestamp(),
        });

        const targetRef = doc(
          db,
          'registries',
          REGISTRY_ID,
          req.targetCollection,
          req.targetDocKey
        );
        const targetPatch: Record<string, unknown> = {
          approvedByMark: approverMark,
          approvalStatus: 'Approved',
          updatedAt: serverTimestamp(),
        };
        if (req.targetCollection === 'passes' || req.targetCollection === 'finance') {
          targetPatch.status = 'Active';
        }
        batch.update(targetRef, targetPatch);

        if (isOnlineOrder) {
          const nowIso = new Date().toISOString();
          const sponsorNote =
            req.payerCitizenDocId && req.payerCitizenDocId !== req.citizenDocId
              ? ` on behalf of ${req.citizenDocId}`
              : '';

          if (payerCard && payerCard.cardType === 'Credit') {
            batch.update(doc(db, 'registries', REGISTRY_ID, 'finance', payerCard.id), {
              creditUsedEmr: Number(((payerCard.creditUsedEmr ?? 0) + neededEmr).toFixed(2)),
              updatedAt: serverTimestamp(),
            });
            if (payerBank) {
              const txEntry = {
                id: `tx_agt_${Date.now()}`,
                txId: `CC-${Date.now().toString().slice(-6)}`,
                timestamp: nowIso.slice(0, 16).replace('T', ' '),
                type: req.docType === 'PL' ? ('TaxPayment' as const) : ('PassPurchase' as const),
                amountEmr: -neededEmr,
                amountIon: -req.amountIon,
                counterparty: `Government Treasury${sponsorNote}`,
                cardId: payerCard.id,
                cardLast4: payerCard.cardLast4,
                cardNetwork: payerCard.cardNetwork,
                tellerMark: req.madeByMark,
                paymentMethod: 'CreditSpend' as const,
                note: `Paid ${req.targetDocId}${sponsorNote} (${neededEmr} EMR) via ${payerCard.cardNetwork} Credit •••• ${payerCard.cardLast4}`,
              };
              batch.update(doc(db, 'registries', REGISTRY_ID, 'finance', payerBank.id), {
                transactions: [txEntry, ...(payerBank.transactions || [])].slice(0, 80),
                updatedAt: serverTimestamp(),
              });
            }
          } else if (payerBank) {
            const txEntry = {
              id: `tx_agt_${Date.now()}`,
              txId: `AGT-${Date.now().toString().slice(-6)}`,
              timestamp: nowIso.slice(0, 16).replace('T', ' '),
              type: req.docType === 'PL' ? ('TaxPayment' as const) : ('PassPurchase' as const),
              amountEmr: -neededEmr,
              amountIon: -req.amountIon,
              counterparty: `Government Treasury (Online Order${sponsorNote})`,
              ...(payerCard
                ? {
                    cardId: payerCard.id,
                    cardLast4: payerCard.cardLast4,
                    cardNetwork: payerCard.cardNetwork,
                  }
                : {}),
              tellerMark: req.madeByMark,
              paymentMethod: payerCard ? ('CardPOS' as const) : ('UPI' as const),
              note: `Paid ${req.targetDocId}${sponsorNote} online (${neededEmr} EMR) via ${req.madeByMark} directly to Government`,
            };
            batch.update(doc(db, 'registries', REGISTRY_ID, 'finance', payerBank.id), {
              emeraldBalance: Number(((payerBank.emeraldBalance ?? 0) - neededEmr).toFixed(2)),
              lastMovementAt: nowIso,
              transactions: [txEntry, ...(payerBank.transactions || [])].slice(0, 80),
              updatedAt: serverTimestamp(),
            });
          }
        }

        // Credit 5% seller commission & track cash collected vs online direct-to-gov sales
        if (req.isAgentSubmission && req.shopId && req.amountIon > 0) {
          const shop = staff.find((s) => s.id === req.shopId);
          if (shop) {
            const rate = shop.commissionRate ?? 0.05;
            const commissionIon = Math.max(1, Math.round(req.amountIon * rate));
            const shopRef = doc(db, 'registries', REGISTRY_ID, 'staff', shop.id);
            const shopPatch: Record<string, unknown> = {
              commissionEarnedIon: (shop.commissionEarnedIon ?? 0) + commissionIon,
              updatedAt: serverTimestamp(),
            };
            if (req.paymentMethod === 'Online' || req.paidOnSubmit) {
              shopPatch.onlineSalesIon = (shop.onlineSalesIon ?? 0) + req.amountIon;
            } else {
              shopPatch.cashCollectedIon = (shop.cashCollectedIon ?? 0) + req.amountIon;
            }
            batch.update(shopRef, shopPatch);
          }
        }

        await batch.commit();
        notify(`Approved ${req.targetDocId} — stamped ${approverMark}`, 'success');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `registries/${REGISTRY_ID}/approvals/${req.id}`);
      }
    },
    [staff, finance, registry?.emrPerIon, notify]
  );

  const declineRequest = useCallback(
    async (req: ApprovalRequest, approverMark: string, note: string) => {
      try {
        const emrPerIon = registry?.emrPerIon ?? 1;
        const batch = writeBatch(db);
        batch.update(doc(db, 'registries', REGISTRY_ID, 'approvals', req.id), {
          status: 'Declined',
          approvedByMark: approverMark,
          reviewNote: note || 'Declined by Government Officer',
          updatedAt: serverTimestamp(),
        });

        const targetPatch: Record<string, unknown> = {
          approvedByMark: approverMark,
          approvalStatus: 'Declined',
          updatedAt: serverTimestamp(),
        };
        if (req.targetCollection === 'passes') {
          targetPatch.status = 'Declined';
          targetPatch.declineReason = note || 'Declined during government review';
        }
        batch.update(
          doc(db, 'registries', REGISTRY_ID, req.targetCollection, req.targetDocKey),
          targetPatch
        );

        // Refund base order amount if already paid upfront on submit
        if (req.paidOnSubmit && req.amountIon > 0 && req.paymentChoice !== 'Cash') {
          const refundEmr = ionToEmr(req.amountIon, emrPerIon);
          const nowIso = new Date().toISOString();
          const refundCard = req.payerCardId
            ? finance.find((f) => f.kind === 'card' && f.id === req.payerCardId)
            : undefined;
          const refundBank =
            (req.payerBankAccountId
              ? finance.find((f) => f.kind === 'bank' && f.id === req.payerBankAccountId)
              : undefined) ||
            (refundCard
              ? finance.find(
                  (f) =>
                    f.kind === 'bank' &&
                    (f.id === refundCard.bankAccountId || f.docId === refundCard.bankDocId)
                )
              : undefined);

          if (refundCard && refundCard.cardType === 'Credit') {
            batch.update(doc(db, 'registries', REGISTRY_ID, 'finance', refundCard.id), {
              creditUsedEmr: Number(
                Math.max(0, (refundCard.creditUsedEmr ?? 0) - refundEmr).toFixed(2)
              ),
              updatedAt: serverTimestamp(),
            });
            if (refundBank) {
              const rfTx = {
                id: `tx_rf_${Date.now()}`,
                txId: `RF-${Date.now().toString().slice(-6)}`,
                timestamp: nowIso.slice(0, 16).replace('T', ' '),
                type: 'Refund' as const,
                amountEmr: refundEmr,
                counterparty: `Government Treasury (${req.targetDocId})`,
                cardId: refundCard.id,
                cardLast4: refundCard.cardLast4,
                cardNetwork: refundCard.cardNetwork,
                tellerMark: approverMark,
                note: `Refund for declined submission ${req.targetDocId} (credited back to ${refundCard.cardNetwork} Credit •••• ${refundCard.cardLast4})`,
              };
              batch.update(doc(db, 'registries', REGISTRY_ID, 'finance', refundBank.id), {
                transactions: [rfTx, ...(refundBank.transactions || [])].slice(0, 80),
                updatedAt: serverTimestamp(),
              });
            }
          } else if (refundBank) {
            const isMatRefund = req.paymentChoice === 'MATVault';
            const rfTx = {
              id: `tx_rf_${Date.now()}`,
              txId: `RF-${Date.now().toString().slice(-6)}`,
              timestamp: nowIso.slice(0, 16).replace('T', ' '),
              type: 'Refund' as const,
              ...(isMatRefund ? { amountIon: req.amountIon } : { amountEmr: refundEmr }),
              counterparty: `Government Treasury (${req.targetDocId})`,
              tellerMark: approverMark,
              note: `Refund for declined submission ${req.targetDocId}${req.paymentTxId ? ` (orig ${req.paymentTxId})` : ''}`,
            };
            batch.update(doc(db, 'registries', REGISTRY_ID, 'finance', refundBank.id), {
              ...(isMatRefund
                ? { matVaultIon: (refundBank.matVaultIon ?? 0) + req.amountIon }
                : {
                    emeraldBalance: Number(
                      ((refundBank.emeraldBalance ?? 0) + refundEmr).toFixed(2)
                    ),
                  }),
              transactions: [rfTx, ...(refundBank.transactions || [])].slice(0, 80),
              updatedAt: serverTimestamp(),
            });
          }
        }

        await batch.commit();
        notify(`Declined ${req.targetDocId}`, 'info');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `registries/${REGISTRY_ID}/approvals/${req.id}`);
      }
    },
    [finance, registry?.emrPerIon, notify]
  );

  const exportRegistryJson = useCallback(() => {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        registry,
        roles,
        territories,
        citizens,
        plots,
        mapFeatures,
        stations,
        railLines,
        highways,
        passes,
        staff,
        approvals,
        finance,
      },
      null,
      2
    );
  }, [registry, roles, territories, citizens, plots, mapFeatures, stations, railLines, highways, passes, staff, approvals, finance]);

  const importRegistryJson = useCallback(
    async (raw: string) => {
      const parsed = JSON.parse(raw);
      const batch = writeBatch(db);
      const cols = [
        'roles',
        'territories',
        'citizens',
        'plots',
        'mapFeatures',
        'stations',
        'railLines',
        'highways',
        'passes',
        'staff',
        'approvals',
        'finance',
      ] as const;

      for (const col of cols) {
        if (Array.isArray(parsed[col])) {
          for (const item of parsed[col]) {
            if (!item || !item.id) continue;
            const clean = stripUndefined(item);
            delete clean.id;
            batch.set(doc(db, 'registries', REGISTRY_ID, col, sanitizeDocKey(item.id)), {
              ...clean,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
      }
      if (parsed.registry) {
        batch.update(doc(db, 'registries', REGISTRY_ID), {
          name: parsed.registry.name || 'Federal Civic Registry',
          emrPerIon: Number(parsed.registry.emrPerIon || 1),
          tierConfigs: parsed.registry.tierConfigs || DEFAULT_TIER_CONFIGS,
          discountConfig: parsed.registry.discountConfig || DEFAULT_DISCOUNT_CONFIG,
          seeded: true,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      notify('Registry snapshot imported to Firestore', 'success');
    },
    [notify]
  );

  const activeCitizen = citizens.find((c) => c.id === activeCitizenId) || null;
  const linkedWorkersForActiveCitizen = useMemo(
    () =>
      activeCitizen
        ? staff.filter(
            (s) =>
              s.kind === 'worker' &&
              s.active &&
              (s.linkedCitizenDocId || '').trim().toUpperCase() ===
                activeCitizen.docId.toUpperCase()
          )
        : [],
    [staff, activeCitizen]
  );
  const buildings = staff.filter((s) => s.kind === 'building');
  const workers = staff.filter((s) => s.kind === 'worker');
  const shops = staff.filter((s) => s.kind === 'shop');
  const branches = finance.filter((f) => f.kind === 'branch');
  const bankAccounts = finance.filter((f) => f.kind === 'bank');
  const bankCards = finance.filter((f) => f.kind === 'card');
  const bankRequests = finance.filter((f) => f.kind === 'bank_request');
  const bankAlerts = finance.filter((f) => f.kind === 'bank_alert');
  const merchants = finance.filter((f) => f.kind === 'merchant');
  const quickPayCodes = finance.filter((f) => f.kind === 'quick_pay');
  const paymentRequests = finance.filter((f) => f.kind === 'payment_request');
  const depositChecks = finance.filter((f) => f.kind === 'deposit_check');
  const cardCashbacks = finance.filter((f) => f.kind === 'card_cashback');
  const cardGambles = finance.filter((f) => f.kind === 'card_gamble');
  const taxBills = finance.filter((f) => f.kind === 'tax');
  const scanLogs = finance.filter((f) => f.kind === 'scan');

  return (
    <CivicContext.Provider
      value={{
        user,
        authReady,
        registryReady,
        busy,
        anonAuthError,
        toast,
        notify,
        signInWithGoogle,
        connectAnonymously,
        signOutGoogle,
        quickResignPrefs,
        postSignInPrompt,
        dismissPostSignInPrompt,
        saveQuickResignAccount,
        removeQuickResignAccount,
        toggleAccountGoogleQuickResign,
        setDontAskQuickResignAccount,
        setDontAskQuickResignGlobal,
        signInWithQuickResign,
        lockedAppMode,
        appSwitchPrompt,
        dismissAppSwitchPrompt,
        requestOpenTargetApp,
        activeWorkspace,
        entryTab,
        switchWorkspace,
        isRegistryOwner,
        adminLockConfigured,
        activeCitizenId,
        activeCitizen,
        operatorSession,
        linkedWorkersForActiveCitizen,
        hasTool,
        checkAgentCzAccess,
        sendAgentAppCode,
        unlockPermanentAgentAccess,
        revokePermanentAgentAccess,
        signInCitizenWithSetupCode,
        signInCitizenWithPasskey,
        completeCitizenPasskeySignIn,
        registerCitizenPasskeyForAccount,
        removeCitizenPasskey,
        setCitizenPrivatePassword,
        signOutCitizen,
        signInOperator,
        signInWorkerViaLinkedCitizen,
        signInWorkerWithCitizenPasskey,
        signInWorkerWithPasskey,
        completeWorkerPasskeySignIn,
        registerCurrentWorkerPasskey,
        removeCurrentWorkerPasskey,
        setupAdminLockPasscode,
        unlockAdminPanel,
        changeOwnOperatorPin,
        signOutOperator,
        registry,
        roles,
        hasStoredRoles: rawRoles.length > 0,
        territories,
        citizens,
        plots,
        mapFeatures,
        stations,
        railLines,
        highways,
        passes,
        staff,
        approvals,
        finance,
        bills,
        legalDocs,
        messages,
        messageGroups,
        galleryTerrain,
        buildings,
        workers,
        shops,
        branches,
        bankAccounts,
        bankCards,
        bankRequests,
        bankAlerts,
        merchants,
        quickPayCodes,
        paymentRequests,
        depositChecks,
        cardCashbacks,
        cardGambles,
        taxBills,
        scanLogs,
        seedStarterWorld,
        seedDefaultRoles,
        updateRegistrySettings,
        upsertDoc,
        removeDoc,
        approveRequest,
        declineRequest,
        exportRegistryJson,
        importRegistryJson,
        refreshMessagesNow,
      }}
    >
      {children}
    </CivicContext.Provider>
  );
}

export function useCivic() {
  const ctx = useContext(CivicContext);
  if (!ctx) throw new Error('useCivic must be used within CivicProvider');
  return ctx;
}
