export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

export function finiteOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function clampFinite(v: unknown, min: number, max: number, fallback: number): number {
  const num = finiteOr(v, fallback);
  return Math.min(max, Math.max(min, num));
}

export function wrapPositive(v: number, limit: number): number {
  if (!Number.isFinite(v) || !Number.isFinite(limit) || limit <= 0) return 0;
  const m = v % limit;
  const r = m < 0 ? m + limit : m;
  return r >= limit || r === 0 ? 0 : r;
}

export function wrapHue(hue: number): number {
  return wrapPositive(hue, 360);
}

export function normalizeAngle(rad: number): number {
  if (!Number.isFinite(rad)) return 0;
  let a = rad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function circularHueDistance(hueA: number, hueB: number): number {
  if (!Number.isFinite(hueA) || !Number.isFinite(hueB)) return 0;
  const a = wrapHue(hueA);
  const b = wrapHue(hueB);
  const d = Math.abs(a - b);
  return d > 180 ? 360 - d : d;
}

export const DANGEROUS_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

export const IS_LITTLE_ENDIAN = (() => {
  const buf = new ArrayBuffer(4);
  new Uint32Array(buf)[0] = 0x0a0b0c0d;
  return new Uint8Array(buf)[0] === 0x0d;
})();

/** Deterministic 32-bit FNV-1a string hash. */
export function hashString32(text: string): number {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}
