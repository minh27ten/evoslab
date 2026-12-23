import { DANGEROUS_KEYS, hashString32 } from './mathUtils.ts';
import { computeMapElitesCoords } from './MetaMetrics.ts';
import {
  MAX_CELL_SCALE,
  MAX_WORLD_DIM,
  VALID_BOUNDARY_MODES,
  VALID_PRESET_IDS,
  cloneFieldParams,
  hasAllPhysicallyValidFieldParams,
  pickFiniteFieldParams,
  pickPhysicallyValidFieldParams,
} from './presets.ts';
import type {
  ArchiveEliteCell,
  BoundaryMode,
  MetaArchive,
  MetaHistoryEntry,
  OpenEndedMetrics,
  PresetId,
  RulePatch,
  SandboxValidationResult,
  SeasonalWaveSpec,
  WorldConfig,
} from './types.ts';

const MAX_ARCHIVE_HISTORY = 100;
const CELL_KEY_PATTERN = /^[0-4]:[0-4]$/;

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function isFiniteNum(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val);
}

function computeChecksum(config: WorldConfig, patch: RulePatch): string {
  const payload = JSON.stringify({
    preset: config.preset,
    boundary: config.boundary,
    fieldParams: config.fieldParams,
    patchId: patch.patchId,
    paramOverrides: patch.paramOverrides,
    seasonalWave: patch.seasonalWave ?? null,
    customRuleCode: patch.customRuleCode ?? null,
  });
  return hashString32(payload).toString(16).padStart(8, '0');
}

function cloneWorldConfig(config: WorldConfig): WorldConfig {
  return {
    width: config.width,
    height: config.height,
    ...(config.cellScale !== undefined ? { cellScale: config.cellScale } : {}),
    seed: config.seed,
    boundary: config.boundary,
    preset: config.preset,
    fieldParams: cloneFieldParams(config.fieldParams),
  };
}

function clonePatch(patch: RulePatch): RulePatch {
  return {
    patchId: patch.patchId,
    source: patch.source,
    description: patch.description,
    paramOverrides: pickFiniteFieldParams(patch.paramOverrides),
    seasonalWave: patch.seasonalWave ? { ...patch.seasonalWave } : undefined,
    customRuleCode: patch.customRuleCode,
  };
}

