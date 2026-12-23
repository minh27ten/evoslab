import {
  Creature,
  ENERGY_PER_NUTRIENT,
  validateGenomeSnapshot,
} from './Creature.ts';
import {
  computeAttackPower,
  computeDefensePower,
} from './Ecology.ts';
import { EliteArchive } from './EliteArchive.ts';
import {
  computeNeuralMaturityAndReflex,
  computeNeuralUpkeep,
  resolveHiddenLayer,
} from './NeuralNet.ts';
import { cloneGenome } from './Genome.ts';
import {
  DANGEROUS_KEYS,
  clamp,
  clampFinite,
  finiteOr,
  isFiniteNum,
  isPlainObject,
  wrapPositive,
} from './mathUtils.ts';
import {
  enforceCreatureBounds,
  enforceObjectBounds,
} from './Physics2D.ts';
import { SeededRNG } from './prng.ts';
import {
  MAX_CELL_SCALE,
  MAX_SNAPSHOT_CREATURES,
  MAX_SNAPSHOT_ELITES,
  MAX_SNAPSHOT_FOUNDERS,
  MAX_SNAPSHOT_HISTORY,
  MAX_SNAPSHOT_OBJECTS,
  MAX_SNAPSHOT_PATCHES,
  MAX_SNAPSHOT_VENTS,
  MAX_WORLD_DIM,
  VALID_BOUNDARY_MODES,
  VALID_PRESET_IDS,
  cloneFieldParams,
  hasAllPhysicallyValidFieldParams,
} from './presets.ts';
import { SpatialHash } from './SpatialHash.ts';
import { TERRAIN_NAMES } from './Terrain.ts';
import type {
  BodyPlan,
  CreatureInspectionData,
  DisturbanceKind,
  EliteEntry,
  EvolutionStats,
  Genome,
  HistorySample,
  InspectedNeuron,
  RigidObject,
  SnapshotUIMeta,
  WorldConfig,
  WorldSnapshot,
  WorldSnapshotV2,
} from './types.ts';
import { WorldGrid } from './WorldGrid.ts';

export interface EngineStatsState {
  readonly tick: number;
  readonly creatures: Creature[];
  readonly rigidObjects: RigidObject[];
  readonly grid: WorldGrid;
  readonly eliteArchive: EliteArchive;
  readonly speciesFounders: Map<string, Genome>;
  readonly maxGeneration: number;
  readonly totalBirths: number;
  readonly asexualBirths: number;
  readonly sexualBirths: number;
  readonly totalDeaths: number;
  readonly totalObjectInteractions: number;
  readonly totalPredationEvents: number;
  readonly totalSignalEvents: number;
  readonly antiExtinctionInjections: number;
  readonly activeTribeSignals: number;
  readonly starvationDeaths: number;
  readonly predationDeaths: number;
  readonly hazardDeaths: number;
  readonly diseaseDeaths: number;
  readonly oldAgeDeaths: number;
  readonly totalMigrations: number;
  readonly packKillCount: number;
  readonly totalSymbiosisEvents: number;
  readonly totalSeedDispersals: number;
  readonly aposematicAvoids: number;
  readonly totalParasiteEvents: number;
  readonly primaryAssimilatedFlux: number;
  readonly secondaryAssimilatedFlux: number;
}

export interface EngineSerializeState extends EngineStatsState {
  readonly paused: boolean;
  readonly speed: number;
  readonly config: WorldConfig;
  readonly maxPopulation: number;
  readonly minPopulation: number;
  readonly rng: SeededRNG;
  readonly history: HistorySample[];
  readonly nextCreatureId: number;
  readonly nextObjectId: number;
  readonly nextInnovationId: number;
  readonly nextSpeciesSeq: number;
}

export interface DeserializedEngineState {
  config: WorldConfig;
  rng: SeededRNG;
  grid: WorldGrid;
  spatialHash: SpatialHash;
  objectHash: SpatialHash;
  creatures: Creature[];
  rigidObjects: RigidObject[];
  eliteArchive: EliteArchive;
  speciesFounders: Map<string, Genome>;
  maxPopulation: number;
  minPopulation: number;
  initialPopulation: number;
  initialObjects: number;
  nextCreatureId: number;
  nextObjectId: number;
  nextInnovationId: number;
  totalBirths: number;
  asexualBirths: number;
  sexualBirths: number;
  totalDeaths: number;
  maxGeneration: number;
  totalObjectInteractions: number;
  totalPredationEvents: number;
  totalSignalEvents: number;
  antiExtinctionInjections: number;
  activeTribeSignals: number;
  starvationDeaths: number;
  predationDeaths: number;
  hazardDeaths: number;
  diseaseDeaths: number;
  oldAgeDeaths: number;
  nextSpeciesSeq: number;
  totalMigrations: number;
  packKillCount: number;
  totalSymbiosisEvents: number;
  totalSeedDispersals: number;
  aposematicAvoids: number;
  totalParasiteEvents: number;
  primaryAssimilatedFlux: number;
  secondaryAssimilatedFlux: number;
  tick: number;
  paused: boolean;
  speed: number;
  history: HistorySample[] | null;
}

const statsLineages = new Set<string>();
const statsSpecies = new Set<string>();
const statsBodyPlans = new Set<BodyPlan>();

