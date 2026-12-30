import type { Creature } from '../engine/Creature.ts';
import { toroidalDelta } from '../engine/SpatialHash.ts';
import type { DisturbanceState, RigidObject } from '../engine/types.ts';
import type { WorldGrid } from '../engine/WorldGrid.ts';
import type { GlowSpriteAtlas } from './GlowSpriteAtlas.ts';
import {
  type CachedPalette,
  DASH_2_4,
  DASH_3_3,
  DASH_4_3,
  DASH_8_5,
  DASH_EMPTY,
  getCachedPalette,
} from './PaletteCache.ts';
import { isWorldVisible, toroidalAxisShift } from './ToroidalViewportUtils.ts';
import type { BrushState, VisualPreset } from './types.ts';
import type { VisibleWorldBounds, WorldScreenTransform } from './ViewportController.ts';
import {
  interpolateAngleShortest,
  interpolateCreatureX,
  interpolateCreatureY,
  interpolateWorldCoord,
  type VisualStateTracker,
} from './VisualStateTracker.ts';

const parasiteVisibleHostMap = new Map<number, number>();

export interface PointerWorldCursor {
  worldX: number;
  worldY: number;
  active: boolean;
}

export function drawSelectionReticle(
  ctx: CanvasRenderingContext2D,
  t: WorldScreenTransform,
  swx: number,
  swy: number,
  ox: number,
  oy: number,
  haloR: number,
  pulse: number,
): void {
  const rx = t.originX + (swx + ox) * t.scale;
  const ry = t.originY + (swy + oy) * t.scale;
  const r = haloR * pulse;
  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.92)';
  ctx.lineWidth = 1.6;
  ctx.setLineDash(DASH_4_3);
  ctx.beginPath();
  ctx.arc(rx, ry, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash(DASH_EMPTY);

  const rIn = r - 3;
  const rOut = r + 4;
  ctx.beginPath();
  ctx.moveTo(rx + rIn, ry);
  ctx.lineTo(rx + rOut, ry);
  ctx.moveTo(rx, ry + rIn);
  ctx.lineTo(rx, ry + rOut);
  ctx.moveTo(rx - rIn, ry);
  ctx.lineTo(rx - rOut, ry);
  ctx.moveTo(rx, ry - rIn);
  ctx.lineTo(rx, ry - rOut);
  ctx.stroke();
  ctx.restore();
}

export function drawBrushCursorAt(
  ctx: CanvasRenderingContext2D,
  t: WorldScreenTransform,
  brush: BrushState,
  cursor: PointerWorldCursor,
  color: string,
  scale: number,
  ox: number,
  oy: number,
): void {
  const cx = t.originX + (cursor.worldX + ox) * scale;
  const cy = t.originY + (cursor.worldY + oy) * scale;
  if (brush.tool === 'probe') {
    ctx.beginPath();
    ctx.arc(cx, cy, 8, 0, Math.PI * 2);
    ctx.moveTo(cx - 12, cy);
    ctx.lineTo(cx + 12, cy);
    ctx.moveTo(cx, cy - 12);
    ctx.lineTo(cx, cy + 12);
    ctx.stroke();
  } else if (brush.tool === 'spawn_creature' || brush.tool === 'spawn_object') {
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(8, scale * 1.15), 0, Math.PI * 2);
    ctx.stroke();
  } else {
    ctx.globalAlpha = 0.85;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(5, brush.radius * scale), 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.12;
    ctx.fill();
  }
}

export function renderFlowVectors(
  ctx: CanvasRenderingContext2D,
  t: WorldScreenTransform,
  bounds: VisibleWorldBounds,
  grid: WorldGrid,
  worldW: number,
  worldH: number,
  isScientific: boolean,
  flowTmp: { x: number; y: number },
): void {
  const stepW = 48;
  const xStart = Math.max(stepW * 0.5, Math.floor(Math.max(0, bounds.minX) / stepW) * stepW + stepW * 0.5);
  const yStart = Math.max(stepW * 0.5, Math.floor(Math.max(0, bounds.minY) / stepW) * stepW + stepW * 0.5);
  const xMax = Math.min(worldW - 1, bounds.maxX);
  const yMax = Math.min(worldH - 1, bounds.maxY);
  if (xStart > xMax || yStart > yMax) return;

  const scale = t.scale;
  const lenPx = Math.min(18, Math.max(10, scale * 3.8));
  const headPx = Math.max(3.5, lenPx * 0.34);
  let any = false;
  ctx.beginPath();

  for (let wy = yStart; wy <= yMax; wy += stepW) {
    for (let wx = xStart; wx <= xMax; wx += stepW) {
      grid.sampleFlow(wx, wy, flowTmp);
      const magSq = flowTmp.x * flowTmp.x + flowTmp.y * flowTmp.y;
      if (magSq < 0.012 * 0.012) continue;
      const mag = Math.sqrt(magSq);
      const ux = flowTmp.x / mag;
      const uy = flowTmp.y / mag;
      const sx = t.originX + wx * scale;
      const sy = t.originY + wy * scale;
      const ex = sx + ux * lenPx;
      const ey = sy + uy * lenPx;
      const px = -uy;
      const py = ux;
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex - ux * headPx + px * headPx * 0.65, ey - uy * headPx + py * headPx * 0.65);
      ctx.moveTo(ex, ey);
      ctx.lineTo(ex - ux * headPx - px * headPx * 0.65, ey - uy * headPx - py * headPx * 0.65);
      any = true;
    }
  }
  if (!any) return;
  ctx.strokeStyle = isScientific ? 'rgba(56, 189, 248, 0.32)' : 'rgba(56, 189, 248, 0.22)';
  ctx.lineWidth = 1.25;
  ctx.stroke();
}

