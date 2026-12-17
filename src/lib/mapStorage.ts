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
  const centerX = Math.round(((minX + maxX) / 2) * 10) / 10;
  const centerZ = Math.round(((minZ + maxZ) / 2) * 10) / 10;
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
