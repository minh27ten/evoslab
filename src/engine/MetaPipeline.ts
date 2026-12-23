import { MetaArchiveStore } from './MetaArchive.ts';
import { computeOpenEndedMetrics, sanitizeFieldParamOverrides } from './MetaMetrics.ts';
import {
  SANDBOX_MAX_HEIGHT,
  SANDBOX_MAX_WIDTH,
  evaluatePatchInSandbox,
  type SandboxEvaluateOptions,
} from './RuleSandbox.ts';
import { SimulationEngine } from './SimulationEngine.ts';
import {
  WORLD_PRESETS,
  DEFAULT_WORLD_HEIGHT,
  DEFAULT_WORLD_WIDTH,
  cloneFieldParams,
  pickFiniteFieldParams,
} from './presets.ts';
import { SeededRNG } from './prng.ts';
import type {
  ArchiveEliteCell,
  FieldParams,
  MetaArchive,
  MetaCycleResult,
  MetaProviderKind,
  RulePatch,
  SeasonalWaveSpec,
  WorldConfig,
} from './types.ts';

export interface MetaPipelineStatus {
  provider: MetaProviderKind;
  configuredMode: string;
  archive: MetaArchive;
}

export interface OfflineMetaPipelineOptions {
  initialArchive?: MetaArchive | null;
  onPersist?: (archive: MetaArchive) => void;
  seed?: number;
}

/**
 * Generates an evolutionary stepping-stone RulePatch offline using MAP-Elites feedback.
 */
export function proposeHeuristicPatch(
  archive: MetaArchive,
  baseConfig: WorldConfig,
  rng: SeededRNG,
  cycleIndex: number,
): RulePatch {
  const active = archive.elites[archive.activeStableEliteKey];
  const baseParams: FieldParams = active
    ? { ...active.worldConfig.fieldParams }
    : { ...baseConfig.fieldParams };
  const m = active?.metrics;

  const overrides: Partial<FieldParams> = {};
  let goalDesc = 'Balanced ecological optimization';

  if (m && m.speciesEntropy < 0.72) {
    overrides.nutrientGrowthRate = baseParams.nutrientGrowthRate + rng.range(0.002, 0.006);
    overrides.nutrientDecay = baseParams.nutrientDecay * rng.range(0.88, 0.98);
    overrides.leniaSigma = baseParams.leniaSigma + rng.range(-0.015, 0.02);
    goalDesc = 'Expand nutrient availability to raise species diversity';
  } else if (m && m.objectInteractionRate < 12) {
    overrides.nutrientDiffusion = baseParams.nutrientDiffusion + rng.range(-0.02, 0.025);
    overrides.pheromoneDiffusion = baseParams.pheromoneDiffusion + rng.range(0.01, 0.04);
    overrides.ventIntensity = baseParams.ventIntensity + rng.range(-0.02, 0.03);
    goalDesc = 'Tune nutrient & pheromone flow to encourage object interaction';
  } else {
    overrides.leniaMu = baseParams.leniaMu + rng.range(-0.025, 0.025);
    overrides.leniaSigma = baseParams.leniaSigma + rng.range(-0.015, 0.015);
    overrides.nutrientGrowthRate = baseParams.nutrientGrowthRate + rng.range(-0.003, 0.005);
    overrides.hazardPenalty = baseParams.hazardPenalty + rng.range(-0.008, 0.008);
    goalDesc = 'Mutate Lenia parameters to explore new ecological niches';
  }

  const sanitized = sanitizeFieldParamOverrides(baseParams, overrides);

  let seasonalWave: SeasonalWaveSpec | undefined;
  let customRuleCode: string | undefined;

  if (cycleIndex % 3 === 1) {
    const period = rng.int(160, 320);
    const nAmp = Number(rng.range(0.002, 0.005).toFixed(5));
    const hAmp = Number(rng.range(0.002, 0.01).toFixed(5));
    seasonalWave = { period, nutrientAmp: nAmp, hazardAmp: hAmp };
    goalDesc += ` + seasonal cycle (${period} ticks)`;
  } else if (cycleIndex % 3 === 2) {
    const nAmp = Number(rng.range(0.002, 0.005).toFixed(5));
    const freq = Number(rng.range(0.02, 0.04).toFixed(4));
    customRuleCode = `function evaluate(ctx) {
  var season = Math.sin(ctx.tick * ${freq});
  var scarcity = ctx.meanNutrients < 0.22 ? 0.003 : 0;
  return {
    nutrientGrowthDelta: season * ${nAmp} + scarcity,
    hazardPenaltyDelta: season * -0.004
  };
}`;
    goalDesc += ' + density-adaptive sandbox rule';
  }

  return {
    patchId: `meta-h-${cycleIndex}-${rng.int(1000, 9999)}`,
    source: 'heuristic',
    description: goalDesc,
    paramOverrides: sanitized,
    seasonalWave,
    customRuleCode,
  };
}

