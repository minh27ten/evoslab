import {
  memo,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  Crosshair,
  Dna,
  Download,
  HelpCircle,
  Maximize2,
  Microscope,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Target,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AudioUnlockState } from '../audio/types.ts';
import { APP_VERSION } from '../core/appMeta.ts';
import { SPEED_OPTIONS } from '../core/uiFormatters.ts';
import { MAP_SIZE_PRESETS, WORLD_PRESETS, type MapScaleTier } from '../engine/presets.ts';
import type { PresetId } from '../engine/types.ts';
import type { RendererMode, VisualPreset } from '../renderer/types.ts';

export interface TopBarProps {
  paused: boolean;
  speed: number;
  effectiveSpeed: number;
  preset: PresetId;
  mapScaleTier: MapScaleTier | null;
  worldDimensionsLabel: string;
  isFullscreen: boolean;
  tourActive: boolean;
  glassMode: boolean;
  audioMuted: boolean;
  audioUnlockState: AudioUnlockState;
  visualPreset: VisualPreset;
  tick: number;
  fps: number;
  tps: number;
  population: number;
  maxGeneration: number;
  rendererMode: RendererMode;
  sidebarOpen: boolean;
  metaOpen: boolean;
  aboutOpen: boolean;
  labMode: boolean;
  resetArmed?: boolean;
  metaButtonRef?: RefObject<HTMLButtonElement | null>;
  aboutButtonRef?: RefObject<HTMLButtonElement | null>;
  onTogglePause: () => void;
  onStepOnce: () => void;
  onReset: () => void;
  onPresetChange: (preset: PresetId) => void;
  onMapSizeChange: (tier: MapScaleTier) => void;
  onToggleFullscreen: () => void;
  onToggleTour: () => void;
  onToggleGlass: () => void;
  onToggleAudioMute: () => void;
  onVisualPresetChange: (preset: VisualPreset) => void;
  onSpeedChange: (speed: number) => void;
  onInspectElite: () => void;
  onToggleMeta: () => void;
  onSaveJSON: () => void;
  onSaveBinary: () => void;
  onLoadFile: (file: File) => void;
  onResetView: () => void;
  onToggleSidebar: () => void;
  onToggleAbout: () => void;
  onToggleLabMode: () => void;
}

const VISUAL_PRESETS: Array<{ id: VisualPreset; label: string; title: string }> = [
  { id: 'cinematic', label: 'CINEMATIC', title: 'Full bioluminescence, swim trails & FX particles (V)' },
  { id: 'scientific', label: 'SCIENTIFIC', title: 'High-contrast vectors, overlays & species tags (V)' },
  { id: 'turbo', label: 'TURBO', title: 'Minimal overlay rendering optimized for 10x-20x speed (V)' },
];

