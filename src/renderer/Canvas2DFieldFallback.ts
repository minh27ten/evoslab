import type { WorldGrid } from '../engine/WorldGrid.ts';
import type {
  ViewportController,
  VisibleWorldBounds,
  WorldScreenTransform,
} from './ViewportController.ts';
import type { LayerVisibility, VisualPreset } from './types.ts';

export interface Canvas2DFallbackState {
  ctx2d: CanvasRenderingContext2D | null;
  offscreenCanvas: HTMLCanvasElement | null;
  offscreenCtx: CanvasRenderingContext2D | null;
  offscreenImage: ImageData | null;
  lastCanvas2dKey: string;
  transformScratch: WorldScreenTransform;
  visibleBoundsScratch: VisibleWorldBounds;
}

export function createCanvas2DFallbackState(): Canvas2DFallbackState {
  return {
    ctx2d: null,
    offscreenCanvas: null,
    offscreenCtx: null,
    offscreenImage: null,
    lastCanvas2dKey: '',
    transformScratch: {
      originX: 0,
      originY: 0,
      scale: 1,
      worldWidthPx: 1,
      worldHeightPx: 1,
    },
    visibleBoundsScratch: {
      minX: 0,
      minY: 0,
      maxX: 1,
      maxY: 1,
    },
  };
}

export function initCanvas2DFallback(
  state: Canvas2DFallbackState,
  canvas: HTMLCanvasElement,
  gridW: number,
  gridH: number,
): boolean {
  state.ctx2d = canvas.getContext('2d', { alpha: false });
  if (!state.ctx2d) {
    return false;
  }
  try {
    state.offscreenCanvas = document.createElement('canvas');
    state.offscreenCanvas.width = gridW;
    state.offscreenCanvas.height = gridH;
    state.offscreenCtx = state.offscreenCanvas.getContext('2d');
    if (!state.offscreenCtx) {
      return false;
    }
    state.offscreenImage = state.offscreenCtx.createImageData(gridW, gridH);
    return true;
  } catch {
    state.offscreenCtx = null;
    state.offscreenImage = null;
    return false;
  }
}

export function resizeCanvas2DFallback(
  state: Canvas2DFallbackState,
  safeW: number,
  safeH: number,
): boolean {
  if (!state.offscreenCanvas || !state.offscreenCtx) return true;
  try {
    state.offscreenCanvas.width = safeW;
    state.offscreenCanvas.height = safeH;
    state.offscreenImage = state.offscreenCtx.createImageData(safeW, safeH);
    state.lastCanvas2dKey = '';
    return true;
  } catch {
    state.offscreenImage = null;
    return false;
  }
}

export interface Canvas2DRenderArgs {
  canvas: HTMLCanvasElement;
  grid: WorldGrid;
  viewport: ViewportController;
  layers: LayerVisibility;
  dpr: number;
  preset: VisualPreset;
  safeDaylight: number;
  disturbanceKind: number;
  safeDistIntensity: number;
  safeDistCx: number;
  safeDistCy: number;
  safeDistRad: number;
  distKey: string;
  fieldDirty: boolean;
  terrainDirty: boolean;
  rgbaBuffer: Uint8Array;
  terrainBuffer: Uint8Array;
  auxBuffer: Uint8Array;
  hasAuxFire: boolean;
}

