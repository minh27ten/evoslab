import {
  clamp,
  hashString32,
  normalizeAngle,
  wrapHue,
} from './mathUtils.ts';
import type { SeededRNG } from './prng.ts';
import { type InnovationCounter, mutateNeuralNet } from './NeuralNet.ts';
import type {
  BodyPlan,
  DietKind,
  Genome,
  LocomotionMode,
  NicheSpecialization,
  PatternKind,
  SegmentGene,
  SegmentType,
} from './types.ts';

export const MIN_SEGMENTS = 2;
export const MAX_SEGMENTS = 12;
export const NICHE_BUDGET_MAX = 1.65;
export const STRATEGY_BUDGET_MAX = 2.0;

export const PRIMORDIAL_BODY_PLANS: readonly BodyPlan[] = [
  'amoeboid',
  'ciliate',
  'serpent',
];

export const ALL_BODY_PLANS: readonly BodyPlan[] = [
  'serpent',
  'arthropod',
  'medusa',
  'manta',
  'echinoderm',
  'amoeboid',
  'cephalopod',
  'crustacean',
  'ciliate',
  'siphonophore',
  'trilobite',
  'nautilus',
  'radiolarian',
  'leviathan',
  'rotifer',
  'salp',
  'annelid',
  'crinoid',
  'eurypterid',
  'comb_jelly',
];

export const ALL_LOCOMOTION_MODES: readonly LocomotionMode[] = [
  'undulate',
  'crawl_stride',
  'jet_pulse',
  'wing_glide',
  'radial_spin',
  'pseudopod',
  'cilia_glide',
  'drift_sail',
  'peristaltic_crawl',
  'hydro_hop',
  'anchor_tether',
  'pulse_beat',
];

export const ALL_PATTERN_KINDS: readonly PatternKind[] = [
  'solid',
  'striped',
  'spotted',
  'banded',
  'veined',
  'crystalline',
  'biolum_rings',
  'mosaic',
  'reticulated',
  'iridescent',
  'chevron',
  'ocelli',
  'countershaded',
  'fractal_spots',
];

export const ALL_SEGMENT_TYPES: readonly SegmentType[] = [
  'thruster',
  'herbivore_mouth',
  'carnivore_mouth',
  'eye_ray',
  'olfactory',
  'pheromone_gland',
  'armor_storage',
  'fin_wing',
  'limb_leg',
  'tentacle_cilia',
  'fat_vacuole',
  'toxin_gland',
  'digestive_sac',
  'venom_fang',
  'filter_fan',
  'photo_lobe',
  'biolum_lure',
  'chitin_plate',
  'electro_organ',
  'anchor_sucker',
];

export const NON_MOUTH_SEGMENT_TYPES: readonly SegmentType[] = ALL_SEGMENT_TYPES.filter(
  (t) => t !== 'herbivore_mouth' && t !== 'carnivore_mouth',
);

export const VALID_BODY_PLANS: ReadonlySet<string> = new Set<string>(ALL_BODY_PLANS);
export const VALID_LOCOMOTION_MODES: ReadonlySet<string> = new Set<string>(ALL_LOCOMOTION_MODES);
export const VALID_PATTERN_KINDS: ReadonlySet<string> = new Set<string>(ALL_PATTERN_KINDS);
export const VALID_SEGMENT_TYPES: ReadonlySet<string> = new Set<string>(ALL_SEGMENT_TYPES);

export function defaultLocomotionForBodyPlan(plan: BodyPlan): LocomotionMode {
  switch (plan) {
    case 'serpent':
    case 'leviathan':
      return 'undulate';
    case 'arthropod':
    case 'crustacean':
    case 'trilobite':
      return 'crawl_stride';
    case 'medusa':
    case 'cephalopod':
    case 'nautilus':
      return 'jet_pulse';
    case 'manta':
      return 'wing_glide';
    case 'echinoderm':
    case 'radiolarian':
      return 'radial_spin';
    case 'amoeboid':
      return 'pseudopod';
    case 'ciliate':
    case 'rotifer':
      return 'cilia_glide';
    case 'siphonophore':
      return 'drift_sail';
    case 'salp':
    case 'comb_jelly':
      return 'pulse_beat';
    case 'annelid':
      return 'peristaltic_crawl';
    case 'crinoid':
      return 'anchor_tether';
    case 'eurypterid':
      return 'hydro_hop';
  }
}

export function inferDietKindFromSegments(segments: readonly SegmentGene[]): DietKind {
  let hasHerb = false;
  let hasCarn = false;
  for (let i = 0; i < segments.length; i++) {
    const t = segments[i].type;
    if (t === 'herbivore_mouth') hasHerb = true;
    else if (t === 'carnivore_mouth') hasCarn = true;
  }
  if (hasHerb && hasCarn) return 'omnivore';
  if (hasCarn) return 'carnivore';
  return 'herbivore';
}

