import { FIRST_MOTOR_ID } from '../engine/NeuralNet.ts';
import type {
  CellProbe,
  CreatureInspectionData,
  DisturbanceKind,
  InspectedNeuron,
  SegmentGene,
  SegmentType,
} from '../engine/types.ts';
import { SHORT_MOTOR_NAMES, SHORT_SENSOR_NAMES } from './neuralLabels.ts';

export const IS_EMBEDDED_IFRAME =
  typeof window !== 'undefined' &&
  (() => {
    try {
      return window.self !== window.top;
    } catch {
      return true;
    }
  })();

export const SPEED_OPTIONS: readonly number[] = [0.5, 1, 2, 3, 5, 10, 20];

export function stepPlaybackSpeed(currentEffectiveSpeed: number, delta: -1 | 1): number {
  const safe = Number.isFinite(currentEffectiveSpeed) ? currentEffectiveSpeed : 1;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < SPEED_OPTIONS.length; i++) {
    const dist = Math.abs(SPEED_OPTIONS[i] - safe);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  const nextIdx = Math.max(0, Math.min(SPEED_OPTIONS.length - 1, bestIdx + delta));
  return SPEED_OPTIONS[nextIdx];
}

export function getDefaultDprCap(isEmbeddedIframe: boolean): number {
  return isEmbeddedIframe ? 1.25 : 1.75;
}

export type FullscreenToggleAction = 'exit-dom' | 'request-dom' | 'browser-native-hint';

export function resolveFullscreenToggleAction(
  hasDomFullscreenElement: boolean,
  isDisplayModeFullscreen: boolean,
): FullscreenToggleAction {
  if (hasDomFullscreenElement) return 'exit-dom';
  if (isDisplayModeFullscreen) return 'browser-native-hint';
  return 'request-dom';
}

export function finiteOrZero(val: number): number {
  return Number.isFinite(val) ? val : 0;
}

export function formatFixed(val: number, digits = 1): string {
  return (Number.isFinite(val) ? val : 0).toFixed(digits);
}

export function safePercent(val: number, factor = 100): number {
  return Number.isFinite(val) ? Math.min(100, Math.max(0, val * factor)) : 0;
}

export function formatPct(val: number, digits = 0): string {
  const clamped = Number.isFinite(val) ? Math.max(0, Math.min(100, val * 100)) : 0;
  return clamped.toFixed(digits);
}

export function safeRatioPct(num: number, den: number): number {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return 0;
  return Math.min(100, Math.max(0, (num / den) * 100));
}

export function formatDisturbanceKind(kind: DisturbanceKind): string {
  return kind.replaceAll('_', ' ');
}

export function isProbeChanged(prev: CellProbe | null, next: CellProbe | null): boolean {
  if (prev === null && next === null) return false;
  if (prev === null || next === null) return true;
  if (prev.gx !== next.gx || prev.gy !== next.gy || prev.terrain !== next.terrain) {
    return true;
  }
  return (
    Math.abs(prev.nutrients - next.nutrients) >= 0.00025 ||
    Math.abs(prev.pheromones - next.pheromones) >= 0.00025 ||
    Math.abs(prev.hazard - next.hazard) >= 0.00025 ||
    Math.abs(prev.fertility - next.fertility) >= 0.00025 ||
    Math.abs(prev.carcass - next.carcass) >= 0.00025 ||
    Math.abs(prev.floraDefense - next.floraDefense) >= 0.00025 ||
    Math.abs(prev.temperature - next.temperature) >= 0.002 ||
    Math.abs(prev.flowSpeed - next.flowSpeed) >= 0.005 ||
    Math.abs(prev.fireIntensity - next.fireIntensity) >= 0.005
  );
}

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'range',
  'button',
  'submit',
  'reset',
  'file',
]);

const RANGE_NATIVE_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

export interface ShortcutTargetLike {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
}

export function shouldIgnoreGlobalShortcut(
  target: ShortcutTargetLike | null,
  key: string,
): boolean {
  if (!target) return false;
  const tag = (target.tagName ?? '').toUpperCase();
  if (target.isContentEditable || tag === 'SELECT' || tag === 'TEXTAREA') {
    return true;
  }
  if (tag === 'INPUT') {
    const inputType = (target.type ?? '').toLowerCase();
    if (!NON_TEXT_INPUT_TYPES.has(inputType)) {
      return true;
    }
    if (inputType === 'range' && RANGE_NATIVE_KEYS.has(key)) {
      return true;
    }
  }
  return false;
}

export function mergePrefsPreservingTier(
  prevTier: 1 | 2 | 3 | 4 | null,
  nextTier: 1 | 2 | 3 | 4 | null,
): 1 | 2 | 3 | 4 | null {
  return nextTier ?? prevTier;
}