function strokeZoneRing(
  ctx: CanvasRenderingContext2D,
  t: WorldScreenTransform,
  cx: number,
  cy: number,
  ox: number,
  oy: number,
  rPx: number,
): void {
  const sx = t.originX + (cx + ox) * t.scale;
  const sy = t.originY + (cy + oy) * t.scale;
  ctx.beginPath();
  ctx.arc(sx, sy, rPx, 0, Math.PI * 2);
  ctx.stroke();
}

export function renderDisturbanceZone(
  ctx: CanvasRenderingContext2D,
  t: WorldScreenTransform,
  disturbance: DisturbanceState,
  worldW: number,
  worldH: number,
  isToroidal: boolean,
  viewW: number,
  viewH: number,
): void {
  const rWorld = disturbance.radius ?? 0;
  if (!Number.isFinite(rWorld) || rWorld <= 0) return;
  const cx = Number.isFinite(disturbance.centerX) ? disturbance.centerX! : worldW * 0.5;
  const cy = Number.isFinite(disturbance.centerY) ? disturbance.centerY! : worldH * 0.5;
  const scale = t.scale;
  const rPx = rWorld * scale;
  const alpha = Math.min(0.8, 0.35 + 0.35 * Math.min(1, Math.max(0, disturbance.intensity)));
  const strokeCol =
    disturbance.kind === 'toxic_bloom'
      ? `rgba(255, 46, 147, ${alpha.toFixed(2)})`
      : disturbance.kind === 'wildfire'
        ? `rgba(255, 79, 0, ${alpha.toFixed(2)})`
        : disturbance.kind === 'heatwave'
          ? `rgba(251, 146, 60, ${alpha.toFixed(2)})`
          : `rgba(255, 230, 0, ${alpha.toFixed(2)})`;

  const shiftX = toroidalAxisShift(cx, rWorld, worldW, isToroidal);
  const shiftY = toroidalAxisShift(cy, rWorld, worldH, isToroidal);

  ctx.save();
  ctx.strokeStyle = strokeCol;
  ctx.lineWidth = 1.75;
  ctx.setLineDash(DASH_8_5);

  strokeZoneRing(ctx, t, cx, cy, 0, 0, rPx);
  if (shiftX !== 0) strokeZoneRing(ctx, t, cx, cy, shiftX, 0, rPx);
  if (shiftY !== 0) strokeZoneRing(ctx, t, cx, cy, 0, shiftY, rPx);
  if (shiftX !== 0 && shiftY !== 0) strokeZoneRing(ctx, t, cx, cy, shiftX, shiftY, rPx);

  ctx.setLineDash(DASH_EMPTY);
  const primarySx = t.originX + cx * scale;
  const primarySy = t.originY + cy * scale;
  const tag = `!${disturbance.kind.replace('_', ' ').toUpperCase()} ${Math.round(Math.min(1, Math.max(0, disturbance.intensity)) * 100)}%`;
  ctx.font = "700 10px 'Space Mono', 'Cascadia Mono', Consolas, monospace";
  const tagW = ctx.measureText(tag).width + 8;
  const minX = Math.max(8, t.originX + 6);
  const maxX = Math.max(minX, Math.min(viewW - tagW - 8, t.originX + t.worldWidthPx - tagW - 6));
  const tagX = Math.max(minX, Math.min(maxX, primarySx - tagW * 0.5));
  const minY = Math.max(24, t.originY + 20);
  const maxY = Math.max(minY, Math.min(viewH - 12, t.originY + t.worldHeightPx - 8));
  const rawTagY = primarySy - rPx - 6;
  const tagY = Math.max(minY, Math.min(maxY, rawTagY < minY ? primarySy + rPx + 14 : rawTagY));
  ctx.fillStyle = 'rgba(5, 8, 17, 0.84)';
  ctx.fillRect(tagX, tagY - 10, tagW, 13);
  ctx.fillStyle = strokeCol;
  ctx.textAlign = 'left';
  ctx.fillText(tag, tagX + 4, tagY);
  ctx.restore();
}