export function deriveEcologicalGeneDefaults(
  dietKind: DietKind,
  bodyPlan?: BodyPlan,
): {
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
} {
  const detritivory =
    bodyPlan === 'annelid'
      ? 0.72
      : bodyPlan === 'rotifer' || bodyPlan === 'crustacean' || bodyPlan === 'trilobite'
        ? 0.52
        : dietKind === 'omnivore'
          ? 0.54
          : dietKind === 'carnivore'
            ? 0.36
            : 0.22;
  const photosynthesis =
    bodyPlan === 'salp'
      ? 0.74
      : bodyPlan === 'crinoid' || bodyPlan === 'radiolarian'
        ? 0.58
        : bodyPlan === 'medusa' || bodyPlan === 'rotifer'
          ? 0.42
          : dietKind === 'carnivore'
            ? 0.08
            : 0.26;
  const dormancyTolerance =
    bodyPlan === 'rotifer'
      ? 0.76
      : bodyPlan === 'crinoid' || bodyPlan === 'trilobite' || bodyPlan === 'nautilus'
        ? 0.58
        : bodyPlan === 'amoeboid' || bodyPlan === 'ciliate'
          ? 0.52
          : 0.28;
  const bioluminescence =
    bodyPlan === 'comb_jelly'
      ? 0.80
      : bodyPlan === 'siphonophore' || bodyPlan === 'medusa'
        ? 0.62
        : bodyPlan === 'cephalopod' || bodyPlan === 'salp'
          ? 0.48
          : 0.20;
  const parasitism =
    bodyPlan === 'annelid' || bodyPlan === 'rotifer' || bodyPlan === 'amoeboid'
      ? 0.14
      : dietKind === 'omnivore'
        ? 0.10
        : dietKind === 'carnivore'
          ? 0.06
          : 0.08;

  if (dietKind === 'carnivore') {
    const isPackPlan =
      bodyPlan === 'serpent' ||
      bodyPlan === 'leviathan' ||
      bodyPlan === 'arthropod' ||
      bodyPlan === 'eurypterid';
    return {
      gutLength: 0.24,
      dentition: 0.84,
      eyePlacement: 0.84,
      dietPlasticity: 0.22,
      territoriality: 0.68,
      packCoordination: isPackPlan ? 0.62 : 0.34,
      detritivory,
      photosynthesis,
      dormancyTolerance,
      bioluminescence,
      parasitism,
    };
  }
  if (dietKind === 'omnivore') {
    return {
      gutLength: 0.50,
      dentition: 0.50,
      eyePlacement: 0.50,
      dietPlasticity: 0.78,
      territoriality: 0.36,
      packCoordination: 0.45,
      detritivory,
      photosynthesis,
      dormancyTolerance,
      bioluminescence,
      parasitism,
    };
  }
  return {
    gutLength: 0.78,
    dentition: 0.16,
    eyePlacement: 0.16,
    dietPlasticity: 0.18,
    territoriality: 0.16,
    packCoordination: 0.68,
    detritivory,
    photosynthesis,
    dormancyTolerance,
    bioluminescence,
    parasitism,
  };
}

export function deriveMorphologyDefaults(
  raw: Pick<Genome, 'lineageId' | 'segments' | 'aquaticAdaptation' | 'camouflage' | 'aridTolerance'>,
): {
  bodyPlan: BodyPlan;
  locomotionMode: LocomotionMode;
  symmetryOrder: number;
  limbCount: number;
  bodyAspect: number;
  appendageLength: number;
  gaitFrequency: number;
  patternKind: PatternKind;
  secondaryHueOffset: number;
} {
  const h = hashString32(raw.lineageId || 'L1');
  let hasWing = false;
  let hasLeg = false;
  let hasTentacle = false;
  let hasToxin = false;
  let armorCount = 0;
  for (let i = 0; i < raw.segments.length; i++) {
    const t = raw.segments[i].type;
    if (t === 'fin_wing') hasWing = true;
    else if (t === 'limb_leg') hasLeg = true;
    else if (t === 'tentacle_cilia') hasTentacle = true;
    else if (t === 'toxin_gland') hasToxin = true;
    else if (t === 'armor_storage') armorCount++;
  }

  let bodyPlan: BodyPlan = ALL_BODY_PLANS[h % ALL_BODY_PLANS.length];
  if (hasWing) bodyPlan = 'manta';
  else if (hasLeg && armorCount >= 2) bodyPlan = 'crustacean';
  else if (hasLeg) bodyPlan = 'arthropod';
  else if (hasToxin && hasTentacle) bodyPlan = (h % 2 === 0 ? 'siphonophore' : 'cephalopod');
  else if (hasTentacle && armorCount >= 1) bodyPlan = 'echinoderm';
  else if (hasTentacle) bodyPlan = (h % 2 === 0 ? 'medusa' : 'amoeboid');

  const symmetryOrder =
    bodyPlan === 'echinoderm' || bodyPlan === 'radiolarian'
      ? 4 + (h % 4)
      : bodyPlan === 'medusa'
        ? 4 + (h % 3)
        : bodyPlan === 'amoeboid' || bodyPlan === 'ciliate'
          ? 3 + (h % 4)
          : 2;

  const limbCount =
    bodyPlan === 'arthropod' || bodyPlan === 'crustacean' || bodyPlan === 'trilobite'
      ? 2 + (h % 4)
      : bodyPlan === 'medusa' || bodyPlan === 'cephalopod' || bodyPlan === 'nautilus'
        ? 4 + (h % 4)
        : bodyPlan === 'manta'
          ? 2
          : bodyPlan === 'serpent' || bodyPlan === 'siphonophore' || bodyPlan === 'leviathan'
            ? (h % 3)
            : bodyPlan === 'amoeboid' || bodyPlan === 'ciliate'
              ? 3 + (h % 3)
              : 0;

  const bodyAspect =
    bodyPlan === 'serpent'
      ? 1.75
      : bodyPlan === 'leviathan'
        ? 1.95
        : bodyPlan === 'siphonophore'
          ? 2.05
          : bodyPlan === 'cephalopod'
            ? 1.48
            : bodyPlan === 'manta'
              ? 0.68
              : bodyPlan === 'medusa'
                ? 0.80
                : bodyPlan === 'nautilus'
                  ? 1.05
                  : bodyPlan === 'arthropod' || bodyPlan === 'crustacean' || bodyPlan === 'trilobite'
                    ? 1.28
                    : bodyPlan === 'ciliate'
                      ? 1.32
                      : 1.0;

  const patIdx = (h >>> 4) % ALL_PATTERN_KINDS.length;
  const sign = (h & 8) === 0 ? 1 : -1;
  const secondaryHueOffset = sign * (35 + ((h >>> 8) % 115));

  return {
    bodyPlan,
    locomotionMode: defaultLocomotionForBodyPlan(bodyPlan),
    symmetryOrder,
    limbCount,
    bodyAspect,
    appendageLength: 1.0,
    gaitFrequency:
      bodyPlan === 'serpent' ||
      bodyPlan === 'arthropod' ||
      bodyPlan === 'crustacean' ||
      bodyPlan === 'trilobite'
        ? 1.35
        : bodyPlan === 'ciliate'
          ? 1.55
          : bodyPlan === 'leviathan'
            ? 1.05
            : 0.95,
    patternKind: ALL_PATTERN_KINDS[patIdx],
    secondaryHueOffset,
  };
}

