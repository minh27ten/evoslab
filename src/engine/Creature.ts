import {
  VALID_BODY_PLANS,
  VALID_LOCOMOTION_MODES,
  VALID_PATTERN_KINDS,
  VALID_SEGMENT_TYPES,
  cloneGenome,
  computeGeneticDistance,
  computeMorphologyTraits,
  normalizeGenomeV2,
} from './Genome.ts';
import { clamp, finiteOr, isFiniteNum, isPlainObject, normalizeAngle } from './mathUtils.ts';
import {
  FIRST_HIDDEN_ID,
  MAX_SNAPSHOT_NEURONS,
  MAX_SNAPSHOT_SYNAPSES,
  MOTOR_COUNT,
  SENSOR_COUNT,
  compileNeuralNet,
  resolveHiddenLayer,
} from './NeuralNet.ts';
import type { CompiledNeuralNet } from './NeuralNet.ts';
import type {
  ActivationKind,
  BodyPlan,
  CreatureSnapshot,
  Genome,
  LifeStage,
  LocomotionMode,
  MigrationReason,
  MorphologyTraits,
  NeuronGene,
  NodeKind,
  PatternKind,
  SegmentGene,
  SegmentType,
  SignalKind,
  SynapseGene,
} from './types.ts';

export const ENERGY_PER_NUTRIENT = 40.0;
export const ASSIMILATION_EFFICIENCY = 0.62;
export const PREDATION_ASSIMILATION = 0.59;
export const REPRO_ENERGY_OVERHEAD = 0.18;
export const TROPHIC_TRANSFER_BENCHMARK = 0.10;

export const JUVENILE_AGE_FRAC = 0.14;
export const ELDER_AGE_FRAC = 0.72;
export const NEWBORN_IMMUNITY_TICKS = 45;
export const PARENT_OFFSPRING_IMMUNITY_TICKS = 90;

const MAX_SNAPSHOT_SEGMENTS = 64;
const VALID_NEURON_KINDS: ReadonlySet<string> = new Set<NodeKind>(['sensor', 'hidden', 'motor']);
const VALID_ACTIVATIONS: ReadonlySet<string> = new Set<ActivationKind>([
  'tanh',
  'sigmoid',
  'relu',
  'sin',
  'abs',
  'gauss',
]);

