import assert from 'node:assert/strict';
import test from 'node:test';
import { WORKSPACE_SLOTS_STORAGE_KEY } from './appMeta.ts';
import {
  formatEcologyHistoryCSV,
  generateRandomSeed,
  parseSeedInput,
  triggerBlobDownload,
} from './exportUtils.ts';
import {
  clearWorldSlotWithStatus,
  createEmptySlotMap,
  createIndexedDbSlotBackend,
  createMemoryBinarySlotBackend,
  loadSlotSummaries,
  loadWorldSlot,
  saveWorldSlot,
} from './slotStorage.ts';
import { SimulationEngine } from '../engine/SimulationEngine.ts';
import type { HistorySample } from '../engine/types.ts';

function createMockStorage(): { storage: Storage; rawMap: Map<string, string> } {
  const rawMap = new Map<string, string>();
  const storage = {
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
  } as Storage;
  return { storage, rawMap };
}

test('parseSeedInput validates 32-bit unsigned integer seeds and rejects invalid input', () => {
  assert.equal(parseSeedInput('0'), 0);
  assert.equal(parseSeedInput('202612'), 202612);
  assert.equal(parseSeedInput('  4294967295  '), 4294967295);

  assert.equal(parseSeedInput(''), null);
  assert.equal(parseSeedInput('   '), null);
  assert.equal(parseSeedInput('-1'), null);
  assert.equal(parseSeedInput('12.5'), null);
  assert.equal(parseSeedInput('123abc'), null);
  assert.equal(parseSeedInput('4294967296'), null);
  assert.equal(parseSeedInput('NaN'), null);
});

test('generateRandomSeed produces valid positive integers in 31-bit safe range', () => {
  for (let i = 0; i < 20; i++) {
    const seed = generateRandomSeed();
    assert.equal(Number.isInteger(seed), true);
    assert.ok(seed >= 1 && seed <= 0x7fffffff);
    assert.equal(parseSeedInput(String(seed)), seed);
  }
});

test('formatEcologyHistoryCSV emits RFC-4180 LF CSV with finite numeric guards', () => {
  const emptyCsv = formatEcologyHistoryCSV([]);
  assert.equal(
    emptyCsv,
    'tick,population,herbivores,omnivores,carnivores,lineages,totalBioEnergy,meanNutrients,maxGeneration\n',
  );

  const samples: HistorySample[] = [
    {
      tick: 0,
      population: 30,
      herbivores: 20,
      omnivores: 6,
      carnivores: 4,
      lineages: 8,
      totalBioEnergy: 312.3456,
      meanNutrients: 0.456789,
      maxGeneration: 1,
    },
    {
      tick: 100,
      population: 42,
      herbivores: 24,
      omnivores: 10,
      carnivores: 8,
      lineages: 5,
      totalBioEnergy: Number.NaN,
      meanNutrients: Number.POSITIVE_INFINITY,
      maxGeneration: 4,
    },
  ];

  const csv = formatEcologyHistoryCSV(samples);
  assert.equal(csv.includes('\r'), false);
  const lines = csv.trimEnd().split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[1], '0,30,20,6,4,8,312.35,0.4568,1');
  assert.equal(lines[2], '100,42,24,10,8,5,0.00,0.0000,4');
});

test('slotStorage saves, lists, loads, validates, and clears quick-save slots', async () => {
  const { storage, rawMap } = createMockStorage();
  const backend = createMemoryBinarySlotBackend();

  // Initially empty across all 3 slots
  assert.deepEqual(loadSlotSummaries(storage), createEmptySlotMap());

  const engine = new SimulationEngine({
    seed: 9191,
    preset: 'thermal_vents',
    initialPopulation: 18,
    initialObjects: 4,
  });
  engine.step(20);
  const elite = engine.findFittestCreature();
  const snapshot = engine.serialize({ selectedCreatureId: elite ? elite.id : null });

  const { summary, slots } = await saveWorldSlot('slot-2', snapshot, backend, storage);
  assert.equal(summary.slotId, 'slot-2');
  assert.equal(summary.tick, 20);
  assert.equal(summary.preset, 'thermal_vents');
  assert.equal(summary.seed, 9191);
  assert.equal(summary.population, snapshot.creatures?.length);
  assert.ok(summary.byteLength > 0);
  assert.ok(slots['slot-2']);
  assert.equal(slots['slot-1'], null);
  assert.equal(rawMap.has(WORKSPACE_SLOTS_STORAGE_KEY), true);

  const restored = await loadWorldSlot('slot-2', backend, storage);
  assert.ok(restored);
  assert.equal(restored.tick, snapshot.tick);
  assert.equal(restored.config.seed, 9191);
  assert.equal(restored.config.preset, 'thermal_vents');
  assert.equal(restored.uiMeta?.selectedCreatureId, snapshot.uiMeta?.selectedCreatureId);

  // Corrupted slot summary JSON degrades cleanly to empty map
  rawMap.set(WORKSPACE_SLOTS_STORAGE_KEY, '{corrupt');
  assert.deepEqual(loadSlotSummaries(storage), createEmptySlotMap());

  // Missing binary blob reconciles stale metadata entry
  rawMap.set(
    WORKSPACE_SLOTS_STORAGE_KEY,
    JSON.stringify({ 'slot-1': { ...summary, slotId: 'slot-1' } }),
  );
  const missingLoad = await loadWorldSlot('slot-1', backend, storage);
  assert.equal(missingLoad, null);

  const afterClear = await clearWorldSlotWithStatus('slot-2', backend, storage);
  assert.equal(afterClear.slots['slot-2'], null);
  assert.equal(await backend.get('slot-2'), null);
});

