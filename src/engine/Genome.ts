import {
  circularHueDistance,
  clamp,
  normalizeAngle,
  wrapHue,
} from './mathUtils.ts';
import type { SeededRNG } from './prng.ts';
import {
  cloneNeuralNetGene,
  computeNeuralDistance,
  computeNeuralUpkeep,
  createStarterNeuralNet,
  crossoverNeuralNet,
  mutateNeuralNet,
} from './NeuralNet.ts';
import type { InnovationCounter } from './NeuralNet.ts';
import {
  ALL_BODY_PLANS,
  ALL_LOCOMOTION_MODES,
  ALL_PATTERN_KINDS,
  ALL_SEGMENT_TYPES,
  MAX_SEGMENTS,
  MIN_SEGMENTS,
  NICHE_BUDGET_MAX,
  NON_MOUTH_SEGMENT_TYPES,
  PRIMORDIAL_BODY_PLANS,
  STRATEGY_BUDGET_MAX,
  VALID_BODY_PLANS,
  VALID_LOCOMOTION_MODES,
  VALID_PATTERN_KINDS,
  VALID_SEGMENT_TYPES,
  applySpeciationMorphologyShift,
  buildPrimordialSegments,
  chooseDivergentBodyPlan,
  classifyNiche,
  defaultLocomotionForBodyPlan,
  deriveEcologicalGeneDefaults,
  deriveMorphologyDefaults,
  inferDietKindFromSegments,
  makeSegment,
  normalizeNicheBudget,
  normalizeStrategyBudget,
  pickPrimordialBodyPlan,
} from './GenomeProfiles.ts';
import type {
  BodyPlan,
  DietKind,
  EyeRaySpec,
  Genome,
  LocomotionMode,
  MorphologyTraits,
  PatternKind,
  SegmentGene,
} from './types.ts';

export {
  ALL_BODY_PLANS,
  ALL_LOCOMOTION_MODES,
  ALL_PATTERN_KINDS,
  ALL_SEGMENT_TYPES,
  MAX_SEGMENTS,
  MIN_SEGMENTS,
  NICHE_BUDGET_MAX,
  PRIMORDIAL_BODY_PLANS,
  STRATEGY_BUDGET_MAX,
  VALID_BODY_PLANS,
  VALID_LOCOMOTION_MODES,
  VALID_PATTERN_KINDS,
  VALID_SEGMENT_TYPES,
  applySpeciationMorphologyShift,
  classifyNiche,
  defaultLocomotionForBodyPlan,
  deriveEcologicalGeneDefaults,
  inferDietKindFromSegments,
  normalizeNicheBudget,
  normalizeStrategyBudget,
};

export type LegacyPartialGenome = Partial<Genome> &
  Pick<
    Genome,
    | 'id'
    | 'lineageId'
    | 'generation'
    | 'hue'
    | 'baseSize'
    | 'metabolicRate'
    | 'reproductionThreshold'
    | 'sexualPreference'
    | 'mutationRate'
    | 'segments'
    | 'neuralSpec'
  >;

export function normalizeGenomeV2(raw: LegacyPartialGenome): Genome {
  const niche = normalizeNicheBudget(
    raw.aquaticAdaptation ?? 0.25,
    raw.camouflage ?? 0.25,
    raw.aridTolerance ?? 0.25,
    raw.thermalTolerance ?? 0.25,
  );
  const defaults = deriveMorphologyDefaults({
    lineageId: raw.lineageId,
    segments: raw.segments,
    aquaticAdaptation: niche.aquaticAdaptation,
    camouflage: niche.camouflage,
    aridTolerance: niche.aridTolerance,
  });

  const bodyPlan: BodyPlan =
    typeof raw.bodyPlan === 'string' && VALID_BODY_PLANS.has(raw.bodyPlan)
      ? (raw.bodyPlan as BodyPlan)
      : defaults.bodyPlan;
  const locomotionMode: LocomotionMode =
    typeof raw.locomotionMode === 'string' && VALID_LOCOMOTION_MODES.has(raw.locomotionMode)
      ? (raw.locomotionMode as LocomotionMode)
      : raw.bodyPlan
        ? defaultLocomotionForBodyPlan(bodyPlan)
        : defaults.locomotionMode;
  const patternKind: PatternKind =
    typeof raw.patternKind === 'string' && VALID_PATTERN_KINDS.has(raw.patternKind)
      ? (raw.patternKind as PatternKind)
      : defaults.patternKind;

  const neuralSpec = raw.neuralSpec;
  const sanitizedSegments: SegmentGene[] = raw.segments.map((seg, idx) => ({
    ...seg,
    id: Number.isInteger(seg.id) && seg.id >= 0 ? seg.id : idx,
    parentIndex:
      Number.isInteger(seg.parentIndex) && seg.parentIndex >= -1 && seg.parentIndex < idx
        ? seg.parentIndex
        : -1,
    angleOffset: normalizeAngle(seg.angleOffset),
    distance: clamp(seg.distance, 0, 4),
    radius: clamp(seg.radius, 0.05, 2.5),
    paramA: clamp(seg.paramA, 0, 4),
    paramB: clamp(seg.paramB, -4, 4),
  }));

  const dietDefaults = deriveEcologicalGeneDefaults(
    inferDietKindFromSegments(sanitizedSegments),
    bodyPlan,
  );
  const strat = normalizeStrategyBudget(
    raw.detritivory ?? dietDefaults.detritivory,
    raw.photosynthesis ?? dietDefaults.photosynthesis,
    raw.dormancyTolerance ?? dietDefaults.dormancyTolerance,
    raw.bioluminescence ?? dietDefaults.bioluminescence,
  );

  return {
    ...raw,
    generation: Math.max(0, Math.floor(Number.isFinite(raw.generation) ? raw.generation : 1)),
    hue: wrapHue(raw.hue),
    baseSize: clamp(raw.baseSize, 0.35, 2.5),
    metabolicRate: clamp(raw.metabolicRate, 0.3, 3.0),
    reproductionThreshold: clamp(raw.reproductionThreshold, 0.45, 3.5),
    sexualPreference: clamp(raw.sexualPreference, 0, 1),
    mutationRate: clamp(raw.mutationRate, 0.005, 0.6),
    speciesId:
      typeof raw.speciesId === 'string' && raw.speciesId.length > 0
        ? raw.speciesId
        : raw.lineageId,
    offspringInvestment: clamp(raw.offspringInvestment ?? 0.42, 0.24, 0.58),
    aquaticAdaptation: niche.aquaticAdaptation,
    camouflage: niche.camouflage,
    aridTolerance: niche.aridTolerance,
    thermalTolerance: niche.thermalTolerance,
    sociality: clamp(raw.sociality ?? 0.4, 0, 1),
    caution: clamp(raw.caution ?? 0.45, 0, 1),
    exploration: clamp(raw.exploration ?? 0.45, 0, 1),
    migrationDrive: clamp(raw.migrationDrive ?? 0.45, 0, 1),
    crowdTolerance: clamp(raw.crowdTolerance ?? 0.45, 0, 1),
    starvationEndurance: clamp(raw.starvationEndurance ?? 0.35, 0, 1),
    clutchSize: clamp(
      raw.clutchSize ??
        (dietDefaults.gutLength > 0.62 ? 1.45 : dietDefaults.dentition > 0.65 ? 1.12 : 1.28),
      1.0,
      3.0,
    ),
    juvenileAgeFrac: clamp(raw.juvenileAgeFrac ?? 0.14, 0.10, 0.22),
    immuneInvestment: clamp(raw.immuneInvestment ?? 0.35, 0, 1),
    gutLength: clamp(raw.gutLength ?? dietDefaults.gutLength, 0, 1),
    dentition: clamp(raw.dentition ?? dietDefaults.dentition, 0, 1),
    eyePlacement: clamp(raw.eyePlacement ?? dietDefaults.eyePlacement, 0, 1),
    dietPlasticity: clamp(raw.dietPlasticity ?? dietDefaults.dietPlasticity, 0, 1),
    territoriality: clamp(raw.territoriality ?? dietDefaults.territoriality, 0, 1),
    packCoordination: clamp(raw.packCoordination ?? dietDefaults.packCoordination, 0, 1),
    detritivory: strat.detritivory,
    photosynthesis: strat.photosynthesis,
    dormancyTolerance: strat.dormancyTolerance,
    bioluminescence: strat.bioluminescence,
    parasitism: clamp(raw.parasitism ?? dietDefaults.parasitism, 0, 1),
    bodyPlan,
    locomotionMode,
    symmetryOrder: Math.round(clamp(raw.symmetryOrder ?? defaults.symmetryOrder, 2, 7)),
    limbCount: Math.round(clamp(raw.limbCount ?? defaults.limbCount, 0, 8)),
    bodyAspect: clamp(raw.bodyAspect ?? defaults.bodyAspect, 0.45, 2.4),
    appendageLength: clamp(raw.appendageLength ?? defaults.appendageLength, 0.4, 1.8),
    gaitFrequency: clamp(raw.gaitFrequency ?? defaults.gaitFrequency, 0.5, 2.2),
    patternKind,
    secondaryHueOffset: clamp(raw.secondaryHueOffset ?? defaults.secondaryHueOffset, -180, 180),
    segments: sanitizedSegments,
    neuralSpec,
  };
}

