import { isPlainObject } from './mathUtils.ts';
import { computeOpenEndedMetrics } from './MetaMetrics.ts';
import { VALID_FIELD_PARAM_KEYS, cloneFieldParams, isFieldParamInPhysicalRange } from './presets.ts';
import { compileParsedProgram, compileSandboxedRule } from './RuleInterpreter.ts';
import { ALLOWED_MATH_PROPERTIES, DEFAULT_MAX_OPS_PER_CALL } from './RuleTokenizer.ts';
import {
  type AstValidationResult,
  parseAndValidateProgram,
  validateCustomRuleAST,
} from './RuleValidator.ts';
import { SimulationEngine } from './SimulationEngine.ts';
import type {
  EcologyRuleHook,
  FieldParams,
  GridStats,
  RulePatch,
  SandboxValidationResult,
  WorldConfig,
} from './types.ts';

export {
  ALLOWED_MATH_PROPERTIES,
  compileSandboxedRule,
  validateCustomRuleAST,
  type AstValidationResult,
};

export interface SandboxEvaluateOptions {
  trialTicks?: number;
  seed?: number;
  timeoutMs?: number;
  maxMsPerTick?: number;
  minSurvivingPop?: number;
  minFloorPop?: number;
}

export const SANDBOX_MAX_WIDTH = 240;
export const SANDBOX_MAX_HEIGHT = 150;

function classifyRuleError(err: unknown): 'timeout' | 'runtime_error' {
  const msg = err instanceof Error ? err.message : String(err);
  if (/timed out/i.test(msg)) {
    return 'timeout';
  }
  return 'runtime_error';
}

/**
 * Evaluates a candidate RulePatch inside an isolated headless simulation trial
 * enforcing 4 gates: AST whitelist -> pure-TS sandbox compile/op-budget -> NaN & FPS budget -> Survival.
 */
