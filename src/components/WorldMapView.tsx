import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Anchor,
  ArrowLeftRight,
  Ban,
  Briefcase,
  Building2,
  Camera,
  Check,
  Compass,
  Copy,
  Crop,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Flag,
  HelpCircle,
  Home,
  Landmark,
  Layers,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  Navigation,
  Pencil,
  Plus,
  RefreshCw,
  Route,
  Save,
  Scissors,
  Search,
  Share2,
  Shield,
  Sparkles,
  Store,
  Trash2,
  Undo2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { generateDocId } from '../lib/currency';
import {
  boxMatchesPinInfo,
  chunkToPinCode,
  coordsToPinCode,
  deriveBoxPinInfo,
  parseChunkPinCode,
} from '../lib/chunkPinCode';
import {
  computeOptimalCropBox,
  cropOverheadScreenshot,
  detectMaxChunkGridFromPhoto,
  loadHtmlImage,
  ScreenshotCropMode,
  sliceCroppedImageIntoChunkTiles,
  sliceSmartMaxChunksFromPhoto,
  splitOverlappingMultiChunkOverlay,
} from '../lib/chunkImageProcessor';
import {
  chunkBounds,
  computeOverheadCameraPlan,
  computeRegionHeightAllowance,
  DEFAULT_CAMERA_YAW_DEG,
  DEFAULT_FIXED_CAMERA_Y,
  deleteMapOverlay,
  loadLocalWorldSeedConfig,
  loadMapOverlays,
  MapOverlayImage,
  saveLocalWorldSeedConfig,
  saveMapOverlay,
  worldToChunk,
} from '../lib/mapStorage';
import {
  analyzeChunkNaturalTerrain,
  BEDROCK_1_21_50_VERSION_ID,
  getVersionPreset,
  LATEST_BEDROCK_SEEDS,
  LATEST_BEDROCK_VERSION_ID,
  renderGrassChunkBandToDataUrl,
  renderSeedChunkBandToDataUrl,
  WORLD_VERSION_PRESETS,
} from '../lib/seedTerrain';
import {
  compileRenderFrontier,
  resolveChunkRenderContext,
  toggleChunkInNonRenderList,
} from '../lib/terrainRenderState';
import { MapFeature, MapFeatureKind, MapPoint3D, Plot, PlotAddressCategory, PlotType } from '../types/civic';
import { McworldParseResult, parseMcworldOrZipFile } from '../lib/mcworldParser';
import {
  BorderOffsetAxis,
  computeBoundsFromPoints,
  computePolygonCentroid,
  formatPointsText3D,
  generateClosedBorderFromEdge,
  isClosedPolygonPoints,
  parsePointsText3D,
} from '../lib/mapBorderTools';
import { ChunkSelectorPreview } from './ChunkSelectorPreview';
import { CascadingLocationFields, QuickAddSubParcelHint } from './CascadingLocationFields';
import {
  buildChunkPhotosJsonBlob,
  buildChunkPhotosZipBlob,
  ChunkImportMergeMode,
  mergeImportedChunkOverlays,
  parseChunkPhotosImportFile,
  shareChunkPhotosBundle,
  triggerBlobDownload,
} from '../lib/chunkPhotoShare';

type EditorMenuGroup = 'road' | 'plot' | 'store' | 'housing' | 'zone';

type KindFilterOption =
  | MapFeatureKind
  | 'ALL'
  | 'GROUP_STORES'
  | 'GROUP_PLOTS'
  | 'GROUP_ROADS'
  | 'GROUP_DISTRICTS'
  | 'GROUP_HOUSING';

function matchesKindFilter(kind: MapFeatureKind, filter: KindFilterOption): boolean {
  if (filter === 'ALL') return true;
  if (filter === 'GROUP_STORES') {
    return kind === 'store' || kind === 'bank' || kind === 'agent_shop' || kind === 'gov_office';
  }
  if (filter === 'GROUP_PLOTS') {
    return (
      kind === 'ready_to_claim_plot' ||
      kind === 'ready_house_plot' ||
      kind === 'ready_apt_building_plot' ||
      kind === 'ready_commercial_plot' ||
      kind === 'ready_office_plot' ||
      kind === 'claimable_port' ||
      kind === 'taken_plot' ||
      kind === 'gov_land' ||
      kind === 'private_land'
    );
  }
  if (filter === 'GROUP_ROADS') {
    return kind === 'road' || kind === 'highway';
  }
  if (filter === 'GROUP_DISTRICTS') {
    return kind === 'district' || kind === 'section' || kind === 'city_boundary';
  }
  if (filter === 'GROUP_HOUSING') {
    return (
      kind === 'housing_area' ||
      kind === 'apartment' ||
      kind === 'office_building' ||
      kind === 'address' ||
      kind === 'ready_house_plot' ||
      kind === 'ready_apt_building_plot'
    );
  }
  return kind === filter;
}

function kindToMenuGroup(kind: MapFeatureKind): EditorMenuGroup {
  if (kind === 'highway' || kind === 'road') return 'road';
  if (
    kind === 'ready_to_claim_plot' ||
    kind === 'ready_house_plot' ||
    kind === 'ready_apt_building_plot' ||
    kind === 'ready_commercial_plot' ||
    kind === 'ready_office_plot' ||
    kind === 'claimable_port' ||
    kind === 'taken_plot' ||
    kind === 'gov_land' ||
    kind === 'private_land'
  ) {
    return 'plot';
  }
  if (kind === 'store' || kind === 'bank' || kind === 'agent_shop' || kind === 'gov_office') {
    return 'store';
  }
  if (
    kind === 'housing_area' ||
    kind === 'apartment' ||
    kind === 'office_building' ||
    kind === 'address'
  ) {
    return 'housing';
  }
  return 'zone';
}

interface KindMeta {
  kind: MapFeatureKind;
  label: string;
  shortLabel: string;
  fill: string;
  stroke: string;
  text: string;
  badgeClass: string;
  dashed?: boolean;
}

export const MAP_KIND_META: Record<MapFeatureKind, KindMeta> = {
  district: {
    kind: 'district',
    label: 'District / Neighborhood',
    shortLabel: 'District',
    fill: 'rgba(37, 99, 235, 0.05)',
    stroke: '#2563eb',
    text: '#1e40af',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
    dashed: true,
  },
  section: {
    kind: 'section',
    label: 'Section / Subdivision',
    shortLabel: 'Section',
    fill: 'rgba(8, 145, 178, 0.07)',
    stroke: '#0891b2',
    text: '#155e75',
    badgeClass: 'bg-cyan-50 text-cyan-800 border-cyan-200',
    dashed: true,
  },
  store: {
    kind: 'store',
    label: 'Store / Shop / Business',
    shortLabel: 'Store',
    fill: 'rgba(225, 29, 72, 0.16)',
    stroke: '#e11d48',
    text: '#9f1239',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
  },
  bank: {
    kind: 'bank',
    label: 'Bank / Civic Bank Branch',
    shortLabel: 'Bank',
    fill: 'rgba(5, 150, 105, 0.22)',
    stroke: '#047857',
    text: '#064e3b',
    badgeClass: 'bg-emerald-50 text-emerald-900 border-emerald-300',
  },
  agent_shop: {
    kind: 'agent_shop',
    label: 'Agent Shop (Official Broker)',
    shortLabel: 'Agent Shop',
    fill: 'rgba(147, 51, 234, 0.18)',
    stroke: '#7e22ce',
    text: '#581c87',
    badgeClass: 'bg-purple-50 text-purple-900 border-purple-300',
  },
  gov_office: {
    kind: 'gov_office',
    label: 'Government Office / Building',
    shortLabel: 'Gov Office',
    fill: 'rgba(37, 99, 235, 0.22)',
    stroke: '#1d4ed8',
    text: '#1e3a8a',
    badgeClass: 'bg-blue-50 text-blue-900 border-blue-300',
  },
  housing_area: {
    kind: 'housing_area',
    label: 'Housing Area / Estate',
    shortLabel: 'Housing',
    fill: 'rgba(22, 163, 74, 0.10)',
    stroke: '#16a34a',
    text: '#166534',
    badgeClass: 'bg-green-50 text-green-800 border-green-200',
  },
  apartment: {
    kind: 'apartment',
    label: 'Apartment Complex / Tower',
    shortLabel: 'Apartment',
    fill: 'rgba(234, 88, 12, 0.14)',
    stroke: '#c2410c',
    text: '#7c2d12',
    badgeClass: 'bg-orange-50 text-orange-800 border-orange-200',
  },
  office_building: {
    kind: 'office_building',
    label: 'Office Building / Complex',
    shortLabel: 'Office Bldg',
    fill: 'rgba(67, 56, 202, 0.16)',
    stroke: '#4338ca',
    text: '#312e81',
    badgeClass: 'bg-indigo-50 text-indigo-900 border-indigo-300',
  },
  address: {
    kind: 'address',
    label: 'Street Address / Unit Pin',
    shortLabel: 'Address',
    fill: 'rgba(51, 65, 85, 0.14)',
    stroke: '#334155',
    text: '#0f172a',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
  },
  highway: {
    kind: 'highway',
    label: 'Highway Corridor',
    shortLabel: 'Highway',
    fill: 'rgba(30, 41, 59, 0.20)',
    stroke: '#1e293b',
    text: '#0f172a',
    badgeClass: 'bg-slate-800 text-white border-slate-900',
  },
  road: {
    kind: 'road',
    label: 'Local Road / Street',
    shortLabel: 'Road',
    fill: 'rgba(180, 83, 9, 0.16)',
    stroke: '#b45309',
    text: '#78350f',
    badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
  },
  no_info: {
    kind: 'no_info',
    label: 'No-Info / Uncharted Zone',
    shortLabel: 'No Info',
    fill: 'rgba(148, 163, 184, 0.16)',
    stroke: '#64748b',
    text: '#475569',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
    dashed: true,
  },
  ready_to_claim_plot: {
    kind: 'ready_to_claim_plot',
    label: 'Ready-to-Claim Plot',
    shortLabel: 'Ready Plot',
    fill: 'rgba(16, 185, 129, 0.18)',
    stroke: '#059669',
    text: '#065f46',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  },
  ready_house_plot: {
    kind: 'ready_house_plot',
    label: 'Ready-to-Claim House Plot',
    shortLabel: 'Ready House',
    fill: 'rgba(34, 197, 94, 0.22)',
    stroke: '#15803d',
    text: '#14532d',
    badgeClass: 'bg-green-50 text-green-900 border-green-300',
  },
  ready_apt_building_plot: {
    kind: 'ready_apt_building_plot',
    label: 'Ready-to-Claim Apt / Building Plot',
    shortLabel: 'Ready Apt/Bldg',
    fill: 'rgba(249, 115, 22, 0.20)',
    stroke: '#ea580c',
    text: '#7c2d12',
    badgeClass: 'bg-orange-50 text-orange-900 border-orange-300',
  },
  ready_commercial_plot: {
    kind: 'ready_commercial_plot',
    label: 'Ready-to-Claim Commercial / Section Sub-Lot',
    shortLabel: 'Ready Commercial',
    fill: 'rgba(217, 70, 239, 0.18)',
    stroke: '#a21caf',
    text: '#701a75',
    badgeClass: 'bg-fuchsia-50 text-fuchsia-900 border-fuchsia-300',
  },
  ready_office_plot: {
    kind: 'ready_office_plot',
    label: 'Ready-to-Claim Office / Complex Plot',
    shortLabel: 'Ready Office',
    fill: 'rgba(79, 70, 229, 0.18)',
    stroke: '#4338ca',
    text: '#312e81',
    badgeClass: 'bg-indigo-50 text-indigo-900 border-indigo-300',
  },
  claimable_port: {
    kind: 'claimable_port',
    label: 'Claimable Port / Dock',
    shortLabel: 'Port',
    fill: 'rgba(14, 165, 233, 0.20)',
    stroke: '#0284c7',
    text: '#075985',
    badgeClass: 'bg-sky-50 text-sky-800 border-sky-300',
  },
  taken_plot: {
    kind: 'taken_plot',
    label: 'Taken / Claimed Plot',
    shortLabel: 'Taken Plot',
    fill: 'rgba(245, 158, 11, 0.18)',
    stroke: '#d97706',
    text: '#92400e',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-300',
  },
  gov_land: {
    kind: 'gov_land',
    label: 'Government-Owned Land',
    shortLabel: 'Gov Land',
    fill: 'rgba(29, 78, 216, 0.18)',
    stroke: '#1d4ed8',
    text: '#1e3a8a',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-300',
  },
  private_land: {
    kind: 'private_land',
    label: 'Private-Owned Land',
    shortLabel: 'Private',
    fill: 'rgba(124, 58, 237, 0.16)',
    stroke: '#7c3aed',
    text: '#5b21b6',
    badgeClass: 'bg-violet-50 text-violet-900 border-violet-300',
  },
  border: {
    kind: 'border',
    label: 'National / Border Line',
    shortLabel: 'Border',
    fill: 'rgba(220, 38, 38, 0.10)',
    stroke: '#dc2626',
    text: '#991b1b',
    badgeClass: 'bg-red-50 text-red-800 border-red-300',
    dashed: true,
  },
  checkpoint: {
    kind: 'checkpoint',
    label: 'Checkpoint / Toll Gate',
    shortLabel: 'Checkpoint',
    fill: 'rgba(234, 88, 12, 0.24)',
    stroke: '#ea580c',
    text: '#9a3412',
    badgeClass: 'bg-orange-50 text-orange-900 border-orange-300',
  },
  city_boundary: {
    kind: 'city_boundary',
    label: 'City / Area Boundary',
    shortLabel: 'Area Bound',
    fill: 'rgba(99, 102, 241, 0.08)',
    stroke: '#4f46e5',
    text: '#3730a3',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-300',
    dashed: true,
  },
  landmark: {
    kind: 'landmark',
    label: 'Landmark / Plaza',
    shortLabel: 'Landmark',
    fill: 'rgba(13, 148, 136, 0.18)',
    stroke: '#0d9488',
    text: '#115e59',
    badgeClass: 'bg-teal-50 text-teal-800 border-teal-300',
  },
  building: {
    kind: 'building',
    label: 'Civic Building / Facility',
    shortLabel: 'Building',
    fill: 'rgba(51, 65, 85, 0.18)',
    stroke: '#334155',
    text: '#1e293b',
    badgeClass: 'bg-slate-100 text-slate-800 border-slate-300',
  },
  non_render: {
    kind: 'non_render',
    label: 'Non-Render Terrain Cutoff',
    shortLabel: 'Non-Render',
    fill: 'rgba(220, 38, 38, 0.14)',
    stroke: '#dc2626',
    text: '#991b1b',
    badgeClass: 'bg-red-50 text-red-800 border-red-300',
    dashed: true,
  },
  under_render: {
    kind: 'under_render',
    label: 'Under Render (Latest Client Seed)',
    shortLabel: 'Under Render',
    fill: 'rgba(79, 70, 229, 0.14)',
    stroke: '#4f46e5',
    text: '#3730a3',
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-300',
    dashed: true,
  },
};

function kindIcon(kind: MapFeatureKind) {
  switch (kind) {
    case 'store':
      return Store;
    case 'bank':
      return Landmark;
    case 'agent_shop':
      return Briefcase;
    case 'gov_office':
      return Landmark;
    case 'housing_area':
    case 'apartment':
    case 'ready_house_plot':
      return Home;
    case 'ready_apt_building_plot':
    case 'office_building':
    case 'ready_office_plot':
      return Building2;
    case 'ready_commercial_plot':
      return Briefcase;
    case 'address':
      return MapPin;
    case 'highway':
    case 'road':
      return Route;
    case 'claimable_port':
      return Anchor;
    case 'gov_land':
      return Landmark;
    case 'checkpoint':
      return Flag;
    case 'building':
      return Building2;
    case 'no_info':
      return HelpCircle;
    case 'non_render':
      return Ban;
    case 'under_render':
      return Layers;
    case 'border':
    case 'city_boundary':
    case 'district':
    case 'section':
      return Compass;
    default:
      return Shield;
  }
}

function parseTwoCornerPaste(raw: string): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
} | null {
  const nums = raw.match(/-?\d+(?:\.\d+)?/g);
  if (!nums || nums.length < 6) return null;
  const x1 = Math.round(Number(nums[0]));
  const y1 = Math.round(Number(nums[1]));
  const z1 = Math.round(Number(nums[2]));
  const x2 = Math.round(Number(nums[3]));
  const y2 = Math.round(Number(nums[4]));
  const z2 = Math.round(Number(nums[5]));
  return {
    minX: Math.min(x1, x2),
    maxX: Math.max(x1, x2),
    minY: Math.min(y1, y2),
    maxY: Math.max(y1, y2),
    minZ: Math.min(z1, z2),
    maxZ: Math.max(z1, z2),
  };
}

type SelectedItem =
  | { source: 'feature'; item: MapFeature }
  | { source: 'plot'; item: Plot }
  | null;

export interface MapClaimSeed {
  name: string;
  areaCode: string;
  minX: number;
  maxX: number;
  yLevel: number;
  maxYLevel?: number;
  minZ: number;
  maxZ: number;
  defaultRateIon?: number;
  plotType?: PlotType;
  addressCategory?: PlotAddressCategory;
  districtName?: string;
  sectionName?: string;
  roadName?: string;
  streetAddress?: string;
  addressLine?: string;
  buildingName?: string;
  stackLabel?: string;
}

export interface WorldMapViewProps {
  canEdit?: boolean;
  embedded?: boolean;
  selectedPlotId?: string | null;
  onSelectPlot?: (plot: Plot) => void;
  onClaimAreaFromMap?: (seed: MapClaimSeed) => void;
}

type DirectoryTab = 'all' | 'stores' | 'districts' | 'roads' | 'housing';

