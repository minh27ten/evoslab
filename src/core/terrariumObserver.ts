import type { Creature } from '../engine/Creature.ts';
import { toroidalDelta } from '../engine/SpatialHash.ts';
import { clamp } from '../engine/mathUtils.ts';
import type { CreatureInspectionData, DisturbanceState, TelemetrySnapshot } from '../engine/types.ts';

function getEffectiveMaxEnergy(c: Creature): number {
  return Math.max(
    1,
    typeof c.effectiveMaxEnergy === 'function' ? c.effectiveMaxEnergy() : c.traits.maxEnergy,
  );
}

export type HeirRelation = 'offspring' | 'kin' | 'fittest';

export interface HeirTargetInfo {
  id: number;
  lineageId: string;
  x: number;
  y: number;
}

export interface HeirSelection {
  creature: Creature;
  relation: HeirRelation;
}

export function findLineageHeir(
  creatures: readonly Creature[],
  dead: HeirTargetInfo,
  worldW: number,
  worldH: number,
  isToroidal: boolean,
): HeirSelection | null {
  let bestOffspring: Creature | null = null;
  let bestOffspringAge = Infinity;
  let bestOffspringEnergy = -Infinity;

  let bestKin: Creature | null = null;
  let bestKinDistSq = Infinity;
  let bestKinGen = -Infinity;

  let bestFittest: Creature | null = null;
  let bestFitness = -Infinity;

  for (let i = 0; i < creatures.length; i++) {
    const c = creatures[i];
    if (!(c.energy > 0) || !(c.health > 0) || c.id === dead.id) continue;

    const eFrac = c.energy / getEffectiveMaxEnergy(c);

    if (c.parentIds.includes(dead.id)) {
      if (
        bestOffspring === null ||
        c.age < bestOffspringAge - 1e-9 ||
        (Math.abs(c.age - bestOffspringAge) <= 1e-9 &&
          (eFrac > bestOffspringEnergy + 1e-9 ||
            (Math.abs(eFrac - bestOffspringEnergy) <= 1e-9 && c.id < bestOffspring.id)))
      ) {
        bestOffspring = c;
        bestOffspringAge = c.age;
        bestOffspringEnergy = eFrac;
      }
    }

    if (c.genome.lineageId === dead.lineageId) {
      const dx = toroidalDelta(dead.x, c.x, worldW, isToroidal);
      const dy = toroidalDelta(dead.y, c.y, worldH, isToroidal);
      const distSq = dx * dx + dy * dy;
      if (
        bestKin === null ||
        distSq < bestKinDistSq - 1e-9 ||
        (Math.abs(distSq - bestKinDistSq) <= 1e-9 &&
          (c.genome.generation > bestKinGen ||
            (c.genome.generation === bestKinGen && c.id < bestKin.id)))
      ) {
        bestKin = c;
        bestKinDistSq = distSq;
        bestKinGen = c.genome.generation;
      }
    }

    const fit =
      eFrac +
      c.genome.generation * 0.12 +
      c.offspringCount * 0.18 +
      c.kills * 0.08;
    if (
      bestFittest === null ||
      fit > bestFitness + 1e-9 ||
      (Math.abs(fit - bestFitness) <= 1e-9 && c.id < bestFittest.id)
    ) {
      bestFittest = c;
      bestFitness = fit;
    }
  }

  if (bestOffspring) {
    return { creature: bestOffspring, relation: 'offspring' };
  }
  if (bestKin) {
    return { creature: bestKin, relation: 'kin' };
  }
  if (bestFittest) {
    return { creature: bestFittest, relation: 'fittest' };
  }
  return null;
}

export type TourShotKind =
  | 'hunt'
  | 'parasitism'
  | 'birth'
  | 'courtship'
  | 'symbiosis'
  | 'migration'
  | 'shock'
  | 'elder'
  | 'overview';

export interface TourShot {
  kind: TourShotKind;
  label: string;
  shortTag: string;
  worldX: number;
  worldY: number;
  targetZoom: number;
  creatureId: number | null;
}

export interface PickTourShotParams {
  creatures: readonly Creature[];
  disturbance: DisturbanceState;
  worldW: number;
  worldH: number;
  tick: number;
  baseScale: number;
  maxZoom: number;
  prevShot: TourShot | null;
  shotIndex: number;
}

function zoomForTargetScale(targetScale: number, baseScale: number, maxZoom: number): number {
  const safeBase = Math.max(0.1, Number.isFinite(baseScale) ? baseScale : 1);
  const maxAllowed = Math.max(1.05, (Number.isFinite(maxZoom) ? maxZoom : 14) * 0.55);
  const minAllowed = Math.min(2.5, maxAllowed);
  return clamp(targetScale / safeBase, minAllowed, maxAllowed);
}

