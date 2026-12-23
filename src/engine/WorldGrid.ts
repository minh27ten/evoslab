import { clamp, clamp01, finiteOr, wrapPositive } from './mathUtils.ts';
import {
  MAX_CELL_SCALE,
  REFERENCE_AREA_CELLS,
  cloneFieldParams,
  computeCarryingCapacity,
  resolveDefaultCellScale,
} from './presets.ts';
import {
  TERRAIN_BARREN,
  TERRAIN_FERTILE,
  TERRAIN_NAMES,
  TERRAIN_REFUGE,
  TERRAIN_ROCK,
  TERRAIN_WATER,
  computeBaseTempMap,
  computeCellBaseTemp,
  computeCircadianState,
  computeFloraVarietyMap,
  computeSeasonState,
  computeTerrainFlowField,
  hasTerrainLineOfSight,
  raycastTerrainRock,
} from './Terrain.ts';
import { SeededRNG, deriveSubSeed } from './prng.ts';
import {
  LENIA_LUT_MAX_IDX,
  LENIA_LUT_SIZE,
  MASK_H,
  MASK_K,
  MASK_N,
  MASK_P,
  type WorldGridInitView,
  type WorldGridStatsState,
  type WorldGridStepEnv,
  applyCarcassFeedbackBlockInterior,
  computeBaseFloraDefense,
  computeGridStatsHelper,
  importGridBuffersHelper,
  initializePresetHelper,
  packAuxRGBAHelper,
  packFieldRGBAHelper,
  packTerrainRGBAHelper,
  stepBorderBlockEdgeCells,
  stepCarcassBlockInterior,
  stepDisturbanceHelper,
  stepHazardBlockInterior,
  stepNutrientBlockInterior,
  stepPheromoneBlockInterior,
  stepWildfireGridHelper,
} from './WorldGridStepHelpers.ts';
import type {
  BoundaryMode,
  CellProbe,
  DisturbanceState,
  FieldChannel,
  FieldParams,
  GridStats,
  NutrientPatch,
  PresetId,
  TerrainCode,
  ThermalVent,
  WorldConfig,
} from './types.ts';

export { computeBaseFloraDefense };

let nextTerrainRevision = 1;
let nextFieldRevision = 1;

const TERRAIN_GROWTH_MULT = new Float64Array([0.24, 0.0, 1.34, 0.22, 0.98]);
const TERRAIN_DECAY_MULT = new Float64Array([1.30, 1.0, 0.68, 2.05, 0.78]);
const TERRAIN_LOCAL_CAP = new Float64Array([0.28, 0.0, 0.56, 0.24, 0.48]);
const TERRAIN_BASE_PLANT = new Float64Array([0.00022, 0.0, 0.00110, 0.00004, 0.00062]);
const TERRAIN_WATER_PLANT = new Float64Array([0.0, 0.0, 0.00175, 0.00020, 0.00115]);
const GRAZED_COOLDOWN_TICKS = 20;

/**
 * Headless 2D continuous field grid inspired by Lenia / Flow-Lenia.
 * Uses pre-allocated Float32Array double buffers to guarantee zero GC during stepping.
 */
export class WorldGrid {
  readonly width: number;
  readonly height: number;
  readonly cellScale: number;
  readonly invCellScale: number;
  readonly cellArea: number;
  readonly invCellArea: number;
  readonly cols: number;
  readonly rows: number;
  readonly cellCount: number;

  boundary: BoundaryMode;
  preset: PresetId;
  fieldParams: FieldParams;

  nutrients: Float32Array;
  private nutrientsNext: Float32Array;
  pheromones: Float32Array;
  private pheromonesNext: Float32Array;
  hazard: Float32Array;
  private hazardNext: Float32Array;
  carcass: Float32Array;
  private carcassNext: Float32Array;
  fire: Float32Array;
  private fireNext: Float32Array;
  activeFireCells = 0;
  private wildfireIgnitedForCurrentEvent = false;
  fertility: Float32Array;
  baseFertility: Float32Array;
  elevation: Float32Array;
  baseTemp: Float32Array;
  flowX: Float32Array;
  flowY: Float32Array;
  terrain: Uint8Array;
  waterProximity: Float32Array;
  floraVariety: Float32Array;
  floraDefense: Float32Array;
  terrainVersion = nextTerrainRevision++;
  fieldVersion = nextFieldRevision++;
  biomeShifts = 0;
  wildfireCount = 0;

  vents: ThermalVent[] = [];
  nutrientPatches: NutrientPatch[] = [];
  carryingCapacity = 0.14;
  internalTime = 0;
  disturbance: DisturbanceState = {
    kind: 'none',
    remainingTicks: 0,
    durationTicks: 0,
    intensity: 0,
    cooldownTicks: 650,
  };
  private worldSeed = 1;
  private fertilityVisualDirty = false;
  private lastCachedWaterMult = 1.0;
  private readonly patchFlowTmp = { x: 0, y: 0 };
  private readonly seasonScratch = computeSeasonState(0);
  private readonly ambientSeasonScratch = computeSeasonState(0);
  private readonly circadianScratch = computeCircadianState(0);
  private cachedTempWave = 0;
  private cachedTempTime = Number.NaN;
  private readonly fuelViewCache: {
    cols: number;
    rows: number;
    cellScale: number;
    nutrients: Float32Array;
    waterProximity: Float32Array;
    terrain: Uint8Array;
  };
  private massIdxScratch = new Int32Array(256);
  private massWeightScratch = new Float64Array(256);

  // Cached static per-cell terrain scalars (8-float interleaved stride for cache-line locality)
  private nonRockCellCount = 0;
  private cellStatic: Float32Array;
  private cellBasePlant: Float32Array;
  private cellWaterSlope: Float32Array;
  private cellWaterBonus: Float32Array;
  private cachedAmbientTimeBucket = -1;
  private blockHasFloraBase: Uint8Array;
  private blockNonRockCounts: Uint16Array;
  private blockCapFactors: Float32Array;
  private grazedCooldown: Uint8Array;
  private successionProgress: Int8Array;
  private readonly cellNearRock: Uint8Array;
  private readonly blockNSums: Float64Array;
  private readonly blockSumDirty: Uint8Array;
  private anyBlockSumDirty = false;
  private trackedNutrientSum = 0;
  private nutrientSumDirty = true;

  // L1-resident block scratch for decoupled carcass->nutrient mineralization feedback
  private readonly blockMineralized = new Float32Array(256);
  private readonly blockKCardSum = new Float32Array(256);

  // Pre-allocated buffers for zero-alloc stats, Shannon entropy & coarse flora patch cluster counting
  private readonly entropyBins = new Uint32Array(16);
  private readonly floraBiomeBins = new Uint32Array(4);
  private readonly patchCols: number;
  private readonly patchRows: number;
  private readonly patchActiveCounts: Uint16Array;
  private readonly patchVisited: Uint8Array;
  private readonly patchQueue: Int32Array;
  private readonly statsState: WorldGridStatsState = {
    cachedStats: null,
    cachedStatsFieldVer: -1,
    cachedStatsTerrainVer: -1,
    cachedStatsInternalTime: Number.NaN,
    cachedStatsPatchLen: -1,
    cachedStatsDistKind: 'none',
    cachedStatsDistInt: -1,
    cachedStatsWildfireCount: -1,
    cachedStatsActiveFireCells: -1,
  };
  private readonly stepEnv: WorldGridStepEnv;
  private initViewCache: WorldGridInitView | null = null;

  // Precomputed Lenia Gaussian growth lookup table keyed by (mu, sigma)
  private readonly leniaGrowthLut = new Float32Array(LENIA_LUT_SIZE);
  private cachedLutMu = Number.NaN;
  private cachedLutSigma = Number.NaN;

  // Unified 16x16 block bitmask (N=1, K=2, P=4, H=8) so inactive regions skip cleanly with exact math
  private readonly blockCols: number;
  private readonly blockRows: number;
  private blockMask: Uint8Array;
  private nextBlockMask: Uint8Array;
  private nextDirtyMask: Uint8Array;
  private blockHalo: Uint8Array;

  // Precomputed horizontal stencil offsets (initialized on first step)
  private readonly xLeftArr: Int32Array;
  private readonly xRightArr: Int32Array;
  private readonly xLeft2Arr: Int32Array;
  private readonly xRight2Arr: Int32Array;
  private stencilInitialized = false;

  constructor(config: WorldConfig, terrainRng?: SeededRNG, skipInit = false) {
    this.width = Math.max(1, Math.floor(finiteOr(config.width, 1)));
    this.height = Math.max(1, Math.floor(finiteOr(config.height, 1)));
    const rawScale =
      config.cellScale !== undefined
        ? Math.floor(finiteOr(config.cellScale, 1))
        : resolveDefaultCellScale(this.width, this.height);
    this.cellScale = clamp(rawScale, 1, MAX_CELL_SCALE);
    this.invCellScale = 1.0 / this.cellScale;
    this.cellArea = this.cellScale * this.cellScale;
    this.invCellArea = 1.0 / this.cellArea;
    this.cols = Math.max(1, Math.ceil(this.width / this.cellScale));
    this.rows = Math.max(1, Math.ceil(this.height / this.cellScale));
    this.cellCount = this.cols * this.rows;
    this.boundary = config.boundary;
    this.preset = config.preset;
    this.fieldParams = cloneFieldParams(config.fieldParams);

    this.nutrients = new Float32Array(this.cellCount);
    this.nutrientsNext = new Float32Array(this.cellCount);
    this.pheromones = new Float32Array(this.cellCount);
    this.pheromonesNext = new Float32Array(this.cellCount);
    this.hazard = new Float32Array(this.cellCount);
    this.hazardNext = new Float32Array(this.cellCount);
    this.carcass = new Float32Array(this.cellCount);
    this.carcassNext = new Float32Array(this.cellCount);
    this.fire = new Float32Array(this.cellCount);
    this.fireNext = new Float32Array(this.cellCount);
    this.fertility = new Float32Array(this.cellCount);
    this.baseFertility = new Float32Array(this.cellCount);
    this.elevation = new Float32Array(this.cellCount);
    this.baseTemp = new Float32Array(this.cellCount);
    this.flowX = new Float32Array(this.cellCount);
    this.flowY = new Float32Array(this.cellCount);
    this.terrain = new Uint8Array(this.cellCount);
    this.waterProximity = new Float32Array(this.cellCount);
    this.floraVariety = new Float32Array(this.cellCount);
    this.floraVariety.fill(0.45);
    this.floraDefense = new Float32Array(this.cellCount);
    this.floraDefense.fill(0.25);
    this.grazedCooldown = new Uint8Array(this.cellCount);
    this.successionProgress = new Int8Array(this.cellCount);
    this.cellNearRock = new Uint8Array(this.cellCount);
    this.worldSeed = Math.floor(finiteOr(config.seed, 1)) >>> 0;
    this.cellStatic = new Float32Array(this.cellCount * 8);
    this.cellBasePlant = new Float32Array(this.cellCount);
    this.cellWaterSlope = new Float32Array(this.cellCount);
    this.cellWaterBonus = new Float32Array(this.cellCount);

    this.blockCols = Math.max(1, Math.ceil(this.cols / 16));
    this.blockRows = Math.max(1, Math.ceil(this.rows / 16));
    this.blockMask = new Uint8Array(this.blockCols * this.blockRows);
    this.nextBlockMask = new Uint8Array(this.blockCols * this.blockRows);
    this.nextDirtyMask = new Uint8Array(this.blockCols * this.blockRows);
    this.blockHalo = new Uint8Array(this.blockCols * this.blockRows);
    this.blockHasFloraBase = new Uint8Array(this.blockCols * this.blockRows);
    this.blockNonRockCounts = new Uint16Array(this.blockCols * this.blockRows);
    this.blockCapFactors = new Float32Array(this.blockCols * this.blockRows);
    this.blockNSums = new Float64Array(this.blockCols * this.blockRows);
    this.blockSumDirty = new Uint8Array(this.blockCols * this.blockRows);
    this.patchCols = Math.max(1, Math.ceil(this.cols / 8));
    this.patchRows = Math.max(1, Math.ceil(this.rows / 8));
    const pCount = this.patchCols * this.patchRows;
    this.patchActiveCounts = new Uint16Array(pCount);
    this.patchVisited = new Uint8Array(pCount);
    this.patchQueue = new Int32Array(pCount);
    this.xLeftArr = new Int32Array(this.cols);
    this.xRightArr = new Int32Array(this.cols);
    this.xLeft2Arr = new Int32Array(this.cols);
    this.xRight2Arr = new Int32Array(this.cols);
    this.rebuildXStencils();
    this.blockMask.fill(0);
    this.nextDirtyMask.fill(0x0f);
    this.stepEnv = {
      cols: this.cols,
      rows: this.rows,
      cellStatic: this.cellStatic,
      cellBasePlant: this.cellBasePlant,
      cellWaterSlope: this.cellWaterSlope,
      cellWaterBonus: this.cellWaterBonus,
      terrain: this.terrain,
      baseTemp: this.baseTemp,
      flowX: this.flowX,
      flowY: this.flowY,
      waterProximity: this.waterProximity,
      fertility: this.fertility,
      baseFertility: this.baseFertility,
      xLeftArr: this.xLeftArr,
      xRightArr: this.xRightArr,
      xLeft2Arr: this.xLeft2Arr,
      xRight2Arr: this.xRight2Arr,
      blockMineralized: this.blockMineralized,
      blockKCardSum: this.blockKCardSum,
      edgeOutBuf: { mask: 0, nSum: 0 },
      onCellFertilityRaised: (idx: number) => {
        this.updateCellStatic(idx, this.lastCachedWaterMult);
        this.fertilityVisualDirty = true;
      },
    };
    this.fuelViewCache = {
      cols: this.cols,
      rows: this.rows,
      cellScale: this.cellScale,
      nutrients: this.nutrients,
      waterProximity: this.waterProximity,
      terrain: this.terrain,
    };

    if (skipInit) {
      this.carryingCapacity = computeCarryingCapacity(config.preset, this.width * this.height);
      this.rebuildTerrainCaches();
    } else {
      const rng = terrainRng ?? new SeededRNG(deriveSubSeed(config.seed, 'terrain'));
      this.initializePreset(config.preset, config.seed, rng, true);
    }
  }

  private refreshCellBaseTemp(idx: number): void {
    const y = (idx / this.cols) | 0;
    this.baseTemp[idx] = computeCellBaseTemp(
      this.terrain[idx] ?? 0,
      this.elevation[idx] ?? 0.3,
      y,
      this.rows,
    );
  }

