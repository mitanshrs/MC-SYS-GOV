export interface MatBreakdown {
  net: number;
  dia: number;
  gol: number;
  ion: number;
}

/**
 * 1 NET = 10 DIA = 100 GOL = 1,000 ION
 * 1 DIA = 10 GOL = 100 ION
 * 1 GOL = 10 ION
 */
export function ionToMat(totalIon: number): MatBreakdown {
  const safe = Math.max(0, Math.round(totalIon));
  const net = Math.floor(safe / 1000);
  const remNet = safe % 1000;
  const dia = Math.floor(remNet / 100);
  const remDia = remNet % 100;
  const gol = Math.floor(remDia / 10);
  const ion = remDia % 10;
  return { net, dia, gol, ion };
}

export function matToIon(mat: Partial<MatBreakdown>): number {
  return (
    Math.max(0, Math.floor(mat.net || 0)) * 1000 +
    Math.max(0, Math.floor(mat.dia || 0)) * 100 +
    Math.max(0, Math.floor(mat.gol || 0)) * 10 +
    Math.max(0, Math.floor(mat.ion || 0))
  );
}

export function formatMat(totalIon: number): string {
  const { net, dia, gol, ion } = ionToMat(totalIon);
  const parts: string[] = [];
  if (net > 0) parts.push(`${net} NET`);
  if (dia > 0) parts.push(`${dia} DIA`);
  if (gol > 0) parts.push(`${gol} GOL`);
  if (ion > 0 || parts.length === 0) parts.push(`${ion} ION`);
  return parts.join(' · ');
}

export function ionToEmr(totalIon: number, emrPerIon: number): number {
  return Number((Math.max(0, totalIon) * emrPerIon).toFixed(2));
}

export function emrToIon(emr: number, emrPerIon: number): number {
  if (emrPerIon <= 0) return 0;
  return Math.round(Math.max(0, emr) / emrPerIon);
}

export function formatDualCurrency(totalIon: number, emrPerIon: number): string {
  const emr = ionToEmr(totalIon, emrPerIon);
  return `${formatMat(totalIon)} (${emr.toLocaleString()} EMR)`;
}

export function formatWorkerMark(
  areaCode: string,
  buildingCode: string,
  workerNumber: number
): string {
  const padded = String(Math.max(1, Math.floor(workerNumber))).padStart(3, '0');
  return `${areaCode.toUpperCase()}-GOV-${buildingCode.toUpperCase()}-${padded}`;
}

export function formatFieldWorkerId(
  areaCode: string,
  workerNumber: number
): string {
  const padded = String(Math.max(1, Math.floor(workerNumber))).padStart(5, '0');
  return `WRK-${areaCode.toUpperCase()}-${padded}`;
}

export function normalizeStaffIdentifier(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s*\((\d+)\)\s*$/, '-$1')
    .replace(/\s+/g, '');
}

export function formatBuildingPrefix(areaCode: string, buildingCode: string): string {
  return `${areaCode.toUpperCase()}-GOV-${buildingCode.toUpperCase()}`;
}

export function formatSellerMark(
  areaCode: string,
  shopCode: string,
  sellerNumber: string
): string {
  const cleanNum = sellerNumber.replace(/\D/g, '').padStart(2, '0');
  return `${areaCode.toUpperCase()}-${shopCode.toUpperCase()}-${cleanNum}`;
}

const knownCivicIds = new Set<string>();
let idOverflowCounter = 0;

/**
 * Registers existing IDs from Firestore snapshots so ID generators never
 * collide and automatically trigger overflow fallbacks when 4-digit pools fill.
 */
export function registerKnownCivicIds(ids: Iterable<string | undefined | null>): void {
  for (const id of ids) {
    if (typeof id === 'string') {
      const clean = id.trim().toUpperCase();
      if (clean) knownCivicIds.add(clean);
    }
  }
}

