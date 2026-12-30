import { memo } from 'react';
import type { CSSProperties } from 'react';
import { Volume2, VolumeX, X } from 'lucide-react';
import type { TerrariumDispatch } from '../core/terrariumObserver.ts';
import type { TelemetrySnapshot } from '../engine/types.ts';
import type { BrushState, VisualPreset } from '../renderer/types.ts';

export interface ArenaOverlaysProps {
  glassMode: boolean;
  glassDockHovered: boolean;
  glassDockIdle: boolean;
  paused: boolean;
  slowMo: boolean;
  audioMuted: boolean;
  tourActive: boolean;
  tourLabel: string | null;
  tourShortTag: string | null;
  tourDwellPct: number;
  hasInspectedCreature: boolean;
  toastMessage: string | null;
  dispatch: TerrariumDispatch | null;
  topBannerStyle: CSSProperties;
  visualPreset: VisualPreset;
  temperatureOverlayOpen?: boolean;
  metaOpen: boolean;
  minimapOpen: boolean;
  telemetry: TelemetrySnapshot;
  extinctionDismissed: boolean;
  onSetGlassDockHovered: (hovered: boolean) => void;
  onToggleGlass: () => void;
  onTogglePause: () => void;
  onToggleSlowMo: () => void;
  onToggleAudioMute: () => void;
  onToggleTour: () => void;
  onNextTourShot: () => void;
  onDispatchJump: () => void;
  onMuteDispatch: () => void;
  onClearDispatch: () => void;
  onSetExtinctionDismissed: (dismissed: boolean) => void;
  onReseedColony: () => void;
  onBrushChange: (patch: Partial<BrushState>) => void;
  onShowToast: (msg: string) => void;
  onReset: () => void;
}

