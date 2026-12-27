import React from 'react';
import { Archive, RotateCcw, Tag } from 'lucide-react';
import {
  EMPTY_PHYSICAL_COUNTS,
  PhysicalCurrencyCounts,
  evaluatePhysicalCurrencyCounts,
  formatMat,
} from '../lib/currency';

type DenomRowKey = 'emr' | 'net' | 'dia' | 'gol' | 'ion' | 'gug' | 'iug';

interface DenomRowMeta {
  key: DenomRowKey;
  label: string;
  unitSuffix: string;
  sublabel: string;
  singleField: keyof PhysicalCurrencyCounts;
  stackField: keyof PhysicalCurrencyCounts;
  blockField: keyof PhysicalCurrencyCounts;
  blockStackField: keyof PhysicalCurrencyCounts;
  accentClass: string;
}

const DENOM_ROWS: DenomRowMeta[] = [
  {
    key: 'emr',
    label: 'Emerald',
    unitSuffix: 'EMR',
    sublabel: '1 / 64 / 9 / 576 EMR',
    singleField: 'emrSingle',
    stackField: 'emrStack',
    blockField: 'emrBlock',
    blockStackField: 'emrBlockStack',
    accentClass: 'text-emerald-700',
  },
  {
    key: 'net',
    label: 'Netherite (NET)',
    unitSuffix: 'NET',
    sublabel: '1,000 ION each',
    singleField: 'netSingle',
    stackField: 'netStack',
    blockField: 'netBlock',
    blockStackField: 'netBlockStack',
    accentClass: 'text-slate-900',
  },
  {
    key: 'dia',
    label: 'Diamond (DIA)',
    unitSuffix: 'DIA',
    sublabel: '100 ION each',
    singleField: 'diaSingle',
    stackField: 'diaStack',
    blockField: 'diaBlock',
    blockStackField: 'diaBlockStack',
    accentClass: 'text-cyan-700',
  },
  {
    key: 'gol',
    label: 'Gold (GOL)',
    unitSuffix: 'GOL',
    sublabel: '10 ION each',
    singleField: 'golSingle',
    stackField: 'golStack',
    blockField: 'golBlock',
    blockStackField: 'golBlockStack',
    accentClass: 'text-amber-700',
  },
  {
    key: 'ion',
    label: 'Iron (ION)',
    unitSuffix: 'ION',
    sublabel: '1 ION = 2 GUG = 10 IUG',
    singleField: 'ionSingle',
    stackField: 'ionStack',
    blockField: 'ionBlock',
    blockStackField: 'ionBlockStack',
    accentClass: 'text-slate-700',
  },
  {
    key: 'gug',
    label: 'Gug (GUG)',
    unitSuffix: 'GUG',
    sublabel: '0.5 ION (5 IUG) each',
    singleField: 'gugSingle',
    stackField: 'gugStack',
    blockField: 'gugBlock',
    blockStackField: 'gugBlockStack',
    accentClass: 'text-indigo-700',
  },
  {
    key: 'iug',
    label: 'Iug (IUG)',
    unitSuffix: 'IUG',
    sublabel: '0.1 ION (100 pts) each',
    singleField: 'iugSingle',
    stackField: 'iugStack',
    blockField: 'iugBlock',
    blockStackField: 'iugBlockStack',
    accentClass: 'text-violet-700',
  },
];

