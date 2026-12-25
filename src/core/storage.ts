import { sanitizeAudioSettings, type AudioSettings } from '../audio/types.ts';
import { MetaArchiveStore } from '../engine/MetaArchive.ts';
import type { MapScaleTier } from '../engine/presets.ts';
import type { MetaArchive } from '../engine/types.ts';
import type { BrushState, LayerVisibility, VisualPreset } from '../renderer/types.ts';
import { META_ARCHIVE_STORAGE_KEY, WORKSPACE_PREFS_STORAGE_KEY } from './appMeta.ts';

export interface WorkspacePrefs {
  visualPreset?: VisualPreset;
  mapScaleTier?: MapScaleTier;
  labMode?: boolean;
  onboardingDismissed?: boolean;
  sidebarOpen?: boolean;
  minimapOpen?: boolean;
  followHeir?: boolean;
  dispatchEnabled?: boolean;
  playbackSlowMo?: boolean;
  audio?: Partial<AudioSettings>;
  layers?: Partial<LayerVisibility>;
  brush?: Partial<BrushState>;
}

const VALID_VISUAL_PRESETS: ReadonlySet<string> = new Set(['cinematic', 'scientific', 'turbo']);
const VALID_BRUSH_TOOLS: ReadonlySet<string> = new Set([
  'probe',
  'nutrients',
  'pheromones',
  'hazard',
  'spawn_creature',
  'spawn_object',
  'clear',
]);

export function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function loadWorkspacePrefs(): WorkspacePrefs | null {
  const ls = getSafeLocalStorage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(WORKSPACE_PREFS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;

    const prefs: WorkspacePrefs = {};
    if (typeof obj.visualPreset === 'string' && VALID_VISUAL_PRESETS.has(obj.visualPreset)) {
      prefs.visualPreset = obj.visualPreset as VisualPreset;
    }
    if (
      typeof obj.mapScaleTier === 'number' &&
      (obj.mapScaleTier === 1 || obj.mapScaleTier === 2 || obj.mapScaleTier === 3 || obj.mapScaleTier === 4)
    ) {
      prefs.mapScaleTier = obj.mapScaleTier;
    }
    if (typeof obj.labMode === 'boolean') {
      prefs.labMode = obj.labMode;
    }
    if (typeof obj.onboardingDismissed === 'boolean') {
      prefs.onboardingDismissed = obj.onboardingDismissed;
    }
    if (typeof obj.sidebarOpen === 'boolean') {
      prefs.sidebarOpen = obj.sidebarOpen;
    }
    if (typeof obj.minimapOpen === 'boolean') {
      prefs.minimapOpen = obj.minimapOpen;
    }
    if (typeof obj.followHeir === 'boolean') {
      prefs.followHeir = obj.followHeir;
    }
    if (typeof obj.dispatchEnabled === 'boolean') {
      prefs.dispatchEnabled = obj.dispatchEnabled;
    }
    if (typeof obj.playbackSlowMo === 'boolean') {
      prefs.playbackSlowMo = obj.playbackSlowMo;
    }
    if (obj.audio && typeof obj.audio === 'object') {
      const cleanAudio = sanitizeAudioSettings(obj.audio);
      if (Object.keys(cleanAudio).length > 0) {
        prefs.audio = cleanAudio;
      }
    }
    if (obj.layers && typeof obj.layers === 'object') {
      const rawLayers = obj.layers as Record<string, unknown>;
      const cleanLayers: Partial<LayerVisibility> = {};
      const layerKeys: Array<keyof LayerVisibility> = [
        'terrain',
        'nutrients',
        'pheromones',
        'hazard',
        'temperature',
        'contours',
        'grid',
        'creatures',
        'sensorRays',
        'objects',
        'signals',
        'particles',
      ];
      for (const k of layerKeys) {
        if (typeof rawLayers[k] === 'boolean') {
          cleanLayers[k] = rawLayers[k] as boolean;
        }
      }
      prefs.layers = cleanLayers;
    }
    if (obj.brush && typeof obj.brush === 'object') {
      const rawBrush = obj.brush as Record<string, unknown>;
      const cleanBrush: Partial<BrushState> = {};
      if (typeof rawBrush.tool === 'string' && VALID_BRUSH_TOOLS.has(rawBrush.tool)) {
        cleanBrush.tool = rawBrush.tool as BrushState['tool'];
      }
      if (typeof rawBrush.radius === 'number' && Number.isFinite(rawBrush.radius)) {
        cleanBrush.radius = Math.min(28, Math.max(2, rawBrush.radius));
      }
      if (typeof rawBrush.strength === 'number' && Number.isFinite(rawBrush.strength)) {
        cleanBrush.strength = Math.min(1.0, Math.max(0.1, rawBrush.strength));
      }
      prefs.brush = cleanBrush;
    }
    return prefs;
  } catch {
    return null;
  }
}

export function saveWorkspacePrefs(prefs: WorkspacePrefs): boolean {
  const ls = getSafeLocalStorage();
  if (!ls) return false;
  try {
    ls.setItem(WORKSPACE_PREFS_STORAGE_KEY, JSON.stringify(prefs));
    return true;
  } catch {
    return false;
  }
}

export function loadStoredMetaArchive(): MetaArchive | null {
  const ls = getSafeLocalStorage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(META_ARCHIVE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    const store = MetaArchiveStore.fromJSON(parsed);
    return store ? store.toJSON() : null;
  } catch {
    return null;
  }
}

export function saveStoredMetaArchive(archive: MetaArchive): boolean {
  const ls = getSafeLocalStorage();
  if (!ls) return false;
  try {
    ls.setItem(META_ARCHIVE_STORAGE_KEY, JSON.stringify(archive));
    return true;
  } catch {
    return false;
  }
}

export function clearStoredMetaArchive(): void {
  const ls = getSafeLocalStorage();
  if (!ls) return;
  try {
    ls.removeItem(META_ARCHIVE_STORAGE_KEY);
  } catch {
    // Ignore storage removal errors
  }
}
