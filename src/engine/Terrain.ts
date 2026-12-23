import { clamp01 } from './mathUtils.ts';
import { REFERENCE_AREA_CELLS } from './presets.ts';
import { deriveSubSeed } from './prng.ts';
import type {
  BoundaryMode,
  CircadianPhase,
  PresetId,
  SeasonKind,
  TerrainCode,
  TerrainKind,
} from './types.ts';

export const TERRAIN_WATER: TerrainCode = 0;
export const TERRAIN_ROCK: TerrainCode = 1;
export const TERRAIN_FERTILE: TerrainCode = 2;
export const TERRAIN_BARREN: TerrainCode = 3;
export const TERRAIN_REFUGE: TerrainCode = 4;

export const TERRAIN_NAMES: Record<TerrainCode, TerrainKind> = {
  0: 'water',
  1: 'rock',
  2: 'fertile',
  3: 'barren',
  4: 'refuge',
};

export const TERRAIN_LABELS: Record<TerrainKind, string> = {
  water: 'Water',
  rock: 'Rock',
  fertile: 'Fertile',
  barren: 'Barren',
  refuge: 'Refuge',
};

export const SEASON_PERIOD_TICKS = 1600;
export const DAY_PERIOD_TICKS = 200;
export const MAX_OASIS_DISTANCE = 14;

export interface SeasonState {
  phase: number;
  wave: number;
  season: SeasonKind;
  growthMult: number;
  waterRadiusMult: number;
}

export interface CircadianState {
  phase: number;
  daylight: number;
  label: CircadianPhase;
}

export interface GeneratedTerrain {
  terrain: Uint8Array;
  waterProximity: Float32Array;
  baseFertility: Float32Array;
  elevation: Float32Array;
  moisture: Float32Array;
  floraVariety: Float32Array;
  baseTemp: Float32Array;
}

/**
 * Computes deterministic, C^infinity toroidal baseline temperature in [0.05, 0.95]
 * from periodic latitude, elevation lapse, and terrain biome properties.
 */
function computeBaseTempWithLat(
  terrainCode: number,
  elevationVal: number,
  latCos: number,
): number {
  let offset = 0;
  if (terrainCode === TERRAIN_BARREN) {
    offset = 0.14;
  } else if (terrainCode === TERRAIN_WATER) {
    offset = -0.06;
  } else if (terrainCode === TERRAIN_REFUGE) {
    offset = -0.05; // canopy shade
  } else if (terrainCode === TERRAIN_ROCK) {
    offset = -0.04;
  }
  const raw = 0.50 + 0.13 * latCos - 0.22 * (elevationVal - 0.30) + offset;
  return raw < 0.05 ? 0.05 : raw > 0.95 ? 0.95 : raw;
}

export function computeCellBaseTemp(
  terrainCode: number,
  elevationVal: number,
  y: number,
  rows: number,
): number {
  const safeRows = Math.max(1, rows);
  const ny = (y + 0.5) / safeRows;
  const latCos = Math.cos((ny - 0.5) * Math.PI * 2);
  return computeBaseTempWithLat(terrainCode, elevationVal, latCos);
}

export function computeBaseTempMap(
  terrain: Uint8Array,
  elevation: Float32Array,
  cols: number,
  rows: number,
): Float32Array {
  const cellCount = cols * rows;
  const baseTemp = new Float32Array(cellCount);
  const safeRows = Math.max(1, rows);
  for (let y = 0; y < rows; y++) {
    const ny = (y + 0.5) / safeRows;
    const latCos = Math.cos((ny - 0.5) * Math.PI * 2);
    const rowOff = y * cols;
    for (let x = 0; x < cols; x++) {
      const i = rowOff + x;
      baseTemp[i] = computeBaseTempWithLat(terrain[i] ?? 0, elevation[i] ?? 0.3, latCos);
    }
  }
  return baseTemp;
}

export function computeSeasonState(internalTime: number, out?: SeasonState): SeasonState {
  const safeT = Number.isFinite(internalTime) ? internalTime : 0;
  const phase = (((safeT / SEASON_PERIOD_TICKS) % 1) + 1) % 1;
  const wave = Math.sin(phase * Math.PI * 2);
  let season: SeasonKind = 'spring';
  if (phase >= 0.75) season = 'winter';
  else if (phase >= 0.5) season = 'autumn';
  else if (phase >= 0.25) season = 'summer';

  const growthMult = 1.0 + 0.22 * wave;
  const waterRadiusMult = 1.0 + 0.28 * wave;
  if (out) {
    out.phase = phase;
    out.wave = wave;
    out.season = season;
    out.growthMult = growthMult;
    out.waterRadiusMult = waterRadiusMult;
    return out;
  }

  return {
    phase,
    wave,
    season,
    growthMult,
    waterRadiusMult,
  };
}