export function pickTourShot(params: PickTourShotParams): TourShot {
  const {
    creatures,
    disturbance,
    worldW,
    worldH,
    tick,
    baseScale,
    maxZoom,
    prevShot,
    shotIndex,
  } = params;

  const overviewShot: TourShot = {
    kind: 'overview',
    label: 'CONTINENTAL OVERVIEW',
    shortTag: 'WORLD',
    worldX: worldW * 0.5,
    worldY: worldH * 0.5,
    targetZoom: 1.05,
    creatureId: null,
  };

  if (shotIndex > 0 && shotIndex % 4 === 0) {
    return overviewShot;
  }

  const microZoom = zoomForTargetScale(16.5, baseScale, maxZoom);
  const migZoom = zoomForTargetScale(8.5, baseScale, maxZoom);
  const shockZoom = zoomForTargetScale(3.8, baseScale, maxZoom);

  let bestKind: TourShotKind = 'overview';
  let bestWorldX = worldW * 0.5;
  let bestWorldY = worldH * 0.5;
  let bestTargetZoom = 1.05;
  let bestCreatureId: number | null = null;
  let bestPlanName: string | null = null;
  let bestGen = 0;
  let hasBest = false;
  let bestScore = -Infinity;
  let bestPriorityId = Infinity;

  const prevCreatureId = prevShot ? prevShot.creatureId : null;
  const prevKind = prevShot ? prevShot.kind : null;

  if (
    disturbance.kind !== 'none' &&
    disturbance.intensity >= 0.25 &&
    (disturbance.radius ?? 0) > 0
  ) {
    let adjusted = 90 + disturbance.intensity * 25;
    if (prevKind === 'shock') adjusted -= 25;
    bestKind = 'shock';
    bestWorldX = Number.isFinite(disturbance.centerX) ? disturbance.centerX! : worldW * 0.5;
    bestWorldY = Number.isFinite(disturbance.centerY) ? disturbance.centerY! : worldH * 0.5;
    bestTargetZoom = shockZoom;
    bestCreatureId = null;
    bestScore = adjusted;
    bestPriorityId = -1;
    hasBest = true;
  }

  for (let i = 0; i < creatures.length; i++) {
    const c = creatures[i];
    if (!(c.energy > 0) || !(c.health > 0)) continue;
    const eFrac = c.energy / getEffectiveMaxEnergy(c);
    const samePrevCreature = prevCreatureId !== null && prevCreatureId === c.id;
    const creaturePenalty = samePrevCreature ? -45 : 0;

    if (c.huntTargetId !== null) {
      const adjusted =
        100 +
        (c.traits.dietKind === 'carnivore' ? 20 : 0) +
        Math.min(20, c.traits.mass * 4) +
        creaturePenalty +
        (prevKind === 'hunt' ? -25 : 0);
      if (!hasBest || adjusted > bestScore + 1e-9 || (Math.abs(adjusted - bestScore) <= 1e-9 && c.id < bestPriorityId)) {
        hasBest = true;
        bestScore = adjusted;
        bestPriorityId = c.id;
        bestKind = 'hunt';
        bestWorldX = c.x;
        bestWorldY = c.y;
        bestTargetZoom = microZoom;
        bestCreatureId = c.id;
        bestPlanName = c.traits.bodyPlan;
      }
    }

    if (c.hostId !== null) {
      const attachTicks = Number.isFinite(c.parasiteAttachTicks) ? c.parasiteAttachTicks : 0;
      const adjusted =
        96 +
        Math.min(14, attachTicks * 0.4) +
        creaturePenalty +
        (prevKind === 'parasitism' ? -25 : 0);
      if (!hasBest || adjusted > bestScore + 1e-9 || (Math.abs(adjusted - bestScore) <= 1e-9 && c.id < bestPriorityId)) {
        hasBest = true;
        bestScore = adjusted;
        bestPriorityId = c.id;
        bestKind = 'parasitism';
        bestWorldX = c.x;
        bestWorldY = c.y;
        bestTargetZoom = microZoom;
        bestCreatureId = c.id;
        bestPlanName = c.traits.bodyPlan;
      }
    }

    if (c.gestationTimer > 0 && c.gestationTimer <= 16) {
      const adjusted =
        92 +
        (17 - c.gestationTimer) +
        creaturePenalty +
        (prevKind === 'birth' ? -25 : 0);
      if (!hasBest || adjusted > bestScore + 1e-9 || (Math.abs(adjusted - bestScore) <= 1e-9 && c.id < bestPriorityId)) {
        hasBest = true;
        bestScore = adjusted;
        bestPriorityId = c.id;
        bestKind = 'birth';
        bestWorldX = c.x;
        bestWorldY = c.y;
        bestTargetZoom = microZoom;
        bestCreatureId = c.id;
        bestPlanName = c.traits.bodyPlan;
      }
    }

    if (c.mateWaitTicks > 0) {
      const adjusted =
        88 +
        Math.min(12, c.mateWaitTicks * 0.4) +
        creaturePenalty +
        (prevKind === 'courtship' ? -25 : 0);
      if (!hasBest || adjusted > bestScore + 1e-9 || (Math.abs(adjusted - bestScore) <= 1e-9 && c.id < bestPriorityId)) {
        hasBest = true;
        bestScore = adjusted;
        bestPriorityId = c.id;
        bestKind = 'courtship';
        bestWorldX = c.x;
        bestWorldY = c.y;
        bestTargetZoom = microZoom;
        bestCreatureId = c.id;
        bestPlanName = c.traits.bodyPlan;
      }
    }

    if (c.lastSymbiosisTick >= tick - 40) {
      const adjusted =
        95 +
        Math.min(15, c.symbiosisCount * 2) +
        creaturePenalty +
        (prevKind === 'symbiosis' ? -25 : 0);
      if (!hasBest || adjusted > bestScore + 1e-9 || (Math.abs(adjusted - bestScore) <= 1e-9 && c.id < bestPriorityId)) {
        hasBest = true;
        bestScore = adjusted;
        bestPriorityId = c.id;
        bestKind = 'symbiosis';
        bestWorldX = c.x;
        bestWorldY = c.y;
        bestTargetZoom = microZoom;
        bestCreatureId = c.id;
        bestPlanName = c.traits.bodyPlan;
      }
    }

    if (c.migrationTimer > 0) {
      const adjusted =
        80 +
        Math.min(15, c.migrationTimer * 0.1) +
        creaturePenalty +
        (prevKind === 'migration' ? -25 : 0);
      if (!hasBest || adjusted > bestScore + 1e-9 || (Math.abs(adjusted - bestScore) <= 1e-9 && c.id < bestPriorityId)) {
        hasBest = true;
        bestScore = adjusted;
        bestPriorityId = c.id;
        bestKind = 'migration';
        bestWorldX = c.x;
        bestWorldY = c.y;
        bestTargetZoom = migZoom;
        bestCreatureId = c.id;
        bestPlanName = c.traits.bodyPlan;
      }
    }

    const elderAdjusted =
      70 +
      c.genome.generation * 1.2 +
      c.offspringCount * 2 +
      eFrac * 5 +
      creaturePenalty +
      (prevKind === 'elder' ? -25 : 0);
    if (!hasBest || elderAdjusted > bestScore + 1e-9 || (Math.abs(elderAdjusted - bestScore) <= 1e-9 && c.id < bestPriorityId)) {
      hasBest = true;
      bestScore = elderAdjusted;
      bestPriorityId = c.id;
      bestKind = 'elder';
      bestWorldX = c.x;
      bestWorldY = c.y;
      bestTargetZoom = microZoom;
      bestCreatureId = c.id;
      bestPlanName = c.traits.bodyPlan;
      bestGen = c.genome.generation;
    }
  }

  if (!hasBest) return overviewShot;

  if (bestKind === 'shock') {
    return {
      kind: 'shock',
      label: `!${disturbance.kind.replaceAll('_', ' ').toUpperCase()} ZONE`,
      shortTag: 'SHOCK',
      worldX: bestWorldX,
      worldY: bestWorldY,
      targetZoom: bestTargetZoom,
      creatureId: null,
    };
  }
  const planLabel = (bestPlanName ?? 'serpent').replaceAll('_', ' ').toUpperCase();
  const label =
    bestKind === 'hunt'
      ? `HUNT · #${bestCreatureId} ${planLabel}`
      : bestKind === 'parasitism'
        ? `PARASITE · #${bestCreatureId} ${planLabel}`
        : bestKind === 'birth'
          ? `BIRTH SOON · #${bestCreatureId} ${planLabel}`
          : bestKind === 'courtship'
            ? `COURTSHIP · #${bestCreatureId} ${planLabel}`
            : bestKind === 'symbiosis'
              ? `SYMBIOSIS · #${bestCreatureId} ${planLabel}`
              : bestKind === 'migration'
                ? `MIGRATION · #${bestCreatureId} ${planLabel}`
                : `LINEAGE F${bestGen} · #${bestCreatureId} ${planLabel}`;
  const shortTag =
    bestKind === 'hunt'
      ? 'HUNT'
      : bestKind === 'parasitism'
        ? 'PAR'
        : bestKind === 'birth'
          ? 'BIRTH'
          : bestKind === 'courtship'
            ? 'COURT'
            : bestKind === 'symbiosis'
              ? 'SYMB'
              : bestKind === 'migration'
                ? 'MIGR'
                : `F${bestGen}`;
  return {
    kind: bestKind,
    label,
    shortTag,
    worldX: bestWorldX,
    worldY: bestWorldY,
    targetZoom: bestTargetZoom,
    creatureId: bestCreatureId,
  };
}

