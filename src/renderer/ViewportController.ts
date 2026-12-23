export interface WorldScreenTransform {
  originX: number;
  originY: number;
  scale: number;
  worldWidthPx: number;
  worldHeightPx: number;
}

export interface VisibleWorldBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Manages damped camera pan, zoom, and exact pixel-aligned screen <-> world coordinate mapping.
 */
export class ViewportController {
  worldWidth: number;
  worldHeight: number;
  viewWidth = 800;
  viewHeight = 600;
  panX = 0;
  panY = 0;
  zoom = 1;

  targetPanX = 0;
  targetPanY = 0;
  targetZoom = 1;

  readonly minZoom = 0.65;
  maxZoom = 14.0;
  private fitMargin = 0.94;

  private tmpTransform: WorldScreenTransform = {
    originX: 0,
    originY: 0,
    scale: 1,
    worldWidthPx: 1,
    worldHeightPx: 1,
  };

  constructor(worldWidth: number, worldHeight: number) {
    this.worldWidth = Math.max(1, Number.isFinite(worldWidth) ? worldWidth : 1);
    this.worldHeight = Math.max(1, Number.isFinite(worldHeight) ? worldHeight : 1);
    this.maxZoom = this.computeMaxZoom(this.worldWidth, this.worldHeight);
  }

  private computeMaxZoom(worldWidth: number, worldHeight: number): number {
    const scale = Math.max(1, Math.max(worldWidth / 320, worldHeight / 200));
    return Math.min(120.0, 14.0 * scale);
  }

  private clampPanFor(panX: number, panY: number, zoom: number): { panX: number; panY: number } {
    const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    const safePanX = Number.isFinite(panX) ? panX : 0;
    const safePanY = Number.isFinite(panY) ? panY : 0;
    const scale = this.getBaseScale() * safeZoom;
    const worldW = this.worldWidth * scale;
    const worldH = this.worldHeight * scale;
    const maxPanX = Math.max(this.viewWidth * 0.32, worldW * 0.5 + this.viewWidth * 0.12);
    const maxPanY = Math.max(this.viewHeight * 0.32, worldH * 0.5 + this.viewHeight * 0.12);
    return {
      panX: Math.min(maxPanX, Math.max(-maxPanX, safePanX)),
      panY: Math.min(maxPanY, Math.max(-maxPanY, safePanY)),
    };
  }

