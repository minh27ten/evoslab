import { memo, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Dna, RotateCcw, Skull, Trash2, X, Zap } from 'lucide-react';
import { WORLD_PRESETS } from '../engine/presets.ts';
import type {
  MetaArchive,
  MetaProviderKind,
  OpenEndedMetrics,
  PresetId,
} from '../engine/types.ts';

export interface MetaEvolutionPanelProps {
  liveMetrics: OpenEndedMetrics;
  livePreset: PresetId;
  provider: MetaProviderKind;
  configuredMode: string;
  archive: MetaArchive | null;
  busy: boolean;
  lastSummary: string | null;
  hasInspector: boolean;
  bothDrawersOpen?: boolean;
  zIndexClass?: string;
  hasTerrainLegend?: boolean;
  hasBottomDock?: boolean;
  onBringToFront?: () => void;
  onRunCycle: () => void;
  onTestSyntaxError: () => void;
  onTestExtinction: () => void;
  onSelectElite: (cellKey: string) => void;
  onRollback: () => void;
  onResetArchive: () => void;
  onClose: () => void;
}

function safeFinite(v: number): number {
  return Number.isFinite(v) ? v : 0;
}

const PROVIDER_LABELS: Record<MetaProviderKind, string> = {
  heuristic: 'OFFLINE HEURISTIC',
};

function getEliteCellColorClass(score: number, isActive: boolean): string {
  if (isActive) {
    return 'bg-black bg-dark-focus text-[#FFE600]';
  }
  if (score >= 0.72) {
    return 'bg-[#FF2E93] bg-pink-focus text-black';
  }
  if (score >= 0.45) {
    return 'bg-[#FFE600] bg-dark-focus text-black';
  }
  return 'bg-white bg-dark-focus text-black';
}

