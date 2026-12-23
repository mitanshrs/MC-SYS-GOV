import { ApartmentBlockDef, Citizen, GroundFloorMode, MapFeature, OwnershipKind, Plot } from '../types/civic';

export const GROUND_FLOOR_MODE_LABELS: Record<GroundFloorMode, string> = {
  lobby: 'Lobby (no flats on GF)',
  flat: 'Flats (GF = Floor 0)',
  commercial: 'Commercial / Shops',
  parking: 'Parking',
  amenities: 'Amenities',
};

export const OWNERSHIP_KIND_LABELS: Record<OwnershipKind, string> = {
  private_person: 'Private (Person)',
  private_business: 'Private (Business)',
  government: 'Government',
  apartment_residents: 'People of the Apartment',
};

export const OWNERSHIP_KIND_BADGE_CLASSES: Record<OwnershipKind, string> = {
  private_person: 'bg-sky-50 text-sky-900 border-sky-200',
  private_business: 'bg-violet-50 text-violet-900 border-violet-200',
  government: 'bg-indigo-50 text-indigo-900 border-indigo-200',
  apartment_residents: 'bg-teal-50 text-teal-900 border-teal-200',
};

export function resolvePlotOwnershipKind(plot: {
  ownershipType?: OwnershipKind;
  plotType?: string;
  ownerBusinessDocId?: string;
  ownerBusinessName?: string;
}): OwnershipKind {
  if (plot.ownershipType) return plot.ownershipType;
  if (plot.ownerBusinessDocId || plot.ownerBusinessName || plot.plotType === 'shop') {
    return 'private_business';
  }
  return 'private_person';
}

/**
 * Returns the primary legal owner label for a Plot or MapFeature.
 * Shop / Business plots ALWAYS show the Business Name (never the owner's personal name).
 */
export function getOwnershipDisplayLabel(
  entity: {
    ownershipType?: OwnershipKind;
    plotType?: string;
    citizenDocId?: string;
    ownerCitizenDocId?: string;
    ownerBusinessDocId?: string;
    ownerBusinessName?: string;
    ownerGroupLabel?: string;
    apartmentComplexName?: string;
  },
  citizens: Citizen[] = []
): string {
  const kind = resolvePlotOwnershipKind(entity);
  if (kind === 'private_business') {
    const bizName = entity.ownerBusinessName?.trim();
    const bizId = entity.ownerBusinessDocId?.trim();
    if (bizName && bizId) return `${bizName} (${bizId})`;
    if (bizName) return bizName;
    if (bizId) return `Business ${bizId}`;
    return 'Business Asset (Unlinked)';
  }
  if (kind === 'government') {
    return entity.ownerGroupLabel?.trim() || 'Government';
  }
  if (kind === 'apartment_residents') {
    if (entity.ownerGroupLabel?.trim()) return entity.ownerGroupLabel.trim();
    if (entity.apartmentComplexName?.trim()) return `People of ${entity.apartmentComplexName.trim()}`;
    return 'People of the Apartment';
  }
  const czId = entity.citizenDocId || entity.ownerCitizenDocId || '';
  if (!czId) return 'Unassigned';
  const cz = citizens.find((c) => c.docId === czId);
  return cz ? `${cz.username} (${cz.docId})` : czId;
}

export interface ApartmentComplexBlockEntry {
  key: string;
  source: 'feature' | 'plot';
  id: string;
  docId: string;
  blockName: string;
  plotCode?: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  floorCount: number;
  unitsPerFloor: number;
  floorGapBlocks: number;
  flatWidth: number;
  flatLength: number;
  flatHeight: number;
  blockWidth: number;
  blockLength: number;
  blockHeight: number;
  floor1StartY?: number;
  totalFlats: number;
  ownershipType?: OwnershipKind;
  ownerBusinessName?: string;
  ownerBusinessDocId?: string;
  ownerGroupLabel?: string;
  areaCode?: string;
  districtName?: string;
  sectionName?: string;
  roadName?: string;
}