/**
 * Computes smooth circadian light cycle over `DAY_PERIOD_TICKS` starting at morning brightness.
 */
export function computeCircadianState(internalTime: number, out?: CircadianState): CircadianState {
  const safeT = Number.isFinite(internalTime) ? internalTime : 0;
  const phase = (((safeT / DAY_PERIOD_TICKS) % 1) + 1) % 1;
  const angle = phase * Math.PI * 2 + Math.PI * 0.25;
  const daylight = clamp01(0.5 + 0.5 * Math.sin(angle));
  const label: CircadianPhase =
    daylight >= 0.68
      ? 'day'
      : daylight <= 0.32
        ? 'night'
        : Math.cos(angle) >= 0
          ? 'dawn'
          : 'dusk';
  if (out) {
    out.phase = phase;
    out.daylight = daylight;
    out.label = label;
    return out;
  }
  return { phase, daylight, label };
}

/**
 * Precomputes static terrain flow currents from elevation gradients and water-basin swirl.
 */
export function computeTerrainFlowField(
  elevation: Float32Array,
  terrain: Uint8Array,
  cols: number,
  rows: number,
  _boundary: BoundaryMode = 'toroidal',
): { flowX: Float32Array; flowY: Float32Array } {
  const count = Math.max(0, cols * rows);
  const flowX = new Float32Array(count);
  const flowY = new Float32Array(count);
  if (count === 0 || cols <= 0 || rows <= 0) {
    return { flowX, flowY };
  }

  const rawX = new Float32Array(count);
  const rawY = new Float32Array(count);

  for (let y = 0; y < rows; y++) {
    const yU = y > 0 ? y - 1 : rows - 1;
    const yD = y + 1 < rows ? y + 1 : 0;
    const row = y * cols;
    const rowU = yU * cols;
    const rowD = yD * cols;
    for (let x = 0; x < cols; x++) {
      const idx = row + x;
      const tCode = terrain[idx];
      if (tCode === TERRAIN_ROCK) continue;

      const xL = x > 0 ? x - 1 : cols - 1;
      const xR = x + 1 < cols ? x + 1 : 0;
      const eC = elevation[idx] ?? 0;
      const idxL = row + xL;
      const idxR = row + xR;
      const idxU = rowU + x;
      const idxD = rowD + x;
      const eL = terrain[idxL] === TERRAIN_ROCK ? eC : (elevation[idxL] ?? eC);
      const eR = terrain[idxR] === TERRAIN_ROCK ? eC : (elevation[idxR] ?? eC);
      const eU = terrain[idxU] === TERRAIN_ROCK ? eC : (elevation[idxU] ?? eC);
      const eD = terrain[idxD] === TERRAIN_ROCK ? eC : (elevation[idxD] ?? eC);

      const gx = (eR - eL) * 0.5;
      const gy = (eD - eU) * 0.5;
      let fx = -gx * 0.28;
      let fy = -gy * 0.28;
      if (tCode === TERRAIN_WATER) {
        fx += -gy * 0.14;
        fy += gx * 0.14;
      }
      rawX[idx] = fx;
      rawY[idx] = fy;
    }
  }

  const maxSpeed = 0.14;
  const maxSpeedSq = maxSpeed * maxSpeed;
  for (let y = 0; y < rows; y++) {
    const yU = y > 0 ? y - 1 : rows - 1;
    const yD = y + 1 < rows ? y + 1 : 0;
    const row = y * cols;
    const rowU = yU * cols;
    const rowD = yD * cols;
    for (let x = 0; x < cols; x++) {
      const idx = row + x;
      if (terrain[idx] === TERRAIN_ROCK) continue;
      const xL = x > 0 ? x - 1 : cols - 1;
      const xR = x + 1 < cols ? x + 1 : 0;

      let sx = rawX[idx] * 2;
      let sy = rawY[idx] * 2;
      let w = 2;
      const n0 = row + xL;
      const n1 = row + xR;
      const n2 = rowU + x;
      const n3 = rowD + x;
      if (terrain[n0] !== TERRAIN_ROCK) {
        sx += rawX[n0];
        sy += rawY[n0];
        w++;
      }
      if (terrain[n1] !== TERRAIN_ROCK) {
        sx += rawX[n1];
        sy += rawY[n1];
        w++;
      }
      if (terrain[n2] !== TERRAIN_ROCK) {
        sx += rawX[n2];
        sy += rawY[n2];
        w++;
      }
      if (terrain[n3] !== TERRAIN_ROCK) {
        sx += rawX[n3];
        sy += rawY[n3];
        w++;
      }

      const invW = 1 / w;
      let fx = sx * invW;
      let fy = sy * invW;
      const magSq = fx * fx + fy * fy;
      if (magSq > maxSpeedSq && magSq > 1e-12) {
        const s = maxSpeed / Math.sqrt(magSq);
        fx *= s;
        fy *= s;
      }
      flowX[idx] = fx;
      flowY[idx] = fy;
    }
  }

  return { flowX, flowY };
}

