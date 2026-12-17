import { chunkBounds, MapOverlayImage } from './mapStorage';

export type ScreenshotCropMode = 'fov_exact' | 'center_square' | 'none';

export interface AspectDescription {
  ratio: number;
  label: string;
  orientation: 'landscape' | 'portrait' | 'square';
}

export interface OptimalCropBox {
  cropX: number;
  cropY: number;
  cropSize: number;
  srcWidth: number;
  srcHeight: number;
  maxSquare: number;
  fovFraction: number;
  aspectRatio: number;
  aspectLabel: string;
  orientation: 'landscape' | 'portrait' | 'square';
  clippedByWidth: boolean;
}

export interface CroppedScreenshotResult {
  dataUrl: string;
  srcWidth: number;
  srcHeight: number;
  cropX: number;
  cropY: number;
  cropSize: number;
  maxSquare: number;
  aspectRatio: number;
  aspectLabel: string;
  clippedByWidth: boolean;
  wasAutoCropped: boolean;
  modeApplied: ScreenshotCropMode;
}

export function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode screenshot image'));
    img.src = src;
  });
}

/**
 * Classifies any image width x height into a readable aspect ratio label
 * (e.g. 1920x1080 or 1869x1051 -> "16:9 Landscape", 1680x1050 -> "16:10 Landscape", etc.).
 */
export function describeImageAspect(width: number, height: number): AspectDescription {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const ratio = w / h;
  const orientation: 'landscape' | 'portrait' | 'square' =
    Math.abs(ratio - 1) <= 0.03 ? 'square' : ratio > 1 ? 'landscape' : 'portrait';

  const knownRatios: Array<{ value: number; name: string }> = [
    { value: 32 / 9, name: '32:9 Superwide' },
    { value: 21 / 9, name: '21:9 Ultrawide' },
    { value: 16 / 9, name: '16:9' },
    { value: 16 / 10, name: '16:10' },
    { value: 3 / 2, name: '3:2' },
    { value: 4 / 3, name: '4:3' },
    { value: 5 / 4, name: '5:4' },
    { value: 1, name: '1:1 Square' },
    { value: 4 / 5, name: '4:5 Portrait' },
    { value: 3 / 4, name: '3:4 Portrait' },
    { value: 2 / 3, name: '2:3 Portrait' },
    { value: 9 / 16, name: '9:16 Portrait' },
  ];

  for (const candidate of knownRatios) {
    if (Math.abs(ratio - candidate.value) / candidate.value <= 0.035) {
      const suffix =
        candidate.name.includes('Portrait') ||
        candidate.name.includes('Square') ||
        candidate.name.includes('wide')
          ? ''
          : orientation === 'landscape'
            ? ' Landscape'
            : '';
      return {
        ratio,
        label: `${candidate.name}${suffix}`,
        orientation,
      };
    }
  }

  return {
    ratio,
    label: `${ratio.toFixed(2)}:1 ${
      orientation === 'square' ? 'Square' : orientation === 'portrait' ? 'Portrait' : 'Wide'
    }`,
    orientation,
  };
}

/**
 * Computes the fraction of a screenshot's vertical height covered by the target chunk span,
 * accounting for Minecraft's Vertical FOV and the camera heightToAdd (+14 headroom margin).
 */
export function computeTargetCropFraction(
  chunkSpan: number,
  heightToAdd: number,
  fovDeg: number,
  fovScaleMultiplier = 1
): number {
  const safeSpan = Math.max(16, Math.round(chunkSpan || 1) * 16);
  const clampedFov = Math.min(110, Math.max(30, Number(fovDeg) || 30));
  const halfFovRad = ((clampedFov / 2) * Math.PI) / 180;
  const safeScale = Math.max(0.75, Math.min(1.5, Number(fovScaleMultiplier) || 1));
  const visibleVerticalBlocks =
    2 * Math.max(16, heightToAdd) * Math.tan(halfFovRad) * safeScale;
  if (!Number.isFinite(visibleVerticalBlocks) || visibleVerticalBlocks <= 0) {
    return 1;
  }
  const ratio = safeSpan / visibleVerticalBlocks;
  return Math.max(0.02, Math.min(1, ratio));
}