export function findMostInfectedHost(creatures: readonly Creature[]): Creature | null {
  let host: Creature | null = null;
  for (let i = 0; i < creatures.length; i++) {
    const c = creatures[i];
    if (!(c.energy > 0) || !(c.health > 0) || c.pathogenLoad <= 0) continue;
    if (
      host === null ||
      c.pathogenLoad > host.pathogenLoad + 1e-9 ||
      (Math.abs(c.pathogenLoad - host.pathogenLoad) <= 1e-9 && c.id < host.id)
    ) {
      host = c;
    }
  }
  return host;
}

export interface InspectedRelations {
  aliveParentIds: number[];
  huntTargetAlive: boolean;
  hostAlive: boolean;
  gestationMateId: number | null;
  gestationMateAlive: boolean;
}

export function buildInspectedRelations(
  creatures: readonly Creature[],
  data: CreatureInspectionData | null,
): InspectedRelations | null {
  if (!data) return null;
  let selfCreature: Creature | null = null;
  for (let i = 0; i < creatures.length; i++) {
    if (creatures[i].id === data.id) {
      selfCreature = creatures[i];
      break;
    }
  }
  const gestationMateId =
    selfCreature &&
    selfCreature.gestationTimer > 0 &&
    selfCreature.gestationMateId !== null &&
    selfCreature.gestationMateId >= 0
      ? selfCreature.gestationMateId
      : null;

  const parentSet = new Set<number>(data.parentIds);
  const aliveParents = new Set<number>();
  let huntTargetAlive = false;
  let hostAlive = false;
  let gestationMateAlive = false;

  for (let i = 0; i < creatures.length; i++) {
    const c = creatures[i];
    if (!(c.energy > 0) || c.health <= 0) continue;
    if (parentSet.has(c.id)) aliveParents.add(c.id);
    if (data.huntTargetId !== null && c.id === data.huntTargetId) huntTargetAlive = true;
    if (data.hostId !== null && c.id === data.hostId) hostAlive = true;
    if (gestationMateId !== null && c.id === gestationMateId) gestationMateAlive = true;
  }

  return {
    aliveParentIds: data.parentIds.filter((pid, idx, arr) => aliveParents.has(pid) && arr.indexOf(pid) === idx),
    huntTargetAlive,
    hostAlive,
    gestationMateId,
    gestationMateAlive,
  };
}

