import type { Creature } from '../engine/Creature.ts';
import { toroidalDelta } from '../engine/SpatialHash.ts';
import {
  BODY_PLAN_TAGS,
  DASH_3_3,
  DASH_4_3,
  DASH_EMPTY,
} from './PaletteCache.ts';
import type { LodLevel } from './types.ts';

export function renderVisionCones(
  ctx: CanvasRenderingContext2D,
  c: Creature,
  renderAngle: number,
  sx: number,
  sy: number,
  scale: number,
  explicit: boolean,
): void {
  const rays = c.traits.eyeRays;
  if (rays.length === 0) return;

  // Anatomical FOV fan highlighting binocular hunter cone vs panoramic prey arc
  if (explicit && c.traits.fovAngleRad > 0.2) {
    let meanRange = 0;
    for (let r = 0; r < rays.length; r++) meanRange += rays[r].range;
    meanRange /= rays.length;
    const fovRadPx = Math.max(8, meanRange * scale * 0.88);
    const halfFov = c.traits.fovAngleRad * 0.5;
    ctx.fillStyle =
      c.traits.dietKind === 'carnivore'
        ? 'rgba(255, 46, 147, 0.06)'
        : c.traits.dietKind === 'omnivore'
          ? 'rgba(251, 191, 36, 0.05)'
          : 'rgba(56, 189, 248, 0.05)';
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.arc(sx, sy, fovRadPx, renderAngle - halfFov, renderAngle + halfFov);
    ctx.closePath();
    ctx.fill();
  }

  for (let r = 0; r < rays.length; r++) {
    const ray = rays[r];
    const worldAngle = renderAngle + ray.angleOffset;
    const distFrac = c.rayHits[r * 2] ?? 1;
    const hitKind = c.rayHits[r * 2 + 1] ?? 0;
    const lenPx = Math.max(4, ray.range * distFrac * scale);
    const ex = sx + Math.cos(worldAngle) * lenPx;
    const ey = sy + Math.sin(worldAngle) * lenPx;

    let coneColor: string;
    let lineColor: string;
    if (hitKind === 1) {
      coneColor = 'rgba(46, 230, 166, 0.14)';
      lineColor = 'rgba(46, 230, 166, 0.72)';
    } else if (hitKind === 2) {
      coneColor = 'rgba(251, 113, 133, 0.16)';
      lineColor = 'rgba(251, 113, 133, 0.80)';
    } else if (hitKind === 3) {
      coneColor = 'rgba(251, 191, 36, 0.14)';
      lineColor = 'rgba(251, 191, 36, 0.70)';
    } else {
      coneColor = 'rgba(148, 163, 184, 0.04)';
      lineColor = 'rgba(148, 163, 184, 0.24)';
    }

    if (lenPx > 8) {
      const halfSpread = 0.14;
      ctx.fillStyle = explicit
        ? coneColor
        : hitKind > 0
          ? coneColor
          : 'rgba(148, 163, 184, 0.025)';
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.arc(sx, sy, lenPx, worldAngle - halfSpread, worldAngle + halfSpread);
      ctx.closePath();
      ctx.fill();
    }

    if (explicit) {
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = hitKind > 0 ? 1.25 : 0.85;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      if (hitKind > 0) {
        ctx.fillStyle = lineColor;
        ctx.beginPath();
        ctx.arc(ex, ey, 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}

export function renderScientificAnnotations(
  ctx: CanvasRenderingContext2D,
  c: Creature,
  wx: number,
  wy: number,
  sx: number,
  sy: number,
  scale: number,
  eFrac: number,
  lod: LodLevel,
  worldW: number,
  worldH: number,
  isToroidal: boolean,
  isPrimaryPass = true,
  placedLabelBoxes?: number[],
): void {
  const spd = Math.hypot(c.vx, c.vy);
  ctx.save();

  if (c.huntTargetId !== null && scale >= 4.5) {
    const dxH = toroidalDelta(wx, c.huntTargetX, worldW, isToroidal);
    const dyH = toroidalDelta(wy, c.huntTargetY, worldH, isToroidal);
    if (dxH * dxH + dyH * dyH < 25 * 25) {
      const tx = sx + dxH * scale;
      const ty = sy + dyH * scale;
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.58)';
      ctx.lineWidth = 1.05;
      ctx.setLineDash(DASH_3_3);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.setLineDash(DASH_EMPTY);
    }
  }

  if (spd > 0.2 && scale >= 4.5) {
    const vecLen = Math.min(48, Math.max(6, spd * scale * 0.85));
    const vxNorm = c.vx / spd;
    const vyNorm = c.vy / spd;
    const ex = sx + vxNorm * vecLen;
    const ey = sy + vyNorm * vecLen;

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.82)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.stroke();

    const headLen = 4;
    const a = Math.atan2(vyNorm, vxNorm);
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - Math.cos(a - 0.5) * headLen, ey - Math.sin(a - 0.5) * headLen);
    ctx.moveTo(ex, ey);
    ctx.lineTo(ex - Math.cos(a + 0.5) * headLen, ey - Math.sin(a + 0.5) * headLen);
    ctx.stroke();
  }

  if (c.migrationTimer > 0 && scale >= 3.5) {
    const migLen = Math.min(44, Math.max(14, scale * 3.2));
    const mx = sx + Math.cos(c.migrationAngle) * migLen;
    const my = sy + Math.sin(c.migrationAngle) * migLen;
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.84)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash(DASH_4_3);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(mx, my);
    ctx.stroke();
    ctx.setLineDash(DASH_EMPTY);

    const headLen = 5;
    ctx.beginPath();
    ctx.moveTo(mx, my);
    ctx.lineTo(
      mx - Math.cos(c.migrationAngle - 0.5) * headLen,
      my - Math.sin(c.migrationAngle - 0.5) * headLen,
    );
    ctx.moveTo(mx, my);
    ctx.lineTo(
      mx - Math.cos(c.migrationAngle + 0.5) * headLen,
      my - Math.sin(c.migrationAngle + 0.5) * headLen,
    );
    ctx.stroke();
  }

  if (isPrimaryPass && lod >= 1 && scale >= 7.5) {
    const ageStage = c.getAgeModifiers().stage;
    const stageTag = ageStage === 'juvenile' ? 'JUV' : ageStage === 'elder' ? 'ELD' : 'ADU';
    const planTag = BODY_PLAN_TAGS[c.traits.bodyPlan];
    const labelY = sy - Math.max(10, c.effectiveRadius() * scale * 1.45) - 4;
    const roleTag =
      c.traits.dietKind === 'carnivore'
        ? 'CARN'
        : c.traits.dietKind === 'omnivore'
          ? 'OMNI'
          : 'HERB';
    const migTag =
      c.migrationTimer > 0
        ? ` • MIG:${c.migrationReason !== 'none' ? c.migrationReason.toUpperCase() : 'MOVE'}`
        : '';
    const fearTag = c.fearLevel > 0.28 ? ' [FEAR]' : '';
    const trophicTag = `T${c.realizedTrophicLevel.toFixed(1)}`;
    const hungerTag = c.starving ? ' !STARVING' : '';
    ctx.font = "600 10px 'Space Mono', 'Cascadia Mono', Consolas, monospace";
    const labelText = `[${roleTag}·${trophicTag}·${stageTag}·${planTag}] ${c.genome.speciesId} • ${Math.round(eFrac * 100)}%${fearTag}${migTag}${hungerTag}`;
    const textW = ctx.measureText(labelText).width;
    const pillW = textW + 8;
    const pillH = 14;
    const minX = sx - pillW * 0.5;
    const minY = labelY - 11;
    const maxX = minX + pillW;
    const maxY = minY + pillH;
    let collides = false;
    if (placedLabelBoxes) {
      for (let b = 0; b < placedLabelBoxes.length; b += 4) {
        if (
          minX - 2 < placedLabelBoxes[b + 2] &&
          maxX + 2 > placedLabelBoxes[b] &&
          minY - 2 < placedLabelBoxes[b + 3] &&
          maxY + 2 > placedLabelBoxes[b + 1]
        ) {
          collides = true;
          break;
        }
      }
      if (!collides) {
        placedLabelBoxes.push(minX, minY, maxX, maxY);
      }
    }
    if (!collides) {
      const borderCol = c.starving
        ? 'rgba(253, 186, 116, 0.72)'
        : c.traits.dietKind === 'carnivore'
          ? 'rgba(255, 46, 147, 0.72)'
          : 'rgba(148, 163, 184, 0.55)';
      ctx.fillStyle = 'rgba(5, 8, 17, 0.86)';
      ctx.fillRect(minX, minY, pillW, pillH);
      ctx.strokeStyle = borderCol;
      ctx.lineWidth = 1;
      ctx.strokeRect(minX + 0.5, minY + 0.5, pillW - 1, pillH - 1);
      ctx.fillStyle = c.starving
        ? 'rgba(253, 186, 116, 0.96)'
        : c.traits.dietKind === 'carnivore'
          ? 'rgba(253, 164, 175, 0.95)'
          : 'rgba(241, 245, 249, 0.94)';
      ctx.textAlign = 'center';
      ctx.fillText(labelText, sx, labelY);
    }
  }

  ctx.restore();
}