export interface ApartmentComplexGroup {
  complexName: string;
  blocks: ApartmentComplexBlockEntry[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  totalBlocks: number;
  totalFloors: number;
  totalFlats: number;
  totalFootprintArea: number;
  ownershipTypes: OwnershipKind[];
}

export interface GeneratedFlatUnit {
  flatNumber: string;
  floorNumber: number;
  unitIndex: number;
  minY: number;
  maxY: number;
  flatWidth: number;
  flatLength: number;
  flatHeight: number;
  ownedPlot?: Plot;
}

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
  floorGapBlocks: number,
  floor1StartY?: number
): ApartmentFloorBand[] {
  const floors = Math.min(80, Math.max(0, Math.floor(Number(floorCount) || 0)));
  const units = Math.max(0, Math.floor(Number(unitsPerFloor) || 0));
  const fH = Math.max(1, Math.floor(Number(flatHeight) || 0));
  const gap = Math.max(0, Math.floor(Number(floorGapBlocks) || 0));
  const hasCalibratedF1 = floor1StartY !== undefined && Number.isFinite(Number(floor1StartY));
  const startY = hasCalibratedF1 ? Math.round(Number(floor1StartY)) : Math.round(Number(baseMinY) || 64);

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
  return mf.name;
}

/**
 * Groups all apartment blocks belonging to the same Apartment Complex across MapFeatures and Plots.
 * Computes combined hull bounds (minX/maxX/minZ/maxZ) and sums blocks, floors, flats, and footprint area.
 * Individual flat numbers are NEVER exposed as public map labels — only complex & block names.
 */
