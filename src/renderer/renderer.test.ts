import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Creature } from '../engine/Creature.ts';
import { ALL_BODY_PLANS, createStarterGenome, normalizeGenomeV2 } from '../engine/Genome.ts';
import { createStarterNeuralNet } from '../engine/NeuralNet.ts';
import { BASE_SIM_TPS, DEFAULT_WORLD_HEIGHT, DEFAULT_WORLD_WIDTH } from '../engine/presets.ts';
import { SeededRNG } from '../engine/prng.ts';
import { SimulationEngine } from '../engine/SimulationEngine.ts';
import { TERRAIN_ROCK, TERRAIN_WATER } from '../engine/Terrain.ts';
import {
  createCanvas2DFallbackState,
  renderCanvas2DFallback,
} from './Canvas2DFieldFallback.ts';
import { GlowSpriteAtlas } from './GlowSpriteAtlas.ts';
import { createMorphologyDrawContext, renderMorphologyCreature } from './morphology/index.ts';
import { OverlayRenderer } from './OverlayRenderer.ts';
import { OverviewGlyphBuffer } from './OverviewGlyphRenderer.ts';
import type { CachedPalette } from './PaletteCache.ts';
import { MAX_PARTICLES, ParticleSystem } from './ParticleSystem.ts';
import { MAX_POOLED_SPINES, SpinePool, desiredSpineNodesForCreature } from './SpinePool.ts';
import { ViewportController } from './ViewportController.ts';
import { VisualStateTracker, interpolateWorldCoord } from './VisualStateTracker.ts';
import { WebGLFieldRenderer, isFieldUploadNeeded, isTerrainUploadNeeded } from './WebGLFieldRenderer.ts';

