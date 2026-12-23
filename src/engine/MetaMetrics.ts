import type { Creature } from './Creature.ts';
import { ALL_BODY_PLANS, ALL_SEGMENT_TYPES } from './Genome.ts';
import { clamp01 } from './mathUtils.ts';
import type { WorldGrid } from './WorldGrid.ts';
import type { FieldParams, GridStats, OpenEndedMetrics } from './types.ts';

export interface OpenEndedSource {
  tick: number;
  creatures: readonly Creature[];
  grid: WorldGrid;
  totalObjectInteractions: number;
}

export const FIELD_PARAM_BOUNDS: Record<keyof FieldParams, [number, number]> = {
  nutrientDiffusion: [0.02, 0.45],
  nutrientGrowthRate: [0.008, 0.12],
  leniaMu: [0.12, 0.55],
  leniaSigma: [0.05, 0.28],
  nutrientDecay: [0.001, 0.035],
  hazardPenalty: [0.01, 0.45],
  pheromoneDiffusion: [0.05, 0.5],
  pheromoneDecay: [0.005, 0.06],
  hazardDiffusion: [0.04, 0.4],
  hazardDecay: [0.005, 0.06],
  ventIntensity: [0.0, 0.35],
};

const BODY_PLAN_INDEX_MAP = new Map<string, number>(
  ALL_BODY_PLANS.map((plan, idx) => [plan, idx]),
);
const SEGMENT_TYPE_INDEX_MAP = new Map<string, number>(
  ALL_SEGMENT_TYPES.map((seg, idx) => [seg, idx]),
);

function shannonEntropyNormalized(counts: Iterable<number>, total: number, maxCategories?: number): number {
  if (total <= 0) return 0;
  let nonZero = 0;
  let entropy = 0;
  for (const count of counts) {
    if (count <= 0) continue;
    nonZero++;
    const p = count / total;
    entropy -= p * Math.log2(p);
  }
  const denomCategories = maxCategories ?? nonZero;
  if (nonZero <= 1 || denomCategories <= 1) return 0;
  return Math.min(1, Math.max(0, entropy / Math.log2(denomCategories)));
}

function stdDevSinglePass(sum: number, sumSq: number, count: number): number {
  if (count <= 1) return 0;
  const mean = sum / count;
  return Math.sqrt(Math.max(0, sumSq / count - mean * mean));
}

/**
 * Computes pure Open-Endedness metrics (morphology diversity, species Shannon entropy,
 * mean lifespan, object interaction rate, spatial entropy, and composite score).
 */
