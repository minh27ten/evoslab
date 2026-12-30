import { memo, useCallback, useEffect, useState } from 'react';
import type { AudioSettings, AudioUnlockState } from '../audio/types.ts';
import type { QuickSaveSlotId, QuickSaveSlotMap } from '../core/slotStorage.ts';
import type {
  EvolutionStats,
  FieldParams,
  GridStats,
  HistorySample,
} from '../engine/types.ts';
import type {
  BrushState,
  LayerVisibility,
  LodLevel,
} from '../renderer/types.ts';
import { EcologyChart } from './EcologyChart.tsx';
import { AudioMixerSection } from './sidebar/AudioMixerSection.tsx';
import {
  BrushToolsSection,
  FieldPhysicsSection,
} from './sidebar/BrushAndPhysicsSections.tsx';
import { EcologyStatsSection } from './sidebar/EcologyStatsSection.tsx';
import { FieldMetricsSection } from './sidebar/FieldMetricsSection.tsx';
import { FieldOverlaysSection } from './sidebar/FieldOverlaysSection.tsx';
import { SeedSlotsExportSection } from './sidebar/SeedSlotsExportSection.tsx';

export interface ControlSidebarProps {
  layers: LayerVisibility;
  brush: BrushState;
  fieldParams: FieldParams;
  stats: GridStats;
  evolution: EvolutionStats;
  history: HistorySample[];
  lodLevel: LodLevel;
  activeParticles: number;
  seed: number;
  slots: QuickSaveSlotMap;
  slotBusy: QuickSaveSlotId | null;
  capturingPng: boolean;
  audioSettings: AudioSettings;
  audioUnlockState: AudioUnlockState;
  onToggleAudioMute: () => void;
  onAudioSettingsChange: (patch: Partial<AudioSettings>) => void;
  onResetAudioSettings: () => void;
  onToggleLayer: (key: keyof LayerVisibility) => void;
  onBrushChange: (patch: Partial<BrushState>) => void;
  onFieldParamChange: (key: keyof FieldParams, value: number) => void;
  onResetFieldParams: () => void;
  onApplySeed: (seed: number) => void;
  onRandomizeSeed: () => void;
  onSaveSlot: (slotId: QuickSaveSlotId) => void;
  onLoadSlot: (slotId: QuickSaveSlotId) => void;
  onClearSlot: (slotId: QuickSaveSlotId) => void;
  onCapturePNG: () => void;
  onExportCSV: () => void;
}