function hash4D(ix: number, iy: number, iz: number, iw: number, seed: number): number {
  let h = (seed | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (ix | 0), 0x27d4eb2d);
  h = Math.imul(h ^ (iy | 0), 0x165667b1);
  h = Math.imul(h ^ (iz | 0), 0x85ebca6b);
  h = Math.imul(h ^ (iw | 0), 0xc2b2ae35);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function fade(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * Evaluates 4D smooth value noise with precomputed z/w row interpolation factors.
 */
function valueNoise4DRow(
  x: number,
  y: number,
  iz: number,
  iw: number,
  w00: number,
  w10: number,
  w01: number,
  w11: number,
  seed: number,
): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const fy0 = 1 - fy;
  const iz1 = iz + 1;
  const iw1 = iw + 1;

  const a00 = hash4D(ix, iy, iz, iw, seed) * (1 - fx) + hash4D(ix + 1, iy, iz, iw, seed) * fx;
  const b00 = hash4D(ix, iy + 1, iz, iw, seed) * (1 - fx) + hash4D(ix + 1, iy + 1, iz, iw, seed) * fx;
  const v00 = a00 * fy0 + b00 * fy;

  const a10 = hash4D(ix, iy, iz1, iw, seed) * (1 - fx) + hash4D(ix + 1, iy, iz1, iw, seed) * fx;
  const b10 = hash4D(ix, iy + 1, iz1, iw, seed) * (1 - fx) + hash4D(ix + 1, iy + 1, iz1, iw, seed) * fx;
  const v10 = a10 * fy0 + b10 * fy;

  const a01 = hash4D(ix, iy, iz, iw1, seed) * (1 - fx) + hash4D(ix + 1, iy, iz, iw1, seed) * fx;
  const b01 = hash4D(ix, iy + 1, iz, iw1, seed) * (1 - fx) + hash4D(ix + 1, iy + 1, iz, iw1, seed) * fx;
  const v01 = a01 * fy0 + b01 * fy;

  const a11 = hash4D(ix, iy, iz1, iw1, seed) * (1 - fx) + hash4D(ix + 1, iy, iz1, iw1, seed) * fx;
  const b11 = hash4D(ix, iy + 1, iz1, iw1, seed) * (1 - fx) + hash4D(ix + 1, iy + 1, iz1, iw1, seed) * fx;
  const v11 = a11 * fy0 + b11 * fy;

  return w00 * v00 + w10 * v10 + w01 * v01 + w11 * v11;
}

export function samplePeriodicNoiseGrid(
  width: number,
  height: number,
  seed: number,
  baseFreq: number,
): Float32Array {
  const count = width * height;
  const out = new Float32Array(count);
  const aspect = height > 0 ? width / height : 1;

  const cosU = new Float64Array(width);
  const sinU = new Float64Array(width);
  for (let x = 0; x < width; x++) {
    const a = (x / Math.max(1, width)) * Math.PI * 2;
    cosU[x] = Math.cos(a);
    sinU[x] = Math.sin(a);
  }

  const cosV = new Float64Array(height);
  const sinV = new Float64Array(height);
  for (let y = 0; y < height; y++) {
    const b = (y / Math.max(1, height)) * Math.PI * 2;
    cosV[y] = Math.cos(b);
    sinV[y] = Math.sin(b);
  }

  const s1 = deriveSubSeed(seed, 'oct1');
  const s2 = deriveSubSeed(seed, 'oct2');
  const s3 = deriveSubSeed(seed, 'oct3');

  const rX1 = baseFreq * aspect;
  const rY1 = baseFreq;
  const rX2 = rX1 * 2.15;
  const rY2 = rY1 * 2.15;
  const rX3 = rX1 * 4.4;
  const rY3 = rY1 * 4.4;

  // Deterministic bounded phase shifts in 4D noise space
  const off1 = ((s1 & 0xfff) / 4096) * 24 - 12;
  const off2 = ((s2 & 0xfff) / 4096) * 24 - 12;
  const off3 = ((s3 & 0xfff) / 4096) * 24 - 12;

  for (let y = 0; y < height; y++) {
    const cv = cosV[y];
    const sv = sinV[y];
    const z1 = cv * rY1 - off1;
    const w1 = sv * rY1 - off1;
    const iz1 = Math.floor(z1);
    const iw1 = Math.floor(w1);
    const fz1 = fade(z1 - iz1);
    const fw1 = fade(w1 - iw1);
    const w1_00 = (1 - fw1) * (1 - fz1);
    const w1_10 = (1 - fw1) * fz1;
    const w1_01 = fw1 * (1 - fz1);
    const w1_11 = fw1 * fz1;

    const z2 = cv * rY2 - off2;
    const w2 = sv * rY2 - off2;
    const iz2 = Math.floor(z2);
    const iw2 = Math.floor(w2);
    const fz2 = fade(z2 - iz2);
    const fw2 = fade(w2 - iw2);
    const w2_00 = (1 - fw2) * (1 - fz2);
    const w2_10 = (1 - fw2) * fz2;
    const w2_01 = fw2 * (1 - fz2);
    const w2_11 = fw2 * fz2;

    const z3 = cv * rY3 - off3;
    const w3 = sv * rY3 - off3;
    const iz3 = Math.floor(z3);
    const iw3 = Math.floor(w3);
    const fz3 = fade(z3 - iz3);
    const fw3 = fade(w3 - iw3);
    const w3_00 = (1 - fw3) * (1 - fz3);
    const w3_10 = (1 - fw3) * fz3;
    const w3_01 = fw3 * (1 - fz3);
    const w3_11 = fw3 * fz3;

    const row = y * width;
    for (let x = 0; x < width; x++) {
      const cu = cosU[x];
      const su = sinU[x];

      const n1 = valueNoise4DRow(cu * rX1 + off1, su * rX1 + off1, iz1, iw1, w1_00, w1_10, w1_01, w1_11, s1);
      const n2 = valueNoise4DRow(cu * rX2 + off2, su * rX2 + off2, iz2, iw2, w2_00, w2_10, w2_01, w2_11, s2);
      const n3 = valueNoise4DRow(cu * rX3 + off3, su * rX3 + off3, iz3, iw3, w3_00, w3_10, w3_01, w3_11, s3);

      out[row + x] = clamp01(n1 * 0.58 + n2 * 0.28 + n3 * 0.14);
    }
  }
  return out;
}

/**
 * Multi-source toroidal BFS computing [0, 1] shoreline proximity around TERRAIN_WATER cells.
 */
export function computeWaterProximityToroidal(
  terrain: Uint8Array,
  width: number,
  height: number,
  maxDist = MAX_OASIS_DISTANCE,
): Float32Array {
  const count = width * height;
  const dist = new Int16Array(count);
  dist.fill(-1);
  const queue = new Int32Array(count);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < count; i++) {
    if (terrain[i] === TERRAIN_WATER) {
      dist[i] = 0;
      queue[tail++] = i;
    }
  }

  while (head < tail) {
    const idx = queue[head++];
    const d = dist[idx];
    if (d >= maxDist) continue;
    const x = idx % width;
    const y = (idx - x) / width;

    const xL = x > 0 ? x - 1 : width - 1;
    const xR = x + 1 < width ? x + 1 : 0;
    const yU = y > 0 ? y - 1 : height - 1;
    const yD = y + 1 < height ? y + 1 : 0;

    const n0 = yU * width + x;
    const n1 = yD * width + x;
    const n2 = y * width + xL;
    const n3 = y * width + xR;

    const nextD = d + 1;
    if (dist[n0] === -1) {
      dist[n0] = nextD;
      queue[tail++] = n0;
    }
    if (dist[n1] === -1) {
      dist[n1] = nextD;
      queue[tail++] = n1;
    }
    if (dist[n2] === -1) {
      dist[n2] = nextD;
      queue[tail++] = n2;
    }
    if (dist[n3] === -1) {
      dist[n3] = nextD;
      queue[tail++] = n3;
    }
  }

  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const d = dist[i];
    if (d === 0) {
      out[i] = 1.0;
    } else if (d > 0 && d <= maxDist) {
      const ratio = 1.0 - d / (maxDist + 1);
      out[i] = ratio * ratio;
    } else {
      out[i] = 0;
    }
  }
  return out;
}

