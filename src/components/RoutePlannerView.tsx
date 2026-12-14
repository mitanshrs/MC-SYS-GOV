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
} from '../lib/transit';
import { generateDocId } from '../lib/currency';
import { DualCurrencyDisplay } from './ProvenanceFooter';
import { CitizenCodeInput } from './CitizenCodeInput';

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
    operatorSession,
    upsertDoc,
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
  const [payCurrency, setPayCurrency] = useState<'EMR' | 'MAT'>('EMR');

  const activeCzId = scopedCitizenDocId || citizenDocId;
  const selectedCitizen = citizens.find((c) => c.docId === activeCzId);

  const trainRoute = useMemo(
    () =>
      findTrainRoute(
        originArea,
        destArea,
        stations,
        railLines,
        registry?.tierConfigs || [],
        selectedCitizen,
        allowDigging
      ),
    [originArea, destArea, stations, railLines, registry?.tierConfigs, selectedCitizen, allowDigging]
  );

  const highwayRoute = useMemo(
    () => findHighwayRoute(originArea, destArea, highways, selectedCitizen, selectedLaneCode),
    [originArea, destArea, highways, selectedCitizen, selectedLaneCode]
  );

  const availableLanes = useMemo(
    () => (highwayRoute.highway ? getHighwayLanes(highwayRoute.highway) : DEFAULT_HIGHWAY_LANES),
    [highwayRoute.highway]
  );

  const canSubmitForCitizen =
    Boolean(selectedCitizen) &&
    (Boolean(scopedCitizenDocId) || operatorSession?.type !== 'agent' || agentAuthorized);

  const issuePassFromRoute = async (mode: 'train' | 'highway') => {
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
          : highwayRoute.checkpoints.map((c) => c.code),
        homeCityExemptCheckpoints: isTrain ? [] : highwayRoute.homeCityExemptCheckpoints,
        coveredLineIds: isTrain ? trainRoute.coveredLineIds : [],
        priceIon: totalIon,
        paidCurrency: payCurrency,
        status: isInstant ? 'Active' : 'Pending',
        madeByMark,
        approvedByMark,
        approvalStatus,
      },
      true
    );

    if (!isInstant) {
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
          requiredRank,
          status: 'Pending',
        },
        true
      );
    }

    notify(
      isInstant
        ? `Issued active pass ${docId} — Instant Approval`
        : `Submitted ${docId} to ${requiredRank} approval queue`,
      'success'
    );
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
              onChange={(e) => setOriginArea(e.target.value)}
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
              onChange={(e) => setDestArea(e.target.value)}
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
            {!readOnly && (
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
                        {hop.priceIon === 0 ? 'Transfer' : `${hop.priceIon} ION`}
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
              {readOnly ? (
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
                      <strong>Citizen Last-Stop Exemption Applied:</strong>{' '}
                      {selectedCitizen.username} is a citizen of{' '}
                      <span className="font-mono font-semibold">{selectedCitizen.homeAreaCode}</span>.
                      Base toll for final checkpoint{' '}
                      <span className="font-mono font-semibold">
                        {highwayRoute.homeCityExemptCheckpoints.join(', ')}
                      </span>{' '}
                      is <strong>0 ION</strong> (prior stops &amp; leaving {selectedCitizen.homeAreaCode} still pay normally).
                    </div>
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
                      key={seg.checkpoint.code}
                      className={`text-xs border rounded-lg p-3 flex items-center justify-between gap-3 ${
                        seg.homeCityExempt
                          ? 'border-emerald-200 bg-emerald-50/40'
                          : 'border-slate-200'
                      }`}
                    >
                      <div>
                        <p className="font-mono font-semibold text-slate-900">
                          Checkpoint {seg.checkpoint.code}
                        </p>
                        <p className="text-slate-500 mt-0.5 flex flex-wrap items-center gap-1 font-mono">
                          <span>{seg.checkpoint.fromAreaCode}</span>
                          <ArrowRight className="w-3 h-3" />
                          <span>{seg.checkpoint.toAreaCode}</span>
                          <span>· {highwayRoute.selectedLane.name}</span>
                        </p>
                        {seg.homeCityExempt && (
                          <p className="text-[11px] font-medium text-emerald-700 mt-0.5">
                            Citizen Home-City Last Stop — Base Toll Free (0 ION)
                            {seg.laneSurchargeIon > 0 && ` + ${seg.laneSurchargeIon} ION lane fee`}
                          </p>
                        )}
                        {!seg.homeCityExempt && seg.laneSurchargeIon > 0 && (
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
                {highwayRoute.checkpoints.length} checkpoint(s) · {highwayRoute.selectedLane.code}
              </span>
              {readOnly ? (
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