export function groupApartmentComplexes(
  mapFeatures: MapFeature[],
  plots: Plot[]
): ApartmentComplexGroup[] {
  const byComplex = new Map<
    string,
    {
      displayName: string;
      blocks: ApartmentComplexBlockEntry[];
      seenKeys: Set<string>;
    }
  >();

  const ensureGroup = (rawName: string) => {
    const trimmed = rawName.trim();
    const norm = trimmed.toLowerCase();
    let entry = byComplex.get(norm);
    if (!entry) {
      entry = { displayName: trimmed, blocks: [], seenKeys: new Set() };
      byComplex.set(norm, entry);
    }
    return entry;
  };

  for (const mf of mapFeatures) {
    const cName =
      mf.apartmentComplexName?.trim() ||
      (mf.kind === 'apartment' ? mf.name.trim() : '');
    if (!cName) continue;
    if (mf.kind === 'road') continue;

    const grp = ensureGroup(cName);
    const x1 = Math.min(mf.minX, mf.maxX);
    const x2 = Math.max(mf.minX, mf.maxX);
    const z1 = Math.min(mf.minZ, mf.maxZ);
    const z2 = Math.max(mf.minZ, mf.maxZ);
    const fp = computePlotFootprint(x1, x2, z1, z2);
    const fl = Math.max(0, Math.floor(Number(mf.floorCount) || 0));
    const upf = Math.max(0, Math.floor(Number(mf.unitsPerFloor) || 0));
    const gap = Math.max(0, Math.floor(Number(mf.floorGapBlocks) || 0));
    const fw = Math.max(1, Math.floor(Number(mf.flatWidth) || fp.width));
    const fL = Math.max(1, Math.floor(Number(mf.flatLength) || fp.length));
    const fh = Math.max(1, Math.floor(Number(mf.flatHeight) || 4));
    const bH = mf.blockHeight ?? (fl > 0 ? computeApartmentBlockHeight(fl, fh, gap) : Math.max(1, Math.abs(mf.maxY - mf.minY) + 1));
    const blkLabel = mf.blockName?.trim() || mf.plotCode?.trim() || mf.name.trim();
    const dedupKey = `f:${mf.id}`;
    if (!grp.seenKeys.has(dedupKey)) {
      grp.seenKeys.add(dedupKey);
      grp.blocks.push({
        key: dedupKey,
        source: 'feature',
        id: mf.id,
        docId: mf.docId,
        blockName: blkLabel,
        plotCode: mf.plotCode,
        minX: x1,
        maxX: x2,
        minY: Math.min(mf.minY, mf.maxY),
        maxY: Math.max(mf.minY, mf.maxY),
        minZ: z1,
        maxZ: z2,
        floorCount: fl,
        unitsPerFloor: upf,
        floorGapBlocks: gap,
        flatWidth: fw,
        flatLength: fL,
        flatHeight: fh,
        blockWidth: mf.blockWidth ?? fp.width,
        blockLength: mf.blockLength ?? fp.length,
        blockHeight: bH,
        ...(mf.floor1StartY !== undefined && Number.isFinite(Number(mf.floor1StartY)) ? { floor1StartY: Math.round(Number(mf.floor1StartY)) } : {}),
        totalFlats: fl * upf,
        ownershipType: mf.ownershipType,
        ownerBusinessName: mf.ownerBusinessName,
        ownerBusinessDocId: mf.ownerBusinessDocId,
        ownerGroupLabel: mf.ownerGroupLabel,
        areaCode: mf.areaCode,
        districtName: mf.districtName,
        sectionName: mf.sectionName,
        roadName: mf.roadName,
      });
    }
  }

  for (const pl of plots) {
    const cName = pl.apartmentComplexName?.trim();
    if (!cName) continue;
    const grp = ensureGroup(cName);
    const x1 = Math.min(pl.minX, pl.maxX);
    const x2 = Math.max(pl.minX, pl.maxX);
    const z1 = Math.min(pl.minZ, pl.maxZ);
    const z2 = Math.max(pl.minZ, pl.maxZ);
    const blkLabel = pl.blockName?.trim() || pl.plotCode?.trim() || pl.name.trim();

    // Avoid double-counting a flat deed that sits inside an already listed complex block
    const alreadyCovered = grp.blocks.some(
      (b) =>
        (pl.blockName && b.blockName.toLowerCase() === pl.blockName.trim().toLowerCase()) ||
        (pl.plotCode && b.plotCode && b.plotCode.toLowerCase() === pl.plotCode.trim().toLowerCase())
    );
    if (alreadyCovered) continue;

    const fp = computePlotFootprint(x1, x2, z1, z2);
    const fl = Math.max(0, Math.floor(Number(pl.floorCount) || 0));
    const upf = Math.max(0, Math.floor(Number(pl.unitsPerFloor) || 0));
    const gap = Math.max(0, Math.floor(Number(pl.floorGapBlocks) || 0));
    const fw = Math.max(1, Math.floor(Number(pl.flatWidth) || fp.width));
    const fL = Math.max(1, Math.floor(Number(pl.flatLength) || fp.length));
    const fh = Math.max(1, Math.floor(Number(pl.flatHeight) || 4));
    const bH = pl.blockHeight ?? (fl > 0 ? computeApartmentBlockHeight(fl, fh, gap) : Math.max(1, Math.abs(pl.maxY - pl.minY) + 1));

    const dedupKey = `p:${pl.id}`;
    grp.seenKeys.add(dedupKey);
    grp.blocks.push({
      key: dedupKey,
      source: 'plot',
      id: pl.id,
      docId: pl.docId,
      blockName: blkLabel,
      plotCode: pl.plotCode,
      minX: x1,
      maxX: x2,
      minY: Math.min(pl.minY, pl.maxY),
      maxY: Math.max(pl.minY, pl.maxY),
      minZ: z1,
      maxZ: z2,
      floorCount: fl,
      unitsPerFloor: upf,
      floorGapBlocks: gap,
      flatWidth: fw,
      flatLength: fL,
      flatHeight: fh,
      blockWidth: pl.blockWidth ?? fp.width,
      blockLength: pl.blockLength ?? fp.length,
      blockHeight: bH,
      ...(pl.floor1StartY !== undefined && Number.isFinite(Number(pl.floor1StartY)) ? { floor1StartY: Math.round(Number(pl.floor1StartY)) } : {}),
      totalFlats: fl * upf,
      ownershipType: pl.ownershipType,
      ownerBusinessName: pl.ownerBusinessName,
      ownerBusinessDocId: pl.ownerBusinessDocId,
      ownerGroupLabel: pl.ownerGroupLabel,
      areaCode: pl.areaCode,
      districtName: pl.districtName,
      sectionName: pl.sectionName,
      roadName: pl.roadName,
    });
  }

  return Array.from(byComplex.values())
    .filter((g) => g.blocks.length > 0)
    .map((g) => {
      const minX = Math.min(...g.blocks.map((b) => b.minX));
      const maxX = Math.max(...g.blocks.map((b) => b.maxX));
      const minZ = Math.min(...g.blocks.map((b) => b.minZ));
      const maxZ = Math.max(...g.blocks.map((b) => b.maxZ));
      const totalFloors = g.blocks.reduce((sum, b) => sum + b.floorCount, 0);
      const totalFlats = g.blocks.reduce((sum, b) => sum + b.totalFlats, 0);
      const totalFootprintArea = g.blocks.reduce((sum, b) => sum + b.blockWidth * b.blockLength, 0);
      const ownerKinds = Array.from(
        new Set(
          g.blocks
            .map((b) => b.ownershipType)
            .filter((k): k is OwnershipKind => Boolean(k))
        )
      );
      return {
        complexName: g.displayName,
        blocks: g.blocks.sort((a, b) => a.blockName.localeCompare(b.blockName)),
        minX,
        maxX,
        minZ,
        maxZ,
        totalBlocks: g.blocks.length,
        totalFloors,
        totalFlats,
        totalFootprintArea,
        ownershipTypes: ownerKinds,
      };
    })
    .sort((a, b) => a.complexName.localeCompare(b.complexName));
}

