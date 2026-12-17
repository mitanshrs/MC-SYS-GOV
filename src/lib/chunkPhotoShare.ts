import JSZip from 'jszip';
import {
  clearAllMapOverlays,
  deleteMapOverlay,
  loadMapOverlays,
  MapOverlayImage,
  saveMapOverlaysBatch,
} from './mapStorage';

export interface ChunkPhotoManifestTile extends Omit<MapOverlayImage, 'imageDataUrl'> {
  fileName: string;
}

export interface ChunkPhotoBundleManifest {
  format: 'civic_chunk_photos_v1';
  exportedAt: string;
  tileCount: number;
  seedUsed?: string;
  versionUsed?: string;
  tiles: ChunkPhotoManifestTile[];
}

export type ChunkImportMergeMode = 'replace_matching' | 'keep_existing' | 'replace_all';

function dataUrlToUint8Array(dataUrl: string): { bytes: Uint8Array; ext: string } {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    return { bytes: new Uint8Array(), ext: 'png' };
  }
  const header = dataUrl.slice(0, commaIdx);
  const b64 = dataUrl.slice(commaIdx + 1);
  let ext = 'png';
  if (header.includes('image/jpeg') || header.includes('image/jpg')) ext = 'jpg';
  else if (header.includes('image/webp')) ext = 'webp';

  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { bytes, ext };
}

function uint8ArrayToDataUrl(bytes: Uint8Array, ext: string): string {
  const mime =
    ext === 'jpg' || ext === 'jpeg'
      ? 'image/jpeg'
      : ext === 'webp'
      ? 'image/webp'
      : 'image/png';
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

function sanitizeOverlayRecord(
  raw: Partial<MapOverlayImage>,
  imageDataUrl: string,
  fallbackIndex: number
): MapOverlayImage | null {
  if (!imageDataUrl || !imageDataUrl.startsWith('data:image/')) return null;
  const minX = Number(raw.minX);
  const maxX = Number(raw.maxX);
  const minZ = Number(raw.minZ);
  const maxZ = Number(raw.maxZ);
  if (![minX, maxX, minZ, maxZ].every((n) => Number.isFinite(n))) return null;

  const normalizedMinX = Math.min(minX, maxX);
  const normalizedMaxX = Math.max(minX, maxX);
  const normalizedMinZ = Math.min(minZ, maxZ);
  const normalizedMaxZ = Math.max(minZ, maxZ);

  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `imp_${Date.now()}_${fallbackIndex}`,
    label:
      typeof raw.label === 'string' && raw.label.trim()
        ? raw.label.trim()
        : `Chunk Tile (${normalizedMinX}, ${normalizedMinZ})`,
    imageDataUrl,
    minX: normalizedMinX,
    maxX: normalizedMaxX,
    minZ: normalizedMinZ,
    maxZ: normalizedMaxZ,
    tallestY: Number.isFinite(Number(raw.tallestY)) ? Number(raw.tallestY) : 73,
    recommendedCameraY: Number.isFinite(Number(raw.recommendedCameraY))
      ? Number(raw.recommendedCameraY)
      : 384,
    fovUsed: Number.isFinite(Number(raw.fovUsed)) ? Number(raw.fovUsed) : 30,
    opacity:
      Number.isFinite(Number(raw.opacity)) && Number(raw.opacity) > 0
        ? Math.min(1, Number(raw.opacity))
        : 0.92,
    visible: raw.visible !== false,
    createdAt:
      typeof raw.createdAt === 'string' && raw.createdAt
        ? raw.createdAt
        : new Date().toISOString(),
    isChunkBased: raw.isChunkBased ?? true,
    chunkX: Number.isFinite(Number(raw.chunkX))
      ? Number(raw.chunkX)
      : Math.floor(normalizedMinX / 16),
    chunkZ: Number.isFinite(Number(raw.chunkZ))
      ? Number(raw.chunkZ)
      : Math.floor(normalizedMinZ / 16),
    chunkSpan: Number.isFinite(Number(raw.chunkSpan)) ? Math.max(1, Number(raw.chunkSpan)) : 1,
    seedUsed: typeof raw.seedUsed === 'string' ? raw.seedUsed : undefined,
    versionUsed: typeof raw.versionUsed === 'string' ? raw.versionUsed : undefined,
    naturalPeakY: Number.isFinite(Number(raw.naturalPeakY)) ? Number(raw.naturalPeakY) : undefined,
    usedNaturalPeak: Boolean(raw.usedNaturalPeak),
    batchId: typeof raw.batchId === 'string' ? raw.batchId : undefined,
    batchLabel: typeof raw.batchLabel === 'string' ? raw.batchLabel : undefined,
    croppedFrom: typeof raw.croppedFrom === 'string' ? raw.croppedFrom : undefined,
  };
}