export function buildCreatureInspection(
  creatures: Creature[],
  speciesFounders: Map<string, Genome>,
  grid: WorldGrid,
  creatureId: number,
): CreatureInspectionData | null {
  let target: Creature | null = null;
  for (let i = 0; i < creatures.length; i++) {
    if (creatures[i].id === creatureId) {
      target = creatures[i];
      break;
    }
  }
  if (!target) return null;

  let lineageAliveCount = 0;
  for (let i = 0; i < creatures.length; i++) {
    if (creatures[i].genome.lineageId === target.genome.lineageId) {
      lineageAliveCount++;
    }
  }

  const neurons: InspectedNeuron[] = [];
  const rawNeurons = target.genome.neuralSpec.neurons;
  let memoryNeuronCount = 0;
  for (let i = 0; i < rawNeurons.length; i++) {
    const n = rawNeurons[i];
    const compiledIdx = target.brain.idToIndex.get(n.id);
    const val =
      compiledIdx !== undefined ? target.brain.activations[compiledIdx] : 0;
    const responseRate = clamp(n.responseRate ?? 1.0, 0.2, 1.0);
    if (n.kind === 'hidden' && responseRate < 0.85) {
      memoryNeuronCount++;
    }
    neurons.push({
      id: n.id,
      kind: n.kind,
      layer: n.kind === 'hidden' ? resolveHiddenLayer(n) : undefined,
      activation: n.activation,
      bias: n.bias,
      responseRate,
      value: Number.isFinite(val) ? (val === 0 ? 0 : val) : 0,
    });
  }
  let recurrentSynapseCount = 0;
  for (let i = 0; i < target.brain.inRecurrent.length; i++) {
    if (target.brain.inRecurrent[i] !== 0) recurrentSynapseCount++;
  }

  const ageMod = target.getAgeModifiers();
  const upkeepInfo = computeNeuralUpkeep(target.genome.neuralSpec);
  const totalHidden = upkeepInfo.tier1Count + upkeepInfo.tier2Count;
  const { reflexScale } = computeNeuralMaturityAndReflex(
    target.genome.generation,
    totalHidden,
    target.brain.neuralDepth,
  );
  const founder =
    speciesFounders.get(target.genome.speciesId) ??
    speciesFounders.get(target.genome.lineageId);
  const geneticDistanceFromFounder = founder
    ? target.getFounderDistance(founder)
    : 0;
  const tCode = grid.getTerrainAt(target.x, target.y);

  const baseStrategyLabel =
    target.traits.dietKind === 'carnivore'
      ? target.traits.shockPower >= 0.32
        ? 'Electro-Ambush Hunter (K-sel)'
        : target.traits.biolumPower >= 0.45
          ? 'Bioluminescent Lure Hunter (K-sel)'
          : target.genome.packCoordination >= 0.50
            ? target.realizedTrophicLevel >= 3.18
              ? 'Apex Pack Hunter (K-sel)'
              : 'Pack Stalker (K-sel)'
            : target.genome.territoriality >= 0.55
              ? 'Territorial Ambush (K-sel)'
              : 'Solitary Hunter (K-sel)'
      : target.traits.dietKind === 'omnivore'
        ? target.genome.detritivory >= 0.55 || target.dietSwitch >= 0.60
          ? 'Opportunist Detritivore/Hunter'
          : target.traits.photoAutotrophy >= 0.35
            ? 'Solar Mixotroph Generalist'
            : target.dietSwitch <= 0.35
              ? 'Seasonal Grazer-Shift'
              : 'Adaptive Valve Generalist'
        : target.traits.photoAutotrophy >= 0.35
          ? 'Solar Mixotroph Filterer (r-sel)'
          : target.genome.detritivory >= 0.45
            ? 'Detritus Recycler Grazer (r-sel)'
            : target.traits.filterEfficiency >= 0.45
              ? 'Suspension Filter Feeder (r-sel)'
              : target.genome.sociality >= 0.52
                ? 'Herd Grazer (r-sel)'
                : 'Cryptic Refuge Forager (r-sel)';
  const strategyLabel = target.dormant ? `${baseStrategyLabel} [Dormant]` : baseStrategyLabel;

  return {
    id: target.id,
    alive: true,
    x: target.x,
    y: target.y,
    speed: Math.hypot(target.vx, target.vy),
    angle: target.angle,
    energy: target.energy,
    maxEnergy: target.effectiveMaxEnergy(),
    age: target.age,
    maxAge: target.maxAge,
    offspringCount: target.offspringCount,
    kills: target.kills,
    activeSignal: target.activeSignal,
    signalStrength: target.signalStrength,
    parentIds: [...target.parentIds],
    lineageAliveCount,
    dietKind: target.traits.dietKind,
    trophicLevel: Number(target.realizedTrophicLevel.toFixed(2)),
    ticksSinceLastMeal: target.ticksSinceLastMeal,
    hungerRatio: target.hungerRatio,
    starving: target.starving,
    attackPower: computeAttackPower(target),
    defensePower: computeDefensePower(target),
    huntTargetId: target.huntTargetId,
    lifeStage: ageMod.stage,
    ageSizeScale: ageMod.sizeScale,
    ageStatMult: ageMod.statMult,
    ageUpkeepMult: ageMod.upkeepMult,
    canReproduce: ageMod.canReproduce,
    speciesId: target.genome.speciesId,
    geneticDistanceFromFounder,
    niche: target.traits.niche,
    currentTerrain: TERRAIN_NAMES[tCode] ?? 'barren',
    bodyPlan: target.traits.bodyPlan,
    locomotionMode: target.traits.locomotionMode,
    neuralDepth: target.brain.neuralDepth,
    recurrentSynapseCount,
    memoryNeuronCount,
    neuralUpkeep: upkeepInfo.neuralUpkeep,
    hiddenTier1Count: upkeepInfo.tier1Count,
    hiddenTier2Count: upkeepInfo.tier2Count,
    enabledSynapseCount: upkeepInfo.enabledSynapses,
    reflexScale,
    lastBurst: target.lastBurst,
    lastSpecial: target.lastSpecial,
    isMigrating: target.migrationTimer > 0,
    migrationTimer: target.migrationTimer,
    migrationAngle: target.migrationAngle,
    localStress: target.localStress,
    fearLevel: target.fearLevel,
    dietSwitch: target.dietSwitch,
    migrationReason: target.migrationReason,
    fovDegrees: Math.round((target.traits.fovAngleRad * 180) / Math.PI),
    strategyLabel,
    gutFill: target.gutFill,
    gutCapacity: target.traits.gutCapacity,
    pathogenLoad: target.pathogenLoad,
    pathogenStrain: target.pathogenStrain,
    immunity: target.immunity,
    immuneStrain: target.immuneStrain,
    symbiosisCount: target.symbiosisCount,
    gutSeeds: target.gutSeeds,
    somaticMaturity: target.somaticMaturity,
    aversionHue: target.aversionHue,
    aversionPattern: target.aversionPattern,
    aversionTimer: target.aversionTimer,
    homeStrength: target.homeStrength,
    health: target.health,
    gestationTimer: target.gestationTimer,
    gestationClutch: target.gestationClutch,
    gestationSexual: target.gestationSexual,
    mateWaitTicks: target.mateWaitTicks,
    refugeStrength: target.refugeStrength,
    hostId: target.hostId,
    parasiteAttachTicks: target.parasiteAttachTicks,
    genome: cloneGenome(target.genome),
    traits: {
      ...target.traits,
      eyeRays: target.traits.eyeRays.map((r) => ({ ...r })),
    },
    neurons,
    synapses: target.genome.neuralSpec.synapses.map((s) => ({ ...s })),
  };
}

export function computePlantBioEnergy(grid: WorldGrid, totalNutrients?: number): number {
  const plantSum = totalNutrients ?? grid.getTotalNutrients();
  return plantSum * ENERGY_PER_NUTRIENT;
}

