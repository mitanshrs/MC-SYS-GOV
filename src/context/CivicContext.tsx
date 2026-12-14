import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut as fbSignOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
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
  Citizen,
  CivicRole,
  DiscountConfig,
  FinanceRecord,
  Highway,
  OperatorSession,
  Plot,
  RailLine,
  RegistryMeta,
  StaffRecord,
  Station,
  Territory,
  TierConfig,
  ToolPermission,
  TransitPass,
} from '../types/civic';
import {
  buildStarterSeed,
  DEFAULT_DISCOUNT_CONFIG,
  DEFAULT_ROLES,
  DEFAULT_TIER_CONFIGS,
} from '../lib/seedData';
import { normalizeStaffIdentifier, sanitizeDocKey } from '../lib/currency';

const REGISTRY_ID = 'main';

export function isFieldCheckerRank(rank?: string): boolean {
  return (
    rank === 'Highway Checker' ||
    rank === 'Station Checker' ||
    rank === 'City Entry Checker' ||
    rank === 'Checkpoint Worker'
  );
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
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
  reason?: string;
}

export interface CivicContextValue {
  // Firebase Auth & Bootstrap
  user: User | null;
  authReady: boolean;
  registryReady: boolean;
  busy: boolean;
  toast: { message: string; tone: 'info' | 'success' | 'error' } | null;
  notify: (message: string, tone?: 'info' | 'success' | 'error') => void;
  signInWithGoogle: () => Promise<void>;
  signOutGoogle: () => Promise<void>;

  // Portal Sessions (Citizen CZ vs. Government Tools Operator)
  activeCitizenId: string | null;
  activeCitizen: Citizen | null;
  operatorSession: OperatorSession | null;
  hasTool: (tool: ToolPermission) => boolean;
  checkAgentCzAccess: (citizen: Citizen | null, enteredAccessCode?: string) => AgentCzAccessResult;
  signInCitizenWithSetupCode: (identifier: string, setupCode: string) => Promise<{ ok: boolean; error?: string }>;
  signOutCitizen: () => void;
  signInOperator: (markOrUsername: string, pin: string) => { ok: boolean; error?: string };
  signInAsBootstrapAdmin: () => void;
  signOutOperator: () => void;

  // Live Firestore Data
  registry: RegistryMeta | null;
  roles: CivicRole[];
  hasStoredRoles: boolean;
  territories: Territory[];
  citizens: Citizen[];
  plots: Plot[];
  stations: Station[];
  railLines: RailLine[];
  highways: Highway[];
  passes: TransitPass[];
  staff: StaffRecord[];
  approvals: ApprovalRequest[];
  finance: FinanceRecord[];

  // Derived helpers
  buildings: StaffRecord[];
  workers: StaffRecord[];
  shops: StaffRecord[];
  bankAccounts: FinanceRecord[];
  taxBills: FinanceRecord[];
  scanLogs: FinanceRecord[];

