import type { RngState } from './prng.ts';

export type FieldChannel = 'nutrients' | 'pheromones' | 'hazard';
export type BoundaryMode = 'toroidal';
export type PresetId = 'balanced_oasis' | 'lenia_blooms' | 'thermal_vents';
export type TerrainCode = 0 | 1 | 2 | 3 | 4;
export type TerrainKind = 'water' | 'rock' | 'fertile' | 'barren' | 'refuge';
export type LifeStage = 'juvenile' | 'adult' | 'elder';
export type SeasonKind = 'spring' | 'summer' | 'autumn' | 'winter';
export type CircadianPhase = 'dawn' | 'day' | 'dusk' | 'night';
export type DisturbanceKind = 'none' | 'drought' | 'heatwave' | 'toxic_bloom' | 'wildfire';

export interface DisturbanceState {
  kind: DisturbanceKind;
  remainingTicks: number;
  durationTicks: number;
  intensity: number;
  cooldownTicks: number;
  centerX?: number;
  centerY?: number;
  radius?: number;
}
export type NicheSpecialization =
  | 'aquatic'
  | 'stealth'
  | 'arid'
  | 'thermal'
  | 'luminescent'
  | 'symbiotic'
  | 'detritivore'
  | 'parasitic'
  | 'generalist';

export interface FieldParams {
  nutrientDiffusion: number;
  nutrientGrowthRate: number;
  leniaMu: number;
  leniaSigma: number;
  nutrientDecay: number;
  hazardPenalty: number;
  pheromoneDiffusion: number;
  pheromoneDecay: number;
  hazardDiffusion: number;
  hazardDecay: number;
  ventIntensity: number;
}

export interface ThermalVent {
  x: number;
  y: number;
  radius: number;
  strength: number;
  phase: number;
  speed: number;
  channel: 'hazard';
}

export interface NutrientPatch {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  maxReserve: number;
  reserve: number;
  phase: number;
  cycleSpeed: number;
}

export type DeathCause = 'none' | 'predation' | 'hazard' | 'disease' | 'starvation' | 'old_age';

export interface WorldConfig {
  width: number;
  height: number;
  cellScale?: number;
  seed: number;
  boundary: BoundaryMode;
  preset: PresetId;
  fieldParams: FieldParams;
}

export interface GridStats {
  totalNutrients: number;
  meanNutrients: number;
  totalPheromones: number;
  meanPheromones: number;
  totalHazard: number;
  meanHazard: number;
  totalCarcass: number;
  activeNutrientRatio: number;
  habitableFloraCoverage: number;
  floraBiomeRichness: number;
  floraPatchCount: number;
  spatialEntropy: number;
  meanCarcass: number;
  seasonPhase: number;
  season: SeasonKind;
  seasonGrowthMult: number;
  seasonWaterMult: number;
  daylight: number;
  circadianPhase: CircadianPhase;
  meanFertility: number;
  meanFloraDefense: number;
  biomeShifts: number;
  wildfireCount: number;
  activeFireCells: number;
  meanTemperature: number;
  disturbance: DisturbanceState;
}

export interface CellProbe {
  x: number;
  y: number;
  gx: number;
  gy: number;
  nutrients: number;
  pheromones: number;
  hazard: number;
  fertility: number;
  floraDefense: number;
  carcass: number;
  waterProximity: number;
  terrain: TerrainKind;
  flowSpeed: number;
  temperature: number;
  fireIntensity: number;
}

export interface BrushOp {
  channel: FieldChannel | 'clear';
  worldX: number;
  worldY: number;
  radius: number;
  strength: number;
}

export type MigrationReason = 'none' | 'crowding' | 'resource' | 'predator' | 'herd';