  private updateCellStatic(idx: number, seasonWaterMult = 1.0): void {
    const t = this.terrain[idx];
    const fLocal = this.fertility[idx];
    const fGrow = 0.28 + 0.78 * fLocal;
    const fertGate = fLocal >= 0.04 ? 1.0 : fLocal > 0.005 ? (fLocal - 0.005) / 0.035 : 0.0;
    const fv = this.floraVariety[idx] ?? 0.45;
    const def = this.floraDefense ? this.floraDefense[idx] : 0.25;
    const varietyCapScale = 0.86 + 0.28 * Math.sin(fv * Math.PI);
    const localCapVal = clamp01(TERRAIN_LOCAL_CAP[t] * varietyCapScale * (0.72 + 0.38 * fLocal));
    const cap =
      t === TERRAIN_ROCK ? 0 : Math.max(t === TERRAIN_BARREN ? 0.16 : 0.24, localCapVal);
    const bt = this.baseTemp[idx] ?? 0.5;
    const floraOptTemp = clamp(0.28 + 0.46 * fv, 0.24, 0.76);
    const tempFloraFactor = clamp(1.06 - Math.abs(bt - floraOptTemp) * 0.65, 0.72, 1.06);
    const posGrow =
      fGrow *
      TERRAIN_GROWTH_MULT[t] *
      (0.90 + 0.20 * (1 - fv * 0.5)) *
      (1.08 - 0.18 * def) *
      tempFloraFactor;
    const decayVal =
      TERRAIN_DECAY_MULT[t] * (1.16 - 0.56 * fLocal) * (1.06 - 0.16 * def);
    const baseF32 = Math.fround(TERRAIN_BASE_PLANT[t] * fertGate);
    const slopeF32 = Math.fround(TERRAIN_WATER_PLANT[t] * fertGate);
    const bonusF32 = Math.fround(t !== TERRAIN_WATER ? 0.00125 * fertGate : 0);
    const isMeadow = t === TERRAIN_FERTILE || t === TERRAIN_REFUGE;
    const rhizomeBase = isMeadow ? 0.016 : t === TERRAIN_WATER ? 0.0036 : 0.0010;
    const rhiz = rhizomeBase * fLocal * fertGate;
    const wp = this.waterProximity[idx];
    let ambientPlant = baseF32;
    if (t !== TERRAIN_ROCK && wp > 0) {
      const rawEffWater = wp * seasonWaterMult;
      const effWater = rawEffWater < 1 ? rawEffWater : 1;
      ambientPlant += slopeF32 * effWater + (effWater > 0.24 ? bonusF32 * effWater : 0);
    }
    const s = idx << 3;
    const cStatic = this.cellStatic;
    cStatic[s] = cap;
    cStatic[s + 1] = cap > 1e-4 ? 1.0 / cap : 0;
    cStatic[s + 2] = posGrow;
    cStatic[s + 3] = fGrow;
    cStatic[s + 4] = decayVal;
    cStatic[s + 5] = rhiz;
    cStatic[s + 6] = t === TERRAIN_ROCK ? 0 : ambientPlant;
    cStatic[s + 7] = fLocal;
    this.cellBasePlant[idx] = baseF32;
    this.cellWaterSlope[idx] = slopeF32;
    this.cellWaterBonus[idx] = bonusF32;
  }

  private refreshAmbientPlantCache(timeBucket: number, seasonWaterOverride?: number): void {
    const seasonWaterMult =
      seasonWaterOverride !== undefined
        ? seasonWaterOverride
        : computeSeasonState(timeBucket).waterRadiusMult;
    const n = this.cellCount;
    const terr = this.terrain;
    const cStatic = this.cellStatic;
    const wpArr = this.waterProximity;
    const bpArr = this.cellBasePlant;
    const wsArr = this.cellWaterSlope;
    const wbArr = this.cellWaterBonus;
    for (let i = 0; i < n; i++) {
      const t = terr[i];
      if (t === TERRAIN_ROCK) {
        cStatic[(i << 3) + 6] = 0;
        continue;
      }
      const wp = wpArr[i];
      let ambientPlant = bpArr[i];
      if (wp > 0) {
        const rawEffWater = wp * seasonWaterMult;
        const effWater = rawEffWater < 1 ? rawEffWater : 1;
        ambientPlant += wsArr[i] * effWater + (effWater > 0.24 ? wbArr[i] * effWater : 0);
      }
      cStatic[(i << 3) + 6] = ambientPlant;
    }
    this.cachedAmbientTimeBucket = timeBucket;
    this.lastCachedWaterMult = seasonWaterMult;
  }

  private rebuildTerrainCaches(timeBucketOverride?: number, seasonWaterOverride?: number): void {
    const n = this.cellCount;
    let nonRock = 0;
    this.blockHasFloraBase.fill(0);
    this.blockNonRockCounts.fill(0);
    const cols = this.cols;
    const bCols = this.blockCols;
    const timeBucket =
      timeBucketOverride !== undefined
        ? timeBucketOverride
        : Math.floor(Math.max(0, this.internalTime) * 0.125) * 8;
    const seasonWaterMult =
      seasonWaterOverride !== undefined
        ? seasonWaterOverride
        : computeSeasonState(timeBucket).waterRadiusMult;
    for (let i = 0; i < n; i++) {
      const gy = (i / cols) | 0;
      const gx = i - gy * cols;
      const bIdx = (gy >> 4) * bCols + (gx >> 4);
      if (this.terrain[i] !== TERRAIN_ROCK) {
        nonRock++;
        this.blockNonRockCounts[bIdx]++;
      }
      this.updateCellStatic(i, seasonWaterMult);
      if (this.cellStatic[(i << 3) + 5] > 0 || this.cellBasePlant[i] > 0) {
        this.blockHasFloraBase[bIdx] = 1;
      }
    }
    this.cachedAmbientTimeBucket = timeBucket;
    this.lastCachedWaterMult = seasonWaterMult;
    this.nonRockCellCount = nonRock;
    this.nutrientSumDirty = true;
    this.cellNearRock.fill(0);
    const rockDilate = Math.ceil((2.2 + 0.5 * this.cellScale) / this.cellScale);
    const nearRock = this.cellNearRock;
    const rows = this.rows;
    const terr = this.terrain;
    for (let i = 0; i < n; i++) {
      if (terr[i] !== TERRAIN_ROCK) continue;
      const gy = (i / cols) | 0;
      const gx = i - gy * cols;
      for (let dy = -rockDilate; dy <= rockDilate; dy++) {
        const ny = (((gy + dy) % rows) + rows) % rows;
        const rowOff = ny * cols;
        for (let dx = -rockDilate; dx <= rockDilate; dx++) {
          const nx = (((gx + dx) % cols) + cols) % cols;
          nearRock[rowOff + nx] = 1;
        }
      }
    }
    for (let b = 0; b < this.blockMask.length; b++) {
      this.blockMask[b] |= MASK_N;
    }
    this.stepEnv.waterProximity = this.waterProximity;
  }

  /** Resynchronizes ambient water and terrain caches after restoring internalTime. */
  syncAfterSnapshotLoad(): void {
    const ambientTimeBucket = Math.floor(Math.max(0, this.internalTime) * 0.125) * 8;
    const bucketWaterMult = computeSeasonState(ambientTimeBucket).waterRadiusMult;
    this.rebuildTerrainCaches(ambientTimeBucket, bucketWaterMult);
  }

  private ensureLeniaLut(mu: number, sigma: number): Float32Array {
    const safeMu = Number.isFinite(mu) ? clamp(mu, -10, 10) : 0.26;
    const safeSigma = Number.isFinite(sigma) ? clamp(sigma, 0.02, 10) : 0.09;
    if (this.cachedLutMu === safeMu && this.cachedLutSigma === safeSigma) {
      return this.leniaGrowthLut;
    }
    const invTwoSigmaSq = 1.0 / (2.0 * safeSigma * safeSigma);
    const lut = this.leniaGrowthLut;
    for (let i = 0; i < LENIA_LUT_SIZE; i++) {
      const r = i / LENIA_LUT_MAX_IDX;
      const diffMu = r - safeMu;
      lut[i] = 2.0 * Math.exp(-(diffMu * diffMu) * invTwoSigmaSq) - 1.0;
    }
    this.cachedLutMu = safeMu;
    this.cachedLutSigma = safeSigma;
    return lut;
  }

  /** Evaluates the Lenia Gaussian growth kernel using the precomputed LUT with linear interpolation. */
  sampleLeniaGrowth(ringN: number, mu = this.fieldParams.leniaMu, sigma = this.fieldParams.leniaSigma): number {
    const safeMu = Number.isFinite(mu) ? clamp(mu, -10, 10) : 0.26;
    const safeSigma = Number.isFinite(sigma) ? clamp(sigma, 0.02, 10) : 0.09;
    if (ringN <= 1e-6) {
      const invTwoSigmaSq = 1.0 / (2.0 * safeSigma * safeSigma);
      return 2.0 * Math.exp(-(safeMu * safeMu) * invTwoSigmaSq) - 1.0;
    }
    const lut = this.ensureLeniaLut(safeMu, safeSigma);
    const clamped = ringN >= 1 ? 1 : ringN;
    const pos = clamped * LENIA_LUT_MAX_IDX;
    const idx = pos | 0;
    if (idx >= LENIA_LUT_MAX_IDX) return lut[LENIA_LUT_MAX_IDX];
    const frac = pos - idx;
    const v0 = lut[idx];
    return v0 + (lut[idx + 1] - v0) * frac;
  }

  private rebuildXStencils(): void {
    const c = this.cols;
    for (let x = 0; x < c; x++) {
      this.xLeftArr[x] = x > 0 ? x - 1 : c - 1;
      this.xRightArr[x] = x < c - 1 ? x + 1 : 0;
      this.xLeft2Arr[x] = x >= 2 ? x - 2 : ((x - 2 + c * 2) % c);
      this.xRight2Arr[x] = x < c - 2 ? x + 2 : ((x + 2) % c);
    }
    this.stencilInitialized = true;
  }

  private markWrittenCell(arr: Float32Array, idx: number): void {
    const gy = (idx / this.cols) | 0;
    const gx = idx - gy * this.cols;
    const bIdx = (gy >> 4) * this.blockCols + (gx >> 4);
    if (arr === this.carcass) {
      this.blockMask[bIdx] |= MASK_K;
    } else if (arr === this.pheromones) {
      this.blockMask[bIdx] |= MASK_P;
    } else if (arr === this.hazard) {
      this.blockMask[bIdx] |= MASK_H;
    } else if (arr === this.nutrients) {
      this.blockMask[bIdx] |= MASK_N;
      this.blockSumDirty[bIdx] = 1;
      this.anyBlockSumDirty = true;
    }
  }

  /** Rebuilds sparse activity masks and tracked sums after external direct buffer edits. */
  public syncActivityMasksFromBuffers(): void {
    this.blockMask.fill(0);
    this.nextDirtyMask.fill(0x0f);
    this.nutrientSumDirty = true;
    this.markFieldsDirty();
    const cols = this.cols;
    const rows = this.rows;
    const bw = this.blockCols;
    const masks = this.blockMask;
    for (let y = 0; y < rows; y++) {
      const rOff = y * cols;
      const byRow = (y >> 4) * bw;
      for (let x = 0; x < cols; x++) {
        const idx = rOff + x;
        let m = 0;
        if (this.nutrients[idx] > 0) m |= MASK_N;
        if (this.carcass[idx] > 0) m |= MASK_K;
        if (this.pheromones[idx] !== 0) m |= MASK_P;
        if (this.hazard[idx] > 0) m |= MASK_H;
        if (m !== 0) {
          masks[byRow + (x >> 4)] |= m;
        }
      }
    }
  }

  /** Marks dynamic continuous field channels dirty so renderers re-pack & upload textures. */
  public markFieldsDirty(): void {
    this.fieldVersion = nextFieldRevision++;
    this.statsState.cachedStatsFieldVer = -1;
  }

  /** Recomputes block-exact tracked nutrient sum only for dirty or full-invalidated blocks. */
  private syncTrackedNutrientSum(): number {
    const bCols = this.blockCols;
    const bRows = this.blockRows;
    const bNSums = this.blockNSums;
    const cols = this.cols;
    const rows = this.rows;
    const nCurr = this.nutrients;
    const terr = this.terrain;

    if (this.nutrientSumDirty) {
      let nutrientSum = 0;
      let nonRockCells = 0;
      const bNonRock = this.blockNonRockCounts;
      for (let by = 0; by < bRows; by++) {
        const yStart = by << 4;
        const yEnd = yStart + 16 < rows ? yStart + 16 : rows;
        const byOff = by * bCols;
        for (let bx = 0; bx < bCols; bx++) {
          const xStart = bx << 4;
          const xEnd = xStart + 16 < cols ? xStart + 16 : cols;
          let bSum = 0;
          let bNR = 0;
          for (let y = yStart; y < yEnd; y++) {
            const row = y * cols;
            for (let x = xStart; x < xEnd; x++) {
              const i = row + x;
              if (terr[i] !== TERRAIN_ROCK) {
                bSum += nCurr[i];
                nonRockCells++;
                bNR++;
              }
            }
          }
          const bIdx = byOff + bx;
          bNSums[bIdx] = bSum;
          bNonRock[bIdx] = bNR;
          nutrientSum += bSum;
        }
      }
      this.nonRockCellCount = nonRockCells;
      this.trackedNutrientSum = nutrientSum;
      this.nutrientSumDirty = false;
      this.blockSumDirty.fill(0);
      this.anyBlockSumDirty = false;
      return nutrientSum;
    }

    if (this.anyBlockSumDirty) {
      let total = 0;
      const dirty = this.blockSumDirty;
      for (let by = 0; by < bRows; by++) {
        const yStart = by << 4;
        const yEnd = yStart + 16 < rows ? yStart + 16 : rows;
        const byOff = by * bCols;
        for (let bx = 0; bx < bCols; bx++) {
          const bIdx = byOff + bx;
          if (dirty[bIdx] !== 0) {
            dirty[bIdx] = 0;
            const xStart = bx << 4;
            const xEnd = xStart + 16 < cols ? xStart + 16 : cols;
            let bSum = 0;
            for (let y = yStart; y < yEnd; y++) {
              const row = y * cols;
              for (let x = xStart; x < xEnd; x++) {
                const i = row + x;
                if (terr[i] !== TERRAIN_ROCK) {
                  bSum += nCurr[i];
                }
              }
            }
            bNSums[bIdx] = bSum;
          }
          total += bNSums[bIdx];
        }
      }
      this.trackedNutrientSum = total;
      this.anyBlockSumDirty = false;
      return total;
    }

    return this.trackedNutrientSum;
  }