function buildTakenSet(extraUsedIds?: Iterable<string | undefined | null>): Set<string> {
  if (!extraUsedIds) return knownCivicIds;
  const combined = new Set<string>(knownCivicIds);
  for (const id of extraUsedIds) {
    if (typeof id === 'string') {
      const clean = id.trim().toUpperCase();
      if (clean) combined.add(clean);
    }
  }
  return combined;
}

function pickUniqueNumericSuffix(
  base: string,
  min: number,
  maxInclusive: number,
  taken: Set<string>,
  maxRandomAttempts = 40,
  fullScanThreshold = 10000
): string | null {
  const span = maxInclusive - min + 1;
  if (span <= 0) return null;

  for (let i = 0; i < maxRandomAttempts; i++) {
    const num = min + Math.floor(Math.random() * span);
    const candidate = `${base}-${num}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }

  // Deterministic scan from a random offset so we find ANY free number if pool is nearly full
  const scanLimit = Math.min(span, fullScanThreshold);
  const offset = Math.floor(Math.random() * span);
  for (let i = 0; i < scanLimit; i++) {
    const num = min + ((offset + i) % span);
    const candidate = `${base}-${num}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }

  return null;
}

export function allocateScopedDocId(
  prefix: string,
  scopeCode?: string,
  extraUsedIds?: Iterable<string | undefined | null>
): string {
  const cleanPrefix = prefix.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6) || 'DOC';
  const cleanScope = scopeCode
    ? scopeCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6)
    : '';
  const base = cleanScope ? `${cleanPrefix}-${cleanScope}` : cleanPrefix;
  const taken = buildTakenSet(extraUsedIds);

  // Tier 1: Primary 4-digit pool (1000 - 9999)
  const fourDigit = pickUniqueNumericSuffix(base, 1000, 9999, taken, 48, 9000);
  if (fourDigit) {
    knownCivicIds.add(fourDigit);
    return fourDigit;
  }

  // Tier 2 Fallback (no 4-digit XXXX left): 5-digit pool (10000 - 99999)
  const fiveDigit = pickUniqueNumericSuffix(base, 10000, 99999, taken, 60, 12000);
  if (fiveDigit) {
    knownCivicIds.add(fiveDigit);
    return fiveDigit;
  }

  // Tier 3 Fallback: 6-digit pool (100000 - 999999)
  const sixDigit = pickUniqueNumericSuffix(base, 100000, 999999, taken, 60, 12000);
  if (sixDigit) {
    knownCivicIds.add(sixDigit);
    return sixDigit;
  }

  // Tier 4 Ultimate Fallback: Compact base36 alphanumeric suffix (<= 40 chars total)
  for (let attempt = 0; attempt < 50; attempt++) {
    idOverflowCounter = (idOverflowCounter + 1) % 1679616;
    const tsPart = Date.now().toString(36).toUpperCase().slice(-5);
    const cntPart = idOverflowCounter.toString(36).toUpperCase().padStart(2, '0');
    const rndPart = Math.floor(Math.random() * 1296).toString(36).toUpperCase().padStart(2, '0');
    const candidate = `${base}-${tsPart}${cntPart}${rndPart}`.slice(0, 40);
    if (!taken.has(candidate)) {
      knownCivicIds.add(candidate);
      return candidate;
    }
  }

  const finalFallback = `${base}-${Date.now().toString(36).toUpperCase()}`.slice(0, 40);
  knownCivicIds.add(finalFallback);
  return finalFallback;
}

export function generateDocId(
  prefix: string,
  scopeCode?: string,
  usedIds?: Iterable<string | undefined | null>
): string {
  return allocateScopedDocId(prefix, scopeCode, usedIds);
}

export function generateSetupCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const seg = (len: number) =>
    Array.from({ length: len }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `CZS-${seg(4)}-${seg(3)}`;
}

export function generateAgentAccessCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const seg = (len: number) =>
    Array.from({ length: len }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `AAC-${seg(4)}-${seg(3)}`;
}

