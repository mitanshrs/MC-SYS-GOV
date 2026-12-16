import {
  CheckpointGateStatus,
  Citizen,
  DiscountConfig,
  Highway,
  HighwayCheckpoint,
  HighwayLane,
  NetworkTier,
  RailLine,
  Station,
  Territory,
  TierConfig,
  TransitPass,
} from '../types/civic';

export function isSpecialRootCityCitizen(
  areaCode: string,
  citizen?: Citizen,
  territories?: Territory[]
): boolean {
  if (!citizen || !areaCode || !territories || territories.length === 0) return false;
  const ter = territories.find((t) => t.fullCode === areaCode);
  return Boolean(
    ter &&
      ter.kind === 'special' &&
      ter.parentCode &&
      citizen.homeAreaCode === ter.parentCode
  );
}

export function isBasicEntryExempt(
  areaCode: string,
  citizen?: Citizen,
  territories?: Territory[]
): boolean {
  if (!citizen || !areaCode) return false;
  return (
    citizen.homeAreaCode === areaCode ||
    isSpecialRootCityCitizen(areaCode, citizen, territories)
  );
}

export const DEFAULT_HIGHWAY_LANES: HighwayLane[] = [
  {
    code: 'STD',
    name: 'Standard Lane',
    surchargeIon: 0,
    citizenHomeFree: false,
  },
  {
    code: 'FAST',
    name: 'Fast Express Lane',
    surchargeIon: 10,
    citizenHomeFree: false,
  },
  {
    code: 'VIP',
    name: 'VIP Priority Lane',
    surchargeIon: 20,
    citizenHomeFree: false,
  },
  {
    code: 'HOME',
    name: 'Citizen Last-Stop Arrival Lane',
    surchargeIon: 0,
    citizenHomeFree: true,
  },
];

export function getHighwayLanes(highway?: Highway): HighwayLane[] {
  if (highway?.lanes && highway.lanes.length > 0) return highway.lanes;
  return DEFAULT_HIGHWAY_LANES;
}

export interface TrainRouteHop {
  type: 'ride' | 'transfer';
  fromStation: Station;
  toStation: Station;
  line?: RailLine;
  priceIon: number;
  warning?: string;
}

export interface TrainRouteResult {
  found: boolean;
  hops: TrainRouteHop[];
  totalIon: number;
  coveredLineIds: string[];
  visitedAreas: string[];
  hasDiggingWarning: boolean;
  includesIntercity: boolean;
  highestTier: NetworkTier;
  blockedByCities: string[];
}

export function getCheckpointGateStatus(cp: HighwayCheckpoint): CheckpointGateStatus {
  return cp.gateStatus || 'Active';
}

export function formatCheckpointGateLabel(status: CheckpointGateStatus): string {
  if (status === 'OffOpen') return 'Off · Gates Open';
  if (status === 'FreeOpen') return 'Free Open (0 ION)';
  return 'Active Gate';
}

export function isCheckpointBypassedForOrigin(
  cp: HighwayCheckpoint,
  originArea?: string
): boolean {
  if (!originArea || !cp.bypassFromOrigins || cp.bypassFromOrigins.length === 0) {
    return false;
  }
  const orig = originArea.trim().toUpperCase();
  return cp.bypassFromOrigins.some((code) => code.trim().toUpperCase() === orig);
}

export function clampScanField(value: string, maxLen: number): string {
  return (value || '').trim().slice(0, maxLen);
}

export interface HighwayRouteSegment {
  checkpoint: HighwayCheckpoint;
  basePriceIon: number;
  laneSurchargeIon: number;
  homeCityExempt: boolean;
  effectivePriceIon: number;
  gateStatus: CheckpointGateStatus;
  bypassedForOrigin: boolean;
  isFreeConnector: boolean;
  assumedTicketFrom?: string;
}

export interface HighwayRouteResult {
  found: boolean;
  highway?: Highway;
  selectedLane: HighwayLane;
  checkpoints: HighwayCheckpoint[];
  segments: HighwayRouteSegment[];
  homeCityExemptCheckpoints: string[];
  openGateCheckpointCodes: string[];
  bypassedCheckpointCodes: string[];
  totalIon: number;
  visitedAreas: string[];
  includesIntercity: boolean;
  blockedByCities: string[];
}

const TIER_ORDER: NetworkTier[] = [
  'Inter-District',
  'Inter-City',
  'Inter-State',
  'International',
];

function maxTier(a: NetworkTier, b: NetworkTier): NetworkTier {
  return TIER_ORDER.indexOf(a) >= TIER_ORDER.indexOf(b) ? a : b;
}

export function findTrainRoute(
  originArea: string,
  destinationArea: string,
  stations: Station[],
  railLines: RailLine[],
  tierConfigs: TierConfig[],
  citizen?: Citizen,
  allowDigging = false,
  territories?: Territory[]
): TrainRouteResult {
  const empty: TrainRouteResult = {
    found: false,
    hops: [],
    totalIon: 0,
    coveredLineIds: [],
    visitedAreas: [],
    hasDiggingWarning: false,
    includesIntercity: false,
    highestTier: 'Inter-District',
    blockedByCities: [],
  };

  if (!originArea || !destinationArea || originArea === destinationArea) return empty;

  const stationMap = new Map(stations.map((s) => [s.id, s]));
  const startStations = stations.filter((s) => s.areaCode === originArea);
  const endStationIds = new Set(
    stations.filter((s) => s.areaCode === destinationArea).map((s) => s.id)
  );

  if (startStations.length === 0 || endStationIds.size === 0) return empty;

  interface Edge {
    toId: string;
    type: 'ride' | 'transfer';
    line?: RailLine;
    priceIon: number;
    warning?: string;
  }

  const adj = new Map<string, Edge[]>();
  for (const st of stations) {
    adj.set(st.id, []);
  }

  for (const st of stations) {
    for (const targetId of st.transferStationIds || []) {
      if (stationMap.has(targetId)) {
        adj.get(st.id)?.push({
          toId: targetId,
          type: 'transfer',
          priceIon: 0,
        });
      }
    }
  }

  const basicRailPriceIon =
    tierConfigs.find((t) => t.tier === 'Inter-District')?.basePriceIon ?? 5;

  for (const line of railLines) {
    if (line.status === 'Maintenance' || line.status === 'Planned') continue;
    if (line.status === 'Digging' && !allowDigging) continue;

    const baseTierPrice =
      tierConfigs.find((t) => t.tier === line.tier)?.basePriceIon ?? 15;
    const entryPrice = line.entryTierPrices?.[0]?.priceIon ?? baseTierPrice;
    const warning =
      line.status === 'Digging'
        ? `Line ${line.code} is currently in Digging / Construction`
        : undefined;

    for (let i = 0; i < line.stationIds.length; i++) {
      for (let j = 0; j < line.stationIds.length; j++) {
        if (i === j) continue;
        const fromId = line.stationIds[i];
        const toId = line.stationIds[j];
        const toStation = stationMap.get(toId);
        if (!stationMap.has(fromId) || !toStation) continue;
        const isRootExemptDest =
          toStation.areaCode === destinationArea &&
          isSpecialRootCityCitizen(toStation.areaCode, citizen, territories);
        const hopPriceIon = isRootExemptDest
          ? line.tier === 'Inter-District'
            ? 0
            : Math.max(0, entryPrice - basicRailPriceIon)
          : entryPrice;
        adj.get(fromId)?.push({
          toId,
          type: 'ride',
          line,
          priceIon: hopPriceIon,
          warning,
        });
      }
    }
  }

  const dist = new Map<string, number>();
  const prev = new Map<string, { fromId: string; edge: Edge }>();
  const unvisited = new Set<string>(stations.map((s) => s.id));

  for (const st of startStations) {
    dist.set(st.id, 0);
  }

  let reachedEndId: string | null = null;

  while (unvisited.size > 0) {
    let bestId: string | null = null;
    let bestDist = Infinity;
    for (const id of unvisited) {
      const d = dist.get(id) ?? Infinity;
      if (d < bestDist) {
        bestDist = d;
        bestId = id;
      }
    }
    if (!bestId || bestDist === Infinity) break;
    unvisited.delete(bestId);

    if (endStationIds.has(bestId)) {
      reachedEndId = bestId;
      break;
    }

    const edges = adj.get(bestId) || [];
    for (const edge of edges) {
      if (!unvisited.has(edge.toId)) continue;
      const alt = bestDist + edge.priceIon + (edge.type === 'transfer' ? 0.1 : 1);
      if (alt < (dist.get(edge.toId) ?? Infinity)) {
        dist.set(edge.toId, alt);
        prev.set(edge.toId, { fromId: bestId, edge });
      }
    }
  }

  if (!reachedEndId) return empty;

  const hops: TrainRouteHop[] = [];
  let cursor = reachedEndId;
  while (prev.has(cursor)) {
    const step = prev.get(cursor)!;
    const fromStation = stationMap.get(step.fromId)!;
    const toStation = stationMap.get(cursor)!;
    hops.unshift({
      type: step.edge.type,
      fromStation,
      toStation,
      line: step.edge.line,
      priceIon: step.edge.priceIon,
      warning: step.edge.warning,
    });
    cursor = step.fromId;
  }

  const visitedSet = new Set<string>([originArea]);
  const coveredLineIds: string[] = [];
  let highest: NetworkTier = 'Inter-District';
  let totalIon = 0;
  let hasDiggingWarning = false;

  for (const h of hops) {
    visitedSet.add(h.fromStation.areaCode);
    visitedSet.add(h.toStation.areaCode);
    totalIon += h.priceIon;
    if (h.line) {
      if (!coveredLineIds.includes(h.line.id)) coveredLineIds.push(h.line.id);
      highest = maxTier(highest, h.line.tier);
      if (h.line.status === 'Digging') hasDiggingWarning = true;
    }
  }

  const visitedAreas = Array.from(visitedSet);
  const blockedByCities = citizen
    ? visitedAreas.filter(
        (code) => code !== originArea && citizen.bannedCityCodes.includes(code)
      )
    : [];

  return {
    found: true,
    hops,
    totalIon,
    coveredLineIds,
    visitedAreas,
    hasDiggingWarning,
    includesIntercity: highest !== 'Inter-District' || originArea !== destinationArea,
    highestTier: highest,
    blockedByCities,
  };
}

