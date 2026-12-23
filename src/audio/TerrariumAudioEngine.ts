import {
  MASTER_LIMITER_CONFIG,
  computeAmbientTargets,
  hueToPentatonicHz,
  type BioEventRateScale,
} from './audioMath.ts';
import {
  mergeAudioSettings,
  type AmbientFrameState,
  type AudioSettings,
  type AudioUnlockState,
  type BioAudioEvent,
  type BioAudioEventKind,
  type UiAudioCueKind,
} from './types.ts';

const MAX_ACTIVE_VOICES = 8;
const FADE_IN_SLOW_SEC = 1.2;
const FADE_IN_FAST_SEC = 0.35;
const FADE_OUT_HIDDEN_SEC = 0.18;
const SUSPEND_HIDDEN_DELAY_MS = 210;
const FADE_OUT_MUTE_SEC = 0.12;
const SUSPEND_MUTE_DELAY_MS = 150;
const CRACKLE_COOLDOWN_MS = 220;
const AMBIENT_TC_SEC = 0.45;
const DRONE_TC_SEC = 0.65;

const BIO_COOLDOWNS_MS: Readonly<Record<BioAudioEventKind, number>> = {
  birth: 260,
  predation: 180,
  kill: 280,
  signal: 240,
  symbiosis: 340,
  object_push: 190,
  disease_death: 420,
};

interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): void;
  linearRampToValueAtTime(value: number, endTime: number): void;
  exponentialRampToValueAtTime(value: number, endTime: number): void;
  setTargetAtTime(target: number, startTime: number, timeConstant: number): void;
  cancelScheduledValues(cancelTime: number): void;
}

interface AudioNodeLike {
  connect(destination: AudioNodeLike): AudioNodeLike;
  disconnect(): void;
}

interface GainNodeLike extends AudioNodeLike {
  gain: AudioParamLike;
}

interface DynamicsCompressorNodeLike extends AudioNodeLike {
  threshold: AudioParamLike;
  knee: AudioParamLike;
  ratio: AudioParamLike;
  attack: AudioParamLike;
  release: AudioParamLike;
}

interface BiquadFilterNodeLike extends AudioNodeLike {
  type: BiquadFilterType;
  frequency: AudioParamLike;
  Q: AudioParamLike;
}

interface OscillatorNodeLike extends AudioNodeLike {
  type: OscillatorType;
  frequency: AudioParamLike;
  onended: (() => void) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

interface AudioBufferLike {
  length: number;
  numberOfChannels: number;
  sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

interface AudioBufferSourceNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  loop: boolean;
  onended: (() => void) | null;
  start(when?: number, offset?: number, duration?: number): void;
  stop(when?: number): void;
}

interface StereoPannerNodeLike extends AudioNodeLike {
  pan: AudioParamLike;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly state: AudioContextState;
  readonly destination: AudioNodeLike;
  createGain(): GainNodeLike;
  createDynamicsCompressor(): DynamicsCompressorNodeLike;
  createBiquadFilter(): BiquadFilterNodeLike;
  createOscillator(): OscillatorNodeLike;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  createStereoPanner?: () => StereoPannerNodeLike;
  resume(): Promise<void>;
  suspend(): Promise<void>;
  close(): Promise<void>;
}

export type AudioContextCtorLike = new () => AudioContextLike;

export interface TerrariumAudioEngineOptions {
  AudioContextCtor?: AudioContextCtorLike | null;
  onStateChange?: (state: AudioUnlockState) => void;
  setTimeoutFn?: (fn: () => void, ms: number) => unknown;
  clearTimeoutFn?: (id: unknown) => void;
  initialSettings?: Partial<AudioSettings>;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function safeParamSet(param: AudioParamLike, value: number, time: number): void {
  const safeVal = Number.isFinite(value) ? value : 0;
  const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
  param.setValueAtTime(safeVal, safeTime);
}

function safeParamTarget(param: AudioParamLike, target: number, time: number, tc: number): void {
  const safeTarget = Number.isFinite(target) ? target : 0;
  const safeTime = Number.isFinite(time) ? Math.max(0, time) : 0;
  const safeTc = Number.isFinite(tc) && tc > 0.001 ? tc : 0.05;
  param.setTargetAtTime(safeTarget, safeTime, safeTc);
}

function safeCancelAndLinearRamp(
  param: AudioParamLike,
  fromValue: number,
  toValue: number,
  now: number,
  durationSec: number,
): void {
  const safeNow = Number.isFinite(now) ? Math.max(0, now) : 0;
  const safeFrom = clamp(fromValue, 0, 1);
  const safeTo = clamp(toValue, 0, 1);
  const safeDur = Math.max(0.01, Number.isFinite(durationSec) ? durationSec : 0.1);
  param.cancelScheduledValues(safeNow);
  param.setValueAtTime(safeFrom, safeNow);
  param.linearRampToValueAtTime(safeTo, safeNow + safeDur);
}

function resolveDefaultAudioContextCtor(): AudioContextCtorLike | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & {
    AudioContext?: AudioContextCtorLike;
    webkitAudioContext?: AudioContextCtorLike;
  };
  const ctor = win.AudioContext ?? win.webkitAudioContext;
  return typeof ctor === 'function' ? ctor : null;
}

export function bakeNoiseBuffer(
  ctx: AudioContextLike,
  durationSec: number,
  mode: 'brown' | 'pink',
  seedStart: number,
): AudioBufferLike {
  const sampleRate = Math.max(8000, Number.isFinite(ctx.sampleRate) ? Math.floor(ctx.sampleRate) : 44100);
  const length = Math.max(256, Math.floor(sampleRate * durationSec));
  const fadeLen = Math.min(Math.floor(length * 0.25), Math.floor(sampleRate * 0.25));
  const totalLen = length + fadeLen;
  const buffer = ctx.createBuffer(2, length, sampleRate);
  let seed = seedStart >>> 0;
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  for (let ch = 0; ch < 2; ch++) {
    const raw = new Float32Array(totalLen);
    if (mode === 'brown') {
      let y = 0;
      let dc = 0;
      for (let i = 0; i < totalLen; i++) {
        const white = nextRand();
        y = 0.985 * y + white * 0.045;
        dc = 0.995 * dc + 0.005 * y;
        const v = (y - dc) * 1.4;
        raw[i] = (v / (1 + Math.abs(v))) * 0.65;
      }
    } else {
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let b3 = 0;
      let b4 = 0;
      let b5 = 0;
      let b6 = 0;
      for (let i = 0; i < totalLen; i++) {
        const white = nextRand();
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.095;
        b6 = white * 0.115926;
        const v = pink * 1.1;
        raw[i] = (v / (1 + Math.abs(v))) * 0.65;
      }
    }

    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      data[i] = raw[i];
    }
    // Equal-power circular crossfade eliminates periodic loop-seam clicks while keeping RMS steady.
    for (let i = 0; i < fadeLen; i++) {
      const t = i / Math.max(1, fadeLen);
      const wHead = Math.sin(t * Math.PI * 0.5);
      const wTail = Math.cos(t * Math.PI * 0.5);
      data[i] = raw[i] * wHead + raw[length + i] * wTail;
    }
  }
  return buffer;
}

