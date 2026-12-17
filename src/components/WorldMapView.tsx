import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Anchor,
  Building2,
  Camera,
  Check,
  Compass,
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  Flag,
  HelpCircle,
  Landmark,
  Layers,
  Map as MapIcon,
  Maximize2,
  Navigation,
  Pencil,
  Plus,
  Route,
  Search,
  Shield,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import { generateDocId } from '../lib/currency';
import {
  computeOverheadCameraPlan,
  deleteMapOverlay,
  loadMapOverlays,
  MapOverlayImage,
  saveMapOverlay,
} from '../lib/mapStorage';
import { MapFeature, MapFeatureKind, MapPoint3D, Plot } from '../types/civic';
import { McworldParseResult, parseMcworldOrZipFile } from '../lib/mcworldParser';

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
    label: 'City / District Boundary',
    shortLabel: 'City Bound',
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
};

function kindIcon(kind: MapFeatureKind) {
  switch (kind) {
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

function parsePointsText(raw: string): MapPoint3D[] {
  const segments = raw
    .split(/[;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const pts: MapPoint3D[] = [];
  for (const seg of segments) {
    const nums = seg.match(/-?\d+(?:\.\d+)?/g);
    if (nums && nums.length >= 2) {
      if (nums.length >= 3) {
        pts.push({
          x: Math.round(Number(nums[0])),
          y: Math.round(Number(nums[1])),
          z: Math.round(Number(nums[2])),
        });
      } else {
        pts.push({
          x: Math.round(Number(nums[0])),
          y: 64,
          z: Math.round(Number(nums[1])),
        });
      }
    }
  }
  return pts.slice(0, 60);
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
  minZ: number;
  maxZ: number;
  defaultRateIon?: number;
}

export interface WorldMapViewProps {
  canEdit?: boolean;
  embedded?: boolean;
  selectedPlotId?: string | null;
  onSelectPlot?: (plot: Plot) => void;
  onClaimAreaFromMap?: (seed: MapClaimSeed) => void;
}

export function WorldMapView({
  canEdit = false,
  embedded = false,
  selectedPlotId,
  onSelectPlot,
  onClaimAreaFromMap,
}: WorldMapViewProps) {
  const { mapFeatures, plots, territories, highways, upsertDoc, removeDoc, operatorSession, notify } =
    useCivic();

  const [overlays, setOverlays] = useState<MapOverlayImage[]>([]);
  const [selected, setSelected] = useState<SelectedItem>(null);
  const [mcworldPreviewMeta, setMcworldPreviewMeta] = useState<McworldParseResult | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<MapFeatureKind | 'ALL'>('ALL');
  const [showFeaturesLayer, setShowFeaturesLayer] = useState(true);
  const [showPlotsLayer, setShowPlotsLayer] = useState(true);
  const [showOverlaysLayer, setShowOverlaysLayer] = useState(true);
  const [showGrid, setShowGrid] = useState(true);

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

  // Add / Edit Map Feature form
  const [showEditor, setShowEditor] = useState(false);
  const [editingFeatureId, setEditingFeatureId] = useState<string | null>(null);
  const [quickCoordPaste, setQuickCoordPaste] = useState('');
  const [fKind, setFKind] = useState<MapFeatureKind>('highway');
  const [fName, setFName] = useState('');
  const [fAreaCode, setFAreaCode] = useState('MC-01');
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

  // Upload Map Copy modal/drawer state
  const [showUploadPanel, setShowUploadPanel] = useState<'none' | 'screenshot' | 'worldfile'>(
    'none'
  );
  const [shotLabel, setShotLabel] = useState('Central District Overhead');
  const [shotMinX, setShotMinX] = useState('-128');
  const [shotMaxX, setShotMaxX] = useState('128');
  const [shotMinZ, setShotMinZ] = useState('-128');
  const [shotMaxZ, setShotMaxZ] = useState('128');
  const [shotTallestY, setShotTallestY] = useState('140');
  const [shotFov, setShotFov] = useState('30');
  const [shotBusy, setShotBusy] = useState(false);
  const [worldfileImportPreview, setWorldfileImportPreview] = useState<
    Omit<MapFeature, 'id'>[]
  >([]);
  const [worldfileSummary, setWorldfileSummary] = useState<string>('');
  const [worldfileBusy, setWorldfileBusy] = useState(false);

  useEffect(() => {
    void loadMapOverlays().then((list) => setOverlays(list));
  }, []);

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

  const filteredFeatures = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mapFeatures.filter((mf) => {
      if (kindFilter !== 'ALL' && mf.kind !== kindFilter) return false;
      if (!q) return true;
      return (
        mf.name.toLowerCase().includes(q) ||
        mf.docId.toLowerCase().includes(q) ||
        (mf.areaCode || '').toLowerCase().includes(q) ||
        (mf.ownerCitizenDocId || '').toLowerCase().includes(q) ||
        (mf.notes || '').toLowerCase().includes(q)
      );
    });
  }, [mapFeatures, kindFilter, searchQuery]);

  const filteredPlots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return plots.filter((pl) => {
      if (kindFilter !== 'ALL' && kindFilter !== 'taken_plot') return false;
      if (!q) return true;
      return (
        pl.name.toLowerCase().includes(q) ||
        pl.docId.toLowerCase().includes(q) ||
        pl.citizenDocId.toLowerCase().includes(q) ||
        pl.areaCode.toLowerCase().includes(q)
      );
    });
  }, [plots, kindFilter, searchQuery]);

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

  const cameraPlan = useMemo(
    () =>
      computeOverheadCameraPlan(
        Number(shotMinX) || -128,
        Number(shotMaxX) || 128,
        Number(shotMinZ) || -128,
        Number(shotMaxZ) || 128,
        Number(shotTallestY) || 140,
        Number(shotFov) || 30
      ),
    [shotMinX, shotMaxX, shotMinZ, shotMaxZ, shotTallestY, shotFov]
  );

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

  const openNewFeatureForm = (presetKind: MapFeatureKind = 'highway') => {
    setEditingFeatureId(null);
    setFKind(presetKind);
    setFName('');
    setFAreaCode(territories.find((t) => t.kind === 'city')?.fullCode || 'MC-01');
    setFStatus(presetKind === 'ready_to_claim_plot' || presetKind === 'claimable_port' ? 'Claimable' : 'Mapped');
    setFOwnerCz('');
    setFPriceIon('');
    setFMinX('10');
    setFMaxX('15');
    setFMinY('30');
    setFMaxY('80');
    setFMinZ('10');
    setFMaxZ('20');
    setFPointsText('');
    setFNotes('');
    setQuickCoordPaste('');
    setShowEditor(true);
  };

  const openEditFeatureForm = (mf: MapFeature) => {
    setEditingFeatureId(mf.id);
    setFKind(mf.kind);
    setFName(mf.name);
    setFAreaCode(mf.areaCode || 'MC-01');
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

  const handleSaveFeature = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fName.trim()) {
      notify('Enter a name for this map feature or zone.', 'error');
      return;
    }
    setSavingFeature(true);
    try {
      const existing = editingFeatureId
        ? mapFeatures.find((m) => m.id === editingFeatureId)
        : undefined;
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
      const pts = parsePointsText(fPointsText);
      const docId = existing?.docId || generateDocId('MAP', 'GEO');
      const recId = existing?.id || `map_${Date.now()}`;
      const priceVal = fPriceIon.trim() ? Math.max(0, Number(fPriceIon) || 0) : undefined;

      const payload: Record<string, unknown> = {
        docId,
        kind: fKind,
        name: fName.trim().slice(0, 120),
        areaCode: fAreaCode.trim().slice(0, 40) || undefined,
        status: fStatus.trim().slice(0, 40) || undefined,
        ownerCitizenDocId: fOwnerCz.trim().slice(0, 40) || undefined,
        claimPriceIon: priceVal,
        minX,
        maxX,
        minY,
        maxY,
        minZ,
        maxZ,
        points: pts.length > 0 ? pts : undefined,
        notes: fNotes.trim().slice(0, 320) || undefined,
        madeByMark: operatorSession?.officialMark || 'GOV-MAPPER',
        approvedByMark: operatorSession?.officialMark || 'GOV-MAPPER',
      };

      await upsertDoc('mapFeatures', recId, payload, !existing);
      notify(
        existing ? `Updated map zone ${docId}` : `Saved map zone ${fName.trim()} (${docId})`,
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
    await removeDoc('mapFeatures', mf.id);
    if (selected?.source === 'feature' && selected.item.id === mf.id) {
      setSelected(null);
    }
    notify(`Removed map feature ${mf.docId}`, 'info');
  };

  const handleScreenshotUpload = async (file: File | null) => {
    if (!file) return;
    setShotBusy(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error || new Error('Failed to read image file'));
        reader.readAsDataURL(file);
      });
      const overlay: MapOverlayImage = {
        id: `ov_${Date.now()}`,
        label: shotLabel.trim() || file.name.replace(/\.[^.]+$/, ''),
        imageDataUrl: dataUrl,
        minX: cameraPlan.minX,
        maxX: cameraPlan.maxX,
        minZ: cameraPlan.minZ,
        maxZ: cameraPlan.maxZ,
        tallestY: cameraPlan.tallestY,
        recommendedCameraY: cameraPlan.recommendedCameraY,
        fovUsed: cameraPlan.fovDeg,
        opacity: 0.72,
        visible: true,
        createdAt: new Date().toISOString(),
      };
      await saveMapOverlay(overlay);
      setOverlays((prev) => [overlay, ...prev]);
      setShowOverlaysLayer(true);
      setShowUploadPanel('none');
      focusBox(overlay.minX, overlay.maxX, overlay.minZ, overlay.maxZ);
      notify(`Overhead map copy "${overlay.label}" aligned to (${overlay.minX}, ${overlay.minZ}) → (${overlay.maxX}, ${overlay.maxZ})`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Screenshot upload failed', 'error');
    } finally {
      setShotBusy(false);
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
            imported.push({
              docId: typeof obj.docId === 'string' ? obj.docId : generateDocId('MAP', 'IMP'),
              kind,
              name: String(obj.name || obj.id || 'Imported Zone').slice(0, 120),
              areaCode: typeof obj.areaCode === 'string' ? obj.areaCode : undefined,
              status: typeof obj.status === 'string' ? obj.status : 'Imported',
              ownerCitizenDocId:
                typeof obj.ownerCitizenDocId === 'string' ? obj.ownerCitizenDocId : undefined,
              claimPriceIon:
                typeof obj.claimPriceIon === 'number' ? Math.max(0, obj.claimPriceIon) : undefined,
              minX: Math.min(x1, x2),
              maxX: Math.max(x1, x2),
              minY: Math.min(y1, y2),
              maxY: Math.max(y1, y2),
              minZ: Math.min(z1, z2),
              maxZ: Math.max(z1, z2),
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

  // Dynamic readable grid interval (powers of 2 or clean multiples: 10, 25, 50, 100, 250, 512)
  const gridStep = useMemo(() => {
    const rawTarget = 75 / zoom; // ~75px per grid line
    const candidates = [5, 10, 20, 50, 100, 200, 512, 1000, 2000];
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

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {!embedded ? (
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
                <MapIcon className="w-5 h-5 text-blue-700" />
                <span>Federal Civic Atlas &amp; World Coordinate Map</span>
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Real-time coordinate map of Highways, Roads, Claimable &amp; Taken Plots, Ports, Government/Private Land, Borders, Checkpoints, and uploaded overhead captures.
              </p>
            </div>
          ) : (
            <div className="text-xs font-semibold text-slate-800 flex items-center gap-2">
              <MapIcon className="w-4 h-4 text-blue-700" />
              <span>Interactive World Map Layer</span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setShowUploadPanel((v) => (v === 'screenshot' ? 'none' : 'screenshot'))
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Overhead Screenshot Copy</span>
            </button>
            <button
              type="button"
              onClick={() =>
                setShowUploadPanel((v) => (v === 'worldfile' ? 'none' : 'worldfile'))
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import .mcworld / .mca / JSON</span>
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => openNewFeatureForm('highway')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Coordinate Zone</span>
              </button>
            )}
          </div>
        </div>

        {/* Filter & Layer Controls */}
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 text-xs">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search highways, plots, ports, CZ owners, area codes..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-300 rounded-lg"
            />
          </div>
          <select
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as MapFeatureKind | 'ALL')}
            className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
          >
            <option value="ALL">All Map Types ({mapFeatures.length + plots.length})</option>
            {Object.values(MAP_KIND_META).map((m) => (
              <option key={m.kind} value={m.kind}>
                {m.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setShowFeaturesLayer((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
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
            className={`px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
              showPlotsLayer
                ? 'bg-amber-50 text-amber-900 border-amber-300'
                : 'bg-white text-slate-500 border-slate-300'
            }`}
          >
            Registered Plots ({filteredPlots.length})
          </button>
          {overlays.length > 0 && (
            <button
              type="button"
              onClick={() => setShowOverlaysLayer((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
                showOverlaysLayer
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                  : 'bg-white text-slate-500 border-slate-300'
              }`}
            >
              Map Images ({overlays.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg border font-medium cursor-pointer ${
              showGrid
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-600 border-slate-300'
            }`}
          >
            Grid
          </button>
        </div>
      </div>

      {/* Upload Overhead Screenshot Panel */}
      {showUploadPanel === 'screenshot' && (
        <div className="bg-white border border-blue-300 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Camera className="w-4 h-4 text-blue-700" />
                <span>Guided Overhead Screenshot Capture &amp; Auto-Height Calculator</span>
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                Enter the exact X/Z region you want to photograph and the tallest building/mountain Y inside it. The system calculates exact camera altitude and Minecraft settings so your screenshot aligns 1:1 onto the coordinate map.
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

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
            <div className="col-span-2 sm:col-span-2 lg:col-span-1">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Layer Label
              </label>
              <input
                type="text"
                value={shotLabel}
                onChange={(e) => setShotLabel(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Min X</label>
              <input
                type="number"
                value={shotMinX}
                onChange={(e) => setShotMinX(e.target.value)}
                className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Max X</label>
              <input
                type="number"
                value={shotMaxX}
                onChange={(e) => setShotMaxX(e.target.value)}
                className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Min Z</label>
              <input
                type="number"
                value={shotMinZ}
                onChange={(e) => setShotMinZ(e.target.value)}
                className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Max Z</label>
              <input
                type="number"
                value={shotMaxZ}
                onChange={(e) => setShotMaxZ(e.target.value)}
                className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Tallest Point Y
              </label>
              <input
                type="number"
                value={shotTallestY}
                onChange={(e) => setShotTallestY(e.target.value)}
                className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                FOV (30° best)
              </label>
              <input
                type="number"
                min={30}
                max={110}
                value={shotFov}
                onChange={(e) => setShotFov(e.target.value)}
                className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
            <div className="bg-slate-900 text-white rounded-lg p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-blue-300">
                  Exact Height &amp; Teleport Point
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
                Add <strong>+{cameraPlan.heightToAdd} blocks</strong> above tallest Y ({cameraPlan.tallestY}) → Stand at <strong>Y={cameraPlan.recommendedCameraY}</strong> · Span {cameraPlan.spanX}×{cameraPlan.spanZ} blocks
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-1.5">
              <p className="font-semibold text-slate-900">Required Minecraft Screenshot Settings</p>
              <ul className="text-[11px] text-slate-700 space-y-1 font-mono">
                <li>1. Video Settings → FOV: <strong>{cameraPlan.fovDeg}°</strong> (eliminates edge tilt)</li>
                <li>2. Render Distance: <strong>≥ {cameraPlan.suggestedRenderDistanceChunks} chunks</strong> (no fog cutoff)</li>
                <li>3. Press <strong>F1</strong> to hide Hotbar / Hand before F2 screenshot</li>
                <li>4. Pitch <strong>90.0° straight down</strong>, Yaw <strong>0° / Facing North</strong> (set auto by /tp)</li>
              </ul>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>{shotBusy ? 'Aligning Image...' : 'Upload Overhead Screenshot (PNG / JPG / WebP)'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={shotBusy}
                onChange={(e) => void handleScreenshotUpload(e.target.files?.[0] || null)}
                className="sr-only"
              />
            </label>
            <span className="text-[11px] text-slate-500">
              Stored locally in browser IndexedDB so high-res screenshots never bloat Firebase quota.
            </span>
          </div>
        </div>
      )}

      {/* Upload Worldfile / .mcworld Panel */}
      {showUploadPanel === 'worldfile' && (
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
              <div className="text-xs space-y-0.5 min-w-0">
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
            </div>
          )}

          {worldfileSummary && (
            <p className="text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3">
              {worldfileSummary}
            </p>
          )}
        </div>
      )}

      {/* Add / Edit Coordinate Zone Modal Card */}
      {showEditor && canEdit && (
        <form
          onSubmit={(e) => void handleSaveFeature(e)}
          className="bg-white border border-slate-300 rounded-xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-slate-900">
              {editingFeatureId ? 'Edit Map Coordinate Zone' : 'Add New Coordinate Zone / Marker'}
            </h3>
            <button
              type="button"
              onClick={() => setShowEditor(false)}
              className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Fast 2-corner paste */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-[240px]">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Quick Coordinate Paste (X1 Y1 Z1 to X2 Y2 Z2)
              </label>
              <input
                type="text"
                value={quickCoordPaste}
                onChange={(e) => setQuickCoordPaste(e.target.value)}
                placeholder="e.g. 15 30 20 to 10 80 10"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
              />
            </div>
            <button
              type="button"
              onClick={applyPasteCoords}
              className="px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer"
            >
              Parse Box
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Feature Type</label>
              <select
                value={fKind}
                onChange={(e) => setFKind(e.target.value as MapFeatureKind)}
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              >
                {Object.values(MAP_KIND_META).map((m) => (
                  <option key={m.kind} value={m.kind}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Name / Label *
              </label>
              <input
                type="text"
                required
                value={fName}
                onChange={(e) => setFName(e.target.value)}
                placeholder="e.g. Route M1 Northbound Highway"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Area / City Code
              </label>
              <input
                type="text"
                value={fAreaCode}
                onChange={(e) => setFAreaCode(e.target.value)}
                placeholder="MC-01"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Status</label>
              <input
                type="text"
                value={fStatus}
                onChange={(e) => setFStatus(e.target.value)}
                placeholder="Open / Claimable / Occupied"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5 text-xs">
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Owner CZ ID (if taken / private)
              </label>
              <input
                type="text"
                value={fOwnerCz}
                onChange={(e) => setFOwnerCz(e.target.value)}
                placeholder="CZ-1001"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Claim / Dock Price (ION)
              </label>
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
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Multi-Point Path (Optional: X,Y,Z; X,Y,Z)
              </label>
              <input
                type="text"
                value={fPointsText}
                onChange={(e) => setFPointsText(e.target.value)}
                placeholder="15,64,20; 12,64,15; 10,64,10"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[220px]">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Notes</label>
              <input
                type="text"
                maxLength={300}
                value={fNotes}
                onChange={(e) => setFNotes(e.target.value)}
                placeholder="Bridge height, highway lane rules, port berth capacity..."
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
              />
            </div>
            <button
              type="submit"
              disabled={savingFeature}
              className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg disabled:opacity-60 cursor-pointer"
            >
              {savingFeature ? 'Saving...' : editingFeatureId ? 'Save Changes' : 'Save Zone to Map'}
            </button>
          </div>
        </form>
      )}

      {/* Main Canvas + Inspector Layout */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Interactive Map Canvas */}
        <div className="xl:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
          <div className="px-3.5 py-2.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-3 font-mono text-slate-700 tabular-nums">
              <span className="font-semibold text-slate-900">
                Cursor: {hoverCoords ? `X ${hoverCoords.x}, Z ${hoverCoords.z}` : 'Drag to pan · Scroll to zoom'}
              </span>
              <span className="text-slate-400">|</span>
              <span>Zoom: {zoom.toFixed(2)} px/blk</span>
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

          <div
            ref={viewportRef}
            onWheel={handleWheel}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
            className={`relative w-full h-[500px] sm:h-[560px] bg-[#f8fafc] select-none overflow-hidden touch-none ${
              isDragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            <svg
              width={viewportSize.width}
              height={viewportSize.height}
              viewBox={`${viewMinX} ${viewMinZ} ${viewWidthWorld} ${viewHeightWorld}`}
              className="w-full h-full block"
            >
              {/* Uploaded Overhead Screenshot Overlays */}
              {showOverlaysLayer &&
                overlays
                  .filter((ov) => ov.visible)
                  .map((ov) => {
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
                        <rect
                          x={x}
                          y={z}
                          width={w}
                          height={h}
                          fill="none"
                          stroke="#0f172a"
                          strokeWidth={Math.max(0.4, 1 / zoom)}
                          strokeDasharray={`${4 / zoom} ${3 / zoom}`}
                        />
                      </g>
                    );
                  })}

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

              {/* Registered Citizen Plots Layer */}
              {showPlotsLayer &&
                filteredPlots.map((pl) => {
                  const x = Math.min(pl.minX, pl.maxX);
                  const z = Math.min(pl.minZ, pl.maxZ);
                  const w = Math.max(1, Math.abs(pl.maxX - pl.minX) + 1);
                  const h = Math.max(1, Math.abs(pl.maxZ - pl.minZ) + 1);
                  const isSel = selected?.source === 'plot' && selected.item.id === pl.id;
                  return (
                    <g
                      key={pl.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!movedDuringDragRef.current) {
                          setSelected({ source: 'plot', item: pl });
                          onSelectPlot?.(pl);
                        }
                      }}
                      className="cursor-pointer"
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
                      {w * zoom > 28 && (
                        <text
                          x={x + w / 2}
                          y={z + h / 2}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fontSize={10 / zoom}
                          fontWeight={600}
                          fill="#78350f"
                        >
                          {pl.docId}
                        </text>
                      )}
                    </g>
                  );
                })}

              {/* Custom Map Features Layer */}
              {showFeaturesLayer &&
                filteredFeatures.map((mf) => {
                  const meta = MAP_KIND_META[mf.kind] || MAP_KIND_META.no_info;
                  const x = Math.min(mf.minX, mf.maxX);
                  const z = Math.min(mf.minZ, mf.maxZ);
                  const w = Math.max(1, Math.abs(mf.maxX - mf.minX) + 1);
                  const h = Math.max(1, Math.abs(mf.maxZ - mf.minZ) + 1);
                  const isSel = selected?.source === 'feature' && selected.item.id === mf.id;
                  const hasPolyline = mf.points && mf.points.length >= 2;
                  return (
                    <g
                      key={mf.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!movedDuringDragRef.current)
                          setSelected({ source: 'feature', item: mf });
                      }}
                      className="cursor-pointer"
                    >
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
                      {hasPolyline && (
                        <polyline
                          points={mf.points!.map((p) => `${p.x + 0.5},${p.z + 0.5}`).join(' ')}
                          fill="none"
                          stroke={meta.stroke}
                          strokeWidth={Math.max(2.5 / zoom, mf.kind === 'highway' ? 3 : 1.5)}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}
                      {mf.kind === 'checkpoint' && (
                        <circle
                          cx={x + w / 2}
                          cy={z + h / 2}
                          r={Math.max(4 / zoom, 2)}
                          fill={meta.stroke}
                          stroke="#ffffff"
                          strokeWidth={1.2 / zoom}
                        />
                      )}
                      {(w * zoom > 32 || mf.kind === 'checkpoint' || mf.kind === 'landmark') && (
                        <text
                          x={x + w / 2}
                          y={z + h / 2}
                          textAnchor="middle"
                          dominantBaseline="middle"
                          fontSize={10 / zoom}
                          fontWeight={600}
                          fill={meta.text}
                        >
                          {mf.name.length > 22 ? `${mf.name.slice(0, 20)}…` : mf.name}
                        </text>
                      )}
                    </g>
                  );
                })}
            </svg>

            {/* Map Legend strip anchored inside map */}
            <div className="absolute bottom-2.5 left-2.5 right-2.5 pointer-events-none flex flex-wrap gap-1">
              {(
                [
                  'highway',
                  'road',
                  'ready_to_claim_plot',
                  'claimable_port',
                  'taken_plot',
                  'gov_land',
                  'private_land',
                  'border',
                  'no_info',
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
          </div>
        </div>

        {/* Right Panel: Selected Details, Overlay Controls, & Directory */}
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
                      <p className="text-[11px] font-mono text-slate-500">
                        {selected.item.docId}
                        {selected.item.areaCode ? ` · ${selected.item.areaCode}` : ''}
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
                        selected.item.kind === 'claimable_port' ||
                        selected.item.kind === 'no_info') && (
                        <button
                          type="button"
                          onClick={() => {
                            const spanX = Math.max(1, Math.abs(selected.item.maxX - selected.item.minX) + 1);
                            const spanZ = Math.max(1, Math.abs(selected.item.maxZ - selected.item.minZ) + 1);
                            const estRate =
                              selected.item.claimPriceIon !== undefined
                                ? Math.max(1, Math.round(selected.item.claimPriceIon / (spanX * spanZ)))
                                : undefined;
                            onClaimAreaFromMap({
                              name: selected.item.name,
                              areaCode: selected.item.areaCode || 'MC-01',
                              minX: selected.item.minX,
                              maxX: selected.item.maxX,
                              yLevel: selected.item.minY,
                              minZ: selected.item.minZ,
                              maxZ: selected.item.maxZ,
                              defaultRateIon: estRate,
                            });
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Claim Plot Here</span>
                        </button>
                      )}
                    {canEdit && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditFeatureForm(selected.item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteFeature(selected.item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded border bg-amber-50 text-amber-900 border-amber-300">
                        Registered Citizen Plot
                      </span>
                      <h3 className="text-sm font-bold text-slate-900 mt-1.5">
                        {selected.item.name}
                      </h3>
                      <p className="text-[11px] font-mono text-slate-500">
                        {selected.item.docId} · Owner {selected.item.citizenDocId} ·{' '}
                        {selected.item.areaCode}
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
              Click any highway, road, plot, port, or zone on the map canvas or in the list below to inspect exact 3D Minecraft coordinates.
            </div>
          )}

          {/* Uploaded Overhead Screenshot Overlay Layers */}
          {overlays.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
              <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-emerald-700" />
                <span>Uploaded Map Image Layers ({overlays.length})</span>
              </p>
              <div className="space-y-2">
                {overlays.map((ov) => (
                  <div
                    key={ov.id}
                    className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 space-y-2 text-xs"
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
            </div>
          )}

          {/* Scrollable Directory of Mapped Zones & Corridors */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-900">
                Mapped Zones &amp; Plots ({filteredFeatures.length + filteredPlots.length})
              </p>
              <span className="text-[10px] font-mono text-slate-500">
                {highways.length} Highways in Network
              </span>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {filteredFeatures.map((mf) => {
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
                        ({mf.minX},{mf.minY},{mf.minZ}) → ({mf.maxX},{mf.maxY},{mf.maxZ})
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

              {filteredPlots.map((pl) => (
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
                      ({pl.minX},{pl.minY},{pl.minZ}) → ({pl.maxX},{pl.maxY},{pl.maxZ}) · Owner {pl.citizenDocId}
                    </p>
                  </div>
                  <span className="px-1.5 py-0.5 text-[10px] font-medium rounded border bg-amber-50 text-amber-900 border-amber-300 shrink-0">
                    Plot
                  </span>
                </button>
              ))}

              {filteredFeatures.length === 0 && filteredPlots.length === 0 && (
                <p className="text-xs text-slate-500 py-4 text-center">
                  No zones mapped yet. Click “Add Coordinate Zone”, “Overhead Screenshot Copy”, or “Import Worldfile / JSON”.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
