import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Calculator,
  ClipboardCheck,
  Compass,
  CreditCard,
  FileSearch,
  KeyRound,
  Landmark,
  LayoutDashboard,
  LogOut,
  Map,
  Menu,
  Route,
  Scale,
  ScanLine,
  Search,
  Store,
  TrainFront,
  Users,
  X,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { formatMat, ionToEmr, matToIon } from '../lib/currency';
import { WorkerVipLaneView } from './WorkerVipLaneView';
import { RoutePlannerView } from './RoutePlannerView';
import { CitizensAndBansView } from './CitizensAndBansView';
import { PlotMapperView } from './PlotMapperView';
import { TransitAndTerritoriesView } from './TransitAndTerritoriesView';
import { PassesPostpaidMembershipView } from './PassesPostpaidMembershipView';
import { GovStaffAndQueueView } from './GovStaffAndQueueView';
import { CivicBankView } from './CivicBankView';
import { MerchantHubView } from './MerchantHubView';
import { BankRequestsAlertsView } from './BankRequestsAlertsView';
import { UniversalDocSearchView } from './UniversalDocSearchView';
import { AgentSettlementView } from './AgentSettlementView';
import { PWAInstallButton } from './InstallAppsHub';
import { WorldMapView } from './WorldMapView';
import { MoneyItemCalculatorPanel } from './MoneyItemCalculatorPanel';

type GovTab =
  | 'overview'
  | 'doc_search'
  | 'vip_lane'
  | 'routes'
  | 'world_map'
  | 'citizens'
  | 'plots'
  | 'transit'
  | 'passes'
  | 'queue_staff'
  | 'agent_settlements'
  | 'bank'
  | 'calculator'
  | 'merchants'
  | 'requests_alerts';

