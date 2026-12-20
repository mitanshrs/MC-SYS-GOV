import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { GalleryTerrainItem } from '../types/civic';

export const CLOUDINARY_CLOUD_NAME = 'zwiyztyc';
export const CLOUDINARY_UPLOAD_PRESET = 'Mc-gov-sys';
export const CLOUDINARY_UPLOAD_URL = `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`;

export interface MapScalePreset {
  id: string;
  label: string;
  ratioLabel: string;
  mapSpanBlocks: number;
  description: string;
}

export const MINECRAFT_MAP_SCALE_PRESETS: MapScalePreset[] = [
  {
    id: '1:1',
    label: '1:1 · Level 0 (128×128 blocks)',
    ratioLabel: '1:1',
    mapSpanBlocks: 128,
    description: 'Standard close-up Minecraft map item (8×8 chunks)',
  },
  {
    id: '1:2',
    label: '1:2 · Level 1 (256×256 blocks)',
    ratioLabel: '1:2',
    mapSpanBlocks: 256,
    description: 'Zoomed out once (16×16 chunks)',
  },
  {
    id: '1:4',
    label: '1:4 · Level 2 (512×512 blocks)',
    ratioLabel: '1:4',
    mapSpanBlocks: 512,
    description: 'District / town view (32×32 chunks / 1 region)',
  },
  {
    id: '1:8',
    label: '1:8 · Level 3 (1024×1024 blocks)',
    ratioLabel: '1:8',
    mapSpanBlocks: 1024,
    description: 'City-wide map item (64×64 chunks)',
  },
  {
    id: '1:16',
    label: '1:16 · Level 4 (2048×2048 blocks)',
    ratioLabel: '1:16',
    mapSpanBlocks: 2048,
    description: 'Max vanilla Minecraft map size (128×128 chunks)',
  },
];

export interface TerrainUploadMetadata {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  yLevel?: number;
  coordMode?: 'corners' | 'center_scale';
  mapScale?: string;
  blocksPerPixel?: number;
  widthPx?: number;
  heightPx?: number;
  visible?: boolean;
  opacity?: number;
  uploadedByMark?: string;
  notes?: string;
}

export interface TerrainUploadResult {
  id: string;
  imageUrl: string;
  publicId?: string;
  widthPx?: number;
  heightPx?: number;
}

export function readImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth || img.width || 0;
      const height = img.naturalHeight || img.height || 0;
      URL.revokeObjectURL(objectUrl);
      resolve({ width, height });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ width: 0, height: 0 });
    };
    img.src = objectUrl;
  });
}

export function computeBoundsFromCenterAndScale(params: {
  centerX: number;
  centerZ: number;
  imgWidthPx: number;
  imgHeightPx: number;
  scalePresetId: string;
  customBlocksPerPixel?: number;
}): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  spanX: number;
  spanZ: number;
  blocksPerPixel: number;
  mapScaleLabel: string;
} {
  const safeW = Math.max(1, params.imgWidthPx || 1024);
  const safeH = Math.max(1, params.imgHeightPx || 1024);
  const preset = MINECRAFT_MAP_SCALE_PRESETS.find((p) => p.id === params.scalePresetId);

  let blocksPerPixel = 1;
  let mapScaleLabel = 'Custom';

  if (preset) {
    // Fit longest or base square side to the Minecraft map span while keeping exact aspect ratio
    blocksPerPixel = preset.mapSpanBlocks / Math.max(safeW, safeH);
    mapScaleLabel = preset.id;
  } else {
    const rawBpp = Number(params.customBlocksPerPixel);
    blocksPerPixel = Number.isFinite(rawBpp) && rawBpp > 0 ? rawBpp : 0.25;
    mapScaleLabel = `${Number(blocksPerPixel.toFixed(3))} blk/px`;
  }

  const spanX = Math.max(1, Math.round(safeW * blocksPerPixel));
  const spanZ = Math.max(1, Math.round(safeH * blocksPerPixel));
  const cx = Math.round(params.centerX || 0);
  const cz = Math.round(params.centerZ || 0);
  const minX = Math.round(cx - spanX / 2);
  const minZ = Math.round(cz - spanZ / 2);
  const maxX = minX + spanX - 1;
  const maxZ = minZ + spanZ - 1;

  return {
    minX,
    maxX,
    minZ,
    maxZ,
    spanX,
    spanZ,
    blocksPerPixel: Number(blocksPerPixel.toFixed(4)),
    mapScaleLabel,
  };
}

