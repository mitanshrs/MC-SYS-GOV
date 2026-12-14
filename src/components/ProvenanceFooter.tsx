import React from 'react';
import { formatMat, ionToEmr } from '../lib/currency';

export function ProvenanceStamp({
  docId,
  madeByMark,
  approvedByMark,
  approvalStatus,
}: {
  docId?: string;
  madeByMark?: string;
  approvedByMark?: string;
  approvalStatus?: string;
}) {
  const statusTone =
    approvalStatus === 'Approved'
      ? 'text-emerald-700'
      : approvalStatus === 'Declined'
      ? 'text-red-700'
      : approvalStatus
      ? 'text-amber-700'
      : 'text-slate-500';

  const statusLabel =
    approvalStatus === 'Pending_Official_Gov'
      ? 'Pending Official Gov'
      : approvalStatus === 'Pending_Gov_Worker'
      ? 'Pending Gov Worker'
      : approvalStatus || '';

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs font-mono text-slate-500 pt-2.5 mt-2.5 border-t border-slate-100">
      {docId && <span className="text-slate-700 font-medium">{docId}</span>}
      {docId && madeByMark && <span aria-hidden="true">·</span>}
      {madeByMark && (
        <span>
          Made By <strong className="font-medium text-slate-800">{madeByMark}</strong>
        </span>
      )}
      {approvedByMark && (
        <>
          <span aria-hidden="true">·</span>
          <span>
            Approved By <strong className="font-medium text-slate-800">{approvedByMark}</strong>
          </span>
        </>
      )}
      {statusLabel && (
        <>
          <span aria-hidden="true">·</span>
          <span className={`font-sans font-medium ${statusTone}`}>{statusLabel}</span>
        </>
      )}
    </div>
  );
}

export function DualCurrencyDisplay({
  ion,
  emrPerIon,
  compact = false,
}: {
  ion: number;
  emrPerIon: number;
  compact?: boolean;
}) {
  const emr = ionToEmr(ion, emrPerIon);
  if (compact) {
    return (
      <span className="font-mono tabular-nums text-xs">
        <span className="text-slate-900 font-medium">{formatMat(ion)}</span>
        <span className="text-slate-400 mx-1">/</span>
        <span className="text-emerald-700 font-medium">{emr.toLocaleString()} EMR</span>
      </span>
    );
  }
  return (
    <div className="font-mono tabular-nums">
      <div className="text-sm font-semibold text-slate-900">{formatMat(ion)}</div>
      <div className="text-xs text-emerald-700">{emr.toLocaleString()} EMR</div>
    </div>
  );
}
