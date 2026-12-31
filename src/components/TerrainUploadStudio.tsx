import React, { useMemo, useState } from 'react';
import {
  Cloud,
  Compass,
  Crosshair,
  Eye,
  EyeOff,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  Pencil,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  computeBoundsFromCenterAndScale,
  computeScaleSummary,
  deleteGalleryTerrainLayer,
  MINECRAFT_MAP_SCALE_PRESETS,
  readImageDimensions,
  updateGalleryTerrainLayer,
  uploadAdminImage,
} from '../lib/cloudinaryGallery';
import { GalleryTerrainItem } from '../types/civic';

interface TerrainUploadStudioProps {
  onFocusBounds?: (minX: number, maxX: number, minZ: number, maxZ: number) => void;
  defaultCenterX?: number;
  defaultCenterZ?: number;
  compact?: boolean;
}

export function TerrainUploadStudio({
  onFocusBounds,
  defaultCenterX = 0,
  defaultCenterZ = 0,
  compact = false,
}: TerrainUploadStudioProps) {
  const { galleryTerrain, operatorSession, activeCitizen, notify } = useCivic();

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [imgDims, setImgDims] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [title, setTitle] = useState('');
  const [coordMode, setCoordMode] = useState<'corners' | 'center_scale'>('center_scale');

  // Corner mode fields
  const [minXInput, setMinXInput] = useState(String(Math.round(defaultCenterX - 64)));
  const [maxXInput, setMaxXInput] = useState(String(Math.round(defaultCenterX + 63)));
  const [minZInput, setMinZInput] = useState(String(Math.round(defaultCenterZ - 64)));
  const [maxZInput, setMaxZInput] = useState(String(Math.round(defaultCenterZ + 63)));

  // Center + Scale mode fields
  const [centerXInput, setCenterXInput] = useState(String(Math.round(defaultCenterX)));
  const [centerZInput, setCenterZInput] = useState(String(Math.round(defaultCenterZ)));
  const [scalePresetId, setScalePresetId] = useState<string>('1:4');
  const [customBppInput, setCustomBppInput] = useState<string>('0.5');

  const [yLevelInput, setYLevelInput] = useState<string>('64');
  const [notesInput, setNotesInput] = useState<string>('');
  const [uploading, setUploading] = useState(false);
  const [hoverWorld, setHoverWorld] = useState<{ x: number; z: number } | null>(null);

  // Edit existing layer bounds state
  const [editingLayerId, setEditingLayerId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editMinX, setEditMinX] = useState('0');
  const [editMaxX, setEditMaxX] = useState('0');
  const [editMinZ, setEditMinZ] = useState('0');
  const [editMaxZ, setEditMaxZ] = useState('0');
  const [editScale, setEditScale] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const computedBounds = useMemo(() => {
    if (coordMode === 'center_scale') {
      const res = computeBoundsFromCenterAndScale({
        centerX: Number(centerXInput) || 0,
        centerZ: Number(centerZInput) || 0,
        imgWidthPx: imgDims.width || 1024,
        imgHeightPx: imgDims.height || 1024,
        scalePresetId,
        customBlocksPerPixel: Number(customBppInput) || 0.5,
      });
      return {
        minX: res.minX,
        maxX: res.maxX,
        minZ: res.minZ,
        maxZ: res.maxZ,
        spanX: res.spanX,
        spanZ: res.spanZ,
        blocksPerPixel: res.blocksPerPixel,
        scaleText: res.mapScaleLabel,
      };
    }

    return computeScaleSummary(
      Number(minXInput) || 0,
      Number(maxXInput) || 0,
      Number(minZInput) || 0,
      Number(maxZInput) || 0,
      imgDims.width,
      imgDims.height
    );
  }, [
    coordMode,
    centerXInput,
    centerZInput,
    imgDims.width,
    imgDims.height,
    scalePresetId,
    customBppInput,
    minXInput,
    maxXInput,
    minZInput,
    maxZInput,
  ]);

  const handlePickFile = async (file: File | null) => {
    if (!file) return;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const url = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(url);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^.]+$/, ''));
    }
    const dims = await readImageDimensions(file);
    setImgDims(dims);
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      notify('Choose a terrain map image first.', 'error');
      return;
    }
    setUploading(true);
    try {
      const uploaderMark =
        operatorSession?.officialMark ||
        (activeCitizen ? `CZ:${activeCitizen.username}` : 'GOV-ADMIN');

      const result = await uploadAdminImage(
        selectedFile,
        title.trim() || selectedFile.name.replace(/\.[^.]+$/, ''),
        {
          minX: computedBounds.minX,
          maxX: computedBounds.maxX,
          minZ: computedBounds.minZ,
          maxZ: computedBounds.maxZ,
          yLevel: Number(yLevelInput) || 64,
          coordMode,
          mapScale: computedBounds.scaleText,
          blocksPerPixel: computedBounds.blocksPerPixel,
          widthPx: resultDimsFallback(imgDims.width),
          heightPx: resultDimsFallback(imgDims.height),
          visible: true,
          opacity: 0.92,
          uploadedByMark: uploaderMark,
          notes: notesInput.trim(),
        }
      );
      notify(
        `Terrain uploaded to Cloudinary & synced! (${computedBounds.minX}..${computedBounds.maxX}, ${computedBounds.minZ}..${computedBounds.maxZ})`,
        'success'
      );
      onFocusBounds?.(computedBounds.minX, computedBounds.maxX, computedBounds.minZ, computedBounds.maxZ);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setSelectedFile(null);
      setPreviewUrl('');
      setImgDims({ width: 0, height: 0 });
      setTitle('');
      setNotesInput('');
      void result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify(`Terrain upload failed: ${msg}`, 'error');
    } finally {
      setUploading(false);
    }
  };

  const startEditLayer = (layer: GalleryTerrainItem) => {
    setEditingLayerId(layer.id);
    setEditTitle(layer.title);
    setEditMinX(String(layer.minX));
    setEditMaxX(String(layer.maxX));
    setEditMinZ(String(layer.minZ));
    setEditMaxZ(String(layer.maxZ));
    setEditScale(layer.mapScale || '');
  };

  const saveEditLayer = async (layer: GalleryTerrainItem) => {
    setSavingEdit(true);
    try {
      const minX = Math.min(Math.round(Number(editMinX) || 0), Math.round(Number(editMaxX) || 0));
      const maxX = Math.max(Math.round(Number(editMinX) || 0), Math.round(Number(editMaxX) || 0));
      const minZ = Math.min(Math.round(Number(editMinZ) || 0), Math.round(Number(editMaxZ) || 0));
      const maxZ = Math.max(Math.round(Number(editMinZ) || 0), Math.round(Number(editMaxZ) || 0));
      const scaleInfo = computeScaleSummary(
        minX,
        maxX,
        minZ,
        maxZ,
        layer.widthPx || 0,
        layer.heightPx || 0
      );
      await updateGalleryTerrainLayer(layer.id, {
        title: editTitle.trim() || layer.title,
        minX,
        maxX,
        minZ,
        maxZ,
        mapScale: editScale.trim() || scaleInfo.scaleText,
        blocksPerPixel: scaleInfo.blocksPerPixel,
      });
      setEditingLayerId(null);
      notify(`Updated terrain alignment for ${editTitle.trim() || layer.title}`, 'success');
      onFocusBounds?.(minX, maxX, minZ, maxZ);
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div className={`space-y-4 ${compact ? '' : 'bg-white border border-slate-200 rounded-xl p-5'}`}>
      {/* Clear How-To Instructions */}
      <div className="bg-blue-50/80 border border-blue-200 rounded-xl p-3.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-bold text-blue-950 flex items-center gap-1.5">
            <HelpCircle className="w-4 h-4 text-blue-700 shrink-0" />
            <span>How to Upload &amp; Align Map Terrain (Cloud Synced via Cloudinary)</span>
          </p>
          <span className="text-[10px] font-mono font-semibold text-blue-800 bg-white border border-blue-200 px-2 py-0.5 rounded">
            Cloudinary · Syncs to All Devices
          </span>
        </div>
        <ol className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[11px] text-blue-950">
          <li className="bg-white/80 border border-blue-100 rounded-lg p-2">
            <strong>1. Prepare Top-Down Map:</strong> Export or screenshot your terrain straight down with{' '}
            <strong>North (-Z) at Top</strong> and <strong>West (-X) at Left</strong> (e.g. from Unmined, map item, or F2 overhead view).
          </li>
          <li className="bg-white/80 border border-blue-100 rounded-lg p-2">
            <strong>2. Enter Coords &amp; Map Scale:</strong> Either enter the <strong>Center (X, Z) + Map Scale</strong>{' '}
            (e.g. <span className="font-mono">1:4 = 512 blk</span>) OR enter the exact <strong>Top-Left (Min X, Min Z)</strong> &amp;{' '}
            <strong>Bottom-Right (Max X, Max Z)</strong> blocks.
          </li>
          <li className="bg-white/80 border border-blue-100 rounded-lg p-2">
            <strong>3. Check Grid &amp; Upload:</strong> Hover the live preview below to confirm landmarks match their world{' '}
            <span className="font-mono">(X, Z)</span>, then upload once — it syncs live to the World Map for all users.
          </li>
        </ol>
      </div>

      {/* Upload Form */}
      <form onSubmit={(e) => void handleUpload(e)} className="space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left Column: File Picker + Metadata */}
          <div className="lg:col-span-7 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  1. Terrain Map Image File *
                </label>
                <label className="flex items-center justify-center gap-2 px-3 py-2.5 bg-slate-50 hover:bg-slate-100 border-2 border-dashed border-slate-300 rounded-lg cursor-pointer text-xs font-medium text-slate-800">
                  <ImageIcon className="w-4 h-4 text-blue-700 shrink-0" />
                  <span className="truncate">
                    {selectedFile ? selectedFile.name : 'Choose PNG / JPG / WebP terrain map...'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null;
                      e.target.value = '';
                      void handlePickFile(f);
                    }}
                    className="sr-only"
                  />
                </label>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  2. Terrain Layer Title *
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Marcus Central Overview or MC-03 West"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            {/* Coordinate Method Switcher */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Compass className="w-4 h-4 text-emerald-700" />
                  <span>World Coordinates &amp; Map Scale</span>
                </span>
                <div className="inline-flex bg-white border border-slate-200 rounded-lg p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setCoordMode('center_scale')}
                    className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                      coordMode === 'center_scale'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Center + Map Scale
                  </button>
                  <button
                    type="button"
                    onClick={() => setCoordMode('corners')}
                    className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                      coordMode === 'corners'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Two Corners (Min/Max X,Z)
                  </button>
                </div>
              </div>

              {coordMode === 'center_scale' ? (
                <div className="space-y-2.5 text-xs">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Center X (Block)
                      </label>
                      <input
                        type="number"
                        value={centerXInput}
                        onChange={(e) => setCenterXInput(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Center Z (Block)
                      </label>
                      <input
                        type="number"
                        value={centerZInput}
                        onChange={(e) => setCenterZInput(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        Map Scale (Minecraft Map Level / Custom)
                      </label>
                      <select
                        value={scalePresetId}
                        onChange={(e) => setScalePresetId(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                      >
                        {MINECRAFT_MAP_SCALE_PRESETS.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                        <option value="custom">Custom Blocks per Pixel (blk/px)</option>
                      </select>
                    </div>
                  </div>
                  {scalePresetId === 'custom' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-white border border-slate-200 rounded-lg p-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Custom Scale (Blocks per 1 Image Pixel)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          value={customBppInput}
                          onChange={(e) => setCustomBppInput(e.target.value)}
                          placeholder="0.5"
                          className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-md tabular-nums"
                        />
                      </div>
                      <p className="text-[11px] text-slate-600 flex items-center">
                        Tip: If 1 block = 2 pixels in your screenshot, enter <strong className="mx-1 font-mono">0.5</strong>. If 1 pixel = 1 block (Unmined default), enter <strong className="mx-1 font-mono">1</strong>.
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Min X (West Edge)
                    </label>
                    <input
                      type="number"
                      value={minXInput}
                      onChange={(e) => setMinXInput(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Min Z (North Edge)
                    </label>
                    <input
                      type="number"
                      value={minZInput}
                      onChange={(e) => setMinZInput(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Max X (East Edge)
                    </label>
                    <input
                      type="number"
                      value={maxXInput}
                      onChange={(e) => setMaxXInput(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      Max Z (South Edge)
                    </label>
                    <input
                      type="number"
                      value={maxZInput}
                      onChange={(e) => setMaxZInput(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                    />
                  </div>
                </div>
              )}

              {/* Computed Bounds & Scale Readout */}
              <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2 text-[11px] font-mono text-slate-700 tabular-nums">
                <span>
                  Bounds: <strong>X {computedBounds.minX}..{computedBounds.maxX}</strong>,{' '}
                  <strong>Z {computedBounds.minZ}..{computedBounds.maxZ}</strong>
                </span>
                <span>
                  Area: <strong>{computedBounds.spanX}×{computedBounds.spanZ}</strong> blk · Scale{' '}
                  <strong className="text-blue-800">{computedBounds.scaleText}</strong>
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs items-end">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Reference Y Height (Optional)
                </label>
                <input
                  type="number"
                  value={yLevelInput}
                  onChange={(e) => setYLevelInput(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md tabular-nums"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  value={notesInput}
                  onChange={(e) => setNotesInput(e.target.value)}
                  placeholder="e.g. Unmined export v1.21, North-up"
                  className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={uploading || !selectedFile}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg disabled:opacity-50 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>
                {uploading
                  ? 'Uploading to Cloudinary & Syncing...'
                  : 'Upload & Sync Map Terrain to Cloud'}
              </span>
            </button>
          </div>

          {/* Right Column: Live Coordinate Grid Verification Preview */}
          <div className="lg:col-span-5 bg-slate-900 rounded-xl p-3 text-white space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold flex items-center gap-1.5">
                <Crosshair className="w-3.5 h-3.5 text-emerald-400" />
                <span>Alignment Preview (Hover to check X, Z)</span>
              </span>
              {imgDims.width > 0 && (
                <span className="font-mono text-slate-300">
                  {imgDims.width}×{imgDims.height}px
                </span>
              )}
            </div>

            {previewUrl ? (
              <div
                className="relative rounded-lg overflow-hidden border border-slate-700 bg-slate-950"
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const nx = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
                  const nz = Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height)));
                  setHoverWorld({
                    x: Math.round(computedBounds.minX + nx * computedBounds.spanX),
                    z: Math.round(computedBounds.minZ + nz * computedBounds.spanZ),
                  });
                }}
                onMouseLeave={() => setHoverWorld(null)}
              >
                <img
                  src={previewUrl}
                  alt="Terrain alignment preview"
                  className="w-full max-h-56 object-contain block mx-auto"
                />
                {/* Overlay 4x4 alignment grid lines */}
                <div className="pointer-events-none absolute inset-0 grid grid-cols-4 grid-rows-4">
                  {Array.from({ length: 16 }).map((_, idx) => (
                    <div key={idx} className="border border-white/15" />
                  ))}
                </div>
                <span className="pointer-events-none absolute top-1.5 left-1.5 px-1.5 py-0.5 text-[10px] font-mono bg-slate-950/80 rounded">
                  NW ({computedBounds.minX}, {computedBounds.minZ})
                </span>
                <span className="pointer-events-none absolute bottom-1.5 right-1.5 px-1.5 py-0.5 text-[10px] font-mono bg-slate-950/80 rounded">
                  SE ({computedBounds.maxX}, {computedBounds.maxZ})
                </span>
              </div>
            ) : (
              <div className="h-44 rounded-lg border border-dashed border-slate-700 flex flex-col items-center justify-center text-center px-4 text-xs text-slate-400 gap-1.5">
                <Cloud className="w-6 h-6 text-slate-500" />
                <span>Select an image on the left to inspect its X/Z corner alignment grid.</span>
              </div>
            )}

            <p className="text-[11px] font-mono text-emerald-300 tabular-nums">
              {hoverWorld
                ? `Cursor Check: X ${hoverWorld.x}, Z ${hoverWorld.z}`
                : `Center: X ${Math.round((computedBounds.minX + computedBounds.maxX) / 2)}, Z ${Math.round((computedBounds.minZ + computedBounds.maxZ) / 2)} · North (-Z) Up`}
            </p>
          </div>
        </div>
      </form>

      {/* Synced Gallery Layers List */}
      <div className="border-t border-slate-200 pt-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-emerald-700" />
            <span>Synced Cloud Terrain Layers ({galleryTerrain.length})</span>
          </p>
          <span className="text-[10px] font-mono text-slate-500">
            Stored in Cloudinary · Metadata in Firestore /gallery
          </span>
        </div>

        {galleryTerrain.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">
            No cloud terrain images uploaded yet. Upload your first overhead map above to display it under plots and places across all devices.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-80 overflow-y-auto pr-1">
            {galleryTerrain.map((layer) => {
              const isEditing = editingLayerId === layer.id;
              const isVisible = layer.visible !== false;
              const opacityVal = typeof layer.opacity === 'number' ? layer.opacity : 0.92;
              return (
                <div
                  key={layer.id}
                  className="bg-slate-50 border border-slate-200 rounded-lg p-2.5 space-y-2 text-xs"
                >
                  <div className="flex items-start gap-2.5">
                    <img
                      src={layer.imageUrl}
                      alt={layer.title}
                      className="w-14 h-14 object-cover rounded border border-slate-300 shrink-0 bg-slate-200"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            onFocusBounds?.(layer.minX, layer.maxX, layer.minZ, layer.maxZ)
                          }
                          className="font-semibold text-slate-900 hover:text-blue-700 truncate text-left cursor-pointer"
                        >
                          {layer.title}
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => (isEditing ? setEditingLayerId(null) : startEditLayer(layer))}
                            className="p-1 text-blue-700 hover:text-blue-900 cursor-pointer"
                            title="Edit coordinates / scale"
                          >
                            {isEditing ? <X className="w-3.5 h-3.5" /> : <Pencil className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void updateGalleryTerrainLayer(layer.id, { visible: !isVisible })
                            }
                            className="p-1 text-slate-600 hover:text-slate-900 cursor-pointer"
                            title={isVisible ? 'Hide terrain layer' : 'Show terrain layer'}
                          >
                            {isVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void deleteGalleryTerrainLayer(layer.id).then(() =>
                                notify(`Removed ${layer.title} from synced map gallery`, 'info')
                              );
                            }}
                            className="p-1 text-red-600 hover:text-red-800 cursor-pointer"
                            title="Delete terrain layer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <p className="text-[10px] font-mono text-slate-600 tabular-nums mt-0.5">
                        X {layer.minX}..{layer.maxX}, Z {layer.minZ}..{layer.maxZ}
                      </p>
                      <p className="text-[10px] font-mono text-slate-500 tabular-nums">
                        {layer.mapScale || `${Math.abs(layer.maxX - layer.minX) + 1}×${Math.abs(layer.maxZ - layer.minZ) + 1} blk`}
                        {layer.uploadedByMark ? ` · ${layer.uploadedByMark}` : ''}
                      </p>
                    </div>
                  </div>

                  {!isEditing ? (
                    <div className="flex items-center gap-2 text-[10px] font-mono text-slate-500">
                      <span>Opacity {Math.round(opacityVal * 100)}%</span>
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={opacityVal}
                        onChange={(e) =>
                          void updateGalleryTerrainLayer(layer.id, {
                            opacity: Number(e.target.value),
                          })
                        }
                        className="flex-1"
                      />
                    </div>
                  ) : (
                    <div className="pt-2 border-t border-slate-200 space-y-2 text-[11px]">
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        placeholder="Title"
                        className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                      />
                      <div className="grid grid-cols-4 gap-1.5 font-mono">
                        <input
                          type="number"
                          value={editMinX}
                          onChange={(e) => setEditMinX(e.target.value)}
                          placeholder="MinX"
                          className="px-1.5 py-1 bg-white border border-slate-300 rounded"
                        />
                        <input
                          type="number"
                          value={editMaxX}
                          onChange={(e) => setEditMaxX(e.target.value)}
                          placeholder="MaxX"
                          className="px-1.5 py-1 bg-white border border-slate-300 rounded"
                        />
                        <input
                          type="number"
                          value={editMinZ}
                          onChange={(e) => setEditMinZ(e.target.value)}
                          placeholder="MinZ"
                          className="px-1.5 py-1 bg-white border border-slate-300 rounded"
                        />
                        <input
                          type="number"
                          value={editMaxZ}
                          onChange={(e) => setEditMaxZ(e.target.value)}
                          placeholder="MaxZ"
                          className="px-1.5 py-1 bg-white border border-slate-300 rounded"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={editScale}
                          onChange={(e) => setEditScale(e.target.value)}
                          placeholder="Scale label (e.g. 1:4)"
                          className="flex-1 min-w-0 px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                        />
                        <button
                          type="button"
                          disabled={savingEdit}
                          onClick={() => void saveEditLayer(layer)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded cursor-pointer"
                        >
                          <Save className="w-3 h-3" />
                          <span>Save</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function resultDimsFallback(n: number): number {
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}