export function computeEngineEvolutionStats(
  state: EngineStatsState,
  precomputedTotalNutrients?: number,
): EvolutionStats {
  const creatures = state.creatures;
  const pop = creatures.length;
  const t1PlantEnergy = computePlantBioEnergy(state.grid, precomputedTotalNutrients);
  if (pop === 0) {
    return {
      population: 0,
      maxGeneration: state.maxGeneration,
      meanGeneration: 0,
      lineageCount: 0,
      speciesCount: 0,
      totalBirths: state.totalBirths,
      asexualBirths: state.asexualBirths,
      sexualBirths: state.sexualBirths,
      totalDeaths: state.totalDeaths,
      avgSegments: 0,
      avgSynapses: 0,
      avgHiddenNeurons: 0,
      avgEnergyRatio: 0,
      totalBioEnergy: 0,
      herbivoreCount: 0,
      omnivoreCount: 0,
      carnivoreCount: 0,
      juvenileCount: 0,
      adultCount: 0,
      elderCount: 0,
      rigidObjectCount: state.rigidObjects.length,
      totalObjectInteractions: state.totalObjectInteractions,
      totalPredationEvents: state.totalPredationEvents,
      totalSignalEvents: state.totalSignalEvents,
      antiExtinctionInjections: state.antiExtinctionInjections,
      eliteArchiveSize: state.eliteArchive.size(),
      activeTribeSignals: state.activeTribeSignals,
      starvationDeaths: state.starvationDeaths,
      predationDeaths: state.predationDeaths,
      hazardDeaths: state.hazardDeaths,
      diseaseDeaths: state.diseaseDeaths,
      oldAgeDeaths: state.oldAgeDeaths,
      infectedCount: 0,
      activeNutrientPatches: state.grid.nutrientPatches.length,
      nutrientCarryingCap: state.grid.carryingCapacity,
      meanGeneticDistance: 0,
      extinct: state.tick > 0 || state.totalDeaths > 0,
      avgAquatic: 0,
      avgCamouflage: 0,
      avgArid: 0,
      avgThermal: 0,
      avgMigrationDrive: 0,
      bodyPlanCount: 0,
      avgNeuralDepth: 0,
      migratingCount: 0,
      totalMigrations: state.totalMigrations,
      apexCarnivoreCount: 0,
      maxTrophicLevel: 0,
      t1PlantEnergy,
      t2HerbEnergy: 0,
      t25OmniEnergy: 0,
      t3CarnEnergy: 0,
      t4ApexEnergy: 0,
      trophicTransferRatio: 0,
      meanFearLevel: 0,
      avgOmnivoreDietSwitch: 0,
      packKillCount: state.packKillCount,
      totalSymbiosisEvents: state.totalSymbiosisEvents,
      totalSeedDispersals: state.totalSeedDispersals,
      aposematicAvoids: state.aposematicAvoids,
      avgClutchSize: 0,
      avgImmuneInvestment: 0,
      gravidCount: 0,
      activeParasiteCount: 0,
      totalParasiteEvents: state.totalParasiteEvents,
      meanHealth: 0,
    };
  }

  statsLineages.clear();
  statsSpecies.clear();
  statsBodyPlans.clear();
  let genSum = 0;
  let segSum = 0;
  let synSum = 0;
  let hiddenSum = 0;
  let depthSum = 0;
  let energyRatioSum = 0;
  let totalBioEnergy = 0;
  let herbivoreCount = 0;
  let omnivoreCount = 0;
  let carnivoreCount = 0;
  let juvenileCount = 0;
  let adultCount = 0;
  let elderCount = 0;
  let distSum = 0;
  let aquaticSum = 0;
  let camoSum = 0;
  let aridSum = 0;
  let thermalSum = 0;
  let migDriveSum = 0;
  let migratingCount = 0;
  let apexCarnivoreCount = 0;
  let infectedCount = 0;
  let maxTrophicLevel = 2.0;
  let t2HerbEnergy = 0;
  let t25OmniEnergy = 0;
  let t3CarnEnergy = 0;
  let t4ApexEnergy = 0;
  let fearSum = 0;
  let omniSwitchSum = 0;
  let clutchSum = 0;
  let immuneSum = 0;
  let gravidCount = 0;
  let activeParasiteCount = 0;
  let healthSum = 0;

  const founders = state.speciesFounders;
  for (let i = 0; i < pop; i++) {
    const c = creatures[i];
    statsLineages.add(c.genome.lineageId);
    statsSpecies.add(c.genome.speciesId);
    statsBodyPlans.add(c.traits.bodyPlan);
    genSum += c.genome.generation;
    segSum += c.genome.segments.length;
    if (c.traits.enabledSynapseCount !== undefined) {
      synSum += c.traits.enabledSynapseCount;
    } else {
      const syns = c.genome.neuralSpec.synapses;
      for (let s = 0; s < syns.length; s++) {
        if (syns[s].enabled) synSum++;
      }
    }
    depthSum += c.brain.neuralDepth;
    if (c.traits.hiddenCount !== undefined) {
      hiddenSum += c.traits.hiddenCount;
    } else {
      let hiddenCount = 0;
      const neurons = c.genome.neuralSpec.neurons;
      for (let n = 0; n < neurons.length; n++) {
        if (neurons[n].kind === 'hidden') hiddenCount++;
      }
      hiddenSum += hiddenCount;
    }
    energyRatioSum += c.energy / Math.max(1e-6, c.effectiveMaxEnergy());
    const orgBioEnergy =
      Math.max(0, c.energy) + Math.max(0, c.gutFill) + Math.max(0, c.gestationEnergy);
    totalBioEnergy += orgBioEnergy;
    healthSum += c.health;
    if (c.gestationTimer > 0) gravidCount++;
    if (c.hostId !== null) activeParasiteCount++;
    fearSum += c.fearLevel;
    if (c.pathogenLoad > 0.12) infectedCount++;
    if (c.realizedTrophicLevel > maxTrophicLevel) maxTrophicLevel = c.realizedTrophicLevel;
    const isAnimalFeedingParasite =
      c.traits.dietKind !== 'carnivore' &&
      c.traits.parasiticEfficiency >= 0.45 &&
      c.realizedTrophicLevel >= 2.60;
    if (c.traits.dietKind === 'herbivore') {
      herbivoreCount++;
    } else if (c.traits.dietKind === 'omnivore') {
      omnivoreCount++;
      omniSwitchSum += c.dietSwitch;
    } else {
      carnivoreCount++;
    }
    if (isAnimalFeedingParasite || c.traits.dietKind === 'carnivore') {
      if (c.realizedTrophicLevel >= 3.18) {
        apexCarnivoreCount++;
        t4ApexEnergy += orgBioEnergy;
      } else {
        t3CarnEnergy += orgBioEnergy;
      }
    } else if (c.traits.dietKind === 'herbivore') {
      t2HerbEnergy += orgBioEnergy;
    } else {
      t25OmniEnergy += orgBioEnergy;
    }

    const stage = c.getAgeModifiers().stage;
    if (stage === 'juvenile') juvenileCount++;
    else if (stage === 'adult') adultCount++;
    else elderCount++;

    const founder =
      founders.get(c.genome.speciesId) ??
      founders.get(c.genome.lineageId);
    if (founder) {
      distSum += c.getFounderDistance(founder);
    }
    aquaticSum += c.genome.aquaticAdaptation;
    camoSum += c.genome.camouflage;
    aridSum += c.genome.aridTolerance;
    thermalSum += c.genome.thermalTolerance;
    migDriveSum += c.genome.migrationDrive;
    clutchSum += c.genome.clutchSize;
    immuneSum += c.genome.immuneInvestment;
    if (c.migrationTimer > 0) migratingCount++;
  }

  const standingRatio =
    (t3CarnEnergy + t4ApexEnergy) / Math.max(1, t2HerbEnergy + t25OmniEnergy * 0.5);
  const trophicTransferRatio =
    state.primaryAssimilatedFlux > 0.05
      ? state.secondaryAssimilatedFlux / state.primaryAssimilatedFlux
      : standingRatio;

  return {
    population: pop,
    maxGeneration: state.maxGeneration,
    meanGeneration: genSum / pop,
    lineageCount: statsLineages.size,
    speciesCount: statsSpecies.size,
    totalBirths: state.totalBirths,
    asexualBirths: state.asexualBirths,
    sexualBirths: state.sexualBirths,
    totalDeaths: state.totalDeaths,
    avgSegments: segSum / pop,
    avgSynapses: synSum / pop,
    avgHiddenNeurons: hiddenSum / pop,
    avgEnergyRatio: energyRatioSum / pop,
    totalBioEnergy,
    herbivoreCount,
    omnivoreCount,
    carnivoreCount,
    juvenileCount,
    adultCount,
    elderCount,
    rigidObjectCount: state.rigidObjects.length,
    totalObjectInteractions: state.totalObjectInteractions,
    totalPredationEvents: state.totalPredationEvents,
    totalSignalEvents: state.totalSignalEvents,
    antiExtinctionInjections: state.antiExtinctionInjections,
    eliteArchiveSize: state.eliteArchive.size(),
    activeTribeSignals: state.activeTribeSignals,
    starvationDeaths: state.starvationDeaths,
    predationDeaths: state.predationDeaths,
    hazardDeaths: state.hazardDeaths,
    diseaseDeaths: state.diseaseDeaths,
    oldAgeDeaths: state.oldAgeDeaths,
    infectedCount,
    activeNutrientPatches: state.grid.nutrientPatches.length,
    nutrientCarryingCap: state.grid.carryingCapacity,
    meanGeneticDistance: distSum / pop,
    extinct: false,
    avgAquatic: aquaticSum / pop,
    avgCamouflage: camoSum / pop,
    avgArid: aridSum / pop,
    avgThermal: thermalSum / pop,
    avgMigrationDrive: migDriveSum / pop,
    bodyPlanCount: statsBodyPlans.size,
    avgNeuralDepth: depthSum / pop,
    migratingCount,
    totalMigrations: state.totalMigrations,
    apexCarnivoreCount,
    maxTrophicLevel: Number(maxTrophicLevel.toFixed(2)),
    t1PlantEnergy,
    t2HerbEnergy,
    t25OmniEnergy,
    t3CarnEnergy,
    t4ApexEnergy,
    trophicTransferRatio,
    meanFearLevel: fearSum / pop,
    avgOmnivoreDietSwitch: omnivoreCount > 0 ? omniSwitchSum / omnivoreCount : 0,
    packKillCount: state.packKillCount,
    totalSymbiosisEvents: state.totalSymbiosisEvents,
    totalSeedDispersals: state.totalSeedDispersals,
    aposematicAvoids: state.aposematicAvoids,
    avgClutchSize: clutchSum / pop,
    avgImmuneInvestment: immuneSum / pop,
    gravidCount,
    activeParasiteCount,
    totalParasiteEvents: state.totalParasiteEvents,
    meanHealth: healthSum / pop,
  };
}