export function validateGenomeSnapshot(rawGenome: unknown, label = 'creature snapshot'): Genome {
  if (!isPlainObject(rawGenome)) {
    throw new Error(`Invalid ${label}: missing genome.`);
  }
  if (
    typeof rawGenome.id !== 'string' ||
    typeof rawGenome.lineageId !== 'string' ||
    !isFiniteNum(rawGenome.generation) ||
    !isFiniteNum(rawGenome.hue) ||
    !isFiniteNum(rawGenome.baseSize) ||
    !isFiniteNum(rawGenome.metabolicRate) ||
    !isFiniteNum(rawGenome.reproductionThreshold) ||
    !isFiniteNum(rawGenome.sexualPreference) ||
    !isFiniteNum(rawGenome.mutationRate)
  ) {
    throw new Error(`Invalid ${label}: malformed genome fields.`);
  }
  if (
    !Array.isArray(rawGenome.segments) ||
    rawGenome.segments.length === 0 ||
    rawGenome.segments.length > MAX_SNAPSHOT_SEGMENTS
  ) {
    throw new Error(`Invalid ${label}: invalid genome segments array.`);
  }

  const segments: SegmentGene[] = [];
  for (let i = 0; i < rawGenome.segments.length; i++) {
    const seg = rawGenome.segments[i];
    if (
      !isPlainObject(seg) ||
      typeof seg.type !== 'string' ||
      !VALID_SEGMENT_TYPES.has(seg.type) ||
      !isFiniteNum(seg.angleOffset) ||
      !isFiniteNum(seg.distance) ||
      !isFiniteNum(seg.radius) ||
      !isFiniteNum(seg.paramA) ||
      !isFiniteNum(seg.paramB)
    ) {
      throw new Error(`Invalid ${label}: malformed segment at index ${i}.`);
    }
    const segId = isFiniteNum(seg.id) && Number.isInteger(seg.id) && seg.id >= 0 ? seg.id : i;
    const parentIndex =
      isFiniteNum(seg.parentIndex) &&
      Number.isInteger(seg.parentIndex) &&
      seg.parentIndex >= -1 &&
      seg.parentIndex < i
        ? seg.parentIndex
        : -1;
    segments.push({
      id: segId,
      parentIndex,
      type: seg.type as SegmentType,
      angleOffset: seg.angleOffset,
      distance: seg.distance,
      radius: seg.radius,
      paramA: seg.paramA,
      paramB: seg.paramB,
    });
  }

  const rawNeural = rawGenome.neuralSpec;
  if (
    !isPlainObject(rawNeural) ||
    !Array.isArray(rawNeural.neurons) ||
    !Array.isArray(rawNeural.synapses) ||
    !isFiniteNum(rawNeural.nextNodeId) ||
    rawNeural.neurons.length > MAX_SNAPSHOT_NEURONS ||
    rawNeural.synapses.length > MAX_SNAPSHOT_SYNAPSES
  ) {
    throw new Error(`Invalid ${label}: malformed neuralSpec.`);
  }

  const seenNeuronIds = new Set<number>();
  const uniqueSensorIds = new Set<number>();
  const uniqueMotorIds = new Set<number>();
  const neurons: NeuronGene[] = [];
  let maxSeenId = FIRST_HIDDEN_ID - 1;
  for (let i = 0; i < rawNeural.neurons.length; i++) {
    const n = rawNeural.neurons[i];
    if (
      !isPlainObject(n) ||
      !isFiniteNum(n.id) ||
      !Number.isInteger(n.id) ||
      n.id < 0 ||
      n.id > 65535 ||
      typeof n.kind !== 'string' ||
      !VALID_NEURON_KINDS.has(n.kind) ||
      typeof n.activation !== 'string' ||
      !VALID_ACTIVATIONS.has(n.activation) ||
      !isFiniteNum(n.bias)
    ) {
      throw new Error(`Invalid ${label}: malformed neuron at index ${i}.`);
    }
    if (seenNeuronIds.has(n.id)) continue;
    seenNeuronIds.add(n.id);
    if (n.id > maxSeenId) maxSeenId = n.id;
    if (n.kind === 'sensor') {
      uniqueSensorIds.add(n.id);
    } else if (n.kind === 'motor') {
      uniqueMotorIds.add(n.id);
    }
    neurons.push({
      id: n.id,
      kind: n.kind as NodeKind,
      layer: n.kind === 'hidden' ? resolveHiddenLayer({ kind: n.kind as NodeKind, layer: n.layer as 1 | 2 | undefined }) : undefined,
      activation: n.activation as ActivationKind,
      bias: n.bias,
      responseRate: isFiniteNum(n.responseRate) ? clamp(n.responseRate, 0.2, 1.0) : undefined,
    });
  }
  if (uniqueSensorIds.size !== SENSOR_COUNT) {
    throw new Error(`Invalid ${label}: neuralSpec sensor neuron count out of bounds.`);
  }
  if (uniqueMotorIds.size !== MOTOR_COUNT) {
    throw new Error(`Invalid ${label}: neuralSpec motor neuron count out of bounds.`);
  }
  const safeNextNodeId = Math.max(
    FIRST_HIDDEN_ID,
    maxSeenId + 1,
    Math.ceil(rawNeural.nextNodeId),
  );

  const synapses: SynapseGene[] = [];
  for (let i = 0; i < rawNeural.synapses.length; i++) {
    const s = rawNeural.synapses[i];
    if (
      !isPlainObject(s) ||
      !isFiniteNum(s.fromNode) ||
      !Number.isInteger(s.fromNode) ||
      !isFiniteNum(s.toNode) ||
      !Number.isInteger(s.toNode) ||
      !isFiniteNum(s.weight)
    ) {
      throw new Error(`Invalid ${label}: malformed synapse at index ${i}.`);
    }
    const innovationId =
      isFiniteNum(s.innovationId) && Number.isInteger(s.innovationId) && s.innovationId >= 0
        ? s.innovationId
        : i + 1;
    synapses.push({
      innovationId,
      fromNode: s.fromNode,
      toNode: s.toNode,
      weight: s.weight,
      enabled: Boolean(s.enabled),
      recurrent: Boolean(s.recurrent),
    });
  }

  return normalizeGenomeV2({
    id: rawGenome.id,
    lineageId: rawGenome.lineageId,
    speciesId: typeof rawGenome.speciesId === 'string' ? rawGenome.speciesId : undefined,
    generation: rawGenome.generation,
    hue: rawGenome.hue,
    baseSize: rawGenome.baseSize,
    metabolicRate: rawGenome.metabolicRate,
    reproductionThreshold: rawGenome.reproductionThreshold,
    sexualPreference: rawGenome.sexualPreference,
    mutationRate: rawGenome.mutationRate,
    offspringInvestment: isFiniteNum(rawGenome.offspringInvestment)
      ? rawGenome.offspringInvestment
      : undefined,
    aquaticAdaptation: isFiniteNum(rawGenome.aquaticAdaptation)
      ? rawGenome.aquaticAdaptation
      : undefined,
    camouflage: isFiniteNum(rawGenome.camouflage) ? rawGenome.camouflage : undefined,
    aridTolerance: isFiniteNum(rawGenome.aridTolerance) ? rawGenome.aridTolerance : undefined,
    thermalTolerance: isFiniteNum(rawGenome.thermalTolerance)
      ? rawGenome.thermalTolerance
      : undefined,
    sociality: isFiniteNum(rawGenome.sociality) ? rawGenome.sociality : undefined,
    caution: isFiniteNum(rawGenome.caution) ? rawGenome.caution : undefined,
    exploration: isFiniteNum(rawGenome.exploration) ? rawGenome.exploration : undefined,
    migrationDrive: isFiniteNum(rawGenome.migrationDrive) ? rawGenome.migrationDrive : undefined,
    crowdTolerance: isFiniteNum(rawGenome.crowdTolerance) ? rawGenome.crowdTolerance : undefined,
    starvationEndurance: isFiniteNum(rawGenome.starvationEndurance)
      ? rawGenome.starvationEndurance
      : undefined,
    clutchSize: isFiniteNum(rawGenome.clutchSize) ? rawGenome.clutchSize : undefined,
    juvenileAgeFrac: isFiniteNum(rawGenome.juvenileAgeFrac)
      ? rawGenome.juvenileAgeFrac
      : undefined,
    immuneInvestment: isFiniteNum(rawGenome.immuneInvestment)
      ? rawGenome.immuneInvestment
      : undefined,
    gutLength: isFiniteNum(rawGenome.gutLength) ? rawGenome.gutLength : undefined,
    dentition: isFiniteNum(rawGenome.dentition) ? rawGenome.dentition : undefined,
    eyePlacement: isFiniteNum(rawGenome.eyePlacement) ? rawGenome.eyePlacement : undefined,
    dietPlasticity: isFiniteNum(rawGenome.dietPlasticity) ? rawGenome.dietPlasticity : undefined,
    territoriality: isFiniteNum(rawGenome.territoriality) ? rawGenome.territoriality : undefined,
    packCoordination: isFiniteNum(rawGenome.packCoordination)
      ? rawGenome.packCoordination
      : undefined,
    detritivory: isFiniteNum(rawGenome.detritivory) ? rawGenome.detritivory : undefined,
    photosynthesis: isFiniteNum(rawGenome.photosynthesis) ? rawGenome.photosynthesis : undefined,
    dormancyTolerance: isFiniteNum(rawGenome.dormancyTolerance)
      ? rawGenome.dormancyTolerance
      : undefined,
    bioluminescence: isFiniteNum(rawGenome.bioluminescence) ? rawGenome.bioluminescence : undefined,
    parasitism: isFiniteNum(rawGenome.parasitism) ? rawGenome.parasitism : undefined,
    bodyPlan:
      typeof rawGenome.bodyPlan === 'string' && VALID_BODY_PLANS.has(rawGenome.bodyPlan)
        ? (rawGenome.bodyPlan as BodyPlan)
        : undefined,
    locomotionMode:
      typeof rawGenome.locomotionMode === 'string' &&
      VALID_LOCOMOTION_MODES.has(rawGenome.locomotionMode)
        ? (rawGenome.locomotionMode as LocomotionMode)
        : undefined,
    symmetryOrder: isFiniteNum(rawGenome.symmetryOrder) ? rawGenome.symmetryOrder : undefined,
    limbCount: isFiniteNum(rawGenome.limbCount) ? rawGenome.limbCount : undefined,
    bodyAspect: isFiniteNum(rawGenome.bodyAspect) ? rawGenome.bodyAspect : undefined,
    appendageLength: isFiniteNum(rawGenome.appendageLength) ? rawGenome.appendageLength : undefined,
    gaitFrequency: isFiniteNum(rawGenome.gaitFrequency) ? rawGenome.gaitFrequency : undefined,
    patternKind:
      typeof rawGenome.patternKind === 'string' && VALID_PATTERN_KINDS.has(rawGenome.patternKind)
        ? (rawGenome.patternKind as PatternKind)
        : undefined,
    secondaryHueOffset: isFiniteNum(rawGenome.secondaryHueOffset)
      ? rawGenome.secondaryHueOffset
      : undefined,
    segments,
    neuralSpec: {
      neurons,
      synapses,
      nextNodeId: safeNextNodeId,
    },
  });
}

