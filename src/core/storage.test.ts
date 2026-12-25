import assert from 'node:assert/strict';
import test from 'node:test';
import { MetaArchiveStore } from '../engine/MetaArchive.ts';
import { computeOpenEndedMetrics } from '../engine/MetaMetrics.ts';
import { SimulationEngine } from '../engine/SimulationEngine.ts';
import { META_ARCHIVE_STORAGE_KEY, WORKSPACE_PREFS_STORAGE_KEY, WORKSPACE_SLOTS_STORAGE_KEY } from './appMeta.ts';
import {
  clearWorldSlotWithStatus,
  createIndexedDbSlotBackend,
  loadSessionSlotSummaries,
  loadSlotSummaries,
  loadWorldSlot,
  saveWorldSlot,
} from './slotStorage.ts';
import {
  clearStoredMetaArchive,
  loadStoredMetaArchive,
  loadWorkspacePrefs,
  saveStoredMetaArchive,
  saveWorkspacePrefs,
} from './storage.ts';

function withMockLocalStorage(fn: (store: Map<string, string>) => void): void {
  const map = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };

  const origWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window: unknown }).window = { localStorage: mockStorage };
  try {
    fn(map);
  } finally {
    if (origWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window: unknown }).window = origWindow;
    }
  }
}

test('loadWorkspacePrefs and saveWorkspacePrefs round-trip cleanly and sanitize invalid ranges', () => {
  withMockLocalStorage((rawMap) => {
    assert.equal(loadWorkspacePrefs(), null);

    const saved = saveWorkspacePrefs({
      visualPreset: 'scientific',
      mapScaleTier: 4,
      sidebarOpen: false,
      layers: { grid: true, sensorRays: true },
      brush: { tool: 'nutrients', radius: 14, strength: 0.7 },
    });
    assert.equal(saved, true);
    assert.equal(rawMap.has(WORKSPACE_PREFS_STORAGE_KEY), true);

    const loaded = loadWorkspacePrefs();
    assert.equal(loaded?.visualPreset, 'scientific');
    assert.equal(loaded?.mapScaleTier, 4);
    assert.equal(loaded?.sidebarOpen, false);
    assert.equal(loaded?.layers?.grid, true);
    assert.equal(loaded?.layers?.sensorRays, true);
    assert.equal(loaded?.brush?.tool, 'nutrients');
    assert.equal(loaded?.brush?.radius, 14);
    assert.equal(loaded?.brush?.strength, 0.7);

    // Out-of-bounds & invalid enum inputs are sanitized
    rawMap.set(
      WORKSPACE_PREFS_STORAGE_KEY,
      JSON.stringify({
        visualPreset: 'invalid_mode',
        brush: { tool: 'unknown_tool', radius: 999, strength: -5 },
      }),
    );
    const sanitized = loadWorkspacePrefs();
    assert.equal(sanitized?.visualPreset, undefined);
    assert.equal(sanitized?.brush?.tool, undefined);
    assert.equal(sanitized?.brush?.radius, 28);
    assert.equal(sanitized?.brush?.strength, 0.1);

    // Corrupted JSON degrades to null cleanly
    rawMap.set(WORKSPACE_PREFS_STORAGE_KEY, '{broken');
    assert.equal(loadWorkspacePrefs(), null);
  });
});

test('saveStoredMetaArchive, loadStoredMetaArchive, and clearStoredMetaArchive isolate and validate', () => {
  withMockLocalStorage((rawMap) => {
    const engine = new SimulationEngine({ seed: 303, preset: 'balanced_oasis', initialPopulation: 20 });
    engine.step(40);
    const store = new MetaArchiveStore();
    store.initializeBaseline(engine.config, computeOpenEndedMetrics(engine));
    const archive = store.toJSON();

    assert.equal(saveStoredMetaArchive(archive), true);
    assert.equal(rawMap.has(META_ARCHIVE_STORAGE_KEY), true);

    const restored = loadStoredMetaArchive();
    assert.ok(restored);
    assert.equal(restored.activeStableEliteKey, archive.activeStableEliteKey);

    rawMap.set(META_ARCHIVE_STORAGE_KEY, JSON.stringify({ version: 99 }));
    assert.equal(loadStoredMetaArchive(), null);

    clearStoredMetaArchive();
    assert.equal(rawMap.has(META_ARCHIVE_STORAGE_KEY), false);
  });
});

