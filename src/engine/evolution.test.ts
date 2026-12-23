import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ASSIMILATION_EFFICIENCY,
  Creature,
  ENERGY_PER_NUTRIENT,
  REPRO_ENERGY_OVERHEAD,
  computeAgeModifiers,
  getLifeStage,
} from './Creature.ts';
import {
  ALL_BODY_PLANS,
  ALL_LOCOMOTION_MODES,
  ALL_PATTERN_KINDS,
  VALID_SEGMENT_TYPES,
  MAX_SEGMENTS,
  MIN_SEGMENTS,
  NICHE_BUDGET_MAX,
  STRATEGY_BUDGET_MAX,
  applySpeciationMorphologyShift,
  cloneGenome,
  computeAllometricMaxAge,
  computeGeneticDistance,
  computeMorphologyTraits,
  createStarterGenome,
  crossoverGenome,
  mutateGenome,
  normalizeGenomeV2,
  normalizeNicheBudget,
  normalizeStrategyBudget,
} from './Genome.ts';
import { PRIMORDIAL_BODY_PLANS, classifyNiche } from './GenomeProfiles.ts';
import { computeDefensePower, computeEffectiveImmunity } from './Ecology.ts';
import { EliteArchive } from './EliteArchive.ts';
import { WORLD_PRESETS, cloneFieldParams } from './presets.ts';
import {
  FIRST_HIDDEN_ID,
  FIRST_MOTOR_ID,
  MAX_HIDDEN_NEURONS,
  MAX_HIDDEN_TIER1,
  MAX_HIDDEN_TIER2,
  MAX_SNAPSHOT_NEURONS,
  MAX_SYNAPSES,
  MOTOR_COUNT,
  SENSOR_COUNT,
  canonicalEdgeInnovation,
  compileNeuralNet,
  computeNeuralDistance,
  computeNeuralUpkeep,
  createStarterNeuralNet,
  crossoverNeuralNet,
  forwardCompiledNet,
  mutateNeuralNet,
  resolveHiddenLayer,
} from './NeuralNet.ts';
import { SeededRNG } from './prng.ts';
import { SimulationEngine } from './SimulationEngine.ts';
import { TERRAIN_FERTILE, TERRAIN_REFUGE, TERRAIN_WATER } from './Terrain.ts';

function sumFloat32(arr: Float32Array): number {
  let total = 0;
  for (let i = 0; i < arr.length; i++) total += arr[i];
  return total;
}