function sanitizeEliteCell(key: string, raw: unknown): ArchiveEliteCell | null {
  if (!isPlainObject(raw)) return null;
  if (!isFiniteNum(raw.entropyBin) || !Number.isInteger(raw.entropyBin) || raw.entropyBin < 0 || raw.entropyBin > 4) {
    return null;
  }
  if (!isFiniteNum(raw.morphBin) || !Number.isInteger(raw.morphBin) || raw.morphBin < 0 || raw.morphBin > 4) {
    return null;
  }
  if (`${raw.entropyBin}:${raw.morphBin}` !== key) {
    return null;
  }

  if (!isPlainObject(raw.metrics)) return null;
  const rm = raw.metrics;
  if (
    !isFiniteNum(rm.morphologicalDiversity) ||
    !isFiniteNum(rm.speciesEntropy) ||
    !isFiniteNum(rm.meanLifespan) ||
    !isFiniteNum(rm.objectInteractionRate) ||
    !isFiniteNum(rm.spatialEntropy) ||
    !isFiniteNum(rm.compositeScore)
  ) {
    return null;
  }

  if (!isPlainObject(raw.worldConfig)) return null;
  const rw = raw.worldConfig;
  if (
    !isFiniteNum(rw.width) ||
    !Number.isInteger(rw.width) ||
    rw.width < 4 ||
    rw.width > MAX_WORLD_DIM ||
    !isFiniteNum(rw.height) ||
    !Number.isInteger(rw.height) ||
    rw.height < 4 ||
    rw.height > MAX_WORLD_DIM ||
    (rw.cellScale !== undefined &&
      (!isFiniteNum(rw.cellScale) ||
        !Number.isInteger(rw.cellScale) ||
        rw.cellScale < 1 ||
        rw.cellScale > MAX_CELL_SCALE)) ||
    !isFiniteNum(rw.seed) ||
    typeof rw.preset !== 'string' ||
    !VALID_PRESET_IDS.has(rw.preset) ||
    typeof rw.boundary !== 'string' ||
    !VALID_BOUNDARY_MODES.has(rw.boundary) ||
    !hasAllPhysicallyValidFieldParams(rw.fieldParams)
  ) {
    return null;
  }

  if (!isPlainObject(raw.patch)) return null;
  const rp = raw.patch;
  if (typeof rp.patchId !== 'string' || rp.patchId.length === 0) return null;
  if (typeof rp.description !== 'string') return null;
  const source: RulePatch['source'] = 'heuristic';

  let seasonalWave: SeasonalWaveSpec | undefined;
  if (rp.seasonalWave !== undefined) {
    if (
      !isPlainObject(rp.seasonalWave) ||
      !isFiniteNum(rp.seasonalWave.period) ||
      rp.seasonalWave.period <= 0 ||
      !isFiniteNum(rp.seasonalWave.nutrientAmp) ||
      !isFiniteNum(rp.seasonalWave.hazardAmp)
    ) {
      return null;
    }
    seasonalWave = {
      period: rp.seasonalWave.period,
      nutrientAmp: rp.seasonalWave.nutrientAmp,
      hazardAmp: rp.seasonalWave.hazardAmp,
    };
  }

  if (rp.customRuleCode !== undefined && typeof rp.customRuleCode !== 'string') {
    return null;
  }

  const worldConfig: WorldConfig = {
    width: rw.width,
    height: rw.height,
    ...(rw.cellScale !== undefined ? { cellScale: rw.cellScale } : {}),
    seed: rw.seed,
    boundary: rw.boundary as BoundaryMode,
    preset: rw.preset as PresetId,
    fieldParams: cloneFieldParams(rw.fieldParams),
  };

  const patch: RulePatch = {
    patchId: rp.patchId,
    source,
    description: rp.description,
    paramOverrides: pickPhysicallyValidFieldParams(rp.paramOverrides),
    seasonalWave,
    customRuleCode: rp.customRuleCode,
  };

  return {
    cellKey: key,
    entropyBin: raw.entropyBin,
    morphBin: raw.morphBin,
    metrics: {
      morphologicalDiversity: rm.morphologicalDiversity,
      speciesEntropy: rm.speciesEntropy,
      meanLifespan: rm.meanLifespan,
      objectInteractionRate: rm.objectInteractionRate,
      spatialEntropy: rm.spatialEntropy,
      compositeScore: rm.compositeScore,
    },
    worldConfig,
    patch,
    snapshotChecksum:
      typeof raw.snapshotChecksum === 'string'
        ? raw.snapshotChecksum
        : computeChecksum(worldConfig, patch),
    createdAt:
      typeof raw.createdAt === 'string' ? raw.createdAt : new Date(0).toISOString(),
  };
}

function sanitizeHistoryEntry(raw: unknown): MetaHistoryEntry | null {
  if (!isPlainObject(raw)) return null;
  if (
    typeof raw.patchId !== 'string' ||
    typeof raw.accepted !== 'boolean' ||
    typeof raw.reason !== 'string' ||
    !isFiniteNum(raw.compositeScore) ||
    (raw.elapsedMs !== undefined && !isFiniteNum(raw.elapsedMs))
  ) {
    return null;
  }
  const source: MetaHistoryEntry['source'] = 'heuristic';
  return {
    patchId: raw.patchId,
    source,
    accepted: raw.accepted,
    reason: raw.reason,
    compositeScore: raw.compositeScore,
    cellKey: typeof raw.cellKey === 'string' ? raw.cellKey : undefined,
    ...(isFiniteNum(raw.elapsedMs) ? { elapsedMs: raw.elapsedMs } : {}),
    timestamp: typeof raw.timestamp === 'string' ? raw.timestamp : new Date(0).toISOString(),
  };
}

/**
 * Clones an elite archive cell so callers cannot mutate stored archive state.
 */
function cloneEliteCell(cell: ArchiveEliteCell): ArchiveEliteCell {
  return {
    ...cell,
    metrics: { ...cell.metrics },
    worldConfig: cloneWorldConfig(cell.worldConfig),
    patch: clonePatch(cell.patch),
  };
}

/**
 * Manages the 5x5 MAP-Elites grid of high-performing ecological configurations
 * along with audit history and atomic rollback guarantees.
 */
export class MetaArchiveStore {
  private archive: MetaArchive;