export function generateBankTxId(
  prefix: 'DP' | 'WD' | 'UP' | 'CC' | 'QP' | 'MR' | 'RF' | 'IN' | 'TR' | 'PN' | 'PR' | 'CB' | 'RW' | 'GM',
  branchOrScope?: string,
  usedIds?: Iterable<string | undefined | null>
): string {
  return allocateScopedDocId(prefix, branchOrScope, usedIds);
}

export function generatePaymentNumber(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const arr = new Uint32Array(1);
      crypto.getRandomValues(arr);
      return String(10000000 + (arr[0] % 90000000));
    }
  } catch {
    // Fallback below
  }
  return String(Math.floor(10000000 + Math.random() * 90000000));
}

export function generateAvailablePaymentNumber(usedNumbers: Iterable<string> = []): string {
  const taken = new Set(Array.from(usedNumbers).map((n) => n.replace(/\D/g, '')));
  for (let i = 0; i < 60; i++) {
    const candidate = generatePaymentNumber();
    if (!taken.has(candidate)) return candidate;
  }
  // Fallback to 9-digit / 10-digit numeric string (paymentNumber maxLength is 16)
  for (let i = 0; i < 60; i++) {
    const candidate = String(100000000 + Math.floor(Math.random() * 900000000));
    if (!taken.has(candidate)) return candidate;
  }
  const tsTail = String(Date.now()).slice(-10);
  return taken.has(tsTail) ? `${tsTail}${Math.floor(10 + Math.random() * 90)}` : tsTail;
}

export interface PhysicalCurrencyCounts {
  emrSingle: number;
  emrStack: number; // 64 Emeralds
  emrBlock: number; // 9 Emeralds
  emrBlockStack: number; // 64 × 9 = 576 Emeralds
  netSingle: number;
  netStack: number;
  netBlock: number;
  netBlockStack: number;
  diaSingle: number;
  diaStack: number;
  diaBlock: number;
  diaBlockStack: number;
  golSingle: number;
  golStack: number;
  golBlock: number;
  golBlockStack: number;
  ionSingle: number;
  ionStack: number;
  ionBlock: number;
  ionBlockStack: number;
}

export const EMPTY_PHYSICAL_COUNTS: PhysicalCurrencyCounts = {
  emrSingle: 0,
  emrStack: 0,
  emrBlock: 0,
  emrBlockStack: 0,
  netSingle: 0,
  netStack: 0,
  netBlock: 0,
  netBlockStack: 0,
  diaSingle: 0,
  diaStack: 0,
  diaBlock: 0,
  diaBlockStack: 0,
  golSingle: 0,
  golStack: 0,
  golBlock: 0,
  golBlockStack: 0,
  ionSingle: 0,
  ionStack: 0,
  ionBlock: 0,
  ionBlockStack: 0,
};

export const DEFAULT_MAT_TO_EMR_FEE_PCT = 5;

export function calculateMatToEmrWithFee(
  matIon: number,
  emrPerIon: number,
  feePct: number = DEFAULT_MAT_TO_EMR_FEE_PCT
): {
  grossEmr: number;
  feePct: number;
  feeEmr: number;
  netEmr: number;
} {
  const safeIon = Math.max(0, Number(matIon) || 0);
  const clampedFeePct = Math.min(50, Math.max(0, Number(feePct) || 0));
  const grossEmr = ionToEmr(safeIon, emrPerIon);
  const feeEmr = Number(((grossEmr * clampedFeePct) / 100).toFixed(2));
  const netEmr = Number(Math.max(0, grossEmr - feeEmr).toFixed(2));
  return {
    grossEmr,
    feePct: clampedFeePct,
    feeEmr,
    netEmr,
  };
}

export interface EvaluatedPhysicalCurrency {
  totalEmr: number;
  netUnits: number;
  diaUnits: number;
  golUnits: number;
  ionUnits: number;
  totalMatIon: number;
  /** Physical Minecraft inventory item slots consumed across singles, stacks (64), blocks (9), and stacks of blocks (576). */
  totalSlots: number;
  /** > 1 physical stack (or > 1 inventory stack slot) requires a shulker/storage Box in chest staging. */
  boxUsed: boolean;
  summary: string;
}

