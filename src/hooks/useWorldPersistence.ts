import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { AudioSettings, UiAudioCueKind } from '../audio/types.ts';
import {
  compositeCanvasesToBlob,
  formatEcologyHistoryCSV,
  triggerBlobDownload,
} from '../core/exportUtils.ts';
import {
  clearWorldSlotWithStatus,
  loadSessionSlotSummaries,
  loadWorldSlot,
  saveWorldSlot,
} from '../core/slotStorage.ts';
import type { QuickSaveSlotId, QuickSaveSlotMap } from '../core/slotStorage.ts';
import { saveWorkspacePrefs, type WorkspacePrefs } from '../core/storage.ts';
import { mergePrefsPreservingTier } from '../core/uiFormatters.ts';
import {
  decodeSnapshotBinary,
  decodeSnapshotJSON,
  encodeSnapshotBinary,
  encodeSnapshotJSON,
  isBinarySnapshot,
} from '../engine/index.ts';
import type { MapScaleTier, SimulationEngine, WorldSnapshot } from '../engine/index.ts';
import { OverlayRenderer } from '../renderer/OverlayRenderer.ts';
import type { ViewportController } from '../renderer/ViewportController.ts';
import type { VisualStateTracker } from '../renderer/VisualStateTracker.ts';
import type { WebGLFieldRenderer } from '../renderer/WebGLFieldRenderer.ts';
import type { BrushState, LayerVisibility, VisualPreset } from '../renderer/types.ts';

const MAX_SNAPSHOT_FILE_BYTES = 96 * 1024 * 1024;

export interface UseWorldPersistenceArgs {
  initialMapScaleTier: MapScaleTier;
  visualPreset: VisualPreset;
  mapScaleTier: MapScaleTier | null;
  labMode: boolean;
  onboardingDismissed: boolean;
  sidebarOpen: boolean;
  minimapOpen: boolean;
  followHeir: boolean;
  dispatchEnabled: boolean;
  slowMo: boolean;
  audioSettings: AudioSettings;
  layers: LayerVisibility;
  brush: BrushState;
  engineRef: MutableRefObject<SimulationEngine | null>;
  fieldCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  overlayCanvasRef: MutableRefObject<HTMLCanvasElement | null>;
  fieldRendererRef: MutableRefObject<WebGLFieldRenderer | null>;
  overlayRendererRef: MutableRefObject<OverlayRenderer | null>;
  trackerRef: MutableRefObject<VisualStateTracker | null>;
  viewportRef: MutableRefObject<ViewportController | null>;
  selectedCreatureIdRef: MutableRefObject<number | null>;
  visualPresetRef: MutableRefObject<VisualPreset>;
  lastRenderAlphaRef: MutableRefObject<number>;
  worldLoadOpIdRef: MutableRefObject<number>;
  mountedRef: MutableRefObject<boolean>;
  renderSceneFrameRef: MutableRefObject<(alpha: number, nowSec: number, forceRedraw?: boolean) => void>;
  applyLoadedSnapshot: (snapshot: WorldSnapshot) => void;
  showToast: (msg: string) => void;
  warnStorageFailure: () => void;
  playUiCue?: (kind: UiAudioCueKind) => void;
}

