import { Creature } from './Creature.ts';
import {
  createCreatureStepScratch,
  pruneSpeciesFounders,
  stepCreatureDeaths,
  stepCreatureReproduction,
  stepCreatureSensingAndMovement,
  stepCreatureSeparation,
  type CreatureStepEnv,
  type CreatureStepScratch,
} from './CreatureStepHelpers.ts';
import {
  type EcologyStepCounts,
  resolvePredationAndMutualism,
} from './Ecology.ts';
import { EliteArchive } from './EliteArchive.ts';
import {
  buildCreatureInspection,
  computeEngineEvolutionStats,
  parseAndValidateEngineSnapshot,
  serializeEngineSnapshot,
  type EngineSerializeState,
} from './EngineSnapshotIO.ts';
import {
  PRIMORDIAL_BODY_PLANS,
  cloneGenome,
  computeAllometricMaxAge,
  createStarterGenome,
} from './Genome.ts';
import {
  clamp,
  finiteOr,
  wrapPositive,
} from './mathUtils.ts';
import { canonicalEdgeInnovation } from './NeuralNet.ts';
import type { InnovationCounter } from './NeuralNet.ts';
import {
  enforceCreatureBounds,
  enforceObjectBounds,
  resolveCreatureVsTerrainRock,
  resolveObjectVsTerrainRock,
  stepRigidPhysics,
} from './Physics2D.ts';
import { SeededRNG, deriveSubSeed } from './prng.ts';
import {
  DEFAULT_WORLD_HEIGHT,
  DEFAULT_WORLD_WIDTH,
  FIELD_PARAM_KEYS,
  MAX_CELL_SCALE,
  MAX_SNAPSHOT_CREATURES,
  MAX_SNAPSHOT_OBJECTS,
  MAX_WORLD_DIM,
  REFERENCE_AREA_CELLS,
  WORLD_PRESETS,
  cloneFieldParams,
  isFieldParamInPhysicalRange,
  pickFiniteFieldParams,
  resolveDefaultCellScale,
} from './presets.ts';
import { SpatialHash, toroidalDelta } from './SpatialHash.ts';
import {
  TERRAIN_FERTILE,
  TERRAIN_REFUGE,
  TERRAIN_ROCK,
  computeCircadianState,
  computeSeasonState,
} from './Terrain.ts';
import type {
  BrushOp,
  CellProbe,
  CreatureInspectionData,
  DietKind,
  EcologyRuleContext,
  EcologyRuleHook,
  EcologyRuleOutput,
  EvolutionStats,
  FieldParams,
  Genome,
  HistorySample,
  PresetId,
  RigidObject,
  RigidShape,
  RulePatch,
  SnapshotUIMeta,
  TelemetrySnapshot,
  WorldConfig,
  WorldSnapshot,
  WorldSnapshotV2,
} from './types.ts';
import { WorldGrid } from './WorldGrid.ts';

export interface EngineInitOptions {
  width?: number;
  height?: number;
  cellScale?: number;
  seed?: number;
  preset?: PresetId;
  initialPopulation?: number;
  maxPopulation?: number;
  initialObjects?: number;
}

const OBJECT_COLORS = ['#64748b', '#475569', '#52525b', '#4b5563', '#6b7280'];
const HISTORY_INTERVAL = 15;
const MAX_HISTORY_POINTS = 240;

function normalizeSeed(raw: number | undefined, fallback: number): number {
  return raw !== undefined && Number.isFinite(raw) ? Math.trunc(raw) >>> 0 : fallback >>> 0;
}
export { MAX_SNAPSHOT_OBJECTS };

/**
 * Pure headless orchestrator for EvoSlab.
 * Can execute identically in a browser animation loop or a headless Node.js worker.
 */
export class SimulationEngine {
  config: WorldConfig;
  rng!: SeededRNG;
  grid!: WorldGrid;
  tick = 0;
  paused = false;
  speed = 1;

  private defaultWidth: number;
  private defaultHeight: number;
  private defaultCellScale: number;
  private readonly explicitInitialPopulation?: number;
  private readonly explicitMaxPopulation?: number;
  private readonly explicitInitialObjects?: number;

  initialPopulation: number;
  maxPopulation: number;
  initialObjects: number;
  minPopulation: number;
  enableAntiExtinction: boolean;

  creatures: Creature[] = [];
  rigidObjects: RigidObject[] = [];
  eliteArchive = new EliteArchive();
  history: HistorySample[] = [];
  private spatialHash!: SpatialHash;
  private objectHash!: SpatialHash;

  private nextCreatureId = 1;
  private nextObjectId = 1;
  private nextInnovationId = 1;
  private readonly innovationTracker: InnovationCounter;

  totalBirths = 0;
  asexualBirths = 0;
  sexualBirths = 0;

  private ecologyRuleHook: EcologyRuleHook | null = null;
  activeEnergyDrainMultiplier = 1.0;
  lastRuleError: string | null = null;
  activeRulePatch: RulePatch | null = null;
  totalDeaths = 0;
  maxGeneration = 1;
  totalObjectInteractions = 0;
  totalPredationEvents = 0;
  totalSignalEvents = 0;
  antiExtinctionInjections = 0;
  starvationDeaths = 0;
  predationDeaths = 0;
  hazardDeaths = 0;
  diseaseDeaths = 0;
  oldAgeDeaths = 0;
  private activeTribeSignals = 0;
  private speciesFounders = new Map<string, Genome>();
  private nextSpeciesSeq = 1;
  totalMigrations = 0;
  packKillCount = 0;
  totalSymbiosisEvents = 0;
  totalSeedDispersals = 0;
  aposematicAvoids = 0;
  totalParasiteEvents = 0;
  primaryAssimilatedFlux = 0;
  secondaryAssimilatedFlux = 0;

  // Coarse spatial density & nutrient grid for O(N) regional pressure & smart migration
  private densityBin = 16;
  private densityCols = 1;
  private densityRows = 1;
  private densityAll = new Float32Array(1);
  private densityHerb = new Float32Array(1);
  private densityOmni = new Float32Array(1);
  private densityCarn = new Float32Array(1);
  private coarseNutrient = new Float32Array(1);

  // Reusable scratch buffers for zero-GC stepping
  private readonly neighborBuf: number[] = [];
  private readonly rigidProbeBuf: number[] = [];
  private readonly rigidObjRadiiBuf: number[] = [];
  private historyVersion = 0;
  private cachedHistoryVersion = -1;
  private cachedHistorySnapshot: HistorySample[] = [];
  private fieldParamsVersion = 0;
  private cachedFieldParamsVersion = -1;
  private cachedFieldParams!: FieldParams;
  private readonly seasonScratch = computeSeasonState(0);
  private readonly circadianScratch = computeCircadianState(0);
  private readonly ecoCountsScratch: EcologyStepCounts = {
    predationEvents: 0,
    predationKills: 0,
    packKills: 0,
    signalEvents: 0,
    activeTribeSignals: 0,
    symbiosisEvents: 0,
    aposematicAvoids: 0,
    parasiteEvents: 0,
    secondaryAssimilatedEnergy: 0,
  };
  private readonly historyLineages = new Set<string>();
  private readonly snapshotView: EngineSerializeState;
  private readonly stepScratch: CreatureStepScratch = createCreatureStepScratch();
  private readonly stepEnv: CreatureStepEnv;

