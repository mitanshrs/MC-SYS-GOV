export type WorldEditionChoice = 'Bedrock' | 'Java';

export interface WorldVersionPreset {
  id: string;
  label: string;
  edition: WorldEditionChoice;
  minY: number;
  maxY: number;
  seaLevel: number;
  mountainScale: number;
  salt: number;
  notes: string;
}

export const LATEST_BEDROCK_VERSION_ID = 'bedrock-1.21.80';
export const BEDROCK_1_21_50_VERSION_ID = 'bedrock-1.21.50';

export interface LatestSeedPreset {
  id: string;
  name: string;
  seed: string;
  recommendedVersionId: string;
  edition: WorldEditionChoice;
  highlight: string;
}

export const LATEST_BEDROCK_SEEDS: LatestSeedPreset[] = [
  {
    id: 'br-pale-garden-12150',
    name: 'Pale Garden Awakening',
    seed: '202612150',
    recommendedVersionId: 'bedrock-1.21.50',
    edition: 'Bedrock',
    highlight: '1.21.50 · Pale Oak ridges & Woodland border near spawn',
  },
  {
    id: 'br-cherry-trials-12150',
    name: 'Cherry Basin & Trials',
    seed: '77492012150',
    recommendedVersionId: 'bedrock-1.21.50',
    edition: 'Bedrock',
    highlight: '1.21.50 · Meadow ring, Cherry slopes & Trial Chambers',
  },
  {
    id: 'br-spring-drop-latest',
    name: 'Latest Spring Citadel Valley',
    seed: '-1934502180',
    recommendedVersionId: 'bedrock-1.21.80',
    edition: 'Bedrock',
    highlight: 'Latest Bedrock · Flat central plains flanked by tall peaks',
  },
  {
    id: 'br-port-capital-latest',
    name: 'Harbor Port & Inland Bay',
    seed: '441882026',
    recommendedVersionId: 'bedrock-1.21.80',
    edition: 'Bedrock',
    highlight: 'Latest Bedrock · Deep harbor bay ideal for claimable ports',
  },
  {
    id: 'br-jagged-peaks-latest',
    name: 'Jagged Alpine Ridge',
    seed: '889012180',
    recommendedVersionId: 'bedrock-1.21.80',
    edition: 'Bedrock',
    highlight: 'Latest Bedrock · Snowy slopes, stony crests & river valley',
  },
  {
    id: 'br-archipelago-12150',
    name: 'Warm Sea Archipelago',
    seed: '-604912150',
    recommendedVersionId: 'bedrock-1.21.50',
    edition: 'Bedrock',
    highlight: '1.21.50 · Island chain + coastal cliff towns',
  },
];

