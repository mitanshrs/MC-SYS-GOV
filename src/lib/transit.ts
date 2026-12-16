import {
  CheckpointGateStatus,
  Citizen,
  DiscountConfig,
  FinanceRecord,
  Highway,
  HighwayCheckpoint,
  HighwayLane,
  NetworkTier,
  PostpaidTrip,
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
  bypassCharged: boolean;
  isOffPathBypassClaim?: boolean;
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
  bypassChargeEnabledByDefault: boolean;
  bypassChargedTotalIon: number;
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

function isCheckpointOnCorridorSpan(
  cp: HighwayCheckpoint,
  originArea: string,
  destinationArea: string,
  orderedStops: string[] | undefined,
  visitedSet: Set<string>
): boolean {
  if (orderedStops && orderedStops.length >= 2) {
    const oIdx = orderedStops.indexOf(originArea);
    const dIdx = orderedStops.indexOf(destinationArea);
    const fIdx = orderedStops.indexOf(cp.fromAreaCode);
    const tIdx = orderedStops.indexOf(cp.toAreaCode);
    if (oIdx !== -1 && dIdx !== -1 && fIdx !== -1 && tIdx !== -1 && oIdx !== dIdx) {
      if (oIdx < dIdx) {
        return oIdx <= fIdx && fIdx < tIdx && tIdx <= dIdx;
      }
      return oIdx >= fIdx && fIdx > tIdx && tIdx >= dIdx;
    }
  }
  return (
    visitedSet.has(cp.fromAreaCode) &&
    visitedSet.has(cp.toAreaCode)
  ) || (cp.toAreaCode === destinationArea && cp.fromAreaCode !== originArea && visitedSet.has(cp.toAreaCode));
}

function buildHighwaySegments(
  checkpoints: HighwayCheckpoint[],
  offPathBypassedCheckpoints: HighwayCheckpoint[],
  lane: HighwayLane,
  destinationArea: string,
  citizen?: Citizen,
  territories?: Territory[],
  originArea?: string,
  chargeBypassedOverride?: boolean
): {
  segments: HighwayRouteSegment[];
  homeCityExemptCheckpoints: string[];
  openGateCheckpointCodes: string[];
  bypassChargeEnabledByDefault: boolean;
  bypassChargedTotalIon: number;
  totalIon: number;
} {
  const homeCityExemptCheckpoints: string[] = [];
  const openGateCheckpointCodes: string[] = [];
  let bypassChargeEnabledByDefault = false;

  const segments: HighwayRouteSegment[] = checkpoints.map((cp, idx) => {
    const gateStatus = getCheckpointGateStatus(cp);
    const isFreeConnector = gateStatus === 'FreeOpen';
    const isOffOpen = gateStatus === 'OffOpen';
    const bypassedForOrigin = isCheckpointBypassedForOrigin(cp, originArea);
    const cpDefaultCharge = cp.chargeWhenBypassed ?? true;
    if (bypassedForOrigin && !isFreeConnector && cpDefaultCharge) {
      bypassChargeEnabledByDefault = true;
    }
    const shouldChargeBypass =
      chargeBypassedOverride !== undefined ? chargeBypassedOverride : cpDefaultCharge;
    const bypassCharged = bypassedForOrigin && !isFreeConnector && shouldChargeBypass;

    if (isFreeConnector || isOffOpen) {
      openGateCheckpointCodes.push(cp.code);
    }

    const isLastStopIntoExemptArea =
      !isFreeConnector &&
      (!bypassedForOrigin || bypassCharged) &&
      Boolean(citizen) &&
      idx === checkpoints.length - 1 &&
      cp.toAreaCode === destinationArea &&
      isBasicEntryExempt(cp.toAreaCode, citizen, territories);

    if (isLastStopIntoExemptArea) {
      homeCityExemptCheckpoints.push(cp.code);
    }

    let basePriceIon = cp.segmentPriceIon;
    let laneSurchargeIon = lane.citizenHomeFree ? 0 : Math.max(0, lane.surchargeIon || 0);

    if (isFreeConnector || (bypassedForOrigin && !bypassCharged)) {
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
      bypassCharged,
      isOffPathBypassClaim: false,
      isFreeConnector,
      assumedTicketFrom: cp.assumedTicketFrom,
    };
  });

  // Append off-path bypassed corridor checkpoints (e.g. MC-01-02 when taking MC-03-02 from MC-03 to MC-02)
  for (const cp of offPathBypassedCheckpoints) {
    const gateStatus = getCheckpointGateStatus(cp);
    const isFreeConnector = gateStatus === 'FreeOpen';
    const cpDefaultCharge = cp.chargeWhenBypassed ?? true;
    if (!isFreeConnector && cpDefaultCharge) {
      bypassChargeEnabledByDefault = true;
    }
    const shouldChargeBypass =
      chargeBypassedOverride !== undefined ? chargeBypassedOverride : cpDefaultCharge;
    const bypassCharged = !isFreeConnector && shouldChargeBypass;

    const isLastStopIntoExemptArea =
      !isFreeConnector &&
      bypassCharged &&
      Boolean(citizen) &&
      cp.toAreaCode === destinationArea &&
      isBasicEntryExempt(cp.toAreaCode, citizen, territories);

    if (isLastStopIntoExemptArea && !homeCityExemptCheckpoints.includes(cp.code)) {
      homeCityExemptCheckpoints.push(cp.code);
    }

    const basePriceIon =
      isFreeConnector || !bypassCharged || isLastStopIntoExemptArea
        ? 0
        : Math.max(0, cp.segmentPriceIon);
    const laneSurchargeIon = 0; // Lane surcharge already accounted on main corridor gate(s)
    const effectivePriceIon = basePriceIon + laneSurchargeIon;

    segments.push({
      checkpoint: cp,
      basePriceIon,
      laneSurchargeIon,
      homeCityExempt: isLastStopIntoExemptArea,
      effectivePriceIon,
      gateStatus,
      bypassedForOrigin: true,
      bypassCharged,
      isOffPathBypassClaim: true,
      isFreeConnector,
      assumedTicketFrom: cp.assumedTicketFrom,
    });
  }

  const bypassChargedTotalIon = segments
    .filter((s) => s.bypassCharged)
    .reduce((sum, s) => sum + s.effectivePriceIon, 0);
  const totalIon = segments.reduce((sum, seg) => sum + seg.effectivePriceIon, 0);
  return {
    segments,
    homeCityExemptCheckpoints,
    openGateCheckpointCodes,
    bypassChargeEnabledByDefault,
    bypassChargedTotalIon,
    totalIon,
  };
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
  territories?: Territory[],
  options?: { chargeBypassedCheckpoints?: boolean }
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
    bypassChargeEnabledByDefault: true,
    bypassChargedTotalIon: 0,
    totalIon: 0,
    visitedAreas: [],
    includesIntercity: false,
    blockedByCities: [],
  };
  if (!originArea || !destinationArea || originArea === destinationArea) return empty;

  const computeBypassedOtherCheckpoints = (
    pool: HighwayCheckpoint[],
    chosen: HighwayCheckpoint[],
    visitedAreas: string[],
    orderedStops?: string[]
  ): HighwayCheckpoint[] => {
    const chosenCodes = new Set(chosen.map((c) => c.code));
    const visitedSet = new Set(visitedAreas);
    return pool.filter(
      (cp) =>
        !chosenCodes.has(cp.code) &&
        isCheckpointBypassedForOrigin(cp, originArea) &&
        isCheckpointOnCorridorSpan(cp, originArea, destinationArea, orderedStops, visitedSet)
    );
  };

  // 1. Direct corridor search within each single highway (supports trunk shortcuts, OffOpen gates, FreeOpen links & bypassed spurs)
  for (const hw of highways) {
    const path = findShortestCheckpointPath(originArea, destinationArea, hw.checkpoints);
    if (!path || path.length === 0) continue;

    const visitedAreas = [originArea, ...path.map((c) => c.toAreaCode)];
    const hwLanes = getHighwayLanes(hw);
    const selectedLane =
      hwLanes.find((l) => l.code === laneCode) || hwLanes[0] || fallbackLane;
    const offPathBypassed = computeBypassedOtherCheckpoints(
      hw.checkpoints,
      path,
      visitedAreas,
      hw.orderedStops
    );
    const {
      segments,
      homeCityExemptCheckpoints,
      openGateCheckpointCodes,
      bypassChargeEnabledByDefault,
      bypassChargedTotalIon,
      totalIon,
    } = buildHighwaySegments(
      path,
      offPathBypassed,
      selectedLane,
      destinationArea,
      citizen,
      territories,
      originArea,
      options?.chargeBypassedCheckpoints
    );
    const bypassedCheckpointCodes = Array.from(
      new Set(segments.filter((s) => s.bypassedForOrigin).map((s) => s.checkpoint.code))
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
      bypassChargeEnabledByDefault,
      bypassChargedTotalIon,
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
    const offPathBypassed = computeBypassedOtherCheckpoints(
      allCps,
      crossPath,
      visitedAreas,
      undefined
    );
    const {
      segments,
      homeCityExemptCheckpoints,
      openGateCheckpointCodes,
      bypassChargeEnabledByDefault,
      bypassChargedTotalIon,
      totalIon,
    } = buildHighwaySegments(
      crossPath,
      offPathBypassed,
      selectedLane,
      destinationArea,
      citizen,
      territories,
      originArea,
      options?.chargeBypassedCheckpoints
    );
    const bypassedCheckpointCodes = Array.from(
      new Set(segments.filter((s) => s.bypassedForOrigin).map((s) => s.checkpoint.code))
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
      bypassChargeEnabledByDefault,
      bypassChargedTotalIon,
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

export interface PassClaimEvent {
  checkpointCode: string;
  timestamp: string;
  kind: 'Direct' | 'Bypass' | 'OpenGate' | 'Station' | 'CityEntry';
  fromArea: string;
  toArea: string;
  workerMark: string;
  detail: string;
}

export interface PassUsageSummary {
  isUsed: boolean;
  usedCount: number;
  claimedCheckpoints: string[];
  directClaimedCheckpoints: string[];
  bypassClaimedCheckpoints: string[];
  claimEvents: PassClaimEvent[];
  lastUsedAt?: string;
  usageLabel: string;
}

export function isPassReadyForUse(pass: TransitPass): boolean {
  return pass.readyForUse !== false;
}

export function getPassUsageSummary(
  pass: TransitPass,
  scanLogs?: FinanceRecord[]
): PassUsageSummary {
  const claimMap = new Map<string, PassClaimEvent>();

  for (const trip of pass.trips || []) {
    const isBypass =
      trip.claimKind === 'Bypass' ||
      (trip.laneName || '').toLowerCase().includes('bypass');
    const kind: PassClaimEvent['kind'] = isBypass
      ? 'Bypass'
      : trip.claimKind ||
        (trip.mode === 'train'
          ? 'Station'
          : (trip.laneName || '').toLowerCase().includes('open')
          ? 'OpenGate'
          : 'Direct');
    const key = `${trip.checkpointCode.toUpperCase()}_${kind}`;
    if (!claimMap.has(key)) {
      claimMap.set(key, {
        checkpointCode: trip.checkpointCode,
        timestamp: trip.timestamp,
        kind,
        fromArea: trip.fromArea,
        toArea: trip.toArea,
        workerMark: trip.workerMark,
        detail: `${trip.laneName || kind} (${trip.fromArea}→${trip.toArea})`,
      });
    }
  }

  for (const log of scanLogs || []) {
    if ((log.passCode || '').trim().toUpperCase() !== pass.docId.trim().toUpperCase()) {
      continue;
    }
    const vUpper = (log.verdict || '').toUpperCase();
    if (!vUpper.startsWith('ALLOW') && !vUpper.startsWith('CLEAR')) {
      continue;
    }
    const cpCode = (log.checkpointCode || '').trim();
    if (!cpCode) continue;
    const isBypass =
      (log.lane || '').toLowerCase().includes('bypass') ||
      (log.verdict || '').toLowerCase().includes('bypass');
    const isOpen =
      (log.lane || '').toLowerCase().includes('open') ||
      (log.verdict || '').toLowerCase().includes('open gate');
    const kind: PassClaimEvent['kind'] = isBypass
      ? 'Bypass'
      : isOpen
      ? 'OpenGate'
      : 'Direct';
    const key = `${cpCode.toUpperCase()}_${kind}`;
    if (!claimMap.has(key)) {
      const rawCreated = (log as { createdAt?: unknown }).createdAt;
      let tsLabel = 'Logged';
      if (typeof rawCreated === 'string' && rawCreated.length >= 10) {
        tsLabel = rawCreated.slice(0, 16).replace('T', ' ');
      } else if (
        rawCreated &&
        typeof rawCreated === 'object' &&
        'toDate' in rawCreated &&
        typeof (rawCreated as { toDate?: () => Date }).toDate === 'function'
      ) {
        tsLabel = (rawCreated as { toDate: () => Date })
          .toDate()
          .toISOString()
          .slice(0, 16)
          .replace('T', ' ');
      }
      claimMap.set(key, {
        checkpointCode: cpCode,
        timestamp: tsLabel,
        kind,
        fromArea: log.fromArea || '',
        toArea: log.toArea || '',
        workerMark: log.workerMark || log.workerUsername || 'Checker',
        detail: `${log.lane || kind} · ${log.docId}`,
      });
    }
  }

  const claimEvents = Array.from(claimMap.values());
  const claimedCheckpoints = Array.from(
    new Set(claimEvents.map((e) => e.checkpointCode))
  );
  const bypassClaimedCheckpoints = Array.from(
    new Set(claimEvents.filter((e) => e.kind === 'Bypass').map((e) => e.checkpointCode))
  );
  const directClaimedCheckpoints = Array.from(
    new Set(claimEvents.filter((e) => e.kind !== 'Bypass').map((e) => e.checkpointCode))
  );

  const ticketsUsed = pass.ticketsUsed ?? 0;
  const isUsed =
    pass.status === 'Used' ||
    (pass.kind === 'membership'
      ? ticketsUsed > 0 || claimEvents.length > 0
      : claimEvents.length > 0);
  const usedCount =
    pass.kind === 'membership'
      ? Math.max(ticketsUsed, directClaimedCheckpoints.length)
      : claimEvents.length > 0
      ? claimEvents.length
      : pass.status === 'Used'
      ? 1
      : 0;

  let usageLabel = 'Unused (Not Used Yet)';
  if (pass.kind === 'membership') {
    usageLabel = isUsed
      ? `${ticketsUsed} / ${pass.totalTickets ?? 0} Ticket(s) Used`
      : `Unused (0 / ${pass.totalTickets ?? 0} Used)`;
  } else if (pass.kind === 'postpaid') {
    usageLabel =
      claimEvents.length > 0
        ? `${claimEvents.length} Logged Passage(s)`
        : 'No Passages Yet';
  } else if (isUsed) {
    usageLabel =
      claimEvents.length === 0
        ? 'Marked Used'
        : bypassClaimedCheckpoints.length > 0
        ? `Used · ${claimedCheckpoints.length} Gate Claim(s) (incl. Bypass)`
        : `Used · ${claimedCheckpoints.length} Gate Claim(s)`;
  }

  return {
    isUsed,
    usedCount,
    claimedCheckpoints,
    directClaimedCheckpoints,
    bypassClaimedCheckpoints,
    claimEvents,
    lastUsedAt: claimEvents[0]?.timestamp,
    usageLabel,
  };
}

export function isPassFullyUsed(
  pass: TransitPass,
  scanLogs?: FinanceRecord[],
  highways?: Highway[]
): boolean {
  if (pass.status === 'Used') return true;
  if (pass.kind === 'postpaid') return false;

  if (pass.kind === 'membership') {
    const total = pass.totalTickets ?? 0;
    const used = pass.ticketsUsed ?? 0;
    return total > 0 && used >= total;
  }

  // Prepaid pass
  const summary = getPassUsageSummary(pass, scanLogs);
  if (!summary.isUsed) return false;

  const covered = pass.coveredCheckpointCodes || [];
  if (pass.mode === 'train' || covered.length === 0) {
    return true;
  }

  const claimedUpper = new Set(summary.claimedCheckpoints.map((c) => c.toUpperCase()));
  const hwCpLookup = new Map<string, HighwayCheckpoint>();
  for (const hw of highways || []) {
    for (const cp of hw.checkpoints) {
      hwCpLookup.set(cp.code.toUpperCase(), cp);
    }
  }

  const remainingDirect = covered.filter((code) => {
    const upper = code.toUpperCase();
    if (claimedUpper.has(upper)) return false;
    const cpObj = hwCpLookup.get(upper);
    if (cpObj) {
      const gs = getCheckpointGateStatus(cpObj);
      if (gs === 'FreeOpen' || gs === 'OffOpen') return false;
      if (pass.originAreaCode && isCheckpointBypassedForOrigin(cpObj, pass.originAreaCode)) {
        return false;
      }
    }
    return true;
  });

  // If no direct covered checkpoints remain, or none of the covered checkpoints matched a legacy log:
  // If any covered checkpoint IS claimed and 0 direct gates remain, it is fully used.
  const anyCoveredClaimed = covered.some((c) => claimedUpper.has(c.toUpperCase()));
  return remainingDirect.length === 0 && (anyCoveredClaimed || summary.claimEvents.length > 0);
}

export function findBypassedCheckpointsForPass(
  pass: TransitPass | undefined,
  scannedCheckpointCode: string,
  highways: Highway[]
): HighwayCheckpoint[] {
  if (!pass || (pass.mode !== 'highway' && pass.mode !== 'all')) return [];
  const scannedUpper = scannedCheckpointCode.trim().toUpperCase();
  const originArea = pass.originAreaCode || '';
  const destArea = pass.destinationAreaCode || '';
  const coveredSet = new Set((pass.coveredCheckpointCodes || []).map((c) => c.toUpperCase()));
  const visitedSet = new Set(pass.routeStops || []);
  if (originArea) visitedSet.add(originArea);
  if (destArea) visitedSet.add(destArea);

  const matched: HighwayCheckpoint[] = [];
  const seen = new Set<string>();

  for (const hw of highways) {
    const hasScannedCp = hw.checkpoints.some(
      (c) => c.code.toUpperCase() === scannedUpper
    );
    const sharesPassCp = hw.checkpoints.some((c) =>
      coveredSet.has(c.code.toUpperCase())
    );
    if (!hasScannedCp && !sharesPassCp) continue;

    for (const cp of hw.checkpoints) {
      const upper = cp.code.toUpperCase();
      if (upper === scannedUpper || seen.has(upper)) continue;
      const bypassedForPassOrigin = originArea
        ? isCheckpointBypassedForOrigin(cp, originArea)
        : false;
      const explicitlyCoveredAndBypassed =
        coveredSet.has(upper) && bypassedForPassOrigin;
      const onCorridor =
        Boolean(originArea && destArea) &&
        bypassedForPassOrigin &&
        isCheckpointOnCorridorSpan(cp, originArea, destArea, hw.orderedStops, visitedSet);
      if (explicitlyCoveredAndBypassed || onCorridor) {
        seen.add(upper);
        matched.push(cp);
      }
    }
  }

  return matched;
}

export function buildClaimTripsForScan(params: {
  pass: TransitPass;
  scannedCheckpointCode: string;
  scannedFromArea: string;
  scannedToArea: string;
  scanMode: 'train' | 'highway';
  laneCode: string;
  laneName: string;
  claimKind: 'Direct' | 'OpenGate' | 'Station' | 'CityEntry';
  feeIon: number;
  settled: boolean;
  workerUsername: string;
  workerMark: string;
  highways: Highway[];
  timestamp?: string;
}): {
  nextTrips: PostpaidTrip[];
  newlyClaimedBypassCps: HighwayCheckpoint[];
  shouldMarkPassUsed: boolean;
} {
  const {
    pass,
    scannedCheckpointCode,
    scannedFromArea,
    scannedToArea,
    scanMode,
    laneCode,
    laneName,
    claimKind,
    feeIon,
    settled,
    workerUsername,
    workerMark,
    highways,
  } = params;
  const now = params.timestamp || new Date().toISOString().slice(0, 16).replace('T', ' ');
  const existing = pass.trips || [];
  const additions: PostpaidTrip[] = [];
  const tsBase = Date.now();

  const shouldDedupeDirect = pass.kind === 'prepaid';
  const alreadyHasDirect =
    shouldDedupeDirect &&
    existing.some(
      (t) =>
        t.checkpointCode.toUpperCase() === scannedCheckpointCode.toUpperCase() &&
        t.claimKind !== 'Bypass'
    );

  if (!alreadyHasDirect) {
    additions.push({
      id: `trp_${tsBase}`,
      timestamp: now,
      mode: scanMode,
      checkpointCode: scannedCheckpointCode,
      laneCode,
      laneName,
      fromArea: scannedFromArea,
      toArea: scannedToArea,
      feeIon,
      workerUsername,
      workerMark,
      settled,
      claimKind,
    });
  }

  const newlyClaimedBypassCps: HighwayCheckpoint[] = [];
  if (scanMode === 'highway') {
    const bypassedCps = findBypassedCheckpointsForPass(
      pass,
      scannedCheckpointCode,
      highways
    );
    bypassedCps.forEach((cp, idx) => {
      const alreadyLoggedBypass =
        pass.kind === 'prepaid' &&
        existing.some(
          (t) => t.checkpointCode.toUpperCase() === cp.code.toUpperCase()
        );
      if (!alreadyLoggedBypass) {
        newlyClaimedBypassCps.push(cp);
        additions.push({
          id: `trp_${tsBase}_bp_${idx + 1}`,
          timestamp: now,
          mode: 'highway',
          checkpointCode: cp.code,
          laneCode: pass.laneCode || 'BYPASS',
          laneName: `Bypass Claim (via ${scannedCheckpointCode})`,
          fromArea: cp.fromAreaCode,
          toArea: cp.toAreaCode,
          feeIon: cp.chargeWhenBypassed === false ? 0 : cp.segmentPriceIon,
          workerUsername,
          workerMark,
          settled: true,
          claimKind: 'Bypass',
        });
      }
    });
  }

  const nextTrips = [...additions, ...existing].slice(0, 110);

  let shouldMarkPassUsed = false;
  if (pass.kind === 'prepaid') {
    if (scanMode === 'train' || claimKind === 'CityEntry') {
      shouldMarkPassUsed = true;
    } else {
      const simulated: TransitPass = { ...pass, trips: nextTrips };
      shouldMarkPassUsed = isPassFullyUsed(simulated, undefined, highways);
    }
  } else if (pass.kind === 'membership') {
    const total = pass.totalTickets ?? 0;
    const nextUsed = (pass.ticketsUsed ?? 0) + 1;
    shouldMarkPassUsed = total > 0 && nextUsed >= total;
  }

  return { nextTrips, newlyClaimedBypassCps, shouldMarkPassUsed };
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
  usageSummary?: PassUsageSummary;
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
    checkpoint.toAreaCode === lastStop
      ? 'None (Last Checkpoint)'
      : cpIdx >= 0 && cpIdx < cpSeq.length - 1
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
  options?: { assumeUpstreamHighwayTicket?: boolean; scanLogs?: FinanceRecord[] }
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

  const hwArray = highway ? [highway] : undefined;

  // 1.5 Guard direct scan against Used tickets, Already-Claimed gates, or Emergency Hold ("Not To Be Used")
  if (directPass) {
    const directAdj = deriveAdjacentContext(checkpoint, highway, directPass);
    const directUsage = getPassUsageSummary(directPass, options?.scanLogs);
    if (isPassFullyUsed(directPass, options?.scanLogs, hwArray)) {
      return {
        status: 'DENIED_NO_PASS',
        headline: `DO NOT ALLOW — Ticket Already Used (${directPass.docId})`,
        detail: `Ticket ${directPass.docId} has already been used${directUsage.lastUsedAt ? ` (${directUsage.lastUsedAt})` : ''} and is archived under Used Tickets.`,
        travelerUsername,
        passCode: directPass.docId,
        fromArea: checkpoint.fromAreaCode,
        toArea: checkpoint.toAreaCode,
        ...directAdj,
        ticketLaneName: directPass.laneName || 'Standard Lane',
        activeLaneName: activeLane.name,
        paymentStatus: 'Used Ticket — Denied',
        postpaidFeeIon,
        gateStatus,
        matchedPass: directPass,
        usageSummary: directUsage,
      };
    }
    if (
      directPass.status === 'Active' &&
      directPass.approvalStatus === 'Approved' &&
      !isPassReadyForUse(directPass)
    ) {
      return {
        status: 'DENIED_NO_PASS',
        headline: `DO NOT ALLOW — Emergency Hold (Marked 'Not To Be Used')`,
        detail: `Ticket ${directPass.docId} is Active but locked as 'Not To Be Used' (Emergency Pass). Citizen must mark it 'In Use' before scanning.`,
        travelerUsername,
        passCode: directPass.docId,
        fromArea: checkpoint.fromAreaCode,
        toArea: checkpoint.toAreaCode,
        ...directAdj,
        ticketLaneName: directPass.laneName || 'Standard Lane',
        activeLaneName: activeLane.name,
        paymentStatus: "Emergency Hold — 'Not To Be Used'",
        postpaidFeeIon,
        gateStatus,
        matchedPass: directPass,
        usageSummary: directUsage,
      };
    }
    if (
      directPass.kind === 'prepaid' &&
      directUsage.directClaimedCheckpoints.some(
        (c) => c.toUpperCase() === checkpoint.code.toUpperCase()
      )
    ) {
      return {
        status: 'DENIED_NO_PASS',
        headline: `DO NOT ALLOW — Checkpoint ${checkpoint.code} Already Claimed`,
        detail: `Ticket ${directPass.docId} was already used at ${checkpoint.code}.`,
        travelerUsername,
        passCode: directPass.docId,
        fromArea: checkpoint.fromAreaCode,
        toArea: checkpoint.toAreaCode,
        ...directAdj,
        ticketLaneName: directPass.laneName || 'Standard Lane',
        activeLaneName: activeLane.name,
        paymentStatus: 'Gate Already Claimed',
        postpaidFeeIon,
        gateStatus,
        matchedPass: directPass,
        usageSummary: directUsage,
      };
    }
  }

  const heldSkippedCount = candidatePasses.filter(
    (p) =>
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      !isPassReadyForUse(p) &&
      !isPassFullyUsed(p, options?.scanLogs, hwArray)
  ).length;

  // 2. Check Active In-Use Approved Prepaid Pass covering THIS checkpoint (exclude Used & Emergency Hold)
  const coveringPrepaid = candidatePasses.filter(
    (p) =>
      p.kind === 'prepaid' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      isPassReadyForUse(p) &&
      !isPassFullyUsed(p, options?.scanLogs, hwArray) &&
      !getPassUsageSummary(p, options?.scanLogs).directClaimedCheckpoints.some(
        (c) => c.toUpperCase() === checkpoint.code.toUpperCase()
      ) &&
      (p.coveredCheckpointCodes?.includes(checkpoint.code) ||
        (p.originAreaCode === checkpoint.fromAreaCode &&
          p.destinationAreaCode === checkpoint.toAreaCode))
  );

  const validPrepaid = coveringPrepaid.find((p) =>
    laneMatchesTicket(p, activeLane, checkpoint, citizen)
  );

  if (validPrepaid) {
    const adj = deriveAdjacentContext(checkpoint, highway, validPrepaid);
    const usageSummary = getPassUsageSummary(validPrepaid, options?.scanLogs);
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
      usageSummary,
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

  // 3. Check Active In-Use Recurring Membership covering THIS checkpoint & lane
  const coveringMemberships = candidatePasses.filter(
    (p) =>
      p.kind === 'membership' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      isPassReadyForUse(p) &&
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
    const usageSummary = getPassUsageSummary(validMembership, options?.scanLogs);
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
      usageSummary,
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

  // 5. Active Approved In-Use Postpaid Account (travel anywhere, pay later — works on any lane & bills checkpoint + lane surcharge)
  const validPostpaid = candidatePasses.find(
    (p) =>
      p.kind === 'postpaid' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      isPassReadyForUse(p)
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
  // Allow logging if they hold any active In-Use highway pass/membership on this corridor OR if open-gate assumed highway ticket mode is used.
  if (gateStatus === 'OffOpen') {
    const hwCpCodes = new Set((highway?.checkpoints || []).map((c) => c.code));
    const anyHighwayPass = candidatePasses.find(
      (p) =>
        (p.kind === 'prepaid' || p.kind === 'membership') &&
        p.status === 'Active' &&
        p.approvalStatus === 'Approved' &&
        isPassReadyForUse(p) &&
        !isPassFullyUsed(p, options?.scanLogs, hwArray) &&
        (p.mode === 'highway' || p.mode === 'all') &&
        ((p.coveredCheckpointCodes || []).some((code) => hwCpCodes.has(code)) ||
          (p.routeStops || []).includes(checkpoint.toAreaCode) ||
          (p.routeStops || []).includes(checkpoint.fromAreaCode))
    );

    if (anyHighwayPass || options?.assumeUpstreamHighwayTicket) {
      const adj = deriveAdjacentContext(checkpoint, highway, anyHighwayPass || directPass);
      const usageSummary = anyHighwayPass
        ? getPassUsageSummary(anyHighwayPass, options?.scanLogs)
        : undefined;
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
        usageSummary,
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
      (gateStatus === 'OffOpen'
        ? `${checkpoint.code} gate is open. No prepaid/postpaid pass matched "${query.trim()}", or use Assumed Highway Ticket log if traveler entered upstream at ${checkpoint.assumedTicketFrom || 'an active highway gate'}.`
        : `No active In-Use ticket, membership, or postpaid account found covering ${checkpoint.code} on ${activeLane.name}.`) +
      (heldSkippedCount > 0
        ? ` (${heldSkippedCount} Emergency Hold / "Not To Be Used" ticket was skipped to prevent accidental use.)`
        : ''),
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
  tierConfigs?: TierConfig[],
  scanLogs?: FinanceRecord[]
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

  if (directPass) {
    const directUsage = getPassUsageSummary(directPass, scanLogs);
    if (isPassFullyUsed(directPass, scanLogs)) {
      return {
        status: 'DENIED_NO_PASS',
        headline: `DO NOT ALLOW — Ticket Already Used (${directPass.docId})`,
        detail: `Rail ticket ${directPass.docId} has already been used and is in Used Tickets.`,
        travelerUsername,
        passCode: directPass.docId,
        ...baseVerdict,
        firstStop: directPass.originAreaCode || station.areaCode,
        lastStop: directPass.destinationAreaCode || station.areaCode,
        paymentStatus: 'Used Ticket — Denied',
        matchedPass: directPass,
        usageSummary: directUsage,
      };
    }
    if (
      directPass.status === 'Active' &&
      directPass.approvalStatus === 'Approved' &&
      !isPassReadyForUse(directPass)
    ) {
      return {
        status: 'DENIED_NO_PASS',
        headline: `DO NOT ALLOW — Emergency Hold (Marked 'Not To Be Used')`,
        detail: `Ticket ${directPass.docId} is Active but locked as 'Not To Be Used' (Emergency Pass). Citizen must switch it to 'In Use' before boarding.`,
        travelerUsername,
        passCode: directPass.docId,
        ...baseVerdict,
        firstStop: directPass.originAreaCode || station.areaCode,
        lastStop: directPass.destinationAreaCode || station.areaCode,
        paymentStatus: "Emergency Hold — 'Not To Be Used'",
        matchedPass: directPass,
        usageSummary: directUsage,
      };
    }
  }

  const heldSkippedCount = candidatePasses.filter(
    (p) =>
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      !isPassReadyForUse(p) &&
      !isPassFullyUsed(p, scanLogs)
  ).length;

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
      isPassReadyForUse(p) &&
      !isPassFullyUsed(p, scanLogs) &&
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
      usageSummary: getPassUsageSummary(validPrepaid, scanLogs),
    };
  }

  const validMembership = candidatePasses.find(
    (p) =>
      p.kind === 'membership' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      isPassReadyForUse(p) &&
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
      usageSummary: getPassUsageSummary(validMembership, scanLogs),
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
    (p) =>
      p.kind === 'postpaid' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      isPassReadyForUse(p)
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
    detail:
      `No active In-Use train pass, rail membership, or postpaid account found for station ${station.code}.` +
      (heldSkippedCount > 0
        ? ` (${heldSkippedCount} Emergency Hold / "Not To Be Used" pass was skipped to prevent accidental use.)`
        : ''),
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
  territories?: Territory[],
  scanLogs?: FinanceRecord[]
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

  if (directPass) {
    const directUsage = getPassUsageSummary(directPass, scanLogs);
    if (isPassFullyUsed(directPass, scanLogs)) {
      return {
        status: 'DENIED_NO_PASS',
        headline: `DO NOT ALLOW — Ticket Already Used (${directPass.docId})`,
        detail: `Ticket ${directPass.docId} has already been used and moved to Used Tickets.`,
        travelerUsername,
        passCode: directPass.docId,
        ...baseVerdict,
        firstStop: directPass.originAreaCode || 'Border Gate',
        lastStop: directPass.destinationAreaCode || areaCode,
        paymentStatus: 'Used Ticket — Denied',
        matchedPass: directPass,
        usageSummary: directUsage,
      };
    }
    if (
      directPass.status === 'Active' &&
      directPass.approvalStatus === 'Approved' &&
      !isPassReadyForUse(directPass)
    ) {
      return {
        status: 'DENIED_NO_PASS',
        headline: `DO NOT ALLOW — Emergency Hold (Marked 'Not To Be Used')`,
        detail: `Ticket ${directPass.docId} is Active but locked as 'Not To Be Used' (Emergency Pass). Citizen must mark it 'In Use' before entering.`,
        travelerUsername,
        passCode: directPass.docId,
        ...baseVerdict,
        firstStop: directPass.originAreaCode || 'Border Gate',
        lastStop: directPass.destinationAreaCode || areaCode,
        paymentStatus: "Emergency Hold — 'Not To Be Used'",
        matchedPass: directPass,
        usageSummary: directUsage,
      };
    }
  }

  const heldSkippedCount = candidatePasses.filter(
    (p) =>
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      !isPassReadyForUse(p) &&
      !isPassFullyUsed(p, scanLogs)
  ).length;

  const coversCity = (p: TransitPass) =>
    p.destinationAreaCode === areaCode ||
    (p.routeStops || []).includes(areaCode) ||
    p.originAreaCode === areaCode;

  // 3. Active In-Use Approved Prepaid Ticket covering this City
  const validPrepaid = candidatePasses.find(
    (p) =>
      p.kind === 'prepaid' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      isPassReadyForUse(p) &&
      !isPassFullyUsed(p, scanLogs) &&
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
      usageSummary: getPassUsageSummary(validPrepaid, scanLogs),
    };
  }

  // 4. Active In-Use Recurring Membership covering this City
  const validMembership = candidatePasses.find(
    (p) =>
      p.kind === 'membership' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      isPassReadyForUse(p) &&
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
      usageSummary: getPassUsageSummary(validMembership, scanLogs),
    };
  }

  // 5. Active In-Use Postpaid Account
  const validPostpaid = candidatePasses.find(
    (p) =>
      p.kind === 'postpaid' &&
      p.status === 'Active' &&
      p.approvalStatus === 'Approved' &&
      isPassReadyForUse(p)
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
    detail:
      (citizen
        ? `${citizen.username} (Home: ${citizen.homeAreaCode}) has no active In-Use pass, membership, or postpaid account authorizing entry into ${areaCode}.`
        : `No registered citizen or active pass found authorizing entry into ${areaCode}.`) +
      (heldSkippedCount > 0
        ? ` (${heldSkippedCount} Emergency Hold / "Not To Be Used" pass was skipped to prevent accidental use.)`
        : ''),
    travelerUsername,
    passCode: directPass?.docId || citizen?.docId || 'NONE',
    ...baseVerdict,
    paymentStatus: 'No Entry Clearance — Denied',
  };
}