function disconnectSafe(node: AudioNodeLike | null | undefined): void {
  if (!node) return;
  try {
    node.disconnect();
  } catch {
    // Ignore disconnect errors during teardown
  }
}

function stopSafe(src: { stop: (when?: number) => void } | null | undefined, when?: number): void {
  if (!src) return;
  try {
    src.stop(when);
  } catch {
    // Ignore already-stopped nodes
  }
}

export class TerrariumAudioEngine {
  private readonly ctor: AudioContextCtorLike | null;
  private readonly onStateChange?: (state: AudioUnlockState) => void;
  private readonly scheduleTimeout: (fn: () => void, ms: number) => unknown;
  private readonly cancelTimeout: (id: unknown) => void;

  private settings: AudioSettings;
  private unlockState: AudioUnlockState = 'locked';
  private pageHidden = false;
  private disposed = false;

  private ctx: AudioContextLike | null = null;
  private ambientBus: GainNodeLike | null = null;
  private bioBus: GainNodeLike | null = null;
  private uiBus: GainNodeLike | null = null;
  private masterGain: GainNodeLike | null = null;
  private masterLimiter: DynamicsCompressorNodeLike | null = null;

  private ambientWarmFilter: BiquadFilterNodeLike | null = null;
  private pinkNoiseBuffer: AudioBufferLike | null = null;

  private windSource: AudioBufferSourceNodeLike | null = null;
  private windFilter: BiquadFilterNodeLike | null = null;
  private windGain: GainNodeLike | null = null;

  private waterSource: AudioBufferSourceNodeLike | null = null;
  private waterFilter: BiquadFilterNodeLike | null = null;
  private waterGain: GainNodeLike | null = null;

  private droneOscA: OscillatorNodeLike | null = null;
  private droneOscB: OscillatorNodeLike | null = null;
  private droneMixA: GainNodeLike | null = null;
  private droneMixB: GainNodeLike | null = null;
  private droneFilter: BiquadFilterNodeLike | null = null;
  private droneGain: GainNodeLike | null = null;

  private fireSource: AudioBufferSourceNodeLike | null = null;
  private fireFilter: BiquadFilterNodeLike | null = null;
  private fireRumbleGain: GainNodeLike | null = null;

  private toxicSource: AudioBufferSourceNodeLike | null = null;
  private toxicFilter: BiquadFilterNodeLike | null = null;
  private toxicGain: GainNodeLike | null = null;

  private suspendTimer: unknown = null;
  private currentMasterTarget = 0;
  private fadeInEndTime = 0;
  private activeVoices = 0;
  private readonly ambientTargetsScratch = {
    windGain: 0,
    windFreqHz: 200,
    waterGain: 0,
    waterFreqHz: 260,
    droneGain: 0,
    droneRootHz: 110,
    droneFifthHz: 164.81,
    droneFilterHz: 200,
    fireRumbleGain: 0,
    fireCrackleProb: 0,
    toxicGain: 0,
  };
  private crackleSeq = 1337;
  private lastCrackleMs = -1e9;
  private lastBrushMs = -1e9;
  private lastClickMs = -1e9;
  private readonly lastBioMs: Record<BioAudioEventKind, number> = {
    birth: -1e9,
    predation: -1e9,
    kill: -1e9,
    signal: -1e9,
    symbiosis: -1e9,
    object_push: -1e9,
    disease_death: -1e9,
  };
  private readonly voiceTimers = new Set<unknown>();