interface PresetTerrainMix {
  waterFrac: number;
  rockFrac: number;
  barrenShareOfLand: number;
  refugeShareOfLand: number;
  elevFreq: number;
  moistFreq: number;
}

const PRESET_TERRAIN_MIX: Record<PresetId, PresetTerrainMix> = {
  balanced_oasis: {
    waterFrac: 0.16,
    rockFrac: 0.065,
    barrenShareOfLand: 0.28,
    refugeShareOfLand: 0.22,
    elevFreq: 1.55,
    moistFreq: 1.85,
  },
  lenia_blooms: {
    waterFrac: 0.20,
    rockFrac: 0.05,
    barrenShareOfLand: 0.22,
    refugeShareOfLand: 0.21,
    elevFreq: 1.45,
    moistFreq: 1.75,
  },
  thermal_vents: {
    waterFrac: 0.12,
    rockFrac: 0.095,
    barrenShareOfLand: 0.42,
    refugeShareOfLand: 0.18,
    elevFreq: 1.75,
    moistFreq: 1.95,
  },
};

export function generateSeamlessTerrain(
  width: number,
  height: number,
  seed: number,
  preset: PresetId,
  worldArea = width * height,
  skipFloraVariety = false,
): GeneratedTerrain {
  const cellCount = width * height;
  const mix = PRESET_TERRAIN_MIX[preset];
  const safeWorldArea = Math.max(1, Number.isFinite(worldArea) ? worldArea : cellCount);
  const freqScale = Math.min(
    4.5,
    Math.max(0.85, Math.pow(safeWorldArea / Math.max(1, REFERENCE_AREA_CELLS), 0.35)),
  );
  const isContinental = safeWorldArea > REFERENCE_AREA_CELLS * 8;
  const waterFrac = isContinental ? Math.min(0.45, mix.waterFrac + 0.02) : mix.waterFrac;
  const rockFrac = isContinental ? Math.min(0.30, mix.rockFrac + 0.005) : mix.rockFrac;
  const barrenShareOfLand = isContinental
    ? Math.min(0.75, mix.barrenShareOfLand + 0.04)
    : mix.barrenShareOfLand;

  const elevSeed = deriveSubSeed(seed, `terrain:elev:${preset}`);
  const moistSeed = deriveSubSeed(seed, `terrain:moist:${preset}`);
  const canopySeed = deriveSubSeed(seed, `terrain:canopy:${preset}`);

  const elevation = samplePeriodicNoiseGrid(width, height, elevSeed, mix.elevFreq * freqScale);
  const moisture = samplePeriodicNoiseGrid(width, height, moistSeed, mix.moistFreq * freqScale);
  const canopy = samplePeriodicNoiseGrid(
    width,
    height,
    canopySeed,
    mix.moistFreq * 1.45 * freqScale,
  );

  const sortedElev = new Float32Array(elevation);
  sortedElev.sort();

  const waterIdx = Math.max(0, Math.min(cellCount - 1, Math.floor(cellCount * waterFrac)));
  const rockIdx = Math.max(
    waterIdx + 1,
    Math.min(cellCount - 1, Math.floor(cellCount * (1 - rockFrac))),
  );
  const waterThresh = sortedElev[waterIdx];
  const rockThresh = sortedElev[rockIdx];

  const terrain = new Uint8Array(cellCount);
  terrain.fill(TERRAIN_FERTILE);

  for (let i = 0; i < cellCount; i++) {
    const e = elevation[i];
    if (e <= waterThresh) {
      terrain[i] = TERRAIN_WATER;
    } else if (e >= rockThresh) {
      terrain[i] = TERRAIN_ROCK;
    }
  }

  const proportionalOasisDist = Math.max(
    MAX_OASIS_DISTANCE,
    Math.min(22, Math.round(Math.min(width, height) * 0.045)),
  );
  const waterProximity = computeWaterProximityToroidal(
    terrain,
    width,
    height,
    proportionalOasisDist,
  );

  const landScoresScratch = new Float32Array(cellCount);
  let landCount = 0;
  for (let i = 0; i < cellCount; i++) {
    if (terrain[i] === TERRAIN_WATER || terrain[i] === TERRAIN_ROCK) continue;
    landScoresScratch[landCount++] =
      moisture[i] * 0.62 + waterProximity[i] * 0.46 - elevation[i] * 0.14;
  }
  const landScores = landScoresScratch.subarray(0, landCount);
  landScores.sort();

  const barrenCutIdx = Math.min(
    Math.max(0, landCount - 1),
    Math.floor(landCount * barrenShareOfLand),
  );
  const barrenThresh = landCount > 0 ? landScores[barrenCutIdx] : 0;

  const canopyScoresScratch = new Float32Array(cellCount);
  let canopyCount = 0;
  for (let i = 0; i < cellCount; i++) {
    if (terrain[i] === TERRAIN_WATER || terrain[i] === TERRAIN_ROCK) continue;
    const score = moisture[i] * 0.62 + waterProximity[i] * 0.46 - elevation[i] * 0.14;
    if (score > barrenThresh) {
      canopyScoresScratch[canopyCount++] = canopy[i] * 0.72 + moisture[i] * 0.28;
    }
  }
  const canopyScores = canopyScoresScratch.subarray(0, canopyCount);
  canopyScores.sort();
  const refugeCutIdx = Math.min(
    Math.max(0, canopyCount - 1),
    Math.floor(canopyCount * (1 - mix.refugeShareOfLand)),
  );
  const refugeThresh = canopyCount > 0 ? canopyScores[refugeCutIdx] : 1;

  const baseFertility = new Float32Array(cellCount);
  for (let i = 0; i < cellCount; i++) {
    const t = terrain[i];
    if (t === TERRAIN_WATER) {
      baseFertility[i] = clamp01(0.22 + 0.14 * moisture[i]);
      continue;
    }
    if (t === TERRAIN_ROCK) {
      baseFertility[i] = 0;
      continue;
    }
    const landScore = moisture[i] * 0.62 + waterProximity[i] * 0.46 - elevation[i] * 0.14;
    const refugeVal = canopy[i] * 0.72 + moisture[i] * 0.28;
    if (landScore <= barrenThresh) {
      terrain[i] = TERRAIN_BARREN;
      baseFertility[i] = clamp01(0.05 + 0.12 * moisture[i]);
    } else if (refugeVal >= refugeThresh) {
      terrain[i] = TERRAIN_REFUGE;
      baseFertility[i] = clamp01(0.42 + 0.34 * waterProximity[i] + 0.12 * moisture[i]);
    } else {
      terrain[i] = TERRAIN_FERTILE;
      baseFertility[i] = clamp01(0.56 + 0.38 * waterProximity[i] + 0.10 * moisture[i]);
    }
  }

  const floraVariety = skipFloraVariety
    ? new Float32Array(0)
    : computeFloraVarietyMap(
        terrain,
        waterProximity,
        baseFertility,
        width,
        height,
        seed,
        freqScale,
      );

  const baseTemp = computeBaseTempMap(terrain, elevation, width, height);

  return {
    terrain,
    waterProximity,
    baseFertility,
    elevation,
    moisture,
    floraVariety,
    baseTemp,
  };
}