function smoothstepRange(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function renderCanvas2DFallback(
  state: Canvas2DFallbackState,
  args: Canvas2DRenderArgs,
): boolean {
  if (!state.ctx2d || !state.offscreenCanvas || !state.offscreenCtx || !state.offscreenImage) {
    return false;
  }

  const {
    canvas,
    grid,
    viewport,
    layers,
    dpr,
    preset,
    safeDaylight,
    disturbanceKind,
    safeDistIntensity,
    safeDistCx,
    safeDistCy,
    safeDistRad,
    distKey,
    fieldDirty,
    terrainDirty,
    rgbaBuffer,
    terrainBuffer,
    auxBuffer,
    hasAuxFire,
  } = args;

  const transform = viewport.getTransform(state.transformScratch);
  const c2dKey = `${layers.nutrients ? 1 : 0}${layers.pheromones ? 1 : 0}${layers.hazard ? 1 : 0}${layers.terrain ? 1 : 0}${layers.contours ? 1 : 0}${layers.temperature ? 1 : 0}:${preset}:1:${Math.round(safeDaylight * 100)}:${distKey}:${hasAuxFire ? 1 : 0}`;

  if (fieldDirty || terrainDirty || state.lastCanvas2dKey !== c2dKey) {
    const data = state.offscreenImage.data;
    const w = grid.cols;
    const hCells = grid.rows;
    const invCellScale = 1.0 / Math.max(1, grid.cellScale);
    const distCellCx = safeDistCx * invCellScale;
    const distCellCy = safeDistCy * invCellScale;
    const distCellRad = safeDistRad * invCellScale;
    const distCellRadSq = distCellRad * distCellRad;
    const halfGridW = w * 0.5;
    const halfGridH = hCells * 0.5;
    const showContours = layers.contours && preset !== 'turbo';

    for (let y = 0; y < hCells; y++) {
      const upY = y === 0 ? hCells - 1 : y - 1;
      const downY = y === hCells - 1 ? 0 : y + 1;
      const rowOff = y * w;
      const upRowOff = upY * w;
      const downRowOff = downY * w;
      for (let x = 0; x < w; x++) {
        const i = rowOff + x;
        const o = i * 4;

        const n = layers.nutrients ? rgbaBuffer[o] / 255 : 0;
        const p = layers.pheromones
          ? Math.max(-1, Math.min(1, (rgbaBuffer[o + 1] - 128) / 127))
          : 0;
        const pAbs = Math.abs(p);
        const h = layers.hazard ? rgbaBuffer[o + 2] / 255 : 0;
        const k = layers.nutrients ? rgbaBuffer[o + 3] / 255 : 0;
        const tCode = Math.round(terrainBuffer[o] / 51);
        const wProx = terrainBuffer[o + 1] / 255;
        const fert = terrainBuffer[o + 2] / 255;

        let r = 5 + 5 * fert;
        let g = 8 + 9 * fert;
        let b = 17 + 15 * fert;

        if (layers.terrain) {
          if (tCode === 0) {
            r = 7 + 7 * fert;
            g = 32 + 37 * fert;
            b = 62 + 50 * fert;
          } else if (tCode === 1) {
            r = 58;
            g = 72;
            b = 92;
            const leftX = x === 0 ? w - 1 : x - 1;
            const rightX = x === w - 1 ? 0 : x + 1;
            const leftRock = Math.round(terrainBuffer[(rowOff + leftX) * 4] / 51) === 1;
            const upRock = Math.round(terrainBuffer[(upRowOff + x) * 4] / 51) === 1;
            const rightRock = Math.round(terrainBuffer[(rowOff + rightX) * 4] / 51) === 1;
            const downRock = Math.round(terrainBuffer[(downRowOff + x) * 4] / 51) === 1;
            if (!leftRock || !upRock) {
              r += 16;
              g += 18;
              b += 22;
            }
            if (!rightRock || !downRock) {
              r = Math.max(0, r - 10);
              g = Math.max(0, g - 10);
              b = Math.max(0, b - 12);
            }
          } else if (tCode === 2) {
            r = 9 + 9 * wProx;
            g = 29 + 26 * wProx;
            b = 21 + 14 * wProx;
          } else if (tCode === 3) {
            r = 31 + 14 * fert;
            g = 22 + 10 * fert;
            b = 15 + 7 * fert;
          } else {
            r = 9 + 8 * wProx;
            g = 42 + 23 * wProx;
            b = 39 + 21 * wProx;
          }
          if (preset === 'scientific' && tCode > 0) {
            r = r * 1.1 + 4;
            g = g * 1.1 + 5;
            b = b * 1.1 + 7;
            if (tCode === 2 || tCode === 4) {
              const dapple = (Math.sin(x * 0.55 + y * 0.35) + Math.cos(x * 0.25 - y * 0.6)) * 0.5;
              if (dapple > 0.22) {
                r += 6;
                g += 10;
                b += 6;
              }
            }
          }
        }

        if (n > 0.015) {
          const floraV = terrainBuffer[o + 3] / 255;
          if (tCode === 0) {
            r += n * (18 + n * 28);
            g += n * (88 + n * 142);
            b += n * (98 + n * 116);
          } else if (floraV < 0.32) {
            r += n * (14 + n * 26);
            g += n * (82 + n * 146);
            b += n * (52 + n * 106);
          } else if (floraV < 0.66) {
            r += n * (30 + n * 86);
            g += n * (96 + n * 138);
            b += n * (34 + n * 44);
          } else if (floraV < 0.85) {
            r += n * (66 + n * 124);
            g += n * (84 + n * 98);
            b += n * (28 + n * 36);
          } else {
            r += n * (22 + n * 62);
            g += n * (92 + n * 130);
            b += n * (88 + n * 112);
          }
        }
        if (safeDaylight < 0.99) {
          const nightR = 0.46 + 0.54 * safeDaylight;
          const nightG = 0.54 + 0.46 * safeDaylight;
          const nightB = 0.78 + 0.22 * safeDaylight;
          r *= nightR;
          g *= nightG;
          b *= nightB;
        }
        if (safeDistIntensity > 0.01 && disturbanceKind > 0) {
          let dInt = safeDistIntensity;
          if (distCellRad > 0.01) {
            let ddx = x + 0.5 - distCellCx;
            let ddy = y + 0.5 - distCellCy;
            if (ddx > halfGridW) ddx -= w;
            else if (ddx < -halfGridW) ddx += w;
            if (ddy > halfGridH) ddy -= hCells;
            else if (ddy < -halfGridH) ddy += hCells;
            const dSq = ddx * ddx + ddy * ddy;
            if (dSq >= distCellRadSq) {
              dInt = 0;
            } else {
              const tFalloff = 1.0 - Math.sqrt(dSq) / distCellRad;
              dInt *= tFalloff * tFalloff * (3.0 - 2.0 * tFalloff);
            }
          }
          if (dInt > 0.01) {
            if (disturbanceKind === 1) {
              const mixF = 0.32 * dInt;
              r = r * (1.0 - mixF) + r * 1.08 * mixF;
              g = g * (1.0 - mixF) + g * 0.94 * mixF;
              b = b * (1.0 - mixF) + b * 0.78 * mixF;
            } else if (disturbanceKind === 2) {
              r += 28.05 * dInt;
              g += 10.2 * dInt;
              b += 2.55 * dInt;
            } else if (disturbanceKind === 4) {
              r += 82 * dInt;
              g += 26 * dInt;
              b += 4 * dInt;
            } else {
              const mixF = 0.22 * dInt;
              r = r * (1.0 - mixF) + r * 0.88 * mixF;
              g = g * (1.0 - mixF) + g * 1.08 * mixF;
              b = b * (1.0 - mixF) + b * 0.9 * mixF;
            }
          }
        }
        if (k > 0.02) {
          r += k * 74;
          g += k * 48;
          b += k * 24;
        }
        if (pAbs > 0.015) {
          if (p >= 0) {
            r += pAbs * (64 + pAbs * 60);
            g += pAbs * (195 - pAbs * 80);
            b += pAbs * (240 - pAbs * 10);
          } else {
            r += pAbs * 238;
            g += pAbs * (140 - pAbs * 78);
            b += pAbs * (44 + pAbs * 116);
          }
        }
        if (h > 0.015) {
          r += h * 228;
          g += h * (40 + h * 72);
          b += h * 58;
        }
        if (layers.temperature) {
          const tempV = auxBuffer[o] / 255;
          let tr = 28.05;
          let tg = 51;
          let tb = 147.9;
          const tCool = smoothstepRange(0.15, 0.38, tempV);
          tr = tr * (1 - tCool) + 30.6 * tCool;
          tg = tg * (1 - tCool) + 178.5 * tCool;
          tb = tb * (1 - tCool) + 193.8 * tCool;
          const tMid = smoothstepRange(0.38, 0.54, tempV);
          tr = tr * (1 - tMid) + 71.4 * tMid;
          tg = tg * (1 - tMid) + 204 * tMid;
          tb = tb * (1 - tMid) + 107.1 * tMid;
          const tWarm = smoothstepRange(0.54, 0.74, tempV);
          tr = tr * (1 - tWarm) + 249.9 * tWarm;
          tg = tg * (1 - tWarm) + 173.4 * tWarm;
          tb = tb * (1 - tWarm) + 40.8 * tWarm;
          const tHot = smoothstepRange(0.74, 0.94, tempV);
          tr = tr * (1 - tHot) + 244.8 * tHot;
          tg = tg * (1 - tHot) + 51 * tHot;
          tb = tb * (1 - tHot) + 45.9 * tHot;
          const tAlpha = preset === 'scientific' ? 0.56 : 0.48;
          r = r * (1 - tAlpha) + tr * tAlpha;
          g = g * (1 - tAlpha) + tg * tAlpha;
          b = b * (1 - tAlpha) + tb * tAlpha;
        }
        if (hasAuxFire) {
          const fireF = auxBuffer[o + 1] / 255;
          if (fireF > 0.015) {
            const emberT = smoothstepRange(0.25, 0.92, fireF);
            const fireScale = smoothstepRange(0.015, 0.88, fireF) * 0.95;
            r += (239.7 + (255 - 239.7) * emberT) * fireScale;
            g += (56.1 + (219.3 - 56.1) * emberT) * fireScale;
            b += (15.3 + (81.6 - 15.3) * emberT) * fireScale;
          }
        }

        if (showContours) {
          const leftX = x === 0 ? w - 1 : x - 1;
          const leftO = (rowOff + leftX) * 4;
          const upO = (upRowOff + x) * 4;
          let cAlpha = 0;
          if (layers.nutrients && n > 0.06) {
            const band = Math.floor(n * 9);
            const leftCross = Math.floor((rgbaBuffer[leftO] / 255) * 9) !== band;
            const upCross = Math.floor((rgbaBuffer[upO] / 255) * 9) !== band;
            if (leftCross || upCross) {
              cAlpha = Math.max(cAlpha, Math.min(1, (n - 0.06) / 0.18) * 0.34);
            }
          }
          if (layers.hazard && h > 0.10) {
            const band = Math.floor(h * 8);
            const leftCross = Math.floor((rgbaBuffer[leftO + 2] / 255) * 8) !== band;
            const upCross = Math.floor((rgbaBuffer[upO + 2] / 255) * 8) !== band;
            if (leftCross || upCross) {
              cAlpha = Math.max(cAlpha, Math.min(1, (h - 0.10) / 0.18) * 0.38);
            }
          }
          if (layers.pheromones && pAbs > 0.12) {
            const band = Math.floor(pAbs * 7);
            const leftP = Math.min(1, Math.abs(rgbaBuffer[leftO + 1] - 128) / 127);
            const upP = Math.min(1, Math.abs(rgbaBuffer[upO + 1] - 128) / 127);
            const leftCross = Math.floor(leftP * 7) !== band;
            const upCross = Math.floor(upP * 7) !== band;
            if (leftCross || upCross) {
              cAlpha = Math.max(cAlpha, Math.min(1, (pAbs - 0.12) / 0.20) * 0.28);
            }
          }
          if (layers.temperature) {
            const tempV = auxBuffer[o] / 255;
            const band = Math.floor(tempV * 10);
            const leftCross = Math.floor((auxBuffer[leftO] / 255) * 10) !== band;
            const upCross = Math.floor((auxBuffer[upO] / 255) * 10) !== band;
            if (leftCross || upCross) {
              cAlpha = Math.max(cAlpha, 0.26);
            }
          }
          if (cAlpha > 0) {
            r += 184 * cAlpha;
            g += 230 * cAlpha;
            b += 255 * cAlpha;
          }
        }

        data[o] = r > 255 ? 255 : r | 0;
        data[o + 1] = g > 255 ? 255 : g | 0;
        data[o + 2] = b > 255 ? 255 : b | 0;
        data[o + 3] = 255;
      }
    }

    state.offscreenCtx.putImageData(state.offscreenImage, 0, 0);
    state.lastCanvas2dKey = c2dKey;
  }

  const ctx = state.ctx2d;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#050811';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(dpr, dpr);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = preset === 'turbo' ? 'low' : 'high';
  ctx.drawImage(
    state.offscreenCanvas,
    transform.originX,
    transform.originY,
    transform.worldWidthPx,
    transform.worldHeightPx,
  );

  if (preset !== 'turbo' && (layers.grid || transform.scale * Math.max(1, grid.cellScale) >= 2.2)) {
    const visible = viewport.getVisibleWorldBounds(1, state.visibleBoundsScratch);
    const minorStep = Math.max(1, grid.cellScale);
    const majorStep = 10 * minorStep;
    const step = layers.grid
      ? transform.scale * minorStep >= 7
        ? minorStep
        : majorStep
      : majorStep;
    const startX = Math.max(0, Math.floor(visible.minX / step) * step);
    const endX = Math.min(grid.width, Math.ceil(visible.maxX / step) * step);
    const startY = Math.max(0, Math.floor(visible.minY / step) * step);
    const endY = Math.min(grid.height, Math.ceil(visible.maxY / step) * step);
    const minSy = transform.originY + startY * transform.scale;
    const maxSy = transform.originY + endY * transform.scale;
    const minSx = transform.originX + startX * transform.scale;
    const maxSx = transform.originX + endX * transform.scale;
    ctx.strokeStyle = layers.grid
      ? 'rgba(82, 133, 189, 0.24)'
      : 'rgba(98, 160, 214, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let gx = startX; gx <= endX; gx += step) {
      const sx = transform.originX + gx * transform.scale;
      ctx.moveTo(sx, minSy);
      ctx.lineTo(sx, maxSy);
    }
    for (let gy = startY; gy <= endY; gy += step) {
      const sy = transform.originY + gy * transform.scale;
      ctx.moveTo(minSx, sy);
      ctx.lineTo(maxSx, sy);
    }
    ctx.stroke();
  }

  ctx.restore();
  return true;
}

export function disposeCanvas2DFallback(state: Canvas2DFallbackState): void {
  if (state.offscreenCanvas) {
    state.offscreenCanvas.width = 0;
    state.offscreenCanvas.height = 0;
  }
  state.offscreenCanvas = null;
  state.offscreenCtx = null;
  state.offscreenImage = null;
  state.ctx2d = null;
  state.lastCanvas2dKey = '';
}