export interface TopBannerLayoutOptions {
  compactPillOpen: boolean;
  inspectedOpen: boolean;
  metaOpen: boolean;
  glassMode: boolean;
  tourActive?: boolean;
}

export function computeTopBannerLayout(opts: TopBannerLayoutOptions): {
  top: string;
  left: string;
  right: string;
} {
  const activeMetaOpen = !opts.glassMode && opts.metaOpen;
  return {
    top: opts.compactPillOpen
      ? '60px'
      : opts.tourActive && !opts.inspectedOpen
        ? '56px'
        : '34px',
    left: opts.compactPillOpen
      ? '12px'
      : opts.inspectedOpen && activeMetaOpen
        ? 'min(410px, max(12px, calc(50% - 60px)))'
        : opts.inspectedOpen
          ? 'min(416px, calc(100% - 240px))'
          : activeMetaOpen
            ? 'min(380px, calc(100% - 240px))'
            : '12px',
    right: opts.compactPillOpen
      ? activeMetaOpen
        ? '392px'
        : opts.glassMode
          ? '320px'
          : '12px'
      : opts.inspectedOpen && activeMetaOpen
        ? 'min(386px, max(12px, calc(50% - 60px)))'
        : opts.glassMode
          ? '320px'
          : '12px',
  };
}

export interface CanvasBadgeOffsetOptions {
  hasSelectedCreature: boolean;
  inspectorCompact: boolean;
  compactPillWidthPx?: number;
  metaOpen: boolean;
  glassMode: boolean;
  tourActive: boolean;
}

export interface CanvasBadgeOffsets {
  leftOffsetPx: number;
  rightOffsetPx: number;
}

export function computeCanvasBadgeOffsets(
  opts: CanvasBadgeOffsetOptions,
  out?: CanvasBadgeOffsets,
): CanvasBadgeOffsets {
  const metaOnLeft = !opts.hasSelectedCreature && !opts.glassMode && opts.metaOpen;
  const metaOnRight = opts.hasSelectedCreature && !opts.glassMode && opts.metaOpen;
  const dynamicCompactLeft =
    opts.compactPillWidthPx !== undefined && opts.compactPillWidthPx > 0
      ? Math.max(520, Math.ceil(opts.compactPillWidthPx) + 24)
      : 520;
  const leftOffsetPx = opts.hasSelectedCreature
    ? opts.inspectorCompact
      ? dynamicCompactLeft
      : 414
    : metaOnLeft
      ? 392
      : opts.tourActive
        ? 260
        : 8;
  const rightOffsetPx = opts.glassMode
    ? 320
    : metaOnRight
      ? 392
      : metaOnLeft && opts.tourActive
        ? 312
        : 12;
  if (out) {
    out.leftOffsetPx = leftOffsetPx;
    out.rightOffsetPx = rightOffsetPx;
    return out;
  }
  return { leftOffsetPx, rightOffsetPx };
}

export interface EnergyPyramidInput {
  t1PlantEnergy: number;
  t2HerbEnergy: number;
  t25OmniEnergy: number;
  t3CarnEnergy: number;
  t4ApexEnergy: number;
}

export interface EnergyPyramidBar {
  tag: string;
  e: number;
  bg: string;
  pct: number;
}

export function computeEnergyPyramidBars(evolution: EnergyPyramidInput): EnergyPyramidBar[] {
  const e1 = finiteOrZero(evolution.t1PlantEnergy);
  const e2 = finiteOrZero(evolution.t2HerbEnergy);
  const e25 = finiteOrZero(evolution.t25OmniEnergy);
  const e3 = finiteOrZero(evolution.t3CarnEnergy);
  const e4 = finiteOrZero(evolution.t4ApexEnergy);
  const maxTier = Math.max(1, e1, e2, e25, e3, e4);
  const denom = Math.max(1e-6, Math.log10(1 + maxTier));
  const barPct = (e: number) =>
    !Number.isFinite(e) || e <= 0
      ? 0
      : Math.min(100, Math.max(6, (Math.log10(1 + e) / denom) * 100));

  return [
    { tag: 'T1', e: e1, bg: '#34d399', pct: barPct(e1) },
    { tag: 'T2', e: e2, bg: '#FFE600', pct: barPct(e2) },
    { tag: 'T2.5', e: e25, bg: '#f59e0b', pct: barPct(e25) },
    { tag: 'T3', e: e3, bg: '#FF2E93', pct: barPct(e3) },
    { tag: 'T4+', e: e4, bg: '#B8005C', pct: barPct(e4) },
  ];
}

export interface OrganSummaryItem {
  type: SegmentType;
  label: string;
  count: number;
  badgeBg: string;
  role: string;
}