  constructor(initial?: MetaArchive) {
    if (initial && initial.version === 1) {
      const elites: Record<string, ArchiveEliteCell> = {};
      for (const [k, cell] of Object.entries(initial.elites)) {
        if (!DANGEROUS_KEYS.has(k) && cell) {
          elites[k] = cloneEliteCell(cell);
        }
      }
      this.archive = {
        version: 1,
        activeStableEliteKey: initial.activeStableEliteKey,
        elites,
        history: initial.history.map((h) => ({ ...h })),
      };
    } else {
      this.archive = {
        version: 1,
        activeStableEliteKey: '',
        elites: {},
        history: [],
      };
    }
  }

  hasBaseline(): boolean {
    return (
      this.archive.activeStableEliteKey !== '' &&
      Object.prototype.hasOwnProperty.call(
        this.archive.elites,
        this.archive.activeStableEliteKey,
      ) &&
      Boolean(this.archive.elites[this.archive.activeStableEliteKey])
    );
  }

  initializeBaseline(worldConfig: WorldConfig, metrics: OpenEndedMetrics): ArchiveEliteCell {
    const baselinePatch: RulePatch = {
      patchId: 'baseline-0',
      source: 'heuristic',
      description: 'Initial stable baseline configuration',
      paramOverrides: {},
    };
    const coords = computeMapElitesCoords(metrics);
    const cell: ArchiveEliteCell = {
      cellKey: coords.cellKey,
      entropyBin: coords.entropyBin,
      morphBin: coords.morphBin,
      metrics: { ...metrics },
      worldConfig: cloneWorldConfig(worldConfig),
      patch: baselinePatch,
      snapshotChecksum: computeChecksum(worldConfig, baselinePatch),
      createdAt: new Date().toISOString(),
    };

    this.archive.elites[cell.cellKey] = cell;
    this.archive.activeStableEliteKey = cell.cellKey;
    return cloneEliteCell(cell);
  }

  private getActiveStableEliteRef(): ArchiveEliteCell | null {
    const active = Object.prototype.hasOwnProperty.call(
      this.archive.elites,
      this.archive.activeStableEliteKey,
    )
      ? this.archive.elites[this.archive.activeStableEliteKey]
      : undefined;
    if (active) return active;
    const all = Object.values(this.archive.elites);
    if (all.length === 0) return null;
    all.sort((a, b) => b.metrics.compositeScore - a.metrics.compositeScore || a.cellKey.localeCompare(b.cellKey));
    this.archive.activeStableEliteKey = all[0].cellKey;
    return all[0];
  }

  getActiveStableElite(): ArchiveEliteCell | null {
    const cell = this.getActiveStableEliteRef();
    return cell ? cloneEliteCell(cell) : null;
  }

  getAllElites(): ArchiveEliteCell[] {
    return Object.values(this.archive.elites).map(cloneEliteCell);
  }

  recordAttempt(entry: MetaHistoryEntry): void {
    this.archive.history.unshift({ ...entry });
    if (this.archive.history.length > MAX_ARCHIVE_HISTORY) {
      this.archive.history.length = MAX_ARCHIVE_HISTORY;
    }
  }

  evaluateAndCommit(
    candidateConfig: WorldConfig,
    patch: RulePatch,
    validation: SandboxValidationResult
  ): {
    committed: boolean;
    rolledBack: boolean;
    rolledBackToKey: string | null;
    activeElite: ArchiveEliteCell | null;
    cellKey: string | null;
  } {
    if (!validation.accepted || !validation.metrics) {
      this.recordAttempt({
        patchId: patch.patchId,
        source: patch.source,
        accepted: false,
        reason: `${validation.reason}: ${validation.details}`,
        compositeScore: validation.metrics?.compositeScore ?? 0,
        elapsedMs: validation.elapsedMs,
        timestamp: new Date().toISOString(),
      });
      const fallback = this.rollbackToStable();
      return {
        committed: false,
        rolledBack: true,
        rolledBackToKey: fallback?.cellKey ?? null,
        activeElite: fallback,
        cellKey: null,
      };
    }

    const metrics = validation.metrics;
    const coords = computeMapElitesCoords(metrics);
    const existingCell = this.archive.elites[coords.cellKey];
    const improvedCell =
      !existingCell || metrics.compositeScore > existingCell.metrics.compositeScore;

    if (improvedCell) {
      const nextCell: ArchiveEliteCell = {
        cellKey: coords.cellKey,
        entropyBin: coords.entropyBin,
        morphBin: coords.morphBin,
        metrics: { ...metrics },
        worldConfig: cloneWorldConfig(candidateConfig),
        patch: clonePatch(patch),
        snapshotChecksum: computeChecksum(candidateConfig, patch),
        createdAt: new Date().toISOString(),
      };
      this.archive.elites[coords.cellKey] = nextCell;

      const currentActive = this.getActiveStableEliteRef();
      if (!currentActive || metrics.compositeScore >= currentActive.metrics.compositeScore) {
        this.archive.activeStableEliteKey = coords.cellKey;
      }
    }

    this.recordAttempt({
      patchId: patch.patchId,
      source: patch.source,
      accepted: true,
      reason: improvedCell
        ? `Accepted & updated MAP-Elites cell [${coords.cellKey}] (${patch.description})`
        : `Passed sandbox validation below current record for cell [${coords.cellKey}]`,
      compositeScore: metrics.compositeScore,
      cellKey: coords.cellKey,
      elapsedMs: validation.elapsedMs,
      timestamp: new Date().toISOString(),
    });

    return {
      committed: improvedCell,
      rolledBack: false,
      rolledBackToKey: null,
      activeElite: this.getActiveStableElite(),
      cellKey: coords.cellKey,
    };
  }

