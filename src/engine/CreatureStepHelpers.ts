import {
  ASSIMILATION_EFFICIENCY,
  Creature,
  ENERGY_PER_NUTRIENT,
  PREDATION_ASSIMILATION,
  REPRO_ENERGY_OVERHEAD,
} from './Creature.ts';
import {
  computeAposematicAversion,
  computeEffectiveImmunity,
  isSuitablePrey,
} from './Ecology.ts';
import { EliteArchive } from './EliteArchive.ts';
import {
  applySpeciationMorphologyShift,
  cloneGenome,
  computeAllometricMaxAge,
  computeGeneticDistance,
  crossoverGenome,
  mutateGenome,
} from './Genome.ts';
import {
  circularHueDistance,
  clamp,
  hashString32,
  normalizeAngle,
  wrapPositive,
} from './mathUtils.ts';
import {
  MOTOR_COUNT,
  SENSOR_COUNT,
  computeNeuralMaturityAndReflex,
  forwardCompiledNet,
} from './NeuralNet.ts';
import type { InnovationCounter } from './NeuralNet.ts';
import {
  enforceCreatureBounds,
  raycastRigidObject,
  resolveCreatureVsTerrainRock,
} from './Physics2D.ts';
import { SeededRNG } from './prng.ts';
import { SpatialHash, toroidalDelta } from './SpatialHash.ts';
import {
  TERRAIN_BARREN,
  TERRAIN_FERTILE,
  TERRAIN_REFUGE,
  TERRAIN_ROCK,
  TERRAIN_WATER,
} from './Terrain.ts';
import type {
  DisturbanceKind,
  Genome,
  MigrationReason,
  RigidObject,
} from './types.ts';
import { WorldGrid } from './WorldGrid.ts';
import { MASK_H, MASK_K, MASK_P } from './WorldGridStepHelpers.ts';

const SPECIATION_GENETIC_THRESHOLD = 0.12;

function hashSpeciesStrain(speciesId: string): number {
  return hashString32(speciesId) || 1;
}

export interface CreatureStepContext {
  count: number;
  areaScale: number;
  regAreaNorm: number;
  migDurScale: number;
  herbivoreCount: number;
  omnivoreCount: number;
  carnivoreCount: number;
  grazerDensityPressure: number;
  omniSoftCap: number;
  omniDensityPressure: number;
  preyDensityScale: number;
  preyRadarScale: number;
  predDensityPressure: number;
  allowCarnReproHuntBoost: boolean;
  preyPerPred: number;
  carnHuntCap: number;
  carnAttackCooldown: number;
  seasonGrowthMult: number;
  seasonScarcityCue: number;
  daylight: number;
  disturbanceKind: DisturbanceKind;
  disturbanceIntensity: number;
}

export interface CreatureStepScratch {
  readonly stepCtx: CreatureStepContext;
  readonly sensorBuf: Float32Array;
  readonly birthProbeBuf: number[];
  readonly reproOrderBuf: number[];
  readonly newbornBuf: Creature[];
  readonly flowScratch: { x: number; y: number };
  readonly gradKBuf: { dx: number; dy: number };
  readonly fireGradBuf: { dx: number; dy: number };
  readonly valGradNBuf: { value: number; dx: number; dy: number };
  readonly valGradPBuf: { value: number; dx: number; dy: number };
  readonly valGradHBuf: { value: number; dx: number; dy: number };
  readonly hostLookup: Map<number, Creature>;
  rayAgentDx: Float32Array;
  rayAgentDy: Float32Array;
  rayAgentHitRSq: Float32Array;
  rayAgentCamoScale: Float32Array;
  sepMoved: Uint8Array;
  creatureEffRadius: Float32Array;
  creatureTerrain: Uint8Array;
  readonly coarseTripletBuf: { herb: number; omni: number; carn: number };
  readonly migTripletScratch: { herb: number; omni: number; carn: number };
  readonly migUltraTripletScratch: { herb: number; omni: number; carn: number };
  readonly nearbyRigidBuf: RigidObject[];
  readonly nearbyRigidCosBuf: number[];
  readonly nearbyRigidSinBuf: number[];
  readonly nearbyRigidRadiusBuf: number[];
  lastFounderPruneTick: number;
  tickPrimaryAssimilated: number;
  tickSecondaryAssimilated: number;
}

export function createCreatureStepScratch(): CreatureStepScratch {
  return {
    stepCtx: {
      count: 0,
      areaScale: 1,
      regAreaNorm: 1,
      migDurScale: 1,
      herbivoreCount: 0,
      omnivoreCount: 0,
      carnivoreCount: 0,
      grazerDensityPressure: 0,
      omniSoftCap: 6,
      omniDensityPressure: 0,
      preyDensityScale: 1,
      preyRadarScale: 1,
      predDensityPressure: 0,
      allowCarnReproHuntBoost: false,
      preyPerPred: 1,
      carnHuntCap: 0.83,
      carnAttackCooldown: 6,
      seasonGrowthMult: 1,
      seasonScarcityCue: 0,
      daylight: 1,
      disturbanceKind: 'none',
      disturbanceIntensity: 0,
    },
    sensorBuf: new Float32Array(SENSOR_COUNT),
    birthProbeBuf: [],
    reproOrderBuf: [],
    newbornBuf: [],
    flowScratch: { x: 0, y: 0 },
    gradKBuf: { dx: 0, dy: 0 },
    fireGradBuf: { dx: 0, dy: 0 },
    valGradNBuf: { value: 0, dx: 0, dy: 0 },
    valGradPBuf: { value: 0, dx: 0, dy: 0 },
    valGradHBuf: { value: 0, dx: 0, dy: 0 },
    hostLookup: new Map<number, Creature>(),
    rayAgentDx: new Float32Array(64),
    rayAgentDy: new Float32Array(64),
    rayAgentHitRSq: new Float32Array(64),
    rayAgentCamoScale: new Float32Array(64),
    sepMoved: new Uint8Array(64),
    creatureEffRadius: new Float32Array(64),
    creatureTerrain: new Uint8Array(64),
    coarseTripletBuf: { herb: 0, omni: 0, carn: 0 },
    migTripletScratch: { herb: 0, omni: 0, carn: 0 },
    migUltraTripletScratch: { herb: 0, omni: 0, carn: 0 },
    nearbyRigidBuf: [],
    nearbyRigidCosBuf: [],
    nearbyRigidSinBuf: [],
    nearbyRigidRadiusBuf: [],
    lastFounderPruneTick: -1,
    tickPrimaryAssimilated: 0,
    tickSecondaryAssimilated: 0,
  };
}

export interface CreatureStepEnv {
  readonly scratch: CreatureStepScratch;
  readonly neighborBuf: number[];
  readonly rigidProbeBuf: number[];
  readonly rigidObjRadiiBuf: number[];
  readonly grid: WorldGrid;
  readonly rng: SeededRNG;
  readonly spatialHash: SpatialHash;
  readonly objectHash: SpatialHash;
  readonly creatures: Creature[];
  readonly rigidObjects: RigidObject[];
  readonly eliteArchive: EliteArchive;
  readonly speciesFounders: Map<string, Genome>;
  readonly innovationTracker: InnovationCounter;
  readonly tick: number;
  readonly maxPopulation: number;
  readonly activeEnergyDrainMultiplier: number;
  totalMigrations: number;
  totalSeedDispersals: number;
  aposematicAvoids: number;
  totalDeaths: number;
  oldAgeDeaths: number;
  predationDeaths: number;
  hazardDeaths: number;
  diseaseDeaths: number;
  starvationDeaths: number;
  nextCreatureId: number;
  totalBirths: number;
  sexualBirths: number;
  asexualBirths: number;
  maxGeneration: number;
  nextSpeciesSeq: number;
  sampleCoarseDensity(
    x: number,
    y: number,
    kind: 'all' | 'herb' | 'omni' | 'carn' | 'nutrient',
  ): number;
  sampleCoarseTriplet(
    x: number,
    y: number,
    out: { herb: number; omni: number; carn: number },
  ): void;
  isSpotClear(worldX: number, worldY: number, radius: number, allowWater?: boolean): boolean;
  findNearestTraversableSpot(
    worldX: number,
    worldY: number,
    radius: number,
    preferDryLand?: boolean,
  ): { x: number; y: number } | null;
}

export function chooseMigrationHeading(
  env: CreatureStepEnv,
  c: Creature,
  reason: MigrationReason = 'resource',
  preyRadarScale = 1.0,
): number {
  const grid = env.grid;
  const w = grid.width;
  const h = grid.height;
  const isCarn = c.traits.dietKind === 'carnivore';
  const isOmni = c.traits.dietKind === 'omnivore';
  const scratch = env.scratch;
  let bestAngle = c.angle;
  let bestScore = -1e9;
  const migScale = clamp(Math.sqrt((w * h) / (640 * 400)), 0.75, 3.2);
  const nearDist = Math.round(24 * (0.7 + 0.3 * migScale));
  const midDist = Math.round(54 * (0.55 + 0.45 * migScale));
  const farDist = Math.round(96 * (0.45 + 0.55 * migScale));
  const ultraDist = Math.min(540, Math.max(104, Math.round(Math.min(w, h) * 0.36)));

  for (let k = 0; k < 12; k++) {
    const ang = (k / 12) * Math.PI * 2 + (c.id % 11) * 0.05;
    const cosK = Math.cos(ang);
    const sinK = Math.sin(ang);

    const nx = wrapPositive(c.x + cosK * nearDist, w);
    const ny = wrapPositive(c.y + sinK * nearDist, h);
    const mx = wrapPositive(c.x + cosK * midDist, w);
    const my = wrapPositive(c.y + sinK * midDist, h);
    const fx = wrapPositive(c.x + cosK * farDist, w);
    const fy = wrapPositive(c.y + sinK * farDist, h);
    const ux = wrapPositive(c.x + cosK * ultraDist, w);
    const uy = wrapPositive(c.y + sinK * ultraDist, h);

    const tNear = grid.getTerrainAt(nx, ny);
    const tMid = grid.getTerrainAt(mx, my);
    const tFar = grid.getTerrainAt(fx, fy);
    if (tNear === TERRAIN_ROCK && tMid === TERRAIN_ROCK) continue;

    const nutr =
      grid.sampleChannel('nutrients', nx, ny) * 0.45 +
      grid.sampleChannel('nutrients', mx, my) * 0.35 +
      env.sampleCoarseDensity(fx, fy, 'nutrient') * 0.25;
    const haz =
      (grid.sampleChannel('hazard', nx, ny) * 0.65 +
        grid.sampleChannel('hazard', mx, my) * 0.35) *
      (1.0 - 0.55 * c.genome.thermalTolerance);

    let resourceTerm = 0;
    let crowdPenalty = 0;
    if (isCarn) {
      env.sampleCoarseTriplet(mx, my, scratch.migTripletScratch);
      env.sampleCoarseTriplet(ux, uy, scratch.migUltraTripletScratch);
      const mTri = scratch.migTripletScratch;
      const uTri = scratch.migUltraTripletScratch;
      const preyAvail =
        mTri.herb * (0.35 + 0.30 * preyRadarScale) +
        env.sampleCoarseDensity(fx, fy, 'herb') * (0.45 * preyRadarScale) +
        uTri.herb * (0.55 * preyRadarScale) +
        mTri.omni * (0.20 + 0.15 * preyRadarScale) +
        uTri.omni * (0.20 * preyRadarScale);
      const rivalCarns =
        env.sampleCoarseDensity(nx, ny, 'carn') * 0.65 +
        mTri.carn * 0.35;
      resourceTerm =
        preyAvail * 0.26 + 0.35 * nutr + env.sampleCoarseDensity(ux, uy, 'nutrient') * 0.32;
      crowdPenalty = rivalCarns * (0.14 + 0.14 * c.genome.territoriality);
    } else if (isOmni) {
      const carcass = grid.sampleCarcass(nx, ny) * 3.0 + grid.sampleCarcass(mx, my) * 1.8;
      const preyAvail =
        env.sampleCoarseDensity(mx, my, 'herb') * 0.35 +
        env.sampleCoarseDensity(fx, fy, 'herb') * 0.22;
      const ultraNutr = env.sampleCoarseDensity(ux, uy, 'nutrient') * 0.30;
      const crowd =
        env.sampleCoarseDensity(nx, ny, 'all') * 0.55 +
        env.sampleCoarseDensity(mx, my, 'all') * 0.30;
      const meatBias = c.dietSwitch;
      resourceTerm =
        nutr * (1.55 - 0.65 * meatBias) +
        ultraNutr +
        (carcass + preyAvail * 0.14) * (0.45 + 0.85 * meatBias);
      crowdPenalty =
        crowd * 0.09 +
        env.sampleCoarseDensity(nx, ny, 'carn') * (0.12 + 0.32 * c.fearLevel);
    } else {
      const crowd =
        env.sampleCoarseDensity(nx, ny, 'all') * 0.60 +
        env.sampleCoarseDensity(mx, my, 'all') * 0.35 +
        env.sampleCoarseDensity(fx, fy, 'all') * 0.20;
      const predRisk =
        env.sampleCoarseDensity(nx, ny, 'carn') * 0.70 +
        env.sampleCoarseDensity(mx, my, 'carn') * 0.45;
      resourceTerm = 1.85 * nutr;
      crowdPenalty =
        crowd * (reason === 'crowding' ? 0.15 : 0.10) +
        predRisk * (0.28 + 0.95 * c.fearLevel + (reason === 'predator' ? 0.45 : 0));
    }

    let habitatBonus = 0;
    const omniGeneralist = isOmni ? 0.70 : 1.0;
    if (tFar === TERRAIN_WATER) {
      habitatBonus += (c.genome.aquaticAdaptation - 0.35) * 0.45 * omniGeneralist;
    } else if (tFar === TERRAIN_BARREN) {
      habitatBonus += (c.genome.aridTolerance - 0.5) * 0.35 * omniGeneralist;
    } else if (tFar === TERRAIN_FERTILE) {
      habitatBonus += isCarn ? 0.08 : 0.45;
    } else if (tFar === TERRAIN_REFUGE) {
      habitatBonus +=
        0.20 * c.genome.camouflage + (c.fearLevel > 0.35 || reason === 'predator' ? 0.38 : 0);
    }
    if (tNear === TERRAIN_ROCK) habitatBonus -= 0.48;
    if (tMid === TERRAIN_ROCK) habitatBonus -= 0.25;

    const alignTerm = Math.cos(normalizeAngle(ang - c.angle)) * 0.14;
    const prefTemp = 0.34 + 0.44 * c.genome.thermalTolerance;
    const candTemp = grid.sampleTemperature(mx, my) * 0.45 + grid.sampleTemperature(fx, fy) * 0.55;
    const thermalScore = -Math.abs(candTemp - prefTemp) * 0.85;
    const firePen =
      grid.activeFireCells > 0
        ? grid.sampleFireAt(nx, ny) * 2.5 + grid.sampleFireAt(mx, my) * 1.4
        : 0;
    const noiseTerm = (env.rng.next() - 0.5) * 0.10;
    const score =
      resourceTerm -
      crowdPenalty -
      haz * 1.15 -
      firePen +
      thermalScore +
      habitatBonus +
      alignTerm +
      noiseTerm;
    if (score > bestScore) {
      bestScore = score;
      bestAngle = ang;
    }
  }

  return normalizeAngle(bestAngle);
}

export function pickBirthSpot(
  env: CreatureStepEnv,
  parent: Creature,
  preferredAngle: number,
): { x: number; y: number } {
  const w = env.grid.width;
  const h = env.grid.height;
  const boundary = env.grid.boundary;
  const toroidal = true;
  const spawnDist = Math.max(2.2, parent.effectiveRadius() * 2.2);
  const birthProbeBuf = env.scratch.birthProbeBuf;
  const angles = [
    preferredAngle,
    preferredAngle + Math.PI * 0.5,
    preferredAngle - Math.PI * 0.5,
    preferredAngle + Math.PI,
  ];

  let bestSpot: { x: number; y: number } | null = null;
  let bestNeighbors = Infinity;

  for (let a = 0; a < angles.length; a++) {
    const ang = angles[a];
    const px = wrapPositive(parent.x + Math.cos(ang) * spawnDist, w);
    const py = wrapPositive(parent.y + Math.sin(ang) * spawnDist, h);
    if (!env.isSpotClear(px, py, 0.9, false)) continue;

    env.spatialHash.queryRadius(px, py, 3.5, birthProbeBuf, boundary);
    let countNearby = 0;
    const birthCheckRadSq = 3.5 * 3.5;
    for (let k = 0; k < birthProbeBuf.length; k++) {
      const other = env.creatures[birthProbeBuf[k]];
      const dx = toroidalDelta(px, other.x, w, toroidal);
      const dy = toroidalDelta(py, other.y, h, toroidal);
      if (dx * dx + dy * dy <= birthCheckRadSq) {
        countNearby++;
      }
    }
    if (countNearby < bestNeighbors) {
      bestNeighbors = countNearby;
      bestSpot = { x: px, y: py };
      if (countNearby === 0) break;
    }
  }

  if (bestSpot) return bestSpot;
  const fallbackX = parent.x + Math.cos(preferredAngle) * spawnDist;
  const fallbackY = parent.y + Math.sin(preferredAngle) * spawnDist;
  return env.findNearestTraversableSpot(fallbackX, fallbackY, 0.9, false) ?? {
    x: parent.x,
    y: parent.y,
  };
}