export const WORLD_VERSION_PRESETS: WorldVersionPreset[] = [
  {
    id: 'bedrock-1.21.80',
    label: 'Bedrock 1.21.80+ (Latest Release · Current Gen)',
    edition: 'Bedrock',
    minY: -64,
    maxY: 320,
    seaLevel: 63,
    mountainScale: 1.03,
    salt: 12180,
    notes: 'Latest Bedrock terrain (-64..320) with Pale Garden, Cherry Grove & Spring Drop biomes.',
  },
  {
    id: 'bedrock-1.21.50',
    label: 'Bedrock 1.21.50 (The Garden Awakens · Pale Garden)',
    edition: 'Bedrock',
    minY: -64,
    maxY: 320,
    seaLevel: 63,
    mountainScale: 1.02,
    salt: 12150,
    notes: 'Bedrock 1.21.50 Pale Garden terrain curve (-64..320) with Creaking Heart forests & resin ridges.',
  },
  {
    id: 'bedrock-1.21',
    label: 'Bedrock 1.21.0–1.21.40 (Tricky Trials)',
    edition: 'Bedrock',
    minY: -64,
    maxY: 320,
    seaLevel: 63,
    mountainScale: 1.0,
    salt: 12101,
    notes: 'Bedrock 1.21 Caves & Cliffs height curve (-64..320).',
  },
  {
    id: 'bedrock-1.18',
    label: 'Bedrock 1.18–1.20 (Caves & Cliffs)',
    edition: 'Bedrock',
    minY: -64,
    maxY: 320,
    seaLevel: 63,
    mountainScale: 0.98,
    salt: 11801,
    notes: 'Legacy Bedrock 1.18–1.20 mountains & deep ocean basins (-64..320).',
  },
  {
    id: 'java-1.21',
    label: 'Java 1.21.5+ (Modern Overworld)',
    edition: 'Java',
    minY: -64,
    maxY: 320,
    seaLevel: 63,
    mountainScale: 1.04,
    salt: 22101,
    notes: 'Java Edition 1.21+ multi-noise terrain with tall peaks (-64..320).',
  },
  {
    id: 'java-1.18',
    label: 'Java 1.18–1.20 (Caves & Cliffs)',
    edition: 'Java',
    minY: -64,
    maxY: 320,
    seaLevel: 63,
    mountainScale: 1.0,
    salt: 21801,
    notes: 'Java 1.18–1.20 terrain curve (-64..320).',
  },
  {
    id: 'java-1.16',
    label: 'Java 1.16 & Older (Classic 0..255)',
    edition: 'Java',
    minY: 0,
    maxY: 256,
    seaLevel: 63,
    mountainScale: 0.56,
    salt: 21601,
    notes: 'Pre-1.18 classic elevation curve (natural peaks typically Y=63..128).',
  },
  {
    id: 'superflat',
    label: 'Superflat Overworld (Y=4)',
    edition: 'Bedrock',
    minY: -64,
    maxY: 320,
    seaLevel: 4,
    mountainScale: 0,
    salt: 99001,
    notes: 'Flat natural ground at Y=4 for planned city grids.',
  },
];

export function getVersionPreset(versionId?: string): WorldVersionPreset {
  return (
    WORLD_VERSION_PRESETS.find((v) => v.id === versionId) || WORLD_VERSION_PRESETS[0]
  );
}

/**
 * Deterministic 32-bit hash matching Java String.hashCode for text seeds
 * and BigInt mixing for numeric Minecraft seeds.
 */
export function hashWorldSeed(seedInput: string, versionId?: string): {
  seedA: number;
  seedB: number;
  seedC: number;
  numericSeedLabel: string;
} {
  const raw = (seedInput || '0').trim() || '0';
  let baseLo = 0;
  let baseHi = 0;

  if (/^-?\d+$/.test(raw)) {
    try {
      const bi = BigInt(raw);
      baseLo = Number(bi & 0xffffffffn) | 0;
      baseHi = Number((bi >> 32n) & 0xffffffffn) | 0;
    } catch {
      for (let i = 0; i < raw.length; i++) {
        baseLo = (Math.imul(31, baseLo) + raw.charCodeAt(i)) | 0;
      }
      baseHi = baseLo ^ 0x9e3779b9;
    }
  } else {
    for (let i = 0; i < raw.length; i++) {
      baseLo = (Math.imul(31, baseLo) + raw.charCodeAt(i)) | 0;
    }
    baseHi = Math.imul(baseLo ^ 0x517cc1b7, 0x27d4eb2d) | 0;
  }

  const preset = getVersionPreset(versionId);
  const vSalt = preset.salt | 0;
  const editionSalt = preset.edition === 'Java' ? 0x3c6ef372 : 0x6a09e667;

  const seedA = (baseLo ^ vSalt ^ editionSalt) | 0;
  const seedB = (Math.imul(baseHi ^ vSalt, 0x85ebca6b) + 0xc2b2ae35) | 0;
  const seedC = (Math.imul(seedA ^ seedB, 0x27d4eb2f) ^ 0x165667b1) | 0;

  return {
    seedA,
    seedB,
    seedC,
    numericSeedLabel: /^-?\d+$/.test(raw) ? raw : String(baseLo),
  };
}

