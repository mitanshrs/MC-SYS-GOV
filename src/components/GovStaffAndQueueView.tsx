import React, { useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Check,
  Cloud,
  Download,
  Edit3,
  Lock,
  Scale,
  Settings,
  Shield,
  Store,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { isBankBranchRank, isFieldCheckerRank, useCivic } from '../context/CivicContext';
import {
  formatBuildingPrefix,
  formatFieldWorkerId,
  formatSellerMark,
  formatWorkerMark,
  generateDocId,
  ionToEmr,
} from '../lib/currency';
import { hashSecret } from '../lib/security';
import { sortApprovalsByPriority } from '../lib/flexiblePayment';
import { ALL_TOOL_PERMISSIONS } from '../lib/seedData';
import { DEFAULT_HIGHWAY_LANES } from '../lib/transit';
import { DualCurrencyDisplay } from './ProvenanceFooter';
import { CivicRole, StaffRank, StaffRecord, ToolPermission } from '../types/civic';
import { CitizenCodeInput } from './CitizenCodeInput';
import { FindBar } from './FindBar';
import { AgentSettlementView } from './AgentSettlementView';
import { TerrainUploadStudio } from './TerrainUploadStudio';

type SubTab = 'queue' | 'roles' | 'workers' | 'shops' | 'settings';

export function GovStaffAndQueueView() {
  const {
    registry,
    roles,
    hasStoredRoles,
    territories,
    stations,
    highways,
    buildings,
    workers,
    shops,
    approvals,
    branches,
    bankAccounts,
    isRegistryOwner,
    adminLockConfigured,
    operatorSession,
    hasTool,
    upsertDoc,
    removeDoc,
    approveRequest,
    declineRequest,
    updateRegistrySettings,
    setupAdminLockPasscode,
    exportRegistryJson,
    importRegistryJson,
    seedStarterWorld,
    seedDefaultRoles,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;
  const areas = territories.filter((t) => t.kind === 'city' || t.kind === 'special');
  const [settlingShopId, setSettlingShopId] = useState<string | null>(null);

  const allCheckpoints = useMemo(
    () =>
      highways.flatMap((hw) =>
        hw.checkpoints.map((cp) => ({
          ...cp,
          highwayCode: hw.code,
        }))
      ),
    [highways]
  );

  const allLaneCodes = useMemo(() => {
    const map = new Map<string, string>();
    DEFAULT_HIGHWAY_LANES.forEach((l) => map.set(l.code, l.name));
    highways.forEach((hw) => (hw.lanes || []).forEach((l) => map.set(l.code, l.name)));
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [highways]);

  const permittedTabs = useMemo<{ key: SubTab; label: string }[]>(() => {
    const list: { key: SubTab; label: string }[] = [];
    if (hasTool('approvals')) {
      list.push({
        key: 'queue',
        label: `Approvals (${approvals.filter((a) => a.status === 'Pending').length})`,
      });
    }
    if (hasTool('staff_roles')) {
      list.push({ key: 'roles', label: `Roles (${roles.length})` });
      list.push({ key: 'workers', label: `Gov Office & Workers (${workers.length})` });
    }
    if (hasTool('shops')) {
      list.push({ key: 'shops', label: `Agent Shops (${shops.length})` });
    }
    if (hasTool('settings')) {
      list.push({ key: 'settings', label: 'Map Terrain & Settings' });
    }
    return list;
  }, [hasTool, approvals, roles.length, workers.length, shops.length]);

  const [tab, setTab] = useState<SubTab>(permittedTabs[0]?.key || 'queue');
  useEffect(() => {
    if (permittedTabs.length > 0 && !permittedTabs.some((t) => t.key === tab)) {
      setTab(permittedTabs[0].key);
    }
  }, [permittedTabs, tab]);

  const [queueFilter, setQueueFilter] = useState<'Pending' | 'All'>('Pending');

  // Role Builder State
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [roleCode, setRoleCode] = useState('');
  const [roleName, setRoleName] = useState('');
  const [roleDesc, setRoleDesc] = useState('');
  const [roleTools, setRoleTools] = useState<ToolPermission[]>(['vip_lane']);
  const [roleCheckpoints, setRoleCheckpoints] = useState<string[]>([]);
  const [roleLanes, setRoleLanes] = useState<string[]>([]);
  const [roleApproveGov, setRoleApproveGov] = useState(false);
  const [roleApproveOfficial, setRoleApproveOfficial] = useState(false);
  const [roleCanDelete, setRoleCanDelete] = useState(false);
  const [roleInstant, setRoleInstant] = useState(false);

  // New Gov Doc Management Building
  const [bldArea, setBldArea] = useState('MC-01');
  const [bldCode, setBldCode] = useState('D4');
  const [bldName, setBldName] = useState('');
  const [bldInstant, setBldInstant] = useState(true);
  const [bldIntercity, setBldIntercity] = useState(true);

  // New Gov Worker
  const [wrkBuildingId, setWrkBuildingId] = useState(buildings[0]?.id || '');
  const [wrkFieldArea, setWrkFieldArea] = useState('MC-02');
  const [wrkNum, setWrkNum] = useState(29);
  const [wrkUsername, setWrkUsername] = useState('');
  const [wrkName, setWrkName] = useState('');
  const [wrkRank, setWrkRank] = useState<StaffRank>('Highway Checker');
  const [wrkLinkedCz, setWrkLinkedCz] = useState('');
  const [wrkRoleId, setWrkRoleId] = useState(roles[2]?.id || roles[0]?.id || '');
  const [wrkPin, setWrkPin] = useState('');
  const [wrkCheckpoint, setWrkCheckpoint] = useState(allCheckpoints[0]?.code || 'MC-01-03');

  // Inline Edit Worker Assignment (Linked CZ, Role, Assigned Checkpoint)
  const [editingWorkerId, setEditingWorkerId] = useState<string | null>(null);
  const [editWrkCz, setEditWrkCz] = useState('');
  const [editWrkRoleId, setEditWrkRoleId] = useState('');
  const [editWrkCheckpoint, setEditWrkCheckpoint] = useState('');

  // New Agent Shop
  const [shpArea, setShpArea] = useState('MC-01');
  const [shpCode, setShpCode] = useState('');
  const [shpName, setShpName] = useState('');
  const [shpOwnerCz, setShpOwnerCz] = useState('');

  // New Seller in Shop
  const [sellerShopId, setSellerShopId] = useState(shops[0]?.id || '');
  const [sellerNum, setSellerNum] = useState('03');
  const [sellerUsername, setSellerUsername] = useState('');
  const [sellerLinkedCz, setSellerLinkedCz] = useState('');
  const [sellerRoleId, setSellerRoleId] = useState('role_agent_seller');
  const [sellerPin, setSellerPin] = useState('');

  // Settings & Admin Lock Passcode
  const [regName, setRegName] = useState(registry?.name || 'Federal Civic Registry');
  const [rateInput, setRateInput] = useState(String(emrPerIon));
  const [importJsonText, setImportJsonText] = useState('');
  const [adminCurrentPass, setAdminCurrentPass] = useState('');
  const [adminNewPass, setAdminNewPass] = useState('');
  const [adminConfirmPass, setAdminConfirmPass] = useState('');
  const [adminPassError, setAdminPassError] = useState('');
  const [adminPassBusy, setAdminPassBusy] = useState(false);

  const [queueFind, setQueueFind] = useState('');
  const [roleFind, setRoleFind] = useState('');
  const [workerFind, setWorkerFind] = useState('');
  const [shopFind, setShopFind] = useState('');

  const baseQueue = useMemo(() => {
    const filtered =
      queueFilter === 'Pending'
        ? approvals.filter((a) => a.status === 'Pending')
        : approvals;
    return sortApprovalsByPriority(filtered);
  }, [approvals, queueFilter]);

  const filteredQueue = useMemo(() => {
    const q = queueFind.trim().toLowerCase();
    if (!q) return baseQueue;
    return baseQueue.filter((req) =>
      [
        req.targetDocId,
        req.docType,
        req.citizenDocId,
        req.summary,
        req.madeByMark,
        req.approvedByMark || '',
        req.requiredRank,
        req.status,
        req.priorityTier || '',
        req.payerCitizenDocId || '',
        req.paymentChoice || '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [baseQueue, queueFind]);

  const filteredRoles = useMemo(() => {
    const q = roleFind.trim().toLowerCase();
    if (!q) return roles;
    return roles.filter((r) =>
      [
        r.code,
        r.name,
        r.description || '',
        r.allowedTools.join(' '),
        r.allowedCheckpointCodes.join(' '),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [roles, roleFind]);

  const filteredWorkers = useMemo(() => {
    const q = workerFind.trim().toLowerCase();
    if (!q) return workers;
    return workers.filter((w) => {
      const roleObj = roles.find((r) => r.id === w.roleId);
      return [
        w.docId,
        w.officialMark,
        w.name,
        w.username || '',
        w.rank || '',
        w.linkedCitizenDocId || '',
        w.assignedCheckpointCode || '',
        roleObj?.name || '',
        roleObj?.code || '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [workers, roles, workerFind]);

  const filteredShops = useMemo(() => {
    const q = shopFind.trim().toLowerCase();
    if (!q) return shops;
    return shops.filter((shop) =>
      [
        shop.docId,
        shop.officialMark,
        shop.name,
        shop.areaCode,
        shop.ownerCitizenDocId || '',
        ...(shop.sellers || []).flatMap((sl) => [
          sl.officialMark,
          sl.username,
          sl.linkedCitizenDocId || '',
        ]),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [shops, shopFind]);

  const resetRoleForm = () => {
    setEditingRoleId(null);
    setRoleCode('');
    setRoleName('');
    setRoleDesc('');
    setRoleTools(['vip_lane']);
    setRoleCheckpoints([]);
    setRoleLanes([]);
    setRoleApproveGov(false);
    setRoleApproveOfficial(false);
    setRoleCanDelete(false);
    setRoleInstant(false);
  };

  const loadRoleIntoForm = (r: CivicRole) => {
    setEditingRoleId(r.id);
    setRoleCode(r.code);
    setRoleName(r.name);
    setRoleDesc(r.description || '');
    setRoleTools([...r.allowedTools]);
    setRoleCheckpoints([...(r.allowedCheckpointCodes || [])]);
    setRoleLanes([...(r.allowedLaneCodes || [])]);
    setRoleApproveGov(r.canApproveGovWorker);
    setRoleApproveOfficial(r.canApproveOfficialGov);
    setRoleCanDelete(r.canDeleteOrTransfer);
    setRoleInstant(r.instantApproval);
  };

  const toggleRoleTool = (tool: ToolPermission) => {
    setRoleTools((prev) =>
      prev.includes(tool) ? prev.filter((t) => t !== tool) : [...prev, tool]
    );
  };

  const toggleRoleCheckpoint = (code: string) => {
    setRoleCheckpoints((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const toggleRoleLane = (code: string) => {
    setRoleLanes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const handleSaveRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!roleCode.trim() || !roleName.trim()) {
      notify('Enter both a Role Code and Role Name.', 'error');
      return;
    }
    if (roleTools.length === 0) {
      notify('Select at least one tool permission for this role.', 'error');
      return;
    }

    // Ensure starter roles are persisted before saving first custom edit so none vanish
    if (!hasStoredRoles) {
      await seedDefaultRoles();
    }

    const id = editingRoleId || `role_${Date.now()}`;
    await upsertDoc(
      'roles',
      id,
      {
        code: roleCode.trim().toUpperCase(),
        name: roleName.trim(),
        description: roleDesc.trim() || undefined,
        allowedTools: roleTools,
        allowedCheckpointCodes: roleCheckpoints,
        allowedLaneCodes: roleLanes,
        canApproveGovWorker: roleApproveGov,
        canApproveOfficialGov: roleApproveOfficial,
        canDeleteOrTransfer: roleCanDelete,
        instantApproval: roleInstant,
      },
      !editingRoleId
    );
    notify(
      editingRoleId ? `Updated role "${roleName.trim()}"` : `Created role "${roleName.trim()}"`,
      'success'
    );
    resetRoleForm();
  };

  const handleDeleteRole = async (role: CivicRole) => {
    if (!operatorSession?.canDeleteOrTransfer) return;
    if (!hasStoredRoles) {
      await seedDefaultRoles();
    }
    await removeDoc('roles', role.id);
    if (editingRoleId === role.id) resetRoleForm();
    notify(`Deleted role ${role.name}`, 'info');
  };

  const handleAddBuilding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bldCode.trim() || !bldName.trim()) return;
    const prefix = formatBuildingPrefix(bldArea, bldCode.trim());
    await upsertDoc(
      'staff',
      `stf_bld_${Date.now()}`,
      {
        kind: 'building',
        docId: generateDocId('GO', bldArea),
        areaCode: bldArea,
        code: bldCode.trim().toUpperCase(),
        name: bldName.trim(),
        officialMark: prefix,
        instantApproval: bldInstant,
        handlesIntercity: bldIntercity,
        active: true,
      },
      true
    );
    setBldName('');
    notify(`Created Government Building ${prefix}`, 'success');
  };

  const handleAddWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    const isField = isFieldCheckerRank(wrkRank);
    const isBank = isBankBranchRank(wrkRank);
    const isFieldOrBranch = isField || isBank;
    const bld = buildings.find((b) => b.id === wrkBuildingId) || buildings[0];
    if (!wrkUsername.trim() || !wrkName.trim()) {
      notify('Enter both the officer display name and Minecraft username.', 'error');
      return;
    }
    if (!isFieldOrBranch && !bld) {
      notify('Create a Government Doc Office Building first for Doc Office / Official Gov workers.', 'error');
      return;
    }

    const areaCode = isFieldOrBranch ? wrkFieldArea : bld!.areaCode;
    const mark = isFieldOrBranch
      ? formatFieldWorkerId(areaCode, wrkNum)
      : formatWorkerMark(bld!.areaCode, bld!.code, wrkNum);
    const code = isBank
      ? 'BK'
      : isField
      ? wrkRank === 'Station Checker'
        ? 'ST'
        : wrkRank === 'City Entry Checker'
        ? 'CE'
        : 'HW'
      : bld!.code;

    const chosenRole = roles.find((r) => r.id === wrkRoleId);
    const trimmedPin = wrkPin.trim();
    const hashedPin = trimmedPin ? await hashSecret(trimmedPin) : undefined;
    await upsertDoc(
      'staff',
      `stf_wrk_${Date.now()}`,
      {
        kind: 'worker',
        docId: mark,
        areaCode,
        code,
        name: wrkName.trim(),
        officialMark: mark,
        workerNumber: wrkNum,
        username: wrkUsername.trim(),
        rank: wrkRank,
        buildingId: bld?.id,
        linkedCitizenDocId: wrkLinkedCz || undefined,
        roleId: wrkRoleId || undefined,
        assignedCheckpointCode:
          wrkCheckpoint.trim() || chosenRole?.allowedCheckpointCodes?.[0] || undefined,
        pinHash: hashedPin,
        instantApproval: Boolean(
          !isFieldOrBranch && (chosenRole?.instantApproval ?? bld?.instantApproval)
        ),
        handlesIntercity: Boolean(
          !isFieldOrBranch && (chosenRole?.canApproveOfficialGov || wrkRank === 'Official Gov')
        ),
        active: true,
      },
      true
    );
    setWrkUsername('');
    setWrkName('');
    setWrkLinkedCz('');
    setWrkPin('');
    setWrkNum((n) => n + 1);
    notify(`Registered ${wrkRank} — ID ${mark}`, 'success');
  };

  const handleResetWorkerPin = async (worker: StaffRecord) => {
    if (!operatorSession?.canDeleteOrTransfer) return;
    await upsertDoc(
      'staff',
      worker.id,
      {
        pinHash: '',
        accessPin: '',
      },
      false
    );
    notify(
      `Cleared PIN for ${worker.officialMark}. Worker can sign in and set a new private PIN.`,
      'info'
    );
  };

  const handleSaveWorkerEdit = async (worker: StaffRecord) => {
    const chosenRole = roles.find((r) => r.id === editWrkRoleId);
    await upsertDoc(
      'staff',
      worker.id,
      {
        linkedCitizenDocId: editWrkCz || undefined,
        roleId: editWrkRoleId || undefined,
        assignedCheckpointCode: editWrkCheckpoint.trim() || undefined,
        instantApproval: Boolean(chosenRole?.instantApproval ?? worker.instantApproval),
        handlesIntercity: Boolean(chosenRole?.canApproveOfficialGov || worker.rank === 'Official Gov'),
      },
      false
    );
    setEditingWorkerId(null);
    notify(`Updated CZ link, role & checkpoint for ${worker.officialMark}`, 'success');
  };

  const handleAddShop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shpCode.trim() || !shpName.trim()) return;
    if (!shpOwnerCz) {
      notify('Enter a valid Shop Owner CZ ID or MC username.', 'error');
      return;
    }
    const cleanCode = shpCode.trim().toUpperCase();
    const mark = `${shpArea}-${cleanCode}`;
    const id = `stf_shp_${Date.now()}`;
    await upsertDoc(
      'staff',
      id,
      {
        kind: 'shop',
        docId: generateDocId('SH', shpArea),
        areaCode: shpArea,
        code: cleanCode,
        name: shpName.trim(),
        officialMark: mark,
        ownerCitizenDocId: shpOwnerCz,
        commissionRate: 0.05,
        commissionEarnedIon: 0,
        commissionPaidIon: 0,
        sellers: [],
        active: true,
      },
      true
    );
    setSellerShopId(id);
    setShpCode('');
    setShpName('');
    setShpOwnerCz('');
    notify(`Registered Agent Shop ${mark} (5% commission)`, 'success');
  };

  const handleAddSeller = async (e: React.FormEvent) => {
    e.preventDefault();
    const shop = shops.find((s) => s.id === sellerShopId) || shops[0];
    if (!shop || !sellerUsername.trim()) return;
    const mark = formatSellerMark(shop.areaCode, shop.code, sellerNum);
    const trimmedPin = sellerPin.trim();
    const hashedPin = trimmedPin ? await hashSecret(trimmedPin) : undefined;
    const nextSellers = [
      ...(shop.sellers || []),
      {
        sellerNumber: sellerNum.padStart(2, '0'),
        officialMark: mark,
        username: sellerUsername.trim(),
        linkedCitizenDocId: sellerLinkedCz || undefined,
        roleId: sellerRoleId || 'role_agent_seller',
        ...(hashedPin ? { pinHash: hashedPin } : {}),
        active: true,
      },
    ];
    await upsertDoc('staff', shop.id, { sellers: nextSellers }, false);
    setSellerUsername('');
    setSellerLinkedCz('');
    setSellerPin('');
    notify(`Authorized Seller ${mark} in ${shop.name}`, 'success');
  };

  const handleResetSellerPin = async (shop: StaffRecord, sellerMark: string) => {
    if (!operatorSession?.canDeleteOrTransfer) return;
    const nextSellers = (shop.sellers || []).map((sl) => {
      if (sl.officialMark !== sellerMark) return sl;
      const cleaned = { ...sl };
      delete cleaned.pinHash;
      delete cleaned.accessPin;
      return cleaned;
    });
    await upsertDoc('staff', shop.id, { sellers: nextSellers }, false);
    notify(
      `Cleared PIN for seller ${sellerMark}. They can sign in and set a new private PIN.`,
      'info'
    );
  };

  const handlePayoutCommission = async (shop: StaffRecord) => {
    const unpaidIon = Math.max(
      0,
      (shop.commissionEarnedIon ?? 0) - (shop.commissionPaidIon ?? 0)
    );
    if (unpaidIon <= 0) {
      notify('No unpaid 5% commission due for this shop.', 'info');
      return;
    }
    const ownerAccounts = bankAccounts.filter((b) => b.citizenDocId === shop.ownerCitizenDocId);
    const ownerBank =
      ownerAccounts.find((b) => b.accountType === 'Business') ||
      ownerAccounts.find((b) => b.isDefaultUsernameReceive) ||
      ownerAccounts[0];
    const payoutEmr = ionToEmr(unpaidIon, emrPerIon);
    if (ownerBank) {
      await upsertDoc(
        'finance',
        ownerBank.id,
        {
          emeraldBalance: Number(((ownerBank.emeraldBalance ?? 0) + payoutEmr).toFixed(2)),
          transactions: [
            {
              id: `tx_${Date.now()}`,
              timestamp: new Date().toISOString().slice(0, 16).replace('T', ' '),
              type: 'CommissionPayout',
              amountEmr: payoutEmr,
              note: `5% Agent Commission Payout — ${shop.officialMark}`,
            },
            ...(ownerBank.transactions || []),
          ].slice(0, 100),
        },
        false
      );
    }
    await upsertDoc(
      'staff',
      shop.id,
      { commissionPaidIon: shop.commissionEarnedIon ?? 0 },
      false
    );
    notify(
      `Paid ${payoutEmr} EMR commission to ${ownerBank ? ownerBank.docId : shop.ownerCitizenDocId || shop.name}`,
      'success'
    );
  };

  const handleUpdateAdminLock = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminPassError('');
    if (adminNewPass.trim().length < 6) {
      setAdminPassError('Admin Lock Passcode must be at least 6 characters.');
      return;
    }
    if (adminNewPass.trim() !== adminConfirmPass.trim()) {
      setAdminPassError('New passcode and confirmation do not match.');
      return;
    }
    setAdminPassBusy(true);
    const res = await setupAdminLockPasscode(
      adminNewPass.trim(),
      adminLockConfigured ? adminCurrentPass.trim() : undefined
    );
    setAdminPassBusy(false);
    if (!res.ok) {
      setAdminPassError(res.error || 'Could not update Admin Lock Passcode.');
      return;
    }
    setAdminCurrentPass('');
    setAdminNewPass('');
    setAdminConfirmPass('');
  };

  const handleDownloadJson = () => {
    const blob = new Blob([exportRegistryJson()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `civic-registry-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async () => {
    if (!importJsonText.trim()) return;
    try {
      await importRegistryJson(importJsonText);
      setImportJsonText('');
    } catch {
      notify('Invalid JSON backup format.', 'error');
    }
  };

  const permissionGroups = useMemo(() => {
    const groups = new Map<string, typeof ALL_TOOL_PERMISSIONS>();
    for (const p of ALL_TOOL_PERMISSIONS) {
      if (!groups.has(p.group)) groups.set(p.group, []);
      groups.get(p.group)!.push(p);
    }
    return Array.from(groups.entries());
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Governance, Roles, Staff &amp; Agent Shops
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Create custom roles controlling exact tools &amp; checkpoints, link workers&apos; CZ IDs to checkpoint jobs, review approvals, and manage 5% agent shops.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          {permittedTabs.map(({ key, label }) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                tab === key
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* APPROVAL QUEUE TAB */}
      {tab === 'queue' && hasTool('approvals') && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-600">
              Signed in as <strong className="font-mono text-slate-900">{operatorSession?.officialMark}</strong> ({operatorSession?.roleName || operatorSession?.rank})
            </p>
            <div className="flex gap-2 text-xs">
              <button
                onClick={() => setQueueFilter('Pending')}
                className={`px-2.5 py-1 rounded border cursor-pointer ${
                  queueFilter === 'Pending'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-300'
                }`}
              >
                Pending Only
              </button>
              <button
                onClick={() => setQueueFilter('All')}
                className={`px-2.5 py-1 rounded border cursor-pointer ${
                  queueFilter === 'All'
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-300'
                }`}
              >
                All History
              </button>
            </div>
          </div>

          <FindBar
            value={queueFind}
            onChange={setQueueFind}
            placeholder="Find approvals by Doc ID, CZ ID, doc type, summary, or staff/agent mark..."
            matchCount={filteredQueue.length}
            totalCount={baseQueue.length}
          />

          {filteredQueue.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              {queueFind.trim()
                ? 'No approval requests match your search.'
                : 'No approval requests in this view.'}
            </div>
          ) : (
            filteredQueue.map((req, idx) => {
              const canApprove =
                operatorSession?.type === 'worker' &&
                (req.requiredRank === 'Gov Worker'
                  ? operatorSession.canApproveGovWorker || operatorSession.canApproveOfficialGov
                  : operatorSession.canApproveOfficialGov);
              const commIon = req.isAgentSubmission
                ? Math.max(1, Math.round(req.amountIon * 0.05))
                : 0;
              const isPriorityItem = Boolean(req.isPriority || (req.priorityFeeIon ?? 0) > 0);

              return (
                <div
                  key={req.id}
                  className={`border rounded-xl p-5 space-y-3 ${
                    isPriorityItem && req.status === 'Pending'
                      ? 'bg-amber-50/40 border-amber-300'
                      : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                        {req.status === 'Pending' && (
                          <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-bold">
                            #{idx + 1}
                          </span>
                        )}
                        <span className="text-blue-700 font-semibold">
                          {req.targetDocId} · Type {req.docType} · Requires {req.requiredRank}
                        </span>
                        {isPriorityItem && (
                          <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-bold">
                            PRIORITY +{req.priorityFeeIon ?? 0} ION ({req.priorityTier || 'Priority'})
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-bold text-slate-900 mt-1">{req.summary}</p>
                      <p className="text-xs font-mono text-slate-500 mt-1">
                        Citizen {req.citizenDocId} · Made By <strong className="text-slate-800">{req.madeByMark}</strong>
                        {req.paymentChoice && (
                          <span>
                            {' '}
                            · Paid via {req.paymentChoice}
                            {req.payerCardLast4 ? ` •••• ${req.payerCardLast4}` : ''}
                            {req.payerCitizenDocId && req.payerCitizenDocId !== req.citizenDocId
                              ? ` (Sponsor ${req.payerCitizenDocId})`
                              : ''}
                          </span>
                        )}
                        {req.isAgentSubmission && (
                          <span> · 5% Agent Commission on Approval: {commIon} ION</span>
                        )}
                      </p>
                    </div>
                    <div className="text-right">
                      <DualCurrencyDisplay ion={req.amountIon} emrPerIon={emrPerIon} />
                      <p className="text-xs mt-1 font-medium">
                        Status:{' '}
                        <span
                          className={
                            req.status === 'Approved'
                              ? 'text-emerald-700'
                              : req.status === 'Declined'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }
                        >
                          {req.status}
                        </span>
                      </p>
                    </div>
                  </div>

                  {req.status === 'Pending' ? (
                    <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                      <span className="text-xs text-slate-500">
                        {canApprove
                          ? `Your mark (${operatorSession?.officialMark}) will be stamped as Approved By.`
                          : `Requires ${req.requiredRank} approval privilege (your role: ${operatorSession?.roleName}).`}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={!canApprove}
                          onClick={() =>
                            void approveRequest(req, operatorSession!.officialMark)
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-40 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Approve &amp; Stamp</span>
                        </button>
                        <button
                          type="button"
                          disabled={!canApprove}
                          onClick={() =>
                            void declineRequest(
                              req,
                              operatorSession!.officialMark,
                              'Declined by Government Review'
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-red-700 rounded-lg hover:bg-red-800 disabled:opacity-40 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Decline</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs font-mono text-slate-500 pt-2 border-t border-slate-100">
                      Reviewed By: <strong className="text-slate-800">{req.approvedByMark}</strong>
                      {req.reviewNote ? ` · ${req.reviewNote}` : ''}
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* CUSTOM ROLES & ACCESS CONTROL TAB */}
      {tab === 'roles' && hasTool('staff_roles') && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => void handleSaveRole(e)}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-blue-700" />
                <h3 className="text-sm font-semibold text-slate-900">
                  {editingRoleId ? 'Edit Civic Role' : 'Create Custom Civic Role'}
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!editingRoleId && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const firstBr = branches[0]?.branchCode || branches[0]?.docId || '';
                        setRoleCode(firstBr || 'BANK-BRANCH');
                        setRoleName(
                          firstBr ? `Bank Branch Teller (${firstBr})` : 'Bank Branch Teller'
                        );
                        setRoleDesc(
                          firstBr
                            ? `In-branch deposits (DP-), withdrawals (WD-), currency exchange, and multi-account setup locked to ${firstBr}.`
                            : 'Bank branch teller handling in-branch deposits, withdrawals, exchange, and accounts.'
                        );
                        setRoleTools(['bank']);
                        setRoleCheckpoints(firstBr ? [firstBr] : []);
                        setRoleLanes([]);
                        setRoleApproveGov(false);
                        setRoleApproveOfficial(false);
                        setRoleCanDelete(false);
                        setRoleInstant(false);
                      }}
                      className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 cursor-pointer"
                    >
                      Preset: Bank Branch Role
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const firstBr = branches[0]?.branchCode || branches[0]?.docId || '';
                        setRoleCode(firstBr ? `CHK-${firstBr}` : 'BANK-CHECKER');
                        setRoleName(
                          firstBr ? `Bank Deposit Checker (${firstBr})` : 'Bank Deposit Checker'
                        );
                        setRoleDesc(
                          'Blind-verifies tagged/boxed deposits staged in branch chests before releasing into the Money Safe and triggers rechecks/reversals on mismatches.'
                        );
                        setRoleTools(['bank']);
                        setRoleCheckpoints(firstBr ? [firstBr] : []);
                        setRoleLanes([]);
                        setRoleApproveGov(false);
                        setRoleApproveOfficial(false);
                        setRoleCanDelete(false);
                        setRoleInstant(false);
                      }}
                      className="px-2.5 py-1 text-xs font-medium text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 cursor-pointer"
                    >
                      Preset: Bank Deposit Checker
                    </button>
                  </>
                )}
                {hasStoredRoles && !roles.some((r) => r.id === 'role_bank_branch') && (
                  <button
                    type="button"
                    onClick={async () => {
                      await upsertDoc(
                        'roles',
                        'role_bank_branch',
                        {
                          code: 'BANK-BRANCH',
                          name: 'Bank Branch Teller',
                          description:
                            'Bank branch teller handling in-branch cash deposits (DP-), withdrawals (WD-), currency exchange, and multi-account setup at their assigned branch.',
                          allowedTools: ['bank'],
                          allowedCheckpointCodes: [],
                          allowedLaneCodes: [],
                          canApproveGovWorker: false,
                          canApproveOfficialGov: false,
                          canDeleteOrTransfer: false,
                          instantApproval: false,
                        },
                        true
                      );
                      notify('Added default Bank Branch Teller role', 'success');
                    }}
                    className="px-2.5 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 cursor-pointer"
                  >
                    + Quick-Add Bank Branch Role
                  </button>
                )}
                {hasStoredRoles && !roles.some((r) => r.id === 'role_bank_deposit_checker') && (
                  <button
                    type="button"
                    onClick={async () => {
                      await upsertDoc(
                        'roles',
                        'role_bank_deposit_checker',
                        {
                          code: 'BANK-CHECKER',
                          name: 'Bank Deposit Checker',
                          description:
                            'Verifies tagged/boxed deposits staged in branch chests before releasing to the Money Safe, triggers rechecks on mismatches, and conducts mismatch audits.',
                          allowedTools: ['bank'],
                          allowedCheckpointCodes: [],
                          allowedLaneCodes: [],
                          canApproveGovWorker: false,
                          canApproveOfficialGov: false,
                          canDeleteOrTransfer: false,
                          instantApproval: false,
                        },
                        true
                      );
                      notify('Added Bank Deposit Checker role', 'success');
                    }}
                    className="px-2.5 py-1 text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-md hover:bg-indigo-100 cursor-pointer"
                  >
                    + Quick-Add Deposit Checker Role
                  </button>
                )}
                {editingRoleId && (
                  <button
                    type="button"
                    onClick={resetRoleForm}
                    className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs text-slate-700 mb-1">Role Code</label>
                <input
                  type="text"
                  required
                  value={roleCode}
                  onChange={(e) => setRoleCode(e.target.value)}
                  placeholder="CP-MC0103"
                  className="w-full px-3 py-2 text-xs font-mono uppercase border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Role Display Name</label>
                <input
                  type="text"
                  required
                  value={roleName}
                  onChange={(e) => setRoleName(e.target.value)}
                  placeholder="Checkpoint 01-03 Worker"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Description</label>
                <input
                  type="text"
                  value={roleDesc}
                  onChange={(e) => setRoleDesc(e.target.value)}
                  placeholder="Only checks tickets at MC-01-03"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {/* Tool Permissions Grid */}
            <div className="space-y-2.5">
              <p className="text-xs font-semibold text-slate-900">
                Allowed Tools (Workers/Agents ONLY see tools checked below)
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {permissionGroups.map(([groupName, perms]) => (
                  <div
                    key={groupName}
                    className="border border-slate-200 rounded-lg p-3 space-y-2 bg-slate-50/50"
                  >
                    <p className="text-[11px] font-semibold text-slate-500">{groupName}</p>
                    {perms.map((p) => (
                      <label
                        key={p.id}
                        className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={roleTools.includes(p.id)}
                          onChange={() => toggleRoleTool(p.id)}
                          className="rounded border-slate-300"
                        />
                        <span>{p.label}</span>
                      </label>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            {/* Checkpoint & Lane Restrictions */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="border border-slate-200 rounded-lg p-3.5 space-y-3">
                <p className="text-xs font-semibold text-slate-900">
                  Lock to Specific Post(s) — Checkpoints, Stations, City Borders, or Bank Branches
                </p>
                <div className="space-y-2">
                  <div>
                    <p className="text-[11px] font-medium text-slate-500 mb-1">Bank Branches (BR)</p>
                    <div className="flex flex-wrap gap-1.5">
                      {branches.length === 0 ? (
                        <span className="text-[11px] text-slate-400">
                          No Bank Branches created yet (create one in Civic Bank)
                        </span>
                      ) : (
                        branches.map((br) => {
                          const code = br.branchCode || br.docId;
                          const checked = roleCheckpoints.includes(code);
                          return (
                            <label
                              key={br.id}
                              className={`inline-flex items-center gap-1.5 px-2 py-1 text-xs font-mono border rounded-md cursor-pointer ${
                                checked
                                  ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                                  : 'bg-white border-slate-200 text-slate-700'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleRoleCheckpoint(code)}
                                className="rounded border-slate-300"
                              />
                              <span>
                                {code} ({br.areaCode || '—'})
                              </span>
                            </label>
                          );
                        })
                      )}
                    </div>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-slate-500 mb-1">Highway Checkpoints</p>
                    <div className="flex flex-wrap gap-1.5">
                      {allCheckpoints.map((cp) => {
                        const checked = roleCheckpoints.includes(cp.code);
                        return (
                          <label
                            key={cp.code}
                            className={`inline-flex items-center gap-1.5 px-2 py-1 text-xs font-mono border rounded-md cursor-pointer ${
                              checked
                                ? 'bg-blue-50 border-blue-400 text-blue-900'
                                : 'bg-white border-slate-200 text-slate-700'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleRoleCheckpoint(cp.code)}
                              className="rounded border-slate-300"
                            />
                            <span>
                              {cp.code} ({cp.fromAreaCode}→{cp.toAreaCode})
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-slate-500 mb-1">Train Stations</p>
                    <div className="flex flex-wrap gap-1.5">
                      {stations.map((st) => {
                        const checked = roleCheckpoints.includes(st.code);
                        return (
                          <label
                            key={st.id}
                            className={`inline-flex items-center gap-1.5 px-2 py-1 text-xs font-mono border rounded-md cursor-pointer ${
                              checked
                                ? 'bg-blue-50 border-blue-400 text-blue-900'
                                : 'bg-white border-slate-200 text-slate-700'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleRoleCheckpoint(st.code)}
                              className="rounded border-slate-300"
                            />
                            <span>{st.code}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-slate-500 mb-1">City Entry Borders</p>
                    <div className="flex flex-wrap gap-1.5">
                      {areas.map((a) => {
                        const checked = roleCheckpoints.includes(a.fullCode);
                        return (
                          <label
                            key={a.id}
                            className={`inline-flex items-center gap-1.5 px-2 py-1 text-xs font-mono border rounded-md cursor-pointer ${
                              checked
                                ? 'bg-blue-50 border-blue-400 text-blue-900'
                                : 'bg-white border-slate-200 text-slate-700'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleRoleCheckpoint(a.fullCode)}
                              className="rounded border-slate-300"
                            />
                            <span>{a.fullCode}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg p-3.5 space-y-2">
                <p className="text-xs font-semibold text-slate-900">
                  Restrict Shift Lanes (Optional — Leave unchecked so worker chooses on shift start)
                </p>
                <div className="flex flex-wrap gap-2">
                  {allLaneCodes.map((l) => {
                    const checked = roleLanes.includes(l.code);
                    return (
                      <label
                        key={l.code}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs border rounded-md cursor-pointer ${
                          checked
                            ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                            : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleRoleLane(l.code)}
                          className="rounded border-slate-300"
                        />
                        <span className="font-mono font-semibold">{l.code}</span>
                        <span>{l.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Governance Flags */}
            <div className="flex flex-wrap items-center gap-5 text-xs text-slate-700 pt-1">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={roleApproveGov} onChange={(e) => setRoleApproveGov(e.target.checked)} />
                <span>Can Approve Gov Worker Docs</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={roleApproveOfficial} onChange={(e) => setRoleApproveOfficial(e.target.checked)} />
                <span>Can Approve Official Gov / Inter-City Docs</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={roleCanDelete} onChange={(e) => setRoleCanDelete(e.target.checked)} />
                <span>Can Delete Records &amp; Transfer Ownership</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={roleInstant} onChange={(e) => setRoleInstant(e.target.checked)} />
                <span>Instant Approval on Created Docs</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
              >
                {editingRoleId ? 'Save Role Changes' : 'Create Civic Role'}
              </button>
            </div>
          </form>

          {/* Existing Roles List */}
          <FindBar
            value={roleFind}
            onChange={setRoleFind}
            placeholder="Find roles by code, name, tool permission, or checkpoint lock..."
            matchCount={filteredRoles.length}
            totalCount={roles.length}
          />

          {filteredRoles.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              No roles match your search.
            </div>
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredRoles.map((r) => (
              <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-mono font-semibold text-blue-700">{r.code}</p>
                    <h4 className="text-sm font-bold text-slate-900 mt-0.5">{r.name}</h4>
                    {r.description && <p className="text-xs text-slate-500 mt-0.5">{r.description}</p>}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => loadRoleIntoForm(r)}
                      className="text-xs text-blue-700 hover:underline cursor-pointer"
                    >
                      Edit
                    </button>
                    {operatorSession?.canDeleteOrTransfer && (
                      <button
                        type="button"
                        onClick={() => void handleDeleteRole(r)}
                        className="text-slate-400 hover:text-red-700 cursor-pointer"
                        title="Delete role"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="text-xs space-y-1.5 pt-2 border-t border-slate-100">
                  <p className="text-slate-600">
                    <strong className="text-slate-800">Tools ({r.allowedTools.length}):</strong>{' '}
                    <span className="font-mono text-[11px]">{r.allowedTools.join(', ')}</span>
                  </p>
                  <p className="text-slate-600">
                    <strong className="text-slate-800">Post / Branch Lock:</strong>{' '}
                    <span className="font-mono text-[11px]">
                      {r.allowedCheckpointCodes.length > 0
                        ? r.allowedCheckpointCodes.join(', ')
                        : 'Unrestricted (or worker assigned post/branch)'}
                    </span>
                  </p>
                  <p className="text-slate-500 text-[11px]">
                    Approvals: {r.canApproveOfficialGov ? 'Official Gov + Local' : r.canApproveGovWorker ? 'Local Only' : 'None'} · Delete/Transfer: {r.canDeleteOrTransfer ? 'Yes' : 'No'}
                  </p>
                </div>
              </div>
            ))}
          </div>
          )}
        </div>
      )}

      {/* GOV BUILDINGS & WORKERS TAB */}
      {tab === 'workers' && hasTool('staff_roles') && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Create Gov Building */}
            <form onSubmit={(e) => void handleAddBuilding(e)} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Building2 className="w-4 h-4 text-blue-700" />
                <span>Add City Gov Doc Management Building (GO)</span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 mb-1">City Area Code</label>
                  <select value={bldArea} onChange={(e) => setBldArea(e.target.value)} className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg">
                    {areas.map((a) => <option key={a.id} value={a.fullCode}>{a.fullCode}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Building Code (e.g. D3)</label>
                  <input type="text" required value={bldCode} onChange={(e) => setBldCode(e.target.value)} className="w-full px-2.5 py-2 text-xs font-mono uppercase border border-slate-300 rounded-lg" />
                </div>
              </div>
              <input type="text" required value={bldName} onChange={(e) => setBldName(e.target.value)} placeholder="Building Name (e.g. MC-01 Doc Management Hall D4)" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <div className="flex items-center gap-4 text-xs text-slate-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={bldInstant} onChange={(e) => setBldInstant(e.target.checked)} />
                  <span>Instant Approval</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={bldIntercity} onChange={(e) => setBldIntercity(e.target.checked)} />
                  <span>Handles Inter-City (IC)</span>
                </label>
              </div>
              <p className="text-[11px] font-mono text-slate-500">
                Generated Prefix: <strong className="text-slate-900">{formatBuildingPrefix(bldArea, bldCode || 'D3')}</strong>
              </p>
              <button type="submit" className="w-full py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer">
                Create Gov Office Building
              </button>
            </form>

            {/* Create Gov Worker (Field Checker WRK-AREA-00028 OR Doc Office Worker AREA-GOV-BLDG-028) */}
            <form onSubmit={(e) => void handleAddWorker(e)} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Users className="w-4 h-4 text-blue-700" />
                <span>Register Gov Worker (Field Checker, Bank Branch Teller, or Doc Office)</span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Worker Type / Rank</label>
                  <select
                    value={wrkRank}
                    onChange={(e) => {
                      const nextRank = e.target.value as StaffRank;
                      setWrkRank(nextRank);
                      if (nextRank === 'Doc Office Worker' || nextRank === 'Gov Worker') {
                        setWrkRoleId('role_gov_clerk');
                        setWrkCheckpoint('');
                      } else if (nextRank === 'Official Gov') {
                        setWrkRoleId('role_official_gov');
                        setWrkCheckpoint('');
                      } else if (nextRank === 'Bank Branch Teller') {
                        const bankRole =
                          roles.find((r) => r.id === 'role_bank_branch') ||
                          roles.find(
                            (r) => r.allowedTools.length === 1 && r.allowedTools[0] === 'bank'
                          );
                        if (bankRole) setWrkRoleId(bankRole.id);
                        setWrkCheckpoint(branches[0]?.branchCode || branches[0]?.docId || '');
                      } else if (nextRank === 'Bank Deposit Checker') {
                        const chkRole =
                          roles.find((r) => r.id === 'role_bank_deposit_checker') ||
                          roles.find(
                            (r) => r.allowedTools.length === 1 && r.allowedTools[0] === 'bank'
                          );
                        if (chkRole) setWrkRoleId(chkRole.id);
                        setWrkCheckpoint(branches[0]?.branchCode || branches[0]?.docId || '');
                      } else if (nextRank === 'Bank Branch Manager') {
                        const mgrRole =
                          roles.find((r) => r.id === 'role_bank_manager') ||
                          roles.find((r) => r.allowedTools.includes('bank') && r.canApproveGovWorker);
                        if (mgrRole) setWrkRoleId(mgrRole.id);
                        setWrkCheckpoint('');
                      } else if (nextRank === 'Station Checker') {
                        setWrkCheckpoint(stations[0]?.code || '');
                      } else if (nextRank === 'City Entry Checker') {
                        setWrkCheckpoint(areas[0]?.fullCode || '');
                      } else {
                        setWrkCheckpoint(allCheckpoints[0]?.code || '');
                      }
                    }}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="Highway Checker">Highway Ticket Checker (WRK-...)</option>
                    <option value="Station Checker">Station Ticket Checker (WRK-...)</option>
                    <option value="City Entry Checker">City Entry Checker (WRK-...)</option>
                    <option value="Bank Branch Teller">Bank Branch Teller (WRK-...)</option>
                    <option value="Bank Deposit Checker">Bank Deposit Checker (WRK-...)</option>
                    <option value="Bank Branch Manager">Bank Branch Manager (WRK-...)</option>
                    <option value="Doc Office Worker">Doc Office Worker (...-GOV-...)</option>
                    <option value="Official Gov">Official Gov Director (...-GOV-...)</option>
                  </select>
                </div>

                {isFieldCheckerRank(wrkRank) || isBankBranchRank(wrkRank) ? (
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">City Area Code</label>
                    <select
                      value={wrkFieldArea}
                      onChange={(e) => setWrkFieldArea(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    >
                      {areas.map((a) => (
                        <option key={a.id} value={a.fullCode}>
                          {a.fullCode} — {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs text-slate-600 mb-1">Gov Doc Office Building</label>
                    <select
                      value={wrkBuildingId}
                      onChange={(e) => setWrkBuildingId(e.target.value)}
                      className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    >
                      {buildings.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.officialMark}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">
                    Worker ID #
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={99999}
                    value={wrkNum}
                    onChange={(e) => setWrkNum(Number(e.target.value))}
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Display Name</label>
                  <input
                    type="text"
                    required
                    value={wrkName}
                    onChange={(e) => setWrkName(e.target.value)}
                    placeholder={
                      wrkRank === 'Bank Branch Teller'
                        ? 'Teller Mina'
                        : wrkRank === 'Bank Deposit Checker'
                        ? 'Checker Kiran'
                        : 'Officer Nora'
                    }
                    className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">MC Username</label>
                  <input
                    type="text"
                    required
                    value={wrkUsername}
                    onChange={(e) => setWrkUsername(e.target.value)}
                    placeholder={
                      wrkRank === 'Bank Branch Teller'
                        ? 'TellerMina'
                        : wrkRank === 'Bank Deposit Checker'
                        ? 'CheckerKiran'
                        : 'CityGate28'
                    }
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <p className="text-[11px] font-mono text-slate-500">
                Generated Login ID:{' '}
                <strong className="text-blue-700">
                  {isFieldCheckerRank(wrkRank) || isBankBranchRank(wrkRank)
                    ? formatFieldWorkerId(wrkFieldArea, wrkNum)
                    : (() => {
                        const b = buildings.find((x) => x.id === wrkBuildingId) || buildings[0];
                        return b ? formatWorkerMark(b.areaCode, b.code, wrkNum) : 'Create Doc Office first';
                      })()}
                </strong>
              </p>

              <CitizenCodeInput
                label="Link Worker's Citizen CZ ID (Optional — Links Job to Citizen)"
                value={wrkLinkedCz}
                onChange={(czId) => setWrkLinkedCz(czId)}
                requireAgentAuth={false}
                placeholder="Type worker's CZ ID or MC username"
              />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Assigned Role</label>
                  <select
                    value={wrkRoleId}
                    onChange={(e) => {
                      const nextRoleId = e.target.value;
                      setWrkRoleId(nextRoleId);
                      const r = roles.find((x) => x.id === nextRoleId);
                      if (r?.allowedCheckpointCodes?.length === 1) {
                        setWrkCheckpoint(r.allowedCheckpointCodes[0]);
                      }
                    }}
                    className="w-full px-2 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">
                    {wrkRank === 'Bank Branch Teller' || wrkRank === 'Bank Deposit Checker'
                      ? 'Assigned Bank Branch'
                      : wrkRank === 'Station Checker'
                      ? 'Assigned Station'
                      : wrkRank === 'City Entry Checker'
                      ? 'Assigned City Border'
                      : 'Assigned Post / Branch'}
                  </label>
                  <select
                    value={wrkCheckpoint}
                    onChange={(e) => setWrkCheckpoint(e.target.value)}
                    className="w-full px-2 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">None / Doc Office</option>
                    <optgroup label="Bank Branches">
                      {branches.map((br) => (
                        <option key={br.id} value={br.branchCode || br.docId}>
                          {br.branchCode || br.docId} ({br.branchName})
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Highway Checkpoints">
                      {allCheckpoints.map((cp) => (
                        <option key={cp.code} value={cp.code}>
                          {cp.code} ({cp.fromAreaCode}→{cp.toAreaCode})
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Train Stations">
                      {stations.map((st) => (
                        <option key={st.id} value={st.code}>
                          {st.code} ({st.areaCode})
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="City Entry Borders">
                      {areas.map((a) => (
                        <option key={a.id} value={a.fullCode}>
                          {a.fullCode} ({a.name})
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">
                    Initial PIN (Optional · Encrypted)
                  </label>
                  <input
                    type="password"
                    value={wrkPin}
                    onChange={(e) => setWrkPin(e.target.value)}
                    placeholder="Optional"
                    autoComplete="new-password"
                    className="w-full px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <button type="submit" className="w-full py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer">
                Add Government Worker
              </button>
            </form>
          </div>

          <FindBar
            value={workerFind}
            onChange={setWorkerFind}
            placeholder="Find workers by mark, WK ID, name, MC username, linked CZ, role, or checkpoint..."
            matchCount={filteredWorkers.length}
            totalCount={workers.length}
          />

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2.5 px-4">Official Worker Mark</th>
                  <th className="py-2.5 px-4">Name &amp; Linked CZ</th>
                  <th className="py-2.5 px-4">Assigned Role</th>
                  <th className="py-2.5 px-4">Assigned Post / Branch</th>
                  <th className="py-2.5 px-4">PIN</th>
                  <th className="py-2.5 px-4 text-right">Job Link</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredWorkers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 px-4 text-center text-slate-400">
                      No government workers match your search.
                    </td>
                  </tr>
                ) : (
                  filteredWorkers.map((w) => {
                  const roleObj = roles.find((r) => r.id === w.roleId);
                  const isEd = editingWorkerId === w.id;
                  return (
                    <tr key={w.id}>
                      <td className="py-2.5 px-4 font-mono font-semibold text-blue-700">{w.officialMark}</td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-900">
                          {w.name} <span className="font-mono text-slate-500">· {w.username}</span>
                        </div>
                        {isEd ? (
                          <div className="mt-1.5 max-w-xs">
                            <CitizenCodeInput
                              label=""
                              value={editWrkCz}
                              onChange={(czId) => setEditWrkCz(czId)}
                              requireAgentAuth={false}
                              placeholder="Linked CZ ID..."
                            />
                          </div>
                        ) : (
                          <div className="font-mono text-[11px] text-slate-500">
                            CZ: {w.linkedCitizenDocId || 'Not linked'}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4">
                        {isEd ? (
                          <select
                            value={editWrkRoleId}
                            onChange={(e) => setEditWrkRoleId(e.target.value)}
                            className="px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                          >
                            {roles.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span className="font-medium text-slate-800">
                            {roleObj ? roleObj.name : w.rank}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-600">
                        {isEd ? (
                          <select
                            value={editWrkCheckpoint}
                            onChange={(e) => setEditWrkCheckpoint(e.target.value)}
                            className="px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                          >
                            <option value="">Unassigned</option>
                            <optgroup label="Bank Branches">
                              {branches.map((br) => (
                                <option key={br.id} value={br.branchCode || br.docId}>
                                  {br.branchCode || br.docId}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="Highway Checkpoints">
                              {allCheckpoints.map((cp) => (
                                <option key={cp.code} value={cp.code}>
                                  {cp.code}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="Train Stations">
                              {stations.map((st) => (
                                <option key={st.id} value={st.code}>
                                  {st.code}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="City Entry Borders">
                              {areas.map((a) => (
                                <option key={a.id} value={a.fullCode}>
                                  {a.fullCode}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                        ) : (
                          w.assignedCheckpointCode || '—'
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-xs">
                        {w.pinHash || w.accessPin ? (
                          <div className="flex items-center gap-2">
                            <span className="text-emerald-700 font-medium">PIN Set (Hidden)</span>
                            {operatorSession?.canDeleteOrTransfer && (
                              <button
                                type="button"
                                onClick={() => void handleResetWorkerPin(w)}
                                className="text-[11px] text-slate-500 hover:text-red-700 underline cursor-pointer"
                              >
                                Reset
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">Not Set</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {isEd ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleSaveWorkerEdit(w)}
                              className="px-2.5 py-1 text-[11px] font-medium text-white bg-blue-700 rounded cursor-pointer"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingWorkerId(null)}
                              className="text-[11px] text-slate-500 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingWorkerId(w.id);
                              setEditWrkCz(w.linkedCitizenDocId || '');
                              setEditWrkRoleId(w.roleId || roles[0]?.id || '');
                              setEditWrkCheckpoint(w.assignedCheckpointCode || '');
                            }}
                            className="inline-flex items-center gap-1 text-blue-700 hover:underline cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>Edit Link</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* AGENT SHOPS & 5% COMMISSION TAB */}
      {tab === 'shops' && hasTool('shops') && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form onSubmit={(e) => void handleAddShop(e)} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Store className="w-4 h-4 text-blue-700" />
                <span>Register Agent Shop (5% Sales Commission)</span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <select value={shpArea} onChange={(e) => setShpArea(e.target.value)} className="px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg">
                  {areas.map((a) => <option key={a.id} value={a.fullCode}>{a.fullCode}</option>)}
                </select>
                <input type="text" required value={shpCode} onChange={(e) => setShpCode(e.target.value)} placeholder="Custom Shop Code (e.g. ATS)" className="px-2.5 py-2 text-xs font-mono uppercase border border-slate-300 rounded-lg" />
              </div>
              <input type="text" required value={shpName} onChange={(e) => setShpName(e.target.value)} placeholder="Shop Name" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              <CitizenCodeInput
                label="Shop Owner CZ ID (for Commission Payouts)"
                value={shpOwnerCz}
                onChange={(czId) => setShpOwnerCz(czId)}
                requireAgentAuth={false}
                required
              />
              <button type="submit" disabled={!shpOwnerCz} className="w-full py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-40 cursor-pointer">
                Register Agent Shop
              </button>
            </form>

            <form onSubmit={(e) => void handleAddSeller(e)} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Authorize Seller ID in Shop (Only Sellers with ID Can Issue Docs)
              </h3>
              <select value={sellerShopId} onChange={(e) => setSellerShopId(e.target.value)} className="w-full px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg">
                {shops.map((s) => <option key={s.id} value={s.id}>{s.officialMark} — {s.name}</option>)}
              </select>
              <div className="grid grid-cols-3 gap-2">
                <input type="text" required value={sellerNum} onChange={(e) => setSellerNum(e.target.value)} placeholder="Seller # (02)" className="px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                <input type="text" required value={sellerUsername} onChange={(e) => setSellerUsername(e.target.value)} placeholder="MC Username" className="px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
                <input type="password" value={sellerPin} onChange={(e) => setSellerPin(e.target.value)} placeholder="Optional PIN" autoComplete="new-password" className="px-2.5 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              </div>
              <CitizenCodeInput
                label="Seller Linked Citizen CZ (Optional)"
                value={sellerLinkedCz}
                onChange={(czId) => setSellerLinkedCz(czId)}
                requireAgentAuth={false}
                placeholder="Type seller CZ ID..."
              />
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Assigned Agent Role</label>
                <select value={sellerRoleId} onChange={(e) => setSellerRoleId(e.target.value)} className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg">
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} ({r.code})
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className="w-full py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer">
                Add Authorized Seller ID
              </button>
            </form>
          </div>

          <div className="space-y-4">
            <FindBar
              value={shopFind}
              onChange={setShopFind}
              placeholder="Find agent shops or sellers by SH ID, shop mark, name, owner CZ, or seller username..."
              matchCount={filteredShops.length}
              totalCount={shops.length}
            />
            {filteredShops.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                No agent shops or sellers match your search.
              </div>
            ) : (
              filteredShops.map((shop) => {
              const unpaid = Math.max(
                0,
                (shop.commissionEarnedIon ?? 0) - (shop.commissionPaidIon ?? 0)
              );
              const cashOwed = Math.max(
                0,
                (shop.cashCollectedIon ?? 0) - (shop.cashRemittedIon ?? 0)
              );
              const isSettlingOpen = settlingShopId === shop.id;
              return (
                <div key={shop.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="text-xs font-mono font-semibold text-blue-700">
                        {shop.officialMark} · Owner {shop.ownerCitizenDocId} · 5% Commission
                      </p>
                      <h3 className="text-base font-bold text-slate-900">{shop.name}</h3>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="text-right text-xs font-mono">
                        <p className="text-slate-500">
                          Cash Owed: <strong className="text-amber-700">{cashOwed} ION</strong> · Online: {shop.onlineSalesIon ?? 0} ION
                        </p>
                        <p className="text-slate-500">
                          5% Comm Earned: {shop.commissionEarnedIon ?? 0} ION · Paid: {shop.commissionPaidIon ?? 0} ION
                        </p>
                        <p className="font-semibold text-emerald-700">
                          Unpaid Commission: {unpaid} ION ({ionToEmr(unpaid, emrPerIon)} EMR)
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSettlingShopId(isSettlingOpen ? null : shop.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
                          isSettlingOpen
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-blue-50 text-blue-800 border-blue-200 hover:bg-blue-100'
                        }`}
                      >
                        <Scale className="w-3.5 h-3.5" />
                        <span>{isSettlingOpen ? 'Hide Settlement Desk' : 'Cash & Commission Desk'}</span>
                      </button>
                      {unpaid > 0 && (
                        <button
                          type="button"
                          onClick={() => void handlePayoutCommission(shop)}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
                        >
                          Payout to Owner BK
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2 border-t border-slate-100">
                    {(shop.sellers || []).map((sl) => {
                      const slRole = roles.find((r) => r.id === sl.roleId);
                      return (
                        <div key={sl.officialMark} className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs font-mono">
                          <p className="font-semibold text-slate-900">{sl.officialMark}</p>
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <p className="text-slate-600 truncate">
                              {sl.username} ·{' '}
                              <span className={sl.pinHash || sl.accessPin ? 'text-emerald-700 font-sans font-medium' : 'text-slate-400 font-sans'}>
                                {sl.pinHash || sl.accessPin ? 'PIN Protected' : 'No PIN Set'}
                              </span>
                            </p>
                            {(sl.pinHash || sl.accessPin) && operatorSession?.canDeleteOrTransfer && (
                              <button
                                type="button"
                                onClick={() => void handleResetSellerPin(shop, sl.officialMark)}
                                className="text-[11px] font-sans text-slate-500 hover:text-red-700 underline cursor-pointer shrink-0"
                              >
                                Reset PIN
                              </button>
                            )}
                          </div>
                          <p className="text-[11px] font-sans text-slate-500 mt-0.5">
                            Role: {slRole?.name || 'Agent Seller'}
                            {sl.linkedCitizenDocId ? ` · CZ ${sl.linkedCitizenDocId}` : ''}
                          </p>
                        </div>
                      );
                    })}
                  </div>

                  {isSettlingOpen && (
                    <div className="pt-4 border-t border-slate-200">
                      <AgentSettlementView compactShopId={shop.id} />
                    </div>
                  )}
                </div>
              );
            })
            )}
          </div>
        </div>
      )}

      {/* EXCHANGE RATE, ADMIN LOCK, MAP TERRAIN UPLOAD & BACKUP SETTINGS TAB */}
      {tab === 'settings' && hasTool('settings') && (
        <div className="space-y-6">
          {/* Admin Panel Cloud Map Terrain Upload (Cloudinary + Firestore /gallery) */}
          <div className="bg-white border border-emerald-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Cloud className="w-4 h-4 text-emerald-700" />
                <span>Admin Panel — Cloud Map Terrain Upload (Cloudinary)</span>
              </div>
              <span className="text-[11px] font-mono text-emerald-800">
                Preset: Mc-gov-sys · Syncs to World Map
              </span>
            </div>
            <TerrainUploadStudio compact />
          </div>

          {/* Admin Panel Lock Passcode Control */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Lock className="w-4 h-4 text-blue-700" />
                <span>Admin Panel Lock Passcode</span>
              </div>
              <span className="text-xs font-mono text-emerald-700">
                {adminLockConfigured ? 'Locked (Encrypted Passcode Active)' : 'Not Yet Configured'}
              </span>
            </div>

            {isRegistryOwner ? (
              <form
                onSubmit={(e) => void handleUpdateAdminLock(e)}
                className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
              >
                {adminLockConfigured && (
                  <div>
                    <label className="block text-xs text-slate-700 mb-1">Current Admin Passcode</label>
                    <input
                      type="password"
                      required
                      value={adminCurrentPass}
                      onChange={(e) => setAdminCurrentPass(e.target.value)}
                      autoComplete="current-password"
                      placeholder="Current passcode"
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-xs text-slate-700 mb-1">
                    {adminLockConfigured ? 'New Admin Passcode' : 'Set Admin Passcode (min 6 chars)'}
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={adminNewPass}
                    onChange={(e) => setAdminNewPass(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Private passcode"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-700 mb-1">Confirm Passcode</label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={adminConfirmPass}
                    onChange={(e) => setAdminConfirmPass(e.target.value)}
                    autoComplete="new-password"
                    placeholder="Re-enter passcode"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  disabled={adminPassBusy}
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  {adminPassBusy
                    ? 'Encrypting...'
                    : adminLockConfigured
                    ? 'Rotate Admin Lock Passcode'
                    : 'Activate Admin Panel Lock'}
                </button>
                {adminPassError && (
                  <p className="md:col-span-4 text-xs text-red-700">{adminPassError}</p>
                )}
              </form>
            ) : (
              <p className="text-xs text-slate-500">
                The Admin Panel Lock Passcode is encrypted and can only be initialized or rotated by the Registry Owner account.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Settings className="w-4 h-4 text-blue-700" />
              <span>Registry Name &amp; Live Mat ↔ Emerald Exchange Rate</span>
            </div>
            <div>
              <label className="block text-xs text-slate-700 mb-1">Government / Registry Title</label>
              <input
                type="text"
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-700 mb-1">
                Exchange Rate: 1 ION (Iron) = X Emeralds (EMR)
              </label>
              <input
                type="number"
                step="0.1"
                min="0.1"
                value={rateInput}
                onChange={(e) => setRateInput(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
              />
              <p className="text-[11px] font-mono text-slate-500 mt-1">
                1 GOL = {(Number(rateInput || 1) * 10).toFixed(1)} EMR · 1 DIA ={' '}
                {(Number(rateInput || 1) * 100).toFixed(1)} EMR · 1 NET ={' '}
                {(Number(rateInput || 1) * 1000).toFixed(1)} EMR
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                void updateRegistrySettings({
                  name: regName.trim() || 'Federal Civic Registry',
                  emrPerIon: Math.max(0.1, Number(rateInput) || 1),
                })
              }
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
            >
              Save Exchange Rate &amp; Title
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Firebase Cloud Snapshot Export / Import &amp; Starter Seed
            </h3>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={handleDownloadJson}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export JSON Backup</span>
              </button>
              <button
                type="button"
                onClick={() => void seedStarterWorld()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 cursor-pointer"
              >
                <span>Load / Reset Marcus &amp; Briani Starter Seed</span>
              </button>
            </div>
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <label className="block text-xs text-slate-600">Import Registry JSON</label>
              <textarea
                rows={4}
                value={importJsonText}
                onChange={(e) => setImportJsonText(e.target.value)}
                placeholder="Paste exported JSON snapshot here..."
                className="w-full p-2.5 text-xs font-mono border border-slate-300 rounded-lg"
              />
              <button
                type="button"
                onClick={() => void handleImportJson()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Import Snapshot to Firestore</span>
              </button>
            </div>
          </div>
          </div>
        </div>
      )}
    </div>
  );
}
