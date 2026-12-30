import type { Creature } from '../engine/Creature.ts';
import { type SpatialHash, toroidalDelta } from '../engine/SpatialHash.ts';
import type {
  BoundaryMode,
  CircadianPhase,
  DisturbanceState,
  RigidObject,
  SeasonKind,
} from '../engine/types.ts';
import type { WorldGrid } from '../engine/WorldGrid.ts';
import { GlowSpriteAtlas } from './GlowSpriteAtlas.ts';
import {
  createMorphologyDrawContext,
  renderLod0Body,
  renderMorphologyCreature,
} from './morphology/index.ts';
import { OverviewGlyphBuffer } from './OverviewGlyphRenderer.ts';
import {
  BRUSH_COLORS,
  type CachedPalette,
  createPaletteCache,
  DASH_6_4,
  getCachedPalette,
} from './PaletteCache.ts';
import {
  renderScientificAnnotations,
  renderVisionCones,
} from './ScientificAnnotations.ts';
import type { CreatureSpine } from './SpinePool.ts';
import { isWorldVisible, toroidalAxisShift } from './ToroidalViewportUtils.ts';
import type { BrushState, LayerVisibility, LodLevel, VisualPreset } from './types.ts';
import type {
  ViewportController,
  VisibleWorldBounds,
  WorldScreenTransform,
} from './ViewportController.ts';
import {
  interpolateAngleShortest,
  interpolateCreatureX,
  interpolateCreatureY,
  type VisualStateTracker,
} from './VisualStateTracker.ts';
import {
  drawBrushCursorAt,
  drawSelectionReticle,
  type PointerWorldCursor,
  renderDisturbanceZone,
  renderDormantRings,
  renderFlowVectors,
  renderGravidRings,
  renderKinshipArcs,
  renderParasiteTethers,
  renderPathogenRings,
  renderRigidObjects,
  renderSelectedOrganismCues,
} from './WorldOverlays.ts';

export type { PointerWorldCursor };

export interface OverlayRenderStats {
  lod: LodLevel;
  visibleCreatures: number;
}

export interface OverlayCycleMeta {
  seasonPhase: number;
  daylight: number;
  circadianProgress: number;
  badgeLeftOffsetPx?: number;
  badgeRightOffsetPx?: number;
  glassMode?: boolean;
}

/**
 * Renders procedural Bioluminescent Microscopy overlays with Frustum Culling,
 * quantized color caching, smooth pose interpolation, 3-tier dynamic LOD,
 * 20 distinct procedural body plans, seamless toroidal edge wrapping, and zero per-frame blur filters.
 */
export class OverlayRenderer {
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly atlas = new GlowSpriteAtlas();
  private readonly paletteCache: Array<CachedPalette | null> = createPaletteCache();
  private readonly morphologyCtx = createMorphologyDrawContext();
  private readonly overviewGlyphs = new OverviewGlyphBuffer();
  private lastBadgeText = '';
  private lastBadgeWidth = 0;

  // Reusable scratch buffers (zero GC allocation during rendering)
  private readonly visibleBuffer: Creature[] = [];
  private readonly visiblePoseX: number[] = [];
  private readonly visiblePoseY: number[] = [];
  private readonly visiblePoseAngle: number[] = [];
  private readonly cullIdxBuf: number[] = [];
  private readonly placedLabelBoxes: number[] = [];
  private readonly flowTmp = { x: 0, y: 0 };
  private readonly transformScratch: WorldScreenTransform = {
    originX: 0,
    originY: 0,
    scale: 1,
    worldWidthPx: 1,
    worldHeightPx: 1,
  };
  private readonly boundsScratch: VisibleWorldBounds = {
    minX: 0,
    minY: 0,
    maxX: 0,
    maxY: 0,
  };

  constructor(canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d');
  }

