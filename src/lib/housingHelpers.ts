import { MapFeature, Plot } from '../types/civic';

export interface ApartmentFloorBand {
  floorNumber: number;
  minY: number;
  maxY: number;
  unitsCount: number;
  gapAbove: number;
  sampleFlatRange: string;
}

/**
 * Formats a housing plot code from prefix + number (e.g. 'P' + '1' => 'P01', 'P' + '11' => 'P11').
 * Preserves already-prefixed values if user types e.g. 'P06'.
 */
export function formatHousingPlotCode(prefix: string, rawNumber: string): string {
  const cleanPrefix = prefix.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 8);
  const cleanRaw = rawNumber.trim().toUpperCase();
  if (!cleanRaw) return '';
  if (cleanPrefix && cleanRaw.startsWith(cleanPrefix)) {
    const rest = cleanRaw.slice(cleanPrefix.length);
    if (/^\d+$/.test(rest)) {
      return `${cleanPrefix}${rest.padStart(2, '0')}`.slice(0, 32);
    }
    return cleanRaw.slice(0, 32);
  }
  if (/^\d+$/.test(cleanRaw)) {
    return `${cleanPrefix || 'P'}${cleanRaw.padStart(2, '0')}`.slice(0, 32);
  }
  return `${cleanPrefix}${cleanRaw}`.slice(0, 32);
}

/**
 * Computes X/Z block footprint size from plot bounds.
 */
export function computePlotFootprint(minX: number, maxX: number, minZ: number, maxZ: number) {
  const width = Math.max(1, Math.abs(Math.round(maxX) - Math.round(minX)) + 1);
  const length = Math.max(1, Math.abs(Math.round(maxZ) - Math.round(minZ)) + 1);
  return { width, length, area: width * length };
}

/**
 * Computes total apartment block height in blocks from floor specs.
 * Supports floorGapBlocks = 0 (e.g. Colo Apartments has 0 block gap between floors in ownership lines).
 */
export function computeApartmentBlockHeight(
  floorCount: number,
  flatHeight: number,
  floorGapBlocks: number
): number {
  const floors = Math.max(0, Math.floor(Number(floorCount) || 0));
  const fH = Math.max(1, Math.floor(Number(flatHeight) || 0));
  const gap = Math.max(0, Math.floor(Number(floorGapBlocks) || 0));
  if (floors === 0) return 0;
  return floors * fH + Math.max(0, floors - 1) * gap;
}

/**
 * Generates per-floor Y-level ownership line bands for an apartment block.
 * Flat numbers returned in sampleFlatRange are for ownership-record reference only, never public land.
 */
export function computeApartmentFloorBands(
  baseMinY: number,
  floorCount: number,
  unitsPerFloor: number,
  flatHeight: number,
  floorGapBlocks: number
): ApartmentFloorBand[] {
  const floors = Math.min(80, Math.max(0, Math.floor(Number(floorCount) || 0)));
  const units = Math.max(0, Math.floor(Number(unitsPerFloor) || 0));
  const fH = Math.max(1, Math.floor(Number(flatHeight) || 0));
  const gap = Math.max(0, Math.floor(Number(floorGapBlocks) || 0));
  const startY = Math.round(Number(baseMinY) || 64);

  const bands: ApartmentFloorBand[] = [];
  let cursorY = startY;
  for (let f = 1; f <= floors; f++) {
    const bandMinY = cursorY;
    const bandMaxY = bandMinY + fH - 1;
    const firstFlat = `${f}${String(1).padStart(2, '0')}`;
    const lastFlat = units > 1 ? `${f}${String(units).padStart(2, '0')}` : firstFlat;
    bands.push({
      floorNumber: f,
      minY: bandMinY,
      maxY: bandMaxY,
      unitsCount: units,
      gapAbove: f < floors ? gap : 0,
      sampleFlatRange: units > 0 ? (units === 1 ? `Flat ${firstFlat}` : `Flats ${firstFlat}–${lastFlat}`) : '—',
    });
    cursorY = bandMaxY + 1 + gap;
  }
  return bands;
}

/**
 * Collects unique apartment complex names across MapFeatures and Plots so dropdowns stay synced.
 */