export interface AgeModifiers {
  stage: LifeStage;
  sizeScale: number;
  statMult: number;
  upkeepMult: number;
  canReproduce: boolean;
}

export function getLifeStage(
  age: number,
  maxAge: number,
  juvenileAgeFrac = JUVENILE_AGE_FRAC,
  somaticMaturity?: number,
): LifeStage {
  const frac = clamp(age / Math.max(1, maxAge), 0, 1);
  const safeJuv = clamp(juvenileAgeFrac, 0.10, 0.22);
  if (frac >= ELDER_AGE_FRAC) return 'elder';
  if (frac < safeJuv || (somaticMaturity !== undefined && somaticMaturity < 0.85)) {
    return 'juvenile';
  }
  return 'adult';
}

function writeAgeModifiers(
  age: number,
  maxAge: number,
  out: AgeModifiers,
  juvenileAgeFrac = JUVENILE_AGE_FRAC,
  somaticMaturity?: number,
): AgeModifiers {
  const frac = clamp(age / Math.max(1, maxAge), 0, 1);
  const safeJuv = clamp(juvenileAgeFrac, 0.10, 0.22);
  if (somaticMaturity === undefined) {
    if (frac < safeJuv) {
      const p = frac / safeJuv;
      out.stage = 'juvenile';
      out.sizeScale = 0.58 + 0.42 * p;
      out.statMult = 0.76 + 0.24 * p;
      out.upkeepMult = 0.60 + 0.40 * p;
      out.canReproduce = false;
    } else if (frac < ELDER_AGE_FRAC) {
      out.stage = 'adult';
      out.sizeScale = 1.0;
      out.statMult = 1.0;
      out.upkeepMult = 1.0;
      out.canReproduce = true;
    } else {
      const s = (frac - ELDER_AGE_FRAC) / (1 - ELDER_AGE_FRAC);
      out.stage = 'elder';
      out.sizeScale = 1.0 - 0.08 * s;
      out.statMult = 1.0 - 0.42 * s;
      out.upkeepMult = 1.0 + 0.72 * s;
      out.canReproduce = false;
    }
    return out;
  }

  const mat = clamp(somaticMaturity, 0.54, 1.0);
  const ageP = Math.min(1.0, frac / safeJuv);
  const effMat = Math.min(mat, 0.58 + 0.42 * ageP);
  const effP = clamp((effMat - 0.58) / 0.42, 0, 1);
  if (frac >= ELDER_AGE_FRAC) {
    const s = (frac - ELDER_AGE_FRAC) / (1 - ELDER_AGE_FRAC);
    out.stage = 'elder';
    out.sizeScale = mat * (1.0 - 0.08 * s);
    out.statMult = (0.76 + 0.24 * clamp((mat - 0.58) / 0.42, 0, 1)) * (1.0 - 0.42 * s);
    out.upkeepMult = 1.0 + 0.72 * s;
    out.canReproduce = false;
  } else if (frac < safeJuv || mat < 0.85) {
    out.stage = 'juvenile';
    out.sizeScale = effMat;
    out.statMult = 0.76 + 0.24 * effP;
    out.upkeepMult = 0.60 + 0.40 * effP;
    out.canReproduce = false;
  } else {
    const matP = clamp((mat - 0.58) / 0.42, 0, 1);
    out.stage = 'adult';
    out.sizeScale = mat;
    out.statMult = 0.76 + 0.24 * matP;
    out.upkeepMult = 0.90 + 0.10 * matP;
    out.canReproduce = true;
  }
  return out;
}

