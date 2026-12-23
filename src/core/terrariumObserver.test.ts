import assert from 'node:assert/strict';
import test from 'node:test';
import { SimulationEngine } from '../engine/SimulationEngine.ts';
import type { TelemetrySnapshot } from '../engine/types.ts';
import {
  DISPATCH_COOLDOWN_MS,
  buildInspectedRelations,
  evaluateTerrariumDispatch,
  findLineageHeir,
  findMostInfectedHost,
  pickTourShot,
} from './terrariumObserver.ts';

function cloneTelemetry(t: TelemetrySnapshot): TelemetrySnapshot {
  return {
    ...t,
    stats: {
      ...t.stats,
      disturbance: { ...t.stats.disturbance },
    },
    evolution: { ...t.evolution },
    fieldParams: { ...t.fieldParams },
    history: t.history.map((h) => ({ ...h })),
  };
}

test('findLineageHeir prioritizes youngest offspring, then nearest toroidal kin, then fittest living organism', () => {
  const engine = new SimulationEngine({
    width: 120,
    height: 80,
    seed: 707,
    preset: 'balanced_oasis',
    initialPopulation: 10,
    initialObjects: 0,
  });
  const creatures = engine.creatures;
  assert.ok(creatures.length >= 6);

  const dead = creatures[0];
  const offOlder = creatures[1];
  const offYounger = creatures[2];
  const kinNear = creatures[3];
  const kinFar = creatures[4];
  const other = creatures[5];

  dead.x = 5;
  dead.y = 40;
  dead.energy = 0;

  offOlder.parentIds = [dead.id];
  offOlder.age = 80;
  offYounger.parentIds = [dead.id];
  offYounger.age = 15;

  kinNear.parentIds = [];
  kinNear.genome.lineageId = dead.genome.lineageId;
  kinNear.x = 118; // toroidal distance 7 across X=0 seam
  kinNear.y = 40;

  kinFar.parentIds = [];
  kinFar.genome.lineageId = dead.genome.lineageId;
  kinFar.x = 45;
  kinFar.y = 40;

  // 1. Offspring priority (youngest)
  const resOffspring = findLineageHeir(
    creatures,
    { id: dead.id, lineageId: dead.genome.lineageId, x: dead.x, y: dead.y },
    120,
    80,
    true,
  );
  assert.equal(resOffspring?.relation, 'offspring');
  assert.equal(resOffspring?.creature.id, offYounger.id);

  // 2. Toroidal kin priority when offspring are absent
  offOlder.energy = 0;
  offYounger.energy = 0;
  const resKin = findLineageHeir(
    creatures,
    { id: dead.id, lineageId: dead.genome.lineageId, x: dead.x, y: dead.y },
    120,
    80,
    true,
  );
  assert.equal(resKin?.relation, 'kin');
  assert.equal(resKin?.creature.id, kinNear.id);

  // 3. Fittest fallback when no offspring or kin remain
  kinNear.energy = 0;
  kinFar.energy = 0;
  for (let i = 6; i < creatures.length; i++) {
    creatures[i].energy = 0;
  }
  other.genome.generation = 12;
  other.offspringCount = 5;
  const resFit = findLineageHeir(
    creatures,
    { id: dead.id, lineageId: 'NO_SUCH_LINEAGE', x: dead.x, y: dead.y },
    120,
    80,
    true,
  );
  assert.equal(resFit?.relation, 'fittest');
  assert.equal(resFit?.creature.id, other.id);

  // 4. Empty / all-dead returns null
  other.energy = 0;
  assert.equal(
    findLineageHeir(
      creatures,
      { id: dead.id, lineageId: dead.genome.lineageId, x: dead.x, y: dead.y },
      120,
      80,
      true,
    ),
    null,
  );
});

