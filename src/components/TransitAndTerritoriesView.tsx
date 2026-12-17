import React, { useMemo, useState } from 'react';
import { Footprints, Globe, Layers, Plus, Trash2, TrainFront } from 'lucide-react';
import { useCivic } from '../context/CivicContext';
import {
  CheckpointGateStatus,
  HighwayCheckpoint,
  HighwayLane,
  NetworkTier,
  RailLineStatus,
  TerritoryKind,
} from '../types/civic';
import {
  DEFAULT_HIGHWAY_LANES,
  formatCheckpointGateLabel,
  getCheckpointGateStatus,
  getHighwayLanes,
} from '../lib/transit';
import { DualCurrencyDisplay } from './ProvenanceFooter';
import { FindBar } from './FindBar';

const TIERS: NetworkTier[] = [
  'Inter-District',
  'Inter-City',
  'Inter-State',
  'International',
];

export function TransitAndTerritoriesView() {
  const {
    registry,
    territories,
    stations,
    railLines,
    highways,
    operatorSession,
    upsertDoc,
    removeDoc,
    updateRegistrySettings,
    notify,
  } = useCivic();

  const canDelete = Boolean(operatorSession?.canDeleteOrTransfer);

  const emrPerIon = registry?.emrPerIon ?? 1;
  const [tab, setTab] = useState<'rail' | 'highways' | 'territories'>('rail');

  // Territory Form
  const [terKind, setTerKind] = useState<TerritoryKind>('city');
  const [terCode, setTerCode] = useState('');
  const [terName, setTerName] = useState('');
  const [terParentId, setTerParentId] = useState('');
  const [terNotes, setTerNotes] = useState('');

  // Station Form
  const [stCode, setStCode] = useState('');
  const [stName, setStName] = useState('');
  const [stAreaCode, setStAreaCode] = useState('MC-03');
  const [stTier, setStTier] = useState<NetworkTier>('Inter-City');
  const [stAccessMode, setStAccessMode] = useState<'separate_lines' | 'shared_line_multi_tier'>('separate_lines');
  const [stTransferTo, setStTransferTo] = useState('');

  // Rail Line Form
  const [rlCode, setRlCode] = useState('');
  const [rlName, setRlName] = useState('');
  const [rlTier, setRlTier] = useState<NetworkTier>('Inter-City');
  const [rlStatus, setRlStatus] = useState<RailLineStatus>('Active');
  const [rlGovBody, setRlGovBody] = useState('Marcus State Transit Authority (MC)');
  const [rlFromStation, setRlFromStation] = useState(stations[1]?.id || '');
  const [rlToStation, setRlToStation] = useState(stations[2]?.id || '');
  const [rlTierLabel, setRlTierLabel] = useState('Standard Cart Entry');
  const [rlPriceIon, setRlPriceIon] = useState(15);

  // Inline Add Entry Tier to Existing Rail Line
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [newEntryTierLabel, setNewEntryTierLabel] = useState('');
  const [newEntryTierPrice, setNewEntryTierPrice] = useState(25);

  // Highway & Checkpoint Form
  const [hwCode, setHwCode] = useState('');
  const [hwName, setHwName] = useState('');
  const [hwTier, setHwTier] = useState<NetworkTier>('Inter-City');
  const [hwGovBody, setHwGovBody] = useState('Marcus State Highway Bureau (MC)');
  const [hwStopsRaw, setHwStopsRaw] = useState('MC-03, MC-01, MC-02');
  const [hwSegPrice, setHwSegPrice] = useState(10);

  // Inline Checkpoint Editor (Price, Gate Status, Endpoints, Bypass Origins, Assumed Gate)
  const [editingCp, setEditingCp] = useState<{
    hwId: string;
    code: string;
    fromAreaCode: string;
    toAreaCode: string;
    priceIon: string;
    gateStatus: CheckpointGateStatus;
    bypassFromOriginsRaw: string;
    chargeWhenBypassed: boolean;
    assumedTicketFrom: string;
  } | null>(null);

  // Add Checkpoint / Connector to Existing Highway
  const [addingCpHwId, setAddingCpHwId] = useState<string | null>(null);
  const [newCpCode, setNewCpCode] = useState('');
  const [newCpFrom, setNewCpFrom] = useState('MC-03');
  const [newCpTo, setNewCpTo] = useState('MC-02');
  const [newCpPrice, setNewCpPrice] = useState(0);
  const [newCpGateStatus, setNewCpGateStatus] = useState<CheckpointGateStatus>('OffOpen');
  const [newCpBypassRaw, setNewCpBypassRaw] = useState('');
  const [newCpChargeWhenBypassed, setNewCpChargeWhenBypassed] = useState(true);
  const [newCpAssumedFrom, setNewCpAssumedFrom] = useState('MC-03-01');
  const [newCpAddReverse, setNewCpAddReverse] = useState(true);

  // Inline Highway Lane Editor & Add Form
  const [addingLaneHwId, setAddingLaneHwId] = useState<string | null>(null);
  const [newLaneCode, setNewLaneCode] = useState('');
  const [newLaneName, setNewLaneName] = useState('');
  const [newLaneSurcharge, setNewLaneSurcharge] = useState(15);
  const [newLaneHomeFree, setNewLaneHomeFree] = useState(false);

  const [editingLane, setEditingLane] = useState<{
    hwId: string;
    originalCode: string;
    code: string;
    name: string;
    surchargeIon: string;
    citizenHomeFree: boolean;
  } | null>(null);

  const areas = territories.filter((t) => t.kind === 'city' || t.kind === 'special');

  // Find Bars per data section
  const [lineFind, setLineFind] = useState('');
  const [stationFind, setStationFind] = useState('');
  const [highwayFind, setHighwayFind] = useState('');
  const [territoryFind, setTerritoryFind] = useState('');

  const filteredRailLines = useMemo(() => {
    const q = lineFind.trim().toLowerCase();
    if (!q) return railLines;
    return railLines.filter((line) => {
      const stationText = line.stationIds
        .map((sid) => {
          const st = stations.find((s) => s.id === sid);
          return st ? `${st.code} ${st.name} ${st.areaCode}` : sid;
        })
        .join(' ');
      return [
        line.code,
        line.name,
        line.tier,
        line.status,
        line.governingBody,
        stationText,
        line.entryTierPrices.map((e) => `${e.tierLabel} ${e.priceIon}`).join(' '),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [railLines, stations, lineFind]);

  const filteredStations = useMemo(() => {
    const q = stationFind.trim().toLowerCase();
    if (!q) return stations;
    return stations.filter((s) =>
      [s.code, s.name, s.areaCode, s.tiersServed.join(' '), s.accessMode]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [stations, stationFind]);

  const filteredHighways = useMemo(() => {
    const q = highwayFind.trim().toLowerCase();
    if (!q) return highways;
    return highways.filter((hw) =>
      [
        hw.code,
        hw.name,
        hw.tier,
        hw.governingBody,
        hw.orderedStops.join(' '),
        hw.checkpoints.map((c) => `${c.code} ${c.fromAreaCode} ${c.toAreaCode}`).join(' '),
        getHighwayLanes(hw).map((l) => `${l.code} ${l.name}`).join(' '),
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [highways, highwayFind]);

  const filteredTerritories = useMemo(() => {
    const q = territoryFind.trim().toLowerCase();
    if (!q) return territories;
    return territories.filter((t) =>
      [t.fullCode, t.code, t.name, t.kind, t.parentCode || '', t.notes || '']
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [territories, territoryFind]);

  const handleAddTerritory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!terCode.trim() || !terName.trim()) return;
    const parent = territories.find((t) => t.id === terParentId);
    const cleanCode = terCode.trim().toUpperCase();
    let fullCode = cleanCode;
    if (terKind === 'city' && parent) {
      fullCode = `${parent.code}-${cleanCode}`;
    } else if (terKind === 'special' && parent) {
      const statePrefix = parent.fullCode.split('-')[0];
      fullCode = cleanCode.includes('-') ? cleanCode : `${statePrefix}-${cleanCode}`;
    }

    await upsertDoc(
      'territories',
      `ter_${Date.now()}`,
      {
        kind: terKind,
        code: cleanCode,
        fullCode,
        name: terName.trim(),
        parentId: parent?.id,
        parentCode: parent?.fullCode,
        notes: terNotes.trim() || undefined,
      },
      true
    );
    setTerCode('');
    setTerName('');
    setTerNotes('');
    notify(`Added ${terKind} ${fullCode} (${terName.trim()})`, 'success');
  };

  const handleAddStation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stCode.trim() || !stName.trim()) return;
    const id = `st_${Date.now()}`;
    await upsertDoc(
      'stations',
      id,
      {
        code: stCode.trim().toUpperCase(),
        name: stName.trim(),
        areaCode: stAreaCode,
        tiersServed: [stTier],
        transferStationIds: stTransferTo ? [stTransferTo] : [],
        accessMode: stAccessMode,
      },
      true
    );
    // Reciprocal link on transfer target station if selected
    if (stTransferTo) {
      const target = stations.find((s) => s.id === stTransferTo);
      if (target && !target.transferStationIds.includes(id)) {
        await upsertDoc(
          'stations',
          target.id,
          { transferStationIds: [...target.transferStationIds, id] },
          false
        );
      }
    }
    setStCode('');
    setStName('');
    notify(`Station ${stName.trim()} added in ${stAreaCode}`, 'success');
  };

  const handleAddRailLine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rlCode.trim() || !rlName.trim() || !rlFromStation || !rlToStation || rlFromStation === rlToStation) {
      notify('Select two distinct stations and enter a line code and name.', 'error');
      return;
    }
    await upsertDoc(
      'railLines',
      `rl_${Date.now()}`,
      {
        code: rlCode.trim().toUpperCase(),
        name: rlName.trim(),
        tier: rlTier,
        status: rlStatus,
        stationIds: [rlFromStation, rlToStation],
        governingBody: rlGovBody.trim() || 'Transit Authority',
        entryTierPrices: [
          {
            tierLabel: rlTierLabel.trim() || `${rlTier} Standard Entry`,
            priceIon: Math.max(0, rlPriceIon),
          },
        ],
      },
      true
    );
    setRlCode('');
    setRlName('');
    notify(`Added rail line ${rlCode.trim().toUpperCase()} (${rlStatus})`, 'success');
  };

  const handleAddEntryTier = async (lineId: string) => {
    const line = railLines.find((l) => l.id === lineId);
    if (!line || !newEntryTierLabel.trim()) return;
    if (line.entryTierPrices.length >= 10) {
      notify('Maximum 10 entry tiers per rail line.', 'error');
      return;
    }
    const next = [
      ...line.entryTierPrices,
      { tierLabel: newEntryTierLabel.trim(), priceIon: Math.max(0, newEntryTierPrice) },
    ];
    await upsertDoc('railLines', line.id, { entryTierPrices: next }, false);
    setNewEntryTierLabel('');
    setEditingLineId(null);
    notify(`Added entry tier "${newEntryTierLabel.trim()}" to ${line.code}`, 'success');
  };

  const handleRemoveEntryTier = async (lineId: string, idx: number) => {
    const line = railLines.find((l) => l.id === lineId);
    if (!line || line.entryTierPrices.length <= 1) {
      notify('A rail line must keep at least one entry tier.', 'info');
      return;
    }
    const next = line.entryTierPrices.filter((_, i) => i !== idx);
    await upsertDoc('railLines', line.id, { entryTierPrices: next }, false);
    notify(`Removed entry tier from ${line.code}`, 'info');
  };

  const handleToggleLineStatus = async (id: string, current: RailLineStatus) => {
    const next: RailLineStatus =
      current === 'Active' ? 'Digging' : current === 'Digging' ? 'Active' : 'Active';
    await upsertDoc('railLines', id, { status: next }, false);
    notify(`Line status updated to ${next}`, 'success');
  };

  const handleAddHighway = async (e: React.FormEvent) => {
    e.preventDefault();
    const stops = hwStopsRaw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    if (!hwCode.trim() || !hwName.trim() || stops.length < 2) {
      notify('Enter highway code, name, and at least 2 comma-separated stop codes (e.g. MC-03, MC-01, MC-02).', 'error');
      return;
    }

    const checkpoints: HighwayCheckpoint[] = [];
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i];
      const b = stops[i + 1];
      const bShort = b.includes('-') ? b.split('-')[1] : b;
      const aShort = a.includes('-') ? a.split('-')[1] : a;
      checkpoints.push({
        code: `${a}-${bShort}`,
        fromAreaCode: a,
        toAreaCode: b,
        segmentPriceIon: Math.max(0, Math.floor(hwSegPrice)),
        vipLaneEnabled: true,
      });
      checkpoints.push({
        code: `${b}-${aShort}`,
        fromAreaCode: b,
        toAreaCode: a,
        segmentPriceIon: Math.max(0, Math.floor(hwSegPrice)),
        vipLaneEnabled: true,
      });
    }

    await upsertDoc(
      'highways',
      `hw_${Date.now()}`,
      {
        code: hwCode.trim().toUpperCase(),
        name: hwName.trim(),
        tier: hwTier,
        governingBody: hwGovBody.trim() || 'Highway Bureau',
        orderedStops: stops,
        checkpoints,
        lanes: DEFAULT_HIGHWAY_LANES,
      },
      true
    );
    setHwCode('');
    setHwName('');
    notify(`Created highway ${hwCode.trim().toUpperCase()} with ${checkpoints.length} directional checkpoints`, 'success');
  };

  const handleSaveCheckpoint = async (e: React.FormEvent, hwId: string, cpCode: string) => {
    e.preventDefault();
    if (!editingCp || editingCp.hwId !== hwId || editingCp.code !== cpCode) return;
    const hw = highways.find((h) => h.id === hwId);
    if (!hw) return;

    const raw = Number(editingCp.priceIon);
    if (!Number.isFinite(raw) || raw < 0) {
      notify('Enter a valid non-negative ION price.', 'error');
      return;
    }
    const nextPriceIon = editingCp.gateStatus === 'FreeOpen' ? 0 : Math.floor(raw);
    const fromArea = editingCp.fromAreaCode.trim().toUpperCase();
    const toArea = editingCp.toAreaCode.trim().toUpperCase();
    if (!fromArea || !toArea || fromArea === toArea) {
      notify('Enter distinct From and To area codes.', 'error');
      return;
    }
    const bypassList = editingCp.bypassFromOriginsRaw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    const assumedFrom = editingCp.assumedTicketFrom.trim().toUpperCase();

    const nextCheckpoints = hw.checkpoints.map((c) =>
      c.code === cpCode
        ? {
            ...c,
            fromAreaCode: fromArea,
            toAreaCode: toArea,
            segmentPriceIon: nextPriceIon,
            gateStatus: editingCp.gateStatus,
            bypassFromOrigins: bypassList,
            chargeWhenBypassed: editingCp.chargeWhenBypassed,
            assumedTicketFrom: assumedFrom || undefined,
          }
        : c
    );
    const stopSet = new Set(hw.orderedStops);
    stopSet.add(fromArea);
    stopSet.add(toArea);
    await upsertDoc(
      'highways',
      hw.id,
      { checkpoints: nextCheckpoints, orderedStops: Array.from(stopSet) },
      false
    );
    setEditingCp(null);
    notify(
      `Updated ${cpCode}: ${formatCheckpointGateLabel(editingCp.gateStatus)} · ${nextPriceIon} ION`,
      'success'
    );
  };

  const handleAddCheckpointToHighway = async (e: React.FormEvent, hwId: string) => {
    e.preventDefault();
    const hw = highways.find((h) => h.id === hwId);
    if (!hw) return;
    const code = newCpCode.trim().toUpperCase();
    const fromArea = newCpFrom.trim().toUpperCase();
    const toArea = newCpTo.trim().toUpperCase();
    if (!code || !fromArea || !toArea || fromArea === toArea) {
      notify('Enter checkpoint code and distinct From / To areas.', 'error');
      return;
    }
    if (hw.checkpoints.some((c) => c.code.toUpperCase() === code)) {
      notify(`Checkpoint ${code} already exists on ${hw.code}.`, 'error');
      return;
    }
    if (hw.checkpoints.length + (newCpAddReverse ? 2 : 1) > 60) {
      notify('Maximum 60 checkpoints per highway.', 'error');
      return;
    }

    const priceIon = newCpGateStatus === 'FreeOpen' ? 0 : Math.max(0, Math.floor(newCpPrice));
    const bypassList = newCpBypassRaw
      .split(',')
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    const assumed = newCpAssumedFrom.trim().toUpperCase();

    const added: HighwayCheckpoint[] = [
      {
        code,
        fromAreaCode: fromArea,
        toAreaCode: toArea,
        segmentPriceIon: priceIon,
        vipLaneEnabled: newCpGateStatus !== 'FreeOpen',
        gateStatus: newCpGateStatus,
        ...(bypassList.length > 0
          ? {
              bypassFromOrigins: bypassList,
              chargeWhenBypassed: newCpChargeWhenBypassed,
            }
          : {}),
        ...(assumed ? { assumedTicketFrom: assumed } : {}),
      },
    ];

    if (newCpAddReverse) {
      const aShort = fromArea.includes('-') ? fromArea.split('-').slice(-1)[0] : fromArea;
      const revCode = `${code}-REV`.startsWith(`${toArea}`)
        ? `${code}-REV`
        : `${toArea}-${aShort}`;
      const uniqueRev = hw.checkpoints.some((c) => c.code === revCode) || revCode === code
        ? `${code}-REV`
        : revCode;
      added.push({
        code: uniqueRev,
        fromAreaCode: toArea,
        toAreaCode: fromArea,
        segmentPriceIon: priceIon,
        vipLaneEnabled: newCpGateStatus !== 'FreeOpen',
        gateStatus: newCpGateStatus,
        ...(bypassList.length > 0
          ? {
              bypassFromOrigins: bypassList,
              chargeWhenBypassed: newCpChargeWhenBypassed,
            }
          : {}),
      });
    }

    const stopSet = new Set(hw.orderedStops);
    stopSet.add(fromArea);
    stopSet.add(toArea);

    await upsertDoc(
      'highways',
      hw.id,
      {
        checkpoints: [...hw.checkpoints, ...added],
        orderedStops: Array.from(stopSet),
      },
      false
    );
    setAddingCpHwId(null);
    setNewCpCode('');
    notify(`Added checkpoint ${added.map((c) => c.code).join(' & ')} to ${hw.code}`, 'success');
  };

  const handleRemoveCheckpoint = async (hwId: string, cpCode: string) => {
    const hw = highways.find((h) => h.id === hwId);
    if (!hw || hw.checkpoints.length <= 1) {
      notify('A highway must keep at least one checkpoint.', 'info');
      return;
    }
    const nextCheckpoints = hw.checkpoints.filter((c) => c.code !== cpCode);
    await upsertDoc('highways', hw.id, { checkpoints: nextCheckpoints }, false);
    notify(`Removed checkpoint ${cpCode}`, 'info');
  };

  const handleAddHighwayLane = async (e: React.FormEvent, hwId: string) => {
    e.preventDefault();
    const hw = highways.find((h) => h.id === hwId);
    if (!hw) return;
    const code = newLaneCode.trim().toUpperCase();
    const name = newLaneName.trim();
    if (!code || !name) {
      notify('Enter a lane code and name.', 'error');
      return;
    }
    const currentLanes = getHighwayLanes(hw);
    if (currentLanes.some((l) => l.code.toUpperCase() === code)) {
      notify(`Lane code ${code} already exists on ${hw.code}.`, 'error');
      return;
    }
    const nextLane: HighwayLane = {
      code,
      name,
      surchargeIon: newLaneHomeFree ? 0 : Math.max(0, Math.floor(newLaneSurcharge)),
      citizenHomeFree: newLaneHomeFree,
    };
    await upsertDoc('highways', hw.id, { lanes: [...currentLanes, nextLane] }, false);
    setAddingLaneHwId(null);
    setNewLaneCode('');
    setNewLaneName('');
    setNewLaneSurcharge(15);
    setNewLaneHomeFree(false);
    notify(`Added lane "${name}" (${code}) to ${hw.code}`, 'success');
  };

  const handleSaveLaneSurcharge = async (
    e: React.FormEvent,
    hwId: string,
    originalCode: string
  ) => {
    e.preventDefault();
    if (!editingLane || editingLane.hwId !== hwId || editingLane.originalCode !== originalCode) return;
    const hw = highways.find((h) => h.id === hwId);
    if (!hw) return;
    const nextCode = editingLane.code.trim().toUpperCase();
    const nextName = editingLane.name.trim();
    if (!nextCode || !nextName) {
      notify('Enter both a lane code and a lane name.', 'error');
      return;
    }
    const raw = Number(editingLane.surchargeIon);
    if (!Number.isFinite(raw) || raw < 0) {
      notify('Enter a valid non-negative ION surcharge.', 'error');
      return;
    }
    const nextSurcharge = editingLane.citizenHomeFree ? 0 : Math.floor(raw);
    const currentLanes = getHighwayLanes(hw);
    if (
      nextCode !== originalCode &&
      currentLanes.some((l) => l.code.toUpperCase() === nextCode)
    ) {
      notify(`Another lane already uses code ${nextCode}.`, 'error');
      return;
    }
    const nextLanes = currentLanes.map((l) =>
      l.code === originalCode
        ? {
            ...l,
            code: nextCode,
            name: nextName,
            surchargeIon: nextSurcharge,
            citizenHomeFree: editingLane.citizenHomeFree,
          }
        : l
    );
    await upsertDoc('highways', hw.id, { lanes: nextLanes }, false);
    setEditingLane(null);
    notify(`Updated lane "${nextName}" (${nextCode})`, 'success');
  };

  const handleRemoveHighwayLane = async (hwId: string, laneCode: string) => {
    const hw = highways.find((h) => h.id === hwId);
    if (!hw) return;
    const currentLanes = getHighwayLanes(hw);
    if (currentLanes.length <= 1) {
      notify('A highway must keep at least one lane.', 'info');
      return;
    }
    const nextLanes = currentLanes.filter((l) => l.code !== laneCode);
    await upsertDoc('highways', hw.id, { lanes: nextLanes }, false);
    notify(`Removed lane ${laneCode} from ${hw.code}`, 'info');
  };

  const handleUpdateTierPrice = async (tier: NetworkTier, newPriceIon: number) => {
    const next = (registry?.tierConfigs || []).map((t) =>
      t.tier === tier ? { ...t, basePriceIon: Math.max(0, newPriceIon) } : t
    );
    await updateRegistrySettings({ tierConfigs: next });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            Dynamic Transit Network &amp; Territory Hierarchy
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Add nations, states, cities, special areas (MC-CK), station-linked 4-tier rail lines, and segmented walking highways anytime.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          {(
            [
              ['rail', `Train & Stations (${railLines.length})`],
              ['highways', `Walking Highways (${highways.length})`],
              ['territories', `Areas & Codes (${territories.length})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                tab === key
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* TRAIN / PERSONAL CART NETWORK TAB */}
      {tab === 'rail' && (
        <div className="space-y-6">
          {/* 4-Tier Governance & Pricing Config */}
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <h3 className="text-sm font-semibold text-slate-900 mb-3">
              4-Level Network Hierarchy &amp; Editable Tier Base Pricing
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {(registry?.tierConfigs || []).map((tc) => (
                <div key={tc.tier} className="border border-slate-200 rounded-lg p-3.5 space-y-2">
                  <p className="text-xs font-bold text-slate-900">{tc.tier}</p>
                  <p className="text-[11px] text-slate-500">{tc.governingLevel}</p>
                  <div className="flex items-center gap-1.5 pt-1">
                    <input
                      type="number"
                      min={0}
                      defaultValue={tc.basePriceIon}
                      onBlur={(e) => void handleUpdateTierPrice(tc.tier, Number(e.target.value))}
                      className="w-20 px-2 py-1 text-xs font-mono border border-slate-300 rounded"
                    />
                    <span className="text-xs font-mono text-slate-500">ION base</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Rail Lines List + Add Line */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <TrainFront className="w-4 h-4 text-blue-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Rail / Personal Cart Lines ({railLines.filter((l) => l.status === 'Active').length} Active ·{' '}
                {railLines.filter((l) => l.status === 'Digging').length} Digging)
              </h3>
            </div>

            <form
              onSubmit={(e) => void handleAddRailLine(e)}
              className="grid grid-cols-1 md:grid-cols-7 gap-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3.5 items-end"
            >
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Line Code</label>
                <input type="text" required value={rlCode} onChange={(e) => setRlCode(e.target.value)} placeholder="MC31-L5" className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] text-slate-600 mb-1">Line Name</label>
                <input type="text" required value={rlName} onChange={(e) => setRlName(e.target.value)} placeholder="MC-03 Express Tunnel" className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Tier</label>
                <select value={rlTier} onChange={(e) => setRlTier(e.target.value as NetworkTier)} className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md">
                  {TIERS.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Status</label>
                <select value={rlStatus} onChange={(e) => setRlStatus(e.target.value as RailLineStatus)} className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md">
                  <option value="Active">Active</option>
                  <option value="Digging">Digging</option>
                  <option value="Maintenance">Maintenance</option>
                  <option value="Planned">Planned</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Entry ION</label>
                <input type="number" min={0} value={rlPriceIon} onChange={(e) => setRlPriceIon(Number(e.target.value))} className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md" />
              </div>
              <button type="submit" className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 cursor-pointer whitespace-nowrap">
                + Add Line
              </button>
              <div className="md:col-span-3">
                <label className="block text-[11px] text-slate-600 mb-1">Station A</label>
                <select value={rlFromStation} onChange={(e) => setRlFromStation(e.target.value)} className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md">
                  {stations.map((s) => <option key={s.id} value={s.id}>{s.areaCode} — {s.name} ({s.code})</option>)}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] text-slate-600 mb-1">Station B</label>
                <select value={rlToStation} onChange={(e) => setRlToStation(e.target.value)} className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md">
                  {stations.map((s) => <option key={s.id} value={s.id}>{s.areaCode} — {s.name} ({s.code})</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Initial Entry Tier</label>
                <input type="text" value={rlTierLabel} onChange={(e) => setRlTierLabel(e.target.value)} placeholder="Standard Cart" className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Governing Body</label>
                <input type="text" value={rlGovBody} onChange={(e) => setRlGovBody(e.target.value)} className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md" />
              </div>
            </form>

            <FindBar
              value={lineFind}
              onChange={setLineFind}
              placeholder="Find rail lines by code, name, tier, status, station, or governing body..."
              matchCount={filteredRailLines.length}
              totalCount={railLines.length}
              compact
            />

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-y border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 px-3">Code</th>
                    <th className="py-2 px-3">Line &amp; Governing Body</th>
                    <th className="py-2 px-3">Tier</th>
                    <th className="py-2 px-3">Connected Stations</th>
                    <th className="py-2 px-3">Entry Tiers / Price</th>
                    <th className="py-2 px-3">Status</th>
                    <th className="py-2 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRailLines.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-5 px-3 text-center text-slate-400">
                        No rail lines match your search.
                      </td>
                    </tr>
                  ) : (
                    filteredRailLines.map((line) => (
                    <tr key={line.id}>
                      <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">{line.code}</td>
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-slate-900">{line.name}</div>
                        <div className="text-[11px] text-slate-500">{line.governingBody}</div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">{line.tier}</td>
                      <td className="py-2.5 px-3 font-mono text-slate-600">
                        {line.stationIds
                          .map((sid) => stations.find((s) => s.id === sid)?.code || sid)
                          .join(' ↔ ')}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-slate-700 space-y-1">
                        {line.entryTierPrices.map((et, i) => (
                          <div key={i} className="flex items-center justify-between gap-2">
                            <span>
                              {et.tierLabel}: <strong>{et.priceIon} ION</strong>
                            </span>
                            {line.entryTierPrices.length > 1 && (
                              <button
                                type="button"
                                onClick={() => void handleRemoveEntryTier(line.id, i)}
                                title="Remove entry tier"
                                className="text-slate-400 hover:text-red-700 cursor-pointer"
                              >
                                ×
                              </button>
                            )}
                          </div>
                        ))}
                        {editingLineId === line.id ? (
                          <div className="pt-1.5 flex items-center gap-1.5 font-sans">
                            <input
                              type="text"
                              value={newEntryTierLabel}
                              onChange={(e) => setNewEntryTierLabel(e.target.value)}
                              placeholder="Tier name (e.g. VIP Cart)"
                              className="w-32 px-2 py-1 text-[11px] bg-white border border-slate-300 rounded"
                            />
                            <input
                              type="number"
                              min={0}
                              value={newEntryTierPrice}
                              onChange={(e) => setNewEntryTierPrice(Number(e.target.value))}
                              className="w-16 px-2 py-1 text-[11px] font-mono bg-white border border-slate-300 rounded"
                            />
                            <button
                              type="button"
                              onClick={() => void handleAddEntryTier(line.id)}
                              className="px-2 py-1 text-[11px] font-medium text-white bg-blue-700 rounded hover:bg-blue-800 cursor-pointer"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingLineId(null)}
                              className="px-1.5 py-1 text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingLineId(line.id);
                              setNewEntryTierLabel('');
                              setNewEntryTierPrice(25);
                            }}
                            className="font-sans text-[11px] text-blue-700 hover:underline cursor-pointer"
                          >
                            + Add Line Tier
                          </button>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`font-medium ${
                            line.status === 'Active'
                              ? 'text-emerald-700'
                              : line.status === 'Digging'
                              ? 'text-amber-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {line.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void handleToggleLineStatus(line.id, line.status)}
                          className="text-blue-700 hover:underline cursor-pointer"
                        >
                          {line.status === 'Active' ? 'Set Digging' : 'Set Active'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void removeDoc('railLines', line.id)}
                          className="text-slate-400 hover:text-red-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 inline" />
                        </button>
                      </td>
                    </tr>
                  ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Stations & Transfer Hub Links */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Named Stations &amp; Multi-Tier Transfer Links ({stations.length})
            </h3>
            <form
              onSubmit={(e) => void handleAddStation(e)}
              className="grid grid-cols-1 md:grid-cols-6 gap-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3.5 items-end"
            >
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Code</label>
                <input type="text" required value={stCode} onChange={(e) => setStCode(e.target.value)} placeholder="MC03-D2" className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md" />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] text-slate-600 mb-1">Station Name</label>
                <input type="text" required value={stName} onChange={(e) => setStName(e.target.value)} placeholder="East Ridge Cart Station" className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md" />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Area</label>
                <select value={stAreaCode} onChange={(e) => setStAreaCode(e.target.value)} className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md">
                  {areas.map((a) => <option key={a.id} value={a.fullCode}>{a.fullCode}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Primary Tier</label>
                <select value={stTier} onChange={(e) => setStTier(e.target.value as NetworkTier)} className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md">
                  {TIERS.map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </div>
              <button type="submit" className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 cursor-pointer whitespace-nowrap">
                + Add Station
              </button>
              <div className="md:col-span-3">
                <label className="block text-[11px] text-slate-600 mb-1">Transfer Link to Higher/Local Station (Optional)</label>
                <select value={stTransferTo} onChange={(e) => setStTransferTo(e.target.value)} className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md">
                  <option value="">None</option>
                  {stations.map((s) => <option key={s.id} value={s.id}>{s.areaCode} — {s.name} ({s.code})</option>)}
                </select>
              </div>
              <div className="md:col-span-3">
                <label className="block text-[11px] text-slate-600 mb-1">Tier Access Mode</label>
                <select value={stAccessMode} onChange={(e) => setStAccessMode(e.target.value as 'separate_lines' | 'shared_line_multi_tier')} className="w-full px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-md">
                  <option value="separate_lines">Separate lines per tier</option>
                  <option value="shared_line_multi_tier">One line with multiple entry tiers</option>
                </select>
              </div>
            </form>

            <FindBar
              value={stationFind}
              onChange={setStationFind}
              placeholder="Find stations by code, name, area code, or tier..."
              matchCount={filteredStations.length}
              totalCount={stations.length}
              compact
            />

            {filteredStations.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-4">
                No stations match your search.
              </p>
            ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredStations.map((s) => (
                <div key={s.id} className="border border-slate-200 rounded-lg p-3.5 text-xs space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-mono font-semibold text-blue-700">
                      {s.code} · {s.areaCode}
                    </span>
                    <button
                      type="button"
                      onClick={() => void removeDoc('stations', s.id)}
                      className="text-slate-400 hover:text-red-700 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <p className="font-semibold text-slate-900">{s.name}</p>
                  <p className="text-slate-600">Tiers: {s.tiersServed.join(', ')}</p>
                  <p className="text-slate-500">
                    Mode: {s.accessMode === 'separate_lines' ? 'Separate lines per tier' : 'Shared line, multi-tier entry'}
                  </p>
                  {s.transferStationIds.length > 0 && (
                    <p className="font-mono text-[11px] text-slate-600 pt-1">
                      Transfers to:{' '}
                      {s.transferStationIds
                        .map((tid) => stations.find((x) => x.id === tid)?.code || tid)
                        .join(', ')}
                    </p>
                  )}
                </div>
              ))}
            </div>
            )}
          </div>
        </div>
      )}

      {/* WALKING HIGHWAYS & CHECKPOINTS TAB */}
      {tab === 'highways' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => void handleAddHighway(e)}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <Footprints className="w-4 h-4 text-emerald-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Create Walking Highway &amp; Auto-Generate Directional Checkpoints
              </h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-xs text-slate-700 mb-1">Highway Code</label>
                <input type="text" required value={hwCode} onChange={(e) => setHwCode(e.target.value)} placeholder="MC-405-HW" className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Highway Name</label>
                <input type="text" required value={hwName} onChange={(e) => setHwName(e.target.value)} placeholder="Federal Southern Walk" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Ordered Stops (Comma-separated)</label>
                <input type="text" required value={hwStopsRaw} onChange={(e) => setHwStopsRaw(e.target.value)} placeholder="MC-03, MC-01, MC-02" className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Default Segment Fee (ION)</label>
                <input type="number" min={0} value={hwSegPrice} onChange={(e) => setHwSegPrice(Number(e.target.value))} className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg" />
              </div>
              <button type="submit" className="px-4 py-2 text-xs font-medium text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer whitespace-nowrap">
                + Add Highway
              </button>
            </div>
          </form>

          <FindBar
            value={highwayFind}
            onChange={setHighwayFind}
            placeholder="Find highways by code, name, stop, checkpoint (e.g. MC-03-01), or lane..."
            matchCount={filteredHighways.length}
            totalCount={highways.length}
          />

          {filteredHighways.length === 0 && (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              No walking highways match your search.
            </div>
          )}

          {filteredHighways.map((hw) => (
            <div key={hw.id} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-mono font-semibold text-emerald-700">
                    {hw.code} · {hw.tier}
                  </p>
                  <h3 className="text-base font-bold text-slate-900 mt-0.5">{hw.name}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {hw.governingBody} · Stops: <span className="font-mono text-slate-800">{hw.orderedStops.join(' → ')}</span>
                  </p>
                </div>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => void removeDoc('highways', hw.id)}
                    className="text-xs text-slate-400 hover:text-red-700 cursor-pointer"
                  >
                    Delete Highway
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-800">
                  Checkpoints &amp; Connectors ({hw.checkpoints.length})
                </p>
                <button
                  type="button"
                  onClick={() => setAddingCpHwId(addingCpHwId === hw.id ? null : hw.id)}
                  className="text-xs font-medium text-emerald-700 hover:underline cursor-pointer whitespace-nowrap"
                >
                  {addingCpHwId === hw.id ? 'Cancel Add Checkpoint' : '+ Add Checkpoint / Free Connector'}
                </button>
              </div>

              {addingCpHwId === hw.id && (
                <form
                  onSubmit={(e) => void handleAddCheckpointToHighway(e, hw.id)}
                  className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 grid grid-cols-1 sm:grid-cols-6 gap-2.5 items-end text-xs"
                >
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Checkpoint Code</label>
                    <input
                      type="text"
                      required
                      value={newCpCode}
                      onChange={(e) => setNewCpCode(e.target.value)}
                      placeholder="MC-03-02 or MC-02-RC"
                      className="w-full px-2.5 py-1.5 font-mono uppercase bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">From Area</label>
                    <input
                      type="text"
                      required
                      value={newCpFrom}
                      onChange={(e) => setNewCpFrom(e.target.value)}
                      placeholder="MC-03 or MC-02"
                      className="w-full px-2.5 py-1.5 font-mono uppercase bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">To Area</label>
                    <input
                      type="text"
                      required
                      value={newCpTo}
                      onChange={(e) => setNewCpTo(e.target.value)}
                      placeholder="MC-02 or MC-02-RC"
                      className="w-full px-2.5 py-1.5 font-mono uppercase bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Gate Mode</label>
                    <select
                      value={newCpGateStatus}
                      onChange={(e) => {
                        const mode = e.target.value as CheckpointGateStatus;
                        setNewCpGateStatus(mode);
                        if (mode === 'FreeOpen') setNewCpPrice(0);
                      }}
                      className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded"
                    >
                      <option value="Active">Active Gate (Manned)</option>
                      <option value="OffOpen">Off / Gates Open (Highway Ticket Assumed)</option>
                      <option value="FreeOpen">Free Open Connector (0 ION)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Toll (ION)</label>
                    <input
                      type="number"
                      min={0}
                      disabled={newCpGateStatus === 'FreeOpen'}
                      value={newCpGateStatus === 'FreeOpen' ? 0 : newCpPrice}
                      onChange={(e) => setNewCpPrice(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 font-mono bg-white border border-slate-300 rounded disabled:bg-slate-100"
                    />
                  </div>
                  <button
                    type="submit"
                    className="px-3 py-1.5 font-medium text-white bg-emerald-700 rounded hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
                  >
                    Add Gate
                  </button>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-slate-600 mb-1">
                      Bypassed For Origins (Comma-separated, optional)
                    </label>
                    <input
                      type="text"
                      value={newCpBypassRaw}
                      onChange={(e) => setNewCpBypassRaw(e.target.value)}
                      placeholder="e.g. MC-03"
                      className="w-full px-2.5 py-1.5 font-mono uppercase bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-slate-600 mb-1">
                      Upstream Assumed Ticket Gate (if Off/Open)
                    </label>
                    <input
                      type="text"
                      value={newCpAssumedFrom}
                      onChange={(e) => setNewCpAssumedFrom(e.target.value)}
                      placeholder="e.g. MC-03-01"
                      className="w-full px-2.5 py-1.5 font-mono uppercase bg-white border border-slate-300 rounded"
                    />
                  </div>
                  <label className="sm:col-span-2 inline-flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newCpAddReverse}
                      onChange={(e) => setNewCpAddReverse(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>Also add reverse direction link</span>
                  </label>
                  <label className="sm:col-span-4 inline-flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newCpChargeWhenBypassed}
                      onChange={(e) => setNewCpChargeWhenBypassed(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>Charge toll even when bypassed (highway use fee &amp; Claim log)</span>
                  </label>
                </form>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {hw.checkpoints.map((cp) => {
                  const isEditing = editingCp?.hwId === hw.id && editingCp?.code === cp.code;
                  const gateStatus = getCheckpointGateStatus(cp);
                  const draftIon = isEditing
                    ? editingCp.gateStatus === 'FreeOpen'
                      ? 0
                      : Math.max(0, Math.floor(Number(editingCp.priceIon) || 0))
                    : gateStatus === 'FreeOpen'
                    ? 0
                    : cp.segmentPriceIon;

                  return (
                    <div
                      key={cp.code}
                      className={`border rounded-lg p-3 text-xs space-y-2 transition-colors ${
                        isEditing
                          ? 'border-emerald-300 bg-emerald-50/40'
                          : gateStatus === 'OffOpen'
                          ? 'border-amber-200 bg-amber-50/30'
                          : gateStatus === 'FreeOpen'
                          ? 'border-emerald-200 bg-emerald-50/30'
                          : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-mono font-semibold text-slate-900">{cp.code}</p>
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${
                                gateStatus === 'OffOpen'
                                  ? 'bg-amber-100 text-amber-900 border-amber-300'
                                  : gateStatus === 'FreeOpen'
                                  ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                                  : 'bg-blue-50 text-blue-800 border-blue-200'
                              }`}
                            >
                              {formatCheckpointGateLabel(gateStatus)}
                            </span>
                          </div>
                          <p className="font-mono text-slate-500">
                            {cp.fromAreaCode} → {cp.toAreaCode}
                          </p>
                          {cp.bypassFromOrigins && cp.bypassFromOrigins.length > 0 && (
                            <p className="text-[11px] font-mono text-slate-600">
                              Skips traffic from: {cp.bypassFromOrigins.join(', ')} ·{' '}
                              <span
                                className={
                                  cp.chargeWhenBypassed === false
                                    ? 'text-blue-700 font-semibold'
                                    : 'text-indigo-700 font-semibold'
                                }
                              >
                                {cp.chargeWhenBypassed === false
                                  ? 'Bypass Free (0 ION)'
                                  : 'Bypass Toll Charged'}
                              </span>
                            </p>
                          )}
                          {gateStatus === 'OffOpen' && cp.assumedTicketFrom && (
                            <p className="text-[11px] font-mono text-amber-800">
                              Assumes ticket from: {cp.assumedTicketFrom}
                            </p>
                          )}
                        </div>
                        {!isEditing && (
                          <div className="text-right space-y-1 shrink-0">
                            <DualCurrencyDisplay
                              compact
                              ion={gateStatus === 'FreeOpen' ? 0 : cp.segmentPriceIon}
                              emrPerIon={emrPerIon}
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingCp({
                                    hwId: hw.id,
                                    code: cp.code,
                                    fromAreaCode: cp.fromAreaCode,
                                    toAreaCode: cp.toAreaCode,
                                    priceIon: String(cp.segmentPriceIon),
                                    gateStatus,
                                    bypassFromOriginsRaw: (cp.bypassFromOrigins || []).join(', '),
                                    chargeWhenBypassed: cp.chargeWhenBypassed ?? true,
                                    assumedTicketFrom: cp.assumedTicketFrom || '',
                                  })
                                }
                                className="text-[11px] font-medium text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
                              >
                                Configure
                              </button>
                              {canDelete && hw.checkpoints.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => void handleRemoveCheckpoint(hw.id, cp.code)}
                                  title="Remove checkpoint"
                                  className="text-slate-400 hover:text-red-700 cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3 inline" />
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      {isEditing && (
                        <form
                          onSubmit={(e) => void handleSaveCheckpoint(e, hw.id, cp.code)}
                          className="pt-2 border-t border-emerald-200/80 space-y-2"
                        >
                          <div className="grid grid-cols-2 gap-1.5">
                            <div>
                              <label className="block text-[10px] text-slate-600 mb-0.5">From Area</label>
                              <input
                                type="text"
                                required
                                value={editingCp.fromAreaCode}
                                onChange={(e) =>
                                  setEditingCp({ ...editingCp, fromAreaCode: e.target.value })
                                }
                                className="w-full px-2 py-1 text-[11px] font-mono uppercase bg-white border border-slate-300 rounded"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] text-slate-600 mb-0.5">To Area</label>
                              <input
                                type="text"
                                required
                                value={editingCp.toAreaCode}
                                onChange={(e) =>
                                  setEditingCp({ ...editingCp, toAreaCode: e.target.value })
                                }
                                className="w-full px-2 py-1 text-[11px] font-mono uppercase bg-white border border-slate-300 rounded"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="block text-[10px] text-slate-600 mb-0.5">Gate Status</label>
                            <select
                              value={editingCp.gateStatus}
                              onChange={(e) =>
                                setEditingCp({
                                  ...editingCp,
                                  gateStatus: e.target.value as CheckpointGateStatus,
                                  priceIon:
                                    e.target.value === 'FreeOpen' ? '0' : editingCp.priceIon,
                                })
                              }
                              className="w-full px-2 py-1 text-[11px] bg-white border border-slate-300 rounded"
                            >
                              <option value="Active">Active Gate (Manned Ticket Check)</option>
                              <option value="OffOpen">Off / Gates Open (Highway Ticket Assumed)</option>
                              <option value="FreeOpen">Free Open Connector (0 ION)</option>
                            </select>
                          </div>

                          <div>
                            <label className="block text-[10px] text-slate-600 mb-0.5">
                              Bypassed For Origins (comma-separated, e.g. MC-03)
                            </label>
                            <input
                              type="text"
                              value={editingCp.bypassFromOriginsRaw}
                              onChange={(e) =>
                                setEditingCp({
                                  ...editingCp,
                                  bypassFromOriginsRaw: e.target.value,
                                })
                              }
                              placeholder="MC-03"
                              className="w-full px-2 py-1 text-[11px] font-mono uppercase bg-white border border-slate-300 rounded"
                            />
                          </div>

                          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer pt-0.5">
                            <input
                              type="checkbox"
                              checked={editingCp.chargeWhenBypassed}
                              onChange={(e) =>
                                setEditingCp({
                                  ...editingCp,
                                  chargeWhenBypassed: e.target.checked,
                                })
                              }
                              className="rounded border-slate-300"
                            />
                            <span>Charge toll even when bypassed (highway use)</span>
                          </label>

                          {editingCp.gateStatus === 'OffOpen' && (
                            <div>
                              <label className="block text-[10px] text-slate-600 mb-0.5">
                                Upstream Active Ticket Gate
                              </label>
                              <input
                                type="text"
                                value={editingCp.assumedTicketFrom}
                                onChange={(e) =>
                                  setEditingCp({
                                    ...editingCp,
                                    assumedTicketFrom: e.target.value,
                                  })
                                }
                                placeholder="e.g. MC-03-01"
                                className="w-full px-2 py-1 text-[11px] font-mono uppercase bg-white border border-slate-300 rounded"
                              />
                            </div>
                          )}

                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={0}
                              step={1}
                              required
                              disabled={editingCp.gateStatus === 'FreeOpen'}
                              value={editingCp.gateStatus === 'FreeOpen' ? '0' : editingCp.priceIon}
                              onChange={(e) =>
                                setEditingCp({ ...editingCp, priceIon: e.target.value })
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') setEditingCp(null);
                              }}
                              className="w-24 px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded disabled:bg-slate-100"
                            />
                            <span className="font-mono text-[11px] text-slate-600">ION</span>
                            <div className="ml-auto flex items-center gap-1.5">
                              <button
                                type="submit"
                                className="px-2.5 py-1 text-[11px] font-medium text-white bg-emerald-700 rounded hover:bg-emerald-800 cursor-pointer whitespace-nowrap"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingCp(null)}
                                className="px-1.5 py-1 text-[11px] text-slate-600 hover:text-slate-900 cursor-pointer whitespace-nowrap"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-slate-500">
                            <span>Live rate preview:</span>
                            <DualCurrencyDisplay compact ion={draftIon} emrPerIon={emrPerIon} />
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Highway Lanes (Faster Express / VIP / Citizen Last-Stop Free Arrival) */}
              <div className="pt-4 border-t border-slate-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-blue-700" />
                    <h4 className="text-xs font-semibold text-slate-900">
                      Highway Lanes (Paid Fast/VIP &amp; Citizen Home-City Last-Stop Arrival)
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setAddingLaneHwId(addingLaneHwId === hw.id ? null : hw.id)
                    }
                    className="text-xs font-medium text-blue-700 hover:underline cursor-pointer whitespace-nowrap"
                  >
                    {addingLaneHwId === hw.id ? 'Cancel Add Lane' : '+ Add Highway Lane'}
                  </button>
                </div>

                {addingLaneHwId === hw.id && (
                  <form
                    onSubmit={(e) => void handleAddHighwayLane(e, hw.id)}
                    className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-medium text-slate-500 mr-1">
                        Quick Presets (or type any custom name):
                      </span>
                      {[
                        { code: 'NONVIP', name: 'Non-VIP / Standard', fee: 0, homeFree: false },
                        { code: 'FAST', name: 'Fast Lane', fee: 10, homeFree: false },
                        { code: 'VIP', name: 'VIP Express', fee: 25, homeFree: false },
                        { code: 'EX-VIP', name: 'EX-VIP (Express VIP)', fee: 40, homeFree: false },
                        { code: 'DELUXE', name: 'Deluxe Corridor', fee: 60, homeFree: false },
                      ].map((p) => (
                        <button
                          key={p.code}
                          type="button"
                          onClick={() => {
                            setNewLaneCode(p.code);
                            setNewLaneName(p.name);
                            setNewLaneSurcharge(p.fee);
                            setNewLaneHomeFree(p.homeFree);
                          }}
                          className="px-2 py-0.5 text-[11px] font-medium bg-white border border-slate-300 rounded hover:bg-blue-50 hover:border-blue-300 cursor-pointer"
                        >
                          {p.name}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 items-end">
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Lane Code</label>
                        <input
                          type="text"
                          required
                          value={newLaneCode}
                          onChange={(e) => setNewLaneCode(e.target.value)}
                          placeholder="EX-VIP or DELUXE"
                          className="w-full px-2.5 py-1.5 font-mono uppercase bg-white border border-slate-300 rounded"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] text-slate-600 mb-1">Custom Lane Name</label>
                        <input
                          type="text"
                          required
                          value={newLaneName}
                          onChange={(e) => setNewLaneName(e.target.value)}
                          placeholder="Non-VIP / Fast / VIP / EX-VIP / Deluxe..."
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Extra Fee / CP (ION)</label>
                        <input
                          type="number"
                          min={0}
                          disabled={newLaneHomeFree}
                          value={newLaneHomeFree ? 0 : newLaneSurcharge}
                          onChange={(e) => setNewLaneSurcharge(Number(e.target.value))}
                          className="w-full px-2.5 py-1.5 font-mono bg-white border border-slate-300 rounded disabled:bg-slate-100"
                        />
                      </div>
                      <button
                        type="submit"
                        className="px-3 py-1.5 font-medium text-white bg-blue-700 rounded hover:bg-blue-800 cursor-pointer whitespace-nowrap"
                      >
                        Save Lane
                      </button>
                    </div>
                    <label className="inline-flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newLaneHomeFree}
                        onChange={(e) => setNewLaneHomeFree(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      <span>Citizen Last-Stop Arrival Lane (0 ION surcharge for citizens entering their own home city)</span>
                    </label>
                  </form>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {getHighwayLanes(hw).map((lane) => {
                    const isEd = editingLane?.hwId === hw.id && editingLane?.originalCode === lane.code;
                    return (
                      <div
                        key={lane.code}
                        className="border border-slate-200 rounded-lg p-3 text-xs space-y-1.5 bg-slate-50/50"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-mono font-semibold text-slate-900 truncate">{lane.code}</p>
                            <p className="text-slate-700 font-medium truncate">{lane.name}</p>
                          </div>
                          {canDelete && getHighwayLanes(hw).length > 1 && (
                            <button
                              type="button"
                              onClick={() => void handleRemoveHighwayLane(hw.id, lane.code)}
                              title="Remove lane"
                              className="text-slate-400 hover:text-red-700 cursor-pointer shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        {isEd ? (
                          <form
                            onSubmit={(e) => void handleSaveLaneSurcharge(e, hw.id, lane.code)}
                            className="space-y-2 pt-1.5 border-t border-slate-200"
                          >
                            <input
                              type="text"
                              required
                              value={editingLane.name}
                              onChange={(e) =>
                                setEditingLane({ ...editingLane, name: e.target.value })
                              }
                              placeholder="Custom Lane Name"
                              className="w-full px-2 py-1 text-xs bg-white border border-slate-300 rounded"
                            />
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                required
                                value={editingLane.code}
                                onChange={(e) =>
                                  setEditingLane({ ...editingLane, code: e.target.value })
                                }
                                placeholder="CODE"
                                className="w-20 px-2 py-1 font-mono uppercase bg-white border border-slate-300 rounded"
                              />
                              <input
                                type="number"
                                min={0}
                                disabled={editingLane.citizenHomeFree}
                                value={editingLane.citizenHomeFree ? '0' : editingLane.surchargeIon}
                                onChange={(e) =>
                                  setEditingLane({ ...editingLane, surchargeIon: e.target.value })
                                }
                                className="w-16 px-2 py-1 font-mono bg-white border border-slate-300 rounded disabled:bg-slate-100"
                              />
                              <span className="font-mono text-[10px] text-slate-500">ION</span>
                            </div>
                            <label className="inline-flex items-center gap-1.5 text-[10px] text-slate-600 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={editingLane.citizenHomeFree}
                                onChange={(e) =>
                                  setEditingLane({
                                    ...editingLane,
                                    citizenHomeFree: e.target.checked,
                                  })
                                }
                                className="rounded border-slate-300"
                              />
                              <span>Home-City Free Arrival</span>
                            </label>
                            <div className="flex items-center gap-2">
                              <button
                                type="submit"
                                className="px-2.5 py-1 text-[11px] font-medium text-white bg-blue-700 rounded cursor-pointer"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingLane(null)}
                                className="text-[11px] text-slate-500 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="flex items-center justify-between pt-0.5">
                            <span
                              className={`font-mono ${
                                lane.citizenHomeFree
                                  ? 'text-emerald-700 font-medium text-[11px]'
                                  : 'text-slate-600'
                              }`}
                            >
                              {lane.citizenHomeFree
                                ? '0 ION · Home Arrival'
                                : `+${lane.surchargeIon} ION / cp`}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setEditingLane({
                                  hwId: hw.id,
                                  originalCode: lane.code,
                                  code: lane.code,
                                  name: lane.name,
                                  surchargeIon: String(lane.surchargeIon),
                                  citizenHomeFree: Boolean(lane.citizenHomeFree),
                                })
                              }
                              className="text-[11px] text-blue-700 hover:underline cursor-pointer"
                            >
                              Edit Name / Fee
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TERRITORIES & AREA CODES TAB */}
      {tab === 'territories' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => void handleAddTerritory(e)}
            className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
          >
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-blue-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Register New Nation, State, City, or Special Area
              </h3>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-xs text-slate-700 mb-1">Level</label>
                <select value={terKind} onChange={(e) => setTerKind(e.target.value as TerritoryKind)} className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg">
                  <option value="nation">Nation</option>
                  <option value="state">State (e.g. MC, BA)</option>
                  <option value="city">City (e.g. 01, 02, 04)</option>
                  <option value="special">Special Area (e.g. CK)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Short Code</label>
                <input type="text" required value={terCode} onChange={(e) => setTerCode(e.target.value)} placeholder="04 or CK" className="w-full px-3 py-2 text-xs font-mono uppercase border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Display Name</label>
                <input type="text" required value={terName} onChange={(e) => setTerName(e.target.value)} placeholder="Marcus Harbor" className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs text-slate-700 mb-1">Parent Territory</label>
                <select value={terParentId} onChange={(e) => setTerParentId(e.target.value)} className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg">
                  <option value="">None (Root)</option>
                  {territories.map((t) => (
                    <option key={t.id} value={t.id}>
                      [{t.kind}] {t.fullCode} — {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <button type="submit" className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer whitespace-nowrap">
                <Plus className="w-3.5 h-3.5" />
                <span>Add Territory</span>
              </button>
            </div>
          </form>

          <FindBar
            value={territoryFind}
            onChange={setTerritoryFind}
            placeholder="Find territories by code (e.g. MC-01, MC-CK), name, level, or parent..."
            matchCount={filteredTerritories.length}
            totalCount={territories.length}
          />

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2.5 px-4">Official Doc Code</th>
                  <th className="py-2.5 px-4">Level</th>
                  <th className="py-2.5 px-4">Name</th>
                  <th className="py-2.5 px-4">Part Of</th>
                  <th className="py-2.5 px-4">Notes</th>
                  <th className="py-2.5 px-4 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTerritories.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 px-4 text-center text-slate-400">
                      No territories match your search.
                    </td>
                  </tr>
                ) : (
                  filteredTerritories.map((t) => (
                  <tr key={t.id}>
                    <td className="py-2.5 px-4 font-mono font-semibold text-blue-700">{t.fullCode}</td>
                    <td className="py-2.5 px-4 capitalize text-slate-700">{t.kind}</td>
                    <td className="py-2.5 px-4 font-medium text-slate-900">{t.name}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-500">{t.parentCode || '—'}</td>
                    <td className="py-2.5 px-4 text-slate-500">{t.notes || '—'}</td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => void removeDoc('territories', t.id)}
                        className="text-slate-400 hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5 inline" />
                      </button>
                    </td>
                  </tr>
                ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