  constructor(options: TerrariumAudioEngineOptions = {}) {
    this.ctor =
      options.AudioContextCtor !== undefined
        ? options.AudioContextCtor
        : resolveDefaultAudioContextCtor();
    this.onStateChange = options.onStateChange;
    this.scheduleTimeout =
      options.setTimeoutFn ??
      ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
    this.cancelTimeout =
      options.clearTimeoutFn ??
      ((id: unknown) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>));
    this.settings = mergeAudioSettings(options.initialSettings);
    if (!this.ctor) {
      this.unlockState = 'unavailable';
    }
  }

  getUnlockState(): AudioUnlockState {
    return this.unlockState;
  }

  getSettings(): AudioSettings {
    return { ...this.settings };
  }

  isAudible(): boolean {
    return (
      !this.disposed &&
      !this.pageHidden &&
      !this.settings.muted &&
      this.unlockState === 'running' &&
      this.ctx !== null
    );
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  private setUnlockState(next: AudioUnlockState): void {
    if (this.unlockState === next) return;
    this.unlockState = next;
    this.onStateChange?.(next);
  }

  private clearSuspendTimer(): void {
    if (this.suspendTimer !== null) {
      this.cancelTimeout(this.suspendTimer);
      this.suspendTimer = null;
    }
  }

  private buildGraph(): boolean {
    if (this.ctx) return true;
    if (!this.ctor || this.disposed) {
      this.setUnlockState('unavailable');
      return false;
    }
    let createdCtx: AudioContextLike | null = null;
    const startedSources: Array<{ stop: (when?: number) => void }> = [];
    try {
      const ctx = new this.ctor();
      createdCtx = ctx;
      const now = ctx.currentTime;

      const ambientBus = ctx.createGain();
      const bioBus = ctx.createGain();
      const uiBus = ctx.createGain();
      const masterGain = ctx.createGain();
      const masterLimiter = ctx.createDynamicsCompressor();

      // Master soft limiter prevents clipping during dense ecological event bursts.
      safeParamSet(masterLimiter.threshold, MASTER_LIMITER_CONFIG.threshold, now);
      safeParamSet(masterLimiter.knee, MASTER_LIMITER_CONFIG.knee, now);
      safeParamSet(masterLimiter.ratio, MASTER_LIMITER_CONFIG.ratio, now);
      safeParamSet(masterLimiter.attack, MASTER_LIMITER_CONFIG.attack, now);
      safeParamSet(masterLimiter.release, MASTER_LIMITER_CONFIG.release, now);

      safeParamSet(ambientBus.gain, this.settings.ambientVolume, now);
      safeParamSet(bioBus.gain, this.settings.bioVolume, now);
      safeParamSet(uiBus.gain, this.settings.uiVolume, now);
      safeParamSet(masterGain.gain, 0, now);

      ambientBus.connect(masterGain);
      bioBus.connect(masterGain);
      uiBus.connect(masterGain);
      masterGain.connect(masterLimiter);
      masterLimiter.connect(ctx.destination);

      const ambientWarmFilter = ctx.createBiquadFilter();
      ambientWarmFilter.type = 'lowpass';
      safeParamSet(ambientWarmFilter.frequency, 650, now);
      safeParamSet(ambientWarmFilter.Q, 0.5, now);
      ambientWarmFilter.connect(ambientBus);

      const brownNoise = bakeNoiseBuffer(ctx, 4.0, 'brown', 0x51a7b3);
      const pinkNoise = bakeNoiseBuffer(ctx, 2.0, 'pink', 0x9c2d17);

      const windSource = ctx.createBufferSource();
      windSource.buffer = brownNoise;
      windSource.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass';
      safeParamSet(windFilter.frequency, 210, now);
      safeParamSet(windFilter.Q, 0.55, now);
      const windGain = ctx.createGain();
      safeParamSet(windGain.gain, 0, now);
      windSource.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(ambientWarmFilter);
      windSource.start(now, 0.0);
      startedSources.push(windSource);

      const waterSource = ctx.createBufferSource();
      waterSource.buffer = brownNoise;
      waterSource.loop = true;
      const waterFilter = ctx.createBiquadFilter();
      waterFilter.type = 'lowpass';
      safeParamSet(waterFilter.frequency, 280, now);
      safeParamSet(waterFilter.Q, 0.65, now);
      const waterGain = ctx.createGain();
      safeParamSet(waterGain.gain, 0, now);
      waterSource.connect(waterFilter);
      waterFilter.connect(waterGain);
      waterGain.connect(ambientWarmFilter);
      waterSource.start(now, 1.37);
      startedSources.push(waterSource);

      const droneOscA = ctx.createOscillator();
      droneOscA.type = 'sine';
      safeParamSet(droneOscA.frequency, 130.81, now);
      const droneMixA = ctx.createGain();
      safeParamSet(droneMixA.gain, 0.42, now);

      const droneOscB = ctx.createOscillator();
      droneOscB.type = 'sine';
      safeParamSet(droneOscB.frequency, 196.0, now);
      const droneMixB = ctx.createGain();
      safeParamSet(droneMixB.gain, 0.16, now);

      const droneFilter = ctx.createBiquadFilter();
      droneFilter.type = 'lowpass';
      safeParamSet(droneFilter.frequency, 240, now);
      safeParamSet(droneFilter.Q, 0.5, now);
      const droneGain = ctx.createGain();
      safeParamSet(droneGain.gain, 0, now);

      droneOscA.connect(droneMixA);
      droneMixA.connect(droneFilter);
      droneOscB.connect(droneMixB);
      droneMixB.connect(droneFilter);
      droneFilter.connect(droneGain);
      droneGain.connect(ambientWarmFilter);
      droneOscA.start(now);
      startedSources.push(droneOscA);
      droneOscB.start(now);
      startedSources.push(droneOscB);

      const fireSource = ctx.createBufferSource();
      fireSource.buffer = brownNoise;
      fireSource.loop = true;
      const fireFilter = ctx.createBiquadFilter();
      fireFilter.type = 'lowpass';
      safeParamSet(fireFilter.frequency, 140, now);
      safeParamSet(fireFilter.Q, 0.55, now);
      const fireRumbleGain = ctx.createGain();
      safeParamSet(fireRumbleGain.gain, 0, now);
      fireSource.connect(fireFilter);
      fireFilter.connect(fireRumbleGain);
      fireRumbleGain.connect(ambientWarmFilter);
      fireSource.start(now, 2.51);
      startedSources.push(fireSource);

      const toxicSource = ctx.createBufferSource();
      toxicSource.buffer = brownNoise;
      toxicSource.loop = true;
      const toxicFilter = ctx.createBiquadFilter();
      toxicFilter.type = 'lowpass';
      safeParamSet(toxicFilter.frequency, 155, now);
      safeParamSet(toxicFilter.Q, 0.60, now);
      const toxicGain = ctx.createGain();
      safeParamSet(toxicGain.gain, 0, now);
      toxicSource.connect(toxicFilter);
      toxicFilter.connect(toxicGain);
      toxicGain.connect(ambientWarmFilter);
      toxicSource.start(now, 3.19);
      startedSources.push(toxicSource);

      this.ctx = ctx;
      this.ambientBus = ambientBus;
      this.ambientWarmFilter = ambientWarmFilter;
      this.bioBus = bioBus;
      this.uiBus = uiBus;
      this.masterGain = masterGain;
      this.masterLimiter = masterLimiter;
      this.pinkNoiseBuffer = pinkNoise;
      this.windSource = windSource;
      this.windFilter = windFilter;
      this.windGain = windGain;
      this.waterSource = waterSource;
      this.waterFilter = waterFilter;
      this.waterGain = waterGain;
      this.droneOscA = droneOscA;
      this.droneOscB = droneOscB;
      this.droneMixA = droneMixA;
      this.droneMixB = droneMixB;
      this.droneFilter = droneFilter;
      this.droneGain = droneGain;
      this.fireSource = fireSource;
      this.fireFilter = fireFilter;
      this.fireRumbleGain = fireRumbleGain;
      this.toxicSource = toxicSource;
      this.toxicFilter = toxicFilter;
      this.toxicGain = toxicGain;
      this.currentMasterTarget = 0;
      return true;
    } catch {
      for (const s of startedSources) {
        stopSafe(s);
      }
      if (createdCtx) {
        try {
          const p = createdCtx.close();
          if (p && typeof p.catch === 'function') {
            p.catch(() => {});
          }
        } catch {
          // Ignore close errors during failed audio init
        }
      }
      this.ctx = null;
      this.setUnlockState('unavailable');
      return false;
    }
  }

  private resumeAndFadeIn(durationSec: number): void {
    const ctx = this.ctx;
    const masterGain = this.masterGain;
    if (!ctx || !masterGain || this.disposed || this.pageHidden || this.settings.muted) {
      return;
    }
    this.clearSuspendTimer();
    const now = ctx.currentTime;
    const target = clamp(this.settings.masterVolume, 0, 1);
    safeCancelAndLinearRamp(masterGain.gain, 0, target, now, durationSec);
    this.fadeInEndTime = now + durationSec;
    this.currentMasterTarget = target;
    this.setUnlockState('running');
    try {
      const p = ctx.resume();
      if (p && typeof p.then === 'function') {
        p.then(
          () => {
            if (!this.disposed && this.ctx && this.ctx.state !== 'running') {
              this.setUnlockState('suspended');
            }
          },
          () => {
            if (!this.disposed && this.ctx?.state !== 'running') {
              this.setUnlockState('suspended');
            }
          },
        );
      } else if (p && typeof p.catch === 'function') {
        p.catch(() => {
          if (!this.disposed && this.ctx?.state !== 'running') {
            this.setUnlockState('suspended');
          }
        });
      }
    } catch {
      this.setUnlockState('suspended');
    }
  }

  private fadeOutAndScheduleSuspend(
    fadeSec: number,
    delayMs: number,
    shouldSuspend: () => boolean,
  ): void {
    const ctx = this.ctx;
    const masterGain = this.masterGain;
    if (!ctx || !masterGain || this.disposed) return;
    this.clearSuspendTimer();
    const now = ctx.currentTime;
    const fromVal = clamp(this.currentMasterTarget, 0, 1);
    masterGain.gain.cancelScheduledValues(now);
    safeParamSet(masterGain.gain, fromVal, now);
    masterGain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
    safeParamSet(masterGain.gain, 0, now + fadeSec + 0.01);
    this.currentMasterTarget = 0;

    this.suspendTimer = this.scheduleTimeout(() => {
      this.suspendTimer = null;
      if (this.disposed || !this.ctx || !shouldSuspend()) return;
      try {
        const p = this.ctx.suspend();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {});
        }
      } catch {
        // Ignore suspend errors on closed/restricted contexts
      }
      this.setUnlockState('suspended');
    }, delayMs);
  }

  unlock(fadeInSlow = true): boolean {
    if (this.disposed || this.settings.muted || this.unlockState === 'unavailable') {
      return false;
    }
    if (!this.buildGraph()) {
      return false;
    }
    if (this.pageHidden) {
      this.setUnlockState('suspended');
      return false;
    }
    this.resumeAndFadeIn(fadeInSlow ? FADE_IN_SLOW_SEC : FADE_IN_FAST_SEC);
    return true;
  }

  setSettings(nextRaw: AudioSettings): void {
    const prev = this.settings;
    const prevMuted = prev.muted;
    const next = mergeAudioSettings(nextRaw);
    this.settings = next;

    if (!this.ctx || this.disposed) {
      return;
    }

    const now = this.ctx.currentTime;
    if (this.ambientBus) {
      safeParamTarget(this.ambientBus.gain, next.ambientVolume, now, 0.10);
    }
    if (this.bioBus) {
      safeParamTarget(this.bioBus.gain, next.bioVolume, now, 0.10);
    }
    if (this.uiBus) {
      safeParamTarget(this.uiBus.gain, next.uiVolume, now, 0.10);
    }

    if (!prevMuted && next.muted) {
      this.fadeOutAndScheduleSuspend(
        FADE_OUT_MUTE_SEC,
        SUSPEND_MUTE_DELAY_MS,
        () => this.settings.muted,
      );
      return;
    }

    if (prevMuted && !next.muted) {
      if (!this.pageHidden) {
        this.resumeAndFadeIn(FADE_IN_FAST_SEC);
      }
      return;
    }

    if (!next.muted && !this.pageHidden && this.unlockState === 'running' && this.masterGain) {
      const target = clamp(next.masterVolume, 0, 1);
      if (next.masterVolume !== prev.masterVolume || now >= this.fadeInEndTime) {
        this.masterGain.gain.cancelScheduledValues(now);
        safeParamTarget(this.masterGain.gain, target, now, 0.04);
        this.fadeInEndTime = now;
        this.currentMasterTarget = target;
      }
    }
  }

  setPageHidden(hidden: boolean): void {
    if (this.pageHidden === hidden) return;
    this.pageHidden = hidden;

    if (!this.ctx || this.disposed) return;

    if (hidden) {
      this.fadeOutAndScheduleSuspend(
        FADE_OUT_HIDDEN_SEC,
        SUSPEND_HIDDEN_DELAY_MS,
        () => this.pageHidden,
      );
    } else {
      this.clearSuspendTimer();
      if (!this.settings.muted && this.unlockState !== 'locked' && this.unlockState !== 'unavailable') {
        this.resumeAndFadeIn(FADE_IN_FAST_SEC);
      }
    }
  }

  private registerVoice(durationSec: number, onCleanup: () => void): (() => void) | null {
    if (this.activeVoices >= MAX_ACTIVE_VOICES) {
      return null;
    }
    this.activeVoices += 1;
    let released = false;
    let timer: unknown = null;
    const release = () => {
      if (released) return;
      released = true;
      if (timer !== null) {
        this.cancelTimeout(timer);
        this.voiceTimers.delete(timer);
        timer = null;
      }
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      onCleanup();
    };
    timer = this.scheduleTimeout(release, Math.max(120, Math.ceil((durationSec + 0.12) * 1000)));
    this.voiceTimers.add(timer);
    return release;
  }

  private createOutputNode(ctx: AudioContextLike, pan: number, dest: AudioNodeLike): AudioNodeLike {
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      safeParamSet(panner.pan, clamp(pan, -0.85, 0.85), ctx.currentTime);
      panner.connect(dest);
      return panner;
    }
    const g = ctx.createGain();
    safeParamSet(g.gain, 1, ctx.currentTime);
    g.connect(dest);
    return g;
  }

  private triggerFireCrackle(intensity: number): void {
    const ctx = this.ctx;
    const targetNode = this.ambientWarmFilter ?? this.ambientBus;
    const buf = this.pinkNoiseBuffer;
    if (!ctx || !targetNode || !buf || this.disposed) return;

    this.crackleSeq = (Math.imul(this.crackleSeq, 1664525) + 1013904223) >>> 0;
    const r = this.crackleSeq / 0xffffffff;
    const dur = 0.030 + r * 0.025;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = false;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    safeParamSet(filter.frequency, 650 + r * 500, ctx.currentTime);
    safeParamSet(filter.Q, 1.4, ctx.currentTime);
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const peak = clamp(0.010 + intensity * 0.015, 0.008, 0.025);
    safeParamSet(gain.gain, 0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(targetNode);
    src.onended = () => {
      disconnectSafe(src);
      disconnectSafe(filter);
      disconnectSafe(gain);
    };
    const offset = r * 1.4;
    src.start(now, offset, dur);
  }

  updateAmbient(state: AmbientFrameState, nowMs: number): void {
    if (!this.isAudible() || !this.ctx) return;
    const now = this.ctx.currentTime;
    const targets = computeAmbientTargets(state, this.ambientTargetsScratch);

    if (this.windGain && this.windFilter) {
      safeParamTarget(this.windGain.gain, targets.windGain, now, AMBIENT_TC_SEC);
      safeParamTarget(this.windFilter.frequency, targets.windFreqHz, now, AMBIENT_TC_SEC);
    }
    if (this.waterGain && this.waterFilter) {
      safeParamTarget(this.waterGain.gain, targets.waterGain, now, AMBIENT_TC_SEC);
      safeParamTarget(this.waterFilter.frequency, targets.waterFreqHz, now, AMBIENT_TC_SEC);
    }
    if (this.droneGain && this.droneFilter && this.droneOscA && this.droneOscB) {
      safeParamTarget(this.droneGain.gain, targets.droneGain, now, DRONE_TC_SEC);
      safeParamTarget(this.droneFilter.frequency, targets.droneFilterHz, now, DRONE_TC_SEC);
      safeParamTarget(this.droneOscA.frequency, targets.droneRootHz, now, DRONE_TC_SEC);
      safeParamTarget(this.droneOscB.frequency, targets.droneFifthHz, now, DRONE_TC_SEC);
    }
    if (this.fireRumbleGain) {
      safeParamTarget(this.fireRumbleGain.gain, targets.fireRumbleGain, now, AMBIENT_TC_SEC);
    }
    if (this.toxicGain) {
      safeParamTarget(this.toxicGain.gain, targets.toxicGain, now, AMBIENT_TC_SEC);
    }

    if (
      targets.fireCrackleProb > 0.02 &&
      nowMs - this.lastCrackleMs >= CRACKLE_COOLDOWN_MS
    ) {
      this.crackleSeq = (Math.imul(this.crackleSeq, 1664525) + 1013904223) >>> 0;
      const roll = this.crackleSeq / 0xffffffff;
      if (roll < targets.fireCrackleProb) {
        this.lastCrackleMs = nowMs;
        this.triggerFireCrackle(state.fireIntensity > 0 ? state.fireIntensity : state.disturbanceIntensity);
      }
    }
  }

  triggerBioEvent(
    event: BioAudioEvent,
    pan: number,
    gain: number,
    rateScale: BioEventRateScale,
    nowMs: number,
  ): void {
    if (!this.isAudible() || !this.ctx || !this.bioBus) return;
    if (!rateScale.enabled || this.settings.bioVolume <= 0.001) return;

    const cooldown = BIO_COOLDOWNS_MS[event.kind] * rateScale.cooldownMult;
    if (nowMs - this.lastBioMs[event.kind] < cooldown) return;

    const finalGain = clamp(gain * rateScale.gainScale * clamp(event.intensity, 0.25, 1.3), 0, 0.65);
    if (finalGain < 0.015) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const pScale = clamp(rateScale.pitchScale, 0.6, 1.4);
    const out = this.createOutputNode(ctx, pan, this.bioBus);

    if (event.kind === 'birth') {
      const dur = 0.24;
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      const release = this.registerVoice(dur, () => {
        disconnectSafe(osc);
        disconnectSafe(env);
        disconnectSafe(out);
      });
      if (!release) {
        disconnectSafe(out);
        return;
      }
      this.lastBioMs.birth = nowMs;
      const f0 = hueToPentatonicHz(event.hue, 330) * pScale;
      osc.type = 'sine';
      safeParamSet(osc.frequency, f0 * 0.85, now);
      osc.frequency.exponentialRampToValueAtTime(f0 * 1.15, now + 0.09);
      safeParamSet(env.gain, 0.0001, now);
      env.gain.linearRampToValueAtTime(finalGain * 0.24, now + 0.02);
      env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(env);
      env.connect(out);
      osc.onended = release;
      osc.start(now);
      osc.stop(now + dur + 0.02);
      return;
    }

    if (event.kind === 'signal') {
      const dur = 0.28;
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      const release = this.registerVoice(dur, () => {
        disconnectSafe(osc);
        disconnectSafe(env);
        disconnectSafe(out);
      });
      if (!release) {
        disconnectSafe(out);
        return;
      }
      this.lastBioMs.signal = nowMs;
      const f0 = hueToPentatonicHz(event.hue, 440) * pScale;
      osc.type = 'sine';
      safeParamSet(osc.frequency, f0, now);
      osc.frequency.exponentialRampToValueAtTime(f0 * 1.04, now + dur);
      safeParamSet(env.gain, 0.0001, now);
      env.gain.linearRampToValueAtTime(finalGain * 0.16, now + 0.015);
      env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(env);
      env.connect(out);
      osc.onended = release;
      osc.start(now);
      osc.stop(now + dur + 0.02);
      return;
    }

    if (event.kind === 'symbiosis') {
      const dur = 0.36;
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      const env = ctx.createGain();
      const release = this.registerVoice(dur, () => {
        disconnectSafe(oscA);
        disconnectSafe(oscB);
        disconnectSafe(env);
        disconnectSafe(out);
      });
      if (!release) {
        disconnectSafe(out);
        return;
      }
      this.lastBioMs.symbiosis = nowMs;
      const f0 = hueToPentatonicHz(event.hue, 392) * pScale;
      oscA.type = 'sine';
      oscB.type = 'triangle';
      safeParamSet(oscA.frequency, f0, now);
      safeParamSet(oscB.frequency, f0 * 1.5, now);
      safeParamSet(env.gain, 0.0001, now);
      env.gain.linearRampToValueAtTime(finalGain * 0.14, now + 0.04);
      env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      oscA.connect(env);
      oscB.connect(env);
      env.connect(out);
      oscA.onended = release;
      oscA.start(now);
      oscB.start(now);
      oscA.stop(now + dur + 0.02);
      oscB.stop(now + dur + 0.02);
      return;
    }

    if (event.kind === 'predation' || event.kind === 'object_push') {
      const dur = event.kind === 'predation' ? 0.13 : 0.16;
      const buf = this.pinkNoiseBuffer;
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();
      if (buf) {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = false;
        const release = this.registerVoice(dur, () => {
          disconnectSafe(src);
          disconnectSafe(filter);
          disconnectSafe(env);
          disconnectSafe(out);
        });
        if (!release) {
          disconnectSafe(out);
          return;
        }
        this.lastBioMs[event.kind] = nowMs;
        filter.type = 'bandpass';
        safeParamSet(
          filter.frequency,
          (event.kind === 'predation' ? 320 : 190) * pScale,
          now,
        );
        safeParamSet(filter.Q, event.kind === 'predation' ? 2.1 : 1.6, now);
        safeParamSet(env.gain, 0.0001, now);
        env.gain.linearRampToValueAtTime(finalGain * (event.kind === 'predation' ? 0.30 : 0.22), now + 0.008);
        env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
        src.connect(filter);
        filter.connect(env);
        env.connect(out);
        src.onended = release;
        src.start(now, 0.1, dur);
        return;
      }
      disconnectSafe(out);
      return;
    }

    // kill or disease_death
    const dur = event.kind === 'kill' ? 0.26 : 0.38;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();
    const release = this.registerVoice(dur, () => {
      disconnectSafe(osc);
      disconnectSafe(filter);
      disconnectSafe(env);
      disconnectSafe(out);
    });
    if (!release) {
      disconnectSafe(out);
      return;
    }
    this.lastBioMs[event.kind] = nowMs;
    osc.type = 'triangle';
    filter.type = 'lowpass';
    safeParamSet(filter.frequency, event.kind === 'kill' ? 540 : 310, now);
    const startHz = (event.kind === 'kill' ? 190 : 145) * pScale;
    safeParamSet(osc.frequency, startHz, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(48, startHz * 0.48), now + dur);
    safeParamSet(env.gain, 0.0001, now);
    env.gain.linearRampToValueAtTime(finalGain * (event.kind === 'kill' ? 0.24 : 0.18), now + 0.015);
    env.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    osc.connect(filter);
    filter.connect(env);
    env.connect(out);
    osc.onended = release;
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  playUiCue(
    kind: UiAudioCueKind,
    nowMs = Date.now(),
    brushSubKind?: string,
    delaySec = 0,
  ): void {
    if (!this.isAudible() || !this.ctx || !this.uiBus) return;
    if (this.settings.uiVolume <= 0.001) return;

    if (kind === 'brush') {
      if (nowMs - this.lastBrushMs < 65) return;
      this.lastBrushMs = nowMs;
    } else if (kind === 'click') {
      if (nowMs - this.lastClickMs < 35) return;
      this.lastClickMs = nowMs;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime + Math.max(0, Number.isFinite(delaySec) ? delaySec : 0);
    const dest = this.uiBus;

    const tone = (
      type: OscillatorType,
      freqStart: number,
      freqEnd: number,
      dur: number,
      peak: number,
      delay = 0,
      filterHz = 2600,
    ) => {
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const env = ctx.createGain();
      osc.type = type;
      filter.type = 'lowpass';
      safeParamSet(filter.frequency, filterHz, now + delay);
      safeParamSet(osc.frequency, freqStart, now + delay);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + delay + dur);
      }
      safeParamSet(env.gain, 0.0001, now + delay);
      env.gain.linearRampToValueAtTime(peak, now + delay + 0.006);
      env.gain.exponentialRampToValueAtTime(0.0001, now + delay + dur);
      osc.connect(filter);
      filter.connect(env);
      env.connect(dest);
      osc.onended = () => {
        disconnectSafe(osc);
        disconnectSafe(filter);
        disconnectSafe(env);
      };
      osc.start(now + delay);
      osc.stop(now + delay + dur + 0.02);
    };

    switch (kind) {
      case 'click':
        tone('square', 680, 420, 0.036, 0.075, 0, 1900);
        break;
      case 'toggle_on':
        tone('triangle', 520, 780, 0.055, 0.11, 0, 2400);
        break;
      case 'toggle_off':
        tone('triangle', 620, 390, 0.055, 0.095, 0, 1900);
        break;
      case 'select':
        tone('square', 587.33, 880, 0.075, 0.085, 0, 2200);
        break;
      case 'deselect':
        tone('triangle', 480, 300, 0.065, 0.075, 0, 1700);
        break;
      case 'brush': {
        let fStart = 340;
        let fEnd = 380;
        if (brushSubKind === 'nutrients') {
          fStart = 320;
          fEnd = 390;
        } else if (brushSubKind === 'pheromones') {
          fStart = 420;
          fEnd = 500;
        } else if (brushSubKind === 'hazard') {
          fStart = 210;
          fEnd = 170;
        } else if (brushSubKind === 'clear') {
          fStart = 260;
          fEnd = 195;
        }
        tone('triangle', fStart, fEnd, 0.04, 0.045, 0, 1400);
        break;
      }
      case 'spawn':
        tone('triangle', 440, 660, 0.09, 0.10, 0, 2600);
        break;
      case 'save':
        tone('triangle', 523.25, 523.25, 0.07, 0.095, 0, 2400);
        tone('triangle', 783.99, 783.99, 0.11, 0.10, 0.06, 2800);
        break;
      case 'load':
        tone('triangle', 783.99, 783.99, 0.07, 0.09, 0, 2400);
        tone('triangle', 523.25, 523.25, 0.11, 0.095, 0.06, 2600);
        break;
      case 'meta_pass':
        tone('triangle', 523.25, 523.25, 0.08, 0.09, 0, 2600);
        tone('triangle', 659.25, 659.25, 0.08, 0.09, 0.07, 2800);
        tone('triangle', 1046.5, 1046.5, 0.15, 0.095, 0.14, 3200);
        break;
      case 'meta_fail':
        tone('square', 310, 165, 0.14, 0.075, 0, 1200);
        break;
      case 'dispatch':
        tone('sine', 659.25, 659.25, 0.07, 0.09, 0, 2800);
        tone('sine', 987.77, 987.77, 0.12, 0.085, 0.065, 3000);
        break;
      case 'tour_cut':
        tone('sine', 523.25, 587.33, 0.09, 0.065, 0, 2200);
        break;
      case 'glass_in':
        tone('sine', 440, 880, 0.16, 0.085, 0, 2400);
        break;
      case 'glass_out':
        tone('sine', 780, 390, 0.14, 0.08, 0, 2100);
        break;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearSuspendTimer();
    for (const id of this.voiceTimers) {
      this.cancelTimeout(id);
    }
    this.voiceTimers.clear();
    this.activeVoices = 0;

    stopSafe(this.windSource);
    stopSafe(this.waterSource);
    stopSafe(this.droneOscA);
    stopSafe(this.droneOscB);
    stopSafe(this.fireSource);
    stopSafe(this.toxicSource);

    disconnectSafe(this.windSource);
    disconnectSafe(this.windFilter);
    disconnectSafe(this.windGain);
    disconnectSafe(this.waterSource);
    disconnectSafe(this.waterFilter);
    disconnectSafe(this.waterGain);
    disconnectSafe(this.droneOscA);
    disconnectSafe(this.droneOscB);
    disconnectSafe(this.droneMixA);
    disconnectSafe(this.droneMixB);
    disconnectSafe(this.droneFilter);
    disconnectSafe(this.droneGain);
    disconnectSafe(this.fireSource);
    disconnectSafe(this.fireFilter);
    disconnectSafe(this.fireRumbleGain);
    disconnectSafe(this.toxicSource);
    disconnectSafe(this.toxicFilter);
    disconnectSafe(this.toxicGain);
    disconnectSafe(this.ambientWarmFilter);
    disconnectSafe(this.ambientBus);
    this.pinkNoiseBuffer = null;
    disconnectSafe(this.bioBus);
    disconnectSafe(this.uiBus);
    disconnectSafe(this.masterGain);
    disconnectSafe(this.masterLimiter);

    const ctx = this.ctx;
    this.ctx = null;
    if (ctx) {
      try {
        const p = ctx.close();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {});
        }
      } catch {
        // Ignore close errors during teardown
      }
    }
  }
}
