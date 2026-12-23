import type { GlowSpriteAtlas } from './GlowSpriteAtlas.ts';
import type { VisualPreset } from './types.ts';
import type { VisibleWorldBounds, WorldScreenTransform } from './ViewportController.ts';

export const MAX_PARTICLES = 1200;

export const PARTICLE_KIND_DOT = 1;
export const PARTICLE_KIND_RIPPLE = 2;
export const PARTICLE_KIND_NUTRIENT = 3;
export const PARTICLE_KIND_SPARK = 4;

/**
 * Structure-of-Arrays (SoA) object-pooled particle system with hard cap (MAX_PARTICLES)
 * so zero heap allocations occur during simulation playback.
 */
export class ParticleSystem {
  readonly capacity = MAX_PARTICLES;

  readonly kind = new Uint8Array(MAX_PARTICLES);
  readonly x = new Float32Array(MAX_PARTICLES);
  readonly y = new Float32Array(MAX_PARTICLES);
  readonly vx = new Float32Array(MAX_PARTICLES);
  readonly vy = new Float32Array(MAX_PARTICLES);
  readonly age = new Float32Array(MAX_PARTICLES);
  readonly maxAge = new Float32Array(MAX_PARTICLES);
  readonly sizeStart = new Float32Array(MAX_PARTICLES);
  readonly sizeEnd = new Float32Array(MAX_PARTICLES);
  readonly hue = new Float32Array(MAX_PARTICLES);
  readonly alpha = new Float32Array(MAX_PARTICLES);
  readonly drag = new Float32Array(MAX_PARTICLES);

  private activeCount = 0;
  private overwriteCursor = 0;
  private readonly colorCache = new Map<number, string>();

  private getCachedColor(variant: number, hue: number, lPct: number, alpha: number): string {
    const wrappedHue = ((Math.round(hue * 0.5) * 2) % 360 + 360) % 360;
    const hueBin = wrappedHue >> 1;
    const alphaBin = Math.min(20, Math.max(0, Math.round(alpha * 20)));
    const key = ((lPct & 127) << 16) | (variant << 13) | (hueBin << 5) | alphaBin;
    let cached = this.colorCache.get(key);
    if (cached === undefined) {
      const qAlpha = (alphaBin * 0.05).toFixed(2);
      cached =
        variant === 4
          ? `rgba(46, 230, 166, ${qAlpha})`
          : `hsla(${wrappedHue}, ${variant === 1 ? 90 : 92}%, ${lPct}%, ${qAlpha})`;
      this.colorCache.set(key, cached);
    }
    return cached;
  }

  get count(): number {
    return this.activeCount;
  }

  clear(): void {
    this.activeCount = 0;
    this.overwriteCursor = 0;
    this.colorCache.clear();
  }

  private allocSlot(): number {
    if (this.activeCount < this.capacity) {
      return this.activeCount++;
    }
    const slot = this.overwriteCursor;
    this.overwriteCursor = (this.overwriteCursor + 1) % this.capacity;
    return slot;
  }

