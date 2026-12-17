import React, { useMemo, useState } from 'react';
import { Building2, Compass, Layers, MapPin, Plus, Route } from 'lucide-react';
import { MapFeature, Plot, Territory } from '../types/civic';

export interface CascadingLocationFieldsProps {
  territories: Territory[];
  mapFeatures: MapFeature[];
  plots: Plot[];
  areaCode: string;
  onChangeAreaCode: (value: string) => void;
  districtName: string;
  onChangeDistrictName: (value: string) => void;
  roadName: string;
  onChangeRoadName: (value: string) => void;
  sectionName: string;
  onChangeSectionName: (value: string) => void;
  buildingName: string;
  onChangeBuildingName: (value: string) => void;
  streetAddress?: string;
  onChangeStreetAddress?: (value: string) => void;
  floorOrUnit?: string;
  onChangeFloorOrUnit?: (value: string) => void;
  /** Callback invoked when the user chooses a mapped Section (e.g. MC03-001) from the dropdown */
  onSelectSectionFeature?: (sectionFeature: MapFeature) => void;
  /** Callback invoked when the user chooses a mapped Building from the dropdown */
  onSelectBuildingFeature?: (buildingFeature: MapFeature) => void;
  /** Hide City selector if managed by an outer form control */
  hideAreaCode?: boolean;
  hideStreetAddress?: boolean;
  hideFloorOrUnit?: boolean;
  hideRoadName?: boolean;
  hideSectionName?: boolean;
  hideBuildingName?: boolean;
  allowCustomEntries?: boolean;
  compact?: boolean;
}

function boxesOverlapXZ(
  a: { minX: number; maxX: number; minZ: number; maxZ: number },
  b: { minX: number; maxX: number; minZ: number; maxZ: number }
): boolean {
  const ax1 = Math.min(a.minX, a.maxX);
  const ax2 = Math.max(a.minX, a.maxX);
  const az1 = Math.min(a.minZ, a.maxZ);
  const az2 = Math.max(a.minZ, a.maxZ);
  const bx1 = Math.min(b.minX, b.maxX);
  const bx2 = Math.max(b.minX, b.maxX);
  const bz1 = Math.min(b.minZ, b.maxZ);
  const bz2 = Math.max(b.minZ, b.maxZ);
  return ax1 <= bx2 && ax2 >= bx1 && az1 <= bz2 && az2 >= bz1;
}

function norm(v?: string): string {
  return (v || '').trim().toLowerCase();
}

