import { wrapPositive } from './mathUtils.ts';
import type { BoundaryMode } from './types.ts';

/**
 * Computes signed delta from `from` to `to` along a 1D periodic axis.
 */
export function toroidalDelta(
  from: number,
  to: number,
  span: number,
  _toroidal = true,
): number {
  let d = to - from;
  const half = span * 0.5;
  if (d > half) d -= span;
  else if (d < -half) d += span;
  return d;
}

/**
 * Flat intrusive-list 2D spatial hash grid for O(N) neighborhood and frustum queries
 * with zero per-tick allocations and O(N) dirty-cell clears.
 */
export class SpatialHash {
  readonly worldWidth: number;
  readonly worldHeight: number;
  readonly cellSize: number;
  readonly cols: number;
  readonly rows: number;

  private readonly cellHead: Int32Array;
  private readonly dirtyCells: Int32Array;
  private dirtyCount = 0;
  private nextIdx: Int32Array;
  private visitedStamp: Uint32Array;
  private insertedStamp: Uint32Array;
  private stampId = 1;
  private insertEpoch = 1;
  private readonly axisIntervalScratch = new Int32Array(8);

  constructor(worldWidth: number, worldHeight: number, cellSize = 8) {
    this.worldWidth = Math.max(1, Number.isFinite(worldWidth) ? worldWidth : 1);
    this.worldHeight = Math.max(1, Number.isFinite(worldHeight) ? worldHeight : 1);
    this.cellSize = Math.max(1, Number.isFinite(cellSize) ? cellSize : 1);
    this.cols = Math.max(1, Math.ceil(this.worldWidth / this.cellSize));
    this.rows = Math.max(1, Math.ceil(this.worldHeight / this.cellSize));
    const totalCells = this.cols * this.rows;
    this.cellHead = new Int32Array(totalCells);
    this.cellHead.fill(-1);
    this.dirtyCells = new Int32Array(totalCells);
    this.nextIdx = new Int32Array(512);
    this.nextIdx.fill(-1);
    this.visitedStamp = new Uint32Array(512);
    this.insertedStamp = new Uint32Array(512);
  }

  clear(): void {
    const heads = this.cellHead;
    const dirty = this.dirtyCells;
    const count = this.dirtyCount;
    for (let i = 0; i < count; i++) {
      heads[dirty[i]] = -1;
    }
    this.dirtyCount = 0;
    this.insertEpoch++;
    if (this.insertEpoch >= 0xfffffff0) {
      this.insertedStamp.fill(0);
      this.insertEpoch = 1;
    }
  }

  ensureCapacity(entityCount: number): void {
    if (
      entityCount <= this.visitedStamp.length &&
      entityCount <= this.insertedStamp.length &&
      entityCount <= this.nextIdx.length
    ) {
      return;
    }
    let nextSize = Math.max(512, this.visitedStamp.length);
    while (nextSize < entityCount) nextSize *= 2;
    const prevStamp = this.visitedStamp;
    this.visitedStamp = new Uint32Array(nextSize);
    this.visitedStamp.set(prevStamp);
    const prevInserted = this.insertedStamp;
    this.insertedStamp = new Uint32Array(nextSize);
    this.insertedStamp.set(prevInserted);
    const prevNext = this.nextIdx;
    this.nextIdx = new Int32Array(nextSize);
    this.nextIdx.fill(-1);
    this.nextIdx.set(prevNext);
  }

