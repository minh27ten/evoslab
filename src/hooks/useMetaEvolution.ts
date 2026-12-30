import { useCallback, useEffect, useRef, useState } from 'react';
import type { MutableRefObject } from 'react';
import type { UiAudioCueKind } from '../audio/types.ts';
import {
  clearStoredMetaArchive,
  loadStoredMetaArchive,
  saveStoredMetaArchive,
} from '../core/storage.ts';
import { formatFixed } from '../core/uiFormatters.ts';
import {
  OfflineMetaPipeline,
  SimulationEngine,
  WORLD_PRESETS,
  compileSandboxedRule,
  computeOpenEndedMetrics,
} from '../engine/index.ts';
import type {
  EcologyRuleHook,
  MetaArchive,
  MetaCycleResult,
  OpenEndedMetrics,
  RulePatch,
} from '../engine/index.ts';

function compileActivePatchHook(patch: RulePatch | null): EcologyRuleHook | null {
  if (!patch?.customRuleCode) return null;
  try {
    return compileSandboxedRule(patch.customRuleCode);
  } catch {
    return null;
  }
}

function getMetaPresetMismatchMessage(
  pipeline: OfflineMetaPipeline,
  engine: SimulationEngine,
): string | null {
  const active = pipeline.store.getActiveStableElite();
  if (!active || active.worldConfig.preset === engine.config.preset) {
    return null;
  }
  return `Archive belongs to ${WORLD_PRESETS[active.worldConfig.preset].label}; click RESET ARCHIVE to rebase for ${WORLD_PRESETS[engine.config.preset].label}.`;
}

export interface UseMetaEvolutionArgs {
  engineRef: MutableRefObject<SimulationEngine | null>;
  mountedRef: MutableRefObject<boolean>;
  worldLoadOpIdRef: MutableRefObject<number>;
  metaToggleBtnRef: MutableRefObject<HTMLButtonElement | null>;
  warnStorageRef: MutableRefObject<() => void>;
  showToast: (msg: string) => void;
  syncTelemetryRef: MutableRefObject<() => void>;
  setFrontDrawer: (drawer: 'inspector' | 'meta') => void;
  playUiCue?: (kind: UiAudioCueKind) => void;
}

