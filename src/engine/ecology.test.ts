import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Creature } from './Creature.ts';
import {
  computeAposematicAversion,
  computeDefensePower,
  isActiveCleaner,
  isKinProtected,
  isSuitablePrey,
  resolvePredationAndMutualism,
} from './Ecology.ts';
import { computeMorphologyTraits, createStarterGenome, normalizeGenomeV2 } from './Genome.ts';
import {
  FIRST_MOTOR_ID,
  SENSOR_COUNT,
  compileNeuralNet,
  createStarterNeuralNet,
  forwardCompiledNet,
} from './NeuralNet.ts';
import {
  raycastRigidObject,
  resolveCreatureVsObject,
  resolveObjectVsObject,
  stepRigidPhysics,
} from './Physics2D.ts';
import { SeededRNG } from './prng.ts';
import { SimulationEngine } from './SimulationEngine.ts';
import { SpatialHash } from './SpatialHash.ts';
import { TERRAIN_FERTILE, TERRAIN_ROCK } from './Terrain.ts';

function assertZeroNaNAndWallContainment(engine: SimulationEngine): void {
  const w = engine.grid.width;
  const h = engine.grid.height;

  for (const c of engine.creatures) {
    assert.equal(Number.isFinite(c.x), true);
    assert.equal(Number.isFinite(c.y), true);
    assert.equal(Number.isFinite(c.vx), true);
    assert.equal(Number.isFinite(c.vy), true);
    assert.equal(Number.isFinite(c.angle), true);
    assert.equal(Number.isFinite(c.energy), true);
    assert.ok(c.x >= 0 && c.x <= w);
    assert.ok(c.y >= 0 && c.y <= h);
  }

  for (const obj of engine.rigidObjects) {
    assert.equal(Number.isFinite(obj.x), true);
    assert.equal(Number.isFinite(obj.y), true);
    assert.equal(Number.isFinite(obj.vx), true);
    assert.equal(Number.isFinite(obj.vy), true);
    assert.equal(Number.isFinite(obj.angle), true);
    assert.equal(Number.isFinite(obj.angularVelocity), true);
    assert.ok(obj.x >= 0 && obj.x <= w);
    assert.ok(obj.y >= 0 && obj.y <= h);
  }
}