export function computeScaleSummary(
  rawMinX: number,
  rawMaxX: number,
  rawMinZ: number,
  rawMaxZ: number,
  widthPx = 0,
  heightPx = 0
): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  spanX: number;
  spanZ: number;
  blocksPerPixel: number;
  scaleText: string;
} {
  const minX = Math.min(Math.round(rawMinX), Math.round(rawMaxX));
  const maxX = Math.max(Math.round(rawMinX), Math.round(rawMaxX));
  const minZ = Math.min(Math.round(rawMinZ), Math.round(rawMaxZ));
  const maxZ = Math.max(Math.round(rawMinZ), Math.round(rawMaxZ));
  const spanX = Math.max(1, maxX - minX + 1);
  const spanZ = Math.max(1, maxZ - minZ + 1);
  const bpp =
    widthPx > 0
      ? Number((spanX / widthPx).toFixed(4))
      : heightPx > 0
      ? Number((spanZ / heightPx).toFixed(4))
      : 1;
  const pxPerBlock = bpp > 0 ? Number((1 / bpp).toFixed(2)) : 1;
  const matchedPreset = MINECRAFT_MAP_SCALE_PRESETS.find(
    (p) => Math.abs(p.mapSpanBlocks - spanX) <= 2 && Math.abs(p.mapSpanBlocks - spanZ) <= 2
  );
  const scaleText = matchedPreset
    ? `${matchedPreset.id} (${spanX}×${spanZ} blk)`
    : widthPx > 0
    ? `${pxPerBlock} px/blk (${bpp} blk/px)`
    : `${spanX}×${spanZ} blocks`;

  return { minX, maxX, minZ, maxZ, spanX, spanZ, blocksPerPixel: bpp, scaleText };
}

/**
 * Uploads an overhead Minecraft terrain image to Cloudinary (cloud: zwiyztyc, preset: Mc-gov-sys),
 * optimizes delivery with `/upload/f_auto,q_auto/`, and saves its coordinates + scale to Firestore `gallery`.
 */
export async function uploadAdminImage(
  file: File,
  title = '',
  metadata?: Partial<TerrainUploadMetadata>
): Promise<TerrainUploadResult> {
  const fbUser = auth.currentUser;
  if (!fbUser) {
    throw new Error('Firebase session not connected yet. Sign in or wait for guest connection.');
  }

  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);

  const response = await fetch(CLOUDINARY_UPLOAD_URL, {
    method: 'POST',
    body: formData,
  });
  const data = (await response.json()) as {
    secure_url?: string;
    public_id?: string;
    width?: number;
    height?: number;
    error?: { message?: string };
  };

  if (!response.ok || !data.secure_url) {
    throw new Error(data.error?.message || 'Cloudinary upload failed');
  }

  // Automatically serve compressed WebP/AVIF to save bandwidth credits
  const optimizedUrl = data.secure_url.replace('/upload/', '/upload/f_auto,q_auto/');

  const rawMinX = Math.round(Number(metadata?.minX ?? -64));
  const rawMaxX = Math.round(Number(metadata?.maxX ?? 63));
  const rawMinZ = Math.round(Number(metadata?.minZ ?? -64));
  const rawMaxZ = Math.round(Number(metadata?.maxZ ?? 63));
  const minX = Math.min(rawMinX, rawMaxX);
  const maxX = Math.max(rawMinX, rawMaxX);
  const minZ = Math.min(rawMinZ, rawMaxZ);
  const maxZ = Math.max(rawMinZ, rawMaxZ);

  const widthPx = Number(metadata?.widthPx || data.width || 0);
  const heightPx = Number(metadata?.heightPx || data.height || 0);
  const scaleInfo = computeScaleSummary(minX, maxX, minZ, maxZ, widthPx, heightPx);

  const safeTitle = (title.trim() || file.name.replace(/\.[^.]+$/, '') || 'Map Terrain')
    .slice(0, 120);

  const docPayload: Record<string, unknown> = {
    title: safeTitle,
    imageUrl: optimizedUrl,
    minX,
    maxX,
    minZ,
    maxZ,
    yLevel: Number.isFinite(Number(metadata?.yLevel)) ? Math.round(Number(metadata?.yLevel)) : 64,
    coordMode: metadata?.coordMode === 'center_scale' ? 'center_scale' : 'corners',
    mapScale: (metadata?.mapScale || scaleInfo.scaleText).slice(0, 60),
    blocksPerPixel: Number(metadata?.blocksPerPixel ?? scaleInfo.blocksPerPixel),
    widthPx: Math.max(0, Math.round(widthPx)),
    heightPx: Math.max(0, Math.round(heightPx)),
    visible: metadata?.visible !== false,
    opacity:
      typeof metadata?.opacity === 'number'
        ? Math.min(1, Math.max(0, metadata.opacity))
        : 0.92,
    ownerId: fbUser.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (data.public_id) {
    docPayload.publicId = String(data.public_id).slice(0, 180);
  }
  if (metadata?.uploadedByMark) {
    docPayload.uploadedByMark = metadata.uploadedByMark.slice(0, 80);
  }
  if (metadata?.notes?.trim()) {
    docPayload.notes = metadata.notes.trim().slice(0, 320);
  }

  try {
    const docRef = await addDoc(collection(db, 'gallery'), docPayload);
    return {
      id: docRef.id,
      imageUrl: optimizedUrl,
      publicId: data.public_id,
      widthPx,
      heightPx,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'gallery');
    throw err;
  }
}

