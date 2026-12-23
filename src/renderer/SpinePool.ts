import type { Creature } from '../engine/Creature.ts';
import type { BodyPlan, LocomotionMode, PatternKind } from '../engine/types.ts';

export const MAX_SPINE_NODES = 12;
export const MAX_POOLED_SPINES = 3200;

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Pooled Verlet spine chain + cached morphological profile for zero-GC multi-body-plan rendering.
 */
export class CreatureSpine {
  readonly x = new Float32Array(MAX_SPINE_NODES);
  readonly y = new Float32Array(MAX_SPINE_NODES);
  nodeCount = 6;
  restDist = 0.25;
  swimPhase = 0;
  gaitPhase = 0;
  pulseFactor = 0.5;
  spinAngle = 0;
  stalkFactor = 0;
  jawOpen = 0;
  prevAnchorX = 0;
  prevAnchorY = 0;
  lastTick = 0;
  lastPassId = 0;

  // Cached morphological differentiation traits (updated only on creation / structural change)
  speedFactor = 0.35;
  armorNorm = 0;
  bulkNorm = 0.4;
  eyeCount = 2;
  eyeSizeFactor = 0.4;
  smellNorm = 0;
  thrusterCount = 1;
  wingCount = 0;
  legCount = 0;
  tentacleCount = 0;
  hasGland = false;
  lengthMult = 1.0;
  widthMult = 1.0;

  bodyPlan: BodyPlan = 'serpent';
  locomotionMode: LocomotionMode = 'undulate';
  symmetryOrder = 2;
  limbCount = 2;
  bodyAspect = 1.0;
  appendageLength = 1.0;
  gaitFrequency = 1.1;
  patternKind: PatternKind = 'solid';
  secondaryHueOffset = 40;
  eyePlacement = 0.5;
  dentition = 0.5;
  gutLength = 0.5;

  updateVisualProfile(creature: Creature): void {
    const traits = creature.traits;
    const genome = creature.genome;
    const segs = genome.segments;

    this.bodyPlan = traits.bodyPlan;
    this.locomotionMode = traits.locomotionMode;
    this.symmetryOrder = genome.symmetryOrder;
    this.limbCount = genome.limbCount;
    this.bodyAspect = genome.bodyAspect;
    this.appendageLength = genome.appendageLength;
    this.gaitFrequency = genome.gaitFrequency;
    this.patternKind = genome.patternKind;
    this.secondaryHueOffset = genome.secondaryHueOffset;
    this.eyePlacement = genome.eyePlacement;
    this.dentition = genome.dentition;
    this.gutLength = genome.gutLength;

    this.speedFactor = clamp01((traits.thrustPower - 0.38) / 2.12);
    this.armorNorm = clamp01(traits.armorFactor / 0.62);
    this.bulkNorm = clamp01((traits.mass - 0.45) / 2.2);

    const rays = traits.eyeRays;
    this.eyeCount = Math.min(4, Math.max(1, rays.length));
    if (rays.length > 0) {
      let rangeSum = 0;
      for (let r = 0; r < rays.length; r++) rangeSum += rays[r].range;
      this.eyeSizeFactor = clamp01((rangeSum / rays.length - 4.5) / 9.0);
    } else {
      this.eyeSizeFactor = 0.2;
    }

    this.smellNorm = clamp01((traits.smellGain - 0.4) / 1.4);
    this.hasGland = traits.pheromonePower > 0.15;

    let thrusters = 0;
    let wings = 0;
    let legs = 0;
    let tentacles = 0;
    for (let i = 0; i < segs.length; i++) {
      const st = segs[i].type;
      if (st === 'thruster') thrusters++;
      else if (st === 'fin_wing') wings++;
      else if (st === 'limb_leg') legs++;
      else if (st === 'tentacle_cilia') tentacles++;
    }
    this.thrusterCount = thrusters;
    this.wingCount = wings;
    this.legCount = legs;
    this.tentacleCount = tentacles;

    // Fast swimmers stretch sleeker & longer; heavy armored organisms appear thicker & sturdier
    const rawLen = 0.84 + this.speedFactor * 0.64 - this.armorNorm * 0.16;
    const rawWidth = 0.88 + this.armorNorm * 0.38 + this.bulkNorm * 0.18 - this.speedFactor * 0.24;
    this.lengthMult = Math.min(1.55, Math.max(0.72, rawLen));
    this.widthMult = Math.min(1.48, Math.max(0.68, rawWidth));
  }