test('active workspace prefs sanitize minimapOpen and passive-observation booleans cleanly', () => {
  withMockLocalStorage((rawMap) => {
    assert.equal(
      saveWorkspacePrefs({
        visualPreset: 'scientific',
        mapScaleTier: 3,
        labMode: true,
        onboardingDismissed: true,
        sidebarOpen: true,
        minimapOpen: false,
        followHeir: false,
        dispatchEnabled: true,
        playbackSlowMo: true,
        audio: {
          muted: true,
          masterVolume: 0.45,
          ambientVolume: 0.6,
          bioVolume: 0.8,
          uiVolume: 0.3,
        },
      }),
      true,
    );
    const roundTrip = loadWorkspacePrefs();
    assert.equal(roundTrip?.visualPreset, 'scientific');
    assert.equal(roundTrip?.mapScaleTier, 3);
    assert.equal(roundTrip?.labMode, true);
    assert.equal(roundTrip?.onboardingDismissed, true);
    assert.equal(roundTrip?.minimapOpen, false);
    assert.equal(roundTrip?.followHeir, false);
    assert.equal(roundTrip?.dispatchEnabled, true);
    assert.equal(roundTrip?.playbackSlowMo, true);
    assert.deepEqual(roundTrip?.audio, {
      muted: true,
      masterVolume: 0.45,
      ambientVolume: 0.6,
      bioVolume: 0.8,
      uiVolume: 0.3,
    });

    rawMap.set(
      WORKSPACE_PREFS_STORAGE_KEY,
      JSON.stringify({
        visualPreset: 'scientific',
        labMode: 'nope',
        onboardingDismissed: 1,
        minimapOpen: 'invalid-bool',
        followHeir: 'yes',
        dispatchEnabled: 123,
        playbackSlowMo: null,
        audio: {
          muted: 'not-bool',
          masterVolume: 9,
          ambientVolume: -4,
          bioVolume: Number.NaN,
        },
      }),
    );
    const sanitized = loadWorkspacePrefs();
    assert.equal(sanitized?.visualPreset, 'scientific');
    assert.equal(sanitized?.labMode, undefined);
    assert.equal(sanitized?.onboardingDismissed, undefined);
    assert.equal(sanitized?.minimapOpen, undefined);
    assert.equal(sanitized?.followHeir, undefined);
    assert.equal(sanitized?.dispatchEnabled, undefined);
    assert.equal(sanitized?.playbackSlowMo, undefined);
    assert.deepEqual(sanitized?.audio, { masterVolume: 1, ambientVolume: 0 });

    const engine = new SimulationEngine({
      width: 64,
      height: 48,
      seed: 1110,
      preset: 'balanced_oasis',
      initialPopulation: 8,
    });
    const store = new MetaArchiveStore();
    store.initializeBaseline(engine.config, computeOpenEndedMetrics(engine));
    const archive = store.toJSON();
    assert.equal(saveStoredMetaArchive(archive), true);
    assert.equal(rawMap.has(META_ARCHIVE_STORAGE_KEY), true);

    const loadedArchive = loadStoredMetaArchive();
    assert.ok(loadedArchive);
    assert.equal(loadedArchive.activeStableEliteKey, archive.activeStableEliteKey);

    clearStoredMetaArchive();
    assert.equal(rawMap.has(META_ARCHIVE_STORAGE_KEY), false);
    assert.equal(loadStoredMetaArchive(), null);
  });
});