function clampNum(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

/**
 * Computes an aspect-ratio-agnostic square crop box for ANY screenshot resolution
 * (1920x1080, 1869x1051, 2560x1080, 1680x1050, 4:3, portrait, or custom snips).
 * Because Minecraft FOV is tied to the vertical viewport axis, FOV scaling uses `srcHeight`
 * and clamps safely within `min(srcWidth, srcHeight)` to avoid horizontal clipping or distortion.
 */
export function computeOptimalCropBox(
  srcWidth: number,
  srcHeight: number,
  opts: {
    cropMode: ScreenshotCropMode;
    chunkSpan: number;
    heightToAdd: number;
    fovDeg: number;
    fovScaleMultiplier?: number;
    zoomMultiplier?: number;
    normOffsetX?: number;
    normOffsetY?: number;
  }
): OptimalCropBox {
  const w = Math.max(1, Math.round(srcWidth));
  const h = Math.max(1, Math.round(srcHeight));
  const aspect = describeImageAspect(w, h);
  const maxSquare = Math.min(w, h);
  const fovFraction = computeTargetCropFraction(
    opts.chunkSpan,
    opts.heightToAdd,
    opts.fovDeg,
    opts.fovScaleMultiplier ?? 1
  );

  if (opts.cropMode === 'none') {
    return {
      cropX: 0,
      cropY: 0,
      cropSize: maxSquare,
      srcWidth: w,
      srcHeight: h,
      maxSquare,
      fovFraction: 1,
      aspectRatio: aspect.ratio,
      aspectLabel: aspect.label,
      orientation: aspect.orientation,
      clippedByWidth: false,
    };
  }

  // Vertical FOV governs world-units-per-pixel vertically AND horizontally (square display pixels).
  const idealVerticalSquare = h * fovFraction;
  const clippedByWidth = opts.cropMode === 'fov_exact' && idealVerticalSquare > w;
  const baseCropSide =
    opts.cropMode === 'fov_exact'
      ? Math.min(maxSquare, Math.max(16, idealVerticalSquare))
      : maxSquare;

  const zoomMul = clampNum(Number(opts.zoomMultiplier) || 1, 0.15, 6);
  const cropSize = Math.round(clampNum(baseCropSide * zoomMul, Math.min(16, maxSquare), maxSquare));

  const slackX = Math.max(0, w - cropSize);
  const slackY = Math.max(0, h - cropSize);
  const nx = clampNum(Number(opts.normOffsetX) || 0, -1, 1);
  const ny = clampNum(Number(opts.normOffsetY) || 0, -1, 1);

  const cropX = Math.round((slackX / 2) * (1 + nx));
  const cropY = Math.round((slackY / 2) * (1 + ny));

  return {
    cropX,
    cropY,
    cropSize,
    srcWidth: w,
    srcHeight: h,
    maxSquare,
    fovFraction,
    aspectRatio: aspect.ratio,
    aspectLabel: aspect.label,
    orientation: aspect.orientation,
    clippedByWidth,
  };
}

/**
 * Auto-crops overhead screenshots of ANY resolution or aspect ratio (e.g., 1920x1080, 1869x1051,
 * 21:9, 16:10, 4:3, portrait, or custom snips) to a crisp 1:1 square aligned with the chunk grid.
 */
export async function cropOverheadScreenshot(
  imageDataUrl: string,
  opts: {
    cropMode: ScreenshotCropMode;
    chunkSpan: number;
    heightToAdd: number;
    fovDeg: number;
    fovScaleMultiplier?: number;
    zoomMultiplier?: number;
    normOffsetX?: number;
    normOffsetY?: number;
    outputMaxPx?: number;
  }
): Promise<CroppedScreenshotResult> {
  const img = await loadHtmlImage(imageDataUrl);
  const srcWidth = img.naturalWidth || img.width;
  const srcHeight = img.naturalHeight || img.height;
  const box = computeOptimalCropBox(srcWidth, srcHeight, opts);

  if (opts.cropMode === 'none' || srcWidth <= 0 || srcHeight <= 0) {
    // Preserve native aspect ratio cleanly if resizing oversized raw uploads
    const maxDim = opts.outputMaxPx ?? 1536;
    if (Math.max(srcWidth, srcHeight) > maxDim && srcWidth > 0 && srcHeight > 0) {
      const scale = maxDim / Math.max(srcWidth, srcHeight);
      const outW = Math.max(16, Math.round(srcWidth * scale));
      const outH = Math.max(16, Math.round(srcHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, srcWidth, srcHeight, 0, 0, outW, outH);
        return {
          dataUrl: canvas.toDataURL('image/png'),
          srcWidth,
          srcHeight,
          cropX: 0,
          cropY: 0,
          cropSize: box.maxSquare,
          maxSquare: box.maxSquare,
          aspectRatio: box.aspectRatio,
          aspectLabel: box.aspectLabel,
          clippedByWidth: false,
          wasAutoCropped: false,
          modeApplied: 'none',
        };
      }
    }

    return {
      dataUrl: imageDataUrl,
      srcWidth,
      srcHeight,
      cropX: 0,
      cropY: 0,
      cropSize: box.maxSquare,
      maxSquare: box.maxSquare,
      aspectRatio: box.aspectRatio,
      aspectLabel: box.aspectLabel,
      clippedByWidth: false,
      wasAutoCropped: false,
      modeApplied: 'none',
    };
  }

  const outPx = Math.min(opts.outputMaxPx ?? 1024, box.cropSize);
  const canvas = document.createElement('canvas');
  canvas.width = outPx;
  canvas.height = outPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      dataUrl: imageDataUrl,
      srcWidth,
      srcHeight,
      cropX: 0,
      cropY: 0,
      cropSize: box.cropSize,
      maxSquare: box.maxSquare,
      aspectRatio: box.aspectRatio,
      aspectLabel: box.aspectLabel,
      clippedByWidth: box.clippedByWidth,
      wasAutoCropped: false,
      modeApplied: opts.cropMode,
    };
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, box.cropX, box.cropY, box.cropSize, box.cropSize, 0, 0, outPx, outPx);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    srcWidth,
    srcHeight,
    cropX: box.cropX,
    cropY: box.cropY,
    cropSize: box.cropSize,
    maxSquare: box.maxSquare,
    aspectRatio: box.aspectRatio,
    aspectLabel: box.aspectLabel,
    clippedByWidth: box.clippedByWidth,
    wasAutoCropped:
      box.cropX > 0 || box.cropY > 0 || box.cropSize < Math.max(srcWidth, srcHeight),
    modeApplied: opts.cropMode,
  };
}