export function CascadingLocationFields({
  territories,
  mapFeatures,
  plots,
  areaCode,
  onChangeAreaCode,
  districtName,
  onChangeDistrictName,
  roadName,
  onChangeRoadName,
  sectionName,
  onChangeSectionName,
  buildingName,
  onChangeBuildingName,
  streetAddress = '',
  onChangeStreetAddress,
  floorOrUnit = '',
  onChangeFloorOrUnit,
  onSelectSectionFeature,
  onSelectBuildingFeature,
  hideAreaCode = false,
  hideStreetAddress = false,
  hideFloorOrUnit = false,
  hideRoadName = false,
  hideSectionName = false,
  hideBuildingName = false,
  allowCustomEntries = true,
  compact = false,
}: CascadingLocationFieldsProps) {
  const [customDistrict, setCustomDistrict] = useState(false);
  const [customRoad, setCustomRoad] = useState(false);
  const [customSection, setCustomSection] = useState(false);
  const [customBuilding, setCustomBuilding] = useState(false);

  // 1. Cities / Territories
  const cityOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of territories) {
      if (t.kind === 'city' || t.kind === 'special') {
        map.set(t.fullCode, `${t.fullCode} — ${t.name}`);
      }
    }
    for (const mf of mapFeatures) {
      if (mf.areaCode && !map.has(mf.areaCode)) {
        map.set(mf.areaCode, mf.areaCode);
      }
    }
    for (const pl of plots) {
      if (pl.areaCode && !map.has(pl.areaCode)) {
        map.set(pl.areaCode, pl.areaCode);
      }
    }
    if (areaCode && !map.has(areaCode)) {
      map.set(areaCode, areaCode);
    }
    return Array.from(map.entries()).map(([code, label]) => ({ code, label }));
  }, [territories, mapFeatures, plots, areaCode]);

  const activeCityFeature = useMemo(
    () =>
      mapFeatures.find(
        (mf) =>
          mf.kind === 'city_boundary' &&
          (norm(mf.areaCode) === norm(areaCode) || norm(mf.name) === norm(areaCode))
      ),
    [mapFeatures, areaCode]
  );

  // 2. Districts inside selected City
  const districtOptions = useMemo(() => {
    const cityKey = norm(areaCode);
    const seen = new Map<string, { name: string; feature?: MapFeature }>();

    const matchesCity = (itemArea?: string, box?: { minX: number; maxX: number; minZ: number; maxZ: number }) => {
      if (!cityKey) return true;
      if (itemArea && norm(itemArea) === cityKey) return true;
      if (!itemArea && activeCityFeature && box && boxesOverlapXZ(activeCityFeature, box)) return true;
      return false;
    };

    for (const mf of mapFeatures) {
      if (mf.kind === 'district' && matchesCity(mf.areaCode, mf)) {
        seen.set(mf.name, { name: mf.name, feature: mf });
      }
    }
    for (const mf of mapFeatures) {
      if (mf.districtName && matchesCity(mf.areaCode, mf) && !seen.has(mf.districtName)) {
        seen.set(mf.districtName, { name: mf.districtName });
      }
    }
    for (const pl of plots) {
      if (pl.districtName && matchesCity(pl.areaCode, pl) && !seen.has(pl.districtName)) {
        seen.set(pl.districtName, { name: pl.districtName });
      }
    }
    return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [mapFeatures, plots, areaCode, activeCityFeature]);

  const selectedDistrictFeature = useMemo(
    () => districtOptions.find((d) => norm(d.name) === norm(districtName))?.feature,
    [districtOptions, districtName]
  );

  // 3. Streets / Roads inside selected District (and City)
  const streetOptions = useMemo(() => {
    const cityKey = norm(areaCode);
    const distKey = norm(districtName);
    const seen = new Map<string, { name: string; kindLabel?: string; feature?: MapFeature }>();

    const matchesContext = (
      itemArea?: string,
      itemDistrict?: string,
      box?: { minX: number; maxX: number; minZ: number; maxZ: number }
    ) => {
      if (cityKey && itemArea && norm(itemArea) !== cityKey) return false;
      if (!distKey) return true;
      if (itemDistrict && norm(itemDistrict) === distKey) return true;
      if (selectedDistrictFeature && box && boxesOverlapXZ(selectedDistrictFeature, box)) return true;
      return false;
    };

    for (const mf of mapFeatures) {
      if ((mf.kind === 'road' || mf.kind === 'highway') && matchesContext(mf.areaCode, mf.districtName, mf)) {
        seen.set(mf.name, {
          name: mf.name,
          kindLabel: mf.kind === 'highway' ? 'Highway' : 'Street',
          feature: mf,
        });
      }
    }
    for (const mf of mapFeatures) {
      if (mf.roadName && matchesContext(mf.areaCode, mf.districtName, mf) && !seen.has(mf.roadName)) {
        seen.set(mf.roadName, { name: mf.roadName });
      }
    }
    for (const pl of plots) {
      if (pl.roadName && matchesContext(pl.areaCode, pl.districtName, pl) && !seen.has(pl.roadName)) {
        seen.set(pl.roadName, { name: pl.roadName });
      }
    }
    return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [mapFeatures, plots, areaCode, districtName, selectedDistrictFeature]);

  // 4. Sections / Plot Areas (e.g., MC03-001) filtered by City -> District -> Street
  const sectionOptions = useMemo(() => {
    const cityKey = norm(areaCode);
    const distKey = norm(districtName);
    const roadKey = norm(roadName);
    const seen = new Map<string, { name: string; feature?: MapFeature }>();

    const matchesContext = (
      itemArea?: string,
      itemDistrict?: string,
      itemRoad?: string,
      box?: { minX: number; maxX: number; minZ: number; maxZ: number }
    ) => {
      if (cityKey && itemArea && norm(itemArea) !== cityKey) return false;
      if (distKey) {
        const distMatch =
          (itemDistrict && norm(itemDistrict) === distKey) ||
          (selectedDistrictFeature && box && boxesOverlapXZ(selectedDistrictFeature, box));
        if (!distMatch) return false;
      }
      if (roadKey && itemRoad && norm(itemRoad) !== roadKey) {
        // Only filter strictly by road if the feature has a roadName; otherwise allow sections in the district
        if (!selectedDistrictFeature) return false;
      }
      return true;
    };

    for (const mf of mapFeatures) {
      if (mf.kind === 'section' && matchesContext(mf.areaCode, mf.districtName, mf.roadName, mf)) {
        seen.set(mf.name, { name: mf.name, feature: mf });
      }
    }
    for (const mf of mapFeatures) {
      if (
        mf.sectionName &&
        matchesContext(mf.areaCode, mf.districtName, mf.roadName, mf) &&
        !seen.has(mf.sectionName)
      ) {
        seen.set(mf.sectionName, { name: mf.sectionName });
      }
    }
    for (const pl of plots) {
      if (
        pl.sectionName &&
        matchesContext(pl.areaCode, pl.districtName, pl.roadName, pl) &&
        !seen.has(pl.sectionName)
      ) {
        seen.set(pl.sectionName, { name: pl.sectionName });
      }
    }
    return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [mapFeatures, plots, areaCode, districtName, roadName, selectedDistrictFeature]);

  const selectedSectionFeature = useMemo(
    () => sectionOptions.find((s) => norm(s.name) === norm(sectionName))?.feature,
    [sectionOptions, sectionName]
  );

  // 5. Buildings / Offices / Apartments / Complexes — AUTO-filtered based on current Section!
  const buildingOptions = useMemo(() => {
    const cityKey = norm(areaCode);
    const distKey = norm(districtName);
    const secKey = norm(sectionName);
    const seen = new Map<string, { name: string; typeLabel: string; feature?: MapFeature }>();

    const BUILDING_KINDS = new Set([
      'building',
      'office_building',
      'apartment',
      'gov_office',
      'bank',
      'store',
      'agent_shop',
      'ready_apt_building_plot',
      'ready_office_plot',
      'ready_commercial_plot',
    ]);

    const KIND_SHORT: Record<string, string> = {
      office_building: 'Office Bldg',
      apartment: 'Apartment',
      gov_office: 'Gov Office',
      bank: 'Bank',
      store: 'Commercial',
      agent_shop: 'Agent',
      building: 'Building',
      ready_apt_building_plot: 'Apt Plot',
      ready_office_plot: 'Office Plot',
      ready_commercial_plot: 'Commercial Plot',
    };

    const matchesScope = (
      itemArea?: string,
      itemDistrict?: string,
      itemSection?: string,
      box?: { minX: number; maxX: number; minZ: number; maxZ: number }
    ) => {
      if (secKey) {
        if (itemSection && norm(itemSection) === secKey) return true;
        if (selectedSectionFeature && box && boxesOverlapXZ(selectedSectionFeature, box)) return true;
        return false;
      }
      if (cityKey && itemArea && norm(itemArea) !== cityKey) return false;
      if (distKey) {
        if (itemDistrict && norm(itemDistrict) === distKey) return true;
        if (selectedDistrictFeature && box && boxesOverlapXZ(selectedDistrictFeature, box)) return true;
        return false;
      }
      return true;
    };

    for (const mf of mapFeatures) {
      if (BUILDING_KINDS.has(mf.kind) && matchesScope(mf.areaCode, mf.districtName, mf.sectionName, mf)) {
        const bName = mf.buildingOrComplex?.trim() || mf.name;
        if (bName && !seen.has(bName)) {
          seen.set(bName, {
            name: bName,
            typeLabel: KIND_SHORT[mf.kind] || 'Building',
            feature: mf,
          });
        }
      }
    }
    for (const pl of plots) {
      if (pl.buildingName && matchesScope(pl.areaCode, pl.districtName, pl.sectionName, pl)) {
        if (!seen.has(pl.buildingName)) {
          seen.set(pl.buildingName, {
            name: pl.buildingName,
            typeLabel: pl.plotType === 'office' ? 'Office Plot' : pl.plotType === 'apt_building' ? 'Apt Bldg' : 'Building',
          });
        }
      }
    }

    return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [mapFeatures, plots, areaCode, districtName, sectionName, selectedSectionFeature, selectedDistrictFeature]);

  const inputCls = compact
    ? 'w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md'
    : 'w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg';

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
        {/* 1. City / Area */}
        {!hideAreaCode && (
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1 flex items-center gap-1">
              <Compass className="w-3 h-3 text-blue-700" />
              <span>1. City / Area</span>
            </label>
            <select
              value={areaCode}
              onChange={(e) => {
                onChangeAreaCode(e.target.value);
                setCustomDistrict(false);
                setCustomRoad(false);
                setCustomSection(false);
                setCustomBuilding(false);
              }}
              className={`${inputCls} font-mono`}
            >
              {cityOptions.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* 2. District (filtered by City) */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-medium text-slate-700 flex items-center gap-1">
              <MapPin className="w-3 h-3 text-blue-700" />
              <span>2. District {areaCode ? `in ${areaCode}` : ''}</span>
            </label>
            {allowCustomEntries && (
              <button
                type="button"
                onClick={() => setCustomDistrict((v) => !v)}
                className="text-[10px] font-semibold text-blue-700 hover:underline cursor-pointer"
              >
                {customDistrict ? 'List' : '+ New'}
              </button>
            )}
          </div>
          {customDistrict ? (
            <input
              type="text"
              value={districtName}
              onChange={(e) => onChangeDistrictName(e.target.value)}
              placeholder="Type new District name..."
              className={inputCls}
            />
          ) : (
            <select
              value={
                districtOptions.some((d) => d.name === districtName)
                  ? districtName
                  : districtName
                  ? '__current__'
                  : ''
              }
              onChange={(e) => {
                const v = e.target.value;
                if (v === '__custom__') {
                  setCustomDistrict(true);
                  return;
                }
                if (v !== '__current__') {
                  onChangeDistrictName(v);
                }
              }}
              className={inputCls}
            >
              <option value="">
                {districtOptions.length > 0
                  ? `— Select District (${districtOptions.length} in ${areaCode || 'City'}) —`
                  : `No districts mapped in ${areaCode || 'City'} yet`}
              </option>
              {districtName && !districtOptions.some((d) => d.name === districtName) && (
                <option value="__current__">{districtName} (Current)</option>
              )}
              {districtOptions.map((d) => (
                <option key={d.name} value={d.name}>
                  {d.name}
                </option>
              ))}
              {allowCustomEntries && <option value="__custom__">+ Enter custom District...</option>}
            </select>
          )}
        </div>

        {/* 3. Street / Road (filtered by District) */}
        {!hideRoadName && (
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-medium text-slate-700 flex items-center gap-1">
                <Route className="w-3 h-3 text-amber-700" />
                <span>3. Street {districtName ? `in ${districtName}` : ''}</span>
              </label>
              {allowCustomEntries && (
                <button
                  type="button"
                  onClick={() => setCustomRoad((v) => !v)}
                  className="text-[10px] font-semibold text-blue-700 hover:underline cursor-pointer"
                >
                  {customRoad ? 'List' : '+ New'}
                </button>
              )}
            </div>
            {customRoad ? (
              <input
                type="text"
                value={roadName}
                onChange={(e) => onChangeRoadName(e.target.value)}
                placeholder="Type new Street / Road..."
                className={inputCls}
              />
            ) : (
              <select
                value={
                  streetOptions.some((r) => r.name === roadName)
                    ? roadName
                    : roadName
                    ? '__current__'
                    : ''
                }
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === '__custom__') {
                    setCustomRoad(true);
                    return;
                  }
                  if (v !== '__current__') {
                    onChangeRoadName(v);
                  }
                }}
                className={inputCls}
              >
                <option value="">
                  {streetOptions.length > 0
                    ? `— Select Street (${streetOptions.length}) —`
                    : districtName
                    ? `No streets in ${districtName} yet`
                    : '— Select Street / Road —'}
                </option>
                {roadName && !streetOptions.some((r) => r.name === roadName) && (
                  <option value="__current__">{roadName} (Current)</option>
                )}
                {streetOptions.map((r) => (
                  <option key={r.name} value={r.name}>
                    {r.name}
                    {r.kindLabel ? ` (${r.kindLabel})` : ''}
                  </option>
                ))}
                {allowCustomEntries && <option value="__custom__">+ Enter custom Street...</option>}
              </select>
            )}
          </div>
        )}

        {/* 4. Section / Plot Area (e.g., MC03-001 — claimable by shop/bank/agent/office builders) */}
        {!hideSectionName && (
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-medium text-slate-700 flex items-center gap-1">
                <Layers className="w-3 h-3 text-cyan-700" />
                <span>4. Section / Plot Area (e.g. MC03-001)</span>
              </label>
              {allowCustomEntries && (
                <button
                  type="button"
                  onClick={() => setCustomSection((v) => !v)}
                  className="text-[10px] font-semibold text-blue-700 hover:underline cursor-pointer"
                >
                  {customSection ? 'List' : '+ New'}
                </button>
              )}
            </div>
            {customSection ? (
              <input
                type="text"
                value={sectionName}
                onChange={(e) => onChangeSectionName(e.target.value)}
                placeholder="e.g. MC03-001"
                className={`${inputCls} font-mono`}
              />
            ) : (
              <select
                value={
                  sectionOptions.some((s) => s.name === sectionName)
                    ? sectionName
                    : sectionName
                    ? '__current__'
                    : ''
                }
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === '__custom__') {
                    setCustomSection(true);
                    return;
                  }
                  if (v !== '__current__') {
                    onChangeSectionName(v);
                    const hit = sectionOptions.find((s) => s.name === v)?.feature;
                    if (hit && onSelectSectionFeature) {
                      onSelectSectionFeature(hit);
                    }
                  }
                }}
                className={inputCls}
              >
                <option value="">
                  {sectionOptions.length > 0
                    ? `— Select Section (${sectionOptions.length} Plot Areas) —`
                    : 'No sections mapped here yet'}
                </option>
                {sectionName && !sectionOptions.some((s) => s.name === sectionName) && (
                  <option value="__current__">{sectionName} (Current)</option>
                )}
                {sectionOptions.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                    {s.feature
                      ? ` · ${Math.abs(s.feature.maxX - s.feature.minX) + 1}×${Math.abs(s.feature.maxZ - s.feature.minZ) + 1} blk`
                      : ''}
                  </option>
                ))}
                {allowCustomEntries && <option value="__custom__">+ Enter custom Section (MC03-001)...</option>}
              </select>
            )}
          </div>
        )}

        {/* 5. Building / Office / Apt (AUTO based on current Section) */}
        {!hideBuildingName && (
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-medium text-slate-700 flex items-center gap-1">
                <Building2 className="w-3 h-3 text-indigo-700" />
                <span>
                  5. Building / Complex {sectionName ? `(Auto: ${sectionName})` : '(Office / Apt)'}
                </span>
              </label>
              {allowCustomEntries && (
                <button
                  type="button"
                  onClick={() => setCustomBuilding((v) => !v)}
                  className="text-[10px] font-semibold text-blue-700 hover:underline cursor-pointer"
                >
                  {customBuilding ? 'List' : '+ New'}
                </button>
              )}
            </div>
            {customBuilding ? (
              <input
                type="text"
                value={buildingName}
                onChange={(e) => onChangeBuildingName(e.target.value)}
                placeholder="Type Building / Office / Complex..."
                className={inputCls}
              />
            ) : (
              <select
                value={
                  buildingOptions.some((b) => b.name === buildingName)
                    ? buildingName
                    : buildingName
                    ? '__current__'
                    : ''
                }
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === '__custom__') {
                    setCustomBuilding(true);
                    return;
                  }
                  if (v !== '__current__') {
                    onChangeBuildingName(v);
                    const hit = buildingOptions.find((b) => b.name === v)?.feature;
                    if (hit && onSelectBuildingFeature) {
                      onSelectBuildingFeature(hit);
                    }
                  }
                }}
                className={inputCls}
              >
                <option value="">
                  {buildingOptions.length > 0
                    ? `— Select Building (${buildingOptions.length} ${sectionName ? `in ${sectionName}` : 'here'}) —`
                    : sectionName
                    ? `No buildings in ${sectionName} yet`
                    : '— Select Section first or choose Building —'}
                </option>
                {buildingName && !buildingOptions.some((b) => b.name === buildingName) && (
                  <option value="__current__">{buildingName} (Current)</option>
                )}
                {buildingOptions.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name} ({b.typeLabel})
                  </option>
                ))}
                {allowCustomEntries && (
                  <option value="__custom__">+ Enter custom Building / Complex...</option>
                )}
              </select>
            )}
          </div>
        )}

        {/* 6. Floor / Unit (optional) */}
        {!hideFloorOrUnit && onChangeFloorOrUnit && (
          <div>
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              Floor / Suite / Unit
            </label>
            <input
              type="text"
              value={floorOrUnit}
              onChange={(e) => onChangeFloorOrUnit(e.target.value)}
              placeholder="e.g. Floor 2 · Suite B"
              className={inputCls}
            />
          </div>
        )}
      </div>

      {/* Full Street Address stays free-text ("other than full address") */}
      {!hideStreetAddress && onChangeStreetAddress && (
        <div>
          <label className="block text-[11px] font-medium text-slate-700 mb-1">
            Full Street Address / Door # (Text Entry)
          </label>
          <input
            type="text"
            value={streetAddress}
            onChange={(e) => onChangeStreetAddress(e.target.value)}
            placeholder="e.g. 104 Oakridge Ave, Unit 2B, MC03-001"
            className={inputCls}
          />
        </div>
      )}
    </div>
  );
}