export function collectApartmentComplexNames(
  mapFeatures: MapFeature[],
  plots: Plot[]
): string[] {
  const set = new Set<string>();
  for (const mf of mapFeatures) {
    if (mf.apartmentComplexName?.trim()) set.add(mf.apartmentComplexName.trim());
    if (mf.kind === 'apartment' && mf.name.trim()) set.add(mf.name.trim());
    if (mf.kind === 'apartment' && mf.buildingOrComplex?.trim()) set.add(mf.buildingOrComplex.trim());
    if (mf.decoratedByComplex?.trim()) set.add(mf.decoratedByComplex.trim());
  }
  for (const pl of plots) {
    if (pl.apartmentComplexName?.trim()) set.add(pl.apartmentComplexName.trim());
    if (pl.plotType === 'apt_building' && pl.buildingName?.trim()) set.add(pl.buildingName.trim());
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

/**
 * Collects housing areas / residence sections with their configured plot code prefixes.
 */
export function collectHousingSections(
  mapFeatures: MapFeature[]
): { feature: MapFeature; prefix: string }[] {
  return mapFeatures
    .filter((mf) => mf.kind === 'housing_area' || mf.kind === 'section')
    .map((mf) => ({
      feature: mf,
      prefix:
        mf.housingPrefix?.trim().toUpperCase() ||
        (mf.kind === 'housing_area' ? (mf.name.trim().charAt(0) || 'P').toUpperCase() : ''),
    }))
    .sort((a, b) => a.feature.name.localeCompare(b.feature.name));
}

/**
 * Determines whether a pre-cut plot MapFeature is claimed based on explicit flag, owner CZ,
 * kind === 'taken_plot' / 'private_land', or overlapping registered Plot deed.
 */
export function isPreCutPlotClaimed(mf: MapFeature, plots: Plot[]): boolean {
  if (mf.isClaimed === true) return true;
  if (mf.isClaimed === false) return false;
  if (mf.kind === 'taken_plot' || mf.kind === 'private_land') return true;
  if (mf.ownerCitizenDocId && mf.ownerCitizenDocId.trim().length > 0) return true;
  const mfStatus = (mf.status || '').toLowerCase();
  if (mfStatus === 'claimed' || mfStatus === 'taken' || mfStatus === 'occupied') return true;
  const x1 = Math.min(mf.minX, mf.maxX);
  const x2 = Math.max(mf.minX, mf.maxX);
  const z1 = Math.min(mf.minZ, mf.maxZ);
  const z2 = Math.max(mf.minZ, mf.maxZ);
  const hasLinkedPlot = plots.some((pl) => {
    if (mf.plotCode && pl.plotCode && mf.plotCode.toLowerCase() === pl.plotCode.toLowerCase()) {
      return true;
    }
    const px1 = Math.min(pl.minX, pl.maxX);
    const px2 = Math.max(pl.minX, pl.maxX);
    const pz1 = Math.min(pl.minZ, pl.maxZ);
    const pz2 = Math.max(pl.minZ, pl.maxZ);
    return px1 <= x2 && px2 >= x1 && pz1 <= z2 && pz2 >= z1;
  });
  return hasLinkedPlot;
}

/**
 * Checks whether a road is flagged as semi-public / decorated by an apartment complex.
 * Land records ALWAYS classify it as a publicly accessible Road.
 */
export function isSemiPublicDecoratedRoad(mf: MapFeature): boolean {
  return mf.kind === 'road' && (mf.roadAccessType === 'semi_public_decorated' || Boolean(mf.decoratedByComplex?.trim()));
}

/**
 * Returns a concise public-land label for a pre-cut plot, house plot, road, or apartment block.
 * Never includes flat numbers on public land labels.
 */
export function getPublicFeatureDisplayLabel(mf: MapFeature): string {
  if (mf.apartmentComplexName && mf.blockName) {
    return `${mf.plotCode ? `${mf.plotCode} · ` : ''}${mf.apartmentComplexName} · ${mf.blockName}`;
  }
  if (mf.apartmentComplexName && mf.plotCode) {
    return `${mf.plotCode} · ${mf.apartmentComplexName}`;
  }
  if (mf.plotCode && !mf.name.toUpperCase().includes(mf.plotCode.toUpperCase())) {
    return `${mf.plotCode} · ${mf.name}`;
  }
  if (isSemiPublicDecoratedRoad(mf) && mf.decoratedByComplex) {
    return `${mf.name} (Road · ${mf.decoratedByComplex})`;
  }
  return mf.name;
}