/**
 * Slices a cropped square chunkSpan x chunkSpan capture into independent 1x1 chunk tiles.
 * This prevents sibling chunks from breaking when a single chunk is re-captured or overlaid later.
 */
export async function sliceCroppedImageIntoChunkTiles(
  croppedDataUrl: string,
  baseChunkX: number,
  baseChunkZ: number,
  chunkSpan: number,
  meta: {
    labelPrefix: string;
    batchId: string;
    tallestY: number;
    recommendedCameraY: number;
    fovUsed: number;
    opacity: number;
    createdAt: string;
    seedUsed: string;
    versionUsed: string;
    naturalPeakY: number;
    usedNaturalPeak: boolean;
    croppedFrom?: string;
  }
): Promise<MapOverlayImage[]> {
  const safeSpan = Math.max(1, Math.min(16, Math.round(chunkSpan || 1)));
  if (safeSpan === 1) {
    const b = chunkBounds(baseChunkX, baseChunkZ, 1);
    return [
      {
        id: `ov_${meta.batchId}_${baseChunkX}_${baseChunkZ}`,
        label: meta.labelPrefix,
        imageDataUrl: croppedDataUrl,
        minX: b.minX,
        maxX: b.maxX,
        minZ: b.minZ,
        maxZ: b.maxZ,
        tallestY: meta.tallestY,
        recommendedCameraY: meta.recommendedCameraY,
        fovUsed: meta.fovUsed,
        opacity: meta.opacity,
        visible: true,
        createdAt: meta.createdAt,
        isChunkBased: true,
        chunkX: baseChunkX,
        chunkZ: baseChunkZ,
        chunkSpan: 1,
        seedUsed: meta.seedUsed,
        versionUsed: meta.versionUsed,
        naturalPeakY: meta.naturalPeakY,
        usedNaturalPeak: meta.usedNaturalPeak,
        batchId: meta.batchId,
        batchLabel: meta.labelPrefix,
        croppedFrom: meta.croppedFrom,
      },
    ];
  }

  const img = await loadHtmlImage(croppedDataUrl);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const tilePx = Math.min(512, Math.max(128, Math.round(Math.min(srcW, srcH) / safeSpan)));
  const tiles: MapOverlayImage[] = [];

  const canvas = document.createElement('canvas');
  canvas.width = tilePx;
  canvas.height = tilePx;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const b = chunkBounds(baseChunkX, baseChunkZ, safeSpan);
    return [
      {
        id: `ov_${meta.batchId}`,
        label: meta.labelPrefix,
        imageDataUrl: croppedDataUrl,
        minX: b.minX,
        maxX: b.maxX,
        minZ: b.minZ,
        maxZ: b.maxZ,
        tallestY: meta.tallestY,
        recommendedCameraY: meta.recommendedCameraY,
        fovUsed: meta.fovUsed,
        opacity: meta.opacity,
        visible: true,
        createdAt: meta.createdAt,
        isChunkBased: true,
        chunkX: baseChunkX,
        chunkZ: baseChunkZ,
        chunkSpan: safeSpan,
        seedUsed: meta.seedUsed,
        versionUsed: meta.versionUsed,
        naturalPeakY: meta.naturalPeakY,
        usedNaturalPeak: meta.usedNaturalPeak,
        batchId: meta.batchId,
        batchLabel: meta.labelPrefix,
        croppedFrom: meta.croppedFrom,
      },
    ];
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  for (let row = 0; row < safeSpan; row++) {
    const cz = baseChunkZ + row;
    const sy = (row / safeSpan) * srcH;
    const sh = srcH / safeSpan;

    for (let col = 0; col < safeSpan; col++) {
      const cx = baseChunkX + col;
      const sx = (col / safeSpan) * srcW;
      const sw = srcW / safeSpan;

      ctx.clearRect(0, 0, tilePx, tilePx);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, tilePx, tilePx);

      const b = chunkBounds(cx, cz, 1);
      tiles.push({
        id: `ov_${meta.batchId}_${cx}_${cz}`,
        label: `${meta.labelPrefix} · (${cx}, ${cz})`,
        imageDataUrl: canvas.toDataURL('image/png'),
        minX: b.minX,
        maxX: b.maxX,
        minZ: b.minZ,
        maxZ: b.maxZ,
        tallestY: meta.tallestY,
        recommendedCameraY: meta.recommendedCameraY,
        fovUsed: meta.fovUsed,
        opacity: meta.opacity,
        visible: true,
        createdAt: meta.createdAt,
        isChunkBased: true,
        chunkX: cx,
        chunkZ: cz,
        chunkSpan: 1,
        seedUsed: meta.seedUsed,
        versionUsed: meta.versionUsed,
        naturalPeakY: meta.naturalPeakY,
        usedNaturalPeak: meta.usedNaturalPeak,
        batchId: meta.batchId,
        batchLabel: meta.labelPrefix,
        croppedFrom: meta.croppedFrom,
      });
    }
  }

  return tiles;
}

