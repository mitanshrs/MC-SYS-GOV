import React, { useEffect, useMemo, useState } from 'react';
import {
  ClipboardCheck,
  CreditCard,
  FileSearch,
  Landmark,
  LayoutDashboard,
  LogOut,
  Map,
  Menu,
  Route,
  ScanLine,
  Search,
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
import { UniversalDocSearchView } from './UniversalDocSearchView';

type GovTab =
  | 'overview'
  | 'doc_search'
  | 'vip_lane'
  | 'routes'
  | 'citizens'
  | 'plots'
  | 'transit'
  | 'passes'
  | 'queue_staff'
  | 'bank';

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
    taxBills,
    signOutOperator,
  } = useCivic();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [headerDocQuery, setHeaderDocQuery] = useState('');
  const [activeDocSearchQuery, setActiveDocSearchQuery] = useState('');

  // Quick Currency Converter on Overview
  const [cNet, setCNet] = useState(1);
  const [cDia, setCDia] = useState(2);
  const [cGol, setCGol] = useState(5);
  const [cIon, setCIon] = useState(0);

  const pendingCount = approvals.filter((a) => a.status === 'Pending').length;

  // Admin / Management / City Office workers (plus any custom role explicitly granted 'doc_search')
  // Strictly excluded for Checkpoint-only workers and Agent Sellers unless explicitly granted
  const canUseUniversalDocSearch = Boolean(
    operatorSession &&
      (hasTool('doc_search') ||
        (operatorSession.type === 'worker' &&
          (operatorSession.canApproveOfficialGov ||
            operatorSession.canApproveGovWorker ||
            hasTool('staff_roles'))))
  );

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
            id: 'bank',
            label: 'Civic Bank & Taxes',
            icon: Landmark,
            allowed: hasTool('bank') || hasTool('taxes'),
          },
        ],
      },
    ];

    return allGroups
      .map((g) => ({ ...g, items: g.items.filter((i) => i.allowed) }))
      .filter((g) => g.items.length > 0);
  }, [operatorSession, hasTool, canUseUniversalDocSearch, pendingCount]);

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

      <div className="p-3 border-t border-slate-200">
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
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen((v) => !v)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
              aria-label="Toggle menu"
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
            <div className="text-xs text-slate-500 truncate">
              <span>{operatorSession.roleName || 'Government Tools'}</span>
              <span className="mx-2">/</span>
              <span className="font-semibold text-slate-900">{activeTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {canUseUniversalDocSearch && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setActiveDocSearchQuery(headerDocQuery.trim());
                  setTab('doc_search');
                }}
                className="hidden sm:flex items-center relative w-56 md:w-72"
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
            {hasTool('citizens') && (
              <button
                onClick={() => setTab('citizens')}
                className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                New CZ ID
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-6 max-w-6xl w-full mx-auto">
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
          {tab === 'transit' && hasTool('transit') && <TransitAndTerritoriesView />}
          {tab === 'passes' && hasTool('passes') && <PassesPostpaidMembershipView />}
          {tab === 'queue_staff' &&
            (hasTool('approvals') ||
              hasTool('staff_roles') ||
              hasTool('shops') ||
              hasTool('settings')) && <GovStaffAndQueueView />}
          {tab === 'bank' && (hasTool('bank') || hasTool('taxes')) && (
            <CivicBankView isGovMode />
          )}
        </main>
      </div>
    </div>
  );
}