  constructor(options: EngineInitOptions = {}) {
    const preset: PresetId = options.preset ?? 'balanced_oasis';
    const presetDef = WORLD_PRESETS[preset];
    const worldW = Math.min(MAX_WORLD_DIM, Math.max(4, Math.floor(finiteOr(options.width, DEFAULT_WORLD_WIDTH))));
    const worldH = Math.min(MAX_WORLD_DIM, Math.max(4, Math.floor(finiteOr(options.height, DEFAULT_WORLD_HEIGHT))));
    const resolvedCellScale =
      options.cellScale !== undefined
        ? clamp(Math.floor(finiteOr(options.cellScale, 1)), 1, MAX_CELL_SCALE)
        : resolveDefaultCellScale(worldW, worldH);
    this.defaultWidth = worldW;
    this.defaultHeight = worldH;
    this.defaultCellScale = resolvedCellScale;
    this.explicitInitialPopulation = options.initialPopulation;
    this.explicitMaxPopulation = options.maxPopulation;
    this.explicitInitialObjects = options.initialObjects;

    const defaults = this.computeDefaultPopCounts(worldW, worldH);
    this.initialPopulation = options.initialPopulation ?? defaults.initialPopulation;
    this.maxPopulation = options.maxPopulation ?? defaults.maxPopulation;
    this.initialObjects = options.initialObjects ?? defaults.initialObjects;
    this.minPopulation = 0;
    // Closed-loop ecology: natural animal spawning after world creation is disabled.
    this.enableAntiExtinction = false;

    this.config = {
      width: worldW,
      height: worldH,
      cellScale: resolvedCellScale,
      seed: normalizeSeed(options.seed, 202612),
      boundary: presetDef.boundary,
      preset,
      fieldParams: cloneFieldParams(presetDef.fieldParams),
    };

    this.innovationTracker = {
      nextId: () => this.nextInnovationId++,
      edgeInnovation: (fromNode: number, toNode: number) => {
        const id = canonicalEdgeInnovation(fromNode, toNode);
        if (id >= this.nextInnovationId) {
          this.nextInnovationId = id + 1;
        }
        return id;
      },
    };

    const self = this;
    this.snapshotView = {
      get tick() { return self.tick; },
      get paused() { return self.paused; },
      get speed() { return self.speed; },
      get config() { return self.config; },
      get maxPopulation() { return self.maxPopulation; },
      get minPopulation() { return self.minPopulation; },
      get rng() { return self.rng; },
      get history() { return self.history; },
      get creatures() { return self.creatures; },
      get rigidObjects() { return self.rigidObjects; },
      get grid() { return self.grid; },
      get eliteArchive() { return self.eliteArchive; },
      get speciesFounders() { return self.speciesFounders; },
      get maxGeneration() { return self.maxGeneration; },
      get totalBirths() { return self.totalBirths; },
      get asexualBirths() { return self.asexualBirths; },
      get sexualBirths() { return self.sexualBirths; },
      get totalDeaths() { return self.totalDeaths; },
      get totalObjectInteractions() { return self.totalObjectInteractions; },
      get totalPredationEvents() { return self.totalPredationEvents; },
      get totalSignalEvents() { return self.totalSignalEvents; },
      get antiExtinctionInjections() { return self.antiExtinctionInjections; },
      get activeTribeSignals() { return self.activeTribeSignals; },
      get starvationDeaths() { return self.starvationDeaths; },
      get predationDeaths() { return self.predationDeaths; },
      get hazardDeaths() { return self.hazardDeaths; },
      get diseaseDeaths() { return self.diseaseDeaths; },
      get oldAgeDeaths() { return self.oldAgeDeaths; },
      get totalMigrations() { return self.totalMigrations; },
      get packKillCount() { return self.packKillCount; },
      get totalSymbiosisEvents() { return self.totalSymbiosisEvents; },
      get totalSeedDispersals() { return self.totalSeedDispersals; },
      get aposematicAvoids() { return self.aposematicAvoids; },
      get totalParasiteEvents() { return self.totalParasiteEvents; },
      get primaryAssimilatedFlux() { return self.primaryAssimilatedFlux; },
      get secondaryAssimilatedFlux() { return self.secondaryAssimilatedFlux; },
      get nextCreatureId() { return self.nextCreatureId; },
      get nextObjectId() { return self.nextObjectId; },
      get nextInnovationId() { return self.nextInnovationId; },
      get nextSpeciesSeq() { return self.nextSpeciesSeq; },
    };

    this.stepEnv = {
      scratch: this.stepScratch,
      neighborBuf: this.neighborBuf,
      rigidProbeBuf: this.rigidProbeBuf,
      rigidObjRadiiBuf: this.rigidObjRadiiBuf,
      get grid() { return self.grid; },
      get rng() { return self.rng; },
      get spatialHash() { return self.spatialHash; },
      get objectHash() { return self.objectHash; },
      get creatures() { return self.creatures; },
      get rigidObjects() { return self.rigidObjects; },
      get eliteArchive() { return self.eliteArchive; },
      get speciesFounders() { return self.speciesFounders; },
      get innovationTracker() { return self.innovationTracker; },
      get tick() { return self.tick; },
      get maxPopulation() { return self.maxPopulation; },
      get activeEnergyDrainMultiplier() { return self.activeEnergyDrainMultiplier; },
      get totalMigrations() { return self.totalMigrations; },
      set totalMigrations(v: number) { self.totalMigrations = v; },
      get totalSeedDispersals() { return self.totalSeedDispersals; },
      set totalSeedDispersals(v: number) { self.totalSeedDispersals = v; },
      get aposematicAvoids() { return self.aposematicAvoids; },
      set aposematicAvoids(v: number) { self.aposematicAvoids = v; },
      get totalDeaths() { return self.totalDeaths; },
      set totalDeaths(v: number) { self.totalDeaths = v; },
      get oldAgeDeaths() { return self.oldAgeDeaths; },
      set oldAgeDeaths(v: number) { self.oldAgeDeaths = v; },
      get predationDeaths() { return self.predationDeaths; },
      set predationDeaths(v: number) { self.predationDeaths = v; },
      get hazardDeaths() { return self.hazardDeaths; },
      set hazardDeaths(v: number) { self.hazardDeaths = v; },
      get diseaseDeaths() { return self.diseaseDeaths; },
      set diseaseDeaths(v: number) { self.diseaseDeaths = v; },
      get starvationDeaths() { return self.starvationDeaths; },
      set starvationDeaths(v: number) { self.starvationDeaths = v; },
      get nextCreatureId() { return self.nextCreatureId; },
      set nextCreatureId(v: number) { self.nextCreatureId = v; },
      get totalBirths() { return self.totalBirths; },
      set totalBirths(v: number) { self.totalBirths = v; },
      get sexualBirths() { return self.sexualBirths; },
      set sexualBirths(v: number) { self.sexualBirths = v; },
      get asexualBirths() { return self.asexualBirths; },
      set asexualBirths(v: number) { self.asexualBirths = v; },
      get maxGeneration() { return self.maxGeneration; },
      set maxGeneration(v: number) { self.maxGeneration = v; },
      get nextSpeciesSeq() { return self.nextSpeciesSeq; },
      set nextSpeciesSeq(v: number) { self.nextSpeciesSeq = v; },
      sampleCoarseDensity: (x, y, kind) => self.sampleCoarseDensity(x, y, kind),
      sampleCoarseTriplet: (x, y, out) => self.sampleCoarseTriplet(x, y, out),
      isSpotClear: (worldX, worldY, radius, allowWater) =>
        self.isSpotClear(worldX, worldY, radius, allowWater),
      findNearestTraversableSpot: (worldX, worldY, radius, preferDryLand) =>
        self.findNearestTraversableSpot(worldX, worldY, radius, preferDryLand),
    };

    this.initFreshWorld();
  }

  /** Exposes the live SpatialHash populated for creatures in world space. */
  public getSpatialHash(): SpatialHash {
    return this.spatialHash;
  }

  private computeDefaultPopCounts(
    worldW: number,
    worldH: number,
  ): {
    initialPopulation: number;
    maxPopulation: number;
    initialObjects: number;
  } {
    const refAreaScale = Math.max(0.25, (worldW * worldH) / REFERENCE_AREA_CELLS);
    let maxPopulation: number;
    let initialPopulation: number;
    if (refAreaScale <= 4.0 + 1e-9) {
      maxPopulation = Math.min(MAX_SNAPSHOT_CREATURES, Math.max(120, Math.round(260 * refAreaScale)));
      initialPopulation = Math.min(
        maxPopulation,
        Math.max(24, Math.round(84 * Math.pow(refAreaScale, 0.68))),
      );
    } else {
      const supra = refAreaScale / 4.0;
      maxPopulation = Math.min(
        MAX_SNAPSHOT_CREATURES,
        Math.max(120, Math.round(1040 * Math.pow(supra, 0.42))),
      );
      initialPopulation = Math.min(
        maxPopulation,
        Math.max(24, Math.round(216 * Math.pow(supra, 0.32))),
      );
    }
    const initialObjects =
      initialPopulation > 0
        ? Math.min(MAX_SNAPSHOT_OBJECTS, Math.round(18 * Math.sqrt(refAreaScale)))
        : 0;
    return { initialPopulation, maxPopulation, initialObjects };
  }

