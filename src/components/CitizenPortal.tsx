import React, { useMemo, useState } from 'react';
import {
  Ban,
  Building2,
  Copy,
  CreditCard,
  KeyRound,
  Landmark,
  LogOut,
  Map,
  Menu,
  Route,
  UserCheck,
  X,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { DualCurrencyDisplay, ProvenanceStamp } from './ProvenanceFooter';
import { PlotMapperView } from './PlotMapperView';
import { RoutePlannerView } from './RoutePlannerView';
import { PassesPostpaidMembershipView } from './PassesPostpaidMembershipView';
import { CivicBankView } from './CivicBankView';
import { FindBar } from './FindBar';

type CitizenTab = 'dossier' | 'routes' | 'plots' | 'passes' | 'bank';

export function CitizenPortal() {
  const {
    registry,
    activeCitizen,
    plots,
    passes,
    bankAccounts,
    taxBills,
    notify,
    signOutCitizen,
  } = useCivic();

  const [tab, setTab] = useState<CitizenTab>('dossier');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [recordFind, setRecordFind] = useState('');

  const filteredRecords = useMemo(() => {
    const list = activeCitizen?.civicRecords || [];
    const q = recordFind.trim().toLowerCase();
    if (!q) return list;
    return list.filter((rec) =>
      [rec.docId, rec.type, rec.cityCode || '', rec.reason, rec.date, rec.madeByMark, rec.approvedByMark]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [activeCitizen?.civicRecords, recordFind]);

  if (!activeCitizen) return null;

  const emrPerIon = registry?.emrPerIon ?? 1;
  const myPlots = plots.filter((p) => p.citizenDocId === activeCitizen.docId);
  const myPasses = passes.filter((p) => p.citizenDocId === activeCitizen.docId);
  const myBank = bankAccounts.find((b) => b.citizenDocId === activeCitizen.docId);
  const myTaxes = taxBills.filter((t) => t.citizenDocId === activeCitizen.docId);
  const unpaidTaxIon = myTaxes
    .filter((t) => t.status !== 'Paid')
    .reduce((s, t) => s + (t.amountIon ?? 0), 0);
  const postpaid = myPasses.find((p) => p.kind === 'postpaid');
  const unpaidPostpaidIon = (postpaid?.trips || [])
    .filter((t) => !t.settled)
    .reduce((s, t) => s + t.feeIon, 0);

  const navItems: { id: CitizenTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'dossier', label: 'My Citizen ID (CZ)', icon: UserCheck },
    { id: 'routes', label: 'Route & Fare Lookup', icon: Route },
    { id: 'plots', label: 'My Plots & Mapper', icon: Map },
    { id: 'passes', label: 'Passes, PP & Memberships', icon: CreditCard },
    { id: 'bank', label: 'Civic Bank & Taxes', icon: Landmark },
  ];

  const tabTitle = navItems.find((n) => n.id === tab)?.label || 'Citizen Portal';

  const SidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200">
      <div className="px-5 py-4 border-b border-slate-200">
        <p className="font-display text-base font-bold text-slate-900 truncate">
          {registry?.name || 'Federal Civic Registry'}
        </p>
        <p className="text-xs font-mono text-blue-700 mt-0.5 truncate">
          {activeCitizen.docId} · {activeCitizen.username}
        </p>
      </div>

      <nav className="flex-1 p-3 space-y-1 overflow-y-auto">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => {
                setTab(item.id);
                setMobileOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-blue-50 text-blue-800'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-200 space-y-1.5">
        <button
          onClick={signOutCitizen}
          className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
        >
          <Building2 className="w-4 h-4 text-slate-500" />
          <span>Switch / Gov Tools</span>
        </button>
        <button
          onClick={signOutCitizen}
          className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out CZ</span>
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
              <span>Citizen Portal</span>
              <span className="mx-2">/</span>
              <span className="font-semibold text-slate-900">{tabTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <span className="hidden sm:inline text-xs font-mono text-slate-600 tabular-nums">
              1 ION = {emrPerIon} EMR
            </span>
            <span className="text-xs text-slate-500 whitespace-nowrap">
              View-Only Citizen Dossier
            </span>
          </div>
        </header>

        <main className="flex-1 p-6 max-w-6xl w-full mx-auto">
          {tab === 'dossier' && (
            <div className="space-y-6">
              {/* Official Citizen Identity Card */}
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-mono text-blue-700 font-semibold">
                      Official Citizen Identification Document (CZ)
                    </p>
                    <h1 className="text-2xl font-bold text-slate-900 mt-1">
                      {activeCitizen.username}
                    </h1>
                    <p className="text-xs font-mono text-slate-600 mt-1">
                      {activeCitizen.docId} · Home Area {activeCitizen.homeAreaCode} · Standing:{' '}
                      <strong
                        className={
                          activeCitizen.standing === 'Good Standing'
                            ? 'text-emerald-700'
                            : activeCitizen.standing === 'Restricted'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }
                      >
                        {activeCitizen.standing}
                      </strong>
                    </p>
                  </div>
                  <div className="text-right font-mono text-xs text-slate-500">
                    <p>Setup Code</p>
                    <p className="text-sm font-semibold text-slate-900 mt-0.5">
                      {activeCitizen.setupCode}
                    </p>
                  </div>
                </div>

                {/* Fixed Agent Access Code Card */}
                <div className="mt-4 bg-slate-50 border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-blue-700" />
                      <span>Fixed Agent Access Code</span>
                    </p>
                    <p className="text-[11px] text-slate-600">
                      Give this fixed code to an external Agent Seller only if you want them to create or manage tickets/plots under your name. Agents can never delete records or change ownership.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {activeCitizen.agentAccessCode ? (
                      <>
                        <span className="font-mono text-sm font-bold text-slate-900 bg-white border border-slate-300 rounded-md px-3 py-1.5">
                          {activeCitizen.agentAccessCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(activeCitizen.agentAccessCode || '');
                            notify(`Copied Fixed Agent Access Code ${activeCitizen.agentAccessCode}`, 'info');
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </button>
                      </>
                    ) : (
                      <span className="text-xs text-slate-500">
                        Issued at Gov Doc Office
                      </span>
                    )}
                  </div>
                </div>

                {activeCitizen.bannedCityCodes.length > 0 && (
                  <div className="mt-4 flex items-start gap-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg p-3.5">
                    <Ban className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <strong>Active City Entry Restrictions:</strong> Entry declined for{' '}
                      <span className="font-mono font-semibold">
                        {activeCitizen.bannedCityCodes.join(', ')}
                      </span>
                      . Inter-City passes and checkpoint lanes leading into these cities will be declined.
                    </div>
                  </div>
                )}

                <ProvenanceStamp
                  docId={activeCitizen.docId}
                  madeByMark={activeCitizen.madeByMark}
                  approvedByMark={activeCitizen.approvedByMark}
                  approvalStatus={activeCitizen.approvalStatus}
                />
              </div>

              {/* Clean Metric Strip */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Civic Bank (EMR)</p>
                  <p className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                    {(myBank?.emeraldBalance ?? 0).toLocaleString()} EMR
                  </p>
                  <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                    {myBank ? myBank.docId : 'No BK account yet'}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Owned Plots (PL)</p>
                  <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {myPlots.length}
                  </p>
                  <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                    {myPlots.reduce((s, p) => s + p.blocks.length, 0)} blocks total
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Transit Passes &amp; Plans</p>
                  <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {myPasses.length}
                  </p>
                  <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                    {postpaid ? `Postpaid ${postpaid.docId}` : 'Prepaid / Membership'}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Unpaid Taxes &amp; Postpaid</p>
                  <div className="mt-1">
                    <DualCurrencyDisplay
                      ion={unpaidTaxIon + unpaidPostpaidIon}
                      emrPerIon={emrPerIon}
                    />
                  </div>
                </div>
              </div>

              {/* Civic History Records */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  Linked Civic History Records (CR)
                </h2>
                {activeCitizen.civicRecords.length > 0 && (
                  <FindBar
                    value={recordFind}
                    onChange={setRecordFind}
                    placeholder="Find records by CR ID, type, city code, reason, or mark..."
                    matchCount={filteredRecords.length}
                    totalCount={activeCitizen.civicRecords.length}
                    compact
                  />
                )}
                {filteredRecords.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    {activeCitizen.civicRecords.length === 0
                      ? 'Clean civic record — no warnings, bans, or special notes on file.'
                      : 'No civic history records match your search.'}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {filteredRecords.map((rec) => (
                      <div key={rec.docId} className="border border-slate-200 rounded-lg p-3.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-slate-900">
                            {rec.docId} · {rec.type}
                            {rec.cityCode ? ` (${rec.cityCode})` : ''}
                          </span>
                          <span className="font-mono text-slate-400">{rec.date}</span>
                        </div>
                        <p className="text-slate-700 mt-1">{rec.reason}</p>
                        <ProvenanceStamp
                          madeByMark={rec.madeByMark}
                          approvedByMark={rec.approvedByMark}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'routes' && (
            <RoutePlannerView scopedCitizenDocId={activeCitizen.docId} readOnly />
          )}
          {tab === 'plots' && (
            <PlotMapperView scopedCitizenDocId={activeCitizen.docId} readOnly />
          )}
          {tab === 'passes' && (
            <PassesPostpaidMembershipView scopedCitizenDocId={activeCitizen.docId} readOnly />
          )}
          {tab === 'bank' && (
            <CivicBankView scopedCitizenDocId={activeCitizen.docId} readOnly />
          )}
        </main>
      </div>
    </div>
  );
}
