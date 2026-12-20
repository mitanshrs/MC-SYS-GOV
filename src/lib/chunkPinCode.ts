export function worldToChunk(worldX: number, worldZ: number): { chunkX: number; chunkZ: number } {
  return {
    chunkX: Math.floor(Math.round(worldX) / 16),
    chunkZ: Math.floor(Math.round(worldZ) / 16),
  };
}

export function chunkBounds(
  chunkX: number,
  chunkZ: number,
  spanChunks = 1
): {
  chunkX: number;
  chunkZ: number;
  spanChunks: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
  spanBlocks: number;
} {
  const safeSpan = Math.max(1, Math.min(16, Math.round(spanChunks || 1)));
  const minX = chunkX * 16;
  const maxX = (chunkX + safeSpan) * 16 - 1;
  const minZ = chunkZ * 16;
  const maxZ = (chunkZ + safeSpan) * 16 - 1;
  return {
    chunkX,
    chunkZ,
    spanChunks: safeSpan,
    minX,
    maxX,
    minZ,
    maxZ,
    centerX: (minX + maxX + 1) / 2,
    centerZ: (minZ + maxZ + 1) / 2,
    spanBlocks: safeSpan * 16,
  };
}

export const PIN_OFFSET_STANDARD = 500; // Covers chunks -500..+499 (-8,000..+7,999 blocks) in 6 digits
export const PIN_OFFSET_EXTENDED = 5000; // Covers chunks -5000..+4999 (-80,000..+79,999 blocks) in 8 digits

export interface ChunkPinInfo {
  pinCode: string;
  formattedPin: string;
  chunkX: number;
  chunkZ: number;
  regionX: number;
  regionZ: number;
  sectorX: number;
  sectorZ: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
}

export interface BoxPinSummary {
  primaryPin: string;
  formattedPrimaryPin: string;
  centerChunkX: number;
  centerChunkZ: number;
  minChunkX: number;
  maxChunkX: number;
  minChunkZ: number;
  maxChunkZ: number;
  chunkCount: number;
  pinRangeLabel: string;
}

/**
 * Deterministically converts a Minecraft chunk (cx, cz) into a reversible Postal PIN Code.
 * - For chunks within [-500, +499] (X/Z -8,000..+7,999): crisp 6-digit PIN (e.g. Chunk 0,0 -> 500500).
 * - For outer chunks within [-5000, +4999]: 8-digit extended PIN (e.g. 5620-4150).
 * - Beyond that: explicit chunk tag C(cx,cz).
 */
export function chunkToPinCode(chunkX: number, chunkZ: number): string {
  const cx = Math.round(chunkX);
  const cz = Math.round(chunkZ);
  if (
    cx >= -PIN_OFFSET_STANDARD &&
    cx <= 999 - PIN_OFFSET_STANDARD &&
    cz >= -PIN_OFFSET_STANDARD &&
    cz <= 999 - PIN_OFFSET_STANDARD
  ) {
    const ux = String(cx + PIN_OFFSET_STANDARD).padStart(3, '0');
    const vz = String(cz + PIN_OFFSET_STANDARD).padStart(3, '0');
    return `${ux}${vz}`;
  }
  if (
    cx >= -PIN_OFFSET_EXTENDED &&
    cx <= 9999 - PIN_OFFSET_EXTENDED &&
    cz >= -PIN_OFFSET_EXTENDED &&
    cz <= 9999 - PIN_OFFSET_EXTENDED
  ) {
    const ux = String(cx + PIN_OFFSET_EXTENDED).padStart(4, '0');
    const vz = String(cz + PIN_OFFSET_EXTENDED).padStart(4, '0');
    return `${ux}-${vz}`;
  }
  return `C(${cx},${cz})`;
}

export function formatPinDisplay(pinCode: string): string {
  const clean = pinCode.trim();
  if (/^\d{6}$/.test(clean)) {
    return `${clean.slice(0, 3)}-${clean.slice(3, 6)}`;
  }
  return clean;
}

export function describeChunkPin(chunkX: number, chunkZ: number): ChunkPinInfo {
  const cx = Math.round(chunkX);
  const cz = Math.round(chunkZ);
  const pinCode = chunkToPinCode(cx, cz);
  const bounds = chunkBounds(cx, cz, 1);
  return {
    pinCode,
    formattedPin: formatPinDisplay(pinCode),
    chunkX: cx,
    chunkZ: cz,
    regionX: Math.floor(cx / 32),
    regionZ: Math.floor(cz / 32),
    sectorX: Math.floor(cx / 4),
    sectorZ: Math.floor(cz / 4),
    minX: bounds.minX,
    maxX: bounds.maxX,
    minZ: bounds.minZ,
    maxZ: bounds.maxZ,
    centerX: bounds.centerX,
    centerZ: bounds.centerZ,
  };
}