  static computeLod(scale: number, preset: VisualPreset): LodLevel {
    if (preset === 'turbo') return 0;
    if (scale < 5.5) return 0;
    if (scale < 14.5) return 1;
    return 2;
  }

  render(
    viewport: ViewportController,
    _boundary: BoundaryMode,
    creatures: readonly Creature[],
    rigidObjects: readonly RigidObject[],
    currentTick: number,
    layers: LayerVisibility,
    cursor: PointerWorldCursor,
    brush: BrushState,
    dpr: number,
    selectedCreatureId: number | null = null,
    preset: VisualPreset = 'cinematic',
    tracker: VisualStateTracker | null = null,
    nowSec = 0,
    renderAlpha = 1,
    season: SeasonKind = 'spring',
    spatialHash?: SpatialHash,
    circadianPhase?: CircadianPhase,
    disturbance?: DisturbanceState,
    grid?: WorldGrid,
    cycleMeta?: OverlayCycleMeta,
  ): OverlayRenderStats {
    const ctx = this.ctx;
    const t = viewport.getTransform(this.transformScratch);
    const scale = t.scale;
    const lod = OverlayRenderer.computeLod(scale, preset);

    if (!ctx) {
      return { lod, visibleCreatures: 0 };
    }

    const widthCss = viewport.viewWidth;
    const heightCss = viewport.viewHeight;
    if (
      !Number.isFinite(scale) ||
      scale <= 0 ||
      !Number.isFinite(widthCss) ||
      widthCss <= 0 ||
      !Number.isFinite(heightCss) ||
      heightCss <= 0
    ) {
      return { lod, visibleCreatures: 0 };
    }
    const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
    const safeNowSec = Number.isFinite(nowSec) ? nowSec : 0;
    ctx.save();
    ctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);
    ctx.clearRect(0, 0, widthCss, heightCss);

    const bounds = viewport.getVisibleWorldBounds(6.0, this.boundsScratch);
    const alpha = Number.isFinite(renderAlpha) ? Math.min(1, Math.max(0, renderAlpha)) : 1;
    const isToroidal = true;
    const worldW = viewport.worldWidth;
    const worldH = viewport.worldHeight;

    // 1. Arena frame
    ctx.save();
    ctx.strokeStyle = 'rgba(46, 230, 166, 0.34)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash(DASH_6_4);
    ctx.strokeRect(t.originX, t.originY, t.worldWidthPx, t.worldHeightPx);
    ctx.restore();