/**
 * Computes normalized [0, 1] genetic distance between two genomes combining
 * structural morphology/body-plan distance, habitat niche genes, NEAT topology, and behavior/color.
 */
export function computeGeneticDistance(a: Genome, b: Genome): number {
  const dHue = circularHueDistance(a.hue, b.hue) / 180;
  const dSize = Math.min(1, Math.abs(a.baseSize - b.baseSize) / 1.2);
  const dMeta = Math.min(1, Math.abs(a.metabolicRate - b.metabolicRate) / 0.8);
  const dSegCount = Math.min(
    1,
    Math.abs(a.segments.length - b.segments.length) / Math.max(1, MAX_SEGMENTS - MIN_SEGMENTS),
  );

  let typeMatches = 0;
  const minSeg = Math.min(a.segments.length, b.segments.length);
  const maxSeg = Math.max(1, a.segments.length, b.segments.length);
  for (let i = 0; i < minSeg; i++) {
    if (a.segments[i].type === b.segments[i].type) typeMatches++;
  }
  const dSegComp = 1 - typeMatches / maxSeg;

  const dSym = Math.min(1, Math.abs(a.symmetryOrder - b.symmetryOrder) / 5);
  const dLimb = Math.min(1, Math.abs(a.limbCount - b.limbCount) / 8);
  const dAspect = Math.min(1, Math.abs(a.bodyAspect - b.bodyAspect) / 1.95);
  const dAppend = Math.min(1, Math.abs(a.appendageLength - b.appendageLength) / 1.4);

  const dMorphCont =
    dSize * 0.22 +
    dMeta * 0.14 +
    dSegCount * 0.14 +
    dSegComp * 0.14 +
    dLimb * 0.12 +
    dAspect * 0.12 +
    dAppend * 0.06 +
    dSym * 0.06;

  const dNiche =
    (Math.abs(a.aquaticAdaptation - b.aquaticAdaptation) +
      Math.abs(a.camouflage - b.camouflage) +
      Math.abs(a.aridTolerance - b.aridTolerance) +
      Math.abs(a.thermalTolerance - b.thermalTolerance)) /
    3.0;

  const dNeural = computeNeuralDistance(a.neuralSpec, b.neuralSpec);

  const dPattern = a.patternKind !== b.patternKind ? 1 : 0;
  const dSecHue = Math.min(1, Math.abs(a.secondaryHueOffset - b.secondaryHueOffset) / 360);
  const dBehavior =
    (Math.abs(a.reproductionThreshold - b.reproductionThreshold) / 0.4 +
      Math.abs(a.offspringInvestment - b.offspringInvestment) / 0.35 +
      Math.abs(a.sociality - b.sociality) +
      Math.abs(a.caution - b.caution) +
      Math.abs(a.exploration - b.exploration) +
      Math.abs(a.migrationDrive - b.migrationDrive) +
      Math.abs(a.crowdTolerance - b.crowdTolerance) +
      Math.abs(a.starvationEndurance - b.starvationEndurance) +
      Math.abs(a.gutLength - b.gutLength) +
      Math.abs(a.dentition - b.dentition) +
      Math.abs(a.eyePlacement - b.eyePlacement) +
      Math.abs(a.dietPlasticity - b.dietPlasticity) +
      Math.abs(a.territoriality - b.territoriality) +
      Math.abs(a.packCoordination - b.packCoordination) +
      Math.abs(a.detritivory - b.detritivory) +
      Math.abs(a.photosynthesis - b.photosynthesis) +
      Math.abs(a.dormancyTolerance - b.dormancyTolerance) +
      Math.abs(a.bioluminescence - b.bioluminescence) +
      Math.abs(a.clutchSize - b.clutchSize) * 0.5 +
      Math.abs(a.juvenileAgeFrac - b.juvenileAgeFrac) / 0.12 +
      Math.abs(a.immuneInvestment - b.immuneInvestment) +
      Math.abs((a.parasitism ?? 0.08) - (b.parasitism ?? 0.08))) /
    22;

  const dColorBehavior =
    dHue * 0.42 + dPattern * 0.16 + dSecHue * 0.10 + clamp(dBehavior, 0, 1) * 0.32;

  const baseDist =
    clamp(dMorphCont, 0, 1) * 0.24 +
    clamp(dNiche, 0, 1) * 0.26 +
    clamp(dNeural, 0, 1) * 0.28 +
    clamp(dColorBehavior, 0, 1) * 0.22;

  const macroBonus =
    (a.bodyPlan !== b.bodyPlan ? 0.18 : 0) +
    (a.locomotionMode !== b.locomotionMode ? 0.06 : 0);

  return clamp(baseDist + macroBonus, 0, 1);
}

function circularMeanHue(hueA: number, hueB: number): number {
  const rA = (hueA * Math.PI) / 180;
  const rB = (hueB * Math.PI) / 180;
  const x = Math.cos(rA) + Math.cos(rB);
  const y = Math.sin(rA) + Math.sin(rB);
  if (x * x + y * y < 1e-6) return wrapHue(hueA);
  return wrapHue((Math.atan2(y, x) * 180) / Math.PI);
}

/**
 * Derives physical, sensory, biomechanical, and metabolic traits from a multi-segment Genome.
 */
