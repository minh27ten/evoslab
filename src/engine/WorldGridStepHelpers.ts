import { IS_LITTLE_ENDIAN, clamp, clamp01 } from './mathUtils.ts';
import {
  REFERENCE_AREA_CELLS,
  WORLD_PRESETS,
  computeCarryingCapacity,
} from './presets.ts';
import type { SeededRNG } from './prng.ts';
import {
  TERRAIN_BARREN,
  TERRAIN_FERTILE,
  TERRAIN_REFUGE,
  TERRAIN_ROCK,
  TERRAIN_WATER,
  computeBaseTempMap,
  computeCircadianState,
  computeFloraVarietyMap,
  computeSeasonState,
  computeTerrainFlowField,
  computeWaterProximityToroidal,
  generateSeamlessTerrain,
} from './Terrain.ts';
import type {
  BoundaryMode,
  DisturbanceKind,
  DisturbanceState,
  FieldChannel,
  GridStats,
  NutrientPatch,
  PresetId,
  ThermalVent,
} from './types.ts';

export const MASK_N = 1;
export const MASK_K = 2;
export const MASK_P = 4;
export const MASK_H = 8;
export const LENIA_LUT_SIZE = 2048;
export const LENIA_LUT_MAX_IDX = LENIA_LUT_SIZE - 1;
export const FIELD_SPARSE_FLUSH = 2e-4;
export const FIELD_CARCASS_FLUSH = 1e-4;

// Biome-specific carcass mineralization, non-recovered decay, and diffusion ([water, rock, fertile, barren, refuge])
const TERRAIN_CARCASS_MIN_MULT = new Float64Array([1.35, 0.0, 1.40, 0.45, 1.10]);
const TERRAIN_CARCASS_DECAY_MULT = new Float64Array([1.30, 1.0, 0.85, 1.20, 0.95]);
const TERRAIN_CARCASS_DIFF_MULT = new Float64Array([1.45, 0.0, 0.90, 0.70, 1.05]);

export function computeBaseFloraDefense(tCode: number, fv: number): number {
  if (tCode === TERRAIN_ROCK) return 0;
  if (tCode === TERRAIN_WATER) return 0.08 + 0.10 * fv;
  if (tCode === TERRAIN_FERTILE) return 0.18 + 0.24 * fv;
  if (tCode === TERRAIN_BARREN) return 0.42 + 0.34 * fv;
  return 0.46 + 0.32 * fv;
}

export interface WorldGridStepEnv {
  readonly cols: number;
  readonly rows: number;
  readonly cellStatic: Float32Array;
  readonly cellBasePlant: Float32Array;
  readonly cellWaterSlope: Float32Array;
  readonly cellWaterBonus: Float32Array;
  readonly terrain: Uint8Array;
  readonly baseTemp: Float32Array;
  readonly flowX: Float32Array;
  readonly flowY: Float32Array;
  waterProximity: Float32Array;
  readonly fertility: Float32Array;
  readonly baseFertility: Float32Array;
  readonly xLeftArr: Int32Array;
  readonly xRightArr: Int32Array;
  readonly xLeft2Arr: Int32Array;
  readonly xRight2Arr: Int32Array;
  readonly blockMineralized: Float32Array;
  readonly blockKCardSum: Float32Array;
  readonly edgeOutBuf: { mask: number; nSum: number };
  readonly onCellFertilityRaised: (idx: number) => void;
}

export interface WorldGridInitView {
  readonly width: number;
  readonly height: number;
  readonly cols: number;
  readonly rows: number;
  readonly cellCount: number;
  readonly cellScale: number;
  readonly invCellScale: number;
  preset: PresetId;
  boundary: BoundaryMode;
  worldSeed: number;
  internalTime: number;
  carryingCapacity: number;
  fertilityVisualDirty: boolean;
  biomeShifts: number;
  wildfireCount: number;
  disturbance: DisturbanceState;
  vents: ThermalVent[];
  nutrientPatches: NutrientPatch[];
  readonly nutrients: Float32Array;
  readonly nutrientsNext: Float32Array;
  readonly fire: Float32Array;
  readonly fireNext: Float32Array;
  activeFireCells: number;
  readonly pheromones: Float32Array;
  readonly pheromonesNext: Float32Array;
  readonly hazard: Float32Array;
  readonly hazardNext: Float32Array;
  readonly carcass: Float32Array;
  readonly carcassNext: Float32Array;
  readonly fertility: Float32Array;
  readonly baseFertility: Float32Array;
  readonly elevation: Float32Array;
  readonly baseTemp: Float32Array;
  readonly flowX: Float32Array;
  readonly flowY: Float32Array;
  readonly terrain: Uint8Array;
  waterProximity: Float32Array;
  floraVariety: Float32Array;
  readonly floraDefense: Float32Array;
  readonly grazedCooldown: Uint8Array;
  readonly successionProgress: Int8Array;
  readonly blockMask: Uint8Array;
  readonly nextDirtyMask: Uint8Array;
  readonly rebuildXStencils: () => void;
  readonly bumpTerrainVersion: () => void;
  readonly getTerrainAt: (wx: number, wy: number) => number;
  readonly resolveIndex: (ix: number, iy: number) => number;
  readonly markWrittenCell: (arr: Float32Array, idx: number) => void;
  readonly deposit: (channel: FieldChannel, wx: number, wy: number, radius: number, amount: number) => void;
  readonly rebuildTerrainCaches: () => void;
  readonly syncActivityMasksFromBuffers: () => void;
}

export interface WorldGridStatsState {
  cachedStats: GridStats | null;
  cachedStatsFieldVer: number;
  cachedStatsTerrainVer: number;
  cachedStatsInternalTime: number;
  cachedStatsPatchLen: number;
  cachedStatsDistKind: DisturbanceKind;
  cachedStatsDistInt: number;
  cachedStatsWildfireCount: number;
  cachedStatsActiveFireCells: number;
}

export function stepDisturbanceHelper(
  disturbance: DisturbanceState,
  vents: readonly ThermalVent[],
  nutrientPatches: readonly NutrientPatch[],
  worldSeed: number,
  internalTime: number,
  width: number,
  height: number,
  stepDt: number,
  fuelView?: {
    cols: number;
    rows: number;
    cellScale: number;
    nutrients: Float32Array;
    waterProximity: Float32Array;
    terrain: Uint8Array;
  },
): boolean {
  const d = disturbance;
  if (vents.length === 0 && nutrientPatches.length === 0) {
    d.kind = 'none';
    d.remainingTicks = 0;
    d.durationTicks = 0;
    d.intensity = 0;
    d.centerX = undefined;
    d.centerY = undefined;
    d.radius = undefined;
    return false;
  }
  if (d.remainingTicks > 0 && d.kind !== 'none') {
    d.remainingTicks = Math.max(0, d.remainingTicks - stepDt);
    if (d.remainingTicks <= 0) {
      d.kind = 'none';
      d.durationTicks = 0;
      d.intensity = 0;
      d.centerX = undefined;
      d.centerY = undefined;
      d.radius = undefined;
      let h = (worldSeed ^ Math.imul(Math.floor(internalTime) + 1, 0x9e3779b1)) >>> 0;
      h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
      const u = ((h ^ (h >>> 13)) >>> 0) / 4294967296;
      d.cooldownTicks = Math.round(900 + u * 650);
    } else {
      const frac = 1.0 - d.remainingTicks / Math.max(1, d.durationTicks);
      d.intensity = clamp01(Math.sin(Math.PI * frac));
    }
    return false;
  }
  d.intensity = 0;
  if (d.cooldownTicks > 0) {
    d.cooldownTicks = Math.max(0, d.cooldownTicks - stepDt);
  }
  if (d.cooldownTicks <= 0 && internalTime >= 600) {
    let h = (worldSeed ^ Math.imul(Math.floor(internalTime) + 17, 0xc2b2ae35)) >>> 0;
    h = Math.imul(h ^ (h >>> 15), 0x27d4eb2d) >>> 0;
    const hazVents = vents.filter((v) => v.channel === 'hazard');
    const hasToxic = hazVents.length > 0 || vents.length > 0;
    const roll = (h >>> 0) % 100;
    let kind: DisturbanceKind =
      roll < 22
        ? 'wildfire'
        : hasToxic && roll >= 75
          ? 'toxic_bloom'
          : roll < 50
            ? 'drought'
            : 'heatwave';
    const rDur = ((h >>> 8) & 0xffff) / 65536;
    const rRad = ((h >>> 24) & 0xff) / 255;
    let dur = Math.round(140 + rDur * 70);
    let radius = Math.max(24, Math.min(width, height) * (0.36 + 0.14 * rRad));
    let cx = (((Math.imul(h ^ 0x9e3779b1, 0x85ebca6b) >>> 0) % 10000) / 10000) * width;
    let cy = (((Math.imul(h ^ 0xc2b2ae35, 0x27d4eb2d) >>> 0) % 10000) / 10000) * height;
    if (kind === 'wildfire') {
      let ignited = false;
      if (fuelView && fuelView.cols > 0 && fuelView.rows > 0) {
        const { cols, rows, cellScale, nutrients, waterProximity, terrain } = fuelView;
        const stepX = Math.max(1, Math.floor(cols / 16));
        const stepY = Math.max(1, Math.floor(rows / 16));
        const ox = (h >>> 3) % stepX;
        const oy = (h >>> 7) % stepY;
        let bestScore = 0.12;
        for (let gy = oy; gy < rows; gy += stepY) {
          const rOff = gy * cols;
          for (let gx = ox; gx < cols; gx += stepX) {
            const idx = rOff + gx;
            const t = terrain[idx];
            if (t === TERRAIN_WATER || t === TERRAIN_ROCK) continue;
            const n = nutrients[idx];
            const wp = waterProximity[idx];
            if (n < 0.16 || wp > 0.45) continue;
            const tMult = t === TERRAIN_REFUGE ? 1.35 : t === TERRAIN_FERTILE ? 1.0 : 0.55;
            const score = n * (1.0 - 0.72 * wp) * tMult;
            if (score > bestScore) {
              bestScore = score;
              cx = (gx + 0.5) * cellScale;
              cy = (gy + 0.5) * cellScale;
              ignited = true;
            }
          }
        }
      }
      if (ignited) {
        dur = Math.round(85 + rDur * 45);
        radius = Math.max(18, Math.min(width, height) * (0.20 + 0.10 * rRad));
      } else {
        kind = 'heatwave';
      }
    } else if (kind === 'toxic_bloom' && hazVents.length > 0) {
      const chosen = hazVents[((h >>> 4) >>> 0) % hazVents.length];
      cx = chosen.x;
      cy = chosen.y;
    }
    d.kind = kind;
    d.durationTicks = dur;
    d.remainingTicks = dur;
    d.intensity = Math.sin((Math.PI * stepDt) / dur);
    d.centerX = cx;
    d.centerY = cy;
    d.radius = radius;
    return kind === 'wildfire';
  }
  return false;
}