export function renderDormantRings(
  ctx: CanvasRenderingContext2D,
  t: WorldScreenTransform,
  visible: readonly Creature[],
  visiblePoseX: readonly number[],
  visiblePoseY: readonly number[],
  scale: number,
  worldW: number,
  worldH: number,
  isToroidal: boolean,
): void {
  let any = false;
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < visible.length; i++) {
    const c = visible[i];
    if (!c.dormant) continue;
    const wx = visiblePoseX[i];
    const wy = visiblePoseY[i];
    const ringR = Math.max(3.8, c.effectiveRadius() * scale * 1.32);
    const sx = t.originX + wx * scale;
    const sy = t.originY + wy * scale;
    ctx.moveTo(sx + ringR, sy);
    ctx.arc(sx, sy, ringR, 0, Math.PI * 2);
    if (isToroidal) {
      const marginW = c.traits.boundingRadius * 2.8 + 1.2;
      const shiftX = toroidalAxisShift(wx, marginW, worldW, true);
      const shiftY = toroidalAxisShift(wy, marginW, worldH, true);
      if (shiftX !== 0) {
        const gsx = t.originX + (wx + shiftX) * scale;
        ctx.moveTo(gsx + ringR, sy);
        ctx.arc(gsx, sy, ringR, 0, Math.PI * 2);
      }
      if (shiftY !== 0) {
        const gsy = t.originY + (wy + shiftY) * scale;
        ctx.moveTo(sx + ringR, gsy);
        ctx.arc(sx, gsy, ringR, 0, Math.PI * 2);
      }
      if (shiftX !== 0 && shiftY !== 0) {
        const gsx = t.originX + (wx + shiftX) * scale;
        const gsy = t.originY + (wy + shiftY) * scale;
        ctx.moveTo(gsx + ringR, gsy);
        ctx.arc(gsx, gsy, ringR, 0, Math.PI * 2);
      }
    }
    any = true;
  }
  if (any) {
    ctx.setLineDash(DASH_3_3);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.62)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
  }
  ctx.restore();
}

export function renderPathogenRings(
  ctx: CanvasRenderingContext2D,
  t: WorldScreenTransform,
  visible: readonly Creature[],
  visiblePoseX: readonly number[],
  visiblePoseY: readonly number[],
  scale: number,
  worldW: number,
  worldH: number,
  isToroidal: boolean,
): void {
  let any = false;
  ctx.beginPath();
  for (let i = 0; i < visible.length; i++) {
    const c = visible[i];
    if (c.pathogenLoad <= 0.18) continue;
    const wx = visiblePoseX[i];
    const wy = visiblePoseY[i];
    const ringR = Math.max(4.5, c.effectiveRadius() * scale * 1.48);
    const sx = t.originX + wx * scale;
    const sy = t.originY + wy * scale;
    ctx.moveTo(sx + ringR, sy);
    ctx.arc(sx, sy, ringR, 0, Math.PI * 2);
    if (isToroidal) {
      const marginW = c.traits.boundingRadius * 2.8 + 1.2;
      const shiftX = toroidalAxisShift(wx, marginW, worldW, true);
      const shiftY = toroidalAxisShift(wy, marginW, worldH, true);
      if (shiftX !== 0) {
        const gsx = t.originX + (wx + shiftX) * scale;
        ctx.moveTo(gsx + ringR, sy);
        ctx.arc(gsx, sy, ringR, 0, Math.PI * 2);
      }
      if (shiftY !== 0) {
        const gsy = t.originY + (wy + shiftY) * scale;
        ctx.moveTo(sx + ringR, gsy);
        ctx.arc(sx, gsy, ringR, 0, Math.PI * 2);
      }
      if (shiftX !== 0 && shiftY !== 0) {
        const gsx = t.originX + (wx + shiftX) * scale;
        const gsy = t.originY + (wy + shiftY) * scale;
        ctx.moveTo(gsx + ringR, gsy);
        ctx.arc(gsx, gsy, ringR, 0, Math.PI * 2);
      }
    }
    any = true;
  }
  if (!any) return;
  ctx.strokeStyle = 'rgba(255, 46, 147, 0.78)';
  ctx.lineWidth = Math.max(1.2, Math.min(2.2, scale * 0.28));
  ctx.stroke();
}

