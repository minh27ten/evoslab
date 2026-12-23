import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MASTER_LIMITER_CONFIG,
  computeAmbientTargets,
  computeBioEventRateScale,
  computeStereoPanAndGain,
  hueToPentatonicHz,
} from './audioMath.ts';
import {
  TerrariumAudioEngine,
  bakeNoiseBuffer,
  type AudioContextLike,
} from './TerrariumAudioEngine.ts';
import {
  DEFAULT_AUDIO_SETTINGS,
  mergeAudioSettings,
  sanitizeAudioSettings,
  type AmbientFrameState,
} from './types.ts';

interface ParamCall {
  op: 'set' | 'linear' | 'exp' | 'target' | 'cancel';
  value?: number;
  time: number;
  tc?: number;
}

class MockAudioParam {
  value = 0;
  readonly calls: ParamCall[] = [];
  setValueAtTime(value: number, startTime: number): void {
    this.value = value;
    this.calls.push({ op: 'set', value, time: startTime });
  }
  linearRampToValueAtTime(value: number, endTime: number): void {
    this.value = value;
    this.calls.push({ op: 'linear', value, time: endTime });
  }
  exponentialRampToValueAtTime(value: number, endTime: number): void {
    assert.ok(value > 0, `exponentialRampToValueAtTime must receive > 0, got ${value}`);
    this.value = value;
    this.calls.push({ op: 'exp', value, time: endTime });
  }
  setTargetAtTime(target: number, startTime: number, tc: number): void {
    this.value = target;
    this.calls.push({ op: 'target', value: target, time: startTime, tc });
  }
  cancelScheduledValues(cancelTime: number): void {
    this.calls.push({ op: 'cancel', time: cancelTime });
  }
}

class MockNode {
  readonly connectedTo: MockNode[] = [];
  disconnected = false;
  connect(dest: MockNode): MockNode {
    this.connectedTo.push(dest);
    return dest;
  }
  disconnect(): void {
    this.disconnected = true;
  }
}

class MockGainNode extends MockNode {
  readonly gain = new MockAudioParam();
}

class MockCompressorNode extends MockNode {
  readonly threshold = new MockAudioParam();
  readonly knee = new MockAudioParam();
  readonly ratio = new MockAudioParam();
  readonly attack = new MockAudioParam();
  readonly release = new MockAudioParam();
}

class MockBiquadFilterNode extends MockNode {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new MockAudioParam();
  readonly Q = new MockAudioParam();
}

class MockOscillatorNode extends MockNode {
  type: OscillatorType = 'sine';
  readonly frequency = new MockAudioParam();
  onended: (() => void) | null = null;
  started = false;
  stopped = false;
  start(): void {
    this.started = true;
  }
  stop(): void {
    this.stopped = true;
  }
}

class MockBufferSourceNode extends MockNode {
  buffer: MockBuffer | null = null;
  loop = false;
  onended: (() => void) | null = null;
  started = false;
  stopped = false;
  startOffset: number | undefined = undefined;
  start(_when?: number, offset?: number): void {
    this.started = true;
    this.startOffset = offset;
  }
  stop(): void {
    this.stopped = true;
  }
}

class MockPannerNode extends MockNode {
  readonly pan = new MockAudioParam();
}

class MockBuffer {
  readonly length: number;
  readonly numberOfChannels: number;
  readonly sampleRate: number;
  private readonly channels: Float32Array[];
  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.numberOfChannels = numberOfChannels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(channel: number): Float32Array {
    return this.channels[channel];
  }
}

function createFakeTimers() {
  let nextId = 1;
  const timers = new Map<number, { fn: () => void; ms: number; cancelled: boolean }>();
  return {
    setTimeoutFn(fn: () => void, ms: number): number {
      const id = nextId++;
      timers.set(id, { fn, ms, cancelled: false });
      return id;
    },
    clearTimeoutFn(id: unknown): void {
      const entry = timers.get(id as number);
      if (entry) entry.cancelled = true;
    },
    flushAll(): void {
      const pending = Array.from(timers.values()).filter((t) => !t.cancelled);
      timers.clear();
      for (const t of pending) {
        if (!t.cancelled) t.fn();
      }
    },
    pendingCount(): number {
      let count = 0;
      for (const t of timers.values()) {
        if (!t.cancelled) count++;
      }
      return count;
    },
  };
}