export function computeMorphologyTraits(genome: Genome): MorphologyTraits {
  const safeBaseSize = clamp(genome.baseSize, 0.35, 3.0);
  const safeMetabolicRate = clamp(genome.metabolicRate, 0.2, 3.0);
  const bodyPlan: BodyPlan = VALID_BODY_PLANS.has(genome.bodyPlan) ? genome.bodyPlan : 'serpent';
  const locomotionMode: LocomotionMode = VALID_LOCOMOTION_MODES.has(genome.locomotionMode)
    ? genome.locomotionMode
    : defaultLocomotionForBodyPlan(bodyPlan);

  const segs = genome.segments;
  let mass = 0.72 * safeBaseSize;
  let thrusterScore = 0;
  let herbivoreScore = 0;
  let carnivoreScore = 0;
  let olfactoryScore = 0;
  let pheromoneScore = 0;
  let armorScore = 0;
  let glideScore = 0;
  let tractionScore = 0;
  let reachScore = 0;
  let stealthScore = 0;
  let ciliaAssist = 0;
  let digestSacScore = 0;
  let digestSacAssist = 0;
  let fangSegScore = 0;
  let fangSegAssist = 0;
  let reserveScore = 0;
  let toxinScore = 0;
  let filterScore = 0;
  let filterAssist = 0;
  let photoScore = 0;
  let biolumScore = 0;
  let shockScore = 0;
  let anchorScore = 0;
  let turnChitinPenalty = 0;
  let turnWingBonus = 0;
  let turnLegBonus = 0;
  let segmentUpkeep = 0;
  let visionUpkeep = 0;
  let totalVisionRange = 0;
  const eyeRays: EyeRaySpec[] = [];
  const rawEyeSegs: Array<{ angleOffset: number; paramA: number; segmentIndex: number }> = [];

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const sizeScale = clamp(s.radius / 0.35, 0.5, 2.0);
    const paramA = clamp(s.paramA, 0.5, 1.8);
    mass += 0.14 * sizeScale;

    switch (s.type) {
      case 'thruster':
        thrusterScore += 0.65 * sizeScale * paramA;
        segmentUpkeep += 0.0055;
        break;
      case 'herbivore_mouth':
        herbivoreScore += 0.85 * sizeScale * paramA;
        segmentUpkeep += 0.0045;
        break;
      case 'carnivore_mouth':
        carnivoreScore += 0.85 * sizeScale * paramA;
        segmentUpkeep += 0.0065;
        break;
      case 'eye_ray':
        rawEyeSegs.push({
          angleOffset: normalizeAngle(s.angleOffset),
          paramA,
          segmentIndex: i,
        });
        segmentUpkeep += 0.003;
        break;
      case 'olfactory':
        olfactoryScore += 0.65 * paramA;
        segmentUpkeep += 0.0025;
        break;
      case 'pheromone_gland':
        pheromoneScore += 0.8 * paramA;
        segmentUpkeep += 0.0035;
        break;
      case 'armor_storage':
        armorScore += 0.7 * sizeScale * paramA;
        mass += 0.12 * sizeScale;
        segmentUpkeep += 0.0068;
        break;
      case 'fin_wing':
        glideScore += 0.75 * sizeScale * paramA;
        thrusterScore += 0.45 * sizeScale * paramA;
        turnWingBonus += 0.32 * sizeScale;
        segmentUpkeep += 0.0045;
        break;
      case 'limb_leg':
        tractionScore += 0.75 * sizeScale * paramA;
        thrusterScore += 0.42 * sizeScale * paramA;
        turnLegBonus += 0.48 * sizeScale;
        mass += 0.06 * sizeScale;
        segmentUpkeep += 0.0050;
        break;
      case 'tentacle_cilia':
        reachScore += 0.70 * paramA;
        stealthScore += 0.55 * paramA;
        thrusterScore += 0.30 * sizeScale * paramA;
        ciliaAssist += 0.20 * sizeScale;
        segmentUpkeep += 0.0042;
        break;
      case 'fat_vacuole':
        reserveScore += 0.85 * sizeScale * paramA;
        mass += 0.14 * sizeScale;
        segmentUpkeep += 0.0030;
        break;
      case 'toxin_gland':
        toxinScore += 0.75 * sizeScale * paramA;
        segmentUpkeep += 0.0088;
        break;
      case 'digestive_sac':
        digestSacScore += 0.75 * sizeScale * paramA;
        digestSacAssist += 0.22 * sizeScale;
        mass += 0.11 * sizeScale;
        segmentUpkeep += 0.0035;
        break;
      case 'venom_fang':
        fangSegScore += 0.75 * sizeScale * paramA;
        fangSegAssist += 0.24 * sizeScale;
        toxinScore += 0.35 * sizeScale * paramA;
        segmentUpkeep += 0.0052;
        break;
      case 'filter_fan':
        filterScore += 0.80 * sizeScale * paramA;
        filterAssist += 0.22 * sizeScale;
        ciliaAssist += 0.12 * sizeScale;
        mass += 0.06 * sizeScale;
        segmentUpkeep += 0.0038;
        break;
      case 'photo_lobe':
        photoScore += 0.85 * sizeScale * paramA;
        stealthScore -= 0.22 * paramA;
        mass += 0.08 * sizeScale;
        segmentUpkeep += 0.0036;
        break;
      case 'biolum_lure':
        biolumScore += 0.85 * paramA;
        reachScore += 0.22 * paramA;
        stealthScore -= 0.14 * paramA;
        segmentUpkeep += 0.0042;
        break;
      case 'chitin_plate':
        armorScore += 0.95 * sizeScale * paramA;
        mass += 0.20 * sizeScale;
        turnChitinPenalty += 0.12 * sizeScale;
        segmentUpkeep += 0.0052;
        break;
      case 'electro_organ':
        shockScore += 0.85 * sizeScale * paramA;
        mass += 0.14 * sizeScale;
        segmentUpkeep += 0.0068;
        break;
      case 'anchor_sucker':
        anchorScore += 0.85 * paramA;
        tractionScore += 0.55 * sizeScale * paramA;
        mass += 0.07 * sizeScale;
        segmentUpkeep += 0.0032;
        break;
    }
  }

  // Guild purity guard: assistive segments reinforce existing mouths without converting specialists into omnivores
  if (herbivoreScore > 0) {
    herbivoreScore += ciliaAssist + digestSacAssist + filterAssist;
  }
  if (carnivoreScore > 0) {
    carnivoreScore += ciliaAssist + fangSegAssist;
  }

  const isPureCarnivore = carnivoreScore > 0 && herbivoreScore === 0;
  const isOmnivore = carnivoreScore > 0 && herbivoreScore > 0;
  const rawDiet: DietKind = isOmnivore ? 'omnivore' : isPureCarnivore ? 'carnivore' : 'herbivore';
  const ecoDefaults = deriveEcologicalGeneDefaults(rawDiet, bodyPlan);
  const gutLength = clamp(genome.gutLength ?? ecoDefaults.gutLength, 0.10, 1.0);
  const dentition = clamp(genome.dentition ?? ecoDefaults.dentition, 0.0, 1.0);
  const eyePlacement = clamp(genome.eyePlacement ?? ecoDefaults.eyePlacement, 0.0, 1.0);
  const safeStrategy = normalizeStrategyBudget(
    genome.detritivory ?? ecoDefaults.detritivory,
    genome.photosynthesis ?? ecoDefaults.photosynthesis,
    genome.dormancyTolerance ?? ecoDefaults.dormancyTolerance,
    genome.bioluminescence ?? ecoDefaults.bioluminescence,
  );

  const detritTradeoff = 1.0 - 0.14 * safeStrategy.detritivory;
  const plantDigestFactor = clamp((0.42 + 0.78 * gutLength + digestSacScore * 0.14) * detritTradeoff, 0.36, 1.38);
  const meatDigestFactor = clamp(1.24 - 0.68 * gutLength + fangSegScore * 0.08, 0.45, 1.32);
  const grazeBiteFactor = clamp(1.18 - 0.42 * dentition, 0.68, 1.25);
  const fangBiteFactor = clamp(0.74 + 0.52 * dentition + fangSegScore * 0.12, 0.68, 1.40);
  const armorPenetration = clamp(0.24 * dentition + fangSegScore * 0.10, 0, 0.42);
  mass += 0.28 * gutLength * safeBaseSize;

  const fovAngleRad = clamp(Math.PI * (1.65 - 1.05 * eyePlacement), 1.05, 5.24);
  const binocularAcuity = clamp(0.78 + 0.55 * eyePlacement, 0.75, 1.38);
  const peripheralVigilance = clamp(1.35 - 0.70 * eyePlacement, 0.65, 1.40);

  const eyeRangeScale =
    (0.86 + 0.12 * peripheralVigilance) * (1 - eyePlacement) + binocularAcuity * eyePlacement;
  for (let r = 0; r < rawEyeSegs.length; r++) {
    const es = rawEyeSegs[r];
    const absA = Math.abs(es.angleOffset);
    let resolvedAngle = es.angleOffset;
    if (absA > 0.04) {
      const sign = es.angleOffset >= 0 ? 1 : -1;
      const lateralAngle = clamp(absA * 2.4 + 0.55, 0.90, 2.25);
      const forwardAngle = clamp(absA * 0.55 + 0.08, 0.14, 0.58);
      resolvedAngle = normalizeAngle(
        sign * (lateralAngle * (1 - eyePlacement) + forwardAngle * eyePlacement),
      );
    }
    const range = clamp((4.5 + es.paramA * 6.5) * eyeRangeScale, 4.2, 16.5);
    eyeRays.push({
      angleOffset: resolvedAngle,
      range,
      segmentIndex: es.segmentIndex,
      cosOffset: Math.cos(resolvedAngle),
      sinOffset: Math.sin(resolvedAngle),
    });
    totalVisionRange += range;
    visionUpkeep += 0.0024 * Math.pow(range / 5.0, 1.35);
  }

  const thrustPower = clamp(
    (0.42 +
      thrusterScore * 0.65 +
      glideScore * 0.12 +
      tractionScore * 0.08 +
      (isPureCarnivore ? 0.08 : 0) +
      (bodyPlan === 'leviathan' ? 0.16 : bodyPlan === 'eurypterid' ? 0.12 : 0)) *
      (1.0 - 0.06 * safeStrategy.dormancyTolerance),
    0.38,
    2.6,
  );
  const enduranceTradeoff = 1.0 - 0.12 * clamp(genome.starvationEndurance ?? 0.35, 0, 1);
  const turnPower = clamp(
    (0.62 +
      thrusterScore * 0.48 +
      turnWingBonus +
      turnLegBonus -
      turnChitinPenalty +
      (bodyPlan === 'ciliate' || bodyPlan === 'rotifer' ? 0.22 : bodyPlan === 'comb_jelly' ? 0.18 : 0) +
      (isPureCarnivore ? 0.06 : 0)) /
      (0.68 + 0.30 * mass),
    0.35,
    2.2,
  );
  let herbivoreEfficiency =
    herbivoreScore > 0
      ? clamp(0.55 + herbivoreScore * 0.5, 0.5, 2.4) *
        enduranceTradeoff *
        (0.72 + 0.36 * plantDigestFactor * grazeBiteFactor)
      : 0;
  let carnivoreEfficiency =
    carnivoreScore > 0
      ? clamp(0.55 + carnivoreScore * 0.5, 0.5, 2.4) *
        enduranceTradeoff *
        (0.72 + 0.36 * fangBiteFactor)
      : 0;
  const smellGain = clamp(0.65 + olfactoryScore * 0.75, 0.5, 2.6);
  const pheromonePower = clamp(pheromoneScore, 0, 2.0);
  const armorFactor = clamp(
    armorScore * 0.35 +
      (bodyPlan === 'crustacean'
        ? 0.10
        : bodyPlan === 'trilobite'
          ? 0.12
          : bodyPlan === 'eurypterid'
            ? 0.13
            : bodyPlan === 'nautilus'
              ? 0.11
              : bodyPlan === 'echinoderm' || bodyPlan === 'crinoid'
                ? 0.08
                : bodyPlan === 'arthropod' || bodyPlan === 'annelid'
                  ? 0.06
                  : 0),
    0,
    0.80,
  );

  const glideEfficiency = clamp(
    glideScore * 0.45 +
      (bodyPlan === 'manta'
        ? 0.35
        : bodyPlan === 'ciliate' || bodyPlan === 'radiolarian' || bodyPlan === 'salp'
          ? 0.26
          : bodyPlan === 'siphonophore' || bodyPlan === 'comb_jelly'
            ? 0.24
            : bodyPlan === 'leviathan'
              ? 0.22
              : bodyPlan === 'serpent' || bodyPlan === 'rotifer'
                ? 0.14
                : 0),
    0,
    1.2,
  );
  const tractionFactor = clamp(
    tractionScore * 0.45 +
      (bodyPlan === 'arthropod'
        ? 0.38
        : bodyPlan === 'trilobite'
          ? 0.34
          : bodyPlan === 'crustacean' || bodyPlan === 'annelid'
            ? 0.32
            : bodyPlan === 'echinoderm' || bodyPlan === 'eurypterid' || bodyPlan === 'crinoid'
              ? 0.26
              : 0),
    0,
    1.2,
  );
  const reachBonus = clamp(
    reachScore * 0.28 +
      (bodyPlan === 'crinoid'
        ? 0.24
        : bodyPlan === 'siphonophore'
          ? 0.18
          : bodyPlan === 'cephalopod'
            ? 0.16
            : bodyPlan === 'medusa' ||
                bodyPlan === 'amoeboid' ||
                bodyPlan === 'nautilus' ||
                bodyPlan === 'comb_jelly'
              ? 0.14
              : 0),
    0,
    0.58,
  );
  const stealthBonus = clamp(
    stealthScore * 0.25 +
      (bodyPlan === 'amoeboid' || bodyPlan === 'medusa' || bodyPlan === 'comb_jelly'
        ? 0.14
        : bodyPlan === 'radiolarian'
          ? 0.12
          : bodyPlan === 'cephalopod' || bodyPlan === 'salp'
            ? 0.10
            : 0),
    0,
    0.45,
  );
  const energyReserveBonus = clamp(reserveScore * 0.40, 0, 1.2);
  const venomFactor = clamp(
    toxinScore * 0.35 + (bodyPlan === 'siphonophore' ? 0.08 : 0),
    0,
    0.75,
  );
  const filterEfficiency = clamp(
    filterScore * 0.42 +
      (bodyPlan === 'rotifer' ? 0.28 : bodyPlan === 'crinoid' ? 0.22 : bodyPlan === 'salp' ? 0.15 : 0),
    0,
    1.2,
  );
  const photoAutotrophy = clamp(
    photoScore * 0.36 * (0.45 + 0.75 * safeStrategy.photosynthesis) +
      safeStrategy.photosynthesis *
        (bodyPlan === 'salp' ? 0.26 : bodyPlan === 'crinoid' || bodyPlan === 'radiolarian' ? 0.15 : 0.05),
    0,
    1.2,
  );
  const biolumPower = clamp(
    biolumScore * 0.42 * (0.45 + 0.75 * safeStrategy.bioluminescence) +
      safeStrategy.bioluminescence *
        (bodyPlan === 'comb_jelly' ? 0.28 : bodyPlan === 'siphonophore' || bodyPlan === 'medusa' ? 0.18 : 0.06),
    0,
    1.2,
  );
  const shockPower = clamp(
    shockScore * 0.46 + (bodyPlan === 'eurypterid' ? 0.12 : 0),
    0,
    1.2,
  );
  const anchorGrip = clamp(
    anchorScore * 0.48 +
      (bodyPlan === 'crinoid' ? 0.28 : bodyPlan === 'annelid' ? 0.18 : bodyPlan === 'echinoderm' ? 0.12 : 0),
    0,
    1.2,
  );
  const dormancyFactor = clamp(
    safeStrategy.dormancyTolerance * (bodyPlan === 'rotifer' || bodyPlan === 'crinoid' ? 1.15 : 1.0),
    0,
    1.15,
  );
  const detritusEfficiency = clamp(
    0.25 +
      safeStrategy.detritivory * 0.85 +
      filterScore * 0.18 +
      (bodyPlan === 'annelid' ? 0.26 : bodyPlan === 'rotifer' || bodyPlan === 'crustacean' ? 0.14 : 0),
    0.15,
    1.35,
  );
  const safeParasitism = clamp(genome.parasitism ?? ecoDefaults.parasitism, 0, 1);
  const parasiticEfficiency = clamp(
    safeParasitism * (1.25 - 0.55 * clamp((safeBaseSize - 0.7) / 1.4, 0, 1)),
    0,
    1.1,
  );

  const aspectRadiusFactor =
    bodyPlan === 'manta' ||
    bodyPlan === 'echinoderm' ||
    bodyPlan === 'crustacean' ||
    bodyPlan === 'leviathan' ||
    bodyPlan === 'eurypterid'
      ? 0.06
      : 0;
  const boundingRadius = clamp(
    0.58 + 0.38 * safeBaseSize + 0.06 * Math.sqrt(segs.length) + aspectRadiusFactor,
    0.72,
    2.18,
  );
  const maxEnergy =
    92 + safeBaseSize * 30 + armorScore * 22 + reserveScore * 32 + (carnivoreScore > 0 ? 28 : 0);
  const gutCapacity = clamp(
    maxEnergy * (0.28 + 0.26 * gutLength + digestSacScore * 0.08),
    24,
    maxEnergy * 0.65,
  );
  const kleiberUpkeep = 0.092 * Math.pow(Math.max(0.35, mass), 0.75);
  const neuralCost = computeNeuralUpkeep(genome.neuralSpec);
  const neuralUpkeep = neuralCost.neuralUpkeep;
  const hiddenCount = neuralCost.tier1Count + neuralCost.tier2Count;
  const upkeepScale = isPureCarnivore ? 0.58 : isOmnivore ? 0.83 : 1.00;
  const immuneUpkeep =
    clamp(genome.immuneInvestment ?? 0.35, 0, 1) * 0.018 * Math.pow(Math.max(0.35, mass), 0.75);
  const baseUpkeep =
    (kleiberUpkeep + segmentUpkeep * 1.9 + visionUpkeep + neuralUpkeep + immuneUpkeep) *
    safeMetabolicRate *
    upkeepScale;

  let dietKind: DietKind = 'herbivore';
  if (herbivoreScore > 0 && carnivoreScore > 0) {
    dietKind = 'omnivore';
    herbivoreEfficiency *= 0.80;
    carnivoreEfficiency *= 0.82;
  } else if (carnivoreScore > 0 && herbivoreScore === 0) {
    dietKind = 'carnivore';
  }
  if (safeParasitism > 0.30) {
    const parEx = safeParasitism - 0.30;
    herbivoreEfficiency *= 1.0 - 0.38 * parEx;
    carnivoreEfficiency *= 1.0 - 0.30 * parEx;
  }

  const normalizedNiche = normalizeNicheBudget(
    genome.aquaticAdaptation ?? 0.25,
    genome.camouflage ?? 0.25,
    genome.aridTolerance ?? 0.25,
    genome.thermalTolerance ?? 0.25,
  );

  return {
    mass,
    boundingRadius,
    maxEnergy,
    baseUpkeep,
    visionUpkeep,
    totalVisionRange,
    thrustPower,
    turnPower,
    herbivoreEfficiency,
    carnivoreEfficiency,
    smellGain,
    pheromonePower,
    armorFactor,
    glideEfficiency,
    tractionFactor,
    reachBonus,
    stealthBonus,
    energyReserveBonus,
    venomFactor,
    fovAngleRad,
    binocularAcuity,
    peripheralVigilance,
    plantDigestFactor,
    meatDigestFactor,
    armorPenetration,
    filterEfficiency,
    photoAutotrophy,
    biolumPower,
    shockPower,
    anchorGrip,
    dormancyFactor,
    detritusEfficiency,
    parasiticEfficiency,
    gutCapacity,
    upkeepScale,
    bodyPlan,
    locomotionMode,
    niche: classifyNiche({
      ...normalizedNiche,
      detritivory: safeStrategy.detritivory,
      photosynthesis: safeStrategy.photosynthesis,
      bioluminescence: safeStrategy.bioluminescence,
      parasitism: safeParasitism,
    }),
    eyeRays,
    dietKind,
    neuralUpkeep,
    hiddenCount,
    hiddenTier1Count: neuralCost.tier1Count,
    hiddenTier2Count: neuralCost.tier2Count,
    enabledSynapseCount: neuralCost.enabledSynapses,
  };
}