test('pickTourShot rotates overview cadence, honors action scoring, anti-repeat penalties, and clamps zoom', () => {
  const engine = new SimulationEngine({
    width: 1920,
    height: 1200,
    cellScale: 4,
    seed: 1212,
    preset: 'balanced_oasis',
    initialPopulation: 16,
    initialObjects: 0,
  });
  const creatures = engine.creatures;
  assert.ok(creatures.length >= 4);

  const hunter = creatures[0];
  hunter.huntTargetId = creatures[1].id;
  const symbiot = creatures[1];
  symbiot.lastSymbiosisTick = 995;
  symbiot.symbiosisCount = 4;
  const migrant = creatures[2];
  migrant.migrationTimer = 45;

  const noDisturbance = {
    kind: 'none' as const,
    intensity: 0,
    remainingTicks: 0,
    durationTicks: 0,
    cooldownTicks: 600,
  };

  // Shot 0 picks active hunt when disturbance is inactive
  const shot0 = pickTourShot({
    creatures,
    disturbance: noDisturbance,
    worldW: 1920,
    worldH: 1200,
    tick: 1000,
    baseScale: 0.5,
    maxZoom: 84,
    prevShot: null,
    shotIndex: 0,
  });
  assert.equal(shot0.kind, 'hunt');
  assert.equal(shot0.creatureId, hunter.id);
  assert.ok(shot0.targetZoom >= 2.5 && shot0.targetZoom <= 84 * 0.55);

  // Shot 1 avoids repeating the exact same creature/hunt thanks to anti-repeat penalty -> picks symbiosis
  const shot1 = pickTourShot({
    creatures,
    disturbance: noDisturbance,
    worldW: 1920,
    worldH: 1200,
    tick: 1000,
    baseScale: 0.5,
    maxZoom: 84,
    prevShot: shot0,
    shotIndex: 1,
  });
  assert.equal(shot1.kind, 'symbiosis');
  assert.equal(shot1.creatureId, symbiot.id);

  // Active localized shock can win when previous shot was symbiosis
  const activeShock = {
    kind: 'heatwave' as const,
    intensity: 0.85,
    remainingTicks: 110,
    durationTicks: 180,
    cooldownTicks: 0,
    centerX: 610,
    centerY: 420,
    radius: 320,
  };
  const shot2 = pickTourShot({
    creatures,
    disturbance: activeShock,
    worldW: 1920,
    worldH: 1200,
    tick: 1000,
    baseScale: 0.5,
    maxZoom: 84,
    prevShot: shot1,
    shotIndex: 2,
  });
  assert.equal(shot2.kind, 'shock');
  assert.equal(shot2.creatureId, null);
  assert.equal(shot2.worldX, 610);
  assert.equal(shot2.worldY, 420);

  // Every 4th shot returns continental overview
  const shot4 = pickTourShot({
    creatures,
    disturbance: activeShock,
    worldW: 1920,
    worldH: 1200,
    tick: 1000,
    baseScale: 0.5,
    maxZoom: 84,
    prevShot: shot2,
    shotIndex: 4,
  });
  assert.equal(shot4.kind, 'overview');
  assert.equal(shot4.creatureId, null);
  assert.equal(shot4.targetZoom, 1.05);
});