export type SegmentType =
  | 'thruster'
  | 'herbivore_mouth'
  | 'carnivore_mouth'
  | 'eye_ray'
  | 'olfactory'
  | 'pheromone_gland'
  | 'armor_storage'
  | 'fin_wing'
  | 'limb_leg'
  | 'tentacle_cilia'
  | 'fat_vacuole'
  | 'toxin_gland'
  | 'digestive_sac'
  | 'venom_fang'
  | 'filter_fan'
  | 'photo_lobe'
  | 'biolum_lure'
  | 'chitin_plate'
  | 'electro_organ'
  | 'anchor_sucker';

export type BodyPlan =
  | 'serpent'
  | 'arthropod'
  | 'medusa'
  | 'manta'
  | 'echinoderm'
  | 'amoeboid'
  | 'cephalopod'
  | 'crustacean'
  | 'ciliate'
  | 'siphonophore'
  | 'trilobite'
  | 'nautilus'
  | 'radiolarian'
  | 'leviathan'
  | 'rotifer'
  | 'salp'
  | 'annelid'
  | 'crinoid'
  | 'eurypterid'
  | 'comb_jelly';

export type LocomotionMode =
  | 'undulate'
  | 'crawl_stride'
  | 'jet_pulse'
  | 'wing_glide'
  | 'radial_spin'
  | 'pseudopod'
  | 'cilia_glide'
  | 'drift_sail'
  | 'peristaltic_crawl'
  | 'hydro_hop'
  | 'anchor_tether'
  | 'pulse_beat';

export type PatternKind =
  | 'solid'
  | 'striped'
  | 'spotted'
  | 'banded'
  | 'veined'
  | 'crystalline'
  | 'biolum_rings'
  | 'mosaic'
  | 'reticulated'
  | 'iridescent'
  | 'chevron'
  | 'ocelli'
  | 'countershaded'
  | 'fractal_spots';

export interface SegmentGene {
  id: number;
  parentIndex: number;
  type: SegmentType;
  angleOffset: number;
  distance: number;
  radius: number;
  paramA: number;
  paramB: number;
}

export type NodeKind = 'sensor' | 'hidden' | 'motor';
export type ActivationKind = 'tanh' | 'sigmoid' | 'relu' | 'sin' | 'abs' | 'gauss';

export interface NeuronGene {
  id: number;
  kind: NodeKind;
  layer?: 1 | 2;
  activation: ActivationKind;
  bias: number;
  responseRate?: number;
}

export interface SynapseGene {
  innovationId: number;
  fromNode: number;
  toNode: number;
  weight: number;
  enabled: boolean;
  recurrent: boolean;
}

export interface NeuralNetGene {
  neurons: NeuronGene[];
  synapses: SynapseGene[];
  nextNodeId: number;
}

export interface Genome {
  id: string;
  lineageId: string;
  speciesId: string;
  generation: number;
  hue: number;
  baseSize: number;
  metabolicRate: number;
  reproductionThreshold: number;
  sexualPreference: number;
  mutationRate: number;
  offspringInvestment: number;
  aquaticAdaptation: number;
  camouflage: number;
  aridTolerance: number;
  thermalTolerance: number;
  sociality: number;
  caution: number;
  exploration: number;
  migrationDrive: number;
  crowdTolerance: number;
  starvationEndurance: number;
  gutLength: number;
  dentition: number;
  eyePlacement: number;
  dietPlasticity: number;
  territoriality: number;
  packCoordination: number;
  detritivory: number;
  photosynthesis: number;
  dormancyTolerance: number;
  bioluminescence: number;
  parasitism: number;
  clutchSize: number;
  juvenileAgeFrac: number;
  immuneInvestment: number;
  bodyPlan: BodyPlan;
  locomotionMode: LocomotionMode;
  symmetryOrder: number;
  limbCount: number;
  bodyAspect: number;
  appendageLength: number;
  gaitFrequency: number;
  patternKind: PatternKind;
  secondaryHueOffset: number;
  segments: SegmentGene[];
  neuralSpec: NeuralNetGene;
}

