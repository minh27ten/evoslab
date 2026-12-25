import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeSplashSchedule,
  formatSplashBadge,
  initBootSplash,
  SPLASH_TIMING,
} from './splashScreen.ts';

test('computeSplashSchedule completes quickly (<= 250ms) with faster reduced-motion exit', () => {
  const normal = computeSplashSchedule(false);
  assert.equal(normal.readyAtMs, SPLASH_TIMING.readyAtMs);
  assert.equal(normal.minVisibleMs, SPLASH_TIMING.minVisibleMs);
  assert.equal(normal.fadeOutMs, SPLASH_TIMING.fadeOutMs);
  assert.ok(normal.totalMs <= 250);
  assert.ok(normal.readyAtMs < normal.minVisibleMs);

  const reduced = computeSplashSchedule(true);
  assert.ok(reduced.totalMs <= 120);
  assert.ok(reduced.readyAtMs < reduced.minVisibleMs);
});

test('formatSplashBadge formats clean single-build free badge', () => {
  assert.equal(formatSplashBadge('0.16'), 'v0.16 FREE');
  assert.equal(formatSplashBadge('v0.16.0'), 'v0.16.0 FREE');
  assert.equal(formatSplashBadge('  '), 'v0.0.0 FREE');
});

test('initBootSplash is safe without DOM globals', () => {
  const handle = initBootSplash({ badgeText: 'v0.16 FREE' });
  assert.equal(handle.isDismissed(), true);
  handle.dismiss();
  assert.equal(handle.isDismissed(), true);
});
