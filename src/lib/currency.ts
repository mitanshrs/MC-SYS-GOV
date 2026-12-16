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
