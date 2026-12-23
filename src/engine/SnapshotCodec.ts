import {
  MAX_CELL_SCALE,
  MAX_SNAPSHOT_CELLS,
  MAX_SNAPSHOT_CREATURES,
  MAX_SNAPSHOT_ELITES,
  MAX_SNAPSHOT_FOUNDERS,
  MAX_SNAPSHOT_HISTORY,
  MAX_SNAPSHOT_OBJECTS,
  MAX_SNAPSHOT_PATCHES,
  MAX_SNAPSHOT_VENTS,
  MAX_WORLD_DIM,
  VALID_BOUNDARY_MODES,
  VALID_PRESET_IDS,
  hasAllPhysicallyValidFieldParams,
} from './presets.ts';
import { IS_LITTLE_ENDIAN, isPlainObject } from './mathUtils.ts';
import type { WorldSnapshot, WorldSnapshotV2 } from './types.ts';

const MAGIC_BYTES = [0x45, 0x56, 0x4f, 0x53]; // "EVOS"
const BINARY_FORMAT_V2 = 2;
const HEADER_PREFIX_SIZE = 16;
const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder('utf-8', { fatal: true });

export const MAX_SNAPSHOT_HEADER_BYTES = 48 * 1024 * 1024;
export const MIN_WORLD_DIM = 4;
export { MAX_SNAPSHOT_CELLS, MAX_WORLD_DIM };

function computeExpectedCellCount(
  width: number,
  height: number,
  rawCellScale: unknown,
  label: string,
): number {
  const scale = rawCellScale === undefined ? 1 : rawCellScale;
  if (
    typeof scale !== 'number' ||
    !Number.isInteger(scale) ||
    scale < 1 ||
    scale > MAX_CELL_SCALE
  ) {
    throw new Error(
      `Invalid ${label}: config.cellScale must be an integer within [1, ${MAX_CELL_SCALE}].`,
    );
  }
  const cols = Math.max(1, Math.ceil(width / scale));
  const rows = Math.max(1, Math.ceil(height / scale));
  const cells = cols * rows;
  if (cells <= 0 || cells > MAX_SNAPSHOT_CELLS) {
    throw new Error(
      `Invalid ${label}: grid cell count (${cells}) exceeds max (${MAX_SNAPSHOT_CELLS}).`,
    );
  }
  return cells;
}

