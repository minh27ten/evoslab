import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  MutableRefObject,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react';
import type { UiAudioCueKind } from '../audio/types.ts';
import { isProbeChanged } from '../core/uiFormatters.ts';
import type { CellProbe, SimulationEngine } from '../engine/index.ts';
import type { PointerWorldCursor } from '../renderer/OverlayRenderer.ts';
import type { ViewportController } from '../renderer/ViewportController.ts';
import type { BrushState } from '../renderer/types.ts';

export interface UseArenaPointerArgs {
  overlayCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  engineRef: MutableRefObject<SimulationEngine | null>;
  viewportRef: MutableRefObject<ViewportController | null>;
  brushRef: MutableRefObject<BrushState>;
  cursorRef: MutableRefObject<PointerWorldCursor>;
  dragModeRef: MutableRefObject<'none' | 'paint' | 'pan'>;
  lastMouseClientRef: MutableRefObject<{ x: number; y: number } | null>;
  followSelectedRef: MutableRefObject<boolean>;
  prevFollowPosRef: MutableRefObject<{ id: number; x: number; y: number } | null>;
  updatePointerWorldRef: MutableRefObject<(clientX: number, clientY: number) => void>;
  markPointerActivity: () => void;
  pauseTourOnUserAction: (silent?: boolean) => void;
  selectCreatureById: (id: number | null) => void;
  setFollowSelected: (follow: boolean) => void;
  setInspectorCompact: (compact: boolean) => void;
  showToast: (msg: string) => void;
  syncTelemetry: () => void;
  playUiCue?: (kind: UiAudioCueKind, sub?: string) => void;
}