export type DietKind = 'herbivore' | 'omnivore' | 'carnivore';

export interface EyeRaySpec {
  angleOffset: number;
  range: number;
  segmentIndex: number;
  cosOffset?: number;
  sinOffset?: number;
}

export interface MorphologyTraits {
  mass: number;
  boundingRadius: number;
  maxEnergy: number;
  baseUpkeep: number;
  visionUpkeep: number;
  totalVisionRange: number;
  thrustPower: number;
  turnPower: number;
  herbivoreEfficiency: number;
  carnivoreEfficiency: number;
  smellGain: number;
  pheromonePower: number;
  armorFactor: number;
  glideEfficiency: number;
  tractionFactor: number;
  reachBonus: number;
  stealthBonus: number;
  energyReserveBonus: number;
  venomFactor: number;
  fovAngleRad: number;
  binocularAcuity: number;
  peripheralVigilance: number;
  plantDigestFactor: number;
  meatDigestFactor: number;
  armorPenetration: number;
  filterEfficiency: number;
  photoAutotrophy: number;
  biolumPower: number;
  shockPower: number;
  anchorGrip: number;
  dormancyFactor: number;
  detritusEfficiency: number;
  parasiticEfficiency: number;
  gutCapacity: number;
  upkeepScale: number;
  bodyPlan: BodyPlan;
  locomotionMode: LocomotionMode;
  niche: NicheSpecialization;
  eyeRays: EyeRaySpec[];
  dietKind: DietKind;
  neuralUpkeep: number;
  hiddenCount?: number;
  hiddenTier1Count?: number;
  hiddenTier2Count?: number;
  enabledSynapseCount?: number;
}

export type RigidShape = 'circle' | 'box';
export type SignalKind = -1 | 0 | 1;

export interface RigidObject {
  id: number;
  shape: RigidShape;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  prevX?: number;
  prevY?: number;
  prevAngle?: number;
  angularVelocity: number;
  halfW: number;
  halfH: number;
  mass: number;
  friction: number;
  restitution: number;
  color: string;
  pushCount: number;
}

export interface EliteEntry {
  fitness: number;
  dietKind: DietKind;
  genome: Genome;
  recordedTick: number;
}

export interface EvolutionStats {
  population: number;
  maxGeneration: number;
  meanGeneration: number;
  lineageCount: number;
  totalBirths: number;
  asexualBirths: number;
  sexualBirths: number;
  totalDeaths: number;
  avgSegments: number;
  avgSynapses: number;
  avgHiddenNeurons: number;
  avgEnergyRatio: number;
  totalBioEnergy: number;
  herbivoreCount: number;
  omnivoreCount: number;
  carnivoreCount: number;
  rigidObjectCount: number;
  totalObjectInteractions: number;
  totalPredationEvents: number;
  totalSignalEvents: number;
  antiExtinctionInjections: number;
  eliteArchiveSize: number;
  activeTribeSignals: number;
  starvationDeaths: number;
  predationDeaths: number;
  hazardDeaths: number;
  diseaseDeaths: number;
  oldAgeDeaths: number;
  infectedCount: number;
  activeNutrientPatches: number;
  nutrientCarryingCap: number;
  speciesCount: number;
  juvenileCount: number;
  adultCount: number;
  elderCount: number;
  meanGeneticDistance: number;
  extinct: boolean;
  avgAquatic: number;
  avgCamouflage: number;
  avgArid: number;
  avgThermal: number;
  avgMigrationDrive: number;
  bodyPlanCount: number;
  avgNeuralDepth: number;
  migratingCount: number;
  totalMigrations: number;
  apexCarnivoreCount: number;
  maxTrophicLevel: number;
  t1PlantEnergy: number;
  t2HerbEnergy: number;
  t25OmniEnergy: number;
  t3CarnEnergy: number;
  t4ApexEnergy: number;
  trophicTransferRatio: number;
  meanFearLevel: number;
  avgOmnivoreDietSwitch: number;
  packKillCount: number;
  totalSymbiosisEvents: number;
  totalSeedDispersals: number;
  aposematicAvoids: number;
  avgClutchSize: number;
  avgImmuneInvestment: number;
  gravidCount: number;
  activeParasiteCount: number;
  totalParasiteEvents: number;
  meanHealth: number;
}