  setWorldSize(worldWidth: number, worldHeight: number): void {
    this.worldWidth = Math.max(1, Number.isFinite(worldWidth) ? worldWidth : 1);
    this.worldHeight = Math.max(1, Number.isFinite(worldHeight) ? worldHeight : 1);
    this.maxZoom = this.computeMaxZoom(this.worldWidth, this.worldHeight);
    this.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, this.zoom));
    this.targetZoom = Math.min(this.maxZoom, Math.max(this.minZoom, this.targetZoom));
    const clampedCurr = this.clampPanFor(this.panX, this.panY, this.zoom);
    const clampedTarget = this.clampPanFor(this.targetPanX, this.targetPanY, this.targetZoom);
    this.panX = clampedCurr.panX;
    this.panY = clampedCurr.panY;
    this.targetPanX = clampedTarget.panX;
    this.targetPanY = clampedTarget.panY;
  }

  setViewportSize(viewWidth: number, viewHeight: number): void {
    const nextW = Math.max(1, Number.isFinite(viewWidth) ? viewWidth : 1);
    const nextH = Math.max(1, Number.isFinite(viewHeight) ? viewHeight : 1);
    const prevBaseScale = this.getBaseScale();
    this.viewWidth = nextW;
    this.viewHeight = nextH;
    const nextBaseScale = this.getBaseScale();
    const scaleRatio = prevBaseScale > 1e-6 ? nextBaseScale / prevBaseScale : 1;
    // Scale pixel pan offsets by base-scale change so screen-center world coords stay locked
    const scaledCurX = this.panX * scaleRatio;
    const scaledCurY = this.panY * scaleRatio;
    const scaledTgtX = this.targetPanX * scaleRatio;
    const scaledTgtY = this.targetPanY * scaleRatio;
    const clampedCurr = this.clampPanFor(scaledCurX, scaledCurY, this.zoom);
    const clampedTarget = this.clampPanFor(scaledTgtX, scaledTgtY, this.targetZoom);
    this.panX = clampedCurr.panX;
    this.panY = clampedCurr.panY;
    this.targetPanX = clampedTarget.panX;
    this.targetPanY = clampedTarget.panY;
  }

  setFitMargin(margin: number): void {
    if (!Number.isFinite(margin)) return;
    const clampedMargin = Math.min(1.0, Math.max(0.8, margin));
    if (Math.abs(clampedMargin - this.fitMargin) < 1e-6) return;
    const prevBaseScale = this.getBaseScale();
    this.fitMargin = clampedMargin;
    const nextBaseScale = this.getBaseScale();
    const scaleRatio = prevBaseScale > 1e-6 ? nextBaseScale / prevBaseScale : 1;
    const clampedCurr = this.clampPanFor(this.panX * scaleRatio, this.panY * scaleRatio, this.zoom);
    const clampedTarget = this.clampPanFor(
      this.targetPanX * scaleRatio,
      this.targetPanY * scaleRatio,
      this.targetZoom,
    );
    this.panX = clampedCurr.panX;
    this.panY = clampedCurr.panY;
    this.targetPanX = clampedTarget.panX;
    this.targetPanY = clampedTarget.panY;
  }

  private getBaseScale(): number {
    const scaleX = (this.viewWidth * this.fitMargin) / this.worldWidth;
    const scaleY = (this.viewHeight * this.fitMargin) / this.worldHeight;
    return Math.max(0.02, Math.min(scaleX, scaleY));
  }

  private getTransformFor(
    zoom: number,
    panX: number,
    panY: number,
    out?: WorldScreenTransform,
  ): WorldScreenTransform {
    const scale = this.getBaseScale() * zoom;
    const worldWidthPx = this.worldWidth * scale;
    const worldHeightPx = this.worldHeight * scale;
    const originX = (this.viewWidth - worldWidthPx) * 0.5 + panX;
    const originY = (this.viewHeight - worldHeightPx) * 0.5 + panY;
    if (out) {
      out.originX = originX;
      out.originY = originY;
      out.scale = scale;
      out.worldWidthPx = worldWidthPx;
      out.worldHeightPx = worldHeightPx;
      return out;
    }
    return { originX, originY, scale, worldWidthPx, worldHeightPx };
  }

  getTransform(out?: WorldScreenTransform): WorldScreenTransform {
    return this.getTransformFor(this.zoom, this.panX, this.panY, out);
  }

  getVisibleWorldBounds(marginWorld = 0, out?: VisibleWorldBounds): VisibleWorldBounds {
    const t = this.getTransformFor(this.zoom, this.panX, this.panY, this.tmpTransform);
    const minX = (0 - t.originX) / t.scale - marginWorld;
    const minY = (0 - t.originY) / t.scale - marginWorld;
    const maxX = (this.viewWidth - t.originX) / t.scale + marginWorld;
    const maxY = (this.viewHeight - t.originY) / t.scale + marginWorld;
    if (out) {
      out.minX = minX;
      out.minY = minY;
      out.maxX = maxX;
      out.maxY = maxY;
      return out;
    }
    return { minX, minY, maxX, maxY };
  }

  screenToWorld(localX: number, localY: number): { x: number; y: number } {
    const t = this.getTransformFor(this.zoom, this.panX, this.panY, this.tmpTransform);
    return {
      x: (localX - t.originX) / t.scale,
      y: (localY - t.originY) / t.scale,
    };
  }

  worldToScreen(worldX: number, worldY: number): { x: number; y: number } {
    const t = this.getTransformFor(this.zoom, this.panX, this.panY, this.tmpTransform);
    return {
      x: t.originX + worldX * t.scale,
      y: t.originY + worldY * t.scale,
    };
  }

  panBy(dxCss: number, dyCss: number): void {
    if (!Number.isFinite(dxCss) || !Number.isFinite(dyCss)) return;
    const curClamped = this.clampPanFor(this.panX + dxCss, this.panY + dyCss, this.zoom);
    const tgtClamped = this.clampPanFor(this.targetPanX + dxCss, this.targetPanY + dyCss, this.targetZoom);
    this.panX = curClamped.panX;
    this.panY = curClamped.panY;
    this.targetPanX = tgtClamped.panX;
    this.targetPanY = tgtClamped.panY;
  }

  zoomAt(factor: number, localX: number, localY: number, immediate = false): void {
    if (
      !Number.isFinite(factor) ||
      factor <= 0 ||
      !Number.isFinite(localX) ||
      !Number.isFinite(localY)
    ) {
      return;
    }
    const tTarget = this.getTransformFor(this.targetZoom, this.targetPanX, this.targetPanY);
    const anchorWorldX = (localX - tTarget.originX) / tTarget.scale;
    const anchorWorldY = (localY - tTarget.originY) / tTarget.scale;

    const nextZoom = Math.min(this.maxZoom, Math.max(this.minZoom, this.targetZoom * factor));
    const baseScale = this.getBaseScale();
    const newScale = baseScale * nextZoom;
    const newWorldW = this.worldWidth * newScale;
    const newWorldH = this.worldHeight * newScale;
    const targetOriginX = localX - anchorWorldX * newScale;
    const targetOriginY = localY - anchorWorldY * newScale;

    this.targetZoom = nextZoom;
    const clamped = this.clampPanFor(
      targetOriginX - (this.viewWidth - newWorldW) * 0.5,
      targetOriginY - (this.viewHeight - newWorldH) * 0.5,
      nextZoom
    );
    this.targetPanX = clamped.panX;
    this.targetPanY = clamped.panY;

    if (immediate) {
      this.zoom = this.targetZoom;
      this.panX = this.targetPanX;
      this.panY = this.targetPanY;
    }
  }

  setZoomLevel(zoom: number, localX?: number, localY?: number, immediate = false): void {
    if (!Number.isFinite(zoom)) return;
    const clamped = Math.min(this.maxZoom, Math.max(this.minZoom, zoom));
    const factor = clamped / Math.max(1e-6, this.targetZoom);
    const cx = localX ?? this.viewWidth * 0.5;
    const cy = localY ?? this.viewHeight * 0.5;
    this.zoomAt(factor, cx, cy, immediate);
  }

  resetView(immediate = false): void {
    this.targetZoom = 1;
    this.targetPanX = 0;
    this.targetPanY = 0;
    if (immediate) {
      this.zoom = 1;
      this.panX = 0;
      this.panY = 0;
    }
  }

  centerOn(worldX: number, worldY: number, immediate = false): void {
    if (!Number.isFinite(worldX) || !Number.isFinite(worldY)) return;
    const scale = this.getBaseScale() * this.targetZoom;
    const clamped = this.clampPanFor(
      (this.worldWidth * 0.5 - worldX) * scale,
      (this.worldHeight * 0.5 - worldY) * scale,
      this.targetZoom
    );
    this.targetPanX = clamped.panX;
    this.targetPanY = clamped.panY;
    if (immediate) {
      this.panX = this.targetPanX;
      this.panY = this.targetPanY;
    }
  }

  update(dtSec: number): boolean {
    if (!Number.isFinite(dtSec)) return false;
    const dt = Math.min(0.1, Math.max(0, dtSec));
    if (dt <= 0) return false;

    const dz = this.targetZoom - this.zoom;
    const dpx = this.targetPanX - this.panX;
    const dpy = this.targetPanY - this.panY;

    if (Math.abs(dz) < 1e-4 && Math.abs(dpx) < 0.05 && Math.abs(dpy) < 0.05) {
      const snapped = dz !== 0 || dpx !== 0 || dpy !== 0;
      this.zoom = this.targetZoom;
      this.panX = this.targetPanX;
      this.panY = this.targetPanY;
      return snapped;
    }

    const alpha = 1 - Math.exp(-14 * dt);
    this.zoom += dz * alpha;
    const clamped = this.clampPanFor(this.panX + dpx * alpha, this.panY + dpy * alpha, this.zoom);
    this.panX = clamped.panX;
    this.panY = clamped.panY;
    return true;
  }
}