export function computeAgeModifiers(age: number, maxAge: number): AgeModifiers {
  return writeAgeModifiers(age, maxAge, {
    stage: 'juvenile',
    sizeScale: 0.58,
    statMult: 0.76,
    upkeepMult: 0.6,
    canReproduce: false,
  });
}

export interface CreatureInitParams {
  id: number;
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  angle: number;
  energy?: number;
  maxAge: number;
  parentIds?: number[];
  genome: Genome;
  savedActivations?: readonly number[];
  skipNormalize?: boolean;
  somaticMaturity?: number;
}

/**
 * Headless artificial organism possessing multi-segment morphology and a compiled NEAT-lite brain.
 */
export class Creature {
  readonly id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  prevX: number;
  prevY: number;
  prevAngle: number;
  energy: number;
  age = 0;
  maxAge: number;
  reproCooldown = 25;
  offspringCount = 0;
  parentIds: number[];

  genome: Genome;
  traits: MorphologyTraits;
  brain: CompiledNeuralNet;

  // Cached motor outputs & Stage 3 predation/signaling runtime state
  lastThrust = 0;
  lastTurn = 0;
  lastEat = 0;
  lastPheromone = 0;
  lastReproduce = 0;
  lastSignalMotor = 0;
  lastBurst = 0;
  lastSpecial = 0;

  attackCooldown = 0;
  kills = 0;
  activeSignal: SignalKind = 0;
  signalStrength = 0;
  lastHitTick = -999;
  carcassConsumedRatio = 0;