export async function buildChunkPhotosZipBlob(
  overlays: MapOverlayImage[],
  meta?: { seedUsed?: string; versionUsed?: string }
): Promise<{ blob: Blob; fileName: string; tileCount: number }> {
  const zip = new JSZip();
  const tilesFolder = zip.folder('tiles');
  const manifestTiles: ChunkPhotoManifestTile[] = [];

  overlays.forEach((ov, idx) => {
    const { imageDataUrl, ...rest } = ov;
    const { bytes, ext } = dataUrlToUint8Array(imageDataUrl);
    if (bytes.length === 0) return;
    const safeChunkTag =
      ov.chunkX !== undefined && ov.chunkZ !== undefined
        ? `c_${ov.chunkX}_${ov.chunkZ}`
        : `box_${ov.minX}_${ov.minZ}`;
    const fileName = `tiles/${String(idx + 1).padStart(4, '0')}_${safeChunkTag}.${ext}`;
    if (tilesFolder) {
      tilesFolder.file(`${String(idx + 1).padStart(4, '0')}_${safeChunkTag}.${ext}`, bytes);
    } else {
      zip.file(fileName, bytes);
    }
    manifestTiles.push({
      ...rest,
      fileName,
    });
  });

  const manifest: ChunkPhotoBundleManifest = {
    format: 'civic_chunk_photos_v1',
    exportedAt: new Date().toISOString(),
    tileCount: manifestTiles.length,
    seedUsed: meta?.seedUsed,
    versionUsed: meta?.versionUsed,
    tiles: manifestTiles,
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const dateTag = new Date().toISOString().slice(0, 10);
  const fileName = `civic-map-chunks-${manifestTiles.length}tiles-${dateTag}.civicchunks.zip`;
  return { blob, fileName, tileCount: manifestTiles.length };
}

export function buildChunkPhotosJsonBlob(
  overlays: MapOverlayImage[],
  meta?: { seedUsed?: string; versionUsed?: string }
): { blob: Blob; fileName: string; tileCount: number } {
  const payload = {
    format: 'civic_chunk_photos_json_v1',
    exportedAt: new Date().toISOString(),
    tileCount: overlays.length,
    seedUsed: meta?.seedUsed,
    versionUsed: meta?.versionUsed,
    overlays,
  };
  const blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
  const dateTag = new Date().toISOString().slice(0, 10);
  const fileName = `civic-map-chunks-${overlays.length}tiles-${dateTag}.civicchunks.json`;
  return { blob, fileName, tileCount: overlays.length };
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function shareChunkPhotosBundle(
  overlays: MapOverlayImage[],
  meta?: { seedUsed?: string; versionUsed?: string }
): Promise<{ method: 'web_share' | 'download'; fileName: string; tileCount: number }> {
  const { blob, fileName, tileCount } = await buildChunkPhotosZipBlob(overlays, meta);
  const file = new File([blob], fileName, { type: 'application/zip' });
  const nav = navigator as Navigator & {
    canShare?: (data: { files?: File[] }) => boolean;
    share?: (data: { files?: File[]; title?: string; text?: string }) => Promise<void>;
  };

  if (typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
    try {
      await nav.share({
        title: `Civic Atlas Chunk Photos (${tileCount} tiles)`,
        text: `Shared ${tileCount} aligned Minecraft chunk map photos for cross-device import.`,
        files: [file],
      });
      return { method: 'web_share', fileName, tileCount };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err;
      }
      // Fall back to direct file download when system share sheet rejects files
    }
  }

  triggerBlobDownload(blob, fileName);
  return { method: 'download', fileName, tileCount };
}

export async function parseChunkPhotosImportFile(file: File): Promise<{
  tiles: MapOverlayImage[];
  seedUsed?: string;
  versionUsed?: string;
}> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json') || lower.endsWith('.civicchunks.json')) {
    const text = await file.text();
    const parsed = JSON.parse(text) as {
      overlays?: Partial<MapOverlayImage>[];
      tiles?: Partial<MapOverlayImage>[];
      seedUsed?: string;
      versionUsed?: string;
    };
    const arr = Array.isArray(parsed)
      ? (parsed as Partial<MapOverlayImage>[])
      : Array.isArray(parsed?.overlays)
      ? parsed.overlays
      : Array.isArray(parsed?.tiles)
      ? parsed.tiles
      : [];
    const tiles: MapOverlayImage[] = [];
    arr.forEach((item, idx) => {
      const clean = sanitizeOverlayRecord(item, item.imageDataUrl || '', idx);
      if (clean) tiles.push(clean);
    });
    return {
      tiles,
      seedUsed: !Array.isArray(parsed) ? parsed?.seedUsed : undefined,
      versionUsed: !Array.isArray(parsed) ? parsed?.versionUsed : undefined,
    };
  }

  // .zip / .civicchunks.zip
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const manifestFile = zip.file('manifest.json');
  if (!manifestFile) {
    throw new Error('Missing manifest.json inside chunk photo archive.');
  }
  const manifest = JSON.parse(await manifestFile.async('string')) as ChunkPhotoBundleManifest;
  if (!manifest || !Array.isArray(manifest.tiles)) {
    throw new Error('Invalid chunk photo manifest.');
  }

  const tiles: MapOverlayImage[] = [];
  for (let i = 0; i < manifest.tiles.length; i++) {
    const meta = manifest.tiles[i];
    const entry = zip.file(meta.fileName);
    if (!entry) continue;
    const bytes = await entry.async('uint8array');
    const ext = meta.fileName.split('.').pop()?.toLowerCase() || 'png';
    const dataUrl = uint8ArrayToDataUrl(bytes, ext);
    const clean = sanitizeOverlayRecord(meta, dataUrl, i);
    if (clean) tiles.push(clean);
  }

  return {
    tiles,
    seedUsed: manifest.seedUsed,
    versionUsed: manifest.versionUsed,
  };
}