  selectElite(cellKey: string): ArchiveEliteCell | null {
    if (!Object.prototype.hasOwnProperty.call(this.archive.elites, cellKey)) {
      return null;
    }
    const target = this.archive.elites[cellKey];
    if (!target) return null;
    this.archive.activeStableEliteKey = cellKey;
    return cloneEliteCell(target);
  }

  rollbackToStable(): ArchiveEliteCell | null {
    return this.getActiveStableElite();
  }

  reset(worldConfig: WorldConfig, metrics: OpenEndedMetrics): void {
    this.archive = {
      version: 1,
      activeStableEliteKey: '',
      elites: {},
      history: [],
    };
    this.initializeBaseline(worldConfig, metrics);
  }

  toJSON(): MetaArchive {
    const elitesCopy: Record<string, ArchiveEliteCell> = {};
    for (const [k, cell] of Object.entries(this.archive.elites)) {
      elitesCopy[k] = {
        ...cell,
        metrics: { ...cell.metrics },
        worldConfig: cloneWorldConfig(cell.worldConfig),
        patch: clonePatch(cell.patch),
      };
    }
    return {
      version: this.archive.version,
      activeStableEliteKey: this.archive.activeStableEliteKey,
      elites: elitesCopy,
      history: this.archive.history.map((h) => ({ ...h })),
    };
  }

  static fromJSON(raw: unknown): MetaArchiveStore | null {
    if (!isPlainObject(raw)) return null;
    if (raw.version !== 1 || !isPlainObject(raw.elites) || !Array.isArray(raw.history)) {
      return null;
    }

    const cleanElites: Record<string, ArchiveEliteCell> = {};
    const rawElites = raw.elites;
    const keys = Object.keys(rawElites);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      if (DANGEROUS_KEYS.has(key) || !CELL_KEY_PATTERN.test(key)) continue;
      const cell = sanitizeEliteCell(key, rawElites[key]);
      if (cell) {
        cleanElites[key] = cell;
      }
    }

    const cleanHistory: MetaHistoryEntry[] = [];
    for (let i = 0; i < raw.history.length && cleanHistory.length < MAX_ARCHIVE_HISTORY; i++) {
      const entry = sanitizeHistoryEntry(raw.history[i]);
      if (entry) cleanHistory.push(entry);
    }

    const rawActiveKey = raw.activeStableEliteKey;
    let activeStableEliteKey =
      typeof rawActiveKey === 'string' &&
      !DANGEROUS_KEYS.has(rawActiveKey) &&
      Object.prototype.hasOwnProperty.call(cleanElites, rawActiveKey)
        ? rawActiveKey
        : '';

    if (!activeStableEliteKey) {
      let bestKey = '';
      let bestScore = -Infinity;
      for (const [k, cell] of Object.entries(cleanElites)) {
        const s = cell.metrics.compositeScore;
        if (s > bestScore || (s === bestScore && (!bestKey || k.localeCompare(bestKey) < 0))) {
          bestScore = s;
          bestKey = k;
        }
      }
      activeStableEliteKey = bestKey;
    }

    return new MetaArchiveStore({
      version: 1,
      activeStableEliteKey,
      elites: cleanElites,
      history: cleanHistory,
    });
  }
}