export function useArenaPointer({
  overlayCanvasRef,
  engineRef,
  viewportRef,
  brushRef,
  cursorRef,
  dragModeRef,
  lastMouseClientRef,
  followSelectedRef,
  prevFollowPosRef,
  updatePointerWorldRef,
  markPointerActivity,
  pauseTourOnUserAction,
  selectCreatureById,
  setFollowSelected,
  setInspectorCompact,
  showToast,
  syncTelemetry,
  playUiCue,
}: UseArenaPointerArgs) {
  const lastPointerCssRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const activePointerIdRef = useRef<number | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchPrevRef = useRef<{ dist: number; cx: number; cy: number } | null>(null);
  const pendingTouchActionRef = useRef<{
    pointerId: number;
    clientX: number;
    clientY: number;
    shiftKey: boolean;
  } | null>(null);
  const maxTouchCountRef = useRef<number>(0);
  const lastProbeRef = useRef<CellProbe | null>(null);

  const [probe, setProbe] = useState<CellProbe | null>(null);
  const [isPanning, setIsPanning] = useState<boolean>(false);

  const commitProbeIfChanged = useCallback((next: CellProbe | null) => {
    if (!isProbeChanged(lastProbeRef.current, next)) {
      return;
    }
    lastProbeRef.current = next;
    setProbe(next);
  }, []);

  const updatePointerWorld = useCallback(
    (clientX: number, clientY: number) => {
      const canvas = overlayCanvasRef.current;
      const engine = engineRef.current;
      const viewport = viewportRef.current;
      if (!canvas || !engine || !viewport) return;
      const rect = canvas.getBoundingClientRect();
      const localX = clientX - rect.left;
      const localY = clientY - rect.top;
      const world = viewport.screenToWorld(localX, localY);

      cursorRef.current = {
        worldX: world.x,
        worldY: world.y,
        active: true,
      };

      if (
        world.x >= 0 &&
        world.x < engine.grid.width &&
        world.y >= 0 &&
        world.y < engine.grid.height
      ) {
        commitProbeIfChanged(engine.probe(world.x, world.y));
      } else {
        commitProbeIfChanged(null);
      }
    },
    [commitProbeIfChanged, cursorRef, engineRef, overlayCanvasRef, viewportRef],
  );
  updatePointerWorldRef.current = updatePointerWorld;

  const endAllPointerInteraction = useCallback(() => {
    activePointersRef.current.clear();
    pinchPrevRef.current = null;
    pendingTouchActionRef.current = null;
    maxTouchCountRef.current = 0;
    lastMouseClientRef.current = null;
    activePointerIdRef.current = null;
    dragModeRef.current = 'none';
    setIsPanning(false);
    cursorRef.current.active = false;
    commitProbeIfChanged(null);
  }, [commitProbeIfChanged, cursorRef, dragModeRef, lastMouseClientRef]);

  useEffect(() => {
    const onWindowBlur = () => {
      endAllPointerInteraction();
    };
    window.addEventListener('blur', onWindowBlur);
    return () => window.removeEventListener('blur', onWindowBlur);
  }, [endAllPointerInteraction]);

  // Non-passive wheel zoom listener so mouse wheel never scrolls an embed host (e.g. itch.io iframe)
  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    const viewport = viewportRef.current;
    if (!canvas || !viewport) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (!Number.isFinite(e.deltaY) || e.deltaY === 0) return;
      markPointerActivity();
      pauseTourOnUserAction();
      const rect = canvas.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      const dy =
        e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      const step = Math.min(2, Math.max(-2, dy / 100));
      const factor = Math.pow(1.12, -step);
      viewport.zoomAt(factor, localX, localY);
      updatePointerWorld(e.clientX, e.clientY);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, [markPointerActivity, overlayCanvasRef, pauseTourOnUserAction, updatePointerWorld, viewportRef]);

  const executeCanvasPrimaryAction = useCallback(
    (clientX: number, clientY: number, shiftKey: boolean, allowContinuousPaint: boolean) => {
      const engine = engineRef.current;
      const viewport = viewportRef.current;
      if (!engine || !viewport) return;

      updatePointerWorld(clientX, clientY);
      const cur = cursorRef.current;
      const inBounds =
        cur.worldX >= 0 &&
        cur.worldX < engine.grid.width &&
        cur.worldY >= 0 &&
        cur.worldY < engine.grid.height;

      if (brushRef.current.tool === 'probe' || shiftKey) {
        if (!inBounds) {
          if (brushRef.current.tool === 'probe') {
            selectCreatureById(null);
          }
          return;
        }
        const scale = Math.max(0.25, viewport.getTransform().scale);
        const pickR = Math.min(18, Math.max(1.2, 16 / scale));
        const picked = engine.findCreatureAt(cur.worldX, cur.worldY, pickR);
        if (picked) {
          pauseTourOnUserAction(true);
          setInspectorCompact(false);
          selectCreatureById(picked.id);
          playUiCue?.('select');
        } else if (brushRef.current.tool === 'probe') {
          selectCreatureById(null);
          playUiCue?.('deselect');
        }
        return;
      }

      if (brushRef.current.tool === 'spawn_creature') {
        if (inBounds) {
          const spawned = engine.spawnCreatureAt(cur.worldX, cur.worldY);
          if (spawned) {
            selectCreatureById(spawned.id);
            playUiCue?.('spawn');
          } else {
            showToast('Cannot spawn organism here (rock obstacle or population cap reached).');
          }
          syncTelemetry();
        }
        return;
      }

      if (brushRef.current.tool === 'spawn_object') {
        if (inBounds) {
          const placed = engine.spawnRigidObjectAt(cur.worldX, cur.worldY);
          if (placed) {
            playUiCue?.('spawn');
          } else {
            showToast('Cannot place obstacle here (rock obstacle or object limit reached).');
          }
          syncTelemetry();
        }
        return;
      }

      if (allowContinuousPaint) {
        pauseTourOnUserAction();
        dragModeRef.current = 'paint';
      }
      if (inBounds) {
        engine.applyBrush({
          channel: brushRef.current.tool,
          worldX: cur.worldX,
          worldY: cur.worldY,
          radius: brushRef.current.radius,
          strength: brushRef.current.strength * 0.55,
        });
        playUiCue?.('brush', brushRef.current.tool);
        syncTelemetry();
      }
    },
    [brushRef, cursorRef, dragModeRef, engineRef, pauseTourOnUserAction, playUiCue, selectCreatureById, showToast, syncTelemetry, updatePointerWorld, viewportRef],
  );

  const handleCanvasDoubleClick = useCallback((e: ReactMouseEvent<HTMLCanvasElement>) => {
    const engine = engineRef.current;
    const viewport = viewportRef.current;
    if (!engine || !viewport) return;
    if (brushRef.current.tool !== 'probe') return;

    markPointerActivity();
    updatePointerWorld(e.clientX, e.clientY);
    const cur = cursorRef.current;
    if (
      cur.worldX < 0 ||
      cur.worldX >= engine.grid.width ||
      cur.worldY < 0 ||
      cur.worldY >= engine.grid.height
    ) {
      return;
    }
    const scale = Math.max(0.25, viewport.getTransform().scale);
    const pickR = Math.min(18, Math.max(1.2, 16 / scale));
    const picked = engine.findCreatureAt(cur.worldX, cur.worldY, pickR);
    if (!picked) return;

    pauseTourOnUserAction(true);
    selectCreatureById(picked.id);
    playUiCue?.('select');
    setInspectorCompact(true);
    followSelectedRef.current = true;
    setFollowSelected(true);
    prevFollowPosRef.current = null;
    const t = viewport.getTransform();
    const baseScale = t.scale / Math.max(1e-6, viewport.zoom);
    const targetZoom = Math.min(
      viewport.maxZoom * 0.6,
      Math.max(2.5, 16 / Math.max(0.1, baseScale)),
    );
    viewport.setZoomLevel(targetZoom, viewport.viewWidth * 0.5, viewport.viewHeight * 0.5, false);
    viewport.centerOn(picked.x, picked.y, false);
  }, [
    brushRef,
    cursorRef,
    engineRef,
    followSelectedRef,
    markPointerActivity,
    pauseTourOnUserAction,
    playUiCue,
    prevFollowPosRef,
    selectCreatureById,
    setFollowSelected,
    setInspectorCompact,
    updatePointerWorld,
    viewportRef,
  ]);

  const handlePointerDown = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = overlayCanvasRef.current;
    const engine = engineRef.current;
    const viewport = viewportRef.current;
    if (!canvas || !engine || !viewport) return;
    markPointerActivity();

    if (document.activeElement instanceof HTMLElement && document.activeElement !== canvas) {
      document.activeElement.blur();
    }
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic/unsupported pointer capture errors
    }

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (e.pointerType === 'touch') {
      maxTouchCountRef.current = Math.max(maxTouchCountRef.current, activePointersRef.current.size);
    }
    if (activePointersRef.current.size === 2) {
      pauseTourOnUserAction();
      pendingTouchActionRef.current = null;
      const pts = Array.from(activePointersRef.current.values());
      const rect = canvas.getBoundingClientRect();
      const cx = (pts[0].x + pts[1].x) * 0.5 - rect.left;
      const cy = (pts[0].y + pts[1].y) * 0.5 - rect.top;
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchPrevRef.current = { dist, cx, cy };
      activePointerIdRef.current = null;
      followSelectedRef.current = false;
      setFollowSelected(false);
      dragModeRef.current = 'pan';
      setIsPanning(true);
      return;
    }
    if (activePointersRef.current.size > 2) {
      pendingTouchActionRef.current = null;
      return;
    }

    activePointerIdRef.current = e.pointerId;
    lastPointerCssRef.current = { x: e.clientX, y: e.clientY };
    if (e.pointerType === 'mouse') {
      lastMouseClientRef.current = { x: e.clientX, y: e.clientY };
    }
    updatePointerWorld(e.clientX, e.clientY);

    const isPanAction = e.button === 1 || e.button === 2 || e.altKey;
    if (isPanAction) {
      if (e.button === 1) {
        e.preventDefault();
      }
      pauseTourOnUserAction();
      followSelectedRef.current = false;
      setFollowSelected(false);
      dragModeRef.current = 'pan';
      setIsPanning(true);
      return;
    }

    if (e.button === 0) {
      if (e.pointerType === 'touch') {
        pendingTouchActionRef.current = {
          pointerId: e.pointerId,
          clientX: e.clientX,
          clientY: e.clientY,
          shiftKey: e.shiftKey,
        };
        return;
      }
      executeCanvasPrimaryAction(e.clientX, e.clientY, e.shiftKey, true);
    }
  }, [
    dragModeRef,
    engineRef,
    executeCanvasPrimaryAction,
    followSelectedRef,
    lastMouseClientRef,
    markPointerActivity,
    overlayCanvasRef,
    pauseTourOnUserAction,
    setFollowSelected,
    updatePointerWorld,
    viewportRef,
  ]);

  const handlePointerMove = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = overlayCanvasRef.current;
    const viewport = viewportRef.current;
    if (!canvas || !viewport) return;
    markPointerActivity();

    if (e.pointerType === 'mouse') {
      lastMouseClientRef.current = { x: e.clientX, y: e.clientY };
    }
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (activePointersRef.current.size >= 2) {
      pendingTouchActionRef.current = null;
      const pts = Array.from(activePointersRef.current.values());
      const rect = canvas.getBoundingClientRect();
      const cx = (pts[0].x + pts[1].x) * 0.5 - rect.left;
      const cy = (pts[0].y + pts[1].y) * 0.5 - rect.top;
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const prev = pinchPrevRef.current;
      if (prev) {
        const dcx = cx - prev.cx;
        const dcy = cy - prev.cy;
        if (dcx !== 0 || dcy !== 0) {
          viewport.panBy(dcx, dcy);
        }
        if (prev.dist > 4 && dist > 4) {
          viewport.zoomAt(dist / prev.dist, cx, cy, true);
        }
      }
      pinchPrevRef.current = { dist, cx, cy };
      return;
    }

    const pendingTouch = pendingTouchActionRef.current;
    if (pendingTouch && pendingTouch.pointerId === e.pointerId) {
      const moved = Math.hypot(e.clientX - pendingTouch.clientX, e.clientY - pendingTouch.clientY);
      if (moved > 6) {
        pendingTouchActionRef.current = null;
        if (
          brushRef.current.tool !== 'probe' &&
          brushRef.current.tool !== 'spawn_creature' &&
          brushRef.current.tool !== 'spawn_object' &&
          !pendingTouch.shiftKey
        ) {
          pauseTourOnUserAction();
          dragModeRef.current = 'paint';
          const engine = engineRef.current;
          updatePointerWorld(e.clientX, e.clientY);
          const cur = cursorRef.current;
          if (
            engine &&
            cur.active &&
            cur.worldX >= 0 &&
            cur.worldX < engine.grid.width &&
            cur.worldY >= 0 &&
            cur.worldY < engine.grid.height
          ) {
            engine.applyBrush({
              channel: brushRef.current.tool,
              worldX: cur.worldX,
              worldY: cur.worldY,
              radius: brushRef.current.radius,
              strength: brushRef.current.strength * 0.55,
            });
            playUiCue?.('brush', brushRef.current.tool);
            syncTelemetry();
          }
          return;
        }
      }
    }

    if (dragModeRef.current !== 'none' && e.pointerType === 'mouse' && e.buttons === 0) {
      endAllPointerInteraction();
      lastMouseClientRef.current = { x: e.clientX, y: e.clientY };
      updatePointerWorld(e.clientX, e.clientY);
      return;
    }

    if (dragModeRef.current === 'pan') {
      if (activePointerIdRef.current !== null && activePointerIdRef.current !== e.pointerId) {
        return;
      }
      const dx = e.clientX - lastPointerCssRef.current.x;
      const dy = e.clientY - lastPointerCssRef.current.y;
      lastPointerCssRef.current = { x: e.clientX, y: e.clientY };
      viewport.panBy(dx, dy);
      return;
    }
    updatePointerWorld(e.clientX, e.clientY);
  }, [
    brushRef,
    cursorRef,
    dragModeRef,
    endAllPointerInteraction,
    engineRef,
    lastMouseClientRef,
    markPointerActivity,
    overlayCanvasRef,
    pauseTourOnUserAction,
    playUiCue,
    syncTelemetry,
    updatePointerWorld,
    viewportRef,
  ]);

  const finishPointerRelease = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (
      !activePointersRef.current.has(e.pointerId) &&
      activePointerIdRef.current === null &&
      dragModeRef.current === 'none' &&
      !pendingTouchActionRef.current
    ) {
      return;
    }
    activePointersRef.current.delete(e.pointerId);

    const pendingTouch = pendingTouchActionRef.current;
    if (pendingTouch && pendingTouch.pointerId === e.pointerId) {
      pendingTouchActionRef.current = null;
      if (activePointersRef.current.size === 0 && maxTouchCountRef.current === 1) {
        executeCanvasPrimaryAction(pendingTouch.clientX, pendingTouch.clientY, pendingTouch.shiftKey, false);
      }
    }

    if (activePointersRef.current.size >= 2) {
      const canvas = overlayCanvasRef.current;
      const pts = Array.from(activePointersRef.current.values());
      const rect = canvas?.getBoundingClientRect();
      const cx = (pts[0].x + pts[1].x) * 0.5 - (rect?.left ?? 0);
      const cy = (pts[0].y + pts[1].y) * 0.5 - (rect?.top ?? 0);
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      pinchPrevRef.current = { dist, cx, cy };
      dragModeRef.current = 'pan';
      setIsPanning(true);
      return;
    }

    pinchPrevRef.current = null;
    if (activePointersRef.current.size === 0) {
      maxTouchCountRef.current = 0;
    }
    if (
      activePointersRef.current.size === 0 ||
      activePointerIdRef.current === null ||
      activePointerIdRef.current === e.pointerId
    ) {
      activePointerIdRef.current = null;
      dragModeRef.current = 'none';
      setIsPanning(false);
      if (e.pointerType !== 'mouse') {
        cursorRef.current.active = false;
        commitProbeIfChanged(null);
      } else {
        const canvas = overlayCanvasRef.current;
        if (canvas) {
          const rect = canvas.getBoundingClientRect();
          if (
            e.clientX < rect.left ||
            e.clientX > rect.right ||
            e.clientY < rect.top ||
            e.clientY > rect.bottom
          ) {
            lastMouseClientRef.current = null;
            cursorRef.current.active = false;
            commitProbeIfChanged(null);
          } else {
            lastMouseClientRef.current = { x: e.clientX, y: e.clientY };
            updatePointerWorld(e.clientX, e.clientY);
          }
        }
      }
    }
  }, [
    commitProbeIfChanged,
    cursorRef,
    dragModeRef,
    executeCanvasPrimaryAction,
    lastMouseClientRef,
    overlayCanvasRef,
    updatePointerWorld,
  ]);

  const handlePointerUp = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = overlayCanvasRef.current;
    try {
      if (canvas && canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore release errors when pointer was already invalidated
    }
    finishPointerRelease(e);
  }, [finishPointerRelease, overlayCanvasRef]);

  const handleLostPointerCapture = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    finishPointerRelease(e);
  }, [finishPointerRelease]);

  const handlePointerLeave = useCallback(() => {
    if (dragModeRef.current === 'none') {
      lastMouseClientRef.current = null;
      cursorRef.current.active = false;
      commitProbeIfChanged(null);
    }
  }, [commitProbeIfChanged, cursorRef, dragModeRef, lastMouseClientRef]);

  return {
    probe,
    isPanning,
    commitProbeIfChanged,
    updatePointerWorld,
    handleCanvasDoubleClick,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleLostPointerCapture,
    handlePointerLeave,
  };
}