function buildHighwaySegments(
  checkpoints: HighwayCheckpoint[],
  lane: HighwayLane,
  destinationArea: string,
  citizen?: Citizen,
  territories?: Territory[],
  originArea?: string
): {
  segments: HighwayRouteSegment[];
  homeCityExemptCheckpoints: string[];
  openGateCheckpointCodes: string[];
  totalIon: number;
} {
  const homeCityExemptCheckpoints: string[] = [];
  const openGateCheckpointCodes: string[] = [];

  const segments: HighwayRouteSegment[] = checkpoints.map((cp, idx) => {
    const gateStatus = getCheckpointGateStatus(cp);
    const isFreeConnector = gateStatus === 'FreeOpen';
    const isOffOpen = gateStatus === 'OffOpen';
    const bypassedForOrigin = isCheckpointBypassedForOrigin(cp, originArea);

    if (isFreeConnector || isOffOpen) {
      openGateCheckpointCodes.push(cp.code);
    }

    const isLastStopIntoExemptArea =
      !isFreeConnector &&
      !bypassedForOrigin &&
      Boolean(citizen) &&
      idx === checkpoints.length - 1 &&
      cp.toAreaCode === destinationArea &&
      isBasicEntryExempt(cp.toAreaCode, citizen, territories);

    if (isLastStopIntoExemptArea) {
      homeCityExemptCheckpoints.push(cp.code);
    }

    let basePriceIon = cp.segmentPriceIon;
    let laneSurchargeIon = lane.citizenHomeFree ? 0 : Math.max(0, lane.surchargeIon || 0);

    if (isFreeConnector || bypassedForOrigin) {
      basePriceIon = 0;
      laneSurchargeIon = 0;
    } else if (isLastStopIntoExemptArea) {
      basePriceIon = 0;
    } else if (isOffOpen && cp.segmentPriceIon <= 0) {
      basePriceIon = 0;
      laneSurchargeIon = 0;
    }

    const effectivePriceIon = basePriceIon + laneSurchargeIon;

    return {
      checkpoint: cp,
      basePriceIon,
      laneSurchargeIon,
      homeCityExempt: isLastStopIntoExemptArea,
      effectivePriceIon,
      gateStatus,
      bypassedForOrigin,
      isFreeConnector,
      assumedTicketFrom: cp.assumedTicketFrom,
    };
  });

  const totalIon = segments.reduce((sum, seg) => sum + seg.effectivePriceIon, 0);
  return { segments, homeCityExemptCheckpoints, openGateCheckpointCodes, totalIon };
}

function findShortestCheckpointPath(
  originArea: string,
  destinationArea: string,
  pool: HighwayCheckpoint[]
): HighwayCheckpoint[] | null {
  const adj = new Map<string, HighwayCheckpoint[]>();
  const nodes = new Set<string>([originArea, destinationArea]);
  for (const cp of pool) {
    nodes.add(cp.fromAreaCode);
    nodes.add(cp.toAreaCode);
    if (!adj.has(cp.fromAreaCode)) adj.set(cp.fromAreaCode, []);
    adj.get(cp.fromAreaCode)!.push(cp);
  }

  const dist = new Map<string, number>();
  const prev = new Map<string, { fromArea: string; cp: HighwayCheckpoint }>();
  const unvisited = new Set<string>(nodes);
  dist.set(originArea, 0);

  while (unvisited.size > 0) {
    let bestArea: string | null = null;
    let bestCost = Infinity;
    for (const area of unvisited) {
      const d = dist.get(area) ?? Infinity;
      if (d < bestCost) {
        bestCost = d;
        bestArea = area;
      }
    }
    if (!bestArea || bestCost === Infinity) break;
    unvisited.delete(bestArea);

    if (bestArea === destinationArea) break;

    for (const cp of adj.get(bestArea) || []) {
      if (!unvisited.has(cp.toAreaCode)) continue;
      const bypassed = isCheckpointBypassedForOrigin(cp, originArea);
      const gateStatus = getCheckpointGateStatus(cp);
      const baseCost = gateStatus === 'FreeOpen' ? 0 : Math.max(0, cp.segmentPriceIon);
      // Prefer non-bypassed trunk/branch links, shorter hop counts, and free open connectors
      const stepWeight = (bypassed ? 1000 : 0) + baseCost + 1;
      const alt = bestCost + stepWeight;
      if (alt < (dist.get(cp.toAreaCode) ?? Infinity)) {
        dist.set(cp.toAreaCode, alt);
        prev.set(cp.toAreaCode, { fromArea: bestArea, cp });
      }
    }
  }

  if (!prev.has(destinationArea)) return null;

  const path: HighwayCheckpoint[] = [];
  let cursor = destinationArea;
  const guard = new Set<string>();
  while (cursor !== originArea && prev.has(cursor) && !guard.has(cursor)) {
    guard.add(cursor);
    const step = prev.get(cursor)!;
    path.unshift(step.cp);
    cursor = step.fromArea;
  }
  return cursor === originArea && path.length > 0 ? path : null;
}