test('evaluateTerrariumDispatch guards cooldown/startup/reload jumps and emits localized milestones', () => {
  const engine = new SimulationEngine({
    width: 640,
    height: 400,
    seed: 909,
    preset: 'balanced_oasis',
    initialPopulation: 12,
    initialObjects: 0,
  });

  const base = cloneTelemetry(engine.getTelemetry());
  base.tick = 100;

  const shockNext = cloneTelemetry(base);
  shockNext.tick = 115;
  shockNext.stats.disturbance = {
    kind: 'drought',
    intensity: 0.4,
    remainingTicks: 160,
    durationTicks: 180,
    cooldownTicks: 0,
    centerX: 215,
    centerY: 145,
    radius: 140,
  };

  // Startup guard (tick <= 15)
  const startup = cloneTelemetry(shockNext);
  startup.tick = 10;
  const startupPrev = cloneTelemetry(base);
  startupPrev.tick = 2;
  assert.equal(
    evaluateTerrariumDispatch({
      prev: startupPrev,
      next: startup,
      creatures: engine.creatures,
      worldW: 640,
      worldH: 400,
      nowMs: 50_000,
      lastEmitMs: 0,
      nextId: 1,
    }),
    null,
  );

  // Snapshot reload / huge tick jump (> 120 ticks)
  const reloadNext = cloneTelemetry(shockNext);
  reloadNext.tick = 1500;
  assert.equal(
    evaluateTerrariumDispatch({
      prev: base,
      next: reloadNext,
      creatures: engine.creatures,
      worldW: 640,
      worldH: 400,
      nowMs: 50_000,
      lastEmitMs: 0,
      nextId: 1,
    }),
    null,
  );

  // Cooldown guard
  assert.equal(
    evaluateTerrariumDispatch({
      prev: base,
      next: shockNext,
      creatures: engine.creatures,
      worldW: 640,
      worldH: 400,
      nowMs: 50_000,
      lastEmitMs: 50_000 - (DISPATCH_COOLDOWN_MS - 100),
      nextId: 1,
    }),
    null,
  );

  // 1. Shock dispatch
  const shockDispatch = evaluateTerrariumDispatch({
    prev: base,
    next: shockNext,
    creatures: engine.creatures,
    worldW: 640,
    worldH: 400,
    nowMs: 60_000,
    lastEmitMs: 0,
    nextId: 1,
  });
  assert.equal(shockDispatch?.kind, 'shock');
  assert.equal(shockDispatch?.tag, '!DROUGHT');
  assert.equal(shockDispatch?.worldX, 215);
  assert.equal(shockDispatch?.worldY, 145);

  // 2. Outbreak surge
  const outPrev = cloneTelemetry(base);
  outPrev.evolution.infectedCount = 11;
  const outNext = cloneTelemetry(outPrev);
  outNext.tick = 120;
  outNext.evolution.infectedCount = 15;
  engine.creatures[2].pathogenLoad = 0.85;
  const outDispatch = evaluateTerrariumDispatch({
    prev: outPrev,
    next: outNext,
    creatures: engine.creatures,
    worldW: 640,
    worldH: 400,
    nowMs: 90_000,
    lastEmitMs: 0,
    nextId: 2,
  });
  assert.equal(outDispatch?.kind, 'outbreak');
  assert.equal(outDispatch?.creatureId, engine.creatures[2].id);

  // 3. Generation milestone (F10 -> F15)
  const genPrev = cloneTelemetry(base);
  genPrev.evolution.maxGeneration = 14;
  const genNext = cloneTelemetry(genPrev);
  genNext.tick = 130;
  genNext.evolution.maxGeneration = 15;
  engine.creatures[3].genome.generation = 15;
  const genDispatch = evaluateTerrariumDispatch({
    prev: genPrev,
    next: genNext,
    creatures: engine.creatures,
    worldW: 640,
    worldH: 400,
    nowMs: 120_000,
    lastEmitMs: 0,
    nextId: 3,
  });
  assert.equal(genDispatch?.kind, 'generation');
  assert.equal(genDispatch?.tag, 'GEN F15');
  assert.equal(genDispatch?.creatureId, engine.creatures[3].id);

  // 4. Apex emergence
  const apexPrev = cloneTelemetry(base);
  apexPrev.evolution.apexCarnivoreCount = 0;
  const apexNext = cloneTelemetry(apexPrev);
  apexNext.tick = 140;
  apexNext.evolution.apexCarnivoreCount = 1;
  apexNext.evolution.maxTrophicLevel = 3.25;
  const apexDispatch = evaluateTerrariumDispatch({
    prev: apexPrev,
    next: apexNext,
    creatures: engine.creatures,
    worldW: 640,
    worldH: 400,
    nowMs: 150_000,
    lastEmitMs: 0,
    nextId: 4,
  });
  assert.equal(apexDispatch?.kind, 'apex');

  // 5. Biome succession milestone (490 -> 505)
  const bioPrev = cloneTelemetry(base);
  bioPrev.stats.biomeShifts = 490;
  const bioNext = cloneTelemetry(bioPrev);
  bioNext.tick = 150;
  bioNext.stats.biomeShifts = 505;
  const bioDispatch = evaluateTerrariumDispatch({
    prev: bioPrev,
    next: bioNext,
    creatures: engine.creatures,
    worldW: 640,
    worldH: 400,
    nowMs: 180_000,
    lastEmitMs: 0,
    nextId: 5,
  });
  assert.equal(bioDispatch?.kind, 'succession');

  // 6. Flora bloom peak (48% -> 51%)
  const bloomPrev = cloneTelemetry(base);
  bloomPrev.stats.habitableFloraCoverage = 0.48;
  const bloomNext = cloneTelemetry(bloomPrev);
  bloomNext.tick = 160;
  bloomNext.stats.habitableFloraCoverage = 0.51;
  const bloomDispatch = evaluateTerrariumDispatch({
    prev: bloomPrev,
    next: bloomNext,
    creatures: engine.creatures,
    worldW: 640,
    worldH: 400,
    nowMs: 210_000,
    lastEmitMs: 0,
    nextId: 6,
  });
  assert.equal(bloomDispatch?.kind, 'bloom');
});