    // 2. World dimensions & season badge (clamp inside canvas edges when zoomed/panned)
    ctx.save();
    ctx.font = "500 11px 'Space Mono', 'Cascadia Mono', Consolas, monospace";
    const boundaryLabel = 'Toroidal Boundary';
    const phaseTag = circadianPhase ? ` • ${circadianPhase.toUpperCase()}` : '';
    const distTag =
      disturbance && disturbance.kind !== 'none' && disturbance.intensity > 0.02
        ? ` • !${disturbance.kind.replace('_', ' ').toUpperCase()}`
        : '';
    const badgeText = cycleMeta?.glassMode
      ? `${season.toUpperCase()}${phaseTag}${distTag}`
      : `${worldW}×${worldH} • ${boundaryLabel} • ${season.toUpperCase()}${phaseTag}${distTag}`;
    if (badgeText !== this.lastBadgeText) {
      this.lastBadgeText = badgeText;
      this.lastBadgeWidth = ctx.measureText(badgeText).width;
    }
    const textW = this.lastBadgeWidth;
    const minBadgeX = Math.max(8, cycleMeta?.badgeLeftOffsetPx ?? 8);
    const rightReserve = Math.max(12, cycleMeta?.badgeRightOffsetPx ?? 12);
    const availW = widthCss - minBadgeX - rightReserve;
    if (availW >= textW) {
      const maxBadgeX = widthCss - rightReserve - textW;
      const insideTop = t.originY < 24 || minBadgeX > 8;
      const labelX = Math.max(minBadgeX, Math.min(maxBadgeX, t.originX + 6));
      const labelY = insideTop ? 16 : t.originY - 10;
      if (insideTop) {
        ctx.fillStyle = 'rgba(5, 8, 17, 0.76)';
        ctx.fillRect(labelX - 4, labelY - 11, textW + 8, cycleMeta ? 20 : 15);
      }
      ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
      ctx.fillText(badgeText, labelX, labelY);
      if (cycleMeta) {
        const barY = labelY + 4;
        const barW = Math.min(Math.max(120, textW), 210);
        const halfW = Math.floor((barW - 4) * 0.5);
        const sProg = Math.min(1, Math.max(0, Number.isFinite(cycleMeta.seasonPhase) ? cycleMeta.seasonPhase : 0));
        const cProg = Math.min(1, Math.max(0, Number.isFinite(cycleMeta.circadianProgress) ? cycleMeta.circadianProgress : 0));
        const dLight = Math.min(1, Math.max(0, Number.isFinite(cycleMeta.daylight) ? cycleMeta.daylight : 1));
        ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
        ctx.fillRect(labelX, barY, halfW, 3);
        ctx.fillRect(labelX + halfW + 4, barY, halfW, 3);
        ctx.fillStyle = '#34d399';
        ctx.fillRect(labelX, barY, Math.max(1, Math.round(halfW * sProg)), 3);
        ctx.fillStyle = dLight >= 0.45 ? '#FFE600' : '#60a5fa';
        ctx.fillRect(labelX + halfW + 4, barY, Math.max(1, Math.round(halfW * cProg)), 3);
        if (disturbance && disturbance.kind !== 'none' && disturbance.intensity > 0.02) {
          const shockX = labelX + halfW * 2 + 8;
          const shockW = 32;
          if (shockX + shockW <= widthCss - rightReserve) {
            const sInt = Math.min(1, Math.max(0, disturbance.intensity));
            ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
            ctx.fillRect(shockX, barY, shockW, 3);
            ctx.fillStyle = '#FF2E93';
            ctx.fillRect(shockX, barY, Math.max(1, Math.round(shockW * sInt)), 3);
          }
        }
      }
    }
    ctx.restore();

    // Clip interior world layers to the simulation expanse so edge-wrapped ghosts remain seamless
    ctx.save();
    ctx.beginPath();
    ctx.rect(t.originX, t.originY, t.worldWidthPx, t.worldHeightPx);
    ctx.clip();

    // 2b. Subtle terrain current chevrons (zoomed-in views only) & localized disturbance ring
    if (grid && layers.terrain && scale >= 2.2) {
      renderFlowVectors(ctx, t, bounds, grid, worldW, worldH, preset === 'scientific', this.flowTmp);
    }
    if (disturbance && disturbance.kind !== 'none' && disturbance.intensity > 0.04 && (disturbance.radius ?? 0) > 0) {
      renderDisturbanceZone(ctx, t, disturbance, worldW, worldH, isToroidal, widthCss, heightCss);
    }

    // 3. Pushable 2D RigidObjects (beveled slate + push edge glow)
    if (layers.objects && rigidObjects.length > 0) {
      renderRigidObjects(
        ctx,
        t,
        bounds,
        rigidObjects,
        preset,
        tracker,
        this.atlas,
        alpha,
        worldW,
        worldH,
        isToroidal,
      );
    }

    // 4. Pooled Particles & Ripples (under organisms)
    if (layers.particles && tracker && preset !== 'turbo') {
      tracker.particles.render(ctx, t, bounds, this.atlas, preset, worldW, worldH, isToroidal);
    }

    // 5. Frustum-cull creatures (including toroidal seam wraps) and cache smoothly interpolated poses
    this.visibleBuffer.length = 0;
    this.visiblePoseX.length = 0;
    this.visiblePoseY.length = 0;
    this.visiblePoseAngle.length = 0;

