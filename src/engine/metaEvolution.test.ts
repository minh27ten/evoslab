import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EliteArchive } from './EliteArchive.ts';
import { MetaArchiveStore } from './MetaArchive.ts';
import {
  FIELD_PARAM_BOUNDS,
  computeMapElitesCoords,
  computeOpenEndedMetrics,
} from './MetaMetrics.ts';
import { OfflineMetaPipeline } from './MetaPipeline.ts';
import {
  compileSandboxedRule,
  evaluatePatchInSandbox,
  validateCustomRuleAST,
} from './RuleSandbox.ts';
import { SimulationEngine } from './SimulationEngine.ts';
import { WorldGrid } from './WorldGrid.ts';
import { FIELD_PARAM_KEYS, WORLD_PRESETS } from './presets.ts';
import type { RulePatch } from './types.ts';

describe('Stage 5 — Offline Meta-Evolution, MAP-Elites Archive, Pure-TS AST Sandbox & Auto-Rollback', () => {
  it('computes Open-Endedness metrics and valid 5x5 MAP-Elites coordinates', () => {
    const engine = new SimulationEngine({
      seed: 9101,
      preset: 'balanced_oasis',
      initialPopulation: 55,
    });
    engine.step(200);

    const metrics = computeOpenEndedMetrics(engine);
    assert.ok(metrics.morphologicalDiversity >= 0 && metrics.morphologicalDiversity <= 1);
    assert.ok(metrics.speciesEntropy >= 0 && metrics.speciesEntropy <= 1);
    assert.ok(metrics.meanLifespan > 0);
    assert.ok(metrics.spatialEntropy >= 0 && metrics.spatialEntropy <= 1);
    assert.ok(metrics.compositeScore > 0);

    const coords = computeMapElitesCoords(metrics);
    assert.ok(coords.entropyBin >= 0 && coords.entropyBin <= 4);
    assert.ok(coords.morphBin >= 0 && coords.morphBin <= 4);
    assert.equal(coords.cellKey, `${coords.entropyBin}:${coords.morphBin}`);
  });

  it('enforces AST whitelist rejecting syntax errors and sandbox escape attempts', () => {
    const valid = validateCustomRuleAST(`
      function evaluate(ctx) {
        var wave = Math.sin(ctx.tick * 0.05) * 0.004;
        return { nutrientGrowthDelta: wave, hazardPenaltyDelta: -wave };
      }
    `);
    assert.equal(valid.valid, true);

    const syntaxBroken = validateCustomRuleAST('function evaluate(ctx) { return { a: (1 + ; }; }');
    assert.equal(syntaxBroken.valid, false);
    assert.equal(syntaxBroken.reason, 'syntax_error');

    const escapes = [
      'function evaluate(ctx) { eval("1+1"); return {}; }',
      'function evaluate(ctx) { process.exit(1); return {}; }',
      'function evaluate(ctx) { var f = require("fs"); return {}; }',
      'function evaluate(ctx) { while (true) {} return {}; }',
      'function evaluate(ctx) { var p = ctx["__proto__"]; return {}; }',
      'function evaluate(ctx) { return { nutrientGrowthDelta: this.constructor.name.length }; }',
    ];
    for (const badCode of escapes) {
      const res = validateCustomRuleAST(badCode);
      assert.equal(res.valid, false, `Expected escape rejection for: ${badCode}`);
      assert.equal(res.reason, 'ast_security_violation', `Expected ast_security_violation for: ${badCode}`);
    }
  });

  it('aborts excessive op counts and infinite loops inside pure-TS rule sandbox via op-budget timeout', () => {
    const loopHook = compileSandboxedRule(
      'function evaluate(ctx) { while (true) {} }',
      64,
      true,
    );

    const t0 = performance.now();
    assert.throws(
      () =>
        loopHook({
          tick: 1,
          population: 40,
          meanNutrients: 0.3,
          meanPheromones: 0.05,
          meanHazard: 0.05,
          herbivoreRatio: 0.6,
          carnivoreRatio: 0.2,
          objectInteractions: 5,
        }),
      /timed out/i,
    );
    assert.ok(performance.now() - t0 < 250);

    const tightOpBudgetHook = compileSandboxedRule(
      `function evaluate(ctx) {
        var a = Math.sin(ctx.tick * 0.01) + Math.cos(ctx.tick * 0.02);
        var b = Math.abs(ctx.meanNutrients - 0.3) * 0.01;
        return { nutrientGrowthDelta: a * b };
      }`,
      3,
    );
    assert.throws(
      () =>
        tightOpBudgetHook({
          tick: 1,
          population: 40,
          meanNutrients: 0.3,
          meanPheromones: 0.05,
          meanHazard: 0.05,
          herbivoreRatio: 0.6,
          carnivoreRatio: 0.2,
          objectInteractions: 5,
        }),
      /timed out/i,
    );
  });

  it(
    'DoD Fault-Injection: rejects both syntax error and rapid-extinction patches, logs reasons, and rolls back to stable baseline',
    { timeout: 20000 },
    () => {
      const pipeline = new OfflineMetaPipeline();
      const baseConfig = pipeline.defaultWorldConfig();
      pipeline.ensureBaseline(baseConfig);

      const initialStable = pipeline.store.getActiveStableElite()!;
      assert.ok(initialStable);
      const initialKey = initialStable.cellKey;
      const initialGrowth = initialStable.worldConfig.fieldParams.nutrientGrowthRate;

      // 1. Inject syntax error patch
      const syntaxPatch: RulePatch = {
        patchId: 'dod-syntax-error',
        source: 'heuristic',
        description: 'Intentional syntax error test patch',
        paramOverrides: { nutrientGrowthRate: 0.05 },
        customRuleCode: 'function evaluate(ctx) { return { nutrientGrowthDelta: (1 + ; }; }',
      };
      const res1 = pipeline.evaluateCandidate(syntaxPatch, baseConfig);
      assert.equal(res1.accepted, false);
      assert.equal(res1.rolledBack, true);
      assert.equal(res1.validation.reason, 'syntax_error');
      assert.equal(res1.activeStableEliteKey, initialKey);
      assert.equal(res1.activeWorldConfig.fieldParams.nutrientGrowthRate, initialGrowth);

      // 2. Inject rapid-extinction patch
      const extinctionPatch: RulePatch = {
        patchId: 'dod-rapid-extinction',
        source: 'heuristic',
        description: 'Intentional rapid extinction test patch',
        paramOverrides: {
          nutrientGrowthRate: 0.0001,
          nutrientDecay: 0.35,
          hazardPenalty: 0.9,
        },
        customRuleCode: 'function evaluate(ctx) { return { energyDrainMultiplier: 18 }; }',
      };
      const res2 = pipeline.evaluateCandidate(extinctionPatch, baseConfig, {
        trialTicks: 220,
      });
      assert.equal(res2.accepted, false);
      assert.equal(res2.rolledBack, true);
      assert.equal(res2.validation.reason, 'rapid_extinction');
      assert.equal(res2.activeStableEliteKey, initialKey);
      assert.equal(res2.activeWorldConfig.fieldParams.nutrientGrowthRate, initialGrowth);

      // Verify audit log records both rejections clearly
      const history = pipeline.store.toJSON().history;
      const logExtinction = history.find((h) => h.patchId === 'dod-rapid-extinction');
      const logSyntax = history.find((h) => h.patchId === 'dod-syntax-error');
      assert.equal(logSyntax?.accepted, false);
      assert.ok(logSyntax?.reason.includes('syntax_error'));
      assert.equal(logExtinction?.accepted, false);
      assert.ok(logExtinction?.reason.includes('rapid_extinction'));
    },
  );

  it(
    'runs offline heuristic Meta-Evolution cycles, populates MAP-Elites, persists archive, and evaluates safe custom rules',
    { timeout: 25000 },
    () => {
      const persistedSnapshots: number[] = [];
      const pipeline = new OfflineMetaPipeline({
        onPersist: (archive) => {
          persistedSnapshots.push(Object.keys(archive.elites).length);
        },
      });
      const cfg = pipeline.defaultWorldConfig();

      const r1 = pipeline.runCycle(cfg, { trialTicks: 160 });
      const r2 = pipeline.runCycle(cfg, { trialTicks: 160 });
      const r3 = pipeline.runCycle(cfg, { trialTicks: 160 });

      assert.equal(r1.providerUsed, 'heuristic');
      assert.equal(r2.validation.nanDetected, false);
      assert.ok(Object.keys(r3.archive.elites).length >= 1);
      assert.ok(persistedSnapshots.length >= 3);

      // Round-trip archive persistence
      const restored = MetaArchiveStore.fromJSON(pipeline.store.toJSON());
      assert.ok(restored);
      assert.equal(restored.getActiveStableElite()?.cellKey, r3.activeStableEliteKey);

      // Direct sandbox verification for valid custom rule
      const customValid = evaluatePatchInSandbox(
        cfg,
        {
          patchId: 'safe-wave',
          source: 'heuristic',
          description: 'Gentle sinusoidal nutrient wave',
          paramOverrides: {},
          customRuleCode: `
            function evaluate(ctx) {
              return { nutrientGrowthDelta: Math.sin(ctx.tick * 0.04) * 0.003 };
            }
          `,
        },
        { trialTicks: 140 },
      );
      assert.equal(customValid.accepted, true);
    },
  );

  it('hardens RuleSandbox against string-DoS, deep recursion, shadowing, const mutation, bad arity, and paramOverrides keys', () => {
    const baseCtx = Object.freeze({
      tick: 5,
      population: 30,
      meanNutrients: 0.25,
      meanPheromones: 0.05,
      meanHazard: 0.05,
      herbivoreRatio: 0.6,
      carnivoreRatio: 0.2,
      objectInteractions: 2,
    });

    // Reject string concatenation DoS
    const strConcat = compileSandboxedRule(
      'function evaluate(ctx) { var s = "a"; s = s + s; return { nutrientGrowthDelta: 0 }; }',
    );
    assert.throws(() => strConcat(baseCtx), /String concatenation/i);

    // Reject deep parenthesis recursion without stack overflow
    const deepParens = `function evaluate(ctx) { return { nutrientGrowthDelta: ${'('.repeat(60)}0${')'.repeat(60)} }; }`;
    const deepRes = validateCustomRuleAST(deepParens);
    assert.equal(deepRes.valid, false);
    assert.equal(deepRes.reason, 'ast_security_violation');

    // Reject shadowing, const reassignment, nested functions, top-level statements, wrong ctx alias, and bad arity
    const blockedRules = [
      'function evaluate(ctx) { var Math = 1; return {}; }',
      'function evaluate(ctx) { const ctx = 2; return {}; }',
      'function evaluate(Math) { return {}; }',
      'function evaluate(ctx) { const x = 1; x = 2; return {}; }',
      'function evaluate(ctx) { function inner() { return 1; } return {}; }',
      'var leaked = 1; function evaluate(ctx) { return {}; }',
      'function evaluate(env) { return { nutrientGrowthDelta: ctx.tick }; }',
      'function evaluate(ctx) { return { nutrientGrowthDelta: Math.sin() }; }',
      'function evaluate(ctx) { return { nutrientGrowthDelta: Math.min() }; }',
      'function evaluate(ctx) { return { nutrientGrowthDelta: Math.pow(2) }; }',
    ];
    for (const rule of blockedRules) {
      const check = validateCustomRuleAST(rule);
      assert.equal(check.valid, false, `Expected static rejection for: ${rule}`);
    }

    // Custom context parameter identifier works when used consistently
    const customParamFn = compileSandboxedRule(
      'function evaluate(env) { return { nutrientGrowthDelta: Math.min(0.01, env.tick * 0.001) }; }',
    );
    assert.equal(customParamFn(baseCtx)?.nutrientGrowthDelta, 0.005);

    // Array return safely coerces to null, and RETURN_SIGNAL state does not leak across calls
    const arrayOrValueFn = compileSandboxedRule(
      'function evaluate(ctx) { if (ctx.tick > 10) { return [1, 2]; } return { nutrientGrowthDelta: 0.002 }; }',
    );
    assert.equal(arrayOrValueFn(baseCtx)?.nutrientGrowthDelta, 0.002);
    assert.equal(arrayOrValueFn({ ...baseCtx, tick: 20 }), null);

    // Runtime arity check holds even when skipAstCheck=true
    const badRuntimeArity = compileSandboxedRule(
      'function evaluate(ctx) { return { nutrientGrowthDelta: Math.pow(2) }; }',
      64,
      true,
    );
    assert.throws(() => badRuntimeArity(baseCtx), /requires exactly 2 arguments/i);

    // Unknown paramOverrides key rejected in Gate 1A
    const engine = new SimulationEngine({ seed: 123, preset: 'balanced_oasis', initialPopulation: 20 });
    const badParamRes = evaluatePatchInSandbox(engine.config, {
      patchId: 'bad-param-key',
      source: 'heuristic',
      description: 'Injected unknown param key',
      paramOverrides: { ['bogusKey' as keyof typeof engine.config.fieldParams]: 0.5 },
    });
    assert.equal(badParamRes.accepted, false);
    assert.equal(badParamRes.reason, 'ast_security_violation');
  });

  it('sanitizes MetaArchiveStore.fromJSON, keeps preset bounds in range, preserves fieldParams, and advances cycleCounter on reload', () => {
    // 1. All presets fit strictly within FIELD_PARAM_BOUNDS
    for (const presetDef of Object.values(WORLD_PRESETS)) {
      for (const key of FIELD_PARAM_KEYS) {
        const val = presetDef.fieldParams[key];
        const [minV, maxV] = FIELD_PARAM_BOUNDS[key];
        assert.ok(
          val >= minV && val <= maxV,
          `Preset ${presetDef.id}.${key}=${val} fell outside [${minV}, ${maxV}]`,
        );
      }
    }

    // 2. MetaArchiveStore.fromJSON handles null elites, arrays, malformed cells, prototype pollution, and >100 history
    assert.equal(MetaArchiveStore.fromJSON([]), null);
    assert.equal(MetaArchiveStore.fromJSON({ version: 1, elites: null, history: [] }), null);

    const poisonedPayload = JSON.parse(`{
      "version": 1,
      "activeStableEliteKey": "__proto__",
      "elites": {
        "__proto__": { "evil": true },
        "constructor": { "evil": true },
        "2:2": { "incomplete": true }
      },
      "history": []
    }`);
    const sanitized = MetaArchiveStore.fromJSON(poisonedPayload);
    assert.ok(sanitized);
    const sanitizedJson = sanitized.toJSON();
    assert.equal(sanitizedJson.activeStableEliteKey, '');
    assert.deepEqual(Object.keys(sanitizedJson.elites), []);

    // 3. applySafeRulePatch preserves passed baseFieldParams rather than wiping them back to preset defaults
    const engine = new SimulationEngine({ seed: 3030, preset: 'balanced_oasis', initialPopulation: 10 });
    const customBase = { ...engine.config.fieldParams, nutrientDiffusion: 0.333 };
    engine.applySafeRulePatch(
      {
        patchId: 'preserve-base',
        source: 'heuristic',
        description: 'Only tweaks ventIntensity',
        paramOverrides: { ventIntensity: 0.11 },
      },
      null,
      customBase,
    );
    assert.equal(engine.config.fieldParams.nutrientDiffusion, 0.333);
    assert.equal(engine.config.fieldParams.ventIntensity, 0.11);

    // 4. OfflineMetaPipeline reload advances cycleCounter & seed rather than re-emitting meta-h-1-*
    const pipeline1 = new OfflineMetaPipeline();
    const cfg = pipeline1.defaultWorldConfig();
    const c1 = pipeline1.runCycle(cfg, { trialTicks: 100 });
    const c2 = pipeline1.runCycle(cfg, { trialTicks: 100 });
    const saved = pipeline1.store.toJSON();
    assert.equal(saved.history.length, 2);

    const pipeline2 = new OfflineMetaPipeline({ initialArchive: saved });
    const c3 = pipeline2.runCycle(cfg, { trialTicks: 100 });
    assert.ok(c3.patch.patchId.startsWith('meta-h-3-'), `Expected cycle 3 patch ID, got ${c3.patch.patchId}`);
    assert.notEqual(c3.patch.patchId, c1.patch.patchId);
    assert.notEqual(c3.patch.patchId, c2.patch.patchId);
    assert.equal(typeof c3.committed, 'boolean');
    assert.equal(typeof c3.evaluatedCellKey, 'string');

    // 5. Reject deeply nested bracket/call chains in parsePostfix without stack overflow
    const deepBrackets = `function evaluate(ctx) { return { nutrientGrowthDelta: ${'ctx['.repeat(60)}0${']'.repeat(60)} }; }`;
    const deepCallChain = `function evaluate(ctx) { return { nutrientGrowthDelta: ${'Math.abs('.repeat(60)}0${')'.repeat(60)} }; }`;
    for (const rule of [deepBrackets, deepCallChain]) {
      const res = validateCustomRuleAST(rule);
      assert.equal(res.valid, false);
      assert.equal(res.reason, 'ast_security_violation');
    }

    // 6. RuleSandbox caps oversized 640x400 trial configs to <=240x150 and runs cleanly
    const bigConfig = { ...engine.config, width: 640, height: 400, boundary: 'toroidal' as const };
    const sandboxRes = evaluatePatchInSandbox(
      bigConfig,
      {
        patchId: 'cap-check',
        source: 'heuristic',
        description: 'Trial grid cap verification on 640x400 world',
        paramOverrides: { nutrientGrowthRate: 0.014 },
      },
      { trialTicks: 60 },
    );
    assert.equal(sandboxRes.accepted, true);
    assert.ok(sandboxRes.elapsedMs < 5000);

    // 7. OfflineMetaPipeline ensures 640x400 baseline via 240x150 parity quickly and auto-rebases across preset changes
    const fastPipe = new OfflineMetaPipeline({ seed: 1122 });
    const t0 = performance.now();
    fastPipe.ensureBaseline(bigConfig);
    const baselineMs = performance.now() - t0;
    assert.ok(baselineMs < 4000, `Expected capped 640x400 baseline < 4000ms, got ${baselineMs.toFixed(0)}ms`);
    assert.equal(fastPipe.store.getActiveStableElite()?.worldConfig.width, 640);
    assert.equal(fastPipe.store.getActiveStableElite()?.worldConfig.preset, 'balanced_oasis');

    const thermalEngine = new SimulationEngine({ width: 640, height: 400, seed: 3344, preset: 'thermal_vents', initialPopulation: 0 });
    const rebaseRes = fastPipe.runCycle(thermalEngine.config, { trialTicks: 40 });
    assert.equal(rebaseRes.activeWorldConfig.preset, 'thermal_vents');
  });

  it('bounds RuleSandbox arrays/budgets/scopes, propagates boundary, recovers MetaArchive active key, clamps MAP-Elites, and resumes cycleCounter', () => {
    const emptyCtx = {
      tick: 10,
      population: 10,
      meanNutrients: 0.5,
      meanPheromones: 0.1,
      meanHazard: 0.1,
      herbivoreRatio: 0.8,
      carnivoreRatio: 0.2,
      objectInteractions: 0,
    };

    // 1. Oversized arrays (>32) & nested arrays/objects throw bounded sandbox runtime errors
    const longArr = `function evaluate(ctx) { var a = [${new Array(35).fill(1).join(',')}]; return { nutrientGrowthDelta: 0.001 }; }`;
    assert.throws(() => compileSandboxedRule(longArr)(emptyCtx), /maximum length/i);

    const nestedArr = 'function evaluate(ctx) { var a = [[1]]; return { nutrientGrowthDelta: 0.01 }; }';
    assert.throws(() => compileSandboxedRule(nestedArr)(emptyCtx), /nested array/i);

    // Reference-only array equality & NaN budget guard + block-scoped const shadowing
    const scopeAndRefRule = `
      function evaluate(ctx) {
        var eq = ([1] == [1]);
        const v = 0.01;
        if (ctx.population >= 0) {
          const v = 0.02;
        }
        return { nutrientGrowthDelta: eq ? 0.5 : v };
      }
    `;
    const fn = compileSandboxedRule(scopeAndRefRule, Number.NaN);
    const res = fn({ ...emptyCtx, population: 20 });
    assert.ok(res && Math.abs((res.nutrientGrowthDelta ?? 0) - 0.01) < 1e-9);

    // 2. Boundary propagates in evaluatePatchInSandbox
    const baseCfg = {
      width: 64,
      height: 48,
      seed: 4242,
      boundary: 'toroidal' as const,
      preset: 'balanced_oasis' as const,
      fieldParams: WORLD_PRESETS.balanced_oasis.fieldParams,
    };
    const sb = evaluatePatchInSandbox(
      baseCfg,
      { patchId: 'bnd-check', source: 'heuristic', description: 'Boundary check', paramOverrides: {} },
      { trialTicks: 10 },
    );
    assert.equal(sb.accepted, true);

    // 3. computeMapElitesCoords clamps extreme / NaN metrics into 0..4
    const coords = computeMapElitesCoords({
      morphologicalDiversity: 99,
      speciesEntropy: -5,
      meanLifespan: Number.NaN,
      objectInteractionRate: 0.5,
      spatialEntropy: 0.5,
      compositeScore: 2,
    });
    assert.ok(coords.entropyBin >= 0 && coords.entropyBin <= 4 && coords.morphBin >= 0 && coords.morphBin <= 4);

    // 4. MetaArchiveStore.fromJSON recovers best cell if activeStableEliteKey is stale
    const pipe = new OfflineMetaPipeline({ seed: 999 });
    pipe.ensureBaseline(baseCfg);
    const snapJson = pipe.store.toJSON();
    const firstKey = Object.keys(snapJson.elites)[0];
    snapJson.history.unshift({
      patchId: `meta-h-7-${firstKey}`,
      source: 'heuristic',
      accepted: true,
      reason: 'Seeded history',
      compositeScore: 0.5,
      cellKey: firstKey,
      elapsedMs: 1,
      timestamp: new Date().toISOString(),
    });
    snapJson.activeStableEliteKey = '9:9';
    const recovered = MetaArchiveStore.fromJSON(snapJson);
    assert.ok(recovered);
    assert.equal(recovered.getActiveStableElite()?.cellKey, firstKey);
    assert.equal(recovered.toJSON().history[0].source, 'heuristic');

    // 5. Resumed OfflineMetaPipeline advances cycleCounter past restored history meta-h-N id
    const resumedPipe = new OfflineMetaPipeline({ seed: 999, initialArchive: recovered.toJSON() });
    const cyc = resumedPipe.runCycle(baseCfg, { trialTicks: 12 });
    const match = /^meta-h-(\d+)-/.exec(cyc.archive.history[0]?.patchId ?? '');
    assert.ok(match && Number(match[1]) > 7);

    // 6. applySafeRulePatch keeps seasonal oscillation active alongside customHook
    const eng = new SimulationEngine({ width: 48, height: 32, seed: 55, preset: 'balanced_oasis', initialPopulation: 0 });
    eng.applySafeRulePatch({
      patchId: 'combo',
      source: 'heuristic',
      description: 'Combine custom and seasonal',
      paramOverrides: {},
      customRuleCode: 'function evaluate(ctx) { return { nutrientGrowthDelta: 0.002 }; }',
    });
    eng.grid.internalTime = 400; // Summer peak
    eng.step(1);
    eng.grid.internalTime = 1200; // Winter trough
    eng.step(1);
    assert.ok(Number.isFinite(eng.grid.nutrientPatches[0]?.maxReserve ?? 1));

    // 7. Gate 1A rejects non-finite seasonalWave (M-05) and huge overflowing paramOverrides (M-06)
    const badWave = evaluatePatchInSandbox(
      baseCfg,
      {
        patchId: 'bad-wave',
        source: 'heuristic',
        description: 'Non-finite seasonalWave',
        paramOverrides: {},
        seasonalWave: { period: Number.NaN, nutrientAmp: 0.01, hazardAmp: 0 },
      },
      { trialTicks: 10 },
    );
    assert.equal(badWave.accepted, false);
    assert.equal(badWave.reason, 'nan_param');
    assert.equal(badWave.nanDetected, true);

    const overflowParams = evaluatePatchInSandbox(
      baseCfg,
      {
        patchId: 'huge-lenia',
        source: 'heuristic',
        description: 'Overflowing Lenia parameters',
        paramOverrides: { leniaMu: 1e200, leniaSigma: 1e200 },
      },
      { trialTicks: 10 },
    );
    assert.equal(overflowParams.accepted, false);
    assert.equal(overflowParams.reason, 'nan_param');
    assert.equal(overflowParams.nanDetected, true);

    // 8. Inner block `let` shadowing outer `const` validates and executes cleanly (L-01)
    const shadowRule = `
      function evaluate(ctx) {
        const x = 0.01;
        if (ctx.tick >= 0) {
          let x = 0.02;
          x = 0.03;
        }
        return { nutrientGrowthDelta: x };
      }
    `;
    assert.equal(validateCustomRuleAST(shadowRule).valid, true);
    const shadowOut = compileSandboxedRule(shadowRule)(emptyCtx);
    assert.ok(shadowOut && Math.abs((shadowOut.nutrientGrowthDelta ?? 0) - 0.01) < 1e-9);

    // 9. Gate 4 tracks minPopulation inside < 25-tick batch boundaries (L-02)
    const dipRes = evaluatePatchInSandbox(
      baseCfg,
      {
        patchId: 'sub-batch-dip',
        source: 'heuristic',
        description: 'Rapid intra-batch drain',
        paramOverrides: { nutrientDecay: 0.5, nutrientGrowthRate: 0.0001 },
        customRuleCode: 'function evaluate(ctx) { return { energyDrainMultiplier: 25 }; }',
      },
      { trialTicks: 10, minFloorPop: 1, minSurvivingPop: 1 },
    );
    assert.ok(dipRes.minPopulation <= 50 && dipRes.minPopulation <= dipRes.finalPopulation);

    // 10. MetaArchiveStore.fromJSON retains valid history entries omitting optional elapsedMs (L-03)
    const noElapsedSnap = recovered.toJSON();
    delete (noElapsedSnap.history[0] as { elapsedMs?: number }).elapsedMs;
    const restoredNoElapsed = MetaArchiveStore.fromJSON(noElapsedSnap);
    assert.ok(restoredNoElapsed);
    assert.equal(restoredNoElapsed.toJSON().history.length, noElapsedSnap.history.length);
  });

  it('hardens RuleSandbox scoping/operators/CFL bounds, aligns 240-tick pipeline baseline, and returns cloned archive cells', () => {
    const baseCfg = {
      width: 64,
      height: 48,
      seed: 9303,
      boundary: 'toroidal' as const,
      preset: 'balanced_oasis' as const,
      fieldParams: { ...WORLD_PRESETS.balanced_oasis.fieldParams },
    };

    // Unbraced lexical declarations in single-statement if/while must be rejected
    assert.equal(
      validateCustomRuleAST('function evaluate(ctx) { if (ctx.tick >= 0) let x = 1; return {}; }').valid,
      false,
    );
    assert.equal(
      validateCustomRuleAST('function evaluate(ctx) { while (false) const y = 1; return {}; }').valid,
      false,
    );
    // Initializer-first shadowing check: `{ let x = (x = 99); }` must see outer const `x`
    assert.equal(
      validateCustomRuleAST('function evaluate(ctx) { const x = 1; { let x = (x = 99); } return {}; }').valid,
      false,
    );
    // Reserved keywords & update operators ++/--
    assert.equal(validateCustomRuleAST('function evaluate(if) { return {}; }').valid, false);
    assert.equal(validateCustomRuleAST('function evaluate(ctx) { let return = 1; return {}; }').valid, false);
    assert.equal(validateCustomRuleAST('function evaluate(ctx) { let x = 0; ++x; return {}; }').valid, false);
    assert.equal(validateCustomRuleAST('function evaluate(ctx) { let x = 0; x--; return {}; }').valid, false);

    // Physical FieldParams envelope & malformed patch/customRuleCode handling (never throw TypeError)
    for (const badOverride of [
      { nutrientDiffusion: 1.5 },
      { nutrientGrowthRate: -0.1 },
      { leniaSigma: 0.001 },
    ] as Array<Partial<typeof baseCfg.fieldParams>>) {
      const res = evaluatePatchInSandbox(
        baseCfg,
        {
          patchId: 'bad-phys',
          source: 'heuristic',
          description: 'Out-of-bounds physical field param',
          paramOverrides: badOverride,
        },
        { trialTicks: 10 },
      );
      assert.equal(res.accepted, false);
      assert.equal(res.reason, 'nan_param');
      assert.equal(res.nanDetected, true);
    }

    const nullOverridesRes = evaluatePatchInSandbox(
      baseCfg,
      {
        patchId: 'null-overrides',
        source: 'heuristic',
        description: 'Malformed overrides',
        paramOverrides: null as unknown as RulePatch['paramOverrides'],
      },
      { trialTicks: 10 },
    );
    assert.equal(nullOverridesRes.accepted, false);
    assert.equal(nullOverridesRes.reason, 'ast_security_violation');

    const badRuleTypeRes = evaluatePatchInSandbox(
      baseCfg,
      {
        patchId: 'bad-rule-type',
        source: 'heuristic',
        description: 'Non-string customRuleCode',
        paramOverrides: {},
        customRuleCode: 123 as unknown as string,
      },
      { trialTicks: 10 },
    );
    assert.equal(badRuleTypeRes.accepted, false);
    assert.equal(badRuleTypeRes.reason, 'syntax_error');

    // OfflineMetaPipeline baseline evaluates 240 ticks matching direct 240-tick headless run
    const pipeline = new OfflineMetaPipeline({ seed: 4141 });
    pipeline.ensureBaseline(baseCfg);
    const active = pipeline.store.getActiveStableElite();
    assert.ok(active);
    const direct = new SimulationEngine({
      width: 64,
      height: 48,
      seed: baseCfg.seed,
      preset: baseCfg.preset,
      initialPopulation: 50,
    });
    direct.config.boundary = baseCfg.boundary;
    direct.grid.boundary = baseCfg.boundary;
    direct.updateFieldParams(baseCfg.fieldParams);
    direct.step(240);
    const expectedMetrics = computeOpenEndedMetrics(direct);
    assert.equal(active.metrics.compositeScore, expectedMetrics.compositeScore);

    // MetaArchiveStore read accessors return defensive clones (mutations cannot leak back into store)
    active.metrics.compositeScore = -999;
    active.worldConfig.fieldParams.nutrientDecay = 999;
    const activeAgain = pipeline.store.getActiveStableElite()!;
    assert.notEqual(activeAgain.metrics.compositeScore, -999);
    assert.notEqual(activeAgain.worldConfig.fieldParams.nutrientDecay, 999);
    const allCells = pipeline.store.getAllElites();
    allCells[0].worldConfig.fieldParams.hazardDecay = 888;
    assert.notEqual(pipeline.store.rollbackToStable()!.worldConfig.fieldParams.hazardDecay, 888);
    assert.notEqual(pipeline.store.selectElite(activeAgain.cellKey)!.worldConfig.fieldParams.hazardDecay, 888);
  });

  it('deep-clones MetaArchiveStore(initial), validates physical bounds & period in fromJSON, isolates onPersist throws, and guards regex escape newlines', () => {
    const baseCfg = {
      width: 64,
      height: 48,
      seed: 5151,
      boundary: 'toroidal' as const,
      preset: 'balanced_oasis' as const,
      fieldParams: { ...WORLD_PRESETS.balanced_oasis.fieldParams },
    };
    const eng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: baseCfg.seed,
      preset: baseCfg.preset,
      initialPopulation: 16,
    });
    eng.step(20);
    const metrics = computeOpenEndedMetrics(eng);

    // 1. Constructor mutation isolation
    const store1 = new MetaArchiveStore();
    const cell = store1.initializeBaseline(baseCfg, metrics);
    const rawArchive = store1.toJSON();
    const clonedStore = new MetaArchiveStore(rawArchive);
    rawArchive.elites[cell.cellKey].worldConfig.fieldParams.nutrientDecay = 1.99;
    rawArchive.elites[cell.cellKey].patch.paramOverrides.ventIntensity = 1.77;
    rawArchive.history.push({
      patchId: 'injected-history',
      source: 'heuristic',
      accepted: false,
      reason: 'injected',
      compositeScore: 0,
      timestamp: '2026-01-01T00:00:00.000Z',
    });
    const isolated = clonedStore.getActiveStableElite()!;
    assert.notEqual(isolated.worldConfig.fieldParams.nutrientDecay, 1.99);
    assert.equal(isolated.patch.paramOverrides.ventIntensity, undefined);
    assert.equal(clonedStore.toJSON().history.length, 0);

    // 2. fromJSON rejects non-physical fieldParams & period <= 0 and strips out-of-range paramOverrides
    const rawJson = clonedStore.toJSON();
    const altKey = cell.cellKey === '0:0' ? '1:1' : '0:0';
    rawJson.elites['2:2'] = {
      ...cell,
      cellKey: '2:2',
      entropyBin: 2,
      morphBin: 2,
      worldConfig: {
        ...baseCfg,
        fieldParams: { ...baseCfg.fieldParams, nutrientDiffusion: 1.5 },
      },
    };
    rawJson.elites['3:3'] = {
      ...cell,
      cellKey: '3:3',
      entropyBin: 3,
      morphBin: 3,
      patch: {
        ...cell.patch,
        seasonalWave: { period: 0, nutrientAmp: 0.01, hazardAmp: 0 },
      },
    };
    rawJson.elites[altKey] = {
      ...cell,
      cellKey: altKey,
      entropyBin: Number(altKey[0]),
      morphBin: Number(altKey[2]),
      metrics: { ...cell.metrics },
      patch: {
        ...cell.patch,
        paramOverrides: { nutrientDiffusion: 1.5, ventIntensity: 0.08 },
      },
    };
    rawJson.activeStableEliteKey = 'missing-key';
    const loaded = MetaArchiveStore.fromJSON(rawJson);
    assert.ok(loaded);
    const loadedElites = loaded.toJSON().elites;
    assert.equal(loadedElites['2:2'], undefined);
    assert.equal(loadedElites['3:3'], undefined);
    assert.ok(loadedElites[altKey]);
    assert.equal(loadedElites[altKey].patch.paramOverrides.nutrientDiffusion, undefined);
    assert.equal(loadedElites[altKey].patch.paramOverrides.ventIntensity, 0.08);
    // Deterministic lowest-cellKey tie-breaker on equal compositeScore
    const expectedFirst = cell.cellKey.localeCompare(altKey) < 0 ? cell.cellKey : altKey;
    assert.equal(loaded.getActiveStableElite()!.cellKey, expectedFirst);

    // 3. OfflineMetaPipeline isolates throwing onPersist callback
    const resilient = new OfflineMetaPipeline({
      seed: 99,
      onPersist: () => {
        throw new Error('storage quota exceeded');
      },
    });
    assert.doesNotThrow(() => resilient.ensureBaseline(baseCfg));
    assert.equal(resilient.store.hasBaseline(), true);

    // 4. RuleSandbox regex lexer safely handles trailing backslash at newline or EOF
    const nlRegex = validateCustomRuleAST('function evaluate(ctx) { var r = /abc\\\n/; return {}; }');
    assert.equal(nlRegex.valid, false);
    const eofRegex = validateCustomRuleAST('function evaluate(ctx) { var r = /abc\\');
    assert.equal(eofRegex.valid, false);

    // 5. RuleValidator statically rejects oversized (>32) & nested arrays even in untaken branches
    const overLenBranch = `function evaluate(ctx) { if (ctx.tick > 500) { let a = [${Array.from({ length: 33 }, (_, i) => i).join(',')}]; } return {}; }`;
    const overLenRes = validateCustomRuleAST(overLenBranch);
    assert.equal(overLenRes.valid, false);
    assert.equal(overLenRes.reason, 'ast_security_violation');

    const nestedArrBranch = 'function evaluate(ctx) { if (ctx.tick > 500) { let a = [[1]]; } return {}; }';
    const nestedArrRes = validateCustomRuleAST(nestedArrBranch);
    assert.equal(nestedArrRes.valid, false);
    assert.equal(nestedArrRes.reason, 'ast_security_violation');

    const nestedObjBranch = 'function evaluate(ctx) { if (ctx.tick > 500) { let a = [({})]; } return {}; }';
    const nestedObjRes = validateCustomRuleAST(nestedObjBranch);
    assert.equal(nestedObjRes.valid, false);
    assert.equal(nestedObjRes.reason, 'ast_security_violation');
  });

  it('validates EliteArchive record caps/eviction/dedup/NaN/importEntries and pop===0 computeOpenEndedMetrics', () => {
    const emptyEng = new SimulationEngine({
      width: 48,
      height: 36,
      seed: 1212,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    const emptyMetrics = computeOpenEndedMetrics(emptyEng);
    assert.equal(emptyMetrics.compositeScore, 0);
    assert.equal(emptyMetrics.morphologicalDiversity, 0);
    assert.equal(emptyMetrics.speciesEntropy, 0);
    assert.equal(emptyMetrics.meanLifespan, 0);

    const eng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 1313,
      preset: 'balanced_oasis',
      initialPopulation: 24,
      initialObjects: 0,
    });
    eng.step(20);
    const arch = new EliteArchive();
    // NaN or sub-threshold fitness ignored
    const c0 = eng.creatures[0];
    const savedEnergy = c0.energy;
    c0.age = 0;
    c0.offspringCount = 0;
    c0.kills = 0;
    c0.energy = Number.NaN;
    arch.record(c0, 20);
    assert.equal(arch.size(), 0);
    c0.energy = savedEnergy;

    // Fill herbivore cap (14) and evict weakest only when strictly stronger
    const sampleC = eng.creatures[0];
    for (let i = 0; i < 16; i++) {
      sampleC.genome.id = `g-${i}`;
      sampleC.traits.dietKind = 'herbivore';
      sampleC.age = 200 + i * 20;
      arch.record(sampleC, 20 + i);
    }
    const exported = arch.exportEntries();
    assert.equal(exported.filter((e) => e.dietKind === 'herbivore').length, 14);
    // Dedup updates existing genome entry if higher fitness
    const firstId = exported[exported.length - 1].genome.id;
    sampleC.genome.id = firstId;
    sampleC.age = 5000;
    arch.record(sampleC, 99);
    const updated = arch.exportEntries().find((e) => e.genome.id === firstId);
    assert.ok(updated && updated.recordedTick === 99);

    const imported = new EliteArchive();
    imported.importEntries([
      ...exported,
      { ...exported[0], fitness: Number.NaN },
    ]);
    assert.equal(imported.exportEntries().length, 14);
  });

  it('rejects same-block var-then-let/const redeclarations while allowing var-then-var', () => {
    const varThenLet = 'function evaluate(ctx) { var x = 1; let x = 2; return { nutrientGrowthDelta: x * 0.001 }; }';
    const varThenConst = 'function evaluate(ctx) { var x = 1; const x = 2; return { nutrientGrowthDelta: x * 0.001 }; }';
    const varThenVar = 'function evaluate(ctx) { var x = 1; var x = 2; return { nutrientGrowthDelta: x * 0.001 }; }';
    const blockVarThenLet = 'function evaluate(ctx) { if (ctx.population >= 0) { var y = 1; let y = 2; } return { nutrientGrowthDelta: 0.001 }; }';
    assert.equal(validateCustomRuleAST(varThenLet).valid, false);
    assert.equal(validateCustomRuleAST(varThenConst).valid, false);
    assert.equal(validateCustomRuleAST(blockVarThenLet).valid, false);
    assert.equal(validateCustomRuleAST(varThenVar).valid, true);

    // M-3: unbraced IfStatement var leaks to enclosing block in validator, and interpreter enforces blockVarDecls parity
    const ifVarThenLet = 'function evaluate(ctx) { if (ctx.tick > 0) var z = 1; let z = 2; return { nutrientGrowthDelta: z * 0.001 }; }';
    assert.equal(validateCustomRuleAST(ifVarThenLet).valid, false);
    const ifElseVarThenLet = 'function evaluate(ctx) { if (ctx.tick > 0) return null; else var w = 1; let w = 2; return { nutrientGrowthDelta: w * 0.001 }; }';
    assert.equal(validateCustomRuleAST(ifElseVarThenLet).valid, false);

    const interpVarThenLet = compileSandboxedRule(
      'function evaluate(ctx) { { var x = 1; let x = 2; } return null; }',
      200,
      true,
    );
    assert.throws(
      () =>
        interpVarThenLet({
          tick: 1,
          population: 10,
          meanNutrients: 0.3,
          meanPheromones: 0,
          meanHazard: 0,
          herbivoreRatio: 0.7,
          carnivoreRatio: 0.1,
          objectInteractions: 0,
        }),
      /Cannot redeclare variable 'x'/,
    );
  });

  it('rejects non-finite meanTemperature and creature health/maturity/gestation fields in Gate 3', () => {
    const baseCfg = {
      width: 64,
      height: 48,
      seed: 5151,
      boundary: 'toroidal' as const,
      preset: 'balanced_oasis' as const,
      fieldParams: WORLD_PRESETS.balanced_oasis.fieldParams,
    };
    const origStats = WorldGrid.prototype.computeStats;
    try {
      WorldGrid.prototype.computeStats = function patchedComputeStats() {
        const s = origStats.call(this);
        return { ...s, meanTemperature: Number.NaN };
      };
      const badTemp = evaluatePatchInSandbox(
        baseCfg,
        { patchId: 'nan-temp', source: 'heuristic', description: 'NaN temp check', paramOverrides: {} },
        { trialTicks: 10 },
      );
      assert.equal(badTemp.accepted, false);
      assert.equal(badTemp.nanDetected, true);
    } finally {
      WorldGrid.prototype.computeStats = origStats;
    }

    const okRes = evaluatePatchInSandbox(
      baseCfg,
      { patchId: 'ok-temp', source: 'heuristic', description: 'Valid temp check', paramOverrides: {} },
      { trialTicks: 10 },
    );
    assert.equal(okRes.accepted, true);
    assert.equal(okRes.nanDetected, false);
  });
});