export function QuickAddSubParcelHint({
  sectionFeature,
  onUseSectionBounds,
}: {
  sectionFeature?: MapFeature;
  onUseSectionBounds?: (bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }) => void;
}) {
  if (!sectionFeature) return null;
  const w = Math.abs(sectionFeature.maxX - sectionFeature.minX) + 1;
  const l = Math.abs(sectionFeature.maxZ - sectionFeature.minZ) + 1;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 bg-cyan-50 border border-cyan-200 rounded-lg px-3 py-1.5 text-[11px] text-cyan-950">
      <span>
        Section <strong>{sectionFeature.name}</strong> bounds: X[{sectionFeature.minX}..{sectionFeature.maxX}] Z[{sectionFeature.minZ}..{sectionFeature.maxZ}] ({w}×{l} blocks — pieces claimable for Shop / Bank / Agent / Office)
      </span>
      {onUseSectionBounds && (
        <button
          type="button"
          onClick={() =>
            onUseSectionBounds({
              minX: sectionFeature.minX,
              maxX: Math.min(sectionFeature.maxX, sectionFeature.minX + Math.min(7, w - 1)),
              minY: sectionFeature.minY,
              maxY: sectionFeature.maxY,
              minZ: sectionFeature.minZ,
              maxZ: Math.min(sectionFeature.maxZ, sectionFeature.minZ + Math.min(7, l - 1)),
            })
          }
          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold bg-white border border-cyan-300 rounded hover:bg-cyan-100 cursor-pointer shrink-0"
        >
          <Plus className="w-3 h-3" />
          <span>Snap Starter Bit Inside {sectionFeature.name}</span>
        </button>
      )}
    </div>
  );
}