  initializeBehindPose(
    renderX: number,
    renderY: number,
    renderAngle: number,
    creature: Creature,
    nodeCount: number,
    tick: number,
  ): void {
    this.nodeCount = Math.min(MAX_SPINE_NODES, Math.max(4, nodeCount));
    this.updateVisualProfile(creature);

    const effRadius = creature.effectiveRadius();
    const headLead = effRadius * 0.44 * this.lengthMult;
    const totalLength = Math.max(0.65, effRadius * 2.05 * this.lengthMult);
    this.restDist = totalLength / (this.nodeCount - 1);

    const cosA = Math.cos(renderAngle);
    const sinA = Math.sin(renderAngle);
    const headX = renderX + cosA * headLead;
    const headY = renderY + sinA * headLead;

    for (let i = 0; i < this.nodeCount; i++) {
      this.x[i] = headX - cosA * (i * this.restDist);
      this.y[i] = headY - sinA * (i * this.restDist);
    }

    this.prevAnchorX = renderX;
    this.prevAnchorY = renderY;
    this.lastTick = tick;
  }

  initializeBehind(creature: Creature, nodeCount: number, tick: number): void {
    this.initializeBehindPose(creature.x, creature.y, creature.angle, creature, nodeCount, tick);
  }
}

export function desiredSpineNodesForCreature(creature: Creature): number {
  const segLen = creature.genome.segments.length;
  switch (creature.traits.bodyPlan) {
    case 'serpent':
      return Math.min(MAX_SPINE_NODES, Math.max(7, segLen + 4));
    case 'leviathan':
      return Math.min(MAX_SPINE_NODES, Math.max(8, segLen + 4));
    case 'annelid':
      return Math.min(MAX_SPINE_NODES, Math.max(9, segLen + 5));
    case 'eurypterid':
      return Math.min(9, Math.max(6, segLen + 2));
    case 'salp':
      return Math.min(8, Math.max(6, segLen + 1));
    case 'rotifer':
      return Math.min(7, Math.max(5, segLen));
    case 'crinoid':
      return 6;
    case 'comb_jelly':
      return 5;
    case 'siphonophore':
      return Math.min(MAX_SPINE_NODES, Math.max(8, segLen + 5));
    case 'cephalopod':
      return Math.min(9, Math.max(6, segLen + 1));
    case 'arthropod':
      return Math.min(7, Math.max(5, segLen));
    case 'trilobite':
      return Math.min(8, Math.max(6, segLen + 1));
    case 'crustacean':
      return Math.min(8, Math.max(5, segLen + 1));
    case 'nautilus':
      return Math.min(7, Math.max(5, segLen));
    case 'medusa':
      return Math.min(8, Math.max(5, segLen));
    case 'manta':
      return Math.min(7, Math.max(5, segLen));
    case 'echinoderm':
    case 'radiolarian':
      return 5;
    case 'amoeboid':
    case 'ciliate':
      return Math.min(6, Math.max(5, segLen));
  }
}

/**
 * Object-pooled manager for creature Verlet spines & multi-body-plan biomechanical phase
 * so per-frame animation allocates zero garbage after steady state.
 */
export class SpinePool {
  private readonly active = new Map<number, CreatureSpine>();
  private readonly freePool: CreatureSpine[] = [];
  private passId = 0;

  get activeCount(): number {
    return this.active.size;
  }

  get freeCount(): number {
    return this.freePool.length;
  }

  beginFrame(): number {
    this.passId += 1;
    return this.passId;
  }