export function stepCreatureSensingAndMovement(env: CreatureStepEnv): void {
  const scratch = env.scratch;
  scratch.tickPrimaryAssimilated = 0;
  scratch.tickSecondaryAssimilated = 0;
  const {
    count,
    areaScale,
    regAreaNorm,
    migDurScale,
    grazerDensityPressure,
    omniDensityPressure,
    preyDensityScale,
    preyRadarScale,
    predDensityPressure,
    allowCarnReproHuntBoost,
    carnHuntCap,
    seasonGrowthMult,
    seasonScarcityCue,
    daylight,
    disturbanceKind,
    disturbanceIntensity,
  } = scratch.stepCtx;
  const grid = env.grid;
  const creatures = env.creatures;
  const spatialHash = env.spatialHash;
  const objectHash = env.objectHash;
  const rigidObjects = env.rigidObjects;
  const tick = env.tick;
  const rng = env.rng;
  const energyDrainMult = env.activeEnergyDrainMultiplier;
  const w = grid.width;
  const h = grid.height;
  const boundary = grid.boundary;
  const toroidal = boundary === 'toroidal';
  const rigidObjRadii = env.rigidObjRadiiBuf;
  const rigidCount = rigidObjects.length;
  const sensorBuf = scratch.sensorBuf;
  const neighborBuf = env.neighborBuf;
  const effRadii = scratch.creatureEffRadius;
  const cTerrains = scratch.creatureTerrain;
  const valGradN = scratch.valGradNBuf;
  const valGradP = scratch.valGradPBuf;
  const valGradH = scratch.valGradHBuf;

  let anyHostTether = false;
  for (let i = 0; i < count; i++) {
    if (creatures[i].hostId !== null) {
      anyHostTether = true;
      break;
    }
  }
  if (scratch.hostLookup.size > 0) {
    scratch.hostLookup.clear();
  }
  if (anyHostTether) {
    for (let i = 0; i < count; i++) {
      scratch.hostLookup.set(creatures[i].id, creatures[i]);
    }
  }
  const cachedTempWave = grid.getCachedTempWave();
  const hasActiveFire = grid.activeFireCells > 0;
  const gridCols = grid.cols;
  const gridFire = grid.fire;
  const gridBaseTemp = grid.baseTemp;
  const gridHazard = grid.hazard;
  const gridFlowX = grid.flowX;
  const gridFlowY = grid.flowY;
  const gridFloraDefense = grid.floraDefense;
  const distTempBoostMult =
    disturbanceKind === 'wildfire'
      ? 0.14
      : disturbanceKind === 'heatwave'
        ? 0.16
        : disturbanceKind === 'drought'
          ? 0.05
          : 0;

  for (let i = 0; i < count; i++) {
    const c = creatures[i];
    if (c.stunTimer > 0) c.stunTimer--;
    if (c.shockCooldown > 0) c.shockCooldown--;
    if (c.aversionTimer > 0) c.aversionTimer--;
    const ageMod = c.getAgeModifiers();
    const maxE = c.effectiveMaxEnergy();
    if (
      c.starving ||
      c.health <= 0.25 ||
      c.pathogenLoad > 0.35 ||
      c.energy < maxE * 0.50 ||
      c.reproCooldown > 0 ||
      c.gestationTimer > 0 ||
      !ageMod.canReproduce
    ) {
      c.mateWaitTicks = 0;
    }
    const effRadius = effRadii[i];
    const tCode = cTerrains[i] as number;
    const isCarnivore = c.traits.dietKind === 'carnivore';
    const isOmnivore = c.traits.dietKind === 'omnivore';
    const isDetritivore = isOmnivore || isCarnivore || c.genome.detritivory >= 0.42;

    const cosA = Math.cos(c.angle);
    const sinA = Math.sin(c.angle);
    const rightX = -sinA;
    const rightY = cosA;

    const nSample = grid.sampleFieldAndGradient('nutrients', c.x, c.y, valGradN);
    const localN = nSample.value;
    const gx = grid.worldToCellX(c.x);
    const gy = grid.worldToCellY(c.y);
    const cIdx = gy * gridCols + gx;
    const haloMask = grid.getActiveHaloMaskAtCell(gx, gy);
    const hasHazardNear = (haloMask & MASK_H) !== 0;
    let localH = 0;
    if (hasHazardNear) {
      localH = grid.sampleFieldAndGradient('hazard', c.x, c.y, valGradH).value;
    } else {
      valGradH.value = 0;
      valGradH.dx = 0;
      valGradH.dy = 0;
    }
    const localFire = hasActiveFire ? gridFire[cIdx] : 0;
    const localShockIntensity =
      disturbanceKind !== 'none' && disturbanceIntensity > 0
        ? grid.sampleDisturbanceIntensityAt(c.x, c.y)
        : 0;
    const rawLocalTemp =
      gridBaseTemp[cIdx] +
      cachedTempWave +
      0.24 * gridHazard[cIdx] +
      (hasActiveFire ? 0.38 * localFire : 0) +
      (distTempBoostMult > 0 && localShockIntensity > 0 ? distTempBoostMult * localShockIntensity : 0);
    const localTemp = rawLocalTemp < 0.04 ? 0.04 : rawLocalTemp > 0.99 ? 0.99 : rawLocalTemp;
    const q10Mult = clamp(Math.exp((localTemp - 0.50) * 1.0015505044), 0.68, 1.48);
    scratch.flowScratch.x = gridFlowX[cIdx];
    scratch.flowScratch.y = gridFlowY[cIdx];
    const energyFracPre = Math.max(0, c.energy / Math.max(1, maxE));
    const localCarcass = (haloMask & MASK_K) !== 0 ? grid.sampleCarcass(c.x, c.y) : 0;
    const localFloraDef = gridFloraDefense[cIdx];
    if (isOmnivore) {
      const nutrientScarcity = clamp((0.20 - localN) / 0.20, 0, 1);
      const rawSwitch = clamp(
        0.18 +
          0.54 * nutrientScarcity +
          0.16 * Math.max(0, seasonScarcityCue) +
          (localCarcass > 0.003 ? 0.16 : 0),
        0.12,
        0.90,
      );
      const plasticTarget = 0.50 + (rawSwitch - 0.50) * (0.35 + 0.65 * c.genome.dietPlasticity);
      c.dietSwitch = clamp(c.dietSwitch * 0.92 + plasticTarget * 0.08, 0.10, 0.92);
    }
    const hasCarcassScent =
      (isOmnivore ||
        c.genome.detritivory >= 0.42 ||
        (isCarnivore && energyFracPre < 0.68)) &&
      localCarcass > 0.0002;
    const gradK = hasCarcassScent
      ? grid.sampleCarcassGradient(c.x, c.y, scratch.gradKBuf)
      : ((scratch.gradKBuf.dx = 0), (scratch.gradKBuf.dy = 0), scratch.gradKBuf);
    if ((haloMask & MASK_P) !== 0) {
      grid.sampleFieldAndGradient('pheromones', c.x, c.y, valGradP);
    } else {
      valGradP.value = 0;
      valGradP.dx = 0;
      valGradP.dy = 0;
    }
    const localP = valGradP.value;

    const smellScale = 6.5 * c.traits.smellGain;
    const kWeight =
      (isOmnivore || c.genome.detritivory >= 0.42) && hasCarcassScent
        ? 3.2 + 4.5 * Math.max(c.dietSwitch, c.genome.detritivory)
        : 0;
    const effGradDx = nSample.dx + gradK.dx * kWeight;
    const effGradDy = nSample.dy + gradK.dy * kWeight;
    sensorBuf[0] =
      (isOmnivore || c.genome.detritivory >= 0.42) && localCarcass > 0.0004
        ? Math.min(1, localN + localCarcass * 6.0)
        : localN;
    sensorBuf[1] = Math.tanh((effGradDx * cosA + effGradDy * sinA) * smellScale);
    sensorBuf[2] = Math.tanh((effGradDx * rightX + effGradDy * rightY) * smellScale);
    sensorBuf[7] = Math.tanh((valGradP.dx * rightX + valGradP.dy * rightY) * smellScale);
    sensorBuf[8] = localH;
    sensorBuf[9] = Math.min(1, Math.max(0, c.energy / Math.max(1e-6, maxE)));
    sensorBuf[10] = Math.min(1, Math.hypot(c.vx, c.vy) / 1.8);
    sensorBuf[11] = Math.sin(c.age * 0.14 * c.genome.gaitFrequency + c.id * 0.7);

    const visionLightScale =
      0.68 + 0.32 * daylight + (1.0 - daylight) * 0.16 * c.traits.biolumPower;
    const eyeRays = c.traits.eyeRays;
    let rawMaxRange = 0;
    for (let r = 0; r < eyeRays.length; r++) {
      if (eyeRays[r].range > rawMaxRange) rawMaxRange = eyeRays[r].range;
    }
    const maxRange = rawMaxRange * visionLightScale;
    const omniHuntThresh = 0.36 + Math.max(0.32, c.dietSwitch) * 0.34;
    const effCarnHuntCap =
      allowCarnReproHuntBoost && ageMod.canReproduce && c.reproCooldown === 0
        ? Math.min(0.86, Math.max(carnHuntCap, c.genome.reproductionThreshold + 0.05))
        : carnHuntCap;
    const looksForPrey =
      c.traits.carnivoreEfficiency > 0 &&
      (!isOmnivore || c.fearLevel <= 0.25) &&
      c.gutFill < c.traits.gutCapacity * 0.82 &&
      c.energy < maxE * (isCarnivore ? effCarnHuntCap : omniHuntThresh);
    const watchesPredators = !isCarnivore;

    const hiddenCount = Math.max(0, c.brain.nodeCount - SENSOR_COUNT - MOTOR_COUNT);
    const cognitiveAcuity = clamp(
      hiddenCount * 0.015 + Math.max(0, c.brain.neuralDepth - 1) * 0.055,
      0,
      0.24,
    );
    const acuityScale = 1.0 + 0.6 * cognitiveAcuity;

    const threatSenseR =
      (5.5 + c.genome.caution * 5.0) * (1.0 + 0.35 * c.traits.peripheralVigilance) * acuityScale;
    const arenaHuntScale = areaScale > 4.0 ? clamp(Math.pow(areaScale / 4.0, 0.14), 1.0, 1.38) : 1.0;
    const preEnergyFrac = sensorBuf[9];
    const hungerHuntBoost =
      areaScale > 4.0 && preEnergyFrac < 0.55 ? 1.0 + 0.20 * ((0.55 - preEnergyFrac) / 0.55) : 1.0;
    const huntR =
      (isCarnivore
        ? Math.max(8.5, (maxRange * 1.55 + 3.8) * preyDensityScale * arenaHuntScale * hungerHuntBoost)
        : Math.max(8.5, maxRange * 0.95 + 1.2)) * acuityScale;
    const maxBinocularMult = Math.max(1.0, 0.85 + 0.25 * c.traits.binocularAcuity);
    const maxBinocularHuntR = huntR * maxBinocularMult;
    const maxBinocularHuntRSq = maxBinocularHuntR * maxBinocularHuntR;
    const seeksMate = c.mateWaitTicks > 0 && c.gestationTimer === 0 && !c.starving && c.fearLevel < 0.30;
    const seekMateMinAge = isCarnivore ? 96 : isOmnivore ? 86 : 82;
    const seeksHost =
      c.traits.parasiticEfficiency >= 0.45 &&
      c.hostId === null &&
      c.stunTimer <= 0 &&
      energyFracPre < 0.86 &&
      c.fearLevel < 0.35;
    const socialQueryR = isCarnivore ? 14.0 : seeksMate || seeksHost ? 12.0 : 11.0;
    const queryR = Math.max(
      looksForPrey ? maxBinocularHuntR : 0,
      watchesPredators ? threatSenseR : 0,
      maxRange + 1.5,
      socialQueryR,
    );
    spatialHash.queryRadius(c.x, c.y, queryR, neighborBuf, boundary);

    let signalAccum = 0;
    let nearestPrey: Creature | null = null;
    let nearestPreyDx = 0;
    let nearestPreyDy = 0;
    let nearestPreyDistSq = Number.POSITIVE_INFINITY;

    let nearestThreatDx = 0;
    let nearestThreatDy = 0;
    let nearestThreatDistSq = threatSenseR * threatSenseR;

    let localCrowdCount = 0;
    let sameSpeciesNearby = 0;
    let tightCrowdCount = 0;
    let mediumCrowdCount = 0;
    let crowdDx = 0;
    let crowdDy = 0;
    let flockDx = 0;
    let flockDy = 0;
    let flockCount = 0;
    let packDx = 0;
    let packDy = 0;
    let packMateCount = 0;
    let rivalPredDx = 0;
    let rivalPredDy = 0;
    let rivalPredCount = 0;
    let herdMigSin = 0;
    let herdMigCos = 0;
    let herdMigCount = 0;
    let incomingInfection = 0;
    let incomingStrain = 0;
    let localSickRisk = 0;
    let sickDx = 0;
    let sickDy = 0;
    let localSickCount = 0;
    let lureDx = 0;
    let lureDy = 0;
    let lureWeight = 0;
    let nearestMateDx = 0;
    let nearestMateDy = 0;
    let nearestMateDistSq = 12.0 * 12.0;
    let nearestHostDx = 0;
    let nearestHostDy = 0;
    let nearestHostDistSq = 12.0 * 12.0;
    let rayAgentCount = 0;
    const rayRangePad = maxRange + 2.5;
    const rayRangePadSq = rayRangePad * rayRangePad;
    const maxLoopR = Math.max(queryR, isCarnivore ? 14.0 : 12.5, rayRangePad);
    const maxLoopRSq = maxLoopR * maxLoopR;
    const halfW = w * 0.5;
    const halfH = h * 0.5;

    for (let k = 0; k < neighborBuf.length; k++) {
      const j = neighborBuf[k];
      if (j === i) continue;
      const other = creatures[j];
      let dx = other.x - c.x;
      let dy = other.y - c.y;
      if (toroidal) {
        if (dx > halfW) dx -= w;
        else if (dx < -halfW) dx += w;
        if (dy > halfH) dy -= h;
        else if (dy < -halfH) dy += h;
      }
      const distSq = dx * dx + dy * dy;
      if (distSq > maxLoopRSq) continue;
      let distCached = -1;
      let losCached = -1;
      let suitablePredCached = -1;

      if (other.pathogenLoad > 0.18) {
        const infRange = effRadius + effRadii[j] + 2.8;
        if (distSq <= infRange * infRange) {
          const sameSpInf = other.genome.speciesId === c.genome.speciesId;
          const sameGuildInf = other.traits.dietKind === c.traits.dietKind;
          const spec = sameSpInf ? 1.0 : sameGuildInf ? 0.32 : 0.08;
          const effImmOther = computeEffectiveImmunity(c, other.pathogenStrain);
          const dose = other.pathogenLoad * spec * (1.0 - effImmOther * 0.85) * 0.065;
          if (dose > 0) {
            incomingInfection += dose;
            if (incomingStrain === 0 && other.pathogenStrain > 0) {
              incomingStrain = other.pathogenStrain;
            }
          }
        }
        if (other.pathogenLoad > 0.22 && distSq <= 7.5 * 7.5 && distSq > 1e-5) {
          distCached = Math.sqrt(distSq);
          const risk = other.pathogenLoad * (1.0 - distCached / 7.5);
          if (risk > localSickRisk) localSickRisk = risk;
          sickDx -= (dx / distCached) * other.pathogenLoad;
          sickDy -= (dy / distCached) * other.pathogenLoad;
          localSickCount++;
        }
      }

      if (distSq <= rayRangePadSq) {
        if (rayAgentCount >= scratch.rayAgentDx.length) {
          const nextCap = Math.max(rayAgentCount + 16, scratch.rayAgentDx.length * 2);
          const ndx = new Float32Array(nextCap);
          ndx.set(scratch.rayAgentDx);
          scratch.rayAgentDx = ndx;
          const ndy = new Float32Array(nextCap);
          ndy.set(scratch.rayAgentDy);
          scratch.rayAgentDy = ndy;
          const nhr = new Float32Array(nextCap);
          nhr.set(scratch.rayAgentHitRSq);
          scratch.rayAgentHitRSq = nhr;
          const ncs = new Float32Array(nextCap);
          ncs.set(scratch.rayAgentCamoScale);
          scratch.rayAgentCamoScale = ncs;
        }
        const hitR = effRadii[j] + 0.45;
        scratch.rayAgentDx[rayAgentCount] = dx;
        scratch.rayAgentDy[rayAgentCount] = dy;
        scratch.rayAgentHitRSq[rayAgentCount] = hitR * hitR;
        const refugeCamo =
          cTerrains[j] === TERRAIN_REFUGE
            ? Math.max(0.32, 1.0 - 0.52 * other.genome.camouflage)
            : 1.0;
        const glowExpose =
          other.traits.biolumPower * (other.lastBurst < -0.15 ? 0.25 : 0.12);
        scratch.rayAgentCamoScale[rayAgentCount] = Math.min(1.18, refugeCamo + glowExpose);
        rayAgentCount++;
      }

      if (distSq <= 11.8 * 11.8) {
        mediumCrowdCount += other.genome.speciesId === c.genome.speciesId ? 1.1 : 0.75;
      }
      if (distSq <= 6.2 * 6.2) {
        const sameSp = other.genome.speciesId === c.genome.speciesId;
        if (sameSp) sameSpeciesNearby++;
        localCrowdCount +=
          sameSp ? (isCarnivore ? 1.05 : 1.25) : 0.75;
        if (distSq <= 3.2 * 3.2) tightCrowdCount++;
        if (distCached < 0) distCached = Math.sqrt(distSq);
        if (distCached > 1e-5) {
          const wRep = 1.0 / (0.8 + distCached);
          crowdDx -= (dx / distCached) * wRep;
          crowdDy -= (dy / distCached) * wRep;
        }
      }

      if (other.activeSignal !== 0 && distSq <= 8.5 * 8.5) {
        if (distCached < 0) distCached = Math.sqrt(distSq);
        signalAccum +=
          (other.activeSignal * other.signalStrength) / (1.0 + distCached * 0.35);
      }

      if (
        isCarnivore &&
        other.traits.dietKind === 'carnivore' &&
        distSq <= 14.0 * 14.0
      ) {
        const isKin =
          c.genome.lineageId === other.genome.lineageId ||
          c.genome.speciesId === other.genome.speciesId;
        if (isKin && c.genome.packCoordination > 0.45 && distSq >= 4.2 * 4.2) {
          packDx += dx;
          packDy += dy;
          packMateCount++;
        } else if (!isKin && distSq <= 11.0 * 11.0 && distSq > 1e-5) {
          if (distCached < 0) distCached = Math.sqrt(distSq);
          rivalPredDx -= dx / distCached;
          rivalPredDy -= dy / distCached;
          rivalPredCount++;
        }
      }

      if (
        !isCarnivore &&
        other.migrationTimer > 15 &&
        distSq <= 12.0 * 12.0 &&
        (c.genome.lineageId === other.genome.lineageId ||
          c.traits.dietKind === other.traits.dietKind)
      ) {
        herdMigCos += Math.cos(other.migrationAngle);
        herdMigSin += Math.sin(other.migrationAngle);
        herdMigCount++;
      }

      if (
        seeksMate &&
        other.traits.dietKind === c.traits.dietKind &&
        distSq < nearestMateDistSq &&
        other.energy >= other.effectiveMaxEnergy() * 0.50 &&
        other.health > 0.25 &&
        other.age >= seekMateMinAge &&
        other.gestationTimer === 0 &&
        !other.starving &&
        other.reproCooldown === 0 &&
        other.pathogenLoad <= 0.35 &&
        other.getAgeModifiers().canReproduce &&
        circularHueDistance(c.genome.hue, other.genome.hue) <= 105 &&
        computeGeneticDistance(c.genome, other.genome) <= 0.28
      ) {
        nearestMateDistSq = distSq;
        nearestMateDx = dx;
        nearestMateDy = dy;
      }

      if (
        seeksHost &&
        other.energy > 0 &&
        other.health > 0 &&
        other.traits.parasiticEfficiency < 0.40 &&
        other.traits.mass >= c.traits.mass * 1.15 &&
        distSq < nearestHostDistSq
      ) {
        if (losCached < 0) losCached = grid.hasLineOfSight(c.x, c.y, dx, dy) ? 1 : 0;
        if (losCached === 1) {
          nearestHostDistSq = distSq;
          nearestHostDx = dx;
          nearestHostDy = dy;
        }
      }

      if (
        distSq <= 11.0 * 11.0 &&
        other.activeSignal !== -1 &&
        (c.genome.lineageId === other.genome.lineageId ||
          c.traits.dietKind === other.traits.dietKind)
      ) {
        flockDx += dx;
        flockDy += dy;
        flockCount++;
      }

      if (
        looksForPrey &&
        distSq <= maxBinocularHuntRSq &&
        distSq < nearestPreyDistSq &&
        isSuitablePrey(c, other, true)
      ) {
        const isAposematicSkip =
          energyFracPre > 0.26 &&
          computeAposematicAversion(c, other) > 0.35;
        if (isAposematicSkip) {
          if (losCached < 0) losCached = grid.hasLineOfSight(c.x, c.y, dx, dy) ? 1 : 0;
          if (losCached === 1) {
            if ((c.id + tick) % 12 === 0 && distSq <= 64) {
              env.aposematicAvoids++;
            }
            if (distCached < 0) distCached = Math.sqrt(distSq);
            if (distCached > 1e-5 && distCached <= 7.5) {
              sickDx -= (dx / distCached) * 0.45;
              sickDy -= (dy / distCached) * 0.45;
              localSickCount++;
            }
          }
        } else {
          let maxDetect = huntR;
          if (distCached < 0) distCached = Math.sqrt(distSq);
          const forwardDot = distCached > 1e-5 ? (dx * cosA + dy * sinA) / distCached : 1.0;
          if (forwardDot > 0.35) {
            maxDetect *= 0.85 + 0.25 * c.traits.binocularAcuity;
          }
          if (cTerrains[j] === TERRAIN_REFUGE) {
            const stalkStealth = other.lastBurst < -0.2 ? Math.min(0.14, -other.lastBurst * 0.14) : 0;
            maxDetect *= Math.max(
              0.20,
              1.0 -
                (0.46 +
                  0.38 * other.genome.camouflage +
                  other.traits.stealthBonus * 0.25 +
                  stalkStealth),
            );
          }
          if (distSq <= maxDetect * maxDetect) {
            if (losCached < 0) losCached = grid.hasLineOfSight(c.x, c.y, dx, dy) ? 1 : 0;
            if (losCached === 1) {
              nearestPreyDistSq = distSq;
              nearestPrey = other;
              nearestPreyDx = dx;
              nearestPreyDy = dy;
            }
          }
        }
      }
      if (
        watchesPredators &&
        distSq < nearestThreatDistSq &&
        other.traits.carnivoreEfficiency > 0
      ) {
        if (suitablePredCached < 0) suitablePredCached = isSuitablePrey(other, c) ? 1 : 0;
        if (suitablePredCached === 1) {
          if (losCached < 0) losCached = grid.hasLineOfSight(c.x, c.y, dx, dy) ? 1 : 0;
          if (losCached === 1) {
            nearestThreatDistSq = distSq;
            nearestThreatDx = dx;
            nearestThreatDy = dy;
          }
        }
      }
      if (
        !isCarnivore &&
        other.traits.biolumPower > 0.32 &&
        (other.lastBurst < -0.15 || daylight < 0.50) &&
        distSq <= 12.5 * 12.5 &&
        distSq > 4.0
      ) {
        if (suitablePredCached < 0) suitablePredCached = isSuitablePrey(other, c) ? 1 : 0;
        if (suitablePredCached === 1) {
          if (losCached < 0) losCached = grid.hasLineOfSight(c.x, c.y, dx, dy) ? 1 : 0;
          if (losCached === 1) {
            if (distCached < 0) distCached = Math.sqrt(distSq);
            const wLure =
              other.traits.biolumPower *
              (1.15 - 0.70 * daylight) *
              (1.0 - 0.80 * c.genome.caution) *
              (1.0 - distCached / 12.5);
            if (wLure > 0) {
              lureDx += dx * wLure;
              lureDy += dy * wLure;
              lureWeight += wLure;
            }
          }
        }
      }
    }
    sensorBuf[12] = Math.tanh(signalAccum);

    const alarmThreat = sensorBuf[12] < -0.25 ? Math.min(1, -sensorBuf[12] * 0.8) : 0;
    const chemAlarm = localP < -0.06 ? Math.min(0.45, -localP * 0.65) : 0;
    const fireThreat = Math.max(
      localFire * 1.15,
      disturbanceKind === 'wildfire' && localShockIntensity > 0 && tCode !== TERRAIN_WATER
        ? 0.35 * localShockIntensity
        : 0,
    );
    const directThreat =
      nearestThreatDistSq < threatSenseR * threatSenseR
        ? clamp(1.0 - Math.sqrt(nearestThreatDistSq) / Math.max(1, threatSenseR), 0, 1)
        : 0;
    const rawFear =
      !isCarnivore &&
      (c.traits.dietKind === 'herbivore' ||
        directThreat > 0.2 ||
        chemAlarm > 0.15 ||
        fireThreat > 0.15)
        ? Math.max(directThreat, alarmThreat * 0.72, chemAlarm, fireThreat)
        : isCarnivore
          ? Math.max(fireThreat * 0.75, c.homeStrength < 0.25 ? chemAlarm * 0.35 : 0)
          : fireThreat * 0.85;
    c.fearLevel =
      rawFear > 0.02
        ? clamp(c.fearLevel * 0.82 + rawFear * 0.25, 0, 1)
        : Math.max(0, c.fearLevel * 0.94 - 0.006);

    if (isOmnivore && c.fearLevel > 0.25) {
      nearestPrey = null;
    }

    if (nearestPrey) {
      c.huntTargetId = nearestPrey.id;
      c.huntTargetX = nearestPrey.x;
      c.huntTargetY = nearestPrey.y;
    } else {
      c.huntTargetId = null;
    }

    // Per-creature spatial-hash broadphase for rigid objects before casting eye rays
    const nearbyRigid = scratch.nearbyRigidBuf;
    nearbyRigid.length = 0;
    const nearbyRigidCos = scratch.nearbyRigidCosBuf;
    const nearbyRigidSin = scratch.nearbyRigidSinBuf;
    const nearbyRigidRadius = scratch.nearbyRigidRadiusBuf;
    nearbyRigidCos.length = 0;
    nearbyRigidSin.length = 0;
    nearbyRigidRadius.length = 0;
    if (rigidCount > 0) {
      const hitObjCount = objectHash.queryRadius(
        c.x,
        c.y,
        maxRange + 8.0,
        env.rigidProbeBuf,
        boundary,
      );
      for (let hIdx = 0; hIdx < hitObjCount; hIdx++) {
        const oi = env.rigidProbeBuf[hIdx];
        const obj = rigidObjects[oi];
        const objR = rigidObjRadii[oi];
        const reachR = maxRange + objR + 1.0;
        const odx = toroidalDelta(c.x, obj.x, w, toroidal);
        const ody = toroidalDelta(c.y, obj.y, h, toroidal);
        if (odx * odx + ody * ody <= reachR * reachR) {
          nearbyRigid.push(obj);
          nearbyRigidRadius.push(objR);
          if (obj.shape === 'box') {
            nearbyRigidCos.push(Math.cos(obj.angle));
            nearbyRigidSin.push(Math.sin(obj.angle));
          } else {
            nearbyRigidCos.push(1);
            nearbyRigidSin.push(0);
          }
        }
      }
    }

    // Eye ray casting (food + organisms + rigid obstacles + terrain rocks)
    let maxFoodProx = 0;
    let foodSteer = 0;
    let maxAgentProx = 0;
    let agentSteer = 0;
    let maxObstacleProx = 0;
    let obstacleSteer = 0;

    for (let r = 0; r < eyeRays.length; r++) {
      const ray = eyeRays[r];
      const rayRange = ray.range * visionLightScale;
      const rayCos = ray.cosOffset;
      const raySin = ray.sinOffset;
      let rdx: number;
      let rdy: number;
      if (rayCos !== undefined && raySin !== undefined) {
        rdx = cosA * rayCos - sinA * raySin;
        rdy = sinA * rayCos + cosA * raySin;
      } else {
        const rayAngle = c.angle + ray.angleOffset;
        rdx = Math.cos(rayAngle);
        rdy = Math.sin(rayAngle);
      }

      let bestObjFrac = 1.0;
      let hitObj = false;
      const rockHitDist = grid.raycastRock(c.x, c.y, rdx, rdy, rayRange);
      if (rockHitDist !== null) {
        bestObjFrac = rockHitDist / rayRange;
        hitObj = true;
      }

      for (let oi = 0; oi < nearbyRigid.length; oi++) {
        const tHit = raycastRigidObject(
          c.x,
          c.y,
          rdx,
          rdy,
          rayRange,
          nearbyRigid[oi],
          w,
          h,
          toroidal,
          nearbyRigidCos[oi],
          nearbyRigidSin[oi],
          nearbyRigidRadius[oi],
        );
        if (tHit !== null) {
          const frac = tHit / rayRange;
          if (frac < bestObjFrac) {
            bestObjFrac = frac;
            hitObj = true;
          }
        }
      }

      let bestFoodFrac = 1.0;
      let rayFoodProx = 0;
      for (let stepIdx = 1; stepIdx <= 3; stepIdx++) {
        const frac = stepIdx / 3;
        if (hitObj && frac > bestObjFrac) break;
        const sx = c.x + rdx * rayRange * frac;
        const sy = c.y + rdy * rayRange * frac;
        const val = grid.sampleNutrientFast(sx, sy);
        const prox = val * (1.0 - frac * 0.45);
        if (prox > rayFoodProx) rayFoodProx = prox;
        if (val > 0.24 && frac < bestFoodFrac) bestFoodFrac = frac;
      }

      let raySteerCached = Number.NaN;
      if (rayFoodProx > maxFoodProx) {
        maxFoodProx = rayFoodProx;
        raySteerCached = Math.tanh(ray.angleOffset * 1.5);
        foodSteer = raySteerCached;
      }

      let bestAgentFrac = 1.0;
      let hitAgent = false;
      const rayAdx = scratch.rayAgentDx;
      const rayAdy = scratch.rayAgentDy;
      const rayAhr = scratch.rayAgentHitRSq;
      const rayAcs = scratch.rayAgentCamoScale;
      for (let a = 0; a < rayAgentCount; a++) {
        const dx = rayAdx[a];
        const dy = rayAdy[a];
        const proj = dx * rdx + dy * rdy;
        if (proj <= 0 || proj > rayRange * rayAcs[a]) continue;
        const perpSq = dx * dx + dy * dy - proj * proj;
        if (perpSq <= rayAhr[a]) {
          const frac = proj / rayRange;
          if (frac < bestAgentFrac && (!hitObj || frac <= bestObjFrac)) {
            bestAgentFrac = frac;
            hitAgent = true;
          }
        }
      }

      if (hitObj) {
        const obsProx = 1.0 - bestObjFrac;
        if (obsProx > maxObstacleProx) {
          maxObstacleProx = obsProx;
          obstacleSteer =
            Math.abs(ray.angleOffset) < 0.05
              ? c.id % 2 === 0
                ? 0.35
                : -0.35
              : Number.isNaN(raySteerCached)
                ? (raySteerCached = Math.tanh(ray.angleOffset * 1.5))
                : raySteerCached;
        }
      }

      if (hitAgent) {
        const agentProx = 1.0 - bestAgentFrac;
        if (agentProx > maxAgentProx) {
          maxAgentProx = agentProx;
          agentSteer = Number.isNaN(raySteerCached)
            ? Math.tanh(ray.angleOffset * 1.5)
            : raySteerCached;
        }
      }

      if (hitObj && (!hitAgent || bestObjFrac <= bestAgentFrac)) {
        c.rayHits[r * 2] = bestObjFrac;
        c.rayHits[r * 2 + 1] = 3;
      } else if (hitAgent && bestAgentFrac <= bestFoodFrac) {
        c.rayHits[r * 2] = bestAgentFrac;
        c.rayHits[r * 2 + 1] = 2;
      } else if (rayFoodProx > 0.14) {
        c.rayHits[r * 2] = bestFoodFrac;
        c.rayHits[r * 2 + 1] = 1;
      } else {
        c.rayHits[r * 2] = 1.0;
        c.rayHits[r * 2 + 1] = 0;
      }
    }

    sensorBuf[3] = Math.min(1, maxFoodProx);
    sensorBuf[4] = foodSteer;
    if (nearestPrey && nearestPreyDistSq < queryR * queryR) {
      const preyDist = Math.sqrt(nearestPreyDistSq);
      const preyAng = normalizeAngle(Math.atan2(nearestPreyDy, nearestPreyDx) - c.angle);
      sensorBuf[5] = Math.min(1, Math.max(maxAgentProx, 1.0 - preyDist / Math.max(1, huntR)));
      sensorBuf[6] = Math.tanh(preyAng * 1.5);
    } else {
      sensorBuf[5] = Math.min(1, maxAgentProx);
      sensorBuf[6] = agentSteer;
    }
    sensorBuf[13] = Math.min(1, maxObstacleProx);
    if (nearestThreatDistSq < threatSenseR * threatSenseR) {
      const threatDist = Math.sqrt(nearestThreatDistSq);
      const threatAng = normalizeAngle(Math.atan2(nearestThreatDy, nearestThreatDx) - c.angle);
      sensorBuf[14] = clamp(1.0 - threatDist / Math.max(1, threatSenseR), 0, 1);
      sensorBuf[15] = Math.tanh(threatAng * 1.5);
    } else {
      sensorBuf[14] = 0;
      sensorBuf[15] = 0;
    }
    sensorBuf[16] = obstacleSteer;
    sensorBuf[17] = Math.tanh((valGradH.dx * rightX + valGradH.dy * rightY) * 5.5);
    sensorBuf[18] = Math.min(1, localCrowdCount / 5);
    sensorBuf[19] =
      tCode === TERRAIN_WATER
        ? clamp((c.genome.aquaticAdaptation - 0.35) * 1.5, -0.8, 0.9)
        : tCode === TERRAIN_REFUGE
          ? clamp(0.25 + c.genome.camouflage * 0.75 + c.traits.stealthBonus * 0.4, 0, 1)
          : tCode === TERRAIN_FERTILE
            ? isCarnivore
              ? 0.15
              : 0.65
            : tCode === TERRAIN_BARREN
              ? clamp((c.genome.aridTolerance - 0.55) * 1.4, -0.8, 0.5)
              : -0.9;

    // Evaluate regional density, crowding, predation risk & food depletion stress -> smart migration
    env.sampleCoarseTriplet(c.x, c.y, scratch.coarseTripletBuf);
    const regHerb = scratch.coarseTripletBuf.herb;
    const regOmni = scratch.coarseTripletBuf.omni;
    const regCarn = scratch.coarseTripletBuf.carn;
    const regPrey = regHerb + regOmni * 0.65;
    const regPreyDensity = regPrey * regAreaNorm;
    const regHuntSat =
      regPreyDensity > 0
        ? (regPreyDensity * regPreyDensity) / (0.30 + regPreyDensity * regPreyDensity)
        : 0;
    const localBinDensity = isCarnivore ? regCarn * regAreaNorm : (regHerb + regOmni + regCarn) * regAreaNorm;
    const crowdingBaseline = isCarnivore ? Math.max(2.0, 3.6 - 1.2 * c.genome.territoriality) : 6.0;
    const crowdStress = clamp(
      (localCrowdCount * 0.55 + mediumCrowdCount * 0.32 + localBinDensity * 0.16) /
        crowdingBaseline,
      0,
      1.5,
    );
    const resourceStress = isCarnivore
      ? !nearestPrey && (c.ticksSinceLastMeal > 95 || energyFracPre < 0.56)
        ? clamp(
            (Math.max(0, c.ticksSinceLastMeal - 65) / 150) * 0.72 +
              Math.max(0, 0.58 - energyFracPre) * 1.05,
            0.42,
            1.0,
          )
        : 0
      : isOmnivore
        ? clamp((0.14 - localN - localCarcass * 0.65) / 0.14, 0, 1) *
          (1.0 - 0.25 * c.genome.dietPlasticity)
        : clamp((0.14 - localN) / 0.14, 0, 1);
    const crowdStressTerm = crowdStress * (1.0 - 0.52 * c.genome.crowdTolerance) * 0.68;
    const resourceStressTerm = resourceStress * (isCarnivore ? 0.76 : 0.44);
    const fearStressTerm = !isCarnivore ? c.fearLevel * (0.35 + 0.45 * c.genome.caution) : 0;
    const hazardStressTerm = localH * 0.35 * (1.0 - 0.6 * c.genome.thermalTolerance);
    const prefTemp = 0.34 + 0.44 * c.genome.thermalTolerance;
    const tempMismatch = Math.max(0, Math.abs(localTemp - prefTemp) - 0.24);
    const thermalStressTerm = tempMismatch * 0.42;
    const shockStressTerm = localShockIntensity * 0.32;
    const rawStress = clamp(
      crowdStressTerm +
        resourceStressTerm +
        fearStressTerm +
        hazardStressTerm +
        thermalStressTerm +
        shockStressTerm,
      0,
      1,
    );
    c.localStress = c.localStress * 0.90 + rawStress * 0.10;

    if (c.migrationTimer > 0) {
      c.migrationTimer--;
      if (c.migrationTimer === 0) {
        c.migrationCooldown = isCarnivore
          ? Math.round(70 + (1.0 - c.genome.migrationDrive) * 90)
          : Math.round(140 + (1.0 - c.genome.migrationDrive) * 140);
        c.migrationReason = 'none';
        if (isCarnivore && c.homeStrength < 0.35) {
          c.homeX = c.x;
          c.homeY = c.y;
          c.homeStrength = 0.35;
        }
      } else if (isCarnivore && nearestPrey !== null) {
        c.migrationTimer = 0;
        c.migrationCooldown = Math.round(70 + (1.0 - c.genome.migrationDrive) * 90);
        c.migrationReason = 'none';
        c.homeX = c.x;
        c.homeY = c.y;
        c.homeStrength = Math.max(c.homeStrength, 0.38);
      } else if (
        c.age % 32 === 0 &&
        c.fearLevel < 0.30 &&
        !isCarnivore &&
        localN > 0.24 &&
        c.localStress < 0.28
      ) {
        c.migrationTimer = 0;
        c.migrationCooldown = 120;
        c.migrationReason = 'none';
      }
    } else {
      if (c.migrationCooldown > 0) c.migrationCooldown--;
      const triggerThreshold = clamp(
        0.66 - 0.30 * c.genome.migrationDrive + 0.14 * c.genome.crowdTolerance,
        0.32,
        0.82,
      );
      const wantsHerdJoin =
        !isCarnivore &&
        herdMigCount >= 2 &&
        (c.genome.sociality + c.genome.packCoordination) > 0.75 &&
        rawStress > 0.24;
      if (
        c.migrationCooldown === 0 &&
        c.age >= 24 &&
        c.energy > maxE * (isCarnivore || isOmnivore ? 0.12 : 0.24) &&
        (c.localStress > triggerThreshold || fearStressTerm > 0.58 || wantsHerdJoin)
      ) {
        let reason: MigrationReason = 'resource';
        if (fearStressTerm >= crowdStressTerm && fearStressTerm >= resourceStressTerm && fearStressTerm > 0.28) {
          reason = 'predator';
        } else if (wantsHerdJoin && c.localStress <= triggerThreshold) {
          reason = 'herd';
        } else if (crowdStressTerm >= resourceStressTerm) {
          reason = 'crowding';
        }
        c.migrationReason = reason;
        c.migrationAngle =
          reason === 'herd'
            ? normalizeAngle(Math.atan2(herdMigSin, herdMigCos))
            : chooseMigrationHeading(env, c, reason, preyRadarScale);
        c.migrationTimer = Math.min(
          440,
          Math.round(
            (isCarnivore
              ? 100 + 125 * c.genome.migrationDrive
              : 80 + 115 * c.genome.migrationDrive) * migDurScale,
          ),
        );
        env.totalMigrations++;
      }
    }

    sensorBuf[20] = clamp(c.localStress, 0, 1);
    sensorBuf[21] =
      c.migrationTimer > 0
        ? clamp(normalizeAngle(c.migrationAngle - c.angle) / Math.PI, -1, 1)
        : 0;
    sensorBuf[22] = clamp(c.fearLevel, 0, 1);
    sensorBuf[23] = seasonScarcityCue;
    sensorBuf[24] = clamp(daylight * 2 - 1, -1, 1);
    sensorBuf[25] = clamp(c.gutFill / Math.max(1, c.traits.gutCapacity), 0, 1);
    sensorBuf[26] = clamp(Math.max(c.pathogenLoad, localSickRisk), 0, 1);
    sensorBuf[27] = clamp(
      Math.hypot(scratch.flowScratch.x, scratch.flowScratch.y) * 0.65 +
        localShockIntensity * 0.65 +
        tempMismatch * 0.85 +
        localFire * 1.2,
      0,
      1,
    );
    sensorBuf[28] = clamp(localCarcass * 8.0, 0, 1);
    sensorBuf[29] = clamp(localFloraDef, 0, 1);
    sensorBuf[30] = clamp((flockCount + packMateCount) / 4.0, 0, 1);
    const allyDx = isCarnivore && packMateCount > 0 ? packDx : flockCount > 0 ? flockDx : 0;
    const allyDy = isCarnivore && packMateCount > 0 ? packDy : flockCount > 0 ? flockDy : 0;
    sensorBuf[31] =
      allyDx !== 0 || allyDy !== 0
        ? Math.tanh(normalizeAngle(Math.atan2(allyDy, allyDx) - c.angle) * 1.5)
        : 0;

    // Neural network evaluation (32-sensor / 8-motor 2-tier NEAT brain)
    forwardCompiledNet(c.brain, sensorBuf);
    const motorBase = c.brain.nodeCount - MOTOR_COUNT;
    if (motorBase < 0) continue;
    let thrust = c.brain.activations[motorBase];
    let turn = c.brain.activations[motorBase + 1];
    let eat = c.brain.activations[motorBase + 2];
    const pheromoneEmit = c.brain.activations[motorBase + 3];
    const reproduceSignal = c.brain.activations[motorBase + 4];
    const signalMotor = c.brain.activations[motorBase + 5];
    const burstStalk = clamp(c.brain.activations[motorBase + 6], -1, 1);
    const specialMotor = clamp(c.brain.activations[motorBase + 7], -1, 1);

    // Evaluate guild-aware hunger & starvation fatigue state
    const energyRatio = Math.max(0, c.energy / Math.max(1, maxE));
    const fastingThreshold = isCarnivore ? 520 : 200;
    c.refreshHungerState(maxE);
    const starvationSeverity = c.starving
      ? Math.min(
          1,
          Math.max(
            0,
            Math.max(
              (0.22 - energyRatio) / 0.22,
              energyRatio < (isCarnivore ? 0.45 : 0.65)
                ? (c.ticksSinceLastMeal - fastingThreshold) / 180
                : 0,
            ),
          ),
        )
      : 0;

    // Brain-first behavioral control with NEAT maturity-faded spinal reflexes
    const { reflexScale } = computeNeuralMaturityAndReflex(
      c.genome.generation,
      hiddenCount,
      c.brain.neuralDepth,
    );

    if (localFire > 0.04 && tCode !== TERRAIN_WATER) {
      grid.sampleFireGradient(c.x, c.y, scratch.fireGradBuf);
      const fgSq = scratch.fireGradBuf.dx * scratch.fireGradBuf.dx + scratch.fireGradBuf.dy * scratch.fireGradBuf.dy;
      if (fgSq > 1e-8) {
        const fleeFireAng = Math.atan2(-scratch.fireGradBuf.dy, -scratch.fireGradBuf.dx);
        const angDiff = normalizeAngle(fleeFireAng - c.angle);
        turn = clamp(
          turn * (1 - 0.50 * reflexScale) + clamp(angDiff * 1.4, -1, 1) * (0.68 * reflexScale),
          -1.4,
          1.4,
        );
      } else {
        turn = clamp(turn + (c.id % 2 === 0 ? 0.42 : -0.42) * reflexScale, -1.4, 1.4);
      }
      thrust = clamp(Math.max(thrust, 0.34 + 0.36 * reflexScale), -0.4, 1.15);
    } else if (localH > 0.26) {
      const ghSq = valGradH.dx * valGradH.dx + valGradH.dy * valGradH.dy;
      if (ghSq > 1e-8) {
        const escapeAng = Math.atan2(-valGradH.dy, -valGradH.dx);
        const angDiff = normalizeAngle(escapeAng - c.angle);
        turn = clamp(
          turn * (1 - 0.45 * reflexScale) + clamp(angDiff * 1.4, -1, 1) * (0.62 * reflexScale),
          -1.4,
          1.4,
        );
      } else {
        turn = clamp(turn + (c.id % 2 === 0 ? 0.35 : -0.35) * reflexScale, -1.4, 1.4);
      }
      thrust = clamp(Math.max(thrust, 0.22 + 0.32 * reflexScale), -0.4, 1.15);
    } else if (
      nearestPrey &&
      (!isOmnivore || c.fearLevel <= 0.25) &&
      energyRatio < (isCarnivore ? effCarnHuntCap : omniHuntThresh)
    ) {
      const strikeReach = effRadius + nearestPrey.effectiveRadius() + 2.0 + c.traits.reachBonus * 0.35;
      const closeChaseR = strikeReach * 1.38;
      const midChaseR = Math.min(huntR, strikeReach * 2.2);
      const targetAng = Math.atan2(nearestPreyDy, nearestPreyDx);
      const angDiff = normalizeAngle(targetAng - c.angle);
      if (nearestPreyDistSq <= closeChaseR * closeChaseR) {
        turn = clamp(
          turn * (1 - 0.38 * reflexScale) + clamp(angDiff * 1.4, -1, 1) * (0.56 * reflexScale),
          -1.4,
          1.4,
        );
        if (nearestPreyDistSq <= strikeReach * strikeReach && eat > -0.15) {
          eat = Math.max(eat, 0.45 + 0.45 * reflexScale);
        }
      } else if (regHuntSat > 0.25 && preyDensityScale > 0.35 && nearestPreyDistSq <= midChaseR * midChaseR) {
        turn = clamp(
          turn * (1 - 0.22 * reflexScale) + clamp(angDiff * 1.2, -1, 1) * (0.24 * reflexScale),
          -1.4,
          1.4,
        );
        if (energyRatio < 0.58) {
          thrust = clamp(Math.max(thrust, 0.28 + 0.24 * reflexScale), -0.4, 1.15);
        }
      }
    } else if (isCarnivore) {
      if (c.homeStrength > 0) {
        const homeDecay = c.starving || c.migrationTimer > 0 ? 0.004 : 0.00035;
        c.homeStrength = Math.max(0, c.homeStrength - homeDecay);
      }
      if (
        c.energy > maxE * 0.28 &&
        c.genome.territoriality > 0.25 &&
        c.homeStrength > 0.25 &&
        (c.age + c.id) % 24 === 0 &&
        tCode !== TERRAIN_ROCK
      ) {
        grid.deposit(
          'pheromones',
          c.x,
          c.y,
          1.8,
          -Math.min(0.12, 0.05 + c.genome.territoriality * 0.08),
        );
      }
      if (burstStalk <= 0.25) {
        const cruiseCap = 0.36 + 0.26 * preyDensityScale;
        thrust = Math.min(thrust, energyRatio > 0.55 ? cruiseCap : cruiseCap + 0.08);
      }
      if (
        localCarcass > 0.0004 &&
        energyRatio < 0.72 &&
        gradK.dx * gradK.dx + gradK.dy * gradK.dy > 1e-8
      ) {
        const kAng = Math.atan2(gradK.dy, gradK.dx);
        const angDiff = normalizeAngle(kAng - c.angle);
        turn = clamp(
          turn * (1 - 0.25 * reflexScale) + clamp(angDiff * 1.3, -1, 1) * (0.32 * reflexScale),
          -1.3,
          1.3,
        );
      } else if (c.genome.territoriality > 0.45 && rivalPredCount > 0) {
        const awayAng = Math.atan2(rivalPredDy, rivalPredDx);
        const angDiff = normalizeAngle(awayAng - c.angle);
        turn = clamp(turn + clamp(angDiff, -1, 1) * 0.16 * c.genome.territoriality, -1.3, 1.3);
      } else if (c.genome.packCoordination > 0.50 && packMateCount > 0) {
        const packAng = Math.atan2(packDy, packDx);
        const angDiff = normalizeAngle(packAng - c.angle);
        turn = clamp(turn + clamp(angDiff, -1, 1) * 0.14 * c.genome.packCoordination, -1.3, 1.3);
      } else if (
        c.migrationTimer === 0 &&
        c.homeStrength > 0.25 &&
        !c.starving &&
        tCode !== TERRAIN_ROCK
      ) {
        const hDx = toroidalDelta(c.x, c.homeX, w, toroidal);
        const hDy = toroidalDelta(c.y, c.homeY, h, toroidal);
        const homeDist = Math.hypot(hDx, hDy);
        const homeRad = 38 + 24 * (1.0 - c.genome.territoriality);
        if (homeDist > homeRad) {
          const homeAng = Math.atan2(hDy, hDx);
          const angDiff = normalizeAngle(homeAng - c.angle);
          turn = clamp(turn + clamp(angDiff, -1, 1) * 0.12 * c.homeStrength, -1.3, 1.3);
        }
      }
    } else {
      if (tCode === TERRAIN_REFUGE && localH < 0.15 && localFire < 0.05) {
        c.refugeX = c.x;
        c.refugeY = c.y;
        c.refugeStrength = Math.min(1.0, Math.max(0.42, c.refugeStrength + 0.15));
      } else if (c.refugeStrength > 0) {
        c.refugeStrength = localFire > 0.08 ? 0 : Math.max(0, c.refugeStrength - 0.0004);
      }
      if (c.homeStrength > 0) {
        const hDx = toroidalDelta(c.x, c.homeX, w, toroidal);
        const hDy = toroidalDelta(c.y, c.homeY, h, toroidal);
        const homeDistSq = hDx * hDx + hDy * hDy;
        if (homeDistSq < 8.0 * 8.0 && localN < 0.05) {
          c.homeStrength = Math.max(0, c.homeStrength - 0.12);
        } else {
          const decay = c.migrationTimer > 0 ? 0.004 : localN < 0.04 ? 0.0012 : 0.0002;
          c.homeStrength = Math.max(0, c.homeStrength - decay);
        }
      }
    }

    // Ecology of Fear refuge / evasion steering bias on prey
    if (!isCarnivore && c.fearLevel > 0.35 && localH <= 0.26 && localFire <= 0.04 && tCode !== TERRAIN_REFUGE) {
      const fearAssist = 0.28 + 0.25 * reflexScale;
      if (nearestThreatDistSq < threatSenseR * threatSenseR) {
        const fleeAng = Math.atan2(-nearestThreatDy, -nearestThreatDx);
        const angDiff = normalizeAngle(fleeAng - c.angle);
        turn = clamp(
          turn * (1 - 0.32 * reflexScale) + clamp(angDiff * 1.4, -1, 1) * (fearAssist * c.fearLevel),
          -1.4,
          1.4,
        );
      } else {
        let foundNearRefuge = false;
        for (let probe = -1; probe <= 1; probe++) {
          const pAng = c.angle + probe * 0.65;
          if (grid.getTerrainAt(c.x + Math.cos(pAng) * 4.5, c.y + Math.sin(pAng) * 4.5) === TERRAIN_REFUGE) {
            turn = clamp(turn + probe * fearAssist * c.fearLevel, -1.4, 1.4);
            foundNearRefuge = true;
            break;
          }
        }
        if (!foundNearRefuge && c.refugeStrength > 0.25) {
          const rDx = toroidalDelta(c.x, c.refugeX, w, toroidal);
          const rDy = toroidalDelta(c.y, c.refugeY, h, toroidal);
          const rDistSq = rDx * rDx + rDy * rDy;
          if (rDistSq > 9.0 && rDistSq < 85.0 * 85.0) {
            const refAng = Math.atan2(rDy, rDx);
            const angDiff = normalizeAngle(refAng - c.angle);
            turn = clamp(turn + clamp(angDiff, -1, 1) * 0.24 * c.refugeStrength, -1.4, 1.4);
          }
        }
      }
    }

    if (
      !isCarnivore &&
      c.migrationTimer === 0 &&
      !nearestPrey &&
      localN < 0.08 &&
      c.fearLevel < 0.25 &&
      c.homeStrength > 0.30 &&
      localH <= 0.26 &&
      localFire <= 0.04
    ) {
      const hDx = toroidalDelta(c.x, c.homeX, w, toroidal);
      const hDy = toroidalDelta(c.y, c.homeY, h, toroidal);
      const hDistSq = hDx * hDx + hDy * hDy;
      if (hDistSq > 36.0 && hDistSq < 90.0 * 90.0) {
        const homeAng = Math.atan2(hDy, hDx);
        const angDiff = normalizeAngle(homeAng - c.angle);
        turn = clamp(turn + clamp(angDiff * 1.1, -1, 1) * 0.18 * c.homeStrength, -1.3, 1.3);
      }
    }

    if (
      seeksMate &&
      nearestMateDistSq < 12.0 * 12.0 &&
      !nearestPrey &&
      localH <= 0.26 &&
      localFire <= 0.04
    ) {
      const mAng = Math.atan2(nearestMateDy, nearestMateDx);
      const angDiff = normalizeAngle(mAng - c.angle);
      turn = clamp(turn + clamp(angDiff * 1.2, -1, 1) * 0.32, -1.4, 1.4);
      thrust = clamp(Math.max(thrust, 0.36), -0.4, 1.1);
    } else if (
      seeksHost &&
      nearestHostDistSq < 12.0 * 12.0 &&
      !nearestPrey &&
      localH <= 0.26 &&
      localFire <= 0.04
    ) {
      const hostAng = Math.atan2(nearestHostDy, nearestHostDx);
      const angDiff = normalizeAngle(hostAng - c.angle);
      const hostAssist = 0.24 + 0.22 * reflexScale;
      turn = clamp(turn + clamp(angDiff * 1.2, -1, 1) * hostAssist, -1.4, 1.4);
      thrust = clamp(Math.max(thrust, 0.34 + 0.20 * reflexScale), -0.4, 1.1);
    } else if (tempMismatch > 0.14 && localH <= 0.26 && localFire <= 0.04 && !nearestPrey && ((tick + c.id) & 1) === 0) {
      const tL = grid.sampleTemperature(c.x + Math.cos(c.angle - 0.65) * 6.0, c.y + Math.sin(c.angle - 0.65) * 6.0);
      const tR = grid.sampleTemperature(c.x + Math.cos(c.angle + 0.65) * 6.0, c.y + Math.sin(c.angle + 0.65) * 6.0);
      const errL = Math.abs(tL - prefTemp);
      const errR = Math.abs(tR - prefTemp);
      if (Math.abs(errL - errR) > 0.02) {
        turn = clamp(turn + (errL < errR ? -0.18 : 0.18) * clamp(tempMismatch * 2.5, 0.3, 1.0), -1.3, 1.3);
      }
    }

    if (
      c.genome.sociality > 0.55 &&
      flockCount > 0 &&
      localCrowdCount < 2 &&
      tightCrowdCount === 0 &&
      !nearestPrey &&
      flockDx * flockDx + flockDy * flockDy > 4.0
    ) {
      const flockAng = Math.atan2(flockDy, flockDx);
      const angDiff = normalizeAngle(flockAng - c.angle);
      turn = clamp(turn + clamp(angDiff, -1, 1) * 0.15 * c.genome.sociality, -1.3, 1.3);
    } else if (
      c.traits.herbivoreEfficiency > 0 &&
      localN < 0.08 &&
      !nearestPrey &&
      Math.abs(turn) < 0.08
    ) {
      const wander =
        Math.sin(c.age * 0.08 * c.genome.gaitFrequency + c.id * 1.7) *
        0.24 *
        c.genome.exploration;
      turn = clamp(turn + wander, -1.2, 1.2);
    }

    if (
      c.pathogenLoad < 0.10 &&
      localSickCount > 0 &&
      localH <= 0.26 &&
      !nearestPrey &&
      sickDx * sickDx + sickDy * sickDy > 1e-6
    ) {
      const avoidSickAng = Math.atan2(sickDy, sickDx);
      const angDiff = normalizeAngle(avoidSickAng - c.angle);
      turn = clamp(turn + clamp(angDiff, -1, 1) * 0.22 * reflexScale, -1.3, 1.3);
    } else if (
      !isCarnivore &&
      lureWeight > 0.12 &&
      localH <= 0.26 &&
      !nearestPrey &&
      c.fearLevel < 0.35 &&
      lureDx * lureDx + lureDy * lureDy > 1e-6
    ) {
      const lureAng = Math.atan2(lureDy, lureDx);
      const angDiff = normalizeAngle(lureAng - c.angle);
      turn = clamp(
        turn + clamp(angDiff, -1, 1) * 0.22 * Math.min(1, lureWeight) * reflexScale,
        -1.3,
        1.3,
      );
    }

    // Smart migration steering across frontier when crowding/resource stress triggers relocation
    if (
      c.migrationTimer > 0 &&
      localH <= 0.26 &&
      !nearestPrey &&
      nearestThreatDistSq >= threatSenseR * threatSenseR
    ) {
      if (tCode === TERRAIN_ROCK || maxObstacleProx > 0.65) {
        c.migrationAngle = chooseMigrationHeading(env, c, c.migrationReason, preyRadarScale);
      }
      const migDiff = normalizeAngle(c.migrationAngle - c.angle);
      const migWeight = clamp(0.32 + 0.32 * c.genome.migrationDrive, 0.32, 0.64);
      turn = clamp(
        turn * (1 - migWeight * 0.45) + clamp(migDiff * 1.4, -1, 1) * migWeight,
        -1.4,
        1.4,
      );
      thrust = clamp(Math.max(thrust, 0.44 + 0.22 * c.genome.migrationDrive), -0.4, 1.05);
    } else if (
      // Mild anti-crowding dispersal so dense herbivore groups avoid clustering pile-ups
      (localCrowdCount >= 3 || tightCrowdCount >= 1) &&
      crowdDx * crowdDx + crowdDy * crowdDy > 1e-6 &&
      !nearestPrey
    ) {
      const disperseAng = Math.atan2(crowdDy, crowdDx);
      const angDiff = normalizeAngle(disperseAng - c.angle);
      const crowdUrgency = clamp((localCrowdCount - 2) * 0.25 + tightCrowdCount * 0.40, 0.2, 1.0);
      const steerWeight = clamp(0.25 + 0.35 * crowdUrgency, 0.25, 0.60);
      turn = clamp(
        turn * (1 - steerWeight * 0.55) + clamp(angDiff * 1.4, -1, 1) * steerWeight,
        -1.4,
        1.4,
      );
      thrust = clamp(Math.max(thrust, 0.30 + 0.28 * crowdUrgency), -0.4, 1.05);
    }

    // Immediate head-on collision reflex
    if (maxObstacleProx > 0.78) {
      const avoidSign =
        Math.abs(obstacleSteer) > 0.05
          ? -Math.sign(obstacleSteer)
          : c.id % 2 === 0
            ? 1
            : -1;
      turn = clamp(turn + avoidSign * 0.45, -1.4, 1.4);
    }

    c.lastThrust = thrust;
    c.lastTurn = turn;
    c.lastEat = eat;
    c.lastPheromone = pheromoneEmit;
    c.lastReproduce = reproduceSignal;
    c.lastSignalMotor = signalMotor;
    c.lastBurst = burstStalk;
    c.lastSpecial = specialMotor;

    // Habitat speed & fluid drag multipliers driven by niche adaptation genes (omnivores buffered 30%)
    let terrainSpeedMult = 1.0;
    let dragMult = 1.0;
    let barrenDrain = 0;
    const omniAdaptBuffer = isOmnivore ? 0.70 : 1.0;
    if (tCode === TERRAIN_WATER) {
      const waterPenalty = (1.0 - (0.36 + 0.58 * c.genome.aquaticAdaptation)) * omniAdaptBuffer;
      terrainSpeedMult = 1.0 - waterPenalty;
      dragMult = 1.0 + (1.30 - 1.25 * c.genome.aquaticAdaptation) * omniAdaptBuffer;
    } else if (tCode === TERRAIN_REFUGE) {
      terrainSpeedMult = 0.86;
      dragMult = 1.12;
    } else if (tCode === TERRAIN_BARREN) {
      terrainSpeedMult = 0.96;
      dragMult = 1.08;
      barrenDrain =
        (isCarnivore ? 0.048 : 0.088) *
        (1.0 - 0.78 * c.genome.aridTolerance) *
        omniAdaptBuffer;
    }

    // Biomechanical locomotion mode & burst/stalk energetics
    const gaitPhase = c.age * 0.22 * c.genome.gaitFrequency + c.id * 1.1;
    let locoAccelMult = 1.0;
    let locoDamp = 0.86;
    let locoTurnMult = 1.0;
    let locoKineticMult = 1.0;
    let locoMaxSpdMult = 1.0;

    switch (c.traits.locomotionMode) {
      case 'undulate':
        locoAccelMult = 0.96 + 0.16 * Math.abs(Math.sin(gaitPhase));
        locoDamp = 0.86;
        locoTurnMult = 1.12;
        locoKineticMult = 1.0;
        locoMaxSpdMult = 1.05;
        break;
      case 'crawl_stride': {
        const stride = Math.max(0.68, Math.sin(gaitPhase) * 0.36 + 0.92);
        locoAccelMult = (1.16 + 0.24 * c.traits.tractionFactor) * stride;
        locoDamp = 0.82;
        locoTurnMult = 1.26;
        locoKineticMult = 0.94;
        locoMaxSpdMult = 1.02;
        if (tCode === TERRAIN_BARREN || tCode === TERRAIN_FERTILE) locoAccelMult *= 1.08;
        break;
      }
      case 'jet_pulse': {
        const jetCycle = Math.max(0, Math.sin(gaitPhase));
        locoAccelMult = jetCycle > 0.22 ? 1.38 : 0.42;
        locoDamp = 0.89;
        locoTurnMult = 0.98;
        locoKineticMult = 0.88;
        locoMaxSpdMult = 1.04;
        if (tCode === TERRAIN_WATER) locoAccelMult *= 1.12;
        break;
      }
      case 'wing_glide':
        locoAccelMult = 0.62 + 0.14 * c.traits.glideEfficiency;
        locoDamp = 0.91;
        locoTurnMult = 0.86;
        locoKineticMult = Math.max(0.80, 0.96 - 0.14 * c.traits.glideEfficiency);
        locoMaxSpdMult = 1.06 + 0.05 * c.traits.glideEfficiency;
        break;
      case 'radial_spin':
        locoAccelMult = 1.02 + 0.18 * c.traits.tractionFactor;
        locoDamp = 0.85;
        locoTurnMult = 1.30;
        locoKineticMult = 0.88;
        locoMaxSpdMult = 1.00;
        break;
      case 'pseudopod':
        locoAccelMult = 1.05 + 0.28 * Math.max(0, Math.sin(gaitPhase * 0.75));
        locoDamp = 0.83;
        locoTurnMult = 1.18;
        locoKineticMult = 0.84;
        locoMaxSpdMult = 0.98;
        break;
      case 'cilia_glide':
        locoAccelMult = 1.04 + 0.12 * Math.sin(gaitPhase * 1.4);
        locoDamp = 0.87;
        locoTurnMult = 1.24;
        locoKineticMult = 0.86;
        locoMaxSpdMult = 1.01;
        if (tCode === TERRAIN_WATER) locoAccelMult *= 1.10;
        break;
      case 'drift_sail':
        locoAccelMult = 0.72 + 0.18 * c.traits.glideEfficiency;
        locoDamp = 0.92;
        locoTurnMult = 0.82;
        locoKineticMult = Math.max(0.76, 0.92 - 0.16 * c.traits.glideEfficiency);
        locoMaxSpdMult = 1.05 + 0.06 * c.traits.glideEfficiency;
        break;
      case 'peristaltic_crawl': {
        const waveP = 0.66 + 0.42 * Math.abs(Math.sin(gaitPhase * 0.9));
        locoAccelMult = (0.98 + 0.22 * c.traits.tractionFactor) * waveP;
        locoDamp = 0.81;
        locoTurnMult = 1.18;
        locoKineticMult = 0.80;
        locoMaxSpdMult = 0.96;
        if (tCode === TERRAIN_BARREN || tCode === TERRAIN_FERTILE) locoAccelMult *= 1.12;
        break;
      }
      case 'hydro_hop': {
        const hopPulse = Math.sin(gaitPhase * 0.82);
        locoAccelMult = hopPulse > 0.42 ? 1.54 : 0.48;
        locoDamp = 0.88;
        locoTurnMult = 1.04;
        locoKineticMult = 0.90;
        locoMaxSpdMult = 1.09;
        break;
      }
      case 'anchor_tether':
        locoAccelMult = tCode === TERRAIN_REFUGE ? 0.74 : 0.86;
        locoDamp = 0.80;
        locoTurnMult = 1.38 + 0.16 * c.traits.anchorGrip;
        locoKineticMult = 0.78;
        locoMaxSpdMult = 0.90;
        break;
      case 'pulse_beat':
        locoAccelMult = 0.88 + 0.24 * (0.5 + 0.5 * Math.sin(gaitPhase * 1.3));
        locoDamp = 0.90;
        locoTurnMult = 1.24;
        locoKineticMult = 0.82;
        locoMaxSpdMult = 1.04;
        if (tCode === TERRAIN_WATER) locoAccelMult *= 1.10;
        break;
    }

    const burstAmt = burstStalk > 0.2 ? (burstStalk - 0.2) / 0.8 : 0;
    const stalkAmt = burstStalk < -0.2 ? (-burstStalk - 0.2) / 0.8 : 0;
    const burstAccelMult = 1.0 + burstAmt * 0.35 - stalkAmt * 0.45;
    const burstKineticMult = 1.0 + burstAmt * 0.28 - stalkAmt * 0.20;

    // Within-host SIR pathogen emergence, antigenic epoch strain drift, contagion, and clearance
    if (
      count >= 24 &&
      sameSpeciesNearby >= 5 &&
      localCrowdCount >= 6 &&
      c.pathogenLoad < 0.05
    ) {
      const emergeStrain = (((hashSpeciesStrain(c.genome.speciesId) + (tick >>> 9)) >>> 0) || 1);
      if (computeEffectiveImmunity(c, emergeStrain) < 0.30) {
        const emergeP = 0.0022 * Math.min(3, sameSpeciesNearby - 4);
        if (rng.next() < emergeP) {
          c.pathogenLoad = 0.24;
          c.pathogenStrain = emergeStrain;
        }
      }
    }
    if (incomingInfection > 0) {
      const inStrain = incomingStrain > 0 ? incomingStrain : c.pathogenStrain;
      if (computeEffectiveImmunity(c, inStrain) < 0.88) {
        c.pathogenLoad = Math.min(1.0, c.pathogenLoad + Math.min(0.18, incomingInfection * 0.45));
        if (c.pathogenStrain === 0 && incomingStrain > 0) {
          c.pathogenStrain = incomingStrain;
        }
      }
    }
    const immTrait = clamp(c.genome.immuneInvestment, 0, 1);
    if (c.pathogenLoad > 0) {
      const effImm = computeEffectiveImmunity(c, c.pathogenStrain);
      const weakBonus = starvationSeverity * 0.012;
      const growthRate = 0.032 * (1.0 - effImm * 0.82) + weakBonus;
      const clearRate =
        (0.014 + effImm * 0.044 + (1.0 - starvationSeverity) * 0.006) * (0.75 + 0.65 * immTrait);
      c.pathogenLoad = clamp(c.pathogenLoad + (growthRate - clearRate) * 0.16, 0, 1.0);
      if (c.pathogenLoad > 0.08) {
        const rampRate = 0.0042 + 0.0068 * immTrait;
        c.immunity = Math.min(1.0, c.immunity + rampRate * c.pathogenLoad);
        if (c.pathogenStrain > 0) {
          c.immuneStrain = c.pathogenStrain;
        }
      } else if (c.pathogenLoad < 0.02) {
        c.pathogenLoad = 0;
        c.pathogenStrain = 0;
      }
    } else if (c.immunity > 0) {
      const immDecay = 0.00085 - 0.00045 * immTrait;
      c.immunity = Math.max(0, c.immunity - immDecay);
      if (c.immunity <= 0) {
        c.immuneStrain = 0;
      }
    }

    const torporAmt = specialMotor < -0.35 ? (-specialMotor - 0.35) / 0.65 : 0;
    const bioPulseAmt = specialMotor > 0.35 ? (specialMotor - 0.35) / 0.65 : 0;
    const torporSlowMult = 1.0 - 0.34 * torporAmt;

    // Life stage, starvation, bio-electric stun, pathogen sluggishness, torpor, temperature & dormancy affect motility
    const starveSlowFactor = isCarnivore ? 0.30 : 0.45;
    const stunMult = c.stunTimer > 0 ? 0.35 : 1.0;
    const preDormantMult = c.dormant ? 0.62 : 1.0;
    const diseaseSlowMult = c.pathogenLoad > 0.15 ? 1.0 - 0.24 * c.pathogenLoad : 1.0;
    const woundMoveMult = 0.72 + 0.28 * c.health;
    const gravidMoveMult = c.gestationTimer > 0 ? 0.88 : 1.0;
    const q10Move = 0.50 + 0.50 * q10Mult;
    const mobilityMult =
      (1.0 - starveSlowFactor * starvationSeverity) *
      ageMod.statMult *
      terrainSpeedMult *
      stunMult *
      preDormantMult *
      diseaseSlowMult *
      woundMoveMult *
      gravidMoveMult *
      torporSlowMult *
      q10Move;
    c.angle = normalizeAngle(
      c.angle + turn * c.traits.turnPower * locoTurnMult * 0.16 * mobilityMult,
    );
    const moveCos = Math.cos(c.angle);
    const moveSin = Math.sin(c.angle);
    const accel =
      ((thrust * c.traits.thrustPower * locoAccelMult * burstAccelMult * 0.22) /
        c.traits.mass) *
      mobilityMult;
    c.vx = (c.vx + moveCos * accel) * locoDamp;
    c.vy = (c.vy + moveSin * accel) * locoDamp;

    const maxSpd = 1.8 * mobilityMult * locoMaxSpdMult * (1.0 + burstAmt * 0.22);
    const speedSq = c.vx * c.vx + c.vy * c.vy;
    if (speedSq > maxSpd * maxSpd && speedSq > 1e-8) {
      const inv = maxSpd / Math.sqrt(speedSq);
      c.vx *= inv;
      c.vy *= inv;
    }

    const flowSens =
      (tCode === TERRAIN_WATER ? 0.55 : 0.12) *
      (1.0 - 0.72 * c.traits.anchorGrip) *
      (1.0 - 0.35 * torporAmt) *
      (c.traits.locomotionMode === 'drift_sail' || c.traits.locomotionMode === 'cilia_glide'
        ? 1.25
        : 1.0);
    c.vx += scratch.flowScratch.x * flowSens;
    c.vy += scratch.flowScratch.y * flowSens;

    c.x += c.vx;
    c.y += c.vy;
    if (c.hostId !== null) {
      const host = scratch.hostLookup.get(c.hostId);
      if (host && host.energy > 0 && host.health > 0) {
        const tdx = toroidalDelta(c.x, host.x, w, toroidal);
        const tdy = toroidalDelta(c.y, host.y, h, toroidal);
        const tDist = Math.hypot(tdx, tdy);
        const targetR = (host.effectiveRadius() + effRadius) * 0.85;
        if (tDist > targetR * 1.1 && tDist > 1e-4) {
          const pull = (tDist - targetR) * 0.55;
          c.x += (tdx / tDist) * pull;
          c.y += (tdy / tDist) * pull;
        }
        c.vx = c.vx * 0.55 + host.vx * 0.45;
        c.vy = c.vy * 0.55 + host.vy * 0.45;
      }
    }
    resolveCreatureVsTerrainRock(c, grid);
    enforceCreatureBounds(c, w, h, boundary);

    // Non-linear v^2 kinetic cost, circadian resting, local CNDD, disease, shock & habitat stress
    const postSpeedSq = c.vx * c.vx + c.vy * c.vy;
    c.dormant =
      postSpeedSq < 0.06 &&
      ((energyRatio < 0.36 &&
        postSpeedSq < 0.045 &&
        c.traits.dormancyFactor > 0.25 &&
        (seasonScarcityCue > 0.08 || daylight < 0.30 || localN < 0.05)) ||
        (torporAmt > 0 && energyRatio < 0.55 && c.traits.dormancyFactor > 0.15));
    const dormancyBrake = c.dormant ? 1.0 - 0.38 * Math.min(1, c.traits.dormancyFactor) : 1.0;
    const nightRestMult = postSpeedSq < 0.08 && daylight < 0.45 ? 0.92 : 1.0;
    const trophicUpkeepMult = 1.0 + Math.max(0, c.realizedTrophicLevel - 3.0) * 0.06;
    const restFactor = postSpeedSq < 0.05 || burstStalk < -0.2 ? 0.72 : 1.0;
    const torporRestMult = torporAmt > 0 && postSpeedSq < 0.06 ? 1.0 - 0.14 * torporAmt : 1.0;
    const carnPatrolMult = isCarnivore && c.huntTargetId === null ? 0.86 : 1.0;
    const gravidUpkeepMult = c.gestationTimer > 0 ? 1.10 : 1.0;
    const basalCost =
      c.traits.baseUpkeep *
      ageMod.upkeepMult *
      trophicUpkeepMult *
      restFactor *
      dormancyBrake *
      nightRestMult *
      torporRestMult *
      carnPatrolMult *
      gravidUpkeepMult *
      q10Mult;
    const draftingMult = flockCount >= 2 && flockCount <= 4 && tightCrowdCount === 0 ? 0.94 : 1.0;
    const kineticCost =
      postSpeedSq *
      (0.044 + 0.026 * c.traits.mass) *
      dragMult *
      locoKineticMult *
      burstKineticMult *
      draftingMult;
    const turnCost = Math.abs(turn) * 0.015;
    const pursuitCost = c.huntTargetId !== null && thrust > 0.35 ? 0.012 : 0;
    const fastingCatabolism =
      c.ticksSinceLastMeal > (isCarnivore ? 540 : 240) && energyRatio < 0.40
        ? 0.055 *
          starvationSeverity *
          (1.0 - 0.35 * c.genome.aridTolerance - 0.42 * c.genome.starvationEndurance) *
          dormancyBrake
        : 0;
    const absPher = Math.abs(pheromoneEmit);
    const glandCost = absPher > 0.35 && c.traits.pheromonePower > 0 ? 0.010 * absPher : 0;
    const biolumGlowActive =
      c.traits.biolumPower > 0.15 &&
      (burstStalk < -0.15 ||
        bioPulseAmt > 0 ||
        (daylight < 0.45 && c.traits.biolumPower > 0.30));
    const biolumCost = biolumGlowActive ? 0.0045 * c.traits.biolumPower : 0;
    const specialCost = bioPulseAmt > 0 ? 0.004 * bioPulseAmt : 0;
    const crowdExcess = Math.max(0, localCrowdCount - 2);
    const guildCrowdFactor =
      c.traits.dietKind === 'herbivore' ? 1.0 : c.traits.dietKind === 'omnivore' ? 0.85 : 0.55;
    const localCrowdingCost =
      crowdExcess > 0 || tightCrowdCount > 0
        ? (crowdExcess * 0.052 + crowdExcess * crowdExcess * 0.018 + tightCrowdCount * 0.072) *
          guildCrowdFactor *
          (1.0 - 0.12 * c.genome.sociality - 0.18 * c.genome.crowdTolerance)
        : 0;
    const localCndd = !isCarnivore
      ? basalCost * Math.min(0.95, Math.max(0, sameSpeciesNearby - 2) * 0.22)
      : 0;
    const regCarnTarget = Math.max(0.8, regPrey / 9.5);
    const regPredPressure = isCarnivore
      ? Math.max(0, (regCarn - regCarnTarget) / Math.max(0.8, regCarnTarget * 0.45))
      : 0;
    const regGrazerPressure = !isCarnivore
      ? Math.max(0, ((regHerb + regOmni * 0.5) * regAreaNorm - 4.2) / 3.2)
      : 0;
    const regionalDensityStress = isCarnivore
      ? basalCost * Math.min(0.60, regPredPressure * 0.27)
      : basalCost * Math.min(0.50, regGrazerPressure * 0.22) * (isOmnivore ? 0.78 : 1.0);
    const globalDensityStress =
      (isCarnivore
        ? basalCost * Math.min(0.05, predDensityPressure * 0.02)
        : isOmnivore
          ? basalCost * Math.min(0.08, omniDensityPressure * 0.036)
          : basalCost * Math.min(0.20, grazerDensityPressure * 0.096)) +
      localCndd +
      regionalDensityStress;
    const crowdingCost = localCrowdingCost + globalDensityStress;
    const hazardDamage =
      localH *
      0.72 *
      (1.0 - c.traits.armorFactor) *
      (1.0 - 0.58 * c.genome.thermalTolerance) *
      (isOmnivore ? 0.80 : isCarnivore ? 0.80 : 1.0);
    const diseaseDrain = c.pathogenLoad > 0.05 ? basalCost * 0.95 * c.pathogenLoad : 0;
    const heatwaveStress =
      disturbanceKind === 'heatwave' &&
      localShockIntensity > 0 &&
      tCode !== TERRAIN_WATER &&
      tCode !== TERRAIN_REFUGE
        ? basalCost * 0.34 * localShockIntensity * (1.0 - 0.65 * c.genome.thermalTolerance)
        : 0;
    const thermalMismatchDrain = tempMismatch > 0 ? basalCost * 0.55 * tempMismatch : 0;
    const wildfireStress =
      tCode !== TERRAIN_WATER && (localFire > 0 || (disturbanceKind === 'wildfire' && localShockIntensity > 0))
        ? basalCost *
          (1.65 * localFire + 0.25 * localShockIntensity) *
          (1.0 - 0.45 * c.genome.thermalTolerance) *
          (tCode === TERRAIN_REFUGE ? 1.20 : 1.0)
        : 0;
    let wildfireBurned = false;
    if (localFire > 0.20 && tCode !== TERRAIN_WATER) {
      c.health = Math.max(0, c.health - 0.045 * localFire * (1.0 - 0.45 * c.genome.thermalTolerance));
      wildfireBurned = true;
    }
    const bleedingDrain = c.health < 0.45 && c.energy > 0 ? basalCost * 0.55 * (0.45 - c.health) : 0;

    c.energy -=
      (basalCost +
        kineticCost +
        turnCost +
        pursuitCost +
        fastingCatabolism +
        glandCost +
        biolumCost +
        specialCost +
        barrenDrain +
        crowdingCost +
        hazardDamage +
        diseaseDrain +
        heatwaveStress +
        thermalMismatchDrain +
        wildfireStress +
        bleedingDrain) *
      energyDrainMult;
    if (c.health > 0 && c.health < 1.0 && !c.starving && energyRatio > 0.38 && c.pathogenLoad < 0.45 && c.energy > basalCost * 2.0) {
      const heal = Math.min(1.0 - c.health, 0.0085 * q10Mult);
      c.health = Math.min(1.0, c.health + heal);
      c.energy -= heal * 6.5;
    }
    const totalEnvHazard = hazardDamage + wildfireStress + thermalMismatchDrain;
    if (
      (totalEnvHazard > basalCost * 1.4 && (c.energy <= maxE * 0.25 || c.health <= 0.15)) ||
      (wildfireBurned && c.health <= 0.15)
    ) {
      c.lastDamageSource = 'hazard';
    } else if (
      diseaseDrain > basalCost * 0.35 &&
      diseaseDrain >= totalEnvHazard &&
      c.energy <= maxE * 0.28
    ) {
      c.lastDamageSource = 'disease';
    }

    if (c.energy > 0 && c.health > 0 && c.traits.photoAutotrophy > 0.08 && tCode !== TERRAIN_ROCK) {
      const canopyShade =
        tCode === TERRAIN_REFUGE ? 0.50 : tCode === TERRAIN_BARREN ? 1.05 : 0.92;
      const floraShade = 1.0 - 0.45 * clamp(localN, 0, 1);
      const canopySun = canopyShade * floraShade;
      const sunCrowdBrake = 1.0 / (1.0 + localCrowdCount * 0.35 + grazerDensityPressure * 0.18);
      const surfaceArea = Math.pow(Math.max(0.35, c.traits.mass), 0.67);
      const photoGain =
        0.055 *
        surfaceArea *
        Math.min(1.15, c.traits.photoAutotrophy) *
        seasonGrowthMult *
        (0.12 + 1.55 * daylight) *
        canopySun *
        Math.max(0.25, 1.0 - localH * 0.7) *
        sunCrowdBrake;
      if (photoGain > 0) {
        c.energy = Math.min(maxE, c.energy + photoGain);
        scratch.tickPrimaryAssimilated += photoGain;
        if (photoGain > basalCost * 0.08) {
          c.realizedTrophicLevel = c.realizedTrophicLevel * 0.985 + 1.4 * 0.015;
        }
      }
    }

    if (biolumGlowActive && c.energy > 0 && c.health > 0) {
      grid.deposit(
        'pheromones',
        c.x,
        c.y,
        1.9,
        Math.min(0.10, c.traits.biolumPower * 0.035),
      );
    }

    if (absPher > 0.35 && c.traits.pheromonePower > 0 && c.energy > 0 && c.health > 0) {
      grid.deposit(
        'pheromones',
        c.x,
        c.y,
        1.8,
        Math.sign(pheromoneEmit) * Math.min(0.18, absPher * c.traits.pheromonePower * 0.09),
      );
    }

    // Holling Type II grazing + fear suppression + omnivore diet-switching + digestion lag + live excretion
    let grazed = false;
    const wantsGraze = eat > 0.05 || (localN > 0.14 && energyRatio < 0.38 && eat > -0.25);
    const mouthX = c.x + moveCos * effRadius * 0.85;
    const mouthY = c.y + moveSin * effRadius * 0.85;
    const biteR = Math.max(1.4, effRadius * (1.15 + 0.25 * c.traits.reachBonus));
    if (
      wantsGraze &&
      c.traits.herbivoreEfficiency > 0 &&
      c.energy > 0 &&
      c.health > 0 &&
      c.energy < maxE &&
      c.gutFill < c.traits.gutCapacity * 0.95
    ) {
      const totalHeadroomE =
        maxE - c.energy + Math.max(0, c.traits.gutCapacity - c.gutFill);
      const maxNeedNutr =
        totalHeadroomE / (ENERGY_PER_NUTRIENT * ASSIMILATION_EFFICIENCY);
      const grazerDrive = Math.max(0.35, eat);
      const crowdEfficiency =
        1.0 /
        (1.0 +
          Math.max(0, localCrowdCount - 2) * 0.36 +
          tightCrowdCount * 0.45 +
          regGrazerPressure * 0.32 +
          (isOmnivore ? omniDensityPressure * 0.16 : grazerDensityPressure * 0.30));
      const hollingHalfSat = 0.13 / (1.0 + 0.50 * c.traits.filterEfficiency);
      const hollingSat = localN > 0 ? localN / (hollingHalfSat + localN) : 0;
      const fearGrazingBrake = isOmnivore ? 1.0 - 0.28 * c.fearLevel : 1.0 - 0.48 * c.fearLevel;
      const omniGrazeScale = isOmnivore ? 1.0 - Math.max(0, c.dietSwitch - 0.35) * 0.18 : 1.0;
      const filterAssistScale = 1.0 + 0.14 * c.traits.filterEfficiency;
      const localDef = grid.sampleFloraDefense(mouthX, mouthY);
      const localVar = grid.sampleFloraVariety(mouthX, mouthY);
      const browserMastery = clamp(c.genome.dentition * 0.55 + c.genome.gutLength * 0.45, 0, 1);
      const defensePenalty = Math.max(0, localDef - browserMastery * 0.72);
      const palatability = clamp(1.0 - defensePenalty * 0.55, 0.38, 1.0);
      const demandNutr = Math.min(
        maxNeedNutr,
        grazerDrive *
          c.traits.herbivoreEfficiency *
          filterAssistScale *
          0.027 *
          hollingSat *
          ageMod.statMult *
          crowdEfficiency *
          fearGrazingBrake *
          omniGrazeScale *
          palatability,
      );
      const consumed = grid.consumeNutrient(mouthX, mouthY, biteR, demandNutr);
      if (consumed > 1e-4) {
        const rawGainedE = consumed * ENERGY_PER_NUTRIENT * ASSIMILATION_EFFICIENCY;
        const alkaloidCost = consumed * defensePenalty * 4.5;
        const seedCoatCost = consumed * 0.03 * ENERGY_PER_NUTRIENT;
        const totalGainedE = Math.max(0, rawGainedE - alkaloidCost - seedCoatCost);
        scratch.tickPrimaryAssimilated += totalGainedE;
        const directE = totalGainedE * 0.40;
        const gutSpace = Math.max(0, c.traits.gutCapacity - c.gutFill);
        const toGut = Math.min(gutSpace, totalGainedE * 0.60);
        const overflowE = totalGainedE * 0.60 - toGut;
        c.energy = Math.min(maxE, c.energy + directE + overflowE);
        c.gutFill = Math.min(c.traits.gutCapacity, c.gutFill + toGut);
        c.wasteBuffer = Math.min(
          0.18,
          c.wasteBuffer + consumed * (1.0 - ASSIMILATION_EFFICIENCY) * 0.55,
        );
        const seedGain = Math.min(0.32, consumed * (0.35 + 0.35 * localDef));
        if (seedGain > 0) {
          const prevSeeds = c.gutSeeds;
          const nextSeeds = Math.min(1.0, prevSeeds + seedGain);
          if (nextSeeds > 1e-6) {
            const wNew = (nextSeeds - prevSeeds) / nextSeeds;
            c.gutSeedDefense = clamp(c.gutSeedDefense * (1 - wNew) + localDef * wNew, 0, 1);
            c.gutSeedVariety = clamp(c.gutSeedVariety * (1 - wNew) + localVar * wNew, 0, 1);
            c.gutSeeds = nextSeeds;
          }
        }
        grid.applySoilGrazing(mouthX, mouthY, consumed);
        if (!isCarnivore && consumed > 0.004 && localN >= 0.22) {
          c.homeX = mouthX;
          c.homeY = mouthY;
          c.homeStrength = Math.min(1.0, Math.max(0.35, c.homeStrength + 0.22));
        }
        if (isOmnivore || !isCarnivore) {
          c.realizedTrophicLevel = c.realizedTrophicLevel * 0.96 + 2.0 * 0.04;
        }
        grazed = true;
      }
    }

    const canScavengeByNeed =
      !isCarnivore ||
      ((energyRatio < 0.72 || c.starving) && (eat > -0.15 || energyRatio < 0.45));
    if (
      isDetritivore &&
      canScavengeByNeed &&
      c.energy > 0 &&
      c.health > 0 &&
      c.energy < maxE &&
      c.gutFill < c.traits.gutCapacity * 0.95 &&
      localCarcass > 0.0004
    ) {
      const scavengeEff =
        ENERGY_PER_NUTRIENT *
        PREDATION_ASSIMILATION *
        (isCarnivore ? 0.88 : isOmnivore ? 0.94 : 0.85) *
        Math.min(1.28, 0.72 + c.traits.detritusEfficiency * 0.55);
      const needC =
        (maxE - c.energy + Math.max(0, c.traits.gutCapacity - c.gutFill)) /
        Math.max(1e-4, scavengeEff);
      const scavengeRate =
        (isOmnivore ? 0.060 + 0.050 * c.dietSwitch : isCarnivore ? 0.068 : 0.045) *
        Math.max(0.65, c.traits.detritusEfficiency);
      const consumedC = grid.consumeCarcass(
        mouthX,
        mouthY,
        biteR * 1.35,
        Math.min(needC, scavengeRate * ageMod.statMult),
      );
      if (consumedC > 1e-4) {
        const totalGainedC = consumedC * scavengeEff;
        scratch.tickSecondaryAssimilated += totalGainedC;
        const directC = totalGainedC * 0.40;
        const gutSpaceC = Math.max(0, c.traits.gutCapacity - c.gutFill);
        const toGutC = Math.min(gutSpaceC, totalGainedC * 0.60);
        const overflowC = totalGainedC * 0.60 - toGutC;
        c.energy = Math.min(maxE, c.energy + directC + overflowC);
        c.gutFill = Math.min(c.traits.gutCapacity, c.gutFill + toGutC);
        c.wasteBuffer = Math.min(
          0.18,
          c.wasteBuffer + consumedC * (1.0 - PREDATION_ASSIMILATION) * 0.55,
        );
        if (localCarcass > 0.015) {
          const carcassStrain = (((tick >>> 9) + 0x5c4a71) >>> 0) || 1;
          const effImmC = computeEffectiveImmunity(c, carcassStrain);
          const spillP =
            clamp(localCarcass * 0.12, 0, 0.035) *
            (1.0 - c.genome.detritivory * 0.72) *
            (1.0 - effImmC * 0.85);
          if (spillP > 0 && rng.next() < spillP) {
            c.pathogenLoad = Math.min(1.0, Math.max(c.pathogenLoad, 0.16) + 0.05);
            if (c.pathogenStrain === 0) {
              c.pathogenStrain = carcassStrain;
            }
          }
        }
        if (isCarnivore || isOmnivore) {
          const scavengeTarget = isCarnivore ? 3.0 : 2.65;
          c.realizedTrophicLevel = c.realizedTrophicLevel * 0.94 + scavengeTarget * 0.06;
        } else {
          c.realizedTrophicLevel = c.realizedTrophicLevel * 0.95 + 2.2 * 0.05;
        }
        grazed = true;
      }
    }

    if (c.gutFill > 0 && c.energy > 0 && c.health > 0) {
      const digestRestMult = postSpeedSq < 0.08 ? 1.15 : 1.0;
      const digestRate =
        (c.gutFill * (isCarnivore ? 0.055 : 0.042) + (isCarnivore ? 0.14 : 0.07)) * digestRestMult;
      const stepDigest = Math.min(c.gutFill, digestRate, Math.max(0.25, maxE - c.energy));
      const absorbable = Math.min(stepDigest, Math.max(0, maxE - c.energy));
      c.energy += absorbable;
      c.gutFill = Math.max(0, c.gutFill - stepDigest);
      if (stepDigest > absorbable) {
        c.wasteBuffer = Math.min(
          0.18,
          c.wasteBuffer + ((stepDigest - absorbable) / ENERGY_PER_NUTRIENT) * 0.50,
        );
      }
    }

    if (grazed) {
      c.ticksSinceLastMeal = 0;
      if (c.energy > maxE * 0.25) {
        c.lastDamageSource = 'none';
      }
    } else {
      c.ticksSinceLastMeal++;
    }
    c.refreshHungerState(maxE);

    if (((tick + c.id) & 7) === 0 && c.energy > 0 && c.health > 0) {
      if (c.wasteBuffer > 0.002) {
        const maxExcrete = clamp(0.004 + c.traits.mass * 0.0022, 0.003, 0.014);
        const excreteAmt = Math.min(c.wasteBuffer, maxExcrete);
        if (excreteAmt > 0.001) {
          c.wasteBuffer -= excreteAmt;
          grid.depositExcretion(c.x, c.y, excreteAmt);
        }
      }
      if (c.gutSeeds > 0.05 && tCode !== TERRAIN_ROCK && tCode !== TERRAIN_WATER) {
        const seedDrop = Math.min(c.gutSeeds, 0.25);
        c.gutSeeds = Math.max(0, c.gutSeeds - seedDrop);
        if (grid.depositSeeds(c.x, c.y, seedDrop, c.gutSeedDefense, c.gutSeedVariety)) {
          env.totalSeedDispersals++;
        }
      }
    }

    if (
      c.somaticMaturity < 1.0 &&
      c.health > 0 &&
      c.energy > maxE * 0.24 &&
      !c.starving
    ) {
      const growthStep = clamp(
        0.0044 *
          (0.65 + 0.65 * (c.energy / Math.max(1, maxE))) *
          (1.0 - 0.35 * c.pathogenLoad) *
          q10Mult,
        0.0014,
        0.0060,
      );
      const nextMat = Math.min(1.0, c.somaticMaturity + growthStep);
      const actualDelta = nextMat - c.somaticMaturity;
      if (actualDelta > 0) {
        const anabolicCost = actualDelta * c.traits.maxEnergy * 0.14;
        if (c.energy > anabolicCost + maxE * 0.12) {
          c.energy -= anabolicCost;
          c.somaticMaturity = nextMat;
          c.refreshHungerState();
        }
      }
    }

    c.age++;
    if (c.reproCooldown > 0) c.reproCooldown--;
  }
}

