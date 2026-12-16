import React, { useMemo } from 'react';
import { CheckCircle2, Copy, QrCode, Send, XCircle } from 'lucide-react';
import { FinanceRecord } from '../types/civic';

interface DynamicUpiQrCardProps {
  request: FinanceRecord;
  onCopy?: (val: string, label: string) => void;
  onCancel?: () => void;
  compact?: boolean;
}

const GRID_SIZE = 21;

function isFinderCell(r: number, c: number): boolean | null {
  const corners = [
    [0, 0],
    [0, GRID_SIZE - 7],
    [GRID_SIZE - 7, 0],
  ];
  for (const [sr, sc] of corners) {
    if (r >= sr && r < sr + 7 && c >= sc && c < sc + 7) {
      const lr = r - sr;
      const lc = c - sc;
      if (lr === 0 || lr === 6 || lc === 0 || lc === 6) return true;
      if (lr >= 2 && lr <= 4 && lc >= 2 && lc <= 4) return true;
      return false;
    }
  }
  // 1px white separator around finder patterns
  for (const [sr, sc] of corners) {
    if (r >= sr - 1 && r <= sr + 7 && c >= sc - 1 && c <= sc + 7) {
      return false;
    }
  }
  return null;
}

function buildDeterministicMatrix(payload: string): boolean[][] {
  let seed = 2166136261;
  for (let i = 0; i < payload.length; i++) {
    seed ^= payload.charCodeAt(i);
    seed = Math.imul(seed, 16777619) >>> 0;
  }

  const nextBit = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    seed = seed >>> 0;
    return (seed & 1) === 1;
  };

  const matrix: boolean[][] = [];
  for (let r = 0; r < GRID_SIZE; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < GRID_SIZE; c++) {
      const finder = isFinderCell(r, c);
      if (finder !== null) {
        row.push(finder);
      } else if (r === 6 || c === 6) {
        row.push((r + c) % 2 === 0);
      } else {
        row.push(nextBit());
      }
    }
    matrix.push(row);
  }
  return matrix;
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
  const upiPayload = `civicpay://pay?pn=${encodeURIComponent(paymentNum)}&pa=${encodeURIComponent(
    request.payeeUpiId || request.bankDocId || ''
  )}&am=${amountEmr}&tn=${encodeURIComponent(request.paymentNote || '')}`;

  const matrix = useMemo(() => buildDeterministicMatrix(upiPayload), [upiPayload]);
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
      className={`border rounded-2xl p-4 sm:p-5 space-y-3 ${
        isPaid
          ? 'bg-emerald-50/70 border-emerald-200'
          : isCancelled
            ? 'bg-slate-50 border-slate-200 opacity-80'
            : 'bg-white border-slate-200 shadow-xs'
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-start gap-4">
        {/* Dynamic QR Matrix SVG */}
        <div className="bg-white border border-slate-200 rounded-xl p-2.5 self-start shrink-0 shadow-xs">
          <svg
            viewBox={`0 0 ${GRID_SIZE} ${GRID_SIZE}`}
            className={compact ? 'w-24 h-24' : 'w-28 h-28 sm:w-32 sm:h-32'}
            aria-label={`Dynamic UPI QR for Payment Number ${paymentNum}`}
          >
            <rect width={GRID_SIZE} height={GRID_SIZE} fill="#ffffff" />
            {matrix.map((row, r) =>
              row.map((filled, c) =>
                filled ? (
                  <rect
                    key={`${r}-${c}`}
                    x={c}
                    y={r}
                    width={1}
                    height={1}
                    fill={isPaid ? '#047857' : '#0f172a'}
                  />
                ) : null
              )
            )}
          </svg>
          <p className="text-[10px] font-mono text-center text-slate-500 mt-1 flex items-center justify-center gap-1">
            <QrCode className="w-3 h-3" />
            <span>Dynamic UPI</span>
          </p>
        </div>

        {/* Payment Number & Details */}
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Payment Number · {request.docId}
              </p>
              <p className="text-xl sm:text-2xl font-bold font-mono tracking-wider text-slate-900 tabular-nums">
                {formatPaymentNumberDisplay(paymentNum)}
              </p>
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
              <>
                <button
                  type="button"
                  onClick={() => onCopy(paymentNum, 'Payment Number')}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Number</span>
                </button>
                <button
                  type="button"
                  onClick={() => onCopy(upiPayload, 'Dynamic UPI Request Link')}
                  className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Copy UPI URI</span>
                </button>
              </>
            )}
            {onCancel && !isPaid && !isCancelled && (
              <button
                type="button"
                onClick={onCancel}
                className="min-h-[36px] px-3 py-1.5 text-xs font-semibold text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Cancel Request</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