export function coordsToPinCode(worldX: number, worldZ: number): ChunkPinInfo {
  const { chunkX, chunkZ } = worldToChunk(worldX, worldZ);
  return describeChunkPin(chunkX, chunkZ);
}

/**
 * Automatically derives primary center-chunk PIN code + multi-chunk coverage summary
 * for any 2D/3D coordinate bounding box (plot, store, road, building, district, or area).
 */
export function deriveBoxPinInfo(
  rawMinX: number,
  rawMaxX: number,
  rawMinZ: number,
  rawMaxZ: number
): BoxPinSummary {
  const x1 = Math.min(rawMinX, rawMaxX);
  const x2 = Math.max(rawMinX, rawMaxX);
  const z1 = Math.min(rawMinZ, rawMaxZ);
  const z2 = Math.max(rawMinZ, rawMaxZ);

  const minC = worldToChunk(x1, z1);
  const maxC = worldToChunk(x2, z2);
  const centerC = worldToChunk((x1 + x2) / 2, (z1 + z2) / 2);

  const spanCx = Math.max(1, maxC.chunkX - minC.chunkX + 1);
  const spanCz = Math.max(1, maxC.chunkZ - minC.chunkZ + 1);
  const chunkCount = spanCx * spanCz;

  const primaryPin = chunkToPinCode(centerC.chunkX, centerC.chunkZ);
  const firstPin = chunkToPinCode(minC.chunkX, minC.chunkZ);
  const lastPin = chunkToPinCode(maxC.chunkX, maxC.chunkZ);

  return {
    primaryPin,
    formattedPrimaryPin: formatPinDisplay(primaryPin),
    centerChunkX: centerC.chunkX,
    centerChunkZ: centerC.chunkZ,
    minChunkX: minC.chunkX,
    maxChunkX: maxC.chunkX,
    minChunkZ: minC.chunkZ,
    maxChunkZ: maxC.chunkZ,
    chunkCount,
    pinRangeLabel:
      chunkCount === 1
        ? `PIN ${primaryPin}`
        : `PIN ${primaryPin} (${chunkCount} chunks: ${firstPin}..${lastPin})`,
  };
}

/**
 * Parses a user-entered PIN query back into exact chunk coordinates & block boundaries.
 * Supports:
 * - "500500", "500-500", "PIN 500500", "PIN: 500-500"
 * - Extended 8-digit: "5120-4890" or "51204890"
 * - Explicit chunk form: "C(1,-2)"
 */
export function parseChunkPinCode(input: string): ChunkPinInfo | null {
  const cleaned = input.trim().replace(/^pin[:\s-]*/i, '').trim();
  if (!cleaned) return null;

  // 6-digit PIN: XXXXXX or XXX-XXX
  const match6 = cleaned.match(/^(\d{3})[-\s]?(\d{3})$/);
  if (match6) {
    const cx = Number(match6[1]) - PIN_OFFSET_STANDARD;
    const cz = Number(match6[2]) - PIN_OFFSET_STANDARD;
    return describeChunkPin(cx, cz);
  }

  // 8-digit extended PIN: XXXX-XXXX or XXXXXXXX
  const match8 = cleaned.match(/^(\d{4})[-\s]?(\d{4})$/);
  if (match8) {
    const cx = Number(match8[1]) - PIN_OFFSET_EXTENDED;
    const cz = Number(match8[2]) - PIN_OFFSET_EXTENDED;
    return describeChunkPin(cx, cz);
  }

  // Explicit C(cx, cz)
  const matchChunk = cleaned.match(/^c\s*\(\s*(-?\d+)\s*,\s*(-?\d+)\s*\)$/i);
  if (matchChunk) {
    return describeChunkPin(Number(matchChunk[1]), Number(matchChunk[2]));
  }

  return null;
}

/**
 * Checks whether a bounding box covers a given PIN code (either its primary PIN or any chunk inside it).
 */
export function boxMatchesPinInfo(
  rawMinX: number,
  rawMaxX: number,
  rawMinZ: number,
  rawMaxZ: number,
  target: ChunkPinInfo
): boolean {
  const x1 = Math.min(rawMinX, rawMaxX);
  const x2 = Math.max(rawMinX, rawMaxX);
  const z1 = Math.min(rawMinZ, rawMaxZ);
  const z2 = Math.max(rawMinZ, rawMaxZ);
  const minC = worldToChunk(x1, z1);
  const maxC = worldToChunk(x2, z2);
  return (
    target.chunkX >= minC.chunkX &&
    target.chunkX <= maxC.chunkX &&
    target.chunkZ >= minC.chunkZ &&
    target.chunkZ <= maxC.chunkZ
  );
}
