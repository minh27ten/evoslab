import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { UiAudioCueKind } from '../audio/types.ts';
import {
  evaluateTerrariumDispatch,
  findMostInfectedHost,
  pickTourShot,
  type TerrariumDispatch,
  type TourShot,
} from '../core/terrariumObserver.ts';
import type { SimulationEngine, TelemetrySnapshot } from '../engine/index.ts';
import type { ViewportController } from '../renderer/ViewportController.ts';

const DISPATCH_DURATION_MS = 5500;

export interface UseTerrariumObserverArgs {
  initialDispatchEnabled: boolean;
  engineRef: MutableRefObject<SimulationEngine | null>;
  viewportRef: MutableRefObject<ViewportController | null>;
  resizeCanvasesRef: MutableRefObject<(() => void) | null>;
  mountedRef: MutableRefObject<boolean>;
  prevFollowPosRef: MutableRefObject<{ id: number; x: number; y: number } | null>;
  followSelectedRef: MutableRefObject<boolean>;
  lastPointerActivityMsRef: MutableRefObject<number>;
  idleHiddenCursorRef: MutableRefObject<boolean>;
  lastRenderAlphaRef: MutableRefObject<number>;
  renderSceneFrameRef: MutableRefObject<(alpha: number, nowSec: number, forceRedraw?: boolean) => void>;
  setCursorIdle: (idle: boolean) => void;
  setFollowSelected: (follow: boolean) => void;
  setInspectorCompact: (compact: boolean) => void;
  selectCreatureById: (id: number | null) => void;
  showToast: (msg: string) => void;
  onGlassModeChange?: (nextGlass: boolean) => void;
  playUiCue?: (kind: UiAudioCueKind) => void;
}