/**
 * Generates a continuous multi-biome flora variety map [0..1] deterministically from
 * terrain, shoreline proximity, fertility, and world seed (independent of ephemeral noise).
 */
export function computeFloraVarietyMap(
  terrain: Uint8Array,
  waterProximity: Float32Array,
  fertility: Float32Array,
  width: number,
  height: number,
  seed: number,
  freqScale = Math.min(
    4.5,
    Math.max(0.85, Math.pow((width * height) / Math.max(1, REFERENCE_AREA_CELLS), 0.35)),
  ),
): Float32Array {
  const cellCount = width * height;
  const macroSeed = deriveSubSeed(seed, 'terrain:flora:macro');
  const microSeed = deriveSubSeed(seed, 'terrain:flora:micro');
  const macroNoise = samplePeriodicNoiseGrid(width, height, macroSeed, 3.2 * freqScale);
  const microNoise = samplePeriodicNoiseGrid(width, height, microSeed, 8.5 * freqScale);
  const floraVariety = new Float32Array(cellCount);
  for (let i = 0; i < cellCount; i++) {
    const t = terrain[i];
    if (t === TERRAIN_ROCK) {
      floraVariety[i] = 0.92;
      continue;
    }
    const wp = waterProximity[i] ?? 0;
    const fert = fertility[i] ?? 0.5;
    const patchBlend = macroNoise[i] * 0.54 + microNoise[i] * 0.46;
    const aridityBias =
      t === TERRAIN_BARREN
        ? 0.44 - fert * 0.28 - wp * 0.25
        : t === TERRAIN_REFUGE
          ? 0.24 - wp * 0.20 + (1 - fert) * 0.14
          : 0.16 - wp * 0.34 - (fert - 0.5) * 0.20;
    const raw = patchBlend * 0.66 + 0.18 + aridityBias * 0.62;
    floraVariety[i] = clamp01(raw);
  }
  return floraVariety;
}