function validateSnapshotHeader(
  raw: unknown,
  label: string,
  expectedCellCount?: number,
): Omit<WorldSnapshot, 'buffers'> {
  if (!isPlainObject(raw)) {
    throw new Error(`Invalid ${label}: root header must be a plain object.`);
  }
  if (raw.version !== 2) {
    throw new Error(`Unsupported snapshot version: ${String(raw.version)}`);
  }
  if (typeof raw.tick !== 'number' || !Number.isFinite(raw.tick) || raw.tick < 0) {
    throw new Error(`Invalid ${label}: tick must be a non-negative finite number.`);
  }
  if (
    raw.internalTime !== undefined &&
    (typeof raw.internalTime !== 'number' || !Number.isFinite(raw.internalTime) || raw.internalTime < 0)
  ) {
    throw new Error(`Invalid ${label}: internalTime must be a non-negative finite number.`);
  }
  if (typeof raw.paused !== 'boolean') {
    throw new Error(`Invalid ${label}: paused must be a boolean.`);
  }
  if (typeof raw.speed !== 'number' || !Number.isFinite(raw.speed)) {
    throw new Error(`Invalid ${label}: speed must be a finite number.`);
  }

  if (!isPlainObject(raw.config)) {
    throw new Error(`Invalid ${label}: missing config object.`);
  }
  const cfg = raw.config;
  const width = cfg.width;
  const height = cfg.height;
  if (
    typeof width !== 'number' ||
    !Number.isInteger(width) ||
    width < MIN_WORLD_DIM ||
    width > MAX_WORLD_DIM ||
    typeof height !== 'number' ||
    !Number.isInteger(height) ||
    height < MIN_WORLD_DIM ||
    height > MAX_WORLD_DIM
  ) {
    throw new Error(
      `Invalid ${label}: config width/height must be integers within [${MIN_WORLD_DIM}, ${MAX_WORLD_DIM}].`,
    );
  }
  const expectedCells = computeExpectedCellCount(
    width,
    height,
    (cfg as { cellScale?: unknown }).cellScale,
    label,
  );
  if (expectedCellCount !== undefined && expectedCells !== expectedCellCount) {
    throw new Error(
      `Invalid ${label}: cellCount (${expectedCellCount}) does not match expected (${expectedCells} for ${width}x${height}).`,
    );
  }
  if (typeof cfg.seed !== 'number' || !Number.isFinite(cfg.seed) || cfg.seed < 0) {
    throw new Error(`Invalid ${label}: config.seed must be a non-negative finite number.`);
  }
  if (typeof cfg.preset !== 'string' || !VALID_PRESET_IDS.has(cfg.preset)) {
    throw new Error(`Invalid ${label}: unsupported preset '${String(cfg.preset)}'.`);
  }
  if (typeof cfg.boundary !== 'string' || !VALID_BOUNDARY_MODES.has(cfg.boundary)) {
    throw new Error(`Invalid ${label}: unsupported boundary '${String(cfg.boundary)}'.`);
  }
  if (!hasAllPhysicallyValidFieldParams(cfg.fieldParams)) {
    throw new Error(`Invalid ${label}: invalid or out-of-range config.fieldParams.`);
  }

  if (!isPlainObject(raw.rngState)) {
    throw new Error(`Invalid ${label}: missing rngState object.`);
  }
  if (typeof raw.rngState.state !== 'number' || !Number.isFinite(raw.rngState.state)) {
    throw new Error(`Invalid ${label}: rngState.state must be a finite number.`);
  }
  if (
    raw.rngState.spare !== null &&
    (typeof raw.rngState.spare !== 'number' || !Number.isFinite(raw.rngState.spare))
  ) {
    throw new Error(`Invalid ${label}: rngState.spare must be null or finite number.`);
  }

  if (!Array.isArray(raw.vents)) {
    throw new Error(`Invalid ${label}: vents must be an array.`);
  }
  if (raw.vents.length > MAX_SNAPSHOT_VENTS) {
    throw new Error(
      `Invalid ${label}: vents count (${raw.vents.length}) exceeds max (${MAX_SNAPSHOT_VENTS}).`,
    );
  }
  const optionalArrayCaps: readonly [string, number][] = [
    ['nutrientPatches', MAX_SNAPSHOT_PATCHES],
    ['creatures', MAX_SNAPSHOT_CREATURES],
    ['rigidObjects', MAX_SNAPSHOT_OBJECTS],
    ['eliteArchive', MAX_SNAPSHOT_ELITES],
    ['history', MAX_SNAPSHOT_HISTORY],
  ];
  for (let i = 0; i < optionalArrayCaps.length; i++) {
    const [field, maxLen] = optionalArrayCaps[i];
    const arr = raw[field];
    if (arr !== undefined) {
      if (!Array.isArray(arr)) {
        throw new Error(`Invalid ${label}: '${field}' must be an array when present.`);
      }
      if (arr.length > maxLen) {
        throw new Error(
          `Invalid ${label}: '${field}' length (${arr.length}) exceeds max (${maxLen}).`,
        );
      }
    }
  }

  if (raw.speciesFounders !== undefined) {
    if (!isPlainObject(raw.speciesFounders)) {
      throw new Error(`Invalid ${label}: 'speciesFounders' must be an object when present.`);
    }
    const founderCount = Object.keys(raw.speciesFounders).length;
    if (founderCount > MAX_SNAPSHOT_FOUNDERS) {
      throw new Error(
        `Invalid ${label}: 'speciesFounders' count (${founderCount}) exceeds max (${MAX_SNAPSHOT_FOUNDERS}).`,
      );
    }
  }

  if (raw.disturbance !== undefined) {
    const d = raw.disturbance;
    if (
      !isPlainObject(d) ||
      (d.kind !== 'none' &&
        d.kind !== 'drought' &&
        d.kind !== 'heatwave' &&
        d.kind !== 'wildfire' &&
        d.kind !== 'toxic_bloom') ||
      typeof d.remainingTicks !== 'number' ||
      !Number.isFinite(d.remainingTicks) ||
      d.remainingTicks < 0 ||
      typeof d.durationTicks !== 'number' ||
      !Number.isFinite(d.durationTicks) ||
      d.durationTicks < 0 ||
      typeof d.intensity !== 'number' ||
      !Number.isFinite(d.intensity) ||
      d.intensity < 0 ||
      typeof d.cooldownTicks !== 'number' ||
      !Number.isFinite(d.cooldownTicks) ||
      (d.centerX !== undefined && (typeof d.centerX !== 'number' || !Number.isFinite(d.centerX))) ||
      (d.centerY !== undefined && (typeof d.centerY !== 'number' || !Number.isFinite(d.centerY))) ||
      (d.radius !== undefined && (typeof d.radius !== 'number' || !Number.isFinite(d.radius) || d.radius < 0))
    ) {
      throw new Error(`Invalid ${label}: malformed disturbance object.`);
    }
  }
  if (
    raw.biomeShifts !== undefined &&
    (typeof raw.biomeShifts !== 'number' || !Number.isFinite(raw.biomeShifts) || raw.biomeShifts < 0)
  ) {
    throw new Error(`Invalid ${label}: biomeShifts must be a non-negative finite number.`);
  }
  if (
    raw.wildfireCount !== undefined &&
    (typeof raw.wildfireCount !== 'number' || !Number.isFinite(raw.wildfireCount) || raw.wildfireCount < 0)
  ) {
    throw new Error(`Invalid ${label}: wildfireCount must be a non-negative finite number.`);
  }

  return raw as unknown as Omit<WorldSnapshot, 'buffers'>;
}

