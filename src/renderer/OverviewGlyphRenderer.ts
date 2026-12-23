import type { Creature } from '../engine/Creature.ts';
import { toroidalDelta } from '../engine/SpatialHash.ts';
import type { GlowSpriteAtlas } from './GlowSpriteAtlas.ts';
import {
  type CachedPalette,
  ENERGY_BUCKETS,
  getCachedPalette,
  HUE_BUCKETS,
} from './PaletteCache.ts';
import { renderVisionCones } from './ScientificAnnotations.ts';
import { toroidalAxisShift } from './ToroidalViewportUtils.ts';
import type { LayerVisibility } from './types.ts';
import type { WorldScreenTransform } from './ViewportController.ts';

const INITIAL_GLYPH_CAP = 512;

/**
 * Reusable typed-array glyph bucket buffer for transform-free continental overview rendering
 * (`scale < 1.35`, `lod === 0`), grouping fills by quantized palette bucket.
 */
export class OverviewGlyphBuffer {
  private readonly glyphBucketHead = new Int32Array(HUE_BUCKETS * ENERGY_BUCKETS + 1);
  private readonly glyphBucketPal: Array<CachedPalette | null> = new Array(
    HUE_BUCKETS * ENERGY_BUCKETS + 1,
  ).fill(null);
  private glyphBucketNext = new Int32Array(INITIAL_GLYPH_CAP);
  private glyphX = new Float32Array(INITIAL_GLYPH_CAP);
  private glyphY = new Float32Array(INITIAL_GLYPH_CAP);
  private glyphR = new Float32Array(INITIAL_GLYPH_CAP);
  private glyphAng = new Float32Array(INITIAL_GLYPH_CAP);
  private glyphDiet = new Uint8Array(INITIAL_GLYPH_CAP);
  private glyphCount = 0;

  private ensureGlyphCap(needed: number): void {
    if (needed <= this.glyphBucketNext.length) return;
    let nextCap = Math.max(INITIAL_GLYPH_CAP, this.glyphBucketNext.length);
    while (nextCap < needed) nextCap *= 2;
    const nextBucket = new Int32Array(nextCap);
    nextBucket.set(this.glyphBucketNext);
    this.glyphBucketNext = nextBucket;

    const nextX = new Float32Array(nextCap);
    nextX.set(this.glyphX);
    this.glyphX = nextX;

    const nextY = new Float32Array(nextCap);
    nextY.set(this.glyphY);
    this.glyphY = nextY;

    const nextR = new Float32Array(nextCap);
    nextR.set(this.glyphR);
    this.glyphR = nextR;

    const nextAng = new Float32Array(nextCap);
    nextAng.set(this.glyphAng);
    this.glyphAng = nextAng;

    const nextDiet = new Uint8Array(nextCap);
    nextDiet.set(this.glyphDiet);
    this.glyphDiet = nextDiet;
  }