export function renderGravidRings(
  ctx: CanvasRenderingContext2D,
  t: WorldScreenTransform,
  visible: readonly Creature[],
  visiblePoseX: readonly number[],
  visiblePoseY: readonly number[],
  scale: number,
  worldW: number,
  worldH: number,
  isToroidal: boolean,
): void {
  let any = false;
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < visible.length; i++) {
    const c = visible[i];
    if (c.gestationTimer <= 0) continue;
    const wx = visiblePoseX[i];
    const wy = visiblePoseY[i];
    const ringR = Math.max(4.0, c.effectiveRadius() * scale * 1.32);
    const sx = t.originX + wx * scale;
    const sy = t.originY + wy * scale;
    ctx.moveTo(sx + ringR, sy);
    ctx.arc(sx, sy, ringR, 0, Math.PI * 2);
    if (isToroidal) {
      const marginW = c.traits.boundingRadius * 2.8 + 1.2;
      const shiftX = toroidalAxisShift(wx, marginW, worldW, true);
      const shiftY = toroidalAxisShift(wy, marginW, worldH, true);
      if (shiftX !== 0) {
        const gsx = t.originX + (wx + shiftX) * scale;
        ctx.moveTo(gsx + ringR, sy);
        ctx.arc(gsx, sy, ringR, 0, Math.PI * 2);
      }
      if (shiftY !== 0) {
        const gsy = t.originY + (wy + shiftY) * scale;
        ctx.moveTo(sx + ringR, gsy);
        ctx.arc(sx, gsy, ringR, 0, Math.PI * 2);
      }
      if (shiftX !== 0 && shiftY !== 0) {
        const gsx = t.originX + (wx + shiftX) * scale;
        const gsy = t.originY + (wy + shiftY) * scale;
        ctx.moveTo(gsx + ringR, gsy);
        ctx.arc(gsx, gsy, ringR, 0, Math.PI * 2);
      }
    }
    any = true;
  }
  if (any) {
    ctx.setLineDash(DASH_2_4);
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.86)';
    ctx.lineWidth = Math.max(1.1, Math.min(2.0, scale * 0.24));
    ctx.stroke();
  }
  ctx.restore();
}

export function renderParasiteTethers(
  ctx: CanvasRenderingContext2D,
  t: WorldScreenTransform,
  visible: readonly Creature[],
  visiblePoseX: readonly number[],
  visiblePoseY: readonly number[],
  creatures: readonly Creature[],
  alpha: number,
  scale: number,
  worldW: number,
  worldH: number,
  isToroidal: boolean,
): void {
  let hasAttached = false;
  for (let i = 0; i < visible.length; i++) {
    if (visible[i].hostId !== null) {
      hasAttached = true;
      break;
    }
  }
  if (!hasAttached) return;

  parasiteVisibleHostMap.clear();
  for (let i = 0; i < visible.length; i++) {
    parasiteVisibleHostMap.set(visible[i].id, i);
  }

  ctx.save();
  ctx.strokeStyle = 'rgba(255, 46, 147, 0.88)';
  ctx.lineWidth = Math.max(1.2, Math.min(2.2, scale * 0.25));
  ctx.setLineDash(DASH_2_4);
  ctx.beginPath();
  let anyTether = false;

  for (let i = 0; i < visible.length; i++) {
    const p = visible[i];
    if (p.hostId === null) continue;
    let hx: number | null = null;
    let hy: number | null = null;
    const vIdx = parasiteVisibleHostMap.get(p.hostId);
    if (vIdx !== undefined) {
      hx = visiblePoseX[vIdx];
      hy = visiblePoseY[vIdx];
    } else {
      for (let j = 0; j < creatures.length; j++) {
        const cand = creatures[j];
        if (cand.id === p.hostId && cand.energy > 0 && cand.health > 0) {
          hx = interpolateCreatureX(cand, alpha, worldW, isToroidal);
          hy = interpolateCreatureY(cand, alpha, worldH, isToroidal);
          break;
        }
      }
    }
    if (hx === null || hy === null) continue;
    const px = visiblePoseX[i];
    const py = visiblePoseY[i];
    const dx = toroidalDelta(px, hx, worldW, isToroidal);
    const dy = toroidalDelta(py, hy, worldH, isToroidal);
    if (Math.hypot(dx, dy) > 12) continue;

    const sx = t.originX + px * scale;
    const sy = t.originY + py * scale;
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + dx * scale, sy + dy * scale);
    if (isToroidal && (px + dx < 0 || px + dx > worldW || py + dy < 0 || py + dy > worldH)) {
      const rx2 = t.originX + hx * scale;
      const ry2 = t.originY + hy * scale;
      ctx.moveTo(rx2 - dx * scale, ry2 - dy * scale);
      ctx.lineTo(rx2, ry2);
    }
    anyTether = true;
  }

  if (anyTether) {
    ctx.stroke();
  }
  parasiteVisibleHostMap.clear();
  ctx.restore();
}

function traceBeveledBoxPath(
  ctx: CanvasRenderingContext2D,
  hwPx: number,
  hhPx: number,
  bevel: number,
): void {
  ctx.beginPath();
  ctx.moveTo(-hwPx + bevel, -hhPx);
  ctx.lineTo(hwPx - bevel, -hhPx);
  ctx.lineTo(hwPx, -hhPx + bevel);
  ctx.lineTo(hwPx, hhPx - bevel);
  ctx.lineTo(hwPx - bevel, hhPx);
  ctx.lineTo(-hwPx + bevel, hhPx);
  ctx.lineTo(-hwPx, hhPx - bevel);
  ctx.lineTo(-hwPx, -hhPx + bevel);
  ctx.closePath();
}