/**
 * Splits any existing multi-chunk overlay (e.g. a legacy un-cut 2x2 or 4x4 image) that partially
 * overlaps newly uploaded chunks so uncovered sibling chunks remain intact as clean 1x1 tiles.
 */
export async function splitOverlappingMultiChunkOverlay(
  existing: MapOverlayImage,
  incomingChunkKeys: Set<string>
): Promise<{
  needsSplitOrRemove: boolean;
  remainingTiles: MapOverlayImage[];
}> {
  const minX = Math.min(existing.minX, existing.maxX);
  const maxX = Math.max(existing.minX, existing.maxX);
  const minZ = Math.min(existing.minZ, existing.maxZ);
  const maxZ = Math.max(existing.minZ, existing.maxZ);

  const cMinX = Math.floor(minX / 16);
  const cMaxX = Math.floor(maxX / 16);
  const cMinZ = Math.floor(minZ / 16);
  const cMaxZ = Math.floor(maxZ / 16);
  const spanX = cMaxX - cMinX + 1;
  const spanZ = cMaxZ - cMinZ + 1;

  if (spanX * spanZ > 256) {
    return { needsSplitOrRemove: false, remainingTiles: [] };
  }

  const allCoords: { cx: number; cz: number; col: number; row: number }[] = [];
  let overlapCount = 0;
  for (let row = 0; row < spanZ; row++) {
    const cz = cMinZ + row;
    for (let col = 0; col < spanX; col++) {
      const cx = cMinX + col;
      const key = `${cx},${cz}`;
      if (incomingChunkKeys.has(key)) {
        overlapCount++;
      } else {
        allCoords.push({ cx, cz, col, row });
      }
    }
  }

  if (overlapCount === 0) {
    return { needsSplitOrRemove: false, remainingTiles: [] };
  }

  if (allCoords.length === 0) {
    return { needsSplitOrRemove: true, remainingTiles: [] };
  }

  const img = await loadHtmlImage(existing.imageDataUrl);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const tilePx = Math.min(512, Math.max(128, Math.round(Math.min(srcW / spanX, srcH / spanZ))));
  const canvas = document.createElement('canvas');
  canvas.width = tilePx;
  canvas.height = tilePx;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { needsSplitOrRemove: false, remainingTiles: [] };
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const splitBatchId = existing.batchId || `${existing.id}_split`;
  const remainingTiles: MapOverlayImage[] = [];

  for (const { cx, cz, col, row } of allCoords) {
    const sx = (col / spanX) * srcW;
    const sy = (row / spanZ) * srcH;
    const sw = srcW / spanX;
    const sh = srcH / spanZ;

    ctx.clearRect(0, 0, tilePx, tilePx);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, tilePx, tilePx);

    const b = chunkBounds(cx, cz, 1);
    remainingTiles.push({
      id: `ov_${splitBatchId}_${cx}_${cz}`,
      label: `${existing.batchLabel || existing.label} · (${cx}, ${cz})`,
      imageDataUrl: canvas.toDataURL('image/png'),
      minX: b.minX,
      maxX: b.maxX,
      minZ: b.minZ,
      maxZ: b.maxZ,
      tallestY: existing.tallestY,
      recommendedCameraY: existing.recommendedCameraY,
      fovUsed: existing.fovUsed,
      opacity: existing.opacity,
      visible: existing.visible,
      createdAt: existing.createdAt,
      isChunkBased: true,
      chunkX: cx,
      chunkZ: cz,
      chunkSpan: 1,
      seedUsed: existing.seedUsed,
      versionUsed: existing.versionUsed,
      naturalPeakY: existing.naturalPeakY,
      usedNaturalPeak: existing.usedNaturalPeak,
      batchId: splitBatchId,
      batchLabel: existing.batchLabel || existing.label,
      croppedFrom: existing.croppedFrom,
    });
  }

  return { needsSplitOrRemove: true, remainingTiles };
}