export interface HistorySample {
  tick: number;
  population: number;
  herbivores: number;
  omnivores: number;
  carnivores: number;
  lineages: number;
  totalBioEnergy: number;
  meanNutrients: number;
  maxGeneration: number;
}

export interface InspectedNeuron {
  id: number;
  kind: NodeKind;
  layer?: 1 | 2;
  activation: ActivationKind;
  bias: number;
  responseRate: number;
  value: number;
}

export interface CreatureInspectionData {
  id: number;
  alive: boolean;
  x: number;
  y: number;
  speed: number;
  angle: number;
  energy: number;
  maxEnergy: number;
  age: number;
  maxAge: number;
  offspringCount: number;
  kills: number;
  activeSignal: SignalKind;
  signalStrength: number;
  parentIds: number[];
  lineageAliveCount: number;
  dietKind: DietKind;
  trophicLevel: number;
  ticksSinceLastMeal: number;
  hungerRatio: number;
  starving: boolean;
  attackPower: number;
  defensePower: number;
  huntTargetId: number | null;
  lifeStage: LifeStage;
  ageSizeScale: number;
  ageStatMult: number;
  ageUpkeepMult: number;
  canReproduce: boolean;
  speciesId: string;
  geneticDistanceFromFounder: number;
  niche: NicheSpecialization;
  currentTerrain: TerrainKind;
  bodyPlan: BodyPlan;
  locomotionMode: LocomotionMode;
  neuralDepth: number;
  recurrentSynapseCount: number;
  memoryNeuronCount: number;
  neuralUpkeep: number;
  hiddenTier1Count: number;
  hiddenTier2Count: number;
  enabledSynapseCount: number;
  reflexScale: number;
  lastBurst: number;
  lastSpecial: number;
  isMigrating: boolean;
  migrationTimer: number;
  migrationAngle: number;
  localStress: number;
  fearLevel: number;
  dietSwitch: number;
  migrationReason: MigrationReason;
  fovDegrees: number;
  strategyLabel: string;
  gutFill: number;
  gutCapacity: number;
  pathogenLoad: number;
  pathogenStrain: number;
  immunity: number;
  immuneStrain: number;
  symbiosisCount: number;
  gutSeeds: number;
  somaticMaturity: number;
  aversionHue: number;
  aversionPattern: PatternKind | 'none';
  aversionTimer: number;
  homeStrength: number;
  health: number;
  gestationTimer: number;
  gestationClutch: number;
  gestationSexual: boolean;
  mateWaitTicks: number;
  refugeStrength: number;
  hostId: number | null;
  parasiteAttachTicks: number;
  genome: Genome;
  traits: MorphologyTraits;
  neurons: InspectedNeuron[];
  synapses: SynapseGene[];
}

export interface SnapshotUIMeta {
  selectedCreatureId: number | null;
}