function createMockAudioContextClass() {
  const instances: MockAudioContext[] = [];
  class MockAudioContext implements AudioContextLike {
    currentTime = 1.0;
    sampleRate = 44100;
    state: AudioContextState = 'suspended';
    readonly destination = new MockNode();
    readonly gains: MockGainNode[] = [];
    readonly compressors: MockCompressorNode[] = [];
    readonly filters: MockBiquadFilterNode[] = [];
    readonly oscs: MockOscillatorNode[] = [];
    readonly bufferSources: MockBufferSourceNode[] = [];
    readonly panners: MockPannerNode[] = [];
    resumeCalls = 0;
    suspendCalls = 0;
    closeCalls = 0;

    constructor() {
      instances.push(this);
    }
    createGain(): MockGainNode {
      const g = new MockGainNode();
      this.gains.push(g);
      return g;
    }
    createDynamicsCompressor(): MockCompressorNode {
      const c = new MockCompressorNode();
      this.compressors.push(c);
      return c;
    }
    createBiquadFilter(): MockBiquadFilterNode {
      const f = new MockBiquadFilterNode();
      this.filters.push(f);
      return f;
    }
    createOscillator(): MockOscillatorNode {
      const o = new MockOscillatorNode();
      this.oscs.push(o);
      return o;
    }
    createBuffer(ch: number, len: number, sr: number): MockBuffer {
      return new MockBuffer(ch, len, sr);
    }
    createBufferSource(): MockBufferSourceNode {
      const s = new MockBufferSourceNode();
      this.bufferSources.push(s);
      return s;
    }
    createStereoPanner(): MockPannerNode {
      const p = new MockPannerNode();
      this.panners.push(p);
      return p;
    }
    async resume(): Promise<void> {
      this.resumeCalls++;
      this.state = 'running';
    }
    async suspend(): Promise<void> {
      this.suspendCalls++;
      this.state = 'suspended';
    }
    async close(): Promise<void> {
      this.closeCalls++;
      this.state = 'closed';
    }
  }
  return { MockAudioContext, instances };
}

function makeAmbient(overrides: Partial<AmbientFrameState> = {}): AmbientFrameState {
  return {
    terrain: 'fertile',
    waterProximity: 0.2,
    flowSpeed: 0.1,
    fireIntensity: 0,
    temperature: 0.5,
    daylight: 0.8,
    season: 'spring',
    disturbanceKind: 'none',
    disturbanceIntensity: 0,
    zoom: 1,
    lod: 1,
    population: 120,
    paused: false,
    effectiveSpeed: 1,
    visualPreset: 'cinematic',
    ...overrides,
  };
}