const ORGAN_META: Record<SegmentType, { label: string; badgeBg: string; role: string }> = {
  herbivore_mouth: { label: 'Herb Mouth', badgeBg: '#FFFFFF', role: 'Grazes flora' },
  carnivore_mouth: { label: 'Carn Mouth', badgeBg: '#FF2E93', role: 'Bites & hunts prey' },
  thruster: { label: 'Thruster', badgeBg: '#FFE600', role: 'Forward propulsion' },
  eye_ray: { label: 'Eye Ray', badgeBg: '#FFF6B3', role: 'Directional vision' },
  olfactory: { label: 'Olfactory', badgeBg: '#FFF6B3', role: 'Chemical scent' },
  pheromone_gland: { label: 'Pheromone', badgeBg: '#FFF6B3', role: 'Emits trail cues' },
  armor_storage: { label: 'Armor', badgeBg: '#FFFFFF', role: 'Damage resistance' },
  fin_wing: { label: 'Fin / Wing', badgeBg: '#FFE600', role: 'Glide & turn boost' },
  limb_leg: { label: 'Limb / Leg', badgeBg: '#FFE600', role: 'Land traction' },
  tentacle_cilia: { label: 'Tentacle', badgeBg: '#FFF6B3', role: 'Reach & stealth' },
  fat_vacuole: { label: 'Fat Sac', badgeBg: '#FFE600', role: 'Energy reserve' },
  toxin_gland: { label: 'Toxin', badgeBg: '#FF2E93', role: 'Venom recoil' },
  digestive_sac: { label: 'Gut Sac', badgeBg: '#FFFFFF', role: 'Plant & gut boost' },
  venom_fang: { label: 'Venom Fang', badgeBg: '#FF2E93', role: 'Armor pierce & toxin' },
  filter_fan: { label: 'Filter Fan', badgeBg: '#FFF6B3', role: 'Filter feeding' },
  photo_lobe: { label: 'Photo Lobe', badgeBg: '#FFE600', role: 'Solar energy gain' },
  biolum_lure: { label: 'Bio Lure', badgeBg: '#FFE600', role: 'Nocturnal lure glow' },
  chitin_plate: { label: 'Chitin Plate', badgeBg: '#FFFFFF', role: 'Heavy carapace' },
  electro_organ: { label: 'Electro Organ', badgeBg: '#FFE600', role: 'Stun discharge' },
  anchor_sucker: { label: 'Anchor', badgeBg: '#FFF6B3', role: 'Flow grip & defense' },
};

export function summarizeOrganCounts(segments: readonly SegmentGene[]): OrganSummaryItem[] {
  const map = new Map<SegmentType, number>();
  const order: SegmentType[] = [];
  for (let i = 0; i < segments.length; i++) {
    const t = segments[i].type;
    const prev = map.get(t);
    if (prev === undefined) {
      map.set(t, 1);
      order.push(t);
    } else {
      map.set(t, prev + 1);
    }
  }
  return order.map((t) => {
    const meta = ORGAN_META[t] ?? { label: t, badgeBg: '#FFFFFF', role: 'Morphology organ' };
    return {
      type: t,
      label: meta.label,
      count: map.get(t) ?? 1,
      badgeBg: meta.badgeBg,
      role: meta.role,
    };
  });
}

export interface LiveActionInfo {
  tag: string;
  detail: string;
  bg: string;
  textColor: string;
}