export function stepCreatureSeparation(env: CreatureStepEnv, count: number): void {
  const grid = env.grid;
  const creatures = env.creatures;
  const spatialHash = env.spatialHash;
  const w = grid.width;
  const h = grid.height;
  const boundary = grid.boundary;
  const toroidal = boundary === 'toroidal';
  const neighborBuf = env.neighborBuf;
  const scratch = env.scratch;
  const effRadii = scratch.creatureEffRadius;
  for (let i = 0; i < count; i++) {
    effRadii[i] = creatures[i].effectiveRadius();
  }
  const sepMoved = scratch.sepMoved;
  const sepHalfW = w * 0.5;
  const sepHalfH = h * 0.5;
  let hashDirty = false;
  for (let iter = 0; iter < 2; iter++) {
    sepMoved.fill(0, 0, count);
    let movedInLastIter = false;
    let anyHardOverlap = false;
    spatialHash.clear();
    for (let i = 0; i < count; i++) {
      const c = creatures[i];
      spatialHash.insert(i, c.x, c.y);
    }
    hashDirty = false;

    for (let i = 0; i < count; i++) {
      const c = creatures[i];
      const rI = effRadii[i];
      spatialHash.queryRadius(c.x, c.y, Math.max(rI * 3.4 + 0.8, 5.2), neighborBuf, boundary);
      for (let k = 0; k < neighborBuf.length; k++) {
        const j = neighborBuf[k];
        if (j <= i) continue;
        const other = creatures[j];
        const rJ = effRadii[j];
        let dx = other.x - c.x;
        let dy = other.y - c.y;
        if (toroidal) {
          if (dx > sepHalfW) dx -= w;
          else if (dx < -sepHalfW) dx += w;
          if (dy > sepHalfH) dy -= h;
          else if (dy < -sepHalfH) dy += h;
        }
        const distSq = dx * dx + dy * dy;
        const minBodyDist = (rI + rJ) * 1.05;

        if (distSq < minBodyDist * minBodyDist) {
          let nx: number;
          let ny: number;
          let dist: number;
          if (distSq > 1e-8) {
            dist = Math.sqrt(distSq);
            nx = dx / dist;
            ny = dy / dist;
          } else {
            dist = 0;
            const fallbackAng = c.id * 2.39996 + other.id;
            nx = Math.cos(fallbackAng);
            ny = Math.sin(fallbackAng);
          }
          const push = (minBodyDist - dist) * 0.46;
          c.x -= nx * push;
          c.y -= ny * push;
          other.x += nx * push;
          other.y += ny * push;

          const relVn = (other.vx - c.vx) * nx + (other.vy - c.vy) * ny;
          if (relVn < 0) {
            const imp = relVn * 0.35;
            c.vx += nx * imp;
            c.vy += ny * imp;
            other.vx -= nx * imp;
            other.vy -= ny * imp;
          }
          sepMoved[i] = 1;
          sepMoved[j] = 1;
          movedInLastIter = true;
          anyHardOverlap = true;
        } else {
          const comfortDist = (rI + rJ) * 1.65;
          if (
            distSq < comfortDist * comfortDist &&
            distSq > 1e-8 &&
            c.huntTargetId !== other.id &&
            other.huntTargetId !== c.id &&
            c.hostId !== other.id &&
            other.hostId !== c.id
          ) {
            const dist = Math.sqrt(distSq);
            const nx = dx / dist;
            const ny = dy / dist;
            const softPush = (comfortDist - dist) * 0.075;
            c.x -= nx * softPush;
            c.y -= ny * softPush;
            other.x += nx * softPush;
            other.y += ny * softPush;
            c.vx -= nx * 0.035;
            c.vy -= ny * 0.035;
            other.vx += nx * 0.035;
            other.vy += ny * 0.035;
            sepMoved[i] = 1;
            sepMoved[j] = 1;
            movedInLastIter = true;
          }
        }
      }
    }

    if (!movedInLastIter) {
      break;
    }
    hashDirty = true;

    for (let i = 0; i < count; i++) {
      if (sepMoved[i] !== 0) {
        const c = creatures[i];
        resolveCreatureVsTerrainRock(c, grid);
        enforceCreatureBounds(c, w, h, boundary);
      }
    }

    if (!anyHardOverlap) {
      break;
    }
  }

  // Refresh spatial hash with post-separation positions for predation when separation moved entities
  if (hashDirty) {
    spatialHash.clear();
    for (let i = 0; i < count; i++) {
      const c = creatures[i];
      spatialHash.insert(i, c.x, c.y);
    }
  }
}

