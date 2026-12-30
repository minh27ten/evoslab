import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FIRST_MOTOR_ID, MOTOR_COUNT, SENSOR_COUNT } from '../engine/NeuralNet.ts';
import { SimulationEngine } from '../engine/SimulationEngine.ts';
import type { CellProbe } from '../engine/types.ts';
import { SHORT_MOTOR_NAMES, SHORT_SENSOR_NAMES } from './neuralLabels.ts';
import {
  SPEED_OPTIONS,
  computeCanvasBadgeOffsets,
  computeEnergyPyramidBars,
  computeTopBannerLayout,
  describeLiveAction,
  finiteOrZero,
  formatDisturbanceKind,
  formatFixed,
  formatPct,
  getCompactActionBadge,
  getDefaultDprCap,
  getTopActiveSignals,
  isProbeChanged,
  mergePrefsPreservingTier,
  resolveFullscreenToggleAction,
  safePercent,
  safeRatioPct,
  shouldIgnoreGlobalShortcut,
  stepPlaybackSpeed,
  summarizeOrganCounts,
} from './uiFormatters.ts';

function makeProbe(overrides: Partial<CellProbe> = {}): CellProbe {
  return {
    x: 40,
    y: 48,
    gx: 10,
    gy: 12,
    terrain: 'fertile',
    waterProximity: 0,
    nutrients: 0.4,
    pheromones: 0.1,
    hazard: 0.05,
    fertility: 0.8,
    carcass: 0.02,
    floraDefense: 0.35,
    temperature: 0.5,
    flowSpeed: 0.12,
    fireIntensity: 0,
    ...overrides,
  };
}