export function findHighwayRoute(
  originArea: string,
  destinationArea: string,
  highways: Highway[],
  citizen?: Citizen,
  laneCode?: string,
  territories?: Territory[]
): HighwayRouteResult {
  const fallbackLane = DEFAULT_HIGHWAY_LANES[0];
  const empty: HighwayRouteResult = {
    found: false,
    selectedLane: fallbackLane,
    checkpoints: [],
    segments: [],
    homeCityExemptCheckpoints: [],
    openGateCheckpointCodes: [],
    bypassedCheckpointCodes: [],
    totalIon: 0,
    visitedAreas: [],
    includesIntercity: false,
    blockedByCities: [],
  };
  if (!originArea || !destinationArea || originArea === destinationArea) return empty;

  const computeBypassedOtherCheckpoints = (
    pool: HighwayCheckpoint[],
    chosen: HighwayCheckpoint[],
    visitedAreas: string[]
  ): string[] => {
    const chosenCodes = new Set(chosen.map((c) => c.code));
    const visitedSet = new Set(visitedAreas);
    return pool
      .filter(
        (cp) =>
          !chosenCodes.has(cp.code) &&
          isCheckpointBypassedForOrigin(cp, originArea) &&
          visitedSet.has(cp.toAreaCode)
      )
      .map((cp) => cp.code);
  };

  // 1. Direct corridor search within each single highway (supports trunk shortcuts, OffOpen gates, FreeOpen links & bypassed spurs)
  for (const hw of highways) {
    const path = findShortestCheckpointPath(originArea, destinationArea, hw.checkpoints);
    if (!path || path.length === 0) continue;

    const visitedAreas = [originArea, ...path.map((c) => c.toAreaCode)];
    const hwLanes = getHighwayLanes(hw);
    const selectedLane =
      hwLanes.find((l) => l.code === laneCode) || hwLanes[0] || fallbackLane;
    const {
      segments,
      homeCityExemptCheckpoints,
      openGateCheckpointCodes,
      totalIon,
    } = buildHighwaySegments(
      path,
      selectedLane,
      destinationArea,
      citizen,
      territories,
      originArea
    );
    const bypassedCheckpointCodes = Array.from(
      new Set([
        ...segments.filter((s) => s.bypassedForOrigin).map((s) => s.checkpoint.code),
        ...computeBypassedOtherCheckpoints(hw.checkpoints, path, visitedAreas),
      ])
    );
    const blockedByCities = citizen
      ? visitedAreas.filter(
          (code) => code !== originArea && citizen.bannedCityCodes.includes(code)
        )
      : [];

    const allFreeConnectors = segments.every((s) => s.isFreeConnector);
    return {
      found: true,
      highway: hw,
      selectedLane,
      checkpoints: path,
      segments,
      homeCityExemptCheckpoints,
      openGateCheckpointCodes,
      bypassedCheckpointCodes,
      totalIon,
      visitedAreas,
      includesIntercity:
        !allFreeConnectors && (hw.tier !== 'Inter-District' || originArea !== destinationArea),
      blockedByCities,
    };
  }

  // 2. Fallback: Cross-highway Dijkstra across all highways combined
  const allCps = highways.flatMap((hw) => hw.checkpoints);
  const crossPath = findShortestCheckpointPath(originArea, destinationArea, allCps);
  if (crossPath && crossPath.length > 0) {
    const visitedAreas = [originArea, ...crossPath.map((c) => c.toAreaCode)];
    const selectedLane =
      DEFAULT_HIGHWAY_LANES.find((l) => l.code === laneCode) || fallbackLane;
    const {
      segments,
      homeCityExemptCheckpoints,
      openGateCheckpointCodes,
      totalIon,
    } = buildHighwaySegments(
      crossPath,
      selectedLane,
      destinationArea,
      citizen,
      territories,
      originArea
    );
    const bypassedCheckpointCodes = Array.from(
      new Set([
        ...segments.filter((s) => s.bypassedForOrigin).map((s) => s.checkpoint.code),
        ...computeBypassedOtherCheckpoints(allCps, crossPath, visitedAreas),
      ])
    );
    const blockedByCities = citizen
      ? visitedAreas.filter(
          (code) => code !== originArea && citizen.bannedCityCodes.includes(code)
        )
      : [];
    const allFreeConnectors = segments.every((s) => s.isFreeConnector);
    return {
      found: true,
      selectedLane,
      checkpoints: crossPath,
      segments,
      homeCityExemptCheckpoints,
      openGateCheckpointCodes,
      bypassedCheckpointCodes,
      totalIon,
      visitedAreas,
      includesIntercity: !allFreeConnectors && originArea !== destinationArea,
      blockedByCities,
    };
  }

  return empty;
}

export interface MembershipQuote {
  cyclesCount: number;
  totalTickets: number;
  baseTotalIon: number;
  durationDiscountPct: number;
  scheduleDiscountPct: number;
  totalDiscountPct: number;
  savingsIon: number;
  finalPriceIon: number;
}

export function calculateMembershipQuote(
  singleTripIon: number,
  ticketsPerCycle: number,
  cadence: 'Daily' | 'Weekly' | 'Bi-Weekly' | 'Monthly',
  durationMonths: number,
  config: DiscountConfig
): MembershipQuote {
  const safeMonths = Math.max(1, Math.min(24, Math.floor(durationMonths)));
  const safeTickets = Math.max(1, Math.min(20, Math.floor(ticketsPerCycle)));

  const cyclesPerMonth =
    cadence === 'Daily'
      ? 30
      : cadence === 'Weekly'
      ? 4
      : cadence === 'Bi-Weekly'
      ? 2
      : 1;

  const cyclesCount = cyclesPerMonth * safeMonths;
  const totalTickets = cyclesCount * safeTickets;
  const baseTotalIon = totalTickets * Math.max(0, singleTripIon);

  const brackets = Object.keys(config.durationDiscounts)
    .map(Number)
    .sort((a, b) => a - b);
  let durationDiscountPct = 0;
  for (const b of brackets) {
    if (safeMonths >= b) {
      durationDiscountPct = config.durationDiscounts[String(b)] ?? durationDiscountPct;
    }
  }

  const cadenceBonus = config.cadenceBonuses[cadence] ?? 2;
  const volumeBonus = Math.max(0, safeTickets - 1) * (config.volumeBonusPerTicket ?? 2);
  const scheduleDiscountPct = cadenceBonus + volumeBonus;

  const totalDiscountPct = Math.min(
    config.maxDiscountPct ?? 40,
    durationDiscountPct + scheduleDiscountPct
  );
  const savingsIon = Math.round((baseTotalIon * totalDiscountPct) / 100);
  const finalPriceIon = baseTotalIon === 0 ? 0 : Math.max(1, baseTotalIon - savingsIon);

  return {
    cyclesCount,
    totalTickets,
    baseTotalIon,
    durationDiscountPct,
    scheduleDiscountPct,
    totalDiscountPct,
    savingsIon,
    finalPriceIon,
  };
}

export interface ScopedWorkerVerdict {
  status:
    | 'CLEAR_PREPAID'
    | 'CLEAR_HOME_CITIZEN'
    | 'CLEAR_MEMBERSHIP'
    | 'CLEAR_POSTPAID'
    | 'CLEAR_FREE_OPEN'
    | 'CLEAR_OPEN_GATE'
    | 'DECLINED_BAN'
    | 'DENIED_WRONG_LANE'
    | 'DENIED_NO_PASS';
  headline: string;
  detail: string;
  travelerUsername: string;
  passCode: string;
  fromArea: string;
  toArea: string;
  firstStop: string;
  lastStop: string;
  previousStop: string;
  nextStop: string;
  previousCheckpointCode: string;
  nextCheckpointCode: string;
  ticketLaneName: string;
  activeLaneName: string;
  paymentStatus: string;
  postpaidFeeIon: number;
  gateStatus?: CheckpointGateStatus;
  matchedPass?: TransitPass;
}