export const TopBar = memo(function TopBar({
  paused,
  speed,
  effectiveSpeed,
  preset,
  mapScaleTier,
  worldDimensionsLabel,
  isFullscreen,
  tourActive,
  glassMode,
  audioMuted,
  audioUnlockState,
  visualPreset,
  tick,
  fps,
  tps,
  population,
  maxGeneration,
  rendererMode,
  sidebarOpen,
  metaOpen,
  aboutOpen,
  labMode,
  resetArmed = false,
  metaButtonRef,
  aboutButtonRef,
  onTogglePause,
  onStepOnce,
  onReset,
  onPresetChange,
  onMapSizeChange,
  onToggleFullscreen,
  onToggleTour,
  onToggleGlass,
  onToggleAudioMute,
  onVisualPresetChange,
  onSpeedChange,
  onInspectElite,
  onToggleMeta,
  onSaveJSON,
  onSaveBinary,
  onLoadFile,
  onResetView,
  onToggleSidebar,
  onToggleAbout,
  onToggleLabMode,
}: TopBarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectKeyNavRef = useRef(false);
  const sizeKeyNavRef = useRef(false);
  const [draftPreset, setDraftPreset] = useState<PresetId>(preset);
  const resolvedMapScaleStr = mapScaleTier !== null ? String(mapScaleTier) : 'custom';
  const [draftMapScale, setDraftMapScale] = useState<string>(resolvedMapScaleStr);
  const fpsTone = fps >= 45 ? 'bg-[#FFE600]' : fps >= 25 ? 'bg-[#FFF6B3]' : 'bg-[#FF2E93]';

  useEffect(() => {
    setDraftPreset(preset);
    selectKeyNavRef.current = false;
  }, [preset]);

  useEffect(() => {
    setDraftMapScale(resolvedMapScaleStr);
    sizeKeyNavRef.current = false;
  }, [resolvedMapScaleStr]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onLoadFile(file);
    }
    e.target.value = '';
  };

  if (!labMode) {
    return (
      <header
        data-testid="topbar-watch-mode"
        className="es-panel-contain es-focus-inset shrink-0 bg-[#FFE600] border-b-4 border-black px-1.5 lg:px-2.5 py-1.5 flex items-center justify-between gap-1 lg:gap-2 z-20 select-none"
      >
        <div className="flex items-center gap-1 lg:gap-1.5 min-w-0 flex-1 overflow-x-auto">
          <div className="flex items-center gap-1 bg-white border-[3px] border-black px-1.5 lg:px-2 py-0.5 brutal-shadow-sm shrink-0">
            <span className="font-bold text-xs tracking-tight text-black">EVOSLAB</span>
            <span className="es-yellow-on-black text-[10.5px] font-bold bg-black text-[#FFE600] px-1 py-0.5 tabular-nums">
              v{APP_VERSION}
            </span>
          </div>

          <button
            type="button"
            onClick={onTogglePause}
            data-testid="btn-pause-toggle"
            aria-pressed={paused}
            title="Play / Pause (Space)"
            className={`brutal-btn-sm min-w-[74px] justify-center px-1.5 lg:px-2 py-1 text-[11px] font-bold inline-flex items-center gap-1 shrink-0 ${
              paused
                ? 'bg-[#FF2E93] bg-pink-focus text-black'
                : 'bg-white bg-dark-focus text-black'
            }`}
          >
            {paused ? <Play className="w-3.5 h-3.5" aria-hidden="true" /> : <Pause className="w-3.5 h-3.5" aria-hidden="true" />}
            <span>{paused ? 'PLAY' : 'PAUSE'}</span>
          </button>

          <label className="flex items-center gap-1 bg-white border-2 border-black px-1 lg:px-1.5 py-0.5 text-[11px] font-bold shrink-0">
            <span className="text-[10px] hidden lg:inline">WORLD</span>
            <select
              value={draftPreset}
              onMouseDown={() => {
                selectKeyNavRef.current = false;
              }}
              onKeyDown={(e: KeyboardEvent<HTMLSelectElement>) => {
                if (
                  e.key === 'ArrowUp' ||
                  e.key === 'ArrowDown' ||
                  e.key === 'Home' ||
                  e.key === 'End'
                ) {
                  selectKeyNavRef.current = true;
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  selectKeyNavRef.current = false;
                  if (draftPreset !== preset) {
                    onPresetChange(draftPreset);
                  }
                  e.currentTarget.blur();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  selectKeyNavRef.current = false;
                  setDraftPreset(preset);
                  e.currentTarget.blur();
                }
              }}
              onChange={(e) => {
                const next = e.target.value as PresetId;
                setDraftPreset(next);
                if (!selectKeyNavRef.current) {
                  onPresetChange(next);
                  e.currentTarget.blur();
                }
              }}
              onBlur={() => {
                if (selectKeyNavRef.current) {
                  selectKeyNavRef.current = false;
                  setDraftPreset(preset);
                }
              }}
              data-testid="select-preset"
              aria-label="World scenario preset"
              className="bg-dark-focus bg-[#FFF6B3] border border-black px-1 py-0.5 text-[11px] font-bold text-black cursor-pointer max-w-[152px] lg:max-w-none"
            >
              {Object.values(WORLD_PRESETS).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>

          <div
            role="group"
            aria-label="Playback speed"
            className="flex items-center gap-1 shrink-0"
          >
            {([0.5, 1, 3] as const).map((opt) => {
              const active = effectiveSpeed === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => onSpeedChange(opt)}
                  data-testid={`speed-btn-${opt}`}
                  aria-pressed={active}
                  className={`brutal-btn-sm min-h-[24px] px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                    active ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white bg-dark-focus text-black'
                  }`}
                >
                  {opt}x
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-1 lg:gap-1.5 shrink-0">
          <div
            className="border-2 border-black bg-[#FFF6B3] px-1.5 lg:px-2 py-0.5 text-[11px] font-bold inline-flex items-center gap-1 tabular-nums"
            data-testid="metric-pop"
            title="Living creatures"
          >
            <span className="text-[10px]">POP</span>
            <span className={population > 0 ? 'bg-white px-1 border border-black' : 'bg-[#FF2E93] px-1 border border-black'}>
              {population}
            </span>
          </div>

          <button
            type="button"
            onClick={onToggleTour}
            data-testid="btn-toggle-tour"
            aria-pressed={tourActive}
            title="Auto-Tour camera (A)"
            className={`brutal-btn-sm min-h-[24px] px-1.5 lg:px-2 py-0.5 text-[10px] font-bold ${
              tourActive ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white bg-dark-focus text-black'
            }`}
          >
            TOUR
          </button>

          <button
            type="button"
            onClick={onToggleGlass}
            data-testid="btn-glass-mode"
            aria-pressed={glassMode}
            title="Terrarium Glass minimal-chrome view (Z)"
            className="brutal-btn-sm min-h-[24px] px-1.5 lg:px-2 py-0.5 text-[10px] font-bold bg-white bg-dark-focus text-black"
          >
            GLASS
          </button>

          <button
            type="button"
            onClick={onToggleAudioMute}
            data-testid="btn-audio-toggle"
            data-audio-mute-toggle="true"
            aria-pressed={!audioMuted}
            aria-label={audioMuted ? 'MUTE - Unmute sound (U)' : 'SND - Mute sound (U)'}
            title={audioMuted ? 'Unmute sound (U)' : 'Mute sound (U)'}
            className={`brutal-btn-sm min-h-[24px] px-1.5 lg:px-2 py-0.5 text-[10px] font-bold inline-flex items-center gap-1 ${
              audioMuted
                ? 'bg-white border-dashed bg-dark-focus text-black'
                : 'bg-[#FFE600] bg-dark-focus text-black'
            }`}
          >
            {audioMuted ? (
              <>
                <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                <span>MUTE</span>
              </>
            ) : (
              <>
                <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>SND</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleLabMode}
            data-testid="btn-lab-mode"
            aria-pressed={false}
            title="Open Lab Mode for genetics, brain nets, brushes, snapshots, and custom rules"
            className="brutal-btn-sm min-h-[24px] es-yellow-on-black bg-black bg-dark-focus text-[#FFE600] px-1.5 lg:px-2 py-0.5 text-[11px] font-bold inline-flex items-center gap-1"
          >
            <Microscope className="w-3.5 h-3.5" strokeWidth={2.4} aria-hidden="true" />
            <span>LAB MODE</span>
          </button>

          <button
            ref={aboutButtonRef}
            type="button"
            onClick={onToggleAbout}
            data-testid="btn-open-about"
            aria-expanded={aboutOpen}
            aria-haspopup="dialog"
            aria-label="Guide and shortcuts"
            title="Quick guide and shortcuts (?)"
            className={`brutal-btn-sm min-h-[24px] px-1.5 lg:px-2 py-0.5 text-[10px] font-bold inline-flex items-center gap-1 ${
              aboutOpen ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white bg-dark-focus text-black'
            }`}
          >
            <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
            <span>GUIDE</span>
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            data-testid="btn-fullscreen"
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen (F11 / F / Esc)' : 'Enter fullscreen (F11 / F)'}
            title={isFullscreen ? 'Exit fullscreen (F11 / F / Esc)' : 'Fullscreen (F11 / F)'}
            className={`brutal-btn-sm min-w-[24px] min-h-[24px] px-1.5 py-0.5 text-[10px] font-bold inline-flex items-center justify-center self-stretch ${
              isFullscreen ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white bg-dark-focus text-black'
            }`}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>
    );
  }

  return (
    <header data-testid="topbar-lab-mode" className="es-panel-contain es-focus-inset shrink-0 bg-white border-b-4 border-black z-20 select-none">
      {/* Row 1: Brand, Transport, Scenario & Pinned Right Utility Controls */}
      <div className="bg-[#FFE600] border-b-[3px] border-black px-2 py-1.5 flex items-center justify-between gap-1.5">
        <div className="flex-1 min-w-0 overflow-x-auto flex items-center justify-between gap-1 2xl:gap-1.5">
          <div className="flex items-center gap-1 2xl:gap-1.5 shrink-0">
            <div className="flex items-center gap-1 bg-white border-[3px] border-black px-1.5 py-0.5 brutal-shadow-sm">
              <span className="font-bold text-xs tracking-tight text-black">EVOSLAB</span>
              <span className="es-yellow-on-black text-[10.5px] font-bold bg-black text-[#FFE600] px-1 py-0.5 tabular-nums">
                v{APP_VERSION}
              </span>
            </div>

            <button
              type="button"
              onClick={onTogglePause}
              data-testid="btn-pause-toggle"
              aria-pressed={paused}
              title="Pause / Resume simulation (Space)"
              className={`brutal-btn-sm min-w-[74px] justify-center px-1.5 2xl:px-2 py-1 text-[11px] font-bold inline-flex items-center gap-1 ${
                paused
                  ? 'bg-[#FF2E93] bg-pink-focus text-black'
                  : 'bg-white bg-dark-focus text-black'
              }`}
            >
              {paused ? <Play className="w-3.5 h-3.5" aria-hidden="true" /> : <Pause className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{paused ? 'PLAY' : 'PAUSE'}</span>
            </button>

            <button
              type="button"
              onClick={onStepOnce}
              data-testid="btn-step-once"
              title="Advance 1 tick (.)"
              className="brutal-btn-sm bg-dark-focus bg-white text-black px-1.5 2xl:px-2 py-1 text-[11px] font-bold inline-flex items-center gap-1"
            >
              <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden xl:inline">STEP</span>
            </button>

            <button
              type="button"
              onClick={onReset}
              data-testid="btn-reset"
              aria-pressed={resetArmed}
              title={resetArmed ? 'Click again within 3.5s to confirm world reset' : 'Reset world to current scenario (R, 2-step confirm)'}
              className={`brutal-btn-sm px-1.5 2xl:px-2 py-1 text-[11px] font-bold inline-flex items-center gap-1 ${
                resetArmed
                  ? 'bg-[#FF2E93] bg-pink-focus text-black'
                  : 'bg-dark-focus bg-white text-black'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{resetArmed ? 'CONFIRM' : 'RESET'}</span>
            </button>

            <label className="flex items-center gap-1 bg-white border-2 border-black px-1 py-0.5 text-[11px] font-bold">
              <span className="text-[10px] hidden 2xl:inline">WORLD:</span>
              <select
                value={draftPreset}
                onMouseDown={() => {
                  selectKeyNavRef.current = false;
                }}
                onKeyDown={(e: KeyboardEvent<HTMLSelectElement>) => {
                  if (
                    e.key === 'ArrowUp' ||
                    e.key === 'ArrowDown' ||
                    e.key === 'Home' ||
                    e.key === 'End'
                  ) {
                    selectKeyNavRef.current = true;
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    selectKeyNavRef.current = false;
                    if (draftPreset !== preset) {
                      onPresetChange(draftPreset);
                    }
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    selectKeyNavRef.current = false;
                    setDraftPreset(preset);
                    e.currentTarget.blur();
                  }
                }}
                onChange={(e) => {
                  const next = e.target.value as PresetId;
                  setDraftPreset(next);
                  if (!selectKeyNavRef.current) {
                    onPresetChange(next);
                    e.currentTarget.blur();
                  }
                }}
                onBlur={() => {
                  if (selectKeyNavRef.current) {
                    selectKeyNavRef.current = false;
                    setDraftPreset(preset);
                  }
                }}
                data-testid="select-preset"
                aria-label="World scenario preset"
                className="bg-dark-focus bg-[#FFF6B3] border border-black px-1 py-0.5 text-[11px] font-bold text-black cursor-pointer max-w-[152px] xl:max-w-none"
              >
                {Object.values(WORLD_PRESETS).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center gap-1 bg-white border-2 border-black px-1 py-0.5 text-[11px] font-bold">
              <span className="text-[10px] hidden 2xl:inline">SIZE:</span>
              <select
                value={draftMapScale}
                onMouseDown={() => {
                  sizeKeyNavRef.current = false;
                }}
                onKeyDown={(e: KeyboardEvent<HTMLSelectElement>) => {
                  if (
                    e.key === 'ArrowUp' ||
                    e.key === 'ArrowDown' ||
                    e.key === 'Home' ||
                    e.key === 'End'
                  ) {
                    sizeKeyNavRef.current = true;
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    sizeKeyNavRef.current = false;
                    const v = Number(draftMapScale);
                    if ((v === 1 || v === 2 || v === 3 || v === 4) && v !== mapScaleTier) {
                      onMapSizeChange(v);
                    }
                    e.currentTarget.blur();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    sizeKeyNavRef.current = false;
                    setDraftMapScale(resolvedMapScaleStr);
                    e.currentTarget.blur();
                  }
                }}
                onChange={(e) => {
                  const raw = e.target.value;
                  setDraftMapScale(raw);
                  if (!sizeKeyNavRef.current) {
                    const v = Number(raw);
                    if (v === 1 || v === 2 || v === 3 || v === 4) {
                      onMapSizeChange(v);
                      e.currentTarget.blur();
                    }
                  }
                }}
                onBlur={() => {
                  if (sizeKeyNavRef.current) {
                    sizeKeyNavRef.current = false;
                    setDraftMapScale(resolvedMapScaleStr);
                  }
                }}
                data-testid="select-map-size"
                aria-label="World map scale size (multiples of 640x400)"
                title="World map size multiple of 640x400 (16:10)"
                className="bg-dark-focus bg-[#FFF6B3] border border-black px-1 py-0.5 text-[11px] font-bold text-black cursor-pointer tabular-nums"
              >
                {mapScaleTier === null && (
                  <option value="custom" disabled>
                    {worldDimensionsLabel}
                  </option>
                )}
                {([1, 2, 3, 4] as const).map((tier) => {
                  const mp = MAP_SIZE_PRESETS[tier];
                  return (
                    <option key={tier} value={String(tier)}>
                      {mp.label}
                    </option>
                  );
                })}
              </select>
            </label>
          </div>

          <div className="flex items-center gap-1 2xl:gap-1.5 shrink-0">
            <button
              ref={metaButtonRef}
              type="button"
              onClick={onToggleMeta}
              data-testid="btn-toggle-meta"
              aria-pressed={metaOpen}
              aria-expanded={metaOpen}
              title="Open offline Meta-Evolution Lab (MAP-Elites & Rule Sandbox)"
              className={`brutal-btn-sm px-1.5 2xl:px-2 py-1 text-[11px] font-bold inline-flex items-center gap-1 ${
                metaOpen ? 'es-yellow-on-black bg-black bg-dark-focus text-[#FFE600]' : 'bg-white bg-dark-focus text-black'
              }`}
            >
              <Dna className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden xl:inline">META-EVO</span>
              <span className="xl:hidden">META</span>
            </button>

            <button
              type="button"
              onClick={onInspectElite}
              data-testid="btn-inspect-elite"
              title="Inspect fittest living organism"
              className="brutal-btn-sm bg-dark-focus bg-white text-black px-1.5 2xl:px-2 py-1 text-[11px] font-bold inline-flex items-center gap-1"
            >
              <Target className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden xl:inline">ELITE</span>
            </button>

            <button
              type="button"
              onClick={onSaveJSON}
              data-testid="btn-save-json"
              aria-label="Export JSON world snapshot"
              title="Export full world snapshot (.evoslab.json)"
              className="brutal-btn-sm bg-dark-focus bg-white text-black px-1.5 2xl:px-2 py-1 text-[11px] font-bold inline-flex items-center gap-1"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
              <span>JSON</span>
            </button>

            <button
              type="button"
              onClick={onSaveBinary}
              data-testid="btn-save-bin"
              aria-label="Export binary world snapshot"
              title="Export compact binary snapshot (.evoslab.bin)"
              className="brutal-btn-sm bg-dark-focus bg-white text-black px-1.5 2xl:px-2 py-1 text-[11px] font-bold inline-flex items-center gap-1"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
              <span>BIN</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              data-testid="btn-load-snapshot"
              aria-label="Load world snapshot file"
              title="Load world snapshot (.json or .bin)"
              className="brutal-btn-sm bg-dark-focus bg-white text-black px-1.5 2xl:px-2 py-1 text-[11px] font-bold inline-flex items-center gap-1"
            >
              <Upload className="w-3 h-3" aria-hidden="true" />
              <span>LOAD</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.bin,application/json,application/octet-stream"
              className="hidden"
              onChange={handleFileChange}
              data-testid="input-load-snapshot"
            />

            <button
              type="button"
              onClick={onResetView}
              data-testid="btn-reset-view"
              aria-label="Reset camera zoom and pan to 1:1"
              title="Reset camera zoom and pan (0)"
              className="brutal-btn-sm bg-dark-focus bg-white text-black px-1.5 2xl:px-2 py-1 text-[11px] font-bold inline-flex items-center gap-1"
            >
              <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
              <span>1:1</span>
            </button>
          </div>
        </div>

        {/* Pinned Right Utility Cluster: always reachable at 960x600 */}
        <div className="shrink-0 flex items-center gap-1 border-l-2 border-black pl-1.5">
          <button
            type="button"
            onClick={onToggleSidebar}
            data-testid="btn-toggle-sidebar"
            aria-expanded={sidebarOpen}
            aria-label={sidebarOpen ? 'Hide workbench sidebar' : 'Show workbench sidebar'}
            title="Toggle right workbench sidebar"
            className="brutal-btn-sm min-w-[24px] min-h-[24px] bg-dark-focus bg-white text-black px-1.5 2xl:px-2 py-1 text-[11px] font-bold inline-flex items-center gap-1"
          >
            {sidebarOpen ? (
              <>
                <PanelRightClose className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden xl:inline">HIDE</span>
              </>
            ) : (
              <>
                <PanelRightOpen className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden xl:inline">PANEL</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleLabMode}
            data-testid="btn-lab-mode"
            aria-pressed={true}
            title="Return to clean Watch Mode"
            className="brutal-btn-sm min-h-[24px] es-yellow-on-black bg-black bg-dark-focus text-[#FFE600] px-1.5 2xl:px-2 py-1 text-[11px] font-bold inline-flex items-center gap-1"
          >
            <Microscope className="w-3.5 h-3.5" strokeWidth={2.4} aria-hidden="true" />
            <span>WATCH</span>
          </button>

          <button
            ref={aboutButtonRef}
            type="button"
            onClick={onToggleAbout}
            data-testid="btn-open-about"
            aria-expanded={aboutOpen}
            aria-haspopup="dialog"
            aria-label="About and keyboard shortcuts"
            title="About EvoSlab & keyboard shortcuts (?)"
            className={`brutal-btn-sm min-w-[24px] min-h-[24px] px-1.5 py-1 text-[11px] font-bold inline-flex items-center justify-center ${
              aboutOpen ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white bg-dark-focus text-black'
            }`}
          >
            <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            data-testid="btn-fullscreen"
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen mode (F11 / F / Esc)' : 'Enter fullscreen mode (F11 / F)'}
            title={isFullscreen ? 'Exit fullscreen (F11 / F / Esc)' : 'Enter fullscreen (F11 / F)'}
            className={`brutal-btn-sm min-w-[24px] min-h-[24px] px-1.5 py-1 text-[11px] font-bold inline-flex items-center justify-center ${
              isFullscreen ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white bg-dark-focus text-black'
            }`}
          >
            {isFullscreen ? (
              <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Row 2: Live Telemetry Badges, Visual Presets & Speed Controls */}
      <div className="bg-white px-2 py-1 flex flex-wrap 2xl:flex-nowrap items-center justify-between gap-x-2 gap-y-1">
        <div className="flex flex-wrap items-center gap-1 shrink-0">
          <div
            className="border-2 border-black bg-[#FFF6B3] px-2 py-0.5 text-[11px] font-bold inline-flex items-center gap-1 tabular-nums"
            data-testid="metric-pop"
          >
            <span className="text-[10px]">POP</span>
            <span className={population > 0 ? 'bg-[#FFE600] px-1 border border-black' : 'bg-[#FF2E93] px-1 border border-black'}>
              {population}
            </span>
          </div>

          <div
            className="border-2 border-black bg-[#FFF6B3] px-2 py-0.5 text-[11px] font-bold inline-flex items-center gap-1 tabular-nums"
            data-testid="metric-gen"
          >
            <span className="text-[10px]">GEN</span>
            <span>{maxGeneration}</span>
          </div>

          <div
            className="border-2 border-black bg-[#FFF6B3] px-2 py-0.5 text-[11px] font-bold inline-flex items-center gap-1 tabular-nums"
            data-testid="metric-fps"
          >
            <span className="text-[10px]">FPS</span>
            <span className={`${fpsTone} px-1 border border-black`}>{fps}</span>
          </div>

          <div
            className="border-2 border-black bg-[#FFF6B3] px-2 py-0.5 text-[11px] font-bold inline-flex items-center gap-1 tabular-nums"
            data-testid="metric-tps"
          >
            <span className="text-[10px]">TPS</span>
            <span>{tps}</span>
          </div>

          <div
            className="border-2 border-black bg-[#FFF6B3] px-2 py-0.5 text-[11px] font-bold inline-flex items-center gap-1 tabular-nums"
            data-testid="metric-tick"
          >
            <span className="text-[10px]">TICK</span>
            <span>{tick.toLocaleString('en-US')}</span>
          </div>

          <div
            className="border-2 border-black bg-[#FFF6B3] px-2 py-0.5 text-[11px] font-bold inline-flex items-center gap-1"
            data-testid="metric-renderer"
          >
            <span className="text-[10px]">GPU</span>
            <span className="bg-[#FFE600] px-1 border border-black">
              {rendererMode === 'webgl2' ? 'WEBGL2' : 'CANVAS2D'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          <div
            role="group"
            aria-label="Visual display presets"
            className="flex items-center gap-1"
            data-testid="visual-preset-group"
            title="Switch visual display preset (V)"
          >
            {VISUAL_PRESETS.map((vp) => {
              const active = visualPreset === vp.id;
              return (
                <button
                  key={vp.id}
                  type="button"
                  onClick={() => onVisualPresetChange(vp.id)}
                  title={vp.title}
                  data-testid={`visual-preset-${vp.id}`}
                  aria-pressed={active}
                  className={`brutal-btn-sm min-h-[24px] px-2 py-0.5 text-[10px] font-bold ${
                    active ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white text-black'
                  }`}
                >
                  {vp.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1" role="group" aria-label="Passive observation modes">
            <button
              type="button"
              onClick={onToggleTour}
              data-testid="btn-toggle-tour"
              aria-pressed={tourActive}
              title="Auto-Tour nature camera (A)"
              className={`brutal-btn-sm min-h-[24px] px-1.5 py-0.5 text-[10px] font-bold ${
                tourActive ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white bg-dark-focus text-black'
              }`}
            >
              TOUR
            </button>
            <button
              type="button"
              onClick={onToggleGlass}
              data-testid="btn-glass-mode"
              aria-pressed={glassMode}
              title="Terrarium Glass minimal-chrome mode (Z)"
              className={`brutal-btn-sm min-h-[24px] px-1.5 py-0.5 text-[10px] font-bold ${
                glassMode ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white bg-dark-focus text-black'
              }`}
            >
              GLASS
            </button>
            <button
              type="button"
              onClick={onToggleAudioMute}
              data-testid="btn-audio-toggle"
              data-audio-mute-toggle="true"
              aria-pressed={!audioMuted}
              aria-label={audioMuted ? 'MUTE - Unmute terrarium soundscape (U)' : 'SND - Mute terrarium soundscape (U)'}
              title={
                audioMuted
                  ? 'Unmute soundscape (U)'
                  : audioUnlockState === 'locked'
                    ? 'Sound armed: click anywhere to fade in or click to mute (U)'
                    : 'Mute soundscape (U)'
              }
              className={`brutal-btn-sm min-h-[24px] px-1.5 py-0.5 text-[10px] font-bold inline-flex items-center gap-1 ${
                audioMuted
                  ? 'bg-white border-dashed bg-dark-focus text-black'
                  : 'bg-[#FFE600] bg-dark-focus text-black'
              }`}
            >
              {audioMuted ? (
                <>
                  <VolumeX className="w-3 h-3" aria-hidden="true" />
                  <span>MUTE</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-3 h-3" aria-hidden="true" />
                  <span>SND</span>
                </>
              )}
            </button>
          </div>

          <div
            role="group"
            aria-label="Simulation speed controls"
            className="flex flex-wrap items-center gap-1"
            title="Simulation speed multiplier (0.5x - 20x)"
          >
            {SPEED_OPTIONS.map((opt) => {
              const active = effectiveSpeed === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => onSpeedChange(opt)}
                  data-testid={`speed-btn-${opt}`}
                  aria-pressed={active}
                  className={`brutal-btn-sm min-h-[24px] px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                    active ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white text-black'
                  }`}
                >
                  {opt}x
                </button>
              );
            })}
            <input
              type="range"
              min={1}
              max={20}
              step={1}
              value={speed}
              disabled={effectiveSpeed < 1}
              onChange={(e) => onSpeedChange(Number(e.target.value))}
              className="brutal-range w-16 ml-1"
              aria-label="Simulation speed slider"
              aria-valuetext={`${effectiveSpeed}x speed`}
              title={effectiveSpeed < 1 ? 'Slider active from 1x to 20x (click 1x+ to leave 0.5x slow motion)' : 'Adjust speed (1x-20x)'}
              data-testid="speed-slider"
            />
            <span
              className="border-2 border-black bg-[#FFE600] px-1.5 py-0.5 text-[10px] font-bold tabular-nums min-w-[36px] text-center"
              data-testid="speed-value"
            >
              {effectiveSpeed}x
            </span>
          </div>
        </div>
      </div>
    </header>
  );
});