function hash2D(ix: number, iz: number, seed: number): number {
  let h = (Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + (seed | 0)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function smoothstep5(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smoothstep5(x - ix);
  const fz = smoothstep5(z - iz);

  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);

  const x1 = a + (b - a) * fx;
  const x2 = c + (d - c) * fx;
  return (x1 + (x2 - x1) * fz) * 2 - 1; // [-1, 1]
}

function fbm2D(
  x: number,
  z: number,
  seed: number,
  octaves: number,
  baseFreq: number
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = baseFreq;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, z * freq, (seed + i * 1013904223) | 0);
    norm += amp;
    amp *= 0.5;
    freq *= 2.02;
  }
  return norm > 0 ? sum / norm : 0;
}

export interface TerrainSample {
  biomeId: string;
  biomeName: string;
  rgb: [number, number, number];
  surfaceY: number;
  naturalPeakY: number;
  isWater: boolean;
}

export function sampleTerrainAt(
  worldX: number,
  worldZ: number,
  seedInput: string,
  versionId?: string
): TerrainSample {
  const preset = getVersionPreset(versionId);
  if (preset.id === 'superflat' || preset.mountainScale === 0) {
    const isGridLine = ((worldX & 15) === 0 || (worldZ & 15) === 0);
    return {
      biomeId: 'plains',
      biomeName: 'Superflat Plains',
      rgb: isGridLine ? [136, 174, 92] : [146, 186, 98],
      surfaceY: 4,
      naturalPeakY: 4,
      isWater: false,
    };
  }

  const { seedA, seedB, seedC } = hashWorldSeed(seedInput, preset.id);

  // Macro terrain signals matching Minecraft biome scale
  const cont = fbm2D(worldX, worldZ, seedA, 4, 0.0022); // Oceans <-> Inland
  const erosion = fbm2D(worldX + 700, worldZ - 420, seedB, 3, 0.0034); // Flat <-> Jagged
  const ridgeRaw = fbm2D(worldX - 310, worldZ + 940, seedC, 4, 0.0052);
  const peaks = 1 - Math.abs(ridgeRaw) * 2; // Ridged [-1..1]
  const temp = fbm2D(worldX + 1900, worldZ + 1100, seedA ^ 0x4f1bbcdc, 3, 0.0017);
  const humid = fbm2D(worldX - 1400, worldZ + 2200, seedB ^ 0x13198a2e, 3, 0.0019);
  const riverVal = Math.abs(fbm2D(worldX + 410, worldZ - 610, seedC ^ 0x7f4a7c15, 3, 0.0031));

  const mScale = preset.mountainScale;
  let surfaceY = preset.seaLevel + 4;
  let biomeId = 'plains';
  let biomeName = 'Plains';
  let rgb: [number, number, number] = [141, 179, 96];
  let treeCanopy = 0;
  let isWater = false;

  // Deterministic canopy scatter so forested chunks reflect natural trees accurately
  const canopyChance = hash2D(worldX >> 2, worldZ >> 2, seedC ^ 0x55aa55aa);
  const localTreeH = canopyChance > 0.36 ? 6 + Math.floor(hash2D(worldX, worldZ, seedA) * 3) : 0;

  if (cont < -0.22) {
    // Deep & Normal Oceans
    const depth = Math.max(2, Math.min(26, Math.round((-0.22 - cont) * 58)));
    surfaceY = Math.max(preset.minY + 12, preset.seaLevel - depth);
    isWater = true;
    if (cont < -0.38) {
      biomeId = temp < -0.25 ? 'deep_cold_ocean' : 'deep_ocean';
      biomeName = temp < -0.25 ? 'Deep Cold Ocean' : 'Deep Ocean';
      rgb = temp < -0.25 ? [38, 62, 134] : [36, 72, 156];
    } else {
      biomeId = temp < -0.3 ? 'cold_ocean' : 'ocean';
      biomeName = temp < -0.3 ? 'Cold Ocean' : 'Ocean';
      rgb = temp < -0.3 ? [54, 92, 174] : [56, 108, 202];
    }
  } else if (riverVal < 0.036 && cont < 0.36 && peaks < 0.35) {
    // Winding Rivers
    surfaceY = preset.seaLevel - 3;
    isWater = true;
    biomeId = temp < -0.32 ? 'frozen_river' : 'river';
    biomeName = temp < -0.32 ? 'Frozen River' : 'River';
    rgb = temp < -0.32 ? [164, 198, 232] : [64, 134, 218];
  } else if (cont < -0.15) {
    // Coastal Beaches
    surfaceY = preset.seaLevel + 1 + Math.round((cont + 0.22) * 28);
    if (temp < -0.28) {
      biomeId = 'snowy_beach';
      biomeName = 'Snowy Beach';
      rgb = [232, 238, 224];
    } else {
      biomeId = 'beach';
      biomeName = 'Beach';
      rgb = [236, 222, 162];
    }
  } else {
    // Inland terrain height calculation
    const inlandBase = Math.max(0, cont + 0.16) * 28;
    const hillBoost = Math.max(0, 0.35 - erosion) * 34 * mScale;
    const peakBoost = peaks > 0.25 ? Math.pow(peaks - 0.25, 1.35) * 145 * mScale : Math.max(-6, peaks * 10);
    const microRipple = Math.round(fbm2D(worldX, worldZ, seedB ^ 0x3333, 2, 0.025) * 4);
    surfaceY = Math.min(
      preset.maxY - 24,
      Math.max(preset.seaLevel + 1, Math.round(preset.seaLevel + inlandBase + hillBoost + peakBoost + microRipple))
    );

    if (surfaceY >= (preset.id === 'java-1.16' ? 96 : 138)) {
      // Mountain & Peak Biomes
      if (temp < -0.05) {
        biomeId = surfaceY > 158 ? 'jagged_peaks' : 'snowy_slopes';
        biomeName = surfaceY > 158 ? 'Jagged Peaks' : 'Snowy Slopes';
        rgb = surfaceY > 158 ? [242, 246, 250] : [214, 226, 232];
      } else if (temp > 0.24) {
        biomeId = 'stony_peaks';
        biomeName = 'Stony Peaks';
        rgb = [148, 152, 156];
      } else {
        biomeId = 'meadow';
        biomeName = 'Meadow';
        rgb = [132, 174, 108];
        treeCanopy = canopyChance > 0.85 ? 7 : 0;
      }
    } else if (temp > 0.28) {
      // Arid & Tropical Hot Biomes
      if (humid < -0.14) {
        if (erosion < -0.12) {
          biomeId = 'badlands';
          biomeName = 'Badlands';
          rgb = [208, 118, 68];
        } else {
          biomeId = 'desert';
          biomeName = 'Desert';
          rgb = [232, 212, 146];
        }
      } else if (humid < 0.22) {
        biomeId = 'savanna';
        biomeName = 'Savanna';
        rgb = [178, 168, 86];
        treeCanopy = localTreeH > 0 && canopyChance > 0.65 ? 6 : 0;
      } else {
        biomeId = 'jungle';
        biomeName = 'Jungle';
        rgb = [72, 148, 44];
        treeCanopy = canopyChance > 0.22 ? 12 + Math.floor(hash2D(worldX, worldZ, seedC) * 7) : 0;
      }
    } else if (temp < -0.26) {
      // Cold & Snowy Biomes
      if (humid > 0.08) {
        biomeId = 'snowy_taiga';
        biomeName = 'Snowy Taiga';
        rgb = [110, 142, 128];
        treeCanopy = localTreeH > 0 ? localTreeH + 2 : 0;
      } else {
        biomeId = 'snowy_plains';
        biomeName = 'Snowy Plains';
        rgb = [236, 242, 246];
        treeCanopy = canopyChance > 0.9 ? 6 : 0;
      }
    } else {
      // Temperate Biomes
      if (humid > 0.34 && cont < 0.08) {
        biomeId = 'swamp';
        biomeName = 'Swamp';
        rgb = [88, 112, 76];
        surfaceY = Math.min(surfaceY, preset.seaLevel + 2);
        treeCanopy = localTreeH > 0 ? 5 : 0;
      } else if (humid > 0.25) {
        const supportsPaleGarden =
          preset.id === 'bedrock-1.21.80' ||
          preset.id === 'bedrock-1.21.50' ||
          preset.id === 'bedrock-1.21' ||
          preset.id === 'java-1.21';
        const paleThreshold = preset.id === 'bedrock-1.21.50' || preset.id === 'bedrock-1.21.80' ? 0.06 : 0.0;
        if (supportsPaleGarden && temp < paleThreshold && erosion < -0.02) {
          biomeId = 'pale_garden';
          biomeName = 'Pale Garden';
          rgb = [126, 132, 128];
          treeCanopy = localTreeH > 0 ? 8 : 0;
        } else {
          biomeId = 'dark_forest';
          biomeName = 'Dark Forest';
          rgb = [66, 102, 46];
          treeCanopy = canopyChance > 0.24 ? 8 : 0;
        }
      } else if (humid > 0.05) {
        if (temp > 0.08 && erosion < -0.04) {
          biomeId = 'birch_forest';
          biomeName = 'Birch Forest';
          rgb = [116, 162, 76];
          treeCanopy = localTreeH > 0 ? 7 : 0;
        } else if (temp < -0.06) {
          biomeId = 'taiga';
          biomeName = 'Taiga';
          rgb = [84, 122, 84];
          treeCanopy = localTreeH > 0 ? 9 : 0;
        } else {
          biomeId = 'forest';
          biomeName = 'Forest';
          rgb = [86, 138, 60];
          treeCanopy = localTreeH > 0 ? 7 : 0;
        }
      } else {
        biomeId = 'plains';
        biomeName = 'Plains';
        rgb = [138, 180, 92];
        treeCanopy = canopyChance > 0.92 ? 6 : 0;
      }
    }
  }

  return {
    biomeId,
    biomeName,
    rgb,
    surfaceY,
    naturalPeakY: isWater ? preset.seaLevel : surfaceY + treeCanopy,
    isWater,
  };
}