export async function mergeImportedChunkOverlays(
  incomingTiles: MapOverlayImage[],
  mode: ChunkImportMergeMode = 'replace_matching'
): Promise<{
  savedCount: number;
  replacedCount: number;
  skippedCount: number;
  allOverlays: MapOverlayImage[];
}> {
  if (incomingTiles.length === 0) {
    return {
      savedCount: 0,
      replacedCount: 0,
      skippedCount: 0,
      allOverlays: await loadMapOverlays(),
    };
  }

  if (mode === 'replace_all') {
    await clearAllMapOverlays();
    await saveMapOverlaysBatch(incomingTiles);
    return {
      savedCount: incomingTiles.length,
      replacedCount: 0,
      skippedCount: 0,
      allOverlays: await loadMapOverlays(),
    };
  }

  const existing = await loadMapOverlays();
  const toDeleteIds = new Set<string>();
  const toSave: MapOverlayImage[] = [];
  let replacedCount = 0;
  let skippedCount = 0;

  const matchesFootprint = (a: MapOverlayImage, b: MapOverlayImage) =>
    a.id === b.id ||
    (a.minX === b.minX && a.maxX === b.maxX && a.minZ === b.minZ && a.maxZ === b.maxZ);

  for (const tile of incomingTiles) {
    const clashes = existing.filter((ex) => matchesFootprint(ex, tile));
    if (mode === 'keep_existing' && clashes.length > 0) {
      skippedCount += 1;
      continue;
    }
    if (clashes.length > 0) {
      replacedCount += 1;
      for (const c of clashes) {
        if (c.id !== tile.id) toDeleteIds.add(c.id);
      }
    }
    toSave.push(tile);
  }

  for (const id of toDeleteIds) {
    await deleteMapOverlay(id);
  }
  await saveMapOverlaysBatch(toSave);

  return {
    savedCount: toSave.length,
    replacedCount,
    skippedCount,
    allOverlays: await loadMapOverlays(),
  };
}
