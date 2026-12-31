import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, Grid3X3, KeyRound, Layers, MapPin, Plus, Trash2 } from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  boxMatchesPinInfo,
  deriveBoxPinInfo,
  parseChunkPinCode,
} from '../lib/chunkPinCode';
import { generateDocId, ionToEmr } from '../lib/currency';
import {
  collectApartmentComplexNames,
  computeApartmentFloorBands,
  computeBlockDefHeight,
  computeBoxBlockCount,
  computeFlatVolumeBlocks,
  computePlotFootprint,
  formatHousingPlotCode,
  generateApartmentBlockFlats,
  generateFlatsFromBlockDef,
  getOwnershipDisplayLabel,
  OWNERSHIP_KIND_BADGE_CLASSES,
  OWNERSHIP_KIND_LABELS,
  resolveBidirectionalPrice,
  resolvePlotOwnershipKind,
  roundIonPrice,
} from '../lib/housingHelpers';
import {
  executeFlexibleDebit,
  FlexibleChargeSelection,
  PRIORITY_PRESETS,
  PriorityTierChoice,
  validateFlexiblePaymentPlan,
  verifyFlexiblePlanInline,
} from '../lib/flexiblePayment';
import { createTransactionBill } from '../lib/billReceipts';
import { DualCurrencyDisplay, ProvenanceStamp } from './ProvenanceFooter';
import {
  ApartmentBlockDef,
  MapFeature,
  MapFeatureKind,
  OwnershipKind,
  Plot,
  PlotAddressCategory,
  PlotBlock,
  PlotType,
  PriceCalcMode,
} from '../types/civic';
import { CascadingLocationFields, QuickAddSubParcelHint } from './CascadingLocationFields';
import { CitizenCodeInput } from './CitizenCodeInput';
import { FindBar } from './FindBar';
import { FlexiblePaymentSelector, PriorityTierPicker } from './FlexiblePaymentSelector';

export const PLOT_TYPE_LABELS: Record<PlotType, string> = {
  general: 'General Land Plot',
  house: 'House Plot',
  apt_building: 'Apt / Building Plot',
  shop: 'Shop Owner Plot',
  bank: 'Bank Branch / Finance Plot',
  agent: 'Agent Counter / Broker Plot',
  office: 'Office / Complex Builder Plot',
  commercial: 'Commercial Sub-Parcel (Section Bit)',
  port: 'Port / Dock Plot',
};

export const PLOT_ADDRESS_CATEGORY_LABELS: Record<PlotAddressCategory, string> = {
  house: 'House Address',
  shop: 'Shop / Store Address',
  bank: 'Bank / Financial Branch',
  apartment: 'Apartment / Building Unit',
  office: 'Government / Office',
  commercial: 'Commercial / Section Sub-Lot',
  land: 'General Land Parcel',
};

export interface PlotPrefillClaim {
  key: number;
  name: string;
  areaCode: string;
  minX: number;
  maxX: number;
  yLevel: number;
  maxYLevel?: number;
  minZ: number;
  maxZ: number;
  defaultRateIon?: number;
  totalPriceIon?: number;
  priceMode?: PriceCalcMode;
  plotType?: PlotType;
  addressCategory?: PlotAddressCategory;
  districtName?: string;
  sectionName?: string;
  roadName?: string;
  streetAddress?: string;
  addressLine?: string;
  buildingName?: string;
  stackLabel?: string;
  housingPrefix?: string;
  plotCode?: string;
  isPrivateHouse?: boolean;
  apartmentComplexName?: string;
  blockName?: string;
  floorCount?: number;
  unitsPerFloor?: number;
  floorGapBlocks?: number;
  flatWidth?: number;
  flatLength?: number;
  flatHeight?: number;
  floor1StartY?: number;
  flatNumber?: string;
  claimSource?: 'map' | 'coords';
  linkedMapFeatureId?: string;
  linkedMapFeatureDocId?: string;
  linkedMapFeatureName?: string;
  ownershipType?: OwnershipKind;
  ownerBusinessDocId?: string;
  ownerBusinessName?: string;
  ownerGroupLabel?: string;
}

interface PlotMapperViewProps {
  scopedCitizenDocId?: string;
  readOnly?: boolean;
  embedded?: boolean;
  selectedPlotId?: string | null;
  onSelectPlotId?: (plotId: string | null) => void;
  prefillClaim?: PlotPrefillClaim | null;
}

