import type { Creature } from './Creature.ts';
import { clamp, wrapPositive } from './mathUtils.ts';
import { type SpatialHash, toroidalDelta } from './SpatialHash.ts';
import { TERRAIN_ROCK, TERRAIN_WATER } from './Terrain.ts';
import type { WorldGrid } from './WorldGrid.ts';
import type { BoundaryMode, RigidObject } from './types.ts';

const sharedObjFlowTmp = { x: 0, y: 0 };
const sharedObbContact = { nx: 1, ny: 0, penetration: 0 };

function computeCircleVsBoxContact(
  dx: number,
  dy: number,
  boxAngle: number,
  halfW: number,
  halfH: number,
  circleR: number,
  negateNormal: boolean,
  out: { nx: number; ny: number; penetration: number },
): boolean {
  const cosA = Math.cos(boxAngle);
  const sinA = Math.sin(boxAngle);
  const lx = dx * cosA + dy * sinA;
  const ly = -dx * sinA + dy * cosA;
  const cx = clamp(lx, -halfW, halfW);
  const cy = clamp(ly, -halfH, halfH);
  const diffX = lx - cx;
  const diffY = ly - cy;
  const distSq = diffX * diffX + diffY * diffY;
  if (distSq >= circleR * circleR) return false;

  let lnx = 1;
  let lny = 0;
  if (distSq > 1e-9) {
    const dist = Math.sqrt(distSq);
    lnx = diffX / dist;
    lny = diffY / dist;
    out.penetration = circleR - dist;
  } else {
    const penX = halfW - Math.abs(lx);
    const penY = halfH - Math.abs(ly);
    if (penX <= penY) {
      lnx = lx >= 0 ? 1 : -1;
      lny = 0;
      out.penetration = penX + circleR;
    } else {
      lnx = 0;
      lny = ly >= 0 ? 1 : -1;
      out.penetration = penY + circleR;
    }
  }
  const wx = lnx * cosA - lny * sinA;
  const wy = lnx * sinA + lny * cosA;
  out.nx = negateNormal ? -wx : wx;
  out.ny = negateNormal ? -wy : wy;
  return true;
}
let sharedObjRadiiBuf = new Float64Array(64);
function ensureObjRadiiBuf(count: number): Float64Array {
  if (sharedObjRadiiBuf.length < count) {
    sharedObjRadiiBuf = new Float64Array(Math.max(count, sharedObjRadiiBuf.length * 2));
  }
  return sharedObjRadiiBuf;
}
let sharedTouchedMarks = new Uint8Array(64);
let sharedTouchedList = new Int32Array(64);
function ensureTouchedBuf(count: number): void {
  if (sharedTouchedMarks.length < count) {
    const nextCap = Math.max(count, sharedTouchedMarks.length * 2);
    sharedTouchedMarks = new Uint8Array(nextCap);
    sharedTouchedList = new Int32Array(nextCap);
  }
}

export function getObjectHalfExtents(obj: RigidObject): { extX: number; extY: number } {
  if (obj.shape === 'circle') {
    return { extX: obj.halfW, extY: obj.halfW };
  }
  const c = Math.abs(Math.cos(obj.angle));
  const s = Math.abs(Math.sin(obj.angle));
  return {
    extX: c * obj.halfW + s * obj.halfH,
    extY: s * obj.halfW + c * obj.halfH,
  };
}

export function enforceCreatureBounds(
  c: Creature,
  width: number,
  height: number,
  _boundary: BoundaryMode = 'toroidal',
): void {
  if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) {
    c.x = width * 0.5;
    c.y = height * 0.5;
    c.vx = 0;
    c.vy = 0;
  }
  if (!Number.isFinite(c.vx) || !Number.isFinite(c.vy)) {
    c.vx = 0;
    c.vy = 0;
  }

  c.x = wrapPositive(c.x, width);
  c.y = wrapPositive(c.y, height);
}

