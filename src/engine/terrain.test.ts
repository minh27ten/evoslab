import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Creature } from './Creature.ts';
import { resolvePredationAndMutualism } from './Ecology.ts';
import { createStarterGenome, normalizeGenomeV2 } from './Genome.ts';
import { enforceCreatureBounds, resolveCreatureVsTerrainRock, resolveObjectVsTerrainRock } from './Physics2D.ts';
import { SeededRNG, deriveSubSeed } from './prng.ts';
import { SimulationEngine } from './SimulationEngine.ts';
import { SpatialHash } from './SpatialHash.ts';
import {
  DAY_PERIOD_TICKS,
  TERRAIN_BARREN,
  TERRAIN_FERTILE,
  TERRAIN_REFUGE,
  TERRAIN_ROCK,
  TERRAIN_WATER,
  computeBaseTempMap,
  computeCircadianState,
  computeSeasonState,
  computeTerrainFlowField,
  generateSeamlessTerrain,
  hasTerrainLineOfSight,
  raycastTerrainRock,
  samplePeriodicNoiseGrid,
} from './Terrain.ts';
import type { PresetId } from './types.ts';

describe('Terrain, Seed Determinism Sub-Streams & Seasonal Niche Ecology', () => {
  it('generates identical terrain and founding genomes from the same seed while isolating sub-streams across presets', () => {
    const salts = ['terrain', 'init-objects', 'init-genomes', 'init-placement', 'sim-step'];
    const subSeeds = new Set(salts.map((salt) => deriveSubSeed(202612, salt)));
    assert.equal(subSeeds.size, salts.length);
    for (const s of subSeeds) {
      assert.ok(Number.isInteger(s) && s > 0);
    }

    const engA = new SimulationEngine({ seed: 202612, preset: 'balanced_oasis' });
    const engB = new SimulationEngine({ seed: 202612, preset: 'balanced_oasis' });

    assert.deepEqual(Array.from(engA.grid.terrain), Array.from(engB.grid.terrain));
    assert.deepEqual(Array.from(engA.grid.waterProximity), Array.from(engB.grid.waterProximity));
    assert.deepEqual(Array.from(engA.grid.fertility), Array.from(engB.grid.fertility));
    assert.equal(engA.creatures.length, engB.creatures.length);
    for (let i = 0; i < engA.creatures.length; i++) {
      assert.deepEqual(engA.creatures[i].genome, engB.creatures[i].genome);
      assert.equal(engA.creatures[i].x, engB.creatures[i].x);
      assert.equal(engA.creatures[i].y, engB.creatures[i].y);
    }

    // Changing terrain preset with the same seed alters terrain layout without perturbing founding genomes
    const engOtherPreset = new SimulationEngine({ seed: 202612, preset: 'thermal_vents' });
    let terrainDiffs = 0;
    for (let i = 0; i < engA.grid.terrain.length; i++) {
      if (engA.grid.terrain[i] !== engOtherPreset.grid.terrain[i]) terrainDiffs++;
    }
    assert.ok(terrainDiffs > 100);
    assert.equal(engA.creatures.length, engOtherPreset.creatures.length);
    for (let i = 0; i < engA.creatures.length; i++) {
      assert.deepEqual(engA.creatures[i].genome, engOtherPreset.creatures[i].genome);
    }
  });

  it('produces mathematically seamless toroidal noise seams and all 5 biome types across all presets', () => {
    const w = 128;
    const h = 96;
    const field = samplePeriodicNoiseGrid(w, h, 424242, 1.55);

    let seamXSum = 0;
    let seamXMax = 0;
    let interiorXSum = 0;
    let interiorXMax = 0;
    let interiorXCount = 0;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const seamDiff = Math.abs(field[row] - field[row + w - 1]);
      seamXSum += seamDiff;
      if (seamDiff > seamXMax) seamXMax = seamDiff;
      for (let x = 1; x < w; x++) {
        const d = Math.abs(field[row + x] - field[row + x - 1]);
        interiorXSum += d;
        if (d > interiorXMax) interiorXMax = d;
        interiorXCount++;
      }
    }

    let seamYSum = 0;
    let seamYMax = 0;
    let interiorYSum = 0;
    let interiorYMax = 0;
    let interiorYCount = 0;
    for (let x = 0; x < w; x++) {
      const seamDiff = Math.abs(field[x] - field[(h - 1) * w + x]);
      seamYSum += seamDiff;
      if (seamDiff > seamYMax) seamYMax = seamDiff;
      for (let y = 1; y < h; y++) {
        const d = Math.abs(field[y * w + x] - field[(y - 1) * w + x]);
        interiorYSum += d;
        if (d > interiorYMax) interiorYMax = d;
        interiorYCount++;
      }
    }

    const meanSeamX = seamXSum / h;
    const meanIntX = interiorXSum / interiorXCount;
    const meanSeamY = seamYSum / w;
    const meanIntY = interiorYSum / interiorYCount;

    assert.ok(meanSeamX <= meanIntX * 1.45, `meanSeamX=${meanSeamX} meanIntX=${meanIntX}`);
    assert.ok(seamXMax <= interiorXMax * 1.45, `seamXMax=${seamXMax} interiorXMax=${interiorXMax}`);
    assert.ok(meanSeamY <= meanIntY * 1.45, `meanSeamY=${meanSeamY} meanIntY=${meanIntY}`);
    assert.ok(seamYMax <= interiorYMax * 1.45, `seamYMax=${seamYMax} interiorYMax=${interiorYMax}`);

    const presets: PresetId[] = ['balanced_oasis', 'lenia_blooms', 'thermal_vents'];
    for (const preset of presets) {
      const generated = generateSeamlessTerrain(160, 100, 9091, preset);
      const counts = [0, 0, 0, 0, 0];
      let maxProx = 0;
      let partialOasisCells = 0;
      for (let i = 0; i < generated.terrain.length; i++) {
        counts[generated.terrain[i]]++;
        const wp = generated.waterProximity[i];
        if (wp > maxProx) maxProx = wp;
        if (wp > 0.05 && wp < 0.99) partialOasisCells++;
      }
      for (let t = 0; t < 5; t++) {
        assert.ok(counts[t] > 20, `${preset} missing terrain code ${t}`);
      }
      assert.ok(maxProx >= 0.99);
      assert.ok(partialOasisCells > 100);
    }

    // Verify default 640x400 balanced_oasis world also produces all 5 biome codes seamlessly
    const fullTerrain = generateSeamlessTerrain(640, 400, 202612, 'balanced_oasis');
    const fullCounts = [0, 0, 0, 0, 0];
    for (let i = 0; i < fullTerrain.terrain.length; i++) fullCounts[fullTerrain.terrain[i]]++;
    for (let t = 0; t < 5; t++) {
      assert.ok(fullCounts[t] > 200, `640x400 missing terrain code ${t}`);
    }
  });

  it('enforces rock collisions, LOS occlusion, water drag vs aquatic gene, refuge stealth, arid tolerance, and seasonal cycle', () => {
    const engine = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 1111,
      preset: 'lenia_blooms',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.fertility.fill(0);
    engine.grid.nutrients.fill(0);
    engine.grid.hazard.fill(0);
    engine.grid.nutrientPatches = [];
    engine.grid.vents = [];

    // 1. Rock collision pushback + LOS blocking + raycast
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    engine.grid.terrain[20 * 64 + 20] = TERRAIN_ROCK;
    engine.grid.finalizeTerrainEdits();

    const rng = new SeededRNG(1111);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const rockTesterGenome = createStarterGenome(rng, 'R1', 'g-rock', 120, tracker, 'herbivore');
    const rockCreature = new Creature({
      id: 1,
      x: 20.4,
      y: 20.45,
      angle: 0,
      energy: 80,
      maxAge: 2000,
      genome: rockTesterGenome,
    });
    const collided = resolveCreatureVsTerrainRock(rockCreature, engine.grid);
    assert.equal(collided, true);
    assert.equal(engine.grid.isRockAt(rockCreature.x, rockCreature.y), false);

    assert.equal(hasTerrainLineOfSight(engine.grid.terrain, 64, 64, 15, 20.5, 10, 0, true), false);
    assert.equal(hasTerrainLineOfSight(engine.grid.terrain, 64, 64, 15, 15, 10, 0, true), true);
    const rayHit = raycastTerrainRock(engine.grid.terrain, 64, 64, 16, 20.5, 1, 0, 12, true);
    assert.ok(rayHit !== null && rayHit > 3 && rayHit < 5.5);
    assert.equal(raycastTerrainRock(engine.grid.terrain, 64, 64, 16, 15, 1, 0, 12, true), null);

    // 2. Water movement drag vs aquaticAdaptation
    engine.grid.terrain.fill(TERRAIN_WATER);
    engine.grid.finalizeTerrainEdits();
    const aqLowGenome = normalizeGenomeV2({
      ...createStarterGenome(new SeededRNG(22), 'AQ1', 'g-aq-low', 180, { nextId: () => 500 }, 'herbivore'),
      aquaticAdaptation: 0.05,
      camouflage: 0.1,
      aridTolerance: 0.1,
    });
    const aqHighGenome = normalizeGenomeV2({
      ...aqLowGenome,
      id: 'g-aq-high',
      aquaticAdaptation: 0.92,
      camouflage: 0.1,
      aridTolerance: 0.1,
    });
    const swimmerLow = new Creature({
      id: 10,
      x: 10,
      y: 10,
      angle: 0,
      energy: 90,
      maxAge: 2000,
      genome: aqLowGenome,
    });
    const swimmerHigh = new Creature({
      id: 11,
      x: 10,
      y: 35,
      angle: 0,
      energy: 90,
      maxAge: 2000,
      genome: aqHighGenome,
    });
    swimmerLow.age = 400;
    swimmerHigh.age = 400;
    // Force identical initial velocity on water while stepping neural physics
    swimmerLow.vx = 1.2;
    swimmerHigh.vx = 1.2;
    engine.creatures = [swimmerLow, swimmerHigh];
    engine.step(4);
    const movedLow = swimmerLow.x - 10;
    const movedHigh = swimmerHigh.x - 10;
    assert.ok(movedHigh > movedLow, `movedHigh=${movedHigh} movedLow=${movedLow}`);

    // 3. Barren energy drain vs aridTolerance
    engine.grid.terrain.fill(TERRAIN_BARREN);
    const aridLowGenome = normalizeGenomeV2({
      ...aqLowGenome,
      id: 'g-arid-low',
      aquaticAdaptation: 0.1,
      camouflage: 0.1,
      aridTolerance: 0.05,
    });
    const aridHighGenome = normalizeGenomeV2({
      ...aqLowGenome,
      id: 'g-arid-high',
      aquaticAdaptation: 0.1,
      camouflage: 0.1,
      aridTolerance: 0.92,
    });
    const cBarrenLow = new Creature({
      id: 20,
      x: 20,
      y: 20,
      angle: 0,
      energy: 80,
      maxAge: 2000,
      genome: aridLowGenome,
    });
    const cBarrenHigh = new Creature({
      id: 21,
      x: 45,
      y: 45,
      angle: 0,
      energy: 80,
      maxAge: 2000,
      genome: aridHighGenome,
    });
    cBarrenLow.age = 400;
    cBarrenHigh.age = 400;
    engine.creatures = [cBarrenLow, cBarrenHigh];
    engine.step(20);
    assert.ok(cBarrenHigh.energy > cBarrenLow.energy);

    // 4. Refuge stealth weakens predation reach
    const carnGenome = createStarterGenome(new SeededRNG(55), 'C1', 'g-pred', 0, tracker, 'carnivore');
    const camoPreyGenome = normalizeGenomeV2({
      ...createStarterGenome(new SeededRNG(56), 'H1', 'g-camo', 160, tracker, 'herbivore'),
      camouflage: 0.95,
      aquaticAdaptation: 0.1,
      aridTolerance: 0.1,
    });
    const exposedPreyGenome = normalizeGenomeV2({
      ...camoPreyGenome,
      id: 'g-exposed',
      camouflage: 0.05,
    });

    const predA = new Creature({
      id: 30,
      x: 20,
      y: 20,
      angle: 0,
      energy: 65,
      maxAge: 2000,
      genome: carnGenome,
    });
    predA.age = 400;
    predA.lastEat = 0.9;
    const preyMarginalSep = predA.effectiveRadius() + 1.0 + 0.78;
    const preyCamo = new Creature({
      id: 31,
      x: 20 + preyMarginalSep,
      y: 20,
      angle: 0,
      energy: 75,
      maxAge: 2000,
      genome: camoPreyGenome,
    });
    preyCamo.age = 400;

    engine.grid.terrain.fill(TERRAIN_REFUGE);
    const hashA = new SpatialHash(64, 64, 8);
    hashA.insert(0, predA.x, predA.y);
    hashA.insert(1, preyCamo.x, preyCamo.y);
    const refugeRes = resolvePredationAndMutualism([predA, preyCamo], hashA, engine.grid, 100, 'toroidal', []);
    assert.equal(refugeRes.predationEvents, 0);

    const predB = new Creature({
      id: 32,
      x: 20,
      y: 20,
      angle: 0,
      energy: 65,
      maxAge: 2000,
      genome: carnGenome,
    });
    predB.age = 400;
    predB.lastEat = 0.9;
    const preyExposed = new Creature({
      id: 33,
      x: 20 + predB.effectiveRadius() + 1.0 + 0.78,
      y: 20,
      angle: 0,
      energy: 75,
      maxAge: 2000,
      genome: exposedPreyGenome,
    });
    preyExposed.age = 400;

    engine.grid.terrain.fill(TERRAIN_FERTILE);
    const hashB = new SpatialHash(64, 64, 8);
    hashB.insert(0, predB.x, predB.y);
    hashB.insert(1, preyExposed.x, preyExposed.y);
    const fertileRes = resolvePredationAndMutualism([predB, preyExposed], hashB, engine.grid, 100, 'toroidal', []);
    assert.equal(fertileRes.predationEvents, 1);

    // 5. Mild seasonal cycle bounds and periodicity
    const s0 = computeSeasonState(0);
    const sSummer = computeSeasonState(400);
    const sWinter = computeSeasonState(1200);
    const sWrap = computeSeasonState(1600);
    assert.equal(s0.season, 'spring');
    assert.equal(sSummer.season, 'summer');
    assert.equal(sWinter.season, 'winter');
    assert.ok(sSummer.growthMult > sWinter.growthMult);
    assert.ok(sSummer.waterRadiusMult > sWinter.waterRadiusMult);
    assert.ok(sWinter.growthMult >= 0.77 && sSummer.growthMult <= 1.23);
    assert.ok(Math.abs(sWrap.growthMult - s0.growthMult) < 1e-6);
  });

  it('prevents manual spawnCreatureAt and spawnRigidObjectAt from getting trapped inside TERRAIN_ROCK', () => {
    const engine = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 3133,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        engine.grid.terrain[(30 + dy) * 64 + (30 + dx)] = TERRAIN_ROCK;
      }
    }
    engine.grid.finalizeTerrainEdits();

    const spawned = engine.spawnCreatureAt(30.5, 30.5);
    assert.ok(spawned);
    assert.equal(engine.grid.isRockAt(spawned.x, spawned.y), false);

    const obj = engine.spawnRigidObjectAt(30.5, 30.5);
    assert.ok(obj);
    assert.equal(engine.grid.isRockAt(obj.x, obj.y), false);

    // Completely rock-filled grid refuses manual spawn gracefully
    engine.grid.terrain.fill(TERRAIN_ROCK);
    engine.grid.finalizeTerrainEdits();
    assert.equal(engine.spawnCreatureAt(30.5, 30.5), null);
    assert.equal(engine.spawnRigidObjectAt(30.5, 30.5), null);
  });

  it('guards NaN LOS inputs, detects >48-cell rock barriers and tail raycast hits, and wraps narrow toroidal bounds cleanly', () => {
    const w = 120;
    const h = 32;
    const terrain = new Uint8Array(w * h).fill(TERRAIN_FERTILE);
    assert.equal(hasTerrainLineOfSight(terrain, w, h, Number.NaN, 10, 20, 10, false), false);
    assert.equal(raycastTerrainRock(terrain, w, h, 10, 10, Number.NaN, 0, 10, false), null);

    // 1-cell rock wall at x=60 spans y=0..31: long-range ray must not step over it
    for (let y = 0; y < h; y++) {
      terrain[y * w + 60] = TERRAIN_ROCK;
    }
    assert.equal(hasTerrainLineOfSight(terrain, w, h, 4.5, 16.5, 114.5, 16.5, false), false);

    // Exact fractional tail hit at maxRange
    const rayTerrain = new Uint8Array(40 * 16).fill(TERRAIN_FERTILE);
    rayTerrain[8 * 40 + 15] = TERRAIN_ROCK;
    const hitDist = raycastTerrainRock(rayTerrain, 40, 16, 5.2, 8.5, 1, 0, 10.0, false);
    assert.equal(hitDist, 10.0);

    // Narrow 1x1 toroidal arena wraps NaN/negative/oversized creature coordinates cleanly without NaN
    const tinyEng = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 919,
      preset: 'balanced_oasis',
      initialPopulation: 1,
      initialObjects: 1,
    });
    const c = tinyEng.creatures[0];
    c.x = Number.NaN;
    c.y = -0.25;
    enforceCreatureBounds(c, 1, 1, 'toroidal');
    assert.equal(c.x, 0.5);
    assert.ok(c.y >= 0 && c.y < 1);

    const obj = tinyEng.rigidObjects[0];
    obj.shape = 'box';
    obj.halfW = 2.0;
    obj.halfH = 0.5;
    obj.x = 12;
    obj.y = 12;
    tinyEng.grid.terrain.fill(TERRAIN_FERTILE);
    tinyEng.grid.terrain[12 * 64 + 13] = TERRAIN_ROCK;
    tinyEng.grid.finalizeTerrainEdits();
    assert.equal(resolveObjectVsTerrainRock(obj, tinyEng.grid), true);
  });

  it('computes 200-tick circadian daylight cycles and bounded downhill terrain flow fields', () => {
    assert.equal(DAY_PERIOD_TICKS, 200);
    const t0 = computeCircadianState(0);
    assert.ok(t0.daylight > 0.8 && t0.daylight <= 1);
    assert.equal(t0.label, 'day');

    const labels = new Set<string>();
    let sum = 0;
    for (let t = 0; t < DAY_PERIOD_TICKS; t++) {
      const c = computeCircadianState(t);
      assert.ok(c.daylight >= 0 && c.daylight <= 1, `out-of-range daylight ${c.daylight}`);
      labels.add(c.label);
      sum += c.daylight;
    }
    assert.equal(labels.size, 4, `expected all 4 circadian labels, got ${Array.from(labels).join(',')}`);
    assert.ok(Math.abs(sum / DAY_PERIOD_TICKS - 0.5) < 0.02);

    const cols = 16;
    const rows = 12;
    const elev = new Float32Array(cols * rows);
    const terr = new Uint8Array(cols * rows).fill(TERRAIN_FERTILE);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        elev[y * cols + x] = 1 - x / (cols - 1);
      }
    }
    terr[6 * cols + 8] = TERRAIN_ROCK;
    const { flowX, flowY } = computeTerrainFlowField(elev, terr, cols, rows, 'toroidal');
    assert.equal(flowX[6 * cols + 8], 0);
    assert.equal(flowY[6 * cols + 8], 0);
    assert.ok(flowX[3 * cols + 5] > 0.004, `expected downhill +x flow, got ${flowX[3 * cols + 5]}`);
    for (let i = 0; i < elev.length; i++) {
      assert.ok(Math.hypot(flowX[i], flowY[i]) <= 0.140001);
    }
  });

  it('keeps resolving object-pushed creatures out of terrain rock when creaturesAlreadyResolved is true', async () => {
    const { stepRigidPhysics } = await import('./Physics2D.ts');
    const eng = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 4141,
      preset: 'balanced_oasis',
      initialPopulation: 1,
      initialObjects: 1,
    });
    eng.grid.terrain.fill(TERRAIN_FERTILE);
    eng.grid.terrain[20 * 64 + 22] = TERRAIN_ROCK;
    eng.grid.finalizeTerrainEdits();

    const obj = eng.rigidObjects[0];
    obj.shape = 'circle';
    obj.halfW = 2.0;
    obj.halfH = 2.0;
    obj.mass = 500;
    obj.x = 19.8;
    obj.y = 20.5;
    obj.vx = 0;
    obj.vy = 0;

    const c = eng.creatures[0];
    c.x = 21.3;
    c.y = 20.5;
    c.vx = 0;
    c.vy = 0;

    const pushes = stepRigidPhysics(
      [obj],
      [c],
      64,
      64,
      'toroidal',
      eng.grid,
      undefined,
      undefined,
      true,
    );
    assert.ok(pushes >= 1);
    assert.notEqual(
      eng.grid.terrain[Math.floor(c.y) * 64 + Math.floor(c.x)],
      TERRAIN_ROCK,
      'Touched creature pushed by an object must still be pushed out of TERRAIN_ROCK',
    );
  });

  it('computes C^infinity toroidal baseTemp with polar/equator band, elevation lapse, and biome offsets', () => {
    const cols = 32;
    const rows = 24;
    const count = cols * rows;
    const elev = new Float32Array(count).fill(0.3);
    const terr = new Uint8Array(count).fill(TERRAIN_FERTILE);
    const tempLat = computeBaseTempMap(terr, elev, cols, rows);

    // Equator (row 12) warmer than pole (row 0), and north-south seam is continuous
    const poleT = tempLat[0];
    const eqT = tempLat[12 * cols];
    const wrapBotT = tempLat[(rows - 1) * cols];
    assert.ok(eqT > poleT + 0.15, `eq=${eqT} pole=${poleT}`);
    assert.ok(Math.abs(poleT - wrapBotT) < 0.025, `seam=${poleT} vs ${wrapBotT}`);

    // Higher elevation is cooler
    const highElev = new Float32Array(count).fill(0.9);
    const lowElev = new Float32Array(count).fill(0.1);
    const tempHigh = computeBaseTempMap(terr, highElev, cols, rows);
    const tempLow = computeBaseTempMap(terr, lowElev, cols, rows);
    assert.ok(tempLow[12 * cols] > tempHigh[12 * cols] + 0.1);

    // Biome thermal offsets: BARREN > FERTILE > REFUGE > WATER
    const rowIdx = 12 * cols;
    const barrenT = computeBaseTempMap(new Uint8Array(count).fill(TERRAIN_BARREN), elev, cols, rows)[rowIdx];
    const fertileT = eqT;
    const refugeT = computeBaseTempMap(new Uint8Array(count).fill(TERRAIN_REFUGE), elev, cols, rows)[rowIdx];
    const waterT = computeBaseTempMap(new Uint8Array(count).fill(TERRAIN_WATER), elev, cols, rows)[rowIdx];
    assert.ok(barrenT > fertileT && fertileT > refugeT && refugeT >= waterT);
  });
});