export interface SmartChunkGridDetection {
  srcWidth: number;
  srcHeight: number;
  pxPerBlock: number;
  chunkPx: number;
  imgOriginX: number;
  imgOriginY: number;
  maxPanPx: number;
  cameraCenterX: number;
  cameraCenterZ: number;
  baseChunkSpan: number;
  plannedChunks: number;
  minChunkX: number;
  maxChunkX: number;
  minChunkZ: number;
  maxChunkZ: number;
  cols: number;
  rows: number;
  totalChunks: number;
  canCaptureMore: boolean;
  wasCapped: boolean;
  gridLeftPx: number;
  gridTopPx: number;
  gridWidthPx: number;
  gridHeightPx: number;
  minWorldX: number;
  maxWorldX: number;
  minWorldZ: number;
  maxWorldZ: number;
  aspectLabel: string;
}

/**
 * Inspects an overhead screenshot of ANY resolution/aspect ratio and auto-detects the
 * largest rectangular grid of full 16x16 Minecraft chunks visible inside the frame.
 * If more chunks fit than the user's selected span (e.g. a 1x1 target photo actually captures
 * 17x9 chunks), `canCaptureMore` is true so all fitting 1x1 tiles can be harvested at once.
 */
export function detectMaxChunkGridFromPhoto(
  srcWidth: number,
  srcHeight: number,
  opts: {
    targetChunkX: number;
    targetChunkZ: number;
    baseChunkSpan: number;
    cameraCenterX: number;
    cameraCenterZ: number;
    heightToAdd: number;
    fovDeg: number;
    fovScaleMultiplier?: number;
    zoomMultiplier?: number;
    normOffsetX?: number;
    normOffsetY?: number;
    minChunkPx?: number;
    maxTotalChunks?: number;
  }
): SmartChunkGridDetection {
  const w = Math.max(1, Math.round(srcWidth));
  const h = Math.max(1, Math.round(srcHeight));
  const aspect = describeImageAspect(w, h);
  const safeBaseSpan = Math.max(1, Math.min(16, Math.round(opts.baseChunkSpan || 1)));
  const plannedChunks = safeBaseSpan * safeBaseSpan;

  const clampedFov = clampNum(Number(opts.fovDeg) || 30, 30, 110);
  const halfFovRad = ((clampedFov / 2) * Math.PI) / 180;
  const safeScale = clampNum(Number(opts.fovScaleMultiplier) || 1, 0.75, 1.5);
  const visibleVerticalBlocks = Math.max(
    1,
    2 * Math.max(16, opts.heightToAdd) * Math.tan(halfFovRad) * safeScale
  );

  const basePxPerBlock = h / visibleVerticalBlocks;
  const zoomMul = clampNum(Number(opts.zoomMultiplier) || 1, 0.35, 3);
  const pxPerBlock = basePxPerBlock / zoomMul;
  const chunkPx = 16 * pxPerBlock;

  const maxPanPx = Math.max(chunkPx * 3, Math.min(w, h) * 0.45);
  const panPxX = clampNum(Number(opts.normOffsetX) || 0, -1, 1) * maxPanPx;
  const panPxY = clampNum(Number(opts.normOffsetY) || 0, -1, 1) * maxPanPx;
  const imgOriginX = w / 2 + panPxX;
  const imgOriginY = h / 2 + panPxY;

  const minChunkPxThreshold = opts.minChunkPx ?? 14;
  if (!Number.isFinite(chunkPx) || chunkPx < minChunkPxThreshold) {
    const fallbackBounds = chunkBounds(opts.targetChunkX, opts.targetChunkZ, safeBaseSpan);
    return {
      srcWidth: w,
      srcHeight: h,
      pxPerBlock,
      chunkPx,
      imgOriginX,
      imgOriginY,
      maxPanPx,
      cameraCenterX: opts.cameraCenterX,
      cameraCenterZ: opts.cameraCenterZ,
      baseChunkSpan: safeBaseSpan,
      plannedChunks,
      minChunkX: opts.targetChunkX,
      maxChunkX: opts.targetChunkX + safeBaseSpan - 1,
      minChunkZ: opts.targetChunkZ,
      maxChunkZ: opts.targetChunkZ + safeBaseSpan - 1,
      cols: 0,
      rows: 0,
      totalChunks: 0,
      canCaptureMore: false,
      wasCapped: false,
      gridLeftPx: 0,
      gridTopPx: 0,
      gridWidthPx: 0,
      gridHeightPx: 0,
      minWorldX: fallbackBounds.minX,
      maxWorldX: fallbackBounds.maxX,
      minWorldZ: fallbackBounds.minZ,
      maxWorldZ: fallbackBounds.maxZ,
      aspectLabel: aspect.label,
    };
  }

  const photoMinX = opts.cameraCenterX + (0 - imgOriginX) / pxPerBlock;
  const photoMaxX = opts.cameraCenterX + (w - imgOriginX) / pxPerBlock;
  const photoMinZ = opts.cameraCenterZ + (0 - imgOriginY) / pxPerBlock;
  const photoMaxZ = opts.cameraCenterZ + (h - imgOriginY) / pxPerBlock;

  const epsBlocks = 0.08;
  let minChunkX = Math.ceil((photoMinX - epsBlocks) / 16);
  let maxChunkX = Math.floor((photoMaxX + epsBlocks) / 16) - 1;
  let minChunkZ = Math.ceil((photoMinZ - epsBlocks) / 16);
  let maxChunkZ = Math.floor((photoMaxZ + epsBlocks) / 16) - 1;

  if (maxChunkX < minChunkX || maxChunkZ < minChunkZ) {
    const fallbackBounds = chunkBounds(opts.targetChunkX, opts.targetChunkZ, safeBaseSpan);
    return {
      srcWidth: w,
      srcHeight: h,
      pxPerBlock,
      chunkPx,
      imgOriginX,
      imgOriginY,
      maxPanPx,
      cameraCenterX: opts.cameraCenterX,
      cameraCenterZ: opts.cameraCenterZ,
      baseChunkSpan: safeBaseSpan,
      plannedChunks,
      minChunkX: opts.targetChunkX,
      maxChunkX: opts.targetChunkX + safeBaseSpan - 1,
      minChunkZ: opts.targetChunkZ,
      maxChunkZ: opts.targetChunkZ + safeBaseSpan - 1,
      cols: 0,
      rows: 0,
      totalChunks: 0,
      canCaptureMore: false,
      wasCapped: false,
      gridLeftPx: 0,
      gridTopPx: 0,
      gridWidthPx: 0,
      gridHeightPx: 0,
      minWorldX: fallbackBounds.minX,
      maxWorldX: fallbackBounds.maxX,
      minWorldZ: fallbackBounds.minZ,
      maxWorldZ: fallbackBounds.maxZ,
      aspectLabel: aspect.label,
    };
  }

  // Safety cap so ultra-wide/high-FOV captures stay fast in browser memory & IndexedDB
  const maxTotal = Math.max(16, opts.maxTotalChunks ?? 320);
  let wasCapped = false;
  while ((maxChunkX - minChunkX + 1) * (maxChunkZ - minChunkZ + 1) > maxTotal) {
    wasCapped = true;
    const colsNow = maxChunkX - minChunkX + 1;
    const rowsNow = maxChunkZ - minChunkZ + 1;
    if (colsNow >= rowsNow && colsNow > 1) {
      if (colsNow % 2 === 0) minChunkX += 1;
      else maxChunkX -= 1;
    } else if (rowsNow > 1) {
      if (rowsNow % 2 === 0) minChunkZ += 1;
      else maxChunkZ -= 1;
    } else {
      break;
    }
  }

  const cols = maxChunkX - minChunkX + 1;
  const rows = maxChunkZ - minChunkZ + 1;
  const totalChunks = cols * rows;
  const canCaptureMore = totalChunks > plannedChunks;

  const rawLeftPx = imgOriginX + (minChunkX * 16 - opts.cameraCenterX) * pxPerBlock;
  const rawTopPx = imgOriginY + (minChunkZ * 16 - opts.cameraCenterZ) * pxPerBlock;
  const rawRightPx = imgOriginX + ((maxChunkX + 1) * 16 - opts.cameraCenterX) * pxPerBlock;
  const rawBottomPx = imgOriginY + ((maxChunkZ + 1) * 16 - opts.cameraCenterZ) * pxPerBlock;

  const gridLeftPx = clampNum(rawLeftPx, 0, w);
  const gridTopPx = clampNum(rawTopPx, 0, h);
  const gridRightPx = clampNum(rawRightPx, gridLeftPx, w);
  const gridBottomPx = clampNum(rawBottomPx, gridTopPx, h);

  return {
    srcWidth: w,
    srcHeight: h,
    pxPerBlock,
    chunkPx,
    imgOriginX,
    imgOriginY,
    maxPanPx,
    cameraCenterX: opts.cameraCenterX,
    cameraCenterZ: opts.cameraCenterZ,
    baseChunkSpan: safeBaseSpan,
    plannedChunks,
    minChunkX,
    maxChunkX,
    minChunkZ,
    maxChunkZ,
    cols,
    rows,
    totalChunks,
    canCaptureMore,
    wasCapped,
    gridLeftPx,
    gridTopPx,
    gridWidthPx: Math.max(0, gridRightPx - gridLeftPx),
    gridHeightPx: Math.max(0, gridBottomPx - gridTopPx),
    minWorldX: minChunkX * 16,
    maxWorldX: (maxChunkX + 1) * 16 - 1,
    minWorldZ: minChunkZ * 16,
    maxWorldZ: (maxChunkZ + 1) * 16 - 1,
    aspectLabel: aspect.label,
  };
}

