import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Ban,
  Building2,
  CheckCircle2,
  Footprints,
  Layers,
  Lock,
  Play,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
  Square,
  TrainFront,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  buildClaimTripsForScan,
  clampScanField,
  DEFAULT_HIGHWAY_LANES,
  formatCheckpointGateLabel,
  getCheckpointGateStatus,
  getHighwayLanes,
  verifyAtCheckpoint,
  verifyAtStation,
  verifyCityEntry,
} from '../lib/transit';
import { generateDocId } from '../lib/currency';
import { Highway, HighwayCheckpoint } from '../types/civic';
import { FindBar } from './FindBar';

interface CheckpointWithHighway extends HighwayCheckpoint {
  highway: Highway;
}

type CheckerMode = 'highway' | 'station' | 'city_entry';

export function WorkerVipLaneView() {
  const {
    registry,
    territories,
    stations,
    railLines,
    highways,
    citizens,
    passes,
    scanLogs,
    operatorSession,
    upsertDoc,
    notify,
  } = useCivic();

  const lockedMode: CheckerMode | null =
    operatorSession?.rank === 'Station Checker'
      ? 'station'
      : operatorSession?.rank === 'City Entry Checker'
      ? 'city_entry'
      : operatorSession?.rank === 'Highway Checker' ||
        operatorSession?.rank === 'Checkpoint Worker'
      ? 'highway'
      : null;

  const [mode, setMode] = useState<CheckerMode>(lockedMode || 'highway');

  useEffect(() => {
    if (lockedMode) setMode(lockedMode);
  }, [lockedMode]);

  const allCheckpoints = useMemo<CheckpointWithHighway[]>(
    () =>
      highways.flatMap((hw) =>
        hw.checkpoints.map((cp) => ({
          ...cp,
          highway: hw,
        }))
      ),
    [highways]
  );

  const cityAreas = useMemo(
    () => territories.filter((t) => t.kind === 'city' || t.kind === 'special'),
    [territories]
  );

  // Strict Role / Assigned Post Filtering per mode
  const allowedUpper = useMemo(
    () => (operatorSession?.allowedCheckpointCodes || []).map((c) => c.toUpperCase()),
    [operatorSession?.allowedCheckpointCodes]
  );

  const permittedCheckpoints = useMemo(() => {
    if (allowedUpper.length > 0) {
      const matched = allCheckpoints.filter((cp) => allowedUpper.includes(cp.code.toUpperCase()));
      if (matched.length > 0 || lockedMode === 'highway') return matched;
    }
    return allCheckpoints;
  }, [allCheckpoints, allowedUpper, lockedMode]);

  const permittedStations = useMemo(() => {
    if (allowedUpper.length > 0) {
      const matched = stations.filter((st) => allowedUpper.includes(st.code.toUpperCase()));
      if (matched.length > 0 || lockedMode === 'station') return matched;
    }
    return stations;
  }, [stations, allowedUpper, lockedMode]);

  const permittedCities = useMemo(() => {
    if (allowedUpper.length > 0) {
      const matched = cityAreas.filter((a) => allowedUpper.includes(a.fullCode.toUpperCase()));
      if (matched.length > 0 || lockedMode === 'city_entry') return matched;
    }
    return cityAreas;
  }, [cityAreas, allowedUpper, lockedMode]);

  const isCheckpointLocked = allowedUpper.length > 0 && permittedCheckpoints.length <= 1;
  const isStationLocked = allowedUpper.length > 0 && permittedStations.length <= 1;
  const isCityLocked = allowedUpper.length > 0 && permittedCities.length <= 1;

  const [selectedCheckpointCode, setSelectedCheckpointCode] = useState(
    operatorSession?.allowedCheckpointCodes?.[0] ||
      operatorSession?.assignedCheckpointCode ||
      permittedCheckpoints[0]?.code ||
      ''
  );
  const [selectedStationCode, setSelectedStationCode] = useState(
    operatorSession?.allowedCheckpointCodes?.[0] ||
      operatorSession?.assignedCheckpointCode ||
      permittedStations[0]?.code ||
      ''
  );
  const [selectedCityCode, setSelectedCityCode] = useState(
    operatorSession?.allowedCheckpointCodes?.[0] ||
      operatorSession?.assignedCheckpointCode ||
      permittedCities[0]?.fullCode ||
      ''
  );

  useEffect(() => {
    if (
      permittedCheckpoints.length > 0 &&
      !permittedCheckpoints.some((c) => c.code === selectedCheckpointCode)
    ) {
      setSelectedCheckpointCode(permittedCheckpoints[0].code);
    }
  }, [permittedCheckpoints, selectedCheckpointCode]);

  useEffect(() => {
    if (
      permittedStations.length > 0 &&
      !permittedStations.some((s) => s.code === selectedStationCode)
    ) {
      setSelectedStationCode(permittedStations[0].code);
    }
  }, [permittedStations, selectedStationCode]);

  useEffect(() => {
    if (
      permittedCities.length > 0 &&
      !permittedCities.some((a) => a.fullCode === selectedCityCode)
    ) {
      setSelectedCityCode(permittedCities[0].fullCode);
    }
  }, [permittedCities, selectedCityCode]);

  const activeCheckpoint =
    permittedCheckpoints.find((c) => c.code === selectedCheckpointCode) ||
    permittedCheckpoints[0];
  const activeStation =
    permittedStations.find((s) => s.code === selectedStationCode) ||
    permittedStations[0];
  const activeCity =
    permittedCities.find((a) => a.fullCode === selectedCityCode) ||
    permittedCities[0];

  const permittedLanes = useMemo(() => {
    const hwLanes = activeCheckpoint
      ? getHighwayLanes(activeCheckpoint.highway)
      : DEFAULT_HIGHWAY_LANES;
    const allowedLaneCodes = operatorSession?.allowedLaneCodes || [];
    if (allowedLaneCodes.length > 0) {
      const upper = allowedLaneCodes.map((l) => l.toUpperCase());
      const filtered = hwLanes.filter((l) => upper.includes(l.code.toUpperCase()));
      if (filtered.length > 0) return filtered;
    }
    return hwLanes;
  }, [activeCheckpoint, operatorSession?.allowedLaneCodes]);

  // Shift Start Lane Gate for Highway Checkers
  const [selectedLaneCode, setSelectedLaneCode] = useState<string>(
    permittedLanes[0]?.code || 'STD'
  );
  const [shiftStarted, setShiftStarted] = useState<boolean>(false);

  useEffect(() => {
    if (
      permittedLanes.length > 0 &&
      !permittedLanes.some((l) => l.code === selectedLaneCode)
    ) {
      setSelectedLaneCode(permittedLanes[0].code);
      setShiftStarted(false);
    }
  }, [permittedLanes, selectedLaneCode]);

  const activeLane =
    permittedLanes.find((l) => l.code === selectedLaneCode) ||
    permittedLanes[0] ||
    DEFAULT_HIGHWAY_LANES[0];

  const [scanInput, setScanInput] = useState('');
  const [submittedQuery, setSubmittedQuery] = useState('');
  const [logFind, setLogFind] = useState('');
  const [assumeUpstreamTicket, setAssumeUpstreamTicket] = useState(true);
  const [autoLogOpenCorridor, setAutoLogOpenCorridor] = useState(true);

  const activeGateStatus = activeCheckpoint
    ? getCheckpointGateStatus(activeCheckpoint)
    : 'Active';

  const downstreamOpenGates = useMemo(() => {
    if (mode !== 'highway' || !activeCheckpoint) return [];
    const hw = activeCheckpoint.highway;
    return hw.checkpoints.filter(
      (cp) =>
        cp.code !== activeCheckpoint.code &&
        (getCheckpointGateStatus(cp) === 'OffOpen' ||
          getCheckpointGateStatus(cp) === 'FreeOpen')
    );
  }, [mode, activeCheckpoint]);

  const activePostCode =
    mode === 'highway'
      ? activeCheckpoint?.code || ''
      : mode === 'station'
      ? activeStation?.code || ''
      : activeCity?.fullCode || '';

  const isTerminalReady =
    mode === 'highway'
      ? Boolean(shiftStarted && activeCheckpoint)
      : mode === 'station'
      ? Boolean(activeStation)
      : Boolean(activeCity);

  const verdict = useMemo(() => {
    if (!isTerminalReady || !submittedQuery.trim()) return null;
    if (mode === 'highway' && activeCheckpoint) {
      return verifyAtCheckpoint(
        submittedQuery,
        activeCheckpoint,
        activeLane,
        activeCheckpoint.highway,
        citizens,
        passes,
        territories,
        { assumeUpstreamHighwayTicket: assumeUpstreamTicket, scanLogs }
      );
    }
    if (mode === 'station' && activeStation) {
      return verifyAtStation(
        submittedQuery,
        activeStation,
        railLines,
        citizens,
        passes,
        territories,
        registry?.tierConfigs,
        scanLogs
      );
    }
    if (mode === 'city_entry' && activeCity) {
      return verifyCityEntry(
        submittedQuery,
        activeCity.fullCode,
        activeCity.name,
        citizens,
        passes,
        territories,
        scanLogs
      );
    }
    return null;
  }, [
    isTerminalReady,
    submittedQuery,
    mode,
    activeCheckpoint,
    activeLane,
    activeStation,
    activeCity,
    railLines,
    citizens,
    passes,
    territories,
    registry?.tierConfigs,
    assumeUpstreamTicket,
    scanLogs,
  ]);

  const postLogs = useMemo(
    () => scanLogs.filter((l) => l.checkpointCode === activePostCode),
    [scanLogs, activePostCode]
  );

  const filteredPostLogs = useMemo(() => {
    const q = logFind.trim().toLowerCase();
    const list = q
      ? postLogs.filter((log) =>
          [
            log.docId,
            log.travelerUsername || '',
            log.passCode || '',
            log.lane || '',
            log.fromArea || '',
            log.toArea || '',
            log.verdict || '',
          ]
            .join(' ')
            .toLowerCase()
            .includes(q)
        )
      : postLogs;
    return list.slice(0, 30);
  }, [postLogs, logFind]);

  const handleRunCheck = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'highway' && !shiftStarted) {
      notify('Select your working lane and click Start Shift first.', 'error');
      return;
    }
    setSubmittedQuery(scanInput.trim());
  };

  const logScanAndAct = async (
    action:
      | 'prepaid'
      | 'home_citizen'
      | 'membership'
      | 'postpaid'
      | 'free_open'
      | 'open_gate'
      | 'refusal'
  ) => {
    if (!verdict || !activePostCode) return;
    const workerMark = operatorSession?.officialMark || 'WRK-MC-01-00001';
    const workerUsername = operatorSession?.username || 'FieldChecker';
    const now = new Date().toISOString().slice(0, 16).replace('T', ' ');

    const matchedPass = verdict.matchedPass;
    let newlyClaimedBypassCps: { code: string; fromAreaCode: string; toAreaCode: string }[] = [];

    if (action !== 'refusal' && matchedPass) {
      const scanMode: 'train' | 'highway' = mode === 'station' ? 'train' : 'highway';
      const claimKind: 'Direct' | 'OpenGate' | 'Station' | 'CityEntry' =
        action === 'open_gate'
          ? 'OpenGate'
          : mode === 'station'
          ? 'Station'
          : mode === 'city_entry'
          ? 'CityEntry'
          : 'Direct';
      const { nextTrips, newlyClaimedBypassCps: bypassCps, shouldMarkPassUsed } = buildClaimTripsForScan({
        pass: matchedPass,
        scannedCheckpointCode: activePostCode,
        scannedFromArea: verdict.fromArea,
        scannedToArea: verdict.toArea,
        scanMode,
        laneCode: mode === 'highway' ? activeLane.code : mode === 'station' ? 'RAIL' : 'CITY',
        laneName:
          mode === 'highway'
            ? activeLane.name
            : mode === 'station'
            ? `Station ${activeStation?.code || ''}`
            : `City Entry ${activeCity?.fullCode || ''}`,
        claimKind,
        feeIon: action === 'postpaid' ? verdict.postpaidFeeIon : 0,
        settled: action !== 'postpaid',
        workerUsername,
        workerMark,
        highways,
        timestamp: now,
      });
      newlyClaimedBypassCps = bypassCps;

      await upsertDoc(
        'passes',
        matchedPass.id,
        action === 'membership'
          ? {
              ticketsUsed: (matchedPass.ticketsUsed ?? 0) + 1,
              trips: nextTrips,
              ...(shouldMarkPassUsed ? { status: 'Used' } : {}),
            }
          : {
              trips: nextTrips,
              ...(shouldMarkPassUsed ? { status: 'Used' } : {}),
            },
        false
      );
    }

    const baseLaneLabel =
      mode === 'highway'
        ? `${activeLane.name} (${activeLane.code})`
        : mode === 'station'
        ? `Station Platform (${activeStation?.code || ''})`
        : `City Entry Gate (${activeCity?.fullCode || ''})`;

    const tsBase = Date.now();
    await upsertDoc(
      'finance',
      `fin_sc_${tsBase}`,
      {
        kind: 'scan',
        docId: generateDocId('SC', activePostCode),
        checkpointCode: clampScanField(activePostCode, 40),
        lane: clampScanField(baseLaneLabel, 60),
        workerUsername: clampScanField(workerUsername, 40),
        workerMark: clampScanField(workerMark, 80),
        travelerUsername: clampScanField(verdict.travelerUsername, 40),
        passCode: clampScanField(verdict.passCode, 40),
        fromArea: clampScanField(verdict.fromArea, 40),
        toArea: clampScanField(verdict.toArea, 40),
        verdict: clampScanField(verdict.headline, 160),
      },
      true
    );

    const loggedExtraCodes = new Set<string>();
    let extraLoggedCount = 0;

    // Auto-log bypassed corridor checkpoints (e.g. MC-01-02) as Claim when pass is used
    for (let idx = 0; idx < newlyClaimedBypassCps.length; idx++) {
      const cp = newlyClaimedBypassCps[idx];
      const alreadyInScans = scanLogs.some(
        (l) =>
          (l.checkpointCode || '').toUpperCase() === cp.code.toUpperCase() &&
          (l.passCode || '').toUpperCase() === verdict.passCode.toUpperCase() &&
          ((l.verdict || '').toUpperCase().startsWith('ALLOW') ||
            (l.verdict || '').toUpperCase().startsWith('CLEAR'))
      );
      if (alreadyInScans) continue;
      loggedExtraCodes.add(cp.code.toUpperCase());
      await upsertDoc(
        'finance',
        `fin_sc_${tsBase}_bp_${idx + 1}`,
        {
          kind: 'scan',
          docId: generateDocId('SC', cp.code),
          checkpointCode: clampScanField(cp.code, 40),
          lane: clampScanField(`Bypass Claim (via ${activePostCode})`, 60),
          workerUsername: clampScanField(workerUsername, 40),
          workerMark: clampScanField(workerMark, 80),
          travelerUsername: clampScanField(verdict.travelerUsername, 40),
          passCode: clampScanField(verdict.passCode, 40),
          fromArea: clampScanField(cp.fromAreaCode, 40),
          toArea: clampScanField(cp.toAreaCode, 40),
          verdict: clampScanField(
            `ALLOW — Bypass Claim (${cp.code}) via ${activePostCode} · Pass Used`,
            160
          ),
        },
        true
      );
      extraLoggedCount += 1;
    }

    if (
      mode === 'highway' &&
      autoLogOpenCorridor &&
      action !== 'refusal' &&
      verdict.status.startsWith('CLEAR') &&
      downstreamOpenGates.length > 0
    ) {
      const coveredSet = new Set(verdict.matchedPass?.coveredCheckpointCodes || []);
      const routeStopsSet = new Set(verdict.matchedPass?.routeStops || []);
      const matchingOpenCps = downstreamOpenGates.filter(
        (cp) =>
          !loggedExtraCodes.has(cp.code.toUpperCase()) &&
          (coveredSet.has(cp.code) ||
            (routeStopsSet.size > 0 &&
              (routeStopsSet.has(cp.fromAreaCode) || routeStopsSet.has(cp.toAreaCode))) ||
            cp.assumedTicketFrom?.toUpperCase() === activePostCode.toUpperCase())
      );
      for (let idx = 0; idx < matchingOpenCps.length; idx++) {
        const cp = matchingOpenCps[idx];
        const cpStatus = getCheckpointGateStatus(cp);
        await upsertDoc(
          'finance',
          `fin_sc_${tsBase}_${idx + 1}`,
          {
            kind: 'scan',
            docId: generateDocId('SC', cp.code),
            checkpointCode: clampScanField(cp.code, 40),
            lane: clampScanField(
              cpStatus === 'FreeOpen' ? 'Free Open Link (Auto)' : 'Open Gate Corridor (Auto)',
              60
            ),
            workerUsername: clampScanField(workerUsername, 40),
            workerMark: clampScanField(workerMark, 80),
            travelerUsername: clampScanField(verdict.travelerUsername, 40),
            passCode: clampScanField(verdict.passCode, 40),
            fromArea: clampScanField(cp.fromAreaCode, 40),
            toArea: clampScanField(cp.toAreaCode, 40),
            verdict: clampScanField(
              cpStatus === 'FreeOpen'
                ? `ALLOW — Free Open Connector (${cp.code}) via ${activePostCode}`
                : `ALLOW — Open Gate Corridor (${cp.code}) via ${activePostCode}`,
              160
            ),
          },
          true
        );
        extraLoggedCount += 1;
      }
    }

    const bypassClaimNote =
      newlyClaimedBypassCps.length > 0
        ? ` · Bypass Claim logged: ${newlyClaimedBypassCps.map((c) => c.code).join(', ')}`
        : '';
    const extraNote =
      extraLoggedCount > 0 && !bypassClaimNote
        ? ` (+${extraLoggedCount} downstream open gate${extraLoggedCount === 1 ? '' : 's'} logged)`
        : bypassClaimNote;

    notify(
      action === 'postpaid'
        ? `Postpaid passage logged at ${activePostCode} (+${verdict.postpaidFeeIon} ION billed)${extraNote}`
        : action === 'membership'
        ? `Membership ticket redeemed & logged at ${activePostCode}${extraNote}`
        : action === 'home_citizen'
        ? `Home resident free entry logged at ${activePostCode}${extraNote}`
        : action === 'free_open'
        ? `Free Open Connector entry logged at ${activePostCode}${extraNote}`
        : action === 'open_gate'
        ? `Open-Gate highway entry logged at ${activePostCode}${extraNote}`
        : `Verification logged at ${activePostCode}${extraNote}`,
      action === 'refusal' ? 'info' : 'success'
    );
    setScanInput('');
    setSubmittedQuery('');
  };

  const titleByMode: Record<CheckerMode, string> = {
    highway: 'Highway Ticket Checker Terminal',
    station: 'Station Ticket Checker Terminal',
    city_entry: 'City Entry Checker Terminal',
  };

  const subtitleByMode: Record<CheckerMode, string> = {
    highway:
      'Scoped highway gate control: verify payment, checkpoint coverage, and active shift lane. Shows only ticket stops immediately before and after this checkpoint.',
    station:
      'Verify Train / Personal Cart passes (TR-, IC-), recurring rail memberships, postpaid accounts, and city bans before boarding at your assigned station.',
    city_entry:
      'Verify city entry clearance, registered home residency, active city bans, and valid Inter-City / postpaid authorization at your assigned city border.',
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">{titleByMode[mode]}</h2>
          <p className="text-sm text-slate-600 mt-0.5">{subtitleByMode[mode]}</p>
        </div>

        {/* Linked Worker Job Identity */}
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 text-xs space-y-0.5">
          <p className="font-mono font-semibold text-blue-700">
            {operatorSession?.officialMark} · {operatorSession?.username}
          </p>
          <p className="text-slate-600">
            Role: <strong className="text-slate-900">{operatorSession?.roleName}</strong>
            {operatorSession?.linkedCitizenDocId && (
              <span className="font-mono"> · Linked CZ: {operatorSession.linkedCitizenDocId}</span>
            )}
          </p>
        </div>
      </div>

      {/* Mode Switcher (Visible only for unrestricted Gov admins / multi-role users) */}
      {!lockedMode && (
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200 w-fit">
          {(
            [
              ['highway', 'Highway Checker', Footprints],
              ['station', 'Station Checker', TrainFront],
              ['city_entry', 'City Entry Checker', Building2],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setMode(key);
                setSubmittedQuery('');
                setScanInput('');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                mode === key
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      )}

      {/* POST ASSIGNMENT PANEL */}
      {mode === 'highway' && (
        !activeCheckpoint ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
            No highway checkpoints are assigned to your role ({operatorSession?.roleName}). Ask an Official Gov Director to link a checkpoint to your job.
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1.5">
                  {isCheckpointLocked && <Lock className="w-3.5 h-3.5 text-blue-700" />}
                  <span>
                    {isCheckpointLocked ? 'Locked Highway Checkpoint' : 'Assigned Highway Checkpoint'}
                  </span>
                </label>
                {isCheckpointLocked ? (
                  <div className="w-full px-3.5 py-2.5 text-sm font-mono font-semibold text-slate-900 bg-slate-50 border border-slate-300 rounded-lg flex items-center justify-between">
                    <span>
                      {activeCheckpoint.code} ({activeCheckpoint.fromAreaCode} →{' '}
                      {activeCheckpoint.toAreaCode})
                    </span>
                    <span className="text-[11px] font-sans font-medium text-blue-700">
                      Post Locked
                    </span>
                  </div>
                ) : (
                  <select
                    value={selectedCheckpointCode}
                    disabled={shiftStarted}
                    onChange={(e) => {
                      setSelectedCheckpointCode(e.target.value);
                      setSubmittedQuery('');
                    }}
                    className="w-full px-3 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg disabled:bg-slate-100"
                  >
                    {permittedCheckpoints.map((cp) => (
                      <option key={cp.code} value={cp.code}>
                        {cp.code} ({cp.fromAreaCode} → {cp.toAreaCode} · {formatCheckpointGateLabel(getCheckpointGateStatus(cp))})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1.5">
                  <Layers className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Working Lane for This Shift</span>
                </label>
                <div className="flex items-center gap-2">
                  <select
                    value={selectedLaneCode}
                    disabled={shiftStarted}
                    onChange={(e) => {
                      setSelectedLaneCode(e.target.value);
                      setSubmittedQuery('');
                    }}
                    className="flex-1 min-w-0 px-3 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg disabled:bg-slate-100"
                  >
                    {permittedLanes.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.name} ({l.code}) —{' '}
                        {l.citizenHomeFree
                          ? '0 ION Home Arrival'
                          : l.surchargeIon > 0
                          ? `+${l.surchargeIon} ION`
                          : 'Base Toll'}
                      </option>
                    ))}
                  </select>
                  {!shiftStarted ? (
                    <button
                      type="button"
                      onClick={() => {
                        setShiftStarted(true);
                        setSubmittedQuery('');
                        notify(
                          `Shift started at ${activeCheckpoint.code} on ${activeLane.name}`,
                          'success'
                        );
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Start Shift</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setShiftStarted(false);
                        setSubmittedQuery('');
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 cursor-pointer whitespace-nowrap"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>Change Lane</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {(activeGateStatus === 'OffOpen' || activeGateStatus === 'FreeOpen' || (activeCheckpoint.bypassFromOrigins?.length ?? 0) > 0) && (
              <div
                className={`rounded-lg px-4 py-3 text-xs border space-y-1 ${
                  activeGateStatus === 'FreeOpen'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : activeGateStatus === 'OffOpen'
                    ? 'bg-amber-50 border-amber-200 text-amber-950'
                    : 'bg-blue-50 border-blue-200 text-blue-950'
                }`}
              >
                <p className="font-semibold">
                  Gate Status: {formatCheckpointGateLabel(activeGateStatus)}
                  {activeCheckpoint.assumedTicketFrom
                    ? ` · Upstream Ticket Gate: ${activeCheckpoint.assumedTicketFrom}`
                    : ''}
                </p>
                {activeGateStatus === 'OffOpen' && (
                  <p>
                    Physical gates are left open here because being on {activeCheckpoint.highway.code} implies prior ticket clearance. You can log open-gate passages directly below or use Citizen Open-Gate Check-In.
                  </p>
                )}
                {activeGateStatus === 'FreeOpen' && (
                  <p>
                    Free Open Connector ({activeCheckpoint.fromAreaCode} ↔ {activeCheckpoint.toAreaCode}) charges 0 ION. Logging records arrival &amp; enforces city entry bans.
                  </p>
                )}
                {(activeCheckpoint.bypassFromOrigins?.length ?? 0) > 0 && (
                  <p>
                    Through-traffic from{' '}
                    <strong className="font-mono">{activeCheckpoint.bypassFromOrigins?.join(', ')}</strong>{' '}
                    bypasses this gate and does not enter through here.
                  </p>
                )}
              </div>
            )}

            {!shiftStarted && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-xs text-amber-900">
                Select the exact lane you are staffing at checkpoint{' '}
                <strong className="font-mono">{activeCheckpoint.code}</strong> and click{' '}
                <strong>Start Shift</strong> to open the ticket checker.
              </div>
            )}
          </div>
        )
      )}

      {mode === 'station' && (
        !activeStation ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
            No rail station is assigned to your role ({operatorSession?.roleName}). Ask an Official Gov Director to link a station code to your job.
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex-1 min-w-0 sm:min-w-[240px]">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1.5">
                {isStationLocked && <Lock className="w-3.5 h-3.5 text-blue-700" />}
                <span>{isStationLocked ? 'Locked Assigned Rail Station' : 'Assigned Rail Station'}</span>
              </label>
              {isStationLocked ? (
                <div className="px-3.5 py-2.5 text-sm font-mono font-semibold text-slate-900 bg-slate-50 border border-slate-300 rounded-lg flex items-center justify-between">
                  <span>
                    {activeStation.code} — {activeStation.name} ({activeStation.areaCode})
                  </span>
                  <span className="text-[11px] font-sans font-medium text-blue-700">Post Locked</span>
                </div>
              ) : (
                <select
                  value={selectedStationCode}
                  onChange={(e) => {
                    setSelectedStationCode(e.target.value);
                    setSubmittedQuery('');
                  }}
                  className="w-full px-3 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                >
                  {permittedStations.map((st) => (
                    <option key={st.code} value={st.code}>
                      {st.code} — {st.name} ({st.areaCode})
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="text-xs text-slate-600 font-mono">
              <p className="text-slate-400 font-sans">Tiers Served</p>
              <p className="font-semibold text-slate-900 mt-0.5">
                {activeStation.tiersServed.join(' · ')}
              </p>
            </div>
          </div>
        )
      )}

      {mode === 'city_entry' && (
        !activeCity ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-600">
            No city area is assigned to your role ({operatorSession?.roleName}). Ask an Official Gov Director to link a city area code to your job.
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex-1 min-w-0 sm:min-w-[240px]">
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1.5">
                {isCityLocked && <Lock className="w-3.5 h-3.5 text-blue-700" />}
                <span>{isCityLocked ? 'Locked City Entry Border' : 'Assigned City Entry Border'}</span>
              </label>
              {isCityLocked ? (
                <div className="px-3.5 py-2.5 text-sm font-mono font-semibold text-slate-900 bg-slate-50 border border-slate-300 rounded-lg flex items-center justify-between">
                  <span>
                    {activeCity.fullCode} — {activeCity.name}
                  </span>
                  <span className="text-[11px] font-sans font-medium text-blue-700">Post Locked</span>
                </div>
              ) : (
                <select
                  value={selectedCityCode}
                  onChange={(e) => {
                    setSelectedCityCode(e.target.value);
                    setSubmittedQuery('');
                  }}
                  className="w-full px-3 py-2.5 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                >
                  {permittedCities.map((a) => (
                    <option key={a.fullCode} value={a.fullCode}>
                      {a.fullCode} — {a.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="text-xs text-slate-600">
              <p className="text-slate-400">Entry Verification Rules</p>
              <p className="font-medium text-slate-800 mt-0.5">
                City Ban Check · Home Resident Free · Active Pass / Postpaid
              </p>
            </div>
          </div>
        )
      )}

      {/* PLAIN-TEXT VERIFICATION BOX (NO OPTIONS / NO DROPDOWN) */}
      {isTerminalReady && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 text-xs">
            <span className="font-semibold text-slate-900">
              Active Post:{' '}
              <span className="font-mono text-blue-700">{activePostCode}</span>
              {mode === 'highway' && activeCheckpoint && (
                <span>
                  {' '}({activeCheckpoint.fromAreaCode} → {activeCheckpoint.toAreaCode})
                </span>
              )}
              {mode === 'station' && activeStation && <span> — {activeStation.name}</span>}
              {mode === 'city_entry' && activeCity && <span> — {activeCity.name} Border</span>}
            </span>
            {mode === 'highway' && (
              <span className="font-mono font-semibold text-emerald-700">
                Shift Lane: {activeLane.name} ({activeLane.code})
              </span>
            )}
          </div>

          <form onSubmit={handleRunCheck} className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <ScanLine className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                <input
                  type="text"
                  value={scanInput}
                  onChange={(e) => setScanInput(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={
                    mode === 'city_entry'
                      ? 'Enter Traveler Username, CZ ID, or Ticket Number (no list options)'
                      : 'Enter exact Ticket Number or Traveler Username (no list options)'
                  }
                  className="w-full pl-10 pr-4 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>
              <button
                type="submit"
                className="px-5 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                Verify Clearance
              </button>
            </div>

            {mode === 'highway' && (
              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                {activeGateStatus === 'OffOpen' && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={assumeUpstreamTicket}
                      onChange={(e) => setAssumeUpstreamTicket(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>
                      Highway Ticket Assumed on Open Gate (unless banned)
                    </span>
                  </label>
                )}
                {downstreamOpenGates.length > 0 && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoLogOpenCorridor}
                      onChange={(e) => setAutoLogOpenCorridor(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>
                      Also auto-log downstream Off/Free open gates on route ({downstreamOpenGates.map((g) => g.code).join(', ')})
                    </span>
                  </label>
                )}
              </div>
            )}
          </form>

          {/* Strict Privacy-Scoped Ticket Data Card */}
          {verdict && (
            <div
              className={`border rounded-xl p-6 ${
                verdict.status.startsWith('CLEAR')
                  ? 'bg-emerald-50/60 border-emerald-200'
                  : 'bg-red-50/70 border-red-200'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  {verdict.status.startsWith('CLEAR') ? (
                    <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
                  ) : verdict.status === 'DECLINED_BAN' ? (
                    <Ban className="w-6 h-6 text-red-700 shrink-0 mt-0.5" />
                  ) : (
                    <ShieldAlert className="w-6 h-6 text-red-700 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <h3
                      className={`text-lg font-bold ${
                        verdict.status.startsWith('CLEAR') ? 'text-emerald-900' : 'text-red-900'
                      }`}
                    >
                      {verdict.headline}
                    </h3>
                    <p className="text-xs text-slate-700 mt-1">{verdict.detail}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {verdict.status === 'CLEAR_PREPAID' && (
                    <button
                      type="button"
                      onClick={() => void logScanAndAct('prepaid')}
                      className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
                    >
                      Allow &amp; Log
                    </button>
                  )}
                  {verdict.status === 'CLEAR_HOME_CITIZEN' && (
                    <button
                      type="button"
                      onClick={() => void logScanAndAct('home_citizen')}
                      className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
                    >
                      Allow Home Resident &amp; Log
                    </button>
                  )}
                  {verdict.status === 'CLEAR_FREE_OPEN' && (
                    <button
                      type="button"
                      onClick={() => void logScanAndAct('free_open')}
                      className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
                    >
                      Allow Free Open &amp; Log
                    </button>
                  )}
                  {verdict.status === 'CLEAR_OPEN_GATE' && (
                    <button
                      type="button"
                      onClick={() => void logScanAndAct('open_gate')}
                      className="px-4 py-2 text-xs font-medium text-white bg-amber-700 rounded-lg hover:bg-amber-800 cursor-pointer whitespace-nowrap"
                    >
                      Log Open-Gate Passage
                    </button>
                  )}
                  {verdict.status === 'CLEAR_MEMBERSHIP' && (
                    <button
                      type="button"
                      onClick={() => void logScanAndAct('membership')}
                      className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
                    >
                      Redeem 1 Ticket &amp; Allow
                    </button>
                  )}
                  {verdict.status === 'CLEAR_POSTPAID' && (
                    <button
                      type="button"
                      onClick={() => void logScanAndAct('postpaid')}
                      className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
                    >
                      Log Postpaid (+{verdict.postpaidFeeIon} ION) &amp; Allow
                    </button>
                  )}
                  {!verdict.status.startsWith('CLEAR') && (
                    <button
                      type="button"
                      onClick={() => void logScanAndAct('refusal')}
                      className="px-4 py-2 text-xs font-medium text-white bg-red-700 rounded-lg hover:bg-red-800 cursor-pointer whitespace-nowrap"
                    >
                      Log Refusal
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-5 pt-4 border-t border-slate-200/80 grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
                <div>
                  <p className="text-slate-500">Traveler Username</p>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5">
                    {verdict.travelerUsername}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Ticket / Doc Number</p>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5">
                    {verdict.passCode}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Payment / Clearance</p>
                  <p className="font-semibold text-slate-900 mt-0.5">
                    {verdict.paymentStatus}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">
                    {mode === 'highway' ? 'Ticket Lane / Shift Lane' : 'Post / Category'}
                  </p>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5">
                    {mode === 'highway'
                      ? `${verdict.ticketLaneName} / ${verdict.activeLaneName}`
                      : verdict.ticketLaneName}
                  </p>
                </div>

                <div>
                  <p className="text-slate-500">First Stop → Last Stop</p>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5 inline-flex items-center gap-1">
                    <span>{verdict.firstStop}</span>
                    <ArrowRight className="w-3 h-3" />
                    <span>{verdict.lastStop}</span>
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">
                    {mode === 'highway' ? 'Checkpoint Before This' : 'Previous Scope'}
                  </p>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5">
                    {verdict.previousCheckpointCode}
                  </p>
                  <p className="font-mono text-[11px] text-slate-500">
                    Prev: {verdict.previousStop}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Current Post</p>
                  <p className="font-mono font-semibold text-blue-800 mt-0.5">
                    {activePostCode} ({verdict.fromArea} → {verdict.toArea})
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">
                    {mode === 'highway' ? 'Checkpoint After This' : 'Next Scope'}
                  </p>
                  <p className="font-mono font-semibold text-slate-900 mt-0.5">
                    {verdict.nextCheckpointCode}
                  </p>
                  <p className="font-mono text-[11px] text-slate-500">
                    Next: {verdict.nextStop}
                  </p>
                </div>
              </div>

              {verdict.usageSummary && (
                <div
                  className={`mt-4 border rounded-lg px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
                    verdict.usageSummary.isUsed
                      ? 'bg-amber-50 border-amber-200 text-amber-950'
                      : 'bg-white/80 border-emerald-200 text-emerald-950'
                  }`}
                >
                  <div className="space-y-0.5">
                    <p className="font-semibold">
                      Pass Usage Status:{' '}
                      <span className="font-mono">
                        {verdict.usageSummary.isUsed ? 'USED / CLAIMED' : 'UNUSED (FRESH)'}
                      </span>{' '}
                      — {verdict.usageSummary.usageLabel}
                    </p>
                    {verdict.usageSummary.claimEvents.length > 0 && (
                      <p className="font-mono text-[11px] opacity-85">
                        Claimed gates:{' '}
                        {verdict.usageSummary.claimEvents
                          .map((ev) =>
                            ev.kind === 'Bypass'
                              ? `${ev.checkpointCode} (Bypass Claim)`
                              : `${ev.checkpointCode} (${ev.kind})`
                          )
                          .join(', ')}
                      </p>
                    )}
                  </div>
                  {verdict.usageSummary.lastUsedAt && (
                    <span className="font-mono text-[11px] text-slate-600">
                      Last claim: {verdict.usageSummary.lastUsedAt}
                    </span>
                  )}
                </div>
              )}

              <p className="mt-4 text-[11px] text-slate-500 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-slate-400" />
                <span>
                  Scoped Field Visibility: Only traveler username, ticket number, clearance status, and immediate stops for {activePostCode} are shown.
                </span>
              </p>
            </div>
          )}
        </div>
      )}

      {/* Scoped Scan Log */}
      {activePostCode && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Recent Checks at {activePostCode}
          </h3>
          <FindBar
            value={logFind}
            onChange={setLogFind}
            placeholder="Find logs at this post by Scan ID, traveler, ticket #, lane, or verdict..."
            matchCount={filteredPostLogs.length}
            totalCount={postLogs.length}
            compact
          />
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-y border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 px-3">Scan ID</th>
                  <th className="py-2 px-3">Traveler</th>
                  <th className="py-2 px-3">Ticket / Doc #</th>
                  <th className="py-2 px-3">Lane / Gate</th>
                  <th className="py-2 px-3">From → To</th>
                  <th className="py-2 px-3">Verdict</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono">
                {filteredPostLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-5 px-3 text-center font-sans text-slate-400">
                      {postLogs.length === 0
                        ? `No checks logged at ${activePostCode} yet.`
                        : 'No scan logs match your search.'}
                    </td>
                  </tr>
                ) : (
                  filteredPostLogs.map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 px-3 text-slate-500">{log.docId}</td>
                      <td className="py-2 px-3 font-semibold text-slate-900">{log.travelerUsername}</td>
                      <td className="py-2 px-3 text-slate-700">{log.passCode}</td>
                      <td className="py-2 px-3 text-slate-600">{log.lane || '—'}</td>
                      <td className="py-2 px-3 text-slate-700">
                        {log.fromArea} → {log.toArea}
                      </td>
                      <td
                        className={`py-2 px-3 font-sans font-medium ${
                          (log.verdict || '').startsWith('ALLOW') ||
                          (log.verdict || '').startsWith('CLEAR')
                            ? 'text-emerald-700'
                            : 'text-red-700'
                        }`}
                      >
                        {log.verdict}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