  // Actions
  seedStarterWorld: () => Promise<void>;
  seedDefaultRoles: () => Promise<void>;
  updateRegistrySettings: (patch: Partial<Pick<RegistryMeta, 'name' | 'emrPerIon' | 'tierConfigs' | 'discountConfig'>>) => Promise<void>;
  upsertDoc: (subcollection: string, id: string, data: Record<string, unknown>, isCreate?: boolean) => Promise<void>;
  removeDoc: (subcollection: string, id: string) => Promise<void>;
  approveRequest: (req: ApprovalRequest, approverMark: string, note?: string) => Promise<void>;
  declineRequest: (req: ApprovalRequest, approverMark: string, note: string) => Promise<void>;
  exportRegistryJson: () => string;
  importRegistryJson: (raw: string) => Promise<void>;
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
  const [stations, setStations] = useState<Station[]>([]);
  const [railLines, setRailLines] = useState<RailLine[]>([]);
  const [highways, setHighways] = useState<Highway[]>([]);
  const [passes, setPasses] = useState<TransitPass[]>([]);
  const [staff, setStaff] = useState<StaffRecord[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRequest[]>([]);
  const [finance, setFinance] = useState<FinanceRecord[]>([]);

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

  const notify = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setToast({ message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  // 1. Auth Readiness Gate
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
      if (!fbUser) {
        setRegistryReady(false);
        setRegistry(null);
      }
    });
    return unsub;
  }, []);

  // 2. Ensure Root Registry + Member Master Gate once signed in
  useEffect(() => {
    if (!authReady || !user) return;
    let cancelled = false;

    async function bootstrapRegistry() {
      if (!user) return;
      const regRef = doc(db, 'registries', REGISTRY_ID);
      const memRef = doc(db, 'registries', REGISTRY_ID, 'members', user.uid);

      try {
        const regSnap = await getDoc(regRef);
        if (!regSnap.exists()) {
          await setDoc(regRef, {
            name: 'Federal Civic Registry',
            openAccess: true,
            emrPerIon: 1,
            seeded: false,
            ownerId: user.uid,
            tierConfigs: DEFAULT_TIER_CONFIGS,
            discountConfig: DEFAULT_DISCOUNT_CONFIG,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          await setDoc(memRef, {
            uid: user.uid,
            displayName: user.displayName || user.email || 'Registry Admin',
            role: 'owner',
            joinedAt: serverTimestamp(),
          });
        } else {
          const memSnap = await getDoc(memRef);
          if (!memSnap.exists()) {
            const isOwner = regSnap.data()?.ownerId === user.uid;
            await setDoc(memRef, {
              uid: user.uid,
              displayName: user.displayName || user.email || 'Civic User',
              role: isOwner ? 'owner' : 'editor',
              joinedAt: serverTimestamp(),
            });
          }
        }
        if (!cancelled) setRegistryReady(true);
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `registries/${REGISTRY_ID}`);
      }
    }

    void bootstrapRegistry();
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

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
              tierConfigs: (d.tierConfigs as TierConfig[]) || DEFAULT_TIER_CONFIGS,
              discountConfig: (d.discountConfig as DiscountConfig) || DEFAULT_DISCOUNT_CONFIG,
            });
          }
        },
        (err) => handleFirestoreError(err, OperationType.GET, regPath)
      )
    );

    const bindCol = <T extends { id: string }>(
      sub: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>
    ) => {
      const path = `registries/${REGISTRY_ID}/${sub}`;
      const q = query(collection(db, 'registries', REGISTRY_ID, sub), limit(200));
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

    bindCol<CivicRole>('roles', setRawRoles);
    bindCol<Territory>('territories', setTerritories);
    bindCol<Citizen>('citizens', setCitizens);
    bindCol<Plot>('plots', setPlots);
    bindCol<Station>('stations', setStations);
    bindCol<RailLine>('railLines', setRailLines);
    bindCol<Highway>('highways', setHighways);
    bindCol<TransitPass>('passes', setPasses);
    bindCol<StaffRecord>('staff', setStaff);
    bindCol<ApprovalRequest>('approvals', setApprovals);
    bindCol<FinanceRecord>('finance', setFinance);

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, user, registryReady]);

  const roles = useMemo(() => (rawRoles.length > 0 ? rawRoles : DEFAULT_ROLES), [rawRoles]);

  const signInWithGoogle = useCallback(async () => {
    setBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
      notify('Connected to Firebase cloud registry (mc-gov-sys)', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Google sign-in failed', 'error');
    } finally {
      setBusy(false);
    }
  }, [notify]);

  const signOutGoogle = useCallback(async () => {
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

  const upsertDoc = useCallback(
    async (subcollection: string, rawId: string, data: Record<string, unknown>, isCreate = false) => {
      const id = sanitizeDocKey(rawId);
      const path = `registries/${REGISTRY_ID}/${subcollection}/${id}`;
      const ref = doc(db, 'registries', REGISTRY_ID, subcollection, id);
      const clean = stripUndefined(data);
      delete clean.id;
      try {
        if (isCreate) {
          await setDoc(ref, {
            ...clean,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const snap = await getDoc(ref);
          if (!snap.exists()) {
            await setDoc(ref, {
              ...clean,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await updateDoc(ref, {
              ...clean,
              updatedAt: serverTimestamp(),
            });
          }
        }
      } catch (err) {
        handleFirestoreError(err, isCreate ? OperationType.CREATE : OperationType.UPDATE, path);
      }
    },
    []
  );

  const removeDoc = useCallback(async (subcollection: string, rawId: string) => {
    const id = sanitizeDocKey(rawId);
    const path = `registries/${REGISTRY_ID}/${subcollection}/${id}`;
    try {
      await deleteDoc(doc(db, 'registries', REGISTRY_ID, subcollection, id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }, []);

  const updateRegistrySettings = useCallback(
    async (
      patch: Partial<Pick<RegistryMeta, 'name' | 'emrPerIon' | 'tierConfigs' | 'discountConfig'>>
    ) => {
      const path = `registries/${REGISTRY_ID}`;
      try {
        await updateDoc(doc(db, 'registries', REGISTRY_ID), {
          ...stripUndefined(patch as Record<string, unknown>),
          updatedAt: serverTimestamp(),
        });
        notify('Registry settings saved to Firebase', 'success');
      } catch (err) {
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

  const signInCitizenWithSetupCode = useCallback(
    async (identifier: string, setupCode: string) => {
      const q = identifier.trim().toLowerCase();
      const code = setupCode.trim().toUpperCase();
      if (!q || !code) {
        return { ok: false, error: 'Enter both your CZ ID (or MC username) and Setup Code.' };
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
      if (match.setupCode.toUpperCase() !== code) {
        return { ok: false, error: 'Invalid Setup Code. Ask your CZ Maker (Agent or Gov Worker) for the valid code.' };
      }

      if (!match.setupClaimed) {
        await upsertDoc('citizens', match.id, { setupClaimed: true }, false);
      }

      setActiveCitizenId(match.id);
      setRawOperatorSession(null);
      try {
        localStorage.setItem('civic_active_cz_id', match.id);
        localStorage.removeItem('civic_operator_session');
      } catch {
        // ignore
      }
      notify(`Signed in to Citizen Portal as ${match.username} (${match.docId})`, 'success');
      return { ok: true };
    },
    [citizens, upsertDoc, notify]
  );

  const signOutCitizen = useCallback(() => {
    setActiveCitizenId(null);
    try {
      localStorage.removeItem('civic_active_cz_id');
    } catch {
      // ignore
    }
  }, []);

  const buildWorkerSession = useCallback(
    (worker: StaffRecord): OperatorSession => {
      const bld = staff.find((s) => s.kind === 'building' && s.id === worker.buildingId);
      const role = resolveRoleForWorker(worker, roles);
      const lockedCheckpoints =
        role.allowedCheckpointCodes.length > 0
          ? role.allowedCheckpointCodes
          : isFieldCheckerRank(worker.rank) && worker.assignedCheckpointCode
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
    (markOrUsername: string, pin: string) => {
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
        if (p && (worker.accessPin || '') && worker.accessPin !== p) {
          return { ok: false, error: 'Incorrect Access PIN for this Government Worker.' };
        }
        const sess = buildWorkerSession(worker);
        setRawOperatorSession(sess);
        setActiveCitizenId(null);
        try {
          localStorage.setItem('civic_operator_session', JSON.stringify(sess));
          localStorage.removeItem('civic_active_cz_id');
        } catch {
          // ignore
        }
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
          if (p && seller.accessPin && seller.accessPin !== p) {
            return { ok: false, error: 'Incorrect Access PIN for this Agent Seller.' };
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
          setActiveCitizenId(null);
          try {
            localStorage.setItem('civic_operator_session', JSON.stringify(sess));
            localStorage.removeItem('civic_active_cz_id');
          } catch {
            // ignore
          }
          notify(`Agent Seller Desk unlocked — ${sess.officialMark} (${sess.roleName})`, 'success');
          return { ok: true };
        }
      }

      return {
        ok: false,
        error: 'No active Field Checker, Doc Office Worker, or Agent Seller matched that Username or ID.',
      };
    },
    [staff, roles, buildWorkerSession, notify]
  );

  const signInAsBootstrapAdmin = useCallback(() => {
    const firstOfficial = staff.find(
      (s) => s.kind === 'worker' && s.rank === 'Official Gov' && s.active
    );
    const adminRole = roles.find((r) => r.id === 'role_official_gov') || DEFAULT_ROLES[0];
    const sess: OperatorSession = firstOfficial
      ? buildWorkerSession(firstOfficial)
      : {
          type: 'worker',
          staffId: 'bootstrap_admin',
          officialMark: 'MC-01-GOV-D3-001',
          username: user?.displayName?.replace(/\s+/g, '') || 'ServerAdmin',
          displayName: user?.displayName || 'Federal Registry Admin',
          rank: 'Official Gov',
          roleId: adminRole.id,
          roleName: adminRole.name,
          allowedTools: adminRole.allowedTools,
          allowedCheckpointCodes: [],
          allowedLaneCodes: [],
          canApproveGovWorker: true,
          canApproveOfficialGov: true,
          canDeleteOrTransfer: true,
          instantApproval: true,
          handlesIntercity: true,
        };
    setRawOperatorSession(sess);
    setActiveCitizenId(null);
    try {
      localStorage.setItem('civic_operator_session', JSON.stringify(sess));
      localStorage.removeItem('civic_active_cz_id');
    } catch {
      // ignore
    }
    notify(`Signed into Government Tools as ${sess.officialMark}`, 'success');
  }, [staff, roles, buildWorkerSession, user, notify]);

  const signOutOperator = useCallback(() => {
    setRawOperatorSession(null);
    try {
      localStorage.removeItem('civic_operator_session');
    } catch {
      // ignore
    }
  }, []);

  // Hydrate operator session live against Firestore staff + roles so role changes apply immediately
  const operatorSession = useMemo<OperatorSession | null>(() => {
    if (!rawOperatorSession) return null;
    if (rawOperatorSession.type === 'worker') {
      const worker = staff.find(
        (s) =>
          s.kind === 'worker' &&
          (s.id === rawOperatorSession.staffId ||
            s.officialMark.toLowerCase() === rawOperatorSession.officialMark.toLowerCase())
      );
      if (worker) {
        return buildWorkerSession(worker);
      }
      // Fallback for bootstrap admin or pre-load session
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
        return { allowed: true, needsCode: false };
      }
      if (!citizen) {
        return { allowed: false, needsCode: false, reason: 'Enter a valid Citizen CZ ID first.' };
      }
      if (citizen.madeByMark.toLowerCase() === operatorSession.officialMark.toLowerCase()) {
        return { allowed: true, needsCode: false };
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
        ? { allowed: true, needsCode: true }
        : {
            allowed: false,
            needsCode: true,
            reason:
              'Fixed Agent Access Code required for CZs created by someone else.',
          };
    },
    [operatorSession]
  );

  const approveRequest = useCallback(
    async (req: ApprovalRequest, approverMark: string, note = 'Approved via Government Queue') => {
      try {
        const batch = writeBatch(db);
        const aprRef = doc(db, 'registries', REGISTRY_ID, 'approvals', req.id);
        batch.update(aprRef, {
          status: 'Approved',
          approvedByMark: approverMark,
          reviewNote: note,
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

        // Credit 5% seller commission if agent-submitted
        if (req.isAgentSubmission && req.shopId && req.amountIon > 0) {
          const shop = staff.find((s) => s.id === req.shopId);
          if (shop) {
            const rate = shop.commissionRate ?? 0.05;
            const commissionIon = Math.max(1, Math.round(req.amountIon * rate));
            const shopRef = doc(db, 'registries', REGISTRY_ID, 'staff', shop.id);
            batch.update(shopRef, {
              commissionEarnedIon: (shop.commissionEarnedIon ?? 0) + commissionIon,
              updatedAt: serverTimestamp(),
            });
          }
        }

        await batch.commit();
        notify(`Approved ${req.targetDocId} — stamped ${approverMark}`, 'success');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `registries/${REGISTRY_ID}/approvals/${req.id}`);
      }
    },
    [staff, notify]
  );

  const declineRequest = useCallback(
    async (req: ApprovalRequest, approverMark: string, note: string) => {
      try {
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

        await batch.commit();
        notify(`Declined ${req.targetDocId}`, 'info');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `registries/${REGISTRY_ID}/approvals/${req.id}`);
      }
    },
    [notify]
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
  }, [registry, roles, territories, citizens, plots, stations, railLines, highways, passes, staff, approvals, finance]);

  const importRegistryJson = useCallback(
    async (raw: string) => {
      const parsed = JSON.parse(raw);
      const batch = writeBatch(db);
      const cols = [
        'roles',
        'territories',
        'citizens',
        'plots',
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
  const buildings = staff.filter((s) => s.kind === 'building');
  const workers = staff.filter((s) => s.kind === 'worker');
  const shops = staff.filter((s) => s.kind === 'shop');
  const bankAccounts = finance.filter((f) => f.kind === 'bank');
  const taxBills = finance.filter((f) => f.kind === 'tax');
  const scanLogs = finance.filter((f) => f.kind === 'scan');

  return (
    <CivicContext.Provider
      value={{
        user,
        authReady,
        registryReady,
        busy,
        toast,
        notify,
        signInWithGoogle,
        signOutGoogle,
        activeCitizenId,
        activeCitizen,
        operatorSession,
        hasTool,
        checkAgentCzAccess,
        signInCitizenWithSetupCode,
        signOutCitizen,
        signInOperator,
        signInAsBootstrapAdmin,
        signOutOperator,
        registry,
        roles,
        hasStoredRoles: rawRoles.length > 0,
        territories,
        citizens,
        plots,
        stations,
        railLines,
        highways,
        passes,
        staff,
        approvals,
        finance,
        buildings,
        workers,
        shops,
        bankAccounts,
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
