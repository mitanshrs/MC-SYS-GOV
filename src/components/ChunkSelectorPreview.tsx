import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Compass,
  Crosshair,
  Sparkles,
} from 'lucide-react';
import { chunkToPinCode, parseChunkPinCode } from '../lib/chunkPinCode';
import { chunkBounds, MapOverlayImage, worldToChunk } from '../lib/mapStorage';
import {
  analyzeChunkNaturalTerrain,
  getChunkTilePixels8x8,
} from '../lib/seedTerrain';

interface ChunkSelectorPreviewProps {
  seed: string;
  versionId: string;
  selectedChunkX: number;
  selectedChunkZ: number;
  chunkSpan: number;
  overlays: MapOverlayImage[];
  mapCenterWorld: { x: number; z: number };
  onSelectChunk: (chunkX: number, chunkZ: number) => void;
}

const COLS = 13;
const ROWS = 9;
const CELL_PX = 36;

export function ChunkSelectorPreview({
  seed,
  versionId,
  selectedChunkX,
  selectedChunkZ,
  chunkSpan,
  overlays,
  mapCenterWorld,
  onSelectChunk,
}: ChunkSelectorPreviewProps) {
  const [windowOrigin, setWindowOrigin] = useState<{ cx: number; cz: number }>(() => ({
    cx: selectedChunkX - Math.floor(COLS / 2),
    cz: selectedChunkZ - Math.floor(ROWS / 2),
  }));
  const [hoverChunk, setHoverChunk] = useState<{ cx: number; cz: number } | null>(null);
  const [jumpX, setJumpX] = useState(String(selectedChunkX));
  const [jumpZ, setJumpZ] = useState(String(selectedChunkZ));
  const [jumpPin, setJumpPin] = useState(() => chunkToPinCode(selectedChunkX, selectedChunkZ));
  const [loadedImagesVersion, setLoadedImagesVersion] = useState(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageCacheRef = useRef<Map<string, HTMLImageElement>>(new Map());

  // Preload overlay image elements so they draw onto the chunk preview canvas cleanly
  useEffect(() => {
    let active = true;
    for (const ov of overlays) {
      if (!ov.visible || !ov.imageDataUrl) continue;
      if (imageCacheRef.current.has(ov.id)) continue;
      const img = new Image();
      img.onload = () => {
        if (active) setLoadedImagesVersion((v) => v + 1);
      };
      img.src = ov.imageDataUrl;
      imageCacheRef.current.set(ov.id, img);
    }
    return () => {
      active = false;
    };
  }, [overlays]);

  // Keep selected chunk inside visible selector window if jumped externally
  useEffect(() => {
    setJumpX(String(selectedChunkX));
    setJumpZ(String(selectedChunkZ));
    setJumpPin(chunkToPinCode(selectedChunkX, selectedChunkZ));
    setWindowOrigin((prev) => {
      const inX =
        selectedChunkX >= prev.cx && selectedChunkX + chunkSpan - 1 < prev.cx + COLS;
      const inZ =
        selectedChunkZ >= prev.cz && selectedChunkZ + chunkSpan - 1 < prev.cz + ROWS;
      if (inX && inZ) return prev;
      return {
        cx: selectedChunkX - Math.floor(COLS / 2),
        cz: selectedChunkZ - Math.floor(ROWS / 2),
      };
    });
  }, [selectedChunkX, selectedChunkZ, chunkSpan]);

  // Set of chunk keys that are already covered by an active visible screenshot overlay
  const coveredChunkSet = useMemo(() => {
    const set = new Set<string>();
    for (const ov of overlays) {
      if (!ov.visible) continue;
      const cMinX = Math.floor(Math.min(ov.minX, ov.maxX) / 16);
      const cMaxX = Math.floor(Math.max(ov.minX, ov.maxX) / 16);
      const cMinZ = Math.floor(Math.min(ov.minZ, ov.maxZ) / 16);
      const cMaxZ = Math.floor(Math.max(ov.minZ, ov.maxZ) / 16);
      // Safety cap to avoid massive non-chunk overlays freezing loop
      if ((cMaxX - cMinX + 1) * (cMaxZ - cMinZ + 1) > 1024) continue;
      for (let cx = cMinX; cx <= cMaxX; cx++) {
        for (let cz = cMinZ; cz <= cMaxZ; cz++) {
          set.add(`${cx},${cz}`);
        }
      }
    }
    return set;
  }, [overlays]);

  const hoverAnalysis = useMemo(() => {
    if (!hoverChunk) return null;
    return analyzeChunkNaturalTerrain(hoverChunk.cx, hoverChunk.cz, 1, seed, versionId);
  }, [hoverChunk, seed, versionId]);

  // Paint Seed Terrain + Layered Chunk Screenshots + Grid + Selection Box on canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = COLS * CELL_PX;
    const h = ROWS * CELL_PX;
    ctx.clearRect(0, 0, w, h);

    // Build ImageData for exact 8x8 -> scaled chunk tiles
    const offscreen = document.createElement('canvas');
    offscreen.width = COLS * 8;
    offscreen.height = ROWS * 8;
    const offCtx = offscreen.getContext('2d');
    if (offCtx) {
      const imgData = offCtx.createImageData(offscreen.width, offscreen.height);
      const out = imgData.data;
      for (let rz = 0; rz < ROWS; rz++) {
        const cz = windowOrigin.cz + rz;
        for (let rx = 0; rx < COLS; rx++) {
          const cx = windowOrigin.cx + rx;
          const tile = getChunkTilePixels8x8(cx, cz, seed, versionId);
          for (let py = 0; py < 8; py++) {
            const srcStart = py * 8 * 4;
            const dstStart = ((rz * 8 + py) * offscreen.width + rx * 8) * 4;
            out.set(tile.subarray(srcStart, srcStart + 32), dstStart);
          }
        }
      }
      offCtx.putImageData(imgData, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(offscreen, 0, 0, w, h);
    }

    // Layer existing captured chunk screenshots cleanly ON TOP of seed terrain (oldest -> newest)
    const chronological = [...overlays]
      .filter((ov) => ov.visible)
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));

    const winMinX = windowOrigin.cx * 16;
    const winMinZ = windowOrigin.cz * 16;
    const pxPerBlock = CELL_PX / 16;

    ctx.imageSmoothingEnabled = true;
    for (const ov of chronological) {
      const img = imageCacheRef.current.get(ov.id);
      if (!img || !img.complete || img.naturalWidth === 0) continue;
      const x1 = Math.min(ov.minX, ov.maxX);
      const z1 = Math.min(ov.minZ, ov.maxZ);
      const x2 = Math.max(ov.minX, ov.maxX);
      const z2 = Math.max(ov.minZ, ov.maxZ);
      const dx = (x1 - winMinX) * pxPerBlock;
      const dy = (z1 - winMinZ) * pxPerBlock;
      const dw = (x2 - x1 + 1) * pxPerBlock;
      const dh = (z2 - z1 + 1) * pxPerBlock;
      if (dx + dw < 0 || dy + dh < 0 || dx > w || dy > h) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0.35, Math.min(1, ov.opacity));
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.restore();
    }

    // Draw subtle 16x16 chunk boundaries & captured badges
    for (let rz = 0; rz < ROWS; rz++) {
      const cz = windowOrigin.cz + rz;
      for (let rx = 0; rx < COLS; rx++) {
        const cx = windowOrigin.cx + rx;
        const xPx = rx * CELL_PX;
        const yPx = rz * CELL_PX;
        const isCaptured = coveredChunkSet.has(`${cx},${cz}`);

        ctx.strokeStyle = isCaptured
          ? 'rgba(16, 185, 129, 0.72)'
          : 'rgba(15, 23, 42, 0.24)';
        ctx.lineWidth = isCaptured ? 1.25 : 0.75;
        ctx.strokeRect(xPx + 0.5, yPx + 0.5, CELL_PX - 1, CELL_PX - 1);

        // Origin Chunk (0,0) corner crosshair tag
        if (cx === 0 && cz === 0) {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.75)';
          ctx.fillRect(xPx + 2, yPx + 2, 24, 12);
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 8px monospace';
          ctx.fillText('0,0', xPx + 5, yPx + 11);
        } else if (isCaptured) {
          // Small green filled indicator dot on captured chunks
          ctx.fillStyle = '#059669';
          ctx.fillRect(xPx + CELL_PX - 7, yPx + 3, 4, 4);
        }
      }
    }

    // Hover outline
    if (hoverChunk) {
      const hrx = hoverChunk.cx - windowOrigin.cx;
      const hrz = hoverChunk.cz - windowOrigin.cz;
      if (hrx >= 0 && hrx < COLS && hrz >= 0 && hrz < ROWS) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.lineWidth = 2;
        ctx.strokeRect(
          hrx * CELL_PX + 1,
          hrz * CELL_PX + 1,
          chunkSpan * CELL_PX - 2,
          chunkSpan * CELL_PX - 2
        );
      }
    }

    // Selected target chunk box
    const srx = selectedChunkX - windowOrigin.cx;
    const srz = selectedChunkZ - windowOrigin.cz;
    const selX = srx * CELL_PX;
    const selY = srz * CELL_PX;
    const selSize = chunkSpan * CELL_PX;
    ctx.fillStyle = 'rgba(37, 99, 235, 0.16)';
    ctx.fillRect(selX, selY, selSize, selSize);
    ctx.strokeStyle = '#1d4ed8';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(selX + 1, selY + 1, selSize - 2, selSize - 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.strokeRect(selX + 3, selY + 3, Math.max(4, selSize - 6), Math.max(4, selSize - 6));
  }, [
    windowOrigin,
    seed,
    versionId,
    overlays,
    coveredChunkSet,
    selectedChunkX,
    selectedChunkZ,
    chunkSpan,
    hoverChunk,
    loadedImagesVersion,
  ]);

  const chunkAtPointer = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / Math.max(1, rect.width);
    const scaleY = canvas.height / Math.max(1, rect.height);
    const px = (e.clientX - rect.left) * scaleX;
    const py = (e.clientY - rect.top) * scaleY;
    const rx = Math.max(0, Math.min(COLS - 1, Math.floor(px / CELL_PX)));
    const rz = Math.max(0, Math.min(ROWS - 1, Math.floor(py / CELL_PX)));
    return {
      cx: windowOrigin.cx + rx,
      cz: windowOrigin.cz + rz,
    };
  };

  const selectNextEmptyChunk = () => {
    // Spiral outward from current selected chunk to pick the nearest unfilled chunk
    const startCx = selectedChunkX;
    const startCz = selectedChunkZ;
    for (let radius = 0; radius <= 12; radius++) {
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (Math.abs(dx) !== radius && Math.abs(dz) !== radius) continue;
          const cx = startCx + dx * chunkSpan;
          const cz = startCz + dz * chunkSpan;
          let anyCovered = false;
          for (let ox = 0; ox < chunkSpan && !anyCovered; ox++) {
            for (let oz = 0; oz < chunkSpan; oz++) {
              if (coveredChunkSet.has(`${cx + ox},${cz + oz}`)) {
                anyCovered = true;
                break;
              }
            }
          }
          if (!anyCovered) {
            onSelectChunk(cx, cz);
            return;
          }
        }
      }
    }
    onSelectChunk(selectedChunkX + chunkSpan, selectedChunkZ);
  };

  const totalVisibleChunks = COLS * ROWS;
  let visibleCapturedCount = 0;
  for (let rz = 0; rz < ROWS; rz++) {
    for (let rx = 0; rx < COLS; rx++) {
      if (coveredChunkSet.has(`${windowOrigin.cx + rx},${windowOrigin.cz + rz}`)) {
        visibleCapturedCount += 1;
      }
    }
  }

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-slate-900">
            Chunk Select with Seed Map Preview ({COLS}×{ROWS} chunks · {visibleCapturedCount}/{totalVisibleChunks} captured in view)
          </p>
          <p className="text-[11px] text-slate-600">
            Click any chunk square to aim your next screenshot — green-bordered chunks already have an uploaded photo layered over the seed map.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <button
            type="button"
            onClick={() => {
              const mc = worldToChunk(mapCenterWorld.x, mapCenterWorld.z);
              onSelectChunk(mc.chunkX, mc.chunkZ);
            }}
            className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-slate-300 rounded hover:bg-slate-100 text-slate-700 cursor-pointer"
          >
            <Crosshair className="w-3 h-3" />
            <span>Map View</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectChunk(0, 0)}
            className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-slate-300 rounded hover:bg-slate-100 text-slate-700 cursor-pointer"
          >
            <Compass className="w-3 h-3" />
            <span>Chunk (0, 0)</span>
          </button>
          <button
            type="button"
            onClick={selectNextEmptyChunk}
            className="inline-flex items-center gap-1 px-2 py-1 bg-blue-700 text-white rounded hover:bg-blue-800 font-medium cursor-pointer"
          >
            <Sparkles className="w-3 h-3" />
            <span>Next Unfilled Chunk</span>
          </button>
        </div>
      </div>

      {/* Navigation bar + Canvas */}
      <div className="flex flex-col md:flex-row gap-3 items-start">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-600">
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Pan West (-X)"
                onClick={() => setWindowOrigin((p) => ({ ...p, cx: p.cx - 4 }))}
                className="p-1 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="Pan North (-Z)"
                onClick={() => setWindowOrigin((p) => ({ ...p, cz: p.cz - 3 }))}
                className="p-1 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="Pan South (+Z)"
                onClick={() => setWindowOrigin((p) => ({ ...p, cz: p.cz + 3 }))}
                className="p-1 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
              >
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="Pan East (+X)"
                onClick={() => setWindowOrigin((p) => ({ ...p, cx: p.cx + 4 }))}
                className="p-1 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <span className="tabular-nums">
              Window Chunks X[{windowOrigin.cx}..{windowOrigin.cx + COLS - 1}] Z[{windowOrigin.cz}..{windowOrigin.cz + ROWS - 1}]
            </span>
          </div>

          <canvas
            ref={canvasRef}
            width={COLS * CELL_PX}
            height={ROWS * CELL_PX}
            onMouseMove={(e) => setHoverChunk(chunkAtPointer(e))}
            onMouseLeave={() => setHoverChunk(null)}
            onClick={(e) => {
              const target = chunkAtPointer(e);
              if (target) onSelectChunk(target.cx, target.cz);
            }}
            className="w-full max-w-[468px] aspect-[13/9] rounded-md border border-slate-300 cursor-crosshair bg-slate-200 block"
          />

          <div className="min-h-[20px] text-[11px] font-mono tabular-nums text-slate-700">
            {hoverChunk && hoverAnalysis ? (
              <span>
                Hover: Chunk ({hoverChunk.cx}, {hoverChunk.cz}) · <strong>PIN {chunkToPinCode(hoverChunk.cx, hoverChunk.cz)}</strong> · X[{hoverAnalysis.minX}..{hoverAnalysis.maxX}] Z[{hoverAnalysis.minZ}..{hoverAnalysis.maxZ}] ·{' '}
                <strong>{hoverAnalysis.dominantBiome}</strong> · Peak Y=<strong>{hoverAnalysis.naturalHighestY}</strong> ·{' '}
                <span className={coveredChunkSet.has(`${hoverChunk.cx},${hoverChunk.cz}`) ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                  {coveredChunkSet.has(`${hoverChunk.cx},${hoverChunk.cz}`) ? 'Captured' : 'Unfilled'}
                </span>
              </span>
            ) : (
              <span className="text-slate-500">
                Selected: Chunk ({selectedChunkX}, {selectedChunkZ}) · PIN <strong>{chunkToPinCode(selectedChunkX, selectedChunkZ)}</strong>
                {chunkSpan > 1 ? ` → (${selectedChunkX + chunkSpan - 1}, ${selectedChunkZ + chunkSpan - 1})` : ''} · Move mouse over preview to inspect PIN, biome &amp; peak Y
              </span>
            )}
          </div>
        </div>

        {/* Direct Chunk / PIN Jumper */}
        <div className="flex-1 min-w-[210px] bg-white border border-slate-200 rounded-md p-3 space-y-2.5 text-xs">
          <div>
            <p className="font-semibold text-slate-800 mb-1">Jump by Auto PIN Code</p>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={jumpPin}
                onChange={(e) => setJumpPin(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const parsed = parseChunkPinCode(jumpPin);
                    if (parsed) onSelectChunk(parsed.chunkX, parsed.chunkZ);
                  }
                }}
                placeholder="e.g. 500500 or 501-500"
                className="flex-1 min-w-0 px-2 py-1 text-xs font-mono border border-slate-300 rounded tabular-nums"
              />
              <button
                type="button"
                onClick={() => {
                  const parsed = parseChunkPinCode(jumpPin);
                  if (parsed) onSelectChunk(parsed.chunkX, parsed.chunkZ);
                }}
                className="px-2.5 py-1 text-[11px] font-semibold bg-blue-700 text-white rounded hover:bg-blue-800 cursor-pointer shrink-0"
              >
                Go
              </button>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-2">
            <p className="font-semibold text-slate-800 mb-1">Jump to Chunk (cx, cz)</p>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-mono text-slate-500 mb-0.5">Chunk X</label>
                <input
                  type="number"
                  value={jumpX}
                  onChange={(e) => setJumpX(e.target.value)}
                  className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[10px] font-mono text-slate-500 mb-0.5">Chunk Z</label>
                <input
                  type="number"
                  value={jumpZ}
                  onChange={(e) => setJumpZ(e.target.value)}
                  className="w-full px-2 py-1 text-xs font-mono border border-slate-300 rounded tabular-nums"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => onSelectChunk(Math.round(Number(jumpX) || 0), Math.round(Number(jumpZ) || 0))}
              className="mt-2 w-full px-2.5 py-1.5 text-[11px] font-semibold bg-slate-900 text-white rounded hover:bg-slate-800 cursor-pointer"
            >
              Select Chunk ({Math.round(Number(jumpX) || 0)}, {Math.round(Number(jumpZ) || 0)}) · PIN {chunkToPinCode(Math.round(Number(jumpX) || 0), Math.round(Number(jumpZ) || 0))}
            </button>
          </div>

          <div className="border-t border-slate-200 pt-2 space-y-1 text-[11px] text-slate-600">
            <p className="font-medium text-slate-800">Preview Key</p>
            <p className="font-mono">· Colors: Seed + Version Biome Relief</p>
            <p className="font-mono text-emerald-700">· Green Border: Captured Chunk Photo</p>
            <p className="font-mono text-blue-700">· Blue Box: Target PIN {chunkToPinCode(selectedChunkX, selectedChunkZ)} ({chunkBounds(selectedChunkX, selectedChunkZ, chunkSpan).spanBlocks}×{chunkBounds(selectedChunkX, selectedChunkZ, chunkSpan).spanBlocks})</p>
          </div>
        </div>
      </div>
    </div>
  );
}