describe('Procedural Web Audio math & settings', () => {
  it('sanitizes and merges audio settings safely', () => {
    assert.deepEqual(sanitizeAudioSettings(null), {});
    assert.deepEqual(
      sanitizeAudioSettings({
        muted: 'yes',
        masterVolume: 2.5,
        ambientVolume: -0.2,
        bioVolume: Number.NaN,
        uiVolume: Number.POSITIVE_INFINITY,
      }),
      { masterVolume: 1, ambientVolume: 0 },
    );

    const merged = mergeAudioSettings({ muted: true, bioVolume: 0.25 });
    assert.equal(merged.muted, true);
    assert.equal(merged.bioVolume, 0.25);
    assert.equal(merged.masterVolume, DEFAULT_AUDIO_SETTINGS.masterVolume);
    assert.equal(merged.ambientVolume, DEFAULT_AUDIO_SETTINGS.ambientVolume);
    assert.equal(merged.uiVolume, DEFAULT_AUDIO_SETTINGS.uiVolume);
  });

  it('maps hue angles cleanly onto pentatonic ratios', () => {
    const base = 220;
    const f0 = hueToPentatonicHz(0, base);
    const fNeg = hueToPentatonicHz(-1, base);
    const fWrap = hueToPentatonicHz(360, base);
    const fNaN = hueToPentatonicHz(Number.NaN, base);
    const fMid = hueToPentatonicHz(180, base);
    assert.equal(f0, base);
    assert.equal(fWrap, base);
    assert.equal(fNaN, base);
    assert.ok(Number.isFinite(fNeg) && fNeg >= base && fNeg <= base * 2);
    assert.ok(fMid > base && fMid <= base * 2);
  });

  it('computes toroidal stereo panning, culling, LOD scaling, and selected boost', () => {
    const bounds = { minX: 1860, minY: 500, maxX: 1980, maxY: 700 };
    const rightWrap = computeStereoPanAndGain(20, 600, bounds, 1920, 1200, true, 2, false);
    assert.equal(rightWrap.audible, true);
    assert.ok(rightWrap.pan > 0 && rightWrap.pan <= 0.85);

    const leftWrap = computeStereoPanAndGain(1880, 600, bounds, 1920, 1200, true, 2, false);
    assert.equal(leftWrap.audible, true);
    assert.ok(leftWrap.pan < 0 && leftWrap.pan >= -0.85);

    const farCull = computeStereoPanAndGain(900, 600, bounds, 1920, 1200, true, 2, false);
    assert.equal(farCull.audible, false);
    assert.equal(farCull.gain, 0);

    const farSelected = computeStereoPanAndGain(900, 600, bounds, 1920, 1200, true, 2, true);
    assert.equal(farSelected.audible, true);
    assert.ok(farSelected.gain > 0);

    const lod0 = computeStereoPanAndGain(1920, 600, bounds, 1920, 1200, true, 0, false);
    const lod2 = computeStereoPanAndGain(1920, 600, bounds, 1920, 1200, true, 2, false);
    assert.ok(lod2.gain > lod0.gain);
  });

  it('scales bio event rate across paused, turbo, slow-mo, and fast speeds', () => {
    assert.equal(computeBioEventRateScale(1, 'cinematic', true).enabled, false);
    const slow = computeBioEventRateScale(0.5, 'cinematic', false);
    assert.equal(slow.enabled, true);
    assert.ok(slow.pitchScale < 1);
    const turbo = computeBioEventRateScale(10, 'turbo', false);
    assert.ok(turbo.gainScale < 0.25);
    assert.ok(turbo.cooldownMult > 4);
    const fast = computeBioEventRateScale(20, 'cinematic', false);
    assert.ok(fast.cooldownMult >= 3);
  });

  it('computes finite biome, circadian, wildfire, toxic, paused, and extinct ambient targets', () => {
    const waterDay = computeAmbientTargets(makeAmbient({ terrain: 'water', waterProximity: 1, flowSpeed: 0.8, daylight: 1 }));
    const barrenNight = computeAmbientTargets(makeAmbient({ terrain: 'barren', waterProximity: 0, flowSpeed: 0, daylight: 0 }));
    const wildfire = computeAmbientTargets(makeAmbient({ fireIntensity: 0.8, disturbanceKind: 'wildfire', disturbanceIntensity: 0.7 }));
    const toxic = computeAmbientTargets(makeAmbient({ disturbanceKind: 'toxic_bloom', disturbanceIntensity: 0.9 }));
    const paused = computeAmbientTargets(makeAmbient({ paused: true }));
    const extinct = computeAmbientTargets(makeAmbient({ population: 0 }));

    assert.equal(DEFAULT_AUDIO_SETTINGS.ambientVolume, 0.35);
    assert.ok(waterDay.waterGain > barrenNight.waterGain);
    assert.ok(barrenNight.windGain > waterDay.windGain);
    assert.ok(waterDay.droneFilterHz > barrenNight.droneFilterHz);
    assert.ok(wildfire.fireRumbleGain > 0 && wildfire.fireCrackleProb > 0);
    assert.ok(toxic.toxicGain > 0);
    assert.ok(paused.droneGain < computeAmbientTargets(makeAmbient()).droneGain);
    assert.ok(extinct.droneGain < paused.droneGain);
    // Conservative whisper-quiet caps & deep warm LPF ceilings
    const loudWater = computeAmbientTargets(makeAmbient({ terrain: 'water', waterProximity: 1, flowSpeed: 2, daylight: 1, lod: 2 }));
    const loudBarren = computeAmbientTargets(makeAmbient({ terrain: 'barren', season: 'winter', disturbanceKind: 'drought', disturbanceIntensity: 1, daylight: 1, lod: 0 }));
    const loudFire = computeAmbientTargets(makeAmbient({ fireIntensity: 1, disturbanceKind: 'wildfire', disturbanceIntensity: 1 }));
    const loudToxic = computeAmbientTargets(makeAmbient({ disturbanceKind: 'toxic_bloom', disturbanceIntensity: 1 }));
    assert.ok(loudBarren.windGain <= 0.09 && loudBarren.windFreqHz <= 360);
    assert.ok(loudWater.waterGain <= 0.085 && loudWater.waterFreqHz <= 520);
    assert.ok(loudWater.droneGain <= 0.065 && loudWater.droneFilterHz <= 340);
    assert.ok(loudFire.fireRumbleGain <= 0.065);
    assert.ok(loudToxic.toxicGain <= 0.045);
    for (const v of Object.values(wildfire)) {
      assert.ok(Number.isFinite(v));
    }
  });

  it('bakes seamless circular crossfaded brownian and pink noise buffers', () => {
    const { MockAudioContext } = createMockAudioContextClass();
    const ctx = new MockAudioContext();
    const brown = bakeNoiseBuffer(ctx, 4.0, 'brown', 0x51a7b3);
    const pink = bakeNoiseBuffer(ctx, 2.0, 'pink', 0x9c2d17);
    assert.equal(brown.numberOfChannels, 2);
    assert.equal(pink.numberOfChannels, 2);
    for (let ch = 0; ch < 2; ch++) {
      const bData = brown.getChannelData(ch);
      const pData = pink.getChannelData(ch);
      for (let i = 0; i < bData.length; i++) {
        assert.ok(Number.isFinite(bData[i]) && Math.abs(bData[i]) <= 1);
      }
      for (let i = 0; i < pData.length; i++) {
        assert.ok(Number.isFinite(pData[i]) && Math.abs(pData[i]) <= 1);
      }
      assert.ok(
        Math.abs(bData[bData.length - 1] - bData[0]) < 0.08,
        `expected seamless brown loop seam, got ${Math.abs(bData[bData.length - 1] - bData[0])}`,
      );
    }
  });
});