export function PlotMapperView({
  scopedCitizenDocId,
  readOnly = false,
  embedded = false,
  selectedPlotId: externalSelectedPlotId,
  onSelectPlotId,
  prefillClaim,
}: PlotMapperViewProps) {
  const {
    registry,
    territories,
    citizens,
    plots,
    mapFeatures,
    bankAccounts,
    bankCards,
    merchants,
    quickPayCodes,
    paymentRequests,
    bankRequests,
    operatorSession,
    checkAgentCzAccess,
    sendAgentAppCode,
    unlockPermanentAgentAccess,
    upsertDoc,
    removeDoc,
    notify,
  } = useCivic();

  const emrPerIon = registry?.emrPerIon ?? 1;
  const areas = territories.filter((t) => t.kind === 'city' || t.kind === 'special');
  const effectiveReadOnly = readOnly || !operatorSession;
  const canDeletePlot =
    !effectiveReadOnly &&
    !scopedCitizenDocId &&
    Boolean(operatorSession?.canDeleteOrTransfer) &&
    operatorSession?.type !== 'agent';

  const visiblePlots = scopedCitizenDocId
    ? plots.filter((p) => p.citizenDocId === scopedCitizenDocId)
    : plots;

  const [plotFind, setPlotFind] = useState('');
  const [blockFind, setBlockFind] = useState('');

  const filteredPlots = useMemo(() => {
    const q = plotFind.trim().toLowerCase();
    if (!q) return visiblePlots;
    const parsedPin = parseChunkPinCode(q);
    return visiblePlots.filter((p) => {
      if (parsedPin && boxMatchesPinInfo(p.minX, p.maxX, p.minZ, p.maxZ, parsedPin)) {
        return true;
      }
      const owner = citizens.find((c) => c.docId === p.citizenDocId);
      const autoPin = deriveBoxPinInfo(p.minX, p.maxX, p.minZ, p.maxZ);
      return [
        p.docId,
        p.name,
        p.plotType ? PLOT_TYPE_LABELS[p.plotType] || p.plotType : '',
        p.addressCategory || '',
        p.districtName || '',
        p.sectionName || '',
        p.roadName || '',
        p.streetAddress || '',
        p.stackLabel || '',
        p.buildingName || '',
        p.addressLine || '',
        p.plotCode || '',
        p.housingPrefix || '',
        p.apartmentComplexName || '',
        p.blockName || '',
        p.pinCode || autoPin.primaryPin,
        autoPin.primaryPin,
        autoPin.formattedPrimaryPin,
        p.areaCode,
        p.citizenDocId,
        owner?.username || '',
        p.ownerBusinessName || '',
        p.ownerBusinessDocId || '',
        p.ownerGroupLabel || '',
        p.ownershipType || '',
        `${p.minX} ${p.maxX} ${p.minY} ${p.maxY} ${p.minZ} ${p.maxZ}`,
        p.madeByMark,
        p.approvedByMark,
        p.approvalStatus,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [visiblePlots, plotFind, citizens]);

  const [internalSelectedPlotId, setInternalSelectedPlotId] = useState<string | null>(
    visiblePlots[0]?.id ?? null
  );
  const selectedPlotId =
    externalSelectedPlotId !== undefined ? externalSelectedPlotId : internalSelectedPlotId;
  const setSelectedPlotId = (id: string | null) => {
    setInternalSelectedPlotId(id);
    onSelectPlotId?.(id);
  };
  const [selectedY, setSelectedY] = useState<number>(64);
  const [selectedBlockIdx, setSelectedBlockIdx] = useState<number | null>(null);
  const [editRate, setEditRate] = useState<string>('');
  const [editAgentCode, setEditAgentCode] = useState<string>('');
  const [editAppCode, setEditAppCode] = useState<string>('');
  const [editPermBusy, setEditPermBusy] = useState(false);

  // New Plot Form
  const formRef = useRef<HTMLFormElement | null>(null);
  const [showNew, setShowNew] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPlotType, setNewPlotType] = useState<PlotType>('general');
  const [includeFullAddress, setIncludeFullAddress] = useState(false);
  const [newAddressCategory, setNewAddressCategory] = useState<PlotAddressCategory>('house');
  const [newDistrictName, setNewDistrictName] = useState('');
  const [newSectionName, setNewSectionName] = useState('');
  const [newRoadName, setNewRoadName] = useState('');
  const [newBuildingName, setNewBuildingName] = useState('');
  const [newStackLabel, setNewStackLabel] = useState('');
  const [newAddressLine, setNewAddressLine] = useState('');
  // Housing / Pre-Cut Plot & Apartment Complex / Block Ownership Spec state
  const [newHousingPrefix, setNewHousingPrefix] = useState('P');
  const [newPlotCode, setNewPlotCode] = useState('');
  const [newIsPrivateHouse, setNewIsPrivateHouse] = useState(true);
  const [newAptComplexName, setNewAptComplexName] = useState('');
  const [newCustomComplex, setNewCustomComplex] = useState(false);
  const [newBlockName, setNewBlockName] = useState('');
  const [newFloorCount, setNewFloorCount] = useState('3');
  const [newUnitsPerFloor, setNewUnitsPerFloor] = useState('4');
  const [newFloorGapBlocks, setNewFloorGapBlocks] = useState('0');
  const [newFlatWidth, setNewFlatWidth] = useState('6');
  const [newFlatLength, setNewFlatLength] = useState('6');
  const [newFlatHeight, setNewFlatHeight] = useState('4');
  const [newFloor1StartY, setNewFloor1StartY] = useState('');
  const [newFlatNumber, setNewFlatNumber] = useState('');
  // Claim source enforcement: must claim from existing map entry OR coords + explicit rate (auto-linked to map)
  const [claimSource, setClaimSource] = useState<'map' | 'coords'>('map');
  const [selectedMapFeatureId, setSelectedMapFeatureId] = useState('');
  const [selectedAptBlockId, setSelectedAptBlockId] = useState('');
  const [mapFeatureSearch, setMapFeatureSearch] = useState('');
  // Ownership classification (Private Person, Private Business, Government, People of the Apartment)
  const [newOwnershipType, setNewOwnershipType] = useState<OwnershipKind>('private_person');
  const [newOwnerBusinessDocId, setNewOwnerBusinessDocId] = useState('');
  const [newOwnerGroupLabel, setNewOwnerGroupLabel] = useState('');
  const [sellerOverrideBankId, setSellerOverrideBankId] = useState('');
  const [newCitizenDocId, setNewCitizenDocId] = useState(scopedCitizenDocId || '');
  const [newAgentAuthorized, setNewAgentAuthorized] = useState(true);
  const [newAreaCode, setNewAreaCode] = useState(areas[0]?.fullCode || 'MC-02');
  const [selectedSectionRef, setSelectedSectionRef] = useState<MapFeature | undefined>(undefined);
  const [minX, setMinX] = useState(20);
  const [maxX, setMaxX] = useState(22);
  const [minYLevel, setMinYLevel] = useState(64);
  const [maxYLevel, setMaxYLevel] = useState(64);
  const [minZ, setMinZ] = useState(20);
  const [maxZ, setMaxZ] = useState(22);
  const [defaultRateIon, setDefaultRateIon] = useState(25);
  const [rateInput, setRateInput] = useState('25');
  const [priceMode, setPriceMode] = useState<PriceCalcMode>('per_block');
  const [totalPriceInput, setTotalPriceInput] = useState(String(25 * 27));
  const [plotSelection, setPlotSelection] = useState<FlexibleChargeSelection>({
    mode: operatorSession?.type === 'agent' ? 'cash' : 'own_bank',
  });
  const [plotPriorityTier, setPlotPriorityTier] = useState<PriorityTierChoice>('Standard');
  const [plotCustomPriorityIon, setPlotCustomPriorityIon] = useState('100');
  const [submitting, setSubmitting] = useState(false);

  const apartmentComplexList = useMemo(
    () => collectApartmentComplexNames(mapFeatures, plots),
    [mapFeatures, plots]
  );

  const claimableMapFeatures = useMemo(() => {
    const excluded: Set<MapFeatureKind> = new Set([
      'road',
      'highway',
      'border',
      'city_boundary',
      'checkpoint',
      'district',
      'address',
      'non_render',
      'under_render',
    ]);
    const q = mapFeatureSearch.trim().toLowerCase();
    return mapFeatures
      .filter((mf) => !excluded.has(mf.kind))
      .filter((mf) => {
        if (!q) return true;
        return [
          mf.docId,
          mf.name,
          mf.kind,
          mf.plotCode || '',
          mf.areaCode || '',
          mf.apartmentComplexName || '',
          mf.sectionName || '',
          mf.districtName || '',
          mf.roadName || '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [mapFeatures, mapFeatureSearch]);

  const selectedMapFeature = useMemo(
    () => mapFeatures.find((mf) => mf.id === selectedMapFeatureId) || null,
    [mapFeatures, selectedMapFeatureId]
  );

  const applyMapFeatureToClaim = (
    mf: MapFeature,
    options?: {
      aptBlock?: ApartmentBlockDef;
      flat?: { flatNumber: string; floorNumber: number; minY: number; maxY: number; flatWidth: number; flatLength: number; flatHeight: number };
    }
  ) => {
    setClaimSource('map');
    setSelectedMapFeatureId(mf.id);
    const blk = options?.aptBlock;
    const flat = options?.flat;
    const inferredPlotType: PlotType =
      mf.kind === 'ready_house_plot' || mf.isPrivateHouse
        ? 'house'
        : mf.kind === 'ready_apt_building_plot' || mf.kind === 'apartment' || mf.apartmentComplexName
        ? 'apt_building'
        : mf.kind === 'ready_office_plot' || mf.kind === 'office_building'
        ? 'office'
        : mf.kind === 'bank'
        ? 'bank'
        : mf.kind === 'store'
        ? 'shop'
        : mf.kind === 'agent_shop'
        ? 'agent'
        : mf.kind === 'ready_commercial_plot'
        ? 'commercial'
        : mf.kind === 'claimable_port'
        ? 'port'
        : 'general';
    setNewPlotType(inferredPlotType);
    const complexName = mf.apartmentComplexName || (mf.kind === 'apartment' ? mf.name : '');
    if (flat) {
      const blkPrefix = !mf.isSingleBlock && blk?.blockCode ? ` Block ${blk.blockCode}` : '';
      setNewName(`${complexName || mf.name}${blkPrefix} Flat ${flat.flatNumber}`.trim());
    } else if (blk) {
      const blkPrefix = !mf.isSingleBlock && blk.blockCode ? ` Block ${blk.blockCode}` : '';
      setNewName(`${complexName || mf.name}${blkPrefix}`.trim());
    } else {
      setNewName(mf.plotCode ? `${mf.plotCode} — ${mf.name}` : mf.name);
    }
    if (mf.areaCode) setNewAreaCode(mf.areaCode);
    const hasAddr = Boolean(
      mf.districtName || mf.sectionName || mf.roadName || mf.streetAddress || mf.buildingOrComplex || mf.floorOrUnit
    );
    setIncludeFullAddress(hasAddr);
    setNewAddressCategory(
      inferredPlotType === 'shop' || inferredPlotType === 'agent'
        ? 'shop'
        : inferredPlotType === 'bank'
        ? 'bank'
        : inferredPlotType === 'office'
        ? 'office'
        : inferredPlotType === 'commercial'
        ? 'commercial'
        : inferredPlotType === 'apt_building'
        ? 'apartment'
        : inferredPlotType === 'house'
        ? 'house'
        : 'land'
    );
    setNewDistrictName(mf.districtName || '');
    setNewSectionName(mf.sectionName || '');
    setNewRoadName(mf.roadName || '');
    setNewAddressLine(mf.streetAddress || '');
    setNewBuildingName(complexName || mf.buildingOrComplex || '');
    setNewStackLabel(
      flat
        ? `${flat.floorNumber === 0 ? 'GF' : `Floor ${flat.floorNumber}`} · Flat ${flat.flatNumber}`
        : mf.floorOrUnit || ''
    );
    setNewHousingPrefix(mf.housingPrefix || 'P');
    setNewPlotCode(mf.plotCode || '');
    setNewIsPrivateHouse(mf.isPrivateHouse !== undefined ? mf.isPrivateHouse : inferredPlotType === 'house');
    setNewAptComplexName(complexName);
    setNewCustomComplex(false);
    setNewBlockName(blk ? (!mf.isSingleBlock ? blk.blockCode : '') : mf.blockName || '');
    setNewFlatNumber(flat ? flat.flatNumber : '');
    if (blk) {
      setSelectedAptBlockId(blk.id);
      setNewFloorCount(String(blk.floorCount));
      setNewUnitsPerFloor(String(blk.unitsPerFloor));
      setNewFloorGapBlocks(String(blk.floorGapBlocks));
      setNewFlatWidth(String(flat ? flat.flatWidth : blk.flatWidth));
      setNewFlatLength(String(flat ? flat.flatLength : blk.flatLength));
      setNewFlatHeight(String(flat ? flat.flatHeight : blk.flatHeight));
      setNewFloor1StartY(blk.floor1StartY !== undefined ? String(blk.floor1StartY) : '');
    } else {
      setSelectedAptBlockId('');
      if (mf.floorCount !== undefined) setNewFloorCount(String(mf.floorCount));
      if (mf.unitsPerFloor !== undefined) setNewUnitsPerFloor(String(mf.unitsPerFloor));
      if (mf.floorGapBlocks !== undefined) setNewFloorGapBlocks(String(mf.floorGapBlocks));
      if (mf.flatWidth !== undefined) setNewFlatWidth(String(mf.flatWidth));
      if (mf.flatLength !== undefined) setNewFlatLength(String(mf.flatLength));
      if (mf.flatHeight !== undefined) setNewFlatHeight(String(mf.flatHeight));
      setNewFloor1StartY(mf.floor1StartY !== undefined ? String(mf.floor1StartY) : '');
    }
    setNewOwnershipType(
      mf.ownershipType ||
        (inferredPlotType === 'shop' ? 'private_business' : 'private_person')
    );
    setNewOwnerBusinessDocId(mf.ownerBusinessDocId || mf.merchantDocId || '');
    setNewOwnerGroupLabel(mf.ownerGroupLabel || '');

    const x1 = blk ? blk.minX : Math.min(mf.minX, mf.maxX);
    const x2 = flat && blk ? Math.min(blk.maxX, blk.minX + flat.flatWidth - 1) : blk ? blk.maxX : Math.max(mf.minX, mf.maxX);
    const y1 = flat ? flat.minY : blk ? blk.minY : Math.min(mf.minY, mf.maxY);
    const y2 = flat ? flat.maxY : blk ? blk.maxY : Math.max(mf.minY, mf.maxY);
    const z1 = blk ? blk.minZ : Math.min(mf.minZ, mf.maxZ);
    const z2 = flat && blk ? Math.min(blk.maxZ, blk.minZ + flat.flatLength - 1) : blk ? blk.maxZ : Math.max(mf.minZ, mf.maxZ);
    setMinX(x1);
    setMaxX(x2);
    setMinYLevel(y1);
    setMaxYLevel(y2);
    setMinZ(z1);
    setMaxZ(z2);

    const boxBlocks = computeBoxBlockCount(x1, x2, y1, y2, z1, z2);
    if (blk && (blk.flatPricePerBlockIon !== undefined || blk.flatTotalPriceIon !== undefined)) {
      const rp = resolveBidirectionalPrice({
        mode: blk.priceMode || (blk.flatPricePerBlockIon !== undefined ? 'per_block' : 'total'),
        perBlock: blk.flatPricePerBlockIon,
        total: blk.flatTotalPriceIon,
        blockCount: flat ? computeFlatVolumeBlocks(flat.flatWidth, flat.flatLength, flat.flatHeight) : boxBlocks,
      });
      const pm = blk.priceMode || (blk.flatPricePerBlockIon !== undefined ? 'per_block' : 'total');
      setPriceMode(pm);
      if (pm === 'total' && rp.total !== undefined) {
        setTotalPriceInput(String(rp.total));
        const r = roundIonPrice(rp.total / boxBlocks);
        setDefaultRateIon(r);
        setRateInput(String(r));
      } else if (rp.perBlock !== undefined) {
        setDefaultRateIon(rp.perBlock);
        setRateInput(String(rp.perBlock));
        setTotalPriceInput(String(roundIonPrice(rp.perBlock * boxBlocks)));
      }
    } else if (mf.claimPriceIon !== undefined || mf.pricePerBlockIon !== undefined) {
      const mfBlocks = computeBoxBlockCount(mf.minX, mf.maxX, mf.minY, mf.maxY, mf.minZ, mf.maxZ);
      const pm = mf.priceMode || (mf.pricePerBlockIon !== undefined ? 'per_block' : 'total');
      const rp = resolveBidirectionalPrice({
        mode: pm,
        perBlock: mf.pricePerBlockIon,
        total: mf.claimPriceIon,
        blockCount: mfBlocks,
      });
      if (pm === 'total' && rp.total !== undefined) {
        setPriceMode('total');
        setTotalPriceInput(String(rp.total));
        const r = roundIonPrice(rp.total / boxBlocks);
        setDefaultRateIon(r);
        setRateInput(String(r));
      } else if (rp.perBlock !== undefined) {
        setPriceMode('per_block');
        setDefaultRateIon(rp.perBlock);
        setRateInput(String(rp.perBlock));
        setTotalPriceInput(String(roundIonPrice(rp.perBlock * boxBlocks)));
      }
    }
  };

  // Add single custom block to selected plot
  const [singleX, setSingleX] = useState(0);
  const [singleY, setSingleY] = useState(64);
  const [singleZ, setSingleZ] = useState(0);
  const [singleRate, setSingleRate] = useState(30);

  useEffect(() => {
    if (!prefillClaim || effectiveReadOnly) return;
    setNewName(prefillClaim.name);
    const pt = prefillClaim.plotType || 'general';
    setNewPlotType(pt);
    const hasAddr = Boolean(
      prefillClaim.districtName ||
        prefillClaim.sectionName ||
        prefillClaim.roadName ||
        prefillClaim.streetAddress ||
        prefillClaim.addressLine ||
        prefillClaim.buildingName ||
        prefillClaim.stackLabel
    );
    setIncludeFullAddress(hasAddr);
    setNewAddressCategory(
      prefillClaim.addressCategory ||
        (pt === 'shop'
          ? 'shop'
          : pt === 'bank'
          ? 'bank'
          : pt === 'office'
          ? 'office'
          : pt === 'commercial'
          ? 'commercial'
          : pt === 'agent'
          ? 'shop'
          : pt === 'apt_building'
          ? 'apartment'
          : pt === 'house'
          ? 'house'
          : 'land')
    );
    setNewDistrictName(prefillClaim.districtName || '');
    setNewSectionName(prefillClaim.sectionName || '');
    setNewRoadName(prefillClaim.roadName || '');
    setNewBuildingName(prefillClaim.buildingName || '');
    setNewAddressLine(prefillClaim.streetAddress || prefillClaim.addressLine || '');
    setNewStackLabel(prefillClaim.stackLabel || '');
    setNewHousingPrefix(prefillClaim.housingPrefix || 'P');
    setNewPlotCode(prefillClaim.plotCode || '');
    setNewIsPrivateHouse(
      prefillClaim.isPrivateHouse !== undefined
        ? prefillClaim.isPrivateHouse
        : pt === 'house'
    );
    setNewAptComplexName(prefillClaim.apartmentComplexName || '');
    setNewCustomComplex(false);
    setNewBlockName(prefillClaim.blockName || '');
    if (prefillClaim.floorCount !== undefined) setNewFloorCount(String(prefillClaim.floorCount));
    if (prefillClaim.unitsPerFloor !== undefined) setNewUnitsPerFloor(String(prefillClaim.unitsPerFloor));
    if (prefillClaim.floorGapBlocks !== undefined) setNewFloorGapBlocks(String(prefillClaim.floorGapBlocks));
    if (prefillClaim.flatWidth !== undefined) setNewFlatWidth(String(prefillClaim.flatWidth));
    if (prefillClaim.flatLength !== undefined) setNewFlatLength(String(prefillClaim.flatLength));
    if (prefillClaim.flatHeight !== undefined) setNewFlatHeight(String(prefillClaim.flatHeight));
    setNewFloor1StartY(prefillClaim.floor1StartY !== undefined ? String(prefillClaim.floor1StartY) : '');
    setNewFlatNumber(prefillClaim.flatNumber || '');
    setClaimSource(prefillClaim.claimSource || (prefillClaim.linkedMapFeatureId ? 'map' : 'coords'));
    setSelectedMapFeatureId(prefillClaim.linkedMapFeatureId || '');
    setSelectedAptBlockId('');
    setNewOwnershipType(
      prefillClaim.ownershipType ||
        (pt === 'shop'
          ? 'private_business'
          : pt === 'apt_building'
          ? 'private_person'
          : 'private_person')
    );
    setNewOwnerBusinessDocId(prefillClaim.ownerBusinessDocId || '');
    setNewOwnerGroupLabel(prefillClaim.ownerGroupLabel || '');
    if (prefillClaim.areaCode) setNewAreaCode(prefillClaim.areaCode);
    setMinX(prefillClaim.minX);
    setMaxX(prefillClaim.maxX);
    setMinYLevel(prefillClaim.yLevel);
    setMaxYLevel(prefillClaim.maxYLevel ?? prefillClaim.yLevel);
    setMinZ(prefillClaim.minZ);
    setMaxZ(prefillClaim.maxZ);
    const seedBlocks = computeBoxBlockCount(
      prefillClaim.minX,
      prefillClaim.maxX,
      prefillClaim.yLevel,
      prefillClaim.maxYLevel ?? prefillClaim.yLevel,
      prefillClaim.minZ,
      prefillClaim.maxZ
    );
    if (prefillClaim.priceMode === 'total' && prefillClaim.totalPriceIon !== undefined) {
      const clampedTotal = Math.max(0, roundIonPrice(prefillClaim.totalPriceIon));
      const r = roundIonPrice(clampedTotal / seedBlocks);
      setPriceMode('total');
      setTotalPriceInput(String(clampedTotal));
      setDefaultRateIon(r);
      setRateInput(String(r));
    } else if (prefillClaim.defaultRateIon !== undefined) {
      const clampedRate = Math.max(0, roundIonPrice(prefillClaim.defaultRateIon));
      setPriceMode('per_block');
      setDefaultRateIon(clampedRate);
      setRateInput(String(clampedRate));
      setTotalPriceInput(String(roundIonPrice(clampedRate * seedBlocks)));
    } else if (prefillClaim.totalPriceIon !== undefined) {
      const clampedTotal = Math.max(0, roundIonPrice(prefillClaim.totalPriceIon));
      const r = roundIonPrice(clampedTotal / seedBlocks);
      setPriceMode('total');
      setTotalPriceInput(String(clampedTotal));
      setDefaultRateIon(r);
      setRateInput(String(r));
    } else {
      setPriceMode('per_block');
      setRateInput(String(Math.max(0, defaultRateIon)));
      setTotalPriceInput(String(roundIonPrice(Math.max(0, defaultRateIon) * seedBlocks)));
    }
    setShowNew(true);
  }, [prefillClaim, effectiveReadOnly]);

  const selectedPlot: Plot | undefined =
    filteredPlots.find((p) => p.id === selectedPlotId) || filteredPlots[0];
  const selectedPlotOwner = selectedPlot
    ? citizens.find((c) => c.docId === selectedPlot.citizenDocId) || null
    : null;
  const selectedPlotAgentAccess = useMemo(
    () => checkAgentCzAccess(selectedPlotOwner, editAgentCode),
    [checkAgentCzAccess, selectedPlotOwner, editAgentCode]
  );

  // Stacked vertical ownership peers sharing X-Z footprint with selectedPlot
  const stackedPeers = useMemo(() => {
    if (!selectedPlot) return [] as Plot[];
    return plots
      .filter(
        (p) =>
          p.minX <= selectedPlot.maxX &&
          p.maxX >= selectedPlot.minX &&
          p.minZ <= selectedPlot.maxZ &&
          p.maxZ >= selectedPlot.minZ
      )
      .sort((a, b) => b.maxY - a.maxY || b.minY - a.minY);
  }, [plots, selectedPlot]);

  // Check how candidate new plot coordinates relate to existing stacked/overlapping plots
  const claimOverlapInfo = useMemo(() => {
    const x1 = Math.min(minX, maxX);
    const x2 = Math.max(minX, maxX);
    const y1 = Math.min(minYLevel, maxYLevel);
    const y2 = Math.max(minYLevel, maxYLevel);
    const z1 = Math.min(minZ, maxZ);
    const z2 = Math.max(minZ, maxZ);
    const xzMatches = plots.filter(
      (p) => p.minX <= x2 && p.maxX >= x1 && p.minZ <= z2 && p.maxZ >= z1
    );
    const yCollisions = xzMatches.filter((p) => p.minY <= y2 && p.maxY >= y1);
    const verticalStacks = xzMatches.filter((p) => p.maxY < y1 || p.minY > y2);
    return { yCollisions, verticalStacks };
  }, [plots, minX, maxX, minYLevel, maxYLevel, minZ, maxZ]);

  const filteredSelectedBlocks = useMemo(() => {
    if (!selectedPlot) return [];
    const indexed = selectedPlot.blocks.map((block, originalIndex) => ({
      block,
      originalIndex,
    }));
    const q = blockFind.trim().toLowerCase();
    if (!q) return indexed;
    return indexed.filter(({ block }) =>
      `x:${block.x} y:${block.y} z:${block.z} ${block.x},${block.y},${block.z} ${block.rateIon} ion`
        .toLowerCase()
        .includes(q)
    );
  }, [selectedPlot, blockFind]);

  // Build interactive grid bounds from all plots at selectedY + vertical stack density per (x, z)
  const gridMeta = useMemo(() => {
    const allBlocks: { plot: Plot; block: PlotBlock; idx: number }[] = [];
    const xzOwners = new Map<string, Set<string>>();
    const ySet = new Set<number>();

    for (const p of plots) {
      p.blocks.forEach((b, idx) => {
        ySet.add(b.y);
        const xzKey = `${b.x},${b.z}`;
        let set = xzOwners.get(xzKey);
        if (!set) {
          set = new Set<string>();
          xzOwners.set(xzKey, set);
        }
        set.add(p.id);
        if (b.y === selectedY) {
          allBlocks.push({ plot: p, block: b, idx });
        }
      });
    }

    const stackCountByXZ = new Map<string, number>();
    xzOwners.forEach((set, key) => {
      stackCountByXZ.set(key, set.size);
    });
    const availableYLevels = Array.from(ySet).sort((a, b) => b - a);

    if (allBlocks.length === 0) {
      return {
        xMin: selectedPlot ? selectedPlot.minX - 2 : 8,
        xMax: selectedPlot ? selectedPlot.maxX + 2 : 22,
        zMin: selectedPlot ? selectedPlot.minZ - 2 : 18,
        zMax: selectedPlot ? selectedPlot.maxZ + 2 : 26,
        lookup: new Map<string, { plot: Plot; block: PlotBlock; idx: number }>(),
        stackCountByXZ,
        availableYLevels,
      };
    }
    let xMin = Infinity;
    let xMax = -Infinity;
    let zMin = Infinity;
    let zMax = -Infinity;
    const lookup = new Map<string, { plot: Plot; block: PlotBlock; idx: number }>();
    for (const entry of allBlocks) {
      xMin = Math.min(xMin, entry.block.x);
      xMax = Math.max(xMax, entry.block.x);
      zMin = Math.min(zMin, entry.block.z);
      zMax = Math.max(zMax, entry.block.z);
      lookup.set(`${entry.block.x},${entry.block.z}`, entry);
    }
    // Clamp grid to max 24x24 window around selected plot or bounds
    const padXMin = xMin - 2;
    const padXMax = Math.min(padXMin + 22, xMax + 2);
    const padZMin = zMin - 2;
    const padZMax = Math.min(padZMin + 16, zMax + 2);
    return {
      xMin: padXMin,
      xMax: padXMax,
      zMin: padZMin,
      zMax: padZMax,
      lookup,
      stackCountByXZ,
      availableYLevels,
    };
  }, [plots, selectedY, selectedPlot]);

  const targetPlotCz = citizens.find((c) => c.docId === (scopedCitizenDocId || newCitizenDocId)) || null;
  const candidatePlotPin = useMemo(
    () => deriveBoxPinInfo(minX, maxX, minZ, maxZ),
    [minX, maxX, minZ, maxZ]
  );
  const estBlockCount =
    (Math.abs(maxX - minX) + 1) *
    (Math.abs(maxYLevel - minYLevel) + 1) *
    (Math.abs(maxZ - minZ) + 1);
  const effectiveRateIon =
    priceMode === 'total'
      ? roundIonPrice(Math.max(0, Number(totalPriceInput) || 0) / Math.max(1, estBlockCount))
      : roundIonPrice(Math.max(0, Number(defaultRateIon) || 0));
  const estPlotTotalIon =
    priceMode === 'total'
      ? roundIonPrice(Math.max(0, Number(totalPriceInput) || 0))
      : roundIonPrice(estBlockCount * effectiveRateIon);
  const effectivePlotPriorityIon =
    plotPriorityTier === 'Custom'
      ? Math.max(10, Math.round(Number(plotCustomPriorityIon) || 0))
      : PRIORITY_PRESETS.find((p) => p.tier === plotPriorityTier)?.feeIon ?? 0;

  const sellerPayoutInfo = useMemo(() => {
    const isGovOwned =
      claimSource === 'map' &&
      selectedMapFeature &&
      selectedMapFeature.ownershipType === 'government';
    if (isGovOwned) {
      return { bank: null, label: 'Federal Government (0% escrow)', reason: 'government' as const };
    }
    const findDefaultBankForCitizen = (czDocId?: string) => {
      if (!czDocId) return null;
      const owned = bankAccounts.filter(
        (b) =>
          b.citizenDocId === czDocId &&
          b.status !== 'Cancelled' &&
          b.status !== 'Revoked' &&
          b.status !== 'Suspended'
      );
      return (
        owned.find((b) => b.isDefaultUsernameReceive) ||
        owned.find((b) => b.accountType === 'Business') ||
        owned.find((b) => b.accountType === 'Current') ||
        owned[0] ||
        null
      );
    };

    if (sellerOverrideBankId) {
      const overrideBank = bankAccounts.find(
        (b) =>
          b.id === sellerOverrideBankId &&
          b.status !== 'Cancelled' &&
          b.status !== 'Revoked' &&
          b.status !== 'Suspended'
      );
      if (overrideBank) {
        const ownerCz = citizens.find((c) => c.docId === overrideBank.citizenDocId);
        return {
          bank: overrideBank,
          label: `${overrideBank.accountLabel || overrideBank.docId}${ownerCz ? ` (${ownerCz.username})` : ''}`,
          reason: 'override' as const,
        };
      }
    }

    if (claimSource === 'map' && selectedMapFeature) {
      const bizDocId = selectedMapFeature.ownerBusinessDocId || selectedMapFeature.merchantDocId;
      if (bizDocId) {
        const merch = merchants.find((m) => m.docId === bizDocId);
        if (merch) {
          const mBank =
            (merch.bankAccountId
              ? bankAccounts.find(
                  (b) =>
                    b.id === merch.bankAccountId &&
                    b.status !== 'Cancelled' &&
                    b.status !== 'Revoked' &&
                    b.status !== 'Suspended'
                )
              : null) ||
            (merch.bankDocId
              ? bankAccounts.find(
                  (b) =>
                    b.docId === merch.bankDocId &&
                    b.status !== 'Cancelled' &&
                    b.status !== 'Revoked' &&
                    b.status !== 'Suspended'
                )
              : null) ||
            findDefaultBankForCitizen(merch.citizenDocId);
          if (mBank) {
            return {
              bank: mBank,
              label: `${merch.businessName || merch.docId} → ${mBank.docId}`,
              reason: 'business' as const,
            };
          }
        }
      }
      if (
        selectedMapFeature.ownerCitizenDocId &&
        selectedMapFeature.ownerCitizenDocId !== (scopedCitizenDocId || newCitizenDocId)
      ) {
        const cBank = findDefaultBankForCitizen(selectedMapFeature.ownerCitizenDocId);
        if (cBank) {
          const ownerCz = citizens.find((c) => c.docId === selectedMapFeature.ownerCitizenDocId);
          return {
            bank: cBank,
            label: `${ownerCz?.username || selectedMapFeature.ownerCitizenDocId} → ${cBank.docId}`,
            reason: 'owner' as const,
          };
        }
      }
    }

    return { bank: null, label: 'Federal Government (default)', reason: 'none' as const };
  }, [
    claimSource,
    selectedMapFeature,
    sellerOverrideBankId,
    bankAccounts,
    merchants,
    citizens,
    scopedCitizenDocId,
    newCitizenDocId,
  ]);

  const startClaimStackedAbove = (basePlot: Plot) => {
    const highestTopY = stackedPeers.length > 0
      ? Math.max(...stackedPeers.map((p) => p.maxY))
      : basePlot.maxY;
    const baseHeight = Math.max(0, basePlot.maxY - basePlot.minY);
    const nextMinY = highestTopY + 1;
    const nextMaxY = nextMinY + Math.min(baseHeight, 4);
    const floorNumber = stackedPeers.length + 1;
    setNewAreaCode(basePlot.areaCode);
    setNewPlotType(basePlot.plotType || 'apt_building');
    setIncludeFullAddress(true);
    setNewAddressCategory(basePlot.addressCategory || 'apartment');
    setNewDistrictName(basePlot.districtName || '');
    setNewSectionName(basePlot.sectionName || '');
    setNewRoadName(basePlot.roadName || '');
    setNewBuildingName(basePlot.buildingName || basePlot.name);
    setNewAddressLine(basePlot.streetAddress || basePlot.addressLine || '');
    setNewStackLabel(`Floor ${floorNumber} · Unit ${floorNumber}A`);
    setNewName(`${basePlot.buildingName || basePlot.name} (Floor ${floorNumber})`);
    setMinX(basePlot.minX);
    setMaxX(basePlot.maxX);
    setMinYLevel(nextMinY);
    setMaxYLevel(nextMaxY);
    setMinZ(basePlot.minZ);
    setMaxZ(basePlot.maxZ);
    setNewFloor1StartY(basePlot.floor1StartY !== undefined ? String(basePlot.floor1StartY) : '');
    setClaimSource(basePlot.linkedMapFeatureId ? 'map' : 'coords');
    setSelectedMapFeatureId(basePlot.linkedMapFeatureId || '');
    setDefaultRateIon(basePlot.defaultRateIon);
    setRateInput(String(basePlot.defaultRateIon));
    const stackedBlocks = computeBoxBlockCount(
      basePlot.minX,
      basePlot.maxX,
      nextMinY,
      nextMaxY,
      basePlot.minZ,
      basePlot.maxZ
    );
    setPriceMode('per_block');
    setTotalPriceInput(String(roundIonPrice(Math.max(0, basePlot.defaultRateIon) * stackedBlocks)));
    setShowNew(true);
    setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  const handleCreatePlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || effectiveReadOnly) return;
    const x1 = Math.min(minX, maxX);
    const x2 = Math.max(minX, maxX);
    const y1 = Math.min(minYLevel, maxYLevel);
    const y2 = Math.max(minYLevel, maxYLevel);
    const z1 = Math.min(minZ, maxZ);
    const z2 = Math.max(minZ, maxZ);
    const count = (x2 - x1 + 1) * (y2 - y1 + 1) * (z2 - z1 + 1);
    if (count > 800) {
      notify('Maximum 800 individual 3D blocks per plot deed (reduce X/Y/Z span).', 'error');
      return;
    }
    const isShopPlot = newPlotType === 'shop';
    const effectiveOwnershipType: OwnershipKind = isShopPlot ? 'private_business' : newOwnershipType;
    const selectedBusiness =
      effectiveOwnershipType === 'private_business'
        ? merchants.find((m) => m.docId === newOwnerBusinessDocId) || null
        : null;

    if (effectiveOwnershipType === 'private_business' && !selectedBusiness) {
      notify('Select the Business that owns this shop/business plot (ownership belongs to the Business Name).', 'error');
      return;
    }

    const rawCzId =
      effectiveOwnershipType === 'private_business' && selectedBusiness
        ? selectedBusiness.citizenDocId || ''
        : scopedCitizenDocId || newCitizenDocId;
    const targetCzId =
      effectiveOwnershipType === 'government'
        ? rawCzId || 'GOV-LAND'
        : effectiveOwnershipType === 'apartment_residents'
        ? rawCzId || 'APT-RESIDENTS'
        : rawCzId;
    const cz = citizens.find((c) => c.docId === targetCzId) || null;

    if (!newName.trim()) {
      notify('Enter a plot / unit name.', 'error');
      return;
    }
    if (effectiveOwnershipType === 'private_person' && (!targetCzId || !cz)) {
      notify('Enter a valid Citizen CZ ID for Private (Person) ownership.', 'error');
      return;
    }
    if (
      effectiveOwnershipType === 'private_person' &&
      !scopedCitizenDocId &&
      operatorSession?.type === 'agent' &&
      !newAgentAuthorized
    ) {
      notify('Enter the citizen’s Fixed Agent Access Code before claiming a plot under their name.', 'error');
      return;
    }

    const hasValidCoords = [minX, maxX, minYLevel, maxYLevel, minZ, maxZ].every((v) =>
      Number.isFinite(Number(v))
    );
    if (!hasValidCoords) {
      notify('Enter valid numeric X / Y / Z coordinates.', 'error');
      return;
    }

    if (claimSource === 'map') {
      if (!selectedMapFeatureId || !selectedMapFeature) {
        notify(
          'Select an existing Map Entry (apartment, plot, building, shop, etc.) or switch to Coords + Rate mode.',
          'error'
        );
        return;
      }
    } else {
      const hasExplicitRate =
        priceMode === 'per_block'
          ? rateInput.trim() !== '' && Number.isFinite(Number(rateInput)) && Number(rateInput) >= 0
          : totalPriceInput.trim() !== '' &&
            Number.isFinite(Number(totalPriceInput)) &&
            Number(totalPriceInput) >= 0;
      if (!hasExplicitRate) {
        notify('Coords + Rate claims require an explicit Rate / Block or Total Price (ION).', 'error');
        return;
      }
    }

    const submitRateIon =
      priceMode === 'total'
        ? roundIonPrice(Math.max(0, Number(totalPriceInput) || 0) / Math.max(1, count))
        : roundIonPrice(Math.max(0, Number(rateInput || defaultRateIon) || 0));
    const blocks: PlotBlock[] = [];
    for (let x = x1; x <= x2; x++) {
      for (let y = y1; y <= y2; y++) {
        for (let z = z1; z <= z2; z++) {
          blocks.push({ x, y, z, rateIon: submitRateIon });
        }
      }
    }
    const totalIon =
      priceMode === 'total'
        ? roundIonPrice(Math.max(0, Number(totalPriceInput) || 0))
        : roundIonPrice(blocks.reduce((s, b) => s + b.rateIon, 0));
    const docId = generateDocId('PL', newAreaCode);
    const id = `pl_${Date.now()}`;

    const isAgent = operatorSession?.type === 'agent';
    const isInstant = Boolean(operatorSession?.instantApproval);
    const priorityFee = !isInstant ? effectivePlotPriorityIon : 0;
    const totalChargeIon = plotSelection.mode === 'cash' ? 0 : totalIon + priorityFee;
    const isPosMode =
      plotSelection.mode === 'quick_pay' ||
      plotSelection.mode === 'charge_card' ||
      plotSelection.mode === 'payment_number';
    const shouldProcessPayment = Boolean(cz) && totalChargeIon > 0 && (!isInstant || isPosMode);

    let planResult: ReturnType<typeof validateFlexiblePaymentPlan> | null = null;
    if (shouldProcessPayment && cz) {
      planResult = validateFlexiblePaymentPlan({
        selection: plotSelection,
        subjectCitizen: cz,
        amountEmr: ionToEmr(totalChargeIon, emrPerIon),
        amountIon: totalChargeIon,
        bankAccounts,
        allowCash: Boolean(operatorSession),
        allowMatVault: true,
        allowAgentPos: Boolean(operatorSession),
        skipLimitCheckForTaxOrBill: true,
        citizens,
        bankCards,
        quickPayCodes,
        paymentRequests,
      });
      if (!planResult.ok) {
        notify(planResult.error || 'Select a valid payment method for this plot claim.', 'error');
        return;
      }
      const ver = await verifyFlexiblePlanInline(
        planResult,
        plotSelection.enteredPin || plotSelection.cardPin || ''
      );
      if (!ver.ok) {
        notify(ver.error || 'Payment verification failed.', 'error');
        return;
      }
    }

    setSubmitting(true);
    try {
      let debitTxId: string | undefined;
      if (planResult && shouldProcessPayment && planResult.paymentChoice !== 'Cash') {
        const res = await executeFlexibleDebit({
          plan: planResult,
          upsertDoc,
          removeDoc,
          txPrefix: totalIon > 0 ? 'UP' : 'PR',
          txType: totalIon > 0 ? 'TaxPayment' : 'PriorityFee',
          counterparty: `Federal Land Registry (${docId})`,
          note: `Plot claim "${newName.trim()}" (${docId})${priorityFee > 0 ? ` + ${priorityFee} ION Priority` : ''}`,
          merchantId: operatorSession?.shopId,
          merchantName: operatorSession?.officialMark,
        });
        debitTxId = res.txId;

        // 0% fee real estate escrow payout: transfer 100% of sale price to builder/owner/seller
        if (
          totalIon > 0 &&
          sellerPayoutInfo.bank &&
          sellerPayoutInfo.bank.id !== planResult.payerBank?.id
        ) {
          const sellerBank = sellerPayoutInfo.bank;
          const paidInMat = planResult.paymentChoice === 'MATVault';
          const payoutEmr = ionToEmr(totalIon, emrPerIon);
          const buyerName = cz?.username || targetCzId;
          const payoutNow = new Date().toISOString();
          const payoutTx = {
            id: `tx_${Date.now()}_esc`,
            txId: debitTxId,
            timestamp: payoutNow,
            type: 'Transfer' as const,
            amountEmr: paidInMat ? undefined : payoutEmr,
            amountIon: totalIon,
            counterparty: `Gov Escrow · ${buyerName} (${docId})`,
            branchCode: sellerBank.branchCode,
            branchName: sellerBank.branchName,
            tellerMark: operatorSession?.officialMark || 'GOV-ESCROW',
            note: `Real estate sale payout for "${newName.trim()}" (${docId}) — 0% fee charged (Government facilitated transfer)`,
          };
          const nextSellerTxs = [payoutTx, ...(sellerBank.transactions || [])].slice(0, 100);
          await upsertDoc(
            'finance',
            sellerBank.id,
            paidInMat
              ? {
                  matVaultIon: roundIonPrice((sellerBank.matVaultIon ?? 0) + totalIon),
                  lastMovementAt: payoutNow,
                  transactions: nextSellerTxs,
                }
              : {
                  emeraldBalance: Math.round((sellerBank.emeraldBalance ?? 0) + payoutEmr),
                  lastMovementAt: payoutNow,
                  transactions: nextSellerTxs,
                },
            false
          );
          try {
            const alrDocId = generateDocId('ALR', sellerBank.branchCode || 'BNK');
            await upsertDoc(
              'finance',
              `alr_${alrDocId.toLowerCase()}`,
              {
                kind: 'bank_alert',
                docId: alrDocId.slice(0, 40),
                citizenDocId: (sellerBank.citizenDocId || '').slice(0, 40),
                bankAccountId: sellerBank.id.slice(0, 128),
                bankDocId: sellerBank.docId.slice(0, 40),
                branchCode: (sellerBank.branchCode || 'BR-MAIN').slice(0, 32),
                alertType: 'BigPayment',
                severity: 'info',
                title: `Property Sale Payout (${totalIon.toLocaleString()} ION · 0% Fee)`.slice(0, 120),
                message: `Government escrow credited 100% of "${newName.trim()}" (${docId}) sale (${paidInMat ? `${totalIon.toLocaleString()} ION MAT` : `${payoutEmr.toLocaleString()} EMR`}) from ${buyerName}. Receipt ${debitTxId}.`.slice(0, 320),
                amountEmr: paidInMat ? 0 : payoutEmr,
                read: false,
                status: 'Active',
                madeByMark: (operatorSession?.officialMark || 'GOV-ESCROW').slice(0, 80),
              },
              true
            );
          } catch {
            // Non-fatal alert error
          }
        }
      }

      const madeByMark = operatorSession?.officialMark || `SELF-${targetCzId}`;
      const approvalStatus = isInstant ? 'Approved' : 'Pending_Gov_Worker';
      const approvedByMark = isInstant
        ? operatorSession!.officialMark
        : 'Pending Gov Worker';

      const autoPlotPin = deriveBoxPinInfo(x1, x2, z1, z2).primaryPin.slice(0, 24);
      const cleanStreet = newAddressLine.trim().slice(0, 140) || undefined;
      const footprint = computePlotFootprint(x1, x2, z1, z2);
      const isAptPlot = newPlotType === 'apt_building' || Boolean(newAptComplexName.trim());
      const isHousePlot = newPlotType === 'house';
      const formattedCode = newPlotCode.trim()
        ? formatHousingPlotCode(newHousingPrefix || 'P', newPlotCode)
        : undefined;
      const parsedFloors = isAptPlot ? Math.max(0, Math.floor(Number(newFloorCount) || 0)) : undefined;
      const parsedUnits = isAptPlot ? Math.max(0, Math.floor(Number(newUnitsPerFloor) || 0)) : undefined;
      const parsedGap = isAptPlot ? Math.max(0, Math.floor(Number(newFloorGapBlocks) || 0)) : undefined;
      const parsedFlatW = isAptPlot ? Math.max(1, Math.floor(Number(newFlatWidth) || 1)) : undefined;
      const parsedFlatL = isAptPlot ? Math.max(1, Math.floor(Number(newFlatLength) || 1)) : undefined;
      const parsedFlatH = isAptPlot ? Math.max(1, Math.floor(Number(newFlatHeight) || 1)) : undefined;
      const parsedFloor1StartY =
        newFloor1StartY.trim() !== '' && Number.isFinite(Number(newFloor1StartY))
          ? Math.round(Number(newFloor1StartY))
          : undefined;
      const calcBlockHeight =
        isAptPlot && parsedFloors && parsedFlatH
          ? computeBlockDefHeight({
              floorCount: parsedFloors,
              gfMode: 'lobby',
              flatHeight: parsedFlatH,
              floorGapBlocks: parsedGap ?? 0,
              minY: y1,
              floor1StartY: parsedFloor1StartY,
            })
          : undefined;
      const resolvedBuildingName =
        (isAptPlot ? newAptComplexName.trim() : '') || newBuildingName.trim();

      // Resolve or auto-create linked MapFeature so every Plot deed is tied to a Map entry
      let linkedMapId = claimSource === 'map' && selectedMapFeature ? selectedMapFeature.id : undefined;
      let linkedMapDocId = claimSource === 'map' && selectedMapFeature ? selectedMapFeature.docId : undefined;
      let linkedMapName = claimSource === 'map' && selectedMapFeature ? selectedMapFeature.name : undefined;

      if (claimSource === 'coords') {
        const matchedExisting = mapFeatures.find((mf) => {
          if (formattedCode && mf.plotCode && mf.plotCode.toLowerCase() === formattedCode.toLowerCase()) {
            return true;
          }
          const mx1 = Math.min(mf.minX, mf.maxX);
          const mx2 = Math.max(mf.minX, mf.maxX);
          const mz1 = Math.min(mf.minZ, mf.maxZ);
          const mz2 = Math.max(mf.minZ, mf.maxZ);
          return mx1 === x1 && mx2 === x2 && mz1 === z1 && mz2 === z2;
        });

        if (matchedExisting) {
          linkedMapId = matchedExisting.id;
          linkedMapDocId = matchedExisting.docId;
          linkedMapName = matchedExisting.name;
        } else {
          const newMapId = `map_${Date.now()}`;
          const newMapDocId = generateDocId('MAP', 'GEO');
          const mappedKind: MapFeatureKind =
            newPlotType === 'apt_building'
              ? 'apartment'
              : newPlotType === 'shop'
              ? 'store'
              : newPlotType === 'bank'
              ? 'bank'
              : newPlotType === 'agent'
              ? 'agent_shop'
              : newPlotType === 'office'
              ? 'office_building'
              : newPlotType === 'port'
              ? 'claimable_port'
              : newPlotType === 'commercial'
              ? 'ready_commercial_plot'
              : 'taken_plot';

          await upsertDoc(
            'mapFeatures',
            newMapId,
            {
              docId: newMapDocId,
              kind: mappedKind,
              name: newName.trim().slice(0, 120),
              areaCode: newAreaCode,
              districtName: includeFullAddress ? (newDistrictName.trim().slice(0, 80) || undefined) : undefined,
              sectionName: includeFullAddress ? (newSectionName.trim().slice(0, 80) || undefined) : undefined,
              roadName: includeFullAddress ? (newRoadName.trim().slice(0, 100) || undefined) : undefined,
              streetAddress: includeFullAddress ? cleanStreet : undefined,
              buildingOrComplex: resolvedBuildingName ? resolvedBuildingName.slice(0, 100) : undefined,
              floorOrUnit: includeFullAddress ? (newStackLabel.trim().slice(0, 60) || undefined) : undefined,
              pinCode: autoPlotPin,
              status: 'Claimed',
              ownerCitizenDocId: targetCzId.slice(0, 40),
              claimPriceIon: totalIon,
              priceMode,
              pricePerBlockIon: submitRateIon,
              housingPrefix: (isHousePlot || formattedCode) ? (newHousingPrefix.trim().toUpperCase().slice(0, 16) || undefined) : undefined,
              plotCode: formattedCode,
              isPrivateHouse: isHousePlot ? newIsPrivateHouse : isAptPlot ? false : undefined,
              isClaimed: true,
              apartmentComplexName: isAptPlot ? (newAptComplexName.trim().slice(0, 100) || undefined) : undefined,
              blockName: isAptPlot ? (newBlockName.trim().slice(0, 40) || undefined) : undefined,
              floorCount: parsedFloors,
              unitsPerFloor: parsedUnits,
              floorGapBlocks: parsedGap,
              flatWidth: parsedFlatW,
              flatLength: parsedFlatL,
              flatHeight: parsedFlatH,
              blockWidth: isAptPlot ? footprint.width : undefined,
              blockLength: isAptPlot ? footprint.length : undefined,
              blockHeight: calcBlockHeight,
              floor1StartY: isAptPlot ? parsedFloor1StartY : undefined,
              ownershipType: effectiveOwnershipType,
              ownerBusinessDocId:
                effectiveOwnershipType === 'private_business' && selectedBusiness
                  ? selectedBusiness.docId.slice(0, 40)
                  : undefined,
              ownerBusinessName:
                effectiveOwnershipType === 'private_business' && selectedBusiness
                  ? (selectedBusiness.businessName || selectedBusiness.docId).slice(0, 100)
                  : undefined,
              ownerGroupLabel:
                effectiveOwnershipType === 'government'
                  ? (newOwnerGroupLabel.trim() || 'Federal Government').slice(0, 100)
                  : effectiveOwnershipType === 'apartment_residents'
                  ? (
                      newOwnerGroupLabel.trim() ||
                      (newAptComplexName.trim()
                        ? `People of ${newAptComplexName.trim()}`
                        : 'People of the Apartment')
                    ).slice(0, 100)
                  : undefined,
              minX: x1,
              maxX: x2,
              minY: y1,
              maxY: y2,
              minZ: z1,
              maxZ: z2,
              madeByMark,
              approvedByMark,
            },
            true
          );
          linkedMapId = newMapId;
          linkedMapDocId = newMapDocId;
          linkedMapName = newName.trim().slice(0, 120);
        }
      } else if (selectedMapFeature) {
        // When claiming a single-unit ready plot or port from the map, mark that MapFeature as claimed.
        // Never overwrite an apartment complex's ownerCitizenDocId when claiming a single flat inside it.
        const isSingleUnitMapPlot =
          selectedMapFeature.kind.startsWith('ready_') ||
          selectedMapFeature.kind === 'claimable_port' ||
          selectedMapFeature.kind === 'no_info';
        const isClaimingSingleFlat = Boolean(newFlatNumber.trim()) && selectedMapFeature.kind === 'apartment';
        if (isSingleUnitMapPlot && !isClaimingSingleFlat) {
          await upsertDoc(
            'mapFeatures',
            selectedMapFeature.id,
            {
              isClaimed: true,
              status: 'Claimed',
              ownerCitizenDocId: targetCzId.slice(0, 40),
            },
            false
          );
        }
      }

      await upsertDoc(
        'plots',
        id,
        {
          docId,
          citizenDocId: targetCzId,
          areaCode: newAreaCode,
          name: newName.trim().slice(0, 100),
          plotType: newPlotType,
          addressCategory: includeFullAddress ? newAddressCategory : undefined,
          districtName: includeFullAddress ? (newDistrictName.trim().slice(0, 80) || undefined) : undefined,
          sectionName: includeFullAddress ? (newSectionName.trim().slice(0, 80) || undefined) : undefined,
          roadName: includeFullAddress ? (newRoadName.trim().slice(0, 100) || undefined) : undefined,
          streetAddress: includeFullAddress ? cleanStreet : undefined,
          stackLabel: includeFullAddress ? (newStackLabel.trim().slice(0, 80) || undefined) : undefined,
          buildingName: resolvedBuildingName ? resolvedBuildingName.slice(0, 100) : undefined,
          addressLine: includeFullAddress ? cleanStreet : undefined,
          pinCode: autoPlotPin,
          housingPrefix: (isHousePlot || formattedCode) ? (newHousingPrefix.trim().toUpperCase().slice(0, 16) || undefined) : undefined,
          plotCode: formattedCode,
          isPrivateHouse: isHousePlot ? newIsPrivateHouse : isAptPlot ? false : undefined,
          isClaimed: true,
          apartmentComplexName: isAptPlot ? (newAptComplexName.trim().slice(0, 100) || undefined) : undefined,
          blockName: isAptPlot ? (newBlockName.trim().slice(0, 40) || undefined) : undefined,
          floorCount: parsedFloors,
          unitsPerFloor: parsedUnits,
          floorGapBlocks: parsedGap,
          flatWidth: parsedFlatW,
          flatLength: parsedFlatL,
          flatHeight: parsedFlatH,
          blockWidth: isAptPlot ? footprint.width : undefined,
          blockLength: isAptPlot ? footprint.length : undefined,
          blockHeight: calcBlockHeight,
          publicLandOnly: isAptPlot ? true : undefined,
          flatNumber: isAptPlot ? (newFlatNumber.trim().slice(0, 40) || undefined) : undefined,
          floor1StartY: isAptPlot ? parsedFloor1StartY : undefined,
          claimSource,
          linkedMapFeatureId: linkedMapId,
          linkedMapFeatureDocId: linkedMapDocId,
          linkedMapFeatureName: linkedMapName ? linkedMapName.slice(0, 120) : undefined,
          ownershipType: effectiveOwnershipType,
          ownerBusinessDocId:
            effectiveOwnershipType === 'private_business' && selectedBusiness
              ? selectedBusiness.docId.slice(0, 40)
              : undefined,
          ownerBusinessName:
            effectiveOwnershipType === 'private_business' && selectedBusiness
              ? (selectedBusiness.businessName || selectedBusiness.docId).slice(0, 100)
              : undefined,
          ownerGroupLabel:
            effectiveOwnershipType === 'government'
              ? (newOwnerGroupLabel.trim() || 'Federal Government').slice(0, 100)
              : effectiveOwnershipType === 'apartment_residents'
              ? (
                  newOwnerGroupLabel.trim() ||
                  (newAptComplexName.trim()
                    ? `People of ${newAptComplexName.trim()}`
                    : 'People of the Apartment')
                ).slice(0, 100)
              : undefined,
          minX: x1,
          maxX: x2,
          minY: y1,
          maxY: y2,
          minZ: z1,
          maxZ: z2,
          defaultRateIon: submitRateIon,
          blocks,
          totalIon,
          madeByMark,
          approvedByMark,
          approvalStatus,
        },
        true
      );

      if (plotSelection.mode === 'cash' && totalIon > 0) {
        const cashTotalEmr = ionToEmr(totalIon + priorityFee, emrPerIon);
        const plotEmr = ionToEmr(totalIon, emrPerIon);
        const plotItems = [
          {
            id: `li_plot_${Date.now()}`,
            name: `Plot Claim: ${newName.trim()} (${docId})`.slice(0, 80),
            category: 'Real Estate',
            subGroup: newAreaCode,
            sizeOption: `${blocks.length} blocks`,
            qty: 1,
            unitPriceEmr: plotEmr,
            unitPriceIon: totalIon,
            totalEmr: plotEmr,
            totalIon,
          },
          ...(priorityFee > 0
            ? [
                {
                  id: `li_plot_prio_${Date.now()}`,
                  name: `Priority Approval Fee (${plotPriorityTier})`.slice(0, 80),
                  category: 'Services',
                  qty: 1,
                  unitPriceEmr: ionToEmr(priorityFee, emrPerIon),
                  unitPriceIon: priorityFee,
                  totalEmr: ionToEmr(priorityFee, emrPerIon),
                  totalIon: priorityFee,
                },
              ]
            : []),
        ];
        await createTransactionBill({
          upsertDoc,
          paymentMode: 'Cash',
          isCashRegistered: true,
          buyerCitizenDocId: targetCzId,
          buyerUsername: cz?.username || targetCzId,
          sellerName:
            effectiveOwnershipType === 'government'
              ? 'Government Land Registry'
              : newOwnerGroupLabel.trim() || 'Plot Seller / Builder',
          items: plotItems,
          subtotalEmr: cashTotalEmr,
          taxEmr: 0,
          totalEmr: cashTotalEmr,
          totalIon: Number((totalIon + priorityFee).toFixed(2)),
          status: isInstant ? 'Paid' : 'Pending',
          note: `Cash plot claim ${docId} (${newAreaCode}, ${blocks.length} blocks)`.slice(0, 280),
          madeByMark,
          scopeCode: newAreaCode,
        });
      }

      if (!isInstant) {
        const usedCash = plotSelection.mode === 'cash';
        const isOnlineOrder = !usedCash;
        await upsertDoc(
          'approvals',
          `apr_${Date.now()}`,
          {
            docType: 'PL',
            targetCollection: 'plots',
            targetDocKey: id,
            targetDocId: docId,
            summary: `Plot Claim "${newName.trim()}" in ${newAreaCode} (${blocks.length} blocks)`,
            citizenDocId: targetCzId,
            amountIon: totalIon,
            madeByMark,
            isAgentSubmission: Boolean(isAgent),
            shopId: operatorSession?.shopId,
            paymentMethod: usedCash ? 'Cash' : 'Online',
            paymentChoice: planResult?.paymentChoice || (usedCash ? 'Cash' : 'BankAccount'),
            payerCitizenDocId: planResult?.payerCitizen?.docId || targetCzId,
            payerLabel:
              planResult?.payerLabel ||
              (effectiveOwnershipType === 'private_business' && selectedBusiness
                ? selectedBusiness.businessName || selectedBusiness.docId
                : cz?.username || targetCzId),
            payerBankAccountId: isOnlineOrder ? planResult?.payerBank?.id : undefined,
            payerCardId: isOnlineOrder ? planResult?.payerCard?.id : undefined,
            payerCardLast4: isOnlineOrder ? planResult?.payerCard?.cardLast4 : undefined,
            paidOnSubmit: Boolean(isOnlineOrder && totalIon > 0 && debitTxId),
            paymentTxId: debitTxId,
            isPriority: priorityFee > 0,
            priorityFeeIon: priorityFee,
            priorityTier: priorityFee > 0 ? plotPriorityTier : undefined,
            priorityPaidByCitizenDocId:
              priorityFee > 0 ? planResult?.payerCitizen?.docId || targetCzId : undefined,
            priorityPaymentMethod:
              priorityFee > 0 ? planResult?.paymentChoice || 'Cash' : undefined,
            priorityTxId: priorityFee > 0 ? debitTxId : undefined,
            requiredRank: 'Gov Worker',
            status: 'Pending',
          },
          true
        );
      }

      setPlotSelection((prev) => ({
        ...prev,
        enteredPin: '',
        cardPin: '',
        cardExp: '',
        quickPayCode: '',
        cardNumber: '',
        paymentRequestDocId: '',
      }));
      setSelectedPlotId(id);
      setSelectedY(y1);
      setShowNew(false);
      setNewName('');
      setNewPlotType('general');
      setIncludeFullAddress(false);
      setNewDistrictName('');
      setNewSectionName('');
      setNewRoadName('');
      setNewStackLabel('');
      setNewBuildingName('');
      setNewAddressLine('');
      setNewPlotCode('');
      setNewAptComplexName('');
      setNewBlockName('');
      setNewFlatNumber('');
      setNewFloor1StartY('');
      setSelectedMapFeatureId('');
      setSelectedAptBlockId('');
      setMapFeatureSearch('');
      setNewOwnerBusinessDocId('');
      setNewOwnerGroupLabel('');
      setSellerOverrideBankId('');
      notify(
        isInstant
          ? `Plot ${docId} registered (${blocks.length} blocks · Y[${y1}..${y2}]) — Instant Approval`
          : `Plot ${docId} submitted to Gov Worker approval queue${priorityFee > 0 ? ` (Priority +${priorityFee} ION)` : ''}`,
        'success'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveBlockRate = async () => {
    if (!selectedPlot || selectedBlockIdx === null) return;
    if (!scopedCitizenDocId && !selectedPlotAgentAccess.allowed) {
      notify('Enter the plot owner’s Fixed Agent Access Code to edit block rates.', 'error');
      return;
    }
    const rate = Math.max(0, Number(editRate) || 0);
    const nextBlocks = selectedPlot.blocks.map((b, i) =>
      i === selectedBlockIdx ? { ...b, rateIon: rate } : b
    );
    const totalIon = nextBlocks.reduce((s, b) => s + b.rateIon, 0);
    await upsertDoc('plots', selectedPlot.id, { blocks: nextBlocks, totalIon }, false);
    notify('Individual block rate updated', 'success');
  };

  const handleAddSingleBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlot) return;
    if (!scopedCitizenDocId && !selectedPlotAgentAccess.allowed) {
      notify('Enter the plot owner’s Fixed Agent Access Code to add blocks to this deed.', 'error');
      return;
    }
    if (selectedPlot.blocks.length >= 799) {
      notify('Block limit (800) reached for this deed.', 'error');
      return;
    }
    const exists = selectedPlot.blocks.some(
      (b) => b.x === singleX && b.y === singleY && b.z === singleZ
    );
    if (exists) {
      notify('That exact (X, Y, Z) block is already recorded in this plot.', 'error');
      return;
    }
    const nextBlocks = [
      ...selectedPlot.blocks,
      { x: singleX, y: singleY, z: singleZ, rateIon: Math.max(0, singleRate) },
    ];
    const totalIon = nextBlocks.reduce((s, b) => s + b.rateIon, 0);
    const nextMinX = Math.min(selectedPlot.minX, singleX);
    const nextMaxX = Math.max(selectedPlot.maxX, singleX);
    const nextMinZ = Math.min(selectedPlot.minZ, singleZ);
    const nextMaxZ = Math.max(selectedPlot.maxZ, singleZ);
    await upsertDoc(
      'plots',
      selectedPlot.id,
      {
        blocks: nextBlocks,
        totalIon,
        pinCode: deriveBoxPinInfo(nextMinX, nextMaxX, nextMinZ, nextMaxZ).primaryPin.slice(0, 24),
        minX: nextMinX,
        maxX: nextMaxX,
        minY: Math.min(selectedPlot.minY, singleY),
        maxY: Math.max(selectedPlot.maxY, singleY),
        minZ: nextMinZ,
        maxZ: nextMaxZ,
      },
      false
    );
    notify(`Added block (${singleX}, ${singleY}, ${singleZ}) to ${selectedPlot.docId}`, 'success');
  };

  const xCoords: number[] = [];
  for (let x = gridMeta.xMin; x <= gridMeta.xMax; x++) xCoords.push(x);
  const zCoords: number[] = [];
  for (let z = gridMeta.zMin; z <= gridMeta.zMax; z++) zCoords.push(z);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        {!embedded ? (
          <div>
            <h2 className="text-xl font-bold text-slate-900">
              Plots &amp; X/Y/Z Coordinate Mapper (PL)
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Track every single purchased block coordinate, per-block ION/EMR pricing, and live Y-layer map.
            </p>
          </div>
        ) : (
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Plot Ownership Deeds &amp; Block Coordinate Ledger (PL)
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              {scopedCitizenDocId
                ? 'Inspect your owned plot deeds, exact X/Y/Z coordinates, and per-block rates.'
                : 'Claim plots directly from map zones, manage ownership deeds, and adjust per-block rates.'}
            </p>
          </div>
        )}
        {!effectiveReadOnly && (
          <button
            onClick={() => setShowNew((v) => !v)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{showNew ? 'Close Claim Form' : 'Claim New Plot'}</span>
          </button>
        )}
      </div>

      {!effectiveReadOnly && showNew && (
        <form
          ref={formRef}
          onSubmit={(e) => void handleCreatePlot(e)}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              New Plot Deed (PL) — 3D Region &amp; Stacked Multi-Level Ownership
            </h3>
            <span className="text-[11px] font-mono text-slate-500">
              Must claim from a Map Entry or Coords + Rate (auto-linked to Map)
            </span>
          </div>

          {/* Claim Source Requirement Toggle */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900">
                Claim Source <span className="text-red-600">*</span>
              </span>
              <div className="inline-flex rounded-md border border-slate-300 bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setClaimSource('map')}
                  className={`px-3 py-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                    claimSource === 'map'
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  From Map Entry
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setClaimSource('coords');
                    setSelectedMapFeatureId('');
                    setSelectedAptBlockId('');
                  }}
                  className={`px-3 py-1 text-[11px] font-semibold cursor-pointer transition-colors ${
                    claimSource === 'coords'
                      ? 'bg-blue-700 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  Coords + Rate (Auto-Link Map)
                </button>
              </div>
            </div>

            {claimSource === 'map' ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    value={mapFeatureSearch}
                    onChange={(e) => setMapFeatureSearch(e.target.value)}
                    placeholder="Search map plots, apartments, shops..."
                    className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                  <select
                    value={selectedMapFeatureId}
                    onChange={(e) => {
                      const mf = mapFeatures.find((m) => m.id === e.target.value);
                      if (!mf) {
                        setSelectedMapFeatureId('');
                        setSelectedAptBlockId('');
                        return;
                      }
                      const firstBlk = mf.apartmentBlocks?.[0];
                      applyMapFeatureToClaim(mf, firstBlk ? { aptBlock: firstBlk } : undefined);
                    }}
                    className="sm:col-span-2 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">— Select Existing Map Entry ({claimableMapFeatures.length}) —</option>
                    {claimableMapFeatures.map((mf) => (
                      <option key={mf.id} value={mf.id}>
                        {mf.plotCode ? `${mf.plotCode} · ` : ''}
                        {mf.name} [{mf.kind}] ({mf.docId})
                      </option>
                    ))}
                  </select>
                </div>

                {selectedMapFeature ? (
                  <div className="bg-white border border-blue-200 rounded-md p-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-blue-950">
                        Linked: {selectedMapFeature.name}{' '}
                        <span className="font-mono text-blue-700">({selectedMapFeature.docId})</span>
                      </span>
                      <span className="font-mono text-slate-600">
                        ({selectedMapFeature.minX},{selectedMapFeature.minY},{selectedMapFeature.minZ}) → (
                        {selectedMapFeature.maxX},{selectedMapFeature.maxY},{selectedMapFeature.maxZ})
                      </span>
                    </div>

                    {selectedMapFeature.kind === 'apartment' &&
                      selectedMapFeature.apartmentBlocks &&
                      selectedMapFeature.apartmentBlocks.length > 0 && (() => {
                        const blocks = selectedMapFeature.isSingleBlock
                          ? selectedMapFeature.apartmentBlocks.slice(0, 1)
                          : selectedMapFeature.apartmentBlocks;
                        const activeBlk =
                          blocks.find((b) => b.id === selectedAptBlockId) || blocks[0];
                        const units = activeBlk
                          ? generateFlatsFromBlockDef(
                              selectedMapFeature.apartmentComplexName || selectedMapFeature.name,
                              activeBlk,
                              plots,
                              Boolean(selectedMapFeature.isSingleBlock)
                            )
                          : [];
                        return (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1.5 border-t border-blue-100">
                            {!selectedMapFeature.isSingleBlock && (
                              <div>
                                <label className="block text-[10px] font-medium text-slate-600 mb-0.5">
                                  Apartment Block
                                </label>
                                <select
                                  value={activeBlk?.id || ''}
                                  onChange={(e) => {
                                    const blk = blocks.find((b) => b.id === e.target.value);
                                    if (blk) applyMapFeatureToClaim(selectedMapFeature, { aptBlock: blk });
                                  }}
                                  className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                                >
                                  {blocks.map((blk) => (
                                    <option key={blk.id} value={blk.id}>
                                      Block {blk.blockCode}
                                      {blk.blockName ? ` — ${blk.blockName}` : ''}
                                      {blk.floor1StartY !== undefined ? ` (F1 Y${blk.floor1StartY})` : ''}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}
                            <div className={selectedMapFeature.isSingleBlock ? 'sm:col-span-2' : ''}>
                              <label className="block text-[10px] font-medium text-slate-600 mb-0.5">
                                Pick Flat / Room (optional — leave blank for whole block)
                              </label>
                              <select
                                value={newFlatNumber}
                                onChange={(e) => {
                                  const fn = e.target.value;
                                  if (!fn || !activeBlk) {
                                    if (activeBlk) applyMapFeatureToClaim(selectedMapFeature, { aptBlock: activeBlk });
                                    return;
                                  }
                                  const u = units.find((item) => item.flatNumber === fn);
                                  if (u) applyMapFeatureToClaim(selectedMapFeature, { aptBlock: activeBlk, flat: u });
                                }}
                                className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                              >
                                <option value="">— Whole Block / Complex —</option>
                                {units.map((u) => (
                                  <option key={u.flatNumber} value={u.flatNumber} disabled={Boolean(u.ownedPlot)}>
                                    Flat {u.flatNumber} ({u.floorNumber === 0 ? 'GF' : `F${u.floorNumber}`} · Y[{u.minY}..{u.maxY}])
                                    {u.ownedPlot ? ' — OWNED' : ''}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        );
                      })()}
                  </div>
                ) : (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                    Choose a map entry above, or click &ldquo;Buy / Claim&rdquo; directly from the World Map.
                  </p>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-blue-900 bg-blue-50 border border-blue-200 rounded px-2.5 py-1.5">
                Enter explicit <strong>X / Y / Z coordinates</strong> and <strong>Rate / Block or Total Price (ION)</strong> below. Saving will automatically link this deed to a matching map entry or create a new linked Map Entry.
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Plot / Claim Role Type</label>
              <select
                value={newPlotType}
                onChange={(e) => {
                  const pt = e.target.value as PlotType;
                  setNewPlotType(pt);
                  if (pt === 'house') setNewAddressCategory('house');
                  else if (pt === 'apt_building') setNewAddressCategory('apartment');
                  else if (pt === 'shop' || pt === 'agent') {
                    setNewAddressCategory('shop');
                    if (pt === 'shop') setNewOwnershipType('private_business');
                  }
                  else if (pt === 'bank') setNewAddressCategory('bank');
                  else if (pt === 'office') setNewAddressCategory('office');
                  else if (pt === 'commercial') setNewAddressCategory('commercial');
                  else setNewAddressCategory('land');
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="general">General Land Plot</option>
                <option value="house">House Plot</option>
                <option value="apt_building">Apt / Building Plot</option>
                <option value="commercial">Commercial Sub-Parcel (Section Bit)</option>
                <option value="shop">Shop Owner Plot</option>
                <option value="bank">Bank Branch / Finance Plot</option>
                <option value="agent">Agent Counter / Broker Plot</option>
                <option value="office">Office / Complex Builder Plot</option>
                <option value="port">Port / Dock Plot</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Plot / Unit Name</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. MC03-001 East Bank Bit or Emerald Apt 3B"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Area / City Code</label>
              <select
                value={newAreaCode}
                onChange={(e) => setNewAreaCode(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg bg-white"
              >
                {areas.map((a) => (
                  <option key={a.id} value={a.fullCode}>
                    {a.fullCode} — {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* House Plot Naming (P01) & Private House Status */}
          {newPlotType === 'house' && (
            <div className="border border-green-200 rounded-lg p-3.5 bg-green-50/60 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-green-950">
                  Housing Area Plot Naming &amp; House Ownership Status
                </span>
                {newPlotCode.trim() && (
                  <span className="px-2 py-0.5 font-mono font-bold rounded bg-white border border-green-300 text-green-900">
                    Plot Name: {formatHousingPlotCode(newHousingPrefix || 'P', newPlotCode)}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Housing Prefix (e.g. P for Plierno)
                  </label>
                  <input
                    type="text"
                    maxLength={12}
                    value={newHousingPrefix}
                    onChange={(e) => setNewHousingPrefix(e.target.value.toUpperCase())}
                    placeholder="P"
                    className="w-full px-2.5 py-1.5 text-xs font-mono uppercase bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Plot # / Code (e.g. 01 → P01)
                  </label>
                  <input
                    type="text"
                    value={newPlotCode}
                    onChange={(e) => setNewPlotCode(e.target.value)}
                    placeholder="01 or P01"
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                  />
                </div>
                <label className="flex items-center gap-2 pb-1.5 font-semibold text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={newIsPrivateHouse}
                    onChange={(e) => setNewIsPrivateHouse(e.target.checked)}
                    className="h-4 w-4 accent-green-700 rounded cursor-pointer"
                  />
                  <span>Private House Plot</span>
                </label>
              </div>
            </div>
          )}

          {/* Apartment Complex & Block Ownership Specs (0-gap supported, Flat No. NOT public land) */}
          {newPlotType === 'apt_building' && (() => {
            const fp = computePlotFootprint(minX, maxX, minZ, maxZ);
            const fl = Math.max(0, Math.floor(Number(newFloorCount) || 0));
            const upf = Math.max(0, Math.floor(Number(newUnitsPerFloor) || 0));
            const gap = newFloorGapBlocks.trim() !== '' ? Math.max(0, Math.floor(Number(newFloorGapBlocks) || 0)) : 0;
            const fw = Math.max(1, Math.floor(Number(newFlatWidth) || 1));
            const fL = Math.max(1, Math.floor(Number(newFlatLength) || 1));
            const fh = Math.max(1, Math.floor(Number(newFlatHeight) || 1));
            const baseMinY = Math.min(minYLevel, maxYLevel);
            const parsedF1Y =
              newFloor1StartY.trim() !== '' && Number.isFinite(Number(newFloor1StartY))
                ? Math.round(Number(newFloor1StartY))
                : undefined;
            const totalH = computeBlockDefHeight({
              floorCount: fl,
              gfMode: 'lobby',
              flatHeight: fh,
              floorGapBlocks: gap,
              minY: baseMinY,
              floor1StartY: parsedF1Y,
            });
            const bands = computeApartmentFloorBands(baseMinY, Math.min(fl, 12), upf, fh, gap, parsedF1Y);
            return (
              <div className="border border-orange-200 rounded-lg p-3.5 bg-orange-50/60 space-y-3 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-orange-950">
                      Apartment Complex &amp; Block Ownership Specs
                    </p>
                    <p className="text-[11px] text-orange-900 mt-0.5">
                      Public land shows <strong>Apartment Complex &amp; Block only</strong>. Flat No. is stored in land ownership records only.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (totalH > 0) {
                        setMaxYLevel(baseMinY + totalH - 1);
                        notify(`Synced Max Y to ${baseMinY + totalH - 1} (${totalH} blocks tall)`, 'info');
                      }
                    }}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-orange-300 text-orange-950 rounded-md hover:bg-orange-100 cursor-pointer shrink-0"
                  >
                    Sync Max Y ({totalH}H)
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-medium text-slate-700">Apartment Name (List)</label>
                      <button
                        type="button"
                        onClick={() => setNewCustomComplex((v) => !v)}
                        className="text-[10px] font-semibold text-blue-700 hover:underline cursor-pointer"
                      >
                        {newCustomComplex ? 'List' : '+ New'}
                      </button>
                    </div>
                    {newCustomComplex || apartmentComplexList.length === 0 ? (
                      <input
                        type="text"
                        value={newAptComplexName}
                        onChange={(e) => setNewAptComplexName(e.target.value)}
                        placeholder="e.g. Colo Apartments"
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                      />
                    ) : (
                      <select
                        value={apartmentComplexList.includes(newAptComplexName) ? newAptComplexName : newAptComplexName ? '__cur__' : ''}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (v === '__new__') {
                            setNewCustomComplex(true);
                            return;
                          }
                          if (v !== '__cur__') setNewAptComplexName(v);
                        }}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                      >
                        <option value="">— Select Apartment Complex —</option>
                        {newAptComplexName && !apartmentComplexList.includes(newAptComplexName) && (
                          <option value="__cur__">{newAptComplexName}</option>
                        )}
                        {apartmentComplexList.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                        <option value="__new__">+ New Apartment Complex...</option>
                      </select>
                    )}
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">Block Name / Code</label>
                    <input
                      type="text"
                      value={newBlockName}
                      onChange={(e) => setNewBlockName(e.target.value)}
                      placeholder="e.g. Block A"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">Pre-Cut Plot Code (e.g. P06)</label>
                    <input
                      type="text"
                      value={newPlotCode}
                      onChange={(e) => setNewPlotCode(e.target.value)}
                      placeholder="P06"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Flat No. (Ownership Record Only)
                    </label>
                    <input
                      type="text"
                      value={newFlatNumber}
                      onChange={(e) => setNewFlatNumber(e.target.value)}
                      placeholder="Optional, e.g. 203"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5">No. of Floors</label>
                    <input type="number" min={0} value={newFloorCount} onChange={(e) => setNewFloorCount(e.target.value)} className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Apts / Floor</label>
                    <input type="number" min={0} value={newUnitsPerFloor} onChange={(e) => setNewUnitsPerFloor(e.target.value)} className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Floor Gap (0 ok)</label>
                    <input type="number" min={0} value={newFloorGapBlocks} onChange={(e) => setNewFloorGapBlocks(e.target.value)} className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Flat Width</label>
                    <input type="number" min={1} value={newFlatWidth} onChange={(e) => setNewFlatWidth(e.target.value)} className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Flat Length</label>
                    <input type="number" min={1} value={newFlatLength} onChange={(e) => setNewFlatLength(e.target.value)} className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg" />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Flat Height</label>
                    <input type="number" min={1} value={newFlatHeight} onChange={(e) => setNewFlatHeight(e.target.value)} className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg" />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-orange-200 rounded-lg px-2.5 py-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="text-[11px] font-semibold text-orange-950">
                      F1 Start Y (Calibrate)
                    </label>
                    <input
                      type="number"
                      value={newFloor1StartY}
                      onChange={(e) => setNewFloor1StartY(e.target.value)}
                      placeholder={`Auto (${Math.min(minYLevel, maxYLevel)})`}
                      className="w-28 px-2 py-1 text-xs font-mono bg-white border border-orange-300 rounded-md"
                    />
                    {newFloor1StartY.trim() !== '' && (
                      <button
                        type="button"
                        onClick={() => setNewFloor1StartY('')}
                        className="text-[11px] text-orange-800 hover:underline cursor-pointer"
                      >
                        Reset
                      </button>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-600">
                    Sets Floor 1&rsquo;s starting Y level so F1, F2, F3&hellip; calibrate to your build.
                  </span>
                </div>

                <div className="bg-white border border-orange-200 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                  <span>
                    Auto Block Size (from plot): <strong>{fp.width}W × {fp.length}L × {totalH}H</strong> blk
                  </span>
                  <span>
                    Flat Size (independent): <strong>{fw}W × {fL}L × {fh}H</strong> blk
                  </span>
                  <span>
                    Total Flats: <strong>{fl * upf}</strong> · Gap: <strong>{gap}</strong> blk
                  </span>
                </div>

                {bands.length > 0 && (
                  <div className="max-h-36 overflow-y-auto overflow-x-auto bg-white border border-orange-200 rounded-lg">
                    <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                      <thead className="bg-orange-50/80 border-b border-orange-200 text-orange-950 sticky top-0">
                        <tr>
                          <th className="py-1 px-2.5">Floor</th>
                          <th className="py-1 px-2.5">Ownership Y-Line</th>
                          <th className="py-1 px-2.5">Gap Above</th>
                          <th className="py-1 px-2.5">Flats (Record Only)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {bands.map((b) => (
                          <tr key={b.floorNumber}>
                            <td className="py-1 px-2.5 font-semibold">F{b.floorNumber}</td>
                            <td className="py-1 px-2.5">Y[{b.minY}..{b.maxY}]</td>
                            <td className="py-1 px-2.5">{b.gapAbove} blk</td>
                            <td className="py-1 px-2.5 text-slate-600">{b.sampleFlatRange}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })()}

          <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/70 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <span className="text-xs font-semibold text-slate-900">
                  Cascading Location &amp; Section Address System (Optional)
                </span>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Pick City → District → Street → Section (e.g. MC03-001) → Building (auto-filtered by Section) + Full Street Address.
                </p>
              </div>
              <input
                type="checkbox"
                checked={includeFullAddress}
                onChange={(e) => setIncludeFullAddress(e.target.checked)}
                className="h-4 w-4 accent-blue-700 rounded shrink-0 cursor-pointer"
              />
            </label>

            {includeFullAddress && (
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Address Category
                    </label>
                    <select
                      value={newAddressCategory}
                      onChange={(e) => setNewAddressCategory(e.target.value as PlotAddressCategory)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                    >
                      <option value="house">House Address</option>
                      <option value="shop">Shop / Store Address</option>
                      <option value="bank">Bank / Financial Branch</option>
                      <option value="apartment">Apartment / Building Unit</option>
                      <option value="office">Government / Office</option>
                      <option value="commercial">Commercial / Section Sub-Lot</option>
                      <option value="land">General Land Parcel</option>
                    </select>
                  </div>
                </div>

                <CascadingLocationFields
                  territories={territories}
                  mapFeatures={mapFeatures}
                  plots={plots}
                  areaCode={newAreaCode}
                  onChangeAreaCode={setNewAreaCode}
                  districtName={newDistrictName}
                  onChangeDistrictName={setNewDistrictName}
                  roadName={newRoadName}
                  onChangeRoadName={setNewRoadName}
                  sectionName={newSectionName}
                  onChangeSectionName={setNewSectionName}
                  buildingName={newBuildingName}
                  onChangeBuildingName={setNewBuildingName}
                  streetAddress={newAddressLine}
                  onChangeStreetAddress={setNewAddressLine}
                  floorOrUnit={newStackLabel}
                  onChangeFloorOrUnit={setNewStackLabel}
                  hideAreaCode
                  onSelectSectionFeature={(sec) => {
                    setSelectedSectionRef(sec);
                    if (sec.districtName && !newDistrictName) setNewDistrictName(sec.districtName);
                    if (sec.roadName && !newRoadName) setNewRoadName(sec.roadName);
                  }}
                />

                <QuickAddSubParcelHint
                  sectionFeature={
                    selectedSectionRef ||
                    mapFeatures.find(
                      (mf) =>
                        mf.kind === 'section' &&
                        mf.name.toLowerCase() === newSectionName.trim().toLowerCase()
                    )
                  }
                  onUseSectionBounds={(b) => {
                    setMinX(b.minX);
                    setMaxX(b.maxX);
                    setMinYLevel(b.minY);
                    setMaxYLevel(b.maxY);
                    setMinZ(b.minZ);
                    setMaxZ(b.maxZ);
                    notify('Snapped starter parcel inside Section bounds — adjust corners to claim your exact slice.', 'info');
                  }}
                />
              </div>
            )}
          </div>

          {/* Plot / Shop / Apartment Ownership Classification */}
          <div className="border border-violet-200 rounded-lg p-3.5 bg-violet-50/50 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-violet-950">Legal Ownership Type</span>
              {newPlotType === 'shop' && (
                <span className="px-2 py-0.5 text-[10px] font-semibold rounded bg-violet-100 text-violet-900 border border-violet-300">
                  Shop plots belong to the Business Name &amp; transfer with the business
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">Owner Kind</label>
                <select
                  value={newPlotType === 'shop' ? 'private_business' : newOwnershipType}
                  disabled={newPlotType === 'shop'}
                  onChange={(e) => setNewOwnershipType(e.target.value as OwnershipKind)}
                  className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg disabled:bg-slate-100"
                >
                  <option value="private_person">Private (Person)</option>
                  <option value="private_business">Private (Business Asset)</option>
                  <option value="government">Government</option>
                  <option value="apartment_residents">People of the Apartment</option>
                </select>
              </div>
              {(newPlotType === 'shop' || newOwnershipType === 'private_business') && (
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Owning Business Name (linked asset — transfers automatically with business)
                  </label>
                  <select
                    required
                    value={newOwnerBusinessDocId}
                    onChange={(e) => setNewOwnerBusinessDocId(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    <option value="">— Select Registered Business —</option>
                    {merchants
                      .filter((m) => !scopedCitizenDocId || m.citizenDocId === scopedCitizenDocId)
                      .map((mr) => (
                        <option key={mr.id} value={mr.docId}>
                          {mr.businessName || mr.docId} ({mr.docId})
                        </option>
                      ))}
                  </select>
                </div>
              )}
              {newPlotType !== 'shop' && (newOwnershipType === 'government' || newOwnershipType === 'apartment_residents') && (
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {newOwnershipType === 'government' ? 'Government Department / Label' : 'Residents Ownership Group'}
                  </label>
                  <input
                    type="text"
                    value={newOwnerGroupLabel}
                    onChange={(e) => setNewOwnerGroupLabel(e.target.value)}
                    placeholder={
                      newOwnershipType === 'government'
                        ? 'Federal Government'
                        : newAptComplexName.trim()
                        ? `People of ${newAptComplexName.trim()}`
                        : 'People of the Apartment'
                    }
                    className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                  />
                </div>
              )}
            </div>
            {!scopedCitizenDocId && newPlotType !== 'shop' && newOwnershipType === 'private_person' && (
              <CitizenCodeInput
                label="Owner Citizen CZ ID or Exact MC Username"
                value={newCitizenDocId}
                onChange={(czId, _cz, auth) => {
                  setNewCitizenDocId(czId);
                  setNewAgentAuthorized(auth);
                }}
                required
              />
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 bg-blue-50/70 border border-blue-200 rounded-lg px-3 py-2 text-xs">
            <span className="font-medium text-blue-950">
              Auto Chunk Postal PIN Code (updates live from X/Z):
            </span>
            <span className="font-mono font-semibold text-blue-900 tabular-nums">
              {candidatePlotPin.pinRangeLabel} · Chunk ({candidatePlotPin.centerChunkX}, {candidatePlotPin.centerChunkZ})
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-7 gap-3">
            <div>
              <label className="block text-xs text-slate-600 mb-1">Min X</label>
              <input type="number" value={minX} onChange={(e) => setMinX(Number(e.target.value))} className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Max X</label>
              <input type="number" value={maxX} onChange={(e) => setMaxX(Number(e.target.value))} className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Min Y</label>
              <input type="number" value={minYLevel} onChange={(e) => setMinYLevel(Number(e.target.value))} className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Max Y</label>
              <input type="number" value={maxYLevel} onChange={(e) => setMaxYLevel(Number(e.target.value))} className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Min Z</label>
              <input type="number" value={minZ} onChange={(e) => setMinZ(Number(e.target.value))} className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">Max Z</label>
              <input type="number" value={maxZ} onChange={(e) => setMaxZ(Number(e.target.value))} className="w-full px-2.5 py-2 text-sm font-mono border border-slate-300 rounded-lg" />
            </div>
            <div className="col-span-2 sm:col-span-3 md:col-span-7 bg-emerald-50/60 border border-emerald-200 rounded-lg p-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-emerald-950">
                  Plot Pricing (ION) · {estBlockCount.toLocaleString()} blocks
                </span>
                <div className="inline-flex rounded-md border border-emerald-300 bg-white overflow-hidden">
                  <button
                    type="button"
                    onClick={() => {
                      const nextRate =
                        priceMode === 'total'
                          ? roundIonPrice(Math.max(0, Number(totalPriceInput) || 0) / Math.max(1, estBlockCount))
                          : roundIonPrice(Math.max(0, Number(rateInput || defaultRateIon) || 0));
                      setPriceMode('per_block');
                      setDefaultRateIon(nextRate);
                      setRateInput(String(nextRate));
                      setTotalPriceInput(String(roundIonPrice(nextRate * Math.max(1, estBlockCount))));
                    }}
                    className={`px-2 py-0.5 text-[10px] font-medium cursor-pointer transition-colors ${
                      priceMode === 'per_block'
                        ? 'bg-emerald-700 text-white'
                        : 'text-emerald-800 hover:bg-emerald-50'
                    }`}
                  >
                    Per Block
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const nextTotal =
                        priceMode === 'per_block'
                          ? roundIonPrice(Math.max(0, Number(rateInput || defaultRateIon) || 0) * Math.max(1, estBlockCount))
                          : roundIonPrice(Math.max(0, Number(totalPriceInput) || 0));
                      setPriceMode('total');
                      setTotalPriceInput(String(nextTotal));
                      const nextRate = roundIonPrice(nextTotal / Math.max(1, estBlockCount));
                      setDefaultRateIon(nextRate);
                      setRateInput(String(nextRate));
                    }}
                    className={`px-2 py-0.5 text-[10px] font-medium cursor-pointer transition-colors ${
                      priceMode === 'total'
                        ? 'bg-emerald-700 text-white'
                        : 'text-emerald-800 hover:bg-emerald-50'
                    }`}
                  >
                    Total Price
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-emerald-900 mb-0.5">
                    Rate / Block (ION) {priceMode === 'total' && <span className="text-emerald-700">(auto)</span>}
                    {claimSource === 'coords' && priceMode === 'per_block' && <span className="text-red-600"> *</span>}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    required={claimSource === 'coords' && priceMode === 'per_block'}
                    value={priceMode === 'per_block' ? rateInput : effectiveRateIon}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setPriceMode('per_block');
                      setRateInput(raw);
                      const num = Math.max(0, Number(raw) || 0);
                      setDefaultRateIon(num);
                      setTotalPriceInput(raw.trim() === '' ? '' : String(roundIonPrice(num * Math.max(1, estBlockCount))));
                    }}
                    className={`w-full px-2.5 py-1.5 text-sm font-mono border rounded-lg ${
                      priceMode === 'per_block'
                        ? 'bg-white border-emerald-400 text-slate-900'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-emerald-900 mb-0.5">
                    Total Plot Price (ION) {priceMode === 'per_block' && <span className="text-emerald-700">(auto)</span>}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="any"
                    value={priceMode === 'total' ? totalPriceInput : estPlotTotalIon}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const num = Math.max(0, Number(raw) || 0);
                      setPriceMode('total');
                      setTotalPriceInput(raw);
                      const nextRate = roundIonPrice(num / Math.max(1, estBlockCount));
                      setDefaultRateIon(nextRate);
                      setRateInput(raw.trim() === '' ? '' : String(nextRate));
                    }}
                    className={`w-full px-2.5 py-1.5 text-sm font-mono border rounded-lg ${
                      priceMode === 'total'
                        ? 'bg-white border-emerald-400 text-slate-900'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    }`}
                  />
                </div>
              </div>
            </div>
          </div>

          {claimOverlapInfo.yCollisions.length > 0 && (
            <div className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              Note: Shares exact Y coordinates with existing plot{' '}
              <span className="font-mono font-semibold">
                {claimOverlapInfo.yCollisions.map((p) => p.docId).join(', ')}
              </span>
              . Adjust Min Y / Max Y above or below existing Y levels to stack vertically without overlap.
            </div>
          )}

          {claimOverlapInfo.yCollisions.length === 0 && claimOverlapInfo.verticalStacks.length > 0 && (
            <div className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                Stacked vertically on shared X–Z footprint with{' '}
                <span className="font-mono font-semibold">
                  {claimOverlapInfo.verticalStacks
                    .map((p) => `${p.docId} (Y[${p.minY}..${p.maxY}])`)
                    .join(', ')}
                </span>{' '}
                — independent stacked deed!
              </span>
            </div>
          )}

          {targetPlotCz && (
            <div className="space-y-3">
              <FlexiblePaymentSelector
                subjectCitizen={targetPlotCz}
                amountEmr={ionToEmr(estPlotTotalIon + effectivePlotPriorityIon, emrPerIon)}
                amountIon={estPlotTotalIon + effectivePlotPriorityIon}
                emrPerIon={emrPerIon}
                selection={plotSelection}
                onChange={setPlotSelection}
                bankAccounts={bankAccounts}
                allowCash={Boolean(operatorSession)}
                allowMatVault={true}
                allowAgentPos={Boolean(operatorSession)}
                requirePinInline={true}
                orderLabel={`Plot Claim ${newName.trim() || newAreaCode}`}
                title={
                  operatorSession?.type === 'agent'
                    ? 'Agent Checkout Payment Method (Cash, Quick Pay, Charge Card, Pay #, Bank, or MAT)'
                    : 'Plot Claim Payment Method (Bank Account, MAT Vault, or Agent Cash)'
                }
              />
              {!operatorSession?.instantApproval && (
                <PriorityTierPicker
                  tier={plotPriorityTier}
                  customIon={plotCustomPriorityIon}
                  emrPerIon={emrPerIon}
                  onChangeTier={setPlotPriorityTier}
                  onChangeCustomIon={setPlotCustomPriorityIon}
                />
              )}
            </div>
          )}

          {estPlotTotalIon > 0 && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-emerald-900">
                  Real Estate Escrow Settlement · 0% Fee Charged
                </div>
                <span className="font-mono text-[11px] font-semibold text-emerald-800 bg-white border border-emerald-200 px-2 py-0.5 rounded">
                  Payout: {sellerPayoutInfo.label}
                </span>
              </div>
              <p className="text-[11px] text-emerald-800">
                {sellerPayoutInfo.bank
                  ? `Government facilitates the sale and transfers 100% of ${estPlotTotalIon.toLocaleString()} ION (${ionToEmr(estPlotTotalIon, emrPerIon).toLocaleString()} EMR) straight to the builder/owner/seller with 0% fee.`
                  : sellerPayoutInfo.reason === 'government'
                  ? 'This listing is government-owned, so 100% of proceeds remain with the Federal Government.'
                  : 'No private seller bank account is linked to this listing; proceeds go to the Federal Government unless a seller/builder payout account is selected.'}
              </p>
              {operatorSession && sellerPayoutInfo.reason !== 'government' && (
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-[11px] font-medium text-emerald-900">
                    Seller / Builder Payout Account (optional override):
                  </label>
                  <select
                    value={sellerOverrideBankId}
                    onChange={(e) => setSellerOverrideBankId(e.target.value)}
                    className="flex-1 min-w-0 sm:min-w-[200px] px-2 py-1 text-[11px] bg-white border border-emerald-300 rounded-md text-slate-900"
                  >
                    <option value="">Auto-detect from listing owner/business</option>
                    {bankAccounts
                      .filter(
                        (b) =>
                          b.status !== 'Cancelled' &&
                          b.status !== 'Revoked' &&
                          b.status !== 'Suspended'
                      )
                      .map((b) => {
                        const czOwner = citizens.find((c) => c.docId === b.citizenDocId);
                        return (
                          <option key={b.id} value={b.id}>
                            {b.docId} · {b.accountLabel || b.accountType || 'Account'} ({czOwner?.username || b.citizenDocId})
                          </option>
                        );
                      })}
                  </select>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100">
            <div className="text-xs text-slate-600 font-mono tabular-nums">
              3D Blocks: {estBlockCount} (max 800) · Y[{Math.min(minYLevel, maxYLevel)}..{Math.max(minYLevel, maxYLevel)}] · Est. Total:{' '}
              <DualCurrencyDisplay
                compact
                ion={estPlotTotalIon}
                emrPerIon={emrPerIon}
              />
            </div>
            <button
              type="submit"
              disabled={submitting || estBlockCount > 800 || (!scopedCitizenDocId && (!newCitizenDocId || (operatorSession?.type === 'agent' && !newAgentAuthorized)))}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-40 transition-colors cursor-pointer"
            >
              {submitting ? 'Submitting...' : 'Register Plot Claim'}
            </button>
          </div>
        </form>
      )}

      {/* Interactive X-Z Grid Mapper */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div className="flex items-center gap-2">
            <Grid3X3 className="w-4 h-4 text-blue-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              Interactive Top-Down X–Z Block Coordinate Grid
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-600 font-medium">Y-Slice:</span>
            <input
              type="number"
              value={selectedY}
              onChange={(e) => setSelectedY(Number(e.target.value))}
              className="w-20 px-2.5 py-1 font-mono border border-slate-300 rounded-md text-slate-900"
            />
            {gridMeta.availableYLevels.slice(0, 8).map((yVal) => (
              <button
                key={yVal}
                type="button"
                onClick={() => setSelectedY(yVal)}
                className={`px-2 py-1 font-mono rounded-md border text-[11px] cursor-pointer transition-colors ${
                  selectedY === yVal
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                Y:{yVal}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto pb-2">
          <div className="inline-block">
            <div className="flex items-center mb-1 pl-9">
              {xCoords.map((x) => (
                <div
                  key={x}
                  className="w-7 text-center text-[10px] font-mono text-slate-400 tabular-nums shrink-0"
                >
                  {x}
                </div>
              ))}
            </div>
            {zCoords.map((z) => (
              <div key={z} className="flex items-center">
                <div className="w-9 pr-2 text-right text-[10px] font-mono text-slate-400 tabular-nums shrink-0">
                  {z}
                </div>
                {xCoords.map((x) => {
                  const hit = gridMeta.lookup.get(`${x},${z}`);
                  const stackDepth = gridMeta.stackCountByXZ.get(`${x},${z}`) || 0;
                  const isCurrentPlot = hit && selectedPlot && hit.plot.id === selectedPlot.id;
                  const isSelectedCell =
                    isCurrentPlot && selectedBlockIdx === hit.idx;
                  return (
                    <button
                      key={`${x},${z}`}
                      type="button"
                      title={
                        hit
                          ? `${hit.plot.docId} (${hit.plot.citizenDocId}) · (${x}, ${selectedY}, ${z}) · ${hit.block.rateIon} ION${stackDepth > 1 ? ` · ${stackDepth} stacked levels at X/Z` : ''}`
                          : stackDepth > 0
                          ? `Empty at Y:${selectedY} (${stackDepth} plot level(s) claimed at other Y heights)`
                          : `Unclaimed (${x}, ${selectedY}, ${z})`
                      }
                      onClick={() => {
                        if (hit) {
                          setSelectedPlotId(hit.plot.id);
                          setSelectedBlockIdx(hit.idx);
                          setEditRate(String(hit.block.rateIon));
                        } else {
                          setSingleX(x);
                          setSingleY(selectedY);
                          setSingleZ(z);
                        }
                      }}
                      className={`relative w-7 h-7 border border-slate-100 text-[9px] font-mono tabular-nums flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
                        isSelectedCell
                          ? 'bg-blue-700 text-white font-semibold'
                          : isCurrentPlot
                          ? 'bg-blue-100 text-blue-900 hover:bg-blue-200'
                          : hit
                          ? 'bg-emerald-100 text-emerald-900 hover:bg-emerald-200'
                          : stackDepth > 0
                          ? 'bg-indigo-50/70 text-indigo-500 hover:bg-indigo-100'
                          : 'bg-slate-50 text-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {hit ? hit.block.rateIon : stackDepth > 0 ? '·' : ''}
                      {stackDepth > 1 && (
                        <span
                          className={`absolute top-0 right-0.5 text-[7px] leading-none font-bold ${
                            isSelectedCell ? 'text-amber-200' : 'text-indigo-700'
                          }`}
                        >
                          {stackDepth}L
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-500">
          <span>Numbers show per-block ION rate · <strong className="text-indigo-700">2L/3L</strong> marks stacked vertical ownership across Y layers</span>
          <span aria-hidden="true">·</span>
          <span>
            {readOnly || scopedCitizenDocId
              ? 'Click any claimed cell to inspect its coordinates and valuation'
              : 'Click any claimed cell to inspect/edit its per-block rate'}
          </span>
          {!readOnly && !scopedCitizenDocId && (
            <>
              <span aria-hidden="true">·</span>
              <span>Click an empty cell to pre-fill single-block add coordinates</span>
            </>
          )}
        </div>
      </div>

      {/* Split View: Plot List + Selected Plot Block-by-Block Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 space-y-3">
          <FindBar
            value={plotFind}
            onChange={setPlotFind}
            placeholder="Find plots by PL ID, name, PIN (e.g. 500500), area, owner CZ, or coord..."
            matchCount={filteredPlots.length}
            totalCount={visiblePlots.length}
            compact
          />
          {filteredPlots.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
              <p className="text-sm font-medium text-slate-900">
                {plotFind.trim() ? 'No plots match your search' : 'No plots recorded yet'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {plotFind.trim()
                  ? 'Try another plot ID, area code, owner CZ, or clear the find bar.'
                  : effectiveReadOnly
                  ? 'Visit a Government Doc Office or Authorized Agent Shop to claim land plots.'
                  : 'Claim a plot with X, Y, Z coordinates to record block ownership and rates.'}
              </p>
            </div>
          ) : (
            filteredPlots.map((p) => {
              const active = selectedPlot?.id === p.id;
              return (
                <div
                  key={p.id}
                  onClick={() => {
                    setSelectedPlotId(p.id);
                    setSelectedY(p.minY);
                    setSelectedBlockIdx(null);
                  }}
                  className={`bg-white border rounded-xl p-4 cursor-pointer transition-colors ${
                    active
                      ? 'border-blue-700 ring-1 ring-blue-700/15'
                      : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {p.plotCode && (
                          <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded border bg-slate-900 text-white border-slate-900 shrink-0">
                            {p.plotCode}
                          </span>
                        )}
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {p.apartmentComplexName
                            ? `${p.apartmentComplexName}${p.blockName ? ` · ${p.blockName}` : ''}`
                            : p.name}
                        </p>
                        {p.plotType && p.plotType !== 'general' && (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded border bg-emerald-50 text-emerald-800 border-emerald-200 shrink-0">
                            {PLOT_TYPE_LABELS[p.plotType]}
                          </span>
                        )}
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border shrink-0 ${
                            p.isClaimed === false
                              ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                              : 'bg-amber-50 text-amber-900 border-amber-300'
                          }`}
                        >
                          {p.isClaimed === false ? 'Unclaimed' : 'Claimed'}
                        </span>
                        {p.isPrivateHouse && (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded border bg-green-50 text-green-900 border-green-300 shrink-0">
                            Private House
                          </span>
                        )}
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border shrink-0 ${
                            OWNERSHIP_KIND_BADGE_CLASSES[resolvePlotOwnershipKind(p)]
                          }`}
                        >
                          {OWNERSHIP_KIND_LABELS[resolvePlotOwnershipKind(p)]}
                        </span>
                      </div>
                      {(p.streetAddress || p.addressLine || p.roadName || p.districtName || p.buildingName || p.stackLabel) && (
                        <p className="text-[11px] text-indigo-800 font-medium truncate mt-0.5">
                          {[
                            p.streetAddress || p.addressLine,
                            p.stackLabel,
                            p.buildingName,
                            p.roadName,
                            p.sectionName,
                            p.districtName,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                      <p className="text-xs text-slate-500 font-mono mt-0.5 tabular-nums">
                        {p.areaCode} · PIN {p.pinCode || deriveBoxPinInfo(p.minX, p.maxX, p.minZ, p.maxZ).primaryPin} · Owner{' '}
                        <strong className="text-slate-700">{getOwnershipDisplayLabel(p, citizens)}</strong> · {p.blocks.length} blocks
                      </p>
                    </div>
                    <DualCurrencyDisplay ion={p.totalIon} emrPerIon={emrPerIon} />
                  </div>
                  <p className="text-xs font-mono text-slate-600 mt-2">
                    X[{p.minX}..{p.maxX}] Y[{p.minY}..{p.maxY}] Z[{p.minZ}..{p.maxZ}]
                  </p>
                  <ProvenanceStamp
                    docId={p.docId}
                    madeByMark={p.madeByMark}
                    approvedByMark={p.approvedByMark}
                    approvalStatus={p.approvalStatus}
                  />
                </div>
              );
            })
          )}
        </div>

        <div className="lg:col-span-7">
          {selectedPlot ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500 tabular-nums">
                    <MapPin className="w-3.5 h-3.5 text-blue-700" />
                    <span>
                      {selectedPlot.docId} · {selectedPlot.areaCode} · PIN{' '}
                      <strong className="text-blue-800">
                        {selectedPlot.pinCode ||
                          deriveBoxPinInfo(
                            selectedPlot.minX,
                            selectedPlot.maxX,
                            selectedPlot.minZ,
                            selectedPlot.maxZ
                          ).primaryPin}
                      </strong>
                    </span>
                    {selectedPlot.plotType && (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 font-sans font-semibold">
                        {PLOT_TYPE_LABELS[selectedPlot.plotType]}
                      </span>
                    )}
                    {selectedPlot.linkedMapFeatureDocId && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-blue-800 font-semibold">
                        <MapPin className="w-3 h-3" />
                        Map: {selectedPlot.linkedMapFeatureDocId}
                        {selectedPlot.linkedMapFeatureName ? ` · ${selectedPlot.linkedMapFeatureName}` : ''}
                      </span>
                    )}
                    {selectedPlot.floor1StartY !== undefined && (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-orange-50 border border-orange-200 text-orange-800 font-semibold">
                        F1 Start Y{selectedPlot.floor1StartY}
                      </span>
                    )}
                    {stackedPeers.length > 1 && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 border border-indigo-200 text-indigo-800 font-semibold">
                        <Layers className="w-3 h-3" />
                        {stackedPeers.length} Stacked Levels
                      </span>
                    )}
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 mt-1">{selectedPlot.name}</h3>
                  {(selectedPlot.buildingName ||
                    selectedPlot.stackLabel ||
                    selectedPlot.streetAddress ||
                    selectedPlot.addressLine ||
                    selectedPlot.roadName ||
                    selectedPlot.districtName) && (
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 mt-1">
                      {selectedPlot.addressCategory && (
                        <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-slate-100 border border-slate-200 text-slate-700">
                          {PLOT_ADDRESS_CATEGORY_LABELS[selectedPlot.addressCategory]}
                        </span>
                      )}
                      {selectedPlot.buildingName && (
                        <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                          <Building2 className="w-3.5 h-3.5 text-indigo-600" />
                          {selectedPlot.buildingName}
                        </span>
                      )}
                      {selectedPlot.stackLabel && (
                        <span className="font-mono text-indigo-700 font-medium">
                          {selectedPlot.stackLabel}
                        </span>
                      )}
                      {(selectedPlot.streetAddress || selectedPlot.addressLine) && (
                        <span className="text-slate-700 font-medium">
                          {selectedPlot.streetAddress || selectedPlot.addressLine}
                        </span>
                      )}
                      {(selectedPlot.roadName || selectedPlot.sectionName || selectedPlot.districtName) && (
                        <span className="text-slate-500">
                          {[selectedPlot.roadName, selectedPlot.sectionName, selectedPlot.districtName]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <DualCurrencyDisplay ion={selectedPlot.totalIon} emrPerIon={emrPerIon} />
                  {!effectiveReadOnly && (
                    <button
                      type="button"
                      onClick={() => startClaimStackedAbove(selectedPlot)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-indigo-800 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md transition-colors cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>+ Claim Floor Above</span>
                    </button>
                  )}
                  {canDeletePlot && (
                    <button
                      onClick={() => void removeDoc('plots', selectedPlot.id)}
                      title="Delete plot deed"
                      className="p-2 text-slate-400 hover:text-red-700 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Apartment Complex / Block / Height / House Ownership Details */}
              {(selectedPlot.apartmentComplexName || selectedPlot.plotCode || selectedPlot.isPrivateHouse !== undefined) && (
                <div className="border border-orange-200 rounded-lg p-3.5 bg-orange-50/60 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {selectedPlot.plotCode && (
                        <span className="px-2 py-0.5 font-mono font-bold rounded bg-slate-900 text-white text-[11px]">
                          {selectedPlot.plotCode}
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                          selectedPlot.isClaimed === false
                            ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                            : 'bg-amber-50 text-amber-900 border-amber-300'
                        }`}
                      >
                        {selectedPlot.isClaimed === false ? 'Unclaimed Plot' : 'Claimed Plot'}
                      </span>
                      {selectedPlot.isPrivateHouse !== undefined && (
                        <span
                          className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                            selectedPlot.isPrivateHouse
                              ? 'bg-green-50 text-green-900 border-green-300'
                              : 'bg-white text-slate-700 border-slate-300'
                          }`}
                        >
                          {selectedPlot.isPrivateHouse ? 'Private House' : 'Not Private House'}
                        </span>
                      )}
                    </div>
                    {selectedPlot.apartmentComplexName && (
                      <span className="text-[10px] font-semibold text-orange-900">
                        Public Land: Complex &amp; Block only · Flat No. is record-only
                      </span>
                    )}
                  </div>
                  {selectedPlot.apartmentComplexName && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-white border border-orange-200 rounded-md p-2.5 font-mono text-[11px] tabular-nums">
                      <div>
                        <p className="text-[10px] font-sans text-slate-500">Apartment / Block</p>
                        <p className="font-semibold text-slate-900">
                          {selectedPlot.apartmentComplexName}
                          {selectedPlot.blockName ? ` · ${selectedPlot.blockName}` : ''}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-sans text-slate-500">Block Size (Plot)</p>
                        <p className="font-semibold text-slate-900">
                          {selectedPlot.blockWidth || Math.abs(selectedPlot.maxX - selectedPlot.minX) + 1}×
                          {selectedPlot.blockLength || Math.abs(selectedPlot.maxZ - selectedPlot.minZ) + 1}
                          {selectedPlot.blockHeight !== undefined ? `×${selectedPlot.blockHeight}H` : ''} blk
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-sans text-slate-500">Floors / Flats / Gap</p>
                        <p className="font-semibold text-slate-900">
                          {selectedPlot.floorCount ?? '—'}F · {selectedPlot.unitsPerFloor ?? '—'}/F · Gap {selectedPlot.floorGapBlocks ?? 0}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-sans text-slate-500">Flat Size (Indep.)</p>
                        <p className="font-semibold text-slate-900">
                          {selectedPlot.flatWidth ?? '—'}×{selectedPlot.flatLength ?? '—'}×{selectedPlot.flatHeight ?? '—'} blk
                        </p>
                      </div>
                    </div>
                  )}
                  {selectedPlot.flatNumber && (
                    <div className="bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Ownership Record Flat No.: <strong className="font-mono">{selectedPlot.flatNumber}</strong>
                      </span>
                      <span className="text-[10px] text-slate-500">
                        Not shown on public land
                      </span>
                    </div>
                  )}
                  {selectedPlot.apartmentComplexName && (selectedPlot.floorCount || 0) > 0 && (selectedPlot.unitsPerFloor || 0) > 0 && (() => {
                    const flats = generateApartmentBlockFlats(
                      {
                        apartmentComplexName: selectedPlot.apartmentComplexName,
                        blockName: selectedPlot.blockName,
                        minY: Math.min(selectedPlot.minY, selectedPlot.maxY),
                        floor1StartY: selectedPlot.floor1StartY,
                        floorCount: selectedPlot.floorCount || 0,
                        unitsPerFloor: selectedPlot.unitsPerFloor || 0,
                        floorGapBlocks: selectedPlot.floorGapBlocks ?? 0,
                        flatWidth: selectedPlot.flatWidth || 6,
                        flatLength: selectedPlot.flatLength || 6,
                        flatHeight: selectedPlot.flatHeight || 4,
                      },
                      plots
                    );
                    if (flats.length === 0) return null;
                    return (
                      <div className="bg-white border border-orange-200 rounded-md overflow-hidden">
                        <div className="px-2.5 py-1.5 bg-orange-50/80 border-b border-orange-200 flex items-center justify-between text-[10px] font-semibold text-orange-950">
                          <span>Auto-Generated Flats / Rooms (Buying &amp; Ownership Records)</span>
                          <span className="font-mono">{flats.filter((f) => f.ownedPlot).length}/{flats.length} Owned</span>
                        </div>
                        <div className="max-h-40 overflow-y-auto divide-y divide-slate-100">
                          {flats.map((u) => {
                            const flatVol = computeFlatVolumeBlocks(u.flatWidth, u.flatLength, u.flatHeight);
                            const flatRate = roundIonPrice(Math.max(0, selectedPlot.defaultRateIon));
                            const flatTotal = roundIonPrice(flatRate * flatVol);
                            return (
                            <div key={u.flatNumber} className="px-2.5 py-1 flex items-center justify-between gap-2 text-[10px] font-mono">
                              <span>
                                <strong>Flat {u.flatNumber}</strong> · F{u.floorNumber} · Y[{u.minY}..{u.maxY}] · {u.flatWidth}×{u.flatLength}×{u.flatHeight}
                                <span className="ml-1 text-emerald-700 font-semibold">
                                  · {flatTotal.toLocaleString()} ION ({flatRate}/blk)
                                </span>
                              </span>
                              {u.ownedPlot ? (
                                <span className="text-amber-800 font-semibold truncate">
                                  {effectiveReadOnly
                                    ? 'Owned'
                                    : `Owned: ${getOwnershipDisplayLabel(u.ownedPlot, citizens)}`}
                                </span>
                              ) : !effectiveReadOnly ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setNewPlotType('apt_building');
                                    setNewName(`${selectedPlot.apartmentComplexName} ${selectedPlot.blockName || ''} Flat ${u.flatNumber}`.trim());
                                    setNewAreaCode(selectedPlot.areaCode);
                                    setNewAptComplexName(selectedPlot.apartmentComplexName || '');
                                    setNewBlockName(selectedPlot.blockName || '');
                                    setNewFlatNumber(u.flatNumber);
                                    setNewFloorCount(String(selectedPlot.floorCount ?? 1));
                                    setNewUnitsPerFloor(String(selectedPlot.unitsPerFloor ?? 1));
                                    setNewFloorGapBlocks(String(selectedPlot.floorGapBlocks ?? 0));
                                    setNewFlatWidth(String(u.flatWidth));
                                    setNewFlatLength(String(u.flatLength));
                                    setNewFlatHeight(String(u.flatHeight));
                                    setNewFloor1StartY(
                                      selectedPlot.floor1StartY !== undefined ? String(selectedPlot.floor1StartY) : ''
                                    );
                                    setClaimSource(selectedPlot.linkedMapFeatureId ? 'map' : 'coords');
                                    setSelectedMapFeatureId(selectedPlot.linkedMapFeatureId || '');
                                    setNewOwnershipType(selectedPlot.ownershipType || 'private_person');
                                    setNewOwnerBusinessDocId(selectedPlot.ownerBusinessDocId || '');
                                    setNewOwnerGroupLabel(selectedPlot.ownerGroupLabel || '');
                                    setMinX(selectedPlot.minX);
                                    setMaxX(Math.min(selectedPlot.maxX, selectedPlot.minX + u.flatWidth - 1));
                                    setMinYLevel(u.minY);
                                    setMaxYLevel(u.maxY);
                                    setMinZ(selectedPlot.minZ);
                                    setMaxZ(Math.min(selectedPlot.maxZ, selectedPlot.minZ + u.flatLength - 1));
                                    const boxBlocks = computeBoxBlockCount(
                                      selectedPlot.minX,
                                      Math.min(selectedPlot.maxX, selectedPlot.minX + u.flatWidth - 1),
                                      u.minY,
                                      u.maxY,
                                      selectedPlot.minZ,
                                      Math.min(selectedPlot.maxZ, selectedPlot.minZ + u.flatLength - 1)
                                    );
                                    setPriceMode('per_block');
                                    setDefaultRateIon(flatRate);
                                    setRateInput(String(flatRate));
                                    setTotalPriceInput(String(roundIonPrice(flatRate * boxBlocks)));
                                    setShowNew(true);
                                    setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
                                  }}
                                  className="px-1.5 py-0.5 text-[9px] font-sans font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer shrink-0"
                                >
                                  Buy / Claim
                                </button>
                              ) : (
                                <span className="text-emerald-700 font-semibold">Available</span>
                              )}
                            </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Legal Ownership Summary Banner (Shows Business Name for Shop Plots — NEVER owner's personal name) */}
              <div className="border border-slate-200 rounded-lg px-3.5 py-2.5 bg-slate-50/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2 py-0.5 text-[11px] font-semibold rounded border ${
                      OWNERSHIP_KIND_BADGE_CLASSES[resolvePlotOwnershipKind(selectedPlot)]
                    }`}
                  >
                    {OWNERSHIP_KIND_LABELS[resolvePlotOwnershipKind(selectedPlot)]}
                  </span>
                  <span className="font-semibold text-slate-900">
                    Registered Owner: {getOwnershipDisplayLabel(selectedPlot, citizens)}
                  </span>
                </div>
                {resolvePlotOwnershipKind(selectedPlot) === 'private_business' && (
                  <span className="text-[11px] text-violet-900 font-medium">
                    Asset of Business — transfers automatically if business is transferred
                  </span>
                )}
              </div>

              {/* Stacked Vertical Ownership Cross-Section at Footprint */}
              <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/70 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                    <Layers className="w-4 h-4 text-indigo-700" />
                    <span>
                      Vertical Stack Cross-Section ({stackedPeers.length}{' '}
                      {stackedPeers.length === 1 ? 'deed' : 'stacked deeds'} on footprint X[{selectedPlot.minX}..{selectedPlot.maxX}] Z[{selectedPlot.minZ}..{selectedPlot.maxZ}])
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500">
                    Highest Y on top
                  </span>
                </div>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md bg-white overflow-hidden">
                  {stackedPeers.map((layer) => {
                    const isCurrent = layer.id === selectedPlot.id;
                    const layerOwner = citizens.find((c) => c.docId === layer.citizenDocId);
                    return (
                      <button
                        key={layer.id}
                        type="button"
                        onClick={() => {
                          setSelectedPlotId(layer.id);
                          setSelectedY(layer.minY);
                          setSelectedBlockIdx(null);
                        }}
                        className={`w-full px-3 py-2 text-left flex flex-wrap items-center justify-between gap-2 text-xs transition-colors cursor-pointer ${
                          isCurrent ? 'bg-indigo-50/90' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0 flex items-center gap-2.5">
                          <span
                            className={`px-2 py-0.5 rounded font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                              isCurrent
                                ? 'bg-indigo-700 text-white'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            Y[{layer.minY}..{layer.maxY}]
                          </span>
                          <div className="min-w-0">
                            <p className="font-medium text-slate-900 truncate">
                              {layer.stackLabel ? `${layer.stackLabel} — ` : ''}
                              {layer.name}
                            </p>
                            <p className="text-[11px] font-mono text-slate-500 truncate">
                              {layer.docId} · Owner {layer.citizenDocId}
                              {layerOwner ? ` (${layerOwner.username})` : ''}
                            </p>
                          </div>
                        </div>
                        <DualCurrencyDisplay compact ion={layer.totalIon} emrPerIon={emrPerIon} />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Agent Access Code Unlock Banner for external CZ plot edits */}
              {!readOnly && !scopedCitizenDocId && operatorSession?.type === 'agent' && selectedPlotAgentAccess.needsCode && selectedPlotOwner && (
                <div
                  className={`rounded-lg border p-3 text-xs space-y-2 ${
                    selectedPlotAgentAccess.allowed
                      ? 'border-emerald-200 bg-emerald-50/70'
                      : 'border-amber-300 bg-amber-50/80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-amber-700" />
                      Owner Fixed Agent Access Code ({selectedPlot.citizenDocId})
                    </span>
                    <span className={`font-semibold ${selectedPlotAgentAccess.allowed ? 'text-emerald-700' : 'text-amber-800'}`}>
                      {selectedPlotAgentAccess.allowed ? 'Unlocked (Edit Only · No Delete/Transfer)' : 'Locked'}
                    </span>
                  </div>
                  <input
                    type="text"
                    value={editAgentCode}
                    onChange={(e) => setEditAgentCode(e.target.value.toUpperCase())}
                    placeholder="Enter owner's Fixed Agent Access Code (e.g. AAC-XXXX-XXX)"
                    autoComplete="off"
                    className="w-full px-3 py-1.5 font-mono text-xs uppercase bg-white border border-slate-300 rounded-md"
                  />
                  <div className="border-t border-slate-200/80 pt-2 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={editPermBusy}
                      onClick={async () => {
                        setEditPermBusy(true);
                        try {
                          await sendAgentAppCode(selectedPlotOwner);
                        } finally {
                          setEditPermBusy(false);
                        }
                      }}
                      className="px-2.5 py-1 text-[11px] font-semibold text-blue-800 bg-white border border-blue-300 rounded-md hover:bg-blue-50 disabled:opacity-50 cursor-pointer"
                    >
                      {bankRequests.some(
                        (r) =>
                          r.requestType === 'AgentAccess' &&
                          r.citizenDocId === selectedPlotOwner.docId &&
                          r.status === 'Pending' &&
                          (r.madeByMark || '').toLowerCase() === operatorSession.officialMark.toLowerCase()
                      )
                        ? 'Resend App Code'
                        : 'Send App Code'}
                    </button>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={editAppCode}
                      onChange={(e) => setEditAppCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="6-digit App Code"
                      autoComplete="off"
                      className="w-36 px-2.5 py-1 font-mono text-xs bg-white border border-slate-300 rounded-md"
                    />
                    <button
                      type="button"
                      disabled={editPermBusy || !editAgentCode.trim() || editAppCode.trim().length !== 6}
                      onClick={async () => {
                        setEditPermBusy(true);
                        try {
                          const res = await unlockPermanentAgentAccess(
                            selectedPlotOwner,
                            editAgentCode,
                            editAppCode
                          );
                          if (!res.ok) {
                            notify(res.error || 'Could not unlock permanent access.', 'error');
                          } else {
                            setEditAppCode('');
                          }
                        } finally {
                          setEditPermBusy(false);
                        }
                      }}
                      className="px-3 py-1 text-[11px] font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-40 cursor-pointer"
                    >
                      Unlock Permanent Access
                    </button>
                  </div>
                </div>
              )}

              {/* Selected single block info / rate override */}
              {selectedBlockIdx !== null && selectedPlot.blocks[selectedBlockIdx] && (
                <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs font-mono text-slate-700">
                    Selected Block:{' '}
                    <strong>
                      ({selectedPlot.blocks[selectedBlockIdx].x},{' '}
                      {selectedPlot.blocks[selectedBlockIdx].y},{' '}
                      {selectedPlot.blocks[selectedBlockIdx].z})
                    </strong>
                  </div>
                  {readOnly || scopedCitizenDocId ? (
                    <DualCurrencyDisplay
                      compact
                      ion={selectedPlot.blocks[selectedBlockIdx].rateIon}
                      emrPerIon={emrPerIon}
                    />
                  ) : (
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={0}
                        value={editRate}
                        onChange={(e) => setEditRate(e.target.value)}
                        className="w-24 px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                      />
                      <span className="text-xs font-mono text-slate-500">ION</span>
                      <button
                        type="button"
                        onClick={() => void handleSaveBlockRate()}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 cursor-pointer"
                      >
                        Update Rate
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Add single individual coordinate block */}
              {!effectiveReadOnly && !scopedCitizenDocId && (
                <form
                  onSubmit={(e) => void handleAddSingleBlock(e)}
                  className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end"
                >
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Block X</label>
                    <input type="number" value={singleX} onChange={(e) => setSingleX(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Block Y</label>
                    <input type="number" value={singleY} onChange={(e) => setSingleY(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Block Z</label>
                    <input type="number" value={singleZ} onChange={(e) => setSingleZ(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md" />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Rate (ION)</label>
                    <input type="number" min={0} value={singleRate} onChange={(e) => setSingleRate(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md" />
                  </div>
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-medium text-slate-900 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    + Add Coord
                  </button>
                </form>
              )}

              {/* Block-by-block coordinates table */}
              <div className="space-y-2.5">
                <FindBar
                  value={blockFind}
                  onChange={setBlockFind}
                  placeholder="Find coordinate (e.g. X:12, 10,64,20) or ION rate..."
                  matchCount={filteredSelectedBlocks.length}
                  totalCount={selectedPlot.blocks.length}
                  compact
                />
                <div className="max-h-72 overflow-y-auto overflow-x-auto border border-slate-200 rounded-lg">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50 sticky top-0 border-b border-slate-200">
                      <tr className="text-[11px] font-medium text-slate-500">
                        <th className="py-2 px-3">#</th>
                        <th className="py-2 px-3">Coordinate (X, Y, Z)</th>
                        <th className="py-2 px-3 text-right">Rate (Mat / EMR)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs font-mono tabular-nums">
                      {filteredSelectedBlocks.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="py-5 px-3 text-center font-sans text-slate-400">
                            No block coordinates match your filter.
                          </td>
                        </tr>
                      ) : (
                        filteredSelectedBlocks.map(({ block: b, originalIndex: i }) => (
                          <tr
                            key={`${b.x}_${b.y}_${b.z}_${i}`}
                            onClick={() => {
                              setSelectedBlockIdx(i);
                              setEditRate(String(b.rateIon));
                            }}
                            className={`cursor-pointer hover:bg-slate-50 ${
                              selectedBlockIdx === i ? 'bg-blue-50/70' : ''
                            }`}
                          >
                            <td className="py-2 px-3 text-slate-400">{i + 1}</td>
                            <td className="py-2 px-3 text-slate-900">
                              X:{b.x} · Y:{b.y} · Z:{b.z}
                            </td>
                            <td className="py-2 px-3 text-right">
                              <DualCurrencyDisplay compact ion={b.rateIon} emrPerIon={emrPerIon} />
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
              Select a plot deed on the left to inspect every purchased block coordinate.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