export const ControlSidebar = memo(function ControlSidebar({
  layers,
  brush,
  fieldParams,
  stats,
  evolution,
  history,
  lodLevel,
  activeParticles,
  seed,
  slots,
  slotBusy,
  capturingPng,
  audioSettings,
  audioUnlockState,
  onToggleAudioMute,
  onAudioSettingsChange,
  onResetAudioSettings,
  onToggleLayer,
  onBrushChange,
  onFieldParamChange,
  onResetFieldParams,
  onApplySeed,
  onRandomizeSeed,
  onSaveSlot,
  onLoadSlot,
  onClearSlot,
  onCapturePNG,
  onExportCSV,
}: ControlSidebarProps) {
  const [openSections, setOpenSections] = useState({
    overlays: true,
    audio: false,
    brush: false,
    physics: false,
    ecology: true,
    fields: true,
    seedSlots: true,
  });

  const handleToggleEcology = useCallback(() => {
    setOpenSections((prev) => ({ ...prev, ecology: !prev.ecology }));
  }, []);
  const handleToggleFields = useCallback(() => {
    setOpenSections((prev) => ({ ...prev, fields: !prev.fields }));
  }, []);
  const handleToggleOverlays = useCallback(() => {
    setOpenSections((prev) => ({ ...prev, overlays: !prev.overlays }));
  }, []);
  const handleToggleAudio = useCallback(() => {
    setOpenSections((prev) => ({ ...prev, audio: !prev.audio }));
  }, []);
  const handleToggleBrush = useCallback(() => {
    setOpenSections((prev) => ({ ...prev, brush: !prev.brush }));
  }, []);
  const handleTogglePhysics = useCallback(() => {
    setOpenSections((prev) => ({ ...prev, physics: !prev.physics }));
  }, []);
  const handleToggleSeedSlots = useCallback(() => {
    setOpenSections((prev) => ({ ...prev, seedSlots: !prev.seedSlots }));
  }, []);

  useEffect(() => {
    if (brush.tool !== 'probe') {
      setOpenSections((prev) => (prev.brush ? prev : { ...prev, brush: true }));
    }
  }, [brush.tool]);

  const isObserveMode =
    openSections.overlays &&
    openSections.ecology &&
    openSections.fields &&
    openSections.seedSlots &&
    !openSections.audio &&
    !openSections.brush &&
    !openSections.physics;
  const isAllExpanded =
    openSections.overlays &&
    openSections.ecology &&
    openSections.fields &&
    openSections.seedSlots &&
    openSections.audio &&
    openSections.brush &&
    openSections.physics;

  return (
    <aside
      aria-label="Simulation Controls"
      className="es-panel-contain w-[312px] shrink-0 bg-[#FFF6B3] border-l-4 border-black overflow-y-auto p-2.5 space-y-2.5 select-none"
      data-testid="control-sidebar"
    >
      <div className="grid grid-cols-2 gap-1.5" data-testid="sidebar-mode-bar">
        <button
          type="button"
          aria-pressed={isObserveMode}
          onClick={() =>
            setOpenSections({
              overlays: true,
              audio: false,
              brush: false,
              physics: false,
              ecology: true,
              fields: true,
              seedSlots: true,
            })
          }
          data-testid="btn-sidebar-observe"
          className={`brutal-btn-sm min-h-[24px] px-2 py-1 text-[10px] font-bold ${
            isObserveMode ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white bg-dark-focus text-black'
          }`}
          title="Collapse active edit tools to focus on passive observation"
        >
          OBSERVE
        </button>
        <button
          type="button"
          aria-pressed={isAllExpanded}
          onClick={() =>
            setOpenSections({
              overlays: true,
              audio: true,
              brush: true,
              physics: true,
              ecology: true,
              fields: true,
              seedSlots: true,
            })
          }
          data-testid="btn-sidebar-expand-all"
          className={`brutal-btn-sm min-h-[24px] px-2 py-1 text-[10px] font-bold ${
            isAllExpanded ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white bg-dark-focus text-black'
          }`}
          title="Expand all workbench sections"
        >
          EXPAND ALL
        </button>
      </div>

      <EcologyChart history={history} onExportCSV={onExportCSV} />

      <EcologyStatsSection
        open={openSections.ecology}
        onToggle={handleToggleEcology}
        stats={stats}
        evolution={evolution}
      />

      <FieldMetricsSection
        open={openSections.fields}
        onToggle={handleToggleFields}
        stats={stats}
      />

      <FieldOverlaysSection
        open={openSections.overlays}
        onToggle={handleToggleOverlays}
        layers={layers}
        lodLevel={lodLevel}
        activeParticles={activeParticles}
        onToggleLayer={onToggleLayer}
      />

      <AudioMixerSection
        open={openSections.audio}
        onToggle={handleToggleAudio}
        settings={audioSettings}
        unlockState={audioUnlockState}
        onToggleMute={onToggleAudioMute}
        onChange={onAudioSettingsChange}
        onReset={onResetAudioSettings}
      />

      <BrushToolsSection
        open={openSections.brush}
        onToggle={handleToggleBrush}
        brush={brush}
        onBrushChange={onBrushChange}
      />

      <FieldPhysicsSection
        open={openSections.physics}
        onToggle={handleTogglePhysics}
        fieldParams={fieldParams}
        onFieldParamChange={onFieldParamChange}
        onResetFieldParams={onResetFieldParams}
      />

      <SeedSlotsExportSection
        open={openSections.seedSlots}
        onToggle={handleToggleSeedSlots}
        seed={seed}
        slots={slots}
        slotBusy={slotBusy}
        capturingPng={capturingPng}
        hasHistory={history.length > 0}
        onApplySeed={onApplySeed}
        onRandomizeSeed={onRandomizeSeed}
        onSaveSlot={onSaveSlot}
        onLoadSlot={onLoadSlot}
        onClearSlot={onClearSlot}
        onCapturePNG={onCapturePNG}
        onExportCSV={onExportCSV}
      />
    </aside>
  );
});