function posInt(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

function countSlotsForUnits(single: number, stack: number, block: number, blockStack: number): number {
  const s = posInt(single);
  const st = posInt(stack);
  const b = posInt(block);
  const bs = posInt(blockStack);
  return Math.ceil(s / 64) + st + Math.ceil(b / 64) + bs;
}

export function evaluatePhysicalCurrencyCounts(
  raw: Partial<PhysicalCurrencyCounts>
): EvaluatedPhysicalCurrency {
  const c: PhysicalCurrencyCounts = {
    emrSingle: posInt(raw.emrSingle),
    emrStack: posInt(raw.emrStack),
    emrBlock: posInt(raw.emrBlock),
    emrBlockStack: posInt(raw.emrBlockStack),
    netSingle: posInt(raw.netSingle),
    netStack: posInt(raw.netStack),
    netBlock: posInt(raw.netBlock),
    netBlockStack: posInt(raw.netBlockStack),
    diaSingle: posInt(raw.diaSingle),
    diaStack: posInt(raw.diaStack),
    diaBlock: posInt(raw.diaBlock),
    diaBlockStack: posInt(raw.diaBlockStack),
    golSingle: posInt(raw.golSingle),
    golStack: posInt(raw.golStack),
    golBlock: posInt(raw.golBlock),
    golBlockStack: posInt(raw.golBlockStack),
    ionSingle: posInt(raw.ionSingle),
    ionStack: posInt(raw.ionStack),
    ionBlock: posInt(raw.ionBlock),
    ionBlockStack: posInt(raw.ionBlockStack),
  };

  const totalEmr =
    c.emrSingle + c.emrStack * 64 + c.emrBlock * 9 + c.emrBlockStack * 576;
  const netUnits =
    c.netSingle + c.netStack * 64 + c.netBlock * 9 + c.netBlockStack * 576;
  const diaUnits =
    c.diaSingle + c.diaStack * 64 + c.diaBlock * 9 + c.diaBlockStack * 576;
  const golUnits =
    c.golSingle + c.golStack * 64 + c.golBlock * 9 + c.golBlockStack * 576;
  const ionUnits =
    c.ionSingle + c.ionStack * 64 + c.ionBlock * 9 + c.ionBlockStack * 576;

  const totalMatIon = matToIon({
    net: netUnits,
    dia: diaUnits,
    gol: golUnits,
    ion: ionUnits,
  });

  const totalSlots =
    countSlotsForUnits(c.emrSingle, c.emrStack, c.emrBlock, c.emrBlockStack) +
    countSlotsForUnits(c.netSingle, c.netStack, c.netBlock, c.netBlockStack) +
    countSlotsForUnits(c.diaSingle, c.diaStack, c.diaBlock, c.diaBlockStack) +
    countSlotsForUnits(c.golSingle, c.golStack, c.golBlock, c.golBlockStack) +
    countSlotsForUnits(c.ionSingle, c.ionStack, c.ionBlock, c.ionBlockStack);

  // Any deposit with > 1 stack (e.g. > 64 Emeralds/items or > 1 physical stack slot) uses a Box
  const maxRawItems =
    totalEmr + netUnits + diaUnits + golUnits + ionUnits;
  const boxUsed = totalSlots > 1 || maxRawItems > 64;

  const parts: string[] = [];
  if (totalEmr > 0) parts.push(`${totalEmr.toLocaleString()} EMR`);
  if (netUnits > 0) parts.push(`${netUnits} NET`);
  if (diaUnits > 0) parts.push(`${diaUnits} DIA`);
  if (golUnits > 0) parts.push(`${golUnits} GOL`);
  if (ionUnits > 0) parts.push(`${ionUnits} ION`);

  return {
    totalEmr,
    netUnits,
    diaUnits,
    golUnits,
    ionUnits,
    totalMatIon,
    totalSlots,
    boxUsed,
    summary: parts.length > 0 ? parts.join(' + ') : '0 items',
  };
}

export function generateCardNumber(
  network: 'RuPay' | 'Visa' | 'Mastercard'
): { formatted: string; last4: string; expiry: string } {
  const bin = network === 'RuPay' ? '6070' : network === 'Visa' ? '4532' : '5412';
  const seg = () => String(Math.floor(1000 + Math.random() * 9000));
  const g2 = seg();
  const g3 = seg();
  const g4 = seg();
  return {
    formatted: `${bin} ${g2} ${g3} ${g4}`,
    last4: g4,
    expiry: '12/30',
  };
}

export function generateVerificationCode(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const arr = new Uint32Array(1);
      crypto.getRandomValues(arr);
      return String(100000 + (arr[0] % 900000));
    }
  } catch {
    // Fallback below
  }
  return String(Math.floor(100000 + Math.random() * 900000));
}