export function encodeSnapshotJSON(snapshot: WorldSnapshot): string {
  const { buffers } = snapshot;
  const hasTypedBuffers =
    ArrayBuffer.isView(buffers.nutrients) ||
    ArrayBuffer.isView(buffers.pheromones) ||
    ArrayBuffer.isView(buffers.hazard) ||
    ArrayBuffer.isView(buffers.fertility) ||
    ArrayBuffer.isView(snapshot.buffers.carcass) ||
    ArrayBuffer.isView(snapshot.buffers.terrain) ||
    ArrayBuffer.isView(snapshot.buffers.floraDefense) ||
    ArrayBuffer.isView(snapshot.buffers.floraVariety) ||
    ArrayBuffer.isView(snapshot.buffers.fire) ||
    ArrayBuffer.isView(snapshot.buffers.grazedCooldown) ||
    ArrayBuffer.isView(snapshot.buffers.successionProgress);

  if (!hasTypedBuffers) {
    return JSON.stringify(snapshot);
  }

  const toPlainArray = (buf: ArrayLike<number>): number[] =>
    Array.isArray(buf) ? buf : Array.from(buf);

  const plainBuffers: WorldSnapshotV2['buffers'] = {
    nutrients: toPlainArray(snapshot.buffers.nutrients),
    pheromones: toPlainArray(snapshot.buffers.pheromones),
    hazard: toPlainArray(snapshot.buffers.hazard),
    fertility: toPlainArray(snapshot.buffers.fertility),
    carcass: toPlainArray(snapshot.buffers.carcass),
    terrain: toPlainArray(snapshot.buffers.terrain),
  };
  if (snapshot.buffers.floraDefense) {
    plainBuffers.floraDefense = toPlainArray(snapshot.buffers.floraDefense);
  }
  if (snapshot.buffers.floraVariety) {
    plainBuffers.floraVariety = toPlainArray(snapshot.buffers.floraVariety);
  }
  if (snapshot.buffers.fire) {
    plainBuffers.fire = toPlainArray(snapshot.buffers.fire);
  }
  if (snapshot.buffers.grazedCooldown) {
    plainBuffers.grazedCooldown = toPlainArray(snapshot.buffers.grazedCooldown);
  }
  if (snapshot.buffers.successionProgress) {
    plainBuffers.successionProgress = toPlainArray(snapshot.buffers.successionProgress);
  }
  const plainSnapshot: WorldSnapshotV2 = {
    ...snapshot,
    buffers: plainBuffers,
  };
  return JSON.stringify(plainSnapshot);
}

