import type { DisturbanceKind, SeasonKind, TerrainKind } from '../engine/types.ts';
import type { LodLevel, VisualPreset } from '../renderer/types.ts';

export interface AudioSettings {
  muted: boolean;
  masterVolume: number;
  ambientVolume: number;
  bioVolume: number;
  uiVolume: number;
}

export const DEFAULT_AUDIO_SETTINGS: Readonly<AudioSettings> = {
  muted: false,
  masterVolume: 0.35,
  ambientVolume: 0.35,
  bioVolume: 0.75,
  uiVolume: 0.55,
};

export type AudioUnlockState = 'locked' | 'running' | 'suspended' | 'unavailable';

export type BioAudioEventKind =
  | 'birth'
  | 'predation'
  | 'kill'
  | 'signal'
  | 'symbiosis'
  | 'object_push'
  | 'disease_death';

export interface BioAudioEvent {
  kind: BioAudioEventKind;
  worldX: number;
  worldY: number;
  hue: number;
  intensity: number;
  creatureId: number;
}

export type UiAudioCueKind =
  | 'click'
  | 'toggle_on'
  | 'toggle_off'
  | 'select'
  | 'deselect'
  | 'brush'
  | 'spawn'
  | 'save'
  | 'load'
  | 'meta_pass'
  | 'meta_fail'
  | 'dispatch'
  | 'tour_cut'
  | 'glass_in'
  | 'glass_out';

export interface AmbientFrameState {
  terrain: TerrainKind;
  waterProximity: number;
  flowSpeed: number;
  fireIntensity: number;
  temperature: number;
  daylight: number;
  season: SeasonKind;
  disturbanceKind: DisturbanceKind;
  disturbanceIntensity: number;
  zoom: number;
  lod: LodLevel;
  population: number;
  paused: boolean;
  effectiveSpeed: number;
  visualPreset: VisualPreset;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function sanitizeAudioSettings(raw: unknown): Partial<AudioSettings> {
  if (!raw || typeof raw !== 'object') return {};
  const obj = raw as Record<string, unknown>;
  const clean: Partial<AudioSettings> = {};
  if (typeof obj.muted === 'boolean') {
    clean.muted = obj.muted;
  }
  const volumeKeys: ReadonlyArray<Exclude<keyof AudioSettings, 'muted'>> = [
    'masterVolume',
    'ambientVolume',
    'bioVolume',
    'uiVolume',
  ];
  for (const key of volumeKeys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      clean[key] = clampUnit(val);
    }
  }
  return clean;
}

export function mergeAudioSettings(partial?: Partial<AudioSettings> | null): AudioSettings {
  const clean = sanitizeAudioSettings(partial);
  return {
    muted: clean.muted ?? DEFAULT_AUDIO_SETTINGS.muted,
    masterVolume: clean.masterVolume ?? DEFAULT_AUDIO_SETTINGS.masterVolume,
    ambientVolume: clean.ambientVolume ?? DEFAULT_AUDIO_SETTINGS.ambientVolume,
    bioVolume: clean.bioVolume ?? DEFAULT_AUDIO_SETTINGS.bioVolume,
    uiVolume: clean.uiVolume ?? DEFAULT_AUDIO_SETTINGS.uiVolume,
  };
}