function deriveAdjacentContext(
  checkpoint: HighwayCheckpoint,
  highway: Highway | undefined,
  pass?: TransitPass
): {
  firstStop: string;
  lastStop: string;
  previousStop: string;
  nextStop: string;
  previousCheckpointCode: string;
  nextCheckpointCode: string;
} {
  // Prefer the ticket's own routeStops/coveredCheckpointCodes when present
  const stops =
    pass?.routeStops && pass.routeStops.length >= 2
      ? pass.routeStops
      : highway?.orderedStops
      ? (() => {
          const iFrom = highway.orderedStops.indexOf(checkpoint.fromAreaCode);
          const iTo = highway.orderedStops.indexOf(checkpoint.toAreaCode);
          if (iFrom !== -1 && iTo !== -1) {
            return iTo > iFrom ? highway.orderedStops : [...highway.orderedStops].reverse();
          }
          return [checkpoint.fromAreaCode, checkpoint.toAreaCode];
        })()
      : [checkpoint.fromAreaCode, checkpoint.toAreaCode];

  const firstStop = pass?.originAreaCode || stops[0] || checkpoint.fromAreaCode;
  const lastStop = pass?.destinationAreaCode || stops[stops.length - 1] || checkpoint.toAreaCode;

  const fromIdx = stops.indexOf(checkpoint.fromAreaCode);
  const toIdx = stops.indexOf(checkpoint.toAreaCode);

  const previousStop =
    fromIdx > 0 ? stops[fromIdx - 1] : `Origin (${firstStop})`;
  const nextStop =
    toIdx >= 0 && toIdx < stops.length - 1 ? stops[toIdx + 1] : `Final Stop (${lastStop})`;

  // Derive strictly the checkpoint immediately before and after this checkpoint
  const cpSeq =
    pass?.coveredCheckpointCodes && pass.coveredCheckpointCodes.includes(checkpoint.code)
      ? pass.coveredCheckpointCodes
      : highway
      ? (() => {
          const list: string[] = [];
          for (let i = 0; i < stops.length - 1; i++) {
            const match = highway.checkpoints.find(
              (c) => c.fromAreaCode === stops[i] && c.toAreaCode === stops[i + 1]
            );
            if (match) list.push(match.code);
          }
          return list;
        })()
      : [checkpoint.code];

  const cpIdx = cpSeq.indexOf(checkpoint.code);
  const fallbackPrevCp =
    cpIdx === -1 && highway
      ? (checkpoint.assumedTicketFrom
          ? highway.checkpoints.find((c) => c.code === checkpoint.assumedTicketFrom)
          : undefined) ||
        highway.checkpoints.find((c) => c.toAreaCode === checkpoint.fromAreaCode)
      : undefined;
  const fallbackNextCp =
    cpIdx === -1 && highway
      ? highway.checkpoints.find(
          (c) =>
            c.fromAreaCode === checkpoint.toAreaCode &&
            c.toAreaCode !== checkpoint.fromAreaCode
        )
      : undefined;

  const previousCheckpointCode =
    cpIdx > 0
      ? cpSeq[cpIdx - 1]
      : fallbackPrevCp
      ? fallbackPrevCp.code
      : 'None (Route Start)';
  const nextCheckpointCode =
    cpIdx >= 0 && cpIdx < cpSeq.length - 1
      ? cpSeq[cpIdx + 1]
      : fallbackNextCp
      ? fallbackNextCp.code
      : 'None (Last Checkpoint)';

  return {
    firstStop,
    lastStop,
    previousStop,
    nextStop,
    previousCheckpointCode,
    nextCheckpointCode,
  };
}

function laneMatchesTicket(
  pass: TransitPass,
  activeLane: HighwayLane,
  checkpoint: HighwayCheckpoint,
  citizen?: Citizen
): boolean {
  const passLaneCode = (pass.laneCode || 'STD').toUpperCase();
  const shiftLaneCode = activeLane.code.toUpperCase();

  if (passLaneCode === shiftLaneCode) return true;

  // Allow home-city free citizen on their last stop into home city to use Citizen Arrival Lane
  const isHomeArrival =
    Boolean(citizen) &&
    citizen!.homeAreaCode === checkpoint.toAreaCode &&
    (pass.destinationAreaCode === checkpoint.toAreaCode ||
      pass.homeCityExemptCheckpoints?.includes(checkpoint.code));
  if (isHomeArrival && activeLane.citizenHomeFree && passLaneCode === 'STD') {
    return true;
  }

  return false;
}