function drawSingleRigidObject(
  ctx: CanvasRenderingContext2D,
  obj: RigidObject,
  sx: number,
  sy: number,
  oAng: number,
  scale: number,
  preset: VisualPreset,
  pushGlow: number,
): void {
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(oAng);

  const hwPx = Math.max(3, obj.halfW * scale);
  const hhPx = Math.max(3, obj.halfH * scale);

  if (obj.shape === 'circle') {
    const rPx = hwPx;
    ctx.fillStyle = pushGlow > 0.2 ? '#233246' : '#1b2638';
    ctx.beginPath();
    ctx.arc(0, 0, rPx, 0, Math.PI * 2);
    ctx.fill();

    if (rPx > 4.5 && preset !== 'turbo') {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.34)';
      ctx.lineWidth = Math.max(1, rPx * 0.14);
      ctx.beginPath();
      ctx.arc(0, 0, rPx * 0.78, Math.PI * 0.85, Math.PI * 1.65);
      ctx.stroke();
    }

    ctx.strokeStyle =
      pushGlow > 0.08
        ? `rgba(56, 224, 248, ${0.48 + pushGlow * 0.52})`
        : 'rgba(100, 116, 139, 0.85)';
    ctx.lineWidth = pushGlow > 0.08 ? 1.8 : 1.25;
    ctx.beginPath();
    ctx.arc(0, 0, rPx, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    const bevel = Math.min(hwPx, hhPx) * 0.28;
    ctx.fillStyle = pushGlow > 0.2 ? '#243347' : '#1b2638';
    traceBeveledBoxPath(ctx, hwPx, hhPx, bevel);
    ctx.fill();

    if (hwPx > 5 && preset !== 'turbo') {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.32)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-hwPx + bevel * 1.2, hhPx * 0.55);
      ctx.lineTo(-hwPx + bevel * 1.2, -hhPx + bevel * 1.2);
      ctx.lineTo(hwPx * 0.55, -hhPx + bevel * 1.2);
      ctx.stroke();
    }

    traceBeveledBoxPath(ctx, hwPx, hhPx, bevel);
    ctx.strokeStyle =
      pushGlow > 0.08
        ? `rgba(56, 224, 248, ${0.48 + pushGlow * 0.52})`
        : 'rgba(100, 116, 139, 0.85)';
    ctx.lineWidth = pushGlow > 0.08 ? 1.8 : 1.25;
    ctx.stroke();
  }

  if (obj.pushCount > 0 && hwPx > 14 && preset === 'scientific') {
    ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
    ctx.font = "600 10px 'Space Mono', 'Cascadia Mono', Consolas, monospace";
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`×${obj.pushCount}`, 0, 0);
  }

  ctx.restore();
}

function traceBatchRigidObj(
  ctx: CanvasRenderingContext2D,
  t: WorldScreenTransform,
  bounds: VisibleWorldBounds,
  obj: RigidObject,
  wxPos: number,
  wyPos: number,
  maxR: number,
  hwPx: number,
  hhPx: number,
  ca: number,
  sa: number,
): void {
  if (!isWorldVisible(bounds, wxPos, wyPos, maxR)) return;
  const scale = t.scale;
  const sx = t.originX + wxPos * scale;
  const sy = t.originY + wyPos * scale;
  if (obj.shape === 'circle') {
    ctx.moveTo(sx + hwPx, sy);
    ctx.arc(sx, sy, hwPx, 0, Math.PI * 2);
  } else {
    const cwx = ca * hwPx;
    const swx = sa * hwPx;
    const chy = -sa * hhPx;
    const shy = ca * hhPx;
    ctx.moveTo(sx - cwx - chy, sy - swx - shy);
    ctx.lineTo(sx + cwx - chy, sy + swx - shy);
    ctx.lineTo(sx + cwx + chy, sy + swx + shy);
    ctx.lineTo(sx - cwx + chy, sy - swx + shy);
    ctx.closePath();
  }
}