function resolveGridCell(
  terrain: Uint8Array,
  cols: number,
  rows: number,
  worldX: number,
  worldY: number,
  toroidal: boolean,
  cellScale = 1,
): TerrainCode {
  if (!Number.isFinite(worldX) || !Number.isFinite(worldY) || cols <= 0 || rows <= 0 || cellScale <= 0) {
    return TERRAIN_ROCK;
  }
  const invScale = cellScale === 1 ? 1.0 : 1.0 / cellScale;
  let gx = Math.floor(worldX * invScale);
  let gy = Math.floor(worldY * invScale);
  if (toroidal) {
    gx = ((gx % cols) + cols) % cols;
    gy = ((gy % rows) + rows) % rows;
    return terrain[gy * cols + gx] as TerrainCode;
  }
  if (gx < 0 || gx >= cols || gy < 0 || gy >= rows) return TERRAIN_ROCK;
  return terrain[gy * cols + gx] as TerrainCode;
}

/**
 * Checks line-of-sight against impassable TERRAIN_ROCK cells using sub-cell marching.
 */
export function hasTerrainLineOfSight(
  terrain: Uint8Array,
  cols: number,
  rows: number,
  x0: number,
  y0: number,
  dx: number,
  dy: number,
  toroidal: boolean,
  cellScale = 1,
): boolean {
  if (
    !Number.isFinite(x0) ||
    !Number.isFinite(y0) ||
    !Number.isFinite(dx) ||
    !Number.isFinite(dy)
  ) {
    return false;
  }
  const dist = Math.hypot(dx, dy);
  const stepWidth = 0.75 * Math.max(1, cellScale);
  if (dist <= stepWidth) return true;
  const steps = Math.min(512, Math.ceil(dist / stepWidth));
  const invSteps = 1.0 / steps;
  for (let s = 1; s < steps; s++) {
    const t = s * invSteps;
    if (resolveGridCell(terrain, cols, rows, x0 + dx * t, y0 + dy * t, toroidal, cellScale) === TERRAIN_ROCK) {
      return false;
    }
  }
  return true;
}

