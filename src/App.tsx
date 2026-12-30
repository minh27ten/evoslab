import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { APP_VERSION } from './core/appMeta.ts';
import { generateRandomSeed } from './core/exportUtils.ts';
import { loadWorkspacePrefs } from './core/storage.ts';
import { computeTopBannerLayout, stepPlaybackSpeed } from './core/uiFormatters.ts';
import {
  buildInspectedRelations,
  findLineageHeir,
  type InspectedRelations,
} from './core/terrariumObserver.ts';
import {
  BASE_SIM_TPS,
  DEFAULT_MAP_SCALE_TIER,
  SimulationEngine,
  computeOpenEndedMetrics,
  detectMapScaleTier,
  getMapSizePreset,
} from './engine/index.ts';
import type {
  CellProbe,
  CreatureInspectionData,
  FieldParams,
  MapScaleTier,
  PresetId,
  TelemetrySnapshot,
  WorldSnapshot,
} from './engine/index.ts';
import { OverlayRenderer } from './renderer/OverlayRenderer.ts';
import type { PointerWorldCursor } from './renderer/OverlayRenderer.ts';
import { ViewportController } from './renderer/ViewportController.ts';
import { VisualStateTracker } from './renderer/VisualStateTracker.ts';
import { WebGLFieldRenderer } from './renderer/WebGLFieldRenderer.ts';
import type {
  BrushState,
  LayerVisibility,
  LodLevel,
  RendererMode,
  VisualPreset,
} from './renderer/types.ts';
import { AboutModal } from './components/AboutModal.tsx';
import { ArenaOverlays } from './components/ArenaOverlays.tsx';
import { ControlSidebar } from './components/ControlSidebar.tsx';
import { CreatureInspector } from './components/CreatureInspector.tsx';
import { MetaEvolutionPanel } from './components/MetaEvolutionPanel.tsx';
import { OnboardingCard } from './components/OnboardingCard.tsx';
import { StatusFooter, type StatusFooterPulse } from './components/StatusFooter.tsx';
import { TopBar } from './components/TopBar.tsx';
import { WorldMinimap, type WorldMinimapHandle } from './components/WorldMinimap.tsx';
import { useArenaPointer } from './hooks/useArenaPointer.ts';
import { useArenaRendererLoop } from './hooks/useArenaRendererLoop.ts';
import { useFullscreenAndHotkeys } from './hooks/useFullscreenAndHotkeys.ts';
import { useMetaEvolution } from './hooks/useMetaEvolution.ts';
import { useTerrariumAudio } from './hooks/useTerrariumAudio.ts';
import { useTerrariumObserver } from './hooks/useTerrariumObserver.ts';
import { useWorldPersistence } from './hooks/useWorldPersistence.ts';

const BASE_TPS = BASE_SIM_TPS;

const DEFAULT_LAYERS: LayerVisibility = {
  terrain: true,
  nutrients: true,
  pheromones: true,
  hazard: true,
  temperature: false,
  contours: true,
  grid: false,
  creatures: true,
  sensorRays: false,
  objects: true,
  signals: true,
  particles: true,
};

const DEFAULT_BRUSH: BrushState = {
  tool: 'probe',
  radius: 7.5,
  strength: 0.45,
};