export const ArenaOverlays = memo(function ArenaOverlays({
  glassMode,
  glassDockHovered,
  glassDockIdle,
  paused,
  slowMo,
  audioMuted,
  tourActive,
  tourLabel,
  tourShortTag,
  tourDwellPct,
  hasInspectedCreature,
  toastMessage,
  dispatch,
  topBannerStyle,
  visualPreset,
  temperatureOverlayOpen = false,
  metaOpen,
  minimapOpen,
  telemetry,
  extinctionDismissed,
  onSetGlassDockHovered,
  onToggleGlass,
  onTogglePause,
  onToggleSlowMo,
  onToggleAudioMute,
  onToggleTour,
  onNextTourShot,
  onDispatchJump,
  onMuteDispatch,
  onClearDispatch,
  onSetExtinctionDismissed,
  onReseedColony,
  onBrushChange,
  onShowToast,
  onReset,
}: ArenaOverlaysProps) {
  return (
    <>
      {glassMode && (
        <div
          data-testid="glass-mode-dock"
          onMouseEnter={() => onSetGlassDockHovered(true)}
          onMouseLeave={() => onSetGlassDockHovered(false)}
          onFocus={() => onSetGlassDockHovered(true)}
          onBlur={() => onSetGlassDockHovered(false)}
          className="absolute top-3 right-3 z-40 flex items-center gap-1 select-none"
        >
          {glassDockIdle && !glassDockHovered ? (
            <button
              type="button"
              onClick={onToggleGlass}
              data-testid="btn-exit-glass"
              title="Exit Terrarium Glass mode (Z / Esc)"
              className="brutal-btn-sm bg-[#FFF6B3] bg-dark-focus text-black px-2 py-1 text-[10px] font-bold"
            >
              GLASS [Z]
            </button>
          ) : (
            <div className="border-[3px] border-black bg-white p-1 brutal-shadow-sm flex items-center gap-1">
              <button
                type="button"
                onClick={onTogglePause}
                className={`brutal-btn-sm px-1.5 py-0.5 text-[10px] font-bold ${
                  paused ? 'bg-[#FF2E93] bg-pink-focus text-black' : 'bg-white bg-dark-focus text-black'
                }`}
              >
                {paused ? 'PLAY' : 'PAUSE'}
              </button>
              <button
                type="button"
                onClick={onToggleSlowMo}
                data-testid="btn-glass-slowmo"
                aria-pressed={slowMo}
                title="Toggle 0.5x slow-motion (S)"
                className={`brutal-btn-sm px-1.5 py-0.5 text-[10px] font-bold ${
                  slowMo ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white bg-dark-focus text-black'
                }`}
              >
                0.5x
              </button>
              <button
                type="button"
                onClick={onToggleTour}
                className={`brutal-btn-sm min-h-[24px] px-1.5 py-0.5 text-[10px] font-bold ${
                  tourActive ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white bg-dark-focus text-black'
                }`}
              >
                TOUR
              </button>
              <button
                type="button"
                onClick={onToggleAudioMute}
                data-testid="btn-glass-audio"
                data-audio-mute-toggle="true"
                aria-pressed={!audioMuted}
                aria-label={audioMuted ? 'Unmute terrarium soundscape (U)' : 'Mute terrarium soundscape (U)'}
                title="Mute / Unmute soundscape (U)"
                className={`brutal-btn-sm px-1 py-0.5 text-[10px] font-bold inline-flex items-center justify-center ${
                  audioMuted
                    ? 'bg-white border-dashed bg-dark-focus text-black'
                    : 'bg-[#FFE600] bg-dark-focus text-black'
                }`}
              >
                {audioMuted ? (
                  <VolumeX className="w-3 h-3" aria-hidden="true" />
                ) : (
                  <Volume2 className="w-3 h-3" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                onClick={onToggleGlass}
                data-testid="btn-exit-glass"
                title="Exit Terrarium Glass mode (Z / Esc)"
                className="brutal-btn-sm min-h-[24px] bg-[#FFE600] bg-dark-focus text-black px-1.5 py-0.5 text-[10px] font-bold"
              >
                EXIT GLASS [Z]
              </button>
            </div>
          )}
        </div>
      )}

      {tourActive && !hasInspectedCreature && (
        <div
          data-testid="tour-status-badge"
          className={`absolute ${
            metaOpen && !glassMode ? 'right-3 max-w-[calc(100%-404px)]' : 'left-3'
          } top-3 overflow-hidden z-20 border-[3px] border-black bg-[#FFE600] text-black px-2 py-1 text-[10px] font-bold brutal-shadow-sm flex items-center gap-1.5 select-none`}
        >
          <span>TOUR · {tourLabel ?? tourShortTag ?? 'EXPLORING'}</span>
          <button
            type="button"
            onClick={onNextTourShot}
            data-testid="btn-tour-next"
            className="brutal-btn-sm min-h-[24px] min-w-[24px] bg-white bg-dark-focus text-black px-1 py-0 text-[10px] font-bold inline-flex items-center justify-center"
            title="Next Auto-Tour shot (N)"
            aria-label="Next Auto-Tour shot"
          >
            »
          </button>
          <button
            type="button"
            onClick={onToggleTour}
            className="brutal-btn-sm min-h-[24px] bg-white bg-dark-focus text-black px-1.5 py-0 text-[10px] font-bold"
            title="Pause Auto-Tour (A)"
          >
            PAUSE [A]
          </button>
          <div className="pointer-events-none absolute left-0 right-0 bottom-0 h-[2px] bg-black">
            <div
              className="h-full bg-[#FF2E93]"
              style={{ width: `${Math.min(100, Math.max(0, tourDwellPct))}%` }}
            />
          </div>
        </div>
      )}

      {toastMessage && (
        <div
          className="absolute z-[60] pointer-events-none flex justify-center"
          style={topBannerStyle}
        >
          <div
            className="max-w-[min(460px,100%)] border-[3px] border-black bg-[#FFE600] text-black px-2.5 py-1 text-[11px] font-bold brutal-shadow text-center break-words leading-tight"
            data-testid="toast-banner"
            role="status"
            aria-live="polite"
          >
            {toastMessage}
          </div>
        </div>
      )}

      {!toastMessage && dispatch && (
        <div
          className="absolute z-[55] pointer-events-none flex justify-center"
          style={topBannerStyle}
        >
          <div
            data-testid="terrarium-dispatch"
            role="status"
            aria-live="polite"
            className="pointer-events-auto max-w-[min(520px,100%)] border-[3px] border-black bg-[#FFF6B3] text-black px-2 py-1 text-[10px] font-bold brutal-shadow-sm flex flex-wrap items-center justify-center gap-1.5"
          >
            <span className="border border-black bg-[#FF2E93] text-black px-1.5 py-0 text-[10px] font-bold uppercase">
              {dispatch.tag}
            </span>
            <span>{dispatch.summary}</span>
            <button
              type="button"
              onClick={onDispatchJump}
              data-testid="btn-dispatch-jump"
              className="brutal-btn-sm bg-[#FFE600] bg-dark-focus text-black px-1.5 py-0 text-[10px] font-bold"
            >
              {dispatch.actionLabel}
            </button>
            <button
              type="button"
              onClick={onMuteDispatch}
              data-testid="btn-dispatch-mute"
              title="Mute automatic terrarium dispatches"
              className="brutal-btn-sm bg-white bg-dark-focus text-black px-1 py-0 text-[10px] font-bold"
            >
              MUTE
            </button>
            <button
              type="button"
              onClick={onClearDispatch}
              data-testid="btn-dispatch-dismiss"
              aria-label="Dismiss dispatch"
              className="brutal-btn-sm min-h-[24px] min-w-[24px] bg-white bg-dark-focus text-black p-0.5 inline-flex items-center justify-center"
            >
              <X className="w-3 h-3" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {(visualPreset === 'scientific' || temperatureOverlayOpen) && (
        <div
          className={`absolute ${
            !hasInspectedCreature && (glassMode || !metaOpen)
              ? 'left-3 bottom-3'
              : minimapOpen
                ? 'right-[232px] bottom-3'
                : 'right-[86px] bottom-3'
          } z-20 pointer-events-none select-none flex flex-col gap-2 items-start`}
        >
          {temperatureOverlayOpen && (
            <div
              className="border-[3px] border-black bg-white text-black px-2.5 py-1.5 brutal-shadow-sm"
              data-testid="thermal-scale-legend"
            >
              <div className="text-[10px] font-bold uppercase tracking-wider border-b-2 border-black pb-0.5 mb-1">
                THERMAL SCALE (Cold → Hot)
              </div>
              <div className="flex items-center gap-1 text-[10px] font-bold">
                {[
                  { hex: '#1c3394', label: 'Cold' },
                  { hex: '#1fb3c2', label: 'Cool' },
                  { hex: '#47cc6b', label: 'Mid' },
                  { hex: '#faad29', label: 'Warm' },
                  { hex: '#f5332e', label: 'Hot' },
                ].map((stop) => (
                  <span key={stop.label} className="inline-flex items-center gap-1">
                    <span
                      className="inline-block w-3 h-3 border border-black shrink-0"
                      style={{ background: stop.hex }}
                    />
                    <span>{stop.label}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {visualPreset === 'scientific' && (
            <div
              className="border-[3px] border-black bg-white text-black px-2.5 py-2 brutal-shadow-sm"
              data-testid="scientific-terrain-legend"
            >
              <div className="flex items-center justify-between gap-3 border-b-2 border-black pb-1 mb-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider">
                  TERRAIN BIOMES
                </span>
                <div className="flex items-center gap-1">
                  {telemetry.stats.disturbance.kind !== 'none' && (
                    <span
                      className="px-1.5 py-0.5 bg-[#FF2E93] border border-black text-[10px] font-bold uppercase text-black"
                      data-testid="legend-disturbance"
                    >
                      !{telemetry.stats.disturbance.kind.replace('_', ' ')}
                    </span>
                  )}
                  <span
                    className="px-1.5 py-0.5 bg-[#FFE600] border border-black text-[10px] font-bold uppercase"
                    data-testid="legend-season"
                  >
                    {telemetry.stats.season.toUpperCase()} ·{' '}
                    {telemetry.stats.circadianPhase.toUpperCase()}
                  </span>
                </div>
              </div>
              <div className="space-y-1 text-[10px] leading-tight">
                <div className="flex items-center gap-1.5">
                  <span className="inline-block w-2.5 h-2.5 border border-black bg-[#0f528a] shrink-0" />
                  <span className="font-bold">WATER</span>
                  <span className="text-black">Drag barrier · Oasis flora</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="inline-block w-2.5 h-2.5 border border-black bg-[#465872] shrink-0" />
                  <span className="font-bold">ROCK</span>
                  <span className="text-black">Solid wall · Blocks LOS</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="inline-block w-2.5 h-2.5 border border-black bg-[#2c6e49] shrink-0" />
                  <span className="font-bold">FERTILE</span>
                  <span className="text-black">High flora · Carrying cap</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="inline-block w-2.5 h-2.5 border border-black bg-[#4a3524] shrink-0" />
                  <span className="font-bold">BARREN</span>
                  <span className="text-black">Sparse food · High drain</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="inline-block w-2.5 h-2.5 border border-black bg-[#154d47] shrink-0" />
                  <span className="font-bold">REFUGE</span>
                  <span className="text-black">Canopy cover · Stealth</span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {telemetry.evolution.extinct &&
        (extinctionDismissed ? (
          (() => {
            const baseTopPx = Number.parseInt(String(topBannerStyle.top ?? '12px'), 10);
            const resolvedTopPx = Number.isFinite(baseTopPx) ? baseTopPx : 12;
            const restoreTopPx = toastMessage || dispatch ? resolvedTopPx + 42 : resolvedTopPx;
            return (
              <div
                className="absolute z-40 pointer-events-none flex justify-center"
                style={{
                  left: topBannerStyle.left,
                  right: topBannerStyle.right,
                  top: `${restoreTopPx}px`,
                }}
              >
                <button
                  type="button"
                  data-testid="btn-extinction-restore"
                  onClick={() => onSetExtinctionDismissed(false)}
                  className="pointer-events-auto brutal-btn-sm bg-[#FFE600] bg-dark-focus text-black px-2.5 py-1 text-[10px] font-bold uppercase whitespace-nowrap"
                  role="status"
                >
                  EXTINCT · SHOW RECOVERY
                </button>
              </div>
            );
          })()
        ) : (
          <div
            className="absolute top-14 left-1/2 -translate-x-1/2 z-40 max-w-md w-[calc(100%-1.5rem)] border-4 border-black bg-[#FFE600] text-black p-3.5 brutal-shadow-lg"
            data-testid="extinction-banner"
            role="alert"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold uppercase tracking-wider">
                ECOSYSTEM EXTINCTION
              </div>
              <button
                type="button"
                data-testid="btn-extinction-dismiss"
                onClick={() => onSetExtinctionDismissed(true)}
                aria-label="Hide extinction recovery banner"
                title="Minimize extinction banner"
                className="brutal-btn-sm bg-white bg-dark-focus text-black p-1 shrink-0"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-1 text-[11px] font-normal text-black">
              Natural animal spawning is disabled. Reseed or spawn manually.
            </p>
            <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 border-y-2 border-black py-1.5 text-[10px] font-bold">
              <div>Tick: {telemetry.tick}</div>
              <div>Max Gen: {telemetry.evolution.maxGeneration}</div>
              <div>Births: {telemetry.evolution.totalBirths}</div>
              <div>
                Deaths (Stv/Prd/Dis/Oth): {telemetry.evolution.starvationDeaths}/
                {telemetry.evolution.predationDeaths}/{telemetry.evolution.diseaseDeaths}/
                {telemetry.evolution.hazardDeaths + telemetry.evolution.oldAgeDeaths}
              </div>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="btn-extinction-reseed"
                onClick={onReseedColony}
                className="brutal-btn-sm bg-dark-focus bg-white text-black px-2.5 py-1.5 text-[11px] font-bold uppercase"
              >
                RESEED COLONY (+8)
              </button>
              <button
                type="button"
                data-testid="btn-extinction-brush"
                onClick={() => {
                  onBrushChange({ tool: 'spawn_creature' });
                  onShowToast('Click traversable terrain to manually spawn an organism.');
                }}
                className="brutal-btn-sm bg-pink-focus bg-[#FF2E93] text-black px-2.5 py-1.5 text-[11px] font-bold uppercase"
              >
                +ORGANISM BRUSH
              </button>
              <button
                type="button"
                data-testid="btn-extinction-reset"
                onClick={onReset}
                className="brutal-btn-sm bg-dark-focus bg-black text-[#FFE600] px-2.5 py-1.5 text-[11px] font-bold uppercase"
              >
                RESET WORLD
              </button>
            </div>
          </div>
        ))}
    </>
  );
});