describe('Visual Overhaul — Procedural Morphology, Pooled Particles, Camera & LOD', () => {
  it('maintains bounded Verlet spine distances, pools idle spines, and snaps cleanly across toroidal jumps', () => {
    const engine = new SimulationEngine({ seed: 4242, preset: 'balanced_oasis' });
    const c = engine.creatures[0];
    assert.ok(c);

    const pool = new SpinePool();
    pool.beginFrame();
    const firstRef = pool.syncCreature(c, 1, 0.016);
    pool.endFrame();
    assert.equal(pool.activeCount, 1);
    assert.equal(pool.freeCount, 0);

    c.x += 0.4;
    c.y += 0.2;
    c.lastThrust = 0.8;
    pool.beginFrame();
    const sameRef = pool.syncCreature(c, 2, 0.016);
    pool.endFrame();
    assert.equal(sameRef, firstRef);

    c.x += 150;
    pool.beginFrame();
    const snapped = pool.syncCreature(c, 3, 0.016);
    pool.endFrame();
    const headX = snapped.x[0];
    const tailX = snapped.x[snapped.nodeCount - 1];
    assert.ok(Math.abs(headX - tailX) < 10);

    pool.beginFrame();
    pool.endFrame();
    assert.equal(pool.activeCount, 0);
    assert.equal(pool.freeCount, 1);

    const c2 = engine.creatures[1] ?? c;
    pool.beginFrame();
    const reusedRef = pool.syncCreature(c2, 4, 0.016);
    pool.endFrame();
    assert.equal(reusedRef, firstRef);
    assert.equal(pool.freeCount, 0);
  });

  it('caps SoA particle pool at MAX_PARTICLES and cleans up expired particles', () => {
    const ps = new ParticleSystem();
    for (let i = 0; i < 300; i++) {
      ps.emitMitosis(20, 20, 140, 1.0, 10);
    }
    assert.equal(ps.count, MAX_PARTICLES);

    for (let step = 0; step < 30; step++) {
      ps.update(0.05);
    }
    assert.equal(ps.count, 0);
  });

  it('smoothly damps zoomAt around cursor anchor and computes accurate frustum culling bounds', () => {
    const vp = new ViewportController(160, 100);
    vp.setViewportSize(1200, 800);

    const anchorX = 430;
    const anchorY = 290;
    const beforeWorld = vp.screenToWorld(anchorX, anchorY);

    vp.zoomAt(2.5, anchorX, anchorY);
    assert.ok(Math.abs(vp.targetZoom - 2.5) < 5e-6);
    assert.equal(vp.zoom, 1);

    vp.update(0.02);
    assert.ok(vp.zoom > 1);
    assert.ok(vp.zoom < 2.5);
    const midWorld = vp.screenToWorld(anchorX, anchorY);
    assert.ok(Math.abs(midWorld.x - beforeWorld.x) < 5e-4);
    assert.ok(Math.abs(midWorld.y - beforeWorld.y) < 5e-4);

    for (let i = 0; i < 60; i++) {
      vp.update(0.05);
    }
    assert.ok(Math.abs(vp.zoom - 2.5) < 5e-4);
    const afterWorld = vp.screenToWorld(anchorX, anchorY);
    assert.ok(Math.abs(afterWorld.x - beforeWorld.x) < 5e-3);
    assert.ok(Math.abs(afterWorld.y - beforeWorld.y) < 5e-3);

    const bounds = vp.getVisibleWorldBounds(0);
    assert.ok(bounds.maxX - bounds.minX < 160);
    assert.ok(bounds.maxY - bounds.minY < 100);

    assert.equal(OverlayRenderer.computeLod(5, 'cinematic'), 0);
    assert.equal(OverlayRenderer.computeLod(12, 'cinematic'), 1);
    assert.equal(OverlayRenderer.computeLod(24, 'cinematic'), 2);
    assert.equal(OverlayRenderer.computeLod(32, 'turbo'), 0);
  });

  it('tracks mitosis, signal ripples, deaths, and object push glow cleanly without shadowBlur', () => {
    const engine = new SimulationEngine({ seed: 5151, preset: 'balanced_oasis' });
    const tracker = new VisualStateTracker();

    tracker.sync(
      { tick: engine.tick, creatures: engine.creatures, rigidObjects: engine.rigidObjects },
      0.016,
      true,
      2,
      1.0,
    );

    const obj = engine.rigidObjects[0];
    assert.ok(obj);
    obj.pushCount += 1;
    engine.tick += 1;

    const c = engine.creatures[0];
    c.activeSignal = 1;
    c.signalStrength = 0.8;

    tracker.sync(
      { tick: engine.tick, creatures: engine.creatures, rigidObjects: engine.rigidObjects },
      0.016,
      true,
      2,
      1.0,
    );
    assert.ok(tracker.getObjectPushGlow(obj.id) > 0.8);
    assert.ok(tracker.particles.count > 0);

    const overlaySrc = fs.readFileSync(
      path.resolve('src/renderer/OverlayRenderer.ts'),
      'utf8',
    );
    const particleSrc = fs.readFileSync(
      path.resolve('src/renderer/ParticleSystem.ts'),
      'utf8',
    );
    assert.doesNotMatch(overlaySrc, /shadowBlur/);
    assert.doesNotMatch(particleSrc, /shadowBlur/);

    tracker.reset();
    assert.equal(tracker.particles.count, 0);
    assert.equal(tracker.spinePool.activeCount, 0);
  });

  it('supports expanded 1920x1200 toroidal world, calm 1x pacing, pan clamping, packTerrainRGBA, and trait-driven morphology', () => {
    assert.equal(DEFAULT_WORLD_WIDTH, 1920);
    assert.equal(DEFAULT_WORLD_HEIGHT, 1200);
    assert.equal(BASE_SIM_TPS, 9);

    const expanded = new SimulationEngine({ seed: 6060, preset: 'balanced_oasis' });
    const legacy = new SimulationEngine({
      width: 160,
      height: 100,
      seed: 6060,
      preset: 'balanced_oasis',
    });

    assert.equal(expanded.grid.width, 1920);
    assert.equal(expanded.grid.height, 1200);
    assert.equal(expanded.grid.cellScale, 4);
    assert.equal(expanded.grid.cols, 480);
    assert.equal(expanded.grid.rows, 300);
    assert.equal(expanded.grid.boundary, 'toroidal');
    assert.ok(expanded.rigidObjects.length >= legacy.rigidObjects.length);
    assert.ok(expanded.grid.vents.length >= legacy.grid.vents.length);

    // Verify packTerrainRGBA encodes exact terrain code multiples of 51 & floraVariety in alpha
    const terrRgba = new Uint8Array(expanded.grid.cols * expanded.grid.rows * 4);
    expanded.grid.packTerrainRGBA(terrRgba);
    let sawWaterByte = false;
    let sawRockByte = false;
    for (let i = 0; i < expanded.grid.cellCount; i++) {
      const code = expanded.grid.terrain[i];
      const expectedR = code * 51;
      assert.equal(terrRgba[i * 4], expectedR);
      assert.equal(terrRgba[i * 4 + 3], Math.round(expanded.grid.floraVariety[i] * 255));
      if (code === TERRAIN_WATER) sawWaterByte = true;
      if (code === TERRAIN_ROCK) sawRockByte = true;
    }
    assert.equal(sawWaterByte, true);
    assert.equal(sawRockByte, true);

    const vp = new ViewportController(expanded.grid.width, expanded.grid.height);
    vp.setViewportSize(960, 680);
    assert.equal(vp.minZoom, 0.65);
    assert.ok(Math.abs(vp.maxZoom - 84.0) < 1e-6);
    const hugeVp = new ViewportController(6400, 4000);
    assert.equal(hugeVp.maxZoom, 120.0);
    assert.equal(MAX_POOLED_SPINES, 3200);
    vp.resetView(true);
    assert.equal(OverlayRenderer.computeLod(vp.getTransform().scale, 'cinematic'), 0);

    vp.panBy(999999, -999999);
    const bounds = vp.getVisibleWorldBounds(0);
    assert.ok(bounds.minX < expanded.grid.width);
    assert.ok(bounds.maxY > 0);

    const mover = expanded.creatures[0];
    const startX = mover.x;
    expanded.step(1);
    assert.ok(Math.abs((mover.prevX ?? 0) - startX) < 5e-6);

    const rng = new SeededRNG(99);
    const inv = { nextId: (() => { let n = 1; return () => n++; })() };
    const net = createStarterNeuralNet(rng, inv);

    const agile = new Creature({
      id: 9001,
      x: 50,
      y: 50,
      angle: 0,
      maxAge: 2000,
      genome: normalizeGenomeV2({
        id: 'agile',
        lineageId: 'A1',
        generation: 1,
        hue: 190,
        baseSize: 0.72,
        metabolicRate: 1.0,
        reproductionThreshold: 1.4,
        sexualPreference: 0.5,
        mutationRate: 0.1,
        segments: [
          { id: 1, parentIndex: -1, type: 'thruster', angleOffset: 0, distance: 0.5, radius: 0.35, paramA: 1.7, paramB: 0 },
          { id: 2, parentIndex: 0, type: 'thruster', angleOffset: Math.PI, distance: 0.5, radius: 0.3, paramA: 1.6, paramB: 0 },
          { id: 3, parentIndex: 0, type: 'eye_ray', angleOffset: 0.25, distance: 0.3, radius: 0.2, paramA: 1.5, paramB: 0 },
          { id: 4, parentIndex: 0, type: 'eye_ray', angleOffset: -0.25, distance: 0.3, radius: 0.2, paramA: 1.5, paramB: 0 },
          { id: 5, parentIndex: 0, type: 'eye_ray', angleOffset: 0, distance: 0.35, radius: 0.2, paramA: 1.5, paramB: 0 },
          { id: 6, parentIndex: 0, type: 'olfactory', angleOffset: 0, distance: 0.3, radius: 0.2, paramA: 1.6, paramB: 0 },
        ],
        neuralSpec: net,
      }),
    });

    const tank = new Creature({
      id: 9002,
      x: 60,
      y: 60,
      angle: 0,
      maxAge: 2000,
      genome: normalizeGenomeV2({
        id: 'tank',
        lineageId: 'T1',
        generation: 1,
        hue: 25,
        baseSize: 1.15,
        metabolicRate: 0.9,
        reproductionThreshold: 1.5,
        sexualPreference: 0.5,
        mutationRate: 0.1,
        segments: [
          { id: 1, parentIndex: -1, type: 'armor_storage', angleOffset: 0, distance: 0.5, radius: 0.55, paramA: 1.7, paramB: 0 },
          { id: 2, parentIndex: 0, type: 'armor_storage', angleOffset: Math.PI * 0.7, distance: 0.5, radius: 0.5, paramA: 1.6, paramB: 0 },
          { id: 3, parentIndex: 0, type: 'herbivore_mouth', angleOffset: 0, distance: 0.4, radius: 0.35, paramA: 1.0, paramB: 0 },
        ],
        neuralSpec: net,
      }),
    });

    const pool = new SpinePool();
    pool.beginFrame();
    const agileSpine = pool.syncCreature(agile, 1, 0.016);
    const tankSpine = pool.syncCreature(tank, 1, 0.016);
    pool.endFrame();

    assert.ok(agileSpine.speedFactor > tankSpine.speedFactor);
    assert.ok(agileSpine.lengthMult > tankSpine.lengthMult);
    assert.ok(tankSpine.armorNorm > agileSpine.armorNorm);
    assert.ok(tankSpine.widthMult > agileSpine.widthMult);
    assert.equal(agileSpine.eyeCount, 3);
    assert.ok(agileSpine.smellNorm > tankSpine.smellNorm);
  });

  it('guards renderer state against NaN inputs, caps pooled spines, sweeps removed object glow, and wraps toroidal interpolation', () => {
    const vp = new ViewportController(0, -10);
    assert.equal(vp.worldWidth, 1);
    assert.equal(vp.worldHeight, 1);
    vp.setViewportSize(800, 600);
    vp.zoomAt(Number.NaN, 100, 100);
    vp.panBy(Number.NaN, 10);
    vp.centerOn(Number.POSITIVE_INFINITY, 10);
    assert.equal(vp.update(Number.NaN), false);
    assert.equal(Number.isFinite(vp.zoom), true);
    assert.equal(Number.isFinite(vp.panX), true);

    const ps = new ParticleSystem();
    ps.emitMitosis(Number.NaN, 10, 100, 1, 4);
    assert.equal(ps.count, 0);
    ps.emitRipple(10, 10, 120, 4);
    assert.equal(ps.count, 1);
    ps.update(Number.NaN);
    assert.equal(Number.isFinite(ps.x[0]), true);

    const engine = new SimulationEngine({ seed: 4242, preset: 'balanced_oasis', initialPopulation: 2, initialObjects: 2 });
    const c = engine.creatures[0];
    const pool = new SpinePool();
    pool.beginFrame();
    const sNaN = pool.syncCreature(c, 1, Number.NaN, Number.NaN, Number.NaN, Number.NaN);
    pool.endFrame();
    assert.equal(Number.isFinite(sNaN.x[0]), true);
    assert.equal(Number.isFinite(sNaN.y[0]), true);

    // Ensure SpinePool caps freePool at MAX_POOLED_SPINES
    for (let i = 0; i < MAX_POOLED_SPINES + 30; i++) {
      const dummy = new Creature({
        id: 10000 + i,
        x: 20,
        y: 20,
        angle: 0,
        maxAge: 500,
        genome: c.genome,
      });
      pool.beginFrame();
      pool.syncCreature(dummy, 1, 0.016);
      pool.endFrame();
    }
    pool.clear();
    assert.ok(pool.freeCount <= MAX_POOLED_SPINES);

    // Sweeps deleted RigidObject push glow entries
    const tracker = new VisualStateTracker();
    const obj0 = engine.rigidObjects[0];
    obj0.pushCount = 1;
    tracker.sync({ tick: 1, creatures: engine.creatures, rigidObjects: [obj0] }, 0.016, false, 1);
    obj0.pushCount = 2;
    tracker.sync({ tick: 2, creatures: engine.creatures, rigidObjects: [obj0] }, 0.016, false, 1);
    assert.ok(tracker.getObjectPushGlow(obj0.id) > 0.5);
    tracker.sync({ tick: 3, creatures: engine.creatures, rigidObjects: [] }, 0.016, false, 1);
    assert.equal(tracker.getObjectPushGlow(obj0.id), 0);

    // Toroidal interpolation wraps across world boundaries instead of overshooting [0, span)
    const wrappedX = interpolateWorldCoord(255.2, 0.8, 0.5, 256, true);
    assert.ok(wrappedX >= 0 && wrappedX < 256);
    assert.ok(Math.abs(wrappedX - 0) < 1e-6 || wrappedX > 255.5);
  });

  it('detects terrain upload needs across WorldGrid instance swaps and scales spine length by life stage', () => {
    const engOasis = new SimulationEngine({ width: 64, height: 64, seed: 101, preset: 'balanced_oasis', initialPopulation: 2 });
    const gridA = engOasis.grid;
    const revA = gridA.terrainVersion;

    assert.equal(isTerrainUploadNeeded(null, -1, gridA), true);
    assert.equal(isTerrainUploadNeeded(gridA, revA, gridA), false);

    // Switching presets or seeds creates a new WorldGrid whose monotonic terrainVersion advances
    engOasis.reset(202, 'thermal_vents');
    const gridB = engOasis.grid;
    assert.notEqual(gridB, gridA);
    assert.ok(gridB.terrainVersion > revA);
    assert.equal(isTerrainUploadNeeded(gridA, revA, gridB), true);

    // Sequential Schema v2 deserialize replaces WorldGrid and increments terrainVersion monotonically
    const snap = engOasis.serialize();
    const revB = gridB.terrainVersion;
    engOasis.deserialize(snap);
    const gridC = engOasis.grid;
    assert.notEqual(gridC, gridB);
    assert.ok(gridC.terrainVersion > revB);
    assert.equal(isTerrainUploadNeeded(gridB, revB, gridC), true);

    // Juvenile spines scale restDist down by life-stage sizeScale relative to adult clones
    const baseGenome = engOasis.creatures[0].genome;
    const juv = new Creature({ id: 5001, x: 20, y: 20, angle: 0, maxAge: 1000, genome: baseGenome });
    juv.age = 50;
    const adu = new Creature({ id: 5002, x: 30, y: 30, angle: 0, maxAge: 1000, genome: baseGenome });
    adu.age = 600;

    const pool = new SpinePool();
    pool.beginFrame();
    const juvSpine = pool.syncCreature(juv, 1, 0.016);
    const aduSpine = pool.syncCreature(adu, 1, 0.016);
    pool.endFrame();

    assert.ok(juvSpine.restDist < aduSpine.restDist * 0.78);
  });

  it('tracks distinct biomechanical kinematics and toroidal seam continuity across all 14 BodyPlans', () => {
    const rng = new SeededRNG(7788);
    let nextId = 1;
    const tracker = { nextId: () => nextId++ };
    const pool = new SpinePool();

    const creatures = ALL_BODY_PLANS.map((plan, idx) => {
      const g = createStarterGenome(rng, `BP${idx}`, `gbp-${idx}`, idx * 50, tracker, 'herbivore', plan);
      const c = new Creature({ id: idx + 1, x: 30 + idx * 10, y: 30, angle: 0, maxAge: 1000, genome: g });
      c.lastThrust = 0.7;
      if (plan === 'medusa') c.lastBurst = -0.8;
      return c;
    });

    pool.beginFrame();
    const initialSpines = creatures.map((c) => pool.syncCreature(c, 1, 0.016));
    pool.endFrame();

    const serpentIdx = ALL_BODY_PLANS.indexOf('serpent');
    const echinoIdx = ALL_BODY_PLANS.indexOf('echinoderm');
    const medusaIdx = ALL_BODY_PLANS.indexOf('medusa');

    assert.ok(desiredSpineNodesForCreature(creatures[serpentIdx]) > desiredSpineNodesForCreature(creatures[echinoIdx]));
    const echinoSpinBefore = initialSpines[echinoIdx].spinAngle;
    const serpentSpinBefore = initialSpines[serpentIdx].spinAngle;

    for (let frame = 2; frame <= 8; frame++) {
      pool.beginFrame();
      for (const c of creatures) {
        c.x += 0.2;
        pool.syncCreature(c, frame, 0.032, c.x, c.y, c.angle, 1.0);
      }
      pool.endFrame();
    }

    const echinoSpine = pool.get(creatures[echinoIdx].id)!;
    const serpentSpine = pool.get(creatures[serpentIdx].id)!;
    const medusaSpine = pool.get(creatures[medusaIdx].id)!;

    assert.ok(echinoSpine.spinAngle > echinoSpinBefore, 'Echinoderm spinAngle should advance');
    assert.equal(serpentSpine.spinAngle, serpentSpinBefore, 'Serpent spinAngle should stay fixed');
    assert.ok(medusaSpine.pulseFactor >= 0 && medusaSpine.pulseFactor <= 1);
    assert.ok(medusaSpine.stalkFactor > 0.1, 'Stalk crouch should reflect negative lastBurst');
    for (let i = 0; i < ALL_BODY_PLANS.length; i++) {
      assert.equal(pool.get(creatures[i].id)!.bodyPlan, ALL_BODY_PLANS[i]);
    }

    // Toroidal seam spine continuity: wrapping x=639.4 -> x=0.4 shifts spine smoothly instead of snapping
    const seamPool = new SpinePool();
    const seamMover = creatures[serpentIdx];
    seamMover.x = 639.4;
    seamMover.y = 120;
    seamPool.beginFrame();
    const sBefore = seamPool.syncCreature(seamMover, 10, 0.016, 639.4, 120, 0, 1.0, 640, 400, true);
    seamPool.endFrame();
    const prevNodesX = Array.from({ length: sBefore.nodeCount }, (_, k) => sBefore.x[k]);

    seamMover.x = 0.4;
    seamPool.beginFrame();
    const sAfter = seamPool.syncCreature(seamMover, 11, 0.016, 0.4, 120, 0, 1.0, 640, 400, true);
    seamPool.endFrame();
    assert.ok(Math.abs(sAfter.x[0] - (prevNodesX[0] - 640)) < 2.0);
    assert.ok(sAfter.x[sAfter.nodeCount - 1] < 2.0, 'Tail should trail continuously across X=0 seam');

    // ParticleSystem toroidal wrap keeps coordinates strictly within [0, worldW) x [0, worldH)
    const ps = new ParticleSystem();
    ps.emitMitosis(0.1, 0.1, 180, 1, 6);
    for (let s = 0; s < 10; s++) {
      ps.update(0.05, 640, 400, true);
    }
    for (let p = 0; p < ps.count; p++) {
      assert.ok(ps.x[p] >= 0 && ps.x[p] < 640);
      assert.ok(ps.y[p] >= 0 && ps.y[p] < 400);
    }

    // OverlayRenderer draws all 10 BodyPlans + edge-seam ghosts across LOD 0/1/2 without throwing
    const stubCtx: Record<string, unknown> = {
      save() {},
      restore() {},
      beginPath() {},
      closePath() {},
      rect() {},
      clip() {},
      clearRect() {},
      fillRect() {},
      strokeRect() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      bezierCurveTo() {},
      arc() {},
      ellipse() {},
      fill() {},
      stroke() {},
      translate() {},
      rotate() {},
      setTransform() {},
      setLineDash() {},
      fillText() {},
      drawImage() {},
      measureText: () => ({ width: 40 }),
      createRadialGradient: () => ({ addColorStop() {} }),
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      fillStyle: '#fff',
      strokeStyle: '#fff',
      lineWidth: 1,
      lineCap: 'round',
      lineJoin: 'round',
      font: '10px monospace',
      textAlign: 'left',
      textBaseline: 'alphabetic',
    };
    const stubCanvas = {
      width: 960,
      height: 600,
      getContext: () => stubCtx,
    } as unknown as HTMLCanvasElement;
    const origDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document: unknown }).document = {
      createElement: () => stubCanvas,
    };
    try {
      const overlay = new OverlayRenderer(stubCanvas);
      const vp = new ViewportController(640, 400);
      vp.setViewportSize(960, 600);
      vp.resetView(true);
      creatures[0].x = 639.8;
      creatures[0].migrationTimer = 30;
      const trackerVis = new VisualStateTracker();
      trackerVis.sync({ tick: 1, creatures, rigidObjects: [] }, 0.016, false, 2, 1, 640, 400, true, 1, 1);

      for (const zoomTarget of [1, 4.5, 8]) {
        vp.centerOn(75, 30, true);
        vp.zoom = zoomTarget;
        vp.targetZoom = zoomTarget;
        const stats = overlay.render(
          vp,
          'toroidal',
          creatures,
          [],
          1,
          {
            terrain: true,
            nutrients: true,
            pheromones: true,
            hazard: true,
            contours: true,
            grid: false,
            creatures: true,
            sensorRays: true,
            objects: true,
            signals: true,
            particles: true,
            temperature: false,
          },
          { worldX: 10, worldY: 10, active: true },
          { tool: 'probe', radius: 8, strength: 0.5 },
          1,
          creatures[0].id,
          'scientific',
          trackerVis,
          1,
          1,
          'spring',
        );
        if (zoomTarget === 1) {
          assert.equal(stats.visibleCreatures, ALL_BODY_PLANS.length);
        } else {
          assert.ok(stats.visibleCreatures >= 1);
          assert.ok(stats.lod >= 1);
        }
      }
    } finally {
      if (origDoc === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        (globalThis as { document: unknown }).document = origDoc;
      }
    }
  });

  it('tracks field upload dirty revisions and clamps ViewportController zoom on world shrink', () => {
    const eng = new SimulationEngine({ width: 64, height: 48, seed: 4455, preset: 'balanced_oasis', initialPopulation: 0 });
    const g = eng.grid;

    assert.equal(isFieldUploadNeeded(null, -1, g), true);
    assert.equal(isFieldUploadNeeded(g, g.fieldVersion, g), false);
    const vBeforeStep = g.fieldVersion;
    g.step(1.0);
    assert.equal(isFieldUploadNeeded(g, vBeforeStep, g), true);
    assert.equal(isFieldUploadNeeded(g, g.fieldVersion, g), false);

    const vp = new ViewportController(640, 400);
    vp.setViewportSize(1000, 600);
    vp.setZoomLevel(28, 500, 300, true);
    assert.ok(vp.zoom > 20);
    vp.setWorldSize(320, 200);
    assert.ok(vp.zoom <= vp.maxZoom + 1e-9);
    assert.ok(vp.targetZoom <= vp.maxZoom + 1e-9);
  });

  it('freezes paused spines/glow, clamps ViewportController pan during update, wraps toroidal particle rendering, and probes WebGL2 safely', () => {
    const eng = new SimulationEngine({ width: 120, height: 80, seed: 8080, preset: 'balanced_oasis', initialPopulation: 2, initialObjects: 1 });
    const c = eng.creatures[0];
    const obj = eng.rigidObjects[0];

    // 1. Paused freeze on SpinePool and VisualStateTracker (simTimeScale=0, tickDelta=0)
    const pool = new SpinePool();
    pool.beginFrame();
    const s0 = pool.syncCreature(c, 5, 0.016, c.x, c.y, c.angle, 1.0, 120, 80, true);
    pool.endFrame();
    const xBeforePause = s0.x[s0.nodeCount - 1];
    c.attackCooldown = 6;
    pool.beginFrame();
    const sPaused = pool.syncCreature(c, 5, 0.05, c.x, c.y, c.angle, 0, 120, 80, true);
    pool.endFrame();
    assert.equal(sPaused.x[sPaused.nodeCount - 1], xBeforePause);
    assert.equal(sPaused.jawOpen, s0.jawOpen);

    const tracker = new VisualStateTracker();
    tracker.sync({ tick: 5, creatures: [c], rigidObjects: [obj] }, 0.016, false, 1, 1, 120, 80, true, 1, 1);
    obj.pushCount += 1;
    tracker.sync({ tick: 6, creatures: [c], rigidObjects: [obj] }, 0.016, false, 1, 1, 120, 80, true, 1, 1);
    const glowActive = tracker.getObjectPushGlow(obj.id);
    assert.ok(glowActive > 0.5);
    tracker.sync({ tick: 6, creatures: [c], rigidObjects: [obj] }, 0.1, false, 1, 1, 120, 80, true, 1, 0);
    assert.equal(tracker.getObjectPushGlow(obj.id), glowActive);

    // 2. ViewportController panBy & update clamping
    const vp = new ViewportController(120, 80);
    vp.setViewportSize(800, 600);
    vp.setZoomLevel(4, 400, 300, true);
    vp.panBy(1e6, -1e6);
    vp.setZoomLevel(1, 400, 300, false);
    vp.update(0.016);
    assert.ok(Number.isFinite(vp.panX) && Math.abs(vp.panX) < 1e4);

    // 3. ParticleSystem toroidal seam rendering with quantized cached colors
    const ps = new ParticleSystem();
    ps.emitRipple(0.5, 0.5, 180, 14);
    ps.emitMitosis(0.5, 0.5, 120, 1, 3);
    const arcCenters: Array<[number, number]> = [];
    const mockCtx = {
      save() {},
      restore() {},
      beginPath() {},
      arc(x: number, y: number) {
        arcCenters.push([x, y]);
      },
      fill() {},
      stroke() {},
      globalCompositeOperation: 'source-over',
      fillStyle: '#fff',
      strokeStyle: '#fff',
      lineWidth: 1,
    } as unknown as CanvasRenderingContext2D;
    const atlas = new GlowSpriteAtlas();
    ps.render(
      mockCtx,
      vp.getTransform(),
      { minX: -20, minY: -20, maxX: 140, maxY: 100 },
      atlas,
      'cinematic',
      120,
      80,
      true,
    );
    assert.ok(arcCenters.length >= 4, 'Expected primary + toroidal mirrored seam ripple draws');

    // 4. WebGLFieldRenderer falls back cleanly to canvas2d when probe canvas fails without poisoning main canvas
    const origDoc = (globalThis as { document?: unknown }).document;
    const requestedOnMain: string[] = [];
    const mainCanvas = {
      width: 100,
      height: 100,
      addEventListener() {},
      removeEventListener() {},
      getContext(kind: string) {
        requestedOnMain.push(kind);
        if (kind === '2d') {
          return {
            save() {},
            restore() {},
            setTransform() {},
            fillRect() {},
            scale() {},
            drawImage() {},
            beginPath() {},
            moveTo() {},
            lineTo() {},
            stroke() {},
            fillStyle: '#000',
            strokeStyle: '#000',
            lineWidth: 1,
            imageSmoothingEnabled: true,
            imageSmoothingQuality: 'high',
          };
        }
        return null;
      },
    } as unknown as HTMLCanvasElement;

    (globalThis as { document?: unknown }).document = {
      createElement() {
        return {
          width: 0,
          height: 0,
          getContext(kind: string) {
            if (kind === 'webgl2') return null;
            return {
              createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
              putImageData() {},
            };
          },
        };
      },
    };
    try {
      const renderer = new WebGLFieldRenderer(mainCanvas, 16, 12);
      assert.equal(renderer.mode, 'canvas2d');
      assert.equal(requestedOnMain.includes('webgl2'), false, 'Primary canvas must not be locked to webgl2 when probe fails');
      renderer.dispose();
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }

    // 5. H-04: ViewportController.panBy preserves zoomAt focal anchor across pinch/pan updates
    const pinchVp = new ViewportController(640, 400);
    pinchVp.setViewportSize(940, 610);
    pinchVp.setZoomLevel(3, 200, 150, true);
    const anchorBefore = pinchVp.screenToWorld(200, 150);
    pinchVp.zoomAt(1.4, 200, 150, false);
    const targetPanBeforePanBy = { x: pinchVp.targetPanX, y: pinchVp.targetPanY };
    pinchVp.panBy(0, 0);
    assert.ok(Math.abs(pinchVp.targetPanX - targetPanBeforePanBy.x) < 1e-6);
    assert.ok(Math.abs(pinchVp.targetPanY - targetPanBeforePanBy.y) < 1e-6);
    pinchVp.zoomAt(1.2, 200, 150, true);
    const anchorAfterImmediate = pinchVp.screenToWorld(200, 150);
    assert.ok(Math.abs(anchorAfterImmediate.x - anchorBefore.x) < 1e-4);
    assert.ok(Math.abs(anchorAfterImmediate.y - anchorBefore.y) < 1e-4);
  });

  it('reports lost context when both WebGL2 and Canvas2D fail, wraps Canvas2D toroidal contours, and renders NaN-safe OverlayRenderer body plans and dispose()', () => {
    const origDoc = (globalThis as { document?: unknown }).document;

    // 1. WebGLFieldRenderer marks contextLost = true when main canvas returns null for both webgl2 and 2d
    const brokenCanvas = {
      width: 64,
      height: 64,
      addEventListener() {},
      removeEventListener() {},
      getContext() {
        return null;
      },
    } as unknown as HTMLCanvasElement;

    (globalThis as { document?: unknown }).document = {
      createElement() {
        return {
          width: 0,
          height: 0,
          getContext() {
            return null;
          },
        };
      },
    };
    try {
      const brokenRenderer = new WebGLFieldRenderer(brokenCanvas, 16, 12);
      assert.equal(brokenRenderer.isContextLost(), true);
      const dummyEng = new SimulationEngine({ width: 16, height: 12, seed: 12, preset: 'balanced_oasis', initialPopulation: 0 });
      const dummyVp = new ViewportController(16, 12);
      brokenRenderer.render(
        dummyEng.grid,
        dummyVp,
        {
          terrain: true,
          nutrients: true,
          pheromones: true,
          hazard: true,
          contours: true,
          grid: false,
          creatures: true,
          sensorRays: false,
          objects: true,
          signals: true,
          particles: true,
          temperature: false,
        },
        1,
      );
      brokenRenderer.dispose();
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }

    // 2. Canvas2D fallback toroidal contour wrapping at x = 0 seam
    let offscreenPixelsFlat: Uint8ClampedArray | null = null;
    let offscreenPixelsToroidal: Uint8ClampedArray | null = null;
    const makeOffscreenMock = (onPut: (data: Uint8ClampedArray) => void) => ({
      width: 0,
      height: 0,
      getContext() {
        return {
          createImageData: (w: number, h: number) => ({
            data: new Uint8ClampedArray(w * h * 4),
            width: w,
            height: h,
          }),
          putImageData(img: ImageData) {
            onPut(new Uint8ClampedArray(img.data));
          },
        };
      },
    });
    const proxy2dTarget: Record<string, unknown> = {
      measureText: (txt: string) => ({ width: txt.length * 6 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      font: '11px monospace',
      textAlign: 'left',
      lineCap: 'butt',
      lineJoin: 'miter',
    };
    const proxy2d = new Proxy(proxy2dTarget, {
      get(t, prop) {
        if (prop in t) return t[prop as string];
        return () => {};
      },
      set(t, prop, val) {
        t[prop as string] = val;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const okMainCanvas = {
      width: 320,
      height: 240,
      addEventListener() {},
      removeEventListener() {},
      getContext(kind: string) {
        return kind === '2d' ? proxy2d : null;
      },
    } as unknown as HTMLCanvasElement;

    const gridW = 16;
    const gridH = 12;
    const seamEng = new SimulationEngine({
      width: gridW,
      height: gridH,
      seed: 91,
      preset: 'balanced_oasis',
      initialPopulation: 0,
      initialObjects: 0,
    });
    seamEng.grid.nutrients.fill(0.5);
    seamEng.grid.nutrients[15] = 0.0; // Cell at x = 15 (right border) differs from x = 0 (0.5)
    seamEng.grid.syncActivityMasksFromBuffers();
    const layersOn = {
      terrain: false,
      nutrients: true,
      pheromones: false,
      hazard: false,
      contours: true,
      grid: false,
      creatures: true,
      sensorRays: false,
      objects: true,
      signals: true,
      particles: false,
      temperature: false,
    };
    const vp16 = new ViewportController(gridW, gridH);
    vp16.setViewportSize(320, 240);

    (globalThis as { document?: unknown }).document = {
      createElement() {
        return makeOffscreenMock((d) => {
          offscreenPixelsToroidal = d;
        });
      },
    };
    try {
      const c2dRenderer = new WebGLFieldRenderer(okMainCanvas, gridW, gridH);
      assert.equal(c2dRenderer.mode, 'canvas2d');
      seamEng.grid.boundary = 'toroidal';
      seamEng.grid.fieldVersion++;
      c2dRenderer.render(seamEng.grid, vp16, layersOn, 1);

      const torPix = offscreenPixelsToroidal!;
      // Re-render uniform row (no seam contrast at x = 15) with new mock capture
      (globalThis as { document?: unknown }).document = {
        createElement() {
          return makeOffscreenMock((d) => {
            offscreenPixelsFlat = d;
          });
        },
      };
      const flatRenderer = new WebGLFieldRenderer(okMainCanvas, gridW, gridH);
      seamEng.grid.nutrients[15] = 0.5;
      seamEng.grid.fieldVersion++;
      flatRenderer.render(seamEng.grid, vp16, layersOn, 1);
      const flatPix = offscreenPixelsFlat!;
      // Pixel at x=0, y=0 has contour boost in toroidal mode due to x=15 neighbor difference (0.0 vs 0.5)
      assert.ok(torPix[0] > flatPix[0], 'Toroidal Canvas2D contour should wrap across x = 0 seam');
      c2dRenderer.dispose();
      flatRenderer.dispose();
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }

    // 3. OverlayRenderer: NaN hue/energy safety, all 20 BodyPlans render without errors at LOD 1, and dispose() cleans up
    const overlay = new OverlayRenderer(okMainCanvas);
    const rng = new SeededRNG(42);
    let nId = 1;
    const plans: Array<typeof ALL_BODY_PLANS[number]> = [...ALL_BODY_PLANS];
    const tracker = new VisualStateTracker();
    const vpRender = new ViewportController(64, 48);
    vpRender.setViewportSize(640, 480);
    vpRender.setZoomLevel(1, 320, 240, true); // scale = 10 => LOD 1

    const testCreatures = plans.map((plan, idx) => {
      const gen = normalizeGenomeV2({
        ...createStarterGenome(rng, `SP${idx}`, `g-${idx}`, idx * 30, { nextId: () => nId++ }, 'herbivore'),
        bodyPlan: plan,
      });
      if (idx === 0) {
        gen.hue = Number.NaN;
      }
      const c = new Creature({
        id: idx + 1,
        x: 20 + idx * 2,
        y: 24,
        angle: 0,
        energy: idx === 0 ? Number.NaN : 50,
        maxAge: 2000,
        genome: gen,
      });
      return c;
    });
    tracker.sync({ tick: 1, creatures: testCreatures, rigidObjects: [] }, 0.016, false, 1, 1, 64, 48, true, 1, 1);
    const stats = overlay.render(
      vpRender,
      'toroidal',
      testCreatures,
      [],
      1,
      layersOn,
      { worldX: 0.5, worldY: 0.5, active: true },
      { tool: 'nutrients', radius: 6, strength: 0.5 },
      1,
      1,
      'scientific',
      tracker,
      1,
      1,
      'spring',
    );
    assert.equal(stats.lod, 1);
    assert.equal(stats.visibleCreatures, plans.length);
    overlay.dispose();

    // 4. ViewportController preserves exact world center when toggling between windowed and fullscreen dimensions
    const vpResize = new ViewportController(1920, 1200);
    vpResize.setViewportSize(1024, 680);
    vpResize.setZoomLevel(4.5, 512, 340, true);
    vpResize.panBy(110, -70);
    const worldCenterBefore = vpResize.screenToWorld(512, 340);

    vpResize.setViewportSize(1920, 1080);
    const worldCenterAfter = vpResize.screenToWorld(960, 540);
    assert.ok(Math.abs(worldCenterBefore.x - worldCenterAfter.x) < 0.05, `center X drifted: ${worldCenterBefore.x} vs ${worldCenterAfter.x}`);
    assert.ok(Math.abs(worldCenterBefore.y - worldCenterAfter.y) < 0.05, `center Y drifted: ${worldCenterBefore.y} vs ${worldCenterAfter.y}`);

    const vp4x = new ViewportController(2560, 1600);
    assert.ok(vp4x.maxZoom >= 100 && vp4x.maxZoom <= 120, `expected 4x maxZoom ~112, got ${vp4x.maxZoom}`);
  });

  it('supports v0.9 daylight, disturbance, flow chevrons, pathogen rings, and zero shadowBlur', () => {
    const overlaySrc = fs.readFileSync(path.resolve(import.meta.dirname, 'OverlayRenderer.ts'), 'utf8');
    const particleSrc = fs.readFileSync(path.resolve(import.meta.dirname, 'ParticleSystem.ts'), 'utf8');
    assert.equal(/shadowBlur/.test(overlaySrc), false);
    assert.equal(/shadowBlur/.test(particleSrc), false);

    const ctx2d = new Proxy(
      {
        measureText: (txt: string) => ({ width: txt.length * 6 }),
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        fillStyle: '#000',
        strokeStyle: '#000',
        lineWidth: 1,
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        font: '11px monospace',
        textAlign: 'left',
        lineCap: 'butt',
        lineJoin: 'miter',
      } as Record<string, unknown>,
      {
        get(t, p) {
          return p in t ? t[p as string] : () => {};
        },
        set(t, p, v) {
          t[p as string] = v;
          return true;
        },
      },
    ) as unknown as CanvasRenderingContext2D;

    const canvas = {
      width: 640,
      height: 400,
      addEventListener() {},
      removeEventListener() {},
      getContext(kind: string) {
        return kind === '2d' ? ctx2d : null;
      },
    } as unknown as HTMLCanvasElement;

    const origDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement() {
        return {
          width: 64,
          height: 48,
          getContext: () => ctx2d,
        };
      },
    };
    try {
      const eng = new SimulationEngine({
        width: 64,
        height: 48,
        seed: 77,
        preset: 'balanced_oasis',
        initialPopulation: 4,
        initialObjects: 0,
      });
      eng.creatures[0].pathogenLoad = 0.65;

      const field = new WebGLFieldRenderer(canvas, eng.grid.cols, eng.grid.rows);
      const vp = new ViewportController(64, 48);
      vp.setViewportSize(640, 400);
      vp.setZoomLevel(0.4, 320, 200, true);
      const layers = {
        terrain: true,
        nutrients: true,
        pheromones: false,
        hazard: true,
        contours: false,
        grid: false,
        creatures: true,
        sensorRays: false,
        objects: false,
        signals: false,
        particles: false,
        temperature: false,
      };
      const drawn = field.render(eng.grid, vp, layers, 1, 'cinematic', 0.25, 1, 0.8, true);
      assert.equal(drawn, true);
      assert.equal(field.render(eng.grid, vp, layers, 1, 'cinematic', 0.25, 1, 0.8, false), false);
      // Localized disturbance tint redraws and shades differently inside vs outside zone in Canvas2D fallback
      assert.equal(field.render(eng.grid, vp, layers, 1, 'cinematic', 1.0, 2, 0.9, false, 8, 8, 10), true);
      assert.equal(field.render(eng.grid, vp, layers, 1, 'cinematic', 1.0, 2, 0.9, false, 8, 8, 10), false);

      const overlay = new OverlayRenderer(canvas);
      const stats = overlay.render(
        vp,
        eng.grid.boundary,
        eng.creatures,
        eng.rigidObjects,
        eng.tick,
        layers,
        { worldX: 0, worldY: 0, active: false },
        { tool: 'probe', radius: 5, strength: 0.5 },
        1,
        null,
        'scientific',
        null,
        1,
        1,
        'summer',
        undefined,
        'night',
        { kind: 'drought', remainingTicks: 60, durationTicks: 150, intensity: 0.8, cooldownTicks: 0 },
        eng.grid,
      );
      assert.ok(stats.visibleCreatures > 0);
      field.dispose();
      overlay.dispose();
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it('supports v0.11 fitMargin camera lock, symbiosis/disease FX, dormant rings, localized shock ring, nocturnal glow, and cycleMeta micro-bar', () => {
    // 1. ViewportController.setFitMargin locks world center
    const vpMargin = new ViewportController(1920, 1200);
    vpMargin.setViewportSize(1280, 760);
    vpMargin.setZoomLevel(4.2, 640, 380, true);
    vpMargin.panBy(95, -55);
    const centerBefore = vpMargin.screenToWorld(640, 380);
    vpMargin.setFitMargin(0.99);
    const centerAfterGlass = vpMargin.screenToWorld(640, 380);
    assert.ok(Math.abs(centerBefore.x - centerAfterGlass.x) < 0.05);
    assert.ok(Math.abs(centerBefore.y - centerAfterGlass.y) < 0.05);
    vpMargin.setFitMargin(0.94);
    const centerRestored = vpMargin.screenToWorld(640, 380);
    assert.ok(Math.abs(centerBefore.x - centerRestored.x) < 0.05);
    assert.ok(Math.abs(centerBefore.y - centerRestored.y) < 0.05);

    // 2. ParticleSystem emitSymbiosisRipple & emitDiseaseDeath within MAX_PARTICLES and expire cleanly
    const ps = new ParticleSystem();
    ps.emitSymbiosisRipple(20, 20, 1.2);
    assert.equal(ps.count, 2);
    ps.emitDiseaseDeath(30, 30, 1.0, 6);
    assert.equal(ps.count, 9);
    for (let i = 0; i < 40; i++) {
      ps.update(0.05);
    }
    assert.equal(ps.count, 0);

    // 3. VisualStateTracker emits FX on lastSymbiosisTick advance and lastDamageSource === 'disease' death
    const eng = new SimulationEngine({
      width: 120,
      height: 80,
      seed: 1122,
      preset: 'balanced_oasis',
      initialPopulation: 4,
      initialObjects: 0,
    });
    const tracker = new VisualStateTracker();
    tracker.sync({ tick: 10, creatures: eng.creatures, rigidObjects: [] }, 0.016, true, 1, 1);

    const symCreature = eng.creatures[0];
    const sickCreature = eng.creatures[1];
    symCreature.lastSymbiosisTick = 11;
    sickCreature.lastDamageSource = 'disease';
    tracker.sync({ tick: 11, creatures: eng.creatures, rigidObjects: [] }, 0.016, true, 1, 1);
    assert.ok(tracker.particles.count >= 2, 'Expected symbiosis ripple on tick advance');

    const countBeforeDeath = tracker.particles.count;
    eng.creatures.splice(1, 1);
    tracker.sync({ tick: 12, creatures: eng.creatures, rigidObjects: [] }, 0.016, true, 1, 1);
    assert.ok(tracker.particles.count > countBeforeDeath, 'Expected disease spore burst on disease death');

    // 4. OverlayRenderer renders localized disturbance ring, dormant rings, nocturnal bioluminescence, migration ticks, and cycleMeta
    const fillRectCalls: Array<[number, number, number, number]> = [];
    const arcCalls: number[] = [];
    const ctx2d = new Proxy(
      {
        measureText: (txt: string) => ({ width: txt.length * 6 }),
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
        fillRect(x: number, y: number, w: number, h: number) {
          fillRectCalls.push([x, y, w, h]);
        },
        arc(_x: number, _y: number, r: number) {
          arcCalls.push(r);
        },
        fillStyle: '#000',
        strokeStyle: '#000',
        lineWidth: 1,
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        font: '11px monospace',
        textAlign: 'left',
        lineCap: 'butt',
        lineJoin: 'miter',
      } as Record<string, unknown>,
      {
        get(t, p) {
          return p in t ? t[p as string] : () => {};
        },
        set(t, p, v) {
          t[p as string] = v;
          return true;
        },
      },
    ) as unknown as CanvasRenderingContext2D;

    const canvas = {
      width: 960,
      height: 600,
      getContext(kind: string) {
        return kind === '2d' ? ctx2d : null;
      },
    } as unknown as HTMLCanvasElement;
    const origDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement() {
        return { width: 64, height: 64, getContext: () => ctx2d };
      },
    };
    try {
      const overlay = new OverlayRenderer(canvas);
      const vp = new ViewportController(120, 80);
      vp.setViewportSize(960, 600);
      eng.creatures[0].dormant = true;
      eng.creatures[0].migrationTimer = 25;
      eng.creatures[0].genome.bioluminescence = 0.85;
      const layersOn = {
        terrain: true,
        nutrients: true,
        pheromones: true,
        hazard: true,
        contours: true,
        grid: false,
        creatures: true,
        sensorRays: false,
        objects: true,
        signals: true,
        particles: true,
        temperature: false,
      };
      for (const zoomTarget of [0.85, 2.5, 5.0]) {
        vp.setZoomLevel(zoomTarget, 480, 300, true);
        const stats = overlay.render(
          vp,
          'toroidal',
          eng.creatures,
          [],
          12,
          layersOn,
          { worldX: 10, worldY: 10, active: false },
          { tool: 'probe', radius: 6, strength: 0.5 },
          1,
          null,
          'cinematic',
          tracker,
          1,
          1,
          'autumn',
          undefined,
          'night',
          {
            kind: 'toxic_bloom',
            intensity: 0.8,
            remainingTicks: 100,
            durationTicks: 160,
            cooldownTicks: 0,
            centerX: 10,
            centerY: 10,
            radius: 28,
          },
          eng.grid,
          { seasonPhase: 0.62, daylight: 0.15, circadianProgress: 0.78, badgeLeftOffsetPx: 24 },
        );
        assert.ok(stats.visibleCreatures > 0);
      }
      assert.ok(fillRectCalls.some(([, , , h]) => h === 3), 'Expected 3px cycleMeta progress micro-bar');
      assert.ok(arcCalls.length > 0, 'Expected ring/arc draws for disturbance & dormant organisms');
      overlay.dispose();
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it('B1.1 & B1.2: balances ctx.save/restore stack, keeps source-over blend on overview rigid objects, and guards NaN/zero inputs', () => {
    const createValidatingCtx = () => {
      const stack: Array<{ globalCompositeOperation: string; globalAlpha: number }> = [];
      let underflows = 0;
      const nonFiniteCalls: string[] = [];
      const compositeOnFill: string[] = [];
      let arcCount = 0;
      const checkNums = (fnName: string, nums: unknown[]) => {
        for (let i = 0; i < nums.length; i++) {
          const v = nums[i];
          if (typeof v === 'number' && !Number.isFinite(v)) {
            nonFiniteCalls.push(`${fnName}[${i}]=${String(v)}`);
          }
        }
      };
      const raw: Record<string, unknown> = {
        save() {
          stack.push({
            globalCompositeOperation: String(raw.globalCompositeOperation),
            globalAlpha: Number(raw.globalAlpha),
          });
        },
        restore() {
          const top = stack.pop();
          if (!top) {
            underflows++;
          } else {
            raw.globalCompositeOperation = top.globalCompositeOperation;
            raw.globalAlpha = top.globalAlpha;
          }
        },
        setTransform(...args: unknown[]) {
          checkNums('setTransform', args);
        },
        clearRect(...args: unknown[]) {
          checkNums('clearRect', args);
        },
        fillRect(...args: unknown[]) {
          checkNums('fillRect', args);
        },
        strokeRect(...args: unknown[]) {
          checkNums('strokeRect', args);
        },
        rect(...args: unknown[]) {
          checkNums('rect', args);
        },
        moveTo(...args: unknown[]) {
          checkNums('moveTo', args);
        },
        lineTo(...args: unknown[]) {
          checkNums('lineTo', args);
        },
        quadraticCurveTo(...args: unknown[]) {
          checkNums('quadraticCurveTo', args);
        },
        bezierCurveTo(...args: unknown[]) {
          checkNums('bezierCurveTo', args);
        },
        arc(...args: unknown[]) {
          arcCount++;
          checkNums('arc', args);
        },
        ellipse(...args: unknown[]) {
          checkNums('ellipse', args);
        },
        translate(...args: unknown[]) {
          checkNums('translate', args);
        },
        rotate(...args: unknown[]) {
          checkNums('rotate', args);
        },
        fillText(...args: unknown[]) {
          checkNums('fillText', args.slice(1));
        },
        drawImage(...args: unknown[]) {
          checkNums('drawImage', args.slice(1));
        },
        fill() {
          compositeOnFill.push(String(raw.globalCompositeOperation));
        },
        stroke() {
          compositeOnFill.push(String(raw.globalCompositeOperation));
        },
        measureText: (txt: string) => ({ width: txt.length * 6 }),
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        fillStyle: '#000',
        strokeStyle: '#000',
        lineWidth: 1,
        font: '11px monospace',
        textAlign: 'left',
        lineCap: 'butt',
        lineJoin: 'miter',
      };
      const proxy = new Proxy(raw, {
        get(t, p) {
          return p in t ? t[p as string] : () => {};
        },
        set(t, p, v) {
          t[p as string] = v;
          return true;
        },
      }) as unknown as CanvasRenderingContext2D;
      return {
        proxy,
        getDepth: () => stack.length,
        getUnderflows: () => underflows,
        nonFiniteCalls,
        compositeOnFill,
        getArcCount: () => arcCount,
      };
    };

    const strict = createValidatingCtx();
    const canvas = {
      width: 960,
      height: 600,
      getContext: (kind: string) => (kind === '2d' ? strict.proxy : null),
    } as unknown as HTMLCanvasElement;
    const origDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({ width: 96, height: 96, getContext: () => strict.proxy }),
    };

    try {
      const eng = new SimulationEngine({
        width: 640,
        height: 400,
        seed: 99,
        preset: 'balanced_oasis',
        initialPopulation: 3,
        initialObjects: 2,
      });
      const layersOn = {
        terrain: true,
        nutrients: true,
        pheromones: true,
        hazard: true,
        contours: true,
        grid: false,
        creatures: true,
        sensorRays: false,
        objects: true,
        signals: false,
        particles: false,
        temperature: false,
      };
      const overlay = new OverlayRenderer(canvas);
      const vp = new ViewportController(640, 400);
      vp.setViewportSize(960, 600);
      vp.setZoomLevel(0.65, 480, 300, true); // scale ~ 0.92 (< 1.35 and < 2.2)
      assert.ok(vp.getTransform().scale < 1.35);

      // B1.1: Non-empty rigidObjects at scale < 2.2 must leave stack depth at 0 and keep source-over blend
      overlay.render(
        vp,
        'toroidal',
        eng.creatures,
        eng.rigidObjects,
        1,
        layersOn,
        { worldX: 0, worldY: 0, active: false },
        { tool: 'probe', radius: 5, strength: 0.5 },
        1,
        null,
        'cinematic',
        null,
        1,
        1,
        'spring',
      );
      assert.equal(strict.getDepth(), 0, 'Canvas2D save/restore stack must remain balanced at depth 0');
      assert.equal(strict.getUnderflows(), 0, 'Canvas2D restore must not underflow');
      assert.ok(strict.compositeOnFill.length > 0);
      assert.ok(
        strict.compositeOnFill.every((op) => op === 'source-over'),
        `Expected all overview rigid/creature fills under source-over, got: ${strict.compositeOnFill.join(',')}`,
      );

      // B1.2: NaN energy/alpha/bodyAspect/symmetry/limbCount & zero/NaN dpr must not drop glyphs or emit NaN draw args
      const broken = eng.creatures[0];
      broken.x = 320;
      broken.y = 200;
      broken.energy = Number.NaN;
      broken.genome.bodyAspect = 0;
      broken.genome.symmetryOrder = Number.NaN;
      broken.genome.limbCount = Number.NaN;
      for (const plan of ALL_BODY_PLANS) {
        broken.traits.bodyPlan = plan;
        for (const z of [0.65, 1.5, 4.0]) {
          vp.setZoomLevel(z, 480, 300, true);
          const beforeOps = strict.compositeOnFill.length;
          const stats = overlay.render(
            vp,
            'toroidal',
            [broken],
            eng.rigidObjects,
            2,
            layersOn,
            { worldX: 0, worldY: 0, active: false },
            { tool: 'probe', radius: 5, strength: 0.5 },
            0,
            null,
            'scientific',
            null,
            Number.NaN,
            Number.NaN,
            'spring',
          );
          assert.equal(stats.visibleCreatures, 1, `Expected NaN-energy ${plan} at zoom ${z} to remain visible`);
          assert.ok(strict.compositeOnFill.length > beforeOps, `Expected NaN-energy ${plan} at zoom ${z} to draw`);
        }
      }
      assert.deepEqual(strict.nonFiniteCalls, []);
      assert.equal(strict.getDepth(), 0);
      overlay.dispose();
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it('B1.3: flags contextLost when Canvas2D offscreenCtx fails and enforces WebGL2 MAX_TEXTURE_SIZE, activeTexture, and dpr/cellScale renderKey', () => {
    const origDoc = (globalThis as { document?: unknown }).document;

    // 1. Canvas2D fallback with null offscreenCtx must set contextLost = true
    const dummyMainCtx = {
      save() {},
      restore() {},
      setTransform() {},
      fillRect() {},
      scale() {},
      drawImage() {},
    };
    const mainCanvas2dOnly = {
      width: 320,
      height: 200,
      addEventListener() {},
      removeEventListener() {},
      getContext: (kind: string) => (kind === '2d' ? dummyMainCtx : null),
    } as unknown as HTMLCanvasElement;
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({
        width: 0,
        height: 0,
        getContext: () => null,
      }),
    };
    try {
      const brokenFallback = new WebGLFieldRenderer(mainCanvas2dOnly, 16, 16);
      assert.equal(brokenFallback.mode, 'canvas2d');
      assert.equal(brokenFallback.isContextLost(), true);
      brokenFallback.dispose();
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }

    // 2. WebGL2 runtime path: activeTexture, MAX_TEXTURE_SIZE on resize, dpr/cellScale renderKey, and onContextLost handle clearing
    let lostFlag = false;
    let activeTexCalls: number[] = [];
    let uploadedDims: Array<[number, number]> = [];
    let drawArraysCount = 0;
    const listeners = new Map<string, Array<(e: unknown) => void>>();
    const mockGl: Record<string, unknown> = {
      VERTEX_SHADER: 0x8b31,
      FRAGMENT_SHADER: 0x8b30,
      COMPILE_STATUS: 0x8b81,
      LINK_STATUS: 0x8b82,
      ARRAY_BUFFER: 0x8892,
      STATIC_DRAW: 0x88e4,
      FLOAT: 0x1406,
      TEXTURE0: 0x84c0,
      TEXTURE1: 0x84c1,
      TEXTURE2: 0x84c2,
      TEXTURE_2D: 0x0de1,
      TEXTURE_MIN_FILTER: 0x2801,
      TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802,
      TEXTURE_WRAP_T: 0x2803,
      LINEAR: 0x2601,
      NEAREST: 0x2600,
      REPEAT: 0x2901,
      CLAMP_TO_EDGE: 0x812f,
      UNPACK_ALIGNMENT: 0x0cf5,
      RGBA: 0x1908,
      UNSIGNED_BYTE: 0x1401,
      TRIANGLE_STRIP: 0x0005,
      MAX_TEXTURE_SIZE: 0x0d33,
      isContextLost: () => lostFlag,
      getParameter: (p: number) => (p === 0x0d33 ? 256 : 0),
      createShader: () => ({}),
      shaderSource() {},
      compileShader() {},
      getShaderParameter: () => true,
      getShaderInfoLog: () => '',
      deleteShader() {},
      createProgram: () => ({}),
      attachShader() {},
      linkProgram() {},
      getProgramParameter: () => true,
      getProgramInfoLog: () => '',
      deleteProgram() {},
      createVertexArray: () => ({}),
      bindVertexArray() {},
      deleteVertexArray() {},
      createBuffer: () => ({}),
      bindBuffer() {},
      bufferData() {},
      deleteBuffer() {},
      enableVertexAttribArray() {},
      vertexAttribPointer() {},
      pixelStorei() {},
      createTexture: () => ({}),
      deleteTexture() {},
      activeTexture(unit: number) {
        activeTexCalls.push(unit);
      },
      bindTexture() {},
      texParameteri() {},
      texImage2D(_t: number, _l: number, _i: number, w: number, h: number) {
        uploadedDims.push([w, h]);
      },
      texSubImage2D() {},
      getUniformLocation: (_p: unknown, name: string) => ({ name }),
      viewport() {},
      useProgram() {},
      uniform1i() {},
      uniform1f() {},
      uniform2f() {},
      uniform3f() {},
      drawArrays() {
        drawArraysCount++;
      },
      getExtension: () => ({ loseContext() {} }),
    };

    const glCanvas = {
      width: 640,
      height: 400,
      addEventListener(type: string, cb: (e: unknown) => void) {
        const arr = listeners.get(type) ?? [];
        arr.push(cb);
        listeners.set(type, arr);
      },
      removeEventListener(type: string, cb: (e: unknown) => void) {
        const arr = listeners.get(type) ?? [];
        listeners.set(type, arr.filter((x) => x !== cb));
      },
      getContext: (kind: string) => (kind === 'webgl2' ? mockGl : null),
    } as unknown as HTMLCanvasElement;

    (globalThis as { document?: unknown }).document = {
      createElement: () => ({
        width: 1,
        height: 1,
        getContext: (kind: string) => (kind === 'webgl2' ? mockGl : null),
      }),
    };
    try {
      const glRenderer = new WebGLFieldRenderer(glCanvas, 32, 32);
      assert.equal(glRenderer.mode, 'webgl2');
      const engSmall = new SimulationEngine({ width: 64, height: 64, seed: 5, preset: 'balanced_oasis', cellScale: 2, initialPopulation: 0, initialObjects: 0 });
      const vp = new ViewportController(64, 64);
      vp.setViewportSize(640, 400);
      const layers = {
        terrain: true,
        nutrients: true,
        pheromones: false,
        hazard: false,
        contours: false,
        grid: false,
        creatures: true,
        sensorRays: false,
        objects: false,
        signals: false,
        particles: false,
        temperature: false,
      };
      assert.equal(glRenderer.render(engSmall.grid, vp, layers, 1.0, 'cinematic'), true);
      const drawsAfter1 = drawArraysCount;
      // Changing DPR without changing canvas dimensions must invalidate renderKey and redraw
      assert.equal(glRenderer.render(engSmall.grid, vp, layers, 1.5, 'cinematic'), true);
      assert.equal(drawArraysCount, drawsAfter1 + 1);

      // Resizing to grid larger than MAX_TEXTURE_SIZE (256) must NOT invoke texImage2D(512, 32) and must flag contextLost
      activeTexCalls = [];
      uploadedDims = [];
      const engTooBig = new SimulationEngine({ width: 512, height: 64, seed: 6, preset: 'balanced_oasis', cellScale: 1, initialPopulation: 0, initialObjects: 0 });
      assert.equal(glRenderer.render(engTooBig.grid, vp, layers, 1.0, 'cinematic'), false);
      assert.equal(glRenderer.isContextLost(), true);
      assert.ok(uploadedDims.every(([w, h]) => w <= 256 && h <= 256));

      // Verify activeTexture was called before texImage2D on valid resize
      const glRenderer2 = new WebGLFieldRenderer(glCanvas, 32, 32);
      activeTexCalls = [];
      const engMedium = new SimulationEngine({ width: 128, height: 128, seed: 7, preset: 'balanced_oasis', cellScale: 2, initialPopulation: 0, initialObjects: 0 });
      assert.equal(glRenderer2.render(engMedium.grid, vp, layers, 1.0, 'cinematic'), true);
      assert.ok(activeTexCalls.includes(0x84c0) && activeTexCalls.includes(0x84c1) && activeTexCalls.includes(0x84c2));

      // Trigger webglcontextlost and verify stale state cleared cleanly
      lostFlag = true;
      for (const cb of listeners.get('webglcontextlost') ?? []) {
        cb({ preventDefault() {} });
      }
      assert.equal(glRenderer2.isContextLost(), true);

      glRenderer.dispose();
      glRenderer2.dispose();
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it('B3.pre.1: culls creatures via SpatialHash when zoomed in and handles >1024 glyphs in ensureGlyphCap', () => {
    const stack: number[] = [];
    const nonFinite: string[] = [];
    let fillCount = 0;
    const raw: Record<string, unknown> = {
      save() {
        stack.push(1);
      },
      restore() {
        stack.pop();
      },
      setTransform() {},
      clearRect() {},
      fillRect() {},
      strokeRect() {},
      rect() {},
      moveTo(...a: unknown[]) {
        for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) nonFinite.push(`moveTo:${v}`);
      },
      lineTo(...a: unknown[]) {
        for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) nonFinite.push(`lineTo:${v}`);
      },
      arc(...a: unknown[]) {
        for (const v of a) if (typeof v === 'number' && !Number.isFinite(v)) nonFinite.push(`arc:${v}`);
      },
      ellipse() {},
      fill() {
        fillCount++;
      },
      stroke() {},
      measureText: (t: string) => ({ width: t.length * 6 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
    };
    const proxy = new Proxy(raw, {
      get: (t, p) => (p in t ? t[p as string] : () => {}),
      set: (t, p, v) => {
        t[p as string] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const canvas = {
      width: 960,
      height: 600,
      getContext: (k: string) => (k === '2d' ? proxy : null),
    } as unknown as HTMLCanvasElement;
    const origDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({ width: 96, height: 96, getContext: () => proxy }),
    };

    try {
      const overlay = new OverlayRenderer(canvas);
      const eng = new SimulationEngine({
        width: 640,
        height: 400,
        seed: 71,
        preset: 'balanced_oasis',
        initialPopulation: 30,
        initialObjects: 0,
      });
      const sh = eng.getSpatialHash();
      sh.clear();
      sh.ensureCapacity(eng.creatures.length);
      for (let i = 0; i < eng.creatures.length; i++) {
        const c = eng.creatures[i];
        const inCenter = i < 12;
        c.x = inCenter ? 310 + (i % 4) * 5 : 20 + (i % 6) * 4;
        c.y = inCenter ? 195 + Math.floor(i / 4) * 4 : 20;
        c.prevX = c.x;
        c.prevY = c.y;
        sh.insert(i, c.x, c.y);
      }

      const vp = new ViewportController(640, 400);
      vp.setViewportSize(960, 600);
      vp.setZoomLevel(4.0, 480, 300, true);
      const layersOn = {
        terrain: false,
        nutrients: false,
        pheromones: false,
        hazard: false,
        contours: false,
        grid: false,
        creatures: true,
        sensorRays: false,
        objects: false,
        signals: false,
        particles: false,
        temperature: false,
      };
      const culledStats = overlay.render(
        vp,
        'toroidal',
        eng.creatures,
        [],
        1,
        layersOn,
        { worldX: 0, worldY: 0, active: false },
        { tool: 'probe', radius: 5, strength: 0.5 },
        1,
        null,
        'cinematic',
        null,
        0,
        1,
        'spring',
        sh,
      );
      assert.equal(culledStats.visibleCreatures, 12);
      assert.equal(stack.length, 0);

      // >1024 creatures overview glyph pool growth check
      const baseGenome = eng.creatures[0].genome;
      const crowd: Creature[] = [];
      for (let i = 0; i < 1200; i++) {
        crowd.push(
          new Creature({
            id: 50000 + i,
            x: 40 + (i % 40) * 14,
            y: 40 + Math.floor(i / 40) * 10,
            angle: (i * 0.3) % (Math.PI * 2),
            maxAge: 1000,
            genome: { ...baseGenome, hue: (i * 19) % 360 },
          }),
        );
      }
      vp.setZoomLevel(0.65, 480, 300, true);
      fillCount = 0;
      const crowdStats = overlay.render(
        vp,
        'toroidal',
        crowd,
        [],
        2,
        layersOn,
        { worldX: 0, worldY: 0, active: false },
        { tool: 'probe', radius: 5, strength: 0.5 },
        1,
        null,
        'cinematic',
      );
      assert.equal(crowdStats.visibleCreatures, 1200);
      assert.ok(fillCount > 0);
      assert.equal(stack.length, 0);
      assert.deepEqual(nonFinite, []);
      overlay.dispose();
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it('B3.pre.2: draws diagonal corner toroidal ghosts (shiftX, shiftY) for dormant, pathogen, biolum, and migration wake', () => {
    const arcs: Array<[number, number]> = [];
    const drawImageCenters: Array<[number, number]> = [];
    const moveTos: Array<[number, number]> = [];
    const raw: Record<string, unknown> = {
      save() {},
      restore() {},
      setTransform() {},
      clearRect() {},
      fillRect() {},
      strokeRect() {},
      rect() {},
      moveTo(x: number, y: number) {
        moveTos.push([x, y]);
      },
      arc(x: number, y: number) {
        arcs.push([x, y]);
      },
      drawImage(...args: unknown[]) {
        if (args.length >= 9) {
          drawImageCenters.push([Number(args[5]) + Number(args[7]) * 0.5, Number(args[6]) + Number(args[8]) * 0.5]);
        } else if (args.length >= 5) {
          drawImageCenters.push([Number(args[1]) + Number(args[3]) * 0.5, Number(args[2]) + Number(args[4]) * 0.5]);
        }
      },
      measureText: (t: string) => ({ width: t.length * 6 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
    };
    const proxy = new Proxy(raw, {
      get: (t, p) => (p in t ? t[p as string] : () => {}),
      set: (t, p, v) => {
        t[p as string] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const canvas = {
      width: 120,
      height: 80,
      getContext: (k: string) => (k === '2d' ? proxy : null),
    } as unknown as HTMLCanvasElement;
    const origDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({ width: 576, height: 480, getContext: () => proxy }),
    };

    try {
      const overlay = new OverlayRenderer(canvas);
      const vp = new ViewportController(120, 80);
      vp.setViewportSize(120, 80); // scale = 1.0 (overview batched path)
      const eng = new SimulationEngine({
        width: 120,
        height: 80,
        seed: 19,
        preset: 'balanced_oasis',
        initialPopulation: 1,
        initialObjects: 0,
      });
      const c = eng.creatures[0];
      c.x = 1;
      c.y = 1;
      c.prevX = 1;
      c.prevY = 1;
      c.angle = 0;
      c.prevAngle = 0;
      c.traits.bodyPlan = 'serpent'; // elongated capsule glyph (no arc in body glyph)
      const layersOn = {
        terrain: false,
        nutrients: false,
        pheromones: false,
        hazard: false,
        contours: false,
        grid: false,
        creatures: true,
        sensorRays: false,
        objects: false,
        signals: true,
        particles: false,
        temperature: false,
      };
      const nearCorner = ([x, y]: [number, number]) => x > 115 && y > 75;

      c.dormant = false;
      c.pathogenLoad = 0;
      c.migrationTimer = 0;
      c.genome.bioluminescence = 0;
      overlay.render(
        vp,
        'toroidal',
        [c],
        [],
        1,
        layersOn,
        { worldX: 0, worldY: 0, active: false },
        { tool: 'probe', radius: 5, strength: 0.5 },
        1,
        null,
        'cinematic',
        null,
        0,
        1,
        'spring',
        undefined,
        'night',
        undefined,
        eng.grid,
        { seasonPhase: 0.5, daylight: 0.1, circadianProgress: 0.8 },
      );
      const baseCornerArcs = arcs.filter(nearCorner).length;
      const baseCornerMoves = moveTos.filter(nearCorner).length;

      arcs.length = 0;
      drawImageCenters.length = 0;
      moveTos.length = 0;

      c.dormant = true;
      c.pathogenLoad = 0.8;
      c.migrationTimer = 30;
      c.genome.bioluminescence = 0;
      overlay.render(
        vp,
        'toroidal',
        [c],
        [],
        2,
        layersOn,
        { worldX: 0, worldY: 0, active: false },
        { tool: 'probe', radius: 5, strength: 0.5 },
        1,
        null,
        'cinematic',
        null,
        0,
        1,
        'spring',
        undefined,
        'night',
        undefined,
        eng.grid,
        { seasonPhase: 0.5, daylight: 0.1, circadianProgress: 0.8 },
      );
      const cornerArcsDelta = arcs.filter(nearCorner).length - baseCornerArcs;
      const cornerMovesDelta = moveTos.filter(nearCorner).length - baseCornerMoves;
      assert.ok(cornerArcsDelta >= 2, `Expected dormant + pathogen diagonal corner arcs >= 2, got ${cornerArcsDelta}`);
      assert.ok(cornerMovesDelta >= 1, `Expected migration wake diagonal corner move >= 1, got ${cornerMovesDelta}`);

      drawImageCenters.length = 0;
      c.dormant = false;
      c.genome.bioluminescence = 0.9;
      overlay.render(
        vp,
        'toroidal',
        [c],
        [],
        3,
        layersOn,
        { worldX: 0, worldY: 0, active: false },
        { tool: 'probe', radius: 5, strength: 0.5 },
        1,
        null,
        'cinematic',
        null,
        0,
        1,
        'spring',
        undefined,
        'night',
        undefined,
        eng.grid,
        { seasonPhase: 0.5, daylight: 0.1, circadianProgress: 0.8 },
      );
      const cornerGlows = drawImageCenters.filter(nearCorner).length;
      assert.ok(cornerGlows >= 1, `Expected biolum diagonal corner drawImage >= 1, got ${cornerGlows}`);
      overlay.dispose();
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it('B3.pre.3: GlowSpriteAtlas handles hue wrapping/NaN, restores ctx.globalAlpha on drawGlow, and releases sheet on dispose', () => {
    const createdCanvases: Array<{ width: number; height: number }> = [];
    const drawImageCalls: number[] = [];
    const rawCtx: Record<string, unknown> = {
      globalAlpha: 1,
      clearRect() {},
      fillRect() {},
      createRadialGradient: () => ({ addColorStop() {} }),
      drawImage(...args: unknown[]) {
        drawImageCalls.push(args.length);
      },
    };
    const mockCtx = rawCtx as unknown as CanvasRenderingContext2D;
    const origDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement: () => {
        const c = { width: 0, height: 0, getContext: () => mockCtx };
        createdCanvases.push(c);
        return c;
      },
    };

    try {
      const atlas = new GlowSpriteAtlas();
      const sNeg = atlas.getHueSprite(-30);
      const s330 = atlas.getHueSprite(330);
      const s720 = atlas.getHueSprite(720);
      const s0 = atlas.getHueSprite(0);
      const sNaN = atlas.getHueSprite(Number.NaN);
      const sMitosis = atlas.getNamedSprite('mitosis');
      assert.ok(sNeg && s330 && s720 && s0 && sNaN && sMitosis);
      assert.equal(sNeg, s330);
      assert.equal(s720, s0);
      assert.equal(sNaN, s0);

      rawCtx.globalAlpha = 0.42;
      atlas.drawGlow(mockCtx, s0, Number.NaN, 10, 20, 0.8);
      atlas.drawGlow(mockCtx, s0, 10, 10, 0, 0.8);
      atlas.drawGlow(mockCtx, s0, 10, 10, 20, -0.2);
      assert.equal(drawImageCalls.length, 0);
      assert.equal(rawCtx.globalAlpha, 0.42);

      atlas.drawGlow(mockCtx, s0, 50, 50, 20, 0.8);
      assert.equal(drawImageCalls.length, 1);
      assert.equal(rawCtx.globalAlpha, 0.42, 'drawGlow must restore prior ctx.globalAlpha');

      atlas.dispose();
      assert.ok(createdCanvases.length >= 1);
      assert.ok(createdCanvases.every((c) => c.width === 0 && c.height === 0));
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it('B3.pre.4: preserves spines across <12 zoom-out frames via hysteresis and scales SpinePool speed threshold at 20x', () => {
    const rng = new SeededRNG(303);
    let nId = 1;
    const genome = normalizeGenomeV2(
      createStarterGenome(rng, 'SP0', 'g-b3', 120, { nextId: () => nId++ }, 'herbivore', 'serpent'),
    );
    const c = new Creature({ id: 7001, x: 100, y: 100, angle: Math.PI / 2, maxAge: 1000, genome });
    const tracker = new VisualStateTracker();

    tracker.sync({ tick: 1, creatures: [c], rigidObjects: [] }, 0.016, false, 1, 1, 640, 400, true, 1, 1, undefined, 2.0);
    assert.ok(tracker.spinePool.activeCount > 0);

    for (let f = 2; f <= 12; f++) {
      tracker.sync({ tick: f, creatures: [c], rigidObjects: [] }, 0.016, false, 0, 1, 640, 400, true, 1, 1, undefined, 1.0);
      assert.ok(tracker.spinePool.activeCount > 0, `Spine should survive zoomed-out frame ${f - 1}/11`);
    }
    // Zooming back in resets hysteresis counter
    tracker.sync({ tick: 13, creatures: [c], rigidObjects: [] }, 0.016, false, 1, 1, 640, 400, true, 1, 1, undefined, 1.5);
    assert.ok(tracker.spinePool.activeCount > 0);
    for (let f = 14; f <= 24; f++) {
      tracker.sync({ tick: f, creatures: [c], rigidObjects: [] }, 0.016, false, 0, 1, 640, 400, true, 1, 1, undefined, 1.0);
      assert.ok(tracker.spinePool.activeCount > 0);
    }
    tracker.sync({ tick: 25, creatures: [c], rigidObjects: [] }, 0.016, false, 0, 1, 640, 400, true, 1, 1, undefined, 1.0);
    assert.equal(tracker.spinePool.activeCount, 0, 'Spine must evict on 12th consecutive zoomed-out frame');

    const pool = new SpinePool();
    pool.beginFrame();
    pool.syncCreature(c, 1, 0.016, 100, 100, Math.PI / 2, 20, 640, 400, true);
    pool.endFrame();

    c.x = 115;
    c.angle = 0;
    pool.beginFrame();
    const moved = pool.syncCreature(c, 2, 0.016, 115, 100, 0, 20, 640, 400, true);
    pool.endFrame();
    assert.ok(
      Math.abs(moved.y[moved.nodeCount - 1] - 100) > 0.002,
      `Expected 15-unit movement at 20x speed not to false-trigger teleport spine snap (got y=${moved.y[moved.nodeCount - 1]})`,
    );

    // By contrast, a 15-unit jump at 1x speed exceeds 12u/frame and cleanly snaps spine behind angle=0 (y === 100)
    const snapPool = new SpinePool();
    c.x = 100;
    c.angle = Math.PI / 2;
    snapPool.beginFrame();
    snapPool.syncCreature(c, 1, 0.016, 100, 100, Math.PI / 2, 1, 640, 400, true);
    snapPool.endFrame();
    c.x = 115;
    c.angle = 0;
    snapPool.beginFrame();
    const snapped = snapPool.syncCreature(c, 2, 0.016, 115, 100, 0, 1, 640, 400, true);
    snapPool.endFrame();
    assert.ok(
      Math.abs(snapped.y[snapped.nodeCount - 1] - 100) < 1e-6,
      `Expected 15-unit teleport at 1x speed to snap spine along angle=0 (got y=${snapped.y[snapped.nodeCount - 1]})`,
    );
  });

  it('B3.pre.5: aligns Canvas2D fallback turbo contours/grid & major grid cellScale stepping with WebGL2', () => {
    const origDoc = (globalThis as { document?: unknown }).document;
    let lastPixels: Uint8ClampedArray | null = null;
    const moveToX: number[] = [];
    const mainCtx: Record<string, unknown> = {
      save() {},
      restore() {},
      setTransform() {},
      fillRect() {},
      scale() {},
      drawImage() {},
      beginPath() {},
      stroke() {},
      moveTo(x: number) {
        moveToX.push(x);
      },
      lineTo() {},
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
    };
    const offCtx = {
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (img: { data: Uint8ClampedArray }) => {
        lastPixels = new Uint8ClampedArray(img.data);
      },
    };
    const mainCanvas = {
      width: 160,
      height: 80,
      addEventListener() {},
      removeEventListener() {},
      getContext: (kind: string) => (kind === '2d' ? mainCtx : null),
    } as unknown as HTMLCanvasElement;
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({ width: 0, height: 0, getContext: (k: string) => (k === '2d' ? offCtx : null) }),
    };

    try {
      const eng = new SimulationEngine({
        width: 160,
        height: 80,
        cellScale: 4,
        seed: 88,
        preset: 'balanced_oasis',
        initialPopulation: 0,
        initialObjects: 0,
      });
      const grid = eng.grid;
      for (let y = 0; y < grid.rows; y++) {
        for (let x = 0; x < grid.cols; x++) {
          const i = y * grid.cols + x;
          grid.terrain[i] = TERRAIN_WATER;
          grid.nutrients[i] = x >= 5 ? 0.95 : 0.15;
        }
      }
      grid.fieldVersion++;
      const vp = new ViewportController(160, 80);
      vp.setViewportSize(160, 80);

      const renderer = new WebGLFieldRenderer(mainCanvas, grid.cols, grid.rows);
      assert.equal(renderer.mode, 'canvas2d');

      const baseLayers = {
        terrain: true,
        nutrients: true,
        pheromones: false,
        hazard: false,
        contours: true,
        grid: false,
        creatures: true,
        sensorRays: false,
        objects: false,
        signals: false,
        particles: false,
        temperature: false,
      };
      renderer.render(grid, vp, baseLayers, 1.0, 'turbo', 1.0, 0, 0, true);
      const turboContourPixels = lastPixels!;
      const turboMoves = moveToX.length;
      assert.equal(turboMoves, 0, 'turbo preset with grid disabled must skip Canvas2D grid lines');

      renderer.render(grid, vp, { ...baseLayers, contours: false }, 1.0, 'turbo', 1.0, 0, 0, true);
      const turboNoContourPixels = lastPixels!;
      const idx = 5 * 4;
      assert.deepEqual(
        [turboContourPixels[idx], turboContourPixels[idx + 1], turboContourPixels[idx + 2]],
        [turboNoContourPixels[idx], turboNoContourPixels[idx + 1], turboNoContourPixels[idx + 2]],
        'turbo preset must skip Canvas2D iso-contours just like WebGL2',
      );

      moveToX.length = 0;
      vp.setFitMargin(1.0);
      renderer.render(grid, vp, { ...baseLayers, grid: true }, 1.0, 'cinematic', 1.0, 0, 0, true);
      const uniqueVertX = Array.from(new Set(moveToX)).filter((v) => Number.isFinite(v));
      assert.deepEqual(
        uniqueVertX.sort((a, b) => a - b),
        [0, 40, 80, 120, 160],
        'Expected Canvas2D grid major lines at 10 * cellScale (40 world units)',
      );
      renderer.dispose();
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it('scales lateral body width linearly (not quadratically) with widthMult for rotifer, salp, annelid, eurypterid, and comb_jelly at LOD 1', () => {
    const pal: CachedPalette = {
      lod0Fill: '#38bdf8',
      lod0Sci: '#38bdf8',
      cyto: '#0ea5e9',
      cytoSci: '#0ea5e9',
      rim: '#7dd3fc',
      armorPlate: '#e0f2fe',
      fin: '#38bdf8',
      cilia: '#bae6fd',
      nucOuter: '#fde047',
      nucCore: '#fef08a',
      kinLine: '#e2e8f0',
    };
    const mctx = createMorphologyDrawContext();
    const plans = ['rotifer', 'salp', 'annelid', 'eurypterid', 'comb_jelly'] as const;

    for (const plan of plans) {
      let nextId = 1;
      const gen = normalizeGenomeV2({
        ...createStarterGenome(
          new SeededRNG(303),
          `LIN_${plan}`,
          `g-${plan}`,
          160,
          { nextId: () => nextId++ },
          'herbivore',
          plan,
        ),
        bodyPlan: plan,
      });
      const c = new Creature({
        id: 1,
        x: 40,
        y: 40,
        angle: 0,
        energy: 80,
        maxAge: 2000,
        genome: gen,
      });
      c.age = 400; // Adult life stage -> ageScale === 1.0

      const spine = new SpinePool().syncCreature(c, 1, 0.016);
      const t = { originX: 0, originY: 0, scale: 20, worldWidthPx: 16000, worldHeightPx: 16000 };

      const measureMetric = (widthMult: number): number => {
        const quads: number[] = [];
        const ellipses: number[] = [];
        const arcs: number[] = [];
        const ctx = new Proxy(
          {
            quadraticCurveTo: (_cpx: number, cpy: number) => quads.push(Math.abs(cpy)),
            ellipse: (_x: number, _y: number, _rx: number, ry: number) => ellipses.push(Math.abs(ry)),
            arc: (_x: number, _y: number, r: number) => arcs.push(r),
            fillStyle: '#000',
            strokeStyle: '#000',
            lineWidth: 1,
            globalAlpha: 1,
            lineCap: 'butt',
            lineJoin: 'miter',
            lineDashOffset: 0,
          } as Record<string, unknown>,
          {
            get(target, prop) {
              return prop in target ? target[prop as string] : () => {};
            },
            set(target, prop, value) {
              target[prop as string] = value;
              return true;
            },
          },
        ) as unknown as CanvasRenderingContext2D;

        spine.widthMult = widthMult;
        renderMorphologyCreature(
          ctx,
          mctx,
          t,
          c,
          c.x,
          c.y,
          800,
          800,
          0,
          spine,
          pal,
          pal,
          0.9,
          false,
          1,
          'cinematic',
          0,
        );

        if (plan === 'rotifer' || plan === 'eurypterid') {
          assert.ok(quads.length > 0, `Expected quadraticCurveTo draws for ${plan}`);
          return quads[0];
        }
        if (plan === 'salp' || plan === 'comb_jelly') {
          assert.ok(ellipses.length > 0, `Expected ellipse draws for ${plan}`);
          return ellipses[0];
        }
        assert.ok(arcs.length > 0, `Expected arc draws for ${plan}`);
        return arcs[0];
      };

      const m1 = measureMetric(1.0);
      const m2 = measureMetric(2.0);
      const ratio = m2 / m1;
      assert.ok(
        ratio > 1.9 && ratio < 2.1,
        `Expected linear ~2.0x width scaling for ${plan} when widthMult doubles (1 -> 2), got ${ratio.toFixed(3)}x (m1=${m1}, m2=${m2})`,
      );
    }
  });

  it('respects badgeRightOffsetPx and skips canvas badge when drawer clearance is narrower than text width', () => {
    const textCalls: Array<{ text: string; x: number; y: number }> = [];
    const ctx2d = new Proxy(
      {
        measureText: (txt: string) => ({ width: txt.length * 7 }),
        fillText(text: string, x: number, y: number) {
          textCalls.push({ text, x, y });
        },
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
        fillStyle: '#000',
        strokeStyle: '#000',
        lineWidth: 1,
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        font: '11px monospace',
        textAlign: 'left',
        lineCap: 'butt',
        lineJoin: 'miter',
      } as Record<string, unknown>,
      {
        get(t, p) {
          return p in t ? t[p as string] : () => {};
        },
        set(t, p, v) {
          t[p as string] = v;
          return true;
        },
      },
    ) as unknown as CanvasRenderingContext2D;

    const canvas = {
      width: 960,
      height: 600,
      getContext(kind: string) {
        return kind === '2d' ? ctx2d : null;
      },
    } as unknown as HTMLCanvasElement;

    const overlay = new OverlayRenderer(canvas);
    const vp = new ViewportController(1920, 1200);
    vp.setViewportSize(960, 600);
    const baseLayers = {
      terrain: false,
      nutrients: false,
      pheromones: false,
      hazard: false,
      contours: false,
      grid: false,
      creatures: false,
      sensorRays: false,
      objects: false,
      signals: false,
      particles: false,
      temperature: false,
    };

    // Case 1: Sufficient room with badgeRightOffsetPx = 392 shifts badge cleanly left of Meta-Evo drawer
    overlay.render(
      vp,
      'toroidal',
      [],
      [],
      1,
      baseLayers,
      { worldX: 0, worldY: 0, active: false },
      { tool: 'probe', radius: 5, strength: 0.5 },
      1,
      null,
      'cinematic',
      null,
      1,
      1,
      'spring',
      undefined,
      'day',
      undefined,
      undefined,
      { seasonPhase: 0.2, daylight: 0.9, circadianProgress: 0.3, badgeLeftOffsetPx: 8, badgeRightOffsetPx: 392 },
    );
    assert.equal(textCalls.length, 1);
    const drawnWidth = textCalls[0].text.length * 7;
    assert.ok(textCalls[0].x + drawnWidth <= 960 - 392 + 1e-6);

    // Case 2: Narrow remaining clearance between left compact pill (520) and right drawer (392) omits badge instead of overlapping
    textCalls.length = 0;
    overlay.render(
      vp,
      'toroidal',
      [],
      [],
      1,
      baseLayers,
      { worldX: 0, worldY: 0, active: false },
      { tool: 'probe', radius: 5, strength: 0.5 },
      1,
      null,
      'cinematic',
      null,
      1,
      1,
      'spring',
      undefined,
      'day',
      undefined,
      undefined,
      { seasonPhase: 0.2, daylight: 0.9, circadianProgress: 0.3, badgeLeftOffsetPx: 520, badgeRightOffsetPx: 392 },
    );
    assert.equal(textCalls.length, 0);
    overlay.dispose();
  });

  it('decodes signed +/- pheromones without neutral-cell glow and renders disturbanceKind=4 wildfire ember glow in Canvas2D fallback', () => {
    let captured: Uint8ClampedArray | null = null;
    const origDoc = (globalThis as { document?: unknown }).document;
    const makeOff = () => ({
      width: 8,
      height: 8,
      getContext() {
        return {
          createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
          putImageData: (img: { data: Uint8ClampedArray }) => {
            captured = new Uint8ClampedArray(img.data);
          },
        };
      },
    });
    const proxyTarget: Record<string, unknown> = { fillStyle: '#000', strokeStyle: '#000', imageSmoothingEnabled: true };
    const proxy2d = new Proxy(proxyTarget, {
        get(t, p) {
          return p in t ? t[p as string] : () => {};
        },
        set(t, p, v) {
          t[p as string] = v;
          return true;
        },
      },
    ) as unknown as CanvasRenderingContext2D;
    const canvas = {
      width: 120,
      height: 90,
      addEventListener() {},
      removeEventListener() {},
      getContext: (k: string) => (k === '2d' ? proxy2d : null),
    } as unknown as HTMLCanvasElement;

    const eng = new SimulationEngine({ width: 8, height: 8, seed: 404, preset: 'balanced_oasis', initialPopulation: 0 });
    eng.grid.terrain.fill(2); // TERRAIN_FERTILE
    eng.grid.nutrients.fill(0);
    eng.grid.hazard.fill(0);
    eng.grid.carcass.fill(0);
    eng.grid.pheromones.fill(0);
    eng.grid.pheromones[1] = 0.85; // positive cue
    eng.grid.pheromones[2] = -0.85; // negative alarm cue
    eng.grid.syncActivityMasksFromBuffers();

    const vp = new ViewportController(8, 8);
    vp.setViewportSize(120, 90);
    const layersPher = {
      terrain: false,
      nutrients: false,
      pheromones: true,
      hazard: false,
      contours: false,
      grid: false,
      creatures: false,
      sensorRays: false,
      objects: false,
      signals: false,
      particles: false,
      temperature: false,
    };

    (globalThis as { document?: unknown }).document = { createElement: makeOff };
    try {
      const r = new WebGLFieldRenderer(canvas, 8, 8);
      r.render(eng.grid, vp, layersPher, 1, 'cinematic', 1.0, 0, 0);
      const pix = captured!;
      // Cell 0 neutral (0) vs Cell 1 positive (cyan-violet B high) vs Cell 2 negative (amber-magenta R high)
      assert.ok(pix[4 + 2] > pix[2] + 80, 'Positive pheromone should glow cyan-blue');
      assert.ok(pix[8] > pix[0] + 80, 'Negative pheromone should glow amber-red');
      assert.ok(pix[1] < 20 && pix[0] < 20, 'Neutral pheromone byte 128 should add zero phantom glow');

      eng.grid.fieldVersion++;
      r.render(eng.grid, vp, layersPher, 1, 'cinematic', 1.0, 4, 0.9, true);
      const firePix = captured!;
      assert.ok(firePix[0] > pix[0] + 40, 'disturbanceKind=4 wildfire should add ember R tint');
      r.dispose();
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it('renders thermal heatmap, cellular fire embers in Canvas2D fallback, and gravid/parasite overlays without non-finite calls', () => {
    let captured: Uint8ClampedArray | null = null;
    const origDoc = (globalThis as { document?: unknown }).document;
    const makeOff = () => ({
      width: 8,
      height: 8,
      getContext() {
        return {
          createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
          putImageData: (img: { data: Uint8ClampedArray }) => {
            captured = new Uint8ClampedArray(img.data);
          },
        };
      },
    });
    const proxyTarget: Record<string, unknown> = { fillStyle: '#000', strokeStyle: '#000', imageSmoothingEnabled: true };
    const proxy2d = new Proxy(proxyTarget, {
      get(t, p) {
        return p in t ? t[p as string] : () => {};
      },
      set(t, p, v) {
        t[p as string] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const canvas = {
      width: 120,
      height: 90,
      addEventListener() {},
      removeEventListener() {},
      getContext: (k: string) => (k === '2d' ? proxy2d : null),
    } as unknown as HTMLCanvasElement;

    const eng = new SimulationEngine({ width: 8, height: 8, seed: 405, preset: 'balanced_oasis', initialPopulation: 0 });
    eng.grid.terrain.fill(2);
    eng.grid.nutrients.fill(0);
    eng.grid.hazard.fill(0);
    eng.grid.carcass.fill(0);
    eng.grid.pheromones.fill(0);
    eng.grid.baseTemp.fill(0.5);
    eng.grid.baseTemp[0] = 0.05; // cold cell (0,0)
    eng.grid.baseTemp[1] = 0.95; // hot cell (1,0)
    eng.grid.syncActivityMasksFromBuffers();

    const vp = new ViewportController(8, 8);
    vp.setViewportSize(120, 90);
    const layersTemp = {
      terrain: false,
      nutrients: false,
      pheromones: false,
      hazard: false,
      contours: false,
      grid: false,
      creatures: false,
      sensorRays: false,
      objects: false,
      signals: false,
      particles: false,
      temperature: true,
    };

    (globalThis as { document?: unknown }).document = { createElement: makeOff };
    try {
      const r = new WebGLFieldRenderer(canvas, 8, 8);
      r.render(eng.grid, vp, layersTemp, 1, 'cinematic', 1.0, 0, 0);
      const pix = captured!;
      assert.ok(pix[4] > pix[0] + 100, `Hot cell should raise R relative to cold cell: hotR=${pix[4]} coldR=${pix[0]}`);
      assert.ok(pix[2] > pix[6] + 40, `Cold cell should raise B relative to hot cell: coldB=${pix[2]} hotB=${pix[6]}`);

      eng.grid.nutrients[4 * 8 + 4] = 0.6;
      eng.grid.syncActivityMasksFromBuffers();
      eng.grid.igniteWildfireAt(4.5, 4.5, 1.5);
      eng.grid.fieldVersion++;
      r.render(eng.grid, vp, { ...layersTemp, temperature: false }, 1, 'cinematic', 1.0, 0, 0);
      const firePix = captured!;
      const burnIdx = (4 * 8 + 4) * 4;
      assert.ok(eng.grid.activeFireCells > 0);
      assert.ok(firePix[burnIdx] > firePix[0] + 100, `Ignited cell should emit cellular fire glow: burnR=${firePix[burnIdx]} unburnR=${firePix[0]}`);
      r.dispose();
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }

    // 2. OverlayRenderer draws gravid rings & parasite tethers cleanly with zero non-finite coords
    const stack: number[] = [];
    const nonFinite: string[] = [];
    let strokeCalls = 0;
    const ovRaw: Record<string, unknown> = {
      save() { stack.push(1); },
      restore() { stack.pop(); },
      beginPath() {},
      closePath() {},
      setTransform() {},
      clearRect() {},
      fillRect() {},
      strokeRect() {},
      rect() {},
      clip() {},
      setLineDash() {},
      fill() {},
      stroke() { strokeCalls++; },
      moveTo(x: number, y: number) { if (!Number.isFinite(x) || !Number.isFinite(y)) nonFinite.push('moveTo'); },
      lineTo(x: number, y: number) { if (!Number.isFinite(x) || !Number.isFinite(y)) nonFinite.push('lineTo'); },
      arc(x: number, y: number, r: number) { if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r)) nonFinite.push('arc'); },
      ellipse() {},
      quadraticCurveTo(a: number, b: number, c: number, d: number) {
        if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c) || !Number.isFinite(d)) nonFinite.push('quad');
      },
      fillText() {},
      measureText: (t: string) => ({ width: t.length * 6 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      globalAlpha: 1,
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      font: '10px monospace',
    };
    const ovCtx = new Proxy(ovRaw, {
      get(t, p) { return p in t ? t[p as string] : () => {}; },
      set(t, p, v) { t[p as string] = v; return true; },
    }) as unknown as CanvasRenderingContext2D;
    const ovCanvas = {
      width: 640,
      height: 400,
      getContext: (k: string) => (k === '2d' ? ovCtx : null),
    } as unknown as HTMLCanvasElement;
    const ov = new OverlayRenderer(ovCanvas);
    const engOv = new SimulationEngine({ width: 64, height: 48, seed: 406, preset: 'balanced_oasis', initialPopulation: 2 });
    const host = engOv.creatures[0];
    const par = engOv.creatures[1];
    host.x = 20; host.y = 20; host.prevX = 20; host.prevY = 20;
    par.x = 22; par.y = 20; par.prevX = 22; par.prevY = 20;
    par.hostId = host.id;
    par.parasiteAttachTicks = 5;
    host.gestationTimer = 12;
    const vpOv = new ViewportController(64, 48);
    vpOv.setViewportSize(640, 400);
    const ovLayers = {
      terrain: false, nutrients: false, pheromones: false, hazard: false,
      contours: false, grid: false, creatures: true, sensorRays: false,
      objects: false, signals: false, particles: false, temperature: false,
    };
    const res = ov.render(
      vpOv, 'toroidal', engOv.creatures, [], 10, ovLayers,
      { worldX: 0, worldY: 0, active: false }, { tool: 'probe', radius: 5, strength: 0.5 }, 1, null, 'cinematic',
    );
    assert.equal(res.visibleCreatures, 2);
    assert.equal(nonFinite.length, 0);
    assert.equal(stack.length, 0);
    assert.ok(strokeCalls > 0);
  });

  it('uses concise glassMode world badge and draws selected-only home/refuge/pursuit cues across toroidal seams without shadowBlur', () => {
    const stack: number[] = [];
    const nonFinite: string[] = [];
    const textCalls: string[] = [];
    const shadowBlurWrites: number[] = [];
    let strokeCalls = 0;
    const rawCtx: Record<string, unknown> = {
      save() { stack.push(1); },
      restore() { stack.pop(); },
      beginPath() {},
      closePath() {},
      setTransform() {},
      clearRect() {},
      fillRect() {},
      strokeRect(x: number, y: number, w: number, h: number) {
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
          nonFinite.push('strokeRect');
        }
      },
      rect() {},
      clip() {},
      setLineDash() {},
      fill() {},
      stroke() { strokeCalls++; },
      moveTo(x: number, y: number) { if (!Number.isFinite(x) || !Number.isFinite(y)) nonFinite.push('moveTo'); },
      lineTo(x: number, y: number) { if (!Number.isFinite(x) || !Number.isFinite(y)) nonFinite.push('lineTo'); },
      arc(x: number, y: number, r: number) { if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r)) nonFinite.push('arc'); },
      ellipse() {},
      quadraticCurveTo() {},
      fillText(text: string) { textCalls.push(text); },
      measureText: (txt: string) => ({ width: txt.length * 6 }),
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
      globalAlpha: 1,
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      font: '10px monospace',
      set shadowBlur(v: number) { shadowBlurWrites.push(v); },
    };
    const ctx = new Proxy(rawCtx, {
      get(t, p) { return p in t ? t[p as string] : () => {}; },
      set(t, p, v) { t[p as string] = v; return true; },
    }) as unknown as CanvasRenderingContext2D;
    const canvas = {
      width: 640,
      height: 400,
      getContext: (k: string) => (k === '2d' ? ctx : null),
    } as unknown as HTMLCanvasElement;

    const ov = new OverlayRenderer(canvas);
    const eng = new SimulationEngine({ width: 64, height: 48, seed: 507, preset: 'balanced_oasis', initialPopulation: 2 });
    const hunter = eng.creatures[0];
    const prey = eng.creatures[1];
    hunter.x = 2; hunter.y = 20; hunter.prevX = 2; hunter.prevY = 20;
    hunter.homeX = 62; hunter.homeY = 20; hunter.homeStrength = 0.8; // wraps across x=0 seam
    hunter.refugeX = 12; hunter.refugeY = 26; hunter.refugeStrength = 0.7;
    hunter.huntTargetId = prey.id;
    prey.x = 61; prey.y = 20; prey.prevX = 61; prey.prevY = 20;
    prey.energy = 20; prey.health = 1;

    const vp = new ViewportController(64, 48);
    vp.setViewportSize(640, 400);
    const ovLayers = {
      terrain: false, nutrients: false, pheromones: false, hazard: false,
      contours: false, grid: false, creatures: true, sensorRays: false,
      objects: false, signals: false, particles: false, temperature: false,
    };

    // Glass mode concise badge + selected cues active
    ov.render(
      vp, 'toroidal', eng.creatures, [], 10, ovLayers,
      { worldX: 0, worldY: 0, active: false }, { tool: 'probe', radius: 5, strength: 0.5 }, 1,
      hunter.id, 'cinematic', null, 1, 1, 'spring', undefined, 'day', undefined, undefined,
      { seasonPhase: 0.2, daylight: 0.9, circadianProgress: 0.3, badgeLeftOffsetPx: 8, badgeRightOffsetPx: 288, glassMode: true },
    );
    assert.equal(textCalls.length, 1);
    assert.equal(textCalls[0].includes('Toroidal Boundary'), false);
    assert.equal(textCalls[0].includes('SPRING'), true);
    const strokesWithCues = strokeCalls;
    assert.ok(strokesWithCues > 0);
    assert.equal(nonFinite.length, 0);
    assert.equal(stack.length, 0);
    assert.equal(shadowBlurWrites.length, 0);

    // Unselected & turbo skip selected-organism cues
    strokeCalls = 0;
    ov.render(
      vp, 'toroidal', eng.creatures, [], 10, ovLayers,
      { worldX: 0, worldY: 0, active: false }, { tool: 'probe', radius: 5, strength: 0.5 }, 1,
      null, 'cinematic', null, 1, 1, 'spring', undefined, 'day', undefined, undefined,
      { seasonPhase: 0.2, daylight: 0.9, circadianProgress: 0.3, glassMode: false },
    );
    const strokesUnselected = strokeCalls;
    assert.ok(strokesWithCues > strokesUnselected, 'Selected creature should emit extra cue strokes');

    strokeCalls = 0;
    ov.render(
      vp, 'toroidal', eng.creatures, [], 10, ovLayers,
      { worldX: 0, worldY: 0, active: false }, { tool: 'probe', radius: 5, strength: 0.5 }, 1,
      hunter.id, 'turbo', null, 1, 1, 'spring', undefined, 'day', undefined, undefined,
    );
    assert.equal(nonFinite.length, 0);
    assert.equal(stack.length, 0);
    assert.equal(shadowBlurWrites.length, 0);
    ov.dispose();
  });

  it('gates VisualStateTracker audio and particle budgets on viewport visibility while keeping selected organism audio', () => {
    const eng = new SimulationEngine({
      width: 240,
      height: 160,
      seed: 1516,
      preset: 'balanced_oasis',
      initialPopulation: 1,
      initialObjects: 0,
    });
    const baseGenome = eng.creatures[0].genome;
    const tracker = new VisualStateTracker();
    const bounds = { minX: 100, minY: 60, maxX: 140, maxY: 100 };

    // Warm pass
    tracker.sync(
      { tick: 1, creatures: eng.creatures, rigidObjects: [] },
      0.016, true, 1, 1, 240, 160, true, 1, 1, bounds, 4,
    );

    // 20 off-screen births + 1 off-screen selected birth + 1 on-screen birth
    const births: Creature[] = [];
    for (let i = 0; i < 20; i++) {
      const c = new Creature({
        id: 100 + i,
        x: 10,
        y: 10,
        angle: 0,
        maxAge: 1000,
        genome: { ...baseGenome, id: `off-${i}`, generation: 2 },
      });
      c.age = 5;
      births.push(c);
    }
    const selOff = new Creature({
      id: 500,
      x: 220,
      y: 140,
      angle: 0,
      maxAge: 1000,
      genome: { ...baseGenome, id: 'sel-off', generation: 2 },
    });
    selOff.age = 5;
    const onScreen = new Creature({
      id: 600,
      x: 120,
      y: 80,
      angle: 0,
      maxAge: 1000,
      genome: { ...baseGenome, id: 'on-screen', generation: 2 },
    });
    onScreen.age = 5;

    const events: number[] = [];
    tracker.sync(
      { tick: 2, creatures: [eng.creatures[0], ...births, selOff, onScreen], rigidObjects: [] },
      0.016, true, 1, 1, 240, 160, true, 1, 1, bounds, 4,
      (_kind, _x, _y, _h, _i, cid) => events.push(cid),
      selOff.id,
    );
    assert.deepEqual(events, [500, 600]);
  });

  it('uses juvenile effectiveMaxEnergy() for Scientific labels and overview glyph energy buckets (M-1)', () => {
    const texts: string[] = [];
    const fills: string[] = [];
    const ctx2d = new Proxy(
      {
        measureText: (txt: string) => ({ width: txt.length * 6 }),
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
        fillText(txt: string) {
          texts.push(String(txt));
        },
        fill() {
          fills.push(String(ctx2d.fillStyle));
        },
        fillStyle: '#000',
        strokeStyle: '#000',
        lineWidth: 1,
        globalAlpha: 1,
        globalCompositeOperation: 'source-over',
        font: '11px monospace',
        textAlign: 'left',
        lineCap: 'butt',
        lineJoin: 'miter',
      } as Record<string, unknown>,
      {
        get(t, p) {
          return p in t ? t[p as string] : () => {};
        },
        set(t, p, v) {
          t[p as string] = v;
          return true;
        },
      },
    ) as unknown as CanvasRenderingContext2D;

    const canvas = {
      width: 640,
      height: 480,
      getContext: (kind: string) => (kind === '2d' ? ctx2d : null),
    } as unknown as HTMLCanvasElement;
    const origDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement: () => ({ width: 64, height: 64, getContext: () => ctx2d }),
    };

    try {
      const rng = new SeededRNG(4242);
      const gen = createStarterGenome(rng, 'JUV', 'g-juv', 120, { nextId: () => 1 }, 'herbivore');
      const juv = new Creature({
        id: 1,
        x: 32,
        y: 24,
        angle: 0,
        maxAge: 2000,
        genome: gen,
        somaticMaturity: 0.25,
      });
      juv.age = 5;
      juv.energy = juv.effectiveMaxEnergy();
      assert.ok(juv.effectiveMaxEnergy() < juv.traits.maxEnergy * 0.92);

      const overlay = new OverlayRenderer(canvas);
      const vp = new ViewportController(64, 48);
      vp.setViewportSize(640, 480);
      vp.setZoomLevel(1, 320, 240, true);
      overlay.render(
        vp,
        'toroidal',
        [juv],
        [],
        1,
        {
          terrain: false,
          nutrients: false,
          pheromones: false,
          hazard: false,
          contours: false,
          grid: false,
          creatures: true,
          sensorRays: false,
          objects: false,
          signals: false,
          particles: false,
          temperature: false,
        },
        { worldX: 0, worldY: 0, active: false },
        { tool: 'probe', radius: 5, strength: 0.5 },
        1,
        null,
        'scientific',
        null,
        1,
        1,
        'spring',
      );
      assert.ok(
        texts.some((txt) => txt.includes('JUV') && txt.includes('100%')),
        `Expected Scientific juvenile label to report 100% effectiveMaxEnergy, got: ${texts.join(' | ')}`,
      );
      overlay.dispose();

      // OverviewGlyphBuffer parity: full-energy juvenile uses the same top energy bucket as full-energy adult
      const adult = new Creature({
        id: 2,
        x: 32,
        y: 24,
        angle: 0,
        maxAge: 2000,
        genome: gen,
        somaticMaturity: 1.0,
      });
      adult.age = 400;
      adult.energy = adult.effectiveMaxEnergy();
      const atlas = new GlowSpriteAtlas();
      const layersOff = {
        terrain: false,
        nutrients: false,
        pheromones: false,
        hazard: false,
        contours: false,
        grid: false,
        creatures: true,
        sensorRays: false,
        objects: false,
        signals: false,
        particles: false,
        temperature: false,
      };
      const tLow = { originX: 0, originY: 0, scale: 0.9, worldWidthPx: 64, worldHeightPx: 48 };
      const buf = new OverviewGlyphBuffer();
      const palJuv: Array<CachedPalette | null> = new Array(36 * 8).fill(null);
      fills.length = 0;
      buf.renderBatched(ctx2d, tLow, [juv], [32], [24], [0], palJuv, atlas, 1, layersOff, null, false, false, 64, 48, true);
      const juvFill = fills[0];
      fills.length = 0;
      buf.renderBatched(ctx2d, tLow, [adult], [32], [24], [0], palJuv, atlas, 1, layersOff, null, false, false, 64, 48, true);
      const adultFill = fills[0];
      assert.equal(juvFill, adultFill, `Expected full juvenile glyph fill (${juvFill}) to match adult (${adultFill})`);
      atlas.dispose();
    } finally {
      if (origDoc === undefined) delete (globalThis as { document?: unknown }).document;
      else (globalThis as { document?: unknown }).document = origDoc;
    }
  });

  it('clears lastAuxGrid on ensureGridDimensions and reuses visibleBoundsScratch in Canvas2DFieldFallback', () => {
    const fakeCanvas = {
      width: 320,
      height: 200,
      getContext: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    } as unknown as HTMLCanvasElement;
    const renderer = new WebGLFieldRenderer(fakeCanvas, 16, 12);
    const internals = renderer as unknown as {
      lastAuxGrid: unknown;
      ensureGridDimensions: (w: number, h: number) => boolean;
      initWebGLResources: (gl: WebGL2RenderingContext) => boolean;
    };
    const eng = new SimulationEngine({ width: 64, height: 48, cellScale: 4, seed: 101, initialPopulation: 0, initialObjects: 0 });
    internals.lastAuxGrid = eng.grid;
    internals.ensureGridDimensions(32, 24);
    assert.equal(internals.lastAuxGrid, null, 'ensureGridDimensions must clear stale lastAuxGrid');

    // Canvas2DFieldFallback uses state.visibleBoundsScratch without throwing when drawing grid
    const fb = createCanvas2DFallbackState();
    const initialBoundsRef = fb.visibleBoundsScratch;
    const drawCalls = { stroke: 0 };
    const fakeCtx = {
      save: () => {},
      restore: () => {},
      setTransform: () => {},
      scale: () => {},
      fillStyle: '',
      fillRect: () => {},
      strokeStyle: '',
      lineWidth: 1,
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      drawImage: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      stroke: () => {
        drawCalls.stroke++;
      },
      createImageData: (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: () => {},
    } as unknown as CanvasRenderingContext2D;
    fb.ctx2d = fakeCtx;
    fb.offscreenCanvas = { width: eng.grid.cols, height: eng.grid.rows } as unknown as HTMLCanvasElement;
    fb.offscreenCtx = fakeCtx;
    fb.offscreenImage = {
      width: eng.grid.cols,
      height: eng.grid.rows,
      data: new Uint8ClampedArray(eng.grid.cols * eng.grid.rows * 4),
    } as unknown as ImageData;

    const vp = new ViewportController(eng.grid.width, eng.grid.height);
    vp.viewWidth = 320;
    vp.viewHeight = 200;
    const ok = renderCanvas2DFallback(fb, {
      canvas: fakeCanvas,
      grid: eng.grid,
      viewport: vp,
      layers: {
        terrain: true,
        nutrients: true,
        pheromones: false,
        hazard: false,
        contours: false,
        grid: true,
        creatures: true,
        sensorRays: false,
        objects: true,
        signals: false,
        particles: false,
        temperature: false,
      },
      dpr: 1,
      preset: 'scientific',
      safeDaylight: 1,
      disturbanceKind: 0,
      safeDistIntensity: 0,
      safeDistCx: 0,
      safeDistCy: 0,
      safeDistRad: 0,
      distKey: 'none:0',
      fieldDirty: true,
      terrainDirty: true,
      rgbaBuffer: new Uint8Array(eng.grid.cols * eng.grid.rows * 4),
      terrainBuffer: new Uint8Array(eng.grid.cols * eng.grid.rows * 4),
      auxBuffer: new Uint8Array(eng.grid.cols * eng.grid.rows * 4),
      hasAuxFire: false,
    });
    assert.equal(ok, true);
    assert.equal(fb.visibleBoundsScratch, initialBoundsRef);
    assert.ok(drawCalls.stroke >= 1, 'Expected grid lines to render via visibleBoundsScratch');
    assert.ok(fb.visibleBoundsScratch.maxX > fb.visibleBoundsScratch.minX);
    renderer.dispose();
  });
});
