import React, { useMemo, useState } from 'react';
import { Archive, ArrowRightLeft, Calculator, Coins, Layers, Package } from 'lucide-react';
import {
  decomposeEmrToItems,
  decomposeIonToMatItems,
  EMPTY_PHYSICAL_COUNTS,
  emrToIon,
  evaluatePhysicalCurrencyCounts,
  formatMat,
  ionToEmr,
  matToIon,
  PhysicalCurrencyCounts,
} from '../lib/currency';
import { DenominationCounterPanel } from './DenominationCounterPanel';

export function WithdrawalItemHelper({
  mode,
  emrAmount = 0,
  net = 0,
  dia = 0,
  gol = 0,
  ion = 0,
  gug = 0,
  iug = 0,
}: {
  mode: 'emr' | 'mat';
  emrAmount?: number;
  net?: number;
  dia?: number;
  gol?: number;
  ion?: number;
  gug?: number;
  iug?: number;
}) {
  const [packingStyle, setPackingStyle] = useState<'compact_blocks' | 'stack_first'>(
    'compact_blocks'
  );

  const emrPlan = useMemo(() => decomposeEmrToItems(emrAmount), [emrAmount]);
  const totalMatIon = useMemo(
    () => matToIon({ net, dia, gol, ion, gug, iug }),
    [net, dia, gol, ion, gug, iug]
  );
  const matPlan = useMemo(
    () => decomposeIonToMatItems(totalMatIon, packingStyle),
    [totalMatIon, packingStyle]
  );

  if (mode === 'emr') {
    if (emrPlan.roundedEmr <= 0) return null;
    const active = packingStyle === 'compact_blocks' ? emrPlan.optimal : emrPlan.stackFirst;
    return (
      <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-emerald-950 flex items-center gap-1.5">
            <Package className="w-3.5 h-3.5 text-emerald-700" />
            <span>Items to Give for {emrPlan.roundedEmr.toLocaleString()} EMR</span>
          </span>
          <div className="inline-flex rounded border border-emerald-300 bg-white overflow-hidden">
            <button
              type="button"
              onClick={() => setPackingStyle('compact_blocks')}
              className={`px-2 py-0.5 text-[10px] font-medium cursor-pointer ${
                packingStyle === 'compact_blocks'
                  ? 'bg-emerald-700 text-white'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              Compact Blocks (Min Slots)
            </button>
            <button
              type="button"
              onClick={() => setPackingStyle('stack_first')}
              className={`px-2 py-0.5 text-[10px] font-medium cursor-pointer ${
                packingStyle === 'stack_first'
                  ? 'bg-emerald-700 text-white'
                  : 'text-slate-600 hover:bg-slate-50'
              }`}
            >
              Stacks (64×)
            </button>
          </div>
        </div>
        <p className="font-mono font-bold text-slate-900 tabular-nums">{active.formatted}</p>
        <p className="text-[11px] font-mono text-emerald-800 flex items-center gap-1.5 tabular-nums">
          <Archive className="w-3 h-3 shrink-0" />
          <span>
            {active.slots} inventory slot{active.slots === 1 ? '' : 's'} ·{' '}
            {active.boxUsed ? 'Box recommended (> 1 stack)' : 'Single item stack / tag'}
          </span>
        </p>
      </div>
    );
  }

  if (totalMatIon <= 0) return null;
  return (
    <div className="bg-slate-50 border border-slate-300 rounded-lg p-3 space-y-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-slate-900 flex items-center gap-1.5">
          <Package className="w-3.5 h-3.5 text-blue-700" />
          <span>Items to Give ({formatMat(totalMatIon, { includeSubUnits: true, includeAltIug: true })})</span>
        </span>
        <div className="inline-flex rounded border border-slate-300 bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setPackingStyle('compact_blocks')}
            className={`px-2 py-0.5 text-[10px] font-medium cursor-pointer ${
              packingStyle === 'compact_blocks'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            Compact Blocks
          </button>
          <button
            type="button"
            onClick={() => setPackingStyle('stack_first')}
            className={`px-2 py-0.5 text-[10px] font-medium cursor-pointer ${
              packingStyle === 'stack_first'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            Stacks (64×)
          </button>
        </div>
      </div>
      <p className="font-mono font-bold text-slate-900 tabular-nums">{matPlan.formatted}</p>
      <p className="text-[11px] font-mono text-slate-600 tabular-nums">{matPlan.inventoryAdvice}</p>
    </div>
  );
}

export function MoneyItemCalculatorPanel({ emrPerIon }: { emrPerIon: number }) {
  const [direction, setDirection] = useState<'money_to_items' | 'items_to_money'>('money_to_items');
  const [currencyMode, setCurrencyMode] = useState<'EMR' | 'MAT_ION' | 'MAT_BREAKDOWN'>('EMR');
  const [packingStyle, setPackingStyle] = useState<'compact_blocks' | 'stack_first'>(
    'compact_blocks'
  );

  // Money -> Items inputs
  const [amountInput, setAmountInput] = useState<number>(640);
  const [matNet, setMatNet] = useState<number>(0);
  const [matDia, setMatDia] = useState<number>(2);
  const [matGol, setMatGol] = useState<number>(5);
  const [matIon, setMatIon] = useState<number>(0);
  const [matGug, setMatGug] = useState<number>(0);
  const [matIug, setMatIug] = useState<number>(0);

  // Items -> Money counts
  const [counts, setCounts] = useState<PhysicalCurrencyCounts>({ ...EMPTY_PHYSICAL_COUNTS });

  const safeEmrInput = Math.max(0, Number(amountInput) || 0);
  const safeIonInput =
    currencyMode === 'MAT_ION'
      ? Math.max(0, Math.round((Number(amountInput) || 0) * 10) / 10)
      : matToIon({ net: matNet, dia: matDia, gol: matGol, ion: matIon, gug: matGug, iug: matIug });

  const emrCarry = useMemo(() => decomposeEmrToItems(safeEmrInput), [safeEmrInput]);
  const matCarry = useMemo(
    () => decomposeIonToMatItems(safeIonInput, packingStyle),
    [safeIonInput, packingStyle]
  );

  const evaluatedCounts = useMemo(() => evaluatePhysicalCurrencyCounts(counts), [counts]);

  const equivalentEmrFromMat = useMemo(
    () => ionToEmr(evaluatedCounts.totalMatIon, emrPerIon),
    [evaluatedCounts.totalMatIon, emrPerIon]
  );
  const equivalentIonFromEmr = useMemo(
    () => emrToIon(evaluatedCounts.totalEmr, emrPerIon),
    [evaluatedCounts.totalEmr, emrPerIon]
  );

  const activeEmrBreakdown =
    packingStyle === 'compact_blocks' ? emrCarry.optimal : emrCarry.stackFirst;

  return (
    <div className="space-y-5">
      {/* Header & Mode Switcher */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
              <Calculator className="w-5 h-5 text-emerald-700" />
              <span>Money ↔ Items &amp; Withdrawal Calculator</span>
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Find the cleanest way to carry any amount in Emerald or MAT (Blocks, Block Stacks, Stacks, Singles) or count physical items into money. Server rate: 1 ION = {emrPerIon} EMR.
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-slate-300 bg-slate-50 p-0.5">
            <button
              type="button"
              onClick={() => setDirection('money_to_items')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                direction === 'money_to_items'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Money → Best Items
            </button>
            <button
              type="button"
              onClick={() => setDirection('items_to_money')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md cursor-pointer transition-colors ${
                direction === 'items_to_money'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Items Count → Money
            </button>
          </div>
        </div>

        {direction === 'money_to_items' ? (
          <div className="space-y-4">
            {/* Currency + Packing controls */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  1. Choose Currency Input
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCurrencyMode('EMR')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                      currencyMode === 'EMR'
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    Emerald (EMR)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrencyMode('MAT_ION')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                      currencyMode === 'MAT_ION'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    MAT (Total ION)
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrencyMode('MAT_BREAKDOWN')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                      currencyMode === 'MAT_BREAKDOWN'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    NET / DIA / GOL / ION / GUG / IUG
                  </button>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  2. Carry Strategy
                </p>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPackingStyle('compact_blocks')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                      packingStyle === 'compact_blocks'
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    Optimal Compact (Blocks 576× / 9×)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPackingStyle('stack_first')}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md border cursor-pointer ${
                      packingStyle === 'stack_first'
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    Stack First (576× Block Stacks + 64× Stacks)
                  </button>
                </div>
              </div>
            </div>

            {/* Amount Inputs */}
            {currencyMode === 'MAT_BREAKDOWN' ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Netherite (1,000 ION)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={matNet}
                    onChange={(e) => setMatNet(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-cyan-700 mb-1">
                    Diamond (100 ION)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={matDia}
                    onChange={(e) => setMatDia(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-amber-700 mb-1">
                    Gold (10 ION)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={matGol}
                    onChange={(e) => setMatGol(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Iron (1 ION)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={matIon}
                    onChange={(e) => setMatIon(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-indigo-700 mb-1">
                    Gug (0.5 ION)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={matGug}
                    onChange={(e) => setMatGug(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-violet-700 mb-1">
                    Iug (0.1 ION)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={matIug}
                    onChange={(e) => setMatIug(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
              </div>
            ) : (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="flex-1 min-w-0 sm:min-w-[200px]">
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Enter Amount ({currencyMode === 'EMR' ? 'EMR' : 'Total ION — decimals like 11.7 supported'})
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={currencyMode === 'MAT_ION' ? '0.1' : '1'}
                      value={amountInput === 0 ? '' : amountInput}
                      placeholder="0"
                      onChange={(e) => setAmountInput(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full px-3 py-2 text-base font-mono font-bold text-slate-900 bg-white border border-slate-300 rounded-lg tabular-nums"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(currencyMode === 'MAT_ION' ? [0.7, 11.7, 64, 100, 576, 1000] : [64, 100, 576, 1000, 2304, 5760]).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAmountInput(preset)}
                        className="px-2.5 py-1.5 text-xs font-mono font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer tabular-nums"
                      >
                        {preset.toLocaleString()}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Carry Output Card */}
            {currencyMode === 'EMR' ? (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 bg-emerald-50/70 border border-emerald-200 rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-emerald-950 flex items-center gap-1.5">
                      <Layers className="w-4 h-4 text-emerald-700" />
                      <span>Best Physical Carry Breakdown</span>
                    </p>
                    <span className="font-mono text-xs font-semibold text-emerald-800 tabular-nums">
                      {emrCarry.inventoryAdvice}
                    </span>
                  </div>

                  <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
                    {activeEmrBreakdown.formatted}
                  </p>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                    <div className="bg-white border border-emerald-200 rounded-lg p-2.5">
                      <p className="text-[10px] font-semibold uppercase text-slate-500">
                        Blk Stack (576)
                      </p>
                      <p className="font-mono text-lg font-bold text-emerald-800 tabular-nums">
                        {activeEmrBreakdown.blockStacks}
                      </p>
                    </div>
                    <div className="bg-white border border-emerald-200 rounded-lg p-2.5">
                      <p className="text-[10px] font-semibold uppercase text-slate-500">
                        Blocks (9×)
                      </p>
                      <p className="font-mono text-lg font-bold text-emerald-800 tabular-nums">
                        {activeEmrBreakdown.blocks}
                      </p>
                    </div>
                    <div className="bg-white border border-emerald-200 rounded-lg p-2.5">
                      <p className="text-[10px] font-semibold uppercase text-slate-500">
                        Stacks (64×)
                      </p>
                      <p className="font-mono text-lg font-bold text-emerald-800 tabular-nums">
                        {activeEmrBreakdown.stacks}
                      </p>
                    </div>
                    <div className="bg-white border border-emerald-200 rounded-lg p-2.5">
                      <p className="text-[10px] font-semibold uppercase text-slate-500">
                        Loose EMR (1×)
                      </p>
                      <p className="font-mono text-lg font-bold text-emerald-800 tabular-nums">
                        {activeEmrBreakdown.singles}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5">
                  <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <ArrowRightLeft className="w-4 h-4 text-blue-700" />
                    <span>Equivalent in MAT Coins</span>
                  </p>
                  <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                    {emrToIon(emrCarry.roundedEmr, emrPerIon).toLocaleString()} ION
                  </p>
                  <p className="font-mono text-xs text-slate-700">
                    {decomposeIonToMatItems(emrToIon(emrCarry.roundedEmr, emrPerIon), packingStyle).formatted}
                  </p>
                  <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-200">
                    Tip: Carrying Emerald Blocks shrinks 576 EMR into a single inventory slot (64 blocks).
                  </p>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-blue-950 flex items-center gap-1.5">
                      <Coins className="w-4 h-4 text-blue-700" />
                      <span>
                        Best Physical Carry Plan for {safeIonInput.toLocaleString()} ION (
                        {formatMat(safeIonInput, { includeSubUnits: true, includeAltIug: true })})
                      </span>
                    </p>
                    <span className="font-mono text-xs font-semibold text-blue-900 tabular-nums">
                      {matCarry.inventoryAdvice}
                    </span>
                  </div>

                  <p className="font-mono text-base font-bold text-slate-900 tabular-nums">
                    {matCarry.formatted}
                  </p>

                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                    {[
                      { label: 'Netherite (1,000 ION)', pack: matCarry.net, tone: 'text-slate-900' },
                      { label: 'Diamond (100 ION)', pack: matCarry.dia, tone: 'text-cyan-700' },
                      { label: 'Gold (10 ION)', pack: matCarry.gol, tone: 'text-amber-700' },
                      { label: 'Iron (1 ION)', pack: matCarry.ion, tone: 'text-slate-700' },
                      { label: 'Gug (0.5 ION)', pack: matCarry.gug, tone: 'text-indigo-700' },
                      { label: 'Iug (0.1 ION)', pack: matCarry.iug, tone: 'text-violet-700' },
                    ].map((tier) => (
                      <div
                        key={tier.label}
                        className="bg-white border border-blue-200 rounded-lg p-3 space-y-1"
                      >
                        <p className={`text-[11px] font-semibold ${tier.tone}`}>{tier.label}</p>
                        <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {tier.pack.totalUnits > 0 ? tier.pack.formatted : '0 needed'}
                        </p>
                        <p className="text-[10px] font-mono text-slate-500 tabular-nums">
                          {tier.pack.slots} slot{tier.pack.slots === 1 ? '' : 's'}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-emerald-950">
                    Equivalent Server Value in Emerald:
                  </span>
                  <span className="font-mono font-bold text-emerald-800 tabular-nums">
                    {ionToEmr(safeIonInput, emrPerIon).toLocaleString()} EMR (
                    {decomposeEmrToItems(ionToEmr(safeIonInput, emrPerIon)).optimal.formatted})
                  </span>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <DenominationCounterPanel
              counts={counts}
              onChange={setCounts}
              mode="combined"
              title="Count Physical Items in Your Inventory or Chest"
              subtitle="Enter Singles (1×), Stacks (64×), Blocks (9×), or Block Stacks (576×) to convert items into EMR & MAT ION value."
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3.5">
                <p className="text-[11px] font-semibold text-emerald-800 uppercase">
                  Counted Emerald Items
                </p>
                <p className="font-mono text-lg font-bold text-emerald-950 mt-1 tabular-nums">
                  {evaluatedCounts.totalEmr.toLocaleString()} EMR
                </p>
                <p className="text-[11px] font-mono text-emerald-700 mt-0.5 tabular-nums">
                  = {equivalentIonFromEmr.toLocaleString()} ION @ server rate
                </p>
              </div>
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-3.5">
                <p className="text-[11px] font-semibold text-blue-800 uppercase">
                  Counted MAT Items
                </p>
                <p className="font-mono text-lg font-bold text-blue-950 mt-1 tabular-nums">
                  {evaluatedCounts.totalMatIon.toLocaleString()} ION
                </p>
                <p className="text-[11px] font-mono text-blue-800 mt-0.5 tabular-nums">
                  {formatMat(evaluatedCounts.totalMatIon, { includeSubUnits: true, includeAltIug: true })} (= {equivalentEmrFromMat.toLocaleString()} EMR)
                </p>
              </div>
              <div className="bg-slate-900 text-white rounded-lg p-3.5">
                <p className="text-[11px] font-semibold text-slate-300 uppercase">
                  Combined Inventory Worth
                </p>
                <p className="font-mono text-lg font-bold mt-1 tabular-nums">
                  {(evaluatedCounts.totalEmr + equivalentEmrFromMat).toLocaleString()} EMR
                </p>
                <p className="text-[11px] font-mono text-slate-300 mt-0.5 tabular-nums">
                  {(evaluatedCounts.totalMatIon + equivalentIonFromEmr).toLocaleString()} ION ·{' '}
                  {evaluatedCounts.totalSlots} slots
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
