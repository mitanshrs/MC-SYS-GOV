export interface MatBreakdown {
  net: number;
  dia: number;
  gol: number;
  ion: number;
  gug: number;
  iug: number;
}

/**
 * 1 NET = 10 DIA = 100 GOL = 1,000 ION
 * 1 DIA = 10 GOL = 100 ION
 * 1 GOL = 10 ION
 * 1 ION = 2 GUG = 10 IUG
 * 1 GUG = 5 IUG = 0.5 ION
 * 1 IUG = 0.1 ION
 */
export function roundIonTenths(totalIon: number): number {
  const safe = Math.max(0, Number(totalIon) || 0);
  return Math.round(safe * 10) / 10;
}

export function ionToMat(totalIon: number): MatBreakdown {
  const totalIug = Math.max(0, Math.round((Number(totalIon) || 0) * 10));
  const net = Math.floor(totalIug / 10000);
  const remNet = totalIug % 10000;
  const dia = Math.floor(remNet / 1000);
  const remDia = remNet % 1000;
  const gol = Math.floor(remDia / 100);
  const remGol = remDia % 100;
  const ion = Math.floor(remGol / 10);
  const remIon = remGol % 10;
  const gug = Math.floor(remIon / 5);
  const iug = remIon % 5;
  return { net, dia, gol, ion, gug, iug };
}

export function matToIon(mat: Partial<MatBreakdown>): number {
  const totalIug =
    Math.max(0, Math.floor(mat.net || 0)) * 10000 +
    Math.max(0, Math.floor(mat.dia || 0)) * 1000 +
    Math.max(0, Math.floor(mat.gol || 0)) * 100 +
    Math.max(0, Math.floor(mat.ion || 0)) * 10 +
    Math.max(0, Math.floor(mat.gug || 0)) * 5 +
    Math.max(0, Math.floor(mat.iug || 0));
  return totalIug / 10;
}

export function formatMat(
  totalIon: number,
  opts?: { includeSubUnits?: boolean; includeAltIug?: boolean }
): string {
  const { net, dia, gol, ion, gug, iug } = ionToMat(totalIon);
  const parts: string[] = [];
  if (net > 0) parts.push(`${net} NET`);
  if (dia > 0) parts.push(`${dia} DIA`);
  if (gol > 0) parts.push(`${gol} GOL`);

  if (opts?.includeSubUnits) {
    if (ion > 0) parts.push(`${ion} ION`);
    if (gug > 0) parts.push(`${gug} GUG`);
    if (iug > 0) parts.push(`${iug} IUG`);
    if (parts.length === 0) return '0 ION';
    const base = parts.join(' · ');
    if (opts.includeAltIug && gug > 0) {
      const totalFracIug = gug * 5 + iug;
      return `${base} (or ${totalFracIug} IUG)`;
    }
    return base;
  }

  // Default: ION is the main unit; keep decimals in ION (e.g. "1 GOL · 1.7 ION")
  const fracIug = gug * 5 + iug;
  if (fracIug > 0) {
    const ionDecimal = (ion * 10 + fracIug) / 10;
    parts.push(`${ionDecimal.toFixed(1)} ION`);
  } else if (ion > 0) {
    parts.push(`${ion} ION`);
  }
  if (parts.length === 0) return '0 ION';
  return parts.join(' · ');
}

/**
 * Formats decimal ION values with explicit sub-ION equivalents for bank ↔ cash
 * and decimal payout systems, e.g.:
 * 11.7 -> "11.7 ION (bank/cash: 11 ION · 1 GUG 2 IUG or 7 IUG)"
 */