export const MetaEvolutionPanel = memo(function MetaEvolutionPanel({
  liveMetrics,
  livePreset,
  provider,
  configuredMode,
  archive,
  busy,
  lastSummary,
  hasInspector,
  bothDrawersOpen = false,
  zIndexClass = 'z-30',
  hasTerrainLegend = false,
  hasBottomDock = false,
  onBringToFront,
  onRunCycle,
  onTestSyntaxError,
  onTestExtinction,
  onSelectElite,
  onRollback,
  onResetArchive,
  onClose,
}: MetaEvolutionPanelProps) {
  const elites = archive?.elites ?? {};
  const activeKey = archive?.activeStableEliteKey ?? '';
  const activeElite = activeKey ? elites[activeKey] : undefined;
  const presetMismatch = Boolean(activeElite && activeElite.worldConfig.preset !== livePreset);
  const history = archive?.history ?? [];
  const [armedReset, setArmedReset] = useState(false);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (busy) {
      setArmedReset(false);
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    }
  }, [busy]);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const handleResetClick = () => {
    if (armedReset) {
      setArmedReset(false);
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
      onResetArchive();
      return;
    }
    setArmedReset(true);
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = window.setTimeout(() => {
      setArmedReset(false);
      resetTimerRef.current = null;
    }, 3500);
  };

  return (
    <aside
      aria-label="Meta-Evolution Lab"
      onMouseDown={onBringToFront}
      className={`absolute top-3 w-[368px] ${
        bothDrawersOpen
          ? 'max-w-[min(368px,calc(50%-18px))] 2xl:max-w-[calc(100%-24px)]'
          : 'max-w-[calc(100%-24px)]'
      } ${
        hasInspector && (hasTerrainLegend || hasBottomDock)
          ? 'max-h-[calc(100%-212px)]'
          : 'max-h-[calc(100%-24px)]'
      } es-panel-contain es-focus-inset overflow-hidden bg-white border-4 border-black brutal-shadow-lg ${zIndexClass} flex flex-col ${
        hasInspector ? 'right-3' : 'left-3'
      }`}
      data-testid="meta-evolution-panel"
    >
      <div className="bg-[#FFE600] border-b-4 border-black px-3 py-2 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <Dna className="w-4 h-4 shrink-0" aria-hidden="true" />
          <strong className="text-xs font-bold truncate">META-EVOLUTION LAB</strong>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className="border-2 border-black bg-white text-black px-1.5 py-0.5 text-[10px] font-bold"
            data-testid="meta-provider"
            title={`Mode: ${configuredMode}`}
          >
            {PROVIDER_LABELS[provider] ?? 'OFFLINE HEURISTIC'}
          </span>
          <button
            type="button"
            className="brutal-btn-sm bg-white bg-dark-focus text-black p-1"
            onClick={onClose}
            data-testid="btn-close-meta"
            aria-label="Close Meta-Evolution Lab"
            title="Close Meta-Evolution Lab (Escape)"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="flex-1 min-h-0 p-2.5 bg-[#FFF6B3] space-y-2.5 overflow-y-auto">
        {/* Live Open-Endedness Metrics */}
        <section className="border-[3px] border-black bg-white brutal-shadow-sm p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="bg-[#FFE600] border-2 border-black px-1.5 py-0.5 text-[10px] font-bold">
              OPEN-ENDEDNESS (LIVE)
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[10px] font-bold tabular-nums" data-testid="meta-live-metrics">
            <div className="border-2 border-black bg-[#FFF6B3] p-1.5">
              <div className="text-[10px] uppercase tracking-wider text-black">Morph. Diversity</div>
              <div>{(safeFinite(liveMetrics.morphologicalDiversity) * 100).toFixed(1)}%</div>
            </div>
            <div className="border-2 border-black bg-[#FFF6B3] p-1.5">
              <div className="text-[10px] uppercase tracking-wider text-black">Species Entropy</div>
              <div>{(safeFinite(liveMetrics.speciesEntropy) * 100).toFixed(1)}%</div>
            </div>
            <div className="border-2 border-black bg-[#FFF6B3] p-1.5">
              <div className="text-[10px] uppercase tracking-wider text-black">Mean Lifespan</div>
              <div>{safeFinite(liveMetrics.meanLifespan).toFixed(1)} ticks</div>
            </div>
            <div className="border-2 border-black bg-[#FFF6B3] p-1.5">
              <div className="text-[10px] uppercase tracking-wider text-black">Object Interaction</div>
              <div>{safeFinite(liveMetrics.objectInteractionRate).toFixed(1)} /100t</div>
            </div>
            <div className="border-2 border-black bg-[#FFF6B3] p-1.5">
              <div className="text-[10px] uppercase tracking-wider text-black">Spatial Entropy</div>
              <div>{(safeFinite(liveMetrics.spatialEntropy) * 100).toFixed(1)}%</div>
            </div>
            <div className="border-2 border-black bg-[#FFE600] p-1.5">
              <div className="text-[10px] uppercase tracking-wider text-black">Composite Score</div>
              <div>{(safeFinite(liveMetrics.compositeScore) * 100).toFixed(1)}%</div>
            </div>
          </div>
        </section>

        {/* Offline Sandbox & Safety Fault-Injection */}
        <section className="border-[3px] border-black bg-white brutal-shadow-sm p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="bg-[#FFE600] border-2 border-black px-1.5 py-0.5 text-[10px] font-bold">
              RULE SANDBOX &amp; ROLLBACK
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={handleResetClick}
              aria-pressed={armedReset}
              data-testid="btn-meta-reset-archive"
              title={armedReset ? 'Click again within 3.5s to reset archive' : 'Reset MAP-Elites archive to baseline (2-step confirm)'}
              className={`brutal-btn-sm min-h-[24px] px-1.5 py-0.5 text-[10px] font-bold inline-flex items-center gap-1 ${
                armedReset
                  ? 'bg-[#FF2E93] bg-pink-focus text-black'
                  : 'bg-white bg-dark-focus text-black'
              }`}
            >
              <Trash2 className="w-3 h-3" aria-hidden="true" />
              <span>{armedReset ? 'CONFIRM RESET' : 'RESET ARCHIVE'}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              className="brutal-btn bg-[#FF2E93] bg-pink-focus text-black px-2 py-1.5 text-[10px] font-bold inline-flex items-center justify-center gap-1"
              disabled={busy}
              onClick={onRunCycle}
              data-testid="btn-meta-run"
              title="Propose rule patch, run AST + headless sandbox trial, and commit MAP-Elites"
            >
              <Zap className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {busy
                  ? !archive
                    ? 'INITIALIZING BASELINE...'
                    : 'RUNNING...'
                  : 'EVOLVE 1 CYCLE'}
              </span>
            </button>

            <button
              type="button"
              className="brutal-btn-sm bg-[#FFE600] bg-dark-focus text-black px-2 py-1.5 text-[10px] font-bold inline-flex items-center justify-center gap-1"
              disabled={busy}
              onClick={onRollback}
              data-testid="btn-meta-rollback"
              title="Restore last stable MAP-Elites configuration"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>ROLLBACK STABLE</span>
            </button>

            <button
              type="button"
              className="brutal-btn-sm bg-white bg-dark-focus text-black px-2 py-1.5 text-[10px] font-bold inline-flex items-center justify-center gap-1"
              disabled={busy}
              onClick={onTestSyntaxError}
              data-testid="btn-meta-inject-syntax"
              title="Inject broken syntax rule to verify validator rejection & rollback"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>TEST BAD RULE</span>
            </button>

            <button
              type="button"
              className="brutal-btn-sm bg-white bg-dark-focus text-black px-2 py-1.5 text-[10px] font-bold inline-flex items-center justify-center gap-1"
              disabled={busy}
              onClick={onTestExtinction}
              data-testid="btn-meta-inject-extinction"
              title="Inject toxic extinction rule to verify Gate 4 auto-rollback"
            >
              <Skull className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>TEST EXTINCTION</span>
            </button>
          </div>

          {presetMismatch && activeElite && (
            <div
              className="border-2 border-black bg-[#FFE600] p-1.5 text-[10px] font-bold leading-snug"
              data-testid="meta-preset-warning"
              role="status"
            >
              Archive baseline is {WORLD_PRESETS[activeElite.worldConfig.preset].label} (live world:{' '}
              {WORLD_PRESETS[livePreset].label}). Click RESET ARCHIVE to rebase archive.
            </div>
          )}

          {lastSummary && (
            <div
              className="border-2 border-black bg-[#FFF6B3] p-2 text-[10px] font-bold leading-snug"
              data-testid="meta-last-summary"
            >
              {lastSummary}
            </div>
          )}
        </section>

        {/* 5x5 MAP-Elites Archive Grid */}
        <section className="border-[3px] border-black bg-white brutal-shadow-sm p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="bg-[#FFE600] border-2 border-black px-1.5 py-0.5 text-[10px] font-bold">
              MAP-ELITES ARCHIVE (5x5)
            </span>
            <span className="text-[10px] font-bold tabular-nums">
              Cells: {Object.keys(elites).length}/25
            </span>
          </div>

          <div className="grid grid-cols-5 gap-1.5" data-testid="map-elites-grid">
            {[4, 3, 2, 1, 0].map((morphBin) =>
              [0, 1, 2, 3, 4].map((entropyBin) => {
                const key = `${entropyBin}:${morphBin}`;
                const cell = elites[key];
                const isActive = key === activeKey;
                const score = cell ? safeFinite(cell.metrics.compositeScore) : 0;

                return (
                  <button
                    key={key}
                    type="button"
                    disabled={!cell || busy}
                    onClick={() => cell && onSelectElite(key)}
                    aria-pressed={cell ? isActive : undefined}
                    aria-label={
                      cell
                        ? `Select MAP-Elites cell ${key}, score ${(score * 100).toFixed(0)} percent${isActive ? ', active' : ''}`
                        : `MAP-Elites cell ${key}, empty`
                    }
                    className={`h-8 border-2 border-black text-[10px] font-bold tabular-nums flex items-center justify-center ${
                      cell
                        ? busy
                          ? `cursor-wait ${getEliteCellColorClass(score, isActive)}`
                          : `brutal-btn-sm cursor-pointer ${getEliteCellColorClass(score, isActive)}`
                        : 'bg-[#FFF6B3] border-dashed cursor-not-allowed text-black'
                    }`}
                    title={
                      cell
                        ? `Cell [${key}] · Score ${(score * 100).toFixed(1)}% · ${cell.patch.patchId}`
                        : `Cell [${key}] empty (Entropy ${entropyBin}, Morph ${morphBin})`
                    }
                    data-testid={`elite-cell-${key}`}
                  >
                    {cell ? (score * 100).toFixed(0) : '-'}
                  </button>
                );
              }),
            )}
          </div>

          <div className="text-[10px] font-bold leading-snug">
            X: Species Entropy <span className="whitespace-nowrap">(0→4)</span> · Y: Morph. Diversity{' '}
            <span className="whitespace-nowrap">(0→4)</span> · Active: [{activeKey || '-'}]
          </div>
        </section>

        {/* Sandbox Audit & Rollback History */}
        <section className="border-[3px] border-black bg-white brutal-shadow-sm p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="bg-[#FFE600] border-2 border-black px-1.5 py-0.5 text-[10px] font-bold">
              AUDIT &amp; ROLLBACK LOG
            </span>
          </div>

          <div className="space-y-1.5 max-h-40 overflow-y-auto" data-testid="meta-history-list">
            {history.length === 0 ? (
              <div className="border-2 border-dashed border-black bg-[#FFF6B3] p-2 text-[10px] font-bold">
                No validation cycles yet.
              </div>
            ) : (
              history.slice(0, 14).map((entry, idx) => (
                <div
                  key={`${entry.timestamp}-${entry.patchId}-${history.length - idx}`}
                  className="border-2 border-black bg-[#FFF6B3] p-1.5 space-y-1 text-[10px]"
                >
                  <div className="flex items-center justify-between gap-2 font-bold">
                    <span
                      className={`border border-black px-1 py-0.5 ${
                        entry.accepted ? 'bg-[#FFE600] text-black' : 'bg-[#FF2E93] text-black'
                      }`}
                    >
                      {entry.accepted ? 'PASS' : 'ROLLBACK'}
                    </span>
                    <span className="truncate tabular-nums">{entry.patchId}</span>
                  </div>
                  <div className="leading-snug">{entry.reason}</div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </aside>
  );
});