    let selectedIndex = -1;
    const visibleArea = Math.max(0, (bounds.maxX - bounds.minX) * (bounds.maxY - bounds.minY));
    const useSpatialQuery =
      spatialHash !== undefined && scale >= 1.35 && visibleArea < worldW * worldH * 0.45;
    const candCount = useSpatialQuery
      ? spatialHash.queryRect(
          bounds.minX - 18,
          bounds.minY - 18,
          bounds.maxX + 18,
          bounds.maxY + 18,
          this.cullIdxBuf,
          _boundary,
        )
      : creatures.length;

    for (let i = 0; i < candCount; i++) {
      const ci = useSpatialQuery ? this.cullIdxBuf[i] : i;
      if (ci < 0 || ci >= creatures.length) continue;
      const c = creatures[ci];
      const rx = interpolateCreatureX(c, alpha, worldW, isToroidal);
      const ry = interpolateCreatureY(c, alpha, worldH, isToroidal);
      const margin = c.traits.boundingRadius * 3.0 + 1.2;

      const isSel = c.id === selectedCreatureId;
      let inView =
        rx + margin >= bounds.minX &&
        rx - margin <= bounds.maxX &&
        ry + margin >= bounds.minY &&
        ry - margin <= bounds.maxY;
      if (!inView && isToroidal) {
        const gx = rx < margin ? rx + worldW : rx > worldW - margin ? rx - worldW : rx;
        const gy = ry < margin ? ry + worldH : ry > worldH - margin ? ry - worldH : ry;
        inView =
          (gx !== rx &&
            gx + margin >= bounds.minX &&
            gx - margin <= bounds.maxX &&
            ry + margin >= bounds.minY &&
            ry - margin <= bounds.maxY) ||
          (gy !== ry &&
            rx + margin >= bounds.minX &&
            rx - margin <= bounds.maxX &&
            gy + margin >= bounds.minY &&
            gy - margin <= bounds.maxY) ||
          (gx !== rx &&
            gy !== ry &&
            gx + margin >= bounds.minX &&
            gx - margin <= bounds.maxX &&
            gy + margin >= bounds.minY &&
            gy - margin <= bounds.maxY);
      }

      if (inView || isSel) {
        const rAng = interpolateAngleShortest(c.prevAngle, c.angle, alpha);
        if (isSel) selectedIndex = this.visibleBuffer.length;
        this.visibleBuffer.push(c);
        this.visiblePoseX.push(rx);
        this.visiblePoseY.push(ry);
        this.visiblePoseAngle.push(rAng);
      }
    }
    if (useSpatialQuery && selectedCreatureId !== null && selectedIndex < 0) {
      for (let i = 0; i < creatures.length; i++) {
        const c = creatures[i];
        if (c.id !== selectedCreatureId) continue;
        selectedIndex = this.visibleBuffer.length;
        this.visibleBuffer.push(c);
        this.visiblePoseX.push(interpolateCreatureX(c, alpha, worldW, isToroidal));
        this.visiblePoseY.push(interpolateCreatureY(c, alpha, worldH, isToroidal));
        this.visiblePoseAngle.push(interpolateAngleShortest(c.prevAngle, c.angle, alpha));
        break;
      }
    }

    // 6. Kinship / Lineage constellation arcs & spatial memory/pursuit cues for selected organism
    if (selectedIndex >= 0 && preset !== 'turbo' && layers.creatures) {
      renderKinshipArcs(
        ctx,
        t,
        this.visibleBuffer,
        this.visiblePoseX,
        this.visiblePoseY,
        selectedIndex,
        worldW,
        worldH,
        isToroidal,
        this.paletteCache,
      );
      renderSelectedOrganismCues(
        ctx,
        t,
        this.visibleBuffer,
        this.visiblePoseX,
        this.visiblePoseY,
        selectedIndex,
        creatures,
        alpha,
        worldW,
        worldH,
        isToroidal,
      );
    }

