import { VALID_PRESET_IDS } from '../engine/presets.ts';
import { decodeSnapshotBinary, encodeSnapshotBinary } from '../engine/SnapshotCodec.ts';
import type { PresetId, WorldSnapshot } from '../engine/types.ts';
import { IDB_DB_NAME, WORKSPACE_SLOTS_STORAGE_KEY } from './appMeta.ts';
import { getSafeLocalStorage } from './storage.ts';

export type QuickSaveSlotId = 'slot-1' | 'slot-2' | 'slot-3';

export const QUICK_SAVE_SLOTS: readonly QuickSaveSlotId[] = ['slot-1', 'slot-2', 'slot-3'];

const IDB_STORE_NAME = 'world_slots';
const IDB_DB_VERSION = 1;

export interface QuickSaveSlotSummary {
  slotId: QuickSaveSlotId;
  tick: number;
  preset: PresetId;
  seed: number;
  population: number;
  maxGeneration: number;
  savedAt: string;
  byteLength: number;
}

export type QuickSaveSlotMap = Record<QuickSaveSlotId, QuickSaveSlotSummary | null>;

export interface BinarySlotBackend {
  put(slotId: QuickSaveSlotId, data: Uint8Array): Promise<void>;
  get(slotId: QuickSaveSlotId): Promise<Uint8Array | null>;
  remove(slotId: QuickSaveSlotId): Promise<void>;
  putWithStatus?: (slotId: QuickSaveSlotId, data: Uint8Array) => Promise<{ usedMemoryFallback: boolean }>;
  getWithStatus?: (slotId: QuickSaveSlotId) => Promise<{ bytes: Uint8Array | null; storageError: boolean }>;
  removeWithStatus?: (slotId: QuickSaveSlotId) => Promise<{ deletedFromPersistent: boolean; storageError: boolean }>;
  hasMemoryFallbackSlot?: (slotId: QuickSaveSlotId) => boolean;
  hasPersistedSlotHint?: (slotId: QuickSaveSlotId) => boolean;
  deleteMemoryFallback?: (slotId: QuickSaveSlotId) => boolean;
}

const backendMemorySlotSummaries = new WeakMap<BinarySlotBackend, QuickSaveSlotMap>();
const backendNoStorageSummaries = new WeakMap<BinarySlotBackend, QuickSaveSlotMap>();
const backendOpQueues = new WeakMap<BinarySlotBackend, Promise<void>>();
const storageFallbackSummaries = new WeakMap<Storage, QuickSaveSlotMap>();
const storageAuthoritativeSet = new WeakSet<Storage>();

function enqueueBackendOp<T>(backend: BinarySlotBackend, op: () => Promise<T>): Promise<T> {
  const prev = backendOpQueues.get(backend) ?? Promise.resolve();
  const next = prev.then(op, op);
  backendOpQueues.set(
    backend,
    next.then(
      () => undefined,
      () => undefined,
    ),
  );
  return next;
}

function getBackendMemorySummaries(backend: BinarySlotBackend): QuickSaveSlotMap {
  let map = backendMemorySlotSummaries.get(backend);
  if (!map) {
    map = createEmptySlotMap();
    backendMemorySlotSummaries.set(backend, map);
  }
  return map;
}

function getNoStorageSummaries(backend: BinarySlotBackend): QuickSaveSlotMap {
  let map = backendNoStorageSummaries.get(backend);
  if (!map) {
    map = createEmptySlotMap();
    backendNoStorageSummaries.set(backend, map);
  }
  return map;
}

export function createEmptySlotMap(): QuickSaveSlotMap {
  return {
    'slot-1': null,
    'slot-2': null,
    'slot-3': null,
  };
}