  private syncSpatialHashes(): void {
    this.spatialHash.ensureCapacity(this.creatures.length);
    this.spatialHash.clear();
    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      this.spatialHash.insert(i, c.x, c.y);
    }
    this.objectHash.ensureCapacity(this.rigidObjects.length);
    this.objectHash.clear();
    for (let i = 0; i < this.rigidObjects.length; i++) {
      const o = this.rigidObjects[i];
      this.objectHash.insert(i, o.x, o.y);
    }
  }

  private initFreshWorld(): void {
    const seed = this.config.seed;
    const terrainRng = new SeededRNG(deriveSubSeed(seed, 'terrain'));
    const objectRng = new SeededRNG(deriveSubSeed(seed, 'init-objects'));
    const genomeRng = new SeededRNG(deriveSubSeed(seed, 'init-genomes'));
    const placementRng = new SeededRNG(deriveSubSeed(seed, 'init-placement'));

    this.tick = 0;
    this.nextInnovationId = 1;
    this.nextSpeciesSeq = 1;
    this.stepScratch.lastFounderPruneTick = -1;
    this.ecologyRuleHook = null;
    this.activeEnergyDrainMultiplier = 1.0;
    this.lastRuleError = null;
    this.activeRulePatch = null;

    this.rng = new SeededRNG(deriveSubSeed(seed, 'sim-step'));
    this.grid = new WorldGrid(this.config, terrainRng);
    this.fieldParamsVersion++;
    const hashCellSize = Math.max(this.config.width, this.config.height) >= 1200 ? 16 : 8;
    this.spatialHash = new SpatialHash(this.config.width, this.config.height, hashCellSize);
    this.objectHash = new SpatialHash(this.config.width, this.config.height, Math.max(24, hashCellSize * 2));
    this.allocDensityGrid(this.config.width, this.config.height);
    this.speciesFounders.clear();

    this.spawnInitialObjects(objectRng);
    this.spawnInitialPopulation(genomeRng, placementRng);
    this.syncSpatialHashes();
    this.history = [];
    this.historyVersion++;
    this.recordHistorySample();
  }

  private allocDensityGrid(w: number, h: number): void {
    const bin = Math.max(w, h) >= 1200 ? 36 : 16;
    this.densityBin = bin;
    const cols = Math.max(1, Math.ceil(w / bin));
    const rows = Math.max(1, Math.ceil(h / bin));
    const total = cols * rows;
    this.densityCols = cols;
    this.densityRows = rows;
    if (this.densityAll.length !== total) {
      this.densityAll = new Float32Array(total);
      this.densityHerb = new Float32Array(total);
      this.densityOmni = new Float32Array(total);
      this.densityCarn = new Float32Array(total);
      this.coarseNutrient = new Float32Array(total);
    } else {
      this.densityAll.fill(0);
      this.densityHerb.fill(0);
      this.densityOmni.fill(0);
      this.densityCarn.fill(0);
      this.coarseNutrient.fill(0);
    }
  }

  private rebuildDensityGrid(): void {
    this.densityAll.fill(0);
    this.densityHerb.fill(0);
    this.densityOmni.fill(0);
    this.densityCarn.fill(0);
    const bin = this.densityBin;
    const cols = this.densityCols;
    const rows = this.densityRows;
    const grid = this.grid;
    const w = grid.width;
    const h = grid.height;
    const gCols = grid.cols;
    const nutrients = grid.nutrients;
    for (let cy = 0; cy < rows; cy++) {
      const sy = Math.min(h - 1, cy * bin + (bin >> 1));
      const gy = grid.worldToCellY(sy);
      const rowOff = cy * cols;
      const gOff = gy * gCols;
      for (let cx = 0; cx < cols; cx++) {
        const sx = Math.min(w - 1, cx * bin + (bin >> 1));
        const gx = grid.worldToCellX(sx);
        this.coarseNutrient[rowOff + cx] = nutrients[gOff + gx];
      }
    }

    const creatures = this.creatures;
    for (let i = 0; i < creatures.length; i++) {
      const c = creatures[i];
      const cx = Math.min(cols - 1, Math.max(0, Math.floor(c.x / bin)));
      const cy = Math.min(rows - 1, Math.max(0, Math.floor(c.y / bin)));
      const idx = cy * cols + cx;
      this.densityAll[idx] += 1;
      if (c.traits.dietKind === 'carnivore') {
        this.densityCarn[idx] += 1;
      } else if (c.traits.dietKind === 'omnivore') {
        this.densityOmni[idx] += 1;
      } else {
        this.densityHerb[idx] += 1;
      }
    }
  }

  private sampleCoarseDensity(
    x: number,
    y: number,
    kind: 'all' | 'herb' | 'omni' | 'carn' | 'nutrient',
  ): number {
    const bin = this.densityBin;
    const cols = this.densityCols;
    const rows = this.densityRows;
    let gx = Math.floor(x / bin);
    let gy = Math.floor(y / bin);
    if (gx < 0 || gx >= cols) gx = ((gx % cols) + cols) % cols;
    if (gy < 0 || gy >= rows) gy = ((gy % rows) + rows) % rows;
    const arr =
      kind === 'herb'
        ? this.densityHerb
        : kind === 'omni'
          ? this.densityOmni
          : kind === 'carn'
            ? this.densityCarn
            : kind === 'nutrient'
              ? this.coarseNutrient
              : this.densityAll;
    const x0 = gx > 0 ? gx - 1 : cols - 1;
    const x2 = gx + 1 < cols ? gx + 1 : 0;
    const r0 = (gy > 0 ? gy - 1 : rows - 1) * cols;
    const r1 = gy * cols;
    const r2 = (gy + 1 < rows ? gy + 1 : 0) * cols;
    const sum =
      arr[r1 + gx] +
      (arr[r0 + x0] + arr[r0 + gx] + arr[r0 + x2] +
        arr[r1 + x0] + arr[r1 + x2] +
        arr[r2 + x0] + arr[r2 + gx] + arr[r2 + x2]) *
        0.45;
    if (kind === 'nutrient') {
      return sum / 4.6;
    }
    return sum;
  }

  private sampleCoarseTriplet(
    x: number,
    y: number,
    out: { herb: number; omni: number; carn: number },
  ): void {
    const bin = this.densityBin;
    const cols = this.densityCols;
    const rows = this.densityRows;
    let gx = Math.floor(x / bin);
    let gy = Math.floor(y / bin);
    if (gx < 0 || gx >= cols) gx = ((gx % cols) + cols) % cols;
    if (gy < 0 || gy >= rows) gy = ((gy % rows) + rows) % rows;
    const x0 = gx > 0 ? gx - 1 : cols - 1;
    const x2 = gx + 1 < cols ? gx + 1 : 0;
    const r0 = (gy > 0 ? gy - 1 : rows - 1) * cols;
    const r1 = gy * cols;
    const r2 = (gy + 1 < rows ? gy + 1 : 0) * cols;
    const dH = this.densityHerb;
    const dO = this.densityOmni;
    const dC = this.densityCarn;
    out.herb =
      dH[r1 + gx] +
      (dH[r0 + x0] + dH[r0 + gx] + dH[r0 + x2] +
        dH[r1 + x0] + dH[r1 + x2] +
        dH[r2 + x0] + dH[r2 + gx] + dH[r2 + x2]) *
        0.45;
    out.omni =
      dO[r1 + gx] +
      (dO[r0 + x0] + dO[r0 + gx] + dO[r0 + x2] +
        dO[r1 + x0] + dO[r1 + x2] +
        dO[r2 + x0] + dO[r2 + gx] + dO[r2 + x2]) *
        0.45;
    out.carn =
      dC[r1 + gx] +
      (dC[r0 + x0] + dC[r0 + gx] + dC[r0 + x2] +
        dC[r1 + x0] + dC[r1 + x2] +
        dC[r2 + x0] + dC[r2 + gx] + dC[r2 + x2]) *
        0.45;
  }

  private clampOrWrapPosition(c: Creature): void {
    enforceCreatureBounds(c, this.grid.width, this.grid.height, this.grid.boundary);
  }

  private isSpotClear(
    worldX: number,
    worldY: number,
    radius: number,
    allowWater = true,
  ): boolean {
    if (
      !Number.isFinite(worldX) ||
      !Number.isFinite(worldY) ||
      !Number.isFinite(radius) ||
      radius < 0
    ) {
      return false;
    }
    const w = this.grid.width;
    const h = this.grid.height;
    const toroidal = true;

    const x = wrapPositive(worldX, w);
    const y = wrapPositive(worldY, h);

    if (!this.grid.isCircleClearOfTerrain(x, y, radius + 0.25, !allowWater)) {
      return false;
    }

    for (let i = 0; i < this.rigidObjects.length; i++) {
      const obj = this.rigidObjects[i];
      const objR = obj.shape === 'circle' ? obj.halfW : Math.hypot(obj.halfW, obj.halfH);
      const dx = toroidalDelta(obj.x, x, w, toroidal);
      const dy = toroidalDelta(obj.y, y, h, toroidal);
      const minDist = radius + objR + 0.25;
      if (dx * dx + dy * dy < minDist * minDist) return false;
    }

    return true;
  }

  private findNearestTraversableSpot(
    worldX: number,
    worldY: number,
    radius: number,
    preferDryLand = false,
  ): { x: number; y: number } | null {
    if (
      !Number.isFinite(worldX) ||
      !Number.isFinite(worldY) ||
      !Number.isFinite(radius) ||
      radius < 0
    ) {
      return null;
    }
    const w = this.grid.width;
    const h = this.grid.height;
    const wrapPos = (vx: number, vy: number) => ({
      x: wrapPositive(vx, w),
      y: wrapPositive(vy, h),
    });

    const passes = preferDryLand ? [false, true] : [true];
    for (const allowWater of passes) {
      const direct = wrapPos(worldX, worldY);
      if (this.isSpotClear(direct.x, direct.y, radius, allowWater)) {
        return direct;
      }

      const radii = [1.5, 3, 5, 7.5, 11, 15, 20];
      for (let ri = 0; ri < radii.length; ri++) {
        const ringR = radii[ri];
        const steps = ri < 2 ? 10 : 16;
        for (let s = 0; s < steps; s++) {
          const ang = (s / steps) * Math.PI * 2;
          const pt = wrapPos(worldX + Math.cos(ang) * ringR, worldY + Math.sin(ang) * ringR);
          if (this.isSpotClear(pt.x, pt.y, radius, allowWater)) {
            return pt;
          }
        }
      }
    }
    return null;
  }

  private pickSafeSpawnPos(
    rng: SeededRNG,
    preferFood = true,
    radius = 1.25,
  ): { x: number; y: number } {
    const w = this.grid.width;
    const h = this.grid.height;
    const minX = 0;
    const maxX = w;
    const minY = 0;
    const maxY = h;
    let fallback: { x: number; y: number } | null = null;

    for (let attempt = 0; attempt < 18; attempt++) {
      const tx = rng.range(minX, maxX);
      const ty = rng.range(minY, maxY);
      const tCode = this.grid.getTerrainAt(tx, ty);
      if (!this.isSpotClear(tx, ty, radius, false)) {
        if (!fallback && this.isSpotClear(tx, ty, radius, true)) {
          fallback = { x: tx, y: ty };
        }
        continue;
      }
      if (!fallback) fallback = { x: tx, y: ty };
      const nVal = this.grid.sampleChannel('nutrients', tx, ty);
      const hVal = this.grid.sampleChannel('hazard', tx, ty);
      const isGoodLand = tCode === TERRAIN_FERTILE || tCode === TERRAIN_REFUGE;
      if (preferFood) {
        if ((nVal > 0.14 || isGoodLand) && hVal < 0.25) {
          return { x: tx, y: ty };
        }
      } else if (tCode !== TERRAIN_ROCK && hVal < 0.28) {
        return { x: tx, y: ty };
      }
    }

    if (fallback) return fallback;
    return (
      this.findNearestTraversableSpot(w * 0.5, h * 0.5, radius, true) ?? {
        x: w * 0.5,
        y: h * 0.5,
      }
    );
  }

  private spawnInitialObjects(objectRng: SeededRNG): void {
    this.rigidObjects = [];
    this.nextObjectId = 1;
    if (this.initialObjects <= 0) return;

    const w = this.grid.width;
    const h = this.grid.height;
    const xMin = 0;
    const xMax = w;
    const yMin = 0;
    const yMax = h;

    for (let i = 0; i < this.initialObjects; i++) {
      const shape: RigidShape = i % 2 === 0 ? 'box' : 'circle';
      const x = objectRng.range(xMin, xMax);
      const y = objectRng.range(yMin, yMax);
      this.spawnRigidObjectAt(x, y, shape, objectRng);
    }
  }

  /** Spawns a 2D pushable rigid object (box or circle) at a safe traversable world position. */
  spawnRigidObjectAt(
    worldX: number,
    worldY: number,
    shape?: RigidShape,
    rngSource: SeededRNG = this.rng,
  ): RigidObject | null {
    if (this.rigidObjects.length >= MAX_SNAPSHOT_OBJECTS) {
      return null;
    }
    const chosenShape: RigidShape = shape ?? (this.nextObjectId % 2 === 1 ? 'box' : 'circle');
    const isBox = chosenShape === 'box';
    const halfW = isBox ? rngSource.range(2.2, 3.6) : rngSource.range(1.7, 2.7);
    const halfH = isBox ? rngSource.range(1.3, 2.3) : halfW;
    const angle = isBox ? rngSource.range(-Math.PI, Math.PI) : 0;
    const boundR = isBox ? Math.hypot(halfW, halfH) : halfW;

    const safePos = this.findNearestTraversableSpot(worldX, worldY, boundR, false);
    if (!safePos) return null;

    const id = this.nextObjectId++;
    const area = isBox ? 4 * halfW * halfH : Math.PI * halfW * halfW;

    const obj: RigidObject = {
      id,
      shape: chosenShape,
      x: safePos.x,
      y: safePos.y,
      vx: 0,
      vy: 0,
      angle,
      angularVelocity: 0,
      halfW,
      halfH,
      mass: Math.max(2.5, area * 0.35),
      friction: 0.86,
      restitution: 0.35,
      color: OBJECT_COLORS[(id - 1) % OBJECT_COLORS.length],
      pushCount: 0,
    };

    resolveObjectVsTerrainRock(obj, this.grid);
    enforceObjectBounds(obj, this.grid.width, this.grid.height, this.grid.boundary);
    this.rigidObjects.push(obj);
    return obj;
  }

  private spawnInitialPopulation(genomeRng: SeededRNG, placementRng: SeededRNG): void {
    this.creatures = [];
    this.eliteArchive.clear();
    this.nextCreatureId = 1;
    this.totalBirths = 0;
    this.asexualBirths = 0;
    this.sexualBirths = 0;
    this.totalDeaths = 0;
    this.totalObjectInteractions = 0;
    this.totalPredationEvents = 0;
    this.totalSignalEvents = 0;
    this.antiExtinctionInjections = 0;
    this.starvationDeaths = 0;
    this.predationDeaths = 0;
    this.hazardDeaths = 0;
    this.diseaseDeaths = 0;
    this.oldAgeDeaths = 0;
    this.activeTribeSignals = 0;
    this.totalMigrations = 0;
    this.packKillCount = 0;
    this.totalSymbiosisEvents = 0;
    this.totalSeedDispersals = 0;
    this.aposematicAvoids = 0;
    this.totalParasiteEvents = 0;
    this.primaryAssimilatedFlux = 0;
    this.secondaryAssimilatedFlux = 0;
    this.maxGeneration = this.initialPopulation > 0 ? 1 : 0;

    if (this.initialPopulation <= 0) return;

    const lineageCount = Math.min(
      24,
      Math.max(Math.min(8, this.initialPopulation), Math.ceil(this.initialPopulation / 12)),
    );

    // Sub-stream isolation: generate ALL founding genomes from `genomeRng` BEFORE spatial sampling
    // so terrain changes never perturb genetic PRNG sequence and vice versa.
    const plannedFounders: Array<{ cid: number; dietBias: DietKind; genome: Genome }> = [];
    for (let i = 0; i < this.initialPopulation; i++) {
      const lineageIdx = i % lineageCount;
      // Assign ecological pyramid guilds per lineage: ~75% herbivore, ~12.5% omnivore, ~12.5% carnivore
      let dietBias: DietKind = 'herbivore';
      if (lineageIdx % 8 === 1) dietBias = 'carnivore';
      else if (lineageIdx % 8 === 4) dietBias = 'omnivore';

      const prefix = dietBias === 'carnivore' ? 'C' : dietBias === 'omnivore' ? 'O' : 'H';
      const lineageId = `${prefix}${lineageIdx + 1}`;
      const baseHue = (lineageIdx * 360) / lineageCount;
      const cid = this.nextCreatureId++;
      const preferredPlan =
        PRIMORDIAL_BODY_PLANS[lineageIdx % PRIMORDIAL_BODY_PLANS.length];
      const genome = createStarterGenome(
        genomeRng,
        lineageId,
        `g${cid}`,
        baseHue,
        this.innovationTracker,
        dietBias,
        preferredPlan,
      );
      if (!this.speciesFounders.has(genome.speciesId)) {
        this.speciesFounders.set(genome.speciesId, cloneGenome(genome));
      }
      plannedFounders.push({ cid, dietBias, genome });
    }

    for (let i = 0; i < plannedFounders.length; i++) {
      const entry = plannedFounders[i];
      const maxAge = computeAllometricMaxAge(
        entry.genome.baseSize,
        entry.genome.metabolicRate,
        entry.dietBias,
        placementRng.next(),
      );
      const startAge = Math.floor(maxAge * placementRng.range(0.16, 0.30));
      const pos = this.pickSafeSpawnPos(placementRng, entry.dietBias !== 'carnivore', 1.35);
      const creature = new Creature({
        id: entry.cid,
        x: pos.x,
        y: pos.y,
        angle: placementRng.range(-Math.PI, Math.PI),
        maxAge,
        genome: entry.genome,
      });
      creature.age = startAge;
      creature.energy = creature.traits.maxEnergy * 0.74;
      creature.refreshHungerState();
      creature.reproCooldown = placementRng.int(20, 70);
      resolveCreatureVsTerrainRock(creature, this.grid);
      this.clampOrWrapPosition(creature);
      this.creatures.push(creature);
    }
  }

  /** Spawns a new organism safely outside rock/object obstacles (interactive +Organism brush). */
  spawnCreatureAt(
    worldX: number,
    worldY: number,
    dietBias: DietKind = 'herbivore',
  ): Creature | null {
    if (this.creatures.length >= this.maxPopulation) return null;
    const safePos = this.findNearestTraversableSpot(worldX, worldY, 1.35, false);
    if (!safePos) return null;

    const cid = this.nextCreatureId++;
    const hue = this.rng.range(0, 360);
    const lineageId = `U${cid}`;
    const preferredPlan = PRIMORDIAL_BODY_PLANS[this.rng.int(0, PRIMORDIAL_BODY_PLANS.length)];
    const genome = createStarterGenome(
      this.rng,
      lineageId,
      `g${cid}`,
      hue,
      this.innovationTracker,
      dietBias,
      preferredPlan,
    );
    if (!this.speciesFounders.has(genome.speciesId)) {
      this.speciesFounders.set(genome.speciesId, cloneGenome(genome));
      pruneSpeciesFounders(this.stepEnv, genome.speciesId);
    }

    const ageJitter = this.rng.next();
    const creature = new Creature({
      id: cid,
      x: safePos.x,
      y: safePos.y,
      angle: this.rng.range(-Math.PI, Math.PI),
      maxAge: 2000,
      genome,
    });
    creature.maxAge = computeAllometricMaxAge(
      creature.genome.baseSize,
      creature.genome.metabolicRate,
      creature.traits.dietKind,
      ageJitter,
    );
    creature.age = Math.floor(creature.maxAge * 0.16);
    creature.energy = creature.traits.maxEnergy * 0.74;
    creature.refreshHungerState();
    resolveCreatureVsTerrainRock(creature, this.grid);
    this.clampOrWrapPosition(creature);
    this.creatures.push(creature);
    this.spatialHash.ensureCapacity(this.creatures.length);
    this.spatialHash.insert(this.creatures.length - 1, creature.x, creature.y);
    this.maxGeneration = Math.max(this.maxGeneration, genome.generation);
    return creature;
  }

  /** Explicitly user-triggered colony seeding after extinction (never called automatically). */
  reseedColonyManual(count = 8): number {
    const available = Math.max(0, this.maxPopulation - this.creatures.length);
    const target = Math.min(Math.max(0, Math.floor(count)), available);
    if (target <= 0) return 0;
    let spawned = 0;
    for (let i = 0; i < target; i++) {
      const diet: DietKind =
        target >= 3 && i === target - 1
          ? 'carnivore'
          : target >= 2 && i === target - 2
            ? 'omnivore'
            : 'herbivore';
      const pos = this.pickSafeSpawnPos(this.rng, diet !== 'carnivore', 1.35);
      const c = this.spawnCreatureAt(pos.x, pos.y, diet);
      if (c) spawned++;
    }
    return spawned;
  }

  /** Advances the simulation by `ticks` steps (even when paused if explicitly called). */
  step(ticks = 1): void {
    const count = Math.max(0, Math.floor(ticks));
    for (let i = 0; i < count; i++) {
      // Snapshot pre-step transforms only on final sub-tick for smooth UI frame interpolation
      if (i === count - 1) {
        for (let k = 0; k < this.creatures.length; k++) {
          const c = this.creatures[k];
          c.prevX = c.x;
          c.prevY = c.y;
          c.prevAngle = c.angle;
        }
        for (let k = 0; k < this.rigidObjects.length; k++) {
          const o = this.rigidObjects[k];
          o.prevX = o.x;
          o.prevY = o.y;
          o.prevAngle = o.angle;
        }
      }

      let modulated = false;
      this.activeEnergyDrainMultiplier = 1.0;
      if (this.ecologyRuleHook) {
        modulated = this.evaluateAndApplyEcologyHook();
      }
      this.grid.step(1.0);
      this.stepCreatures();
      if (modulated) {
        Object.assign(this.grid.fieldParams, this.config.fieldParams);
        this.activeEnergyDrainMultiplier = 1.0;
      }
      const pushes = stepRigidPhysics(
        this.rigidObjects,
        this.creatures,
        this.grid.width,
        this.grid.height,
        this.grid.boundary,
        this.grid,
        this.spatialHash,
        this.rigidProbeBuf,
        true,
      );
      if (pushes > 0) {
        this.spatialHash.ensureCapacity(this.creatures.length);
        this.spatialHash.clear();
        for (let k = 0; k < this.creatures.length; k++) {
          const cr = this.creatures[k];
          this.spatialHash.insert(k, cr.x, cr.y);
        }
      }
      this.totalObjectInteractions += pushes;
      this.applyAntiExtinctionAndArchive();
      this.tick++;
      if (this.tick % HISTORY_INTERVAL === 0) {
        this.recordHistorySample();
      }
    }
  }

  setEcologyRuleHook(hook: EcologyRuleHook | null): void {
    this.ecologyRuleHook = hook;
    this.lastRuleError = null;
    this.activeEnergyDrainMultiplier = 1.0;
    this.fieldParamsVersion++;
  }

  /**
   * Applies a validated Stage 5 RulePatch (parameter overrides + optional seasonal wave / custom hook).
   * Pure TypeScript — uses zero dynamic eval.
   */
  applySafeRulePatch(
    patch: RulePatch | null,
    customHook: EcologyRuleHook | null = null,
    baseFieldParams?: FieldParams,
  ): void {
    if (baseFieldParams) {
      const presetDefaults = cloneFieldParams(WORLD_PRESETS[this.config.preset].fieldParams);
      const safeBase = pickFiniteFieldParams(baseFieldParams);
      for (let i = 0; i < FIELD_PARAM_KEYS.length; i++) {
        const key = FIELD_PARAM_KEYS[i];
        const v = safeBase[key];
        if (v !== undefined && isFieldParamInPhysicalRange(key, v)) {
          presetDefaults[key] = v;
        }
      }
      this.config.fieldParams = cloneFieldParams(presetDefaults);
      this.grid.fieldParams = cloneFieldParams(presetDefaults);
    } else {
      this.resetFieldParamsToPreset();
    }
    this.lastRuleError = null;
    this.activeEnergyDrainMultiplier = 1.0;
    this.fieldParamsVersion++;

    if (!patch) {
      this.activeRulePatch = null;
      this.ecologyRuleHook = customHook;
      return;
    }

    const rawOverrides = pickFiniteFieldParams(patch.paramOverrides);
    const cleanOverrides: Partial<FieldParams> = {};
    for (let i = 0; i < FIELD_PARAM_KEYS.length; i++) {
      const key = FIELD_PARAM_KEYS[i];
      const v = rawOverrides[key];
      if (v !== undefined && isFieldParamInPhysicalRange(key, v)) {
        cleanOverrides[key] = v;
      }
    }
    this.updateFieldParams(cleanOverrides);
    this.activeRulePatch = patch;

    let waveHook: EcologyRuleHook | null = null;
    if (patch.seasonalWave) {
      const wave = patch.seasonalWave;
      const period = Math.max(40, Number.isFinite(wave.period) ? wave.period : 240);
      const nAmp = Number.isFinite(wave.nutrientAmp) ? Math.min(0.03, Math.max(-0.03, wave.nutrientAmp)) : 0;
      const hAmp = Number.isFinite(wave.hazardAmp) ? Math.min(0.08, Math.max(-0.08, wave.hazardAmp)) : 0;
      waveHook = (ctx) => {
        const phase = (ctx.tick * 2 * Math.PI) / period;
        return {
          nutrientGrowthDelta: Math.sin(phase) * nAmp,
          hazardPenaltyDelta: Math.cos(phase) * hAmp,
        };
      };
    }

    if (customHook && waveHook) {
      const custom = customHook;
      const wave = waveHook;
      this.ecologyRuleHook = (ctx) => {
        const cOut = custom(ctx);
        const wOut = wave(ctx);
        if (!cOut) return wOut;
        if (!wOut) return cOut;
        return {
          ...cOut,
          nutrientGrowthDelta:
            (cOut.nutrientGrowthDelta ?? 0) + (wOut.nutrientGrowthDelta ?? 0),
          hazardPenaltyDelta:
            (cOut.hazardPenaltyDelta ?? 0) + (wOut.hazardPenaltyDelta ?? 0),
        };
      };
    } else {
      this.ecologyRuleHook = customHook ?? waveHook;
    }
  }

  private evaluateAndApplyEcologyHook(): boolean {
    const hook = this.ecologyRuleHook;
    if (!hook) return false;

    const g = this.grid;
    const { meanNutrients, meanPheromones, meanHazard } = g.computeActiveChannelMeans();

    const pop = this.creatures.length;
    let herbs = 0;
    let carns = 0;
    for (let k = 0; k < pop; k++) {
      const dk = this.creatures[k].traits.dietKind;
      if (dk === 'herbivore') herbs++;
      else if (dk === 'carnivore') carns++;
    }

    const ctx: EcologyRuleContext = Object.freeze({
      tick: this.tick,
      population: pop,
      meanNutrients,
      meanPheromones,
      meanHazard,
      herbivoreRatio: pop > 0 ? herbs / pop : 0,
      carnivoreRatio: pop > 0 ? carns / pop : 0,
      objectInteractions: this.totalObjectInteractions,
    });

    let out: EcologyRuleOutput | null | undefined;
    try {
      out = hook(ctx);
    } catch (err) {
      this.lastRuleError = err instanceof Error ? err.message : String(err);
      return false;
    }

    if (!out || typeof out !== 'object' || Array.isArray(out)) return false;

    const checkFiniteOrZero = (val: unknown): number | null => {
      if (val === undefined) return 0;
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        this.lastRuleError = 'nan_output';
        return null;
      }
      return val;
    };

    const ngD = checkFiniteOrZero(out.nutrientGrowthDelta);
    const ndD = checkFiniteOrZero(out.nutrientDecayDelta);
    const hpD = checkFiniteOrZero(out.hazardPenaltyDelta);
    const viD = checkFiniteOrZero(out.ventIntensityDelta);
    const edm =
      out.energyDrainMultiplier === undefined ? 1.0 : checkFiniteOrZero(out.energyDrainMultiplier);

    if (ngD === null || ndD === null || hpD === null || viD === null || edm === null) {
      return false;
    }

    const base = this.config.fieldParams;
    const gp = g.fieldParams;
    gp.nutrientGrowthRate = Math.min(0.2, Math.max(0.0005, base.nutrientGrowthRate + ngD));
    gp.nutrientDecay = Math.min(0.5, Math.max(0.0001, base.nutrientDecay + ndD));
    gp.hazardPenalty = Math.min(2.0, Math.max(0.0, base.hazardPenalty + hpD));
    gp.ventIntensity = Math.min(2.0, Math.max(0.0, base.ventIntensity + viD));
    this.activeEnergyDrainMultiplier = Math.min(25.0, Math.max(0.1, edm));
    return true;
  }

  private stepCreatures(): void {
    const count = this.creatures.length;
    if (count === 0) {
      this.activeTribeSignals = 0;
      this.primaryAssimilatedFlux =
        this.primaryAssimilatedFlux * 0.98 < 1e-6 ? 0 : this.primaryAssimilatedFlux * 0.98;
      this.secondaryAssimilatedFlux =
        this.secondaryAssimilatedFlux * 0.98 < 1e-6 ? 0 : this.secondaryAssimilatedFlux * 0.98;
      this.spatialHash.clear();
      return;
    }

    const grid = this.grid;
    const w = grid.width;
    const h = grid.height;
    const boundary = grid.boundary;

    const rigidObjRadii = this.rigidObjRadiiBuf;
    const rigidCount = this.rigidObjects.length;
    rigidObjRadii.length = rigidCount;
    for (let oi = 0; oi < rigidCount; oi++) {
      const obj = this.rigidObjects[oi];
      rigidObjRadii[oi] = obj.shape === 'circle' ? obj.halfW : Math.hypot(obj.halfW, obj.halfH);
    }

    let herbivoreCount = 0;
    let omnivoreCount = 0;
    let carnivoreCount = 0;
    for (let i = 0; i < count; i++) {
      const cr = this.creatures[i];
      const dk = cr.traits.dietKind;
      if (dk === 'herbivore') herbivoreCount++;
      else if (dk === 'omnivore') omnivoreCount++;
      else carnivoreCount++;
    }
    const areaScale = Math.max(0.25, (w * h) / REFERENCE_AREA_CELLS);
    const effectiveAreaScale =
      areaScale <= 4.0 + 1e-9 ? areaScale : 4.0 * Math.pow(areaScale / 4.0, 0.45);
    const lengthScale = Math.sqrt(effectiveAreaScale);
    const grazerLoad = herbivoreCount + omnivoreCount * 0.50;
    const grazerSoftCap = Math.max(36, Math.round(115 * effectiveAreaScale));
    const grazerDensityPressure = Math.max(
      0,
      (grazerLoad - grazerSoftCap * 0.72) / Math.max(1, grazerSoftCap * 0.55),
    );
    const omniSoftCap = Math.max(
      10,
      Math.min(
        Math.round(18 * effectiveAreaScale),
        Math.round(Math.max(14, herbivoreCount * 0.30)),
      ),
    );
    const omniDensityPressure = Math.max(
      0,
      (omnivoreCount - omniSoftCap * 0.65) / Math.max(2, omniSoftCap * 0.45),
    );
    const preyPool = herbivoreCount + omnivoreCount * 0.65;
    const preySupportedPredCap = Math.max(4, preyPool / 10.5);
    const absPredCap = Math.max(10, Math.round(18 * effectiveAreaScale));
    const effectivePredCap = Math.min(absPredCap, preySupportedPredCap);
    const preyDensityScale = clamp(preyPool / (58.0 * lengthScale), 0.30, 1.0);
    const preyRadarScale = clamp(
      (preyPool - 28.0 * lengthScale) / (45.0 * lengthScale),
      0.0,
      1.0,
    );
    const predDensityPressure = Math.max(
      0,
      (carnivoreCount - effectivePredCap * 0.80) / Math.max(2.0, effectivePredCap * 0.45),
    );
    const allowCarnReproHuntBoost = predDensityPressure < 0.40;
    const preyPerPred = preyPool / Math.max(1, carnivoreCount);
    const preyAbundanceBonus = clamp((preyPerPred - 6.0) / 10.0, 0, 1);
    const preyScarcityBrake = clamp((5.5 - preyPerPred) / 4.0, 0, 1);
    const predOvershootBrake = clamp(predDensityPressure * 0.14, 0, 0.20);
    const carnHuntCap = clamp(
      0.83 + 0.05 * preyAbundanceBonus - 0.10 * preyScarcityBrake - predOvershootBrake,
      0.62,
      0.88,
    );
    const carnAttackCooldown = Math.round(5 + preyScarcityBrake * 3);
    const seasonGrowthMult = computeSeasonState(grid.internalTime, this.seasonScratch).growthMult;
    const seasonScarcityCue = clamp((1.0 - seasonGrowthMult) / 0.23, -1, 1);
    const circadian = computeCircadianState(grid.internalTime, this.circadianScratch);

    this.spatialHash.ensureCapacity(count);
    this.spatialHash.clear();
    for (let i = 0; i < count; i++) {
      const c = this.creatures[i];
      this.spatialHash.insert(i, c.x, c.y);
    }
    this.objectHash.ensureCapacity(rigidCount);
    this.objectHash.clear();
    for (let oi = 0; oi < rigidCount; oi++) {
      const obj = this.rigidObjects[oi];
      this.objectHash.insert(oi, obj.x, obj.y);
    }
    this.rebuildDensityGrid();
    const scratch = this.stepScratch;
    const ctx = scratch.stepCtx;
    ctx.count = count;
    ctx.areaScale = areaScale;
    ctx.regAreaNorm = 256.0 / (this.densityBin * this.densityBin);
    ctx.migDurScale = clamp(Math.sqrt(clamp(Math.sqrt((w * h) / (640 * 400)), 0.75, 3.2)), 1.0, 1.85);
    ctx.herbivoreCount = herbivoreCount;
    ctx.omnivoreCount = omnivoreCount;
    ctx.carnivoreCount = carnivoreCount;
    ctx.grazerDensityPressure = grazerDensityPressure;
    ctx.omniSoftCap = omniSoftCap;
    ctx.omniDensityPressure = omniDensityPressure;
    ctx.preyDensityScale = preyDensityScale;
    ctx.preyRadarScale = preyRadarScale;
    ctx.predDensityPressure = predDensityPressure;
    ctx.allowCarnReproHuntBoost = allowCarnReproHuntBoost;
    ctx.preyPerPred = preyPerPred;
    ctx.carnHuntCap = carnHuntCap;
    ctx.carnAttackCooldown = carnAttackCooldown;
    ctx.seasonGrowthMult = seasonGrowthMult;
    ctx.seasonScarcityCue = seasonScarcityCue;
    ctx.daylight = circadian.daylight;
    ctx.disturbanceKind = grid.disturbance.kind;
    ctx.disturbanceIntensity = grid.disturbance.intensity;

    if (scratch.sepMoved.length < count) {
      scratch.sepMoved = new Uint8Array(Math.max(count + 64, scratch.sepMoved.length * 2));
    }
    if (scratch.creatureEffRadius.length < count) {
      scratch.creatureEffRadius = new Float32Array(Math.max(count + 64, scratch.creatureEffRadius.length * 2));
    }
    if (scratch.creatureTerrain.length < count) {
      scratch.creatureTerrain = new Uint8Array(Math.max(count + 64, scratch.creatureTerrain.length * 2));
    }
    const effRadiiPre = scratch.creatureEffRadius;
    const cTerrainsPre = scratch.creatureTerrain;
    for (let i = 0; i < count; i++) {
      const c = this.creatures[i];
      effRadiiPre[i] = c.effectiveRadius();
      cTerrainsPre[i] = grid.getTerrainAt(c.x, c.y);
    }

    // 1. Sensing, Neural Evaluation, Locomotion, Habitat Trade-offs & Grazing
    stepCreatureSensingAndMovement(this.stepEnv);

    // 1b. Post-movement non-overlap & personal-space separation solver
    stepCreatureSeparation(this.stepEnv, count);

    // 2. Stage 3 Predation, Swarm Signaling & Loose-Formation Mutualism
    const ecoCounts = resolvePredationAndMutualism(
      this.creatures,
      this.spatialHash,
      grid,
      this.tick,
      boundary,
      this.neighborBuf,
      carnHuntCap,
      allowCarnReproHuntBoost,
      carnAttackCooldown,
      this.ecoCountsScratch,
    );
    this.totalPredationEvents += ecoCounts.predationEvents;
    this.packKillCount += ecoCounts.packKills;
    this.totalSignalEvents += ecoCounts.signalEvents;
    this.activeTribeSignals = ecoCounts.activeTribeSignals;
    this.totalSymbiosisEvents += ecoCounts.symbiosisEvents;
    this.aposematicAvoids += ecoCounts.aposematicAvoids;
    this.totalParasiteEvents += ecoCounts.parasiteEvents;
    const fluxAlpha = 0.02;
    this.primaryAssimilatedFlux =
      this.primaryAssimilatedFlux * (1 - fluxAlpha) +
      this.stepScratch.tickPrimaryAssimilated * fluxAlpha;
    this.secondaryAssimilatedFlux =
      this.secondaryAssimilatedFlux * (1 - fluxAlpha) +
      (this.stepScratch.tickSecondaryAssimilated + ecoCounts.secondaryAssimilatedEnergy) * fluxAlpha;

    // 3. Death & Gradual Carcass Decomposition Pass (runs BEFORE reproduction to free cap slots cleanly)
    const aliveCount = stepCreatureDeaths(this.stepEnv, count);

    // 4. Fair, Density-Regulated Reproduction Pass (rotated order + near-cap predator priority)
    stepCreatureReproduction(this.stepEnv, aliveCount);
  }

  private applyAntiExtinctionAndArchive(): void {
    const len = this.creatures.length;

    // Passively archive living elites for lineage inspection; natural animal spawning is disabled.
    if (len > 0) {
      const phase = this.tick % 10;
      for (let i = phase; i < len; i += 10) {
        const c = this.creatures[i];
        if (c.age >= 40) {
          this.eliteArchive.record(c, this.tick);
        }
      }
    }
  }

  /** Advances a single deterministic step, typically bound to manual step button while paused. */
  stepOnce(): void {
    this.step(1);
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  togglePaused(): boolean {
    this.paused = !this.paused;
    return this.paused;
  }

  setSpeed(speed: number): void {
    if (!Number.isFinite(speed)) return;
    const clamped = Math.min(20, Math.max(1, Math.round(speed)));
    this.speed = clamped;
  }

  applyBrush(op: BrushOp): void {
    this.grid.deposit(op.channel, op.worldX, op.worldY, op.radius, op.strength);
  }

  updateFieldParams(partial: Partial<FieldParams>): void {
    const clean = pickFiniteFieldParams(partial);
    Object.assign(this.config.fieldParams, clean);
    Object.assign(this.grid.fieldParams, clean);
    this.fieldParamsVersion++;
  }

  resetFieldParamsToPreset(): void {
    const presetDef = WORLD_PRESETS[this.config.preset];
    this.config.fieldParams = cloneFieldParams(presetDef.fieldParams);
    this.grid.fieldParams = cloneFieldParams(presetDef.fieldParams);
    this.fieldParamsVersion++;
  }

  reset(
    newSeed?: number,
    preset?: PresetId,
    mapSize?: { width: number; height: number; cellScale?: number },
  ): void {
    const targetPreset = preset ?? this.config.preset;
    const presetDef = WORLD_PRESETS[targetPreset];
    const targetSeed = normalizeSeed(newSeed, this.config.seed);
    if (mapSize) {
      this.defaultWidth = Math.min(MAX_WORLD_DIM, Math.max(4, Math.floor(finiteOr(mapSize.width, this.defaultWidth))));
      this.defaultHeight = Math.min(MAX_WORLD_DIM, Math.max(4, Math.floor(finiteOr(mapSize.height, this.defaultHeight))));
      this.defaultCellScale =
        mapSize.cellScale !== undefined
          ? clamp(Math.floor(finiteOr(mapSize.cellScale, 1)), 1, MAX_CELL_SCALE)
          : resolveDefaultCellScale(this.defaultWidth, this.defaultHeight);
    }
    const targetCellScale = this.defaultCellScale;
    const defaults = this.computeDefaultPopCounts(this.defaultWidth, this.defaultHeight);

    this.initialPopulation = this.explicitInitialPopulation ?? defaults.initialPopulation;
    this.maxPopulation = this.explicitMaxPopulation ?? defaults.maxPopulation;
    this.initialObjects = this.explicitInitialObjects ?? defaults.initialObjects;

    this.config = {
      width: this.defaultWidth,
      height: this.defaultHeight,
      cellScale: targetCellScale,
      seed: targetSeed,
      boundary: presetDef.boundary,
      preset: targetPreset,
      fieldParams: cloneFieldParams(presetDef.fieldParams),
    };

    this.initFreshWorld();
  }

  private recordHistorySample(): void {
    const creatures = this.creatures;
    const pop = creatures.length;
    const lineages = this.historyLineages;
    lineages.clear();
    let herbivores = 0;
    let omnivores = 0;
    let carnivores = 0;
    let totalBioEnergy = 0;
    for (let i = 0; i < pop; i++) {
      const c = creatures[i];
      lineages.add(c.genome.lineageId);
      totalBioEnergy +=
        Math.max(0, c.energy) +
        Math.max(0, c.gutFill) +
        Math.max(0, c.gestationEnergy);
      if (c.traits.dietKind === 'herbivore') herbivores++;
      else if (c.traits.dietKind === 'omnivore') omnivores++;
      else carnivores++;
    }

    this.history.push({
      tick: this.tick,
      population: pop,
      herbivores,
      omnivores,
      carnivores,
      lineages: lineages.size,
      totalBioEnergy,
      meanNutrients: this.grid.getMeanNutrients(),
      maxGeneration: this.maxGeneration,
    });
    while (this.history.length > MAX_HISTORY_POINTS) {
      this.history.shift();
    }
    this.historyVersion++;
  }

  /** Zero-allocation check for whether a creature ID is currently alive in the arena. */
  hasLivingCreature(creatureId: number): boolean {
    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      if (c.id === creatureId) return c.energy > 0 && c.health > 0;
    }
    return false;
  }

  /** Finds the closest living creature within `maxPickRadius` of a world coordinate via SpatialHash. */
  findCreatureAt(worldX: number, worldY: number, maxPickRadius = 2.6): Creature | null {
    const w = this.grid.width;
    const h = this.grid.height;
    const toroidal = this.grid.boundary === 'toroidal';

    let best: Creature | null = null;
    let bestDistSq = Infinity;
    const searchR = Math.max(maxPickRadius, 3.2) + 0.5;
    const count = this.spatialHash.queryRadius(worldX, worldY, searchR, this.neighborBuf, this.grid.boundary);

    for (let k = 0; k < count; k++) {
      const idx = this.neighborBuf[k];
      if (idx < 0 || idx >= this.creatures.length) continue;
      const c = this.creatures[idx];
      const dx = toroidalDelta(worldX, c.x, w, toroidal);
      const dy = toroidalDelta(worldY, c.y, h, toroidal);
      const pickR = Math.max(maxPickRadius, c.traits.boundingRadius * 1.45);
      const distSq = dx * dx + dy * dy;
      if (distSq <= pickR * pickR && distSq < bestDistSq) {
        bestDistSq = distSq;
        best = c;
      }
    }

    if (!best && this.creatures.length <= 64) {
      for (let i = 0; i < this.creatures.length; i++) {
        const c = this.creatures[i];
        const dx = toroidalDelta(worldX, c.x, w, toroidal);
        const dy = toroidalDelta(worldY, c.y, h, toroidal);
        const pickR = Math.max(maxPickRadius, c.traits.boundingRadius * 1.45);
        const distSq = dx * dx + dy * dy;
        if (distSq <= pickR * pickR && distSq < bestDistSq) {
          bestDistSq = distSq;
          best = c;
        }
      }
    }

    return best;
  }

  /** Selects the living creature with the highest evolutionary fitness score. */
  findFittestCreature(): Creature | null {
    let best: Creature | null = null;
    let bestFit = -Infinity;
    for (let i = 0; i < this.creatures.length; i++) {
      const c = this.creatures[i];
      const fit = EliteArchive.computeFitness(c);
      if (fit > bestFit) {
        bestFit = fit;
        best = c;
      }
    }
    return best;
  }

  /** Returns a full live inspection snapshot for a creature ID, or null if not found. */
  getCreatureInspection(creatureId: number): CreatureInspectionData | null {
    return buildCreatureInspection(this.creatures, this.speciesFounders, this.grid, creatureId);
  }

  probe(worldX: number, worldY: number): CellProbe {
    return this.grid.probe(worldX, worldY);
  }

  computeEvolutionStats(precomputedTotalNutrients?: number): EvolutionStats {
    return computeEngineEvolutionStats(this.snapshotView, precomputedTotalNutrients);
  }

  getTelemetry(): TelemetrySnapshot {
    const stats = this.grid.computeStats();
    if (this.cachedHistoryVersion !== this.historyVersion) {
      this.cachedHistorySnapshot = this.history.map((h) => ({ ...h }));
      this.cachedHistoryVersion = this.historyVersion;
    }
    if (this.cachedFieldParamsVersion !== this.fieldParamsVersion) {
      this.cachedFieldParams = cloneFieldParams(this.grid.fieldParams);
      this.cachedFieldParamsVersion = this.fieldParamsVersion;
    }
    return {
      tick: this.tick,
      seed: this.config.seed,
      paused: this.paused,
      speed: this.speed,
      preset: this.config.preset,
      boundary: this.grid.boundary,
      gridWidth: this.grid.width,
      gridHeight: this.grid.height,
      cellScale: this.grid.cellScale,
      stats,
      evolution: this.computeEvolutionStats(stats.totalNutrients),
      fieldParams: this.cachedFieldParams,
      history: this.cachedHistorySnapshot,
    };
  }

  serialize(uiMeta?: SnapshotUIMeta, options?: { typedBuffers?: boolean }): WorldSnapshotV2 {
    return serializeEngineSnapshot(this.snapshotView, uiMeta, options);
  }

  deserialize(snapshot: WorldSnapshot): void {
    const parsed = parseAndValidateEngineSnapshot(snapshot, (w, h) => this.computeDefaultPopCounts(w, h));

    this.config = parsed.config;
    this.rng = parsed.rng;
    this.grid = parsed.grid;
    this.spatialHash = parsed.spatialHash;
    this.objectHash = parsed.objectHash;
    this.allocDensityGrid(parsed.config.width, parsed.config.height);
    this.creatures = parsed.creatures;
    this.rigidObjects = parsed.rigidObjects;
    this.syncSpatialHashes();
    this.eliteArchive = parsed.eliteArchive;
    this.speciesFounders = parsed.speciesFounders;

    this.ecologyRuleHook = null;
    this.activeRulePatch = null;
    this.lastRuleError = null;
    this.activeEnergyDrainMultiplier = 1.0;
    this.fieldParamsVersion++;

    this.maxPopulation = parsed.maxPopulation;
    this.minPopulation = parsed.minPopulation;
    this.initialPopulation = parsed.initialPopulation;
    this.initialObjects = parsed.initialObjects;
    this.enableAntiExtinction = false;
    this.stepScratch.lastFounderPruneTick = -1;

    this.nextCreatureId = parsed.nextCreatureId;
    this.nextObjectId = parsed.nextObjectId;
    this.nextInnovationId = parsed.nextInnovationId;
    this.nextSpeciesSeq = parsed.nextSpeciesSeq;

    this.totalBirths = parsed.totalBirths;
    this.asexualBirths = parsed.asexualBirths;
    this.sexualBirths = parsed.sexualBirths;
    this.totalDeaths = parsed.totalDeaths;
    this.maxGeneration = parsed.maxGeneration;
    this.totalObjectInteractions = parsed.totalObjectInteractions;
    this.totalPredationEvents = parsed.totalPredationEvents;
    this.totalSignalEvents = parsed.totalSignalEvents;
    this.antiExtinctionInjections = parsed.antiExtinctionInjections;
    this.activeTribeSignals = parsed.activeTribeSignals;
    this.starvationDeaths = parsed.starvationDeaths;
    this.predationDeaths = parsed.predationDeaths;
    this.hazardDeaths = parsed.hazardDeaths;
    this.diseaseDeaths = parsed.diseaseDeaths;
    this.oldAgeDeaths = parsed.oldAgeDeaths;
    this.totalMigrations = parsed.totalMigrations;
    this.packKillCount = parsed.packKillCount;
    this.totalSymbiosisEvents = parsed.totalSymbiosisEvents;
    this.totalSeedDispersals = parsed.totalSeedDispersals;
    this.aposematicAvoids = parsed.aposematicAvoids;
    this.totalParasiteEvents = parsed.totalParasiteEvents;
    this.primaryAssimilatedFlux = parsed.primaryAssimilatedFlux;
    this.secondaryAssimilatedFlux = parsed.secondaryAssimilatedFlux;

    this.tick = parsed.tick;
    this.paused = parsed.paused;
    this.speed = parsed.speed;

    if (parsed.history) {
      this.history = parsed.history;
      this.historyVersion++;
    } else {
      this.history = [];
      this.historyVersion++;
      this.recordHistorySample();
    }
  }
}
