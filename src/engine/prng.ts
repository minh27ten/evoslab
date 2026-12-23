export interface RngState {
  state: number;
  spare: number | null;
}

/**
 * Derives an independent deterministic 32-bit unsigned sub-seed from a master
 * seed and domain salt (e.g. 'terrain', 'init-genomes', 'init-objects', 'sim-step')
 * so tuning or changing one subsystem never perturbs another's PRNG stream.
 */
export function deriveSubSeed(masterSeed: number, salt: string): number {
  let h = ((Number.isFinite(masterSeed) ? masterSeed : 42) >>> 0) ^ 0x811c9dc5;
  h = Math.imul(h, 0x01000193);
  for (let i = 0; i < salt.length; i++) {
    h ^= salt.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  return h || 1;
}

/**
 * Deterministic 32-bit Mulberry32 PRNG for reproducible simulation runs and snapshots.
 */
export class SeededRNG {
  private state: number;
  private spare: number | null = null;

  constructor(seed = 42) {
    this.state = (seed >>> 0) || 1;
  }

  /** Returns a uniform float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Returns a uniform float in [min, max). */
  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  /** Returns a uniform integer in [minInclusive, maxExclusive). */
  int(minInclusive: number, maxExclusive: number): number {
    return Math.floor(this.range(minInclusive, maxExclusive));
  }

  /** Returns a Gaussian sample using Box-Muller transform. */
  gaussian(mean = 0, stdDev = 1): number {
    if (this.spare !== null) {
      const value = this.spare;
      this.spare = null;
      return mean + value * stdDev;
    }

    let u = 0;
    let v = 0;
    while (u <= 1e-12) u = this.next();
    v = this.next();

    const mag = Math.sqrt(-2.0 * Math.log(u));
    const z0 = mag * Math.cos(2.0 * Math.PI * v);
    const z1 = mag * Math.sin(2.0 * Math.PI * v);
    this.spare = z1;
    return mean + z0 * stdDev;
  }

  getState(): RngState {
    return { state: this.state, spare: this.spare };
  }

  setState(saved: RngState): void {
    this.state = Number.isFinite(saved.state) ? saved.state >>> 0 : 1;
    this.spare =
      typeof saved.spare === 'number' && Number.isFinite(saved.spare) ? saved.spare : null;
  }
}
