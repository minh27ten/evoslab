import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useRef } from 'react';
import type {
  PointerEvent as ReactPointerEvent,
  RefObject,
} from 'react';
import { X } from 'lucide-react';
import { IS_EMBEDDED_IFRAME, getDefaultDprCap } from '../core/uiFormatters.ts';
import {
  TERRAIN_BARREN,
  TERRAIN_FERTILE,
  TERRAIN_REFUGE,
  TERRAIN_ROCK,
} from '../engine/Terrain.ts';
import type { SimulationEngine } from '../engine/SimulationEngine.ts';
import type {
  ViewportController,
  VisibleWorldBounds,
  WorldScreenTransform,
} from '../renderer/ViewportController.ts';

export const MINIMAP_CANVAS_WIDTH = 192;
export const MINIMAP_CANVAS_HEIGHT = 120;

export interface WorldMinimapHandle {
  draw: (force?: boolean) => void;
}

export interface WorldMinimapProps {
  engineRef: RefObject<SimulationEngine | null>;
  viewportRef: RefObject<ViewportController | null>;
  selectedCreatureIdRef: RefObject<number | null>;
  open: boolean;
  hiddenWhenIdle?: boolean;
  onToggle: () => void;
  onTeleport: (worldX: number, worldY: number) => void;
  onZoomStep: (factor: number) => void;
  onResetView: () => void;
}

const TERRAIN_RGB_WATER: readonly [number, number, number] = [18, 72, 120];
const TERRAIN_RGB_ROCK: readonly [number, number, number] = [91, 105, 124];
const TERRAIN_RGB_FERTILE: readonly [number, number, number] = [30, 87, 59];
const TERRAIN_RGB_BARREN: readonly [number, number, number] = [97, 70, 46];
const TERRAIN_RGB_REFUGE: readonly [number, number, number] = [21, 77, 71];
const FLORA_GRID_COLS = 48;
const FLORA_GRID_ROWS = 30;

function getTerrainMinimapRGB(code: number): readonly [number, number, number] {
  if (code === TERRAIN_ROCK) return TERRAIN_RGB_ROCK;
  if (code === TERRAIN_FERTILE) return TERRAIN_RGB_FERTILE;
  if (code === TERRAIN_BARREN) return TERRAIN_RGB_BARREN;
  if (code === TERRAIN_REFUGE) return TERRAIN_RGB_REFUGE;
  return TERRAIN_RGB_WATER;
}