export function useMetaEvolution({
  engineRef,
  mountedRef,
  worldLoadOpIdRef,
  metaToggleBtnRef,
  warnStorageRef,
  showToast,
  syncTelemetryRef,
  setFrontDrawer,
  playUiCue,
}: UseMetaEvolutionArgs) {
  const metaPipelineRef = useRef<OfflineMetaPipeline | null>(null);
  if (!metaPipelineRef.current) {
    metaPipelineRef.current = new OfflineMetaPipeline({
      initialArchive: loadStoredMetaArchive(),
      onPersist: (nextArchive) => {
        if (!saveStoredMetaArchive(nextArchive)) {
          warnStorageRef.current();
        }
      },
    });
  }

  const metaTimerRef = useRef<number | null>(null);
  const metaTaskSeqRef = useRef<number>(0);
  const metaOpenRef = useRef<boolean>(false);
  const runMetaInitIfOpenRef = useRef<() => void>(() => {});

  const [metaOpen, setMetaOpen] = useState<boolean>(false);
  const [metaBusy, setMetaBusy] = useState<boolean>(false);
  const [metaArchive, setMetaArchive] = useState<MetaArchive | null>(null);
  const [metaLastSummary, setMetaLastSummary] = useState<string | null>(null);
  const [liveOpenEnded, setLiveOpenEnded] = useState<OpenEndedMetrics>(() =>
    computeOpenEndedMetrics(engineRef.current!),
  );

  useEffect(() => {
    return () => {
      if (metaTimerRef.current !== null) {
        window.clearTimeout(metaTimerRef.current);
      }
    };
  }, []);

  const cancelPendingMetaTask = useCallback((): boolean => {
    let wasPending = false;
    metaTaskSeqRef.current += 1;
    if (metaTimerRef.current !== null) {
      window.clearTimeout(metaTimerRef.current);
      metaTimerRef.current = null;
      wasPending = true;
    }
    setMetaBusy(false);
    return wasPending;
  }, []);

  const runMetaTask = useCallback(
    (task: () => void) => {
      const opId = worldLoadOpIdRef.current;
      const taskSeq = ++metaTaskSeqRef.current;
      setMetaBusy(true);
      if (metaTimerRef.current !== null) {
        window.clearTimeout(metaTimerRef.current);
      }
      metaTimerRef.current = window.setTimeout(() => {
        metaTimerRef.current = null;
        if (!mountedRef.current) return;
        if (worldLoadOpIdRef.current !== opId) {
          if (metaTaskSeqRef.current === taskSeq) {
            setMetaBusy(false);
          }
          return;
        }
        try {
          task();
        } catch (err) {
          if (mountedRef.current && worldLoadOpIdRef.current === opId) {
            const msg = `Meta-evolution error: ${err instanceof Error ? err.message : String(err)}`;
            setMetaLastSummary(msg);
            showToast(msg);
          }
        } finally {
          if (mountedRef.current && metaTaskSeqRef.current === taskSeq) {
            setMetaBusy(false);
          }
        }
      }, 16);
    },
    [mountedRef, showToast, worldLoadOpIdRef],
  );

  const refreshMetaStatus = useCallback(() => {
    const engine = engineRef.current;
    const pipeline = metaPipelineRef.current;
    if (!engine || !pipeline) return;
    const status = pipeline.getStatus(engine.config);
    setMetaArchive(status.archive);
  }, [engineRef]);

  runMetaInitIfOpenRef.current = () => {
    const pipeline = metaPipelineRef.current;
    if (metaOpenRef.current && pipeline && !pipeline.store.hasBaseline()) {
      runMetaTask(() => {
        refreshMetaStatus();
      });
    }
  };

  const closeMetaPanel = useCallback(
    (restoreFocus = false) => {
      cancelPendingMetaTask();
      metaOpenRef.current = false;
      setMetaOpen(false);
      if (restoreFocus) {
        requestAnimationFrame(() => metaToggleBtnRef.current?.focus());
      }
    },
    [cancelPendingMetaTask, metaToggleBtnRef],
  );

  const handleToggleMeta = useCallback(() => {
    const next = !metaOpenRef.current;
    metaOpenRef.current = next;
    setMetaOpen(next);
    if (!next) {
      cancelPendingMetaTask();
      requestAnimationFrame(() => metaToggleBtnRef.current?.focus());
      return;
    }
    setFrontDrawer('meta');
    const engine = engineRef.current;
    const pipeline = metaPipelineRef.current;
    if (!engine || !pipeline) return;
    setLiveOpenEnded(computeOpenEndedMetrics(engine));
    if (pipeline.store.hasBaseline()) {
      setMetaArchive(pipeline.store.toJSON());
    } else {
      runMetaTask(() => {
        refreshMetaStatus();
      });
    }
  }, [cancelPendingMetaTask, engineRef, metaToggleBtnRef, refreshMetaStatus, runMetaTask, setFrontDrawer]);

  const applyMetaResultToEngine = useCallback(
    (result: MetaCycleResult, actionLabel: string) => {
      const engine = engineRef.current;
      if (!engine) return;
      setMetaArchive(result.archive);
      const hook = compileActivePatchHook(result.activePatch);
      engine.applySafeRulePatch(result.activePatch, hook, result.activeWorldConfig.fieldParams);

      if (result.accepted) {
        const targetCell = result.evaluatedCellKey ?? result.activeStableEliteKey;
        const scoreStr = formatFixed(
          (result.validation.metrics?.compositeScore ?? 0) * 100,
          1,
        );
        const msg = result.committed
          ? `${actionLabel}: PASSED - Updated cell [${targetCell}] (score ${scoreStr}%).`
          : `${actionLabel}: PASSED - Below incumbent in cell [${targetCell}] (score ${scoreStr}%, active [${result.activeStableEliteKey}]).`;
        setMetaLastSummary(msg);
        playUiCue?.('meta_pass');
        showToast(msg);
      } else {
        const msg = `${actionLabel}: REJECTED (${result.validation.reason}) - Rolled back to cell [${result.activeStableEliteKey}].`;
        setMetaLastSummary(msg);
        playUiCue?.('meta_fail');
        showToast(msg);
      }
      syncTelemetryRef.current();
    },
    [engineRef, playUiCue, showToast, syncTelemetryRef],
  );

  const handleMetaRunCycle = useCallback(() => {
    runMetaTask(() => {
      const engine = engineRef.current;
      const pipeline = metaPipelineRef.current;
      if (!engine || !pipeline) return;
      const mismatchMsg = getMetaPresetMismatchMessage(pipeline, engine);
      if (mismatchMsg) {
        setMetaLastSummary(mismatchMsg);
        showToast(mismatchMsg);
        return;
      }
      const result = pipeline.runCycle(engine.config);
      applyMetaResultToEngine(result, 'Evolve Cycle');
    });
  }, [applyMetaResultToEngine, engineRef, runMetaTask, showToast]);

  const handleMetaInjectFault = useCallback(
    (kind: 'syntax' | 'extinction') => {
      runMetaTask(() => {
        const engine = engineRef.current;
        const pipeline = metaPipelineRef.current;
        if (!engine || !pipeline) return;
        const mismatchMsg = getMetaPresetMismatchMessage(pipeline, engine);
        if (mismatchMsg) {
          setMetaLastSummary(mismatchMsg);
          showToast(mismatchMsg);
          return;
        }

        const patch: RulePatch =
          kind === 'syntax'
            ? {
                patchId: `fault-syntax-${Date.now().toString(36)}`,
                source: 'heuristic',
                description: 'Injected AST syntax fault test',
                paramOverrides: {},
                customRuleCode: 'function evaluate(ctx) { return { nutrientGrowthDelta: (1 + ; }; }',
              }
            : {
                patchId: `fault-extinction-${Date.now().toString(36)}`,
                source: 'heuristic',
                description: 'Injected rapid-extinction rule test',
                paramOverrides: {
                  nutrientGrowthRate: 0.0001,
                  nutrientDecay: 0.35,
                  hazardPenalty: 0.9,
                },
                customRuleCode: 'function evaluate(ctx) { return { energyDrainMultiplier: 18 }; }',
              };

        const result = pipeline.evaluateCandidate(patch, engine.config);
        applyMetaResultToEngine(
          result,
          kind === 'syntax' ? 'Syntax Fault Test' : 'Extinction Fault Test',
        );
      });
    },
    [applyMetaResultToEngine, engineRef, runMetaTask, showToast],
  );

  const handleMetaSelectElite = useCallback(
    (cellKey: string) => {
      runMetaTask(() => {
        const engine = engineRef.current;
        const pipeline = metaPipelineRef.current;
        if (!engine || !pipeline) return;
        const mismatchMsg = getMetaPresetMismatchMessage(pipeline, engine);
        if (mismatchMsg) {
          setMetaLastSummary(mismatchMsg);
          showToast(mismatchMsg);
          return;
        }
        const preStatus = pipeline.getStatus(engine.config);
        const candidate = preStatus.archive.elites[cellKey];
        if (candidate && candidate.worldConfig.preset !== engine.config.preset) {
          const msg = `Archive belongs to ${WORLD_PRESETS[candidate.worldConfig.preset].label}; click RESET ARCHIVE to rebase for ${WORLD_PRESETS[engine.config.preset].label}.`;
          setMetaLastSummary(msg);
          showToast(msg);
          return;
        }
        const data = pipeline.selectElite(cellKey, engine.config);
        setMetaArchive(data.archive);
        if (data.elite) {
          engine.applySafeRulePatch(
            data.elite.patch,
            compileActivePatchHook(data.elite.patch),
            data.elite.worldConfig.fieldParams,
          );
          const msg = `Activated MAP-Elites cell [${data.elite.cellKey}].`;
          setMetaLastSummary(msg);
          playUiCue?.('meta_pass');
          showToast(msg);
          syncTelemetryRef.current();
        }
      });
    },
    [engineRef, playUiCue, runMetaTask, showToast, syncTelemetryRef],
  );

  const handleMetaRollback = useCallback(() => {
    runMetaTask(() => {
      const engine = engineRef.current;
      const pipeline = metaPipelineRef.current;
      if (!engine || !pipeline) return;
      const mismatchMsg = getMetaPresetMismatchMessage(pipeline, engine);
      if (mismatchMsg) {
        setMetaLastSummary(mismatchMsg);
        showToast(mismatchMsg);
        return;
      }
      const data = pipeline.rollback(engine.config);
      setMetaArchive(data.archive);
      if (data.elite) {
        engine.applySafeRulePatch(
          data.elite.patch,
          compileActivePatchHook(data.elite.patch),
          data.elite.worldConfig.fieldParams,
        );
        const msg = `Rolled back to stable cell [${data.elite.cellKey}].`;
        setMetaLastSummary(msg);
        playUiCue?.('meta_fail');
        showToast(msg);
        syncTelemetryRef.current();
      }
    });
  }, [engineRef, playUiCue, runMetaTask, showToast, syncTelemetryRef]);

  const handleMetaResetArchive = useCallback(() => {
    runMetaTask(() => {
      const engine = engineRef.current;
      const pipeline = metaPipelineRef.current;
      if (!engine || !pipeline) return;
      clearStoredMetaArchive();
      engine.applySafeRulePatch(null);
      const freshArchive = pipeline.reset(engine.config);
      setMetaArchive(freshArchive);
      const msg = 'Reset MAP-Elites archive to baseline.';
      setMetaLastSummary(msg);
      showToast(msg);
      syncTelemetryRef.current();
    });
  }, [engineRef, runMetaTask, showToast, syncTelemetryRef]);

  const handleMetaTestSyntax = useCallback(() => {
    handleMetaInjectFault('syntax');
  }, [handleMetaInjectFault]);

  const handleMetaTestExtinction = useCallback(() => {
    handleMetaInjectFault('extinction');
  }, [handleMetaInjectFault]);

  const handleCloseMeta = useCallback(() => {
    closeMetaPanel(true);
  }, [closeMetaPanel]);

  return {
    metaOpen,
    metaOpenRef,
    metaBusy,
    metaArchive,
    metaLastSummary,
    setMetaLastSummary,
    liveOpenEnded,
    setLiveOpenEnded,
    runMetaInitIfOpenRef,
    cancelPendingMetaTask,
    closeMetaPanel,
    handleToggleMeta,
    handleMetaRunCycle,
    handleMetaSelectElite,
    handleMetaRollback,
    handleMetaResetArchive,
    handleMetaTestSyntax,
    handleMetaTestExtinction,
    handleCloseMeta,
  };
}