test('findLineageHeir and pickTourShot handle empty lists, NaN energy guards, and lowest-id tie-breaks', () => {
  const engine = new SimulationEngine({
    width: 120,
    height: 80,
    seed: 919,
    preset: 'balanced_oasis',
    initialPopulation: 6,
    initialObjects: 0,
  });
  // Empty array returns null/overview cleanly
  assert.equal(
    findLineageHeir([], { id: 1, lineageId: 'L1', x: 10, y: 10 }, 120, 80, true),
    null,
  );
  const emptyShot = pickTourShot({
    creatures: [],
    disturbance: { kind: 'none', remainingTicks: 0, durationTicks: 0, intensity: 0, cooldownTicks: 0 },
    worldW: 120,
    worldH: 80,
    tick: 10,
    baseScale: 1,
    maxZoom: 14,
    prevShot: null,
    shotIndex: 1,
  });
  assert.equal(emptyShot.kind, 'overview');
  assert.equal(emptyShot.creatureId, null);

  // NaN energy organisms are skipped rather than poisoning scores
  const creatures = engine.creatures;
  for (const c of creatures) {
    c.genome.generation = 1;
    c.offspringCount = 0;
    c.kills = 0;
    c.huntTargetId = null;
    c.lastSymbiosisTick = -999;
    c.migrationTimer = 0;
    c.energy = c.effectiveMaxEnergy() * 0.5;
  }
  creatures[0].energy = Number.NaN;
  const heir = findLineageHeir(
    creatures,
    { id: 999999, lineageId: 'NONE', x: 0, y: 0 },
    120,
    80,
    true,
  );
  assert.ok(heir && heir.creature.id !== creatures[0].id);

  // Equal scores tie-break deterministically by lowest creature.id
  const expectedMinId = Math.min(...creatures.slice(1).map((c) => c.id));
  assert.equal(heir?.creature.id, expectedMinId);

  const shot = pickTourShot({
    creatures,
    disturbance: { kind: 'none', remainingTicks: 0, durationTicks: 0, intensity: 0, cooldownTicks: 0 },
    worldW: 120,
    worldH: 80,
    tick: 100,
    baseScale: 1,
    maxZoom: 14,
    prevShot: null,
    shotIndex: 1,
  });
  assert.equal(shot.kind, 'elder');
  assert.equal(shot.creatureId, expectedMinId);
});

test('pickTourShot targets v0.14 parasitism, birth, and courtship drama with shortTags and anti-repeat', () => {
  const engine = new SimulationEngine({
    width: 640,
    height: 400,
    seed: 1414,
    preset: 'balanced_oasis',
    initialPopulation: 10,
    initialObjects: 0,
  });
  const creatures = engine.creatures;
  for (const c of creatures) {
    c.huntTargetId = null;
    c.hostId = null;
    c.gestationTimer = 0;
    c.mateWaitTicks = 0;
    c.lastSymbiosisTick = -999;
    c.migrationTimer = 0;
  }
  const par = creatures[0];
  par.hostId = creatures[1].id;
  par.parasiteAttachTicks = 25;
  const mom = creatures[2];
  mom.gestationTimer = 4;
  const suitor = creatures[3];
  suitor.mateWaitTicks = 24;

  const noDisturbance = {
    kind: 'none' as const,
    intensity: 0,
    remainingTicks: 0,
    durationTicks: 0,
    cooldownTicks: 600,
  };

  const s0 = pickTourShot({
    creatures,
    disturbance: noDisturbance,
    worldW: 640,
    worldH: 400,
    tick: 1000,
    baseScale: 1,
    maxZoom: 28,
    prevShot: null,
    shotIndex: 1,
  });
  assert.equal(s0.kind, 'parasitism');
  assert.equal(s0.shortTag, 'PAR');
  assert.equal(s0.creatureId, par.id);

  // Anti-repeat penalizes same parasite shot -> picks imminent birth
  const s1 = pickTourShot({
    creatures,
    disturbance: noDisturbance,
    worldW: 640,
    worldH: 400,
    tick: 1000,
    baseScale: 1,
    maxZoom: 28,
    prevShot: s0,
    shotIndex: 2,
  });
  assert.equal(s1.kind, 'birth');
  assert.equal(s1.shortTag, 'BIRTH');
  assert.equal(s1.creatureId, mom.id);

  // Remove parasitism & birth -> picks courtship
  par.hostId = null;
  mom.gestationTimer = 0;
  const s2 = pickTourShot({
    creatures,
    disturbance: noDisturbance,
    worldW: 640,
    worldH: 400,
    tick: 1000,
    baseScale: 1,
    maxZoom: 28,
    prevShot: s1,
    shotIndex: 3,
  });
  assert.equal(s2.kind, 'courtship');
  assert.equal(s2.shortTag, 'COURT');
  assert.equal(s2.creatureId, suitor.id);

  const overview = pickTourShot({
    creatures,
    disturbance: noDisturbance,
    worldW: 640,
    worldH: 400,
    tick: 1000,
    baseScale: 1,
    maxZoom: 28,
    prevShot: s2,
    shotIndex: 4,
  });
  assert.equal(overview.kind, 'overview');
  assert.equal(overview.shortTag, 'WORLD');
});

