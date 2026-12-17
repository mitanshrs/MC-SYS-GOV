import React, { useEffect, useMemo, useState } from 'react';
import { Grid3X3, KeyRound, MapPin, Plus, Trash2 } from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { generateDocId, ionToEmr } from '../lib/currency';
import {
  executeFlexibleDebit,
  FlexibleChargeSelection,
  PRIORITY_PRESETS,
  PriorityTierChoice,
  validateFlexiblePaymentPlan,
  verifyFlexiblePlanInline,
} from '../lib/flexiblePayment';
import { DualCurrencyDisplay, ProvenanceStamp } from './ProvenanceFooter';
import { Plot, PlotBlock } from '../types/civic';
import { CitizenCodeInput } from './CitizenCodeInput';
import { FindBar } from './FindBar';
import { FlexiblePaymentSelector, PriorityTierPicker } from './FlexiblePaymentSelector';

export interface PlotPrefillClaim {
  key: number;
  name: string;
  areaCode: string;
  minX: number;
  maxX: number;
  yLevel: number;
  minZ: number;
  maxZ: number;
  defaultRateIon?: number;
}

interface PlotMapperViewProps {
  scopedCitizenDocId?: string;
  readOnly?: boolean;
  embedded?: boolean;
  selectedPlotId?: string | null;
  onSelectPlotId?: (plotId: string | null) => void;
  prefillClaim?: PlotPrefillClaim | null;
}

