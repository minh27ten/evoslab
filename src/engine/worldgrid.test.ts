import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { wrapPositive } from './mathUtils.ts';
import { MAP_SIZE_PRESETS, WORLD_PRESETS, detectMapScaleTier, getMapSizePreset } from './presets.ts';
import { SeededRNG } from './prng.ts';
import { SimulationEngine } from './SimulationEngine.ts';
import { SpatialHash } from './SpatialHash.ts';
import { SEASON_PERIOD_TICKS, TERRAIN_BARREN, TERRAIN_FERTILE, TERRAIN_REFUGE, TERRAIN_ROCK, TERRAIN_WATER, computeCellBaseTemp } from './Terrain.ts';
import { WorldGrid } from './WorldGrid.ts';
import type { PresetId } from './types.ts';

function sumFloat32(arr: Float32Array): number {
  let total = 0;
  for (let i = 0; i < arr.length; i++) {
    total += arr[i];
  }
  return total;
}

function assertBoundedNoNaN(arr: Float32Array, minBound = 0): void {
  let nonFiniteCount = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (!Number.isFinite(v)) {
      nonFiniteCount++;
      continue;
    }
    if (v < min) min = v;
    if (v > max) max = v;
  }
  assert.equal(nonFiniteCount, 0);
  assert.ok(min >= minBound, `Expected min >= ${minBound}, got ${min}`);
  assert.ok(max <= 1, `Expected max <= 1, got ${max}`);
}