/**
 * Formats a flat number according to the exact server auto-numbering rule:
 * - Multi-block (default):
 *   - 1 room/floor: (block)(floor) padded to 2 digits -> e.g. A01, A02 (GF: A00)
 *   - >1 rooms/floor: (block)(floor)(no) with 2-digit room no -> e.g. A101, A102 (GF: A001)
 * - Single block (omitBlockPrefix = true or empty blockCode):
 *   - 1 room/floor: (floor) padded to 2 digits -> e.g. 01, 02 (GF: 00)
 *   - >1 rooms/floor: (floor)(no) with 2-digit room no -> e.g. 101, 102 (GF: 001)
 */
export function formatAutoFlatNumber(
  blockCode: string,
  floorNumber: number,
  unitIndex: number,
  unitsPerFloor: number,
  omitBlockPrefix = false
): string {
  const rawBlk = (blockCode || '')
    .trim()
    .toUpperCase()
    .replace(/^BLOCK\s+/i, '')
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
  const blk = omitBlockPrefix ? '' : rawBlk;
  const fl = Math.max(0, Math.floor(Number(floorNumber) || 0));
  const upf = Math.max(1, Math.floor(Number(unitsPerFloor) || 1));
  if (upf === 1) {
    return `${blk}${String(fl).padStart(2, '0')}`;
  }
  const u = Math.max(1, Math.floor(Number(unitIndex) || 1));
  return `${blk}${fl}${String(u).padStart(2, '0')}`;
}

/**
 * Computes total vertical height (in blocks) for an ApartmentBlockDef including Ground Floor
 * (whether GF is a flat level or lobby/commercial/parking/amenities) and ownership-line gaps (0 allowed).
 */
export function computeBlockDefHeight(block: {
  floorCount: number;
  gfMode: GroundFloorMode;
  flatHeight: number;
  floorGapBlocks: number;
  minY?: number;
  floor1StartY?: number;
}): number {
  const upperFloors = Math.max(0, Math.floor(Number(block.floorCount) || 0));
  const fH = Math.max(1, Math.floor(Number(block.flatHeight) || 4));
  const gap = Math.max(0, Math.floor(Number(block.floorGapBlocks) || 0));
  const hasCalibratedF1 =
    block.floor1StartY !== undefined &&
    Number.isFinite(Number(block.floor1StartY)) &&
    block.minY !== undefined &&
    Number.isFinite(Number(block.minY));
  if (hasCalibratedF1 && upperFloors > 0) {
    const f1Offset = Math.round(Number(block.floor1StartY)) - Math.round(Number(block.minY));
    return Math.max(1, f1Offset + upperFloors * fH + Math.max(0, upperFloors - 1) * gap);
  }
  const totalLevels = upperFloors + 1; // Ground Floor + upper floors 1..N
  return totalLevels * fH + Math.max(0, totalLevels - 1) * gap;
}

/**
 * Auto-generates every individual flat for an ApartmentBlockDef using its unique size,
 * GF mode (flat vs lobby/etc.), gap between ownership lines, and auto-numbering rule.
 * When isSingleBlock is true, block code prefix is omitted (e.g. 01, 102 instead of A01, A102).
 */