/**
 * Enforces an evolutionary allocation budget across 4 habitat niche traits
 * so organisms must specialize rather than maxing every terrain advantage.
 */
export function normalizeNicheBudget(
  aquatic: number,
  camouflage: number,
  arid: number,
  thermal = 0.25,
): {
  aquaticAdaptation: number;
  camouflage: number;
  aridTolerance: number;
  thermalTolerance: number;
} {
  let a = clamp(aquatic, 0, 1);
  let c = clamp(camouflage, 0, 1);
  let r = clamp(arid, 0, 1);
  let th = clamp(thermal, 0, 1);
  const sum = a + c + r + th;
  if (sum > NICHE_BUDGET_MAX && sum > 1e-6) {
    const scale = NICHE_BUDGET_MAX / sum;
    a *= scale;
    c *= scale;
    r *= scale;
    th *= scale;
  }
  return {
    aquaticAdaptation: a,
    camouflage: c,
    aridTolerance: r,
    thermalTolerance: th,
  };
}

export function normalizeStrategyBudget(
  detritivory = 0.28,
  photosynthesis = 0.24,
  dormancyTolerance = 0.28,
  bioluminescence = 0.20,
): {
  detritivory: number;
  photosynthesis: number;
  dormancyTolerance: number;
  bioluminescence: number;
} {
  let d = clamp(detritivory, 0, 1);
  let p = clamp(photosynthesis, 0, 1);
  let r = clamp(dormancyTolerance, 0, 1);
  let b = clamp(bioluminescence, 0, 1);
  const sum = d + p + r + b;
  if (sum > STRATEGY_BUDGET_MAX && sum > 1e-6) {
    const scale = STRATEGY_BUDGET_MAX / sum;
    d *= scale;
    p *= scale;
    r *= scale;
    b *= scale;
  }
  return {
    detritivory: d,
    photosynthesis: p,
    dormancyTolerance: r,
    bioluminescence: b,
  };
}

export function classifyNiche(
  g: Pick<Genome, 'aquaticAdaptation' | 'camouflage' | 'aridTolerance'> & {
    thermalTolerance?: number;
    detritivory?: number;
    photosynthesis?: number;
    bioluminescence?: number;
    parasitism?: number;
  },
): NicheSpecialization {
  const traits: Array<{ key: NicheSpecialization; val: number }> = [
    { key: 'aquatic', val: clamp(g.aquaticAdaptation, 0, 1) },
    { key: 'stealth', val: clamp(g.camouflage, 0, 1) },
    { key: 'arid', val: clamp(g.aridTolerance, 0, 1) },
    { key: 'thermal', val: clamp(g.thermalTolerance ?? 0.25, 0, 1) },
  ];
  traits.sort((x, y) => y.val - x.val);
  if (traits[0].val >= 0.52 && traits[0].val - traits[1].val >= 0.14) {
    return traits[0].key;
  }
  const stratTraits: Array<{ key: NicheSpecialization; val: number }> = [
    { key: 'luminescent', val: clamp(g.bioluminescence ?? 0.2, 0, 1) },
    { key: 'symbiotic', val: clamp(g.photosynthesis ?? 0.24, 0, 1) },
    { key: 'detritivore', val: clamp(g.detritivory ?? 0.28, 0, 1) },
    { key: 'parasitic', val: clamp(g.parasitism ?? 0.08, 0, 1) },
  ];
  stratTraits.sort((x, y) => y.val - x.val);
  if (stratTraits[0].val >= 0.60 && stratTraits[0].val - stratTraits[1].val >= 0.10) {
    return stratTraits[0].key;
  }
  if (traits[0].val >= 0.48 && traits[0].val - traits[1].val >= 0.12) {
    return traits[0].key;
  }
  return 'generalist';
}

export function makeSegment(
  id: number,
  parentIndex: number,
  type: SegmentType,
  angleOffset: number,
  distance: number,
  radius: number,
  paramA: number,
  paramB: number,
): SegmentGene {
  return {
    id,
    parentIndex,
    type,
    angleOffset: normalizeAngle(angleOffset),
    distance: clamp(distance, 0.3, 1.3),
    radius: clamp(radius, 0.16, 0.55),
    paramA: clamp(paramA, 0.4, 1.8),
    paramB: clamp(paramB, 0, 1),
  };
}

export function pickPrimordialBodyPlan(rng: SeededRNG, _dietBias: DietKind): BodyPlan {
  return PRIMORDIAL_BODY_PLANS[rng.int(0, PRIMORDIAL_BODY_PLANS.length)];
}