test('slotStorage preserves multi-slot RAM fallback summaries without polluting localStorage (H-03) and blocks stale IDB reads/resurrection (M-07)', async () => {
  const origIdbDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const rawMap = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return rawMap.size;
    },
    clear() {
      rawMap.clear();
    },
    getItem(key: string) {
      return rawMap.has(key) ? rawMap.get(key)! : null;
    },
    key(index: number) {
      return Array.from(rawMap.keys())[index] ?? null;
    },
    removeItem(key: string) {
      rawMap.delete(key);
    },
    setItem(key: string, value: string) {
      rawMap.set(key, String(value));
    },
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: mockStorage },
  });
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    get() {
      throw new DOMException('Blocked', 'SecurityError');
    },
  });

  const backend = createIndexedDbSlotBackend();
  const engine = new SimulationEngine({
    width: 32,
    height: 24,
    seed: 9595,
    preset: 'balanced_oasis',
    initialPopulation: 2,
    initialObjects: 0,
  });

  try {
    // H-03: Saving S1 then S2 under RAM fallback preserves BOTH summaries in returned UI map & loadSessionSlotSummaries
    const s1 = await saveWorldSlot('slot-1', engine.serialize(), backend);
    assert.equal(s1.persistedPayload, false);
    assert.ok(s1.slots['slot-1']);

    engine.step(2);
    const s2 = await saveWorldSlot('slot-2', engine.serialize(), backend);
    assert.equal(s2.persistedPayload, false);
    assert.ok(s2.slots['slot-1'], 'Saving slot-2 must preserve slot-1 summary in session UI state');
    assert.ok(s2.slots['slot-2']);
    assert.equal(loadSessionSlotSummaries(undefined, backend)['slot-1']?.tick, 0);
    assert.equal(loadSessionSlotSummaries(undefined, backend)['slot-2']?.tick, 2);
    // Persistent loadSlotSummaries() remains clean (zero localStorage pollution)
    assert.equal(loadSlotSummaries()['slot-1'], null);
    assert.equal(loadSlotSummaries()['slot-2'], null);

    // Clearing S1 keeps S2 intact and purges S1 payload
    const cleared1 = await clearWorldSlotWithStatus('slot-1', backend);
    assert.equal(cleared1.slots['slot-1'], null);
    assert.ok(cleared1.slots['slot-2']);
    assert.equal(await loadWorldSlot('slot-1', backend), null);

    // M-07: Transient InvalidStateError fallback prioritizes newer RAM over stale IDB and never resurrects after remove()
    const idbBacking = new Map<string, Uint8Array>();
    let transientFail = false;
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        open() {
          const req: {
            result: unknown;
            error: unknown;
            onsuccess: (() => void) | null;
            onerror: (() => void) | null;
          } = {
            result: {
              objectStoreNames: { contains: () => true },
              createObjectStore() {},
              close() {},
              transaction() {
                let oncompleteCb: (() => void) | null = null;
                const tx = {
                  set oncomplete(fn: (() => void) | null) {
                    oncompleteCb = fn;
                  },
                  get oncomplete() {
                    return oncompleteCb;
                  },
                  onerror: null as (() => void) | null,
                  onabort: null as (() => void) | null,
                  error: null as unknown,
                  objectStore() {
                    const makeOp = (fn: () => unknown) => {
                      const opReq: {
                        result: unknown;
                        error: unknown;
                        onsuccess: (() => void) | null;
                        onerror: (() => void) | null;
                      } = { result: undefined, error: null, onsuccess: null, onerror: null };
                      queueMicrotask(() => {
                        if (transientFail) {
                          opReq.error = new DOMException('Transient state', 'InvalidStateError');
                          opReq.onerror?.();
                          return;
                        }
                        opReq.result = fn();
                        opReq.onsuccess?.();
                        queueMicrotask(() => oncompleteCb?.());
                      });
                      return opReq;
                    };
                    return {
                      put: (val: Uint8Array, k: string) => makeOp(() => { idbBacking.set(k, new Uint8Array(val)); return k; }),
                      get: (k: string) => makeOp(() => idbBacking.get(k)),
                      delete: (k: string) => makeOp(() => { idbBacking.delete(k); return undefined; }),
                    };
                  },
                };
                return tx;
              },
            },
            error: null,
            onsuccess: null,
            onerror: null,
          };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
      },
    });

    // Save tick 2 to IDB, then overwrite tick 4 during transient InvalidStateError -> falls back to RAM
    await saveWorldSlot('slot-3', engine.serialize(), backend);
    engine.step(2); // tick 4
    transientFail = true;
    await saveWorldSlot('slot-3', engine.serialize(), backend);
    // Recover IDB: get('slot-3') must return newer RAM tick 4, not stale IDB tick 2
    transientFail = false;
    const loadedNewer = await loadWorldSlot('slot-3', backend);
    assert.equal(loadedNewer?.tick, 4);

    // Clear slot-3 while IDB works, then simulate transient failure on get(): must stay null (no RAM resurrection)
    await clearWorldSlotWithStatus('slot-3', backend);
    transientFail = true;
    assert.equal(await backend.get('slot-3'), null);
  } finally {
    await clearWorldSlotWithStatus('slot-1', backend).catch(() => {});
    await clearWorldSlotWithStatus('slot-2', backend).catch(() => {});
    await clearWorldSlotWithStatus('slot-3', backend).catch(() => {});
    if (origIdbDesc) Object.defineProperty(globalThis, 'indexedDB', origIdbDesc);
    else delete (globalThis as { indexedDB?: unknown }).indexedDB;
    if (origWindowDesc) Object.defineProperty(globalThis, 'window', origWindowDesc);
    else delete (globalThis as { window?: unknown }).window;
  }
});

