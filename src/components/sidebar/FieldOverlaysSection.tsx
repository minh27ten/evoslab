import { memo } from 'react';
import { MAX_PARTICLES } from '../../renderer/ParticleSystem.ts';
import type { LayerVisibility, LodLevel } from '../../renderer/types.ts';

const OVERLAY_ROWS: Array<{
  key: keyof LayerVisibility;
  label: string;
  hotkey: string;
  swatch: string;
  testId: string;
}> = [
  { key: 'terrain', label: 'Terrain Biomes', hotkey: 'T', swatch: '#0f528a', testId: 'toggle-terrain' },
  { key: 'nutrients', label: 'Plants / Nutrients', hotkey: '1', swatch: '#34d399', testId: 'toggle-nutrients' },
  { key: 'pheromones', label: 'Pheromones', hotkey: '2', swatch: '#c084fc', testId: 'toggle-pheromones' },
  { key: 'hazard', label: 'Hazard / Toxin', hotkey: '3', swatch: '#fb923c', testId: 'toggle-hazard' },
  { key: 'temperature', label: 'Thermal Heatmap', hotkey: 'K', swatch: '#f97316', testId: 'toggle-temperature' },
  { key: 'contours', label: 'Isoline Contours', hotkey: '4', swatch: '#93c5fd', testId: 'toggle-contours' },
  { key: 'grid', label: 'Coordinate Grid', hotkey: '5', swatch: '#475569', testId: 'toggle-grid' },
  { key: 'creatures', label: 'Organisms', hotkey: '6', swatch: '#22d3ee', testId: 'toggle-creatures' },
  { key: 'sensorRays', label: 'Eye Sensor Rays', hotkey: '7', swatch: '#a7f3d0', testId: 'toggle-sensor-rays' },
  { key: 'objects', label: 'Pushable Objects', hotkey: '8', swatch: '#94a3b8', testId: 'toggle-objects' },
  { key: 'signals', label: 'Swarm Signals', hotkey: '9', swatch: '#fbbf24', testId: 'toggle-signals' },
  { key: 'particles', label: 'FX Particles', hotkey: 'H', swatch: '#FF2E93', testId: 'toggle-particles' },
];

export interface FieldOverlaysSectionProps {
  open: boolean;
  onToggle: () => void;
  layers: LayerVisibility;
  lodLevel: LodLevel;
  activeParticles: number;
  onToggleLayer: (key: keyof LayerVisibility) => void;
}

export const FieldOverlaysSection = memo(function FieldOverlaysSection({
  open,
  onToggle,
  layers,
  lodLevel,
  activeParticles,
  onToggleLayer,
}: FieldOverlaysSectionProps) {
  const lodLabel =
    lodLevel === 0 ? 'Overview (0)' : lodLevel === 1 ? 'Medium (1)' : 'Micro (2)';

  return (
    <section className="border-[3px] border-black bg-white brutal-shadow-sm p-2.5 space-y-2">
      <button
        type="button"
        aria-expanded={open}
        data-testid="toggle-section-overlays"
        onClick={onToggle}
        className="w-full flex items-center justify-between gap-2 text-left bg-dark-focus cursor-pointer"
      >
        <span className="text-[11px] font-bold bg-[#FFE600] border-2 border-black px-1.5 py-0.5">
          [04] FIELD OVERLAYS
        </span>
        <span className="border-2 border-black bg-white px-1 text-[10px] font-bold">
          {open ? '[-]' : '[+]'}
        </span>
      </button>

      {open && (
        <>
          <div className="space-y-1">
            {OVERLAY_ROWS.map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between gap-2 border-2 border-black bg-[#FFF6B3] px-2 py-1 text-[11px] font-bold cursor-pointer"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="w-3 h-3 border border-black shrink-0 inline-block"
                    style={{ background: item.swatch }}
                  />
                  <span className="truncate">{item.label}</span>
                  <span className="border border-black bg-white px-1 text-[10px] font-bold">
                    {item.hotkey}
                  </span>
                </span>
                <input
                  type="checkbox"
                  checked={layers[item.key]}
                  onChange={() => onToggleLayer(item.key)}
                  data-testid={item.testId}
                  className="brutal-checkbox"
                />
              </label>
            ))}
          </div>

          <div
            className="flex items-center justify-between text-[10px] font-bold border-t-2 border-black pt-1.5 tabular-nums"
            data-testid="hud-lod"
          >
            <span>Detail: {lodLabel}</span>
            <span>
              FX: {activeParticles}/{MAX_PARTICLES}
            </span>
          </div>
        </>
      )}
    </section>
  );
});