/**
 * Extracts every detected 1x1 chunk directly from the full native-resolution photo so no usable
 * neighboring chunk pixels are wasted.
 */
export async function sliceSmartMaxChunksFromPhoto(
  imageDataUrl: string,
  grid: SmartChunkGridDetection,
  meta: {
    labelPrefix: string;
    batchId: string;
    tallestY: number;
    recommendedCameraY: number;
    fovUsed: number;
    opacity: number;
    createdAt: string;
    seedUsed: string;
    versionUsed: string;
    naturalPeakY: number;
    usedNaturalPeak: boolean;
    croppedFrom?: string;
  }
): Promise<MapOverlayImage[]> {
  if (grid.totalChunks <= 0) return [];
  const img = await loadHtmlImage(imageDataUrl);
  const tilePx = Math.min(384, Math.max(96, Math.round(grid.chunkPx)));

  const canvas = document.createElement('canvas');
  canvas.width = tilePx;
  canvas.height = tilePx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const tiles: MapOverlayImage[] = [];
  for (let cz = grid.minChunkZ; cz <= grid.maxChunkZ; cz++) {
    const syRaw = grid.imgOriginY + (cz * 16 - grid.cameraCenterZ) * grid.pxPerBlock;
    const sy = Math.max(0, Math.min(grid.srcHeight - 1, syRaw));
    const sh = Math.max(1, Math.min(grid.srcHeight - sy, syRaw + grid.chunkPx - sy));

    for (let cx = grid.minChunkX; cx <= grid.maxChunkX; cx++) {
      const sxRaw = grid.imgOriginX + (cx * 16 - grid.cameraCenterX) * grid.pxPerBlock;
      const sx = Math.max(0, Math.min(grid.srcWidth - 1, sxRaw));
      const sw = Math.max(1, Math.min(grid.srcWidth - sx, sxRaw + grid.chunkPx - sx));

      ctx.clearRect(0, 0, tilePx, tilePx);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, tilePx, tilePx);

      const b = chunkBounds(cx, cz, 1);
      tiles.push({
        id: `ov_${meta.batchId}_${cx}_${cz}`,
        label: `${meta.labelPrefix} · (${cx}, ${cz})`,
        imageDataUrl: canvas.toDataURL('image/png'),
        minX: b.minX,
        maxX: b.maxX,
        minZ: b.minZ,
        maxZ: b.maxZ,
        tallestY: meta.tallestY,
        recommendedCameraY: meta.recommendedCameraY,
        fovUsed: meta.fovUsed,
        opacity: meta.opacity,
        visible: true,
        createdAt: meta.createdAt,
        isChunkBased: true,
        chunkX: cx,
        chunkZ: cz,
        chunkSpan: 1,
        seedUsed: meta.seedUsed,
        versionUsed: meta.versionUsed,
        naturalPeakY: meta.naturalPeakY,
        usedNaturalPeak: meta.usedNaturalPeak,
        batchId: meta.batchId,
        batchLabel: meta.labelPrefix,
        croppedFrom: meta.croppedFrom,
      });
    }
  }

  return tiles;
}