export function evaluatePatchInSandbox(
  baseConfig: WorldConfig,
  patch: RulePatch,
  options: SandboxEvaluateOptions = {},
): SandboxValidationResult {
  const startWall = performance.now();
  const trialTicks = options.trialTicks ?? 240;
  const timeoutMs = options.timeoutMs ?? 6500;
  const maxMsPerTick = options.maxMsPerTick ?? 45;
  const minSurvivingPop = options.minSurvivingPop ?? 12;
  const minFloorPop = options.minFloorPop ?? 8;

  // Gate 1A: Validate patch/paramOverrides shape, keys, and physical parameter stability envelope
  if (!isPlainObject(patch) || !isPlainObject(patch.paramOverrides)) {
    return {
      accepted: false,
      reason: 'ast_security_violation',
      details: 'RulePatch and paramOverrides must be plain objects',
      elapsedMs: Number((performance.now() - startWall).toFixed(2)),
      msPerTick: 0,
      finalPopulation: 0,
      minPopulation: 0,
      nanDetected: false,
    };
  }
  for (const [key, val] of Object.entries(patch.paramOverrides)) {
    if (!VALID_FIELD_PARAM_KEYS.has(key)) {
      return {
        accepted: false,
        reason: 'ast_security_violation',
        details: `Disallowed parameter override key '${key}'`,
        elapsedMs: Number((performance.now() - startWall).toFixed(2)),
        msPerTick: 0,
        finalPopulation: 0,
        minPopulation: 0,
        nanDetected: false,
      };
    }
    if (val === undefined) continue;
    if (!isFieldParamInPhysicalRange(key as keyof FieldParams, val)) {
      return {
        accepted: false,
        reason: 'nan_param',
        details: `Parameter '${key}' contains non-finite or physically out-of-range value (${String(val)})`,
        elapsedMs: Number((performance.now() - startWall).toFixed(2)),
        msPerTick: 0,
        finalPopulation: 0,
        minPopulation: 0,
        nanDetected: true,
      };
    }
  }

  if (patch.seasonalWave !== undefined) {
    const sw = patch.seasonalWave;
    if (
      !isPlainObject(sw) ||
      typeof sw.period !== 'number' ||
      !Number.isFinite(sw.period) ||
      sw.period <= 0 ||
      typeof sw.nutrientAmp !== 'number' ||
      !Number.isFinite(sw.nutrientAmp) ||
      typeof sw.hazardAmp !== 'number' ||
      !Number.isFinite(sw.hazardAmp)
    ) {
      return {
        accepted: false,
        reason: 'nan_param',
        details: 'Parameter seasonalWave contains missing, non-finite, or non-positive period values',
        elapsedMs: Number((performance.now() - startWall).toFixed(2)),
        msPerTick: 0,
        finalPopulation: 0,
        minPopulation: 0,
        nanDetected: true,
      };
    }
  }

  // Gate 1B & 2: Static AST validation + single-pass sandboxed compilation + probe execution
  let customHook: EcologyRuleHook | null = null;
  if (patch.customRuleCode !== undefined) {
    if (typeof patch.customRuleCode !== 'string') {
      return {
        accepted: false,
        reason: 'syntax_error',
        details: 'customRuleCode must be a string',
        elapsedMs: Number((performance.now() - startWall).toFixed(2)),
        msPerTick: 0,
        finalPopulation: 0,
        minPopulation: 0,
        nanDetected: false,
      };
    }
    const { result: astResult, program } = parseAndValidateProgram(patch.customRuleCode);
    if (!astResult.valid || !program) {
      return {
        accepted: false,
        reason: astResult.reason ?? 'syntax_error',
        details: astResult.errors.join('; '),
        elapsedMs: Number((performance.now() - startWall).toFixed(2)),
        msPerTick: 0,
        finalPopulation: 0,
        minPopulation: 0,
        nanDetected: false,
      };
    }

    try {
      customHook = compileParsedProgram(program, DEFAULT_MAX_OPS_PER_CALL);
      const probeOut = customHook(
        Object.freeze({
          tick: 0,
          population: 50,
          meanNutrients: 0.25,
          meanPheromones: 0.05,
          meanHazard: 0.05,
          herbivoreRatio: 0.6,
          carnivoreRatio: 0.2,
          objectInteractions: 0,
        }),
      );
      if (probeOut) {
        for (const [k, v] of Object.entries(probeOut)) {
          if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v))) {
            return {
              accepted: false,
              reason: 'nan_instability',
              details: `Rule returned non-finite value ${k}=${String(v)}`,
              elapsedMs: Number((performance.now() - startWall).toFixed(2)),
              msPerTick: 0,
              finalPopulation: 0,
              minPopulation: 0,
              nanDetected: true,
            };
          }
        }
      }
    } catch (err) {
      return {
        accepted: false,
        reason: classifyRuleError(err),
        details: err instanceof Error ? err.message : String(err),
        elapsedMs: Number((performance.now() - startWall).toFixed(2)),
        msPerTick: 0,
        finalPopulation: 0,
        minPopulation: 0,
        nanDetected: false,
      };
    }
  }

  // Gate 3: Headless sandbox run (anti-extinction disabled so toxic rules cannot hide collapse; capped dimensions for responsive evaluation)
  const trialWidth = Math.min(baseConfig.width, SANDBOX_MAX_WIDTH);
  const trialHeight = Math.min(baseConfig.height, SANDBOX_MAX_HEIGHT);
  const engine = new SimulationEngine({
    width: trialWidth,
    height: trialHeight,
    seed: options.seed ?? baseConfig.seed,
    preset: baseConfig.preset,
    initialPopulation: 50,
  });

  const mergedParams: FieldParams = cloneFieldParams(baseConfig.fieldParams);
  engine.applySafeRulePatch(patch, customHook, mergedParams);

  let minPop = engine.creatures.length;
  const batchSize = 25;
  let ranTicks = 0;

  let lastStats: GridStats | undefined;
  while (ranTicks < trialTicks) {
    const stepNow = Math.min(batchSize, trialTicks - ranTicks);
    for (let s = 0; s < stepNow; s++) {
      engine.step(1);
      ranTicks++;
      if (engine.creatures.length < minPop) {
        minPop = engine.creatures.length;
      }
      if (engine.lastRuleError) break;
    }

    const elapsedSoFar = performance.now() - startWall;
    if (elapsedSoFar > timeoutMs) {
      return {
        accepted: false,
        reason: 'timeout',
        details: `Sandbox exceeded wall-clock limit (${elapsedSoFar.toFixed(0)}ms > ${timeoutMs}ms)`,
        elapsedMs: Number(elapsedSoFar.toFixed(2)),
        msPerTick: Number((elapsedSoFar / Math.max(1, ranTicks)).toFixed(3)),
        finalPopulation: engine.creatures.length,
        minPopulation: minPop,
        nanDetected: false,
      };
    }

    if (engine.lastRuleError) {
      const errReason =
        engine.lastRuleError === 'nan_output'
          ? 'nan_instability'
          : /timed out/i.test(engine.lastRuleError)
            ? 'timeout'
            : 'runtime_error';
      return {
        accepted: false,
        reason: errReason,
        details: `Sandbox rule runtime error: ${engine.lastRuleError}`,
        elapsedMs: Number(elapsedSoFar.toFixed(2)),
        msPerTick: Number((elapsedSoFar / Math.max(1, ranTicks)).toFixed(3)),
        finalPopulation: engine.creatures.length,
        minPopulation: minPop,
        nanDetected: errReason === 'nan_instability',
      };
    }

    const stats = engine.grid.computeStats();
    lastStats = stats;
    let hasNan =
      !Number.isFinite(stats.meanNutrients) ||
      !Number.isFinite(stats.meanPheromones) ||
      !Number.isFinite(stats.meanHazard) ||
      !Number.isFinite(stats.meanCarcass) ||
      !Number.isFinite(stats.meanFloraDefense) ||
      !Number.isFinite(stats.meanFertility) ||
      !Number.isFinite(stats.meanTemperature) ||
      !Number.isFinite(stats.totalNutrients);
    if (!hasNan) {
      for (let i = 0; i < engine.creatures.length; i++) {
        const c = engine.creatures[i];
        if (
          !Number.isFinite(c.x) ||
          !Number.isFinite(c.y) ||
          !Number.isFinite(c.vx) ||
          !Number.isFinite(c.vy) ||
          !Number.isFinite(c.angle) ||
          !Number.isFinite(c.energy) ||
          !Number.isFinite(c.gutFill) ||
          !Number.isFinite(c.health) ||
          !Number.isFinite(c.somaticMaturity) ||
          !Number.isFinite(c.gestationEnergy)
        ) {
          hasNan = true;
          break;
        }
      }
    }
    if (!hasNan) {
      for (let i = 0; i < engine.rigidObjects.length; i++) {
        const o = engine.rigidObjects[i];
        if (
          !Number.isFinite(o.x) ||
          !Number.isFinite(o.y) ||
          !Number.isFinite(o.vx) ||
          !Number.isFinite(o.vy) ||
          !Number.isFinite(o.angle) ||
          !Number.isFinite(o.angularVelocity)
        ) {
          hasNan = true;
          break;
        }
      }
    }

    if (hasNan) {
      return {
        accepted: false,
        reason: 'nan_instability',
        details: 'Detected NaN/Infinity in world fields or organism state during sandbox trial',
        elapsedMs: Number(elapsedSoFar.toFixed(2)),
        msPerTick: Number((elapsedSoFar / Math.max(1, ranTicks)).toFixed(3)),
        finalPopulation: engine.creatures.length,
        minPopulation: minPop,
        nanDetected: true,
      };
    }
  }

  const totalElapsed = performance.now() - startWall;
  const msPerTick = totalElapsed / Math.max(1, ranTicks);
  const finalPop = engine.creatures.length;
  const metrics = computeOpenEndedMetrics(engine, lastStats);

  if (msPerTick > maxMsPerTick) {
    return {
      accepted: false,
      reason: 'performance_budget_exceeded',
      details: `Speed ${msPerTick.toFixed(2)}ms/tick exceeded budget ${maxMsPerTick}ms/tick`,
      metrics,
      elapsedMs: Number(totalElapsed.toFixed(2)),
      msPerTick: Number(msPerTick.toFixed(3)),
      finalPopulation: finalPop,
      minPopulation: minPop,
      nanDetected: false,
    };
  }

  // Gate 4: Ecological survival / non-collapse check
  if (finalPop < minSurvivingPop || minPop < minFloorPop) {
    return {
      accepted: false,
      reason: 'rapid_extinction',
      details: `Population collapsed rapidly (min=${minPop}, final=${finalPop}, required>=${minFloorPop}/${minSurvivingPop})`,
      metrics,
      elapsedMs: Number(totalElapsed.toFixed(2)),
      msPerTick: Number(msPerTick.toFixed(3)),
      finalPopulation: finalPop,
      minPopulation: minPop,
      nanDetected: false,
    };
  }

  return {
    accepted: true,
    reason: 'passed',
    details: `Passed sandbox (${ranTicks} ticks in ${totalElapsed.toFixed(1)}ms, POP=${finalPop}, score=${metrics.compositeScore})`,
    metrics,
    elapsedMs: Number(totalElapsed.toFixed(2)),
    msPerTick: Number(msPerTick.toFixed(3)),
    finalPopulation: finalPop,
    minPopulation: minPop,
    nanDetected: false,
  };
}
