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

export const DEFAULT_FIXED_CAMERA_Y = 384;
export const DEFAULT_CAMERA_YAW_DEG = 180;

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
  fovScaleMultiplier: number;
  yawDeg: number;
  isFixedHeight: boolean;
  heightToAdd: number;
  effectiveEyeDistance: number;
  recommendedCameraY: number;
  suggestedRenderDistanceChunks: number;
  tpCommand: string;
}

export function computeRegionHeightAllowance(naturalGroundY: number): {
  isTallRegion: boolean;
  referencePlaneY: number;
  maxBuildingY: number;
} {
  const ground = Math.round(Number(naturalGroundY) || 64);
  if (ground > 100) {
    return {
      isTallRegion: true,
      referencePlaneY: ground,
      maxBuildingY: ground + 100,
    };
  }
  return {
    isTallRegion: false,
    referencePlaneY: 73,
    maxBuildingY: 73,
  };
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
  fovDeg = 30,
  options?: {
    fixedCameraY?: number | null;
    yawDeg?: number;
    fovScaleMultiplier?: number;
  }
): OverheadCameraPlan {
  const minX = Math.min(rawMinX, rawMaxX);
  const maxX = Math.max(rawMinX, rawMaxX);
  const minZ = Math.min(rawMinZ, rawMaxZ);
  const maxZ = Math.max(rawMinZ, rawMaxZ);

  const spanX = Math.max(1, Math.abs(maxX - minX) + 1);
  const spanZ = Math.max(1, Math.abs(maxZ - minZ) + 1);
  const maxSpan = Math.max(spanX, spanZ);

  const clampedFov = Math.min(110, Math.max(30, Number(fovDeg) || 30));
  const fovScaleMultiplier =
    typeof options?.fovScaleMultiplier === 'number' && Number.isFinite(options.fovScaleMultiplier)
      ? Math.max(0.85, Math.min(1.35, options.fovScaleMultiplier))
      : 1.0; // Default 1.00x exact FOV (when hovering still / "FOV Altered by Gameplay" OFF)
  const halfFovRad = ((clampedFov / 2) * Math.PI) / 180;
  const safeTallest = Math.round(Number(tallestY) || 73);

  const useFixed = options?.fixedCameraY !== null;
  const rawFixed =
    typeof options?.fixedCameraY === 'number' && Number.isFinite(options.fixedCameraY)
      ? Math.round(options.fixedCameraY)
      : DEFAULT_FIXED_CAMERA_Y;

  const autoDistance = maxSpan / 2 / Math.tan(halfFovRad);
  const autoHeightToAdd = Math.max(16, Math.ceil(autoDistance + 14));

  const recommendedCameraY = useFixed
    ? Math.max(safeTallest + 16, rawFixed)
    : safeTallest + autoHeightToAdd;
  const heightToAdd = Math.max(16, recommendedCameraY - safeTallest);
  // Standing/flying camera lens sits 1.62 blocks above /tp feet coordinates
  const effectiveEyeDistance = heightToAdd + 1.62;
  const yawDeg =
    typeof options?.yawDeg === 'number' && Number.isFinite(options.yawDeg)
      ? Math.round(options.yawDeg)
      : DEFAULT_CAMERA_YAW_DEG;

  const centerX = Math.round(((minX + maxX + 1) / 2) * 10) / 10;
  const centerZ = Math.round(((minZ + maxZ + 1) / 2) * 10) / 10;
  const suggestedRenderDistanceChunks = Math.max(
    12,
    Math.ceil((effectiveEyeDistance * Math.tan(halfFovRad) * fovScaleMultiplier) / 16) + 4
  );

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
    fovScaleMultiplier,
    yawDeg,
    isFixedHeight: useFixed,
    heightToAdd,
    effectiveEyeDistance,
    recommendedCameraY,
    suggestedRenderDistanceChunks,
    tpCommand: `/tp @s ${centerX} ${recommendedCameraY} ${centerZ} ${yawDeg} 90`,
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

export async function saveMapOverlaysBatch(overlays: MapOverlayImage[]): Promise<void> {
  if (overlays.length === 0) return;
  const db = await openMapDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    for (const ov of overlays) {
      store.put(ov);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearAllMapOverlays(): Promise<void> {
  const db = await openMapDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
