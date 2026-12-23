import type { BodyPlan } from '../engine/types.ts';
import type { BrushState } from './types.ts';

export interface CachedPalette {
  lod0Fill: string;
  lod0Sci: string;
  cyto: string;
  cytoSci: string;
  rim: string;
  armorPlate: string;
  fin: string;
  cilia: string;
  nucOuter: string;
  nucCore: string;
  kinLine: string;
}

export const HUE_BUCKETS = 36;
export const ENERGY_BUCKETS = 8;

export const DASH_EMPTY: number[] = [];
export const DASH_3_3: number[] = [3, 3];
export const DASH_4_3: number[] = [4, 3];
export const DASH_6_4: number[] = [6, 4];
export const DASH_8_5: number[] = [8, 5];
export const DASH_2_4: number[] = [2, 4];

export const BODY_PLAN_TAGS: Record<BodyPlan, string> = {
  serpent: 'SERP',
  arthropod: 'ARTH',
  medusa: 'MEDU',
  manta: 'MANT',
  echinoderm: 'ECHI',
  amoeboid: 'AMOE',
  cephalopod: 'CEPH',
  crustacean: 'CRUS',
  ciliate: 'CILI',
  siphonophore: 'SIPH',
  trilobite: 'TRIL',
  nautilus: 'NAUT',
  radiolarian: 'RADI',
  leviathan: 'LEVI',
  rotifer: 'ROTI',
  salp: 'SALP',
  annelid: 'ANNE',
  crinoid: 'CRIN',
  eurypterid: 'EURY',
  comb_jelly: 'COMB',
};

export const BRUSH_COLORS: Record<BrushState['tool'], string> = {
  probe: '#38bdf8',
  nutrients: '#2ee6a6',
  pheromones: '#a78bfa',
  hazard: '#fb923c',
  spawn_creature: '#22d3ee',
  spawn_object: '#fbbf24',
  clear: '#94a3b8',
};

export function clampIntFinite(value: number, fallback: number, min: number, max: number): number {
  const safe = Number.isFinite(value) ? value : fallback;
  return Math.round(Math.min(max, Math.max(min, safe)));
}

export function safeBodyAspect(value: number): number {
  return Number.isFinite(value) && value > 0.05 ? value : 1.0;
}

export function createPaletteCache(): Array<CachedPalette | null> {
  return new Array(HUE_BUCKETS * ENERGY_BUCKETS).fill(null);
}

export function getCachedPalette(
  cache: Array<CachedPalette | null>,
  hue: number,
  eFrac: number,
): CachedPalette {
  const safeHue = Number.isFinite(hue) ? hue : 0;
  const safeE = Number.isFinite(eFrac) ? eFrac : 0;
  const normHue = ((safeHue % 360) + 360) % 360;
  const hBucket = Math.round((normHue / 360) * HUE_BUCKETS) % HUE_BUCKETS;
  const eBucket = Math.min(ENERGY_BUCKETS - 1, Math.max(0, Math.floor(safeE * ENERGY_BUCKETS)));
  const idx = hBucket * ENERGY_BUCKETS + eBucket;

  let entry = cache[idx];
  if (entry) return entry;

  const h = Math.round((hBucket * 360) / HUE_BUCKETS);
  const eMid = (eBucket + 0.5) / ENERGY_BUCKETS;
  const sat = Math.round(52 + eMid * 46);
  const light = Math.round(35 + eMid * 31);
  const rimLight = Math.min(90, light + 24);
  const finLight = Math.min(86, light + 18);
  const nucLight = Math.round(62 + eMid * 26);
  const nucAlpha = (0.48 + eMid * 0.44).toFixed(2);

  entry = {
    lod0Fill: `hsl(${h}, ${sat}%, ${light}%)`,
    lod0Sci: `hsl(${h}, ${sat}%, ${Math.min(74, light + 8)}%)`,
    cyto: `hsla(${h}, ${sat}%, ${light}%, 0.74)`,
    cytoSci: `hsla(${h}, ${sat}%, ${light}%, 0.84)`,
    rim: `hsla(${h}, ${Math.min(100, sat + 10)}%, ${rimLight}%, 0.88)`,
    armorPlate: `hsla(${(h + 16) % 360}, ${sat}%, ${Math.min(92, light + 26)}%, 0.72)`,
    fin: `hsla(${h}, ${sat}%, ${finLight}%, 0.50)`,
    cilia: `hsla(${(h + 14) % 360}, ${sat}%, ${Math.min(90, light + 26)}%, 0.76)`,
    nucOuter: `hsla(${h}, 96%, ${nucLight}%, ${nucAlpha})`,
    nucCore: `hsla(${(h + 24) % 360}, 100%, 90%, 0.86)`,
    kinLine: `hsla(${h}, 82%, 68%, 0.24)`,
  };
  cache[idx] = entry;
  return entry;
}