export function generateQuickPayCode(digits: 6 | 7 | 8 = 6): string {
  const min = Math.pow(10, digits - 1);
  const span = 9 * min;
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const arr = new Uint32Array(1);
      crypto.getRandomValues(arr);
      return String(min + (arr[0] % span));
    }
  } catch {
    // Fallback below
  }
  return String(Math.floor(min + Math.random() * span));
}

export function sanitizeDocKey(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || `doc_${Date.now()}`;
}

export interface ItemPackBreakdown {
  totalUnits: number;
  blockStacks: number; // 576 units each (64 blocks of 9)
  blocks: number;      // 9 units each
  stacks: number;      // 64 units each (used in stack-first mode or exact 64 remainder)
  singles: number;     // 1 unit each
  slots: number;       // Minecraft inventory slots consumed
  boxUsed: boolean;    // > 1 stack slot or > 64 loose units
  parts: string[];
  formatted: string;
}

/**
 * Computes the optimal Minecraft inventory packing for a given count of units
 * (`compact_blocks` minimizes total inventory slots via 576-unit Block Stacks + 9-unit Blocks + Singles;
 * `stack_first` minimizes block crafting via 64-unit Stacks + Singles).
 */
export function packUnitsToItems(
  rawUnits: number,
  unitLabel: string,
  mode: 'compact_blocks' | 'stack_first' = 'compact_blocks'
): ItemPackBreakdown {
  const safe = Math.max(0, Math.round(Number(rawUnits) || 0));
  if (safe === 0) {
    return {
      totalUnits: 0,
      blockStacks: 0,
      blocks: 0,
      stacks: 0,
      singles: 0,
      slots: 0,
      boxUsed: false,
      parts: [],
      formatted: `0 ${unitLabel}`,
    };
  }

  let blockStacks = 0;
  let blocks = 0;
  let stacks = 0;
  let singles = 0;

  if (mode === 'stack_first') {
    blockStacks = Math.floor(safe / 576);
    const remAfterBs = safe % 576;
    stacks = Math.floor(remAfterBs / 64);
    const remAfterSt = remAfterBs % 64;
    if (remAfterSt > 0 && remAfterSt % 9 === 0) {
      blocks = remAfterSt / 9;
    } else {
      singles = remAfterSt;
    }
  } else {
    blockStacks = Math.floor(safe / 576);
    const rem = safe % 576;
    if (rem > 0) {
      if (rem % 9 === 0) {
        blocks = rem / 9;
      } else if (rem === 64) {
        stacks = 1;
      } else if (rem < 64) {
        // Carrying <= 63 loose items uses 1 slot vs (blocks + singles = 2 slots)
        singles = rem;
      } else {
        blocks = Math.floor(rem / 9);
        singles = rem % 9;
      }
    }
  }

  const slots =
    blockStacks +
    (blocks > 0 ? Math.ceil(blocks / 64) : 0) +
    stacks +
    (singles > 0 ? Math.ceil(singles / 64) : 0);

  const boxUsed = slots > 1 || safe > 64;
  const parts: string[] = [];
  if (blockStacks > 0) {
    parts.push(`${blockStacks} Block Stack${blockStacks === 1 ? '' : 's'} (576×)`);
  }
  if (blocks > 0) {
    parts.push(`${blocks} Block${blocks === 1 ? '' : 's'} (9×)`);
  }
  if (stacks > 0) {
    parts.push(`${stacks} Stack${stacks === 1 ? '' : 's'} (64×)`);
  }
  if (singles > 0) {
    parts.push(`${singles} ${unitLabel}`);
  }

  return {
    totalUnits: safe,
    blockStacks,
    blocks,
    stacks,
    singles,
    slots,
    boxUsed,
    parts,
    formatted: parts.join(' + '),
  };
}