export function stepCreatureDeaths(env: CreatureStepEnv, count: number): number {
  const grid = env.grid;
  const creatures = env.creatures;
  const spatialHash = env.spatialHash;
  const eliteArchive = env.eliteArchive;
  const tick = env.tick;
  const w = grid.width;
  const h = grid.height;
  let writeIdx = 0;
  for (let i = 0; i < count; i++) {
    const c = creatures[i];
    const dead =
      c.energy <= 0 ||
      c.health <= 0 ||
      c.age >= c.maxAge ||
      !Number.isFinite(c.energy) ||
      !Number.isFinite(c.health) ||
      !Number.isFinite(c.x) ||
      !Number.isFinite(c.y);

    if (dead) {
      if (c.age >= 40) {
        eliteArchive.record(c, tick);
      }
      env.totalDeaths++;
      if (c.age >= c.maxAge && c.energy > 0 && c.health > 0) {
        env.oldAgeDeaths++;
      } else if (c.lastDamageSource === 'predation') {
        env.predationDeaths++;
      } else if (c.lastDamageSource === 'hazard') {
        env.hazardDeaths++;
      } else if (c.lastDamageSource === 'disease') {
        env.diseaseDeaths++;
      } else {
        env.starvationDeaths++;
      }
      const remainingE =
        (Number.isFinite(c.energy) && c.energy > 0 ? c.energy : 0) +
        (Number.isFinite(c.gutFill) && c.gutFill > 0 ? c.gutFill * 0.45 : 0) +
        (Number.isFinite(c.gestationEnergy) && c.gestationEnergy > 0 ? c.gestationEnergy * 0.55 : 0);
      const carcassFactor = Math.max(0, 1.0 - c.carcassConsumedRatio);
      const rx = Number.isFinite(c.x) ? c.x : w * 0.5;
      const ry = Number.isFinite(c.y) ? c.y : h * 0.5;

      // Minimal immediate trace + broad diffused gradual carcass decomposition
      const immediateNutr =
        (remainingE * 0.02 + c.traits.mass * 1.85 * carcassFactor) / ENERGY_PER_NUTRIENT;
      const decayingCarcass =
        (remainingE * 0.34 + c.traits.mass * 6.5 * carcassFactor) / ENERGY_PER_NUTRIENT;
      grid.depositMass('nutrients', rx, ry, Math.max(3.8, c.traits.boundingRadius * 2.8), immediateNutr);
      grid.depositCarcass(rx, ry, Math.max(3.0, c.traits.boundingRadius * 2.2), decayingCarcass);
      if (Number.isFinite(c.wasteBuffer) && c.wasteBuffer > 0.002) {
        grid.depositExcretion(rx, ry, Math.min(0.18, c.wasteBuffer));
      }
      if (
        Number.isFinite(c.gutSeeds) &&
        c.gutSeeds > 0.05 &&
        Number.isFinite(c.gutSeedDefense) &&
        Number.isFinite(c.gutSeedVariety)
      ) {
        const deathT = grid.getTerrainAt(rx, ry);
        if (deathT !== TERRAIN_ROCK && deathT !== TERRAIN_WATER) {
          if (grid.depositSeeds(rx, ry, Math.min(c.gutSeeds, 0.5), c.gutSeedDefense, c.gutSeedVariety)) {
            env.totalSeedDispersals++;
          }
        }
      }
    } else {
      creatures[writeIdx++] = c;
    }
  }
  creatures.length = writeIdx;

  const aliveCount = creatures.length;
  if (writeIdx !== count) {
    spatialHash.clear();
    for (let i = 0; i < aliveCount; i++) {
      const c = creatures[i];
      c.refreshHungerState();
      spatialHash.insert(i, c.x, c.y);
    }
  } else {
    for (let i = 0; i < aliveCount; i++) {
      creatures[i].refreshHungerState();
    }
  }
  return aliveCount;
}