    // 7. Bioluminescent Creatures across 20 BodyPlans
    const daylight = cycleMeta?.daylight ?? 1;
    if (layers.creatures && this.visibleBuffer.length > 0) {
      this.renderCreatures(
        ctx,
        t,
        bounds,
        currentTick,
        layers,
        selectedCreatureId,
        lod,
        preset,
        tracker,
        safeNowSec,
        worldW,
        worldH,
        isToroidal,
        daylight,
      );
      if (preset !== 'turbo') {
        renderPathogenRings(
          ctx,
          t,
          this.visibleBuffer,
          this.visiblePoseX,
          this.visiblePoseY,
          scale,
          worldW,
          worldH,
          isToroidal,
        );
        renderDormantRings(
          ctx,
          t,
          this.visibleBuffer,
          this.visiblePoseX,
          this.visiblePoseY,
          scale,
          worldW,
          worldH,
          isToroidal,
        );
        renderGravidRings(
          ctx,
          t,
          this.visibleBuffer,
          this.visiblePoseX,
          this.visiblePoseY,
          scale,
          worldW,
          worldH,
          isToroidal,
        );
        renderParasiteTethers(
          ctx,
          t,
          this.visibleBuffer,
          this.visiblePoseX,
          this.visiblePoseY,
          creatures,
          alpha,
          scale,
          worldW,
          worldH,
          isToroidal,
        );
      }
    }

    // 8. Selected Creature Microscopy Halo & Reticle (mirrored across toroidal seams)
    if (selectedIndex >= 0) {
      const sel = this.visibleBuffer[selectedIndex];
      const swx = this.visiblePoseX[selectedIndex];
      const swy = this.visiblePoseY[selectedIndex];
      const haloR = Math.max(12, sel.effectiveRadius() * scale * 2.15);
      const haloWorldR = Math.max(
        sel.effectiveRadius() * 2.15 + 1.0,
        (haloR + 5) / Math.max(0.25, scale),
      );
      const pulse = preset === 'turbo' ? 1 : 0.93 + 0.07 * Math.sin(safeNowSec * 4.0);
      const shiftX = toroidalAxisShift(swx, haloWorldR, worldW, isToroidal);
      const shiftY = toroidalAxisShift(swy, haloWorldR, worldH, isToroidal);

      drawSelectionReticle(ctx, t, swx, swy, 0, 0, haloR, pulse);
      if (shiftX !== 0) drawSelectionReticle(ctx, t, swx, swy, shiftX, 0, haloR, pulse);
      if (shiftY !== 0) drawSelectionReticle(ctx, t, swx, swy, 0, shiftY, haloR, pulse);
      if (shiftX !== 0 && shiftY !== 0) {
        drawSelectionReticle(ctx, t, swx, swy, shiftX, shiftY, haloR, pulse);
      }
    }

    ctx.restore();

    // 9. Interactive brush cursor (arena-clipped with toroidal seam ghosts)
    if (cursor.active) {
      const color = BRUSH_COLORS[brush.tool] ?? '#38bdf8';
      const brushRadiusPx =
        brush.tool === 'probe'
          ? 12
          : brush.tool === 'spawn_creature' || brush.tool === 'spawn_object'
            ? Math.max(8, scale * 1.15)
            : Math.max(5, brush.radius * scale);
      const brushMarginW = brushRadiusPx / Math.max(1e-3, scale) + 0.5;
      const shiftX = toroidalAxisShift(cursor.worldX, brushMarginW, worldW, isToroidal);
      const shiftY = toroidalAxisShift(cursor.worldY, brushMarginW, worldH, isToroidal);

      ctx.save();
      ctx.beginPath();
      ctx.rect(t.originX, t.originY, t.worldWidthPx, t.worldHeightPx);
      ctx.clip();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;

      drawBrushCursorAt(ctx, t, brush, cursor, color, scale, 0, 0);
      if (shiftX !== 0) drawBrushCursorAt(ctx, t, brush, cursor, color, scale, shiftX, 0);
      if (shiftY !== 0) drawBrushCursorAt(ctx, t, brush, cursor, color, scale, 0, shiftY);
      if (shiftX !== 0 && shiftY !== 0) {
        drawBrushCursorAt(ctx, t, brush, cursor, color, scale, shiftX, shiftY);
      }
      ctx.restore();
    }