  // Starvation & trophic state
  ticksSinceLastMeal = 0;
  hungerRatio = 0;
  starving = false;
  lastDamageSource: 'none' | 'predation' | 'hazard' | 'disease' = 'none';
  gutFill = 0;
  pathogenLoad = 0;
  pathogenStrain = 0;
  immunity = 0;
  immuneStrain = 0;
  wasteBuffer = 0;
  gutSeeds = 0;
  gutSeedDefense = 0.25;
  gutSeedVariety = 0.45;
  symbiosisCount = 0;
  lastSymbiosisTick = -999;
  somaticMaturity = 1.0;
  aversionHue = -1;
  aversionPattern: PatternKind | 'none' = 'none';
  aversionTimer = 0;
  homeX = 0;
  homeY = 0;
  homeStrength = 0;
  health = 1.0;
  gestationTimer = 0;
  gestationEnergy = 0;
  gestationClutch = 0;
  gestationSexual = false;
  gestationMateId = -1;
  gestationMateGenome: Genome | null = null;
  gestationMateFitter = false;
  mateWaitTicks = 0;
  refugeX = 0;
  refugeY = 0;
  refugeStrength = 0;
  hostId: number | null = null;
  parasiteAttachTicks = 0;
  lastAttackTick = -999;
  lastTargetX = 0;
  lastTargetY = 0;
  huntTargetId: number | null = null;
  huntTargetX = 0;
  huntTargetY = 0;

  // Smart density/resource-competition migration & trophic ecology runtime state
  migrationTimer = 0;
  migrationAngle = 0;
  migrationCooldown = 0;
  localStress = 0;
  fearLevel = 0;
  dietSwitch = 0;
  realizedTrophicLevel = 2.0;
  migrationReason: MigrationReason = 'none';
  stunTimer = 0;
  shockCooldown = 0;
  dormant = false;

  // Paired values per eye ray: [distanceRatio (0..1), hitKind (0=none, 1=food, 2=creature, 3=object)]
  rayHits: Float32Array;
  private cachedAgeModAge = -1;
  private cachedAgeModMaxAge = -1;
  private cachedAgeModMat = -1;
  private cachedFounderObj: Genome | null = null;
  private cachedFounderDist = 0;
  private readonly cachedAgeMod: AgeModifiers = {
    stage: 'juvenile',
    sizeScale: 0.58,
    statMult: 0.76,
    upkeepMult: 0.6,
    canReproduce: false,
  };

  constructor(params: CreatureInitParams) {
    this.id = params.id;
    this.x = params.x;
    this.y = params.y;
    this.vx = params.vx ?? 0;
    this.vy = params.vy ?? 0;
    this.angle = params.angle;
    this.prevX = params.x;
    this.prevY = params.y;
    this.prevAngle = params.angle;
    this.homeX = params.x;
    this.homeY = params.y;
    this.refugeX = params.x;
    this.refugeY = params.y;
    this.maxAge = params.maxAge;
    this.somaticMaturity = clamp(params.somaticMaturity ?? 1.0, 0.54, 1.0);
    this.parentIds = params.parentIds ? [...params.parentIds] : [];
    this.genome = params.skipNormalize ? params.genome : normalizeGenomeV2(params.genome);
    this.traits = computeMorphologyTraits(this.genome);
    this.dietSwitch =
      this.traits.dietKind === 'carnivore' ? 1.0 : this.traits.dietKind === 'omnivore' ? 0.5 : 0.0;
    this.realizedTrophicLevel =
      this.traits.dietKind === 'carnivore' ? 3.0 : this.traits.dietKind === 'omnivore' ? 2.5 : 2.0;
    this.brain = compileNeuralNet(this.genome.neuralSpec, params.savedActivations);
    this.energy = params.energy ?? this.traits.maxEnergy * 0.68;
    this.rayHits = new Float32Array(this.traits.eyeRays.length * 2);
    this.refreshHungerState();
  }

  effectiveMaxEnergy(): number {
    return this.traits.maxEnergy * (0.62 + 0.38 * this.getAgeModifiers().sizeScale);
  }

  refreshHungerState(knownMaxE?: number): void {
    const isCarnivore = this.traits.dietKind === 'carnivore';
    const maxE = knownMaxE !== undefined ? knownMaxE : this.effectiveMaxEnergy();
    const energyRatio = Math.max(0, this.energy / Math.max(1, maxE));
    const hungerMealWindow = isCarnivore ? 560 : 260;
    const fastingThreshold = isCarnivore ? 520 : 200;
    this.hungerRatio = Math.min(1, Math.max(1 - energyRatio, this.ticksSinceLastMeal / hungerMealWindow));
    this.starving =
      energyRatio < 0.22 ||
      (this.ticksSinceLastMeal > fastingThreshold && energyRatio < (isCarnivore ? 0.45 : 0.65));
  }

