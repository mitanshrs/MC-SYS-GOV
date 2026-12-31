import React, { useMemo, useState } from 'react';
import {
  Ban,
  Bell,
  BookOpenCheck,
  Building2,
  Calculator,
  Compass,
  Copy,
  CreditCard,
  ExternalLink,
  Fingerprint,
  KeyRound,
  Landmark,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Plus,
  Receipt,
  Route,
  Scale,
  ShieldCheck,
  Store,
  Trash2,
  UserCheck,
  X,
  Zap,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { DualCurrencyDisplay, ProvenanceStamp } from './ProvenanceFooter';
import { RoutePlannerView } from './RoutePlannerView';
import { PassesPostpaidMembershipView } from './PassesPostpaidMembershipView';
import { CivicBankView } from './CivicBankView';
import { MerchantHubView } from './MerchantHubView';
import { BankRequestsAlertsView } from './BankRequestsAlertsView';
import { FindBar } from './FindBar';
import { PWAInstallButton } from './InstallAppsHub';
import { UiThemeButton } from './UiThemeProvider';
import {
  authenticateCitizenPasskey,
  detectDefaultPasskeyLabel,
  isPasskeySupported,
} from '../lib/deviceAuth';
import {
  executeFlexibleDebit,
  FlexibleChargeSelection,
  PRIORITY_PRESETS,
  PriorityTierChoice,
  sortApprovalsByPriority,
  validateFlexiblePaymentPlan,
  verifyFlexiblePlanInline,
} from '../lib/flexiblePayment';
import { ionToEmr } from '../lib/currency';
import { ApprovalRequest } from '../types/civic';
import { FlexiblePaymentSelector, PriorityTierPicker } from './FlexiblePaymentSelector';
import { UnifiedAtlasAndPlotsView } from './UnifiedAtlasAndPlotsView';
import { MoneyItemCalculatorPanel } from './MoneyItemCalculatorPanel';
import { CitizenBillsAndHistoryView } from './CitizenBillsAndHistoryView';
import { LegalDocsView } from './LegalDocsView';
import { PhysicalBookRulesPanel } from './PhysicalBookRulesPanel';
import { getCitizenPendingLegalDocCount } from '../lib/legalDocs';
import { MessagesView } from './MessagesView';
import { getUnreadMessageCountForCitizen } from '../lib/messages';

type CitizenTab =
  | 'dossier'
  | 'plots'
  | 'routes'
  | 'passes'
  | 'bank'
  | 'bills'
  | 'legal_docs'
  | 'physical_book_rules'
  | 'messages'
  | 'calculator'
  | 'merchant'
  | 'requests_alerts';

export function CitizenPortal() {
  const {
    registry,
    activeCitizen,
    citizens,
    plots,
    passes,
    approvals,
    bankAccounts,
    bankRequests,
    bankAlerts,
    taxBills,
    merchants,
    legalDocs,
    messages,
    upsertDoc,
    removeDoc,
    setCitizenPrivatePassword,
    registerCitizenPasskeyForAccount,
    removeCitizenPasskey,
    revokePermanentAgentAccess,
    notify,
    operatorSession,
    lockedAppMode,
    switchWorkspace,
    signOutCitizen,
  } = useCivic();

  const [tab, setTab] = useState<CitizenTab>('dossier');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [recordFind, setRecordFind] = useState('');

  // Private Password Creation / Change form
  const [showPwForm, setShowPwForm] = useState(false);
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');
  const [pwError, setPwError] = useState('');
  const [pwBusy, setPwBusy] = useState(false);

  // CZ Passkey enrollment / management state
  const [passkeyLabel, setPasskeyLabel] = useState(() => detectDefaultPasskeyLabel());
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyError, setPasskeyError] = useState('');
  const passkeySupported = useMemo(() => isPasskeySupported(), []);

  // Priority Approval Boost state
  const [boostTargetId, setBoostTargetId] = useState<string | null>(null);
  const [boostTier, setBoostTier] = useState<PriorityTierChoice>('Express');
  const [boostCustomIon, setBoostCustomIon] = useState('100');
  const [boostSelection, setBoostSelection] = useState<FlexibleChargeSelection>({ mode: 'own_bank' });
  const [boostBusy, setBoostBusy] = useState(false);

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

  const hasPrivatePassword = Boolean(activeCitizen.passwordSet && activeCitizen.passwordHash);
  const emrPerIon = registry?.emrPerIon ?? 1;
  const myPlots = plots.filter((p) => p.citizenDocId === activeCitizen.docId);
  const myPasses = passes.filter((p) => p.citizenDocId === activeCitizen.docId);
  const myBanks = bankAccounts.filter((b) => b.citizenDocId === activeCitizen.docId);
  const totalBankEmr = myBanks.reduce((sum, b) => sum + (b.emeraldBalance ?? 0), 0);
  const myTaxes = taxBills.filter((t) => t.citizenDocId === activeCitizen.docId);
  const unpaidTaxIon = myTaxes
    .filter((t) => t.status !== 'Paid')
    .reduce((s, t) => s + (t.amountIon ?? 0), 0);
  const postpaid = myPasses.find((p) => p.kind === 'postpaid');
  const unpaidPostpaidIon = (postpaid?.trips || [])
    .filter((t) => !t.settled)
    .reduce((s, t) => s + t.feeIon, 0);

  const orderedPendingQueue = sortApprovalsByPriority(
    approvals.filter((a) => a.status === 'Pending')
  );
  const myPendingApprovals = orderedPendingQueue.filter(
    (a) => a.citizenDocId === activeCitizen.docId
  );

  const effectiveBoostIon =
    boostTier === 'Custom'
      ? Math.max(10, Math.round(Number(boostCustomIon) || 0))
      : PRIORITY_PRESETS.find((p) => p.tier === boostTier)?.feeIon ?? 25;

  const handleBoostApprovalPriority = async (req: ApprovalRequest) => {
    if (boostBusy) return;
    if (effectiveBoostIon <= 0) {
      notify('Select an Express (+25 ION), Urgent (+75 ION), or Custom boost fee.', 'error');
      return;
    }
    const feeEmr = ionToEmr(effectiveBoostIon, emrPerIon);
    const plan = validateFlexiblePaymentPlan({
      selection: boostSelection,
      subjectCitizen: activeCitizen,
      amountEmr: feeEmr,
      amountIon: effectiveBoostIon,
      bankAccounts,
      allowCash: false,
      allowMatVault: true,
      skipLimitCheckForTaxOrBill: true,
    });
    if (!plan.ok) {
      notify(plan.error || 'Select a valid payment method for this priority boost.', 'error');
      return;
    }
    const ver = await verifyFlexiblePlanInline(
      plan,
      boostSelection.enteredPin || ''
    );
    if (!ver.ok) {
      notify(ver.error || 'Payment verification failed.', 'error');
      return;
    }

    setBoostBusy(true);
    try {
      const debitRes = await executeFlexibleDebit({
        plan,
        txPrefix: 'PR',
        txType: 'PriorityFee',
        counterparty: `Priority Approval Queue (${req.targetDocId})`,
        note: `Priority Approval boost (${boostTier}) for ${req.targetDocId}`,
        upsertDoc,
        removeDoc,
      });
      const nextFeeIon = (req.priorityFeeIon ?? 0) + effectiveBoostIon;
      const resolvedTier = boostTier === 'Standard' ? 'Express' : boostTier;
      await upsertDoc(
        'approvals',
        req.id,
        {
          isPriority: true,
          priorityFeeIon: nextFeeIon,
          priorityTier: resolvedTier,
          priorityPaidByCitizenDocId: plan.payerCitizen?.docId || activeCitizen.docId,
          priorityPaymentMethod: plan.paymentChoice,
          priorityTxId: debitRes.txId,
        },
        false
      );
      setBoostSelection((prev) => ({ ...prev, enteredPin: '' }));
      setBoostTargetId(null);
      notify(
        `Priority boost (+${effectiveBoostIon} ION) applied to ${req.targetDocId} — now #${
          sortApprovalsByPriority(
            approvals
              .filter((a) => a.status === 'Pending')
              .map((a) => (a.id === req.id ? { ...a, priorityFeeIon: nextFeeIon, isPriority: true } : a))
          ).findIndex((a) => a.id === req.id) + 1
        } in queue`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Priority boost payment failed.', 'error');
    } finally {
      setBoostBusy(false);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError('');
    if (newPw.trim().length < 4) {
      setPwError('Password must be at least 4 characters.');
      return;
    }
    if (newPw !== confirmPw) {
      setPwError('New password and confirmation do not match.');
      return;
    }
    setPwBusy(true);
    try {
      const res = await setCitizenPrivatePassword(
        activeCitizen.id,
        newPw,
        hasPrivatePassword ? currentPw : undefined
      );
      if (!res.ok) {
        setPwError(res.error || 'Could not save password.');
        return;
      }
      setCurrentPw('');
      setNewPw('');
      setConfirmPw('');
      setShowPwForm(false);
    } finally {
      setPwBusy(false);
    }
  };

  const myPasskeys = activeCitizen.passkeys || [];

  const handleAddPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasskeyError('');
    setPasskeyBusy(true);
    try {
      const res = await registerCitizenPasskeyForAccount(activeCitizen.id, passkeyLabel);
      if (!res.ok) {
        setPasskeyError(res.error || 'Could not register Passkey.');
        return;
      }
      setPasskeyLabel(detectDefaultPasskeyLabel());
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleTestPasskey = async () => {
    setPasskeyError('');
    setPasskeyBusy(true);
    try {
      const res = await authenticateCitizenPasskey([activeCitizen], {
        targetCitizen: activeCitizen,
      });
      if (!res.ok) {
        setPasskeyError(res.error || 'Passkey verification failed.');
        return;
      }
      notify(`Passkey verified (${res.passkey?.label || 'CZ Passkey'})`, 'success');
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleRemovePasskey = async (passkeyId: string) => {
    setPasskeyError('');
    setPasskeyBusy(true);
    try {
      const res = await removeCitizenPasskey(activeCitizen.id, passkeyId);
      if (!res.ok) {
        setPasskeyError(res.error || 'Could not remove Passkey.');
      }
    } finally {
      setPasskeyBusy(false);
    }
  };

  const myPendingOtps = bankRequests.filter(
    (r) =>
      r.citizenDocId === activeCitizen.docId &&
      (r.requestType === 'WithdrawalCode' || r.requestType === 'AgentAccess') &&
      r.status === 'Pending'
  );
  const myPendingAgentCodes = myPendingOtps.filter((r) => r.requestType === 'AgentAccess');
  const myPendingTransfers = bankRequests.filter(
    (r) =>
      r.citizenDocId === activeCitizen.docId &&
      r.requestType === 'BranchTransfer' &&
      r.status === 'Pending'
  );
  const myUnreadAlerts = bankAlerts.filter(
    (a) => a.citizenDocId === activeCitizen.docId && !a.read
  );
  const requestsAlertsBadge =
    myPendingOtps.length + myPendingTransfers.length + myUnreadAlerts.length;
  const legalDocsBadge = getCitizenPendingLegalDocCount(legalDocs, activeCitizen, merchants);
  const unreadMessagesBadge = getUnreadMessageCountForCitizen(messages, activeCitizen.docId);

  const navItems: {
    id: CitizenTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }[] = [
    { id: 'dossier', label: 'My Citizen ID (CZ)', icon: UserCheck },
    { id: 'plots', label: 'World Map & Plots', icon: Compass },
    { id: 'routes', label: 'Route & Fare Lookup', icon: Route },
    { id: 'passes', label: 'Passes, PP & Memberships', icon: CreditCard },
    { id: 'bank', label: 'Civic Bank, Cards & UPI', icon: Landmark },
    { id: 'bills', label: 'My Bills & All Transactions', icon: Receipt },
    {
      id: 'legal_docs',
      label: 'Legal Docs',
      icon: Scale,
      count: legalDocsBadge > 0 ? legalDocsBadge : undefined,
    },
    { id: 'physical_book_rules', label: 'Physical Book Rules', icon: BookOpenCheck },
    {
      id: 'messages',
      label: 'Messages',
      icon: MessageSquare,
      count: unreadMessagesBadge > 0 ? unreadMessagesBadge : undefined,
    },
    { id: 'calculator', label: 'Money ↔ Items Calc', icon: Calculator },
    { id: 'merchant', label: 'Merchant & Business POS', icon: Store },
    {
      id: 'requests_alerts',
      label: 'Requests & Alerts',
      icon: Bell,
      count: requestsAlertsBadge > 0 ? requestsAlertsBadge : undefined,
    },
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
              className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-blue-50 text-blue-800'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-700' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </span>
              {item.count !== undefined && (
                <span className="font-mono text-[11px] font-semibold text-red-700">
                  {item.count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-200 space-y-1.5">
        <button
          type="button"
          onClick={() => {
            switchWorkspace('bank', 'citizen');
            setMobileOpen(false);
          }}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
        >
          <span className="flex items-center gap-2">
            <Landmark className="w-4 h-4 text-emerald-700" />
            <span>{lockedAppMode ? 'Open Bank App' : 'Open Civic Bank App'}</span>
          </span>
          {lockedAppMode && <ExternalLink className="w-3.5 h-3.5 text-emerald-700 shrink-0" />}
        </button>
        <button
          type="button"
          onClick={() => {
            switchWorkspace('worker', 'gov');
            setMobileOpen(false);
          }}
          className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
        >
          <span className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-slate-500" />
            <span>
              {lockedAppMode
                ? 'Open Work App'
                : operatorSession
                ? 'Switch to Work'
                : 'Open Gov Worker'}
            </span>
          </span>
          {lockedAppMode ? (
            <ExternalLink className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          ) : (
            operatorSession && (
              <span className="text-[10px] font-mono text-emerald-700 font-semibold">Live</span>
            )
          )}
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
    <div className="min-h-screen bg-slate-50 flex overflow-x-clip max-w-full">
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
              <span className="hidden sm:inline">Citizen Portal</span>
              <span className="hidden sm:inline mx-2">/</span>
              <span className="font-semibold text-slate-900">{tabTitle}</span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-4 shrink-0">
            <span className="hidden md:inline text-xs font-mono text-slate-600 tabular-nums">
              1 ION = {emrPerIon} EMR
            </span>
            <span className="hidden xl:inline text-xs text-slate-500 whitespace-nowrap">
              {hasPrivatePassword ? 'Private Password Active' : 'Set Private Password'}
            </span>
            <UiThemeButton compact />
            <PWAInstallButton compact />
          </div>
        </header>

        <main className="flex-1 min-w-0 max-w-6xl w-full mx-auto p-4 sm:p-6 pb-24 lg:pb-8 space-y-6 overflow-x-clip">
          {/* Live Bank App Verification Code Banner when a teller requests a high-value withdrawal */}
          {myPendingOtps.length > 0 && tab !== 'requests_alerts' && (
            <div className="bg-blue-50 border border-blue-300 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-blue-950">
                <Bell className="w-4 h-4 text-blue-700 shrink-0" />
                <span>
                  <strong>Bank App Verification Code Ready:</strong>{' '}
                  {myPendingOtps.length} active 6-digit withdrawal code
                  {myPendingOtps.length === 1 ? '' : 's'} waiting for your branch withdrawal.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setTab('requests_alerts')}
                className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
              >
                Open Requests &amp; Alerts →
              </button>
            </div>
          )}

          {/* Prompt newly signed-in citizens to create their personal private password */}
          {!hasPrivatePassword && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <Lock className="w-4 h-4 text-blue-700 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-blue-950">
                      Create Your Personal Private Password
                    </p>
                    <p className="text-xs text-blue-900/80 mt-0.5">
                      You signed in using your Setup Code. Create a private password that only you know — it is one-way encrypted and cannot be viewed by anyone, including government staff or agents.
                    </p>
                  </div>
                </div>
              </div>
              <form
                onSubmit={(e) => void handleSavePassword(e)}
                className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end"
              >
                <div>
                  <label className="block text-xs font-medium text-blue-950 mb-1">
                    New Private Password
                  </label>
                  <input
                    type="password"
                    required
                    value={newPw}
                    onChange={(e) => setNewPw(e.target.value)}
                    placeholder="At least 4 characters"
                    autoComplete="new-password"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-blue-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-blue-950 mb-1">
                    Confirm Password
                  </label>
                  <input
                    type="password"
                    required
                    value={confirmPw}
                    onChange={(e) => setConfirmPw(e.target.value)}
                    placeholder="Re-enter password"
                    autoComplete="new-password"
                    className="w-full px-3 py-2 text-xs font-mono bg-white border border-blue-300 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  disabled={pwBusy}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  {pwBusy ? 'Encrypting...' : 'Save Private Password'}
                </button>
              </form>
              {pwError && (
                <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {pwError}
                </p>
              )}
            </div>
          )}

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
                    <p>Login Security</p>
                    {hasPrivatePassword ? (
                      <p className="text-xs font-semibold text-emerald-700 mt-0.5 flex items-center justify-end gap-1">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Private Password Set (Hidden)</span>
                      </p>
                    ) : (
                      <p className="text-sm font-semibold text-slate-900 mt-0.5">
                        {activeCitizen.setupCode}
                      </p>
                    )}
                    {myPasskeys.length > 0 && (
                      <p className="text-[11px] font-semibold text-blue-700 mt-0.5 flex items-center justify-end gap-1">
                        <Fingerprint className="w-3 h-3" />
                        <span>
                          {myPasskeys.length} Passkey{myPasskeys.length === 1 ? '' : 's'} Active
                        </span>
                      </p>
                    )}
                  </div>
                </div>

                {/* Private Password Update Controls */}
                {hasPrivatePassword && (
                  <div className="mt-4 bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-emerald-700" />
                          <span>Private Login Password</span>
                        </p>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          Your password is stored as a one-way cryptographic hash and can never be viewed. Your old Setup Code can no longer be used to log in.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowPwForm((v) => !v);
                          setPwError('');
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                      >
                        {showPwForm ? 'Cancel' : 'Change Password'}
                      </button>
                    </div>

                    {showPwForm && (
                      <form
                        onSubmit={(e) => void handleSavePassword(e)}
                        className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-2 border-t border-slate-200 items-end"
                      >
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">
                            Current Password
                          </label>
                          <input
                            type="password"
                            required
                            value={currentPw}
                            onChange={(e) => setCurrentPw(e.target.value)}
                            autoComplete="current-password"
                            className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">
                            New Password
                          </label>
                          <input
                            type="password"
                            required
                            value={newPw}
                            onChange={(e) => setNewPw(e.target.value)}
                            autoComplete="new-password"
                            className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-600 mb-1">
                            Confirm New
                          </label>
                          <input
                            type="password"
                            required
                            value={confirmPw}
                            onChange={(e) => setConfirmPw(e.target.value)}
                            autoComplete="new-password"
                            className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={pwBusy}
                          className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
                        >
                          {pwBusy ? 'Saving...' : 'Update Password'}
                        </button>
                      </form>
                    )}

                    {showPwForm && pwError && (
                      <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-1.5">
                        {pwError}
                      </p>
                    )}
                  </div>
                )}

                {/* CZ Login Passkeys Card */}
                <div className="mt-4 bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                        <Fingerprint className="w-3.5 h-3.5 text-blue-700" />
                        <span>CZ Login Passkeys</span>
                        <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200">
                          {myPasskeys.length} / 10
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        Sign in to your CZ Portal and Civic Bank with 1 tap using Face ID, Touch ID, Windows Hello, Android Biometrics, or synced passkeys — no password required.
                      </p>
                    </div>
                    {myPasskeys.length > 0 && passkeySupported && (
                      <button
                        type="button"
                        disabled={passkeyBusy}
                        onClick={() => void handleTestPasskey()}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        Test Passkey
                      </button>
                    )}
                  </div>

                  {myPasskeys.length > 0 && (
                    <div className="space-y-1.5">
                      {myPasskeys.map((pk) => (
                        <div
                          key={pk.id}
                          className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-md px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 truncate">{pk.label}</p>
                            <p className="text-[11px] font-mono text-slate-500">
                              Added {new Date(pk.createdAt).toLocaleDateString()}
                              {pk.lastUsedAt
                                ? ` · Last used ${new Date(pk.lastUsedAt).toLocaleDateString()}`
                                : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={passkeyBusy}
                            onClick={() => void handleRemovePasskey(pk.id)}
                            aria-label={`Remove passkey ${pk.label}`}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 rounded cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Remove</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {passkeySupported ? (
                    <form
                      onSubmit={(e) => void handleAddPasskey(e)}
                      className="flex flex-col sm:flex-row gap-2 pt-1"
                    >
                      <input
                        type="text"
                        maxLength={60}
                        value={passkeyLabel}
                        onChange={(e) => setPasskeyLabel(e.target.value)}
                        placeholder="Passkey device name (e.g. My Phone, Windows PC)"
                        className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      />
                      <button
                        type="submit"
                        disabled={passkeyBusy || myPasskeys.length >= 10}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{passkeyBusy ? 'Waiting for Device...' : 'Add Passkey'}</span>
                      </button>
                    </form>
                  ) : (
                    <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
                      Passkeys require WebAuthn support. Open or install the standalone CZ Portal or Civic Bank app on your phone or PC to register a Passkey.
                    </p>
                  )}

                  {passkeyError && (
                    <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-md px-3 py-1.5">
                      {passkeyError}
                    </p>
                  )}
                </div>

                {/* Fixed Agent Access Code & Permanent Access Card */}
                <div className="mt-4 bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-blue-700" />
                        <span>Fixed Agent Access Code &amp; Permanent Agent Access</span>
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Share this Fixed Code + a 6-digit App Code with a trusted Agent Seller to grant permanent permission to create/manage tickets &amp; plots under your CZ (agents can never delete or transfer ownership).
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

                  {myPendingAgentCodes.length > 0 && (
                    <div className="space-y-2 border-t border-slate-200 pt-2.5">
                      <p className="text-[11px] font-semibold text-amber-800">
                        Incoming Agent App Code Request{myPendingAgentCodes.length === 1 ? '' : 's'}
                      </p>
                      {myPendingAgentCodes.map((req) => (
                        <div
                          key={req.id}
                          className="flex flex-wrap items-center justify-between gap-2 bg-amber-50 border border-amber-200 rounded-md px-3 py-2 text-xs"
                        >
                          <div>
                            <p className="font-mono font-semibold text-slate-900">
                              {req.madeByMark} · {req.docId}
                            </p>
                            <p className="text-[11px] text-slate-600">
                              {req.reason || 'Agent requested permanent CZ access'}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm sm:text-base font-bold tracking-[0.12em] sm:tracking-[0.2em] text-amber-950 bg-white border border-amber-300 rounded px-2.5 py-1 break-all">
                              {req.verificationCode}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(req.verificationCode || '');
                                notify('Copied 6-digit Agent App Code', 'info');
                              }}
                              className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                            >
                              Copy
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void upsertDoc(
                                  'finance',
                                  req.id,
                                  { status: 'Expired', reason: 'Declined by citizen in Citizen Portal' },
                                  false
                                )
                              }
                              className="px-2 py-1 text-[11px] font-medium text-red-700 bg-white border border-red-200 rounded hover:bg-red-50 cursor-pointer"
                            >
                              Decline
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {(activeCitizen.authorizedAgentGrants || []).length > 0 && (
                    <div className="space-y-1.5 border-t border-slate-200 pt-2.5">
                      <p className="text-[11px] font-semibold text-emerald-800 flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>
                          Agents with Permanent Access ({activeCitizen.authorizedAgentGrants!.length})
                        </span>
                      </p>
                      {activeCitizen.authorizedAgentGrants!.map((grant) => (
                        <div
                          key={grant.officialMark}
                          className="flex flex-wrap items-center justify-between gap-2 bg-white border border-emerald-200 rounded-md px-3 py-1.5 text-xs"
                        >
                          <div className="font-mono text-[11px] text-slate-800">
                            <strong>{grant.officialMark}</strong>
                            {grant.agentUsername ? ` · ${grant.agentUsername}` : ''}
                            {grant.shopName ? ` (${grant.shopName})` : ''}
                            <span className="text-slate-400"> · Granted {grant.grantedAt}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void revokePermanentAgentAccess(activeCitizen, grant.officialMark)}
                            className="text-[11px] font-medium text-red-700 hover:underline cursor-pointer"
                          >
                            Revoke
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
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
                  <p className="text-xs text-slate-500">Total Civic Bank (EMR)</p>
                  <p className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                    {totalBankEmr.toLocaleString()} EMR
                  </p>
                  <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                    {myBanks.length > 0
                      ? `${myBanks.length} account${myBanks.length === 1 ? '' : 's'} linked`
                      : 'No BK account yet'}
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

              {/* Pending Approvals & Priority Queue Boost */}
              {myPendingApprovals.length > 0 && (
                <div className="bg-white border border-amber-200 rounded-xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Zap className="w-4 h-4 text-amber-600" />
                      <h2 className="text-sm font-semibold text-slate-900">
                        Pending Gov Approvals &amp; Priority Queue ({myPendingApprovals.length})
                      </h2>
                    </div>
                    <span className="text-[11px] text-slate-500">
                      Pay a Priority Fee to jump to the top of the Government review queue
                    </span>
                  </div>

                  <div className="space-y-3">
                    {myPendingApprovals.map((req) => {
                      const rank = orderedPendingQueue.findIndex((a) => a.id === req.id) + 1;
                      const isExpanded = boostTargetId === req.id;
                      return (
                        <div
                          key={req.id}
                          className={`border rounded-xl p-4 space-y-3 ${
                            (req.priorityFeeIon ?? 0) > 0
                              ? 'border-amber-300 bg-amber-50/40'
                              : 'border-slate-200 bg-slate-50/50'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                                <span className="px-2 py-0.5 rounded bg-slate-900 text-white font-bold">
                                  Queue #{rank} / {orderedPendingQueue.length}
                                </span>
                                <span className="font-bold text-blue-700">{req.targetDocId}</span>
                                <span className="text-slate-400">·</span>
                                <span className="text-slate-600">{req.docType}</span>
                                {(req.priorityFeeIon ?? 0) > 0 && (
                                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300 font-semibold">
                                    PRIORITY +{req.priorityFeeIon} ION ({req.priorityTier || 'Boosted'})
                                  </span>
                                )}
                              </div>
                              <p className="text-sm font-semibold text-slate-900 mt-1">
                                {req.summary}
                              </p>
                              <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                                Requires {req.requiredRank}
                                {req.paymentChoice
                                  ? ` · Payment: ${req.paymentChoice}${req.payerCardLast4 ? ` •••• ${req.payerCardLast4}` : ''}`
                                  : ''}
                                {req.payerCitizenDocId && req.payerCitizenDocId !== req.citizenDocId
                                  ? ` · Paid by ${req.payerCitizenDocId}`
                                  : ''}
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setBoostTargetId(isExpanded ? null : req.id)
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg cursor-pointer shrink-0"
                            >
                              <Zap className="w-3.5 h-3.5" />
                              <span>{isExpanded ? 'Close Boost' : 'Boost to Top'}</span>
                            </button>
                          </div>

                          {isExpanded && (
                            <div className="pt-3 border-t border-amber-200 space-y-3">
                              <PriorityTierPicker
                                tier={boostTier}
                                customIon={boostCustomIon}
                                emrPerIon={emrPerIon}
                                onChangeTier={(next) =>
                                  setBoostTier(next === 'Standard' ? 'Express' : next)
                                }
                                onChangeCustomIon={setBoostCustomIon}
                              />
                              <FlexiblePaymentSelector
                                subjectCitizen={activeCitizen}
                                amountEmr={ionToEmr(effectiveBoostIon, emrPerIon)}
                                amountIon={effectiveBoostIon}
                                emrPerIon={emrPerIon}
                                selection={boostSelection}
                                onChange={setBoostSelection}
                                bankAccounts={bankAccounts}
                                allowCash={false}
                                allowMatVault={true}
                                requirePinInline={true}
                                title="Priority Boost Payment Source"
                              />
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  disabled={boostBusy}
                                  onClick={() => void handleBoostApprovalPriority(req)}
                                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg disabled:opacity-50 cursor-pointer"
                                >
                                  <Zap className="w-3.5 h-3.5" />
                                  <span>
                                    {boostBusy
                                      ? 'Applying Boost...'
                                      : `Pay +${effectiveBoostIon} ION & Move Up`}
                                  </span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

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

          {tab === 'plots' && (
            <UnifiedAtlasAndPlotsView scopedCitizenDocId={activeCitizen.docId} readOnlyPlots />
          )}
          {tab === 'routes' && (
            <RoutePlannerView scopedCitizenDocId={activeCitizen.docId} readOnly />
          )}
          {tab === 'passes' && (
            <PassesPostpaidMembershipView scopedCitizenDocId={activeCitizen.docId} readOnly />
          )}
          {tab === 'bank' && (
            <CivicBankView scopedCitizenDocId={activeCitizen.docId} readOnly />
          )}
          {tab === 'bills' && (
            <CitizenBillsAndHistoryView
              scopedCitizen={activeCitizen}
              allowCashRegistration
            />
          )}
          {tab === 'legal_docs' && (
            <LegalDocsView portalMode="cz_app" scopedCitizen={activeCitizen} />
          )}
          {tab === 'physical_book_rules' && (
            <PhysicalBookRulesPanel onOpenLegalDocs={() => setTab('legal_docs')} />
          )}
          {tab === 'messages' && <MessagesView citizen={activeCitizen} />}
          {tab === 'calculator' && <MoneyItemCalculatorPanel emrPerIon={emrPerIon} />}
          {tab === 'merchant' && (
            <MerchantHubView scopedCitizenDocId={activeCitizen.docId} />
          )}
          {tab === 'requests_alerts' && (
            <BankRequestsAlertsView scopedCitizenDocId={activeCitizen.docId} />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar for CZ Citizen Portal */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-slate-200 pb-safe">
        <div className="grid grid-cols-5 h-14">
          {(
            [
              { id: 'dossier', label: 'My CZ', icon: UserCheck },
              { id: 'plots', label: 'Map & Plots', icon: Compass },
              { id: 'passes', label: 'Passes', icon: CreditCard },
              { id: 'bank', label: 'Bank', icon: Landmark },
              {
                id: 'requests_alerts',
                label: 'Alerts',
                icon: Bell,
                count: requestsAlertsBadge > 0 ? requestsAlertsBadge : undefined,
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium cursor-pointer ${
                  active ? 'text-blue-700' : 'text-slate-500'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {'count' in item && item.count !== undefined && (
                    <span className="absolute -top-1 -right-2 min-w-4 h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-mono font-bold flex items-center justify-center">
                      {item.count}
                    </span>
                  )}
                </div>
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