export function buildPrimordialSegments(rng: SeededRNG, dietBias: DietKind): SegmentGene[] {
  const segments: SegmentGene[] = [];
  if (dietBias === 'omnivore') {
    segments.push(
      makeSegment(0, -1, 'herbivore_mouth', -0.22, 0.56, 0.24, rng.range(0.85, 1.15), 0),
      makeSegment(1, -1, 'carnivore_mouth', 0.22, 0.56, 0.24, rng.range(0.85, 1.15), 0),
    );
  } else {
    const mouthType: SegmentType = dietBias === 'carnivore' ? 'carnivore_mouth' : 'herbivore_mouth';
    segments.push(
      makeSegment(0, -1, mouthType, 0, 0.56, 0.26, rng.range(0.85, 1.20), 0),
    );
  }
  segments.push(
    makeSegment(segments.length, -1, 'thruster', Math.PI, 0.58, 0.26, rng.range(0.85, 1.15), 0),
    makeSegment(
      segments.length + 1,
      -1,
      'eye_ray',
      rng.range(-0.08, 0.08),
      0.56,
      0.20,
      dietBias === 'carnivore'
        ? rng.range(0.82, 1.08)
        : dietBias === 'omnivore'
          ? rng.range(0.75, 0.98)
          : rng.range(0.68, 0.92),
      0,
    ),
  );
  return segments;
}

export function pickStarterBodyPlan(rng: SeededRNG, dietBias: DietKind): BodyPlan {
  if (dietBias === 'carnivore') {
    const pool: readonly BodyPlan[] = [
      'serpent',
      'leviathan',
      'eurypterid',
      'comb_jelly',
      'cephalopod',
      'nautilus',
      'arthropod',
      'crustacean',
      'manta',
      'medusa',
      'siphonophore',
      'amoeboid',
      'echinoderm',
      'ciliate',
      'trilobite',
      'radiolarian',
    ];
    return pool[rng.int(0, pool.length)];
  }
  return ALL_BODY_PLANS[rng.int(0, ALL_BODY_PLANS.length)];
}