export function useWorldPersistence({
  initialMapScaleTier,
  visualPreset,
  mapScaleTier,
  labMode,
  onboardingDismissed,
  sidebarOpen,
  minimapOpen,
  followHeir,
  dispatchEnabled,
  slowMo,
  audioSettings,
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
}: UseWorldPersistenceArgs) {
  const slotOpIdRef = useRef<number>(0);
  const slotOpInFlightRef = useRef<boolean>(false);
  const capturingPngRef = useRef<boolean>(false);
  const brushPrefsTimerRef = useRef<number | null>(null);
  const pendingPrefsPayloadRef = useRef<WorkspacePrefs | null>(null);
  const prefsMountedRef = useRef<boolean>(false);
  const lastValidTierRef = useRef<MapScaleTier | null>(initialMapScaleTier);
  const prevNonBrushPrefsRef = useRef<string>('');

  const [slots, setSlots] = useState<QuickSaveSlotMap>(() => loadSessionSlotSummaries());
  const [slotBusy, setSlotBusy] = useState<QuickSaveSlotId | null>(null);
  const [capturingPng, setCapturingPng] = useState<boolean>(false);

  const flushPendingPrefs = useCallback(() => {
    if (brushPrefsTimerRef.current !== null) {
      window.clearTimeout(brushPrefsTimerRef.current);
      brushPrefsTimerRef.current = null;
    }
    const pending = pendingPrefsPayloadRef.current;
    if (pending) {
      pendingPrefsPayloadRef.current = null;
      if (!saveWorkspacePrefs(pending)) {
        warnStorageFailure();
      }
    }
  }, [warnStorageFailure]);

  useEffect(() => {
    const onPageHide = () => flushPendingPrefs();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      flushPendingPrefs();
    };
  }, [flushPendingPrefs]);

  useEffect(() => {
    const mergedTier = mergePrefsPreservingTier(lastValidTierRef.current, mapScaleTier);
    lastValidTierRef.current = mergedTier;
    const nonBrushSig = `${visualPreset}|${mergedTier ?? 'null'}|${labMode ? 1 : 0}|${onboardingDismissed ? 1 : 0}|${sidebarOpen ? 1 : 0}|${minimapOpen ? 1 : 0}|${followHeir ? 1 : 0}|${dispatchEnabled ? 1 : 0}|${slowMo ? 1 : 0}|${audioSettings.muted ? 1 : 0}|${layers.terrain ? 1 : 0}${layers.nutrients ? 1 : 0}${layers.pheromones ? 1 : 0}${layers.hazard ? 1 : 0}${layers.temperature ? 1 : 0}${layers.contours ? 1 : 0}${layers.grid ? 1 : 0}${layers.creatures ? 1 : 0}${layers.sensorRays ? 1 : 0}${layers.objects ? 1 : 0}${layers.signals ? 1 : 0}${layers.particles ? 1 : 0}`;
    if (!prefsMountedRef.current) {
      prefsMountedRef.current = true;
      prevNonBrushPrefsRef.current = nonBrushSig;
      return;
    }

    const payload = {
      visualPreset,
      mapScaleTier: mergedTier ?? undefined,
      labMode,
      onboardingDismissed,
      sidebarOpen,
      minimapOpen,
      followHeir,
      dispatchEnabled,
      playbackSlowMo: slowMo,
      audio: audioSettings,
      layers,
      brush,
    };

    if (brushPrefsTimerRef.current !== null) {
      window.clearTimeout(brushPrefsTimerRef.current);
      brushPrefsTimerRef.current = null;
    }

    if (prevNonBrushPrefsRef.current !== nonBrushSig) {
      prevNonBrushPrefsRef.current = nonBrushSig;
      pendingPrefsPayloadRef.current = null;
      if (!saveWorkspacePrefs(payload)) {
        warnStorageFailure();
      }
    } else {
      pendingPrefsPayloadRef.current = payload;
      brushPrefsTimerRef.current = window.setTimeout(() => {
        brushPrefsTimerRef.current = null;
        const pending = pendingPrefsPayloadRef.current;
        pendingPrefsPayloadRef.current = null;
        if (!pending) return;
        if (!saveWorkspacePrefs(pending)) {
          warnStorageFailure();
        }
      }, 250);
    }
  }, [
    visualPreset,
    mapScaleTier,
    labMode,
    onboardingDismissed,
    sidebarOpen,
    minimapOpen,
    followHeir,
    dispatchEnabled,
    slowMo,
    audioSettings,
    layers,
    brush,
    mountedRef,
    warnStorageFailure,
  ]);

  const handleSaveJSON = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    try {
      const snap = engine.serialize({ selectedCreatureId: selectedCreatureIdRef.current });
      const json = encodeSnapshotJSON(snap);
      const blob = new Blob([json], { type: 'application/json' });
      triggerBlobDownload(blob, `evoslab-tick-${engine.tick}.evoslab.json`);
      playUiCue?.('save');
      showToast(`Exported JSON snapshot at tick ${engine.tick}`);
    } catch (err) {
      showToast(`Snapshot export error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [engineRef, playUiCue, selectedCreatureIdRef, showToast]);

  const handleSaveBinary = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    try {
      const snap = engine.serialize(
        { selectedCreatureId: selectedCreatureIdRef.current },
        { typedBuffers: true },
      );
      const bytes = encodeSnapshotBinary(snap);
      const buffer =
        bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
          ? (bytes.buffer as ArrayBuffer)
          : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      const blob = new Blob([buffer], { type: 'application/octet-stream' });
      triggerBlobDownload(blob, `evoslab-tick-${engine.tick}.evoslab.bin`);
      playUiCue?.('save');
      showToast(`Exported BIN snapshot (${(bytes.byteLength / 1024).toFixed(1)} KB)`);
    } catch (err) {
      showToast(`Snapshot export error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [engineRef, playUiCue, selectedCreatureIdRef, showToast]);

  const handleSaveSlot = useCallback(
    async (slotId: QuickSaveSlotId) => {
      const engine = engineRef.current;
      if (!engine || slotOpInFlightRef.current) return;
      slotOpInFlightRef.current = true;
      const opId = ++slotOpIdRef.current;
      setSlotBusy(slotId);
      try {
        const snap = engine.serialize(
          { selectedCreatureId: selectedCreatureIdRef.current },
          { typedBuffers: true },
        );
        const res = await saveWorldSlot(slotId, snap);
        if (!mountedRef.current || slotOpIdRef.current !== opId) return;
        setSlots(res.slots);
        if (!res.persistedPayload) {
          showToast(`Saved ${slotId.toUpperCase()} in memory only (IndexedDB blocked/unavailable).`);
        } else if (!res.persistedSummary) {
          warnStorageFailure();
        } else {
          playUiCue?.('save');
          showToast(`Saved ${slotId.toUpperCase()} (tick ${snap.tick})`);
        }
      } catch (err) {
        if (mountedRef.current && slotOpIdRef.current === opId) {
          showToast(`Slot save error: ${err instanceof Error ? err.message : String(err)}`);
        }
      } finally {
        if (slotOpIdRef.current === opId) {
          slotOpInFlightRef.current = false;
        }
        if (mountedRef.current && slotOpIdRef.current === opId) {
          setSlotBusy(null);
        }
      }
    },
    [engineRef, mountedRef, playUiCue, selectedCreatureIdRef, showToast, warnStorageFailure],
  );

  const handleLoadSlot = useCallback(
    async (slotId: QuickSaveSlotId) => {
      if (slotOpInFlightRef.current) return;
      slotOpInFlightRef.current = true;
      const opId = ++slotOpIdRef.current;
      const worldOpId = ++worldLoadOpIdRef.current;
      setSlotBusy(slotId);
      try {
        const snap = await loadWorldSlot(slotId);
        if (!mountedRef.current) return;
        if (!snap) {
          if (slotOpIdRef.current === opId) {
            setSlots(loadSessionSlotSummaries());
            if (worldLoadOpIdRef.current === worldOpId) {
              showToast(`${slotId.toUpperCase()} has no stored world payload.`);
            }
          }
          return;
        }
        if (worldLoadOpIdRef.current !== worldOpId || slotOpIdRef.current !== opId) return;
        applyLoadedSnapshot(snap);
        playUiCue?.('load');
        showToast(`Loaded ${slotId.toUpperCase()} at tick ${snap.tick}`);
      } catch (err) {
        if (mountedRef.current && slotOpIdRef.current === opId) {
          setSlots(loadSessionSlotSummaries());
          if (worldLoadOpIdRef.current === worldOpId) {
            showToast(`Slot load error: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      } finally {
        if (slotOpIdRef.current === opId) {
          slotOpInFlightRef.current = false;
        }
        if (mountedRef.current && slotOpIdRef.current === opId) {
          setSlotBusy(null);
        }
      }
    },
    [applyLoadedSnapshot, mountedRef, playUiCue, showToast, worldLoadOpIdRef],
  );

  const handleClearSlot = useCallback(
    async (slotId: QuickSaveSlotId) => {
      if (slotOpInFlightRef.current) return;
      slotOpInFlightRef.current = true;
      const opId = ++slotOpIdRef.current;
      setSlotBusy(slotId);
      try {
        const res = await clearWorldSlotWithStatus(slotId);
        if (!mountedRef.current || slotOpIdRef.current !== opId) return;
        setSlots(res.slots);
        if (!res.persistedSummary) {
          warnStorageFailure();
        }
        showToast(`Cleared ${slotId.toUpperCase()}`);
      } catch (err) {
        if (mountedRef.current && slotOpIdRef.current === opId) {
          showToast(`Slot clear error: ${err instanceof Error ? err.message : String(err)}`);
        }
      } finally {
        if (slotOpIdRef.current === opId) {
          slotOpInFlightRef.current = false;
        }
        if (mountedRef.current && slotOpIdRef.current === opId) {
          setSlotBusy(null);
        }
      }
    },
    [mountedRef, showToast, warnStorageFailure],
  );

  const handleExportCSV = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (engine.history.length === 0) {
      showToast('No ecology samples recorded yet.');
      return;
    }
    try {
      const csv = formatEcologyHistoryCSV(engine.history);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      triggerBlobDownload(
        blob,
        `evoslab-${engine.config.preset}-seed${engine.config.seed}-t${engine.tick}.csv`,
      );
      playUiCue?.('save');
      showToast(`Exported ${engine.history.length} ecology rows to CSV`);
    } catch (err) {
      showToast(`CSV export failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [engineRef, playUiCue, showToast]);

  const handleCapturePNG = useCallback(async () => {
    if (capturingPngRef.current) return;
    const engine = engineRef.current;
    const fieldCanvas = fieldCanvasRef.current;
    const overlayCanvas = overlayCanvasRef.current;
    const fieldRenderer = fieldRendererRef.current;
    const overlayRenderer = overlayRendererRef.current;
    if (!engine || !fieldCanvas || !overlayCanvas || !fieldRenderer || !overlayRenderer) {
      return;
    }
    if (fieldRenderer.isContextLost()) {
      showToast('WebGL context lost — cannot capture PNG.');
      return;
    }
    capturingPngRef.current = true;
    setCapturingPng(true);
    try {
      const snapPreset = engine.config.preset;
      const snapSeed = engine.config.seed;
      const snapTick = engine.tick;
      const snapW = fieldCanvas.width;
      const snapH = fieldCanvas.height;
      const captureAlpha = engine.paused ? 1 : lastRenderAlphaRef.current;
      const tracker = trackerRef.current;
      const viewport = viewportRef.current;
      if (tracker && viewport) {
        const currentLod = OverlayRenderer.computeLod(
          viewport.getTransform().scale,
          visualPresetRef.current,
        );
        tracker.sync(
          {
            tick: engine.tick,
            creatures: engine.creatures,
            rigidObjects: engine.rigidObjects,
          },
          0,
          false,
          currentLod,
          0,
          engine.grid.width,
          engine.grid.height,
          engine.grid.boundary === 'toroidal',
          captureAlpha,
          0,
          viewport.getVisibleWorldBounds(12),
          viewport.getTransform().scale,
        );
      }
      // Synchronous draw immediately before readback avoids blank WebGL frames (preserveDrawingBuffer: false).
      renderSceneFrameRef.current(captureAlpha, performance.now() / 1000, true);
      const blob = await compositeCanvasesToBlob(fieldCanvas, overlayCanvas);
      if (!mountedRef.current) return;
      triggerBlobDownload(
        blob,
        `evoslab-${snapPreset}-seed${snapSeed}-t${snapTick}.png`,
      );
      playUiCue?.('save');
      showToast(`Captured ${snapW}x${snapH} PNG frame`);
    } catch (err) {
      if (mountedRef.current) {
        showToast(`PNG capture failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      capturingPngRef.current = false;
      if (mountedRef.current) {
        setCapturingPng(false);
      }
    }
  }, [
    engineRef,
    fieldCanvasRef,
    fieldRendererRef,
    lastRenderAlphaRef,
    mountedRef,
    overlayCanvasRef,
    overlayRendererRef,
    playUiCue,
    renderSceneFrameRef,
    showToast,
    trackerRef,
    viewportRef,
    visualPresetRef,
  ]);

  const handleLoadFile = useCallback(
    async (file: File) => {
      const engine = engineRef.current;
      if (!engine) return;
      if (file.size > MAX_SNAPSHOT_FILE_BYTES) {
        showToast(
          `Snapshot file too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Max allowed is 96 MB.`,
        );
        return;
      }
      const loadOpId = ++worldLoadOpIdRef.current;
      try {
        const arrayBuf = await file.arrayBuffer();
        if (!mountedRef.current || worldLoadOpIdRef.current !== loadOpId) return;
        const bytes = new Uint8Array(arrayBuf);
        const snapshot = isBinarySnapshot(bytes)
          ? decodeSnapshotBinary(bytes)
          : decodeSnapshotJSON(new TextDecoder().decode(bytes));

        applyLoadedSnapshot(snapshot);
        playUiCue?.('load');
        showToast(`Loaded world snapshot at tick ${engine.tick}`);
      } catch (err) {
        if (mountedRef.current && worldLoadOpIdRef.current === loadOpId) {
          showToast(`Snapshot load error: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    },
    [applyLoadedSnapshot, engineRef, mountedRef, playUiCue, showToast, worldLoadOpIdRef],
  );

  return {
    slots,
    slotBusy,
    capturingPng,
    handleSaveJSON,
    handleSaveBinary,
    handleSaveSlot,
    handleLoadSlot,
    handleClearSlot,
    handleExportCSV,
    handleCapturePNG,
    handleLoadFile,
  };
}
