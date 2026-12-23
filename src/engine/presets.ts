import type { BoundaryMode, FieldParams, PresetId } from './types.ts';

export const REFERENCE_WORLD_WIDTH = 320;
export const REFERENCE_WORLD_HEIGHT = 200;
export const REFERENCE_AREA_CELLS = REFERENCE_WORLD_WIDTH * REFERENCE_WORLD_HEIGHT;
export const BASE_MAP_WIDTH = 640;
export const BASE_MAP_HEIGHT = 400;
export type MapScaleTier = 1 | 2 | 3 | 4;

export interface MapSizePreset {
  tier: MapScaleTier;
  label: string;
  shortLabel: string;
  width: number;
  height: number;
  cellScale: number;
}

export const DEFAULT_MAP_SCALE_TIER: MapScaleTier = 3;

export const MAP_SIZE_PRESETS: Record<MapScaleTier, MapSizePreset> = {
  1: { tier: 1, label: '1× (640×400)', shortLabel: '1×', width: 640, height: 400, cellScale: 1 },
  2: { tier: 2, label: '2× (1280×800)', shortLabel: '2×', width: 1280, height: 800, cellScale: 2 },
  3: { tier: 3, label: '3× (1920×1200)', shortLabel: '3×', width: 1920, height: 1200, cellScale: 4 },
  4: { tier: 4, label: '4× (2560×1600)', shortLabel: '4×', width: 2560, height: 1600, cellScale: 4 },
};

export const DEFAULT_WORLD_WIDTH = MAP_SIZE_PRESETS[DEFAULT_MAP_SCALE_TIER].width;
export const DEFAULT_WORLD_HEIGHT = MAP_SIZE_PRESETS[DEFAULT_MAP_SCALE_TIER].height;
export const DEFAULT_CELL_SCALE = MAP_SIZE_PRESETS[DEFAULT_MAP_SCALE_TIER].cellScale;
export const MAX_WORLD_DIM = 2560;
export const MAX_CELL_SCALE = 8;
export const MAX_SNAPSHOT_CELLS = 1024 * 1024;
export const MAX_SNAPSHOT_CREATURES = 3200;
export const MAX_SNAPSHOT_OBJECTS = 256;
export const MAX_SNAPSHOT_VENTS = 192;
export const MAX_SNAPSHOT_PATCHES = 192;
export const MAX_SNAPSHOT_ELITES = 64;
export const MAX_SNAPSHOT_FOUNDERS = 768;
export const MAX_SNAPSHOT_HISTORY = 512;
export const BASE_SIM_TPS = 9;

export function getMapSizePreset(tier: MapScaleTier): MapSizePreset {
  return MAP_SIZE_PRESETS[tier] ?? MAP_SIZE_PRESETS[DEFAULT_MAP_SCALE_TIER];
}

export function detectMapScaleTier(width: number, height: number): MapScaleTier | null {
  for (const tier of [1, 2, 3, 4] as const) {
    const preset = MAP_SIZE_PRESETS[tier];
    if (preset.width === width && preset.height === height) {
      return tier;
    }
  }
  return null;
}

/**
 * Resolves the integer world-to-grid cell scale across 1×–4× worlds so field density
 * remains sharp while keeping snapshot grid buffers within 144k–256k cells.
 */
export function resolveDefaultCellScale(width: number, height: number): number {
  const w = Math.max(1, Math.floor(Number.isFinite(width) ? width : 1));
  const h = Math.max(1, Math.floor(Number.isFinite(height) ? height : 1));
  if (w <= 960 && h <= 960 && w * h <= MAX_SNAPSHOT_CELLS) {
    return 1;
  }
  if (w <= 1440 && h <= 960 && w % 2 === 0 && h % 2 === 0 && (w / 2) * (h / 2) <= MAX_SNAPSHOT_CELLS) {
    return 2;
  }
  if (
    w % DEFAULT_CELL_SCALE === 0 &&
    h % DEFAULT_CELL_SCALE === 0 &&
    (w / DEFAULT_CELL_SCALE) * (h / DEFAULT_CELL_SCALE) <= MAX_SNAPSHOT_CELLS
  ) {
    return DEFAULT_CELL_SCALE;
  }
  for (let s = 2; s <= MAX_CELL_SCALE; s++) {
    if (w % s === 0 && h % s === 0 && (w / s) * (h / s) <= MAX_SNAPSHOT_CELLS) {
      return s;
    }
  }
  return Math.max(1, Math.min(MAX_CELL_SCALE, Math.ceil(Math.sqrt((w * h) / MAX_SNAPSHOT_CELLS))));
}