/**
 * Computes organism maximum lifespan (in ticks) via quarter-power metabolic-body allometry
 * plus guild longevity offset and bounded individual variation.
 */
export function computeAllometricMaxAge(
  baseSize: number,
  metabolicRate: number,
  dietKind: DietKind,
  jitter01: number,
): number {
  const safeSize = Math.max(0.5, Number.isFinite(baseSize) ? baseSize : 1.0);
  const safeMeta = Math.max(0.55, Number.isFinite(metabolicRate) ? metabolicRate : 1.0);
  const dietMult = dietKind === 'carnivore' ? 1.12 : dietKind === 'omnivore' ? 1.04 : 0.96;
  const baseSpan = 1650 * Math.pow(safeSize, 0.30) * Math.pow(safeMeta, -0.40) * dietMult;
  const jitter = 0.88 + 0.24 * clamp(Number.isFinite(jitter01) ? jitter01 : 0.5, 0, 1);
  return Math.round(clamp(baseSpan * jitter, 1350, 3200));
}



/**
 * Creates a minimal primordial genome for a founding lineage so body plans,
 * organs, patterns, and 2-tier NEAT brains evolve naturally from simple origins.
 */
export function createStarterGenome(
  rng: SeededRNG,
  lineageId: string,
  genomeId: string,
  baseHue: number,
  tracker: InnovationCounter,
  dietBias: DietKind = 'herbivore',
  preferredBodyPlan?: BodyPlan,
): Genome {
  const bodyPlan = preferredBodyPlan ?? pickPrimordialBodyPlan(rng, dietBias);
  const locomotionMode = defaultLocomotionForBodyPlan(bodyPlan);
  const segments = buildPrimordialSegments(rng, dietBias);

  const isRadial =
    bodyPlan === 'amoeboid' ||
    bodyPlan === 'ciliate' ||
    bodyPlan === 'echinoderm' ||
    bodyPlan === 'medusa' ||
    bodyPlan === 'radiolarian' ||
    bodyPlan === 'crinoid' ||
    bodyPlan === 'comb_jelly';
  const symmetryOrder = isRadial ? 3 : 2;
  const limbCount = 0;
  const bodyAspect = rng.range(0.90, 1.18);
  const appendageLength = rng.range(0.62, 0.85);
  const gaitFrequency = rng.range(0.90, 1.25);
  const patternKind: PatternKind = 'solid';
  const secondaryHueOffset =
    rng.next() < 0.5 ? rng.range(15, 38) : rng.range(-38, -15);

  const gutLength =
    dietBias === 'carnivore'
      ? rng.range(0.36, 0.46)
      : dietBias === 'omnivore'
        ? rng.range(0.44, 0.56)
        : rng.range(0.54, 0.64);
  const dentition =
    dietBias === 'carnivore'
      ? rng.range(0.56, 0.66)
      : dietBias === 'omnivore'
        ? rng.range(0.44, 0.56)
        : rng.range(0.34, 0.44);
  const eyePlacement =
    dietBias === 'carnivore'
      ? rng.range(0.54, 0.64)
      : dietBias === 'omnivore'
        ? rng.range(0.44, 0.56)
        : rng.range(0.36, 0.46);
  const dietPlasticity = rng.range(0.20, 0.38);
  const territoriality = rng.range(0.20, 0.38);
  const packCoordination = rng.range(0.20, 0.38);

  const strat = normalizeStrategyBudget(
    rng.range(0.05, 0.16),
    rng.range(0.05, 0.16),
    rng.range(0.05, 0.16),
    rng.range(0.05, 0.16),
  );

  const niche = normalizeNicheBudget(
    rng.range(0.12, 0.28),
    rng.range(0.12, 0.28),
    rng.range(0.12, 0.28),
    rng.range(0.12, 0.28),
  );

  return {
    id: genomeId,
    lineageId,
    speciesId: lineageId,
    generation: 1,
    hue: wrapHue(baseHue + rng.range(-8, 8)),
    baseSize:
      dietBias === 'carnivore'
        ? rng.range(0.86, 1.04)
        : rng.range(0.76, 0.94),
    metabolicRate: rng.range(0.92, 1.06),
    reproductionThreshold:
      dietBias === 'carnivore'
        ? rng.range(0.65, 0.75)
        : dietBias === 'omnivore'
          ? rng.range(0.60, 0.70)
          : rng.range(0.57, 0.69),
    sexualPreference: rng.range(0.25, 0.65),
    mutationRate: rng.range(0.11, 0.18),
    offspringInvestment:
      dietBias === 'carnivore'
        ? rng.range(0.44, 0.55)
        : dietBias === 'omnivore'
          ? rng.range(0.35, 0.45)
          : rng.range(0.32, 0.44),
    aquaticAdaptation: niche.aquaticAdaptation,
    camouflage: niche.camouflage,
    aridTolerance: niche.aridTolerance,
    thermalTolerance: niche.thermalTolerance,
    sociality: rng.range(0.24, 0.44),
    caution: rng.range(0.24, 0.44),
    exploration: rng.range(0.24, 0.44),
    migrationDrive: rng.range(0.24, 0.44),
    crowdTolerance: rng.range(0.24, 0.44),
    starvationEndurance: rng.range(0.24, 0.44),
    gutLength,
    dentition,
    eyePlacement,
    dietPlasticity,
    territoriality,
    packCoordination,
    detritivory: strat.detritivory,
    photosynthesis: strat.photosynthesis,
    dormancyTolerance: strat.dormancyTolerance,
    bioluminescence: strat.bioluminescence,
    parasitism: rng.range(0.02, 0.18),
    clutchSize:
      dietBias === 'carnivore'
        ? rng.range(1.0, 1.35)
        : dietBias === 'omnivore'
          ? rng.range(1.15, 1.65)
          : rng.range(1.25, 1.85),
    juvenileAgeFrac: rng.range(0.11, 0.17),
    immuneInvestment: rng.range(0.24, 0.48),
    bodyPlan,
    locomotionMode,
    symmetryOrder,
    limbCount,
    bodyAspect,
    appendageLength,
    gaitFrequency,
    patternKind,
    secondaryHueOffset,
    segments,
    neuralSpec: createStarterNeuralNet(rng, tracker, dietBias, bodyPlan),
  };
}