export function stepPheromoneBlockInterior(
  env: WorldGridStepEnv,
  phCurr: Float32Array,
  phNext: Float32Array,
  xStart: number,
  xEnd: number,
  yStart: number,
  yEnd: number,
  phDiffDt: number,
  phDecDt: number,
  phAdvDt: number,
): number {
  const cols = env.cols;
  const terr = env.terrain;
  const fX = env.flowX;
  const fY = env.flowY;
  let hasP = 0;
  for (let y = yStart; y < yEnd; y++) {
    const row = y * cols;
    const rN1 = row - cols;
    const rS1 = row + cols;
    for (let x = xStart; x < xEnd; x++) {
      const idx = row + x;
      const cP = phCurr[idx];
      if (terr[idx] === TERRAIN_ROCK) {
        if (cP !== 0) {
          const pVal = cP * 0.88;
          const pClamped =
            Math.abs(pVal) > FIELD_SPARSE_FLUSH ? (pVal < -1 ? -1 : pVal > 1 ? 1 : pVal) : 0;
          phNext[idx] = pClamped;
          if (pClamped !== 0) hasP = MASK_P;
        } else {
          phNext[idx] = 0;
        }
      } else {
        const idxN = rN1 + x;
        const idxS = rS1 + x;
        const idxW = idx - 1;
        const idxE = idx + 1;
        const pN = phCurr[idxN];
        const pS = phCurr[idxS];
        const pW = phCurr[idxW];
        const pE = phCurr[idxE];
        const pNW = phCurr[rN1 + x - 1];
        const pNE = phCurr[rN1 + x + 1];
        const pSW = phCurr[rS1 + x - 1];
        const pSE = phCurr[rS1 + x + 1];
        if (
          cP !== 0 ||
          pN !== 0 ||
          pS !== 0 ||
          pW !== 0 ||
          pE !== 0 ||
          pNW !== 0 ||
          pNE !== 0 ||
          pSW !== 0 ||
          pSE !== 0
        ) {
          const uP = 0.20 * cP + 0.12 * (pN + pS + pW + pE) + 0.08 * (pNW + pNE + pSW + pSE);
          const fx = fX[idx];
          const fy = fY[idx];
          let advP = 0;
          if (fx !== 0 || fy !== 0) {
            const upX = fx > 0 ? (terr[idxW] === TERRAIN_ROCK ? cP : pW) : (terr[idxE] === TERRAIN_ROCK ? cP : pE);
            const upY = fy > 0 ? (terr[idxN] === TERRAIN_ROCK ? cP : pN) : (terr[idxS] === TERRAIN_ROCK ? cP : pS);
            advP = phAdvDt * (Math.abs(fx) * (upX - cP) + Math.abs(fy) * (upY - cP));
          }
          const rawP = cP + phDiffDt * (uP - cP) + advP - phDecDt * cP;
          const pNextVal =
            rawP > FIELD_SPARSE_FLUSH || rawP < -FIELD_SPARSE_FLUSH
              ? rawP < -1
                ? -1
                : rawP > 1
                  ? 1
                  : rawP
              : 0;
          phNext[idx] = pNextVal;
          if (pNextVal !== 0) hasP = MASK_P;
        } else {
          phNext[idx] = 0;
        }
      }
    }
  }
  return hasP;
}

export function stepHazardBlockInterior(
  env: WorldGridStepEnv,
  hCurr: Float32Array,
  hNext: Float32Array,
  xStart: number,
  xEnd: number,
  yStart: number,
  yEnd: number,
  hDiffDt: number,
  hDecDt: number,
  hAdvDt: number,
): number {
  const cols = env.cols;
  const terr = env.terrain;
  const fX = env.flowX;
  const fY = env.flowY;
  let hasH = 0;
  for (let y = yStart; y < yEnd; y++) {
    const row = y * cols;
    const rN1 = row - cols;
    const rS1 = row + cols;
    for (let x = xStart; x < xEnd; x++) {
      const idx = row + x;
      if (terr[idx] === TERRAIN_ROCK) {
        hNext[idx] = 0;
      } else {
        const cH = hCurr[idx];
        const idxN = rN1 + x;
        const idxS = rS1 + x;
        const idxW = idx - 1;
        const idxE = idx + 1;
        const hCard = hCurr[idxN] + hCurr[idxS] + hCurr[idxW] + hCurr[idxE];
        const hDiag = hCurr[rN1 + x - 1] + hCurr[rN1 + x + 1] + hCurr[rS1 + x - 1] + hCurr[rS1 + x + 1];
        if (cH + hCard + hDiag > 0) {
          const uH = 0.20 * cH + 0.12 * hCard + 0.08 * hDiag;
          const fx = fX[idx];
          const fy = fY[idx];
          let advH = 0;
          if (fx !== 0 || fy !== 0) {
            const upX = fx > 0 ? (terr[idxW] === TERRAIN_ROCK ? cH : hCurr[idxW]) : (terr[idxE] === TERRAIN_ROCK ? cH : hCurr[idxE]);
            const upY = fy > 0 ? (terr[idxN] === TERRAIN_ROCK ? cH : hCurr[idxN]) : (terr[idxS] === TERRAIN_ROCK ? cH : hCurr[idxS]);
            advH = hAdvDt * (Math.abs(fx) * (upX - cH) + Math.abs(fy) * (upY - cH));
          }
          const rawH = cH + hDiffDt * (uH - cH) + advH - hDecDt * cH;
          const hNextVal = rawH > FIELD_SPARSE_FLUSH ? (rawH < 1 ? rawH : 1) : 0;
          hNext[idx] = hNextVal;
          if (hNextVal > 0) hasH = MASK_H;
        } else {
          hNext[idx] = 0;
        }
      }
    }
  }
  return hasH;
}

export function stepCarcassBlockInterior(
  env: WorldGridStepEnv,
  kCurr: Float32Array,
  kNext: Float32Array,
  xStart: number,
  xEnd: number,
  yStart: number,
  yEnd: number,
  kDiffBaseDt: number,
  kMinBaseDt: number,
  kDecBaseDt: number,
  kAdvDt: number,
  tempWave = 0,
): number {
  const cols = env.cols;
  const terr = env.terrain;
  const baseTemp = env.baseTemp;
  const fX = env.flowX;
  const fY = env.flowY;
  const bMin = env.blockMineralized;
  const bKCard = env.blockKCardSum;
  let flags = 0;
  for (let y = yStart; y < yEnd; y++) {
    const row = y * cols;
    const biRow = (y - yStart) << 4;
    for (let x = xStart; x < xEnd; x++) {
      const idx = row + x;
      const bi = biRow | (x - xStart);
      const tCode = terr[idx];
      if (tCode === TERRAIN_ROCK) {
        kNext[idx] = 0;
        bMin[bi] = 0;
        bKCard[bi] = 0;
        continue;
      }
      const cK = kCurr[idx];
      const idxN = idx - cols;
      const idxS = idx + cols;
      const idxW = idx - 1;
      const idxE = idx + 1;
      const kCardRaw = kCurr[idxN] + kCurr[idxS] + kCurr[idxW] + kCurr[idxE];
      const idxNW = idxN - 1;
      const idxNE = idxN + 1;
      const idxSW = idxS - 1;
      const idxSE = idxS + 1;
      const kDiagRaw = kCurr[idxNW] + kCurr[idxNE] + kCurr[idxSW] + kCurr[idxSE];
      if (cK + kCardRaw + kDiagRaw > 0) {
        const kN = terr[idxN] === TERRAIN_ROCK ? cK : kCurr[idxN];
        const kS = terr[idxS] === TERRAIN_ROCK ? cK : kCurr[idxS];
        const kW = terr[idxW] === TERRAIN_ROCK ? cK : kCurr[idxW];
        const kE = terr[idxE] === TERRAIN_ROCK ? cK : kCurr[idxE];
        const kNW = terr[idxNW] === TERRAIN_ROCK ? cK : kCurr[idxNW];
        const kNE = terr[idxNE] === TERRAIN_ROCK ? cK : kCurr[idxNE];
        const kSW = terr[idxSW] === TERRAIN_ROCK ? cK : kCurr[idxSW];
        const kSE = terr[idxSE] === TERRAIN_ROCK ? cK : kCurr[idxSE];
        const uK = 0.20 * cK + 0.12 * (kN + kS + kW + kE) + 0.08 * (kNW + kNE + kSW + kSE);
        const fx = fX[idx];
        const fy = fY[idx];
        let advK = 0;
        if (fx !== 0 || fy !== 0) {
          advK = kAdvDt * (Math.abs(fx) * ((fx > 0 ? kW : kE) - cK) + Math.abs(fy) * ((fy > 0 ? kN : kS) - cK));
        }
        let mineralized = 0;
        let decayTerm = 0;
        if (cK > 0) {
          const rawTemp = baseTemp[idx] + tempWave;
          const localTemp = rawTemp < 0.04 ? 0.04 : rawTemp > 0.99 ? 0.99 : rawTemp;
          const tempDecompMult = 0.62 + 0.88 * localTemp;
          mineralized = cK * kMinBaseDt * TERRAIN_CARCASS_MIN_MULT[tCode] * tempDecompMult;
          decayTerm = cK * kDecBaseDt * TERRAIN_CARCASS_DECAY_MULT[tCode] * tempDecompMult;
        }
        const rawK =
          cK +
          kDiffBaseDt * TERRAIN_CARCASS_DIFF_MULT[tCode] * (uK - cK) +
          advK -
          mineralized -
          decayTerm;
        const kNextVal = rawK > FIELD_CARCASS_FLUSH ? (rawK < 1 ? rawK : 1) : 0;
        kNext[idx] = kNextVal;
        bMin[bi] = mineralized;
        bKCard[bi] = kCardRaw;
        if (kNextVal > 0) flags |= MASK_K;
        if (mineralized > 0 || kCardRaw > 0) flags |= 16;
      } else {
        kNext[idx] = 0;
        bMin[bi] = 0;
        bKCard[bi] = 0;
      }
    }
  }
  return flags;
}