  syncCreature(
    creature: Creature,
    tick: number,
    dtSec: number,
    renderX = creature.x,
    renderY = creature.y,
    renderAngle = creature.angle,
    simTimeScale = 1.0,
    worldW = 0,
    worldH = 0,
    isToroidal = false,
  ): CreatureSpine {
    const safeX = Number.isFinite(renderX) ? renderX : Number.isFinite(creature.x) ? creature.x : 0;
    const safeY = Number.isFinite(renderY) ? renderY : Number.isFinite(creature.y) ? creature.y : 0;
    const safeAngle = Number.isFinite(renderAngle)
      ? renderAngle
      : Number.isFinite(creature.angle)
        ? creature.angle
        : 0;
    const desiredNodes = desiredSpineNodesForCreature(creature);

    let spine = this.active.get(creature.id);
    if (!spine) {
      spine = this.freePool.pop() ?? new CreatureSpine();
      spine.swimPhase = (creature.id * 1.618) % (Math.PI * 2);
      spine.gaitPhase = (creature.id * 2.137) % (Math.PI * 2);
      spine.spinAngle = (creature.id * 0.785) % (Math.PI * 2);
      spine.pulseFactor = 0.5 + 0.5 * Math.sin(spine.gaitPhase);
      spine.stalkFactor = 0;
      spine.jawOpen = 0;
      spine.initializeBehindPose(safeX, safeY, safeAngle, creature, desiredNodes, tick);
      spine.lastPassId = this.passId;
      this.active.set(creature.id, spine);
      return spine;
    }

    spine.lastPassId = this.passId;

    // Detect toroidal edge crossings (shift spine continuously) vs sudden teleports
    let jumpDx = safeX - spine.prevAnchorX;
    let jumpDy = safeY - spine.prevAnchorY;
    if (isToroidal && worldW > 0 && worldH > 0) {
      const halfW = worldW * 0.5;
      const halfH = worldH * 0.5;
      const shiftX = jumpDx > halfW ? worldW : jumpDx < -halfW ? -worldW : 0;
      const shiftY = jumpDy > halfH ? worldH : jumpDy < -halfH ? -worldH : 0;
      if (shiftX !== 0 || shiftY !== 0) {
        for (let k = 0; k < spine.nodeCount; k++) {
          spine.x[k] += shiftX;
          spine.y[k] += shiftY;
        }
        spine.prevAnchorX += shiftX;
        spine.prevAnchorY += shiftY;
        jumpDx = safeX - spine.prevAnchorX;
        jumpDy = safeY - spine.prevAnchorY;
      }
    }
    const maxStepSq = Math.max(144, (12 * Math.max(1, simTimeScale)) ** 2);
    if (
      jumpDx * jumpDx + jumpDy * jumpDy > maxStepSq ||
      spine.nodeCount !== desiredNodes ||
      spine.bodyPlan !== creature.traits.bodyPlan
    ) {
      spine.initializeBehindPose(safeX, safeY, safeAngle, creature, desiredNodes, tick);
      return spine;
    }

    spine.prevAnchorX = safeX;
    spine.prevAnchorY = safeY;

    const tickDelta = Math.max(0, tick - spine.lastTick);
    spine.lastTick = tick;

    if (simTimeScale <= 0 && tickDelta === 0) {
      return spine;
    }

    const effectiveDt = Number.isFinite(dtSec) ? Math.min(0.05, Math.max(0, dtSec)) : 0;
    const speed = Math.hypot(creature.vx, creature.vy);
    const thrustAbs = Math.abs(creature.lastThrust);

    // Advance swimming wave + biomechanical gait phase scaled by species gaitFrequency
    if (simTimeScale > 0 || tickDelta > 0) {
      const pace = simTimeScale > 0 ? Math.min(2.6, Math.max(0.18, simTimeScale)) : 1.0;
      const animStep =
        effectiveDt > 0 ? effectiveDt * pace : Math.min(0.04, Math.max(0.016, tickDelta * 0.016));
      spine.swimPhase +=
        animStep * (2.2 + thrustAbs * 8.5 + spine.speedFactor * 1.6 + Math.min(3.5, speed * 1.2));
      spine.gaitPhase +=
        animStep * (2.4 + thrustAbs * 7.5 + Math.min(3.0, speed * 1.1)) * spine.gaitFrequency;
      spine.pulseFactor = 0.5 + 0.5 * Math.sin(spine.gaitPhase);
      if (
        spine.bodyPlan === 'echinoderm' ||
        spine.bodyPlan === 'radiolarian' ||
        spine.bodyPlan === 'crinoid' ||
        spine.locomotionMode === 'radial_spin'
      ) {
        spine.spinAngle += animStep * (0.75 + thrustAbs * 2.2 + speed * 1.1) * spine.gaitFrequency;
      }
    }

    // Articulated jaw & stalk crouch interpolation
    let jawTarget = creature.attackCooldown > 0 ? Math.min(1, creature.attackCooldown / 8) : 0;
    if (creature.traits.dietKind !== 'herbivore') {
      const rays = creature.traits.eyeRays;
      for (let r = 0; r < rays.length; r++) {
        const hitKind = creature.rayHits[r * 2 + 1];
        const hitDist = creature.rayHits[r * 2];
        if (hitKind === 2 && hitDist < 0.72) {
          jawTarget = Math.max(jawTarget, 0.35 + (1 - hitDist) * 0.65);
          break;
        }
      }
      if (creature.lastEat > 0.25) {
        jawTarget = Math.max(jawTarget, 0.78);
      }
    }
    const jawAlpha = effectiveDt > 0 ? 1 - Math.exp(-10 * effectiveDt) : 0.3;
    spine.jawOpen += (jawTarget - spine.jawOpen) * jawAlpha;
    const targetStalk =
      creature.lastBurst < -0.2 ? Math.min(1, (-creature.lastBurst - 0.2) / 0.8) : 0;
    spine.stalkFactor += (targetStalk - spine.stalkFactor) * jawAlpha;

    const effRadius = creature.effectiveRadius();
    const headLead = effRadius * 0.44 * spine.lengthMult;
    const totalLength = Math.max(0.65, effRadius * 2.05 * spine.lengthMult);
    spine.restDist = totalLength / (spine.nodeCount - 1);

    const cosA = Math.cos(safeAngle);
    const sinA = Math.sin(safeAngle);
    const perpX = -sinA;
    const perpY = cosA;

    spine.x[0] = safeX + cosA * headLead;
    spine.y[0] = safeY + sinA * headLead;

    const rest = spine.restDist;
    const waveMult =
      spine.bodyPlan === 'serpent' || spine.bodyPlan === 'annelid'
        ? 1.25
        : spine.bodyPlan === 'leviathan' || spine.bodyPlan === 'eurypterid'
          ? 1.05
          : spine.bodyPlan === 'siphonophore'
            ? 1.35
            : spine.bodyPlan === 'arthropod' ||
                spine.bodyPlan === 'crustacean' ||
                spine.bodyPlan === 'trilobite'
              ? 0.28
              : spine.bodyPlan === 'echinoderm' ||
                  spine.bodyPlan === 'radiolarian' ||
                  spine.bodyPlan === 'crinoid' ||
                  spine.bodyPlan === 'manta' ||
                  spine.bodyPlan === 'nautilus'
                ? 0.38
                : 0.72;
    const swimAmpBase =
      (0.045 + thrustAbs * 0.14 + spine.speedFactor * 0.03) * spine.restDist * waveMult;
    const followAlpha = effectiveDt > 0 ? Math.min(0.65, 1 - Math.exp(-20 * effectiveDt)) : 0.28;

    for (let i = 1; i < spine.nodeCount; i++) {
      const px = spine.x[i - 1];
      const py = spine.y[i - 1];
      const frac = i / (spine.nodeCount - 1);
      const wave = Math.sin(spine.swimPhase - i * 0.72) * swimAmpBase * (0.35 + frac);

      const idealX = px - cosA * rest + perpX * wave;
      const idealY = py - sinA * rest + perpY * wave;

      let cx = spine.x[i] + (idealX - spine.x[i]) * followAlpha;
      let cy = spine.y[i] + (idealY - spine.y[i]) * followAlpha;

      let dx = cx - px;
      let dy = cy - py;
      let dist = Math.hypot(dx, dy);
      if (dist < 1e-5) {
        dx = -cosA;
        dy = -sinA;
        dist = 1;
      }

      const scale = rest / dist;
      cx = px + dx * scale;
      cy = py + dy * scale;

      spine.x[i] = cx;
      spine.y[i] = cy;
    }

    return spine;
  }

  get(creatureId: number): CreatureSpine | undefined {
    return this.active.get(creatureId);
  }

  endFrame(): void {
    for (const [id, spine] of this.active) {
      if (spine.lastPassId !== this.passId) {
        this.active.delete(id);
        if (this.freePool.length < MAX_POOLED_SPINES) {
          this.freePool.push(spine);
        }
      }
    }
  }

  clear(): void {
    for (const spine of this.active.values()) {
      if (this.freePool.length < MAX_POOLED_SPINES) {
        this.freePool.push(spine);
      }
    }
    this.active.clear();
  }
}