export function decodeSnapshotJSON(jsonText: string): WorldSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    throw new Error(
      `Invalid JSON snapshot: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const header = validateSnapshotHeader(parsed, 'JSON snapshot');
  const rawBuffers = (parsed as Record<string, unknown>).buffers;
  if (!isPlainObject(rawBuffers)) {
    throw new Error('Invalid JSON snapshot: missing buffers object.');
  }

  const expectedCells = computeExpectedCellCount(
    header.config.width,
    header.config.height,
    (header.config as { cellScale?: unknown }).cellScale,
    'JSON snapshot',
  );
  const baseChannels = ['nutrients', 'pheromones', 'hazard', 'fertility'] as const;
  for (let ch = 0; ch < baseChannels.length; ch++) {
    const key = baseChannels[ch];
    const arr = rawBuffers[key];
    if (!Array.isArray(arr) || arr.length !== expectedCells) {
      throw new Error(
        `Invalid JSON snapshot: buffer '${key}' must be an array of length ${expectedCells}.`,
      );
    }
    for (let i = 0; i < expectedCells; i++) {
      const val = arr[i];
      if (typeof val !== 'number' || !Number.isFinite(val)) {
        throw new Error(
          `Invalid JSON snapshot: non-finite element in channel '${key}' at index ${i}.`,
        );
      }
    }
  }

  const carcass = rawBuffers.carcass;
  const terrain = rawBuffers.terrain;
  if (!Array.isArray(carcass) || carcass.length !== expectedCells) {
    throw new Error(
      `Invalid JSON snapshot: buffer 'carcass' must be an array of length ${expectedCells}.`,
    );
  }
  if (!Array.isArray(terrain) || terrain.length !== expectedCells) {
    throw new Error(
      `Invalid JSON snapshot: buffer 'terrain' must be an array of length ${expectedCells}.`,
    );
  }
  for (let i = 0; i < expectedCells; i++) {
    const kv = carcass[i];
    const tv = terrain[i];
    if (typeof kv !== 'number' || !Number.isFinite(kv)) {
      throw new Error(`Invalid JSON snapshot: non-finite carcass value at index ${i}.`);
    }
    if (typeof tv !== 'number' || !Number.isInteger(tv) || tv < 0 || tv > 4) {
      throw new Error(`Invalid JSON snapshot: invalid terrain code at index ${i}.`);
    }
  }

  const v2OutBuffers: WorldSnapshotV2['buffers'] = {
    nutrients: rawBuffers.nutrients as number[],
    pheromones: rawBuffers.pheromones as number[],
    hazard: rawBuffers.hazard as number[],
    fertility: rawBuffers.fertility as number[],
    carcass: carcass as number[],
    terrain: terrain as number[],
  };
  if (rawBuffers.floraDefense !== undefined) {
    const fd = rawBuffers.floraDefense;
    if (!Array.isArray(fd) || fd.length !== expectedCells) {
      throw new Error(
        `Invalid JSON snapshot: buffer 'floraDefense' must be an array of length ${expectedCells}.`,
      );
    }
    for (let i = 0; i < expectedCells; i++) {
      if (typeof fd[i] !== 'number' || !Number.isFinite(fd[i])) {
        throw new Error(`Invalid JSON snapshot: non-finite floraDefense value at index ${i}.`);
      }
    }
    v2OutBuffers.floraDefense = fd as number[];
  }
  if (rawBuffers.floraVariety !== undefined) {
    const fv = rawBuffers.floraVariety;
    if (!Array.isArray(fv) || fv.length !== expectedCells) {
      throw new Error(
        `Invalid JSON snapshot: buffer 'floraVariety' must be an array of length ${expectedCells}.`,
      );
    }
    for (let i = 0; i < expectedCells; i++) {
      if (typeof fv[i] !== 'number' || !Number.isFinite(fv[i])) {
        throw new Error(`Invalid JSON snapshot: non-finite floraVariety value at index ${i}.`);
      }
    }
    v2OutBuffers.floraVariety = fv as number[];
  }
  if (rawBuffers.fire !== undefined) {
    const fi = rawBuffers.fire;
    if (!Array.isArray(fi) || fi.length !== expectedCells) {
      throw new Error(
        `Invalid JSON snapshot: buffer 'fire' must be an array of length ${expectedCells}.`,
      );
    }
    for (let i = 0; i < expectedCells; i++) {
      if (typeof fi[i] !== 'number' || !Number.isFinite(fi[i])) {
        throw new Error(`Invalid JSON snapshot: non-finite fire value at index ${i}.`);
      }
    }
    v2OutBuffers.fire = fi as number[];
  }
  if (rawBuffers.grazedCooldown !== undefined) {
    const gc = rawBuffers.grazedCooldown;
    if (!Array.isArray(gc) || gc.length !== expectedCells) {
      throw new Error(
        `Invalid JSON snapshot: buffer 'grazedCooldown' must be an array of length ${expectedCells}.`,
      );
    }
    for (let i = 0; i < expectedCells; i++) {
      if (typeof gc[i] !== 'number' || !Number.isFinite(gc[i])) {
        throw new Error(`Invalid JSON snapshot: non-finite grazedCooldown value at index ${i}.`);
      }
    }
    v2OutBuffers.grazedCooldown = gc as number[];
  }
  if (rawBuffers.successionProgress !== undefined) {
    const sp = rawBuffers.successionProgress;
    if (!Array.isArray(sp) || sp.length !== expectedCells) {
      throw new Error(
        `Invalid JSON snapshot: buffer 'successionProgress' must be an array of length ${expectedCells}.`,
      );
    }
    for (let i = 0; i < expectedCells; i++) {
      if (typeof sp[i] !== 'number' || !Number.isFinite(sp[i])) {
        throw new Error(`Invalid JSON snapshot: non-finite successionProgress value at index ${i}.`);
      }
    }
    v2OutBuffers.successionProgress = sp as number[];
  }

  return {
    ...(header as Omit<WorldSnapshotV2, 'buffers'>),
    buffers: v2OutBuffers,
  };
}

function matchesMagic(bytes: Uint8Array, magic: readonly number[]): boolean {
  return (
    bytes[0] === magic[0] &&
    bytes[1] === magic[1] &&
    bytes[2] === magic[2] &&
    bytes[3] === magic[3]
  );
}

export function isBinarySnapshot(bytes: Uint8Array): boolean {
  if (bytes.byteLength < HEADER_PREFIX_SIZE) return false;
  return matchesMagic(bytes, MAGIC_BYTES);
}

/**
 * Encodes a Schema v2 WorldSnapshot into a compact 4-byte-aligned binary buffer:
 * [4B "EVOS"][4B version=2][4B headerLen][4B cellCount][UTF-8 JSON header][pad][5 float channels][uint8 terrain][optional float/uint8 overlays]
 */
export function encodeSnapshotBinary(snapshot: WorldSnapshot): Uint8Array {
  const { buffers, ...headerObj } = snapshot;
  const width = snapshot.config?.width;
  const height = snapshot.config?.height;
  if (
    typeof width !== 'number' ||
    !Number.isInteger(width) ||
    width < MIN_WORLD_DIM ||
    width > MAX_WORLD_DIM ||
    typeof height !== 'number' ||
    !Number.isInteger(height) ||
    height < MIN_WORLD_DIM ||
    height > MAX_WORLD_DIM
  ) {
    throw new Error(
      `Invalid binary snapshot: world dimensions (${String(width)}x${String(height)}) out of bounds.`,
    );
  }
  const expectedCells = computeExpectedCellCount(
    width,
    height,
    (snapshot.config as { cellScale?: unknown }).cellScale,
    'binary snapshot',
  );
  const cellCount = buffers.nutrients.length;
  if (cellCount === 0 || cellCount > MAX_SNAPSHOT_CELLS || cellCount !== expectedCells) {
    throw new Error(
      `Invalid binary snapshot: cellCount (${cellCount}) does not match config (${width}x${height}, expected ${expectedCells}).`,
    );
  }
  if (
    buffers.pheromones.length !== cellCount ||
    buffers.hazard.length !== cellCount ||
    buffers.fertility.length !== cellCount
  ) {
    throw new Error('Snapshot channel buffer lengths do not match.');
  }
  if (buffers.carcass.length !== cellCount || buffers.terrain.length !== cellCount) {
    throw new Error('Snapshot v2 carcass/terrain buffer lengths do not match.');
  }
  const hasFloraDefenseBin = Boolean(buffers.floraDefense);
  if (buffers.floraDefense && buffers.floraDefense.length !== cellCount) {
    throw new Error('Snapshot v2 floraDefense buffer length does not match.');
  }
  const hasFloraVarietyBin = Boolean(buffers.floraVariety);
  if (buffers.floraVariety && buffers.floraVariety.length !== cellCount) {
    throw new Error('Snapshot v2 floraVariety buffer length does not match.');
  }
  const hasFireBin = Boolean(buffers.fire);
  if (buffers.fire && buffers.fire.length !== cellCount) {
    throw new Error('Snapshot v2 fire buffer length does not match.');
  }
  const hasSoilStateBin = Boolean(buffers.grazedCooldown || buffers.successionProgress);
  if (
    (buffers.grazedCooldown && buffers.grazedCooldown.length !== cellCount) ||
    (buffers.successionProgress && buffers.successionProgress.length !== cellCount)
  ) {
    throw new Error('Snapshot v2 soil state buffer lengths do not match.');
  }

  const headerPayload = {
    ...headerObj,
    hasFloraDefenseBin,
    hasFloraVarietyBin,
    hasSoilStateBin,
    hasFireBin,
  };
  const headerBytes = TEXT_ENCODER.encode(JSON.stringify(headerPayload));
  const headerLen = headerBytes.byteLength;
  if (headerLen === 0 || headerLen > MAX_SNAPSHOT_HEADER_BYTES) {
    throw new Error(`Invalid binary snapshot: header length ${headerLen} out of bounds.`);
  }
  const alignedDataOffset = Math.ceil((HEADER_PREFIX_SIZE + headerLen) / 4) * 4;
  const floatPayloadBytes = cellCount * 5 * 4;
  const terrainBytes = cellCount;
  const floraDefBytes = hasFloraDefenseBin ? cellCount * 4 : 0;
  const floraVarBytes = hasFloraVarietyBin ? cellCount * 4 : 0;
  const soilStateBytes = hasSoilStateBin ? cellCount * 2 : 0;
  const fireBytes = hasFireBin ? cellCount * 4 : 0;

  const out = new Uint8Array(
    alignedDataOffset +
      floatPayloadBytes +
      terrainBytes +
      floraDefBytes +
      floraVarBytes +
      soilStateBytes +
      fireBytes,
  );
  for (let i = 0; i < 4; i++) out[i] = MAGIC_BYTES[i];

  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(4, BINARY_FORMAT_V2, true);
  view.setUint32(8, headerLen, true);
  view.setUint32(12, cellCount, true);

  out.set(headerBytes, HEADER_PREFIX_SIZE);

  const channels = [
    buffers.nutrients,
    buffers.pheromones,
    buffers.hazard,
    buffers.fertility,
    buffers.carcass,
  ];

  let offset = alignedDataOffset;
  for (let ch = 0; ch < channels.length; ch++) {
    const arr = channels[ch];
    for (let i = 0; i < cellCount; i++) {
      if (!Number.isFinite(arr[i])) {
        throw new Error(
          `Invalid binary snapshot: non-finite channel value at channel ${ch}, index ${i}.`,
        );
      }
    }
    if (IS_LITTLE_ENDIAN && arr instanceof Float32Array) {
      out.set(new Uint8Array(arr.buffer, arr.byteOffset, cellCount * 4), offset);
      offset += cellCount * 4;
    } else {
      for (let i = 0; i < cellCount; i++) {
        view.setFloat32(offset, arr[i], true);
        offset += 4;
      }
    }
  }

  const terr = buffers.terrain;
  if (terr instanceof Uint8Array) {
    for (let i = 0; i < cellCount; i++) {
      const code = terr[i];
      if (code > 4) {
        throw new Error(
          `Invalid binary snapshot: non-finite or out-of-range terrain value at index ${i}.`,
        );
      }
      out[offset + i] = code;
    }
  } else {
    for (let i = 0; i < cellCount; i++) {
      const raw = terr[i];
      if (!Number.isFinite(raw) || raw < 0 || raw > 4) {
        throw new Error(
          `Invalid binary snapshot: non-finite or out-of-range terrain value at index ${i}.`,
        );
      }
      out[offset + i] = Math.round(raw);
    }
  }
  offset += cellCount;

  if (hasFloraDefenseBin && buffers.floraDefense) {
    const fdArr = buffers.floraDefense;
    for (let i = 0; i < cellCount; i++) {
      if (!Number.isFinite(fdArr[i])) {
        throw new Error(`Invalid binary snapshot: non-finite floraDefense at index ${i}.`);
      }
    }
    if (IS_LITTLE_ENDIAN && fdArr instanceof Float32Array) {
      out.set(new Uint8Array(fdArr.buffer, fdArr.byteOffset, cellCount * 4), offset);
      offset += cellCount * 4;
    } else {
      for (let i = 0; i < cellCount; i++) {
        view.setFloat32(offset, fdArr[i], true);
        offset += 4;
      }
    }
  }

  if (hasSoilStateBin) {
    const gcArr = buffers.grazedCooldown;
    if (gcArr) {
      for (let i = 0; i < cellCount; i++) {
        const gc = gcArr[i];
        out[offset + i] = Number.isFinite(gc) ? Math.min(255, Math.max(0, Math.round(gc))) : 0;
      }
    }
    offset += cellCount;
    const spArr = buffers.successionProgress;
    if (spArr) {
      for (let i = 0; i < cellCount; i++) {
        const sp = spArr[i];
        const clamped = Number.isFinite(sp) ? Math.min(100, Math.max(-100, Math.round(sp))) : 0;
        out[offset + i] = clamped & 0xff;
      }
    }
    offset += cellCount;
  }

  if (hasFloraVarietyBin && buffers.floraVariety) {
    const fvArr = buffers.floraVariety;
    for (let i = 0; i < cellCount; i++) {
      if (!Number.isFinite(fvArr[i])) {
        throw new Error(`Invalid binary snapshot: non-finite floraVariety at index ${i}.`);
      }
    }
    if (IS_LITTLE_ENDIAN && fvArr instanceof Float32Array) {
      out.set(new Uint8Array(fvArr.buffer, fvArr.byteOffset, cellCount * 4), offset);
      offset += cellCount * 4;
    } else {
      for (let i = 0; i < cellCount; i++) {
        view.setFloat32(offset, fvArr[i], true);
        offset += 4;
      }
    }
  }

  if (hasFireBin && buffers.fire) {
    const fireArr = buffers.fire;
    for (let i = 0; i < cellCount; i++) {
      if (!Number.isFinite(fireArr[i])) {
        throw new Error(`Invalid binary snapshot: non-finite fire at index ${i}.`);
      }
    }
    if (IS_LITTLE_ENDIAN && fireArr instanceof Float32Array) {
      out.set(new Uint8Array(fireArr.buffer, fireArr.byteOffset, cellCount * 4), offset);
      offset += cellCount * 4;
    } else {
      for (let i = 0; i < cellCount; i++) {
        view.setFloat32(offset, fireArr[i], true);
        offset += 4;
      }
    }
  }

  return out;
}

/**
 * Decodes a compact 4-byte-aligned v2 binary snapshot buffer regardless of byteOffset.
 */
export function decodeSnapshotBinary(bytes: Uint8Array): WorldSnapshot {
  if (!isBinarySnapshot(bytes)) {
    throw new Error('Invalid binary snapshot: missing EVOS header magic.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const formatVersion = view.getUint32(4, true);
  if (formatVersion !== BINARY_FORMAT_V2) {
    throw new Error(`Unsupported binary snapshot format version: ${formatVersion}`);
  }

  const headerLen = view.getUint32(8, true);
  if (headerLen === 0 || headerLen > MAX_SNAPSHOT_HEADER_BYTES) {
    throw new Error(`Invalid binary snapshot: header length ${headerLen} out of bounds.`);
  }

  const cellCount = view.getUint32(12, true);
  if (cellCount === 0 || cellCount > MAX_SNAPSHOT_CELLS) {
    throw new Error(`Invalid binary snapshot: cell count ${cellCount} out of bounds.`);
  }

  const alignedDataOffset = Math.ceil((HEADER_PREFIX_SIZE + headerLen) / 4) * 4;
  const baseExpectedTotal = alignedDataOffset + cellCount * 5 * 4 + cellCount;

  if (bytes.byteLength < baseExpectedTotal) {
    throw new Error(
      `Truncated binary snapshot: expected at least ${baseExpectedTotal} bytes, got ${bytes.byteLength}.`,
    );
  }

  const headerJson = TEXT_DECODER.decode(
    bytes.subarray(HEADER_PREFIX_SIZE, HEADER_PREFIX_SIZE + headerLen),
  );

  let parsedHeader: unknown;
  try {
    parsedHeader = JSON.parse(headerJson);
  } catch (err) {
    throw new Error(
      `Invalid binary snapshot header JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const headerObj = validateSnapshotHeader(parsedHeader, 'binary snapshot', cellCount);
  if (headerObj.version !== formatVersion) {
    throw new Error(
      `Invalid binary snapshot: header version (${headerObj.version}) does not match binary format version (${formatVersion}).`,
    );
  }

  const v2Meta = headerObj as Omit<WorldSnapshotV2, 'buffers'>;
  const hasFloraDefBin = Boolean(v2Meta.hasFloraDefenseBin);
  const hasFloraVarBin = Boolean(v2Meta.hasFloraVarietyBin);
  const hasSoilStateBin = Boolean(v2Meta.hasSoilStateBin);
  const hasFireBin = Boolean(v2Meta.hasFireBin);
  const expectedTotal =
    baseExpectedTotal +
    (hasFloraDefBin ? cellCount * 4 : 0) +
    (hasFloraVarBin ? cellCount * 4 : 0) +
    (hasSoilStateBin ? cellCount * 2 : 0) +
    (hasFireBin ? cellCount * 4 : 0);
  if (bytes.byteLength !== expectedTotal) {
    throw new Error(
      `Invalid binary snapshot: expected exact byte length ${expectedTotal}, got ${bytes.byteLength}.`,
    );
  }

  const nutrients = new Float32Array(cellCount);
  const pheromones = new Float32Array(cellCount);
  const hazard = new Float32Array(cellCount);
  const fertility = new Float32Array(cellCount);
  const carcass = new Float32Array(cellCount);
  const channels: Float32Array[] = [nutrients, pheromones, hazard, fertility, carcass];

  let offset = alignedDataOffset;
  const floatByteLen = cellCount * 4;
  for (let ch = 0; ch < channels.length; ch++) {
    const arr = channels[ch];
    if (IS_LITTLE_ENDIAN) {
      new Uint8Array(arr.buffer, arr.byteOffset, floatByteLen).set(
        bytes.subarray(offset, offset + floatByteLen),
      );
      for (let i = 0; i < cellCount; i++) {
        if (!Number.isFinite(arr[i])) {
          throw new Error(
            `Invalid binary snapshot: non-finite float in channel ${ch} at index ${i}.`,
          );
        }
      }
      offset += floatByteLen;
    } else {
      for (let i = 0; i < cellCount; i++) {
        const val = view.getFloat32(offset, true);
        if (!Number.isFinite(val)) {
          throw new Error(
            `Invalid binary snapshot: non-finite float in channel ${ch} at index ${i}.`,
          );
        }
        arr[i] = val;
        offset += 4;
      }
    }
  }

  const terrain = new Uint8Array(cellCount);
  terrain.set(bytes.subarray(offset, offset + cellCount));
  for (let i = 0; i < cellCount; i++) {
    const code = terrain[i];
    if (code > 4) {
      throw new Error(`Invalid binary snapshot: invalid terrain code (${code}) at index ${i}.`);
    }
  }
  offset += cellCount;

  const buffersOut: WorldSnapshotV2['buffers'] = {
    nutrients,
    pheromones,
    hazard,
    fertility,
    carcass,
    terrain,
  };

  if (hasFloraDefBin) {
    const floraDefense = new Float32Array(cellCount);
    if (IS_LITTLE_ENDIAN) {
      new Uint8Array(floraDefense.buffer, floraDefense.byteOffset, floatByteLen).set(
        bytes.subarray(offset, offset + floatByteLen),
      );
      for (let i = 0; i < cellCount; i++) {
        if (!Number.isFinite(floraDefense[i])) {
          throw new Error(`Invalid binary snapshot: non-finite floraDefense at index ${i}.`);
        }
      }
      offset += floatByteLen;
    } else {
      for (let i = 0; i < cellCount; i++) {
        const val = view.getFloat32(offset, true);
        if (!Number.isFinite(val)) {
          throw new Error(`Invalid binary snapshot: non-finite floraDefense at index ${i}.`);
        }
        floraDefense[i] = val;
        offset += 4;
      }
    }
    buffersOut.floraDefense = floraDefense;
  }

  if (hasSoilStateBin) {
    const grazedCooldown = new Uint8Array(cellCount);
    grazedCooldown.set(bytes.subarray(offset, offset + cellCount));
    offset += cellCount;
    const successionProgress = new Int8Array(cellCount);
    new Uint8Array(
      successionProgress.buffer,
      successionProgress.byteOffset,
      cellCount,
    ).set(bytes.subarray(offset, offset + cellCount));
    offset += cellCount;
    buffersOut.grazedCooldown = grazedCooldown;
    buffersOut.successionProgress = successionProgress;
  }

  if (hasFloraVarBin) {
    const floraVariety = new Float32Array(cellCount);
    if (IS_LITTLE_ENDIAN) {
      new Uint8Array(floraVariety.buffer, floraVariety.byteOffset, floatByteLen).set(
        bytes.subarray(offset, offset + floatByteLen),
      );
      for (let i = 0; i < cellCount; i++) {
        if (!Number.isFinite(floraVariety[i])) {
          throw new Error(`Invalid binary snapshot: non-finite floraVariety at index ${i}.`);
        }
      }
      offset += floatByteLen;
    } else {
      for (let i = 0; i < cellCount; i++) {
        const val = view.getFloat32(offset, true);
        if (!Number.isFinite(val)) {
          throw new Error(`Invalid binary snapshot: non-finite floraVariety at index ${i}.`);
        }
        floraVariety[i] = val;
        offset += 4;
      }
    }
    buffersOut.floraVariety = floraVariety;
  }

  if (hasFireBin) {
    const fire = new Float32Array(cellCount);
    if (IS_LITTLE_ENDIAN) {
      new Uint8Array(fire.buffer, fire.byteOffset, floatByteLen).set(
        bytes.subarray(offset, offset + floatByteLen),
      );
      for (let i = 0; i < cellCount; i++) {
        if (!Number.isFinite(fire[i])) {
          throw new Error(`Invalid binary snapshot: non-finite fire at index ${i}.`);
        }
      }
      offset += floatByteLen;
    } else {
      for (let i = 0; i < cellCount; i++) {
        const val = view.getFloat32(offset, true);
        if (!Number.isFinite(val)) {
          throw new Error(`Invalid binary snapshot: non-finite fire at index ${i}.`);
        }
        fire[i] = val;
        offset += 4;
      }
    }
    buffersOut.fire = fire;
  }

  const cleanHeader: Omit<WorldSnapshotV2, 'buffers'> & {
    hasFloraDefenseBin?: unknown;
    hasFloraVarietyBin?: unknown;
    hasSoilStateBin?: unknown;
    hasFireBin?: unknown;
  } = { ...(headerObj as Omit<WorldSnapshotV2, 'buffers'>) };
  delete cleanHeader.hasFloraDefenseBin;
  delete cleanHeader.hasFloraVarietyBin;
  delete cleanHeader.hasSoilStateBin;
  delete cleanHeader.hasFireBin;

  return {
    ...cleanHeader,
    version: 2,
    buffers: buffersOut,
  };
}