export function cloneGenome(genome: Genome): Genome {
  return {
    ...genome,
    segments: genome.segments.map((s) => ({ ...s })),
    neuralSpec: cloneNeuralNetGene(genome.neuralSpec),
  };
}

function mutateSegments(
  parentSegs: readonly SegmentGene[],
  rng: SeededRNG,
  mutationRate: number,
): SegmentGene[] {
  const segs = parentSegs.map((s) => ({ ...s }));

  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (rng.next() < mutationRate) {
      s.angleOffset = normalizeAngle(s.angleOffset + rng.gaussian(0, 0.22));
    }
    if (rng.next() < mutationRate) {
      s.distance = clamp(s.distance + rng.gaussian(0, 0.08), 0.3, 1.3);
    }
    if (rng.next() < mutationRate) {
      s.radius = clamp(s.radius + rng.gaussian(0, 0.04), 0.16, 0.55);
    }
    if (rng.next() < mutationRate) {
      s.paramA = clamp(s.paramA + rng.gaussian(0, 0.16), 0.4, 1.8);
    }
    if (rng.next() < mutationRate * 0.18) {
      const isMouth = s.type === 'herbivore_mouth' || s.type === 'carnivore_mouth';
      if (isMouth) {
        const sameTypeCount = segs.filter((x) => x.type === s.type).length;
        if (sameTypeCount > 1) {
          s.type = ALL_SEGMENT_TYPES[rng.int(0, ALL_SEGMENT_TYPES.length)];
        } else if (rng.next() < 0.20) {
          s.type = rng.next() < 0.5 ? 'herbivore_mouth' : 'carnivore_mouth';
        }
      } else {
        s.type =
          rng.next() < 0.88
            ? NON_MOUTH_SEGMENT_TYPES[rng.int(0, NON_MOUTH_SEGMENT_TYPES.length)]
            : ALL_SEGMENT_TYPES[rng.int(0, ALL_SEGMENT_TYPES.length)];
      }
    }
  }

  if (segs.length < MAX_SEGMENTS && rng.next() < mutationRate * (segs.length <= 3 ? 0.65 : 0.48)) {
    // Bilateral/homeotic segment duplication preserves body symmetry alongside novel organ budding
    const duplicable = segs.filter(
      (s) =>
        s.type !== 'herbivore_mouth' &&
        s.type !== 'carnivore_mouth' &&
        s.type !== 'thruster',
    );
    if (duplicable.length > 0 && segs.length + 2 <= MAX_SEGMENTS && rng.next() < 0.35) {
      const template = duplicable[rng.int(0, duplicable.length)];
      const mirrorSign = template.angleOffset >= 0 ? -1 : 1;
      const baseAngle =
        Math.abs(template.angleOffset) > 0.18
          ? template.angleOffset
          : mirrorSign * rng.range(0.35, 1.35);
      segs.push(
        makeSegment(
          segs.length,
          template.parentIndex >= 0 ? template.parentIndex : 0,
          template.type,
          normalizeAngle(baseAngle),
          clamp(template.distance + rng.gaussian(0, 0.05), 0.35, 1.2),
          template.radius,
          template.paramA,
          template.paramB,
        ),
        makeSegment(
          segs.length + 1,
          template.parentIndex >= 0 ? template.parentIndex : 0,
          template.type,
          normalizeAngle(-baseAngle),
          clamp(template.distance + rng.gaussian(0, 0.05), 0.35, 1.2),
          template.radius,
          template.paramA,
          template.paramB,
        ),
      );
    } else {
      const newType =
        rng.next() < 0.88
          ? NON_MOUTH_SEGMENT_TYPES[rng.int(0, NON_MOUTH_SEGMENT_TYPES.length)]
          : ALL_SEGMENT_TYPES[rng.int(0, ALL_SEGMENT_TYPES.length)];
      const parentIdx = rng.next() < 0.7 ? -1 : rng.int(0, segs.length);
      segs.push(
        makeSegment(
          segs.length,
          parentIdx,
          newType,
          rng.range(-Math.PI, Math.PI),
          rng.range(0.4, 0.85),
          rng.range(0.18, 0.36),
          rng.range(0.6, 1.35),
          rng.next(),
        ),
      );
    }
  }

  if (segs.length > MIN_SEGMENTS && rng.next() < mutationRate * 0.25) {
    const rmIdx = rng.int(0, segs.length);
    const victim = segs[rmIdx];
    const victimIsMouth =
      victim.type === 'herbivore_mouth' || victim.type === 'carnivore_mouth';
    const isSoleThruster =
      victim.type === 'thruster' &&
      segs.filter((s) => s.type === 'thruster').length <= 1 &&
      segs.length <= 3;
    const hasAnotherMouth =
      !victimIsMouth ||
      segs.filter((s) => s.type === victim.type).length > 1;
    if (hasAnotherMouth && !isSoleThruster) {
      segs.splice(rmIdx, 1);
      for (let i = 0; i < segs.length; i++) {
        segs[i].id = i;
        const p = segs[i].parentIndex;
        if (p === rmIdx) {
          segs[i].parentIndex = -1;
        } else if (p > rmIdx) {
          segs[i].parentIndex = p - 1;
        }
        if (segs[i].parentIndex >= i) {
          segs[i].parentIndex = -1;
        }
      }
    }
  }

  return segs;
}