test('slotStorage isolates backend RAM fallback, handles loadSlotSummaries(null), guards NaN summaries, preserves summaries on transient IDB errors, and avoids concurrent save status races', async () => {
  const origIdbDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const rawMap = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return rawMap.size;
    },
    clear() {
      rawMap.clear();
    },
    getItem(key: string) {
      return rawMap.has(key) ? rawMap.get(key)! : null;
    },
    key(index: number) {
      return Array.from(rawMap.keys())[index] ?? null;
    },
    removeItem(key: string) {
      rawMap.delete(key);
    },
    setItem(key: string, value: string) {
      rawMap.set(key, String(value));
    },
  };

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: mockStorage },
  });
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    get() {
      throw new DOMException('Blocked', 'SecurityError');
    },
  });

  const backendA = createIndexedDbSlotBackend();
  const backendB = createIndexedDbSlotBackend();
  const engine = new SimulationEngine({
    width: 32,
    height: 24,
    seed: 9696,
    preset: 'balanced_oasis',
    initialPopulation: 2,
    initialObjects: 0,
  });

  try {
    // 1. Per-instance isolation & loadSlotSummaries(null)
    await saveWorldSlot('slot-1', engine.serialize(), backendA);
    assert.equal(loadSessionSlotSummaries(undefined, backendA)['slot-1'] !== null, true);
    assert.equal(loadSessionSlotSummaries(undefined, backendB)['slot-1'], null);
    assert.equal(loadSlotSummaries(null)['slot-1'], null);

    // 2. Sanitized metadata for NaN/negative fields in saveWorldSlot
    const malformedSnap = engine.serialize();
    malformedSnap.tick = Number.NaN;
    malformedSnap.config.seed = -42;
    malformedSnap.evolutionCounters!.maxGeneration = Number.POSITIVE_INFINITY;
    const savedMalformed = await saveWorldSlot('slot-2', malformedSnap, backendB);
    const meta2 = savedMalformed.slots['slot-2'];
    assert.ok(meta2);
    assert.equal(meta2.tick, 0);
    assert.equal(meta2.seed, 0);
    assert.equal(meta2.maxGeneration, 0);

    // 3. Transient IDB errors on load/clear preserve localStorage summary & concurrent RAM/IDB puts stay isolated
    const idbBacking = new Map<string, Uint8Array>();
    const failPutKeys = new Set<string>();
    let failGetOrDelete = false;
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        open() {
          const req: {
            result: unknown;
            error: unknown;
            onsuccess: (() => void) | null;
            onerror: (() => void) | null;
          } = {
            result: {
              objectStoreNames: { contains: () => true },
              createObjectStore() {},
              close() {},
              transaction() {
                let oncompleteCb: (() => void) | null = null;
                const tx = {
                  set oncomplete(fn: (() => void) | null) {
                    oncompleteCb = fn;
                  },
                  get oncomplete() {
                    return oncompleteCb;
                  },
                  onerror: null as (() => void) | null,
                  onabort: null as (() => void) | null,
                  error: null as unknown,
                  objectStore() {
                    const makeOp = (fn: () => unknown, shouldFail: () => boolean) => {
                      const opReq: {
                        result: unknown;
                        error: unknown;
                        onsuccess: (() => void) | null;
                        onerror: (() => void) | null;
                      } = { result: undefined, error: null, onsuccess: null, onerror: null };
                      queueMicrotask(() => {
                        if (shouldFail()) {
                          opReq.error = new DOMException('Transient error', 'UnknownError');
                          opReq.onerror?.();
                          return;
                        }
                        opReq.result = fn();
                        opReq.onsuccess?.();
                        queueMicrotask(() => oncompleteCb?.());
                      });
                      return opReq;
                    };
                    return {
                      put: (val: Uint8Array, k: string) =>
                        makeOp(
                          () => {
                            idbBacking.set(k, new Uint8Array(val));
                            return k;
                          },
                          () => failPutKeys.has(k),
                        ),
                      get: (k: string) =>
                        makeOp(
                          () => idbBacking.get(k),
                          () => failGetOrDelete,
                        ),
                      delete: (k: string) =>
                        makeOp(
                          () => {
                            idbBacking.delete(k);
                            return undefined;
                          },
                          () => failGetOrDelete,
                        ),
                    };
                  },
                };
                return tx;
              },
            },
            error: null,
            onsuccess: null,
            onerror: null,
          };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
      },
    });

    const concurrentBackend = createIndexedDbSlotBackend();
    failPutKeys.add('slot-1');
    const [res1, res2] = await Promise.all([
      saveWorldSlot('slot-1', engine.serialize(), concurrentBackend),
      saveWorldSlot('slot-2', engine.serialize(), concurrentBackend),
    ]);
    assert.equal(res1.persistedPayload, false);
    assert.equal(res2.persistedPayload, true);
    assert.equal(loadSlotSummaries(mockStorage)['slot-1'], null);
    assert.ok(loadSlotSummaries(mockStorage)['slot-2']);

    // Save slot-3 cleanly, then fail get/delete transiently: localStorage summary must be preserved
    await saveWorldSlot('slot-3', engine.serialize(), concurrentBackend);
    assert.ok(loadSlotSummaries(mockStorage)['slot-3']);
    failGetOrDelete = true;
    await assert.rejects(() => loadWorldSlot('slot-3', concurrentBackend), /temporarily unavailable/i);
    assert.ok(loadSlotSummaries(mockStorage)['slot-3']);
    await assert.rejects(() => clearWorldSlotWithStatus('slot-3', concurrentBackend), /temporarily unavailable/i);
    assert.ok(loadSlotSummaries(mockStorage)['slot-3']);
    failGetOrDelete = false;
    assert.equal(rawMap.has(WORKSPACE_SLOTS_STORAGE_KEY), true);
  } finally {
    await clearWorldSlotWithStatus('slot-1', backendA).catch(() => {});
    await clearWorldSlotWithStatus('slot-2', backendB).catch(() => {});
    if (origIdbDesc) Object.defineProperty(globalThis, 'indexedDB', origIdbDesc);
    else delete (globalThis as { indexedDB?: unknown }).indexedDB;
    if (origWindowDesc) Object.defineProperty(globalThis, 'window', origWindowDesc);
    else delete (globalThis as { window?: unknown }).window;
  }
});