export function DenominationCounterPanel({
  counts,
  onChange,
  mode = 'combined',
  title = 'Physical Currency Denomination Counter',
  subtitle = 'Enter Single items (1×), Stacks (64×), Blocks (9×), or Stacks of Blocks (576×). Auto-computes values & chest box tagging.',
  tagPreview,
  showPackaging = true,
  compact = false,
}: {
  counts: PhysicalCurrencyCounts;
  onChange: (next: PhysicalCurrencyCounts) => void;
  mode?: 'combined' | 'emr_only' | 'mat_only';
  title?: string;
  subtitle?: string;
  tagPreview?: string;
  showPackaging?: boolean;
  compact?: boolean;
}) {
  const evaluated = evaluatePhysicalCurrencyCounts(counts);

  const visibleRows = DENOM_ROWS.filter((row) => {
    if (mode === 'emr_only') return row.key === 'emr';
    if (mode === 'mat_only') return row.key !== 'emr';
    return true;
  });

  const handleField = (field: keyof PhysicalCurrencyCounts, rawVal: string) => {
    const num = Math.max(0, Math.floor(Number(rawVal) || 0));
    onChange({
      ...counts,
      [field]: num,
    });
  };

  const resetVisible = () => {
    if (mode === 'combined') {
      onChange({ ...EMPTY_PHYSICAL_COUNTS });
      return;
    }
    const next = { ...counts };
    for (const row of visibleRows) {
      next[row.singleField] = 0;
      next[row.stackField] = 0;
      next[row.blockField] = 0;
      next[row.blockStackField] = 0;
    }
    onChange(next);
  };

  const rowTotal = (key: DenomRowKey): string => {
    if (key === 'emr') return `${evaluated.totalEmr.toLocaleString()} EMR`;
    if (key === 'net') return `${evaluated.netUnits.toLocaleString()} NET`;
    if (key === 'dia') return `${evaluated.diaUnits.toLocaleString()} DIA`;
    if (key === 'gol') return `${evaluated.golUnits.toLocaleString()} GOL`;
    if (key === 'ion') return `${evaluated.ionUnits.toLocaleString()} ION`;
    if (key === 'gug') return `${evaluated.gugUnits.toLocaleString()} GUG`;
    return `${evaluated.iugUnits.toLocaleString()} IUG`;
  };

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-slate-900">{title}</p>
          {subtitle && <p className="text-[11px] text-slate-500 mt-0.5">{subtitle}</p>}
          {(mode === 'combined' || mode === 'mat_only') && (
            <p className="text-[10px] text-slate-500 mt-0.5">
              ION is the main unit · GUG (0.5 ION) &amp; IUG (0.1 ION) are used for bank ↔ cash conversions and decimal payouts.
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={resetVisible}
          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer shrink-0"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Clear</span>
        </button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              <th className="py-1.5 pr-2">Currency</th>
              <th className="py-1.5 px-1 text-center">Single (1)</th>
              <th className="py-1.5 px-1 text-center">Stack (64)</th>
              <th className="py-1.5 px-1 text-center">Block (9)</th>
              <th className="py-1.5 px-1 text-center">Blk Stack (576)</th>
              <th className="py-1.5 pl-2 text-right">Calculated</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70">
            {visibleRows.map((row) => (
              <tr key={row.key}>
                <td className="py-1.5 pr-2 align-middle">
                  <p className={`font-semibold ${row.accentClass} leading-tight`}>
                    {row.label}
                  </p>
                  {!compact && (
                    <p className="text-[10px] font-mono text-slate-400">{row.sublabel}</p>
                  )}
                </td>
                {(
                  [
                    row.singleField,
                    row.stackField,
                    row.blockField,
                    row.blockStackField,
                  ] as (keyof PhysicalCurrencyCounts)[]
                ).map((field) => {
                  const val = counts[field] || 0;
                  return (
                    <td key={field} className="py-1.5 px-1">
                      <input
                        type="number"
                        min={0}
                        inputMode="numeric"
                        value={val === 0 ? '' : val}
                        placeholder="0"
                        onChange={(e) => handleField(field, e.target.value)}
                        className="w-full min-w-[46px] px-1.5 py-1 text-xs font-mono text-center bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-600 tabular-nums"
                      />
                    </td>
                  );
                })}
                <td className="py-1.5 pl-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                  {rowTotal(row.key)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Totals & Physical Tag/Box Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 text-[11px]">
        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
          {(mode === 'combined' || mode === 'emr_only') && (
            <span className="font-semibold text-emerald-700">
              Total EMR: {evaluated.totalEmr.toLocaleString()} EMR
            </span>
          )}
          {(mode === 'combined' || mode === 'mat_only') && (
            <span className="font-semibold text-slate-900">
              Total MAT: {evaluated.totalMatIon.toLocaleString()} ION ({formatMat(evaluated.totalMatIon, { includeSubUnits: true, includeAltIug: true })})
            </span>
          )}
        </div>

        {showPackaging && (
          <div className="flex flex-wrap items-center gap-2">
            {tagPreview && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded">
                <Tag className="w-3 h-3" />
                <span>Tag: {tagPreview}</span>
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 font-mono text-[10px] font-semibold rounded border ${
                evaluated.boxUsed
                  ? 'text-amber-900 bg-amber-50 border-amber-300'
                  : 'text-slate-700 bg-white border-slate-300'
              }`}
            >
              <Archive className="w-3 h-3" />
              <span>
                {evaluated.totalSlots} stack{evaluated.totalSlots === 1 ? '' : 's'} ·{' '}
                {evaluated.boxUsed ? 'BOX USED (> 1 stack)' : 'Single Tag (≤ 1 stack)'}
              </span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