  private pushOverviewGlyph(
    ctx: CanvasRenderingContext2D,
    t: WorldScreenTransform,
    c: Creature,
    wx: number,
    wy: number,
    rAngle: number,
    ox: number,
    oy: number,
    r: number,
    dietCode: number,
    bucketIdx: number,
    currentTick: number,
    isSelected: boolean,
    layers: LayerVisibility,
    isTurbo: boolean,
    worldW: number,
    worldH: number,
    isToroidal: boolean,
  ): void {
    const scale = t.scale;
    const sx = t.originX + (wx + ox) * scale;
    const sy = t.originY + (wy + oy) * scale;
    const idx = this.glyphCount++;
    this.ensureGlyphCap(this.glyphCount);
    this.glyphX[idx] = sx;
    this.glyphY[idx] = sy;
    this.glyphR[idx] = r;
    this.glyphAng[idx] = rAngle;
    this.glyphDiet[idx] = dietCode;
    this.glyphBucketNext[idx] = this.glyphBucketHead[bucketIdx];
    this.glyphBucketHead[bucketIdx] = idx;

    if (!isTurbo && currentTick - c.lastAttackTick <= 7) {
      const dxStrike = toroidalDelta(wx, c.lastTargetX, worldW, isToroidal);
      const dyStrike = toroidalDelta(wy, c.lastTargetY, worldH, isToroidal);
      if (dxStrike * dxStrike + dyStrike * dyStrike < 100) {
        const tx = sx + dxStrike * scale;
        const ty = sy + dyStrike * scale;
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.90)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }
    }
    if (layers.signals && c.activeSignal !== 0 && !isTurbo) {
      const pulse = 1 + 0.12 * Math.sin(currentTick * 0.28 + c.id);
      const auraR = Math.max(8, (c.effectiveRadius() + 2.2) * scale * pulse);
      ctx.strokeStyle =
        c.activeSignal > 0
          ? `rgba(46, 230, 166, ${0.26 + c.signalStrength * 0.28})`
          : `rgba(255, 176, 32, ${0.28 + c.signalStrength * 0.30})`;
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.arc(sx, sy, auraR, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (layers.sensorRays || isSelected) {
      renderVisionCones(ctx, c, rAngle, sx, sy, scale, true);
    }
  }

  private traceOverviewGlyph(ctx: CanvasRenderingContext2D, idx: number): void {
    const sx = this.glyphX[idx];
    const sy = this.glyphY[idx];
    const r = this.glyphR[idx];
    const diet = this.glyphDiet[idx];
    if (diet === 2) {
      const ang = this.glyphAng[idx];
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const rFwd = r * 1.45;
      const rBack = r * 0.92;
      const rSide = r * 0.72;
      ctx.moveTo(sx + ca * rFwd, sy + sa * rFwd);
      ctx.lineTo(sx - sa * rSide, sy + ca * rSide);
      ctx.lineTo(sx - ca * rBack, sy - sa * rBack);
      ctx.lineTo(sx + sa * rSide, sy - ca * rSide);
      ctx.closePath();
    } else if (diet === 1) {
      const ang = this.glyphAng[idx];
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const rFwd = r * 1.25;
      const rBack = r * 0.85;
      ctx.moveTo(sx + ca * rFwd, sy + sa * rFwd);
      ctx.lineTo(sx - ca * rBack - sa * rBack, sy - sa * rBack + ca * rBack);
      ctx.lineTo(sx - ca * rBack + sa * rBack, sy - sa * rBack - ca * rBack);
      ctx.closePath();
    } else {
      const rad = r * 0.92;
      ctx.moveTo(sx + rad, sy);
      ctx.arc(sx, sy, rad, 0, Math.PI * 2);
    }
  }

  renderBatched(
    ctx: CanvasRenderingContext2D,
    t: WorldScreenTransform,
    visible: readonly Creature[],
    visiblePoseX: readonly number[],
    visiblePoseY: readonly number[],
    visiblePoseAngle: readonly number[],
    paletteCache: Array<CachedPalette | null>,
    atlas: GlowSpriteAtlas,
    currentTick: number,
    layers: LayerVisibility,
    selectedCreatureId: number | null,
    isScientific: boolean,
    isTurbo: boolean,
    worldW: number,
    worldH: number,
    isToroidal: boolean,
    daylight = 1,
  ): void {
    const scale = t.scale;
    this.ensureGlyphCap(Math.max(16, Math.ceil(visible.length * 1.35)));
    const hitBucket = HUE_BUCKETS * ENERGY_BUCKETS;
    this.glyphBucketHead.fill(-1);
    const bPal = this.glyphBucketPal;
    this.glyphCount = 0;

    for (let i = 0; i < visible.length; i++) {
      const c = visible[i];
      const wx = visiblePoseX[i];
      const wy = visiblePoseY[i];
      const rAngle = visiblePoseAngle[i];
      const safeE = Number.isFinite(c.energy) ? c.energy : 0;
      const rawMaxE = c.effectiveMaxEnergy();
      const safeMaxE = Number.isFinite(rawMaxE) && rawMaxE > 1 ? rawMaxE : 1;
      const eFrac = Math.max(0, Math.min(1, safeE / safeMaxE));
      const effectiveVisualE =
        (c.starving ? Math.min(0.14, eFrac * 0.5) : eFrac) * (c.dormant ? 0.55 : 1);
      const isSelected = c.id === selectedCreatureId;
      const isHit = currentTick - c.lastHitTick <= 5;

      const safeHue = Number.isFinite(c.genome.hue) ? c.genome.hue : 0;
      const normHue = ((safeHue % 360) + 360) % 360;
      const hBucket = Math.round((normHue / 360) * HUE_BUCKETS) % HUE_BUCKETS;
      const eBucket = Math.min(ENERGY_BUCKETS - 1, Math.max(0, Math.floor(effectiveVisualE * ENERGY_BUCKETS)));
      const bucketIdx = isHit ? hitBucket : hBucket * ENERGY_BUCKETS + eBucket;
      if (!isHit && bPal[bucketIdx] === null) {
        bPal[bucketIdx] = getCachedPalette(paletteCache, c.genome.hue, effectiveVisualE);
      }

      const r = Math.max(2.0, Math.min(4.8, c.traits.boundingRadius * scale * 1.55));
      const dietCode = c.traits.dietKind === 'carnivore' ? 2 : c.traits.dietKind === 'omnivore' ? 1 : 0;
      const marginW = c.traits.boundingRadius * 2.8 + 1.2;
      const shiftX = toroidalAxisShift(wx, marginW, worldW, isToroidal);
      const shiftY = toroidalAxisShift(wy, marginW, worldH, isToroidal);

      this.pushOverviewGlyph(ctx, t, c, wx, wy, rAngle, 0, 0, r, dietCode, bucketIdx, currentTick, isSelected, layers, isTurbo, worldW, worldH, isToroidal);
      if (shiftX !== 0) {
        this.pushOverviewGlyph(ctx, t, c, wx, wy, rAngle, shiftX, 0, r, dietCode, bucketIdx, currentTick, isSelected, layers, isTurbo, worldW, worldH, isToroidal);
      }
      if (shiftY !== 0) {
        this.pushOverviewGlyph(ctx, t, c, wx, wy, rAngle, 0, shiftY, r, dietCode, bucketIdx, currentTick, isSelected, layers, isTurbo, worldW, worldH, isToroidal);
      }
      if (shiftX !== 0 && shiftY !== 0) {
        this.pushOverviewGlyph(ctx, t, c, wx, wy, rAngle, shiftX, shiftY, r, dietCode, bucketIdx, currentTick, isSelected, layers, isTurbo, worldW, worldH, isToroidal);
      }
    }

    if (!isTurbo && daylight < 0.45) {
      let bioStamps = 0;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < visible.length && bioStamps < 120; i++) {
        const c = visible[i];
        if (c.dormant || c.genome.bioluminescence <= 0.45) continue;
        const wx = visiblePoseX[i];
        const wy = visiblePoseY[i];
        const alpha = Math.min(0.75, (0.45 - daylight) * c.genome.bioluminescence * 0.85);
        const r = Math.max(2.0, Math.min(4.8, c.traits.boundingRadius * scale * 1.55));
        const glowSize = Math.max(8, r * 3.8);
        const sprite = atlas.getHueSprite(c.genome.hue);
        const marginW = c.traits.boundingRadius * 2.8 + 1.2;
        const shiftX = toroidalAxisShift(wx, marginW, worldW, isToroidal);
        const shiftY = toroidalAxisShift(wy, marginW, worldH, isToroidal);
        atlas.drawGlow(ctx, sprite, t.originX + wx * scale, t.originY + wy * scale, glowSize, alpha);
        if (shiftX !== 0) {
          atlas.drawGlow(ctx, sprite, t.originX + (wx + shiftX) * scale, t.originY + wy * scale, glowSize, alpha);
        }
        if (shiftY !== 0) {
          atlas.drawGlow(ctx, sprite, t.originX + wx * scale, t.originY + (wy + shiftY) * scale, glowSize, alpha);
        }
        if (shiftX !== 0 && shiftY !== 0) {
          atlas.drawGlow(ctx, sprite, t.originX + (wx + shiftX) * scale, t.originY + (wy + shiftY) * scale, glowSize, alpha);
        }
        bioStamps += 1;
      }
      ctx.restore();
    }

    const bHead = this.glyphBucketHead;
    const bNext = this.glyphBucketNext;
    const drawOutline = scale >= 0.7;
    if (drawOutline) {
      ctx.strokeStyle = 'rgba(5, 8, 17, 0.85)';
      ctx.lineWidth = 0.85;
    }

    for (let b = 0; b <= hitBucket; b++) {
      const head = bHead[b];
      if (head === -1) continue;
      if (b === hitBucket) {
        ctx.fillStyle = 'hsl(350, 92%, 72%)';
      } else {
        const pal = bPal[b]!;
        ctx.fillStyle = isScientific ? pal.lod0Sci : pal.lod0Fill;
      }
      ctx.beginPath();
      let cur = head;
      while (cur !== -1) {
        this.traceOverviewGlyph(ctx, cur);
        cur = bNext[cur];
      }
      ctx.fill();
      if (b === hitBucket) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 0.9;
        ctx.stroke();
        if (drawOutline) {
          ctx.strokeStyle = 'rgba(5, 8, 17, 0.85)';
          ctx.lineWidth = 0.85;
        }
      } else if (drawOutline) {
        ctx.stroke();
      }
    }