/**
 * Casts an eye ray across the terrain grid and returns distance to the first TERRAIN_ROCK cell.
 */
export function raycastTerrainRock(
  terrain: Uint8Array,
  cols: number,
  rows: number,
  ox: number,
  oy: number,
  rdx: number,
  rdy: number,
  maxRange: number,
  toroidal: boolean,
  cellScale = 1,
): number | null {
  if (
    !Number.isFinite(ox) ||
    !Number.isFinite(oy) ||
    !Number.isFinite(rdx) ||
    !Number.isFinite(rdy) ||
    !Number.isFinite(maxRange) ||
    maxRange <= 0
  ) {
    return null;
  }
  const stepSize = Math.max(0.65, 0.55 * Math.max(1, cellScale));
  let lastT = 0;
  for (let t = stepSize; t <= maxRange; t += stepSize) {
    lastT = t;
    if (resolveGridCell(terrain, cols, rows, ox + rdx * t, oy + rdy * t, toroidal, cellScale) === TERRAIN_ROCK) {
      return t;
    }
  }
  if (lastT < maxRange) {
    if (
      resolveGridCell(
        terrain,
        cols,
        rows,
        ox + rdx * maxRange,
        oy + rdy * maxRange,
        toroidal,
        cellScale,
      ) === TERRAIN_ROCK
    ) {
      return maxRange;
    }
  }
  return null;
}