/**
 * 100% client-side offline Meta-Evolution orchestrator combining MAP-Elites storage,
 * heuristic evolutionary proposals, pure-TS AST + sandbox validation, and atomic rollback.
 */
export class OfflineMetaPipeline {
  readonly store: MetaArchiveStore;
  private readonly rng: SeededRNG;
  private readonly onPersist?: (archive: MetaArchive) => void;
  private cycleCounter = 0;

  constructor(options: OfflineMetaPipelineOptions = {}) {
    const restored = options.initialArchive ? MetaArchiveStore.fromJSON(options.initialArchive) : null;
    this.store = restored && restored.hasBaseline() ? restored : new MetaArchiveStore();
    const restoredArchive = this.store.toJSON();
    const restoredHistory = restoredArchive.history;
    const restoredHistoryLen = restoredHistory.length;
    let maxCycleFromIds = 0;
    for (let i = 0; i < restoredHistory.length; i++) {
      const m = /^meta-h-(\d+)-/.exec(restoredHistory[i].patchId);
      if (m) {
        const num = Number(m[1]);
        if (Number.isFinite(num) && num > maxCycleFromIds) {
          maxCycleFromIds = num;
        }
      }
    }
    this.cycleCounter = Math.max(restoredHistoryLen, maxCycleFromIds);
    const baseSeed = options.seed ?? 98765;
    let effectiveSeed = baseSeed >>> 0;
    if (restoredHistoryLen > 0 || this.cycleCounter > 0) {
      effectiveSeed ^= Math.imul(this.cycleCounter, 2654435761) >>> 0;
      effectiveSeed ^= Math.imul(Object.keys(restoredArchive.elites).length + 1, 2246822519) >>> 0;
      const latest = restoredHistory[0];
      if (latest) {
        const sig = `${latest.patchId}|${latest.timestamp}`;
        for (let i = 0; i < sig.length; i++) {
          effectiveSeed = (Math.imul(effectiveSeed ^ sig.charCodeAt(i), 16777619) >>> 0);
        }
      }
      effectiveSeed = (effectiveSeed >>> 0) || 1;
    }
    this.rng = new SeededRNG(effectiveSeed);
    this.onPersist = options.onPersist;
  }

  private persist(): void {
    try {
      this.onPersist?.(this.store.toJSON());
    } catch {
      /* isolate persistence failure */
    }
  }

  defaultWorldConfig(): WorldConfig {
    const preset = WORLD_PRESETS.balanced_oasis;
    return {
      width: DEFAULT_WORLD_WIDTH,
      height: DEFAULT_WORLD_HEIGHT,
      seed: 202612,
      boundary: preset.boundary,
      preset: preset.id,
      fieldParams: cloneFieldParams(preset.fieldParams),
    };
  }

  private evaluateBaselineMetrics(
    cfg: WorldConfig,
    trialTicks = 240,
  ): ReturnType<typeof computeOpenEndedMetrics> {
    const engine = new SimulationEngine({
      width: Math.min(cfg.width, SANDBOX_MAX_WIDTH),
      height: Math.min(cfg.height, SANDBOX_MAX_HEIGHT),
      seed: cfg.seed,
      preset: cfg.preset,
      initialPopulation: 50,
    });
    engine.updateFieldParams(cfg.fieldParams);
    engine.step(trialTicks);
    return computeOpenEndedMetrics(engine);
  }

  ensureBaseline(baseConfig?: WorldConfig, trialTicks = 240): void {
    if (this.store.hasBaseline()) return;
    const cfg = baseConfig ?? this.defaultWorldConfig();
    const metrics = this.evaluateBaselineMetrics(cfg, trialTicks);
    this.store.initializeBaseline(cfg, metrics);
    this.persist();
  }

