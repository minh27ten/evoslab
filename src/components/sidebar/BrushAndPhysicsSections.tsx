import { memo } from 'react';
import type { FieldParams } from '../../engine/types.ts';
import type { BrushState, BrushTool } from '../../renderer/types.ts';

const BRUSH_TOOLS: Array<{ id: BrushTool; label: string; color: string }> = [
  { id: 'probe', label: 'Inspect', color: '#FFE600' },
  { id: 'spawn_creature', label: '+Organism', color: '#22d3ee' },
  { id: 'spawn_object', label: '+Obstacle', color: '#fbbf24' },
  { id: 'nutrients', label: '+Nutrient', color: '#34d399' },
  { id: 'pheromones', label: '+Pheromone', color: '#c084fc' },
  { id: 'hazard', label: '+Hazard', color: '#fb923c' },
  { id: 'clear', label: 'Erase Region', color: '#FFFFFF' },
];

export interface BrushToolsSectionProps {
  open: boolean;
  onToggle: () => void;
  brush: BrushState;
  onBrushChange: (patch: Partial<BrushState>) => void;
}

export const BrushToolsSection = memo(function BrushToolsSection({
  open,
  onToggle,
  brush,
  onBrushChange,
}: BrushToolsSectionProps) {
  return (
    <section className="border-[3px] border-black bg-white brutal-shadow-sm p-2.5 space-y-2">
      <button
        type="button"
        aria-expanded={open}
        data-testid="toggle-section-brush"
        onClick={onToggle}
        className="w-full flex items-center justify-between gap-2 text-left bg-dark-focus cursor-pointer"
      >
        <span className="text-[11px] font-bold bg-[#FFE600] border-2 border-black px-1.5 py-0.5">
          [02] INTERACTIVE BRUSH
        </span>
        <span className="border-2 border-black bg-white px-1 text-[10px] font-bold">
          {open ? '[-]' : '[+]'}
        </span>
      </button>

      {open && (
        <>
          <div className="grid grid-cols-2 gap-1.5">
            {BRUSH_TOOLS.map((tool) => {
              const active = brush.tool === tool.id;
              return (
                <button
                  key={tool.id}
                  type="button"
                  className={`brutal-btn-sm px-2 py-1 text-[11px] font-bold flex items-center gap-1.5 ${
                    active ? 'bg-[#FF2E93] bg-pink-focus text-black' : 'bg-white text-black'
                  }`}
                  onClick={() => onBrushChange({ tool: tool.id })}
                  data-testid={`brush-${tool.id}`}
                  aria-pressed={active}
                  style={{
                    gridColumn: tool.id === 'clear' ? 'span 2' : undefined,
                  }}
                >
                  <span
                    className="w-2.5 h-2.5 border border-black shrink-0 inline-block"
                    style={{ background: tool.color }}
                  />
                  <span>{tool.label}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-1 pt-1">
            <div className="flex items-center justify-between text-[11px] font-bold tabular-nums">
              <label htmlFor="evoslab-brush-radius">Brush Radius</label>
              <span>{brush.radius.toFixed(1)} cells</span>
            </div>
            <input
              id="evoslab-brush-radius"
              type="range"
              min={2}
              max={28}
              step={0.5}
              value={brush.radius}
              onChange={(e) => onBrushChange({ radius: Number(e.target.value) })}
              aria-label="Brush Radius"
              aria-valuetext={`${brush.radius.toFixed(1)} cells`}
              className="brutal-range w-full"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-bold tabular-nums">
              <label htmlFor="evoslab-brush-strength">Brush Strength</label>
              <span>{brush.strength.toFixed(2)}</span>
            </div>
            <input
              id="evoslab-brush-strength"
              type="range"
              min={0.1}
              max={1.0}
              step={0.05}
              value={brush.strength}
              onChange={(e) => onBrushChange({ strength: Number(e.target.value) })}
              aria-label="Brush Strength"
              aria-valuetext={brush.strength.toFixed(2)}
              className="brutal-range w-full"
            />
          </div>
        </>
      )}
    </section>
  );
});

export interface FieldPhysicsSectionProps {
  open: boolean;
  onToggle: () => void;
  fieldParams: FieldParams;
  onFieldParamChange: (key: keyof FieldParams, value: number) => void;
  onResetFieldParams: () => void;
}

export const FieldPhysicsSection = memo(function FieldPhysicsSection({
  open,
  onToggle,
  fieldParams,
  onFieldParamChange,
  onResetFieldParams,
}: FieldPhysicsSectionProps) {
  return (
    <section className="border-[3px] border-black bg-white brutal-shadow-sm p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          data-testid="toggle-section-physics"
          onClick={onToggle}
          className="flex-1 flex items-center justify-between gap-2 text-left bg-dark-focus cursor-pointer"
        >
          <span className="text-[11px] font-bold bg-[#FFE600] border-2 border-black px-1.5 py-0.5">
            [03] FIELD PHYSICS
          </span>
          <span className="border-2 border-black bg-white px-1 text-[10px] font-bold">
            {open ? '[-]' : '[+]'}
          </span>
        </button>
        {open && (
          <button
            type="button"
            className="brutal-btn-sm bg-[#FFF6B3] bg-dark-focus text-black px-2 py-0.5 text-[10px] font-bold shrink-0"
            onClick={onResetFieldParams}
          >
            DEFAULTS
          </button>
        )}
      </div>

      {open && (
        <>
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-bold tabular-nums">
              <label htmlFor="evoslab-param-diffusion">Nutrient Diffusion</label>
              <span>{fieldParams.nutrientDiffusion.toFixed(2)}</span>
            </div>
            <input
              id="evoslab-param-diffusion"
              type="range"
              min={0.02}
              max={0.45}
              step={0.01}
              value={fieldParams.nutrientDiffusion}
              onChange={(e) => onFieldParamChange('nutrientDiffusion', Number(e.target.value))}
              aria-label="Nutrient Diffusion"
              aria-valuetext={fieldParams.nutrientDiffusion.toFixed(2)}
              className="brutal-range w-full"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-bold tabular-nums">
              <label htmlFor="evoslab-param-growth">Lenia Growth Rate</label>
              <span>{fieldParams.nutrientGrowthRate.toFixed(3)}</span>
            </div>
            <input
              id="evoslab-param-growth"
              type="range"
              min={0.008}
              max={0.12}
              step={0.002}
              value={fieldParams.nutrientGrowthRate}
              onChange={(e) => onFieldParamChange('nutrientGrowthRate', Number(e.target.value))}
              aria-label="Lenia Growth Rate"
              aria-valuetext={fieldParams.nutrientGrowthRate.toFixed(3)}
              className="brutal-range w-full"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-bold tabular-nums">
              <label htmlFor="evoslab-param-pheromone">Pheromone Decay</label>
              <span>{fieldParams.pheromoneDecay.toFixed(3)}</span>
            </div>
            <input
              id="evoslab-param-pheromone"
              type="range"
              min={0.005}
              max={0.06}
              step={0.001}
              value={fieldParams.pheromoneDecay}
              onChange={(e) => onFieldParamChange('pheromoneDecay', Number(e.target.value))}
              aria-label="Pheromone Decay"
              aria-valuetext={fieldParams.pheromoneDecay.toFixed(3)}
              className="brutal-range w-full"
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-bold tabular-nums">
              <label htmlFor="evoslab-param-vent">Vent Intensity</label>
              <span>{fieldParams.ventIntensity.toFixed(3)}</span>
            </div>
            <input
              id="evoslab-param-vent"
              type="range"
              min={0}
              max={0.35}
              step={0.005}
              value={fieldParams.ventIntensity}
              onChange={(e) => onFieldParamChange('ventIntensity', Number(e.target.value))}
              aria-label="Vent Intensity"
              aria-valuetext={fieldParams.ventIntensity.toFixed(3)}
              className="brutal-range w-full"
            />
          </div>
        </>
      )}
    </section>
  );
});