test('B1.7: slotStorage serializes concurrent ops, isolates per-storage fallback, preserves RAM on failed IDB delete, and avoids persistent pollution with explicit storage', async () => {
  const origIdbDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');

  // 1. Explicit storage under IDB RAM fallback must NOT write RAM-only summary into persistent storage
  const rawA = new Map<string, string>();
  const makeMockStorage = (rawMap: Map<string, string>, throwOnSet: () => boolean): Storage => ({
    get length() {
      return rawMap.size;
    },
    clear() {
      rawMap.clear();
    },
    getItem(k: string) {
      return rawMap.has(k) ? rawMap.get(k)! : null;
    },
    key(idx: number) {
      return Array.from(rawMap.keys())[idx] ?? null;
    },
    removeItem(k: string) {
      rawMap.delete(k);
    },
    setItem(k: string, v: string) {
      if (throwOnSet()) {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      rawMap.set(k, String(v));
    },
  });

  let quotaThrow = false;
  const mockStorageA = makeMockStorage(rawA, () => quotaThrow);
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: mockStorageA },
  });
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    get() {
      throw new DOMException('Blocked', 'SecurityError');
    },
  });

  try {
    const ramBackend = createIndexedDbSlotBackend();
    const eng = new SimulationEngine({ width: 32, height: 24, seed: 1212, preset: 'balanced_oasis', initialPopulation: 2, initialObjects: 0 });
    const saved = await saveWorldSlot('slot-1', eng.serialize(), ramBackend, mockStorageA);
    assert.equal(saved.persistedPayload, false);
    assert.equal(saved.persistedSummary, false);
    assert.equal(saved.slots['slot-1']?.seed, 1212);
    assert.equal(loadSlotSummaries(mockStorageA)['slot-1'], null);
    assert.equal(loadSessionSlotSummaries(mockStorageA, ramBackend)['slot-1']?.seed, 1212);

    // 2. Transient QuotaExceededError recovery must NOT leave stale fallback masking a new or recovered Storage
    const idbBacking = new Map<string, Uint8Array>();
    let delayFirstPut = false;
    let failDelete = false;
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        open() {
          const req: {
            result: unknown;
            error: unknown;
            onsuccess: (() => void) | null;
            onerror: (() => void) | null;
          } = {
            result: {
              objectStoreNames: { contains: () => true },
              createObjectStore() {},
              close() {},
              transaction() {
                let oncompleteCb: (() => void) | null = null;
                const tx = {
                  set oncomplete(fn: (() => void) | null) {
                    oncompleteCb = fn;
                  },
                  get oncomplete() {
                    return oncompleteCb;
                  },
                  onerror: null as (() => void) | null,
                  onabort: null as (() => void) | null,
                  error: null as unknown,
                  objectStore() {
                    const runDelayed = (ms: number, fn: () => unknown, shouldFail: () => boolean) => {
                      const opReq: {
                        result: unknown;
                        error: unknown;
                        onsuccess: (() => void) | null;
                        onerror: (() => void) | null;
                      } = { result: undefined, error: null, onsuccess: null, onerror: null };
                      setTimeout(() => {
                        if (shouldFail()) {
                          opReq.error = new DOMException('Transient', 'InvalidStateError');
                          opReq.onerror?.();
                          return;
                        }
                        opReq.result = fn();
                        opReq.onsuccess?.();
                        queueMicrotask(() => oncompleteCb?.());
                      }, ms);
                      return opReq;
                    };
                    return {
                      put: (val: Uint8Array, k: string) => {
                        const ms = delayFirstPut ? 25 : 1;
                        delayFirstPut = false;
                        return runDelayed(ms, () => {
                          idbBacking.set(k, new Uint8Array(val));
                          return k;
                        }, () => false);
                      },
                      get: (k: string) => runDelayed(1, () => idbBacking.get(k), () => false),
                      delete: (k: string) => runDelayed(1, () => {
                        idbBacking.delete(k);
                        return undefined;
                      }, () => failDelete),
                    };
                  },
                };
                return tx;
              },
            },
            error: null,
            onsuccess: null,
            onerror: null,
          };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
      },
    });

    const syncBackend = createIndexedDbSlotBackend();
    quotaThrow = true;
    await saveWorldSlot('slot-1', eng.serialize(), syncBackend); // fails localStorage setItem
    quotaThrow = false;
    eng.step(3);
    await saveWorldSlot('slot-1', eng.serialize(), syncBackend); // succeeds localStorage setItem
    // Swapping window.localStorage to a fresh Storage must not inherit stale fallback from mockStorageA
    const rawB = new Map<string, string>();
    const mockStorageB = makeMockStorage(rawB, () => false);
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { localStorage: mockStorageB },
    });
    assert.equal(loadSlotSummaries()['slot-1'], null);
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { localStorage: mockStorageA },
    });
    assert.equal(loadSlotSummaries()['slot-1']?.tick, 3);

    // 3. Concurrent save(tick 3) -> save(tick 8) on SAME slot must not invert IDB vs localStorage summary order
    const engSlow = new SimulationEngine({ width: 32, height: 24, seed: 3030, preset: 'balanced_oasis', initialPopulation: 2, initialObjects: 0 });
    engSlow.step(3);
    const snapA = engSlow.serialize();
    engSlow.step(5); // tick 8
    const snapB = engSlow.serialize();
    delayFirstPut = true;
    await Promise.all([
      saveWorldSlot('slot-2', snapA, syncBackend),
      saveWorldSlot('slot-2', snapB, syncBackend),
    ]);
    const loadedConcurrent = await loadWorldSlot('slot-2', syncBackend);
    assert.equal(loadedConcurrent?.tick, 8);
    assert.equal(loadSlotSummaries()['slot-2']?.tick, 8);

    // 4. Failed IDB delete must preserve newer RAM fallback blob instead of deleting RAM before IDB delete
    // Save tick 8 to IDB, then overwrite tick 12 in RAM fallback via SecurityError
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      get() {
        throw new DOMException('Blocked', 'SecurityError');
      },
    });
    engSlow.step(4); // tick 12
    await saveWorldSlot('slot-2', engSlow.serialize(), syncBackend);
    // Restore IDB with failDelete = true
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        open() {
          const req: {
            result: unknown;
            error: unknown;
            onsuccess: (() => void) | null;
            onerror: (() => void) | null;
          } = {
            result: {
              objectStoreNames: { contains: () => true },
              createObjectStore() {},
              close() {},
              transaction() {
                let oncompleteCb: (() => void) | null = null;
                return {
                  set oncomplete(fn: (() => void) | null) {
                    oncompleteCb = fn;
                  },
                  get oncomplete() {
                    return oncompleteCb;
                  },
                  onerror: null,
                  onabort: null,
                  error: null,
                  objectStore: () => ({
                    put: () => ({ onsuccess: null, onerror: null }),
                    get: (k: string) => {
                      const opReq: { result: unknown; error: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = { result: undefined, error: null, onsuccess: null, onerror: null };
                      queueMicrotask(() => {
                        opReq.result = idbBacking.get(k);
                        opReq.onsuccess?.();
                        queueMicrotask(() => oncompleteCb?.());
                      });
                      return opReq;
                    },
                    delete: () => {
                      const opReq: { result: unknown; error: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null } = { result: undefined, error: null, onsuccess: null, onerror: null };
                      queueMicrotask(() => {
                        opReq.error = new DOMException('Transient', 'InvalidStateError');
                        opReq.onerror?.();
                      });
                      return opReq;
                    },
                  }),
                };
              },
            },
            error: null,
            onsuccess: null,
            onerror: null,
          };
          queueMicrotask(() => req.onsuccess?.());
          return req;
        },
      },
    });
    failDelete = true;
    await assert.rejects(() => clearWorldSlotWithStatus('slot-2', syncBackend), /temporarily unavailable/i);
    const stillNewerRam = await loadWorldSlot('slot-2', syncBackend);
    assert.equal(stillNewerRam?.tick, 12);
  } finally {
    if (origIdbDesc) Object.defineProperty(globalThis, 'indexedDB', origIdbDesc);
    else delete (globalThis as { indexedDB?: unknown }).indexedDB;
    if (origWindowDesc) Object.defineProperty(globalThis, 'window', origWindowDesc);
    else delete (globalThis as { window?: unknown }).window;
  }
});

