import { memo } from 'react';
import {
  computeEnergyPyramidBars,
  formatDisturbanceKind,
  formatFixed,
  formatPct,
  safePercent,
} from '../../core/uiFormatters.ts';
import { ALL_BODY_PLANS } from '../../engine/Genome.ts';
import type { EvolutionStats, GridStats } from '../../engine/types.ts';

export interface EcologyStatsSectionProps {
  open: boolean;
  onToggle: () => void;
  stats: GridStats;
  evolution: EvolutionStats;
}

export const EcologyStatsSection = memo(function EcologyStatsSection({
  open,
  onToggle,
  stats,
  evolution,
}: EcologyStatsSectionProps) {
  return (
    <section
      className="border-[3px] border-black bg-white brutal-shadow-sm p-2.5 space-y-1.5 text-[11px] font-bold tabular-nums"
      data-testid="evolution-stats"
    >
      <button
        type="button"
        aria-expanded={open}
        data-testid="toggle-section-ecology"
        onClick={onToggle}
        className="w-full flex items-center justify-between gap-2 text-left bg-dark-focus cursor-pointer"
      >
        <span className="text-[11px] font-bold bg-[#FFE600] border-2 border-black px-1.5 py-0.5">
          [02] ECOLOGY &amp; EVOLUTION
        </span>
        <span className="border-2 border-black bg-white px-1 text-[10px] font-bold">
          {open ? '[-]' : '[+]'}
        </span>
      </button>

      {open && (
        <>
          <div className="flex items-center justify-between gap-2 pt-1">
            <span>Pop / Species (Lin)</span>
            <span>
              {evolution.population} · {evolution.speciesCount}sp ({evolution.lineageCount})
            </span>
          </div>
          <div className="flex items-center justify-between gap-2" title="Juvenile / Adult / Elder">
            <span className="whitespace-nowrap">Stages (J/A/E)</span>
            <span data-testid="stat-life-stages">
              {evolution.juvenileCount} / {evolution.adultCount} / {evolution.elderCount}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Gen (Avg/Max) · ΔDiv</span>
            <span>
              {formatFixed(evolution.meanGeneration, 1)}/{evolution.maxGeneration} ·{' '}
              {formatFixed(evolution.meanGeneticDistance, 2)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Season · Light</span>
            <span className="uppercase" data-testid="stat-season-light">
              {stats.season} · {stats.circadianPhase} {formatPct(stats.daylight, 0)}%
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Soil Fertility</span>
            <span data-testid="stat-soil-fertility">{formatPct(stats.meanFertility, 1)}%</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Infected · Shock</span>
            <span className="uppercase" data-testid="stat-disease-shock">
              {evolution.infectedCount} inf ·{' '}
              {stats.disturbance.kind === 'none'
                ? 'NONE'
                : `${formatDisturbanceKind(stats.disturbance.kind)}${stats.disturbance.radius && stats.disturbance.radius > 0 ? ' · LOC' : ''} (${formatFixed(stats.disturbance.remainingTicks, 0)}t)`}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Births (Asex / Sex)</span>
            <span>
              {evolution.asexualBirths} / {evolution.sexualBirths}
            </span>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5" data-testid="stat-mortality">
            <span>Deaths (Stv/Prd/Dis/Oth)</span>
            <span>
              {evolution.totalDeaths} ({evolution.starvationDeaths}/{evolution.predationDeaths}/
              {evolution.diseaseDeaths}/{evolution.hazardDeaths + evolution.oldAgeDeaths})
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Patches / Carrying Cap</span>
            <span>
              {evolution.activeNutrientPatches} · {formatPct(evolution.nutrientCarryingCap, 0)}%
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Avg Segs / Synapses</span>
            <span>
              {formatFixed(evolution.avgSegments, 1)} / {formatFixed(evolution.avgSynapses, 1)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2" data-testid="stat-body-plans">
            <span>Plans / Brain Depth</span>
            <span>
              {evolution.bodyPlanCount}/{ALL_BODY_PLANS.length} · D{formatFixed(evolution.avgNeuralDepth, 1)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2" data-testid="stat-migration">
            <span>Migrating / Total</span>
            <span>
              {evolution.migratingCount} / {evolution.totalMigrations}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Herb / Omni / Carn</span>
            <span>
              {evolution.herbivoreCount} / {evolution.omnivoreCount} / {evolution.carnivoreCount}
            </span>
          </div>
          <div
            className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5"
            data-testid="stat-trophic-pyramid"
            title="Lindeman secondary/primary assimilation flux ratio (standing fallback at t=0) · T4+ apex predators"
          >
            <span>Pyramid / Apex</span>
            <span>
              {formatPct(evolution.trophicTransferRatio, 1)}% · {evolution.apexCarnivoreCount} T4+ (max T{formatFixed(evolution.maxTrophicLevel, 1)})
            </span>
          </div>
          <div className="flex items-center justify-between gap-2" data-testid="stat-cascade-buffer">
            <span>Fear / Valve / Pack</span>
            <span>
              {formatPct(evolution.meanFearLevel, 0)}% · {formatPct(evolution.avgOmnivoreDietSwitch, 0)}% · {evolution.packKillCount}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2" data-testid="stat-symbiosis-seeds">
            <span>Symbiosis / Seeds</span>
            <span>
              {evolution.totalSymbiosisEvents} / {evolution.totalSeedDispersals}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2" data-testid="stat-flora-defense">
            <span>Flora Def / Shifts</span>
            <span>
              {formatPct(stats.meanFloraDefense, 0)}% · {stats.biomeShifts}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2" data-testid="stat-natural-dynamics">
            <span>Temp · Wildfires · Avoid</span>
            <span>
              {formatFixed(stats.meanTemperature, 2)} · {stats.wildfireCount} · {evolution.aposematicAvoids}
            </span>
          </div>
          <div className="space-y-0.5" data-testid="stat-v14-dynamics">
            <div className="flex items-center justify-between gap-2">
              <span>Mean HP · Gravid</span>
              <span>
                {formatPct(evolution.meanHealth, 0)}% · {evolution.gravidCount}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Parasites · Fire</span>
              <span>
                {evolution.activeParasiteCount} · {stats.activeFireCells}
              </span>
            </div>
          </div>
          <div className="space-y-1 pt-0.5 text-[10px]" data-testid="energy-pyramid-bars">
            <div className="grid grid-cols-5 gap-1 text-center">
              {computeEnergyPyramidBars(evolution).map((tier) => (
                <div key={tier.tag} className="border border-black bg-[#FFF6B3] p-0.5">
                  <div className="text-black">{tier.tag}</div>
                  <div className="h-2 border border-black bg-white mt-0.5">
                    <div
                      className={`h-full ${tier.pct > 0 && tier.pct < 100 ? 'border-r border-black' : ''}`}
                      style={{ width: `${tier.pct}%`, background: tier.bg }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Obj Push / Predation</span>
            <span>
              {evolution.totalObjectInteractions} / {evolution.totalPredationEvents}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span>Signals / Elites</span>
            <span className="whitespace-nowrap">
              {evolution.totalSignalEvents} / {evolution.eliteArchiveSize}
            </span>
          </div>

          <div className="space-y-1 pt-1">
            <div className="flex items-center justify-between gap-2">
              <span>Mean Organism Energy</span>
              <span>{safePercent(evolution.avgEnergyRatio).toFixed(0)}%</span>
            </div>
            <div className="h-3 border-2 border-black bg-[#FFF6B3]">
              <div
                className={`h-full bg-[#FFE600] ${
                  safePercent(evolution.avgEnergyRatio) > 0 &&
                  safePercent(evolution.avgEnergyRatio) < 100
                    ? 'border-r-2 border-black'
                    : ''
                }`}
                style={{ width: `${safePercent(evolution.avgEnergyRatio)}%` }}
              />
            </div>
          </div>
        </>
      )}
    </section>
  );
});