export function useTerrariumObserver({
  initialDispatchEnabled,
  engineRef,
  viewportRef,
  resizeCanvasesRef,
  mountedRef,
  prevFollowPosRef,
  followSelectedRef,
  lastPointerActivityMsRef,
  idleHiddenCursorRef,
  lastRenderAlphaRef,
  renderSceneFrameRef,
  setCursorIdle,
  setFollowSelected,
  setInspectorCompact,
  selectCreatureById,
  showToast,
  onGlassModeChange,
  playUiCue,
}: UseTerrariumObserverArgs) {
  const [glassMode, setGlassMode] = useState<boolean>(false);
  const glassModeRef = useRef<boolean>(false);
  glassModeRef.current = glassMode;
  const [glassDockHovered, setGlassDockHovered] = useState<boolean>(false);
  const [glassDockIdle, setGlassDockIdle] = useState<boolean>(false);
  const glassDockIdleRef = useRef<boolean>(false);

  const [tourActive, setTourActive] = useState<boolean>(false);
  const tourActiveRef = useRef<boolean>(false);
  tourActiveRef.current = tourActive;
  const [tourLabel, setTourLabel] = useState<string | null>(null);
  const [tourShortTag, setTourShortTag] = useState<string | null>(null);
  const tourShotIndexRef = useRef<number>(0);
  const tourLastSwitchMsRef = useRef<number>(0);
  const tourPrevShotRef = useRef<TourShot | null>(null);
  const applyTourShotRef = useRef<(nowMs: number) => void>(() => {});

  const [dispatchEnabled, setDispatchEnabled] = useState<boolean>(initialDispatchEnabled);
  const dispatchEnabledRef = useRef<boolean>(initialDispatchEnabled);
  dispatchEnabledRef.current = dispatchEnabled;
  const [dispatch, setDispatch] = useState<TerrariumDispatch | null>(null);
  const prevDispatchTelemetryRef = useRef<TelemetrySnapshot | null>(null);
  const lastDispatchMsRef = useRef<number>(0);
  const dispatchIdRef = useRef<number>(1);
  const dispatchTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (dispatchTimerRef.current !== null) {
        window.clearTimeout(dispatchTimerRef.current);
      }
    };
  }, []);

  const clearDispatchBanner = useCallback(() => {
    if (dispatchTimerRef.current !== null) {
      window.clearTimeout(dispatchTimerRef.current);
      dispatchTimerRef.current = null;
    }
    setDispatch(null);
  }, []);

  const evaluateAndEmitDispatch = useCallback((prevTel: TelemetrySnapshot, tel: TelemetrySnapshot) => {
    const engine = engineRef.current;
    if (!engine || !dispatchEnabledRef.current || engine.paused) return;
    const nowMs = performance.now();
    const nextDispatch = evaluateTerrariumDispatch({
      prev: prevTel,
      next: tel,
      creatures: engine.creatures,
      worldW: engine.grid.width,
      worldH: engine.grid.height,
      nowMs,
      lastEmitMs: lastDispatchMsRef.current,
      nextId: dispatchIdRef.current,
    });
    if (nextDispatch) {
      dispatchIdRef.current += 1;
      lastDispatchMsRef.current = nowMs;
      if (dispatchTimerRef.current !== null) {
        window.clearTimeout(dispatchTimerRef.current);
      }
      setDispatch(nextDispatch);
      playUiCue?.('dispatch');
      dispatchTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          setDispatch(null);
        }
        dispatchTimerRef.current = null;
      }, DISPATCH_DURATION_MS);
    }
  }, [engineRef, mountedRef, playUiCue]);

  const pauseTourOnUserAction = useCallback(
    (silent = false) => {
      if (!tourActiveRef.current) return;
      tourActiveRef.current = false;
      setTourActive(false);
      setTourLabel(null);
      setTourShortTag(null);
      tourPrevShotRef.current = null;
      if (!silent) {
        showToast('TOUR PAUSED');
      }
    },
    [showToast],
  );

  const resetObserverOnWorldChange = useCallback(() => {
    prevDispatchTelemetryRef.current = null;
    clearDispatchBanner();
    if (tourActiveRef.current) {
      tourActiveRef.current = false;
      setTourActive(false);
      setTourLabel(null);
      setTourShortTag(null);
      tourPrevShotRef.current = null;
    }
  }, [clearDispatchBanner]);

  const applyTourShot = useCallback(
    (nowMs: number) => {
      const engine = engineRef.current;
      const viewport = viewportRef.current;
      if (!engine || !viewport) return;
      const t = viewport.getTransform();
      const baseScale = t.scale / Math.max(1e-6, viewport.zoom);
      const shot = pickTourShot({
        creatures: engine.creatures,
        disturbance: engine.grid.disturbance,
        worldW: engine.grid.width,
        worldH: engine.grid.height,
        tick: engine.tick,
        baseScale,
        maxZoom: viewport.maxZoom,
        prevShot: tourPrevShotRef.current,
        shotIndex: tourShotIndexRef.current,
      });
      tourShotIndexRef.current += 1;
      tourLastSwitchMsRef.current = nowMs;
      tourPrevShotRef.current = shot;
      setTourLabel(shot.label);
      setTourShortTag(shot.shortTag);

      if (shot.creatureId !== null) {
        selectCreatureById(shot.creatureId);
        setInspectorCompact(true);
        followSelectedRef.current = true;
        setFollowSelected(true);
        prevFollowPosRef.current = null;
      } else {
        followSelectedRef.current = false;
        setFollowSelected(false);
        prevFollowPosRef.current = null;
        selectCreatureById(null);
      }
      viewport.setZoomLevel(
        shot.targetZoom,
        viewport.viewWidth * 0.5,
        viewport.viewHeight * 0.5,
        false,
      );
      viewport.centerOn(shot.worldX, shot.worldY, false);
    },
    [engineRef, followSelectedRef, prevFollowPosRef, selectCreatureById, setFollowSelected, setInspectorCompact, viewportRef],
  );
  applyTourShotRef.current = applyTourShot;

  const handleToggleTour = useCallback(() => {
    if (tourActiveRef.current) {
      pauseTourOnUserAction(true);
      showToast('Auto-Tour paused.');
      return;
    }
    tourActiveRef.current = true;
    setTourActive(true);
    tourShotIndexRef.current = 0;
    tourPrevShotRef.current = null;
    applyTourShot(performance.now());
    playUiCue?.('tour_cut');
    showToast('Auto-Tour nature camera active (A to pause).');
  }, [applyTourShot, pauseTourOnUserAction, playUiCue, showToast]);

  const handleNextTourShot = useCallback(() => {
    if (tourActiveRef.current) {
      applyTourShot(performance.now());
      playUiCue?.('tour_cut');
      return;
    }
    tourActiveRef.current = true;
    setTourActive(true);
    tourShotIndexRef.current = 0;
    tourPrevShotRef.current = null;
    applyTourShot(performance.now());
    playUiCue?.('tour_cut');
    showToast('Auto-Tour nature camera active (N: next, A: pause).');
  }, [applyTourShot, playUiCue, showToast]);

  const handleToggleGlass = useCallback(() => {
    const next = !glassModeRef.current;
    glassModeRef.current = next;
    setGlassMode(next);
    setGlassDockHovered(false);
    glassDockIdleRef.current = false;
    setGlassDockIdle(false);
    onGlassModeChange?.(next);
    lastPointerActivityMsRef.current = performance.now();
    if (idleHiddenCursorRef.current) {
      idleHiddenCursorRef.current = false;
      setCursorIdle(false);
    }
    viewportRef.current?.setFitMargin(next ? 0.99 : 0.94);
    requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      resizeCanvasesRef.current?.();
      renderSceneFrameRef.current(lastRenderAlphaRef.current, performance.now() / 1000, true);
    });
    playUiCue?.(next ? 'glass_in' : 'glass_out');
    showToast(next ? 'Terrarium Glass mode (Z or Esc to exit).' : 'Exited Glass mode.');
  }, [
    idleHiddenCursorRef,
    lastPointerActivityMsRef,
    lastRenderAlphaRef,
    mountedRef,
    onGlassModeChange,
    playUiCue,
    renderSceneFrameRef,
    resizeCanvasesRef,
    setCursorIdle,
    showToast,
    viewportRef,
  ]);

  const handleDispatchJump = useCallback(() => {
    const curr = dispatch;
    const viewport = viewportRef.current;
    const engine = engineRef.current;
    if (!curr || !viewport || !engine) return;
    pauseTourOnUserAction(true);
    const t = viewport.getTransform();
    const baseScale = t.scale / Math.max(1e-6, viewport.zoom);
    if (curr.creatureId !== null && engine.getCreatureInspection(curr.creatureId)) {
      selectCreatureById(curr.creatureId);
      setInspectorCompact(true);
      followSelectedRef.current = true;
      setFollowSelected(true);
      prevFollowPosRef.current = null;
      const targetZoom = Math.min(
        viewport.maxZoom * 0.55,
        Math.max(2.5, 16 / Math.max(0.1, baseScale)),
      );
      viewport.setZoomLevel(targetZoom, viewport.viewWidth * 0.5, viewport.viewHeight * 0.5, false);
      viewport.centerOn(curr.worldX, curr.worldY, false);
    } else {
      followSelectedRef.current = false;
      setFollowSelected(false);
      prevFollowPosRef.current = null;
      const targetZoom =
        curr.kind === 'shock'
          ? Math.min(viewport.maxZoom * 0.55, Math.max(1.5, 4.0 / Math.max(0.1, baseScale)))
          : 1.05;
      viewport.setZoomLevel(targetZoom, viewport.viewWidth * 0.5, viewport.viewHeight * 0.5, false);
      viewport.centerOn(curr.worldX, curr.worldY, false);
    }
    clearDispatchBanner();
  }, [
    clearDispatchBanner,
    dispatch,
    engineRef,
    followSelectedRef,
    pauseTourOnUserAction,
    prevFollowPosRef,
    selectCreatureById,
    setFollowSelected,
    setInspectorCompact,
    viewportRef,
  ]);

  const handleMuteDispatch = useCallback(() => {
    setDispatchEnabled(false);
    clearDispatchBanner();
    showToast('Terrarium dispatches muted.');
  }, [clearDispatchBanner, showToast]);

  const handleUnmuteDispatch = useCallback(() => {
    setDispatchEnabled(true);
    showToast('Terrarium dispatches enabled.');
  }, [showToast]);

  const handleJumpToShock = useCallback(() => {
    const engine = engineRef.current;
    const viewport = viewportRef.current;
    if (!engine || !viewport) return;
    const dist = engine.grid.disturbance;
    if (dist.kind === 'none') return;
    pauseTourOnUserAction(true);
    followSelectedRef.current = false;
    setFollowSelected(false);
    prevFollowPosRef.current = null;
    const t = viewport.getTransform();
    const baseScale = t.scale / Math.max(1e-6, viewport.zoom);
    const targetZoom = Math.min(
      viewport.maxZoom * 0.55,
      Math.max(1.5, 4.0 / Math.max(0.1, baseScale)),
    );
    const cx = Number.isFinite(dist.centerX) ? dist.centerX! : engine.grid.width * 0.5;
    const cy = Number.isFinite(dist.centerY) ? dist.centerY! : engine.grid.height * 0.5;
    viewport.setZoomLevel(targetZoom, viewport.viewWidth * 0.5, viewport.viewHeight * 0.5, false);
    viewport.centerOn(cx, cy, false);
  }, [engineRef, followSelectedRef, pauseTourOnUserAction, prevFollowPosRef, setFollowSelected, viewportRef]);

  const handleJumpToOutbreak = useCallback(() => {
    const engine = engineRef.current;
    const viewport = viewportRef.current;
    if (!engine || !viewport) return;
    const host = findMostInfectedHost(engine.creatures);
    if (!host) {
      showToast('No infected hosts currently active.');
      return;
    }
    pauseTourOnUserAction(true);
    const t = viewport.getTransform();
    const baseScale = t.scale / Math.max(1e-6, viewport.zoom);
    selectCreatureById(host.id);
    setInspectorCompact(true);
    followSelectedRef.current = true;
    setFollowSelected(true);
    prevFollowPosRef.current = null;
    const targetZoom = Math.min(
      viewport.maxZoom * 0.55,
      Math.max(2.5, 16 / Math.max(0.1, baseScale)),
    );
    viewport.setZoomLevel(targetZoom, viewport.viewWidth * 0.5, viewport.viewHeight * 0.5, false);
    viewport.centerOn(host.x, host.y, false);
  }, [
    engineRef,
    followSelectedRef,
    pauseTourOnUserAction,
    prevFollowPosRef,
    selectCreatureById,
    setFollowSelected,
    setInspectorCompact,
    showToast,
    viewportRef,
  ]);

  return {
    glassMode,
    glassModeRef,
    glassDockHovered,
    setGlassDockHovered,
    glassDockIdle,
    glassDockIdleRef,
    setGlassDockIdle,
    tourActive,
    tourActiveRef,
    tourLabel,
    tourShortTag,
    tourLastSwitchMsRef,
    applyTourShotRef,
    dispatchEnabled,
    dispatch,
    prevDispatchTelemetryRef,
    clearDispatchBanner,
    evaluateAndEmitDispatch,
    pauseTourOnUserAction,
    resetObserverOnWorldChange,
    handleToggleTour,
    handleNextTourShot,
    handleToggleGlass,
    handleDispatchJump,
    handleMuteDispatch,
    handleUnmuteDispatch,
    handleJumpToShock,
    handleJumpToOutbreak,
  };
}
