import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Anchor,
  ArrowLeftRight,
  Briefcase,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Cloud,
  Compass,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  Flag,
  HelpCircle,
  Home,
  Landmark,
  Layers,
  Link2,
  Map as MapIcon,
  MapPin,
  Maximize2,
  Minimize2,
  Navigation,
  Pencil,
  Plus,
  Route,
  Search,
  Shield,
  Sparkles,
  Store,
  Trash2,
  Undo2,
  Unlink,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  convertPriceEmrToIon,
  convertPriceIonToEmr,
  formatPriceValue,
  generateDocId,
  roundEmrPrice,
  roundIonPrice as roundMenuIonPrice,
} from '../lib/currency';
import {
  boxMatchesPinInfo,
  chunkBounds,
  chunkToPinCode,
  coordsToPinCode,
  deriveBoxPinInfo,
  parseChunkPinCode,
  worldToChunk,
} from '../lib/chunkPinCode';
import {
  cacheTerrainLayersOffline,
  getMapDownloadPreference,
  MapDownloadPromptPref,
  setMapDownloadPreference,
} from '../lib/cloudinaryGallery';
import {
  BorderOffsetAxis,
  computeBoundsFromPoints,
  computePolygonCentroid,
  formatPointsText3D,
  generateClosedBorderFromEdge,
  isClosedPolygonPoints,
  parsePointsText3D,
} from '../lib/mapBorderTools';
import {
  collectApartmentComplexNames,
  collectHousingSections,
  computeApartmentBlockHeight,
  computeApartmentFloorBands,
  computeBlockDefHeight,
  computeBoxBlockCount,
  computeFlatVolumeBlocks,
  computePlotFootprint,
  formatAutoFlatNumber,
  formatHousingPlotCode,
  generateApartmentBlockFlats,
  generateFlatsFromBlockDef,
  getOwnershipDisplayLabel,
  getPublicFeatureDisplayLabel,
  GROUND_FLOOR_MODE_LABELS,
  groupApartmentComplexes,
  isPreCutPlotClaimed,
  OWNERSHIP_KIND_BADGE_CLASSES,
  OWNERSHIP_KIND_LABELS,
  resolveBidirectionalPrice,
  resolvePlotOwnershipKind,
  roundIonPrice,
} from '../lib/housingHelpers';
import {
  CUSTOM_OPTION_VALUE,
  collectMenuCategoryOptions,
  collectMenuSizeOptions,
  collectMenuSubGroupOptions,
  groupMenuItemsByCategoryAndSubGroup,
} from '../lib/menuCategories';
import {
  ApartmentBlockDef,
  GalleryTerrainItem,
  GroundFloorMode,
  MapFeature,
  MapFeatureKind,
  MapPoint3D,
  OwnershipKind,
  Plot,
  PlotAddressCategory,
  PlotType,
  PriceCalcMode,
  StoreMenuItem,
} from '../types/civic';
import { CascadingLocationFields, QuickAddSubParcelHint } from './CascadingLocationFields';
import { TerrainUploadStudio } from './TerrainUploadStudio';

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
    fill: 'rgba(37, 99, 235, 0.06)',
    stroke: '#2563eb',
    text: '#1e40af',
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
    dashed: true,
  },
  section: {
    kind: 'section',
    label: 'Section / Subdivision',
    shortLabel: 'Section',
    fill: 'rgba(8, 145, 178, 0.08)',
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
    label: 'Restricted / Unrendered Area',
    shortLabel: 'Non-Render',
    fill: 'rgba(220, 38, 38, 0.14)',
    stroke: '#dc2626',
    text: '#991b1b',
    badgeClass: 'bg-red-50 text-red-800 border-red-300',
    dashed: true,
  },
  under_render: {
    kind: 'under_render',
    label: 'Planned Expansion Zone',
    shortLabel: 'Planned Zone',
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
    mapFeatures,
    plots,
    citizens,
    territories,
    highways,
    merchants,
    shops,
    buildings,
    branches,
    galleryTerrain,
    activeCitizen,
    upsertDoc,
    removeDoc,
    operatorSession,
    notify,
  } = useCivic();

  const emrPerIon = Math.max(0.0001, Number(registry?.emrPerIon) || 1);

  const ownedMerchants = useMemo(
    () =>
      activeCitizen
        ? merchants.filter(
            (m) =>
              m.citizenDocId === activeCitizen.docId ||
              (Array.isArray(m.managerCitizenDocIds) &&
                m.managerCitizenDocIds.includes(activeCitizen.docId))
          )
        : [],
    [activeCitizen, merchants]
  );

  const ownedMerchantDocIds = useMemo(
    () => new Set(ownedMerchants.map((m) => m.docId)),
    [ownedMerchants]
  );

  const isOwnedStoreFeature = useCallback(
    (mf: MapFeature) => {
      if (!activeCitizen) return false;
      const czId = activeCitizen.docId;
      if (Array.isArray(mf.managerCitizenDocIds) && mf.managerCitizenDocIds.includes(czId)) {
        return true;
      }
      if (mf.merchantDocId && ownedMerchantDocIds.has(mf.merchantDocId)) return true;
      if (mf.ownerBusinessDocId && ownedMerchantDocIds.has(mf.ownerBusinessDocId)) return true;
      if (mf.kind === 'store' && mf.ownerCitizenDocId === czId) return true;
      return false;
    },
    [activeCitizen, ownedMerchantDocIds]
  );

  // Canvas viewport state (pixels per block = zoom)
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const [viewportSize, setViewportSize] = useState({ width: 920, height: 560 });
  const [centerWorld, setCenterWorld] = useState({ x: 0, z: 0 });
  const [zoom, setZoom] = useState(2.2);
  const [cursorWorld, setCursorWorld] = useState<{ x: number; z: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ clientX: number; clientY: number; startX: number; startZ: number } | null>(null);
  const movedDuringDragRef = useRef(false);

  // View Modes & Layers
  const [viewMode, setViewMode] = useState<'studio' | 'map'>('studio');
  const [isFullView, setIsFullView] = useState(false);
  const [showTerrainLayer, setShowTerrainLayer] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showChunkGrid, setShowChunkGrid] = useState(true);
  const [showPlotsLayer, setShowPlotsLayer] = useState(true);
  const [showTerrainUploader, setShowTerrainUploader] = useState(false);

  // Filters & Search
  const [kindFilter, setKindFilter] = useState<KindFilterOption>('ALL');
  const [areaFilter, setAreaFilter] = useState<string>('ALL');
  const [chainFilter, setChainFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [directoryTab, setDirectoryTab] = useState<DirectoryTab>('all');

  // Offline Map Download Prompt State
  const [downloadPref, setDownloadPref] = useState<MapDownloadPromptPref>(() =>
    getMapDownloadPreference()
  );
  const [downloadPromptDismissedSession, setDownloadPromptDismissedSession] = useState(false);
  const [downloadingOffline, setDownloadingOffline] = useState(false);
  const autoCachedKeyRef = useRef<string>('');

  // Selection
  const [selected, setSelected] = useState<SelectedItem>(null);

  // Interactive Map Tool Mode
  const [mapToolMode, setMapToolMode] = useState<'none' | 'pick_box' | 'pick_pin' | 'draw_poly'>('none');
  const [pickBoxCorner1, setPickBoxCorner1] = useState<{ x: number; z: number } | null>(null);

  // Feature Editor State
  const [showEditor, setShowEditor] = useState(false);
  const [editingFeatureId, setEditingFeatureId] = useState<string | null>(null);
  const [editorMenuGroup, setEditorMenuGroup] = useState<EditorMenuGroup>('plot');
  const [fKind, setFKind] = useState<MapFeatureKind>('ready_to_claim_plot');
  const [fName, setFName] = useState('');
  const [fAreaCode, setFAreaCode] = useState('MC-01');
  const [fDistrictName, setFDistrictName] = useState('');
  const [fSectionName, setFSectionName] = useState('');
  const [fRoadName, setFRoadName] = useState('');
  const [fStreetAddress, setFStreetAddress] = useState('');
  const [fStoreCategory, setFStoreCategory] = useState('');
  const [fChainGroup, setFChainGroup] = useState('');
  const [fMenuItems, setFMenuItems] = useState<StoreMenuItem[]>([]);
  const [newMenuName, setNewMenuName] = useState('');
  const [newMenuCat, setNewMenuCat] = useState('');
  const [newMenuCustomCat, setNewMenuCustomCat] = useState('');
  const [newMenuSubGroup, setNewMenuSubGroup] = useState('');
  const [newMenuSizeOption, setNewMenuSizeOption] = useState('');
  const [newMenuCustomSize, setNewMenuCustomSize] = useState('');
  const [newMenuDesc, setNewMenuDesc] = useState('');
  const [newMenuPriceEmr, setNewMenuPriceEmr] = useState('');
  const [newMenuPriceIon, setNewMenuPriceIon] = useState('');
  const [linkMenuPrices, setLinkMenuPrices] = useState(true);
  const [editingMenuItemId, setEditingMenuItemId] = useState<string | null>(null);
  const [openEditorMenuCats, setOpenEditorMenuCats] = useState<Record<string, boolean>>({});
  const [openEditorMenuSubs, setOpenEditorMenuSubs] = useState<Record<string, boolean>>({});
  const [openPublicMenuCats, setOpenPublicMenuCats] = useState<Record<string, boolean>>({});
  const [openPublicMenuSubs, setOpenPublicMenuSubs] = useState<Record<string, boolean>>({});
  const [fManagerIds, setFManagerIds] = useState<string[]>([]);
  const [newManagerIdInput, setNewManagerIdInput] = useState('');
  const [fBuildingOrComplex, setFBuildingOrComplex] = useState('');
  const [fFloorOrUnit, setFFloorOrUnit] = useState('');
  const [fMerchantDocId, setFMerchantDocId] = useState('');
  const [fStaffDocId, setFStaffDocId] = useState('');
  const [fBranchCode, setFBranchCode] = useState('');
  const [fPlotIncludeAddress, setFPlotIncludeAddress] = useState(true);
  const [fStatus, setFStatus] = useState('Claimable');
  const [fOwnerCz, setFOwnerCz] = useState('');
  const [fPriceIon, setFPriceIon] = useState('');
  const [fPricePerBlockIon, setFPricePerBlockIon] = useState('');
  const [fPriceMode, setFPriceMode] = useState<PriceCalcMode>('total');
  const [fMinX, setFMinX] = useState('0');
  const [fMaxX, setFMaxX] = useState('15');
  const [fMinY, setFMinY] = useState('64');
  const [fMaxY, setFMaxY] = useState('73');
  const [fMinZ, setFMinZ] = useState('0');
  const [fMaxZ, setFMaxZ] = useState('15');
  const [fPointsText, setFPointsText] = useState('');
  const [fNotes, setFNotes] = useState('');
  // Housing area / pre-cut plot / apartment block fields
  const [fHousingPrefix, setFHousingPrefix] = useState('P');
  const [fPlotCode, setFPlotCode] = useState('');
  const [fIsPrivateHouse, setFIsPrivateHouse] = useState(false);
  const [fIsClaimed, setFIsClaimed] = useState<'auto' | 'claimed' | 'unclaimed'>('auto');
  const [fAptComplexName, setFAptComplexName] = useState('');
  const [fCustomComplexInput, setFCustomComplexInput] = useState(false);
  const [fBlockName, setFBlockName] = useState('');
  const [fFloorCount, setFFloorCount] = useState('');
  const [fUnitsPerFloor, setFUnitsPerFloor] = useState('');
  const [fFloorGapBlocks, setFFloorGapBlocks] = useState('0');
  const [fFlatWidth, setFFlatWidth] = useState('');
  const [fFlatLength, setFFlatLength] = useState('');
  const [fFlatHeight, setFFlatHeight] = useState('4');
  const [fFloor1StartY, setFFloor1StartY] = useState('');
  // Ownership classification (Private Person, Private Business, Government, People of the Apartment)
  const [fOwnershipType, setFOwnershipType] = useState<OwnershipKind>('private_person');
  const [fOwnerBusinessDocId, setFOwnerBusinessDocId] = useState('');
  const [fOwnerGroupLabel, setFOwnerGroupLabel] = useState('');
  const [showInspectorFlats, setShowInspectorFlats] = useState(false);
  const [fIsSingleBlock, setFIsSingleBlock] = useState(false);
  const [fAptBlocks, setFAptBlocks] = useState<ApartmentBlockDef[]>([]);
  const [expandedInfoBlockId, setExpandedInfoBlockId] = useState<string | null>(null);
  const [quickCoordPaste, setQuickCoordPaste] = useState('');
  const [storeRadius, setStoreRadius] = useState('3');
  const [borderOffsetValue, setBorderOffsetValue] = useState('-3');
  const [borderOffsetAxis, setBorderOffsetAxis] = useState<BorderOffsetAxis>('auto_left_right');
  const [borderYThickness, setBorderYThickness] = useState('0');
  const [preOffsetPointsBackup, setPreOffsetPointsBackup] = useState<string | null>(null);
  const [drawToolY, setDrawToolY] = useState('65');
  const [savingFeature, setSavingFeature] = useState(false);

  const apartmentComplexList = useMemo(
    () => collectApartmentComplexNames(mapFeatures, plots),
    [mapFeatures, plots]
  );

  const apartmentComplexGroups = useMemo(
    () => groupApartmentComplexes(mapFeatures, plots),
    [mapFeatures, plots]
  );

  const apartmentComplexFeatureNames = useMemo(() => {
    const names = new Set<string>();
    for (const mf of mapFeatures) {
      if (mf.kind === 'apartment') {
        if (mf.name?.trim()) names.add(mf.name.trim().toLowerCase());
        if (mf.apartmentComplexName?.trim()) names.add(mf.apartmentComplexName.trim().toLowerCase());
      }
    }
    return names;
  }, [mapFeatures]);

  const housingSectionsList = useMemo(
    () => collectHousingSections(mapFeatures),
    [mapFeatures]
  );

  const areaOptions = useMemo(() => {
    const codes = new Set<string>();
    for (const t of territories) {
      if (t.kind === 'city' || t.kind === 'special') codes.add(t.fullCode);
    }
    for (const mf of mapFeatures) {
      if (mf.areaCode) codes.add(mf.areaCode);
    }
    for (const pl of plots) {
      if (pl.areaCode) codes.add(pl.areaCode);
    }
    return Array.from(codes).sort();
  }, [territories, mapFeatures, plots]);

  const terrainSorted = useMemo(() => {
    return [...galleryTerrain].filter((g) => g.visible !== false);
  }, [galleryTerrain]);

  // Automatic silent offline caching if user chose "Always Yes"
  useEffect(() => {
    if (downloadPref !== 'always' || galleryTerrain.length === 0) return;
    const key = galleryTerrain.map((g) => `${g.id}:${g.imageUrl}`).join('|');
    if (autoCachedKeyRef.current === key) return;
    autoCachedKeyRef.current = key;
    void cacheTerrainLayersOffline(galleryTerrain, { triggerFileDownload: false });
  }, [downloadPref, galleryTerrain]);

  const showDownloadPopup =
    downloadPref === 'ask' &&
    !downloadPromptDismissedSession &&
    galleryTerrain.length > 0;

  const handleDownloadMapAction = async (mode: 'once' | 'always' | 'never') => {
    if (mode === 'never') {
      setMapDownloadPreference('never');
      setDownloadPref('never');
      setDownloadPromptDismissedSession(true);
      notify('Offline map download prompt disabled.', 'info');
      return;
    }

    if (mode === 'always') {
      setMapDownloadPreference('always');
      setDownloadPref('always');
    }

    setDownloadingOffline(true);
    try {
      const res = await cacheTerrainLayersOffline(galleryTerrain, {
        triggerFileDownload: mode === 'once',
      });
      setDownloadPromptDismissedSession(true);
      notify(
        mode === 'always'
          ? `Always Download enabled — cached ${res.cachedCount} map terrain layer(s) offline.`
          : `Downloaded & cached ${res.cachedCount} terrain layer(s) for offline use.`,
        res.cachedCount > 0 ? 'success' : 'info'
      );
    } finally {
      setDownloadingOffline(false);
    }
  };

  // Sync external selectedPlotId
  useEffect(() => {
    if (!selectedPlotId) return;
    const found = plots.find((p) => p.id === selectedPlotId);
    if (found) {
      setSelected({ source: 'plot', item: found });
      setCenterWorld({
        x: (found.minX + found.maxX) / 2,
        z: (found.minZ + found.maxZ) / 2,
      });
    }
  }, [selectedPlotId, plots]);

  // Esc exits Full View or active draw tool
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (mapToolMode !== 'none') {
          setMapToolMode('none');
          setPickBoxCorner1(null);
        } else if (isFullView) {
          setIsFullView(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFullView, mapToolMode]);

  // Measure SVG container
  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 120 && rect.height > 120) {
        setViewportSize({ width: rect.width, height: rect.height });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isFullView, viewMode, showTerrainUploader, showEditor]);

  const searchedPinTarget = useMemo(() => parseChunkPinCode(searchQuery), [searchQuery]);

  const focusBox = useCallback(
    (minX: number, maxX: number, minZ: number, maxZ: number) => {
      const cx = (minX + maxX) / 2;
      const cz = (minZ + maxZ) / 2;
      const spanX = Math.max(12, Math.abs(maxX - minX) + 16);
      const spanZ = Math.max(12, Math.abs(maxZ - minZ) + 16);
      const fitZoom = Math.min(
        18,
        Math.max(
          0.35,
          Math.min(viewportSize.width / spanX, viewportSize.height / spanZ) * 0.78
        )
      );
      setCenterWorld({ x: cx, z: cz });
      setZoom(fitZoom);
    },
    [viewportSize.width, viewportSize.height]
  );

  const handleResetView = useCallback(() => {
    const boxes: { minX: number; maxX: number; minZ: number; maxZ: number }[] = [];
    for (const g of terrainSorted) boxes.push(g);
    for (const mf of mapFeatures) boxes.push(mf);
    for (const pl of plots) boxes.push(pl);

    if (boxes.length === 0) {
      setCenterWorld({ x: 0, z: 0 });
      setZoom(2.2);
      return;
    }

    const minX = Math.min(...boxes.map((b) => Math.min(b.minX, b.maxX)));
    const maxX = Math.max(...boxes.map((b) => Math.max(b.minX, b.maxX)));
    const minZ = Math.min(...boxes.map((b) => Math.min(b.minZ, b.maxZ)));
    const maxZ = Math.max(...boxes.map((b) => Math.max(b.minZ, b.maxZ)));
    focusBox(minX, maxX, minZ, maxZ);
  }, [terrainSorted, mapFeatures, plots, focusBox]);

  // Initial auto-fit once terrain or map items load
  const didInitialFitRef = useRef(false);
  useEffect(() => {
    if (didInitialFitRef.current) return;
    if (terrainSorted.length > 0 || mapFeatures.length > 0 || plots.length > 0) {
      didInitialFitRef.current = true;
      handleResetView();
    }
  }, [terrainSorted.length, mapFeatures.length, plots.length, handleResetView]);

  const chainGroupStats = useMemo(() => {
    const counts = new Map<string, number>();
    for (const mf of mapFeatures) {
      const cg = mf.chainGroup?.trim();
      if (cg) counts.set(cg, (counts.get(cg) || 0) + 1);
    }
    for (const mr of merchants) {
      const cg = mr.chainGroup?.trim();
      if (cg && !counts.has(cg)) counts.set(cg, 0);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [mapFeatures, merchants]);

  const filteredFeatures = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mapFeatures.filter((mf) => {
      // Strictly show only the Apartment Complex on the map; hide child block features linked to it
      if (
        mf.kind !== 'apartment' &&
        mf.kind !== 'road' &&
        mf.apartmentComplexName?.trim() &&
        apartmentComplexFeatureNames.has(mf.apartmentComplexName.trim().toLowerCase())
      ) {
        return false;
      }
      if (!matchesKindFilter(mf.kind, kindFilter)) return false;
      if (areaFilter !== 'ALL' && (mf.areaCode || '') !== areaFilter) return false;
      if (
        chainFilter !== 'ALL' &&
        (mf.chainGroup || '').trim().toLowerCase() !== chainFilter.trim().toLowerCase()
      ) {
        return false;
      }
      if (searchedPinTarget) {
        return boxMatchesPinInfo(mf.minX, mf.maxX, mf.minZ, mf.maxZ, searchedPinTarget);
      }
      if (!q) return true;
      const menuText = (mf.menuItems || [])
        .map((it) => `${it.name} ${it.category || ''} ${it.subGroup || ''} ${it.sizeOption || ''}`)
        .join(' ');
      const hay = [
        mf.name,
        mf.docId,
        mf.areaCode,
        mf.districtName,
        mf.sectionName,
        mf.roadName,
        mf.streetAddress,
        mf.storeCategory,
        mf.chainGroup,
        menuText,
        mf.buildingOrComplex,
        mf.branchCode,
        mf.merchantDocId,
        mf.staffDocId,
        mf.pinCode,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [mapFeatures, apartmentComplexFeatureNames, kindFilter, areaFilter, chainFilter, searchQuery, searchedPinTarget]);

  const filteredPlots = useMemo(() => {
    if (
      kindFilter !== 'ALL' &&
      kindFilter !== 'GROUP_PLOTS' &&
      kindFilter !== 'GROUP_HOUSING' &&
      kindFilter !== 'taken_plot'
    ) {
      return [];
    }
    const q = searchQuery.trim().toLowerCase();
    return plots.filter((pl) => {
      // Hide child apartment flat/block plot deeds from the map when the parent Apartment feature exists
      if (
        pl.apartmentComplexName?.trim() &&
        apartmentComplexFeatureNames.has(pl.apartmentComplexName.trim().toLowerCase())
      ) {
        return false;
      }
      if (areaFilter !== 'ALL' && pl.areaCode !== areaFilter) return false;
      if (searchedPinTarget) {
        return boxMatchesPinInfo(pl.minX, pl.maxX, pl.minZ, pl.maxZ, searchedPinTarget);
      }
      if (!q) return true;
      const hay = [
        pl.name,
        pl.docId,
        canEdit || !pl.apartmentComplexName || resolvePlotOwnershipKind(pl) !== 'private_person'
          ? pl.citizenDocId
          : '',
        pl.areaCode,
        pl.districtName,
        pl.sectionName,
        pl.roadName,
        pl.streetAddress,
        pl.buildingName,
        pl.stackLabel,
        pl.addressLine,
        pl.pinCode,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [plots, apartmentComplexFeatureNames, kindFilter, areaFilter, searchQuery, searchedPinTarget, canEdit]);

  // Group stacked plots sharing exact X/Z footprint
  const stackedPlotPeersMap = useMemo(() => {
    const groups = new Map<string, Plot[]>();
    for (const pl of plots) {
      const k = `${Math.min(pl.minX, pl.maxX)}:${Math.max(pl.minX, pl.maxX)}:${Math.min(pl.minZ, pl.maxZ)}:${Math.max(pl.minZ, pl.maxZ)}`;
      const arr = groups.get(k) || [];
      arr.push(pl);
      groups.set(k, arr);
    }
    const out = new Map<string, Plot[]>();
    for (const arr of groups.values()) {
      arr.sort((a, b) => a.minY - b.minY);
      for (const pl of arr) out.set(pl.id, arr);
    }
    return out;
  }, [plots]);

  // SVG World Viewport Bounds
  const viewWidthWorld = viewportSize.width / zoom;
  const viewHeightWorld = viewportSize.height / zoom;
  const viewMinX = centerWorld.x - viewWidthWorld / 2;
  const viewMinZ = centerWorld.z - viewHeightWorld / 2;
  const viewMaxX = viewMinX + viewWidthWorld;
  const viewMaxZ = viewMinZ + viewHeightWorld;

  const clientToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const el = canvasWrapRef.current;
      if (!el) return { x: 0, z: 0 };
      const rect = el.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      return {
        x: Math.round(viewMinX + px / zoom),
        z: Math.round(viewMinZ + py / zoom),
      };
    },
    [viewMinX, viewMinZ, zoom]
  );

  // Adaptive World Coordinate Grid lines
  const gridStep = zoom >= 4 ? 10 : zoom >= 1.5 ? 25 : zoom >= 0.7 ? 50 : 100;
  const gridLinesX = useMemo(() => {
    const start = Math.floor(viewMinX / gridStep) * gridStep;
    const end = Math.ceil(viewMaxX / gridStep) * gridStep;
    const arr: number[] = [];
    for (let x = start; x <= end && arr.length < 40; x += gridStep) arr.push(x);
    return arr;
  }, [viewMinX, viewMaxX, gridStep]);

  const gridLinesZ = useMemo(() => {
    const start = Math.floor(viewMinZ / gridStep) * gridStep;
    const end = Math.ceil(viewMaxZ / gridStep) * gridStep;
    const arr: number[] = [];
    for (let z = start; z <= end && arr.length < 40; z += gridStep) arr.push(z);
    return arr;
  }, [viewMinZ, viewMaxZ, gridStep]);

  const chunkLinesX = useMemo(() => {
    const start = Math.floor(viewMinX / 16) * 16;
    const end = Math.ceil(viewMaxX / 16) * 16;
    const arr: number[] = [];
    for (let x = start; x <= end && arr.length < 50; x += 16) arr.push(x);
    return arr;
  }, [viewMinX, viewMaxX]);

  const chunkLinesZ = useMemo(() => {
    const start = Math.floor(viewMinZ / 16) * 16;
    const end = Math.ceil(viewMaxZ / 16) * 16;
    const arr: number[] = [];
    for (let z = start; z <= end && arr.length < 50; z += 16) arr.push(z);
    return arr;
  }, [viewMinZ, viewMaxZ]);

  // Pan & Wheel Handlers
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    movedDuringDragRef.current = false;
    setIsDragging(true);
    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startX: centerWorld.x,
      startZ: centerWorld.z,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    setCursorWorld(clientToWorld(e.clientX, e.clientY));
    if (!isDragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.clientX;
    const dy = e.clientY - dragStartRef.current.clientY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      movedDuringDragRef.current = true;
    }
    setCenterWorld({
      x: dragStartRef.current.startX - dx / zoom,
      z: dragStartRef.current.startZ - dy / zoom,
    });
  };

  const handlePointerUp = () => {
    setIsDragging(false);
    dragStartRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    setZoom((prev) => Math.min(20, Math.max(0.25, Number((prev * factor).toFixed(3)))));
  };

  // Feature Editor Helpers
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

  const openNewFeatureForm = (
    initialKind: MapFeatureKind,
    preset?: {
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
    setEditorMenuGroup(kindToMenuGroup(initialKind));
    setFKind(initialKind);
    setFName(preset?.name || '');
    setFAreaCode(preset?.areaCode || areaOptions[0] || 'MC-01');
    setFDistrictName('');
    setFSectionName('');
    setFRoadName('');
    setFStreetAddress('');
    setFStoreCategory(preset?.storeCategory || '');
    setFChainGroup('');
    setFMenuItems([]);
    setEditingMenuItemId(null);
    setLinkMenuPrices(true);
    setNewMenuName('');
    setNewMenuCat('');
    setNewMenuCustomCat('');
    setNewMenuSubGroup('');
    setNewMenuSizeOption('');
    setNewMenuCustomSize('');
    setNewMenuDesc('');
    setNewMenuPriceEmr('');
    setNewMenuPriceIon('');
    setFManagerIds([]);
    setNewManagerIdInput('');
    setFBuildingOrComplex('');
    setFFloorOrUnit('');
    setFMerchantDocId(preset?.merchantDocId || '');
    setFStaffDocId(preset?.staffDocId || '');
    setFBranchCode(preset?.branchCode || '');
    setFPlotIncludeAddress(true);
    setFStatus(
      initialKind.startsWith('ready_') || initialKind === 'claimable_port'
        ? 'Claimable'
        : initialKind === 'store'
        ? 'Open Now'
        : 'Mapped'
    );
    setFOwnerCz(preset?.ownerCz || '');
    setFPriceIon('');
    setFPricePerBlockIon('');
    setFPriceMode('per_block');
    const cx = Math.round(centerWorld.x);
    const cz = Math.round(centerWorld.z);
    const r =
      initialKind === 'store' ||
      initialKind === 'bank' ||
      initialKind === 'agent_shop' ||
      initialKind === 'gov_office'
        ? 3
        : 8;
    setFMinX(String(cx - r));
    setFMaxX(String(cx + r));
    setFMinY('64');
    setFMaxY('73');
    setFMinZ(String(cz - r));
    setFMaxZ(String(cz + r));
    setFPointsText('');
    setPreOffsetPointsBackup(null);
    setFNotes('');
    setFHousingPrefix('P');
    setFPlotCode('');
    setFIsPrivateHouse(initialKind === 'ready_house_plot');
    setFIsClaimed('auto');
    setFAptComplexName('');
    setFCustomComplexInput(false);
    setFBlockName('');
    setFFloorCount('');
    setFUnitsPerFloor('');
    setFFloorGapBlocks('0');
    setFFlatWidth('');
    setFFlatLength('');
    setFFlatHeight('4');
    setFFloor1StartY('');
    setFOwnershipType(
      initialKind === 'store'
        ? 'private_business'
        : initialKind === 'gov_office' || initialKind === 'gov_land'
        ? 'government'
        : initialKind === 'apartment'
        ? 'apartment_residents'
        : 'private_person'
    );
    setFOwnerBusinessDocId('');
    setFOwnerGroupLabel('');
    setFIsSingleBlock(false);
    setFAptBlocks([]);
    setShowEditor(true);
    setViewMode('studio');
    setIsFullView(false);
  };

  const openEditFeatureForm = (mf: MapFeature) => {
    setEditingFeatureId(mf.id);
    setEditorMenuGroup(kindToMenuGroup(mf.kind));
    setFKind(mf.kind);
    setFName(mf.name);
    setFAreaCode(mf.areaCode || 'MC-01');
    setFDistrictName(mf.districtName || '');
    setFSectionName(mf.sectionName || '');
    setFRoadName(mf.roadName || '');
    setFStreetAddress(mf.streetAddress || '');
    setFStoreCategory(mf.storeCategory || '');
    setFChainGroup(mf.chainGroup || '');
    const existingMenu = Array.isArray(mf.menuItems) ? mf.menuItems.map((it) => ({ ...it })) : [];
    setFMenuItems(existingMenu);
    setEditingMenuItemId(null);
    setLinkMenuPrices(existingMenu.some((it) => it.priceLinked === false) ? false : true);
    setNewMenuName('');
    setNewMenuCat('');
    setNewMenuCustomCat('');
    setNewMenuSubGroup('');
    setNewMenuSizeOption('');
    setNewMenuCustomSize('');
    setNewMenuDesc('');
    setNewMenuPriceEmr('');
    setNewMenuPriceIon('');
    setFManagerIds(Array.isArray(mf.managerCitizenDocIds) ? [...mf.managerCitizenDocIds] : []);
    setNewManagerIdInput('');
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
          mf.floorOrUnit
      )
    );
    setFStatus(mf.status || 'Mapped');
    setFOwnerCz(mf.ownerCitizenDocId || '');
    const editBlockCount = computeBoxBlockCount(mf.minX, mf.maxX, mf.minY, mf.maxY, mf.minZ, mf.maxZ);
    const editMode: PriceCalcMode =
      mf.priceMode || (mf.pricePerBlockIon !== undefined ? 'per_block' : 'total');
    setFPriceMode(editMode);
    if (mf.claimPriceIon !== undefined || mf.pricePerBlockIon !== undefined) {
      const resolved = resolveBidirectionalPrice({
        mode: editMode,
        perBlock: mf.pricePerBlockIon,
        total: mf.claimPriceIon,
        blockCount: editBlockCount,
      });
      setFPricePerBlockIon(resolved.perBlock !== undefined ? String(resolved.perBlock) : '');
      setFPriceIon(resolved.total !== undefined ? String(resolved.total) : '');
    } else {
      setFPricePerBlockIon('');
      setFPriceIon('');
    }
    setFMinX(String(mf.minX));
    setFMaxX(String(mf.maxX));
    setFMinY(String(mf.minY));
    setFMaxY(String(mf.maxY));
    setFMinZ(String(mf.minZ));
    setFMaxZ(String(mf.maxZ));
    setFPointsText(mf.points && mf.points.length > 0 ? formatPointsText3D(mf.points) : '');
    setPreOffsetPointsBackup(null);
    setFNotes(mf.notes || '');
    setFHousingPrefix(mf.housingPrefix || 'P');
    setFPlotCode(mf.plotCode || '');
    setFIsPrivateHouse(Boolean(mf.isPrivateHouse));
    setFIsClaimed(mf.isClaimed === true ? 'claimed' : mf.isClaimed === false ? 'unclaimed' : 'auto');
    setFAptComplexName(mf.apartmentComplexName || '');
    setFCustomComplexInput(Boolean(mf.apartmentComplexName && !apartmentComplexList.includes(mf.apartmentComplexName)));
    setFBlockName(mf.blockName || '');
    setFFloorCount(mf.floorCount !== undefined ? String(mf.floorCount) : '');
    setFUnitsPerFloor(mf.unitsPerFloor !== undefined ? String(mf.unitsPerFloor) : '');
    setFFloorGapBlocks(mf.floorGapBlocks !== undefined ? String(mf.floorGapBlocks) : '0');
    setFFlatWidth(mf.flatWidth !== undefined ? String(mf.flatWidth) : '');
    setFFlatLength(mf.flatLength !== undefined ? String(mf.flatLength) : '');
    setFFlatHeight(mf.flatHeight !== undefined ? String(mf.flatHeight) : '4');
    setFFloor1StartY(mf.floor1StartY !== undefined ? String(mf.floor1StartY) : '');
    setFOwnershipType(
      mf.ownershipType ||
        (mf.kind === 'store' || mf.merchantDocId
          ? 'private_business'
          : mf.kind === 'gov_office' || mf.kind === 'gov_land'
          ? 'government'
          : 'private_person')
    );
    setFOwnerBusinessDocId(mf.ownerBusinessDocId || mf.merchantDocId || '');
    setFOwnerGroupLabel(mf.ownerGroupLabel || '');
    setFIsSingleBlock(Boolean(mf.isSingleBlock));
    setFAptBlocks(mf.apartmentBlocks ? mf.apartmentBlocks.map((b) => ({ ...b })) : []);
    setShowEditor(true);
    setViewMode('studio');
    setIsFullView(false);
  };

  const switchApartmentBlockMode = (single: boolean) => {
    setFIsSingleBlock(single);
    if (single) {
      setFAptBlocks((prev) => {
        if (prev.length > 0) {
          return [{ ...prev[0], blockCode: '', blockName: undefined }];
        }
        const baseMinX = Math.round(Number(fMinX) || 0);
        const baseMaxX = Math.round(Number(fMaxX) || baseMinX + 12);
        const baseMinY = Math.round(Number(fMinY) || 64);
        const baseMinZ = Math.round(Number(fMinZ) || 0);
        const baseMaxZ = Math.round(Number(fMaxZ) || baseMinZ + 12);
        const defaultGap = Math.max(0, Math.floor(Number(fFloorGapBlocks) || 0));
        const defaultFloors = 4;
        const defaultFlatH = 4;
        const h = computeBlockDefHeight({
          floorCount: defaultFloors,
          gfMode: 'lobby',
          flatHeight: defaultFlatH,
          floorGapBlocks: defaultGap,
        });
        return [
          {
            id: `blk_${Date.now()}_single`,
            blockCode: '',
            minX: Math.min(baseMinX, baseMaxX),
            maxX: Math.max(baseMinX, baseMaxX),
            minY: baseMinY,
            maxY: baseMinY + Math.max(1, h) - 1,
            minZ: Math.min(baseMinZ, baseMaxZ),
            maxZ: Math.max(baseMinZ, baseMaxZ),
            floorCount: defaultFloors,
            gfMode: 'lobby',
            unitsPerFloor: 1,
            floorGapBlocks: defaultGap,
            flatWidth: 6,
            flatLength: 6,
            flatHeight: defaultFlatH,
          },
        ];
      });
    } else {
      setFAptBlocks((prev) =>
        prev.map((b, idx) =>
          !b.blockCode?.trim()
            ? {
                ...b,
                blockCode: String.fromCharCode(65 + (idx % 26)),
                blockName: b.blockName || `Block ${String.fromCharCode(65 + (idx % 26))}`,
              }
            : b
        )
      );
    }
  };

  const addApartmentBlock = () => {
    setFAptBlocks((prev) => {
      if (prev.length >= 30) {
        notify('Maximum 30 blocks per apartment complex.', 'info');
        return prev;
      }
      const usedCodes = new Set(prev.map((b) => b.blockCode.trim().toUpperCase()));
      let nextCode = 'A';
      for (let i = 0; i < 26; i++) {
        const ch = String.fromCharCode(65 + i);
        if (!usedCodes.has(ch)) {
          nextCode = ch;
          break;
        }
      }
      if (usedCodes.has(nextCode)) {
        nextCode = `B${prev.length + 1}`;
      }
      const baseMinX = Math.round(Number(fMinX) || 0);
      const baseMaxX = Math.round(Number(fMaxX) || baseMinX + 12);
      const baseMinY = Math.round(Number(fMinY) || 64);
      const baseMinZ = Math.round(Number(fMinZ) || 0);
      const baseMaxZ = Math.round(Number(fMaxZ) || baseMinZ + 12);
      const defaultGap = Math.max(0, Math.floor(Number(fFloorGapBlocks) || 0));
      const defaultFloors = 4;
      const defaultFlatH = 4;
      const h = computeBlockDefHeight({
        floorCount: defaultFloors,
        gfMode: 'lobby',
        flatHeight: defaultFlatH,
        floorGapBlocks: defaultGap,
      });
      const newBlock: ApartmentBlockDef = {
        id: `blk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        blockCode: nextCode,
        blockName: `Block ${nextCode}`,
        minX: Math.min(baseMinX, baseMaxX),
        maxX: Math.max(baseMinX, baseMaxX),
        minY: baseMinY,
        maxY: baseMinY + Math.max(1, h) - 1,
        minZ: Math.min(baseMinZ, baseMaxZ),
        maxZ: Math.max(baseMinZ, baseMaxZ),
        floorCount: defaultFloors,
        gfMode: 'lobby',
        unitsPerFloor: 1,
        floorGapBlocks: defaultGap,
        flatWidth: 6,
        flatLength: 6,
        flatHeight: defaultFlatH,
      };
      return [...prev, newBlock];
    });
  };

  const updateApartmentBlock = (id: string, patch: Partial<ApartmentBlockDef>) => {
    setFAptBlocks((prev) =>
      prev.map((b) => {
        if (b.id !== id) return b;
        const next: ApartmentBlockDef = { ...b, ...patch };
        const dimsChanged =
          patch.flatWidth !== undefined ||
          patch.flatLength !== undefined ||
          patch.flatHeight !== undefined;
        const priceChanged =
          patch.priceMode !== undefined ||
          patch.flatPricePerBlockIon !== undefined ||
          patch.flatTotalPriceIon !== undefined;
        if (dimsChanged || priceChanged) {
          const vol = computeFlatVolumeBlocks(next.flatWidth, next.flatLength, next.flatHeight);
          const mode: PriceCalcMode = next.priceMode || 'per_block';
          const resolved = resolveBidirectionalPrice({
            mode,
            perBlock: next.flatPricePerBlockIon,
            total: next.flatTotalPriceIon,
            blockCount: vol,
          });
          next.priceMode = mode;
          next.flatPricePerBlockIon = resolved.perBlock;
          next.flatTotalPriceIon = resolved.total;
        }
        return next;
      })
    );
  };

  const removeApartmentBlock = (id: string) => {
    setFAptBlocks((prev) => prev.filter((b) => b.id !== id));
  };

  const syncApartmentBlockMaxY = (id: string) => {
    setFAptBlocks((prev) =>
      prev.map((b) => {
        if (b.id !== id) return b;
        const h = computeBlockDefHeight({
          floorCount: b.floorCount,
          gfMode: b.gfMode,
          flatHeight: b.flatHeight,
          floorGapBlocks: b.floorGapBlocks,
          minY: b.minY,
          floor1StartY: b.floor1StartY,
        });
        return { ...b, maxY: Math.round(b.minY) + Math.max(1, h) - 1 };
      })
    );
  };

  const handleStartMapTool = (mode: 'pick_box' | 'pick_pin' | 'draw_poly') => {
    setPickBoxCorner1(null);
    setMapToolMode(mode);
    setShowEditor(true);
    notify(
      mode === 'pick_box'
        ? 'Click Corner 1 then Corner 2 on the map canvas'
        : mode === 'pick_pin'
        ? 'Click a spot on the map canvas to pin this place'
        : 'Click points along the road/border on the map canvas',
      'info'
    );
  };

  const applyPasteCoords = () => {
    const parsed = parseTwoCornerPaste(quickCoordPaste);
    if (!parsed) {
      notify('Paste 6 numbers: x1 y1 z1 x2 y2 z2', 'error');
      return;
    }
    setFMinX(String(parsed.minX));
    setFMaxX(String(parsed.maxX));
    setFMinY(String(parsed.minY));
    setFMaxY(String(parsed.maxY));
    setFMinZ(String(parsed.minZ));
    setFMaxZ(String(parsed.maxZ));
    focusBox(parsed.minX, parsed.maxX, parsed.minZ, parsed.maxZ);
    notify('Applied coordinates from paste', 'success');
  };

  const handleLoadRoadOffsetExample = () => {
    const example =
      '-6,123,43; -6,123,60; -6,124,60; -6,124,65; -2,124,65; -2,125,65; 4,125,65; 4,124,65; 15,124,65; 15,123,65; 19,123,65; 19,122,65; 29,122,65; 37,117,65; 38,116,65; 38,116,74';
    setPreOffsetPointsBackup(null);
    setFPointsText(example);
    setBorderOffsetValue('-3');
    const pts = parsePointsText3D(example, Number(drawToolY) || 65);
    applyBoundsFromPointList(pts);
    const b = computeBoundsFromPoints(pts);
    if (b) focusBox(b.minX, b.maxX, b.minZ, b.maxZ);
  };

  const handleGenerateBorderOffset = (overrideVal?: number) => {
    const pts = parsePointsText3D(fPointsText, Number(drawToolY) || 65);
    if (pts.length < 2) {
      notify('Enter or draw at least 2 path points before building the other side.', 'error');
      return;
    }
    const offset = overrideVal !== undefined ? overrideVal : Number(borderOffsetValue) || -3;
    const yThick = Number(borderYThickness) || 0;
    setPreOffsetPointsBackup(fPointsText);
    const closed = generateClosedBorderFromEdge(pts, offset, borderOffsetAxis, yThick);
    const formatted = formatPointsText3D(closed);
    setFPointsText(formatted);
    applyBoundsFromPointList(closed);
    const b = computeBoundsFromPoints(closed);
    if (b) focusBox(b.minX, b.maxX, b.minZ, b.maxZ);
    notify(`Generated closed border (${closed.length} pts, offset ${offset})`, 'success');
  };

  const handleUndoBorderOffset = () => {
    if (!preOffsetPointsBackup) return;
    setFPointsText(preOffsetPointsBackup);
    const pts = parsePointsText3D(preOffsetPointsBackup, Number(drawToolY) || 65);
    applyBoundsFromPointList(pts);
    setPreOffsetPointsBackup(null);
  };

  const handleMapCanvasToolClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (movedDuringDragRef.current) return;
    const { x, z } = clientToWorld(e.clientX, e.clientY);

    if (mapToolMode === 'none') {
      return;
    }

    if (mapToolMode === 'pick_box') {
      if (!pickBoxCorner1) {
        setPickBoxCorner1({ x, z });
        notify(`Corner 1 at (${x}, ${z}) — click Corner 2`, 'info');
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
        notify(`Selected box X[${minX}..${maxX}] Z[${minZ}..${maxZ}]`, 'success');
      }
      return;
    }

    if (mapToolMode === 'draw_poly') {
      const y = Math.round(Number(drawToolY) || 65);
      const existing = parsePointsText3D(fPointsText, y);
      const updated = [...existing, { x, y, z }].slice(0, 60);
      setPreOffsetPointsBackup(null);
      setFPointsText(formatPointsText3D(updated));
      applyBoundsFromPointList(updated);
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

    const isLocationLocked = !canEdit && Boolean(existing);
    setSavingFeature(true);
    try {
      const x1 = isLocationLocked && existing ? existing.minX : Number(fMinX) || 0;
      const x2 = isLocationLocked && existing ? existing.maxX : Number(fMaxX) || 0;
      const y1 = isLocationLocked && existing ? existing.minY : Number(fMinY) || 0;
      const y2 = isLocationLocked && existing ? existing.maxY : Number(fMaxY) || 0;
      const z1 = isLocationLocked && existing ? existing.minZ : Number(fMinZ) || 0;
      const z2 = isLocationLocked && existing ? existing.maxZ : Number(fMaxZ) || 0;
      let minX = Math.min(x1, x2);
      let maxX = Math.max(x1, x2);
      let minY = Math.min(y1, y2);
      let maxY = Math.max(y1, y2);
      let minZ = Math.min(z1, z2);
      let maxZ = Math.max(z1, z2);
      const pts =
        isLocationLocked && existing
          ? existing.points || []
          : parsePointsText3D(fPointsText).slice(0, 60);
      const docId = existing?.docId || generateDocId('MAP', 'GEO');
      const recId = existing?.id || `map_${Date.now()}`;
      const plotBlockCount = computeBoxBlockCount(minX, maxX, minY, maxY, minZ, maxZ);
      const parsedPerBlock =
        fPricePerBlockIon.trim() !== '' ? Math.max(0, Number(fPricePerBlockIon) || 0) : undefined;
      const parsedTotal =
        fPriceIon.trim() !== '' ? Math.max(0, Number(fPriceIon) || 0) : undefined;
      const resolvedPlotPrice = resolveBidirectionalPrice({
        mode: fPriceMode,
        perBlock: parsedPerBlock,
        total: parsedTotal,
        blockCount: plotBlockCount,
      });
      const priceVal = resolvedPlotPrice.total;
      const pricePerBlockVal = resolvedPlotPrice.perBlock;

      const resolvedKind: MapFeatureKind = !canEdit
        ? existing?.kind || 'store'
        : fKind;
      const resolvedOwnerCz = !canEdit
        ? existing?.ownerCitizenDocId || activeCitizen?.docId
        : fOwnerCz.trim().slice(0, 40) || undefined;
      const resolvedMerchantDocId = !canEdit
        ? existing?.merchantDocId ||
          (ownedMerchantDocIds.has(fMerchantDocId)
            ? fMerchantDocId
            : ownedMerchants[0]?.docId || undefined)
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

      const isPlotKind = kindToMenuGroup(resolvedKind) === 'plot';
      const isHousingOrSection = resolvedKind === 'housing_area' || resolvedKind === 'section';
      const footprint = computePlotFootprint(minX, maxX, minZ, maxZ);
      const parsedFloors = fFloorCount.trim() ? Math.max(0, Math.floor(Number(fFloorCount) || 0)) : undefined;
      const parsedUnits = fUnitsPerFloor.trim() ? Math.max(0, Math.floor(Number(fUnitsPerFloor) || 0)) : undefined;
      const parsedGap = fFloorGapBlocks.trim() !== '' ? Math.max(0, Math.floor(Number(fFloorGapBlocks) || 0)) : 0;
      const parsedFlatW = fFlatWidth.trim() ? Math.max(1, Math.floor(Number(fFlatWidth) || 0)) : undefined;
      const parsedFlatL = fFlatLength.trim() ? Math.max(1, Math.floor(Number(fFlatLength) || 0)) : undefined;
      const parsedFlatH = fFlatHeight.trim() ? Math.max(1, Math.floor(Number(fFlatHeight) || 0)) : undefined;
      const parsedFloor1StartY =
        fFloor1StartY.trim() !== '' && Number.isFinite(Number(fFloor1StartY))
          ? Math.round(Number(fFloor1StartY))
          : undefined;
      const hasAptBlockSpecs =
        (isPlotKind || resolvedKind === 'apartment') &&
        Boolean(fAptComplexName.trim() || fBlockName.trim() || parsedFloors);
      const calcBlockHeight =
        parsedFloors && parsedFlatH
          ? computeBlockDefHeight({
              floorCount: parsedFloors,
              gfMode: 'lobby',
              flatHeight: parsedFlatH,
              floorGapBlocks: parsedGap,
              minY,
              floor1StartY: parsedFloor1StartY,
            })
          : undefined;
      const resolvedPlotCode = fPlotCode.trim()
        ? formatHousingPlotCode(fHousingPrefix || 'P', fPlotCode)
        : undefined;
      const resolvedClaimedFlag =
        fIsClaimed === 'claimed'
          ? true
          : fIsClaimed === 'unclaimed'
          ? false
          : undefined;

      const resolvedOwnershipType: OwnershipKind | undefined =
        resolvedKind === 'store'
          ? 'private_business'
          : resolvedKind === 'gov_land' || resolvedKind === 'gov_office'
          ? 'government'
          : isPlotKind || resolvedKind === 'apartment'
          ? fOwnershipType
          : undefined;
      const linkedBizDocId =
        resolvedOwnershipType === 'private_business'
          ? (resolvedMerchantDocId || fOwnerBusinessDocId.trim()).slice(0, 40) || undefined
          : undefined;
      const linkedBizRec = linkedBizDocId
        ? merchants.find((m) => m.docId === linkedBizDocId)
        : undefined;
      const linkedBizName =
        resolvedOwnershipType === 'private_business'
          ? (linkedBizRec?.businessName || (resolvedKind === 'store' ? fName.trim() : '')).slice(0, 100) || undefined
          : undefined;
      const linkedGroupLabel =
        resolvedOwnershipType === 'government'
          ? (fOwnerGroupLabel.trim() || 'Government').slice(0, 100)
          : resolvedOwnershipType === 'apartment_residents'
          ? (
              fOwnerGroupLabel.trim() ||
              (fAptComplexName.trim()
                ? `People of ${fAptComplexName.trim()}`
                : 'People of the Apartment')
            ).slice(0, 100)
          : undefined;

      const sanitizedAptBlocks: ApartmentBlockDef[] | undefined =
        canEdit && resolvedKind === 'apartment' && fAptBlocks.length > 0
          ? (fIsSingleBlock ? fAptBlocks.slice(0, 1) : fAptBlocks.slice(0, 30)).map((b, idx) => {
              const bx1 = Math.round(Number(b.minX) || 0);
              const bx2 = Math.round(Number(b.maxX) || 0);
              const by1 = Math.round(Number(b.minY) || 64);
              const by2 = Math.round(Number(b.maxY) || 64);
              const bz1 = Math.round(Number(b.minZ) || 0);
              const bz2 = Math.round(Number(b.maxZ) || 0);
              const cleanCode = fIsSingleBlock
                ? ''
                : (b.blockCode || String.fromCharCode(65 + (idx % 26)))
                    .trim()
                    .toUpperCase()
                    .replace(/[^A-Z0-9-]/g, '')
                    .slice(0, 12) || `B${idx + 1}`;
              return {
                id: (b.id || `blk_${idx + 1}`).slice(0, 48),
                blockCode: cleanCode,
                blockName: fIsSingleBlock ? undefined : b.blockName?.trim().slice(0, 60) || undefined,
                minX: Math.min(bx1, bx2),
                maxX: Math.max(bx1, bx2),
                minY: Math.min(by1, by2),
                maxY: Math.max(by1, by2),
                minZ: Math.min(bz1, bz2),
                maxZ: Math.max(bz1, bz2),
                floorCount: Math.max(0, Math.min(80, Math.floor(Number(b.floorCount) || 0))),
                ...(b.floor1StartY !== undefined && Number.isFinite(Number(b.floor1StartY))
                  ? { floor1StartY: Math.round(Number(b.floor1StartY)) }
                  : {}),
                gfMode: (['lobby', 'flat', 'commercial', 'parking', 'amenities'].includes(b.gfMode)
                  ? b.gfMode
                  : 'lobby') as GroundFloorMode,
                unitsPerFloor: Math.max(0, Math.min(50, Math.floor(Number(b.unitsPerFloor) || 0))),
                floorGapBlocks: Math.max(0, Math.min(30, Math.floor(Number(b.floorGapBlocks) || 0))),
                flatWidth: Math.max(1, Math.floor(Number(b.flatWidth) || 6)),
                flatLength: Math.max(1, Math.floor(Number(b.flatLength) || 6)),
                flatHeight: Math.max(1, Math.floor(Number(b.flatHeight) || 4)),
                ...(() => {
                  const fw = Math.max(1, Math.floor(Number(b.flatWidth) || 6));
                  const fl = Math.max(1, Math.floor(Number(b.flatLength) || 6));
                  const fh = Math.max(1, Math.floor(Number(b.flatHeight) || 4));
                  const vol = computeFlatVolumeBlocks(fw, fl, fh);
                  const pm: PriceCalcMode = b.priceMode === 'total' ? 'total' : 'per_block';
                  const hasPrice =
                    b.flatPricePerBlockIon !== undefined || b.flatTotalPriceIon !== undefined;
                  if (!hasPrice) return {};
                  const rp = resolveBidirectionalPrice({
                    mode: pm,
                    perBlock: b.flatPricePerBlockIon,
                    total: b.flatTotalPriceIon,
                    blockCount: vol,
                  });
                  return {
                    priceMode: pm,
                    flatPricePerBlockIon: rp.perBlock,
                    flatTotalPriceIon: rp.total,
                  };
                })(),
              };
            })
          : undefined;

      if (sanitizedAptBlocks && sanitizedAptBlocks.length > 0) {
        minX = Math.min(minX, ...sanitizedAptBlocks.map((b) => b.minX));
        maxX = Math.max(maxX, ...sanitizedAptBlocks.map((b) => b.maxX));
        minY = Math.min(minY, ...sanitizedAptBlocks.map((b) => b.minY));
        maxY = Math.max(maxY, ...sanitizedAptBlocks.map((b) => b.maxY));
        minZ = Math.min(minZ, ...sanitizedAptBlocks.map((b) => b.minZ));
        maxZ = Math.max(maxZ, ...sanitizedAptBlocks.map((b) => b.maxZ));
      }

      const autoPin = deriveBoxPinInfo(minX, maxX, minZ, maxZ);

      const cleanChainGroup = fChainGroup.trim().slice(0, 80) || undefined;
      const cleanMenuItems: StoreMenuItem[] = fMenuItems
        .filter((it) => it.name.trim())
        .slice(0, 80)
        .map((it) => ({
          id: (it.id || `mi_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`).slice(0, 48),
          name: it.name.trim().slice(0, 80),
          ...(it.description?.trim() ? { description: it.description.trim().slice(0, 180) } : {}),
          ...(it.category?.trim() ? { category: it.category.trim().slice(0, 40) } : {}),
          ...(it.subGroup?.trim() ? { subGroup: it.subGroup.trim().slice(0, 40) } : {}),
          ...(it.sizeOption?.trim() ? { sizeOption: it.sizeOption.trim().slice(0, 40) } : {}),
          ...(it.priceEmr !== undefined && Number.isFinite(it.priceEmr) ? { priceEmr: roundEmrPrice(it.priceEmr) } : {}),
          ...(it.priceIon !== undefined && Number.isFinite(it.priceIon) ? { priceIon: roundMenuIonPrice(it.priceIon) } : {}),
          ...(typeof it.priceLinked === 'boolean' ? { priceLinked: it.priceLinked } : {}),
          available: it.available !== false,
        }));
      const cleanManagers = Array.from(
        new Set(fManagerIds.map((m) => m.trim().toUpperCase()).filter(Boolean))
      ).slice(0, 30);

      const payload: Record<string, unknown> = {
        docId,
        kind: resolvedKind,
        name: fName.trim().slice(0, 120),
        areaCode:
          isLocationLocked && existing
            ? existing.areaCode
            : fAreaCode.trim().slice(0, 40) || undefined,
        districtName:
          isLocationLocked && existing
            ? existing.districtName
            : includeAddressFields
            ? fDistrictName.trim().slice(0, 80) || undefined
            : undefined,
        sectionName:
          isLocationLocked && existing
            ? existing.sectionName
            : includeAddressFields
            ? fSectionName.trim().slice(0, 80) || undefined
            : undefined,
        roadName:
          isLocationLocked && existing
            ? existing.roadName
            : includeAddressFields
            ? fRoadName.trim().slice(0, 100) || undefined
            : undefined,
        streetAddress:
          isLocationLocked && existing
            ? existing.streetAddress
            : includeAddressFields
            ? fStreetAddress.trim().slice(0, 140) || undefined
            : undefined,
        storeCategory: includeAddressFields ? fStoreCategory.trim().slice(0, 60) || undefined : undefined,
        chainGroup: cleanChainGroup,
        menuItems: cleanMenuItems,
        managerCitizenDocIds: cleanManagers,
        buildingOrComplex:
          isLocationLocked && existing
            ? existing.buildingOrComplex
            : includeAddressFields
            ? (fAptComplexName.trim() || fBuildingOrComplex.trim()).slice(0, 100) || undefined
            : fAptComplexName.trim().slice(0, 100) || undefined,
        floorOrUnit:
          isLocationLocked && existing
            ? existing.floorOrUnit
            : includeAddressFields
            ? fFloorOrUnit.trim().slice(0, 60) || undefined
            : undefined,
        pinCode: isLocationLocked && existing ? existing.pinCode || autoPin.primaryPin.slice(0, 24) : autoPin.primaryPin.slice(0, 24),
        merchantDocId: resolvedMerchantDocId,
        staffDocId: resolvedStaffDocId,
        branchCode: resolvedBranchCode,
        status:
          isPlotKind && resolvedClaimedFlag !== undefined
            ? resolvedClaimedFlag
              ? 'Claimed'
              : 'Unclaimed'
            : fStatus.trim().slice(0, 40) || undefined,
        ownerCitizenDocId: (linkedBizRec?.citizenDocId || resolvedOwnerCz)?.slice(0, 40) || undefined,
        claimPriceIon: canEdit ? priceVal : existing?.claimPriceIon,
        priceMode:
          canEdit && (priceVal !== undefined || pricePerBlockVal !== undefined)
            ? fPriceMode
            : existing?.priceMode,
        pricePerBlockIon: canEdit ? pricePerBlockVal : existing?.pricePerBlockIon,
        housingPrefix:
          canEdit && (isHousingOrSection || isPlotKind)
            ? fHousingPrefix.trim().toUpperCase().slice(0, 16) || undefined
            : existing?.housingPrefix,
        plotCode: canEdit && isPlotKind ? resolvedPlotCode : existing?.plotCode,
        isPrivateHouse: canEdit && isPlotKind ? fIsPrivateHouse : existing?.isPrivateHouse,
        isClaimed: canEdit && isPlotKind ? resolvedClaimedFlag : existing?.isClaimed,
        apartmentComplexName:
          canEdit && (isPlotKind || resolvedKind === 'apartment')
            ? fAptComplexName.trim().slice(0, 100) || undefined
            : existing?.apartmentComplexName,
        blockName:
          canEdit && (isPlotKind || (resolvedKind === 'apartment' && !fIsSingleBlock))
            ? fBlockName.trim().slice(0, 40) || undefined
            : existing?.blockName,
        floorCount: canEdit && hasAptBlockSpecs && parsedFloors !== undefined ? parsedFloors : existing?.floorCount,
        unitsPerFloor: canEdit && hasAptBlockSpecs && parsedUnits !== undefined ? parsedUnits : existing?.unitsPerFloor,
        floorGapBlocks: canEdit && hasAptBlockSpecs ? parsedGap : existing?.floorGapBlocks,
        flatWidth: canEdit && hasAptBlockSpecs && parsedFlatW !== undefined ? parsedFlatW : existing?.flatWidth,
        flatLength: canEdit && hasAptBlockSpecs && parsedFlatL !== undefined ? parsedFlatL : existing?.flatLength,
        flatHeight: canEdit && hasAptBlockSpecs && parsedFlatH !== undefined ? parsedFlatH : existing?.flatHeight,
        blockWidth: canEdit && hasAptBlockSpecs ? footprint.width : existing?.blockWidth,
        blockLength: canEdit && hasAptBlockSpecs ? footprint.length : existing?.blockLength,
        blockHeight: canEdit && hasAptBlockSpecs && calcBlockHeight !== undefined ? calcBlockHeight : existing?.blockHeight,
        floor1StartY: canEdit && hasAptBlockSpecs ? parsedFloor1StartY : existing?.floor1StartY,
        isSingleBlock: canEdit && resolvedKind === 'apartment' ? fIsSingleBlock : existing?.isSingleBlock,
        apartmentBlocks: sanitizedAptBlocks ?? existing?.apartmentBlocks,
        ownershipType: existing && !canEdit ? existing.ownershipType : resolvedOwnershipType,
        ownerBusinessDocId: existing && !canEdit ? existing.ownerBusinessDocId : linkedBizDocId,
        ownerBusinessName: existing && !canEdit ? existing.ownerBusinessName : linkedBizName,
        ownerGroupLabel: existing && !canEdit ? existing.ownerGroupLabel : linkedGroupLabel,
        minX,
        maxX,
        minY,
        maxY,
        minZ,
        maxZ,
        points: pts.length > 0 ? pts : undefined,
        notes: fNotes.trim().slice(0, 320) || undefined,
        approvedByMark: (
          existing?.approvedByMark ||
          operatorSession?.officialMark ||
          (activeCitizen ? `CZ:${activeCitizen.username}` : 'GOV-MAPPER')
        ).slice(0, 80),
      };

      if (!existing) {
        payload.madeByMark = (
          operatorSession?.officialMark ||
          (activeCitizen ? `CZ:${activeCitizen.username}` : 'GOV-MAPPER')
        ).slice(0, 80);
      }

      await upsertDoc('mapFeatures', recId, payload, !existing);
      if (selected?.source === 'feature' && selected.item.id === recId) {
        setSelected({
          source: 'feature',
          item: { ...(existing || ({} as MapFeature)), ...payload, id: recId } as MapFeature,
        });
      }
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

  const cursorPinInfo = cursorWorld
    ? coordsToPinCode(cursorWorld.x, cursorWorld.z)
    : coordsToPinCode(centerWorld.x, centerWorld.z);

  const previewPolyPts = useMemo(
    () => parsePointsText3D(fPointsText, Number(drawToolY) || 65),
    [fPointsText, drawToolY]
  );

  return (
    <div
      className={
        isFullView
          ? 'fixed inset-0 z-50 bg-slate-950 flex flex-col'
          : 'space-y-4'
      }
    >
      {/* Top Toolbar (Normal Studio View) */}
      {!isFullView && (
        <div className="bg-white border border-slate-200 rounded-xl p-3 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {!embedded && (
                <div className="flex items-center gap-2 mr-2">
                  <MapIcon className="w-5 h-5 text-blue-700" />
                  <h2 className="text-base font-bold text-slate-900">World Map &amp; Plots</h2>
                </div>
              )}

              {/* Studio vs Map-Only Mode */}
              <div className="inline-flex bg-slate-100 border border-slate-200 rounded-lg p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setViewMode('studio')}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    viewMode === 'studio'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Studio
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('map')}
                  className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                    viewMode === 'map'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Map Only
                </button>
              </div>

              <button
                type="button"
                onClick={() => setIsFullView(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Full View</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowTerrainUploader((v) => !v)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer ${
                      showTerrainUploader
                        ? 'bg-emerald-700 text-white border-emerald-800'
                        : 'bg-emerald-50 text-emerald-900 border-emerald-300 hover:bg-emerald-100'
                    }`}
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    <span>Upload Map Terrain ({galleryTerrain.length})</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      showEditor ? setShowEditor(false) : openNewFeatureForm('ready_to_claim_plot')
                    }
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                      showEditor
                        ? 'bg-slate-900 text-white'
                        : 'bg-blue-700 text-white hover:bg-blue-800'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Place / Road / Plot</span>
                  </button>
                </>
              )}

              {!canEdit && ownedMerchants.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const mr = ownedMerchants[0];
                    openNewFeatureForm('store', {
                      name: mr.businessName || mr.docId,
                      areaCode: mr.areaCode || 'MC-01',
                      storeCategory: mr.businessCategory || 'Retail Store',
                      merchantDocId: mr.docId,
                      ownerCz: mr.citizenDocId,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-lg cursor-pointer"
                >
                  <Store className="w-3.5 h-3.5" />
                  <span>Pin My Shop</span>
                </button>
              )}

              {galleryTerrain.length > 0 && (
                <button
                  type="button"
                  disabled={downloadingOffline}
                  onClick={() => void handleDownloadMapAction('once')}
                  title="Download & save synced map terrain offline"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-blue-700" />
                  <span>Save Map Offline</span>
                </button>
              )}
            </div>
          </div>

          {/* Search, Area & Category Filter Bar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-0 sm:min-w-52">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const pin = parseChunkPinCode(searchQuery);
                    if (pin) {
                      focusBox(pin.minX, pin.maxX, pin.minZ, pin.maxZ);
                      notify(`Jumped to Chunk PIN ${pin.formattedPin} (X ${pin.minX}..${pin.maxX}, Z ${pin.minZ}..${pin.maxZ})`, 'info');
                    }
                  }
                }}
                placeholder="Search place, bank, shop, street, plot, or PIN (e.g. 500500)..."
                className="w-full pl-8 pr-8 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Cities ({areaOptions.length})</option>
              {areaOptions.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>

            {chainGroupStats.length > 0 && (
              <select
                value={chainFilter}
                onChange={(e) => setChainFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              >
                <option value="ALL">All Chains ({chainGroupStats.length})</option>
                {chainGroupStats.map((cg) => (
                  <option key={cg.name} value={cg.name}>
                    {cg.name} ({cg.count})
                  </option>
                ))}
              </select>
            )}

            <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-0.5 rounded-lg text-[11px]">
              {(
                [
                  { id: 'ALL', label: 'All' },
                  { id: 'GROUP_STORES', label: 'Stores & Banks' },
                  { id: 'GROUP_DISTRICTS', label: 'Districts' },
                  { id: 'GROUP_ROADS', label: 'Roads' },
                  { id: 'GROUP_HOUSING', label: 'Housing' },
                  { id: 'GROUP_PLOTS', label: 'Plots' },
                ] as { id: KindFilterOption; label: string }[]
              ).map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setKindFilter(chip.id)}
                  className={`px-2 py-1 rounded-md font-medium cursor-pointer ${
                    kindFilter === chip.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Simple Cloud Terrain Upload Studio (Cloudinary + Firestore Sync) */}
      {!isFullView && canEdit && showTerrainUploader && (
        <div className="bg-white border border-emerald-300 rounded-xl p-4 sm:p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Cloud className="w-4 h-4 text-emerald-700" />
              <span>Map Terrain Uploader &amp; Cloud Sync</span>
            </h3>
            <button
              type="button"
              onClick={() => setShowTerrainUploader(false)}
              className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <TerrainUploadStudio
            compact
            defaultCenterX={centerWorld.x}
            defaultCenterZ={centerWorld.z}
            onFocusBounds={(minX, maxX, minZ, maxZ) => focusBox(minX, maxX, minZ, maxZ)}
          />
        </div>
      )}

      {/* Per-Type Feature Creator / Editor */}
      {!isFullView && showEditor && (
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
                        ? 'Store / Bank / Office'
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
                        ? 'Store / Bank / Office'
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

          {canEdit && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 bg-slate-100 p-1 rounded-lg border border-slate-200">
              {(
                [
                  { group: 'road', label: 'Roads / Highway', defaultKind: 'highway', icon: Route },
                  { group: 'plot', label: 'Plots / Land', defaultKind: 'ready_to_claim_plot', icon: Layers },
                  { group: 'store', label: 'Shops & Banks', defaultKind: 'store', icon: Store },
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
                        Draw or paste ONE edge (`X,Y,Z; X,Y,Z...`), enter width like <code className="font-mono font-bold">-3</code> (left) or <code className="font-mono font-bold">+3</code> (right), and click Build Other Side.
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
                        (nextKind.startsWith('ready_') || nextKind === 'claimable_port') &&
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

              {/* Bidirectional Plot Pricing Calculator (Price per Block <-> Total Price) */}
              {(() => {
                const liveBlockCount = computeBoxBlockCount(
                  Number(fMinX) || 0,
                  Number(fMaxX) || 0,
                  Number(fMinY) || 0,
                  Number(fMaxY) || 0,
                  Number(fMinZ) || 0,
                  Number(fMaxZ) || 0
                );
                const livePerBlock =
                  fPricePerBlockIon.trim() !== '' ? Number(fPricePerBlockIon) : undefined;
                const liveTotal = fPriceIon.trim() !== '' ? Number(fPriceIon) : undefined;
                const displayPair = resolveBidirectionalPrice({
                  mode: fPriceMode,
                  perBlock: livePerBlock,
                  total: liveTotal,
                  blockCount: liveBlockCount,
                });
                const perBlockInputVal =
                  fPriceMode === 'per_block'
                    ? fPricePerBlockIon
                    : displayPair.perBlock !== undefined
                    ? String(displayPair.perBlock)
                    : '';
                const totalInputVal =
                  fPriceMode === 'total'
                    ? fPriceIon
                    : displayPair.total !== undefined
                    ? String(displayPair.total)
                    : '';
                const dx = Math.abs(Math.round(Number(fMaxX) || 0) - Math.round(Number(fMinX) || 0)) + 1;
                const dy = Math.abs(Math.round(Number(fMaxY) || 0) - Math.round(Number(fMinY) || 0)) + 1;
                const dz = Math.abs(Math.round(Number(fMaxZ) || 0) - Math.round(Number(fMinZ) || 0)) + 1;
                return (
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900">Plot Pricing (ION)</span>
                        <span className="text-[10px] font-mono text-slate-500">
                          {dx}×{dy}×{dz} = {liveBlockCount.toLocaleString()} blocks
                        </span>
                      </div>
                      <div className="inline-flex rounded-md border border-slate-300 bg-white p-0.5 text-[10px] font-semibold">
                        <button
                          type="button"
                          onClick={() => {
                            setFPriceMode('per_block');
                            if (displayPair.perBlock !== undefined) {
                              setFPricePerBlockIon(String(displayPair.perBlock));
                              setFPriceIon(String(displayPair.total ?? ''));
                            }
                          }}
                          className={`px-2 py-0.5 rounded cursor-pointer ${
                            fPriceMode === 'per_block'
                              ? 'bg-emerald-700 text-white'
                              : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          Per Block
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setFPriceMode('total');
                            if (displayPair.total !== undefined) {
                              setFPriceIon(String(displayPair.total));
                              setFPricePerBlockIon(String(displayPair.perBlock ?? ''));
                            }
                          }}
                          className={`px-2 py-0.5 rounded cursor-pointer ${
                            fPriceMode === 'total'
                              ? 'bg-emerald-700 text-white'
                              : 'text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          Total Price
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Price / Block (ION){' '}
                          <span className="text-[10px] text-slate-400">
                            {fPriceMode === 'per_block' ? '(editing)' : '(auto)'}
                          </span>
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={perBlockInputVal}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setFPriceMode('per_block');
                            setFPricePerBlockIon(raw);
                            if (raw.trim() === '') {
                              setFPriceIon('');
                            } else {
                              const rate = Math.max(0, Number(raw) || 0);
                              setFPriceIon(String(roundIonPrice(rate * liveBlockCount)));
                            }
                          }}
                          placeholder="e.g. 25"
                          className={`w-full px-2.5 py-1.5 text-xs font-mono border rounded-md tabular-nums ${
                            fPriceMode === 'per_block'
                              ? 'bg-white border-emerald-500 ring-1 ring-emerald-500/20'
                              : 'bg-slate-100 border-slate-300 text-slate-700'
                          }`}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          Total Claim Price (ION){' '}
                          <span className="text-[10px] text-slate-400">
                            {fPriceMode === 'total' ? '(editing)' : '(auto)'}
                          </span>
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={totalInputVal}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setFPriceMode('total');
                            setFPriceIon(raw);
                            if (raw.trim() === '') {
                              setFPricePerBlockIon('');
                            } else {
                              const tot = Math.max(0, Number(raw) || 0);
                              setFPricePerBlockIon(String(roundIonPrice(tot / liveBlockCount)));
                            }
                          }}
                          placeholder="e.g. 5000"
                          className={`w-full px-2.5 py-1.5 text-xs font-mono border rounded-md tabular-nums ${
                            fPriceMode === 'total'
                              ? 'bg-white border-emerald-500 ring-1 ring-emerald-500/20'
                              : 'bg-slate-100 border-slate-300 text-slate-700'
                          }`}
                        />
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Housing Pre-Cut Plot & Apartment Complex / Block Assignment */}
              {(() => {
                const plotFP = computePlotFootprint(
                  Number(fMinX) || 0,
                  Number(fMaxX) || 0,
                  Number(fMinZ) || 0,
                  Number(fMaxZ) || 0
                );
                const previewCode = fPlotCode.trim()
                  ? formatHousingPlotCode(fHousingPrefix || 'P', fPlotCode)
                  : '';
                const previewFloors = Math.max(0, Math.floor(Number(fFloorCount) || 0));
                const previewFlatH = Math.max(1, Math.floor(Number(fFlatHeight) || 4));
                const previewGap = fFloorGapBlocks.trim() !== '' ? Math.max(0, Math.floor(Number(fFloorGapBlocks) || 0)) : 0;
                const previewHeight = previewFloors > 0 ? computeApartmentBlockHeight(previewFloors, previewFlatH, previewGap) : 0;
                return (
                  <div className="bg-emerald-50/60 border border-emerald-200 rounded-lg p-3 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-bold text-emerald-950">
                        Housing Pre-Cut Plot &amp; Apartment Block Assignment
                      </p>
                      {previewCode && (
                        <span className="px-2 py-0.5 text-[11px] font-mono font-bold rounded bg-white border border-emerald-300 text-emerald-900">
                          Plot Code: {previewCode}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Section Prefix (e.g. P)
                        </label>
                        <input
                          type="text"
                          value={fHousingPrefix}
                          maxLength={12}
                          onChange={(e) => setFHousingPrefix(e.target.value.toUpperCase())}
                          placeholder="P (Plierno)"
                          className="w-full px-2.5 py-1.5 text-xs font-mono uppercase bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Plot # / Code (e.g. 01 → P01)
                        </label>
                        <input
                          type="text"
                          value={fPlotCode}
                          onChange={(e) => setFPlotCode(e.target.value)}
                          placeholder="01 or P06"
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Claim Status
                        </label>
                        <select
                          value={fIsClaimed}
                          onChange={(e) => setFIsClaimed(e.target.value as 'auto' | 'claimed' | 'unclaimed')}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                        >
                          <option value="auto">Auto (from Owner / Deed)</option>
                          <option value="unclaimed">Unclaimed (Available)</option>
                          <option value="claimed">Claimed</option>
                        </select>
                      </div>
                      <label className="flex items-center gap-2 pt-5 font-semibold text-slate-800 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={fIsPrivateHouse}
                          onChange={(e) => setFIsPrivateHouse(e.target.checked)}
                          className="rounded border-slate-300 text-emerald-700"
                        />
                        <span>Private House Plot</span>
                      </label>
                    </div>

                    {/* Optional Apartment Complex & Block assignment (links plots 6, 7, 10, 11 -> Colo Apartments) */}
                    <div className="pt-2 border-t border-emerald-200/80 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-orange-950">
                          Apartment Complex / Block (Optional — link multiple pre-cut plots e.g. P06, P07, P10, P11)
                        </span>
                        <span className="text-[10px] font-mono text-slate-600">
                          Public land shows Complex &amp; Block only (no flat #)
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-[11px] font-medium text-slate-700">Apartment Name</label>
                            <button
                              type="button"
                              onClick={() => setFCustomComplexInput((v) => !v)}
                              className="text-[10px] font-semibold text-blue-700 hover:underline cursor-pointer"
                            >
                              {fCustomComplexInput ? 'List' : '+ New'}
                            </button>
                          </div>
                          {fCustomComplexInput || apartmentComplexList.length === 0 ? (
                            <input
                              type="text"
                              value={fAptComplexName}
                              onChange={(e) => setFAptComplexName(e.target.value)}
                              placeholder="e.g. Colo Apartments"
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                            />
                          ) : (
                            <select
                              value={apartmentComplexList.includes(fAptComplexName) ? fAptComplexName : fAptComplexName ? '__cur__' : ''}
                              onChange={(e) => {
                                const v = e.target.value;
                                if (v === '__new__') {
                                  setFCustomComplexInput(true);
                                  return;
                                }
                                if (v !== '__cur__') setFAptComplexName(v);
                              }}
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                            >
                              <option value="">— Not part of an apartment complex —</option>
                              {fAptComplexName && !apartmentComplexList.includes(fAptComplexName) && (
                                <option value="__cur__">{fAptComplexName}</option>
                              )}
                              {apartmentComplexList.map((name) => (
                                <option key={name} value={name}>
                                  {name}
                                </option>
                              ))}
                              <option value="__new__">+ Create New Complex...</option>
                            </select>
                          )}
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">Block Name / Code</label>
                          <input
                            type="text"
                            value={fBlockName}
                            onChange={(e) => setFBlockName(e.target.value)}
                            placeholder="e.g. Block A"
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                          />
                        </div>
                        <div className="flex items-end">
                          <div className="w-full px-2.5 py-1.5 text-[11px] font-mono bg-white border border-slate-200 rounded-md text-slate-700">
                            Auto Block: <strong>{plotFP.width}×{plotFP.length}</strong>
                            {previewHeight > 0 ? ` × ${previewHeight}H` : ' blk'}
                          </div>
                        </div>
                      </div>
                      {fAptComplexName.trim() && (
                        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                          <div>
                            <label className="block text-[10px] text-slate-600 mb-0.5">Floors</label>
                            <input
                              type="number"
                              min={0}
                              value={fFloorCount}
                              onChange={(e) => setFFloorCount(e.target.value)}
                              placeholder="4"
                              className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-600 mb-0.5">Flats / Floor</label>
                            <input
                              type="number"
                              min={0}
                              value={fUnitsPerFloor}
                              onChange={(e) => setFUnitsPerFloor(e.target.value)}
                              placeholder="4"
                              className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-600 mb-0.5">Gap (blk)</label>
                            <input
                              type="number"
                              min={0}
                              value={fFloorGapBlocks}
                              onChange={(e) => setFFloorGapBlocks(e.target.value)}
                              placeholder="0"
                              className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-600 mb-0.5">Flat W</label>
                            <input
                              type="number"
                              min={1}
                              value={fFlatWidth}
                              onChange={(e) => setFFlatWidth(e.target.value)}
                              placeholder="6"
                              className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-600 mb-0.5">Flat L</label>
                            <input
                              type="number"
                              min={1}
                              value={fFlatLength}
                              onChange={(e) => setFFlatLength(e.target.value)}
                              placeholder="6"
                              className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-slate-600 mb-0.5">Flat H</label>
                            <input
                              type="number"
                              min={1}
                              value={fFlatHeight}
                              onChange={(e) => setFFlatHeight(e.target.value)}
                              placeholder="4"
                              className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded-md"
                            />
                          </div>
                          <div className="col-span-2 sm:col-span-2">
                            <label className="block text-[10px] text-orange-800 font-semibold mb-0.5">
                              F1 Start Y (Calibrate)
                            </label>
                            <input
                              type="number"
                              value={fFloor1StartY}
                              onChange={(e) => setFFloor1StartY(e.target.value)}
                              placeholder={`Auto (${Math.round(Math.min(Number(fMinY) || 64, Number(fMaxY) || 64))})`}
                              className="w-full px-2 py-1 text-xs font-mono bg-white border border-orange-300 rounded-md"
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Ownership Classification (Private Person / Private Business / Government / People of the Apartment) */}
                    <div className="pt-2 border-t border-emerald-200/80 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">Ownership Type</label>
                        <select
                          value={fOwnershipType}
                          onChange={(e) => setFOwnershipType(e.target.value as OwnershipKind)}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                        >
                          <option value="private_person">Private (Person)</option>
                          <option value="private_business">Private (Business Asset)</option>
                          <option value="government">Government</option>
                          <option value="apartment_residents">People of the Apartment</option>
                        </select>
                      </div>
                      {fOwnershipType === 'private_business' && (
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            Linked Business (Ownership stays under Business Name &amp; transfers with it)
                          </label>
                          <select
                            value={fOwnerBusinessDocId}
                            onChange={(e) => setFOwnerBusinessDocId(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                          >
                            <option value="">— Select Registered Business —</option>
                            {merchants.map((mr) => (
                              <option key={mr.id} value={mr.docId}>
                                {mr.businessName || mr.docId} ({mr.docId})
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                      {(fOwnershipType === 'government' || fOwnershipType === 'apartment_residents') && (
                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-medium text-slate-700 mb-1">
                            {fOwnershipType === 'government' ? 'Government Body / Label' : 'Residents Group Label'}
                          </label>
                          <input
                            type="text"
                            value={fOwnerGroupLabel}
                            onChange={(e) => setFOwnerGroupLabel(e.target.value)}
                            placeholder={
                              fOwnershipType === 'government'
                                ? 'e.g. Federal Government'
                                : fAptComplexName
                                ? `People of ${fAptComplexName}`
                                : 'People of the Apartment'
                            }
                            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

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
                      const c = worldToChunk(centerWorld.x, centerWorld.z);
                      const b = chunkBounds(c.chunkX, c.chunkZ);
                      setFMinX(String(b.minX));
                      setFMaxX(String(b.maxX));
                      setFMinZ(String(b.minZ));
                      setFMaxZ(String(b.maxZ));
                      notify(`Snapped plot to Chunk (${c.chunkX}, ${c.chunkZ})`, 'success');
                    }}
                    className="px-2.5 py-1.5 text-xs font-semibold text-amber-950 bg-white border border-amber-300 hover:bg-amber-100 rounded-md cursor-pointer"
                  >
                    Snap to Center Chunk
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
                </div>
              </div>
            </div>
          )}

          {/* 3. STORES, BANKS, AGENT SHOPS & GOV OFFICES MENU */}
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
                    placeholder="Enter name..."
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Category / Service</label>
                  <input
                    type="text"
                    value={fStoreCategory}
                    onChange={(e) => setFStoreCategory(e.target.value)}
                    placeholder="e.g. Food, Vault, Docs"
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
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Chain / Store Group (optional)
                  </label>
                  <input
                    type="text"
                    list="map-chain-group-options"
                    value={fChainGroup}
                    onChange={(e) => setFChainGroup(e.target.value)}
                    placeholder="e.g. Starbara, Civic Bank"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                  <datalist id="map-chain-group-options">
                    {chainGroupStats.map((cg) => (
                      <option key={cg.name} value={cg.name} />
                    ))}
                  </datalist>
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

              {!canEdit && editingFeatureId ? (
                <div className="bg-slate-100 border border-slate-200 rounded-lg px-3 py-2 text-xs text-slate-600">
                  <span className="font-semibold text-slate-700">Locked Location: </span>
                  {[
                    fStreetAddress,
                    fFloorOrUnit,
                    fBuildingOrComplex,
                    fRoadName,
                    fSectionName,
                    fDistrictName,
                    fAreaCode,
                  ]
                    .filter(Boolean)
                    .join(' · ') || `${fAreaCode} (${fMinX}, ${fMinZ})`}
                </div>
              ) : (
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
              )}

              {(canEdit || !editingFeatureId) && (
                <div className="bg-rose-50/70 border border-rose-200 rounded-lg p-3 flex flex-wrap items-end justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleStartMapTool('pick_pin')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-md cursor-pointer"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      <span>{canEdit ? 'Click Place Location on Map' : 'Click Store Location on Map'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleStartMapTool('pick_box')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-rose-900 bg-white border border-rose-300 hover:bg-rose-100 rounded-md cursor-pointer"
                    >
                      <Crosshair className="w-3.5 h-3.5" />
                      <span>Draw 2 Corners</span>
                    </button>
                  </div>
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
                </div>
              )}
            </div>
          )}

          {/* 4. HOUSING, OFFICE BUILDINGS & ADDRESSES MENU */}
          {canEdit && editorMenuGroup === 'housing' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Building / Housing Type</label>
                  <select
                    value={fKind}
                    onChange={(e) => setFKind(e.target.value as MapFeatureKind)}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  >
                    <option value="housing_area">Housing Area / Residence Section</option>
                    <option value="apartment">Apartment Complex</option>
                    <option value="office_building">Office Building / Commercial Complex</option>
                    <option value="address">Street Address Pin</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Place / Complex Name *</label>
                  <input
                    type="text"
                    required
                    value={fName}
                    onChange={(e) => {
                      setFName(e.target.value);
                      if (fKind === 'apartment' || fKind === 'office_building') {
                        setFBuildingOrComplex(e.target.value);
                      }
                      if (fKind === 'apartment') {
                        setFAptComplexName(e.target.value);
                      }
                    }}
                    placeholder={
                      fKind === 'housing_area'
                        ? 'e.g. MC103 (Plierno Housing Area)'
                        : fKind === 'apartment'
                        ? 'e.g. Colo Apartments'
                        : 'e.g. Emerald Heights Apts'
                    }
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
                {fKind === 'housing_area' ? (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Plot Code Prefix (e.g. P → P01)
                    </label>
                    <input
                      type="text"
                      maxLength={12}
                      value={fHousingPrefix}
                      onChange={(e) => setFHousingPrefix(e.target.value.toUpperCase())}
                      placeholder="P"
                      className="w-full px-2.5 py-1.5 text-xs font-mono uppercase bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                ) : fKind === 'apartment' ? (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Default Floor Gap (0 allowed)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={fFloorGapBlocks}
                      onChange={(e) => setFFloorGapBlocks(e.target.value)}
                      placeholder="0"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                ) : (
                  <div className="flex items-end">
                    <p className="text-[11px] text-slate-500 pb-1.5">
                      Link Section/City below to group plots.
                    </p>
                  </div>
                )}
              </div>
              {fKind === 'apartment' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs bg-orange-50/70 border border-orange-200 rounded-lg p-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">Complex Ownership Type</label>
                    <select
                      value={fOwnershipType}
                      onChange={(e) => setFOwnershipType(e.target.value as OwnershipKind)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                    >
                      <option value="apartment_residents">People of the Apartment</option>
                      <option value="private_person">Private (Person)</option>
                      <option value="private_business">Private (Business Asset)</option>
                      <option value="government">Government</option>
                    </select>
                  </div>
                  {fOwnershipType === 'private_business' ? (
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">Owning Business</label>
                      <select
                        value={fOwnerBusinessDocId}
                        onChange={(e) => setFOwnerBusinessDocId(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      >
                        <option value="">— Select Business —</option>
                        {merchants.map((mr) => (
                          <option key={mr.id} value={mr.docId}>
                            {mr.businessName || mr.docId} ({mr.docId})
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : fOwnershipType === 'government' || fOwnershipType === 'apartment_residents' ? (
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">Owner Group Label</label>
                      <input
                        type="text"
                        value={fOwnerGroupLabel}
                        onChange={(e) => setFOwnerGroupLabel(e.target.value)}
                        placeholder={fOwnershipType === 'government' ? 'Federal Government' : `People of ${fName || 'Apartment'}`}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      />
                    </div>
                  ) : null}
                </div>
              )}
              {fKind === 'apartment' && (
                <div className="bg-orange-50/40 border border-orange-200 rounded-lg p-3 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-orange-950">
                        {fIsSingleBlock
                          ? 'Single-Block Apartment Info'
                          : `Apartment Blocks (${fAptBlocks.length}/30)`}
                      </p>
                      <p className="text-[11px] text-orange-900/80">
                        {fIsSingleBlock
                          ? 'Goes directly to block info linked to this apartment. Flat numbers have no block prefix (e.g. 01, 02 or 101, 102).'
                          : 'Only the apartment complex appears on the map. Blocks and auto-numbered flats appear inside Info.'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="inline-flex rounded-md border border-orange-300 bg-white p-0.5 text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => switchApartmentBlockMode(true)}
                          className={`px-2 py-1 rounded cursor-pointer ${
                            fIsSingleBlock
                              ? 'bg-orange-600 text-white'
                              : 'text-orange-900 hover:bg-orange-50'
                          }`}
                        >
                          Single Block
                        </button>
                        <button
                          type="button"
                          onClick={() => switchApartmentBlockMode(false)}
                          className={`px-2 py-1 rounded cursor-pointer ${
                            !fIsSingleBlock
                              ? 'bg-orange-600 text-white'
                              : 'text-orange-900 hover:bg-orange-50'
                          }`}
                        >
                          Multi-Block
                        </button>
                      </div>
                      {!fIsSingleBlock && (
                        <button
                          type="button"
                          onClick={addApartmentBlock}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-orange-600 text-white rounded-md hover:bg-orange-700 cursor-pointer shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Block
                        </button>
                      )}
                    </div>
                  </div>

                  {fAptBlocks.length === 0 ? (
                    <p className="text-[11px] text-slate-600 bg-white border border-dashed border-orange-200 rounded-md px-3 py-2">
                      No blocks added yet. Click <strong>+ Add Block</strong> to define each block&apos;s unique area (X×Y×Z), gap, Ground Floor mode, rooms per floor, and unique flat size — or switch to <strong>Single Block</strong>.
                    </p>
                  ) : (
                    <div className="space-y-2.5 max-h-96 overflow-y-auto pr-0.5">
                      {(fIsSingleBlock ? fAptBlocks.slice(0, 1) : fAptBlocks).map((blk) => {
                        const w = Math.max(1, Math.abs(Math.round(blk.maxX) - Math.round(blk.minX)) + 1);
                        const h = Math.max(1, Math.abs(Math.round(blk.maxY) - Math.round(blk.minY)) + 1);
                        const l = Math.max(1, Math.abs(Math.round(blk.maxZ) - Math.round(blk.minZ)) + 1);
                        const autoH = computeBlockDefHeight(blk);
                        const upperFl = Math.max(0, Math.floor(Number(blk.floorCount) || 0));
                        const upf = Math.max(0, Math.floor(Number(blk.unitsPerFloor) || 0));
                        const totalFlatsInBlk = (blk.gfMode === 'flat' ? 1 : 0) * upf + upperFl * upf;
                        const sampleNums: string[] = [];
                        if (upf > 0) {
                          if (blk.gfMode === 'flat') {
                            sampleNums.push(formatAutoFlatNumber(blk.blockCode, 0, 1, upf, fIsSingleBlock));
                            if (upf > 1) sampleNums.push(formatAutoFlatNumber(blk.blockCode, 0, upf, upf, fIsSingleBlock));
                          }
                          if (upperFl >= 1) {
                            sampleNums.push(formatAutoFlatNumber(blk.blockCode, 1, 1, upf, fIsSingleBlock));
                            if (upf > 1) sampleNums.push(formatAutoFlatNumber(blk.blockCode, 1, 2, upf, fIsSingleBlock));
                          }
                          if (upperFl >= 2) {
                            sampleNums.push(formatAutoFlatNumber(blk.blockCode, 2, 1, upf, fIsSingleBlock));
                            if (upf > 1) sampleNums.push(formatAutoFlatNumber(blk.blockCode, 2, 2, upf, fIsSingleBlock));
                          }
                        }
                        return (
                          <div
                            key={blk.id}
                            className="bg-white border border-orange-200 rounded-lg p-2.5 space-y-2"
                          >
                            {!fIsSingleBlock && (
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 flex-1 min-w-0 sm:min-w-[200px]">
                                  <div className="w-20">
                                    <label className="block text-[10px] font-medium text-slate-500">Code</label>
                                    <input
                                      type="text"
                                      maxLength={12}
                                      value={blk.blockCode}
                                      onChange={(e) =>
                                        updateApartmentBlock(blk.id, { blockCode: e.target.value.toUpperCase() })
                                      }
                                      placeholder="A"
                                      className="w-full px-2 py-1 text-xs font-mono uppercase bg-slate-50 border border-slate-300 rounded"
                                    />
                                  </div>
                                  <div className="flex-1">
                                    <label className="block text-[10px] font-medium text-slate-500">Block Name</label>
                                    <input
                                      type="text"
                                      maxLength={60}
                                      value={blk.blockName || ''}
                                      onChange={(e) => updateApartmentBlock(blk.id, { blockName: e.target.value })}
                                      placeholder={`Tower ${blk.blockCode || 'A'}`}
                                      className="w-full px-2 py-1 text-xs bg-slate-50 border border-slate-300 rounded"
                                    />
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => removeApartmentBlock(blk.id)}
                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded hover:bg-rose-100 cursor-pointer"
                                  title="Remove Block"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Remove
                                </button>
                              </div>
                            )}

                            <div className="bg-slate-50 border border-slate-200 rounded p-2 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[10px] font-semibold text-slate-700">
                                  Block Area X×Y×Z (Size: {w}W × {h}H × {l}L blk)
                                </span>
                                <button
                                  type="button"
                                  onClick={() => syncApartmentBlockMaxY(blk.id)}
                                  className="px-1.5 py-0.5 text-[10px] font-semibold bg-white border border-orange-300 text-orange-800 rounded hover:bg-orange-50 cursor-pointer"
                                >
                                  Sync Max Y ({autoH}H)
                                </button>
                              </div>
                              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                                {(
                                  [
                                    ['minX', 'Min X'],
                                    ['maxX', 'Max X'],
                                    ['minY', 'Min Y'],
                                    ['maxY', 'Max Y'],
                                    ['minZ', 'Min Z'],
                                    ['maxZ', 'Max Z'],
                                  ] as const
                                ).map(([field, label]) => (
                                  <div key={field}>
                                    <label className="block text-[9px] font-medium text-slate-500">{label}</label>
                                    <input
                                      type="number"
                                      value={blk[field]}
                                      onChange={(e) =>
                                        updateApartmentBlock(blk.id, { [field]: Number(e.target.value) })
                                      }
                                      className="w-full px-1.5 py-1 text-[11px] font-mono bg-white border border-slate-300 rounded"
                                    />
                                  </div>
                                ))}
                              </div>
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                              <div>
                                <label className="block text-[10px] font-medium text-slate-600">Upper Floors</label>
                                <input
                                  type="number"
                                  min={0}
                                  max={80}
                                  value={blk.floorCount}
                                  onChange={(e) =>
                                    updateApartmentBlock(blk.id, { floorCount: Math.max(0, Number(e.target.value) || 0) })
                                  }
                                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-medium text-slate-600">Ground Floor (GF)</label>
                                <select
                                  value={blk.gfMode}
                                  onChange={(e) =>
                                    updateApartmentBlock(blk.id, { gfMode: e.target.value as GroundFloorMode })
                                  }
                                  className="w-full px-1.5 py-1 text-[11px] bg-white border border-slate-300 rounded"
                                >
                                  {(Object.keys(GROUND_FLOOR_MODE_LABELS) as GroundFloorMode[]).map((mode) => (
                                    <option key={mode} value={mode}>
                                      {GROUND_FLOOR_MODE_LABELS[mode]}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="block text-[10px] font-medium text-slate-600">Rooms / Floor</label>
                                <input
                                  type="number"
                                  min={0}
                                  max={50}
                                  value={blk.unitsPerFloor}
                                  onChange={(e) =>
                                    updateApartmentBlock(blk.id, {
                                      unitsPerFloor: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-medium text-slate-600">Line Gap (0 ok)</label>
                                <input
                                  type="number"
                                  min={0}
                                  max={30}
                                  value={blk.floorGapBlocks}
                                  onChange={(e) =>
                                    updateApartmentBlock(blk.id, {
                                      floorGapBlocks: Math.max(0, Number(e.target.value) || 0),
                                    })
                                  }
                                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                                />
                              </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2">
                              <div>
                                <label className="block text-[10px] font-medium text-slate-600">Flat Width (X)</label>
                                <input
                                  type="number"
                                  min={1}
                                  value={blk.flatWidth}
                                  onChange={(e) =>
                                    updateApartmentBlock(blk.id, { flatWidth: Math.max(1, Number(e.target.value) || 1) })
                                  }
                                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-medium text-slate-600">Flat Length (Z)</label>
                                <input
                                  type="number"
                                  min={1}
                                  value={blk.flatLength}
                                  onChange={(e) =>
                                    updateApartmentBlock(blk.id, { flatLength: Math.max(1, Number(e.target.value) || 1) })
                                  }
                                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                                />
                              </div>
                              <div>
                                <label className="block text-[10px] font-medium text-slate-600">Flat Height (Y)</label>
                                <input
                                  type="number"
                                  min={1}
                                  value={blk.flatHeight}
                                  onChange={(e) =>
                                    updateApartmentBlock(blk.id, { flatHeight: Math.max(1, Number(e.target.value) || 1) })
                                  }
                                  className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                                />
                              </div>
                            </div>

                            {(() => {
                              const autoF1Y =
                                Math.round(Math.min(blk.minY, blk.maxY) || 64) +
                                Math.max(1, Math.floor(Number(blk.flatHeight) || 4)) +
                                Math.max(0, Math.floor(Number(blk.floorGapBlocks) || 0));
                              const previewBands = computeApartmentFloorBands(
                                Math.round(Math.min(blk.minY, blk.maxY) || 64),
                                Math.min(3, blk.floorCount),
                                blk.unitsPerFloor,
                                blk.flatHeight,
                                blk.floorGapBlocks,
                                blk.floor1StartY !== undefined ? blk.floor1StartY : autoF1Y
                              );
                              return (
                                <div className="bg-orange-50/70 border border-orange-200 rounded-md px-2 py-1.5 flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2">
                                    <label className="text-[10px] font-semibold text-orange-950">
                                      F1 Start Y (Calibrate)
                                    </label>
                                    <input
                                      type="number"
                                      value={blk.floor1StartY ?? ''}
                                      onChange={(e) => {
                                        const raw = e.target.value;
                                        updateApartmentBlock(blk.id, {
                                          floor1StartY:
                                            raw.trim() === '' || !Number.isFinite(Number(raw))
                                              ? undefined
                                              : Math.round(Number(raw)),
                                        });
                                      }}
                                      placeholder={`Auto (${autoF1Y})`}
                                      className="w-24 px-2 py-0.5 text-[11px] font-mono bg-white border border-orange-300 rounded"
                                    />
                                    {blk.floor1StartY !== undefined && (
                                      <button
                                        type="button"
                                        onClick={() => updateApartmentBlock(blk.id, { floor1StartY: undefined })}
                                        className="text-[10px] text-orange-800 hover:underline cursor-pointer"
                                      >
                                        Reset
                                      </button>
                                    )}
                                  </div>
                                  <span className="text-[10px] font-mono text-orange-900">
                                    {previewBands.length > 0
                                      ? previewBands.map((b) => `F${b.floorNumber}: Y${b.minY}–${b.maxY}`).join(' · ')
                                      : `GF base Y${Math.round(Math.min(blk.minY, blk.maxY) || 64)}`}
                                    {blk.floorCount > previewBands.length ? ' …' : ''}
                                  </span>
                                </div>
                              );
                            })()}

                            {(() => {
                              const roomVol = computeFlatVolumeBlocks(blk.flatWidth, blk.flatLength, blk.flatHeight);
                              const pm: PriceCalcMode = blk.priceMode === 'total' ? 'total' : 'per_block';
                              const rp = resolveBidirectionalPrice({
                                mode: pm,
                                perBlock: blk.flatPricePerBlockIon,
                                total: blk.flatTotalPriceIon,
                                blockCount: roomVol,
                              });
                              return (
                                <div className="bg-emerald-50/50 border border-emerald-200 rounded-md p-2 space-y-1.5">
                                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    <span className="text-[10px] font-semibold text-emerald-950">
                                      Room / Flat Price (ION){' '}
                                      <span className="font-mono font-normal text-emerald-800">
                                        ({roomVol.toLocaleString()} blk/room)
                                      </span>
                                    </span>
                                    <div className="inline-flex rounded border border-emerald-300 bg-white p-0.5 text-[9px] font-semibold">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateApartmentBlock(blk.id, {
                                            priceMode: 'per_block',
                                            flatPricePerBlockIon: rp.perBlock,
                                            flatTotalPriceIon: rp.total,
                                          })
                                        }
                                        className={`px-1.5 py-0.5 rounded cursor-pointer ${
                                          pm === 'per_block'
                                            ? 'bg-emerald-700 text-white'
                                            : 'text-emerald-900 hover:bg-emerald-50'
                                        }`}
                                      >
                                        Per Block
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateApartmentBlock(blk.id, {
                                            priceMode: 'total',
                                            flatPricePerBlockIon: rp.perBlock,
                                            flatTotalPriceIon: rp.total,
                                          })
                                        }
                                        className={`px-1.5 py-0.5 rounded cursor-pointer ${
                                          pm === 'total'
                                            ? 'bg-emerald-700 text-white'
                                            : 'text-emerald-900 hover:bg-emerald-50'
                                        }`}
                                      >
                                        Total / Room
                                      </button>
                                    </div>
                                  </div>
                                  <div className="grid grid-cols-2 gap-2">
                                    <div>
                                      <label className="block text-[10px] text-slate-600">
                                        Price / Block {pm === 'per_block' ? '(editing)' : '(auto)'}
                                      </label>
                                      <input
                                        type="number"
                                        min={0}
                                        step="any"
                                        value={rp.perBlock ?? ''}
                                        onChange={(e) => {
                                          const raw = e.target.value;
                                          updateApartmentBlock(blk.id, {
                                            priceMode: 'per_block',
                                            flatPricePerBlockIon:
                                              raw.trim() === '' ? undefined : Math.max(0, Number(raw) || 0),
                                            flatTotalPriceIon: raw.trim() === '' ? undefined : blk.flatTotalPriceIon,
                                          });
                                        }}
                                        placeholder="e.g. 20"
                                        className={`w-full px-2 py-1 text-xs font-mono border rounded tabular-nums ${
                                          pm === 'per_block'
                                            ? 'bg-white border-emerald-500'
                                            : 'bg-slate-100 border-slate-300 text-slate-700'
                                        }`}
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-[10px] text-slate-600">
                                        Total Price / Room {pm === 'total' ? '(editing)' : '(auto)'}
                                      </label>
                                      <input
                                        type="number"
                                        min={0}
                                        step="any"
                                        value={rp.total ?? ''}
                                        onChange={(e) => {
                                          const raw = e.target.value;
                                          updateApartmentBlock(blk.id, {
                                            priceMode: 'total',
                                            flatTotalPriceIon:
                                              raw.trim() === '' ? undefined : Math.max(0, Number(raw) || 0),
                                            flatPricePerBlockIon: raw.trim() === '' ? undefined : blk.flatPricePerBlockIon,
                                          });
                                        }}
                                        placeholder="e.g. 2880"
                                        className={`w-full px-2 py-1 text-xs font-mono border rounded tabular-nums ${
                                          pm === 'total'
                                            ? 'bg-white border-emerald-500'
                                            : 'bg-slate-100 border-slate-300 text-slate-700'
                                        }`}
                                      />
                                    </div>
                                  </div>
                                </div>
                              );
                            })()}

                            <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono bg-orange-50/70 border border-orange-200 rounded px-2 py-1 text-orange-950">
                              <span>
                                Auto-Numbering (
                                {fIsSingleBlock
                                  ? upf === 1
                                    ? 'Single · Floor only → 01, 02'
                                    : `Single · ${upf}/floor → Floor+No`
                                  : upf === 1
                                  ? '1/floor → Block+Floor'
                                  : `${upf}/floor → Block+Floor+No`}
                                ):{' '}
                                <strong>{sampleNums.length > 0 ? sampleNums.join(', ') : 'None'}</strong>
                                {totalFlatsInBlk > sampleNums.length ? ' ...' : ''}
                              </span>
                              <span className="font-semibold">
                                {totalFlatsInBlk} {totalFlatsInBlk === 1 ? 'Flat' : 'Flats'} · Flat {blk.flatWidth}×{blk.flatLength}×{blk.flatHeight}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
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
                />
              </div>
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
                    placeholder={fKind === 'section' ? 'e.g. MC03-001' : 'e.g. North Market District'}
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">City / Area Code</label>
                  <select
                    value={fAreaCode}
                    onChange={(e) => setFAreaCode(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                  >
                    {areaOptions.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              {fKind === 'section' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-cyan-50/60 border border-cyan-200 rounded-lg p-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Housing Plot Prefix (Optional, e.g. P for Plierno → P01)
                    </label>
                    <input
                      type="text"
                      maxLength={12}
                      value={fHousingPrefix}
                      onChange={(e) => setFHousingPrefix(e.target.value.toUpperCase())}
                      placeholder="P"
                      className="w-full px-2.5 py-1.5 text-xs font-mono uppercase bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div className="flex items-end text-[11px] text-cyan-950 pb-1">
                    {housingSectionsList.length > 0
                      ? `${housingSectionsList.length} section/housing area(s) mapped`
                      : 'Add pre-cut plots inside this section (e.g. MC103)'}
                  </div>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleStartMapTool('pick_box')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer"
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  <span>Draw 2 Corners on Map</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleStartMapTool('draw_poly')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-blue-900 bg-white border border-blue-300 hover:bg-blue-50 rounded-md cursor-pointer"
                >
                  <Route className="w-3.5 h-3.5" />
                  <span>Draw Border Polygon</span>
                </button>
              </div>
            </div>
          )}

          {/* Menu / Items Available & Authorized Managers (for stores/listings) */}
          {(editorMenuGroup === 'store' || fMenuItems.length > 0 || !canEdit) && (() => {
            const editorGroupedMenu = groupMenuItemsByCategoryAndSubGroup(fMenuItems);
            const editorCategoryOptions = collectMenuCategoryOptions(fMenuItems);
            const resolvedEditorCat =
              newMenuCat === CUSTOM_OPTION_VALUE ? newMenuCustomCat.trim() : newMenuCat.trim();
            const editorSubGroupOptions = collectMenuSubGroupOptions(
              fMenuItems,
              resolvedEditorCat || undefined
            );
            const editorSizeOptions = collectMenuSizeOptions(fMenuItems);
            const resolvedEditorSize =
              newMenuSizeOption === CUSTOM_OPTION_VALUE
                ? newMenuCustomSize.trim()
                : newMenuSizeOption.trim();

            const resetMenuItemForm = () => {
              setEditingMenuItemId(null);
              setNewMenuName('');
              setNewMenuCat('');
              setNewMenuCustomCat('');
              setNewMenuSubGroup('');
              setNewMenuSizeOption('');
              setNewMenuCustomSize('');
              setNewMenuDesc('');
              setNewMenuPriceEmr('');
              setNewMenuPriceIon('');
            };

            const syncAllItemsToRate = () => {
              setFMenuItems((prev) =>
                prev.map((x) => {
                  if (x.priceEmr !== undefined && Number.isFinite(x.priceEmr)) {
                    const cleanEmr = roundEmrPrice(x.priceEmr);
                    return {
                      ...x,
                      priceEmr: cleanEmr,
                      priceIon: convertPriceEmrToIon(cleanEmr, emrPerIon),
                      priceLinked: true,
                    };
                  }
                  if (x.priceIon !== undefined && Number.isFinite(x.priceIon)) {
                    const cleanIon = roundMenuIonPrice(x.priceIon);
                    return {
                      ...x,
                      priceIon: cleanIon,
                      priceEmr: convertPriceIonToEmr(cleanIon, emrPerIon),
                      priceLinked: true,
                    };
                  }
                  return { ...x, priceLinked: true };
                })
              );
            };

            const handleToggleLinkMenuPrices = () => {
              const nextLinked = !linkMenuPrices;
              setLinkMenuPrices(nextLinked);
              if (nextLinked) {
                if (newMenuPriceEmr.trim() !== '' && Number.isFinite(Number(newMenuPriceEmr))) {
                  setNewMenuPriceIon(String(convertPriceEmrToIon(Number(newMenuPriceEmr), emrPerIon)));
                } else if (newMenuPriceIon.trim() !== '' && Number.isFinite(Number(newMenuPriceIon))) {
                  setNewMenuPriceEmr(String(convertPriceIonToEmr(Number(newMenuPriceIon), emrPerIon)));
                }
                syncAllItemsToRate();
              } else {
                setFMenuItems((prev) => prev.map((x) => ({ ...x, priceLinked: false })));
              }
            };

            const handleMenuEmrInput = (raw: string) => {
              setNewMenuPriceEmr(raw);
              if (!linkMenuPrices) return;
              if (raw.trim() === '') {
                setNewMenuPriceIon('');
                return;
              }
              const parsed = Number(raw);
              if (!Number.isFinite(parsed) || parsed < 0) return;
              setNewMenuPriceIon(String(convertPriceEmrToIon(parsed, emrPerIon)));
            };

            const handleMenuIonInput = (raw: string) => {
              setNewMenuPriceIon(raw);
              if (!linkMenuPrices) return;
              if (raw.trim() === '') {
                setNewMenuPriceEmr('');
                return;
              }
              const parsed = Number(raw);
              if (!Number.isFinite(parsed) || parsed < 0) return;
              setNewMenuPriceEmr(String(convertPriceIonToEmr(parsed, emrPerIon)));
            };

            const startEditMenuItem = (item: StoreMenuItem) => {
              setEditingMenuItemId(item.id);
              setNewMenuName(item.name);
              setNewMenuSubGroup(item.subGroup || '');
              setNewMenuDesc(item.description || '');
              if (!item.category) {
                setNewMenuCat('');
                setNewMenuCustomCat('');
              } else if (editorCategoryOptions.includes(item.category)) {
                setNewMenuCat(item.category);
                setNewMenuCustomCat('');
              } else {
                setNewMenuCat(CUSTOM_OPTION_VALUE);
                setNewMenuCustomCat(item.category);
              }
              if (!item.sizeOption) {
                setNewMenuSizeOption('');
                setNewMenuCustomSize('');
              } else if (editorSizeOptions.includes(item.sizeOption)) {
                setNewMenuSizeOption(item.sizeOption);
                setNewMenuCustomSize('');
              } else {
                setNewMenuSizeOption(CUSTOM_OPTION_VALUE);
                setNewMenuCustomSize(item.sizeOption);
              }
              if (item.priceEmr !== undefined && Number.isFinite(item.priceEmr)) {
                const emrClean = roundEmrPrice(item.priceEmr);
                setNewMenuPriceEmr(String(emrClean));
                if (item.priceIon !== undefined && Number.isFinite(item.priceIon)) {
                  setNewMenuPriceIon(String(roundMenuIonPrice(item.priceIon)));
                } else if (linkMenuPrices) {
                  setNewMenuPriceIon(String(convertPriceEmrToIon(emrClean, emrPerIon)));
                } else {
                  setNewMenuPriceIon('');
                }
              } else if (item.priceIon !== undefined && Number.isFinite(item.priceIon)) {
                const ionClean = roundMenuIonPrice(item.priceIon);
                setNewMenuPriceIon(String(ionClean));
                setNewMenuPriceEmr(
                  linkMenuPrices ? String(convertPriceIonToEmr(ionClean, emrPerIon)) : ''
                );
              } else {
                setNewMenuPriceEmr('');
                setNewMenuPriceIon('');
              }
            };

            const handleSaveMenuItem = () => {
              const cleanName = newMenuName.trim();
              if (!cleanName) return;
              let emr =
                newMenuPriceEmr.trim() !== '' && Number.isFinite(Number(newMenuPriceEmr))
                  ? roundEmrPrice(Number(newMenuPriceEmr))
                  : undefined;
              let ion =
                newMenuPriceIon.trim() !== '' && Number.isFinite(Number(newMenuPriceIon))
                  ? roundMenuIonPrice(Number(newMenuPriceIon))
                  : undefined;
              if (linkMenuPrices) {
                if (emr !== undefined) {
                  ion = convertPriceEmrToIon(emr, emrPerIon);
                } else if (ion !== undefined) {
                  emr = convertPriceIonToEmr(ion, emrPerIon);
                }
              }

              const nextItem: StoreMenuItem = {
                id: editingMenuItemId || `mi_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                name: cleanName.slice(0, 80),
                category: resolvedEditorCat.slice(0, 40) || undefined,
                subGroup: newMenuSubGroup.trim().slice(0, 40) || undefined,
                sizeOption: resolvedEditorSize.slice(0, 40) || undefined,
                description: newMenuDesc.trim().slice(0, 180) || undefined,
                priceEmr: emr,
                priceIon: ion,
                priceLinked: linkMenuPrices,
                available: editingMenuItemId
                  ? (fMenuItems.find((x) => x.id === editingMenuItemId)?.available ?? true)
                  : true,
              };

              if (editingMenuItemId) {
                setFMenuItems((prev) =>
                  prev.map((x) => (x.id === editingMenuItemId ? nextItem : x))
                );
              } else {
                setFMenuItems((prev) => [...prev, nextItem]);
              }
              resetMenuItemForm();
            };

            const renderEditorItemRow = (item: StoreMenuItem) => (
              <div
                key={item.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 ${
                  editingMenuItemId === item.id
                    ? 'border-amber-400 bg-amber-50/70'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`font-semibold ${item.available ? 'text-slate-900' : 'text-slate-400 line-through'}`}>
                      {item.name}
                    </span>
                    {item.sizeOption && (
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                        {item.sizeOption}
                      </span>
                    )}
                    {!item.available && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                        Sold Out
                      </span>
                    )}
                  </div>
                  {item.description && (
                    <p className="text-[10px] text-slate-500 truncate">{item.description}</p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono text-[11px] font-semibold text-emerald-700 inline-flex items-center gap-1">
                    {item.priceLinked && <Link2 className="w-2.5 h-2.5 text-emerald-600" />}
                    {[
                      item.priceEmr !== undefined ? `${formatPriceValue(item.priceEmr)} EMR` : '',
                      item.priceIon !== undefined ? `${formatPriceValue(item.priceIon)} ION` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Free'}
                  </span>
                  <button
                    type="button"
                    onClick={() => startEditMenuItem(item)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium border border-slate-300 rounded hover:bg-slate-100 text-slate-700 cursor-pointer"
                    title="Edit item price & details"
                  >
                    <Pencil className="w-2.5 h-2.5" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setFMenuItems((prev) =>
                        prev.map((x) => (x.id === item.id ? { ...x, available: !x.available } : x))
                      )
                    }
                    className="px-1.5 py-0.5 text-[10px] font-medium border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                  >
                    {item.available ? 'Mark Out' : 'Available'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (editingMenuItemId === item.id) resetMenuItemForm();
                      setFMenuItems((prev) => prev.filter((x) => x.id !== item.id));
                    }}
                    className="text-rose-600 hover:text-rose-800 cursor-pointer"
                    title="Remove item"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );

            return (
              <div className="space-y-3 pt-2 border-t border-slate-200 text-xs">
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-semibold text-slate-900">
                      Menu / Items Available ({fMenuItems.length})
                    </h4>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleToggleLinkMenuPrices}
                        className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold rounded-md border cursor-pointer ${
                          linkMenuPrices
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                            : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-100'
                        }`}
                        title={`Toggle linked ION & EMR prices (1 ION = ${formatPriceValue(emrPerIon)} EMR) for every item`}
                      >
                        {linkMenuPrices ? (
                          <Link2 className="w-3 h-3" />
                        ) : (
                          <Unlink className="w-3 h-3" />
                        )}
                        <span>
                          {linkMenuPrices
                            ? `Link ION & EMR ON (1 ION = ${formatPriceValue(emrPerIon)} EMR)`
                            : 'Link ION & EMR OFF'}
                        </span>
                      </button>
                      {linkMenuPrices && fMenuItems.length > 0 && (
                        <button
                          type="button"
                          onClick={syncAllItemsToRate}
                          className="px-2 py-1 text-[10px] font-medium bg-white border border-slate-300 rounded-md hover:bg-slate-100 text-slate-700 cursor-pointer"
                        >
                          Sync all
                        </button>
                      )}
                    </div>
                  </div>
                  {editorGroupedMenu.length > 0 && (
                    <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                      {editorGroupedMenu.map((catGroup) => {
                        const isCatOpen = openEditorMenuCats[catGroup.category] !== false;
                        return (
                          <div
                            key={catGroup.category}
                            className="rounded-lg border border-slate-200 bg-white overflow-hidden"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setOpenEditorMenuCats((prev) => ({
                                  ...prev,
                                  [catGroup.category]: !isCatOpen,
                                }))
                              }
                              className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-100/80 hover:bg-slate-100 text-left cursor-pointer"
                            >
                              <span className="flex items-center gap-1.5 font-semibold text-slate-900 text-xs">
                                {isCatOpen ? (
                                  <ChevronDown className="w-3.5 h-3.5 text-slate-600" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
                                )}
                                <span>{catGroup.category}</span>
                              </span>
                              <span className="font-mono text-[10px] text-slate-500">
                                {catGroup.count} item{catGroup.count === 1 ? '' : 's'}
                              </span>
                            </button>

                            {isCatOpen && (
                              <div className="p-2 space-y-2 bg-slate-50/40">
                                {catGroup.subGroups.map((sub) => {
                                  if (!sub.subGroup) {
                                    return (
                                      <div key={sub.key} className="space-y-1.5">
                                        {sub.items.map(renderEditorItemRow)}
                                      </div>
                                    );
                                  }
                                  const isSubOpen = openEditorMenuSubs[sub.key] !== false;
                                  return (
                                    <div
                                      key={sub.key}
                                      className="rounded-md border border-slate-200 bg-white overflow-hidden"
                                    >
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setOpenEditorMenuSubs((prev) => ({
                                            ...prev,
                                            [sub.key]: !isSubOpen,
                                          }))
                                        }
                                        className="w-full flex items-center justify-between gap-2 px-2.5 py-1 bg-slate-50 hover:bg-slate-100 text-left cursor-pointer"
                                      >
                                        <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-700">
                                          {isSubOpen ? (
                                            <ChevronDown className="w-3 h-3 text-slate-500" />
                                          ) : (
                                            <ChevronRight className="w-3 h-3 text-slate-500" />
                                          )}
                                          <span>{sub.subGroup}</span>
                                        </span>
                                        <span className="font-mono text-[10px] text-slate-400">
                                          {sub.items.length}
                                        </span>
                                      </button>
                                      {isSubOpen && (
                                        <div className="p-1.5 space-y-1.5">
                                          {sub.items.map(renderEditorItemRow)}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div
                    className={`space-y-2 pt-1 rounded-lg ${
                      editingMenuItemId ? 'p-2.5 bg-amber-50/70 border border-amber-300' : ''
                    }`}
                  >
                    {editingMenuItemId && (
                      <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-amber-900">
                        <span className="inline-flex items-center gap-1">
                          <Pencil className="w-3 h-3" />
                          Editing item: {newMenuName || 'Item'}
                        </span>
                        <button
                          type="button"
                          onClick={resetMenuItemForm}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium bg-white border border-amber-300 rounded hover:bg-amber-100 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                          Cancel
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-6 gap-2">
                      <input
                        type="text"
                        value={newMenuName}
                        onChange={(e) => setNewMenuName(e.target.value)}
                        placeholder="Item name (e.g. Emerald Latte)"
                        className="sm:col-span-3 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                      />
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={newMenuPriceEmr}
                        onChange={(e) => handleMenuEmrInput(e.target.value)}
                        placeholder="EMR (e.g. 0.5)"
                        className="px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                      />
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={newMenuPriceIon}
                        onChange={(e) => handleMenuIonInput(e.target.value)}
                        placeholder="ION (e.g. 0.05)"
                        className="px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded"
                      />
                      <button
                        type="button"
                        onClick={handleSaveMenuItem}
                        className={`px-2.5 py-1.5 text-xs font-semibold text-white rounded cursor-pointer inline-flex items-center justify-center gap-1 ${
                          editingMenuItemId
                            ? 'bg-emerald-700 hover:bg-emerald-800'
                            : 'bg-slate-900 hover:bg-slate-800'
                        }`}
                      >
                        {editingMenuItemId && <Check className="w-3.5 h-3.5" />}
                        <span>{editingMenuItemId ? 'Save Item' : '+ Add Item'}</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="space-y-1">
                        <select
                          value={newMenuCat}
                          onChange={(e) => setNewMenuCat(e.target.value)}
                          className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                          aria-label="Menu item category"
                        >
                          <option value="">Category (select)</option>
                          {editorCategoryOptions.map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                          <option value={CUSTOM_OPTION_VALUE}>+ Custom category…</option>
                        </select>
                        {newMenuCat === CUSTOM_OPTION_VALUE && (
                          <input
                            type="text"
                            maxLength={40}
                            value={newMenuCustomCat}
                            onChange={(e) => setNewMenuCustomCat(e.target.value)}
                            placeholder="Custom category name"
                            className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                          />
                        )}
                      </div>

                      <div>
                        <input
                          type="text"
                          maxLength={40}
                          list="map-menu-subgroup-options"
                          value={newMenuSubGroup}
                          onChange={(e) => setNewMenuSubGroup(e.target.value)}
                          placeholder="Sub-group (e.g. Hot, Iced, Stone)"
                          className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                        />
                        {editorSubGroupOptions.length > 0 && (
                          <datalist id="map-menu-subgroup-options">
                            {editorSubGroupOptions.map((sg) => (
                              <option key={sg} value={sg} />
                            ))}
                          </datalist>
                        )}
                      </div>

                      <div className="space-y-1">
                        <select
                          value={newMenuSizeOption}
                          onChange={(e) => setNewMenuSizeOption(e.target.value)}
                          className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded"
                          aria-label="Menu item size option"
                        >
                          <option value="">Size / Unit (optional)</option>
                          {editorSizeOptions.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                          <option value={CUSTOM_OPTION_VALUE}>+ Custom size…</option>
                        </select>
                        {newMenuSizeOption === CUSTOM_OPTION_VALUE && (
                          <input
                            type="text"
                            maxLength={40}
                            value={newMenuCustomSize}
                            onChange={(e) => setNewMenuCustomSize(e.target.value)}
                            placeholder="e.g. 150ml, 2 blocks, 5g"
                            className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                          />
                        )}
                      </div>
                    </div>

                    <input
                      type="text"
                      value={newMenuDesc}
                      onChange={(e) => setNewMenuDesc(e.target.value)}
                      placeholder="Optional short item description..."
                      className="w-full px-2 py-1.5 text-[11px] bg-white border border-slate-300 rounded"
                    />
                  </div>
                </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    Listing Managers (CZ- Doc IDs)
                  </span>
                  <span className="text-[10px] text-slate-500">
                    Can manage this listing &amp; menu without moving its location
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {fManagerIds.map((id) => (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono bg-white border border-slate-300 rounded"
                    >
                      {id}
                      <button
                        type="button"
                        onClick={() => setFManagerIds((prev) => prev.filter((x) => x !== id))}
                        className="text-rose-600 hover:text-rose-800 cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  {fManagerIds.length === 0 && (
                    <span className="text-[11px] text-slate-400">No extra managers assigned</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={newManagerIdInput}
                    onChange={(e) => setNewManagerIdInput(e.target.value)}
                    placeholder="e.g. CZ-1234"
                    className="px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded w-40"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const clean = newManagerIdInput.trim().toUpperCase();
                      if (!clean) return;
                      if (!fManagerIds.includes(clean)) {
                        setFManagerIds((prev) => [...prev, clean].slice(0, 30));
                      }
                      setNewManagerIdInput('');
                    }}
                    className="px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 cursor-pointer"
                  >
                    Add Manager
                  </button>
                </div>
              </div>
            </div>
            );
          })()}

          {/* Shared Exact Coordinates & Notes Bar */}
          {!canEdit && editingFeatureId && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 font-medium">
              Location is locked for business owners &amp; managers. Contact Government Map staff if the building physically moves.
            </div>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 pt-2 border-t border-slate-200 text-xs">
            <div>
              <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Min X</label>
              <input
                type="number"
                value={fMinX}
                disabled={!canEdit && Boolean(editingFeatureId)}
                onChange={(e) => setFMinX(e.target.value)}
                className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded tabular-nums disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Max X</label>
              <input
                type="number"
                value={fMaxX}
                disabled={!canEdit && Boolean(editingFeatureId)}
                onChange={(e) => setFMaxX(e.target.value)}
                className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded tabular-nums disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Min Z</label>
              <input
                type="number"
                value={fMinZ}
                disabled={!canEdit && Boolean(editingFeatureId)}
                onChange={(e) => setFMinZ(e.target.value)}
                className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded tabular-nums disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Max Z</label>
              <input
                type="number"
                value={fMaxZ}
                disabled={!canEdit && Boolean(editingFeatureId)}
                onChange={(e) => setFMaxZ(e.target.value)}
                className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded tabular-nums disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Min Y</label>
              <input
                type="number"
                value={fMinY}
                disabled={!canEdit && Boolean(editingFeatureId)}
                onChange={(e) => setFMinY(e.target.value)}
                className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded tabular-nums disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-600 mb-0.5">Max Y</label>
              <input
                type="number"
                value={fMaxY}
                disabled={!canEdit && Boolean(editingFeatureId)}
                onChange={(e) => setFMaxY(e.target.value)}
                className="w-full px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded tabular-nums disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              type="text"
              value={fNotes}
              onChange={(e) => setFNotes(e.target.value)}
              placeholder="Optional description or rules..."
              className="flex-1 min-w-0 sm:min-w-52 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowEditor(false);
                  setMapToolMode('none');
                }}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 rounded-md hover:bg-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingFeature}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
              >
                {savingFeature ? 'Saving...' : editingFeatureId ? 'Update Feature' : 'Save to Map'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Main Layout: Map Canvas + Studio Side Inspector/Directory */}
      <div
        className={
          isFullView
            ? 'flex-1 relative overflow-hidden'
            : viewMode === 'map'
            ? 'grid grid-cols-1 gap-4'
            : 'grid grid-cols-1 xl:grid-cols-12 gap-4 items-start'
        }
      >
        {/* Interactive Map Viewport */}
        <div
          className={
            isFullView
              ? 'w-full h-full relative bg-[#5d9941]'
              : `${viewMode === 'studio' ? 'xl:col-span-8' : ''} relative rounded-xl border border-slate-300 overflow-hidden bg-[#5d9941]`
          }
          style={isFullView ? undefined : { height: viewMode === 'map' ? 620 : 540 }}
        >
          <div
            ref={canvasWrapRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => {
              handlePointerUp();
              setCursorWorld(null);
            }}
            onWheel={handleWheel}
            className={`w-full h-full relative select-none ${
              mapToolMode !== 'none'
                ? 'cursor-crosshair'
                : isDragging
                ? 'cursor-grabbing'
                : 'cursor-grab'
            }`}
          >
            {/* Full View Top Bar */}
            {isFullView && (
              <div className="absolute top-3 left-3 right-3 z-20 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
                <div className="flex flex-wrap items-center gap-2 pointer-events-auto">
                  <div className="relative bg-white/95 rounded-lg shadow-sm border border-slate-200">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search places, stores, PIN..."
                      className="pl-8 pr-3 py-1.5 text-xs bg-transparent rounded-lg w-56 focus:outline-none"
                    />
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsFullView(false)}
                  className="pointer-events-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900/90 hover:bg-slate-900 rounded-lg shadow-sm cursor-pointer"
                >
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>Exit Full View (Esc)</span>
                </button>
              </div>
            )}

            {/* Active Draw Mode Banner */}
            {mapToolMode !== 'none' && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 bg-slate-900/95 text-white px-3.5 py-2 rounded-lg shadow-lg text-xs flex items-center gap-3">
                <span>
                  {mapToolMode === 'pick_box'
                    ? pickBoxCorner1
                      ? `Corner 1 (${pickBoxCorner1.x}, ${pickBoxCorner1.z}) set — click Corner 2`
                      : 'Click Corner 1 on the map'
                    : mapToolMode === 'pick_pin'
                    ? 'Click spot on map to pin place'
                    : `Drawing path (${previewPolyPts.length} pts) — click to add vertices`}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setMapToolMode('none');
                    setPickBoxCorner1(null);
                  }}
                  className="px-2 py-0.5 text-[11px] font-semibold bg-white text-slate-900 rounded cursor-pointer"
                >
                  Done
                </button>
              </div>
            )}

            {/* Offline Terrain Download Prompt Popup when Map is Seen */}
            {showDownloadPopup && (
              <div className="absolute top-3 right-3 z-30 max-w-sm bg-white/95 backdrop-blur border border-slate-300 rounded-xl shadow-xl p-3.5 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0">
                      <Download className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="font-bold text-slate-900">Download Map Terrain?</p>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        {galleryTerrain.length} cloud terrain layer{galleryTerrain.length === 1 ? '' : 's'} synced. Save offline copies to your device?
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDownloadPromptDismissedSession(true)}
                    className="p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    title="Close"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={downloadingOffline}
                    onClick={() => void handleDownloadMapAction('once')}
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
                  >
                    {downloadingOffline ? 'Saving...' : 'Yes, Download'}
                  </button>
                  <button
                    type="button"
                    disabled={downloadingOffline}
                    onClick={() => void handleDownloadMapAction('always')}
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-blue-900 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md cursor-pointer"
                  >
                    Always Yes
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadMapAction('never')}
                    className="px-2.5 py-1.5 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                  >
                    Don&apos;t Show Again
                  </button>
                </div>
              </div>
            )}

            {/* Bottom-Left Coordinates & Chunk PIN HUD */}
            <div className="absolute bottom-3 left-3 z-20 bg-slate-900/90 text-white px-3 py-1.5 rounded-lg text-[11px] font-mono tabular-nums flex items-center gap-2.5 pointer-events-none">
              <span>
                X {cursorWorld?.x ?? Math.round(centerWorld.x)}, Z {cursorWorld?.z ?? Math.round(centerWorld.z)}
              </span>
              <span className="text-slate-400">·</span>
              <span>
                Chunk ({cursorPinInfo.chunkX}, {cursorPinInfo.chunkZ})
              </span>
              <span className="text-slate-400">·</span>
              <span className="text-sky-300 font-semibold">PIN {cursorPinInfo.pinCode}</span>
            </div>

            {/* Bottom-Right Zoom & Layer Controls */}
            <div className="absolute bottom-3 right-3 z-20 flex flex-col items-end gap-2">
              <div className="flex flex-col bg-white/95 border border-slate-300 rounded-lg shadow-sm overflow-hidden">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(20, Number((z * 1.25).toFixed(3))))}
                  className="p-1.5 text-slate-700 hover:bg-slate-100 border-b border-slate-200 cursor-pointer"
                  title="Zoom in"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.25, Number((z / 1.25).toFixed(3))))}
                  className="p-1.5 text-slate-700 hover:bg-slate-100 border-b border-slate-200 cursor-pointer"
                  title="Zoom out"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleResetView}
                  className="p-1.5 text-slate-700 hover:bg-slate-100 cursor-pointer"
                  title="Fit map contents"
                >
                  <Compass className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-1 bg-white/95 border border-slate-300 rounded-lg p-1 text-[11px] shadow-sm">
                <button
                  type="button"
                  onClick={() => setShowTerrainLayer((v) => !v)}
                  className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                    showTerrainLayer ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Terrain ({terrainSorted.length})
                </button>
                <button
                  type="button"
                  onClick={() => setShowPlotsLayer((v) => !v)}
                  className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                    showPlotsLayer ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Plots
                </button>
                <button
                  type="button"
                  onClick={() => setShowChunkGrid((v) => !v)}
                  className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                    showChunkGrid ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Chunks
                </button>
                <button
                  type="button"
                  onClick={() => setShowGrid((v) => !v)}
                  className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                    showGrid ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Grid
                </button>
              </div>
            </div>

            {/* SVG World Canvas */}
            <svg
              width={viewportSize.width}
              height={viewportSize.height}
              viewBox={`${viewMinX} ${viewMinZ} ${viewWidthWorld} ${viewHeightWorld}`}
              onClick={handleMapCanvasToolClick}
              className="w-full h-full block"
            >
              {/* Crisp Checker Grass Base */}
              <defs>
                <pattern
                  id="civicGrassTile"
                  width={16}
                  height={16}
                  patternUnits="userSpaceOnUse"
                >
                  <rect width={16} height={16} fill="#629e44" />
                  <rect x={0} y={0} width={8} height={8} fill="#68a649" />
                  <rect x={8} y={8} width={8} height={8} fill="#68a649" />
                </pattern>
              </defs>
              <rect
                x={viewMinX - 10}
                y={viewMinZ - 10}
                width={viewWidthWorld + 20}
                height={viewHeightWorld + 20}
                fill="url(#civicGrassTile)"
              />

              {/* Layer 1: Cloud-Synced Cloudinary Terrain Images (/gallery) */}
              {showTerrainLayer &&
                terrainSorted.map((layer) => {
                  const x = Math.min(layer.minX, layer.maxX);
                  const z = Math.min(layer.minZ, layer.maxZ);
                  const w = Math.max(1, Math.abs(layer.maxX - layer.minX) + 1);
                  const h = Math.max(1, Math.abs(layer.maxZ - layer.minZ) + 1);
                  const op = typeof layer.opacity === 'number' ? layer.opacity : 0.92;
                  return (
                    <g key={layer.id} opacity={op}>
                      <image
                        href={layer.imageUrl}
                        x={x}
                        y={z}
                        width={w}
                        height={h}
                        preserveAspectRatio="none"
                      />
                      {showGrid && (
                        <rect
                          x={x}
                          y={z}
                          width={w}
                          height={h}
                          fill="none"
                          stroke="rgba(15, 23, 42, 0.32)"
                          strokeWidth={0.7 / zoom}
                          strokeDasharray={`${4 / zoom} ${3 / zoom}`}
                        />
                      )}
                    </g>
                  );
                })}

              {/* 16x16 Chunk Grid + Postal PIN Labels */}
              {showChunkGrid && (
                <g pointerEvents="none">
                  {chunkLinesX.map((cxWorld) => (
                    <line
                      key={`chx_${cxWorld}`}
                      x1={cxWorld}
                      y1={viewMinZ}
                      x2={cxWorld}
                      y2={viewMaxZ}
                      stroke="rgba(15, 23, 42, 0.16)"
                      strokeWidth={0.8 / zoom}
                    />
                  ))}
                  {chunkLinesZ.map((czWorld) => (
                    <line
                      key={`chz_${czWorld}`}
                      x1={viewMinX}
                      y1={czWorld}
                      x2={viewMaxX}
                      y2={czWorld}
                      stroke="rgba(15, 23, 42, 0.16)"
                      strokeWidth={0.8 / zoom}
                    />
                  ))}
                  {zoom >= 2.2 &&
                    chunkLinesX.length <= 24 &&
                    chunkLinesZ.length <= 18 &&
                    chunkLinesX.slice(0, -1).map((cxWorld) =>
                      chunkLinesZ.slice(0, -1).map((czWorld) => {
                        const cx = Math.floor(cxWorld / 16);
                        const cz = Math.floor(czWorld / 16);
                        return (
                          <text
                            key={`pinlbl_${cx}_${cz}`}
                            x={cxWorld + 1.5}
                            y={czWorld + 9 / zoom}
                            fontSize={8 / zoom}
                            fontFamily="monospace"
                            fontWeight={600}
                            fill="rgba(15, 23, 42, 0.52)"
                          >
                            {chunkToPinCode(cx, cz)}
                          </text>
                        );
                      })
                    )}
                </g>
              )}

              {/* World Coordinate Axes Grid */}
              {showGrid && (
                <g pointerEvents="none">
                  {gridLinesX.map((gx) => (
                    <g key={`gx_${gx}`}>
                      <line
                        x1={gx}
                        y1={viewMinZ}
                        x2={gx}
                        y2={viewMaxZ}
                        stroke={gx === 0 ? 'rgba(15, 23, 42, 0.55)' : 'rgba(255, 255, 255, 0.25)'}
                        strokeWidth={gx === 0 ? 1.5 / zoom : 0.75 / zoom}
                      />
                      <text
                        x={gx + 3 / zoom}
                        y={viewMinZ + 12 / zoom}
                        fontSize={10 / zoom}
                        fontWeight={700}
                        fill="rgba(15, 23, 42, 0.85)"
                        stroke="rgba(255, 255, 255, 0.7)"
                        strokeWidth={2 / zoom}
                        paintOrder="stroke"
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
                        x2={viewMaxX}
                        y2={gz}
                        stroke={gz === 0 ? 'rgba(15, 23, 42, 0.55)' : 'rgba(255, 255, 255, 0.25)'}
                        strokeWidth={gz === 0 ? 1.5 / zoom : 0.75 / zoom}
                      />
                      <text
                        x={viewMinX + 4 / zoom}
                        y={gz - 3 / zoom}
                        fontSize={10 / zoom}
                        fontWeight={700}
                        fill="rgba(15, 23, 42, 0.85)"
                        stroke="rgba(255, 255, 255, 0.7)"
                        strokeWidth={2 / zoom}
                        paintOrder="stroke"
                        fontFamily="monospace"
                      >
                        Z {gz}
                      </text>
                    </g>
                  ))}
                </g>
              )}

              {/* Highlight Searched PIN Chunk */}
              {searchedPinTarget && (
                <g pointerEvents="none">
                  <rect
                    x={searchedPinTarget.minX}
                    y={searchedPinTarget.minZ}
                    width={16}
                    height={16}
                    fill="rgba(37, 99, 235, 0.16)"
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

              {/* Claimed Citizen Plots Layer */}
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
                        fill={isSel ? 'rgba(245, 158, 11, 0.36)' : 'rgba(245, 158, 11, 0.22)'}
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
                          fontWeight={700}
                          fill="#78350f"
                          stroke="#ffffff"
                          strokeWidth={2.5 / zoom}
                          paintOrder="stroke"
                          pointerEvents="none"
                        >
                          {pl.apartmentComplexName
                            ? `${pl.apartmentComplexName}${pl.blockName ? ` · ${pl.blockName}` : ''}`
                            : pl.plotCode && !pl.name.toUpperCase().includes(pl.plotCode.toUpperCase())
                            ? `${pl.plotCode} · ${pl.name}`
                            : pl.name}
                        </text>
                      )}
                    </g>
                  );
                })}

              {/* Map Features Layer (Districts, Sections, Roads, Stores, Banks, Housing, Plots) */}
              {filteredFeatures.map((mf) => {
                const meta = MAP_KIND_META[mf.kind] || MAP_KIND_META.no_info;
                const x = Math.min(mf.minX, mf.maxX);
                const z = Math.min(mf.minZ, mf.maxZ);
                const w = Math.max(1, Math.abs(mf.maxX - mf.minX) + 1);
                const h = Math.max(1, Math.abs(mf.maxZ - mf.minZ) + 1);
                const isSel = selected?.source === 'feature' && selected.item.id === mf.id;
                const pts = mf.points && mf.points.length >= 2 ? mf.points : null;
                const closed = pts ? isClosedPolygonPoints(pts) : false;
                const polyCenter = pts ? computePolygonCentroid(pts) : { x: x + w / 2, z: z + h / 2 };

                return (
                  <g
                    key={mf.id}
                    onClick={(e) => {
                      if (mapToolMode !== 'none') return;
                      e.stopPropagation();
                      if (!movedDuringDragRef.current) {
                        setSelected({ source: 'feature', item: mf });
                      }
                    }}
                    className={mapToolMode !== 'none' ? 'cursor-crosshair' : 'cursor-pointer'}
                  >
                    {pts ? (
                      closed ? (
                        <polygon
                          points={pts.map((p) => `${p.x},${p.z}`).join(' ')}
                          fill={meta.fill}
                          stroke={isSel ? '#0f172a' : meta.stroke}
                          strokeWidth={(isSel ? 2.8 : 1.6) / zoom}
                          strokeDasharray={meta.dashed ? `${5 / zoom} ${3 / zoom}` : undefined}
                        />
                      ) : (
                        <polyline
                          points={pts.map((p) => `${p.x},${p.z}`).join(' ')}
                          fill="none"
                          stroke={isSel ? '#0f172a' : meta.stroke}
                          strokeWidth={(isSel ? 3.5 : 2.2) / zoom}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )
                    ) : (
                      <rect
                        x={x}
                        y={z}
                        width={w}
                        height={h}
                        fill={meta.fill}
                        stroke={isSel ? '#0f172a' : meta.stroke}
                        strokeWidth={(isSel ? 2.8 : 1.5) / zoom}
                        strokeDasharray={meta.dashed ? `${5 / zoom} ${3 / zoom}` : undefined}
                      />
                    )}

                    {(mf.kind === 'store' ||
                      mf.kind === 'bank' ||
                      mf.kind === 'agent_shop' ||
                      mf.kind === 'gov_office' ||
                      mf.kind === 'checkpoint') && (
                      <circle
                        cx={polyCenter.x}
                        cy={polyCenter.z}
                        r={Math.max(1.2, 5.5 / zoom)}
                        fill={meta.stroke}
                        stroke="#ffffff"
                        strokeWidth={1.5 / zoom}
                      />
                    )}

                    {(w * zoom > 22 || pts) && (
                      <text
                        x={polyCenter.x}
                        y={polyCenter.z - (mf.kind === 'store' || mf.kind === 'bank' ? 7 / zoom : 0)}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fontSize={10 / zoom}
                        fontWeight={700}
                        fill={meta.text}
                        stroke="#ffffff"
                        strokeWidth={2.5 / zoom}
                        paintOrder="stroke"
                        pointerEvents="none"
                      >
                        {getPublicFeatureDisplayLabel(mf)}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Interactive Editor Polygon / Box Draft Preview */}
              {mapToolMode === 'pick_box' && pickBoxCorner1 && cursorWorld && (
                <rect
                  x={Math.min(pickBoxCorner1.x, cursorWorld.x)}
                  y={Math.min(pickBoxCorner1.z, cursorWorld.z)}
                  width={Math.max(1, Math.abs(cursorWorld.x - pickBoxCorner1.x) + 1)}
                  height={Math.max(1, Math.abs(cursorWorld.z - pickBoxCorner1.z) + 1)}
                  fill="rgba(37, 99, 235, 0.22)"
                  stroke="#1d4ed8"
                  strokeWidth={2 / zoom}
                  strokeDasharray={`${4 / zoom} ${3 / zoom}`}
                  pointerEvents="none"
                />
              )}

              {mapToolMode === 'draw_poly' && previewPolyPts.length > 0 && (
                <g pointerEvents="none">
                  <polyline
                    points={previewPolyPts.map((p) => `${p.x},${p.z}`).join(' ')}
                    fill="none"
                    stroke="#0284c7"
                    strokeWidth={2.2 / zoom}
                  />
                  {previewPolyPts.map((p, idx) => (
                    <circle
                      key={`draft_${idx}`}
                      cx={p.x}
                      cy={p.z}
                      r={3 / zoom}
                      fill="#0284c7"
                      stroke="#ffffff"
                      strokeWidth={1 / zoom}
                    />
                  ))}
                </g>
              )}
            </svg>
          </div>
        </div>

        {/* Studio Right Sidebar: Inspector + Synced Cloud Terrain Layers + Directory */}
        {!isFullView && viewMode === 'studio' && (
          <div className="xl:col-span-4 space-y-4">
            {/* Selected Place or Plot Inspector */}
            {selected ? (
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                {selected.source === 'feature' ? (
                  <>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span
                          className={`inline-block px-2 py-0.5 text-[10px] font-semibold rounded border ${
                            (MAP_KIND_META[selected.item.kind] || MAP_KIND_META.no_info).badgeClass
                          }`}
                        >
                          {(MAP_KIND_META[selected.item.kind] || MAP_KIND_META.no_info).label}
                        </span>
                        <h3 className="text-sm font-bold text-slate-900 mt-1.5">
                          {selected.item.name}
                        </h3>
                        <p className="text-[11px] font-mono text-slate-500">
                          {selected.item.docId}
                          {selected.item.plotCode ? ` · Plot ${selected.item.plotCode}` : ''}
                          {selected.item.areaCode ? ` · ${selected.item.areaCode}` : ''}
                          {selected.item.status ? ` · ${selected.item.status}` : ''}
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

                    {/* Housing Plot / Claimed / Private House / Grouped Apartment Complex Status Badges */}
                    {(() => {
                      const item = mapFeatures.find((m) => m.id === selected.item.id) || selected.item;
                      const isPlotItem = kindToMenuGroup(item.kind) === 'plot';
                      const claimed = isPlotItem ? isPreCutPlotClaimed(item, plots) : false;
                      const complexName = item.apartmentComplexName || (item.kind === 'apartment' ? item.name : '');
                      const complexGroup = complexName
                        ? apartmentComplexGroups.find(
                            (g) => g.complexName.toLowerCase() === complexName.toLowerCase()
                          ) || null
                        : null;
                      const ownKind =
                        item.ownershipType ||
                        (item.kind === 'store' || item.merchantDocId || item.ownerBusinessDocId
                          ? 'private_business'
                          : item.kind === 'gov_land' || item.kind === 'gov_office'
                          ? 'government'
                          : undefined);
                      const isApartmentFeature =
                        item.kind === 'apartment' || Boolean(item.apartmentComplexName);
                      const hideAptPersonalOwner =
                        !canEdit && isApartmentFeature && ownKind === 'private_person';
                      const ownerLabel =
                        ownKind && !hideAptPersonalOwner
                          ? getOwnershipDisplayLabel(
                              {
                                ownershipType: ownKind,
                                plotType: item.kind === 'store' ? 'shop' : undefined,
                                ownerCitizenDocId: item.ownerCitizenDocId,
                                ownerBusinessDocId: item.ownerBusinessDocId || item.merchantDocId,
                                ownerBusinessName:
                                  item.ownerBusinessName ||
                                  (item.kind === 'store' ? item.name : undefined),
                                ownerGroupLabel: item.ownerGroupLabel,
                                apartmentComplexName: item.apartmentComplexName,
                              },
                              citizens
                            )
                          : '';
                      const generatedFlats =
                        complexName && (item.floorCount || 0) > 0 && (item.unitsPerFloor || 0) > 0
                          ? generateApartmentBlockFlats(
                              {
                                apartmentComplexName: complexName,
                                blockName: item.blockName,
                                minY: Math.min(item.minY, item.maxY),
                                floor1StartY: item.floor1StartY,
                                floorCount: item.floorCount || 0,
                                unitsPerFloor: item.unitsPerFloor || 0,
                                floorGapBlocks: item.floorGapBlocks ?? 0,
                                flatWidth: item.flatWidth || 6,
                                flatLength: item.flatLength || 6,
                                flatHeight: item.flatHeight || 4,
                              },
                              plots
                            )
                          : [];

                      if (!isPlotItem && !complexName && !item.housingPrefix && !ownKind) return null;
                      return (
                        <div className="space-y-1.5 text-[11px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isPlotItem && (
                              <span
                                className={`px-2 py-0.5 font-semibold rounded border ${
                                  claimed
                                    ? 'bg-amber-50 text-amber-900 border-amber-300'
                                    : 'bg-emerald-50 text-emerald-900 border-emerald-300'
                                }`}
                              >
                                {claimed ? 'Claimed Plot' : 'Unclaimed / Available'}
                              </span>
                            )}
                            {isPlotItem && (
                              <span
                                className={`px-2 py-0.5 font-semibold rounded border ${
                                  item.isPrivateHouse
                                    ? 'bg-green-50 text-green-900 border-green-300'
                                    : 'bg-slate-100 text-slate-700 border-slate-200'
                                }`}
                              >
                                {item.isPrivateHouse ? 'Private House' : item.apartmentComplexName ? 'Apartment Complex Plot' : 'Not Private House'}
                              </span>
                            )}
                            {ownKind && (
                              <span
                                className={`px-2 py-0.5 font-semibold rounded border ${OWNERSHIP_KIND_BADGE_CLASSES[ownKind]}`}
                              >
                                {ownerLabel
                                  ? `${OWNERSHIP_KIND_LABELS[ownKind]}: ${ownerLabel}`
                                  : OWNERSHIP_KIND_LABELS[ownKind]}
                              </span>
                            )}
                            {item.housingPrefix && (item.kind === 'housing_area' || item.kind === 'section') && (
                              <span className="px-2 py-0.5 font-mono font-semibold rounded border bg-cyan-50 text-cyan-900 border-cyan-200">
                                Prefix: {item.housingPrefix} ({item.housingPrefix}01, {item.housingPrefix}02...)
                              </span>
                            )}
                          </div>
                          {complexName && (() => {
                            const isSingleBlk = Boolean(item.isSingleBlock);
                            const inlineBlocks = item.apartmentBlocks || [];
                            const hasInlineBlocks = inlineBlocks.length > 0;
                            const inlineBlocksWithFlats = hasInlineBlocks
                              ? (isSingleBlk ? inlineBlocks.slice(0, 1) : inlineBlocks).map((blk) => {
                                  const flatUnits = generateFlatsFromBlockDef(complexName, blk, plots, isSingleBlk);
                                  const ownedCount = flatUnits.filter((f) => Boolean(f.ownedPlot)).length;
                                  const bW = Math.max(1, Math.abs(Math.round(blk.maxX) - Math.round(blk.minX)) + 1);
                                  const bH = Math.max(1, Math.abs(Math.round(blk.maxY) - Math.round(blk.minY)) + 1);
                                  const bL = Math.max(1, Math.abs(Math.round(blk.maxZ) - Math.round(blk.minZ)) + 1);
                                  return { blk, flatUnits, ownedCount, bW, bH, bL };
                                })
                              : [];
                            const totalInlineFlats = inlineBlocksWithFlats.reduce((s, x) => s + x.flatUnits.length, 0);
                            const totalInlineOwned = inlineBlocksWithFlats.reduce((s, x) => s + x.ownedCount, 0);

                            return (
                              <div className="bg-orange-50/70 border border-orange-200 rounded-lg px-2.5 py-2 text-orange-950 space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-1">
                                  <p className="font-semibold">
                                    {complexName}
                                    {!hasInlineBlocks && item.blockName ? ` · ${item.blockName}` : ''}
                                  </p>
                                  {hasInlineBlocks ? (
                                    <span className="text-[10px] font-mono font-semibold bg-white border border-orange-200 rounded px-1.5 py-0.5">
                                      {isSingleBlk
                                        ? `Single Block · ${totalInlineOwned}/${totalInlineFlats} Owned`
                                        : `${inlineBlocks.length} ${inlineBlocks.length === 1 ? 'Block' : 'Blocks'} · ${totalInlineOwned}/${totalInlineFlats} Owned`}
                                    </span>
                                  ) : complexGroup ? (
                                    <span className="text-[10px] font-mono font-semibold bg-white border border-orange-200 rounded px-1.5 py-0.5">
                                      {complexGroup.totalBlocks} Blocks · {complexGroup.totalFloors}F · {complexGroup.totalFlats} Flats
                                    </span>
                                  ) : null}
                                </div>
                                <p className="text-[10px] text-orange-900">
                                  {isSingleBlk && hasInlineBlocks
                                    ? 'Single-block building — flat numbers have no block prefix (e.g. 01, 102).'
                                    : 'Public Map shows only the apartment complex. Blocks & flat availability are listed below.'}
                                </p>

                                {hasInlineBlocks && isSingleBlk ? (
                                  inlineBlocksWithFlats.map(({ blk, flatUnits, ownedCount, bW, bH, bL }) => {
                                    const availCount = Math.max(0, flatUnits.length - ownedCount);
                                    return (
                                      <div key={blk.id} className="space-y-1.5 pt-1 border-t border-orange-200/80">
                                        <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] font-mono text-slate-700">
                                          <span>
                                            {bW}×{bH}×{bL} blk · {blk.floorCount}F + GF ({blk.gfMode}) · Gap {blk.floorGapBlocks} · {blk.unitsPerFloor}/floor · Flat {blk.flatWidth}×{blk.flatLength}×{blk.flatHeight}
                                            {blk.floor1StartY !== undefined ? ` · F1 Y${blk.floor1StartY}` : ''}
                                          </span>
                                          <span
                                            className={`font-sans text-[9px] font-semibold px-1.5 py-0.5 rounded border shrink-0 ${
                                              availCount > 0
                                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                                : 'bg-amber-50 text-amber-800 border-amber-200'
                                            }`}
                                          >
                                            {availCount > 0 ? `${availCount} Avail` : 'All Owned'}
                                          </span>
                                        </div>
                                        <div className="bg-white border border-orange-200 rounded-md divide-y divide-slate-100 max-h-56 overflow-y-auto">
                                          {flatUnits.length === 0 ? (
                                            <p className="px-2.5 py-2 text-[10px] text-slate-500">
                                              No flats configured (0 rooms/floor).
                                            </p>
                                          ) : (
                                            flatUnits.map((u) => {
                                              const uVol = computeFlatVolumeBlocks(u.flatWidth, u.flatLength, u.flatHeight);
                                              const uPrice = resolveBidirectionalPrice({
                                                mode:
                                                  blk.priceMode ||
                                                  (blk.flatPricePerBlockIon !== undefined ? 'per_block' : 'total'),
                                                perBlock: blk.flatPricePerBlockIon,
                                                total: blk.flatTotalPriceIon,
                                                blockCount: uVol,
                                              });
                                              return (
                                              <div
                                                key={u.flatNumber}
                                                className="flex items-center justify-between gap-2 px-2.5 py-1 text-[10px] font-mono"
                                              >
                                                <div className="min-w-0">
                                                  <span className="font-bold text-slate-900">{u.flatNumber}</span>{' '}
                                                  <span className="text-slate-500">
                                                    {u.floorNumber === 0 ? 'GF' : `F${u.floorNumber}`} · Y[{u.minY}..{u.maxY}] · {u.flatWidth}×{u.flatLength}×{u.flatHeight}
                                                  </span>
                                                  {uPrice.total !== undefined && (
                                                    <span className="ml-1 text-emerald-700 font-semibold">
                                                      · {uPrice.total.toLocaleString()} ION ({uPrice.perBlock ?? 0}/blk)
                                                    </span>
                                                  )}
                                                </div>
                                                {u.ownedPlot ? (
                                                  <span className="text-amber-800 font-semibold truncate">
                                                    {canEdit
                                                      ? `Owned: ${getOwnershipDisplayLabel(u.ownedPlot, citizens)}`
                                                      : 'Owned'}
                                                  </span>
                                                ) : onClaimAreaFromMap ? (
                                                  <div className="flex items-center gap-1.5 shrink-0">
                                                    <span className="text-emerald-700 font-semibold font-sans">Available</span>
                                                    <button
                                                      type="button"
                                                      onClick={() =>
                                                        onClaimAreaFromMap({
                                                          name: `${complexName} Flat ${u.flatNumber}`.trim(),
                                                          areaCode: item.areaCode || 'MC-02',
                                                          plotType: 'apt_building',
                                                          minX: blk.minX,
                                                          maxX: Math.min(blk.maxX, blk.minX + u.flatWidth - 1),
                                                          yLevel: u.minY,
                                                          maxYLevel: u.maxY,
                                                          minZ: blk.minZ,
                                                          maxZ: Math.min(blk.maxZ, blk.minZ + u.flatLength - 1),
                                                          defaultRateIon: uPrice.perBlock,
                                                          totalPriceIon: uPrice.total,
                                                          priceMode: blk.priceMode,
                                                          buildingName: complexName,
                                                          stackLabel: `${u.floorNumber === 0 ? 'GF' : `Floor ${u.floorNumber}`} · Flat ${u.flatNumber}`,
                                                          housingPrefix: item.housingPrefix,
                                                          plotCode: item.plotCode,
                                                          isPrivateHouse: false,
                                                          apartmentComplexName: complexName,
                                                          blockName: undefined,
                                                          floorCount: blk.floorCount,
                                                          unitsPerFloor: blk.unitsPerFloor,
                                                          floorGapBlocks: blk.floorGapBlocks,
                                                          flatWidth: u.flatWidth,
                                                          flatLength: u.flatLength,
                                                          flatHeight: u.flatHeight,
                                                          floor1StartY: blk.floor1StartY,
                                                          flatNumber: u.flatNumber,
                                                          claimSource: 'map',
                                                          linkedMapFeatureId: item.id,
                                                          linkedMapFeatureDocId: item.docId,
                                                          linkedMapFeatureName: item.name,
                                                          ownershipType: item.ownershipType || 'private_person',
                                                          ownerBusinessDocId: item.ownerBusinessDocId,
                                                          ownerBusinessName: item.ownerBusinessName,
                                                          ownerGroupLabel: item.ownerGroupLabel,
                                                        })
                                                      }
                                                      className="px-1.5 py-0.5 text-[9px] font-sans font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer"
                                                    >
                                                      Buy / Claim
                                                    </button>
                                                  </div>
                                                ) : (
                                                  <span className="text-emerald-700 font-semibold font-sans shrink-0">
                                                    Available
                                                  </span>
                                                )}
                                              </div>
                                              );
                                            })
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })
                                ) : hasInlineBlocks ? (
                                  <div className="space-y-1.5 pt-1 border-t border-orange-200/80">
                                    {inlineBlocksWithFlats.map(({ blk, flatUnits, ownedCount, bW, bH, bL }) => {
                                      const isExpanded = expandedInfoBlockId === blk.id;
                                      const availCount = Math.max(0, flatUnits.length - ownedCount);
                                      return (
                                        <div
                                          key={blk.id}
                                          className="bg-white border border-orange-200 rounded-md overflow-hidden"
                                        >
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setExpandedInfoBlockId((prev) => (prev === blk.id ? null : blk.id))
                                            }
                                            className="w-full flex items-center justify-between gap-2 px-2 py-1.5 text-left hover:bg-orange-50 cursor-pointer"
                                          >
                                            <div className="min-w-0 flex items-start gap-1.5">
                                              {isExpanded ? (
                                                <ChevronDown className="w-3.5 h-3.5 text-orange-700 shrink-0 mt-0.5" />
                                              ) : (
                                                <ChevronRight className="w-3.5 h-3.5 text-orange-700 shrink-0 mt-0.5" />
                                              )}
                                              <div className="min-w-0">
                                                <p className="text-[11px] font-semibold text-slate-900 truncate">
                                                  Block {blk.blockCode}
                                                  {blk.blockName && blk.blockName.toLowerCase() !== `block ${blk.blockCode}`.toLowerCase()
                                                    ? ` — ${blk.blockName}`
                                                    : ''}
                                                </p>
                                                <p className="text-[10px] font-mono text-slate-600">
                                                  {bW}×{bH}×{bL} blk · {blk.floorCount}F + GF ({blk.gfMode}) · Gap {blk.floorGapBlocks} · {blk.unitsPerFloor}/floor · Flat {blk.flatWidth}×{blk.flatLength}×{blk.flatHeight}
                                                  {blk.floor1StartY !== undefined ? ` · F1 Y${blk.floor1StartY}` : ''}
                                                </p>
                                              </div>
                                            </div>
                                            <span
                                              className={`text-[9px] font-semibold px-1.5 py-0.5 rounded border shrink-0 ${
                                                availCount > 0
                                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                                              }`}
                                            >
                                              {availCount > 0 ? `${availCount} Avail` : 'All Owned'}
                                            </span>
                                          </button>

                                          {isExpanded && (
                                            <div className="border-t border-orange-100 divide-y divide-slate-100 max-h-48 overflow-y-auto bg-slate-50/40">
                                              {flatUnits.length === 0 ? (
                                                <p className="px-2.5 py-2 text-[10px] text-slate-500">
                                                  No flats configured for this block (0 rooms/floor).
                                                </p>
                                              ) : (
                                                flatUnits.map((u) => {
                                                  const uVol = computeFlatVolumeBlocks(u.flatWidth, u.flatLength, u.flatHeight);
                                                  const uPrice = resolveBidirectionalPrice({
                                                    mode:
                                                      blk.priceMode ||
                                                      (blk.flatPricePerBlockIon !== undefined ? 'per_block' : 'total'),
                                                    perBlock: blk.flatPricePerBlockIon,
                                                    total: blk.flatTotalPriceIon,
                                                    blockCount: uVol,
                                                  });
                                                  return (
                                                  <div
                                                    key={u.flatNumber}
                                                    className="flex items-center justify-between gap-2 px-2.5 py-1 text-[10px] font-mono"
                                                  >
                                                    <div className="min-w-0">
                                                      <span className="font-bold text-slate-900">{u.flatNumber}</span>{' '}
                                                      <span className="text-slate-500">
                                                        {u.floorNumber === 0 ? 'GF' : `F${u.floorNumber}`} · Y[{u.minY}..{u.maxY}] · {u.flatWidth}×{u.flatLength}×{u.flatHeight}
                                                      </span>
                                                      {uPrice.total !== undefined && (
                                                        <span className="ml-1 text-emerald-700 font-semibold">
                                                          · {uPrice.total.toLocaleString()} ION ({uPrice.perBlock ?? 0}/blk)
                                                        </span>
                                                      )}
                                                    </div>
                                                    {u.ownedPlot ? (
                                                      <span className="text-amber-800 font-semibold truncate">
                                                        {canEdit
                                                          ? `Owned: ${getOwnershipDisplayLabel(u.ownedPlot, citizens)}`
                                                          : 'Owned'}
                                                      </span>
                                                    ) : onClaimAreaFromMap ? (
                                                      <div className="flex items-center gap-1.5 shrink-0">
                                                        <span className="text-emerald-700 font-semibold font-sans">Available</span>
                                                        <button
                                                          type="button"
                                                          onClick={() =>
                                                            onClaimAreaFromMap({
                                                              name: `${complexName} Block ${blk.blockCode} Flat ${u.flatNumber}`.trim(),
                                                              areaCode: item.areaCode || 'MC-02',
                                                              plotType: 'apt_building',
                                                              minX: blk.minX,
                                                              maxX: Math.min(blk.maxX, blk.minX + u.flatWidth - 1),
                                                              yLevel: u.minY,
                                                              maxYLevel: u.maxY,
                                                              minZ: blk.minZ,
                                                              maxZ: Math.min(blk.maxZ, blk.minZ + u.flatLength - 1),
                                                              defaultRateIon: uPrice.perBlock,
                                                              totalPriceIon: uPrice.total,
                                                              priceMode: blk.priceMode,
                                                              buildingName: complexName,
                                                              stackLabel: `${u.floorNumber === 0 ? 'GF' : `Floor ${u.floorNumber}`} · Flat ${u.flatNumber}`,
                                                              housingPrefix: item.housingPrefix,
                                                              plotCode: item.plotCode,
                                                              isPrivateHouse: false,
                                                              apartmentComplexName: complexName,
                                                              blockName: blk.blockCode,
                                                              floorCount: blk.floorCount,
                                                              unitsPerFloor: blk.unitsPerFloor,
                                                              floorGapBlocks: blk.floorGapBlocks,
                                                              flatWidth: u.flatWidth,
                                                              flatLength: u.flatLength,
                                                              flatHeight: u.flatHeight,
                                                              floor1StartY: blk.floor1StartY,
                                                              flatNumber: u.flatNumber,
                                                              claimSource: 'map',
                                                              linkedMapFeatureId: item.id,
                                                              linkedMapFeatureDocId: item.docId,
                                                              linkedMapFeatureName: item.name,
                                                              ownershipType: item.ownershipType || 'private_person',
                                                              ownerBusinessDocId: item.ownerBusinessDocId,
                                                              ownerBusinessName: item.ownerBusinessName,
                                                              ownerGroupLabel: item.ownerGroupLabel,
                                                            })
                                                          }
                                                          className="px-1.5 py-0.5 text-[9px] font-sans font-semibold bg-emerald-700 text-white rounded hover:bg-emerald-800 cursor-pointer"
                                                        >
                                                          Buy / Claim
                                                        </button>
                                                      </div>
                                                    ) : (
                                                      <span className="text-emerald-700 font-semibold font-sans shrink-0">
                                                        Available
                                                      </span>
                                                    )}
                                                  </div>
                                                  );
                                                })
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <>
                                    {(item.floorCount || item.blockHeight) && (
                                      <p className="text-[10px] font-mono text-orange-900">
                                        This Block: {item.blockWidth || Math.abs(item.maxX - item.minX) + 1}×{item.blockLength || Math.abs(item.maxZ - item.minZ) + 1}
                                        {item.blockHeight ? `×${item.blockHeight}H` : ''} blk
                                        {item.floorCount ? ` · ${item.floorCount}F` : ''}
                                        {item.unitsPerFloor ? ` · ${item.unitsPerFloor}/floor` : ''}
                                        {item.floorGapBlocks !== undefined ? ` · Gap ${item.floorGapBlocks}` : ''}
                                      </p>
                                    )}
                                    {complexGroup && complexGroup.blocks.length > 0 && (
                                      <div className="space-y-1 pt-1 border-t border-orange-200/80">
                                        <p className="text-[10px] font-semibold text-orange-950">
                                          Blocks ({complexGroup.totalBlocks}) · Area {complexGroup.totalFootprintArea} blk²
                                        </p>
                                        <div className="flex flex-wrap gap-1">
                                          {complexGroup.blocks.map((blk) => (
                                            <button
                                              key={blk.key}
                                              type="button"
                                              onClick={() => focusBox(blk.minX, blk.maxX, blk.minZ, blk.maxZ)}
                                              className="px-1.5 py-0.5 text-[10px] font-mono bg-white border border-orange-300 rounded hover:bg-orange-100 cursor-pointer"
                                            >
                                              {blk.plotCode ? `${blk.plotCode} · ` : ''}{blk.blockName} ({blk.floorCount}F/{blk.totalFlats}u)
                                            </button>
                                          ))}
                                        </div>
                                      </div>
                                    )}
                                    {generatedFlats.length > 0 && (
                                      <div className="pt-1 border-t border-orange-200/80 space-y-1">
                                        <button
                                          type="button"
                                          onClick={() => setShowInspectorFlats((v) => !v)}
                                          className="w-full flex items-center justify-between text-[10px] font-semibold text-orange-950 bg-white border border-orange-200 rounded px-2 py-1 hover:bg-orange-100/70 cursor-pointer"
                                        >
                                          <span>
                                            Auto-Generated Floors &amp; Flats ({generatedFlats.filter((f) => f.ownedPlot).length}/{generatedFlats.length} Owned)
                                          </span>
                                          <span>{showInspectorFlats ? 'Hide' : 'View / Buy'}</span>
                                        </button>
                                        {showInspectorFlats && (
                                          <div className="max-h-44 overflow-y-auto bg-white border border-orange-200 rounded divide-y divide-slate-100">
                                            {generatedFlats.map((u) => {
                                              const uVol = computeFlatVolumeBlocks(u.flatWidth, u.flatLength, u.flatHeight);
                                              const itemVol = computeBoxBlockCount(
                                                item.minX,
                                                item.maxX,
                                                item.minY,
                                                item.maxY,
                                                item.minZ,
                                                item.maxZ
                                              );
                                              const itemPrice = resolveBidirectionalPrice({
                                                mode:
                                                  item.priceMode ||
                                                  (item.pricePerBlockIon !== undefined ? 'per_block' : 'total'),
                                                perBlock: item.pricePerBlockIon,
                                                total: item.claimPriceIon,
                                                blockCount: itemVol,
                                              });
                                              const unitPerBlock = itemPrice.perBlock;
                                              const unitTotal =
                                                unitPerBlock !== undefined
                                                  ? roundIonPrice(unitPerBlock * uVol)
                                                  : undefined;
                                              return (
                                              <div
                                                key={u.flatNumber}
                                                className="flex items-center justify-between gap-2 px-2 py-1 text-[10px] font-mono"
                                              >
                                                <div className="min-w-0">
                                                  <span className="font-bold text-slate-900">Flat {u.flatNumber}</span>{' '}
                                                  <span className="text-slate-500">F{u.floorNumber} · Y[{u.minY}..{u.maxY}]</span>
                                                  {unitTotal !== undefined && (
                                                    <span className="ml-1 text-emerald-700 font-semibold">
                                                      · {unitTotal.toLocaleString()} ION ({unitPerBlock ?? 0}/blk)
                                                    </span>
                                                  )}
                                                </div>
                                                {u.ownedPlot ? (
                                                  <span className="text-amber-800 font-semibold truncate">
                                                    {canEdit
                                                      ? `Owned: ${getOwnershipDisplayLabel(u.ownedPlot, citizens)}`
                                                      : 'Owned'}
                                                  </span>
                                                ) : onClaimAreaFromMap ? (
                                                  <button
                                                    type="button"
                                                    onClick={() =>
                                                      onClaimAreaFromMap({
                                                        name: `${complexName} ${item.blockName || ''} Flat ${u.flatNumber}`.trim(),
                                                        areaCode: item.areaCode || 'MC-02',
                                                        plotType: 'apt_building',
                                                        minX: item.minX,
                                                        maxX: Math.min(item.maxX, item.minX + u.flatWidth - 1),
                                                        yLevel: u.minY,
                                                        maxYLevel: u.maxY,
                                                        minZ: item.minZ,
                                                        maxZ: Math.min(item.maxZ, item.minZ + u.flatLength - 1),
                                                        defaultRateIon: unitPerBlock,
                                                        totalPriceIon: unitTotal,
                                                        priceMode: item.priceMode || (unitPerBlock !== undefined ? 'per_block' : undefined),
                                                        buildingName: complexName,
                                                        stackLabel: `Floor ${u.floorNumber} · Flat ${u.flatNumber}`,
                                                        housingPrefix: item.housingPrefix,
                                                        plotCode: item.plotCode,
                                                        isPrivateHouse: false,
                                                        apartmentComplexName: complexName,
                                                        blockName: item.blockName,
                                                        floorCount: item.floorCount,
                                                        unitsPerFloor: item.unitsPerFloor,
                                                        floorGapBlocks: item.floorGapBlocks,
                                                        flatWidth: u.flatWidth,
                                                        flatLength: u.flatLength,
                                                        flatHeight: u.flatHeight,
                                                        floor1StartY: item.floor1StartY,
                                                        flatNumber: u.flatNumber,
                                                        claimSource: 'map',
                                                        linkedMapFeatureId: item.id,
                                                        linkedMapFeatureDocId: item.docId,
                                                        linkedMapFeatureName: item.name,
                                                        ownershipType: item.ownershipType || 'private_person',
                                                        ownerBusinessDocId: item.ownerBusinessDocId,
                                                        ownerBusinessName: item.ownerBusinessName,
                                                        ownerGroupLabel: item.ownerGroupLabel,
                                                      })
                                                    }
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
                                        )}
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })()}

                    {(selected.item.chainGroup || (selected.item.menuItems && selected.item.menuItems.length > 0)) && (
                      <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-2.5">
                        {selected.item.chainGroup && (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-indigo-900 bg-indigo-50 border border-indigo-200 rounded px-2 py-0.5">
                              Chain / Group: {selected.item.chainGroup}
                            </span>
                            {(() => {
                              const count = mapFeatures.filter(
                                (m) =>
                                  (m.chainGroup || '').trim().toLowerCase() ===
                                  selected.item.chainGroup!.trim().toLowerCase()
                              ).length;
                              return count > 1 ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setChainFilter(selected.item.chainGroup!);
                                    notify(`Showing all ${count} locations of ${selected.item.chainGroup}`, 'info');
                                  }}
                                  className="text-[11px] font-semibold text-indigo-700 hover:underline cursor-pointer"
                                >
                                  View all {count} locations
                                </button>
                              ) : null;
                            })()}
                          </div>
                        )}
                        {selected.item.menuItems && selected.item.menuItems.length > 0 && (() => {
                          const publicGroupedMenu = groupMenuItemsByCategoryAndSubGroup(
                            selected.item.menuItems
                          );
                          const renderPublicItemRow = (mi: StoreMenuItem) => (
                            <div
                              key={mi.id}
                              className="flex items-start justify-between gap-2 px-2.5 py-1.5 text-[11px] bg-white"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className={`font-semibold ${mi.available ? 'text-slate-900' : 'text-slate-400 line-through'}`}>
                                    {mi.name}
                                  </p>
                                  {mi.sizeOption && (
                                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                      {mi.sizeOption}
                                    </span>
                                  )}
                                </div>
                                {mi.description && (
                                  <p className="text-[10px] text-slate-500">{mi.description}</p>
                                )}
                              </div>
                              <div className="text-right shrink-0">
                                <span className="font-mono font-semibold text-emerald-700">
                                  {[
                                    mi.priceEmr !== undefined ? `${formatPriceValue(mi.priceEmr)} EMR` : '',
                                    mi.priceIon !== undefined ? `${formatPriceValue(mi.priceIon)} ION` : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ') || 'Ask'}
                                </span>
                                {!mi.available && (
                                  <p className="text-[9px] font-semibold text-rose-600">Sold Out</p>
                                )}
                              </div>
                            </div>
                          );

                          return (
                            <div className="space-y-1.5">
                              <p className="text-[11px] font-semibold text-slate-900">
                                Menu / Items Available ({selected.item.menuItems.length})
                              </p>
                              <div className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5">
                                {publicGroupedMenu.map((catGroup) => {
                                  const isCatOpen = openPublicMenuCats[catGroup.category] !== false;
                                  return (
                                    <div
                                      key={catGroup.category}
                                      className="border border-slate-200 rounded-md overflow-hidden bg-white"
                                    >
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setOpenPublicMenuCats((prev) => ({
                                            ...prev,
                                            [catGroup.category]: !isCatOpen,
                                          }))
                                        }
                                        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 bg-slate-100/80 hover:bg-slate-100 text-left cursor-pointer"
                                      >
                                        <span className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-900">
                                          {isCatOpen ? (
                                            <ChevronDown className="w-3.5 h-3.5 text-slate-600" />
                                          ) : (
                                            <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
                                          )}
                                          <span>{catGroup.category}</span>
                                        </span>
                                        <span className="font-mono text-[10px] text-slate-500">
                                          {catGroup.count}
                                        </span>
                                      </button>
                                      {isCatOpen && (
                                        <div className="p-1.5 space-y-1.5 bg-slate-50/50">
                                          {catGroup.subGroups.map((sub) => {
                                            if (!sub.subGroup) {
                                              return (
                                                <div
                                                  key={sub.key}
                                                  className="divide-y divide-slate-100 border border-slate-100 rounded overflow-hidden"
                                                >
                                                  {sub.items.map(renderPublicItemRow)}
                                                </div>
                                              );
                                            }
                                            const isSubOpen = openPublicMenuSubs[sub.key] !== false;
                                            return (
                                              <div
                                                key={sub.key}
                                                className="border border-slate-200 rounded overflow-hidden bg-white"
                                              >
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setOpenPublicMenuSubs((prev) => ({
                                                      ...prev,
                                                      [sub.key]: !isSubOpen,
                                                    }))
                                                  }
                                                  className="w-full flex items-center justify-between gap-2 px-2 py-1 bg-slate-50 hover:bg-slate-100 text-left cursor-pointer"
                                                >
                                                  <span className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-slate-700">
                                                    {isSubOpen ? (
                                                      <ChevronDown className="w-3 h-3 text-slate-500" />
                                                    ) : (
                                                      <ChevronRight className="w-3 h-3 text-slate-500" />
                                                    )}
                                                    <span>{sub.subGroup}</span>
                                                  </span>
                                                  <span className="font-mono text-[10px] text-slate-400">
                                                    {sub.items.length}
                                                  </span>
                                                </button>
                                                {isSubOpen && (
                                                  <div className="divide-y divide-slate-100">
                                                    {sub.items.map(renderPublicItemRow)}
                                                  </div>
                                                )}
                                              </div>
                                            );
                                          })}
                                        </div>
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
                      <p>
                        From ({selected.item.minX}, {selected.item.minY}, {selected.item.minZ}) → To (
                        {selected.item.maxX}, {selected.item.maxY}, {selected.item.maxZ})
                      </p>
                      {(selected.item.claimPriceIon !== undefined ||
                        selected.item.pricePerBlockIon !== undefined) &&
                        (() => {
                          const sBlocks = computeBoxBlockCount(
                            selected.item.minX,
                            selected.item.maxX,
                            selected.item.minY,
                            selected.item.maxY,
                            selected.item.minZ,
                            selected.item.maxZ
                          );
                          const sp = resolveBidirectionalPrice({
                            mode:
                              selected.item.priceMode ||
                              (selected.item.pricePerBlockIon !== undefined
                                ? 'per_block'
                                : 'total'),
                            perBlock: selected.item.pricePerBlockIon,
                            total: selected.item.claimPriceIon,
                            blockCount: sBlocks,
                          });
                          return (
                            <p className="text-emerald-700 font-semibold">
                              Claim Price: {(sp.total ?? 0).toLocaleString()} ION{' '}
                              <span className="font-normal text-emerald-800">
                                ({sp.perBlock ?? 0} ION/blk · {sBlocks.toLocaleString()} blk)
                              </span>
                            </p>
                          );
                        })()}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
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
                        (selected.item.kind.startsWith('ready_') ||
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
                              const vol = computeBoxBlockCount(
                                item.minX,
                                item.maxX,
                                item.minY,
                                item.maxY,
                                item.minZ,
                                item.maxZ
                              );
                              const resolvedItemPrice = resolveBidirectionalPrice({
                                mode:
                                  item.priceMode ||
                                  (item.pricePerBlockIon !== undefined ? 'per_block' : 'total'),
                                perBlock: item.pricePerBlockIon,
                                total: item.claimPriceIon,
                                blockCount: vol,
                              });
                              onClaimAreaFromMap({
                                name: item.plotCode ? `${item.plotCode} — ${item.name}` : item.name,
                                areaCode: item.areaCode || 'MC-01',
                                plotType:
                                  item.kind === 'ready_house_plot' || item.isPrivateHouse
                                    ? 'house'
                                    : item.kind === 'ready_apt_building_plot' || item.kind === 'apartment' || item.apartmentComplexName
                                    ? 'apt_building'
                                    : item.kind === 'ready_office_plot' || item.kind === 'office_building'
                                    ? 'office'
                                    : item.kind === 'bank'
                                    ? 'bank'
                                    : item.kind === 'ready_commercial_plot'
                                    ? 'commercial'
                                    : item.kind === 'claimable_port'
                                    ? 'port'
                                    : 'general',
                                minX: item.minX,
                                maxX: item.maxX,
                                yLevel: item.minY,
                                maxYLevel: item.maxY,
                                minZ: item.minZ,
                                maxZ: item.maxZ,
                                defaultRateIon: resolvedItemPrice.perBlock,
                                totalPriceIon: resolvedItemPrice.total,
                                priceMode: item.priceMode,
                                districtName: item.districtName,
                                sectionName: item.sectionName,
                                roadName: item.roadName,
                                streetAddress: item.streetAddress,
                                buildingName: item.apartmentComplexName || item.buildingOrComplex,
                                stackLabel: item.floorOrUnit,
                                housingPrefix: item.housingPrefix,
                                plotCode: item.plotCode,
                                isPrivateHouse: item.isPrivateHouse,
                                apartmentComplexName: item.apartmentComplexName || (item.kind === 'apartment' ? item.name : undefined),
                                blockName: item.blockName,
                                floorCount: item.floorCount,
                                unitsPerFloor: item.unitsPerFloor,
                                floorGapBlocks: item.floorGapBlocks,
                                flatWidth: item.flatWidth,
                                flatLength: item.flatLength,
                                flatHeight: item.flatHeight,
                                floor1StartY: item.floor1StartY,
                                claimSource: 'map',
                                linkedMapFeatureId: item.id,
                                linkedMapFeatureDocId: item.docId,
                                linkedMapFeatureName: item.name,
                                ownershipType: item.ownershipType,
                                ownerBusinessDocId: item.ownerBusinessDocId || item.merchantDocId,
                                ownerBusinessName: item.ownerBusinessName,
                                ownerGroupLabel: item.ownerGroupLabel,
                              });
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>
                              {selected.item.apartmentComplexName
                                ? 'Claim / Block Ownership'
                                : 'Claim Plot Here'}
                            </span>
                          </button>
                        )}
                    </div>

                    {/* Section Sub-Parcel Claiming (e.g. MC03-001) */}
                    {selected.item.kind === 'section' && onClaimAreaFromMap && (
                      <div className="border-t border-slate-200 pt-2.5 space-y-2">
                        <p className="text-xs font-bold text-cyan-950">
                          Section {selected.item.name} · Claim Commercial / Office Bits
                        </p>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(
                            [
                              { label: '+ Shop Bit', pt: 'shop', cat: 'shop', cls: 'text-rose-900 bg-rose-50 border-rose-200' },
                              { label: '+ Bank Bit', pt: 'bank', cat: 'bank', cls: 'text-emerald-900 bg-emerald-50 border-emerald-200' },
                              { label: '+ Agent Bit', pt: 'agent', cat: 'commercial', cls: 'text-fuchsia-900 bg-fuchsia-50 border-fuchsia-200' },
                              { label: '+ Office / Complex', pt: 'office', cat: 'office', cls: 'text-sky-900 bg-sky-50 border-sky-200' },
                            ] as const
                          ).map((btn) => (
                            <button
                              key={btn.label}
                              type="button"
                              onClick={() => {
                                const sec = selected.item as MapFeature;
                                const secW = Math.abs(sec.maxX - sec.minX) + 1;
                                const secL = Math.abs(sec.maxZ - sec.minZ) + 1;
                                onClaimAreaFromMap({
                                  name: `${sec.name} — ${btn.pt.toUpperCase()} Lot`,
                                  areaCode: sec.areaCode || 'MC-01',
                                  plotType: btn.pt,
                                  addressCategory: btn.cat,
                                  minX: sec.minX,
                                  maxX: Math.min(sec.maxX, sec.minX + Math.min(9, secW - 1)),
                                  yLevel: sec.minY,
                                  maxYLevel: sec.maxY,
                                  minZ: sec.minZ,
                                  maxZ: Math.min(sec.maxZ, sec.minZ + Math.min(9, secL - 1)),
                                  districtName: sec.districtName,
                                  sectionName: sec.name,
                                  roadName: sec.roadName,
                                  claimSource: 'map',
                                  linkedMapFeatureId: sec.id,
                                  linkedMapFeatureDocId: sec.docId,
                                  linkedMapFeatureName: sec.name,
                                });
                              }}
                              className={`px-2 py-1.5 text-[11px] font-semibold border rounded cursor-pointer text-left ${btn.cls}`}
                            >
                              {btn.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Quick pre-cut plot creation inside Housing Areas / Residence Sections */}
                    {(selected.item.kind === 'housing_area' || selected.item.kind === 'section') && canEdit && (
                      <div className="border-t border-slate-200 pt-2.5 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            const sec = selected.item as MapFeature;
                            const pref = (sec.housingPrefix || 'P').toUpperCase();
                            openNewFeatureForm('ready_house_plot', {
                              areaCode: sec.areaCode || 'MC-02',
                            });
                            setFSectionName(sec.name);
                            setFDistrictName(sec.districtName || '');
                            setFHousingPrefix(pref);
                            setFIsPrivateHouse(true);
                            setFIsClaimed('unclaimed');
                            setFMinX(String(sec.minX));
                            setFMaxX(String(Math.min(sec.maxX, sec.minX + 10)));
                            setFMinZ(String(sec.minZ));
                            setFMaxZ(String(Math.min(sec.maxZ, sec.minZ + 10)));
                          }}
                          className="px-2 py-1 text-[11px] font-semibold text-green-900 bg-green-50 border border-green-300 rounded hover:bg-green-100 cursor-pointer"
                        >
                          + Pre-Cut House Plot ({(selected.item.housingPrefix || 'P').toUpperCase()}01...)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const sec = selected.item as MapFeature;
                            const pref = (sec.housingPrefix || 'P').toUpperCase();
                            openNewFeatureForm('ready_apt_building_plot', {
                              areaCode: sec.areaCode || 'MC-02',
                            });
                            setFSectionName(sec.name);
                            setFDistrictName(sec.districtName || '');
                            setFHousingPrefix(pref);
                            setFIsPrivateHouse(false);
                            setFMinX(String(sec.minX));
                            setFMaxX(String(Math.min(sec.maxX, sec.minX + 14)));
                            setFMinZ(String(sec.minZ));
                            setFMaxZ(String(Math.min(sec.maxZ, sec.minZ + 14)));
                          }}
                          className="px-2 py-1 text-[11px] font-semibold text-orange-900 bg-orange-50 border border-orange-300 rounded hover:bg-orange-100 cursor-pointer"
                        >
                          + Apt Block Plot
                        </button>
                      </div>
                    )}

                    {(canEdit || isOwnedStoreFeature(selected.item)) && (
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => openEditFeatureForm(selected.item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>{!canEdit ? 'Manage Listing' : 'Edit / Manage Listing'}</span>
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
                          <span className="inline-block px-2 py-0.5 text-[10px] font-semibold rounded border bg-amber-50 text-amber-900 border-amber-300">
                            {selected.item.isClaimed === false ? 'Unclaimed Plot' : 'Claimed Plot'}
                          </span>
                          {selected.item.isPrivateHouse !== undefined && (
                            <span
                              className={`inline-block px-2 py-0.5 text-[10px] font-semibold rounded border ${
                                selected.item.isPrivateHouse
                                  ? 'bg-green-50 text-green-900 border-green-300'
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                              }`}
                            >
                              {selected.item.isPrivateHouse ? 'Private House' : 'Not Private House'}
                            </span>
                          )}
                          <span
                            className={`inline-block px-2 py-0.5 text-[10px] font-semibold rounded border ${
                              OWNERSHIP_KIND_BADGE_CLASSES[resolvePlotOwnershipKind(selected.item)]
                            }`}
                          >
                            {OWNERSHIP_KIND_LABELS[resolvePlotOwnershipKind(selected.item)]}
                          </span>
                        </div>
                        <h3 className="text-sm font-bold text-slate-900 mt-1.5">
                          {selected.item.apartmentComplexName
                            ? `${selected.item.apartmentComplexName}${selected.item.blockName ? ` · ${selected.item.blockName}` : ''}`
                            : selected.item.plotCode
                            ? `${selected.item.plotCode} — ${selected.item.name}`
                            : selected.item.name}
                        </h3>
                        <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                          {selected.item.docId} ·{' '}
                          {!canEdit &&
                          selected.item.apartmentComplexName &&
                          resolvePlotOwnershipKind(selected.item) === 'private_person'
                            ? 'Owned'
                            : `Owner ${getOwnershipDisplayLabel(selected.item, citizens)}`}{' '}
                          · {selected.item.areaCode}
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
                    {selected.item.apartmentComplexName && (
                      <div className="bg-orange-50/70 border border-orange-200 rounded-lg px-2.5 py-2 text-[11px] text-orange-950 space-y-0.5">
                        <p className="font-semibold">
                          Public Land: {selected.item.apartmentComplexName}
                          {selected.item.blockName ? ` · ${selected.item.blockName}` : ''}
                        </p>
                        <p className="text-[10px] text-orange-900">
                          Flat numbers are stored in land ownership records only (not public land).
                        </p>
                        <p className="text-[10px] font-mono">
                          Block: {selected.item.blockWidth || Math.abs(selected.item.maxX - selected.item.minX) + 1}×
                          {selected.item.blockLength || Math.abs(selected.item.maxZ - selected.item.minZ) + 1}
                          {selected.item.blockHeight ? `×${selected.item.blockHeight}H` : ''} blk
                          {selected.item.floorCount ? ` · ${selected.item.floorCount}F` : ''}
                          {selected.item.unitsPerFloor ? ` · ${selected.item.unitsPerFloor}/floor` : ''}
                          {selected.item.floorGapBlocks !== undefined ? ` · Gap ${selected.item.floorGapBlocks}` : ''}
                        </p>
                      </div>
                    )}
                    <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs font-mono tabular-nums space-y-1">
                      <p>
                        ({selected.item.minX}, {selected.item.minY}, {selected.item.minZ}) → (
                        {selected.item.maxX}, {selected.item.maxY}, {selected.item.maxZ})
                      </p>
                      <p>Rate Valuation: {selected.item.totalIon.toLocaleString()} ION</p>
                      <p>Status: {selected.item.approvalStatus}</p>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-4 text-xs text-slate-600">
                Click any store, bank, district, section, road, apartment, or plot on the map or directory below to inspect coordinates &amp; PIN codes.
              </div>
            )}

            {/* Quick Cloud Terrain Layers Card */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Cloud className="w-4 h-4 text-emerald-700" />
                  <span>Cloud Map Terrain ({galleryTerrain.length})</span>
                </p>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => setShowTerrainUploader(true)}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded cursor-pointer"
                  >
                    <Upload className="w-3 h-3" />
                    <span>Upload</span>
                  </button>
                )}
              </div>
              {galleryTerrain.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  No cloud terrain layers uploaded yet.{' '}
                  {canEdit
                    ? 'Click Upload Map Terrain above to add your world map.'
                    : 'Admins can upload overhead terrain from the map or Admin Panel.'}
                </p>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
                  {galleryTerrain.map((layer: GalleryTerrainItem) => (
                    <button
                      key={layer.id}
                      type="button"
                      onClick={() => focusBox(layer.minX, layer.maxX, layer.minZ, layer.maxZ)}
                      className="w-full text-left flex items-center gap-2.5 p-2 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 cursor-pointer"
                    >
                      <img
                        src={layer.imageUrl}
                        alt={layer.title}
                        className="w-9 h-9 rounded object-cover border border-slate-300 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-900 truncate flex items-center gap-1.5">
                          <span>{layer.title}</span>
                          {layer.visible === false && <EyeOff className="w-3 h-3 text-slate-400" />}
                          {layer.visible !== false && <Eye className="w-3 h-3 text-emerald-700" />}
                        </p>
                        <p className="text-[10px] font-mono text-slate-500 truncate tabular-nums">
                          X {layer.minX}..{layer.maxX}, Z {layer.minZ}..{layer.maxZ}
                          {layer.mapScale ? ` · ${layer.mapScale}` : ''}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Places & Store Finder Directory */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-900">Places, Store Finder &amp; Plots</p>
                <span className="text-[10px] font-mono text-slate-500">
                  {highways.length} HW · {merchants.length} Merchants
                </span>
              </div>

              <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-lg text-[11px]">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'stores', label: 'Shops, Banks & Offices' },
                    { id: 'districts', label: 'Districts' },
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
                      return mf.kind === 'district' || mf.kind === 'section' || mf.kind === 'city_boundary';
                    if (directoryTab === 'roads') return mf.kind === 'road' || mf.kind === 'highway';
                    if (directoryTab === 'housing')
                      return (
                        mf.kind === 'housing_area' ||
                        mf.kind === 'apartment' ||
                        mf.kind === 'office_building' ||
                        mf.kind === 'address' ||
                        mf.kind.startsWith('ready_')
                      );
                    return true;
                  })
                  .map((mf) => {
                    const m = MAP_KIND_META[mf.kind] || MAP_KIND_META.no_info;
                    const Icon = kindIcon(mf.kind);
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
                          <p className="text-[10px] font-mono text-slate-500 tabular-nums mt-0.5">
                            PIN {mf.pinCode || deriveBoxPinInfo(mf.minX, mf.maxX, mf.minZ, mf.maxZ).primaryPin} · ({mf.minX},{mf.minZ}) → ({mf.maxX},{mf.maxZ})
                          </p>
                        </div>
                        <span className={`px-1.5 py-0.5 text-[10px] font-medium rounded border shrink-0 ${m.badgeClass}`}>
                          {m.shortLabel}
                        </span>
                      </button>
                    );
                  })}

                {(directoryTab === 'stores' || directoryTab === 'all') &&
                  branches
                    .filter((br) => {
                      const bCode = br.branchCode || br.docId;
                      return !mapFeatures.some((mf) => mf.kind === 'bank' && mf.branchCode === bCode);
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
                              {bCode} · Bank Branch · {br.areaCode || 'Registry'}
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
                              Pin Bank
                            </button>
                          ) : (
                            <span className="text-[10px] text-slate-400 shrink-0">Unpinned</span>
                          )}
                        </div>
                      );
                    })}

                {(directoryTab === 'all' || directoryTab === 'housing') &&
                  filteredPlots.map((pl) => (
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
                        <p className="text-[10px] font-mono text-slate-500 tabular-nums mt-0.5">
                          PIN {pl.pinCode || deriveBoxPinInfo(pl.minX, pl.maxX, pl.minZ, pl.maxZ).primaryPin} · ({pl.minX},{pl.minZ})
                          {canEdit || !pl.apartmentComplexName || resolvePlotOwnershipKind(pl) !== 'private_person'
                            ? ` · ${pl.citizenDocId}`
                            : ' · Owned'}
                        </p>
                      </div>
                      <span className="px-1.5 py-0.5 text-[10px] font-medium rounded border bg-amber-50 text-amber-900 border-amber-300 shrink-0">
                        Plot
                      </span>
                    </button>
                  ))}

                {filteredFeatures.length === 0 && filteredPlots.length === 0 && (
                  <p className="text-xs text-slate-500 py-4 text-center">
                    No mapped places or plots match your current filter.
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
