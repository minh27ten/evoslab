export type NamedGlowKind =
  | 'spark'
  | 'nutrient'
  | 'signalPos'
  | 'signalNeg'
  | 'mitosis'
  | 'hit';

export interface GlowSpriteEntry {
  readonly sheet: CanvasImageSource;
  readonly sx: number;
  readonly sy: number;
  readonly size: number;
}

const HUE_BUCKETS = 24; // Every 15 degrees
const SPRITE_SIZE = 96;
const HALF_SIZE = SPRITE_SIZE * 0.5;
const SHEET_COLS = 6;
const SHEET_ROWS = 5;

type SpriteCanvas = HTMLCanvasElement | OffscreenCanvas;

function createSpriteSheetCanvas(width: number, height: number): SpriteCanvas | null {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  return null;
}

function paintRadialGlowAt(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  ox: number,
  oy: number,
  innerColor: string,
  midColor: string,
  outerColor: string,
  edgeColor: string,
): void {
  const cx = ox + HALF_SIZE;
  const cy = oy + HALF_SIZE;
  const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, HALF_SIZE);
  grad.addColorStop(0.0, innerColor);
  grad.addColorStop(0.24, midColor);
  grad.addColorStop(0.58, outerColor);
  grad.addColorStop(1.0, edgeColor);

  ctx.fillStyle = grad;
  ctx.fillRect(ox, oy, SPRITE_SIZE, SPRITE_SIZE);
}

/**
 * Pre-rendered radial glow sprite sheet (30 tiles packed into 1 offscreen canvas)
 * used with additive blending (`lighter`) to replace expensive per-frame `ctx.shadowBlur` calls.
 */
export class GlowSpriteAtlas {
  private sheet: SpriteCanvas | null = null;
  private hueEntries: Array<GlowSpriteEntry | null> = [];
  private namedEntries: Partial<Record<NamedGlowKind, GlowSpriteEntry>> = {};
  private initialized = false;

  ensureInitialized(): boolean {
    if (this.initialized) return this.sheet !== null && this.hueEntries.length > 0;
    this.initialized = true;

    const sheetW = SHEET_COLS * SPRITE_SIZE;
    const sheetH = SHEET_ROWS * SPRITE_SIZE;
    const sheet = createSpriteSheetCanvas(sheetW, sheetH);
    if (!sheet) return false;

    const ctx = sheet.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!ctx) {
      if ('width' in sheet && 'height' in sheet) {
        sheet.width = 0;
        sheet.height = 0;
      }
      return false;
    }

    ctx.clearRect(0, 0, sheetW, sheetH);
    this.sheet = sheet;
    this.hueEntries = new Array(HUE_BUCKETS).fill(null);

    for (let i = 0; i < HUE_BUCKETS; i++) {
      const hue = (i * 360) / HUE_BUCKETS;
      const sx = (i % SHEET_COLS) * SPRITE_SIZE;
      const sy = Math.floor(i / SHEET_COLS) * SPRITE_SIZE;
      paintRadialGlowAt(
        ctx,
        sx,
        sy,
        `hsla(${hue}, 94%, 76%, 0.62)`,
        `hsla(${hue}, 90%, 62%, 0.28)`,
        `hsla(${hue}, 86%, 48%, 0.08)`,
        `hsla(${hue}, 86%, 45%, 0.0)`,
      );
      this.hueEntries[i] = { sheet, sx, sy, size: SPRITE_SIZE };
    }