export function enforceObjectBounds(
  obj: RigidObject,
  width: number,
  height: number,
  _boundary: BoundaryMode = 'toroidal',
): void {
  if (!Number.isFinite(obj.x) || !Number.isFinite(obj.y)) {
    obj.x = width * 0.5;
    obj.y = height * 0.5;
    obj.vx = 0;
    obj.vy = 0;
  }
  if (!Number.isFinite(obj.vx) || !Number.isFinite(obj.vy)) {
    obj.vx = 0;
    obj.vy = 0;
  }
  if (!Number.isFinite(obj.angle)) obj.angle = 0;
  if (!Number.isFinite(obj.angularVelocity)) obj.angularVelocity = 0;

  obj.x = wrapPositive(obj.x, width);
  obj.y = wrapPositive(obj.y, height);
}

/**
 * Resolves contact and momentum exchange between a soft/rigid organism and a 2D RigidObject.
 * Normal always points from `obj` -> `creature`.
 */
export function resolveCreatureVsObject(
  c: Creature,
  obj: RigidObject,
  width: number,
  height: number,
  _boundary: BoundaryMode = 'toroidal',
  precomputedObjBoundR?: number,
): boolean {
  if (
    !Number.isFinite(c.x) ||
    !Number.isFinite(c.y) ||
    !Number.isFinite(obj.x) ||
    !Number.isFinite(obj.y) ||
    !Number.isFinite(obj.angle) ||
    !Number.isFinite(obj.halfW) ||
    !Number.isFinite(obj.halfH) ||
    obj.halfW <= 0 ||
    obj.halfH <= 0
  ) {
    return false;
  }
  const toroidal = true;
  const dx = toroidalDelta(obj.x, c.x, width, toroidal);
  const dy = toroidalDelta(obj.y, c.y, height, toroidal);

  const cRadius = c.effectiveRadius();
  const objBoundR =
    precomputedObjBoundR ??
    (obj.shape === 'circle' ? obj.halfW : Math.hypot(obj.halfW, obj.halfH));
  const broadR = objBoundR + cRadius;
  if (dx * dx + dy * dy > broadR * broadR) return false;

  let nx = 1;
  let ny = 0;
  let penetration = 0;

  if (obj.shape === 'circle') {
    const distSq = dx * dx + dy * dy;
    const minDist = obj.halfW + cRadius;
    if (distSq >= minDist * minDist) return false;
    if (distSq > 1e-9) {
      const dist = Math.sqrt(distSq);
      nx = dx / dist;
      ny = dy / dist;
      penetration = minDist - dist;
    } else {
      penetration = minDist;
    }
  } else {
    if (
      !computeCircleVsBoxContact(
        dx,
        dy,
        obj.angle,
        obj.halfW,
        obj.halfH,
        cRadius,
        false,
        sharedObbContact,
      )
    ) {
      return false;
    }
    nx = sharedObbContact.nx;
    ny = sharedObbContact.ny;
    penetration = sharedObbContact.penetration;
  }

  const invMc = 1.0 / Math.max(0.2, c.traits.mass);
  const invMo = 1.0 / Math.max(0.5, obj.mass);
  const invSum = invMc + invMo;

  c.x += nx * penetration * (invMc / invSum);
  c.y += ny * penetration * (invMc / invSum);
  obj.x -= nx * penetration * (invMo / invSum);
  obj.y -= ny * penetration * (invMo / invSum);

  const rvx = c.vx - obj.vx;
  const rvy = c.vy - obj.vy;
  const velAlongN = rvx * nx + rvy * ny;

  if (velAlongN < 0) {
    const safeRestitution = clamp(obj.restitution, 0, 1);
    const j = (-(1.0 + safeRestitution) * velAlongN) / invSum;
    c.vx += j * invMc * nx;
    c.vy += j * invMc * ny;
    obj.vx -= j * invMo * nx;
    obj.vy -= j * invMo * ny;

    if (obj.shape === 'box') {
      const torque = (dx * (-ny) - dy * (-nx)) * j * 0.035 * invMo;
      obj.angularVelocity = clamp(obj.angularVelocity + torque, -0.22, 0.22);
    }
  }

  obj.pushCount++;
  return true;
}

function projectBoxTrig(
  ax: number,
  ay: number,
  cos: number,
  sin: number,
  halfW: number,
  halfH: number,
): number {
  return (
    Math.abs(ax * cos + ay * sin) * halfW +
    Math.abs(-ax * sin + ay * cos) * halfH
  );
}

/**
 * Resolves 2D collision between two RigidObjects (circle-circle, circle-box, or box-box SAT).
 */