export function PlotMapperView({
  scopedCitizenDocId,
  readOnly = false,
  embedded = false,
  selectedPlotId: externalSelectedPlotId,
  onSelectPlotId,
  prefillClaim,
}: PlotMapperViewProps) {
  const {
    registry,
    territories,
    citizens,
    plots,
    bankAccounts,
    bankCards,
    quickPayCodes,
    paymentRequests,
    bankRequests,
    operatorSession,
    checkAgentCzAccess,
    sendAgentAppCode,
    unlockPermanentAgentAccess,
    upsertDoc,
    removeDoc,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;
  const areas = territories.filter((t) => t.kind === 'city' || t.kind === 'special');
  const effectiveReadOnly = readOnly || !operatorSession;
  const canDeletePlot =
    !effectiveReadOnly &&
    !scopedCitizenDocId &&
    Boolean(operatorSession?.canDeleteOrTransfer) &&
    operatorSession?.type !== 'agent';

  const visiblePlots = scopedCitizenDocId
    ? plots.filter((p) => p.citizenDocId === scopedCitizenDocId)
    : plots;

  const [plotFind, setPlotFind] = useState('');
  const [blockFind, setBlockFind] = useState('');

  const filteredPlots = useMemo(() => {
    const q = plotFind.trim().toLowerCase();
    if (!q) return visiblePlots;
    return visiblePlots.filter((p) => {
      const owner = citizens.find((c) => c.docId === p.citizenDocId);
      return [
        p.docId,
        p.name,
        p.areaCode,
        p.citizenDocId,
        owner?.username || '',
        `${p.minX} ${p.maxX} ${p.minY} ${p.minZ} ${p.maxZ}`,
        p.madeByMark,
        p.approvedByMark,
        p.approvalStatus,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [visiblePlots, plotFind, citizens]);

  const [internalSelectedPlotId, setInternalSelectedPlotId] = useState<string | null>(
    visiblePlots[0]?.id ?? null
  );
  const selectedPlotId =
    externalSelectedPlotId !== undefined ? externalSelectedPlotId : internalSelectedPlotId;
  const setSelectedPlotId = (id: string | null) => {
    setInternalSelectedPlotId(id);
    onSelectPlotId?.(id);
  };
  const [selectedY, setSelectedY] = useState<number>(64);
  const [selectedBlockIdx, setSelectedBlockIdx] = useState<number | null>(null);
  const [editRate, setEditRate] = useState<string>('');
  const [editAgentCode, setEditAgentCode] = useState<string>('');
  const [editAppCode, setEditAppCode] = useState<string>('');
  const [editPermBusy, setEditPermBusy] = useState(false);

  // New Plot Form
  const [showNew, setShowNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCitizenDocId, setNewCitizenDocId] = useState(scopedCitizenDocId || '');
  const [newAgentAuthorized, setNewAgentAuthorized] = useState(true);
  const [newAreaCode, setNewAreaCode] = useState(areas[0]?.fullCode || 'MC-02');
  const [minX, setMinX] = useState(20);
  const [maxX, setMaxX] = useState(22);
  const [yLevel, setYLevel] = useState(64);
  const [minZ, setMinZ] = useState(20);
  const [maxZ, setMaxZ] = useState(22);
  const [defaultRateIon, setDefaultRateIon] = useState(25);
  const [plotSelection, setPlotSelection] = useState<FlexibleChargeSelection>({
    mode: operatorSession?.type === 'agent' ? 'cash' : 'own_bank',
  });
  const [plotPriorityTier, setPlotPriorityTier] = useState<PriorityTierChoice>('Standard');
  const [plotCustomPriorityIon, setPlotCustomPriorityIon] = useState('100');
  const [submitting, setSubmitting] = useState(false);

  // Add single custom block to selected plot
  const [singleX, setSingleX] = useState(0);
  const [singleY, setSingleY] = useState(64);
  const [singleZ, setSingleZ] = useState(0);
  const [singleRate, setSingleRate] = useState(30);

  useEffect(() => {
    if (!prefillClaim || effectiveReadOnly) return;
    setNewName(prefillClaim.name);
    if (prefillClaim.areaCode) setNewAreaCode(prefillClaim.areaCode);
    setMinX(prefillClaim.minX);
    setMaxX(prefillClaim.maxX);
    setYLevel(prefillClaim.yLevel);
    setMinZ(prefillClaim.minZ);
    setMaxZ(prefillClaim.maxZ);
    if (prefillClaim.defaultRateIon !== undefined) {
      setDefaultRateIon(prefillClaim.defaultRateIon);
    }
    setShowNew(true);
  }, [prefillClaim, effectiveReadOnly]);

  const selectedPlot: Plot | undefined =
    filteredPlots.find((p) => p.id === selectedPlotId) || filteredPlots[0];
  const selectedPlotOwner = selectedPlot
    ? citizens.find((c) => c.docId === selectedPlot.citizenDocId) || null
    : null;
  const selectedPlotAgentAccess = useMemo(
    () => checkAgentCzAccess(selectedPlotOwner, editAgentCode),
    [checkAgentCzAccess, selectedPlotOwner, editAgentCode]
  );

  const filteredSelectedBlocks = useMemo(() => {
    if (!selectedPlot) return [];
    const indexed = selectedPlot.blocks.map((block, originalIndex) => ({
      block,
      originalIndex,
    }));
    const q = blockFind.trim().toLowerCase();
    if (!q) return indexed;
    return indexed.filter(({ block }) =>
      `x:${block.x} y:${block.y} z:${block.z} ${block.x},${block.y},${block.z} ${block.rateIon} ion`
        .toLowerCase()
        .includes(q)
    );
  }, [selectedPlot, blockFind]);

  // Build interactive grid bounds from all plots at selectedY
  const gridMeta = useMemo(() => {
    const allBlocks: { plot: Plot; block: PlotBlock; idx: number }[] = [];
    for (const p of plots) {
      p.blocks.forEach((b, idx) => {
        if (b.y === selectedY) {
          allBlocks.push({ plot: p, block: b, idx });
        }
      });
    }
    if (allBlocks.length === 0) {
      return {
        xMin: 8,
        xMax: 22,
        zMin: 18,
        zMax: 26,
        lookup: new Map<string, { plot: Plot; block: PlotBlock; idx: number }>(),
      };
    }
    let xMin = Infinity;
    let xMax = -Infinity;
    let zMin = Infinity;
    let zMax = -Infinity;
    const lookup = new Map<string, { plot: Plot; block: PlotBlock; idx: number }>();
    for (const entry of allBlocks) {
      xMin = Math.min(xMin, entry.block.x);
      xMax = Math.max(xMax, entry.block.x);
      zMin = Math.min(zMin, entry.block.z);
      zMax = Math.max(zMax, entry.block.z);
      lookup.set(`${entry.block.x},${entry.block.z}`, entry);
    }
    // Clamp grid to max 24x24 window around selected plot or bounds
    const padXMin = xMin - 2;
    const padXMax = Math.min(padXMin + 22, xMax + 2);
    const padZMin = zMin - 2;
    const padZMax = Math.min(padZMin + 16, zMax + 2);
    return { xMin: padXMin, xMax: padXMax, zMin: padZMin, zMax: padZMax, lookup };
  }, [plots, selectedY]);

  const targetPlotCz = citizens.find((c) => c.docId === (scopedCitizenDocId || newCitizenDocId)) || null;
  const estPlotTotalIon =
    (Math.abs(maxX - minX) + 1) * (Math.abs(maxZ - minZ) + 1) * Math.max(0, defaultRateIon);
  const effectivePlotPriorityIon =
    plotPriorityTier === 'Custom'
      ? Math.max(10, Math.round(Number(plotCustomPriorityIon) || 0))
      : PRIORITY_PRESETS.find((p) => p.tier === plotPriorityTier)?.feeIon ?? 0;

  const handleCreatePlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || effectiveReadOnly) return;
    const x1 = Math.min(minX, maxX);
    const x2 = Math.max(minX, maxX);
    const z1 = Math.min(minZ, maxZ);
    const z2 = Math.max(minZ, maxZ);
    const count = (x2 - x1 + 1) * (z2 - z1 + 1);
    if (count > 350) {
      notify('Maximum 350 individual blocks per plot deed.', 'error');
      return;
    }
    const targetCzId = scopedCitizenDocId || newCitizenDocId;
    const cz = citizens.find((c) => c.docId === targetCzId);
    if (!newName.trim() || !targetCzId || !cz) {
      notify('Enter plot name and a valid Citizen CZ ID.', 'error');
      return;
    }
    if (!scopedCitizenDocId && operatorSession?.type === 'agent' && !newAgentAuthorized) {
      notify('Enter the citizen’s Fixed Agent Access Code before claiming a plot under their name.', 'error');
      return;
    }

    const blocks: PlotBlock[] = [];
    for (let x = x1; x <= x2; x++) {
      for (let z = z1; z <= z2; z++) {
        blocks.push({ x, y: yLevel, z, rateIon: Math.max(0, defaultRateIon) });
      }
    }
    const totalIon = blocks.reduce((s, b) => s + b.rateIon, 0);
    const docId = generateDocId('PL', newAreaCode);
    const id = `pl_${Date.now()}`;

    const isAgent = operatorSession?.type === 'agent';
    const isInstant = Boolean(operatorSession?.instantApproval);
    const priorityFee = !isInstant ? effectivePlotPriorityIon : 0;
    const totalChargeIon = plotSelection.mode === 'cash' ? 0 : totalIon + priorityFee;
    const isPosMode =
      plotSelection.mode === 'quick_pay' ||
      plotSelection.mode === 'charge_card' ||
      plotSelection.mode === 'payment_number';
    const shouldProcessPayment = totalChargeIon > 0 && (!isInstant || isPosMode);

    let planResult: ReturnType<typeof validateFlexiblePaymentPlan> | null = null;
    if (shouldProcessPayment) {
      planResult = validateFlexiblePaymentPlan({
        selection: plotSelection,
        subjectCitizen: cz,
        amountEmr: ionToEmr(totalChargeIon, emrPerIon),
        amountIon: totalChargeIon,
        bankAccounts,
        allowCash: Boolean(operatorSession),
        allowMatVault: true,
        allowAgentPos: Boolean(operatorSession),
        skipLimitCheckForTaxOrBill: true,
        citizens,
        bankCards,
        quickPayCodes,
        paymentRequests,
      });
      if (!planResult.ok) {
        notify(planResult.error || 'Select a valid payment method for this plot claim.', 'error');
        return;
      }
      const ver = await verifyFlexiblePlanInline(
        planResult,
        plotSelection.enteredPin || plotSelection.cardPin || ''
      );
      if (!ver.ok) {
        notify(ver.error || 'Payment verification failed.', 'error');
        return;
      }
    }

    setSubmitting(true);
    try {
      let debitTxId: string | undefined;
      if (planResult && shouldProcessPayment && planResult.paymentChoice !== 'Cash') {
        const res = await executeFlexibleDebit({
          plan: planResult,
          upsertDoc,
          removeDoc,
          txPrefix: totalIon > 0 ? 'UP' : 'PR',
          txType: totalIon > 0 ? 'TaxPayment' : 'PriorityFee',
          counterparty: `Federal Land Registry (${docId})`,
          note: `Plot claim "${newName.trim()}" (${docId})${priorityFee > 0 ? ` + ${priorityFee} ION Priority` : ''}`,
          merchantId: operatorSession?.shopId,
          merchantName: operatorSession?.officialMark,
        });
        debitTxId = res.txId;
      }

      const madeByMark = operatorSession?.officialMark || `SELF-${targetCzId}`;
      const approvalStatus = isInstant ? 'Approved' : 'Pending_Gov_Worker';
      const approvedByMark = isInstant
        ? operatorSession!.officialMark
        : 'Pending Gov Worker';

      await upsertDoc(
        'plots',
        id,
        {
          docId,
          citizenDocId: targetCzId,
          areaCode: newAreaCode,
          name: newName.trim(),
          minX: x1,
          maxX: x2,
          minY: yLevel,
          maxY: yLevel,
          minZ: z1,
          maxZ: z2,
          defaultRateIon: Math.max(0, defaultRateIon),
          blocks,
          totalIon,
          madeByMark,
          approvedByMark,
          approvalStatus,
        },
        true
      );

      if (!isInstant) {
        const usedCash = plotSelection.mode === 'cash';
        const isOnlineOrder = !usedCash;
        await upsertDoc(
          'approvals',
          `apr_${Date.now()}`,
          {
            docType: 'PL',
            targetCollection: 'plots',
            targetDocKey: id,
            targetDocId: docId,
            summary: `Plot Claim "${newName.trim()}" in ${newAreaCode} (${blocks.length} blocks)`,
            citizenDocId: targetCzId,
            amountIon: totalIon,
            madeByMark,
            isAgentSubmission: Boolean(isAgent),
            shopId: operatorSession?.shopId,
            paymentMethod: usedCash ? 'Cash' : 'Online',
            paymentChoice: planResult?.paymentChoice || (usedCash ? 'Cash' : 'BankAccount'),
            payerCitizenDocId: planResult?.payerCitizen?.docId || targetCzId,
            payerLabel: planResult?.payerLabel || cz.username,
            payerBankAccountId: isOnlineOrder ? planResult?.payerBank?.id : undefined,
            payerCardId: isOnlineOrder ? planResult?.payerCard?.id : undefined,
            payerCardLast4: isOnlineOrder ? planResult?.payerCard?.cardLast4 : undefined,
            paidOnSubmit: Boolean(isOnlineOrder && totalIon > 0 && debitTxId),
            paymentTxId: debitTxId,
            isPriority: priorityFee > 0,
            priorityFeeIon: priorityFee,
            priorityTier: priorityFee > 0 ? plotPriorityTier : undefined,
            priorityPaidByCitizenDocId:
              priorityFee > 0 ? planResult?.payerCitizen?.docId || targetCzId : undefined,
            priorityPaymentMethod:
              priorityFee > 0 ? planResult?.paymentChoice || 'Cash' : undefined,
            priorityTxId: priorityFee > 0 ? debitTxId : undefined,
            requiredRank: 'Gov Worker',
            status: 'Pending',
          },
          true
        );
      }

      setPlotSelection((prev) => ({
        ...prev,
        enteredPin: '',
        cardPin: '',
        cardExp: '',
        quickPayCode: '',
        cardNumber: '',
        paymentRequestDocId: '',
      }));
      setSelectedPlotId(id);
      setSelectedY(yLevel);
      setShowNew(false);
      setNewName('');
      notify(
        isInstant
          ? `Plot ${docId} registered (${blocks.length} blocks) — Instant Approval`
          : `Plot ${docId} submitted to Gov Worker approval queue${priorityFee > 0 ? ` (Priority +${priorityFee} ION)` : ''}`,
        'success'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveBlockRate = async () => {
    if (!selectedPlot || selectedBlockIdx === null) return;
    if (!scopedCitizenDocId && !selectedPlotAgentAccess.allowed) {
      notify('Enter the plot owner’s Fixed Agent Access Code to edit block rates.', 'error');
      return;
    }
    const rate = Math.max(0, Number(editRate) || 0);
    const nextBlocks = selectedPlot.blocks.map((b, i) =>
      i === selectedBlockIdx ? { ...b, rateIon: rate } : b
    );
    const totalIon = nextBlocks.reduce((s, b) => s + b.rateIon, 0);
    await upsertDoc('plots', selectedPlot.id, { blocks: nextBlocks, totalIon }, false);
    notify('Individual block rate updated', 'success');
  };

  const handleAddSingleBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlot) return;
    if (!scopedCitizenDocId && !selectedPlotAgentAccess.allowed) {
      notify('Enter the plot owner’s Fixed Agent Access Code to add blocks to this deed.', 'error');
      return;
    }
    if (selectedPlot.blocks.length >= 390) {
      notify('Block limit reached for this deed.', 'error');
      return;
    }
    const exists = selectedPlot.blocks.some(
      (b) => b.x === singleX && b.y === singleY && b.z === singleZ
    );
    if (exists) {
      notify('That exact (X, Y, Z) block is already recorded in this plot.', 'error');
      return;
    }
    const nextBlocks = [
      ...selectedPlot.blocks,
      { x: singleX, y: singleY, z: singleZ, rateIon: Math.max(0, singleRate) },
    ];
    const totalIon = nextBlocks.reduce((s, b) => s + b.rateIon, 0);
    await upsertDoc(
      'plots',
      selectedPlot.id,
      {
        blocks: nextBlocks,
        totalIon,
        minX: Math.min(selectedPlot.minX, singleX),
        maxX: Math.max(selectedPlot.maxX, singleX),
        minY: Math.min(selectedPlot.minY, singleY),
        maxY: Math.max(selectedPlot.maxY, singleY),
        minZ: Math.min(selectedPlot.minZ, singleZ),
        maxZ: Math.max(selectedPlot.maxZ, singleZ),
      },
      false
    );
    notify(`Added block (${singleX}, ${singleY}, ${singleZ}) to ${selectedPlot.docId}`, 'success');
  };

  const xCoords: number[] = [];
  for (let x = gridMeta.xMin; x <= gridMeta.xMax; x++) xCoords.push(x);
  const zCoords: number[] = [];
  for (let z = gridMeta.zMin; z <= gridMeta.zMax; z++) zCoords.push(z);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        {!embedded ? (
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Plots &amp; X/Y/Z Coordinate Mapper (PL)
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Track every single purchased block coordinate, per-block ION/EMR pricing, and live Y-layer map.
            </p>
          </div>
        ) : (
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Plot Ownership Deeds &amp; Block Coordinate Ledger (PL)
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              {scopedCitizenDocId
                ? 'Inspect your owned plot deeds, exact X/Y/Z coordinates, and per-block rates.'
                : 'Claim plots directly from map zones, manage ownership deeds, and adjust per-block rates.'}
            </p>
          </div>
        )}
        {!effectiveReadOnly && (
          <button
            onClick={() => setShowNew((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{showNew ? 'Close Claim Form' : 'Claim New Plot'}</span>
          </button>
        )}
      </div>

      {!effectiveReadOnly && showNew && (
        <form
          onSubmit={(e) => void handleCreatePlot(e)}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <h3 className="text-sm font-semibold text-slate-900">
            New Plot Deed (PL) — Rectangular Region Expansion
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Plot Name</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Station Plaza Lot B"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Area Code</label>
              <select
                value={newAreaCode}
                onChange={(e) => setNewAreaCode(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
              >
                {areas.map((a) => (
                  <option key={a.id} value={a.fullCode}>
                    {a.fullCode} — {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!scopedCitizenDocId && (
            <CitizenCodeInput
              label="Owner Citizen CZ ID or Exact MC Username"
              value={newCitizenDocId}
              onChange={(czId, _cz, auth) => {
                setNewCitizenDocId(czId);
                setNewAgentAuthorized(auth);
              }}
              required
            />
          )}

          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Min X</label>
              <input type="number" value={minX} onChange={(e) => setMinX(Number(e.target.value))} className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Max X</label>
              <input type="number" value={maxX} onChange={(e) => setMaxX(Number(e.target.value))} className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Y Layer</label>
              <input type="number" value={yLevel} onChange={(e) => setYLevel(Number(e.target.value))} className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Min Z</label>
              <input type="number" value={minZ} onChange={(e) => setMinZ(Number(e.target.value))} className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Max Z</label>
              <input type="number" value={maxZ} onChange={(e) => setMaxZ(Number(e.target.value))} className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Rate / Block (ION)</label>
              <input type="number" min={0} value={defaultRateIon} onChange={(e) => setDefaultRateIon(Number(e.target.value))} className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
          </div>

          {targetPlotCz && (
            <div className="space-y-3">
              <FlexiblePaymentSelector
                subjectCitizen={targetPlotCz}
                amountEmr={ionToEmr(estPlotTotalIon + effectivePlotPriorityIon, emrPerIon)}
                amountIon={estPlotTotalIon + effectivePlotPriorityIon}
                emrPerIon={emrPerIon}
                selection={plotSelection}
                onChange={setPlotSelection}
                bankAccounts={bankAccounts}
                allowCash={Boolean(operatorSession)}
                allowMatVault={true}
                allowAgentPos={Boolean(operatorSession)}
                requirePinInline={true}
                orderLabel={`Plot Claim ${newName.trim() || newAreaCode}`}
                title={
                  operatorSession?.type === 'agent'
                    ? 'Agent Checkout Payment Method (Cash, Quick Pay, Charge Card, Pay #, Bank, or MAT)'
                    : 'Plot Claim Payment Method (Bank Account, MAT Vault, or Agent Cash)'
                }
              />
              {!operatorSession?.instantApproval && (
                <PriorityTierPicker
                  tier={plotPriorityTier}
                  customIon={plotCustomPriorityIon}
                  emrPerIon={emrPerIon}
                  onChangeTier={setPlotPriorityTier}
                  onChangeCustomIon={setPlotCustomPriorityIon}
                />
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100">
            <div className="text-xs text-slate-600 font-mono tabular-nums">
              Blocks: {(Math.abs(maxX - minX) + 1) * (Math.abs(maxZ - minZ) + 1)} · Est. Total:{' '}
              <DualCurrencyDisplay
                compact
                ion={estPlotTotalIon}
                emrPerIon={emrPerIon}
              />
            </div>
            <button
              type="submit"
              disabled={submitting || (!scopedCitizenDocId && (!newCitizenDocId || (operatorSession?.type === 'agent' && !newAgentAuthorized)))}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-40 transition-colors cursor-pointer"
            >
              {submitting ? 'Submitting...' : 'Register Plot Claim'}
            </button>
          </div>
        </form>
      )}

      {/* Interactive X-Z Grid Mapper */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div className="flex items-center gap-2">
            <Grid3X3 className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              Interactive Top-Down X–Z Block Coordinate Grid
            </h3>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-600 font-medium">Y-Layer:</span>
            <input
              type="number"
              value={selectedY}
              onChange={(e) => setSelectedY(Number(e.target.value))}
              className="w-20 px-2.5 py-1 font-mono border border-slate-300 rounded-md text-slate-900"
            />
          </div>
        </div>

        <div className="overflow-x-auto pb-2">
          <div className="inline-block">
            <div className="flex items-center mb-1 pl-9">
              {xCoords.map((x) => (
                <div
                  key={x}
                  className="w-7 text-center text-[10px] font-mono text-slate-400 tabular-nums shrink-0"
                >
                  {x}
                </div>
              ))}
            </div>
            {zCoords.map((z) => (
              <div key={z} className="flex items-center">
                <div className="w-9 pr-2 text-right text-[10px] font-mono text-slate-400 tabular-nums shrink-0">
                  {z}
                </div>
                {xCoords.map((x) => {
                  const hit = gridMeta.lookup.get(`${x},${z}`);
                  const isCurrentPlot = hit && selectedPlot && hit.plot.id === selectedPlot.id;
                  const isSelectedCell =
                    isCurrentPlot && selectedBlockIdx === hit.idx;
                  return (
                    <button
                      key={`${x},${z}`}
                      type="button"
                      title={
                        hit
                          ? `${hit.plot.docId} (${hit.plot.citizenDocId}) · (${x}, ${selectedY}, ${z}) · ${hit.block.rateIon} ION`
                          : `Unclaimed (${x}, ${selectedY}, ${z})`
                      }
                      onClick={() => {
                        if (hit) {
                          setSelectedPlotId(hit.plot.id);
                          setSelectedBlockIdx(hit.idx);
                          setEditRate(String(hit.block.rateIon));
                        } else {
                          setSingleX(x);
                          setSingleY(selectedY);
                          setSingleZ(z);
                        }
                      }}
                      className={`w-7 h-7 border border-slate-100 text-[9px] font-mono tabular-nums flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                        isSelectedCell
                          ? 'bg-blue-700 text-white font-semibold'
                          : isCurrentPlot
                          ? 'bg-blue-100 text-blue-900 hover:bg-blue-200'
                          : hit
                          ? 'bg-emerald-100 text-emerald-900 hover:bg-emerald-200'
                          : 'bg-slate-50 text-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {hit ? hit.block.rateIon : ''}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-500">
          <span>Numbers inside cells show individual block rate (ION)</span>
          <span aria-hidden="true">·</span>
          <span>
            {readOnly || scopedCitizenDocId
              ? 'Click any claimed cell to inspect its coordinates and valuation'
              : 'Click any claimed cell to inspect/edit its per-block rate'}
          </span>
          {!readOnly && !scopedCitizenDocId && (
            <>
              <span aria-hidden="true">·</span>
              <span>Click an empty cell to pre-fill single-block add coordinates</span>
            </>
          )}
        </div>
      </div>

      {/* Split View: Plot List + Selected Plot Block-by-Block Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-3">
          <FindBar
            value={plotFind}
            onChange={setPlotFind}
            placeholder="Find plots by PL ID, name, area, owner CZ, or coord..."
            matchCount={filteredPlots.length}
            totalCount={visiblePlots.length}
            compact
          />
          {filteredPlots.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
              <p className="text-sm font-medium text-slate-900">
                {plotFind.trim() ? 'No plots match your search' : 'No plots recorded yet'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {plotFind.trim()
                  ? 'Try another plot ID, area code, owner CZ, or clear the find bar.'
                  : effectiveReadOnly
                  ? 'Visit a Government Doc Office or Authorized Agent Shop to claim land plots.'
                  : 'Claim a plot with X, Y, Z coordinates to record block ownership and rates.'}
              </p>
            </div>
          ) : (
            filteredPlots.map((p) => {
              const active = selectedPlot?.id === p.id;
              return (
                <div
                  key={p.id}
                  onClick={() => {
                    setSelectedPlotId(p.id);
                    setSelectedY(p.minY);
                    setSelectedBlockIdx(null);
                  }}
                  className={`bg-white border rounded-xl p-4 cursor-pointer transition-colors ${
                    active
                      ? 'border-blue-700 ring-1 ring-blue-700/15'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{p.name}</p>
                      <p className="text-xs text-slate-500 font-mono mt-0.5">
                        {p.areaCode} · Owner {p.citizenDocId} · {p.blocks.length} blocks
                      </p>
                    </div>
                    <DualCurrencyDisplay ion={p.totalIon} emrPerIon={emrPerIon} />
                  </div>
                  <p className="text-xs font-mono text-slate-600 mt-2">
                    X[{p.minX}..{p.maxX}] Y[{p.minY}..{p.maxY}] Z[{p.minZ}..{p.maxZ}]
                  </p>
                  <ProvenanceStamp
                    docId={p.docId}
                    madeByMark={p.madeByMark}
                    approvedByMark={p.approvedByMark}
                    approvalStatus={p.approvalStatus}
                  />
                </div>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7">
          {selectedPlot ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                <div>
                  <div className="flex items-center gap-2 text-xs font-mono text-slate-500">
                    <MapPin className="w-3.5 h-3.5 text-blue-700" />
                    <span>{selectedPlot.docId} · {selectedPlot.areaCode}</span>
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 mt-1">{selectedPlot.name}</h3>
                </div>
                <div className="flex items-center gap-3">
                  <DualCurrencyDisplay ion={selectedPlot.totalIon} emrPerIon={emrPerIon} />
                  {canDeletePlot && (
                    <button
                      onClick={() => void removeDoc('plots', selectedPlot.id)}
                      title="Delete plot deed"
                      className="p-2 text-slate-400 hover:text-red-700 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Agent Access Code Unlock Banner for external CZ plot edits */}
              {!readOnly && !scopedCitizenDocId && operatorSession?.type === 'agent' && selectedPlotAgentAccess.needsCode && selectedPlotOwner && (
                <div
                  className={`rounded-lg border p-3 text-xs space-y-2 ${
                    selectedPlotAgentAccess.allowed
                      ? 'border-emerald-200 bg-emerald-50/70'
                      : 'border-amber-300 bg-amber-50/80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-amber-700" />
                      Owner Fixed Agent Access Code ({selectedPlot.citizenDocId})
                    </span>
                    <span className={`font-semibold ${selectedPlotAgentAccess.allowed ? 'text-emerald-700' : 'text-amber-800'}`}>
                      {selectedPlotAgentAccess.allowed ? 'Unlocked (Edit Only · No Delete/Transfer)' : 'Locked'}
                    </span>
                  </div>
                  <input
                    type="text"
                    value={editAgentCode}
                    onChange={(e) => setEditAgentCode(e.target.value.toUpperCase())}
                    placeholder="Enter owner's Fixed Agent Access Code (e.g. AAC-XXXX-XXX)"
                    autoComplete="off"
                    className="w-full px-3 py-1.5 font-mono text-xs uppercase bg-white border border-slate-300 rounded-md"
                  />
                  <div className="border-t border-slate-200/80 pt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={editPermBusy}
                      onClick={async () => {
                        setEditPermBusy(true);
                        try {
                          await sendAgentAppCode(selectedPlotOwner);
                        } finally {
                          setEditPermBusy(false);
                        }
                      }}
                      className="px-2.5 py-1 text-[11px] font-semibold text-blue-800 bg-white border border-blue-300 rounded-md hover:bg-blue-50 disabled:opacity-50 cursor-pointer"
                    >
                      {bankRequests.some(
                        (r) =>
                          r.requestType === 'AgentAccess' &&
                          r.citizenDocId === selectedPlotOwner.docId &&
                          r.status === 'Pending' &&
                          (r.madeByMark || '').toLowerCase() === operatorSession.officialMark.toLowerCase()
                      )
                        ? 'Resend App Code'
                        : 'Send App Code'}
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={editAppCode}
                      onChange={(e) => setEditAppCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="6-digit App Code"
                      autoComplete="off"
                      className="w-36 px-2.5 py-1 font-mono text-xs bg-white border border-slate-300 rounded-md"
                    />
                    <button
                      type="button"
                      disabled={editPermBusy || !editAgentCode.trim() || editAppCode.trim().length !== 6}
                      onClick={async () => {
                        setEditPermBusy(true);
                        try {
                          const res = await unlockPermanentAgentAccess(
                            selectedPlotOwner,
                            editAgentCode,
                            editAppCode
                          );
                          if (!res.ok) {
                            notify(res.error || 'Could not unlock permanent access.', 'error');
                          } else {
                            setEditAppCode('');
                          }
                        } finally {
                          setEditPermBusy(false);
                        }
                      }}
                      className="px-3 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-40 cursor-pointer"
                    >
                      Unlock Permanent Access
                    </button>
                  </div>
                </div>
              )}

              {/* Selected single block info / rate override */}
              {selectedBlockIdx !== null && selectedPlot.blocks[selectedBlockIdx] && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs font-mono text-slate-700">
                    Selected Block:{' '}
                    <strong>
                      ({selectedPlot.blocks[selectedBlockIdx].x},{' '}
                      {selectedPlot.blocks[selectedBlockIdx].y},{' '}
                      {selectedPlot.blocks[selectedBlockIdx].z})
                    </strong>
                  </div>
                  {readOnly || scopedCitizenDocId ? (
                    <DualCurrencyDisplay
                      compact
                      ion={selectedPlot.blocks[selectedBlockIdx].rateIon}
                      emrPerIon={emrPerIon}
                    />
                  ) : (
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        value={editRate}
                        onChange={(e) => setEditRate(e.target.value)}
                        className="w-24 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                      />
                      <span className="text-xs font-mono text-slate-500">ION</span>
                      <button
                        type="button"
                        onClick={() => void handleSaveBlockRate()}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 cursor-pointer"
                      >
                        Update Rate
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Add single individual coordinate block */}
              {!effectiveReadOnly && !scopedCitizenDocId && (
                <form
                  onSubmit={(e) => void handleAddSingleBlock(e)}
                  className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end"
                >
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Block X</label>
                    <input type="number" value={singleX} onChange={(e) => setSingleX(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Block Y</label>
                    <input type="number" value={singleY} onChange={(e) => setSingleY(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Block Z</label>
                    <input type="number" value={singleZ} onChange={(e) => setSingleZ(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Rate (ION)</label>
                    <input type="number" min={0} value={singleRate} onChange={(e) => setSingleRate(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md" />
                  </div>
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    + Add Coord
                  </button>
                </form>
              )}

              {/* Block-by-block coordinates table */}
              <div className="space-y-2.5">
                <FindBar
                  value={blockFind}
                  onChange={setBlockFind}
                  placeholder="Find coordinate (e.g. X:12, 10,64,20) or ION rate..."
                  matchCount={filteredSelectedBlocks.length}
                  totalCount={selectedPlot.blocks.length}
                  compact
                />
                <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 sticky top-0 border-b border-slate-200">
                      <tr className="text-[11px] font-medium text-slate-500">
                        <th className="py-2 px-3">#</th>
                        <th className="py-2 px-3">Coordinate (X, Y, Z)</th>
                        <th className="py-2 px-3 text-right">Rate (Mat / EMR)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
                      {filteredSelectedBlocks.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="py-5 px-3 text-center font-sans text-slate-400">
                            No block coordinates match your filter.
                          </td>
                        </tr>
                      ) : (
                        filteredSelectedBlocks.map(({ block: b, originalIndex: i }) => (
                          <tr
                            key={`${b.x}_${b.y}_${b.z}_${i}`}
                            onClick={() => {
                              setSelectedBlockIdx(i);
                              setEditRate(String(b.rateIon));
                            }}
                            className={`cursor-pointer hover:bg-slate-50 ${
                              selectedBlockIdx === i ? 'bg-blue-50/70' : ''
                            }`}
                          >
                            <td className="py-2 px-3 text-slate-400">{i + 1}</td>
                            <td className="py-2 px-3 text-slate-900">
                              X:{b.x} · Y:{b.y} · Z:{b.z}
                            </td>
                            <td className="py-2 px-3 text-right">
                              <DualCurrencyDisplay compact ion={b.rateIon} emrPerIon={emrPerIon} />
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Select a plot deed on the left to inspect every purchased block coordinate.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