    const namedSpecs: Record<NamedGlowKind, [string, string, string, string]> = {
      spark: [
        'rgba(255, 250, 224, 0.92)',
        'rgba(255, 206, 107, 0.45)',
        'rgba(255, 130, 64, 0.12)',
        'rgba(255, 130, 64, 0.0)',
      ],
      nutrient: [
        'rgba(182, 255, 228, 0.72)',
        'rgba(46, 230, 166, 0.34)',
        'rgba(15, 128, 86, 0.09)',
        'rgba(15, 81, 50, 0.0)',
      ],
      signalPos: [
        'rgba(156, 255, 224, 0.68)',
        'rgba(46, 230, 166, 0.28)',
        'rgba(32, 168, 132, 0.08)',
        'rgba(32, 168, 132, 0.0)',
      ],
      signalNeg: [
        'rgba(255, 234, 178, 0.72)',
        'rgba(255, 176, 32, 0.32)',
        'rgba(244, 108, 63, 0.09)',
        'rgba(244, 108, 63, 0.0)',
      ],
      mitosis: [
        'rgba(220, 252, 255, 0.85)',
        'rgba(102, 224, 255, 0.42)',
        'rgba(56, 152, 255, 0.12)',
        'rgba(56, 152, 255, 0.0)',
      ],
      hit: [
        'rgba(255, 230, 236, 0.90)',
        'rgba(255, 92, 122, 0.48)',
        'rgba(230, 48, 82, 0.14)',
        'rgba(230, 48, 82, 0.0)',
      ],
    };

    const namedKinds = Object.keys(namedSpecs) as NamedGlowKind[];
    for (let idx = 0; idx < namedKinds.length; idx++) {
      const kind = namedKinds[idx];
      const slot = HUE_BUCKETS + idx;
      const sx = (slot % SHEET_COLS) * SPRITE_SIZE;
      const sy = Math.floor(slot / SHEET_COLS) * SPRITE_SIZE;
      const [c0, c1, c2, c3] = namedSpecs[kind];
      paintRadialGlowAt(ctx, sx, sy, c0, c1, c2, c3);
      this.namedEntries[kind] = { sheet, sx, sy, size: SPRITE_SIZE };
    }

    return true;
  }

  getHueSprite(hue: number): GlowSpriteEntry | null {
    if (!this.ensureInitialized()) return null;
    const safeHue = Number.isFinite(hue) ? hue : 0;
    const normalized = ((safeHue % 360) + 360) % 360;
    const idx = Math.round((normalized / 360) * HUE_BUCKETS) % HUE_BUCKETS;
    return this.hueEntries[idx] ?? null;
  }

  getNamedSprite(kind: NamedGlowKind): GlowSpriteEntry | null {
    if (!this.ensureInitialized()) return null;
    return this.namedEntries[kind] ?? null;
  }

  drawGlow(
    ctx: CanvasRenderingContext2D,
    sprite: GlowSpriteEntry | CanvasImageSource | null,
    xPx: number,
    yPx: number,
    radiusPx: number,
    alpha: number,
  ): void {
    if (
      !sprite ||
      !Number.isFinite(xPx) ||
      !Number.isFinite(yPx) ||
      !Number.isFinite(radiusPx) ||
      !Number.isFinite(alpha) ||
      alpha <= 0.005 ||
      radiusPx <= 0.5
    ) {
      return;
    }
    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = Math.min(1, alpha);
    if ('sheet' in sprite) {
      ctx.drawImage(
        sprite.sheet,
        sprite.sx,
        sprite.sy,
        sprite.size,
        sprite.size,
        xPx - radiusPx,
        yPx - radiusPx,
        radiusPx * 2,
        radiusPx * 2,
      );
    } else {
      ctx.drawImage(sprite, xPx - radiusPx, yPx - radiusPx, radiusPx * 2, radiusPx * 2);
    }
    ctx.globalAlpha = prevAlpha;
  }

  dispose(): void {
    if (this.sheet && 'width' in this.sheet && 'height' in this.sheet) {
      this.sheet.width = 0;
      this.sheet.height = 0;
    }
    this.sheet = null;
    this.hueEntries.length = 0;
    for (const key of Object.keys(this.namedEntries) as NamedGlowKind[]) {
      delete this.namedEntries[key];
    }
    this.initialized = false;
  }
}