export interface ChunkTerrainAnalysis {
  chunkX: number;
  chunkZ: number;
  spanChunks: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
  naturalHighestY: number;
  naturalSurfaceHighestY: number;
  naturalMedianY: number;
  naturalLowestY: number;
  peakCoord: { x: number; z: number; biomeName: string; surfaceY: number };
  dominantBiome: string;
  hasWater: boolean;
}

export function analyzeChunkNaturalTerrain(
  chunkX: number,
  chunkZ: number,
  spanChunks: number,
  seedInput: string,
  versionId?: string
): ChunkTerrainAnalysis {
  const safeSpan = Math.max(1, Math.min(16, Math.round(spanChunks || 1)));
  const minX = chunkX * 16;
  const maxX = (chunkX + safeSpan) * 16 - 1;
  const minZ = chunkZ * 16;
  const maxZ = (chunkZ + safeSpan) * 16 - 1;

  // Step 1 for 1x1..4x4 chunks (exact block precision), step 2 for larger spans
  const step = safeSpan <= 4 ? 1 : 2;
  let naturalHighestY = -64;
  let naturalSurfaceHighestY = -64;
  let naturalLowestY = 320;
  let peakCoord = { x: minX, z: minZ, biomeName: 'Plains', surfaceY: 64 };
  let hasWater = false;
  const biomeCounts = new Map<string, number>();
  const surfaceSamples: number[] = [];

  for (let x = minX; x <= maxX; x += step) {
    for (let z = minZ; z <= maxZ; z += step) {
      const s = sampleTerrainAt(x, z, seedInput, versionId);
      surfaceSamples.push(s.surfaceY);
      if (s.isWater) hasWater = true;
      if (s.surfaceY < naturalLowestY) naturalLowestY = s.surfaceY;
      if (s.surfaceY > naturalSurfaceHighestY) naturalSurfaceHighestY = s.surfaceY;
      if (s.naturalPeakY > naturalHighestY) {
        naturalHighestY = s.naturalPeakY;
        peakCoord = { x, z, biomeName: s.biomeName, surfaceY: s.surfaceY };
      }
      biomeCounts.set(s.biomeName, (biomeCounts.get(s.biomeName) || 0) + 1);
    }
  }

  surfaceSamples.sort((a, b) => a - b);
  const naturalMedianY =
    surfaceSamples.length > 0
      ? surfaceSamples[Math.floor(surfaceSamples.length / 2)]
      : 64;

  let dominantBiome = 'Plains';
  let topCount = -1;
  biomeCounts.forEach((cnt, bName) => {
    if (cnt > topCount) {
      topCount = cnt;
      dominantBiome = bName;
    }
  });

  return {
    chunkX,
    chunkZ,
    spanChunks: safeSpan,
    minX,
    maxX,
    minZ,
    maxZ,
    centerX: Math.round(((minX + maxX) / 2) * 10) / 10,
    centerZ: Math.round(((minZ + maxZ) / 2) * 10) / 10,
    naturalHighestY,
    naturalSurfaceHighestY,
    naturalMedianY,
    naturalLowestY,
    peakCoord,
    dominantBiome,
    hasWater,
  };
}