export function stepNutrientBlockInterior(
  env: WorldGridStepEnv,
  nCurr: Float32Array,
  nNext: Float32Array,
  hCurr: Float32Array,
  xStart: number,
  xEnd: number,
  yStart: number,
  yEnd: number,
  checkH: boolean,
  leniaLut: Float32Array,
  zeroGrowth: number,
  nDiffDt: number,
  nGrowDt: number,
  nGrowPosDt: number,
  nDecDt: number,
  hPenDt: number,
  ambWaterCapDt: number,
): number {
  const cols = env.cols;
  const cols2 = cols + cols;
  const cStatic = env.cellStatic;
  const invRingWeight = 1.0 / 10.8;
  let blockSum = 0;

  for (let y = yStart; y < yEnd; y++) {
    const row = y * cols;
    const rN2 = row - cols2;
    const rN1 = row - cols;
    const rS1 = row + cols;
    const rS2 = row + cols2;
    for (let x = xStart; x < xEnd; x++) {
      const idx = row + x;
      const s = idx << 3;
      const localCap = cStatic[s];
      if (localCap === 0) {
        nNext[idx] = 0;
        continue;
      }
      const cN = nCurr[idx];
      const xm1 = x - 1;
      const xp1 = x + 1;
      const cardN = nCurr[rN1 + x] + nCurr[rS1 + x] + nCurr[row + xm1] + nCurr[row + xp1];
      const diagN = nCurr[rN1 + xm1] + nCurr[rN1 + xp1] + nCurr[rS1 + xm1] + nCurr[rS1 + xp1];
      const xm2 = x - 2;
      const xp2 = x + 2;
      const ringRaw =
        nCurr[rN2 + x] +
        nCurr[rS2 + x] +
        nCurr[row + xm2] +
        nCurr[row + xp2] +
        0.85 *
          (nCurr[rN2 + xm1] +
            nCurr[rN2 + xp1] +
            nCurr[rS2 + xm1] +
            nCurr[rS2 + xp1] +
            nCurr[rN1 + xm2] +
            nCurr[rN1 + xp2] +
            nCurr[rS1 + xm2] +
            nCurr[rS1 + xp2]);
      const cFert = cStatic[s + 7];
      if (cN === 0 && cardN === 0 && diagN === 0 && ringRaw === 0) {
        if (cFert <= 0.005) {
          nNext[idx] = 0;
        } else {
          const baseNeg = cFert <= 0.015 ? zeroGrowth * nGrowDt * cStatic[s + 3] : 0;
          const rawLivingN = baseNeg + (0.24 * cStatic[s + 5] + cStatic[s + 6]) * ambWaterCapDt;
          if (rawLivingN > 0) {
            const livingN = rawLivingN < 1 ? rawLivingN : 1;
            const storedN = Math.fround(livingN < localCap ? livingN : localCap);
            nNext[idx] = storedN;
            blockSum += storedN;
          } else {
            nNext[idx] = 0;
          }
        }
        continue;
      }

      const uN = 0.20 * cN + 0.12 * cardN + 0.08 * diagN;
      const ringN = ringRaw * invRingWeight;
      const growth =
        ringN > 1e-6
          ? leniaLut[((ringN >= 1 ? 1 : ringN) * LENIA_LUT_MAX_IDX + 0.5) | 0]
          : zeroGrowth;
      const invCap = cStatic[s + 1];
      const rawHr = invCap > 0 ? 1.0 - cN * invCap : 0;
      const headRoom = rawHr > 0 ? rawHr : 0;
      const alleeRelief = uN > 0.016 ? (uN >= 0.16 ? 1.0 : (uN - 0.016) * 6.944444444444445) : 0;
      const livingFade = cFert > 0.015 ? (cN >= 0.14 ? 1.0 : cN * 7.142857142857143) : 1.0;
      const negDamp = cFert > 0.015 ? livingFade * (1.0 - 0.80 * alleeRelief) : 1.0;
      const gatedReaction =
        growth > 0
          ? growth * nGrowPosDt * cStatic[s + 2] * (0.35 + 0.65 * headRoom)
          : growth * nGrowDt * cStatic[s + 3] * negDamp;
      const runnerSpread =
        uN > 0.025 && cFert > 0.025
          ? (uN - 0.025) * 0.44 * nGrowPosDt * cStatic[s + 2] * headRoom
          : 0;
      const rhizomeRegrowth = cN < 0.24 ? (0.24 - cN) * cStatic[s + 5] * ambWaterCapDt : 0;
      const hazDrain = checkH ? hPenDt * hCurr[idx] * cN : 0;
      const rawLivingN =
        cN +
        nDiffDt * (uN - cN) +
        gatedReaction +
        runnerSpread +
        rhizomeRegrowth +
        cStatic[s + 6] * ambWaterCapDt -
        nDecDt * cStatic[s + 4] * cN -
        hazDrain;
      const storedN = Math.fround(
        rawLivingN > 0 ? (rawLivingN < localCap ? rawLivingN : localCap) : 0,
      );
      nNext[idx] = storedN;
      blockSum += storedN;
    }
  }
  return blockSum;
}

export function applyCarcassFeedbackBlockInterior(
  env: WorldGridStepEnv,
  nNext: Float32Array,
  xStart: number,
  xEnd: number,
  yStart: number,
  yEnd: number,
  mineralFactor: number,
  ambWaterCapDt: number,
): number {
  const cols = env.cols;
  const cStatic = env.cellStatic;
  const bMin = env.blockMineralized;
  const bKCard = env.blockKCardSum;
  let deltaSum = 0;

  for (let y = yStart; y < yEnd; y++) {
    const row = y * cols;
    const biRow = (y - yStart) << 4;
    for (let x = xStart; x < xEnd; x++) {
      const bi = biRow | (x - xStart);
      const mineralized = bMin[bi];
      const kCardRaw = bKCard[bi];
      if (mineralized === 0 && kCardRaw === 0) continue;

      const idx = row + x;
      const s = idx << 3;
      const localCap = cStatic[s];
      if (localCap === 0) continue;

      const livingN = nNext[idx];
      const invCap = cStatic[s + 1];
      const rawHr = invCap > 0 ? 1.0 - livingN * invCap : 0;
      const headRoom = rawHr > 0 ? rawHr : 0;
      const cFert = cStatic[s + 7];
      const sporeBoost =
        kCardRaw > 0 && cFert > 0.05
          ? kCardRaw * 0.0045 * cFert * ambWaterCapDt * headRoom
          : 0;
      const rootMat = livingN >= 0.40 ? 1.0 : 0.12 + livingN * 2.2;
      const rawNextN =
        livingN + mineralized * mineralFactor * 0.55 * rootMat * (1.0 - 0.65 * livingN) + sporeBoost;
      const clampedNextN = rawNextN > 0 ? (rawNextN < 1 ? rawNextN : 1) : 0;
      const storedN = Math.fround(
        clampedNextN > 0 ? (clampedNextN < localCap ? clampedNextN : localCap) : 0,
      );
      nNext[idx] = storedN;
      deltaSum += storedN - livingN;
      if (mineralized > 0.0005) {
        const baseF = env.baseFertility[idx];
        const curF = env.fertility[idx];
        if (baseF > 0.01 && curF > 0.005) {
          const maxF = Math.min(1.0, baseF * 1.45 + 0.14);
          const nextF = Math.min(maxF, curF + mineralized * 0.42);
          if (nextF > curF + 1e-5) {
            env.fertility[idx] = nextF;
            env.onCellFertilityRaised(idx);
          }
        }
      }
    }
  }
  return deltaSum;
}

