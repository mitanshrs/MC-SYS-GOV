import { MapFeature } from '../types/civic';
import { worldToChunk } from './mapStorage';
import { ChunkRenderStateKind, ChunkTileRenderContext, LATEST_BEDROCK_VERSION_ID } from './seedTerrain';

export interface RenderFrontierConfig {
  originChunkX: number;
  originChunkZ: number;
  nonRenderCutoffChunks: number | null;
  nonRenderChunkKeys: string[];
  clientSelectedVersion: string;
  clientSelectedSeed: string;
  useClientLatestForUnderRender: boolean;
}

export interface CompiledRenderFrontier {
  originChunkX: number;
  originChunkZ: number;
  nonRenderCutoffChunks: number | null;
  nonRenderChunkSet: Set<string>;
  nonRenderPoints: { cx: number; cz: number }[];
  underRenderBoxes: { minCx: number; maxCx: number; minCz: number; maxCz: number }[];
  nonRenderBoxes: { minCx: number; maxCx: number; minCz: number; maxCz: number }[];
  baseSeed: string;
  baseVersion: string;
  clientSeed: string;
  clientVersion: string;
  useClientLatestForUnderRender: boolean;
}

export function compileRenderFrontier(
  baseSeed: string,
  baseVersion: string,
  frontier: RenderFrontierConfig,
  mapFeatures: MapFeature[]
): CompiledRenderFrontier {
  const nonRenderChunkSet = new Set<string>();
  const nonRenderPoints: { cx: number; cz: number }[] = [];
  const underRenderBoxes: { minCx: number; maxCx: number; minCz: number; maxCz: number }[] = [];
  const nonRenderBoxes: { minCx: number; maxCx: number; minCz: number; maxCz: number }[] = [];

  for (const key of frontier.nonRenderChunkKeys || []) {
    const m = key.match(/^(-?\d+),(-?\d+)$/);
    if (!m) continue;
    const cx = Number(m[1]);
    const cz = Number(m[2]);
    const norm = `${cx},${cz}`;
    if (!nonRenderChunkSet.has(norm)) {
      nonRenderChunkSet.add(norm);
      nonRenderPoints.push({ cx, cz });
    }
  }

  for (const mf of mapFeatures) {
    if (mf.kind !== 'non_render' && mf.kind !== 'under_render') continue;
    const minC = worldToChunk(Math.min(mf.minX, mf.maxX), Math.min(mf.minZ, mf.maxZ));
    const maxC = worldToChunk(Math.max(mf.minX, mf.maxX), Math.max(mf.minZ, mf.maxZ));
    const box = {
      minCx: minC.chunkX,
      maxCx: maxC.chunkX,
      minCz: minC.chunkZ,
      maxCz: maxC.chunkZ,
    };
    if (mf.kind === 'under_render') {
      underRenderBoxes.push(box);
    } else {
      nonRenderBoxes.push(box);
      const centerC = worldToChunk(
        (Math.min(mf.minX, mf.maxX) + Math.max(mf.minX, mf.maxX)) / 2,
        (Math.min(mf.minZ, mf.maxZ) + Math.max(mf.minZ, mf.maxZ)) / 2
      );
      const norm = `${centerC.chunkX},${centerC.chunkZ}`;
      if (!nonRenderChunkSet.has(norm)) {
        nonRenderChunkSet.add(norm);
        nonRenderPoints.push({ cx: centerC.chunkX, cz: centerC.chunkZ });
      }
    }
  }

  const trimmedClientSeed = frontier.clientSelectedSeed.trim();
  const trimmedBaseSeed = baseSeed.trim() || '0';

  return {
    originChunkX: Math.round(frontier.originChunkX || 0),
    originChunkZ: Math.round(frontier.originChunkZ || 0),
    nonRenderCutoffChunks:
      frontier.nonRenderCutoffChunks !== null &&
      frontier.nonRenderCutoffChunks !== undefined &&
      frontier.nonRenderCutoffChunks >= 0
        ? Math.round(frontier.nonRenderCutoffChunks)
        : null,
    nonRenderChunkSet,
    nonRenderPoints,
    underRenderBoxes,
    nonRenderBoxes,
    baseSeed: trimmedBaseSeed,
    baseVersion: baseVersion || 'bedrock-1.21.50',
    clientSeed: trimmedClientSeed || trimmedBaseSeed,
    clientVersion: frontier.clientSelectedVersion || LATEST_BEDROCK_VERSION_ID,
    useClientLatestForUnderRender: Boolean(frontier.useClientLatestForUnderRender),
  };
}