/**
 * Produces a mutated offspring Genome for asexual reproduction or post-crossover drift.
 */
export function mutateGenome(
  parent: Genome,
  rng: SeededRNG,
  newId: string,
  tracker: InnovationCounter,
  incrementGeneration = true,
): Genome {
  const mRate = parent.mutationRate;
  const nextMutationRate = clamp(
    parent.mutationRate + (rng.next() < 0.3 ? rng.gaussian(0, 0.015) : 0),
    0.05,
    0.25,
  );
  const niche = normalizeNicheBudget(
    parent.aquaticAdaptation + (rng.next() < mRate ? rng.gaussian(0, 0.13) : 0),
    parent.camouflage + (rng.next() < mRate ? rng.gaussian(0, 0.13) : 0),
    parent.aridTolerance + (rng.next() < mRate ? rng.gaussian(0, 0.13) : 0),
    parent.thermalTolerance + (rng.next() < mRate ? rng.gaussian(0, 0.13) : 0),
  );

  let bodyPlan = parent.bodyPlan;
  let locomotionMode = parent.locomotionMode;
  if (rng.next() < mRate * 0.10) {
    bodyPlan = chooseDivergentBodyPlan(parent.bodyPlan, classifyNiche(niche), rng);
    locomotionMode = defaultLocomotionForBodyPlan(bodyPlan);
  } else if (rng.next() < mRate * 0.04) {
    locomotionMode = ALL_LOCOMOTION_MODES[rng.int(0, ALL_LOCOMOTION_MODES.length)];
  }
  const strat = normalizeStrategyBudget(
    parent.detritivory + (rng.next() < mRate ? rng.gaussian(0, 0.10) : 0),
    parent.photosynthesis + (rng.next() < mRate ? rng.gaussian(0, 0.10) : 0),
    parent.dormancyTolerance + (rng.next() < mRate ? rng.gaussian(0, 0.10) : 0),
    parent.bioluminescence + (rng.next() < mRate ? rng.gaussian(0, 0.10) : 0),
  );

  let symmetryOrder = parent.symmetryOrder;
  if (
    (bodyPlan === 'echinoderm' ||
      bodyPlan === 'medusa' ||
      bodyPlan === 'amoeboid' ||
      bodyPlan === 'ciliate' ||
      bodyPlan === 'radiolarian' ||
      bodyPlan === 'crinoid' ||
      bodyPlan === 'comb_jelly') &&
    rng.next() < mRate * 0.25
  ) {
    symmetryOrder = Math.round(clamp(symmetryOrder + (rng.next() < 0.5 ? 1 : -1), 3, 7));
  } else if (
    bodyPlan === 'serpent' ||
    bodyPlan === 'arthropod' ||
    bodyPlan === 'manta' ||
    bodyPlan === 'cephalopod' ||
    bodyPlan === 'crustacean' ||
    bodyPlan === 'siphonophore' ||
    bodyPlan === 'trilobite' ||
    bodyPlan === 'nautilus' ||
    bodyPlan === 'leviathan' ||
    bodyPlan === 'rotifer' ||
    bodyPlan === 'salp' ||
    bodyPlan === 'annelid' ||
    bodyPlan === 'eurypterid'
  ) {
    symmetryOrder = 2;
  }

  const limbCount =
    rng.next() < mRate * 0.36
      ? parent.limbCount === 0
        ? (rng.next() < 0.75 ? 1 : 0)
        : Math.round(clamp(parent.limbCount + (rng.next() < 0.5 ? 1 : -1), 0, 8))
      : parent.limbCount;

  const patternKind =
    rng.next() < mRate * 0.25
      ? ALL_PATTERN_KINDS[rng.int(0, ALL_PATTERN_KINDS.length)]
      : parent.patternKind;

  return {
    id: newId,
    lineageId: parent.lineageId,
    speciesId: parent.speciesId,
    generation: incrementGeneration ? parent.generation + 1 : parent.generation,
    hue: wrapHue(parent.hue + rng.gaussian(0, 6.5)),
    baseSize: clamp(
      parent.baseSize + (rng.next() < mRate ? rng.gaussian(0, 0.08) : 0),
      0.65,
      1.85,
    ),
    metabolicRate: clamp(
      parent.metabolicRate + (rng.next() < mRate ? rng.gaussian(0, 0.05) : 0),
      0.75,
      1.35,
    ),
    reproductionThreshold: clamp(
      parent.reproductionThreshold + (rng.next() < mRate ? rng.gaussian(0, 0.03) : 0),
      0.56,
      0.86,
    ),
    sexualPreference: clamp(
      parent.sexualPreference + (rng.next() < mRate ? rng.gaussian(0, 0.05) : 0),
      0.08,
      0.92,
    ),
    mutationRate: nextMutationRate,
    offspringInvestment: clamp(
      parent.offspringInvestment + (rng.next() < mRate ? rng.gaussian(0, 0.04) : 0),
      0.24,
      0.58,
    ),
    aquaticAdaptation: niche.aquaticAdaptation,
    camouflage: niche.camouflage,
    aridTolerance: niche.aridTolerance,
    thermalTolerance: niche.thermalTolerance,
    sociality: clamp(parent.sociality + (rng.next() < mRate ? rng.gaussian(0, 0.08) : 0), 0, 1),
    caution: clamp(parent.caution + (rng.next() < mRate ? rng.gaussian(0, 0.08) : 0), 0, 1),
    exploration: clamp(parent.exploration + (rng.next() < mRate ? rng.gaussian(0, 0.08) : 0), 0, 1),
    migrationDrive: clamp(parent.migrationDrive + (rng.next() < mRate ? rng.gaussian(0, 0.08) : 0), 0, 1),
    crowdTolerance: clamp(parent.crowdTolerance + (rng.next() < mRate ? rng.gaussian(0, 0.08) : 0), 0, 1),
    starvationEndurance: clamp(
      parent.starvationEndurance + (rng.next() < mRate ? rng.gaussian(0, 0.08) : 0),
      0,
      1,
    ),
    gutLength: clamp(parent.gutLength + (rng.next() < mRate ? rng.gaussian(0, 0.06) : 0), 0, 1),
    dentition: clamp(parent.dentition + (rng.next() < mRate ? rng.gaussian(0, 0.06) : 0), 0, 1),
    eyePlacement: clamp(
      parent.eyePlacement + (rng.next() < mRate ? rng.gaussian(0, 0.06) : 0),
      0,
      1,
    ),
    dietPlasticity: clamp(
      parent.dietPlasticity + (rng.next() < mRate ? rng.gaussian(0, 0.07) : 0),
      0,
      1,
    ),
    territoriality: clamp(
      parent.territoriality + (rng.next() < mRate ? rng.gaussian(0, 0.07) : 0),
      0,
      1,
    ),
    packCoordination: clamp(
      parent.packCoordination + (rng.next() < mRate ? rng.gaussian(0, 0.07) : 0),
      0,
      1,
    ),
    clutchSize: clamp(
      parent.clutchSize + (rng.next() < mRate ? rng.gaussian(0, 0.14) : 0),
      1.0,
      3.0,
    ),
    juvenileAgeFrac: clamp(
      parent.juvenileAgeFrac + (rng.next() < mRate ? rng.gaussian(0, 0.012) : 0),
      0.10,
      0.22,
    ),
    immuneInvestment: clamp(
      parent.immuneInvestment + (rng.next() < mRate ? rng.gaussian(0, 0.07) : 0),
      0,
      1,
    ),
    detritivory: strat.detritivory,
    photosynthesis: strat.photosynthesis,
    dormancyTolerance: strat.dormancyTolerance,
    bioluminescence: strat.bioluminescence,
    parasitism: clamp(
      (parent.parasitism ?? 0.08) + (rng.next() < mRate ? rng.gaussian(0, 0.07) : 0),
      0,
      1,
    ),
    bodyPlan,
    locomotionMode,
    symmetryOrder,
    limbCount,
    bodyAspect: clamp(
      parent.bodyAspect + (rng.next() < mRate ? rng.gaussian(0, 0.09) : 0),
      0.45,
      2.4,
    ),
    appendageLength: clamp(
      parent.appendageLength + (rng.next() < mRate ? rng.gaussian(0, 0.08) : 0),
      0.4,
      1.8,
    ),
    gaitFrequency: clamp(
      parent.gaitFrequency + (rng.next() < mRate ? rng.gaussian(0, 0.09) : 0),
      0.5,
      2.2,
    ),
    patternKind,
    secondaryHueOffset: clamp(
      parent.secondaryHueOffset + (rng.next() < mRate ? rng.gaussian(0, 14) : 0),
      -180,
      180,
    ),
    segments: mutateSegments(parent.segments, rng, mRate),
    neuralSpec: mutateNeuralNet(parent.neuralSpec, rng, mRate, tracker),
  };
}

