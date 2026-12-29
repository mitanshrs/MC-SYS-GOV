import React, { useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { BankTransaction, FinanceRecord } from '../types/civic';
import {
  buildTransactionRefundPlan,
  executeTransactionRefundPlan,
  findCounterpartyLegs,
  isTransactionRefundable,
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
  allowBusinessQuickPayRefund?: boolean;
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
  allowBusinessQuickPayRefund = false,
  label = 'Refund',
}: TransactionRefundControlProps) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<RefundScope>('both');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const eligibility = useMemo(
    () => isTransactionRefundable(tx, merchants, { allowBusinessQuickPayRefund }),
    [tx, merchants, allowBusinessQuickPayRefund]
  );

  const counterpartyLegs = useMemo(
    () => findCounterpartyLegs(tx, sourceBank, bankAccounts),
    [tx, sourceBank, bankAccounts]
  );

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
      const effectiveScope: RefundScope = counterpartyLegs.length > 0 ? scope : 'single';
      const plan = buildTransactionRefundPlan({
        tx,
        sourceBank,
        scope: effectiveScope,
        bankAccounts,
        bankCards,
        merchants,
        reason,
        actorMark,
        allowBusinessQuickPayRefund,
      });
      await executeTransactionRefundPlan(plan, upsertDoc, actorMark);
      setOpen(false);
      setReason('');
      notify(
        `Refund ${plan.refundReceiptId} issued (${plan.scope === 'both' ? 'Both Sides' : 'Single Side'}): ${plan.summaryLines.join(' · ')}`,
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
          setScope(counterpartyLegs.length > 0 ? 'both' : 'single');
          setOpen(true);
        }}
        className="inline-flex items-center gap-1 text-[10px] font-semibold text-indigo-700 hover:text-indigo-900 underline cursor-pointer"
        title="Undo this transaction by issuing a Refund receipt (keeps original record)"
      >
        <RotateCcw className="w-3 h-3" />
        <span>{label}</span>
      </button>
    );
  }

  return (
    <div className="mt-1.5 rounded-lg border border-indigo-200 bg-indigo-50/80 p-2.5 space-y-2 text-[11px] w-full">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold text-indigo-950">
          Issue Refund for {tx.txId || tx.type} (keeps original entry)
        </p>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-[10px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
        >
          Cancel
        </button>
      </div>

      {counterpartyLegs.length > 0 && (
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
      )}

      <input
        type="text"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Reason (e.g. Sent twice / Wrong amount / Customer refund)..."
        className="w-full px-2 py-1 text-[11px] bg-white border border-indigo-300 rounded"
      />

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleConfirmRefund()}
          className="px-2.5 py-1 text-[10px] font-semibold text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 rounded cursor-pointer"
        >
          {busy ? 'Processing...' : 'Confirm Refund'}
        </button>
      </div>
    </div>
  );
}