function isValidSlotSummary(value: unknown, expectedSlotId: QuickSaveSlotId): value is QuickSaveSlotSummary {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  if (v.slotId !== expectedSlotId) return false;
  if (typeof v.tick !== 'number' || !Number.isFinite(v.tick) || v.tick < 0) return false;
  if (typeof v.preset !== 'string' || !VALID_PRESET_IDS.has(v.preset)) return false;
  if (typeof v.seed !== 'number' || !Number.isFinite(v.seed) || v.seed < 0) return false;
  if (typeof v.population !== 'number' || !Number.isFinite(v.population) || v.population < 0) return false;
  if (typeof v.maxGeneration !== 'number' || !Number.isFinite(v.maxGeneration) || v.maxGeneration < 0) return false;
  if (typeof v.savedAt !== 'string' || v.savedAt.length === 0) return false;
  if (typeof v.byteLength !== 'number' || !Number.isFinite(v.byteLength) || v.byteLength <= 0) return false;
  return true;
}

function cloneSlotMap(map: QuickSaveSlotMap): QuickSaveSlotMap {
  return {
    'slot-1': map['slot-1'] ? { ...map['slot-1'] } : null,
    'slot-2': map['slot-2'] ? { ...map['slot-2'] } : null,
    'slot-3': map['slot-3'] ? { ...map['slot-3'] } : null,
  };
}

export function loadSlotSummaries(storage?: Storage | null): QuickSaveSlotMap {
  const ls = storage === undefined ? getSafeLocalStorage() : storage;
  if (!ls) {
    return createEmptySlotMap();
  }
  if (storageAuthoritativeSet.has(ls)) {
    const fallback = storageFallbackSummaries.get(ls);
    if (fallback) {
      return cloneSlotMap(fallback);
    }
  }
  try {
    const raw = ls.getItem(WORKSPACE_SLOTS_STORAGE_KEY);
    if (!raw) return createEmptySlotMap();
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return createEmptySlotMap();
    const map = createEmptySlotMap();
    for (const slotId of QUICK_SAVE_SLOTS) {
      const candidate = parsed[slotId];
      if (isValidSlotSummary(candidate, slotId)) {
        map[slotId] = { ...candidate };
      }
    }
    return map;
  } catch {
    return createEmptySlotMap();
  }
}

function persistSlotSummaries(
  map: QuickSaveSlotMap,
  storage?: Storage | null,
  backend?: BinarySlotBackend,
): boolean {
  const ls = storage === undefined ? getSafeLocalStorage() : storage;
  if (!ls) {
    if (storage === undefined && backend) {
      backendNoStorageSummaries.set(backend, cloneSlotMap(map));
    }
    return false;
  }
  try {
    ls.setItem(WORKSPACE_SLOTS_STORAGE_KEY, JSON.stringify(map));
    storageAuthoritativeSet.delete(ls);
    storageFallbackSummaries.delete(ls);
    return true;
  } catch {
    storageFallbackSummaries.set(ls, cloneSlotMap(map));
    storageAuthoritativeSet.add(ls);
    return false;
  }
}

function isIdbUnavailableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return (
    name === 'SecurityError' ||
    name === 'InvalidStateError' ||
    name === 'UnknownError' ||
    name === 'AbortError'
  );
}

export function createMemoryBinarySlotBackend(): BinarySlotBackend {
  const store = new Map<QuickSaveSlotId, Uint8Array>();
  return {
    async put(slotId, data) {
      store.set(slotId, new Uint8Array(data));
    },
    async get(slotId) {
      const found = store.get(slotId);
      return found ? new Uint8Array(found) : null;
    },
    async remove(slotId) {
      store.delete(slotId);
    },
  };
}

function toUint8Array(raw: unknown): Uint8Array | null {
  if (!raw) return null;
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  return null;
}

function getSafeIndexedDB(): IDBFactory | null {
  try {
    return typeof indexedDB !== 'undefined' ? indexedDB : null;
  } catch {
    return null;
  }
}

function openWorldSlotsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const idb = getSafeIndexedDB();
    if (!idb) {
      reject(new DOMException('IndexedDB unavailable', 'SecurityError'));
      return;
    }
    let req: IDBOpenDBRequest;
    try {
      req = idb.open(IDB_DB_NAME, IDB_DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new DOMException('IndexedDB open timed out', 'InvalidStateError'));
    }, 5000);
    if (typeof (timer as { unref?: () => void }).unref === 'function') {
      (timer as { unref: () => void }).unref();
    }
    const finish = () => clearTimeout(timer);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE_NAME)) {
        db.createObjectStore(IDB_STORE_NAME);
      }
    };
    req.onsuccess = () => {
      if (settled) {
        try {
          req.result.close();
        } catch {
          // ignore close errors on orphaned connection
        }
        return;
      }
      settled = true;
      finish();
      const db = req.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          // ignore close errors on version change
        }
      };
      resolve(db);
    };
    req.onerror = () => {
      if (settled) return;
      settled = true;
      finish();
      reject(req.error ?? new Error('Failed to open IndexedDB slot database'));
    };
    req.onblocked = () => {
      if (settled) return;
      settled = true;
      finish();
      reject(new Error('IndexedDB open blocked by another connection'));
    };
  });
}

async function runIdbOp<T>(
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openWorldSlotsDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      let settled = false;
      const settleOk = (val: T) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      const settleErr = (err: unknown) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      const tx = db.transaction(IDB_STORE_NAME, mode);
      const store = tx.objectStore(IDB_STORE_NAME);
      const req = executor(store);
      let reqResult: T;
      let hasResult = false;
      req.onsuccess = () => {
        reqResult = req.result;
        hasResult = true;
      };
      req.onerror = () => settleErr(req.error ?? new Error('IndexedDB request failed'));
      tx.oncomplete = () => settleOk(hasResult ? reqResult : (undefined as T));
      tx.onerror = () => settleErr(tx.error ?? new Error('IndexedDB transaction failed'));
      tx.onabort = () => settleErr(tx.error ?? new Error('IndexedDB transaction aborted'));
    });
  } finally {
    // Always close immediately so concurrent upgrades or clearing never block.
    db.close();
  }
}

export function createIndexedDbSlotBackend(): BinarySlotBackend {
  const memoryFallbackStore = new Map<QuickSaveSlotId, Uint8Array>();
  const knownPersistentSlots = new Set<QuickSaveSlotId>();

  const putWithStatus = async (
    slotId: QuickSaveSlotId,
    data: Uint8Array
  ): Promise<{ usedMemoryFallback: boolean }> => {
    if (!getSafeIndexedDB()) {
      memoryFallbackStore.set(slotId, new Uint8Array(data));
      return { usedMemoryFallback: true };
    }
    try {
      await runIdbOp('readwrite', (store) => store.put(data, slotId));
      memoryFallbackStore.delete(slotId);
      knownPersistentSlots.add(slotId);
      return { usedMemoryFallback: false };
    } catch (err) {
      if (isIdbUnavailableError(err)) {
        memoryFallbackStore.set(slotId, new Uint8Array(data));
        return { usedMemoryFallback: true };
      }
      throw err;
    }
  };

  const getWithStatus = async (
    slotId: QuickSaveSlotId
  ): Promise<{ bytes: Uint8Array | null; storageError: boolean }> => {
    const mem = memoryFallbackStore.get(slotId);
    if (mem) {
      return { bytes: new Uint8Array(mem), storageError: false };
    }
    if (!getSafeIndexedDB()) {
      return { bytes: null, storageError: true };
    }
    try {
      const raw = await runIdbOp<unknown>('readonly', (store) => store.get(slotId));
      const bytes = toUint8Array(raw);
      if (bytes) {
        knownPersistentSlots.add(slotId);
      } else {
        knownPersistentSlots.delete(slotId);
      }
      return { bytes, storageError: false };
    } catch (err) {
      if (isIdbUnavailableError(err)) {
        return { bytes: null, storageError: true };
      }
      throw err;
    }
  };

  const removeWithStatus = async (
    slotId: QuickSaveSlotId
  ): Promise<{ deletedFromPersistent: boolean; storageError: boolean }> => {
    if (!getSafeIndexedDB()) {
      memoryFallbackStore.delete(slotId);
      knownPersistentSlots.delete(slotId);
      return { deletedFromPersistent: false, storageError: false };
    }
    try {
      await runIdbOp('readwrite', (store) => store.delete(slotId));
      memoryFallbackStore.delete(slotId);
      knownPersistentSlots.delete(slotId);
      return { deletedFromPersistent: true, storageError: false };
    } catch (err) {
      if (isIdbUnavailableError(err)) {
        return { deletedFromPersistent: false, storageError: true };
      }
      throw err;
    }
  };

  return {
    hasMemoryFallbackSlot(slotId) {
      return memoryFallbackStore.has(slotId);
    },
    hasPersistedSlotHint(slotId) {
      return knownPersistentSlots.has(slotId);
    },
    deleteMemoryFallback(slotId) {
      return memoryFallbackStore.delete(slotId);
    },
    putWithStatus,
    getWithStatus,
    removeWithStatus,
    async put(slotId, data) {
      await putWithStatus(slotId, data);
    },
    async get(slotId) {
      return (await getWithStatus(slotId)).bytes;
    },
    async remove(slotId) {
      await removeWithStatus(slotId);
    },
  };
}