export const WorldMinimap = memo(
  forwardRef<WorldMinimapHandle, WorldMinimapProps>(function WorldMinimap(
    {
      engineRef,
      viewportRef,
      selectedCreatureIdRef,
      open,
      hiddenWhenIdle = false,
      onToggle,
      onTeleport,
      onZoomStep,
      onResetView,
    }: WorldMinimapProps,
    ref,
  ) {
    const openRef = useRef<boolean>(open);
    openRef.current = open;
    const sectionRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const ctxRef = useRef<CanvasRenderingContext2D | null>(null);
  const zoomLabelRef = useRef<HTMLSpanElement | null>(null);
  const terrainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const terrainCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const terrainImageDataRef = useRef<ImageData | null>(null);
  const floraCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const floraCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const floraImageDataRef = useRef<ImageData | null>(null);
  const cachedVersionRef = useRef<number>(-1);
  const cachedColsRef = useRef<number>(-1);
  const cachedRowsRef = useRef<number>(-1);
  const lastDrawKeyRef = useRef<string>('');
  const draggingRef = useRef<boolean>(false);
  const lastZoomTextRef = useRef<string>('');
  const transformScratchRef = useRef<WorldScreenTransform>({
    originX: 0,
    originY: 0,
    scale: 1,
    worldWidthPx: 1,
    worldHeightPx: 1,
  });
  const boundsScratchRef = useRef<VisibleWorldBounds>({
    minX: 0,
    minY: 0,
    maxX: 1,
    maxY: 1,
  });

  const drawMinimap = useCallback((force = false) => {
    if (!openRef.current) return;
    const canvas = canvasRef.current;
    const engine = engineRef.current;
    const viewport = viewportRef.current;
    if (!canvas || !engine || !viewport) return;

    let ctx = ctxRef.current;
    if (!ctx) {
      ctx = canvas.getContext('2d', { alpha: false });
      ctxRef.current = ctx;
    }
    if (!ctx) return;

    const grid = engine.grid;
    const tState = viewport.getTransform(transformScratchRef.current);
    const selId = selectedCreatureIdRef.current;
    const distKey = `${grid.disturbance.kind}:${Math.round(grid.disturbance.intensity * 20)}`;
    const drawKey = `${engine.tick}:${grid.terrainVersion}:${grid.fieldVersion}:${grid.activeFireCells}:${distKey}:${tState.originX.toFixed(1)},${tState.originY.toFixed(1)},${tState.scale.toFixed(2)}:${selId ?? -1}`;
    if (!force && !draggingRef.current && drawKey === lastDrawKeyRef.current) {
      return;
    }
    lastDrawKeyRef.current = drawKey;

    const w = MINIMAP_CANVAS_WIDTH;
    const h = MINIMAP_CANVAS_HEIGHT;

    const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const dpr = Math.min(getDefaultDprCap(IS_EMBEDDED_IFRAME), rawDpr);
    const backingW = Math.round(w * dpr);
    const backingH = Math.round(h * dpr);
    if (canvas.width !== backingW || canvas.height !== backingH) {
      canvas.width = backingW;
      canvas.height = backingH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 1. Rebuild cached offscreen terrain bitmap only when terrain mutates or dimensions change
    let offscreen = terrainCanvasRef.current;
    if (!offscreen) {
      offscreen = document.createElement('canvas');
      offscreen.width = w;
      offscreen.height = h;
      terrainCanvasRef.current = offscreen;
    }
    let offCtx = terrainCtxRef.current;
    if (!offCtx) {
      offCtx = offscreen.getContext('2d');
      terrainCtxRef.current = offCtx;
    }
    if (
      offCtx &&
      (cachedVersionRef.current !== grid.terrainVersion ||
        cachedColsRef.current !== grid.cols ||
        cachedRowsRef.current !== grid.rows)
    ) {
      let img = terrainImageDataRef.current;
      if (!img) {
        img = offCtx.createImageData(w, h);
        terrainImageDataRef.current = img;
      }
      const data = img.data;
      const cols = grid.cols;
      const rows = grid.rows;
      const terrain = grid.terrain;

      for (let py = 0; py < h; py++) {
        const gy = Math.min(rows - 1, Math.floor(((py + 0.5) / h) * rows));
        const rowOff = gy * cols;
        for (let px = 0; px < w; px++) {
          const gx = Math.min(cols - 1, Math.floor(((px + 0.5) / w) * cols));
          const [r, g, b] = getTerrainMinimapRGB(terrain[rowOff + gx]);
          const idx = (py * w + px) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          data[idx + 3] = 255;
        }
      }
      offCtx.putImageData(img, 0, 0);
      cachedVersionRef.current = grid.terrainVersion;
      cachedColsRef.current = cols;
      cachedRowsRef.current = rows;
    }

    if (offCtx) {
      ctx.drawImage(offscreen, 0, 0);
    } else {
      ctx.fillStyle = '#050811';
      ctx.fillRect(0, 0, w, h);
    }

    // 1b. Zero-GC multi-biome flora tint composited via pre-allocated 48x30 ImageData bitmap
    let floraCanvas = floraCanvasRef.current;
    if (!floraCanvas) {
      floraCanvas = document.createElement('canvas');
      floraCanvas.width = FLORA_GRID_COLS;
      floraCanvas.height = FLORA_GRID_ROWS;
      floraCanvasRef.current = floraCanvas;
    }
    let floraCtx = floraCtxRef.current;
    if (!floraCtx) {
      floraCtx = floraCanvas.getContext('2d');
      floraCtxRef.current = floraCtx;
    }
    if (floraCtx) {
      let fImg = floraImageDataRef.current;
      if (!fImg) {
        fImg = floraCtx.createImageData(FLORA_GRID_COLS, FLORA_GRID_ROWS);
        floraImageDataRef.current = fImg;
      }
      const fData = fImg.data;
      const nutr = grid.nutrients;
      const fVar = grid.floraVariety;
      const fireArr = grid.fire;
      const gCols = grid.cols;
      const gRows = grid.rows;
      for (let fy = 0; fy < FLORA_GRID_ROWS; fy++) {
        const gy = Math.min(gRows - 1, Math.floor(((fy + 0.5) / FLORA_GRID_ROWS) * gRows));
        const rowOff = gy * gCols;
        const fRowOff = fy * FLORA_GRID_COLS;
        for (let fx = 0; fx < FLORA_GRID_COLS; fx++) {
          const gx = Math.min(gCols - 1, Math.floor(((fx + 0.5) / FLORA_GRID_COLS) * gCols));
          const cellIdx = rowOff + gx;
          const o = (fRowOff + fx) * 4;
          const fireVal = fireArr ? fireArr[cellIdx] : 0;
          if (fireVal > 0.04) {
            if (fireVal > 0.35) {
              fData[o] = 255;
              fData[o + 1] = 230;
              fData[o + 2] = 0;
            } else {
              fData[o] = 255;
              fData[o + 1] = 79;
              fData[o + 2] = 0;
            }
            fData[o + 3] = Math.min(245, Math.round(145 + fireVal * 100));
            continue;
          }
          const nVal = nutr[cellIdx];
          if (nVal < 0.06) {
            fData[o + 3] = 0;
            continue;
          }
          const fv = fVar[cellIdx] ?? 0.45;
          const alphaByte = Math.min(143, Math.max(0, Math.round(nVal * 0.85 * 255)));
          if (fv < 0.34) {
            fData[o] = 46;
            fData[o + 1] = 230;
            fData[o + 2] = 166;
          } else if (fv < 0.68) {
            fData[o] = 116;
            fData[o + 1] = 224;
            fData[o + 2] = 72;
          } else {
            fData[o] = 196;
            fData[o + 1] = 186;
            fData[o + 2] = 62;
          }
          fData[o + 3] = alphaByte;
        }
      }
      floraCtx.putImageData(fImg, 0, 0);
      ctx.drawImage(floraCanvas, 0, 0, w, h);
    }

    // 2. Render live organisms batched into 3 guild path passes (+ highlight inspected creature)
    const worldW = Math.max(1, grid.width);
    const worldH = Math.max(1, grid.height);
    const sx = w / worldW;
    const sy = h / worldH;
    let selX = -1;
    let selY = -1;

    const creatures = engine.creatures;
    const drawGuildBatch = (targetDiet: 'herbivore' | 'omnivore' | 'carnivore', fill: string) => {
      let hasAny = false;
      ctx.beginPath();
      for (let i = 0; i < creatures.length; i++) {
        const c = creatures[i];
        if (c.energy <= 0 || c.traits.dietKind !== targetDiet) continue;
        const mx = Math.min(w - 2, Math.max(0, Math.round(c.x * sx) - 1));
        const my = Math.min(h - 2, Math.max(0, Math.round(c.y * sy) - 1));
        ctx.rect(mx, my, 2, 2);
        hasAny = true;
        if (selId !== null && c.id === selId) {
          selX = Math.min(w - 1, Math.max(0, c.x * sx));
          selY = Math.min(h - 1, Math.max(0, c.y * sy));
        }
      }
      if (hasAny) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
    };
    drawGuildBatch('herbivore', '#34d399');
    drawGuildBatch('omnivore', '#FFE600');
    drawGuildBatch('carnivore', '#FF2E93');

    // Batched infected-host outbreak radar dots
    let hasInfected = false;
    ctx.beginPath();
    for (let i = 0; i < creatures.length; i++) {
      const c = creatures[i];
      if (c.energy <= 0 || c.pathogenLoad <= 0.25) continue;
      const mx = Math.min(w - 3, Math.max(0, Math.round(c.x * sx) - 1));
      const my = Math.min(h - 3, Math.max(0, Math.round(c.y * sy) - 1));
      ctx.rect(mx, my, 3, 3);
      hasInfected = true;
    }
    if (hasInfected) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.beginPath();
      for (let i = 0; i < creatures.length; i++) {
        const c = creatures[i];
        if (c.energy <= 0 || c.pathogenLoad <= 0.25) continue;
        const mx = Math.min(w - 2, Math.max(0, Math.round(c.x * sx)));
        const my = Math.min(h - 2, Math.max(0, Math.round(c.y * sy)));
        ctx.rect(mx, my, 2, 2);
      }
      ctx.fillStyle = '#FF2E93';
      ctx.fill();
    }

    const dist = grid.disturbance;
    if (dist.kind !== 'none' && dist.intensity > 0.04 && (dist.radius ?? 0) > 0) {
      const cx = Number.isFinite(dist.centerX) ? dist.centerX! : worldW * 0.5;
      const cy = Number.isFinite(dist.centerY) ? dist.centerY! : worldH * 0.5;
      const rWorld = dist.radius!;
      const rr = Math.max(4, rWorld * ((sx + sy) * 0.5));
      const shiftX = cx < rWorld ? worldW : cx > worldW - rWorld ? -worldW : 0;
      const shiftY = cy < rWorld ? worldH : cy > worldH - rWorld ? -worldH : 0;
      ctx.save();
      ctx.strokeStyle =
        dist.kind === 'toxic_bloom'
          ? '#FF2E93'
          : dist.kind === 'wildfire'
            ? '#FF4F00'
            : '#FFE600';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 2]);
      const drawShockCircle = (ox: number, oy: number) => {
        ctx.beginPath();
        ctx.arc((cx + ox) * sx, (cy + oy) * sy, rr, 0, Math.PI * 2);
        ctx.stroke();
      };
      drawShockCircle(0, 0);
      if (shiftX !== 0) drawShockCircle(shiftX, 0);
      if (shiftY !== 0) drawShockCircle(0, shiftY);
      if (shiftX !== 0 && shiftY !== 0) drawShockCircle(shiftX, shiftY);
      ctx.restore();
    }

    if (selX >= 0) {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.strokeRect(Math.round(selX) - 3, Math.round(selY) - 3, 6, 6);
      ctx.strokeStyle = '#FF2E93';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(Math.round(selX) - 3, Math.round(selY) - 3, 6, 6);
    }

    // 3. Draw toroidal viewport indicator rectangle
    const bounds = viewport.getVisibleWorldBounds(0, boundsScratchRef.current);
    const rawSpanW = bounds.maxX - bounds.minX;
    const rawSpanH = bounds.maxY - bounds.minY;

    const rects: Array<[number, number, number, number]> = [];
    if (rawSpanW >= worldW && rawSpanH >= worldH) {
      rects.push([1, 1, w - 2, h - 2]);
    } else {
      const spanW = Math.min(worldW, Math.max(worldW * (4 / w), rawSpanW));
      const spanH = Math.min(worldH, Math.max(worldH * (4 / h), rawSpanH));
      const wx0 = ((bounds.minX % worldW) + worldW) % worldW;
      const wy0 = ((bounds.minY % worldH) + worldH) % worldH;

      const xSegs: Array<[number, number]> =
        spanW >= worldW - 0.5
          ? [[0, w]]
          : wx0 + spanW <= worldW
            ? [[wx0 * sx, spanW * sx]]
            : [
                [wx0 * sx, (worldW - wx0) * sx],
                [0, (wx0 + spanW - worldW) * sx],
              ];
      const ySegs: Array<[number, number]> =
        spanH >= worldH - 0.5
          ? [[0, h]]
          : wy0 + spanH <= worldH
            ? [[wy0 * sy, spanH * sy]]
            : [
                [wy0 * sy, (worldH - wy0) * sy],
                [0, (wy0 + spanH - worldH) * sy],
              ];

      for (let xi = 0; xi < xSegs.length; xi++) {
        for (let yi = 0; yi < ySegs.length; yi++) {
          rects.push([xSegs[xi][0], ySegs[yi][0], xSegs[xi][1], ySegs[yi][1]]);
        }
      }
    }

    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#000000';
    for (let i = 0; i < rects.length; i++) {
      const [rx, ry, rw, rh] = rects[i];
      ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(2, rw - 1), Math.max(2, rh - 1));
    }
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#FFE600';
    for (let i = 0; i < rects.length; i++) {
      const [rx, ry, rw, rh] = rects[i];
      ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(2, rw - 1), Math.max(2, rh - 1));
    }

    // 4. Update zoom readout badge in DOM without triggering React state renders
    const zoomStr = `${viewport.zoom < 10 ? viewport.zoom.toFixed(1) : viewport.zoom.toFixed(0)}x`;
    if (zoomLabelRef.current && lastZoomTextRef.current !== zoomStr) {
      lastZoomTextRef.current = zoomStr;
      zoomLabelRef.current.textContent = zoomStr;
    }
  }, [engineRef, selectedCreatureIdRef, viewportRef]);

  useImperativeHandle(ref, () => ({ draw: drawMinimap }), [drawMinimap]);

  useEffect(() => {
    return () => {
      if (terrainCanvasRef.current) {
        terrainCanvasRef.current.width = 0;
        terrainCanvasRef.current.height = 0;
        terrainCanvasRef.current = null;
      }
      if (floraCanvasRef.current) {
        floraCanvasRef.current.width = 0;
        floraCanvasRef.current.height = 0;
        floraCanvasRef.current = null;
      }
      terrainCtxRef.current = null;
      floraCtxRef.current = null;
      terrainImageDataRef.current = null;
      floraImageDataRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!open) {
      draggingRef.current = false;
      ctxRef.current = null;
      lastDrawKeyRef.current = '';
      lastZoomTextRef.current = '';
      return;
    }

    const resetDrag = () => {
      draggingRef.current = false;
    };

    const onWheelNative = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.deltaY === 0) return;
      onZoomStep(e.deltaY < 0 ? 1.25 : 0.8);
      drawMinimap(true);
    };

    const sectionEl = sectionRef.current;
    sectionEl?.addEventListener('wheel', onWheelNative, { passive: false });
    window.addEventListener('blur', resetDrag);

    drawMinimap(true);
    return () => {
      sectionEl?.removeEventListener('wheel', onWheelNative);
      window.removeEventListener('blur', resetDrag);
    };
  }, [drawMinimap, onZoomStep, open]);

  const teleportFromClient = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      const engine = engineRef.current;
      if (!canvas || !engine) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const u = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const v = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
      onTeleport(u * engine.grid.width, v * engine.grid.height);
      drawMinimap(true);
    },
    [drawMinimap, engineRef, onTeleport],
  );

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    draggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without an active pointer ID
    }
    teleportFromClient(e.clientX, e.clientY);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (!draggingRef.current) return;
    teleportFromClient(e.clientX, e.clientY);
  };

  const handlePointerEnd = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    e.stopPropagation();
    if (!draggingRef.current) return;
    draggingRef.current = false;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors on detached synthetic events
    }
  };

  if (!open) {
    if (hiddenWhenIdle) {
      return null;
    }
    return (
      <button
        type="button"
        onClick={onToggle}
        data-testid="btn-toggle-minimap"
        aria-label="Open World Minimap (M)"
        title="Open World Minimap (M)"
        className="absolute right-3 bottom-3 z-20 brutal-btn-sm bg-[#FFE600] bg-dark-focus text-black px-2 py-1 text-[10px] font-bold uppercase tracking-wide"
      >
        MAP [M]
      </button>
    );
  }

  return (
    <section
      ref={sectionRef}
      aria-label="World Minimap"
      data-testid="world-minimap"
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className="es-panel-contain es-focus-inset absolute right-3 bottom-3 z-20 w-[208px] bg-white border-[3px] border-black brutal-shadow-sm select-none"
    >
      <div className="bg-[#FFE600] border-b-2 border-black px-1.5 py-1 flex items-center justify-between gap-1">
        <div className="flex items-center gap-1 min-w-0">
          <span className="text-[10px] font-bold uppercase tracking-wider text-black">MAP</span>
          <span
            ref={zoomLabelRef}
            data-testid="minimap-zoom-readout"
            className="border border-black bg-white text-black px-1 text-[10px] font-bold tabular-nums leading-tight"
          >
            1.0x
          </span>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              onZoomStep(0.8);
              drawMinimap(true);
            }}
            data-testid="btn-minimap-zoom-out"
            aria-label="Zoom out camera (-)"
            title="Zoom out (-)"
            className="brutal-btn-sm min-h-[24px] min-w-[24px] bg-white bg-dark-focus text-black px-1 py-0 text-[10px] font-bold leading-tight inline-flex items-center justify-center"
          >
            -
          </button>
          <button
            type="button"
            onClick={() => {
              onResetView();
              drawMinimap(true);
            }}
            data-testid="btn-minimap-reset"
            aria-label="Reset camera zoom 1:1 (0)"
            title="Reset zoom 1:1 (0)"
            className="brutal-btn-sm min-h-[24px] min-w-[24px] bg-white bg-dark-focus text-black px-1 py-0 text-[10px] font-bold leading-tight inline-flex items-center justify-center"
          >
            1:1
          </button>
          <button
            type="button"
            onClick={() => {
              onZoomStep(1.25);
              drawMinimap(true);
            }}
            data-testid="btn-minimap-zoom-in"
            aria-label="Zoom in camera (+)"
            title="Zoom in (+)"
            className="brutal-btn-sm min-h-[24px] min-w-[24px] bg-white bg-dark-focus text-black px-1 py-0 text-[10px] font-bold leading-tight inline-flex items-center justify-center"
          >
            +
          </button>
          <button
            type="button"
            onClick={onToggle}
            data-testid="btn-toggle-minimap"
            aria-label="Hide World Minimap (M)"
            title="Hide Minimap (M)"
            className="brutal-btn-sm min-h-[24px] min-w-[24px] bg-white bg-dark-focus text-black p-0.5 leading-none inline-flex items-center justify-center"
          >
            <X className="w-3 h-3" aria-hidden="true" />
          </button>
        </div>
      </div>
      <canvas
        ref={canvasRef}
        width={MINIMAP_CANVAS_WIDTH}
        height={MINIMAP_CANVAS_HEIGHT}
        data-testid="minimap-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onLostPointerCapture={handlePointerEnd}
        className="block w-[192px] h-[120px] cursor-crosshair bg-[#050811] touch-none"
      />
    </section>
  );
}));