    if (!isTurbo) {
      let anyMig = false;
      ctx.beginPath();
      for (let i = 0; i < visible.length; i++) {
        const c = visible[i];
        if (c.migrationTimer <= 0) continue;
        const wx = visiblePoseX[i];
        const wy = visiblePoseY[i];
        const wakeAng = visiblePoseAngle[i] + Math.PI;
        const dx = Math.cos(wakeAng) * 5.2;
        const dy = Math.sin(wakeAng) * 5.2;
        const sx = t.originX + wx * scale;
        const sy = t.originY + wy * scale;
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + dx, sy + dy);
        if (isToroidal) {
          const marginW = c.traits.boundingRadius * 2.8 + 1.2;
          const shiftX = toroidalAxisShift(wx, marginW, worldW, true);
          const shiftY = toroidalAxisShift(wy, marginW, worldH, true);
          if (shiftX !== 0) {
            const gsx = t.originX + (wx + shiftX) * scale;
            ctx.moveTo(gsx, sy);
            ctx.lineTo(gsx + dx, sy + dy);
          }
          if (shiftY !== 0) {
            const gsy = t.originY + (wy + shiftY) * scale;
            ctx.moveTo(sx, gsy);
            ctx.lineTo(sx + dx, gsy + dy);
          }
          if (shiftX !== 0 && shiftY !== 0) {
            const gsx = t.originX + (wx + shiftX) * scale;
            const gsy = t.originY + (wy + shiftY) * scale;
            ctx.moveTo(gsx, gsy);
            ctx.lineTo(gsx + dx, gsy + dy);
          }
        }
        anyMig = true;
      }
      if (anyMig) {
        ctx.strokeStyle = 'rgba(255, 230, 0, 0.50)';
        ctx.lineWidth = 1.0;
        ctx.stroke();
      }
    }
  }

  dispose(): void {
    this.glyphBucketHead.fill(-1);
    this.glyphBucketPal.fill(null);
    this.glyphCount = 0;
  }
}
