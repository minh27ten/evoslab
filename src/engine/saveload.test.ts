import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Creature, validateGenomeSnapshot } from './Creature.ts';
import { cloneGenome, createStarterGenome, normalizeGenomeV2 } from './Genome.ts';
import { FIRST_HIDDEN_ID, FIRST_MOTOR_ID, MOTOR_COUNT, SENSOR_COUNT } from './NeuralNet.ts';
import { SeededRNG } from './prng.ts';
import { MAX_SNAPSHOT_OBJECTS, SimulationEngine } from './SimulationEngine.ts';
import { TERRAIN_FERTILE, TERRAIN_ROCK } from './Terrain.ts';
import type { WorldSnapshotV2 } from './types.ts';
import {
  decodeSnapshotBinary,
  decodeSnapshotJSON,
  encodeSnapshotBinary,
  encodeSnapshotJSON,
  isBinarySnapshot,
} from './SnapshotCodec.ts';

describe('Stage 4 — Organism Inspector, History Ring Buffer & JSON/Binary Save-Load', () => {
  it('records monotonic bounded ecology history samples across simulation ticks', { timeout: 120000 }, () => {
    const engine = new SimulationEngine({ seed: 1010, preset: 'balanced_oasis' });
    assert.equal(engine.history.length, 1);
    assert.equal(engine.history[0].tick, 0);

    engine.step(3750);
    assert.equal(engine.history.length, 240);
    for (let i = 1; i < engine.history.length; i++) {
      assert.ok(engine.history[i].tick > engine.history[i - 1].tick);
    }
    const tel = engine.getTelemetry();
    assert.equal(tel.seed, 1010);
    assert.equal(tel.history.length, 240);
  });

  it('picks creatures, computes live neural/morphology inspection, and tracks lineage parentIds', () => {
    const engine = new SimulationEngine({
      seed: 2020,
      preset: 'balanced_oasis',
      initialPopulation: 60,
    });
    engine.step(260);

    const target = engine.findFittestCreature();
    assert.ok(target);

    const picked = engine.findCreatureAt(target.x + 0.1, target.y - 0.1);
    assert.ok(picked);
    assert.equal(picked.id, target.id);

    const inspection = engine.getCreatureInspection(target.id);
    assert.ok(inspection);

    assert.equal(inspection.alive, true);
    assert.equal(inspection.neurons.length, target.genome.neuralSpec.neurons.length);
    assert.ok(inspection.lineageAliveCount >= 1);

    for (const n of inspection.neurons) {
      const idx = target.brain.idToIndex.get(n.id);
      assert.notEqual(idx, undefined);
      if (idx !== undefined) {
        assert.ok(Math.abs(n.value - target.brain.activations[idx]) < 5e-7);
      }
    }

    const offspring = engine.creatures.find((c) => c.parentIds.length > 0);
    assert.ok(offspring);
  });

  it('performs lossless JSON Save -> Reset -> Load round-trip preserving Inspector selection and future ticks', () => {
    const engine = new SimulationEngine({
      seed: 4444,
      preset: 'balanced_oasis',
      initialPopulation: 65,
      initialObjects: 12,
    });
    const reference = new SimulationEngine({
      seed: 4444,
      preset: 'balanced_oasis',
      initialPopulation: 65,
      initialObjects: 12,
    });

    engine.step(220);
    reference.step(220);

    const fittest = engine.findFittestCreature();
    assert.ok(fittest);
    const selId = fittest.id;
    const preSaveInspection = engine.getCreatureInspection(selId)!;

    const jsonText = encodeSnapshotJSON(engine.serialize({ selectedCreatureId: selId }));

    engine.reset(999, 'thermal_vents');
    assert.equal(engine.tick, 0);
    assert.equal(engine.config.preset, 'thermal_vents');

    const decoded = decodeSnapshotJSON(jsonText);
    engine.deserialize(decoded);

    assert.equal(decoded.uiMeta?.selectedCreatureId, selId);
    assert.equal(engine.tick, reference.tick);
    assert.equal(engine.config.preset, 'balanced_oasis');
    assert.equal(engine.creatures.length, reference.creatures.length);
    assert.equal(engine.rigidObjects.length, reference.rigidObjects.length);
    assert.deepEqual(engine.history, reference.history);
    assert.equal(engine.grid.nutrients.length, reference.grid.nutrients.length);
    for (let i = 0; i < engine.grid.nutrients.length; i++) {
      assert.equal(engine.grid.nutrients[i], reference.grid.nutrients[i]);
    }

    const postLoadInspection = engine.getCreatureInspection(selId)!;
    assert.equal(postLoadInspection.id, preSaveInspection.id);
    assert.equal(postLoadInspection.energy, preSaveInspection.energy);
    assert.deepEqual(postLoadInspection.parentIds, preSaveInspection.parentIds);
    assert.deepEqual(postLoadInspection.neurons, preSaveInspection.neurons);

    engine.step(25);
    reference.step(25);
    assert.equal(engine.creatures.length, reference.creatures.length);
    assert.equal(engine.totalBirths, reference.totalBirths);
    for (let i = 0; i < reference.creatures.length; i++) {
      assert.equal(engine.creatures[i].x, reference.creatures[i].x);
      assert.equal(engine.creatures[i].y, reference.creatures[i].y);
      assert.equal(engine.creatures[i].energy, reference.creatures[i].energy);
    }
  });

  it('encodes EVOS binary snapshots safely across arbitrary byte offsets and rejects legacy EVOV headers', () => {
    const engine = new SimulationEngine({
      seed: 5555,
      preset: 'lenia_blooms',
      initialPopulation: 55,
      initialObjects: 10,
    });
    engine.step(180);

    const snapshot = engine.serialize({ selectedCreatureId: engine.creatures[0].id });
    const jsonText = encodeSnapshotJSON(snapshot);
    const binBytes = encodeSnapshotBinary(snapshot);

    assert.equal(isBinarySnapshot(binBytes), true);
    assert.equal(String.fromCharCode(binBytes[0], binBytes[1], binBytes[2], binBytes[3]), 'EVOS');
    assert.ok(binBytes.byteLength < jsonText.length);

    // Place binary snapshot at odd offset +3 inside larger ArrayBuffer
    const padded = new Uint8Array(binBytes.byteLength + 7);
    padded.set(binBytes, 3);
    const unalignedSlice = padded.subarray(3, 3 + binBytes.byteLength);

    const decoded = decodeSnapshotBinary(unalignedSlice);
    const restored = new SimulationEngine({ seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
    restored.deserialize(decoded);

    assert.equal(restored.tick, engine.tick);
    assert.equal(restored.creatures.length, engine.creatures.length);
    assert.equal(restored.rigidObjects.length, engine.rigidObjects.length);
    assert.equal(decoded.uiMeta?.selectedCreatureId, engine.creatures[0].id);
    assert.equal(restored.grid.terrain.length, engine.grid.terrain.length);
    for (let i = 0; i < engine.grid.terrain.length; i++) {
      assert.equal(restored.grid.terrain[i], engine.grid.terrain[i]);
      assert.equal(restored.grid.carcass[i], engine.grid.carcass[i]);
    }

    // Legacy EVOV header is rejected now that only EVOS v2 is supported
    const legacyBytes = new Uint8Array(binBytes);
    legacyBytes[0] = 0x45; // E
    legacyBytes[1] = 0x56; // V
    legacyBytes[2] = 0x4f; // O
    legacyBytes[3] = 0x56; // V
    assert.equal(isBinarySnapshot(legacyBytes), false);
    assert.throws(() => decodeSnapshotBinary(legacyBytes), /EVOS/);

    engine.step(25);
    restored.step(25);
    assert.equal(restored.creatures.length, engine.creatures.length);
    for (let i = 0; i < engine.grid.nutrients.length; i++) {
      assert.equal(restored.grid.nutrients[i], engine.grid.nutrients[i]);
    }
  });

  it('rejects malformed JSON and corrupted binary headers with clear errors', () => {
    assert.throws(() => decodeSnapshotJSON('{bad-json'));
    assert.throws(() => decodeSnapshotJSON('[]'), /object/i);
    assert.throws(() => decodeSnapshotJSON('{"version": 99}'));
    assert.equal(isBinarySnapshot(new Uint8Array([1, 2, 3, 4])), false);
    assert.throws(() => decodeSnapshotBinary(new Uint8Array(32)), /magic/i);

    const engine = new SimulationEngine({
      seed: 6161,
      preset: 'balanced_oasis',
      initialPopulation: 16,
      initialObjects: 4,
    });
    const baseSnap = engine.serialize();
    const baseJson = JSON.parse(encodeSnapshotJSON(baseSnap)) as Record<string, unknown>;

    // Invalid preset / boundary / buffers
    assert.throws(() =>
      decodeSnapshotJSON(
        JSON.stringify({
          ...baseJson,
          config: { ...(baseJson.config as object), preset: 'invalid_biome' },
        }),
      ),
    );
    assert.throws(() =>
      decodeSnapshotJSON(
        JSON.stringify({
          ...baseJson,
          buffers: {
            ...(baseJson.buffers as Record<string, unknown[]>),
            nutrients: [0.1, null],
          },
        }),
      ),
    );

    // Binary security checks: int32-overflow headerLen, cellCount mismatch, bad header JSON, NaN payload
    const validBin = encodeSnapshotBinary(baseSnap);

    const overflowHeader = new Uint8Array(validBin);
    new DataView(overflowHeader.buffer).setUint32(8, 0x7ffffff0, true);
    assert.throws(() => decodeSnapshotBinary(overflowHeader), /header length/i);

    const oversizedCells = new Uint8Array(validBin);
    new DataView(oversizedCells.buffer).setUint32(12, 999999999, true);
    assert.throws(() => decodeSnapshotBinary(oversizedCells), /cell count/i);

    const view = new DataView(validBin.buffer, validBin.byteOffset, validBin.byteLength);
    const headerLen = view.getUint32(8, true);
    const cellCount = view.getUint32(12, true);
    const alignedOffset = Math.ceil((16 + headerLen) / 4) * 4;

    const corruptJsonBin = new Uint8Array(validBin);
    corruptJsonBin[16] = 0x78; // corrupt '{' -> 'x'
    assert.throws(() => decodeSnapshotBinary(corruptJsonBin), /header JSON/i);

    const nanPayloadBin = new Uint8Array(validBin);
    new DataView(nanPayloadBin.buffer).setFloat32(alignedOffset + (cellCount > 0 ? 0 : 0), Number.NaN, true);
    assert.throws(() => decodeSnapshotBinary(nanPayloadBin), /non-finite float/i);
  });

  it('keeps deserialize atomic on error, clears active Meta rule hooks, and clamps speed', () => {
    const engine = new SimulationEngine({
      seed: 7171,
      preset: 'balanced_oasis',
      initialPopulation: 24,
      initialObjects: 4,
    });
    engine.setEcologyRuleHook(() => ({ energyDrainMultiplier: 3.5 }));
    engine.step(20);

    const liveTick = engine.tick;
    const livePop = engine.creatures.length;
    const liveNutrient0 = engine.grid.nutrients[0];

    // Corrupt snapshot triggers mid-load throw inside Creature.fromSnapshot -> live engine must stay intact
    const brokenSnap = engine.serialize();
    (brokenSnap.creatures as unknown[]) = [{ id: 1, badCreature: true }];
    assert.throws(() => engine.deserialize(brokenSnap));

    assert.equal(engine.tick, liveTick);
    assert.equal(engine.creatures.length, livePop);
    assert.equal(engine.grid.nutrients[0], liveNutrient0);
    assert.equal(engine.config.preset, 'balanced_oasis');

    // Clean deserialize from another preset clears leaked rule hook & clamps speed
    const targetEngine = new SimulationEngine({
      seed: 8181,
      preset: 'thermal_vents',
      initialPopulation: 20,
      initialObjects: 4,
    });
    targetEngine.step(10);
    const cleanSnap = targetEngine.serialize();
    cleanSnap.speed = 99;

    engine.deserialize(cleanSnap);
    assert.equal(engine.config.preset, 'thermal_vents');
    assert.equal(engine.speed, 20);
    assert.equal(engine.activeEnergyDrainMultiplier, 1.0);
    assert.equal(engine.activeRulePatch, null);
    assert.equal(engine.lastRuleError, null);
    engine.step(5);
    assert.equal(engine.activeEnergyDrainMultiplier, 1.0);
  });

  it('validates Creature.fromSnapshot structural bounds and enforces snapshot array limits atomically', () => {
    const engine = new SimulationEngine({
      seed: 9191,
      preset: 'balanced_oasis',
      initialPopulation: 10,
      initialObjects: 4,
    });
    const baseSnap = engine.serialize();
    assert.ok(baseSnap.creatures);
    assert.ok(baseSnap.rigidObjects);
    const validCreature = baseSnap.creatures[0];
    const validRigidObj = baseSnap.rigidObjects[0];
    assert.ok(validCreature);
    assert.ok(validRigidObj);

    // Missing required motor neurons rejected cleanly
    const noMotors = structuredClone(validCreature);
    noMotors.genome.neuralSpec.neurons = noMotors.genome.neuralSpec.neurons.filter(
      (n) => n.kind !== 'motor',
    );
    assert.throws(() => Creature.fromSnapshot(noMotors), /motor/i);

    // Invalid maxAge / non-finite coord rejected
    const badMaxAge = structuredClone(validCreature);
    badMaxAge.maxAge = 0;
    assert.throws(() => Creature.fromSnapshot(badMaxAge));

    const nanCoord = structuredClone(validCreature);
    nanCoord.x = Number.NaN;
    assert.throws(() => Creature.fromSnapshot(nanCoord));

    // Oversized segments array rejected
    const bloatedSegs = structuredClone(validCreature);
    bloatedSegs.genome.segments = new Array(80).fill(validCreature.genome.segments[0]);
    assert.throws(() => Creature.fromSnapshot(bloatedSegs), /segments/i);

    // Clamps runtime signal/carcass/damage fields safely
    const clampedSnap = structuredClone(validCreature);
    clampedSnap.carcassConsumedRatio = 4.2;
    clampedSnap.signalStrength = -2;
    (clampedSnap as unknown as { activeSignal: number }).activeSignal = 99;
    (clampedSnap as unknown as { lastDamageSource: string }).lastDamageSource = 'bogus';
    const restoredC = Creature.fromSnapshot(clampedSnap);
    assert.equal(restoredC.carcassConsumedRatio, 1);
    assert.equal(restoredC.signalStrength, 0);
    assert.equal(restoredC.activeSignal, 0);
    assert.equal(restoredC.lastDamageSource, 'none');

    // SimulationEngine.deserialize rejects oversized rigidObjects without mutating live world
    const tooManyObjects = engine.serialize();
    tooManyObjects.rigidObjects = new Array(300).fill(validRigidObj);
    const liveTick = engine.tick;
    assert.throws(() => engine.deserialize(tooManyObjects), /rigidObjects/i);
    assert.equal(engine.tick, liveTick);
  });

  it('loads and advances all 3 official samples/ snapshots cleanly without NaN', () => {
    const samplesDir = path.resolve(import.meta.dirname, '../../samples');
    const files = [
      { name: 'balanced-oasis-thriving.evoslab.json', format: 'json' as const },
      { name: 'lenia-blooms-toroidal.evoslab.bin', format: 'bin' as const },
      { name: 'thermal-vents-abyss.evoslab.bin', format: 'bin' as const },
    ];

    const engine = new SimulationEngine({ seed: 1, preset: 'balanced_oasis' });
    for (const entry of files) {
      const fullPath = path.join(samplesDir, entry.name);
      const snap =
        entry.format === 'json'
          ? decodeSnapshotJSON(fs.readFileSync(fullPath, 'utf8'))
          : decodeSnapshotBinary(new Uint8Array(fs.readFileSync(fullPath)));

      assert.ok(snap.tick >= 450, `${entry.name} tick=${snap.tick}`);
      assert.ok((snap.creatures?.length ?? 0) >= 20, `${entry.name} pop`);
      assert.ok((snap.evolutionCounters?.maxGeneration ?? 0) >= 2, `${entry.name} maxGen`);
      assert.ok(snap.uiMeta?.selectedCreatureId != null, `${entry.name} selectedCreatureId`);

      engine.deserialize(snap);
      assert.equal(engine.tick, snap.tick);
      assert.ok(
        engine.creatures.some((c) => c.id === snap.uiMeta?.selectedCreatureId),
        `${entry.name} selected creature present`,
      );

      engine.step(10);
      assert.equal(engine.tick, snap.tick + 10);
      const stats = engine.grid.computeStats();
      assert.equal(Number.isFinite(stats.meanNutrients), true);
      assert.equal(Number.isFinite(stats.spatialEntropy), true);
    }
  });

  it('rejects duplicate motor IDs, validates founders/elites/history atomically, strips __proto__, and advances nextIds', () => {
    const engine = new SimulationEngine({
      width: 48,
      height: 48,
      seed: 4545,
      preset: 'balanced_oasis',
      initialPopulation: 12,
      initialObjects: 4,
    });
    engine.step(30);
    const liveTick = engine.tick;
    const baseSnap = engine.serialize();
    const validCreature = baseSnap.creatures![0];

    // 1. Reject duplicate motor neuron IDs that fail unique motor count
    const dupMotors = structuredClone(validCreature);
    dupMotors.genome.neuralSpec.neurons = dupMotors.genome.neuralSpec.neurons.map((n) =>
      n.kind === 'motor' ? { ...n, id: 14 } : n,
    );
    assert.throws(() => Creature.fromSnapshot(dupMotors), /motor/i);

    // 2. Reject invalid speciesFounders / eliteArchive / history atomically without mutating live engine
    const badFounderSnap = structuredClone(baseSnap);
    (badFounderSnap.speciesFounders as Record<string, unknown>) = { badKey: { broken: true } };
    assert.throws(() => engine.deserialize(badFounderSnap));
    assert.equal(engine.tick, liveTick);

    const badEliteSnap = structuredClone(baseSnap);
    (badEliteSnap.eliteArchive as unknown[]) = [{ fitness: Number.NaN, dietKind: 'herbivore', recordedTick: 1, genome: {} }];
    assert.throws(() => engine.deserialize(badEliteSnap));
    assert.equal(engine.tick, liveTick);

    const badHistorySnap = structuredClone(baseSnap);
    (badHistorySnap.history as unknown[]) = ['not-an-object'];
    assert.throws(() => engine.deserialize(badHistorySnap));
    assert.equal(engine.tick, liveTick);

    // 3. Strip __proto__ founder keys, clamp engineOptions & counters, and advance nextIds past max loaded IDs
    const sanitizedSnap = JSON.parse(JSON.stringify(baseSnap)) as WorldSnapshotV2;
    sanitizedSnap.speciesFounders = JSON.parse(
      `{"__proto__": ${JSON.stringify(validCreature.genome)}, "H1": ${JSON.stringify(validCreature.genome)}}`,
    ) as Record<string, typeof validCreature.genome>;
    sanitizedSnap.nextCreatureId = 1;
    sanitizedSnap.nextObjectId = 1;
    sanitizedSnap.nextInnovationId = 1;
    sanitizedSnap.engineOptions = {
      maxPopulation: -10,
      minPopulation: 99999,
      enableAntiExtinction: true,
    };
    sanitizedSnap.evolutionCounters = {
      totalBirths: Number.NaN,
      asexualBirths: -5,
      sexualBirths: 2,
      totalDeaths: 1,
      maxGeneration: 0,
      nextSpeciesSeq: 0,
    };

    engine.deserialize(sanitizedSnap);
    const reserialized = engine.serialize();
    assert.equal(Object.prototype.hasOwnProperty.call(reserialized.speciesFounders ?? {}, '__proto__'), false);
    assert.equal(engine.maxPopulation, 1);
    assert.equal(engine.minPopulation, 1);
    assert.equal(engine.totalBirths, 0);
    assert.equal(engine.asexualBirths, 0);
    assert.equal(engine.sexualBirths, 2);
    const maxLoadedCid = Math.max(...engine.creatures.map((c) => c.id));
    const maxLoadedOid = Math.max(...engine.rigidObjects.map((o) => o.id));
    assert.ok(reserialized.nextCreatureId! > maxLoadedCid);
    assert.ok(reserialized.nextObjectId! > maxLoadedOid);
    assert.ok((reserialized.evolutionCounters?.nextSpeciesSeq ?? 0) >= 1);
  });

  it('rejects <28x7 legacy neural snapshots and round-trips v2 morphology/migration telemetry', () => {
    // 1. Legacy 14/6 Schema v2 creature neuralSpec is cleanly rejected
    const eng = new SimulationEngine({
      width: 48,
      height: 48,
      seed: 6061,
      preset: 'balanced_oasis',
      initialPopulation: 4,
      initialObjects: 2,
    });
    const baseSnap = eng.serialize();
    const legacyNeurons = [
      ...Array.from({ length: 14 }, (_, i) => ({ id: i, kind: 'sensor' as const, activation: 'tanh' as const, bias: 0 })),
      ...Array.from({ length: 6 }, (_, m) => ({ id: 14 + m, kind: 'motor' as const, activation: 'sigmoid' as const, bias: 0 })),
      { id: 20, kind: 'hidden' as const, activation: 'tanh' as const, bias: 0.1 },
    ];
    const legacyCreature = structuredClone(baseSnap.creatures![0]);
    legacyCreature.genome.neuralSpec = {
      neurons: legacyNeurons,
      synapses: [
        { innovationId: 1, fromNode: 0, toNode: 20, weight: 1.5, enabled: true, recurrent: false },
        { innovationId: 2, fromNode: 20, toNode: 14, weight: 1.2, enabled: true, recurrent: false },
      ],
      nextNodeId: 21,
    };
    baseSnap.creatures = [legacyCreature];

    const restored = new SimulationEngine({ seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
    assert.throws(() => restored.deserialize(baseSnap), /sensor|motor/i);

    // 2. Round-trip v2 snapshot preserving 6 ecological genes and fear/dietSwitch/trophic/migration state
    const fullEng = new SimulationEngine({ seed: 202612, preset: 'balanced_oasis', initialPopulation: 24 });
    fullEng.creatures[0].migrationTimer = 42;
    fullEng.creatures[0].migrationAngle = 1.25;
    fullEng.creatures[0].localStress = 0.61;
    fullEng.creatures[0].fearLevel = 0.48;
    fullEng.creatures[0].dietSwitch = 0.72;
    fullEng.creatures[0].realizedTrophicLevel = 3.6;
    fullEng.creatures[0].migrationReason = 'predator';
    fullEng.totalMigrations = 7;
    fullEng.packKillCount = 3;
    fullEng.step(40);
    const evBefore = fullEng.computeEvolutionStats();
    assert.ok(evBefore.bodyPlanCount >= 1 && evBefore.bodyPlanCount <= 20, `Expected 1..20 body plans, got ${evBefore.bodyPlanCount}`);
    assert.ok(evBefore.avgNeuralDepth >= 1);

    const target = fullEng.creatures[0];
    const inspectBefore = fullEng.getCreatureInspection(target.id)!;
    const roundTripBin = decodeSnapshotBinary(encodeSnapshotBinary(fullEng.serialize({ selectedCreatureId: target.id })));
    const fullRestored = new SimulationEngine({ seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
    fullRestored.deserialize(roundTripBin);
    const inspectAfter = fullRestored.getCreatureInspection(target.id)!;
    assert.equal(inspectAfter.bodyPlan, inspectBefore.bodyPlan);
    assert.equal(inspectAfter.locomotionMode, inspectBefore.locomotionMode);
    assert.equal(inspectAfter.neuralDepth, inspectBefore.neuralDepth);
    assert.equal(inspectAfter.memoryNeuronCount, inspectBefore.memoryNeuronCount);
    assert.equal(inspectAfter.lastBurst, inspectBefore.lastBurst);
    assert.equal(inspectAfter.migrationTimer, inspectBefore.migrationTimer);
    assert.equal(inspectAfter.migrationAngle, inspectBefore.migrationAngle);
    assert.equal(inspectAfter.localStress, inspectBefore.localStress);
    assert.equal(inspectAfter.fearLevel, inspectBefore.fearLevel);
    assert.equal(inspectAfter.dietSwitch, inspectBefore.dietSwitch);
    assert.equal(inspectAfter.trophicLevel, inspectBefore.trophicLevel);
    assert.equal(inspectAfter.migrationReason, inspectBefore.migrationReason);
    assert.equal(inspectAfter.genome.gutLength, inspectBefore.genome.gutLength);
    assert.equal(inspectAfter.genome.dentition, inspectBefore.genome.dentition);
    assert.equal(inspectAfter.genome.eyePlacement, inspectBefore.genome.eyePlacement);
    assert.equal(fullRestored.totalMigrations, fullEng.totalMigrations);
    assert.equal(fullRestored.packKillCount, fullEng.packKillCount);
    assert.deepEqual(inspectAfter.neurons, inspectBefore.neurons);

    // Retired boundary='walled' snapshots are rejected at codec decode and engine deserialize
    const walledSnap = structuredClone(roundTripBin) as unknown as {
      config: { boundary: string };
    };
    walledSnap.config.boundary = 'walled';
    assert.throws(() => decodeSnapshotJSON(JSON.stringify(walledSnap)), /boundary/i);
    assert.throws(() => decodeSnapshotBinary(encodeSnapshotBinary(walledSnap as unknown as WorldSnapshotV2)), /boundary/i);
    const walledRestored = new SimulationEngine({ seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
    assert.throws(() => walledRestored.deserialize(walledSnap as unknown as WorldSnapshotV2), /boundary/i);
  });

  it('enforces MAX_SNAPSHOT_OBJECTS cap on spawnRigidObjectAt and rejects non-finite or negative internalTime', () => {
    const engine = new SimulationEngine({
      width: 640,
      height: 400,
      seed: 1212,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engine.grid.terrain.fill(TERRAIN_FERTILE);
    for (let i = 0; i < MAX_SNAPSHOT_OBJECTS; i++) {
      const placed = engine.spawnRigidObjectAt(12 + (i % 32) * 19, 12 + Math.floor(i / 32) * 45);
      assert.ok(placed, `Expected object #${i + 1} to place cleanly`);
    }
    assert.equal(engine.rigidObjects.length, MAX_SNAPSHOT_OBJECTS);
    assert.equal(engine.spawnRigidObjectAt(320, 200), null);

    const decodedBin = decodeSnapshotBinary(
      encodeSnapshotBinary(engine.serialize(undefined, { typedBuffers: true })),
    );
    engine.deserialize(decodedBin);
    assert.equal(engine.rigidObjects.length, MAX_SNAPSHOT_OBJECTS);

    const jsonHeaderBadTime = JSON.parse(encodeSnapshotJSON(engine.serialize())) as Record<string, unknown>;
    jsonHeaderBadTime.internalTime = -10;
    assert.throws(() => decodeSnapshotJSON(JSON.stringify(jsonHeaderBadTime)), /internalTime/i);
  });

  it('scales initialPopulation cleanly for small legacy snapshots, restores default dimensions on reset, and handles typed binary buffers', () => {
    const engine = new SimulationEngine({
      seed: 2323,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    assert.equal(engine.grid.width, 1920);
    assert.equal(engine.grid.height, 1200);
    assert.equal(engine.grid.cellScale, 4);
    const defaultMaxPop = engine.maxPopulation;

    const legacySmall = new SimulationEngine({
      width: 320,
      height: 200,
      seed: 3434,
      preset: 'lenia_blooms',
      initialPopulation: 16,
      initialObjects: 4,
    });
    const smallTypedSnap = legacySmall.serialize(
      { selectedCreatureId: legacySmall.creatures[0].id },
      { typedBuffers: true },
    );
    assert.equal(smallTypedSnap.buffers.nutrients instanceof Float32Array, true);
    assert.equal(smallTypedSnap.buffers.terrain instanceof Uint8Array, true);

    // JSON encoding of typed-buffer snapshot converts typed arrays into plain JSON arrays
    const jsonParsed = JSON.parse(encodeSnapshotJSON(smallTypedSnap)) as { buffers: { nutrients: unknown } };
    assert.equal(Array.isArray(jsonParsed.buffers.nutrients), true);

    const binDecoded = decodeSnapshotBinary(encodeSnapshotBinary(smallTypedSnap));
    assert.equal(binDecoded.buffers.nutrients instanceof Float32Array, true);
    assert.equal(binDecoded.version === 2 && binDecoded.buffers.terrain instanceof Uint8Array, true);

    engine.deserialize(binDecoded);
    assert.equal(engine.grid.width, 320);
    assert.equal(engine.grid.height, 200);
    assert.ok(engine.initialPopulation <= engine.maxPopulation);

    // Subsequent reset must restore constructor's default 1920x1200 continental arena and population scale
    engine.reset();
    assert.equal(engine.grid.width, 1920);
    assert.equal(engine.grid.height, 1200);
    assert.equal(engine.grid.cellScale, 4);
    assert.equal(engine.maxPopulation, defaultMaxPop);
  });

  it('preserves 28x7 neural hidden activations in topological DAG order and tolerates duplicate sanitized IDs', () => {
    const eng = new SimulationEngine({
      width: 48,
      height: 48,
      seed: 4546,
      preset: 'balanced_oasis',
      initialPopulation: 2,
      initialObjects: 0,
    });
    const snap = eng.serialize();
    const cSnap = structuredClone(snap.creatures![0]);
    const h0 = FIRST_HIDDEN_ID;
    const h1 = FIRST_HIDDEN_ID + 1;
    const rawNeural = {
      neurons: [
        ...Array.from({ length: SENSOR_COUNT }, (_, i) => ({ id: i, kind: 'sensor' as const, activation: 'tanh' as const, bias: 0 })),
        ...Array.from({ length: MOTOR_COUNT }, (_, m) => ({ id: FIRST_MOTOR_ID + m, kind: 'motor' as const, activation: 'sigmoid' as const, bias: 0 })),
        { id: h0, kind: 'hidden' as const, activation: 'tanh' as const, bias: 99 },
        { id: h1, kind: 'hidden' as const, activation: 'tanh' as const, bias: -99 },
        { id: h1, kind: 'hidden' as const, activation: 'tanh' as const, bias: 0 },
      ],
      // Topological order for 0 -> h1 -> h0 -> FIRST_MOTOR_ID places node h1 before node h0
      synapses: [
        { innovationId: 1, fromNode: 0, toNode: h1, weight: 1.0, enabled: true, recurrent: false },
        { innovationId: 2, fromNode: h1, toNode: h0, weight: 1.0, enabled: true, recurrent: false },
        { innovationId: 3, fromNode: h0, toNode: FIRST_MOTOR_ID, weight: 1.0, enabled: true, recurrent: false },
      ],
      nextNodeId: h1 + 1,
    };
    cSnap.genome.neuralSpec = rawNeural;
    // SENSOR_COUNT sensors + [hidden h1, hidden h0] + MOTOR_COUNT motors
    cSnap.activations = [
      ...new Array<number>(SENSOR_COUNT).fill(0),
      0.73,
      -0.41,
      ...new Array<number>(MOTOR_COUNT).fill(0.2),
    ];
    snap.creatures = [cSnap];

    const restored = new SimulationEngine({ seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
    restored.deserialize(snap);
    const rc = restored.creatures[0];
    const idx0 = rc.brain.idToIndex.get(h0)!;
    const idx1 = rc.brain.idToIndex.get(h1)!;
    assert.ok(Math.abs(rc.brain.activations[idx1] - 0.73) < 1e-5);
    assert.ok(Math.abs(rc.brain.activations[idx0] - -0.41) < 1e-5);
  });

  it('rejects binary header version mismatch, validates deserialize dims/bounds, recovers nextSpeciesSeq, guards setSpeed(NaN), and caps default pop counts', () => {
    const eng = new SimulationEngine({ width: 64, height: 48, seed: 4411, preset: 'balanced_oasis', initialPopulation: 3 });
    const snap = eng.serialize(undefined, { typedBuffers: true });
    const bin = encodeSnapshotBinary(snap);

    // Mutate header `"version":2` -> `"version":9` keeping byte length identical
    const binCopy = new Uint8Array(bin);
    const view = new DataView(binCopy.buffer, binCopy.byteOffset, binCopy.byteLength);
    const headerLen = view.getUint32(8, true);
    const headerSlice = binCopy.subarray(16, 16 + headerLen);
    const headerJson = new TextDecoder().decode(headerSlice).replace('"version":2', '"version":9');
    new TextEncoder().encodeInto(headerJson, headerSlice);
    assert.throws(() => decodeSnapshotBinary(binCopy), /version/i);

    // Invalid dimensions throw
    const badDims = eng.serialize();
    badDims.config = { ...badDims.config, width: 0, height: 99999 };
    assert.throws(() => eng.deserialize(badDims), /dimension|size|width|height/i);

    // Out-of-bounds toroidal creatures wrap cleanly, and `.s99` species suffix advances nextSpeciesSeq
    const loadedSnap = eng.serialize();
    loadedSnap.config = { ...loadedSnap.config, boundary: 'toroidal' };
    loadedSnap.creatures = loadedSnap.creatures!.slice(0, 1).map((c) => ({
      ...c,
      x: 999,
      y: -50,
      genome: { ...c.genome, speciesId: 'sp.99.s99' },
    }));
    const target = new SimulationEngine({ width: 64, height: 48, seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
    target.deserialize(loadedSnap);
    assert.ok(target.creatures[0].x >= 0 && target.creatures[0].x < 64);
    assert.ok(target.creatures[0].y >= 0 && target.creatures[0].y < 48);

    // setSpeed(NaN) preserves valid speed
    target.setSpeed(3);
    target.setSpeed(Number.NaN);
    assert.equal(target.speed, 3);

    // computeDefaultPopCounts caps oversized grids <= 3200
    const pops = (
      target as unknown as {
        computeDefaultPopCounts(w: number, h: number): { maxPopulation: number; initialPopulation: number };
      }
    ).computeDefaultPopCounts(4000, 4000);
    assert.ok(pops.maxPopulation <= 3200 && pops.initialPopulation <= pops.maxPopulation);
  });

  it('refreshes starving/hungerRatio after grazing for bit-exact save/load round-trips (C-01), zeroes rock buffers on import (H-02), and matches v2 typed binary round-trip (L-05)', { timeout: 60000 }, () => {
    // Part A (C-01): Fasting omnivore grazing clears starving immediately & stays bit-exact after Save -> Load
    const engA = new SimulationEngine({
      width: 64,
      height: 64,
      seed: 5151,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    engA.grid.terrain.fill(TERRAIN_FERTILE);
    engA.grid.waterProximity.fill(0);
    engA.grid.nutrients.fill(0);
    engA.grid.fertility.fill(0);
    engA.grid.hazard.fill(0);
    engA.grid.nutrientPatches = [];
    engA.grid.vents = [];
    engA.grid.finalizeTerrainEdits();
    engA.grid.deposit('nutrients', 32, 32, 3.0, 0.9);
    engA.grid.syncActivityMasksFromBuffers();

    const rng = new SeededRNG(5151);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const omniG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'O1', 'go-fast', 50, tracker, 'omnivore'),
      sexualPreference: 0,
    });
    const herbG = normalizeGenomeV2({
      ...createStarterGenome(rng, 'H1', 'gh-prey', 150, tracker, 'herbivore'),
      sexualPreference: 0,
    });
    const omni = new Creature({ id: 1, x: 32, y: 32, angle: 0, maxAge: 2000, genome: omniG });
    omni.age = 350;
    omni.energy = omni.traits.maxEnergy * 0.50;
    omni.ticksSinceLastMeal = 205;
    omni.refreshHungerState();
    assert.equal(omni.starving, true);

    const prey = new Creature({ id: 2, x: 34, y: 32, angle: 0, maxAge: 2000, genome: herbG });
    prey.age = 350;
    prey.energy = prey.traits.maxEnergy * 0.4;
    prey.refreshHungerState();
    engA.creatures.push(omni, prey);

    engA.step(1);
    assert.equal(omni.ticksSinceLastMeal, 0);
    assert.equal(omni.starving, false, 'Grazing must clear stale starving state at end of tick');

    const restoredA = new SimulationEngine({ width: 64, height: 64, seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
    restoredA.deserialize(decodeSnapshotBinary(encodeSnapshotBinary(engA.serialize(undefined, { typedBuffers: true }))));
    assert.equal(restoredA.creatures[0].starving, engA.creatures[0].starving);
    assert.equal(restoredA.creatures[0].hungerRatio, engA.creatures[0].hungerRatio);

    engA.step(5);
    restoredA.step(5);
    for (let i = 0; i < engA.creatures.length; i++) {
      assert.equal(restoredA.creatures[i].x, engA.creatures[i].x);
      assert.equal(restoredA.creatures[i].y, engA.creatures[i].y);
      assert.equal(restoredA.creatures[i].angle, engA.creatures[i].angle);
      assert.equal(restoredA.creatures[i].huntTargetId, engA.creatures[i].huntTargetId);
      assert.equal(restoredA.creatures[i].starving, engA.creatures[i].starving);
    }

    // Part B (C-01): Full-scale 640x400 round-trip bit-exactness on seed 5150, t=120
    const liveFull = new SimulationEngine({ seed: 5150, preset: 'balanced_oasis' });
    liveFull.step(120);
    const binRound = encodeSnapshotBinary(liveFull.serialize(undefined, { typedBuffers: true }));
    const restoredFull = new SimulationEngine({ seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
    restoredFull.deserialize(decodeSnapshotBinary(binRound));
    for (let i = 0; i < liveFull.creatures.length; i++) {
      assert.equal(restoredFull.creatures[i].starving, liveFull.creatures[i].starving);
      assert.equal(restoredFull.creatures[i].hungerRatio, liveFull.creatures[i].hungerRatio);
    }
    liveFull.step(3);
    restoredFull.step(3);
    assert.equal(restoredFull.creatures.length, liveFull.creatures.length);
    for (let i = 0; i < liveFull.creatures.length; i++) {
      assert.equal(restoredFull.creatures[i].x, liveFull.creatures[i].x);
      assert.equal(restoredFull.creatures[i].y, liveFull.creatures[i].y);
      assert.equal(restoredFull.creatures[i].huntTargetId, liveFull.creatures[i].huntTargetId);
    }

    // Part C (H-02 & L-05): importBuffers zeroes TERRAIN_ROCK nutrients/carcass & read-only getTotalNutrients() never mutates step()
    const makeRockEngine = () =>
      new SimulationEngine({ width: 32, height: 24, seed: 890, preset: 'balanced_oasis', initialPopulation: 0, initialObjects: 0 });
    const gA = makeRockEngine();
    const gB = makeRockEngine();
    const nDirty = new Float32Array(gA.grid.cellCount).fill(0.5);
    const kDirty = new Float32Array(gA.grid.cellCount).fill(0.4);
    const pBuf = new Float32Array(gA.grid.cellCount).fill(0.1);
    const hBuf = new Float32Array(gA.grid.cellCount).fill(0.05);
    const fBuf = new Float32Array(gA.grid.cellCount).fill(0.4);
    const tBuf = new Uint8Array(gA.grid.cellCount).fill(TERRAIN_FERTILE);
    tBuf[0] = TERRAIN_ROCK;
    tBuf[33] = TERRAIN_ROCK;
    gA.grid.importBuffers({ nutrients: nDirty, pheromones: pBuf, hazard: hBuf, fertility: fBuf, carcass: kDirty, terrain: tBuf });
    gB.grid.importBuffers({ nutrients: nDirty, pheromones: pBuf, hazard: hBuf, fertility: fBuf, carcass: kDirty, terrain: tBuf });
    assert.equal(gA.grid.nutrients[0], 0);
    assert.equal(gA.grid.carcass[0], 0);
    assert.equal(gA.grid.nutrients[33], 0);

    // Calling read-only telemetry before step must yield bit-identical future grid buffers
    gA.grid.getTotalNutrients();
    gA.getTelemetry();
    gA.step(5);
    gB.step(5);
    assert.deepEqual(Array.from(gA.grid.nutrients), Array.from(gB.grid.nutrients));
    assert.deepEqual(Array.from(gA.grid.carcass), Array.from(gB.grid.carcass));

    // Binary v2 typed-buffer round-trip parity (L-05)
    const v2Snap = gA.serialize(undefined, { typedBuffers: true });
    const v2Decoded = decodeSnapshotBinary(encodeSnapshotBinary(v2Snap));
    assert.equal(v2Decoded.version, 2);
    assert.deepEqual(Array.from(v2Decoded.buffers.nutrients), Array.from(gA.grid.nutrients));
    assert.deepEqual(Array.from((v2Decoded as WorldSnapshotV2).buffers.carcass), Array.from(gA.grid.carcass));
    assert.deepEqual(Array.from((v2Decoded as WorldSnapshotV2).buffers.terrain), Array.from(gA.grid.terrain));
  });

  it('hardens SnapshotCodec binary validation, floors constructor dimensions, rejects invalid FieldParams/seed, uses area-scaled maxPopulation fallback, and preserves EliteArchive order', () => {
    const base = new SimulationEngine({
      width: 32,
      height: 24,
      seed: 6161,
      preset: 'balanced_oasis',
      initialPopulation: 8,
      initialObjects: 2,
    });
    base.step(10);

    // 1. encodeSnapshotBinary validation
    const badDimSnap = base.serialize(undefined, { typedBuffers: true });
    badDimSnap.config.width = 40;
    assert.throws(() => encodeSnapshotBinary(badDimSnap), /does not match config/i);

    const nanChannelSnap = base.serialize(undefined, { typedBuffers: true });
    nanChannelSnap.buffers.nutrients[3] = Number.NaN;
    assert.throws(() => encodeSnapshotBinary(nanChannelSnap), /non-finite/i);

    const nanTerrSnap = base.serialize(undefined, { typedBuffers: false }) as WorldSnapshotV2;
    (nanTerrSnap.buffers.terrain as number[])[2] = Number.NaN;
    assert.throws(() => encodeSnapshotBinary(nanTerrSnap), /non-finite/i);

    // 2. decodeSnapshotBinary corrupt UTF-8 header byte
    const goodBin = encodeSnapshotBinary(base.serialize(undefined, { typedBuffers: true }));
    goodBin[16] = 0xff;
    assert.throws(() => decodeSnapshotBinary(goodBin));

    // 3. Constructor floors non-integer dimensions to match WorldGrid
    const fracEng = new SimulationEngine({
      width: 48.7,
      height: 32.9,
      seed: 101,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    assert.equal(fracEng.config.width, 48);
    assert.equal(fracEng.config.height, 32);
    assert.equal(fracEng.grid.width, 48);
    assert.equal(fracEng.grid.height, 32);

    // 4. deserialize() rejects non-physical FieldParams and NaN seed
    const restored = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 22,
      preset: 'balanced_oasis',
      initialPopulation: 4,
      maxPopulation: 777,
    });
    const badFieldSnap = base.serialize();
    badFieldSnap.config.fieldParams.nutrientDiffusion = 1.2;
    assert.throws(() => restored.deserialize(badFieldSnap), /fieldParams/i);

    const badSeedSnap = base.serialize();
    badSeedSnap.config.seed = Number.NaN;
    assert.throws(() => restored.deserialize(badSeedSnap), /seed/i);

    // 5. Missing engineOptions.maxPopulation falls back to area-scaled default instead of prior engine 777
    const strippedSnap = base.serialize();
    delete (strippedSnap.engineOptions as { maxPopulation?: number }).maxPopulation;
    restored.deserialize(strippedSnap);
    assert.notEqual(restored.maxPopulation, 777);

    // 6. EliteArchive ordering preserved across serialize() -> deserialize() -> serialize()
    const archEng = new SimulationEngine({
      width: 48,
      height: 36,
      seed: 5511,
      preset: 'balanced_oasis',
      initialPopulation: 18,
    });
    archEng.step(60);
    for (const c of archEng.creatures) {
      c.age = 250;
      archEng.eliteArchive.record(c, archEng.tick);
    }
    const snap1 = archEng.serialize();
    archEng.deserialize(snap1);
    const snap2 = archEng.serialize();
    assert.deepEqual(snap2.eliteArchive, snap1.eliteArchive);
  });

  it('maintains backward compatibility with legacy v1/v2 snapshots without cellScale and decodes all v0.7 samples', { timeout: 60000 }, () => {
    // 1. Legacy v1 and v2 snapshots lacking config.cellScale default cleanly to cellScale === 1
    const legacyEngine = new SimulationEngine({
      width: 320,
      height: 200,
      cellScale: 1,
      seed: 1717,
      preset: 'balanced_oasis',
      initialPopulation: 8,
      initialObjects: 2,
    });
    const v2NoScale = legacyEngine.serialize();
    delete (v2NoScale.config as { cellScale?: number }).cellScale;

    const restoredV2 = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 1,
      preset: 'balanced_oasis',
      initialPopulation: 0,
    });
    restoredV2.deserialize(decodeSnapshotBinary(encodeSnapshotBinary(v2NoScale)));
    assert.equal(restoredV2.grid.width, 320);
    assert.equal(restoredV2.grid.height, 200);
    assert.equal(restoredV2.grid.cellScale, 1);

    assert.throws(() =>
      decodeSnapshotJSON(
        JSON.stringify({
          ...v2NoScale,
          version: 1,
        }),
      ),
    );
    assert.throws(() =>
      restoredV2.deserialize({
        ...(v2NoScale as unknown as WorldSnapshotV2),
        version: 1 as unknown as 2,
      }),
    );

    // 1b. Legacy v0.7 (2016x1260) & v0.6.5 (640x400) snapshots without v0.8 loci or floraVariety deserialize safely
    const legacy07Engine = new SimulationEngine({
      width: 2016,
      height: 1260,
      cellScale: 4,
      seed: 19,
      preset: 'balanced_oasis',
      initialPopulation: 12,
    });
    const raw07 = JSON.parse(encodeSnapshotJSON(legacy07Engine.serialize(undefined, { typedBuffers: false }))) as {
      buffers: Record<string, unknown>;
      creatures: Array<Record<string, unknown>>;
    };
    delete raw07.buffers.floraVariety;
    for (const c of raw07.creatures) {
      delete c.stunTimer;
      delete c.shockCooldown;
      delete c.dormant;
      const g = c.genome as Record<string, unknown>;
      delete g.detritivory;
      delete g.photosynthesis;
      delete g.dormancyTolerance;
      delete g.bioluminescence;
    }
    const restored07 = new SimulationEngine({ seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
    restored07.deserialize(decodeSnapshotJSON(JSON.stringify(raw07)));
    restored07.step(3);
    assert.equal(restored07.grid.width, 2016);
    assert.equal(restored07.grid.height, 1260);
    assert.equal(restored07.grid.cellScale, 4);
    assert.ok(restored07.creatures.length > 0);
    assert.ok(Number.isFinite(restored07.creatures[0].genome.detritivory));
    assert.ok(Number.isFinite(restored07.creatures[0].genome.photosynthesis));
    assert.ok(Number.isFinite(restored07.grid.computeStats().habitableFloraCoverage));

    const legacy065Engine = new SimulationEngine({
      width: 640,
      height: 400,
      cellScale: 1,
      seed: 23,
      preset: 'balanced_oasis',
      initialPopulation: 12,
    });
    const raw065 = JSON.parse(encodeSnapshotJSON(legacy065Engine.serialize(undefined, { typedBuffers: false }))) as {
      buffers: Record<string, unknown>;
      creatures: Array<Record<string, unknown>>;
    };
    delete raw065.buffers.floraVariety;
    for (const c of raw065.creatures) {
      delete c.stunTimer;
      delete c.shockCooldown;
      delete c.dormant;
      const g = c.genome as Record<string, unknown>;
      delete g.detritivory;
      delete g.photosynthesis;
      delete g.dormancyTolerance;
      delete g.bioluminescence;
    }
    const restored065 = new SimulationEngine({ seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
    restored065.deserialize(decodeSnapshotJSON(JSON.stringify(raw065)));
    restored065.step(3);
    assert.equal(restored065.grid.width, 640);
    assert.equal(restored065.grid.height, 400);
    assert.equal(restored065.grid.cellScale, 1);
    assert.ok(restored065.creatures.length > 0);
    assert.ok(Number.isFinite(restored065.creatures[0].genome.bioluminescence));

    // 2. All 3 regenerated v0.13 samples load cleanly with 1920x1200 dimensions and evolved 2-tier NEAT brains
    const samplesDir = path.resolve(import.meta.dirname, '..', '..', 'samples');
    const files = [
      'balanced-oasis-thriving.evoslab.json',
      'lenia-blooms-toroidal.evoslab.bin',
      'thermal-vents-abyss.evoslab.bin',
    ];
    for (const file of files) {
      const fullPath = path.join(samplesDir, file);
      const raw = fs.readFileSync(fullPath);
      const decoded = isBinarySnapshot(raw)
        ? decodeSnapshotBinary(new Uint8Array(raw))
        : decodeSnapshotJSON(raw.toString('utf8'));
      const loaded = new SimulationEngine({
        width: 64,
        height: 48,
        seed: 1,
        preset: 'balanced_oasis',
        initialPopulation: 0,
      });
      loaded.deserialize(decoded);
      const ev = loaded.computeEvolutionStats();
      const gs = loaded.grid.computeStats();
      assert.equal(loaded.grid.width, 1920);
      assert.equal(loaded.grid.height, 1200);
      assert.equal(loaded.grid.cellScale, 4);
      assert.ok(ev.herbivoreCount > 0, `${file} herbivoreCount`);
      assert.ok(ev.omnivoreCount > 0, `${file} omnivoreCount`);
      assert.ok(ev.carnivoreCount > 0, `${file} carnivoreCount`);
      assert.ok(ev.bodyPlanCount >= 18, `${file} bodyPlanCount=${ev.bodyPlanCount}`);
      assert.ok(ev.avgHiddenNeurons > 0.5, `${file} avgHiddenNeurons=${ev.avgHiddenNeurons}`);
      assert.ok(ev.avgNeuralDepth > 1.2, `${file} avgNeuralDepth=${ev.avgNeuralDepth}`);
      assert.ok(
        gs.habitableFloraCoverage >= 0.25 && gs.habitableFloraCoverage <= 0.60,
        `${file} floraCov=${gs.habitableFloraCoverage}`,
      );
      assert.ok(decoded.uiMeta?.selectedCreatureId, `${file} selectedCreatureId`);
      assert.ok(loaded.getCreatureInspection(decoded.uiMeta!.selectedCreatureId!), `${file} inspection`);
    }
  });

  it('preserves v0.9 gutFill, pathogen/immunity, disturbance, and diseaseDeaths while loading v0.8 snapshots cleanly', () => {
    const engine = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 9090,
      preset: 'balanced_oasis',
      initialPopulation: 10,
      initialObjects: 2,
    });
    const host = engine.creatures[0];
    host.gutFill = 12.5;
    host.pathogenLoad = 0.42;
    host.pathogenStrain = 777;
    host.immunity = 0.35;
    engine.diseaseDeaths = 4;
    engine.grid.disturbance = {
      kind: 'drought',
      remainingTicks: 80,
      durationTicks: 160,
      intensity: 0.7,
      cooldownTicks: 0,
    };

    const jsonSnap = decodeSnapshotJSON(encodeSnapshotJSON(engine.serialize()));
    const binSnap = decodeSnapshotBinary(encodeSnapshotBinary(engine.serialize({ selectedCreatureId: host.id }, { typedBuffers: true })));

    for (const snap of [jsonSnap, binSnap]) {
      const restored = new SimulationEngine({ width: 64, height: 48, seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
      restored.deserialize(snap);
      const rc = restored.creatures[0];
      assert.equal(rc.gutFill, 12.5);
      assert.equal(rc.pathogenLoad, 0.42);
      assert.equal(rc.pathogenStrain, 777);
      assert.equal(rc.immunity, 0.35);
      assert.equal(restored.diseaseDeaths, 4);
      assert.equal(restored.grid.disturbance.kind, 'drought');
      assert.equal(restored.grid.disturbance.remainingTicks, 80);
    }

    // Backward compat: v0.8 JSON snapshot omitting new optional fields loads with clean defaults
    const legacyRaw = JSON.parse(encodeSnapshotJSON(engine.serialize(undefined, { typedBuffers: false }))) as {
      disturbance?: unknown;
      evolutionCounters?: Record<string, unknown>;
      creatures?: Array<Record<string, unknown>>;
    };
    delete legacyRaw.disturbance;
    if (legacyRaw.evolutionCounters) delete legacyRaw.evolutionCounters.diseaseDeaths;
    for (const c of legacyRaw.creatures ?? []) {
      delete c.gutFill;
      delete c.pathogenLoad;
      delete c.pathogenStrain;
      delete c.immunity;
    }
    const compatEngine = new SimulationEngine({ width: 64, height: 48, seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
    compatEngine.deserialize(decodeSnapshotJSON(JSON.stringify(legacyRaw)));
    assert.equal(compatEngine.grid.disturbance.kind, 'none');
    assert.equal(compatEngine.diseaseDeaths, 0);
    assert.equal(compatEngine.creatures[0].gutFill, 0);
    compatEngine.step(3);
    assert.equal(Number.isFinite(compatEngine.grid.computeStats().meanNutrients), true);
  });

  it('preserves v0.10 floraDefense, grazedCooldown, successionProgress, biomeShifts, spatialized disturbance, immuneStrain, wasteBuffer, and gutSeeds round-trip', () => {
    const engine = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 1010,
      preset: 'balanced_oasis',
      initialPopulation: 8,
      initialObjects: 1,
    });
    const host = engine.creatures[0];
    host.immuneStrain = 555;
    host.wasteBuffer = 0.09;
    host.gutSeeds = 0.42;
    host.gutSeedDefense = 0.65;
    host.gutSeedVariety = 0.72;
    host.symbiosisCount = 3;
    engine.totalSymbiosisEvents = 7;
    engine.totalSeedDispersals = 11;
    engine.grid.biomeShifts = 5;
    engine.grid.disturbance = {
      kind: 'heatwave',
      remainingTicks: 42,
      durationTicks: 120,
      intensity: 0.65,
      cooldownTicks: 0,
      centerX: 18,
      centerY: 22,
      radius: 16,
    };
    engine.grid.applySoilGrazing(18, 22, 1.8);

    const jsonSnap = decodeSnapshotJSON(encodeSnapshotJSON(engine.serialize()));
    const binSnap = decodeSnapshotBinary(encodeSnapshotBinary(engine.serialize(undefined, { typedBuffers: true })));

    for (const snap of [jsonSnap, binSnap]) {
      const restored = new SimulationEngine({ width: 64, height: 48, seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
      restored.deserialize(snap);
      const rc = restored.creatures[0];
      assert.equal(rc.immuneStrain, 555);
      assert.ok(Math.abs(rc.wasteBuffer - 0.09) < 1e-6);
      assert.ok(Math.abs(rc.gutSeeds - 0.42) < 1e-6);
      assert.equal(rc.symbiosisCount, 3);
      assert.equal(restored.totalSymbiosisEvents, 7);
      assert.equal(restored.totalSeedDispersals, 11);
      assert.equal(restored.grid.biomeShifts, 5);
      assert.equal(restored.grid.disturbance.centerX, 18);
      assert.equal(restored.grid.disturbance.centerY, 22);
      assert.equal(restored.grid.disturbance.radius, 16);
      assert.ok(Math.abs(restored.grid.sampleFloraDefense(18, 22) - engine.grid.sampleFloraDefense(18, 22)) < 1e-5);
    }

    // Legacy v0.9 JSON snapshot without v0.10 fields loads cleanly
    const legacy09 = JSON.parse(encodeSnapshotJSON(engine.serialize(undefined, { typedBuffers: false }))) as {
      biomeShifts?: unknown;
      disturbance?: Record<string, unknown>;
      buffers?: Record<string, unknown>;
      evolutionCounters?: Record<string, unknown>;
      creatures?: Array<Record<string, unknown>>;
    };
    delete legacy09.biomeShifts;
    if (legacy09.disturbance) {
      delete legacy09.disturbance.centerX;
      delete legacy09.disturbance.centerY;
      delete legacy09.disturbance.radius;
    }
    if (legacy09.buffers) {
      delete legacy09.buffers.floraDefense;
      delete legacy09.buffers.grazedCooldown;
      delete legacy09.buffers.successionProgress;
    }
    if (legacy09.evolutionCounters) {
      delete legacy09.evolutionCounters.totalSymbiosisEvents;
      delete legacy09.evolutionCounters.totalSeedDispersals;
    }
    for (const c of legacy09.creatures ?? []) {
      delete c.immuneStrain;
      delete c.wasteBuffer;
      delete c.gutSeeds;
      delete c.gutSeedDefense;
      delete c.gutSeedVariety;
      delete c.symbiosisCount;
    }
    const compat = new SimulationEngine({ width: 64, height: 48, seed: 1, preset: 'balanced_oasis', initialPopulation: 0 });
    compat.deserialize(decodeSnapshotJSON(JSON.stringify(legacy09)));
    compat.step(3);
    assert.equal(compat.totalSymbiosisEvents, 0);
    assert.equal(compat.grid.biomeShifts, 0);
    assert.equal(compat.creatures[0].immuneStrain, 0);
  });

  it('rejects snapshot neuron ids exceeding uint16 bounds (> 65535) and enforces SnapshotCodec B1.10 invariants', () => {
    const eng = new SimulationEngine({
      width: 32,
      height: 24,
      seed: 42,
      preset: 'balanced_oasis',
      initialPopulation: 4,
      initialObjects: 1,
    });
    const baseGenome = eng.creatures[0].genome;
    const badGenome = {
      ...baseGenome,
      neuralSpec: {
        ...baseGenome.neuralSpec,
        neurons: [
          ...baseGenome.neuralSpec.neurons,
          { id: 65536, kind: 'hidden' as const, activation: 'tanh' as const, bias: 0 },
        ],
      },
    };
    assert.throws(() => validateGenomeSnapshot(badGenome), /malformed neuron/i);

    // 1. Single-channel grazedCooldown-only v2 binary round-trip does not silently drop grazedCooldown
    const soilSnap = eng.serialize(undefined, { typedBuffers: true }) as WorldSnapshotV2;
    delete soilSnap.buffers.successionProgress;
    soilSnap.buffers.grazedCooldown = new Uint8Array(soilSnap.buffers.nutrients.length).fill(12);
    const decodedSoil = decodeSnapshotBinary(encodeSnapshotBinary(soilSnap)) as WorldSnapshotV2;
    assert.ok(decodedSoil.buffers.grazedCooldown);
    assert.equal(decodedSoil.buffers.grazedCooldown[0], 12);

    // 2. Decoded binary snapshot omits internal binary transport flags
    assert.equal('hasFloraDefenseBin' in decodedSoil, false);
    assert.equal('hasSoilStateBin' in decodedSoil, false);

    // 3. Uint8Array terrain code > 4 throws uniformly with number[]
    const badTerrBin = eng.serialize(undefined, { typedBuffers: true }) as WorldSnapshotV2;
    (badTerrBin.buffers.terrain as Uint8Array)[0] = 5;
    assert.throws(() => encodeSnapshotBinary(badTerrBin), /terrain/i);

    // 4. Trailing garbage bytes rejected by decodeSnapshotBinary
    const validBin = encodeSnapshotBinary(eng.serialize(undefined, { typedBuffers: true }));
    const withTrailing = new Uint8Array(validBin.byteLength + 4);
    withTrailing.set(validBin, 0);
    assert.throws(() => decodeSnapshotBinary(withTrailing), /byte length|trailing|expected/i);

    // 5. Out-of-range physical fieldParams, negative seed, and >MAX_SNAPSHOT_VENTS rejected at codec level
    const badFp = eng.serialize();
    badFp.config.fieldParams.nutrientDiffusion = 1.5;
    assert.throws(() => decodeSnapshotJSON(JSON.stringify(badFp)), /fieldParams/i);

    const negSeed = eng.serialize();
    negSeed.config.seed = -1;
    assert.throws(() => decodeSnapshotJSON(JSON.stringify(negSeed)), /seed/i);

    const tooManyVents = eng.serialize();
    tooManyVents.vents = Array.from({ length: 193 }, () => ({
      x: 4,
      y: 4,
      radius: 4,
      strength: 0.1,
      phase: 0,
      speed: 0.05,
      channel: 'hazard',
    }));
    assert.throws(() => decodeSnapshotJSON(JSON.stringify(tooManyVents)), /vents/i);

    // 6. Disturbance with durationTicks=0 & remainingTicks>0 normalizes durationTicks >= remainingTicks, and negative/NaN seeds normalize to uint32
    const badDurSnap = eng.serialize();
    badDurSnap.disturbance = {
      kind: 'drought',
      durationTicks: 0,
      remainingTicks: 60,
      intensity: 0.5,
      cooldownTicks: 0,
    };
    const normEng = new SimulationEngine({
      width: 32,
      height: 24,
      seed: -7,
      preset: 'balanced_oasis',
      initialPopulation: 2,
      initialObjects: 0,
    });
    assert.ok(Number.isInteger(normEng.config.seed) && normEng.config.seed >= 0);
    normEng.reset(Number.NaN);
    assert.ok(Number.isInteger(normEng.config.seed) && normEng.config.seed >= 0);
    const roundSeed = decodeSnapshotJSON(encodeSnapshotJSON(normEng.serialize()));
    assert.equal(roundSeed.config.seed, normEng.config.seed);

    normEng.deserialize(decodeSnapshotJSON(JSON.stringify(badDurSnap)));
    assert.ok(normEng.grid.disturbance.durationTicks >= 60);
    normEng.step(2);
    assert.ok(
      Number.isFinite(normEng.grid.disturbance.intensity) &&
        normEng.grid.disturbance.intensity >= 0 &&
        normEng.grid.disturbance.intensity <= 1,
    );
  });

  it('round-trips v0.13 signed pheromones, floraVariety, wildfire, aposematic aversion, home range, somaticMaturity, and life-history genes across JSON and binary', () => {
    const eng = new SimulationEngine({
      width: 48,
      height: 32,
      seed: 1313,
      preset: 'balanced_oasis',
      initialPopulation: 2,
      initialObjects: 0,
    });
    const idx = 5 * eng.grid.cols + 7;
    eng.grid.pheromones[idx] = -0.64;
    eng.grid.floraVariety[idx] = 0.87;
    eng.grid.wildfireCount = 3;
    eng.aposematicAvoids = 14;
    eng.grid.disturbance = {
      kind: 'wildfire',
      durationTicks: 100,
      remainingTicks: 45,
      intensity: 0.72,
      cooldownTicks: 0,
      centerX: 24,
      centerY: 16,
      radius: 14,
    };
    const c0 = eng.creatures[0];
    c0.somaticMaturity = 0.67;
    c0.aversionHue = 215;
    c0.aversionPattern = 'striped';
    c0.aversionTimer = 92;
    c0.homeX = 11.5;
    c0.homeY = 19.25;
    c0.homeStrength = 0.81;
    c0.genome.clutchSize = 2.4;
    c0.genome.juvenileAgeFrac = 0.18;
    c0.genome.immuneInvestment = 0.74;

    const jsonSnap = decodeSnapshotJSON(encodeSnapshotJSON(eng.serialize())) as WorldSnapshotV2;
    const binBytes = encodeSnapshotBinary(eng.serialize(undefined, { typedBuffers: true }));
    const binSnap = decodeSnapshotBinary(binBytes) as WorldSnapshotV2;
    assert.equal('hasFloraVarietyBin' in binSnap, false);

    for (const snap of [jsonSnap, binSnap]) {
      const restored = new SimulationEngine({
        width: 48,
        height: 32,
        seed: 1,
        preset: 'balanced_oasis',
        initialPopulation: 0,
        initialObjects: 0,
      });
      restored.deserialize(snap);
      assert.ok(Math.abs(restored.grid.pheromones[idx] + 0.64) < 1e-4);
      assert.ok(Math.abs(restored.grid.floraVariety[idx] - 0.87) < 1e-4);
      assert.equal(restored.grid.wildfireCount, 3);
      assert.equal(restored.aposematicAvoids, 14);
      assert.equal(restored.grid.disturbance.kind, 'wildfire');
      const rc = restored.creatures[0];
      assert.ok(Math.abs(rc.somaticMaturity - 0.67) < 1e-4);
      assert.equal(rc.aversionHue, 215);
      assert.equal(rc.aversionPattern, 'striped');
      assert.equal(rc.aversionTimer, 92);
      assert.ok(Math.abs(rc.homeX - 11.5) < 1e-4 && Math.abs(rc.homeY - 19.25) < 1e-4);
      assert.ok(Math.abs(rc.homeStrength - 0.81) < 1e-4);
      assert.ok(Math.abs(rc.genome.clutchSize - 2.4) < 1e-4);
      assert.ok(Math.abs(rc.genome.juvenileAgeFrac - 0.18) < 1e-4);
      assert.ok(Math.abs(rc.genome.immuneInvestment - 0.74) < 1e-4);
    }
  });

  it('round-trips v0.14 cellular wildfire hasFireBin, parasitism, structural health, gestation, and refuge memory in JSON and binary', () => {
    const eng = new SimulationEngine({
      width: 48,
      height: 32,
      seed: 9514,
      preset: 'balanced_oasis',
      initialPopulation: 4,
      initialObjects: 0,
    });
    eng.grid.terrain.fill(TERRAIN_FERTILE);
    eng.grid.nutrients.fill(0.6);
    eng.grid.finalizeTerrainEdits();
    eng.grid.syncActivityMasksFromBuffers();

    const c0 = eng.creatures[0];
    c0.genome.parasitism = 0.64;
    c0.health = 0.47;
    c0.gestationTimer = 15;
    c0.gestationEnergy = 18.25;
    c0.gestationClutch = 2;
    c0.gestationSexual = true;
    c0.gestationMateId = 777;
    c0.gestationMateGenome = cloneGenome(eng.creatures[1].genome);
    c0.gestationMateFitter = true;
    eng.primaryAssimilatedFlux = 42.5;
    eng.secondaryAssimilatedFlux = 6.25;
    c0.refugeX = 14.5;
    c0.refugeY = 21.25;
    c0.refugeStrength = 0.76;
    c0.hostId = eng.creatures[2].id;
    c0.parasiteAttachTicks = 9;
    eng.totalParasiteEvents = 11;

    // 1. Zero active fire omits hasFireBin in binary snapshot
    const binNoFire = encodeSnapshotBinary(eng.serialize(undefined, { typedBuffers: true }));
    const snapNoFire = decodeSnapshotBinary(binNoFire) as WorldSnapshotV2;
    assert.equal('hasFireBin' in snapNoFire, false);

    // 2. Active cellular wildfire sets hasFireBin and round-trips fire grid across JSON & Binary
    eng.grid.igniteWildfireAt(24, 16, 2.5);
    assert.ok(eng.grid.activeFireCells > 0);
    const jsonSnap = decodeSnapshotJSON(encodeSnapshotJSON(eng.serialize())) as WorldSnapshotV2;
    const binWithFire = encodeSnapshotBinary(eng.serialize(undefined, { typedBuffers: true }));
    const binSnap = decodeSnapshotBinary(binWithFire) as WorldSnapshotV2;
    assert.equal('hasFireBin' in binSnap, false);
    assert.ok(binSnap.buffers.fire instanceof Float32Array);

    const burnIdx = eng.grid.worldToCellY(16) * eng.grid.cols + eng.grid.worldToCellX(24);
    for (const snap of [jsonSnap, binSnap]) {
      const restored = new SimulationEngine({
        width: 48,
        height: 32,
        seed: 1,
        preset: 'balanced_oasis',
        initialPopulation: 0,
        initialObjects: 0,
      });
      restored.deserialize(snap);
      assert.ok(restored.grid.activeFireCells > 0);
      assert.ok(Math.abs(restored.grid.fire[burnIdx] - eng.grid.fire[burnIdx]) < 1e-4);
      assert.equal(restored.totalParasiteEvents, 11);
      const rc = restored.creatures[0];
      assert.ok(Math.abs(rc.genome.parasitism - 0.64) < 1e-4);
      assert.ok(Math.abs(rc.health - 0.47) < 1e-4);
      assert.equal(rc.gestationTimer, 15);
      assert.ok(Math.abs(rc.gestationEnergy - 18.25) < 1e-4);
      assert.equal(rc.gestationClutch, 2);
      assert.equal(rc.gestationSexual, true);
      assert.equal(rc.gestationMateId, 777);
      assert.ok(rc.gestationMateGenome !== null && Math.abs(rc.gestationMateGenome.hue - eng.creatures[1].genome.hue) < 1e-4);
      assert.equal(rc.gestationMateFitter, true);
      assert.ok(Math.abs(restored.primaryAssimilatedFlux - 42.5) < 1e-6);
      assert.ok(Math.abs(restored.secondaryAssimilatedFlux - 6.25) < 1e-6);
      assert.ok(Math.abs(rc.refugeX - 14.5) < 1e-4 && Math.abs(rc.refugeY - 21.25) < 1e-4);
      assert.ok(Math.abs(rc.refugeStrength - 0.76) < 1e-4);
      assert.equal(rc.hostId, eng.creatures[2].id);
      assert.equal(rc.parasiteAttachTicks, 9);
    }
  });

  it('clamps juvenile energy to restored effectiveMaxEnergy and supports zero-alloc hasLivingCreature', () => {
    const eng = new SimulationEngine({
      width: 48,
      height: 32,
      seed: 1515,
      preset: 'balanced_oasis',
      initialPopulation: 4,
      initialObjects: 0,
    });
    const c0 = eng.creatures[0];
    assert.equal(eng.hasLivingCreature(c0.id), true);
    assert.equal(eng.hasLivingCreature(999999), false);

    const adultMaxE = c0.traits.maxEnergy;
    const snap = eng.serialize();
    assert.ok(snap.creatures && snap.creatures.length > 0);
    snap.creatures[0].somaticMaturity = 0.54;
    snap.creatures[0].energy = adultMaxE;
    const restored = new SimulationEngine({
      width: 48,
      height: 32,
      seed: 1,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    restored.deserialize(snap);
    const r0 = restored.creatures[0];
    assert.ok(r0.energy <= r0.effectiveMaxEnergy() + 1e-9, `energy=${r0.energy} > effMax=${r0.effectiveMaxEnergy()}`);
    assert.equal(r0.starving, false);

    r0.health = 0;
    assert.equal(restored.hasLivingCreature(r0.id), false);
    r0.health = 1;
    r0.energy = 0;
    assert.equal(restored.hasLivingCreature(r0.id), false);
  });
});