export function buildPlanSegments(
  rng: SeededRNG,
  dietBias: DietKind,
  bodyPlan: BodyPlan,
): SegmentGene[] {
  const segments: SegmentGene[] = [];
  const mouthType: SegmentType = dietBias === 'carnivore' ? 'carnivore_mouth' : 'herbivore_mouth';

  if (dietBias === 'omnivore') {
    segments.push(
      makeSegment(0, -1, 'herbivore_mouth', -0.22, rng.range(0.54, 0.76), rng.range(0.22, 0.34), rng.range(0.85, 1.25), 0),
      makeSegment(1, -1, 'carnivore_mouth', 0.22, rng.range(0.54, 0.76), rng.range(0.22, 0.34), rng.range(0.85, 1.25), 0),
    );
  } else {
    segments.push(
      makeSegment(
        0,
        -1,
        mouthType,
        0,
        rng.range(0.55, 0.8),
        rng.range(0.24, 0.38),
        dietBias === 'carnivore' ? rng.range(1.05, 1.5) : rng.range(0.9, 1.35),
        0,
      ),
    );
  }

  // Paired eye rays with plan-distinct spread
  const eyeSpread =
    bodyPlan === 'arthropod' || bodyPlan === 'crustacean'
      ? rng.range(0.32, 0.58)
      : bodyPlan === 'manta' || bodyPlan === 'cephalopod'
        ? rng.range(0.35, 0.62)
        : rng.range(0.22, 0.48);
  const eyeRange =
    dietBias === 'carnivore' || bodyPlan === 'cephalopod'
      ? rng.range(0.95, 1.48)
      : rng.range(0.68, 1.20);
  segments.push(
    makeSegment(segments.length, -1, 'eye_ray', -eyeSpread, 0.60, 0.20, eyeRange, 0),
    makeSegment(segments.length + 1, -1, 'eye_ray', eyeSpread, 0.60, 0.20, eyeRange, 0),
  );

  // Plan-authentic core propulsion / armor / appendage segments
  if (bodyPlan === 'serpent') {
    segments.push(
      makeSegment(segments.length, -1, 'thruster', Math.PI, rng.range(0.60, 0.90), rng.range(0.28, 0.40), rng.range(1.0, 1.45), 0),
      makeSegment(segments.length + 1, 0, 'thruster', Math.PI, rng.range(0.55, 0.82), rng.range(0.24, 0.34), rng.range(0.9, 1.35), 0),
      makeSegment(segments.length + 2, -1, 'fin_wing', Math.PI * 0.5, 0.52, 0.22, rng.range(0.8, 1.25), 0),
    );
  } else if (bodyPlan === 'arthropod') {
    segments.push(
      makeSegment(segments.length, -1, 'limb_leg', -Math.PI * 0.5, 0.56, 0.26, rng.range(0.95, 1.4), 0),
      makeSegment(segments.length + 1, -1, 'limb_leg', Math.PI * 0.5, 0.56, 0.26, rng.range(0.95, 1.4), 0),
      makeSegment(segments.length + 2, -1, 'armor_storage', Math.PI, 0.52, rng.range(0.30, 0.44), rng.range(0.85, 1.3), 0),
    );
  } else if (bodyPlan === 'medusa') {
    segments.push(
      makeSegment(segments.length, -1, 'thruster', Math.PI, 0.52, 0.28, rng.range(0.9, 1.35), 0),
      makeSegment(segments.length + 1, -1, 'tentacle_cilia', Math.PI * 0.78, 0.70, 0.22, rng.range(0.95, 1.45), 0),
      makeSegment(segments.length + 2, -1, 'tentacle_cilia', -Math.PI * 0.78, 0.70, 0.22, rng.range(0.95, 1.45), 0),
    );
  } else if (bodyPlan === 'manta') {
    segments.push(
      makeSegment(segments.length, -1, 'fin_wing', -Math.PI * 0.52, 0.76, 0.32, rng.range(1.05, 1.50), 0),
      makeSegment(segments.length + 1, -1, 'fin_wing', Math.PI * 0.52, 0.76, 0.32, rng.range(1.05, 1.50), 0),
      makeSegment(segments.length + 2, -1, 'thruster', Math.PI, 0.62, 0.24, rng.range(0.85, 1.25), 0),
    );
  } else if (bodyPlan === 'echinoderm') {
    segments.push(
      makeSegment(segments.length, -1, 'armor_storage', Math.PI * 0.6, 0.54, rng.range(0.32, 0.44), rng.range(0.95, 1.4), 0),
      makeSegment(segments.length + 1, -1, 'armor_storage', -Math.PI * 0.6, 0.54, rng.range(0.32, 0.44), rng.range(0.95, 1.4), 0),
      makeSegment(segments.length + 2, -1, 'tentacle_cilia', Math.PI, 0.58, 0.22, rng.range(0.85, 1.3), 0),
    );
  } else if (bodyPlan === 'cephalopod') {
    segments.push(
      makeSegment(segments.length, -1, 'thruster', Math.PI, 0.58, 0.28, rng.range(1.0, 1.45), 0),
      makeSegment(segments.length + 1, -1, 'tentacle_cilia', Math.PI * 0.85, 0.72, 0.22, rng.range(1.0, 1.45), 0),
      makeSegment(segments.length + 2, -1, 'tentacle_cilia', -Math.PI * 0.85, 0.72, 0.22, rng.range(1.0, 1.45), 0),
    );
  } else if (bodyPlan === 'crustacean') {
    segments.push(
      makeSegment(segments.length, -1, 'armor_storage', 0, 0.50, rng.range(0.32, 0.44), rng.range(1.0, 1.4), 0),
      makeSegment(segments.length + 1, -1, 'limb_leg', -Math.PI * 0.48, 0.60, 0.26, rng.range(0.95, 1.4), 0),
      makeSegment(segments.length + 2, -1, 'limb_leg', Math.PI * 0.48, 0.60, 0.26, rng.range(0.95, 1.4), 0),
    );
  } else if (bodyPlan === 'ciliate') {
    segments.push(
      makeSegment(segments.length, -1, 'tentacle_cilia', -Math.PI * 0.55, 0.52, 0.22, rng.range(0.9, 1.35), 0),
      makeSegment(segments.length + 1, -1, 'tentacle_cilia', Math.PI * 0.55, 0.52, 0.22, rng.range(0.9, 1.35), 0),
      makeSegment(segments.length + 2, -1, 'fat_vacuole', Math.PI, 0.50, 0.28, rng.range(0.95, 1.35), 0),
    );
  } else if (bodyPlan === 'siphonophore') {
    segments.push(
      makeSegment(segments.length, -1, 'toxin_gland', Math.PI * 0.65, 0.62, 0.24, rng.range(0.9, 1.35), 0),
      makeSegment(segments.length + 1, -1, 'tentacle_cilia', -Math.PI * 0.65, 0.68, 0.22, rng.range(0.95, 1.4), 0),
      makeSegment(segments.length + 2, 0, 'fat_vacuole', Math.PI, 0.60, 0.26, rng.range(0.9, 1.3), 0),
    );
  } else if (bodyPlan === 'trilobite') {
    segments.push(
      makeSegment(segments.length, -1, 'armor_storage', Math.PI * 0.72, 0.56, rng.range(0.32, 0.44), rng.range(0.95, 1.35), 0),
      makeSegment(segments.length + 1, -1, 'limb_leg', -Math.PI * 0.52, 0.58, 0.25, rng.range(0.9, 1.35), 0),
      makeSegment(segments.length + 2, -1, 'limb_leg', Math.PI * 0.52, 0.58, 0.25, rng.range(0.9, 1.35), 0),
      makeSegment(segments.length + 3, -1, dietBias === 'carnivore' ? 'venom_fang' : 'digestive_sac', Math.PI, 0.50, 0.28, rng.range(0.9, 1.3), 0),
    );
  } else if (bodyPlan === 'nautilus') {
    segments.push(
      makeSegment(segments.length, -1, 'armor_storage', -Math.PI * 0.7, 0.54, rng.range(0.34, 0.46), rng.range(1.0, 1.4), 0),
      makeSegment(segments.length + 1, -1, 'thruster', Math.PI, 0.58, 0.26, rng.range(1.0, 1.45), 0),
      makeSegment(segments.length + 2, -1, 'tentacle_cilia', 0.55, 0.68, 0.22, rng.range(0.95, 1.4), 0),
    );
  } else if (bodyPlan === 'radiolarian') {
    segments.push(
      makeSegment(segments.length, -1, 'armor_storage', Math.PI * 0.5, 0.52, 0.28, rng.range(0.9, 1.3), 0),
      makeSegment(segments.length + 1, -1, 'tentacle_cilia', -Math.PI * 0.5, 0.62, 0.22, rng.range(0.9, 1.35), 0),
      makeSegment(segments.length + 2, -1, 'fat_vacuole', Math.PI, 0.50, 0.26, rng.range(0.9, 1.3), 0),
    );
  } else if (bodyPlan === 'leviathan') {
    segments.push(
      makeSegment(segments.length, -1, 'thruster', Math.PI, 0.72, 0.34, rng.range(1.15, 1.55), 0),
      makeSegment(segments.length + 1, 0, 'thruster', Math.PI, 0.68, 0.30, rng.range(1.05, 1.45), 0),
      makeSegment(segments.length + 2, -1, dietBias === 'herbivore' ? 'digestive_sac' : 'venom_fang', 0.35, 0.62, 0.28, rng.range(1.0, 1.4), 0),
      makeSegment(segments.length + 3, -1, 'fin_wing', -Math.PI * 0.55, 0.66, 0.28, rng.range(0.95, 1.35), 0),
    );
  } else if (bodyPlan === 'rotifer') {
    segments.push(
      makeSegment(segments.length, -1, 'filter_fan', -0.45, 0.56, 0.24, rng.range(0.95, 1.38), 0),
      makeSegment(segments.length + 1, -1, 'filter_fan', 0.45, 0.56, 0.24, rng.range(0.95, 1.38), 0),
      makeSegment(segments.length + 2, -1, 'thruster', Math.PI, 0.54, 0.24, rng.range(0.85, 1.25), 0),
    );
  } else if (bodyPlan === 'salp') {
    segments.push(
      makeSegment(segments.length, -1, 'photo_lobe', -Math.PI * 0.48, 0.60, 0.28, rng.range(1.0, 1.45), 0),
      makeSegment(segments.length + 1, -1, 'photo_lobe', Math.PI * 0.48, 0.60, 0.28, rng.range(1.0, 1.45), 0),
      makeSegment(segments.length + 2, -1, 'filter_fan', 0.0, 0.52, 0.22, rng.range(0.85, 1.25), 0),
      makeSegment(segments.length + 3, -1, 'thruster', Math.PI, 0.60, 0.25, rng.range(0.90, 1.30), 0),
    );
  } else if (bodyPlan === 'annelid') {
    segments.push(
      makeSegment(segments.length, -1, 'digestive_sac', Math.PI * 0.85, 0.58, 0.28, rng.range(0.95, 1.38), 0),
      makeSegment(segments.length + 1, -1, 'anchor_sucker', Math.PI, 0.52, 0.26, rng.range(0.90, 1.35), 0),
      makeSegment(segments.length + 2, -1, 'olfactory', 0.28, 0.48, 0.22, rng.range(0.90, 1.32), 0),
    );
  } else if (bodyPlan === 'crinoid') {
    segments.push(
      makeSegment(segments.length, -1, 'filter_fan', -0.68, 0.66, 0.25, rng.range(1.0, 1.42), 0),
      makeSegment(segments.length + 1, -1, 'filter_fan', 0.68, 0.66, 0.25, rng.range(1.0, 1.42), 0),
      makeSegment(segments.length + 2, -1, 'anchor_sucker', Math.PI, 0.60, 0.28, rng.range(0.95, 1.38), 0),
      makeSegment(segments.length + 3, -1, 'photo_lobe', Math.PI * 0.5, 0.54, 0.24, rng.range(0.85, 1.25), 0),
    );
  } else if (bodyPlan === 'eurypterid') {
    segments.push(
      makeSegment(segments.length, -1, 'chitin_plate', 0.0, 0.54, rng.range(0.32, 0.44), rng.range(1.0, 1.42), 0),
      makeSegment(segments.length + 1, -1, 'limb_leg', -Math.PI * 0.55, 0.62, 0.26, rng.range(0.95, 1.40), 0),
      makeSegment(segments.length + 2, -1, 'limb_leg', Math.PI * 0.55, 0.62, 0.26, rng.range(0.95, 1.40), 0),
      makeSegment(segments.length + 3, -1, dietBias === 'carnivore' ? 'electro_organ' : 'armor_storage', Math.PI, 0.66, 0.28, rng.range(0.95, 1.38), 0),
    );
  } else if (bodyPlan === 'comb_jelly') {
    segments.push(
      makeSegment(segments.length, -1, 'biolum_lure', 0.22, 0.62, 0.24, rng.range(1.0, 1.45), 0),
      makeSegment(segments.length + 1, -1, 'tentacle_cilia', Math.PI * 0.75, 0.68, 0.22, rng.range(0.95, 1.40), 0),
      makeSegment(segments.length + 2, -1, 'tentacle_cilia', -Math.PI * 0.75, 0.68, 0.22, rng.range(0.95, 1.40), 0),
      makeSegment(segments.length + 3, -1, dietBias === 'herbivore' ? 'filter_fan' : 'electro_organ', Math.PI, 0.52, 0.24, rng.range(0.9, 1.3), 0),
    );
  } else {
    // amoeboid
    segments.push(
      makeSegment(segments.length, -1, 'tentacle_cilia', -0.8, 0.58, 0.26, rng.range(0.95, 1.4), 0),
      makeSegment(segments.length + 1, -1, 'tentacle_cilia', 0.8, 0.58, 0.26, rng.range(0.95, 1.4), 0),
      makeSegment(segments.length + 2, -1, 'olfactory', 0.35, 0.48, 0.24, rng.range(0.95, 1.35), 0),
    );
  }

  const extraPool: SegmentType[] =
    dietBias === 'carnivore'
      ? ['thruster', 'olfactory', 'armor_storage', 'chitin_plate', 'pheromone_gland', 'fin_wing', 'limb_leg', 'tentacle_cilia', 'toxin_gland', 'fat_vacuole', 'venom_fang', 'biolum_lure', 'electro_organ']
      : ['olfactory', 'pheromone_gland', 'armor_storage', 'chitin_plate', 'thruster', 'fin_wing', 'limb_leg', 'tentacle_cilia', 'fat_vacuole', 'digestive_sac', 'toxin_gland', 'filter_fan', 'photo_lobe', 'biolum_lure', 'anchor_sucker'];
  const extraCount = rng.int(0, 3);
  for (let i = 0; i < extraCount && segments.length < MAX_SEGMENTS; i++) {
    const kind = extraPool[rng.int(0, extraPool.length)];
    const angle =
      kind === 'thruster'
        ? Math.PI + rng.range(-0.45, 0.45)
        : rng.range(-Math.PI * 0.75, Math.PI * 0.75);
    segments.push(
      makeSegment(
        segments.length,
        rng.next() < 0.7 ? -1 : rng.int(0, segments.length),
        kind,
        angle,
        rng.range(0.42, 0.78),
        rng.range(0.20, 0.34),
        rng.range(0.7, 1.3),
        rng.next(),
      ),
    );
  }

  return segments;
}

