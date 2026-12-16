import React from 'react';
import { CheckCircle2, Copy, Hash, Send, XCircle } from 'lucide-react';
import { FinanceRecord } from '../types/civic';

interface DynamicUpiQrCardProps {
  request: FinanceRecord;
  onCopy?: (val: string, label: string) => void;
  onCancel?: () => void;
  compact?: boolean;
}

export function formatPaymentNumberDisplay(num?: string): string {
  const clean = (num || '').replace(/\D/g, '');
  if (clean.length === 8) {
    return `${clean.slice(0, 4)} ${clean.slice(4)}`;
  }
  return clean || num || '—';
}

export function DynamicUpiQrCard({
  request,
  onCopy,
  onCancel,
  compact = false,
}: DynamicUpiQrCardProps) {
  const paymentNum = request.paymentNumber || request.docId;
  const amountEmr = request.amountEmr ?? 0;
  const isPaid = request.status === 'Paid';
  const isCancelled =
    request.status === 'Expired' ||
    request.status === 'Declined' ||
    request.status === 'Cancelled';
  const isGovTreasuryDirect =
    request.branchCode === 'GOV-AGENT' ||
    request.branchCode === 'GOV-CHECKOUT' ||
    request.bankDocId === 'GOV-TREASURY';

  return (
    <div
      className={`border rounded-2xl ${compact ? 'p-3.5' : 'p-4 sm:p-5'} space-y-3 ${
        isPaid
          ? 'bg-emerald-50/70 border-emerald-200'
          : isCancelled
            ? 'bg-slate-50 border-slate-200 opacity-80'
            : 'bg-white border-slate-200 shadow-xs'
      }`}
    >
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 flex items-center justify-center shrink-0">
              <Hash className="w-4 h-4" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Payment Number · {request.docId}
              </p>
              <p className="text-xl sm:text-2xl font-bold font-mono tracking-wider text-slate-900 tabular-nums">
                {formatPaymentNumberDisplay(paymentNum)}
              </p>
            </div>
          </div>
          <span
            className={`px-2.5 py-1 text-xs font-semibold rounded-lg ${
              isPaid
                ? 'bg-emerald-100 text-emerald-800'
                : isCancelled
                  ? 'bg-slate-200 text-slate-700'
                  : 'bg-blue-50 text-blue-800 border border-blue-200'
            }`}
          >
            {isPaid ? 'Paid' : isCancelled ? request.status : 'Awaiting Payment'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-slate-50 border border-slate-200/80 rounded-xl p-3">
          <div>
            <p className="text-[11px] text-slate-500">Payee / Seller</p>
            <p className="font-semibold text-slate-900 truncate">
              {request.payeeName || request.merchantName || request.citizenDocId}
            </p>
            {request.payeeUpiId && (
              <p className="text-[11px] font-mono text-emerald-700 truncate">
                {request.payeeUpiId}
              </p>
            )}
            {isGovTreasuryDirect && (
              <p className="text-[11px] font-medium text-blue-700 mt-0.5">
                Credited directly to Government Treasury
              </p>
            )}
          </div>
          <div>
            <p className="text-[11px] text-slate-500">Requested Amount</p>
            <p className="text-base font-bold font-mono tabular-nums text-slate-900">
              {amountEmr.toLocaleString()} EMR
            </p>
          </div>
        </div>

        {request.paymentNote && (
          <p className="text-xs text-slate-700">
            <span className="font-semibold text-slate-900">Seller Note:</span>{' '}
            {request.paymentNote}
          </p>
        )}

        {request.requestedFromUpiId && (
          <p className="text-xs font-mono text-blue-800 flex items-center gap-1.5">
            <Send className="w-3.5 h-3.5 shrink-0" />
            <span>
              Sent to UPI: <strong>{request.requestedFromUpiId}</strong>
            </span>
          </p>
        )}

        {isPaid && (
          <p className="text-xs text-emerald-800 flex items-center gap-1.5 font-medium">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>
              Paid by {request.paidByName || request.paidByCitizenDocId || 'Payer'} via{' '}
              {request.paidMethod || 'Online'} · Receipt {request.paidTxId || '—'}
            </span>
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {onCopy && (
            <button
              type="button"
              onClick={() => onCopy(paymentNum, 'Payment Number')}
              className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy Number</span>
            </button>
          )}
          {onCancel && !isPaid && !isCancelled && (
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>Cancel &amp; Free #</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