test('findMostInfectedHost and buildInspectedRelations resolve living vs dead targets deterministically', () => {
  const engine = new SimulationEngine({
    width: 120,
    height: 80,
    seed: 1515,
    preset: 'balanced_oasis',
    initialPopulation: 8,
    initialObjects: 0,
  });
  const creatures = engine.creatures;
  assert.equal(findMostInfectedHost(creatures), null);
  creatures[2].pathogenLoad = 0.72;
  creatures[4].pathogenLoad = 0.72;
  creatures[5].pathogenLoad = 0.40;
  const expectedHostId = Math.min(creatures[2].id, creatures[4].id);
  assert.equal(findMostInfectedHost(creatures)?.id, expectedHostId);

  const self = creatures[0];
  const aliveParent = creatures[1];
  const deadParent = creatures[2];
  const prey = creatures[3];
  const host = creatures[4];
  const mate = creatures[5];

  deadParent.energy = 0;
  self.parentIds = [aliveParent.id, deadParent.id, aliveParent.id];
  self.huntTargetId = prey.id;
  self.hostId = host.id;
  self.gestationTimer = 18;
  self.gestationMateId = mate.id;

  const insp = engine.getCreatureInspection(self.id);
  assert.ok(insp);
  const rel = buildInspectedRelations(creatures, insp);
  assert.ok(rel);
  assert.deepEqual(rel.aliveParentIds, [aliveParent.id]);
  assert.equal(rel.huntTargetAlive, true);
  assert.equal(rel.hostAlive, true);
  assert.equal(rel.gestationMateId, mate.id);
  assert.equal(rel.gestationMateAlive, true);

  mate.health = 0;
  host.energy = 0;
  const rel2 = buildInspectedRelations(creatures, insp);
  assert.ok(rel2);
  assert.equal(rel2.hostAlive, false);
  assert.equal(rel2.gestationMateAlive, false);
  assert.equal(buildInspectedRelations(creatures, null), null);

  // Asexual gravid sentinel gestationMateId=-1 must normalize to null
  self.gestationTimer = 12;
  self.gestationMateId = -1;
  const inspAsex = engine.getCreatureInspection(self.id);
  const relAsex = buildInspectedRelations(creatures, inspAsex);
  assert.ok(relAsex);
  assert.equal(relAsex.gestationMateId, null);
  assert.equal(relAsex.gestationMateAlive, false);
});

test('findLineageHeir, pickTourShot, findMostInfectedHost, and evaluateTerrariumDispatch exclude HP-dead creatures', () => {
  const engine = new SimulationEngine({
    width: 120,
    height: 80,
    seed: 1525,
    preset: 'balanced_oasis',
    initialPopulation: 4,
    initialObjects: 0,
  });
  const creatures = engine.creatures;
  const dead = creatures[0];
  const hpDead = creatures[1];
  const healthy = creatures[2];
  creatures.length = 3;

  hpDead.energy = 80;
  hpDead.health = 0;
  hpDead.parentIds = [dead.id];
  hpDead.genome.lineageId = dead.genome.lineageId;
  hpDead.pathogenLoad = 0.99;
  hpDead.huntTargetId = healthy.id;
  hpDead.genome.generation = 15;
  hpDead.realizedTrophicLevel = 3.8;

  healthy.energy = 60;
  healthy.health = 1;
  healthy.pathogenLoad = 0.25;
  healthy.genome.generation = 2;

  const heir = findLineageHeir(creatures, { id: dead.id, lineageId: dead.genome.lineageId, x: dead.x, y: dead.y }, 120, 80, true);
  assert.equal(heir?.creature.id, healthy.id);

  const shot = pickTourShot({
    creatures,
    disturbance: { kind: 'none', remainingTicks: 0, durationTicks: 0, intensity: 0, cooldownTicks: 0 },
    worldW: 120,
    worldH: 80,
    tick: 100,
    baseScale: 1,
    maxZoom: 20,
    prevShot: null,
    shotIndex: 1,
  });
  assert.notEqual(shot.creatureId, hpDead.id);

  assert.equal(findMostInfectedHost(creatures)?.id, healthy.id);

  const prev = cloneTelemetry(engine.getTelemetry());
  prev.tick = 100;
  prev.evolution.maxGeneration = 14;
  const next = cloneTelemetry(prev);
  next.tick = 110;
  next.evolution.maxGeneration = 15;
  const genDispatch = evaluateTerrariumDispatch({
    prev,
    next,
    creatures,
    worldW: 120,
    worldH: 80,
    nowMs: 100_000,
    lastEmitMs: 0,
    nextId: 10,
  });
  assert.notEqual(genDispatch?.creatureId, hpDead.id);
});