export function renderRigidObjects(
  ctx: CanvasRenderingContext2D,
  t: WorldScreenTransform,
  bounds: VisibleWorldBounds,
  rigidObjects: readonly RigidObject[],
  preset: VisualPreset,
  tracker: VisualStateTracker | null,
  atlas: GlowSpriteAtlas,
  alpha: number,
  worldW: number,
  worldH: number,
  isToroidal: boolean,
): void {
  const scale = t.scale;

  if (scale < 2.2) {
    // Batched overview rigid-body pass (2 draw calls total instead of 300+ save/restore calls)
    ctx.fillStyle = '#1b2638';
    ctx.beginPath();
    for (let i = 0; i < rigidObjects.length; i++) {
      const obj = rigidObjects[i];
      const px = obj.prevX ?? obj.x;
      const py = obj.prevY ?? obj.y;
      const ox = interpolateWorldCoord(px, obj.x, alpha, worldW, isToroidal);
      const oy = interpolateWorldCoord(py, obj.y, alpha, worldH, isToroidal);
      const maxR = obj.shape === 'circle' ? obj.halfW : Math.hypot(obj.halfW, obj.halfH);
      const sxShift = toroidalAxisShift(ox, maxR, worldW, isToroidal);
      const syShift = toroidalAxisShift(oy, maxR, worldH, isToroidal);
      const oAng = obj.shape === 'circle' ? 0 : interpolateAngleShortest(obj.prevAngle ?? obj.angle, obj.angle, alpha);
      const hwPx = Math.max(3, obj.halfW * scale);
      const hhPx = Math.max(3, obj.halfH * scale);
      const ca = obj.shape === 'circle' ? 1 : Math.cos(oAng);
      const sa = obj.shape === 'circle' ? 0 : Math.sin(oAng);

      traceBatchRigidObj(ctx, t, bounds, obj, ox, oy, maxR, hwPx, hhPx, ca, sa);
      if (sxShift !== 0) {
        traceBatchRigidObj(ctx, t, bounds, obj, ox + sxShift, oy, maxR, hwPx, hhPx, ca, sa);
      }
      if (syShift !== 0) {
        traceBatchRigidObj(ctx, t, bounds, obj, ox, oy + syShift, maxR, hwPx, hhPx, ca, sa);
      }
      if (sxShift !== 0 && syShift !== 0) {
        traceBatchRigidObj(ctx, t, bounds, obj, ox + sxShift, oy + syShift, maxR, hwPx, hhPx, ca, sa);
      }
    }
    ctx.fill();
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.85)';
    ctx.lineWidth = 1.25;
    ctx.stroke();
    return;
  }

  if (preset !== 'turbo') {
    const sprite = atlas.getNamedSprite('mitosis');
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < rigidObjects.length; i++) {
      const obj = rigidObjects[i];
      const px = obj.prevX ?? obj.x;
      const py = obj.prevY ?? obj.y;
      const ox = interpolateWorldCoord(px, obj.x, alpha, worldW, isToroidal);
      const oy = interpolateWorldCoord(py, obj.y, alpha, worldH, isToroidal);
      const maxR = obj.shape === 'circle' ? obj.halfW : Math.hypot(obj.halfW, obj.halfH);
      const speed = Math.hypot(obj.vx, obj.vy);
      const pushGlow = Math.max(tracker?.getObjectPushGlow(obj.id) ?? 0, Math.min(1, speed * 0.45));
      if (pushGlow <= 0.04) continue;
      const glowPx = Math.max(10, maxR * scale * 2.2);
      const glowWorldR = Math.max(maxR, glowPx / Math.max(0.25, scale));
      const sxShift = toroidalAxisShift(ox, glowWorldR, worldW, isToroidal);
      const syShift = toroidalAxisShift(oy, glowWorldR, worldH, isToroidal);

      if (isWorldVisible(bounds, ox, oy, glowWorldR)) {
        atlas.drawGlow(ctx, sprite, t.originX + ox * scale, t.originY + oy * scale, glowPx, pushGlow * 0.42);
      }
      if (sxShift !== 0 && isWorldVisible(bounds, ox + sxShift, oy, glowWorldR)) {
        atlas.drawGlow(ctx, sprite, t.originX + (ox + sxShift) * scale, t.originY + oy * scale, glowPx, pushGlow * 0.42);
      }
      if (syShift !== 0 && isWorldVisible(bounds, ox, oy + syShift, glowWorldR)) {
        atlas.drawGlow(ctx, sprite, t.originX + ox * scale, t.originY + (oy + syShift) * scale, glowPx, pushGlow * 0.42);
      }
      if (sxShift !== 0 && syShift !== 0 && isWorldVisible(bounds, ox + sxShift, oy + syShift, glowWorldR)) {
        atlas.drawGlow(ctx, sprite, t.originX + (ox + sxShift) * scale, t.originY + (oy + syShift) * scale, glowPx, pushGlow * 0.42);
      }
    }
    ctx.restore();
  }

  for (let i = 0; i < rigidObjects.length; i++) {
    const obj = rigidObjects[i];
    const px = obj.prevX ?? obj.x;
    const py = obj.prevY ?? obj.y;
    const ox = interpolateWorldCoord(px, obj.x, alpha, worldW, isToroidal);
    const oy = interpolateWorldCoord(py, obj.y, alpha, worldH, isToroidal);
    const oAng = interpolateAngleShortest(obj.prevAngle ?? obj.angle, obj.angle, alpha);
    const maxR = obj.shape === 'circle' ? obj.halfW : Math.hypot(obj.halfW, obj.halfH);
    const speed = Math.hypot(obj.vx, obj.vy);
    const pushGlow = Math.max(tracker?.getObjectPushGlow(obj.id) ?? 0, Math.min(1, speed * 0.45));
    const sxShift = toroidalAxisShift(ox, maxR, worldW, isToroidal);
    const syShift = toroidalAxisShift(oy, maxR, worldH, isToroidal);

    if (isWorldVisible(bounds, ox, oy, maxR)) {
      drawSingleRigidObject(ctx, obj, t.originX + ox * scale, t.originY + oy * scale, oAng, scale, preset, pushGlow);
    }
    if (sxShift !== 0 && isWorldVisible(bounds, ox + sxShift, oy, maxR)) {
      drawSingleRigidObject(ctx, obj, t.originX + (ox + sxShift) * scale, t.originY + oy * scale, oAng, scale, preset, pushGlow);
    }
    if (syShift !== 0 && isWorldVisible(bounds, ox, oy + syShift, maxR)) {
      drawSingleRigidObject(ctx, obj, t.originX + ox * scale, t.originY + (oy + syShift) * scale, oAng, scale, preset, pushGlow);
    }
    if (sxShift !== 0 && syShift !== 0 && isWorldVisible(bounds, ox + sxShift, oy + syShift, maxR)) {
      drawSingleRigidObject(ctx, obj, t.originX + (ox + sxShift) * scale, t.originY + (oy + syShift) * scale, oAng, scale, preset, pushGlow);
    }
  }
}