export function serializeEngineSnapshot(
  state: EngineSerializeState,
  uiMeta?: SnapshotUIMeta,
  options?: { typedBuffers?: boolean },
): WorldSnapshotV2 {
  const activeSpeciesIds = new Set<string>();
  const activeLineageIds = new Set<string>();
  const creatures = state.creatures;
  for (let i = 0; i < creatures.length; i++) {
    activeSpeciesIds.add(creatures[i].genome.speciesId);
    activeLineageIds.add(creatures[i].genome.lineageId);
  }
  const prunedFounders: Record<string, Genome> = Object.create(null);
  let founderCount = 0;
  for (const sid of activeSpeciesIds) {
    if (founderCount >= MAX_SNAPSHOT_FOUNDERS) break;
    if (DANGEROUS_KEYS.has(sid)) continue;
    const g = state.speciesFounders.get(sid);
    if (g) {
      prunedFounders[sid] = cloneGenome(g);
      founderCount++;
    }
  }
  for (const lid of activeLineageIds) {
    if (founderCount >= MAX_SNAPSHOT_FOUNDERS) break;
    if (DANGEROUS_KEYS.has(lid) || prunedFounders[lid]) continue;
    const g = state.speciesFounders.get(lid);
    if (g) {
      prunedFounders[lid] = cloneGenome(g);
      founderCount++;
    }
  }
  let inactiveAdded = 0;
  for (const [k, genome] of state.speciesFounders.entries()) {
    if (founderCount >= MAX_SNAPSHOT_FOUNDERS || inactiveAdded >= 64) break;
    if (DANGEROUS_KEYS.has(k) || prunedFounders[k]) continue;
    prunedFounders[k] = cloneGenome(genome);
    founderCount++;
    inactiveAdded++;
  }

  return {
    version: 2,
    tick: state.tick,
    internalTime: state.grid.internalTime,
    paused: state.paused,
    speed: state.speed,
    config: {
      ...state.config,
      cellScale: state.grid.cellScale,
      fieldParams: cloneFieldParams(state.grid.fieldParams),
    },
    engineOptions: {
      maxPopulation: state.maxPopulation,
      minPopulation: state.minPopulation,
      enableAntiExtinction: false,
    },
    rngState: state.rng.getState(),
    vents: state.grid.vents.map((v) => ({ ...v })),
    nutrientPatches: state.grid.nutrientPatches.map((p) => ({ ...p })),
    buffers: options?.typedBuffers ? state.grid.exportTypedBuffers() : state.grid.exportBuffers(),
    creatures: creatures.map((c) => c.toSnapshot()),
    rigidObjects: state.rigidObjects.map((o) => ({ ...o })),
    eliteArchive: state.eliteArchive.exportEntries(),
    speciesFounders: prunedFounders,
    history: state.history.map((h) => ({ ...h })),
    uiMeta,
    nextCreatureId: state.nextCreatureId,
    nextObjectId: state.nextObjectId,
    nextInnovationId: state.nextInnovationId,
    evolutionCounters: {
      totalBirths: state.totalBirths,
      asexualBirths: state.asexualBirths,
      sexualBirths: state.sexualBirths,
      totalDeaths: state.totalDeaths,
      maxGeneration: state.maxGeneration,
      totalObjectInteractions: state.totalObjectInteractions,
      totalPredationEvents: state.totalPredationEvents,
      totalSignalEvents: state.totalSignalEvents,
      antiExtinctionInjections: state.antiExtinctionInjections,
      activeTribeSignals: state.activeTribeSignals,
      starvationDeaths: state.starvationDeaths,
      predationDeaths: state.predationDeaths,
      hazardDeaths: state.hazardDeaths,
      diseaseDeaths: state.diseaseDeaths,
      oldAgeDeaths: state.oldAgeDeaths,
      nextSpeciesSeq: state.nextSpeciesSeq,
      totalMigrations: state.totalMigrations,
      packKillCount: state.packKillCount,
      totalSymbiosisEvents: state.totalSymbiosisEvents,
      totalSeedDispersals: state.totalSeedDispersals,
      aposematicAvoids: state.aposematicAvoids,
      totalParasiteEvents: state.totalParasiteEvents,
      primaryAssimilatedFlux: state.primaryAssimilatedFlux,
      secondaryAssimilatedFlux: state.secondaryAssimilatedFlux,
    },
    disturbance: { ...state.grid.disturbance },
    biomeShifts: state.grid.biomeShifts,
    wildfireCount: state.grid.wildfireCount,
  };
}