describe('Stage 3 — Pushable RigidObjects, Predation, Swarm Signaling & Anti-Extinction', () => {
  it('survives high-intensity creature & object collision stress with zero NaN and zero wall tunneling', () => {
    const engine = new SimulationEngine({
      width: 80,
      height: 60,
      seed: 9090,
      preset: 'balanced_oasis',
      initialPopulation: 120,
      maxPopulation: 160,
      initialObjects: 30,
    });

    for (let i = 0; i < engine.creatures.length; i++) {
      const c = engine.creatures[i];
      c.vx = engine.rng.range(-1.5, 1.5);
      c.vy = engine.rng.range(-1.5, 1.5);
    }
    for (let i = 0; i < engine.rigidObjects.length; i++) {
      const o = engine.rigidObjects[i];
      o.vx = engine.rng.range(-1.6, 1.6);
      o.vy = engine.rng.range(-1.6, 1.6);
      o.angularVelocity = engine.rng.range(-0.2, 0.2);
    }

    const startPositions = engine.rigidObjects.map((o) => ({ x: o.x, y: o.y }));
    engine.step(400);

    assertZeroNaNAndWallContainment(engine);
    assert.ok(engine.totalObjectInteractions > 0);

    const movedObjects = engine.rigidObjects.filter(
      (o, idx) =>
        Math.hypot(o.x - startPositions[idx].x, o.y - startPositions[idx].y) > 0.05 ||
        o.pushCount > 0,
    );
    assert.ok(movedObjects.length > 0);
  });

  it('resolves carnivore predation with energy conservation and alarm signal emission', () => {
    const engine = new SimulationEngine({
      seed: 4242,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.terrain.fill(TERRAIN_FERTILE);

    const rng = new SeededRNG(4242);
    let innov = 1;
    const tracker = { nextId: () => innov++ };

    const carnGenome = createStarterGenome(rng, 'C1', 'gc', 0, tracker, 'carnivore');
    const herbGenome = createStarterGenome(rng, 'H1', 'gh', 160, tracker, 'herbivore');

    const pred = new Creature({
      id: 1,
      x: 40,
      y: 40,
      angle: 0,
      energy: 60,
      maxAge: 2000,
      genome: carnGenome,
    });
    pred.lastEat = 1.0;

    const prey = new Creature({
      id: 2,
      x: 41.1,
      y: 40,
      angle: 0,
      energy: 75,
      maxAge: 2000,
      genome: herbGenome,
    });

    const list = [pred, prey];
    const hash = new SpatialHash(engine.grid.width, engine.grid.height, 8);
    hash.insert(0, pred.x, pred.y);
    hash.insert(1, prey.x, prey.y);

    const beforeSum = pred.energy + prey.energy;
    const res = resolvePredationAndMutualism(
      list,
      hash,
      engine.grid,
      10,
      engine.grid.boundary,
      [],
    );

    assert.equal(res.predationEvents, 1);
    assert.ok(prey.energy < 75);
    assert.ok(pred.energy > 60);
    assert.ok(pred.energy + prey.energy <= beforeSum + 1e-4);
    assert.equal(prey.activeSignal, -1);
  });

  it('disables natural animal spawning after extinction and requires explicit manual reseeding', () => {
    const engine = new SimulationEngine({
      seed: 7777,
      preset: 'balanced_oasis',
      initialPopulation: 40,
    });

    assert.equal(engine.enableAntiExtinction, false);
    engine.creatures = [];
    engine.tick = 10;

    engine.step(140);

    assert.equal(engine.creatures.length, 0);
    assert.equal(engine.antiExtinctionInjections, 0);
    assert.equal(engine.computeEvolutionStats().extinct, true);
    assert.ok(engine.grid.computeStats().meanNutrients > 0);

    const added = engine.reseedColonyManual(8);
    assert.equal(added, 8);
    assert.equal(engine.creatures.length, 8);
    assert.equal(engine.computeEvolutionStats().extinct, false);
  });

  it('prevents predator parents and kin from cannibalizing newborn and juvenile offspring', () => {
    const engine = new SimulationEngine({
      width: 80,
      height: 80,
      seed: 6464,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    const rng = new SeededRNG(6464);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };

    const carnGenome = createStarterGenome(rng, 'C1', 'g-mom', 0, tracker, 'carnivore');
    const kinGenome = createStarterGenome(rng, 'C1', 'g-kin', 6, tracker, 'carnivore');
    const herbGenome = createStarterGenome(rng, 'H1', 'g-prey', 175, tracker, 'herbivore');

    const starvingParent = new Creature({
      id: 1,
      x: 40,
      y: 40,
      angle: 0,
      energy: 6,
      maxAge: 2000,
      genome: carnGenome,
    });
    starvingParent.age = 500;
    starvingParent.starving = true;
    starvingParent.lastEat = 1.0;

    const ownNewborn = new Creature({
      id: 2,
      x: 41.0,
      y: 40,
      angle: 0,
      energy: 28,
      maxAge: 2000,
      parentIds: [1],
      genome: { ...carnGenome, id: 'g-baby', generation: 2 },
    });
    ownNewborn.age = 5;

    const newbornKin = new Creature({
      id: 3,
      x: 41.05,
      y: 40.05,
      angle: 0,
      energy: 28,
      maxAge: 2000,
      genome: kinGenome,
    });
    newbornKin.age = 15;

    assert.equal(isKinProtected(starvingParent, ownNewborn), true);
    assert.equal(isSuitablePrey(starvingParent, ownNewborn), false);
    assert.equal(isKinProtected(starvingParent, newbornKin), true);
    assert.equal(isSuitablePrey(starvingParent, newbornKin), false);

    const hashProtected = new SpatialHash(80, 80, 8);
    const protectedList = [starvingParent, ownNewborn, newbornKin];
    hashProtected.insert(0, starvingParent.x, starvingParent.y);
    hashProtected.insert(1, ownNewborn.x, ownNewborn.y);
    hashProtected.insert(2, newbornKin.x, newbornKin.y);
    const protectedRes = resolvePredationAndMutualism(
      protectedList,
      hashProtected,
      engine.grid,
      50,
      engine.grid.boundary,
      [],
    );
    assert.equal(protectedRes.predationEvents, 0);
    assert.ok(ownNewborn.energy >= 28);
    assert.ok(newbornKin.energy >= 28);
    assert.equal(ownNewborn.lastHitTick, -999);
    assert.equal(newbornKin.lastHitTick, -999);

    // Unrelated prey in front is still hunted
    const adultHerb = new Creature({
      id: 4,
      x: 41.0,
      y: 40,
      angle: 0,
      energy: 50,
      maxAge: 2000,
      genome: herbGenome,
    });
    adultHerb.age = 500;
    const hashUnrelated = new SpatialHash(80, 80, 8);
    hashUnrelated.insert(0, starvingParent.x, starvingParent.y);
    hashUnrelated.insert(1, adultHerb.x, adultHerb.y);
    const attackRes = resolvePredationAndMutualism(
      [starvingParent, adultHerb],
      hashUnrelated,
      engine.grid,
      51,
      engine.grid.boundary,
      [],
    );
    assert.equal(attackRes.predationEvents, 1);
    assert.ok(adultHerb.energy < 50);
  });

  it(
    'maintains coexisting herbivores and predators with active signaling and object pushing across 2,500 steps',
    { timeout: 60000 },
    () => {
      const engine = new SimulationEngine({
        width: 640,
        height: 400,
        cellScale: 2,
        seed: 202612,
        preset: 'balanced_oasis',
        initialPopulation: 70,
        maxPopulation: 260,
        initialObjects: 24,
      });

      engine.step(2500);
      assertZeroNaNAndWallContainment(engine);

      const stats = engine.computeEvolutionStats();
      assert.ok(stats.population >= 16);
      assert.ok(stats.herbivoreCount > 0);
      assert.ok(stats.carnivoreCount + stats.omnivoreCount > 0);
      assert.ok(stats.totalObjectInteractions > 0);
      assert.ok(stats.totalPredationEvents > 0);
      assert.ok(stats.totalSignalEvents > 0);
    },
  );

  it('serializes and deserializes Stage 3 rigid objects, archive, and counters identically', () => {
    const engine = new SimulationEngine({
      seed: 31415,
      preset: 'balanced_oasis',
      initialPopulation: 50,
      initialObjects: 10,
    });
    engine.step(180);

    const snapshot = engine.serialize();
    const restored = new SimulationEngine({
      seed: 1,
      preset: 'lenia_blooms',
      initialPopulation: 0,
      initialObjects: 0,
    });
    restored.deserialize(snapshot);

    assert.equal(restored.rigidObjects.length, engine.rigidObjects.length);
    assert.equal(restored.eliteArchive.size(), engine.eliteArchive.size());
    assert.equal(restored.totalObjectInteractions, engine.totalObjectInteractions);
    assert.equal(restored.totalPredationEvents, engine.totalPredationEvents);

    engine.step(25);
    restored.step(25);

    assert.equal(restored.creatures.length, engine.creatures.length);
    for (let i = 0; i < engine.rigidObjects.length; i++) {
      assert.equal(restored.rigidObjects[i].x, engine.rigidObjects[i].x);
      assert.equal(restored.rigidObjects[i].y, engine.rigidObjects[i].y);
      assert.equal(restored.rigidObjects[i].angle, engine.rigidObjects[i].angle);
    }
  });

  it('guards Physics2D and computeMorphologyTraits against non-finite inputs and extreme friction', () => {
    const rng = new SeededRNG(888);
    let nextId = 1;
    const genome = createStarterGenome(rng, 'H1', 'g-phys', 120, { nextId: () => nextId++ }, 'herbivore');
    genome.baseSize = Number.NaN;
    genome.metabolicRate = Number.POSITIVE_INFINITY;
    const safeTraits = computeMorphologyTraits(genome);
    assert.equal(Number.isFinite(safeTraits.mass), true);
    assert.equal(Number.isFinite(safeTraits.maxEnergy), true);
    assert.ok(safeTraits.baseUpkeep > 0 && Number.isFinite(safeTraits.baseUpkeep));

    const engine = new SimulationEngine({
      seed: 889,
      preset: 'balanced_oasis',
      initialPopulation: 1,
      initialObjects: 1,
    });
    const obj = engine.rigidObjects[0];
    obj.friction = 5.0;
    obj.restitution = 9.0;
    obj.vx = 0.5;
    stepRigidPhysics(engine.rigidObjects, engine.creatures, 256, 160, 'toroidal');
    assert.equal(Number.isFinite(obj.vx), true);
    assert.ok(Math.abs(obj.vx) <= 2.2);

    assert.equal(
      raycastRigidObject(Number.NaN, 10, 1, 0, 10, obj, 256, 160, false),
      null,
    );
    assert.equal(raycastRigidObject(10, 10, 1, 0, -2, obj, 256, 160, false), null);
  });

  it('enforces toroidal bounds in stepRigidPhysics even when grid has zero rock hits', () => {
    const torEng = new SimulationEngine({
      width: 40,
      height: 40,
      seed: 1213,
      preset: 'lenia_blooms',
      initialPopulation: 1,
      initialObjects: 1,
    });
    torEng.grid.terrain.fill(TERRAIN_FERTILE);
    const tObj = torEng.rigidObjects[0];
    const tCre = torEng.creatures[0];
    tObj.x = 42.5;
    tObj.y = -1.5;
    tObj.vx = 0;
    tObj.vy = 0;
    tCre.x = -1.25;
    tCre.y = 41.75;

    stepRigidPhysics(torEng.rigidObjects, torEng.creatures, 40, 40, 'toroidal', torEng.grid);
    assert.ok(tObj.x >= 0 && tObj.x < 40);
    assert.ok(tObj.y >= 0 && tObj.y < 40);
    assert.ok(tCre.x >= 0 && tCre.x < 40);
    assert.ok(tCre.y >= 0 && tCre.y < 40);
  });

  it('triggers toxin recoil, seamless toroidal border crossing, and density-driven smart migration', () => {
    // 1. Toxin gland offensive bonus & defensive recoil on attacker
    const runBiteTrial = (withToxin: boolean) => {
      const eng = new SimulationEngine({
        width: 64,
        height: 64,
        seed: 3131,
        preset: 'balanced_oasis',
        initialPopulation: 0,
        initialObjects: 0,
      });
      eng.grid.terrain.fill(TERRAIN_FERTILE);
      const tRng = new SeededRNG(3131);
      let invId = 1;
      const tTracker = { nextId: () => invId++ };
      const pGenome = createStarterGenome(tRng, 'P1', 'g-p', 10, tTracker, 'carnivore');
      const hBase = createStarterGenome(tRng, 'H1', 'g-h', 160, tTracker, 'herbivore');
      const preyGenome = withToxin
        ? normalizeGenomeV2({
            ...hBase,
            segments: [
              ...hBase.segments.slice(0, 3),
              { id: 99, parentIndex: 0, type: 'toxin_gland', angleOffset: Math.PI, distance: 0.5, radius: 0.38, paramA: 1.6, paramB: 0 },
            ],
          })
        : normalizeGenomeV2({ ...hBase, segments: [...hBase.segments.slice(0, 3)] });
      const pr = new Creature({ id: 1, x: 20, y: 20, angle: 0, energy: 70, maxAge: 2000, genome: pGenome });
      const py = new Creature({ id: 2, x: 21.1, y: 20, angle: Math.PI, energy: 85, maxAge: 2000, genome: preyGenome });
      pr.lastEat = 1.0;
      eng.creatures.push(pr, py);
      const sh = new SpatialHash(64, 64, 8);
      sh.insert(0, pr.x, pr.y);
      sh.insert(1, py.x, py.y);
      const counts = resolvePredationAndMutualism(eng.creatures, sh, eng.grid, 10, 'toroidal', []);
      return { predEnergy: pr.energy, preyEnergy: py.energy, counts };
    };

    const baselineBite = runBiteTrial(false);
    const toxinBite = runBiteTrial(true);
    assert.equal(toxinBite.counts.predationEvents, 1);
    assert.ok(toxinBite.preyEnergy < 85);
    assert.ok(
      toxinBite.predEnergy < baselineBite.predEnergy,
      `Expected toxin recoil: toxinPred=${toxinBite.predEnergy} vs baselinePred=${baselineBite.predEnergy}`,
    );

    const rng = new SeededRNG(3131);
    let inv = 100;
    const tracker = { nextId: () => inv++ };

    // 2. Borderless toroidal crossing across all 4 edges without wall clamping
    const torEng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 4444,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    torEng.grid.terrain.fill(TERRAIN_FERTILE);
    const flyer = new Creature({
      id: 1,
      x: 63.6,
      y: 0.3,
      angle: -Math.PI * 0.25,
      vx: 0.9,
      vy: -0.8,
      energy: 90,
      maxAge: 2000,
      genome: createStarterGenome(rng, 'W1', 'gw', 150, tracker, 'herbivore'),
    });
    torEng.creatures.push(flyer);
    torEng.step(2);
    assert.ok(flyer.x >= 0 && flyer.x < 3.0, `Expected toroidal wrap X < 3, got ${flyer.x}`);
    assert.ok(flyer.y > 45.0 && flyer.y < 48.0, `Expected toroidal wrap Y > 45, got ${flyer.y}`);

    // 3. Smart crowding + resource-depletion migration activation & dispersal
    const migEng = new SimulationEngine({
      width: 128,
      height: 96,
      seed: 5555,
      preset: 'lenia_blooms',
      initialPopulation: 0,
      initialObjects: 0,
    });
    migEng.grid.terrain.fill(TERRAIN_FERTILE);
    migEng.grid.fertility.fill(0);
    migEng.grid.nutrients.fill(0.01);
    migEng.grid.vents = [];
    migEng.grid.nutrientPatches = [];
    // Place nutrient frontier rich zone 35 cells East so migration chooses clear resource sector
    migEng.grid.deposit('nutrients', 68, 48, 10, 0.95);
    const migGenome = normalizeGenomeV2({
      ...createStarterGenome(rng, 'M1', 'gm', 150, tracker, 'herbivore'),
      migrationDrive: 0.95,
      crowdTolerance: 0.08,
    });
    for (let i = 0; i < 10; i++) {
      const mc = new Creature({
        id: i + 1,
        x: 32 + (i % 4) * 0.9,
        y: 48 + Math.floor(i / 4) * 0.9,
        angle: Math.PI,
        energy: 95,
        maxAge: 2000,
        genome: migGenome,
      });
      mc.age = 300;
      migEng.creatures.push(mc);
    }
    migEng.step(55);
    const migStats = migEng.computeEvolutionStats();
    assert.ok(migEng.totalMigrations > 0, `Expected totalMigrations > 0, got ${migEng.totalMigrations}`);
    assert.ok(migStats.migratingCount > 0 || migEng.creatures.some((c) => Math.hypot(c.x - 32, c.y - 48) > 8));

    // Pack hunting carcass share remains strictly energy-conserving and credits packKills
    const packEng = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 9912,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    packEng.grid.terrain.fill(TERRAIN_FERTILE);
    const pRng = new SeededRNG(9912);
    let pid = 1;
    const ptrk = { nextId: () => pid++ };
    const packGen = normalizeGenomeV2({
      ...createStarterGenome(pRng, 'C_PACK', 'gcp', 10, ptrk, 'carnivore', 'leviathan'),
      packCoordination: 0.90,
      dentition: 0.88,
      eyePlacement: 0.88,
    });
    const preyGen = createStarterGenome(pRng, 'H_WEAK', 'ghw', 160, ptrk, 'herbivore');
    const killer = new Creature({ id: 1, x: 20, y: 20, angle: 0, energy: 60, maxAge: 2000, genome: packGen });
    const mate = new Creature({ id: 2, x: 22, y: 21, angle: 0, energy: 50, maxAge: 2000, genome: packGen });
    const weakPrey = new Creature({ id: 3, x: 21.1, y: 20, angle: 0, energy: 4, maxAge: 2000, genome: preyGen });
    killer.lastEat = 1.0;
    packEng.creatures.push(killer, mate, weakPrey);
    const sh = new SpatialHash(64, 64, 8);
    for (let i = 0; i < packEng.creatures.length; i++) sh.insert(i, packEng.creatures[i].x, packEng.creatures[i].y);
    const buf: number[] = [];
    const eBefore = killer.energy + mate.energy + weakPrey.energy + weakPrey.traits.mass * 13.0;
    const pkRes = resolvePredationAndMutualism(packEng.creatures, sh, packEng.grid, 10, 'toroidal', buf, 0.9);
    assert.ok(pkRes.packKills >= 1, `Expected packKills >= 1, got ${pkRes.packKills}`);
    assert.ok(mate.energy > 50, 'Packmate should receive shared carcass harvest');
    assert.ok(killer.energy + mate.energy + Math.max(0, weakPrey.energy) <= eBefore + 1e-4);
  });

  it('targets isolated stragglers over herded herbivores, classifies lethal venom recoil as predation, and guards manual reseed', () => {
    const eng = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 7575,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      maxPopulation: 6,
      initialObjects: 0,
    });
    eng.grid.terrain.fill(TERRAIN_FERTILE);
    const rng = new SeededRNG(7575);
    let nid = 1;
    const trk = { nextId: () => nid++ };

    const predGen = createStarterGenome(rng, 'PRED', 'gp', 0, trk, 'carnivore');
    const herbGen = createStarterGenome(rng, 'HERD', 'gh', 150, trk, 'herbivore');

    const pred = new Creature({ id: 1, x: 30, y: 30, angle: 0, energy: 40, maxAge: 2000, genome: predGen });
    pred.lastEat = 1.0;

    // Equidistant prey: herdedH (2 nearby mates at <=6.5) vs stragglerH (outside mate radius)
    const herdedH = new Creature({ id: 2, x: 31.0, y: 29.5, angle: 0, energy: 70, maxAge: 2000, genome: herbGen });
    const herdMate1 = new Creature({ id: 3, x: 31.0, y: 23.6, angle: 0, energy: 70, maxAge: 2000, genome: herbGen });
    const herdMate2 = new Creature({ id: 4, x: 31.8, y: 23.6, angle: 0, energy: 70, maxAge: 2000, genome: herbGen });
    const stragglerH = new Creature({ id: 5, x: 31.0, y: 30.5, angle: 0, energy: 70, maxAge: 2000, genome: herbGen });

    eng.creatures.push(pred, herdedH, herdMate1, herdMate2, stragglerH);
    const sh = new SpatialHash(64, 64, 8);
    for (let i = 0; i < eng.creatures.length; i++) sh.insert(i, eng.creatures[i].x, eng.creatures[i].y);
    const nBuf: number[] = [];
    resolvePredationAndMutualism(eng.creatures, sh, eng.grid, 10, 'toroidal', nBuf, 0.9);
    assert.ok(stragglerH.energy < 70, 'Predator should strike isolated straggler first');
    assert.equal(herdedH.energy, 70, 'Herded herbivore should be spared over straggler');

    // Venom recoil lethality must preserve predation death source instead of resetting to none
    const toxicPreyGen = normalizeGenomeV2({
      ...herbGen,
      segments: [
        { id: 0, parentIndex: -1, type: 'herbivore_mouth', angleOffset: 0, distance: 0.6, radius: 0.3, paramA: 1.0, paramB: 0 },
        { id: 1, parentIndex: 0, type: 'toxin_gland', angleOffset: Math.PI, distance: 0.6, radius: 0.3, paramA: 1.4, paramB: 0 },
        { id: 2, parentIndex: 0, type: 'toxin_gland', angleOffset: 0.5, distance: 0.6, radius: 0.3, paramA: 1.4, paramB: 0 },
        { id: 3, parentIndex: 0, type: 'toxin_gland', angleOffset: -0.5, distance: 0.6, radius: 0.3, paramA: 1.4, paramB: 0 },
      ],
    });
    const weakPred = new Creature({ id: 10, x: 10, y: 10, angle: 0, energy: 0.5, maxAge: 2000, genome: predGen });
    weakPred.lastEat = 1.0;
    const toxicPrey = new Creature({ id: 11, x: 10.8, y: 10, angle: 0, energy: 0.5, maxAge: 2000, genome: toxicPreyGen });
    toxicPrey.carcassConsumedRatio = 1.0;
    const recoilSh = new SpatialHash(64, 64, 8);
    recoilSh.insert(0, weakPred.x, weakPred.y);
    recoilSh.insert(1, toxicPrey.x, toxicPrey.y);
    resolvePredationAndMutualism([weakPred, toxicPrey], recoilSh, eng.grid, 12, 'toroidal', [], 0.9);
    assert.ok(weakPred.energy <= 0, `Expected lethal venom recoil, remaining energy=${weakPred.energy}`);
    assert.equal(weakPred.lastDamageSource, 'predation');

    // reseedColonyManual(1) spawns herbivore and respects maxPopulation ceiling without no-op overflow
    eng.creatures = [];
    const oneSpawn = eng.reseedColonyManual(1);
    assert.equal(oneSpawn, 1);
    assert.equal(eng.creatures[0].traits.dietKind, 'herbivore');
    eng.reseedColonyManual(5);
    assert.equal(eng.creatures.length, 6);
    assert.equal(eng.reseedColonyManual(8), 0);
  });

  it('prevents zombie carcass sharing on zero-energy creatures, excludes dead signalers, and caps serialized speciesFounders at 768', () => {
    const eng = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 6161,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    eng.grid.terrain.fill(TERRAIN_FERTILE);

    const rng = new SeededRNG(6162);
    let nextInn = 100;
    const innTracker = { nextId: () => nextInn++ };
    const predGen = normalizeGenomeV2({
      ...createStarterGenome(rng, 'lin.pack', 'g.pack.1', 0, innTracker, 'carnivore'),
      speciesId: 'sp.pack.1',
      segments: [
        { id: 0, parentIndex: -1, type: 'carnivore_mouth', angleOffset: 0, distance: 0.6, radius: 0.3, paramA: 1.4, paramB: 0 },
        { id: 1, parentIndex: 0, type: 'thruster', angleOffset: Math.PI, distance: 0.6, radius: 0.3, paramA: 1.0, paramB: 0 },
      ],
    });
    const herbGen = normalizeGenomeV2({
      ...createStarterGenome(rng, 'lin.prey', 'g.prey.1', 120, innTracker, 'herbivore'),
      speciesId: 'sp.prey.1',
      segments: [
        { id: 0, parentIndex: -1, type: 'herbivore_mouth', angleOffset: 0, distance: 0.6, radius: 0.3, paramA: 1.0, paramB: 0 },
      ],
    });

    const p1 = new Creature({ id: 1, x: 20, y: 20, angle: 0, energy: 60, maxAge: 2000, genome: predGen });
    const deadPackmate = new Creature({ id: 2, x: 20.5, y: 20, angle: 0, energy: 0, maxAge: 2000, genome: predGen });
    const prey = new Creature({ id: 3, x: 20.4, y: 20, angle: 0, energy: 4, maxAge: 2000, genome: herbGen });

    const sh = new SpatialHash(64, 64, 8);
    sh.insert(0, p1.x, p1.y);
    sh.insert(1, deadPackmate.x, deadPackmate.y);
    sh.insert(2, prey.x, prey.y);
    resolvePredationAndMutualism([p1, deadPackmate, prey], sh, eng.grid, 1, 'toroidal', [], 0.9);
    assert.equal(deadPackmate.energy, 0, 'Zero-energy creature must never be resurrected via carcass sharing');

    // Signal counter must drop dead signaling creatures at end of step
    const sigAlive = new Creature({ id: 4, x: 30, y: 30, angle: 0, energy: 80, maxAge: 2000, genome: herbGen });
    sigAlive.activeSignal = 1;
    sigAlive.signalStrength = 0.9;
    const sigDead = new Creature({ id: 5, x: 32, y: 32, angle: 0, energy: 0.001, maxAge: 2000, genome: herbGen });
    sigDead.age = 1999;
    sigDead.activeSignal = 1;
    sigDead.signalStrength = 0.95;
    eng.creatures = [sigAlive, sigDead];
    eng.step(1);
    assert.ok(eng.getTelemetry().evolution.activeTribeSignals <= eng.creatures.length);

    // serialize() caps speciesFounders at <= 768 while preserving active creature species founders,
    // and deserialize() rejects > 768 founders
    const founderMap = (eng as unknown as { speciesFounders: Map<string, unknown> }).speciesFounders;
    for (const active of eng.creatures) {
      founderMap.set(active.genome.speciesId, structuredClone(active.genome));
    }
    for (let i = 0; i < 820; i++) {
      founderMap.set(`sp.extra.${i}`, structuredClone(eng.creatures[0].genome));
    }
    const outSnap = eng.serialize();
    assert.ok(Object.keys(outSnap.speciesFounders ?? {}).length <= 768);
    for (const active of eng.creatures) {
      assert.ok(outSnap.speciesFounders?.[active.genome.speciesId], 'Active species founder must be preserved');
    }

    const oversizedSnap = eng.serialize();
    const paddedFounders = { ...(oversizedSnap.speciesFounders ?? {}) };
    for (let i = 0; i < 820; i++) {
      paddedFounders[`sp.extra.${i}`] = structuredClone(eng.creatures[0].genome);
    }
    oversizedSnap.speciesFounders = paddedFounders;
    const restored = new SimulationEngine({ width: 64, height: 64, seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
    assert.throws(() => restored.deserialize(oversizedSnap), /exceeds max/i);

    // M-09: Signaling elder dying strictly of old age (energy > 0) must not count toward activeTribeSignals
    const oldEng = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 6165,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    oldEng.grid.terrain.fill(TERRAIN_FERTILE);
    const dyingElder = new Creature({ id: 10, x: 30, y: 30, angle: 0, energy: 90, maxAge: 2000, genome: herbGen });
    dyingElder.age = 1999;
    dyingElder.activeSignal = 1;
    dyingElder.signalStrength = 1.0;
    oldEng.creatures = [dyingElder];
    oldEng.step(1);
    assert.equal(oldEng.creatures.length, 0);
    assert.equal(oldEng.oldAgeDeaths, 1);
    assert.equal(oldEng.getTelemetry().evolution.activeTribeSignals, 0);

    // L-04: packCoordination = 0.43 (> 0.42) triggers packKills even when kin mate has >= 92% energy
    const pack43 = normalizeGenomeV2({
      ...predGen,
      packCoordination: 0.43,
    });
    const killer = new Creature({ id: 20, x: 20, y: 20, angle: 0, energy: 60, maxAge: 2000, genome: pack43 });
    killer.lastEat = 1.0;
    const fullMate = new Creature({ id: 21, x: 22, y: 20, angle: 0, energy: 0, maxAge: 2000, genome: pack43 });
    fullMate.energy = fullMate.traits.maxEnergy * 0.96;
    const weakPrey = new Creature({ id: 22, x: 20.5, y: 20, angle: 0, energy: 4, maxAge: 2000, genome: herbGen });
    const packHash = new SpatialHash(64, 64, 8);
    packHash.insert(0, killer.x, killer.y);
    packHash.insert(1, fullMate.x, fullMate.y);
    packHash.insert(2, weakPrey.x, weakPrey.y);
    const packRes = resolvePredationAndMutualism([killer, fullMate, weakPrey], packHash, eng.grid, 1, 'toroidal', [], 0.9);
    assert.equal(packRes.predationKills, 1);
    assert.equal(packRes.packKills, 1);
  });

  it('aborts omnivore hunting under fear/grazer mode, preserves wounded counter-bite recoil, applies binocular range and herbivore frontier prior, and caps birth energy', () => {
    const eng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 7171,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    eng.grid.terrain.fill(TERRAIN_FERTILE);

    let nextId = 1;
    const rng = new SeededRNG(7172);
    const omniGen = normalizeGenomeV2({
      ...createStarterGenome(rng, 'OM1', 'omni-1', 180, { nextId: () => nextId++ }, 'omnivore'),
      dentition: 0.48,
      gutLength: 0.55,
      baseSize: 1.35,
      metabolicRate: 0.08,
    });
    const herbGen = normalizeGenomeV2({
      ...createStarterGenome(rng, 'HB1', 'herb-1', 110, { nextId: () => nextId++ }, 'herbivore'),
      baseSize: 0.7,
    });

    // 1. Terrified & grazer-mode omnivores abort hunting and do not bite prey
    const prey = new Creature({ id: 101, x: 20.5, y: 20, angle: 0, energy: 12, maxAge: 2000, genome: herbGen });
    const preyStartE = prey.energy;
    const omni = new Creature({ id: 102, x: 20, y: 20, angle: 0, energy: 0, maxAge: 2000, genome: omniGen });
    omni.energy = omni.traits.maxEnergy * 0.45;
    omni.fearLevel = 0.5;
    omni.dietSwitch = 0.8;
    omni.lastEat = 1.0;
    omni.huntTargetId = prey.id;

    const hash = new SpatialHash(64, 48, 8);
    hash.insert(0, omni.x, omni.y);
    hash.insert(1, prey.x, prey.y);
    const fearRes = resolvePredationAndMutualism([omni, prey], hash, eng.grid, 1, 'toroidal', [], 0.9);
    assert.equal(fearRes.predationKills, 0);
    assert.equal(prey.energy, preyStartE);

    // Grazer-mode omnivore must not use carnivore huntTargetId bypass even at 45% energy
    omni.fearLevel = 0;
    omni.dietSwitch = 0.1;
    omni.lastEat = 0;
    omni.attackCooldown = 0;
    omni.huntTargetId = prey.id;
    const grazerRes = resolvePredationAndMutualism([omni, prey], hash, eng.grid, 2, 'toroidal', [], 0.9);
    assert.equal(grazerRes.predationKills, 0);
    assert.equal(prey.energy, preyStartE);

    // Scary predator nearby raises omnivore fearLevel > 0.25 and clears huntTargetId in SimulationEngine step
    const scaryCarnGen = normalizeGenomeV2({
      ...createStarterGenome(rng, 'SC1', 'scary-1', 25, { nextId: () => nextId++ }, 'carnivore'),
      baseSize: 1.8,
      dentition: 0.95,
    });
    const scaryCarn = new Creature({ id: 103, x: 18.5, y: 20, angle: 0, energy: 0, maxAge: 2000, genome: scaryCarnGen });
    scaryCarn.energy = scaryCarn.traits.maxEnergy * 0.6;
    omni.fearLevel = 0.5;
    omni.dietSwitch = 0.8;
    omni.huntTargetId = prey.id;
    eng.creatures = [omni, prey, scaryCarn];
    eng.step(1);
    assert.ok(omni.fearLevel > 0.25);
    assert.equal(omni.huntTargetId, null);

    // 2. Wounded surviving healthy armed omnivore still deals counter-bite recoil
    const baseCarnGen = createStarterGenome(rng, 'CA1', 'carn-1', 15, { nextId: () => nextId++ }, 'carnivore', 'serpent');
    const carnGen = normalizeGenomeV2({
      ...baseCarnGen,
      baseSize: 1.35,
      dentition: 0.95,
      gutLength: 0.15,
      segments: baseCarnGen.segments.filter(
        (s) =>
          s.type !== 'armor_storage' &&
          s.type !== 'chitin_plate' &&
          s.type !== 'electro_organ' &&
          s.type !== 'anchor_sucker',
      ),
    });
    const baseOmniGen = createStarterGenome(rng, 'OM2', 'omni-2', 200, { nextId: () => nextId++ }, 'omnivore', 'arthropod');
    const recoilOmniGen = normalizeGenomeV2({
      ...baseOmniGen,
      baseSize: 1.2,
      dentition: 0.52,
      gutLength: 0.48,
      segments: baseOmniGen.segments.filter(
        (s) =>
          s.type !== 'toxin_gland' &&
          s.type !== 'venom_fang' &&
          s.type !== 'armor_storage' &&
          s.type !== 'chitin_plate' &&
          s.type !== 'electro_organ' &&
          s.type !== 'anchor_sucker',
      ),
    });
    const attacker = new Creature({ id: 201, x: 25, y: 25, angle: 0, energy: 0, maxAge: 2000, genome: carnGen });
    attacker.energy = attacker.traits.maxEnergy * 0.4;
    attacker.refreshHungerState();
    attacker.lastEat = 1.25;
    attacker.huntTargetId = 202;
    attacker.lastHitTick = -999;
    const defenderOmni = new Creature({ id: 202, x: 25.4, y: 25, angle: Math.PI, energy: 0, maxAge: 2000, genome: recoilOmniGen });
    defenderOmni.energy = defenderOmni.traits.maxEnergy * 0.26;
    defenderOmni.refreshHungerState();
    assert.equal(attacker.traits.dietKind, 'carnivore');
    assert.equal(defenderOmni.traits.dietKind, 'omnivore');
    assert.equal(defenderOmni.traits.venomFactor, 0);
    assert.ok(defenderOmni.traits.carnivoreEfficiency > 0);
    assert.equal(defenderOmni.starving, false);
    assert.equal(isSuitablePrey(attacker, defenderOmni), true);

    const recoilHash = new SpatialHash(64, 48, 8);
    recoilHash.insert(0, attacker.x, attacker.y);
    recoilHash.insert(1, defenderOmni.x, defenderOmni.y);
    const recoilRes = resolvePredationAndMutualism([attacker, defenderOmni], recoilHash, eng.grid, 2, 'toroidal', [], 0.9);
    assert.equal(recoilRes.predationKills, 0);
    assert.ok(defenderOmni.energy > 0);
    assert.equal(defenderOmni.starving, true);
    assert.equal(attacker.lastHitTick, 2, 'Wounded surviving healthy armed omnivore must deal counter-bite recoil');

    // 3. Forward binocularAcuity extends hunting distance beyond base huntR
    const binoEng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 7173,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    binoEng.grid.terrain.fill(TERRAIN_FERTILE);
    const binoCarnGen = normalizeGenomeV2({
      ...carnGen,
      eyePlacement: 1.0,
    });
    const binoCarn = new Creature({ id: 301, x: 10, y: 24, angle: 0, energy: 0, maxAge: 2000, genome: binoCarnGen });
    binoCarn.energy = binoCarn.traits.maxEnergy * 0.45;
    let maxRayRange = 0;
    for (const r of binoCarn.traits.eyeRays) {
      if (r.range > maxRayRange) maxRayRange = r.range;
    }
    const baseHuntR = Math.max(8.5, (maxRayRange * 1.55 + 3.8) * 0.30);
    const maxBinoHuntR = baseHuntR * (0.85 + 0.25 * binoCarn.traits.binocularAcuity);
    const targetDist = (baseHuntR + maxBinoHuntR) * 0.5;
    assert.ok(targetDist > baseHuntR && targetDist < maxBinoHuntR);
    const aheadPrey = new Creature({ id: 302, x: 10 + targetDist, y: 24, angle: 0, energy: 30, maxAge: 2000, genome: herbGen });
    binoEng.creatures = [binoCarn, aheadPrey];
    binoEng.step(1);
    assert.equal(binoCarn.huntTargetId, aheadPrey.id);

    // 4. Herbivore starter NEAT net frontier prior steers positively when sensor[21] fires
    const sensors = new Float32Array(SENSOR_COUNT);
    sensors[21] = 1.0;
    for (let s = 1; s <= 15; s++) {
      const nRng = new SeededRNG(8100 + s);
      let nId = 1;
      const gene = createStarterNeuralNet(
        nRng,
        { nextId: () => nId++ },
        'herbivore',
        'serpent',
      );
      const net = compileNeuralNet(gene);
      forwardCompiledNet(net, sensors);
      forwardCompiledNet(net, sensors);
      const steerIdx = net.idToIndex.get(FIRST_MOTOR_ID + 1)!;
      assert.ok(net.activations[steerIdx] > 0, `Herbivore seed ${s} frontier prior should steer positively`);
    }

    // 5. Asexual birth caps child.energy <= child.traits.maxEnergy
    const reproEng = new SimulationEngine({
      width: 48,
      height: 36,
      seed: 7179,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    reproEng.grid.terrain.fill(TERRAIN_FERTILE);
    const momGen = normalizeGenomeV2({
      ...herbGen,
      sexualPreference: 0,
      offspringInvestment: 1.0,
      reproductionThreshold: 0.4,
    });
    const mom = new Creature({ id: 401, x: 24, y: 18, angle: 0, energy: 0, maxAge: 2000, genome: momGen });
    mom.age = 400;
    mom.reproCooldown = 0;
    mom.energy = mom.traits.maxEnergy;
    const reproIdx = mom.brain.idToIndex.get(FIRST_MOTOR_ID + 4);
    if (reproIdx !== undefined) {
      mom.brain.biases[reproIdx] = 4.0;
    }
    reproEng.creatures = [mom];
    reproEng.step(1);
    assert.ok(mom.gestationTimer > 0, 'Asexual conception must enter gestationTimer');
    reproEng.step(mom.gestationTimer);
    assert.ok(reproEng.creatures.length >= 2);
    for (const cr of reproEng.creatures) {
      assert.ok(cr.energy <= cr.traits.maxEnergy + 1e-9);
      assert.ok(cr.energy <= cr.effectiveMaxEnergy() + 1e-9);
    }
  });

  it('resolves resolveObjectVsObject (circle/OBB/coincident) and resolveCreatureVsObject directly and preserves step(5) vs 5x step(1) prev* and state hash parity', () => {
    const mkObj = (id: number, shape: 'circle' | 'box', x: number, y: number, halfW = 2, halfH = 1) => ({
      id,
      shape,
      x,
      y,
      vx: 0,
      vy: 0,
      angle: 0,
      angularVelocity: 0,
      halfW,
      halfH,
      mass: 4,
      restitution: 0.5,
      friction: 0.9,
      color: '#64748b',
      pushCount: 0,
    });

    // Coincident circle-circle separates cleanly without NaN
    const c1 = mkObj(1, 'circle', 20, 20, 2, 2);
    const c2 = mkObj(2, 'circle', 20, 20, 2, 2);
    assert.equal(resolveObjectVsObject(c1, c2, 64, 48, 'toroidal'), true);
    assert.ok(Number.isFinite(c1.x) && Number.isFinite(c2.x) && c1.x !== c2.x);

    // Circle vs OBB and OBB vs OBB resolve overlap
    const b1 = mkObj(3, 'box', 30, 20, 2.5, 1.5);
    b1.angle = 0.35;
    const c3 = mkObj(4, 'circle', 31.8, 20.5, 1.5, 1.5);
    assert.equal(resolveObjectVsObject(b1, c3, 64, 48, 'toroidal'), true);
    const b2 = mkObj(5, 'box', 30.8, 20.4, 2.0, 1.2);
    assert.equal(resolveObjectVsObject(b1, b2, 64, 48, 'toroidal'), true);

    // resolveCreatureVsObject pushes creature and increments pushCount
    const eng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 9012,
      preset: 'balanced_oasis',
      initialPopulation: 12,
      initialObjects: 2,
    });
    const pushedCreature = eng.creatures[0];
    const pusher = mkObj(99, 'box', pushedCreature.x + 0.4, pushedCreature.y, 2, 1.5);
    const beforePushes = pusher.pushCount;
    assert.equal(resolveCreatureVsObject(pushedCreature, pusher, 64, 48, 'toroidal'), true);
    assert.equal(pusher.pushCount, beforePushes + 1);

    // Non-symbiotic herbivore without hunt/clean/share needs skips neighbor query cleanly inside resolvePredationAndMutualism
    const herbOnlyEng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 9013,
      preset: 'balanced_oasis',
      initialPopulation: 4,
      initialObjects: 0,
    });
    const herbHash = new SpatialHash(64, 48, 8);
    for (let i = 0; i < herbOnlyEng.creatures.length; i++) {
      const cr = herbOnlyEng.creatures[i];
      herbOnlyEng.creatures[i].traits.dietKind = 'herbivore';
      cr.traits.niche = 'generalist';
      cr.traits.carnivoreEfficiency = 0;
      cr.genome.detritivory = 0;
      cr.traits.filterEfficiency = 0;
      cr.traits.photoAutotrophy = 0;
      cr.pathogenLoad = 0;
      cr.lastHitTick = -99;
      herbHash.insert(i, cr.x, cr.y);
    }
    const fastCounts = resolvePredationAndMutualism(
      herbOnlyEng.creatures,
      herbHash,
      herbOnlyEng.grid,
      herbOnlyEng.tick,
      'toroidal',
      [],
    );
    assert.equal(fastCounts.predationEvents, 0);
    assert.equal(fastCounts.symbiosisEvents, 0);

    // step(5) vs 5x step(1) produces identical prevX/prevY/prevAngle and full serialize() JSON
    const eBatch = new SimulationEngine({ width: 64, height: 48, seed: 9014, preset: 'balanced_oasis', initialPopulation: 20, initialObjects: 3 });
    const eSingle = new SimulationEngine({ width: 64, height: 48, seed: 9014, preset: 'balanced_oasis', initialPopulation: 20, initialObjects: 3 });
    eBatch.step(5);
    for (let s = 0; s < 5; s++) eSingle.step(1);
    assert.equal(eBatch.creatures.length, eSingle.creatures.length);
    for (let i = 0; i < eBatch.creatures.length; i++) {
      assert.equal(eBatch.creatures[i].prevX, eSingle.creatures[i].prevX);
      assert.equal(eBatch.creatures[i].prevY, eSingle.creatures[i].prevY);
      assert.equal(eBatch.creatures[i].prevAngle, eSingle.creatures[i].prevAngle);
    }
    assert.equal(JSON.stringify(eBatch.serialize()), JSON.stringify(eSingle.serialize()));
  });

  it('enforces carnivore scavenge gate, Motor-7 full brace, unified conservative cleaner mutualism, shaded mixotrophy, and aposematic learning', () => {
    const eng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 9511,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    eng.grid.terrain.fill(TERRAIN_FERTILE);
    eng.grid.nutrientPatches = [];
    eng.grid.vents = [];
    const rng = new SeededRNG(9511);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };

    // 1. D-01 Carnivore scavenge gate: satiated carnivore ignores carcass; hungry scavenges
    const carnG = createStarterGenome(rng, 'SCV_C', 'gsc', 5, tracker, 'carnivore', 'leviathan');
    const carn = new Creature({ id: 10, x: 32, y: 24, angle: 0, energy: 0, maxAge: 2000, genome: carnG });
    carn.age = 300;
    carn.energy = carn.traits.maxEnergy * 0.90;
    carn.lastEat = 0.8;
    eng.grid.carcass.fill(0.45);
    eng.grid.syncActivityMasksFromBuffers();
    eng.creatures = [carn];
    eng.step(1);
    const carcassAfterSatiated = eng.grid.sampleCarcass(32, 24);
    assert.ok(carcassAfterSatiated > 0.35, 'Satiated carnivore should not exhaustively scavenge');
    carn.energy = carn.traits.maxEnergy * 0.30;
    carn.lastEat = 0.9;
    eng.grid.carcass.fill(0.45);
    eng.grid.syncActivityMasksFromBuffers();
    eng.step(1);
    assert.ok(eng.grid.sampleCarcass(32, 24) < carcassAfterSatiated);

    // 2. D-02 Motor-7 brace full 0..14% range
    carn.lastSpecial = 0.35;
    const defBase = computeDefensePower(carn);
    carn.lastSpecial = 1.0;
    const defMax = computeDefensePower(carn);
    assert.ok(Math.abs(defMax / defBase - 1.14) < 1e-6, `Expected 1.14x brace, got ${defMax / defBase}`);

    // 3. D-04 & D-05 Unified cleaner mutualism & conservative hostExudate transfer
    const clnG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'CLN_D', 'gcln', 180, tracker, 'omnivore', 'crustacean'),
      detritivory: 0.72,
    });
    const cleaner = new Creature({ id: 20, x: 20, y: 20, angle: 0, energy: 40, maxAge: 2000, genome: clnG });
    const host = new Creature({ id: 21, x: 21, y: 20, angle: 0, energy: 90, maxAge: 2000, genome: carnG });
    host.pathogenLoad = 0.55;
    host.pathogenStrain = 77;
    assert.equal(isActiveCleaner(cleaner), true);
    assert.equal(isSuitablePrey(host, cleaner), false);
    const totalPreClean = cleaner.energy + host.energy;
    const cHash = new SpatialHash(64, 48, 8);
    cHash.insert(0, cleaner.x, cleaner.y);
    cHash.insert(1, host.x, host.y);
    const cleanRes = resolvePredationAndMutualism([cleaner, host], cHash, eng.grid, 10, 'toroidal', [], 0.8);
    assert.equal(cleanRes.symbiosisEvents, 1);
    assert.ok(cleaner.energy + host.energy <= totalPreClean + 1e-6, 'Cleaner exudate must be energy-conservative');

    // 4. D-05 Shaded surface-area photosynthesis pulls mixotroph realizedTrophicLevel < 2.0
    const mixoG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'MIX', 'gmix', 140, tracker, 'herbivore', 'salp'),
      photosynthesis: 0.78,
      detritivory: 0.05,
      dormancyTolerance: 0.08,
      bioluminescence: 0.05,
    });
    const mixo = new Creature({ id: 30, x: 32, y: 24, angle: 0, energy: 50, maxAge: 2000, genome: mixoG });
    eng.grid.internalTime = 50; // full daylight
    eng.grid.nutrients.fill(0);
    eng.creatures = [mixo];
    eng.step(20);
    assert.ok(mixo.realizedTrophicLevel < 2.0, `Expected mixotroph trophic shift < 2.0, got ${mixo.realizedTrophicLevel}`);

    // 5. P2 Aposematic learning on prey venom/shock imprints aversion and prevents repeat bites
    const pred2 = new Creature({ id: 40, x: 32, y: 24, angle: 0, energy: 80, maxAge: 2000, genome: carnG });
    pred2.lastEat = 1.0;
    const aposematicPreyG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'APO', 'gapo', 35, tracker, 'herbivore', 'comb_jelly'),
      baseSize: 1.0,
      patternKind: 'banded',
      segments: [
        { id: 0, parentIndex: -1, type: 'herbivore_mouth', angleOffset: 0, distance: 0.5, radius: 0.3, paramA: 1.0, paramB: 0 },
        { id: 1, parentIndex: 0, type: 'electro_organ', angleOffset: Math.PI, distance: 0.6, radius: 0.32, paramA: 1.2, paramB: 0.9 },
      ],
    });
    const toxicPrey = new Creature({ id: 41, x: 32.8, y: 24, angle: 0, energy: 80, maxAge: 2000, genome: aposematicPreyG });
    const pHash = new SpatialHash(64, 48, 8);
    pHash.insert(0, pred2.x, pred2.y);
    pHash.insert(1, toxicPrey.x, toxicPrey.y);
    const firstBite = resolvePredationAndMutualism([pred2, toxicPrey], pHash, eng.grid, 100, 'toroidal', [], 0.9);
    assert.equal(firstBite.predationEvents, 1);
    assert.ok(pred2.aversionTimer > 100);
    assert.ok(computeAposematicAversion(pred2, toxicPrey) > 0.8);
    pred2.stunTimer = 0;
    pred2.attackCooldown = 0;
    pred2.energy = pred2.traits.maxEnergy * 0.70;
    const secondEncounter = resolvePredationAndMutualism([pred2, toxicPrey], pHash, eng.grid, 120, 'toroidal', [], 0.9);
    assert.equal(secondEncounter.predationEvents, 0);
    assert.ok(secondEncounter.aposematicAvoids >= 1);

    // Facing away from toxic prey must NOT count as an averted bite
    pred2.angle = Math.PI;
    const facingAway = resolvePredationAndMutualism([pred2, toxicPrey], pHash, eng.grid, 122, 'toroidal', [], 0.9);
    assert.equal(facingAway.aposematicAvoids, 0);

    // Blocked by rock LOS must NOT count as an averted bite
    pred2.angle = 0;
    const rockGrid = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 9104,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    }).grid;
    rockGrid.terrain.fill(TERRAIN_FERTILE);
    const rx = rockGrid.worldToCellX(32.5);
    const ry = rockGrid.worldToCellY(24);
    rockGrid.terrain[ry * rockGrid.cols + rx] = TERRAIN_ROCK;
    rockGrid.finalizeTerrainEdits();
    const rockBlocked = resolvePredationAndMutualism([pred2, toxicPrey], pHash, rockGrid, 124, 'toroidal', [], 0.9);
    assert.equal(rockBlocked.aposematicAvoids, 0);

    // Non-prey peer with matching aposematic coloration must NOT count as an averted bite
    const nonPreyPeer = new Creature({
      id: 42,
      x: 32.8,
      y: 24,
      angle: 0,
      energy: 80,
      maxAge: 2000,
      genome: normalizeGenomeV2({ ...aposematicPreyG, lineageId: pred2.genome.lineageId, speciesId: pred2.genome.speciesId }),
    });
    const peerRes = resolvePredationAndMutualism([pred2, nonPreyPeer], pHash, eng.grid, 126, 'toroidal', [], 0.9);
    assert.equal(peerRes.aposematicAvoids, 0);
  });

  it('enforces P1 invariants, P4 structural health injury & healing, and P6 ectoparasitism siphoning & strain vectoring', () => {
    const rng = new SeededRNG(9104);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const eng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 9104,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    eng.grid.terrain.fill(TERRAIN_FERTILE);
    eng.grid.pheromones.fill(0);
    eng.grid.nutrients.fill(0.5);

    // 1. P1: juvenile effectiveMaxEnergy scaling & aversionPattern !== 'none' ('solid') matching
    const baseHerbG = createStarterGenome(rng, 'H1', 'g-p1', 120, tracker, 'herbivore');
    const juv = new Creature({ id: 1, x: 10, y: 10, angle: 0, maxAge: 2000, genome: baseHerbG, somaticMaturity: 0.35 });
    juv.age = 20;
    assert.ok(juv.effectiveMaxEnergy() < juv.traits.maxEnergy, 'Immature juvenile must have scaled energy ceiling');

    const carnG = createStarterGenome(rng, 'C1', 'g-c1', 20, tracker, 'carnivore');
    const predator = new Creature({ id: 2, x: 24, y: 24, angle: 0, energy: 90, maxAge: 2000, genome: carnG });
    predator.aversionHue = 120;
    predator.aversionPattern = 'solid';
    predator.aversionTimer = 80;
    const solidPrey = new Creature({
      id: 3,
      x: 24.8,
      y: 24,
      angle: 0,
      energy: 60,
      maxAge: 2000,
      genome: normalizeGenomeV2({ ...baseHerbG, hue: 120, patternKind: 'solid' }),
    });
    assert.ok(computeAposematicAversion(predator, solidPrey) > 0.35, 'Solid aposematic pattern must register aversion');

    // 2. P1 + P4: Predation strike deposits negative alarm pheromone, caps wasteBuffer <= 0.18, wounds structural health without instant death, and well-fed organisms heal
    predator.aversionTimer = 0;
    predator.energy = predator.traits.maxEnergy * 0.65;
    predator.gutFill = 0;
    predator.lastEat = 0.7;
    predator.wasteBuffer = 0.16;
    const toughPreyG = normalizeGenomeV2({
      ...baseHerbG,
      hue: 180,
      baseSize: 0.72,
      segments: [
        { id: 0, parentIndex: -1, type: 'herbivore_mouth', angleOffset: 0, distance: 0.5, radius: 0.32, paramA: 1.0, paramB: 0 },
        { id: 1, parentIndex: 0, type: 'chitin_plate', angleOffset: Math.PI * 0.5, distance: 0.55, radius: 0.32, paramA: 1.0, paramB: 0 },
      ],
    });
    const toughPrey = new Creature({ id: 4, x: 25.0, y: 24, angle: 0, maxAge: 2000, genome: toughPreyG });
    toughPrey.energy = toughPrey.traits.maxEnergy;
    const hHash = new SpatialHash(64, 48, 8);
    hHash.insert(0, predator.x, predator.y);
    hHash.insert(1, toughPrey.x, toughPrey.y);
    const hitRes = resolvePredationAndMutualism([predator, toughPrey], hHash, eng.grid, 10, 'toroidal', [], 0.9);
    assert.equal(hitRes.predationEvents, 1);
    assert.ok(toughPrey.health < 1.0 && toughPrey.health > 0 && toughPrey.energy > 0, `Expected non-lethal structural wound: hp=${toughPrey.health}`);
    assert.ok(predator.wasteBuffer <= 0.18 + 1e-9, `wasteBuffer exceeded 0.18: ${predator.wasteBuffer}`);
    assert.ok(eng.grid.sampleChannel('pheromones', toughPrey.x, toughPrey.y) < 0, 'Prey injury must emit negative alarm pheromone');

    const injuredHpBeforeHeal = toughPrey.health;
    toughPrey.energy = toughPrey.traits.maxEnergy * 0.85;
    toughPrey.refreshHungerState();
    eng.creatures = [toughPrey];
    eng.step(8);
    assert.ok(toughPrey.health > injuredHpBeforeHeal, `Well-fed injured organism should heal: before=${injuredHpBeforeHeal} after=${toughPrey.health}`);

    // 3. P6: Active ectoparasitism attaches to larger host, siphons conservatively (<= 0.72x), vectors pathogenStrain, and detaches cleanly with cleaner
    const parG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'PAR', 'gpar', 280, tracker, 'herbivore', 'annelid'),
      baseSize: 0.55,
      parasitism: 0.95,
      detritivory: 0.02,
      photosynthesis: 0.02,
      bioluminescence: 0.01,
      immuneInvestment: 0.05,
    });
    const hostG = normalizeGenomeV2({
      ...baseHerbG,
      baseSize: 1.35,
      parasitism: 0.02,
      immuneInvestment: 0.05,
    });
    const host = new Creature({ id: 50, x: 40, y: 24, angle: 0, maxAge: 2000, genome: hostG });
    host.energy = host.traits.maxEnergy * 0.85;
    host.pathogenLoad = 0.48;
    host.pathogenStrain = 19;
    const parasite = new Creature({ id: 51, x: 40.6, y: 24, angle: 0, maxAge: 2000, genome: parG });
    parasite.energy = parasite.traits.maxEnergy * 0.55;
    const pHash = new SpatialHash(64, 48, 8);
    pHash.insert(0, host.x, host.y);
    pHash.insert(1, parasite.x, parasite.y);
    const attachRes = resolvePredationAndMutualism([host, parasite], pHash, eng.grid, 20, 'toroidal', [], 0.9);
    assert.equal(parasite.hostId, host.id);
    assert.ok(attachRes.parasiteEvents >= 1);

    const preSum = host.energy + parasite.energy;
    const hostBeforeSiphon = host.energy;
    const parBeforeSiphon = parasite.energy;
    const siphonRes = resolvePredationAndMutualism([host, parasite], pHash, eng.grid, 21, 'toroidal', [], 0.9);
    assert.ok(siphonRes.parasiteEvents >= 1);
    assert.ok(host.energy < hostBeforeSiphon, 'Host should lose energy to attached ectoparasite');
    assert.ok(parasite.energy > parBeforeSiphon, 'Attached ectoparasite should siphon host energy');
    assert.ok(host.energy + parasite.energy <= preSum + 1e-9, 'Parasitic siphon must conserve <= 100% energy');
    assert.equal(parasite.pathogenStrain, 19, 'Host-to-parasite pathogen vectoring must transmit strain ID');

    const cleanerG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'CLN', 'gcln', 190, tracker, 'omnivore', 'crustacean'),
      detritivory: 0.72,
      parasitism: 0.02,
      photosynthesis: 0.10,
      bioluminescence: 0.05,
    });
    const cleaner = new Creature({ id: 52, x: 40.5, y: 24.4, angle: 0, energy: 40, maxAge: 2000, genome: cleanerG });
    cleaner.lastSymbiosisTick = 0;
    const cHash = new SpatialHash(64, 48, 8);
    cHash.insert(0, host.x, host.y);
    cHash.insert(1, parasite.x, parasite.y);
    cHash.insert(2, cleaner.x, cleaner.y);
    resolvePredationAndMutualism([host, parasite, cleaner], cHash, eng.grid, 30, 'toroidal', [], 0.9);
    assert.equal(parasite.hostId, null, 'Cleaner mutualist must dislodge attached ectoparasite');

    // 4. Active ectoparasite host-seeking steers unattached parasite toward larger host within 12 units
    const seekEng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 9105,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    seekEng.grid.terrain.fill(TERRAIN_FERTILE);
    seekEng.grid.nutrients.fill(0.4);
    seekEng.grid.pheromones.fill(0);
    seekEng.grid.hazard.fill(0);
    seekEng.grid.finalizeTerrainEdits();
    seekEng.grid.syncActivityMasksFromBuffers();

    const seekHost = new Creature({ id: 70, x: 32, y: 24, angle: Math.PI, maxAge: 2000, genome: hostG });
    seekHost.age = 400;
    seekHost.energy = seekHost.effectiveMaxEnergy() * 0.85;
    seekHost.reproCooldown = 500;
    const seekPar = new Creature({ id: 71, x: 37.5, y: 24, angle: -Math.PI * 0.5, maxAge: 2000, genome: parG });
    seekPar.age = 400;
    seekPar.energy = seekPar.effectiveMaxEnergy() * 0.55;
    seekPar.reproCooldown = 500;
    seekEng.creatures = [seekHost, seekPar];
    for (let t = 0; t < 120 && seekPar.hostId === null; t++) {
      seekPar.energy = Math.min(seekPar.effectiveMaxEnergy() * 0.70, seekPar.energy + 0.5);
      seekEng.step(1);
    }
    assert.equal(seekPar.hostId, seekHost.id, 'Unattached ectoparasite must steer toward and attach to nearby host');

    // 5. Juvenile effectiveMaxEnergy() parity in isSuitablePrey() aposematic check
    const juvPred = new Creature({
      id: 72,
      x: 24,
      y: 24,
      angle: 0,
      maxAge: 2000,
      genome: carnG,
      somaticMaturity: 0.60,
    });
    juvPred.age = 20;
    juvPred.aversionHue = 120;
    juvPred.aversionPattern = 'solid';
    juvPred.aversionTimer = 80;
    juvPred.energy = juvPred.effectiveMaxEnergy() * 0.30;
    assert.ok(juvPred.energy > juvPred.effectiveMaxEnergy() * 0.26);
    assert.ok(juvPred.energy < juvPred.traits.maxEnergy * 0.26);
    assert.equal(
      isSuitablePrey(juvPred, solidPrey),
      false,
      'Juvenile predator above 26% effectiveMaxEnergy must respect aposematic aversion',
    );
  });

  it('enforces A-02 juvenile effectiveMaxEnergy HP scaling and A-03 omnivore cross-guild kin logic', () => {
    const rng = new SeededRNG(9423);
    const tracker = { nextId: () => 1, edgeInnovation: (a: number, b: number) => a * 100 + b };
    const carnG = createStarterGenome(rng, 'CRN', 'g-c', 10, tracker, 'carnivore', 'serpent');
    const herbG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'HRB', 'g-h', 120, tracker, 'herbivore', 'amoeboid'),
      segments: [
        { id: 0, parentIndex: -1, type: 'herbivore_mouth', angleOffset: 0, distance: 0.4, radius: 0.3, paramA: 1.0, paramB: 0.5 },
        { id: 1, parentIndex: 0, type: 'toxin_gland', angleOffset: 0, distance: 0.5, radius: 0.35, paramA: 1.4, paramB: 0.5 },
      ],
    });
    const omniG = createStarterGenome(rng, 'OMN', 'g-o', 120, tracker, 'omnivore', 'serpent');

    const runBite = (preyMat: number, predMat: number) => {
      const eng = new SimulationEngine({
        width: 48,
        height: 48,
        seed: 9424,
        preset: 'balanced_oasis',
        initialPopulation: 0,
        initialObjects: 0,
      });
      eng.grid.terrain.fill(TERRAIN_FERTILE);
      eng.grid.finalizeTerrainEdits();
      const pred = new Creature({ id: 1, x: 20, y: 20, angle: 0, maxAge: 2000, genome: carnG, somaticMaturity: predMat });
      const prey = new Creature({ id: 2, x: 21.1, y: 20, angle: Math.PI, maxAge: 2000, genome: herbG, somaticMaturity: preyMat });
      pred.age = predMat < 0.85 ? 20 : 400;
      prey.age = preyMat < 0.85 ? 20 : 400;
      pred.energy = pred.effectiveMaxEnergy() * 0.45;
      prey.energy = prey.effectiveMaxEnergy() * 0.85;
      pred.lastEat = 1.0;
      const hash = new SpatialHash(48, 48, 8);
      hash.ensureCapacity(2);
      hash.insert(0, pred.x, pred.y);
      hash.insert(1, prey.x, prey.y);
      resolvePredationAndMutualism([pred, prey], hash, eng.grid, 1, 'toroidal', [], 0.85, false, 5);
      return { preyHpLoss: 1 - prey.health, predHpLoss: 1 - pred.health };
    };

    const vsAdultPrey = runBite(1.0, 1.0);
    const vsJuvPrey = runBite(0.58, 1.0);
    assert.ok(vsJuvPrey.preyHpLoss > vsAdultPrey.preyHpLoss, `Expected juv prey HP loss (${vsJuvPrey.preyHpLoss}) > adult (${vsAdultPrey.preyHpLoss})`);

    const adultPredRecoil = runBite(1.0, 1.0);
    const juvPredRecoil = runBite(1.0, 0.58);
    assert.ok(juvPredRecoil.predHpLoss > 0 && adultPredRecoil.predHpLoss > 0);
    const juvPredProbe = new Creature({ id: 91, x: 20, y: 20, angle: 0, maxAge: 2000, genome: carnG, somaticMaturity: 0.58 });
    juvPredProbe.age = 20;
    const adultPredProbe = new Creature({ id: 92, x: 20, y: 20, angle: 0, maxAge: 2000, genome: carnG, somaticMaturity: 1.0 });
    adultPredProbe.age = 400;
    const dmgScale = juvPredProbe.getAgeModifiers().statMult / adultPredProbe.getAgeModifiers().statMult;
    const expectedJuvRecoilScale =
      dmgScale * (adultPredProbe.effectiveMaxEnergy() / juvPredProbe.effectiveMaxEnergy());
    const observedRatio = juvPredRecoil.predHpLoss / adultPredRecoil.predHpLoss;
    assert.ok(
      observedRatio > dmgScale * 1.05 && Math.abs(observedRatio - expectedJuvRecoilScale) < 0.08,
      `Expected juvenile venom recoil HP ratio ~${expectedJuvRecoilScale.toFixed(3)} (> statMult ratio ${dmgScale.toFixed(3)}), got ${observedRatio.toFixed(3)}`,
    );

    // A-03: Omnivore treats unrelated same-hue herbivore as valid prey, while protecting same-lineage kin & same-guild same-hue kin
    const hunterOmni = new Creature({ id: 10, x: 10, y: 10, angle: 0, maxAge: 2000, genome: omniG });
    hunterOmni.energy = hunterOmni.effectiveMaxEnergy() * 0.28;
    const unrelatedSameHueHerb = new Creature({
      id: 11,
      x: 11,
      y: 10,
      angle: 0,
      maxAge: 2000,
      genome: normalizeGenomeV2({ ...herbG, lineageId: 'H_OTHER', speciesId: 'H_OTHER', hue: 120 }),
    });
    const kinLineageHerb = new Creature({
      id: 12,
      x: 11,
      y: 10,
      angle: 0,
      maxAge: 2000,
      genome: normalizeGenomeV2({ ...herbG, lineageId: 'OMN', speciesId: 'OMN.s1', hue: 120 }),
    });
    const unrelatedSameHueOmni = new Creature({
      id: 13,
      x: 11,
      y: 10,
      angle: 0,
      maxAge: 2000,
      genome: normalizeGenomeV2({ ...omniG, lineageId: 'O_OTHER', speciesId: 'O_OTHER', hue: 120 }),
    });
    assert.equal(isSuitablePrey(hunterOmni, unrelatedSameHueHerb), true, 'Omnivore must hunt unrelated same-hue herbivore');
    assert.equal(isSuitablePrey(hunterOmni, kinLineageHerb), false, 'Omnivore must still protect same-lineage herbivore kin');
    assert.equal(isSuitablePrey(hunterOmni, unrelatedSameHueOmni), false, 'Omnivore must still protect same-guild same-hue omnivore kin');
  });

  it('gates sensing aposematicAvoids on isSuitablePrey so matching-hue kin/non-prey are never avoided (H-2)', () => {
    const rng = new SeededRNG(9601);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const carnG = createStarterGenome(rng, 'APO_C', 'gapo-c', 10, tracker, 'carnivore', 'serpent');
    const carnKinG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'APO_C', 'gapo-k', 120, tracker, 'carnivore', 'serpent'),
      hue: 120,
      patternKind: 'solid',
    });
    const herbOtherG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'OTHER_H', 'gapo-o', 120, tracker, 'herbivore', 'amoeboid'),
      hue: 120,
      patternKind: 'solid',
    });

    const mkEng = () => {
      const eng = new SimulationEngine({
        width: 64,
        height: 48,
        seed: 9602,
        preset: 'balanced_oasis',
        initialPopulation: 0,
        initialObjects: 0,
      });
      eng.grid.terrain.fill(TERRAIN_FERTILE);
      eng.grid.nutrients.fill(0);
      eng.grid.pheromones.fill(0);
      eng.grid.hazard.fill(0);
      eng.grid.finalizeTerrainEdits();
      eng.grid.syncActivityMasksFromBuffers();
      return eng;
    };

    // Same-guild matching-hue kin (non-prey) must NOT increment aposematicAvoids
    const kinEng = mkEng();
    const predKin = new Creature({ id: 12, x: 32, y: 24, angle: 0, maxAge: 2000, genome: carnG });
    predKin.age = 350;
    predKin.energy = predKin.effectiveMaxEnergy() * 0.60;
    predKin.aversionHue = 120;
    predKin.aversionPattern = 'solid';
    predKin.aversionTimer = 120;
    const kin = new Creature({ id: 13, x: 35.5, y: 24, angle: 0, maxAge: 2000, genome: carnKinG });
    kin.age = 350;
    kin.energy = kin.effectiveMaxEnergy() * 0.85;
    kinEng.creatures = [predKin, kin];
    kinEng.tick = 0; // (12 + 0) % 12 === 0
    kinEng.step(1);
    assert.equal(kinEng.aposematicAvoids, 0, 'Non-prey matching-hue kin must not increment aposematicAvoids');

    // Unrelated suitable prey with matching hue MUST trigger aposematicAvoids
    const preyEng = mkEng();
    const predPrey = new Creature({ id: 12, x: 32, y: 24, angle: 0, maxAge: 2000, genome: carnG });
    predPrey.age = 350;
    predPrey.energy = predPrey.effectiveMaxEnergy() * 0.60;
    predPrey.aversionHue = 120;
    predPrey.aversionPattern = 'solid';
    predPrey.aversionTimer = 120;
    const prey = new Creature({ id: 14, x: 35.5, y: 24, angle: 0, maxAge: 2000, genome: herbOtherG });
    prey.age = 350;
    prey.energy = prey.effectiveMaxEnergy() * 0.85;
    preyEng.creatures = [predPrey, prey];
    preyEng.tick = 0;
    preyEng.step(1);
    assert.ok(preyEng.aposematicAvoids >= 1, 'Suitable matching-hue prey must still trigger aposematicAvoids');
  });

  it('attributes wildfire lethal HP burn to hazardDeaths and blocks same-tick corpse feeding, seed drop, and growth', () => {
    const rng = new SeededRNG(9610);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const herbG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'WF_H', 'gwf-h', 120, tracker, 'herbivore', 'serpent'),
      thermalTolerance: 0.5,
      photosynthesis: 0.0,
    });
    const eng = new SimulationEngine({
      width: 48,
      height: 48,
      seed: 9611,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    eng.grid.terrain.fill(TERRAIN_FERTILE);
    eng.grid.nutrients.fill(0.50);
    eng.grid.fire.fill(0);
    const fIdx = 24 * eng.grid.cols + 24;
    eng.grid.fire[fIdx] = 0.90;
    eng.grid.activeFireCells = 1;
    eng.grid.finalizeTerrainEdits();
    eng.grid.syncActivityMasksFromBuffers();

    const victim = new Creature({
      id: 8,
      x: 24.5,
      y: 24.5,
      angle: 0,
      maxAge: 2000,
      genome: herbG,
      somaticMaturity: 0.6,
    });
    victim.age = 300;
    victim.energy = victim.effectiveMaxEnergy() * 0.85;
    victim.health = 0.02;
    victim.gutFill = 0;
    victim.gutSeeds = 0.5;
    victim.lastEat = 1.0;
    victim.lastDamageSource = 'none';
    eng.creatures = [victim];
    eng.tick = 0;
    eng.step(1);

    assert.equal(eng.hazardDeaths, 1, 'Wildfire lethal HP burn must count under hazardDeaths');
    assert.equal(eng.starvationDeaths, 0, 'Wildfire lethal HP burn must not be misattributed to starvation');
    assert.equal(victim.gutFill, 0, 'Corpse killed by wildfire must not graze on the same tick');
    assert.equal(victim.gutSeeds, 0.5, 'Corpse killed by wildfire must not disperse seeds on the same tick');
    assert.equal(victim.somaticMaturity, 0.6, 'Corpse killed by wildfire must not grow on the same tick');
  });

  it('prevents post-mortem electro_organ discharge and corpse shocking in predation', () => {
    const rng = new SeededRNG(9620);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const shockPreyG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'EL_P', 'gel-p', 180, tracker, 'herbivore', 'amoeboid'),
      segments: [
        { id: 0, parentIndex: -1, type: 'herbivore_mouth', angleOffset: 0, distance: 0.4, radius: 0.3, paramA: 1.0, paramB: 0 },
        { id: 1, parentIndex: 0, type: 'electro_organ', angleOffset: Math.PI, distance: 0.5, radius: 0.35, paramA: 1.5, paramB: 0 },
      ],
    });
    const shockPredG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'EL_C', 'gel-c', 15, tracker, 'carnivore', 'serpent'),
      segments: [
        { id: 0, parentIndex: -1, type: 'carnivore_mouth', angleOffset: 0, distance: 0.4, radius: 0.35, paramA: 1.6, paramB: 0 },
        { id: 1, parentIndex: 0, type: 'electro_organ', angleOffset: Math.PI, distance: 0.5, radius: 0.35, paramA: 1.5, paramB: 0 },
      ],
    });
    const eng = new SimulationEngine({
      width: 48,
      height: 48,
      seed: 9621,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    eng.grid.terrain.fill(TERRAIN_FERTILE);
    eng.grid.finalizeTerrainEdits();

    // (a) Prey killed by lethal HP wound must NOT discharge electro_organ post-mortem
    const predA = new Creature({ id: 1, x: 20, y: 20, angle: 0, maxAge: 2000, genome: createStarterGenome(rng, 'EL_C2', 'gel-c2', 10, tracker, 'carnivore', 'serpent') });
    const preyA = new Creature({ id: 2, x: 20.9, y: 20, angle: Math.PI, maxAge: 2000, genome: shockPreyG });
    predA.age = 300;
    preyA.age = 300;
    predA.energy = predA.effectiveMaxEnergy() * 0.50;
    predA.lastEat = 1.0;
    preyA.energy = 40;
    preyA.health = 0.05;
    const shA = new SpatialHash(48, 48, 8);
    shA.insert(0, predA.x, predA.y);
    shA.insert(1, preyA.x, preyA.y);
    resolvePredationAndMutualism([predA, preyA], shA, eng.grid, 10, 'toroidal', [], 0.9);
    assert.equal(preyA.health, 0);
    assert.equal(predA.stunTimer, 0, 'HP-killed prey must not stun predator post-mortem');
    assert.equal(preyA.shockCooldown, 0, 'HP-killed prey must not trigger electro_organ cooldown');

    // (b) Predator killing prey must NOT waste electro_organ discharge onto the corpse
    const predB = new Creature({ id: 3, x: 20, y: 20, angle: 0, maxAge: 2000, genome: shockPredG });
    const preyB = new Creature({ id: 4, x: 20.9, y: 20, angle: Math.PI, maxAge: 2000, genome: createStarterGenome(rng, 'EL_P2', 'gel-p2', 140, tracker, 'herbivore', 'amoeboid') });
    predB.age = 300;
    preyB.age = 300;
    predB.energy = predB.effectiveMaxEnergy() * 0.50;
    predB.lastEat = 1.0;
    preyB.energy = 1;
    preyB.health = 0.05;
    const shB = new SpatialHash(48, 48, 8);
    shB.insert(0, predB.x, predB.y);
    shB.insert(1, preyB.x, preyB.y);
    resolvePredationAndMutualism([predB, preyB], shB, eng.grid, 11, 'toroidal', [], 0.9);
    assert.equal(predB.shockCooldown, 0, 'Predator must not shock an already-dead prey corpse');
  });

  it('prevents cleaner-dislodged ectoparasite same-tick reattachment and excludes HP-dead creatures from herd/signal counts', () => {
    const rng = new SeededRNG(9630);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const cleanerG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'CLN_L', 'gcln', 160, tracker, 'herbivore', 'ciliate'),
      speciesId: 'CLN_SP',
      detritivory: 0.65,
      parasitism: 0.0,
    });
    const hostG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'HST_L', 'ghst', 30, tracker, 'herbivore', 'serpent'),
      speciesId: 'HST_SP',
      baseSize: 1.4,
      parasitism: 0.0,
    });
    const parG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'PAR_L', 'gpar', 290, tracker, 'omnivore', 'amoeboid'),
      speciesId: 'PAR_SP',
      baseSize: 0.72,
      parasitism: 0.88,
    });
    const eng = new SimulationEngine({
      width: 48,
      height: 48,
      seed: 9631,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    eng.grid.terrain.fill(TERRAIN_FERTILE);
    eng.grid.finalizeTerrainEdits();

    // Array order [cleaner, host, parasite] used to let dislodged parasite re-attach on the same tick
    const cleaner = new Creature({ id: 1, x: 20, y: 20, angle: 0, maxAge: 2000, genome: cleanerG });
    const host = new Creature({ id: 2, x: 20.8, y: 20, angle: 0, maxAge: 2000, genome: hostG });
    const parasite = new Creature({ id: 3, x: 21.2, y: 20, angle: 0, maxAge: 2000, genome: parG });
    cleaner.age = 300;
    host.age = 300;
    parasite.age = 300;
    cleaner.energy = cleaner.effectiveMaxEnergy() * 0.6;
    host.energy = host.effectiveMaxEnergy() * 0.8;
    parasite.energy = parasite.effectiveMaxEnergy() * 0.5;
    parasite.hostId = host.id;
    parasite.parasiteAttachTicks = 10;
    host.pathogenLoad = 0.4;
    const sh = new SpatialHash(48, 48, 8);
    sh.insert(0, cleaner.x, cleaner.y);
    sh.insert(1, host.x, host.y);
    sh.insert(2, parasite.x, parasite.y);
    const res = resolvePredationAndMutualism([cleaner, host, parasite], sh, eng.grid, 20, 'toroidal', [], 0.9);
    assert.equal(parasite.hostId, null, 'Dislodged ectoparasite must not re-attach on the same tick');
    assert.ok(res.symbiosisEvents >= 1);

    // HP-dead creature with positive energy must be excluded from activeTribeSignals
    const hpDead = new Creature({ id: 4, x: 30, y: 30, angle: 0, maxAge: 2000, genome: hostG });
    hpDead.energy = 50;
    hpDead.health = 0;
    hpDead.activeSignal = 1;
    hpDead.signalStrength = 1.0;
    const sh2 = new SpatialHash(48, 48, 8);
    sh2.insert(0, hpDead.x, hpDead.y);
    const sigRes = resolvePredationAndMutualism([hpDead], sh2, eng.grid, 21, 'toroidal', [], 0.9);
    assert.equal(sigRes.activeTribeSignals, 0, 'HP-dead creature must not count toward activeTribeSignals');

    // HP-dead mates must NOT protect a prey as living herd defenders
    const pred = new Creature({ id: 5, x: 10, y: 10, angle: 0, maxAge: 2000, genome: createStarterGenome(rng, 'PRD_H', 'gprd-h', 0, tracker, 'carnivore', 'serpent') });
    pred.age = 300;
    pred.energy = pred.effectiveMaxEnergy() * 0.4;
    pred.lastEat = 1.0;
    const herbPrey = new Creature({ id: 6, x: 11.0, y: 10, angle: 0, maxAge: 2000, genome: hostG });
    herbPrey.age = 300;
    herbPrey.energy = 70;
    const deadMate1 = new Creature({ id: 7, x: 11.0, y: 9.0, angle: 0, maxAge: 2000, genome: hostG });
    const deadMate2 = new Creature({ id: 8, x: 11.0, y: 11.0, angle: 0, maxAge: 2000, genome: hostG });
    deadMate1.energy = 60;
    deadMate1.health = 0;
    deadMate2.energy = 60;
    deadMate2.health = 0;
    const soloPrey = new Creature({ id: 9, x: 11.0, y: 10.02, angle: 0, maxAge: 2000, genome: hostG });
    soloPrey.age = 300;
    soloPrey.energy = 70;
    const sh3 = new SpatialHash(48, 48, 8);
    sh3.insert(0, pred.x, pred.y);
    sh3.insert(1, herbPrey.x, herbPrey.y);
    sh3.insert(2, deadMate1.x, deadMate1.y);
    sh3.insert(3, deadMate2.x, deadMate2.y);
    sh3.insert(4, soloPrey.x, soloPrey.y);
    resolvePredationAndMutualism([pred, herbPrey, deadMate1, deadMate2, soloPrey], sh3, eng.grid, 22, 'toroidal', [], 0.9);
    assert.ok(herbPrey.energy < 70 || soloPrey.energy < 70, 'Predator should engage even alongside HP-dead mates');
    assert.ok(herbPrey.energy < 70, 'HP-dead mates must not grant herd protection to herbPrey');
  });
});