test('slotStorage handles localStorage QuotaExceededError gracefully across save, load, and clear', async () => {
  const backend = createMemoryBinarySlotBackend();
  const quotaMap = new Map<string, string>();
  const quotaStorage: Storage = {
    get length() {
      return quotaMap.size;
    },
    clear() {
      quotaMap.clear();
    },
    getItem(key: string) {
      return quotaMap.has(key) ? quotaMap.get(key)! : null;
    },
    key(index: number) {
      return Array.from(quotaMap.keys())[index] ?? null;
    },
    removeItem(key: string) {
      quotaMap.delete(key);
    },
    setItem() {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    },
  };

  const engine = new SimulationEngine({ seed: 9292, preset: 'balanced_oasis', initialPopulation: 10, initialObjects: 2 });
  const snap = engine.serialize();

  const saved = await saveWorldSlot('slot-1', snap, backend, quotaStorage);
  assert.equal(saved.persistedSummary, false);
  assert.equal(saved.slots['slot-1']?.seed, 9292);

  // Stale metadata cleanup during missing-blob loadWorldSlot also survives setItem throws
  quotaMap.set(
    WORKSPACE_SLOTS_STORAGE_KEY,
    JSON.stringify({ 'slot-2': { ...saved.summary, slotId: 'slot-2' } }),
  );
  assert.equal(await loadWorldSlot('slot-2', backend, quotaStorage), null);

  const clearedStatus = await clearWorldSlotWithStatus('slot-1', backend, quotaStorage);
  assert.equal(clearedStatus.persistedSummary, false);
  assert.equal(clearedStatus.slots['slot-1'], null);
});

test('createIndexedDbSlotBackend falls back cleanly when indexedDB getter throws SecurityError and loadWorldSlot purges corrupt blobs', async () => {
  const { storage, rawMap } = createMockStorage();
  const origDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    get() {
      throw new DOMException('Blocked by third-party storage policy', 'SecurityError');
    },
  });

  try {
    const idbBackend = createIndexedDbSlotBackend();
    const engine = new SimulationEngine({ seed: 9393, preset: 'balanced_oasis', initialPopulation: 6, initialObjects: 1 });
    const snap = engine.serialize();

    const saved = await saveWorldSlot('slot-3', snap, idbBackend, storage);
    assert.equal(saved.slots['slot-3']?.seed, 9393);
    const loaded = await loadWorldSlot('slot-3', idbBackend, storage);
    assert.equal(loaded?.config.seed, 9393);
    const cleared = await clearWorldSlotWithStatus('slot-3', idbBackend, storage);
    assert.equal(cleared.persistedSummary, true);
    assert.equal(cleared.slots['slot-3'], null);
  } finally {
    if (origDesc) {
      Object.defineProperty(globalThis, 'indexedDB', origDesc);
    } else {
      delete (globalThis as { indexedDB?: unknown }).indexedDB;
    }
  }

  // Corrupt payload stored in slot must fail cleanly AND purge both corrupt bytes and stale summary
  const corruptBackend = createMemoryBinarySlotBackend();
  await corruptBackend.put('slot-1', new Uint8Array([0, 1, 2, 3, 4, 5]));
  rawMap.set(
    WORKSPACE_SLOTS_STORAGE_KEY,
    JSON.stringify({
      'slot-1': {
        slotId: 'slot-1',
        tick: 12,
        preset: 'balanced_oasis',
        seed: 123,
        population: 4,
        maxGeneration: 1,
        savedAt: new Date().toISOString(),
        byteLength: 6,
      },
    }),
  );
  await assert.rejects(() => loadWorldSlot('slot-1', corruptBackend, storage), /magic/i);
  assert.equal(await corruptBackend.get('slot-1'), null);
  assert.equal(loadSlotSummaries(storage)['slot-1'], null);
});