test('slotStorage clears RAM-only slots and purges corrupt RAM payloads when indexedDB.open() rejects', async () => {
  const origIdbDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const rawMap = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return rawMap.size;
    },
    clear() {
      rawMap.clear();
    },
    getItem(k: string) {
      return rawMap.has(k) ? rawMap.get(k)! : null;
    },
    key(idx: number) {
      return Array.from(rawMap.keys())[idx] ?? null;
    },
    removeItem(k: string) {
      rawMap.delete(k);
    },
    setItem(k: string, v: string) {
      rawMap.set(k, String(v));
    },
  };

  let errorName: 'SecurityError' | 'InvalidStateError' = 'SecurityError';
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: mockStorage },
  });
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open() {
        const req: {
          result: unknown;
          error: unknown;
          onsuccess: (() => void) | null;
          onerror: (() => void) | null;
        } = { result: undefined, error: null, onsuccess: null, onerror: null };
        queueMicrotask(() => {
          req.error = new DOMException('IDB open blocked', errorName);
          req.onerror?.();
        });
        return req;
      },
    },
  });

  const backend = createIndexedDbSlotBackend();
  const eng = new SimulationEngine({
    width: 32,
    height: 24,
    seed: 5150,
    preset: 'balanced_oasis',
    initialPopulation: 2,
    initialObjects: 0,
  });

  try {
    // 1. RAM-only slot clears cleanly without throwing under open() SecurityError & InvalidStateError
    for (const kind of ['SecurityError', 'InvalidStateError'] as const) {
      errorName = kind;
      const saved = await saveWorldSlot('slot-1', eng.serialize(), backend);
      assert.equal(saved.persistedPayload, false);
      assert.equal(saved.persistedSummary, false);
      assert.ok(loadSessionSlotSummaries(undefined, backend)['slot-1']);

      const cleared = await clearWorldSlotWithStatus('slot-1', backend);
      assert.equal(cleared.slots['slot-1'], null);
      assert.equal(loadSessionSlotSummaries(undefined, backend)['slot-1'], null);
      assert.equal(await loadWorldSlot('slot-1', backend), null);
    }

    // 2. Corrupt RAM payload is purged unconditionally when open() rejects
    errorName = 'SecurityError';
    await backend.put('slot-2', new Uint8Array([1, 2, 3, 4]));
    assert.equal(backend.hasMemoryFallbackSlot?.('slot-2'), true);
    await assert.rejects(() => loadWorldSlot('slot-2', backend));
    assert.equal(backend.hasMemoryFallbackSlot?.('slot-2'), false);
    assert.equal(await loadWorldSlot('slot-2', backend), null);
  } finally {
    if (origIdbDesc) Object.defineProperty(globalThis, 'indexedDB', origIdbDesc);
    else delete (globalThis as { indexedDB?: unknown }).indexedDB;
    if (origWindowDesc) Object.defineProperty(globalThis, 'window', origWindowDesc);
    else delete (globalThis as { window?: unknown }).window;
  }
});