function stepEdgeCell(
  env: WorldGridStepEnv,
  nCurr: Float32Array,
  nNext: Float32Array,
  phCurr: Float32Array,
  phNext: Float32Array,
  hCurr: Float32Array,
  hNext: Float32Array,
  kCurr: Float32Array,
  kNext: Float32Array,
  x: number,
  row: number,
  rowUp: number,
  rowDown: number,
  rowUp2: number,
  rowDown2: number,
  checkN: boolean,
  checkK: boolean,
  checkP: boolean,
  checkH: boolean,
  leniaLut: Float32Array,
  zeroGrowth: number,
  seasonWaterMult: number,
  mineralFactor: number,
  nDiffDt: number,
  nGrowDt: number,
  nGrowPosDt: number,
  nDecDt: number,
  hPenDt: number,
  ambWaterCapDt: number,
  phDiffDt: number,
  phDecDt: number,
  hDiffDt: number,
  hDecDt: number,
  kMinBaseDt: number,
  kDecBaseDt: number,
  kDiffBaseDt: number,
  phAdvDt: number,
  hAdvDt: number,
  kAdvDt: number,
  tempWave: number,
  outEdge: { mask: number; nSum: number },
): void {
  const terr = env.terrain;
  const waterProx = env.waterProximity;
  const cStatic = env.cellStatic;
  const xLeft = env.xLeftArr[x];
  const xRight = env.xRightArr[x];
  const xLeft2 = env.xLeft2Arr[x];
  const xRight2 = env.xRight2Arr[x];
  const idx = row + x;

  const idxN = rowUp + x;
  const idxS = rowDown + x;
  const idxW = row + xLeft;
  const idxE = row + xRight;
  const idxNW = rowUp + xLeft;
  const idxNE = rowUp + xRight;
  const idxSW = rowDown + xLeft;
  const idxSE = rowDown + xRight;

  const tCode = terr[idx];
  const cH = checkH ? hCurr[idx] : 0;
  const cP = checkP ? phCurr[idx] : 0;

  if (tCode === TERRAIN_ROCK) {
    nNext[idx] = 0;
    kNext[idx] = 0;
    hNext[idx] = 0;
    if (checkP && cP !== 0) {
      const pVal = cP * 0.88;
      const pClamped =
        Math.abs(pVal) > FIELD_SPARSE_FLUSH ? (pVal < -1 ? -1 : pVal > 1 ? 1 : pVal) : 0;
      phNext[idx] = pClamped;
      if (pClamped !== 0) outEdge.mask |= MASK_P;
    } else {
      phNext[idx] = 0;
    }
    return;
  }

  let kNextVal = 0;
  let mineralized = 0;
  let kCardSum = 0;
  const fx = env.flowX[idx];
  const fy = env.flowY[idx];
  if (checkK) {
    const cK = kCurr[idx];
    const kCardRaw = kCurr[idxN] + kCurr[idxS] + kCurr[idxW] + kCurr[idxE];
    kCardSum = kCardRaw;
    const kDiagRaw = kCurr[idxNW] + kCurr[idxNE] + kCurr[idxSW] + kCurr[idxSE];
    if (cK + kCardRaw + kDiagRaw > 0) {
      const kN = terr[idxN] === TERRAIN_ROCK ? cK : kCurr[idxN];
      const kS = terr[idxS] === TERRAIN_ROCK ? cK : kCurr[idxS];
      const kW = terr[idxW] === TERRAIN_ROCK ? cK : kCurr[idxW];
      const kE = terr[idxE] === TERRAIN_ROCK ? cK : kCurr[idxE];
      const kNW = terr[idxNW] === TERRAIN_ROCK ? cK : kCurr[idxNW];
      const kNE = terr[idxNE] === TERRAIN_ROCK ? cK : kCurr[idxNE];
      const kSW = terr[idxSW] === TERRAIN_ROCK ? cK : kCurr[idxSW];
      const kSE = terr[idxSE] === TERRAIN_ROCK ? cK : kCurr[idxSE];
      const uK = 0.20 * cK + 0.12 * (kN + kS + kW + kE) + 0.08 * (kNW + kNE + kSW + kSE);
      let advK = 0;
      if (fx !== 0 || fy !== 0) {
        advK = kAdvDt * (Math.abs(fx) * ((fx > 0 ? kW : kE) - cK) + Math.abs(fy) * ((fy > 0 ? kN : kS) - cK));
      }
      const rawTemp = env.baseTemp[idx] + tempWave;
      const localTemp = rawTemp < 0.04 ? 0.04 : rawTemp > 0.99 ? 0.99 : rawTemp;
      const tempDecompMult = 0.62 + 0.88 * localTemp;
      const kMinDt = kMinBaseDt * TERRAIN_CARCASS_MIN_MULT[tCode] * tempDecompMult;
      const kDecDt = kDecBaseDt * TERRAIN_CARCASS_DECAY_MULT[tCode] * tempDecompMult;
      const kDiffDt = kDiffBaseDt * TERRAIN_CARCASS_DIFF_MULT[tCode];
      mineralized = cK * kMinDt;
      const rawK = cK + kDiffDt * (uK - cK) + advK - mineralized - cK * kDecDt;
      kNextVal = rawK > FIELD_CARCASS_FLUSH ? (rawK < 1 ? rawK : 1) : 0;
      if (kNextVal > 0) outEdge.mask |= MASK_K;
    }
  }
  kNext[idx] = kNextVal;

  if (!checkN && mineralized === 0 && kCardSum === 0) {
    nNext[idx] = 0;
  } else {
    const s = idx << 3;
    const wp = waterProx[idx];
    let ambientPlant = env.cellBasePlant[idx];
    if (wp > 0) {
      const rawEffWater = wp * seasonWaterMult;
      const effWater = rawEffWater < 1 ? rawEffWater : 1;
      ambientPlant +=
        env.cellWaterSlope[idx] * effWater +
        (effWater > 0.24 ? env.cellWaterBonus[idx] * effWater : 0);
    }

    const cN = nCurr[idx];
    const uN =
      0.20 * cN +
      0.12 * (nCurr[idxN] + nCurr[idxS] + nCurr[idxW] + nCurr[idxE]) +
      0.08 * (nCurr[idxNW] + nCurr[idxNE] + nCurr[idxSW] + nCurr[idxSE]);

    const ringN =
      (nCurr[rowUp2 + x] +
        nCurr[rowDown2 + x] +
        nCurr[row + xLeft2] +
        nCurr[row + xRight2] +
        0.85 *
          (nCurr[rowUp2 + xLeft] +
            nCurr[rowUp2 + xRight] +
            nCurr[rowDown2 + xLeft] +
            nCurr[rowDown2 + xRight] +
            nCurr[rowUp + xLeft2] +
            nCurr[rowUp + xRight2] +
            nCurr[rowDown + xLeft2] +
            nCurr[rowDown + xRight2])) *
      (1.0 / 10.8);

    const growth =
      ringN > 1e-6
        ? leniaLut[((ringN >= 1 ? 1 : ringN) * LENIA_LUT_MAX_IDX + 0.5) | 0]
        : zeroGrowth;

    const cFert = cStatic[s + 7];
    const localCap = cStatic[s];
    const invCap = cStatic[s + 1];
    const rawHr = invCap > 0 ? 1.0 - cN * invCap : 0;
    const headRoom = rawHr > 0 ? rawHr : 0;
    const alleeRelief = uN > 0.016 ? (uN >= 0.16 ? 1.0 : (uN - 0.016) * 6.944444444444445) : 0;
    const livingFade = cFert > 0.015 ? (cN >= 0.14 ? 1.0 : cN * 7.142857142857143) : 1.0;
    const negDamp = cFert > 0.015 ? livingFade * (1.0 - 0.80 * alleeRelief) : 1.0;
    const gatedReaction =
      growth > 0
        ? growth * nGrowPosDt * cStatic[s + 2] * (0.35 + 0.65 * headRoom)
        : growth * nGrowDt * cStatic[s + 3] * negDamp;
    const runnerSpread =
      uN > 0.025 && cFert > 0.025
        ? (uN - 0.025) * 0.44 * nGrowPosDt * cStatic[s + 2] * headRoom
        : 0;
    const rhizomeRegrowth =
      cN < 0.24 ? (0.24 - cN) * cStatic[s + 5] * ambWaterCapDt : 0;
    const rawLivingN =
      cN +
      nDiffDt * (uN - cN) +
      gatedReaction +
      runnerSpread +
      rhizomeRegrowth +
      ambientPlant * ambWaterCapDt -
      nDecDt * cStatic[s + 4] * cN -
      hPenDt * cH * cN;
    const livingN = rawLivingN > 0 ? (rawLivingN < 1 ? rawLivingN : 1) : 0;
    const sporeBoost =
      kCardSum > 0 && cFert > 0.05
        ? kCardSum * 0.0045 * cFert * ambWaterCapDt * headRoom
        : 0;
    const rootMat = livingN >= 0.40 ? 1.0 : 0.12 + livingN * 2.2;
    const rawNextN =
      livingN + mineralized * mineralFactor * 0.55 * rootMat * (1.0 - 0.65 * livingN) + sporeBoost;
    const clampedNextN = rawNextN > 0 ? (rawNextN < 1 ? rawNextN : 1) : 0;
    const storedN = Math.fround(
      clampedNextN > 0 ? (clampedNextN < localCap ? clampedNextN : localCap) : 0,
    );
    nNext[idx] = storedN;
    if (storedN > 0) {
      outEdge.nSum += storedN;
      outEdge.mask |= MASK_N;
    }
    if (mineralized > 0.0005) {
      const baseF = env.baseFertility[idx];
      const curF = env.fertility[idx];
      if (baseF > 0.01 && curF > 0.005) {
        const maxF = Math.min(1.0, baseF * 1.45 + 0.14);
        const nextF = Math.min(maxF, curF + mineralized * 0.42);
        if (nextF > curF + 1e-5) {
          env.fertility[idx] = nextF;
          env.onCellFertilityRaised(idx);
        }
      }
    }
  }

  let pNextVal = 0;
  if (checkP) {
    const pN = phCurr[idxN];
    const pS = phCurr[idxS];
    const pW = phCurr[idxW];
    const pE = phCurr[idxE];
    const pNW = phCurr[idxNW];
    const pNE = phCurr[idxNE];
    const pSW = phCurr[idxSW];
    const pSE = phCurr[idxSE];
    const activeMag =
      Math.abs(cP) +
      Math.abs(pN) +
      Math.abs(pS) +
      Math.abs(pW) +
      Math.abs(pE) +
      Math.abs(pNW) +
      Math.abs(pNE) +
      Math.abs(pSW) +
      Math.abs(pSE);
    if (activeMag > 0) {
      const uP = 0.20 * cP + 0.12 * (pN + pS + pW + pE) + 0.08 * (pNW + pNE + pSW + pSE);
      let advP = 0;
      if (fx !== 0 || fy !== 0) {
        const upX = fx > 0 ? (terr[idxW] === TERRAIN_ROCK ? cP : pW) : (terr[idxE] === TERRAIN_ROCK ? cP : pE);
        const upY = fy > 0 ? (terr[idxN] === TERRAIN_ROCK ? cP : pN) : (terr[idxS] === TERRAIN_ROCK ? cP : pS);
        advP = phAdvDt * (Math.abs(fx) * (upX - cP) + Math.abs(fy) * (upY - cP));
      }
      const rawP = cP + phDiffDt * (uP - cP) + advP - phDecDt * cP;
      pNextVal =
        Math.abs(rawP) > FIELD_SPARSE_FLUSH ? (rawP < -1 ? -1 : rawP > 1 ? 1 : rawP) : 0;
      if (pNextVal !== 0) outEdge.mask |= MASK_P;
    }
  }
  phNext[idx] = pNextVal;

  let hNextVal = 0;
  if (checkH) {
    const hCard = hCurr[idxN] + hCurr[idxS] + hCurr[idxW] + hCurr[idxE];
    const hDiag = hCurr[idxNW] + hCurr[idxNE] + hCurr[idxSW] + hCurr[idxSE];
    if (cH + hCard + hDiag > 0) {
      const uH = 0.20 * cH + 0.12 * hCard + 0.08 * hDiag;
      let advH = 0;
      if (fx !== 0 || fy !== 0) {
        const upX = fx > 0 ? (terr[idxW] === TERRAIN_ROCK ? cH : hCurr[idxW]) : (terr[idxE] === TERRAIN_ROCK ? cH : hCurr[idxE]);
        const upY = fy > 0 ? (terr[idxN] === TERRAIN_ROCK ? cH : hCurr[idxN]) : (terr[idxS] === TERRAIN_ROCK ? cH : hCurr[idxS]);
        advH = hAdvDt * (Math.abs(fx) * (upX - cH) + Math.abs(fy) * (upY - cH));
      }
      const rawH = cH + hDiffDt * (uH - cH) + advH - hDecDt * cH;
      hNextVal = rawH > FIELD_SPARSE_FLUSH ? (rawH < 1 ? rawH : 1) : 0;
      if (hNextVal > 0) outEdge.mask |= MASK_H;
    }
  }
  hNext[idx] = hNextVal;
}