/**
 * Evaluates whether a chunk is:
 * - 'rendered'     (explored terrain rendered with world base seed/version)
 * - 'non_render'   (explicitly marked Non-Render boundary/chunk)
 * - 'under_render' (anything past a Non-Render cutoff/mark — rendered using client's Latest Seed/Version)
 */
export function evaluateChunkRenderState(
  cx: number,
  cz: number,
  compiled: CompiledRenderFrontier
): ChunkRenderStateKind {
  for (const box of compiled.underRenderBoxes) {
    if (cx >= box.minCx && cx <= box.maxCx && cz >= box.minCz && cz <= box.maxCz) {
      return 'under_render';
    }
  }

  if (compiled.nonRenderChunkSet.has(`${cx},${cz}`)) {
    return 'non_render';
  }
  for (const box of compiled.nonRenderBoxes) {
    if (cx >= box.minCx && cx <= box.maxCx && cz >= box.minCz && cz <= box.maxCz) {
      return 'non_render';
    }
  }

  // 1. Radial frontier cutoff: ring at distance === cutoff is 'non_render', everything past (> cutoff) is 'under_render'
  if (compiled.nonRenderCutoffChunks !== null) {
    const chebyshev = Math.max(
      Math.abs(cx - compiled.originChunkX),
      Math.abs(cz - compiled.originChunkZ)
    );
    if (chebyshev === compiled.nonRenderCutoffChunks) return 'non_render';
    if (chebyshev > compiled.nonRenderCutoffChunks) return 'under_render';
  }

  // 2. Directional outward projection: anything past an individually marked Non-Render chunk relative to origin
  for (const pt of compiled.nonRenderPoints) {
    const vx = pt.cx - compiled.originChunkX;
    const vz = pt.cz - compiled.originChunkZ;
    if (vx === 0 && vz === 0) {
      if (cx !== pt.cx || cz !== pt.cz) return 'under_render';
      continue;
    }
    const rx = cx - compiled.originChunkX;
    const rz = cz - compiled.originChunkZ;
    const vSq = vx * vx + vz * vz;
    const dot = rx * vx + rz * vz;
    if (dot > vSq) {
      const vLen = Math.sqrt(vSq);
      const perpDist = Math.abs(rx * vz - rz * vx) / vLen;
      // Wide outward sector strictly past the Non-Render mark
      if (perpDist <= Math.max(2.5, (dot / vSq - 1) * vLen * 0.9 + 1.5)) {
        return 'under_render';
      }
    }
  }

  return 'rendered';
}

/**
 * Resolves exact Seed, Version, and Render Status for a chunk.
 * When a chunk is 'under_render' (past a Non-Render cutoff) and useClientLatestForUnderRender is enabled,
 * it automatically switches rendering to the client's currently selected latest Bedrock version & seed.
 */
export function resolveChunkRenderContext(
  cx: number,
  cz: number,
  compiled: CompiledRenderFrontier
): ChunkTileRenderContext & { usesClientLatest: boolean } {
  const renderState = evaluateChunkRenderState(cx, cz, compiled);
  const usesClientLatest =
    renderState === 'under_render' && compiled.useClientLatestForUnderRender;
  return {
    renderState,
    usesClientLatest,
    seed: usesClientLatest ? compiled.clientSeed : compiled.baseSeed,
    versionId: usesClientLatest ? compiled.clientVersion : compiled.baseVersion,
  };
}

export function toggleChunkInNonRenderList(keys: string[], cx: number, cz: number): string[] {
  const key = `${Math.round(cx)},${Math.round(cz)}`;
  if (keys.includes(key)) {
    return keys.filter((k) => k !== key);
  }
  return [key, ...keys].slice(0, 200);
}