export function chooseDivergentBodyPlan(
  current: BodyPlan,
  niche: NicheSpecialization,
  rng: SeededRNG,
): BodyPlan {
  const candidates = ALL_BODY_PLANS.filter((p) => p !== current);
  if (niche === 'aquatic') {
    const aqPool: BodyPlan[] = [
      'medusa',
      'manta',
      'serpent',
      'cephalopod',
      'ciliate',
      'nautilus',
      'radiolarian',
      'leviathan',
      'salp',
      'rotifer',
      'comb_jelly',
    ].filter((p) => p !== current) as BodyPlan[];
    if (aqPool.length > 0 && rng.next() < 0.72) return aqPool[rng.int(0, aqPool.length)];
  } else if (niche === 'stealth') {
    const stPool: BodyPlan[] = [
      'amoeboid',
      'medusa',
      'serpent',
      'cephalopod',
      'radiolarian',
      'comb_jelly',
      'salp',
    ].filter((p) => p !== current) as BodyPlan[];
    if (stPool.length > 0 && rng.next() < 0.72) return stPool[rng.int(0, stPool.length)];
  } else if (niche === 'arid') {
    const arPool: BodyPlan[] = [
      'arthropod',
      'crustacean',
      'echinoderm',
      'serpent',
      'trilobite',
      'annelid',
      'eurypterid',
    ].filter((p) => p !== current) as BodyPlan[];
    if (arPool.length > 0 && rng.next() < 0.72) return arPool[rng.int(0, arPool.length)];
  } else if (niche === 'thermal') {
    const thPool: BodyPlan[] = [
      'crustacean',
      'echinoderm',
      'siphonophore',
      'trilobite',
      'nautilus',
      'leviathan',
      'eurypterid',
      'annelid',
    ].filter((p) => p !== current) as BodyPlan[];
    if (thPool.length > 0 && rng.next() < 0.72) return thPool[rng.int(0, thPool.length)];
  } else if (niche === 'luminescent') {
    const lumPool: BodyPlan[] = [
      'comb_jelly',
      'siphonophore',
      'medusa',
      'cephalopod',
      'salp',
    ].filter((p) => p !== current) as BodyPlan[];
    if (lumPool.length > 0 && rng.next() < 0.72) return lumPool[rng.int(0, lumPool.length)];
  } else if (niche === 'symbiotic') {
    const symPool: BodyPlan[] = [
      'salp',
      'crinoid',
      'radiolarian',
      'rotifer',
      'medusa',
    ].filter((p) => p !== current) as BodyPlan[];
    if (symPool.length > 0 && rng.next() < 0.72) return symPool[rng.int(0, symPool.length)];
  } else if (niche === 'detritivore') {
    const detPool: BodyPlan[] = [
      'annelid',
      'rotifer',
      'crustacean',
      'trilobite',
      'amoeboid',
    ].filter((p) => p !== current) as BodyPlan[];
    if (detPool.length > 0 && rng.next() < 0.72) return detPool[rng.int(0, detPool.length)];
  } else if (niche === 'parasitic') {
    const parPool: BodyPlan[] = [
      'annelid',
      'rotifer',
      'crustacean',
      'amoeboid',
      'ciliate',
    ].filter((p) => p !== current) as BodyPlan[];
    if (parPool.length > 0 && rng.next() < 0.72) return parPool[rng.int(0, parPool.length)];
  }
  return candidates[rng.int(0, candidates.length)];
}