  evaluateCandidate(
    patch: RulePatch,
    baseConfig?: WorldConfig,
    sandboxOptions?: SandboxEvaluateOptions,
  ): MetaCycleResult {
    const fallbackConfig = baseConfig ?? this.defaultWorldConfig();
    const trialTicks = sandboxOptions?.trialTicks ?? 240;
    this.ensureBaseline(fallbackConfig, trialTicks);

    let activeElite = this.store.getActiveStableElite();
    if (baseConfig && activeElite && activeElite.worldConfig.preset !== baseConfig.preset) {
      this.reset(baseConfig, trialTicks);
      activeElite = this.store.getActiveStableElite();
    }

    const stableConfig: WorldConfig = activeElite
      ? {
          ...activeElite.worldConfig,
          fieldParams: cloneFieldParams(activeElite.worldConfig.fieldParams),
        }
      : {
          ...fallbackConfig,
          fieldParams: cloneFieldParams(fallbackConfig.fieldParams),
        };

    const cleanOverrides = pickFiniteFieldParams(patch.paramOverrides);
    const candidateConfig: WorldConfig = {
      ...stableConfig,
      fieldParams: {
        ...stableConfig.fieldParams,
        ...cleanOverrides,
      },
    };

    const validation = evaluatePatchInSandbox(stableConfig, patch, sandboxOptions);
    const commitOutcome = this.store.evaluateAndCommit(candidateConfig, patch, validation);
    this.persist();

    const finalElite = commitOutcome.activeElite ?? this.store.getActiveStableElite()!;
    return {
      patch,
      validation,
      accepted: validation.accepted,
      committed: commitOutcome.committed,
      evaluatedCellKey: commitOutcome.cellKey,
      rolledBack: commitOutcome.rolledBack,
      rolledBackToKey: commitOutcome.rolledBackToKey,
      activeStableEliteKey: finalElite.cellKey,
      activeWorldConfig: finalElite.worldConfig,
      activePatch: finalElite.patch,
      providerUsed: 'heuristic',
      archive: this.store.toJSON(),
    };
  }

  runCycle(baseConfig?: WorldConfig, sandboxOptions?: SandboxEvaluateOptions): MetaCycleResult {
    const cfg = baseConfig ?? this.defaultWorldConfig();
    const trialTicks = sandboxOptions?.trialTicks ?? 240;
    this.ensureBaseline(cfg, trialTicks);
    if (baseConfig) {
      const active = this.store.getActiveStableElite();
      if (active && active.worldConfig.preset !== baseConfig.preset) {
        this.reset(baseConfig, trialTicks);
      }
    }
    this.cycleCounter += 1;
    const patch = proposeHeuristicPatch(this.store.toJSON(), cfg, this.rng, this.cycleCounter);
    return this.evaluateCandidate(patch, cfg, sandboxOptions);
  }

  selectElite(
    cellKey: string,
    baseConfig?: WorldConfig,
  ): { elite: ArchiveEliteCell | null; archive: MetaArchive } {
    this.ensureBaseline(baseConfig);
    const selected = this.store.selectElite(cellKey);
    if (selected) this.persist();
    return {
      elite: selected,
      archive: this.store.toJSON(),
    };
  }

  rollback(baseConfig?: WorldConfig): { elite: ArchiveEliteCell | null; archive: MetaArchive } {
    this.ensureBaseline(baseConfig);
    const stable = this.store.rollbackToStable();
    this.persist();
    return {
      elite: stable,
      archive: this.store.toJSON(),
    };
  }

  reset(baseConfig?: WorldConfig, trialTicks = 240): MetaArchive {
    this.cycleCounter = 0;
    const cfg = baseConfig ?? this.defaultWorldConfig();
    const metrics = this.evaluateBaselineMetrics(cfg, trialTicks);
    this.store.reset(cfg, metrics);
    this.persist();
    return this.store.toJSON();
  }

  getStatus(baseConfig?: WorldConfig): MetaPipelineStatus {
    this.ensureBaseline(baseConfig);
    return {
      provider: 'heuristic',
      configuredMode: 'offline-heuristic',
      archive: this.store.toJSON(),
    };
  }
}
