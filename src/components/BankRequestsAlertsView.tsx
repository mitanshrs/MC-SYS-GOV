import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Bell,
  Check,
  CheckCheck,
  Copy,
  KeyRound,
  ShieldAlert,
  X,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { FinanceRecord } from '../types/civic';
import { formatMat, generateDocId } from '../lib/currency';
import { FindBar } from './FindBar';

type SubFilter = 'all' | 'codes' | 'transfers' | 'alerts';

export function BankRequestsAlertsView({
  scopedCitizenDocId,
  isGovMode = false,
}: {
  scopedCitizenDocId?: string;
  isGovMode?: boolean;
}) {
  const {
    citizens,
    bankAccounts,
    bankCards,
    bankRequests,
    bankAlerts,
    operatorSession,
    upsertDoc,
    notify,
  } = useCivic();

  const [subFilter, setSubFilter] = useState<SubFilter>('all');
  const [findQuery, setFindQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const canApproveBranchTransfers = Boolean(
    isGovMode &&
      operatorSession &&
      (operatorSession.rank === 'Bank Branch Manager' ||
        operatorSession.canApproveGovWorker ||
        operatorSession.canApproveOfficialGov)
  );

  // Branch-locked tellers (non-managers) only see items touching their assigned branch
  const tellerLockedBranchCodes = useMemo(() => {
    if (!isGovMode || !operatorSession || canApproveBranchTransfers) return [];
    const codes = new Set<string>();
    if (operatorSession.assignedCheckpointCode) {
      codes.add(operatorSession.assignedCheckpointCode.toUpperCase());
    }
    for (const c of operatorSession.allowedCheckpointCodes || []) {
      codes.add(c.toUpperCase());
    }
    return Array.from(codes);
  }, [isGovMode, operatorSession, canApproveBranchTransfers]);

  const visibleRequests = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    return bankRequests
      .filter((r) => {
        if (scopedCitizenDocId) {
          return r.citizenDocId === scopedCitizenDocId;
        }
        if (tellerLockedBranchCodes.length > 0) {
          const fromB = (r.fromBranchCode || '').toUpperCase();
          const toB = (r.toBranchCode || '').toUpperCase();
          const br = (r.branchCode || '').toUpperCase();
          if (
            !tellerLockedBranchCodes.includes(fromB) &&
            !tellerLockedBranchCodes.includes(toB) &&
            !tellerLockedBranchCodes.includes(br)
          ) {
            return false;
          }
        }
        return true;
      })
      .filter((r) => {
        if (!q) return true;
        const cz = citizens.find((c) => c.docId === r.citizenDocId);
        return [
          r.docId,
          r.requestType || '',
          r.citizenDocId || '',
          cz?.username || '',
          r.bankDocId || '',
          r.fromBranchCode || '',
          r.toBranchCode || '',
          r.toBranchName || '',
          r.branchCode || '',
          r.reason || '',
          r.status || '',
          r.madeByMark || '',
          r.approvedByMark || '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const aPend = a.status === 'Pending' ? 0 : 1;
        const bPend = b.status === 'Pending' ? 0 : 1;
        if (aPend !== bPend) return aPend - bPend;
        return b.id.localeCompare(a.id);
      });
  }, [bankRequests, scopedCitizenDocId, tellerLockedBranchCodes, findQuery, citizens]);

  const visibleAlerts = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    return bankAlerts
      .filter((a) => {
        if (scopedCitizenDocId) {
          return a.citizenDocId === scopedCitizenDocId;
        }
        if (tellerLockedBranchCodes.length > 0) {
          const br = (a.branchCode || '').toUpperCase();
          if (br && !tellerLockedBranchCodes.includes(br)) return false;
        }
        return true;
      })
      .filter((a) => {
        if (!q) return true;
        const cz = citizens.find((c) => c.docId === a.citizenDocId);
        return [
          a.docId,
          a.alertType || '',
          a.severity || '',
          a.title || '',
          a.message || '',
          a.citizenDocId || '',
          cz?.username || '',
          a.bankDocId || '',
          a.branchCode || '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        const aUnread = a.read ? 1 : 0;
        const bUnread = b.read ? 1 : 0;
        if (aUnread !== bUnread) return aUnread - bUnread;
        return b.id.localeCompare(a.id);
      });
  }, [bankAlerts, scopedCitizenDocId, tellerLockedBranchCodes, findQuery, citizens]);

  const otpRequests = visibleRequests.filter((r) => r.requestType === 'WithdrawalCode');
  const branchTransferRequests = visibleRequests.filter(
    (r) => r.requestType === 'BranchTransfer'
  );
  const activePendingOtps = otpRequests.filter((r) => r.status === 'Pending');
  const pendingTransfers = branchTransferRequests.filter((r) => r.status === 'Pending');
  const unreadAlerts = visibleAlerts.filter((a) => !a.read);

  const handleCancelOtp = async (req: FinanceRecord) => {
    setBusyId(req.id);
    try {
      await upsertDoc(
        'finance',
        req.id,
        {
          status: 'Expired',
          reason: isGovMode
            ? `Cancelled by ${operatorSession?.officialMark || 'Staff'}`
            : 'Cancelled by account holder in Bank App',
        },
        false
      );
      notify(`Verification code ${req.docId} marked expired`, 'info');
    } catch {
      // Error toast already surfaced by CivicContext
    } finally {
      setBusyId(null);
    }
  };

  const handleApproveTransfer = async (req: FinanceRecord) => {
    if (!canApproveBranchTransfers || !operatorSession) {
      notify('Only a Bank Branch Manager or Government Approver can approve branch changes', 'error');
      return;
    }
    const targetAccount = bankAccounts.find(
      (b) => b.id === req.bankAccountId || b.docId === req.bankDocId
    );
    if (!targetAccount) {
      notify(`Bank account ${req.bankDocId || ''} could not be found`, 'error');
      return;
    }
    setBusyId(req.id);
    try {
      const now = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const newBranchCode = req.toBranchCode || targetAccount.branchCode || 'BR-MC01-MAIN';
      const newBranchName = req.toBranchName || newBranchCode;
      const newAreaCode = req.toAreaCode || targetAccount.areaCode || 'MC-01';

      // 1. Update bank account home branch & log ledger entry
      await upsertDoc(
        'finance',
        targetAccount.id,
        {
          branchCode: newBranchCode,
          branchName: newBranchName,
          areaCode: newAreaCode,
          transactions: [
            {
              id: `tx_${Date.now()}`,
              txId: req.docId,
              timestamp: now,
              type: 'BranchTransfer',
              branchCode: newBranchCode,
              branchName: newBranchName,
              tellerMark: operatorSession.officialMark,
              note: `Branch transferred from ${req.fromBranchCode || targetAccount.branchCode || 'Prior Branch'} to ${newBranchCode} (${newBranchName}) — Approved by ${operatorSession.officialMark}`,
            },
            ...(targetAccount.transactions || []),
          ].slice(0, 100),
        },
        false
      );

      // 2. Sync branchCode on all cards linked to this account
      const linkedCards = bankCards.filter(
        (c) => c.bankAccountId === targetAccount.id || c.bankDocId === targetAccount.docId
      );
      for (const card of linkedCards) {
        await upsertDoc('finance', card.id, { branchCode: newBranchCode }, false);
      }

      // 3. Mark Branch Transfer Request Approved
      await upsertDoc(
        'finance',
        req.id,
        {
          status: 'Approved',
          approvedByMark: operatorSession.officialMark,
          approvalStatus: 'Approved',
        },
        false
      );

      // 4. Send Bank App Alert to citizen
      const alertDocId = generateDocId('ALR', newAreaCode);
      await upsertDoc(
        'finance',
        `fin_alr_${Date.now()}`,
        {
          kind: 'bank_alert',
          docId: alertDocId,
          citizenDocId: req.citizenDocId || targetAccount.citizenDocId || '',
          bankAccountId: targetAccount.id,
          bankDocId: targetAccount.docId,
          branchCode: newBranchCode,
          alertType: 'BranchChange',
          severity: 'info',
          title: `Branch Transfer Approved (${targetAccount.docId})`,
          message: `Your account ${targetAccount.docId} is now managed by ${newBranchName} (${newBranchCode}), approved by ${operatorSession.officialMark}.`,
          read: false,
          status: 'Active',
          madeByMark: operatorSession.officialMark,
          approvedByMark: operatorSession.officialMark,
          approvalStatus: 'Approved',
        },
        true
      );

      notify(`Approved branch transfer ${req.docId} → ${newBranchCode}`, 'success');
    } catch {
      // Error toast already surfaced by CivicContext
    } finally {
      setBusyId(null);
    }
  };

  const handleDeclineTransfer = async (req: FinanceRecord) => {
    if (!canApproveBranchTransfers || !operatorSession) {
      notify('Only a Bank Branch Manager or Government Approver can decline branch changes', 'error');
      return;
    }
    setBusyId(req.id);
    try {
      await upsertDoc(
        'finance',
        req.id,
        {
          status: 'Declined',
          approvedByMark: operatorSession.officialMark,
          approvalStatus: 'Declined',
        },
        false
      );
      const alertDocId = generateDocId('ALR', req.toAreaCode || 'BNK');
      await upsertDoc(
        'finance',
        `fin_alr_${Date.now()}`,
        {
          kind: 'bank_alert',
          docId: alertDocId,
          citizenDocId: req.citizenDocId || '',
          bankAccountId: req.bankAccountId,
          bankDocId: req.bankDocId,
          branchCode: req.fromBranchCode || req.toBranchCode,
          alertType: 'BranchChange',
          severity: 'warning',
          title: `Branch Transfer Declined (${req.bankDocId || req.docId})`,
          message: `Transfer request ${req.docId} from ${req.fromBranchCode || '—'} to ${req.toBranchCode || '—'} was declined by ${operatorSession.officialMark}.`,
          read: false,
          status: 'Active',
          madeByMark: operatorSession.officialMark,
          approvedByMark: operatorSession.officialMark,
          approvalStatus: 'Approved',
        },
        true
      );
      notify(`Declined branch transfer ${req.docId}`, 'info');
    } catch {
      // Error toast already surfaced by CivicContext
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAlertRead = async (alert: FinanceRecord) => {
    setBusyId(alert.id);
    try {
      await upsertDoc('finance', alert.id, { read: true }, false);
    } catch {
      // Error toast already surfaced by CivicContext
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      for (const a of unreadAlerts) {
        await upsertDoc('finance', a.id, { read: true }, false);
      }
      notify('All visible alerts marked as read', 'success');
    } catch {
      // Error toast already surfaced by CivicContext
    }
  };

  const showCodes = subFilter === 'all' || subFilter === 'codes';
  const showTransfers = subFilter === 'all' || subFilter === 'transfers';
  const showAlerts = subFilter === 'all' || subFilter === 'alerts';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            {isGovMode ? 'Bank Requests & Security Alerts' : 'Bank App Requests & Alerts'}
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            {isGovMode
              ? 'Approve branch change requests from other branches, monitor high-value payment alerts, and track live withdrawal verification codes.'
              : 'Read live 6-digit Bank App verification codes for high-value withdrawals, track branch change requests, and review big payment alerts.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          {(
            [
              { id: 'all', label: 'All' },
              {
                id: 'codes',
                label: `App Codes${activePendingOtps.length > 0 ? ` (${activePendingOtps.length})` : ''}`,
              },
              {
                id: 'transfers',
                label: `Branch Requests${pendingTransfers.length > 0 ? ` (${pendingTransfers.length})` : ''}`,
              },
              {
                id: 'alerts',
                label: `Alerts${unreadAlerts.length > 0 ? ` (${unreadAlerts.length})` : ''}`,
              },
            ] as { id: SubFilter; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubFilter(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                subFilter === t.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      <FindBar
        value={findQuery}
        onChange={setFindQuery}
        placeholder="Find by BTR-, OTP-, ALR-, BK- account, branch code, username, or alert message..."
        matchCount={visibleRequests.length + visibleAlerts.length}
        totalCount={
          (scopedCitizenDocId
            ? bankRequests.filter((r) => r.citizenDocId === scopedCitizenDocId).length +
              bankAlerts.filter((a) => a.citizenDocId === scopedCitizenDocId).length
            : bankRequests.length + bankAlerts.length)
        }
      />

      {/* Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Active Withdrawal Verification Codes</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-blue-700 mt-1">
            {activePendingOtps.length}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {isGovMode
              ? 'Codes are visible only in the citizen’s Bank App'
              : 'Share your 6-digit code with your home branch teller'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Pending Branch Transfer Requests</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
            {pendingTransfers.length}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {canApproveBranchTransfers
              ? 'Manager approval required to move account home branch'
              : 'Reviewed by a Bank Branch Manager or Gov Approver'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Unread Big Payment &amp; Security Alerts</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-red-700 mt-1">
            {unreadAlerts.length}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {visibleAlerts.length} total banking notification{visibleAlerts.length === 1 ? '' : 's'}
          </p>
        </div>
      </div>

      {/* SECTION 1: BANK APP WITHDRAWAL VERIFICATION CODES (OTP) */}
      {showCodes && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Bank App Withdrawal Verification Codes (OTP)
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {otpRequests.length} record{otpRequests.length === 1 ? '' : 's'}
            </span>
          </div>

          {otpRequests.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No withdrawal verification codes requested yet. When an in-branch withdrawal exceeds the Username Verification Limit, the teller sends a 6-digit code here.
            </p>
          ) : (
            <div className="space-y-3">
              {otpRequests.map((req) => {
                const cz = citizens.find((c) => c.docId === req.citizenDocId);
                const isPending = req.status === 'Pending';
                return (
                  <div
                    key={req.id}
                    className={`border rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 ${
                      isPending
                        ? 'bg-blue-50/70 border-blue-200'
                        : 'bg-slate-50/70 border-slate-200'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                        <span className="font-bold text-blue-800">{req.docId}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-semibold text-slate-900">{req.bankDocId}</span>
                        <span className="text-slate-400">·</span>
                        <span className="text-slate-600">{req.branchCode}</span>
                        <span
                          className={`font-sans text-[11px] font-semibold ${
                            req.status === 'Pending'
                              ? 'text-blue-700'
                              : req.status === 'Used'
                              ? 'text-emerald-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700">
                        Holder:{' '}
                        <strong className="font-mono text-slate-900">
                          {cz ? `${cz.username} (${req.citizenDocId})` : req.citizenDocId}
                        </strong>{' '}
                        · Requested Withdrawal:{' '}
                        <strong className="font-mono text-slate-900">
                          {req.requestedAmountEmr
                            ? `${req.requestedAmountEmr.toLocaleString()} EMR`
                            : req.requestedAmountIon
                            ? `${formatMat(req.requestedAmountIon)} (${req.requestedAmountIon} ION)`
                            : 'Counter Withdrawal'}
                        </strong>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Requested by Teller: <span className="font-mono">{req.madeByMark}</span>
                        {req.reason ? ` · ${req.reason}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      {!isGovMode && isPending && req.verificationCode ? (
                        <div className="flex items-center gap-2 bg-white border border-blue-300 rounded-lg px-3.5 py-2">
                          <div>
                            <p className="text-[10px] uppercase tracking-wider text-blue-700 font-semibold">
                              Verification Code
                            </p>
                            <p className="text-xl font-bold font-mono tracking-[0.2em] text-slate-900 tabular-nums">
                              {req.verificationCode}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(req.verificationCode || '');
                              notify('Copied 6-digit verification code', 'info');
                            }}
                            className="p-1.5 text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer"
                            title="Copy code"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                        </div>
                      ) : isGovMode && isPending ? (
                        <span className="px-3 py-1.5 text-xs font-mono text-blue-800 bg-white border border-blue-200 rounded-lg">
                          •••••• (Read from Citizen Bank App)
                        </span>
                      ) : null}

                      {isPending && (
                        <button
                          type="button"
                          disabled={busyId === req.id}
                          onClick={() => void handleCancelOtp(req)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 disabled:opacity-50 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Cancel</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECTION 2: BRANCH TRANSFER REQUESTS */}
      {showTransfers && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ArrowRightLeft className="w-4 h-4 text-amber-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Account Branch Change Requests (Manager Approval)
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {branchTransferRequests.length} request{branchTransferRequests.length === 1 ? '' : 's'}
            </span>
          </div>

          {branchTransferRequests.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No branch transfer requests logged. To move a bank account to a different branch, visit the new branch so their teller can send a transfer request to the Manager.
            </p>
          ) : (
            <div className="space-y-3">
              {branchTransferRequests.map((req) => {
                const cz = citizens.find((c) => c.docId === req.citizenDocId);
                const isPending = req.status === 'Pending';
                return (
                  <div
                    key={req.id}
                    className={`border rounded-xl p-4 flex flex-wrap items-center justify-between gap-4 ${
                      isPending
                        ? 'bg-amber-50/50 border-amber-200'
                        : 'bg-slate-50/60 border-slate-200'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                        <span className="font-bold text-slate-900">{req.docId}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-semibold text-blue-700">{req.bankDocId}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-semibold text-slate-800">
                          {req.fromBranchCode || '—'} → {req.toBranchCode || '—'}
                        </span>
                        <span
                          className={`font-sans text-[11px] font-semibold ${
                            req.status === 'Approved'
                              ? 'text-emerald-700'
                              : req.status === 'Declined'
                              ? 'text-red-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700">
                        Account Holder:{' '}
                        <strong className="font-mono text-slate-900">
                          {cz ? `${cz.username} (${req.citizenDocId})` : req.citizenDocId}
                        </strong>{' '}
                        · Target Branch: <strong>{req.toBranchName || req.toBranchCode}</strong>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Requested by: <span className="font-mono">{req.madeByMark}</span>
                        {req.approvedByMark && req.status !== 'Pending'
                          ? ` · Reviewed by: ${req.approvedByMark}`
                          : ''}
                        {req.reason ? ` · Note: ${req.reason}` : ''}
                      </p>
                    </div>

                    {isPending && canApproveBranchTransfers && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyId === req.id}
                          onClick={() => void handleApproveTransfer(req)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Approve Transfer</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === req.id}
                          onClick={() => void handleDeclineTransfer(req)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Decline</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: BIG PAYMENT & BANKING ALERTS */}
      {showAlerts && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-slate-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Big Payment &amp; Account Activity Alerts
              </h3>
            </div>
            {unreadAlerts.length > 0 && (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Mark All Read ({unreadAlerts.length})</span>
              </button>
            )}
          </div>

          {visibleAlerts.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center">
              No banking alerts yet. Big UPI payments, large withdrawals/deposits, card charges, branch transfers, and limit changes appear here automatically.
            </p>
          ) : (
            <div className="space-y-2.5">
              {visibleAlerts.map((alert) => {
                const cz = citizens.find((c) => c.docId === alert.citizenDocId);
                const isHigh = alert.severity === 'high' || alert.alertType === 'BigPayment';
                const isWarn = alert.severity === 'warning';
                return (
                  <div
                    key={alert.id}
                    className={`border rounded-xl p-4 flex flex-wrap items-start justify-between gap-3 ${
                      !alert.read
                        ? isHigh
                          ? 'bg-red-50/70 border-red-200'
                          : isWarn
                          ? 'bg-amber-50/70 border-amber-200'
                          : 'bg-blue-50/50 border-blue-200'
                        : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="mt-0.5 shrink-0">
                        {isHigh ? (
                          <ShieldAlert className="w-4 h-4 text-red-700" />
                        ) : isWarn ? (
                          <AlertTriangle className="w-4 h-4 text-amber-700" />
                        ) : (
                          <Bell className="w-4 h-4 text-blue-700" />
                        )}
                      </div>
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-slate-700">
                            {alert.docId}
                          </span>
                          <span
                            className={`text-[11px] font-semibold ${
                              isHigh
                                ? 'text-red-700'
                                : isWarn
                                ? 'text-amber-700'
                                : 'text-blue-700'
                            }`}
                          >
                            {alert.alertType === 'BigPayment'
                              ? 'BIG PAYMENT ALERT'
                              : alert.alertType === 'WithdrawalCode'
                              ? 'APP CODE SENT'
                              : alert.alertType === 'BranchChange'
                              ? 'BRANCH UPDATE'
                              : alert.alertType === 'LimitChange'
                              ? 'LIMIT UPDATED'
                              : 'CARD ACTIVITY'}
                          </span>
                          {!alert.read && (
                            <span className="text-[10px] font-mono font-bold text-blue-700">
                              NEW
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-semibold text-slate-900">
                          {alert.title || 'Banking Notification'}
                        </p>
                        <p className="text-xs text-slate-700">{alert.message}</p>
                        <p className="text-[11px] font-mono text-slate-500">
                          {alert.bankDocId ? `${alert.bankDocId}` : ''}
                          {cz ? ` · ${cz.username} (${cz.docId})` : alert.citizenDocId ? ` · ${alert.citizenDocId}` : ''}
                          {alert.branchCode ? ` · ${alert.branchCode}` : ''}
                          {alert.amountEmr !== undefined && alert.amountEmr > 0
                            ? ` · ${alert.amountEmr.toLocaleString()} EMR`
                            : ''}
                        </p>
                      </div>
                    </div>

                    {!alert.read && (
                      <button
                        type="button"
                        disabled={busyId === alert.id}
                        onClick={() => void handleMarkAlertRead(alert)}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        Mark Read
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
