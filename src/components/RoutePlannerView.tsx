import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Footprints,
  Home,
  Layers,
  Ticket,
  TrainFront,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  DEFAULT_HIGHWAY_LANES,
  findHighwayRoute,
  findTrainRoute,
  getHighwayLanes,
  isSpecialRootCityCitizen,
} from '../lib/transit';
import { generateDocId, ionToEmr } from '../lib/currency';
import {
  executeFlexibleDebit,
  FlexibleChargeSelection,
  PRIORITY_PRESETS,
  PriorityTierChoice,
  validateFlexiblePaymentPlan,
  verifyFlexiblePlanInline,
} from '../lib/flexiblePayment';
import { DualCurrencyDisplay } from './ProvenanceFooter';
import { CitizenCodeInput } from './CitizenCodeInput';
import { FlexiblePaymentSelector, PriorityTierPicker } from './FlexiblePaymentSelector';

export function RoutePlannerView({
  scopedCitizenDocId,
  readOnly = false,
}: {
  scopedCitizenDocId?: string;
  readOnly?: boolean;
}) {
  const {
    registry,
    territories,
    citizens,
    stations,
    railLines,
    highways,
    bankAccounts,
    bankCards,
    quickPayCodes,
    paymentRequests,
    operatorSession,
    upsertDoc,
    removeDoc,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;
  const areas = territories.filter((t) => t.kind === 'city' || t.kind === 'special');

  const [originArea, setOriginArea] = useState(areas[2]?.fullCode || 'MC-03');
  const [destArea, setDestArea] = useState(areas[1]?.fullCode || 'MC-02');
  const [citizenDocId, setCitizenDocId] = useState(scopedCitizenDocId || '');
  const [agentAuthorized, setAgentAuthorized] = useState(true);
  const [selectedLaneCode, setSelectedLaneCode] = useState('STD');
  const [allowDigging, setAllowDigging] = useState(false);
  const [chargeBypassedOverride, setChargeBypassedOverride] = useState<boolean | undefined>(
    undefined
  );
  const [payCurrency, setPayCurrency] = useState<'EMR' | 'MAT'>('EMR');
  const [paymentSelection, setPaymentSelection] = useState<FlexibleChargeSelection>({
    mode: operatorSession?.type === 'agent' ? 'cash' : 'own_bank',
  });
  const [priorityTier, setPriorityTier] = useState<PriorityTierChoice>('Standard');
  const [customPriorityIon, setCustomPriorityIon] = useState('100');
  const [issueAsEmergencyHold, setIssueAsEmergencyHold] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const activeCzId = scopedCitizenDocId || citizenDocId;
  const selectedCitizen = citizens.find((c) => c.docId === activeCzId);
  const effectivePriorityIon =
    priorityTier === 'Custom'
      ? Math.max(10, Math.round(Number(customPriorityIon) || 0))
      : PRIORITY_PRESETS.find((p) => p.tier === priorityTier)?.feeIon ?? 0;

  const trainRoute = useMemo(
    () =>
      findTrainRoute(
        originArea,
        destArea,
        stations,
        railLines,
        registry?.tierConfigs || [],
        selectedCitizen,
        allowDigging,
        territories
      ),
    [originArea, destArea, stations, railLines, registry?.tierConfigs, selectedCitizen, allowDigging, territories]
  );

  const highwayRoute = useMemo(
    () =>
      findHighwayRoute(
        originArea,
        destArea,
        highways,
        selectedCitizen,
        selectedLaneCode,
        territories,
        chargeBypassedOverride !== undefined
          ? { chargeBypassedCheckpoints: chargeBypassedOverride }
          : undefined
      ),
    [originArea, destArea, highways, selectedCitizen, selectedLaneCode, territories, chargeBypassedOverride]
  );

  const effectiveChargeBypassed =
    chargeBypassedOverride ?? highwayRoute.bypassChargeEnabledByDefault;

  const isRootCitySpecialDest = isSpecialRootCityCitizen(
    destArea,
    selectedCitizen,
    territories
  );

  const availableLanes = useMemo(
    () => (highwayRoute.highway ? getHighwayLanes(highwayRoute.highway) : DEFAULT_HIGHWAY_LANES),
    [highwayRoute.highway]
  );

  const effectiveReadOnly = readOnly || !operatorSession;

  const canSubmitForCitizen =
    !effectiveReadOnly &&
    Boolean(selectedCitizen) &&
    (Boolean(scopedCitizenDocId) || operatorSession?.type !== 'agent' || agentAuthorized);

  const issuePassFromRoute = async (mode: 'train' | 'highway') => {
    if (submitting || effectiveReadOnly) return;
    if (!selectedCitizen) {
      notify('Type a valid Citizen CZ ID or exact MC username first.', 'error');
      return;
    }
    if (!canSubmitForCitizen) {
      notify('Enter the citizen’s Fixed Agent Access Code before issuing this ticket.', 'error');
      return;
    }

    const isTrain = mode === 'train';
    const blocked = isTrain ? trainRoute.blockedByCities : highwayRoute.blockedByCities;
    if (blocked.length > 0) {
      notify(
        `DECLINED — Citizen ${selectedCitizen.username} is barred from entering ${blocked.join(', ')}.`,
        'error'
      );
      return;
    }

    const totalIon = isTrain ? trainRoute.totalIon : highwayRoute.totalIon;
    const includesIntercity = isTrain
      ? trainRoute.includesIntercity
      : highwayRoute.includesIntercity;
    const prefix = includesIntercity ? 'IC' : isTrain ? 'TR' : 'HW';
    const docId = generateDocId(prefix, originArea);
    const id = `ps_${Date.now()}`;

    const isAgent = operatorSession?.type === 'agent';
    const isInstant = Boolean(
      operatorSession?.instantApproval &&
        (!includesIntercity || operatorSession.handlesIntercity)
    );
    const priorityFee = !isInstant ? effectivePriorityIon : 0;

    const effectiveSelection: FlexibleChargeSelection =
      payCurrency === 'MAT' && paymentSelection.mode !== 'cash'
        ? { ...paymentSelection, mode: 'mat_vault' }
        : paymentSelection;

    const totalChargeIon =
      effectiveSelection.mode === 'cash' ? 0 : totalIon + priorityFee;
    const isPosMode =
      effectiveSelection.mode === 'quick_pay' ||
      effectiveSelection.mode === 'charge_card' ||
      effectiveSelection.mode === 'payment_number';
    const shouldProcessPayment = totalChargeIon > 0 && (!isInstant || isPosMode);

    let planResult: ReturnType<typeof validateFlexiblePaymentPlan> | null = null;
    if (shouldProcessPayment) {
      planResult = validateFlexiblePaymentPlan({
        selection: effectiveSelection,
        subjectCitizen: selectedCitizen,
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
        notify(planResult.error || 'Select a valid payment method.', 'error');
        return;
      }

      const ver = await verifyFlexiblePlanInline(
        planResult,
        effectiveSelection.enteredPin || effectiveSelection.cardPin || ''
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
          txType: totalIon > 0 ? 'PassPurchase' : 'PriorityFee',
          counterparty: `Federal Transit (${docId})`,
          note: `${isTrain ? 'Train' : 'Highway'} pass ${originArea}→${destArea}${priorityFee > 0 ? ` + ${priorityFee} ION Priority` : ''}`,
          merchantId: operatorSession?.shopId,
          merchantName: operatorSession?.officialMark,
        });
        debitTxId = res.txId;
      }

      const requiredRank = includesIntercity ? 'Official Gov' : 'Gov Worker';
      const madeByMark = operatorSession?.officialMark || `SELF-${selectedCitizen.docId}`;
      const approvalStatus = isInstant
        ? 'Approved'
        : includesIntercity
        ? 'Pending_Official_Gov'
        : 'Pending_Gov_Worker';
      const approvedByMark = isInstant
        ? operatorSession!.officialMark
        : `Pending ${requiredRank}`;

      const paidCurrencyLabel =
        effectiveSelection.mode === 'mat_vault' || payCurrency === 'MAT'
          ? 'MAT'
          : 'EMR';

      await upsertDoc(
        'passes',
        id,
        {
          kind: 'prepaid',
          docId,
          citizenDocId: selectedCitizen.docId,
          citizenUsername: selectedCitizen.username,
          mode,
          includesIntercity,
          tier: isTrain ? trainRoute.highestTier : highwayRoute.highway?.tier || 'Inter-City',
          laneCode: isTrain ? undefined : highwayRoute.selectedLane.code,
          laneName: isTrain ? undefined : highwayRoute.selectedLane.name,
          laneSurchargeIon: isTrain ? undefined : highwayRoute.selectedLane.surchargeIon,
          originAreaCode: originArea,
          destinationAreaCode: destArea,
          routeStops: isTrain ? trainRoute.visitedAreas : highwayRoute.visitedAreas,
          coveredCheckpointCodes: isTrain
            ? []
            : Array.from(
                new Set([
                  ...highwayRoute.checkpoints.map((c) => c.code),
                  ...highwayRoute.bypassedCheckpointCodes,
                ])
              ),
          homeCityExemptCheckpoints: isTrain ? [] : highwayRoute.homeCityExemptCheckpoints,
          coveredLineIds: isTrain ? trainRoute.coveredLineIds : [],
          priceIon: totalIon,
          paidCurrency: paidCurrencyLabel,
          status: isInstant ? 'Active' : 'Pending',
          readyForUse: !issueAsEmergencyHold,
          madeByMark,
          approvedByMark,
          approvalStatus,
        },
        true
      );

      if (!isInstant) {
        const usedCash = effectiveSelection.mode === 'cash';
        const isOnlineOrder = !usedCash;
        await upsertDoc(
          'approvals',
          `apr_${Date.now()}`,
          {
            docType: prefix,
            targetCollection: 'passes',
            targetDocKey: id,
            targetDocId: docId,
            summary: `${isTrain ? 'Train' : `Highway (${highwayRoute.selectedLane.name})`} Pass ${originArea} → ${destArea} for ${selectedCitizen.username}`,
            citizenDocId: selectedCitizen.docId,
            amountIon: totalIon,
            madeByMark,
            isAgentSubmission: Boolean(isAgent),
            shopId: operatorSession?.shopId,
            paymentMethod: usedCash ? 'Cash' : 'Online',
            paymentChoice: planResult?.paymentChoice || (usedCash ? 'Cash' : 'BankAccount'),
            payerCitizenDocId: planResult?.payerCitizen?.docId || selectedCitizen.docId,
            payerLabel: planResult?.payerLabel || selectedCitizen.username,
            payerBankAccountId: isOnlineOrder ? planResult?.payerBank?.id : undefined,
            payerCardId: isOnlineOrder ? planResult?.payerCard?.id : undefined,
            payerCardLast4: isOnlineOrder ? planResult?.payerCard?.cardLast4 : undefined,
            paidOnSubmit: Boolean(isOnlineOrder && totalIon > 0 && debitTxId),
            paymentTxId: debitTxId,
            isPriority: priorityFee > 0,
            priorityFeeIon: priorityFee,
            priorityTier: priorityFee > 0 ? priorityTier : undefined,
            priorityPaidByCitizenDocId:
              priorityFee > 0
                ? planResult?.payerCitizen?.docId || selectedCitizen.docId
                : undefined,
            priorityPaymentMethod:
              priorityFee > 0 ? planResult?.paymentChoice || 'Cash' : undefined,
            priorityTxId: priorityFee > 0 ? debitTxId : undefined,
            requiredRank,
            status: 'Pending',
          },
          true
        );
      }

      setPaymentSelection((prev) => ({
        ...prev,
        enteredPin: '',
        cardPin: '',
        cardExp: '',
        quickPayCode: '',
        cardNumber: '',
        paymentRequestDocId: '',
      }));
      notify(
        isInstant
          ? `Issued active pass ${docId} — Instant Approval`
          : `Submitted ${docId} to ${requiredRank} approval queue${priorityFee > 0 ? ` (Priority +${priorityFee} ION)` : ''}`,
        'success'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-slate-900">
          Route &amp; Fare Calculator
        </h2>
        <p className="text-sm text-slate-600 mt-0.5">
          Compare station-transfer rail tiers against multi-lane walking highways. Citizens pay 0 ION base toll on their final stop entering their own home city (leaving home still pays normally).
        </p>
      </div>

      {/* Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">From Area</label>
            <select
              value={originArea}
              onChange={(e) => {
                setOriginArea(e.target.value);
                setChargeBypassedOverride(undefined);
              }}
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
            >
              {areas.map((a) => (
                <option key={a.id} value={a.fullCode}>
                  {a.fullCode} — {a.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">To Destination Area</label>
            <select
              value={destArea}
              onChange={(e) => {
                setDestArea(e.target.value);
                setChargeBypassedOverride(undefined);
              }}
              className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
            >
              {areas.map((a) => (
                <option key={a.id} value={a.fullCode}>
                  {a.fullCode} — {a.name}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-between gap-3 pb-0.5">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={allowDigging}
                onChange={(e) => setAllowDigging(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>Include Digging lines</span>
            </label>
            {!effectiveReadOnly && (
              <select
                value={payCurrency}
                onChange={(e) => setPayCurrency(e.target.value as 'EMR' | 'MAT')}
                className="px-2.5 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
              >
                <option value="EMR">Pay EMR</option>
                <option value="MAT">Pay Mat</option>
              </select>
            )}
          </div>
        </div>

        {/* Plain-text CZ Input (No dropdown options) */}
        {!scopedCitizenDocId && (
          <CitizenCodeInput
            label="Traveler Citizen CZ ID or MC Username (Home-City Exemption & Ban Check)"
            value={citizenDocId}
            onChange={(czId, _cz, authorized) => {
              setCitizenDocId(czId);
              setAgentAuthorized(authorized);
            }}
            helperText="Enter the exact CZ ID or Minecraft username to check city entry bans and apply Home-City Free Final-Stop pricing."
          />
        )}

        {!effectiveReadOnly && selectedCitizen && (
          <div className="space-y-3 pt-1">
            <FlexiblePaymentSelector
              subjectCitizen={selectedCitizen}
              amountEmr={ionToEmr(
                (trainRoute.found ? trainRoute.totalIon : highwayRoute.totalIon) +
                  effectivePriorityIon,
                emrPerIon
              )}
              amountIon={
                (trainRoute.found ? trainRoute.totalIon : highwayRoute.totalIon) +
                effectivePriorityIon
              }
              emrPerIon={emrPerIon}
              selection={paymentSelection}
              onChange={setPaymentSelection}
              bankAccounts={bankAccounts}
              allowCash={Boolean(operatorSession)}
              allowMatVault={true}
              allowAgentPos={Boolean(operatorSession)}
              requirePinInline={true}
              orderLabel={`Transit Pass ${originArea} -> ${destArea}`}
              title={
                operatorSession?.type === 'agent'
                  ? 'Agent Checkout Payment Method (Cash, Quick Pay, Charge Card, Pay #, Bank, or MAT)'
                  : operatorSession
                    ? 'Operator Checkout Payment Method (POS, Bank Account, MAT Vault, or Cash)'
                    : 'Payment Source (Bank Account or MAT Vault)'
              }
            />

            {!operatorSession?.instantApproval && (
              <PriorityTierPicker
                tier={priorityTier}
                customIon={customPriorityIon}
                emrPerIon={emrPerIon}
                onChangeTier={setPriorityTier}
                onChangeCustomIon={setCustomPriorityIon}
              />
            )}

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={issueAsEmergencyHold}
                onChange={(e) => setIssueAsEmergencyHold(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>
                Save as <strong>Emergency Pass (&quot;Not To Be Used&quot;)</strong> initially — prevents accidental scanning until switched to &quot;In Use&quot;
              </span>
            </label>
          </div>
        )}
      </div>

      {/* Side-by-Side Comparison: Train/Cart vs Walking Highway */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Train / Personal Cart Network */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <TrainFront className="w-5 h-5 text-blue-700" />
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Train / Personal Cart Network
                  </h3>
                  <p className="text-xs text-slate-500">
                    Station-to-station tier transfer routing
                  </p>
                </div>
              </div>
              {trainRoute.found && (
                <DualCurrencyDisplay ion={trainRoute.totalIon} emrPerIon={emrPerIon} />
              )}
            </div>

            {!trainRoute.found ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                No active train route connects {originArea} to {destArea}. Try enabling Digging lines or check Station transfers.
              </p>
            ) : (
              <div className="py-4 space-y-3">
                {trainRoute.blockedByCities.length > 0 && (
                  <div className="flex items-start gap-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
                    <Ban className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <strong>Entry Declined:</strong> {selectedCitizen?.username} is restricted from entering{' '}
                      <span className="font-mono">{trainRoute.blockedByCities.join(', ')}</span> due to civic history.
                    </div>
                  </div>
                )}

                {trainRoute.hasDiggingWarning && (
                  <div className="flex items-start gap-2.5 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>Route includes tunnel lines currently in Digging / Construction.</span>
                  </div>
                )}

                {isRootCitySpecialDest && (
                  <div className="flex items-start gap-2.5 text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
                    <Home className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                    <div>
                      <strong>Root-City Special Area Exemption ({selectedCitizen?.homeAreaCode} → {destArea}):</strong>{' '}
                      Basic rail entry is <strong>0 ION</strong>. Higher-tier rail lines charge only the extra tier fee.
                    </div>
                  </div>
                )}

                <ol className="space-y-2.5">
                  {trainRoute.hops.map((hop, idx) => (
                    <li
                      key={idx}
                      className="text-xs border border-slate-200 rounded-lg p-3 flex items-center justify-between gap-3"
                    >
                      <div>
                        <p className="font-medium text-slate-900">
                          {hop.type === 'transfer' ? (
                            <span>
                              Station Transfer: {hop.fromStation.name} → {hop.toStation.name}
                            </span>
                          ) : (
                            <span>
                              Ride {hop.line?.code} ({hop.line?.tier} · {hop.line?.status})
                            </span>
                          )}
                        </p>
                        <p className="font-mono text-slate-500 mt-0.5">
                          {hop.fromStation.areaCode} ({hop.fromStation.code}) →{' '}
                          {hop.toStation.areaCode} ({hop.toStation.code})
                        </p>
                      </div>
                      <span className="font-mono tabular-nums text-slate-700 shrink-0">
                        {hop.type === 'transfer'
                          ? 'Transfer'
                          : hop.priceIon === 0
                            ? '0 ION (Root Free)'
                            : `${hop.priceIon} ION`}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>

          {trainRoute.found && (
            <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
              <span className="text-xs text-slate-500">
                Highest Tier: <strong className="text-slate-800">{trainRoute.highestTier}</strong>
              </span>
              {effectiveReadOnly ? (
                <span className="text-xs text-slate-500">
                  Visit a Gov Doc Office or Agent Shop to purchase this pass
                </span>
              ) : (
                <button
                  type="button"
                  disabled={trainRoute.blockedByCities.length > 0 || !canSubmitForCitizen}
                  onClick={() => void issuePassFromRoute('train')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Ticket className="w-3.5 h-3.5" />
                  <span>Issue {trainRoute.includesIntercity ? 'IC / Train' : 'Train'} Pass</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Walking Highway Network */}
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <Footprints className="w-5 h-5 text-emerald-700" />
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Walking Highway Network
                  </h3>
                  <p className="text-xs text-slate-500">
                    Select lane speed &amp; pay only for required checkpoints
                  </p>
                </div>
              </div>
              {highwayRoute.found && (
                <DualCurrencyDisplay ion={highwayRoute.totalIon} emrPerIon={emrPerIon} />
              )}
            </div>

            {!highwayRoute.found ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                No walking highway checkpoints connect {originArea} to {destArea}.
              </p>
            ) : (
              <div className="py-4 space-y-3">
                {/* Highway Lane Picker */}
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2">
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                    <Layers className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Highway Checking Lane</span>
                  </label>
                  <select
                    value={highwayRoute.selectedLane.code}
                    onChange={(e) => setSelectedLaneCode(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                  >
                    {availableLanes.map((lane) => (
                      <option key={lane.code} value={lane.code}>
                        {lane.name} ({lane.code}) —{' '}
                        {lane.citizenHomeFree
                          ? '0 ION · Home-City Last Stop'
                          : lane.surchargeIon > 0
                          ? `+${lane.surchargeIon} ION / checkpoint`
                          : 'Base Toll (+0 ION)'}
                      </option>
                    ))}
                  </select>
                </div>

                {highwayRoute.blockedByCities.length > 0 && (
                  <div className="flex items-start gap-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
                    <Ban className="w-4 h-4 shrink-0 mt-0.5" />
                    <div>
                      <strong>Entry Declined:</strong> {selectedCitizen?.username} cannot pass into{' '}
                      <span className="font-mono">{highwayRoute.blockedByCities.join(', ')}</span>.
                    </div>
                  </div>
                )}

                {highwayRoute.homeCityExemptCheckpoints.length > 0 && selectedCitizen && (
                  <div className="flex items-start gap-2.5 text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
                    <Home className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                    <div>
                      <strong>
                        {isRootCitySpecialDest
                          ? `Root-City Basic Entry Exemption (${selectedCitizen.homeAreaCode} → ${destArea}):`
                          : 'Citizen Last-Stop Exemption Applied:'}
                      </strong>{' '}
                      {selectedCitizen.username} is a citizen of{' '}
                      <span className="font-mono font-semibold">{selectedCitizen.homeAreaCode}</span>.
                      Basic entry toll at{' '}
                      <span className="font-mono font-semibold">
                        {highwayRoute.homeCityExemptCheckpoints.join(', ')}
                      </span>{' '}
                      is <strong>0 ION</strong>
                      {isRootCitySpecialDest
                        ? ' (higher-tier FAST/VIP lanes charge only the tier surcharge).'
                        : ` (prior stops & leaving ${selectedCitizen.homeAreaCode} still pay normally).`}
                    </div>
                  </div>
                )}

                {highwayRoute.bypassedCheckpointCodes.length > 0 && (
                  <div className="text-xs text-indigo-950 bg-indigo-50/80 border border-indigo-200 rounded-lg p-3 space-y-2">
                    <div className="flex items-start gap-2.5">
                      <Footprints className="w-4 h-4 shrink-0 mt-0.5 text-indigo-700" />
                      <div>
                        <strong>Trunk Bypass Detected (Origin {originArea}):</strong> Travelers starting from{' '}
                        <span className="font-mono font-semibold">{originArea}</span> bypass entering gate(s){' '}
                        <span className="font-mono font-semibold">
                          {highwayRoute.bypassedCheckpointCodes.join(', ')}
                        </span>{' '}
                        on the highway, and those checkpoint(s) are automatically logged as{' '}
                        <strong>Claim</strong> when this pass is used.
                      </div>
                    </div>
                    <label className="inline-flex items-center gap-2 font-medium text-indigo-900 cursor-pointer pl-6">
                      <input
                        type="checkbox"
                        checked={effectiveChargeBypassed}
                        onChange={(e) => setChargeBypassedOverride(e.target.checked)}
                        className="rounded border-indigo-400"
                      />
                      <span>
                        Charge bypassed checkpoint toll even if bypassed (still using highway){' '}
                        <span className="font-mono">
                          {effectiveChargeBypassed
                            ? `(+${highwayRoute.bypassChargedTotalIon} ION)`
                            : '(0 ION waived)'}
                        </span>
                      </span>
                    </label>
                  </div>
                )}

                {highwayRoute.highway && (
                  <p className="text-xs font-mono text-slate-600">
                    Corridor: <strong className="text-slate-900">{highwayRoute.highway.code}</strong> ·{' '}
                    {highwayRoute.highway.name}
                  </p>
                )}

                <ol className="space-y-2.5">
                  {highwayRoute.segments.map((seg) => (
                    <li
                      key={`${seg.checkpoint.code}_${seg.isOffPathBypassClaim ? 'bp' : 'dir'}`}
                      className={`text-xs border rounded-lg p-3 flex items-center justify-between gap-3 ${
                        seg.isFreeConnector || seg.homeCityExempt
                          ? 'border-emerald-200 bg-emerald-50/40'
                          : seg.bypassCharged
                          ? 'border-indigo-200 bg-indigo-50/40'
                          : seg.gateStatus === 'OffOpen'
                          ? 'border-amber-200 bg-amber-50/40'
                          : 'border-slate-200'
                      }`}
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-mono font-semibold text-slate-900">
                            Checkpoint {seg.checkpoint.code}
                          </p>
                          {seg.gateStatus === 'OffOpen' && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">
                              OFF · GATES OPEN
                            </span>
                          )}
                          {seg.isFreeConnector && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-300">
                              FREE OPEN (0 ION)
                            </span>
                          )}
                          {seg.bypassedForOrigin && (
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                                seg.bypassCharged
                                  ? 'bg-indigo-100 text-indigo-900 border-indigo-300'
                                  : 'bg-blue-100 text-blue-900 border-blue-300'
                              }`}
                            >
                              {seg.bypassCharged
                                ? `BYPASSED · CHARGED (${seg.effectivePriceIon} ION)`
                                : 'BYPASSED · WAIVED (0 ION)'}
                            </span>
                          )}
                        </div>
                        <p className="text-slate-500 mt-0.5 flex flex-wrap items-center gap-1 font-mono">
                          <span>{seg.checkpoint.fromAreaCode}</span>
                          <ArrowRight className="w-3 h-3" />
                          <span>{seg.checkpoint.toAreaCode}</span>
                          <span>
                            ·{' '}
                            {seg.isFreeConnector
                              ? 'Free Open Connector'
                              : seg.isOffPathBypassClaim
                              ? 'Highway Use Claim'
                              : highwayRoute.selectedLane.name}
                          </span>
                        </p>
                        {seg.gateStatus === 'OffOpen' && (
                          <p className="text-[11px] text-amber-800 mt-0.5">
                            Gates open — being on highway assumes ticket
                            {seg.assumedTicketFrom ? ` (${seg.assumedTicketFrom})` : ''}; log entry in Open-Gate Check-In.
                          </p>
                        )}
                        {seg.bypassedForOrigin && (
                          <p className="text-[11px] text-indigo-800 mt-0.5">
                            {seg.bypassCharged
                              ? seg.isOffPathBypassClaim
                                ? 'Gate bypassed from origin, highway use toll applied — logged as Claim when pass is used.'
                                : 'Gate bypassed for origin — highway use toll still applied.'
                              : seg.isOffPathBypassClaim
                              ? 'Gate bypassed on highway (toll waived) — still logged as Claim when pass is used.'
                              : 'Gate bypassed for origin (toll waived, 0 ION).'}
                          </p>
                        )}
                        {seg.isFreeConnector && (
                          <p className="text-[11px] font-medium text-emerald-700 mt-0.5">
                            Free Open Entry Connector (0 ION) — optional self-log in Open-Gate Check-In
                          </p>
                        )}
                        {seg.homeCityExempt && (
                          <p className="text-[11px] font-medium text-emerald-700 mt-0.5">
                            {isRootCitySpecialDest
                              ? 'Root-City Special Area — Basic Entry Free (0 ION)'
                              : 'Citizen Home-City Last Stop — Base Toll Free (0 ION)'}
                            {seg.laneSurchargeIon > 0 && ` + ${seg.laneSurchargeIon} ION tier fee`}
                          </p>
                        )}
                        {!seg.homeCityExempt && !seg.isFreeConnector && !seg.bypassedForOrigin && seg.laneSurchargeIon > 0 && (
                          <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                            {seg.basePriceIon} ION base + {seg.laneSurchargeIon} ION lane
                          </p>
                        )}
                      </div>
                      <DualCurrencyDisplay
                        compact
                        ion={seg.effectivePriceIon}
                        emrPerIon={emrPerIon}
                      />
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>

          {highwayRoute.found && (
            <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
              <span className="text-xs text-slate-500 font-mono">
                {highwayRoute.checkpoints.length} gate(s)
                {highwayRoute.bypassedCheckpointCodes.length > 0
                  ? ` + ${highwayRoute.bypassedCheckpointCodes.length} bypass claim(s)`
                  : ''}{' '}
                · {highwayRoute.selectedLane.code}
              </span>
              {effectiveReadOnly ? (
                <span className="text-xs text-slate-500">
                  Visit a Gov Doc Office or Agent Shop to purchase this pass
                </span>
              ) : (
                <button
                  type="button"
                  disabled={highwayRoute.blockedByCities.length > 0 || !canSubmitForCitizen}
                  onClick={() => void issuePassFromRoute('highway')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Ticket className="w-3.5 h-3.5" />
                  <span>Issue {highwayRoute.includesIntercity ? 'IC / Highway' : 'Highway'} Pass</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