  getAgeModifiers(): AgeModifiers {
    if (
      this.age !== this.cachedAgeModAge ||
      this.maxAge !== this.cachedAgeModMaxAge ||
      Math.abs(this.somaticMaturity - this.cachedAgeModMat) > 1e-4
    ) {
      writeAgeModifiers(
        this.age,
        this.maxAge,
        this.cachedAgeMod,
        this.genome.juvenileAgeFrac,
        this.somaticMaturity,
      );
      this.cachedAgeModAge = this.age;
      this.cachedAgeModMaxAge = this.maxAge;
      this.cachedAgeModMat = this.somaticMaturity;
    }
    return this.cachedAgeMod;
  }

  getAgeSizeScale(): number {
    return this.getAgeModifiers().sizeScale;
  }

  effectiveRadius(): number {
    return this.traits.boundingRadius * this.getAgeModifiers().sizeScale;
  }

  /** Computes and caches genetic distance from a stable species/lineage founder genome. */
  getFounderDistance(founder: Genome): number {
    if (this.cachedFounderObj !== founder) {
      this.cachedFounderObj = founder;
      this.cachedFounderDist = computeGeneticDistance(this.genome, founder);
    }
    return this.cachedFounderDist;
  }

  toSnapshot(): CreatureSnapshot {
    return {
      id: this.id,
      x: this.x,
      y: this.y,
      vx: this.vx,
      vy: this.vy,
      angle: this.angle,
      energy: this.energy,
      age: this.age,
      maxAge: this.maxAge,
      reproCooldown: this.reproCooldown,
      offspringCount: this.offspringCount,
      parentIds: [...this.parentIds],
      genome: cloneGenome(this.genome),
      activations: Array.from(this.brain.activations),
      attackCooldown: this.attackCooldown,
      kills: this.kills,
      activeSignal: this.activeSignal,
      signalStrength: this.signalStrength,
      lastHitTick: this.lastHitTick,
      carcassConsumedRatio: this.carcassConsumedRatio,
      ticksSinceLastMeal: this.ticksSinceLastMeal,
      lastDamageSource: this.lastDamageSource,
      lastThrust: this.lastThrust,
      lastTurn: this.lastTurn,
      lastEat: this.lastEat,
      lastPheromone: this.lastPheromone,
      lastReproduce: this.lastReproduce,
      lastSignalMotor: this.lastSignalMotor,
      lastBurst: this.lastBurst,
      lastSpecial: this.lastSpecial,
      migrationTimer: this.migrationTimer,
      migrationAngle: this.migrationAngle,
      migrationCooldown: this.migrationCooldown,
      localStress: this.localStress,
      fearLevel: this.fearLevel,
      dietSwitch: this.dietSwitch,
      realizedTrophicLevel: this.realizedTrophicLevel,
      migrationReason: this.migrationReason,
      stunTimer: this.stunTimer,
      shockCooldown: this.shockCooldown,
      dormant: this.dormant,
      gutFill: this.gutFill,
      pathogenLoad: this.pathogenLoad,
      pathogenStrain: this.pathogenStrain,
      immunity: this.immunity,
      immuneStrain: this.immuneStrain,
      wasteBuffer: this.wasteBuffer,
      gutSeeds: this.gutSeeds,
      gutSeedDefense: this.gutSeedDefense,
      gutSeedVariety: this.gutSeedVariety,
      symbiosisCount: this.symbiosisCount,
      lastSymbiosisTick: this.lastSymbiosisTick,
      somaticMaturity: this.somaticMaturity,
      aversionHue: this.aversionHue,
      aversionPattern: this.aversionPattern,
      aversionTimer: this.aversionTimer,
      homeX: this.homeX,
      homeY: this.homeY,
      homeStrength: this.homeStrength,
      health: this.health,
      gestationTimer: this.gestationTimer,
      gestationEnergy: this.gestationEnergy,
      gestationClutch: this.gestationClutch,
      gestationSexual: this.gestationSexual,
      gestationMateId: this.gestationMateId,
      gestationMateGenome: this.gestationMateGenome ? cloneGenome(this.gestationMateGenome) : null,
      gestationMateFitter: this.gestationMateFitter,
      mateWaitTicks: this.mateWaitTicks,
      refugeX: this.refugeX,
      refugeY: this.refugeY,
      refugeStrength: this.refugeStrength,
      hostId: this.hostId,
      parasiteAttachTicks: this.parasiteAttachTicks,
    };
  }