describe('TerrariumAudioEngine lifecycle & safety', () => {
  it('wires master DynamicsCompressorNode limiter, fades in on unlock, and blocks unlock when muted', () => {
    const { MockAudioContext, instances } = createMockAudioContextClass();
    const timers = createFakeTimers();
    const mutedEngine = new TerrariumAudioEngine({
      AudioContextCtor: MockAudioContext,
      initialSettings: { muted: true },
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });
    assert.equal(mutedEngine.unlock(true), false);
    assert.equal(instances.length, 0);
    mutedEngine.dispose();

    const states: string[] = [];
    const engine = new TerrariumAudioEngine({
      AudioContextCtor: MockAudioContext,
      onStateChange: (s) => states.push(s),
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });
    assert.equal(engine.getUnlockState(), 'locked');
    assert.equal(engine.unlock(true), true);
    assert.equal(instances.length, 1);

    const ctx = instances[0];
    assert.equal(ctx.compressors.length, 1);
    const limiter = ctx.compressors[0];
    assert.equal(limiter.threshold.value, MASTER_LIMITER_CONFIG.threshold);
    assert.equal(limiter.knee.value, MASTER_LIMITER_CONFIG.knee);
    assert.equal(limiter.ratio.value, MASTER_LIMITER_CONFIG.ratio);
    assert.equal(limiter.attack.value, MASTER_LIMITER_CONFIG.attack);
    assert.equal(limiter.release.value, MASTER_LIMITER_CONFIG.release);
    assert.ok(limiter.connectedTo.includes(ctx.destination));

    // gains order: [ambientBus, bioBus, uiBus, masterGain, ...]
    const masterGain = ctx.gains[3];
    assert.ok(masterGain.connectedTo.includes(limiter));
    assert.ok(masterGain.gain.calls.some((c) => c.op === 'set' && c.value === 0));
    assert.ok(
      masterGain.gain.calls.some(
        (c) => c.op === 'linear' && c.value === DEFAULT_AUDIO_SETTINGS.masterVolume && c.time > ctx.currentTime + 1.0,
      ),
    );
    assert.equal(engine.isAudible(), true);
    assert.deepEqual(states, ['running']);

    engine.dispose();
    assert.equal(engine.isDisposed(), true);
    assert.equal(ctx.closeCalls, 1);
  });

  it('fades out and suspends on visibilitychange hidden, suppresses triggers, and resumes on return', () => {
    const { MockAudioContext, instances } = createMockAudioContextClass();
    const timers = createFakeTimers();
    const engine = new TerrariumAudioEngine({
      AudioContextCtor: MockAudioContext,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });
    assert.equal(engine.unlock(true), true);
    const ctx = instances[0];
    const oscsBeforeHide = ctx.oscs.length;

    // Hide tab -> fades to 0, blocks audio triggers, suspends after timer fires
    engine.setPageHidden(true);
    assert.equal(engine.isAudible(), false);
    const masterGain = ctx.gains[3];
    assert.ok(masterGain.gain.calls.some((c) => c.op === 'linear' && c.value === 0.0001));
    engine.triggerBioEvent(
      { kind: 'birth', worldX: 10, worldY: 10, hue: 120, intensity: 1, creatureId: 1 },
      0,
      0.8,
      { gainScale: 1, cooldownMult: 1, pitchScale: 1, enabled: true },
      5000,
    );
    engine.playUiCue('click', 5000);
    assert.equal(ctx.oscs.length, oscsBeforeHide);

    timers.flushAll();
    assert.equal(ctx.suspendCalls, 1);
    assert.equal(engine.getUnlockState(), 'suspended');

    // Return to tab -> resumes and fades back up
    engine.setPageHidden(false);
    assert.equal(ctx.resumeCalls, 2);
    assert.equal(engine.isAudible(), true);

    // Muted user returning from hidden tab must stay suspended
    engine.setSettings({ ...engine.getSettings(), muted: true });
    timers.flushAll();
    assert.equal(ctx.suspendCalls, 2);
    const resumeCountBefore = ctx.resumeCalls;
    engine.setPageHidden(true);
    engine.setPageHidden(false);
    assert.equal(ctx.resumeCalls, resumeCountBefore);

    engine.dispose();
  });

  it('caps simultaneous bio voices at 8 and enforces per-kind cooldown throttling', () => {
    const { MockAudioContext, instances } = createMockAudioContextClass();
    const timers = createFakeTimers();
    const engine = new TerrariumAudioEngine({
      AudioContextCtor: MockAudioContext,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });
    assert.equal(engine.unlock(false), true);
    const ctx = instances[0];
    const baseOscCount = ctx.oscs.length;
    const rate = { gainScale: 1, cooldownMult: 1, pitchScale: 1, enabled: true };

    // Same kind within cooldown emits only once
    engine.triggerBioEvent({ kind: 'birth', worldX: 0, worldY: 0, hue: 40, intensity: 1, creatureId: 1 }, 0, 0.9, rate, 1000);
    engine.triggerBioEvent({ kind: 'birth', worldX: 0, worldY: 0, hue: 40, intensity: 1, creatureId: 2 }, 0, 0.9, rate, 1050);
    assert.equal(ctx.oscs.length, baseOscCount + 1);

    // Trigger across 7 distinct kinds in bursts -> voice cap <= 8 active voices total
    for (let wave = 0; wave < 3; wave++) {
      const t = 2000 + wave * 600;
      engine.triggerBioEvent({ kind: 'birth', worldX: 0, worldY: 0, hue: 10, intensity: 1, creatureId: 1 }, 0, 0.9, rate, t);
      engine.triggerBioEvent({ kind: 'signal', worldX: 0, worldY: 0, hue: 90, intensity: 1, creatureId: 2 }, 0, 0.9, rate, t);
      engine.triggerBioEvent({ kind: 'symbiosis', worldX: 0, worldY: 0, hue: 160, intensity: 1, creatureId: 3 }, 0, 0.9, rate, t);
      engine.triggerBioEvent({ kind: 'kill', worldX: 0, worldY: 0, hue: 220, intensity: 1, creatureId: 4 }, 0, 0.9, rate, t);
      engine.triggerBioEvent({ kind: 'disease_death', worldX: 0, worldY: 0, hue: 300, intensity: 1, creatureId: 5 }, 0, 0.9, rate, t);
    }
    assert.ok(timers.pendingCount() <= 8, `expected <= 8 active voices, got ${timers.pendingCount()}`);

    timers.flushAll();
    assert.equal(timers.pendingCount(), 0);
    engine.dispose();
  });

  it('routes all ambient beds through ambientWarmFilter with lowpass Q<=0.7, sine-only drone, staggered offsets, smooth tc>=0.4, and bandpass crackles', () => {
    const { MockAudioContext, instances } = createMockAudioContextClass();
    const timers = createFakeTimers();
    const engine = new TerrariumAudioEngine({
      AudioContextCtor: MockAudioContext,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });
    assert.equal(engine.unlock(false), true);
    const ctx = instances[0];

    // 6 filters created in buildGraph: ambientWarmFilter + wind + water + drone + fire + toxic
    assert.equal(ctx.filters.length, 6);
    const warmFilter = ctx.filters[0];
    const ambientBus = ctx.gains[0];
    assert.equal(warmFilter.type, 'lowpass');
    assert.equal(warmFilter.frequency.value, 650);
    assert.equal(warmFilter.Q.value, 0.5);
    assert.ok(warmFilter.connectedTo.includes(ambientBus));

    for (let i = 1; i < 6; i++) {
      assert.equal(ctx.filters[i].type, 'lowpass');
      assert.ok(ctx.filters[i].Q.value <= 0.7, `expected Q <= 0.7 on ambient filter ${i}, got ${ctx.filters[i].Q.value}`);
    }

    // Both drone oscillators must be pure sine waves
    assert.equal(ctx.oscs.length, 2);
    assert.equal(ctx.oscs[0].type, 'sine');
    assert.equal(ctx.oscs[1].type, 'sine');

    // Noise loop offsets must be staggered to avoid phase-correlated comb filtering
    assert.equal(ctx.bufferSources.length, 4);
    const offsets = ctx.bufferSources.map((s) => s.startOffset ?? -1);
    assert.equal(new Set(offsets).size, 4, `expected 4 distinct loop offsets, got ${offsets.join(', ')}`);

    // updateAmbient uses slow smoothing (tc >= 0.4) and triggers bandpass (never highpass) fire crackles
    const filtersBefore = ctx.filters.length;
    for (let step = 0; step < 40; step++) {
      engine.updateAmbient(
        makeAmbient({ fireIntensity: 1.0, disturbanceKind: 'wildfire', disturbanceIntensity: 1.0 }),
        1000 + step * 300,
      );
    }
    const windGain = ctx.gains[4];
    const waterGain = ctx.gains[5];
    const windFilter = ctx.filters[1];
    const droneFilter = ctx.filters[3];
    for (const param of [windGain.gain, waterGain.gain, windFilter.frequency, droneFilter.frequency]) {
      const targetCalls = param.calls.filter((c) => c.op === 'target');
      assert.ok(targetCalls.length > 0);
      for (const c of targetCalls) {
        assert.ok((c.tc ?? 0) >= 0.4, `expected smooth tc >= 0.4, got ${c.tc}`);
      }
    }
    const crackleFilters = ctx.filters.slice(filtersBefore);
    assert.ok(crackleFilters.length > 0, 'expected at least one fire crackle filter during wildfire updates');
    for (const cf of crackleFilters) {
      assert.equal(cf.type, 'bandpass');
    }

    engine.dispose();
  });

  it('degrades gracefully to unavailable when AudioContext is missing or throws', () => {
    const missing = new TerrariumAudioEngine({ AudioContextCtor: null });
    assert.equal(missing.getUnlockState(), 'unavailable');
    assert.equal(missing.unlock(true), false);
    assert.equal(missing.isAudible(), false);
    missing.dispose();

    const ThrowingCtor = class {
      constructor() {
        throw new Error('Audio hardware blocked');
      }
    } as unknown as new () => AudioContextLike;
    const broken = new TerrariumAudioEngine({ AudioContextCtor: ThrowingCtor });
    assert.equal(broken.unlock(true), false);
    assert.equal(broken.getUnlockState(), 'unavailable');
    broken.dispose();
  });

  it('preserves active unlock fade-in on redundant setSettings, releases voice onended, closes ctx on build error, and supports scratch/brush/delay APIs', () => {
    // 1. Scratch out overloads mutate and return the same object
    const panOut = { audible: false, pan: 0, gain: 0 };
    const panRet = computeStereoPanAndGain(100, 100, { minX: 0, minY: 0, maxX: 200, maxY: 200 }, 200, 200, true, 2, false, panOut);
    assert.equal(panRet, panOut);
    assert.equal(panOut.audible, true);
    const rateOut = { gainScale: 0, cooldownMult: 1, pitchScale: 1, enabled: false };
    const rateRet = computeBioEventRateScale(1, 'cinematic', false, rateOut);
    assert.equal(rateRet, rateOut);
    assert.equal(rateOut.enabled, true);
    const ambOut = computeAmbientTargets(makeAmbient());
    const ambRet = computeAmbientTargets(makeAmbient({ daylight: 0.2 }), ambOut);
    assert.equal(ambRet, ambOut);

    // 2. Redundant setSettings right after unlock(true) must not stomp 1.2s fade-in ramp
    const { MockAudioContext, instances } = createMockAudioContextClass();
    const timers = createFakeTimers();
    const engine = new TerrariumAudioEngine({
      AudioContextCtor: MockAudioContext,
      setTimeoutFn: timers.setTimeoutFn,
      clearTimeoutFn: timers.clearTimeoutFn,
    });
    assert.equal(engine.unlock(true), true);
    const ctx = instances[0];
    const masterGain = ctx.gains[3];
    const callsAfterUnlock = masterGain.gain.calls.length;
    engine.setSettings({ ...DEFAULT_AUDIO_SETTINGS });
    assert.equal(masterGain.gain.calls.length, callsAfterUnlock);

    // Changing masterVolume cancels previous ramp and targets new value
    engine.setSettings({ ...DEFAULT_AUDIO_SETTINGS, masterVolume: 0.6 });
    assert.ok(masterGain.gain.calls.slice(callsAfterUnlock).some((c) => c.op === 'cancel'));
    assert.ok(masterGain.gain.calls.slice(callsAfterUnlock).some((c) => c.op === 'target' && c.value === 0.6));

    // 3. onended decrements activeVoices and cancels fallback timer immediately
    const rate = { gainScale: 1, cooldownMult: 1, pitchScale: 1, enabled: true };
    const oscBefore = ctx.oscs.length;
    engine.triggerBioEvent({ kind: 'birth', worldX: 0, worldY: 0, hue: 40, intensity: 1, creatureId: 1 }, 0, 0.9, rate, 1000);
    assert.equal(timers.pendingCount(), 1);
    const birthOsc = ctx.oscs[oscBefore];
    assert.ok(birthOsc.onended);
    birthOsc.onended();
    assert.equal(timers.pendingCount(), 0);
    assert.equal(birthOsc.disconnected, true);

    // 4. Differentiated brush cue frequencies and delaySec offset
    const beforeBrush = ctx.oscs.length;
    engine.playUiCue('brush', 2000, 'nutrients', 0.05);
    engine.playUiCue('brush', 2100, 'hazard', 0.08);
    assert.equal(ctx.oscs.length, beforeBrush + 2);
    const nutrFreq = ctx.oscs[beforeBrush].frequency.calls[0];
    const hazFreq = ctx.oscs[beforeBrush + 1].frequency.calls[0];
    assert.notEqual(nutrFreq.value, hazFreq.value);
    assert.ok(Math.abs(nutrFreq.time - (ctx.currentTime + 0.05)) < 1e-6);
    assert.ok(Math.abs(hazFreq.time - (ctx.currentTime + 0.08)) < 1e-6);
    engine.dispose();

    // 5. Partial buildGraph failure closes created AudioContext
    const failInstances: InstanceType<typeof MockAudioContext>[] = [];
    class HalfBrokenAudioContext extends MockAudioContext {
      constructor() {
        super();
        failInstances.push(this);
      }
      override createBiquadFilter(): MockBiquadFilterNode {
        if (this.filters.length >= 2) {
          throw new Error('Filter quota reached');
        }
        return super.createBiquadFilter();
      }
    }
    const failingEngine = new TerrariumAudioEngine({ AudioContextCtor: HalfBrokenAudioContext });
    assert.equal(failingEngine.unlock(true), false);
    assert.equal(failingEngine.getUnlockState(), 'unavailable');
    assert.equal(failInstances.length, 1);
    assert.equal(failInstances[0].closeCalls, 1);
    failingEngine.dispose();
  });

  it('reverts unlockState to suspended if ctx.resume() resolves without entering running state (M-2)', async () => {
    const { MockAudioContext } = createMockAudioContextClass();
    class StuckSuspendedContext extends MockAudioContext {
      override async resume(): Promise<void> {
        this.resumeCalls++;
        // Autoplay gate resolved without throwing while keeping state === 'suspended'
      }
    }
    const states: string[] = [];
    const engine = new TerrariumAudioEngine({
      AudioContextCtor: StuckSuspendedContext,
      onStateChange: (s) => states.push(s),
    });
    assert.equal(engine.unlock(true), true);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(engine.getUnlockState(), 'suspended');
    assert.equal(states[states.length - 1], 'suspended');
    engine.dispose();
  });
});