export function resolveObjectVsObject(
  a: RigidObject,
  b: RigidObject,
  width: number,
  height: number,
  _boundary: BoundaryMode = 'toroidal',
  precomputedRadiusA?: number,
  precomputedRadiusB?: number,
): boolean {
  if (
    !Number.isFinite(a.x) ||
    !Number.isFinite(a.y) ||
    !Number.isFinite(a.angle) ||
    !Number.isFinite(a.halfW) ||
    !Number.isFinite(a.halfH) ||
    a.halfW <= 0 ||
    a.halfH <= 0 ||
    !Number.isFinite(b.x) ||
    !Number.isFinite(b.y) ||
    !Number.isFinite(b.angle) ||
    !Number.isFinite(b.halfW) ||
    !Number.isFinite(b.halfH) ||
    b.halfW <= 0 ||
    b.halfH <= 0
  ) {
    return false;
  }
  const toroidal = true;
  const dx = toroidalDelta(a.x, b.x, width, toroidal);
  const dy = toroidalDelta(a.y, b.y, height, toroidal);

  const rA =
    precomputedRadiusA ??
    (a.shape === 'circle' ? a.halfW : Math.hypot(a.halfW, a.halfH));
  const rB =
    precomputedRadiusB ??
    (b.shape === 'circle' ? b.halfW : Math.hypot(b.halfW, b.halfH));
  const broad = rA + rB;
  if (dx * dx + dy * dy > broad * broad) return false;

  let nx = 1;
  let ny = 0;
  let penetration = 0;

  if (a.shape === 'circle' && b.shape === 'circle') {
    const distSq = dx * dx + dy * dy;
    const minDist = a.halfW + b.halfW;
    if (distSq >= minDist * minDist) return false;
    if (distSq > 1e-9) {
      const dist = Math.sqrt(distSq);
      nx = dx / dist;
      ny = dy / dist;
      penetration = minDist - dist;
    } else {
      penetration = minDist;
    }
  } else if (a.shape === 'box' && b.shape === 'circle') {
    if (
      !computeCircleVsBoxContact(
        dx,
        dy,
        a.angle,
        a.halfW,
        a.halfH,
        b.halfW,
        false,
        sharedObbContact,
      )
    ) {
      return false;
    }
    nx = sharedObbContact.nx;
    ny = sharedObbContact.ny;
    penetration = sharedObbContact.penetration;
  } else if (a.shape === 'circle' && b.shape === 'box') {
    // Symmetric: delta from b to a is (-dx, -dy); negate normal so it points a -> b
    if (
      !computeCircleVsBoxContact(
        -dx,
        -dy,
        b.angle,
        b.halfW,
        b.halfH,
        a.halfW,
        true,
        sharedObbContact,
      )
    ) {
      return false;
    }
    nx = sharedObbContact.nx;
    ny = sharedObbContact.ny;
    penetration = sharedObbContact.penetration;
  } else {
    // OBB vs OBB SAT across 4 axes without per-call heap allocations or repeated trig
    const cosA = Math.cos(a.angle);
    const sinA = Math.sin(a.angle);
    const cosB = Math.cos(b.angle);
    const sinB = Math.sin(b.angle);

    let minOverlap = Infinity;
    let bestAx = 1;
    let bestAy = 0;

    for (let k = 0; k < 4; k++) {
      const ax = k === 0 ? cosA : k === 1 ? -sinA : k === 2 ? cosB : -sinB;
      const ay = k === 0 ? sinA : k === 1 ? cosA : k === 2 ? sinB : cosB;
      const centerDist = Math.abs(dx * ax + dy * ay);
      const projA = projectBoxTrig(ax, ay, cosA, sinA, a.halfW, a.halfH);
      const projB = projectBoxTrig(ax, ay, cosB, sinB, b.halfW, b.halfH);
      const overlap = projA + projB - centerDist;
      if (overlap <= 0) return false;
      if (overlap < minOverlap) {
        minOverlap = overlap;
        bestAx = ax;
        bestAy = ay;
      }
    }

    if (bestAx * dx + bestAy * dy < 0) {
      bestAx = -bestAx;
      bestAy = -bestAy;
    }
    nx = bestAx;
    ny = bestAy;
    penetration = minOverlap;
  }

  const invMa = 1.0 / Math.max(0.5, a.mass);
  const invMb = 1.0 / Math.max(0.5, b.mass);
  const invSum = invMa + invMb;

  a.x -= nx * penetration * (invMa / invSum);
  a.y -= ny * penetration * (invMa / invSum);
  b.x += nx * penetration * (invMb / invSum);
  b.y += ny * penetration * (invMb / invSum);

  const rvx = b.vx - a.vx;
  const rvy = b.vy - a.vy;
  const velAlongN = rvx * nx + rvy * ny;
  if (velAlongN < 0) {
    const restitution = clamp(Math.min(a.restitution, b.restitution), 0, 1);
    const j = (-(1.0 + restitution) * velAlongN) / invSum;
    a.vx -= j * invMa * nx;
    a.vy -= j * invMa * ny;
    b.vx += j * invMb * nx;
    b.vy += j * invMb * ny;
  }

  return true;
}

