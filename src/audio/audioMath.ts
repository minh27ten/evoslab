import { toroidalDelta } from '../engine/SpatialHash.ts';
import type { VisibleWorldBounds } from '../renderer/ViewportController.ts';
import type { LodLevel, VisualPreset } from '../renderer/types.ts';
import type { AmbientFrameState } from './types.ts';

export const MASTER_LIMITER_CONFIG = {
  threshold: -14,
  knee: 12,
  ratio: 6,
  attack: 0.004,
  release: 0.14,
} as const;

const PENTATONIC_RATIOS: readonly number[] = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2];

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function hueToPentatonicHz(hue: number, baseHz: number): number {
  const safeBase = Number.isFinite(baseHz) && baseHz > 0 ? baseHz : 220;
  const wrappedHue = Number.isFinite(hue) ? ((hue % 360) + 360) % 360 : 0;
  const idx = Math.floor((wrappedHue / 360) * PENTATONIC_RATIOS.length) % PENTATONIC_RATIOS.length;
  return safeBase * PENTATONIC_RATIOS[idx];
}

export interface StereoPanAndGain {
  audible: boolean;
  pan: number;
  gain: number;
}

export function computeStereoPanAndGain(
  worldX: number,
  worldY: number,
  bounds: VisibleWorldBounds,
  worldW: number,
  worldH: number,
  isToroidal: boolean,
  lod: LodLevel,
  isSelected: boolean,
  out?: StereoPanAndGain,
): StereoPanAndGain {
  const target: StereoPanAndGain = out ?? { audible: false, pan: 0, gain: 0 };
  if (
    !Number.isFinite(worldX) ||
    !Number.isFinite(worldY) ||
    !Number.isFinite(bounds.minX) ||
    !Number.isFinite(bounds.maxX) ||
    !Number.isFinite(bounds.minY) ||
    !Number.isFinite(bounds.maxY) ||
    !Number.isFinite(worldW) ||
    !Number.isFinite(worldH) ||
    worldW <= 0 ||
    worldH <= 0
  ) {
    target.audible = false;
    target.pan = 0;
    target.gain = 0;
    return target;
  }

  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cy = (bounds.minY + bounds.maxY) * 0.5;
  const halfW = Math.max(1e-3, (bounds.maxX - bounds.minX) * 0.5);
  const halfH = Math.max(1e-3, (bounds.maxY - bounds.minY) * 0.5);

  const dx = isToroidal ? toroidalDelta(cx, worldX, worldW, true) : worldX - cx;
  const dy = isToroidal ? toroidalDelta(cy, worldY, worldH, true) : worldY - cy;

  const cullW = halfW * 1.12;
  const cullH = halfH * 1.12;
  if (!isSelected && (Math.abs(dx) > cullW || Math.abs(dy) > cullH)) {
    target.audible = false;
    target.pan = 0;
    target.gain = 0;
    return target;
  }

  const pan = clamp((dx / halfW) * 0.85, -0.85, 0.85);
  const normDist = Math.hypot(dx / halfW, dy / halfH);
  const distAtten = clamp(1 - normDist * 0.52, 0.22, 1.0);
  const lodFactor = lod === 0 ? 0.42 : lod === 1 ? 0.78 : 1.0;
  const selectBoost = isSelected ? 1.22 : 1.0;
  const gain = clamp(distAtten * lodFactor * selectBoost, 0, 1);

  target.audible = gain > 0.01;
  target.pan = pan;
  target.gain = gain;
  return target;
}

export interface BioEventRateScale {
  gainScale: number;
  cooldownMult: number;
  pitchScale: number;
  enabled: boolean;
}

export function computeBioEventRateScale(
  effectiveSpeed: number,
  visualPreset: VisualPreset,
  paused: boolean,
  out?: BioEventRateScale,
): BioEventRateScale {
  const target: BioEventRateScale = out ?? { gainScale: 0, cooldownMult: 1, pitchScale: 1, enabled: false };
  if (paused) {
    target.gainScale = 0;
    target.cooldownMult = 1;
    target.pitchScale = 1;
    target.enabled = false;
    return target;
  }
  const safeSpeed = Number.isFinite(effectiveSpeed) && effectiveSpeed > 0 ? effectiveSpeed : 1;
  let gainScale = 1.0;
  let cooldownMult = 1.0;
  if (visualPreset === 'turbo') {
    gainScale = 0.35;
    cooldownMult = 2.2;
  }
  if (safeSpeed >= 10) {
    gainScale *= 0.45;
    cooldownMult *= 3.0;
  } else if (safeSpeed >= 5) {
    gainScale *= 0.72;
    cooldownMult *= 1.6;
  }
  const pitchScale = safeSpeed < 1 ? 0.92 : 1.0;
  target.gainScale = clamp(gainScale, 0, 1);
  target.cooldownMult = clamp(cooldownMult, 1, 10);
  target.pitchScale = pitchScale;
  target.enabled = true;
  return target;
}