// LRU Cache for 16x16 chunk RGBA pixel buffers (sampled at stride=2 => 8x8 pixels per chunk)
const CHUNK_TILE_CACHE = new Map<string, Uint8ClampedArray>();
const MAX_CACHED_TILES = 1800;

export function getChunkTilePixels8x8(
  chunkX: number,
  chunkZ: number,
  seedInput: string,
  versionId?: string
): Uint8ClampedArray {
  const key = `${seedInput}|${versionId || 'bedrock-1.21'}|${chunkX},${chunkZ}`;
  const hit = CHUNK_TILE_CACHE.get(key);
  if (hit) {
    // refresh LRU
    CHUNK_TILE_CACHE.delete(key);
    CHUNK_TILE_CACHE.set(key, hit);
    return hit;
  }

  const pixels = new Uint8ClampedArray(8 * 8 * 4);
  const baseX = chunkX * 16;
  const baseZ = chunkZ * 16;
  const preset = getVersionPreset(versionId);

  for (let pz = 0; pz < 8; pz++) {
    for (let px = 0; px < 8; px++) {
      const wx = baseX + px * 2;
      const wz = baseZ + pz * 2;
      const cur = sampleTerrainAt(wx, wz, seedInput, versionId);
      let [r, g, b] = cur.rgb;

      if (!cur.isWater && preset.mountainScale > 0) {
        const nw = sampleTerrainAt(wx - 2, wz - 2, seedInput, versionId);
        const slope = Math.max(-14, Math.min(14, cur.surfaceY - nw.surfaceY));
        const shade = slope * 3.1;
        r = Math.max(0, Math.min(255, Math.round(r + shade)));
        g = Math.max(0, Math.min(255, Math.round(g + shade)));
        b = Math.max(0, Math.min(255, Math.round(b + shade)));
      } else if (cur.isWater) {
        const depthTint = Math.max(-24, Math.min(8, (cur.surfaceY - (preset.seaLevel - 6)) * 1.4));
        r = Math.max(12, Math.min(255, Math.round(r + depthTint)));
        g = Math.max(20, Math.min(255, Math.round(g + depthTint)));
        b = Math.max(40, Math.min(255, Math.round(b + depthTint)));
      }

      const idx = (pz * 8 + px) * 4;
      pixels[idx] = r;
      pixels[idx + 1] = g;
      pixels[idx + 2] = b;
      pixels[idx + 3] = 255;
    }
  }

  if (CHUNK_TILE_CACHE.size >= MAX_CACHED_TILES) {
    const oldest = CHUNK_TILE_CACHE.keys().next().value;
    if (oldest !== undefined) CHUNK_TILE_CACHE.delete(oldest);
  }
  CHUNK_TILE_CACHE.set(key, pixels);
  return pixels;
}