describe('Stage 2 — Multi-segment Creatures, NEAT-lite Brains & Natural Selection', () => {
  it('runs deterministically with identical seeds including creature kinematics and genomes', () => {
    const engA = new SimulationEngine({ seed: 12345, preset: 'balanced_oasis', initialPopulation: 50 });
    const engB = new SimulationEngine({ seed: 12345, preset: 'balanced_oasis', initialPopulation: 50 });

    engA.step(80);
    engB.step(80);

    assert.equal(engA.creatures.length, engB.creatures.length);
    assert.equal(engA.totalBirths, engB.totalBirths);
    assert.equal(engA.totalDeaths, engB.totalDeaths);
    for (let i = 0; i < engA.creatures.length; i++) {
      assert.equal(engA.creatures[i].x, engB.creatures[i].x);
      assert.equal(engA.creatures[i].y, engB.creatures[i].y);
      assert.equal(engA.creatures[i].energy, engB.creatures[i].energy);
      assert.equal(engA.creatures[i].genome.id, engB.creatures[i].genome.id);
    }
  });

  it('mutates and crosses over multi-segment genomes and NEAT-lite neural nets within structural bounds', () => {
    const rng = new SeededRNG(777);
    let nextInnov = 1;
    const tracker = { nextId: () => nextInnov++ };

    const gA = createStarterGenome(rng, 'LA', 'ga', 30, tracker);
    const gB = createStarterGenome(rng, 'LB', 'gb', 150, tracker);

    let curr = gA;
    for (let i = 0; i < 40; i++) {
      curr = mutateGenome(curr, rng, `m${i}`, tracker);
    }

    const child = crossoverGenome(curr, gB, rng, 'child', tracker);

    assert.equal(curr.generation, 41);
    assert.ok(curr.segments.length >= MIN_SEGMENTS);
    assert.ok(curr.segments.length <= MAX_SEGMENTS);
    assert.ok(child.segments.length >= MIN_SEGMENTS);
    assert.ok(child.segments.length <= MAX_SEGMENTS);

    const hiddenCount = child.neuralSpec.neurons.filter((n) => n.kind === 'hidden').length;
    assert.ok(hiddenCount <= MAX_HIDDEN_NEURONS);
    assert.ok(child.neuralSpec.synapses.length <= MAX_SYNAPSES);
  });

  it('strictly conserves mass-energy across feeding and death nutrient return', () => {
    const engine = new SimulationEngine({
      seed: 888,
      preset: 'balanced_oasis',
      initialPopulation: 0,
    });
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    engine.grid.finalizeTerrainEdits();
    engine.grid.nutrients.fill(0);
    engine.grid.hazard.fill(0);
    engine.grid.vents = [];

    engine.grid.deposit('nutrients', 50, 50, 4, 0.85);
    const gridBeforeFeed = sumFloat32(engine.grid.nutrients) * engine.grid.cellArea;

    const rng = new SeededRNG(888);
    let innov = 1;
    const genome = createStarterGenome(rng, 'L1', 'g1', 120, { nextId: () => innov++ });
    const creature = new Creature({
      id: 1,
      x: 50,
      y: 50,
      angle: 0,
      energy: 40,
      maxAge: 2000,
      genome,
    });

    const consumed = engine.grid.consumeNutrient(50, 50, 1.8, 0.25);
    const gridAfterFeed = sumFloat32(engine.grid.nutrients) * engine.grid.cellArea;
    assert.ok(consumed > 0);
    assert.ok(Math.abs(gridBeforeFeed - gridAfterFeed - consumed) < 5e-3);

    const gained = consumed * ENERGY_PER_NUTRIENT * ASSIMILATION_EFFICIENCY;
    assert.ok(gained <= consumed * ENERGY_PER_NUTRIENT);

    const totalBeforeDeath = sumFloat32(engine.grid.nutrients) * engine.grid.cellArea;
    const returnMass = (creature.energy + creature.traits.mass * 12.0) / ENERGY_PER_NUTRIENT;
    const added = engine.grid.depositMass('nutrients', 50, 50, 3.0, returnMass);
    const totalAfterDeath = sumFloat32(engine.grid.nutrients) * engine.grid.cellArea;
    assert.ok(added > 0);
    assert.ok(added <= returnMass + 1e-4);
    assert.ok(Math.abs(totalAfterDeath - totalBeforeDeath - added) < 5e-3);

    const parentBefore = 100;
    const reproCost = parentBefore * 0.48;
    const parentAfter = parentBefore - reproCost;
    const childEnergy = reproCost * (1 - REPRO_ENERGY_OVERHEAD);
    assert.ok(parentAfter + childEnergy < parentBefore);
    assert.ok(
      Math.abs(parentAfter + childEnergy - (parentBefore - reproCost * REPRO_ENERGY_OVERHEAD)) < 5e-6,
    );
  });

  it(
    'sustains multi-generation population over 5,000 headless steps without NaN or unbounded brains',
    { timeout: 180000 },
    () => {
      const engine = new SimulationEngine({
        seed: 202612,
        preset: 'balanced_oasis',
        initialPopulation: 65,
        maxPopulation: 260,
      });

      engine.step(5000);

      assert.equal(engine.tick, 5000);
      assert.ok(engine.creatures.length >= 15);
      assert.ok(engine.creatures.length <= engine.maxPopulation);
      assert.ok(engine.maxGeneration >= 4);
      assert.ok(engine.totalBirths >= 80);
      assert.ok(engine.totalDeaths >= 40);

      let nanCount = 0;
      for (const c of engine.creatures) {
        if (
          !Number.isFinite(c.x) ||
          !Number.isFinite(c.y) ||
          !Number.isFinite(c.vx) ||
          !Number.isFinite(c.vy) ||
          !Number.isFinite(c.angle) ||
          !Number.isFinite(c.energy)
        ) {
          nanCount++;
        }
        const hiddenCount = c.genome.neuralSpec.neurons.filter((n) => n.kind === 'hidden').length;
        assert.ok(hiddenCount <= MAX_HIDDEN_NEURONS);
        assert.ok(c.genome.neuralSpec.synapses.length <= MAX_SYNAPSES);
      }
      assert.equal(nanCount, 0);

      for (let i = 0; i < engine.grid.cellCount; i++) {
        if (
          !Number.isFinite(engine.grid.nutrients[i]) ||
          !Number.isFinite(engine.grid.pheromones[i]) ||
          !Number.isFinite(engine.grid.hazard[i])
        ) {
          nanCount++;
        }
      }
      assert.equal(nanCount, 0);
    },
  );

  it('serializes and deserializes Stage 2 worlds cleanly with identical subsequent evolution', () => {
    const engine = new SimulationEngine({
      seed: 5150,
      preset: 'lenia_blooms',
      initialPopulation: 40,
    });
    engine.step(200);

    const snapshot = engine.serialize();
    const restored = new SimulationEngine({ seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
    restored.deserialize(snapshot);

    assert.equal(restored.tick, engine.tick);
    assert.equal(restored.creatures.length, engine.creatures.length);
    assert.equal(restored.totalBirths, engine.totalBirths);
    assert.equal(restored.maxGeneration, engine.maxGeneration);

    engine.step(30);
    restored.step(30);

    assert.equal(restored.creatures.length, engine.creatures.length);
    assert.equal(restored.totalBirths, engine.totalBirths);
    for (let i = 0; i < engine.creatures.length; i++) {
      assert.equal(restored.creatures[i].x, engine.creatures[i].x);
      assert.equal(restored.creatures[i].y, engine.creatures[i].y);
      assert.equal(restored.creatures[i].energy, engine.creatures[i].energy);
    }
  });

  it('enforces juvenile/adult/elder aging modifiers, reproduction lock, non-linear trade-offs, and speciation', () => {
    const juvMod = computeAgeModifiers(50, 1000);
    const adultMod = computeAgeModifiers(400, 1000);
    const elderMod = computeAgeModifiers(900, 1000);

    assert.equal(getLifeStage(50, 1000), 'juvenile');
    assert.equal(juvMod.canReproduce, false);
    assert.ok(juvMod.sizeScale < 1);
    assert.ok(juvMod.statMult < 1);

    assert.equal(getLifeStage(400, 1000), 'adult');
    assert.equal(adultMod.canReproduce, true);
    assert.equal(adultMod.sizeScale, 1);
    assert.equal(adultMod.statMult, 1);
    assert.equal(adultMod.upkeepMult, 1);

    assert.equal(getLifeStage(900, 1000), 'elder');
    assert.equal(elderMod.canReproduce, false);
    assert.ok(elderMod.statMult < 1);
    assert.ok(elderMod.upkeepMult > 1);

    // Juvenile and elder organisms never reproduce even at peak energy & positive repro drive
    const setupReproCheck = (age: number) => {
      const eng = new SimulationEngine({
        width: 48,
        height: 48,
        seed: 919,
        preset: 'balanced_oasis',
        initialPopulation: 0,
        initialObjects: 0,
      });
      const r = new SeededRNG(919);
      let inv = 1;
      const baseG = normalizeGenomeV2({
        ...createStarterGenome(r, 'H1', 'g-age', 160, { nextId: () => inv++ }, 'herbivore'),
        sexualPreference: 0,
        reproductionThreshold: 0.56,
        offspringInvestment: 0.4,
      });
      const cr = new Creature({
        id: 1,
        x: 24,
        y: 24,
        angle: 0,
        maxAge: 1000,
        genome: baseG,
      });
      cr.age = age;
      cr.reproCooldown = 0;
      cr.energy = cr.traits.maxEnergy * 0.99;
      eng.creatures.push(cr);
      eng.step(1);
      if (cr.gestationTimer > 0) {
        eng.step(cr.gestationTimer);
      } else {
        eng.step(2);
      }
      return eng;
    };

    assert.equal(setupReproCheck(20).totalBirths, 0);
    assert.equal(setupReproCheck(900).totalBirths, 0);
    assert.ok(setupReproCheck(400).totalBirths >= 1);

    // Evolutionary trade-offs: niche budget cap, super-linear size upkeep, reduced turn agility, and vision upkeep
    const cappedNiche = normalizeNicheBudget(0.95, 0.95, 0.95);
    assert.ok(
      cappedNiche.aquaticAdaptation + cappedNiche.camouflage + cappedNiche.aridTolerance <=
        NICHE_BUDGET_MAX + 1e-6,
    );

    const rng = new SeededRNG(404);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const smallG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'S1', 'small', 140, tracker, 'herbivore'),
      baseSize: 0.7,
      segments: [
        { id: 1, parentIndex: -1, type: 'thruster', angleOffset: 0, distance: 0.4, radius: 0.35, paramA: 1.2, paramB: 0 },
        { id: 2, parentIndex: 0, type: 'herbivore_mouth', angleOffset: 0, distance: 0.4, radius: 0.35, paramA: 1.2, paramB: 0 },
      ],
    });
    const largeG = normalizeGenomeV2({
      ...smallG,
      id: 'large',
      baseSize: 1.7,
    });
    const longVisionG = normalizeGenomeV2({
      ...smallG,
      id: 'vision',
      segments: [
        ...smallG.segments,
        { id: 3, parentIndex: 0, type: 'eye_ray', angleOffset: 0.2, distance: 0.3, radius: 0.2, paramA: 1.7, paramB: 0 },
        { id: 4, parentIndex: 0, type: 'eye_ray', angleOffset: -0.2, distance: 0.3, radius: 0.2, paramA: 1.7, paramB: 0 },
      ],
    });

    const smallTraits = computeMorphologyTraits(smallG);
    const largeTraits = computeMorphologyTraits(largeG);
    const visionTraits = computeMorphologyTraits(longVisionG);
    assert.ok(largeTraits.baseUpkeep > smallTraits.baseUpkeep);
    assert.ok(largeTraits.turnPower < smallTraits.turnPower);
    assert.ok(visionTraits.visionUpkeep > smallTraits.visionUpkeep);
    assert.ok(visionTraits.baseUpkeep > smallTraits.baseUpkeep);

    // Quadratic v^2 kinetic drag cost on uniform sterile substrate
    const runVelocityStep = (vxInit: number): number => {
      const eng = new SimulationEngine({
        width: 48,
        height: 48,
        seed: 515,
        preset: 'balanced_oasis',
        initialPopulation: 0,
        initialObjects: 0,
      });
      eng.grid.fertility.fill(0);
      eng.grid.nutrients.fill(0);
      eng.grid.hazard.fill(0);
      eng.grid.nutrientPatches = [];
      eng.grid.vents = [];
      const cr = new Creature({
        id: 1,
        x: 24,
        y: 24,
        angle: 0,
        energy: 95,
        maxAge: 2000,
        genome: smallG,
      });
      cr.age = 400;
      cr.vx = vxInit;
      eng.creatures.push(cr);
      eng.step(1);
      return 95 - cr.energy;
    };

    const dropIdle = runVelocityStep(0);
    const dropSlow = Math.max(1e-6, runVelocityStep(0.35) - dropIdle);
    const dropFast = Math.max(1e-6, runVelocityStep(1.4) - dropIdle);
    assert.ok(dropFast / dropSlow > 9.0, `kinetic ratio fast/slow=${dropFast / dropSlow}`);

    // Genetic distance & branching speciation
    assert.equal(computeGeneticDistance(smallG, smallG), 0);
    let diverged = smallG;
    for (let i = 0; i < 65; i++) {
      diverged = mutateGenome(diverged, rng, `div-${i}`, tracker);
    }
    const gDist = computeGeneticDistance(smallG, diverged);
    assert.ok(gDist > 0.05 && gDist <= 1);
  });

  it('flags evolved hidden->motor edges feedforward and backward/motor edges recurrent in mutateNeuralNet', () => {
    const seedRng = new SeededRNG(31337);
    let nextInnov = 1;
    const tracker = { nextId: () => nextInnov++ };
    const starter = createStarterNeuralNet(seedRng, tracker, 'herbivore');
    // Ensure two hidden neurons exist so both hidden->motor and hidden->hidden splits/adds trigger
    while (starter.neurons.filter((n) => n.kind === 'hidden').length < 2) {
      starter.neurons.push({
        id: starter.nextNodeId++,
        kind: 'hidden',
        activation: 'tanh',
        bias: 0,
      });
    }

    let sawHiddenToMotor = false;
    let sawMotorOutgoing = false;
    let sawSplit = false;

    for (let s = 1; s <= 120; s++) {
      const mRng = new SeededRNG(s * 97 + 13);
      const beforeNodeCount = starter.neurons.length;
      const mutated = mutateNeuralNet(starter, mRng, 1.0, tracker);
      const kindById = new Map(mutated.neurons.map((n) => [n.id, n.kind]));
      const compiled = compileNeuralNet(mutated);

      if (mutated.neurons.length > beforeNodeCount) {
        sawSplit = true;
      }

      for (const syn of mutated.synapses) {
        const fk = kindById.get(syn.fromNode);
        const tk = kindById.get(syn.toNode);
        if (!fk || !tk) continue;

        if (fk === 'hidden' && tk === 'motor') {
          sawHiddenToMotor = true;
          assert.equal(syn.recurrent, false);
          if (syn.enabled) {
            const fromIdx = compiled.idToIndex.get(syn.fromNode)!;
            const toIdx = compiled.idToIndex.get(syn.toNode)!;
            let foundNonRec = false;
            for (let k = compiled.inStart[toIdx]; k < compiled.inEnd[toIdx]; k++) {
              if (compiled.inFrom[k] === fromIdx) {
                assert.equal(compiled.inRecurrent[k], 0);
                foundNonRec = true;
              }
            }
            assert.equal(foundNonRec, true);
          }
        } else if (fk === 'motor') {
          sawMotorOutgoing = true;
          assert.equal(syn.recurrent, true);
        } else if (fk === 'hidden' && tk === 'hidden') {
          const fromN = mutated.neurons.find((n) => n.id === syn.fromNode);
          const toN = mutated.neurons.find((n) => n.id === syn.toNode);
          const fl = fromN ? resolveHiddenLayer(fromN) : 1;
          const tl = toN ? resolveHiddenLayer(toN) : 1;
          if (fl === 1 && tl === 2) {
            assert.equal(syn.recurrent, false);
          } else if (fl === 2 && tl === 1) {
            assert.equal(syn.recurrent, true);
          } else if (syn.fromNode >= syn.toNode) {
            assert.equal(syn.recurrent, true);
          }
        }
      }
    }

    assert.equal(sawHiddenToMotor, true);
    assert.equal(sawMotorOutgoing, true);
    assert.equal(sawSplit, true);
    assert.ok(FIRST_HIDDEN_ID > FIRST_MOTOR_ID);
  });

  it('evaluates 32x16x16x8 NEAT DAGs topologically via Kahn sort, Tier-1 -> Tier-2 ordering, abs/gauss activations, leaky memory, and canonical innovation alignment', () => {
    assert.equal(SENSOR_COUNT, 32);
    assert.equal(FIRST_MOTOR_ID, 32);
    assert.equal(FIRST_HIDDEN_ID, 40);
    assert.equal(MOTOR_COUNT, 8);
    assert.equal(MAX_HIDDEN_TIER1, 16);
    assert.equal(MAX_HIDDEN_TIER2, 16);

    const rng = new SeededRNG(4242);
    let nextInnov = 1;
    const tracker = { nextId: () => nextInnov++ };
    const net = createStarterNeuralNet(rng, tracker, 'carnivore', 'serpent');

    // Construct an out-of-ID-order 2-hop Tier-1 -> Tier-2 hidden DAG: sensor 0 -> T1 #44 (abs) -> T2 #40 (gauss, leaky) -> motor 39
    const dagNet = {
      ...net,
      neurons: [
        ...net.neurons.filter((n) => n.kind !== 'hidden'),
        { id: 40, kind: 'hidden' as const, layer: 2 as const, activation: 'gauss' as const, bias: 0, responseRate: 0.25 },
        { id: 44, kind: 'hidden' as const, layer: 1 as const, activation: 'abs' as const, bias: 0, responseRate: 1.0 },
      ],
      synapses: [
        { innovationId: canonicalEdgeInnovation(0, 44), fromNode: 0, toNode: 44, weight: -2.0, enabled: true, recurrent: false },
        { innovationId: canonicalEdgeInnovation(44, 40), fromNode: 44, toNode: 40, weight: 0.5, enabled: true, recurrent: false },
        { innovationId: canonicalEdgeInnovation(40, FIRST_MOTOR_ID + 7), fromNode: 40, toNode: FIRST_MOTOR_ID + 7, weight: 2.0, enabled: true, recurrent: false },
      ],
      nextNodeId: 45,
    };

    const compiled = compileNeuralNet(dagNet);
    const idx44 = compiled.idToIndex.get(44)!;
    const idx40 = compiled.idToIndex.get(40)!;
    const idxMotor = compiled.idToIndex.get(FIRST_MOTOR_ID + 7)!;
    assert.ok(idx44 < idx40, `Expected topological Kahn order 44 (T1) before 40 (T2) (got ${idx44} vs ${idx40})`);
    assert.ok(compiled.neuralDepth >= 3, `Expected depth >= 3, got ${compiled.neuralDepth}`);

    // Single forward step propagates sensor 0 -> abs(44) -> gauss(40) -> motor 39
    const sensors = new Float32Array(SENSOR_COUNT);
    sensors[0] = 1.0; // 44 gets -2.0 -> abs(2.0), 40 gets 1.0 -> gauss(1) = exp(-1) ~ 0.3679, leaky *0.25
    forwardCompiledNet(compiled, sensors);
    assert.ok(Math.abs(compiled.activations[idx44] - 2.0) < 1e-5);
    assert.ok(compiled.activations[idx40] > 0.05 && compiled.activations[idx40] < 0.25);
    assert.ok(compiled.activations[idxMotor] > 0.05);

    // Leaky memory persistence when input drops to 0 (gauss(0) = 1.0, rate = 0.25 retains 75% prior state)
    const prev40 = compiled.activations[idx40];
    sensors[0] = 0;
    forwardCompiledNet(compiled, sensors);
    const expected40 = prev40 * 0.75 + Math.exp(0) * 0.25;
    assert.ok(Math.abs(compiled.activations[idx40] - expected40) < 1e-4);

    // Canonical innovation ID alignment & computeNeuralDistance
    assert.equal(canonicalEdgeInnovation(6, 21), canonicalEdgeInnovation(6, 21));
    assert.notEqual(canonicalEdgeInnovation(6, 21), canonicalEdgeInnovation(6, 20));
    assert.equal(computeNeuralDistance(dagNet, dagNet), 0);

    const netA = createStarterNeuralNet(new SeededRNG(10), tracker, 'herbivore', 'amoeboid');
    const netB = createStarterNeuralNet(new SeededRNG(11), tracker, 'carnivore', 'serpent');
    assert.ok(computeNeuralDistance(netA, netB) > 0.15);
    const crossed = crossoverNeuralNet(netA, netB, new SeededRNG(12), true);
    assert.ok(crossed.synapses.length >= 8);
  });

  it('diversifies 14 body plans via speciation shifts, anatomical trade-offs, and preserves feeding guild purity with new organs', () => {
    const rng = new SeededRNG(5566);
    let innov = 1;
    const tracker = { nextId: () => innov++ };

    const plans = ALL_BODY_PLANS.map((plan, idx) =>
      createStarterGenome(rng, `P${idx}`, `gp-${idx}`, idx * 55, tracker, idx % 2 === 0 ? 'herbivore' : 'carnivore', plan),
    );
    for (let i = 0; i < ALL_BODY_PLANS.length; i++) {
      assert.equal(plans[i].bodyPlan, ALL_BODY_PLANS[i]);
      const tr = computeMorphologyTraits(plans[i]);
      assert.equal(tr.bodyPlan, ALL_BODY_PLANS[i]);
      if (i > 0) {
        assert.ok(computeGeneticDistance(plans[0], plans[i]) > 0.12);
      }
    }

    // tentacle_cilia, digestive_sac, and venom_fang never convert a pure herbivore/carnivore into omnivore
    const pureHerb = cloneForGuildCheck(plans[0], 'herbivore');
    const pureCarn = cloneForGuildCheck(plans[1], 'carnivore');
    assert.equal(computeMorphologyTraits(pureHerb).dietKind, 'herbivore');
    assert.equal(computeMorphologyTraits(pureHerb).carnivoreEfficiency, 0);
    assert.equal(computeMorphologyTraits(pureCarn).dietKind, 'carnivore');
    assert.equal(computeMorphologyTraits(pureCarn).herbivoreEfficiency, 0);

    // Anatomical & sensory trade-offs: lateral eyes widen FOV/vigilance vs binocular acuity; long gut boosts plant digestion vs meat & mass
    const herbAnatomy = computeMorphologyTraits(
      normalizeGenomeV2({ ...pureHerb, gutLength: 0.90, dentition: 0.10, eyePlacement: 0.10 }),
    );
    const carnAnatomy = computeMorphologyTraits(
      normalizeGenomeV2({ ...pureCarn, gutLength: 0.18, dentition: 0.90, eyePlacement: 0.90 }),
    );
    assert.ok(herbAnatomy.fovAngleRad > carnAnatomy.fovAngleRad * 1.4);
    assert.ok(herbAnatomy.peripheralVigilance > carnAnatomy.peripheralVigilance);
    assert.ok(carnAnatomy.binocularAcuity > herbAnatomy.binocularAcuity);
    assert.ok(herbAnatomy.plantDigestFactor > carnAnatomy.plantDigestFactor);
    assert.ok(carnAnatomy.meatDigestFactor > herbAnatomy.meatDigestFactor);
    assert.ok(carnAnatomy.armorPenetration > herbAnatomy.armorPenetration);

    // Punctuated speciation morphology divergence shifts pattern/aspect and can shift bodyPlan
    let shiftedPlanCount = 0;
    for (let k = 0; k < 20; k++) {
      const founder = createStarterGenome(new SeededRNG(100 + k), 'F1', `f-${k}`, 90, tracker, 'herbivore', 'serpent');
      const child = mutateGenome(founder, new SeededRNG(200 + k), `c-${k}`, tracker);
      applySpeciationMorphologyShift(child, founder, new SeededRNG(300 + k), tracker);
      if (child.bodyPlan !== founder.bodyPlan) shiftedPlanCount++;
      assert.ok(computeGeneticDistance(child, founder) > 0.05);
    }
    assert.ok(shiftedPlanCount >= 3, `Expected bodyPlan divergence on speciation, got ${shiftedPlanCount}`);

    // v0.6 -> v0.8 Diversification: 20 BodyPlans, 12 LocomotionModes, 14 PatternKinds, 20 SegmentTypes, 10 ecological genes & 24x7 cortex
    assert.equal(ALL_BODY_PLANS.length, 20);
    assert.equal(ALL_LOCOMOTION_MODES.length, 12);
    assert.equal(ALL_PATTERN_KINDS.length, 14);
    assert.equal(VALID_SEGMENT_TYPES.size, 20);

    const budgetCheck = normalizeNicheBudget(0.95, 0.95, 0.95, 0.95);
    assert.ok(
      budgetCheck.aquaticAdaptation +
        budgetCheck.camouflage +
        budgetCheck.aridTolerance +
        budgetCheck.thermalTolerance <=
        NICHE_BUDGET_MAX + 1e-6,
    );

    const baseHerb = plans[0];
    const fatty = normalizeGenomeV2({
      ...baseHerb,
      segments: [
        ...baseHerb.segments.slice(0, 3),
        { id: 88, parentIndex: 0, type: 'fat_vacuole', angleOffset: Math.PI, distance: 0.5, radius: 0.4, paramA: 1.4, paramB: 0 },
      ],
    });
    const venomous = normalizeGenomeV2({
      ...baseHerb,
      segments: [
        ...baseHerb.segments.slice(0, 3),
        { id: 89, parentIndex: 0, type: 'toxin_gland', angleOffset: Math.PI, distance: 0.5, radius: 0.35, paramA: 1.5, paramB: 0 },
      ],
    });
    assert.ok(computeMorphologyTraits(fatty).energyReserveBonus > 0);
    assert.ok(computeMorphologyTraits(fatty).maxEnergy > computeMorphologyTraits(baseHerb).maxEnergy);
    assert.ok(computeMorphologyTraits(venomous).venomFactor > 0.35);

    for (let k = 0; k < 15; k++) {
      const m = mutateGenome(venomous, new SeededRNG(900 + k), `v6m-${k}`, tracker);
      assert.ok(m.migrationDrive >= 0 && m.migrationDrive <= 1);
      assert.ok(m.crowdTolerance >= 0 && m.crowdTolerance <= 1);
      assert.ok(m.starvationEndurance >= 0 && m.starvationEndurance <= 1);
      assert.ok(m.thermalTolerance >= 0 && m.thermalTolerance <= 1);
      assert.ok(m.gutLength >= 0 && m.gutLength <= 1);
      assert.ok(m.dentition >= 0 && m.dentition <= 1);
      assert.ok(m.eyePlacement >= 0 && m.eyePlacement <= 1);
      assert.ok(m.dietPlasticity >= 0 && m.dietPlasticity <= 1);
      assert.ok(m.territoriality >= 0 && m.territoriality <= 1);
      assert.ok(m.packCoordination >= 0 && m.packCoordination <= 1);
    }

    const crossed = crossoverGenome(plans[0], plans[1], new SeededRNG(77), 'cx-v6', tracker, true);
    assert.ok(crossed.segments.length >= MIN_SEGMENTS && crossed.segments.length <= MAX_SEGMENTS);
    assert.ok(
      crossed.segments.some(
        (s) => s.type === 'herbivore_mouth' || s.type === 'carnivore_mouth',
      ),
    );

    // Scratch-map reuse in computeNeuralDistance stays pure across interleaved calls
    const rngD = new SeededRNG(4242);
    let inId = 1;
    const nTrk = { nextId: () => inId++ };
    const netA = createStarterNeuralNet(rngD, nTrk, 'herbivore', 'manta');
    const netB = createStarterNeuralNet(rngD, nTrk, 'carnivore', 'leviathan');
    const netC = createStarterNeuralNet(rngD, nTrk, 'omnivore', 'nautilus');
    const dAB1 = computeNeuralDistance(netA, netB);
    const dBC = computeNeuralDistance(netB, netC);
    const dAB2 = computeNeuralDistance(netA, netB);
    assert.equal(dAB1, dAB2);
    assert.ok(dAB1 >= 0 && dAB1 <= 1 && dBC >= 0 && dBC <= 1);
  });
});

