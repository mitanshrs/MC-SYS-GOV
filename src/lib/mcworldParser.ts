import JSZip from 'jszip';
import { deriveBoxPinInfo } from './chunkPinCode';
import { generateDocId } from './currency';
import { MapFeature, MapFeatureKind } from '../types/civic';

export interface McworldParseResult {
  worldName: string;
  edition: 'Bedrock' | 'Java' | 'Archive';
  spawn?: { x: number; y: number; z: number };
  limitedOrigin?: { x: number; y: number; z: number; width?: number; depth?: number };
  seed?: string;
  gameTypeLabel?: string;
  generatorLabel?: string;
  dbFileCount: number;
  dbTotalBytes: number;
  mcaRegionCount: number;
  iconDataUrl?: string;
  summaryLines: string[];
  features: Omit<MapFeature, 'id'>[];
}

interface NbtCursor {
  view: DataView;
  bytes: Uint8Array;
  offset: number;
  littleEndian: boolean;
}

const textDecoder = new TextDecoder('utf-8');

function ensureBytes(cur: NbtCursor, needed: number): boolean {
  return cur.offset >= 0 && cur.offset + needed <= cur.bytes.byteLength;
}

function readU8(cur: NbtCursor): number {
  if (!ensureBytes(cur, 1)) throw new Error('NBT EOF');
  const v = cur.view.getUint8(cur.offset);
  cur.offset += 1;
  return v;
}

function readI8(cur: NbtCursor): number {
  if (!ensureBytes(cur, 1)) throw new Error('NBT EOF');
  const v = cur.view.getInt8(cur.offset);
  cur.offset += 1;
  return v;
}

function readU16(cur: NbtCursor): number {
  if (!ensureBytes(cur, 2)) throw new Error('NBT EOF');
  const v = cur.view.getUint16(cur.offset, cur.littleEndian);
  cur.offset += 2;
  return v;
}

function readI16(cur: NbtCursor): number {
  if (!ensureBytes(cur, 2)) throw new Error('NBT EOF');
  const v = cur.view.getInt16(cur.offset, cur.littleEndian);
  cur.offset += 2;
  return v;
}

function readI32(cur: NbtCursor): number {
  if (!ensureBytes(cur, 4)) throw new Error('NBT EOF');
  const v = cur.view.getInt32(cur.offset, cur.littleEndian);
  cur.offset += 4;
  return v;
}

function readI64AsString(cur: NbtCursor): string {
  if (!ensureBytes(cur, 8)) throw new Error('NBT EOF');
  const hi = cur.view.getInt32(cur.offset + (cur.littleEndian ? 4 : 0), cur.littleEndian);
  const lo = cur.view.getUint32(cur.offset + (cur.littleEndian ? 0 : 4), cur.littleEndian);
  cur.offset += 8;
  try {
    const val = (BigInt(hi) << 32n) | BigInt(lo);
    return val.toString();
  } catch {
    return `${hi}:${lo}`;
  }
}

function readF32(cur: NbtCursor): number {
  if (!ensureBytes(cur, 4)) throw new Error('NBT EOF');
  const v = cur.view.getFloat32(cur.offset, cur.littleEndian);
  cur.offset += 4;
  return v;
}

function readF64(cur: NbtCursor): number {
  if (!ensureBytes(cur, 8)) throw new Error('NBT EOF');
  const v = cur.view.getFloat64(cur.offset, cur.littleEndian);
  cur.offset += 8;
  return v;
}

function readNbtString(cur: NbtCursor): string {
  const len = readU16(cur);
  if (len === 0) return '';
  if (!ensureBytes(cur, len)) throw new Error('NBT string EOF');
  const slice = cur.bytes.subarray(cur.offset, cur.offset + len);
  cur.offset += len;
  return textDecoder.decode(slice);
}

type NbtValue =
  | number
  | string
  | NbtValue[]
  | { [key: string]: NbtValue }
  | null;

