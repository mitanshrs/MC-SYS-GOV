import React, { useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { BankTransaction, FinanceRecord } from '../types/civic';
import {
  buildTransactionRefundPlan,
  executeTransactionRefundPlan,
  findCounterpartyLegs,
  isTransactionRefundable,
  RefundActorRole,
  RefundScope,
  RefundUpsertDocFn,
} from '../lib/transactionRefund';

interface TransactionRefundControlProps {
  tx: BankTransaction;
  sourceBank: FinanceRecord;
  bankAccounts: FinanceRecord[];
  bankCards: FinanceRecord[];
  merchants: FinanceRecord[];
  upsertDoc: RefundUpsertDocFn;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
  actorMark: string;
  actorRole?: RefundActorRole;
  allowBusinessQuickPayRefund?: boolean;
  /** Restrict refunds to incoming (+) customer payment transactions only. */
  businessRefundOnly?: boolean;
  /** Set true when a Bank Branch Manager / Gov operator is acting (allows ledger reversals on business accounts). */
  isOperatorOverride?: boolean;
  label?: string;
}

export function TransactionRefundControl({
  tx,
  sourceBank,
  bankAccounts,
  bankCards,
  merchants,
  upsertDoc,
  notify,
  actorMark,
  actorRole,
  allowBusinessQuickPayRefund = false,
  businessRefundOnly = false,
  isOperatorOverride = false,
  label,
}: TransactionRefundControlProps) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<RefundScope>('both');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const resolvedRole: RefundActorRole =
    actorRole ||
    (isOperatorOverride
      ? 'operator'
      : businessRefundOnly || allowBusinessQuickPayRefund || sourceBank.accountType === 'Business'
        ? 'business'
        : 'citizen');

  const eligibility = useMemo(
    () =>
      isTransactionRefundable(tx, merchants, {
        actorRole: resolvedRole,
        allowBusinessQuickPayRefund,
        businessRefundOnly: resolvedRole === 'business',
        isOperatorOverride: resolvedRole === 'operator',
        sourceBank,
        bankAccounts,
      }),
    [tx, merchants, resolvedRole, allowBusinessQuickPayRefund, sourceBank, bankAccounts]
  );

  const counterpartyLegs = useMemo(
    () => findCounterpartyLegs(tx, sourceBank, bankAccounts),
    [tx, sourceBank, bankAccounts]
  );

  const forceBothSides = Boolean(eligibility.forceBothSides);
  const buttonLabel = label || eligibility.recommendedLabel || 'Refund';

  if (tx.refunded || tx.disputeStatus === 'Refunded') {
    return null;
  }

  if (!eligibility.refundable) {
    if (eligibility.isQuickPayBlocked) {
      return (
        <span
          className="text-[10px] font-medium text-amber-700"
          title={eligibility.reason}
        >
          Non-refundable
        </span>
      );
    }
    return null;
  }

  const handleConfirmRefund = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const effectiveScope: RefundScope = forceBothSides
        ? 'both'
        : counterpartyLegs.length > 0
          ? scope
          : 'single';
      const plan = buildTransactionRefundPlan({
        tx,
        sourceBank,
        scope: effectiveScope,
        bankAccounts,
        bankCards,
        merchants,
        reason,
        actorMark,
        actorRole: resolvedRole,
        allowBusinessQuickPayRefund,
        businessRefundOnly: resolvedRole === 'business',
        isOperatorOverride: resolvedRole === 'operator',
      });
      await executeTransactionRefundPlan(plan, upsertDoc, actorMark);
      setOpen(false);
      setReason('');
      notify(
        `${resolvedRole === 'citizen' ? 'Transfer undone' : 'Refund'} ${plan.refundReceiptId} issued (${plan.scope === 'both' ? 'Both Sides' : 'Single Side'}): ${plan.summaryLines.join(' · ')}`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Refund failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setScope(forceBothSides || counterpartyLegs.length > 0 ? 'both' : 'single');
          setOpen(true);
        }}
        className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700 hover:text-indigo-900 underline cursor-pointer"
        title={
          resolvedRole === 'citizen'
            ? 'Undo this received player transfer and return funds to sender (both sides only)'
            : forceBothSides
              ? 'Issue a two-sided Refund receipt (keeps original record)'
              : 'Undo this transaction by issuing a Refund receipt (keeps original record)'
        }
      >
        <RotateCcw className="w-3 h-3" />
        <span>{buttonLabel}</span>
      </button>
    );
  }

  return (
    <div className="mt-1.5 rounded-lg border border-indigo-200 bg-indigo-50/80 p-2.5 space-y-2 text-[11px] w-full">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold text-indigo-950">
          {resolvedRole === 'citizen'
            ? `Undo Transfer ${tx.txId || tx.type} (returns to sender)`
            : `Issue Refund for ${tx.txId || tx.type} (keeps original entry)`}
        </p>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-[10px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          Cancel
        </button>
      </div>

      {forceBothSides ? (
        <p className="text-[10px] font-medium text-indigo-900">
          {resolvedRole === 'citizen'
            ? `Both sides only — deducts from ${sourceBank.docId} and returns funds to the sender.`
            : `Both sides only — reverses both ${sourceBank.docId} and the customer account (${counterpartyLegs.length + 1} accounts).`}
        </p>
      ) : counterpartyLegs.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1 cursor-pointer text-indigo-900 font-medium">
            <input
              type="radio"
              name={`rf_scope_${tx.id}`}
              checked={scope === 'both'}
              onChange={() => setScope('both')}
            />
            <span>Undo Both Sides ({counterpartyLegs.length + 1} accounts)</span>
          </label>
          <label className="inline-flex items-center gap-1 cursor-pointer text-slate-700">
            <input
              type="radio"
              name={`rf_scope_${tx.id}`}
              checked={scope === 'single'}
              onChange={() => setScope('single')}
            />
            <span>Just This Side ({sourceBank.docId})</span>
          </label>
        </div>
      ) : null}

      <input
        type="text"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={
          resolvedRole === 'citizen'
            ? 'Reason (e.g. Sent by mistake / Returning funds)...'
            : 'Reason (e.g. Sent twice / Wrong amount / Customer refund)...'
        }
        className="w-full px-2 py-1 text-[11px] bg-white border border-indigo-300 rounded"
      />

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleConfirmRefund()}
          className="px-2.5 py-1 text-[10px] font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 rounded cursor-pointer"
        >
          {busy
            ? 'Processing...'
            : resolvedRole === 'citizen'
              ? 'Confirm Undo'
              : 'Confirm Refund'}
        </button>
      </div>
    </div>
  );
}