export function generateFlatsFromBlockDef(
  complexName: string,
  block: ApartmentBlockDef,
  plots: Plot[],
  isSingleBlock = false
): GeneratedFlatUnit[] {
  const upperFloors = Math.min(40, Math.max(0, Math.floor(Number(block.floorCount) || 0)));
  const units = Math.min(50, Math.max(0, Math.floor(Number(block.unitsPerFloor) || 0)));
  const fH = Math.max(1, Math.floor(Number(block.flatHeight) || 4));
  const fW = Math.max(1, Math.floor(Number(block.flatWidth) || 6));
  const fL = Math.max(1, Math.floor(Number(block.flatLength) || 6));
  const gap = Math.max(0, Math.floor(Number(block.floorGapBlocks) || 0));
  const complexNorm = complexName.trim().toLowerCase();
  const blkCodeClean = (block.blockCode || block.blockName || '').trim().toLowerCase();
  const blkNameClean = (block.blockName || '').trim().toLowerCase();
  const omitPrefix = isSingleBlock || !blkCodeClean;

  const matchingPlots = plots.filter((pl) => {
    if ((pl.apartmentComplexName || '').trim().toLowerCase() !== complexNorm) return false;
    if (!omitPrefix && blkCodeClean) {
      const plBlk = (pl.blockName || '').trim().toLowerCase();
      if (plBlk && plBlk !== blkCodeClean && plBlk !== blkNameClean && plBlk !== `block ${blkCodeClean}`) {
        return false;
      }
    }
    return Boolean(pl.flatNumber?.trim());
  });

  const out: GeneratedFlatUnit[] = [];
  let cursorY = Math.round(Math.min(block.minY, block.maxY) || 64);

  // Level 0 = Ground Floor
  const gfMinY = cursorY;
  const hasCalibratedF1 = block.floor1StartY !== undefined && Number.isFinite(Number(block.floor1StartY));
  const calibratedF1Y = hasCalibratedF1 ? Math.round(Number(block.floor1StartY)) : undefined;
  const gfMaxY =
    calibratedF1Y !== undefined && calibratedF1Y > gfMinY
      ? Math.min(gfMinY + fH - 1, calibratedF1Y - 1)
      : gfMinY + fH - 1;
  if (block.gfMode === 'flat' && units > 0) {
    for (let u = 1; u <= units; u++) {
      const flatNumber = formatAutoFlatNumber(block.blockCode, 0, u, units, omitPrefix);
      const ownedPlot = matchingPlots.find(
        (pl) => (pl.flatNumber || '').trim().toLowerCase() === flatNumber.toLowerCase()
      );
      out.push({
        flatNumber,
        floorNumber: 0,
        unitIndex: u,
        minY: gfMinY,
        maxY: gfMaxY,
        flatWidth: fW,
        flatLength: fL,
        flatHeight: fH,
        ownedPlot,
      });
    }
  }
  cursorY = calibratedF1Y !== undefined ? calibratedF1Y : gfMaxY + 1 + gap;

  // Upper Floors 1 .. floorCount
  for (let f = 1; f <= upperFloors; f++) {
    const bandMinY = cursorY;
    const bandMaxY = bandMinY + fH - 1;
    for (let u = 1; u <= units; u++) {
      const flatNumber = formatAutoFlatNumber(block.blockCode, f, u, units, omitPrefix);
      const ownedPlot = matchingPlots.find(
        (pl) => (pl.flatNumber || '').trim().toLowerCase() === flatNumber.toLowerCase()
      );
      out.push({
        flatNumber,
        floorNumber: f,
        unitIndex: u,
        minY: bandMinY,
        maxY: bandMaxY,
        flatWidth: fW,
        flatLength: fL,
        flatHeight: fH,
        ownedPlot,
      });
    }
    cursorY = bandMaxY + 1 + gap;
  }

  return out;
}

/**
 * Auto-generates every individual flat (room/unit) across all floors of an apartment block
 * for internal buying and plot record ownership tracking.
 * Matches existing Plot deeds by apartmentComplexName + blockName + flatNumber.
 */