  /** Returns integrated nutrient biomass across non-rock cells (`sum(conc) * cellArea`), recomputing only when dirty. */
  public getTotalNutrients(): number {
    return this.syncTrackedNutrientSum() * this.cellArea;
  }

  /** Returns mean nutrient concentration across the grid (independent of `cellScale`). */
  public getMeanNutrients(): number {
    if (this.cellCount <= 0) return 0;
    return this.getTotalNutrients() / (this.cellCount * this.cellArea);
  }

  /** Computes mean nutrient, pheromone, and hazard concentrations using tracked sums and active-block masks. */
  public computeActiveChannelMeans(): {
    meanNutrients: number;
    meanPheromones: number;
    meanHazard: number;
  } {
    const len = this.cellCount;
    if (len <= 0) {
      return { meanNutrients: 0, meanPheromones: 0, meanHazard: 0 };
    }
    const cols = this.cols;
    const rows = this.rows;
    const meanNutrients = this.getTotalNutrients() / (len * this.cellArea);

    let pSum = 0;
    let hSum = 0;
    const masks = this.blockMask;
    const bw = this.blockCols;
    const bh = this.blockRows;
    const ph = this.pheromones;
    const haz = this.hazard;

    for (let by = 0; by < bh; by++) {
      const yStart = by << 4;
      const yEnd = yStart + 16 < rows ? yStart + 16 : rows;
      const bOff = by * bw;
      for (let bx = 0; bx < bw; bx++) {
        const m = masks[bOff + bx];
        const hasP = (m & MASK_P) !== 0;
        const hasH = (m & MASK_H) !== 0;
        if (!hasP && !hasH) continue;
        const xStart = bx << 4;
        const xEnd = xStart + 16 < cols ? xStart + 16 : cols;
        for (let y = yStart; y < yEnd; y++) {
          const row = y * cols;
          if (hasP && hasH) {
            for (let x = xStart; x < xEnd; x++) {
              const idx = row + x;
              pSum += Math.abs(ph[idx]);
              hSum += haz[idx];
            }
          } else if (hasP) {
            for (let x = xStart; x < xEnd; x++) {
              pSum += Math.abs(ph[row + x]);
            }
          } else {
            for (let x = xStart; x < xEnd; x++) {
              hSum += haz[row + x];
            }
          }
        }
      }
    }

    return {
      meanNutrients,
      meanPheromones: pSum / len,
      meanHazard: hSum / len,
    };
  }

  private getInitView(): WorldGridInitView {
    if (this.initViewCache) return this.initViewCache;
    const grid = this;
    const view: WorldGridInitView = {
      width: grid.width,
      height: grid.height,
      cols: grid.cols,
      rows: grid.rows,
      cellCount: grid.cellCount,
      cellScale: grid.cellScale,
      invCellScale: grid.invCellScale,
      get preset() {
        return grid.preset;
      },
      set preset(v) {
        grid.preset = v;
      },
      get boundary() {
        return grid.boundary;
      },
      set boundary(v) {
        grid.boundary = v;
      },
      get worldSeed() {
        return grid.worldSeed;
      },
      set worldSeed(v) {
        grid.worldSeed = v;
      },
      get internalTime() {
        return grid.internalTime;
      },
      set internalTime(v) {
        grid.internalTime = v;
      },
      get carryingCapacity() {
        return grid.carryingCapacity;
      },
      set carryingCapacity(v) {
        grid.carryingCapacity = v;
      },
      get fertilityVisualDirty() {
        return grid.fertilityVisualDirty;
      },
      set fertilityVisualDirty(v) {
        grid.fertilityVisualDirty = v;
      },
      get biomeShifts() {
        return grid.biomeShifts;
      },
      set biomeShifts(v) {
        grid.biomeShifts = v;
      },
      get wildfireCount() {
        return grid.wildfireCount;
      },
      set wildfireCount(v) {
        grid.wildfireCount = v;
      },
      get activeFireCells() {
        return grid.activeFireCells;
      },
      set activeFireCells(v) {
        grid.activeFireCells = v;
      },
      get disturbance() {
        return grid.disturbance;
      },
      set disturbance(v) {
        grid.disturbance = v;
      },
      get vents() {
        return grid.vents;
      },
      set vents(v) {
        grid.vents = v;
      },
      get nutrientPatches() {
        return grid.nutrientPatches;
      },
      set nutrientPatches(v) {
        grid.nutrientPatches = v;
      },
      get nutrients() {
        return grid.nutrients;
      },
      get nutrientsNext() {
        return grid.nutrientsNext;
      },
      get pheromones() {
        return grid.pheromones;
      },
      get pheromonesNext() {
        return grid.pheromonesNext;
      },
      get hazard() {
        return grid.hazard;
      },
      get hazardNext() {
        return grid.hazardNext;
      },
      get carcass() {
        return grid.carcass;
      },
      get carcassNext() {
        return grid.carcassNext;
      },
      get fire() {
        return grid.fire;
      },
      get fireNext() {
        return grid.fireNext;
      },
      fertility: grid.fertility,
      baseFertility: grid.baseFertility,
      elevation: grid.elevation,
      baseTemp: grid.baseTemp,
      flowX: grid.flowX,
      flowY: grid.flowY,
      terrain: grid.terrain,
      get waterProximity() {
        return grid.waterProximity;
      },
      set waterProximity(v) {
        grid.waterProximity = v;
      },
      get floraVariety() {
        return grid.floraVariety;
      },
      set floraVariety(v) {
        grid.floraVariety = v;
      },
      floraDefense: grid.floraDefense,
      grazedCooldown: grid.grazedCooldown,
      successionProgress: grid.successionProgress,
      get blockMask() {
        return grid.blockMask;
      },
      get nextDirtyMask() {
        return grid.nextDirtyMask;
      },
      rebuildXStencils: () => grid.rebuildXStencils(),
      bumpTerrainVersion: () => {
        grid.terrainVersion = nextTerrainRevision++;
      },
      getTerrainAt: (wx, wy) => grid.getTerrainAt(wx, wy),
      resolveIndex: (ix, iy) => grid.resolveIndex(ix, iy),
      markWrittenCell: (arr, idx) => grid.markWrittenCell(arr, idx),
      deposit: (ch, wx, wy, r, amt) => grid.deposit(ch, wx, wy, r, amt),
      rebuildTerrainCaches: () => grid.rebuildTerrainCaches(),
      syncActivityMasksFromBuffers: () => grid.syncActivityMasksFromBuffers(),
    };
    this.initViewCache = view;
    return view;
  }

  initializePreset(preset: PresetId, seed: number, rng: SeededRNG, preserveBoundary = false): void {
    initializePresetHelper(this.getInitView(), preset, seed, rng, preserveBoundary);
  }

  private getChannelArray(channel: FieldChannel): Float32Array {
    if (channel === 'nutrients') return this.nutrients;
    if (channel === 'pheromones') return this.pheromones;
    return this.hazard;
  }

  private resolveCoord(v: number, limit: number): number {
    if (v >= 0 && v < limit) return v;
    if (!Number.isFinite(v) || limit <= 0) return 0;
    return wrapPositive(v, limit);
  }

  /** Converts a world coordinate into a clamped grid cell coordinate along the horizontal axis. */
  public worldToCellX(worldX: number): number {
    const rx = this.resolveCoord(worldX, this.width);
    return Math.min(this.cols - 1, Math.max(0, Math.floor(rx * this.invCellScale)));
  }

  /** Converts a world coordinate into a clamped grid cell coordinate along the vertical axis. */
  public worldToCellY(worldY: number): number {
    const ry = this.resolveCoord(worldY, this.height);
    return Math.min(this.rows - 1, Math.max(0, Math.floor(ry * this.invCellScale)));
  }

  /** Returns true if a TERRAIN_ROCK cell lies within creature collision dilation reach of `(worldX, worldY)`. */
  public hasRockNearSmallEntity(worldX: number, worldY: number): boolean {
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return true;
    const gx = this.worldToCellX(worldX);
    const gy = this.worldToCellY(worldY);
    return this.cellNearRock[gy * this.cols + gx] !== 0;
  }

  private resolveIndex(ix: number, iy: number): number {
    if (!Number.isFinite(ix) || !Number.isFinite(iy)) return -1;
    const wx = ((ix % this.cols) + this.cols) % this.cols;
    const wy = ((iy % this.rows) + this.rows) % this.rows;
    return wy * this.cols + wx;
  }

  getTerrainAt(worldX: number, worldY: number): TerrainCode {
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return TERRAIN_BARREN;
    const gx = this.worldToCellX(worldX);
    const gy = this.worldToCellY(worldY);
    return this.terrain[gy * this.cols + gx] as TerrainCode;
  }

  isRockAt(worldX: number, worldY: number): boolean {
    return this.getTerrainAt(worldX, worldY) === TERRAIN_ROCK;
  }

  getWaterProximityAt(worldX: number, worldY: number): number {
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return 0;
    const gx = this.worldToCellX(worldX);
    const gy = this.worldToCellY(worldY);
    return this.waterProximity[gy * this.cols + gx];
  }

  /** Checks unobstructed line-of-sight across impassable rock terrain in world coordinates. */
  hasLineOfSight(fromX: number, fromY: number, dx: number, dy: number): boolean {
    return hasTerrainLineOfSight(
      this.terrain,
      this.cols,
      this.rows,
      fromX,
      fromY,
      dx,
      dy,
      this.boundary === 'toroidal',
      this.cellScale,
    );
  }

  /** Casts an eye ray across rock terrain and returns hit distance in world units or `null`. */
  raycastRock(ox: number, oy: number, rdx: number, rdy: number, maxRange: number): number | null {
    return raycastTerrainRock(
      this.terrain,
      this.cols,
      this.rows,
      ox,
      oy,
      rdx,
      rdy,
      maxRange,
      this.boundary === 'toroidal',
      this.cellScale,
    );
  }

  /** Returns true when no rock (or water/excess hazard when requested) overlaps the given world disc. */
  isCircleClearOfTerrain(
    worldX: number,
    worldY: number,
    radius: number,
    rejectWater = false,
    maxHazard = 1.01,
  ): boolean {
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return false;
    const cs = this.cellScale;
    const invCs = this.invCellScale;
    const r = Math.max(0.25, radius);
    const rSq = r * r;
    const gxMin = Math.floor((worldX - r) * invCs);
    const gxMax = Math.floor((worldX + r) * invCs);
    const gyMin = Math.floor((worldY - r) * invCs);
    const gyMax = Math.floor((worldY + r) * invCs);
    for (let gy = gyMin; gy <= gyMax; gy++) {
      const minY = gy * cs;
      const maxY = minY + cs;
      const nearY = worldY < minY ? minY : worldY > maxY ? maxY : worldY;
      const distY = worldY - nearY;
      for (let gx = gxMin; gx <= gxMax; gx++) {
        const minX = gx * cs;
        const maxX = minX + cs;
        const nearX = worldX < minX ? minX : worldX > maxX ? maxX : worldX;
        const distX = worldX - nearX;
        if (distX * distX + distY * distY > rSq) continue;
        const idx = this.resolveIndex(gx, gy);
        if (idx < 0) continue;
        const t = this.terrain[idx];
        if (t === TERRAIN_ROCK || (rejectWater && t === TERRAIN_WATER)) return false;
        if (this.hazard[idx] > maxHazard) return false;
      }
    }
    return true;
  }

  /** Rebuilds static terrain caches and bumps terrainVersion after batched terrain edits. */
  finalizeTerrainEdits(): void {
    const safeWorldArea = Math.max(1, this.width * this.height);
    const freqScale = Math.min(
      4.5,
      Math.max(0.85, Math.pow(safeWorldArea / Math.max(1, REFERENCE_AREA_CELLS), 0.35)),
    );
    this.baseFertility.set(this.fertility);
    this.floraVariety = computeFloraVarietyMap(
      this.terrain,
      this.waterProximity,
      this.fertility,
      this.cols,
      this.rows,
      this.worldSeed,
      freqScale,
    );
    for (let i = 0; i < this.cellCount; i++) {
      if (this.terrain[i] === TERRAIN_ROCK) {
        this.floraDefense[i] = 0;
      } else if (this.floraDefense[i] <= 0) {
        this.floraDefense[i] = computeBaseFloraDefense(this.terrain[i], this.floraVariety[i]);
      }
    }
    const flow = computeTerrainFlowField(
      this.elevation,
      this.terrain,
      this.cols,
      this.rows,
      this.boundary,
    );
    this.flowX.set(flow.flowX);
    this.flowY.set(flow.flowY);
    this.baseTemp.set(computeBaseTempMap(this.terrain, this.elevation, this.cols, this.rows));
    this.fertilityVisualDirty = false;
    this.terrainVersion = nextTerrainRevision++;
    this.rebuildTerrainCaches();
  }