export function formatDecimalIonBreakdown(totalIon: number): string {
  const rounded = roundIonTenths(totalIon);
  const totalIug = Math.round(rounded * 10);
  const wholeIon = Math.floor(totalIug / 10);
  const fracIug = totalIug % 10;
  if (fracIug === 0) return `${wholeIon.toLocaleString()} ION`;
  const gug = Math.floor(fracIug / 5);
  const iug = fracIug % 5;
  const gugIugParts: string[] = [];
  if (gug > 0) gugIugParts.push(`${gug} GUG`);
  if (iug > 0) gugIugParts.push(`${iug} IUG`);
  const fracLabel =
    gug > 0
      ? `${gugIugParts.join(' ')} or ${fracIug} IUG`
      : `${fracIug} IUG`;
  if (wholeIon === 0) {
    return `${rounded.toFixed(1)} ION (bank/cash: ${fracLabel})`;
  }
  return `${rounded.toFixed(1)} ION (bank/cash: ${wholeIon.toLocaleString()} ION · ${fracLabel})`;
}

// ============================================================================
// Rewards Points Program (1 EMR = 1 pt · 100 pts = 0.1 ION = 1 IUG)
// ============================================================================
export const POINTS_PER_EMR = 1;
export const POINTS_PER_IUG = 100; // 100 pts = 0.1 ION (1 IUG)
export const POINTS_PER_GUG = 500; // 500 pts = 0.5 ION (1 GUG)
export const POINTS_PER_ION = 1000; // 1,000 pts = 1 ION

export function roundRewardPoints(pts: number): number {
  const safe = Math.max(0, Number(pts) || 0);
  return Math.round(safe * 100) / 100;
}

export function emrToRewardPoints(emr: number): number {
  return roundRewardPoints((Number(emr) || 0) * POINTS_PER_EMR);
}

export function pointsToRedeemableIug(points: number): number {
  return Math.floor(Math.max(0, Number(points) || 0) / POINTS_PER_IUG);
}

export function pointsToRedeemableIon(points: number): number {
  return pointsToRedeemableIug(points) / 10;
}

export function ionToRewardPoints(ion: number): number {
  return Math.round(Math.max(0, Number(ion) || 0) * POINTS_PER_ION);
}

export interface RewardPointsPreview {
  inputPoints: number;
  redeemablePoints: number;
  leftoverPoints: number;
  iugTotal: number;
  ionTotal: number;
  wholeIon: number;
  fracIug: number;
  gugPart: number;
  iugPart: number;
  matLabel: string;
  decimalLabel: string;
}

export function getRewardPointsPreview(rawPoints: number): RewardPointsPreview {
  const inputPoints = roundRewardPoints(rawPoints);
  const iugTotal = pointsToRedeemableIug(inputPoints);
  const redeemablePoints = iugTotal * POINTS_PER_IUG;
  const leftoverPoints = roundRewardPoints(inputPoints - redeemablePoints);
  const ionTotal = iugTotal / 10;
  const wholeIon = Math.floor(iugTotal / 10);
  const fracIug = iugTotal % 10;
  const gugPart = Math.floor(fracIug / 5);
  const iugPart = fracIug % 5;
  return {
    inputPoints,
    redeemablePoints,
    leftoverPoints,
    iugTotal,
    ionTotal,
    wholeIon,
    fracIug,
    gugPart,
    iugPart,
    matLabel: formatMat(ionTotal, { includeSubUnits: true, includeAltIug: true }),
    decimalLabel: formatDecimalIonBreakdown(ionTotal),
  };
}

export function ionToEmr(totalIon: number, emrPerIon: number): number {
  return Number((Math.max(0, totalIon) * emrPerIon).toFixed(2));
}

export function emrToIon(emr: number, emrPerIon: number): number {
  if (emrPerIon <= 0) return 0;
  return Math.round(Math.max(0, emr) / emrPerIon);
}

/**
 * Rounds an EMR item price to up to 4 decimal places so sub-1 EMR prices
 * (e.g. 0.5, 0.25, 0.05, 0.01, 0.005) are preserved without floating-point noise.
 */
export function roundEmrPrice(emr: number): number {
  const safe = Math.max(0, Number(emr) || 0);
  return Math.round(safe * 10000) / 10000;
}

/**
 * Rounds an ION item price to up to 4 decimal places so small linked ION values
 * (e.g. 0.05 ION for 0.5 EMR at 1:10) stay accurate.
 */
