import type { BioAudioEventKind } from '../audio/types.ts';
import type { Creature } from '../engine/Creature.ts';
import { toroidalDelta } from '../engine/SpatialHash.ts';
import type { RigidObject } from '../engine/types.ts';
import { ParticleSystem } from './ParticleSystem.ts';
import { SpinePool } from './SpinePool.ts';
import type { LodLevel } from './types.ts';
import type { VisibleWorldBounds } from './ViewportController.ts';

export type BioAudioEventCallback = (
  kind: BioAudioEventKind,
  worldX: number,
  worldY: number,
  hue: number,
  intensity: number,
  creatureId: number,
) => void;

interface TrackedCreatureSnap {
  x: number;
  y: number;
  hue: number;
  radius: number;
  activeSignal: -1 | 0 | 1;
  lastHitTick: number;
  lastAttackTick: number;
  lastSymbiosisTick: number;
  starving: boolean;
  lastDamageSource: 'none' | 'predation' | 'hazard' | 'disease';
  passId: number;
}

export interface TrackerSyncInput {
  tick: number;
  creatures: readonly Creature[];
  rigidObjects: readonly RigidObject[];
}

export function interpolateWorldCoord(
  prev: number,
  curr: number,
  alpha: number,
  span: number,
  isToroidal: boolean,
): number {
  if (!Number.isFinite(curr)) return 0;
  if (!Number.isFinite(prev) || alpha >= 0.999) {
    if (!isToroidal || span <= 0) return curr;
    const m = curr % span;
    return m < 0 ? m + span : m;
  }
  const raw = prev + toroidalDelta(prev, curr, span, isToroidal) * alpha;
  if (!isToroidal || span <= 0) return raw;
  const m = raw % span;
  return m < 0 ? m + span : m;
}

export function interpolateAngleShortest(prev: number, curr: number, alpha: number): number {
  if (!Number.isFinite(curr)) return 0;
  if (!Number.isFinite(prev) || alpha >= 1) return curr;
  let d = (curr - prev) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return prev + d * alpha;
}

export function interpolateCreatureX(
  c: Creature,
  alpha: number,
  worldW: number,
  isToroidal: boolean,
): number {
  return interpolateWorldCoord(c.prevX, c.x, alpha, worldW, isToroidal);
}

export function interpolateCreatureY(
  c: Creature,
  alpha: number,
  worldH: number,
  isToroidal: boolean,
): number {
  return interpolateWorldCoord(c.prevY, c.y, alpha, worldH, isToroidal);
}

export function isPointInVisibleBounds(
  x: number,
  y: number,
  margin: number,
  bounds: VisibleWorldBounds,
  worldW: number,
  worldH: number,
  isToroidal: boolean,
): boolean {
  if (
    x + margin >= bounds.minX &&
    x - margin <= bounds.maxX &&
    y + margin >= bounds.minY &&
    y - margin <= bounds.maxY
  ) {
    return true;
  }
  if (!isToroidal) return false;
  const gx = x < margin ? x + worldW : x > worldW - margin ? x - worldW : x;
  const gy = y < margin ? y + worldH : y > worldH - margin ? y - worldH : y;
  return (
    (gx !== x &&
      gx + margin >= bounds.minX &&
      gx - margin <= bounds.maxX &&
      y + margin >= bounds.minY &&
      y - margin <= bounds.maxY) ||
    (gy !== y &&
      x + margin >= bounds.minX &&
      x - margin <= bounds.maxX &&
      gy + margin >= bounds.minY &&
      gy - margin <= bounds.maxY) ||
    (gx !== x &&
      gy !== y &&
      gx + margin >= bounds.minX &&
      gx - margin <= bounds.maxX &&
      gy + margin >= bounds.minY &&
      gy - margin <= bounds.maxY)
  );
}

/**
 * Tracks simulation transitions across frames (births, deaths, combat hits,
 * signal emissions, swimming trails, interpolated Verlet spines, and rigid-object push luminescence)
 * purely in the renderer layer without touching engine state.
 */
export class VisualStateTracker {
  readonly spinePool = new SpinePool();
  readonly particles = new ParticleSystem();

  private readonly prevCreatures = new Map<number, TrackedCreatureSnap>();
  private readonly prevObjectPushes = new Map<number, { count: number; passId: number }>();
  private readonly objectPushGlow = new Map<number, number>();

  private syncPassId = 0;
  private lastSimTick = -1;
  private isWarm = false;
  private zoomOutFrames = 0;

  reset(): void {
    this.spinePool.clear();
    this.particles.clear();
    this.prevCreatures.clear();
    this.prevObjectPushes.clear();
    this.objectPushGlow.clear();
    this.lastSimTick = -1;
    this.isWarm = false;
    this.zoomOutFrames = 0;
  }

