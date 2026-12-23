import { memo } from 'react';
import { formatDisturbanceKind, formatFixed } from '../core/uiFormatters.ts';
import type {
  CellProbe,
  CircadianPhase,
  DisturbanceKind,
  SeasonKind,
} from '../engine/types.ts';

export interface StatusFooterPulse {
  herb: number;
  omni: number;
  carn: number;
  species: number;
  floraPct: number;
  season: SeasonKind;
  circadianPhase: CircadianPhase;
  disturbanceKind: DisturbanceKind;
  disturbanceIntensity: number;
  infectedCount: number;
  tourActive: boolean;
  dispatchEnabled?: boolean;
}

export interface StatusFooterProps {
  probe: CellProbe | null;
  pulse?: StatusFooterPulse;
  onJumpToShock?: () => void;
  onJumpToOutbreak?: () => void;
  onToggleTour?: () => void;
  onUnmuteDispatch?: () => void;
}

export const StatusFooter = memo(function StatusFooter({
  probe,
  pulse,
  onJumpToShock,
  onJumpToOutbreak,
  onToggleTour,
  onUnmuteDispatch,
}: StatusFooterProps) {
  const showFloraDef = Boolean(probe && probe.terrain !== 'rock' && probe.nutrients > 0.005);
  const pherSign = probe && probe.pheromones > 0.0005 ? '+' : '';
  const probeTitle = probe
    ? `TERRAIN: ${probe.terrain.toUpperCase()} | CELL (${probe.gx}, ${probe.gy}) | TEMP: ${formatFixed(probe.temperature, 2)} | NUTRIENT: ${formatFixed(probe.nutrients, 3)} | PHEROMONE: ${pherSign}${formatFixed(probe.pheromones, 3)} | HAZARD: ${formatFixed(probe.hazard, 3)} | FERTILITY: ${formatFixed(probe.fertility, 3)}${showFloraDef ? ` | DEF: ${formatFixed(probe.floraDefense, 3)}` : ''}${probe.fireIntensity > 0.015 ? ` | FIRE: ${(probe.fireIntensity * 100).toFixed(0)}%` : ''}${probe.carcass > 0.0005 ? ` | CARCASS: ${formatFixed(probe.carcass, 3)}` : ''}${probe.flowSpeed > 0.005 ? ` | FLOW: ${formatFixed(probe.flowSpeed, 2)}` : ''}`
    : undefined;

  const safeHerb = pulse && Number.isFinite(pulse.herb) ? Math.max(0, pulse.herb) : 0;
  const safeOmni = pulse && Number.isFinite(pulse.omni) ? Math.max(0, pulse.omni) : 0;
  const safeCarn = pulse && Number.isFinite(pulse.carn) ? Math.max(0, pulse.carn) : 0;
  const totalGuild = Math.max(1, safeHerb + safeOmni + safeCarn);
  const herbPct = (safeHerb / totalGuild) * 100;
  const omniPct = (safeOmni / totalGuild) * 100;
  const carnPct = Math.max(0, 100 - herbPct - omniPct);

  return (
    <footer className="es-panel-contain h-8 shrink-0 bg-white border-t-4 border-black px-2.5 flex items-center justify-between gap-2 text-[10px] font-bold select-none overflow-hidden whitespace-nowrap">
      <div
        className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden whitespace-nowrap tabular-nums"
        data-testid="cell-probe"
        title={probeTitle}
      >
        {probe ? (
          <>
            <span className="border-2 border-black bg-black text-[#FFE600] px-1.5 py-0 leading-4 shrink-0">
              TERRAIN: {probe.terrain.toUpperCase()}
            </span>
            <span className="border-2 border-black bg-[#FFE600] px-1.5 py-0 leading-4 shrink-0">
              CELL ({probe.gx}, {probe.gy})
            </span>
            <span className="border-2 border-black bg-[#FFF6B3] px-1.5 py-0 leading-4 shrink-0">
              NUTRIENT: {formatFixed(probe.nutrients, 3)}
            </span>
            <span className="border-2 border-black bg-[#FFF6B3] px-1.5 py-0 leading-4 shrink-0">
              PHEROMONE: {pherSign}{formatFixed(probe.pheromones, 3)}
            </span>
            <span className="border-2 border-black bg-[#FFF6B3] px-1.5 py-0 leading-4 shrink-0">
              TEMP: {formatFixed(probe.temperature, 2)}
            </span>
            {probe.fireIntensity > 0.015 && (
              <span
                className="border-2 border-black bg-[#FF2E93] text-black px-1.5 py-0 leading-4 shrink-0"
                data-testid="probe-fire"
              >
                FIRE: {formatFixed(probe.fireIntensity, 2)}
              </span>
            )}
            <span className="border-2 border-black bg-[#FFF6B3] px-1.5 py-0 leading-4 shrink-0">
              HAZARD: {formatFixed(probe.hazard, 3)}
            </span>
            <span className="border-2 border-black bg-[#FFF6B3] px-1.5 py-0 leading-4 shrink-0">
              FERTILITY: {formatFixed(probe.fertility, 3)}
            </span>
            {showFloraDef && probe && (
              <span
                className="border-2 border-black bg-[#FFF6B3] px-1.5 py-0 leading-4 shrink-0"
                data-testid="probe-flora-def"
              >
                DEF: {formatFixed(probe.floraDefense, 3)}
              </span>
            )}
            {probe.carcass > 0.0005 && (
              <span className="border-2 border-black bg-[#FFF6B3] px-1.5 py-0 leading-4 shrink-0">
                CARCASS: {formatFixed(probe.carcass, 3)}
              </span>
            )}
            {probe.flowSpeed > 0.005 && (
              <span
                className="border-2 border-black bg-[#FFF6B3] px-1.5 py-0 leading-4 shrink-0"
                data-testid="probe-flow"
              >
                FLOW: {formatFixed(probe.flowSpeed, 2)}
              </span>
            )}
          </>
        ) : pulse ? (
          <div className="flex items-center gap-1.5 min-w-0 overflow-hidden" data-testid="terrarium-pulse">
            <span
              className="w-14 h-3 border-2 border-black bg-white flex shrink-0 overflow-hidden"
              title={`Trophic Split: ${pulse.herb}H / ${pulse.omni}O / ${pulse.carn}C`}
            >
              {pulse.herb > 0 && <span className="h-full bg-[#34d399]" style={{ width: `${herbPct}%` }} />}
              {pulse.omni > 0 && <span className="h-full bg-[#FFE600]" style={{ width: `${omniPct}%` }} />}
              {pulse.carn > 0 && <span className="h-full bg-[#FF2E93]" style={{ width: `${carnPct}%` }} />}
            </span>
            <span className="border-2 border-black bg-[#FFF6B3] px-1.5 py-0 leading-4 shrink-0">
              {pulse.herb}H/{pulse.omni}O/{pulse.carn}C
            </span>
            <span className="border-2 border-black bg-[#FFE600] px-1.5 py-0 leading-4 shrink-0 uppercase">
              {pulse.season} · {pulse.circadianPhase}
            </span>
            <span className="border-2 border-black bg-[#FFF6B3] px-1.5 py-0 leading-4 shrink-0">
              FLORA {formatFixed(pulse.floraPct, 0)}%
            </span>
            <span className="border-2 border-black bg-[#FFF6B3] px-1.5 py-0 leading-4 shrink-0">
              {pulse.species} SP
            </span>
            {pulse.disturbanceKind !== 'none' &&
              pulse.disturbanceIntensity > 0.04 &&
              (onJumpToShock ? (
                <button
                  type="button"
                  onClick={onJumpToShock}
                  data-testid="pulse-shock-btn"
                  title="Jump camera to active disturbance zone"
                  className="border-2 border-black bg-[#FF2E93] bg-pink-focus text-black px-1.5 py-0 leading-4 shrink-0 uppercase cursor-pointer"
                >
                  !{formatDisturbanceKind(pulse.disturbanceKind)}
                </button>
              ) : (
                <span className="border-2 border-black bg-[#FF2E93] text-black px-1.5 py-0 leading-4 shrink-0 uppercase">
                  !{formatDisturbanceKind(pulse.disturbanceKind)}
                </span>
              ))}
            {pulse.infectedCount >= 10 &&
              (onJumpToOutbreak ? (
                <button
                  type="button"
                  onClick={onJumpToOutbreak}
                  data-testid="pulse-outbreak-btn"
                  title="Follow most infected host"
                  className="border-2 border-black bg-[#FF2E93] bg-pink-focus text-black px-1.5 py-0 leading-4 shrink-0 cursor-pointer"
                >
                  {pulse.infectedCount} INF
                </button>
              ) : (
                <span className="border-2 border-black bg-[#FF2E93] text-black px-1.5 py-0 leading-4 shrink-0">
                  {pulse.infectedCount} INF
                </span>
              ))}
            {pulse.tourActive &&
              (onToggleTour ? (
                <button
                  type="button"
                  onClick={onToggleTour}
                  data-testid="pulse-tour-btn"
                  title="Pause Auto-Tour (A)"
                  className="border-2 border-black bg-[#FFE600] bg-dark-focus text-black px-1.5 py-0 leading-4 shrink-0 cursor-pointer"
                >
                  TOUR
                </button>
              ) : (
                <span className="border-2 border-black bg-[#FFE600] text-black px-1.5 py-0 leading-4 shrink-0">
                  TOUR
                </span>
              ))}
            {pulse.dispatchEnabled === false && onUnmuteDispatch && (
              <button
                type="button"
                onClick={onUnmuteDispatch}
                data-testid="btn-dispatch-unmute"
                title="Re-enable automatic terrarium dispatches"
                className="border-2 border-dashed border-black bg-[#FFF6B3] bg-dark-focus text-black px-1.5 py-0 leading-4 shrink-0 cursor-pointer"
              >
                ALERTS OFF
              </button>
            )}
          </div>
        ) : (
          <span className="text-[11px] truncate">
            Hover over the arena to inspect live continuous field values
          </span>
        )}
      </div>

      {probe ? (
        <>
          <div className="text-[10px] shrink-0 hidden 2xl:block">
            Space: Play/Pause · .: Step · R: Reset · 0: 1:1 View · F11/F: Fullscreen · Z: Glass · A: Tour · N: Next Tour · U: Sound · S: 0.5x · [/]: Speed · M: Minimap · +/-/Arrows: Camera · T: Terrain · 1-9: Overlays · K: Thermal · V: Display · ?: About
          </div>
          <div className="text-[10px] shrink-0 hidden lg:block 2xl:hidden">
            ?: About · Z: Glass · A: Tour
          </div>
        </>
      ) : (
        <>
          <div className="text-[10px] shrink-0 hidden 2xl:block">
            Space: Play/Pause · .: Step · R: Reset · 0: 1:1 View · F11/F: Fullscreen · Z: Glass · A: Tour · N: Next Tour · U: Sound · S: 0.5x · [/]: Speed · M: Minimap · +/-/Arrows: Camera · T: Terrain · 1-9: Overlays · K: Thermal · V: Display · H: FX · ?: About
          </div>
          <div className="text-[10px] shrink-0 hidden lg:block 2xl:hidden">
            ?: About · Z: Glass · A: Tour · F: Fullscreen
          </div>
        </>
      )}
    </footer>
  );
});
