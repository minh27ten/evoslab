import { memo } from 'react';
import { safePercent } from '../../core/uiFormatters.ts';
import type { GridStats } from '../../engine/types.ts';

export interface FieldMetricsSectionProps {
  open: boolean;
  onToggle: () => void;
  stats: GridStats;
}

export const FieldMetricsSection = memo(function FieldMetricsSection({
  open,
  onToggle,
  stats,
}: FieldMetricsSectionProps) {
  return (
    <section className="border-[3px] border-black bg-white brutal-shadow-sm p-2.5 space-y-2 text-[11px] font-bold tabular-nums">
      <button
        type="button"
        aria-expanded={open}
        data-testid="toggle-section-fields"
        onClick={onToggle}
        className="w-full flex items-center justify-between gap-2 text-left bg-dark-focus cursor-pointer"
      >
        <span className="text-[11px] font-bold bg-[#FFE600] border-2 border-black px-1.5 py-0.5">
          [05] CONTINUOUS FIELDS
        </span>
        <span className="border-2 border-black bg-white px-1 text-[10px] font-bold">
          {open ? '[-]' : '[+]'}
        </span>
      </button>

      {open && (
        <>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span>Mean Nutrients</span>
              <span>{safePercent(stats.meanNutrients).toFixed(1)}%</span>
            </div>
            <div className="h-2.5 border-2 border-black bg-[#FFF6B3]">
              <div
                className={`h-full bg-[#34d399] ${
                  safePercent(stats.meanNutrients) > 0 && safePercent(stats.meanNutrients) < 100
                    ? 'border-r-2 border-black'
                    : ''
                }`}
                style={{ width: `${safePercent(stats.meanNutrients)}%` }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span>Flora Cover ({stats.floraPatchCount ?? 0} patches)</span>
              <span data-testid="stat-flora-coverage">
                {safePercent(stats.habitableFloraCoverage).toFixed(1)}%
              </span>
            </div>
            <div className="h-2.5 border-2 border-black bg-[#FFF6B3]">
              <div
                className={`h-full bg-[#16a34a] ${
                  safePercent(stats.habitableFloraCoverage) > 0 &&
                  safePercent(stats.habitableFloraCoverage) < 100
                    ? 'border-r-2 border-black'
                    : ''
                }`}
                style={{ width: `${safePercent(stats.habitableFloraCoverage)}%` }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span>Mean Pheromones</span>
              <span>{safePercent(stats.meanPheromones).toFixed(1)}%</span>
            </div>
            <div className="h-2.5 border-2 border-black bg-[#FFF6B3]">
              <div
                className={`h-full bg-[#c084fc] ${
                  safePercent(stats.meanPheromones) > 0 && safePercent(stats.meanPheromones) < 100
                    ? 'border-r-2 border-black'
                    : ''
                }`}
                style={{ width: `${safePercent(stats.meanPheromones)}%` }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span>Mean Hazard / Heat</span>
              <span>{safePercent(stats.meanHazard).toFixed(1)}%</span>
            </div>
            <div className="h-2.5 border-2 border-black bg-[#FFF6B3]">
              <div
                className={`h-full bg-[#fb923c] ${
                  safePercent(stats.meanHazard) > 0 && safePercent(stats.meanHazard) < 100
                    ? 'border-r-2 border-black'
                    : ''
                }`}
                style={{ width: `${safePercent(stats.meanHazard)}%` }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span>Mean Carcass (4×)</span>
              <span data-testid="stat-mean-carcass">{safePercent(stats.meanCarcass).toFixed(2)}%</span>
            </div>
            <div className="h-2.5 border-2 border-black bg-[#FFF6B3]">
              <div
                className={`h-full bg-[#b45309] ${
                  safePercent(stats.meanCarcass, 400) > 0 &&
                  safePercent(stats.meanCarcass, 400) < 100
                    ? 'border-r-2 border-black'
                    : ''
                }`}
                style={{ width: `${safePercent(stats.meanCarcass, 400)}%` }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <span>Spatial Entropy</span>
              <span>{(Number.isFinite(stats.spatialEntropy) ? stats.spatialEntropy : 0).toFixed(3)}</span>
            </div>
            <div className="h-2.5 border-2 border-black bg-[#FFF6B3]">
              <div
                className={`h-full bg-[#38bdf8] ${
                  safePercent(stats.spatialEntropy) > 0 && safePercent(stats.spatialEntropy) < 100
                    ? 'border-r-2 border-black'
                    : ''
                }`}
                style={{ width: `${safePercent(stats.spatialEntropy)}%` }}
              />
            </div>
          </div>
        </>
      )}
    </section>
  );
});