export function WorldMapView({
  canEdit = false,
  embedded = false,
  selectedPlotId,
  onSelectPlot,
  onClaimAreaFromMap,
}: WorldMapViewProps) {
  const {
    registry,
    updateRegistrySettings,
    mapFeatures,
    plots,
    territories,
    highways,
    merchants,
    shops,
    buildings,
    branches,
    activeCitizen,
    upsertDoc,
    removeDoc,
    operatorSession,
    notify,
  } = useCivic();

  const seedViewDisabledForEveryone = Boolean(registry?.disableSeedViewForEveryone);

  const ownedMerchants = useMemo(
    () =>
      activeCitizen
        ? merchants.filter((m) => m.citizenDocId === activeCitizen.docId)
        : [],
    [activeCitizen, merchants]
  );

  const ownedMerchantDocIds = useMemo(
    () => new Set(ownedMerchants.map((m) => m.docId)),
    [ownedMerchants]
  );

  const isOwnedStoreFeature = useCallback(
    (mf: MapFeature) => {
      if (canEdit) return true;
      if (!activeCitizen || mf.kind !== 'store') return false;
      if (mf.ownerCitizenDocId === activeCitizen.docId) return true;
      if (mf.merchantDocId && ownedMerchantDocIds.has(mf.merchantDocId)) return true;
      return false;
    },
    [canEdit, activeCitizen, ownedMerchantDocIds]
  );

  const unpinnedOwnedMerchants = useMemo(
    () =>
      ownedMerchants.filter(
        (mr) =>
          !mapFeatures.some(
            (mf) => mf.kind === 'store' && mf.merchantDocId === mr.docId
          )
      ),
    [ownedMerchants, mapFeatures]
  );

  const isCitizenShopOwner = !canEdit && ownedMerchants.length > 0;

  const initialSeedCfg = useMemo(() => loadLocalWorldSeedConfig(), []);
  const [worldSeed, setWorldSeed] = useState<string>(
    () => registry?.worldSeed || initialSeedCfg.seed
  );
  const [worldVersion, setWorldVersion] = useState<string>(
    () => registry?.worldVersion || initialSeedCfg.versionId
  );
  const [clientSelectedVersion, setClientSelectedVersion] = useState<string>(
    () => initialSeedCfg.clientSelectedVersion || LATEST_BEDROCK_VERSION_ID
  );
  const [clientSelectedSeed, setClientSelectedSeed] = useState<string>(
    () => initialSeedCfg.clientSelectedSeed || ''
  );
  const [useClientLatestForUnderRender, setUseClientLatestForUnderRender] = useState<boolean>(
    () => initialSeedCfg.useClientLatestForUnderRender
  );
  const [nonRenderCutoffChunks, setNonRenderCutoffChunks] = useState<number | null>(() => {
    if (registry?.nonRenderCutoffChunks !== undefined) {
      return registry.nonRenderCutoffChunks >= 0 ? registry.nonRenderCutoffChunks : null;
    }
    return initialSeedCfg.nonRenderCutoffChunks;
  });
  const [nonRenderChunkKeys, setNonRenderChunkKeys] = useState<string[]>(
    () => registry?.nonRenderChunkKeys || initialSeedCfg.nonRenderChunkKeys || []
  );
  const [renderOriginChunkX, setRenderOriginChunkX] = useState<number>(
    () => registry?.renderOriginChunkX ?? initialSeedCfg.renderOriginChunkX ?? 0
  );
  const [renderOriginChunkZ, setRenderOriginChunkZ] = useState<number>(
    () => registry?.renderOriginChunkZ ?? initialSeedCfg.renderOriginChunkZ ?? 0
  );
  const [savingSeedCfg, setSavingSeedCfg] = useState(false);

  const [overlays, setOverlays] = useState<MapOverlayImage[]>([]);
  const [selected, setSelected] = useState<SelectedItem>(null);
  const [mcworldPreviewMeta, setMcworldPreviewMeta] = useState<McworldParseResult | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<KindFilterOption>('ALL');
  const [directoryTab, setDirectoryTab] = useState<DirectoryTab>('all');
  const [showSeedBaseLayer, setShowSeedBaseLayer] = useState(true);
  const [showFeaturesLayer, setShowFeaturesLayer] = useState(true);
  const [showPlotsLayer, setShowPlotsLayer] = useState(true);
  const [showOverlaysLayer, setShowOverlaysLayer] = useState(true);
  const [showChunkGrid, setShowChunkGrid] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [viewMode, setViewMode] = useState<'studio' | 'map_only'>('studio');
  const [isFullView, setIsFullView] = useState(false);
  const [togglingSeedGlobal, setTogglingSeedGlobal] = useState(false);

  // Pan & Zoom state (world units in SVG coordinates, 1 world block = 1 SVG unit)
  const [zoom, setZoom] = useState<number>(3.5); // pixels per world block
  const [centerWorld, setCenterWorld] = useState<{ x: number; z: number }>({ x: 0, z: 0 });
  const [hoverCoords, setHoverCoords] = useState<{ x: number; z: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragOriginRef = useRef<{ clientX: number; clientY: number; cx: number; cz: number } | null>(
    null
  );
  const movedDuringDragRef = useRef(false);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 820, height: 520 });

  // Add / Edit Map Feature & Google-Maps Place form
  const [showEditor, setShowEditor] = useState(false);
  const [editingFeatureId, setEditingFeatureId] = useState<string | null>(null);
  const [quickCoordPaste, setQuickCoordPaste] = useState('');
  const [fKind, setFKind] = useState<MapFeatureKind>('highway');
  const [fName, setFName] = useState('');
  const [fAreaCode, setFAreaCode] = useState('MC-01');
  const [fDistrictName, setFDistrictName] = useState('');
  const [fSectionName, setFSectionName] = useState('');
  const [fRoadName, setFRoadName] = useState('');
  const [fStreetAddress, setFStreetAddress] = useState('');
  const [fStoreCategory, setFStoreCategory] = useState('');
  const [fBuildingOrComplex, setFBuildingOrComplex] = useState('');
  const [fFloorOrUnit, setFFloorOrUnit] = useState('');
  const [fMerchantDocId, setFMerchantDocId] = useState('');
  const [fStaffDocId, setFStaffDocId] = useState('');
  const [fBranchCode, setFBranchCode] = useState('');
  const [fPlotIncludeAddress, setFPlotIncludeAddress] = useState(false);
  const [fStatus, setFStatus] = useState('Mapped');
  const [fOwnerCz, setFOwnerCz] = useState('');
  const [fPriceIon, setFPriceIon] = useState('');
  const [fMinX, setFMinX] = useState('10');
  const [fMaxX, setFMaxX] = useState('15');
  const [fMinY, setFMinY] = useState('30');
  const [fMaxY, setFMaxY] = useState('80');
  const [fMinZ, setFMinZ] = useState('10');
  const [fMaxZ, setFMaxZ] = useState('20');
  const [fPointsText, setFPointsText] = useState('');
  const [fNotes, setFNotes] = useState('');
  const [savingFeature, setSavingFeature] = useState(false);

  // Per-type simplified editor menus + border offset & map multi-tool state
  const [editorMenuGroup, setEditorMenuGroup] = useState<EditorMenuGroup>('road');
  const [borderOffsetValue, setBorderOffsetValue] = useState<string>('-3');
  const [borderOffsetAxis, setBorderOffsetAxis] = useState<BorderOffsetAxis>('auto_left_right');
  const [borderYThickness, setBorderYThickness] = useState<string>('0');
  const [preOffsetPointsBackup, setPreOffsetPointsBackup] = useState<string | null>(null);
  const [showManualCoords, setShowManualCoords] = useState<boolean>(false);
  const [storeRadius, setStoreRadius] = useState<string>('3');
  const [mapToolMode, setMapToolMode] = useState<'none' | 'draw_poly' | 'pick_box' | 'pick_pin'>('none');
  const [drawToolY, setDrawToolY] = useState<string>('65');
  const [pickBoxCorner1, setPickBoxCorner1] = useState<{ x: number; z: number } | null>(null);

  // Chunk-Based Upload Map Copy modal/drawer state
  const [showUploadPanel, setShowUploadPanel] = useState<'none' | 'screenshot' | 'worldfile'>(
    'none'
  );
  const [selectedChunkX, setSelectedChunkX] = useState<number>(0);
  const [selectedChunkZ, setSelectedChunkZ] = useState<number>(0);
  const [chunkSpan, setChunkSpan] = useState<number>(2); // 1x1, 2x2, 4x4, 8x8 chunks
  const [useNaturalPeak, setUseNaturalPeak] = useState<boolean>(true);
  const [customTallestY, setCustomTallestY] = useState<string>('73');
  const [fixedCameraY, setFixedCameraY] = useState<number>(DEFAULT_FIXED_CAMERA_Y);
  const [useFixedCameraHeight, setUseFixedCameraHeight] = useState<boolean>(true);
  const [flightFovBoost, setFlightFovBoost] = useState<boolean>(false);
  const [shotLabel, setShotLabel] = useState('');
  const [shotFov, setShotFov] = useState('30');
  const [shotBusy, setShotBusy] = useState(false);
  const [replaceMatchingChunk, setReplaceMatchingChunk] = useState(true);
  const [f2CropMode, setF2CropMode] = useState<ScreenshotCropMode>('fov_exact');
  const [autoCutPerChunk, setAutoCutPerChunk] = useState<boolean>(true);
  const [smartMaxChunks, setSmartMaxChunks] = useState<boolean>(true);
  const [skipCropPreview, setSkipCropPreview] = useState<boolean>(false);
  const [pendingScreenshot, setPendingScreenshot] = useState<{
    dataUrl: string;
    srcWidth: number;
    srcHeight: number;
    fileName: string;
  } | null>(null);
  const [cropZoomMul, setCropZoomMul] = useState<number>(1);
  const [cropOffsetX, setCropOffsetX] = useState<number>(0);
  const [cropOffsetY, setCropOffsetY] = useState<number>(0);
  const [previewShowVectors, setPreviewShowVectors] = useState<boolean>(true);
  const [alignToolMode, setAlignToolMode] = useState<'none' | 'snap_1pt' | 'cal_2pt_a' | 'cal_2pt_b'>('none');
  const [alignAnchorKey, setAlignAnchorKey] = useState<string>('custom');
  const [alignTargetX, setAlignTargetX] = useState<string>('0');
  const [alignTargetZ, setAlignTargetZ] = useState<string>('0');
  const [calPtAImg, setCalPtAImg] = useState<{ px: number; py: number; wx: number; wz: number } | null>(null);
  const cropPreviewContainerRef = useRef<HTMLDivElement | null>(null);
  const cropDragStateRef = useRef<{
    startX: number;
    startY: number;
    baseOffX: number;
    baseOffY: number;
  } | null>(null);
  const [lastCaptureSummary, setLastCaptureSummary] = useState<string>('');
  const [worldfileImportPreview, setWorldfileImportPreview] = useState<
    Omit<MapFeature, 'id'>[]
  >([]);
  const [worldfileSummary, setWorldfileSummary] = useState<string>('');
  const [worldfileBusy, setWorldfileBusy] = useState(false);
  const [chunkShareBusy, setChunkShareBusy] = useState(false);
  const [chunkImportMode, setChunkImportMode] = useState<ChunkImportMergeMode>('replace_matching');

  // Close Full Map View cleanly on Escape key
  useEffect(() => {
    if (!isFullView) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullView(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullView]);

  useEffect(() => {
    void loadMapOverlays().then((list) => setOverlays(list));
  }, []);

  // Sync registry worldSeed/worldVersion and Non-Render frontier when loaded from Firestore
  useEffect(() => {
    if (registry?.worldSeed) {
      setWorldSeed(registry.worldSeed);
    }
    if (registry?.worldVersion) {
      setWorldVersion(registry.worldVersion);
    }
    if (registry?.nonRenderCutoffChunks !== undefined) {
      setNonRenderCutoffChunks(
        registry.nonRenderCutoffChunks >= 0 ? registry.nonRenderCutoffChunks : null
      );
    }
    if (registry?.nonRenderChunkKeys !== undefined) {
      setNonRenderChunkKeys(registry.nonRenderChunkKeys);
    }
    if (registry?.renderOriginChunkX !== undefined) {
      setRenderOriginChunkX(registry.renderOriginChunkX);
    }
    if (registry?.renderOriginChunkZ !== undefined) {
      setRenderOriginChunkZ(registry.renderOriginChunkZ);
    }
  }, [
    registry?.worldSeed,
    registry?.worldVersion,
    registry?.nonRenderCutoffChunks,
    registry?.nonRenderChunkKeys,
    registry?.renderOriginChunkX,
    registry?.renderOriginChunkZ,
  ]);

  // Persist local seed+version + Client Current Selection + Non-Render frontier config automatically
  useEffect(() => {
    const preset = getVersionPreset(worldVersion);
    saveLocalWorldSeedConfig({
      seed: worldSeed,
      versionId: preset.id,
      edition: preset.edition,
      clientSelectedVersion,
      clientSelectedSeed,
      useClientLatestForUnderRender,
      nonRenderCutoffChunks,
      nonRenderChunkKeys,
      renderOriginChunkX,
      renderOriginChunkZ,
    });
  }, [
    worldSeed,
    worldVersion,
    clientSelectedVersion,
    clientSelectedSeed,
    useClientLatestForUnderRender,
    nonRenderCutoffChunks,
    nonRenderChunkKeys,
    renderOriginChunkX,
    renderOriginChunkZ,
  ]);

  const compiledFrontier = useMemo(
    () =>
      compileRenderFrontier(
        worldSeed,
        worldVersion,
        {
          originChunkX: renderOriginChunkX,
          originChunkZ: renderOriginChunkZ,
          nonRenderCutoffChunks,
          nonRenderChunkKeys,
          clientSelectedVersion,
          clientSelectedSeed,
          useClientLatestForUnderRender,
        },
        mapFeatures
      ),
    [
      worldSeed,
      worldVersion,
      renderOriginChunkX,
      renderOriginChunkZ,
      nonRenderCutoffChunks,
      nonRenderChunkKeys,
      clientSelectedVersion,
      clientSelectedSeed,
      useClientLatestForUnderRender,
      mapFeatures,
    ]
  );

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(320, Math.round(entry.contentRect.width));
        const h = Math.max(360, Math.round(entry.contentRect.height));
        setViewportSize({ width: w, height: h });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const searchedPinTarget = useMemo(() => parseChunkPinCode(searchQuery), [searchQuery]);

  const filteredFeatures = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mapFeatures.filter((mf) => {
      if (!matchesKindFilter(mf.kind, kindFilter)) return false;
      if (!q) return true;
      if (searchedPinTarget && boxMatchesPinInfo(mf.minX, mf.maxX, mf.minZ, mf.maxZ, searchedPinTarget)) {
        return true;
      }
      const boxPin = deriveBoxPinInfo(mf.minX, mf.maxX, mf.minZ, mf.maxZ);
      return [
        mf.name,
        mf.docId,
        mf.areaCode || '',
        mf.pinCode || boxPin.primaryPin,
        boxPin.primaryPin,
        boxPin.formattedPrimaryPin,
        mf.districtName || '',
        mf.sectionName || '',
        mf.roadName || '',
        mf.streetAddress || '',
        mf.storeCategory || '',
        mf.buildingOrComplex || '',
        mf.floorOrUnit || '',
        mf.merchantDocId || '',
        mf.staffDocId || '',
        mf.ownerCitizenDocId || '',
        mf.notes || '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [mapFeatures, kindFilter, searchQuery, searchedPinTarget]);

  const filteredPlots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return plots.filter((pl) => {
      if (kindFilter !== 'ALL' && kindFilter !== 'taken_plot' && kindFilter !== 'GROUP_PLOTS') {
        return false;
      }
      if (!q) return true;
      if (searchedPinTarget && boxMatchesPinInfo(pl.minX, pl.maxX, pl.minZ, pl.maxZ, searchedPinTarget)) {
        return true;
      }
      const boxPin = deriveBoxPinInfo(pl.minX, pl.maxX, pl.minZ, pl.maxZ);
      return [
        pl.name,
        pl.docId,
        pl.citizenDocId,
        pl.areaCode,
        pl.plotType || '',
        pl.addressCategory || '',
        pl.districtName || '',
        pl.sectionName || '',
        pl.roadName || '',
        pl.streetAddress || '',
        pl.pinCode || boxPin.primaryPin,
        boxPin.primaryPin,
        boxPin.formattedPrimaryPin,
        pl.stackLabel || '',
        pl.buildingName || '',
        pl.addressLine || '',
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [plots, kindFilter, searchQuery, searchedPinTarget]);

  // Precompute vertical stacking peer map (plots overlapping same X-Z parcel at different Y levels)
  const stackedPlotPeersMap = useMemo(() => {
    const map = new Map<string, Plot[]>();
    for (const pl of plots) {
      const pMinX = Math.min(pl.minX, pl.maxX);
      const pMaxX = Math.max(pl.minX, pl.maxX);
      const pMinZ = Math.min(pl.minZ, pl.maxZ);
      const pMaxZ = Math.max(pl.minZ, pl.maxZ);
      const peers = plots
        .filter((other) => {
          const oMinX = Math.min(other.minX, other.maxX);
          const oMaxX = Math.max(other.minX, other.maxX);
          const oMinZ = Math.min(other.minZ, other.maxZ);
          const oMaxZ = Math.max(other.minZ, other.maxZ);
          return pMinX <= oMaxX && pMaxX >= oMinX && pMinZ <= oMaxZ && pMaxZ >= oMinZ;
        })
        .sort((a, b) => b.maxY - a.maxY || a.minY - b.minY);
      map.set(pl.id, peers);
    }
    return map;
  }, [plots]);

  // Resolve Google-Maps-style address & location breadcrumb (with automatic Chunk PIN Code) at any (X, Z)
  const resolveBreadcrumb = useCallback(
    (x: number, z: number) => {
      const hits = mapFeatures.filter((mf) => {
        const minX = Math.min(mf.minX, mf.maxX);
        const maxX = Math.max(mf.minX, mf.maxX);
        const minZ = Math.min(mf.minZ, mf.maxZ);
        const maxZ = Math.max(mf.minZ, mf.maxZ);
        return x >= minX && x <= maxX && z >= minZ && z <= maxZ;
      });
      const plotHits = plots.filter((pl) => {
        const minX = Math.min(pl.minX, pl.maxX);
        const maxX = Math.max(pl.minX, pl.maxX);
        const minZ = Math.min(pl.minZ, pl.maxZ);
        const maxZ = Math.max(pl.minZ, pl.maxZ);
        return x >= minX && x <= maxX && z >= minZ && z <= maxZ;
      });
      const area =
        hits.find((h) => h.kind === 'city_boundary')?.name ||
        hits.find((h) => h.areaCode)?.areaCode ||
        plotHits[0]?.areaCode;
      const district =
        hits.find((h) => h.kind === 'district')?.name ||
        hits.find((h) => h.districtName)?.districtName ||
        plotHits.find((p) => p.districtName)?.districtName;
      const section =
        hits.find((h) => h.kind === 'section')?.name ||
        hits.find((h) => h.sectionName)?.sectionName ||
        plotHits.find((p) => p.sectionName)?.sectionName;
      const road =
        hits.find((h) => h.kind === 'road' || h.kind === 'highway')?.name ||
        hits.find((h) => h.roadName)?.roadName ||
        plotHits.find((p) => p.roadName)?.roadName;
      const housing = hits.find(
        (h) => h.kind === 'housing_area' || h.kind === 'apartment' || h.kind === 'office_building'
      )?.name;
      const store = hits.find(
        (h) =>
          h.kind === 'store' ||
          h.kind === 'bank' ||
          h.kind === 'agent_shop' ||
          h.kind === 'gov_office'
      )?.name;
      const addr =
        hits.find((h) => h.kind === 'address')?.name ||
        hits.find((h) => h.streetAddress)?.streetAddress ||
        plotHits.find((p) => p.streetAddress || p.addressLine)?.streetAddress ||
        plotHits.find((p) => p.addressLine)?.addressLine;
      const chunkPin = coordsToPinCode(x, z);
      return {
        area,
        district,
        section,
        road,
        housing,
        store,
        addr,
        pinCode: chunkPin.pinCode,
        chunkX: chunkPin.chunkX,
        chunkZ: chunkPin.chunkZ,
        stackedPlotsCount: plotHits.length,
        parts: [addr, store, housing, road, section, district, area].filter(Boolean) as string[],
      };
    },
    [mapFeatures, plots]
  );

  const activeBreadcrumb = useMemo(() => {
    if (hoverCoords) return resolveBreadcrumb(hoverCoords.x, hoverCoords.z);
    if (selected?.source === 'feature') {
      return resolveBreadcrumb(
        Math.round((selected.item.minX + selected.item.maxX) / 2),
        Math.round((selected.item.minZ + selected.item.maxZ) / 2)
      );
    }
    if (selected?.source === 'plot') {
      return resolveBreadcrumb(
        Math.round((selected.item.minX + selected.item.maxX) / 2),
        Math.round((selected.item.minZ + selected.item.maxZ) / 2)
      );
    }
    return null;
  }, [hoverCoords, selected, resolveBreadcrumb]);

  const editorAutoPin = useMemo(
    () =>
      deriveBoxPinInfo(
        Number(fMinX) || 0,
        Number(fMaxX) || 0,
        Number(fMinZ) || 0,
        Number(fMaxZ) || 0
      ),
    [fMinX, fMaxX, fMinZ, fMaxZ]
  );

  const fitAllBounds = useCallback(() => {
    const boxes: { minX: number; maxX: number; minZ: number; maxZ: number }[] = [];
    for (const mf of mapFeatures) {
      boxes.push({
        minX: Math.min(mf.minX, mf.maxX),
        maxX: Math.max(mf.minX, mf.maxX),
        minZ: Math.min(mf.minZ, mf.maxZ),
        maxZ: Math.max(mf.minZ, mf.maxZ),
      });
    }
    for (const pl of plots) {
      boxes.push({
        minX: Math.min(pl.minX, pl.maxX),
        maxX: Math.max(pl.minX, pl.maxX),
        minZ: Math.min(pl.minZ, pl.maxZ),
        maxZ: Math.max(pl.minZ, pl.maxZ),
      });
    }
    for (const ov of overlays) {
      if (ov.visible) {
        boxes.push({
          minX: Math.min(ov.minX, ov.maxX),
          maxX: Math.max(ov.minX, ov.maxX),
          minZ: Math.min(ov.minZ, ov.maxZ),
          maxZ: Math.max(ov.minZ, ov.maxZ),
        });
      }
    }

    if (boxes.length === 0) {
      setCenterWorld({ x: 0, z: 0 });
      setZoom(3.5);
      return;
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const b of boxes) {
      if (b.minX < minX) minX = b.minX;
      if (b.maxX > maxX) maxX = b.maxX;
      if (b.minZ < minZ) minZ = b.minZ;
      if (b.maxZ > maxZ) maxZ = b.maxZ;
    }
    const spanX = Math.max(24, maxX - minX + 16);
    const spanZ = Math.max(24, maxZ - minZ + 16);
    const zFitX = (viewportSize.width * 0.86) / spanX;
    const zFitZ = (viewportSize.height * 0.86) / spanZ;
    const nextZoom = Math.min(24, Math.max(0.25, Math.min(zFitX, zFitZ)));
    setCenterWorld({ x: (minX + maxX) / 2, z: (minZ + maxZ) / 2 });
    setZoom(nextZoom);
  }, [mapFeatures, plots, overlays, viewportSize]);

  useEffect(() => {
    fitAllBounds();
    // Auto-fit once on initial data load if empty center
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapFeatures.length > 0 || plots.length > 0 || overlays.length > 0]);

  useEffect(() => {
    if (!selectedPlotId) return;
    const pl = plots.find((p) => p.id === selectedPlotId);
    if (pl) {
      setSelected({ source: 'plot', item: pl });
    }
  }, [selectedPlotId, plots]);

  const targetChunkBounds = useMemo(
    () => chunkBounds(selectedChunkX, selectedChunkZ, chunkSpan),
    [selectedChunkX, selectedChunkZ, chunkSpan]
  );

  const selectedChunkRenderCtx = useMemo(
    () => resolveChunkRenderContext(selectedChunkX, selectedChunkZ, compiledFrontier),
    [selectedChunkX, selectedChunkZ, compiledFrontier]
  );

  const chunkNaturalInfo = useMemo(
    () =>
      analyzeChunkNaturalTerrain(
        selectedChunkX,
        selectedChunkZ,
        chunkSpan,
        selectedChunkRenderCtx.seed,
        selectedChunkRenderCtx.versionId
      ),
    [selectedChunkX, selectedChunkZ, chunkSpan, selectedChunkRenderCtx]
  );

  const regionHeightAllowance = useMemo(
    () =>
      computeRegionHeightAllowance(
        seedViewDisabledForEveryone ? 73 : chunkNaturalInfo.naturalMedianY
      ),
    [seedViewDisabledForEveryone, chunkNaturalInfo.naturalMedianY]
  );

  // Detect Ground/Road Surface Y from already-mapped roads, stores, and plots near the capture region
  const nearbyFeatureYEstimate = useMemo(() => {
    const pad = 96;
    const minX = targetChunkBounds.minX - pad;
    const maxX = targetChunkBounds.maxX + pad;
    const minZ = targetChunkBounds.minZ - pad;
    const maxZ = targetChunkBounds.maxZ + pad;
    const samples: number[] = [];
    const labels: string[] = [];

    for (const mf of mapFeatures) {
      const fMinX = Math.min(mf.minX, mf.maxX);
      const fMaxX = Math.max(mf.minX, mf.maxX);
      const fMinZ = Math.min(mf.minZ, mf.maxZ);
      const fMaxZ = Math.max(mf.minZ, mf.maxZ);
      if (fMaxX < minX || fMinX > maxX || fMaxZ < minZ || fMinZ > maxZ) continue;
      const isSurfaceFeature =
        mf.kind === 'road' ||
        mf.kind === 'highway' ||
        mf.kind === 'store' ||
        mf.kind === 'bank' ||
        mf.kind === 'agent_shop' ||
        mf.kind === 'gov_office' ||
        mf.kind === 'office_building' ||
        mf.kind === 'address';
      if (!isSurfaceFeature) continue;

      let addedForMf = false;
      if (mf.points && mf.points.length > 0) {
        for (const pt of mf.points) {
          if (Number.isFinite(pt.y) && pt.y >= -64 && pt.y <= 320) {
            samples.push(Math.round(pt.y));
            addedForMf = true;
          }
        }
      }
      if (!addedForMf && Math.abs(mf.maxY - mf.minY) <= 40) {
        const yVal =
          mf.kind === 'road' || mf.kind === 'highway'
            ? Math.round((mf.minY + mf.maxY) / 2)
            : Math.round(mf.minY);
        if (Number.isFinite(yVal) && yVal >= -64 && yVal <= 320) {
          samples.push(yVal);
          addedForMf = true;
        }
      }
      if (addedForMf && mf.name && !labels.includes(mf.name)) {
        labels.push(mf.name);
      }
    }

    for (const pl of plots) {
      const pMinX = Math.min(pl.minX, pl.maxX);
      const pMaxX = Math.max(pl.minX, pl.maxX);
      const pMinZ = Math.min(pl.minZ, pl.maxZ);
      const pMaxZ = Math.max(pl.minZ, pl.maxZ);
      if (pMaxX < minX || pMinX > maxX || pMaxZ < minZ || pMinZ > maxZ) continue;
      if (Number.isFinite(pl.minY) && Math.abs(pl.maxY - pl.minY) <= 40) {
        samples.push(Math.round(pl.minY));
        if (pl.name && !labels.includes(pl.name)) {
          labels.push(pl.name);
        }
      }
    }

    if (samples.length === 0) return null;
    const sorted = [...samples].sort((a, b) => a - b);
    const medianY = sorted[Math.floor(sorted.length / 2)];
    const sampleLabel =
      labels.slice(0, 2).join(', ') + (labels.length > 2 ? ` +${labels.length - 2}` : '');
    return {
      medianY,
      sampleCount: samples.length,
      sampleLabel: sampleLabel || 'Mapped features',
    };
  }, [mapFeatures, plots, targetChunkBounds]);

  // Quick landmark coordinates from mapped features/plots for 1-Point Snap & 2-Point Calibration
  const cropLandmarkOptions = useMemo(() => {
    const cx = (targetChunkBounds.minX + targetChunkBounds.maxX + 1) / 2;
    const cz = (targetChunkBounds.minZ + targetChunkBounds.maxZ + 1) / 2;
    const items: Array<{ key: string; label: string; x: number; z: number; dist: number }> = [];

    for (const mf of mapFeatures) {
      const centroid =
        mf.points && mf.points.length >= 2
          ? computePolygonCentroid(mf.points)
          : {
              x: Math.round((mf.minX + mf.maxX) / 2),
              z: Math.round((mf.minZ + mf.maxZ) / 2),
            };
      const dist = Math.hypot(centroid.x - cx, centroid.z - cz);
      if (dist > 320) continue;
      items.push({
        key: `feat_center_${mf.id}`,
        label: `${mf.name} · Center (${centroid.x}, ${centroid.z})`,
        x: centroid.x,
        z: centroid.z,
        dist,
      });
      if (mf.points && mf.points.length >= 2) {
        const first = mf.points[0];
        const last = mf.points[mf.points.length - 1];
        items.push({
          key: `feat_start_${mf.id}`,
          label: `${mf.name} · Start (${first.x}, ${first.z})`,
          x: first.x,
          z: first.z,
          dist: Math.hypot(first.x - cx, first.z - cz),
        });
        if (last.x !== first.x || last.z !== first.z) {
          items.push({
            key: `feat_end_${mf.id}`,
            label: `${mf.name} · End (${last.x}, ${last.z})`,
            x: last.x,
            z: last.z,
            dist: Math.hypot(last.x - cx, last.z - cz),
          });
        }
        const midIdx = Math.floor(mf.points.length / 2);
        const mid = mf.points[midIdx];
        if (mid && (mid.x !== first.x || mid.z !== first.z) && (mid.x !== last.x || mid.z !== last.z)) {
          items.push({
            key: `feat_mid_${mf.id}`,
            label: `${mf.name} · Bend (${mid.x}, ${mid.z})`,
            x: mid.x,
            z: mid.z,
            dist: Math.hypot(mid.x - cx, mid.z - cz),
          });
        }
      }
    }

    for (const pl of plots) {
      const px = Math.round((pl.minX + pl.maxX) / 2);
      const pz = Math.round((pl.minZ + pl.maxZ) / 2);
      const dist = Math.hypot(px - cx, pz - cz);
      if (dist > 320) continue;
      items.push({
        key: `plot_${pl.id}`,
        label: `Plot ${pl.name || pl.docId} (${px}, ${pz})`,
        x: px,
        z: pz,
        dist,
      });
    }

    return items.sort((a, b) => a.dist - b.dist).slice(0, 40);
  }, [mapFeatures, plots, targetChunkBounds]);

  const effectiveTallestY = useNaturalPeak
    ? regionHeightAllowance.referencePlaneY
    : Math.round(Number(customTallestY) || regionHeightAllowance.referencePlaneY);

  const cameraPlan = useMemo(
    () =>
      computeOverheadCameraPlan(
        targetChunkBounds.minX,
        targetChunkBounds.maxX,
        targetChunkBounds.minZ,
        targetChunkBounds.maxZ,
        effectiveTallestY,
        Number(shotFov) || 30,
        {
          fixedCameraY: useFixedCameraHeight ? fixedCameraY : null,
          yawDeg: DEFAULT_CAMERA_YAW_DEG,
          fovScaleMultiplier: flightFovBoost ? 1.1 : 1,
        }
      ),
    [
      targetChunkBounds,
      effectiveTallestY,
      shotFov,
      useFixedCameraHeight,
      fixedCameraY,
      flightFovBoost,
    ]
  );

  const handleToggleNonRenderChunk = (cx: number, cz: number) => {
    const next = toggleChunkInNonRenderList(nonRenderChunkKeys, cx, cz);
    const added = next.length >= nonRenderChunkKeys.length && next.includes(`${Math.round(cx)},${Math.round(cz)}`);
    setNonRenderChunkKeys(next);
    notify(
      added
        ? `Marked Chunk (${cx}, ${cz}) as Non-Render — terrain outward past it is now Under Render (${getVersionPreset(clientSelectedVersion).id}).`
        : `Unmarked Chunk (${cx}, ${cz}) Non-Render frontier.`,
      'info'
    );
  };

  const handleSetCutoffFromChunk = (cx: number, cz: number) => {
    const dist = Math.max(
      Math.abs(Math.round(cx) - renderOriginChunkX),
      Math.abs(Math.round(cz) - renderOriginChunkZ)
    );
    setNonRenderCutoffChunks(dist);
    notify(
      `Non-Render frontier cutoff set to ${dist} chunks from (${renderOriginChunkX}, ${renderOriginChunkZ}) — anything past ${dist} chunks is now Under Render using Client Latest (${getVersionPreset(clientSelectedVersion).id}).`,
      'success'
    );
  };

  const handleToggleDisableSeedView = async () => {
    if (!canEdit || !registry || togglingSeedGlobal) return;
    const nextDisabled = !seedViewDisabledForEveryone;
    setTogglingSeedGlobal(true);
    try {
      await updateRegistrySettings({ disableSeedViewForEveryone: nextDisabled });
      if (nextDisabled) {
        setShowSeedBaseLayer(true);
      }
      notify(
        nextDisabled
          ? 'Seed View disabled for everyone — unphotographed areas now show pure green grass.'
          : 'Seed View re-enabled for everyone.',
        'success'
      );
    } finally {
      setTogglingSeedGlobal(false);
    }
  };

  const handleSaveSeedConfigToRegistry = async () => {
    if (!canEdit || !registry) {
      notify(
        'World Seed, Latest Client Selection & Non-Render Frontier saved locally for this browser.',
        'success'
      );
      return;
    }
    setSavingSeedCfg(true);
    try {
      const preset = getVersionPreset(worldVersion);
      await updateRegistrySettings({
        worldSeed: worldSeed.trim() || '0',
        worldVersion: preset.id,
        worldEdition: preset.edition,
        disableSeedViewForEveryone: seedViewDisabledForEveryone,
        nonRenderCutoffChunks: nonRenderCutoffChunks !== null ? nonRenderCutoffChunks : -1,
        nonRenderChunkKeys,
        renderOriginChunkX,
        renderOriginChunkZ,
      });
    } finally {
      setSavingSeedCfg(false);
    }
  };

  // Convert screen pixel offset to world coordinates
  const screenToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return { x: centerWorld.x, z: centerWorld.z };
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const wx = centerWorld.x + (px - rect.width / 2) / zoom;
      const wz = centerWorld.z + (py - rect.height / 2) / zoom;
      return { x: Math.round(wx), z: Math.round(wz) };
    },
    [centerWorld, zoom]
  );

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    setZoom((prev) => Math.min(48, Math.max(0.15, prev * factor)));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    setIsDragging(true);
    movedDuringDragRef.current = false;
    dragOriginRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      cx: centerWorld.x,
      cz: centerWorld.z,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    setHoverCoords(screenToWorld(e.clientX, e.clientY));
    if (!isDragging || !dragOriginRef.current) return;
    const dx = e.clientX - dragOriginRef.current.clientX;
    const dy = e.clientY - dragOriginRef.current.clientY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      movedDuringDragRef.current = true;
    }
    setCenterWorld({
      x: dragOriginRef.current.cx - dx / zoom,
      z: dragOriginRef.current.cz - dy / zoom,
    });
  };

  const handlePointerUp = () => {
    setIsDragging(false);
    dragOriginRef.current = null;
  };

  const focusBox = (minX: number, maxX: number, minZ: number, maxZ: number) => {
    const cx = (minX + maxX) / 2;
    const cz = (minZ + maxZ) / 2;
    const spanX = Math.max(12, Math.abs(maxX - minX) + 12);
    const spanZ = Math.max(12, Math.abs(maxZ - minZ) + 12);
    const targetZoom = Math.min(
      24,
      Math.max(0.5, Math.min((viewportSize.width * 0.72) / spanX, (viewportSize.height * 0.72) / spanZ))
    );
    setCenterWorld({ x: cx, z: cz });
    setZoom(targetZoom);
  };

  const openNewFeatureForm = (
    presetKind: MapFeatureKind = 'highway',
    prefill?: {
      name?: string;
      areaCode?: string;
      storeCategory?: string;
      merchantDocId?: string;
      staffDocId?: string;
      branchCode?: string;
      ownerCz?: string;
    }
  ) => {
    setEditingFeatureId(null);
    setFKind(presetKind);
    setEditorMenuGroup(kindToMenuGroup(presetKind));
    setFName(prefill?.name || '');
    setFAreaCode(prefill?.areaCode || territories.find((t) => t.kind === 'city')?.fullCode || 'MC-01');
    setFDistrictName('');
    setFSectionName('');
    setFRoadName('');
    setFStreetAddress('');
    setFStoreCategory(prefill?.storeCategory || '');
    setFBuildingOrComplex('');
    setFFloorOrUnit('');
    setFMerchantDocId(prefill?.merchantDocId || '');
    setFStaffDocId(prefill?.staffDocId || '');
    setFBranchCode(prefill?.branchCode || '');
    setFPlotIncludeAddress(false);
    setFStatus(
      presetKind === 'ready_to_claim_plot' ||
        presetKind === 'ready_house_plot' ||
        presetKind === 'ready_apt_building_plot' ||
        presetKind === 'ready_commercial_plot' ||
        presetKind === 'ready_office_plot' ||
        presetKind === 'claimable_port'
        ? 'Claimable'
        : presetKind === 'store' ||
          presetKind === 'bank' ||
          presetKind === 'agent_shop' ||
          presetKind === 'gov_office'
        ? 'Open Now'
        : 'Mapped'
    );
    setFOwnerCz(prefill?.ownerCz || '');
    setFPriceIon('');
    const cx = Math.round(centerWorld.x);
    const cz = Math.round(centerWorld.z);
    const radius =
      presetKind === 'district'
        ? 40
        : presetKind === 'section' || presetKind === 'housing_area'
        ? 20
        : presetKind === 'ready_house_plot' ||
          presetKind === 'ready_apt_building_plot' ||
          presetKind === 'ready_commercial_plot' ||
          presetKind === 'ready_office_plot'
        ? 4
        : presetKind === 'store' ||
          presetKind === 'bank' ||
          presetKind === 'agent_shop' ||
          presetKind === 'gov_office' ||
          presetKind === 'address'
        ? 3
        : 8;
    setFMinX(String(cx - radius));
    setFMaxX(String(cx + radius));
    setFMinY('64');
    setFMaxY('73');
    setFMinZ(String(cz - radius));
    setFMaxZ(String(cz + radius));
    setFPointsText('');
    setPreOffsetPointsBackup(null);
    setShowManualCoords(false);
    setMapToolMode('none');
    setPickBoxCorner1(null);
    setFNotes('');
    setQuickCoordPaste('');
    setShowEditor(true);
  };

  const openEditFeatureForm = (mf: MapFeature) => {
    setEditingFeatureId(mf.id);
    setFKind(mf.kind);
    setEditorMenuGroup(kindToMenuGroup(mf.kind));
    setFName(mf.name);
    setFAreaCode(mf.areaCode || 'MC-01');
    setFDistrictName(mf.districtName || '');
    setFSectionName(mf.sectionName || '');
    setFRoadName(mf.roadName || '');
    setFStreetAddress(mf.streetAddress || '');
    setFStoreCategory(mf.storeCategory || '');
    setFBuildingOrComplex(mf.buildingOrComplex || '');
    setFFloorOrUnit(mf.floorOrUnit || '');
    setFMerchantDocId(mf.merchantDocId || '');
    setFStaffDocId(mf.staffDocId || '');
    setFBranchCode(mf.branchCode || '');
    setFPlotIncludeAddress(
      Boolean(
        mf.districtName ||
          mf.sectionName ||
          mf.roadName ||
          mf.streetAddress ||
          mf.buildingOrComplex ||
          mf.floorOrUnit ||
          mf.storeCategory
      )
    );
    setFStatus(mf.status || 'Mapped');
    setFOwnerCz(mf.ownerCitizenDocId || '');
    setFPriceIon(mf.claimPriceIon !== undefined ? String(mf.claimPriceIon) : '');
    setFMinX(String(mf.minX));
    setFMaxX(String(mf.maxX));
    setFMinY(String(mf.minY));
    setFMaxY(String(mf.maxY));
    setFMinZ(String(mf.minZ));
    setFMaxZ(String(mf.maxZ));
    setFPointsText(
      (mf.points || []).map((p) => `${p.x}, ${p.y}, ${p.z}`).join('; ')
    );
    setPreOffsetPointsBackup(null);
    setShowManualCoords(false);
    setMapToolMode('none');
    setPickBoxCorner1(null);
    setFNotes(mf.notes || '');
    setQuickCoordPaste('');
    setShowEditor(true);
  };

  const applyPasteCoords = () => {
    const parsed = parseTwoCornerPaste(quickCoordPaste);
    if (!parsed) {
      notify('Enter 6 numbers such as: 15 30 20 to 10 80 10', 'error');
      return;
    }
    setFMinX(String(parsed.minX));
    setFMaxX(String(parsed.maxX));
    setFMinY(String(parsed.minY));
    setFMaxY(String(parsed.maxY));
    setFMinZ(String(parsed.minZ));
    setFMaxZ(String(parsed.maxZ));
    notify(
      `Applied 3D box (${parsed.minX}, ${parsed.minY}, ${parsed.minZ}) → (${parsed.maxX}, ${parsed.maxY}, ${parsed.maxZ})`,
      'success'
    );
  };

  const applyBoundsFromPointList = (pts: MapPoint3D[]) => {
    const b = computeBoundsFromPoints(pts);
    if (!b) return;
    setFMinX(String(b.minX));
    setFMaxX(String(b.maxX));
    setFMinY(String(b.minY));
    setFMaxY(String(b.maxY));
    setFMinZ(String(b.minZ));
    setFMaxZ(String(b.maxZ));
  };

  const handleGenerateBorderOffset = (overrideOffsetValue?: number) => {
    const sourceRaw = preOffsetPointsBackup ?? fPointsText;
    const edgePts = parsePointsText3D(sourceRaw, Number(drawToolY) || Number(fMinY) || 64);
    if (edgePts.length < 2) {
      notify('Draw or paste at least 2 points along one edge first (e.g. -6,123,43; ...; 38,116,74).', 'error');
      return;
    }
    const offsetVal =
      overrideOffsetValue !== undefined ? overrideOffsetValue : Number(borderOffsetValue);
    if (!Number.isFinite(offsetVal) || offsetVal === 0) {
      notify('Enter a non-zero offset width such as -3 (left) or +3 (right).', 'error');
      return;
    }
    if (!preOffsetPointsBackup) {
      setPreOffsetPointsBackup(formatPointsText3D(edgePts));
    }
    const closedPoly = generateClosedBorderFromEdge(
      edgePts,
      offsetVal,
      borderOffsetAxis,
      Number(borderYThickness) || 0
    );
    setFPointsText(formatPointsText3D(closedPoly));
    applyBoundsFromPointList(closedPoly);
    notify(
      `Built ${closedPoly.length}-point closed border with ${offsetVal > 0 ? `+${offsetVal}` : offsetVal} block offset.`,
      'success'
    );
  };

  const handleUndoBorderOffset = () => {
    if (!preOffsetPointsBackup) return;
    setFPointsText(preOffsetPointsBackup);
    applyBoundsFromPointList(parsePointsText3D(preOffsetPointsBackup, Number(drawToolY) || 64));
    setPreOffsetPointsBackup(null);
    notify('Restored original single-edge points.', 'info');
  };

  const handleLoadRoadOffsetExample = () => {
    const sampleEdge =
      '-6,123,43; -6,123,60; -6,124,60; -6,124,65; -2,124,65; -2,125,65; 4,125,65; 4,124,65; 15,124,65; 15,123,65; 19,123,65; 19,122,65; 29,122,65; 37,117,65; 38,116,65; 38,116,74';
    setPreOffsetPointsBackup(null);
    setFPointsText(sampleEdge);
    setBorderOffsetValue('-3');
    setBorderOffsetAxis('auto_left_right');
    applyBoundsFromPointList(parsePointsText3D(sampleEdge, 65));
    notify('Loaded 16-point example road edge — click "Build Other Side" to auto-generate the -3 side!', 'info');
  };

  const handleStartMapTool = (tool: 'draw_poly' | 'pick_box' | 'pick_pin') => {
    setPickBoxCorner1(null);
    setMapToolMode(tool);
    setShowEditor(false);
    if (tool === 'draw_poly') {
      notify('Multi-Tool Draw active — click points along one side on the map below, then click Done or Build Other Side.', 'info');
    } else if (tool === 'pick_box') {
      notify('2-Corner Box active — click the first corner on the map, then the opposite corner.', 'info');
    } else {
      notify('Map Pin active — click directly on the location on the map.', 'info');
    }
  };

  const handleMapCanvasToolClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (movedDuringDragRef.current || mapToolMode === 'none') return;
    const { x, z } = screenToWorld(e.clientX, e.clientY);

    if (mapToolMode === 'draw_poly') {
      const baseRaw = preOffsetPointsBackup ?? fPointsText;
      const pts = parsePointsText3D(baseRaw, Number(drawToolY) || 65);
      const nextPt: MapPoint3D = {
        x,
        y: Math.round(Number(drawToolY) || Number(fMinY) || 65),
        z,
      };
      const updated = [...pts, nextPt];
      setPreOffsetPointsBackup(null);
      setFPointsText(formatPointsText3D(updated));
      applyBoundsFromPointList(updated);
      return;
    }

    if (mapToolMode === 'pick_box') {
      if (!pickBoxCorner1) {
        setPickBoxCorner1({ x, z });
        notify(`Corner 1 pinned at (${x}, ${z}) — now click the opposite corner.`, 'info');
      } else {
        const minX = Math.min(pickBoxCorner1.x, x);
        const maxX = Math.max(pickBoxCorner1.x, x);
        const minZ = Math.min(pickBoxCorner1.z, z);
        const maxZ = Math.max(pickBoxCorner1.z, z);
        setFMinX(String(minX));
        setFMaxX(String(maxX));
        setFMinZ(String(minZ));
        setFMaxZ(String(maxZ));
        setPickBoxCorner1(null);
        setMapToolMode('none');
        setShowEditor(true);
        notify(`Captured plot box X[${minX}..${maxX}] Z[${minZ}..${maxZ}]`, 'success');
      }
      return;
    }

    if (mapToolMode === 'pick_pin') {
      const defaultR =
        fKind === 'store' || fKind === 'bank' || fKind === 'agent_shop' || fKind === 'gov_office'
          ? Number(storeRadius) || 3
          : 1;
      const r = Math.max(0, Math.round(defaultR));
      setFMinX(String(x - r));
      setFMaxX(String(x + r));
      setFMinZ(String(z - r));
      setFMaxZ(String(z + r));
      setMapToolMode('none');
      setShowEditor(true);
      notify(`Pinned center at (${x}, ${z}) (±${r} blocks)`, 'success');
    }
  };

  const handleSaveFeature = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fName.trim()) {
      notify('Enter a name for this map feature, store, road, or zone.', 'error');
      return;
    }
    const existing = editingFeatureId
      ? mapFeatures.find((m) => m.id === editingFeatureId)
      : undefined;

    if (!canEdit) {
      if (!activeCitizen) {
        notify('Only authorized government/map editors can modify the world map.', 'error');
        return;
      }
      if (existing) {
        if (!isOwnedStoreFeature(existing)) {
          notify('Citizens have view-only access. You can only manage stores you own.', 'error');
          return;
        }
      } else if (fKind !== 'store' || ownedMerchants.length === 0) {
        notify('Citizens have view-only access. Shop owners can only manage their own shop location & info.', 'error');
        return;
      }
    }

    setSavingFeature(true);
    try {
      const x1 = Number(fMinX) || 0;
      const x2 = Number(fMaxX) || 0;
      const y1 = Number(fMinY) || 0;
      const y2 = Number(fMaxY) || 0;
      const z1 = Number(fMinZ) || 0;
      const z2 = Number(fMaxZ) || 0;
      const minX = Math.min(x1, x2);
      const maxX = Math.max(x1, x2);
      const minY = Math.min(y1, y2);
      const maxY = Math.max(y1, y2);
      const minZ = Math.min(z1, z2);
      const maxZ = Math.max(z1, z2);
      const pts = parsePointsText3D(fPointsText).slice(0, 60);
      const docId = existing?.docId || generateDocId('MAP', 'GEO');
      const recId = existing?.id || `map_${Date.now()}`;
      const priceVal = fPriceIon.trim() ? Math.max(0, Number(fPriceIon) || 0) : undefined;

      const resolvedKind: MapFeatureKind = !canEdit ? 'store' : fKind;
      const resolvedOwnerCz = !canEdit
        ? activeCitizen?.docId || existing?.ownerCitizenDocId
        : fOwnerCz.trim().slice(0, 40) || undefined;
      const resolvedMerchantDocId = !canEdit
        ? (ownedMerchantDocIds.has(fMerchantDocId)
            ? fMerchantDocId
            : existing?.merchantDocId || ownedMerchants[0]?.docId || undefined)
        : resolvedKind === 'store'
        ? fMerchantDocId.trim().slice(0, 40) || undefined
        : undefined;
      const resolvedStaffDocId =
        canEdit && (resolvedKind === 'agent_shop' || resolvedKind === 'gov_office')
          ? fStaffDocId.trim().slice(0, 40) || undefined
          : undefined;
      const resolvedBranchCode =
        canEdit && resolvedKind === 'bank'
          ? fBranchCode.trim().slice(0, 40) || undefined
          : undefined;
      const includeAddressFields = !(canEdit && editorMenuGroup === 'plot' && !fPlotIncludeAddress);

      const autoPin = deriveBoxPinInfo(minX, maxX, minZ, maxZ);

      const payload: Record<string, unknown> = {
        docId,
        kind: resolvedKind,
        name: fName.trim().slice(0, 120),
        areaCode: fAreaCode.trim().slice(0, 40) || undefined,
        districtName: includeAddressFields ? fDistrictName.trim().slice(0, 80) || undefined : undefined,
        sectionName: includeAddressFields ? fSectionName.trim().slice(0, 80) || undefined : undefined,
        roadName: includeAddressFields ? fRoadName.trim().slice(0, 100) || undefined : undefined,
        streetAddress: includeAddressFields ? fStreetAddress.trim().slice(0, 140) || undefined : undefined,
        storeCategory: includeAddressFields ? fStoreCategory.trim().slice(0, 60) || undefined : undefined,
        buildingOrComplex: includeAddressFields ? fBuildingOrComplex.trim().slice(0, 100) || undefined : undefined,
        floorOrUnit: includeAddressFields ? fFloorOrUnit.trim().slice(0, 60) || undefined : undefined,
        pinCode: autoPin.primaryPin.slice(0, 24),
        merchantDocId: resolvedMerchantDocId,
        staffDocId: resolvedStaffDocId,
        branchCode: resolvedBranchCode,
        status: fStatus.trim().slice(0, 40) || undefined,
        ownerCitizenDocId: resolvedOwnerCz,
        claimPriceIon: canEdit ? priceVal : existing?.claimPriceIon,
        minX,
        maxX,
        minY,
        maxY,
        minZ,
        maxZ,
        points: pts.length > 0 ? pts : undefined,
        notes: fNotes.trim().slice(0, 320) || undefined,
        approvedByMark:
          existing?.approvedByMark ||
          operatorSession?.officialMark ||
          (activeCitizen ? `CZ:${activeCitizen.username}` : 'GOV-MAPPER'),
      };

      if (!existing) {
        payload.madeByMark =
          operatorSession?.officialMark ||
          (activeCitizen ? `CZ:${activeCitizen.username}` : 'GOV-MAPPER');
      }

      await upsertDoc('mapFeatures', recId, payload, !existing);
      notify(
        existing ? `Updated ${fName.trim()} (${docId})` : `Saved ${fName.trim()} (${docId}) to map`,
        'success'
      );
      setShowEditor(false);
      setEditingFeatureId(null);
      focusBox(minX, maxX, minZ, maxZ);
    } finally {
      setSavingFeature(false);
    }
  };

  const handleDeleteFeature = async (mf: MapFeature) => {
    if (!canEdit) {
      notify('Only map editors can remove zones from the world atlas.', 'error');
      return;
    }
    await removeDoc('mapFeatures', mf.id);
    if (selected?.source === 'feature' && selected.item.id === mf.id) {
      setSelected(null);
    }
    notify(`Removed map feature ${mf.docId}`, 'info');
  };

  const pendingCropBox = useMemo(() => {
    if (!pendingScreenshot) return null;
    return computeOptimalCropBox(pendingScreenshot.srcWidth, pendingScreenshot.srcHeight, {
      cropMode: f2CropMode,
      chunkSpan,
      heightToAdd: cameraPlan.effectiveEyeDistance,
      fovDeg: cameraPlan.fovDeg,
      fovScaleMultiplier: cameraPlan.fovScaleMultiplier,
      zoomMultiplier: cropZoomMul,
      normOffsetX: cropOffsetX,
      normOffsetY: cropOffsetY,
    });
  }, [
    pendingScreenshot,
    f2CropMode,
    chunkSpan,
    cameraPlan.effectiveEyeDistance,
    cameraPlan.fovDeg,
    cameraPlan.fovScaleMultiplier,
    cropZoomMul,
    cropOffsetX,
    cropOffsetY,
  ]);

  const pendingSmartGrid = useMemo(() => {
    if (!pendingScreenshot || !smartMaxChunks || f2CropMode === 'none') return null;
    return detectMaxChunkGridFromPhoto(pendingScreenshot.srcWidth, pendingScreenshot.srcHeight, {
      targetChunkX: selectedChunkX,
      targetChunkZ: selectedChunkZ,
      baseChunkSpan: chunkSpan,
      cameraCenterX: cameraPlan.centerX,
      cameraCenterZ: cameraPlan.centerZ,
      heightToAdd: cameraPlan.effectiveEyeDistance,
      fovDeg: cameraPlan.fovDeg,
      fovScaleMultiplier: cameraPlan.fovScaleMultiplier,
      zoomMultiplier: cropZoomMul,
      normOffsetX: cropOffsetX,
      normOffsetY: cropOffsetY,
    });
  }, [
    pendingScreenshot,
    smartMaxChunks,
    f2CropMode,
    selectedChunkX,
    selectedChunkZ,
    chunkSpan,
    cameraPlan.centerX,
    cameraPlan.centerZ,
    cameraPlan.effectiveEyeDistance,
    cameraPlan.fovDeg,
    cameraPlan.fovScaleMultiplier,
    cropZoomMul,
    cropOffsetX,
    cropOffsetY,
  ]);

  const commitScreenshotUpload = async (
    rawDataUrl: string,
    zoomMul = 1,
    normOffX = 0,
    normOffY = 0
  ) => {
    if (!canEdit) return;
    setShotBusy(true);
    try {
      const srcImg = await loadHtmlImage(rawDataUrl);
      const srcW = srcImg.naturalWidth || srcImg.width;
      const srcH = srcImg.naturalHeight || srcImg.height;

      const batchId = `${Date.now()}`;
      const createdAt = new Date().toISOString();
      const defaultChunkLabel =
        chunkSpan === 1
          ? `Chunk (${selectedChunkX}, ${selectedChunkZ})`
          : `Chunks (${selectedChunkX}, ${selectedChunkZ}) ${chunkSpan}×${chunkSpan}`;
      const labelPrefix = shotLabel.trim() || defaultChunkLabel;

      const smartGrid =
        smartMaxChunks && f2CropMode !== 'none'
          ? detectMaxChunkGridFromPhoto(srcW, srcH, {
              targetChunkX: selectedChunkX,
              targetChunkZ: selectedChunkZ,
              baseChunkSpan: chunkSpan,
              cameraCenterX: cameraPlan.centerX,
              cameraCenterZ: cameraPlan.centerZ,
              heightToAdd: cameraPlan.effectiveEyeDistance,
              fovDeg: cameraPlan.fovDeg,
              fovScaleMultiplier: cameraPlan.fovScaleMultiplier,
              zoomMultiplier: zoomMul,
              normOffsetX: normOffX,
              normOffsetY: normOffY,
            })
          : null;

      let newTiles: MapOverlayImage[] = [];
      let croppedTag = '';
      let cropPrefixMsg = '';
      let focusRange = {
        minX: cameraPlan.minX,
        maxX: cameraPlan.maxX,
        minZ: cameraPlan.minZ,
        maxZ: cameraPlan.maxZ,
      };
      const incomingChunkKeys = new Set<string>();

      if (smartGrid && smartGrid.canCaptureMore) {
        // Smart Max-Chunks mode: extract ALL detected fitting 1x1 chunks from this single photo
        croppedTag = `${srcW}×${srcH} (${smartGrid.aspectLabel}) → ${smartGrid.cols}×${smartGrid.rows} smart grid (${smartGrid.totalChunks} chunks)`;
        cropPrefixMsg = `Smart Switch detected ${smartGrid.cols}×${smartGrid.rows} full chunks (${Math.round(smartGrid.chunkPx)}px/chunk) in ${srcW}×${srcH}`;
        newTiles = await sliceSmartMaxChunksFromPhoto(rawDataUrl, smartGrid, {
          labelPrefix: shotLabel.trim() || `Smart Grid (${smartGrid.minChunkX},${smartGrid.minChunkZ})`,
          batchId,
          tallestY: cameraPlan.tallestY,
          recommendedCameraY: cameraPlan.recommendedCameraY,
          fovUsed: cameraPlan.fovDeg,
          opacity: 1,
          createdAt,
          seedUsed: seedViewDisabledForEveryone ? 'grass-base' : selectedChunkRenderCtx.seed,
          versionUsed: seedViewDisabledForEveryone ? 'seed-disabled' : selectedChunkRenderCtx.versionId,
          naturalPeakY: chunkNaturalInfo.naturalHighestY,
          usedNaturalPeak: useNaturalPeak,
          croppedFrom: croppedTag,
        });
        focusRange = {
          minX: smartGrid.minWorldX,
          maxX: smartGrid.maxWorldX,
          minZ: smartGrid.minWorldZ,
          maxZ: smartGrid.maxWorldZ,
        };
        for (let cz = smartGrid.minChunkZ; cz <= smartGrid.maxChunkZ; cz++) {
          for (let cx = smartGrid.minChunkX; cx <= smartGrid.maxChunkX; cx++) {
            incomingChunkKeys.add(`${cx},${cz}`);
          }
        }
      } else {
        // Standard exact target chunkSpan capture (auto-fallback when no extra chunks fit)
        const cropped = await cropOverheadScreenshot(rawDataUrl, {
          cropMode: f2CropMode,
          chunkSpan,
          heightToAdd: cameraPlan.effectiveEyeDistance,
          fovDeg: cameraPlan.fovDeg,
          fovScaleMultiplier: cameraPlan.fovScaleMultiplier,
          zoomMultiplier: zoomMul,
          normOffsetX: normOffX,
          normOffsetY: normOffY,
          outputMaxPx: Math.min(1536, chunkSpan * 384),
        });

        croppedTag = cropped.wasAutoCropped
          ? `${cropped.srcWidth}×${cropped.srcHeight} (${cropped.aspectLabel}) → ${cropped.cropSize}×${cropped.cropSize}`
          : `${cropped.srcWidth}×${cropped.srcHeight} (${cropped.aspectLabel})`;
        cropPrefixMsg = cropped.wasAutoCropped
          ? `Cropped ${cropped.srcWidth}×${cropped.srcHeight} (${cropped.aspectLabel}) → ${cropped.cropSize}×${cropped.cropSize}`
          : `Uploaded ${cropped.srcWidth}×${cropped.srcHeight} (${cropped.aspectLabel})`;

        newTiles = autoCutPerChunk
          ? await sliceCroppedImageIntoChunkTiles(
              cropped.dataUrl,
              selectedChunkX,
              selectedChunkZ,
              chunkSpan,
              {
                labelPrefix,
                batchId,
                tallestY: cameraPlan.tallestY,
                recommendedCameraY: cameraPlan.recommendedCameraY,
                fovUsed: cameraPlan.fovDeg,
                opacity: 1,
                createdAt,
                seedUsed: seedViewDisabledForEveryone ? 'grass-base' : selectedChunkRenderCtx.seed,
                versionUsed: seedViewDisabledForEveryone ? 'seed-disabled' : selectedChunkRenderCtx.versionId,
                naturalPeakY: chunkNaturalInfo.naturalHighestY,
                usedNaturalPeak: useNaturalPeak,
                croppedFrom: croppedTag,
              }
            )
          : [
              {
                id: `ov_${batchId}`,
                label: labelPrefix,
                imageDataUrl: cropped.dataUrl,
                minX: cameraPlan.minX,
                maxX: cameraPlan.maxX,
                minZ: cameraPlan.minZ,
                maxZ: cameraPlan.maxZ,
                tallestY: cameraPlan.tallestY,
                recommendedCameraY: cameraPlan.recommendedCameraY,
                fovUsed: cameraPlan.fovDeg,
                opacity: 1,
                visible: true,
                createdAt,
                isChunkBased: true,
                chunkX: selectedChunkX,
                chunkZ: selectedChunkZ,
                chunkSpan,
                seedUsed: seedViewDisabledForEveryone ? 'grass-base' : selectedChunkRenderCtx.seed,
                versionUsed: seedViewDisabledForEveryone ? 'seed-disabled' : selectedChunkRenderCtx.versionId,
                naturalPeakY: chunkNaturalInfo.naturalHighestY,
                usedNaturalPeak: useNaturalPeak,
                batchId,
                batchLabel: labelPrefix,
                croppedFrom: croppedTag,
              },
            ];

        for (let dz = 0; dz < chunkSpan; dz++) {
          for (let dx = 0; dx < chunkSpan; dx++) {
            incomingChunkKeys.add(`${selectedChunkX + dx},${selectedChunkZ + dz}`);
          }
        }
      }

      // Non-breaking auto-cut for any existing multi-chunk group overlapping the incoming chunks
      const deletedIds = new Set<string>();
      const preservedSiblingTiles: MapOverlayImage[] = [];

      if (replaceMatchingChunk) {
        for (const existing of overlays) {
          const exMinX = Math.min(existing.minX, existing.maxX);
          const exMaxX = Math.max(existing.minX, existing.maxX);
          const exMinZ = Math.min(existing.minZ, existing.maxZ);
          const exMaxZ = Math.max(existing.minZ, existing.maxZ);
          if (
            exMaxX < focusRange.minX ||
            exMinX > focusRange.maxX ||
            exMaxZ < focusRange.minZ ||
            exMinZ > focusRange.maxZ
          ) {
            continue;
          }
          const splitRes = await splitOverlappingMultiChunkOverlay(existing, incomingChunkKeys);
          if (splitRes.needsSplitOrRemove) {
            deletedIds.add(existing.id);
            await deleteMapOverlay(existing.id);
            for (const sibTile of splitRes.remainingTiles) {
              await saveMapOverlay(sibTile);
              preservedSiblingTiles.push(sibTile);
            }
          }
        }
      }

      for (const tile of newTiles) {
        await saveMapOverlay(tile);
      }

      setOverlays((prev) => [
        ...newTiles,
        ...preservedSiblingTiles,
        ...prev.filter((x) => !deletedIds.has(x.id)),
      ]);
      setShowOverlaysLayer(true);
      setShotLabel('');
      setPendingScreenshot(null);
      setCropZoomMul(1);
      setCropOffsetX(0);
      setCropOffsetY(0);
      focusBox(focusRange.minX, focusRange.maxX, focusRange.minZ, focusRange.maxZ);

      const summaryParts = [
        cropPrefixMsg,
        newTiles.length > 1
          ? `harvested ${newTiles.length} individual 1×1 chunk tiles`
          : `1 chunk tile saved`,
        preservedSiblingTiles.length > 0
          ? `auto-split & preserved ${preservedSiblingTiles.length} neighbor chunk(s)`
          : '',
      ].filter(Boolean);
      const summaryText = summaryParts.join(' · ');
      setLastCaptureSummary(summaryText);
      notify(
        smartGrid?.canCaptureMore ? summaryText : `${defaultChunkLabel}: ${summaryText}`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Screenshot upload failed', 'error');
    } finally {
      setShotBusy(false);
    }
  };

  const handleScreenshotUpload = async (file: File | null) => {
    if (!file || !canEdit) return;
    setShotBusy(true);
    try {
      const rawDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error || new Error('Failed to read image file'));
        reader.readAsDataURL(file);
      });
      const img = await loadHtmlImage(rawDataUrl);
      const srcWidth = img.naturalWidth || img.width;
      const srcHeight = img.naturalHeight || img.height;

      if (skipCropPreview) {
        await commitScreenshotUpload(rawDataUrl, 1, 0, 0);
        return;
      }

      setCropZoomMul(1);
      setCropOffsetX(0);
      setCropOffsetY(0);
      setAlignToolMode('none');
      setCalPtAImg(null);
      if (cropLandmarkOptions.length > 0 && alignAnchorKey === 'custom') {
        const firstLandmark = cropLandmarkOptions[0];
        setAlignAnchorKey(firstLandmark.key);
        setAlignTargetX(String(firstLandmark.x));
        setAlignTargetZ(String(firstLandmark.z));
      }
      setPendingScreenshot({
        dataUrl: rawDataUrl,
        srcWidth,
        srcHeight,
        fileName: file.name,
      });
      setShotBusy(false);
    } catch (err) {
      setShotBusy(false);
      notify(err instanceof Error ? err.message : 'Failed to read screenshot file', 'error');
    }
  };

  const handleOverlayOpacity = async (ov: MapOverlayImage, nextOpacity: number) => {
    const updated = { ...ov, opacity: nextOpacity };
    setOverlays((prev) => prev.map((x) => (x.id === ov.id ? updated : x)));
    await saveMapOverlay(updated);
  };

  const handleOverlayVisibility = async (ov: MapOverlayImage) => {
    const updated = { ...ov, visible: !ov.visible };
    setOverlays((prev) => prev.map((x) => (x.id === ov.id ? updated : x)));
    await saveMapOverlay(updated);
  };

  const handleDeleteOverlay = async (id: string) => {
    await deleteMapOverlay(id);
    setOverlays((prev) => prev.filter((x) => x.id !== id));
    notify('Removed local map screenshot layer', 'info');
  };

  const handleWorldfileUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const imported: Omit<MapFeature, 'id'>[] = [];
    const summaryNotes: string[] = [];
    let latestMcworldMeta: McworldParseResult | null = null;
    const validKindSet = new Set(Object.keys(MAP_KIND_META));
    const opMark = operatorSession?.officialMark || 'WORLDFILE-IMPORT';

    for (const file of Array.from(files)) {
      const lower = file.name.toLowerCase();

      // Bedrock .mcworld or compressed .zip world backup
      if (lower.endsWith('.mcworld') || lower.endsWith('.zip')) {
        try {
          const parsedWorld = await parseMcworldOrZipFile(file, opMark, validKindSet);
          latestMcworldMeta = parsedWorld;
          imported.push(...parsedWorld.features);
          summaryNotes.push(parsedWorld.summaryLines.join(' · '));
        } catch (err) {
          summaryNotes.push(
            `${file.name}: could not unpack archive (${err instanceof Error ? err.message : 'invalid archive'})`
          );
        }
        continue;
      }

      // Minecraft Anvil region file: r.<rx>.<rz>.mca
      const mcaMatch = lower.match(/^r\.(-?\d+)\.(-?\d+)\.mca$/);
      if (mcaMatch) {
        const rx = Number(mcaMatch[1]);
        const rz = Number(mcaMatch[2]);
        const minX = rx * 512;
        const maxX = minX + 511;
        const minZ = rz * 512;
        const maxZ = minZ + 511;
        let populatedChunks = 0;
        try {
          const headerBuf = await file.slice(0, 4096).arrayBuffer();
          const view = new DataView(headerBuf);
          for (let i = 0; i < 1024 && i * 4 + 3 < view.byteLength; i++) {
            const word = view.getUint32(i * 4, false);
            if ((word >> 8) !== 0) populatedChunks++;
          }
        } catch {
          // ignore
        }
        imported.push({
          docId: generateDocId('MAP', 'REG'),
          kind: populatedChunks > 0 ? 'gov_land' : 'no_info',
          name: `Region (${rx}, ${rz}) · ${populatedChunks}/1024 chunks`,
          areaCode: 'MC',
          pinCode: deriveBoxPinInfo(minX, maxX, minZ, maxZ).primaryPin,
          status: populatedChunks > 0 ? 'Scanned Worldfile' : 'Unexplored',
          minX,
          maxX,
          minY: -64,
          maxY: 320,
          minZ,
          maxZ,
          notes: `Imported from ${file.name} (${populatedChunks} generated chunks)`,
          madeByMark: opMark,
          approvedByMark: opMark,
        });
        summaryNotes.push(`${file.name}: ${populatedChunks} generated chunks mapped to (${minX},${minZ})..(${maxX},${maxZ})`);
        continue;
      }

      if (lower.endsWith('.json')) {
        try {
          const text = await file.text();
          const parsed = JSON.parse(text);
          const list: unknown[] = Array.isArray(parsed)
            ? parsed
            : Array.isArray(parsed?.mapFeatures)
            ? parsed.mapFeatures
            : Array.isArray(parsed?.zones)
            ? parsed.zones
            : parsed?.regions && typeof parsed.regions === 'object'
            ? Object.entries(parsed.regions).map(([rName, rVal]) => ({
                name: rName,
                ...(typeof rVal === 'object' && rVal ? rVal : {}),
              }))
            : [];
          let addedFromJson = 0;
          for (const raw of list) {
            if (!raw || typeof raw !== 'object') continue;
            const obj = raw as Record<string, unknown>;
            const minObj = (obj.min as Record<string, unknown> | undefined) || obj;
            const maxObj = (obj.max as Record<string, unknown> | undefined) || obj;
            const x1 = Number(obj.minX ?? minObj.x ?? obj.x1 ?? 0);
            const x2 = Number(obj.maxX ?? maxObj.x ?? obj.x2 ?? x1);
            const y1 = Number(obj.minY ?? minObj.y ?? obj.y1 ?? 64);
            const y2 = Number(obj.maxY ?? maxObj.y ?? obj.y2 ?? y1);
            const z1 = Number(obj.minZ ?? minObj.z ?? obj.z1 ?? 0);
            const z2 = Number(obj.maxZ ?? maxObj.z ?? obj.z2 ?? z1);
            const rawKind = String(obj.kind || obj.type || 'no_info') as MapFeatureKind;
            const kind: MapFeatureKind = MAP_KIND_META[rawKind] ? rawKind : 'no_info';
            const bx1 = Math.min(x1, x2);
            const bx2 = Math.max(x1, x2);
            const bz1 = Math.min(z1, z2);
            const bz2 = Math.max(z1, z2);
            imported.push({
              docId: typeof obj.docId === 'string' ? obj.docId : generateDocId('MAP', 'IMP'),
              kind,
              name: String(obj.name || obj.id || 'Imported Zone').slice(0, 120),
              areaCode: typeof obj.areaCode === 'string' ? obj.areaCode : undefined,
              pinCode: deriveBoxPinInfo(bx1, bx2, bz1, bz2).primaryPin,
              status: typeof obj.status === 'string' ? obj.status : 'Imported',
              ownerCitizenDocId:
                typeof obj.ownerCitizenDocId === 'string' ? obj.ownerCitizenDocId : undefined,
              claimPriceIon:
                typeof obj.claimPriceIon === 'number' ? Math.max(0, obj.claimPriceIon) : undefined,
              minX: bx1,
              maxX: bx2,
              minY: Math.min(y1, y2),
              maxY: Math.max(y1, y2),
              minZ: bz1,
              maxZ: bz2,
              notes: typeof obj.notes === 'string' ? obj.notes.slice(0, 320) : `Imported from ${file.name}`,
              madeByMark: opMark,
              approvedByMark: opMark,
            });
            addedFromJson++;
          }
          summaryNotes.push(`${file.name}: parsed ${addedFromJson} zones from JSON`);
        } catch {
          summaryNotes.push(`${file.name}: invalid JSON structure`);
        }
        continue;
      }

      if (lower.endsWith('.txt') || lower.endsWith('.csv')) {
        const text = await file.text();
        const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        let parsedRows = 0;
        for (const line of lines) {
          const parsedBox = parseTwoCornerPaste(line);
          if (!parsedBox) continue;
          const parts = line.split(/[|,]/).map((s) => s.trim());
          const label = parts[0] && !/^-?\d/.test(parts[0]) ? parts[0] : `Imported ${parsedRows + 1}`;
          const candidateKind = (parts[1] || 'road') as MapFeatureKind;
          const kind = MAP_KIND_META[candidateKind] ? candidateKind : 'road';
          imported.push({
            docId: generateDocId('MAP', 'TXT'),
            kind,
            name: label.slice(0, 120),
            pinCode: deriveBoxPinInfo(parsedBox.minX, parsedBox.maxX, parsedBox.minZ, parsedBox.maxZ).primaryPin,
            status: 'Imported',
            ...parsedBox,
            notes: `Imported from ${file.name}`,
            madeByMark: opMark,
            approvedByMark: opMark,
          });
          parsedRows++;
        }
        summaryNotes.push(`${file.name}: parsed ${parsedRows} coordinate lines`);
        continue;
      }

      summaryNotes.push(
        `${file.name}: unsupported format — use .mcworld, .zip, .mca regions, JSON zone exports, or TXT/CSV lists.`
      );
    }

    setMcworldPreviewMeta(latestMcworldMeta);
    setWorldfileImportPreview(imported);
    setWorldfileSummary(summaryNotes.join(' · '));
  };

  const commitWorldfileImport = async () => {
    if (worldfileImportPreview.length === 0) return;
    setWorldfileBusy(true);
    try {
      const baseTs = Date.now();
      for (let i = 0; i < worldfileImportPreview.length; i++) {
        const item = worldfileImportPreview[i];
        await upsertDoc(
          'mapFeatures',
          `map_imp_${baseTs}_${i}`,
          item as unknown as Record<string, unknown>,
          true
        );
      }
      notify(`Saved ${worldfileImportPreview.length} map zones to Firebase`, 'success');
      setWorldfileImportPreview([]);
      setWorldfileSummary('');
      setMcworldPreviewMeta(null);
      setShowUploadPanel('none');
      fitAllBounds();
    } finally {
      setWorldfileBusy(false);
    }
  };

  // Compute SVG viewBox matching centerWorld, zoom, and viewport dimensions
  const viewWidthWorld = viewportSize.width / zoom;
  const viewHeightWorld = viewportSize.height / zoom;
  const viewMinX = centerWorld.x - viewWidthWorld / 2;
  const viewMinZ = centerWorld.z - viewHeightWorld / 2;

  // Compute deterministic Seed + Version terrain base canvas band for visible viewport
  const seedBandCoords = useMemo(() => {
    const cMinX = Math.floor(viewMinX / 16) - 1;
    const cMaxX = Math.ceil((viewMinX + viewWidthWorld) / 16) + 1;
    const cMinZ = Math.floor(viewMinZ / 16) - 1;
    const cMaxZ = Math.ceil((viewMinZ + viewHeightWorld) / 16) + 1;
    return { cMinX, cMaxX, cMinZ, cMaxZ };
  }, [viewMinX, viewMinZ, viewWidthWorld, viewHeightWorld]);

  const seedBaseImage = useMemo(() => {
    if (seedViewDisabledForEveryone) {
      return renderGrassChunkBandToDataUrl(
        seedBandCoords.cMinX,
        seedBandCoords.cMaxX,
        seedBandCoords.cMinZ,
        seedBandCoords.cMaxZ
      );
    }
    if (!showSeedBaseLayer) return null;
    return renderSeedChunkBandToDataUrl(
      seedBandCoords.cMinX,
      seedBandCoords.cMaxX,
      seedBandCoords.cMinZ,
      seedBandCoords.cMaxZ,
      worldSeed,
      worldVersion,
      (cx, cz) => resolveChunkRenderContext(cx, cz, compiledFrontier)
    );
  }, [seedViewDisabledForEveryone, showSeedBaseLayer, seedBandCoords, worldSeed, worldVersion, compiledFrontier]);

  // Dynamic readable grid interval (powers of 2 or clean multiples: 10, 25, 50, 100, 250, 512)
  const gridStep = useMemo(() => {
    const rawTarget = 75 / zoom; // ~75px per grid line
    const candidates = [5, 10, 16, 25, 50, 100, 200, 512, 1000, 2000];
    return candidates.find((c) => c >= rawTarget) || 2000;
  }, [zoom]);

  const gridLinesX = useMemo(() => {
    const first = Math.floor(viewMinX / gridStep) * gridStep;
    const end = viewMinX + viewWidthWorld;
    const arr: number[] = [];
    for (let x = first; x <= end && arr.length < 40; x += gridStep) {
      arr.push(x);
    }
    return arr;
  }, [viewMinX, viewWidthWorld, gridStep]);

  const gridLinesZ = useMemo(() => {
    const first = Math.floor(viewMinZ / gridStep) * gridStep;
    const end = viewMinZ + viewHeightWorld;
    const arr: number[] = [];
    for (let z = first; z <= end && arr.length < 40; z += gridStep) {
      arr.push(z);
    }
    return arr;
  }, [viewMinZ, viewHeightWorld, gridStep]);

  const chunkLinesX = useMemo(() => {
    if (!showChunkGrid || zoom < 0.7) return [] as number[];
    const first = Math.floor(viewMinX / 16) * 16;
    const end = viewMinX + viewWidthWorld;
    const arr: number[] = [];
    for (let x = first; x <= end && arr.length < 55; x += 16) {
      arr.push(x);
    }
    return arr;
  }, [showChunkGrid, viewMinX, viewWidthWorld, zoom]);

  const chunkLinesZ = useMemo(() => {
    if (!showChunkGrid || zoom < 0.7) return [] as number[];
    const first = Math.floor(viewMinZ / 16) * 16;
    const end = viewMinZ + viewHeightWorld;
    const arr: number[] = [];
    for (let z = first; z <= end && arr.length < 55; z += 16) {
      arr.push(z);
    }
    return arr;
  }, [showChunkGrid, viewMinZ, viewHeightWorld, zoom]);

  const overlaysChronological = useMemo(
    () =>
      [...overlays]
        .filter((ov) => ov.visible)
        .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '')),
    [overlays]
  );

  const cursorChunk = hoverCoords ? worldToChunk(hoverCoords.x, hoverCoords.z) : null;
  const cursorRenderCtx = cursorChunk
    ? resolveChunkRenderContext(cursorChunk.chunkX, cursorChunk.chunkZ, compiledFrontier)
    : null;

  const isMapFocusedLayout = isFullView || viewMode === 'map_only';

  const handleOpenMyShopEditor = () => {
    if (!activeCitizen || ownedMerchants.length === 0) return;
    const pinnedStore = mapFeatures.find(
      (mf) =>
        mf.kind === 'store' &&
        (mf.ownerCitizenDocId === activeCitizen.docId ||
          (mf.merchantDocId && ownedMerchantDocIds.has(mf.merchantDocId)))
    );
    if (pinnedStore) {
      openEditFeatureForm(pinnedStore);
      setIsFullView(false);
      focusBox(pinnedStore.minX, pinnedStore.maxX, pinnedStore.minZ, pinnedStore.maxZ);
      return;
    }
    const mr = unpinnedOwnedMerchants[0] || ownedMerchants[0];
    if (mr) {
      openNewFeatureForm('store', {
        name: mr.businessName || mr.docId,
        areaCode: mr.areaCode || activeCitizen.homeAreaCode || 'MC-01',
        storeCategory: mr.businessCategory || 'Retail Store',
        merchantDocId: mr.docId,
        ownerCz: activeCitizen.docId,
      });
      setIsFullView(false);
    }
  };

  const handleExportChunkPhotosZip = async () => {
    if (overlays.length === 0) {
      notify('No chunk photos uploaded yet to export.', 'info');
      return;
    }
    setChunkShareBusy(true);
    try {
      const { blob, fileName, tileCount } = await buildChunkPhotosZipBlob(overlays, {
        seedUsed: worldSeed,
        versionUsed: worldVersion,
      });
      triggerBlobDownload(blob, fileName);
      notify(`Downloaded ${tileCount} chunk photo tile(s) as ${fileName}`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to export chunk photos', 'error');
    } finally {
      setChunkShareBusy(false);
    }
  };

  const handleExportChunkPhotosJson = () => {
    if (overlays.length === 0) {
      notify('No chunk photos uploaded yet to export.', 'info');
      return;
    }
    const { blob, fileName, tileCount } = buildChunkPhotosJsonBlob(overlays, {
      seedUsed: worldSeed,
      versionUsed: worldVersion,
    });
    triggerBlobDownload(blob, fileName);
    notify(`Downloaded ${tileCount} chunk photo tile(s) as ${fileName}`, 'success');
  };

  const handleShareChunkPhotos = async () => {
    if (overlays.length === 0) {
      notify('No chunk photos uploaded yet to share.', 'info');
      return;
    }
    setChunkShareBusy(true);
    try {
      const res = await shareChunkPhotosBundle(overlays, {
        seedUsed: worldSeed,
        versionUsed: worldVersion,
      });
      notify(
        res.method === 'web_share'
          ? `Shared ${res.tileCount} chunk photo tile(s) (${res.fileName})`
          : `Device share sheet unavailable — downloaded ${res.tileCount} tile(s) (${res.fileName}) to transfer to another device.`,
        'success'
      );
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        notify(err instanceof Error ? err.message : 'Failed to share chunk photos', 'error');
      }
    } finally {
      setChunkShareBusy(false);
    }
  };

  const handleImportChunkPhotosFile = async (file: File | null) => {
    if (!file) return;
    setChunkShareBusy(true);
    try {
      const parsed = await parseChunkPhotosImportFile(file);
      if (parsed.tiles.length === 0) {
        notify('No valid chunk photo tiles found in the selected file.', 'error');
        return;
      }
      const res = await mergeImportedChunkOverlays(parsed.tiles, chunkImportMode);
      setOverlays(res.allOverlays);
      setShowOverlaysLayer(true);
      const latest = parsed.tiles[0];
      if (latest) {
        focusBox(latest.minX, latest.maxX, latest.minZ, latest.maxZ);
      }
      notify(
        `Imported ${res.savedCount} chunk tile(s)${res.replacedCount > 0 ? ` (${res.replacedCount} replaced)` : ''}${res.skippedCount > 0 ? ` (${res.skippedCount} skipped)` : ''}.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to import chunk photo bundle', 'error');
    } finally {
      setChunkShareBusy(false);
    }
  };

  return (
    <div
      className={
        isFullView
          ? 'fixed inset-0 z-50 bg-slate-950 flex flex-col overflow-hidden'
          : 'space-y-4'
      }
    >
      {/* Top Toolbar (shown in normal Studio/Map Mode; tucked into floating HUD during Full View) */}
      {!isFullView && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {!embedded ? (
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
                  <MapIcon className="w-5 h-5 text-blue-700" />
                  <span>Federal Civic Atlas &amp; World Coordinate Map</span>
                </h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  {canEdit
                    ? 'High-precision coordinate map of Highways, Roads, Claimable & Taken Plots, Ports, Lands, Borders, Checkpoints, and F2 chunk captures.'
                    : isCitizenShopOwner
                    ? 'View-only World Atlas · Shop owners may update their own shop name, details, and coordinates.'
                    : 'View-only World Atlas · Browse stores, roads, districts, plots, and Chunk PIN codes.'}
                </p>
              </div>
            ) : (
              <div className="text-xs font-semibold text-slate-800 flex items-center gap-2">
                <MapIcon className="w-4 h-4 text-blue-700" />
                <span>
                  {canEdit
                    ? 'Interactive World Map Layer'
                    : isCitizenShopOwner
                    ? 'World Map (View + My Shop Info)'
                    : 'World Map (View Only)'}
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {/* Atlas Studio vs Map Mode Switch */}
              <div
                role="tablist"
                aria-label="Map presentation mode"
                className="inline-flex bg-slate-100 border border-slate-200 rounded-lg p-0.5 text-xs"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'studio'}
                  onClick={() => setViewMode('studio')}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer whitespace-nowrap transition-colors ${
                    viewMode === 'studio'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Atlas Studio
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'map_only'}
                  onClick={() => {
                    setViewMode('map_only');
                    setShowUploadPanel('none');
                  }}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer whitespace-nowrap transition-colors ${
                    viewMode === 'map_only'
                      ? 'bg-blue-700 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Map Mode
                </button>
              </div>

              <button
                type="button"
                onClick={() => setIsFullView(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Full Map View</span>
              </button>

              {canEdit && (
                <>
                  <button
                    type="button"
                    disabled={togglingSeedGlobal}
                    onClick={() => void handleToggleDisableSeedView()}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap ${
                      seedViewDisabledForEveryone
                        ? 'bg-emerald-700 text-white border-emerald-800 hover:bg-emerald-800'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                    }`}
                    title="When disabled, procedural seed terrain is hidden for everyone and unphotographed areas show pure green grass"
                  >
                    {seedViewDisabledForEveryone ? (
                      <EyeOff className="w-3.5 h-3.5" />
                    ) : (
                      <Eye className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {seedViewDisabledForEveryone
                        ? 'Seed Off (Green Grass)'
                        : 'Disable Seed View'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setShowUploadPanel((v) => (v === 'screenshot' ? 'none' : 'screenshot'))
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap ${
                      showUploadPanel === 'screenshot'
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'text-blue-800 bg-blue-50 border-blue-200 hover:bg-blue-100'
                    }`}
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Chunk Screenshot &amp; Seed Map</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setShowUploadPanel((v) => (v === 'worldfile' ? 'none' : 'worldfile'))
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import .mcworld / .mca / JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openNewFeatureForm('highway')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-amber-950 bg-amber-50 border border-amber-300 rounded-lg hover:bg-amber-100 cursor-pointer whitespace-nowrap"
                  >
                    <Route className="w-3.5 h-3.5" />
                    <span>+ Road / Highway</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openNewFeatureForm('ready_to_claim_plot')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-emerald-950 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+ Plot / Land</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openNewFeatureForm('store')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-rose-900 bg-rose-50 border border-rose-200 rounded-lg hover:bg-rose-100 cursor-pointer whitespace-nowrap"
                  >
                    <Store className="w-3.5 h-3.5" />
                    <span>+ Shop / Office</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openNewFeatureForm('bank')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-emerald-950 bg-emerald-50 border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer whitespace-nowrap"
                  >
                    <Landmark className="w-3.5 h-3.5" />
                    <span>+ Bank</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openNewFeatureForm('housing_area')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 cursor-pointer whitespace-nowrap"
                  >
                    <Home className="w-3.5 h-3.5" />
                    <span>+ Housing / Bldg</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openNewFeatureForm('district')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>+ District / Zone</span>
                  </button>
                </>
              )}

              {isCitizenShopOwner && (
                <button
                  type="button"
                  onClick={handleOpenMyShopEditor}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-900 bg-rose-50 border border-rose-300 rounded-lg hover:bg-rose-100 cursor-pointer whitespace-nowrap"
                >
                  <Store className="w-3.5 h-3.5" />
                  <span>
                    {unpinnedOwnedMerchants.length > 0 &&
                    mapFeatures.every(
                      (mf) =>
                        !(mf.kind === 'store' && mf.ownerCitizenDocId === activeCitizen?.docId)
                    )
                      ? 'Pin My Shop'
                      : 'Manage My Shop'}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Filter & Layer Controls (in Studio mode; Map Mode uses floating map HUD controls) */}
          {!isMapFocusedLayout && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 text-xs">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search stores, agent shops, gov offices, roads, addresses, plots, or PIN..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg"
                />
              </div>
              <select
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value as KindFilterOption)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">All Map Types ({mapFeatures.length + plots.length})</option>
                <optgroup label="Category Groups">
                  <option value="GROUP_STORES">Shops, Banks, Agent Shops &amp; Gov Offices</option>
                  <option value="GROUP_PLOTS">All Plots &amp; Claimable Lots</option>
                  <option value="GROUP_HOUSING">Housing, Offices, Apts &amp; Lots</option>
                  <option value="GROUP_ROADS">Roads &amp; Highways</option>
                  <option value="GROUP_DISTRICTS">Districts &amp; Sections</option>
                </optgroup>
                <optgroup label="Specific Types">
                  {Object.values(MAP_KIND_META).map((m) => (
                    <option key={m.kind} value={m.kind}>
                      {m.label}
                    </option>
                  ))}
                </optgroup>
              </select>
              {seedViewDisabledForEveryone ? (
                <span className="px-2.5 py-1.5 rounded-lg border font-medium bg-emerald-50 text-emerald-900 border-emerald-300 whitespace-nowrap">
                  Green Grass Base (Seed Off)
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowSeedBaseLayer((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer whitespace-nowrap ${
                    showSeedBaseLayer
                      ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                      : 'bg-white text-slate-500 border-slate-300'
                  }`}
                >
                  Seed Base
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowFeaturesLayer((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer whitespace-nowrap ${
                  showFeaturesLayer
                    ? 'bg-blue-50 text-blue-800 border-blue-300'
                    : 'bg-white text-slate-500 border-slate-300'
                }`}
              >
                Zones ({filteredFeatures.length})
              </button>
              <button
                type="button"
                onClick={() => setShowPlotsLayer((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer whitespace-nowrap ${
                  showPlotsLayer
                    ? 'bg-amber-50 text-amber-900 border-amber-300'
                    : 'bg-white text-slate-500 border-slate-300'
                }`}
              >
                Plots ({filteredPlots.length})
              </button>
              {overlays.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowOverlaysLayer((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer whitespace-nowrap ${
                    showOverlaysLayer
                      ? 'bg-teal-50 text-teal-800 border-teal-300'
                      : 'bg-white text-slate-500 border-slate-300'
                  }`}
                >
                  Chunk Photos ({overlays.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowChunkGrid((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer whitespace-nowrap ${
                  showChunkGrid
                    ? 'bg-indigo-700 text-white border-indigo-700'
                    : 'bg-white text-slate-600 border-slate-300'
                }`}
              >
                16×16 Chunks
              </button>
              <button
                type="button"
                onClick={() => setShowGrid((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer whitespace-nowrap ${
                  showGrid
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-300'
                }`}
              >
                Grid
              </button>
            </div>
          )}
        </div>
      )}

      {/* Chunk-Based Overhead Screenshot & Seed Map Studio (Operators Only) */}
      {!isFullView && canEdit && showUploadPanel === 'screenshot' && (
        <div className="bg-white border border-blue-300 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Camera className="w-4 h-4 text-blue-700" />
                <span>Chunk-Based Map Builder · Seed + Version Base + Layered Chunk Screenshots</span>
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Generates a base terrain map from your World Seed &amp; Minecraft Version, auto-finds each chunk&apos;s highest natural terrain point, and lets you select exact 16×16 chunks to capture and layer over existing map imagery.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowUploadPanel('none')}
              className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Step 1: World Seed + Version Config */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  World Base Seed (Numeric or Text)
                </label>
                <input
                  type="text"
                  value={worldSeed}
                  onChange={(e) => setWorldSeed(e.target.value)}
                  placeholder="e.g. 202612150 or EmeraldCity"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                />
              </div>
              <div className="sm:col-span-4">
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-medium text-slate-700">
                    World Base Version &amp; Edition
                  </label>
                  <button
                    type="button"
                    onClick={() => setWorldVersion(BEDROCK_1_21_50_VERSION_ID)}
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded border cursor-pointer ${
                      worldVersion === BEDROCK_1_21_50_VERSION_ID
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    Bedrock 1.21.50
                  </button>
                </div>
                <select
                  value={worldVersion}
                  onChange={(e) => setWorldVersion(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  {WORLD_VERSION_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Chunk Size per Photo
                </label>
                <select
                  value={chunkSpan}
                  onChange={(e) => setChunkSpan(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                >
                  <option value={1}>1×1 Chunk (16×16)</option>
                  <option value={2}>2×2 Chunks (32×32)</option>
                  <option value={4}>4×4 Chunks (64×64)</option>
                  <option value={8}>8×8 Chunks (128×128)</option>
                </select>
              </div>
              <div className="sm:col-span-2 flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={savingSeedCfg}
                  onClick={() => void handleSaveSeedConfigToRegistry()}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-60 cursor-pointer whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingSeedCfg ? 'Saving...' : canEdit ? 'Save Seed' : 'Apply Seed'}</span>
                </button>
              </div>
            </div>

            {/* Latest Bedrock Seeds & 1.21.50 Quick Picker */}
            <div className="border-t border-slate-200 pt-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-semibold text-slate-800 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-blue-700" />
                  <span>Latest Bedrock Seeds &amp; 1.21.50 Presets</span>
                </p>
                <span className="text-[10px] font-mono text-slate-500">
                  Apply directly to World Base or Client Latest (Under Render)
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {LATEST_BEDROCK_SEEDS.map((preset) => (
                  <div
                    key={preset.id}
                    className="bg-white border border-slate-200 rounded-md p-2 flex flex-col justify-between gap-1.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-semibold text-slate-900 text-[11px] truncate">
                          {preset.name}
                        </span>
                        <span className="font-mono text-[10px] text-slate-600 tabular-nums shrink-0">
                          {preset.seed}
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                        {preset.highlight}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setWorldSeed(preset.seed);
                          setWorldVersion(preset.recommendedVersionId);
                          notify(
                            `Applied "${preset.name}" (${preset.seed}) to World Base Seed`,
                            'success'
                          );
                        }}
                        className="flex-1 px-2 py-1 text-[10px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded cursor-pointer"
                      >
                        Set World Base
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setClientSelectedSeed(preset.seed);
                          setClientSelectedVersion(LATEST_BEDROCK_VERSION_ID);
                          setUseClientLatestForUnderRender(true);
                          notify(
                            `Set Client Selection to "${preset.name}" (${preset.seed}) for Under Render terrain`,
                            'success'
                          );
                        }}
                        className="flex-1 px-2 py-1 text-[10px] font-semibold bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 rounded cursor-pointer"
                      >
                        Use Client Latest
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Step 1B: Non-Render Cutoff & Client Current Selection (Under-Render Latest Gen) */}
          <div className="bg-indigo-50/50 border border-indigo-200 rounded-lg p-3.5 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-indigo-700" />
                  <span>Client&apos;s Current Selection (Latest Seed Rendering)</span>
                </p>
                <span className="font-mono text-[10px] text-indigo-800 font-semibold">
                  {getVersionPreset(clientSelectedVersion).edition} · {clientSelectedVersion}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Client Current Version
                  </label>
                  <select
                    value={clientSelectedVersion}
                    onChange={(e) => setClientSelectedVersion(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    {WORLD_VERSION_PRESETS.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Client Latest Seed (Optional Override)
                  </label>
                  <input
                    type="text"
                    value={clientSelectedSeed}
                    onChange={(e) => setClientSelectedSeed(e.target.value)}
                    placeholder={`Follow World Seed (${worldSeed || '0'})`}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer text-[11px] font-medium text-slate-800">
                <input
                  type="checkbox"
                  checked={useClientLatestForUnderRender}
                  onChange={(e) => setUseClientLatestForUnderRender(e.target.checked)}
                  className="rounded border-slate-400"
                />
                <span>
                  Auto-render all <strong>Under Render</strong> terrain (past Non-Render marks) using Client&apos;s Current Selection
                </span>
              </label>
            </div>

            <div className="space-y-2.5 border-t lg:border-t-0 lg:border-l border-indigo-200/80 pt-3 lg:pt-0 lg:pl-4">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                  <Ban className="w-4 h-4 text-red-700" />
                  <span>Non-Render Terrain Cutoff → Under Render Beyond</span>
                </p>
                {nonRenderCutoffChunks !== null && (
                  <button
                    type="button"
                    onClick={() => setNonRenderCutoffChunks(null)}
                    className="text-[11px] text-red-700 hover:underline font-medium cursor-pointer"
                  >
                    Clear Ring ({nonRenderCutoffChunks}ch)
                  </button>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                <div className="sm:col-span-5">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Rendered Cutoff Radius (Chunks)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    value={nonRenderCutoffChunks === null ? '' : nonRenderCutoffChunks}
                    onChange={(e) => {
                      const raw = e.target.value.trim();
                      if (!raw) {
                        setNonRenderCutoffChunks(null);
                      } else {
                        setNonRenderCutoffChunks(Math.max(0, Math.round(Number(raw) || 0)));
                      }
                    }}
                    placeholder="Off (e.g. 6)"
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div className="sm:col-span-7 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleToggleNonRenderChunk(selectedChunkX, selectedChunkZ)}
                    className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-red-50 hover:bg-red-100 text-red-900 border border-red-300 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>
                      {nonRenderChunkKeys.includes(`${selectedChunkX},${selectedChunkZ}`)
                        ? `Unmark (${selectedChunkX},${selectedChunkZ})`
                        : `Mark (${selectedChunkX},${selectedChunkZ}) Non-Render`}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetCutoffFromChunk(selectedChunkX, selectedChunkZ)}
                    className="px-2.5 py-1.5 text-[11px] font-semibold bg-white hover:bg-indigo-100 text-indigo-900 border border-indigo-300 rounded-md cursor-pointer whitespace-nowrap"
                  >
                    Cutoff Here
                  </button>
                </div>
              </div>
              {nonRenderChunkKeys.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-medium text-slate-600">Non-Render Marks:</span>
                  {nonRenderChunkKeys.slice(0, 8).map((key) => {
                    const [kx, kz] = key.split(',').map(Number);
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => handleToggleNonRenderChunk(kx, kz)}
                        title="Click to remove Non-Render mark"
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-mono bg-red-50 text-red-900 border border-red-300 rounded hover:bg-red-100 cursor-pointer tabular-nums"
                      >
                        <span>({key})</span>
                        <X className="w-2.5 h-2.5" />
                      </button>
                    );
                  })}
                  {nonRenderChunkKeys.length > 8 && (
                    <span className="text-[10px] font-mono text-slate-500">
                      +{nonRenderChunkKeys.length - 8} more
                    </span>
                  )}
                </div>
              ) : (
                <p className="text-[10px] text-slate-600">
                  Any chunk on a Non-Render cutoff shows in red/amber; anything outward past it automatically switches to <strong>Under Render</strong> using your Client&apos;s Current Selection.
                </p>
              )}
            </div>
          </div>

          {/* Step 2: Interactive Chunk Selector with Live Seed/Grass Map Preview */}
          <ChunkSelectorPreview
            seed={worldSeed}
            versionId={worldVersion}
            selectedChunkX={selectedChunkX}
            selectedChunkZ={selectedChunkZ}
            chunkSpan={chunkSpan}
            overlays={overlays}
            mapCenterWorld={centerWorld}
            compiledFrontier={compiledFrontier}
            disableSeedView={seedViewDisabledForEveryone}
            onSelectChunk={(cx, cz) => {
              setSelectedChunkX(cx);
              setSelectedChunkZ(cz);
              const b = chunkBounds(cx, cz, chunkSpan);
              focusBox(b.minX, b.maxX, b.minZ, b.maxZ);
            }}
            onToggleNonRenderChunk={seedViewDisabledForEveryone ? undefined : handleToggleNonRenderChunk}
            onSetCutoffFromChunk={seedViewDisabledForEveryone ? undefined : handleSetCutoffFromChunk}
          />

          {/* Step 3: Auto-Detected Natural Highest Point & Custom Override */}
          <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3.5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-semibold text-slate-900">
                  Target Region: Chunk ({selectedChunkX}, {selectedChunkZ})
                  {chunkSpan > 1 ? ` → (${selectedChunkX + chunkSpan - 1}, ${selectedChunkZ + chunkSpan - 1})` : ''} · Auto PIN <span className="font-mono">{chunkToPinCode(selectedChunkX, selectedChunkZ)}</span> · X[{targetChunkBounds.minX}..{targetChunkBounds.maxX}] Z[{targetChunkBounds.minZ}..{targetChunkBounds.maxZ}]
                </p>
                <p className="font-mono text-[11px] text-slate-700 mt-0.5 tabular-nums">
                  Seed Peak Estimate: <strong>Y={chunkNaturalInfo.naturalHighestY}</strong> (Ground Y={chunkNaturalInfo.naturalSurfaceHighestY} · {chunkNaturalInfo.peakCoord.biomeName} near X:{chunkNaturalInfo.peakCoord.x}, Z:{chunkNaturalInfo.peakCoord.z}) ·{' '}
                  <span className={
                    selectedChunkRenderCtx.renderState === 'non_render'
                      ? 'text-red-700 font-semibold'
                      : selectedChunkRenderCtx.renderState === 'under_render'
                      ? 'text-indigo-700 font-semibold'
                      : 'text-slate-700'
                  }>
                    {selectedChunkRenderCtx.renderState === 'non_render'
                      ? 'Non-Render Cutoff'
                      : selectedChunkRenderCtx.renderState === 'under_render'
                      ? `Under Render (${selectedChunkRenderCtx.versionId} · Seed ${selectedChunkRenderCtx.seed})`
                      : `Rendered (${selectedChunkRenderCtx.versionId})`}
                  </span>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-[11px] font-medium text-slate-700 flex items-center gap-1.5">
                  <span>Label:</span>
                  <input
                    type="text"
                    value={shotLabel}
                    onChange={(e) => setShotLabel(e.target.value)}
                    placeholder={`Chunk (${selectedChunkX}, ${selectedChunkZ})`}
                    className="w-36 px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </label>
                <label className="text-[11px] font-medium text-slate-700 flex items-center gap-1.5">
                  <span>Fixed Y:</span>
                  <select
                    value={useFixedCameraHeight ? String(fixedCameraY) : 'auto'}
                    onChange={(e) => {
                      if (e.target.value === 'auto') {
                        setUseFixedCameraHeight(false);
                      } else {
                        setUseFixedCameraHeight(true);
                        setFixedCameraY(Number(e.target.value) || DEFAULT_FIXED_CAMERA_Y);
                      }
                    }}
                    className="px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md"
                  >
                    <option value="300">Y=300 (Low Fixed)</option>
                    <option value="340">Y=340</option>
                    <option value="360">Y=360</option>
                    <option value="384">Y=384 (Recommended)</option>
                    <option value="400">Y=400 (High Fixed)</option>
                    <option value="auto">Auto per Chunk</option>
                  </select>
                </label>
                <label className="text-[11px] font-medium text-slate-700 flex items-center gap-1.5">
                  <span>Camera:</span>
                  <select
                    value={flightFovBoost ? 'flying' : 'static'}
                    onChange={(e) => setFlightFovBoost(e.target.value === 'flying')}
                    className="px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value="static">Stationary / Exact FOV (1.00× Recommended)</option>
                    <option value="flying">Active Moving Flight (+10% FOV)</option>
                  </select>
                </label>
                <label className="text-[11px] font-medium text-slate-700 flex items-center gap-1.5">
                  <span>FOV:</span>
                  <input
                    type="number"
                    min={30}
                    max={110}
                    value={shotFov}
                    onChange={(e) => setShotFov(e.target.value)}
                    className="w-16 px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                  />
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-emerald-200/80">
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-900">
                  <input
                    type="checkbox"
                    checked={useNaturalPeak}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setUseNaturalPeak(checked);
                      if (!checked) {
                        setCustomTallestY(
                          String(nearbyFeatureYEstimate?.medianY ?? regionHeightAllowance.referencePlaneY)
                        );
                      }
                    }}
                    className="rounded border-slate-400"
                  />
                  <span>
                    {regionHeightAllowance.isTallRegion
                      ? `Tall Region (Ground Median Y=${chunkNaturalInfo.naturalMedianY} > 100 · Max Build Y=${regionHeightAllowance.maxBuildingY} [+100 above ground]) · Align Plane Y=${regionHeightAllowance.referencePlaneY}`
                      : `Base Level Zone (≤ 100 · Max Build Y=73) · Align Plane Y=73`}
                  </span>
                </label>

                {nearbyFeatureYEstimate && effectiveTallestY !== nearbyFeatureYEstimate.medianY && (
                  <button
                    type="button"
                    onClick={() => {
                      setUseNaturalPeak(false);
                      setCustomTallestY(String(nearbyFeatureYEstimate.medianY));
                      notify(
                        `Align Plane Y set to ${nearbyFeatureYEstimate.medianY} from nearby mapped ${nearbyFeatureYEstimate.sampleLabel}.`,
                        'success'
                      );
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-400 rounded-md cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3 text-amber-700" />
                    <span>
                      Use Nearby Feature Y={nearbyFeatureYEstimate.medianY} ({nearbyFeatureYEstimate.sampleLabel})
                    </span>
                  </button>
                )}
                {nearbyFeatureYEstimate && effectiveTallestY === nearbyFeatureYEstimate.medianY && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-emerald-100 text-emerald-900 border border-emerald-300 rounded">
                    <Check className="w-3 h-3" />
                    <span>Matched Nearby Y={nearbyFeatureYEstimate.medianY}</span>
                  </span>
                )}
              </div>

              {!useNaturalPeak && (
                <div className="flex items-center gap-2">
                  <label className="text-[11px] font-medium text-slate-700">
                    Custom Align Plane Y:
                  </label>
                  <input
                    type="number"
                    value={customTallestY}
                    onChange={(e) => setCustomTallestY(e.target.value)}
                    className="w-24 px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
            <div className="bg-slate-900 text-white rounded-lg p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-blue-300">
                  Fixed Camera Point · Yaw 180° (North-Up Alignment)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(cameraPlan.tpCommand);
                    notify('Copied Minecraft /tp command', 'info');
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] bg-slate-800 hover:bg-slate-700 rounded border border-slate-700 cursor-pointer"
                >
                  <Copy className="w-3 h-3" />
                  <span>Copy /tp</span>
                </button>
              </div>
              <p className="font-mono text-xs text-emerald-300 break-all">
                {cameraPlan.tpCommand}
              </p>
              <p className="text-[11px] text-slate-300 font-mono tabular-nums">
                {cameraPlan.isFixedHeight ? `Fixed Y=${cameraPlan.recommendedCameraY}` : `Auto Y=${cameraPlan.recommendedCameraY}`} · <strong>{cameraPlan.heightToAdd} blocks</strong> above align plane Y={cameraPlan.tallestY} (Max Build Y={regionHeightAllowance.maxBuildingY}) · {cameraPlan.spanX}×{cameraPlan.spanZ} blocks
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1.5">
              <p className="font-semibold text-slate-900">Required Minecraft Screenshot Settings (Exact Alignment)</p>
              <ul className="text-[11px] text-slate-700 space-y-1 font-mono">
                <li>1. Yaw <strong>180°</strong> (faces North -Z = Top, East +X = Right) · Pitch <strong>90.0° straight down</strong></li>
                <li>2. Fixed Altitude: <strong>Y={cameraPlan.recommendedCameraY}</strong> (consistent seams across every chunk)</li>
                <li>3. Video Settings → FOV: <strong>{cameraPlan.fovDeg}°</strong> · Turn <strong>OFF</strong> &quot;FOV Altered by Gameplay&quot; &amp; Clouds</li>
                <li>4. Render Distance: <strong>≥ {cameraPlan.suggestedRenderDistanceChunks} chunks</strong> · Press <strong>F1</strong> before capture</li>
              </ul>
            </div>
          </div>

          {/* Universal Aspect-Ratio Auto-Crop + Smart Max-Chunks Switch + Per-Chunk Auto-Cut Settings */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3 text-xs">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 items-start">
              <div className="space-y-1">
                <label className="font-semibold text-slate-900 flex items-center gap-1.5">
                  <Crop className="w-3.5 h-3.5 text-blue-700" />
                  <span>Universal Aspect-Ratio Auto-Crop</span>
                </label>
                <select
                  value={f2CropMode}
                  onChange={(e) => setF2CropMode(e.target.value as ScreenshotCropMode)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                >
                  <option value="fov_exact">
                    Auto-Detect Any Aspect Ratio + Vertical FOV Trim
                  </option>
                  <option value="center_square">
                    Max Centered Square (min(W, H) × min(W, H))
                  </option>
                  <option value="none">No Crop (Keep Full Original Image)</option>
                </select>
              </div>

              <div className="space-y-1.5 bg-emerald-50/80 border border-emerald-200 rounded-lg p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-emerald-950 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>Smart Max-Chunks Switch</span>
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={smartMaxChunks}
                    onClick={() => setSmartMaxChunks((v) => !v)}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                      smartMaxChunks
                        ? 'bg-emerald-600 border-emerald-700'
                        : 'bg-slate-300 border-slate-400'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
                        smartMaxChunks ? 'translate-x-4' : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
                <p className="text-[11px] text-emerald-900 leading-snug">
                  {smartMaxChunks
                    ? 'ON: Auto-detects if more chunks fit in a single photo (e.g. a 1×1 capture with extra surrounding chunks) and cuts every full chunk visible.'
                    : `OFF: Cuts strictly the selected ${chunkSpan}×${chunkSpan} chunk area only.`}
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="inline-flex items-start gap-2 cursor-pointer font-semibold text-slate-900">
                  <input
                    type="checkbox"
                    checked={autoCutPerChunk}
                    onChange={(e) => setAutoCutPerChunk(e.target.checked)}
                    className="mt-0.5 rounded border-slate-400"
                  />
                  <span className="flex items-center gap-1.5">
                    <Scissors className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>
                      Auto-Cut Multi-Chunk Photos per 1×1 Chunk
                    </span>
                  </span>
                </label>
                <p className="text-[11px] text-slate-600 pl-6">
                  Slices captures into individual 1×1 chunk tiles so replacing 1 chunk keeps all neighboring chunks intact.
                </p>
              </div>
            </div>
            {lastCaptureSummary && (
              <p className="text-[11px] font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1.5">
                Last Capture: {lastCaptureSummary}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>
                  {shotBusy
                    ? 'Processing & Slicing...'
                    : `Select Screenshot for (${selectedChunkX}, ${selectedChunkZ})`}
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={shotBusy}
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    e.target.value = '';
                    void handleScreenshotUpload(f);
                  }}
                  className="sr-only"
                />
              </label>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={replaceMatchingChunk}
                  onChange={(e) => setReplaceMatchingChunk(e.target.checked)}
                  className="rounded border-slate-400"
                />
                <span>Overwrite &amp; auto-cut overlapping chunk(s) cleanly</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipCropPreview}
                  onChange={(e) => setSkipCropPreview(e.target.checked)}
                  className="rounded border-slate-400"
                />
                <span>Instant save (skip crop preview)</span>
              </label>
            </div>
            <span className="text-[11px] text-slate-500">
              {seedViewDisabledForEveryone
                ? 'Chunk photos layer over green grass base & save locally in IndexedDB.'
                : 'Chunk photos layer cleanly over the Seed + Version base map & save locally in IndexedDB.'}
            </span>
          </div>

          {/* Cross-Device Chunk Photo File System: Export / Download / Share / Import */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
            <div className="space-y-0.5">
              <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                <Share2 className="w-3.5 h-3.5 text-emerald-700" />
                <span>Cross-Device Chunk Photo File Transfer ({overlays.length} local tile{overlays.length === 1 ? '' : 's'})</span>
              </p>
              <p className="text-[11px] text-slate-600">
                Chunk photos stay in this device&apos;s IndexedDB. Export or Share a bundle to copy them onto another phone or PC.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={chunkShareBusy || overlays.length === 0}
                onClick={() => void handleExportChunkPhotosZip()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-blue-700" />
                <span>Download .zip</span>
              </button>
              <button
                type="button"
                disabled={chunkShareBusy || overlays.length === 0}
                onClick={handleExportChunkPhotosJson}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                <FileCode2 className="w-3.5 h-3.5 text-slate-700" />
                <span>.json</span>
              </button>
              <button
                type="button"
                disabled={chunkShareBusy || overlays.length === 0}
                onClick={() => void handleShareChunkPhotos()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md disabled:opacity-50 cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Share</span>
              </button>
              <select
                value={chunkImportMode}
                onChange={(e) => setChunkImportMode(e.target.value as ChunkImportMergeMode)}
                className="px-2 py-1.5 text-[11px] bg-white border border-slate-300 rounded-md"
                title="How imported chunk tiles merge with local tiles"
              >
                <option value="replace_matching">Merge: Replace Matching</option>
                <option value="keep_existing">Merge: Keep Existing</option>
                <option value="replace_all">Merge: Replace All</option>
              </select>
              <label className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>{chunkShareBusy ? 'Working...' : 'Import Bundle'}</span>
                <input
                  type="file"
                  accept=".zip,.json,.civicchunks.zip,.civicchunks.json,application/zip,application/json"
                  disabled={chunkShareBusy}
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    e.target.value = '';
                    void handleImportChunkPhotosFile(f);
                  }}
                  className="sr-only"
                />
              </label>
            </div>
          </div>

          {/* Interactive Aspect-Ratio Crop Preview & Smart Max-Chunks Detector */}
          {pendingScreenshot && pendingCropBox && (() => {
            const smartHarvestActive = Boolean(
              smartMaxChunks && f2CropMode !== 'none' && pendingSmartGrid && pendingSmartGrid.canCaptureMore
            );
            const activeLeftPx = smartHarvestActive && pendingSmartGrid
              ? pendingSmartGrid.gridLeftPx
              : pendingCropBox.cropX;
            const activeTopPx = smartHarvestActive && pendingSmartGrid
              ? pendingSmartGrid.gridTopPx
              : pendingCropBox.cropY;
            const activeWidthPx = smartHarvestActive && pendingSmartGrid
              ? pendingSmartGrid.gridWidthPx
              : pendingCropBox.cropSize;
            const activeHeightPx = smartHarvestActive && pendingSmartGrid
              ? pendingSmartGrid.gridHeightPx
              : pendingCropBox.cropSize;

            // Exact World <-> Image Pixel projection for live vector verification & landmark alignment
            const projPpb =
              smartHarvestActive && pendingSmartGrid
                ? pendingSmartGrid.pxPerBlock
                : f2CropMode !== 'none'
                ? pendingCropBox.cropSize / (chunkSpan * 16)
                : Math.min(pendingScreenshot.srcWidth, pendingScreenshot.srcHeight) / (chunkSpan * 16);
            const projCamCX =
              smartHarvestActive && pendingSmartGrid
                ? pendingSmartGrid.cameraCenterX
                : cameraPlan.centerX;
            const projCamCZ =
              smartHarvestActive && pendingSmartGrid
                ? pendingSmartGrid.cameraCenterZ
                : cameraPlan.centerZ;
            const projOriginX =
              smartHarvestActive && pendingSmartGrid
                ? pendingSmartGrid.imgOriginX
                : f2CropMode !== 'none'
                ? pendingCropBox.cropX + pendingCropBox.cropSize / 2
                : pendingScreenshot.srcWidth / 2;
            const projOriginY =
              smartHarvestActive && pendingSmartGrid
                ? pendingSmartGrid.imgOriginY
                : f2CropMode !== 'none'
                ? pendingCropBox.cropY + pendingCropBox.cropSize / 2
                : pendingScreenshot.srcHeight / 2;

            const worldToImgX = (wx: number) => projOriginX + (wx - projCamCX) * projPpb;
            const worldToImgY = (wz: number) => projOriginY + (wz - projCamCZ) * projPpb;

            const handleCropClickForAlign = (e: React.PointerEvent<HTMLDivElement>) => {
              if (alignToolMode === 'none') return false;
              const boxEl = cropPreviewContainerRef.current;
              if (!boxEl) return false;
              const rect = boxEl.getBoundingClientRect();
              if (rect.width <= 0 || rect.height <= 0) return false;

              const clickPx = ((e.clientX - rect.left) / rect.width) * pendingScreenshot.srcWidth;
              const clickPy = ((e.clientY - rect.top) / rect.height) * pendingScreenshot.srcHeight;
              const wx = Number(alignTargetX) || 0;
              const wz = Number(alignTargetZ) || 0;

              if (alignToolMode === 'snap_1pt') {
                const desOriginX = clickPx - (wx - projCamCX) * projPpb;
                const desOriginY = clickPy - (wz - projCamCZ) * projPpb;

                if (smartHarvestActive && pendingSmartGrid && pendingSmartGrid.maxPanPx > 0) {
                  const rawNx = (desOriginX - pendingScreenshot.srcWidth / 2) / pendingSmartGrid.maxPanPx;
                  const rawNy = (desOriginY - pendingScreenshot.srcHeight / 2) / pendingSmartGrid.maxPanPx;
                  setCropOffsetX(Number(Math.max(-1, Math.min(1, rawNx)).toFixed(3)));
                  setCropOffsetY(Number(Math.max(-1, Math.min(1, rawNy)).toFixed(3)));
                } else {
                  const slackX = pendingScreenshot.srcWidth - pendingCropBox.cropSize;
                  const slackY = pendingScreenshot.srcHeight - pendingCropBox.cropSize;
                  if (slackX > 0) {
                    const nx = ((desOriginX - pendingScreenshot.srcWidth / 2) * 2) / slackX;
                    setCropOffsetX(Number(Math.max(-1, Math.min(1, nx)).toFixed(3)));
                  }
                  if (slackY > 0) {
                    const ny = ((desOriginY - pendingScreenshot.srcHeight / 2) * 2) / slackY;
                    setCropOffsetY(Number(Math.max(-1, Math.min(1, ny)).toFixed(3)));
                  }
                }
                setAlignToolMode('none');
                notify(`Snapped map (${wx}, ${wz}) directly onto screenshot pixel (${Math.round(clickPx)}, ${Math.round(clickPy)})`, 'success');
                return true;
              }

              if (alignToolMode === 'cal_2pt_a') {
                setCalPtAImg({ px: clickPx, py: clickPy, wx, wz });
                if (cropLandmarkOptions.length > 1 && alignAnchorKey === cropLandmarkOptions[0]?.key) {
                  const second = cropLandmarkOptions[1];
                  setAlignAnchorKey(second.key);
                  setAlignTargetX(String(second.x));
                  setAlignTargetZ(String(second.z));
                }
                setAlignToolMode('cal_2pt_b');
                notify(`Point A saved (${wx}, ${wz}). Now select Landmark B and click its spot on the photo.`, 'info');
                return true;
              }

              if (alignToolMode === 'cal_2pt_b' && calPtAImg) {
                const worldDist = Math.hypot(wx - calPtAImg.wx, wz - calPtAImg.wz);
                const pxDist = Math.hypot(clickPx - calPtAImg.px, clickPy - calPtAImg.py);
                if (worldDist < 2 || pxDist < 6) {
                  notify('Pick two separate landmarks at least a few blocks apart for 2-point calibration.', 'error');
                  return true;
                }

                const targetPpb = pxDist / worldDist;
                const clampedFov = Math.min(110, Math.max(30, cameraPlan.fovDeg || 30));
                const halfFovRad = ((clampedFov / 2) * Math.PI) / 180;
                const denom = 2 * Math.tan(halfFovRad) * cameraPlan.fovScaleMultiplier;
                const solvedEyeDist = denom > 0 ? pendingScreenshot.srcHeight / (targetPpb * denom) : cameraPlan.effectiveEyeDistance;
                const solvedGroundY = Math.round(cameraPlan.recommendedCameraY + 1.62 - solvedEyeDist);

                let usedZoomMul = 1;
                if (useFixedCameraHeight && solvedGroundY >= -64 && solvedGroundY <= 320) {
                  setUseNaturalPeak(false);
                  setCustomTallestY(String(solvedGroundY));
                  setCropZoomMul(1);
                } else {
                  const visV = Math.max(1, 2 * Math.max(16, cameraPlan.effectiveEyeDistance) * Math.tan(halfFovRad) * cameraPlan.fovScaleMultiplier);
                  const basePpb = pendingScreenshot.srcHeight / visV;
                  if (smartHarvestActive) {
                    usedZoomMul = Math.max(0.35, Math.min(2.5, basePpb / targetPpb));
                  } else {
                    usedZoomMul = Math.max(0.25, Math.min(4, (targetPpb * chunkSpan * 16) / Math.max(16, pendingCropBox.cropSize / cropZoomMul)));
                  }
                  setCropZoomMul(Number(usedZoomMul.toFixed(3)));
                }

                const desOriginX =
                  (calPtAImg.px - (calPtAImg.wx - projCamCX) * targetPpb +
                    (clickPx - (wx - projCamCX) * targetPpb)) /
                  2;
                const desOriginY =
                  (calPtAImg.py - (calPtAImg.wz - projCamCZ) * targetPpb +
                    (clickPy - (wz - projCamCZ) * targetPpb)) /
                  2;

                if (smartHarvestActive) {
                  const nextChunkPx = 16 * targetPpb;
                  const nextMaxPan = Math.max(
                    nextChunkPx * 3,
                    Math.min(pendingScreenshot.srcWidth, pendingScreenshot.srcHeight) * 0.45
                  );
                  const nextOffX = (desOriginX - pendingScreenshot.srcWidth / 2) / nextMaxPan;
                  const nextOffY = (desOriginY - pendingScreenshot.srcHeight / 2) / nextMaxPan;
                  setCropOffsetX(Number(Math.max(-1, Math.min(1, nextOffX)).toFixed(3)));
                  setCropOffsetY(Number(Math.max(-1, Math.min(1, nextOffY)).toFixed(3)));
                } else {
                  const newCropSize = Math.min(
                    pendingCropBox.maxSquare,
                    Math.max(16, Math.round(targetPpb * chunkSpan * 16))
                  );
                  const slackX = pendingScreenshot.srcWidth - newCropSize;
                  const slackY = pendingScreenshot.srcHeight - newCropSize;
                  if (slackX > 0) {
                    setCropOffsetX(
                      Number(Math.max(-1, Math.min(1, ((desOriginX - pendingScreenshot.srcWidth / 2) * 2) / slackX)).toFixed(3))
                    );
                  }
                  if (slackY > 0) {
                    setCropOffsetY(
                      Number(Math.max(-1, Math.min(1, ((desOriginY - pendingScreenshot.srcHeight / 2) * 2) / slackY)).toFixed(3))
                    );
                  }
                }

                setCalPtAImg(null);
                setAlignToolMode('none');
                notify(
                  useFixedCameraHeight && solvedGroundY >= -64 && solvedGroundY <= 320
                    ? `2-Point Calibrated: solved Surface Plane Y=${solvedGroundY} (${targetPpb.toFixed(2)} px/blk) and centered vectors!`
                    : `2-Point Calibrated scale (${targetPpb.toFixed(2)} px/blk) and centered vectors!`,
                  'success'
                );
                return true;
              }
              return false;
            };

            return (
              <div className="bg-slate-900 text-white rounded-xl p-4 space-y-3 border border-slate-700">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
                      <Crop className="w-3.5 h-3.5" />
                      <span>
                        Crop Preview · {pendingScreenshot.srcWidth}×{pendingScreenshot.srcHeight} ({pendingCropBox.aspectLabel})
                      </span>
                    </h4>
                    <p className="text-[11px] text-slate-300 font-mono mt-0.5">
                      {f2CropMode === 'none' ? (
                        `Full image ${pendingScreenshot.srcWidth}×${pendingScreenshot.srcHeight} (no crop)`
                      ) : smartMaxChunks && pendingSmartGrid ? (
                        pendingSmartGrid.canCaptureMore ? (
                          <span className="text-emerald-300 font-semibold">
                            Smart Detect: {pendingSmartGrid.cols}×{pendingSmartGrid.rows} = {pendingSmartGrid.totalChunks} chunks fit (taking +{pendingSmartGrid.totalChunks - pendingSmartGrid.plannedChunks} bonus chunks · {Math.round(pendingSmartGrid.chunkPx)}px/chunk · Align Y={effectiveTallestY})
                            {pendingSmartGrid.wasCapped ? ' · capped at 320 chunks' : ''}
                          </span>
                        ) : (
                          `Smart Detect: Only ${Math.max(1, pendingSmartGrid.totalChunks)} chunk(s) fit cleanly — using ${chunkSpan}×${chunkSpan} cut (${pendingCropBox.cropSize}×${pendingCropBox.cropSize} px)`
                        )
                      ) : (
                        <>
                          Crop box: {pendingCropBox.cropSize}×{pendingCropBox.cropSize} px at ({pendingCropBox.cropX}, {pendingCropBox.cropY}) · Align Y={effectiveTallestY}
                        </>
                      )}
                      {!smartHarvestActive && pendingCropBox.clippedByWidth && (
                        <span className="text-amber-300"> · Narrow portrait clamped to max width</span>
                      )}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewShowVectors((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded border cursor-pointer ${
                        previewShowVectors
                          ? 'bg-sky-600 text-white border-sky-500 hover:bg-sky-500'
                          : 'bg-slate-800 text-slate-300 border-slate-600 hover:bg-slate-700'
                      }`}
                    >
                      <Layers className="w-3 h-3" />
                      <span>Map Vectors: {previewShowVectors ? 'ON' : 'OFF'}</span>
                    </button>
                    {f2CropMode !== 'none' && (
                      <button
                        type="button"
                        onClick={() => setSmartMaxChunks((v) => !v)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold rounded border cursor-pointer ${
                          smartMaxChunks
                            ? 'bg-emerald-600 text-white border-emerald-500 hover:bg-emerald-500'
                            : 'bg-slate-800 text-slate-300 border-slate-600 hover:bg-slate-700'
                        }`}
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>Smart Max-Chunks: {smartMaxChunks ? 'ON' : 'OFF'}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setCropZoomMul(1);
                        setCropOffsetX(0);
                        setCropOffsetY(0);
                        setAlignToolMode('none');
                        setCalPtAImg(null);
                      }}
                      className="px-2.5 py-1 text-[11px] font-medium bg-slate-800 hover:bg-slate-700 rounded border border-slate-600 cursor-pointer"
                    >
                      Reset Auto
                    </button>
                    {!smartHarvestActive && (
                      <button
                        type="button"
                        onClick={() => {
                          if (!pendingScreenshot || f2CropMode === 'none') return;
                          const base = computeOptimalCropBox(
                            pendingScreenshot.srcWidth,
                            pendingScreenshot.srcHeight,
                            {
                              cropMode: f2CropMode,
                              chunkSpan,
                              heightToAdd: cameraPlan.effectiveEyeDistance,
                              fovDeg: cameraPlan.fovDeg,
                              fovScaleMultiplier: cameraPlan.fovScaleMultiplier,
                            }
                          );
                          setCropZoomMul(Math.max(1, base.maxSquare / Math.max(16, base.cropSize)));
                        }}
                        className="px-2.5 py-1 text-[11px] font-medium bg-slate-800 hover:bg-slate-700 rounded border border-slate-600 cursor-pointer"
                      >
                        Max Square ({pendingCropBox.maxSquare}px)
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setPendingScreenshot(null);
                        setAlignToolMode('none');
                        setCalPtAImg(null);
                      }}
                      className="p-1 text-slate-400 hover:text-white cursor-pointer"
                      title="Discard screenshot"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Live Nearby Feature Surface Y Detector + Quick Align Plane Y Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-800/80 border border-slate-700 rounded-lg px-3 py-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-semibold text-slate-200 mr-1">Surface / Ground Align Y:</span>
                    <input
                      type="number"
                      min={-64}
                      max={320}
                      value={effectiveTallestY}
                      onChange={(e) => {
                        setUseNaturalPeak(false);
                        setCustomTallestY(e.target.value);
                      }}
                      className="w-16 px-2 py-0.5 text-xs font-mono bg-slate-950 text-emerald-300 border border-slate-600 rounded tabular-nums"
                    />
                    {([73, 100, 115, 123, 140] as const).map((presetY) => (
                      <button
                        key={presetY}
                        type="button"
                        onClick={() => {
                          setUseNaturalPeak(false);
                          setCustomTallestY(String(presetY));
                        }}
                        className={`px-2 py-0.5 font-mono rounded border cursor-pointer ${
                          !useNaturalPeak && effectiveTallestY === presetY
                            ? 'bg-emerald-500 text-slate-950 border-emerald-400 font-bold'
                            : 'bg-slate-900 text-slate-300 border-slate-600 hover:bg-slate-700'
                        }`}
                      >
                        Y={presetY}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setUseNaturalPeak(true)}
                      className={`px-2 py-0.5 rounded border cursor-pointer ${
                        useNaturalPeak
                          ? 'bg-blue-600 text-white border-blue-500 font-semibold'
                          : 'bg-slate-900 text-slate-300 border-slate-600 hover:bg-slate-700'
                      }`}
                    >
                      Auto ({regionHeightAllowance.referencePlaneY})
                    </button>
                  </div>

                  {nearbyFeatureYEstimate && (
                    <button
                      type="button"
                      onClick={() => {
                        setUseNaturalPeak(false);
                        setCustomTallestY(String(nearbyFeatureYEstimate.medianY));
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded border font-semibold cursor-pointer ${
                        effectiveTallestY === nearbyFeatureYEstimate.medianY
                          ? 'bg-emerald-600/30 text-emerald-300 border-emerald-500/60'
                          : 'bg-amber-400 text-slate-950 border-amber-300 hover:bg-amber-300'
                      }`}
                    >
                      <Sparkles className="w-3 h-3" />
                      <span>
                        {effectiveTallestY === nearbyFeatureYEstimate.medianY
                          ? `Aligned to Nearby ${nearbyFeatureYEstimate.sampleLabel} (Y=${nearbyFeatureYEstimate.medianY})`
                          : `Apply Nearby Feature Y=${nearbyFeatureYEstimate.medianY} (${nearbyFeatureYEstimate.sampleLabel})`}
                      </span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                  <div className="lg:col-span-8 flex flex-col gap-2 bg-black/50 rounded-lg p-2 border border-slate-700 overflow-hidden">
                    <div
                      ref={cropPreviewContainerRef}
                      className={`relative mx-auto inline-block select-none touch-none max-h-[380px] ${
                        alignToolMode !== 'none' ? 'cursor-crosshair ring-2 ring-amber-400' : ''
                      }`}
                      style={{
                        aspectRatio: `${pendingScreenshot.srcWidth} / ${pendingScreenshot.srcHeight}`,
                        maxWidth: '100%',
                      }}
                      onPointerDown={(e) => {
                        if (alignToolMode !== 'none') {
                          e.preventDefault();
                          handleCropClickForAlign(e);
                          return;
                        }
                        if (f2CropMode === 'none') return;
                        e.currentTarget.setPointerCapture(e.pointerId);
                        cropDragStateRef.current = {
                          startX: e.clientX,
                          startY: e.clientY,
                          baseOffX: cropOffsetX,
                          baseOffY: cropOffsetY,
                        };
                      }}
                      onPointerMove={(e) => {
                        const drag = cropDragStateRef.current;
                        const boxEl = cropPreviewContainerRef.current;
                        if (!drag || !boxEl || !pendingCropBox || alignToolMode !== 'none') return;
                        const rect = boxEl.getBoundingClientRect();
                        if (rect.width <= 0 || rect.height <= 0) return;
                        const dxImg = ((e.clientX - drag.startX) / rect.width) * pendingScreenshot.srcWidth;
                        const dyImg = ((e.clientY - drag.startY) / rect.height) * pendingScreenshot.srcHeight;

                        if (smartHarvestActive && pendingSmartGrid && pendingSmartGrid.maxPanPx > 0) {
                          const nextX = Math.max(-1, Math.min(1, drag.baseOffX + dxImg / pendingSmartGrid.maxPanPx));
                          const nextY = Math.max(-1, Math.min(1, drag.baseOffY + dyImg / pendingSmartGrid.maxPanPx));
                          setCropOffsetX(Number(nextX.toFixed(3)));
                          setCropOffsetY(Number(nextY.toFixed(3)));
                          return;
                        }

                        const slackX = pendingCropBox.srcWidth - pendingCropBox.cropSize;
                        const slackY = pendingCropBox.srcHeight - pendingCropBox.cropSize;
                        if (slackX > 0) {
                          const nextX = Math.max(-1, Math.min(1, drag.baseOffX + (dxImg * 2) / slackX));
                          setCropOffsetX(Number(nextX.toFixed(3)));
                        }
                        if (slackY > 0) {
                          const nextY = Math.max(-1, Math.min(1, drag.baseOffY + (dyImg * 2) / slackY));
                          setCropOffsetY(Number(nextY.toFixed(3)));
                        }
                      }}
                      onPointerUp={() => {
                        cropDragStateRef.current = null;
                      }}
                      onPointerCancel={() => {
                        cropDragStateRef.current = null;
                      }}
                    >
                      <img
                        src={pendingScreenshot.dataUrl}
                        alt="Screenshot crop preview"
                        className="block w-full h-full object-contain max-h-[380px] pointer-events-none rounded"
                      />

                      {/* Live Map Vector Verification Overlay inside Crop Preview */}
                      {previewShowVectors && projPpb > 0 && (
                        <svg
                          viewBox={`0 0 ${pendingScreenshot.srcWidth} ${pendingScreenshot.srcHeight}`}
                          className="absolute inset-0 w-full h-full pointer-events-none z-10"
                        >
                          {plots.map((pl) => {
                            const x1 = worldToImgX(Math.min(pl.minX, pl.maxX));
                            const y1 = worldToImgY(Math.min(pl.minZ, pl.maxZ));
                            const x2 = worldToImgX(Math.max(pl.minX, pl.maxX) + 1);
                            const y2 = worldToImgY(Math.max(pl.minZ, pl.maxZ) + 1);
                            if (
                              x2 < -40 ||
                              x1 > pendingScreenshot.srcWidth + 40 ||
                              y2 < -40 ||
                              y1 > pendingScreenshot.srcHeight + 40
                            ) {
                              return null;
                            }
                            return (
                              <g key={`cprev_pl_${pl.id}`}>
                                <rect
                                  x={x1}
                                  y={y1}
                                  width={Math.max(4, x2 - x1)}
                                  height={Math.max(4, y2 - y1)}
                                  fill="rgba(245, 158, 11, 0.2)"
                                  stroke="#fbbf24"
                                  strokeWidth={2}
                                />
                              </g>
                            );
                          })}
                          {mapFeatures.map((mf) => {
                            const meta = MAP_KIND_META[mf.kind] || MAP_KIND_META.no_info;
                            const hasPoly = Boolean(mf.points && mf.points.length >= 2);
                            const closedPoly = isClosedPolygonPoints(mf.points);
                            const ptsStr = hasPoly
                              ? mf.points!
                                  .map((p) => `${worldToImgX(p.x + 0.5)},${worldToImgY(p.z + 0.5)}`)
                                  .join(' ')
                              : '';
                            const x1 = worldToImgX(Math.min(mf.minX, mf.maxX));
                            const y1 = worldToImgY(Math.min(mf.minZ, mf.maxZ));
                            const x2 = worldToImgX(Math.max(mf.minX, mf.maxX) + 1);
                            const y2 = worldToImgY(Math.max(mf.minZ, mf.maxZ) + 1);
                            if (
                              x2 < -60 ||
                              x1 > pendingScreenshot.srcWidth + 60 ||
                              y2 < -60 ||
                              y1 > pendingScreenshot.srcHeight + 60
                            ) {
                              return null;
                            }
                            const centroid = hasPoly
                              ? computePolygonCentroid(mf.points!)
                              : {
                                  x: (Math.min(mf.minX, mf.maxX) + Math.max(mf.minX, mf.maxX) + 1) / 2,
                                  z: (Math.min(mf.minZ, mf.maxZ) + Math.max(mf.minZ, mf.maxZ) + 1) / 2,
                                };
                            const isPin =
                              mf.kind === 'store' ||
                              mf.kind === 'bank' ||
                              mf.kind === 'agent_shop' ||
                              mf.kind === 'gov_office' ||
                              mf.kind === 'address';
                            const strokeCol =
                              mf.kind === 'highway' || mf.kind === 'road'
                                ? '#38bdf8'
                                : mf.kind === 'store' ||
                                  mf.kind === 'bank' ||
                                  mf.kind === 'agent_shop' ||
                                  mf.kind === 'gov_office'
                                ? '#fb7185'
                                : meta.stroke;

                            return (
                              <g key={`cprev_mf_${mf.id}`}>
                                {closedPoly ? (
                                  <polygon
                                    points={ptsStr}
                                    fill="rgba(56, 189, 248, 0.14)"
                                    stroke={strokeCol}
                                    strokeWidth={2.5}
                                    strokeLinejoin="round"
                                  />
                                ) : hasPoly ? (
                                  <polyline
                                    points={ptsStr}
                                    fill="none"
                                    stroke={strokeCol}
                                    strokeWidth={3}
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />
                                ) : (
                                  <rect
                                    x={x1}
                                    y={y1}
                                    width={Math.max(4, x2 - x1)}
                                    height={Math.max(4, y2 - y1)}
                                    fill="none"
                                    stroke={strokeCol}
                                    strokeWidth={2}
                                    strokeDasharray={meta.dashed ? '6 4' : undefined}
                                  />
                                )}
                                {isPin && (
                                  <circle
                                    cx={worldToImgX(centroid.x)}
                                    cy={worldToImgY(centroid.z)}
                                    r={7}
                                    fill={strokeCol}
                                    stroke="#ffffff"
                                    strokeWidth={2}
                                  />
                                )}
                                {(isPin || hasPoly) && (
                                  <text
                                    x={worldToImgX(centroid.x)}
                                    y={worldToImgY(centroid.z) - 12}
                                    textAnchor="middle"
                                    fontSize={16}
                                    fontWeight={700}
                                    fill="#ffffff"
                                    stroke="#0f172a"
                                    strokeWidth={4}
                                    style={{ paintOrder: 'stroke' }}
                                  >
                                    {mf.name}
                                  </text>
                                )}
                              </g>
                            );
                          })}
                          {calPtAImg && (
                            <g>
                              <circle
                                cx={calPtAImg.px}
                                cy={calPtAImg.py}
                                r={9}
                                fill="#f59e0b"
                                stroke="#ffffff"
                                strokeWidth={2.5}
                              />
                              <text
                                x={calPtAImg.px}
                                y={calPtAImg.py - 14}
                                textAnchor="middle"
                                fontSize={15}
                                fontWeight={700}
                                fill="#fde68a"
                                stroke="#0f172a"
                                strokeWidth={3.5}
                                style={{ paintOrder: 'stroke' }}
                              >
                                A ({calPtAImg.wx}, {calPtAImg.wz})
                              </text>
                            </g>
                          )}
                        </svg>
                      )}

                      {f2CropMode !== 'none' && activeWidthPx > 0 && activeHeightPx > 0 && (
                        <>
                          {/* Dim outside area using 4 strips */}
                          <div
                            className="absolute inset-x-0 top-0 bg-slate-950/65 pointer-events-none"
                            style={{
                              height: `${(activeTopPx / pendingScreenshot.srcHeight) * 100}%`,
                            }}
                          />
                          <div
                            className="absolute inset-x-0 bottom-0 bg-slate-950/65 pointer-events-none"
                            style={{
                              height: `${Math.max(0, ((pendingScreenshot.srcHeight - activeTopPx - activeHeightPx) / pendingScreenshot.srcHeight) * 100)}%`,
                            }}
                          />
                          <div
                            className="absolute left-0 bg-slate-950/65 pointer-events-none"
                            style={{
                              top: `${(activeTopPx / pendingScreenshot.srcHeight) * 100}%`,
                              height: `${(activeHeightPx / pendingScreenshot.srcHeight) * 100}%`,
                              width: `${(activeLeftPx / pendingScreenshot.srcWidth) * 100}%`,
                            }}
                          />
                          <div
                            className="absolute right-0 bg-slate-950/65 pointer-events-none"
                            style={{
                              top: `${(activeTopPx / pendingScreenshot.srcHeight) * 100}%`,
                              height: `${(activeHeightPx / pendingScreenshot.srcHeight) * 100}%`,
                              width: `${Math.max(0, ((pendingScreenshot.srcWidth - activeLeftPx - activeWidthPx) / pendingScreenshot.srcWidth) * 100)}%`,
                            }}
                          />

                          {/* Active Capture Box + Chunk Grid Lines */}
                          <div
                            className={`absolute border-2 border-emerald-400 pointer-events-none`}
                            style={{
                              left: `${(activeLeftPx / pendingScreenshot.srcWidth) * 100}%`,
                              top: `${(activeTopPx / pendingScreenshot.srcHeight) * 100}%`,
                              width: `${(activeWidthPx / pendingScreenshot.srcWidth) * 100}%`,
                              height: `${(activeHeightPx / pendingScreenshot.srcHeight) * 100}%`,
                            }}
                          >
                            {smartHarvestActive && pendingSmartGrid ? (
                              <>
                                {Array.from({ length: Math.max(0, pendingSmartGrid.cols - 1) }).map((_, idx) => {
                                  const pct = ((idx + 1) / pendingSmartGrid.cols) * 100;
                                  return (
                                    <div
                                      key={`scol_${idx}`}
                                      className="absolute inset-y-0 border-l border-dashed border-emerald-300/75 pointer-events-none"
                                      style={{ left: `${pct}%` }}
                                    />
                                  );
                                })}
                                {Array.from({ length: Math.max(0, pendingSmartGrid.rows - 1) }).map((_, idx) => {
                                  const pct = ((idx + 1) / pendingSmartGrid.rows) * 100;
                                  return (
                                    <div
                                      key={`srow_${idx}`}
                                      className="absolute inset-x-0 border-t border-dashed border-emerald-300/75 pointer-events-none"
                                      style={{ top: `${pct}%` }}
                                    />
                                  );
                                })}
                                {/* Highlight user's selected center target chunk(s) */}
                                <div
                                  className="absolute border-2 border-amber-300 bg-amber-300/15 pointer-events-none"
                                  style={{
                                    left: `${((selectedChunkX - pendingSmartGrid.minChunkX) / pendingSmartGrid.cols) * 100}%`,
                                    top: `${((selectedChunkZ - pendingSmartGrid.minChunkZ) / pendingSmartGrid.rows) * 100}%`,
                                    width: `${(chunkSpan / pendingSmartGrid.cols) * 100}%`,
                                    height: `${(chunkSpan / pendingSmartGrid.rows) * 100}%`,
                                  }}
                                />
                              </>
                            ) : (
                              chunkSpan > 1 &&
                              Array.from({ length: chunkSpan - 1 }).map((_, idx) => {
                                const pct = ((idx + 1) / chunkSpan) * 100;
                                return (
                                  <React.Fragment key={idx}>
                                    <div
                                      className="absolute inset-y-0 border-l border-dashed border-emerald-300/75 pointer-events-none"
                                      style={{ left: `${pct}%` }}
                                    />
                                    <div
                                      className="absolute inset-x-0 border-t border-dashed border-emerald-300/75 pointer-events-none"
                                      style={{ top: `${pct}%` }}
                                    />
                                  </React.Fragment>
                                );
                              })
                            )}
                          </div>
                        </>
                      )}
                    </div>

                    {alignToolMode !== 'none' && (
                      <div className="flex items-center justify-between gap-2 bg-amber-400/20 border border-amber-400/60 text-amber-200 rounded px-3 py-1.5 text-[11px] font-medium">
                        <span>
                          {alignToolMode === 'snap_1pt'
                            ? `Click directly on (${alignTargetX}, ${alignTargetZ}) in the screenshot above to snap map vectors cleanly.`
                            : alignToolMode === 'cal_2pt_a'
                            ? `Step 1/2: Click Point A (${alignTargetX}, ${alignTargetZ}) on the screenshot.`
                            : `Step 2/2: Pick Landmark B on the right, then click Point B (${alignTargetX}, ${alignTargetZ}) on the screenshot.`}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setAlignToolMode('none');
                            setCalPtAImg(null);
                          }}
                          className="px-2 py-0.5 bg-slate-900 text-white rounded border border-slate-600 cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="lg:col-span-4 space-y-3 text-xs">
                    {/* Landmark Snap & 2-Point Calibration Controls */}
                    <div className="bg-slate-800/90 border border-slate-700 rounded-lg p-2.5 space-y-2">
                      <p className="text-[11px] font-bold text-sky-300 flex items-center gap-1.5">
                        <Crosshair className="w-3.5 h-3.5" />
                        <span>Click-to-Align Landmark Calibration</span>
                      </p>
                      <select
                        value={alignAnchorKey}
                        onChange={(e) => {
                          const key = e.target.value;
                          setAlignAnchorKey(key);
                          const found = cropLandmarkOptions.find((o) => o.key === key);
                          if (found) {
                            setAlignTargetX(String(found.x));
                            setAlignTargetZ(String(found.z));
                          }
                        }}
                        className="w-full px-2 py-1 text-[11px] bg-slate-950 text-slate-100 border border-slate-600 rounded"
                      >
                        <option value="custom">Manual World Coords (X, Z)</option>
                        {cropLandmarkOptions.map((opt) => (
                          <option key={opt.key} value={opt.key}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <div className="grid grid-cols-2 gap-1.5">
                        <label className="flex items-center gap-1 text-[11px] font-mono bg-slate-950 border border-slate-700 rounded px-2 py-0.5">
                          <span className="text-slate-400">X:</span>
                          <input
                            type="number"
                            value={alignTargetX}
                            onChange={(e) => {
                              setAlignAnchorKey('custom');
                              setAlignTargetX(e.target.value);
                            }}
                            className="w-full bg-transparent text-white outline-none tabular-nums"
                          />
                        </label>
                        <label className="flex items-center gap-1 text-[11px] font-mono bg-slate-950 border border-slate-700 rounded px-2 py-0.5">
                          <span className="text-slate-400">Z:</span>
                          <input
                            type="number"
                            value={alignTargetZ}
                            onChange={(e) => {
                              setAlignAnchorKey('custom');
                              setAlignTargetZ(e.target.value);
                            }}
                            className="w-full bg-transparent text-white outline-none tabular-nums"
                          />
                        </label>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setCalPtAImg(null);
                            setAlignToolMode((m) => (m === 'snap_1pt' ? 'none' : 'snap_1pt'));
                          }}
                          className={`px-2 py-1.5 text-[11px] font-semibold rounded border cursor-pointer ${
                            alignToolMode === 'snap_1pt'
                              ? 'bg-amber-400 text-slate-950 border-amber-300'
                              : 'bg-slate-900 hover:bg-slate-700 text-sky-200 border-slate-600'
                          }`}
                        >
                          1-Pt Snap Position
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCalPtAImg(null);
                            setAlignToolMode((m) =>
                              m === 'cal_2pt_a' || m === 'cal_2pt_b' ? 'none' : 'cal_2pt_a'
                            );
                          }}
                          className={`px-2 py-1.5 text-[11px] font-semibold rounded border cursor-pointer ${
                            alignToolMode === 'cal_2pt_a' || alignToolMode === 'cal_2pt_b'
                              ? 'bg-amber-400 text-slate-950 border-amber-300'
                              : 'bg-slate-900 hover:bg-slate-700 text-emerald-300 border-slate-600'
                          }`}
                        >
                          2-Pt Scale + Snap
                        </button>
                      </div>
                    </div>

                    {f2CropMode !== 'none' && (
                      <>
                        <label className="block space-y-1">
                          <span className="flex justify-between text-slate-200 font-medium">
                            <span>{smartHarvestActive ? 'Chunk Scale Trim' : 'Crop Frame Size'}</span>
                            <span className="font-mono text-emerald-300">
                              {smartHarvestActive && pendingSmartGrid
                                ? `${Math.round(pendingSmartGrid.chunkPx)}px/chunk (${pendingSmartGrid.cols}×${pendingSmartGrid.rows})`
                                : `${pendingCropBox.cropSize}×${pendingCropBox.cropSize} px`}
                            </span>
                          </span>
                          <input
                            type="range"
                            min={smartHarvestActive ? 0.35 : 0.25}
                            max={
                              smartHarvestActive
                                ? 2.5
                                : f2CropMode === 'center_square'
                                ? 1
                                : Math.max(
                                    1,
                                    pendingCropBox.maxSquare /
                                      Math.max(
                                        16,
                                        Math.min(
                                          pendingCropBox.maxSquare,
                                          Math.round(pendingCropBox.srcHeight * pendingCropBox.fovFraction)
                                        )
                                      )
                                  )
                            }
                            step={0.01}
                            value={cropZoomMul}
                            onChange={(e) => setCropZoomMul(Number(e.target.value))}
                            className="w-full accent-emerald-400"
                          />
                          <div className="flex flex-wrap items-center gap-1 pt-1">
                            {([-0.08, -0.04, -0.02, 0.02, 0.04] as const).map((delta) => (
                              <button
                                key={delta}
                                type="button"
                                onClick={() =>
                                  setCropZoomMul((prev) =>
                                    Number(Math.max(0.25, Math.min(4, prev + delta)).toFixed(2))
                                  )
                                }
                                className="px-2 py-0.5 text-[10px] font-mono bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 rounded cursor-pointer"
                              >
                                {delta > 0 ? `+${Math.round(delta * 100)}%` : `${Math.round(delta * 100)}%`}
                              </button>
                            ))}
                          </div>
                        </label>

                        {(smartHarvestActive || pendingCropBox.srcWidth > pendingCropBox.cropSize) && (
                          <label className="block space-y-1">
                            <span className="flex justify-between text-slate-200 font-medium">
                              <span>Horizontal Pan (X)</span>
                              <span className="font-mono text-slate-300">
                                {smartHarvestActive && pendingSmartGrid
                                  ? `${Math.round(cropOffsetX * pendingSmartGrid.maxPanPx)}px`
                                  : `${pendingCropBox.cropX}px`}
                              </span>
                            </span>
                            <input
                              type="range"
                              min={-1}
                              max={1}
                              step={0.005}
                              value={cropOffsetX}
                              onChange={(e) => setCropOffsetX(Number(e.target.value))}
                              className="w-full accent-emerald-400"
                            />
                          </label>
                        )}

                        {(smartHarvestActive || pendingCropBox.srcHeight > pendingCropBox.cropSize) && (
                          <label className="block space-y-1">
                            <span className="flex justify-between text-slate-200 font-medium">
                              <span>Vertical Pan (Y)</span>
                              <span className="font-mono text-slate-300">
                                {smartHarvestActive && pendingSmartGrid
                                  ? `${Math.round(cropOffsetY * pendingSmartGrid.maxPanPx)}px`
                                  : `${pendingCropBox.cropY}px`}
                              </span>
                            </span>
                            <input
                              type="range"
                              min={-1}
                              max={1}
                              step={0.005}
                              value={cropOffsetY}
                              onChange={(e) => setCropOffsetY(Number(e.target.value))}
                              className="w-full accent-emerald-400"
                            />
                          </label>
                        )}

                        <p className="text-[11px] text-slate-400">
                          {smartHarvestActive && pendingSmartGrid
                            ? `Amber box marks target Chunk (${selectedChunkX}, ${selectedChunkZ}); cyan/red vector lines preview your live mapped roads, stores, and plots right on the photo.`
                            : `Drag inside the image, pick Surface Y, or use Landmark Calibration to align the ${chunkSpan}×${chunkSpan} chunk cut cleanly.`}
                        </p>
                      </>
                    )}

                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        disabled={shotBusy}
                        onClick={() =>
                          void commitScreenshotUpload(
                            pendingScreenshot.dataUrl,
                            cropZoomMul,
                            cropOffsetX,
                            cropOffsetY
                          )
                        }
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg cursor-pointer"
                      >
                        <Check className="w-4 h-4" />
                        <span>
                          {shotBusy
                            ? 'Applying...'
                            : smartHarvestActive && pendingSmartGrid
                            ? `Smart Cut ${pendingSmartGrid.totalChunks} Chunks`
                            : autoCutPerChunk && chunkSpan > 1
                            ? `Crop & Cut ${chunkSpan * chunkSpan} Chunks`
                            : 'Apply Crop & Save'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={shotBusy}
                        onClick={() => {
                          setPendingScreenshot(null);
                          setAlignToolMode('none');
                          setCalPtAImg(null);
                        }}
                        className="px-3 py-2 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg border border-slate-600 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Upload Worldfile / .mcworld Panel (Operators Only) */}
      {!isFullView && canEdit && showUploadPanel === 'worldfile' && (
        <div className="bg-white border border-slate-300 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <FileCode2 className="w-4 h-4 text-slate-800" />
                <span>Import .mcworld Packages, .mca Regions, JSON Exports, or Coordinate Lists</span>
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Drop Bedrock <span className="font-mono">.mcworld</span> / <span className="font-mono">.zip</span> world archives (auto-reads <span className="font-mono">level.dat</span> spawn &amp; borders, <span className="font-mono">levelname.txt</span>, <span className="font-mono">db/</span> &amp; bundled regions), Anvil <span className="font-mono">r.*.mca</span> files, JSON zone exports, or CSV/TXT coordinate lines.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowUploadPanel('none')}
              className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>Select Worldfiles (.mcworld, .zip, .mca, .json, .txt)</span>
              <input
                type="file"
                multiple
                accept=".mcworld,.zip,.mca,.json,.txt,.csv"
                onChange={(e) => void handleWorldfileUpload(e.target.files)}
                className="sr-only"
              />
            </label>
            {worldfileImportPreview.length > 0 && (
              <button
                type="button"
                disabled={worldfileBusy}
                onClick={() => void commitWorldfileImport()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-60 cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>
                  {worldfileBusy
                    ? 'Saving to Registry...'
                    : `Save ${worldfileImportPreview.length} Parsed Zone(s) to Map`}
                </span>
              </button>
            )}
          </div>

          {mcworldPreviewMeta && (
            <div className="flex flex-wrap items-center gap-3 bg-slate-50 border border-slate-200 rounded-lg p-3">
              {mcworldPreviewMeta.iconDataUrl && (
                <img
                  src={mcworldPreviewMeta.iconDataUrl}
                  alt={mcworldPreviewMeta.worldName}
                  className="w-16 h-10 object-cover rounded border border-slate-300 shrink-0"
                />
              )}
              <div className="text-xs space-y-0.5 min-w-0 flex-1">
                <p className="font-semibold text-slate-900">
                  {mcworldPreviewMeta.worldName}{' '}
                  <span className="font-mono text-[11px] text-blue-700">
                    ({mcworldPreviewMeta.edition}
                    {mcworldPreviewMeta.gameTypeLabel ? ` · ${mcworldPreviewMeta.gameTypeLabel}` : ''})
                  </span>
                </p>
                <p className="font-mono text-[11px] text-slate-600 tabular-nums">
                  {mcworldPreviewMeta.spawn
                    ? `Spawn: (${mcworldPreviewMeta.spawn.x}, ${mcworldPreviewMeta.spawn.y}, ${mcworldPreviewMeta.spawn.z})`
                    : 'No level.dat spawn coordinate'}
                  {mcworldPreviewMeta.seed ? ` · Seed: ${mcworldPreviewMeta.seed}` : ''}
                  {mcworldPreviewMeta.dbFileCount > 0
                    ? ` · LevelDB: ${mcworldPreviewMeta.dbFileCount} files (${(mcworldPreviewMeta.dbTotalBytes / 1024).toFixed(1)} KB)`
                    : ''}
                </p>
              </div>
              {mcworldPreviewMeta.seed && (
                <button
                  type="button"
                  onClick={() => {
                    setWorldSeed(mcworldPreviewMeta.seed || '0');
                    const matchedVer =
                      mcworldPreviewMeta.edition === 'Java' ? 'java-1.21' : 'bedrock-1.21';
                    setWorldVersion(matchedVer);
                    if (mcworldPreviewMeta.spawn) {
                      const sc = worldToChunk(
                        mcworldPreviewMeta.spawn.x,
                        mcworldPreviewMeta.spawn.z
                      );
                      setSelectedChunkX(sc.chunkX);
                      setSelectedChunkZ(sc.chunkZ);
                    }
                    setShowSeedBaseLayer(true);
                    notify(
                      `Applied .mcworld seed "${mcworldPreviewMeta.seed}" (${mcworldPreviewMeta.edition}) to Seed Base Map`,
                      'success'
                    );
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md cursor-pointer shrink-0"
                >
                  Use .mcworld Seed on Map
                </button>
              )}
            </div>
          )}

          {worldfileSummary && (
            <p className="text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3">
              {worldfileSummary}
            </p>
          )}
        </div>
      )}

      {/* Simplified Per-Type Entry / Edit Menu OR Citizen Shop Owner Store Editor */}
      {!isFullView && showEditor && (canEdit || isCitizenShopOwner) && (
        <form
          onSubmit={(e) => void handleSaveFeature(e)}
          className="bg-white border border-slate-300 rounded-xl p-4 sm:p-5 space-y-4 shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {!canEdit
                  ? editingFeatureId
                    ? 'Manage My Shop Info & Location'
                    : 'Pin My Shop on World Map'
                  : editingFeatureId
                  ? `Edit ${
                      editorMenuGroup === 'road'
                        ? 'Road / Highway'
                        : editorMenuGroup === 'plot'
                        ? 'Plot / Land'
                        : editorMenuGroup === 'store'
                        ? 'Store / Shop'
                        : editorMenuGroup === 'housing'
                        ? 'Housing / Address'
                        : 'District / Border'
                    }`
                  : `Add ${
                      editorMenuGroup === 'road'
                        ? 'Road / Highway'
                        : editorMenuGroup === 'plot'
                        ? 'Plot / Land'
                        : editorMenuGroup === 'store'
                        ? 'Store / Shop'
                        : editorMenuGroup === 'housing'
                        ? 'Housing / Address'
                        : 'District / Border'
                    }`}
              </h3>
              {!canEdit && (
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Shop Owner Edit Mode — click the map to pin your shop or update store info.
                </p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const cx = Math.round(centerWorld.x);
                  const cz = Math.round(centerWorld.z);
                  const r = editorMenuGroup === 'store' ? Math.max(0, Number(storeRadius) || 3) : 3;
                  setFMinX(String(cx - r));
                  setFMaxX(String(cx + r));
                  setFMinZ(String(cz - r));
                  setFMaxZ(String(cz + r));
                  notify(`Moved coordinates to map center (${cx}, ${cz})`, 'info');
                }}
                className="px-2.5 py-1 text-[11px] font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 cursor-pointer"
              >
                Use Map Center
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowEditor(false);
                  setMapToolMode('none');
                  setPickBoxCorner1(null);
                }}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Per-Type Menu Switcher for Operators */}
          {canEdit && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 bg-slate-100 p-1 rounded-lg border border-slate-200">
              {(
                [
                  { group: 'road', label: 'Roads / Highway', defaultKind: 'highway', icon: Route },
                  { group: 'plot', label: 'Plots / Land', defaultKind: 'ready_to_claim_plot', icon: Layers },
                  { group: 'store', label: 'Shops & Offices', defaultKind: 'store', icon: Store },
                  { group: 'housing', label: 'Housing / Apts', defaultKind: 'housing_area', icon: Home },
                  { group: 'zone', label: 'Districts / Borders', defaultKind: 'district', icon: MapPin },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = editorMenuGroup === tab.group;
                return (
                  <button
                    key={tab.group}
                    type="button"
                    onClick={() => {
                      setEditorMenuGroup(tab.group);
                      if (kindToMenuGroup(fKind) !== tab.group) {
                        setFKind(tab.defaultKind);
                        setFStatus(
                          tab.defaultKind === 'ready_to_claim_plot'
                            ? 'Claimable'
                            : tab.defaultKind === 'store'
                            ? 'Open Now'
                            : 'Mapped'
                        );
                      }
                    }}
                    className={`flex items-center justify-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* 1. ROADS & HIGHWAYS MENU */}
          {canEdit && editorMenuGroup === 'road' && (() => {
            const parsedPts = parsePointsText3D(fPointsText, Number(drawToolY) || 65);
            const isClosed = isClosedPolygonPoints(parsedPts);
            return (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Road Type</label>
                    <select
                      value={fKind === 'road' ? 'road' : 'highway'}
                      onChange={(e) => setFKind(e.target.value as MapFeatureKind)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="highway">Highway / Express Route</option>
                      <option value="road">Street / Local Road</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Road / Highway Name *</label>
                    <input
                      type="text"
                      required
                      value={fName}
                      onChange={(e) => {
                        setFName(e.target.value);
                        setFRoadName(e.target.value);
                      }}
                      placeholder="e.g. Route 1 East or Oakridge Ave"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Status</label>
                    <input
                      type="text"
                      value={fStatus}
                      onChange={(e) => setFStatus(e.target.value)}
                      placeholder="Open / Under Construction"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                </div>
                <CascadingLocationFields
                  compact
                  territories={territories}
                  mapFeatures={mapFeatures}
                  plots={plots}
                  areaCode={fAreaCode}
                  onChangeAreaCode={setFAreaCode}
                  districtName={fDistrictName}
                  onChangeDistrictName={setFDistrictName}
                  roadName={fRoadName}
                  onChangeRoadName={setFRoadName}
                  sectionName={fSectionName}
                  onChangeSectionName={setFSectionName}
                  buildingName={fBuildingOrComplex}
                  onChangeBuildingName={setFBuildingOrComplex}
                  hideRoadName
                  hideBuildingName
                  hideStreetAddress
                  hideFloorOrUnit
                />

                <div className="bg-sky-50/70 border border-sky-200 rounded-lg p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-sky-950">
                        One-Side Border + Auto Offset Builder
                      </p>
                      <p className="text-[11px] text-sky-800">
                        Draw or paste just ONE edge of the road (`X,Y,Z; X,Y,Z...`), enter width like <code className="font-mono font-bold">-3</code> (left) or <code className="font-mono font-bold">+3</code> (right), and click Build Other Side to close the loop automatically.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleStartMapTool('draw_poly')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-md cursor-pointer"
                      >
                        <Crosshair className="w-3.5 h-3.5" />
                        <span>Draw Edge on Map</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleLoadRoadOffsetExample}
                        className="px-2.5 py-1.5 text-xs font-semibold text-sky-900 bg-white border border-sky-300 hover:bg-sky-100 rounded-md cursor-pointer"
                      >
                        Load Example
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-medium text-slate-700">
                        Edge / Border Points (X,Y,Z separated by `;`)
                      </label>
                      <span className="text-[11px] font-mono font-semibold text-sky-900 tabular-nums">
                        {parsedPts.length} pt{parsedPts.length === 1 ? '' : 's'}
                        {isClosed ? ' · Closed Border Loop' : parsedPts.length >= 2 ? ' · Single Open Edge' : ''}
                      </span>
                    </div>
                    <textarea
                      rows={2}
                      value={fPointsText}
                      onChange={(e) => {
                        const txt = e.target.value;
                        setPreOffsetPointsBackup(null);
                        setFPointsText(txt);
                        const pts = parsePointsText3D(txt, Number(drawToolY) || 65);
                        if (pts.length > 0) applyBoundsFromPointList(pts);
                      }}
                      placeholder="-6,123,43; -6,123,60; -6,124,60; ...; 38,116,74"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end text-xs">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Offset Width (- left / + right)
                      </label>
                      <input
                        type="number"
                        value={borderOffsetValue}
                        onChange={(e) => setBorderOffsetValue(e.target.value)}
                        placeholder="-3"
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Offset Side Mode
                      </label>
                      <select
                        value={borderOffsetAxis}
                        onChange={(e) => setBorderOffsetAxis(e.target.value as BorderOffsetAxis)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      >
                        <option value="auto_left_right">Auto Left / Right of Path</option>
                        <option value="x">Fixed X Shift (+/- X)</option>
                        <option value="z">Fixed Z Shift (+/- Z)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        +Y Thickness (Optional)
                      </label>
                      <input
                        type="number"
                        value={borderYThickness}
                        onChange={(e) => setBorderYThickness(e.target.value)}
                        placeholder="0"
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleGenerateBorderOffset()}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer whitespace-nowrap"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Build Other Side</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const flipped = -(Number(borderOffsetValue) || 3);
                          setBorderOffsetValue(String(flipped));
                          handleGenerateBorderOffset(flipped);
                        }}
                        title="Flip left vs right offset direction"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 rounded-md cursor-pointer"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5" />
                        <span>Flip ±</span>
                      </button>
                      {preOffsetPointsBackup && (
                        <button
                          type="button"
                          onClick={handleUndoBorderOffset}
                          title="Restore original single edge"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-md cursor-pointer"
                        >
                          <Undo2 className="w-3.5 h-3.5" />
                          <span>Undo</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* 2. PLOTS & LAND MENU */}
          {canEdit && editorMenuGroup === 'plot' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Plot / Land Type</label>
                  <select
                    value={fKind}
                    onChange={(e) => {
                      const nextKind = e.target.value as MapFeatureKind;
                      setFKind(nextKind);
                      if (
                        (nextKind === 'ready_to_claim_plot' ||
                          nextKind === 'ready_house_plot' ||
                          nextKind === 'ready_apt_building_plot' ||
                          nextKind === 'ready_commercial_plot' ||
                          nextKind === 'ready_office_plot' ||
                          nextKind === 'claimable_port') &&
                        (!fStatus || fStatus === 'Mapped')
                      ) {
                        setFStatus('Claimable');
                      }
                    }}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value="ready_to_claim_plot">Ready to Claim Plot (General)</option>
                    <option value="ready_house_plot">Ready to Claim House Plot</option>
                    <option value="ready_apt_building_plot">Ready to Claim Apt / Building Plot</option>
                    <option value="ready_commercial_plot">Ready to Claim Commercial / Shop Bit</option>
                    <option value="ready_office_plot">Ready to Claim Office / Complex Bit</option>
                    <option value="claimable_port">Claimable Port / Dock</option>
                    <option value="taken_plot">Taken Plot</option>
                    <option value="gov_land">Gov Land</option>
                    <option value="private_land">Private Land</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Plot Name / Parcel ID *</label>
                  <input
                    type="text"
                    required
                    value={fName}
                    onChange={(e) => setFName(e.target.value)}
                    placeholder="e.g. Lot A-12, Villa Plot 4, or MC03-001 Lot 2"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Claim / Lease Price (ION)</label>
                  <input
                    type="number"
                    min={0}
                    value={fPriceIon}
                    onChange={(e) => setFPriceIon(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Owner CZ ID (if taken/private)</label>
                  <input
                    type="text"
                    value={fOwnerCz}
                    onChange={(e) => setFOwnerCz(e.target.value)}
                    placeholder="CZ-1001"
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                  />
                </div>
              </div>

              {/* Optional Full Address System for Plots (House / Shop / Bank / Commercial / Apt) */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 font-semibold text-slate-800 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={fPlotIncludeAddress}
                      onChange={(e) => setFPlotIncludeAddress(e.target.checked)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                    <span>Full Address System (City → District → Street → Section → Building + Address) — Optional</span>
                  </label>
                  {fPlotIncludeAddress && (
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-slate-600">Category:</span>
                      <select
                        value={fStoreCategory}
                        onChange={(e) => setFStoreCategory(e.target.value)}
                        className="px-2 py-1 text-xs bg-white border border-slate-300 rounded-md"
                      >
                        <option value="">General Plot</option>
                        <option value="House">House / Residence</option>
                        <option value="Shop">Shop / Retail Lot</option>
                        <option value="Commercial">Commercial Sub-Lot</option>
                        <option value="Bank">Bank / Finance Lot</option>
                        <option value="Apartment">Apartment / Multi-Unit</option>
                        <option value="Gov Office">Gov Office / Public</option>
                      </select>
                    </div>
                  )}
                </div>
                {fPlotIncludeAddress && (
                  <div className="pt-2 border-t border-slate-200 space-y-2.5">
                    <CascadingLocationFields
                      compact
                      territories={territories}
                      mapFeatures={mapFeatures}
                      plots={plots}
                      areaCode={fAreaCode}
                      onChangeAreaCode={setFAreaCode}
                      districtName={fDistrictName}
                      onChangeDistrictName={setFDistrictName}
                      roadName={fRoadName}
                      onChangeRoadName={setFRoadName}
                      sectionName={fSectionName}
                      onChangeSectionName={setFSectionName}
                      buildingName={fBuildingOrComplex}
                      onChangeBuildingName={setFBuildingOrComplex}
                      streetAddress={fStreetAddress}
                      onChangeStreetAddress={setFStreetAddress}
                      floorOrUnit={fFloorOrUnit}
                      onChangeFloorOrUnit={setFFloorOrUnit}
                      onSelectSectionFeature={(sec) => {
                        if (!fAreaCode && sec.areaCode) setFAreaCode(sec.areaCode);
                        if (!fDistrictName && sec.districtName) setFDistrictName(sec.districtName);
                      }}
                    />
                    <QuickAddSubParcelHint
                      sectionFeature={mapFeatures.find(
                        (mf) =>
                          mf.kind === 'section' &&
                          mf.name.trim().toLowerCase() === fSectionName.trim().toLowerCase()
                      )}
                      onUseSectionBounds={(b) => {
                        setFMinX(String(b.minX));
                        setFMaxX(String(b.maxX));
                        setFMinY(String(b.minY));
                        setFMaxY(String(b.maxY));
                        setFMinZ(String(b.minZ));
                        setFMaxZ(String(b.maxZ));
                        notify(`Snapped starter sub-parcel inside ${fSectionName}`, 'success');
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3 flex flex-wrap items-end justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleStartMapTool('pick_box')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-md cursor-pointer"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    <span>Draw 2 Corners on Map</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const b = chunkBounds(selectedChunkX, selectedChunkZ);
                      setFMinX(String(b.minX));
                      setFMaxX(String(b.maxX));
                      setFMinZ(String(b.minZ));
                      setFMaxZ(String(b.maxZ));
                      notify(`Snapped plot to Chunk (${selectedChunkX}, ${selectedChunkZ})`, 'success');
                    }}
                    className="px-2.5 py-1.5 text-xs font-semibold text-amber-950 bg-white border border-amber-300 hover:bg-amber-100 rounded-md cursor-pointer"
                  >
                    Snap to Chunk ({selectedChunkX}, {selectedChunkZ})
                  </button>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Quick 2-Corner Paste</label>
                    <input
                      type="text"
                      value={quickCoordPaste}
                      onChange={(e) => setQuickCoordPaste(e.target.value)}
                      placeholder="15 64 20 to 30 73 35"
                      className="w-44 px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={applyPasteCoords}
                    className="px-2.5 py-1 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
                  >
                    Apply
                  </button>
                  <div className="w-16">
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Min Y</label>
                    <input
                      type="number"
                      value={fMinY}
                      onChange={(e) => setFMinY(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                    />
                  </div>
                  <div className="w-16">
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Max Y</label>
                    <input
                      type="number"
                      value={fMaxY}
                      onChange={(e) => setFMaxY(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 3. STORES, BANKS, AGENT SHOPS & GOV OFFICES MENU (also used for Shop Owners when !canEdit) */}
          {(editorMenuGroup === 'store' || !canEdit) && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                {canEdit && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Place Type *</label>
                    <select
                      value={
                        fKind === 'bank' || fKind === 'agent_shop' || fKind === 'gov_office'
                          ? fKind
                          : 'store'
                      }
                      onChange={(e) => {
                        const k = e.target.value as MapFeatureKind;
                        setFKind(k);
                        if (k !== 'store') setFMerchantDocId('');
                        if (k !== 'agent_shop' && k !== 'gov_office') setFStaffDocId('');
                        if (k !== 'bank') setFBranchCode('');
                      }}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="store">Retail Store / Merchant Shop</option>
                      <option value="bank">Bank / Civic Bank Branch (BR-)</option>
                      <option value="agent_shop">Agent Shop (Gov Agent SH-)</option>
                      <option value="gov_office">Government Office / Building (GO-)</option>
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {fKind === 'bank' && canEdit
                      ? 'Bank / Branch Name *'
                      : fKind === 'agent_shop' && canEdit
                      ? 'Agent Shop Name *'
                      : fKind === 'gov_office' && canEdit
                      ? 'Gov Office Name *'
                      : 'Store / Shop Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={fName}
                    onChange={(e) => setFName(e.target.value)}
                    placeholder={
                      fKind === 'bank' && canEdit
                        ? 'e.g. Civic Reserve Central Vault'
                        : fKind === 'gov_office' && canEdit
                        ? 'e.g. Central Registry D3'
                        : fKind === 'agent_shop' && canEdit
                        ? 'e.g. Apex Transit & Doc Counter'
                        : 'e.g. Apex Tools & Armor'
                    }
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Category / Service</label>
                  <input
                    type="text"
                    value={fStoreCategory}
                    onChange={(e) => setFStoreCategory(e.target.value)}
                    placeholder={
                      fKind === 'bank' && canEdit
                        ? 'e.g. Exchange, Vault, ATM'
                        : fKind === 'gov_office' && canEdit
                        ? 'e.g. Docs, Tax, Customs'
                        : fKind === 'agent_shop' && canEdit
                        ? 'e.g. Passes, Permits, Cash Desk'
                        : 'e.g. Food, Armor, Trade'
                    }
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Status / Hours</label>
                  <input
                    type="text"
                    value={fStatus}
                    onChange={(e) => setFStatus(e.target.value)}
                    placeholder="Open Now / 24h"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
                {canEdit && fKind === 'bank' ? (
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Linked Civic Bank Branch (BR-)</label>
                    <select
                      value={fBranchCode}
                      onChange={(e) => {
                        const code = e.target.value;
                        setFBranchCode(code);
                        const match = branches.find((br) => (br.branchCode || br.docId) === code);
                        if (match) {
                          if (!fName.trim()) setFName(match.branchName || match.docId);
                          if (!fAreaCode.trim() && match.areaCode) setFAreaCode(match.areaCode);
                          if (!fStoreCategory.trim()) setFStoreCategory('Civic Bank Branch');
                        }
                      }}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    >
                      <option value="">None / Standalone Bank Building</option>
                      {branches.map((br) => {
                        const code = br.branchCode || br.docId;
                        return (
                          <option key={br.id} value={code}>
                            {code} — {br.branchName || 'Civic Bank'} ({br.areaCode || 'All'})
                          </option>
                        );
                      })}
                    </select>
                  </div>
                ) : canEdit && fKind === 'agent_shop' ? (
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Linked Agent Shop (SH- ID)</label>
                    <select
                      value={fStaffDocId}
                      onChange={(e) => {
                        const docId = e.target.value;
                        setFStaffDocId(docId);
                        const match = shops.find((s) => s.docId === docId);
                        if (match) {
                          if (!fName.trim()) setFName(match.name);
                          if (!fAreaCode.trim()) setFAreaCode(match.areaCode);
                          if (!fOwnerCz.trim() && match.ownerCitizenDocId) setFOwnerCz(match.ownerCitizenDocId);
                          if (!fStoreCategory.trim()) setFStoreCategory('Agent Shop');
                        }
                      }}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    >
                      <option value="">None / Unlinked</option>
                      {shops.map((sh) => (
                        <option key={sh.id} value={sh.docId}>
                          {sh.docId} — {sh.name} ({sh.areaCode})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : canEdit && fKind === 'gov_office' ? (
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Linked Gov Office (GO- ID)</label>
                    <select
                      value={fStaffDocId}
                      onChange={(e) => {
                        const docId = e.target.value;
                        setFStaffDocId(docId);
                        const match = buildings.find((b) => b.docId === docId);
                        if (match) {
                          if (!fName.trim()) setFName(match.name);
                          if (!fAreaCode.trim()) setFAreaCode(match.areaCode);
                          if (!fStoreCategory.trim()) setFStoreCategory('Government Office');
                        }
                      }}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    >
                      <option value="">None / Unlinked</option>
                      {buildings.map((go) => (
                        <option key={go.id} value={go.docId}>
                          {go.docId} — {go.name} ({go.areaCode})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Linked Merchant (MR- ID)</label>
                    <select
                      value={fMerchantDocId}
                      onChange={(e) => setFMerchantDocId(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    >
                      {canEdit && <option value="">None / Unlinked</option>}
                      {(canEdit ? merchants : ownedMerchants).map((mr) => (
                        <option key={mr.id} value={mr.docId}>
                          {mr.docId} — {mr.businessName || 'Merchant'}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5">
                <CascadingLocationFields
                  compact
                  territories={territories}
                  mapFeatures={mapFeatures}
                  plots={plots}
                  areaCode={fAreaCode}
                  onChangeAreaCode={setFAreaCode}
                  districtName={fDistrictName}
                  onChangeDistrictName={setFDistrictName}
                  roadName={fRoadName}
                  onChangeRoadName={setFRoadName}
                  sectionName={fSectionName}
                  onChangeSectionName={setFSectionName}
                  buildingName={fBuildingOrComplex}
                  onChangeBuildingName={setFBuildingOrComplex}
                  streetAddress={fStreetAddress}
                  onChangeStreetAddress={setFStreetAddress}
                  floorOrUnit={fFloorOrUnit}
                  onChangeFloorOrUnit={setFFloorOrUnit}
                  onSelectSectionFeature={(sec) => {
                    if (!fAreaCode && sec.areaCode) setFAreaCode(sec.areaCode);
                    if (!fDistrictName && sec.districtName) setFDistrictName(sec.districtName);
                  }}
                />
                <QuickAddSubParcelHint
                  sectionFeature={mapFeatures.find(
                    (mf) =>
                      mf.kind === 'section' &&
                      mf.name.trim().toLowerCase() === fSectionName.trim().toLowerCase()
                  )}
                  onUseSectionBounds={(b) => {
                    setFMinX(String(b.minX));
                    setFMaxX(String(b.maxX));
                    setFMinY(String(b.minY));
                    setFMaxY(String(b.maxY));
                    setFMinZ(String(b.minZ));
                    setFMaxZ(String(b.maxZ));
                    notify(`Snapped starter bit inside ${fSectionName}`, 'success');
                  }}
                />
              </div>

              <div className="bg-rose-50/70 border border-rose-200 rounded-lg p-3 flex flex-wrap items-end justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleStartMapTool('pick_pin')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-md cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>
                      {canEdit ? 'Click Shop / Office Location on Map' : 'Click Store Location on Map'}
                    </span>
                  </button>
                  <span className="text-[11px] font-mono text-rose-900">
                    Box X[{fMinX}..{fMaxX}] Z[{fMinZ}..{fMaxZ}]
                  </span>
                </div>
                <div className="flex items-end gap-2">
                  <div className="w-24">
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Pin Radius (±blk)</label>
                    <input
                      type="number"
                      min={0}
                      max={32}
                      value={storeRadius}
                      onChange={(e) => setStoreRadius(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                    />
                  </div>
                  <div className="w-16">
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Min Y</label>
                    <input
                      type="number"
                      value={fMinY}
                      onChange={(e) => setFMinY(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                    />
                  </div>
                  <div className="w-16">
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Max Y</label>
                    <input
                      type="number"
                      value={fMaxY}
                      onChange={(e) => setFMaxY(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 4. HOUSING, OFFICE BUILDINGS & ADDRESSES MENU */}
          {canEdit && editorMenuGroup === 'housing' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Building / Housing Type</label>
                  <select
                    value={fKind}
                    onChange={(e) => setFKind(e.target.value as MapFeatureKind)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value="housing_area">Housing Area / Subdivision</option>
                    <option value="apartment">Apartment Building / Complex</option>
                    <option value="office_building">Office Building / Commercial Complex</option>
                    <option value="address">Street Address Pin</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Place / Building Name *</label>
                  <input
                    type="text"
                    required
                    value={fName}
                    onChange={(e) => {
                      setFName(e.target.value);
                      if (fKind === 'apartment' || fKind === 'office_building') {
                        setFBuildingOrComplex(e.target.value);
                      }
                    }}
                    placeholder="e.g. Emerald Heights Apts or MC03 Commerce Tower"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5">
                <CascadingLocationFields
                  compact
                  territories={territories}
                  mapFeatures={mapFeatures}
                  plots={plots}
                  areaCode={fAreaCode}
                  onChangeAreaCode={setFAreaCode}
                  districtName={fDistrictName}
                  onChangeDistrictName={setFDistrictName}
                  roadName={fRoadName}
                  onChangeRoadName={setFRoadName}
                  sectionName={fSectionName}
                  onChangeSectionName={setFSectionName}
                  buildingName={fBuildingOrComplex}
                  onChangeBuildingName={setFBuildingOrComplex}
                  streetAddress={fStreetAddress}
                  onChangeStreetAddress={setFStreetAddress}
                  floorOrUnit={fFloorOrUnit}
                  onChangeFloorOrUnit={setFFloorOrUnit}
                  onSelectSectionFeature={(sec) => {
                    if (!fAreaCode && sec.areaCode) setFAreaCode(sec.areaCode);
                    if (!fDistrictName && sec.districtName) setFDistrictName(sec.districtName);
                  }}
                />
                <QuickAddSubParcelHint
                  sectionFeature={mapFeatures.find(
                    (mf) =>
                      mf.kind === 'section' &&
                      mf.name.trim().toLowerCase() === fSectionName.trim().toLowerCase()
                  )}
                  onUseSectionBounds={(b) => {
                    setFMinX(String(b.minX));
                    setFMaxX(String(b.maxX));
                    setFMinY(String(b.minY));
                    setFMaxY(String(b.maxY));
                    setFMinZ(String(b.minZ));
                    setFMaxZ(String(b.maxZ));
                    notify(`Snapped starter bit inside ${fSectionName}`, 'success');
                  }}
                />
              </div>

              <div className="bg-orange-50/70 border border-orange-200 rounded-lg p-3 flex flex-wrap items-end justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleStartMapTool('pick_box')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-orange-700 hover:bg-orange-800 rounded-md cursor-pointer"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    <span>Draw Footprint on Map</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStartMapTool('pick_pin')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-orange-950 bg-white border border-orange-300 hover:bg-orange-100 rounded-md cursor-pointer"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Click Pin</span>
                  </button>
                </div>
                <div className="flex items-end gap-2">
                  <div className="w-16">
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Min Y</label>
                    <input
                      type="number"
                      value={fMinY}
                      onChange={(e) => setFMinY(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                    />
                  </div>
                  <div className="w-16">
                    <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Max Y</label>
                    <input
                      type="number"
                      value={fMaxY}
                      onChange={(e) => setFMaxY(e.target.value)}
                      className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 5. DISTRICTS, BORDERS & CHECKPOINTS MENU */}
          {canEdit && editorMenuGroup === 'zone' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Zone / Border Type</label>
                  <select
                    value={fKind}
                    onChange={(e) => setFKind(e.target.value as MapFeatureKind)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value="district">District / Area Name</option>
                    <option value="section">Section / Claimable Plot Area (e.g. MC03-001)</option>
                    <option value="city_boundary">City / Town Boundary</option>
                    <option value="border">Border / Wall</option>
                    <option value="checkpoint">Checkpoint / Toll Gate</option>
                    <option value="landmark">Landmark / Civic Site</option>
                    <option value="building">Commercial / Gov Building</option>
                    <option value="no_info">No Info / Unsurveyed</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {fKind === 'section' ? 'Section Code / Name * (e.g. MC03-001)' : 'Zone / Label Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={fName}
                    onChange={(e) => {
                      setFName(e.target.value);
                      if (fKind === 'section') setFSectionName(e.target.value);
                      if (fKind === 'district') setFDistrictName(e.target.value);
                    }}
                    placeholder={
                      fKind === 'section'
                        ? 'e.g. MC03-001'
                        : 'e.g. North Market District, Sector B-2'
                    }
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Status</label>
                  <input
                    type="text"
                    value={fStatus}
                    onChange={(e) => setFStatus(e.target.value)}
                    placeholder="Mapped / Claimable / Restricted"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
              </div>
              <CascadingLocationFields
                compact
                territories={territories}
                mapFeatures={mapFeatures}
                plots={plots}
                areaCode={fAreaCode}
                onChangeAreaCode={setFAreaCode}
                districtName={fDistrictName}
                onChangeDistrictName={setFDistrictName}
                roadName={fRoadName}
                onChangeRoadName={setFRoadName}
                sectionName={fSectionName}
                onChangeSectionName={setFSectionName}
                buildingName={fBuildingOrComplex}
                onChangeBuildingName={setFBuildingOrComplex}
                hideStreetAddress
                hideFloorOrUnit
                hideBuildingName={fKind === 'district' || fKind === 'city_boundary' || fKind === 'section'}
                hideSectionName={fKind === 'district' || fKind === 'city_boundary' || fKind === 'section'}
              />

              <div className="bg-indigo-50/70 border border-indigo-200 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleStartMapTool('pick_box')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-indigo-700 hover:bg-indigo-800 rounded-md cursor-pointer"
                  >
                    <Crosshair className="w-3.5 h-3.5" />
                    <span>Draw 2-Corner Box on Map</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStartMapTool('draw_poly')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-950 bg-white border border-indigo-300 hover:bg-indigo-100 rounded-md cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Draw Multi-Point Border</span>
                  </button>
                </div>
                <span className="text-[11px] font-mono text-indigo-900">
                  Box X[{fMinX}..{fMaxX}] Z[{fMinZ}..{fMaxZ}]
                </span>
              </div>
            </div>
          )}

          {/* Shared PIN Summary + Collapsible Exact Coordinates Override */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 font-mono text-slate-800 tabular-nums">
              <span className="font-semibold text-blue-900">
                Auto PIN {editorAutoPin.pinRangeLabel}
              </span>
              <span className="text-slate-400">·</span>
              <span>
                X[{fMinX}..{fMaxX}] Y[{fMinY}..{fMaxY}] Z[{fMinZ}..{fMaxZ}]
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowManualCoords((v) => !v)}
              className="text-[11px] font-semibold text-blue-700 hover:text-blue-900 cursor-pointer"
            >
              {showManualCoords ? 'Hide Exact Coordinates' : 'Edit Exact Box / Points Manually'}
            </button>
          </div>

          {showManualCoords && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-3 text-xs">
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                {[
                  { label: 'Min X', val: fMinX, set: setFMinX },
                  { label: 'Max X', val: fMaxX, set: setFMaxX },
                  { label: 'Min Y', val: fMinY, set: setFMinY },
                  { label: 'Max Y', val: fMaxY, set: setFMaxY },
                  { label: 'Min Z', val: fMinZ, set: setFMinZ },
                  { label: 'Max Z', val: fMaxZ, set: setFMaxZ },
                ].map((fld) => (
                  <div key={fld.label}>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      {fld.label}
                    </label>
                    <input
                      type="number"
                      required
                      value={fld.val}
                      onChange={(e) => fld.set(e.target.value)}
                      className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                    />
                  </div>
                ))}
              </div>
              {canEdit && (
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Raw Multi-Point Coordinates (X,Y,Z; X,Y,Z — max 60 pts)
                  </label>
                  <input
                    type="text"
                    value={fPointsText}
                    onChange={(e) => {
                      setFPointsText(e.target.value);
                      const pts = parsePointsText3D(e.target.value, Number(fMinY) || 64);
                      if (pts.length > 0) applyBoundsFromPointList(pts);
                    }}
                    placeholder="-6,123,43; -6,123,60; ..."
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                  />
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[220px]">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Notes</label>
              <input
                type="text"
                maxLength={300}
                value={fNotes}
                onChange={(e) => setFNotes(e.target.value)}
                placeholder="Speed limits, store hours, floor count, build notes..."
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              />
            </div>
            <button
              type="submit"
              disabled={savingFeature}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 cursor-pointer"
            >
              {savingFeature ? 'Saving...' : editingFeatureId ? 'Save Changes' : 'Save to Map'}
            </button>
          </div>
        </form>
      )}

      {/* PIN Code Lookup Action Strip (Studio mode) */}
      {!isFullView && !isMapFocusedLayout && searchedPinTarget && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 bg-blue-50 border border-blue-200 rounded-lg text-xs">
          <div className="font-mono text-blue-950 tabular-nums">
            <strong>PIN {searchedPinTarget.pinCode}</strong> · Chunk ({searchedPinTarget.chunkX}, {searchedPinTarget.chunkZ}) · Blocks X[{searchedPinTarget.minX}..{searchedPinTarget.maxX}] Z[{searchedPinTarget.minZ}..{searchedPinTarget.maxZ}]
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                focusBox(
                  searchedPinTarget.minX,
                  searchedPinTarget.maxX,
                  searchedPinTarget.minZ,
                  searchedPinTarget.maxZ
                );
                setShowChunkGrid(true);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer whitespace-nowrap"
            >
              <Navigation className="w-3 h-3" />
              <span>Locate on Map</span>
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setSelectedChunkX(searchedPinTarget.chunkX);
                  setSelectedChunkZ(searchedPinTarget.chunkZ);
                  setShowUploadPanel('screenshot');
                  focusBox(
                    searchedPinTarget.minX,
                    searchedPinTarget.maxX,
                    searchedPinTarget.minZ,
                    searchedPinTarget.maxZ
                  );
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-900 bg-white border border-blue-300 hover:bg-blue-100 rounded-md cursor-pointer whitespace-nowrap"
              >
                <Camera className="w-3 h-3" />
                <span>Target Chunk Photo</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Live Location Breadcrumb Strip (Studio mode) */}
      {!isFullView && !isMapFocusedLayout && activeBreadcrumb && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs">
          <div className="flex flex-wrap items-center gap-1.5 text-slate-700">
            <MapPin className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <span className="font-semibold text-slate-900">
              {hoverCoords ? `At (${hoverCoords.x}, ${hoverCoords.z}):` : 'Location:'}
            </span>
            <span className="font-mono font-semibold text-blue-800 tabular-nums">
              PIN {activeBreadcrumb.pinCode}
            </span>
            {activeBreadcrumb.parts.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>{activeBreadcrumb.parts.join(' · ')}</span>
              </>
            )}
          </div>
          {activeBreadcrumb.stackedPlotsCount > 0 && (
            <span className="font-mono text-[11px] font-semibold text-amber-800">
              {activeBreadcrumb.stackedPlotsCount} plot deed{activeBreadcrumb.stackedPlotsCount === 1 ? '' : 's'} at this footprint
            </span>
          )}
        </div>
      )}

      {/* Main Canvas + Inspector Layout */}
      <div className={isFullView ? 'flex-1 min-h-0 flex' : 'grid grid-cols-1 xl:grid-cols-12 gap-4'}>
        {/* Interactive Map Canvas */}
        <div
          className={
            isFullView
              ? 'flex-1 h-full flex flex-col overflow-hidden relative'
              : `${isMapFocusedLayout ? 'xl:col-span-12' : 'xl:col-span-8'} bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col`
          }
        >
          {!isMapFocusedLayout && (
            <div className="px-3.5 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2.5 font-mono text-slate-700 tabular-nums">
                <span className="font-semibold text-slate-900">
                  {hoverCoords
                    ? `X ${hoverCoords.x}, Z ${hoverCoords.z} · Chunk (${cursorChunk?.chunkX ?? 0}, ${cursorChunk?.chunkZ ?? 0}) · PIN ${chunkToPinCode(cursorChunk?.chunkX ?? 0, cursorChunk?.chunkZ ?? 0)}`
                    : 'Drag to pan · Scroll to zoom'}
                </span>
                {!seedViewDisabledForEveryone && cursorRenderCtx && cursorRenderCtx.renderState !== 'rendered' && (
                  <>
                    <span className="text-slate-400">·</span>
                    <span
                      className={
                        cursorRenderCtx.renderState === 'non_render'
                          ? 'text-red-700 font-semibold'
                          : 'text-indigo-700 font-semibold'
                      }
                    >
                      {cursorRenderCtx.renderState === 'non_render'
                        ? 'Non-Render Cutoff'
                        : `Under Render (${cursorRenderCtx.versionId})`}
                    </span>
                  </>
                )}
                <span className="text-slate-400">·</span>
                <span>
                  {seedViewDisabledForEveryone
                    ? 'Grass Base (Seed Off)'
                    : `Base ${worldSeed || '0'} (${getVersionPreset(worldVersion).edition})`}
                </span>
                <span className="text-slate-400">·</span>
                <span>{zoom.toFixed(2)} px/blk</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(48, z * 1.25))}
                  className="p-1.5 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                  title="Zoom In"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.15, z / 1.25))}
                  className="p-1.5 bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                  title="Zoom Out"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={fitAllBounds}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                >
                  <Maximize2 className="w-3 h-3" />
                  <span>Fit All</span>
                </button>
              </div>
            </div>
          )}

          <div
            ref={viewportRef}
            onWheel={handleWheel}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
            className={`relative w-full select-none overflow-hidden touch-none ${
              seedViewDisabledForEveryone ? 'bg-[#6ba649]' : 'bg-[#f8fafc]'
            } ${
              isFullView
                ? 'flex-1 h-full'
                : isMapFocusedLayout
                ? 'h-[620px] sm:h-[700px]'
                : 'h-[500px] sm:h-[560px]'
            } ${
              mapToolMode !== 'none'
                ? 'cursor-crosshair'
                : isDragging
                ? 'cursor-grabbing'
                : 'cursor-grab'
            }`}
          >
            {/* Interactive Map Multi-Tool HUD Banner */}
            {mapToolMode !== 'none' && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                className="absolute top-3 left-1/2 -translate-x-1/2 z-30 max-w-[96%] bg-slate-900/95 text-white border border-slate-700 rounded-xl shadow-xl px-3.5 py-2.5 flex flex-wrap items-center gap-2 text-xs"
              >
                {mapToolMode === 'draw_poly' && (() => {
                  const activePts = parsePointsText3D(
                    preOffsetPointsBackup ?? fPointsText,
                    Number(drawToolY) || 65
                  );
                  return (
                    <>
                      <span className="font-semibold text-sky-300 flex items-center gap-1.5">
                        <Crosshair className="w-3.5 h-3.5" />
                        <span>Multi-Tool Draw Edge</span>
                      </span>
                      <span className="font-mono bg-slate-800 px-2 py-0.5 rounded text-[11px] tabular-nums">
                        {activePts.length} pt{activePts.length === 1 ? '' : 's'}
                      </span>
                      <label className="flex items-center gap-1 text-[11px] text-slate-300">
                        <span>Y</span>
                        <input
                          type="number"
                          value={drawToolY}
                          onChange={(e) => setDrawToolY(e.target.value)}
                          className="w-14 px-1.5 py-0.5 text-xs font-mono bg-slate-800 border border-slate-600 rounded text-white tabular-nums"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          const basePts = parsePointsText3D(
                            preOffsetPointsBackup ?? fPointsText,
                            Number(drawToolY) || 65
                          );
                          if (basePts.length === 0) return;
                          const next = basePts.slice(0, -1);
                          setPreOffsetPointsBackup(null);
                          setFPointsText(formatPointsText3D(next));
                          if (next.length > 0) applyBoundsFromPointList(next);
                        }}
                        disabled={activePts.length === 0}
                        className="px-2 py-1 text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded disabled:opacity-40 cursor-pointer"
                      >
                        Undo Point
                      </button>
                      <div className="flex items-center gap-1 border-l border-slate-700 pl-2">
                        <span className="text-[11px] text-slate-300">Offset</span>
                        <input
                          type="number"
                          value={borderOffsetValue}
                          onChange={(e) => setBorderOffsetValue(e.target.value)}
                          className="w-14 px-1.5 py-0.5 text-xs font-mono bg-slate-800 border border-slate-600 rounded text-white tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => handleGenerateBorderOffset()}
                          className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-600 hover:bg-emerald-500 text-white rounded cursor-pointer"
                        >
                          Build Other Side
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const flipped = -(Number(borderOffsetValue) || 3);
                            setBorderOffsetValue(String(flipped));
                            handleGenerateBorderOffset(flipped);
                          }}
                          className="px-2 py-1 text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded cursor-pointer"
                        >
                          Flip ±
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setMapToolMode('none');
                          setShowEditor(true);
                        }}
                        className="px-2.5 py-1 text-[11px] font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded cursor-pointer"
                      >
                        Done → Save
                      </button>
                    </>
                  );
                })()}

                {mapToolMode === 'pick_box' && (
                  <>
                    <span className="font-semibold text-amber-300 flex items-center gap-1.5">
                      <Crosshair className="w-3.5 h-3.5" />
                      <span>
                        {pickBoxCorner1
                          ? `Corner 1 pinned (${pickBoxCorner1.x}, ${pickBoxCorner1.z}) — click opposite corner`
                          : '2-Corner Box: click first corner on the map'}
                      </span>
                    </span>
                  </>
                )}

                {mapToolMode === 'pick_pin' && (
                  <span className="font-semibold text-rose-300 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5" />
                    <span>Click directly on the map to pin this location</span>
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMapToolMode('none');
                    setPickBoxCorner1(null);
                    setShowEditor(true);
                  }}
                  className="px-2 py-1 text-[11px] font-semibold text-slate-300 hover:text-white bg-slate-800 border border-slate-700 rounded cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Map Mode & Full Map View Floating Google-Maps-Style Top Search & Filter Bar */}
            {isMapFocusedLayout && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none"
              >
                <div className="pointer-events-auto flex flex-wrap items-center gap-2 max-w-full">
                  <div className="relative flex items-center bg-white/95 backdrop-blur-xs border border-slate-300 rounded-lg shadow-md w-64 sm:w-80">
                    <Search className="w-4 h-4 text-slate-500 ml-3 shrink-0" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search places, stores, roads, PIN..."
                      className="w-full px-2.5 py-2 text-xs bg-transparent focus:outline-none text-slate-900"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="p-1.5 mr-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                        aria-label="Clear search"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {searchedPinTarget && (
                    <button
                      type="button"
                      onClick={() => {
                        focusBox(
                          searchedPinTarget.minX,
                          searchedPinTarget.maxX,
                          searchedPinTarget.minZ,
                          searchedPinTarget.maxZ
                        );
                        setShowChunkGrid(true);
                      }}
                      className="px-2.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg shadow-md cursor-pointer whitespace-nowrap"
                    >
                      Go PIN {searchedPinTarget.pinCode}
                    </button>
                  )}

                  {/* Map Category Quick Chips */}
                  <div className="hidden md:flex items-center gap-1 bg-white/95 backdrop-blur-xs border border-slate-300 rounded-lg p-1 shadow-md">
                    {(
                      [
                        { id: 'ALL', label: 'All' },
                        { id: 'GROUP_STORES', label: 'Shops, Banks & Offices' },
                        { id: 'GROUP_DISTRICTS', label: 'Districts' },
                        { id: 'GROUP_ROADS', label: 'Roads' },
                        { id: 'GROUP_HOUSING', label: 'Housing & Bldgs' },
                        { id: 'GROUP_PLOTS', label: 'Plots' },
                      ] as const
                    ).map((cat) => {
                      const active = kindFilter === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setKindFilter(cat.id)}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                            active
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {cat.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Top-Right Full View / Exit Actions */}
                <div className="pointer-events-auto flex items-center gap-2">
                  {isCitizenShopOwner && (
                    <button
                      type="button"
                      onClick={handleOpenMyShopEditor}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-rose-900 bg-white/95 border border-rose-300 rounded-lg shadow-md hover:bg-rose-50 cursor-pointer whitespace-nowrap"
                    >
                      <Store className="w-3.5 h-3.5 text-rose-700" />
                      <span>Manage My Shop</span>
                    </button>
                  )}
                  {isFullView ? (
                    <button
                      type="button"
                      onClick={() => setIsFullView(false)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg shadow-md cursor-pointer whitespace-nowrap"
                    >
                      <Minimize2 className="w-3.5 h-3.5" />
                      <span>Exit Full View (Esc)</span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setViewMode('studio')}
                        className="px-3 py-2 text-xs font-semibold text-slate-800 bg-white/95 border border-slate-300 rounded-lg shadow-md hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                      >
                        Atlas Studio
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsFullView(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg shadow-md cursor-pointer whitespace-nowrap"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        <span>Full View</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Map Mode & Full Map View Floating Bottom-Right Layer + Zoom Stack */}
            {isMapFocusedLayout && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute bottom-4 right-3 z-20 flex flex-col items-end gap-2"
              >
                <div className="flex flex-col bg-white/95 backdrop-blur-xs border border-slate-300 rounded-lg shadow-md overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(48, z * 1.28))}
                    className="p-2 text-slate-800 hover:bg-slate-100 border-b border-slate-200 cursor-pointer"
                    title="Zoom In"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.15, z / 1.28))}
                    className="p-2 text-slate-800 hover:bg-slate-100 border-b border-slate-200 cursor-pointer"
                    title="Zoom Out"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={fitAllBounds}
                    className="p-2 text-slate-800 hover:bg-slate-100 cursor-pointer"
                    title="Fit All Mapped Features"
                  >
                    <Compass className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-1.5 bg-white/95 backdrop-blur-xs border border-slate-300 rounded-lg p-1.5 shadow-md text-[11px]">
                  <button
                    type="button"
                    onClick={() => setShowChunkGrid((v) => !v)}
                    className={`px-2 py-1 rounded font-semibold cursor-pointer whitespace-nowrap ${
                      showChunkGrid ? 'bg-indigo-700 text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    16×16 Chunks
                  </button>
                  {overlays.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowOverlaysLayer((v) => !v)}
                      className={`px-2 py-1 rounded font-semibold cursor-pointer whitespace-nowrap ${
                        showOverlaysLayer ? 'bg-teal-700 text-white' : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      Photos
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowGrid((v) => !v)}
                    className={`px-2 py-1 rounded font-semibold cursor-pointer whitespace-nowrap ${
                      showGrid ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    Grid
                  </button>
                  {!seedViewDisabledForEveryone && (
                    <button
                      type="button"
                      onClick={() => setShowSeedBaseLayer((v) => !v)}
                      className={`px-2 py-1 rounded font-semibold cursor-pointer whitespace-nowrap ${
                        showSeedBaseLayer ? 'bg-emerald-700 text-white' : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      Seed
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Map Mode & Full Map View Floating Bottom-Left Coordinate & PIN HUD */}
            {isMapFocusedLayout && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute bottom-4 left-3 z-20 max-w-md bg-slate-900/90 text-white backdrop-blur-xs border border-slate-700 rounded-lg px-3 py-2 text-[11px] font-mono tabular-nums shadow-md space-y-0.5"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">
                    {hoverCoords
                      ? `X ${hoverCoords.x}, Z ${hoverCoords.z}`
                      : `Center ${Math.round(centerWorld.x)}, ${Math.round(centerWorld.z)}`}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span>
                    Chunk ({cursorChunk?.chunkX ?? Math.floor(centerWorld.x / 16)},{' '}
                    {cursorChunk?.chunkZ ?? Math.floor(centerWorld.z / 16)})
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-sky-300 font-bold">
                    PIN{' '}
                    {chunkToPinCode(
                      cursorChunk?.chunkX ?? Math.floor(centerWorld.x / 16),
                      cursorChunk?.chunkZ ?? Math.floor(centerWorld.z / 16)
                    )}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-emerald-300">
                    {seedViewDisabledForEveryone ? 'Grass Base' : `Seed ${worldSeed || '0'}`}
                  </span>
                </div>
                {activeBreadcrumb && activeBreadcrumb.parts.length > 0 && (
                  <p className="font-sans text-[11px] text-slate-200 truncate">
                    {activeBreadcrumb.parts.join(' · ')}
                  </p>
                )}
              </div>
            )}

            {/* Map Mode & Full Map View Floating Place / Plot Card */}
            {isMapFocusedLayout && selected && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute top-16 right-3 z-20 w-80 max-w-[calc(100vw-24px)] bg-white/95 backdrop-blur-xs border border-slate-300 rounded-xl p-3.5 shadow-lg space-y-2.5 text-xs"
              >
                {selected.source === 'feature' ? (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span
                          className={`inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded border ${
                            MAP_KIND_META[selected.item.kind].badgeClass
                          }`}
                        >
                          {MAP_KIND_META[selected.item.kind].label}
                        </span>
                        <h4 className="font-bold text-slate-900 text-sm mt-1 truncate">
                          {selected.item.name}
                        </h4>
                        <p className="font-mono text-[11px] text-slate-600 tabular-nums">
                          {selected.item.docId} · PIN{' '}
                          {selected.item.pinCode ||
                            deriveBoxPinInfo(
                              selected.item.minX,
                              selected.item.maxX,
                              selected.item.minZ,
                              selected.item.maxZ
                            ).primaryPin}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelected(null)}
                        className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    {(selected.item.streetAddress ||
                      selected.item.roadName ||
                      selected.item.districtName) && (
                      <p className="text-[11px] text-slate-700">
                        {[
                          selected.item.streetAddress,
                          selected.item.floorOrUnit,
                          selected.item.buildingOrComplex,
                          selected.item.roadName,
                          selected.item.sectionName,
                          selected.item.districtName,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    <p className="font-mono text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded px-2 py-1 tabular-nums">
                      ({selected.item.minX}, {selected.item.minY}, {selected.item.minZ}) → (
                      {selected.item.maxX}, {selected.item.maxY}, {selected.item.maxZ})
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const cx = Math.round((selected.item.minX + selected.item.maxX) / 2);
                          const cy = Math.round(selected.item.maxY) + 1;
                          const cz = Math.round((selected.item.minZ + selected.item.maxZ) / 2);
                          void navigator.clipboard?.writeText(`/tp @s ${cx} ${cy} ${cz}`);
                          notify(`Copied /tp @s ${cx} ${cy} ${cz}`, 'info');
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                      >
                        <Navigation className="w-3 h-3" />
                        <span>Copy /tp</span>
                      </button>
                      {(canEdit || isOwnedStoreFeature(selected.item)) && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsFullView(false);
                            setViewMode('studio');
                            openEditFeatureForm(selected.item);
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>{!canEdit ? 'Edit My Shop' : 'Edit'}</span>
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded border bg-amber-50 text-amber-900 border-amber-300">
                          Citizen Plot Deed
                        </span>
                        <h4 className="font-bold text-slate-900 text-sm mt-1 truncate">
                          {selected.item.name}
                        </h4>
                        <p className="font-mono text-[11px] text-slate-600 tabular-nums">
                          {selected.item.docId} · Owner {selected.item.citizenDocId}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelected(null)}
                        className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <p className="font-mono text-[11px] text-slate-700 bg-slate-50 border border-slate-200 rounded px-2 py-1 tabular-nums">
                      ({selected.item.minX}, {selected.item.minY}, {selected.item.minZ}) → (
                      {selected.item.maxX}, {selected.item.maxY}, {selected.item.maxZ})
                    </p>
                  </>
                )}
              </div>
            )}

            <svg
              width={viewportSize.width}
              height={viewportSize.height}
              viewBox={`${viewMinX} ${viewMinZ} ${viewWidthWorld} ${viewHeightWorld}`}
              onClick={handleMapCanvasToolClick}
              className="w-full h-full block"
            >
              {/* Layer 1 (Base): Pure Green Grass (when Seed View Disabled) OR Seed + Version Terrain */}
              {(seedViewDisabledForEveryone || showSeedBaseLayer) && seedBaseImage && (
                <image
                  href={seedBaseImage.dataUrl}
                  x={seedBaseImage.minX}
                  y={seedBaseImage.minZ}
                  width={seedBaseImage.widthBlocks}
                  height={seedBaseImage.heightBlocks}
                  preserveAspectRatio="none"
                  opacity={0.86}
                  style={{ imageRendering: 'pixelated' }}
                />
              )}

              {/* Layer 2 (Over Base Map): Chunk Screenshots Layered Oldest -> Newest */}
              {showOverlaysLayer &&
                overlaysChronological.map((ov) => {
                  const x = Math.min(ov.minX, ov.maxX);
                  const z = Math.min(ov.minZ, ov.maxZ);
                  const w = Math.max(1, Math.abs(ov.maxX - ov.minX) + 1);
                  const h = Math.max(1, Math.abs(ov.maxZ - ov.minZ) + 1);
                  return (
                    <g key={ov.id} opacity={ov.opacity}>
                      <image
                        href={ov.imageDataUrl}
                        x={x}
                        y={z}
                        width={w}
                        height={h}
                        preserveAspectRatio="none"
                      />
                      {viewMode === 'studio' && showChunkGrid && !isFullView && (
                        <rect
                          x={x}
                          y={z}
                          width={w}
                          height={h}
                          fill="none"
                          stroke="rgba(15, 23, 42, 0.35)"
                          strokeWidth={0.35 / zoom}
                          strokeDasharray={`${3 / zoom} ${3 / zoom}`}
                        />
                      )}
                    </g>
                  );
                })}

              {/* 16x16 Minecraft Chunk Grid Lines + Auto Chunk PIN Labels */}
              {showChunkGrid && (
                <g>
                  {chunkLinesX.map((cxWorld) => (
                    <line
                      key={`chx_${cxWorld}`}
                      x1={cxWorld}
                      y1={viewMinZ}
                      x2={cxWorld}
                      y2={viewMinZ + viewHeightWorld}
                      stroke="rgba(67, 56, 202, 0.35)"
                      strokeWidth={0.9 / zoom}
                    />
                  ))}
                  {chunkLinesZ.map((czWorld) => (
                    <line
                      key={`chz_${czWorld}`}
                      x1={viewMinX}
                      y1={czWorld}
                      x2={viewMinX + viewWidthWorld}
                      y2={czWorld}
                      stroke="rgba(67, 56, 202, 0.35)"
                      strokeWidth={0.9 / zoom}
                    />
                  ))}
                  {zoom >= 2.2 &&
                    chunkLinesX.length <= 26 &&
                    chunkLinesZ.length <= 20 &&
                    chunkLinesX.slice(0, -1).map((cxWorld) =>
                      chunkLinesZ.slice(0, -1).map((czWorld) => {
                        const cx = Math.floor(cxWorld / 16);
                        const cz = Math.floor(czWorld / 16);
                        return (
                          <text
                            key={`pinlbl_${cx}_${cz}`}
                            x={cxWorld + 1.5}
                            y={czWorld + 9 / zoom}
                            fontSize={8.5 / zoom}
                            fontFamily="monospace"
                            fontWeight={600}
                            fill="rgba(49, 46, 129, 0.72)"
                            pointerEvents="none"
                          >
                            {chunkToPinCode(cx, cz)}
                          </text>
                        );
                      })
                    )}
                </g>
              )}

              {/* Highlight searched Chunk PIN Code box */}
              {searchedPinTarget && (
                <g pointerEvents="none">
                  <rect
                    x={searchedPinTarget.minX}
                    y={searchedPinTarget.minZ}
                    width={16}
                    height={16}
                    fill="rgba(37, 99, 235, 0.14)"
                    stroke="#2563eb"
                    strokeWidth={2.5 / zoom}
                  />
                  <text
                    x={searchedPinTarget.centerX}
                    y={searchedPinTarget.minZ - 3.5 / zoom}
                    textAnchor="middle"
                    fontSize={10 / zoom}
                    fontWeight={700}
                    fill="#1d4ed8"
                    fontFamily="monospace"
                  >
                    PIN {searchedPinTarget.pinCode}
                  </text>
                </g>
              )}

              {/* Active Target Chunk Reticle while Chunk Studio is open */}
              {canEdit && !isFullView && showUploadPanel === 'screenshot' && (
                <g pointerEvents="none">
                  <rect
                    x={targetChunkBounds.minX}
                    y={targetChunkBounds.minZ}
                    width={targetChunkBounds.spanBlocks}
                    height={targetChunkBounds.spanBlocks}
                    fill="rgba(37, 99, 235, 0.14)"
                    stroke="#1d4ed8"
                    strokeWidth={2.5 / zoom}
                    strokeDasharray={`${6 / zoom} ${4 / zoom}`}
                  />
                  <text
                    x={targetChunkBounds.centerX}
                    y={targetChunkBounds.minZ - 4 / zoom}
                    textAnchor="middle"
                    fontSize={10 / zoom}
                    fontWeight={700}
                    fill="#1e3a8a"
                    fontFamily="monospace"
                  >
                    Target Chunk ({selectedChunkX}, {selectedChunkZ}) · PIN {chunkToPinCode(selectedChunkX, selectedChunkZ)}
                  </text>
                </g>
              )}

              {/* World Coordinate Grid */}
              {showGrid && (
                <g>
                  {gridLinesX.map((gx) => (
                    <g key={`gx_${gx}`}>
                      <line
                        x1={gx}
                        y1={viewMinZ}
                        x2={gx}
                        y2={viewMinZ + viewHeightWorld}
                        stroke={gx === 0 ? '#64748b' : '#e2e8f0'}
                        strokeWidth={gx === 0 ? 1.5 / zoom : 0.8 / zoom}
                      />
                      <text
                        x={gx + 3 / zoom}
                        y={viewMinZ + 12 / zoom}
                        fontSize={10 / zoom}
                        fill="#64748b"
                        fontFamily="monospace"
                      >
                        X {gx}
                      </text>
                    </g>
                  ))}
                  {gridLinesZ.map((gz) => (
                    <g key={`gz_${gz}`}>
                      <line
                        x1={viewMinX}
                        y1={gz}
                        x2={viewMinX + viewWidthWorld}
                        y2={gz}
                        stroke={gz === 0 ? '#64748b' : '#e2e8f0'}
                        strokeWidth={gz === 0 ? 1.5 / zoom : 0.8 / zoom}
                      />
                      <text
                        x={viewMinX + 4 / zoom}
                        y={gz - 3 / zoom}
                        fontSize={10 / zoom}
                        fill="#64748b"
                        fontFamily="monospace"
                      >
                        Z {gz}
                      </text>
                    </g>
                  ))}
                </g>
              )}

              {/* Registered Citizen Plots Layer (supports vertical Y-stacked ownership indicators) */}
              {showPlotsLayer &&
                filteredPlots.map((pl) => {
                  const x = Math.min(pl.minX, pl.maxX);
                  const z = Math.min(pl.minZ, pl.maxZ);
                  const w = Math.max(1, Math.abs(pl.maxX - pl.minX) + 1);
                  const h = Math.max(1, Math.abs(pl.maxZ - pl.minZ) + 1);
                  const isSel = selected?.source === 'plot' && selected.item.id === pl.id;
                  const stackCount = stackedPlotPeersMap.get(pl.id)?.length ?? 1;
                  return (
                    <g
                      key={pl.id}
                      onClick={(e) => {
                        if (mapToolMode !== 'none') return;
                        e.stopPropagation();
                        if (!movedDuringDragRef.current) {
                          setSelected({ source: 'plot', item: pl });
                          onSelectPlot?.(pl);
                        }
                      }}
                      className={mapToolMode !== 'none' ? 'cursor-crosshair' : 'cursor-pointer'}
                    >
                      <rect
                        x={x}
                        y={z}
                        width={w}
                        height={h}
                        fill={isSel ? 'rgba(245, 158, 11, 0.36)' : 'rgba(245, 158, 11, 0.20)'}
                        stroke={isSel ? '#0f172a' : '#d97706'}
                        strokeWidth={(isSel ? 2.6 : 1.4) / zoom}
                      />
                      {stackCount > 1 && (
                        <rect
                          x={x + 0.3}
                          y={z + 0.3}
                          width={Math.max(0.4, w - 0.6)}
                          height={Math.max(0.4, h - 0.6)}
                          fill="none"
                          stroke="#92400e"
                          strokeWidth={0.9 / zoom}
                          strokeDasharray={`${2 / zoom} ${2 / zoom}`}
                        />
                      )}
                      {w * zoom > 28 && (
                        <text
                          x={x + w / 2}
                          y={z + h / 2}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fontSize={10 / zoom}
                          fontWeight={600}
                          fill="#78350f"
                          stroke="#ffffff"
                          strokeWidth={2.5 / zoom}
                          strokeLinejoin="round"
                          style={{ paintOrder: 'stroke' }}
                        >
                          {pl.docId}
                          {stackCount > 1 ? ` (×${stackCount}Y)` : ''}
                        </text>
                      )}
                    </g>
                  );
                })}

              {/* Custom Map Features Layer (Districts, Sections, Roads, Stores, Housing, Apartments, Addresses, Zones) */}
              {showFeaturesLayer &&
                filteredFeatures.map((mf) => {
                  const meta = MAP_KIND_META[mf.kind] || MAP_KIND_META.no_info;
                  const x = Math.min(mf.minX, mf.maxX);
                  const z = Math.min(mf.minZ, mf.maxZ);
                  const w = Math.max(1, Math.abs(mf.maxX - mf.minX) + 1);
                  const h = Math.max(1, Math.abs(mf.maxZ - mf.minZ) + 1);
                  const isSel = selected?.source === 'feature' && selected.item.id === mf.id;
                  const closedPoly = isClosedPolygonPoints(mf.points);
                  const hasPolyline = Boolean(mf.points && mf.points.length >= 2);
                  const isGeographicLabel =
                    mf.kind === 'district' || mf.kind === 'city_boundary' || mf.kind === 'section';
                  const isPinMarker =
                    mf.kind === 'store' ||
                    mf.kind === 'bank' ||
                    mf.kind === 'agent_shop' ||
                    mf.kind === 'gov_office' ||
                    mf.kind === 'address' ||
                    mf.kind === 'checkpoint';
                  const displayName =
                    mf.kind === 'road' && mf.roadName
                      ? mf.roadName
                      : mf.name;
                  const centroid =
                    closedPoly || hasPolyline
                      ? computePolygonCentroid(mf.points!)
                      : { x: x + w / 2, z: z + h / 2 };
                  const polyPointsAttr = hasPolyline
                    ? mf.points!.map((p) => `${p.x + 0.5},${p.z + 0.5}`).join(' ')
                    : '';

                  return (
                    <g
                      key={mf.id}
                      onClick={(e) => {
                        if (mapToolMode !== 'none') return;
                        e.stopPropagation();
                        if (!movedDuringDragRef.current)
                          setSelected({ source: 'feature', item: mf });
                      }}
                      className={mapToolMode !== 'none' ? 'cursor-crosshair' : 'cursor-pointer'}
                    >
                      {closedPoly ? (
                        <polygon
                          points={polyPointsAttr}
                          fill={meta.fill}
                          stroke={isSel ? '#0f172a' : meta.stroke}
                          strokeWidth={(isSel ? 3 : 1.6) / zoom}
                          strokeLinejoin="round"
                          strokeDasharray={meta.dashed ? `${5 / zoom} ${3 / zoom}` : undefined}
                        />
                      ) : hasPolyline ? (
                        <polyline
                          points={polyPointsAttr}
                          fill="none"
                          stroke={isSel ? '#0f172a' : meta.stroke}
                          strokeWidth={Math.max((isSel ? 4 : 2.5) / zoom, mf.kind === 'highway' ? 3 : 1.5)}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeDasharray={meta.dashed ? `${5 / zoom} ${3 / zoom}` : undefined}
                        />
                      ) : (
                        <rect
                          x={x}
                          y={z}
                          width={w}
                          height={h}
                          fill={meta.fill}
                          stroke={isSel ? '#0f172a' : meta.stroke}
                          strokeWidth={(isSel ? 3 : 1.6) / zoom}
                          strokeDasharray={meta.dashed ? `${5 / zoom} ${3 / zoom}` : undefined}
                        />
                      )}
                      {isPinMarker && (
                        <circle
                          cx={centroid.x}
                          cy={centroid.z}
                          r={Math.max(4.2 / zoom, 1.8)}
                          fill={meta.stroke}
                          stroke="#ffffff"
                          strokeWidth={1.3 / zoom}
                        />
                      )}
                      {isGeographicLabel && (
                        <text
                          x={centroid.x}
                          y={closedPoly ? centroid.z : z + Math.min(h * 0.18, 16 / zoom) + 8 / zoom}
                          textAnchor="middle"
                          fontSize={(mf.kind === 'section' ? 10 : 11.5) / zoom}
                          fontWeight={700}
                          letterSpacing={1.2 / zoom}
                          fill={meta.text}
                          stroke="#ffffff"
                          strokeWidth={3 / zoom}
                          strokeLinejoin="round"
                          style={{ paintOrder: 'stroke' }}
                          opacity={0.92}
                        >
                          {displayName.toUpperCase()}
                        </text>
                      )}
                      {!isGeographicLabel &&
                        (closedPoly ||
                          hasPolyline ||
                          w * zoom > 28 ||
                          isPinMarker ||
                          mf.kind === 'landmark' ||
                          mf.kind === 'apartment' ||
                          mf.kind === 'housing_area') && (
                          <text
                            x={centroid.x}
                            y={isPinMarker ? centroid.z - 8.5 / zoom : centroid.z}
                            textAnchor="middle"
                            dominantBaseline="middle"
                            fontSize={10 / zoom}
                            fontWeight={600}
                            fill={meta.text}
                            stroke="#ffffff"
                            strokeWidth={2.6 / zoom}
                            strokeLinejoin="round"
                            style={{ paintOrder: 'stroke' }}
                          >
                            {displayName.length > 24 ? `${displayName.slice(0, 22)}…` : displayName}
                          </text>
                        )}
                    </g>
                  );
                })}

              {/* Interactive Multi-Tool Live SVG Preview */}
              {mapToolMode === 'draw_poly' && (() => {
                const livePts = parsePointsText3D(fPointsText, Number(drawToolY) || 65);
                const liveClosed = isClosedPolygonPoints(livePts);
                const livePtsAttr = livePts.map((p) => `${p.x + 0.5},${p.z + 0.5}`).join(' ');
                const lastPt = livePts[livePts.length - 1];
                return (
                  <g pointerEvents="none">
                    {liveClosed ? (
                      <polygon
                        points={livePtsAttr}
                        fill="rgba(16, 185, 129, 0.25)"
                        stroke="#059669"
                        strokeWidth={2.2 / zoom}
                        strokeLinejoin="round"
                      />
                    ) : (
                      livePts.length >= 2 && (
                        <polyline
                          points={livePtsAttr}
                          fill="none"
                          stroke="#0284c7"
                          strokeWidth={2.5 / zoom}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )
                    )}
                    {!liveClosed && lastPt && hoverCoords && (
                      <line
                        x1={lastPt.x + 0.5}
                        y1={lastPt.z + 0.5}
                        x2={hoverCoords.x + 0.5}
                        y2={hoverCoords.z + 0.5}
                        stroke="#38bdf8"
                        strokeWidth={1.8 / zoom}
                        strokeDasharray={`${4 / zoom} ${3 / zoom}`}
                      />
                    )}
                    {livePts.map((pt, idx) => (
                      <circle
                        key={`livept_${idx}`}
                        cx={pt.x + 0.5}
                        cy={pt.z + 0.5}
                        r={3.5 / zoom}
                        fill={idx === 0 ? '#10b981' : '#0ea5e9'}
                        stroke="#ffffff"
                        strokeWidth={1.1 / zoom}
                      />
                    ))}
                  </g>
                );
              })()}

              {mapToolMode === 'pick_box' && pickBoxCorner1 && hoverCoords && (
                <g pointerEvents="none">
                  <rect
                    x={Math.min(pickBoxCorner1.x, hoverCoords.x)}
                    y={Math.min(pickBoxCorner1.z, hoverCoords.z)}
                    width={Math.abs(hoverCoords.x - pickBoxCorner1.x) + 1}
                    height={Math.abs(hoverCoords.z - pickBoxCorner1.z) + 1}
                    fill="rgba(245, 158, 11, 0.22)"
                    stroke="#d97706"
                    strokeWidth={2 / zoom}
                    strokeDasharray={`${5 / zoom} ${3 / zoom}`}
                  />
                  <circle
                    cx={pickBoxCorner1.x + 0.5}
                    cy={pickBoxCorner1.z + 0.5}
                    r={3.5 / zoom}
                    fill="#d97706"
                    stroke="#ffffff"
                    strokeWidth={1.1 / zoom}
                  />
                </g>
              )}
            </svg>

            {/* Map Legend strip anchored inside map (Studio mode only) */}
            {!isMapFocusedLayout && (
              <div className="absolute bottom-2.5 left-2.5 right-2.5 pointer-events-none flex flex-wrap gap-1">
                {(
                  [
                    'district',
                    'section',
                    'highway',
                    'road',
                    'store',
                    'bank',
                    'agent_shop',
                    'gov_office',
                    'housing_area',
                    'apartment',
                    'office_building',
                    'ready_to_claim_plot',
                    'ready_house_plot',
                    'ready_apt_building_plot',
                    'ready_commercial_plot',
                    'ready_office_plot',
                    'taken_plot',
                    'gov_land',
                    'no_info',
                    ...(!seedViewDisabledForEveryone ? (['non_render', 'under_render'] as MapFeatureKind[]) : []),
                  ] as MapFeatureKind[]
                ).map((k) => {
                  const m = MAP_KIND_META[k];
                  return (
                    <span
                      key={k}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium bg-white/95 border border-slate-200 rounded shadow-xs text-slate-700"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-xs border"
                        style={{ backgroundColor: m.fill, borderColor: m.stroke }}
                      />
                      <span>{m.shortLabel}</span>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right Panel: Selected Details, Overlay Controls, & Directory (Hidden in Map Mode & Full Map View) */}
        {!isMapFocusedLayout && (
        <div className="xl:col-span-4 space-y-4">
          {/* Selected Zone / Plot Inspector */}
          {selected ? (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              {selected.source === 'feature' ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border ${
                          MAP_KIND_META[selected.item.kind].badgeClass
                        }`}
                      >
                        {MAP_KIND_META[selected.item.kind].label}
                      </span>
                      <h3 className="text-sm font-bold text-slate-900 mt-1.5">
                        {selected.item.name}
                      </h3>
                      <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {selected.item.docId}
                        {selected.item.areaCode ? ` · ${selected.item.areaCode}` : ''} ·{' '}
                        <span className="text-blue-800 font-semibold">
                          PIN{' '}
                          {selected.item.pinCode ||
                            deriveBoxPinInfo(
                              selected.item.minX,
                              selected.item.maxX,
                              selected.item.minZ,
                              selected.item.maxZ
                            ).primaryPin}
                        </span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelected(null)}
                      className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-1 text-xs font-mono tabular-nums">
                    {(selected.item.districtName ||
                      selected.item.sectionName ||
                      selected.item.roadName ||
                      selected.item.streetAddress) && (
                      <p className="font-sans text-slate-800 pb-1 border-b border-slate-200">
                        {[
                          selected.item.streetAddress,
                          selected.item.floorOrUnit,
                          selected.item.buildingOrComplex,
                          selected.item.roadName,
                          selected.item.sectionName,
                          selected.item.districtName,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    <p className="text-blue-900">
                      {deriveBoxPinInfo(
                        selected.item.minX,
                        selected.item.maxX,
                        selected.item.minZ,
                        selected.item.maxZ
                      ).pinRangeLabel}
                    </p>
                    {(selected.item.storeCategory ||
                      selected.item.merchantDocId ||
                      selected.item.staffDocId ||
                      selected.item.branchCode) && (
                      <p className="font-sans text-rose-800 font-semibold">
                        {[
                          selected.item.storeCategory && `Category: ${selected.item.storeCategory}`,
                          selected.item.branchCode && `Bank Branch ${selected.item.branchCode}`,
                          selected.item.merchantDocId && `Merchant ${selected.item.merchantDocId}`,
                          selected.item.staffDocId && `Registry ${selected.item.staffDocId}`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    <p>
                      From:{' '}
                      <strong>
                        ({selected.item.minX}, {selected.item.minY}, {selected.item.minZ})
                      </strong>
                    </p>
                    <p>
                      To:{' '}
                      <strong>
                        ({selected.item.maxX}, {selected.item.maxY}, {selected.item.maxZ})
                      </strong>
                    </p>
                    <p className="text-slate-600">
                      Size: {Math.abs(selected.item.maxX - selected.item.minX) + 1}W ×{' '}
                      {Math.abs(selected.item.maxY - selected.item.minY) + 1}H ×{' '}
                      {Math.abs(selected.item.maxZ - selected.item.minZ) + 1}L blocks
                    </p>
                    {selected.item.ownerCitizenDocId && (
                      <p>Owner: {selected.item.ownerCitizenDocId}</p>
                    )}
                    {selected.item.claimPriceIon !== undefined && (
                      <p className="text-emerald-700 font-semibold">
                        Claim Price: {selected.item.claimPriceIon.toLocaleString()} ION
                      </p>
                    )}
                  </div>

                  {selected.item.notes && (
                    <p className="text-xs text-slate-600">{selected.item.notes}</p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        const cx = Math.round((selected.item.minX + selected.item.maxX) / 2);
                        const cy = Math.round(selected.item.maxY) + 1;
                        const cz = Math.round((selected.item.minZ + selected.item.maxZ) / 2);
                        void navigator.clipboard?.writeText(`/tp @s ${cx} ${cy} ${cz}`);
                        notify(`Copied /tp @s ${cx} ${cy} ${cz}`, 'info');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      <span>Copy /tp</span>
                    </button>
                    {onClaimAreaFromMap &&
                      (selected.item.kind === 'ready_to_claim_plot' ||
                        selected.item.kind === 'ready_house_plot' ||
                        selected.item.kind === 'ready_apt_building_plot' ||
                        selected.item.kind === 'ready_commercial_plot' ||
                        selected.item.kind === 'ready_office_plot' ||
                        selected.item.kind === 'office_building' ||
                        selected.item.kind === 'bank' ||
                        selected.item.kind === 'claimable_port' ||
                        selected.item.kind === 'apartment' ||
                        selected.item.kind === 'housing_area' ||
                        selected.item.kind === 'no_info') && (
                        <button
                          type="button"
                          onClick={() => {
                            const item = selected.item;
                            const spanX = Math.max(1, Math.abs(item.maxX - item.minX) + 1);
                            const spanZ = Math.max(1, Math.abs(item.maxZ - item.minZ) + 1);
                            const estRate =
                              item.claimPriceIon !== undefined
                                ? Math.max(1, Math.round(item.claimPriceIon / (spanX * spanZ)))
                                : undefined;
                            const inferredPlotType: PlotType =
                              item.kind === 'ready_house_plot' || item.storeCategory === 'House'
                                ? 'house'
                                : item.kind === 'ready_apt_building_plot' ||
                                  item.kind === 'apartment' ||
                                  item.storeCategory === 'Apartment'
                                ? 'apt_building'
                                : item.kind === 'ready_office_plot' ||
                                  item.kind === 'office_building' ||
                                  item.storeCategory === 'Gov Office'
                                ? 'office'
                                : item.kind === 'bank' || item.storeCategory === 'Bank'
                                ? 'bank'
                                : item.kind === 'ready_commercial_plot' || item.storeCategory === 'Commercial'
                                ? 'commercial'
                                : item.kind === 'claimable_port'
                                ? 'port'
                                : item.storeCategory === 'Shop'
                                ? 'shop'
                                : 'general';
                            const inferredAddrCategory: PlotAddressCategory =
                              inferredPlotType === 'house'
                                ? 'house'
                                : inferredPlotType === 'apt_building'
                                ? 'apartment'
                                : inferredPlotType === 'shop'
                                ? 'shop'
                                : inferredPlotType === 'bank'
                                ? 'bank'
                                : inferredPlotType === 'commercial'
                                ? 'commercial'
                                : inferredPlotType === 'office'
                                ? 'office'
                                : 'land';
                            onClaimAreaFromMap({
                              name: item.name,
                              areaCode: item.areaCode || 'MC-01',
                              plotType: inferredPlotType,
                              minX: item.minX,
                              maxX: item.maxX,
                              yLevel: item.minY,
                              maxYLevel: item.maxY,
                              minZ: item.minZ,
                              maxZ: item.maxZ,
                              defaultRateIon: estRate,
                              addressCategory: inferredAddrCategory,
                              districtName: item.districtName,
                              sectionName: item.sectionName,
                              roadName: item.roadName,
                              streetAddress: item.streetAddress,
                              addressLine: item.streetAddress || item.roadName,
                              buildingName:
                                item.buildingOrComplex ||
                                (item.kind === 'apartment' ||
                                item.kind === 'office_building' ||
                                item.kind === 'ready_apt_building_plot' ||
                                item.kind === 'ready_office_plot'
                                  ? item.name
                                  : undefined),
                              stackLabel: item.floorOrUnit,
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Claim Plot Here</span>
                        </button>
                      )}
                  </div>

                  {/* Section Plot Area Sub-Parcel Claims (e.g., MC03-001 pieces claimable by Shop / Bank / Agent / Office Builder) */}
                  {selected.item.kind === 'section' && (() => {
                    const sec = selected.item;
                    const secKey = sec.name.trim().toLowerCase();
                    const secW = Math.abs(sec.maxX - sec.minX) + 1;
                    const secL = Math.abs(sec.maxZ - sec.minZ) + 1;
                    const overlapsSection = (box: { minX: number; maxX: number; minZ: number; maxZ: number }) =>
                      Math.min(box.minX, box.maxX) <= Math.max(sec.minX, sec.maxX) &&
                      Math.max(box.minX, box.maxX) >= Math.min(sec.minX, sec.maxX) &&
                      Math.min(box.minZ, box.maxZ) <= Math.max(sec.minZ, sec.maxZ) &&
                      Math.max(box.minZ, box.maxZ) >= Math.min(sec.minZ, sec.maxZ);
                    const claimedPlotsInSection = plots.filter(
                      (p) => (p.sectionName || '').trim().toLowerCase() === secKey || overlapsSection(p)
                    );
                    const mappedInsideSection = mapFeatures.filter(
                      (f) =>
                        f.id !== sec.id &&
                        ((f.sectionName || '').trim().toLowerCase() === secKey ||
                          (overlapsSection(f) &&
                            (f.kind === 'store' ||
                              f.kind === 'bank' ||
                              f.kind === 'agent_shop' ||
                              f.kind === 'gov_office' ||
                              f.kind === 'office_building' ||
                              f.kind === 'apartment' ||
                              f.kind === 'ready_commercial_plot' ||
                              f.kind === 'ready_office_plot')))
                    );

                    const launchSubParcelClaim = (
                      roleLabel: string,
                      plotType: PlotType,
                      addressCategory: PlotAddressCategory
                    ) => {
                      if (!onClaimAreaFromMap) return;
                      const subMaxX = Math.min(sec.maxX, sec.minX + Math.min(9, secW - 1));
                      const subMaxZ = Math.min(sec.maxZ, sec.minZ + Math.min(9, secL - 1));
                      onClaimAreaFromMap({
                        name: `${sec.name} — ${roleLabel} Lot`,
                        areaCode: sec.areaCode || 'MC-01',
                        plotType,
                        addressCategory,
                        minX: sec.minX,
                        maxX: subMaxX,
                        yLevel: sec.minY,
                        maxYLevel: sec.maxY,
                        minZ: sec.minZ,
                        maxZ: subMaxZ,
                        districtName: sec.districtName,
                        sectionName: sec.name,
                        roadName: sec.roadName,
                      });
                    };

                    return (
                      <div className="border-t border-slate-200 pt-3 space-y-2.5">
                        <div>
                          <p className="text-xs font-bold text-cyan-950 flex items-center gap-1.5">
                            <Layers className="w-3.5 h-3.5 text-cyan-700" />
                            <span>Section {sec.name} · Claim Commercial / Office Bits</span>
                          </p>
                          <p className="text-[11px] text-slate-600 mt-0.5">
                            {secW}×{secL} blocks · {claimedPlotsInSection.length} claimed plot(s) · {mappedInsideSection.length} commercial/office feature(s)
                          </p>
                        </div>

                        {onClaimAreaFromMap && (
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => launchSubParcelClaim('Shop Owner', 'shop', 'shop')}
                              className="px-2 py-1.5 text-[11px] font-semibold text-rose-900 bg-rose-50 border border-rose-200 rounded hover:bg-rose-100 cursor-pointer text-left"
                            >
                              + Claim Shop Bit
                            </button>
                            <button
                              type="button"
                              onClick={() => launchSubParcelClaim('Bank Branch', 'bank', 'bank')}
                              className="px-2 py-1.5 text-[11px] font-semibold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded hover:bg-emerald-100 cursor-pointer text-left"
                            >
                              + Claim Bank Bit
                            </button>
                            <button
                              type="button"
                              onClick={() => launchSubParcelClaim('Agent Shop', 'agent', 'commercial')}
                              className="px-2 py-1.5 text-[11px] font-semibold text-fuchsia-900 bg-fuchsia-50 border border-fuchsia-200 rounded hover:bg-fuchsia-100 cursor-pointer text-left"
                            >
                              + Claim Agent Bit
                            </button>
                            <button
                              type="button"
                              onClick={() => launchSubParcelClaim('Office / Complex', 'office', 'office')}
                              className="px-2 py-1.5 text-[11px] font-semibold text-sky-900 bg-sky-50 border border-sky-200 rounded hover:bg-sky-100 cursor-pointer text-left"
                            >
                              + Claim Office / Complex
                            </button>
                          </div>
                        )}

                        {(claimedPlotsInSection.length > 0 || mappedInsideSection.length > 0) && (
                          <div className="space-y-1 max-h-40 overflow-y-auto">
                            {claimedPlotsInSection.map((pl) => (
                              <button
                                key={`sec_pl_${pl.id}`}
                                type="button"
                                onClick={() => {
                                  setSelected({ source: 'plot', item: pl });
                                  focusBox(pl.minX, pl.maxX, pl.minZ, pl.maxZ);
                                }}
                                className="w-full text-left px-2 py-1 rounded border border-amber-200 bg-amber-50/70 hover:bg-amber-100 text-[11px] flex items-center justify-between gap-2 cursor-pointer"
                              >
                                <span className="truncate font-medium text-slate-900">{pl.name}</span>
                                <span className="font-mono text-[10px] text-amber-900 shrink-0">
                                  {(pl.plotType || 'plot').toUpperCase()}
                                </span>
                              </button>
                            ))}
                            {mappedInsideSection.map((mf) => (
                              <button
                                key={`sec_mf_${mf.id}`}
                                type="button"
                                onClick={() => {
                                  setSelected({ source: 'feature', item: mf });
                                  focusBox(mf.minX, mf.maxX, mf.minZ, mf.maxZ);
                                }}
                                className="w-full text-left px-2 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] flex items-center justify-between gap-2 cursor-pointer"
                              >
                                <span className="truncate font-medium text-slate-900">{mf.name}</span>
                                <span className="font-mono text-[10px] text-slate-600 shrink-0">
                                  {MAP_KIND_META[mf.kind].shortLabel}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {(canEdit || isOwnedStoreFeature(selected.item)) && (
                    <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => openEditFeatureForm(selected.item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>{!canEdit ? 'Edit Store Info & Location' : 'Edit'}</span>
                      </button>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteFeature(selected.item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border bg-amber-50 text-amber-900 border-amber-300">
                          Registered Citizen Plot
                        </span>
                        {selected.item.plotType && selected.item.plotType !== 'general' && (
                          <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-semibold rounded border bg-emerald-50 text-emerald-900 border-emerald-300">
                            {selected.item.plotType === 'house'
                              ? 'House Plot'
                              : selected.item.plotType === 'apt_building'
                              ? 'Apt / Building Plot'
                              : selected.item.plotType === 'shop'
                              ? 'Shop Plot'
                              : selected.item.plotType === 'bank'
                              ? 'Bank Plot'
                              : selected.item.plotType === 'agent'
                              ? 'Agent Plot'
                              : selected.item.plotType === 'office'
                              ? 'Office / Complex Plot'
                              : selected.item.plotType === 'commercial'
                              ? 'Commercial Bit'
                              : 'Port / Dock'}
                          </span>
                        )}
                        {selected.item.addressCategory && selected.item.addressCategory !== 'land' && (
                          <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-semibold rounded border bg-rose-50 text-rose-900 border-rose-200">
                            {selected.item.addressCategory === 'office'
                              ? 'Gov / Office Addr'
                              : selected.item.addressCategory.toUpperCase()}
                          </span>
                        )}
                      </div>
                      <h3 className="text-sm font-bold text-slate-900 mt-1.5">
                        {selected.item.name}
                      </h3>
                      <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {selected.item.docId} · Owner {selected.item.citizenDocId} ·{' '}
                        {selected.item.areaCode} ·{' '}
                        <span className="text-blue-800 font-semibold">
                          PIN{' '}
                          {selected.item.pinCode ||
                            deriveBoxPinInfo(
                              selected.item.minX,
                              selected.item.maxX,
                              selected.item.minZ,
                              selected.item.maxZ
                            ).primaryPin}
                        </span>
                      </p>
                      {(selected.item.streetAddress ||
                        selected.item.addressLine ||
                        selected.item.roadName ||
                        selected.item.buildingName ||
                        selected.item.stackLabel ||
                        selected.item.sectionName ||
                        selected.item.districtName) && (
                        <p className="text-[11px] text-slate-700 mt-0.5">
                          {[
                            selected.item.streetAddress || selected.item.addressLine,
                            selected.item.roadName,
                            selected.item.buildingName,
                            selected.item.stackLabel,
                            selected.item.sectionName,
                            selected.item.districtName,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelected(null)}
                      className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs font-mono tabular-nums space-y-1">
                    <p>
                      ({selected.item.minX}, {selected.item.minY}, {selected.item.minZ}) → (
                      {selected.item.maxX}, {selected.item.maxY}, {selected.item.maxZ})
                    </p>
                    <p>Rate Valuation: {selected.item.totalIon.toLocaleString()} ION</p>
                    <p>Status: {selected.item.approvalStatus}</p>
                  </div>

                  {/* Stacked Plots Switcher at the same X-Z parcel */}
                  {(stackedPlotPeersMap.get(selected.item.id)?.length ?? 0) > 1 && (
                    <div className="border-t border-slate-200 pt-2.5 space-y-1.5">
                      <p className="text-[11px] font-semibold text-slate-800">
                        Stacked Ownership Layers at This Footprint ({stackedPlotPeersMap.get(selected.item.id)!.length})
                      </p>
                      <div className="space-y-1 max-h-36 overflow-y-auto">
                        {stackedPlotPeersMap.get(selected.item.id)!.map((peer) => {
                          const isCurrent = peer.id === selected.item.id;
                          return (
                            <button
                              key={peer.id}
                              type="button"
                              onClick={() => {
                                setSelected({ source: 'plot', item: peer });
                                onSelectPlot?.(peer);
                              }}
                              className={`w-full text-left px-2.5 py-1.5 rounded border text-[11px] flex items-center justify-between gap-2 cursor-pointer ${
                                isCurrent
                                  ? 'bg-blue-50 border-blue-300 text-blue-950 font-semibold'
                                  : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              <span className="truncate">
                                Y {peer.minY}–{peer.maxY} · {peer.stackLabel || peer.name}
                              </span>
                              <span className="font-mono shrink-0">{peer.citizenDocId}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl p-4 text-xs text-slate-600">
              Click any store, district, section, road, apartment, housing area, address, or plot on the map or directory below to inspect coordinates &amp; stacked levels.
            </div>
          )}

          {/* Uploaded Chunk Screenshot Overlay Layers & Cross-Device Transfer (Editors Only) */}
          {canEdit && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-emerald-700" />
                  <span>Layered Chunk Map Images ({overlays.length})</span>
                </p>
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    disabled={chunkShareBusy || overlays.length === 0}
                    onClick={() => void handleExportChunkPhotosZip()}
                    title="Export chunk photos bundle (.zip)"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-slate-800 bg-slate-50 border border-slate-300 rounded hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    <Download className="w-3 h-3 text-blue-700" />
                    <span>.zip</span>
                  </button>
                  <button
                    type="button"
                    disabled={chunkShareBusy || overlays.length === 0}
                    onClick={handleExportChunkPhotosJson}
                    title="Export chunk photos bundle (.json)"
                    className="px-2 py-1 text-[10px] font-semibold text-slate-800 bg-slate-50 border border-slate-300 rounded hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                  >
                    .json
                  </button>
                  <button
                    type="button"
                    disabled={chunkShareBusy || overlays.length === 0}
                    onClick={() => void handleShareChunkPhotos()}
                    title="Share chunk photos file to another device"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-emerald-900 bg-emerald-50 border border-emerald-300 rounded hover:bg-emerald-100 disabled:opacity-40 cursor-pointer"
                  >
                    <Share2 className="w-3 h-3" />
                    <span>Share</span>
                  </button>
                  <label
                    title="Import chunk photos bundle from another device"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded cursor-pointer"
                  >
                    <Upload className="w-3 h-3" />
                    <span>Import</span>
                    <input
                      type="file"
                      accept=".zip,.json,.civicchunks.zip,.civicchunks.json,application/zip,application/json"
                      disabled={chunkShareBusy}
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        e.target.value = '';
                        void handleImportChunkPhotosFile(f);
                      }}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>
              {overlays.length === 0 && (
                <p className="text-[11px] text-slate-500">
                  No chunk photos stored on this device yet. Upload screenshots in Chunk Photos or import a shared <span className="font-mono">.zip</span> / <span className="font-mono">.json</span> bundle.
                </p>
              )}
              {overlays.length > 0 && (
                <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
                  {overlays.length > 60 && (
                    <p className="text-[10px] font-mono text-slate-500 px-1">
                      Showing newest 60 of {overlays.length} chunk tiles (all {overlays.length} are rendered on map).
                    </p>
                  )}
                {overlays.slice(0, 60).map((ov) => (
                  <div
                    key={ov.id}
                    className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => focusBox(ov.minX, ov.maxX, ov.minZ, ov.maxZ)}
                        className="font-semibold text-slate-900 hover:text-blue-700 truncate cursor-pointer text-left"
                      >
                        {ov.label}
                      </button>
                      <div className="flex items-center gap-1 shrink-0">
                        {ov.chunkX !== undefined && ov.chunkZ !== undefined && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedChunkX(ov.chunkX!);
                              setSelectedChunkZ(ov.chunkZ!);
                              if (ov.chunkSpan) setChunkSpan(ov.chunkSpan);
                              setShowUploadPanel('screenshot');
                              focusBox(ov.minX, ov.maxX, ov.minZ, ov.maxZ);
                            }}
                            className="p-1 text-blue-700 hover:text-blue-900 cursor-pointer"
                            title="Re-capture this chunk"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleOverlayVisibility(ov)}
                          className="p-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                          title={ov.visible ? 'Hide layer' : 'Show layer'}
                        >
                          {ov.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteOverlay(ov.id)}
                          className="p-1 text-red-600 hover:text-red-800 cursor-pointer"
                          title="Delete local map image"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-[10px] font-mono text-slate-600 tabular-nums truncate">
                      {ov.isChunkBased && ov.chunkX !== undefined
                        ? `Chunk (${ov.chunkX}, ${ov.chunkZ}) · ${ov.chunkSpan || 1}×${ov.chunkSpan || 1}`
                        : 'Custom Box'}{' '}
                      · {ov.usedNaturalPeak ? `Natural Y=${ov.tallestY}` : `Peak Y=${ov.tallestY}`}
                      {ov.seedUsed ? ` · Seed ${ov.seedUsed}` : ''}
                    </p>
                    <div className="flex items-center gap-2 text-[10px] font-mono text-slate-500 tabular-nums">
                      <span>
                        X {ov.minX}..{ov.maxX}, Z {ov.minZ}..{ov.maxZ}
                      </span>
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={ov.opacity}
                        onChange={(e) => void handleOverlayOpacity(ov, Number(e.target.value))}
                        className="flex-1"
                      />
                    </div>
                  </div>
                ))}
                </div>
              )}
            </div>
          )}

          {/* Places & Store Finder Directory */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-900">
                Places, Store Finder &amp; Plots
              </p>
              <span className="text-[10px] font-mono text-slate-500">
                {highways.length} HW · {merchants.length} Merchants
              </span>
            </div>

            {/* Category Sub-Tabs */}
            <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-lg text-[11px]">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'stores', label: 'Shops, Banks & Offices' },
                  { id: 'districts', label: 'Districts & Areas' },
                  { id: 'roads', label: 'Roads' },
                  { id: 'housing', label: 'Housing & Plots' },
                ] as { id: DirectoryTab; label: string }[]
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setDirectoryTab(t.id)}
                  className={`px-2 py-1 rounded font-medium cursor-pointer transition-colors ${
                    directoryTab === t.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {filteredFeatures
                .filter((mf) => {
                  if (directoryTab === 'stores')
                    return (
                      mf.kind === 'store' ||
                      mf.kind === 'bank' ||
                      mf.kind === 'agent_shop' ||
                      mf.kind === 'gov_office'
                    );
                  if (directoryTab === 'districts')
                    return (
                      mf.kind === 'district' ||
                      mf.kind === 'section' ||
                      mf.kind === 'city_boundary'
                    );
                  if (directoryTab === 'roads')
                    return mf.kind === 'road' || mf.kind === 'highway';
                  if (directoryTab === 'housing')
                    return (
                      mf.kind === 'housing_area' ||
                      mf.kind === 'apartment' ||
                      mf.kind === 'office_building' ||
                      mf.kind === 'address' ||
                      mf.kind === 'ready_house_plot' ||
                      mf.kind === 'ready_apt_building_plot' ||
                      mf.kind === 'ready_commercial_plot' ||
                      mf.kind === 'ready_office_plot'
                    );
                  return true;
                })
                .map((mf) => {
                  const m = MAP_KIND_META[mf.kind] || MAP_KIND_META.no_info;
                  const Icon = kindIcon(mf.kind);
                  const subtitleParts = [
                    mf.storeCategory,
                    mf.roadName,
                    mf.streetAddress,
                    mf.sectionName,
                    mf.districtName,
                    mf.floorOrUnit,
                  ].filter(Boolean);
                  return (
                    <button
                      key={mf.id}
                      type="button"
                      onClick={() => {
                        setSelected({ source: 'feature', item: mf });
                        focusBox(mf.minX, mf.maxX, mf.minZ, mf.maxZ);
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate flex items-center gap-1.5">
                          <Icon className="w-3.5 h-3.5 shrink-0 text-slate-600" />
                          <span className="truncate">{mf.name}</span>
                        </p>
                        {subtitleParts.length > 0 && (
                          <p className="text-[10px] text-slate-600 truncate mt-0.5">
                            {subtitleParts.join(' · ')}
                          </p>
                        )}
                        <p className="text-[10px] font-mono text-slate-500 tabular-nums mt-0.5">
                          PIN {mf.pinCode || deriveBoxPinInfo(mf.minX, mf.maxX, mf.minZ, mf.maxZ).primaryPin} · ({mf.minX},{mf.minY},{mf.minZ}) → ({mf.maxX},{mf.maxY},{mf.maxZ})
                        </p>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 text-[10px] font-medium rounded border shrink-0 ${m.badgeClass}`}
                      >
                        {m.shortLabel}
                      </span>
                    </button>
                  );
                })}

              {/* Quick Store Finder bridge: show registered Business Merchants, Agent Shops, & Gov Offices not yet pinned on map */}
              {(directoryTab === 'stores' || directoryTab === 'all') &&
                merchants
                  .filter(
                    (mr) =>
                      !mapFeatures.some(
                        (mf) => mf.kind === 'store' && mf.merchantDocId === mr.docId
                      )
                  )
                  .filter((mr) => {
                    const q = searchQuery.trim().toLowerCase();
                    if (!q) return directoryTab === 'stores';
                    return `${mr.businessName || ''} ${mr.businessCategory || ''} ${mr.docId} ${mr.areaCode || ''}`
                      .toLowerCase()
                      .includes(q);
                  })
                  .map((mr) => (
                    <div
                      key={mr.id}
                      className="px-2.5 py-2 rounded-lg border border-dashed border-rose-200 bg-rose-50/40 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate flex items-center gap-1.5">
                          <Store className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                          <span className="truncate">{mr.businessName || mr.docId}</span>
                        </p>
                        <p className="text-[10px] font-mono text-slate-500 truncate">
                          {mr.docId} · {mr.businessCategory || 'Merchant'} · {mr.areaCode || 'Registry'}
                        </p>
                      </div>
                      {(canEdit || ownedMerchantDocIds.has(mr.docId)) ? (
                        <button
                          type="button"
                          onClick={() =>
                            openNewFeatureForm('store', {
                              name: mr.businessName || mr.docId,
                              areaCode: mr.areaCode || 'MC-01',
                              storeCategory: mr.businessCategory || 'Retail Store',
                              merchantDocId: mr.docId,
                              ownerCz: mr.citizenDocId,
                            })
                          }
                          className="px-2 py-1 text-[10px] font-semibold text-rose-800 bg-white border border-rose-300 rounded hover:bg-rose-50 cursor-pointer shrink-0"
                        >
                          {!canEdit ? 'Pin My Shop' : 'Pin on Map'}
                        </button>
                      ) : (
                        <span className="text-[10px] text-slate-400 shrink-0">Unpinned</span>
                      )}
                    </div>
                  ))}

              {(directoryTab === 'stores' || directoryTab === 'all') &&
                shops
                  .filter(
                    (sh) =>
                      !mapFeatures.some(
                        (mf) => mf.kind === 'agent_shop' && mf.staffDocId === sh.docId
                      )
                  )
                  .filter((sh) => {
                    const q = searchQuery.trim().toLowerCase();
                    if (!q) return directoryTab === 'stores';
                    return `${sh.name} ${sh.docId} ${sh.areaCode} ${sh.officialMark}`
                      .toLowerCase()
                      .includes(q);
                  })
                  .map((sh) => (
                    <div
                      key={sh.id}
                      className="px-2.5 py-2 rounded-lg border border-dashed border-fuchsia-200 bg-fuchsia-50/40 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate flex items-center gap-1.5">
                          <Briefcase className="w-3.5 h-3.5 text-fuchsia-700 shrink-0" />
                          <span className="truncate">{sh.name}</span>
                        </p>
                        <p className="text-[10px] font-mono text-slate-500 truncate">
                          {sh.docId} · Agent Shop · {sh.areaCode}
                        </p>
                      </div>
                      {canEdit ? (
                        <button
                          type="button"
                          onClick={() =>
                            openNewFeatureForm('agent_shop', {
                              name: sh.name,
                              areaCode: sh.areaCode || 'MC-01',
                              storeCategory: 'Agent Shop',
                              staffDocId: sh.docId,
                              ownerCz: sh.ownerCitizenDocId,
                            })
                          }
                          className="px-2 py-1 text-[10px] font-semibold text-fuchsia-800 bg-white border border-fuchsia-300 rounded hover:bg-fuchsia-50 cursor-pointer shrink-0"
                        >
                          Pin on Map
                        </button>
                      ) : (
                        <span className="text-[10px] text-slate-400 shrink-0">Unpinned</span>
                      )}
                    </div>
                  ))}

              {(directoryTab === 'stores' || directoryTab === 'all') &&
                buildings
                  .filter(
                    (go) =>
                      !mapFeatures.some(
                        (mf) => mf.kind === 'gov_office' && mf.staffDocId === go.docId
                      )
                  )
                  .filter((go) => {
                    const q = searchQuery.trim().toLowerCase();
                    if (!q) return directoryTab === 'stores';
                    return `${go.name} ${go.docId} ${go.areaCode} ${go.officialMark}`
                      .toLowerCase()
                      .includes(q);
                  })
                  .map((go) => (
                    <div
                      key={go.id}
                      className="px-2.5 py-2 rounded-lg border border-dashed border-sky-200 bg-sky-50/40 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                          <span className="truncate">{go.name}</span>
                        </p>
                        <p className="text-[10px] font-mono text-slate-500 truncate">
                          {go.docId} · Gov Office · {go.areaCode}
                        </p>
                      </div>
                      {canEdit ? (
                        <button
                          type="button"
                          onClick={() =>
                            openNewFeatureForm('gov_office', {
                              name: go.name,
                              areaCode: go.areaCode || 'MC-01',
                              storeCategory: 'Government Office',
                              staffDocId: go.docId,
                            })
                          }
                          className="px-2 py-1 text-[10px] font-semibold text-sky-800 bg-white border border-sky-300 rounded hover:bg-sky-50 cursor-pointer shrink-0"
                        >
                          Pin on Map
                        </button>
                      ) : (
                        <span className="text-[10px] text-slate-400 shrink-0">Unpinned</span>
                      )}
                    </div>
                  ))}

              {(directoryTab === 'stores' || directoryTab === 'all') &&
                branches
                  .filter((br) => {
                    const bCode = br.branchCode || br.docId;
                    return !mapFeatures.some(
                      (mf) => mf.kind === 'bank' && mf.branchCode === bCode
                    );
                  })
                  .filter((br) => {
                    const q = searchQuery.trim().toLowerCase();
                    if (!q) return directoryTab === 'stores';
                    return `${br.branchName || ''} ${br.branchCode || ''} ${br.docId} ${br.areaCode || ''}`
                      .toLowerCase()
                      .includes(q);
                  })
                  .map((br) => {
                    const bCode = br.branchCode || br.docId;
                    return (
                      <div
                        key={br.id}
                        className="px-2.5 py-2 rounded-lg border border-dashed border-emerald-300 bg-emerald-50/40 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 truncate flex items-center gap-1.5">
                            <Landmark className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                            <span className="truncate">{br.branchName || bCode}</span>
                          </p>
                          <p className="text-[10px] font-mono text-slate-500 truncate">
                            {bCode} · Civic Bank Branch · {br.areaCode || 'Registry'}
                          </p>
                        </div>
                        {canEdit ? (
                          <button
                            type="button"
                            onClick={() =>
                              openNewFeatureForm('bank', {
                                name: br.branchName || bCode,
                                areaCode: br.areaCode || 'MC-01',
                                storeCategory: 'Civic Bank Branch',
                                branchCode: bCode,
                              })
                            }
                            className="px-2 py-1 text-[10px] font-semibold text-emerald-900 bg-white border border-emerald-300 rounded hover:bg-emerald-50 cursor-pointer shrink-0"
                          >
                            Pin Bank on Map
                          </button>
                        ) : (
                          <span className="text-[10px] text-slate-400 shrink-0">Unpinned</span>
                        )}
                      </div>
                    );
                  })}

              {(directoryTab === 'all' || directoryTab === 'housing') &&
                filteredPlots.map((pl) => {
                  const stackTotal = stackedPlotPeersMap.get(pl.id)?.length ?? 1;
                  const addrLineParts = [
                    pl.streetAddress || pl.addressLine,
                    pl.roadName,
                    pl.buildingName,
                    pl.stackLabel,
                    pl.sectionName,
                    pl.districtName,
                  ].filter(Boolean);
                  return (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => {
                        setSelected({ source: 'plot', item: pl });
                        onSelectPlot?.(pl);
                        focusBox(pl.minX, pl.maxX, pl.minZ, pl.maxZ);
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {pl.name} ({pl.docId})
                        </p>
                        {addrLineParts.length > 0 && (
                          <p className="text-[10px] text-slate-600 truncate mt-0.5">
                            {addrLineParts.join(' · ')}
                          </p>
                        )}
                        <p className="text-[10px] font-mono text-slate-500 tabular-nums mt-0.5">
                          PIN {pl.pinCode || deriveBoxPinInfo(pl.minX, pl.maxX, pl.minZ, pl.maxZ).primaryPin} · ({pl.minX},{pl.minY}–{pl.maxY},{pl.minZ}) · Owner {pl.citizenDocId}
                        </p>
                      </div>
                      <span className="px-1.5 py-0.5 text-[10px] font-medium rounded border bg-amber-50 text-amber-900 border-amber-300 shrink-0">
                        {pl.plotType === 'house'
                          ? stackTotal > 1
                            ? `House ×${stackTotal}`
                            : 'House Plot'
                          : pl.plotType === 'apt_building'
                          ? stackTotal > 1
                            ? `Apt ×${stackTotal}`
                            : 'Apt Plot'
                          : pl.plotType === 'bank'
                          ? 'Bank Plot'
                          : pl.plotType === 'agent'
                          ? 'Agent Plot'
                          : pl.plotType === 'office'
                          ? 'Office Plot'
                          : pl.plotType === 'commercial'
                          ? 'Commercial'
                          : stackTotal > 1
                          ? `Plot ×${stackTotal}`
                          : 'Plot'}
                      </span>
                    </button>
                  );
                })}

              {filteredFeatures.length === 0 && filteredPlots.length === 0 && (
                <p className="text-xs text-slate-500 py-4 text-center">
                  {canEdit
                    ? 'No places mapped yet. Add districts, road names, stores, housing areas, apartments, or import .mcworld.'
                    : 'No places or plots match your search.'}
                </p>
              )}
            </div>
          </div>
        </div>
        )}
      </div>
    </div>
  );
}