export interface CreatureSnapshot {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  energy: number;
  age: number;
  maxAge: number;
  reproCooldown: number;
  offspringCount: number;
  parentIds?: number[];
  genome: Genome;
  activations: number[];
  attackCooldown?: number;
  kills?: number;
  activeSignal?: SignalKind;
  signalStrength?: number;
  lastHitTick?: number;
  carcassConsumedRatio?: number;
  ticksSinceLastMeal?: number;
  lastDamageSource?: 'none' | 'predation' | 'hazard' | 'disease';
  lastThrust?: number;
  lastTurn?: number;
  lastEat?: number;
  lastPheromone?: number;
  lastReproduce?: number;
  lastSignalMotor?: number;
  lastBurst?: number;
  lastSpecial?: number;
  migrationTimer?: number;
  migrationAngle?: number;
  migrationCooldown?: number;
  localStress?: number;
  fearLevel?: number;
  dietSwitch?: number;
  realizedTrophicLevel?: number;
  migrationReason?: MigrationReason;
  stunTimer?: number;
  shockCooldown?: number;
  dormant?: boolean;
  gutFill?: number;
  pathogenLoad?: number;
  pathogenStrain?: number;
  immunity?: number;
  immuneStrain?: number;
  wasteBuffer?: number;
  gutSeeds?: number;
  gutSeedDefense?: number;
  gutSeedVariety?: number;
  symbiosisCount?: number;
  lastSymbiosisTick?: number;
  somaticMaturity?: number;
  aversionHue?: number;
  aversionPattern?: PatternKind | 'none';
  aversionTimer?: number;
  homeX?: number;
  homeY?: number;
  homeStrength?: number;
  health?: number;
  gestationTimer?: number;
  gestationEnergy?: number;
  gestationClutch?: number;
  gestationSexual?: boolean;
  gestationMateId?: number;
  gestationMateGenome?: Genome | null;
  gestationMateFitter?: boolean;
  mateWaitTicks?: number;
  refugeX?: number;
  refugeY?: number;
  refugeStrength?: number;
  hostId?: number | null;
  parasiteAttachTicks?: number;
}

export interface EvolutionCountersSnapshot {
  totalBirths: number;
  asexualBirths: number;
  sexualBirths: number;
  totalDeaths: number;
  maxGeneration: number;
  totalObjectInteractions?: number;
  totalPredationEvents?: number;
  totalSignalEvents?: number;
  antiExtinctionInjections?: number;
  activeTribeSignals?: number;
  starvationDeaths?: number;
  predationDeaths?: number;
  hazardDeaths?: number;
  diseaseDeaths?: number;
  oldAgeDeaths?: number;
  nextSpeciesSeq?: number;
  totalMigrations?: number;
  packKillCount?: number;
  totalSymbiosisEvents?: number;
  totalSeedDispersals?: number;
  aposematicAvoids?: number;
  totalParasiteEvents?: number;
  primaryAssimilatedFlux?: number;
  secondaryAssimilatedFlux?: number;
}

export interface EngineOptionsSnapshot {
  maxPopulation: number;
  minPopulation: number;
  enableAntiExtinction: boolean;
}

export type FloatSnapshotBuffer = number[] | Float32Array;
export type TerrainSnapshotBuffer = number[] | Uint8Array;

export interface WorldSnapshotV2 {
  version: 2;
  tick: number;
  internalTime: number;
  paused: boolean;
  speed: number;
  config: WorldConfig;
  engineOptions?: EngineOptionsSnapshot;
  rngState: RngState;
  vents: ThermalVent[];
  nutrientPatches?: NutrientPatch[];
  buffers: {
    nutrients: FloatSnapshotBuffer;
    pheromones: FloatSnapshotBuffer;
    hazard: FloatSnapshotBuffer;
    fertility: FloatSnapshotBuffer;
    carcass: FloatSnapshotBuffer;
    terrain: TerrainSnapshotBuffer;
    floraDefense?: FloatSnapshotBuffer;
    floraVariety?: FloatSnapshotBuffer;
    fire?: FloatSnapshotBuffer;
    grazedCooldown?: number[] | Uint8Array;
    successionProgress?: number[] | Int8Array;
  };
  hasFloraDefenseBin?: boolean;
  hasFloraVarietyBin?: boolean;
  hasSoilStateBin?: boolean;
  hasFireBin?: boolean;
  biomeShifts?: number;
  wildfireCount?: number;
  creatures?: CreatureSnapshot[];
  rigidObjects?: RigidObject[];
  eliteArchive?: EliteEntry[];
  speciesFounders?: Record<string, Genome>;
  history?: HistorySample[];
  uiMeta?: SnapshotUIMeta;
  nextCreatureId?: number;
  nextObjectId?: number;
  nextInnovationId?: number;
  evolutionCounters?: EvolutionCountersSnapshot;
  disturbance?: DisturbanceState;
}

