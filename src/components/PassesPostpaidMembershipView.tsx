import React, { useMemo, useState } from 'react';
import {
  Archive,
  CalendarClock,
  CreditCard,
  DoorOpen,
  ShieldAlert,
  ShieldCheck,
  Ticket,
  Wallet,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  buildClaimTripsForScan,
  calculateMembershipQuote,
  clampScanField,
  DEFAULT_HIGHWAY_LANES,
  findHighwayRoute,
  findTrainRoute,
  formatCheckpointGateLabel,
  getCheckpointGateStatus,
  getHighwayLanes,
  getPassUsageSummary,
  isPassFullyUsed,
  isPassReadyForUse,
  verifyAtCheckpoint,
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
import { DualCurrencyDisplay, ProvenanceStamp } from './ProvenanceFooter';
import { DEFAULT_DISCOUNT_CONFIG } from '../lib/seedData';
import { TransitPass } from '../types/civic';
import { CitizenCodeInput } from './CitizenCodeInput';
import { FindBar } from './FindBar';
import { FlexiblePaymentSelector, PriorityTierPicker } from './FlexiblePaymentSelector';

export function PassesPostpaidMembershipView({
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
    passes,
    scanLogs,
    bankAccounts,
    bankCards,
    quickPayCodes,
    paymentRequests,
    shops,
    operatorSession,
    upsertDoc,
    removeDoc,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;
  const effectiveReadOnly = readOnly || !operatorSession;
  const discountConfig = registry?.discountConfig || DEFAULT_DISCOUNT_CONFIG;
  const areas = territories.filter((t) => t.kind === 'city' || t.kind === 'special');

  const [tab, setTab] = useState<'prepaid' | 'used' | 'postpaid' | 'membership' | 'open_gate'>('prepaid');
  const [prepaidSubFilter, setPrepaidSubFilter] = useState<'all' | 'in_use' | 'hold' | 'pending'>('all');
  const [busy, setBusy] = useState(false);

  // Open-Gate Check-In State (for Off / Gates Open & Free Open Connectors)
  const [ogCitizenDocId, setOgCitizenDocId] = useState(scopedCitizenDocId || '');
  const [ogCheckpointCode, setOgCheckpointCode] = useState('');
  const [ogPassInput, setOgPassInput] = useState('');
  const [ogAssumeUpstream, setOgAssumeUpstream] = useState(true);

  // Membership Builder State
  const [mbCitizenDocId, setMbCitizenDocId] = useState(scopedCitizenDocId || '');
  const [mbAgentAuthorized, setMbAgentAuthorized] = useState(true);
  const [mbMode, setMbMode] = useState<'highway' | 'train'>('highway');
  const [mbLaneCode, setMbLaneCode] = useState('STD');
  const [mbOrigin, setMbOrigin] = useState('MC-03');
  const [mbDest, setMbDest] = useState('MC-01');
  const [mbTicketsPerCycle, setMbTicketsPerCycle] = useState(2);
  const [mbCadence, setMbCadence] = useState<'Daily' | 'Weekly' | 'Bi-Weekly' | 'Monthly'>('Weekly');
  const [mbDay, setMbDay] = useState('Sunday');
  const [mbDurationMonths, setMbDurationMonths] = useState(2);
  const [mbCurrency, setMbCurrency] = useState<'EMR' | 'MAT'>('EMR');
  const [mbChargeBypassedOverride, setMbChargeBypassedOverride] = useState<boolean | undefined>(
    undefined
  );
  const [mbEmergencyHold, setMbEmergencyHold] = useState(false);
  const [mbSelection, setMbSelection] = useState<FlexibleChargeSelection>({
    mode: operatorSession?.type === 'agent' ? 'cash' : 'own_bank',
  });
  const [mbPriorityTier, setMbPriorityTier] = useState<PriorityTierChoice>('Standard');
  const [mbCustomPriorityIon, setMbCustomPriorityIon] = useState('100');

  // Postpaid Enroll State
  const [ppCitizenDocId, setPpCitizenDocId] = useState(scopedCitizenDocId || '');
  const [ppAgentAuthorized, setPpAgentAuthorized] = useState(true);
  const [ppCreditLimit, setPpCreditLimit] = useState(2000);
  const [ppSelection, setPpSelection] = useState<FlexibleChargeSelection>({
    mode: operatorSession?.type === 'agent' ? 'cash' : 'own_bank',
  });
  const [ppPriorityTier, setPpPriorityTier] = useState<PriorityTierChoice>('Standard');
  const [ppCustomPriorityIon, setPpCustomPriorityIon] = useState('100');
  const [ppSettleSelection, setPpSettleSelection] = useState<FlexibleChargeSelection>({
    mode: operatorSession?.type === 'agent' ? 'cash' : 'own_bank',
  });
  const [ppSettleExpandedId, setPpSettleExpandedId] = useState<string | null>(null);

  const [passFind, setPassFind] = useState('');

  const visiblePasses = scopedCitizenDocId
    ? passes.filter((p) => p.citizenDocId === scopedCitizenDocId)
    : passes;

  const prepaidList = visiblePasses.filter((p) => p.kind === 'prepaid');
  const activePrepaidList = useMemo(
    () => prepaidList.filter((p) => !isPassFullyUsed(p, scanLogs, highways)),
    [prepaidList, scanLogs, highways]
  );
  const postpaidList = visiblePasses.filter((p) => p.kind === 'postpaid');
  const membershipList = visiblePasses.filter((p) => p.kind === 'membership');
  const activeMembershipList = useMemo(
    () => membershipList.filter((p) => !isPassFullyUsed(p, scanLogs, highways)),
    [membershipList, scanLogs, highways]
  );
  const usedTicketsList = useMemo(
    () =>
      visiblePasses.filter(
        (p) =>
          (p.kind === 'prepaid' || p.kind === 'membership') &&
          isPassFullyUsed(p, scanLogs, highways)
      ),
    [visiblePasses, scanLogs, highways]
  );

  const matchesPassQuery = (p: TransitPass, rawQuery: string) => {
    const q = rawQuery.trim().toLowerCase();
    if (!q) return true;
    const usage = getPassUsageSummary(p, scanLogs);
    const fullyUsed = isPassFullyUsed(p, scanLogs, highways);
    const readyForUse = isPassReadyForUse(p);
    return [
      p.docId,
      p.citizenDocId,
      p.citizenUsername,
      p.mode,
      p.tier || '',
      p.laneCode || '',
      p.laneName || '',
      p.originAreaCode || '',
      p.destinationAreaCode || '',
      (p.coveredCheckpointCodes || []).join(' '),
      (p.homeCityExemptCheckpoints || []).join(' '),
      p.status,
      p.cadence || '',
      p.scheduleDay || '',
      p.madeByMark,
      p.approvedByMark,
      fullyUsed ? 'used claimed completed' : 'active unused fresh',
      readyForUse ? 'in use ready' : 'not to be used emergency hold locked',
      usage.bypassClaimedCheckpoints.length > 0 ? 'bypass claim' : '',
      usage.claimedCheckpoints.join(' '),
      ...(p.trips || []).flatMap((t) => [t.checkpointCode, t.fromArea, t.toArea, t.workerUsername, t.workerMark, t.laneName || '']),
    ]
      .join(' ')
      .toLowerCase()
      .includes(q);
  };

  const filteredActivePrepaid = useMemo(() => {
    return activePrepaidList.filter((p) => {
      if (!matchesPassQuery(p, passFind)) return false;
      if (prepaidSubFilter === 'in_use') {
        return p.status === 'Active' && p.approvalStatus === 'Approved' && isPassReadyForUse(p);
      }
      if (prepaidSubFilter === 'hold') {
        return p.status === 'Active' && p.approvalStatus === 'Approved' && !isPassReadyForUse(p);
      }
      if (prepaidSubFilter === 'pending') {
        return p.status !== 'Active' || p.approvalStatus !== 'Approved';
      }
      return true;
    });
  }, [activePrepaidList, passFind, prepaidSubFilter, scanLogs, highways]);

  const filteredUsedTickets = useMemo(
    () => usedTicketsList.filter((p) => matchesPassQuery(p, passFind)),
    [usedTicketsList, passFind, scanLogs, highways]
  );

  const filteredPostpaid = useMemo(
    () => postpaidList.filter((p) => matchesPassQuery(p, passFind)),
    [postpaidList, passFind, scanLogs, highways]
  );
  const filteredActiveMemberships = useMemo(
    () => activeMembershipList.filter((p) => matchesPassQuery(p, passFind)),
    [activeMembershipList, passFind, scanLogs, highways]
  );

  const canTogglePassUse = (pass: TransitPass) =>
    !effectiveReadOnly || Boolean(scopedCitizenDocId && pass.citizenDocId === scopedCitizenDocId);

  const handleToggleReadyForUse = async (pass: TransitPass) => {
    if (busy || !canTogglePassUse(pass)) return;
    if (pass.status !== 'Active' || pass.approvalStatus !== 'Approved') {
      notify('Only Active, Approved passes can toggle In Use vs Emergency Hold.', 'error');
      return;
    }
    if (isPassFullyUsed(pass, scanLogs, highways)) {
      notify('Used tickets cannot be re-activated.', 'error');
      return;
    }
    const nextReady = !isPassReadyForUse(pass);
    setBusy(true);
    try {
      await upsertDoc('passes', pass.id, { readyForUse: nextReady }, false);
      notify(
        nextReady
          ? `${pass.docId} marked IN USE — now accepted at checkpoints & stations.`
          : `${pass.docId} marked NOT TO BE USED (Emergency Hold) — cannot be scanned or auto-used accidentally.`,
        nextReady ? 'success' : 'info'
      );
    } finally {
      setBusy(false);
    }
  };

  const mbCitizen = citizens.find((c) => c.docId === (scopedCitizenDocId || mbCitizenDocId));

  const routeSingleTrip = useMemo(() => {
    if (mbMode === 'highway') {
      const r = findHighwayRoute(
        mbOrigin,
        mbDest,
        highways,
        mbCitizen,
        mbLaneCode,
        territories,
        mbChargeBypassedOverride !== undefined
          ? { chargeBypassedCheckpoints: mbChargeBypassedOverride }
          : undefined
      );
      return {
        ion: r.found ? r.totalIon : 10,
        checkpoints: Array.from(
          new Set([
            ...r.checkpoints.map((c) => c.code),
            ...r.bypassedCheckpointCodes,
          ])
        ),
        bypassedCheckpoints: r.bypassedCheckpointCodes,
        bypassChargeDefault: r.bypassChargeEnabledByDefault,
        bypassChargedTotalIon: r.bypassChargedTotalIon,
        stops: r.visitedAreas,
        exemptCheckpoints: r.homeCityExemptCheckpoints,
        lane: r.selectedLane,
        availableLanes: r.highway ? getHighwayLanes(r.highway) : DEFAULT_HIGHWAY_LANES,
        lines: [] as string[],
      };
    }
    const r = findTrainRoute(
      mbOrigin,
      mbDest,
      stations,
      railLines,
      registry?.tierConfigs || [],
      mbCitizen,
      false,
      territories
    );
    return {
      ion: r.found ? r.totalIon : 15,
      checkpoints: [] as string[],
      bypassedCheckpoints: [] as string[],
      bypassChargeDefault: true,
      bypassChargedTotalIon: 0,
      stops: r.visitedAreas,
      exemptCheckpoints: [] as string[],
      lane: DEFAULT_HIGHWAY_LANES[0],
      availableLanes: DEFAULT_HIGHWAY_LANES,
      lines: r.coveredLineIds,
    };
  }, [mbMode, mbOrigin, mbDest, mbLaneCode, mbCitizen, highways, stations, railLines, registry?.tierConfigs, territories, mbChargeBypassedOverride]);

  const mbQuote = useMemo(
    () =>
      calculateMembershipQuote(
        routeSingleTrip.ion,
        mbTicketsPerCycle,
        mbCadence,
        mbDurationMonths,
        discountConfig
      ),
    [routeSingleTrip.ion, mbTicketsPerCycle, mbCadence, mbDurationMonths, discountConfig]
  );

  const ppCitizen = citizens.find((c) => c.docId === (scopedCitizenDocId || ppCitizenDocId));

  const allHighwayCheckpoints = useMemo(() => {
    const list = highways.flatMap((hw) =>
      hw.checkpoints.map((cp) => ({ hw, cp, gateStatus: getCheckpointGateStatus(cp) }))
    );
    return list.sort((a, b) => {
      const rank = (s: string) => (s === 'OffOpen' ? 0 : s === 'FreeOpen' ? 1 : 2);
      return rank(a.gateStatus) - rank(b.gateStatus);
    });
  }, [highways]);

  const openOrFreeCount = useMemo(
    () =>
      allHighwayCheckpoints.filter(
        (x) => x.gateStatus === 'OffOpen' || x.gateStatus === 'FreeOpen'
      ).length,
    [allHighwayCheckpoints]
  );

  const selectedOgEntry = useMemo(
    () =>
      allHighwayCheckpoints.find((x) => x.cp.code === ogCheckpointCode) ||
      allHighwayCheckpoints.find(
        (x) => x.gateStatus === 'OffOpen' || x.gateStatus === 'FreeOpen'
      ) ||
      allHighwayCheckpoints[0],
    [allHighwayCheckpoints, ogCheckpointCode]
  );

  const ogCitizen = citizens.find((c) => c.docId === (scopedCitizenDocId || ogCitizenDocId));

  const ogPreviewVerdict = useMemo(() => {
    if (!selectedOgEntry || !ogCitizen) return null;
    const lane =
      getHighwayLanes(selectedOgEntry.hw).find((l) => l.code === 'STD') ||
      DEFAULT_HIGHWAY_LANES[0];
    const query = ogPassInput.trim() || ogCitizen.docId;
    return verifyAtCheckpoint(
      query,
      selectedOgEntry.cp,
      lane,
      selectedOgEntry.hw,
      citizens,
      passes,
      territories,
      { assumeUpstreamHighwayTicket: ogAssumeUpstream, scanLogs }
    );
  }, [selectedOgEntry, ogCitizen, ogPassInput, citizens, passes, territories, ogAssumeUpstream, scanLogs]);

  const handleLogOpenGateEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !selectedOgEntry || !ogCitizen || !ogPreviewVerdict) {
      notify('Select a citizen and an open/free checkpoint first.', 'error');
      return;
    }
    const { cp, hw, gateStatus } = selectedOgEntry;
    if (ogPreviewVerdict.status === 'DECLINED_BAN') {
      setBusy(true);
      try {
        await upsertDoc(
          'finance',
          `fin_sc_${Date.now()}`,
          {
            kind: 'scan',
            docId: generateDocId('SC', cp.code),
            checkpointCode: clampScanField(cp.code, 40),
            lane: clampScanField(
              gateStatus === 'FreeOpen'
                ? 'Free Open Self-Check'
                : 'Open Gate Self-Check',
              60
            ),
            workerUsername: clampScanField(
              operatorSession?.username || 'SELF-GATE',
              40
            ),
            workerMark: clampScanField(
              operatorSession?.officialMark || `SELF-${ogCitizen.docId}`,
              80
            ),
            travelerUsername: clampScanField(ogCitizen.username, 40),
            passCode: clampScanField(ogPreviewVerdict.passCode, 40),
            fromArea: clampScanField(cp.fromAreaCode, 40),
            toArea: clampScanField(cp.toAreaCode, 40),
            verdict: clampScanField(ogPreviewVerdict.headline, 160),
          },
          true
        );
        notify(`Entry declined at ${cp.code}: citizen is restricted from ${cp.toAreaCode}.`, 'error');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!ogPreviewVerdict.status.startsWith('CLEAR')) {
      notify(
        gateStatus === 'Active'
          ? 'This checkpoint is Active (manned) and requires a valid pass or worker verification at the gate.'
          : 'Enable "Assume Upstream Highway Ticket" or enter a valid pass/postpaid account to log.',
        'error'
      );
      return;
    }

    setBusy(true);
    try {
      const now = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const loggerUser = operatorSession?.username || 'SELF-GATE';
      const loggerMark = operatorSession?.officialMark || `SELF-${ogCitizen.docId}`;
      const tsBase = Date.now();
      let newlyClaimedBypassCps: { code: string; fromAreaCode: string; toAreaCode: string }[] = [];

      if (ogPreviewVerdict.matchedPass) {
        const isPostpaid = ogPreviewVerdict.status === 'CLEAR_POSTPAID';
        const isMembership = ogPreviewVerdict.status === 'CLEAR_MEMBERSHIP';
        const { nextTrips, newlyClaimedBypassCps: bypassCps, shouldMarkPassUsed } = buildClaimTripsForScan({
          pass: ogPreviewVerdict.matchedPass,
          scannedCheckpointCode: cp.code,
          scannedFromArea: cp.fromAreaCode,
          scannedToArea: cp.toAreaCode,
          scanMode: 'highway',
          laneCode: gateStatus === 'FreeOpen' ? 'FREE' : 'OPEN',
          laneName:
            gateStatus === 'FreeOpen'
              ? 'Free Open Connector'
              : gateStatus === 'OffOpen'
              ? 'Open Gate Check-In'
              : 'Gate Check-In',
          claimKind: gateStatus === 'OffOpen' ? 'OpenGate' : 'Direct',
          feeIon: isPostpaid ? ogPreviewVerdict.postpaidFeeIon : 0,
          settled: !isPostpaid,
          workerUsername: loggerUser,
          workerMark: loggerMark,
          highways,
          timestamp: now,
        });
        newlyClaimedBypassCps = bypassCps;

        await upsertDoc(
          'passes',
          ogPreviewVerdict.matchedPass.id,
          isMembership
            ? {
                ticketsUsed: (ogPreviewVerdict.matchedPass.ticketsUsed ?? 0) + 1,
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

      await upsertDoc(
        'finance',
        `fin_sc_${tsBase}`,
        {
          kind: 'scan',
          docId: generateDocId('SC', cp.code),
          checkpointCode: clampScanField(cp.code, 40),
          lane: clampScanField(
            gateStatus === 'FreeOpen'
              ? `Free Open Link (${hw.code})`
              : gateStatus === 'OffOpen'
              ? `Off / Open Gate (${hw.code})`
              : `Remote Gate Check-In (${hw.code})`,
            60
          ),
          workerUsername: clampScanField(loggerUser, 40),
          workerMark: clampScanField(loggerMark, 80),
          travelerUsername: clampScanField(ogCitizen.username, 40),
          passCode: clampScanField(ogPreviewVerdict.passCode, 40),
          fromArea: clampScanField(cp.fromAreaCode, 40),
          toArea: clampScanField(cp.toAreaCode, 40),
          verdict: clampScanField(ogPreviewVerdict.headline, 160),
        },
        true
      );

      for (let idx = 0; idx < newlyClaimedBypassCps.length; idx++) {
        const bpCp = newlyClaimedBypassCps[idx];
        const alreadyInScans = scanLogs.some(
          (l) =>
            (l.checkpointCode || '').toUpperCase() === bpCp.code.toUpperCase() &&
            (l.passCode || '').toUpperCase() === ogPreviewVerdict.passCode.toUpperCase() &&
            ((l.verdict || '').toUpperCase().startsWith('ALLOW') ||
              (l.verdict || '').toUpperCase().startsWith('CLEAR'))
        );
        if (alreadyInScans) continue;
        await upsertDoc(
          'finance',
          `fin_sc_${tsBase}_bp_${idx + 1}`,
          {
            kind: 'scan',
            docId: generateDocId('SC', bpCp.code),
            checkpointCode: clampScanField(bpCp.code, 40),
            lane: clampScanField(`Bypass Claim (via ${cp.code})`, 60),
            workerUsername: clampScanField(loggerUser, 40),
            workerMark: clampScanField(loggerMark, 80),
            travelerUsername: clampScanField(ogCitizen.username, 40),
            passCode: clampScanField(ogPreviewVerdict.passCode, 40),
            fromArea: clampScanField(bpCp.fromAreaCode, 40),
            toArea: clampScanField(bpCp.toAreaCode, 40),
            verdict: clampScanField(
              `ALLOW — Bypass Claim (${bpCp.code}) via ${cp.code} · Pass Used`,
              160
            ),
          },
          true
        );
      }

      setOgPassInput('');
      notify(
        `Logged ${cp.fromAreaCode} → ${cp.toAreaCode} entry at ${cp.code}${
          newlyClaimedBypassCps.length > 0
            ? ` · Bypass Claim logged: ${newlyClaimedBypassCps.map((c) => c.code).join(', ')}`
            : ''
        }`,
        'success'
      );
    } finally {
      setBusy(false);
    }
  };
  const mbEffectivePriorityIon =
    mbPriorityTier === 'Custom'
      ? Math.max(10, Math.round(Number(mbCustomPriorityIon) || 0))
      : PRIORITY_PRESETS.find((p) => p.tier === mbPriorityTier)?.feeIon ?? 0;
  const ppEffectivePriorityIon =
    ppPriorityTier === 'Custom'
      ? Math.max(10, Math.round(Number(ppCustomPriorityIon) || 0))
      : PRIORITY_PRESETS.find((p) => p.tier === ppPriorityTier)?.feeIon ?? 0;

  const handleCreateMembership = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || effectiveReadOnly) return;
    const cz = citizens.find((c) => c.docId === (scopedCitizenDocId || mbCitizenDocId));
    if (!cz) {
      notify('Enter a valid Citizen CZ ID or exact MC username.', 'error');
      return;
    }
    if (!scopedCitizenDocId && operatorSession?.type === 'agent' && !mbAgentAuthorized) {
      notify('Enter the citizen’s Fixed Agent Access Code to issue a membership under this CZ.', 'error');
      return;
    }
    if (cz.bannedCityCodes.includes(mbDest)) {
      notify(`DECLINED — ${cz.username} is barred from entering ${mbDest}.`, 'error');
      return;
    }

    const docId = generateDocId('MB', mbOrigin);
    const id = `ps_${Date.now()}`;
    const isAgent = operatorSession?.type === 'agent';
    const isInstant = Boolean(operatorSession?.instantApproval && operatorSession.handlesIntercity);
    const priorityFee = !isInstant ? mbEffectivePriorityIon : 0;

    const effectiveSelection: FlexibleChargeSelection =
      mbCurrency === 'MAT' && mbSelection.mode !== 'cash'
        ? { ...mbSelection, mode: 'mat_vault' }
        : mbSelection;

    const totalChargeIon =
      effectiveSelection.mode === 'cash' ? 0 : mbQuote.finalPriceIon + priorityFee;
    const isPosMode =
      effectiveSelection.mode === 'quick_pay' ||
      effectiveSelection.mode === 'charge_card' ||
      effectiveSelection.mode === 'payment_number';
    const shouldProcessPayment = totalChargeIon > 0 && (!isInstant || isPosMode);

    let planResult: ReturnType<typeof validateFlexiblePaymentPlan> | null = null;
    if (shouldProcessPayment) {
      planResult = validateFlexiblePaymentPlan({
        selection: effectiveSelection,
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
        notify(planResult.error || 'Select a valid payment method for this membership.', 'error');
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

    setBusy(true);
    try {
      let debitTxId: string | undefined;
      if (planResult && shouldProcessPayment && planResult.paymentChoice !== 'Cash') {
        const res = await executeFlexibleDebit({
          plan: planResult,
          upsertDoc,
          removeDoc,
          txPrefix: mbQuote.finalPriceIon > 0 ? 'UP' : 'PR',
          txType: mbQuote.finalPriceIon > 0 ? 'PassPurchase' : 'PriorityFee',
          counterparty: `Federal Membership (${docId})`,
          note: `Membership ${mbOrigin}→${mbDest}${priorityFee > 0 ? ` + ${priorityFee} ION Priority` : ''}`,
          merchantId: operatorSession?.shopId,
          merchantName: operatorSession?.officialMark,
        });
        debitTxId = res.txId;
      }

      const madeByMark = operatorSession?.officialMark || `SELF-${cz.docId}`;
      const approvalStatus = isInstant ? 'Approved' : 'Pending_Official_Gov';
      const approvedByMark = isInstant ? operatorSession!.officialMark : 'Pending Official Gov';
      const paidCurrencyLabel =
        effectiveSelection.mode === 'mat_vault' || mbCurrency === 'MAT'
          ? 'MAT'
          : 'EMR';

      await upsertDoc(
        'passes',
        id,
        {
          kind: 'membership',
          docId,
          citizenDocId: cz.docId,
          citizenUsername: cz.username,
          mode: mbMode,
          includesIntercity: mbOrigin !== mbDest,
          tier: 'Recurring Membership',
          laneCode: mbMode === 'highway' ? routeSingleTrip.lane.code : undefined,
          laneName: mbMode === 'highway' ? routeSingleTrip.lane.name : undefined,
          laneSurchargeIon: mbMode === 'highway' ? routeSingleTrip.lane.surchargeIon : undefined,
          originAreaCode: mbOrigin,
          destinationAreaCode: mbDest,
          routeStops: routeSingleTrip.stops,
          coveredCheckpointCodes: routeSingleTrip.checkpoints,
          homeCityExemptCheckpoints: routeSingleTrip.exemptCheckpoints,
          coveredLineIds: routeSingleTrip.lines,
          priceIon: mbQuote.finalPriceIon,
          paidCurrency: paidCurrencyLabel,
          status: isInstant ? 'Active' : 'Pending',
          readyForUse: !mbEmergencyHold,
          ticketsPerCycle: mbTicketsPerCycle,
          cadence: mbCadence,
          scheduleDay: mbCadence === 'Weekly' ? mbDay : undefined,
          durationMonths: mbDurationMonths,
          totalTickets: mbQuote.totalTickets,
          ticketsUsed: 0,
          durationDiscountPct: mbQuote.durationDiscountPct,
          scheduleDiscountPct: mbQuote.scheduleDiscountPct,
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
            docType: 'MB',
            targetCollection: 'passes',
            targetDocKey: id,
            targetDocId: docId,
            summary: `Membership: ${mbTicketsPerCycle} tickets every ${mbCadence === 'Weekly' ? mbDay : mbCadence} for ${mbDurationMonths}mo (${mbOrigin}→${mbDest} ${mbMode === 'highway' ? routeSingleTrip.lane.name : 'train'})`,
            citizenDocId: cz.docId,
            amountIon: mbQuote.finalPriceIon,
            madeByMark,
            isAgentSubmission: Boolean(isAgent),
            shopId: operatorSession?.shopId,
            paymentMethod: usedCash ? 'Cash' : 'Online',
            paymentChoice: planResult?.paymentChoice || (usedCash ? 'Cash' : 'BankAccount'),
            payerCitizenDocId: planResult?.payerCitizen?.docId || cz.docId,
            payerLabel: planResult?.payerLabel || cz.username,
            payerBankAccountId: isOnlineOrder ? planResult?.payerBank?.id : undefined,
            payerCardId: isOnlineOrder ? planResult?.payerCard?.id : undefined,
            payerCardLast4: isOnlineOrder ? planResult?.payerCard?.cardLast4 : undefined,
            paidOnSubmit: Boolean(isOnlineOrder && mbQuote.finalPriceIon > 0 && debitTxId),
            paymentTxId: debitTxId,
            isPriority: priorityFee > 0,
            priorityFeeIon: priorityFee,
            priorityTier: priorityFee > 0 ? mbPriorityTier : undefined,
            priorityPaidByCitizenDocId:
              priorityFee > 0 ? planResult?.payerCitizen?.docId || cz.docId : undefined,
            priorityPaymentMethod:
              priorityFee > 0 ? planResult?.paymentChoice || 'Cash' : undefined,
            priorityTxId: priorityFee > 0 ? debitTxId : undefined,
            requiredRank: 'Official Gov',
            status: 'Pending',
          },
          true
        );
      }

      setMbSelection((prev) => ({
        ...prev,
        enteredPin: '',
        cardPin: '',
        cardExp: '',
        quickPayCode: '',
        cardNumber: '',
        paymentRequestDocId: '',
      }));
      notify(
        `Membership ${docId} created (${mbQuote.totalDiscountPct}% discount applied)${priorityFee > 0 ? ` · Priority +${priorityFee} ION` : ''}`,
        'success'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleEnrollPostpaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || effectiveReadOnly) return;
    const cz = citizens.find((c) => c.docId === (scopedCitizenDocId || ppCitizenDocId));
    if (!cz) {
      notify('Enter a valid Citizen CZ ID or exact MC username.', 'error');
      return;
    }
    if (!scopedCitizenDocId && operatorSession?.type === 'agent' && !ppAgentAuthorized) {
      notify('Enter the citizen’s Fixed Agent Access Code before enrolling Postpaid.', 'error');
      return;
    }
    const existing = passes.find((p) => p.kind === 'postpaid' && p.citizenDocId === cz.docId);
    if (existing) {
      notify(`${cz.username} already holds Postpaid Account ${existing.docId}.`, 'info');
      return;
    }

    const docId = generateDocId('PP', 'FED');
    const id = `ps_${Date.now()}`;
    const isAgent = operatorSession?.type === 'agent';
    const isInstant = Boolean(operatorSession?.instantApproval);
    const priorityFee = !isInstant ? ppEffectivePriorityIon : 0;
    const totalChargeIon =
      ppSelection.mode === 'cash' ? 0 : 50 + priorityFee;
    const isPosMode =
      ppSelection.mode === 'quick_pay' ||
      ppSelection.mode === 'charge_card' ||
      ppSelection.mode === 'payment_number';
    const shouldProcessPayment = totalChargeIon > 0 && (!isInstant || isPosMode);

    let planResult: ReturnType<typeof validateFlexiblePaymentPlan> | null = null;
    if (shouldProcessPayment) {
      planResult = validateFlexiblePaymentPlan({
        selection: ppSelection,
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
        notify(planResult.error || 'Select a valid payment method for the 50 ION enrollment fee.', 'error');
        return;
      }
      const ver = await verifyFlexiblePlanInline(
        planResult,
        ppSelection.enteredPin || ppSelection.cardPin || ''
      );
      if (!ver.ok) {
        notify(ver.error || 'Payment verification failed.', 'error');
        return;
      }
    }

    setBusy(true);
    try {
      let debitTxId: string | undefined;
      if (planResult && shouldProcessPayment && planResult.paymentChoice !== 'Cash') {
        const res = await executeFlexibleDebit({
          plan: planResult,
          upsertDoc,
          removeDoc,
          txPrefix: 'UP',
          txType: 'PassPurchase',
          counterparty: `Federal Postpaid (${docId})`,
          note: `Postpaid enrollment fee (50 ION)${priorityFee > 0 ? ` + ${priorityFee} ION Priority` : ''}`,
          merchantId: operatorSession?.shopId,
          merchantName: operatorSession?.officialMark,
        });
        debitTxId = res.txId;
      }

      const madeByMark = operatorSession?.officialMark || `SELF-${cz.docId}`;
      const approvalStatus = isInstant ? 'Approved' : 'Pending_Gov_Worker';
      const approvedByMark = isInstant ? operatorSession!.officialMark : 'Pending Gov Worker';

      await upsertDoc(
        'passes',
        id,
        {
          kind: 'postpaid',
          docId,
          citizenDocId: cz.docId,
          citizenUsername: cz.username,
          mode: 'all',
          includesIntercity: true,
          tier: 'All Network Tiers',
          originAreaCode: 'ANY',
          destinationAreaCode: 'ANY',
          coveredCheckpointCodes: [],
          coveredLineIds: [],
          priceIon: 0,
          paidCurrency: 'POSTPAID',
          status: isInstant ? 'Active' : 'Pending',
          creditLimitIon: Math.max(100, ppCreditLimit),
          trips: [],
          madeByMark,
          approvedByMark,
          approvalStatus,
        },
        true
      );

      if (!isInstant) {
        const usedCash = ppSelection.mode === 'cash';
        const isOnlineOrder = !usedCash;
        await upsertDoc(
          'approvals',
          `apr_${Date.now()}`,
          {
            docType: 'PP',
            targetCollection: 'passes',
            targetDocKey: id,
            targetDocId: docId,
            summary: `Postpaid Travel-Anywhere Account (${ppCreditLimit} ION limit) for ${cz.username}`,
            citizenDocId: cz.docId,
            amountIon: 50,
            madeByMark,
            isAgentSubmission: Boolean(isAgent),
            shopId: operatorSession?.shopId,
            paymentMethod: usedCash ? 'Cash' : 'Online',
            paymentChoice: planResult?.paymentChoice || (usedCash ? 'Cash' : 'BankAccount'),
            payerCitizenDocId: planResult?.payerCitizen?.docId || cz.docId,
            payerLabel: planResult?.payerLabel || cz.username,
            payerBankAccountId: isOnlineOrder ? planResult?.payerBank?.id : undefined,
            payerCardId: isOnlineOrder ? planResult?.payerCard?.id : undefined,
            payerCardLast4: isOnlineOrder ? planResult?.payerCard?.cardLast4 : undefined,
            paidOnSubmit: Boolean(isOnlineOrder && debitTxId),
            paymentTxId: debitTxId,
            isPriority: priorityFee > 0,
            priorityFeeIon: priorityFee,
            priorityTier: priorityFee > 0 ? ppPriorityTier : undefined,
            priorityPaidByCitizenDocId:
              priorityFee > 0 ? planResult?.payerCitizen?.docId || cz.docId : undefined,
            priorityPaymentMethod:
              priorityFee > 0 ? planResult?.paymentChoice || 'Cash' : undefined,
            priorityTxId: priorityFee > 0 ? debitTxId : undefined,
            requiredRank: 'Gov Worker',
            status: 'Pending',
          },
          true
        );
      }

      setPpSelection((prev) => ({
        ...prev,
        enteredPin: '',
        cardPin: '',
        cardExp: '',
        quickPayCode: '',
        cardNumber: '',
        paymentRequestDocId: '',
      }));
      notify(
        `Postpaid account ${docId} registered for ${cz.username}${priorityFee > 0 ? ` · Priority +${priorityFee} ION` : ''}`,
        'success'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleSettlePostpaid = async (pp: TransitPass, forceMode?: 'MAT') => {
    if (busy) return;
    const unpaidIon = (pp.trips || [])
      .filter((t) => !t.settled)
      .reduce((s, t) => s + t.feeIon, 0);
    if (unpaidIon <= 0) {
      notify('No unpaid postpaid balance to settle.', 'info');
      return;
    }

    const cz = citizens.find((c) => c.docId === pp.citizenDocId) || null;
    if (!cz) return;

    const sel: FlexibleChargeSelection =
      forceMode === 'MAT' ? { ...ppSettleSelection, mode: 'mat_vault' } : ppSettleSelection;

    const plan = validateFlexiblePaymentPlan({
      selection: sel,
      subjectCitizen: cz,
      amountEmr: ionToEmr(unpaidIon, emrPerIon),
      amountIon: unpaidIon,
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
    if (!plan.ok) {
      notify(plan.error || 'Choose a valid funding source to settle postpaid.', 'error');
      return;
    }
    const ver = await verifyFlexiblePlanInline(
      plan,
      sel.enteredPin || sel.cardPin || ''
    );
    if (!ver.ok) {
      notify(ver.error || 'Verification failed.', 'error');
      return;
    }

    setBusy(true);
    try {
      await executeFlexibleDebit({
        plan,
        upsertDoc,
        removeDoc,
        txPrefix: 'UP',
        txType: 'PostpaidSettlement',
        counterparty: `Postpaid Tab ${pp.docId}`,
        note: `Settled Postpaid Tab ${pp.docId} via ${plan.methodLabel}`,
        merchantId: operatorSession?.shopId,
        merchantName: operatorSession?.officialMark,
      });
      const settledTrips = (pp.trips || []).map((t) => ({ ...t, settled: true }));
      await upsertDoc('passes', pp.id, { trips: settledTrips }, false);

      if (operatorSession?.type === 'agent' && operatorSession.shopId) {
        const agentShop = shops.find((s) => s.id === operatorSession.shopId);
        if (agentShop) {
          const commIon = Math.max(
            1,
            Math.round(unpaidIon * (agentShop.commissionRate ?? 0.05))
          );
          if (plan.paymentChoice === 'Cash') {
            await upsertDoc('staff', agentShop.id, {
              cashCollectedIon: (agentShop.cashCollectedIon ?? 0) + unpaidIon,
              commissionEarnedIon: (agentShop.commissionEarnedIon ?? 0) + commIon,
            });
          } else {
            await upsertDoc('staff', agentShop.id, {
              onlineSalesIon: (agentShop.onlineSalesIon ?? 0) + unpaidIon,
              commissionEarnedIon: (agentShop.commissionEarnedIon ?? 0) + commIon,
            });
          }
        }
      }

      setPpSettleSelection((prev) => ({
        ...prev,
        enteredPin: '',
        cardPin: '',
        cardExp: '',
        quickPayCode: '',
        cardNumber: '',
        paymentRequestDocId: '',
      }));
      setPpSettleExpandedId(null);
      notify(`Settled ${unpaidIon} ION postpaid balance for ${pp.docId} (${plan.methodLabel})`, 'success');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Passes (TR / HW / IC), Postpaid (PP) &amp; Memberships (MB)
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Prepaid tickets, travel-anywhere pay-later Postpaid tabs, and recurring scheduled Memberships.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          {(
            [
              ['prepaid', `Active Prepaid (${activePrepaidList.length})`],
              ['used', `Used Tickets (${usedTicketsList.length})`],
              ['postpaid', `Postpaid (${postpaidList.length})`],
              ['membership', `Memberships (${activeMembershipList.length})`],
              ['open_gate', `Open-Gate Check-In (${openOrFreeCount})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                tab === key
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* ACTIVE PREPAID TAB (Separates In-Use & Emergency Hold from Used Tickets) */}
      {tab === 'prepaid' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
              {(
                [
                  ['all', `All (${activePrepaidList.length})`],
                  [
                    'in_use',
                    `In Use (${activePrepaidList.filter((p) => p.status === 'Active' && p.approvalStatus === 'Approved' && isPassReadyForUse(p)).length})`,
                  ],
                  [
                    'hold',
                    `Emergency Hold (${activePrepaidList.filter((p) => p.status === 'Active' && p.approvalStatus === 'Approved' && !isPassReadyForUse(p)).length})`,
                  ],
                  [
                    'pending',
                    `Pending / Other (${activePrepaidList.filter((p) => p.status !== 'Active' || p.approvalStatus !== 'Approved').length})`,
                  ],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPrepaidSubFilter(key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    prepaidSubFilter === key
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-xs text-slate-500">
              Completed passes move automatically to <strong>Used Tickets ({usedTicketsList.length})</strong>.
            </p>
          </div>

          <FindBar
            value={passFind}
            onChange={setPassFind}
            placeholder="Find active passes by TR/HW/IC ID, username, CZ, route, lane, checkpoint, or hold state..."
            matchCount={filteredActivePrepaid.length}
            totalCount={activePrepaidList.length}
          />
          {filteredActivePrepaid.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              {passFind.trim() || prepaidSubFilter !== 'all'
                ? 'No active prepaid passes match the current filter.'
                : effectiveReadOnly
                ? 'No active prepaid passes on file. Visit a Government Doc Office or Authorized Agent Shop to purchase a TR, HW, or IC pass.'
                : 'No active prepaid passes found. Use Route & Fare Planner or Agent/Gov Desk to issue a TR, HW, or IC pass.'}
            </div>
          ) : (
            filteredActivePrepaid.map((p) => {
              const usage = getPassUsageSummary(p, scanLogs);
              const readyForUse = isPassReadyForUse(p);
              const isLiveActive = p.status === 'Active' && p.approvalStatus === 'Approved';
              return (
              <div
                key={p.id}
                className={`bg-white border rounded-xl p-5 ${
                  isLiveActive && !readyForUse
                    ? 'border-amber-300 bg-amber-50/20'
                    : 'border-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5 flex-1 min-w-0 sm:min-w-[260px]">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <Ticket className="w-4 h-4 text-blue-700" />
                      <span className="font-mono font-semibold text-slate-900">{p.docId}</span>
                      {isLiveActive ? (
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded border ${
                            readyForUse
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-amber-100 text-amber-950 border-amber-300'
                          }`}
                        >
                          {readyForUse ? (
                            <ShieldCheck className="w-3 h-3" />
                          ) : (
                            <ShieldAlert className="w-3 h-3" />
                          )}
                          <span>
                            {readyForUse ? 'IN USE · READY' : 'NOT TO BE USED · EMERGENCY HOLD'}
                          </span>
                        </span>
                      ) : (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded border bg-slate-100 text-slate-700 border-slate-200">
                          {p.status.toUpperCase()}
                        </span>
                      )}
                      {usage.isUsed && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded border bg-blue-50 text-blue-800 border-blue-200">
                          PARTIAL IN TRANSIT ({usage.claimedCheckpoints.length} GATE CLAIMED)
                        </span>
                      )}
                      <span>·</span>
                      <span>{p.mode === 'train' ? 'Train / Cart' : 'Walking Highway'}</span>
                      {p.laneName && (
                        <>
                          <span>·</span>
                          <span className="font-mono text-emerald-700 font-medium">{p.laneName}</span>
                        </>
                      )}
                      {p.includesIntercity && (
                        <>
                          <span>·</span>
                          <span className="text-blue-700 font-medium">Inter-City Included</span>
                        </>
                      )}
                    </div>
                    <p className="text-sm font-semibold text-slate-900">
                      {p.citizenUsername} ({p.citizenDocId}) — {p.originAreaCode} → {p.destinationAreaCode}
                    </p>
                    {p.coveredCheckpointCodes && p.coveredCheckpointCodes.length > 0 && (
                      <p className="text-xs font-mono text-slate-500">
                        Checkpoints covered: {p.coveredCheckpointCodes.join(', ')}
                        {p.homeCityExemptCheckpoints && p.homeCityExemptCheckpoints.length > 0 && (
                          <span className="text-emerald-700">
                            {' '}· Home Free: {p.homeCityExemptCheckpoints.join(', ')}
                          </span>
                        )}
                      </p>
                    )}
                    {isLiveActive && !readyForUse && (
                      <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
                        <strong>Emergency Pass Locked:</strong> Marked <strong>Not To Be Used</strong>. Checkpoints, stations, and city borders skip it automatically and block direct scans until switched back to <strong>In Use</strong>.
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                      {usage.claimEvents.length > 0 ? (
                        <>
                          <span className="text-slate-600 font-medium">Claims so far:</span>
                          {usage.claimEvents.map((ev) => (
                            <span
                              key={`${ev.checkpointCode}_${ev.kind}`}
                              className={`font-mono px-1.5 py-0.5 rounded border ${
                                ev.kind === 'Bypass'
                                  ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                  : 'bg-slate-50 text-slate-800 border-slate-200'
                              }`}
                            >
                              {ev.checkpointCode} · {ev.kind === 'Bypass' ? 'Bypass Claim' : ev.kind}
                            </span>
                          ))}
                        </>
                      ) : (
                        <span className="text-slate-500">
                          Unused — ready whenever marked In Use.
                        </span>
                      )}
                    </div>
                    {p.declineReason && (
                      <p className="text-xs text-red-700">Decline reason: {p.declineReason}</p>
                    )}
                  </div>
                  <div className="text-right space-y-2">
                    <DualCurrencyDisplay ion={p.priceIon} emrPerIon={emrPerIon} />
                    <p className="text-xs text-slate-500">
                      Paid via {p.paidCurrency} · Status:{' '}
                      <strong className={p.status === 'Active' ? 'text-emerald-700' : p.status === 'Declined' ? 'text-red-700' : 'text-amber-700'}>
                        {p.status}
                      </strong>
                    </p>
                    {canTogglePassUse(p) && isLiveActive && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleReadyForUse(p)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40 ${
                          readyForUse
                            ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                            : 'bg-emerald-700 text-white border-emerald-700 hover:bg-emerald-800'
                        }`}
                      >
                        {readyForUse ? (
                          <>
                            <ShieldAlert className="w-3.5 h-3.5" />
                            <span>Mark Not To Be Used</span>
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Mark In Use</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
                <ProvenanceStamp
                  madeByMark={p.madeByMark}
                  approvedByMark={p.approvedByMark}
                  approvalStatus={p.approvalStatus}
                />
              </div>
              );
            })
          )}
        </div>
      )}

      {/* USED TICKETS TAB (Completely Separate from Active Tickets) */}
      {tab === 'used' && (
        <div className="space-y-3">
          <FindBar
            value={passFind}
            onChange={setPassFind}
            placeholder="Find used tickets by TR/HW/IC/MB ID, username, CZ, route, checkpoint, or bypass claim..."
            matchCount={filteredUsedTickets.length}
            totalCount={usedTicketsList.length}
          />
          {filteredUsedTickets.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              {passFind.trim()
                ? 'No used tickets match your search.'
                : 'No used or completed tickets yet. Once a pass is scanned at its required checkpoints or stations, it moves here automatically.'}
            </div>
          ) : (
            filteredUsedTickets.map((p) => {
              const usage = getPassUsageSummary(p, scanLogs);
              return (
                <div key={p.id} className="bg-slate-50/70 border border-slate-200 rounded-xl p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <Archive className="w-4 h-4 text-slate-600" />
                        <span className="font-mono font-semibold text-slate-900">{p.docId}</span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded border bg-slate-200 text-slate-800 border-slate-300">
                          USED · ARCHIVED
                        </span>
                        <span>·</span>
                        <span>
                          {p.kind === 'membership'
                            ? `${p.mode === 'train' ? 'Train' : 'Highway'} Membership (Exhausted)`
                            : p.mode === 'train'
                            ? 'Train / Cart'
                            : 'Walking Highway'}
                        </span>
                        {p.laneName && (
                          <>
                            <span>·</span>
                            <span className="font-mono text-slate-700 font-medium">{p.laneName}</span>
                          </>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-slate-900">
                        {p.citizenUsername} ({p.citizenDocId}) — {p.originAreaCode} → {p.destinationAreaCode}
                      </p>
                      {p.coveredCheckpointCodes && p.coveredCheckpointCodes.length > 0 && (
                        <p className="text-xs font-mono text-slate-500">
                          Checkpoints covered: {p.coveredCheckpointCodes.join(', ')}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                        <span className="text-slate-600 font-medium">Claims:</span>
                        {usage.claimEvents.length > 0 ? (
                          usage.claimEvents.map((ev) => (
                            <span
                              key={`${ev.checkpointCode}_${ev.kind}`}
                              className={`font-mono px-1.5 py-0.5 rounded border ${
                                ev.kind === 'Bypass'
                                  ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                  : 'bg-white text-slate-800 border-slate-200'
                              }`}
                            >
                              {ev.checkpointCode} · {ev.kind === 'Bypass' ? 'Bypass Claim' : ev.kind}
                            </span>
                          ))
                        ) : (
                          <span className="font-mono text-slate-500">{usage.usageLabel}</span>
                        )}
                        {usage.lastUsedAt && (
                          <span className="font-mono text-slate-400">({usage.lastUsedAt})</span>
                        )}
                      </div>
                    </div>
                    <div className="text-right">
                      <DualCurrencyDisplay ion={p.priceIon} emrPerIon={emrPerIon} />
                      <p className="text-xs text-slate-500 mt-1">
                        Paid via {p.paidCurrency} · Status:{' '}
                        <strong className="text-slate-800">Used</strong>
                      </p>
                    </div>
                  </div>
                  <ProvenanceStamp
                    madeByMark={p.madeByMark}
                    approvedByMark={p.approvedByMark}
                    approvalStatus={p.approvalStatus}
                  />
                </div>
              );
            })
          )}
        </div>
      )}

      {/* POSTPAID TAB */}
      {tab === 'postpaid' && (
        <div className="space-y-6">
          {!effectiveReadOnly ? (
            <form
              onSubmit={(e) => void handleEnrollPostpaid(e)}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
            >
              {!scopedCitizenDocId && (
                <CitizenCodeInput
                  label="Enroll Citizen in Postpaid (Type CZ ID or Exact MC Username)"
                  value={ppCitizenDocId}
                  onChange={(czId, _cz, auth) => {
                    setPpCitizenDocId(czId);
                    setPpAgentAuthorized(auth);
                  }}
                />
              )}
              <div className="flex flex-wrap items-end gap-4">
                <div className="w-44">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Credit Limit (ION)
                  </label>
                  <input
                    type="number"
                    min={100}
                    value={ppCreditLimit}
                    onChange={(e) => setPpCreditLimit(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  disabled={!scopedCitizenDocId && (!ppCitizenDocId || (operatorSession?.type === 'agent' && !ppAgentAuthorized))}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>Enroll Postpaid (PP)</span>
                </button>
              </div>
              {ppCitizen && (
                <div className="space-y-3">
                  <FlexiblePaymentSelector
                    subjectCitizen={ppCitizen}
                    amountEmr={ionToEmr(50 + ppEffectivePriorityIon, emrPerIon)}
                    amountIon={50 + ppEffectivePriorityIon}
                    emrPerIon={emrPerIon}
                    selection={ppSelection}
                    onChange={setPpSelection}
                    bankAccounts={bankAccounts}
                    allowCash={Boolean(operatorSession)}
                    allowMatVault={true}
                    allowAgentPos={Boolean(operatorSession)}
                    requirePinInline={true}
                    orderLabel="Postpaid Enrollment (50 ION)"
                    title={
                      operatorSession?.type === 'agent'
                        ? 'Agent Checkout Payment Method (Cash, Quick Pay, Charge Card, Pay #, Bank, or MAT)'
                        : 'Postpaid Enrollment Payment (50 ION) — Bank Account, MAT Vault, or Cash'
                    }
                  />
                  {!operatorSession?.instantApproval && (
                    <PriorityTierPicker
                      tier={ppPriorityTier}
                      customIon={ppCustomPriorityIon}
                      emrPerIon={emrPerIon}
                      onChangeTier={setPpPriorityTier}
                      onChangeCustomIon={setPpCustomPriorityIon}
                    />
                  )}
                </div>
              )}
            </form>
          ) : (
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-600">
              View-only Postpaid ledger — visit a <strong>Government Doc Office</strong> or <strong>Authorized Agent Shop</strong> to enroll in Postpaid or settle unpaid balances.
            </div>
          )}

          <FindBar
            value={passFind}
            onChange={setPassFind}
            placeholder="Find postpaid accounts by PP ID, username, CZ, checkpoint trip, or worker mark..."
            matchCount={filteredPostpaid.length}
            totalCount={postpaidList.length}
          />

          {filteredPostpaid.length === 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              {passFind.trim()
                ? 'No postpaid accounts match your search.'
                : 'No postpaid accounts enrolled yet.'}
            </div>
          )}

          {filteredPostpaid.map((pp) => {
            const unpaidTrips = (pp.trips || []).filter((t) => !t.settled);
            const unpaidIon = unpaidTrips.reduce((s, t) => s + t.feeIon, 0);
            const ppReady = isPassReadyForUse(pp);
            const ppLiveActive = pp.status === 'Active' && pp.approvalStatus === 'Approved';
            return (
              <div
                key={pp.id}
                className={`bg-white border rounded-xl p-6 space-y-4 ${
                  ppLiveActive && !ppReady ? 'border-amber-300 bg-amber-50/15' : 'border-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-mono text-blue-700 font-semibold">
                        {pp.docId} · Travel Anywhere Postpaid Account
                      </p>
                      {ppLiveActive && (
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded border ${
                            ppReady
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-amber-100 text-amber-950 border-amber-300'
                          }`}
                        >
                          {ppReady ? 'IN USE · READY' : 'NOT TO BE USED · EMERGENCY HOLD'}
                        </span>
                      )}
                    </div>
                    <h3 className="text-base font-bold text-slate-900 mt-0.5">
                      {pp.citizenUsername} ({pp.citizenDocId})
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                      Credit Limit: {(pp.creditLimitIon ?? 2000).toLocaleString()} ION · Status: {pp.status}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {canTogglePassUse(pp) && ppLiveActive && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleReadyForUse(pp)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40 ${
                          ppReady
                            ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                            : 'bg-emerald-700 text-white border-emerald-700 hover:bg-emerald-800'
                        }`}
                      >
                        {ppReady ? (
                          <>
                            <ShieldAlert className="w-3.5 h-3.5" />
                            <span>Mark Not To Be Used</span>
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Mark In Use</span>
                          </>
                        )}
                      </button>
                    )}
                    <div className="text-right">
                      <p className="text-[11px] text-slate-500">Unpaid Balance</p>
                      <DualCurrencyDisplay ion={unpaidIon} emrPerIon={emrPerIon} />
                    </div>
                    {!effectiveReadOnly && unpaidIon > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            setPpSettleExpandedId((prev) => (prev === pp.id ? null : pp.id))
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                        >
                          <Wallet className="w-3.5 h-3.5" />
                          <span>
                            {ppSettleExpandedId === pp.id
                              ? 'Hide Settlement Options'
                              : operatorSession
                                ? 'Settle via POS / Cash / Bank'
                                : 'Settle Balance'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSettlePostpaid(pp, 'MAT')}
                          className="px-3 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer whitespace-nowrap"
                        >
                          Quick MAT
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {!effectiveReadOnly && unpaidIon > 0 && ppSettleExpandedId === pp.id && (() => {
                  const ppOwner = citizens.find((c) => c.docId === pp.citizenDocId) || null;
                  return (
                    <div className="space-y-3 bg-emerald-50/40 border border-emerald-200 rounded-xl p-4">
                      <FlexiblePaymentSelector
                        subjectCitizen={ppOwner}
                        amountEmr={ionToEmr(unpaidIon, emrPerIon)}
                        amountIon={unpaidIon}
                        emrPerIon={emrPerIon}
                        selection={ppSettleSelection}
                        onChange={setPpSettleSelection}
                        bankAccounts={bankAccounts}
                        allowCash={Boolean(operatorSession)}
                        allowMatVault={true}
                        allowAgentPos={Boolean(operatorSession)}
                        requirePinInline={true}
                        orderLabel={`Postpaid Settlement ${pp.docId}`}
                        compact
                        title={
                          operatorSession?.type === 'agent'
                            ? `Agent POS & Cash Settlement (${pp.docId} → Gov Treasury)`
                            : `Settle Postpaid Tab (${pp.docId})`
                        }
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSettlePostpaid(pp)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-40 cursor-pointer"
                        >
                          <Wallet className="w-3.5 h-3.5" />
                          <span>
                            {busy
                              ? 'Settling...'
                              : `Confirm & Settle ${unpaidIon} ION (${ionToEmr(unpaidIon, emrPerIon).toLocaleString()} EMR)`}
                          </span>
                        </button>
                      </div>
                    </div>
                  );
                })()}

                {/* Checkpoint-logged Postpaid Trips */}
                <div className="border border-slate-200 rounded-lg overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                      <tr>
                        <th className="py-2 px-3">Date / Time</th>
                        <th className="py-2 px-3">Checkpoint</th>
                        <th className="py-2 px-3">Route</th>
                        <th className="py-2 px-3">Logged By Worker</th>
                        <th className="py-2 px-3 text-right">Fee</th>
                        <th className="py-2 px-3 text-right">State</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                      {(pp.trips || []).length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-4 px-3 text-center font-sans text-slate-400">
                            No passages logged yet. Checkpoint workers log postpaid passages from the VIP Checking Lane.
                          </td>
                        </tr>
                      ) : (
                        (pp.trips || []).map((t) => (
                          <tr key={t.id}>
                            <td className="py-2 px-3 text-slate-600">{t.timestamp}</td>
                            <td className="py-2 px-3 font-medium text-slate-900">{t.checkpointCode}</td>
                            <td className="py-2 px-3 text-slate-700">
                              {t.fromArea} → {t.toArea}
                            </td>
                            <td className="py-2 px-3 text-slate-600">
                              {t.workerUsername} ({t.workerMark})
                            </td>
                            <td className="py-2 px-3 text-right">
                              <DualCurrencyDisplay compact ion={t.feeIon} emrPerIon={emrPerIon} />
                            </td>
                            <td className={`py-2 px-3 text-right font-sans font-medium ${t.settled ? 'text-emerald-700' : 'text-amber-700'}`}>
                              {t.settled ? 'Settled' : 'Unpaid'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <ProvenanceStamp
                  madeByMark={pp.madeByMark}
                  approvedByMark={pp.approvedByMark}
                  approvalStatus={pp.approvalStatus}
                />
              </div>
            );
          })}
        </div>
      )}

      {/* MEMBERSHIP TAB */}
      {tab === 'membership' && (
        <div className="space-y-6">
          {!effectiveReadOnly ? (
          <form
            onSubmit={(e) => void handleCreateMembership(e)}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-blue-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Configure Recurring Ticket Membership (Dynamic Duration + Schedule Discount)
              </h3>
            </div>

            {!scopedCitizenDocId && (
              <CitizenCodeInput
                label="Citizen CZ ID or Exact MC Username"
                value={mbCitizenDocId}
                onChange={(czId, _cz, auth) => {
                  setMbCitizenDocId(czId);
                  setMbAgentAuthorized(auth);
                }}
              />
            )}

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs text-slate-700 mb-1">Mode</label>
                <select
                  value={mbMode}
                  onChange={(e) => setMbMode(e.target.value as 'highway' | 'train')}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                >
                  <option value="highway">Walking Highway</option>
                  <option value="train">Train / Personal Cart</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">From Area</label>
                <select
                  value={mbOrigin}
                  onChange={(e) => {
                    setMbOrigin(e.target.value);
                    setMbChargeBypassedOverride(undefined);
                  }}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                >
                  {areas.map((a) => (
                    <option key={a.id} value={a.fullCode}>
                      {a.fullCode}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">To Destination</label>
                <select
                  value={mbDest}
                  onChange={(e) => {
                    setMbDest(e.target.value);
                    setMbChargeBypassedOverride(undefined);
                  }}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                >
                  {areas.map((a) => (
                    <option key={a.id} value={a.fullCode}>
                      {a.fullCode}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Highway Lane</label>
                <select
                  value={mbLaneCode}
                  onChange={(e) => setMbLaneCode(e.target.value)}
                  disabled={mbMode !== 'highway'}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg disabled:opacity-50"
                >
                  {routeSingleTrip.availableLanes.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.name} ({l.citizenHomeFree ? '0 ION' : `+${l.surchargeIon} ION`})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {mbMode === 'highway' && routeSingleTrip.bypassedCheckpoints.length > 0 && (
              <label className="inline-flex items-center gap-2 text-xs text-indigo-900 bg-indigo-50/70 border border-indigo-200 rounded-lg px-3 py-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mbChargeBypassedOverride ?? routeSingleTrip.bypassChargeDefault}
                  onChange={(e) => setMbChargeBypassedOverride(e.target.checked)}
                  className="rounded border-indigo-400"
                />
                <span>
                  Charge bypassed checkpoint toll ({routeSingleTrip.bypassedCheckpoints.join(', ')}) per trip (
                  {(mbChargeBypassedOverride ?? routeSingleTrip.bypassChargeDefault)
                    ? `+${routeSingleTrip.bypassChargedTotalIon} ION highway use`
                    : '0 ION waived'}
                  )
                </span>
              </label>
            )}

            <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
              <div>
                <label className="block text-xs text-slate-700 mb-1">Tickets per Cycle</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={mbTicketsPerCycle}
                  onChange={(e) => setMbTicketsPerCycle(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Every (Cadence)</label>
                <select
                  value={mbCadence}
                  onChange={(e) => setMbCadence(e.target.value as 'Daily' | 'Weekly' | 'Bi-Weekly' | 'Monthly')}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                >
                  <option value="Daily">Daily</option>
                  <option value="Weekly">Weekly (Day)</option>
                  <option value="Bi-Weekly">Bi-Weekly</option>
                  <option value="Monthly">Monthly</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Ticket Day</label>
                <select
                  value={mbDay}
                  onChange={(e) => setMbDay(e.target.value)}
                  disabled={mbCadence !== 'Weekly'}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg disabled:opacity-50"
                >
                  {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map(
                    (d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    )
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Duration (Months)</label>
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={mbDurationMonths}
                  onChange={(e) => setMbDurationMonths(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Pay Currency</label>
                <select
                  value={mbCurrency}
                  onChange={(e) => setMbCurrency(e.target.value as 'EMR' | 'MAT')}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg"
                >
                  <option value="EMR">EMR (Bank)</option>
                  <option value="MAT">Mat Currency</option>
                </select>
              </div>
            </div>

            {mbCitizen && (
              <div className="space-y-3">
                <FlexiblePaymentSelector
                  subjectCitizen={mbCitizen}
                  amountEmr={ionToEmr(mbQuote.finalPriceIon + mbEffectivePriorityIon, emrPerIon)}
                  amountIon={mbQuote.finalPriceIon + mbEffectivePriorityIon}
                  emrPerIon={emrPerIon}
                  selection={mbSelection}
                  onChange={setMbSelection}
                  bankAccounts={bankAccounts}
                  allowCash={Boolean(operatorSession)}
                  allowMatVault={true}
                  allowAgentPos={Boolean(operatorSession)}
                  requirePinInline={true}
                  orderLabel={`Membership ${mbOrigin} -> ${mbDest}`}
                  title={
                    operatorSession?.type === 'agent'
                      ? 'Agent Checkout Payment Method (Cash, Quick Pay, Charge Card, Pay #, Bank, or MAT)'
                      : 'Membership Payment Source (Bank Account, MAT Vault, or Agent Cash)'
                  }
                />
                {!operatorSession?.instantApproval && (
                  <PriorityTierPicker
                    tier={mbPriorityTier}
                    customIon={mbCustomPriorityIon}
                    emrPerIon={emrPerIon}
                    onChangeTier={setMbPriorityTier}
                    onChangeCustomIon={setMbCustomPriorityIon}
                  />
                )}
              </div>
            )}

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={mbEmergencyHold}
                onChange={(e) => setMbEmergencyHold(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>
                Keep as <strong>Emergency Pass (&quot;Not To Be Used&quot;)</strong> initially — protects tickets from accidental scanning until marked &quot;In Use&quot;
              </span>
            </label>

            {/* Live Dynamic Discount Quote */}
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1 text-xs">
                <p className="font-semibold text-slate-900">
                  Plan Summary: {mbTicketsPerCycle} ticket(s) every{' '}
                  {mbCadence === 'Weekly' ? mbDay : mbCadence} for {mbDurationMonths} month(s) ({mbOrigin} → {mbDest} via {mbMode === 'highway' ? routeSingleTrip.lane.name : 'Train'})
                </p>
                <p className="font-mono text-slate-600 tabular-nums">
                  Single Trip: {routeSingleTrip.ion} ION · Total Tickets: {mbQuote.totalTickets} · Duration Discount: {mbQuote.durationDiscountPct}% + Schedule/Volume: {mbQuote.scheduleDiscountPct}% ={' '}
                  <strong className="text-emerald-700">{mbQuote.totalDiscountPct}% OFF</strong> (Save {mbQuote.savingsIon} ION)
                </p>
              </div>
              <div className="flex items-center gap-4">
                <DualCurrencyDisplay ion={mbQuote.finalPriceIon} emrPerIon={emrPerIon} />
                <button
                  type="submit"
                  disabled={!scopedCitizenDocId && (!mbCitizenDocId || (operatorSession?.type === 'agent' && !mbAgentAuthorized))}
                  className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  Issue Membership (MB)
                </button>
              </div>
            </div>
          </form>
          ) : (
            <div className="bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-xs text-slate-600">
              View-only Membership list — visit a <strong>Government Doc Office</strong> or <strong>Authorized Agent Shop</strong> to set up a new recurring ticket membership.
            </div>
          )}

          <div className="space-y-3">
            <FindBar
              value={passFind}
              onChange={setPassFind}
              placeholder="Find active memberships by MB ID, username, CZ, route, schedule day, lane, or mark..."
              matchCount={filteredActiveMemberships.length}
              totalCount={activeMembershipList.length}
            />
            {filteredActiveMemberships.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                {passFind.trim()
                  ? 'No active memberships match your search.'
                  : 'No active recurring memberships. Completed memberships appear under Used Tickets.'}
              </div>
            ) : (
              filteredActiveMemberships.map((m) => {
                const usage = getPassUsageSummary(m, scanLogs);
                const readyForUse = isPassReadyForUse(m);
                const isLiveActive = m.status === 'Active' && m.approvalStatus === 'Approved';
                return (
              <div
                key={m.id}
                className={`bg-white border rounded-xl p-5 ${
                  isLiveActive && !readyForUse ? 'border-amber-300 bg-amber-50/20' : 'border-slate-200'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5 flex-1 min-w-0 sm:min-w-[260px]">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-mono font-semibold text-blue-700">
                        {m.docId} · {m.mode === 'train' ? 'Train' : 'Highway'} Membership
                        {m.laneName && <span className="text-emerald-700"> · {m.laneName}</span>}
                      </p>
                      {isLiveActive ? (
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded border ${
                            readyForUse
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-amber-100 text-amber-950 border-amber-300'
                          }`}
                        >
                          {readyForUse ? (
                            <ShieldCheck className="w-3 h-3" />
                          ) : (
                            <ShieldAlert className="w-3 h-3" />
                          )}
                          <span>
                            {readyForUse ? 'IN USE · READY' : 'NOT TO BE USED · EMERGENCY HOLD'}
                          </span>
                        </span>
                      ) : (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded border bg-slate-100 text-slate-700 border-slate-200">
                          {m.status.toUpperCase()}
                        </span>
                      )}
                      {usage.isUsed && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded border bg-blue-50 text-blue-800 border-blue-200">
                          {m.ticketsUsed ?? 0}/{m.totalTickets ?? 0} USED
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-slate-900">
                      {m.citizenUsername} ({m.citizenDocId}) — {m.originAreaCode} → {m.destinationAreaCode}
                    </p>
                    <p className="text-xs text-slate-600">
                      {m.ticketsPerCycle} ticket(s) every {m.scheduleDay || m.cadence} for {m.durationMonths} month(s) · Remaining{' '}
                      <strong className="font-mono text-slate-900">
                        {Math.max(0, (m.totalTickets ?? 0) - (m.ticketsUsed ?? 0))} / {m.totalTickets ?? 0}
                      </strong>{' '}
                      tickets · Discount {(m.durationDiscountPct ?? 0) + (m.scheduleDiscountPct ?? 0)}%
                    </p>
                    {isLiveActive && !readyForUse && (
                      <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">
                        <strong>Emergency Hold Active:</strong> Marked <strong>Not To Be Used</strong>. Checkpoints &amp; stations will not redeem tickets from this membership until you mark it <strong>In Use</strong>.
                      </p>
                    )}
                    {usage.claimEvents.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-slate-600 font-medium">Claims:</span>
                        {usage.claimEvents.map((ev) => (
                          <span
                            key={`${ev.checkpointCode}_${ev.kind}`}
                            className={`font-mono px-1.5 py-0.5 rounded border ${
                              ev.kind === 'Bypass'
                                ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                : 'bg-slate-50 text-slate-800 border-slate-200'
                            }`}
                          >
                            {ev.checkpointCode} · {ev.kind === 'Bypass' ? 'Bypass Claim' : ev.kind}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  <div className="text-right space-y-2">
                    <DualCurrencyDisplay ion={m.priceIon} emrPerIon={emrPerIon} />
                    {canTogglePassUse(m) && isLiveActive && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleReadyForUse(m)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer whitespace-nowrap disabled:opacity-40 ${
                          readyForUse
                            ? 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                            : 'bg-emerald-700 text-white border-emerald-700 hover:bg-emerald-800'
                        }`}
                      >
                        {readyForUse ? (
                          <>
                            <ShieldAlert className="w-3.5 h-3.5" />
                            <span>Mark Not To Be Used</span>
                          </>
                        ) : (
                          <>
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Mark In Use</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
                <ProvenanceStamp
                  madeByMark={m.madeByMark}
                  approvedByMark={m.approvedByMark}
                  approvalStatus={m.approvalStatus}
                />
              </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* OPEN-GATE CHECK-IN TAB (Unmanned Off/Open & Free Connectors) */}
      {tab === 'open_gate' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => void handleLogOpenGateEntry(e)}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-start gap-2.5">
              <DoorOpen className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Open-Gate &amp; Free Connector Check-In (Unmanned Gates)
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Log entry when passing through checkpoints whose gates are off &amp; open (e.g. MC-03-02 where being on the highway already assumes an upstream ticket) or free city connectors (e.g. MC-02 ↔ MC-02-RC).
                </p>
              </div>
            </div>

            {!scopedCitizenDocId && (
              <CitizenCodeInput
                label="Traveler Citizen CZ ID or Exact MC Username"
                value={ogCitizenDocId}
                onChange={(czId) => setOgCitizenDocId(czId)}
              />
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Open / Free Checkpoint
                </label>
                <select
                  value={selectedOgEntry?.cp.code || ''}
                  onChange={(e) => setOgCheckpointCode(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                >
                  {allHighwayCheckpoints.map(({ cp, hw, gateStatus }) => (
                    <option key={`${hw.id}_${cp.code}`} value={cp.code}>
                      {cp.code} ({cp.fromAreaCode} → {cp.toAreaCode}) · {formatCheckpointGateLabel(gateStatus)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Optional Pass ID (HW-/IC-/MB-/PP-)
                </label>
                <input
                  type="text"
                  value={ogPassInput}
                  onChange={(e) => setOgPassInput(e.target.value)}
                  placeholder="Leave blank to auto-check or assume upstream ticket"
                  className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !ogCitizen || !selectedOgEntry}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-40 cursor-pointer whitespace-nowrap"
              >
                {busy ? 'Logging...' : 'Log Gate Entry Now'}
              </button>
            </div>

            {selectedOgEntry && selectedOgEntry.gateStatus === 'OffOpen' && (
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={ogAssumeUpstream}
                  onChange={(e) => setOgAssumeUpstream(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>
                  On this highway with upstream ticket cleared
                  {selectedOgEntry.cp.assumedTicketFrom
                    ? ` (at ${selectedOgEntry.cp.assumedTicketFrom})`
                    : ''}{' '}
                  — allow open-gate log
                </span>
              </label>
            )}

            {ogPreviewVerdict && selectedOgEntry && (
              <div
                className={`border rounded-lg p-3.5 text-xs space-y-1 ${
                  ogPreviewVerdict.status.startsWith('CLEAR')
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                    : 'bg-red-50 border-red-200 text-red-900'
                }`}
              >
                <p className="font-semibold">{ogPreviewVerdict.headline}</p>
                <p>{ogPreviewVerdict.detail}</p>
                <p className="font-mono text-[11px] opacity-80">
                  Gate Mode: {formatCheckpointGateLabel(selectedOgEntry.gateStatus)} · Ref: {ogPreviewVerdict.passCode} · Charge: {ogPreviewVerdict.postpaidFeeIon} ION
                </p>
              </div>
            )}
          </form>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Recent Highway &amp; Open-Gate Entry Logs
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-y border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 px-3">Scan ID</th>
                    <th className="py-2 px-3">Checkpoint</th>
                    <th className="py-2 px-3">Traveler</th>
                    <th className="py-2 px-3">Ticket / Basis</th>
                    <th className="py-2 px-3">From → To</th>
                    <th className="py-2 px-3">Verdict</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono">
                  {scanLogs
                    .filter(
                      (log) =>
                        !scopedCitizenDocId ||
                        !ogCitizen ||
                        log.travelerUsername?.toLowerCase() === ogCitizen.username.toLowerCase()
                    )
                    .slice(0, 25)
                    .map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 px-3 text-slate-500">{log.docId}</td>
                        <td className="py-2 px-3 font-semibold text-slate-900">{log.checkpointCode}</td>
                        <td className="py-2 px-3 text-slate-800">{log.travelerUsername}</td>
                        <td className="py-2 px-3 text-slate-600">{log.passCode}</td>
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
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