/**
 * Computes preset-specific global carrying capacity density across 1×–4× arenas,
 * gently moderating continental biomass while maintaining rich ~30%–55% flora cover.
 */
export function computeCarryingCapacity(preset: PresetId, worldArea: number): number {
  const baseK = preset === 'lenia_blooms' ? 0.195 : preset === 'thermal_vents' ? 0.160 : 0.165;
  const safeArea = Math.max(1, Number.isFinite(worldArea) ? worldArea : REFERENCE_AREA_CELLS);
  const refAreaScale = Math.max(0.25, safeArea / REFERENCE_AREA_CELLS);
  if (refAreaScale <= 4.0 + 1e-9) {
    return baseK;
  }
  // Gentle sublinear moderation across 2x–4x arenas so continental worlds preserve 30%–55% flora cover
  return Math.max(baseK * 0.84, baseK * Math.pow(4.0 / refAreaScale, 0.06));
}

export interface PresetDefinition {
  id: PresetId;
  label: string;
  description: string;
  boundary: BoundaryMode;
  fieldParams: FieldParams;
}

export const WORLD_PRESETS: Record<PresetId, PresetDefinition> = {
  balanced_oasis: {
    id: 'balanced_oasis',
    label: 'Balanced Oasis',
    description: 'Cyclical localized nutrient patches across borderless toroidal biomes with competitive survival and a balanced food web.',
    boundary: 'toroidal',
    fieldParams: {
      nutrientDiffusion: 0.16,
      nutrientGrowthRate: 0.059,
      leniaMu: 0.26,
      leniaSigma: 0.092,
      nutrientDecay: 0.020,
      hazardPenalty: 0.26,
      pheromoneDiffusion: 0.42,
      pheromoneDecay: 0.018,
      hazardDiffusion: 0.26,
      hazardDecay: 0.032,
      ventIntensity: 0.058,
    },
  },
  lenia_blooms: {
    id: 'lenia_blooms',
    label: 'Lenia Blooms',
    description: 'Seasonal self-dividing Lenia nutrient clusters across fertile basins with toroidal wrap.',
    boundary: 'toroidal',
    fieldParams: {
      nutrientDiffusion: 0.15,
      nutrientGrowthRate: 0.065,
      leniaMu: 0.25,
      leniaSigma: 0.09,
      nutrientDecay: 0.018,
      hazardPenalty: 0.19,
      pheromoneDiffusion: 0.48,
      pheromoneDecay: 0.014,
      hazardDiffusion: 0.20,
      hazardDecay: 0.042,
      ventIntensity: 0.028,
    },
  },
  thermal_vents: {
    id: 'thermal_vents',
    label: 'Thermal Vents',
    description: 'Harsh borderless toroidal abyss with scarce nutrients and strong pulsing thermal/toxin vents.',
    boundary: 'toroidal',
    fieldParams: {
      nutrientDiffusion: 0.16,
      nutrientGrowthRate: 0.057,
      leniaMu: 0.27,
      leniaSigma: 0.098,
      nutrientDecay: 0.021,
      hazardPenalty: 0.30,
      pheromoneDiffusion: 0.38,
      pheromoneDecay: 0.024,
      hazardDiffusion: 0.34,
      hazardDecay: 0.028,
      ventIntensity: 0.082,
    },
  },
};