export function parseAndValidateEngineSnapshot(
  snapshot: WorldSnapshot,
  computeDefaultPopCounts: (
    worldW: number,
    worldH: number,
  ) => {
    initialPopulation: number;
    maxPopulation: number;
    initialObjects: number;
  },
): DeserializedEngineState {
  if (!snapshot || snapshot.version !== 2) {
    throw new Error(`Unsupported snapshot version: ${String((snapshot as { version?: unknown })?.version)}`);
  }
  if (!snapshot.config || !VALID_PRESET_IDS.has(snapshot.config.preset)) {
    throw new Error(`Unsupported snapshot preset: ${String(snapshot?.config?.preset)}`);
  }
  if (!VALID_BOUNDARY_MODES.has(snapshot.config.boundary)) {
    throw new Error(`Unsupported snapshot boundary: ${String(snapshot?.config?.boundary)}`);
  }
  if (!hasAllPhysicallyValidFieldParams(snapshot.config.fieldParams)) {
    throw new Error('Invalid snapshot fieldParams.');
  }
  if (
    typeof snapshot.config.seed !== 'number' ||
    !Number.isFinite(snapshot.config.seed) ||
    snapshot.config.seed < 0
  ) {
    throw new Error(`Invalid snapshot seed: ${String(snapshot.config.seed)}.`);
  }
  if (
    !Number.isInteger(snapshot.config.width) ||
    snapshot.config.width < 4 ||
    snapshot.config.width > MAX_WORLD_DIM ||
    !Number.isInteger(snapshot.config.height) ||
    snapshot.config.height < 4 ||
    snapshot.config.height > MAX_WORLD_DIM
  ) {
    throw new Error(
      `Invalid snapshot dimensions: ${String(snapshot.config.width)}x${String(snapshot.config.height)}.`,
    );
  }
  const rawCellScale = (snapshot.config as { cellScale?: unknown }).cellScale;
  const loadedCellScale =
    rawCellScale === undefined ? 1 : Number(rawCellScale);
  if (!Number.isInteger(loadedCellScale) || loadedCellScale < 1 || loadedCellScale > MAX_CELL_SCALE) {
    throw new Error(`Invalid snapshot cellScale: ${String(rawCellScale)}.`);
  }

  // Build all candidate world state before mutating live engine so any exception leaves state untouched.
  const nextFieldParams = cloneFieldParams(snapshot.config.fieldParams);
  const nextConfig: WorldConfig = {
    width: snapshot.config.width,
    height: snapshot.config.height,
    cellScale: loadedCellScale,
    seed: snapshot.config.seed,
    boundary: snapshot.config.boundary,
    preset: snapshot.config.preset,
    fieldParams: cloneFieldParams(nextFieldParams),
  };

  const nextRng = new SeededRNG(nextConfig.seed);
  nextRng.setState(snapshot.rngState);

  if (snapshot.vents.length > MAX_SNAPSHOT_VENTS) {
    throw new Error(`Snapshot vents count (${snapshot.vents.length}) exceeds max (${MAX_SNAPSHOT_VENTS}).`);
  }
  if (snapshot.nutrientPatches && snapshot.nutrientPatches.length > MAX_SNAPSHOT_PATCHES) {
    throw new Error(
      `Snapshot nutrientPatches count (${snapshot.nutrientPatches.length}) exceeds max (${MAX_SNAPSHOT_PATCHES}).`,
    );
  }
  if (snapshot.creatures && snapshot.creatures.length > MAX_SNAPSHOT_CREATURES) {
    throw new Error(
      `Snapshot creatures count (${snapshot.creatures.length}) exceeds max (${MAX_SNAPSHOT_CREATURES}).`,
    );
  }
  if (snapshot.rigidObjects && snapshot.rigidObjects.length > MAX_SNAPSHOT_OBJECTS) {
    throw new Error(
      `Snapshot rigidObjects count (${snapshot.rigidObjects.length}) exceeds max (${MAX_SNAPSHOT_OBJECTS}).`,
    );
  }

  const nextGrid = new WorldGrid(nextConfig, undefined, true);
  nextGrid.importBuffers(snapshot.buffers);
  const clampLoadX = (vx: number) => wrapPositive(vx, nextConfig.width);
  const clampLoadY = (vy: number) => wrapPositive(vy, nextConfig.height);

  nextGrid.vents = snapshot.vents.map((v, idx) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) {
      throw new Error(`Invalid snapshot vent at index ${idx}.`);
    }
    if (
      typeof v.x !== 'number' ||
      !Number.isFinite(v.x) ||
      typeof v.y !== 'number' ||
      !Number.isFinite(v.y)
    ) {
      throw new Error(`Invalid snapshot vent coordinates at index ${idx}.`);
    }
    return {
      x: clampLoadX(v.x),
      y: clampLoadY(v.y),
      radius: clampFinite(v.radius, 0.5, 48, 5),
      strength: clampFinite(v.strength, 0, 5, 0.5),
      phase: finiteOr(v.phase, 0),
      speed: finiteOr(v.speed, 0.06),
      channel: 'hazard',
    };
  });
  if (snapshot.nutrientPatches) {
    nextGrid.nutrientPatches = snapshot.nutrientPatches.map((p, idx) => {
      if (!p || typeof p !== 'object' || Array.isArray(p)) {
        throw new Error(`Invalid snapshot nutrientPatch at index ${idx}.`);
      }
      if (
        typeof p.x !== 'number' ||
        !Number.isFinite(p.x) ||
        typeof p.y !== 'number' ||
        !Number.isFinite(p.y)
      ) {
        throw new Error(`Invalid snapshot nutrientPatch coordinates at index ${idx}.`);
      }
      const maxReserve = clampFinite(p.maxReserve, 0.05, 5, 1);
      return {
        x: clampLoadX(p.x),
        y: clampLoadY(p.y),
        vx: finiteOr(p.vx, 0),
        vy: finiteOr(p.vy, 0),
        radius: clampFinite(p.radius, 0.5, 48, 10),
        maxReserve,
        reserve: clampFinite(p.reserve, 0, maxReserve, maxReserve * 0.5),
        phase: finiteOr(p.phase, 0),
        cycleSpeed: finiteOr(p.cycleSpeed, 0.008),
      };
    });
  }
  nextGrid.boundary = nextConfig.boundary;
  nextGrid.fieldParams = cloneFieldParams(nextFieldParams);
  nextGrid.internalTime =
    typeof snapshot.internalTime === 'number' && Number.isFinite(snapshot.internalTime)
      ? Math.max(0, snapshot.internalTime)
      : 0;
  if (isPlainObject(snapshot.disturbance)) {
    const sd = snapshot.disturbance;
    const safeKind: DisturbanceKind =
      sd.kind === 'drought' ||
      sd.kind === 'heatwave' ||
      sd.kind === 'wildfire' ||
      sd.kind === 'toxic_bloom'
        ? sd.kind
        : 'none';
    const rawDur = Math.max(0, finiteOr(sd.durationTicks, 0));
    const rem = safeKind === 'none' ? 0 : Math.max(0, Math.min(rawDur || 500, finiteOr(sd.remainingTicks, 0)));
    const dur = rem > 0 ? Math.max(rawDur, rem) : 0;
    const hasZone =
      rem > 0 &&
      typeof sd.radius === 'number' &&
      Number.isFinite(sd.radius) &&
      sd.radius > 0 &&
      typeof sd.centerX === 'number' &&
      Number.isFinite(sd.centerX) &&
      typeof sd.centerY === 'number' &&
      Number.isFinite(sd.centerY);
    nextGrid.disturbance = {
      kind: rem > 0 ? safeKind : 'none',
      remainingTicks: rem,
      durationTicks: dur,
      intensity: rem > 0 ? clamp(finiteOr(sd.intensity, 0), 0, 1) : 0,
      cooldownTicks: Math.max(0, finiteOr(sd.cooldownTicks, 650)),
      ...(hasZone
        ? {
            centerX: clampLoadX(sd.centerX!),
            centerY: clampLoadY(sd.centerY!),
            radius: clampFinite(sd.radius!, 1, Math.max(nextConfig.width, nextConfig.height), 40),
          }
        : {}),
    };
  }
  nextGrid.biomeShifts =
    typeof snapshot.biomeShifts === 'number' && Number.isFinite(snapshot.biomeShifts)
      ? Math.max(0, Math.floor(snapshot.biomeShifts))
      : 0;
  nextGrid.wildfireCount =
    typeof snapshot.wildfireCount === 'number' && Number.isFinite(snapshot.wildfireCount)
      ? Math.max(0, Math.floor(snapshot.wildfireCount))
      : 0;
  nextGrid.syncAfterSnapshotLoad();

  const hashCellSize = Math.max(nextConfig.width, nextConfig.height) >= 1200 ? 16 : 8;
  const nextSpatialHash = new SpatialHash(nextConfig.width, nextConfig.height, hashCellSize);
  const nextObjectHash = new SpatialHash(nextConfig.width, nextConfig.height, Math.max(24, hashCellSize * 2));
  const nextCreatures = snapshot.creatures
    ? snapshot.creatures.map((snap) => {
        const c = Creature.fromSnapshot(snap);
        enforceCreatureBounds(c, nextConfig.width, nextConfig.height, nextConfig.boundary);
        return c;
      })
    : [];
  const nextRigidObjects = snapshot.rigidObjects
    ? snapshot.rigidObjects.map((o, idx) => {
        if (!o || typeof o !== 'object' || Array.isArray(o)) {
          throw new Error(`Invalid snapshot rigidObject at index ${idx}.`);
        }
        if (
          typeof o.x !== 'number' ||
          !Number.isFinite(o.x) ||
          typeof o.y !== 'number' ||
          !Number.isFinite(o.y)
        ) {
          throw new Error(`Invalid snapshot rigidObject coordinates at index ${idx}.`);
        }
        const obj: RigidObject = {
          id: Math.max(0, Math.floor(finiteOr(o.id, idx + 1))),
          shape: o.shape === 'circle' ? ('circle' as const) : ('box' as const),
          x: o.x,
          y: o.y,
          vx: finiteOr(o.vx, 0),
          vy: finiteOr(o.vy, 0),
          angle: finiteOr(o.angle, 0),
          angularVelocity: finiteOr(o.angularVelocity, 0),
          halfW: clampFinite(o.halfW, 0.2, 24, 2.2),
          halfH: clampFinite(o.halfH, 0.2, 24, 1.8),
          mass: clampFinite(o.mass, 0.5, 500, 4.0),
          friction: clampFinite(o.friction, 0, 1, 0.86),
          restitution: clampFinite(o.restitution, 0, 1, 0.35),
          color: typeof o.color === 'string' && o.color.length > 0 ? o.color : '#64748b',
          pushCount: Math.max(0, Math.floor(finiteOr(o.pushCount, 0))),
        };
        enforceObjectBounds(obj, nextConfig.width, nextConfig.height, nextConfig.boundary);
        return obj;
      })
    : [];
  const nextEliteArchive = new EliteArchive();
  if (snapshot.eliteArchive !== undefined) {
    if (!Array.isArray(snapshot.eliteArchive)) {
      throw new Error('Snapshot eliteArchive must be an array when present.');
    }
    if (snapshot.eliteArchive.length > MAX_SNAPSHOT_ELITES) {
      throw new Error(
        `Snapshot eliteArchive count (${snapshot.eliteArchive.length}) exceeds max (${MAX_SNAPSHOT_ELITES}).`,
      );
    }
    const validatedElites: EliteEntry[] = [];
    for (let i = 0; i < snapshot.eliteArchive.length; i++) {
      const entry = snapshot.eliteArchive[i];
      if (!isPlainObject(entry)) {
        throw new Error(`Invalid snapshot eliteArchive entry at index ${i}.`);
      }
      if (
        !isFiniteNum(entry.fitness) ||
        (entry.dietKind !== 'herbivore' &&
          entry.dietKind !== 'omnivore' &&
          entry.dietKind !== 'carnivore') ||
        !isFiniteNum(entry.recordedTick)
      ) {
        throw new Error(`Invalid snapshot eliteArchive metadata at index ${i}.`);
      }
      validatedElites.push({
        fitness: entry.fitness,
        dietKind: entry.dietKind,
        genome: validateGenomeSnapshot(entry.genome, `eliteArchive entry ${i}`),
        recordedTick: Math.max(0, Math.floor(entry.recordedTick)),
      });
    }
    nextEliteArchive.importEntries(validatedElites);
  }

  const nextFounders = new Map<string, Genome>();
  if (snapshot.speciesFounders !== undefined) {
    if (!isPlainObject(snapshot.speciesFounders)) {
      throw new Error('Snapshot speciesFounders must be a plain object when present.');
    }
    const founderKeys = Object.keys(snapshot.speciesFounders);
    if (founderKeys.length > MAX_SNAPSHOT_FOUNDERS) {
      throw new Error(
        `Snapshot speciesFounders count (${founderKeys.length}) exceeds max (${MAX_SNAPSHOT_FOUNDERS}).`,
      );
    }
    for (let i = 0; i < founderKeys.length; i++) {
      const k = founderKeys[i];
      if (DANGEROUS_KEYS.has(k)) continue;
      const rawG = (snapshot.speciesFounders as Record<string, unknown>)[k];
      nextFounders.set(k, validateGenomeSnapshot(rawG, `speciesFounders entry '${k}'`));
    }
  }
  for (let i = 0; i < nextCreatures.length; i++) {
    const cg = nextCreatures[i].genome;
    if (!nextFounders.has(cg.speciesId)) {
      nextFounders.set(cg.speciesId, cloneGenome(cg));
    }
  }

  const nextTick =
    typeof snapshot.tick === 'number' && Number.isFinite(snapshot.tick) && snapshot.tick >= 0
      ? Math.floor(snapshot.tick)
      : 0;
  const nextPaused = Boolean(snapshot.paused);
  const nextSpeed =
    typeof snapshot.speed === 'number' && Number.isFinite(snapshot.speed)
      ? Math.min(20, Math.max(1, Math.round(snapshot.speed)))
      : 1;

  let nextHistory: HistorySample[] | null = null;
  if (snapshot.history !== undefined) {
    if (!Array.isArray(snapshot.history)) {
      throw new Error('Snapshot history must be an array when present.');
    }
    if (snapshot.history.length > MAX_SNAPSHOT_HISTORY) {
      throw new Error(
        `Snapshot history length (${snapshot.history.length}) exceeds max (${MAX_SNAPSHOT_HISTORY}).`,
      );
    }
    if (snapshot.history.length > 0) {
      nextHistory = snapshot.history.map((h, idx) => {
        if (!isPlainObject(h)) {
          throw new Error(`Invalid snapshot history sample at index ${idx}.`);
        }
        return {
          tick: Math.max(0, finiteOr(h.tick, 0)),
          population: Math.max(0, finiteOr(h.population, 0)),
          herbivores: Math.max(0, finiteOr(h.herbivores, 0)),
          omnivores: Math.max(0, finiteOr(h.omnivores, 0)),
          carnivores: Math.max(0, finiteOr(h.carnivores, 0)),
          lineages: Math.max(0, finiteOr(h.lineages, 0)),
          totalBioEnergy: Math.max(0, finiteOr(h.totalBioEnergy, 0)),
          meanNutrients: Math.max(0, finiteOr(h.meanNutrients, 0)),
          maxGeneration: Math.max(0, finiteOr(h.maxGeneration, 0)),
        };
      });
    }
  }

  let maxLoadedCreatureId = 0;
  let maxLoadedInnovId = 0;
  let maxLoadedGen = 0;
  for (let i = 0; i < nextCreatures.length; i++) {
    const c = nextCreatures[i];
    if (c.id > maxLoadedCreatureId) maxLoadedCreatureId = c.id;
    if (c.genome.generation > maxLoadedGen) maxLoadedGen = c.genome.generation;
    const syns = c.genome.neuralSpec.synapses;
    for (let s = 0; s < syns.length; s++) {
      if (syns[s].innovationId > maxLoadedInnovId) maxLoadedInnovId = syns[s].innovationId;
    }
  }
  let maxLoadedObjectId = 0;
  for (let i = 0; i < nextRigidObjects.length; i++) {
    if (nextRigidObjects[i].id > maxLoadedObjectId) maxLoadedObjectId = nextRigidObjects[i].id;
  }

  const scaled = computeDefaultPopCounts(nextConfig.width, nextConfig.height);
  let maxPopulation: number;
  let minPopulation: number;
  if (isPlainObject(snapshot.engineOptions)) {
    const safeMaxPop = Math.floor(
      clampFinite(snapshot.engineOptions.maxPopulation, 1, MAX_SNAPSHOT_CREATURES, scaled.maxPopulation),
    );
    const safeMinPop = Math.floor(
      clampFinite(snapshot.engineOptions.minPopulation, 0, safeMaxPop, 0),
    );
    maxPopulation = safeMaxPop;
    minPopulation = safeMinPop;
  } else {
    maxPopulation = Math.min(MAX_SNAPSHOT_CREATURES, scaled.maxPopulation);
    minPopulation = 0;
  }
  const initialPopulation = Math.min(maxPopulation, scaled.initialPopulation);
  const initialObjects = Math.min(MAX_SNAPSHOT_OBJECTS, scaled.initialObjects);

  let maxLoadedSpeciesSeq = 0;
  const extractSpeciesSeq = (id: string) => {
    const m = /\.s(\d+)$/.exec(id);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxLoadedSpeciesSeq) {
        maxLoadedSpeciesSeq = n;
      }
    }
  };
  for (let i = 0; i < nextCreatures.length; i++) {
    extractSpeciesSeq(nextCreatures[i].genome.speciesId);
  }
  for (const k of nextFounders.keys()) {
    extractSpeciesSeq(k);
  }

  const nextCreatureId = Math.max(
    maxLoadedCreatureId + 1,
    Math.floor(finiteOr(snapshot.nextCreatureId, nextCreatures.length + 1)),
  );
  const nextObjectId = Math.max(
    maxLoadedObjectId + 1,
    Math.floor(finiteOr(snapshot.nextObjectId, nextRigidObjects.length + 1)),
  );
  const nextInnovationId = Math.max(
    maxLoadedInnovId + 1,
    Math.floor(finiteOr(snapshot.nextInnovationId, 1)),
  );

  let totalBirths = 0;
  let asexualBirths = 0;
  let sexualBirths = 0;
  let totalDeaths = 0;
  let maxGeneration = Math.max(nextCreatures.length > 0 ? 1 : 0, maxLoadedGen);
  let totalObjectInteractions = 0;
  let totalPredationEvents = 0;
  let totalSignalEvents = 0;
  let antiExtinctionInjections = 0;
  let activeTribeSignals = 0;
  let starvationDeaths = 0;
  let predationDeaths = 0;
  let hazardDeaths = 0;
  let diseaseDeaths = 0;
  let oldAgeDeaths = 0;
  let nextSpeciesSeq = Math.max(1, maxLoadedSpeciesSeq + 1);
  let totalMigrations = 0;
  let packKillCount = 0;
  let totalSymbiosisEvents = 0;
  let totalSeedDispersals = 0;
  let aposematicAvoids = 0;
  let totalParasiteEvents = 0;
  let primaryAssimilatedFlux = 0;
  let secondaryAssimilatedFlux = 0;

  if (isPlainObject(snapshot.evolutionCounters)) {
    const ec = snapshot.evolutionCounters;
    totalBirths = Math.max(0, Math.floor(finiteOr(ec.totalBirths, 0)));
    asexualBirths = Math.max(0, Math.floor(finiteOr(ec.asexualBirths, 0)));
    sexualBirths = Math.max(0, Math.floor(finiteOr(ec.sexualBirths, 0)));
    totalDeaths = Math.max(0, Math.floor(finiteOr(ec.totalDeaths, 0)));
    maxGeneration = Math.max(maxLoadedGen, Math.floor(finiteOr(ec.maxGeneration, maxLoadedGen)));
    totalObjectInteractions = Math.max(0, Math.floor(finiteOr(ec.totalObjectInteractions, 0)));
    totalPredationEvents = Math.max(0, Math.floor(finiteOr(ec.totalPredationEvents, 0)));
    totalSignalEvents = Math.max(0, Math.floor(finiteOr(ec.totalSignalEvents, 0)));
    antiExtinctionInjections = Math.max(0, Math.floor(finiteOr(ec.antiExtinctionInjections, 0)));
    activeTribeSignals = Math.max(0, Math.floor(finiteOr(ec.activeTribeSignals, 0)));
    starvationDeaths = Math.max(0, Math.floor(finiteOr(ec.starvationDeaths, 0)));
    predationDeaths = Math.max(0, Math.floor(finiteOr(ec.predationDeaths, 0)));
    hazardDeaths = Math.max(0, Math.floor(finiteOr(ec.hazardDeaths, 0)));
    diseaseDeaths = Math.max(0, Math.floor(finiteOr(ec.diseaseDeaths, 0)));
    oldAgeDeaths = Math.max(0, Math.floor(finiteOr(ec.oldAgeDeaths, 0)));
    nextSpeciesSeq = Math.max(1, maxLoadedSpeciesSeq + 1, Math.floor(finiteOr(ec.nextSpeciesSeq, 1)));
    totalMigrations = Math.max(0, Math.floor(finiteOr(ec.totalMigrations, 0)));
    packKillCount = Math.max(0, Math.floor(finiteOr(ec.packKillCount, 0)));
    totalSymbiosisEvents = Math.max(0, Math.floor(finiteOr(ec.totalSymbiosisEvents, 0)));
    totalSeedDispersals = Math.max(0, Math.floor(finiteOr(ec.totalSeedDispersals, 0)));
    aposematicAvoids = Math.max(0, Math.floor(finiteOr(ec.aposematicAvoids, 0)));
    totalParasiteEvents = Math.max(0, Math.floor(finiteOr(ec.totalParasiteEvents, 0)));
    primaryAssimilatedFlux = Math.max(0, finiteOr(ec.primaryAssimilatedFlux, 0));
    secondaryAssimilatedFlux = Math.max(0, finiteOr(ec.secondaryAssimilatedFlux, 0));
  }

  return {
    config: nextConfig,
    rng: nextRng,
    grid: nextGrid,
    spatialHash: nextSpatialHash,
    objectHash: nextObjectHash,
    creatures: nextCreatures,
    rigidObjects: nextRigidObjects,
    eliteArchive: nextEliteArchive,
    speciesFounders: nextFounders,
    maxPopulation,
    minPopulation,
    initialPopulation,
    initialObjects,
    nextCreatureId,
    nextObjectId,
    nextInnovationId,
    totalBirths,
    asexualBirths,
    sexualBirths,
    totalDeaths,
    maxGeneration,
    totalObjectInteractions,
    totalPredationEvents,
    totalSignalEvents,
    antiExtinctionInjections,
    activeTribeSignals,
    starvationDeaths,
    predationDeaths,
    hazardDeaths,
    diseaseDeaths,
    oldAgeDeaths,
    nextSpeciesSeq,
    totalMigrations,
    packKillCount,
    totalSymbiosisEvents,
    totalSeedDispersals,
    aposematicAvoids,
    totalParasiteEvents,
    primaryAssimilatedFlux,
    secondaryAssimilatedFlux,
    tick: nextTick,
    paused: nextPaused,
    speed: nextSpeed,
    history: nextHistory,
  };
}