export function stepBorderBlockEdgeCells(
  env: WorldGridStepEnv,
  nCurr: Float32Array,
  nNext: Float32Array,
  phCurr: Float32Array,
  phNext: Float32Array,
  hCurr: Float32Array,
  hNext: Float32Array,
  kCurr: Float32Array,
  kNext: Float32Array,
  xStart: number,
  xEnd: number,
  yStart: number,
  yEnd: number,
  ixStart: number,
  ixEnd: number,
  iyStart: number,
  iyEnd: number,
  checkN: boolean,
  checkK: boolean,
  checkP: boolean,
  checkH: boolean,
  _toroidal: boolean,
  leniaLut: Float32Array,
  zeroGrowth: number,
  seasonWaterMult: number,
  mineralFactor: number,
  nDiffDt: number,
  nGrowDt: number,
  nGrowPosDt: number,
  nDecDt: number,
  hPenDt: number,
  ambWaterCapDt: number,
  phDiffDt: number,
  phDecDt: number,
  hDiffDt: number,
  hDecDt: number,
  kMinBaseDt: number,
  kDecBaseDt: number,
  kDiffBaseDt: number,
  phAdvDt: number,
  hAdvDt: number,
  kAdvDt: number,
  tempWave = 0,
): { mask: number; nSum: number } {
  const cols = env.cols;
  const rows = env.rows;
  const outEdge = env.edgeOutBuf;
  outEdge.mask = 0;
  outEdge.nSum = 0;
  const hasInterior = ixStart < ixEnd && iyStart < iyEnd;

  for (let y = yStart; y < yEnd; y++) {
    const yUp = y > 0 ? y - 1 : rows - 1;
    const yDown = y < rows - 1 ? y + 1 : 0;
    const yUp2 = y >= 2 ? y - 2 : ((y - 2 + rows * 2) % rows);
    const yDown2 = y < rows - 2 ? y + 2 : ((y + 2) % rows);
    const row = y * cols;
    const rowUp = yUp * cols;
    const rowDown = yDown * cols;
    const rowUp2 = yUp2 * cols;
    const rowDown2 = yDown2 * cols;

    if (hasInterior && y >= iyStart && y < iyEnd) {
      for (let x = xStart; x < ixStart; x++) {
        stepEdgeCell(
          env, nCurr, nNext, phCurr, phNext, hCurr, hNext, kCurr, kNext,
          x, row, rowUp, rowDown, rowUp2, rowDown2,
          checkN, checkK, checkP, checkH,
          leniaLut, zeroGrowth, seasonWaterMult, mineralFactor,
          nDiffDt, nGrowDt, nGrowPosDt, nDecDt, hPenDt, ambWaterCapDt,
          phDiffDt, phDecDt, hDiffDt, hDecDt, kMinBaseDt, kDecBaseDt, kDiffBaseDt,
          phAdvDt, hAdvDt, kAdvDt,
          tempWave,
          outEdge,
        );
      }
      for (let x = ixEnd; x < xEnd; x++) {
        stepEdgeCell(
          env, nCurr, nNext, phCurr, phNext, hCurr, hNext, kCurr, kNext,
          x, row, rowUp, rowDown, rowUp2, rowDown2,
          checkN, checkK, checkP, checkH,
          leniaLut, zeroGrowth, seasonWaterMult, mineralFactor,
          nDiffDt, nGrowDt, nGrowPosDt, nDecDt, hPenDt, ambWaterCapDt,
          phDiffDt, phDecDt, hDiffDt, hDecDt, kMinBaseDt, kDecBaseDt, kDiffBaseDt,
          phAdvDt, hAdvDt, kAdvDt,
          tempWave,
          outEdge,
        );
      }
    } else {
      for (let x = xStart; x < xEnd; x++) {
        stepEdgeCell(
          env, nCurr, nNext, phCurr, phNext, hCurr, hNext, kCurr, kNext,
          x, row, rowUp, rowDown, rowUp2, rowDown2,
          checkN, checkK, checkP, checkH,
          leniaLut, zeroGrowth, seasonWaterMult, mineralFactor,
          nDiffDt, nGrowDt, nGrowPosDt, nDecDt, hPenDt, ambWaterCapDt,
          phDiffDt, phDecDt, hDiffDt, hDecDt, kMinBaseDt, kDecBaseDt, kDiffBaseDt,
          phAdvDt, hAdvDt, kAdvDt,
          tempWave,
          outEdge,
        );
      }
    }
  }
  return outEdge;
}

function depositRingHelper(
  view: WorldGridInitView,
  channel: FieldChannel,
  worldX: number,
  worldY: number,
  outerRadius: number,
  innerRadius: number,
  strength: number,
): void {
  const arr = channel === 'nutrients' ? view.nutrients : channel === 'pheromones' ? view.pheromones : view.hazard;
  const cs = view.cellScale;
  const invCs = view.invCellScale;
  const mid = (outerRadius + innerRadius) * 0.5;
  const halfBand = Math.max(1.2, (outerRadius - innerRadius) * 0.5);

  if (cs === 1) {
    const rCeil = Math.ceil(outerRadius);
    const cx = Math.floor(worldX);
    const cy = Math.floor(worldY);
    for (let dy = -rCeil; dy <= rCeil; dy++) {
      for (let dx = -rCeil; dx <= rCeil; dx++) {
        const dist = Math.hypot(dx, dy);
        if (dist > outerRadius || dist < innerRadius * 0.35) continue;
        const idx = view.resolveIndex(cx + dx, cy + dy);
        if (idx < 0 || view.terrain[idx] === TERRAIN_ROCK) continue;
        const profile = Math.exp(-((dist - mid) * (dist - mid)) / (2 * halfBand * halfBand * 0.45));
        const nextVal = clamp01(arr[idx] + strength * profile);
        arr[idx] = nextVal;
        if (nextVal > 0) view.markWrittenCell(arr, idx);
      }
    }
    return;
  }

  const rCells = Math.ceil(outerRadius * invCs);
  const baseGx = Math.floor(worldX * invCs);
  const baseGy = Math.floor(worldY * invCs);
  for (let dy = -rCells; dy <= rCells; dy++) {
    const gy = baseGy + dy;
    const cellCy = (gy + 0.5) * cs;
    for (let dx = -rCells; dx <= rCells; dx++) {
      const gx = baseGx + dx;
      const cellCx = (gx + 0.5) * cs;
      const dist = Math.hypot(cellCx - worldX, cellCy - worldY);
      if (dist > outerRadius || dist < innerRadius * 0.35) continue;
      const idx = view.resolveIndex(gx, gy);
      if (idx < 0 || view.terrain[idx] === TERRAIN_ROCK) continue;
      const profile = Math.exp(-((dist - mid) * (dist - mid)) / (2 * halfBand * halfBand * 0.45));
      const nextVal = clamp01(arr[idx] + strength * profile);
      arr[idx] = nextVal;
      if (nextVal > 0) view.markWrittenCell(arr, idx);
    }
  }
}

export function initializePresetHelper(
  view: WorldGridInitView,
  preset: PresetId,
  seed: number,
  rng: SeededRNG,
  preserveBoundary = false,
): void {
  view.preset = preset;
  view.worldSeed = seed >>> 0;
  const presetDef = WORLD_PRESETS[preset];
  if (!preserveBoundary) {
    view.boundary = presetDef.boundary;
  }
  view.rebuildXStencils();
  view.internalTime = 0;
  view.disturbance = {
    kind: 'none',
    remainingTicks: 0,
    durationTicks: 0,
    intensity: 0,
    cooldownTicks: 650,
  };
  view.fertilityVisualDirty = false;

  view.nutrients.fill(0);
  view.nutrientsNext.fill(0);
  view.pheromones.fill(0);
  view.pheromonesNext.fill(0);
  view.hazard.fill(0);
  view.hazardNext.fill(0);
  view.carcass.fill(0);
  view.carcassNext.fill(0);
  view.fire.fill(0);
  view.fireNext.fill(0);
  view.activeFireCells = 0;
  view.blockMask.fill(0);
  view.nextDirtyMask.fill(0x0f);
  view.vents = [];
  view.nutrientPatches = [];
  const worldArea = view.width * view.height;
  view.carryingCapacity = computeCarryingCapacity(preset, worldArea);

  // Seamless periodic terrain + toroidal water-bank oasis map at field resolution
  const generated = generateSeamlessTerrain(view.cols, view.rows, seed, preset, worldArea);
  view.terrain.set(generated.terrain);
  view.waterProximity.set(generated.waterProximity);
  view.fertility.set(generated.baseFertility);
  view.baseFertility.set(generated.baseFertility);
  view.elevation.set(generated.elevation);
  view.baseTemp.set(generated.baseTemp);
  view.floraVariety.set(generated.floraVariety);
  view.grazedCooldown.fill(0);
  view.successionProgress.fill(0);
  view.biomeShifts = 0;
  view.wildfireCount = 0;
  for (let i = 0; i < view.cellCount; i++) {
    view.floraDefense[i] = computeBaseFloraDefense(view.terrain[i], view.floraVariety[i]);
  }
  const flow = computeTerrainFlowField(
    view.elevation,
    view.terrain,
    view.cols,
    view.rows,
    view.boundary,
  );
  view.flowX.set(flow.flowX);
  view.flowY.set(flow.flowY);
  view.bumpTerrainVersion();

  const refAreaScale = Math.max(0.25, worldArea / REFERENCE_AREA_CELLS);
  const lengthScale = Math.sqrt(refAreaScale);
  const radiusScale = 1.0 + 0.1 * Math.max(0, lengthScale - 1);

  const basePatches = preset === 'lenia_blooms' ? 14 : preset === 'balanced_oasis' ? 12 : 10;
  const patchCount = Math.min(140, Math.max(4, Math.round(basePatches * Math.pow(refAreaScale, 0.58))));
  for (let i = 0; i < patchCount; i++) {
    let px = rng.range(0, view.width);
    let py = rng.range(0, view.height);
    for (let attempt = 0; attempt < 8; attempt++) {
      const cx = rng.range(0, view.width);
      const cy = rng.range(0, view.height);
      const tc = view.getTerrainAt(cx, cy);
      if (tc === TERRAIN_FERTILE || tc === TERRAIN_REFUGE) {
        px = cx;
        py = cy;
        break;
      }
      if (tc !== TERRAIN_ROCK) {
        px = cx;
        py = cy;
      }
    }
    const ang = rng.range(-Math.PI, Math.PI);
    const speed = rng.range(0.025, 0.055);
    const radius = rng.range(10.5, 16.5) * radiusScale;
    const phase = (i / patchCount) * Math.PI * 2 + rng.range(-0.35, 0.35);
    const reserve = rng.range(0.66, 1.0);
    view.nutrientPatches.push({
      x: px,
      y: py,
      vx: Math.cos(ang) * speed,
      vy: Math.sin(ang) * speed,
      radius,
      maxReserve: 1.0,
      reserve,
      phase,
      cycleSpeed: rng.range(0.005, 0.011),
    });

    const initialPeak = rng.range(0.45, 0.88) * (0.52 + 0.48 * Math.max(0, Math.sin(phase)));
    if (initialPeak > 0.12) {
      if (preset === 'lenia_blooms' && i % 2 === 0) {
        depositRingHelper(view, 'nutrients', px, py, radius * 0.95, radius * 0.36, initialPeak);
      } else {
        view.deposit('nutrients', px, py, radius * 0.95, initialPeak);
      }
    }
  }

  // Seed natural multi-biome shoreline strips & initial fertile/refuge meadows while leaving barren corridors open
  const shoreStep = view.cellScale === 1 ? 2 : 1;
  const shoreAtten = view.cellScale === 1 ? 1.0 : 0.72;
  for (let y = shoreStep - 1; y < view.rows; y += shoreStep) {
    for (let x = shoreStep - 1; x < view.cols; x += shoreStep) {
      const idx = y * view.cols + x;
      const t = view.terrain[idx];
      const fv = view.floraVariety[idx];
      if (t === TERRAIN_FERTILE) {
        const meadowSignal = Math.sin(fv * Math.PI * 2.2 + x * 0.09) * 0.5 + 0.5;
        if (view.waterProximity[idx] > 0.18 || meadowSignal > 0.34) {
          const baseN = (0.09 + 0.24 * view.waterProximity[idx] + 0.12 * meadowSignal) * view.fertility[idx] * shoreAtten;
          view.nutrients[idx] = clamp01(view.nutrients[idx] + baseN);
        }
      } else if (t === TERRAIN_REFUGE && (view.waterProximity[idx] > 0.16 || fv > 0.42)) {
        const baseN = (0.07 + 0.18 * view.waterProximity[idx]) * view.fertility[idx] * shoreAtten;
        view.nutrients[idx] = clamp01(view.nutrients[idx] + baseN);
      } else if (t === TERRAIN_WATER && view.fertility[idx] > 0.24 && (x + y) % 3 === 0) {
        view.nutrients[idx] = clamp01(view.nutrients[idx] + 0.045 * view.fertility[idx]);
      }
    }
  }

  // Geothermal / toxic vents away from fertile hubs when possible (biotic-only pheromone channels; zero abiotic pheromone beacons)
  const baseHazardVents = preset === 'thermal_vents' ? 14 : preset === 'balanced_oasis' ? 6 : 4;
  const hazardVentCount = Math.min(128, Math.max(1, Math.round(baseHazardVents * lengthScale)));
  for (let i = 0; i < hazardVentCount; i++) {
    let vx = rng.range(0, view.width);
    let vy = rng.range(0, view.height);
    for (let attempt = 0; attempt < 6; attempt++) {
      const cx = rng.range(0, view.width);
      const cy = rng.range(0, view.height);
      if (view.getTerrainAt(cx, cy) !== TERRAIN_ROCK) {
        vx = cx;
        vy = cy;
        break;
      }
    }
    const radius = rng.range(4.0, preset === 'thermal_vents' ? 8.2 : 5.8) * (1.0 + 0.08 * Math.max(0, lengthScale - 1));
    const strength = rng.range(0.45, 0.95);
    view.vents.push({
      x: vx,
      y: vy,
      radius,
      strength,
      phase: rng.range(0, Math.PI * 2),
      speed: rng.range(0.05, 0.12),
      channel: 'hazard',
    });
    view.deposit('hazard', vx, vy, radius, strength * 0.55);
  }
  view.rebuildTerrainCaches();
  view.syncActivityMasksFromBuffers();
}