export async function updateGalleryTerrainLayer(
  id: string,
  patch: Partial<Omit<GalleryTerrainItem, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
): Promise<void> {
  const clean: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (patch.title !== undefined) clean.title = patch.title.trim().slice(0, 120) || 'Map Terrain';
  if (patch.minX !== undefined) clean.minX = Math.round(Number(patch.minX) || 0);
  if (patch.maxX !== undefined) clean.maxX = Math.round(Number(patch.maxX) || 0);
  if (patch.minZ !== undefined) clean.minZ = Math.round(Number(patch.minZ) || 0);
  if (patch.maxZ !== undefined) clean.maxZ = Math.round(Number(patch.maxZ) || 0);
  if (patch.yLevel !== undefined) clean.yLevel = Math.round(Number(patch.yLevel) || 64);
  if (patch.mapScale !== undefined) clean.mapScale = String(patch.mapScale).slice(0, 60);
  if (patch.blocksPerPixel !== undefined) clean.blocksPerPixel = Math.max(0, Number(patch.blocksPerPixel) || 0);
  if (patch.visible !== undefined) clean.visible = Boolean(patch.visible);
  if (patch.opacity !== undefined) clean.opacity = Math.min(1, Math.max(0, Number(patch.opacity) || 0));
  if (patch.notes !== undefined) clean.notes = String(patch.notes).slice(0, 320);

  try {
    await updateDoc(doc(db, 'gallery', id), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `gallery/${id}`);
  }
}

export async function deleteGalleryTerrainLayer(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'gallery', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `gallery/${id}`);
  }
}

// ---------------------------------------------------------------------------
// Offline Map Download Preference & Browser Cache Helper
// ---------------------------------------------------------------------------
export type MapDownloadPromptPref = 'ask' | 'always' | 'never';

const MAP_DOWNLOAD_PREF_KEY = 'civic_map_offline_download_pref_v1';
const MAP_CACHE_NAME = 'civic-terrain-gallery-v1';

export function getMapDownloadPreference(): MapDownloadPromptPref {
  try {
    const val = localStorage.getItem(MAP_DOWNLOAD_PREF_KEY);
    if (val === 'always' || val === 'never') return val;
  } catch {
    // ignore storage errors
  }
  return 'ask';
}

export function setMapDownloadPreference(pref: MapDownloadPromptPref): void {
  try {
    localStorage.setItem(MAP_DOWNLOAD_PREF_KEY, pref);
  } catch {
    // ignore storage errors
  }
}

export async function cacheTerrainLayersOffline(
  layers: GalleryTerrainItem[],
  options?: { triggerFileDownload?: boolean }
): Promise<{ cachedCount: number; failedCount: number }> {
  let cachedCount = 0;
  let failedCount = 0;

  const canUseCacheApi = typeof caches !== 'undefined';
  const cache = canUseCacheApi ? await caches.open(MAP_CACHE_NAME).catch(() => null) : null;

  for (const layer of layers) {
    if (!layer.imageUrl) continue;
    try {
      const resp = await fetch(layer.imageUrl, { mode: 'cors' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      if (cache) {
        await cache.put(layer.imageUrl, resp.clone());
      }
      if (options?.triggerFileDownload && layers.length <= 5) {
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const safeName = (layer.title || 'terrain-map')
          .toLowerCase()
          .replace(/[^a-z0-9_-]+/g, '-')
          .replace(/^-|-$/g, '');
        a.href = url;
        a.download = `${safeName || 'terrain-map'}_${layer.minX}_${layer.minZ}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      cachedCount += 1;
    } catch {
      failedCount += 1;
    }
  }

  return { cachedCount, failedCount };
}