export type ChunkRenderStateKind = 'rendered' | 'non_render' | 'under_render';

export interface ChunkTileRenderContext {
  seed: string;
  versionId: string;
  renderState: ChunkRenderStateKind;
}

/**
 * Renders the Seed + Version terrain base map covering [minChunkX..maxChunkX, minChunkZ..maxChunkZ]
 * to a clean canvas Data URL for fast crisp <image> compositing inside the main SVG viewport.
 * Supports resolving each chunk's render state (Rendered / Non-Render / Under Render) so chunks
 * past a Non-Render frontier automatically use the client's Latest Bedrock seed/version selection.
 */
export function renderSeedChunkBandToDataUrl(
  minChunkX: number,
  maxChunkX: number,
  minChunkZ: number,
  maxChunkZ: number,
  seedInput: string,
  versionId?: string,
  resolveChunkContext?: (cx: number, cz: number) => ChunkTileRenderContext
): { dataUrl: string; minX: number; minZ: number; widthBlocks: number; heightBlocks: number } | null {
  if (typeof document === 'undefined') return null;
  const cols = Math.max(1, maxChunkX - minChunkX + 1);
  const rows = Math.max(1, maxChunkZ - minChunkZ + 1);
  // Keep canvas nimble even if zoomed far out
  if (cols * rows > 1600) return null;

  const canvas = document.createElement('canvas');
  canvas.width = cols * 8;
  canvas.height = rows * 8;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(canvas.width, canvas.height);
  const out = imgData.data;

  for (let cz = minChunkZ; cz <= maxChunkZ; cz++) {
    const rowOff = (cz - minChunkZ) * 8;
    for (let cx = minChunkX; cx <= maxChunkX; cx++) {
      const colOff = (cx - minChunkX) * 8;
      const chunkCtx = resolveChunkContext
        ? resolveChunkContext(cx, cz)
        : {
            seed: seedInput,
            versionId: versionId || LATEST_BEDROCK_VERSION_ID,
            renderState: 'rendered' as ChunkRenderStateKind,
          };
      const tile = getChunkTilePixels8x8(cx, cz, chunkCtx.seed, chunkCtx.versionId);

      for (let py = 0; py < 8; py++) {
        for (let px = 0; px < 8; px++) {
          const srcIdx = (py * 8 + px) * 4;
          const dstIdx = ((rowOff + py) * canvas.width + colOff + px) * 4;
          let r = tile[srcIdx];
          let g = tile[srcIdx + 1];
          let b = tile[srcIdx + 2];

          if (chunkCtx.renderState === 'non_render') {
            // Crisp amber/red border + warm frontier tint to mark exact Non-Render cutoff
            const onEdge = px === 0 || py === 0 || px === 7 || py === 7;
            if (onEdge) {
              r = 220;
              g = 38;
              b = 38;
            } else {
              r = Math.min(255, Math.round(r * 0.72 + 245 * 0.28));
              g = Math.min(255, Math.round(g * 0.72 + 158 * 0.28));
              b = Math.min(255, Math.round(b * 0.72 + 11 * 0.28));
            }
          } else if (chunkCtx.renderState === 'under_render') {
            // Subtle cool slate/violet hatch overlay distinguishing Under Render (Latest Client Gen)
            const isHatch = (px + py) % 4 === 0;
            if (isHatch) {
              r = Math.round(r * 0.78 + 79 * 0.22);
              g = Math.round(g * 0.78 + 70 * 0.22);
              b = Math.round(b * 0.78 + 229 * 0.22);
            } else {
              r = Math.round(r * 0.9 + 59 * 0.1);
              g = Math.round(g * 0.9 + 130 * 0.1);
              b = Math.round(b * 0.9 + 246 * 0.1);
            }
          }

          out[dstIdx] = r;
          out[dstIdx + 1] = g;
          out[dstIdx + 2] = b;
          out[dstIdx + 3] = 255;
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return {
    dataUrl: canvas.toDataURL('image/png'),
    minX: minChunkX * 16,
    minZ: minChunkZ * 16,
    widthBlocks: cols * 16,
    heightBlocks: rows * 16,
  };
}

/**
 * Generates an 8x8 pixel natural Minecraft green grass tile for chunks when Seed View is disabled.
 */
export function getGrassTilePixels8x8(chunkX: number, chunkZ: number): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(8 * 8 * 4);
  const baseX = chunkX * 16;
  const baseZ = chunkZ * 16;

  for (let pz = 0; pz < 8; pz++) {
    for (let px = 0; px < 8; px++) {
      const wx = baseX + px * 2;
      const wz = baseZ + pz * 2;
      const n = hash2D(wx, wz, 0x2f6e2b1);
      const checker = ((Math.floor(wx / 16) + Math.floor(wz / 16)) & 1) === 0 ? 2 : -2;
      const delta = Math.round((n - 0.5) * 14) + checker;

      const idx = (pz * 8 + px) * 4;
      pixels[idx] = Math.max(82, Math.min(138, 108 + delta));
      pixels[idx + 1] = Math.max(148, Math.min(196, 169 + delta));
      pixels[idx + 2] = Math.max(54, Math.min(96, 72 + delta));
      pixels[idx + 3] = 255;
    }
  }
  return pixels;
}

/**
 * Renders a pure green grass background band across [minChunkX..maxChunkX, minChunkZ..maxChunkZ]
 * whenever Seed View is globally disabled (all unphotographed chunks stay green grass).
 */
export function renderGrassChunkBandToDataUrl(
  minChunkX: number,
  maxChunkX: number,
  minChunkZ: number,
  maxChunkZ: number
): { dataUrl: string; minX: number; minZ: number; widthBlocks: number; heightBlocks: number } | null {
  if (typeof document === 'undefined') return null;
  const cols = Math.max(1, maxChunkX - minChunkX + 1);
  const rows = Math.max(1, maxChunkZ - minChunkZ + 1);
  if (cols * rows > 1600) return null;

  const canvas = document.createElement('canvas');
  canvas.width = cols * 8;
  canvas.height = rows * 8;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(canvas.width, canvas.height);
  const out = imgData.data;

  for (let cz = minChunkZ; cz <= maxChunkZ; cz++) {
    const rowOff = (cz - minChunkZ) * 8;
    for (let cx = minChunkX; cx <= maxChunkX; cx++) {
      const colOff = (cx - minChunkX) * 8;
      const tile = getGrassTilePixels8x8(cx, cz);

      for (let py = 0; py < 8; py++) {
        for (let px = 0; px < 8; px++) {
          const srcIdx = (py * 8 + px) * 4;
          const dstIdx = ((rowOff + py) * canvas.width + colOff + px) * 4;
          out[dstIdx] = tile[srcIdx];
          out[dstIdx + 1] = tile[srcIdx + 1];
          out[dstIdx + 2] = tile[srcIdx + 2];
          out[dstIdx + 3] = 255;
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return {
    dataUrl: canvas.toDataURL('image/png'),
    minX: minChunkX * 16,
    minZ: minChunkZ * 16,
    widthBlocks: cols * 16,
    heightBlocks: rows * 16,
  };
}