export interface WildfireStepResult {
  activeFireCells: number;
  burnedAny: boolean;
  biomeShifts: number;
  terrainChanged: boolean;
}

const FIRE_FLUSH = 0.015;
const FIRE_NBR_DX = [-1, 0, 1, -1, 1, -1, 0, 1];
const FIRE_NBR_DY = [-1, -1, -1, 0, 0, 1, 1, 1];
const FIRE_NBR_W = [0.65, 1.0, 0.65, 1.0, 1.0, 0.65, 1.0, 0.65];

/**
 * Advances sparse fuel-driven cellular wildfires over toroidal terrain with water/rock/ash firebreaks,
 * wind-coupled spread, canopy opening (TERRAIN_REFUGE -> TERRAIN_FERTILE), and ash soil enrichment.
 */
export function stepWildfireGridHelper(
  fireCurr: Float32Array,
  fireNext: Float32Array,
  cols: number,
  rows: number,
  stepDt: number,
  terrain: Uint8Array,
  nutrients: Float32Array,
  waterProximity: Float32Array,
  fertility: Float32Array,
  baseFertility: Float32Array,
  floraDefense: Float32Array,
  successionProgress: Int8Array,
  flowX: Float32Array,
  flowY: Float32Array,
  xLeftArr: Int32Array,
  xRightArr: Int32Array,
  onBurnNutrient: (idx: number) => void,
  onSoilStaticChanged: (idx: number, openedCanopy: boolean) => void,
): WildfireStepResult {
  fireNext.fill(0);
  let nextActiveFireCells = 0;
  let burnedAny = false;
  let biomeShifts = 0;
  let terrainChanged = false;

  for (let y = 0; y < rows; y++) {
    const rOff = y * cols;
    const yU = y > 0 ? y - 1 : rows - 1;
    const yD = y + 1 < rows ? y + 1 : 0;
    for (let x = 0; x < cols; x++) {
      const idx = rOff + x;
      const cF = fireCurr[idx];
      if (cF <= FIRE_FLUSH) continue;

      const t = terrain[idx];
      if (t === TERRAIN_WATER || t === TERRAIN_ROCK) continue;

      const cN = nutrients[idx];
      const wp = waterProximity[idx];
      let burn = 0;
      if (cN > 0.02) {
        burn = Math.min(cN, (0.022 + 0.032 * cF) * stepDt);
        const nextN = Math.fround(Math.max(0, cN - burn));
        if (nextN !== cN) {
          nutrients[idx] = nextN;
          onBurnNutrient(idx);
          burnedAny = true;
        }
        const bf = baseFertility[idx];
        let soilDirty = false;
        if (bf > 0.01 && fertility[idx] > 0.005) {
          const maxAshF = Math.min(1.0, bf * 1.45 + 0.14);
          const nextF = Math.min(maxAshF, fertility[idx] + burn * 0.65);
          if (nextF > fertility[idx] + 1e-5) {
            fertility[idx] = nextF;
            soilDirty = true;
          }
        }
        const nextDef = Math.max(0.06, floraDefense[idx] * (1.0 - 0.35 * cF * stepDt));
        if (nextDef < floraDefense[idx] - 1e-5) {
          floraDefense[idx] = nextDef;
          soilDirty = true;
        }
        let openedCanopy = false;
        if (t === TERRAIN_REFUGE && cF > 0.36 && burn > 0.008) {
          terrain[idx] = TERRAIN_FERTILE;
          successionProgress[idx] = 0;
          biomeShifts++;
          terrainChanged = true;
          openedCanopy = true;
          soilDirty = true;
        }
        if (soilDirty) {
          onSoilStaticChanged(idx, openedCanopy);
        }
      }

      const postN = nutrients[idx];
      const fuelSupport = clamp01((postN - 0.02) / 0.24);
      const damp = 1.0 - 0.55 * wp;
      const dryPenalty = postN < 0.04 ? 0.14 : 0;
      const rawRet =
        cF * (0.88 + 0.10 * fuelSupport * damp) - (0.032 + 0.10 * wp + dryPenalty) * stepDt;
      const selfNext = rawRet > FIRE_FLUSH ? (rawRet < 1 ? rawRet : 1) : 0;
      if (selfNext > 0 && selfNext > fireNext[idx]) {
        if (fireNext[idx] <= FIRE_FLUSH) nextActiveFireCells++;
        fireNext[idx] = selfNext;
      }

      if (cF < 0.24) continue;
      const fx = flowX[idx];
      const fy = flowY[idx];
      const xL = xLeftArr[x];
      const xR = xRightArr[x];

      for (let d = 0; d < 8; d++) {
        const dx = FIRE_NBR_DX[d];
        const dy = FIRE_NBR_DY[d];
        const nx = dx === 0 ? x : dx < 0 ? xL : xR;
        const ny = dy === 0 ? y : dy < 0 ? yU : yD;
        const nIdx = ny * cols + nx;
        const nt = terrain[nIdx];
        if (nt === TERRAIN_WATER || nt === TERRAIN_ROCK) continue;
        const nN = nutrients[nIdx];
        if (nN <= 0.08) continue;
        const nWp = waterProximity[nIdx];
        if (nWp > 0.62) continue;
        const windBoost = clamp(1.0 + (fx * dx + fy * dy) * 0.65, 0.55, 1.55);
        const fuelFactor = clamp01((nN - 0.06) / 0.30);
        const canopyMult = nt === TERRAIN_REFUGE ? 1.24 : 1.0;
        const heat = cF * FIRE_NBR_W[d] * (0.42 + 0.58 * fuelFactor) * (1.0 - 0.72 * nWp) * windBoost * canopyMult;
        if (heat >= 0.22) {
          const ign = heat * 0.88;
          const clampedIgn = ign > 0.96 ? 0.96 : ign;
          if (clampedIgn > fireNext[nIdx] && clampedIgn > FIRE_FLUSH) {
            if (fireNext[nIdx] <= FIRE_FLUSH) nextActiveFireCells++;
            fireNext[nIdx] = clampedIgn;
          }
        }
      }
    }
  }

  return { activeFireCells: nextActiveFireCells, burnedAny, biomeShifts, terrainChanged };
}