export function pruneSpeciesFounders(env: CreatureStepEnv, extraActiveKey?: string): void {
  const scratch = env.scratch;
  if (env.speciesFounders.size <= 320 || scratch.lastFounderPruneTick === env.tick) return;
  scratch.lastFounderPruneTick = env.tick;
  const active = new Set<string>();
  for (let i = 0; i < env.creatures.length; i++) {
    active.add(env.creatures[i].genome.speciesId);
    active.add(env.creatures[i].genome.lineageId);
  }
  for (let i = 0; i < scratch.newbornBuf.length; i++) {
    active.add(scratch.newbornBuf[i].genome.speciesId);
    active.add(scratch.newbornBuf[i].genome.lineageId);
  }
  if (extraActiveKey) active.add(extraActiveKey);
  for (const key of env.speciesFounders.keys()) {
    if (!active.has(key) && env.speciesFounders.size > 128) {
      env.speciesFounders.delete(key);
    }
  }
}

export function evaluateSpeciation(env: CreatureStepEnv, childGenome: Genome): void {
  const founder = env.speciesFounders.get(childGenome.speciesId);
  if (!founder) {
    env.speciesFounders.set(childGenome.speciesId, cloneGenome(childGenome));
    pruneSpeciesFounders(env, childGenome.speciesId);
    return;
  }
  if (computeGeneticDistance(childGenome, founder) >= SPECIATION_GENETIC_THRESHOLD) {
    const nextSpecies = `${childGenome.lineageId}.s${env.nextSpeciesSeq++}`;
    childGenome.speciesId = nextSpecies;
    applySpeciationMorphologyShift(childGenome, founder, env.rng, env.innovationTracker);
    env.speciesFounders.set(nextSpecies, cloneGenome(childGenome));
    pruneSpeciesFounders(env, nextSpecies);
  }
}