/**
 * Applies punctuated-equilibrium morphological and behavioral divergence when a lineage
 * splits into a new species so genetic distance creates distinct body architectures.
 */
export function applySpeciationMorphologyShift(
  child: Genome,
  founder: Genome,
  rng: SeededRNG,
  tracker: InnovationCounter,
): void {
  const niche = classifyNiche(child);
  const hueDir = rng.next() < 0.5 ? 1 : -1;
  child.hue = wrapHue(child.hue + hueDir * rng.range(16, 30));
  child.secondaryHueOffset = clamp(
    child.secondaryHueOffset + (rng.next() < 0.5 ? rng.range(36, 85) : rng.range(-85, -36)),
    -180,
    180,
  );
  child.patternKind =
    ALL_PATTERN_KINDS.filter((p) => p !== founder.patternKind)[
      rng.int(0, ALL_PATTERN_KINDS.length - 1)
    ] ?? child.patternKind;
  const aspectDir = founder.bodyAspect > 1.25 ? -1 : 1;
  child.bodyAspect = clamp(child.bodyAspect + aspectDir * rng.range(0.30, 0.55), 0.45, 2.4);
  child.appendageLength = clamp(
    child.appendageLength + (founder.appendageLength > 1.1 ? -1 : 1) * rng.range(0.24, 0.44),
    0.4,
    1.8,
  );
  child.gaitFrequency = clamp(child.gaitFrequency + rng.gaussian(0, 0.25), 0.5, 2.2);
  child.migrationDrive = clamp(child.migrationDrive + rng.gaussian(0, 0.14), 0, 1);
  child.crowdTolerance = clamp(child.crowdTolerance + rng.gaussian(0, 0.14), 0, 1);
  child.starvationEndurance = clamp(child.starvationEndurance + rng.gaussian(0, 0.12), 0, 1);
  child.gutLength = clamp(child.gutLength + rng.gaussian(0, 0.10), 0, 1);
  child.dentition = clamp(child.dentition + rng.gaussian(0, 0.10), 0, 1);
  child.eyePlacement = clamp(child.eyePlacement + rng.gaussian(0, 0.10), 0, 1);
  child.dietPlasticity = clamp(child.dietPlasticity + rng.gaussian(0, 0.10), 0, 1);
  child.territoriality = clamp(child.territoriality + rng.gaussian(0, 0.12), 0, 1);
  child.packCoordination = clamp(child.packCoordination + rng.gaussian(0, 0.12), 0, 1);
  child.clutchSize = clamp(child.clutchSize + rng.gaussian(0, 0.24), 1.0, 3.0);
  child.juvenileAgeFrac = clamp(child.juvenileAgeFrac + rng.gaussian(0, 0.016), 0.10, 0.22);
  child.immuneInvestment = clamp(child.immuneInvestment + rng.gaussian(0, 0.10), 0, 1);
  child.parasitism = clamp(child.parasitism + rng.gaussian(0, 0.12), 0, 1);

  if (child.bodyPlan === founder.bodyPlan && rng.next() < 0.72) {
    const nextPlan = chooseDivergentBodyPlan(child.bodyPlan, niche, rng);
    child.bodyPlan = nextPlan;
    child.locomotionMode = defaultLocomotionForBodyPlan(nextPlan);
    const stratShift = normalizeStrategyBudget(
      child.detritivory + rng.gaussian(0, 0.14),
      child.photosynthesis + rng.gaussian(0, 0.14),
      child.dormancyTolerance + rng.gaussian(0, 0.14),
      child.bioluminescence + rng.gaussian(0, 0.14),
    );
    child.detritivory = stratShift.detritivory;
    child.photosynthesis = stratShift.photosynthesis;
    child.dormancyTolerance = stratShift.dormancyTolerance;
    child.bioluminescence = stratShift.bioluminescence;

    if (
      nextPlan === 'echinoderm' ||
      nextPlan === 'medusa' ||
      nextPlan === 'amoeboid' ||
      nextPlan === 'ciliate' ||
      nextPlan === 'radiolarian' ||
      nextPlan === 'crinoid' ||
      nextPlan === 'comb_jelly'
    ) {
      child.symmetryOrder = Math.round(clamp(rng.int(4, 8), 3, 7));
    } else {
      child.symmetryOrder = 2;
    }
    child.limbCount =
      nextPlan === 'arthropod' ||
      nextPlan === 'crustacean' ||
      nextPlan === 'trilobite' ||
      nextPlan === 'eurypterid' ||
      nextPlan === 'annelid'
        ? rng.int(3, 7)
        : nextPlan === 'medusa' ||
            nextPlan === 'cephalopod' ||
            nextPlan === 'nautilus' ||
            nextPlan === 'crinoid'
          ? rng.int(4, 8)
          : nextPlan === 'manta'
            ? 2
            : nextPlan === 'echinoderm' || nextPlan === 'radiolarian'
              ? 0
              : rng.int(2, 5);

    if (child.segments.length < MAX_SEGMENTS) {
      const segForPlan: SegmentType =
        nextPlan === 'manta'
          ? 'fin_wing'
          : nextPlan === 'arthropod' || nextPlan === 'crustacean'
            ? 'limb_leg'
            : nextPlan === 'eurypterid'
              ? 'chitin_plate'
              : nextPlan === 'echinoderm' || nextPlan === 'trilobite'
                ? 'armor_storage'
                : nextPlan === 'siphonophore'
                  ? 'toxin_gland'
                  : nextPlan === 'comb_jelly'
                    ? 'biolum_lure'
                    : nextPlan === 'rotifer'
                      ? 'filter_fan'
                      : nextPlan === 'salp'
                        ? 'photo_lobe'
                        : nextPlan === 'crinoid'
                          ? 'anchor_sucker'
                          : nextPlan === 'ciliate'
                            ? 'fat_vacuole'
                            : nextPlan === 'radiolarian' || nextPlan === 'annelid'
                              ? 'digestive_sac'
                              : nextPlan === 'leviathan'
                                ? 'venom_fang'
                                : nextPlan === 'medusa' ||
                                    nextPlan === 'amoeboid' ||
                                    nextPlan === 'cephalopod' ||
                                    nextPlan === 'nautilus'
                                  ? 'tentacle_cilia'
                                  : 'thruster';
      child.segments.push(
        makeSegment(
          child.segments.length,
          -1,
          segForPlan,
          rng.range(-Math.PI, Math.PI),
          rng.range(0.5, 0.85),
          rng.range(0.22, 0.36),
          rng.range(0.85, 1.35),
          rng.next(),
        ),
      );
      if (child.segments.length <= 4 && rng.next() < 0.35) {
        const auxSeg = NON_MOUTH_SEGMENT_TYPES[rng.int(0, NON_MOUTH_SEGMENT_TYPES.length)];
        child.segments.push(
          makeSegment(
            child.segments.length,
            -1,
            auxSeg,
            rng.range(-Math.PI, Math.PI),
            rng.range(0.46, 0.82),
            rng.range(0.20, 0.34),
            rng.range(0.80, 1.30),
            rng.next(),
          ),
        );
      }
    }
  } else {
    child.limbCount = Math.round(clamp(child.limbCount + (rng.next() < 0.5 ? 1 : -1), 0, 8));
    if (
      child.bodyPlan === 'echinoderm' ||
      child.bodyPlan === 'medusa' ||
      child.bodyPlan === 'amoeboid' ||
      child.bodyPlan === 'ciliate' ||
      child.bodyPlan === 'radiolarian' ||
      child.bodyPlan === 'crinoid' ||
      child.bodyPlan === 'comb_jelly'
    ) {
      child.symmetryOrder = Math.round(
        clamp(child.symmetryOrder + (rng.next() < 0.5 ? 1 : -1), 3, 7),
      );
    }
  }

  // Amplify neural divergence along with morphology shift
  child.neuralSpec = mutateNeuralNet(
    child.neuralSpec,
    rng,
    Math.min(0.38, child.mutationRate * 1.55),
    tracker,
  );
  if (!child.neuralSpec.neurons.some((n) => n.kind === 'hidden')) {
    child.neuralSpec = mutateNeuralNet(
      child.neuralSpec,
      rng,
      Math.min(0.35, child.mutationRate * 1.4),
      tracker,
    );
  }
}