  static fromSnapshot(snap: CreatureSnapshot): Creature {
    if (!isPlainObject(snap)) {
      throw new Error('Invalid creature snapshot: expected object.');
    }
    if (
      !isFiniteNum(snap.id) ||
      !Number.isInteger(snap.id) ||
      snap.id < 0 ||
      !isFiniteNum(snap.x) ||
      !isFiniteNum(snap.y) ||
      !isFiniteNum(snap.vx) ||
      !isFiniteNum(snap.vy) ||
      !isFiniteNum(snap.angle) ||
      !isFiniteNum(snap.energy) ||
      !isFiniteNum(snap.age) ||
      snap.age < 0 ||
      !isFiniteNum(snap.maxAge) ||
      snap.maxAge <= 0
    ) {
      throw new Error('Invalid creature snapshot: malformed kinematics or lifecycle counters.');
    }

    const rawGenome = (snap as unknown as { genome: unknown }).genome;
    const genomeCopy = validateGenomeSnapshot(rawGenome, 'creature snapshot');

    if (snap.parentIds !== undefined && !Array.isArray(snap.parentIds)) {
      throw new Error('Invalid creature snapshot: parentIds must be an array.');
    }
    if (snap.activations !== undefined && !Array.isArray(snap.activations)) {
      throw new Error('Invalid creature snapshot: activations must be an array.');
    }

    const parentIds = Array.isArray(snap.parentIds)
      ? snap.parentIds.filter((pid) => isFiniteNum(pid) && Number.isInteger(pid))
      : [];
    const c = new Creature({
      id: snap.id,
      x: snap.x,
      y: snap.y,
      vx: snap.vx,
      vy: snap.vy,
      angle: snap.angle,
      energy: snap.energy,
      maxAge: snap.maxAge,
      parentIds,
      genome: genomeCopy,
      savedActivations: snap.activations,
      skipNormalize: true,
    });
    c.age = snap.age;
    c.reproCooldown = Math.max(0, finiteOr(snap.reproCooldown, 0));
    c.offspringCount = Math.max(0, Math.floor(finiteOr(snap.offspringCount, 0)));
    c.attackCooldown = Math.max(0, finiteOr(snap.attackCooldown, 0));
    c.kills = Math.max(0, Math.floor(finiteOr(snap.kills, 0)));
    c.activeSignal = snap.activeSignal === -1 || snap.activeSignal === 1 ? snap.activeSignal : 0;
    c.signalStrength = Math.min(1, Math.max(0, finiteOr(snap.signalStrength, 0)));
    c.lastHitTick = finiteOr(snap.lastHitTick, -999);
    c.carcassConsumedRatio = Math.min(1, Math.max(0, finiteOr(snap.carcassConsumedRatio, 0)));
    c.ticksSinceLastMeal = Math.max(0, Math.floor(finiteOr(snap.ticksSinceLastMeal, 0)));
    c.lastDamageSource =
      snap.lastDamageSource === 'predation' ||
      snap.lastDamageSource === 'hazard' ||
      snap.lastDamageSource === 'disease'
        ? snap.lastDamageSource
        : 'none';
    c.lastThrust = finiteOr(snap.lastThrust, 0);
    c.lastTurn = finiteOr(snap.lastTurn, 0);
    c.lastEat = finiteOr(snap.lastEat, 0);
    c.lastPheromone = finiteOr(snap.lastPheromone, 0);
    c.lastReproduce = finiteOr(snap.lastReproduce, 0);
    c.lastSignalMotor = finiteOr(snap.lastSignalMotor, 0);
    c.lastBurst = finiteOr(snap.lastBurst, 0);
    c.lastSpecial = finiteOr(snap.lastSpecial, 0);
    c.migrationTimer = Math.max(0, Math.min(480, Math.floor(finiteOr(snap.migrationTimer, 0))));
    c.migrationAngle = normalizeAngle(finiteOr(snap.migrationAngle, c.angle));
    c.migrationCooldown = Math.max(0, Math.min(520, Math.floor(finiteOr(snap.migrationCooldown, 0))));
    c.localStress = Math.min(1, Math.max(0, finiteOr(snap.localStress, 0)));
    c.fearLevel = Math.min(1, Math.max(0, finiteOr(snap.fearLevel, 0)));
    c.dietSwitch = Math.min(
      1,
      Math.max(
        0,
        finiteOr(
          snap.dietSwitch,
          c.traits.dietKind === 'carnivore' ? 1.0 : c.traits.dietKind === 'omnivore' ? 0.5 : 0.0,
        ),
      ),
    );
    c.realizedTrophicLevel = Math.min(
      5.0,
      Math.max(
        1.0,
        finiteOr(
          snap.realizedTrophicLevel,
          c.traits.dietKind === 'carnivore' ? 3.0 : c.traits.dietKind === 'omnivore' ? 2.5 : 2.0,
        ),
      ),
    );
    c.migrationReason =
      snap.migrationReason === 'crowding' ||
      snap.migrationReason === 'resource' ||
      snap.migrationReason === 'predator' ||
      snap.migrationReason === 'herd'
        ? snap.migrationReason
        : 'none';
    c.stunTimer = Math.max(0, Math.min(40, Math.floor(finiteOr(snap.stunTimer, 0))));
    c.shockCooldown = Math.max(0, Math.min(80, Math.floor(finiteOr(snap.shockCooldown, 0))));
    c.dormant = Boolean(snap.dormant);
    c.gutFill = clamp(finiteOr(snap.gutFill, 0), 0, c.traits.gutCapacity);
    c.pathogenLoad = clamp(finiteOr(snap.pathogenLoad, 0), 0, 1);
    c.pathogenStrain = Math.max(0, Math.floor(finiteOr(snap.pathogenStrain, 0)));
    c.immunity = clamp(finiteOr(snap.immunity, 0), 0, 1);
    c.immuneStrain = Math.max(0, Math.floor(finiteOr(snap.immuneStrain, 0)));
    c.wasteBuffer = clamp(finiteOr(snap.wasteBuffer, 0), 0, 0.18);
    c.gutSeeds = clamp(finiteOr(snap.gutSeeds, 0), 0, 1);
    c.gutSeedDefense = clamp(finiteOr(snap.gutSeedDefense, 0.25), 0, 1);
    c.gutSeedVariety = clamp(finiteOr(snap.gutSeedVariety, 0.45), 0, 1);
    c.symbiosisCount = Math.max(0, Math.floor(finiteOr(snap.symbiosisCount, 0)));
    c.lastSymbiosisTick = finiteOr(snap.lastSymbiosisTick, -999);
    const defaultMat =
      c.age < c.maxAge * c.genome.juvenileAgeFrac
        ? clamp(0.58 + 0.42 * (c.age / Math.max(1, c.maxAge * c.genome.juvenileAgeFrac)), 0.54, 1.0)
        : 1.0;
    c.somaticMaturity = clamp(finiteOr(snap.somaticMaturity, defaultMat), 0.54, 1.0);
    c.energy = clamp(snap.energy, 0, c.effectiveMaxEnergy());
    c.aversionHue =
      snap.aversionHue !== undefined && isFiniteNum(snap.aversionHue) && snap.aversionHue >= 0
        ? ((snap.aversionHue % 360) + 360) % 360
        : -1;
    c.aversionPattern =
      typeof snap.aversionPattern === 'string' && VALID_PATTERN_KINDS.has(snap.aversionPattern)
        ? (snap.aversionPattern as PatternKind)
        : 'none';
    c.aversionTimer = Math.max(0, Math.min(360, Math.floor(finiteOr(snap.aversionTimer, 0))));
    c.homeX = finiteOr(snap.homeX, c.x);
    c.homeY = finiteOr(snap.homeY, c.y);
    c.homeStrength = clamp(finiteOr(snap.homeStrength, 0), 0, 1);
    c.health = clamp(finiteOr(snap.health, 1), 0, 1);
    c.gestationTimer = Math.max(0, Math.min(60, Math.floor(finiteOr(snap.gestationTimer, 0))));
    c.gestationEnergy = Math.max(0, finiteOr(snap.gestationEnergy, 0));
    c.gestationClutch = Math.max(0, Math.min(3, Math.floor(finiteOr(snap.gestationClutch, 0))));
    c.gestationSexual = Boolean(snap.gestationSexual);
    c.gestationMateId =
      snap.gestationMateId !== undefined && Number.isInteger(snap.gestationMateId)
        ? snap.gestationMateId
        : -1;
    c.gestationMateGenome =
      c.gestationSexual && c.gestationTimer > 0 && isPlainObject(snap.gestationMateGenome)
        ? validateGenomeSnapshot(snap.gestationMateGenome, 'gestation mate genome')
        : null;
    c.gestationMateFitter = Boolean(
      c.gestationSexual && c.gestationTimer > 0 && snap.gestationMateFitter,
    );
    c.mateWaitTicks = Math.max(0, Math.min(60, Math.floor(finiteOr(snap.mateWaitTicks, 0))));
    c.refugeX = finiteOr(snap.refugeX, c.x);
    c.refugeY = finiteOr(snap.refugeY, c.y);
    c.refugeStrength = clamp(finiteOr(snap.refugeStrength, 0), 0, 1);
    c.hostId =
      snap.hostId !== undefined && snap.hostId !== null && isFiniteNum(snap.hostId) && Number.isInteger(snap.hostId) && snap.hostId >= 0
        ? snap.hostId
        : null;
    c.parasiteAttachTicks = Math.max(0, Math.min(500, Math.floor(finiteOr(snap.parasiteAttachTicks, 0))));
    c.refreshHungerState();
    return c;
  }
}