export function GovToolsPortal() {
  const {
    registry,
    operatorSession,
    hasTool,
    territories,
    citizens,
    plots,
    railLines,
    highways,
    passes,
    approvals,
    bankAccounts,
    bankRequests,
    bankAlerts,
    taxBills,
    staff,
    changeOwnOperatorPin,
    signOutOperator,
  } = useCivic();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [headerDocQuery, setHeaderDocQuery] = useState('');
  const [activeDocSearchQuery, setActiveDocSearchQuery] = useState('');

  // Self-service Change My PIN modal
  const [showPinModal, setShowPinModal] = useState(false);
  const [curPin, setCurPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinBusy, setPinBusy] = useState(false);

  // Quick Currency Converter on Overview
  const [cNet, setCNet] = useState(1);
  const [cDia, setCDia] = useState(2);
  const [cGol, setCGol] = useState(5);
  const [cIon, setCIon] = useState(0);

  const pendingCount = approvals.filter((a) => a.status === 'Pending').length;
  const bankReqAlertCount =
    bankRequests.filter((r) => r.requestType === 'BranchTransfer' && r.status === 'Pending')
      .length + bankAlerts.filter((a) => !a.read && a.severity === 'high').length;

  // Strictly obey role allowedTools — workers ONLY see tools explicitly granted to their role and nothing else
  const canUseUniversalDocSearch = Boolean(operatorSession && hasTool('doc_search'));

  const currentStaffHasPin = useMemo(() => {
    if (!operatorSession) return false;
    if (operatorSession.type === 'worker') {
      const w = staff.find(
        (s) =>
          s.kind === 'worker' &&
          (s.id === operatorSession.staffId ||
            s.officialMark.toLowerCase() === operatorSession.officialMark.toLowerCase())
      );
      return Boolean(w?.pinHash || w?.accessPin);
    }
    const shop = staff.find((s) => s.kind === 'shop' && s.id === operatorSession.shopId);
    const seller = (shop?.sellers || []).find(
      (sl) => sl.officialMark.toLowerCase() === operatorSession.officialMark.toLowerCase()
    );
    return Boolean(seller?.pinHash || seller?.accessPin);
  }, [operatorSession, staff]);

  const canChangeOwnPin = Boolean(
    operatorSession && operatorSession.staffId !== 'bootstrap_admin'
  );

  const handleSaveOwnPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError('');
    if (newPin.trim().length < 4) {
      setPinError('PIN must be at least 4 characters.');
      return;
    }
    if (newPin !== confirmPin) {
      setPinError('New PIN and confirmation do not match.');
      return;
    }
    setPinBusy(true);
    try {
      const res = await changeOwnOperatorPin(currentStaffHasPin ? curPin : '', newPin);
      if (!res.ok) {
        setPinError(res.error || 'Could not update PIN.');
        return;
      }
      setCurPin('');
      setNewPin('');
      setConfirmPin('');
      setShowPinModal(false);
    } finally {
      setPinBusy(false);
    }
  };

  const groups = useMemo(() => {
    if (!operatorSession) return [];
    const allGroups: {
      heading: string;
      items: {
        id: GovTab;
        label: string;
        icon: React.ComponentType<{ className?: string }>;
        count?: number;
        allowed: boolean;
      }[];
    }[] = [
      {
        heading: 'Operations',
        items: [
          { id: 'overview', label: 'Gov Overview', icon: LayoutDashboard, allowed: hasTool('overview') },
          { id: 'doc_search', label: 'Universal Doc Search', icon: FileSearch, allowed: canUseUniversalDocSearch },
          {
            id: 'vip_lane',
            label:
              operatorSession.rank === 'Station Checker'
                ? 'Station Ticket Checker'
                : operatorSession.rank === 'City Entry Checker'
                ? 'City Entry Checker'
                : operatorSession.rank === 'Highway Checker' || operatorSession.rank === 'Checkpoint Worker'
                ? 'Highway Ticket Checker'
                : 'Ticket & Entry Checker',
            icon: ScanLine,
            allowed: hasTool('vip_lane'),
          },
          { id: 'routes', label: 'Route & Fare Planner', icon: Route, allowed: hasTool('routes') },
        ],
      },
      {
        heading: 'Civic & Transit',
        items: [
          { id: 'citizens', label: 'CZ Maker & Citizens', icon: Users, allowed: hasTool('citizens') },
          { id: 'plots', label: 'Plots & X/Y/Z Mapper', icon: Map, allowed: hasTool('plots') },
          {
            id: 'world_map',
            label: 'World Map & Atlas',
            icon: Compass,
            allowed:
              hasTool('overview') ||
              hasTool('plots') ||
              hasTool('transit') ||
              hasTool('routes'),
          },
          { id: 'transit', label: 'Transit & Territories', icon: TrainFront, allowed: hasTool('transit') },
          { id: 'passes', label: 'Passes, PP & Memberships', icon: CreditCard, allowed: hasTool('passes') },
        ],
      },
      {
        heading: 'Governance & Finance',
        items: [
          {
            id: 'queue_staff',
            label: 'Roles, Approvals & Staff',
            icon: ClipboardCheck,
            count: hasTool('approvals') && pendingCount > 0 ? pendingCount : undefined,
            allowed:
              hasTool('approvals') ||
              hasTool('staff_roles') ||
              hasTool('shops') ||
              hasTool('settings'),
          },
          {
            id: 'agent_settlements',
            label: 'Agent POS & Settlements',
            icon: Scale,
            allowed:
              operatorSession.type === 'agent' ||
              hasTool('shops') ||
              hasTool('bank'),
          },
          {
            id: 'bank',
            label:
              hasTool('bank') && !hasTool('taxes')
                ? 'Bank Branch Counter'
                : 'Civic Bank & Taxes',
            icon: Landmark,
            allowed: hasTool('bank') || hasTool('taxes'),
          },
          {
            id: 'calculator',
            label: 'Money ↔ Items Calc',
            icon: Calculator,
            allowed: hasTool('bank') || hasTool('taxes') || hasTool('overview') || operatorSession.type === 'agent',
          },
          {
            id: 'merchants',
            label: 'Merchants & Business Tax',
            icon: Store,
            allowed: hasTool('bank') || hasTool('taxes'),
          },
          {
            id: 'requests_alerts',
            label: 'Requests & Alerts',
            icon: Bell,
            count: bankReqAlertCount > 0 ? bankReqAlertCount : undefined,
            allowed: hasTool('bank') || hasTool('approvals'),
          },
        ],
      },
    ];

    return allGroups
      .map((g) => ({ ...g, items: g.items.filter((i) => i.allowed) }))
      .filter((g) => g.items.length > 0);
  }, [operatorSession, hasTool, canUseUniversalDocSearch, pendingCount, bankReqAlertCount]);

  const permittedTabIds = useMemo(
    () => groups.flatMap((g) => g.items.map((i) => i.id)),
    [groups]
  );

  const [tab, setTab] = useState<GovTab>(permittedTabIds[0] || 'vip_lane');

  // Keep active tab strictly inside permitted tools (even if role changes live!)
  useEffect(() => {
    if (permittedTabIds.length > 0 && !permittedTabIds.includes(tab)) {
      setTab(permittedTabIds[0]);
    }
  }, [permittedTabIds, tab]);

  if (!operatorSession) return null;

  const emrPerIon = registry?.emrPerIon ?? 1;
  const convIon = matToIon({ net: cNet, dia: cDia, gol: cGol, ion: cIon });

  const activeTitle =
    groups.flatMap((g) => g.items).find((i) => i.id === tab)?.label || 'Government Tools';

  const SidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200">
      <div className="px-5 py-4 border-b border-slate-200">
        <p className="font-display text-base font-bold text-slate-900 truncate">
          {registry?.name || 'Federal Civic Registry'}
        </p>
        <p className="text-xs font-mono text-blue-700 mt-0.5 truncate">
          {operatorSession.officialMark}
        </p>
        <p className="text-[11px] font-medium text-slate-700 truncate mt-0.5">
          {operatorSession.roleName || operatorSession.rank}
        </p>
        <p className="text-[11px] font-mono text-slate-500 truncate">
          {operatorSession.username}
          {operatorSession.linkedCitizenDocId ? ` · ${operatorSession.linkedCitizenDocId}` : ''}
        </p>
      </div>

      <nav className="flex-1 p-3 space-y-4 overflow-y-auto">
        {groups.map((group) => (
          <div key={group.heading} className="space-y-1">
            <p className="px-3 text-[11px] font-medium text-slate-400">{group.heading}</p>
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    setTab(item.id);
                    setMobileOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-blue-50 text-blue-800'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? 'text-blue-700' : 'text-slate-400'
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.count !== undefined && (
                    <span className="font-mono text-[11px] font-semibold text-amber-700">
                      {item.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-slate-200 space-y-1">
        {canChangeOwnPin && (
          <button
            type="button"
            onClick={() => {
              setPinError('');
              setShowPinModal(true);
              setMobileOpen(false);
            }}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <KeyRound className="w-4 h-4" />
            <span>{currentStaffHasPin ? 'Change My PIN' : 'Set My Private PIN'}</span>
          </button>
        )}
        <button
          onClick={signOutOperator}
          className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
        >
          <LogOut className="w-4 h-4" />
          <span>Exit to CZ Sign-In</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div className="w-64 h-full">{SidebarContent}</div>
          <div
            className="flex-1 bg-slate-900/30"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex items-center justify-between gap-3 sticky top-0 z-20 pt-safe">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={() => setMobileOpen((v) => !v)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
              aria-label="Toggle menu"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <div className="text-xs text-slate-500 truncate">
              <span className="hidden sm:inline">{operatorSession.roleName || 'Government Tools'}</span>
              <span className="hidden sm:inline mx-2">/</span>
              <span className="font-semibold text-slate-900">{activeTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {canUseUniversalDocSearch && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setActiveDocSearchQuery(headerDocQuery.trim());
                  setTab('doc_search');
                }}
                className="hidden md:flex items-center relative w-52 lg:w-64"
              >
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={headerDocQuery}
                  onChange={(e) => setHeaderDocQuery(e.target.value)}
                  placeholder="Jump to Doc ID (CZ, HW, PL, BK...)"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full pl-8 pr-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-lg text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700/15 focus:border-blue-700"
                />
              </form>
            )}
            <span className="hidden xl:inline text-xs font-mono text-slate-600 tabular-nums">
              1 ION = {emrPerIon} EMR
            </span>
            <PWAInstallButton compact />
            {hasTool('citizens') && (
              <button
                onClick={() => setTab('citizens')}
                className="hidden sm:inline-flex px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                New CZ ID
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-8 max-w-6xl w-full mx-auto">
          {permittedTabIds.length === 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-900">
                No Tools Assigned to Your Role
              </p>
              <p className="text-xs text-slate-500">
                Ask an Official Gov Director to grant tool permissions to your role ({operatorSession.roleName}).
              </p>
            </div>
          )}

          {tab === 'overview' && hasTool('overview') && (
            <div className="space-y-6">
              <div>
                <h1 className="text-2xl font-bold text-slate-900 tracking-tight">
                  Government Operations Overview
                </h1>
                <p className="text-sm text-slate-600 mt-1">
                  Active Operator Stamp:{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {operatorSession.officialMark}
                  </span>{' '}
                  · Role: <strong className="text-slate-900">{operatorSession.roleName}</strong>
                  {operatorSession.linkedCitizenDocId && (
                    <span className="font-mono text-slate-500">
                      {' '}· Linked CZ: {operatorSession.linkedCitizenDocId}
                    </span>
                  )}
                </p>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Registered Citizens (CZ)</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {citizens.length}
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {territories.filter((t) => t.kind === 'city' || t.kind === 'special').length} active areas
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Pending Approvals</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
                    {pendingCount}
                  </p>
                  {hasTool('approvals') && (
                    <button
                      onClick={() => setTab('queue_staff')}
                      className="text-[11px] text-blue-700 hover:underline mt-0.5 cursor-pointer"
                    >
                      Open approval queue →
                    </button>
                  )}
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Transit Infrastructure</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {railLines.length} lines · {highways.length} HW
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {railLines.filter((l) => l.status === 'Active').length} active ·{' '}
                    {railLines.filter((l) => l.status === 'Digging').length} digging
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Civic Bank Holdings</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                    {bankAccounts
                      .reduce((s, b) => s + (b.emeraldBalance ?? 0), 0)
                      .toLocaleString()}{' '}
                    EMR
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {plots.length} plots · {passes.length} passes · {taxBills.length} taxes
                  </p>
                </div>
              </div>

              {/* Dual Currency Live Calculator */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Dual Currency Calculator — Mat (NET/DIA/GOL/ION) ↔ Emerald (EMR)
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      1 NET = 10 DIA = 100 GOL = 1,000 ION · Live Server Rate: 1 ION = {emrPerIon} EMR
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 items-end">
                  <div>
                    <label className="block text-[11px] font-mono text-slate-500 mb-1">NET (×1000)</label>
                    <input type="number" min={0} value={cNet} onChange={(e) => setCNet(Number(e.target.value))} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-mono text-slate-500 mb-1">DIA (×100)</label>
                    <input type="number" min={0} value={cDia} onChange={(e) => setCDia(Number(e.target.value))} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-mono text-slate-500 mb-1">GOL (×10)</label>
                    <input type="number" min={0} value={cGol} onChange={(e) => setCGol(Number(e.target.value))} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-[11px] font-mono text-slate-500 mb-1">ION (×1)</label>
                    <input type="number" min={0} value={cIon} onChange={(e) => setCIon(Number(e.target.value))} className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
                  </div>
                  <div className="col-span-2 bg-slate-50 border border-slate-200 rounded-lg p-2.5 font-mono tabular-nums">
                    <div className="text-xs text-slate-500">Normalized Equivalent</div>
                    <div className="text-sm font-bold text-slate-900">{formatMat(convIon)}</div>
                    <div className="text-xs font-semibold text-emerald-700">
                      {ionToEmr(convIon, emrPerIon).toLocaleString()} EMR ({convIon.toLocaleString()} ION)
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'doc_search' && canUseUniversalDocSearch && (
            <UniversalDocSearchView
              initialQuery={activeDocSearchQuery}
              onNavigateTab={(target) => setTab(target)}
            />
          )}
          {tab === 'vip_lane' && hasTool('vip_lane') && <WorkerVipLaneView />}
          {tab === 'routes' && hasTool('routes') && <RoutePlannerView />}
          {tab === 'citizens' && hasTool('citizens') && <CitizensAndBansView />}
          {tab === 'plots' && hasTool('plots') && <PlotMapperView />}
          {tab === 'world_map' &&
            (hasTool('overview') ||
              hasTool('plots') ||
              hasTool('transit') ||
              hasTool('routes')) && (
              <WorldMapView canEdit={hasTool('plots') || hasTool('transit') || hasTool('overview')} />
            )}
          {tab === 'transit' && hasTool('transit') && <TransitAndTerritoriesView />}
          {tab === 'passes' && hasTool('passes') && <PassesPostpaidMembershipView />}
          {tab === 'queue_staff' &&
            (hasTool('approvals') ||
              hasTool('staff_roles') ||
              hasTool('shops') ||
              hasTool('settings')) && <GovStaffAndQueueView />}
          {tab === 'agent_settlements' &&
            (operatorSession.type === 'agent' || hasTool('shops') || hasTool('bank')) && (
              <AgentSettlementView />
            )}
          {tab === 'bank' && (hasTool('bank') || hasTool('taxes')) && (
            <CivicBankView isGovMode />
          )}
          {tab === 'calculator' && <MoneyItemCalculatorPanel emrPerIon={emrPerIon} />}
          {tab === 'merchants' && (hasTool('bank') || hasTool('taxes')) && (
            <MerchantHubView />
          )}
          {tab === 'requests_alerts' && (hasTool('bank') || hasTool('approvals')) && (
            <BankRequestsAlertsView isGovMode />
          )}
        </main>
      </div>

      {/* Self-Service Worker / Agent PIN Change Modal */}
      {showPinModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-blue-700" />
                <h3 className="text-sm font-bold text-slate-900">
                  {currentStaffHasPin ? 'Change My Personal PIN' : 'Set Personal Access PIN'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPinModal(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Close PIN modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Account <span className="font-mono font-semibold text-slate-900">{operatorSession.officialMark}</span>. Your PIN is one-way encrypted and cannot be seen by anyone.
            </p>
            <form onSubmit={(e) => void handleSaveOwnPin(e)} className="space-y-3">
              {currentStaffHasPin && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Current PIN
                  </label>
                  <input
                    type="password"
                    required
                    value={curPin}
                    onChange={(e) => setCurPin(e.target.value)}
                    autoComplete="current-password"
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  New PIN (min 4 characters)
                </label>
                <input
                  type="password"
                  required
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  autoComplete="new-password"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Confirm New PIN
                </label>
                <input
                  type="password"
                  required
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value)}
                  autoComplete="new-password"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
                />
              </div>
              {pinError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {pinError}
                </p>
              )}
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowPinModal(false)}
                  className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={pinBusy}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
                >
                  {pinBusy ? 'Saving...' : 'Save Private PIN'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Role-Aware Mobile Bottom Navigation Bar for Gov Worker App */}
      {permittedTabIds.length > 0 && (
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 pb-safe">
          <div className="flex items-stretch justify-around h-14">
            {groups
              .flatMap((g) => g.items)
              .slice(0, 4)
              .map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-medium cursor-pointer ${
                      active ? 'text-blue-700' : 'text-slate-500'
                    }`}
                  >
                    <div className="relative">
                      <Icon className="w-5 h-5" />
                      {item.count !== undefined && (
                        <span className="absolute -top-1 -right-2 min-w-4 h-4 px-1 rounded-full bg-amber-600 text-white text-[10px] font-mono font-bold flex items-center justify-center">
                          {item.count}
                        </span>
                      )}
                    </div>
                    <span className="truncate max-w-full">{item.label.split(' ')[0]}</span>
                  </button>
                );
              })}
            {permittedTabIds.length > 4 && (
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <Menu className="w-5 h-5" />
                <span>More</span>
              </button>
            )}
          </div>
        </nav>
      )}
    </div>
  );
}
