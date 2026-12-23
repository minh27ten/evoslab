import type { VisibleWorldBounds } from './ViewportController.ts';

export function isWorldVisible(
  bounds: VisibleWorldBounds,
  wx: number,
  wy: number,
  r: number,
): boolean {
  return (
    wx + r >= bounds.minX &&
    wx - r <= bounds.maxX &&
    wy + r >= bounds.minY &&
    wy - r <= bounds.maxY
  );
}

export function toroidalAxisShift(
  coord: number,
  margin: number,
  worldSpan: number,
  isToroidal: boolean,
): number {
  if (!isToroidal || worldSpan <= 0) return 0;
  return coord < margin ? worldSpan : coord > worldSpan - margin ? -worldSpan : 0;
}