export const FIELD_PARAM_KEYS: readonly (keyof FieldParams)[] = [
  'nutrientDiffusion',
  'nutrientGrowthRate',
  'leniaMu',
  'leniaSigma',
  'nutrientDecay',
  'hazardPenalty',
  'pheromoneDiffusion',
  'pheromoneDecay',
  'hazardDiffusion',
  'hazardDecay',
  'ventIntensity',
] as const;

export const VALID_FIELD_PARAM_KEYS: ReadonlySet<string> = new Set<string>(FIELD_PARAM_KEYS);
export const VALID_PRESET_IDS: ReadonlySet<string> = new Set<string>([
  'balanced_oasis',
  'lenia_blooms',
  'thermal_vents',
]);
export const VALID_BOUNDARY_MODES: ReadonlySet<string> = new Set<string>(['toroidal']);

export function cloneFieldParams(params: FieldParams): FieldParams {
  return {
    nutrientDiffusion: params.nutrientDiffusion,
    nutrientGrowthRate: params.nutrientGrowthRate,
    leniaMu: params.leniaMu,
    leniaSigma: params.leniaSigma,
    nutrientDecay: params.nutrientDecay,
    hazardPenalty: params.hazardPenalty,
    pheromoneDiffusion: params.pheromoneDiffusion,
    pheromoneDecay: params.pheromoneDecay,
    hazardDiffusion: params.hazardDiffusion,
    hazardDecay: params.hazardDecay,
    ventIntensity: params.ventIntensity,
  };
}

export function pickFiniteFieldParams(raw: unknown): Partial<FieldParams> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const out: Partial<FieldParams> = {};
  for (let i = 0; i < FIELD_PARAM_KEYS.length; i++) {
    const key = FIELD_PARAM_KEYS[i];
    if (!Object.prototype.hasOwnProperty.call(obj, key)) continue;
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      out[key] = val;
    }
  }
  return out;
}

export function hasAllFiniteFieldParams(raw: unknown): raw is FieldParams {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  for (let i = 0; i < FIELD_PARAM_KEYS.length; i++) {
    const key = FIELD_PARAM_KEYS[i];
    if (!Object.prototype.hasOwnProperty.call(obj, key)) return false;
    const val = obj[key];
    if (typeof val !== 'number' || !Number.isFinite(val)) return false;
  }
  return true;
}

const DIFFUSION_FIELD_PARAM_KEYS: ReadonlySet<keyof FieldParams> = new Set([
  'nutrientDiffusion',
  'pheromoneDiffusion',
  'hazardDiffusion',
]);

/**
 * Checks whether a single `FieldParams` entry falls within stable physical bounds
 * (non-negative, diffusion <= 0.95, Lenia mu <= 1.0, sigma in [0.02, 1.0], rates <= 2.0).
 */
export function isFieldParamInPhysicalRange(key: keyof FieldParams, value: number): boolean {
  if (!Number.isFinite(value) || value < 0) return false;
  if (DIFFUSION_FIELD_PARAM_KEYS.has(key)) return value <= 0.95;
  if (key === 'leniaMu') return value <= 1.0;
  if (key === 'leniaSigma') return value >= 0.02 && value <= 1.0;
  return value <= 2.0;
}

export function hasAllPhysicallyValidFieldParams(raw: unknown): raw is FieldParams {
  if (!hasAllFiniteFieldParams(raw)) return false;
  for (let i = 0; i < FIELD_PARAM_KEYS.length; i++) {
    const key = FIELD_PARAM_KEYS[i];
    if (!isFieldParamInPhysicalRange(key, raw[key])) return false;
  }
  return true;
}

export function pickPhysicallyValidFieldParams(raw: unknown): Partial<FieldParams> {
  const finite = pickFiniteFieldParams(raw);
  const out: Partial<FieldParams> = {};
  for (let i = 0; i < FIELD_PARAM_KEYS.length; i++) {
    const key = FIELD_PARAM_KEYS[i];
    const val = finite[key];
    if (val !== undefined && isFieldParamInPhysicalRange(key, val)) {
      out[key] = val;
    }
  }
  return out;
}