function readTagPayload(cur: NbtCursor, tagType: number, depth = 0): NbtValue {
  if (depth > 28) throw new Error('NBT max depth exceeded');
  switch (tagType) {
    case 0:
      return null;
    case 1:
      return readI8(cur);
    case 2:
      return readI16(cur);
    case 3:
      return readI32(cur);
    case 4:
      return readI64AsString(cur);
    case 5:
      return readF32(cur);
    case 6:
      return readF64(cur);
    case 7: {
      const len = Math.max(0, readI32(cur));
      if (!ensureBytes(cur, len)) throw new Error('NBT byte array EOF');
      cur.offset += len;
      return `[byte[${len}]]`;
    }
    case 8:
      return readNbtString(cur);
    case 9: {
      const elemType = readU8(cur);
      const count = Math.max(0, Math.min(readI32(cur), 5000));
      const arr: NbtValue[] = [];
      for (let i = 0; i < count; i++) {
        arr.push(readTagPayload(cur, elemType, depth + 1));
      }
      return arr;
    }
    case 10: {
      const obj: { [key: string]: NbtValue } = {};
      let safety = 0;
      while (cur.offset < cur.bytes.byteLength && safety < 4096) {
        safety += 1;
        const childType = readU8(cur);
        if (childType === 0) break;
        const childName = readNbtString(cur);
        obj[childName] = readTagPayload(cur, childType, depth + 1);
      }
      return obj;
    }
    case 11: {
      const len = Math.max(0, readI32(cur));
      if (!ensureBytes(cur, len * 4)) throw new Error('NBT int array EOF');
      const ints: number[] = [];
      for (let i = 0; i < len && i < 64; i++) {
        ints.push(cur.view.getInt32(cur.offset + i * 4, cur.littleEndian));
      }
      cur.offset += len * 4;
      return ints;
    }
    case 12: {
      const len = Math.max(0, readI32(cur));
      if (!ensureBytes(cur, len * 8)) throw new Error('NBT long array EOF');
      cur.offset += len * 8;
      return `[long[${len}]]`;
    }
    default:
      throw new Error(`Unknown NBT tag ${tagType}`);
  }
}

async function gunzipIfNeeded(raw: Uint8Array): Promise<Uint8Array> {
  if (raw.byteLength >= 2 && raw[0] === 0x1f && raw[1] === 0x8b && typeof DecompressionStream !== 'undefined') {
    const copy = new Uint8Array(raw.byteLength);
    copy.set(raw);
    const ds = new DecompressionStream('gzip');
    const buf = await new Response(new Blob([copy]).stream().pipeThrough(ds)).arrayBuffer();
    return new Uint8Array(buf);
  }
  return raw;
}

function parseNbtRoot(
  bytes: Uint8Array,
  startOffset: number,
  littleEndian: boolean
): Record<string, NbtValue> | null {
  try {
    const cur: NbtCursor = {
      view: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      bytes,
      offset: startOffset,
      littleEndian,
    };
    const rootType = readU8(cur);
    if (rootType !== 10) return null;
    readNbtString(cur); // root tag name (usually empty)
    const rootVal = readTagPayload(cur, 10, 0);
    if (rootVal && typeof rootVal === 'object' && !Array.isArray(rootVal)) {
      return rootVal as Record<string, NbtValue>;
    }
    return null;
  } catch {
    return null;
  }
}

function asNum(v: NbtValue | undefined): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return undefined;
}

function asStr(v: NbtValue | undefined): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function gameTypeName(v: number | undefined): string | undefined {
  switch (v) {
    case 0:
      return 'Survival';
    case 1:
      return 'Creative';
    case 2:
      return 'Adventure';
    case 3:
      return 'Spectator';
    default:
      return undefined;
  }
}

function generatorName(v: number | undefined): string | undefined {
  switch (v) {
    case 0:
      return 'Old / Finite World';
    case 1:
      return 'Infinite Overworld';
    case 2:
      return 'Flat World';
    default:
      return undefined;
  }
}

