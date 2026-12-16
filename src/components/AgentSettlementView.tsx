import React, { useMemo, useState } from 'react';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Building2,
  CheckCircle2,
  Coins,
  CreditCard,
  Landmark,
  Receipt,
  Scale,
  Store,
} from 'lucide-react';
import { db } from '../lib/firebase';
import { useCivic } from '../context/CivicContext';
import { ionToEmr } from '../lib/currency';
import {
  AgentSettlementChannel,
  AgentSettlementLog,
  AgentSettlementMode,
  BankTransaction,
  FinanceRecord,
  StaffRecord,
} from '../types/civic';
import { DualCurrencyDisplay } from './ProvenanceFooter';
import { FindBar } from './FindBar';

const REGISTRY_ID = 'main';

export function AgentSettlementView({
  compactShopId,
}: {
  compactShopId?: string;
}) {
  const {
    registry,
    citizens,
    shops,
    approvals,
    bankAccounts,
    operatorSession,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;

  const visibleShops = useMemo(() => {
    if (compactShopId) {
      return shops.filter((s) => s.id === compactShopId);
    }
    if (operatorSession?.type === 'agent' && operatorSession.shopId) {
      const own = shops.filter((s) => s.id === operatorSession.shopId);
      return own.length > 0 ? own : shops;
    }
    return shops;
  }, [shops, compactShopId, operatorSession]);

  const [selectedShopId, setSelectedShopId] = useState<string>(visibleShops[0]?.id || '');
  const activeShop: StaffRecord | undefined =
    visibleShops.find((s) => s.id === selectedShopId) || visibleShops[0];

  const [selectedBankId, setSelectedBankId] = useState<string>('');
  const [remitIonInput, setRemitIonInput] = useState<string>('');
  const [collectIonInput, setCollectIonInput] = useState<string>('');
  const [noteInput, setNoteInput] = useState<string>('');
  const [historyFind, setHistoryFind] = useState<string>('');
  const [busySettle, setBusySettle] = useState(false);

  const eligibleBanks = useMemo<FinanceRecord[]>(() => {
    if (!activeShop) return [];
    const ownerCz = activeShop.ownerCitizenDocId;
    const sellerCz = operatorSession?.linkedCitizenDocId;
    const seen = new Set<string>();
    return bankAccounts.filter((b) => {
      if (b.status === 'Suspended' || b.status === 'Revoked' || b.status === 'Frozen') return false;
      const matches =
        (ownerCz && b.citizenDocId === ownerCz) ||
        (sellerCz && b.citizenDocId === sellerCz);
      if (!matches || seen.has(b.id)) return false;
      seen.add(b.id);
      return true;
    });
  }, [activeShop, bankAccounts, operatorSession?.linkedCitizenDocId]);

  const activeBank =
    eligibleBanks.find((b) => b.id === selectedBankId) || eligibleBanks[0] || null;

  const stats = useMemo(() => {
    if (!activeShop) {
      return {
        cashCollected: 0,
        cashRemitted: 0,
        cashOwed: 0,
        onlineSales: 0,
        commissionEarned: 0,
        commissionPaid: 0,
        commissionDue: 0,
        netBalanceIon: 0,
      };
    }
    const cashCollected = activeShop.cashCollectedIon ?? 0;
    const cashRemitted = activeShop.cashRemittedIon ?? 0;
    const cashOwed = Math.max(0, cashCollected - cashRemitted);
    const onlineSales = activeShop.onlineSalesIon ?? 0;
    const commissionEarned = activeShop.commissionEarnedIon ?? 0;
    const commissionPaid = activeShop.commissionPaidIon ?? 0;
    const commissionDue = Math.max(0, commissionEarned - commissionPaid);
    // Positive = Government owes Agent net payout; Negative = Agent owes Government net remittance
    const netBalanceIon = commissionDue - cashOwed;
    return {
      cashCollected,
      cashRemitted,
      cashOwed,
      onlineSales,
      commissionEarned,
      commissionPaid,
      commissionDue,
      netBalanceIon,
    };
  }, [activeShop]);

  const shopApprovals = useMemo(() => {
    if (!activeShop) return [];
    return approvals
      .filter((a) => a.isAgentSubmission && a.shopId === activeShop.id && a.status === 'Approved')
      .slice(0, 12);
  }, [approvals, activeShop]);

  const filteredHistory = useMemo(() => {
    const logs = activeShop?.settlementHistory || [];
    const q = historyFind.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter((l) =>
      [l.txId, l.mode, l.cashChannel, l.commissionChannel, l.bankDocId || '', l.actorMark, l.note]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [activeShop?.settlementHistory, historyFind]);

  const runSettlement = async (params: {
    mode: AgentSettlementMode;
    cashIon: number;
    commissionIon: number;
    cashChannel: AgentSettlementChannel;
    commissionChannel: AgentSettlementChannel;
    useBank: boolean;
  }) => {
    if (!activeShop) return;
    if (params.cashIon <= 0 && params.commissionIon <= 0) {
      notify('Nothing pending to settle right now.', 'info');
      return;
    }
    if (params.cashIon > stats.cashOwed) {
      notify(`Cash remit exceeds amount owed (${stats.cashOwed} ION).`, 'error');
      return;
    }
    if (params.commissionIon > stats.commissionDue) {
      notify(`Commission collect exceeds unpaid commission (${stats.commissionDue} ION).`, 'error');
      return;
    }

    const netIon = params.commissionIon - params.cashIon;
    const needsOnlineBank =
      params.useBank ||
      params.cashChannel === 'OnlineBank' ||
      params.commissionChannel === 'OnlineBank';

    if (needsOnlineBank && !activeBank) {
      notify(
        'No active Civic Bank account linked to Shop Owner or Agent CZ. Use Bank Counter Cash or open a bank account.',
        'error'
      );
      return;
    }

    // Balance checks when debiting the agent/owner bank account online
    if (params.mode === 'DualOnline' && activeBank) {
      const cashNeedEmr = ionToEmr(params.cashIon, emrPerIon);
      if ((activeBank.emeraldBalance ?? 0) < cashNeedEmr) {
        notify(
          `Bank ${activeBank.docId} needs ${cashNeedEmr} EMR for Separate Online Remit — use Net Offset Online instead.`,
          'error'
        );
        return;
      }
    } else if (needsOnlineBank && netIon < 0 && activeBank) {
      const netDebitEmr = ionToEmr(Math.abs(netIon), emrPerIon);
      if ((activeBank.emeraldBalance ?? 0) < netDebitEmr) {
        notify(
          `Bank ${activeBank.docId} has ${(activeBank.emeraldBalance ?? 0).toLocaleString()} EMR, needs ${netDebitEmr} EMR.`,
          'error'
        );
        return;
      }
    }

    setBusySettle(true);
    try {
      const batch = writeBatch(db);
      const nowIso = new Date().toISOString();
      const stamp = nowIso.slice(0, 16).replace('T', ' ');
      const txId = `STL-${Date.now().toString().slice(-6)}`;
      const actorMark = operatorSession?.officialMark || activeShop.officialMark;

      const netDirection: AgentSettlementLog['netDirection'] =
        netIon > 0 ? 'GovToAgent' : netIon < 0 ? 'AgentToGov' : 'Even';

      const defaultNote =
        params.mode === 'NetOffset'
          ? netIon < 0
            ? `Net Offset (${params.cashChannel === 'OnlineBank' ? 'Online Bank' : 'Bank Cash'}): Kept cash, deducted ${params.commissionIon} ION 5% commission, paid ${Math.abs(netIon)} ION net to Gov`
            : netIon > 0
            ? `Net Offset (${params.commissionChannel === 'OnlineBank' ? 'Online Bank' : 'Bank Cash'}): Kept ${params.cashIon} ION cash & received ${netIon} ION net commission from Gov`
            : `Even Net Offset: ${params.cashIon} ION cash owed matched ${params.commissionIon} ION commission`
          : params.mode === 'DualOnline'
          ? `100% Online Dual Settlement via ${activeBank?.docId}: Remitted ${params.cashIon} ION cash & collected ${params.commissionIon} ION commission`
          : params.mode === 'CashRemit'
          ? `Remitted ${params.cashIon} ION cash owed via ${params.cashChannel === 'OnlineBank' ? `Online Bank ${activeBank?.docId}` : 'Bank Cash Counter'}`
          : `Collected ${params.commissionIon} ION 5% commission via ${params.commissionChannel === 'OnlineBank' ? `Online Bank ${activeBank?.docId}` : 'Bank Cash Counter'}`;

      const logEntry: AgentSettlementLog = {
        id: `stl_${Date.now()}`,
        txId,
        timestamp: stamp,
        mode: params.mode,
        cashChannel: params.cashChannel,
        commissionChannel: params.commissionChannel,
        cashSettledIon: params.cashIon,
        commissionSettledIon: params.commissionIon,
        netDirection,
        netAmountIon: Math.abs(netIon),
        bankAccountId: needsOnlineBank ? activeBank?.id : undefined,
        bankDocId: needsOnlineBank ? activeBank?.docId : undefined,
        actorMark,
        note: noteInput.trim() || defaultNote,
      };

      batch.update(doc(db, 'registries', REGISTRY_ID, 'staff', activeShop.id), {
        cashRemittedIon: stats.cashRemitted + params.cashIon,
        commissionPaidIon: stats.commissionPaid + params.commissionIon,
        settlementHistory: [logEntry, ...(activeShop.settlementHistory || [])].slice(0, 60),
        updatedAt: serverTimestamp(),
      });

      if (needsOnlineBank && activeBank) {
        const netEmrDelta = ionToEmr(netIon, emrPerIon);
        const txsToPrepend: BankTransaction[] = [];

        if (params.mode === 'DualOnline') {
          const remitEmr = ionToEmr(params.cashIon, emrPerIon);
          const commEmr = ionToEmr(params.commissionIon, emrPerIon);
          txsToPrepend.push(
            {
              id: `tx_stl_comm_${Date.now() + 1}`,
              txId: `${txId}-C`,
              timestamp: stamp,
              type: 'CommissionPayout',
              amountEmr: commEmr,
              amountIon: params.commissionIon,
              counterparty: `Federal Treasury (5% Commission)`,
              tellerMark: actorMark,
              note: `Online 5% commission collected for ${activeShop.officialMark}`,
            },
            {
              id: `tx_stl_rem_${Date.now()}`,
              txId: `${txId}-R`,
              timestamp: stamp,
              type: 'Transfer',
              amountEmr: -remitEmr,
              amountIon: -params.cashIon,
              counterparty: `Federal Treasury (Agent Cash Remit)`,
              tellerMark: actorMark,
              note: `Online remittance of cash collected for ${activeShop.officialMark}`,
            }
          );
        } else if (netEmrDelta !== 0) {
          txsToPrepend.push({
            id: `tx_stl_${Date.now()}`,
            txId,
            timestamp: stamp,
            type: netEmrDelta > 0 ? 'CommissionPayout' : 'Transfer',
            amountEmr: netEmrDelta,
            amountIon: netIon,
            counterparty: 'Federal Treasury (Agent Settlement)',
            tellerMark: actorMark,
            note: logEntry.note,
          });
        }

        if (txsToPrepend.length > 0) {
          batch.update(doc(db, 'registries', REGISTRY_ID, 'finance', activeBank.id), {
            emeraldBalance: Number(((activeBank.emeraldBalance ?? 0) + netEmrDelta).toFixed(2)),
            lastMovementAt: nowIso,
            transactions: [...txsToPrepend, ...(activeBank.transactions || [])].slice(0, 80),
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();
      setRemitIonInput('');
      setCollectIonInput('');
      setNoteInput('');
      notify(`Settlement ${txId} recorded cleanly`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Settlement failed.', 'error');
    } finally {
      setBusySettle(false);
    }
  };

  if (visibleShops.length === 0 || !activeShop) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
        No Agent Shops registered yet. Register an Agent Shop first to track cash collected, online sales, and 5% commissions.
      </div>
    );
  }

  const remitAmountIon = Math.min(
    stats.cashOwed,
    Math.max(1, Number(remitIonInput) || stats.cashOwed)
  );
  const collectAmountIon = Math.min(
    stats.commissionDue,
    Math.max(1, Number(collectIonInput) || stats.commissionDue)
  );
  const ownerCitizen = citizens.find((c) => c.docId === activeShop.ownerCitizenDocId);

  return (
    <div className="space-y-6">
      {/* Header & Shop Selector */}
      {!compactShopId && (
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Agent Payment Receive &amp; 5% Commission Settlements
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Settle cash collected from customers against Government 5% commissions — keep cash and settle only the net difference, remit &amp; collect separately at the Bank, or complete everything Online.
            </p>
          </div>
          {visibleShops.length > 1 && (
            <select
              value={activeShop.id}
              onChange={(e) => {
                setSelectedShopId(e.target.value);
                setSelectedBankId('');
              }}
              className="px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
            >
              {visibleShops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.officialMark} — {s.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* Shop Identity & Online Settlement Bank Account Picker */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
            <Store className="w-5 h-5 text-blue-700" />
          </div>
          <div>
            <p className="text-xs font-mono font-semibold text-blue-700">
              {activeShop.docId} · {activeShop.officialMark}
            </p>
            <h3 className="text-base font-bold text-slate-900">{activeShop.name}</h3>
            <p className="text-xs text-slate-500">
              Owner: {ownerCitizen ? `${ownerCitizen.username} (${ownerCitizen.docId})` : activeShop.ownerCitizenDocId || '—'} · Rate 5%
            </p>
          </div>
        </div>

        <div className="flex-1 max-w-md space-y-1">
          <label className="block text-[11px] font-medium text-slate-600">
            Bank Account for Online Settlements (No Branch Visit Needed)
          </label>
          {eligibleBanks.length === 0 ? (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              No active Civic Bank linked to Shop Owner ({activeShop.ownerCitizenDocId || '—'}) or Agent CZ — use <strong>Bank Cash Counter</strong> or open a bank account.
            </div>
          ) : (
            <select
              value={activeBank?.id || ''}
              onChange={(e) => setSelectedBankId(e.target.value)}
              className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
            >
              {eligibleBanks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.docId} ({b.accountType || 'Savings'}{b.accountLabel ? ` · ${b.accountLabel}` : ''}) — {(b.emeraldBalance ?? 0).toLocaleString()} EMR
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Key Financial Ledgers */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <Banknote className="w-3.5 h-3.5 text-amber-600" />
            <span>Cash Owed to Gov</span>
          </p>
          <DualCurrencyDisplay ion={stats.cashOwed} emrPerIon={emrPerIon} />
          <p className="text-[11px] font-mono text-slate-500">
            Collected {stats.cashCollected} · Remitted {stats.cashRemitted} ION
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <CreditCard className="w-3.5 h-3.5 text-blue-700" />
            <span>Online Sales (Direct to Gov)</span>
          </p>
          <DualCurrencyDisplay ion={stats.onlineSales} emrPerIon={emrPerIon} />
          <p className="text-[11px] font-mono text-slate-500">
            0 ION cash owed · Earned 5% commission
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <Coins className="w-3.5 h-3.5 text-emerald-700" />
            <span>5% Commission Due from Gov</span>
          </p>
          <DualCurrencyDisplay ion={stats.commissionDue} emrPerIon={emrPerIon} />
          <p className="text-[11px] font-mono text-slate-500">
            Earned {stats.commissionEarned} · Paid {stats.commissionPaid} ION
          </p>
        </div>

        <div
          className={`border rounded-xl p-4 space-y-1 ${
            stats.netBalanceIon < 0
              ? 'bg-amber-50/70 border-amber-200'
              : stats.netBalanceIon > 0
              ? 'bg-emerald-50/70 border-emerald-200'
              : 'bg-slate-50 border-slate-200'
          }`}
        >
          <p className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
            <Scale className="w-3.5 h-3.5" />
            <span>
              {stats.netBalanceIon < 0
                ? 'Net Agent Owes Gov'
                : stats.netBalanceIon > 0
                ? 'Net Gov Owes Agent'
                : 'Net Balanced'}
            </span>
          </p>
          <DualCurrencyDisplay ion={Math.abs(stats.netBalanceIon)} emrPerIon={emrPerIon} />
          <p className="text-[11px] text-slate-600">
            {stats.netBalanceIon < 0
              ? `Keep ${stats.commissionDue} ION commission, remit rest`
              : stats.netBalanceIon > 0
              ? `Keep ${stats.cashOwed} ION cash, collect rest`
              : 'No net cash or commission pending'}
          </p>
        </div>
      </div>

      {/* Settlement Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* 1. Net Settlement (Keep cash & deduct what you owe) */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 flex flex-col justify-between">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Scale className="w-4 h-4 text-blue-700" />
              <span>Net Settlement (Keep Cash &amp; Offset)</span>
            </div>
            <p className="text-xs text-slate-600">
              {stats.netBalanceIon < 0 ? (
                <>
                  Keep customer cash, deduct <strong>{stats.commissionDue} ION</strong> commission, and pay Gov only the remaining{' '}
                  <strong className="font-mono text-amber-800">
                    {Math.abs(stats.netBalanceIon)} ION ({ionToEmr(Math.abs(stats.netBalanceIon), emrPerIon)} EMR)
                  </strong>.
                </>
              ) : stats.netBalanceIon > 0 ? (
                <>
                  Keep <strong>{stats.cashOwed} ION</strong> cash you hold toward your commission, and collect only{' '}
                  <strong className="font-mono text-emerald-800">
                    {stats.netBalanceIon} ION ({ionToEmr(stats.netBalanceIon, emrPerIon)} EMR)
                  </strong> from Gov.
                </>
              ) : (
                <>Cash owed and commission match ({stats.cashOwed} ION). Offset both cleanly.</>
              )}
            </p>
          </div>

          <div className="space-y-2 pt-2">
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="Optional branch / settlement note..."
              className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
            />
            {stats.netBalanceIon === 0 ? (
              <button
                type="button"
                disabled={busySettle || (stats.cashOwed === 0 && stats.commissionDue === 0)}
                onClick={() =>
                  void runSettlement({
                    mode: 'NetOffset',
                    cashIon: stats.cashOwed,
                    commissionIon: stats.commissionDue,
                    cashChannel: 'Offset',
                    commissionChannel: 'Offset',
                    useBank: false,
                  })
                }
                className="w-full py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
              >
                Zero Out Even Offset
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busySettle || (stats.cashOwed === 0 && stats.commissionDue === 0)}
                  onClick={() =>
                    void runSettlement({
                      mode: 'NetOffset',
                      cashIon: stats.cashOwed,
                      commissionIon: stats.commissionDue,
                      cashChannel: stats.netBalanceIon < 0 ? 'BankCash' : 'Offset',
                      commissionChannel: stats.netBalanceIon > 0 ? 'BankCash' : 'Offset',
                      useBank: false,
                    })
                  }
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-slate-900 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-40 cursor-pointer"
                >
                  <Building2 className="w-3.5 h-3.5" />
                  <span>Bank Cash Counter</span>
                </button>
                <button
                  type="button"
                  disabled={busySettle || !activeBank || (stats.cashOwed === 0 && stats.commissionDue === 0)}
                  onClick={() =>
                    void runSettlement({
                      mode: 'NetOffset',
                      cashIon: stats.cashOwed,
                      commissionIon: stats.commissionDue,
                      cashChannel: stats.netBalanceIon < 0 ? 'OnlineBank' : 'Offset',
                      commissionChannel: stats.netBalanceIon > 0 ? 'OnlineBank' : 'Offset',
                      useBank: true,
                    })
                  }
                  className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-40 cursor-pointer"
                >
                  <Landmark className="w-3.5 h-3.5" />
                  <span>Online Bank</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* 2. Give Cash Owed to Gov */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 flex flex-col justify-between">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ArrowUpRight className="w-4 h-4 text-amber-700" />
              <span>Remit Cash Owed to Gov</span>
            </div>
            <p className="text-xs text-slate-600">
              Hand in cash collected at the Bank Counter, or remit Online from your Civic Bank account without visiting a branch.
            </p>
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Amount to Remit (Max {stats.cashOwed} ION)
              </label>
              <input
                type="number"
                min={1}
                max={Math.max(1, stats.cashOwed)}
                value={remitIonInput}
                onChange={(e) => setRemitIonInput(e.target.value)}
                placeholder={String(stats.cashOwed)}
                disabled={stats.cashOwed === 0}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2">
            <button
              type="button"
              disabled={busySettle || stats.cashOwed === 0}
              onClick={() =>
                void runSettlement({
                  mode: 'CashRemit',
                  cashIon: remitAmountIon,
                  commissionIon: 0,
                  cashChannel: 'BankCash',
                  commissionChannel: 'Offset',
                  useBank: false,
                })
              }
              className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-slate-900 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-40 cursor-pointer"
            >
              <Banknote className="w-3.5 h-3.5" />
              <span>Cash at Bank</span>
            </button>
            <button
              type="button"
              disabled={busySettle || stats.cashOwed === 0 || !activeBank}
              onClick={() =>
                void runSettlement({
                  mode: 'CashRemit',
                  cashIon: remitAmountIon,
                  commissionIon: 0,
                  cashChannel: 'OnlineBank',
                  commissionChannel: 'Offset',
                  useBank: true,
                })
              }
              className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-white bg-amber-700 rounded-lg hover:bg-amber-800 disabled:opacity-40 cursor-pointer"
            >
              <Landmark className="w-3.5 h-3.5" />
              <span>Pay Online</span>
            </button>
          </div>
        </div>

        {/* 3. Collect 5% Commission */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 flex flex-col justify-between">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ArrowDownLeft className="w-4 h-4 text-emerald-700" />
              <span>Collect 5% Commission from Gov</span>
            </div>
            <p className="text-xs text-slate-600">
              Receive your 5% earnings in cash at a Bank branch OR deposit directly into your Civic Bank account online.
            </p>
            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1">
                Commission to Collect (Max {stats.commissionDue} ION)
              </label>
              <input
                type="number"
                min={1}
                max={Math.max(1, stats.commissionDue)}
                value={collectIonInput}
                onChange={(e) => setCollectIonInput(e.target.value)}
                placeholder={String(stats.commissionDue)}
                disabled={stats.commissionDue === 0}
                className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="space-y-2 pt-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busySettle || stats.commissionDue === 0}
                onClick={() =>
                  void runSettlement({
                    mode: 'CommissionCollect',
                    cashIon: 0,
                    commissionIon: collectAmountIon,
                    cashChannel: 'Offset',
                    commissionChannel: 'BankCash',
                    useBank: false,
                  })
                }
                className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-slate-900 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-40 cursor-pointer"
              >
                <Banknote className="w-3.5 h-3.5" />
                <span>Cash at Bank</span>
              </button>
              <button
                type="button"
                disabled={busySettle || stats.commissionDue === 0 || !activeBank}
                onClick={() =>
                  void runSettlement({
                    mode: 'CommissionCollect',
                    cashIon: 0,
                    commissionIon: collectAmountIon,
                    cashChannel: 'Offset',
                    commissionChannel: 'OnlineBank',
                    useBank: true,
                  })
                }
                className="inline-flex items-center justify-center gap-1.5 py-2 px-2.5 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-40 cursor-pointer"
              >
                <Landmark className="w-3.5 h-3.5" />
                <span>Receive Online</span>
              </button>
            </div>

            {activeBank && stats.cashOwed > 0 && stats.commissionDue > 0 && (
              <button
                type="button"
                disabled={busySettle}
                onClick={() =>
                  void runSettlement({
                    mode: 'DualOnline',
                    cashIon: stats.cashOwed,
                    commissionIon: stats.commissionDue,
                    cashChannel: 'OnlineBank',
                    commissionChannel: 'OnlineBank',
                    useBank: true,
                  })
                }
                className="w-full py-1.5 px-2.5 text-[11px] font-medium text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-40 cursor-pointer"
              >
                Pay Cash &amp; Receive 5% Commission Both Online ({activeBank.docId})
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Approved Shop Sales Breakdown (Cash vs Online) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              Recent Approved Agent Orders (Cash vs Online)
            </h3>
          </div>
          <span className="text-xs font-mono text-slate-500">{shopApprovals.length} recent</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
              <tr>
                <th className="py-2 px-4">Doc ID</th>
                <th className="py-2 px-4">Order Summary</th>
                <th className="py-2 px-4">Payment Channel</th>
                <th className="py-2 px-4 text-right">Sale Amount</th>
                <th className="py-2 px-4 text-right">5% Commission</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shopApprovals.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 px-4 text-center text-slate-400">
                    No approved Agent orders logged for this shop yet.
                  </td>
                </tr>
              ) : (
                shopApprovals.map((a) => {
                  const isOnline = a.paymentMethod === 'Online' || a.paidViaOnline;
                  const commIon = a.amountIon > 0 ? Math.max(1, Math.round(a.amountIon * (activeShop.commissionRate ?? 0.05))) : 0;
                  return (
                    <tr key={a.id}>
                      <td className="py-2 px-4 font-mono font-semibold text-slate-900">
                        {a.targetDocId}
                      </td>
                      <td className="py-2 px-4 text-slate-700">{a.summary}</td>
                      <td className="py-2 px-4">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium ${
                            isOnline
                              ? 'bg-blue-50 text-blue-800 border border-blue-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {isOnline ? 'Online → Gov Direct' : 'Cash Collected (Agent Owes)'}
                        </span>
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums">
                        {a.amountIon} ION
                      </td>
                      <td className="py-2 px-4 text-right font-mono font-semibold text-emerald-700 tabular-nums">
                        +{commIon} ION
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Settlement Ledger History */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              Settlement Ledger History ({(activeShop.settlementHistory || []).length})
            </h3>
          </div>
        </div>
        <FindBar
          value={historyFind}
          onChange={setHistoryFind}
          placeholder="Search settlements by STL ID, mode, Bank ID, or note..."
          matchCount={filteredHistory.length}
          totalCount={(activeShop.settlementHistory || []).length}
          compact
        />
        <div className="space-y-2 max-h-64 overflow-y-auto">
          {filteredHistory.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-4">
              No settlements recorded yet.
            </p>
          ) : (
            filteredHistory.map((l) => (
              <div
                key={l.id}
                className="border border-slate-200 rounded-lg p-3 text-xs flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2 font-mono">
                    <span className="font-bold text-blue-700">{l.txId}</span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-600">{l.timestamp}</span>
                    <span className="text-slate-400">·</span>
                    <span className="font-semibold text-slate-800">{l.mode}</span>
                    {l.bankDocId && (
                      <span className="text-emerald-700">({l.bankDocId})</span>
                    )}
                  </div>
                  <p className="text-slate-700">{l.note}</p>
                  <p className="text-[11px] font-mono text-slate-500">
                    Cash Settled: {l.cashSettledIon} ION ({l.cashChannel}) · Commission Settled: {l.commissionSettledIon} ION ({l.commissionChannel}) · Actor {l.actorMark}
                  </p>
                </div>
                <div className="text-right font-mono shrink-0">
                  <span
                    className={`font-bold ${
                      l.netDirection === 'GovToAgent'
                        ? 'text-emerald-700'
                        : l.netDirection === 'AgentToGov'
                        ? 'text-amber-700'
                        : 'text-slate-700'
                    }`}
                  >
                    {l.netDirection === 'GovToAgent'
                      ? `+${l.netAmountIon} ION to Agent`
                      : l.netDirection === 'AgentToGov'
                      ? `-${l.netAmountIon} ION to Gov`
                      : 'Even Offset'}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