export type WorldSnapshot = WorldSnapshotV2;

export interface TelemetrySnapshot {
  tick: number;
  seed: number;
  paused: boolean;
  speed: number;
  preset: PresetId;
  boundary: BoundaryMode;
  gridWidth: number;
  gridHeight: number;
  cellScale?: number;
  stats: GridStats;
  evolution: EvolutionStats;
  fieldParams: FieldParams;
  history: HistorySample[];
}

// ============================================================================
// Stage 5: Meta-Evolution, MAP-Elites Archive & Sandbox Rule Patches
// ============================================================================

export type MetaProviderKind = 'heuristic';

export interface OpenEndedMetrics {
  morphologicalDiversity: number;
  speciesEntropy: number;
  meanLifespan: number;
  objectInteractionRate: number;
  spatialEntropy: number;
  compositeScore: number;
}

export interface EcologyRuleContext {
  tick: number;
  population: number;
  meanNutrients: number;
  meanPheromones: number;
  meanHazard: number;
  herbivoreRatio: number;
  carnivoreRatio: number;
  objectInteractions: number;
}

export interface EcologyRuleOutput {
  nutrientGrowthDelta?: number;
  nutrientDecayDelta?: number;
  hazardPenaltyDelta?: number;
  ventIntensityDelta?: number;
  energyDrainMultiplier?: number;
}

export type EcologyRuleHook = (ctx: Readonly<EcologyRuleContext>) => EcologyRuleOutput | null | undefined;

export interface SeasonalWaveSpec {
  period: number;
  nutrientAmp: number;
  hazardAmp: number;
}

export interface RulePatch {
  patchId: string;
  source: 'heuristic';
  description: string;
  paramOverrides: Partial<FieldParams>;
  seasonalWave?: SeasonalWaveSpec;
  customRuleCode?: string;
}

export interface ArchiveEliteCell {
  cellKey: string;
  entropyBin: number;
  morphBin: number;
  metrics: OpenEndedMetrics;
  worldConfig: WorldConfig;
  patch: RulePatch;
  snapshotChecksum: string;
  createdAt: string;
}

export interface MetaHistoryEntry {
  patchId: string;
  source: 'heuristic';
  accepted: boolean;
  reason: string;
  compositeScore: number;
  cellKey?: string;
  elapsedMs?: number;
  timestamp: string;
}

export interface MetaArchive {
  version: number;
  activeStableEliteKey: string;
  elites: Record<string, ArchiveEliteCell>;
  history: MetaHistoryEntry[];
}

export type SandboxRejectionReason =
  | 'passed'
  | 'syntax_error'
  | 'ast_security_violation'
  | 'timeout'
  | 'runtime_error'
  | 'nan_param'
  | 'nan_instability'
  | 'performance_budget_exceeded'
  | 'rapid_extinction';

export interface SandboxValidationResult {
  accepted: boolean;
  reason: SandboxRejectionReason;
  details: string;
  metrics?: OpenEndedMetrics;
  elapsedMs: number;
  msPerTick: number;
  finalPopulation: number;
  minPopulation: number;
  nanDetected: boolean;
}

export interface MetaCycleResult {
  patch: RulePatch;
  validation: SandboxValidationResult;
  accepted: boolean;
  committed: boolean;
  evaluatedCellKey: string | null;
  rolledBack: boolean;
  rolledBackToKey: string | null;
  activeStableEliteKey: string;
  activeWorldConfig: WorldConfig;
  activePatch: RulePatch;
  providerUsed: MetaProviderKind;
  archive: MetaArchive;
}
