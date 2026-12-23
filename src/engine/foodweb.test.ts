import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Creature, PREDATION_ASSIMILATION } from './Creature.ts';
import { computeEffectiveImmunity, computePreyVulnerabilityScore, isSuitablePrey, resolvePredationAndMutualism } from './Ecology.ts';
import { createStarterGenome, crossoverGenome, normalizeGenomeV2 } from './Genome.ts';
import { SeededRNG } from './prng.ts';
import { SimulationEngine } from './SimulationEngine.ts';
import { SpatialHash } from './SpatialHash.ts';
import { TERRAIN_FERTILE, TERRAIN_REFUGE, TERRAIN_ROCK } from './Terrain.ts';
import type { DietKind } from './types.ts';

function sumFloat32(arr: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  return sum;
}

describe('Food Web Balance — Selective Predation, Starvation & Resource Scarcity', () => {
  it('causes isolated organisms without food to weaken, die of starvation, and return carcass nutrients', () => {
    const engine = new SimulationEngine({
      width: 120,
      height: 80,
      seed: 1337,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.nutrients.fill(0);
    engine.grid.hazard.fill(0);
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    engine.grid.fertility.fill(0);
    engine.grid.nutrientPatches = [];
    engine.grid.vents = [];

    const rng = new SeededRNG(1337);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const genome = createStarterGenome(rng, 'H1', 'g-starve', 150, tracker, 'herbivore');
    const c = new Creature({
      id: 1,
      x: 60,
      y: 40,
      angle: 0,
      energy: 65,
      maxAge: 2500,
      genome,
    });
    engine.creatures.push(c);

    let sawStarving = false;
    for (let t = 0; t < 700; t++) {
      engine.step(1);
      if (engine.creatures.length > 0 && engine.creatures[0].starving) {
        sawStarving = true;
      }
      if (engine.creatures.length === 0) break;
    }

    assert.equal(sawStarving, true);
    assert.equal(engine.creatures.length, 0);
    assert.equal(engine.totalDeaths, 1);
    assert.equal(engine.starvationDeaths, 1);
    assert.equal(engine.predationDeaths, 0);
    assert.ok(sumFloat32(engine.grid.nutrients) > 0.05);
  });

  it('enforces trophic selectivity, bite-arc direction, energy transfer limit, and carcass decomposition', () => {
    const engine = new SimulationEngine({
      seed: 4242,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    const rng = new SeededRNG(4242);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };

    const predGenome = createStarterGenome(rng, 'C1', 'g-pred', 0, tracker, 'carnivore');
    const kinGenome = createStarterGenome(rng, 'C1', 'g-kin', 5, tracker, 'carnivore');
    const herbGenome = createStarterGenome(rng, 'H1', 'g-herb', 160, tracker, 'herbivore');
    const giantArmorGenome = createStarterGenome(rng, 'H2', 'g-giant', 210, tracker, 'herbivore');
    giantArmorGenome.baseSize = 1.65;
    giantArmorGenome.segments.push(
      { id: 90, parentIndex: 0, type: 'armor_storage', angleOffset: Math.PI, distance: 0.5, radius: 0.55, paramA: 1.8, paramB: 0 },
      { id: 91, parentIndex: 0, type: 'armor_storage', angleOffset: Math.PI * 0.5, distance: 0.5, radius: 0.55, paramA: 1.8, paramB: 0 },
      { id: 92, parentIndex: 0, type: 'armor_storage', angleOffset: -Math.PI * 0.5, distance: 0.5, radius: 0.55, paramA: 1.8, paramB: 0 },
    );

    const pred = new Creature({ id: 1, x: 50, y: 50, angle: 0, energy: 70, maxAge: 2000, genome: predGenome });
    const kin = new Creature({ id: 2, x: 51, y: 50, angle: 0, energy: 70, maxAge: 2000, genome: kinGenome });
    const giant = new Creature({ id: 3, x: 51, y: 50, angle: 0, energy: 140, maxAge: 2000, genome: giantArmorGenome });
    const herbRear = new Creature({ id: 4, x: 49.0, y: 50, angle: 0, energy: 65, maxAge: 2000, genome: herbGenome });
    const herbFront = new Creature({ id: 5, x: 51.1, y: 50, angle: 0, energy: 65, maxAge: 2000, genome: herbGenome });

    assert.equal(isSuitablePrey(pred, kin), false);
    assert.equal(isSuitablePrey(pred, giant), false);
    assert.equal(isSuitablePrey(pred, herbFront), true);

    pred.lastEat = 1.0;
    const hashRear = new SpatialHash(engine.grid.width, engine.grid.height, 8);
    hashRear.insert(0, pred.x, pred.y);
    hashRear.insert(1, herbRear.x, herbRear.y);
    const rearRes = resolvePredationAndMutualism(
      [pred, herbRear],
      hashRear,
      engine.grid,
      10,
      engine.grid.boundary,
      [],
    );
    assert.equal(rearRes.predationEvents, 0);
    assert.equal(herbRear.energy, 65);

    const preyFrontWeak = new Creature({
      id: 6,
      x: 51.0,
      y: 50,
      angle: 0,
      energy: 10,
      maxAge: 2000,
      genome: herbGenome,
    });
    engine.creatures = [pred, preyFrontWeak];
    pred.lastEat = 1.0;
    const beforePredE = pred.energy;
    const nutrientsBefore = sumFloat32(engine.grid.nutrients);
    engine.step(1);

    assert.equal(pred.kills, 1);
    assert.equal(engine.predationDeaths, 1);
    assert.ok(pred.energy > beforePredE - 5);
    assert.ok(pred.energy - beforePredE < 10 * PREDATION_ASSIMILATION + preyFrontWeak.traits.mass * 12);
    assert.notEqual(sumFloat32(engine.grid.nutrients), nutrientsBefore);
  });

  it('keeps nutrients scarce in migrating cyclical patches under carrying capacity and resets cleanly', () => {
    const engine = new SimulationEngine({
      seed: 7070,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });

    const patchCountInit = engine.grid.nutrientPatches.length;
    assert.ok(patchCountInit >= 6);
    const startX = engine.grid.nutrientPatches[0].x;
    const startY = engine.grid.nutrientPatches[0].y;

    engine.step(600);

    const stats = engine.grid.computeStats();
    let maxCell = 0;
    for (let i = 0; i < engine.grid.cellCount; i++) {
      if (engine.grid.nutrients[i] > maxCell) maxCell = engine.grid.nutrients[i];
    }

    assert.ok(stats.meanNutrients <= engine.grid.carryingCapacity + 0.04);
    assert.ok(stats.meanNutrients > 0.01);
    assert.ok(stats.activeNutrientRatio < 0.42);
    assert.ok(maxCell > stats.meanNutrients * 2.5);

    const movedDist = Math.hypot(
      engine.grid.nutrientPatches[0].x - startX,
      engine.grid.nutrientPatches[0].y - startY,
    );
    assert.ok(movedDist > 2.0);

    engine.starvationDeaths = 15;
    engine.predationDeaths = 7;
    engine.reset();
    assert.equal(engine.starvationDeaths, 0);
    assert.equal(engine.predationDeaths, 0);
    assert.equal(engine.grid.nutrientPatches.length, patchCountInit);
  });

  it(
    'maintains a closed-loop 1920x1200 toroidal ecosystem over 2,400 ticks with natural pyramid, migration, and telemetry',
    { timeout: 120000 },
    () => {
      const engine = new SimulationEngine({
        seed: 202612,
        preset: 'balanced_oasis',
      });
      assert.equal(engine.grid.width, 1920);
      assert.equal(engine.grid.height, 1200);
      assert.equal(engine.grid.cellScale, 4);
      assert.equal(engine.grid.boundary, 'toroidal');

      engine.step(300);
      assert.ok(engine.creatures.length < engine.maxPopulation);

      engine.step(2100);
      const ev = engine.computeEvolutionStats();

      assert.equal(ev.antiExtinctionInjections, 0);
      assert.ok(ev.population >= 40, `pop=${ev.population}`);
      assert.ok(ev.herbivoreCount > 0, `herb=${ev.herbivoreCount}`);
      assert.ok(ev.omnivoreCount + ev.carnivoreCount > 0, `pred=${ev.carnivoreCount}`);
      assert.ok(ev.maxGeneration >= 4, `maxGen=${ev.maxGeneration}`);
      assert.ok(ev.totalMigrations > 0, `totalMigrations=${ev.totalMigrations}`);
      assert.ok(ev.t1PlantEnergy > 0);
      assert.ok(Number.isFinite(ev.trophicTransferRatio));
      assert.ok(ev.maxTrophicLevel >= 2.0);
      assert.ok(engine.totalPredationEvents > 0);
      assert.ok(engine.starvationDeaths > 0);
      assert.ok(engine.predationDeaths > 0);
    },
  );

  it('decomposes carcass deposits gradually with neighbor diffusion and decay without dead-spot clustering spikes', () => {
    const engine = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 313,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    engine.grid.fertility.fill(0);
    engine.grid.nutrients.fill(0);
    engine.grid.hazard.fill(0);
    engine.grid.carcass.fill(0);
    engine.grid.nutrientPatches = [];
    engine.grid.vents = [];

    engine.grid.depositCarcass(32.5, 32.5, 1.6, 0.85);
    const initialCarcass = sumFloat32(engine.grid.carcass);
    const centerIdx = 32 * 64 + 32;
    const spreadIdx = 32 * 64 + 34;
    assert.ok(initialCarcass > 0.5);
    const initialSpread = engine.grid.carcass[spreadIdx];
    assert.equal(initialSpread, 0);

    engine.step(3);
    const afterDiffCarcass = sumFloat32(engine.grid.carcass);
    assert.ok(engine.grid.carcass[spreadIdx] > initialSpread);
    assert.ok(sumFloat32(engine.grid.nutrients) > 0);
    assert.ok(afterDiffCarcass < initialCarcass);

    engine.step(120);
    const finalCarcass = sumFloat32(engine.grid.carcass);
    let maxCellNutr = 0;
    for (let i = 0; i < engine.grid.cellCount; i++) {
      if (engine.grid.nutrients[i] > maxCellNutr) maxCellNutr = engine.grid.nutrients[i];
    }
    assert.ok(finalCarcass < initialCarcass * 0.25);
    assert.ok(engine.grid.carcass[centerIdx] < 0.02);
    assert.ok(maxCellNutr < 0.15);
  });

  it('applies density-dependent crowding metabolic drain to densely packed herbivores', () => {
    const makeCrowdedTest = (count: number): number => {
      const eng = new SimulationEngine({
        width: 64,
        height: 64,
        seed: 9191,
        preset: 'balanced_oasis',
        initialPopulation: 0,
        initialObjects: 0,
      });
      eng.grid.fertility.fill(0);
      eng.grid.nutrients.fill(0);
      eng.grid.hazard.fill(0);
      eng.grid.nutrientPatches = [];
      eng.grid.vents = [];
      const rng = new SeededRNG(9191);
      let inv = 1;
      const g = createStarterGenome(rng, 'H1', 'g-crowd', 150, { nextId: () => inv++ }, 'herbivore');
      for (let i = 0; i < count; i++) {
        const cr = new Creature({
          id: i + 1,
          x: 32 + (i % 3) * 0.4,
          y: 32 + Math.floor(i / 3) * 0.4,
          angle: 0,
          energy: 90,
          maxAge: 2000,
          genome: g,
        });
        cr.age = 400;
        eng.creatures.push(cr);
      }
      eng.step(6);
      return 90 - eng.creatures[0].energy;
    };

    const loneLoss = makeCrowdedTest(1);
    const packedLoss = makeCrowdedTest(7);
    assert.ok(packedLoss > loneLoss, `packedLoss=${packedLoss} loneLoss=${loneLoss}`);
  });

  it(
    'sustains herbivore-carnivore-omnivore coexistence below cap with late-stage predation over 5,000 ticks',
    { timeout: 240000 },
    () => {
      const engine = new SimulationEngine({
        seed: 202612,
        preset: 'balanced_oasis',
      });

      engine.step(4000);
      const killsAt4k = engine.predationDeaths;

      engine.step(1000);
      const ev = engine.computeEvolutionStats();

      assert.equal(ev.antiExtinctionInjections, 0);
      assert.ok(ev.population >= 30 && ev.population < engine.maxPopulation);
      assert.ok(ev.herbivoreCount > 0, `herb=${ev.herbivoreCount}`);
      assert.ok(ev.omnivoreCount > 0, `omni=${ev.omnivoreCount}`);
      assert.ok(ev.carnivoreCount > 0, `carn=${ev.carnivoreCount}`);
      assert.ok(ev.herbivoreCount > ev.carnivoreCount, `H=${ev.herbivoreCount} C=${ev.carnivoreCount}`);
      assert.ok(ev.herbivoreCount > ev.omnivoreCount, `H=${ev.herbivoreCount} O=${ev.omnivoreCount}`);
      assert.ok(engine.predationDeaths > killsAt4k);
    },
  );

  it('prevents near-cap FIFO carnivore reproductive lockout and blocks cross-guild sexual mating', () => {
    const capEngine = new SimulationEngine({
      width: 80,
      height: 80,
      seed: 5511,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      maxPopulation: 12,
      initialObjects: 0,
    });
    capEngine.grid.terrain.fill(TERRAIN_FERTILE);
    capEngine.grid.fertility.fill(0);
    capEngine.grid.nutrients.fill(0);
    capEngine.grid.hazard.fill(0);
    capEngine.grid.nutrientPatches = [];
    capEngine.grid.vents = [];

    const rngA = new SeededRNG(5511);
    let innovA = 1;
    const trackerA = { nextId: () => innovA++ };
    for (let i = 0; i < 10; i++) {
      const hg = normalizeGenomeV2({
        ...createStarterGenome(rngA, `H${i + 1}`, `gh-${i}`, 150, trackerA, 'herbivore'),
        sexualPreference: 0,
        reproductionThreshold: 0.62,
      });
      const h = new Creature({
        id: i + 1,
        x: 12 + (i % 5) * 13,
        y: 16 + Math.floor(i / 5) * 20,
        angle: 0,
        maxAge: 2000,
        genome: hg,
      });
      h.age = 400;
      h.reproCooldown = 0;
      h.energy = h.traits.maxEnergy * 0.99;
      capEngine.creatures.push(h);
    }
    const cg = normalizeGenomeV2({
      ...createStarterGenome(rngA, 'C1', 'gc-cap', 10, trackerA, 'carnivore'),
      sexualPreference: 0,
      reproductionThreshold: 0.65,
    });
    const carn = new Creature({
      id: 11,
      x: 70,
      y: 68,
      angle: 0,
      maxAge: 2000,
      genome: cg,
    });
    carn.age = 400;
    carn.reproCooldown = 0;
    carn.energy = carn.traits.maxEnergy * 0.99;
    capEngine.creatures.push(carn);

    capEngine.step(1);
    assert.ok(carn.gestationTimer > 0, 'Carnivore must reserve the remaining cap slot via gestation');
    capEngine.step(carn.gestationTimer);
    const carnAfter = capEngine.creatures.filter((c) => c.traits.dietKind === 'carnivore').length;
    assert.equal(capEngine.creatures.length, 12);
    assert.equal(carnAfter, 2);

    // Part B: Assortative trophic sexual mating prevents nearby same-hue herbivore crossover
    const mateEngine = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 5512,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      maxPopulation: 10,
      initialObjects: 0,
    });
    mateEngine.grid.terrain.fill(TERRAIN_FERTILE);
    mateEngine.grid.fertility.fill(0);
    mateEngine.grid.nutrients.fill(0);
    mateEngine.grid.hazard.fill(0);
    mateEngine.grid.nutrientPatches = [];
    mateEngine.grid.vents = [];

    const rngB = new SeededRNG(5512);
    let innovB = 1;
    const trackerB = { nextId: () => innovB++ };
    const mateCarnG = normalizeGenomeV2({
      ...createStarterGenome(rngB, 'C1', 'gc-mate', 30, trackerB, 'carnivore'),
      hue: 30,
      sexualPreference: 1.0,
      reproductionThreshold: 0.60,
      mutationRate: 0.05,
    });
    const mateHerbG = normalizeGenomeV2({
      ...createStarterGenome(rngB, 'H1', 'gh-mate', 35, trackerB, 'herbivore'),
      hue: 35,
      sexualPreference: 1.0,
      reproductionThreshold: 0.95,
    });

    const mateCarn = new Creature({
      id: 1,
      x: 32,
      y: 32,
      angle: Math.PI,
      maxAge: 2000,
      genome: mateCarnG,
    });
    mateCarn.age = 400;
    mateCarn.reproCooldown = 0;
    mateCarn.energy = mateCarn.traits.maxEnergy * 0.99;

    const mateHerb = new Creature({
      id: 2,
      x: 35,
      y: 32,
      angle: 0,
      maxAge: 2000,
      genome: mateHerbG,
    });
    mateHerb.age = 400;
    mateHerb.reproCooldown = 0;
    mateHerb.energy = mateHerb.traits.maxEnergy * 0.80;

    mateEngine.creatures.push(mateCarn, mateHerb);
    mateEngine.step(1);
    assert.equal(mateEngine.sexualBirths, 0);
    assert.equal(mateEngine.asexualBirths, 0);
    assert.equal(mateCarn.mateWaitTicks, 1);

    mateCarn.mateWaitTicks = 36;
    mateCarn.energy = mateCarn.traits.maxEnergy * 0.99;
    mateEngine.step(1);
    assert.ok(mateCarn.gestationTimer > 0 && !mateCarn.gestationSexual);
    mateEngine.step(mateCarn.gestationTimer);

    assert.equal(mateEngine.sexualBirths, 0);
    assert.equal(mateEngine.asexualBirths, 1);
  });

  it('minimizes immediate death-spot nutrient spikes and decomposes carcass gradually over time', () => {
    const engine = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 6622,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    engine.grid.nutrients.fill(0);
    engine.grid.carcass.fill(0);
    engine.grid.fertility.fill(0);
    engine.grid.hazard.fill(0);
    engine.grid.nutrientPatches = [];
    engine.grid.vents = [];

    const rng = new SeededRNG(6622);
    let nextId = 1;
    const g = createStarterGenome(rng, 'H1', 'g-elder', 150, { nextId: () => nextId++ }, 'herbivore');
    const elder = new Creature({
      id: 1,
      x: 32.5,
      y: 32.5,
      angle: 0,
      energy: 100,
      maxAge: 2000,
      genome: g,
    });
    elder.age = 1999;
    engine.creatures.push(elder);

    engine.step(1);
    assert.equal(engine.creatures.length, 0);

    let maxCellNutrDeath = 0;
    for (let i = 0; i < engine.grid.cellCount; i++) {
      if (engine.grid.nutrients[i] > maxCellNutrDeath) maxCellNutrDeath = engine.grid.nutrients[i];
    }
    const afterDeathCarcass = sumFloat32(engine.grid.carcass);
    const afterDeathNutr = sumFloat32(engine.grid.nutrients);

    assert.ok(maxCellNutrDeath < 0.015, `maxCellNutrDeath=${maxCellNutrDeath}`);
    assert.ok(afterDeathCarcass > afterDeathNutr, `carcass=${afterDeathCarcass} nutr=${afterDeathNutr}`);

    engine.step(120);
    let maxCellNutrAfter = 0;
    for (let i = 0; i < engine.grid.cellCount; i++) {
      if (engine.grid.nutrients[i] > maxCellNutrAfter) maxCellNutrAfter = engine.grid.nutrients[i];
    }
    const finalCarcass = sumFloat32(engine.grid.carcass);
    assert.ok(finalCarcass < afterDeathCarcass * 0.25, `finalCarcass=${finalCarcass}`);
    assert.ok(maxCellNutrAfter < 0.05, `maxCellNutrAfter=${maxCellNutrAfter}`);
  });

  it('separates packed multi-guild overlaps via 2-pass solver and penalizes omnivore crowding', () => {
    const engine = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 7733,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    engine.grid.fertility.fill(0);
    engine.grid.nutrients.fill(0);
    engine.grid.hazard.fill(0);
    engine.grid.nutrientPatches = [];
    engine.grid.vents = [];

    const rng = new SeededRNG(7733);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const diets: DietKind[] = [
      'herbivore',
      'herbivore',
      'herbivore',
      'herbivore',
      'omnivore',
      'omnivore',
      'carnivore',
      'carnivore',
    ];
    for (let i = 0; i < diets.length; i++) {
      const g = createStarterGenome(rng, `M${i}`, `gm-${i}`, i * 40, tracker, diets[i]);
      const cr = new Creature({
        id: i + 1,
        x: 31.6 + (i % 4) * 0.25,
        y: 31.6 + Math.floor(i / 4) * 0.5,
        angle: (i * Math.PI) / 4,
        maxAge: 2000,
        genome: g,
      });
      cr.age = 400;
      cr.reproCooldown = 50;
      cr.energy = cr.traits.maxEnergy * 0.90;
      engine.creatures.push(cr);
    }

    engine.step(10);
    let overlaps = 0;
    for (let i = 0; i < engine.creatures.length; i++) {
      const a = engine.creatures[i];
      for (let j = i + 1; j < engine.creatures.length; j++) {
        const b = engine.creatures[j];
        const minD = (a.effectiveRadius() + b.effectiveRadius()) * 0.90;
        if (Math.hypot(a.x - b.x, a.y - b.y) < minD) overlaps++;
      }
    }
    assert.ok(overlaps <= 1, `overlaps=${overlaps}`);

    const makeOmniCrowdTest = (count: number): number => {
      const eng = new SimulationEngine({
        width: 64,
        height: 64,
        seed: 7734,
        preset: 'balanced_oasis',
        initialPopulation: 0,
        initialObjects: 0,
      });
      eng.grid.terrain.fill(TERRAIN_FERTILE);
      eng.grid.fertility.fill(0);
      eng.grid.nutrients.fill(0);
      eng.grid.hazard.fill(0);
      eng.grid.nutrientPatches = [];
      eng.grid.vents = [];
      const oRng = new SeededRNG(7734);
      let inv = 1;
      const og = createStarterGenome(oRng, 'O1', 'go-crowd', 80, { nextId: () => inv++ }, 'omnivore');
      for (let i = 0; i < count; i++) {
        const cr = new Creature({
          id: i + 1,
          x: 32 + (i % 3) * 0.4,
          y: 32 + Math.floor(i / 3) * 0.4,
          angle: 0,
          energy: 90,
          maxAge: 2000,
          genome: og,
        });
        cr.age = 400;
        cr.reproCooldown = 50;
        eng.creatures.push(cr);
      }
      eng.step(6);
      return 90 - eng.creatures[0].energy;
    };

    const loneLoss = makeOmniCrowdTest(1);
    const packedLoss = makeOmniCrowdTest(7);
    assert.ok(packedLoss > loneLoss, `omni packedLoss=${packedLoss} loneLoss=${loneLoss}`);
  });

  it(
    'sustains multi-body-plan diversity and active speciation alongside trophic coexistence',
    { timeout: 120000 },
    () => {
      const engine = new SimulationEngine({
        seed: 404202,
        preset: 'lenia_blooms',
      });
      engine.step(1200);
      const ev = engine.computeEvolutionStats();
      assert.ok(ev.population >= 25, `pop=${ev.population}`);
      assert.ok(ev.herbivoreCount > 0, `herb=${ev.herbivoreCount}`);
      assert.ok(ev.carnivoreCount > 0, `carn=${ev.carnivoreCount}`);
      assert.ok(ev.bodyPlanCount >= 4, `bodyPlanCount=${ev.bodyPlanCount}`);
      assert.ok(ev.speciesCount >= 6, `speciesCount=${ev.speciesCount}`);
      assert.ok(ev.avgNeuralDepth >= 1.05, `avgNeuralDepth=${ev.avgNeuralDepth}`);
      assert.ok(ev.herbivoreCount > ev.carnivoreCount, 'Natural pyramid should keep herbivores > carnivores');
    },
  );

  it('exhibits Ecology of Fear response, omnivore valve switching, and smart migration reasons', () => {
    const engine = new SimulationEngine({
      width: 96,
      height: 64,
      seed: 8844,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    engine.grid.nutrientPatches = [];
    engine.grid.vents = [];
    const rng = new SeededRNG(8844);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const herbG = createStarterGenome(rng, 'H_FEAR', 'ghf', 140, tracker, 'herbivore');
    const carnG = createStarterGenome(rng, 'C_FEAR', 'gcf', 10, tracker, 'carnivore');
    const omniG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'O_SW', 'gosw', 60, tracker, 'omnivore'),
      dietPlasticity: 0.92,
    });

    const herb = new Creature({ id: 1, x: 40, y: 32, angle: 0, energy: 70, maxAge: 2000, genome: herbG });
    const carn = new Creature({ id: 2, x: 44, y: 32, angle: Math.PI, energy: 80, maxAge: 2000, genome: carnG });
    const omni = new Creature({ id: 3, x: 80, y: 32, angle: 0, energy: 70, maxAge: 2000, genome: omniG });
    engine.creatures.push(herb, carn, omni);
    engine.grid.nutrients.fill(0);
    engine.step(20);
    assert.ok(herb.fearLevel > 0.25, `Expected prey fear near predator, got ${herb.fearLevel}`);
    const sparseSwitch = omni.dietSwitch;
    engine.grid.fieldParams.nutrientGrowthRate = 0;
    engine.grid.fieldParams.nutrientDecay = 0;
    engine.grid.nutrients.fill(0.45);
    engine.grid.syncActivityMasksFromBuffers();
    engine.step(25);
    assert.ok(omni.dietSwitch < sparseSwitch, `Expected omnivore dietSwitch to lower under plant abundance: sparse=${sparseSwitch} rich=${omni.dietSwitch}`);
  });

  it('triggers resource migration for lone hungry carnivores without prey in sight', () => {
    const engine = new SimulationEngine({
      width: 128,
      height: 96,
      seed: 9101,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    engine.grid.fertility.fill(0);
    engine.grid.nutrients.fill(0);
    engine.grid.hazard.fill(0);
    engine.grid.carcass.fill(0);
    engine.grid.nutrientPatches = [];
    engine.grid.vents = [];
    engine.grid.deposit('nutrients', 84, 48, 10, 0.9);

    const rng = new SeededRNG(9101);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const carnG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'C_LONE', 'gcl', 0, tracker, 'carnivore'),
      migrationDrive: 0.90,
      crowdTolerance: 0.20,
    });
    const carn = new Creature({
      id: 1,
      x: 32,
      y: 48,
      angle: Math.PI,
      maxAge: 2200,
      genome: carnG,
    });
    carn.age = 300;
    carn.ticksSinceLastMeal = 180;
    carn.migrationCooldown = 0;
    carn.energy = carn.traits.maxEnergy * 0.24;
    engine.creatures.push(carn);

    let sawResourceMigration = false;
    for (let t = 0; t < 30; t++) {
      engine.step(1);
      if (carn.migrationTimer > 0 && carn.migrationReason === 'resource') {
        sawResourceMigration = true;
        break;
      }
    }

    assert.equal(sawResourceMigration, true);
    assert.ok(carn.migrationTimer > 0);
    assert.equal(carn.migrationReason, 'resource');
    assert.ok(engine.totalMigrations >= 1);
  });

  it('prevents carnivore satiety-vs-reproduction deadlock and enforces armed-omnivore mesopredator rules', () => {
    const engine = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 9202,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.terrain.fill(TERRAIN_FERTILE);

    const rng = new SeededRNG(9202);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const carnG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'C_REP', 'gcr', 5, tracker, 'carnivore', 'serpent'),
      baseSize: 1.15,
      reproductionThreshold: 0.76,
    });
    const herbG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'H_PREY', 'ghp', 160, tracker, 'herbivore', 'ciliate'),
      baseSize: 1.0,
      segments: [
        { id: 0, parentIndex: -1, type: 'herbivore_mouth', angleOffset: 0, distance: 0.6, radius: 0.28, paramA: 1.0, paramB: 0 },
        { id: 1, parentIndex: 0, type: 'thruster', angleOffset: Math.PI, distance: 0.6, radius: 0.28, paramA: 1.0, paramB: 0 },
        { id: 2, parentIndex: -1, type: 'eye_ray', angleOffset: 0.4, distance: 0.6, radius: 0.20, paramA: 0.9, paramB: 0 },
      ],
    });
    const omniG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'O_ARM', 'goa', 70, tracker, 'omnivore', 'ciliate'),
      baseSize: 1.15,
      segments: [
        { id: 0, parentIndex: -1, type: 'herbivore_mouth', angleOffset: -0.2, distance: 0.6, radius: 0.28, paramA: 1.0, paramB: 0 },
        { id: 1, parentIndex: -1, type: 'carnivore_mouth', angleOffset: 0.2, distance: 0.6, radius: 0.28, paramA: 1.1, paramB: 0 },
        { id: 2, parentIndex: 0, type: 'thruster', angleOffset: Math.PI, distance: 0.6, radius: 0.28, paramA: 1.0, paramB: 0 },
      ],
    });

    // Part A: repro-ready adult carnivore strikes when allowCarnReproHuntBoost=true, stops when false
    const makePair = () => {
      const p = new Creature({ id: 1, x: 20, y: 20, angle: 0, maxAge: 2000, genome: carnG });
      p.age = 450;
      p.reproCooldown = 0;
      p.energy = p.traits.maxEnergy * 0.78;
      p.lastEat = 1.0;
      const h = new Creature({ id: 2, x: 20.9, y: 20, angle: 0, energy: 60, maxAge: 2000, genome: herbG });
      h.age = 450;
      const sh = new SpatialHash(64, 64, 8);
      sh.insert(0, p.x, p.y);
      sh.insert(1, h.x, h.y);
      return { p, h, sh };
    };

    const throttled = makePair();
    const throttledRes = resolvePredationAndMutualism(
      [throttled.p, throttled.h],
      throttled.sh,
      engine.grid,
      10,
      'toroidal',
      [],
      0.72,
      false,
    );
    assert.equal(throttledRes.predationEvents, 0);
    assert.equal(throttled.h.energy, 60);

    const boosted = makePair();
    const boostedRes = resolvePredationAndMutualism(
      [boosted.p, boosted.h],
      boosted.sh,
      engine.grid,
      10,
      'toroidal',
      [],
      0.72,
      true,
    );
    assert.equal(boostedRes.predationEvents, 1);
    assert.ok(boosted.h.energy < 60);

    // Part B: Armed omnivore deterrence, non-suicidal carnivore exclusion & defensive counter-bite recoil
    const satiatedCarn = new Creature({ id: 10, x: 30, y: 30, angle: 0, maxAge: 2000, genome: carnG });
    satiatedCarn.age = 400;
    satiatedCarn.energy = satiatedCarn.traits.maxEnergy * 0.70;
    const desperateCarn = new Creature({ id: 11, x: 30, y: 30, angle: 0, maxAge: 2000, genome: carnG });
    desperateCarn.age = 400;
    desperateCarn.energy = desperateCarn.traits.maxEnergy * 0.30;
    const healthyOmni = new Creature({ id: 12, x: 30.8, y: 30, angle: Math.PI, maxAge: 2000, genome: omniG });
    healthyOmni.age = 400;
    healthyOmni.energy = healthyOmni.traits.maxEnergy * 0.85;
    healthyOmni.carcassConsumedRatio = 1.0;

    assert.equal(isSuitablePrey(satiatedCarn, healthyOmni), false);
    assert.equal(isSuitablePrey(desperateCarn, healthyOmni), true);
    healthyOmni.energy = healthyOmni.traits.maxEnergy * 0.30;
    assert.equal(isSuitablePrey(healthyOmni, satiatedCarn), false);

    // Counter-bite recoil lowers carnivore net energy relative to biting an identical-mass unarmed prey
    const disarmG = normalizeGenomeV2({
      ...omniG,
      id: 'goa-unarmed',
      segments: omniG.segments.map((s) =>
        s.type === 'carnivore_mouth' ? { ...s, type: 'herbivore_mouth' as const } : s,
      ),
    });
    const runCounterTrial = (preyGenome: typeof omniG) => {
      const pred = new Creature({ id: 20, x: 40, y: 40, angle: 0, maxAge: 2000, genome: carnG });
      pred.age = 400;
      pred.energy = pred.traits.maxEnergy * 0.30;
      pred.lastEat = 1.0;
      const beforeE = pred.energy;
      const prey = new Creature({ id: 21, x: 40.9, y: 40, angle: 0, energy: 80, maxAge: 2000, genome: preyGenome });
      prey.age = 400;
      const sh = new SpatialHash(64, 64, 8);
      sh.insert(0, pred.x, pred.y);
      sh.insert(1, prey.x, prey.y);
      resolvePredationAndMutualism([pred, prey], sh, engine.grid, 20, 'toroidal', [], 0.85, true);
      return pred.energy - beforeE;
    };
    const gainVsArmedOmni = runCounterTrial(omniG);
    const gainVsUnarmed = runCounterTrial(disarmG);
    assert.ok(
      gainVsArmedOmni < gainVsUnarmed,
      `Expected counter-bite recoil: gainVsArmedOmni=${gainVsArmedOmni} vs gainVsUnarmed=${gainVsUnarmed}`,
    );
  });

  it('guides scavenging via sampleCarcassGradient, feeds omnivores on carcasses, and preserves O/C mouths across crossover', () => {
    const engine = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 9303,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    engine.grid.fertility.fill(0);
    engine.grid.nutrients.fill(0);
    engine.grid.hazard.fill(0);
    engine.grid.carcass.fill(0);
    engine.grid.nutrientPatches = [];
    engine.grid.vents = [];

    engine.grid.depositCarcass(23, 20, 2.5, 1.0);
    const grad = engine.grid.sampleCarcassGradient(20, 20);
    assert.ok(grad.dx > 0, `Expected positive East carcass gradient, got dx=${grad.dx}`);
    assert.ok(Math.abs(grad.dx) > Math.abs(grad.dy));

    const rng = new SeededRNG(9303);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const omniG = createStarterGenome(rng, 'O_SCAV', 'gos', 65, tracker, 'omnivore');

    const runScav = (withCarcass: boolean) => {
      const eng = new SimulationEngine({
        width: 64,
        height: 64,
        seed: 9304,
        preset: 'balanced_oasis',
        initialPopulation: 0,
        initialObjects: 0,
      });
      eng.grid.terrain.fill(TERRAIN_FERTILE);
      eng.grid.fertility.fill(0);
      eng.grid.nutrients.fill(0);
      eng.grid.hazard.fill(0);
      eng.grid.carcass.fill(0);
      eng.grid.nutrientPatches = [];
      eng.grid.vents = [];
      if (withCarcass) {
        eng.grid.depositCarcass(32, 32, 2.4, 2.2);
      }
      const o = new Creature({ id: 1, x: 32, y: 32, angle: 0, maxAge: 2000, genome: omniG });
      o.age = 350;
      o.energy = o.traits.maxEnergy * 0.45;
      eng.creatures.push(o);
      const carcBefore = sumFloat32(eng.grid.carcass);
      eng.step(3);
      return {
        energy: o.energy,
        carcDrop: carcBefore - sumFloat32(eng.grid.carcass),
      };
    };

    const bare = runScav(false);
    const scav = runScav(true);
    assert.ok(scav.energy > bare.energy, `scavE=${scav.energy} bareE=${bare.energy}`);
    assert.ok(scav.carcDrop > 0.05, `carcDrop=${scav.carcDrop}`);

    // O x O crossover preserves both mouths; C x C preserves carnivore_mouth
    const omniA = normalizeGenomeV2({
      ...createStarterGenome(rng, 'OA', 'goa', 60, tracker, 'omnivore'),
      mutationRate: 0.05,
    });
    const omniB = normalizeGenomeV2({
      ...createStarterGenome(rng, 'OB', 'gob', 75, tracker, 'omnivore'),
      mutationRate: 0.05,
    });
    const carnA = normalizeGenomeV2({
      ...createStarterGenome(rng, 'CA', 'gca', 10, tracker, 'carnivore'),
      mutationRate: 0.05,
    });
    const carnB = normalizeGenomeV2({
      ...createStarterGenome(rng, 'CB', 'gcb', 20, tracker, 'carnivore'),
      mutationRate: 0.05,
    });

    let omniKept = 0;
    let carnKept = 0;
    for (let k = 0; k < 20; k++) {
      const childO = crossoverGenome(omniA, omniB, new SeededRNG(1000 + k), `co-${k}`, tracker, true);
      if (
        childO.segments.some((s) => s.type === 'herbivore_mouth') &&
        childO.segments.some((s) => s.type === 'carnivore_mouth')
      ) {
        omniKept++;
      }
      const childC = crossoverGenome(carnA, carnB, new SeededRNG(2000 + k), `cc-${k}`, tracker, true);
      if (
        childC.segments.some((s) => s.type === 'carnivore_mouth') &&
        !childC.segments.some((s) => s.type === 'herbivore_mouth')
      ) {
        carnKept++;
      }
    }
    assert.ok(omniKept >= 17, `Expected O x O crossover to preserve both mouths (>=17/20), got ${omniKept}/20`);
    assert.ok(carnKept >= 17, `Expected C x C crossover to preserve carnivore mouth (>=17/20), got ${carnKept}/20`);
  });

  it('filters reproCrowd by Euclidean 6.2 radius (H-01), occludes food eye-rays with rock walls (M-03), and scales TERRAIN_REFUGE detection from huntR (M-04)', () => {
    // Part A (H-01): Neighbors inside overlapping 8x8 hash cells at distance 8..13 (> 6.2) must NOT block reproduction
    const crowdEng = new SimulationEngine({
      width: 80,
      height: 80,
      seed: 9401,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    crowdEng.grid.terrain.fill(TERRAIN_FERTILE);
    crowdEng.grid.fertility.fill(0);
    crowdEng.grid.nutrients.fill(0);
    crowdEng.grid.hazard.fill(0);
    crowdEng.grid.nutrientPatches = [];
    crowdEng.grid.vents = [];

    const rng = new SeededRNG(9401);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const fertileG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'H-eucl', 'ge-1', 120, tracker, 'herbivore'),
      sexualPreference: 0,
      reproductionThreshold: 0.60,
    });
    const mother = new Creature({ id: 1, x: 10.5, y: 10.5, angle: 0, maxAge: 2000, genome: fertileG });
    mother.age = 350;
    mother.reproCooldown = 0;
    mother.energy = mother.traits.maxEnergy * 0.96;
    mother.lastReproduce = 1.0;
    crowdEng.creatures.push(mother);

    // 6 neighbors at distances ~8.0..12.6 inside overlapping hash cells (x=18..22, y=10..14)
    const decoyCoords: Array<[number, number]> = [
      [18.6, 10.5],
      [19.2, 11.2],
      [20.1, 12.1],
      [21.0, 10.8],
      [21.5, 13.0],
      [19.8, 13.8],
    ];
    for (let i = 0; i < decoyCoords.length; i++) {
      const [dx, dy] = decoyCoords[i];
      const decoy = new Creature({ id: i + 2, x: dx, y: dy, angle: 0, maxAge: 2000, genome: fertileG });
      decoy.age = 350;
      decoy.reproCooldown = 500;
      decoy.energy = decoy.traits.maxEnergy * 0.45;
      crowdEng.creatures.push(decoy);
    }
    crowdEng.step(1);
    assert.ok(mother.gestationTimer > 0, 'Euclidean-clear fertile herbivore must start gestation despite outer hash bucket decoys');
    crowdEng.step(mother.gestationTimer);
    assert.equal(crowdEng.totalBirths, 1, 'Euclidean-clear fertile herbivore must reproduce despite outer hash bucket decoys');

    // Part B (M-03): 1-cell TERRAIN_ROCK wall at x=22 blocks food eye-ray sensing behind it
    const occEng = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 9402,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    occEng.grid.terrain.fill(TERRAIN_FERTILE);
    occEng.grid.waterProximity.fill(0);
    occEng.grid.fertility.fill(0);
    occEng.grid.nutrients.fill(0);
    occEng.grid.hazard.fill(0);
    occEng.grid.nutrientPatches = [];
    occEng.grid.vents = [];
    occEng.grid.fieldParams.nutrientGrowthRate = 0;
    occEng.grid.fieldParams.nutrientDiffusion = 0;
    for (let y = 24; y <= 36; y++) {
      occEng.grid.terrain[y * 64 + 22] = TERRAIN_ROCK;
    }
    for (let y = 28; y <= 32; y++) {
      for (let x = 24; x <= 28; x++) {
        occEng.grid.nutrients[y * 64 + x] = 0.95;
      }
    }
    occEng.grid.finalizeTerrainEdits();
    occEng.grid.syncActivityMasksFromBuffers();

    const baseEyeG = createStarterGenome(rng, 'H-eye', 'ge-eye', 120, tracker, 'herbivore');
    const eyeHerbG = normalizeGenomeV2({
      ...baseEyeG,
      eyePlacement: 1.0,
      segments: [
        { id: 0, parentIndex: -1, type: 'herbivore_mouth', angleOffset: 0, distance: 0.6, radius: 0.35, paramA: 1.0, paramB: 0 },
        { id: 1, parentIndex: 0, type: 'eye_ray', angleOffset: 0, distance: 0.5, radius: 0.25, paramA: 1.5, paramB: 0 },
      ],
    });
    const viewer = new Creature({ id: 1, x: 20.5, y: 30.5, angle: 0, maxAge: 2000, genome: eyeHerbG });
    viewer.age = 350;
    occEng.creatures.push(viewer);
    occEng.step(1);
    assert.equal(viewer.brain.activations[3], 0, 'Rock wall must occlude food eye-ray sensor completely');

    // Part C (M-04): TERRAIN_REFUGE detection scales from huntR (not inflated queryR) under low preyDensityScale
    const refEng = new SimulationEngine({
      width: 400,
      height: 400,
      seed: 9403,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    refEng.grid.terrain.fill(TERRAIN_REFUGE);
    refEng.grid.fertility.fill(0);
    refEng.grid.nutrients.fill(0);
    refEng.grid.hazard.fill(0);
    refEng.grid.nutrientPatches = [];
    refEng.grid.vents = [];
    refEng.grid.finalizeTerrainEdits();

    const predG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'C-ref', 'gc-ref', 10, tracker, 'carnivore'),
      eyePlacement: 1.0,
    });
    const hideG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'H-ref', 'gh-ref', 160, tracker, 'herbivore'),
      camouflage: 1.0,
      aquaticAdaptation: 0,
      aridTolerance: 0,
      thermalTolerance: 0,
    });
    const carn = new Creature({ id: 1, x: 191.5, y: 200, angle: 0, maxAge: 2000, genome: predG });
    carn.age = 350;
    carn.energy = carn.traits.maxEnergy * 0.35;
    const hider = new Creature({ id: 2, x: 200, y: 200, angle: 0, maxAge: 2000, genome: hideG });
    hider.age = 350;
    hider.lastBurst = -1;
    refEng.creatures.push(carn, hider);
    refEng.step(1);
    assert.equal(carn.huntTargetId, null, 'Camouflaged prey 8.5 cells away in TERRAIN_REFUGE must stay hidden at low prey density');
  });

  it(
    'sustains stable multi-biome flora coverage (~30%-55%) and multi-patch diversity past tick 1,000 under closed-loop grazing',
    { timeout: 120000 },
    () => {
      const engine = new SimulationEngine({
        width: 1920,
        height: 1200,
        cellScale: 4,
        seed: 70719,
        preset: 'balanced_oasis',
      });
      const checkpoints: number[] = [];
      const post1kPatches: number[] = [];
      let minPatches = Infinity;
      let minRichness = Infinity;
      for (let t = 500; t <= 2000; t += 500) {
        engine.step(500);
        const st = engine.grid.computeStats();
        checkpoints.push(st.habitableFloraCoverage);
        if (t >= 1000) {
          post1kPatches.push(st.floraPatchCount);
          minPatches = Math.min(minPatches, st.floraPatchCount);
          minRichness = Math.min(minRichness, st.floraBiomeRichness);
          assert.ok(
            st.habitableFloraCoverage >= 0.18 && st.habitableFloraCoverage <= 0.70,
            `tick ${t} floraCov=${st.habitableFloraCoverage} out of [0.18, 0.70]`,
          );
        }
      }
      const post1k = checkpoints.slice(1);
      const meanPost1k = post1k.reduce((a, b) => a + b, 0) / post1k.length;
      const meanPost1kPatches =
        post1kPatches.reduce((a, b) => a + b, 0) / Math.max(1, post1kPatches.length);
      assert.ok(meanPost1k >= 0.25 && meanPost1k <= 0.62, `mean post-1k floraCov=${meanPost1k}`);
      assert.ok(
        minPatches >= 2,
        `expected >= 2 distinct flora patches at every checkpoint, got ${minPatches}`,
      );
      assert.ok(
        meanPost1kPatches >= 3,
        `expected mean post-1k flora patches >= 3, got ${meanPost1kPatches.toFixed(2)}`,
      );
      assert.ok(minRichness >= 0.35, `expected floraBiomeRichness >= 0.35, got ${minRichness}`);
    },
  );

  it('buffers intake via gutFill digestion lag and enforces digestive satiety hunting gate', () => {
    const engine = new SimulationEngine({
      width: 96,
      height: 96,
      seed: 711,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    engine.grid.fertility.fill(0.8);
    engine.grid.nutrients.fill(0);
    engine.grid.hazard.fill(0);
    engine.grid.nutrientPatches = [];
    engine.grid.vents = [];
    engine.grid.finalizeTerrainEdits();
    engine.grid.deposit('nutrients', 48, 48, 4.0, 0.9);
    engine.grid.syncActivityMasksFromBuffers();

    const rng = new SeededRNG(711);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const hg = normalizeGenomeV2({
      ...createStarterGenome(rng, 'H-gut', 'gh-gut', 140, tracker, 'herbivore'),
      sexualPreference: 0,
    });
    const motors = hg.neuralSpec.neurons.filter((n) => n.kind === 'motor');
    if (motors[2]) motors[2].bias = 2.0;
    const grazer = new Creature({ id: 1, x: 48, y: 48, angle: 0, maxAge: 2000, genome: hg });
    grazer.age = 350;
    grazer.energy = grazer.traits.maxEnergy * 0.25;
    engine.creatures.push(grazer);

    engine.step(3);
    const fillAfterGraze = grazer.gutFill;
    assert.ok(fillAfterGraze > 0, `expected gutFill > 0 after grazing, got ${fillAfterGraze}`);

    engine.grid.nutrients.fill(0);
    engine.grid.fertility.fill(0);
    engine.grid.syncActivityMasksFromBuffers();
    engine.step(12);
    assert.ok(grazer.gutFill < fillAfterGraze, `expected digestion drain from ${fillAfterGraze}, got ${grazer.gutFill}`);

    // Carnivore satiety gate: full gut blocks new strike, empty gut executes strike & fills gut
    const predG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'C-gut', 'gc-gut', 10, tracker, 'carnivore'),
      sexualPreference: 0,
    });
    const pred = new Creature({ id: 2, x: 48, y: 48, angle: 0, maxAge: 2000, genome: predG });
    pred.age = 350;
    pred.energy = pred.traits.maxEnergy * 0.45;
    pred.lastEat = 1.0;
    const prey = new Creature({ id: 3, x: 49.5, y: 48, angle: 0, maxAge: 2000, genome: hg });
    prey.age = 350;
    prey.energy = prey.traits.maxEnergy * 0.40;

    const hash = new SpatialHash(engine.grid.width, engine.grid.height, 8);
    hash.insert(0, pred.x, pred.y);
    hash.insert(1, prey.x, prey.y);
    const buf: number[] = [];

    pred.gutFill = pred.traits.gutCapacity * 0.90;
    const blocked = resolvePredationAndMutualism(
      [pred, prey],
      hash,
      engine.grid,
      10,
      'toroidal',
      buf,
      0.85,
      true,
      6,
    );
    assert.equal(blocked.predationEvents, 0);

    pred.gutFill = 0;
    pred.attackCooldown = 0;
    const hunted = resolvePredationAndMutualism(
      [pred, prey],
      hash,
      engine.grid,
      11,
      'toroidal',
      buf,
      0.85,
      true,
      6,
    );
    assert.equal(hunted.predationEvents, 1);
    assert.ok(pred.gutFill > 0);
  });

  it('spreads density-dependent pathogens with SIR immunity, culling preference, and diseaseDeaths', () => {
    const engine = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 812,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    engine.grid.fertility.fill(0);
    engine.grid.nutrients.fill(0);
    engine.grid.hazard.fill(0);
    engine.grid.nutrientPatches = [];
    engine.grid.vents = [];
    engine.grid.finalizeTerrainEdits();

    const rng = new SeededRNG(812);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const hg = normalizeGenomeV2({
      ...createStarterGenome(rng, 'H-sir', 'gh-sir', 140, tracker, 'herbivore'),
      sexualPreference: 0,
    });
    for (let i = 0; i < 26; i++) {
      const c = new Creature({
        id: i + 1,
        x: 32 + ((i % 5) - 2) * 0.45,
        y: 32 + (Math.floor(i / 5) - 2.5) * 0.45,
        angle: 0,
        energy: 95,
        maxAge: 2000,
        genome: hg,
      });
      c.age = 350;
      if (i === 0) {
        c.pathogenLoad = 0.85;
        c.pathogenStrain = 101;
      }
      engine.creatures.push(c);
    }

    const healthyRef = engine.creatures[1];
    const sickRef = engine.creatures[0];
    assert.ok(
      computePreyVulnerabilityScore(sickRef, 4, 2) >
        computePreyVulnerabilityScore(healthyRef, 4, 2),
    );

    engine.step(20);
    const infectedNeighbors = engine.creatures.slice(1).filter((c) => c.pathogenLoad > 0.02).length;
    assert.ok(infectedNeighbors > 0, 'expected pathogen contagion among clustered hosts');
    assert.ok(engine.creatures.some((c) => c.immunity > 0), 'expected SIR immunity buildup');

    // Terminal low-energy infected host increments diseaseDeaths cleanly
    const doomed = new Creature({ id: 99, x: 10, y: 10, angle: 0, energy: 0.02, maxAge: 2000, genome: hg });
    doomed.age = 350;
    doomed.pathogenLoad = 0.95;
    engine.creatures.push(doomed);
    engine.step(4);
    assert.ok(engine.diseaseDeaths >= 1, `expected diseaseDeaths >= 1, got ${engine.diseaseDeaths}`);
  });

  it('enforces strain-specific SIR cross-protection, T4+ trophic gating, conservative excretion, flora defense/zoochory, and cleaner/mixotroph symbiosis', () => {
    const rng = new SeededRNG(9101);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const cleanG = createStarterGenome(rng, 'CLN', 'g-cln', 180, tracker, 'omnivore', 'crustacean');
    cleanG.detritivory = 0.72;
    cleanG.bioluminescence = 0.1;
    cleanG.photosynthesis = 0.1;
    cleanG.dormancyTolerance = 0.08;
    const clnNorm = normalizeGenomeV2(cleanG);

    const cleaner = new Creature({ id: 1, x: 32, y: 24, angle: 0, energy: 70, maxAge: 2000, genome: clnNorm });
    cleaner.immunity = 0.80;
    cleaner.immuneStrain = 101;
    assert.equal(computeEffectiveImmunity(cleaner, 101), 0.80);
    const expectedHetero = 0.80 * (0.18 + 0.30 * cleaner.genome.immuneInvestment);
    assert.ok(Math.abs(computeEffectiveImmunity(cleaner, 202) - expectedHetero) < 1e-6);

    const carnG = createStarterGenome(rng, 'CRN', 'g-crn', 10, tracker, 'carnivore', 'leviathan');
    const client = new Creature({ id: 2, x: 33.2, y: 24, angle: 0, energy: 90, maxAge: 2000, genome: carnG });
    client.pathogenLoad = 0.55;
    client.pathogenStrain = 303;
    // Cleaner truce protects detritivorous cleaner from infected carnivore client
    assert.equal(isSuitablePrey(client, cleaner), false);

    // Cleaner removes client parasites and increments symbiosisCount conservatively
    const cleanEng = new SimulationEngine({ width: 64, height: 48, seed: 9102, preset: 'balanced_oasis', initialPopulation: 0, initialObjects: 0 });
    cleanEng.creatures = [cleaner, client];
    cleanEng.grid.nutrients.fill(0);
    cleanEng.grid.carcass.fill(0);
    cleanEng.step(1);
    assert.ok(cleaner.symbiosisCount >= 1, 'expected cleaner-client parasite removal symbiosis');
    assert.ok(cleanEng.computeEvolutionStats().totalSymbiosisEvents >= 1);

    // T4+ requires realizedTrophicLevel >= 3.35 (kills >= 3 alone is not apex)
    const apexEng = new SimulationEngine({ width: 64, height: 48, seed: 9103, preset: 'balanced_oasis', initialPopulation: 0, initialObjects: 0 });
    const cLowT = new Creature({ id: 10, x: 20, y: 20, angle: 0, energy: 80, maxAge: 2000, genome: carnG });
    cLowT.kills = 5;
    cLowT.realizedTrophicLevel = 3.1;
    const cHighT = new Creature({ id: 11, x: 40, y: 20, angle: 0, energy: 80, maxAge: 2000, genome: carnG });
    cHighT.kills = 2;
    cHighT.realizedTrophicLevel = 3.45;
    apexEng.creatures = [cLowT, cHighT];
    const apexStats = apexEng.computeEvolutionStats();
    assert.equal(apexStats.apexCarnivoreCount, 1);

    // Conservative excretion requires wasteBuffer > 0.002 and depletes it instead of creating matter from nothing
    const excEng = new SimulationEngine({ width: 64, height: 48, seed: 9104, preset: 'balanced_oasis', initialPopulation: 0, initialObjects: 0 });
    excEng.grid.terrain.fill(TERRAIN_FERTILE);
    excEng.grid.fertility.fill(0.5);
    excEng.grid.baseFertility.fill(0.5);
    excEng.grid.nutrients.fill(0);
    excEng.grid.carcass.fill(0);
    excEng.grid.finalizeTerrainEdits();
    const herbG = createStarterGenome(rng, 'HRB', 'g-hrb', 120, tracker, 'herbivore', 'manta');
    const unfed = new Creature({ id: 16, x: 32, y: 24, angle: 0, energy: 90, maxAge: 2000, genome: herbG });
    unfed.wasteBuffer = 0;
    excEng.creatures = [unfed];
    excEng.tick = 0; // (0 + 16) & 7 === 0
    excEng.step(1);
    assert.equal(sumFloat32(excEng.grid.carcass), 0);

    // Buffered waste & gutSeeds excrete + germinate on low-nutrient land
    unfed.x = 32;
    unfed.y = 24;
    unfed.wasteBuffer = 0.05;
    unfed.gutSeeds = 0.5;
    unfed.gutSeedDefense = 0.4;
    excEng.grid.nutrients.fill(0.02);
    excEng.tick = 16; // (16 + 16) & 7 === 0 during stepCreatures before tick++
    excEng.step(1);
    assert.ok(unfed.wasteBuffer < 0.05, 'expected wasteBuffer to drain on excretion tick');
    assert.ok(excEng.computeEvolutionStats().totalSeedDispersals >= 1, 'expected zoochory seed dispersal');
  });

  it('tracks complete bio-energy (gutFill + gestationEnergy), parasite tier energy, and Lindeman assimilation flux (A-06)', () => {
    const rng = new SeededRNG(9427);
    const tracker = { nextId: () => 1, edgeInnovation: (a: number, b: number) => a * 100 + b };
    const eng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 9428,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    const h = new Creature({
      id: 1,
      x: 20,
      y: 20,
      angle: 0,
      energy: 50,
      maxAge: 2000,
      genome: createStarterGenome(rng, 'H1', 'g1', 120, tracker, 'herbivore', 'amoeboid'),
    });
    h.gutFill = 12;
    h.gestationEnergy = 18;
    const c = new Creature({
      id: 2,
      x: 40,
      y: 20,
      angle: 0,
      energy: 60,
      maxAge: 2000,
      genome: createStarterGenome(rng, 'C1', 'g2', 10, tracker, 'carnivore', 'serpent'),
    });
    const par = new Creature({
      id: 3,
      x: 30,
      y: 30,
      angle: 0,
      energy: 40,
      maxAge: 2000,
      genome: normalizeGenomeV2({
        ...createStarterGenome(rng, 'P1', 'g3', 280, tracker, 'herbivore', 'ciliate'),
        baseSize: 0.7,
        parasitism: 0.85,
      }),
    });
    par.realizedTrophicLevel = 2.85;
    eng.creatures = [h, c, par];

    // Tick 0 fallback uses standing stock ratio including gutFill + gestationEnergy and routes animal-feeding parasite to T3
    const ev0 = eng.computeEvolutionStats();
    assert.ok(Math.abs(ev0.totalBioEnergy - 180) < 1e-6, `Expected 180 totalBioEnergy, got ${ev0.totalBioEnergy}`);
    assert.ok(Math.abs(ev0.t2HerbEnergy - 80) < 1e-6);
    assert.ok(Math.abs(ev0.t3CarnEnergy - 100) < 1e-6);
    assert.equal(ev0.herbivoreCount, 2);
    assert.equal(ev0.carnivoreCount, 1);
    assert.ok(
      Math.abs((ev0.t2HerbEnergy + ev0.t25OmniEnergy + ev0.t3CarnEnergy + ev0.t4ApexEnergy) - ev0.totalBioEnergy) < 1e-6,
    );
    assert.ok(Math.abs(ev0.trophicTransferRatio - 100 / 80) < 1e-6);

    // Once EMA assimilation flux is active (> 0.05), trophicTransferRatio switches to flux ratio
    eng.primaryAssimilatedFlux = 100;
    eng.secondaryAssimilatedFlux = 12;
    const evFlux = eng.computeEvolutionStats();
    assert.ok(Math.abs(evFlux.trophicTransferRatio - 0.12) < 1e-6, `Expected 0.12 flux ratio, got ${evFlux.trophicTransferRatio}`);

    // History totalBioEnergy must match computeEvolutionStats().totalBioEnergy (incl. gutFill + gestationEnergy)
    h.gutFill = 11.5;
    h.gestationEnergy = 19.25;
    h.gestationTimer = 25;
    eng.step(15 - (eng.tick % 15));
    const latestHist = eng.history[eng.history.length - 1];
    const latestStats = eng.computeEvolutionStats();
    assert.ok(h.gutFill > 0 && h.gestationEnergy > 0);
    assert.ok(
      Math.abs(latestHist.totalBioEnergy - latestStats.totalBioEnergy) < 1e-6,
      `Expected history totalBioEnergy (${latestHist.totalBioEnergy}) === stats (${latestStats.totalBioEnergy})`,
    );
  });

  it('does not resurrect recoil-killed predators, harvest prey carcass, or wipe predation lastDamageSource (H-3)', () => {
    const rng = new SeededRNG(9701);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const carnG = createStarterGenome(rng, 'REC_C', 'grec-c', 15, tracker, 'carnivore', 'serpent');
    const venomPreyG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'REC_P', 'grec-p', 180, tracker, 'herbivore', 'amoeboid'),
      baseSize: 1.0,
      segments: [
        { id: 0, parentIndex: -1, type: 'herbivore_mouth', angleOffset: 0, distance: 0.4, radius: 0.3, paramA: 1.0, paramB: 0 },
        { id: 1, parentIndex: 0, type: 'toxin_gland', angleOffset: 0, distance: 0.5, radius: 0.35, paramA: 1.8, paramB: 0.8 },
        { id: 2, parentIndex: 0, type: 'venom_fang', angleOffset: 0.4, distance: 0.5, radius: 0.32, paramA: 1.8, paramB: 0.8 },
      ],
    });

    const runRecoilCase = (predEnergyFrac: number, predEnergyAbs: number | null, predHealth: number) => {
      const eng = new SimulationEngine({
        width: 48,
        height: 48,
        seed: 9702,
        preset: 'balanced_oasis',
        initialPopulation: 0,
        initialObjects: 0,
      });
      eng.grid.terrain.fill(TERRAIN_FERTILE);
      eng.grid.finalizeTerrainEdits();
      const pred = new Creature({ id: 1, x: 20, y: 20, angle: 0, maxAge: 2000, genome: carnG });
      const prey = new Creature({ id: 2, x: 20.9, y: 20, angle: Math.PI, maxAge: 2000, genome: venomPreyG });
      pred.age = 400;
      prey.age = 400;
      pred.energy = predEnergyAbs !== null ? predEnergyAbs : pred.effectiveMaxEnergy() * predEnergyFrac;
      pred.health = predHealth;
      pred.lastEat = 1.0;
      prey.energy = 0.2;
      prey.health = 0.05;
      prey.carcassConsumedRatio = 0;

      const hash = new SpatialHash(48, 48, 8);
      hash.insert(0, pred.x, pred.y);
      hash.insert(1, prey.x, prey.y);
      resolvePredationAndMutualism([pred, prey], hash, eng.grid, 10, 'toroidal', [], 0.9);
      return { eng, pred, prey };
    };

    // (a) Fatal health recoil with positive energy preserves lastDamageSource='predation', carcass untouched, counted as predationDeaths
    const caseA = runRecoilCase(0.65, null, 0.001);
    assert.equal(caseA.pred.health, 0);
    assert.ok(caseA.pred.energy > 0);
    assert.equal(caseA.pred.lastDamageSource, 'predation');
    assert.equal(caseA.prey.carcassConsumedRatio, 0);
    caseA.eng.creatures = [caseA.pred];
    caseA.eng.step(1);
    assert.equal(caseA.eng.predationDeaths, 1);
    assert.equal(caseA.eng.starvationDeaths, 0);

    // (b) Fatal energy recoil with positive health must NOT resurrect predator or harvest carcass
    const caseB = runRecoilCase(0, 0.05, 0.9);
    assert.ok(caseB.pred.energy <= 0, `Recoil-killed predator must not resurrect: energy=${caseB.pred.energy}`);
    assert.equal(caseB.pred.lastDamageSource, 'predation');
    assert.equal(caseB.prey.carcassConsumedRatio, 0);
  });

  it('keeps apexCarnivoreCount aligned with t4ApexEnergy for high-trophic animal-feeding ectoparasites', () => {
    const rng = new SeededRNG(9710);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const omniParG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'OM_PAR', 'gompar', 280, tracker, 'omnivore', 'amoeboid'),
      baseSize: 0.8,
      parasitism: 0.8,
    });
    const eng = new SimulationEngine({
      width: 48,
      height: 48,
      seed: 9711,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    const par = new Creature({ id: 1, x: 24, y: 24, angle: 0, maxAge: 2000, genome: omniParG });
    par.energy = 60;
    par.realizedTrophicLevel = 3.5;
    eng.creatures = [par];
    const stats = eng.computeEvolutionStats();
    assert.ok(par.traits.parasiticEfficiency >= 0.45);
    assert.equal(stats.apexCarnivoreCount, 1);
    assert.ok(stats.t4ApexEnergy > 0);
    assert.equal(stats.apexCarnivoreCount > 0, stats.t4ApexEnergy > 0);
  });
});
