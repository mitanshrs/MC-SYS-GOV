export interface MapOverlayImage {
  id: string;
  label: string;
  imageDataUrl: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  tallestY: number;
  recommendedCameraY: number;
  fovUsed: number;
  opacity: number;
  visible: boolean;
  createdAt: string;
  // Chunk-based capture metadata (16x16 aligned chunks + seed + version)
  isChunkBased?: boolean;
  chunkX?: number;
  chunkZ?: number;
  chunkSpan?: number;
  seedUsed?: string;
  versionUsed?: string;
  naturalPeakY?: number;
  usedNaturalPeak?: boolean;
  batchId?: string;
  batchLabel?: string;
  croppedFrom?: string;
}

export interface OverheadCameraPlan {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
  spanX: number;
  spanZ: number;
  maxSpan: number;
  tallestY: number;
  fovDeg: number;
  heightToAdd: number;
  recommendedCameraY: number;
  suggestedRenderDistanceChunks: number;
  tpCommand: string;
}

export interface WorldSeedConfigLocal {
  seed: string;
  versionId: string;
  edition: 'Bedrock' | 'Java';
  clientSelectedVersion: string;
  clientSelectedSeed: string;
  useClientLatestForUnderRender: boolean;
  nonRenderCutoffChunks: number | null;
  nonRenderChunkKeys: string[];
  renderOriginChunkX: number;
  renderOriginChunkZ: number;
}

const WORLD_SEED_LOCAL_KEY = 'civic_world_seed_config_v1';

export function loadLocalWorldSeedConfig(): WorldSeedConfigLocal {
  try {
    const raw = localStorage.getItem(WORLD_SEED_LOCAL_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<WorldSeedConfigLocal>;
      if (parsed && typeof parsed.seed === 'string') {
        return {
          seed: parsed.seed || '202612150',
          versionId: parsed.versionId || 'bedrock-1.21.50',
          edition: parsed.edition === 'Java' ? 'Java' : 'Bedrock',
          clientSelectedVersion: parsed.clientSelectedVersion || 'bedrock-1.21.80',
          clientSelectedSeed: typeof parsed.clientSelectedSeed === 'string' ? parsed.clientSelectedSeed : '',
          useClientLatestForUnderRender:
            parsed.useClientLatestForUnderRender !== undefined
              ? Boolean(parsed.useClientLatestForUnderRender)
              : true,
          nonRenderCutoffChunks:
            typeof parsed.nonRenderCutoffChunks === 'number' && parsed.nonRenderCutoffChunks >= 0
              ? parsed.nonRenderCutoffChunks
              : null,
          nonRenderChunkKeys: Array.isArray(parsed.nonRenderChunkKeys)
            ? parsed.nonRenderChunkKeys.filter((k): k is string => typeof k === 'string').slice(0, 200)
            : [],
          renderOriginChunkX:
            typeof parsed.renderOriginChunkX === 'number' ? parsed.renderOriginChunkX : 0,
          renderOriginChunkZ:
            typeof parsed.renderOriginChunkZ === 'number' ? parsed.renderOriginChunkZ : 0,
        };
      }
    }
  } catch {
    // ignore storage read error
  }
  return {
    seed: '202612150',
    versionId: 'bedrock-1.21.50',
    edition: 'Bedrock',
    clientSelectedVersion: 'bedrock-1.21.80',
    clientSelectedSeed: '',
    useClientLatestForUnderRender: true,
    nonRenderCutoffChunks: null,
    nonRenderChunkKeys: [],
    renderOriginChunkX: 0,
    renderOriginChunkZ: 0,
  };
}

export function saveLocalWorldSeedConfig(cfg: WorldSeedConfigLocal): void {
  try {
    localStorage.setItem(WORLD_SEED_LOCAL_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage write error
  }
}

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

export function computeOverheadCameraPlan(
  rawMinX: number,
  rawMaxX: number,
  rawMinZ: number,
  rawMaxZ: number,
  tallestY: number,
  fovDeg = 30
): OverheadCameraPlan {
  const minX = Math.min(rawMinX, rawMaxX);
  const maxX = Math.max(rawMinX, rawMaxX);
  const minZ = Math.min(rawMinZ, rawMaxZ);
  const maxZ = Math.max(rawMinZ, rawMaxZ);

  const spanX = Math.max(1, Math.abs(maxX - minX) + 1);
  const spanZ = Math.max(1, Math.abs(maxZ - minZ) + 1);
  const maxSpan = Math.max(spanX, spanZ);

  const clampedFov = Math.min(110, Math.max(30, Number(fovDeg) || 30));
  const halfFovRad = ((clampedFov / 2) * Math.PI) / 180;
  // Add +14 blocks headroom so edges & tall facades stay inside the crop frame
  const rawDistance = maxSpan / 2 / Math.tan(halfFovRad);
  const heightToAdd = Math.max(16, Math.ceil(rawDistance + 14));
  const safeTallest = Math.round(Number(tallestY) || 64);
  const recommendedCameraY = safeTallest + heightToAdd;
  const centerX = Math.round(((minX + maxX + 1) / 2) * 10) / 10;
  const centerZ = Math.round(((minZ + maxZ + 1) / 2) * 10) / 10;
  const suggestedRenderDistanceChunks = Math.max(8, Math.ceil(maxSpan / 32) + 4);

  return {
    minX,
    maxX,
    minZ,
    maxZ,
    centerX,
    centerZ,
    spanX,
    spanZ,
    maxSpan,
    tallestY: safeTallest,
    fovDeg: clampedFov,
    heightToAdd,
    recommendedCameraY,
    suggestedRenderDistanceChunks,
    tpCommand: `/tp @s ${centerX} ${recommendedCameraY} ${centerZ} 0 90`,
  };
}

const DB_NAME = 'civic_world_map_v1';
const DB_VERSION = 1;
const STORE_NAME = 'map_overlays';

function openMapDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open map IndexedDB'));
  });
}

export async function loadMapOverlays(): Promise<MapOverlayImage[]> {
  try {
    const db = await openMapDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = (req.result || []) as MapOverlayImage[];
        rows.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
        resolve(rows);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveMapOverlay(overlay: MapOverlayImage): Promise<void> {
  const db = await openMapDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(overlay);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteMapOverlay(id: string): Promise<void> {
  const db = await openMapDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