test('saveWorldSlot avoids orphaned default summary on IDB memory fallback and openWorldSlotsDb closes late connections after onblocked', async () => {
  const origIdbDesc = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  const origWindowDesc = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const { storage: globalLs } = createMockStorage();

  // Case 1: SecurityError fallback with default storage must not pollute localStorage summaries
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: globalLs },
  });
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    get() {
      throw new DOMException('Blocked by sandbox', 'SecurityError');
    },
  });

  try {
    const backend = createIndexedDbSlotBackend();
    const engine = new SimulationEngine({ seed: 9494, preset: 'balanced_oasis', initialPopulation: 2, initialObjects: 0 });
    const saved = await saveWorldSlot('slot-2', engine.serialize(), backend);
    assert.equal(saved.persistedPayload, false);
    assert.equal(saved.persistedSummary, false);
    assert.equal(loadSlotSummaries()['slot-2'], null);
  } finally {
    if (origIdbDesc) Object.defineProperty(globalThis, 'indexedDB', origIdbDesc);
    else delete (globalThis as { indexedDB?: unknown }).indexedDB;
    if (origWindowDesc) Object.defineProperty(globalThis, 'window', origWindowDesc);
    else delete (globalThis as { window?: unknown }).window;
  }

  // Case 2: Late IDB onsuccess after onblocked closes leaked connection handle
  let closeCalled = false;
  let capturedReq: {
    result: { objectStoreNames: { contains: () => boolean }; createObjectStore: () => void; close: () => void };
    error: Error | null;
    onupgradeneeded: (() => void) | null;
    onsuccess: (() => void) | null;
    onerror: (() => void) | null;
    onblocked: (() => void) | null;
  } | null = null;

  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: {
      open() {
        const req = {
          result: {
            objectStoreNames: { contains: () => true },
            createObjectStore() {},
            close() {
              closeCalled = true;
            },
          },
          error: null,
          onupgradeneeded: null as (() => void) | null,
          onsuccess: null as (() => void) | null,
          onerror: null as (() => void) | null,
          onblocked: null as (() => void) | null,
        };
        capturedReq = req;
        queueMicrotask(() => {
          req.onblocked?.();
          queueMicrotask(() => {
            req.onsuccess?.();
          });
        });
        return req;
      },
    },
  });

  try {
    const backend = createIndexedDbSlotBackend();
    await assert.rejects(() => backend.get('slot-1'), /blocked/i);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(capturedReq !== null, true);
    assert.equal(closeCalled, true);
  } finally {
    if (origIdbDesc) Object.defineProperty(globalThis, 'indexedDB', origIdbDesc);
    else delete (globalThis as { indexedDB?: unknown }).indexedDB;
  }
});

test('triggerBlobDownload always removes temporary anchor and revokes object URL even if click throws', () => {
  const origDocDesc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const origCreateObj = URL.createObjectURL;
  const origRevokeObj = URL.revokeObjectURL;
  const origSetTimeout = globalThis.setTimeout;

  let removed = false;
  let revokedUrl = '';
  const fakeAnchor = {
    href: '',
    download: '',
    style: { display: '' },
    parentNode: null as unknown,
    click() {
      throw new Error('Synthetic click block');
    },
  };
  const fakeBody = {
    appendChild(node: typeof fakeAnchor) {
      node.parentNode = fakeBody;
      return node;
    },
    removeChild(node: typeof fakeAnchor) {
      node.parentNode = null;
      removed = true;
      return node;
    },
  };

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement() {
        return fakeAnchor;
      },
      body: fakeBody,
    },
  });
  URL.createObjectURL = () => 'blob:mock-evoslab-url';
  URL.revokeObjectURL = (url: string) => {
    revokedUrl = url;
  };
  (globalThis as { setTimeout: typeof setTimeout }).setTimeout = ((fn: () => void) => {
    fn();
    return 0 as unknown as ReturnType<typeof setTimeout>;
  }) as typeof setTimeout;

  try {
    assert.throws(
      () => triggerBlobDownload(new Blob(['hello']), 'test.json'),
      /Synthetic click block/,
    );
    assert.equal(removed, true);
    assert.equal(revokedUrl, 'blob:mock-evoslab-url');
  } finally {
    URL.createObjectURL = origCreateObj;
    URL.revokeObjectURL = origRevokeObj;
    (globalThis as { setTimeout: typeof setTimeout }).setTimeout = origSetTimeout;
    if (origDocDesc) Object.defineProperty(globalThis, 'document', origDocDesc);
    else delete (globalThis as { document?: unknown }).document;
  }
});