export function computeGridStatsHelper(
  cols: number,
  rows: number,
  cellCount: number,
  cellArea: number,
  patchCols: number,
  patchRows: number,
  fieldVersion: number,
  terrainVersion: number,
  internalTime: number,
  biomeShifts: number,
  wildfireCount: number,
  activeFireCells: number,
  nutrientPatchesLen: number,
  disturbance: DisturbanceState,
  nutrients: Float32Array,
  pheromones: Float32Array,
  hazard: Float32Array,
  carcass: Float32Array,
  terrain: Uint8Array,
  fertility: Float32Array,
  floraDefense: Float32Array,
  floraVariety: Float32Array,
  baseTemp: Float32Array,
  fire: Float32Array,
  entropyBins: Uint32Array,
  floraBiomeBins: Uint32Array,
  patchActiveCounts: Uint16Array,
  patchVisited: Uint8Array,
  patchQueue: Int32Array,
  statsState: WorldGridStatsState,
): GridStats {
  if (
    statsState.cachedStats !== null &&
    statsState.cachedStatsFieldVer === fieldVersion &&
    statsState.cachedStatsTerrainVer === terrainVersion &&
    statsState.cachedStatsInternalTime === internalTime &&
    statsState.cachedStatsPatchLen === nutrientPatchesLen &&
    statsState.cachedStatsDistKind === disturbance.kind &&
    statsState.cachedStatsDistInt === disturbance.intensity &&
    statsState.cachedStatsWildfireCount === wildfireCount &&
    statsState.cachedStatsActiveFireCells === activeFireCells
  ) {
    return {
      ...statsState.cachedStats,
      disturbance: { ...statsState.cachedStats.disturbance },
    };
  }
  const seasonState = computeSeasonState(internalTime);
  const circadianState = computeCircadianState(internalTime);
  const tempWave = 0.06 * seasonState.wave + 0.04 * (circadianState.daylight - 0.5);
  const distTempBoost =
    disturbance.intensity > 0
      ? disturbance.kind === 'wildfire'
        ? 0.14 * disturbance.intensity
        : disturbance.kind === 'heatwave'
          ? 0.16 * disturbance.intensity
          : disturbance.kind === 'drought'
            ? 0.05 * disturbance.intensity
            : 0
      : 0;
  let sumNutrients = 0;
  let sumPheromones = 0;
  let sumHazard = 0;
  let sumCarcass = 0;
  let sumFertility = 0;
  let sumFloraDefense = 0;
  let sumTemp = 0;
  let activeCells = 0;
  let habitableCells = 0;
  let habitableFloraCells = 0;
  entropyBins.fill(0);
  floraBiomeBins.fill(0);
  const binCount = entropyBins.length;
  patchActiveCounts.fill(0);

  for (let y = 0; y < rows; y++) {
    const rOff = y * cols;
    const pyOff = (y >> 3) * patchCols;
    for (let x = 0; x < cols; x++) {
      const i = rOff + x;
      const n = nutrients[i];
      const hz = hazard[i];
      sumNutrients += n;
      sumPheromones += Math.abs(pheromones[i]);
      sumHazard += hz;
      sumCarcass += carcass[i];
      const localT = baseTemp[i] + tempWave + 0.24 * hz + 0.38 * fire[i] + distTempBoost * 0.12;
      sumTemp += localT < 0.04 ? 0.04 : localT > 0.99 ? 0.99 : localT;
      if (n > 0.05) activeCells++;
      if (terrain[i] !== TERRAIN_ROCK) {
        habitableCells++;
        sumFertility += fertility[i];
        sumFloraDefense += floraDefense[i];
        if (n >= 0.06) {
          habitableFloraCells++;
          patchActiveCounts[pyOff + (x >> 3)]++;
          const fvBand = Math.min(3, Math.max(0, (floraVariety[i] * 4) | 0));
          floraBiomeBins[fvBand]++;
        }
      }
      const b = n <= 0 ? 0 : n >= 1 ? binCount - 1 : Math.min(binCount - 1, (n * binCount) | 0);
      entropyBins[b]++;
    }
  }

  let floraPatchCount = 0;
  patchVisited.fill(0);
  const totalP = patchCols * patchRows;
  for (let pIdx = 0; pIdx < totalP; pIdx++) {
    if (patchActiveCounts[pIdx] < 4 || patchVisited[pIdx]) continue;
    floraPatchCount++;
    patchVisited[pIdx] = 1;
    let head = 0;
    let tail = 0;
    patchQueue[tail++] = pIdx;
    while (head < tail) {
      const cur = patchQueue[head++];
      const cy = (cur / patchCols) | 0;
      const cx = cur - cy * patchCols;
      for (let d = 0; d < 4; d++) {
        const nx = (cx + (d === 0 ? -1 : d === 1 ? 1 : 0) + patchCols) % patchCols;
        const ny = (cy + (d === 2 ? -1 : d === 3 ? 1 : 0) + patchRows) % patchRows;
        const nIdx = ny * patchCols + nx;
        if (!patchVisited[nIdx] && patchActiveCounts[nIdx] >= 4) {
          patchVisited[nIdx] = 1;
          patchQueue[tail++] = nIdx;
        }
      }
    }
  }

  let entropy = 0;
  const invN = 1.0 / cellCount;
  const logMax = Math.log2(binCount);
  for (let b = 0; b < binCount; b++) {
    if (entropyBins[b] === 0) continue;
    const p = entropyBins[b] * invN;
    entropy -= p * Math.log2(p);
  }

  let floraBiomeRichness = 0;
  if (habitableFloraCells > 0) {
    const invFlora = 1.0 / habitableFloraCells;
    const logFloraMax = Math.log2(4);
    let floraH = 0;
    for (let b = 0; b < 4; b++) {
      if (floraBiomeBins[b] === 0) continue;
      const p = floraBiomeBins[b] * invFlora;
      floraH -= p * Math.log2(p);
    }
    floraBiomeRichness = clamp01(floraH / logFloraMax);
  }

  const area = cellArea;

  const result: GridStats = {
    totalNutrients: sumNutrients * area,
    meanNutrients: sumNutrients * invN,
    totalPheromones: sumPheromones * area,
    meanPheromones: sumPheromones * invN,
    totalHazard: sumHazard * area,
    meanHazard: sumHazard * invN,
    totalCarcass: sumCarcass * area,
    activeNutrientRatio: activeCells * invN,
    habitableFloraCoverage: habitableCells > 0 ? habitableFloraCells / habitableCells : 0,
    floraBiomeRichness,
    floraPatchCount,
    spatialEntropy: logMax > 0 ? clamp01(entropy / logMax) : 0,
    meanCarcass: sumCarcass * invN,
    seasonPhase: seasonState.phase,
    season: seasonState.season,
    seasonGrowthMult: seasonState.growthMult,
    seasonWaterMult: seasonState.waterRadiusMult,
    daylight: circadianState.daylight,
    circadianPhase: circadianState.label,
    meanFertility: habitableCells > 0 ? sumFertility / habitableCells : 0,
    meanFloraDefense: habitableCells > 0 ? sumFloraDefense / habitableCells : 0,
    meanTemperature: sumTemp * invN,
    biomeShifts,
    wildfireCount,
    activeFireCells,
    disturbance: { ...disturbance },
  };
  statsState.cachedStats = result;
  statsState.cachedStatsFieldVer = fieldVersion;
  statsState.cachedStatsTerrainVer = terrainVersion;
  statsState.cachedStatsInternalTime = internalTime;
  statsState.cachedStatsPatchLen = nutrientPatchesLen;
  statsState.cachedStatsDistKind = disturbance.kind;
  statsState.cachedStatsDistInt = disturbance.intensity;
  statsState.cachedStatsWildfireCount = wildfireCount;
  statsState.cachedStatsActiveFireCells = activeFireCells;
  return {
    ...result,
    disturbance: { ...result.disturbance },
  };
}

export function packFieldRGBAHelper(
  cellCount: number,
  nutrients: Float32Array,
  pheromones: Float32Array,
  hazard: Float32Array,
  carcass: Float32Array,
  target: Uint8Array,
): void {
  if (IS_LITTLE_ENDIAN && target.byteOffset % 4 === 0 && target.byteLength >= cellCount * 4) {
    const u32 = new Uint32Array(target.buffer, target.byteOffset, cellCount);
    for (let i = 0; i < cellCount; i++) {
      const nv = nutrients[i];
      const pv = pheromones[i];
      const hv = hazard[i];
      const kv = carcass[i];
      const r = nv > 0 ? (nv < 1 ? (nv * 255 + 0.5) | 0 : 255) : 0;
      const g = pv === 0 ? 128 : pv <= -1 ? 0 : pv >= 1 ? 255 : Math.min(255, Math.max(0, (128 + pv * 127 + 0.5) | 0));
      const b = hv > 0 ? (hv < 1 ? (hv * 255 + 0.5) | 0 : 255) : 0;
      const a = kv > 0 ? (kv < 1 ? (kv * 255 + 0.5) | 0 : 255) : 0;
      u32[i] = r | (g << 8) | (b << 16) | (a << 24);
    }
    return;
  }

  for (let i = 0; i < cellCount; i++) {
    const o = i * 4;
    const pv = clamp(pheromones[i], -1, 1);
    target[o] = (clamp01(nutrients[i]) * 255 + 0.5) | 0;
    target[o + 1] = pv === 0 ? 128 : Math.min(255, Math.max(0, (128 + pv * 127 + 0.5) | 0));
    target[o + 2] = (clamp01(hazard[i]) * 255 + 0.5) | 0;
    target[o + 3] = (clamp01(carcass[i]) * 255 + 0.5) | 0;
  }
}

export function packTerrainRGBAHelper(
  cellCount: number,
  terrain: Uint8Array,
  waterProximity: Float32Array,
  fertility: Float32Array,
  floraVariety: Float32Array,
  target: Uint8Array,
): void {
  if (IS_LITTLE_ENDIAN && target.byteOffset % 4 === 0 && target.byteLength >= cellCount * 4) {
    const u32 = new Uint32Array(target.buffer, target.byteOffset, cellCount);
    for (let i = 0; i < cellCount; i++) {
      const t = terrain[i];
      const r = (t > 0 ? (t < 4 ? t : 4) : 0) * 51;
      const wv = waterProximity[i];
      const fv = fertility[i];
      const fl = floraVariety[i];
      const g = wv > 0 ? (wv < 1 ? (wv * 255 + 0.5) | 0 : 255) : 0;
      const b = fv > 0 ? (fv < 1 ? (fv * 255 + 0.5) | 0 : 255) : 0;
      const a = fl > 0 ? (fl < 1 ? (fl * 255 + 0.5) | 0 : 255) : 0;
      u32[i] = r | (g << 8) | (b << 16) | (a << 24);
    }
    return;
  }

  for (let i = 0; i < cellCount; i++) {
    const o = i * 4;
    const t = terrain[i];
    target[o] = Math.min(4, Math.max(0, t)) * 51;
    target[o + 1] = (clamp01(waterProximity[i]) * 255 + 0.5) | 0;
    target[o + 2] = (clamp01(fertility[i]) * 255 + 0.5) | 0;
    target[o + 3] = (clamp01(floraVariety[i]) * 255 + 0.5) | 0;
  }
}