export function verifyAtCheckpoint(
  query: string,
  checkpoint: HighwayCheckpoint,
  activeLane: HighwayLane,
  highway: Highway | undefined,
  citizens: Citizen[],
  passes: TransitPass[],
  territories?: Territory[],
  options?: { assumeUpstreamHighwayTicket?: boolean }
): ScopedWorkerVerdict {
  const baseAdj = deriveAdjacentContext(checkpoint, highway, undefined);
  const gateStatus = getCheckpointGateStatus(checkpoint);
  const q = query.trim().toLowerCase();
  if (!q) {
    return {
      status: 'DENIED_NO_PASS',
      headline: 'Enter Ticket Number or Username',
      detail: 'Provide an exact ticket ID or traveler username.',
      travelerUsername: '—',
      passCode: '—',
      fromArea: checkpoint.fromAreaCode,
      toArea: checkpoint.toAreaCode,
      ...baseAdj,
      ticketLaneName: '—',
      activeLaneName: activeLane.name,
      paymentStatus: 'Unverified',
      postpaidFeeIon:
        gateStatus === 'FreeOpen'
          ? 0
          : checkpoint.segmentPriceIon + (activeLane.citizenHomeFree ? 0 : activeLane.surchargeIon),
      gateStatus,
    };
  }

  const directPass = passes.find((p) => p.docId.toLowerCase() === q);
  const citizen = directPass
    ? citizens.find((c) => c.docId === directPass.citizenDocId)
    : citizens.find(
        (c) =>
          c.username.toLowerCase() === q || c.docId.toLowerCase() === q
      );

  const travelerUsername =
    citizen?.username || directPass?.citizenUsername || query.trim();

  const isSpecialRootHere = isSpecialRootCityCitizen(
    checkpoint.toAreaCode,
    citizen,
    territories
  );
  const isHomeCityLastStop =
    Boolean(citizen) &&
    (citizen!.homeAreaCode === checkpoint.toAreaCode || isSpecialRootHere);
  const postpaidFeeIon =
    gateStatus === 'FreeOpen'
      ? 0
      : (isHomeCityLastStop ? 0 : checkpoint.segmentPriceIon) +
        (activeLane.citizenHomeFree ? 0 : activeLane.surchargeIon);

  // 1. Check City Entry Ban FIRST
  if (citizen && citizen.bannedCityCodes.includes(checkpoint.toAreaCode)) {
    const adj = deriveAdjacentContext(checkpoint, highway, directPass);
    return {
      status: 'DECLINED_BAN',
      headline: `DO NOT ALLOW — Entry Barred to ${checkpoint.toAreaCode}`,
      detail: `Traveler is restricted from entering ${checkpoint.toAreaCode}. Keep gate closed.`,
      travelerUsername,
      passCode: directPass?.docId || 'RESTRICTED',
      fromArea: checkpoint.fromAreaCode,
      toArea: checkpoint.toAreaCode,
      ...adj,
      ticketLaneName: directPass?.laneName || '—',
      activeLaneName: activeLane.name,
      paymentStatus: 'Restricted (City Ban)',
      postpaidFeeIon,
      matchedPass: directPass,
    };
  }

  const candidatePasses = directPass
    ? [directPass]
    : citizen
    ? passes.filter((p) => p.citizenDocId === citizen.docId)
    : passes.filter((p) => p.citizenUsername.toLowerCase() === q);

  // 2. Check Active Approved Prepaid Pass covering THIS checkpoint
  const coveringPrepaid = candidatePasses.filter(
    (p) =>
      p.kind === 'prepaid' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      (p.coveredCheckpointCodes?.includes(checkpoint.code) ||
        (p.originAreaCode === checkpoint.fromAreaCode &&
          p.destinationAreaCode === checkpoint.toAreaCode))
  );

  const validPrepaid = coveringPrepaid.find((p) =>
    laneMatchesTicket(p, activeLane, checkpoint, citizen)
  );

  if (validPrepaid) {
    const adj = deriveAdjacentContext(checkpoint, highway, validPrepaid);
    const isExemptHere =
      validPrepaid.homeCityExemptCheckpoints?.includes(checkpoint.code) ||
      (isHomeCityLastStop && validPrepaid.destinationAreaCode === checkpoint.toAreaCode);
    return {
      status: 'CLEAR_PREPAID',
      headline: 'ALLOW — Valid Paid Ticket for Checkpoint & Lane',
      detail: isExemptHere
        ? `Ticket includes ${checkpoint.code} (Home-city final stop free arrival) and matches ${activeLane.name}.`
        : `Paid ticket covers ${checkpoint.code} and matches ${activeLane.name}.`,
      travelerUsername,
      passCode: validPrepaid.docId,
      fromArea: checkpoint.fromAreaCode,
      toArea: checkpoint.toAreaCode,
      ...adj,
      ticketLaneName: validPrepaid.laneName || 'Standard Lane',
      activeLaneName: activeLane.name,
      paymentStatus: isExemptHere
        ? `Paid (${validPrepaid.paidCurrency}) · Last Stop Home Free`
        : `Paid (${validPrepaid.paidCurrency})`,
      postpaidFeeIon: 0,
      matchedPass: validPrepaid,
    };
  }

  // If they have a valid ticket for this checkpoint, but WRONG LANE -> explicit lane denial!
  if (coveringPrepaid.length > 0) {
    const wrongLanePass = coveringPrepaid[0];
    const adj = deriveAdjacentContext(checkpoint, highway, wrongLanePass);
    return {
      status: 'DENIED_WRONG_LANE',
      headline: `DO NOT ALLOW — Wrong Lane (Ticket is for ${wrongLanePass.laneName || 'Standard Lane'})`,
      detail: `Ticket ${wrongLanePass.docId} covers ${checkpoint.code}, but is NOT valid for ${activeLane.name}. Direct traveler to ${wrongLanePass.laneName || 'Standard Lane'}.`,
      travelerUsername,
      passCode: wrongLanePass.docId,
      fromArea: checkpoint.fromAreaCode,
      toArea: checkpoint.toAreaCode,
      ...adj,
      ticketLaneName: wrongLanePass.laneName || 'Standard Lane',
      activeLaneName: activeLane.name,
      paymentStatus: 'Lane Mismatch — Denied',
      postpaidFeeIon,
      matchedPass: wrongLanePass,
    };
  }

  // 3. Check Active Recurring Membership covering THIS checkpoint & lane
  const coveringMemberships = candidatePasses.filter(
    (p) =>
      p.kind === 'membership' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      (p.totalTickets ?? 0) > (p.ticketsUsed ?? 0) &&
      (p.coveredCheckpointCodes?.includes(checkpoint.code) ||
        (p.originAreaCode === checkpoint.fromAreaCode &&
          p.destinationAreaCode === checkpoint.toAreaCode))
  );

  const validMembership = coveringMemberships.find((p) =>
    laneMatchesTicket(p, activeLane, checkpoint, citizen)
  );

  if (validMembership) {
    const adj = deriveAdjacentContext(checkpoint, highway, validMembership);
    const remaining = (validMembership.totalTickets ?? 0) - (validMembership.ticketsUsed ?? 0);
    return {
      status: 'CLEAR_MEMBERSHIP',
      headline: 'ALLOW — Valid Recurring Membership',
      detail: `${remaining} scheduled tickets remaining on ${activeLane.name}. Click Redeem to open gate.`,
      travelerUsername,
      passCode: validMembership.docId,
      fromArea: checkpoint.fromAreaCode,
      toArea: checkpoint.toAreaCode,
      ...adj,
      ticketLaneName: validMembership.laneName || 'Standard Lane',
      activeLaneName: activeLane.name,
      paymentStatus: `Paid Membership (${remaining} left)`,
      postpaidFeeIon: 0,
      matchedPass: validMembership,
    };
  }

  if (coveringMemberships.length > 0) {
    const wrongLaneMb = coveringMemberships[0];
    const adj = deriveAdjacentContext(checkpoint, highway, wrongLaneMb);
    return {
      status: 'DENIED_WRONG_LANE',
      headline: `DO NOT ALLOW — Wrong Lane (Membership is for ${wrongLaneMb.laneName || 'Standard Lane'})`,
      detail: `Membership ${wrongLaneMb.docId} is not valid in ${activeLane.name}.`,
      travelerUsername,
      passCode: wrongLaneMb.docId,
      fromArea: checkpoint.fromAreaCode,
      toArea: checkpoint.toAreaCode,
      ...adj,
      ticketLaneName: wrongLaneMb.laneName || 'Standard Lane',
      activeLaneName: activeLane.name,
      paymentStatus: 'Lane Mismatch — Denied',
      postpaidFeeIon,
      matchedPass: wrongLaneMb,
    };
  }

  // 4. Home-City or Special-Area Root-City Free Basic Arrival (higher tiers still pay lane surcharge)
  if (
    isHomeCityLastStop &&
    (activeLane.citizenHomeFree || activeLane.surchargeIon === 0) &&
    !directPass
  ) {
    return {
      status: 'CLEAR_HOME_CITIZEN',
      headline: isSpecialRootHere
        ? `ALLOW BASIC ENTRY — Root City (${citizen!.homeAreaCode}) Exempt for ${checkpoint.toAreaCode}`
        : `ALLOW — Home Citizen Free Entry to ${checkpoint.toAreaCode}`,
      detail: isSpecialRootHere
        ? `${citizen!.username} lives in root city ${citizen!.homeAreaCode}. Basic entry into special area ${checkpoint.toAreaCode} is free (higher-tier lanes still charge only the tier surcharge).`
        : `${citizen!.username} is a registered citizen of ${citizen!.homeAreaCode}. Final checkpoint entering home city is free on ${activeLane.name} (leaving ${citizen!.homeAreaCode} still requires payment).`,
      travelerUsername,
      passCode: isSpecialRootHere
        ? `${citizen!.docId} (ROOT-CITY)`
        : `${citizen!.docId} (HOME)`,
      fromArea: checkpoint.fromAreaCode,
      toArea: checkpoint.toAreaCode,
      firstStop: checkpoint.fromAreaCode,
      lastStop: checkpoint.toAreaCode,
      previousStop: baseAdj.previousStop,
      nextStop: `Final Stop (${checkpoint.toAreaCode} ${isSpecialRootHere ? 'Basic Free' : 'Home'})`,
      previousCheckpointCode: baseAdj.previousCheckpointCode,
      nextCheckpointCode: isSpecialRootHere ? 'Special Area Entry' : 'None (Home Arrival)',
      ticketLaneName: activeLane.name,
      activeLaneName: activeLane.name,
      paymentStatus: isSpecialRootHere
        ? 'Root City Basic Entry — Free (0 ION)'
        : 'Home City Citizen — Free (0 ION)',
      postpaidFeeIon: 0,
    };
  }

  // 4.5 Free Open Connector (e.g. MC-02 ↔ MC-02-RC): always free & open once ban check passes
  if (gateStatus === 'FreeOpen') {
    const adj = deriveAdjacentContext(checkpoint, highway, directPass);
    return {
      status: 'CLEAR_FREE_OPEN',
      headline: `ALLOW — Free Open Connector (${checkpoint.code})`,
      detail: `${checkpoint.fromAreaCode} → ${checkpoint.toAreaCode} is a Free Open Gate (0 ION). Log entry anytime to record city arrival.`,
      travelerUsername,
      passCode: directPass?.docId || (citizen ? `${citizen.docId} (FREE-OPEN)` : 'FREE-OPEN-0ION'),
      fromArea: checkpoint.fromAreaCode,
      toArea: checkpoint.toAreaCode,
      ...adj,
      ticketLaneName: 'Free Open Connector',
      activeLaneName: activeLane.name,
      paymentStatus: 'Free Open Link — 0 ION',
      postpaidFeeIon: 0,
      gateStatus,
      matchedPass: directPass,
    };
  }

  // 5. Active Approved Postpaid Account (travel anywhere, pay later — works on any lane & bills checkpoint + lane surcharge)
  const validPostpaid = candidatePasses.find(
    (p) =>
      p.kind === 'postpaid' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved'
  );

  if (validPostpaid) {
    const unpaid = (validPostpaid.trips || [])
      .filter((t) => !t.settled)
      .reduce((s, t) => s + t.feeIon, 0);
    const limit = validPostpaid.creditLimitIon ?? 5000;
    if (unpaid + postpaidFeeIon <= limit) {
      return {
        status: 'CLEAR_POSTPAID',
        headline: 'ALLOW — Postpaid Account Authorized',
        detail: `Log passage to bill ${postpaidFeeIon} ION (${activeLane.name}) to traveler's Postpaid tab.`,
        travelerUsername,
        passCode: validPostpaid.docId,
        fromArea: checkpoint.fromAreaCode,
        toArea: checkpoint.toAreaCode,
        ...baseAdj,
        ticketLaneName: `Postpaid (${activeLane.name})`,
        activeLaneName: activeLane.name,
        paymentStatus:
          postpaidFeeIon === 0
            ? 'Postpaid · Home Arrival (0 ION)'
            : `Postpaid (+${postpaidFeeIon} ION)`,
        postpaidFeeIon,
        gateStatus,
        matchedPass: validPostpaid,
      };
    }
    return {
      status: 'DENIED_NO_PASS',
      headline: 'DO NOT ALLOW — Postpaid Credit Limit Reached',
      detail: 'Traveler must settle unpaid Postpaid tab before passing.',
      travelerUsername,
      passCode: validPostpaid.docId,
      fromArea: checkpoint.fromAreaCode,
      toArea: checkpoint.toAreaCode,
      ...baseAdj,
      ticketLaneName: 'Postpaid',
      activeLaneName: activeLane.name,
      paymentStatus: 'Limit Exceeded — Denied',
      postpaidFeeIon,
      gateStatus,
      matchedPass: validPostpaid,
    };
  }

  // 5.5 Off / Open Gate checkpoint ("being on that highway means you had a ticket"):
  // Allow logging if they hold any active highway pass/membership on this corridor OR if open-gate assumed highway ticket mode is used.
  if (gateStatus === 'OffOpen') {
    const hwCpCodes = new Set((highway?.checkpoints || []).map((c) => c.code));
    const anyHighwayPass = candidatePasses.find(
      (p) =>
        (p.kind === 'prepaid' || p.kind === 'membership') &&
        p.status === 'Active' &&
        p.approvalStatus === 'Approved' &&
        (p.mode === 'highway' || p.mode === 'all') &&
        ((p.coveredCheckpointCodes || []).some((code) => hwCpCodes.has(code)) ||
          (p.routeStops || []).includes(checkpoint.toAreaCode) ||
          (p.routeStops || []).includes(checkpoint.fromAreaCode))
    );

    if (anyHighwayPass || options?.assumeUpstreamHighwayTicket) {
      const adj = deriveAdjacentContext(checkpoint, highway, anyHighwayPass || directPass);
      const upstreamRef = checkpoint.assumedTicketFrom || 'Upstream Gate';
      return {
        status: 'CLEAR_OPEN_GATE',
        headline: anyHighwayPass
          ? `ALLOW OPEN GATE — Active Corridor Pass (${anyHighwayPass.docId})`
          : `ALLOW OPEN GATE — Highway Ticket Assumed (${upstreamRef})`,
        detail: anyHighwayPass
          ? `${checkpoint.code} is OFF / Gate Open. Traveler holds corridor pass ${anyHighwayPass.docId}; safe to log open-gate passage.`
          : `${checkpoint.code} is OFF / Gate Open because being on ${highway?.code || 'this highway'} already assumes valid entry ticket clearance at ${upstreamRef}.`,
        travelerUsername,
        passCode:
          anyHighwayPass?.docId ||
          (checkpoint.assumedTicketFrom ? `ASSUMED (${checkpoint.assumedTicketFrom})` : 'HW-OPEN-GATE'),
        fromArea: checkpoint.fromAreaCode,
        toArea: checkpoint.toAreaCode,
        ...adj,
        ticketLaneName: anyHighwayPass?.laneName || 'Open Gate Corridor',
        activeLaneName: activeLane.name,
        paymentStatus: anyHighwayPass
          ? `Corridor Pass (${anyHighwayPass.docId})`
          : `Gate Off / Open (${upstreamRef} Assumed)`,
        postpaidFeeIon: 0,
        gateStatus,
        matchedPass: anyHighwayPass,
      };
    }
  }

  // If directPass exists but does NOT cover this checkpoint or is Pending/Unpaid
  if (directPass) {
    const adj = deriveAdjacentContext(checkpoint, highway, directPass);
    const notApproved = directPass.status !== 'Active' || directPass.approvalStatus !== 'Approved';
    return {
      status: 'DENIED_NO_PASS',
      headline: notApproved
        ? `DO NOT ALLOW — Ticket ${directPass.status} (Not Paid / Active)`
        : `DO NOT ALLOW — Ticket Does Not Cover Checkpoint ${checkpoint.code}`,
      detail: notApproved
        ? `Ticket ${directPass.docId} is ${directPass.approvalStatus.replace(/_/g, ' ')} and cannot be used.`
        : `Ticket ${directPass.docId} (${directPass.originAreaCode} → ${directPass.destinationAreaCode}) does not include ${checkpoint.code}.`,
      travelerUsername,
      passCode: directPass.docId,
      fromArea: checkpoint.fromAreaCode,
      toArea: checkpoint.toAreaCode,
      ...adj,
      ticketLaneName: directPass.laneName || 'Standard Lane',
      activeLaneName: activeLane.name,
      paymentStatus: notApproved ? 'Unpaid / Pending' : 'Checkpoint Not Covered',
      postpaidFeeIon,
      gateStatus,
      matchedPass: directPass,
    };
  }

  return {
    status: 'DENIED_NO_PASS',
    headline:
      gateStatus === 'OffOpen'
        ? `OFF / OPEN GATE — No Pass Listed (Can Log Assumed Ticket)`
        : 'DO NOT ALLOW — No Paid Ticket for This Checkpoint',
    detail:
      gateStatus === 'OffOpen'
        ? `${checkpoint.code} gate is open. No prepaid/postpaid pass matched "${query.trim()}", or use Assumed Highway Ticket log if traveler entered upstream at ${checkpoint.assumedTicketFrom || 'an active highway gate'}.`
        : `No active paid ticket, membership, or postpaid account found covering ${checkpoint.code} on ${activeLane.name}.`,
    travelerUsername,
    passCode: 'NONE',
    fromArea: checkpoint.fromAreaCode,
    toArea: checkpoint.toAreaCode,
    ...baseAdj,
    ticketLaneName: '—',
    activeLaneName: activeLane.name,
    paymentStatus: gateStatus === 'OffOpen' ? 'Open Gate · Assumed Available' : 'Not Paying — Denied',
    postpaidFeeIon,
    gateStatus,
  };
}