export function roundIonPrice(ion: number): number {
  const safe = Math.max(0, Number(ion) || 0);
  return Math.round(safe * 10000) / 10000;
}

export function convertPriceEmrToIon(emr: number, emrPerIon: number): number {
  const rate = Math.max(0.0001, Number(emrPerIon) || 1);
  return roundIonPrice(Math.max(0, Number(emr) || 0) / rate);
}

export function convertPriceIonToEmr(ion: number, emrPerIon: number): number {
  const rate = Math.max(0.0001, Number(emrPerIon) || 1);
  return roundEmrPrice(Math.max(0, Number(ion) || 0) * rate);
}

export function formatPriceValue(value: number): string {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  const rounded = Math.round(num * 10000) / 10000;
  return rounded.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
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

  idOverflowCounter = (idOverflowCounter + 1) % 1679616;
  const cntSuffix = idOverflowCounter.toString(36).toUpperCase().padStart(4, '0');
  const finalFallback = `${base}-${Date.now().toString(36).toUpperCase()}-${cntSuffix}`.slice(0, 40);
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
  gugSingle?: number;
  gugStack?: number;
  gugBlock?: number;
  gugBlockStack?: number;
  iugSingle?: number;
  iugStack?: number;
  iugBlock?: number;
  iugBlockStack?: number;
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
  gugSingle: 0,
  gugStack: 0,
  gugBlock: 0,
  gugBlockStack: 0,
  iugSingle: 0,
  iugStack: 0,
  iugBlock: 0,
  iugBlockStack: 0,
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

export interface ExchangeFeeTier {
  label: string;
  minInclusive: number;
  maxInclusive: number | null; // null = no upper bound
  feePct: number;
}

export const EXCHANGE_FEE_TIERS: ExchangeFeeTier[] = [
  { label: '< 1,000', minInclusive: 0, maxInclusive: 999.9999, feePct: 5.0 },
  { label: '1,000 – 9,999', minInclusive: 1000, maxInclusive: 9999.9999, feePct: 4.5 },
  { label: '10,000 – 14,999', minInclusive: 10000, maxInclusive: 14999.9999, feePct: 4.0 },
  { label: '15,000 – 19,999', minInclusive: 15000, maxInclusive: 19999.9999, feePct: 3.5 },
  { label: '20,000 – 49,999', minInclusive: 20000, maxInclusive: 49999.9999, feePct: 3.0 },
  { label: '50,000 – 100,000', minInclusive: 50000, maxInclusive: 100000, feePct: 2.5 },
  { label: '100,000+ / > 200,000', minInclusive: 100000.0001, maxInclusive: null, feePct: 2.0 },
];

export function getTieredExchangeFeePct(amount: number): number {
  const safe = Math.max(0, Number(amount) || 0);
  if (safe < 1000) return 5.0;
  if (safe < 10000) return 4.5;
  if (safe < 15000) return 4.0;
  if (safe < 20000) return 3.5;
  if (safe < 50000) return 3.0;
  if (safe <= 100000) return 2.5;
  return 2.0;
}

export function getExchangeFeeTierLabel(amount: number): string {
  const safe = Math.max(0, Number(amount) || 0);
  if (safe < 1000) return '< 1,000';
  if (safe < 10000) return '1,000–9,999';
  if (safe < 15000) return '10,000–14,999';
  if (safe < 20000) return '15,000–19,999';
  if (safe < 50000) return '20,000–49,999';
  if (safe <= 100000) return '50,000–100,000';
  if (safe <= 200000) return '100,000–200,000';
  return '> 200,000';
}

export type CurrencyExchangeDir = 'MAT_TO_EMR' | 'EMR_TO_MAT';
export type CurrencyExchangeMode = 'spend' | 'receive';

export interface CurrencyExchangeQuote {
  dir: CurrencyExchangeDir;
  mode: CurrencyExchangeMode;
  emrPerIon: number;
  feePct: number;
  tierLabel: string;
  isCustomFee: boolean;
  sourceDebitEmr: number;
  sourceDebitIon: number;
  targetCreditEmr: number;
  targetCreditIon: number;
  grossEmr: number;
  feeEmr: number;
  grossIon: number;
  feeIon: number;
  formulaText: string;
}

/**
 * Computes bidirectional EMR <-> ION currency exchange with tiered fees or teller custom rates.
 * - mode === 'spend': deducts exact input amount from source and subtracts fee %.
 * - mode === 'receive': exact-target gross-up where X - X*(feePct/100) = targetAmount.
 */
export function calculateCurrencyExchange(params: {
  dir: CurrencyExchangeDir;
  mode: CurrencyExchangeMode;
  amount: number;
  emrPerIon: number;
  customFeePct?: number | null;
}): CurrencyExchangeQuote {
  const { dir, mode } = params;
  const safeAmt = Math.max(0, Number(params.amount) || 0);
  const rate = Math.max(0.0001, Number(params.emrPerIon) || 1);
  const hasCustomFee =
    params.customFeePct !== undefined &&
    params.customFeePct !== null &&
    Number.isFinite(Number(params.customFeePct));
  const feePct = hasCustomFee
    ? Math.min(50, Math.max(0, Number(params.customFeePct)))
    : getTieredExchangeFeePct(safeAmt);
  const tierLabel = hasCustomFee ? 'Custom Teller Rate' : getExchangeFeeTierLabel(safeAmt);
  const r = feePct / 100;

  if (safeAmt <= 0) {
    return {
      dir,
      mode,
      emrPerIon: rate,
      feePct,
      tierLabel,
      isCustomFee: hasCustomFee,
      sourceDebitEmr: 0,
      sourceDebitIon: 0,
      targetCreditEmr: 0,
      targetCreditIon: 0,
      grossEmr: 0,
      feeEmr: 0,
      grossIon: 0,
      feeIon: 0,
      formulaText: 'Enter an amount greater than 0',
    };
  }

  if (dir === 'MAT_TO_EMR') {
    if (mode === 'spend') {
      const sourceDebitIon = roundIonTenths(safeAmt);
      const grossEmr = ionToEmr(sourceDebitIon, rate);
      const feeEmr = Number(((grossEmr * feePct) / 100).toFixed(2));
      const targetCreditEmr = Number(Math.max(0, grossEmr - feeEmr).toFixed(2));
      const feeIon = roundIonTenths((sourceDebitIon * feePct) / 100);
      return {
        dir,
        mode,
        emrPerIon: rate,
        feePct,
        tierLabel,
        isCustomFee: hasCustomFee,
        sourceDebitEmr: 0,
        sourceDebitIon,
        targetCreditEmr,
        targetCreditIon: 0,
        grossEmr,
        feeEmr,
        grossIon: sourceDebitIon,
        feeIon,
        formulaText: `${grossEmr.toLocaleString()} EMR - ${feeEmr.toLocaleString()} EMR (${feePct}%) = ${targetCreditEmr.toLocaleString()} EMR`,
      };
    }

    // mode === 'receive': user wants exact targetCreditEmr => X - X*(feePct/100) = target
    const targetCreditEmr = Number(safeAmt.toFixed(2));
    const grossEmr = Number((targetCreditEmr / (1 - r)).toFixed(2));
    const feeEmr = Number(Math.max(0, grossEmr - targetCreditEmr).toFixed(2));
    const sourceDebitIon = Math.ceil((grossEmr / rate) * 10 - 1e-9) / 10;
    const feeIon = roundIonTenths((sourceDebitIon * feePct) / 100);
    return {
      dir,
      mode,
      emrPerIon: rate,
      feePct,
      tierLabel,
      isCustomFee: hasCustomFee,
      sourceDebitEmr: 0,
      sourceDebitIon,
      targetCreditEmr,
      targetCreditIon: 0,
      grossEmr,
      feeEmr,
      grossIon: sourceDebitIon,
      feeIon,
      formulaText: `${grossEmr.toLocaleString()} EMR - ${feeEmr.toLocaleString()} EMR (${feePct}%) = ${targetCreditEmr.toLocaleString()} EMR`,
    };
  }

  // EMR_TO_MAT
  if (mode === 'spend') {
    const sourceDebitEmr = Number(safeAmt.toFixed(2));
    const grossIon = sourceDebitEmr / rate;
    const feeEmr = Number(((sourceDebitEmr * feePct) / 100).toFixed(2));
    const netEmrAfterFee = Math.max(0, sourceDebitEmr - feeEmr);
    const targetCreditIon = roundIonTenths(netEmrAfterFee / rate);
    const feeIon = roundIonTenths(Math.max(0, grossIon - targetCreditIon));
    return {
      dir,
      mode,
      emrPerIon: rate,
      feePct,
      tierLabel,
      isCustomFee: hasCustomFee,
      sourceDebitEmr,
      sourceDebitIon: 0,
      targetCreditEmr: 0,
      targetCreditIon,
      grossEmr: sourceDebitEmr,
      feeEmr,
      grossIon: roundIonTenths(grossIon),
      feeIon,
      formulaText: `${roundIonTenths(grossIon).toLocaleString()} ION - ${feeIon.toLocaleString()} ION (${feePct}%) = ${targetCreditIon.toLocaleString()} ION`,
    };
  }

  // mode === 'receive': user wants exact targetCreditIon => X - X*(feePct/100) = target
  const targetCreditIon = roundIonTenths(safeAmt);
  const rawGrossIon = targetCreditIon / (1 - r);
  const grossIon = Math.ceil(rawGrossIon * 10 - 1e-9) / 10;
  const feeIon = roundIonTenths(Math.max(0, grossIon - targetCreditIon));
  const sourceDebitEmr = Number((rawGrossIon * rate).toFixed(2));
  const baseEmrValue = Number((targetCreditIon * rate).toFixed(2));
  const feeEmr = Number(Math.max(0, sourceDebitEmr - baseEmrValue).toFixed(2));
  return {
    dir,
    mode,
    emrPerIon: rate,
    feePct,
    tierLabel,
    isCustomFee: hasCustomFee,
    sourceDebitEmr,
    sourceDebitIon: 0,
    targetCreditEmr: 0,
    targetCreditIon,
    grossEmr: sourceDebitEmr,
    feeEmr,
    grossIon,
    feeIon,
    formulaText: `${grossIon.toLocaleString()} ION - ${feeIon.toLocaleString()} ION (${feePct}%) = ${targetCreditIon.toLocaleString()} ION`,
  };
}


export interface EvaluatedPhysicalCurrency {
  totalEmr: number;
  netUnits: number;
  diaUnits: number;
  golUnits: number;
  ionUnits: number;
  gugUnits: number;
  iugUnits: number;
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
    gugSingle: posInt(raw.gugSingle),
    gugStack: posInt(raw.gugStack),
    gugBlock: posInt(raw.gugBlock),
    gugBlockStack: posInt(raw.gugBlockStack),
    iugSingle: posInt(raw.iugSingle),
    iugStack: posInt(raw.iugStack),
    iugBlock: posInt(raw.iugBlock),
    iugBlockStack: posInt(raw.iugBlockStack),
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
  const gugUnits =
    (c.gugSingle ?? 0) + (c.gugStack ?? 0) * 64 + (c.gugBlock ?? 0) * 9 + (c.gugBlockStack ?? 0) * 576;
  const iugUnits =
    (c.iugSingle ?? 0) + (c.iugStack ?? 0) * 64 + (c.iugBlock ?? 0) * 9 + (c.iugBlockStack ?? 0) * 576;

  const totalMatIon = matToIon({
    net: netUnits,
    dia: diaUnits,
    gol: golUnits,
    ion: ionUnits,
    gug: gugUnits,
    iug: iugUnits,
  });

  const totalSlots =
    countSlotsForUnits(c.emrSingle, c.emrStack, c.emrBlock, c.emrBlockStack) +
    countSlotsForUnits(c.netSingle, c.netStack, c.netBlock, c.netBlockStack) +
    countSlotsForUnits(c.diaSingle, c.diaStack, c.diaBlock, c.diaBlockStack) +
    countSlotsForUnits(c.golSingle, c.golStack, c.golBlock, c.golBlockStack) +
    countSlotsForUnits(c.ionSingle, c.ionStack, c.ionBlock, c.ionBlockStack) +
    countSlotsForUnits(c.gugSingle ?? 0, c.gugStack ?? 0, c.gugBlock ?? 0, c.gugBlockStack ?? 0) +
    countSlotsForUnits(c.iugSingle ?? 0, c.iugStack ?? 0, c.iugBlock ?? 0, c.iugBlockStack ?? 0);

  // Any deposit with > 1 stack (e.g. > 64 Emeralds/items or > 1 physical stack slot) uses a Box
  const maxRawItems =
    totalEmr + netUnits + diaUnits + golUnits + ionUnits + gugUnits + iugUnits;
  const boxUsed = totalSlots > 1 || maxRawItems > 64;

  const parts: string[] = [];
  if (totalEmr > 0) parts.push(`${totalEmr.toLocaleString()} EMR`);
  if (netUnits > 0) parts.push(`${netUnits} NET`);
  if (diaUnits > 0) parts.push(`${diaUnits} DIA`);
  if (golUnits > 0) parts.push(`${golUnits} GOL`);
  if (ionUnits > 0) parts.push(`${ionUnits} ION`);
  if (gugUnits > 0) parts.push(`${gugUnits} GUG`);
  if (iugUnits > 0) parts.push(`${iugUnits} IUG`);

  return {
    totalEmr,
    netUnits,
    diaUnits,
    golUnits,
    ionUnits,
    gugUnits,
    iugUnits,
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

export function generateQuickPayCode(digits: 6 | 7 | 8 | 9 | 10 = 6): string {
  const len = Math.max(6, Math.min(10, Math.floor(digits)));
  const randomDigit = (minDigit: number): number => {
    const span = 10 - minDigit;
    try {
      if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        const arr = new Uint8Array(1);
        crypto.getRandomValues(arr);
        return minDigit + (arr[0] % span);
      }
    } catch {
      // Fallback below
    }
    return minDigit + Math.floor(Math.random() * span);
  };
  let out = String(randomDigit(1));
  for (let i = 1; i < len; i += 1) {
    out += String(randomDigit(0));
  }
  return out;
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
  gug: ItemPackBreakdown;
  iug: ItemPackBreakdown;
  altIugTotal: number; // Fractional part expressed solely in IUG (e.g. 0.7 ION -> 7 IUG)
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
  const safeIon = roundIonTenths(totalIon);
  const bd = ionToMat(safeIon);
  const net = packUnitsToItems(bd.net, 'NET', mode);
  const dia = packUnitsToItems(bd.dia, 'DIA', mode);
  const gol = packUnitsToItems(bd.gol, 'GOL', mode);
  const ion = packUnitsToItems(bd.ion, 'ION', mode);
  const gug = packUnitsToItems(bd.gug, 'GUG', mode);
  const iug = packUnitsToItems(bd.iug, 'IUG', mode);
  const altIugTotal = bd.gug * 5 + bd.iug;

  const totalSlots = net.slots + dia.slots + gol.slots + ion.slots + gug.slots + iug.slots;
  const boxUsed = totalSlots > 1 || bd.net + bd.dia + bd.gol + bd.ion + bd.gug + bd.iug > 64;
  const formattedParts = [net, dia, gol, ion, gug, iug]
    .filter((p) => p.totalUnits > 0)
    .map((p) => p.formatted);

  const baseFormatted = formattedParts.length > 0 ? formattedParts.join(' · ') : '0 MAT items';
  const formatted =
    bd.gug > 0 ? `${baseFormatted} (or ${altIugTotal} IUG)` : baseFormatted;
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
    gug,
    iug,
    altIugTotal,
    totalSlots,
    boxUsed,
    formattedParts,
    formatted,
    inventoryAdvice,
  };
}