export const DISPATCH_COOLDOWN_MS = 20_000;

export type DispatchKind = 'shock' | 'outbreak' | 'generation' | 'apex' | 'bloom' | 'succession';

export interface TerrariumDispatch {
  id: number;
  kind: DispatchKind;
  tag: string;
  summary: string;
  actionLabel: string;
  worldX: number;
  worldY: number;
  creatureId: number | null;
}

export interface EvaluateDispatchParams {
  prev: TelemetrySnapshot | null;
  next: TelemetrySnapshot;
  creatures: readonly Creature[];
  worldW: number;
  worldH: number;
  nowMs: number;
  lastEmitMs: number;
  nextId: number;
}

export function evaluateTerrariumDispatch(
  params: EvaluateDispatchParams,
): TerrariumDispatch | null {
  const { prev, next, creatures, worldW, worldH, nowMs, lastEmitMs, nextId } = params;

  if (!prev) return null;
  if (next.tick <= 15) return null;
  if (next.tick < prev.tick) return null;
  if (next.tick - prev.tick > 120) return null;
  if (nowMs - lastEmitMs < DISPATCH_COOLDOWN_MS) return null;

  if (prev.stats.disturbance.kind === 'none' && next.stats.disturbance.kind !== 'none') {
    const dist = next.stats.disturbance;
    const rawLabel = dist.kind.replace('_', ' ');
    const tag = `!${rawLabel.toUpperCase()}`;
    const wx = Number.isFinite(dist.centerX) ? dist.centerX! : worldW * 0.5;
    const wy = Number.isFinite(dist.centerY) ? dist.centerY! : worldH * 0.5;
    return {
      id: nextId,
      kind: 'shock',
      tag,
      summary: `Localized ${rawLabel} wave emerging`,
      actionLabel: 'JUMP →',
      worldX: wx,
      worldY: wy,
      creatureId: null,
    };
  }

  if (prev.evolution.infectedCount < 14 && next.evolution.infectedCount >= 14) {
    const host = findMostInfectedHost(creatures);
    return {
      id: nextId,
      kind: 'outbreak',
      tag: 'OUTBREAK',
      summary: `${next.evolution.infectedCount} infected hosts detected`,
      actionLabel: 'JUMP →',
      worldX: host ? host.x : worldW * 0.5,
      worldY: host ? host.y : worldH * 0.5,
      creatureId: host ? host.id : null,
    };
  }

  if (
    next.evolution.maxGeneration >= 10 &&
    Math.floor(next.evolution.maxGeneration / 5) > Math.floor(prev.evolution.maxGeneration / 5)
  ) {
    let rep: Creature | null = null;
    let repEnergy = -Infinity;
    for (let i = 0; i < creatures.length; i++) {
      const c = creatures[i];
      if (!(c.energy > 0) || !(c.health > 0) || c.genome.generation !== next.evolution.maxGeneration) continue;
      const eFrac = c.energy / getEffectiveMaxEnergy(c);
      if (
        rep === null ||
        eFrac > repEnergy + 1e-9 ||
        (Math.abs(eFrac - repEnergy) <= 1e-9 && c.id < rep.id)
      ) {
        rep = c;
        repEnergy = eFrac;
      }
    }
    return {
      id: nextId,
      kind: 'generation',
      tag: `GEN F${next.evolution.maxGeneration}`,
      summary: rep
        ? `Lineage reached F${next.evolution.maxGeneration} (#${rep.id})`
        : `New lineage generation F${next.evolution.maxGeneration}`,
      actionLabel: 'FOLLOW →',
      worldX: rep ? rep.x : worldW * 0.5,
      worldY: rep ? rep.y : worldH * 0.5,
      creatureId: rep ? rep.id : null,
    };
  }

  if (prev.evolution.apexCarnivoreCount === 0 && next.evolution.apexCarnivoreCount >= 1) {
    let apex: Creature | null = null;
    for (let i = 0; i < creatures.length; i++) {
      const c = creatures[i];
      if (!(c.energy > 0) || !(c.health > 0) || c.traits.dietKind !== 'carnivore') continue;
      if (
        apex === null ||
        c.realizedTrophicLevel > apex.realizedTrophicLevel + 1e-9 ||
        (Math.abs(c.realizedTrophicLevel - apex.realizedTrophicLevel) <= 1e-9 && c.id < apex.id)
      ) {
        apex = c;
      }
    }
    return {
      id: nextId,
      kind: 'apex',
      tag: 'APEX T4+',
      summary: `Apex predator reached T${next.evolution.maxTrophicLevel.toFixed(1)}`,
      actionLabel: 'FOLLOW →',
      worldX: apex ? apex.x : worldW * 0.5,
      worldY: apex ? apex.y : worldH * 0.5,
      creatureId: apex ? apex.id : null,
    };
  }

  if (
    next.stats.biomeShifts > 0 &&
    Math.floor(next.stats.biomeShifts / 500) > Math.floor(prev.stats.biomeShifts / 500)
  ) {
    return {
      id: nextId,
      kind: 'succession',
      tag: 'BIOME SHIFT',
      summary: `${next.stats.biomeShifts} cumulative biome shifts`,
      actionLabel: 'VIEW →',
      worldX: worldW * 0.5,
      worldY: worldH * 0.5,
      creatureId: null,
    };
  }

  if (prev.stats.habitableFloraCoverage < 0.5 && next.stats.habitableFloraCoverage >= 0.5) {
    return {
      id: nextId,
      kind: 'bloom',
      tag: 'FLORA BLOOM',
      summary: `Habitable flora reached ${(next.stats.habitableFloraCoverage * 100).toFixed(0)}%`,
      actionLabel: 'VIEW →',
      worldX: worldW * 0.5,
      worldY: worldH * 0.5,
      creatureId: null,
    };
  }

  return null;
}
