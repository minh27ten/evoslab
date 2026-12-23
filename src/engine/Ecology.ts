import {
  ENERGY_PER_NUTRIENT,
  NEWBORN_IMMUNITY_TICKS,
  PARENT_OFFSPRING_IMMUNITY_TICKS,
  PREDATION_ASSIMILATION,
  type Creature,
} from './Creature.ts';
import { computeGeneticDistance } from './Genome.ts';
import { circularHueDistance, clamp } from './mathUtils.ts';
import { SpatialHash, toroidalDelta } from './SpatialHash.ts';
import { TERRAIN_REFUGE } from './Terrain.ts';
import type { BoundaryMode } from './types.ts';
import type { WorldGrid } from './WorldGrid.ts';

export interface EcologyStepCounts {
  predationEvents: number;
  predationKills: number;
  packKills: number;
  signalEvents: number;
  activeTribeSignals: number;
  symbiosisEvents: number;
  aposematicAvoids: number;
  parasiteEvents: number;
  secondaryAssimilatedEnergy: number;
}

/** Computes effective strain-matched host immunity against a pathogen strain, scaled by evolvable immuneInvestment. */
export function computeEffectiveImmunity(c: Creature, strain: number): number {
  if (c.immunity <= 0) return 0;
  if (strain > 0 && c.immuneStrain === strain) return c.immunity;
  if (strain > 0 && c.immuneStrain > 0) {
    return c.immunity * (0.18 + 0.30 * clamp(c.genome.immuneInvestment, 0, 1));
  }
  return c.immunity * 0.65;
}

/** Returns whether a creature acts as an opportunistic cleaner symbiote (unified truce & cleaning role). */
export function isActiveCleaner(c: Creature): boolean {
  return (
    c.traits.dietKind !== 'carnivore' &&
    (c.traits.niche === 'symbiotic' ||
      c.genome.detritivory >= 0.35 ||
      c.traits.filterEfficiency >= 0.30)
  );
}

/** Computes learned aposematic aversion [0, 1] from predator noxious-prey memory to candidate warning coloration. */
export function computeAposematicAversion(predator: Creature, prey: Creature): number {
  if (predator.aversionTimer <= 0 || predator.aversionHue < 0) return 0;
  const hueDiff = circularHueDistance(predator.aversionHue, prey.genome.hue);
  const hueSim = Math.max(0, 1.0 - hueDiff / 42);
  if (hueSim <= 0) return 0;
  const patternMatch =
    predator.aversionPattern !== 'none' && predator.aversionPattern === prey.genome.patternKind;
  const patScale = patternMatch ? 1.0 : 0.65;
  const timerScale = clamp(predator.aversionTimer / 60, 0, 1);
  return hueSim * patScale * timerScale;
}

/** Computes effective offensive strike capability from carnivore mouth traits, fang dentition, ambush posture, and life stage. */
export function computeAttackPower(c: Creature): number {
  if (c.traits.carnivoreEfficiency <= 0) return 0;
  const ageStat = c.getAgeModifiers().statMult;
  const weakness = c.starving ? 0.85 : 1.0;
  const woundMult = 0.72 + 0.28 * clamp(c.health, 0, 1);
  const ambushMult = c.lastBurst < -0.2 ? 1.0 + Math.min(0.22, -c.lastBurst * 0.22) : 1.0;
  const fangMult = 0.88 + c.traits.armorPenetration * 0.28;
  return (
    c.traits.carnivoreEfficiency *
    (0.68 + c.traits.mass * 0.24) *
    weakness *
    woundMult *
    ageStat *
    ambushMult *
    fangMult
  );
}

/** Computes physical defense rating from body mass, armor factor, armed-omnivore deterrent, and life stage. */
export function computeDefensePower(c: Creature): number {
  const ageStat = c.getAgeModifiers().statMult;
  const woundMult = 0.65 + 0.35 * clamp(c.health, 0, 1);
  const omniArmament =
    c.traits.dietKind === 'omnivore' && c.traits.carnivoreEfficiency > 0
      ? 1.0 + Math.min(0.24, c.traits.carnivoreEfficiency * 0.16)
      : 1.0;
  const anchorMult = 1.0 + c.traits.anchorGrip * 0.18;
  const braceMult = 1.0 + (Math.max(0, c.lastSpecial - 0.35) / 0.65) * 0.14;
  return (
    (0.45 + c.traits.mass * 0.48) *
    (1.0 + c.traits.armorFactor * 1.45) *
    woundMult *
    ageStat *
    omniArmament *
    anchorMult *
    braceMult
  );
}