function blxBlend(
  a: number,
  b: number,
  rng: SeededRNG,
  min: number,
  max: number,
  alpha = 0.25,
): number {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const pad = (hi - lo) * alpha;
  return clamp(rng.range(lo - pad, hi + pad), min, max);
}

/**
 * Recombines two parent Genomes (sexual reproduction) with SegmentType-aligned segment pairing,
 * BLX-alpha continuous trait blending, and mild child variation.
 */
export function crossoverGenome(
  parentA: Genome,
  parentB: Genome,
  rng: SeededRNG,
  newId: string,
  tracker: InnovationCounter,
  fitnessEqual = false,
): Genome {
  const targetSegCount = clamp(
    Math.round((parentA.segments.length + parentB.segments.length) * 0.5),
    MIN_SEGMENTS,
    MAX_SEGMENTS,
  );
  // Match homologous SegmentType pairs across parents before filling excess structural slots
  const pairedFromB = new Set<number>();
  const matchedPool: SegmentGene[] = [];
  for (let i = 0; i < parentA.segments.length; i++) {
    const sA = parentA.segments[i];
    let bestB = -1;
    let bestDelta = Infinity;
    for (let j = 0; j < parentB.segments.length; j++) {
      if (pairedFromB.has(j) || parentB.segments[j].type !== sA.type) continue;
      const delta = Math.abs(parentB.segments[j].angleOffset - sA.angleOffset);
      if (delta < bestDelta) {
        bestDelta = delta;
        bestB = j;
      }
    }
    if (bestB >= 0) {
      pairedFromB.add(bestB);
      const sB = parentB.segments[bestB];
      matchedPool.push(rng.next() < 0.5 ? sA : sB);
    } else if (rng.next() < 0.65) {
      matchedPool.push(sA);
    }
  }
  for (let j = 0; j < parentB.segments.length && matchedPool.length < targetSegCount; j++) {
    if (!pairedFromB.has(j) && rng.next() < 0.55) {
      matchedPool.push(parentB.segments[j]);
    }
  }
  const segs: SegmentGene[] = [];
  for (let i = 0; i < targetSegCount; i++) {
    const src = matchedPool[i] ?? parentA.segments[i] ?? parentB.segments[i];
    if (src) {
      segs.push({
        ...src,
        id: i,
        parentIndex: src.parentIndex >= -1 && src.parentIndex < i ? src.parentIndex : -1,
      });
    }
  }

  const pickA = rng.next() < 0.65;
  const bodyDonor = pickA ? parentA : parentB;
  const bothHaveHerb =
    parentA.segments.some((s) => s.type === 'herbivore_mouth') &&
    parentB.segments.some((s) => s.type === 'herbivore_mouth');
  const bothHaveCarn =
    parentA.segments.some((s) => s.type === 'carnivore_mouth') &&
    parentB.segments.some((s) => s.type === 'carnivore_mouth');
  const hasMouth = segs.some(
    (s) => s.type === 'herbivore_mouth' || s.type === 'carnivore_mouth',
  );
  if (!hasMouth && segs.length > 0) {
    const donorMouth =
      bodyDonor.segments.find(
        (s) => s.type === 'herbivore_mouth' || s.type === 'carnivore_mouth',
      ) ?? bodyDonor.segments[0];
    if (donorMouth) {
      const replaceIdx = Math.min(1, segs.length - 1);
      segs[replaceIdx] = {
        ...donorMouth,
        id: replaceIdx,
        parentIndex: donorMouth.parentIndex >= -1 && donorMouth.parentIndex < replaceIdx
          ? donorMouth.parentIndex
          : -1,
      };
    }
  }
  const ensureMouthType = (mouthType: 'herbivore_mouth' | 'carnivore_mouth') => {
    if (segs.some((s) => s.type === mouthType) || segs.length === 0) return;
    const donorMouth =
      bodyDonor.segments.find((s) => s.type === mouthType) ??
      parentA.segments.find((s) => s.type === mouthType) ??
      parentB.segments.find((s) => s.type === mouthType);
    if (!donorMouth) return;
    let replaceIdx = segs.findIndex(
      (s) => s.type !== 'herbivore_mouth' && s.type !== 'carnivore_mouth',
    );
    if (replaceIdx < 0) replaceIdx = segs.length - 1;
    segs[replaceIdx] = {
      ...donorMouth,
      id: replaceIdx,
      parentIndex:
        donorMouth.parentIndex >= -1 && donorMouth.parentIndex < replaceIdx
          ? donorMouth.parentIndex
          : -1,
    };
  };
  if (bothHaveHerb && bothHaveCarn) {
    ensureMouthType('herbivore_mouth');
    ensureMouthType('carnivore_mouth');
  } else if (bothHaveCarn && !parentA.segments.some((s) => s.type === 'herbivore_mouth') && !parentB.segments.some((s) => s.type === 'herbivore_mouth')) {
    ensureMouthType('carnivore_mouth');
  }

  const niche = normalizeNicheBudget(
    blxBlend(parentA.aquaticAdaptation, parentB.aquaticAdaptation, rng, 0.02, 0.95),
    blxBlend(parentA.camouflage, parentB.camouflage, rng, 0.02, 0.95),
    blxBlend(parentA.aridTolerance, parentB.aridTolerance, rng, 0.02, 0.95),
    blxBlend(parentA.thermalTolerance, parentB.thermalTolerance, rng, 0.02, 0.95),
  );
  const strat = normalizeStrategyBudget(
    blxBlend(parentA.detritivory, parentB.detritivory, rng, 0, 1),
    blxBlend(parentA.photosynthesis, parentB.photosynthesis, rng, 0, 1),
    blxBlend(parentA.dormancyTolerance, parentB.dormancyTolerance, rng, 0, 1),
    blxBlend(parentA.bioluminescence, parentB.bioluminescence, rng, 0, 1),
  );
  const combined: Genome = {
    id: newId,
    lineageId: bodyDonor.lineageId,
    speciesId: bodyDonor.speciesId,
    generation: Math.max(parentA.generation, parentB.generation) + 1,
    hue: circularMeanHue(parentA.hue, parentB.hue),
    baseSize: blxBlend(parentA.baseSize, parentB.baseSize, rng, 0.65, 1.85),
    metabolicRate: blxBlend(parentA.metabolicRate, parentB.metabolicRate, rng, 0.75, 1.35),
    reproductionThreshold: blxBlend(
      parentA.reproductionThreshold,
      parentB.reproductionThreshold,
      rng,
      0.56,
      0.86,
    ),
    sexualPreference: blxBlend(parentA.sexualPreference, parentB.sexualPreference, rng, 0.08, 0.92),
    mutationRate: blxBlend(parentA.mutationRate, parentB.mutationRate, rng, 0.05, 0.25),
    offspringInvestment: blxBlend(
      parentA.offspringInvestment,
      parentB.offspringInvestment,
      rng,
      0.24,
      0.58,
    ),
    aquaticAdaptation: niche.aquaticAdaptation,
    camouflage: niche.camouflage,
    aridTolerance: niche.aridTolerance,
    thermalTolerance: niche.thermalTolerance,
    sociality: blxBlend(parentA.sociality, parentB.sociality, rng, 0, 1),
    caution: blxBlend(parentA.caution, parentB.caution, rng, 0, 1),
    exploration: blxBlend(parentA.exploration, parentB.exploration, rng, 0, 1),
    migrationDrive: blxBlend(parentA.migrationDrive, parentB.migrationDrive, rng, 0, 1),
    crowdTolerance: blxBlend(parentA.crowdTolerance, parentB.crowdTolerance, rng, 0, 1),
    starvationEndurance: blxBlend(parentA.starvationEndurance, parentB.starvationEndurance, rng, 0, 1),
    gutLength: blxBlend(parentA.gutLength, parentB.gutLength, rng, 0, 1),
    dentition: blxBlend(parentA.dentition, parentB.dentition, rng, 0, 1),
    eyePlacement: blxBlend(parentA.eyePlacement, parentB.eyePlacement, rng, 0, 1),
    dietPlasticity: blxBlend(parentA.dietPlasticity, parentB.dietPlasticity, rng, 0, 1),
    territoriality: blxBlend(parentA.territoriality, parentB.territoriality, rng, 0, 1),
    packCoordination: blxBlend(parentA.packCoordination, parentB.packCoordination, rng, 0, 1),
    clutchSize: blxBlend(parentA.clutchSize, parentB.clutchSize, rng, 1.0, 3.0),
    juvenileAgeFrac: blxBlend(parentA.juvenileAgeFrac, parentB.juvenileAgeFrac, rng, 0.10, 0.22),
    immuneInvestment: blxBlend(parentA.immuneInvestment, parentB.immuneInvestment, rng, 0, 1),
    detritivory: strat.detritivory,
    photosynthesis: strat.photosynthesis,
    dormancyTolerance: strat.dormancyTolerance,
    bioluminescence: strat.bioluminescence,
    parasitism: blxBlend(parentA.parasitism ?? 0.08, parentB.parasitism ?? 0.08, rng, 0, 1),
    bodyPlan: bodyDonor.bodyPlan,
    locomotionMode: bodyDonor.locomotionMode,
    symmetryOrder: Math.round((parentA.symmetryOrder + parentB.symmetryOrder) * 0.5),
    limbCount: Math.round((parentA.limbCount + parentB.limbCount) * 0.5),
    bodyAspect: blxBlend(parentA.bodyAspect, parentB.bodyAspect, rng, 0.45, 2.4),
    appendageLength: blxBlend(parentA.appendageLength, parentB.appendageLength, rng, 0.4, 1.8),
    gaitFrequency: blxBlend(parentA.gaitFrequency, parentB.gaitFrequency, rng, 0.5, 2.2),
    patternKind: rng.next() < 0.6 ? parentA.patternKind : parentB.patternKind,
    secondaryHueOffset: blxBlend(
      parentA.secondaryHueOffset,
      parentB.secondaryHueOffset,
      rng,
      -180,
      180,
    ),
    segments: segs,
    neuralSpec: crossoverNeuralNet(parentA.neuralSpec, parentB.neuralSpec, rng, fitnessEqual),
  };

  return mutateGenome(combined, rng, newId, tracker, false);
}