  getObjectPushGlow(objectId: number): number {
    return this.objectPushGlow.get(objectId) ?? 0;
  }

  sync(
    input: TrackerSyncInput,
    dtSec: number,
    emitParticles: boolean,
    lod: LodLevel,
    particleIntensity = 1,
    worldW = 256,
    worldH = 160,
    isToroidal = false,
    renderAlpha = 1,
    simTimeScale = 1,
    visibleBounds?: VisibleWorldBounds,
    scale?: number,
    onAudioEvent?: BioAudioEventCallback,
    selectedCreatureId?: number | null
  ): void {
    const dt = Number.isFinite(dtSec) ? Math.min(0.1, Math.max(0, dtSec)) : 0;
    const tickAdvanced = input.tick > this.lastSimTick;

    const prevSimTick = this.lastSimTick;
    if (prevSimTick >= 0 && input.tick < prevSimTick) {
      this.reset();
    }
    const tickDelta = prevSimTick < 0 || input.tick < prevSimTick ? 1 : Math.max(0, input.tick - prevSimTick);
    this.lastSimTick = input.tick;

    const safeTimeScale = Number.isFinite(simTimeScale) ? simTimeScale : 1;
    const isAdvancing = safeTimeScale > 0 || tickDelta > 0;
    const particleDt = isAdvancing ? dt * Math.max(0.28, Math.min(2.2, safeTimeScale || 1)) : 0;
    this.particles.update(particleDt, worldW, worldH, isToroidal);
    this.spinePool.beginFrame();

    if (scale !== undefined && scale < 1.35) {
      this.zoomOutFrames++;
    } else {
      this.zoomOutFrames = 0;
    }
    const skipSpinesForLod = this.zoomOutFrames >= 12;
    if (!skipSpinesForLod) {
      const safeAlpha = Number.isFinite(renderAlpha) ? renderAlpha : 1;
      const a = Math.min(1, Math.max(0, safeAlpha));
      for (let i = 0; i < input.creatures.length; i++) {
        const c = input.creatures[i];
        const rx = interpolateCreatureX(c, a, worldW, isToroidal);
        const ry = interpolateCreatureY(c, a, worldH, isToroidal);
        if (visibleBounds) {
          const margin = c.traits.boundingRadius * 3.2 + 3.0;
          if (!isPointInVisibleBounds(rx, ry, margin, visibleBounds, worldW, worldH, isToroidal)) {
            continue;
          }
        }
        const rAng = interpolateAngleShortest(c.prevAngle, c.angle, a);
        this.spinePool.syncCreature(c, input.tick, dt, rx, ry, rAng, safeTimeScale, worldW, worldH, isToroidal);
      }
    }
    this.spinePool.endFrame();

    // Update RigidObject push glow decay smoothly; only run full entity/object Map diff sweeps on simulation ticks
    const glowDecay = isAdvancing ? (dt > 0 ? Math.exp(-5.5 * dt) : 0.92) : 1;
    if (!tickAdvanced && this.isWarm) {
      if (isAdvancing && this.objectPushGlow.size > 0) {
        for (const [id, g] of this.objectPushGlow) {
          const nextGlow = g * glowDecay;
          if (nextGlow > 0.01) {
            this.objectPushGlow.set(id, nextGlow);
          } else {
            this.objectPushGlow.delete(id);
          }
        }
      }
      return;
    }

    this.syncPassId += 1;
    const pass = this.syncPassId;

    const trackEvents = emitParticles || Boolean(onAudioEvent);
    let audioPushBudget = onAudioEvent ? 2 : 0;

    for (let i = 0; i < input.rigidObjects.length; i++) {
      const obj = input.rigidObjects[i];
      const prevEntry = this.prevObjectPushes.get(obj.id);
      let glow = (this.objectPushGlow.get(obj.id) ?? 0) * glowDecay;

      if (prevEntry !== undefined && obj.pushCount > prevEntry.count) {
        glow = 1.0;
        const objInView =
          !visibleBounds ||
          isPointInVisibleBounds(obj.x, obj.y, 12, visibleBounds, worldW, worldH, isToroidal);
        if (objInView && emitParticles && this.isWarm && lod > 0 && particleIntensity > 0.35) {
          this.particles.emitSpark(obj.x, obj.y, 194, Math.atan2(obj.vy, obj.vx), 3);
        }
        if (objInView && onAudioEvent && this.isWarm && tickAdvanced && audioPushBudget > 0) {
          audioPushBudget -= 1;
          onAudioEvent('object_push', obj.x, obj.y, 194, 0.75, -1);
        }
      }
      if (prevEntry) {
        prevEntry.count = obj.pushCount;
        prevEntry.passId = pass;
      } else {
        this.prevObjectPushes.set(obj.id, { count: obj.pushCount, passId: pass });
      }
      if (glow > 0.01) {
        this.objectPushGlow.set(obj.id, glow);
      } else {
        this.objectPushGlow.delete(obj.id);
      }
    }
    for (const [id, entry] of this.prevObjectPushes) {
      if (entry.passId !== pass) {
        this.prevObjectPushes.delete(id);
        this.objectPushGlow.delete(id);
      }
    }

    const clampedIntensity = Number.isFinite(particleIntensity)
      ? Math.max(0, Math.min(1, particleIntensity))
      : 1;

    let mitosisBudget = 6;
    let deathBudget = 8;
    let sparkBudget = 8;
    let rippleBudget = 6;
    let symbiosisBudget = 4;
    let trailBudget = lod === 0 ? 0 : Math.round(12 * clampedIntensity);
    let audioBirthBudget = onAudioEvent ? 3 : 0;
    let audioPredBudget = onAudioEvent ? 3 : 0;
    let audioSignalBudget = onAudioEvent ? 3 : 0;
    let audioSymbiosisBudget = onAudioEvent ? 2 : 0;
    let audioDeathBudget = onAudioEvent ? 3 : 0;

    for (let i = 0; i < input.creatures.length; i++) {
      const c = input.creatures[i];
      const prev = this.prevCreatures.get(c.id);

      if (!prev) {
        if (
          this.isWarm &&
          c.genome.generation > 1 &&
          c.age < 35
        ) {
          const isSelected = selectedCreatureId != null && c.id === selectedCreatureId;
          const inView =
            !visibleBounds ||
            isPointInVisibleBounds(
              c.x,
              c.y,
              c.traits.boundingRadius * 3.0 + 8.0,
              visibleBounds,
              worldW,
              worldH,
              isToroidal,
            );
          if (inView && emitParticles && mitosisBudget > 0 && clampedIntensity > 0.25) {
            mitosisBudget -= 1;
            this.particles.emitMitosis(
              c.x,
              c.y,
              c.genome.hue,
              c.traits.boundingRadius,
              clampedIntensity < 0.7 ? 6 : 10
            );
          }
          if ((inView || isSelected) && onAudioEvent && tickAdvanced && audioBirthBudget > 0) {
            audioBirthBudget -= 1;
            onAudioEvent('birth', c.x, c.y, c.genome.hue, 0.9, c.id);
          }
        }
        this.prevCreatures.set(c.id, {
          x: c.x,
          y: c.y,
          hue: c.genome.hue,
          radius: c.traits.boundingRadius,
          activeSignal: c.activeSignal,
          lastHitTick: c.lastHitTick,
          lastAttackTick: c.lastAttackTick,
          lastSymbiosisTick: c.lastSymbiosisTick,
          starving: c.starving,
          lastDamageSource: c.lastDamageSource,
          passId: pass,
        });
        continue;
      }

      if (trackEvents && tickAdvanced) {
        const isSelected = selectedCreatureId != null && c.id === selectedCreatureId;
        const margin = c.traits.boundingRadius * 3.0 + 8.0;
        const inView =
          !visibleBounds ||
          isPointInVisibleBounds(c.x, c.y, margin, visibleBounds, worldW, worldH, isToroidal);
        const allowAudio = inView || isSelected;
        if (
          c.lastAttackTick > prev.lastAttackTick &&
          c.lastAttackTick >= input.tick - 6
        ) {
          const hitInView =
            !visibleBounds ||
            isPointInVisibleBounds(c.lastTargetX, c.lastTargetY, margin, visibleBounds, worldW, worldH, isToroidal);
          if (hitInView && emitParticles && sparkBudget > 0 && clampedIntensity > 0.2) {
            sparkBudget -= 1;
            this.particles.emitSpark(
              c.lastTargetX,
              c.lastTargetY,
              348,
              c.angle,
              clampedIntensity < 0.7 ? 4 : 6
            );
          }
          if ((hitInView || isSelected) && onAudioEvent && audioPredBudget > 0) {
            audioPredBudget -= 1;
            onAudioEvent('predation', c.lastTargetX, c.lastTargetY, c.genome.hue, 0.95, c.id);
          }
        }

        if (
          inView &&
          emitParticles &&
          c.lastHitTick > prev.lastHitTick &&
          c.lastHitTick >= input.tick - 6 &&
          sparkBudget > 0 &&
          clampedIntensity > 0.2
        ) {
          sparkBudget -= 1;
          this.particles.emitSpark(
            c.x,
            c.y,
            352,
            c.angle + Math.PI,
            clampedIntensity < 0.7 ? 4 : 6
          );
        }

        if (c.activeSignal !== 0 && prev.activeSignal === 0) {
          if (inView && emitParticles && rippleBudget > 0 && clampedIntensity > 0.3) {
            rippleBudget -= 1;
            const sigHue = c.activeSignal > 0 ? 158 : 36;
            this.particles.emitRipple(c.x, c.y, sigHue, 5.5 + c.signalStrength * 2.5);
          }
          if (allowAudio && onAudioEvent && audioSignalBudget > 0) {
            audioSignalBudget -= 1;
            const sigHue = c.activeSignal > 0 ? 158 : 36;
            onAudioEvent('signal', c.x, c.y, sigHue, Math.min(1, 0.55 + c.signalStrength * 0.45), c.id);
          }
        }

        if (
          c.lastSymbiosisTick > prev.lastSymbiosisTick &&
          c.lastSymbiosisTick >= input.tick - 6
        ) {
          if (inView && emitParticles && symbiosisBudget > 0 && clampedIntensity > 0.25) {
            symbiosisBudget -= 1;
            this.particles.emitSymbiosisRipple(c.x, c.y, c.traits.boundingRadius);
          }
          if (allowAudio && onAudioEvent && audioSymbiosisBudget > 0) {
            audioSymbiosisBudget -= 1;
            onAudioEvent('symbiosis', c.x, c.y, c.genome.hue, 0.85, c.id);
          }
        }

        if (inView && emitParticles && trailBudget > 0 && lod >= 1) {
          const spdSq = c.vx * c.vx + c.vy * c.vy;
          if (spdSq > 2.2 && (c.id + input.tick) % 3 === 0) {
            trailBudget -= 1;
            const cosA = Math.cos(c.angle);
            const sinA = Math.sin(c.angle);
            this.particles.emitTrail(
              c.x - cosA * c.traits.boundingRadius * 1.15,
              c.y - sinA * c.traits.boundingRadius * 1.15,
              -c.vx,
              -c.vy,
              c.genome.hue,
              Math.max(0.11, c.traits.boundingRadius * 0.22)
            );
          }
        }
      }

      prev.x = c.x;
      prev.y = c.y;
      prev.hue = c.genome.hue;
      prev.radius = c.traits.boundingRadius;
      prev.activeSignal = c.activeSignal;
      prev.lastHitTick = c.lastHitTick;
      prev.lastAttackTick = c.lastAttackTick;
      prev.lastSymbiosisTick = c.lastSymbiosisTick;
      prev.starving = c.starving;
      prev.lastDamageSource = c.lastDamageSource;
      prev.passId = pass;
    }

    for (const [id, snap] of this.prevCreatures) {
      if (snap.passId !== pass) {
        if (this.isWarm && tickAdvanced) {
          const isSelected = selectedCreatureId != null && id === selectedCreatureId;
          const inView =
            !visibleBounds ||
            isPointInVisibleBounds(
              snap.x,
              snap.y,
              snap.radius * 3.0 + 8.0,
              visibleBounds,
              worldW,
              worldH,
              isToroidal,
            );
          if (inView && emitParticles && deathBudget > 0 && clampedIntensity > 0.2) {
            deathBudget -= 1;
            const cnt = clampedIntensity < 0.7 ? 6 : 11;
            if (snap.lastDamageSource === 'predation') {
              this.particles.emitPredationKill(snap.x, snap.y, snap.radius, cnt);
            } else if (snap.lastDamageSource === 'disease') {
              this.particles.emitDiseaseDeath(snap.x, snap.y, snap.radius, cnt);
            } else if (snap.starving) {
              this.particles.emitStarvationDeath(snap.x, snap.y, snap.radius, cnt);
            } else {
              this.particles.emitDeathBurst(snap.x, snap.y, snap.hue, snap.radius, cnt);
            }
          }
          if ((inView || isSelected) && onAudioEvent && audioDeathBudget > 0) {
            if (snap.lastDamageSource === 'predation') {
              audioDeathBudget -= 1;
              onAudioEvent('kill', snap.x, snap.y, snap.hue, 1.0, id);
            } else if (snap.lastDamageSource === 'disease') {
              audioDeathBudget -= 1;
              onAudioEvent('disease_death', snap.x, snap.y, snap.hue, 0.85, id);
            }
          }
        }
        this.prevCreatures.delete(id);
      }
    }

    this.isWarm = true;
  }
}