export function computeOpenEndedMetrics(
  source: OpenEndedSource,
  precomputedStats?: GridStats,
): OpenEndedMetrics {
  const creatures = source.creatures;
  const pop = creatures.length;
  const gridStats = precomputedStats ?? source.grid.computeStats();

  if (pop === 0) {
    return {
      morphologicalDiversity: 0,
      speciesEntropy: 0,
      meanLifespan: 0,
      objectInteractionRate: 0,
      spatialEntropy: Number(gridStats.spatialEntropy.toFixed(4)),
      compositeScore: 0,
    };
  }

  const lineageCounts = new Map<string, number>();
  const guildCounts = [0, 0, 0]; // herbivore, omnivore, carnivore
  const bodyPlanCounts = new Uint32Array(ALL_BODY_PLANS.length);
  const segTypeCounts = new Uint32Array(ALL_SEGMENT_TYPES.length);

  // 12x8 spatial creature occupancy buckets
  const SPATIAL_COLS = 12;
  const SPATIAL_ROWS = 8;
  const spatialBuckets = new Uint16Array(SPATIAL_COLS * SPATIAL_ROWS);
  const gridWidth = Math.max(1, source.grid.width);
  const gridHeight = Math.max(1, source.grid.height);

  let ageSum = 0;
  let totalSegs = 0;
  let segLenSum = 0;
  let segLenSqSum = 0;
  let sizeSum = 0;
  let sizeSqSum = 0;
  let armorSum = 0;
  let armorSqSum = 0;

  for (let i = 0; i < pop; i++) {
    const c = creatures[i];
    ageSum += c.age;

    const lin = c.genome.lineageId;
    lineageCounts.set(lin, (lineageCounts.get(lin) ?? 0) + 1);

    if (c.traits.dietKind === 'herbivore') guildCounts[0]++;
    else if (c.traits.dietKind === 'omnivore') guildCounts[1]++;
    else guildCounts[2]++;

    const bpIdx = BODY_PLAN_INDEX_MAP.get(c.traits.bodyPlan);
    if (bpIdx !== undefined) bodyPlanCounts[bpIdx]++;

    const segLen = c.genome.segments.length;
    segLenSum += segLen;
    segLenSqSum += segLen * segLen;
    const sz = c.genome.baseSize;
    sizeSum += sz;
    sizeSqSum += sz * sz;
    const ar = c.traits.armorFactor;
    armorSum += ar;
    armorSqSum += ar * ar;

    for (let s = 0; s < segLen; s++) {
      totalSegs++;
      const idx = SEGMENT_TYPE_INDEX_MAP.get(c.genome.segments[s].type);
      if (idx !== undefined) segTypeCounts[idx]++;
    }

    const bx = Math.min(
      SPATIAL_COLS - 1,
      Math.max(0, Math.floor((c.x / gridWidth) * SPATIAL_COLS))
    );
    const by = Math.min(
      SPATIAL_ROWS - 1,
      Math.max(0, Math.floor((c.y / gridHeight) * SPATIAL_ROWS))
    );
    spatialBuckets[by * SPATIAL_COLS + bx]++;
  }

  // 1. Species Shannon Entropy
  const speciesEvenness = shannonEntropyNormalized(lineageCounts.values(), pop);
  const richnessScale = Math.min(1, lineageCounts.size / 6);
  const speciesEntropy = Math.min(1, speciesEvenness * (0.45 + 0.55 * richnessScale));

  // 2. Morphological Diversity (segments spread + body size spread + armor spread + functional part diversity + guild balance)
  const segDispersion = Math.min(1, stdDevSinglePass(segLenSum, segLenSqSum, pop) / 1.4);
  const sizeDispersion = Math.min(1, stdDevSinglePass(sizeSum, sizeSqSum, pop) / 0.22);
  const armorDispersion = Math.min(1, stdDevSinglePass(armorSum, armorSqSum, pop) / 0.16);
  const segTypeEntropy = shannonEntropyNormalized(segTypeCounts, totalSegs, ALL_SEGMENT_TYPES.length);
  const guildBalance = shannonEntropyNormalized(guildCounts, pop, 3);
  const bodyPlanEntropy = shannonEntropyNormalized(
    bodyPlanCounts,
    pop,
    ALL_BODY_PLANS.length,
  );

  const morphologicalDiversity = Math.min(
    1,
    0.18 * segDispersion +
      0.14 * sizeDispersion +
      0.12 * armorDispersion +
      0.18 * segTypeEntropy +
      0.16 * guildBalance +
      0.22 * bodyPlanEntropy,
  );

  // 3. Mean Lifespan & Object Interaction Rate
  const meanLifespan = ageSum / pop;
  const normLifespan = Math.min(1, meanLifespan / 450);

  const ageWindows = Math.max(1, source.tick / 100);
  const objectInteractionRate = source.totalObjectInteractions / ageWindows;
  const normObjectRate = Math.min(1, objectInteractionRate / 35);

  // 4. Combined Spatial Entropy (world fields + organism spatial distribution)
  const creatureSpatialEntropy = shannonEntropyNormalized(
    spatialBuckets,
    pop,
    SPATIAL_COLS * SPATIAL_ROWS
  );
  const spatialEntropy = Math.min(1, 0.55 * gridStats.spatialEntropy + 0.45 * creatureSpatialEntropy);

  // 5. Composite Open-Endedness score (penalized if population is near collapse)
  const survivalFactor = Math.min(1, pop / 25);
  const compositeScore =
    survivalFactor *
    (0.24 * morphologicalDiversity +
      0.24 * speciesEntropy +
      0.16 * normLifespan +
      0.16 * normObjectRate +
      0.20 * spatialEntropy);

  return {
    morphologicalDiversity: Number(morphologicalDiversity.toFixed(4)),
    speciesEntropy: Number(speciesEntropy.toFixed(4)),
    meanLifespan: Number(meanLifespan.toFixed(2)),
    objectInteractionRate: Number(objectInteractionRate.toFixed(3)),
    spatialEntropy: Number(spatialEntropy.toFixed(4)),
    compositeScore: Number(compositeScore.toFixed(4)),
  };
}

export function computeMapElitesCoords(metrics: OpenEndedMetrics): {
  entropyBin: number;
  morphBin: number;
  cellKey: string;
} {
  const safeEntropy = clamp01(metrics.speciesEntropy);
  const safeMorph = clamp01(metrics.morphologicalDiversity);
  const entropyBin = Math.min(4, Math.max(0, Math.floor(safeEntropy * 5)));
  const morphBin = Math.min(4, Math.max(0, Math.floor(safeMorph * 5)));
  return {
    entropyBin,
    morphBin,
    cellKey: `${entropyBin}:${morphBin}`,
  };
}

/**
 * Clamps proposed environmental parameter overrides into safe ecological ranges.
 */
export function sanitizeFieldParamOverrides(
  base: FieldParams,
  overrides: Partial<FieldParams> | undefined
): Partial<FieldParams> {
  if (!overrides) return {};
  const result: Partial<FieldParams> = {};
  (Object.keys(FIELD_PARAM_BOUNDS) as Array<keyof FieldParams>).forEach((key) => {
    const candidate = overrides[key];
    if (typeof candidate !== 'number' || !Number.isFinite(candidate)) return;
    const [minV, maxV] = FIELD_PARAM_BOUNDS[key];
    const clamped = Math.min(maxV, Math.max(minV, candidate));
    if (Math.abs(clamped - base[key]) > 1e-6) {
      result[key] = Number(clamped.toFixed(5));
    }
  });
  return result;
}