export interface EmrCarryPlan {
  roundedEmr: number;
  optimal: ItemPackBreakdown;
  stackFirst: ItemPackBreakdown;
  inventoryAdvice: string;
}

export function decomposeEmrToItems(emrAmount: number): EmrCarryPlan {
  const roundedEmr = Math.max(0, Math.round(Number(emrAmount) || 0));
  const optimal = packUnitsToItems(roundedEmr, 'EMR', 'compact_blocks');
  const stackFirst = packUnitsToItems(roundedEmr, 'EMR', 'stack_first');

  const slots = optimal.slots;
  const inventoryAdvice =
    slots === 0
      ? '0 slots needed'
      : slots <= 1
      ? '1 inventory slot (Tag only)'
      : slots <= 27
      ? `${slots} slots · Fits in 1 Shulker Box (${27 - slots} spare slots)`
      : slots <= 36
      ? `${slots} slots · Fits in player inventory or ${Math.ceil(slots / 27)} Shulker Boxes`
      : `${slots} slots · Requires ${Math.ceil(slots / 27)} Shulker Boxes`;

  return {
    roundedEmr,
    optimal,
    stackFirst,
    inventoryAdvice,
  };
}

export interface MatCarryPlan {
  totalIon: number;
  breakdown: MatBreakdown;
  net: ItemPackBreakdown;
  dia: ItemPackBreakdown;
  gol: ItemPackBreakdown;
  ion: ItemPackBreakdown;
  totalSlots: number;
  boxUsed: boolean;
  formattedParts: string[];
  formatted: string;
  inventoryAdvice: string;
}

export function decomposeIonToMatItems(
  totalIon: number,
  mode: 'compact_blocks' | 'stack_first' = 'compact_blocks'
): MatCarryPlan {
  const safeIon = Math.max(0, Math.round(Number(totalIon) || 0));
  const bd = ionToMat(safeIon);
  const net = packUnitsToItems(bd.net, 'NET', mode);
  const dia = packUnitsToItems(bd.dia, 'DIA', mode);
  const gol = packUnitsToItems(bd.gol, 'GOL', mode);
  const ion = packUnitsToItems(bd.ion, 'ION', mode);

  const totalSlots = net.slots + dia.slots + gol.slots + ion.slots;
  const boxUsed = totalSlots > 1 || bd.net + bd.dia + bd.gol + bd.ion > 64;
  const formattedParts = [net, dia, gol, ion]
    .filter((p) => p.totalUnits > 0)
    .map((p) => p.formatted);

  const formatted = formattedParts.length > 0 ? formattedParts.join(' · ') : '0 MAT items';
  const inventoryAdvice =
    totalSlots === 0
      ? '0 slots needed'
      : totalSlots <= 1
      ? '1 inventory slot'
      : totalSlots <= 27
      ? `${totalSlots} slots · Fits in 1 Shulker Box`
      : `${totalSlots} slots · Requires ${Math.ceil(totalSlots / 27)} Shulker Boxes`;

  return {
    totalIon: safeIon,
    breakdown: bd,
    net,
    dia,
    gol,
    ion,
    totalSlots,
    boxUsed,
    formattedParts,
    formatted,
    inventoryAdvice,
  };
}