export function stepCreatureReproduction(env: CreatureStepEnv, aliveCount: number): void {
  const scratch = env.scratch;
  const {
    regAreaNorm,
    omnivoreCount,
    grazerDensityPressure,
    omniSoftCap,
    omniDensityPressure,
    predDensityPressure,
    preyPerPred,
  } = scratch.stepCtx;
  const grid = env.grid;
  const creatures = env.creatures;
  const spatialHash = env.spatialHash;
  const rng = env.rng;
  const tick = env.tick;
  const maxPopulation = env.maxPopulation;
  const innovationTracker = env.innovationTracker;
  const w = grid.width;
  const h = grid.height;
  const boundary = grid.boundary;
  const toroidal = boundary === 'toroidal';
  const neighborBuf = env.neighborBuf;
  const newborns = scratch.newbornBuf;
  newborns.length = 0;

  if (aliveCount > 0) {
    // Pass 1: Gravid delivery upon gestation completion
    for (let i = 0; i < aliveCount; i++) {
      const c = creatures[i];
      if (c.gestationTimer <= 0) continue;
      c.gestationTimer--;
      if (c.gestationTimer > 0) continue;
      const room = Math.max(0, maxPopulation - (aliveCount + newborns.length));
      const nDeliver = Math.max(0, Math.min(c.gestationClutch, room));
      const mateGenome = c.gestationMateGenome;
      const usedSexual = c.gestationSexual && mateGenome !== null;
      let deliveredEnergy = 0;
      if (nDeliver > 0) {
        const perChildEnergy = c.gestationEnergy / Math.max(1, c.gestationClutch);
        for (let s = 0; s < nDeliver; s++) {
          const cid = env.nextCreatureId++;
          const childGenome =
            usedSexual && mateGenome
              ? crossoverGenome(
                  c.gestationMateFitter ? mateGenome : c.genome,
                  c.gestationMateFitter ? c.genome : mateGenome,
                  rng,
                  `g${cid}`,
                  innovationTracker,
                  false,
                )
              : mutateGenome(c.genome, rng, `g${cid}`, innovationTracker);
          evaluateSpeciation(env, childGenome);
          const spawnAngle = usedSexual
            ? rng.range(-Math.PI, Math.PI)
            : normalizeAngle(c.angle + Math.PI + rng.range(-0.6, 0.6));
          const safePt = pickBirthSpot(env, c, spawnAngle);
          const child = new Creature({
            id: cid,
            x: safePt.x,
            y: safePt.y,
            angle: usedSexual ? spawnAngle : rng.range(-Math.PI, Math.PI),
            energy: perChildEnergy,
            maxAge: 2000,
            parentIds: usedSexual && c.gestationMateId >= 0 ? [c.id, c.gestationMateId] : [c.id],
            genome: childGenome,
          });
          child.maxAge = computeAllometricMaxAge(
            child.genome.baseSize,
            child.genome.metabolicRate,
            child.traits.dietKind,
            rng.next(),
          );
          child.somaticMaturity = clamp(
            0.56 + (perChildEnergy / Math.max(1, child.traits.maxEnergy)) * 0.24,
            0.56,
            0.68,
          );
          child.energy = Math.min(child.effectiveMaxEnergy(), perChildEnergy);
          deliveredEnergy += child.energy;
          resolveCreatureVsTerrainRock(child, grid);
          enforceCreatureBounds(child, w, h, boundary);
          child.refreshHungerState();
          env.maxGeneration = Math.max(env.maxGeneration, child.genome.generation);
          newborns.push(child);
        }
        c.offspringCount += nDeliver;
        if (usedSexual && c.gestationMateId >= 0) {
          for (let mi = 0; mi < aliveCount; mi++) {
            const mateLive = creatures[mi];
            if (mateLive.id === c.gestationMateId) {
              mateLive.offspringCount += nDeliver;
              break;
            }
          }
        }
        env.totalBirths += nDeliver;
        if (usedSexual) {
          env.sexualBirths += nDeliver;
        } else {
          env.asexualBirths += nDeliver;
        }
      }
      const unspawnedEnergy = Math.max(0, c.gestationEnergy - deliveredEnergy);
      if (unspawnedEnergy > 1e-4) {
        grid.depositCarcass(
          c.x,
          c.y,
          Math.max(1.8, c.effectiveRadius() * 1.4),
          (unspawnedEnergy / ENERGY_PER_NUTRIENT) * 0.55,
        );
      }
      c.gestationTimer = 0;
      c.gestationEnergy = 0;
      c.gestationClutch = 0;
      c.gestationSexual = false;
      c.gestationMateId = -1;
      c.gestationMateGenome = null;
      c.gestationMateFitter = false;
    }
  }

  // Pass 2: Conception, mate-waiting & courtship pheromone signaling
  let pendingUnborn = 0;
  for (let i = 0; i < aliveCount; i++) {
    pendingUnborn += creatures[i].gestationClutch;
  }
  const advanceStalledCourtship = (cr: Creature): void => {
    if (cr.mateWaitTicks > 0) {
      const next = cr.mateWaitTicks + 1;
      cr.mateWaitTicks = next >= 36 ? 0 : next;
    }
  };
  if (aliveCount > 0 && aliveCount + newborns.length + pendingUnborn < maxPopulation) {
    const reproOrder = scratch.reproOrderBuf;
    reproOrder.length = 0;
    const startIdx = (tick * 29) % aliveCount;
    const nearCap = aliveCount >= Math.floor(maxPopulation * 0.85);
    if (nearCap) {
      for (let offset = 0; offset < aliveCount; offset++) {
        const idx = (startIdx + offset) % aliveCount;
        if (creatures[idx].traits.dietKind === 'carnivore') {
          reproOrder.push(idx);
        }
      }
      const needOmniBoost = omnivoreCount < omniSoftCap * 0.7;
      if (needOmniBoost) {
        for (let offset = 0; offset < aliveCount; offset++) {
          const idx = (startIdx + offset) % aliveCount;
          if (creatures[idx].traits.dietKind === 'omnivore') {
            reproOrder.push(idx);
          }
        }
      }
      for (let offset = 0; offset < aliveCount; offset++) {
        const idx = (startIdx + offset) % aliveCount;
        const dk = creatures[idx].traits.dietKind;
        if (dk !== 'carnivore' && (!needOmniBoost || dk !== 'omnivore')) {
          reproOrder.push(idx);
        }
      }
    } else {
      for (let offset = 0; offset < aliveCount; offset++) {
        reproOrder.push((startIdx + offset) % aliveCount);
      }
    }

    for (let oi = 0; oi < reproOrder.length; oi++) {
      if (aliveCount + newborns.length + pendingUnborn >= maxPopulation) {
        for (let rem = oi; rem < reproOrder.length; rem++) {
          advanceStalledCourtship(creatures[reproOrder[rem]]);
        }
        break;
      }
      const i = reproOrder[oi];
      const c = creatures[i];
      const cMaxE = c.effectiveMaxEnergy();
      const cAgeMod = c.getAgeModifiers();
      const isCarn = c.traits.dietKind === 'carnivore';
      const isOmni = c.traits.dietKind === 'omnivore';
      const minReproAge = isCarn ? 96 : isOmni ? 86 : 82;
      if (
        !cAgeMod.canReproduce ||
        c.starving ||
        c.health <= 0.25 ||
        c.pathogenLoad > 0.35 ||
        c.age < minReproAge ||
        c.reproCooldown > 0 ||
        c.gestationTimer > 0 ||
        c.energy < cMaxE * (isCarn ? 0.55 : 0.56)
      ) {
        advanceStalledCourtship(c);
        continue;
      }
      spatialHash.queryRadius(c.x, c.y, 6.2, neighborBuf, boundary);
      let reproCrowd = 0;
      const reproCrowdRadSq = 6.2 * 6.2;
      for (let k = 0; k < neighborBuf.length; k++) {
        const j = neighborBuf[k];
        if (j === i) continue;
        const other = creatures[j];
        const dx = toroidalDelta(c.x, other.x, w, toroidal);
        const dy = toroidalDelta(c.y, other.y, h, toroidal);
        if (dx * dx + dy * dy <= reproCrowdRadSq) {
          reproCrowd++;
        }
      }

      env.sampleCoarseTriplet(c.x, c.y, scratch.coarseTripletBuf);
      const rHerb = scratch.coarseTripletBuf.herb;
      const rOmni = scratch.coarseTripletBuf.omni;
      const rCarn = scratch.coarseTripletBuf.carn;
      const rPrey = rHerb + rOmni * 0.65;
      const rPreyPerPred = rPrey / Math.max(0.35, rCarn);
      const effPreyPerPred = 0.85 * rPreyPerPred + 0.15 * preyPerPred;
      const localPreyAbundBonus = clamp((effPreyPerPred - 6.0) / 10.0, 0, 1);
      const rCarnTarget = Math.max(0.8, rPrey / 9.5);
      const regPredPress = isCarn
        ? Math.max(0, (rCarn - rCarnTarget) / Math.max(0.8, rCarnTarget * 0.45))
        : 0;
      const regGrazPress = !isCarn
        ? Math.max(0, ((rHerb + rOmni * 0.5) * regAreaNorm - 4.2) / 3.2)
        : 0;

      if (!isCarn) {
        if (reproCrowd >= 5) {
          advanceStalledCourtship(c);
          continue;
        }
        const guildPressure = isOmni ? omniDensityPressure : grazerDensityPressure;
        const effThreshold = Math.min(
          0.95,
          Math.max(0.56, c.genome.reproductionThreshold) +
            Math.min(0.13, guildPressure * (isOmni ? 0.055 : 0.08)) +
            Math.min(0.18, regGrazPress * 0.08) +
            Math.max(0, reproCrowd - 2) * 0.03,
        );
        if (
          c.energy < cMaxE * effThreshold ||
          (c.lastReproduce <= 0.15 && c.energy < cMaxE * 0.88)
        ) {
          advanceStalledCourtship(c);
          continue;
        }
        if (guildPressure > 0.90 && rng.next() > 1.0 / (1.0 + (guildPressure - 0.90) * 1.6)) {
          advanceStalledCourtship(c);
          continue;
        }
      } else {
        const effThreshold = Math.min(
          0.90,
          Math.max(0.55, c.genome.reproductionThreshold - 0.06 * localPreyAbundBonus) +
            Math.min(0.05, predDensityPressure * 0.025) +
            Math.min(0.18, regPredPress * 0.09),
        );
        if (
          c.energy < cMaxE * effThreshold ||
          (c.lastReproduce <= 0.15 &&
            c.energy < cMaxE * Math.min(0.88, effThreshold + 0.05))
        ) {
          advanceStalledCourtship(c);
          continue;
        }
      }

      let mate: Creature | null = null;
      let bestMateGDist = 0;
      let preEnergyC = c.energy;
      let preEnergyMate = 0;
      let totalChildEnergy = 0;
      let usedSexual = false;
      const wantsSexual = c.mateWaitTicks > 0 || rng.next() < c.genome.sexualPreference;

      if (wantsSexual) {
        spatialHash.queryRadius(c.x, c.y, 8.5, neighborBuf, boundary);
        let bestMateScore = Number.NEGATIVE_INFINITY;

        for (let k = 0; k < neighborBuf.length; k++) {
          const j = neighborBuf[k];
          if (j === i) continue;
          const cand = creatures[j];
          const candMaxE = cand.effectiveMaxEnergy();
          const candMinAge =
            cand.traits.dietKind === 'carnivore'
              ? 96
              : cand.traits.dietKind === 'omnivore'
                ? 86
                : 82;
          if (
            !cand.getAgeModifiers().canReproduce ||
            cand.starving ||
            cand.health <= 0.25 ||
            cand.pathogenLoad > 0.35 ||
            cand.age < candMinAge ||
            cand.reproCooldown > 0 ||
            cand.gestationTimer > 0 ||
            cand.energy < candMaxE * 0.50
          ) {
            continue;
          }
          if (cand.traits.dietKind !== c.traits.dietKind) continue;
          const dx = toroidalDelta(c.x, cand.x, w, toroidal);
          const dy = toroidalDelta(c.y, cand.y, h, toroidal);
          const dSq = dx * dx + dy * dy;
          if (dSq > 8.5 * 8.5) continue;
          if (circularHueDistance(c.genome.hue, cand.genome.hue) > 105) continue;
          const gDist = computeGeneticDistance(c.genome, cand.genome);
          if (gDist > 0.28) continue;
          const dist = Math.sqrt(dSq);
          const energyFrac = cand.energy / Math.max(1, candMaxE);
          const ornamentScore = clamp(
            cand.traits.biolumPower * 0.4 +
              (cand.genome.patternKind !== 'solid' ? 0.30 : 0.05) +
              (cand.signalStrength > 0 ? 0.30 : 0),
            0,
            1,
          );
          const outcrossScore =
            gDist >= 0.04 && gDist <= 0.18
              ? 0.28
              : gDist < 0.025
                ? -0.22
                : 0.08;
          const score =
            energyFrac * 0.90 +
            ornamentScore * 0.55 +
            (1.0 - cand.pathogenLoad * 1.5) * 0.50 +
            outcrossScore -
            (dist / 8.5) * 0.40;
          if (score > bestMateScore) {
            bestMateScore = score;
            mate = cand;
            bestMateGDist = gDist;
          }
        }

        if (mate) {
          usedSexual = true;
          c.mateWaitTicks = 0;
          mate.mateWaitTicks = 0;
          const invest = clamp(
            (c.genome.offspringInvestment + mate.genome.offspringInvestment) * 0.5,
            0.24,
            0.58,
          );
          preEnergyC = c.energy;
          preEnergyMate = mate.energy;
          const costA = preEnergyC * invest * 0.82;
          const costB = preEnergyMate * invest * 0.62;
          c.energy -= costA;
          mate.energy -= costB;
          c.refreshHungerState();
          mate.refreshHungerState();
          const mateIsCarn = mate.traits.dietKind === 'carnivore';
          const carnSexCd = Math.round(
            clamp(
              150 -
                38 * localPreyAbundBonus +
                Math.min(80, predDensityPressure * 36) +
                Math.min(180, regPredPress * 85),
              112,
              410,
            ),
          );
          const herbSexCd =
            135 + Math.round(grazerDensityPressure * 24 + Math.min(90, regGrazPress * 35));
          const omniSexCd =
            135 + Math.round(Math.min(80, omniDensityPressure * 38) + Math.min(90, regGrazPress * 35));
          c.reproCooldown = isCarn
            ? carnSexCd
            : c.traits.dietKind === 'herbivore'
              ? herbSexCd
              : omniSexCd;
          mate.reproCooldown = mateIsCarn
            ? carnSexCd
            : mate.traits.dietKind === 'herbivore'
              ? herbSexCd
              : omniSexCd;

          const inbred =
            bestMateGDist < 0.045 ||
            (c.genome.lineageId === mate.genome.lineageId && bestMateGDist < 0.06);
          totalChildEnergy =
            (costA + costB) * (1.0 - REPRO_ENERGY_OVERHEAD) * (inbred ? 0.95 : 1.0);
        } else if (c.genome.sexualPreference >= 0.35 && c.mateWaitTicks < 36) {
          c.mateWaitTicks++;
          if (c.mateWaitTicks === 1 || c.mateWaitTicks % 6 === 0) {
            grid.deposit('pheromones', c.x, c.y, 1.8, 0.03);
          }
          continue;
        }
      }

      if (!usedSexual) {
        c.mateWaitTicks = 0;
        const invest = clamp(c.genome.offspringInvestment, 0.24, 0.58);
        const cost = c.energy * invest;
        c.energy -= cost;
        c.refreshHungerState();
        c.reproCooldown = isCarn
          ? Math.round(
              clamp(
                165 -
                  38 * localPreyAbundBonus +
                  Math.min(80, predDensityPressure * 36) +
                  Math.min(180, regPredPress * 85),
                128,
                430,
              ),
            )
          : c.traits.dietKind === 'herbivore'
            ? 145 + Math.round(grazerDensityPressure * 24 + Math.min(90, regGrazPress * 35))
            : 145 + Math.round(Math.min(80, omniDensityPressure * 38) + Math.min(90, regGrazPress * 35));
        totalChildEnergy = cost * (1.0 - REPRO_ENERGY_OVERHEAD) * 0.93;
      }

      const rawClutch = clamp(
        usedSexual && mate ? (c.genome.clutchSize + mate.genome.clutchSize) * 0.5 : c.genome.clutchSize,
        1.0,
        3.0,
      );
      const baseClutch = Math.floor(rawClutch);
      const fracClutch = rawClutch - baseClutch;
      const room = Math.max(1, maxPopulation - (aliveCount + newborns.length + pendingUnborn));
      const minViablePerChild = Math.max(10, c.traits.maxEnergy * 0.16);
      const maxViableByEnergy = Math.max(1, Math.floor(totalChildEnergy / minViablePerChild));
      let nSpawn = Math.min(3, baseClutch + (rng.next() < fracClutch ? 1 : 0));
      nSpawn = Math.max(1, Math.min(nSpawn, room, maxViableByEnergy));
      pendingUnborn += nSpawn;

      const mateWasFitter = Boolean(usedSexual && mate && preEnergyMate > preEnergyC);
      c.gestationTimer = Math.round(clamp(16 + c.traits.mass * 4.5, 16, 42));
      c.gestationEnergy = totalChildEnergy;
      c.gestationClutch = nSpawn;
      c.gestationSexual = Boolean(usedSexual && mate);
      c.gestationMateId = usedSexual && mate ? mate.id : -1;
      c.gestationMateGenome = usedSexual && mate ? cloneGenome(mate.genome) : null;
      c.gestationMateFitter = mateWasFitter;
    }
  } else if (aliveCount > 0) {
    for (let i = 0; i < aliveCount; i++) {
      advanceStalledCourtship(creatures[i]);
    }
  }

  if (newborns.length > 0) {
    spatialHash.ensureCapacity(aliveCount + newborns.length);
    for (let i = 0; i < newborns.length; i++) {
      const nb = newborns[i];
      const idx = creatures.length;
      creatures.push(nb);
      spatialHash.insert(idx, nb.x, nb.y);
    }
    newborns.length = 0;
  }
}