export function App() {
  const [initialPrefs] = useState(() => loadWorkspacePrefs());
  const initialMapScaleTier: MapScaleTier =
    initialPrefs?.mapScaleTier ?? DEFAULT_MAP_SCALE_TIER;
  const engineRef = useRef<SimulationEngine | null>(null);
  if (!engineRef.current) {
    const initialSize = getMapSizePreset(initialMapScaleTier);
    engineRef.current = new SimulationEngine({
      width: initialSize.width,
      height: initialSize.height,
      cellScale: initialSize.cellScale,
      seed: 202612,
      preset: 'balanced_oasis',
    });
  }

  const storageWarnedRef = useRef<boolean>(false);
  const warnStorageRef = useRef<() => void>(() => {});
  const metaToggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const aboutButtonRef = useRef<HTMLButtonElement | null>(null);
  const aboutOpenRef = useRef<boolean>(false);
  const worldLoadOpIdRef = useRef<number>(0);
  const resetAccumulatorRef = useRef<boolean>(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const fieldCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const viewportRef = useRef<ViewportController | null>(null);
  if (!viewportRef.current) {
    viewportRef.current = new ViewportController(
      engineRef.current.grid.width,
      engineRef.current.grid.height,
    );
  }
  const fieldRendererRef = useRef<WebGLFieldRenderer | null>(null);
  const overlayRendererRef = useRef<OverlayRenderer | null>(null);
  const resizeCanvasesRef = useRef<(() => void) | null>(null);
  const dprRef = useRef<number>(1);
  const minimapRef = useRef<WorldMinimapHandle | null>(null);
  const fieldParamSyncTimerRef = useRef<number | null>(null);

  const initialLayers: LayerVisibility = {
    ...DEFAULT_LAYERS,
    ...(initialPrefs?.layers ?? {}),
  };
  const initialBrush: BrushState = {
    ...DEFAULT_BRUSH,
    ...(initialPrefs?.brush ?? {}),
  };
  const initialVisualPreset: VisualPreset = initialPrefs?.visualPreset ?? 'cinematic';
  const initialLabMode: boolean = initialPrefs?.labMode ?? false;
  const initialOnboardingDismissed: boolean = initialPrefs?.onboardingDismissed ?? false;
  const isWideViewport = typeof window === 'undefined' || window.innerWidth >= 1280;
  const initialSidebarOpen: boolean = initialPrefs?.sidebarOpen ?? (initialLabMode && isWideViewport);
  const initialMinimapOpen: boolean = initialPrefs?.minimapOpen ?? true;
  const initialFollowHeir: boolean = initialPrefs?.followHeir ?? true;
  const initialDispatchEnabled: boolean = initialPrefs?.dispatchEnabled ?? true;
  const initialSlowMo: boolean = initialPrefs?.playbackSlowMo ?? false;

  const layersRef = useRef<LayerVisibility>(initialLayers);
  const brushRef = useRef<BrushState>(initialBrush);
  const cursorRef = useRef<PointerWorldCursor>({
    worldX: 0,
    worldY: 0,
    active: false,
  });
  const lastPointerActivityMsRef = useRef<number>(
    typeof performance !== 'undefined' ? performance.now() : 0,
  );
  const idleHiddenCursorRef = useRef<boolean>(false);

  const trackerRef = useRef<VisualStateTracker | null>(null);
  if (!trackerRef.current) {
    trackerRef.current = new VisualStateTracker();
  }
  const visualPresetRef = useRef<VisualPreset>(initialVisualPreset);
  const lastRenderAlphaRef = useRef<number>(1);
  const prevFollowPosRef = useRef<{ id: number; x: number; y: number } | null>(null);

  const selectedCreatureIdRef = useRef<number | null>(null);
  const followSelectedRef = useRef<boolean>(false);
  const followHeirRef = useRef<boolean>(initialFollowHeir);
  const inspectorCompactRef = useRef<boolean>(false);
  const compactPillWidthRef = useRef<number>(0);
  const onboardingVisibleRef = useRef<boolean>(false);
  const resetArmedRef = useRef<boolean>(false);
  const resetArmTimerRef = useRef<number | null>(null);
  const lastInspectedMetaRef = useRef<{
    id: number;
    lineageId: string;
    x: number;
    y: number;
  } | null>(null);
  const slowMoRef = useRef<boolean>(initialSlowMo);
  const lastNormalSpeedRef = useRef<number>(1);
  const prevInspectedIdRef = useRef<number | null>(null);

  const dragModeRef = useRef<'none' | 'paint' | 'pan'>('none');
  const lastMouseClientRef = useRef<{ x: number; y: number } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const mountedRef = useRef<boolean>(true);
  const syncTelemetryRef = useRef<() => void>(() => {});
  const renderSceneFrameRef = useRef<(alpha: number, nowSec: number, forceRedraw?: boolean) => void>(() => {});
  const updatePointerWorldRef = useRef<(clientX: number, clientY: number) => void>(() => {});
  const commitProbeIfChangedRef = useRef<(next: CellProbe | null) => void>(() => {});
  const lastHudTickRef = useRef<number>(-1);
  const isFullscreenRef = useRef<boolean>(false);

  const [telemetry, setTelemetry] = useState<TelemetrySnapshot>(() =>
    engineRef.current!.getTelemetry(),
  );
  const wasExtinctRef = useRef<boolean>(telemetry.evolution.extinct);
  const [extinctionDismissed, setExtinctionDismissed] = useState<boolean>(false);
  const [frontDrawer, setFrontDrawer] = useState<'inspector' | 'meta'>('meta');
  const [fps, setFps] = useState<number>(60);
  const [tps, setTps] = useState<number>(BASE_TPS);
  const [rendererMode, setRendererMode] = useState<RendererMode>('webgl2');
  const [visualPreset, setVisualPreset] = useState<VisualPreset>(initialVisualPreset);
  const [mapScaleTier, setMapScaleTier] = useState<MapScaleTier | null>(initialMapScaleTier);
  const [lodLevel, setLodLevel] = useState<LodLevel>(1);
  const [activeParticles, setActiveParticles] = useState<number>(0);
  const [layers, setLayers] = useState<LayerVisibility>(initialLayers);
  const [brush, setBrush] = useState<BrushState>(initialBrush);
  const [labMode, setLabMode] = useState<boolean>(initialLabMode);
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(initialOnboardingDismissed);
  const [onboardingForced, setOnboardingForced] = useState<boolean>(false);
  const [resetArmed, setResetArmed] = useState<boolean>(false);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(initialSidebarOpen);
  const [minimapOpen, setMinimapOpen] = useState<boolean>(initialMinimapOpen);
  const [glassMinimapOverride, setGlassMinimapOverride] = useState<boolean | null>(null);
  const [cursorIdle, setCursorIdle] = useState<boolean>(false);
  const [slowMo, setSlowMo] = useState<boolean>(initialSlowMo);
  slowMoRef.current = slowMo;
  const [inspectedCreature, setInspectedCreature] = useState<CreatureInspectionData | null>(null);
  const [inspectedRelations, setInspectedRelations] = useState<InspectedRelations | null>(null);
  const [prevInspectedId, setPrevInspectedId] = useState<number | null>(null);
  const [prevInspectedAlive, setPrevInspectedAlive] = useState<boolean>(false);
  const [heirChainCount, setHeirChainCount] = useState<number>(0);
  const [tourDwellPct, setTourDwellPct] = useState<number>(0);
  const [inspectorCompact, setInspectorCompact] = useState<boolean>(false);
  inspectorCompactRef.current = inspectorCompact;
  const [followSelected, setFollowSelected] = useState<boolean>(false);
  const [followHeir, setFollowHeir] = useState<boolean>(initialFollowHeir);
  followHeirRef.current = followHeir;
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [aboutOpen, setAboutOpen] = useState<boolean>(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (fieldParamSyncTimerRef.current !== null) {
        window.clearTimeout(fieldParamSyncTimerRef.current);
      }
      if (resetArmTimerRef.current !== null) {
        window.clearTimeout(resetArmTimerRef.current);
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) {
        setToastMessage(null);
      }
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  const warnStorageFailure = useCallback(() => {
    if (storageWarnedRef.current || !mountedRef.current) return;
    storageWarnedRef.current = true;
    showToast('Browser storage full or blocked: changes stay active in memory only.');
  }, [showToast]);
  warnStorageRef.current = warnStorageFailure;

  const audio = useTerrariumAudio({
    initialSettings: initialPrefs?.audio,
    showToast,
  });
  const { playUiCue } = audio;

  const handleGlassModeChange = useCallback((_nextGlass: boolean) => {
    setGlassMinimapOverride(null);
  }, []);

  const selectCreatureById = useCallback((creatureId: number | null) => {
    const engine = engineRef.current;
    prevInspectedIdRef.current = null;
    setPrevInspectedId(null);
    setPrevInspectedAlive(false);
    setHeirChainCount(0);
    if (creatureId === null || !engine) {
      selectedCreatureIdRef.current = null;
      lastInspectedMetaRef.current = null;
      setInspectedCreature(null);
      setInspectedRelations(null);
      setInspectorCompact(false);
      followSelectedRef.current = false;
      setFollowSelected(false);
      return;
    }
    const data = engine.getCreatureInspection(creatureId);
    if (!data) {
      selectedCreatureIdRef.current = null;
      lastInspectedMetaRef.current = null;
      setInspectedCreature(null);
      setInspectedRelations(null);
      setInspectorCompact(false);
      followSelectedRef.current = false;
      setFollowSelected(false);
      return;
    }
    selectedCreatureIdRef.current = creatureId;
    lastInspectedMetaRef.current = {
      id: data.id,
      lineageId: data.genome.lineageId,
      x: data.x,
      y: data.y,
    };
    setInspectedCreature(data);
    setInspectedRelations(buildInspectedRelations(engine.creatures, data));
    setOnboardingDismissed(true);
    setOnboardingForced(false);
    setFrontDrawer('inspector');
  }, []);

  const observer = useTerrariumObserver({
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
    onGlassModeChange: handleGlassModeChange,
    playUiCue,
  });
  const {
    prevDispatchTelemetryRef,
    evaluateAndEmitDispatch,
    glassDockIdleRef,
    setGlassDockIdle,
    resetObserverOnWorldChange,
    pauseTourOnUserAction,
    tourActiveRef,
    tourLastSwitchMsRef,
  } = observer;

  const meta = useMetaEvolution({
    engineRef,
    mountedRef,
    worldLoadOpIdRef,
    metaToggleBtnRef,
    warnStorageRef,
    showToast,
    syncTelemetryRef,
    setFrontDrawer,
    playUiCue,
  });
  const {
    metaOpenRef,
    setLiveOpenEnded,
    cancelPendingMetaTask,
    setMetaLastSummary,
    runMetaInitIfOpenRef,
  } = meta;

  const syncTelemetry = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    lastHudTickRef.current = engine.tick;
    const tel = engine.getTelemetry();
    const prevTel = prevDispatchTelemetryRef.current;
    prevDispatchTelemetryRef.current = tel;
    if (tel.evolution.extinct !== wasExtinctRef.current) {
      setExtinctionDismissed(false);
    }
    wasExtinctRef.current = tel.evolution.extinct;
    setTelemetry(tel);
    if (metaOpenRef.current) {
      setLiveOpenEnded(computeOpenEndedMetrics(engine, tel.stats));
    }

    if (prevTel) {
      evaluateAndEmitDispatch(prevTel, tel);
    }

    if (tourActiveRef.current && !engine.paused) {
      const elapsed = performance.now() - tourLastSwitchMsRef.current;
      setTourDwellPct(Math.min(100, Math.max(0, Math.round((elapsed / 16_000) * 100))));
    } else {
      setTourDwellPct((prev) => (prev === 0 ? prev : 0));
    }

    const selId = selectedCreatureIdRef.current;
    if (selId !== null) {
      const fresh = engine.getCreatureInspection(selId);
      if (fresh) {
        lastInspectedMetaRef.current = {
          id: fresh.id,
          lineageId: fresh.genome.lineageId,
          x: fresh.x,
          y: fresh.y,
        };
        setInspectedCreature(fresh);
        setInspectedRelations(buildInspectedRelations(engine.creatures, fresh));
      } else {
        const lastMeta = lastInspectedMetaRef.current;
        const heir =
          followSelectedRef.current &&
          followHeirRef.current &&
          lastMeta &&
          lastMeta.id === selId
            ? findLineageHeir(
                engine.creatures,
                lastMeta,
                engine.grid.width,
                engine.grid.height,
                engine.grid.boundary === 'toroidal',
              )
            : null;
        if (heir) {
          const heirData = engine.getCreatureInspection(heir.creature.id);
          if (heirData) {
            selectedCreatureIdRef.current = heir.creature.id;
            prevFollowPosRef.current = null;
            prevInspectedIdRef.current = null;
            setPrevInspectedId(null);
            setPrevInspectedAlive(false);
            setHeirChainCount((c) => c + 1);
            followSelectedRef.current = true;
            setFollowSelected(true);
            lastInspectedMetaRef.current = {
              id: heirData.id,
              lineageId: heirData.genome.lineageId,
              x: heirData.x,
              y: heirData.y,
            };
            setInspectedCreature(heirData);
            setInspectedRelations(buildInspectedRelations(engine.creatures, heirData));
            showToast(
              `HEIR: F${heir.creature.genome.generation} #${heir.creature.id} (${heir.relation.toUpperCase()})`,
            );
          }
        } else {
          if (followSelectedRef.current) {
            followSelectedRef.current = false;
            setFollowSelected(false);
            prevFollowPosRef.current = null;
          }
          setInspectedRelations(null);
          setInspectedCreature((prev) =>
            prev && prev.id === selId && prev.alive ? { ...prev, alive: false } : prev,
          );
        }
      }
    }
    if (prevInspectedIdRef.current !== null) {
      setPrevInspectedAlive(engine.hasLivingCreature(prevInspectedIdRef.current));
    }

    if (cursorRef.current.active) {
      const { worldX, worldY } = cursorRef.current;
      if (
        worldX >= 0 &&
        worldX < engine.grid.width &&
        worldY >= 0 &&
        worldY < engine.grid.height
      ) {
        commitProbeIfChangedRef.current(engine.probe(worldX, worldY));
      } else {
        commitProbeIfChangedRef.current(null);
      }
    }
  }, [evaluateAndEmitDispatch, metaOpenRef, prevDispatchTelemetryRef, setLiveOpenEnded, showToast, tourActiveRef, tourLastSwitchMsRef]);
  syncTelemetryRef.current = syncTelemetry;

  const markPointerActivity = useCallback(() => {
    lastPointerActivityMsRef.current = performance.now();
    if (idleHiddenCursorRef.current) {
      idleHiddenCursorRef.current = false;
      setCursorIdle(false);
    }
    if (glassDockIdleRef.current) {
      glassDockIdleRef.current = false;
      setGlassDockIdle(false);
    }
  }, [glassDockIdleRef, setGlassDockIdle]);

  useArenaRendererLoop({
    containerRef,
    fieldCanvasRef,
    overlayCanvasRef,
    engineRef,
    viewportRef,
    trackerRef,
    minimapRef,
    audioEngineRef: audio.audioEngineRef,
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
    glassModeRef: observer.glassModeRef,
    glassDockIdleRef: observer.glassDockIdleRef,
    metaOpenRef: meta.metaOpenRef,
    tourActiveRef: observer.tourActiveRef,
    tourLastSwitchMsRef: observer.tourLastSwitchMsRef,
    applyTourShotRef: observer.applyTourShotRef,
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
    setGlassDockIdle: observer.setGlassDockIdle,
    setLodLevel,
    setActiveParticles,
    lastHudTickRef,
    syncTelemetryRef,
    showToast,
  });

  const pointer = useArenaPointer({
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
    pauseTourOnUserAction: observer.pauseTourOnUserAction,
    selectCreatureById,
    setFollowSelected,
    setInspectorCompact,
    showToast,
    syncTelemetry,
    playUiCue,
  });
  commitProbeIfChangedRef.current = pointer.commitProbeIfChanged;

  const applyLoadedSnapshot = useCallback(
    (snapshot: WorldSnapshot) => {
      const engine = engineRef.current;
      if (!engine) return;
      const prevW = engine.grid.width;
      const prevH = engine.grid.height;
      engine.deserialize(snapshot);
      slowMoRef.current = false;
      setSlowMo(false);
      cancelPendingMetaTask();
      setMetaLastSummary(null);
      resetObserverOnWorldChange();
      resetAccumulatorRef.current = true;
      lastRenderAlphaRef.current = 1;
      setMapScaleTier(detectMapScaleTier(engine.grid.width, engine.grid.height));
      viewportRef.current!.setWorldSize(engine.grid.width, engine.grid.height);
      if (prevW !== engine.grid.width || prevH !== engine.grid.height) {
        viewportRef.current!.resetView(true);
      }
      prevFollowPosRef.current = null;
      followSelectedRef.current = false;
      setFollowSelected(false);
      trackerRef.current!.reset();
      const restoredSelection = snapshot.uiMeta?.selectedCreatureId ?? null;
      selectCreatureById(restoredSelection);
      syncTelemetry();
      runMetaInitIfOpenRef.current();
    },
    [
      cancelPendingMetaTask,
      resetObserverOnWorldChange,
      runMetaInitIfOpenRef,
      selectCreatureById,
      setMetaLastSummary,
      syncTelemetry,
    ],
  );

  const persistence = useWorldPersistence({
    initialMapScaleTier,
    visualPreset,
    mapScaleTier,
    labMode,
    onboardingDismissed,
    sidebarOpen,
    minimapOpen,
    followHeir,
    dispatchEnabled: observer.dispatchEnabled,
    slowMo,
    audioSettings: audio.audioSettings,
    layers,
    brush,
    engineRef,
    fieldCanvasRef,
    overlayCanvasRef,
    fieldRendererRef,
    overlayRendererRef,
    trackerRef,
    viewportRef,
    selectedCreatureIdRef,
    visualPresetRef,
    lastRenderAlphaRef,
    worldLoadOpIdRef,
    mountedRef,
    renderSceneFrameRef,
    applyLoadedSnapshot,
    showToast,
    warnStorageFailure,
    playUiCue,
  });

  const handleTogglePause = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.togglePaused();
    playUiCue(engine.paused ? 'toggle_off' : 'toggle_on');
    syncTelemetry();
  }, [playUiCue, syncTelemetry]);

  const handleStepOnce = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    resetAccumulatorRef.current = true;
    lastRenderAlphaRef.current = 1;
    engine.stepOnce();
    playUiCue('click');
    syncTelemetry();
  }, [playUiCue, syncTelemetry]);

  const resetWorldState = useCallback(
    (
      seed?: number,
      preset?: PresetId,
      mapSize?: { width: number; height: number; cellScale?: number },
    ) => {
      const engine = engineRef.current;
      if (!engine) return;
      worldLoadOpIdRef.current += 1;
      cancelPendingMetaTask();
      setMetaLastSummary(null);
      resetObserverOnWorldChange();
      resetAccumulatorRef.current = true;
      lastRenderAlphaRef.current = 1;
      selectCreatureById(null);
      prevFollowPosRef.current = null;
      trackerRef.current!.reset();
      const prevW = engine.grid.width;
      const prevH = engine.grid.height;
      engine.reset(seed, preset, mapSize);
      setMapScaleTier(detectMapScaleTier(engine.grid.width, engine.grid.height));
      viewportRef.current!.setWorldSize(engine.grid.width, engine.grid.height);
      viewportRef.current!.resetView(prevW !== engine.grid.width || prevH !== engine.grid.height);
      syncTelemetry();
      runMetaInitIfOpenRef.current();
    },
    [
      cancelPendingMetaTask,
      resetObserverOnWorldChange,
      runMetaInitIfOpenRef,
      selectCreatureById,
      setMetaLastSummary,
      syncTelemetry,
    ],
  );

  const clearResetArm = useCallback(() => {
    resetArmedRef.current = false;
    setResetArmed(false);
    if (resetArmTimerRef.current !== null) {
      window.clearTimeout(resetArmTimerRef.current);
      resetArmTimerRef.current = null;
    }
  }, []);

  const handleReset = useCallback(() => {
    clearResetArm();
    resetWorldState();
    playUiCue('click');
  }, [clearResetArm, playUiCue, resetWorldState]);

  const handleRequestReset = useCallback(() => {
    if (resetArmedRef.current) {
      handleReset();
      return;
    }
    resetArmedRef.current = true;
    setResetArmed(true);
    playUiCue('click');
    showToast('Click RESET or press R again within 3.5s to reset world.');
    if (resetArmTimerRef.current !== null) {
      window.clearTimeout(resetArmTimerRef.current);
    }
    resetArmTimerRef.current = window.setTimeout(() => {
      resetArmedRef.current = false;
      resetArmTimerRef.current = null;
      if (mountedRef.current) {
        setResetArmed(false);
      }
    }, 3500);
  }, [handleReset, playUiCue, showToast]);

  const handlePresetChange = useCallback(
    (preset: PresetId) => {
      const engine = engineRef.current;
      if (!engine) return;
      resetWorldState(engine.config.seed, preset);
      playUiCue('click');
    },
    [playUiCue, resetWorldState],
  );

  const handleMapSizeChange = useCallback(
    (tier: MapScaleTier) => {
      const engine = engineRef.current;
      if (!engine) return;
      const presetSize = getMapSizePreset(tier);
      setMapScaleTier(tier);
      resetWorldState(engine.config.seed, engine.config.preset, presetSize);
      playUiCue('click');
      showToast(`World size: ${presetSize.label} (${engine.grid.cols}×${engine.grid.rows} field grid)`);
    },
    [playUiCue, resetWorldState, showToast],
  );

  const handleApplySeed = useCallback(
    (seed: number) => {
      const engine = engineRef.current;
      if (!engine) return;
      resetWorldState(seed, engine.config.preset);
      playUiCue('click');
      showToast(`Applied world seed #${seed}`);
    },
    [playUiCue, resetWorldState, showToast],
  );

  const handleRandomizeSeed = useCallback(() => {
    const nextSeed = generateRandomSeed();
    handleApplySeed(nextSeed);
  }, [handleApplySeed]);

  const handleVisualPresetChange = useCallback(
    (next: VisualPreset) => {
      visualPresetRef.current = next;
      setVisualPreset(next);
      if (next === 'turbo') {
        trackerRef.current!.particles.clear();
      }
      playUiCue('click');
      const label =
        next === 'cinematic' ? 'Cinematic' : next === 'scientific' ? 'Scientific' : 'Turbo';
      showToast(`Display preset: ${label}`);
    },
    [playUiCue, showToast],
  );

  const handleSpeedChange = useCallback(
    (nextSpeed: number) => {
      const engine = engineRef.current;
      if (!engine) return;
      if (nextSpeed < 1) {
        slowMoRef.current = true;
        setSlowMo(true);
        engine.setSpeed(1);
      } else {
        lastNormalSpeedRef.current = nextSpeed;
        slowMoRef.current = false;
        setSlowMo(false);
        engine.setSpeed(nextSpeed);
      }
      playUiCue('click');
      syncTelemetry();
    },
    [playUiCue, syncTelemetry],
  );

  const handleToggleSlowMo = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (slowMoRef.current) {
      const restore = Math.max(1, lastNormalSpeedRef.current);
      handleSpeedChange(restore);
      showToast(`Speed: ${restore}x`);
    } else {
      lastNormalSpeedRef.current = Math.max(1, engine.speed);
      handleSpeedChange(0.5);
      showToast('Slow-motion: 0.5x (S to restore)');
    }
  }, [handleSpeedChange, showToast]);

  const handleStepSpeed = useCallback(
    (delta: -1 | 1) => {
      const engine = engineRef.current;
      if (!engine) return;
      const curr = slowMoRef.current ? 0.5 : engine.speed;
      const next = stepPlaybackSpeed(curr, delta);
      if (next === curr) return;
      handleSpeedChange(next);
      showToast(`Speed: ${next}x`);
    },
    [handleSpeedChange, showToast],
  );

  const handleJumpToRelatedCreature = useCallback(
    (targetId: number, pushHistory = true) => {
      const engine = engineRef.current;
      const viewport = viewportRef.current;
      if (!engine || !viewport) return;
      const data = engine.getCreatureInspection(targetId);
      if (!data) {
        showToast(`Organism #${targetId} is no longer living.`);
        return;
      }
      const currId = selectedCreatureIdRef.current;
      if (pushHistory && currId !== null && currId !== targetId) {
        const prevAlive = Boolean(engine.getCreatureInspection(currId));
        prevInspectedIdRef.current = currId;
        setPrevInspectedId(currId);
        setPrevInspectedAlive(prevAlive);
      } else if (!pushHistory) {
        prevInspectedIdRef.current = null;
        setPrevInspectedId(null);
        setPrevInspectedAlive(false);
      }
      pauseTourOnUserAction(true);
      setHeirChainCount(0);
      selectedCreatureIdRef.current = targetId;
      lastInspectedMetaRef.current = {
        id: data.id,
        lineageId: data.genome.lineageId,
        x: data.x,
        y: data.y,
      };
      setInspectedCreature(data);
      setInspectedRelations(buildInspectedRelations(engine.creatures, data));
      setFrontDrawer('inspector');
      prevFollowPosRef.current = null;
      followSelectedRef.current = true;
      setFollowSelected(true);
      viewport.centerOn(data.x, data.y, false);
      playUiCue('select');
    },
    [pauseTourOnUserAction, playUiCue, showToast],
  );

  const handleJumpBackInspected = useCallback(() => {
    const prevId = prevInspectedIdRef.current;
    if (prevId === null) return;
    const engine = engineRef.current;
    if (!engine || !engine.hasLivingCreature(prevId)) {
      prevInspectedIdRef.current = null;
      setPrevInspectedId(null);
      setPrevInspectedAlive(false);
      showToast(`Previous organism #${prevId} is no longer living.`);
      return;
    }
    handleJumpToRelatedCreature(prevId, false);
  }, [handleJumpToRelatedCreature, showToast]);

  const handleInspectElite = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const fittest = engine.findFittestCreature();
    if (!fittest) {
      showToast('No living organisms available to inspect.');
      return;
    }
    pauseTourOnUserAction(true);
    setInspectorCompact(false);
    selectCreatureById(fittest.id);
    playUiCue('select');
  }, [pauseTourOnUserAction, playUiCue, selectCreatureById, showToast]);

  const handleToggleLayer = useCallback((key: keyof LayerVisibility) => {
    setLayers((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      layersRef.current = next;
      return next;
    });
  }, []);

  const handleBrushChange = useCallback((patch: Partial<BrushState>) => {
    setBrush((prev) => {
      const next = { ...prev, ...patch };
      brushRef.current = next;
      return next;
    });
  }, []);

  const handleReseedColony = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const added = engine.reseedColonyManual(8);
    syncTelemetry();
    if (added > 0) {
      showToast(`Reseeded +${added} founding organisms.`);
    } else {
      showToast('Cannot reseed colony (population cap or rock obstacle).');
    }
  }, [showToast, syncTelemetry]);

  const handleFieldParamChange = useCallback(
    (key: keyof FieldParams, value: number) => {
      const engine = engineRef.current;
      if (!engine) return;
      engine.updateFieldParams({ [key]: value });
      renderSceneFrameRef.current(lastRenderAlphaRef.current, performance.now() / 1000, true);
      minimapRef.current?.draw();
      if (fieldParamSyncTimerRef.current === null) {
        fieldParamSyncTimerRef.current = window.setTimeout(() => {
          fieldParamSyncTimerRef.current = null;
          if (mountedRef.current) {
            syncTelemetry();
          }
        }, 64);
      }
    },
    [syncTelemetry],
  );

  const handleResetFieldParams = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (fieldParamSyncTimerRef.current !== null) {
      window.clearTimeout(fieldParamSyncTimerRef.current);
      fieldParamSyncTimerRef.current = null;
    }
    engine.resetFieldParamsToPreset();
    syncTelemetry();
  }, [syncTelemetry]);

  const handleResetView = useCallback(() => {
    pauseTourOnUserAction(true);
    followSelectedRef.current = false;
    setFollowSelected(false);
    viewportRef.current!.resetView();
    minimapRef.current?.draw(true);
  }, [pauseTourOnUserAction]);

  const handleToggleFollow = useCallback(() => {
    setFollowSelected((prev) => {
      const next = !prev;
      followSelectedRef.current = next;
      playUiCue(next ? 'toggle_on' : 'toggle_off');
      return next;
    });
  }, [playUiCue]);

  const handleToggleFollowHeir = useCallback(() => {
    setFollowHeir((prev) => {
      const next = !prev;
      followHeirRef.current = next;
      playUiCue(next ? 'toggle_on' : 'toggle_off');
      return next;
    });
  }, [playUiCue]);

  const handleToggleInspectorCompact = useCallback(() => {
    setInspectorCompact((prev) => {
      const next = !prev;
      if (!next && meta.metaOpenRef.current && typeof window !== 'undefined' && window.innerWidth < 1440) {
        meta.closeMetaPanel(false);
      }
      return next;
    });
  }, [meta]);

  const handleCompactPillWidthChange = useCallback((width: number) => {
    compactPillWidthRef.current = width;
  }, []);

  const handleToggleMinimap = useCallback(() => {
    if (observer.glassModeRef.current) {
      setGlassMinimapOverride((prev) => {
        const next = !(prev ?? false);
        playUiCue(next ? 'toggle_on' : 'toggle_off');
        return next;
      });
      return;
    }
    setMinimapOpen((prev) => {
      const next = !prev;
      playUiCue(next ? 'toggle_on' : 'toggle_off');
      return next;
    });
  }, [observer.glassModeRef, playUiCue]);

  const handleMinimapTeleport = useCallback(
    (worldX: number, worldY: number) => {
      pauseTourOnUserAction(true);
      followSelectedRef.current = false;
      setFollowSelected(false);
      viewportRef.current?.centerOn(worldX, worldY, true);
      minimapRef.current?.draw(true);
    },
    [pauseTourOnUserAction],
  );

  const handleZoomStep = useCallback(
    (factor: number) => {
      const viewport = viewportRef.current;
      if (!viewport) return;
      pauseTourOnUserAction(true);
      viewport.zoomAt(factor, viewport.viewWidth * 0.5, viewport.viewHeight * 0.5);
      minimapRef.current?.draw(true);
    },
    [pauseTourOnUserAction],
  );

  const closeAboutModal = useCallback((restoreFocus = false) => {
    aboutOpenRef.current = false;
    setAboutOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => aboutButtonRef.current?.focus());
    }
  }, []);

  const handleToggleAbout = useCallback(() => {
    const next = !aboutOpenRef.current;
    aboutOpenRef.current = next;
    setAboutOpen(next);
    playUiCue(next ? 'toggle_on' : 'toggle_off');
    if (!next) {
      requestAnimationFrame(() => aboutButtonRef.current?.focus());
    }
  }, [playUiCue]);

  const handleToggleSidebar = useCallback(() => {
    setSidebarOpen((open) => {
      const next = !open;
      playUiCue(next ? 'toggle_on' : 'toggle_off');
      return next;
    });
  }, [playUiCue]);

  const handleToggleLabMode = useCallback(() => {
    setLabMode((prev) => {
      const next = !prev;
      if (next) {
        setSidebarOpen(typeof window === 'undefined' || window.innerWidth >= 1280);
        setOnboardingDismissed(true);
        setOnboardingForced(false);
      } else {
        setSidebarOpen(false);
        meta.closeMetaPanel(false);
      }
      playUiCue(next ? 'toggle_on' : 'toggle_off');
      showToast(next ? 'Lab Mode enabled.' : 'Returned to Watch Mode.');
      return next;
    });
  }, [meta, playUiCue, showToast]);

  const handleEnterLabMode = useCallback(() => {
    setLabMode(true);
    setSidebarOpen(typeof window === 'undefined' || window.innerWidth >= 1280);
    setOnboardingDismissed(true);
    setOnboardingForced(false);
    playUiCue('toggle_on');
  }, [playUiCue]);

  const handleDismissOnboarding = useCallback(() => {
    setOnboardingDismissed(true);
    setOnboardingForced(false);
    playUiCue('deselect');
  }, [playUiCue]);

  const handleReplayOnboarding = useCallback(() => {
    closeAboutModal(false);
    setOnboardingDismissed(false);
    setOnboardingForced(true);
    playUiCue('toggle_on');
  }, [closeAboutModal, playUiCue]);

  const handleToggleMetaGuarded = useCallback(() => {
    const opening = !meta.metaOpenRef.current;
    if (opening) {
      setOnboardingDismissed(true);
      setOnboardingForced(false);
      if (selectedCreatureIdRef.current !== null && !inspectorCompactRef.current && typeof window !== 'undefined' && window.innerWidth < 1440) {
        setInspectorCompact(true);
      }
    }
    meta.handleToggleMeta();
  }, [meta]);

  const handleCloseInspector = useCallback(() => {
    selectCreatureById(null);
    playUiCue('deselect');
  }, [playUiCue, selectCreatureById]);

  const handleCloseAbout = useCallback(() => {
    closeAboutModal(true);
  }, [closeAboutModal]);

  const handleBringInspectorToFront = useCallback(() => {
    setFrontDrawer('inspector');
  }, []);

  const handleBringMetaToFront = useCallback(() => {
    setFrontDrawer('meta');
  }, []);

  const fullscreen = useFullscreenAndHotkeys({
    mountedRef,
    resizeCanvasesRef,
    renderSceneFrameRef,
    lastRenderAlphaRef,
    aboutOpenRef,
    metaOpenRef: meta.metaOpenRef,
    onboardingVisibleRef,
    glassModeRef: observer.glassModeRef,
    selectedCreatureIdRef,
    visualPresetRef,
    followSelectedRef,
    viewportRef,
    setFollowSelected,
    closeAboutModal,
    closeMetaPanel: meta.closeMetaPanel,
    handleDismissOnboarding,
    handleToggleAbout,
    handleToggleGlass: observer.handleToggleGlass,
    selectCreatureById,
    handleTogglePause,
    handleStepOnce,
    handleReset: handleRequestReset,
    handleResetView,
    handleToggleMinimap,
    handleZoomStep,
    pauseTourOnUserAction: observer.pauseTourOnUserAction,
    handleToggleLayer,
    handleVisualPresetChange,
    handleToggleTour: observer.handleToggleTour,
    handleNextTourShot: observer.handleNextTourShot,
    handleToggleSlowMo,
    handleStepSpeed,
    handleToggleAudioMute: audio.handleToggleAudioMute,
    showToast,
  });
  isFullscreenRef.current = fullscreen.isFullscreenRef.current;

  const effectiveSpeed = slowMo ? 0.5 : telemetry.speed;
  const effectiveMinimapOpen = observer.glassMode
    ? (glassMinimapOverride ?? false)
    : minimapOpen;
  const onboardingVisible = !observer.glassMode && !onboardingDismissed;
  onboardingVisibleRef.current = onboardingVisible;
  const compactPillOpen = Boolean(inspectedCreature && inspectorCompact);
  const topBannerStyle = computeTopBannerLayout({
    compactPillOpen,
    inspectedOpen: Boolean(inspectedCreature),
    metaOpen: meta.metaOpen,
    glassMode: observer.glassMode,
    tourActive: observer.tourActive,
  });

  const statusFooterPulse = useMemo<StatusFooterPulse>(
    () => ({
      herb: telemetry.evolution.herbivoreCount,
      omni: telemetry.evolution.omnivoreCount,
      carn: telemetry.evolution.carnivoreCount,
      species: telemetry.evolution.speciesCount,
      floraPct: telemetry.stats.habitableFloraCoverage * 100,
      season: telemetry.stats.season,
      circadianPhase: telemetry.stats.circadianPhase,
      disturbanceKind: telemetry.stats.disturbance.kind,
      disturbanceIntensity: telemetry.stats.disturbance.intensity,
      infectedCount: telemetry.evolution.infectedCount,
      tourActive: observer.tourActive,
      dispatchEnabled: observer.dispatchEnabled,
    }),
    [
      telemetry.evolution.herbivoreCount,
      telemetry.evolution.omnivoreCount,
      telemetry.evolution.carnivoreCount,
      telemetry.evolution.speciesCount,
      telemetry.stats.habitableFloraCoverage,
      telemetry.stats.season,
      telemetry.stats.circadianPhase,
      telemetry.stats.disturbance.kind,
      telemetry.stats.disturbance.intensity,
      telemetry.evolution.infectedCount,
      observer.tourActive,
      observer.dispatchEnabled,
    ],
  );

  return (
    <div
      data-testid="evoslab-app"
      data-version={APP_VERSION}
      className="flex flex-col w-screen h-screen bg-[#FFF6B3] text-black overflow-hidden"
    >
      {!observer.glassMode && (
        <TopBar
          paused={telemetry.paused}
          speed={telemetry.speed}
          effectiveSpeed={effectiveSpeed}
          preset={telemetry.preset}
          mapScaleTier={mapScaleTier}
          worldDimensionsLabel={`Custom (${engineRef.current!.grid.width}×${engineRef.current!.grid.height})`}
          isFullscreen={fullscreen.isFullscreen}
          tourActive={observer.tourActive}
          glassMode={observer.glassMode}
          audioMuted={audio.audioSettings.muted}
          audioUnlockState={audio.audioUnlockState}
          visualPreset={visualPreset}
          tick={telemetry.tick}
          fps={fps}
          tps={tps}
          population={telemetry.evolution.population}
          maxGeneration={telemetry.evolution.maxGeneration}
          rendererMode={rendererMode}
          sidebarOpen={sidebarOpen}
          metaOpen={meta.metaOpen}
          aboutOpen={aboutOpen}
          labMode={labMode}
          resetArmed={resetArmed}
          metaButtonRef={metaToggleBtnRef}
          aboutButtonRef={aboutButtonRef}
          onTogglePause={handleTogglePause}
          onStepOnce={handleStepOnce}
          onReset={handleRequestReset}
          onPresetChange={handlePresetChange}
          onMapSizeChange={handleMapSizeChange}
          onToggleFullscreen={fullscreen.handleToggleFullscreenClick}
          onToggleTour={observer.handleToggleTour}
          onToggleGlass={observer.handleToggleGlass}
          onToggleAudioMute={audio.handleToggleAudioMute}
          onVisualPresetChange={handleVisualPresetChange}
          onSpeedChange={handleSpeedChange}
          onInspectElite={handleInspectElite}
          onToggleMeta={handleToggleMetaGuarded}
          onSaveJSON={persistence.handleSaveJSON}
          onSaveBinary={persistence.handleSaveBinary}
          onLoadFile={persistence.handleLoadFile}
          onResetView={handleResetView}
          onToggleSidebar={handleToggleSidebar}
          onToggleAbout={handleToggleAbout}
          onToggleLabMode={handleToggleLabMode}
        />
      )}

      {onboardingVisible && (
        <OnboardingCard
          forceVisible={onboardingForced}
          onToggleTour={observer.handleToggleTour}
          onInspectCreature={handleInspectElite}
          onEnterLabMode={handleEnterLabMode}
          onDismiss={handleDismissOnboarding}
        />
      )}

      <main className="flex-1 flex min-h-0 overflow-hidden">
        <div
          className={
            observer.glassMode
              ? 'flex-1 relative flex min-w-0 min-h-0'
              : 'flex-1 relative drafting-grid p-2.5 flex min-w-0 min-h-0'
          }
        >
          <div
            ref={containerRef}
            className={
              observer.glassMode
                ? 'relative flex-1 bg-[#050811] overflow-hidden'
                : 'relative flex-1 border-4 border-black brutal-shadow bg-[#050811] overflow-hidden'
            }
          >
            <div className="es-arena-contain absolute inset-0">
              <canvas
                ref={fieldCanvasRef}
                className="absolute inset-0 w-full h-full block"
                data-testid="field-canvas"
              />
              <canvas
                ref={overlayCanvasRef}
                className={`absolute inset-0 w-full h-full block touch-none ${
                  pointer.isPanning ? 'cursor-grabbing' : cursorIdle ? 'cursor-none' : 'cursor-crosshair'
                }`}
                data-testid="overlay-canvas"
                onDoubleClick={pointer.handleCanvasDoubleClick}
                onPointerDown={pointer.handlePointerDown}
                onPointerMove={pointer.handlePointerMove}
                onPointerUp={pointer.handlePointerUp}
                onPointerCancel={pointer.handlePointerUp}
                onLostPointerCapture={pointer.handleLostPointerCapture}
                onPointerLeave={pointer.handlePointerLeave}
                onMouseDown={(e) => {
                  if (e.button === 1) e.preventDefault();
                }}
                onContextMenu={(e) => e.preventDefault()}
              />
            </div>

            <ArenaOverlays
              glassMode={observer.glassMode}
              glassDockHovered={observer.glassDockHovered}
              glassDockIdle={observer.glassDockIdle}
              paused={telemetry.paused}
              slowMo={slowMo}
              audioMuted={audio.audioSettings.muted}
              tourActive={observer.tourActive}
              tourLabel={observer.tourLabel}
              tourShortTag={observer.tourShortTag}
              tourDwellPct={tourDwellPct}
              hasInspectedCreature={Boolean(inspectedCreature)}
              toastMessage={toastMessage}
              dispatch={observer.dispatch}
              topBannerStyle={topBannerStyle}
              visualPreset={visualPreset}
              temperatureOverlayOpen={layers.temperature}
              metaOpen={meta.metaOpen}
              minimapOpen={effectiveMinimapOpen}
              telemetry={telemetry}
              extinctionDismissed={extinctionDismissed}
              onSetGlassDockHovered={observer.setGlassDockHovered}
              onToggleGlass={observer.handleToggleGlass}
              onTogglePause={handleTogglePause}
              onToggleSlowMo={handleToggleSlowMo}
              onToggleAudioMute={audio.handleToggleAudioMute}
              onToggleTour={observer.handleToggleTour}
              onNextTourShot={observer.handleNextTourShot}
              onDispatchJump={observer.handleDispatchJump}
              onMuteDispatch={observer.handleMuteDispatch}
              onClearDispatch={observer.clearDispatchBanner}
              onSetExtinctionDismissed={setExtinctionDismissed}
              onReseedColony={handleReseedColony}
              onBrushChange={handleBrushChange}
              onShowToast={showToast}
              onReset={handleReset}
            />

            <WorldMinimap
              ref={minimapRef}
              engineRef={engineRef}
              viewportRef={viewportRef}
              selectedCreatureIdRef={selectedCreatureIdRef}
              open={effectiveMinimapOpen}
              hiddenWhenIdle={
                observer.glassMode && observer.glassDockIdle && !observer.glassDockHovered
              }
              onToggle={handleToggleMinimap}
              onTeleport={handleMinimapTeleport}
              onZoomStep={handleZoomStep}
              onResetView={handleResetView}
            />

            {inspectedCreature && (
              <CreatureInspector
                data={inspectedCreature}
                relations={inspectedRelations}
                prevInspectedId={prevInspectedId}
                prevInspectedAlive={prevInspectedAlive}
                heirChainCount={heirChainCount}
                followSelected={followSelected}
                compact={inspectorCompact}
                followHeir={followHeir}
                labMode={labMode}
                tourLabel={observer.tourActive ? observer.tourLabel : null}
                tourShortTag={observer.tourActive ? observer.tourShortTag : null}
                tourDwellPct={tourDwellPct}
                bothDrawersOpen={Boolean(inspectedCreature && meta.metaOpen)}
                glassMode={observer.glassMode}
                zIndexClass={frontDrawer === 'inspector' ? 'z-[35]' : 'z-30'}
                onBringToFront={handleBringInspectorToFront}
                onToggleFollow={handleToggleFollow}
                onToggleCompact={handleToggleInspectorCompact}
                onCompactWidthChange={handleCompactPillWidthChange}
                onToggleFollowHeir={handleToggleFollowHeir}
                onOpenLabMode={handleEnterLabMode}
                onNextTourShot={observer.handleNextTourShot}
                onJumpToCreature={handleJumpToRelatedCreature}
                onJumpBack={handleJumpBackInspected}
                onSelectFittest={handleInspectElite}
                onClose={handleCloseInspector}
              />
            )}

            {!observer.glassMode && meta.metaOpen && (
              <MetaEvolutionPanel
                liveMetrics={meta.liveOpenEnded}
                livePreset={telemetry.preset}
                provider="heuristic"
                configuredMode="offline-heuristic"
                archive={meta.metaArchive}
                busy={meta.metaBusy}
                lastSummary={meta.metaLastSummary}
                hasInspector={Boolean(inspectedCreature)}
                bothDrawersOpen={Boolean(inspectedCreature && meta.metaOpen)}
                zIndexClass={frontDrawer === 'meta' ? 'z-[35]' : 'z-30'}
                onBringToFront={handleBringMetaToFront}
                hasTerrainLegend={visualPreset === 'scientific'}
                hasBottomDock={effectiveMinimapOpen}
                onRunCycle={meta.handleMetaRunCycle}
                onTestSyntaxError={meta.handleMetaTestSyntax}
                onTestExtinction={meta.handleMetaTestExtinction}
                onSelectElite={meta.handleMetaSelectElite}
                onRollback={meta.handleMetaRollback}
                onResetArchive={meta.handleMetaResetArchive}
                onClose={meta.handleCloseMeta}
              />
            )}
          </div>
        </div>

        {!observer.glassMode && sidebarOpen && (
          <ControlSidebar
            layers={layers}
            brush={brush}
            fieldParams={telemetry.fieldParams}
            stats={telemetry.stats}
            evolution={telemetry.evolution}
            history={telemetry.history}
            lodLevel={lodLevel}
            activeParticles={activeParticles}
            seed={telemetry.seed}
            slots={persistence.slots}
            slotBusy={persistence.slotBusy}
            capturingPng={persistence.capturingPng}
            audioSettings={audio.audioSettings}
            audioUnlockState={audio.audioUnlockState}
            onToggleAudioMute={audio.handleToggleAudioMute}
            onAudioSettingsChange={audio.handleAudioSettingsChange}
            onResetAudioSettings={audio.handleResetAudioSettings}
            onToggleLayer={handleToggleLayer}
            onBrushChange={handleBrushChange}
            onFieldParamChange={handleFieldParamChange}
            onResetFieldParams={handleResetFieldParams}
            onApplySeed={handleApplySeed}
            onRandomizeSeed={handleRandomizeSeed}
            onSaveSlot={persistence.handleSaveSlot}
            onLoadSlot={persistence.handleLoadSlot}
            onClearSlot={persistence.handleClearSlot}
            onCapturePNG={persistence.handleCapturePNG}
            onExportCSV={persistence.handleExportCSV}
          />
        )}
      </main>

      {!observer.glassMode && labMode && (
        <StatusFooter
          probe={pointer.probe}
          pulse={statusFooterPulse}
          onJumpToShock={observer.handleJumpToShock}
          onJumpToOutbreak={observer.handleJumpToOutbreak}
          onToggleTour={observer.handleToggleTour}
          onUnmuteDispatch={observer.handleUnmuteDispatch}
        />
      )}

      {aboutOpen && (
        <AboutModal
          appVersion={APP_VERSION}
          onReplayGuide={handleReplayOnboarding}
          onClose={handleCloseAbout}
        />
      )}
    </div>
  );
}

export default App;