  insert(index: number, x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isInteger(index) || index < 0) return;
    if (index >= this.nextIdx.length) {
      this.ensureCapacity(index + 1);
    }
    if (this.insertedStamp[index] === this.insertEpoch) return;
    this.insertedStamp[index] = this.insertEpoch;
    let cx = Math.floor(x / this.cellSize);
    let cy = Math.floor(y / this.cellSize);
    if (cx < 0) cx = 0;
    else if (cx >= this.cols) cx = this.cols - 1;
    if (cy < 0) cy = 0;
    else if (cy >= this.rows) cy = this.rows - 1;
    const cellIdx = cy * this.cols + cx;
    const prevHead = this.cellHead[cellIdx];
    if (prevHead === -1) {
      this.dirtyCells[this.dirtyCount++] = cellIdx;
    }
    this.nextIdx[index] = prevHead;
    this.cellHead[cellIdx] = index;
  }

  private resolveAxisIntervals(
    minCoord: number,
    maxCoord: number,
    span: number,
    cellCount: number,
    outSlot: number,
  ): void {
    const out = this.axisIntervalScratch;
    if (maxCoord - minCoord >= span - 1e-9) {
      out[outSlot] = 0;
      out[outSlot + 1] = cellCount - 1;
      out[outSlot + 2] = 0;
      out[outSlot + 3] = -1;
      return;
    }
    const lo = wrapPositive(minCoord, span);
    const hi = wrapPositive(maxCoord, span);
    if (lo === hi && maxCoord > minCoord) {
      out[outSlot] = 0;
      out[outSlot + 1] = cellCount - 1;
      out[outSlot + 2] = 0;
      out[outSlot + 3] = -1;
      return;
    }
    const cLo = Math.min(cellCount - 1, Math.max(0, Math.floor(lo / this.cellSize)));
    const cHi = Math.min(cellCount - 1, Math.max(0, Math.floor(hi / this.cellSize)));
    if (lo <= hi) {
      out[outSlot] = cLo;
      out[outSlot + 1] = cHi;
      out[outSlot + 2] = 0;
      out[outSlot + 3] = -1;
    } else {
      out[outSlot] = cLo;
      out[outSlot + 1] = cellCount - 1;
      out[outSlot + 2] = 0;
      out[outSlot + 3] = Math.min(cLo - 1, cHi);
    }
  }

  private collectIntervals(outIndices: number[]): number {
    this.stampId++;
    if (this.stampId >= 0xfffffff0) {
      this.visitedStamp.fill(0);
      this.stampId = 1;
    }
    const stamp = this.stampId;
    const iv = this.axisIntervalScratch;
    const xStart1 = iv[0];
    const xEnd1 = iv[1];
    const xStart2 = iv[2];
    const xEnd2 = iv[3];
    const yStart1 = iv[4];
    const yEnd1 = iv[5];
    const yStart2 = iv[6];
    const yEnd2 = iv[7];

    for (let cy = yStart1; cy <= yEnd1; cy++) {
      this.visitRow(cy, xStart1, xEnd1, stamp, outIndices);
      if (xStart2 <= xEnd2) this.visitRow(cy, xStart2, xEnd2, stamp, outIndices);
    }
    for (let cy = yStart2; cy <= yEnd2; cy++) {
      this.visitRow(cy, xStart1, xEnd1, stamp, outIndices);
      if (xStart2 <= xEnd2) this.visitRow(cy, xStart2, xEnd2, stamp, outIndices);
    }

    return outIndices.length;
  }

  queryRadius(
    x: number,
    y: number,
    radius: number,
    outIndices: number[],
    _boundary: BoundaryMode = 'toroidal',
  ): number {
    outIndices.length = 0;
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(radius) ||
      radius <= 0
    ) {
      return 0;
    }

    const minX = x - radius;
    const maxX = x + radius;
    const minY = y - radius;
    const maxY = y + radius;
    if (minX >= 0 && maxX < this.worldWidth && minY >= 0 && maxY < this.worldHeight) {
      const cs = this.cellSize;
      const cols = this.cols;
      const cxStart = Math.floor(minX / cs);
      const cxEndRaw = Math.floor(maxX / cs);
      const cxEnd = cxEndRaw < cols ? cxEndRaw : cols - 1;
      const cyStart = Math.floor(minY / cs);
      const cyEndRaw = Math.floor(maxY / cs);
      const cyEnd = cyEndRaw < this.rows ? cyEndRaw : this.rows - 1;
      const heads = this.cellHead;
      const next = this.nextIdx;
      for (let cy = cyStart; cy <= cyEnd; cy++) {
        const rowOffset = cy * cols;
        for (let cx = cxStart; cx <= cxEnd; cx++) {
          let idx = heads[rowOffset + cx];
          while (idx !== -1) {
            outIndices.push(idx);
            idx = next[idx];
          }
        }
      }
      return outIndices.length;
    }

    this.resolveAxisIntervals(minX, maxX, this.worldWidth, this.cols, 0);
    this.resolveAxisIntervals(minY, maxY, this.worldHeight, this.rows, 4);
    return this.collectIntervals(outIndices);
  }

  queryRect(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    outIndices: number[],
    _boundary: BoundaryMode = 'toroidal',
  ): number {
    outIndices.length = 0;
    if (
      !Number.isFinite(minX) ||
      !Number.isFinite(minY) ||
      !Number.isFinite(maxX) ||
      !Number.isFinite(maxY) ||
      maxX < minX ||
      maxY < minY
    ) {
      return 0;
    }

    this.resolveAxisIntervals(minX, maxX, this.worldWidth, this.cols, 0);
    this.resolveAxisIntervals(minY, maxY, this.worldHeight, this.rows, 4);
    return this.collectIntervals(outIndices);
  }

  private visitRow(
    wy: number,
    cxStart: number,
    cxEnd: number,
    stamp: number,
    outIndices: number[],
  ): void {
    const rowOffset = wy * this.cols;
    const heads = this.cellHead;
    const next = this.nextIdx;
    const visited = this.visitedStamp;
    for (let cx = cxStart; cx <= cxEnd; cx++) {
      let idx = heads[rowOffset + cx];
      while (idx !== -1) {
        if (visited[idx] !== stamp) {
          visited[idx] = stamp;
          outIndices.push(idx);
        }
        idx = next[idx];
      }
    }
  }
}