  private spawn(
    kind: number,
    x: number,
    y: number,
    vx: number,
    vy: number,
    maxAge: number,
    sizeStart: number,
    sizeEnd: number,
    hue: number,
    alpha: number,
    drag: number
  ): void {
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(vx) ||
      !Number.isFinite(vy) ||
      !Number.isFinite(maxAge) ||
      !Number.isFinite(alpha)
    ) {
      return;
    }
    const idx = this.allocSlot();
    this.kind[idx] = kind;
    this.x[idx] = x;
    this.y[idx] = y;
    this.vx[idx] = vx;
    this.vy[idx] = vy;
    this.age[idx] = 0;
    this.maxAge[idx] = Math.max(0.05, maxAge);
    this.sizeStart[idx] = Number.isFinite(sizeStart) ? sizeStart : 0.2;
    this.sizeEnd[idx] = Number.isFinite(sizeEnd) ? sizeEnd : 0.1;
    this.hue[idx] = Number.isFinite(hue) ? hue : 0;
    this.alpha[idx] = alpha;
    this.drag[idx] = Number.isFinite(drag) ? drag : 0;
  }

  emitTrail(x: number, y: number, vx: number, vy: number, hue: number, radius = 0.14): void {
    this.spawn(
      PARTICLE_KIND_DOT,
      x,
      y,
      vx * 0.25,
      vy * 0.25,
      0.34,
      radius,
      radius * 0.2,
      hue,
      0.34,
      2.6
    );
  }

  emitRipple(x: number, y: number, hue: number, maxRadius = 6.2): void {
    this.spawn(
      PARTICLE_KIND_RIPPLE,
      x,
      y,
      0,
      0,
      0.68,
      Math.max(0.4, maxRadius * 0.12),
      maxRadius,
      hue,
      0.56,
      0
    );
  }

  emitSymbiosisRipple(x: number, y: number, radius: number): void {
    this.spawn(
      PARTICLE_KIND_RIPPLE,
      x,
      y,
      0,
      0,
      0.72,
      Math.max(0.35, radius * 0.4),
      Math.max(2.6, radius * 4.2),
      168,
      0.50,
      0
    );
    this.spawn(
      PARTICLE_KIND_RIPPLE,
      x,
      y,
      0,
      0,
      0.52,
      Math.max(0.25, radius * 0.25),
      Math.max(1.8, radius * 2.5),
      188,
      0.42,
      0
    );
  }

  emitDiseaseDeath(x: number, y: number, radius: number, count = 8): void {
    this.spawn(
      PARTICLE_KIND_RIPPLE,
      x,
      y,
      0,
      0,
      0.65,
      Math.max(0.45, radius * 1.2),
      Math.max(2.4, radius * 3.8),
      330,
      0.52,
      0
    );
    const n = Math.max(2, count);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + 0.31 * i;
      const spd = 0.75 + (i % 4) * 0.3;
      this.spawn(
        PARTICLE_KIND_DOT,
        x + Math.cos(a) * radius * 0.3,
        y + Math.sin(a) * radius * 0.3,
        Math.cos(a) * spd,
        Math.sin(a) * spd,
        0.75,
        0.18,
        0.04,
        330,
        0.58,
        4.2
      );
    }
  }

  emitMitosis(x: number, y: number, hue: number, radius: number, count = 10): void {
    this.spawn(
      PARTICLE_KIND_RIPPLE,
      x,
      y,
      0,
      0,
      0.48,
      Math.max(0.35, radius * 0.7),
      Math.max(1.8, radius * 3.4),
      188,
      0.62,
      0
    );

    const n = Math.max(1, count);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (i % 2) * 0.2;
      const spd = 2.0 + ((i * 7) % 5) * 0.45;
      this.spawn(
        PARTICLE_KIND_SPARK,
        x + Math.cos(a) * radius * 0.4,
        y + Math.sin(a) * radius * 0.4,
        Math.cos(a) * spd,
        Math.sin(a) * spd,
        0.42,
        0.22,
        0.04,
        hue,
        0.72,
        4.2
      );
    }
  }

  emitDeathBurst(x: number, y: number, hue: number, radius: number, count = 12): void {
    const n = Math.max(2, count);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + 0.17 * i;
      const spd = 1.4 + ((i * 11) % 7) * 0.38;
      const isNutrient = i % 3 !== 0;
      this.spawn(
        isNutrient ? PARTICLE_KIND_NUTRIENT : PARTICLE_KIND_DOT,
        x + Math.cos(a) * radius * 0.35,
        y + Math.sin(a) * radius * 0.35,
        Math.cos(a) * spd,
        Math.sin(a) * spd,
        isNutrient ? 0.85 : 0.55,
        isNutrient ? 0.24 : 0.18,
        0.05,
        isNutrient ? 156 : hue,
        isNutrient ? 0.78 : 0.52,
        3.2
      );
    }
  }

  emitStarvationDeath(x: number, y: number, radius: number, count = 8): void {
    this.spawn(
      PARTICLE_KIND_RIPPLE,
      x,
      y,
      0,
      0,
      0.58,
      Math.max(0.5, radius * 1.4),
      0.2,
      36,
      0.42,
      0
    );
    const n = Math.max(2, count);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + 0.25;
      const spd = 0.55 + (i % 3) * 0.25;
      this.spawn(
        PARTICLE_KIND_DOT,
        x + Math.cos(a) * radius * 0.3,
        y + Math.sin(a) * radius * 0.3,
        Math.cos(a) * spd,
        Math.sin(a) * spd + 0.25,
        0.72,
        0.16,
        0.04,
        42,
        0.45,
        3.8
      );
    }
  }

  emitPredationKill(x: number, y: number, radius: number, count = 12): void {
    const n = Math.max(2, count);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + 0.19 * i;
      const spd = 2.0 + ((i * 7) % 5) * 0.45;
      const isNutrient = i % 2 === 0;
      this.spawn(
        isNutrient ? PARTICLE_KIND_NUTRIENT : PARTICLE_KIND_SPARK,
        x + Math.cos(a) * radius * 0.3,
        y + Math.sin(a) * radius * 0.3,
        Math.cos(a) * spd,
        Math.sin(a) * spd,
        isNutrient ? 0.85 : 0.32,
        isNutrient ? 0.24 : 0.22,
        0.04,
        isNutrient ? 156 : 350,
        isNutrient ? 0.80 : 0.88,
        3.6
      );
    }
  }

  emitSpark(x: number, y: number, hue: number, angle = 0, count = 6): void {
    const n = Math.max(1, count);
    for (let i = 0; i < n; i++) {
      const spread = (i - (n - 1) * 0.5) * 0.55;
      const a = angle + spread;
      const spd = 3.2 + (i % 3) * 1.1;
      this.spawn(
        PARTICLE_KIND_SPARK,
        x,
        y,
        Math.cos(a) * spd,
        Math.sin(a) * spd,
        0.24,
        0.19,
        0.03,
        hue,
        0.85,
        5.8
      );
    }
  }

  update(dtSec: number, worldW = 0, worldH = 0, isToroidal = false): void {
    if (!Number.isFinite(dtSec)) return;
    const dt = Math.min(0.1, Math.max(0, dtSec));
    if (dt <= 0 || this.activeCount === 0) return;

    const wrap = isToroidal && worldW > 0 && worldH > 0;
    let i = 0;
    while (i < this.activeCount) {
      const nextAge = this.age[i] + dt;
      if (nextAge >= this.maxAge[i]) {
        const last = this.activeCount - 1;
        if (i !== last) {
          this.kind[i] = this.kind[last];
          this.x[i] = this.x[last];
          this.y[i] = this.y[last];
          this.vx[i] = this.vx[last];
          this.vy[i] = this.vy[last];
          this.age[i] = this.age[last];
          this.maxAge[i] = this.maxAge[last];
          this.sizeStart[i] = this.sizeStart[last];
          this.sizeEnd[i] = this.sizeEnd[last];
          this.hue[i] = this.hue[last];
          this.alpha[i] = this.alpha[last];
          this.drag[i] = this.drag[last];
        }
        this.activeCount -= 1;
        continue;
      }

      this.age[i] = nextAge;
      const d = this.drag[i];
      if (d > 0) {
        const damp = Math.exp(-d * dt);
        this.vx[i] *= damp;
        this.vy[i] *= damp;
      }
      let nx = this.x[i] + this.vx[i] * dt;
      let ny = this.y[i] + this.vy[i] * dt;
      if (wrap) {
        nx = ((nx % worldW) + worldW) % worldW;
        ny = ((ny % worldH) + worldH) % worldH;
      }
      this.x[i] = nx;
      this.y[i] = ny;
      i += 1;
    }
  }

  private drawPass2Instance(
    ctx: CanvasRenderingContext2D,
    k: number,
    life: number,
    a: number,
    px: number,
    py: number,
    rPx: number,
    scale: number,
    idx: number
  ): void {
    if (k === PARTICLE_KIND_RIPPLE) {
      const eased = 1 - (1 - life) * (1 - life);
      const rippleR = Math.max(
        2,
        (this.sizeStart[idx] + (this.sizeEnd[idx] - this.sizeStart[idx]) * eased) * scale
      );
      ctx.strokeStyle = this.getCachedColor(0, this.hue[idx], 68, a * 0.72);
      ctx.lineWidth = Math.max(1, Math.min(2.2, scale * 0.14));
      ctx.beginPath();
      ctx.arc(px, py, rippleR, 0, Math.PI * 2);
      ctx.stroke();

      if (eased > 0.2 && rippleR > 8) {
        ctx.strokeStyle = this.getCachedColor(1, this.hue[idx], 72, a * 0.34);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(px, py, rippleR * 0.68, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else {
      ctx.fillStyle =
        k === PARTICLE_KIND_NUTRIENT
          ? this.getCachedColor(4, 0, 0, Math.min(1, a * 1.15))
          : k === PARTICLE_KIND_SPARK
            ? this.getCachedColor(2, this.hue[idx], 78, Math.min(1, a))
            : this.getCachedColor(3, this.hue[idx], 66, Math.min(1, a));
      ctx.beginPath();
      ctx.arc(px, py, Math.max(1, rPx * 0.72), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private isInBounds(bounds: VisibleWorldBounds, cx: number, cy: number, r: number): boolean {
    return (
      cx + r >= bounds.minX &&
      cx - r <= bounds.maxX &&
      cy + r >= bounds.minY &&
      cy - r <= bounds.maxY
    );
  }

  render(
    ctx: CanvasRenderingContext2D,
    transform: WorldScreenTransform,
    bounds: VisibleWorldBounds,
    atlas: GlowSpriteAtlas,
    preset: VisualPreset,
    worldW = 0,
    worldH = 0,
    isToroidal = false
  ): void {
    if (this.activeCount === 0 || preset === 'turbo') return;

    const { originX, originY, scale } = transform;
    const isScientific = preset === 'scientific';
    const wrap = isToroidal && worldW > 0 && worldH > 0;

    // Pass 1: additive pre-rendered radial glow halos for sparks, mitosis & nutrients
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.activeCount; i++) {
      const k = this.kind[i];
      if (k === PARTICLE_KIND_RIPPLE) continue;

      const life = Math.min(1, this.age[i] / this.maxAge[i]);
      const fade = 1 - life;
      const a = this.alpha[i] * fade * (isScientific ? 0.55 : 0.9);
      if (a <= 0.01) continue;

      const worldRadius = this.sizeStart[i] + (this.sizeEnd[i] - this.sizeStart[i]) * life;
      const haloR = worldRadius * 2.5;
      const wx = this.x[i];
      const wy = this.y[i];
      const sxShift = wrap ? (wx < haloR ? worldW : wx > worldW - haloR ? -worldW : 0) : 0;
      const syShift = wrap ? (wy < haloR ? worldH : wy > worldH - haloR ? -worldH : 0) : 0;

      const sprite =
        k === PARTICLE_KIND_NUTRIENT
          ? atlas.getNamedSprite('nutrient')
          : k === PARTICLE_KIND_SPARK
            ? atlas.getNamedSprite('spark')
            : atlas.getHueSprite(this.hue[i]);
      const rPx = Math.max(1.2, worldRadius * scale);
      const glowDiameter = rPx * 2.5;

      if (this.isInBounds(bounds, wx, wy, haloR)) {
        atlas.drawGlow(ctx, sprite, originX + wx * scale, originY + wy * scale, glowDiameter, a);
      }
      if (sxShift !== 0 && this.isInBounds(bounds, wx + sxShift, wy, haloR)) {
        atlas.drawGlow(ctx, sprite, originX + (wx + sxShift) * scale, originY + wy * scale, glowDiameter, a);
      }
      if (syShift !== 0 && this.isInBounds(bounds, wx, wy + syShift, haloR)) {
        atlas.drawGlow(ctx, sprite, originX + wx * scale, originY + (wy + syShift) * scale, glowDiameter, a);
      }
      if (sxShift !== 0 && syShift !== 0 && this.isInBounds(bounds, wx + sxShift, wy + syShift, haloR)) {
        atlas.drawGlow(
          ctx,
          sprite,
          originX + (wx + sxShift) * scale,
          originY + (wy + syShift) * scale,
          glowDiameter,
          a
        );
      }
    }
    ctx.restore();

    // Pass 2: crisp particle cores & expanding concentric signal ripples
    ctx.save();
    for (let i = 0; i < this.activeCount; i++) {
      const life = Math.min(1, this.age[i] / this.maxAge[i]);
      const fade = 1 - life;
      const a = this.alpha[i] * fade;
      if (a <= 0.01) continue;

      const wx = this.x[i];
      const wy = this.y[i];
      const rBound = Math.max(this.sizeStart[i], this.sizeEnd[i]);
      const sxShift = wrap ? (wx < rBound ? worldW : wx > worldW - rBound ? -worldW : 0) : 0;
      const syShift = wrap ? (wy < rBound ? worldH : wy > worldH - rBound ? -worldH : 0) : 0;

      const worldRadius = this.sizeStart[i] + (this.sizeEnd[i] - this.sizeStart[i]) * life;
      const rPx = Math.max(1, worldRadius * scale);
      const k = this.kind[i];

      if (this.isInBounds(bounds, wx, wy, rBound)) {
        this.drawPass2Instance(ctx, k, life, a, originX + wx * scale, originY + wy * scale, rPx, scale, i);
      }
      if (sxShift !== 0 && this.isInBounds(bounds, wx + sxShift, wy, rBound)) {
        this.drawPass2Instance(ctx, k, life, a, originX + (wx + sxShift) * scale, originY + wy * scale, rPx, scale, i);
      }
      if (syShift !== 0 && this.isInBounds(bounds, wx, wy + syShift, rBound)) {
        this.drawPass2Instance(ctx, k, life, a, originX + wx * scale, originY + (wy + syShift) * scale, rPx, scale, i);
      }
      if (sxShift !== 0 && syShift !== 0 && this.isInBounds(bounds, wx + sxShift, wy + syShift, rBound)) {
        this.drawPass2Instance(ctx, k, life, a, originX + (wx + sxShift) * scale, originY + (wy + syShift) * scale, rPx, scale, i);
      }
    }
    ctx.restore();
  }
}