  /** Samples the precomputed terrain current vector at world coordinates without allocations. */
  sampleFlow(worldX: number, worldY: number, out: { x: number; y: number }): void {
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) {
      out.x = 0;
      out.y = 0;
      return;
    }
    const gx = this.worldToCellX(worldX);
    const gy = this.worldToCellY(worldY);
    const idx = gy * this.cols + gx;
    if (this.terrain[idx] === TERRAIN_ROCK) {
      out.x = 0;
      out.y = 0;
      return;
    }
    out.x = this.flowX[idx];
    out.y = this.flowY[idx];
  }

  private ensureTempWaveCached(): void {
    if (this.cachedTempTime === this.internalTime) return;
    this.cachedTempTime = this.internalTime;
    const season = computeSeasonState(this.internalTime, this.seasonScratch);
    const circadian = computeCircadianState(this.internalTime, this.circadianScratch);
    this.cachedTempWave = 0.06 * season.wave + 0.04 * (circadian.daylight - 0.5);
  }

  getCachedTempWave(): number {
    this.ensureTempWaveCached();
    return this.cachedTempWave;
  }

  /** Samples unified local physical temperature [0.04, 0.99] from biome, latitude, elevation, season, circadian cycle, geothermal hazard, and fire/heat shocks. */
  sampleTemperature(worldX: number, worldY: number): number {
    const safeX = Number.isFinite(worldX) ? worldX : 0;
    const safeY = Number.isFinite(worldY) ? worldY : 0;
    this.ensureTempWaveCached();
    const gx = this.worldToCellX(safeX);
    const gy = this.worldToCellY(safeY);
    const idx = gy * this.cols + gx;
    let dBoost = 0;
    if (this.disturbance.intensity > 0) {
      const dKind = this.disturbance.kind;
      if (dKind === 'wildfire' || dKind === 'heatwave' || dKind === 'drought') {
        const dInt = this.sampleDisturbanceIntensityAt(safeX, safeY);
        if (dInt > 0) {
          dBoost =
            dKind === 'wildfire' ? 0.14 * dInt : dKind === 'heatwave' ? 0.16 * dInt : 0.05 * dInt;
        }
      }
    }
    const raw =
      this.baseTemp[idx] +
      this.cachedTempWave +
      0.24 * this.hazard[idx] +
      (this.activeFireCells > 0 ? 0.38 * this.fire[idx] : 0) +
      dBoost;
    return raw < 0.04 ? 0.04 : raw > 0.99 ? 0.99 : raw;
  }

  /** Ignites a sparse fuel-driven wildfire kernel over flammable non-water/non-rock terrain. */
  igniteWildfireAt(worldX: number, worldY: number, radius: number, intensity = 0.92): number {
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return 0;
    const cs = this.cellScale;
    const invCs = this.invCellScale;
    const r = Math.max(cs, radius);
    const rSq = r * r;
    const gxMin = Math.floor((worldX - r) * invCs);
    const gxMax = Math.floor((worldX + r) * invCs);
    const gyMin = Math.floor((worldY - r) * invCs);
    const gyMax = Math.floor((worldY + r) * invCs);
    const safeInt = clamp(intensity, 0.25, 0.96);
    let newlyIgnited = 0;

    for (let gy = gyMin; gy <= gyMax; gy++) {
      const cy = (gy + 0.5) * cs;
      const dy = cy - worldY;
      for (let gx = gxMin; gx <= gxMax; gx++) {
        const cx = (gx + 0.5) * cs;
        const dx = cx - worldX;
        const dSq = dx * dx + dy * dy;
        if (dSq > rSq) continue;
        const idx = this.resolveIndex(gx, gy);
        if (idx < 0) continue;
        const t = this.terrain[idx];
        if (t === TERRAIN_WATER || t === TERRAIN_ROCK || this.nutrients[idx] <= 0.06) continue;
        const falloff = 1.0 - Math.sqrt(dSq) / Math.max(1e-4, r);
        const fNext = dSq <= cs * cs ? safeInt : clamp(safeInt * (0.45 + 0.55 * falloff), 0.22, 0.96);
        if (fNext > this.fire[idx]) {
          if (this.fire[idx] <= 0.015) newlyIgnited++;
          this.fire[idx] = fNext;
        }
      }
    }
    if (newlyIgnited > 0) {
      let active = 0;
      for (let i = 0; i < this.cellCount; i++) {
        if (this.fire[i] > 0.015) active++;
      }
      this.activeFireCells = active;
      this.markFieldsDirty();
    }
    return newlyIgnited;
  }

  /** Samples active cellular wildfire intensity [0, 1] at world coordinates. */
  sampleFireAt(worldX: number, worldY: number): number {
    if (this.activeFireCells <= 0 || !Number.isFinite(worldX) || !Number.isFinite(worldY)) return 0;
    const gx = this.worldToCellX(worldX);
    const gy = this.worldToCellY(worldY);
    return this.fire[gy * this.cols + gx];
  }

  /** Samples active cellular wildfire spatial gradient for escape reflex steering. */
  sampleFireGradient(worldX: number, worldY: number, out: { dx: number; dy: number }): void {
    if (this.activeFireCells <= 0 || !Number.isFinite(worldX) || !Number.isFinite(worldY)) {
      out.dx = 0;
      out.dy = 0;
      return;
    }
    if (!this.stencilInitialized) this.rebuildXStencils();
    const gx = this.worldToCellX(worldX);
    const gy = this.worldToCellY(worldY);
    const cols = this.cols;
    const rows = this.rows;
    const yU = gy > 0 ? gy - 1 : rows - 1;
    const yD = gy + 1 < rows ? gy + 1 : 0;
    const xL = this.xLeftArr[gx];
    const xR = this.xRightArr[gx];
    const invSpan = 0.5 * this.invCellScale;
    out.dx = (this.fire[gy * cols + xR] - this.fire[gy * cols + xL]) * invSpan;
    out.dy = (this.fire[yD * cols + gx] - this.fire[yU * cols + gx]) * invSpan;
  }

  /** Returns local flora chemical/structural toughness defense in [0, 1]. */
  sampleFloraDefense(worldX: number, worldY: number): number {
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return 0.25;
    const gx = this.worldToCellX(worldX);
    const gy = this.worldToCellY(worldY);
    return this.floraDefense[gy * this.cols + gx] ?? 0.25;
  }

  /** Returns local flora variety biome index in [0, 1]. */
  sampleFloraVariety(worldX: number, worldY: number): number {
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return 0.45;
    const gx = this.worldToCellX(worldX);
    const gy = this.worldToCellY(worldY);
    return this.floraVariety[gy * this.cols + gx] ?? 0.45;
  }

  /** Returns localized disturbance intensity at world coordinates (smooth radial falloff, legacy global fallback when radius <= 0). */
  sampleDisturbanceIntensityAt(worldX: number, worldY: number): number {
    const d = this.disturbance;
    if (d.kind === 'none' || d.intensity <= 0) return 0;
    const rad = d.radius;
    if (rad === undefined || !Number.isFinite(rad) || rad <= 0) {
      return d.intensity;
    }
    const cx = d.centerX;
    const cy = d.centerY;
    if (cx === undefined || cy === undefined || !Number.isFinite(cx) || !Number.isFinite(cy)) {
      return d.intensity;
    }
    let dx = (Number.isFinite(worldX) ? worldX : cx) - cx;
    let dy = (Number.isFinite(worldY) ? worldY : cy) - cy;
    const hw = this.width * 0.5;
    const hh = this.height * 0.5;
    if (dx > hw) dx -= this.width;
    else if (dx < -hw) dx += this.width;
    if (dy > hh) dy -= this.height;
    else if (dy < -hh) dy += this.height;
    const distSq = dx * dx + dy * dy;
    if (distSq >= rad * rad) return 0;
    const t = 1.0 - Math.sqrt(distSq) / rad;
    return d.intensity * t * t * (3.0 - 2.0 * t);
  }

  /** Depletes local soil fertility under heavy grazing, marks grazed occupancy, and shifts local flora toward defended phenotypes. */
  applySoilGrazing(worldX: number, worldY: number, consumedNutrients: number): void {
    if (consumedNutrients <= 0 || !Number.isFinite(worldX) || !Number.isFinite(worldY)) return;
    const gx = this.worldToCellX(worldX);
    const gy = this.worldToCellY(worldY);
    const idx = gy * this.cols + gx;
    const t = this.terrain[idx];
    const baseF = this.baseFertility[idx];
    const curF = this.fertility[idx];
    if (t === TERRAIN_ROCK || baseF <= 0.01 || curF <= 0.005) return;
    this.grazedCooldown[idx] = GRAZED_COOLDOWN_TICKS;
    const curDef = this.floraDefense[idx];
    const nextDef = clamp01(curDef + consumedNutrients * 0.16);
    const floorF = baseF * 0.30;
    const nextF = Math.max(floorF, curF - consumedNutrients * 0.085);
    if (Math.abs(nextF - curF) > 1e-5 || Math.abs(nextDef - curDef) > 1e-5) {
      this.fertility[idx] = nextF;
      this.floraDefense[idx] = nextDef;
      this.updateCellStatic(idx, this.lastCachedWaterMult);
      this.fertilityVisualDirty = true;
    }
  }

  /** Disperses viable seeds into under-vegetated fertile/barren/refuge soils (animal zoochory). */
  depositSeeds(
    worldX: number,
    worldY: number,
    amount: number,
    seedDefense: number,
    seedVariety: number,
  ): boolean {
    if (
      amount <= 0 ||
      !Number.isFinite(worldX) ||
      !Number.isFinite(worldY) ||
      !Number.isFinite(seedDefense) ||
      !Number.isFinite(seedVariety)
    ) {
      return false;
    }
    const gx = this.worldToCellX(worldX);
    const gy = this.worldToCellY(worldY);
    const idx = gy * this.cols + gx;
    if (this.terrain[idx] === TERRAIN_ROCK || this.fertility[idx] <= 0.12) return false;
    if (this.nutrients[idx] >= 0.08) return false;
    const localCap = this.cellStatic[idx << 3];
    if (localCap <= 0) return false;
    const nextN = Math.fround(Math.min(localCap, 0.08, this.nutrients[idx] + amount * 0.028));
    if (nextN <= this.nutrients[idx] + 1e-5) return false;
    this.nutrients[idx] = nextN;
    this.markWrittenCell(this.nutrients, idx);
    this.floraDefense[idx] = clamp01(this.floraDefense[idx] * 0.85 + clamp01(seedDefense) * 0.15);
    this.floraVariety[idx] = clamp01(this.floraVariety[idx] * 0.78 + clamp01(seedVariety) * 0.22);
    this.updateCellStatic(idx, this.lastCachedWaterMult);
    this.fertilityVisualDirty = true;
    this.markFieldsDirty();
    return true;
  }

  /** Returns live waste detritus and organic fertility back into the local soil loop. */
  depositExcretion(worldX: number, worldY: number, amount: number): void {
    if (amount <= 0 || !Number.isFinite(worldX) || !Number.isFinite(worldY)) return;
    const gx = this.worldToCellX(worldX);
    const gy = this.worldToCellY(worldY);
    const idx = gy * this.cols + gx;
    const t = this.terrain[idx];
    const baseF = this.baseFertility[idx];
    const curF = this.fertility[idx];
    if (t === TERRAIN_ROCK || baseF <= 0.01 || curF <= 0.005) return;
    this.depositCarcass(worldX, worldY, Math.max(1.8, this.cellScale * 1.2), amount * 0.65);
    const maxF = Math.min(1.0, baseF * 1.35 + 0.08);
    const nextF = Math.min(maxF, curF + amount * 0.35);
    if (nextF > curF + 1e-5) {
      this.fertility[idx] = nextF;
      this.updateCellStatic(idx, this.lastCachedWaterMult);
      this.fertilityVisualDirty = true;
    }
  }

  step(dt = 1.0): void {
    const w = this.width;
    const h = this.height;
    const cols = this.cols;
    const rows = this.rows;
    const toroidal = true;
    if (!this.stencilInitialized) {
      this.rebuildXStencils();
    }
    const p = this.fieldParams;

    const nCurr = this.nutrients;
    const nNext = this.nutrientsNext;
    const phCurr = this.pheromones;
    const phNext = this.pheromonesNext;
    const hCurr = this.hazard;
    const hNext = this.hazardNext;
    const kCurr = this.carcass;
    const kNext = this.carcassNext;
    const bFloraBase = this.blockHasFloraBase;

    const mu = Number.isFinite(p.leniaMu) ? clamp(p.leniaMu, -10, 10) : 0.26;
    const sigma = Number.isFinite(p.leniaSigma) ? clamp(p.leniaSigma, 0.02, 10) : 0.09;
    const invTwoSigmaSq = 1.0 / (2.0 * sigma * sigma);
    const leniaLut = this.ensureLeniaLut(mu, sigma);
    const nDiff = p.nutrientDiffusion;
    const nGrow = p.nutrientGrowthRate;
    const nDec = p.nutrientDecay;
    const hPen = p.hazardPenalty;
    const phDiff = p.pheromoneDiffusion;
    const phDec = p.pheromoneDecay;
    const hDiff = p.hazardDiffusion;
    const hDec = p.hazardDecay;

    const cellCount = this.cellCount;
    if (cellCount > 0) {
      const lastCell = cellCount - 1;
      const midCell = cellCount >> 1;
      const fertArr = this.fertility;
      const csArr = this.cellStatic;
      if (
        fertArr[0] !== csArr[7] ||
        fertArr[midCell] !== csArr[(midCell << 3) + 7] ||
        fertArr[lastCell] !== csArr[(lastCell << 3) + 7]
      ) {
        this.rebuildTerrainCaches();
      }
    }
    const stepDt = Math.min(1.0, Math.max(0.05, dt));
    this.internalTime += stepDt;
    this.fuelViewCache.nutrients = this.nutrients;
    this.fuelViewCache.waterProximity = this.waterProximity;
    this.fuelViewCache.terrain = this.terrain;
    if (
      stepDisturbanceHelper(
        this.disturbance,
        this.vents,
        this.nutrientPatches,
        this.worldSeed,
        this.internalTime,
        w,
        h,
        stepDt,
        this.fuelViewCache,
      )
    ) {
      this.wildfireCount++;
      this.igniteWildfireAt(
        this.disturbance.centerX ?? w * 0.5,
        this.disturbance.centerY ?? h * 0.5,
        Math.max(2.5, this.cellScale * 2.5),
        0.92,
      );
      this.wildfireIgnitedForCurrentEvent = true;
    }
    if (this.disturbance.kind !== 'wildfire') {
      this.wildfireIgnitedForCurrentEvent = false;
    } else if (
      this.disturbance.intensity > 0.15 &&
      this.activeFireCells === 0 &&
      !this.wildfireIgnitedForCurrentEvent
    ) {
      this.igniteWildfireAt(
        this.disturbance.centerX ?? w * 0.5,
        this.disturbance.centerY ?? h * 0.5,
        Math.max(2.5, this.cellScale * 2.5),
        Math.max(0.84, clamp(this.disturbance.intensity, 0.35, 0.96)),
      );
      this.wildfireIgnitedForCurrentEvent = true;
    }
    this.ensureTempWaveCached();
    const tempWave = this.cachedTempWave;
    const season = computeSeasonState(this.internalTime, this.seasonScratch);
    const circadian = computeCircadianState(this.internalTime, this.circadianScratch);
    const circadianFloraMult = 0.72 + 0.56 * circadian.daylight;
    const distKind = this.disturbance.kind;
    const distInt = this.disturbance.intensity;
    const seasonGrowthMult = season.growthMult;
    const effSeasonWaterMult = season.waterRadiusMult;
    const ambientTimeBucket = Math.floor(Math.max(0, this.internalTime) * 0.125) * 8;
    const bucketWaterMult = computeSeasonState(ambientTimeBucket, this.ambientSeasonScratch).waterRadiusMult;
    if (
      ambientTimeBucket !== this.cachedAmbientTimeBucket ||
      Math.abs(bucketWaterMult - this.lastCachedWaterMult) > 1e-6
    ) {
      this.refreshAmbientPlantCache(ambientTimeBucket, bucketWaterMult);
    }
    const seasonDecompMult = 1.0 + 0.18 * season.wave;
    const zeroBell = Math.exp(-(mu * mu) * invTwoSigmaSq);
    const zeroGrowth = 2.0 * zeroBell - 1.0;

    // Enforce regionalized (55% 3x3 block neighborhood + 45% global) carrying capacity damper
    const bCols = this.blockCols;
    const bRows = this.blockRows;
    const bNSums = this.blockNSums;
    const bNonRock = this.blockNonRockCounts;
    const bCap = this.blockCapFactors;
    const nutrientSum = this.syncTrackedNutrientSum();
    const nonRockCells = this.nonRockCellCount;
    const meanNutrients = nonRockCells > 0 ? nutrientSum / nonRockCells : 0;
    const invCapTarget = 1.0 / Math.max(0.004, this.carryingCapacity);
    const rawGlobalCap = 1.0 - meanNutrients * invCapTarget;
    const globalCapFactor = rawGlobalCap > 0 ? (rawGlobalCap < 1 ? rawGlobalCap : 1) : 0;
    for (let by = 0; by < bRows; by++) {
      for (let bx = 0; bx < bCols; bx++) {
        let regSum = 0;
        let regCells = 0;
        for (let oy = -1; oy <= 1; oy++) {
          const sby = (((by + oy) % bRows) + bRows) % bRows;
          const rOff = sby * bCols;
          for (let ox = -1; ox <= 1; ox++) {
            const sbx = (((bx + ox) % bCols) + bCols) % bCols;
            const sIdx = rOff + sbx;
            regSum += bNSums[sIdx];
            regCells += bNonRock[sIdx];
          }
        }
        const regMeanN = regCells > 0 ? regSum / regCells : meanNutrients;
        const regCapRaw = 1.0 - regMeanN * (invCapTarget / 1.45);
        const regCap = regCapRaw > 0 ? (regCapRaw < 1 ? regCapRaw : 1) : 0;
        const blendedCap = 0.55 * regCap + 0.45 * globalCapFactor;
        bCap[by * bCols + bx] = Math.min(blendedCap, globalCapFactor * 1.25 + 0.04);
      }
    }

    const baseFloraGrowth = seasonGrowthMult * circadianFloraMult;
    const nDiffDt = nDiff * stepDt;
    const nGrowDt = nGrow * stepDt;
    const maxBlockAmbWaterCapDt = baseFloraGrowth * stepDt;
    const nDecDt = nDec * stepDt;
    const hPenDt = hPen * stepDt;
    const phDiffDt = phDiff * stepDt;
    const phDecDt = phDec * stepDt;
    const phAdvDt = 0.55 * stepDt;
    const hDiffDt = hDiff * stepDt;
    const hAdvDt = 0.42 * stepDt;
    const kMinBaseDt = 0.006 * seasonDecompMult * stepDt;
    const kDecBaseDt = 0.016 * seasonDecompMult * stepDt;
    const kDiffBaseDt = 0.22 * (0.9 + 0.1 * seasonDecompMult) * stepDt;
    const kAdvDt = 0.28 * stepDt;

    const bCurr = this.blockMask;
    const bNext = this.nextBlockMask;
    const nDirty = this.nextDirtyMask;
    const bHalo = this.blockHalo;
    bNext.fill(0);

    const canSkipEmptyBlocks = nGrow > 0 && -zeroGrowth * nGrowDt * 0.25 >= 0.00085 * maxBlockAmbWaterCapDt;
    const padX = (cols & 15) === 1 && bCols > 2 ? 2 : 1;
    const padY = (rows & 15) === 1 && bRows > 2 ? 2 : 1;
    for (let by = 0; by < bRows; by++) {
      for (let bx = 0; bx < bCols; bx++) {
        const bIdx = by * bCols + bx;
        const wakeSoilFlora = bCap[bIdx] > 0.015;
        let haloMask = !canSkipEmptyBlocks || (wakeSoilFlora && bFloraBase[bIdx] !== 0) ? MASK_N : 0;
        for (let oy = -padY; oy <= padY; oy++) {
          const sby = (((by + oy) % bRows) + bRows) % bRows;
          const rOff = sby * bCols;
          for (let ox = -padX; ox <= padX; ox++) {
            const sbx = (((bx + ox) % bCols) + bCols) % bCols;
            haloMask |= bCurr[rOff + sbx];
          }
        }
        bHalo[bIdx] = haloMask;
      }
    }

    let nextNutrientSum = 0;
    const hasShock = distKind !== 'none' && distInt > 0;

    for (let by = 0; by < bRows; by++) {
      const yStart = by << 4;
      const yEnd = yStart + 16 < rows ? yStart + 16 : rows;
      const iyStart = yStart < 2 ? 2 : yStart;
      const iyEnd = yEnd > rows - 2 ? rows - 2 : yEnd;
      const byRow = by * bCols;

      for (let bx = 0; bx < bCols; bx++) {
        const xStart = bx << 4;
        const xEnd = xStart + 16 < cols ? xStart + 16 : cols;
        const blockIdx = byRow + bx;
        const halo = bHalo[blockIdx];
        const dirty = nDirty[blockIdx];

        if (halo === 0) {
          bNSums[blockIdx] = 0;
          if (dirty !== 0) {
            const clearN = (dirty & MASK_N) !== 0;
            const clearK = (dirty & MASK_K) !== 0;
            const clearP = (dirty & MASK_P) !== 0;
            const clearH = (dirty & MASK_H) !== 0;
            for (let y = yStart; y < yEnd; y++) {
              const fillStart = y * cols + xStart;
              const fillEnd = y * cols + xEnd;
              if (clearN) nNext.fill(0, fillStart, fillEnd);
              if (clearK) kNext.fill(0, fillStart, fillEnd);
              if (clearP) phNext.fill(0, fillStart, fillEnd);
              if (clearH) hNext.fill(0, fillStart, fillEnd);
            }
          }
          continue;
        }

        const localCapFactor = bCap[blockIdx];
        const blockShock = hasShock
          ? this.sampleDisturbanceIntensityAt(
              Math.min(w - 0.5, (xStart + 8) * this.cellScale),
              Math.min(h - 0.5, (yStart + 8) * this.cellScale),
            )
          : 0;
        let shockFloraMult = 1.0;
        let shockWaterMult = 1.0;
        let hDecShockMult = 1.0;
        if (blockShock > 0) {
          if (distKind === 'drought') {
            shockFloraMult = 1.0 - 0.36 * blockShock;
            shockWaterMult = 1.0 - 0.38 * blockShock;
          } else if (distKind === 'heatwave') {
            shockFloraMult = 1.0 - 0.22 * blockShock;
          } else if (distKind === 'wildfire') {
            shockFloraMult = 1.0 - 0.35 * blockShock;
          } else if (distKind === 'toxic_bloom') {
            hDecShockMult = 1.0 - 0.25 * blockShock;
          }
        }
        const blockFloraGrowth = baseFloraGrowth * shockFloraMult;
        const nGrowPosDt = nGrowDt * localCapFactor * blockFloraGrowth;
        const ambWaterCapDt = blockFloraGrowth * shockWaterMult * localCapFactor * stepDt;
        const mineralFactor = 0.35 + 0.50 * localCapFactor;
        const hDecDt = hDec * hDecShockMult * stepDt;

        const ixStart = xStart < 2 ? 2 : xStart;
        const ixEnd = xEnd > cols - 2 ? cols - 2 : xEnd;
        const touchesBorder = xStart < 2 || xEnd > cols - 2 || yStart < 2 || yEnd > rows - 2;
        const checkN = (halo & MASK_N) !== 0;
        const checkK = (halo & MASK_K) !== 0;
        const checkP = (halo & MASK_P) !== 0;
        const checkH = (halo & MASK_H) !== 0;
        let blockHasMask = 0;

        if (!checkP && (dirty & MASK_P) !== 0) {
          for (let y = yStart; y < yEnd; y++) {
            const row = y * cols;
            phNext.fill(0, row + xStart, row + xEnd);
          }
        }
        if (!checkH && (dirty & MASK_H) !== 0) {
          for (let y = yStart; y < yEnd; y++) {
            const row = y * cols;
            hNext.fill(0, row + xStart, row + xEnd);
          }
        }
        if (!checkK && (dirty & MASK_K) !== 0) {
          for (let y = yStart; y < yEnd; y++) {
            const row = y * cols;
            kNext.fill(0, row + xStart, row + xEnd);
          }
        }
        if (!checkN && (dirty & MASK_N) !== 0) {
          for (let y = yStart; y < yEnd; y++) {
            const row = y * cols;
            nNext.fill(0, row + xStart, row + xEnd);
          }
        }

        let kFeedbackFlags = 0;
        let blockNSum = 0;
        if (ixStart < ixEnd && iyStart < iyEnd) {
          if (checkP) {
            blockHasMask |= stepPheromoneBlockInterior(
              this.stepEnv,
              phCurr,
              phNext,
              ixStart,
              ixEnd,
              iyStart,
              iyEnd,
              phDiffDt,
              phDecDt,
              phAdvDt,
            );
          }
          if (checkH) {
            blockHasMask |= stepHazardBlockInterior(
              this.stepEnv,
              hCurr,
              hNext,
              ixStart,
              ixEnd,
              iyStart,
              iyEnd,
              hDiffDt,
              hDecDt,
              hAdvDt,
            );
          }
          if (checkK) {
            kFeedbackFlags = stepCarcassBlockInterior(
              this.stepEnv,
              kCurr,
              kNext,
              ixStart,
              ixEnd,
              iyStart,
              iyEnd,
              kDiffBaseDt,
              kMinBaseDt,
              kDecBaseDt,
              kAdvDt,
              tempWave,
            );
            blockHasMask |= kFeedbackFlags & MASK_K;
          }
          if (checkN) {
            blockNSum = stepNutrientBlockInterior(
              this.stepEnv,
              nCurr,
              nNext,
              hCurr,
              ixStart,
              ixEnd,
              iyStart,
              iyEnd,
              checkH,
              leniaLut,
              zeroGrowth,
              nDiffDt,
              nGrowDt,
              nGrowPosDt,
              nDecDt,
              hPenDt,
              ambWaterCapDt,
            );
          }
          if ((kFeedbackFlags & 16) !== 0) {
            blockNSum += applyCarcassFeedbackBlockInterior(
              this.stepEnv,
              nNext,
              ixStart,
              ixEnd,
              iyStart,
              iyEnd,
              mineralFactor,
              ambWaterCapDt,
            );
          }
          if (blockNSum > 0) {
            blockHasMask |= MASK_N;
          }
        }

        let edgeMask = 0;
        if (touchesBorder) {
          const edgeRes = stepBorderBlockEdgeCells(
            this.stepEnv,
            nCurr,
            nNext,
            phCurr,
            phNext,
            hCurr,
            hNext,
            kCurr,
            kNext,
            xStart,
            xEnd,
            yStart,
            yEnd,
            ixStart,
            ixEnd,
            iyStart,
            iyEnd,
            checkN,
            checkK,
            checkP,
            checkH,
            toroidal,
            leniaLut,
            zeroGrowth,
            effSeasonWaterMult,
            mineralFactor,
            nDiffDt,
            nGrowDt,
            nGrowPosDt,
            nDecDt,
            hPenDt,
            ambWaterCapDt,
            phDiffDt,
            phDecDt,
            hDiffDt,
            hDecDt,
            kMinBaseDt,
            kDecBaseDt,
            kDiffBaseDt,
            phAdvDt,
            hAdvDt,
            kAdvDt,
            tempWave,
          );
          edgeMask = edgeRes.mask;
          blockHasMask |= edgeMask;
        }

        if (!touchesBorder && (kFeedbackFlags & 16) === 0) {
          bNSums[blockIdx] = blockNSum;
          nextNutrientSum += blockNSum;
        } else if (checkN || (kFeedbackFlags & 16) !== 0 || (edgeMask & MASK_N) !== 0) {
          let exactBlockSum = 0;
          for (let y = yStart; y < yEnd; y++) {
            const row = y * cols;
            for (let x = xStart; x < xEnd; x++) {
              exactBlockSum += nNext[row + x];
            }
          }
          bNSums[blockIdx] = exactBlockSum;
          nextNutrientSum += exactBlockSum;
        } else {
          bNSums[blockIdx] = 0;
        }

        bNext[blockIdx] = blockHasMask;
      }
    }

    this.blockMask = bNext;
    this.nextDirtyMask = bCurr;
    this.nextBlockMask = nDirty;

    // Swap double buffers (zero copy)
    this.nutrients = nNext;
    this.nutrientsNext = nCurr;
    this.pheromones = phNext;
    this.pheromonesNext = phCurr;
    this.hazard = hNext;
    this.hazardNext = hCurr;
    this.carcass = kNext;
    this.carcassNext = kCurr;
    this.trackedNutrientSum = nextNutrientSum;
    this.nutrientSumDirty = false;

    if (this.activeFireCells > 0 && this.rows > 0 && this.cols > 0) {
      const wfRes = stepWildfireGridHelper(
        this.fire,
        this.fireNext,
        cols,
        rows,
        stepDt,
        this.terrain,
        this.nutrients,
        this.waterProximity,
        this.fertility,
        this.baseFertility,
        this.floraDefense,
        this.successionProgress,
        this.flowX,
        this.flowY,
        this.xLeftArr,
        this.xRightArr,
        (idx) => {
          this.markWrittenCell(this.nutrients, idx);
        },
        (idx, openedCanopy) => {
          if (openedCanopy) {
            this.refreshCellBaseTemp(idx);
          }
          this.updateCellStatic(idx, this.lastCachedWaterMult);
          this.fertilityVisualDirty = true;
        },
      );
      const prevF = this.fire;
      this.fire = this.fireNext;
      this.fireNext = prevF;
      this.activeFireCells = wfRes.activeFireCells;
      if (wfRes.activeFireCells === 0 && this.disturbance.kind === 'wildfire') {
        this.disturbance.remainingTicks = Math.min(this.disturbance.remainingTicks, 1);
      }
      this.biomeShifts += wfRes.biomeShifts;
      if (wfRes.terrainChanged) {
        this.fertilityVisualDirty = false;
        this.terrainVersion = nextTerrainRevision++;
      }
      if (wfRes.burnedAny) {
        this.markFieldsDirty();
      }
    }

    // 1/16 staggered occupancy-gated fallow recovery, floraDefense mixing, and slow biome succession
    if (this.rows > 0 && this.cols > 0) {
      const ySlice = Math.floor(this.internalTime) & 15;
      const fert = this.fertility;
      const baseF = this.baseFertility;
      const terrArr = this.terrain;
      const grazedCd = this.grazedCooldown;
      const fDef = this.floraDefense;
      const fVar = this.floraVariety;
      const succProg = this.successionProgress;
      const nArr = this.nutrients;
      const hArr = this.hazard;
      const cs = this.cellScale;
      for (let y = ySlice; y < rows; y += 16) {
        const rOff = y * cols;
        const yU = y > 0 ? y - 1 : rows - 1;
        const yD = y + 1 < rows ? y + 1 : 0;
        const rU = yU * cols;
        const rD = yD * cols;
        const wy = (y + 0.5) * cs;
        for (let x = 0; x < cols; x++) {
          const idx = rOff + x;
          const t = terrArr[idx];
          if (t === TERRAIN_ROCK) continue;
          const bf = baseF[idx];
          const cf = fert[idx];
          const cd = grazedCd[idx];
          let cellStaticDirty = false;
          if (cd > 0) {
            grazedCd[idx] = cd > 16 ? cd - 16 : 0;
          } else if (bf > 0.01 && cf > 0.005) {
            const fallowTarget = t === TERRAIN_FERTILE ? Math.max(bf, 0.38) : bf;
            const delta = (fallowTarget - cf) * 0.012;
            if (Math.abs(delta) > 1e-4) {
              fert[idx] = cf + delta;
              cellStaticDirty = true;
            }
          }

          const cN = nArr[idx];
          const curDef = fDef[idx];
          if (cd === 0) {
            const baseDef = computeBaseFloraDefense(terrArr[idx], fVar[idx]);
            let nextDef = curDef + (baseDef - curDef) * 0.008;
            if (cN > 0.04) {
              const xL = this.xLeftArr[x];
              const xR = this.xRightArr[x];
              const avgNbrDef =
                0.25 * (fDef[rU + x] + fDef[rD + x] + fDef[rOff + xL] + fDef[rOff + xR]);
              nextDef += (avgNbrDef - curDef) * 0.04;
            }
            nextDef = clamp01(nextDef);
            if (Math.abs(nextDef - curDef) > 1e-4) {
              fDef[idx] = nextDef;
              cellStaticDirty = true;
            }
          }

          if (t !== TERRAIN_WATER && bf > 0.005) {
            let prog = succProg[idx];
            const updatedFert = fert[idx];
            const updatedT = terrArr[idx];
            let biomeChanged = false;
            if (updatedT === TERRAIN_FERTILE) {
              if (cN < 0.028 && updatedFert < bf * 0.38) {
                const localShock =
                  cd === 0 && hasShock
                    ? this.sampleDisturbanceIntensityAt((x + 0.5) * cs, wy)
                    : 0;
                if (cd > 0 || localShock > 0.35) {
                  prog = Math.max(-100, prog - 2);
                  if (prog <= -38) {
                    terrArr[idx] = TERRAIN_BARREN;
                    prog = 0;
                    this.biomeShifts++;
                    biomeChanged = true;
                    cellStaticDirty = true;
                    this.fertilityVisualDirty = true;
                  }
                } else if (prog !== 0) {
                  prog += prog > 0 ? -1 : 1;
                }
              } else if (cN >= 0.36 && fDef[idx] >= 0.48 && updatedFert >= 0.52 && cd === 0) {
                prog = Math.min(100, prog + 1);
                if (prog >= 55) {
                  terrArr[idx] = TERRAIN_REFUGE;
                  prog = 0;
                  this.biomeShifts++;
                  biomeChanged = true;
                  cellStaticDirty = true;
                  this.fertilityVisualDirty = true;
                }
              } else if (prog !== 0) {
                prog += prog > 0 ? -1 : 1;
              }
            } else if (updatedT === TERRAIN_BARREN) {
              if (
                cN >= 0.20 &&
                cd === 0 &&
                (updatedFert >= 0.40 ||
                  (updatedFert >= Math.max(0.28, bf * 0.72) && this.waterProximity[idx] > 0.14))
              ) {
                prog = Math.min(100, prog + (cN >= 0.32 && updatedFert >= 0.48 ? 3 : 2));
                if (prog >= 38) {
                  terrArr[idx] = TERRAIN_FERTILE;
                  prog = 0;
                  this.biomeShifts++;
                  biomeChanged = true;
                  cellStaticDirty = true;
                  this.fertilityVisualDirty = true;
                }
              } else if (prog !== 0) {
                prog += prog > 0 ? -1 : 1;
              }
            } else if (updatedT === TERRAIN_REFUGE) {
              if (cN < 0.032 && (hArr[idx] > 0.28 || updatedFert < bf * 0.36)) {
                prog = Math.max(-100, prog - 2);
                if (prog <= -40) {
                  terrArr[idx] = TERRAIN_FERTILE;
                  prog = 0;
                  this.biomeShifts++;
                  biomeChanged = true;
                  cellStaticDirty = true;
                  this.fertilityVisualDirty = true;
                }
              } else if (prog !== 0) {
                prog += prog > 0 ? -1 : 1;
              }
            }
            succProg[idx] = prog;
            if (biomeChanged) {
              this.refreshCellBaseTemp(idx);
            }
          }

          if (cellStaticDirty) {
            this.updateCellStatic(idx, this.lastCachedWaterMult);
            this.fertilityVisualDirty = true;
          }
        }
      }
      if (this.fertilityVisualDirty && ySlice === 0) {
        this.terrainVersion = nextTerrainRevision++;
        this.fertilityVisualDirty = false;
      }
    }

    // Update migrating cyclical nutrient patches (flow advection + regional carrying capacity + local shocks)
    if (this.nutrientPatches.length > 0) {
      const flowTmp = this.patchFlowTmp;
      for (let i = 0; i < this.nutrientPatches.length; i++) {
        const patch = this.nutrientPatches[i];
        this.sampleFlow(patch.x, patch.y, flowTmp);
        patch.vx = clamp(patch.vx + flowTmp.x * 0.015 * stepDt, -0.09, 0.09);
        patch.vy = clamp(patch.vy + flowTmp.y * 0.015 * stepDt, -0.09, 0.09);
        patch.x += patch.vx * stepDt;
        patch.y += patch.vy * stepDt;

        patch.x = this.resolveCoord(patch.x, w);
        patch.y = this.resolveCoord(patch.y, h);

        const pGx = this.worldToCellX(patch.x);
        const pGy = this.worldToCellY(patch.y);
        const pCap = bCap[(pGy >> 4) * bCols + (pGx >> 4)] ?? globalCapFactor;
        const pShock = hasShock ? this.sampleDisturbanceIntensityAt(patch.x, patch.y) : 0;
        const pShockMult =
          pShock > 0
            ? distKind === 'drought'
              ? 1.0 - 0.36 * pShock
              : distKind === 'heatwave'
                ? 1.0 - 0.22 * pShock
                : distKind === 'wildfire'
                  ? 1.0 - 0.85 * pShock
                  : 1.0
            : 1.0;
        const bloom = 0.5 + 0.5 * Math.sin(this.internalTime * patch.cycleSpeed + patch.phase);
        if (bloom > 0.22 && patch.reserve > 0.08 && pCap > 0.025) {
          const emitRate =
            0.0175 * bloom * patch.reserve * pCap * baseFloraGrowth * pShockMult * stepDt;
          this.addRadialToBuffer(this.nutrients, patch.x, patch.y, patch.radius, emitRate, true);
          patch.reserve = Math.max(0, patch.reserve - 0.0046 * bloom * stepDt);
        }
        const rechargeRate = bloom < 0.48 ? 0.0028 : 0.0009;
        patch.reserve = Math.min(patch.maxReserve, patch.reserve + rechargeRate * stepDt);
      }
    }

    // Apply pulsing geothermal/toxic vents
    if (p.ventIntensity > 0 && this.vents.length > 0) {
      for (let i = 0; i < this.vents.length; i++) {
        const vent = this.vents[i];
        const ventShockMult =
          distKind === 'toxic_bloom' && hasShock
            ? 1.0 + 0.85 * this.sampleDisturbanceIntensityAt(vent.x, vent.y)
            : 1.0;
        const ventScale = p.ventIntensity * ventShockMult;
        const pulse = 0.55 + 0.45 * Math.sin(this.internalTime * vent.speed + vent.phase);
        const amount = vent.strength * pulse * ventScale * stepDt;
        this.addRadialToBuffer(this.hazard, vent.x, vent.y, vent.radius, amount, true);
      }
    }
    this.markFieldsDirty();
  }

  private addRadialToBuffer(
    arr: Float32Array,
    worldX: number,
    worldY: number,
    radius: number,
    amount: number,
    skipRock = false,
  ): void {
    if (
      !Number.isFinite(worldX) ||
      !Number.isFinite(worldY) ||
      !Number.isFinite(radius) ||
      !Number.isFinite(amount) ||
      radius <= 0
    ) {
      return;
    }
    const safeRadius = Math.min(radius, Math.max(0.5, (Math.min(this.width, this.height) - 1) * 0.5));
    const rSq = safeRadius * safeRadius;
    const invTwoRSq = 1.0 / Math.max(0.5, 2.0 * (safeRadius * 0.5) * (safeRadius * 0.5));
    const cs = this.cellScale;
    const invCs = this.invCellScale;

    if (cs === 1) {
      const rCeil = Math.ceil(safeRadius);
      const cx = Math.floor(worldX);
      const cy = Math.floor(worldY);
      for (let dy = -rCeil; dy <= rCeil; dy++) {
        for (let dx = -rCeil; dx <= rCeil; dx++) {
          const distSq = dx * dx + dy * dy;
          if (distSq > rSq) continue;
          const idx = this.resolveIndex(cx + dx, cy + dy);
          if (idx < 0 || (skipRock && this.terrain[idx] === TERRAIN_ROCK)) continue;
          const falloff = Math.exp(-distSq * invTwoRSq);
          const before = arr[idx];
          const next = clamp01(before + amount * falloff);
          arr[idx] = next;
          if (next > 0) this.markWrittenCell(arr, idx);
        }
      }
      return;
    }

    const gxMin = Math.floor((worldX - safeRadius) * invCs);
    const gxMax = Math.floor((worldX + safeRadius) * invCs);
    const gyMin = Math.floor((worldY - safeRadius) * invCs);
    const gyMax = Math.floor((worldY + safeRadius) * invCs);
    for (let gy = gyMin; gy <= gyMax; gy++) {
      const cellCy = (gy + 0.5) * cs;
      const nearY = clamp(worldY, gy * cs, (gy + 1) * cs);
      const bdy = worldY - nearY;
      for (let gx = gxMin; gx <= gxMax; gx++) {
        const nearX = clamp(worldX, gx * cs, (gx + 1) * cs);
        const bdx = worldX - nearX;
        if (bdx * bdx + bdy * bdy > rSq) continue;
        const idx = this.resolveIndex(gx, gy);
        if (idx < 0 || (skipRock && this.terrain[idx] === TERRAIN_ROCK)) continue;
        const cellCx = (gx + 0.5) * cs;
        const distCenterSq = (cellCx - worldX) * (cellCx - worldX) + (cellCy - worldY) * (cellCy - worldY);
        const falloff = Math.exp(-distCenterSq * invTwoRSq);
        const before = arr[idx];
        const next = clamp01(before + amount * falloff);
        arr[idx] = next;
        if (next > 0) this.markWrittenCell(arr, idx);
      }
    }
  }

  private sampleBilinearArray(arr: Float32Array, worldX: number, worldY: number): number {
    const cs = this.cellScale;
    const cols = this.cols;
    const rows = this.rows;
    const half = cs > 1 ? 0.5 * cs : 0;
    const invCs = this.invCellScale;

    if (worldX >= cs && worldX < this.width - cs && worldY >= cs && worldY < this.height - cs) {
      const x = (worldX - half) * invCs;
      const y = (worldY - half) * invCs;
      const x0 = x | 0;
      const y0 = y | 0;
      const cfx = x - x0;
      const cfy = y - y0;
      const row0 = y0 * cols;
      const row1 = row0 + cols;
      const v00 = arr[row0 + x0];
      const v10 = arr[row0 + x0 + 1];
      const v01 = arr[row1 + x0];
      const v11 = arr[row1 + x0 + 1];
      const top = v00 + (v10 - v00) * cfx;
      const bottom = v01 + (v11 - v01) * cfx;
      return top + (bottom - top) * cfy;
    }

    const x = this.resolveCoord(worldX - half, this.width) * invCs;
    const y = this.resolveCoord(worldY - half, this.height) * invCs;

    const x0Raw = x | 0;
    const y0Raw = y | 0;
    const x0 = x0Raw < cols ? x0Raw : cols - 1;
    const y0 = y0Raw < rows ? y0Raw : rows - 1;
    const fx = x - x0;
    const fy = y - y0;
    const cfx = fx > 0 ? (fx < 1 ? fx : 1) : 0;
    const cfy = fy > 0 ? (fy < 1 ? fy : 1) : 0;

    const x1 = x0 + 1 < cols ? x0 + 1 : 0;
    const y1 = y0 + 1 < rows ? y0 + 1 : 0;

    const row0 = y0 * cols;
    const row1 = y1 * cols;
    const v00 = arr[row0 + x0];
    const v10 = arr[row0 + x1];
    const v01 = arr[row1 + x0];
    const v11 = arr[row1 + x1];

    const top = v00 + (v10 - v00) * cfx;
    const bottom = v01 + (v11 - v01) * cfx;
    return top + (bottom - top) * cfy;
  }

  /** Fast bilinear nutrient sample without rock-check (used along ray segments already cleared against rock). */
  public sampleNutrientFast(worldX: number, worldY: number): number {
    return this.sampleBilinearArray(this.nutrients, worldX, worldY);
  }

  /** Returns the combined blockMask | blockHalo bitmask at cell `(gx, gy)` for O(1) multi-channel checks. */
  public getActiveHaloMaskAtCell(gx: number, gy: number): number {
    const bIdx = (gy >> 4) * this.blockCols + (gx >> 4);
    return this.blockMask[bIdx] | this.blockHalo[bIdx];
  }

  /** Checks in O(1) whether the sparse 16x16 block halo around a world coordinate has active channel signal. */
  public isChannelActiveNear(channel: FieldChannel | 'carcass', worldX: number, worldY: number): boolean {
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return false;
    const gx = this.worldToCellX(worldX);
    const gy = this.worldToCellY(worldY);
    const bIdx = (gy >> 4) * this.blockCols + (gx >> 4);
    const mask =
      channel === 'pheromones'
        ? MASK_P
        : channel === 'hazard'
          ? MASK_H
          : channel === 'carcass'
            ? MASK_K
            : MASK_N;
    return ((this.blockMask[bIdx] | this.blockHalo[bIdx]) & mask) !== 0;
  }

  /** Samples both bilinear value and analytical spatial gradient from a single 4-tap fetch. */
  public sampleFieldAndGradient(
    channel: FieldChannel,
    worldX: number,
    worldY: number,
    out: { value: number; dx: number; dy: number },
  ): { value: number; dx: number; dy: number } {
    const arr = this.getChannelArray(channel);
    const cs = this.cellScale;
    const cols = this.cols;
    const rows = this.rows;
    const half = cs > 1 ? 0.5 * cs : 0;
    const invCs = this.invCellScale;

    let x0: number;
    let y0: number;
    let x1: number;
    let y1: number;
    let cfx: number;
    let cfy: number;

    if (worldX >= cs && worldX < this.width - cs && worldY >= cs && worldY < this.height - cs) {
      const x = (worldX - half) * invCs;
      const y = (worldY - half) * invCs;
      x0 = x | 0;
      y0 = y | 0;
      x1 = x0 + 1;
      y1 = y0 + 1;
      cfx = x - x0;
      cfy = y - y0;
    } else {
      const x = this.resolveCoord(worldX - half, this.width) * invCs;
      const y = this.resolveCoord(worldY - half, this.height) * invCs;
      const x0Raw = x | 0;
      const y0Raw = y | 0;
      x0 = x0Raw < cols ? x0Raw : cols - 1;
      y0 = y0Raw < rows ? y0Raw : rows - 1;
      const fx = x - x0;
      const fy = y - y0;
      cfx = fx > 0 ? (fx < 1 ? fx : 1) : 0;
      cfy = fy > 0 ? (fy < 1 ? fy : 1) : 0;
      x1 = x0 + 1 < cols ? x0 + 1 : 0;
      y1 = y0 + 1 < rows ? y0 + 1 : 0;
    }

    const row0 = y0 * cols;
    const row1 = y1 * cols;
    const v00 = arr[row0 + x0];
    const v10 = arr[row0 + x1];
    const v01 = arr[row1 + x0];
    const v11 = arr[row1 + x1];

    const top = v00 + (v10 - v00) * cfx;
    const bottom = v01 + (v11 - v01) * cfx;
    out.value = top + (bottom - top) * cfy;
    out.dx = (v10 - v00) * (1 - cfy) + (v11 - v01) * cfy;
    out.dy = bottom - top;
    return out;
  }

  /** Bilinearly samples a continuous channel at fractional world coordinates. */
  sampleChannel(channel: FieldChannel, worldX: number, worldY: number): number {
    return this.sampleBilinearArray(this.getChannelArray(channel), worldX, worldY);
  }

  /** Bilinearly samples decaying organic carcass concentration at fractional world coordinates. */
  sampleCarcass(worldX: number, worldY: number): number {
    return this.sampleBilinearArray(this.carcass, worldX, worldY);
  }

  /** Computes finite-difference spatial gradient (dx, dy) for chemotaxis sensors. */
  sampleGradient(
    channel: FieldChannel,
    worldX: number,
    worldY: number,
    out: { dx: number; dy: number } = { dx: 0, dy: 0 },
  ): { dx: number; dy: number } {
    const eps = 0.5 * this.cellScale;
    const right = this.sampleChannel(channel, worldX + eps, worldY);
    const left = this.sampleChannel(channel, worldX - eps, worldY);
    const down = this.sampleChannel(channel, worldX, worldY + eps);
    const up = this.sampleChannel(channel, worldX, worldY - eps);
    out.dx = right - left;
    out.dy = down - up;
    return out;
  }

  /** Computes finite-difference spatial gradient (dx, dy) for scavenging carcass chemotaxis. */
  sampleCarcassGradient(
    worldX: number,
    worldY: number,
    out: { dx: number; dy: number } = { dx: 0, dy: 0 },
  ): { dx: number; dy: number } {
    const eps = 1.0 * this.cellScale;
    const right = this.sampleCarcass(worldX + eps, worldY);
    const left = this.sampleCarcass(worldX - eps, worldY);
    const down = this.sampleCarcass(worldX, worldY + eps);
    const up = this.sampleCarcass(worldX, worldY - eps);
    out.dx = right - left;
    out.dy = down - up;
    return out;
  }

  /** Deposits or clears channel values inside a smooth circular brush in world units. */
  deposit(channel: FieldChannel | 'clear', worldX: number, worldY: number, radius: number, amount: number): void {
    if (
      !Number.isFinite(worldX) ||
      !Number.isFinite(worldY) ||
      !Number.isFinite(radius) ||
      !Number.isFinite(amount) ||
      radius <= 0
    ) {
      return;
    }
    const safeRadius = Math.min(radius, Math.max(0.5, (Math.min(this.width, this.height) - 1) * 0.5));
    const rSq = safeRadius * safeRadius;
    const invTwoSigmaSq = 1.0 / Math.max(0.5, 2.0 * (safeRadius * 0.48) * (safeRadius * 0.48));
    const cs = this.cellScale;
    const invCs = this.invCellScale;

    if (channel === 'clear') {
      this.nutrientSumDirty = true;
      const hadFire = this.activeFireCells > 0;
      const eraseStrength = clamp01(Math.abs(amount));
      if (cs === 1) {
        const rCeil = Math.ceil(safeRadius);
        const cx = Math.floor(worldX);
        const cy = Math.floor(worldY);
        for (let dy = -rCeil; dy <= rCeil; dy++) {
          for (let dx = -rCeil; dx <= rCeil; dx++) {
            const distSq = dx * dx + dy * dy;
            if (distSq > rSq) continue;
            const idx = this.resolveIndex(cx + dx, cy + dy);
            if (idx < 0) continue;
            const keep = 1.0 - eraseStrength * Math.exp(-distSq * invTwoSigmaSq);
            this.nutrients[idx] = clamp01(this.nutrients[idx] * keep);
            this.pheromones[idx] = clamp(this.pheromones[idx] * keep, -1, 1);
            this.hazard[idx] = clamp01(this.hazard[idx] * keep);
            this.carcass[idx] = clamp01(this.carcass[idx] * keep);
            if (this.activeFireCells > 0 && this.fire[idx] > 0) {
              const prevF = this.fire[idx];
              const nextF = clamp01(prevF * keep);
              const storedF = nextF > 0.015 ? nextF : 0;
              this.fire[idx] = storedF;
              if (prevF > 0.015 && storedF === 0 && this.activeFireCells > 0) {
                this.activeFireCells--;
              }
            }
          }
        }
      } else {
        const gxMin = Math.floor((worldX - safeRadius) * invCs);
        const gxMax = Math.floor((worldX + safeRadius) * invCs);
        const gyMin = Math.floor((worldY - safeRadius) * invCs);
        const gyMax = Math.floor((worldY + safeRadius) * invCs);
        for (let gy = gyMin; gy <= gyMax; gy++) {
          const cellCy = (gy + 0.5) * cs;
          const nearY = clamp(worldY, gy * cs, (gy + 1) * cs);
          const bdy = worldY - nearY;
          for (let gx = gxMin; gx <= gxMax; gx++) {
            const nearX = clamp(worldX, gx * cs, (gx + 1) * cs);
            const bdx = worldX - nearX;
            if (bdx * bdx + bdy * bdy > rSq) continue;
            const idx = this.resolveIndex(gx, gy);
            if (idx < 0) continue;
            const cellCx = (gx + 0.5) * cs;
            const distCenterSq = (cellCx - worldX) * (cellCx - worldX) + (cellCy - worldY) * (cellCy - worldY);
            const keep = 1.0 - eraseStrength * Math.exp(-distCenterSq * invTwoSigmaSq);
            this.nutrients[idx] = clamp01(this.nutrients[idx] * keep);
            this.pheromones[idx] = clamp(this.pheromones[idx] * keep, -1, 1);
            this.hazard[idx] = clamp01(this.hazard[idx] * keep);
            this.carcass[idx] = clamp01(this.carcass[idx] * keep);
            if (this.activeFireCells > 0 && this.fire[idx] > 0) {
              const prevF = this.fire[idx];
              const nextF = clamp01(prevF * keep);
              const storedF = nextF > 0.015 ? nextF : 0;
              this.fire[idx] = storedF;
              if (prevF > 0.015 && storedF === 0 && this.activeFireCells > 0) {
                this.activeFireCells--;
              }
            }
          }
        }
      }
      if (hadFire && this.activeFireCells === 0 && this.disturbance.kind === 'wildfire') {
        this.disturbance.remainingTicks = Math.min(this.disturbance.remainingTicks, 1);
      }
      this.markFieldsDirty();
      return;
    }

    const skipRock = channel === 'nutrients' || channel === 'hazard';
    const isSigned = channel === 'pheromones';
    const arr = this.getChannelArray(channel);
    if (cs === 1) {
      const rCeil = Math.ceil(safeRadius);
      const cx = Math.floor(worldX);
      const cy = Math.floor(worldY);
      for (let dy = -rCeil; dy <= rCeil; dy++) {
        for (let dx = -rCeil; dx <= rCeil; dx++) {
          const distSq = dx * dx + dy * dy;
          if (distSq > rSq) continue;
          const idx = this.resolveIndex(cx + dx, cy + dy);
          if (idx < 0 || (skipRock && this.terrain[idx] === TERRAIN_ROCK)) continue;
          const falloff = Math.exp(-distSq * invTwoSigmaSq);
          const prevVal = arr[idx];
          const nextVal = isSigned
            ? clamp(prevVal + amount * falloff, -1, 1)
            : clamp01(prevVal + amount * falloff);
          arr[idx] = nextVal;
          if (nextVal !== prevVal) this.markWrittenCell(arr, idx);
        }
      }
    } else {
      const gxMin = Math.floor((worldX - safeRadius) * invCs);
      const gxMax = Math.floor((worldX + safeRadius) * invCs);
      const gyMin = Math.floor((worldY - safeRadius) * invCs);
      const gyMax = Math.floor((worldY + safeRadius) * invCs);
      if (gxMin === gxMax && gyMin === gyMax) {
        const idx = this.resolveIndex(gxMin, gyMin);
        if (idx >= 0 && !(skipRock && this.terrain[idx] === TERRAIN_ROCK)) {
          const dcx = (gxMin + 0.5) * cs - worldX;
          const dcy = (gyMin + 0.5) * cs - worldY;
          const falloff = Math.exp(-(dcx * dcx + dcy * dcy) * invTwoSigmaSq);
          const prevVal = arr[idx];
          const nextVal = isSigned
            ? clamp(prevVal + amount * falloff, -1, 1)
            : clamp01(prevVal + amount * falloff);
          arr[idx] = nextVal;
          if (nextVal !== prevVal) this.markWrittenCell(arr, idx);
        }
      } else {
        for (let gy = gyMin; gy <= gyMax; gy++) {
          const cellCy = (gy + 0.5) * cs;
          const nearY = clamp(worldY, gy * cs, (gy + 1) * cs);
          const bdy = worldY - nearY;
          for (let gx = gxMin; gx <= gxMax; gx++) {
            const nearX = clamp(worldX, gx * cs, (gx + 1) * cs);
            const bdx = worldX - nearX;
            if (bdx * bdx + bdy * bdy > rSq) continue;
            const idx = this.resolveIndex(gx, gy);
            if (idx < 0 || (skipRock && this.terrain[idx] === TERRAIN_ROCK)) continue;
            const cellCx = (gx + 0.5) * cs;
            const distCenterSq = (cellCx - worldX) * (cellCx - worldX) + (cellCy - worldY) * (cellCy - worldY);
            const falloff = Math.exp(-distCenterSq * invTwoSigmaSq);
            const prevVal = arr[idx];
            const nextVal = isSigned
              ? clamp(prevVal + amount * falloff, -1, 1)
              : clamp01(prevVal + amount * falloff);
            arr[idx] = nextVal;
            if (nextVal !== prevVal) this.markWrittenCell(arr, idx);
          }
        }
      }
    }
    this.markFieldsDirty();
  }

  /**
   * Strictly conservative biomass removal: subtracts proportionally within world radius
   * up to maxAmount and returns exact total biomass subtracted (`sum(deltaConc) * cellArea`).
   */
  private consumeFromArray(
    arr: Float32Array,
    worldX: number,
    worldY: number,
    radius: number,
    maxAmount: number,
  ): number {
    if (
      !Number.isFinite(worldX) ||
      !Number.isFinite(worldY) ||
      !Number.isFinite(radius) ||
      !Number.isFinite(maxAmount) ||
      radius <= 0 ||
      maxAmount <= 0
    ) {
      return 0;
    }

    const safeRadius = Math.min(radius, Math.max(0.5, (Math.min(this.width, this.height) - 1) * 0.5));
    const rSq = safeRadius * safeRadius;
    const cs = this.cellScale;
    const invCs = this.invCellScale;
    const markNutr = arr === this.nutrients;

    if (cs === 1) {
      const rCeil = Math.ceil(safeRadius);
      const cx = Math.floor(worldX);
      const cy = Math.floor(worldY);
      let totalAvailable = 0;
      for (let dy = -rCeil; dy <= rCeil; dy++) {
        for (let dx = -rCeil; dx <= rCeil; dx++) {
          if (dx * dx + dy * dy > rSq) continue;
          const idx = this.resolveIndex(cx + dx, cy + dy);
          if (idx < 0) continue;
          const v = arr[idx];
          if (v > 0) totalAvailable += v;
        }
      }
      if (totalAvailable <= 1e-12) return 0;

      const fraction = Math.min(1.0, maxAmount / totalAvailable);
      let consumed = 0;
      for (let dy = -rCeil; dy <= rCeil; dy++) {
        for (let dx = -rCeil; dx <= rCeil; dx++) {
          if (dx * dx + dy * dy > rSq) continue;
          const idx = this.resolveIndex(cx + dx, cy + dy);
          if (idx < 0) continue;
          const before = arr[idx];
          if (before <= 0) continue;
          const after = before - before * fraction;
          arr[idx] = after > 0 ? after : 0;
          const diff = before - arr[idx];
          consumed += diff;
          if (markNutr && diff > 0) {
            const gy = (idx / this.cols) | 0;
            const gx = idx - gy * this.cols;
            this.blockSumDirty[(gy >> 4) * this.blockCols + (gx >> 4)] = 1;
            this.anyBlockSumDirty = true;
          }
        }
      }
      if (consumed > 0) this.markFieldsDirty();
      return consumed;
    }

    const gxMin = Math.floor((worldX - safeRadius) * invCs);
    const gxMax = Math.floor((worldX + safeRadius) * invCs);
    const gyMin = Math.floor((worldY - safeRadius) * invCs);
    const gyMax = Math.floor((worldY + safeRadius) * invCs);
    if (gxMin === gxMax && gyMin === gyMax) {
      const idx = this.resolveIndex(gxMin, gyMin);
      if (idx < 0) return 0;
      const before = arr[idx];
      if (before <= 0) return 0;
      const takeConc = Math.min(before, maxAmount * this.invCellArea);
      const after = before - takeConc;
      arr[idx] = after > 0 ? after : 0;
      const diff = before - arr[idx];
      const taken = diff * this.cellArea;
      if (taken > 0) {
        this.markFieldsDirty();
        if (markNutr) {
          const gy = (idx / this.cols) | 0;
          const gx = idx - gy * this.cols;
          this.blockSumDirty[(gy >> 4) * this.blockCols + (gx >> 4)] = 1;
          this.anyBlockSumDirty = true;
        }
      }
      return taken;
    }

    let totalConcAvailable = 0;
    for (let gy = gyMin; gy <= gyMax; gy++) {
      const nearY = clamp(worldY, gy * cs, (gy + 1) * cs);
      const bdy = worldY - nearY;
      for (let gx = gxMin; gx <= gxMax; gx++) {
        const nearX = clamp(worldX, gx * cs, (gx + 1) * cs);
        const bdx = worldX - nearX;
        if (bdx * bdx + bdy * bdy > rSq) continue;
        const idx = this.resolveIndex(gx, gy);
        if (idx < 0) continue;
        const v = arr[idx];
        if (v > 0) totalConcAvailable += v;
      }
    }

    const totalBiomassAvailable = totalConcAvailable * this.cellArea;
    if (totalBiomassAvailable <= 1e-12) return 0;

    const fraction = Math.min(1.0, maxAmount / totalBiomassAvailable);
    let consumedConc = 0;
    for (let gy = gyMin; gy <= gyMax; gy++) {
      const nearY = clamp(worldY, gy * cs, (gy + 1) * cs);
      const bdy = worldY - nearY;
      for (let gx = gxMin; gx <= gxMax; gx++) {
        const nearX = clamp(worldX, gx * cs, (gx + 1) * cs);
        const bdx = worldX - nearX;
        if (bdx * bdx + bdy * bdy > rSq) continue;
        const idx = this.resolveIndex(gx, gy);
        if (idx < 0) continue;
        const before = arr[idx];
        if (before <= 0) continue;
        const after = before - before * fraction;
        arr[idx] = after > 0 ? after : 0;
        const diff = before - arr[idx];
        consumedConc += diff;
        if (markNutr && diff > 0) {
          const ry = (idx / this.cols) | 0;
          const rx = idx - ry * this.cols;
          this.blockSumDirty[(ry >> 4) * this.blockCols + (rx >> 4)] = 1;
          this.anyBlockSumDirty = true;
        }
      }
    }

    if (consumedConc > 0) {
      this.markFieldsDirty();
    }
    return consumedConc * this.cellArea;
  }

  /**
   * Strictly conservative nutrient biomass removal: subtracts proportionally within world radius
   * up to maxAmount and returns the exact total biomass subtracted. Never goes negative.
   */
  consumeNutrient(worldX: number, worldY: number, radius: number, maxAmount: number): number {
    return this.consumeFromArray(this.nutrients, worldX, worldY, radius, maxAmount);
  }

  /**
   * Strictly conservative carcass scavenging removal for opportunistic omnivores.
   */
  consumeCarcass(worldX: number, worldY: number, radius: number, maxAmount: number): number {
    return this.consumeFromArray(this.carcass, worldX, worldY, radius, maxAmount);
  }

  private ensureMassScratch(needed: number): void {
    if (needed <= this.massIdxScratch.length) return;
    let nextCap = Math.max(256, this.massIdxScratch.length);
    while (nextCap < needed) nextCap *= 2;
    this.massIdxScratch = new Int32Array(nextCap);
    this.massWeightScratch = new Float64Array(nextCap);
  }

  private addMassToArray(
    arr: Float32Array,
    worldX: number,
    worldY: number,
    radius: number,
    totalMass: number,
    skipRock: boolean,
  ): number {
    if (
      !Number.isFinite(worldX) ||
      !Number.isFinite(worldY) ||
      !Number.isFinite(radius) ||
      !Number.isFinite(totalMass) ||
      radius <= 0 ||
      totalMass <= 0
    ) {
      return 0;
    }

    const safeRadius = Math.min(radius, Math.max(0.5, (Math.min(this.width, this.height) - 1) * 0.5));
    const rSq = safeRadius * safeRadius;
    const invTwoSigmaSq = 1.0 / Math.max(0.5, 2.0 * (safeRadius * 0.48) * (safeRadius * 0.48));
    const cs = this.cellScale;
    const invCs = this.invCellScale;

    if (cs === 1) {
      const rCeil = Math.ceil(safeRadius);
      const cx = Math.floor(worldX);
      const cy = Math.floor(worldY);
      const maxCells = (rCeil * 2 + 1) * (rCeil * 2 + 1);
      this.ensureMassScratch(maxCells);
      const idxBuf = this.massIdxScratch;
      const wBuf = this.massWeightScratch;
      let mCount = 0;
      let weightSum = 0;
      for (let dy = -rCeil; dy <= rCeil; dy++) {
        for (let dx = -rCeil; dx <= rCeil; dx++) {
          const distSq = dx * dx + dy * dy;
          if (distSq > rSq) continue;
          const idx = this.resolveIndex(cx + dx, cy + dy);
          if (idx < 0 || (skipRock && this.terrain[idx] === TERRAIN_ROCK)) continue;
          const wRaw = Math.exp(-distSq * invTwoSigmaSq);
          idxBuf[mCount] = idx;
          wBuf[mCount] = wRaw;
          mCount++;
          weightSum += wRaw;
        }
      }
      if (weightSum <= 1e-12) return 0;

      let added = 0;
      for (let m = 0; m < mCount; m++) {
        const idx = idxBuf[m];
        const w = wBuf[m] / weightSum;
        const before = arr[idx];
        const next = clamp01(before + totalMass * w);
        arr[idx] = next;
        if (next > 0) this.markWrittenCell(arr, idx);
        added += next - before;
      }
      if (added > 0) this.markFieldsDirty();
      return added;
    }

    const gxMin = Math.floor((worldX - safeRadius) * invCs);
    const gxMax = Math.floor((worldX + safeRadius) * invCs);
    const gyMin = Math.floor((worldY - safeRadius) * invCs);
    const gyMax = Math.floor((worldY + safeRadius) * invCs);
    const maxCells = Math.max(1, (gxMax - gxMin + 1) * (gyMax - gyMin + 1));
    this.ensureMassScratch(maxCells);
    const idxBuf = this.massIdxScratch;
    const wBuf = this.massWeightScratch;
    let mCount = 0;
    let weightSum = 0;
    for (let gy = gyMin; gy <= gyMax; gy++) {
      const cellCy = (gy + 0.5) * cs;
      const nearY = clamp(worldY, gy * cs, (gy + 1) * cs);
      const bdy = worldY - nearY;
      for (let gx = gxMin; gx <= gxMax; gx++) {
        const nearX = clamp(worldX, gx * cs, (gx + 1) * cs);
        const bdx = worldX - nearX;
        if (bdx * bdx + bdy * bdy > rSq) continue;
        const idx = this.resolveIndex(gx, gy);
        if (idx < 0 || (skipRock && this.terrain[idx] === TERRAIN_ROCK)) continue;
        const cellCx = (gx + 0.5) * cs;
        const distCenterSq = (cellCx - worldX) * (cellCx - worldX) + (cellCy - worldY) * (cellCy - worldY);
        const wRaw = Math.exp(-distCenterSq * invTwoSigmaSq);
        idxBuf[mCount] = idx;
        wBuf[mCount] = wRaw;
        mCount++;
        weightSum += wRaw;
      }
    }

    if (weightSum <= 1e-12) return 0;

    const totalConcMass = totalMass * this.invCellArea;
    let addedConc = 0;
    for (let m = 0; m < mCount; m++) {
      const idx = idxBuf[m];
      const w = wBuf[m] / weightSum;
      const before = arr[idx];
      const next = clamp01(before + totalConcMass * w);
      arr[idx] = next;
      if (next > 0) this.markWrittenCell(arr, idx);
      addedConc += next - before;
    }

    if (addedConc > 0) {
      this.markFieldsDirty();
    }
    return addedConc * this.cellArea;
  }

  /**
   * Mass-conserving radial deposit into a field channel (non-rock cells for nutrients & hazard).
   */
  depositMass(
    channel: FieldChannel,
    worldX: number,
    worldY: number,
    radius: number,
    totalMass: number,
  ): number {
    return this.addMassToArray(
      this.getChannelArray(channel),
      worldX,
      worldY,
      radius,
      totalMass,
      channel === 'nutrients' || channel === 'hazard',
    );
  }

  /**
   * Distributes dead organism biomass into the slow-decaying, diffusing carcass layer.
   */
  depositCarcass(
    worldX: number,
    worldY: number,
    radius: number,
    totalCarcassMass: number,
  ): number {
    return this.addMassToArray(this.carcass, worldX, worldY, radius, totalCarcassMass, true);
  }

  /** Probes exact cell values at a world position. */
  probe(worldX: number, worldY: number): CellProbe {
    const safeX = Number.isFinite(worldX) ? worldX : 0;
    const safeY = Number.isFinite(worldY) ? worldY : 0;
    const gx = this.worldToCellX(safeX);
    const gy = this.worldToCellY(safeY);
    const idx = gy * this.cols + gx;
    const tCode = this.terrain[idx] as TerrainCode;
    return {
      x: safeX,
      y: safeY,
      gx,
      gy,
      nutrients: this.nutrients[idx],
      pheromones: this.pheromones[idx],
      hazard: this.hazard[idx],
      fertility: this.fertility[idx],
      floraDefense: this.floraDefense[idx],
      carcass: this.carcass[idx],
      waterProximity: this.waterProximity[idx],
      temperature: this.sampleTemperature(safeX, safeY),
      terrain: TERRAIN_NAMES[tCode] ?? 'barren',
      flowSpeed: Math.hypot(this.flowX[idx], this.flowY[idx]),
      fireIntensity: this.fire[idx],
    };
  }

  /** Computes aggregate statistics, habitable flora coverage, biome richness, patch count, seasonal state, and spatial entropy. */
  computeStats(): GridStats {
    return computeGridStatsHelper(
      this.cols,
      this.rows,
      this.cellCount,
      this.cellArea,
      this.patchCols,
      this.patchRows,
      this.fieldVersion,
      this.terrainVersion,
      this.internalTime,
      this.biomeShifts,
      this.wildfireCount,
      this.activeFireCells,
      this.nutrientPatches.length,
      this.disturbance,
      this.nutrients,
      this.pheromones,
      this.hazard,
      this.carcass,
      this.terrain,
      this.fertility,
      this.floraDefense,
      this.floraVariety,
      this.baseTemp,
      this.fire,
      this.entropyBins,
      this.floraBiomeBins,
      this.patchActiveCounts,
      this.patchVisited,
      this.patchQueue,
      this.statsState,
    );
  }

  /** Packs [nutrients, pheromones, hazard, carcass] into RGBA8 bytes for dynamic GPU upload. */
  packRGBA(target: Uint8Array): void {
    packFieldRGBAHelper(
      this.cellCount,
      this.nutrients,
      this.pheromones,
      this.hazard,
      this.carcass,
      target,
    );
  }

  /** Packs [temperature, activeFireIntensity, 0, 255] into RGBA8 bytes for thermal/fire overlay upload. */
  packAuxRGBA(target: Uint8Array): void {
    this.ensureTempWaveCached();
    packAuxRGBAHelper(
      this.cols,
      this.rows,
      this.cellScale,
      this.baseTemp,
      this.hazard,
      this.fire,
      this.cachedTempWave,
      this.disturbance.kind,
      this.disturbance.intensity,
      this.disturbance.centerX,
      this.disturbance.centerY,
      this.disturbance.radius,
      target,
    );
  }

  /** Packs [terrainCode * 51, waterProximity, fertility, floraVariety] into RGBA8 bytes for static GPU upload. */
  packTerrainRGBA(target: Uint8Array): void {
    packTerrainRGBAHelper(
      this.cellCount,
      this.terrain,
      this.waterProximity,
      this.fertility,
      this.floraVariety,
      target,
    );
  }

  exportBuffers(): {
    nutrients: number[];
    pheromones: number[];
    hazard: number[];
    fertility: number[];
    carcass: number[];
    terrain: number[];
    floraDefense: number[];
    floraVariety: number[];
    fire?: number[];
    grazedCooldown: number[];
    successionProgress: number[];
  } {
    return {
      nutrients: Array.from(this.nutrients),
      pheromones: Array.from(this.pheromones),
      hazard: Array.from(this.hazard),
      fertility: Array.from(this.fertility),
      carcass: Array.from(this.carcass),
      terrain: Array.from(this.terrain),
      floraDefense: Array.from(this.floraDefense),
      floraVariety: Array.from(this.floraVariety),
      ...(this.activeFireCells > 0 ? { fire: Array.from(this.fire) } : {}),
      grazedCooldown: Array.from(this.grazedCooldown),
      successionProgress: Array.from(this.successionProgress),
    };
  }

  exportTypedBuffers(): {
    nutrients: Float32Array;
    pheromones: Float32Array;
    hazard: Float32Array;
    fertility: Float32Array;
    carcass: Float32Array;
    terrain: Uint8Array;
    floraDefense: Float32Array;
    floraVariety: Float32Array;
    fire?: Float32Array;
    grazedCooldown: Uint8Array;
    successionProgress: Int8Array;
  } {
    return {
      nutrients: new Float32Array(this.nutrients),
      pheromones: new Float32Array(this.pheromones),
      hazard: new Float32Array(this.hazard),
      fertility: new Float32Array(this.fertility),
      carcass: new Float32Array(this.carcass),
      terrain: new Uint8Array(this.terrain),
      floraDefense: new Float32Array(this.floraDefense),
      floraVariety: new Float32Array(this.floraVariety),
      ...(this.activeFireCells > 0 ? { fire: new Float32Array(this.fire) } : {}),
      grazedCooldown: new Uint8Array(this.grazedCooldown),
      successionProgress: new Int8Array(this.successionProgress),
    };
  }

  importBuffers(buffers: {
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
  }): void {
    importGridBuffersHelper(this.getInitView(), buffers);
  }
}