export function verifyAtStation(
  query: string,
  station: Station,
  railLines: RailLine[],
  citizens: Citizen[],
  passes: TransitPass[],
  territories?: Territory[],
  tierConfigs?: TierConfig[]
): ScopedWorkerVerdict {
  const servingLines = railLines.filter((l) => l.stationIds.includes(station.id));
  const servingLineIds = new Set(servingLines.map((l) => l.id));
  const rawLowestFare =
    servingLines
      .flatMap((l) => l.entryTierPrices.map((e) => e.priceIon))
      .sort((a, b) => a - b)[0] ?? 15;
  const basicRailFee =
    tierConfigs?.find((t) => t.tier === 'Inter-District')?.basePriceIon ?? 5;

  const q = query.trim().toLowerCase();
  const baseVerdict = {
    fromArea: station.areaCode,
    toArea: station.code,
    firstStop: station.areaCode,
    lastStop: station.areaCode,
    previousStop: `Station ${station.code}`,
    nextStop: servingLines.map((l) => l.code).join(', ') || 'No active lines',
    previousCheckpointCode: station.areaCode,
    nextCheckpointCode: servingLines[0]?.code || 'Platform',
    ticketLaneName: 'Rail Platform',
    activeLaneName: `${station.name} (${station.code})`,
    postpaidFeeIon: rawLowestFare,
  };

  if (!q) {
    return {
      status: 'DENIED_NO_PASS',
      headline: 'Enter Ticket Number or Username',
      detail: 'Provide an exact train ticket ID (TR-/IC-/MB-/PP-) or traveler username.',
      travelerUsername: '—',
      passCode: '—',
      ...baseVerdict,
      paymentStatus: 'Unverified',
    };
  }

  const directPass = passes.find((p) => p.docId.toLowerCase() === q);
  const citizen = directPass
    ? citizens.find((c) => c.docId === directPass.citizenDocId)
    : citizens.find((c) => c.username.toLowerCase() === q || c.docId.toLowerCase() === q);

  const travelerUsername = citizen?.username || directPass?.citizenUsername || query.trim();

  const isSpecialRootHere = isSpecialRootCityCitizen(
    station.areaCode,
    citizen,
    territories
  );
  const lowestFare = isSpecialRootHere
    ? servingLines.some((l) => l.tier === 'Inter-District')
      ? 0
      : Math.max(0, rawLowestFare - basicRailFee)
    : rawLowestFare;
  baseVerdict.postpaidFeeIon = lowestFare;

  if (citizen && citizen.bannedCityCodes.includes(station.areaCode)) {
    return {
      status: 'DECLINED_BAN',
      headline: `DO NOT ALLOW — Entry Barred to ${station.areaCode}`,
      detail: `Traveler is restricted from ${station.areaCode}. Deny platform boarding at ${station.code}.`,
      travelerUsername,
      passCode: directPass?.docId || 'RESTRICTED',
      ...baseVerdict,
      paymentStatus: 'Restricted (City Ban)',
      matchedPass: directPass,
    };
  }

  const candidatePasses = directPass
    ? [directPass]
    : citizen
    ? passes.filter((p) => p.citizenDocId === citizen.docId)
    : passes.filter((p) => p.citizenUsername.toLowerCase() === q);

  const coversStation = (p: TransitPass) =>
    (p.mode === 'train' || p.mode === 'all') &&
    ((p.coveredLineIds || []).some((id) => servingLineIds.has(id)) ||
      (p.routeStops || []).includes(station.areaCode) ||
      p.originAreaCode === station.areaCode ||
      p.destinationAreaCode === station.areaCode);

  const validPrepaid = candidatePasses.find(
    (p) =>
      p.kind === 'prepaid' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      coversStation(p)
  );

  if (validPrepaid) {
    return {
      status: 'CLEAR_PREPAID',
      headline: `ALLOW BOARDING — Valid Train Ticket at ${station.code}`,
      detail: `Active rail pass covers ${validPrepaid.originAreaCode} → ${validPrepaid.destinationAreaCode} (${validPrepaid.tier || 'Rail'}).`,
      travelerUsername,
      passCode: validPrepaid.docId,
      ...baseVerdict,
      fromArea: validPrepaid.originAreaCode || station.areaCode,
      toArea: validPrepaid.destinationAreaCode || station.areaCode,
      firstStop: validPrepaid.originAreaCode || station.areaCode,
      lastStop: validPrepaid.destinationAreaCode || station.areaCode,
      ticketLaneName: validPrepaid.tier || 'Train Pass',
      paymentStatus: `Paid (${validPrepaid.paidCurrency})`,
      postpaidFeeIon: 0,
      matchedPass: validPrepaid,
    };
  }

  const validMembership = candidatePasses.find(
    (p) =>
      p.kind === 'membership' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      (p.totalTickets ?? 0) > (p.ticketsUsed ?? 0) &&
      coversStation(p)
  );

  if (validMembership) {
    const remaining = (validMembership.totalTickets ?? 0) - (validMembership.ticketsUsed ?? 0);
    return {
      status: 'CLEAR_MEMBERSHIP',
      headline: `ALLOW BOARDING — Valid Train Membership`,
      detail: `${remaining} scheduled rail tickets remaining. Click Redeem to open turnstile.`,
      travelerUsername,
      passCode: validMembership.docId,
      ...baseVerdict,
      fromArea: validMembership.originAreaCode || station.areaCode,
      toArea: validMembership.destinationAreaCode || station.areaCode,
      firstStop: validMembership.originAreaCode || station.areaCode,
      lastStop: validMembership.destinationAreaCode || station.areaCode,
      ticketLaneName: 'Recurring Rail Membership',
      paymentStatus: `Paid Membership (${remaining} left)`,
      postpaidFeeIon: 0,
      matchedPass: validMembership,
    };
  }

  if (isSpecialRootHere && lowestFare === 0 && !directPass) {
    return {
      status: 'CLEAR_HOME_CITIZEN',
      headline: `ALLOW BASIC ENTRY — Root City (${citizen!.homeAreaCode}) Exempt for ${station.areaCode}`,
      detail: `${citizen!.username} lives in root city ${citizen!.homeAreaCode}. Basic rail entry at ${station.code} (${station.areaCode}) is free; higher-tier lines charge only the tier upgrade.`,
      travelerUsername,
      passCode: `${citizen!.docId} (ROOT-CITY)`,
      ...baseVerdict,
      firstStop: `Root City (${citizen!.homeAreaCode})`,
      lastStop: station.areaCode,
      ticketLaneName: 'Root City Basic Rail',
      paymentStatus: 'Root City Basic Entry — Free (0 ION)',
      postpaidFeeIon: 0,
    };
  }

  const validPostpaid = candidatePasses.find(
    (p) => p.kind === 'postpaid' && p.status === 'Active' && p.approvalStatus === 'Approved'
  );

  if (validPostpaid) {
    const unpaid = (validPostpaid.trips || [])
      .filter((t) => !t.settled)
      .reduce((s, t) => s + t.feeIon, 0);
    const limit = validPostpaid.creditLimitIon ?? 5000;
    if (unpaid + lowestFare <= limit) {
      return {
        status: 'CLEAR_POSTPAID',
        headline: 'ALLOW BOARDING — Postpaid Rail Account Authorized',
        detail: `Log station boarding at ${station.code} to bill ${lowestFare} ION to traveler's Postpaid tab.`,
        travelerUsername,
        passCode: validPostpaid.docId,
        ...baseVerdict,
        ticketLaneName: 'Postpaid Rail',
        paymentStatus: `Postpaid (+${lowestFare} ION)`,
        matchedPass: validPostpaid,
      };
    }
    return {
      status: 'DENIED_NO_PASS',
      headline: 'DO NOT ALLOW — Postpaid Credit Limit Reached',
      detail: 'Traveler must settle unpaid Postpaid tab before boarding.',
      travelerUsername,
      passCode: validPostpaid.docId,
      ...baseVerdict,
      ticketLaneName: 'Postpaid',
      paymentStatus: 'Limit Exceeded — Denied',
      matchedPass: validPostpaid,
    };
  }

  if (directPass) {
    const notApproved = directPass.status !== 'Active' || directPass.approvalStatus !== 'Approved';
    return {
      status: 'DENIED_NO_PASS',
      headline: notApproved
        ? `DO NOT ALLOW — Ticket ${directPass.status} (Not Active)`
        : `DO NOT ALLOW — Ticket Not Valid at Station ${station.code}`,
      detail: notApproved
        ? `Ticket ${directPass.docId} is ${directPass.approvalStatus.replace(/_/g, ' ')}.`
        : `Ticket ${directPass.docId} does not cover rail lines serving ${station.code}.`,
      travelerUsername,
      passCode: directPass.docId,
      ...baseVerdict,
      firstStop: directPass.originAreaCode || station.areaCode,
      lastStop: directPass.destinationAreaCode || station.areaCode,
      paymentStatus: notApproved ? 'Unpaid / Pending' : 'Station Not Covered',
      matchedPass: directPass,
    };
  }

  return {
    status: 'DENIED_NO_PASS',
    headline: `DO NOT ALLOW — No Valid Rail Ticket for ${station.code}`,
    detail: `No active train pass, rail membership, or postpaid account found for station ${station.code}.`,
    travelerUsername,
    passCode: 'NONE',
    ...baseVerdict,
    paymentStatus: 'Not Paying — Denied',
  };
}