export interface AmbientDspTargets {
  windGain: number;
  windFreqHz: number;
  waterGain: number;
  waterFreqHz: number;
  droneGain: number;
  droneRootHz: number;
  droneFifthHz: number;
  droneFilterHz: number;
  fireRumbleGain: number;
  fireCrackleProb: number;
  toxicGain: number;
}

export function computeAmbientTargets(
  state: AmbientFrameState,
  out?: AmbientDspTargets,
): AmbientDspTargets {
  const daylight = clamp(state.daylight, 0, 1);
  const waterProx = clamp(state.waterProximity, 0, 1);
  const flowSpeed = clamp(state.flowSpeed, 0, 2);
  const fireIntensity = clamp(state.fireIntensity, 0, 1);
  const distInt = clamp(state.disturbanceIntensity, 0, 1);
  const pop = Number.isFinite(state.population) ? Math.max(0, state.population) : 0;

  const isWater = state.terrain === 'water';
  const isBarren = state.terrain === 'barren';
  const isRock = state.terrain === 'rock';
  const isRefuge = state.terrain === 'refuge';
  const isFertile = state.terrain === 'fertile';

  const lodAir = state.lod === 0 ? 1.10 : state.lod === 1 ? 1.0 : 0.88;
  const seasonWindMult =
    state.season === 'winter'
      ? 1.14
      : state.season === 'autumn'
        ? 1.06
        : state.season === 'summer'
          ? 0.92
          : 1.0;

  let baseWind = isBarren ? 0.058 : isRock ? 0.048 : isFertile ? 0.036 : isRefuge ? 0.028 : 0.022;
  let baseWindFreq = isBarren ? 260 : isRock ? 230 : isFertile ? 205 : isWater ? 185 : 165;

  if (state.disturbanceKind === 'drought') {
    baseWind += 0.025 * distInt;
    baseWindFreq += 60 * distInt;
  } else if (state.disturbanceKind === 'heatwave') {
    baseWind += 0.018 * distInt;
    baseWindFreq += 40 * distInt;
  }

  const pauseScale = state.paused ? 0.45 : 1.0;
  const extinctScale = pop <= 0 ? 0.15 : 1.0;

  const windGain = clamp(baseWind * seasonWindMult * lodAir * pauseScale * (pop <= 0 ? 0.65 : 1), 0, 0.09);
  const windFreqHz = clamp(baseWindFreq + daylight * 45, 130, 360);

  const waterPresence = isWater ? 1.0 : waterProx * 0.72;
  const flowBoost = clamp(flowSpeed * 0.55, 0, 0.65);
  const lodWater = state.lod === 2 ? 1.10 : state.lod === 1 ? 1.0 : 0.82;
  const waterGain = clamp(
    (waterPresence * 0.052 + flowBoost * (isWater ? 0.026 : 0.012)) *
      lodWater *
      pauseScale,
    0,
    0.085,
  );
  const waterFreqHz = clamp(240 + flowSpeed * 140 + (state.lod === 2 ? 70 : 0), 200, 520);

  // Day: warm C3/G3 glass fifth (~130.81 / 196.00 Hz, 280 Hz LPF); Night: calm A2/E3 (~110.00 / 164.81 Hz, 175 Hz LPF)
  const droneRootHz = clamp(110.0 + (130.81 - 110.0) * daylight, 90, 200);
  const droneFifthHz = clamp(164.81 + (196.0 - 164.81) * daylight, 130, 300);
  const droneFilterHz = clamp(175 + (280 - 175) * daylight + (isRefuge ? -20 : 0), 140, 340);
  const droneGain = clamp((0.030 + 0.014 * daylight) * pauseScale * extinctScale, 0, 0.065);

  const wildfireFactor =
    state.disturbanceKind === 'wildfire' ? Math.max(fireIntensity, distInt * 0.55) : fireIntensity;
  const fireRumbleGain =
    wildfireFactor > 0.01 ? clamp(wildfireFactor * 0.055 * pauseScale, 0, 0.065) : 0;
  const fireCrackleProb =
    wildfireFactor > 0.02 && !state.paused ? clamp(wildfireFactor * 0.16, 0, 0.18) : 0;

  const toxicGain =
    state.disturbanceKind === 'toxic_bloom' && distInt > 0.01
      ? clamp(distInt * 0.038 * pauseScale, 0, 0.045)
      : 0;

  if (out) {
    out.windGain = windGain;
    out.windFreqHz = windFreqHz;
    out.waterGain = waterGain;
    out.waterFreqHz = waterFreqHz;
    out.droneGain = droneGain;
    out.droneRootHz = droneRootHz;
    out.droneFifthHz = droneFifthHz;
    out.droneFilterHz = droneFilterHz;
    out.fireRumbleGain = fireRumbleGain;
    out.fireCrackleProb = fireCrackleProb;
    out.toxicGain = toxicGain;
    return out;
  }
  return {
    windGain,
    windFreqHz,
    waterGain,
    waterFreqHz,
    droneGain,
    droneRootHz,
    droneFifthHz,
    droneFilterHz,
    fireRumbleGain,
    fireCrackleProb,
    toxicGain,
  };
}