const DEFAULT_IDB_BACKEND = createIndexedDbSlotBackend();

export function loadSessionSlotSummaries(
  storage?: Storage | null,
  backend: BinarySlotBackend = DEFAULT_IDB_BACKEND,
): QuickSaveSlotMap {
  const ls = storage === undefined ? getSafeLocalStorage() : storage;
  const merged = ls
    ? loadSlotSummaries(ls)
    : storage === undefined
      ? cloneSlotMap(getNoStorageSummaries(backend))
      : createEmptySlotMap();
  const memSummaries = getBackendMemorySummaries(backend);
  for (const slotId of QUICK_SAVE_SLOTS) {
    if (backend.hasMemoryFallbackSlot?.(slotId) && memSummaries[slotId]) {
      merged[slotId] = { ...memSummaries[slotId]! };
    }
  }
  return merged;
}

export function saveWorldSlot(
  slotId: QuickSaveSlotId,
  snapshot: WorldSnapshot,
  backend: BinarySlotBackend = DEFAULT_IDB_BACKEND,
  storage?: Storage | null
): Promise<{
  summary: QuickSaveSlotSummary;
  slots: QuickSaveSlotMap;
  persistedSummary: boolean;
  persistedPayload: boolean;
}> {
  return enqueueBackendOp(backend, async () => {
    const bytes = encodeSnapshotBinary(snapshot);
    const usedMemoryFallback = backend.putWithStatus
      ? (await backend.putWithStatus(slotId, bytes)).usedMemoryFallback
      : (await backend.put(slotId, bytes), false);
    const persistedPayload = !usedMemoryFallback;

    const rawTick = Number.isFinite(snapshot.tick) ? snapshot.tick : 0;
    const rawSeed = Number.isFinite(snapshot.config.seed) ? snapshot.config.seed : 0;
    const rawPop = Array.isArray(snapshot.creatures) && Number.isFinite(snapshot.creatures.length)
      ? snapshot.creatures.length
      : 0;
    const rawGen =
      snapshot.evolutionCounters && Number.isFinite(snapshot.evolutionCounters.maxGeneration)
        ? snapshot.evolutionCounters.maxGeneration
        : 0;

    const summary: QuickSaveSlotSummary = {
      slotId,
      tick: Math.max(0, Math.floor(rawTick)),
      preset: snapshot.config.preset,
      seed: Math.max(0, Math.floor(rawSeed)),
      population: Math.max(0, Math.floor(rawPop)),
      maxGeneration: Math.max(0, Math.floor(rawGen)),
      savedAt: new Date().toISOString(),
      byteLength: bytes.byteLength,
    };

    const memSummaries = getBackendMemorySummaries(backend);
    if (persistedPayload) {
      memSummaries[slotId] = null;
      const persistedSlots =
        storage === undefined && !getSafeLocalStorage()
          ? cloneSlotMap(getNoStorageSummaries(backend))
          : loadSlotSummaries(storage);
      persistedSlots[slotId] = summary;
      const persistedSummary = persistSlotSummaries(persistedSlots, storage, backend);
      const uiSlots = loadSessionSlotSummaries(storage, backend);
      return { summary, slots: uiSlots, persistedSummary, persistedPayload };
    }

    memSummaries[slotId] = { ...summary };
    return {
      summary,
      slots: loadSessionSlotSummaries(storage, backend),
      persistedSummary: false,
      persistedPayload: false,
    };
  });
}