/** Scores prey vulnerability so carnivores selectively sanitize weak, aging, injured, or isolated individuals. */
export function computePreyVulnerabilityScore(
  prey: Creature,
  distSq: number,
  preyNeighborCount: number,
): number {
  const eFrac = prey.energy / Math.max(1, prey.effectiveMaxEnergy());
  const weakBonus = (1.0 - eFrac) * 0.55 + (prey.starving ? 0.35 : 0) + (1.0 - clamp(prey.health, 0, 1)) * 0.45;
  const sickBonus = prey.pathogenLoad * 0.42;
  const stage = prey.getAgeModifiers().stage;
  const elderBonus = stage === 'elder' ? 0.35 : stage === 'juvenile' ? -0.10 : 0;
  const stragglerBonus = preyNeighborCount <= 1 ? (prey.traits.dietKind === 'omnivore' ? 0.08 : 0.28) : 0;
  const armedOmniPenalty = prey.traits.dietKind === 'omnivore' && !prey.starving ? -0.40 : 0;
  return weakBonus + sickBonus + elderBonus + stragglerBonus + armedOmniPenalty - distSq * 0.025;
}

/**
 * Prevents predator cannibalism of newborn offspring and immediate young kin.
 */
export function isKinProtected(predator: Creature, prey: Creature): boolean {
  const preyStage = prey.getAgeModifiers().stage;
  if (
    prey.parentIds.includes(predator.id) &&
    (prey.age < PARENT_OFFSPRING_IMMUNITY_TICKS || preyStage === 'juvenile')
  ) {
    return true;
  }

  if (prey.age < NEWBORN_IMMUNITY_TICKS) {
    const sameSpeciesOrLineage =
      predator.genome.lineageId === prey.genome.lineageId ||
      predator.genome.speciesId === prey.genome.speciesId;
    const sameGuildAndKin =
      predator.traits.dietKind === prey.traits.dietKind &&
      computeGeneticDistance(predator.genome, prey.genome) < 0.20;
    if (sameSpeciesOrLineage || sameGuildAndKin) return true;
  }

  return false;
}

/**
 * Determines whether `prey` is a valid ecological target for `predator` based on
 * trophic guild, kin/newborn immunity, size/armor disparity, and hunger state.
 */
export function isSuitablePrey(
  predator: Creature,
  prey: Creature,
  ignoreAposematic = false,
): boolean {
  if (
    predator.id === prey.id ||
    prey.energy <= 0 ||
    prey.health <= 0 ||
    predator.traits.carnivoreEfficiency <= 0
  ) {
    return false;
  }

  if (isKinProtected(predator, prey)) {
    return false;
  }

  const predMaxE = predator.effectiveMaxEnergy();
  const preyMaxE = prey.effectiveMaxEnergy();

  // Symbiotic cleaner truce: infected hosts tolerate active cleaners unless critically starving
  if (
    isActiveCleaner(prey) &&
    predator.pathogenLoad > 0.20 &&
    predator.energy > predMaxE * 0.35
  ) {
    return false;
  }

  if (
    !ignoreAposematic &&
    predator.energy > predMaxE * 0.26 &&
    computeAposematicAversion(predator, prey) > 0.35
  ) {
    return false;
  }

  const criticallyStarving = predator.energy < predMaxE * 0.14;
  const crossGuildHunt = predator.traits.dietKind !== prey.traits.dietKind;
  const sameLineageOrSpecies =
    predator.genome.lineageId === prey.genome.lineageId ||
    predator.genome.speciesId === prey.genome.speciesId;
  let hueDist = -1;
  const isKin = crossGuildHunt
    ? predator.traits.dietKind !== 'carnivore' && sameLineageOrSpecies
    : sameLineageOrSpecies ||
      (hueDist = circularHueDistance(predator.genome.hue, prey.genome.hue)) <= 26 ||
      (hueDist <= 45 && computeGeneticDistance(predator.genome, prey.genome) < 0.22);
  if (isKin && (!criticallyStarving || prey.getAgeModifiers().stage === 'juvenile')) {
    return false;
  }

  // Avoid attacking disproportionately massive / armored targets unless they are already severely weakened
  const maxMassRatio =
    predator.traits.dietKind === 'carnivore'
      ? 1.44 +
        predator.traits.armorPenetration * 0.55 +
        predator.traits.venomFactor * 0.20 +
        predator.genome.packCoordination * 0.15
      : 1.35;
  if (prey.traits.mass > predator.traits.mass * maxMassRatio && prey.energy > preyMaxE * 0.35) {
    return false;
  }

  const atk = computeAttackPower(predator);
  const def = computeDefensePower(prey);

  if (predator.traits.dietKind === 'carnivore' && prey.traits.dietKind === 'carnivore') {
    if (prey.getAgeModifiers().stage === 'juvenile') return false;
    const apexDominance =
      predator.energy < predMaxE * 0.42 &&
      (predator.realizedTrophicLevel >= prey.realizedTrophicLevel + 0.25 ||
        predator.traits.mass > prey.traits.mass * 1.18) &&
      atk > def * 1.12;
    return apexDominance || (criticallyStarving && atk > def * 1.35);
  }

  if (
    predator.traits.dietKind === 'carnivore' &&
    prey.traits.dietKind === 'omnivore' &&
    prey.traits.carnivoreEfficiency > 0 &&
    !prey.starving &&
    prey.energy > preyMaxE * 0.35
  ) {
    const outmatched =
      atk > def * 1.08 && predator.traits.mass > prey.traits.mass * 1.12;
    const desperatePred = predator.energy < predMaxE * 0.36;
    if (!outmatched && !desperatePred) return false;
  }

  if (predator.traits.dietKind === 'omnivore') {
    if (prey.traits.dietKind === 'carnivore' && prey.energy > preyMaxE * 0.20) {
      return false;
    }
    const switchThresh = 0.36 + Math.max(0.32, predator.dietSwitch) * 0.34;
    const hungry = predator.energy < predMaxE * switchThresh;
    if (!hungry) return false;
    return (
      prey.traits.mass <= predator.traits.mass * 0.96 ||
      prey.energy < preyMaxE * 0.42
    );
  }

  return true;
}