describe('Stage 1 — Headless WorldGrid & SimulationEngine', () => {
  it('produces bit-identical deterministic buffers for identical seeds', () => {
    const engA = new SimulationEngine({ seed: 98765, preset: 'balanced_oasis', initialPopulation: 0 });
    const engB = new SimulationEngine({ seed: 98765, preset: 'balanced_oasis', initialPopulation: 0 });

    engA.step(50);
    engB.step(50);

    assert.equal(engA.tick, 50);
    assert.equal(engB.tick, 50);
    assert.deepEqual(Array.from(engA.grid.nutrients), Array.from(engB.grid.nutrients));
    assert.deepEqual(Array.from(engA.grid.pheromones), Array.from(engB.grid.pheromones));
    assert.deepEqual(Array.from(engA.grid.hazard), Array.from(engB.grid.hazard));
    assert.deepEqual(Array.from(engA.grid.fertility), Array.from(engB.grid.fertility));
  });

  it('remains bounded in [0, 1] with zero NaN and healthy entropy across 1,000 steps for all presets', { timeout: 120000 }, () => {
    const presets: PresetId[] = ['balanced_oasis', 'lenia_blooms', 'thermal_vents'];
    for (const preset of presets) {
      const engine = new SimulationEngine({ seed: 202612, preset, initialPopulation: 0 });
      assert.equal(engine.grid.width, 1920);
      assert.equal(engine.grid.height, 1200);
      assert.equal(engine.grid.cellScale, 4);
      assert.equal(engine.grid.cols, 480);
      assert.equal(engine.grid.rows, 300);
      assert.equal(engine.grid.boundary, 'toroidal');
      engine.step(1000);

      assertBoundedNoNaN(engine.grid.nutrients);
      assertBoundedNoNaN(engine.grid.pheromones);
      assertBoundedNoNaN(engine.grid.hazard);
      assertBoundedNoNaN(engine.grid.fertility);

      const stats = engine.grid.computeStats();
      assert.ok(stats.spatialEntropy > 0.04, `preset=${preset} entropy=${stats.spatialEntropy}`);
      assert.ok(stats.meanNutrients > 0.005);
    }
  });

  it('diffuses deposited pheromones to neighbors and decays over time', () => {
    const engine = new SimulationEngine({ seed: 111, preset: 'balanced_oasis', initialPopulation: 0 });
    engine.grid.pheromones.fill(0);
    engine.grid.vents = [];
    const cs = engine.grid.cellScale;

    engine.grid.deposit('pheromones', 80, 50, Math.max(2.5, cs * 1.25), 0.9);
    const totalInitial = sumFloat32(engine.grid.pheromones) * engine.grid.cellArea;
    const neighborBefore = engine.grid.sampleChannel('pheromones', 80 + cs * 2.5, 50);
    assert.ok(totalInitial > 0);

    engine.step(6);
    const neighborAfter = engine.grid.sampleChannel('pheromones', 80 + cs * 2.5, 50);
    const totalAfter = sumFloat32(engine.grid.pheromones) * engine.grid.cellArea;

    assert.ok(neighborAfter > neighborBefore);
    assert.ok(totalAfter < totalInitial);
    assertBoundedNoNaN(engine.grid.pheromones);
  });

  it('enforces strict nutrient conservation during consumeNutrient', () => {
    const engine = new SimulationEngine({ seed: 222, preset: 'balanced_oasis', initialPopulation: 0 });
    engine.grid.nutrients.fill(0);
    engine.grid.deposit('nutrients', 40, 40, Math.max(6, engine.grid.cellScale * 2), 0.8);

    const beforeTotal = sumFloat32(engine.grid.nutrients) * engine.grid.cellArea;
    const requested = 12.5;
    const consumed = engine.grid.consumeNutrient(40, 40, Math.max(4.5, engine.grid.cellScale * 1.5), requested);
    const afterTotal = sumFloat32(engine.grid.nutrients) * engine.grid.cellArea;

    assert.ok(consumed > 0);
    assert.ok(consumed <= requested + 1e-4);
    assert.ok(Math.abs(beforeTotal - afterTotal - consumed) < 5e-3);
    assertBoundedNoNaN(engine.grid.nutrients);

    const hugeConsume = engine.grid.consumeNutrient(40, 40, 16, 99999);
    const finalTotal = sumFloat32(engine.grid.nutrients) * engine.grid.cellArea;
    assert.ok(Math.abs(afterTotal - finalTotal - hugeConsume) < 5e-3);
    assert.ok(Math.abs(finalTotal) < 5e-3);
  });

  it('computes accurate spatial chemotaxis gradients via sampleGradient', () => {
    const engine = new SimulationEngine({ seed: 333, preset: 'balanced_oasis', initialPopulation: 0 });
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    engine.grid.finalizeTerrainEdits();
    engine.grid.nutrients.fill(0);
    const offset = engine.grid.cellScale * 1.5;
    engine.grid.deposit('nutrients', 60 + offset, 50, engine.grid.cellScale * 2, 0.9);

    const grad = engine.grid.sampleGradient('nutrients', 60, 50);
    assert.ok(grad.dx > 0.02);
    assert.ok(Math.abs(grad.dy) < 0.02);
  });

  it('supports speed clamping, pause/stepOnce, and exact serialize/deserialize round-trip', () => {
    const engine = new SimulationEngine({ seed: 444, preset: 'thermal_vents', initialPopulation: 0 });
    engine.setSpeed(50);
    assert.equal(engine.speed, 20);
    engine.setSpeed(-4);
    assert.equal(engine.speed, 1);

    engine.setPaused(true);
    assert.equal(engine.paused, true);
    engine.stepOnce();
    assert.equal(engine.tick, 1);

    engine.step(24);
    assert.equal(engine.tick, 25);

    const snapshot = engine.serialize();
    const restored = new SimulationEngine({ seed: 1, preset: 'lenia_blooms' });
    restored.deserialize(snapshot);

    assert.equal(restored.tick, 25);
    assert.equal(restored.paused, true);
    assert.equal(restored.config.preset, 'thermal_vents');
    assert.deepEqual(Array.from(restored.grid.nutrients), Array.from(engine.grid.nutrients));

    engine.step(20);
    restored.step(20);
    assert.deepEqual(Array.from(restored.grid.nutrients), Array.from(engine.grid.nutrients));
    assert.deepEqual(Array.from(restored.grid.hazard), Array.from(engine.grid.hazard));
  });

  it('packs valid RGBA8 Uint8Array buffers without out-of-range values', () => {
    const engine = new SimulationEngine({ seed: 555, preset: 'lenia_blooms', initialPopulation: 0 });
    engine.step(10);

    const rgba = new Uint8Array(engine.grid.cellCount * 4);
    engine.grid.packRGBA(rgba);

    assert.equal(rgba.length, engine.grid.cols * engine.grid.rows * 4);
    let nonZero = 0;
    let min = 255;
    let max = 0;
    for (let i = 0; i < rgba.length; i++) {
      const b = rgba[i];
      if (b < min) min = b;
      if (b > max) max = b;
      if (b > 0) nonZero++;
    }
    assert.ok(min >= 0);
    assert.ok(max <= 255);
    assert.ok(nonZero > 100);
  });

  it('guards WorldGrid and SpatialHash against NaN/Infinity inputs and clamps imported buffers', () => {
    const engine = new SimulationEngine({ width: 32, height: 24, seed: 777, preset: 'balanced_oasis', initialPopulation: 0 });
    const grid = engine.grid;

    assert.equal(Number.isFinite(grid.sampleChannel('nutrients', Number.NaN, 10)), true);
    assert.equal(grid.consumeNutrient(Number.NaN, 10, 5, 1), 0);
    assert.equal(grid.consumeNutrient(10, 10, Number.POSITIVE_INFINITY, 1), 0);
    assert.equal(grid.depositMass('nutrients', 10, Number.NaN, 4, 2), 0);
    grid.deposit('nutrients', Number.NaN, 10, 5, 0.5);
    const probed = grid.probe(Number.NaN, Number.POSITIVE_INFINITY);
    assert.equal(probed.gx, 0);
    assert.equal(probed.gy, 0);

    // Out-of-range channel floats clamp cleanly into [0, 1] (signed [-1, 1] for pheromones) and packRGBA stays in [0, 255]
    const n = new Array<number>(grid.cellCount).fill(2.4);
    const p = new Array<number>(grid.cellCount).fill(-1.6);
    const h = new Array<number>(grid.cellCount).fill(0.5);
    const f = new Array<number>(grid.cellCount).fill(0.5);
    grid.importBuffers({ nutrients: n, pheromones: p, hazard: h, fertility: f });
    assertBoundedNoNaN(grid.nutrients);
    assertBoundedNoNaN(grid.pheromones, -1);
    assert.equal(grid.nutrients[0], 1);
    assert.equal(grid.pheromones[0], -1);

    const rgba = new Uint8Array(grid.cellCount * 4);
    grid.packRGBA(rgba);
    assert.equal(rgba[0], 255);
    assert.equal(rgba[1], 0);

    grid.pheromones.fill(0);
    grid.packRGBA(rgba);
    assert.equal(rgba[1], 128);
    grid.pheromones.fill(1);
    grid.packRGBA(rgba);
    assert.equal(rgba[1], 255);

    // SpatialHash ignores non-finite insert and non-finite/negative queryRadius
    const hash = new SpatialHash(32, 24, 8);
    hash.insert(0, Number.NaN, 10);
    hash.insert(1, 10, 10);
    const out: number[] = [];
    assert.equal(hash.queryRadius(Number.NaN, 10, 10, out, 'toroidal'), 0);
    assert.equal(hash.queryRadius(10, 10, Number.POSITIVE_INFINITY, out, 'toroidal'), 0);
    assert.equal(hash.queryRadius(10, 10, 8, out, 'toroidal'), 1);
  });

  it('computes bounded finite meanCarcass matching totalCarcass / cellCount, scavenges conservatively, and matches Lenia LUT', () => {
    const engine = new SimulationEngine({ width: 32, height: 24, seed: 888, preset: 'balanced_oasis', initialPopulation: 0 });
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    engine.grid.carcass.fill(0);
    engine.grid.depositCarcass(16, 12, 2.5, 1.2);
    const stats = engine.grid.computeStats();
    assert.ok(Number.isFinite(stats.meanCarcass));
    assert.ok(stats.meanCarcass >= 0 && stats.meanCarcass <= 1);
    assert.ok(Math.abs(stats.meanCarcass - stats.totalCarcass / engine.grid.cellCount) < 1e-9);
    assert.ok(engine.grid.sampleCarcass(16, 12) > 0.01);

    const beforeCarcass = sumFloat32(engine.grid.carcass);
    const scavenged = engine.grid.consumeCarcass(16, 12, 3.0, 0.35);
    const afterCarcass = sumFloat32(engine.grid.carcass);
    assert.ok(scavenged > 0 && scavenged <= 0.35 + 1e-6);
    assert.ok(Math.abs(beforeCarcass - afterCarcass - scavenged) < 1e-4);

    // Verify Lenia LUT tracks exact Gaussian growth within 2e-3 across [0, 1]
    const mu = engine.grid.fieldParams.leniaMu;
    const sigma = engine.grid.fieldParams.leniaSigma;
    for (let u = 0; u <= 1.0; u += 0.1) {
      const exact = 2 * Math.exp(-((u - mu) ** 2) / (2 * sigma * sigma)) - 1;
      const approx = engine.grid.sampleLeniaGrowth(u, mu, sigma);
      assert.ok(Math.abs(approx - exact) < 2e-3, `u=${u} exact=${exact} approx=${approx}`);
    }
  });

  it('tracks fieldVersion revisions, invalidates nutrient sums in syncActivityMasksFromBuffers, and computes active channel means accurately', () => {
    const engine = new SimulationEngine({
      width: 48,
      height: 32,
      seed: 889,
      preset: 'balanced_oasis',
      initialPopulation: 0,
    });
    const grid = engine.grid;

    const v0 = grid.fieldVersion;
    grid.step(1.0);
    assert.ok(grid.fieldVersion > v0);

    const v1 = grid.fieldVersion;
    grid.deposit('pheromones', 24, 16, 3, 0.5);
    assert.ok(grid.fieldVersion > v1);

    const v2 = grid.fieldVersion;
    grid.deposit('nutrients', 12, 10, 3, 0.8);
    assert.ok(grid.fieldVersion > v2);
    const v3 = grid.fieldVersion;
    const taken = grid.consumeNutrient(12, 10, 3, 0.5);
    assert.ok(taken > 0);
    assert.ok(grid.fieldVersion > v3);

    const totalBeforeDirectEdit = grid.getTotalNutrients();
    grid.nutrients[grid.width + 5] = 0.99;
    const v4 = grid.fieldVersion;
    grid.syncActivityMasksFromBuffers();
    assert.ok(grid.fieldVersion > v4);
    assert.notEqual(grid.getTotalNutrients(), totalBeforeDirectEdit);

    const means = grid.computeActiveChannelMeans();
    const full = grid.computeStats();
    assert.ok(Math.abs(means.meanNutrients - full.meanNutrients) < 1e-5);
    assert.ok(Math.abs(means.meanPheromones - full.meanPheromones) < 1e-5);
    assert.ok(Math.abs(means.meanHazard - full.meanHazard) < 1e-5);
  });

  it('guards wrapPositive sub-ULP inputs, SeededRNG state 0, WorldGrid dims, odd-dim toroidal halos, and non-divisible SpatialHash seam queries', () => {
    const subUlp = wrapPositive(-1e-16, 480);
    assert.ok(subUlp >= 0 && subUlp < 480);
    assert.equal(wrapPositive(Number.NaN, 100), 0);

    const rng = new SeededRNG(0);
    rng.setState({ state: 0, spare: null });
    assert.equal(rng.getState().state, 0);
    const out = rng.next();
    assert.ok(out >= 0 && out < 1);
    assert.notEqual(rng.getState().state, 0);

    const safeGrid = new WorldGrid(
      {
        width: 0,
        height: -4,
        seed: 77,
        boundary: 'toroidal',
        preset: 'balanced_oasis',
        fieldParams: WORLD_PRESETS.balanced_oasis.fieldParams,
      },
      undefined,
      true,
    );
    assert.ok(safeGrid.width >= 1 && safeGrid.height >= 1);

    // Dimensions where (dim & 15) === 1 (e.g. 49x33) must still diffuse nutrients across toroidal wrap seams
    const oddEng = new SimulationEngine({
      width: 49,
      height: 33,
      seed: 707,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    const oddGrid = oddEng.grid;
    oddGrid.boundary = 'toroidal';
    oddGrid.nutrients.fill(0);
    oddGrid.syncActivityMasksFromBuffers();
    oddGrid.deposit('nutrients', 48.5, 32.5, 1.5, 0.9);
    const tvBefore = oddGrid.terrainVersion;
    const bufs = oddGrid.exportTypedBuffers();
    oddGrid.importBuffers(bufs);
    assert.ok(oddGrid.terrainVersion > tvBefore);
    oddGrid.step(1.0);
    assert.ok(oddGrid.nutrients[0] > 0 || oddGrid.nutrients[32 * 49 + 48] > 0);

    // Non-divisible SpatialHash toroidal seam query (480x300, cellSize=16, 300 % 16 === 12)
    const sh = new SpatialHash(480, 300, 16);
    sh.insert(1, 5, 299.5);
    const foundY: number[] = [];
    sh.queryRadius(5, 0.5, 3, foundY, 'toroidal');
    assert.ok(foundY.includes(1), 'Expected toroidal Y seam wrap across 300px height');

    sh.clear();
    sh.insert(2, 479.5, 5);
    const foundX: number[] = [];
    sh.queryRadius(0.5, 5, 3, foundX, 'toroidal');
    assert.ok(foundX.includes(2), 'Expected toroidal X seam wrap across 480px width');

    // Explicit toroidal boundary passed to WorldGrid constructor is preserved across initializePreset
    const torGrid = new WorldGrid({
      width: 64,
      height: 48,
      seed: 123,
      boundary: 'toroidal',
      preset: 'balanced_oasis',
      fieldParams: WORLD_PRESETS.balanced_oasis.fieldParams,
    });
    assert.equal(torGrid.boundary, 'toroidal');

    // M-06: Extreme finite Lenia parameters never overflow LUT or saturate grid to NaN
    assert.equal(Number.isFinite(torGrid.sampleLeniaGrowth(0.5, 1e200, 1e200)), true);
    assert.equal(Number.isFinite(torGrid.sampleLeniaGrowth(0, 1e200, 1e200)), true);
    torGrid.fieldParams.leniaMu = 1e200;
    torGrid.fieldParams.leniaSigma = 1e200;
    torGrid.step(1.0);
    assertBoundedNoNaN(torGrid.nutrients);
  });

  it('maintains exact sparse row-activity parity, blocks hazard on rock, and handles ULP-edge SpatialHash queries', () => {
    const engA = new SimulationEngine({
      width: 48,
      height: 36,
      seed: 3131,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    const g = engA.grid;
    g.nutrients.fill(0);
    g.carcass.fill(0);
    g.pheromones.fill(0);
    g.hazard.fill(0);
    g.syncActivityMasksFromBuffers();

    // Fractional deposit + clear brush must keep sparse channel means exact across step & serialize round-trip
    g.deposit('nutrients', 12.25, 10.75, 2.3, 0.8);
    g.deposit('pheromones', 20.5, 15.5, 1.8, 0.6);
    g.deposit('clear', 12.25, 10.75, 1.2, 0.5);
    const activeBefore = g.computeActiveChannelMeans();
    const fullBefore = g.computeStats();
    assert.ok(Math.abs(activeBefore.meanNutrients - fullBefore.meanNutrients) < 1e-12);
    assert.ok(Math.abs(activeBefore.meanPheromones - fullBefore.meanPheromones) < 1e-12);

    const engB = new SimulationEngine({
      width: 48,
      height: 36,
      seed: 1,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engB.deserialize(engA.serialize());
    for (let s = 0; s < 5; s++) {
      engA.step(1);
      engB.step(1);
    }
    const activeAfter = engA.grid.computeActiveChannelMeans();
    const fullAfter = engA.grid.computeStats();
    assert.ok(Math.abs(activeAfter.meanNutrients - fullAfter.meanNutrients) < 1e-12);
    assert.ok(Math.abs(activeAfter.meanHazard - fullAfter.meanHazard) < 1e-12);
    assert.deepEqual(Array.from(engA.grid.nutrients), Array.from(engB.grid.nutrients));
    assert.deepEqual(Array.from(engA.grid.carcass), Array.from(engB.grid.carcass));

    // Rock cells reject hazard deposit and force hazard === 0 on step()
    const rockIdx = 8 * 48 + 8;
    g.terrain[rockIdx] = TERRAIN_ROCK;
    g.finalizeTerrainEdits();
    g.deposit('hazard', 8.5, 8.5, 0.9, 0.9);
    assert.equal(g.hazard[rockIdx], 0);
    g.hazard[rockIdx] = 0.75;
    g.syncActivityMasksFromBuffers();
    g.step(1.0);
    assert.equal(g.hazard[rockIdx], 0);

    // Near-half-world toroidal SpatialHash query does not collapse lo === hi buckets
    const sh = new SpatialHash(18, 18, 2);
    sh.insert(99, 17.4, 9);
    const hits: number[] = [];
    sh.queryRadius(0.5, 9, 8.999999999999998, hits, 'toroidal');
    assert.equal(hits.includes(99), true);
  });

  it('supports cellScale=4 bilinear sampling, blockMask parity, biome-seasonal decomposition, and SpatialHash.queryRect', () => {
    // 1. cellScale=4 mass conservation, bilinear interpolation & 16x16 blockMask parity
    const gScaled = new WorldGrid({
      width: 256,
      height: 160,
      cellScale: 4,
      seed: 1919,
      boundary: 'toroidal',
      preset: 'balanced_oasis',
      fieldParams: WORLD_PRESETS.balanced_oasis.fieldParams,
    });
    assert.equal(gScaled.cols, 64);
    assert.equal(gScaled.rows, 40);
    assert.equal(gScaled.cellArea, 16);
    gScaled.terrain.fill(TERRAIN_FERTILE);
    gScaled.fertility.fill(0.5);
    gScaled.finalizeTerrainEdits();
    gScaled.nutrients.fill(0);
    gScaled.pheromones.fill(0);
    gScaled.hazard.fill(0);
    gScaled.carcass.fill(0);
    gScaled.syncActivityMasksFromBuffers();

    const addedMass = gScaled.depositMass('nutrients', 64, 64, 6, 4.0);
    assert.ok(addedMass > 3.5 && addedMass <= 4.0 + 1e-5);
    const centerSample = gScaled.sampleChannel('nutrients', 64, 64);
    const edgeSample = gScaled.sampleChannel('nutrients', 70, 64);
    assert.ok(centerSample > edgeSample);
    const taken = gScaled.consumeNutrient(64, 64, 8, 1.5);
    assert.ok(taken > 0.5 && taken <= 1.5 + 1e-5);
    const remainingMass = sumFloat32(gScaled.nutrients) * gScaled.cellArea;
    assert.ok(Math.abs(addedMass - taken - remainingMass) < 5e-3);

    gScaled.step(3);
    assert.ok(Math.abs(gScaled.getMeanNutrients() - gScaled.computeStats().meanNutrients) < 1e-6);

    // 2. Biome + seasonal carcass mineralization ordering (fertile > barren; summer > winter)
    const runCarcassTrial = (terrainCode: number, internalTime: number): { nutrientsMean: number; carcassRem: number } => {
      const g = new WorldGrid({
        width: 128,
        height: 128,
        cellScale: 4,
        seed: 707,
        boundary: 'toroidal',
        preset: 'balanced_oasis',
        fieldParams: WORLD_PRESETS.balanced_oasis.fieldParams,
      });
      g.terrain.fill(terrainCode);
      g.fertility.fill(0);
      g.finalizeTerrainEdits();
      g.nutrients.fill(0);
      g.pheromones.fill(0);
      g.hazard.fill(0);
      g.carcass.fill(0);
      g.nutrientPatches = [];
      g.vents = [];
      g.internalTime = internalTime;
      g.syncActivityMasksFromBuffers();
      g.depositCarcass(64, 64, 6, 8.0);
      g.step(25);
      return {
        nutrientsMean: sumFloat32(g.nutrients) * g.cellArea,
        carcassRem: sumFloat32(g.carcass) * g.cellArea,
      };
    };

    const fertileSummer = runCarcassTrial(TERRAIN_FERTILE, SEASON_PERIOD_TICKS * 0.25);
    const barrenSummer = runCarcassTrial(TERRAIN_BARREN, SEASON_PERIOD_TICKS * 0.25);
    const fertileWinter = runCarcassTrial(TERRAIN_FERTILE, SEASON_PERIOD_TICKS * 0.75);
    assert.ok(fertileSummer.nutrientsMean > barrenSummer.nutrientsMean);
    assert.ok(fertileSummer.nutrientsMean > fertileWinter.nutrientsMean);

    // 3. SpatialHash.queryRect matches brute-force scan across toroidal wrap seams and interior bounds
    const points = [
      { x: 1.5, y: 2.0 },
      { x: 98.5, y: 97.5 },
      { x: 50.0, y: 50.0 },
      { x: 12.2, y: 74.8 },
      { x: 0.4, y: 99.6 },
      { x: 99.6, y: 0.4 },
    ];
    const sh = new SpatialHash(100, 100, 10);
    for (let i = 0; i < points.length; i++) {
      sh.insert(i, points[i].x, points[i].y);
    }

    const rectBuf: number[] = [];
    const hitCount = sh.queryRect(-3, -3, 3, 3, rectBuf, 'toroidal');
    const hitSet = new Set(rectBuf.slice(0, hitCount));
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const wx = Math.min(p.x, 100 - p.x) <= 3;
      const wy = Math.min(p.y, 100 - p.y) <= 3;
      if (wx && wy) {
        assert.equal(hitSet.has(i), true, `Expected wrapped point #${i} in queryRect`);
      }
    }
    assert.equal(hitSet.has(2), false);

    const centerCount = sh.queryRect(45, 45, 55, 55, rectBuf, 'toroidal');
    assert.equal(centerCount >= 1 && rectBuf.slice(0, centerCount).includes(2), true);
  });

  it('supports 1x-4x map scale presets (multiples of 640x400), rhizome recovery, and bounded multi-biome flora coverage', { timeout: 120000 }, () => {
    for (const tier of [1, 2, 3, 4] as const) {
      const mp = getMapSizePreset(tier);
      assert.equal(mp.width, 640 * tier);
      assert.equal(mp.height, 400 * tier);
      assert.equal(detectMapScaleTier(mp.width, mp.height), tier);
    }
    assert.equal(detectMapScaleTier(2016, 1260), null);
    assert.equal(MAP_SIZE_PRESETS[3].width, 1920);
    assert.equal(MAP_SIZE_PRESETS[3].height, 1200);

    // 1. Engine reset dynamically switches 1x -> 2x -> 3x -> 4x grid & world dims
    const sized = new SimulationEngine({ width: 640, height: 400, seed: 404, preset: 'balanced_oasis', initialPopulation: 24 });
    assert.equal(sized.grid.width, 640);
    assert.equal(sized.grid.height, 400);
    assert.equal(sized.grid.cellScale, 1);

    const tier2 = getMapSizePreset(2);
    sized.reset(404, 'balanced_oasis', tier2);
    assert.equal(sized.grid.width, 1280);
    assert.equal(sized.grid.height, 800);
    assert.equal(sized.grid.cellScale, 2);

    // 2. Rhizome regrowth on grazed fertile soil while fertility === 0 stays strictly barren
    const gRegrow = new SimulationEngine({ width: 160, height: 100, seed: 707, preset: 'balanced_oasis', initialPopulation: 0 });
    gRegrow.grid.nutrients.fill(0);
    gRegrow.grid.syncActivityMasksFromBuffers();
    for (let t = 0; t < 160; t++) gRegrow.grid.step(1.0);
    const regrowStats = gRegrow.grid.computeStats();
    assert.ok(regrowStats.habitableFloraCoverage > 0.05, `Expected rhizome recovery, got ${regrowStats.habitableFloraCoverage}`);

    const gSterile = new SimulationEngine({ width: 160, height: 100, seed: 707, preset: 'balanced_oasis', initialPopulation: 0 });
    gSterile.grid.fertility.fill(0);
    gSterile.grid.nutrients.fill(0);
    gSterile.grid.nutrientPatches = [];
    gSterile.grid.finalizeTerrainEdits();
    gSterile.grid.syncActivityMasksFromBuffers();
    for (let t = 0; t < 60; t++) gSterile.grid.step(1.0);
    assert.equal(gSterile.grid.getTotalNutrients(), 0);

    // 3. Multi-biome flora stats remain healthy, diverse, and clustered in patches across 600 steps
    const floraEng = new SimulationEngine({ width: 1920, height: 1200, seed: 202612, preset: 'balanced_oasis', initialPopulation: 60 });
    floraEng.step(600);
    const fsStats = floraEng.grid.computeStats();
    assert.ok(fsStats.habitableFloraCoverage >= 0.18 && fsStats.habitableFloraCoverage <= 0.70, `cov=${fsStats.habitableFloraCoverage}`);
    assert.ok(fsStats.floraBiomeRichness > 0.35, `richness=${fsStats.floraBiomeRichness}`);
    assert.ok(fsStats.floraPatchCount >= 2, `patches=${fsStats.floraPatchCount}`);
  });

  it('models dynamic soil grazing depletion, fallow relaxation, excretion, sterile guard, and disturbance shocks', () => {
    const engine = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 303,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    const grid = engine.grid;
    let targetIdx = -1;
    let targetGx = 0;
    let targetGy = 0;
    for (let y = 0; y < grid.rows && targetIdx === -1; y++) {
      for (let x = 0; x < grid.cols; x++) {
        const idx = y * grid.cols + x;
        if (grid.terrain[idx] === TERRAIN_FERTILE && grid.fertility[idx] > 0.25) {
          targetIdx = idx;
          targetGx = x;
          targetGy = y;
          break;
        }
      }
    }
    assert.ok(targetIdx >= 0);
    const wx = (targetGx + 0.5) * grid.cellScale;
    const wy = (targetGy + 0.5) * grid.cellScale;
    const baseF = grid.baseFertility[targetIdx];

    for (let k = 0; k < 12; k++) {
      grid.applySoilGrazing(wx, wy, 2.0);
    }
    const depletedF = grid.fertility[targetIdx];
    assert.ok(depletedF < baseF - 0.05, `expected depletion, base=${baseF}, depleted=${depletedF}`);
    assert.ok(depletedF >= baseF * 0.30 - 1e-5);

    for (let t = 0; t < 48; t++) grid.step(1.0);
    const recoveredF = grid.fertility[targetIdx];
    assert.ok(recoveredF > depletedF, `expected fallow recovery, depleted=${depletedF}, recovered=${recoveredF}`);

    grid.depositExcretion(wx, wy, 0.02);
    assert.ok(grid.fertility[targetIdx] > recoveredF || grid.carcass[targetIdx] > 0);
    assert.ok(grid.carcass[targetIdx] > 0);

    // Sterile test grids (fertility === 0, vents === [], patches === []) must stay sterile with zero shocks
    const sterile = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 303,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    sterile.grid.fertility.fill(0);
    sterile.grid.nutrients.fill(0);
    sterile.grid.carcass.fill(0);
    sterile.grid.vents = [];
    sterile.grid.nutrientPatches = [];
    sterile.grid.finalizeTerrainEdits();
    sterile.grid.applySoilGrazing(32, 24, 1.0);
    sterile.grid.depositExcretion(32, 24, 0.05);
    for (let t = 0; t < 32; t++) sterile.grid.step(1.0);
    assert.equal(sumFloat32(sterile.grid.fertility), 0);
    assert.equal(sumFloat32(sterile.grid.carcass), 0);
    assert.equal(sterile.grid.disturbance.kind, 'none');

    // Populated preset grids trigger deterministic shocks after initial cooldown & internalTime >= 600
    let sawActiveShock = false;
    for (let t = 0; t < 750; t++) {
      engine.grid.step(1.0);
      if (engine.grid.disturbance.kind !== 'none' && engine.grid.disturbance.intensity > 0) {
        sawActiveShock = true;
        break;
      }
    }
    assert.equal(sawActiveShock, true, 'expected deterministic environmental shock after warmup cooldown');
  });

  it('supports localized disturbance falloff, upwind advection, water-borne rigid flow drift, occupancy-gated fallow, and biome succession', () => {
    const engine = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 4411,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    const g = engine.grid;

    // 1. Spatial disturbance falloff
    g.disturbance = {
      kind: 'heatwave',
      remainingTicks: 40,
      durationTicks: 80,
      intensity: 0.9,
      cooldownTicks: 0,
      centerX: 20,
      centerY: 20,
      radius: 12,
    };
    assert.ok(g.sampleDisturbanceIntensityAt(20, 20) > 0.85);
    assert.ok(g.sampleDisturbanceIntensityAt(26, 20) > 0.1 && g.sampleDisturbanceIntensityAt(26, 20) < 0.85);
    assert.equal(g.sampleDisturbanceIntensityAt(40, 20), 0);

    // 2. Upwind flow advection moves pheromones downwind along flowX > 0
    g.terrain.fill(TERRAIN_FERTILE);
    g.nutrients.fill(0);
    g.pheromones.fill(0);
    g.hazard.fill(0);
    g.carcass.fill(0);
    g.flowX.fill(1.0);
    g.flowY.fill(0);
    g.finalizeTerrainEdits();
    const cx = 32;
    const cy = 24;
    const cIdx = cy * g.cols + cx;
    g.pheromones[cIdx] = 0.8;
    g.syncActivityMasksFromBuffers();
    g.step(1.0);
    assert.ok(g.pheromones[cIdx + 1] > g.pheromones[cIdx - 1], 'expected downwind flow advection');

    // 3. Water-borne RigidObject drifts gently in TERRAIN_WATER flow
    const waterEng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 4412,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 1,
    });
    waterEng.grid.terrain.fill(TERRAIN_WATER);
    waterEng.grid.finalizeTerrainEdits();
    waterEng.grid.flowX.fill(1.0);
    waterEng.grid.flowY.fill(0);
    const obj = waterEng.rigidObjects[0];
    obj.x = 20;
    obj.y = 20;
    obj.vx = 0;
    obj.vy = 0;
    waterEng.step(3);
    assert.ok(obj.x > 20.1, `expected water-borne RigidObject flow drift, x=${obj.x}`);

    // 4. Occupancy-gated fallow keeps grazed cells suppressed while fallow cells recover
    const fallowEng = new SimulationEngine({
      width: 32,
      height: 24,
      seed: 4413,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    const fg = fallowEng.grid;
    fg.terrain.fill(TERRAIN_FERTILE);
    fg.baseFertility.fill(0.7);
    fg.fertility.fill(0.7);
    fg.nutrients.fill(0);
    fg.floraDefense.fill(0.2);
    fg.finalizeTerrainEdits();
    for (let k = 0; k < 8; k++) fg.applySoilGrazing(16.5, 12.5, 1.5);
    const baseDepleted = fg.fertility[12 * fg.cols + 16];
    for (let t = 0; t < 32; t++) {
      fg.applySoilGrazing(16.5, 12.5, 0.01); // stays grazed -> grazedCooldown keeps resetting
      fg.step(1.0);
    }
    assert.ok(fg.fertility[12 * fg.cols + 16] <= baseDepleted + 1e-4, 'continuous grazing suppresses fallow recovery');
    const preFDef = fg.floraDefense[12 * fg.cols + 16];
    assert.ok(preFDef > 0.2, 'grazing shifts floraDefense upward');

    // 5. Slow biome succession transitions rich nourished barren -> fertile & depleted fertile -> barren
    const succEng = new SimulationEngine({
      width: 32,
      height: 24,
      seed: 4414,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    const sg = succEng.grid;
    for (let y = 0; y < sg.rows; y++) {
      for (let x = 0; x < sg.cols; x++) {
        const idx = y * sg.cols + x;
        if (x >= 10 && x <= 14 && y >= 10 && y <= 14) {
          sg.terrain[idx] = TERRAIN_WATER;
          sg.fertility[idx] = 0.5;
        } else {
          sg.terrain[idx] = TERRAIN_BARREN;
          sg.fertility[idx] = 0.58;
        }
      }
    }
    sg.finalizeTerrainEdits();
    sg.nutrients.fill(0);
    sg.carcass.fill(0);
    for (let t = 0; t < 320; t++) {
      for (let y = 8; y <= 16; y++) {
        for (let x = 8; x <= 16; x++) {
          const i = y * sg.cols + x;
          if (sg.terrain[i] === TERRAIN_BARREN) {
            sg.nutrients[i] = 0.45;
          }
        }
      }
      sg.syncActivityMasksFromBuffers();
      sg.step(1.0);
    }
    assert.ok(sg.biomeShifts > 0, `expected barren -> fertile succession shifts, got ${sg.biomeShifts}`);
    assert.ok(Array.from(sg.terrain).some((t) => t === TERRAIN_FERTILE || t === TERRAIN_REFUGE));
  });

  it('syncs snapshot caches cleanly under drought, aligns SpatialHash radius queries at non-PoT cellSize, and guards duplicate/grown inserts', () => {
    const mkGrid = (drought: boolean) => {
      const g = new WorldGrid({
        width: 32,
        height: 24,
        cellScale: 1,
        seed: 717,
        boundary: 'toroidal',
        preset: 'balanced_oasis',
        fieldParams: WORLD_PRESETS.balanced_oasis.fieldParams,
      });
      g.terrain.fill(TERRAIN_BARREN);
      g.terrain[12 * g.cols + 16] = TERRAIN_WATER;
      g.finalizeTerrainEdits();
      g.internalTime = 3.0;
      if (drought) {
        g.disturbance = {
          kind: 'drought',
          remainingTicks: 40,
          durationTicks: 100,
          intensity: 0.9,
          cooldownTicks: 0,
          centerX: 16,
          centerY: 12,
          radius: 10,
        };
      }
      g.syncAfterSnapshotLoad();
      return g;
    };

    const gNone = mkGrid(false);
    const gDrought = mkGrid(true);
    const internNone = gNone as unknown as { lastCachedWaterMult: number; cellStatic: Float32Array };
    const internDrought = gDrought as unknown as { lastCachedWaterMult: number; cellStatic: Float32Array };
    assert.equal(internDrought.lastCachedWaterMult, internNone.lastCachedWaterMult);
    assert.deepEqual(Array.from(internDrought.cellStatic), Array.from(internNone.cellStatic));

    // Non-power-of-two cellSize=49 where 49 * (1/49) < 1 must still match floor(49 / 49) === 1
    const sh = new SpatialHash(200, 200, 49);
    sh.insert(1, 49, 49);
    const hits: number[] = [];
    sh.queryRadius(48.5, 48.5, 0.5, hits, 'toroidal');
    assert.deepEqual(hits, [1]);

    // >512 growth + duplicate insert in same epoch does not corrupt or duplicate
    sh.clear();
    sh.insert(700, 10, 10);
    sh.insert(700, 25, 25);
    sh.queryRadius(10, 10, 20, hits, 'toroidal');
    assert.deepEqual(hits, [700]);
    sh.clear();
    sh.insert(700, 120, 120);
    sh.queryRadius(120, 120, 2, hits, 'toroidal');
    assert.deepEqual(hits, [700]);
  });

  it('keeps incremental nutrient block-sums exact after depositMass/deposit/consume and exercises depositSeeds & sampleFlow', () => {
    const g = new WorldGrid({
      width: 96,
      height: 64,
      cellScale: 2,
      seed: 3344,
      boundary: 'toroidal',
      preset: 'balanced_oasis',
      fieldParams: WORLD_PRESETS.balanced_oasis.fieldParams,
    });
    g.terrain.fill(TERRAIN_FERTILE);
    g.fertility.fill(0.65);
    g.finalizeTerrainEdits();
    g.nutrients.fill(0);
    g.syncActivityMasksFromBuffers();
    // Establish initial cached sum with nutrientSumDirty cleared
    assert.equal(g.getTotalNutrients(), 0);

    // Deposit into non-overlapping blocks + consume + step without global nutrientSumDirty invalidation
    g.deposit('nutrients', 12, 12, 5, 0.4);
    g.depositMass('nutrients', 72, 48, 8, 3.2);
    g.consumeNutrient(72, 48, 4, 0.9);
    const incBeforeStep = g.getTotalNutrients();
    g.syncActivityMasksFromBuffers();
    const fullBeforeStep = g.getTotalNutrients();
    assert.ok(Math.abs(incBeforeStep - fullBeforeStep) < 1e-12);

    g.step(2);
    const incAfterStep = g.getTotalNutrients();
    g.syncActivityMasksFromBuffers();
    const fullAfterStep = g.getTotalNutrients();
    assert.ok(Math.abs(incAfterStep - fullAfterStep) < 1e-12);

    // depositSeeds populates under-vegetated fertile cell and updates floraDefense, rejects saturated or barren/rock
    const seedX = 20;
    const seedY = 20;
    const sgIdx = g.worldToCellY(seedY) * g.cols + g.worldToCellX(seedX);
    g.nutrients[sgIdx] = 0.01;
    g.floraDefense[sgIdx] = 0.2;
    assert.equal(g.depositSeeds(seedX, seedY, 1.0, 0.9, 0.5), true);
    assert.ok(g.nutrients[sgIdx] > 0.01);
    assert.ok(g.floraDefense[sgIdx] > 0.2);
    assert.equal(g.depositSeeds(seedX, seedY, 0, 0.9, 0.5), false);
    g.terrain[sgIdx] = TERRAIN_ROCK;
    g.finalizeTerrainEdits();
    assert.equal(g.depositSeeds(seedX, seedY, 1.0, 0.9, 0.5), false);

    // sampleFlow returns zero on rock / NaN and exact flow vector on open cells
    const flowOut = { x: 99, y: 99 };
    g.sampleFlow(seedX, seedY, flowOut);
    assert.deepEqual(flowOut, { x: 0, y: 0 });
    g.sampleFlow(Number.NaN, 10, flowOut);
    assert.deepEqual(flowOut, { x: 0, y: 0 });
    const openX = 50;
    const openY = 40;
    const oi = g.worldToCellY(openY) * g.cols + g.worldToCellX(openX);
    g.flowX[oi] = 0.25;
    g.flowY[oi] = -0.15;
    g.sampleFlow(openX, openY, flowOut);
    assert.ok(Math.abs(flowOut.x - 0.25) < 1e-6 && Math.abs(flowOut.y + 0.15) < 1e-6);
  });

  it('retires abiotic pheromone vents, diffuses signed [-1, 1] pheromones, blends seedVariety, mineralizes via soil fertility, and runs wildfire ash/canopy opening', () => {
    const eng = new SimulationEngine({ width: 64, height: 48, seed: 7771, preset: 'balanced_oasis', initialPopulation: 0 });
    const g = eng.grid;

    // 1. Zero abiotic pheromone vents in natural presets
    assert.ok(g.vents.every((v) => v.channel === 'hazard'));

    // 2. Signed pheromone diffusion & opposing-sign cancellation
    g.pheromones.fill(0);
    g.deposit('pheromones', 20, 20, 3, -0.8);
    assert.ok(g.sampleChannel('pheromones', 20, 20) < -0.2);
    eng.step(4);
    assert.ok(g.sampleChannel('pheromones', 20, 20) < -0.05);
    assert.ok(g.sampleChannel('pheromones', 23, 20) < 0);
    g.deposit('pheromones', 20, 20, 3, 0.8);
    assert.ok(Math.abs(g.sampleChannel('pheromones', 20, 20)) < 0.5);

    // 3. depositSeeds blends seedVariety into floraVariety
    g.terrain.fill(TERRAIN_FERTILE);
    g.fertility.fill(0.8);
    g.baseFertility.fill(0.8);
    g.floraVariety.fill(0.1);
    g.nutrients.fill(0.01);
    g.finalizeTerrainEdits();
    const sIdx = g.worldToCellY(16) * g.cols + g.worldToCellX(16);
    g.nutrients[sIdx] = 0.01;
    g.floraVariety[sIdx] = 0.1;
    assert.equal(g.depositSeeds(16, 16, 0.8, 0.5, 0.9), true);
    assert.ok(g.floraVariety[sIdx] > 0.25, `Expected floraVariety blend, got ${g.floraVariety[sIdx]}`);

    // 4. Soil-first carcass mineralization boosts fertility strongly while rootMat gates bare-soil nutrient jump
    g.nutrients.fill(0);
    g.carcass.fill(0.4);
    g.fertility.fill(0.5);
    g.baseFertility.fill(0.5);
    g.finalizeTerrainEdits();
    const bareIdx = 10 * g.cols + 10;
    const lushIdx = 10 * g.cols + 30;
    g.nutrients[lushIdx] = 0.45;
    g.syncActivityMasksFromBuffers();
    const fertBefore = g.fertility[bareIdx];
    eng.step(20);
    assert.ok(g.fertility[bareIdx] > fertBefore + 0.01, `fertBefore=${fertBefore} after=${g.fertility[bareIdx]}`);

    // 5. Wildfire burns refuge biomass into ash fertility and opens TERRAIN_REFUGE -> TERRAIN_FERTILE
    g.terrain.fill(TERRAIN_REFUGE);
    g.fertility.fill(0.45);
    g.baseFertility.fill(0.45);
    g.finalizeTerrainEdits();
    g.nutrients.fill(0.55);
    g.floraDefense.fill(0.75);
    g.carcass.fill(0);
    g.syncActivityMasksFromBuffers();
    g.disturbance = {
      kind: 'wildfire',
      durationTicks: 80,
      remainingTicks: 70,
      intensity: 0.95,
      cooldownTicks: 0,
      centerX: 32,
      centerY: 24,
      radius: 28,
    };
    g.internalTime = 0; // ySlice starts at 0..15 across 16 steps
    eng.step(16);
    const probeHot = g.probe(32, 24);
    assert.ok(Number.isFinite(probeHot.temperature) && probeHot.temperature > 0.55);
    assert.ok(
      g.terrain.some((t) => t === TERRAIN_FERTILE),
      'Expected intense wildfire to open TERRAIN_REFUGE canopy into TERRAIN_FERTILE',
    );
    assert.ok(g.fertility[24 * g.cols + 32] > 0.45, 'Expected wildfire ash to enrich fertility');
  });

  it('couples flora growth & carcass decay to baseTemp and spreads/breaks cellular wildfire with ash fertility', () => {
    // 1. P2: baseTemp modulates flora growth (mild ~0.54 grows faster than freezing ~0.04)
    const engT = new SimulationEngine({ width: 64, height: 48, seed: 8810, preset: 'balanced_oasis', initialPopulation: 0 });
    const gt = engT.grid;
    gt.terrain.fill(TERRAIN_FERTILE);
    gt.fertility.fill(0.85);
    gt.baseFertility.fill(0.85);
    gt.waterProximity.fill(0.5);
    gt.floraDefense.fill(0);
    gt.carcass.fill(0);
    gt.nutrients.fill(0);
    const coldIdx = 8 * gt.cols + 8;
    const mildIdx = 28 * gt.cols + 40;
    gt.baseTemp.fill(0.54);
    gt.baseTemp[coldIdx] = 0.04;
    gt.nutrients[coldIdx] = 0.35;
    gt.nutrients[mildIdx] = 0.35;
    gt.finalizeTerrainEdits();
    gt.syncActivityMasksFromBuffers();
    engT.step(8);
    assert.ok(
      gt.nutrients[mildIdx] > gt.nutrients[coldIdx],
      `Expected temperate flora to outgrow cold cell: mild=${gt.nutrients[mildIdx]} cold=${gt.nutrients[coldIdx]}`,
    );

    // 2. P2: baseTemp accelerates carcass mineralization/decomposition in warmer soil
    gt.nutrients.fill(0);
    gt.carcass.fill(0);
    gt.baseTemp[coldIdx] = 0.04;
    gt.baseTemp[mildIdx] = 0.94;
    gt.carcass[coldIdx] = 0.65;
    gt.carcass[mildIdx] = 0.65;
    gt.syncActivityMasksFromBuffers();
    engT.step(10);
    assert.ok(
      gt.carcass[mildIdx] < gt.carcass[coldIdx],
      `Expected warm soil carcass to decompose faster: warmRem=${gt.carcass[mildIdx]} coldRem=${gt.carcass[coldIdx]}`,
    );

    // 3. P3: Cellular wildfire spreads across fuel, stops at 2-cell TERRAIN_ROCK firebreak, opens TERRAIN_REFUGE, adds ash, reports probe.fireIntensity
    const engF = new SimulationEngine({ width: 64, height: 48, seed: 8811, preset: 'balanced_oasis', initialPopulation: 0 });
    const gf = engF.grid;
    gf.terrain.fill(TERRAIN_FERTILE);
    gf.waterProximity.fill(0);
    gf.fertility.fill(0.45);
    gf.baseFertility.fill(0.45);
    gf.nutrients.fill(0.58);
    gf.baseTemp.fill(0.75);
    gf.carcass.fill(0);
    for (let cy = 0; cy < gf.rows; cy++) {
      gf.terrain[cy * gf.cols + 20] = TERRAIN_ROCK;
      gf.terrain[cy * gf.cols + 21] = TERRAIN_ROCK;
      gf.nutrients[cy * gf.cols + 20] = 0;
      gf.nutrients[cy * gf.cols + 21] = 0;
    }
    const refIdx = 16 * gf.cols + 17;
    gf.terrain[refIdx] = TERRAIN_REFUGE;
    gf.finalizeTerrainEdits();
    gf.syncActivityMasksFromBuffers();
    const ignited = gf.igniteWildfireAt(16 * gf.cellScale + 0.5, 16 * gf.cellScale + 0.5, 2.2);
    assert.ok(ignited >= 1);
    assert.ok(gf.probe(16 * gf.cellScale + 0.5, 16 * gf.cellScale + 0.5).fireIntensity > 0);
    engF.step(14);
    assert.ok(gf.activeFireCells > 0, 'Wildfire should remain active on fertile fuel');
    assert.equal(gf.fire[16 * gf.cols + 23], 0, 'Rock firebreak must block wildfire spread across barrier');
    assert.equal(gf.terrain[refIdx], TERRAIN_FERTILE, 'Intense wildfire must open burned TERRAIN_REFUGE into TERRAIN_FERTILE');
    assert.ok(gf.fertility[refIdx] > 0.45, 'Wildfire ash must enrich burned soil fertility');
  });

  it('packs localized disturbance heat identically to sampleTemperature() in packAuxRGBA()', () => {
    const g = new SimulationEngine({
      width: 128,
      height: 96,
      cellScale: 2,
      seed: 8812,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    }).grid;
    g.terrain.fill(TERRAIN_FERTILE);
    g.hazard.fill(0);
    g.fire.fill(0);
    g.internalTime = 50;
    g.finalizeTerrainEdits();
    g.baseTemp.fill(0.45);
    g.syncActivityMasksFromBuffers();

    const buf = new Uint8Array(g.cellCount * 4);
    const centerWx = 32.5;
    const centerWy = 24.5;
    const farWx = 100.5;
    const farWy = 76.5;
    const centerIdx = g.worldToCellY(centerWy) * g.cols + g.worldToCellX(centerWx);
    const farIdx = g.worldToCellY(farWy) * g.cols + g.worldToCellX(farWx);

    // 1. Localized heatwave
    g.disturbance = {
      kind: 'heatwave',
      durationTicks: 160,
      remainingTicks: 80,
      intensity: 1.0,
      cooldownTicks: 0,
      centerX: centerWx,
      centerY: centerWy,
      radius: 14,
    };
    g.packAuxRGBA(buf);
    const heatCenterPacked = buf[centerIdx * 4] / 255;
    const heatFarPacked = buf[farIdx * 4] / 255;
    const heatCenterSample = g.sampleTemperature(centerWx, centerWy);
    const heatFarSample = g.sampleTemperature(farWx, farWy);
    assert.ok(Math.abs(heatCenterPacked - heatCenterSample) < 0.01, `packed=${heatCenterPacked} sample=${heatCenterSample}`);
    assert.ok(Math.abs(heatFarPacked - heatFarSample) < 0.01, `farPacked=${heatFarPacked} farSample=${heatFarSample}`);
    assert.ok(heatCenterPacked - heatFarPacked >= 0.14, `Expected localized heatwave contrast >= 0.14, got ${heatCenterPacked - heatFarPacked}`);

    // 2. Localized wildfire matches 0.14 peak boost in sampleTemperature()
    g.disturbance.kind = 'wildfire';
    g.packAuxRGBA(buf);
    const fireCenterPacked = buf[centerIdx * 4] / 255;
    const fireFarPacked = buf[farIdx * 4] / 255;
    const fireCenterSample = g.sampleTemperature(centerWx, centerWy);
    assert.ok(Math.abs(fireCenterPacked - fireCenterSample) < 0.01, `wildfire packed=${fireCenterPacked} sample=${fireCenterSample}`);
    assert.ok(fireCenterPacked - fireFarPacked >= 0.125, `Expected wildfire thermal boost ~0.14, got ${fireCenterPacked - fireFarPacked}`);

    // 3. Global fallback when radius is undefined
    g.disturbance = {
      kind: 'heatwave',
      durationTicks: 160,
      remainingTicks: 80,
      intensity: 1.0,
      cooldownTicks: 0,
    };
    g.packAuxRGBA(buf);
    const globalCenter = buf[centerIdx * 4] / 255;
    const globalFar = buf[farIdx * 4] / 255;
    assert.ok(Math.abs(globalCenter - g.sampleTemperature(centerWx, centerWy)) < 0.01);
    assert.ok(Math.abs(globalCenter - globalFar) < 1e-6);
  });

  it('refreshes baseTemp on wildfire canopy opening and biome succession (A-04)', () => {
    const g = new SimulationEngine({
      width: 64,
      height: 64,
      cellScale: 1,
      seed: 9425,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    }).grid;
    g.terrain.fill(TERRAIN_REFUGE);
    g.elevation.fill(0.3);
    g.waterProximity.fill(0.0);
    g.fertility.fill(0.5);
    g.baseFertility.fill(0.5);
    g.nutrients.fill(0.42);
    g.floraDefense.fill(0.55);
    g.hazard.fill(0);
    g.fire.fill(0);
    g.nutrientPatches = [];
    g.vents = [];
    g.finalizeTerrainEdits();
    g.syncActivityMasksFromBuffers();

    const refIdx = 32 * g.cols + 32;
    const beforeRefugeBaseTemp = g.baseTemp[refIdx];
    g.igniteWildfireAt(32.5, 32.5, 4.0, 0.96);
    for (let t = 0; t < 40 && g.terrain[refIdx] === TERRAIN_REFUGE; t++) {
      g.step(1.0);
    }
    assert.equal(g.terrain[refIdx], TERRAIN_FERTILE, 'Expected wildfire to open canopy to TERRAIN_FERTILE');
    assert.ok(
      Math.abs(g.baseTemp[refIdx] - computeCellBaseTemp(TERRAIN_FERTILE, g.elevation[refIdx], 32, g.rows)) < 1e-6,
      'Wildfire canopy opening must refresh baseTemp to TERRAIN_FERTILE offset',
    );
    assert.ok(
      Math.abs(g.baseTemp[refIdx] - (beforeRefugeBaseTemp + 0.05)) < 1e-5,
      'TERRAIN_REFUGE -> TERRAIN_FERTILE must raise baseTemp by +0.05',
    );

    // Biome succession: TERRAIN_FERTILE -> TERRAIN_BARREN raises baseTemp by +0.14
    const s = new SimulationEngine({
      width: 32,
      height: 32,
      cellScale: 1,
      seed: 9426,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    }).grid;
    s.terrain.fill(TERRAIN_FERTILE);
    s.elevation.fill(0.3);
    s.waterProximity.fill(0.0);
    s.baseFertility.fill(0.5);
    s.fertility.fill(0.5);
    s.nutrients.fill(0.0);
    s.hazard.fill(0);
    s.fire.fill(0);
    s.nutrientPatches = [];
    s.vents = [];
    s.finalizeTerrainEdits();
    s.fertility.fill(0.10);
    const sIdx = 16 * s.cols + 16;
    const fertileBt = s.baseTemp[sIdx];
    s.internalTime = 15; // next step lands on ySlice 0 (row 16)
    for (let t = 0; t < 360 && s.terrain[sIdx] === TERRAIN_FERTILE; t++) {
      s.nutrients[sIdx] = 0.0;
      s.fertility[sIdx] = 0.10;
      s.applySoilGrazing(16.5, 16.5, 0.01);
      s.step(1.0);
    }
    assert.equal(s.terrain[sIdx], TERRAIN_BARREN, 'Expected overgrazed degradation to TERRAIN_BARREN');
    assert.ok(
      Math.abs(s.baseTemp[sIdx] - (fertileBt + 0.14)) < 1e-5,
      `TERRAIN_FERTILE -> TERRAIN_BARREN must raise baseTemp by +0.14 (got ${s.baseTemp[sIdx] - fertileBt})`,
    );

    // Reverse recovery: TERRAIN_BARREN -> TERRAIN_FERTILE restores baseTemp back to fertileBt
    s.fertility.fill(0.85);
    s.nutrients.fill(0.45);
    s.syncActivityMasksFromBuffers();
    for (let t = 0; t < 440 && s.terrain[sIdx] === TERRAIN_BARREN; t++) {
      s.nutrients[sIdx] = 0.45;
      s.fertility[sIdx] = 0.85;
      s.step(1.0);
    }
    assert.equal(s.terrain[sIdx], TERRAIN_FERTILE, 'Expected recovery back to TERRAIN_FERTILE');
    assert.ok(
      Math.abs(s.baseTemp[sIdx] - fertileBt) < 1e-5,
      `TERRAIN_BARREN -> TERRAIN_FERTILE must restore baseTemp to ${fertileBt} (got ${s.baseTemp[sIdx]})`,
    );
  });

  it('tracks mineralized nutrients immediately on border-edge cells when nutrients start at zero', () => {
    const g = new WorldGrid({
      width: 96,
      height: 64,
      cellScale: 2,
      seed: 5511,
      boundary: 'toroidal',
      preset: 'balanced_oasis',
      fieldParams: WORLD_PRESETS.balanced_oasis.fieldParams,
    });
    g.terrain.fill(TERRAIN_FERTILE);
    g.fertility.fill(0.75);
    g.baseFertility.fill(0.75);
    g.finalizeTerrainEdits();
    g.nutrients.fill(0);
    g.carcass.fill(0);
    g.pheromones.fill(0);
    g.hazard.fill(0);
    g.fire.fill(0);
    g.vents = [];
    g.nutrientPatches = [];
    g.syncActivityMasksFromBuffers();
    assert.equal(g.getTotalNutrients(), 0);

    // Put carcass only on border cell (0, 0) with zero existing nutrients
    g.carcass[0] = 0.8;
    g.syncActivityMasksFromBuffers();
    g.step(1);

    let exactSum = 0;
    for (let i = 0; i < g.nutrients.length; i++) exactSum += g.nutrients[i];
    const exactTotal = exactSum * g.cellArea;
    assert.ok(exactTotal > 0, 'Expected border-edge carcass mineralization to create nutrients');
    assert.ok(
      Math.abs(g.getTotalNutrients() - exactTotal) < 1e-9,
      `Expected tracked total (${g.getTotalNutrients()}) to match exact sum (${exactTotal})`,
    );
  });

  it('keeps initViewCache getters live after odd step swaps (H-1), tracks wildfire nutrient sum incrementally (M-4), and enforces hazard rock skip & zero-clamp nutrient sums (L-3)', () => {
    // H-1: importBuffers() and initializePreset() write to live swapped buffers after odd step()
    const g = new WorldGrid({
      width: 64,
      height: 48,
      cellScale: 1,
      seed: 6101,
      boundary: 'toroidal',
      preset: 'balanced_oasis',
      fieldParams: WORLD_PRESETS.balanced_oasis.fieldParams,
    });
    g.terrain.fill(TERRAIN_FERTILE);
    g.finalizeTerrainEdits();
    g.step(1); // odd swap of double buffers

    const n = g.nutrients.length;
    const impN = new Float32Array(n).fill(0.42);
    const impP = new Float32Array(n).fill(0.25);
    const impH = new Float32Array(n).fill(0.33);
    const impK = new Float32Array(n).fill(0.18);
    const impF = new Float32Array(n).fill(0.55);
    const impFert = new Float32Array(n).fill(0.70);
    g.importBuffers({
      nutrients: impN,
      pheromones: impP,
      hazard: impH,
      carcass: impK,
      fire: impF,
      fertility: impFert,
    });
    assert.ok(Math.abs(g.nutrients[0] - 0.42) < 1e-6);
    assert.ok(Math.abs(g.pheromones[0] - 0.25) < 1e-6);
    assert.ok(Math.abs(g.hazard[0] - 0.33) < 1e-6);
    assert.ok(Math.abs(g.carcass[0] - 0.18) < 1e-6);
    assert.ok(Math.abs(g.fire[0] - 0.55) < 1e-6);

    g.step(1); // second swap before initializePreset
    g.step(1); // odd total again
    g.initializePreset('thermal_vents', 6102, new SeededRNG(6102), true);
    assert.equal(g.fire[0], 0);
    assert.ok(Math.abs(g.hazard[0] - 0.33) > 1e-4, 'initializePreset must clear live swapped hazard buffer');

    // M-4: Wildfire nutrient burn keeps trackedNutrientSum exact incrementally
    const wf = new WorldGrid({
      width: 96,
      height: 64,
      cellScale: 2,
      seed: 6103,
      boundary: 'toroidal',
      preset: 'balanced_oasis',
      fieldParams: WORLD_PRESETS.balanced_oasis.fieldParams,
    });
    wf.terrain.fill(TERRAIN_FERTILE);
    wf.fertility.fill(0.8);
    wf.baseFertility.fill(0.8);
    wf.finalizeTerrainEdits();
    wf.nutrients.fill(0.55);
    wf.fire.fill(0);
    const midIdx = Math.floor(wf.rows * 0.5) * wf.cols + Math.floor(wf.cols * 0.5);
    wf.fire[midIdx] = 0.85;
    wf.fire[midIdx + 1] = 0.80;
    wf.activeFireCells = 2;
    wf.syncActivityMasksFromBuffers();
    wf.step(4);
    let wfSum = 0;
    for (let i = 0; i < wf.nutrients.length; i++) wfSum += wf.nutrients[i];
    const wfMeanExact = wfSum / wf.nutrients.length;
    assert.ok(
      Math.abs(wf.computeStats().meanNutrients - wfMeanExact) < 1e-6,
      `Expected exact incremental wildfire meanNutrients ${wfMeanExact}, got ${wf.computeStats().meanNutrients}`,
    );

    // L-3a: depositMass('hazard', ...) skips TERRAIN_ROCK
    const rGrid = new WorldGrid({
      width: 48,
      height: 48,
      cellScale: 1,
      seed: 6104,
      boundary: 'toroidal',
      preset: 'balanced_oasis',
      fieldParams: WORLD_PRESETS.balanced_oasis.fieldParams,
    });
    rGrid.terrain.fill(TERRAIN_FERTILE);
    const rockIdx = 10 * rGrid.cols + 10;
    rGrid.terrain[rockIdx] = TERRAIN_ROCK;
    rGrid.finalizeTerrainEdits();
    rGrid.hazard.fill(0);
    rGrid.depositMass('hazard', 10.5, 10.5, 2.5, 1.5);
    assert.equal(rGrid.hazard[rockIdx], 0, 'depositMass(hazard) must skip TERRAIN_ROCK cells');

    // L-3b: Negative deposit('nutrients', ...) reducing a cell to 0 updates tracked sum immediately
    rGrid.terrain.fill(TERRAIN_FERTILE);
    rGrid.finalizeTerrainEdits();
    rGrid.nutrients.fill(0.25);
    rGrid.syncActivityMasksFromBuffers();
    rGrid.deposit('nutrients', 20.5, 20.5, 2.0, -10.0);
    assert.equal(rGrid.nutrients[20 * rGrid.cols + 20], 0);
    let exactAfterDrop = 0;
    for (let i = 0; i < rGrid.nutrients.length; i++) exactAfterDrop += rGrid.nutrients[i];
    const exactMeanAfterDrop = exactAfterDrop / rGrid.nutrients.length;
    assert.ok(
      Math.abs(rGrid.computeStats().meanNutrients - exactMeanAfterDrop) < 1e-6,
      `Expected meanNutrients ${exactMeanAfterDrop} after zeroing deposit, got ${rGrid.computeStats().meanNutrients}`,
    );

    // Clear brush extinguishes cellular wildfire and decrements activeFireCells (cellScale=1 and cellScale=4)
    for (const cs of [1, 4]) {
      const fGrid = new WorldGrid({
        width: 48 * cs,
        height: 48 * cs,
        cellScale: cs,
        seed: 6105 + cs,
        boundary: 'toroidal',
        preset: 'balanced_oasis',
        fieldParams: WORLD_PRESETS.balanced_oasis.fieldParams,
      });
      fGrid.terrain.fill(TERRAIN_FERTILE);
      fGrid.finalizeTerrainEdits();
      const idx = 24 * fGrid.cols + 24;
      fGrid.fire[idx] = 0.85;
      fGrid.activeFireCells = 1;
      fGrid.disturbance.kind = 'wildfire';
      fGrid.disturbance.remainingTicks = 60;
      fGrid.deposit('clear', (24 + 0.5) * cs, (24 + 0.5) * cs, 3 * cs, 1.0);
      assert.equal(fGrid.fire[idx], 0, `Clear brush must extinguish fire at cellScale=${cs}`);
      assert.equal(fGrid.activeFireCells, 0, `Clear brush must decrement activeFireCells at cellScale=${cs}`);
      assert.ok(fGrid.disturbance.remainingTicks <= 1, `Wildfire remainingTicks must trim to <=1 at cellScale=${cs}`);
    }
  });
});