export function renderKinshipArcs(
  ctx: CanvasRenderingContext2D,
  t: WorldScreenTransform,
  visible: readonly Creature[],
  visiblePoseX: readonly number[],
  visiblePoseY: readonly number[],
  selectedIndex: number,
  worldW: number,
  worldH: number,
  isToroidal: boolean,
  paletteCache: Array<CachedPalette | null>,
): void {
  const selected = visible[selectedIndex];
  const selWx = visiblePoseX[selectedIndex];
  const selWy = visiblePoseY[selectedIndex];
  const scale = t.scale;
  const sx = t.originX + selWx * scale;
  const sy = t.originY + selWy * scale;
  const maxArcSpan = 65;
  const parentSet = selected.parentIds;
  const pal = getCachedPalette(paletteCache, selected.genome.hue, 0.75);
  let kinShown = 0;

  ctx.save();
  for (let i = 0; i < visible.length; i++) {
    if (i === selectedIndex) continue;
    const other = visible[i];
    const oxW = visiblePoseX[i];
    const oyW = visiblePoseY[i];
    const dx = toroidalDelta(selWx, oxW, worldW, isToroidal);
    const dy = toroidalDelta(selWy, oyW, worldH, isToroidal);
    const dist = Math.hypot(dx, dy);
    if (dist > maxArcSpan || dist < 0.1) continue;

    const isParent = parentSet.includes(other.id);
    const isOffspring = other.parentIds.includes(selected.id);
    const isSameLineage = other.genome.lineageId === selected.genome.lineageId;

    if (!isParent && !isOffspring && (!isSameLineage || kinShown >= 5)) {
      continue;
    }

    if (isParent) {
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.62)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash(DASH_4_3);
    } else if (isOffspring) {
      ctx.strokeStyle = 'rgba(46, 230, 166, 0.68)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash(DASH_4_3);
    } else {
      kinShown += 1;
      ctx.strokeStyle = pal.kinLine;
      ctx.lineWidth = 1.0;
      ctx.setLineDash(DASH_2_4);
    }

    const ox = sx + dx * scale;
    const oy = sy + dy * scale;
    const midX = (sx + ox) * 0.5 - (oy - sy) * 0.14;
    const midY = (sy + oy) * 0.5 + (ox - sx) * 0.14;

    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(midX, midY, ox, oy);
    ctx.stroke();

    // If arc crosses toroidal border, also draw the reciprocal segment entering from the opposite edge
    if (isToroidal && (selWx + dx < 0 || selWx + dx > worldW || selWy + dy < 0 || selWy + dy > worldH)) {
      const rx2 = t.originX + oxW * scale;
      const ry2 = t.originY + oyW * scale;
      const rx1 = rx2 - dx * scale;
      const ry1 = ry2 - dy * scale;
      const rMidX = (rx1 + rx2) * 0.5 - (ry2 - ry1) * 0.14;
      const rMidY = (ry1 + ry2) * 0.5 + (rx2 - rx1) * 0.14;
      ctx.beginPath();
      ctx.moveTo(rx1, ry1);
      ctx.quadraticCurveTo(rMidX, rMidY, rx2, ry2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function renderSelectedOrganismCues(
  ctx: CanvasRenderingContext2D,
  t: WorldScreenTransform,
  visible: readonly Creature[],
  visiblePoseX: readonly number[],
  visiblePoseY: readonly number[],
  selectedIndex: number,
  creatures: readonly Creature[],
  alpha: number,
  worldW: number,
  worldH: number,
  isToroidal: boolean,
): void {
  const sel = visible[selectedIndex];
  if (!sel) return;
  const selWx = visiblePoseX[selectedIndex];
  const selWy = visiblePoseY[selectedIndex];
  const scale = t.scale;
  if (!Number.isFinite(selWx) || !Number.isFinite(selWy) || !Number.isFinite(scale) || scale <= 0) {
    return;
  }
  const sx = t.originX + selWx * scale;
  const sy = t.originY + selWy * scale;

  const drawWrappedSegment = (ax: number, ay: number, bx: number, by: number, dx: number, dy: number) => {
    const startX = t.originX + ax * scale;
    const startY = t.originY + ay * scale;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(startX + dx * scale, startY + dy * scale);
    if (isToroidal && (ax + dx < 0 || ax + dx > worldW || ay + dy < 0 || ay + dy > worldH)) {
      const rx2 = t.originX + bx * scale;
      const ry2 = t.originY + by * scale;
      ctx.moveTo(rx2 - dx * scale, ry2 - dy * scale);
      ctx.lineTo(rx2, ry2);
    }
    ctx.stroke();
  };

  const hasHome =
    sel.homeStrength > 0.25 && Number.isFinite(sel.homeX) && Number.isFinite(sel.homeY);
  const hasRefuge =
    sel.refugeStrength > 0.25 && Number.isFinite(sel.refugeX) && Number.isFinite(sel.refugeY);
  const hasHunt = sel.huntTargetId !== null;
  if (!hasHome && !hasRefuge && !hasHunt) return;

  ctx.save();
  ctx.lineWidth = 1.25;

  if (hasHome) {
    const dx = toroidalDelta(selWx, sel.homeX, worldW, isToroidal);
    const dy = toroidalDelta(selWy, sel.homeY, worldH, isToroidal);
    if (Number.isFinite(dx) && Number.isFinite(dy) && Math.hypot(dx, dy) > 1.5) {
      const homeAlpha = Math.min(0.85, Math.max(0.32, sel.homeStrength * 0.85));
      ctx.strokeStyle = `rgba(255, 230, 0, ${homeAlpha.toFixed(2)})`;
      ctx.setLineDash(DASH_2_4);
      drawWrappedSegment(selWx, selWy, sel.homeX, sel.homeY, dx, dy);
      ctx.setLineDash(DASH_EMPTY);
      const hx = t.originX + sel.homeX * scale;
      const hy = t.originY + sel.homeY * scale;
      const dr = 4;
      ctx.beginPath();
      ctx.moveTo(hx, hy - dr);
      ctx.lineTo(hx + dr, hy);
      ctx.lineTo(hx, hy + dr);
      ctx.lineTo(hx - dr, hy);
      ctx.closePath();
      ctx.stroke();
    }
  }

  if (hasRefuge) {
    const dx = toroidalDelta(selWx, sel.refugeX, worldW, isToroidal);
    const dy = toroidalDelta(selWy, sel.refugeY, worldH, isToroidal);
    if (Number.isFinite(dx) && Number.isFinite(dy) && Math.hypot(dx, dy) > 1.5) {
      const refAlpha = Math.min(0.85, Math.max(0.32, sel.refugeStrength * 0.85));
      ctx.strokeStyle = `rgba(52, 211, 153, ${refAlpha.toFixed(2)})`;
      ctx.setLineDash(DASH_2_4);
      drawWrappedSegment(selWx, selWy, sel.refugeX, sel.refugeY, dx, dy);
      ctx.setLineDash(DASH_EMPTY);
      const rx = t.originX + sel.refugeX * scale;
      const ry = t.originY + sel.refugeY * scale;
      ctx.strokeRect(rx - 3.5, ry - 3.5, 7, 7);
    }
  }

  if (hasHunt && sel.huntTargetId !== null) {
    let tx: number | null = null;
    let ty: number | null = null;
    for (let i = 0; i < visible.length; i++) {
      const cand = visible[i];
      if (cand.id === sel.huntTargetId && cand.energy > 0 && cand.health > 0) {
        tx = visiblePoseX[i];
        ty = visiblePoseY[i];
        break;
      }
    }
    if (tx === null || ty === null) {
      for (let j = 0; j < creatures.length; j++) {
        const cand = creatures[j];
        if (cand.id === sel.huntTargetId && cand.energy > 0 && cand.health > 0) {
          tx = interpolateCreatureX(cand, alpha, worldW, isToroidal);
          ty = interpolateCreatureY(cand, alpha, worldH, isToroidal);
          break;
        }
      }
    }
    if (tx !== null && ty !== null && Number.isFinite(tx) && Number.isFinite(ty)) {
      const dx = toroidalDelta(selWx, tx, worldW, isToroidal);
      const dy = toroidalDelta(selWy, ty, worldH, isToroidal);
      if (Number.isFinite(dx) && Number.isFinite(dy) && Math.hypot(dx, dy) <= 65) {
        ctx.strokeStyle = 'rgba(255, 46, 147, 0.82)';
        ctx.setLineDash(DASH_4_3);
        ctx.lineWidth = 1.5;
        drawWrappedSegment(selWx, selWy, tx, ty, dx, dy);
        ctx.setLineDash(DASH_EMPTY);
        const px = sx + dx * scale;
        const py = sy + dy * scale;
        const cr = 3.5;
        ctx.beginPath();
        ctx.moveTo(px - cr, py);
        ctx.lineTo(px + cr, py);
        ctx.moveTo(px, py - cr);
        ctx.lineTo(px, py + cr);
        ctx.stroke();
      }
    }
  }

  ctx.restore();
}