export function loadWorldSlot(
  slotId: QuickSaveSlotId,
  backend: BinarySlotBackend = DEFAULT_IDB_BACKEND,
  storage?: Storage | null
): Promise<WorldSnapshot | null> {
  return enqueueBackendOp(backend, async () => {
    const cameFromMemoryFallback = backend.hasMemoryFallbackSlot?.(slotId) === true;
    const { bytes, storageError } = backend.getWithStatus
      ? await backend.getWithStatus(slotId)
      : { bytes: await backend.get(slotId), storageError: false };

    if (storageError && !bytes) {
      const existing = loadSlotSummaries(storage);
      if (existing[slotId] !== null) {
        throw new Error('IndexedDB is temporarily unavailable; saved slot summary was preserved.');
      }
      return null;
    }

    const memSummaries = getBackendMemorySummaries(backend);
    if (!bytes || bytes.byteLength === 0) {
      memSummaries[slotId] = null;
      if (storage === undefined && !getSafeLocalStorage()) {
        getNoStorageSummaries(backend)[slotId] = null;
      }
      const existing = loadSlotSummaries(storage);
      if (existing[slotId] !== null) {
        existing[slotId] = null;
        persistSlotSummaries(existing, storage, backend);
      }
      return null;
    }
    try {
      return decodeSnapshotBinary(bytes);
    } catch (err) {
      await backend.remove(slotId).catch(() => {});
      if (cameFromMemoryFallback) {
        backend.deleteMemoryFallback?.(slotId);
      }
      memSummaries[slotId] = null;
      if (storage === undefined && !getSafeLocalStorage()) {
        getNoStorageSummaries(backend)[slotId] = null;
      }
      const existing = loadSlotSummaries(storage);
      if (existing[slotId] !== null) {
        existing[slotId] = null;
        persistSlotSummaries(existing, storage, backend);
      }
      throw err;
    }
  });
}

export function clearWorldSlotWithStatus(
  slotId: QuickSaveSlotId,
  backend: BinarySlotBackend = DEFAULT_IDB_BACKEND,
  storage?: Storage | null
): Promise<{ slots: QuickSaveSlotMap; persistedSummary: boolean }> {
  return enqueueBackendOp(backend, async () => {
    const hadMemoryFallback = backend.hasMemoryFallbackSlot?.(slotId) === true;
    const persistedBefore = loadSlotSummaries(storage);
    const hasPersistentCopy =
      persistedBefore[slotId] !== null || backend.hasPersistedSlotHint?.(slotId) === true;
    const removeRes = backend.removeWithStatus
      ? await backend.removeWithStatus(slotId)
      : (await backend.remove(slotId), { deletedFromPersistent: true, storageError: false });
    if (removeRes.storageError) {
      if (hadMemoryFallback && !hasPersistentCopy) {
        backend.deleteMemoryFallback?.(slotId);
      } else {
        throw new Error('IndexedDB is temporarily unavailable; could not delete stored slot payload.');
      }
    }
    const memSummaries = getBackendMemorySummaries(backend);
    memSummaries[slotId] = null;
    if (storage === undefined && !getSafeLocalStorage()) {
      getNoStorageSummaries(backend)[slotId] = null;
    }
    const persistedSlots = loadSlotSummaries(storage);
    let persistedSummary = true;
    if (storage !== undefined || persistedSlots[slotId] !== null) {
      persistedSlots[slotId] = null;
      persistedSummary = persistSlotSummaries(persistedSlots, storage, backend);
    }
    const uiSlots = loadSessionSlotSummaries(storage, backend);
    return { slots: uiSlots, persistedSummary };
  });
}