/** Packs [normalizedTemperature, activeFireIntensity, 0, 255] into RGBA8 bytes for thermal/fire overlay upload. */
export function packAuxRGBAHelper(
  cols: number,
  rows: number,
  cellScale: number,
  baseTemp: Float32Array,
  hazard: Float32Array,
  fire: Float32Array,
  tempWave: number,
  distKind: DisturbanceKind,
  distInt: number,
  distCenterX: number | undefined,
  distCenterY: number | undefined,
  distRadius: number | undefined,
  target: Uint8Array,
): void {
  const cellCount = cols * rows;
  const dBoostScale =
    distInt > 0
      ? distKind === 'heatwave'
        ? 0.16
        : distKind === 'wildfire'
          ? 0.14
          : distKind === 'drought'
            ? 0.05
            : 0
      : 0;
  const hasLocalizedZone =
    dBoostScale > 0 &&
    distRadius !== undefined &&
    Number.isFinite(distRadius) &&
    distRadius > 0 &&
    distCenterX !== undefined &&
    Number.isFinite(distCenterX) &&
    distCenterY !== undefined &&
    Number.isFinite(distCenterY);

  const useU32 = IS_LITTLE_ENDIAN && target.byteOffset % 4 === 0 && target.byteLength >= cellCount * 4;
  const u32 = useU32 ? new Uint32Array(target.buffer, target.byteOffset, cellCount) : null;

  if (!hasLocalizedZone) {
    const globalHeat = dBoostScale * distInt;
    if (u32) {
      for (let i = 0; i < cellCount; i++) {
        const f = fire[i];
        const rawT = baseTemp[i] + tempWave + 0.24 * hazard[i] + 0.38 * f + globalHeat;
        const tClamped = rawT < 0.04 ? 0.04 : rawT > 0.99 ? 0.99 : rawT;
        const r = (tClamped * 255 + 0.5) | 0;
        const g = f > 0 ? (f < 1 ? (f * 255 + 0.5) | 0 : 255) : 0;
        u32[i] = r | (g << 8) | (255 << 24);
      }
      return;
    }
    for (let i = 0; i < cellCount; i++) {
      const o = i * 4;
      const f = fire[i];
      const rawT = baseTemp[i] + tempWave + 0.24 * hazard[i] + 0.38 * f + globalHeat;
      const tClamped = rawT < 0.04 ? 0.04 : rawT > 0.99 ? 0.99 : rawT;
      target[o] = (tClamped * 255 + 0.5) | 0;
      target[o + 1] = f > 0 ? (f < 1 ? (f * 255 + 0.5) | 0 : 255) : 0;
      target[o + 2] = 0;
      target[o + 3] = 255;
    }
    return;
  }

  const invCs = 1.0 / Math.max(1e-6, cellScale);
  const cx = distCenterX! * invCs;
  const cy = distCenterY! * invCs;
  const rad = distRadius! * invCs;
  const radSq = rad * rad;
  const halfCols = cols * 0.5;
  const halfRows = rows * 0.5;
  const peakBoost = dBoostScale * distInt;

  for (let y = 0; y < rows; y++) {
    let dy = y + 0.5 - cy;
    if (dy > halfRows) dy -= rows;
    else if (dy < -halfRows) dy += rows;
    const dySq = dy * dy;
    const rowOff = y * cols;
    const rowActive = dySq < radSq;

    for (let x = 0; x < cols; x++) {
      const i = rowOff + x;
      let dBoost = 0;
      if (rowActive) {
        let dx = x + 0.5 - cx;
        if (dx > halfCols) dx -= cols;
        else if (dx < -halfCols) dx += cols;
        const dSq = dx * dx + dySq;
        if (dSq < radSq) {
          const t = 1.0 - Math.sqrt(dSq) / rad;
          dBoost = peakBoost * t * t * (3.0 - 2.0 * t);
        }
      }
      const f = fire[i];
      const rawT = baseTemp[i] + tempWave + 0.24 * hazard[i] + 0.38 * f + dBoost;
      const tClamped = rawT < 0.04 ? 0.04 : rawT > 0.99 ? 0.99 : rawT;
      const r = (tClamped * 255 + 0.5) | 0;
      const g = f > 0 ? (f < 1 ? (f * 255 + 0.5) | 0 : 255) : 0;
      if (u32) {
        u32[i] = r | (g << 8) | (255 << 24);
      } else {
        const o = i * 4;
        target[o] = r;
        target[o + 1] = g;
        target[o + 2] = 0;
        target[o + 3] = 255;
      }
    }
  }
}

export function importGridBuffersHelper(
  view: WorldGridInitView,
  buffers: {
    nutrients: ArrayLike<number>;
    pheromones: ArrayLike<number>;
    hazard: ArrayLike<number>;
    fertility: ArrayLike<number>;
    carcass?: ArrayLike<number>;
    terrain?: ArrayLike<number>;
    floraDefense?: ArrayLike<number>;
    floraVariety?: ArrayLike<number>;
    fire?: ArrayLike<number>;
    grazedCooldown?: ArrayLike<number>;
    successionProgress?: ArrayLike<number>;
  },
): void {
  if (
    buffers.nutrients.length !== view.cellCount ||
    buffers.pheromones.length !== view.cellCount ||
    buffers.hazard.length !== view.cellCount ||
    buffers.fertility.length !== view.cellCount ||
    (buffers.carcass !== undefined && buffers.carcass.length !== view.cellCount) ||
    (buffers.terrain !== undefined && buffers.terrain.length !== view.cellCount) ||
    (buffers.floraDefense !== undefined && buffers.floraDefense.length !== view.cellCount) ||
    (buffers.floraVariety !== undefined && buffers.floraVariety.length !== view.cellCount) ||
    (buffers.fire !== undefined && buffers.fire.length !== view.cellCount) ||
    (buffers.grazedCooldown !== undefined && buffers.grazedCooldown.length !== view.cellCount) ||
    (buffers.successionProgress !== undefined && buffers.successionProgress.length !== view.cellCount)
  ) {
    throw new Error('WorldSnapshot buffer dimensions do not match grid cellCount.');
  }
  let importedFireCells = 0;
  for (let i = 0; i < view.cellCount; i++) {
    if (buffers.terrain) {
      const rawT = Math.round(buffers.terrain[i]);
      view.terrain[i] = Number.isFinite(rawT) && rawT >= 0 && rawT <= 4 ? rawT : TERRAIN_BARREN;
    }
    const isRock = view.terrain[i] === TERRAIN_ROCK;
    view.nutrients[i] = isRock ? 0 : clamp01(buffers.nutrients[i]);
    const rawP = buffers.pheromones[i];
    view.pheromones[i] = Number.isFinite(rawP) ? (rawP < -1 ? -1 : rawP > 1 ? 1 : rawP) : 0;
    view.hazard[i] = isRock ? 0 : clamp01(buffers.hazard[i]);
    view.fertility[i] = clamp01(buffers.fertility[i]);
    view.carcass[i] = isRock || !buffers.carcass ? 0 : clamp01(buffers.carcass[i]);
    const fVal =
      isRock || view.terrain[i] === TERRAIN_WATER || !buffers.fire ? 0 : clamp01(buffers.fire[i]);
    const cleanFire = fVal > FIRE_FLUSH ? fVal : 0;
    view.fire[i] = cleanFire;
    if (cleanFire > 0) importedFireCells++;
    view.grazedCooldown[i] =
      !isRock && buffers.grazedCooldown
        ? Math.min(255, Math.max(0, Math.round(buffers.grazedCooldown[i])))
        : 0;
    view.successionProgress[i] =
      !isRock && buffers.successionProgress
        ? Math.min(100, Math.max(-100, Math.round(buffers.successionProgress[i])))
        : 0;
  }
  view.fireNext.fill(0);
  view.activeFireCells = importedFireCells;
  const generated = generateSeamlessTerrain(
    view.cols,
    view.rows,
    view.worldSeed,
    view.preset,
    view.width * view.height,
    true,
  );
  view.elevation.set(generated.elevation);
  if (buffers.terrain) {
    const genBaseF = generated.baseFertility;
    for (let i = 0; i < view.cellCount; i++) {
      if (view.terrain[i] === TERRAIN_ROCK || view.fertility[i] <= 0.005) {
        view.baseFertility[i] = 0;
      } else if (genBaseF[i] <= 0.01) {
        view.baseFertility[i] = view.fertility[i];
      } else {
        view.baseFertility[i] = genBaseF[i];
      }
    }
    const oasisDist = Math.max(14, Math.min(22, Math.round(Math.min(view.cols, view.rows) * 0.045)));
    view.waterProximity = computeWaterProximityToroidal(view.terrain, view.cols, view.rows, oasisDist);
    if (buffers.floraVariety) {
      for (let i = 0; i < view.cellCount; i++) {
        view.floraVariety[i] = clamp01(buffers.floraVariety[i]);
      }
    } else {
      const safeWorldArea = Math.max(1, view.width * view.height);
      const freqScale = Math.min(
        4.5,
        Math.max(0.85, Math.pow(safeWorldArea / Math.max(1, REFERENCE_AREA_CELLS), 0.35)),
      );
      view.floraVariety = computeFloraVarietyMap(
        view.terrain,
        view.waterProximity,
        view.baseFertility,
        view.cols,
        view.rows,
        view.worldSeed,
        freqScale,
      );
    }
  } else {
    view.baseFertility.set(view.fertility);
    if (buffers.floraVariety) {
      for (let i = 0; i < view.cellCount; i++) {
        view.floraVariety[i] = clamp01(buffers.floraVariety[i]);
      }
    } else {
      view.floraVariety.fill(0.45);
    }
  }
  view.baseTemp.set(computeBaseTempMap(view.terrain, view.elevation, view.cols, view.rows));
  for (let i = 0; i < view.cellCount; i++) {
    if (view.terrain[i] === TERRAIN_ROCK) {
      view.floraDefense[i] = 0;
    } else if (buffers.floraDefense) {
      view.floraDefense[i] = clamp01(buffers.floraDefense[i]);
    } else {
      view.floraDefense[i] = computeBaseFloraDefense(view.terrain[i], view.floraVariety[i]);
    }
  }
  const flow = computeTerrainFlowField(
    view.elevation,
    view.terrain,
    view.cols,
    view.rows,
    view.boundary,
  );
  view.flowX.set(flow.flowX);
  view.flowY.set(flow.flowY);
  view.fertilityVisualDirty = false;
  view.bumpTerrainVersion();
  view.rebuildTerrainCaches();
  view.syncActivityMasksFromBuffers();
  view.nextDirtyMask.fill(0x0f);
}