export function describeLiveAction(data: CreatureInspectionData): LiveActionInfo {
  if (!data.alive) {
    return { tag: 'DECEASED', detail: 'Final specimen record', bg: '#FF2E93', textColor: '#000000' };
  }
  if (data.fearLevel > 0.28) {
    return {
      tag: 'FLEEING',
      detail: `Threat alert (${formatPct(data.fearLevel, 0)}%)`,
      bg: '#FF2E93',
      textColor: '#000000',
    };
  }
  if (data.huntTargetId !== null) {
    return {
      tag: 'HUNTING',
      detail: `Pursuing #${data.huntTargetId}`,
      bg: '#FF2E93',
      textColor: '#000000',
    };
  }
  if (data.hostId !== null && Number.isFinite(data.hostId)) {
    return {
      tag: 'SIPHONING',
      detail: `Attached to #${data.hostId}`,
      bg: '#FF2E93',
      textColor: '#000000',
    };
  }
  if (Number.isFinite(data.mateWaitTicks) && data.mateWaitTicks > 0) {
    return {
      tag: 'COURTING',
      detail: `Seeking mate (${Math.round(data.mateWaitTicks)}t)`,
      bg: '#FFE600',
      textColor: '#000000',
    };
  }
  if (data.lastSpecial < -0.35) {
    return {
      tag: 'TORPOR',
      detail: 'Energy-saving stillness',
      bg: '#FFF6B3',
      textColor: '#000000',
    };
  }
  if (data.lastSpecial > 0.35) {
    return {
      tag: 'BIO-PULSE',
      detail: 'Active glow & symbiosis',
      bg: '#FFE600',
      textColor: '#000000',
    };
  }
  if (data.isMigrating) {
    return {
      tag: 'MIGRATING',
      detail: `${data.migrationReason.toUpperCase()} (${data.migrationTimer}t)`,
      bg: '#FFE600',
      textColor: '#000000',
    };
  }
  if (data.lastBurst > 0.25) {
    return {
      tag: 'SPRINTING',
      detail: `Burst +${formatPct(data.lastBurst, 0)}%`,
      bg: '#FFE600',
      textColor: '#000000',
    };
  }
  if (data.lastBurst < -0.25) {
    return {
      tag: 'STALKING',
      detail: `Stealth ${formatPct(-data.lastBurst, 0)}%`,
      bg: '#FFF6B3',
      textColor: '#000000',
    };
  }
  const eatNeuron = data.neurons.find((n) => n.id === FIRST_MOTOR_ID + 2);
  const eatVal = eatNeuron && Number.isFinite(eatNeuron.value) ? eatNeuron.value : 0;
  if ((eatVal > 0.15 || data.ticksSinceLastMeal === 0) && data.dietKind !== 'carnivore') {
    return {
      tag: 'GRAZING',
      detail: 'Foraging local flora',
      bg: '#FFFFFF',
      textColor: '#000000',
    };
  }
  if (Number.isFinite(data.gestationTimer) && data.gestationTimer > 0) {
    return {
      tag: 'GRAVID',
      detail: `Gestating (${Math.round(data.gestationTimer)}t)`,
      bg: '#FFE600',
      textColor: '#000000',
    };
  }
  return {
    tag: 'CRUISING',
    detail: data.strategyLabel,
    bg: '#FFFFFF',
    textColor: '#000000',
  };
}

const COMPACT_ACTION_LABELS: Record<string, string> = {
  FLEEING: 'FLEE',
  HUNTING: 'HUNT',
  SIPHONING: 'SIPHON',
  COURTING: 'COURT',
  TORPOR: 'TORPOR',
  'BIO-PULSE': 'PULSE',
  MIGRATING: 'MIGR',
  SPRINTING: 'SPRINT',
  STALKING: 'STALK',
  GRAZING: 'GRAZE',
  GRAVID: 'GRAVID',
};

export function getCompactActionBadge(
  data: CreatureInspectionData,
): { label: string; bg: string } | null {
  const info = describeLiveAction(data);
  const label = COMPACT_ACTION_LABELS[info.tag];
  if (!label) return null;
  return { label, bg: info.bg };
}

export interface ActiveNeuralSignal {
  id: number;
  label: string;
  value: number;
}

export function getTopActiveSignals(
  neurons: readonly InspectedNeuron[],
  sensorCount = 3,
  motorCount = 2,
): { sensors: ActiveNeuralSignal[]; motors: ActiveNeuralSignal[] } {
  const sensorCands: ActiveNeuralSignal[] = [];
  const motorCands: ActiveNeuralSignal[] = [];
  for (let i = 0; i < neurons.length; i++) {
    const n = neurons[i];
    const val = Number.isFinite(n.value) ? n.value : 0;
    if (n.kind === 'sensor') {
      sensorCands.push({
        id: n.id,
        label: SHORT_SENSOR_NAMES[n.id] ?? `S${n.id}`,
        value: val,
      });
    } else if (n.kind === 'motor') {
      const mIdx = n.id - FIRST_MOTOR_ID;
      motorCands.push({
        id: n.id,
        label: SHORT_MOTOR_NAMES[mIdx] ?? `M${mIdx}`,
        value: val,
      });
    }
  }
  const byMag = (a: ActiveNeuralSignal, b: ActiveNeuralSignal) => {
    const diff = Math.abs(b.value) - Math.abs(a.value);
    return Math.abs(diff) > 1e-6 ? diff : a.id - b.id;
  };
  sensorCands.sort(byMag);
  motorCands.sort(byMag);
  const hotSensors = sensorCands.filter((s) => Math.abs(s.value) > 0.05);
  const hotMotors = motorCands.filter((m) => Math.abs(m.value) > 0.05);
  return {
    sensors: (hotSensors.length > 0 ? hotSensors : sensorCands).slice(0, sensorCount),
    motors: (hotMotors.length > 0 ? hotMotors : motorCands).slice(0, motorCount),
  };
}