export function generateApartmentBlockFlats(
  spec: {
    apartmentComplexName: string;
    blockName?: string;
    minY: number;
    floor1StartY?: number;
    floorCount: number;
    unitsPerFloor: number;
    floorGapBlocks: number;
    flatWidth: number;
    flatLength: number;
    flatHeight: number;
    isSingleBlock?: boolean;
  },
  plots: Plot[]
): GeneratedFlatUnit[] {
  const floors = Math.min(40, Math.max(0, Math.floor(Number(spec.floorCount) || 0)));
  const units = Math.min(50, Math.max(0, Math.floor(Number(spec.unitsPerFloor) || 0)));
  const fH = Math.max(1, Math.floor(Number(spec.flatHeight) || 4));
  const fW = Math.max(1, Math.floor(Number(spec.flatWidth) || 6));
  const fL = Math.max(1, Math.floor(Number(spec.flatLength) || 6));
  const gap = Math.max(0, Math.floor(Number(spec.floorGapBlocks) || 0));
  const complexNorm = spec.apartmentComplexName.trim().toLowerCase();
  const blockNorm = (spec.blockName || '').trim().toLowerCase();
  const omitPrefix = Boolean(spec.isSingleBlock) || !blockNorm;

  const matchingPlots = plots.filter((pl) => {
    if ((pl.apartmentComplexName || '').trim().toLowerCase() !== complexNorm) return false;
    if (!omitPrefix && blockNorm && (pl.blockName || '').trim().toLowerCase() !== blockNorm) return false;
    return Boolean(pl.flatNumber?.trim());
  });

  const out: GeneratedFlatUnit[] = [];
  const hasCalibratedF1 = spec.floor1StartY !== undefined && Number.isFinite(Number(spec.floor1StartY));
  let cursorY = hasCalibratedF1 ? Math.round(Number(spec.floor1StartY)) : Math.round(Number(spec.minY) || 64);
  const blockCodeForLabel = omitPrefix ? '' : spec.blockName?.trim() || 'A';
  for (let f = 1; f <= floors; f++) {
    const bandMinY = cursorY;
    const bandMaxY = bandMinY + fH - 1;
    for (let u = 1; u <= units; u++) {
      const flatNumber = formatAutoFlatNumber(blockCodeForLabel, f, u, units, omitPrefix);
      const ownedPlot = matchingPlots.find(
        (pl) => (pl.flatNumber || '').trim().toLowerCase() === flatNumber.toLowerCase()
      );
      out.push({
        flatNumber,
        floorNumber: f,
        unitIndex: u,
        minY: bandMinY,
        maxY: bandMaxY,
        flatWidth: fW,
        flatLength: fL,
        flatHeight: fH,
        ownedPlot,
      });
    }
    cursorY = bandMaxY + 1 + gap;
  }
  return out;
}

export function roundIonPrice(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.round(value * 100) / 100;
}

export function computeBoxBlockCount(
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number
): number {
  const dx = Math.abs(Math.round(Number(maxX) || 0) - Math.round(Number(minX) || 0)) + 1;
  const dy = Math.abs(Math.round(Number(maxY) || 0) - Math.round(Number(minY) || 0)) + 1;
  const dz = Math.abs(Math.round(Number(maxZ) || 0) - Math.round(Number(minZ) || 0)) + 1;
  return Math.max(1, dx * dy * dz);
}

export function computeFlatVolumeBlocks(
  flatWidth: number,
  flatLength: number,
  flatHeight: number
): number {
  const w = Math.max(1, Math.round(Number(flatWidth) || 1));
  const l = Math.max(1, Math.round(Number(flatLength) || 1));
  const h = Math.max(1, Math.round(Number(flatHeight) || 1));
  return Math.max(1, w * l * h);
}

export function resolveBidirectionalPrice(params: {
  mode: 'per_block' | 'total';
  perBlock?: number;
  total?: number;
  blockCount: number;
}): { perBlock?: number; total?: number } {
  const blocks = Math.max(1, Math.round(Number(params.blockCount) || 1));
  if (params.mode === 'per_block') {
    if (params.perBlock === undefined || !Number.isFinite(params.perBlock) || params.perBlock < 0) {
      return { perBlock: undefined, total: undefined };
    }
    const perBlock = roundIonPrice(params.perBlock);
    return { perBlock, total: roundIonPrice(perBlock * blocks) };
  }
  if (params.total === undefined || !Number.isFinite(params.total) || params.total < 0) {
    return { perBlock: undefined, total: undefined };
  }
  const total = roundIonPrice(params.total);
  return { perBlock: roundIonPrice(total / blocks), total };
}