const packmateScratch: Creature[] = [];
const creatureByIdScratch = new Map<number, Creature>();
const hostHasParasiteScratch = new Map<number, Creature[]>();
const dislodgedParasitesScratch = new Set<number>();

/**
 * Resolves selective predation (carnivores & hungry omnivores with bite-arc alignment
 * and strict mass-energy assimilation), digital swarm signaling, ectoparasitism, and cooperative mutualism.
 */
export function resolvePredationAndMutualism(
  creatures: Creature[],
  spatialHash: SpatialHash,
  grid: WorldGrid,
  tick: number,
  boundary: BoundaryMode,
  neighborBuf: number[],
  carnSatietyRatio = 0.78,
  allowCarnReproHuntBoost = true,
  carnAttackCooldown = 6,
  outCounts?: EcologyStepCounts,
): EcologyStepCounts {
  const count = creatures.length;
  const w = grid.width;
  const h = grid.height;
  const toroidal = true;
  const carnMaxHunt = Math.min(0.92, Math.max(0.50, carnSatietyRatio));
  const safeCarnCooldown = Math.max(5, Math.round(carnAttackCooldown));

  let predationEvents = 0;
  let predationKills = 0;
  let packKills = 0;
  let signalEvents = 0;
  let symbiosisEvents = 0;
  let aposematicAvoids = 0;
  let parasiteEvents = 0;
  let secondaryAssimilatedEnergy = 0;

  let hasParasiteActivity = false;
  for (let i = 0; i < count; i++) {
    const cr = creatures[i];
    if (cr.energy > 0 && cr.health > 0 && cr.hostId !== null) {
      hasParasiteActivity = true;
      break;
    }
  }
  creatureByIdScratch.clear();
  hostHasParasiteScratch.clear();
  dislodgedParasitesScratch.clear();
  if (hasParasiteActivity) {
    for (let i = 0; i < count; i++) {
      const cr = creatures[i];
      if (cr.energy > 0 && cr.health > 0) {
        creatureByIdScratch.set(cr.id, cr);
        if (cr.hostId !== null) {
          let arr = hostHasParasiteScratch.get(cr.hostId);
          if (!arr) {
            arr = [];
            hostHasParasiteScratch.set(cr.hostId, arr);
          }
          arr.push(cr);
        }
      }
    }
  }

  for (let i = 0; i < count; i++) {
    const c = creatures[i];
    if (c.energy <= 0 || c.health <= 0) {
      c.activeSignal = 0;
      c.signalStrength = 0;
      if (c.attackCooldown > 0) c.attackCooldown--;
      continue;
    }

    // 1. Digital tribe signaling broadcast
    if (Math.abs(c.lastSignalMotor) > 0.35) {
      c.activeSignal = c.lastSignalMotor > 0 ? 1 : -1;
      c.signalStrength = Math.min(1, Math.abs(c.lastSignalMotor));
      c.energy -= 0.004;
      signalEvents++;
      grid.deposit('pheromones', c.x, c.y, 1.5, c.activeSignal * 0.025 * c.signalStrength);
    } else if (tick - c.lastHitTick > 6) {
      c.activeSignal = 0;
      c.signalStrength = 0;
    }

    if (c.attackCooldown > 0) c.attackCooldown--;
    if (c.energy <= 0 || c.health <= 0) continue;

    // 2. Living ectoparasite attachment maintenance & conservative host siphoning
    const cMaxE = c.effectiveMaxEnergy();
    const canParasitize = c.traits.parasiticEfficiency >= 0.45 && c.stunTimer <= 0;
    if (c.hostId !== null) {
      const host = hasParasiteActivity ? creatureByIdScratch.get(c.hostId) : undefined;
      let detach = !canParasitize || !host || host.energy <= 0 || host.health <= 0;
      if (!detach && host) {
        const hdx = toroidalDelta(c.x, host.x, w, toroidal);
        const hdy = toroidalDelta(c.y, host.y, h, toroidal);
        const hMaxDist = c.effectiveRadius() + host.effectiveRadius() + 5.5;
        if (
          hdx * hdx + hdy * hdy > hMaxDist * hMaxDist ||
          c.parasiteAttachTicks >= 160 ||
          c.energy >= cMaxE * 0.92
        ) {
          detach = true;
        } else if (host.traits.shockPower > 0.15 && host.shockCooldown <= 0 && host.energy > 3) {
          c.stunTimer = Math.max(c.stunTimer, Math.round(6 + host.traits.shockPower * 10));
          host.shockCooldown = 36;
          host.energy = Math.max(0, host.energy - 1.8 * host.traits.shockPower);
          detach = true;
        }
      }
      if (detach || !host) {
        c.hostId = null;
        c.parasiteAttachTicks = 0;
      } else {
        const siphon = Math.min(
          Math.max(0, host.energy - 1.0),
          (0.14 + 0.18 * c.traits.parasiticEfficiency) * (1.0 - host.traits.armorFactor * 0.50),
        );
        if (siphon > 0) {
          host.energy -= siphon;
          host.refreshHungerState();
          const parGain = siphon * 0.72;
          c.energy = Math.min(cMaxE, c.energy + parGain);
          secondaryAssimilatedEnergy += parGain;
          c.ticksSinceLastMeal = 0;
          c.refreshHungerState();
          c.realizedTrophicLevel =
            c.realizedTrophicLevel * 0.92 + Math.min(5.0, host.realizedTrophicLevel + 0.65) * 0.08;
        }
        // Bidirectional pathogen strain vectoring between parasite and host
        if (c.pathogenLoad > 0.18 && host.pathogenLoad < 0.75) {
          const effImmHost = computeEffectiveImmunity(host, c.pathogenStrain);
          if (effImmHost < 0.85) {
            host.pathogenLoad = Math.min(
              1.0,
              host.pathogenLoad + c.pathogenLoad * 0.045 * (1.0 - effImmHost * 0.8),
            );
            if (host.pathogenStrain === 0 && c.pathogenStrain > 0) {
              host.pathogenStrain = c.pathogenStrain;
            }
          }
        } else if (host.pathogenLoad > 0.22 && c.pathogenLoad < 0.65) {
          const effImmPar = computeEffectiveImmunity(c, host.pathogenStrain);
          if (effImmPar < 0.85) {
            c.pathogenLoad = Math.min(
              1.0,
              c.pathogenLoad + host.pathogenLoad * 0.032 * (1.0 - effImmPar * 0.8),
            );
            if (c.pathogenStrain === 0 && host.pathogenStrain > 0) {
              c.pathogenStrain = host.pathogenStrain;
            }
          }
        }
        c.parasiteAttachTicks++;
        parasiteEvents++;
      }
    }

    // 3. Loose-formation mutualism, pack vs rival counting & selective predation
    const isCarn = c.traits.dietKind === 'carnivore';
    const omniHuntThresh = 0.36 + Math.max(0.32, c.dietSwitch) * 0.34;
    const carnReproNeedsFood =
      allowCarnReproHuntBoost &&
      isCarn &&
      c.getAgeModifiers().canReproduce &&
      c.reproCooldown === 0;
    const effCarnHuntCap = carnReproNeedsFood
      ? Math.min(0.86, Math.max(carnMaxHunt, c.genome.reproductionThreshold + 0.05))
      : carnMaxHunt;
    const canHunt =
      c.traits.carnivoreEfficiency > 0 &&
      c.stunTimer <= 0 &&
      !(c.traits.dietKind === 'omnivore' && c.fearLevel > 0.25) &&
      c.attackCooldown <= 0 &&
      c.gutFill < c.traits.gutCapacity * 0.82 &&
      c.energy > 0 &&
      c.energy < cMaxE * (isCarn ? effCarnHuntCap : omniHuntThresh);
    const canClean =
      !canParasitize &&
      isActiveCleaner(c) &&
      tick - c.lastSymbiosisTick >= 4;
    const canShare =
      (c.traits.niche === 'symbiotic' || c.traits.photoAutotrophy >= 0.32) &&
      c.energy > cMaxE * (c.lastSpecial > 0.35 ? 0.58 : 0.65) &&
      tick - c.lastSymbiosisTick >= 6;
    const needsNewHost =
      canParasitize &&
      c.hostId === null &&
      c.energy < cMaxE * 0.86 &&
      !dislodgedParasitesScratch.has(c.id);
    if (!isCarn && !canHunt && !canClean && !canShare && !needsNewHost) {
      continue;
    }

    const cEffRadius = c.effectiveRadius();
    const queryR = Math.max(7.2, c.traits.boundingRadius * 2.6 + 2.0);
    spatialHash.queryRadius(c.x, c.y, queryR, neighborBuf, boundary);

    let nearbyRivalPredators = 0;
    let nearbyPackmates = 0;
    let cleanedThisTick = false;
    let sharedThisTick = false;
    let bestHost: Creature | null = null;
    let bestHostDistSq = Number.POSITIVE_INFINITY;
    packmateScratch.length = 0;
    let bestPrey: Creature | null = null;
    let bestPreyScore = -Infinity;

    const predCos = Math.cos(c.angle);
    const predSin = Math.sin(c.angle);
    const fovBiteCos = Math.max(0.15, Math.cos(Math.min(Math.PI * 0.44, c.traits.fovAngleRad * 0.45)));

    for (let k = 0; k < neighborBuf.length; k++) {
      const j = neighborBuf[k];
      if (j === i) continue;
      const other = creatures[j];
      if (other.energy <= 0 || other.health <= 0) continue;

      const dx = toroidalDelta(c.x, other.x, w, toroidal);
      const dy = toroidalDelta(c.y, other.y, h, toroidal);
      const distSq = dx * dx + dy * dy;

      if (
        isCarn &&
        other.traits.dietKind === 'carnivore' &&
        distSq <= 6.8 * 6.8
      ) {
        const isKinPackmate =
          (c.genome.lineageId === other.genome.lineageId ||
            c.genome.speciesId === other.genome.speciesId) &&
          c.genome.packCoordination > 0.42;
        if (isKinPackmate) {
          nearbyPackmates++;
          if (packmateScratch.length < 3 && other.energy < other.effectiveMaxEnergy() * 0.92) {
            packmateScratch.push(other);
          }
        } else {
          nearbyRivalPredators++;
        }
      }

      if (other.genome.speciesId !== c.genome.speciesId) {
        const attachedParasites = hasParasiteActivity ? hostHasParasiteScratch.get(other.id) : undefined;
        const hasAttachedPar = Boolean(attachedParasites && attachedParasites.length > 0);
        if (
          !cleanedThisTick &&
          canClean &&
          (other.pathogenLoad > 0.16 || hasAttachedPar)
        ) {
          const cleanR =
            (cEffRadius + other.effectiveRadius() + 2.4) * (c.lastSpecial > 0.35 ? 1.2 : 1.0);
          if (distSq <= cleanR * cleanR) {
            const cleaned = other.pathogenLoad > 0.16 ? Math.min(other.pathogenLoad - 0.04, 0.08) : 0;
            if ((cleaned > 0.005 || hasAttachedPar) && other.energy > 0.1) {
              if (cleaned > 0.005) {
                other.pathogenLoad -= cleaned;
                other.immunity = Math.min(1.0, other.immunity + cleaned * 0.20);
                if (other.immuneStrain === 0 && other.pathogenStrain > 0) {
                  other.immuneStrain = other.pathogenStrain;
                }
              }
              if (attachedParasites) {
                for (let pi = 0; pi < attachedParasites.length; pi++) {
                  const par = attachedParasites[pi];
                  par.hostId = null;
                  par.parasiteAttachTicks = 0;
                  dislodgedParasitesScratch.add(par.id);
                }
                attachedParasites.length = 0;
              }
              const baseExudate = cleaned > 0.005 ? cleaned * 2.2 : 0.45;
              const hostExudate = Math.min(baseExudate, other.energy * 0.025);
              other.energy = Math.max(0, other.energy - hostExudate);
              c.energy = Math.min(cMaxE, c.energy + hostExudate * 0.85);
              c.ticksSinceLastMeal = 0;
              c.refreshHungerState();
              c.symbiosisCount++;
              c.lastSymbiosisTick = tick;
              other.lastSymbiosisTick = tick;
              symbiosisEvents++;
              cleanedThisTick = true;
            }
          }
        }
        if (
          !sharedThisTick &&
          canShare &&
          other.energy > 0 &&
          other.energy < other.effectiveMaxEnergy() * 0.55 &&
          distSq <= 4.5 * 4.5 &&
          !isSuitablePrey(other, c)
        ) {
          const tx = Math.min(0.65, (c.energy - cMaxE * 0.58) * 0.08);
          if (tx > 0.02) {
            c.energy -= tx;
            other.energy = Math.min(other.effectiveMaxEnergy(), other.energy + tx * 0.88);
            if (other.traits.armorFactor >= 0.25 || other.traits.carnivoreEfficiency > 0) {
              c.fearLevel *= 0.80;
            }
            c.symbiosisCount++;
            other.symbiosisCount++;
            c.lastSymbiosisTick = tick;
            symbiosisEvents++;
            sharedThisTick = true;
          }
        }
      }

      if (
        needsNewHost &&
        other.traits.parasiticEfficiency < 0.40 &&
        other.traits.mass >= c.traits.mass * 1.15 &&
        distSq < bestHostDistSq
      ) {
        const attachR = cEffRadius + other.effectiveRadius() + 1.8;
        if (distSq <= attachR * attachR && grid.hasLineOfSight(c.x, c.y, dx, dy)) {
          bestHost = other;
          bestHostDistSq = distSq;
        }
      }

      if (canHunt) {
        let reach =
          cEffRadius + other.effectiveRadius() + 1.35 + c.traits.reachBonus * 0.35;
        if (grid.getTerrainAt(other.x, other.y) === TERRAIN_REFUGE) {
          const stalkHide = other.lastBurst < -0.2 ? Math.min(0.12, -other.lastBurst * 0.12) : 0;
          reach *= Math.max(
            0.45,
            1.0 -
              (0.28 +
                0.32 * other.genome.camouflage +
                other.traits.stealthBonus * 0.22 +
                stalkHide),
          );
        }
        if (distSq <= reach * reach) {
          if (isSuitablePrey(c, other, true) && grid.hasLineOfSight(c.x, c.y, dx, dy)) {
            const dist = Math.sqrt(distSq);
            const forwardAlign = dist > 1e-5 ? (dx * predCos + dy * predSin) / dist : 1.0;
            const purposefulBite =
              c.lastEat > 0.05 ||
              (c.traits.dietKind === 'carnivore' &&
                c.lastEat > -0.25 &&
                c.huntTargetId === other.id &&
                c.energy < cMaxE * 0.42) ||
              (c.traits.dietKind === 'omnivore' &&
                c.lastEat > -0.20 &&
                c.dietSwitch >= 0.36 &&
                c.energy < cMaxE * Math.min(0.45, omniHuntThresh));
            if (forwardAlign >= fovBiteCos && purposefulBite) {
              if (
                c.energy > cMaxE * 0.26 &&
                computeAposematicAversion(c, other) > 0.35
              ) {
                aposematicAvoids++;
                continue;
              }
              let preyHerdMates = 0;
              for (let m = 0; m < neighborBuf.length; m++) {
                if (m === k) continue;
                const mateIdx = neighborBuf[m];
                if (mateIdx === i) continue;
                const mate = creatures[mateIdx];
                if (mate.energy <= 0 || mate.health <= 0) continue;
                if (
                  mate.traits.dietKind === other.traits.dietKind ||
                  mate.genome.lineageId === other.genome.lineageId
                ) {
                  const mdx = toroidalDelta(other.x, mate.x, w, toroidal);
                  const mdy = toroidalDelta(other.y, mate.y, h, toroidal);
                  if (mdx * mdx + mdy * mdy <= 6.5 * 6.5) {
                    preyHerdMates++;
                    if (preyHerdMates >= 2) break;
                  }
                }
              }
              const vulnScore = computePreyVulnerabilityScore(other, distSq, preyHerdMates);
              if (vulnScore > bestPreyScore) {
                bestPreyScore = vulnScore;
                bestPrey = other;
              }
            }
          }
        }
      }
    }

    if (needsNewHost && bestHost) {
      c.hostId = bestHost.id;
      c.parasiteAttachTicks = 1;
      parasiteEvents++;
    }

    // 4. Predation strike (HP/injury split + pack bonus vs rival interference + armor penetration + Lindeman transfer + shared carcass)
    if (bestPrey && c.energy > 0 && c.health > 0) {
      const isKinSelfTarget =
        c.traits.dietKind === 'carnivore' &&
        bestPrey.traits.dietKind === 'carnivore' &&
        (c.genome.lineageId === bestPrey.genome.lineageId ||
          c.genome.speciesId === bestPrey.genome.speciesId) &&
        c.genome.packCoordination > 0.42;
      const assistingPackmates = isKinSelfTarget
        ? Math.max(0, nearbyPackmates - 1)
        : nearbyPackmates;
      const attackPower = computeAttackPower(c);
      const biteDrive = Math.min(1.25, Math.max(0.5, c.lastEat));
      const predInterference =
        nearbyRivalPredators > 0 ? 1.0 / (1.0 + nearbyRivalPredators * 0.22) : 1.0;
      const packBonus =
        assistingPackmates > 0 && c.genome.packCoordination > 0.42
          ? 1.0 + Math.min(0.45, assistingPackmates * 0.22 * c.genome.packCoordination)
          : 1.0;
      const venomAtkMult = 1.0 + c.traits.venomFactor * 0.16;
      const effArmor = Math.max(0, bestPrey.traits.armorFactor * (1.0 - c.traits.armorPenetration * 0.48));
      const preyWasHealthyArmedOmni =
        bestPrey.traits.dietKind === 'omnivore' &&
        bestPrey.traits.carnivoreEfficiency > 0 &&
        !bestPrey.starving;
      const omniDefMult = preyWasHealthyArmedOmni ? 1.16 : 1.0;
      const rawDamage =
        (biteDrive * attackPower * 31.0 * predInterference * packBonus * venomAtkMult) /
        ((1.0 + effArmor * 1.30) * omniDefMult);
      const energyDamage = rawDamage * 0.86;
      const preyMaxE = bestPrey.effectiveMaxEnergy();
      const woundFrac = clamp(
        (rawDamage * 0.42) / Math.max(12, preyMaxE * 0.42),
        0.04,
        0.72,
      );
      const extracted = Math.min(Math.max(0, bestPrey.energy), energyDamage);
      bestPrey.energy -= extracted;
      bestPrey.health = Math.max(0, bestPrey.health - woundFrac);
      if (bestPrey.energy > 0 && bestPrey.health > 0) {
        bestPrey.refreshHungerState();
      }
      bestPrey.lastHitTick = tick;
      bestPrey.lastDamageSource = 'predation';
      bestPrey.activeSignal = -1;
      bestPrey.signalStrength = 1.0;
      grid.deposit('pheromones', bestPrey.x, bestPrey.y, 2.2, -0.14);

      if (bestPrey.traits.shockPower > 0.15 && bestPrey.shockCooldown <= 0 && bestPrey.energy > 3 && bestPrey.health > 0) {
        const stunTicks = Math.round(6 + bestPrey.traits.shockPower * 10);
        c.stunTimer = Math.max(c.stunTimer, stunTicks);
        bestPrey.shockCooldown = 36;
        bestPrey.energy = Math.max(0, bestPrey.energy - 2.2 * bestPrey.traits.shockPower);
        bestPrey.activeSignal = -1;
        bestPrey.signalStrength = 1.0;
        grid.deposit('pheromones', bestPrey.x, bestPrey.y, 2.4, -0.22);
        c.aversionHue = bestPrey.genome.hue;
        c.aversionPattern = bestPrey.genome.patternKind;
        c.aversionTimer = Math.max(
          c.aversionTimer,
          Math.round(140 + 180 * bestPrey.traits.shockPower),
        );
      } else if (c.traits.shockPower > 0.15 && c.shockCooldown <= 0 && c.energy > 3 && bestPrey.energy > 0 && bestPrey.health > 0) {
        const stunTicks = Math.round(5 + c.traits.shockPower * 8);
        bestPrey.stunTimer = Math.max(bestPrey.stunTimer, stunTicks);
        c.shockCooldown = 36;
        c.energy = Math.max(0, c.energy - 2.0 * c.traits.shockPower);
      }

      if (bestPrey.traits.venomFactor > 0.02) {
        const recoil =
          rawDamage *
          bestPrey.traits.venomFactor *
          0.19 *
          (1.0 - c.traits.armorFactor * 0.45) *
          (1.0 - c.traits.venomFactor * 0.40);
        c.energy -= recoil;
        c.health = Math.max(0, c.health - clamp(recoil / Math.max(18, cMaxE), 0, 0.22));
        c.lastDamageSource = 'predation';
        if (recoil > 1.5) {
          c.lastHitTick = tick;
        }
        if (bestPrey.traits.venomFactor >= 0.12 && recoil > 0.12) {
          c.aversionHue = bestPrey.genome.hue;
          c.aversionPattern = bestPrey.genome.patternKind;
          c.aversionTimer = Math.max(
            c.aversionTimer,
            Math.round(140 + 180 * bestPrey.traits.venomFactor),
          );
        }
      }
      if (c.traits.dietKind === 'carnivore' && preyWasHealthyArmedOmni) {
        const counterRecoil =
          rawDamage *
          Math.min(0.16, bestPrey.traits.carnivoreEfficiency * 0.11) *
          (1.0 - c.traits.armorFactor * 0.45);
        c.energy -= counterRecoil;
        c.health = Math.max(
          0,
          c.health - clamp(counterRecoil / Math.max(18, cMaxE), 0, 0.18),
        );
        c.lastDamageSource = 'predation';
        if (counterRecoil > 1.5) {
          c.lastHitTick = tick;
        }
      }

      const predAlive = c.energy > 0 && c.health > 0;
      const meatScale = Math.min(1.0, Math.max(0.68, c.traits.meatDigestFactor / 1.05));
      const tierAtten = 1.0 / (1.0 + Math.max(0, bestPrey.realizedTrophicLevel - 2.0) * 0.28);
      const effPredAssim = PREDATION_ASSIMILATION * meatScale * tierAtten;
      let gained = extracted * effPredAssim;
      const preyDied = bestPrey.energy <= 0 || bestPrey.health <= 0;
      if (preyDied) {
        c.kills++;
        predationKills++;
        if (assistingPackmates > 0 && c.genome.packCoordination > 0.42) {
          packKills++;
        }
        if (predAlive) {
          if (bestPrey.energy > 0) {
            const lethalBite = Math.min(bestPrey.energy, rawDamage * 0.14);
            bestPrey.energy -= lethalBite;
            gained += lethalBite * effPredAssim;
          }
          if (c.traits.dietKind === 'carnivore') {
            c.homeX = bestPrey.x;
            c.homeY = bestPrey.y;
            c.homeStrength = Math.min(1.0, Math.max(0.45, c.homeStrength + 0.35));
          }
          const carcassShare = 0.50;
          const remainingCarcass = Math.max(0, 1.0 - bestPrey.carcassConsumedRatio);
          const harvest = Math.min(carcassShare, remainingCarcass);
          bestPrey.carcassConsumedRatio += harvest;

          let killerFraction = 1.0;
          let eligibleShareCount = 0;
          for (let m = 0; m < packmateScratch.length && eligibleShareCount < 2; m++) {
            const mate = packmateScratch[m];
            if (mate !== bestPrey && mate.energy > 0 && mate.health > 0) {
              eligibleShareCount++;
            }
          }
          if (eligibleShareCount > 0 && harvest > 0) {
            // Strictly conserve energy by splitting 18% of the harvested carcass share across living packmates
            const sharedHarvest = harvest * 0.18;
            killerFraction = 0.82;
            const perMateE =
              (sharedHarvest * bestPrey.traits.mass * 15.0 * effPredAssim) / eligibleShareCount;
            let distributed = 0;
            for (let m = 0; m < packmateScratch.length && distributed < 2; m++) {
              const mate = packmateScratch[m];
              if (mate === bestPrey || mate.energy <= 0 || mate.health <= 0) continue;
              mate.energy = Math.min(mate.effectiveMaxEnergy(), mate.energy + perMateE);
              secondaryAssimilatedEnergy += perMateE;
              mate.ticksSinceLastMeal = 0;
              mate.refreshHungerState();
              mate.lastDamageSource = 'none';
              distributed++;
            }
          }
          gained += harvest * killerFraction * bestPrey.traits.mass * 15.0 * effPredAssim;
        }
      }

      if (predAlive) {
        secondaryAssimilatedEnergy += gained;
        const directGain = gained * 0.45;
        const gutSpace = Math.max(0, c.traits.gutCapacity - c.gutFill);
        const toGut = Math.min(gutSpace, gained * 0.55);
        const gutOverflow = gained * 0.55 - toGut;
        const nextTrophic = Math.min(5.0, Math.max(2.2, bestPrey.realizedTrophicLevel + 1.0));
        c.realizedTrophicLevel = c.realizedTrophicLevel * 0.78 + nextTrophic * 0.22;
        c.energy = Math.min(cMaxE, c.energy + directGain + gutOverflow);
        c.gutFill = Math.min(c.traits.gutCapacity, c.gutFill + toGut);
        c.wasteBuffer = Math.min(
          0.18,
          c.wasteBuffer + (extracted * (1.0 - effPredAssim) * 0.06) / ENERGY_PER_NUTRIENT,
        );
        if (bestPrey.pathogenLoad > 0.45 && computeEffectiveImmunity(c, bestPrey.pathogenStrain) < 0.42) {
          c.pathogenLoad = Math.min(1.0, c.pathogenLoad + bestPrey.pathogenLoad * 0.08);
          if (c.pathogenStrain === 0 && bestPrey.pathogenStrain > 0) {
            c.pathogenStrain = bestPrey.pathogenStrain;
          }
        }
        c.ticksSinceLastMeal = 0;
        c.refreshHungerState();
        c.lastDamageSource = 'none';
      }
      c.lastAttackTick = tick;
      c.lastTargetX = bestPrey.x;
      c.lastTargetY = bestPrey.y;
      c.attackCooldown = c.traits.dietKind === 'carnivore' ? safeCarnCooldown : 13;
      predationEvents++;
    }
  }

  let activeTribeSignals = 0;
  for (let i = 0; i < count; i++) {
    const c = creatures[i];
    if (c.energy > 0 && c.health > 0 && c.age < c.maxAge && (c.activeSignal !== 0 || tick - c.lastHitTick <= 6)) {
      activeTribeSignals++;
    }
  }
  packmateScratch.length = 0;
  creatureByIdScratch.clear();
  hostHasParasiteScratch.clear();
  dislodgedParasitesScratch.clear();

  if (outCounts) {
    outCounts.predationEvents = predationEvents;
    outCounts.predationKills = predationKills;
    outCounts.packKills = packKills;
    outCounts.signalEvents = signalEvents;
    outCounts.activeTribeSignals = activeTribeSignals;
    outCounts.symbiosisEvents = symbiosisEvents;
    outCounts.aposematicAvoids = aposematicAvoids;
    outCounts.parasiteEvents = parasiteEvents;
    outCounts.secondaryAssimilatedEnergy = secondaryAssimilatedEnergy;
    return outCounts;
  }

  return {
    predationEvents,
    predationKills,
    packKills,
    signalEvents,
    activeTribeSignals,
    symbiosisEvents,
    aposematicAvoids,
    parasiteEvents,
    secondaryAssimilatedEnergy,
  };
}