export function verifyCityEntry(
  query: string,
  areaCode: string,
  areaName: string,
  citizens: Citizen[],
  passes: TransitPass[],
  territories?: Territory[]
): ScopedWorkerVerdict {
  const entryFeeIon = 10;
  const q = query.trim().toLowerCase();
  const baseVerdict = {
    fromArea: 'Border Gate',
    toArea: areaCode,
    firstStop: 'Outside Border',
    lastStop: areaCode,
    previousStop: 'City Border Approach',
    nextStop: `${areaCode} (${areaName})`,
    previousCheckpointCode: 'Border Approach',
    nextCheckpointCode: `${areaCode} Entry`,
    ticketLaneName: 'City Entry Gate',
    activeLaneName: `${areaCode} — ${areaName}`,
    postpaidFeeIon: entryFeeIon,
  };

  if (!q) {
    return {
      status: 'DENIED_NO_PASS',
      headline: 'Enter Citizen Username, CZ ID, or Ticket Number',
      detail: `Verify city entry clearance and ban status for ${areaCode}.`,
      travelerUsername: '—',
      passCode: '—',
      ...baseVerdict,
      paymentStatus: 'Unverified',
    };
  }

  const directPass = passes.find((p) => p.docId.toLowerCase() === q);
  const citizen = directPass
    ? citizens.find((c) => c.docId === directPass.citizenDocId)
    : citizens.find((c) => c.username.toLowerCase() === q || c.docId.toLowerCase() === q);

  const travelerUsername = citizen?.username || directPass?.citizenUsername || query.trim();

  // 1. City Entry Ban check FIRST
  if (citizen && citizen.bannedCityCodes.includes(areaCode)) {
    return {
      status: 'DECLINED_BAN',
      headline: `DO NOT ALLOW — Barred From Entering ${areaCode}`,
      detail: `${citizen.username} (${citizen.docId}) has an active City Entry Ban for ${areaCode}. Refuse entry immediately.`,
      travelerUsername,
      passCode: directPass?.docId || citizen.docId,
      ...baseVerdict,
      paymentStatus: 'Restricted (City Entry Ban)',
      matchedPass: directPass,
    };
  }

  // 2. Registered Resident or Special-Area Root-City Citizen Free Basic Entry
  const isSpecialRootHere = isSpecialRootCityCitizen(areaCode, citizen, territories);
  if (citizen && (citizen.homeAreaCode === areaCode || isSpecialRootHere) && !directPass) {
    return {
      status: 'CLEAR_HOME_CITIZEN',
      headline: isSpecialRootHere
        ? `ALLOW BASIC ENTRY — Root City (${citizen.homeAreaCode}) Citizen for ${areaCode}`
        : `ALLOW ENTRY — Home Resident of ${areaCode}`,
      detail: isSpecialRootHere
        ? `${citizen.username} (${citizen.docId}) lives in root city ${citizen.homeAreaCode}. Basic entry into special area ${areaCode} is free; higher-tier lanes/trains still charge extra tier fees.`
        : `${citizen.username} (${citizen.docId}) is a registered resident of ${areaCode} in ${citizen.standing}. Free city entry.`,
      travelerUsername,
      passCode: isSpecialRootHere ? `${citizen.docId} (ROOT-CITY)` : `${citizen.docId} (RESIDENT)`,
      ...baseVerdict,
      firstStop: isSpecialRootHere ? `Root City (${citizen.homeAreaCode})` : 'Home Return',
      lastStop: areaCode,
      ticketLaneName: isSpecialRootHere ? 'Root City Basic Entry' : 'Resident Entry',
      paymentStatus: isSpecialRootHere
        ? 'Root City Basic Entry — Free (0 ION)'
        : 'City Resident — Free (0 ION)',
      postpaidFeeIon: 0,
    };
  }

  const candidatePasses = directPass
    ? [directPass]
    : citizen
    ? passes.filter((p) => p.citizenDocId === citizen.docId)
    : passes.filter((p) => p.citizenUsername.toLowerCase() === q);

  const coversCity = (p: TransitPass) =>
    p.destinationAreaCode === areaCode ||
    (p.routeStops || []).includes(areaCode) ||
    p.originAreaCode === areaCode;

  // 3. Active Approved Prepaid Ticket covering this City
  const validPrepaid = candidatePasses.find(
    (p) =>
      p.kind === 'prepaid' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      coversCity(p)
  );

  if (validPrepaid) {
    return {
      status: 'CLEAR_PREPAID',
      headline: `ALLOW ENTRY — Valid Pass Into ${areaCode}`,
      detail: `Active ${validPrepaid.mode === 'train' ? 'Rail' : 'Highway'} pass ${validPrepaid.docId} authorizes entry into ${areaCode}.`,
      travelerUsername,
      passCode: validPrepaid.docId,
      ...baseVerdict,
      fromArea: validPrepaid.originAreaCode || 'Border Gate',
      toArea: areaCode,
      firstStop: validPrepaid.originAreaCode || 'Border Gate',
      lastStop: validPrepaid.destinationAreaCode || areaCode,
      ticketLaneName: validPrepaid.laneName || validPrepaid.tier || 'Entry Pass',
      paymentStatus: `Paid (${validPrepaid.paidCurrency})`,
      postpaidFeeIon: 0,
      matchedPass: validPrepaid,
    };
  }

  // 4. Active Recurring Membership covering this City
  const validMembership = candidatePasses.find(
    (p) =>
      p.kind === 'membership' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      (p.totalTickets ?? 0) > (p.ticketsUsed ?? 0) &&
      coversCity(p)
  );

  if (validMembership) {
    const remaining = (validMembership.totalTickets ?? 0) - (validMembership.ticketsUsed ?? 0);
    return {
      status: 'CLEAR_MEMBERSHIP',
      headline: `ALLOW ENTRY — Valid Membership for ${areaCode}`,
      detail: `${remaining} scheduled tickets remaining on ${validMembership.docId}.`,
      travelerUsername,
      passCode: validMembership.docId,
      ...baseVerdict,
      fromArea: validMembership.originAreaCode || 'Border Gate',
      toArea: areaCode,
      firstStop: validMembership.originAreaCode || 'Border Gate',
      lastStop: validMembership.destinationAreaCode || areaCode,
      ticketLaneName: 'Membership Entry',
      paymentStatus: `Paid Membership (${remaining} left)`,
      postpaidFeeIon: 0,
      matchedPass: validMembership,
    };
  }

  // 5. Active Postpaid Account
  const validPostpaid = candidatePasses.find(
    (p) => p.kind === 'postpaid' && p.status === 'Active' && p.approvalStatus === 'Approved'
  );

  if (validPostpaid) {
    const unpaid = (validPostpaid.trips || [])
      .filter((t) => !t.settled)
      .reduce((s, t) => s + t.feeIon, 0);
    const limit = validPostpaid.creditLimitIon ?? 5000;
    if (unpaid + entryFeeIon <= limit) {
      return {
        status: 'CLEAR_POSTPAID',
        headline: `ALLOW ENTRY — Postpaid City Entry Authorized`,
        detail: `Log city entry at ${areaCode} to bill ${entryFeeIon} ION to traveler's Postpaid tab.`,
        travelerUsername,
        passCode: validPostpaid.docId,
        ...baseVerdict,
        ticketLaneName: 'Postpaid Entry',
        paymentStatus: `Postpaid (+${entryFeeIon} ION)`,
        matchedPass: validPostpaid,
      };
    }
    return {
      status: 'DENIED_NO_PASS',
      headline: 'DO NOT ALLOW — Postpaid Credit Limit Reached',
      detail: 'Traveler must settle unpaid Postpaid balance before entering city.',
      travelerUsername,
      passCode: validPostpaid.docId,
      ...baseVerdict,
      ticketLaneName: 'Postpaid',
      paymentStatus: 'Limit Exceeded — Denied',
      matchedPass: validPostpaid,
    };
  }

  return {
    status: 'DENIED_NO_PASS',
    headline: `DO NOT ALLOW — No Entry Clearance for ${areaCode}`,
    detail: citizen
      ? `${citizen.username} (Home: ${citizen.homeAreaCode}) has no active pass, membership, or postpaid account authorizing entry into ${areaCode}.`
      : `No registered citizen or active pass found authorizing entry into ${areaCode}.`,
    travelerUsername,
    passCode: directPass?.docId || citizen?.docId || 'NONE',
    ...baseVerdict,
    paymentStatus: 'No Entry Clearance — Denied',
  };
}