describe('UI formatters, shortcut guards, and neural label parity', () => {
  it('maintains exact SHORT_SENSOR_NAMES and SHORT_MOTOR_NAMES parity with NEAT 32x8 cortex', () => {
    assert.equal(SENSOR_COUNT, 32);
    assert.equal(MOTOR_COUNT, 8);
    assert.equal(SHORT_SENSOR_NAMES.length, SENSOR_COUNT);
    assert.equal(SHORT_MOTOR_NAMES.length, MOTOR_COUNT);
  });

  it('allows native Arrow/Home/End/PageUp/PageDown keys on range sliders while guarding text/select inputs', () => {
    const rangeTarget = { tagName: 'INPUT', type: 'range', isContentEditable: false };
    for (const arrow of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']) {
      assert.equal(shouldIgnoreGlobalShortcut(rangeTarget, arrow), true, `Expected range slider to ignore global shortcut for ${arrow}`);
    }
    assert.equal(shouldIgnoreGlobalShortcut(rangeTarget, ' '), false);
    assert.equal(shouldIgnoreGlobalShortcut(rangeTarget, 'z'), false);

    assert.equal(shouldIgnoreGlobalShortcut({ tagName: 'INPUT', type: 'text' }, 'r'), true);
    assert.equal(shouldIgnoreGlobalShortcut({ tagName: 'SELECT' }, 'ArrowDown'), true);
    assert.equal(shouldIgnoreGlobalShortcut({ tagName: 'TEXTAREA' }, ' '), true);
    assert.equal(shouldIgnoreGlobalShortcut({ tagName: 'DIV', isContentEditable: true }, 'r'), true);
    assert.equal(shouldIgnoreGlobalShortcut({ tagName: 'BUTTON' }, 'ArrowLeft'), false);
    assert.equal(shouldIgnoreGlobalShortcut(null, 'ArrowLeft'), false);
  });

  it('detects floraDefense and flowSpeed changes in isProbeChanged without skipping live cell updates', () => {
    const base = makeProbe();
    assert.equal(isProbeChanged(null, null), false);
    assert.equal(isProbeChanged(null, base), true);
    assert.equal(isProbeChanged(base, null), true);
    assert.equal(isProbeChanged(base, makeProbe()), false);

    assert.equal(isProbeChanged(base, makeProbe({ floraDefense: base.floraDefense + 0.001 })), true);
    assert.equal(isProbeChanged(base, makeProbe({ flowSpeed: base.flowSpeed + 0.01 })), true);
  });

  it('sanitizes NaN/Infinity in energy pyramid bars and numeric formatters', () => {
    const bars = computeEnergyPyramidBars({
      t1PlantEnergy: 100,
      t2HerbEnergy: Number.NaN,
      t25OmniEnergy: Number.POSITIVE_INFINITY,
      t3CarnEnergy: 25,
      t4ApexEnergy: -5,
    });
    assert.equal(bars.length, 5);
    for (const bar of bars) {
      assert.ok(Number.isFinite(bar.pct) && bar.pct >= 0 && bar.pct <= 100);
      assert.ok(Number.isFinite(bar.e));
    }
    assert.ok(bars[0].pct === 100);
    assert.equal(bars[1].pct, 0);
    assert.equal(bars[2].pct, 0);

    assert.equal(finiteOrZero(Number.NaN), 0);
    assert.equal(formatFixed(Number.NaN, 2), '0.00');
    assert.equal(safePercent(Number.NaN), 0);
    assert.equal(formatPct(Number.NaN, 1), '0.0');
    assert.equal(safeRatioPct(Number.NaN, 10), 0);
    assert.equal(safeRatioPct(5, 0), 0);
    assert.equal(formatDisturbanceKind('toxic_bloom'), 'toxic bloom');
  });

  it('ignores metaOpen drawer offset when glassMode is active in computeTopBannerLayout', () => {
    const layoutGlass = computeTopBannerLayout({
      compactPillOpen: false,
      inspectedOpen: false,
      metaOpen: true,
      glassMode: true,
    });
    assert.equal(layoutGlass.left, '12px');
    assert.equal(layoutGlass.right, '320px');

    const layoutCompactGlass = computeTopBannerLayout({
      compactPillOpen: true,
      inspectedOpen: true,
      metaOpen: true,
      glassMode: true,
    });
    assert.equal(layoutCompactGlass.right, '320px');
  });

  it('preserves prior valid mapScaleTier when a custom snapshot sets tier to null and returns shared DPR cap', () => {
    assert.equal(mergePrefsPreservingTier(3, null), 3);
    assert.equal(mergePrefsPreservingTier(3, 2), 2);
    assert.equal(mergePrefsPreservingTier(null, null), null);
    assert.equal(mergePrefsPreservingTier(null, 4), 4);
    assert.equal(getDefaultDprCap(false), 1.75);
    assert.equal(getDefaultDprCap(true), 1.25);
  });

  it('resolves DOM vs browser-native fullscreen toggle action safely across all states', () => {
    assert.equal(resolveFullscreenToggleAction(true, true), 'exit-dom');
    assert.equal(resolveFullscreenToggleAction(true, false), 'exit-dom');
    assert.equal(resolveFullscreenToggleAction(false, true), 'browser-native-hint');
    assert.equal(resolveFullscreenToggleAction(false, false), 'request-dom');
  });

  it('computes canvas world-badge left and right drawer reserves and top banner layout symmetrically', () => {
    const bothCompactOpen = computeCanvasBadgeOffsets({
      hasSelectedCreature: true,
      inspectorCompact: true,
      metaOpen: true,
      glassMode: false,
      tourActive: false,
    });
    assert.equal(bothCompactOpen.leftOffsetPx, 520);
    assert.equal(bothCompactOpen.rightOffsetPx, 392);

    const expandedInspector = computeCanvasBadgeOffsets({
      hasSelectedCreature: true,
      inspectorCompact: false,
      metaOpen: true,
      glassMode: false,
      tourActive: false,
    });
    assert.equal(expandedInspector.leftOffsetPx, 414);
    assert.equal(expandedInspector.rightOffsetPx, 392);

    const bannerBoth = computeTopBannerLayout({
      compactPillOpen: false,
      inspectedOpen: true,
      metaOpen: true,
      glassMode: false,
    });
    assert.equal(bannerBoth.left, 'min(410px, max(12px, calc(50% - 60px)))');
    assert.equal(bannerBoth.right, 'min(386px, max(12px, calc(50% - 60px)))');

    const bannerInsp = computeTopBannerLayout({
      compactPillOpen: false,
      inspectedOpen: true,
      metaOpen: false,
      glassMode: false,
    });
    assert.equal(bannerInsp.left, 'min(416px, calc(100% - 240px))');

    const metaOnly = computeCanvasBadgeOffsets({
      hasSelectedCreature: false,
      inspectorCompact: false,
      metaOpen: true,
      glassMode: false,
      tourActive: false,
    });
    assert.equal(metaOnly.leftOffsetPx, 392);
    assert.equal(metaOnly.rightOffsetPx, 12);

    const metaOnlyTour = computeCanvasBadgeOffsets({
      hasSelectedCreature: false,
      inspectorCompact: false,
      metaOpen: true,
      glassMode: false,
      tourActive: true,
    });
    assert.equal(metaOnlyTour.leftOffsetPx, 392);
    assert.equal(metaOnlyTour.rightOffsetPx, 312);

    const glassTour = computeCanvasBadgeOffsets({
      hasSelectedCreature: false,
      inspectorCompact: false,
      metaOpen: true,
      glassMode: true,
      tourActive: true,
    });
    assert.equal(glassTour.leftOffsetPx, 260);
    assert.equal(glassTour.rightOffsetPx, 320);
  });

  it('summarizes organ counts, live action tags, and top active neural signals safely', () => {
    const eng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 19,
      preset: 'balanced_oasis',
      initialPopulation: 6,
    });
    eng.step(2);
    const insp = eng.getCreatureInspection(eng.creatures[0].id);
    assert.ok(insp !== null);

    const organs = summarizeOrganCounts([
      ...insp.genome.segments,
      { id: 90, parentIndex: 0, type: 'thruster', angleOffset: 0, distance: 0.4, radius: 0.2, paramA: 1, paramB: 0 },
      { id: 91, parentIndex: 0, type: 'thruster', angleOffset: 0, distance: 0.4, radius: 0.2, paramA: 1, paramB: 0 },
    ]);
    assert.ok(organs.some((o) => o.type === 'thruster' && o.count >= 2));

    assert.equal(describeLiveAction({ ...insp, alive: false }).tag, 'DECEASED');
    assert.equal(describeLiveAction({ ...insp, fearLevel: 0.6, huntTargetId: null }).tag, 'FLEEING');
    assert.equal(describeLiveAction({ ...insp, fearLevel: 0, huntTargetId: 42 }).tag, 'HUNTING');
    assert.equal(describeLiveAction({ ...insp, fearLevel: 0, huntTargetId: null, lastSpecial: -0.6 }).tag, 'TORPOR');
    assert.equal(describeLiveAction({ ...insp, fearLevel: 0, huntTargetId: null, lastSpecial: 0.6 }).tag, 'BIO-PULSE');
    assert.equal(
      describeLiveAction({
        ...insp,
        fearLevel: 0,
        huntTargetId: null,
        lastSpecial: 0,
        isMigrating: false,
        lastBurst: 0,
        dietKind: 'herbivore',
        ticksSinceLastMeal: 0,
      }).tag,
      'GRAZING',
    );
    const nanSafe = describeLiveAction({
      ...insp,
      fearLevel: Number.NaN,
      huntTargetId: null,
      lastSpecial: Number.NaN,
      isMigrating: false,
      lastBurst: Number.NaN,
      ticksSinceLastMeal: 10,
      neurons: insp.neurons.map((n) => (n.id === FIRST_MOTOR_ID + 2 ? { ...n, value: Number.NaN } : n)),
    });
    assert.ok(typeof nanSafe.tag === 'string' && nanSafe.tag.length > 0);

    const signals = getTopActiveSignals(insp.neurons, 3, 2);
    assert.equal(signals.sensors.length, 3);
    assert.equal(signals.motors.length, 2);
  });

  it('classifies v0.14 SIPHONING, COURTING, and GRAVID actions, compact pill badges, and speed stepping', () => {
    const eng = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 29,
      preset: 'balanced_oasis',
      initialPopulation: 4,
    });
    const insp = eng.getCreatureInspection(eng.creatures[0].id);
    assert.ok(insp !== null);

    const idleBase = {
      ...insp,
      alive: true,
      fearLevel: 0,
      huntTargetId: null,
      hostId: null,
      mateWaitTicks: 0,
      gestationTimer: 0,
      lastSpecial: 0,
      isMigrating: false,
      lastBurst: 0,
      ticksSinceLastMeal: 20,
      neurons: insp.neurons.map((n) => (n.id === FIRST_MOTOR_ID + 2 ? { ...n, value: 0 } : n)),
    };
    assert.equal(describeLiveAction(idleBase).tag, 'CRUISING');
    assert.equal(getCompactActionBadge(idleBase), null);
    assert.equal(getCompactActionBadge({ ...idleBase, alive: false }), null);

    const siph = { ...idleBase, hostId: 77 };
    assert.equal(describeLiveAction(siph).tag, 'SIPHONING');
    assert.deepEqual(getCompactActionBadge(siph), { label: 'SIPHON', bg: '#FF2E93' });

    const court = { ...idleBase, mateWaitTicks: 14 };
    assert.equal(describeLiveAction(court).tag, 'COURTING');
    assert.deepEqual(getCompactActionBadge(court), { label: 'COURT', bg: '#FFE600' });

    const gravid = { ...idleBase, gestationTimer: 11 };
    assert.equal(describeLiveAction(gravid).tag, 'GRAVID');
    assert.deepEqual(getCompactActionBadge(gravid), { label: 'GRAVID', bg: '#FFE600' });

    const nanStates = describeLiveAction({
      ...idleBase,
      hostId: Number.NaN,
      mateWaitTicks: Number.NaN,
      gestationTimer: Number.NaN,
    });
    assert.equal(nanStates.tag, 'CRUISING');

    assert.equal(SPEED_OPTIONS[0], 0.5);
    assert.equal(stepPlaybackSpeed(0.5, -1), 0.5);
    assert.equal(stepPlaybackSpeed(0.5, 1), 1);
    assert.equal(stepPlaybackSpeed(1, -1), 0.5);
    assert.equal(stepPlaybackSpeed(2, 1), 3);
    assert.equal(stepPlaybackSpeed(20, 1), 20);
    assert.equal(stepPlaybackSpeed(Number.NaN, 1), 2);
  });

  it('handles tourActive top banner offset, fireIntensity probe changes, and badge offset out scratch', async () => {
    const {
      computeCanvasBadgeOffsets,
      computeTopBannerLayout,
      isProbeChanged,
    } = await import('./uiFormatters.ts');

    assert.equal(
      computeTopBannerLayout({
        compactPillOpen: false,
        inspectedOpen: false,
        metaOpen: false,
        glassMode: false,
        tourActive: true,
      }).top,
      '56px',
    );
    assert.equal(
      computeTopBannerLayout({
        compactPillOpen: false,
        inspectedOpen: true,
        metaOpen: false,
        glassMode: false,
        tourActive: true,
      }).top,
      '34px',
    );
    assert.equal(
      computeCanvasBadgeOffsets({
        hasSelectedCreature: true,
        inspectorCompact: true,
        compactPillWidthPx: 610,
        metaOpen: false,
        glassMode: false,
        tourActive: false,
      }).leftOffsetPx,
      634,
    );

    const baseProbe = {
      x: 1,
      y: 2,
      gx: 1,
      gy: 2,
      terrain: 'fertile' as const,
      waterProximity: 0.2,
      nutrients: 0.3,
      pheromones: 0,
      hazard: 0,
      fertility: 0.6,
      carcass: 0,
      floraDefense: 0.2,
      fireIntensity: 0,
      temperature: 0.4,
      flowSpeed: 0,
    };
    assert.equal(isProbeChanged(baseProbe, { ...baseProbe, fireIntensity: 0.002 }), false);
    assert.equal(isProbeChanged(baseProbe, { ...baseProbe, fireIntensity: 0.02 }), true);

    const out = { leftOffsetPx: 0, rightOffsetPx: 0 };
    const ret = computeCanvasBadgeOffsets(
      {
        hasSelectedCreature: false,
        inspectorCompact: false,
        metaOpen: false,
        glassMode: false,
        tourActive: true,
      },
      out,
    );
    assert.equal(ret, out);
    assert.equal(out.leftOffsetPx, 260);
    assert.equal(out.rightOffsetPx, 12);
  });
});
