import React, { useRef, useState } from 'react';
import { Compass, Layers, MapPin } from 'lucide-react';
import { Plot } from '../types/civic';
import { PlotMapperView, PlotPrefillClaim } from './PlotMapperView';
import { MapClaimSeed, WorldMapView } from './WorldMapView';

type AtlasPaneMode = 'combined' | 'map' | 'plots';

interface UnifiedAtlasAndPlotsViewProps {
  scopedCitizenDocId?: string;
  canEditMap?: boolean;
  readOnlyPlots?: boolean;
}

export function UnifiedAtlasAndPlotsView({
  scopedCitizenDocId,
  canEditMap = false,
  readOnlyPlots = false,
}: UnifiedAtlasAndPlotsViewProps) {
  const [paneMode, setPaneMode] = useState<AtlasPaneMode>('combined');
  const [selectedPlotId, setSelectedPlotId] = useState<string | null>(null);
  const [prefillClaim, setPrefillClaim] = useState<PlotPrefillClaim | null>(null);
  const plotsSectionRef = useRef<HTMLDivElement | null>(null);

  const handleSelectPlotFromMap = (plot: Plot) => {
    setSelectedPlotId(plot.id);
  };

  const handleClaimAreaFromMap = (seed: MapClaimSeed) => {
    setPrefillClaim({ ...seed, key: Date.now() });
    if (paneMode === 'map') {
      setPaneMode('combined');
    }
    setTimeout(() => {
      plotsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  return (
    <div className="space-y-6">
      {/* Unified Header + Workspace Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900 flex items-center gap-2">
            <Compass className="w-5 h-5 text-blue-700" />
            <span>World Map &amp; Plot Ownership</span>
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Live Minecraft coordinate atlas (.mcworld, .mca, overhead screenshots) connected directly with plot deeds, block rates, and X/Y/Z ownership records.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Workspace view mode"
          className="inline-flex bg-slate-100 border border-slate-200 rounded-lg p-1 text-xs"
        >
          {(
            [
              { id: 'combined', label: 'Map + Plots', icon: Layers },
              { id: 'map', label: 'World Map', icon: Compass },
              { id: 'plots', label: 'Plot Ownership', icon: MapPin },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = paneMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setPaneMode(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Interactive World Coordinate Map */}
      {(paneMode === 'combined' || paneMode === 'map') && (
        <WorldMapView
          canEdit={canEditMap}
          embedded
          selectedPlotId={selectedPlotId}
          onSelectPlot={handleSelectPlotFromMap}
          onClaimAreaFromMap={!readOnlyPlots ? handleClaimAreaFromMap : undefined}
        />
      )}

      {/* Synchronized Plot Ownership & X/Y/Z Block Ledger */}
      {(paneMode === 'combined' || paneMode === 'plots') && (
        <div
          ref={plotsSectionRef}
          className={paneMode === 'combined' ? 'pt-4 border-t border-slate-200' : ''}
        >
          <PlotMapperView
            scopedCitizenDocId={scopedCitizenDocId}
            readOnly={readOnlyPlots}
            embedded
            selectedPlotId={selectedPlotId}
            onSelectPlotId={setSelectedPlotId}
            prefillClaim={prefillClaim}
          />
        </div>
      )}
    </div>
  );
}