export async function parseMcworldOrZipFile(
  file: File,
  operatorMark: string,
  validKinds: Set<string>
): Promise<McworldParseResult> {
  const buf = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);

  const entries = Object.values(zip.files).filter((f) => !f.dir);
  const findByEnding = (suffix: string) => {
    const low = suffix.toLowerCase();
    return entries.find((e) => {
      const n = e.name.toLowerCase();
      return n === low || n.endsWith(`/${low}`);
    });
  };

  let worldName = file.name.replace(/\.(mcworld|zip)$/i, '');
  let edition: 'Bedrock' | 'Java' | 'Archive' = file.name.toLowerCase().endsWith('.mcworld')
    ? 'Bedrock'
    : 'Archive';
  let spawn: McworldParseResult['spawn'];
  let limitedOrigin: McworldParseResult['limitedOrigin'];
  let seed: string | undefined;
  let gameTypeLabel: string | undefined;
  let generatorLabel: string | undefined;
  let iconDataUrl: string | undefined;

  const features: Omit<MapFeature, 'id'>[] = [];
  const summaryLines: string[] = [];

  // 1. Read levelname.txt if present
  const levelNameEntry = findByEnding('levelname.txt');
  if (levelNameEntry) {
    const txt = (await levelNameEntry.async('string')).trim();
    if (txt) worldName = txt;
  }

  // 2. Read world_icon.jpeg / world_icon.png if present (client preview only)
  const iconEntry = findByEnding('world_icon.jpeg') || findByEnding('world_icon.png');
  if (iconEntry) {
    try {
      const iconBytes = await iconEntry.async('base64');
      const mime = iconEntry.name.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
      iconDataUrl = `data:${mime};base64,${iconBytes}`;
    } catch {
      // ignore preview error
    }
  }

  // 3. Parse level.dat (Bedrock LE header or Java GZIP BE NBT)
  const levelDatEntry = findByEnding('level.dat');
  if (levelDatEntry) {
    const raw = await levelDatEntry.async('uint8array');
    const decompressed = await gunzipIfNeeded(raw);
    const wasGzipped = decompressed !== raw;

    let root: Record<string, NbtValue> | null = null;
    if (!wasGzipped && raw.byteLength > 12) {
      // Bedrock level.dat: 8-byte header [int32 version][int32 byteLen] + LE NBT
      root = parseNbtRoot(raw, 8, true);
      if (root) edition = 'Bedrock';
    }
    if (!root) {
      root = parseNbtRoot(decompressed, 0, false);
      if (root) edition = 'Java';
    }
    if (!root) {
      root = parseNbtRoot(decompressed, 0, true);
    }

    if (root) {
      const dataNode =
        root.Data && typeof root.Data === 'object' && !Array.isArray(root.Data)
          ? (root.Data as Record<string, NbtValue>)
          : root;

      const nbtName = asStr(dataNode.LevelName);
      if (nbtName && !levelNameEntry) worldName = nbtName;

      const sx = asNum(dataNode.SpawnX);
      const sy = asNum(dataNode.SpawnY);
      const sz = asNum(dataNode.SpawnZ);
      if (sx !== undefined && sz !== undefined) {
        spawn = {
          x: Math.round(sx),
          y: sy !== undefined ? Math.round(sy) : 64,
          z: Math.round(sz),
        };
      }

      const lox = asNum(dataNode.LimitedWorldOriginX);
      const loy = asNum(dataNode.LimitedWorldOriginY);
      const loz = asNum(dataNode.LimitedWorldOriginZ);
      const lWidth = asNum(dataNode.limitedWorldWidth);
      const lDepth = asNum(dataNode.limitedWorldDepth);
      if (lox !== undefined && loz !== undefined) {
        limitedOrigin = {
          x: Math.round(lox),
          y: loy !== undefined ? Math.round(loy) : 64,
          z: Math.round(loz),
          width: lWidth ? Math.round(lWidth) : undefined,
          depth: lDepth ? Math.round(lDepth) : undefined,
        };
      }

      seed = asStr(dataNode.RandomSeed) ?? (asNum(dataNode.RandomSeed) !== undefined ? String(asNum(dataNode.RandomSeed)) : undefined);
      gameTypeLabel = gameTypeName(asNum(dataNode.GameType));
      generatorLabel = generatorName(asNum(dataNode.Generator));

      // Extract Spawn Hub Landmark & District Boundary if spawn exists
      if (spawn) {
        const spMinX = spawn.x - 8;
        const spMaxX = spawn.x + 8;
        const spMinZ = spawn.z - 8;
        const spMaxZ = spawn.z + 8;
        features.push({
          docId: generateDocId('MAP', 'SPN'),
          kind: 'landmark',
          name: `${worldName} — World Spawn`,
          areaCode: 'SPAWN',
          pinCode: deriveBoxPinInfo(spMinX, spMaxX, spMinZ, spMaxZ).primaryPin,
          status: 'Active Spawn',
          minX: spMinX,
          maxX: spMaxX,
          minY: Math.max(-64, spawn.y - 4),
          maxY: Math.min(320, spawn.y + 24),
          minZ: spMinZ,
          maxZ: spMaxZ,
          notes: `Imported from ${file.name} (${edition})${seed ? ` · Seed ${seed}` : ''}${gameTypeLabel ? ` · ${gameTypeLabel}` : ''}`,
          madeByMark: operatorMark,
          approvedByMark: operatorMark,
        });

        if (limitedOrigin && limitedOrigin.width && limitedOrigin.depth && asNum(dataNode.Generator) === 0) {
          const halfW = Math.max(16, Math.floor((limitedOrigin.width * 16) / 2));
          const halfD = Math.max(16, Math.floor((limitedOrigin.depth * 16) / 2));
          const bMinX = limitedOrigin.x - halfW;
          const bMaxX = limitedOrigin.x + halfW;
          const bMinZ = limitedOrigin.z - halfD;
          const bMaxZ = limitedOrigin.z + halfD;
          features.push({
            docId: generateDocId('MAP', 'BND'),
            kind: 'border',
            name: `${worldName} Finite World Border`,
            areaCode: 'WORLD',
            pinCode: deriveBoxPinInfo(bMinX, bMaxX, bMinZ, bMaxZ).primaryPin,
            status: 'Finite Border',
            minX: bMinX,
            maxX: bMaxX,
            minY: -64,
            maxY: 320,
            minZ: bMinZ,
            maxZ: bMaxZ,
            notes: `${generatorLabel || 'Finite World'} from ${file.name}`,
            madeByMark: operatorMark,
            approvedByMark: operatorMark,
          });
        } else {
          const cMinX = spawn.x - 64;
          const cMaxX = spawn.x + 64;
          const cMinZ = spawn.z - 64;
          const cMaxZ = spawn.z + 64;
          features.push({
            docId: generateDocId('MAP', 'CTY'),
            kind: 'city_boundary',
            name: `${worldName} — Central Mapped Sector`,
            areaCode: 'MC-01',
            pinCode: deriveBoxPinInfo(cMinX, cMaxX, cMinZ, cMaxZ).primaryPin,
            status: 'Spawn Sector',
            minX: cMinX,
            maxX: cMaxX,
            minY: -64,
            maxY: 320,
            minZ: cMinZ,
            maxZ: cMaxZ,
            notes: `Central 128×128 survey around World Spawn (${spawn.x}, ${spawn.y}, ${spawn.z})`,
            madeByMark: operatorMark,
            approvedByMark: operatorMark,
          });
        }
      }
    }
  }

  // 4. Inspect Bedrock db/*.ldb and db/*.log files
  const dbEntries = entries.filter((e) => {
    const low = e.name.toLowerCase();
    return (low.includes('db/') || low.startsWith('db\\')) && (low.endsWith('.ldb') || low.endsWith('.log') || low.includes('manifest'));
  });
  let dbTotalBytes = 0;
  for (const d of dbEntries) {
    try {
      const b = await d.async('uint8array');
      dbTotalBytes += b.byteLength;
    } catch {
      // ignore
    }
  }
  if (dbEntries.length > 0 && edition === 'Archive') {
    edition = 'Bedrock';
  }

  // 5. Parse any .mca region files inside the archive (Java or converted archives)
  let mcaRegionCount = 0;
  for (const entry of entries) {
    const base = entry.name.split(/[/\\]/).pop()?.toLowerCase() || '';
    const mcaMatch = base.match(/^r\.(-?\d+)\.(-?\d+)\.mca$/);
    if (!mcaMatch) continue;
    mcaRegionCount += 1;
    const rx = Number(mcaMatch[1]);
    const rz = Number(mcaMatch[2]);
    const minX = rx * 512;
    const maxX = minX + 511;
    const minZ = rz * 512;
    const maxZ = minZ + 511;
    let populatedChunks = 0;
    try {
      const bytes = await entry.async('uint8array');
      const view = new DataView(bytes.buffer, bytes.byteOffset, Math.min(4096, bytes.byteLength));
      for (let i = 0; i < 1024 && i * 4 + 3 < view.byteLength; i++) {
        if ((view.getUint32(i * 4, false) >> 8) !== 0) populatedChunks += 1;
      }
    } catch {
      // ignore
    }
    features.push({
      docId: generateDocId('MAP', 'REG'),
      kind: populatedChunks > 0 ? 'gov_land' : 'no_info',
      name: `Region (${rx}, ${rz}) · ${populatedChunks}/1024 chunks`,
      areaCode: 'MC',
      pinCode: deriveBoxPinInfo(minX, maxX, minZ, maxZ).primaryPin,
      status: populatedChunks > 0 ? 'Scanned Region' : 'Unexplored',
      minX,
      maxX,
      minY: -64,
      maxY: 320,
      minZ,
      maxZ,
      notes: `Extracted from ${entry.name} inside ${file.name}`,
      madeByMark: operatorMark,
      approvedByMark: operatorMark,
    });
  }

  // 6. Scan custom JSON/CSV zone overlays bundled inside the archive (skipping pack manifest files)
  for (const entry of entries) {
    const low = entry.name.toLowerCase();
    const base = low.split(/[/\\]/).pop() || '';
    if (
      !low.endsWith('.json') ||
      base === 'manifest.json' ||
      base.startsWith('world_behavior_packs') ||
      base.startsWith('world_resource_packs')
    ) {
      continue;
    }
    try {
      const text = await entry.async('string');
      const parsed = JSON.parse(text);
      const list: unknown[] = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.mapFeatures)
        ? parsed.mapFeatures
        : Array.isArray(parsed?.zones)
        ? parsed.zones
        : [];
      for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue;
        const obj = raw as Record<string, unknown>;
        const x1 = Number(obj.minX ?? obj.x1);
        const x2 = Number(obj.maxX ?? obj.x2 ?? x1);
        const z1 = Number(obj.minZ ?? obj.z1);
        const z2 = Number(obj.maxZ ?? obj.z2 ?? z1);
        if (!Number.isFinite(x1) || !Number.isFinite(z1)) continue;
        const y1 = Number(obj.minY ?? obj.y1 ?? 64);
        const y2 = Number(obj.maxY ?? obj.y2 ?? y1);
        const rawKind = String(obj.kind || obj.type || 'no_info');
        const kind = (validKinds.has(rawKind) ? rawKind : 'no_info') as MapFeatureKind;
        const bx1 = Math.min(x1, x2);
        const bx2 = Math.max(x1, x2);
        const bz1 = Math.min(z1, z2);
        const bz2 = Math.max(z1, z2);
        features.push({
          docId: generateDocId('MAP', 'MCW'),
          kind,
          name: String(obj.name || obj.id || base.replace(/\.json$/i, '')).slice(0, 120),
          areaCode: typeof obj.areaCode === 'string' ? obj.areaCode : undefined,
          pinCode: deriveBoxPinInfo(bx1, bx2, bz1, bz2).primaryPin,
          status: typeof obj.status === 'string' ? obj.status : 'Imported from MCWorld',
          minX: bx1,
          maxX: bx2,
          minY: Math.min(y1, y2),
          maxY: Math.max(y1, y2),
          minZ: bz1,
          maxZ: bz2,
          notes: `Bundled in ${entry.name} (${file.name})`,
          madeByMark: operatorMark,
          approvedByMark: operatorMark,
        });
      }
    } catch {
      // ignore non-zone json
    }
  }

  summaryLines.push(`${file.name} (${edition})`);
  summaryLines.push(`World: "${worldName}"`);
  if (spawn) summaryLines.push(`Spawn: (${spawn.x}, ${spawn.y}, ${spawn.z})`);
  if (gameTypeLabel) summaryLines.push(`Mode: ${gameTypeLabel}`);
  if (dbEntries.length > 0) {
    summaryLines.push(`Bedrock DB: ${dbEntries.length} files (${(dbTotalBytes / 1024).toFixed(1)} KB)`);
  }
  if (mcaRegionCount > 0) summaryLines.push(`Anvil Regions: ${mcaRegionCount}`);
  summaryLines.push(`Ready to map: ${features.length} zone(s)`);

  return {
    worldName,
    edition,
    spawn,
    limitedOrigin,
    seed,
    gameTypeLabel,
    generatorLabel,
    dbFileCount: dbEntries.length,
    dbTotalBytes,
    mcaRegionCount,
    iconDataUrl,
    summaryLines,
    features,
  };
}