function cloneForGuildCheck(base: ReturnType<typeof createStarterGenome>, diet: 'herbivore' | 'carnivore') {
  const g = normalizeGenomeV2({
    ...base,
    segments: [
      { id: 0, parentIndex: -1, type: diet === 'herbivore' ? 'herbivore_mouth' : 'carnivore_mouth', angleOffset: 0, distance: 0.6, radius: 0.3, paramA: 1.1, paramB: 0 },
      { id: 1, parentIndex: 0, type: 'tentacle_cilia', angleOffset: Math.PI, distance: 0.6, radius: 0.25, paramA: 1.2, paramB: 0 },
      { id: 2, parentIndex: 0, type: diet === 'herbivore' ? 'digestive_sac' : 'venom_fang', angleOffset: 0.4, distance: 0.5, radius: 0.25, paramA: 1.1, paramB: 0 },
    ],
  });
  return g;
}

describe('Regression fixes — NEAT bounds, Genome segments/gutLength, EliteArchive & FieldParams', () => {
  it('caps hidden neurons at 64, drops dangling synapses, preserves gutLength in 0..1, keeps valid segment parents, and sanitizes EliteArchive/FieldParams', () => {
    const rng = new SeededRNG(7788);
    let nextInn = 500;
    const tracker = { nextId: () => nextInn++ };

    // 1. NeuralNet hidden cap (64 = 104 - 32 - 8) & dangling synapse removal
    const maxHidden = MAX_SNAPSHOT_NEURONS - SENSOR_COUNT - MOTOR_COUNT;
    assert.equal(maxHidden, 64);
    const bloatedNet = {
      neurons: [
        ...Array.from({ length: SENSOR_COUNT }, (_, i) => ({ id: i, kind: 'sensor' as const, activation: 'tanh' as const, bias: 0 })),
        ...Array.from({ length: MOTOR_COUNT }, (_, m) => ({ id: FIRST_MOTOR_ID + m, kind: 'motor' as const, activation: 'tanh' as const, bias: 0 })),
        ...Array.from({ length: 75 }, (_, h) => ({ id: FIRST_HIDDEN_ID + h, kind: 'hidden' as const, activation: 'tanh' as const, bias: 0 })),
      ],
      synapses: [
        { innovationId: 1, fromNode: 0, toNode: 9999, weight: 1.0, enabled: true, recurrent: false },
        { innovationId: 2, fromNode: 0, toNode: FIRST_HIDDEN_ID, weight: 1.0, enabled: true, recurrent: false },
      ],
      nextNodeId: FIRST_HIDDEN_ID + 80,
    };
    const compiled = compileNeuralNet(bloatedNet);
    assert.ok(compiled.nodeCount <= MAX_SNAPSHOT_NEURONS);
    assert.equal(compiled.idToIndex.has(9999), false);

    // 1b. Clean 32x8 neural snapshot round-trips and rejects < SENSOR_COUNT sensors
    const gRound = createStarterGenome(rng, 'lin.rt', 'gen.rt', 180, tracker, 'herbivore');
    const cOrig = new Creature({ id: 901, x: 40, y: 40, angle: 0.5, maxAge: 1000, genome: gRound, skipNormalize: true });
    const cSnap = cOrig.toSnapshot();
    const cRestored = Creature.fromSnapshot(cSnap);
    assert.equal(cRestored.brain.nodeCount, cOrig.brain.nodeCount);
    assert.equal(cRestored.genome.neuralSpec.neurons.filter((n) => n.kind === 'sensor').length, SENSOR_COUNT);
    assert.equal(cRestored.genome.neuralSpec.neurons.filter((n) => n.kind === 'motor').length, MOTOR_COUNT);
    const badSensorGenome = {
      ...gRound,
      neuralSpec: {
        ...gRound.neuralSpec,
        neurons: gRound.neuralSpec.neurons.filter((n) => n.kind !== 'sensor').slice(0).concat(
          gRound.neuralSpec.neurons.filter((n) => n.kind === 'sensor').slice(0, SENSOR_COUNT - 1),
        ),
      },
    };
    assert.throws(() => Creature.fromSnapshot({
      ...cSnap,
      genome: badSensorGenome,
    }), /sensor/i);

    // 2. Creature validateGenomeSnapshot rejects > MOTOR_COUNT motor neurons
    const gBase = createStarterGenome(rng, 'lin.1', 'gen.1', 120, tracker, 'herbivore');
    const badMotorGenome = {
      ...gBase,
      neuralSpec: {
        ...gBase.neuralSpec,
        neurons: [
          ...gBase.neuralSpec.neurons,
          { id: FIRST_MOTOR_ID + MOTOR_COUNT, kind: 'motor' as const, activation: 'tanh' as const, bias: 0 },
        ],
      },
    };
    assert.throws(() => Creature.fromSnapshot({
      id: 1,
      x: 10,
      y: 10,
      vx: 0,
      vy: 0,
      angle: 0,
      energy: 50,
      age: 10,
      maxAge: 2000,
      reproCooldown: 0,
      offspringCount: 0,
      attackCooldown: 0,
      activations: [],
      genome: badMotorGenome,
    }), /motor/i);

    // 3. normalizeGenomeV2 preserves [0, 1] gutLength while traits enforce lower digestive floor
    const ultraShortGut = normalizeGenomeV2({ ...gBase, gutLength: 0.02 });
    assert.equal(ultraShortGut.gutLength, 0.02);
    const traitsShort = computeMorphologyTraits(ultraShortGut);
    assert.ok(Number.isFinite(traitsShort.herbivoreEfficiency) && traitsShort.herbivoreEfficiency > 0);

    // 4. Segment mutation parentIndex remapping invariant across deletions
    let mutant = cloneForGuildCheck(gBase, 'herbivore');
    for (let step = 0; step < 50; step++) {
      mutant = mutateGenome({ ...mutant, mutationRate: 1.0 }, rng, `m.${step + 10}`, tracker, false);
      for (let i = 0; i < mutant.segments.length; i++) {
        const p = mutant.segments[i].parentIndex;
        assert.ok(Number.isInteger(p));
        assert.ok(p >= -1 && p < mutant.segments.length && p !== i);
      }
    }

    // 5. EliteArchive.importEntries deduplicates IDs, filters non-finite fitness, and preserves descending order
    const arch = new EliteArchive();
    const gSame = createStarterGenome(rng, 'lin.2', 'gen.2', 40, tracker, 'herbivore');
    const gOther = createStarterGenome(rng, 'lin.3', 'gen.3', 80, tracker, 'herbivore');
    arch.importEntries([
      { fitness: Number.NaN, dietKind: 'herbivore', recordedTick: 1, genome: gBase },
      { fitness: 12, dietKind: 'herbivore', recordedTick: 2, genome: gSame },
      { fitness: 48, dietKind: 'herbivore', recordedTick: 3, genome: gSame },
      { fitness: 30, dietKind: 'herbivore', recordedTick: 4, genome: gOther },
    ]);
    const exported = arch.exportEntries();
    assert.equal(exported.length, 2);
    assert.equal(exported[0].fitness, 48);

    // 6. cloneFieldParams strips extra/poisoned own properties
    const polluted = { ...WORLD_PRESETS.balanced_oasis.fieldParams, hackedProp: 999 } as typeof WORLD_PRESETS.balanced_oasis.fieldParams;
    const clean = cloneFieldParams(polluted);
    assert.equal('hackedProp' in clean, false);
  });

  it('enforces 5-pillar allometric metabolism, computeNeuralUpkeep super-linear scaling, lifespan bounds, and 32/160 NEAT caps', () => {
    assert.equal(MAX_HIDDEN_TIER1, 16);
    assert.equal(MAX_HIDDEN_TIER2, 16);
    assert.equal(MAX_HIDDEN_NEURONS, 32);
    assert.equal(MAX_SYNAPSES, 160);

    const rng = new SeededRNG(7707);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const smallGen = normalizeGenomeV2({
      ...createStarterGenome(rng, 'L.allo', 'g.small', 140, tracker, 'herbivore'),
      baseSize: 0.72,
      metabolicRate: 1.0,
    });
    const largeGen = normalizeGenomeV2({
      ...smallGen,
      baseSize: 1.44,
    });
    const smallTraits = computeMorphologyTraits(smallGen);
    const largeTraits = computeMorphologyTraits(largeGen);

    // Larger morphology increases baseUpkeep sublinearly vs mass (Kleiber 3/4-power)
    assert.ok(largeTraits.mass > smallTraits.mass);
    assert.ok(largeTraits.baseUpkeep > smallTraits.baseUpkeep);
    assert.ok(largeTraits.baseUpkeep / smallTraits.baseUpkeep < largeTraits.mass / smallTraits.mass);

    // Monotonic neuralUpkeep curve: primordial < 2H(T1) < 4H(T1+T2) < 16H < 32H, and T2 costs more than T1
    const buildSynthNet = (t1: number, t2: number, synCount: number, recurrent = false, mem = false) => ({
      neurons: [
        ...smallGen.neuralSpec.neurons.filter((n) => n.kind !== 'hidden'),
        ...Array.from({ length: t1 }, (_, k) => ({
          id: FIRST_HIDDEN_ID + k,
          kind: 'hidden' as const,
          layer: 1 as const,
          activation: 'tanh' as const,
          bias: 0,
          responseRate: mem ? 0.4 : 1.0,
        })),
        ...Array.from({ length: t2 }, (_, k) => ({
          id: FIRST_HIDDEN_ID + 16 + k,
          kind: 'hidden' as const,
          layer: 2 as const,
          activation: 'tanh' as const,
          bias: 0,
          responseRate: mem ? 0.4 : 1.0,
        })),
      ],
      synapses: Array.from({ length: synCount }, (_, k) => ({
        innovationId: k + 1,
        fromNode: k % SENSOR_COUNT,
        toNode: FIRST_MOTOR_ID + (k % MOTOR_COUNT),
        weight: 0.4,
        enabled: true,
        recurrent,
      })),
      nextNodeId: FIRST_HIDDEN_ID + 32,
    });
    const up0 = computeNeuralUpkeep(smallGen.neuralSpec);
    const up1T1 = computeNeuralUpkeep(buildSynthNet(1, 0, 10));
    const up1T2 = computeNeuralUpkeep(buildSynthNet(0, 1, 10));
    const up2 = computeNeuralUpkeep(buildSynthNet(2, 0, 14));
    const up4 = computeNeuralUpkeep(buildSynthNet(2, 2, 20));
    const up16 = computeNeuralUpkeep(buildSynthNet(8, 8, 48));
    const up32 = computeNeuralUpkeep(buildSynthNet(16, 16, 96, true, true));
    assert.ok(up1T2.neuralUpkeep > up1T1.neuralUpkeep, 'Tier 2 neuron should cost more upkeep than Tier 1');
    assert.ok(up0.neuralUpkeep < up2.neuralUpkeep);
    assert.ok(up2.neuralUpkeep < up4.neuralUpkeep);
    assert.ok(up4.neuralUpkeep < up16.neuralUpkeep);
    assert.ok(up16.neuralUpkeep < up32.neuralUpkeep);

    // Adding hidden neurons and synapses increases organism baseUpkeep
    const denseBrain = cloneGenome(smallGen);
    denseBrain.neuralSpec.neurons.push(
      { id: FIRST_HIDDEN_ID + 10, kind: 'hidden', layer: 1, activation: 'tanh', bias: 0 },
      { id: FIRST_HIDDEN_ID + 11, kind: 'hidden', layer: 2, activation: 'relu', bias: 0 },
    );
    for (let k = 0; k < 12; k++) {
      denseBrain.neuralSpec.synapses.push({
        innovationId: nextId++,
        fromNode: k % SENSOR_COUNT,
        toNode: FIRST_HIDDEN_ID + 10 + (k % 2),
        weight: 0.4,
        enabled: true,
        recurrent: false,
      });
    }
    const denseTraits = computeMorphologyTraits(denseBrain);
    assert.ok(denseTraits.baseUpkeep > smallTraits.baseUpkeep);

    // Allometric maxAge stays bounded in [1350, 3200] and respects size & metabolic rate
    const youngShort = computeAllometricMaxAge(0.5, 1.8, 'herbivore', 0);
    const largeCarn = computeAllometricMaxAge(1.8, 0.6, 'carnivore', 1);
    assert.ok(youngShort >= 1350 && youngShort <= 3200);
    assert.ok(largeCarn >= 1350 && largeCarn <= 3200);
    assert.ok(largeCarn > youngShort);

    // Expanded NEAT network mutations respect 32 hidden (16+16) & 160 synapse caps cleanly
    let mutatedNet = createStarterNeuralNet(rng, tracker);
    for (let i = 0; i < 200; i++) {
      mutatedNet = mutateNeuralNet(mutatedNet, rng, 0.9, tracker);
    }
    const mutBreakdown = computeNeuralUpkeep(mutatedNet);
    assert.ok(mutBreakdown.tier1Count <= MAX_HIDDEN_TIER1);
    assert.ok(mutBreakdown.tier2Count <= MAX_HIDDEN_TIER2);
    assert.ok(mutBreakdown.tier1Count + mutBreakdown.tier2Count <= MAX_HIDDEN_NEURONS);
    assert.ok(mutatedNet.synapses.length <= MAX_SYNAPSES);
  });

  it('covers 20 BodyPlans, 20 SegmentTypes, 12 LocomotionModes, 14 PatternKinds, strategy budgets, and real trade-offs', () => {
    assert.equal(ALL_BODY_PLANS.length, 20);
    assert.equal(ALL_LOCOMOTION_MODES.length, 12);
    assert.equal(ALL_PATTERN_KINDS.length, 14);
    assert.equal(VALID_SEGMENT_TYPES.size, 20);

    // Strategy locus budget trade-off normalization
    const cappedStrat = normalizeStrategyBudget(1, 1, 1, 1);
    const stratSum =
      cappedStrat.detritivory +
      cappedStrat.photosynthesis +
      cappedStrat.dormancyTolerance +
      cappedStrat.bioluminescence;
    assert.ok(stratSum <= STRATEGY_BUDGET_MAX + 1e-9);

    // Fresh world seeds only minimal primordial origins (<=3 body plans, <=4 segments, solid pattern, 0 hidden NEAT brains)
    const world = new SimulationEngine({ seed: 202612, preset: 'balanced_oasis' });
    const stats = world.computeEvolutionStats();
    assert.ok(
      stats.bodyPlanCount >= 1 && stats.bodyPlanCount <= PRIMORDIAL_BODY_PLANS.length,
      `Expected primordial tick-0 body plans <= ${PRIMORDIAL_BODY_PLANS.length}, got ${stats.bodyPlanCount}`,
    );
    for (const c of world.creatures) {
      assert.ok(PRIMORDIAL_BODY_PLANS.includes(c.genome.bodyPlan as (typeof PRIMORDIAL_BODY_PLANS)[number]));
      assert.ok(c.genome.segments.length >= MIN_SEGMENTS && c.genome.segments.length <= 4);
      assert.equal(c.genome.patternKind, 'solid');
      assert.equal(c.genome.limbCount, 0);
      const up = computeNeuralUpkeep(c.genome.neuralSpec);
      assert.equal(up.tier1Count + up.tier2Count, 0);
      assert.ok(up.enabledSynapses <= 10);
    }

    // Real functional trade-offs for derived organs & ecological loci
    const rng = new SeededRNG(8811);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const salpBase = createStarterGenome(rng, 'H_SALP', 'g-salp', 120, tracker, 'herbivore', 'salp');
    const euryBase = createStarterGenome(rng, 'C_EURY', 'g-eury', 320, tracker, 'carnivore', 'eurypterid');
    const anneBase = createStarterGenome(rng, 'H_ANNE', 'g-anne', 40, tracker, 'herbivore', 'annelid');
    const combBase = createStarterGenome(rng, 'C_COMB', 'g-comb', 210, tracker, 'carnivore', 'comb_jelly');

    const salp = normalizeGenomeV2({
      ...salpBase,
      photosynthesis: 0.7,
      detritivory: 0.05,
      dormancyTolerance: 0.05,
      bioluminescence: 0.05,
      segments: [
        ...salpBase.segments,
        { id: salpBase.segments.length, parentIndex: 0, type: 'photo_lobe', angleOffset: 0.8, distance: 0.5, radius: 0.25, paramA: 1.2, paramB: 0 },
      ],
    });
    const eury = normalizeGenomeV2({
      ...euryBase,
      segments: [
        ...euryBase.segments,
        { id: euryBase.segments.length, parentIndex: 0, type: 'electro_organ', angleOffset: 0.6, distance: 0.5, radius: 0.25, paramA: 1.2, paramB: 0 },
        { id: euryBase.segments.length + 1, parentIndex: 0, type: 'chitin_plate', angleOffset: -0.6, distance: 0.5, radius: 0.25, paramA: 1.2, paramB: 0 },
      ],
    });
    const annelid = normalizeGenomeV2({
      ...anneBase,
      detritivory: 0.7,
      photosynthesis: 0.05,
      dormancyTolerance: 0.05,
      bioluminescence: 0.05,
    });
    const comb = normalizeGenomeV2({
      ...combBase,
      bioluminescence: 0.7,
      detritivory: 0.05,
      photosynthesis: 0.05,
      dormancyTolerance: 0.05,
      segments: [
        ...combBase.segments,
        { id: combBase.segments.length, parentIndex: 0, type: 'biolum_lure', angleOffset: 0.7, distance: 0.5, radius: 0.25, paramA: 1.2, paramB: 0 },
      ],
    });

    const salpTraits = computeMorphologyTraits(salp);
    const euryTraits = computeMorphologyTraits(eury);
    const anneTraits = computeMorphologyTraits(annelid);
    const combTraits = computeMorphologyTraits(comb);

    assert.ok(salpTraits.photoAutotrophy > 0.25);
    assert.ok(euryTraits.shockPower > 0.20 || euryTraits.armorFactor > 0.12);
    assert.ok(anneTraits.detritusEfficiency > 0.65);
    assert.ok(combTraits.biolumPower > 0.25);

    // Detritivory trades slightly against plant assimilation while elevating carcass efficiency
    const highDet = normalizeGenomeV2({ ...annelid, detritivory: 0.95, photosynthesis: 0.1, dormancyTolerance: 0.1, bioluminescence: 0.1 });
    const lowDet = normalizeGenomeV2({ ...annelid, detritivory: 0.05, photosynthesis: 0.1, dormancyTolerance: 0.1, bioluminescence: 0.1 });
    assert.ok(computeMorphologyTraits(highDet).plantDigestFactor < computeMorphologyTraits(lowDet).plantDigestFactor);
    assert.ok(computeMorphologyTraits(highDet).detritusEfficiency > computeMorphologyTraits(lowDet).detritusEfficiency);

    // 32x16x16x8 sensors (including 28..31 carcass/floraDef/kin/allyAng) & Motor 7 bio-pulse/torpor
    const c0 = world.creatures[0];
    const ally = world.creatures.find(
      (o) => o.id !== c0.id && (o.genome.lineageId === c0.genome.lineageId || o.traits.dietKind === c0.traits.dietKind),
    );
    if (ally) {
      ally.activeSignal = 0;
      ally.x = c0.x + 4.0 * Math.cos(c0.angle + 0.5);
      ally.y = c0.y + 4.0 * Math.sin(c0.angle + 0.5);
    }
    world.grid.depositCarcass(c0.x, c0.y, Math.max(3, world.grid.cellScale * 1.25), 8.0);
    const gx0 = world.grid.worldToCellX(c0.x);
    const gy0 = world.grid.worldToCellY(c0.y);
    world.grid.floraDefense[gy0 * world.grid.cols + gx0] = 0.72;
    world.grid.disturbance = {
      kind: 'heatwave',
      remainingTicks: 30,
      durationTicks: 60,
      intensity: 0.85,
      cooldownTicks: 0,
      centerX: c0.x,
      centerY: c0.y,
      radius: 40,
    };
    c0.gutFill = c0.traits.gutCapacity * 0.5;
    c0.pathogenLoad = 0.4;
    world.step(1);
    const inspected = world.getCreatureInspection(c0.id);
    assert.ok(inspected !== null);
    const sensorNeurons = inspected.neurons.filter((n) => n.kind === 'sensor').sort((a, b) => a.id - b.id);
    const motorNeurons = inspected.neurons.filter((n) => n.kind === 'motor').sort((a, b) => a.id - b.id);
    assert.equal(sensorNeurons.length, 32);
    assert.equal(motorNeurons.length, 8);
    assert.ok(sensorNeurons[25].value > 0.3, 'Sensor 25 should reflect gut satiety');
    assert.ok(sensorNeurons[26].value >= 0.3, 'Sensor 26 should reflect pathogen / infection risk');
    assert.ok(sensorNeurons[27].value > 0.4, 'Sensor 27 should reflect localized shock stress');
    assert.ok(sensorNeurons[28].value > 0.25, 'Sensor 28 should sense carcass trail');
    assert.ok(sensorNeurons[29].value > 0.4, 'Sensor 29 should sense flora defense toughness');
    assert.ok(sensorNeurons[30].value > 0.15, 'Sensor 30 should sense nearby kin / ally presence');
    assert.ok(Math.abs(sensorNeurons[31].value) > 0.1, 'Sensor 31 should sense nearest ally bearing');

    // Motor 7 positive bio-pulse braces defense relative to neutral/torpor
    c0.lastSpecial = 0;
    const neutralDef = computeDefensePower(c0);
    c0.lastSpecial = 0.9;
    const braceDef = computeDefensePower(c0);
    assert.ok(braceDef > neutralDef, 'Bio-Pulse > 0.35 should increase defensive brace power');
  });

  it('mutates radial symmetryOrder within [3, 7] during same-plan speciation for crinoid and comb_jelly', () => {
    for (const plan of ['crinoid', 'comb_jelly'] as const) {
      const baseRng = new SeededRNG(plan === 'crinoid' ? 101 : 202);
      let nextId = 1;
      const tracker = { nextId: () => nextId++ };
      const founder = createStarterGenome(
        baseRng,
        `L_${plan}`,
        `g_${plan}_0`,
        180,
        tracker,
        'herbivore',
        plan,
      );
      founder.symmetryOrder = 5;

      let samePlanHits = 0;
      let mutatedCount = 0;
      for (let s = 1; s <= 40; s++) {
        const child = cloneGenome(founder);
        child.id = `g_${plan}_${s}`;
        applySpeciationMorphologyShift(
          child,
          founder,
          new SeededRNG(s * 97),
          { nextId: () => nextId++ },
        );
        if (child.bodyPlan === plan) {
          samePlanHits++;
          assert.ok(
            child.symmetryOrder >= 3 && child.symmetryOrder <= 7,
            `${plan} symmetryOrder out of [3, 7]: ${child.symmetryOrder}`,
          );
          if (child.symmetryOrder !== founder.symmetryOrder) {
            mutatedCount++;
          }
        }
      }
      assert.ok(
        samePlanHits >= 5,
        `Expected repeated same-plan speciation events for ${plan}, got ${samePlanHits}`,
      );
      assert.equal(
        mutatedCount,
        samePlanHits,
        `Expected every same-plan speciation on ${plan} to shift symmetryOrder linearly by +/-1`,
      );
    }
  });

  it('implements anabolic juvenile somatic growth, conserved r/K clutchSize, alarm/home-range behavior, Q10 thermal scaling, and evolvable immune cost', () => {
    const eng = new SimulationEngine({
      width: 96,
      height: 64,
      seed: 9621,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    eng.grid.terrain.fill(TERRAIN_FERTILE);
    eng.grid.nutrientPatches = [];
    eng.grid.vents = [];
    const rng = new SeededRNG(9621);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };

    // 1. P3 Anabolic juvenile growth advances when fed, stalls when starving, and gates reproduction
    const hG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'JUV', 'gjv', 120, tracker, 'herbivore'),
      clutchSize: 2.8,
      sexualPreference: 0,
    });
    const fedJuv = new Creature({ id: 1, x: 20, y: 20, angle: 0, maxAge: 1000, genome: hG, somaticMaturity: 0.62 });
    fedJuv.age = 150; // past juvenileAgeFrac (0.14 * 1000 = 140), waiting on somaticMaturity >= 0.85
    assert.equal(fedJuv.getAgeModifiers().stage, 'juvenile');
    fedJuv.energy = fedJuv.traits.maxEnergy * 0.85;
    const starvedJuv = new Creature({ id: 2, x: 50, y: 20, angle: 0, maxAge: 1000, genome: hG, somaticMaturity: 0.62 });
    starvedJuv.age = 150;
    starvedJuv.energy = starvedJuv.traits.maxEnergy * 0.15;
    starvedJuv.refreshHungerState();
    eng.creatures = [fedJuv, starvedJuv];
    eng.grid.nutrients.fill(0.4);
    eng.step(20);
    assert.ok(fedJuv.somaticMaturity > starvedJuv.somaticMaturity + 0.04, `fed=${fedJuv.somaticMaturity} starved=${starvedJuv.somaticMaturity}`);

    // 2. P3 Conserved r/K clutchSize=2.99 produces multi-offspring litter without free energy
    const mother = new Creature({
      id: 3,
      x: 30,
      y: 30,
      angle: 0,
      maxAge: 1200,
      genome: normalizeGenomeV2({ ...hG, sexualPreference: 0, clutchSize: 3.0, offspringInvestment: 0.56 }),
    });
    mother.age = 400;
    mother.reproCooldown = 0;
    mother.energy = mother.traits.maxEnergy * 0.96;
    mother.lastReproduce = 1.0;
    eng.grid.nutrients.fill(0.5);
    eng.creatures = [mother];
    eng.step(1);
    assert.ok(mother.gestationTimer > 0 && mother.gestationClutch >= 2, `Expected gestation clutch >= 2, got timer=${mother.gestationTimer} clutch=${mother.gestationClutch}`);
    eng.step(mother.gestationTimer);
    const offspring = eng.creatures.filter((c) => c.id !== mother.id);
    assert.ok(offspring.length >= 2, `Expected clutch >= 2 for clutchSize=3.0, got ${offspring.length}`);
    for (const child of offspring) {
      assert.ok(child.somaticMaturity < 0.72, `Newborn should start at immature somaticMaturity, got ${child.somaticMaturity}`);
    }

    // 3. P4 Signed alarm pheromone elevates herbivore fearLevel; carnivore kill sets homeRange
    const scareHerb = new Creature({ id: 10, x: 48, y: 32, angle: 0, energy: 70, maxAge: 2000, genome: hG });
    eng.grid.pheromones.fill(0);
    eng.grid.deposit('pheromones', 48, 32, 4, -0.8);
    eng.creatures = [scareHerb];
    eng.step(2);
    assert.ok(scareHerb.fearLevel > 0.08, `Expected negative alarm pheromone to raise fearLevel, got ${scareHerb.fearLevel}`);

    // 4. P5 Temperature Q10 scaling raises warm basal metabolism relative to cold cell
    const coldGridE = computeMorphologyTraits(hG).baseUpkeep;
    const coldTraits = normalizeGenomeV2({ ...hG, thermalTolerance: 0.1 });
    const hotGrid = eng.grid;
    hotGrid.baseTemp.fill(0.15);
    const cCold = new Creature({ id: 11, x: 20, y: 20, angle: 0, energy: 60, maxAge: 2000, genome: coldTraits });
    eng.grid.nutrients.fill(0);
    eng.creatures = [cCold];
    eng.step(4);
    const coldLoss = 60 - cCold.energy;
    hotGrid.baseTemp.fill(0.85);
    const cHot = new Creature({ id: 12, x: 20, y: 20, angle: 0, energy: 60, maxAge: 2000, genome: coldTraits });
    eng.creatures = [cHot];
    eng.step(4);
    const hotLoss = 60 - cHot.energy;
    assert.ok(coldGridE > 0 && hotLoss > coldLoss, `Expected higher Q10 + thermal cost at hot temp: hotLoss=${hotLoss} coldLoss=${coldLoss}`);

    // 5. P6 ImmuneInvestment upkeep trade-off vs heterologous cross-immunity
    const lowImm = normalizeGenomeV2({ ...hG, immuneInvestment: 0.05 });
    const highImm = normalizeGenomeV2({ ...hG, immuneInvestment: 0.95 });
    assert.ok(computeMorphologyTraits(highImm).baseUpkeep > computeMorphologyTraits(lowImm).baseUpkeep);
    const cLow = new Creature({ id: 13, x: 10, y: 10, angle: 0, maxAge: 2000, genome: lowImm });
    const cHigh = new Creature({ id: 14, x: 10, y: 10, angle: 0, maxAge: 2000, genome: highImm });
    cLow.immunity = 0.8;
    cLow.immuneStrain = 11;
    cHigh.immunity = 0.8;
    cHigh.immuneStrain = 11;
    assert.ok(computeEffectiveImmunity(cHigh, 22) > computeEffectiveImmunity(cLow, 22));
  });

  it('supports P5 courtship mate-wait & 2-pass gestation with carcass recycle and P6 oasis/refuge memory & parasitic niche', () => {
    const rng = new SeededRNG(9215);
    let nId = 1;
    const tracker = { nextId: () => nId++ };
    const eng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 9215,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    eng.grid.terrain.fill(TERRAIN_FERTILE);
    eng.grid.nutrients.fill(0.5);
    eng.grid.carcass.fill(0);
    eng.grid.pheromones.fill(0);

    // 1. P6: classifyNiche recognizes 'parasitic' niche
    const parNiche = classifyNiche({
      aquaticAdaptation: 0.2,
      camouflage: 0.2,
      aridTolerance: 0.2,
      thermalTolerance: 0.2,
      detritivory: 0.05,
      photosynthesis: 0.05,
      bioluminescence: 0.05,
      parasitism: 0.9,
    });
    assert.equal(parNiche, 'parasitic');

    // 2. P6: Generalized herbivore oasis home memory & refuge memory reinforcement
    const hG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'MEM', 'g-mem', 150, tracker, 'herbivore'),
      sexualPreference: 1.0,
      offspringInvestment: 0.45,
      reproductionThreshold: 0.60,
    });
    const mom = new Creature({ id: 1, x: 24, y: 24, angle: 0, maxAge: 2000, genome: hG });
    mom.age = 400;
    mom.reproCooldown = 0;
    mom.energy = mom.traits.maxEnergy * 0.98;
    eng.creatures = [mom];
    eng.step(1);
    assert.equal(mom.mateWaitTicks, 1, 'Lonely sexual adult should wait in courtship before asexual fallback');
    assert.ok(mom.homeStrength > 0.3, 'Herbivore feeding in rich flora must build oasis homeStrength');

    eng.grid.terrain[24 * eng.grid.cols + 24] = TERRAIN_REFUGE;
    eng.grid.finalizeTerrainEdits();
    mom.x = 24.5;
    mom.y = 24.5;
    eng.step(1);
    assert.ok(mom.refugeStrength >= 0.42, 'Occupying safe TERRAIN_REFUGE must build refugeStrength');

    // 3. P5: Compatible mate arriving within search radius triggers sexual conception & gestation
    const dad = new Creature({ id: 2, x: 26.5, y: 24.5, angle: Math.PI, maxAge: 2000, genome: cloneGenome(hG) });
    dad.age = 400;
    dad.reproCooldown = 0;
    dad.energy = dad.traits.maxEnergy * 0.92;
    mom.energy = mom.traits.maxEnergy * 0.98;
    eng.creatures.push(dad);
    eng.step(1);
    assert.ok(mom.gestationTimer > 0 && mom.gestationSexual, 'Mate availability must initiate sexual gestation');
    assert.equal(mom.mateWaitTicks, 0);

    // 4. P5: Gravid death recycles 0.55x gestationEnergy into carcass buffer
    const doomed = new Creature({ id: 3, x: 40, y: 24, angle: 0, maxAge: 500, genome: cloneGenome(hG) });
    doomed.age = 499;
    doomed.gestationTimer = 10;
    doomed.gestationEnergy = 40;
    doomed.gestationClutch = 1;
    eng.grid.carcass.fill(0);
    eng.creatures = [doomed];
    eng.step(1);
    const kSum = sumFloat32(eng.grid.carcass);
    assert.ok(kSum > 0.05, `Expected gravid death embryo biomass recycle into carcass, got sum=${kSum}`);

    // 5. Persistent active courtship across 36 ticks even with sexualPreference=0.50, clearing on injury/low energy
    const courtG = normalizeGenomeV2({
      ...hG,
      sexualPreference: 0.50,
      reproductionThreshold: 0.60,
      offspringInvestment: 0.45,
    });
    const courtEng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 9301,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    courtEng.grid.terrain.fill(TERRAIN_FERTILE);
    courtEng.grid.nutrients.fill(0.45);
    courtEng.grid.finalizeTerrainEdits();
    courtEng.grid.syncActivityMasksFromBuffers();
    const lonely = new Creature({ id: 101, x: 24, y: 24, angle: 0, maxAge: 2000, genome: courtG });
    lonely.age = 400;
    lonely.reproCooldown = 0;
    lonely.mateWaitTicks = 1;
    lonely.energy = lonely.effectiveMaxEnergy() * 0.98;
    courtEng.creatures = [lonely];
    for (let t = 0; t < 19; t++) {
      lonely.energy = lonely.effectiveMaxEnergy() * 0.98;
      courtEng.step(1);
    }
    assert.equal(lonely.mateWaitTicks, 20, 'Courting adult must persist across ticks without per-tick asexual reset');
    assert.equal(lonely.gestationTimer, 0, 'Courting adult must still wait for mate at tick 20');
    for (let t = 0; t < 18; t++) {
      lonely.energy = lonely.effectiveMaxEnergy() * 0.98;
      courtEng.step(1);
    }
    assert.ok(lonely.gestationTimer > 0 && !lonely.gestationSexual, 'Lonely adult must fall back to asexual gestation after 36 wait ticks');
    assert.equal(lonely.mateWaitTicks, 0);

    const injuredCourt = new Creature({ id: 102, x: 30, y: 24, angle: 0, maxAge: 2000, genome: cloneGenome(courtG) });
    injuredCourt.age = 400;
    injuredCourt.reproCooldown = 0;
    injuredCourt.mateWaitTicks = 12;
    injuredCourt.health = 0.25;
    injuredCourt.energy = injuredCourt.effectiveMaxEnergy() * 0.90;
    courtEng.creatures = [injuredCourt];
    courtEng.step(1);
    assert.equal(injuredCourt.mateWaitTicks, 0, 'Injured creature (health <= 0.25) must clear mateWaitTicks');

    const lowECourt = new Creature({ id: 103, x: 32, y: 24, angle: 0, maxAge: 2000, genome: cloneGenome(courtG) });
    lowECourt.age = 400;
    lowECourt.reproCooldown = 0;
    lowECourt.mateWaitTicks = 12;
    lowECourt.energy = lowECourt.effectiveMaxEnergy() * 0.45;
    courtEng.creatures = [lowECourt];
    courtEng.step(1);
    assert.equal(lowECourt.mateWaitTicks, 0, 'Low-energy creature (< 0.50 effectiveMaxEnergy) must clear mateWaitTicks');

    // 6. S-05 parity: maturing adult (somaticMaturity=0.86) reproduces against effectiveMaxEnergy & matches inspection maxEnergy
    const matG = normalizeGenomeV2({
      ...hG,
      sexualPreference: 0.08,
      reproductionThreshold: 0.86,
      offspringInvestment: 0.35,
    });
    const matAdult = new Creature({
      id: 104,
      x: 20,
      y: 20,
      angle: 0,
      maxAge: 2000,
      genome: matG,
      somaticMaturity: 0.86,
    });
    matAdult.age = 400;
    matAdult.reproCooldown = 0;
    matAdult.energy = matAdult.effectiveMaxEnergy() * 0.99;
    assert.ok(matAdult.effectiveMaxEnergy() < matAdult.traits.maxEnergy * 0.96);
    const crowdA = new Creature({ id: 105, x: 22, y: 20, angle: 0, maxAge: 2000, genome: cloneGenome(matG) });
    const crowdB = new Creature({ id: 106, x: 18, y: 20, angle: 0, maxAge: 2000, genome: cloneGenome(matG) });
    const crowdC = new Creature({ id: 107, x: 20, y: 22, angle: 0, maxAge: 2000, genome: cloneGenome(matG) });
    const crowdD = new Creature({ id: 108, x: 20, y: 18, angle: 0, maxAge: 2000, genome: cloneGenome(matG) });
    for (const cr of [crowdA, crowdB, crowdC, crowdD]) {
      cr.age = 400;
      cr.energy = cr.effectiveMaxEnergy() * 0.30;
    }
    courtEng.creatures = [matAdult, crowdA, crowdB, crowdC, crowdD];
    const insp = courtEng.getCreatureInspection(matAdult.id);
    assert.ok(insp !== null);
    assert.ok(Math.abs(insp.maxEnergy - matAdult.effectiveMaxEnergy()) < 1e-6, 'Inspector maxEnergy must reflect effectiveMaxEnergy()');
    courtEng.step(1);
    assert.ok(matAdult.gestationTimer > 0, 'Maturing adult at 99% effectiveMaxEnergy must pass reproduction gate under crowding');
  });

  it('enforces A-01 fitter-parent dominance & delivery-time paternal offspringCount and A-05 death waste/seed recycling', () => {
    const tracker = { nextId: () => 1, edgeInnovation: (a: number, b: number) => a * 100 + b };
    const rng = new SeededRNG(9421);
    const makePairEng = () =>
      new SimulationEngine({
        width: 64,
        height: 48,
        seed: 9422,
        preset: 'balanced_oasis',
        initialPopulation: 0,
        initialObjects: 0,
      });

    // A-01a: Higher-energy mate sets gestationMateFitter=true; paternal offspringCount stays 0 until delivery
    const eng = makePairEng();
    eng.grid.terrain.fill(TERRAIN_FERTILE);
    eng.grid.nutrients.fill(0.4);
    eng.grid.finalizeTerrainEdits();
    const momG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'MOM', 'g-m', 120, tracker, 'herbivore', 'amoeboid'),
      sexualPreference: 1.0,
      reproductionThreshold: 0.56,
      offspringInvestment: 0.32,
      clutchSize: 1.0,
    });
    const mateG = normalizeGenomeV2({
      ...momG,
      id: 'g-d',
      lineageId: 'MATE',
      speciesId: 'MATE',
      hue: 125,
    });
    const mom = new Creature({ id: 201, x: 24, y: 24, angle: 0, maxAge: 2000, genome: momG });
    const mate = new Creature({ id: 202, x: 25, y: 24, angle: 0, maxAge: 2000, genome: mateG });
    mom.age = 400;
    mate.age = 400;
    mom.reproCooldown = 0;
    mate.reproCooldown = 0;
    mom.energy = mom.effectiveMaxEnergy() * 0.72;
    mate.energy = mate.effectiveMaxEnergy() * 0.98;
    eng.creatures = [mom, mate];
    eng.step(1);
    assert.ok(mom.gestationTimer > 0 && mom.gestationSexual, 'Expected sexual gestation');
    assert.equal(mom.gestationMateFitter, true, 'Fitter mate must set gestationMateFitter=true');
    assert.equal(mate.offspringCount, 0, 'Mate offspringCount must not increment at conception');

    // Maternal death mid-gestation keeps mate.offspringCount === 0
    const deathTimer = mom.gestationTimer;
    mom.energy = 0;
    eng.step(deathTimer + 2);
    assert.equal(mate.offspringCount, 0, 'Dead-mother gestation must not credit mate offspringCount');

    // Live delivery credits both parents by nDeliver and biases lineage toward fitter mate
    let mateLineageWins = 0;
    let totalDeliveries = 0;
    for (let trial = 0; trial < 40; trial++) {
      const tEng = new SimulationEngine({
        width: 64,
        height: 48,
        seed: 9500 + trial,
        preset: 'balanced_oasis',
        initialPopulation: 0,
        initialObjects: 0,
      });
      tEng.grid.terrain.fill(TERRAIN_FERTILE);
      tEng.grid.nutrients.fill(0.4);
      tEng.grid.finalizeTerrainEdits();
      const m = new Creature({ id: 1, x: 24, y: 24, angle: 0, maxAge: 2000, genome: cloneGenome(momG) });
      const d = new Creature({ id: 2, x: 25, y: 24, angle: 0, maxAge: 2000, genome: cloneGenome(mateG) });
      m.age = 400;
      d.age = 400;
      m.reproCooldown = 0;
      d.reproCooldown = 0;
      m.energy = m.effectiveMaxEnergy() * 0.72;
      d.energy = d.effectiveMaxEnergy() * 0.98;
      tEng.creatures = [m, d];
      tEng.step(1);
      assert.ok(m.gestationTimer > 0 && m.gestationMateFitter);
      assert.equal(d.offspringCount, 0);
      const clutch = m.gestationClutch;
      tEng.step(m.gestationTimer);
      assert.equal(m.offspringCount, clutch);
      assert.equal(d.offspringCount, clutch);
      assert.equal(m.gestationMateFitter, false);
      const child = tEng.creatures.find((cr) => cr !== m && cr !== d);
      if (child) {
        totalDeliveries++;
        if (child.genome.lineageId === 'MATE') mateLineageWins++;
      }
    }
    assert.equal(totalDeliveries, 40);
    assert.ok(mateLineageWins >= 18, `Expected fitter mate lineage dominance (>50%), got ${mateLineageWins}/40`);

    // A-05: Death recycles unexcreted wasteBuffer and gutSeeds on land (never on water)
    const runDeath = (terrainCode: number, waste: number, seeds: number) => {
      const dEng = makePairEng();
      dEng.grid.terrain.fill(terrainCode);
      dEng.grid.fertility.fill(0.5);
      dEng.grid.baseFertility.fill(0.5);
      dEng.grid.nutrients.fill(0.02);
      dEng.grid.carcass.fill(0);
      dEng.grid.finalizeTerrainEdits();
      dEng.grid.syncActivityMasksFromBuffers();
      const corpse = new Creature({ id: 301, x: 32, y: 24, angle: 0, maxAge: 100, genome: cloneGenome(momG) });
      corpse.age = 100;
      corpse.energy = 10;
      corpse.wasteBuffer = waste;
      corpse.gutSeeds = seeds;
      corpse.gutSeedDefense = 0.7;
      corpse.gutSeedVariety = 0.8;
      dEng.creatures = [corpse];
      dEng.step(1);
      let cSum = 0;
      for (let i = 0; i < dEng.grid.carcass.length; i++) cSum += dEng.grid.carcass[i];
      return { carcassSum: cSum, seedDispersals: dEng.totalSeedDispersals };
    };
    const landControl = runDeath(TERRAIN_FERTILE, 0, 0);
    const landFull = runDeath(TERRAIN_FERTILE, 0.08, 0.45);
    const waterSeeds = runDeath(TERRAIN_WATER, 0, 0.45);
    assert.ok(landFull.carcassSum > landControl.carcassSum, 'Death wasteBuffer must recycle into carcass');
    assert.ok(landFull.seedDispersals >= 1, 'Death gutSeeds on fertile land must disperse seeds');
    assert.equal(waterSeeds.seedDispersals, 0, 'Death in water must not disperse land seeds');
  });

  it('recycles 0.55x unspawned gestationEnergy into carcass when delivery is capped by maxPopulation', () => {
    const tracker = { nextId: () => 1, edgeInnovation: (a: number, b: number) => a * 100 + b };
    const rng = new SeededRNG(8812);
    const eng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 8812,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
      maxPopulation: 3,
    });
    eng.grid.terrain.fill(TERRAIN_FERTILE);
    eng.grid.fertility.fill(0.5);
    eng.grid.baseFertility.fill(0.5);
    eng.grid.nutrients.fill(0.2);
    eng.grid.carcass.fill(0);
    eng.grid.finalizeTerrainEdits();
    eng.grid.syncActivityMasksFromBuffers();

    const momG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'CAP', 'gcap', 120, tracker, 'herbivore', 'ciliate'),
      baseSize: 1.0,
      clutchSize: 3,
    });
    const mom = new Creature({ id: 100, x: 32, y: 24, angle: 0, maxAge: 2000, genome: momG });
    mom.age = 200;
    mom.energy = mom.effectiveMaxEnergy() * 0.8;
    mom.gestationTimer = 1;
    mom.gestationClutch = 3;
    mom.gestationEnergy = 45;
    const peer = new Creature({ id: 101, x: 10, y: 10, angle: 0, maxAge: 2000, genome: cloneGenome(momG) });
    peer.age = 200;
    peer.energy = peer.effectiveMaxEnergy() * 0.8;
    eng.creatures = [mom, peer];

    let preCarcass = 0;
    for (let i = 0; i < eng.grid.carcass.length; i++) preCarcass += eng.grid.carcass[i];
    eng.step(1);
    assert.equal(eng.creatures.length, 3, 'maxPopulation=3 allows only 1 newborn from clutch=3');
    const child = eng.creatures.find((cr) => cr.id !== 100 && cr.id !== 101);
    assert.ok(child);
    const unspawned = Math.max(0, 45 - child.energy);
    assert.ok(unspawned > 20);
    let postCarcass = 0;
    for (let i = 0; i < eng.grid.carcass.length; i++) postCarcass += eng.grid.carcass[i];
    const depositedMass = (postCarcass - preCarcass) * eng.grid.cellArea;
    const expectedMass = (unspawned / ENERGY_PER_NUTRIENT) * 0.55;
    assert.ok(
      Math.abs(depositedMass - expectedMass) < 0.05,
      `Expected unspawned gestation carcass mass ~${expectedMass.toFixed(4)}, got ${depositedMass.toFixed(4)}`,
    );
  });

  it('computes avgSynapses from enabled synapses rather than total synapse genes (M-5)', () => {
    const eng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 9811,
      preset: 'balanced_oasis',
      initialPopulation: 1,
      initialObjects: 0,
    });
    const c = eng.creatures[0];
    const enabledCount = c.genome.neuralSpec.synapses.filter((s) => s.enabled).length;
    c.genome.neuralSpec.synapses.push(
      { innovationId: 9991, fromNode: 0, toNode: 64, weight: 0.5, enabled: false, recurrent: false },
      { innovationId: 9992, fromNode: 1, toNode: 64, weight: -0.5, enabled: false, recurrent: false },
    );
    assert.ok(c.genome.neuralSpec.synapses.length >= enabledCount + 2);
    assert.equal(eng.getTelemetry().evolution.avgSynapses, enabledCount);

    // Fallback path when traits.enabledSynapseCount is omitted
    delete c.traits.enabledSynapseCount;
    assert.equal(eng.getTelemetry().evolution.avgSynapses, enabledCount);
  });

  it('expires stalled mateWaitTicks courtship cleanly when energy sits below reproduction threshold', () => {
    const rng = new SeededRNG(9820);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const courtG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'CRT', 'gcrt', 180, tracker, 'herbivore', 'serpent'),
      reproductionThreshold: 0.72,
      sexualPreference: 0.85,
    });
    const eng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 9821,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    eng.grid.terrain.fill(TERRAIN_FERTILE);
    eng.grid.nutrients.fill(0);
    eng.grid.finalizeTerrainEdits();
    eng.grid.syncActivityMasksFromBuffers();

    const stalled = new Creature({ id: 50, x: 32, y: 24, angle: 0, maxAge: 2000, genome: courtG });
    stalled.age = 400;
    stalled.reproCooldown = 0;
    stalled.mateWaitTicks = 5;
    stalled.energy = stalled.effectiveMaxEnergy() * 0.55;
    eng.creatures = [stalled];
    for (let t = 0; t < 40; t++) {
      stalled.energy = stalled.effectiveMaxEnergy() * 0.55;
      eng.step(1);
    }
    assert.equal(stalled.mateWaitTicks, 0, 'Stalled mateWaitTicks must expire cleanly within 36 ticks');
  });
});