/**
 * Casts an eye sensor ray from (ox, oy) along unit direction (rdx, rdy) against a RigidObject.
 */
export function raycastRigidObject(
  ox: number,
  oy: number,
  rdx: number,
  rdy: number,
  maxRange: number,
  obj: RigidObject,
  width: number,
  height: number,
  toroidal: boolean,
  precomputedCos?: number,
  precomputedSin?: number,
  precomputedBoundR?: number,
): number | null {
  if (
    !Number.isFinite(maxRange) ||
    maxRange <= 0 ||
    !Number.isFinite(ox) ||
    !Number.isFinite(oy) ||
    !Number.isFinite(rdx) ||
    !Number.isFinite(rdy) ||
    !Number.isFinite(obj.x) ||
    !Number.isFinite(obj.y) ||
    !Number.isFinite(obj.angle) ||
    !Number.isFinite(obj.halfW) ||
    !Number.isFinite(obj.halfH) ||
    obj.halfW <= 0 ||
    obj.halfH <= 0
  ) {
    return null;
  }
  const dx = toroidalDelta(ox, obj.x, width, toroidal);
  const dy = toroidalDelta(oy, obj.y, height, toroidal);
  const boundR =
    precomputedBoundR ??
    (obj.shape === 'circle' ? obj.halfW : Math.hypot(obj.halfW, obj.halfH));
  const proj = dx * rdx + dy * rdy;
  if (proj < -boundR || proj > maxRange + boundR) return null;

  if (obj.shape === 'circle') {
    const perpSq = dx * dx + dy * dy - proj * proj;
    const rSq = obj.halfW * obj.halfW;
    if (perpSq > rSq) return null;
    const offset = Math.sqrt(Math.max(0, rSq - perpSq));
    const t = proj - offset;
    if (t > 0 && t <= maxRange) return t;
    return null;
  }

  // Ray-OBB intersection in local box frame
  const cosA = precomputedCos ?? Math.cos(obj.angle);
  const sinA = precomputedSin ?? Math.sin(obj.angle);
  // Ray origin relative to box center in local coords: (-dx, -dy) rotated by -angle
  const rox = -dx * cosA - dy * sinA;
  const roy = dx * sinA - dy * cosA;
  const ldx = rdx * cosA + rdy * sinA;
  const ldy = -rdx * sinA + rdy * cosA;

  let tMin = 0;
  let tMax = maxRange;

  if (Math.abs(ldx) < 1e-8) {
    if (rox < -obj.halfW || rox > obj.halfW) return null;
  } else {
    const invDx = 1.0 / ldx;
    let t1 = (-obj.halfW - rox) * invDx;
    let t2 = (obj.halfW - rox) * invDx;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (Math.abs(ldy) < 1e-8) {
    if (roy < -obj.halfH || roy > obj.halfH) return null;
  } else {
    const invDy = 1.0 / ldy;
    let t1 = (-obj.halfH - roy) * invDy;
    let t2 = (obj.halfH - roy) * invDy;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (tMin > 0 && tMin <= maxRange) return tMin;
  return null;
}

function resolveEntityVsTerrainRock(
  entity: { x: number; y: number; vx: number; vy: number },
  radius: number,
  grid: WorldGrid,
  bounce: number,
): boolean {
  if (!Number.isFinite(entity.x) || !Number.isFinite(entity.y)) return false;
  const w = grid.width;
  const h = grid.height;
  const cols = grid.cols;
  const rows = grid.rows;
  const cs = grid.cellScale;
  const invCs = grid.invCellScale;
  const halfCs = cs * 0.5;
  const toroidal = true;
  const terr = grid.terrain;
  const r = Math.max(0.25, radius);
  if (r <= 2.2 && !grid.hasRockNearSmallEntity(entity.x, entity.y)) {
    return false;
  }
  const rCeil = Math.ceil((r + halfCs) * invCs);
  const baseGx = Math.floor(entity.x * invCs);
  const baseGy = Math.floor(entity.y * invCs);
  let hit = false;

  for (let dyCell = -rCeil; dyCell <= rCeil; dyCell++) {
    for (let dxCell = -rCeil; dxCell <= rCeil; dxCell++) {
      const gx = (((baseGx + dxCell) % cols) + cols) % cols;
      const gy = (((baseGy + dyCell) % rows) + rows) % rows;
      if (terr[gy * cols + gx] !== TERRAIN_ROCK) continue;

      const relX = toroidalDelta((gx + 0.5) * cs, entity.x, w, toroidal);
      const relY = toroidalDelta((gy + 0.5) * cs, entity.y, h, toroidal);
      const nearX = clamp(relX, -halfCs, halfCs);
      const nearY = clamp(relY, -halfCs, halfCs);
      const distX = relX - nearX;
      const distY = relY - nearY;
      const distSq = distX * distX + distY * distY;

      if (distSq >= r * r) continue;

      hit = true;
      let nx = 0;
      let ny = 0;
      let overlap = 0;
      if (distSq > 1e-9) {
        const dist = Math.sqrt(distSq);
        nx = distX / dist;
        ny = distY / dist;
        overlap = r - dist;
      } else {
        const penX = halfCs + r - Math.abs(relX);
        const penY = halfCs + r - Math.abs(relY);
        if (penX <= penY) {
          nx = relX >= 0 ? 1 : -1;
          overlap = penX;
        } else {
          ny = relY >= 0 ? 1 : -1;
          overlap = penY;
        }
      }

      entity.x += nx * overlap;
      entity.y += ny * overlap;
      const vn = entity.vx * nx + entity.vy * ny;
      if (vn < 0) {
        entity.vx -= (1 + bounce) * vn * nx;
        entity.vy -= (1 + bounce) * vn * ny;
      }
    }
  }
  return hit;
}

export function resolveCreatureVsTerrainRock(c: Creature, grid: WorldGrid): boolean {
  const hit = resolveEntityVsTerrainRock(c, c.effectiveRadius() * 0.88, grid, 0.35);
  if (hit) {
    enforceCreatureBounds(c, grid.width, grid.height, grid.boundary);
  }
  return hit;
}

export function resolveObjectVsTerrainRock(obj: RigidObject, grid: WorldGrid): boolean {
  const radius =
    obj.shape === 'circle'
      ? obj.halfW
      : Math.min(Math.hypot(obj.halfW, obj.halfH), (obj.halfW + obj.halfH) * 0.62);
  const hit = resolveEntityVsTerrainRock(obj, radius, grid, clamp(obj.restitution, 0, 1));
  if (hit) {
    enforceObjectBounds(obj, grid.width, grid.height, grid.boundary);
  }
  return hit;
}

/**
 * Advances 2D rigid object kinematics and resolves all creature-object, object-object,
 * terrain rock, and arena boundary collisions across 2 solver iterations.
 */
export function stepRigidPhysics(
  objects: RigidObject[],
  creatures: Creature[],
  width: number,
  height: number,
  boundary: BoundaryMode,
  grid?: WorldGrid,
  creatureHash?: SpatialHash,
  neighborBuf?: number[],
  creaturesAlreadyResolved = false,
): number {
  const objCount = objects.length;
  if (objCount === 0) return 0;

  for (let i = 0; i < objCount; i++) {
    const obj = objects[i];
    obj.halfW = Math.max(0.2, Number.isFinite(obj.halfW) ? obj.halfW : 1);
    obj.halfH = Math.max(0.2, Number.isFinite(obj.halfH) ? obj.halfH : 1);
    const friction = clamp(obj.friction, 0, 1);
    obj.vx = Number.isFinite(obj.vx) ? obj.vx : 0;
    obj.vy = Number.isFinite(obj.vy) ? obj.vy : 0;
    obj.angularVelocity = Number.isFinite(obj.angularVelocity) ? obj.angularVelocity : 0;
    if (grid && grid.getTerrainAt(obj.x, obj.y) === TERRAIN_WATER) {
      grid.sampleFlow(obj.x, obj.y, sharedObjFlowTmp);
      obj.vx += sharedObjFlowTmp.x * 0.08;
      obj.vy += sharedObjFlowTmp.y * 0.08;
    }
    obj.x += obj.vx;
    obj.y += obj.vy;
    obj.angle += obj.angularVelocity;

    obj.vx *= friction;
    obj.vy *= friction;
    obj.angularVelocity *= 0.85;

    const speedSq = obj.vx * obj.vx + obj.vy * obj.vy;
    if (speedSq > 2.2 * 2.2) {
      const inv = 2.2 / Math.sqrt(speedSq);
      obj.vx *= inv;
      obj.vy *= inv;
    }
    enforceObjectBounds(obj, width, height, boundary);
  }

  let pushes = 0;
  const cCount = creatures.length;
  const objRadii = ensureObjRadiiBuf(objCount);
  for (let oi = 0; oi < objCount; oi++) {
    const obj = objects[oi];
    objRadii[oi] =
      obj.shape === 'circle' ? obj.halfW : Math.hypot(obj.halfW, obj.halfH);
  }

  const useSpatialBroadphase = creatureHash !== undefined && neighborBuf !== undefined;
  if (creaturesAlreadyResolved) {
    ensureTouchedBuf(cCount);
  }

  for (let iter = 0; iter < 2; iter++) {
    let touchedCount = 0;
    for (let oi = 0; oi < objCount; oi++) {
      const obj = objects[oi];
      const objBoundR = objRadii[oi];
      if (useSpatialBroadphase) {
        const hitCount = creatureHash.queryRadius(
          obj.x,
          obj.y,
          objBoundR + 12.0,
          neighborBuf,
          boundary,
        );
        for (let k = 0; k < hitCount; k++) {
          const ci = neighborBuf[k];
          if (ci < 0 || ci >= cCount) continue;
          if (resolveCreatureVsObject(creatures[ci], obj, width, height, boundary, objBoundR)) {
            if (iter === 0) pushes++;
            if (creaturesAlreadyResolved && sharedTouchedMarks[ci] === 0) {
              sharedTouchedMarks[ci] = 1;
              sharedTouchedList[touchedCount++] = ci;
            }
          }
        }
      } else {
        for (let ci = 0; ci < cCount; ci++) {
          if (resolveCreatureVsObject(creatures[ci], obj, width, height, boundary, objBoundR)) {
            if (iter === 0) pushes++;
            if (creaturesAlreadyResolved && sharedTouchedMarks[ci] === 0) {
              sharedTouchedMarks[ci] = 1;
              sharedTouchedList[touchedCount++] = ci;
            }
          }
        }
      }
    }

    for (let i = 0; i < objCount; i++) {
      const rA = objRadii[i];
      for (let j = i + 1; j < objCount; j++) {
        resolveObjectVsObject(objects[i], objects[j], width, height, boundary, rA, objRadii[j]);
      }
    }

    if (grid) {
      for (let i = 0; i < objCount; i++) {
        resolveObjectVsTerrainRock(objects[i], grid);
      }
      if (creaturesAlreadyResolved) {
        for (let t = 0; t < touchedCount; t++) {
          resolveCreatureVsTerrainRock(creatures[sharedTouchedList[t]], grid);
        }
      } else {
        for (let ci = 0; ci < cCount; ci++) {
          resolveCreatureVsTerrainRock(creatures[ci], grid);
        }
      }
    }
    for (let i = 0; i < objCount; i++) {
      enforceObjectBounds(objects[i], width, height, boundary);
    }
    if (creaturesAlreadyResolved) {
      for (let t = 0; t < touchedCount; t++) {
        const ci = sharedTouchedList[t];
        sharedTouchedMarks[ci] = 0;
        enforceCreatureBounds(creatures[ci], width, height, boundary);
      }
    } else {
      for (let ci = 0; ci < cCount; ci++) {
        enforceCreatureBounds(creatures[ci], width, height, boundary);
      }
    }
  }

  return pushes;
}
