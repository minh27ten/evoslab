import { useCallback, useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import {
  computeBioEventRateScale,
  computeStereoPanAndGain,
  type BioEventRateScale,
  type StereoPanAndGain,
} from '../audio/audioMath.ts';
import type { TerrariumAudioEngine } from '../audio/TerrariumAudioEngine.ts';
import type { AmbientFrameState, BioAudioEvent, BioAudioEventKind } from '../audio/types.ts';
import {
  IS_EMBEDDED_IFRAME,
  computeCanvasBadgeOffsets,
  getDefaultDprCap,
  type CanvasBadgeOffsetOptions,
  type CanvasBadgeOffsets,
} from '../core/uiFormatters.ts';
import {
  BASE_SIM_TPS,
  SimulationEngine,
  TERRAIN_NAMES,
  computeCircadianState,
  computeSeasonState,
} from '../engine/index.ts';
import type { BrushOp, CircadianState, Creature, RigidObject, SeasonState, TerrainCode } from '../engine/index.ts';
import { OverlayRenderer } from '../renderer/OverlayRenderer.ts';
import type { OverlayCycleMeta, PointerWorldCursor } from '../renderer/OverlayRenderer.ts';
import { ViewportController } from '../renderer/ViewportController.ts';
import type { VisibleWorldBounds, WorldScreenTransform } from '../renderer/ViewportController.ts';
import {
  VisualStateTracker,
  interpolateCreatureX,
  interpolateCreatureY,
} from '../renderer/VisualStateTracker.ts';
import { WebGLFieldRenderer } from '../renderer/WebGLFieldRenderer.ts';
import type {
  BrushState,
  LayerVisibility,
  LodLevel,
  RendererMode,
  VisualPreset,
} from '../renderer/types.ts';
import type { WorldMinimapHandle } from '../components/WorldMinimap.tsx';

const BASE_TPS = BASE_SIM_TPS;
const MAX_TICKS_PER_FRAME = 18;
const MAX_SIM_STEP_MS = 10;
const HUD_SYNC_INTERVAL_MS = 250;
const AUDIO_AMBIENT_INTERVAL_MS = 80;
const TOUR_INTERVAL_MS = 16_000;
const IDLE_CURSOR_HIDE_MS = 2500;
const GLASS_DOCK_IDLE_MS = 3000;
const IDLE_HIDDEN_CURSOR: PointerWorldCursor = { worldX: 0, worldY: 0, active: false };

export interface UseArenaRendererLoopArgs {
  containerRef: MutableRefObject<HTMLDivElement | null>;
  fieldCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  overlayCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  engineRef: MutableRefObject<SimulationEngine | null>;
  viewportRef: MutableRefObject<ViewportController | null>;
  trackerRef: MutableRefObject<VisualStateTracker | null>;
  minimapRef: MutableRefObject<WorldMinimapHandle | null>;
  audioEngineRef: MutableRefObject<TerrariumAudioEngine | null>;
  fieldRendererRef: MutableRefObject<WebGLFieldRenderer | null>;
  overlayRendererRef: MutableRefObject<OverlayRenderer | null>;
  resizeCanvasesRef: MutableRefObject<(() => void) | null>;
  dprRef: MutableRefObject<number>;
  layersRef: MutableRefObject<LayerVisibility>;
  brushRef: MutableRefObject<BrushState>;
  cursorRef: MutableRefObject<PointerWorldCursor>;
  visualPresetRef: MutableRefObject<VisualPreset>;
  selectedCreatureIdRef: MutableRefObject<number | null>;
  followSelectedRef: MutableRefObject<boolean>;
  inspectorCompactRef: MutableRefObject<boolean>;
  compactPillWidthRef?: MutableRefObject<number>;
  glassModeRef: MutableRefObject<boolean>;
  glassDockIdleRef: MutableRefObject<boolean>;
  metaOpenRef: MutableRefObject<boolean>;
  tourActiveRef: MutableRefObject<boolean>;
  tourLastSwitchMsRef: MutableRefObject<number>;
  applyTourShotRef: MutableRefObject<(nowMs: number) => void>;
  slowMoRef: MutableRefObject<boolean>;
  resetAccumulatorRef: MutableRefObject<boolean>;
  lastRenderAlphaRef: MutableRefObject<number>;
  lastPointerActivityMsRef: MutableRefObject<number>;
  idleHiddenCursorRef: MutableRefObject<boolean>;
  isFullscreenRef: MutableRefObject<boolean>;
  lastMouseClientRef: MutableRefObject<{ x: number; y: number } | null>;
  dragModeRef: MutableRefObject<'none' | 'paint' | 'pan'>;
  prevFollowPosRef: MutableRefObject<{ id: number; x: number; y: number } | null>;
  mountedRef: MutableRefObject<boolean>;
  updatePointerWorldRef: MutableRefObject<(clientX: number, clientY: number) => void>;
  renderSceneFrameRef: MutableRefObject<(alpha: number, nowSec: number, forceRedraw?: boolean) => void>;
  setRendererMode: (mode: RendererMode) => void;
  setFps: (fps: number) => void;
  setTps: (tps: number) => void;
  setCursorIdle: (idle: boolean) => void;
  setGlassDockIdle: (idle: boolean) => void;
  setLodLevel: (lod: LodLevel) => void;
  setActiveParticles: (count: number) => void;
  lastHudTickRef: MutableRefObject<number>;
  syncTelemetryRef: MutableRefObject<() => void>;
  showToast: (msg: string) => void;
}

export function useArenaRendererLoop({
  containerRef,
  fieldCanvasRef,
  overlayCanvasRef,
  engineRef,
  viewportRef,
  trackerRef,
  minimapRef,
  audioEngineRef,
  fieldRendererRef,
  overlayRendererRef,
  resizeCanvasesRef,
  dprRef,
  layersRef,
  brushRef,
  cursorRef,
  visualPresetRef,
  selectedCreatureIdRef,
  followSelectedRef,
  inspectorCompactRef,
  compactPillWidthRef,
  glassModeRef,
  glassDockIdleRef,
  metaOpenRef,
  tourActiveRef,
  tourLastSwitchMsRef,
  applyTourShotRef,
  slowMoRef,
  resetAccumulatorRef,
  lastRenderAlphaRef,
  lastPointerActivityMsRef,
  idleHiddenCursorRef,
  isFullscreenRef,
  lastMouseClientRef,
  dragModeRef,
  prevFollowPosRef,
  mountedRef,
  updatePointerWorldRef,
  renderSceneFrameRef,
  setRendererMode,
  setFps,
  setTps,
  setCursorIdle,
  setGlassDockIdle,
  setLodLevel,
  setActiveParticles,
  lastHudTickRef,
  syncTelemetryRef,
  showToast,
}: UseArenaRendererLoopArgs) {
  const dprScaleCapRef = useRef<number>(getDefaultDprCap(IS_EMBEDDED_IFRAME));
  const lowFpsStreakRef = useRef<number>(0);
  const highFpsStreakRef = useRef<number>(0);
  const skipSimNextFrameRef = useRef<boolean>(false);
  const fpsRef = useRef<number>(60);
  const lodRef = useRef<LodLevel>(1);
  const lastHudLodRef = useRef<LodLevel>(1);
  const lastHudParticlesRef = useRef<number>(0);
  const seasonScratchRef = useRef<SeasonState>({
    phase: 0,
    wave: 0,
    season: 'spring',
    growthMult: 1,
    waterRadiusMult: 1,
  });
  const circadianScratchRef = useRef<CircadianState>({
    phase: 0,
    daylight: 1,
    label: 'day',
  });
  const cycleMetaScratchRef = useRef<OverlayCycleMeta>({
    seasonPhase: 0,
    daylight: 1,
    circadianProgress: 0,
    badgeLeftOffsetPx: 8,
    badgeRightOffsetPx: 12,
  });
  const boundsScratchRef = useRef<VisibleWorldBounds>({
    minX: 0,
    minY: 0,
    maxX: 0,
    maxY: 0,
  });
  const trackerSyncStateScratchRef = useRef<{
    tick: number;
    creatures: Creature[];
    rigidObjects: RigidObject[];
  }>({
    tick: 0,
    creatures: [],
    rigidObjects: [],
  });
  const ambientScratchRef = useRef<AmbientFrameState>({
    terrain: 'fertile',
    waterProximity: 0,
    flowSpeed: 0,
    fireIntensity: 0,
    temperature: 0.5,
    daylight: 1,
    season: 'spring',
    disturbanceKind: 'none',
    disturbanceIntensity: 0,
    zoom: 1,
    lod: 1,
    population: 0,
    paused: false,
    effectiveSpeed: 1,
    visualPreset: 'cinematic',
  });
  const bioEventScratchRef = useRef<BioAudioEvent>({
    kind: 'birth',
    worldX: 0,
    worldY: 0,
    hue: 0,
    intensity: 1,
    creatureId: -1,
  });
  const badgeOptsScratchRef = useRef<CanvasBadgeOffsetOptions>({
    hasSelectedCreature: false,
    inspectorCompact: false,
    metaOpen: false,
    glassMode: false,
    tourActive: false,
  });
  const badgeOutScratchRef = useRef<CanvasBadgeOffsets>({
    leftOffsetPx: 8,
    rightOffsetPx: 12,
  });
  const transformScratchRef = useRef<WorldScreenTransform>({
    originX: 0,
    originY: 0,
    scale: 1,
    worldWidthPx: 1,
    worldHeightPx: 1,
  });
  const brushOpScratchRef = useRef<BrushOp>({
    channel: 'nutrients',
    worldX: 0,
    worldY: 0,
    radius: 5,
    strength: 0,
  });
  const panGainScratchRef = useRef<StereoPanAndGain>({
    audible: false,
    pan: 0,
    gain: 0,
  });
  const bioRateScratchRef = useRef<BioEventRateScale>({
    gainScale: 0,
    cooldownMult: 1,
    pitchScale: 1,
    enabled: false,
  });
  const frameAudioCtxRef = useRef<{
    engine: TerrariumAudioEngine | null;
    bounds: VisibleWorldBounds | null;
    worldW: number;
    worldH: number;
    isToroidal: boolean;
    lod: LodLevel;
    selectedId: number | null;
    nowMs: number;
  }>({
    engine: null,
    bounds: null,
    worldW: 0,
    worldH: 0,
    isToroidal: true,
    lod: 1,
    selectedId: null,
    nowMs: 0,
  });
  const audioEventForwarderRef = useRef<
    (
      kind: BioAudioEventKind,
      worldX: number,
      worldY: number,
      hue: number,
      intensity: number,
      creatureId: number,
    ) => void
  >((kind, worldX, worldY, hue, intensity, creatureId) => {
    const fCtx = frameAudioCtxRef.current;
    const engine = fCtx.engine;
    const bounds = fCtx.bounds;
    if (!engine || !bounds) return;
    const panGain = computeStereoPanAndGain(
      worldX,
      worldY,
      bounds,
      fCtx.worldW,
      fCtx.worldH,
      fCtx.isToroidal,
      fCtx.lod,
      creatureId >= 0 && creatureId === fCtx.selectedId,
      panGainScratchRef.current,
    );
    if (!panGain.audible) return;
    const ev = bioEventScratchRef.current;
    ev.kind = kind;
    ev.worldX = worldX;
    ev.worldY = worldY;
    ev.hue = hue;
    ev.intensity = intensity;
    ev.creatureId = creatureId;
    engine.triggerBioEvent(ev, panGain.pan, panGain.gain, bioRateScratchRef.current, fCtx.nowMs);
  });

  const renderSceneFrame = useCallback(
    (renderAlpha: number, nowSec: number, forceRedraw = false) => {
      const engine = engineRef.current;
      const fieldRenderer = fieldRendererRef.current;
      const overlayRenderer = overlayRendererRef.current;
      const viewport = viewportRef.current;
      const tracker = trackerRef.current;
      if (!engine || !fieldRenderer || !overlayRenderer || !viewport || !tracker) return;
      const dpr = dprRef.current;
      const activeVisualPreset = visualPresetRef.current;
      const seasonState = computeSeasonState(engine.grid.internalTime, seasonScratchRef.current);
      const season = seasonState.season;
      const circadian = computeCircadianState(
        engine.grid.internalTime,
        circadianScratchRef.current,
      );
      const dist = engine.grid.disturbance;
      const distCode =
        dist.kind === 'drought'
          ? 1
          : dist.kind === 'heatwave'
            ? 2
            : dist.kind === 'toxic_bloom'
              ? 3
              : dist.kind === 'wildfire'
                ? 4
                : 0;
      fieldRenderer.render(
        engine.grid,
        viewport,
        layersRef.current,
        dpr,
        activeVisualPreset,
        circadian.daylight,
        distCode,
        dist.intensity,
        forceRedraw,
        dist.centerX ?? 0,
        dist.centerY ?? 0,
        dist.radius ?? 0,
      );
      const idleProbeHidden =
        brushRef.current.tool === 'probe' &&
        dragModeRef.current === 'none' &&
        performance.now() - lastPointerActivityMsRef.current >= IDLE_CURSOR_HIDE_MS;
      const renderCursor = idleProbeHidden ? IDLE_HIDDEN_CURSOR : cursorRef.current;
      const badgeOpts = badgeOptsScratchRef.current;
      badgeOpts.hasSelectedCreature = selectedCreatureIdRef.current !== null;
      badgeOpts.inspectorCompact = inspectorCompactRef.current;
      badgeOpts.compactPillWidthPx = compactPillWidthRef?.current || undefined;
      badgeOpts.metaOpen = metaOpenRef.current;
      badgeOpts.glassMode = glassModeRef.current;
      badgeOpts.tourActive = tourActiveRef.current;
      const badgeOffsets = computeCanvasBadgeOffsets(badgeOpts, badgeOutScratchRef.current);
      const cycleMeta = cycleMetaScratchRef.current;
      cycleMeta.seasonPhase = seasonState.phase;
      cycleMeta.daylight = circadian.daylight;
      cycleMeta.circadianProgress = circadian.phase;
      cycleMeta.badgeLeftOffsetPx = badgeOffsets.leftOffsetPx;
      cycleMeta.badgeRightOffsetPx = badgeOffsets.rightOffsetPx;
      cycleMeta.glassMode = glassModeRef.current;
      const renderStats = overlayRenderer.render(
        viewport,
        engine.grid.boundary,
        engine.creatures,
        engine.rigidObjects,
        engine.tick,
        layersRef.current,
        renderCursor,
        brushRef.current,
        dpr,
        selectedCreatureIdRef.current,
        activeVisualPreset,
        tracker,
        nowSec,
        renderAlpha,
        season,
        engine.getSpatialHash(),
        circadian.label,
        dist,
        engine.grid,
        cycleMeta,
      );
      lodRef.current = renderStats.lod;
    },
    [
      brushRef,
      cursorRef,
      dprRef,
      dragModeRef,
      engineRef,
      fieldRendererRef,
      glassModeRef,
      inspectorCompactRef,
      lastPointerActivityMsRef,
      layersRef,
      metaOpenRef,
      overlayRendererRef,
      selectedCreatureIdRef,
      tourActiveRef,
      trackerRef,
      viewportRef,
      visualPresetRef,
    ],
  );
  renderSceneFrameRef.current = renderSceneFrame;

  useEffect(() => {
    const container = containerRef.current;
    const fieldCanvas = fieldCanvasRef.current;
    const overlayCanvas = overlayCanvasRef.current;
    const engine = engineRef.current;
    const viewport = viewportRef.current;
    if (!container || !fieldCanvas || !overlayCanvas || !engine || !viewport) return;

    const fieldRenderer = new WebGLFieldRenderer(
      fieldCanvas,
      engine.grid.cols,
      engine.grid.rows,
    );
    const overlayRenderer = new OverlayRenderer(overlayCanvas);
    fieldRendererRef.current = fieldRenderer;
    overlayRendererRef.current = overlayRenderer;
    setRendererMode(fieldRenderer.mode);
    if (fieldRenderer.isContextLost()) {
      showToast('Renderer fallback unavailable - reload or check browser GPU settings.');
    }

    const onWebglContextLost = (e: Event) => {
      e.preventDefault();
      if (mountedRef.current) {
        showToast('WebGL graphics context lost - waiting for recovery...');
      }
    };
    const onWebglContextRestored = () => {
      if (mountedRef.current) {
        setRendererMode(fieldRenderer.mode);
        if (fieldRenderer.isContextLost()) {
          showToast('WebGL context restore failed - reload or check browser GPU settings.');
        } else {
          showToast('WebGL graphics context restored.');
        }
      }
    };
    fieldCanvas.addEventListener('webglcontextlost', onWebglContextLost);
    fieldCanvas.addEventListener('webglcontextrestored', onWebglContextRestored);

    const resizeCanvases = () => {
      const widthCss = Math.max(1, Math.floor(container.clientWidth));
      const heightCss = Math.max(1, Math.floor(container.clientHeight));
      const dpr = Math.min(dprScaleCapRef.current, window.devicePixelRatio || 1);
      dprRef.current = dpr;

      const backingW = Math.max(1, Math.floor(widthCss * dpr));
      const backingH = Math.max(1, Math.floor(heightCss * dpr));

      if (fieldCanvas.width !== backingW || fieldCanvas.height !== backingH) {
        fieldCanvas.width = backingW;
        fieldCanvas.height = backingH;
      }
      if (overlayCanvas.width !== backingW || overlayCanvas.height !== backingH) {
        overlayCanvas.width = backingW;
        overlayCanvas.height = backingH;
      }
      viewport.setViewportSize(widthCss, heightCss);
    };

    resizeCanvasesRef.current = resizeCanvases;
    resizeCanvases();
    const observer = new ResizeObserver(resizeCanvases);
    observer.observe(container);

    let rafId = 0;
    let lastTime = performance.now();
    let accumulator = 0;
    let lastHudSync = lastTime;
    let lastMinimapSync = lastTime;
    let lastAudioAmbientSync = lastTime - AUDIO_AMBIENT_INTERVAL_MS;

    let frameCounter = 0;
    let tickCounter = 0;
    let windowStart = lastTime;

    const frame = (now: number) => {
      const rawDtMs = now - lastTime;
      lastTime = now;
      const dtSec = Math.min(0.05, Math.max(0, rawDtMs / 1000));
      const currentDpr = Math.min(dprScaleCapRef.current, window.devicePixelRatio || 1);
      if (currentDpr !== dprRef.current) {
        resizeCanvases();
      }
      if (resetAccumulatorRef.current) {
        accumulator = 0;
        skipSimNextFrameRef.current = false;
        resetAccumulatorRef.current = false;
      }

      if (!engine.paused) {
        const targetTps = BASE_TPS * (slowMoRef.current ? 0.5 : engine.speed);
        accumulator += dtSec * targetTps;
        const maxSteps = Math.min(MAX_TICKS_PER_FRAME, Math.floor(accumulator));
        if (skipSimNextFrameRef.current) {
          skipSimNextFrameRef.current = false;
        } else if (maxSteps > 0) {
          const budgetStart = performance.now();
          let ran = 0;
          while (ran < maxSteps) {
            engine.step(1);
            ran++;
            if (ran < maxSteps && performance.now() - budgetStart >= MAX_SIM_STEP_MS) {
              break;
            }
          }
          const simElapsedMs = performance.now() - budgetStart;
          accumulator -= ran;
          tickCounter += ran;
          if (ran > 0 && simElapsedMs > 16 && fpsRef.current < 34 && engine.speed <= 3) {
            skipSimNextFrameRef.current = true;
          }
        }
        const maxBacklog = Math.max(2, engine.speed * 1.5);
        if (accumulator > maxBacklog) {
          accumulator = maxBacklog;
        }
      } else {
        accumulator = 0;
        skipSimNextFrameRef.current = false;
      }

      if (
        dragModeRef.current === 'paint' &&
        brushRef.current.tool !== 'probe' &&
        brushRef.current.tool !== 'spawn_creature' &&
        brushRef.current.tool !== 'spawn_object'
      ) {
        const cur = cursorRef.current;
        if (
          cur.active &&
          cur.worldX >= 0 &&
          cur.worldX < engine.grid.width &&
          cur.worldY >= 0 &&
          cur.worldY < engine.grid.height
        ) {
          const frameScale = Math.min(2.5, Math.max(0.25, dtSec * 60));
          const bOp = brushOpScratchRef.current;
          bOp.channel = brushRef.current.tool;
          bOp.worldX = cur.worldX;
          bOp.worldY = cur.worldY;
          bOp.radius = brushRef.current.radius;
          bOp.strength = brushRef.current.strength * 0.28 * frameScale;
          engine.applyBrush(bOp);
          audioEngineRef.current?.playUiCue('brush', now, brushRef.current.tool);
        }
      }

      const renderAlpha = engine.paused ? 1 : Math.min(1, Math.max(0, accumulator));
      const simTimeScale = engine.paused
        ? 0
        : ((slowMoRef.current ? 0.5 : engine.speed) * BASE_TPS) / 30;
      const worldW = engine.grid.width;
      const worldH = engine.grid.height;
      const isToroidal = engine.grid.boundary === 'toroidal';

      if (
        tourActiveRef.current &&
        !engine.paused &&
        now - tourLastSwitchMsRef.current >= TOUR_INTERVAL_MS
      ) {
        applyTourShotRef.current(now);
      }

      const idleElapsed = now - lastPointerActivityMsRef.current;
      const shouldHideCursor =
        (glassModeRef.current || isFullscreenRef.current) &&
        brushRef.current.tool === 'probe' &&
        dragModeRef.current === 'none' &&
        idleElapsed >= IDLE_CURSOR_HIDE_MS;
      if (shouldHideCursor !== idleHiddenCursorRef.current) {
        idleHiddenCursorRef.current = shouldHideCursor;
        setCursorIdle(shouldHideCursor);
      }
      const shouldFadeDock = glassModeRef.current && idleElapsed >= GLASS_DOCK_IDLE_MS;
      if (shouldFadeDock !== glassDockIdleRef.current) {
        glassDockIdleRef.current = shouldFadeDock;
        setGlassDockIdle(shouldFadeDock);
      }

      // Smooth follow-camera lock on selected organism (interpolated + toroidal snap)
      if (followSelectedRef.current && selectedCreatureIdRef.current !== null) {
        const selId = selectedCreatureIdRef.current;
        for (let i = 0; i < engine.creatures.length; i++) {
          const targetCreature = engine.creatures[i];
          if (targetCreature.id === selId) {
            const fx = interpolateCreatureX(targetCreature, renderAlpha, worldW, isToroidal);
            const fy = interpolateCreatureY(targetCreature, renderAlpha, worldH, isToroidal);
            const prevPos = prevFollowPosRef.current;
            const wrapped =
              prevPos !== null &&
              prevPos.id === selId &&
              (Math.abs(fx - prevPos.x) > worldW * 0.5 ||
                Math.abs(fy - prevPos.y) > worldH * 0.5);
            viewport.centerOn(fx, fy, wrapped);
            if (prevPos) {
              prevPos.id = selId;
              prevPos.x = fx;
              prevPos.y = fy;
            } else {
              prevFollowPosRef.current = { id: selId, x: fx, y: fy };
            }
            break;
          }
        }
      } else {
        prevFollowPosRef.current = null;
      }

      const tBeforeUpdate = viewport.getTransform(transformScratchRef.current);
      const prevCamX = tBeforeUpdate.originX;
      const prevCamY = tBeforeUpdate.originY;
      const prevCamScale = tBeforeUpdate.scale;
      viewport.update(dtSec);
      const tAfterUpdate = viewport.getTransform(transformScratchRef.current);
      if (lastMouseClientRef.current) {
        if (
          tAfterUpdate.originX !== prevCamX ||
          tAfterUpdate.originY !== prevCamY ||
          tAfterUpdate.scale !== prevCamScale
        ) {
          updatePointerWorldRef.current(lastMouseClientRef.current.x, lastMouseClientRef.current.y);
        }
      }

      const currentScale = tAfterUpdate.scale;
      const currentLod = OverlayRenderer.computeLod(currentScale, visualPresetRef.current);
      const emitParticles = layersRef.current.particles && visualPresetRef.current !== 'turbo';
      const particleIntensity =
        fpsRef.current < 32 && engine.creatures.length > 450 ? 0.25 : 1.0;

      const tracker = trackerRef.current!;
      const visibleBounds = viewport.getVisibleWorldBounds(12, boundsScratchRef.current);
      const audioEngine = audioEngineRef.current;
      const audioAudible = audioEngine ? audioEngine.isAudible() : false;
      const effectiveSpeedNow = slowMoRef.current ? 0.5 : engine.speed;
      const bioRateScale = audioAudible
        ? computeBioEventRateScale(
            effectiveSpeedNow,
            visualPresetRef.current,
            engine.paused,
            bioRateScratchRef.current,
          )
        : null;
      let audioEventForwarder:
        | ((
            kind: BioAudioEventKind,
            worldX: number,
            worldY: number,
            hue: number,
            intensity: number,
            creatureId: number,
          ) => void)
        | undefined;
      if (audioEngine && audioAudible && bioRateScale && bioRateScale.enabled) {
        const fCtx = frameAudioCtxRef.current;
        fCtx.engine = audioEngine;
        fCtx.bounds = visibleBounds;
        fCtx.worldW = worldW;
        fCtx.worldH = worldH;
        fCtx.isToroidal = isToroidal;
        fCtx.lod = currentLod;
        fCtx.selectedId = selectedCreatureIdRef.current;
        fCtx.nowMs = now;
        audioEventForwarder = audioEventForwarderRef.current;
      }
      const trackerSyncState = trackerSyncStateScratchRef.current;
      trackerSyncState.tick = engine.tick;
      trackerSyncState.creatures = engine.creatures;
      trackerSyncState.rigidObjects = engine.rigidObjects;
      tracker.sync(
        trackerSyncState,
        dtSec,
        emitParticles,
        currentLod,
        particleIntensity,
        worldW,
        worldH,
        isToroidal,
        renderAlpha,
        simTimeScale,
        visibleBounds,
        currentScale,
        audioEventForwarder,
        selectedCreatureIdRef.current,
      );
      lastRenderAlphaRef.current = renderAlpha;

      if (audioEngine && audioAudible && now - lastAudioAmbientSync >= AUDIO_AMBIENT_INTERVAL_MS) {
        lastAudioAmbientSync = now;
        const grid = engine.grid;
        const rawCx = (visibleBounds.minX + visibleBounds.maxX) * 0.5;
        const rawCy = (visibleBounds.minY + visibleBounds.maxY) * 0.5;
        const cx = isToroidal ? ((rawCx % worldW) + worldW) % worldW : Math.min(worldW - 1, Math.max(0, rawCx));
        const cy = isToroidal ? ((rawCy % worldH) + worldH) % worldH : Math.min(worldH - 1, Math.max(0, rawCy));
        const gx = grid.worldToCellX(cx);
        const gy = grid.worldToCellY(cy);
        const cIdx = gy * grid.cols + gx;
        const tCode = grid.terrain[cIdx] as TerrainCode;
        const spanW = Math.max(1, visibleBounds.maxX - visibleBounds.minX);
        const spanH = Math.max(1, visibleBounds.maxY - visibleBounds.minY);
        let maxFire = grid.fire[cIdx];
        let sumWaterProx = grid.waterProximity[cIdx];
        let sumFlow = Math.hypot(grid.flowX[cIdx], grid.flowY[cIdx]);
        for (let qy = 0; qy < 2; qy++) {
          const syRaw = visibleBounds.minY + spanH * (qy === 0 ? 0.25 : 0.75);
          const sy = isToroidal ? ((syRaw % worldH) + worldH) % worldH : Math.min(worldH - 1, Math.max(0, syRaw));
          const qgy = grid.worldToCellY(sy);
          for (let qx = 0; qx < 2; qx++) {
            const sxRaw = visibleBounds.minX + spanW * (qx === 0 ? 0.25 : 0.75);
            const sx = isToroidal ? ((sxRaw % worldW) + worldW) % worldW : Math.min(worldW - 1, Math.max(0, sxRaw));
            const qgx = grid.worldToCellX(sx);
            const qIdx = qgy * grid.cols + qgx;
            const qFire = grid.fire[qIdx];
            if (qFire > maxFire) maxFire = qFire;
            sumWaterProx += grid.waterProximity[qIdx];
            sumFlow += Math.hypot(grid.flowX[qIdx], grid.flowY[qIdx]);
          }
        }
        const seasonState = computeSeasonState(grid.internalTime, seasonScratchRef.current);
        const circadian = computeCircadianState(grid.internalTime, circadianScratchRef.current);
        const amb = ambientScratchRef.current;
        amb.terrain = TERRAIN_NAMES[tCode] ?? 'barren';
        amb.waterProximity = sumWaterProx * 0.2;
        amb.flowSpeed = sumFlow * 0.2;
        amb.fireIntensity = maxFire;
        amb.temperature = grid.sampleTemperature(cx, cy);
        amb.daylight = circadian.daylight;
        amb.season = seasonState.season;
        amb.disturbanceKind = grid.disturbance.kind;
        amb.disturbanceIntensity = grid.sampleDisturbanceIntensityAt(cx, cy);
        amb.zoom = viewport.zoom;
        amb.lod = currentLod;
        amb.population = engine.creatures.length;
        amb.paused = engine.paused;
        amb.effectiveSpeed = effectiveSpeedNow;
        amb.visualPreset = visualPresetRef.current;
        audioEngine.updateAmbient(amb, now);
      }

      frameCounter++;
      const windowElapsed = now - windowStart;
      if (windowElapsed >= 500) {
        const measuredFps = Math.round((frameCounter * 1000) / windowElapsed);
        const measuredTps = Math.round((tickCounter * 1000) / windowElapsed);
        fpsRef.current = measuredFps;
        setFps(measuredFps);
        setTps(measuredTps);

        const defaultDprCap = getDefaultDprCap(IS_EMBEDDED_IFRAME);
        if (measuredFps < 36) {
          lowFpsStreakRef.current++;
          highFpsStreakRef.current = 0;
          if (lowFpsStreakRef.current >= 2 && dprScaleCapRef.current > 1.0) {
            dprScaleCapRef.current = 1.0;
            resizeCanvases();
          }
        } else if (measuredFps >= 55) {
          highFpsStreakRef.current++;
          lowFpsStreakRef.current = 0;
          if (highFpsStreakRef.current >= 4 && dprScaleCapRef.current < defaultDprCap) {
            dprScaleCapRef.current = defaultDprCap;
            resizeCanvases();
          }
        } else {
          lowFpsStreakRef.current = 0;
          highFpsStreakRef.current = 0;
        }

        frameCounter = 0;
        tickCounter = 0;
        windowStart = now;
      }

      renderSceneFrame(renderAlpha, now / 1000);

      if (now - lastMinimapSync >= 120) {
        lastMinimapSync = now;
        minimapRef.current?.draw();
      }

      if (now - lastHudSync >= HUD_SYNC_INTERVAL_MS) {
        lastHudSync = now;
        if (lodRef.current !== lastHudLodRef.current) {
          lastHudLodRef.current = lodRef.current;
          setLodLevel(lodRef.current);
        }
        const particleCount = tracker.particles.count;
        if (particleCount !== lastHudParticlesRef.current) {
          lastHudParticlesRef.current = particleCount;
          setActiveParticles(particleCount);
        }
        if (
          !engine.paused ||
          engine.tick !== lastHudTickRef.current ||
          dragModeRef.current === 'paint'
        ) {
          syncTelemetryRef.current();
        }
      }

      rafId = requestAnimationFrame(frame);
    };

    rafId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
      resizeCanvasesRef.current = null;
      fieldCanvas.removeEventListener('webglcontextlost', onWebglContextLost);
      fieldCanvas.removeEventListener('webglcontextrestored', onWebglContextRestored);
      trackerRef.current?.reset();
      overlayRenderer.dispose();
      fieldRenderer.dispose();
      fieldRendererRef.current = null;
      overlayRendererRef.current = null;
    };
  }, [
    applyTourShotRef,
    audioEngineRef,
    brushRef,
    containerRef,
    cursorRef,
    dprRef,
    dragModeRef,
    engineRef,
    fieldCanvasRef,
    fieldRendererRef,
    followSelectedRef,
    glassDockIdleRef,
    glassModeRef,
    idleHiddenCursorRef,
    isFullscreenRef,
    lastHudTickRef,
    lastMouseClientRef,
    lastPointerActivityMsRef,
    lastRenderAlphaRef,
    layersRef,
    minimapRef,
    mountedRef,
    overlayCanvasRef,
    overlayRendererRef,
    prevFollowPosRef,
    renderSceneFrame,
    resetAccumulatorRef,
    resizeCanvasesRef,
    selectedCreatureIdRef,
    setActiveParticles,
    setCursorIdle,
    setFps,
    setGlassDockIdle,
    setLodLevel,
    setRendererMode,
    setTps,
    showToast,
    slowMoRef,
    syncTelemetryRef,
    tourActiveRef,
    tourLastSwitchMsRef,
    trackerRef,
    updatePointerWorldRef,
    viewportRef,
    visualPresetRef,
  ]);

  return {
    renderSceneFrame,
  };
}