    ctx.restore();
    return { lod, visibleCreatures: this.visibleBuffer.length };
  }

  private renderCreatures(
    ctx: CanvasRenderingContext2D,
    t: WorldScreenTransform,
    bounds: VisibleWorldBounds,
    currentTick: number,
    layers: LayerVisibility,
    selectedCreatureId: number | null,
    lod: LodLevel,
    preset: VisualPreset,
    tracker: VisualStateTracker | null,
    nowSec: number,
    worldW: number,
    worldH: number,
    isToroidal: boolean,
    daylight = 1,
  ): void {
    const scale = t.scale;
    const isScientific = preset === 'scientific';
    const isTurbo = preset === 'turbo';
    const useOverviewGlyphs = lod === 0 && scale < 1.35;
    const visible = this.visibleBuffer;

    // Pass A: Additive bioluminescent glow halos via pre-rendered sprites (skip bulk blits at continental overview)
    if (!isTurbo && !useOverviewGlyphs) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < visible.length; i++) {
        const c = visible[i];
        const wx = this.visiblePoseX[i];
        const wy = this.visiblePoseY[i];
        const safeE = Number.isFinite(c.energy) ? c.energy : 0;
        const rawMaxE = c.effectiveMaxEnergy();
        const safeMaxE = Number.isFinite(rawMaxE) && rawMaxE > 1 ? rawMaxE : 1;
        const eFrac = Math.max(0.05, Math.min(1, safeE / safeMaxE));
        const rPx = Math.max(2.5, c.effectiveRadius() * scale);
        const isHit = currentTick - c.lastHitTick <= 5;
        const sprite = isHit
          ? this.atlas.getNamedSprite('hit')
          : this.atlas.getHueSprite(c.genome.hue);
        const baseAlpha = lod === 0 ? 0.25 : isScientific ? 0.16 : 0.30;
        const starveDim = c.starving ? 0.45 : 1.0;
        const stalkDim = c.lastBurst < -0.2 ? 0.72 : 1.0;
        const dormantDim = c.dormant ? 0.45 : 1.0;
        const bioBoost =
          daylight < 0.55 && !c.dormant && c.genome.bioluminescence > 0.35
            ? (0.55 - daylight) * c.genome.bioluminescence * 0.7
            : 0;
        const alpha = Math.min(
          0.92,
          (baseAlpha + eFrac * 0.26) * starveDim * stalkDim * dormantDim +
            bioBoost +
            (isHit ? 0.24 : 0),
        );
        const glowSize = rPx * (lod === 0 ? 2.35 : 2.65) * (1 + bioBoost * 0.45);
        const marginW = c.traits.boundingRadius * 2.8 + 1.0;
        const shiftX = toroidalAxisShift(wx, marginW, worldW, isToroidal);
        const shiftY = toroidalAxisShift(wy, marginW, worldH, isToroidal);

        if (isWorldVisible(bounds, wx, wy, marginW)) {
          this.atlas.drawGlow(ctx, sprite, t.originX + wx * scale, t.originY + wy * scale, glowSize, alpha);
        }
        if (shiftX !== 0 && isWorldVisible(bounds, wx + shiftX, wy, marginW)) {
          this.atlas.drawGlow(ctx, sprite, t.originX + (wx + shiftX) * scale, t.originY + wy * scale, glowSize, alpha);
        }
        if (shiftY !== 0 && isWorldVisible(bounds, wx, wy + shiftY, marginW)) {
          this.atlas.drawGlow(ctx, sprite, t.originX + wx * scale, t.originY + (wy + shiftY) * scale, glowSize, alpha);
        }
        if (shiftX !== 0 && shiftY !== 0 && isWorldVisible(bounds, wx + shiftX, wy + shiftY, marginW)) {
          this.atlas.drawGlow(ctx, sprite, t.originX + (wx + shiftX) * scale, t.originY + (wy + shiftY) * scale, glowSize, alpha);
        }
      }
      ctx.restore();
    }

    this.placedLabelBoxes.length = 0;

    // Pass B: Creature bodies, trait-driven appendages, vision cones, and annotations (plus seam ghosts)
    if (useOverviewGlyphs) {
      this.overviewGlyphs.renderBatched(
        ctx,
        t,
        this.visibleBuffer,
        this.visiblePoseX,
        this.visiblePoseY,
        this.visiblePoseAngle,
        this.paletteCache,
        this.atlas,
        currentTick,
        layers,
        selectedCreatureId,
        isScientific,
        isTurbo,
        worldW,
        worldH,
        isToroidal,
        daylight,
      );
      return;
    }

    for (let i = 0; i < visible.length; i++) {
      const c = visible[i];
      const wx = this.visiblePoseX[i];
      const wy = this.visiblePoseY[i];
      const rAngle = this.visiblePoseAngle[i];
      const safeE = Number.isFinite(c.energy) ? c.energy : 0;
      const rawMaxE = c.effectiveMaxEnergy();
      const safeMaxE = Number.isFinite(rawMaxE) && rawMaxE > 1 ? rawMaxE : 1;
      const eFrac = Math.max(0, Math.min(1, safeE / safeMaxE));
      const effectiveVisualE =
        (c.starving ? Math.min(0.14, eFrac * 0.5) : eFrac) * (c.dormant ? 0.55 : 1);
      const pal = getCachedPalette(this.paletteCache, c.genome.hue, effectiveVisualE);
      const secPal = getCachedPalette(this.paletteCache, c.genome.hue + c.genome.secondaryHueOffset, effectiveVisualE);
      const isSelected = c.id === selectedCreatureId;
      const isHit = currentTick - c.lastHitTick <= 5;
      const marginW = c.traits.boundingRadius * 2.8 + 1.2;
      const shiftX = toroidalAxisShift(wx, marginW, worldW, isToroidal);
      const shiftY = toroidalAxisShift(wy, marginW, worldH, isToroidal);
      const spine = tracker?.spinePool.get(c.id);

      if (isWorldVisible(bounds, wx, wy, marginW)) {
        this.renderCreaturePass(
          ctx, t, c, wx, wy, rAngle, currentTick, layers, isSelected, isHit,
          isScientific, isTurbo, lod, preset, spine, pal, secPal, eFrac,
          nowSec, worldW, worldH, isToroidal, 0, 0,
        );
      }
      if (shiftX !== 0 && isWorldVisible(bounds, wx + shiftX, wy, marginW)) {
        this.renderCreaturePass(
          ctx, t, c, wx, wy, rAngle, currentTick, layers, isSelected, isHit,
          isScientific, isTurbo, lod, preset, spine, pal, secPal, eFrac,
          nowSec, worldW, worldH, isToroidal, shiftX, 0,
        );
      }
      if (shiftY !== 0 && isWorldVisible(bounds, wx, wy + shiftY, marginW)) {
        this.renderCreaturePass(
          ctx, t, c, wx, wy, rAngle, currentTick, layers, isSelected, isHit,
          isScientific, isTurbo, lod, preset, spine, pal, secPal, eFrac,
          nowSec, worldW, worldH, isToroidal, 0, shiftY,
        );
      }
      if (shiftX !== 0 && shiftY !== 0 && isWorldVisible(bounds, wx + shiftX, wy + shiftY, marginW)) {
        this.renderCreaturePass(
          ctx, t, c, wx, wy, rAngle, currentTick, layers, isSelected, isHit,
          isScientific, isTurbo, lod, preset, spine, pal, secPal, eFrac,
          nowSec, worldW, worldH, isToroidal, shiftX, shiftY,
        );
      }
    }
  }

  private renderCreaturePass(
    ctx: CanvasRenderingContext2D,
    t: WorldScreenTransform,
    c: Creature,
    wx: number,
    wy: number,
    rAngle: number,
    currentTick: number,
    layers: LayerVisibility,
    isSelected: boolean,
    isHit: boolean,
    isScientific: boolean,
    isTurbo: boolean,
    lod: LodLevel,
    preset: VisualPreset,
    spine: CreatureSpine | undefined,
    pal: CachedPalette,
    secPal: CachedPalette,
    eFrac: number,
    nowSec: number,
    worldW: number,
    worldH: number,
    isToroidal: boolean,
    ox: number,
    oy: number,
  ): void {
    const scale = t.scale;
    const gwx = wx + ox;
    const gwy = wy + oy;
    const sx = t.originX + gwx * scale;
    const sy = t.originY + gwy * scale;

    if (!isTurbo && currentTick - c.lastAttackTick <= 7) {
      const dxStrike = toroidalDelta(wx, c.lastTargetX, worldW, isToroidal);
      const dyStrike = toroidalDelta(wy, c.lastTargetY, worldH, isToroidal);
      if (dxStrike * dxStrike + dyStrike * dyStrike < 100) {
        const tx = sx + dxStrike * scale;
        const ty = sy + dyStrike * scale;
        ctx.strokeStyle = 'rgba(251, 113, 133, 0.90)';
        ctx.lineWidth = Math.max(1.4, Math.min(3.2, scale * 0.22));
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(tx, ty);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(254, 205, 211, 0.85)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(tx, ty, Math.max(3, scale * 0.55), rAngle - 0.9, rAngle + 0.9);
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
      ctx.lineWidth = Math.max(1, Math.min(2.0, scale * 0.12));
      ctx.beginPath();
      ctx.arc(sx, sy, auraR, 0, Math.PI * 2);
      ctx.stroke();
    }

    const showExplicitRays = layers.sensorRays || isSelected || (isScientific && lod >= 1);
    const showSubtleMicroCones = lod === 2 && preset === 'cinematic' && !showExplicitRays;
    if (showExplicitRays || showSubtleMicroCones) {
      renderVisionCones(ctx, c, rAngle, sx, sy, scale, showExplicitRays);
    }

    if (lod === 0) {
      renderLod0Body(ctx, c, spine, rAngle, sx, sy, scale, pal, secPal, isHit, isScientific);
    } else {
      renderMorphologyCreature(
        ctx,
        this.morphologyCtx,
        t,
        c,
        wx,
        wy,
        sx,
        sy,
        rAngle,
        spine,
        pal,
        secPal,
        eFrac,
        isHit,
        lod,
        preset,
        nowSec,
        ox,
        oy,
      );
    }

    if (isScientific && scale >= 3.5) {
      renderScientificAnnotations(
        ctx,
        c,
        wx,
        wy,
        sx,
        sy,
        scale,
        eFrac,
        lod,
        worldW,
        worldH,
        isToroidal,
        ox === 0 && oy === 0,
        this.placedLabelBoxes,
      );
    }
  }

  dispose(): void {
    this.atlas.dispose();
    this.visibleBuffer.length = 0;
    this.visiblePoseX.length = 0;
    this.visiblePoseY.length = 0;
    this.visiblePoseAngle.length = 0;
    this.cullIdxBuf.length = 0;
    this.placedLabelBoxes.length = 0;
    this.overviewGlyphs.dispose();
    this.lastBadgeText = '';
    this.lastBadgeWidth = 0;
  }
}
