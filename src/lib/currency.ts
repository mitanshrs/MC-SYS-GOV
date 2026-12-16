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

export function generateDocId(prefix: string, scopeCode?: string): string {
  const rand = Math.floor(1000 + Math.random() * 9000);
  if (scopeCode) {
    const cleanScope = scopeCode.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
    return `${prefix.toUpperCase()}-${cleanScope}-${rand}`;
  }
  return `${prefix.toUpperCase()}-${rand}`;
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
  prefix: 'DP' | 'WD' | 'UP' | 'CC' | 'QP' | 'MR' | 'RF' | 'IN' | 'TR' | 'PN' | 'PR',
  branchOrScope?: string
): string {
  const rand = Math.floor(1000 + Math.random() * 9000);
  if (branchOrScope) {
    const clean = branchOrScope.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 6);
    return `${prefix}-${clean}-${rand}`;
  }
  return `${prefix}-${rand}`;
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
  for (let i = 0; i < 40; i++) {
    const candidate = generatePaymentNumber();
    if (!taken.has(candidate)) return candidate;
  }
  return generatePaymentNumber();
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
