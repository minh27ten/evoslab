import { memo, useRef, useState } from 'react';
import { Crosshair, Minimize2, X } from 'lucide-react';
import { SHORT_MOTOR_NAMES } from '../core/neuralLabels.ts';
import type { InspectedRelations } from '../core/terrariumObserver.ts';
import {
  describeLiveAction,
  finiteOrZero,
  formatFixed,
  formatPct,
  getTopActiveSignals,
  safeRatioPct,
  summarizeOrganCounts,
} from '../core/uiFormatters.ts';
import {
  FIRST_MOTOR_ID,
  MAX_HIDDEN_TIER1,
  MAX_HIDDEN_TIER2,
  MAX_SYNAPSES,
  MOTOR_LABELS,
} from '../engine/NeuralNet.ts';
import { TERRAIN_LABELS } from '../engine/Terrain.ts';
import type {
  CreatureInspectionData,
  LifeStage,
  LocomotionMode,
} from '../engine/types.ts';
import {
  BODY_PLAN_LABELS,
  CompactInspectorPill,
  DIET_LABELS,
} from './CompactInspectorPill.tsx';
import { MorphologyDiagram } from './MorphologyDiagram.tsx';
import { NeuralNetGraph } from './NeuralNetGraph.tsx';

export interface CreatureInspectorProps {
  data: CreatureInspectionData;
  relations?: InspectedRelations | null;
  prevInspectedId?: number | null;
  prevInspectedAlive?: boolean;
  heirChainCount?: number;
  followSelected: boolean;
  compact?: boolean;
  followHeir?: boolean;
  labMode?: boolean;
  tourLabel?: string | null;
  tourShortTag?: string | null;
  tourDwellPct?: number;
  bothDrawersOpen?: boolean;
  glassMode?: boolean;
  zIndexClass?: string;
  onBringToFront?: () => void;
  onToggleFollow: () => void;
  onToggleCompact?: () => void;
  onCompactWidthChange?: (width: number) => void;
  onToggleFollowHeir?: () => void;
  onOpenLabMode?: () => void;
  onNextTourShot?: () => void;
  onJumpToCreature?: (id: number) => void;
  onJumpBack?: () => void;
  onSelectFittest: () => void;
  onClose: () => void;
}

const STAGE_LABELS: Record<LifeStage, { label: string; bg: string }> = {
  juvenile: { label: 'JUVENILE', bg: '#FFF6B3' },
  adult: { label: 'ADULT', bg: '#FFE600' },
  elder: { label: 'ELDER', bg: '#FFFFFF' },
};

const LOCOMOTION_LABELS: Record<LocomotionMode, string> = {
  undulate: 'UNDULATE',
  crawl_stride: 'CRAWL STRIDE',
  jet_pulse: 'JET PULSE',
  wing_glide: 'WING GLIDE',
  radial_spin: 'RADIAL SPIN',
  pseudopod: 'PSEUDOPOD',
  cilia_glide: 'CILIA GLIDE',
  drift_sail: 'DRIFT SAIL',
  peristaltic_crawl: 'PERISTALTIC',
  hydro_hop: 'HYDRO HOP',
  anchor_tether: 'ANCHOR TETHER',
  pulse_beat: 'PULSE BEAT',
};

type InspectorTab = 'simple' | 'both' | 'gen' | 'neat';

function renderSpectrumRow(
  leftLabel: string,
  rightLabel: string,
  ratio01: number,
  detail?: string,
) {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio01) ? ratio01 : 0.5));
  const pct = clamped * 100;
  return (
    <div className="space-y-0.5 text-[10px]" key={`${leftLabel}-${rightLabel}`}>
      <div className="flex items-center justify-between gap-1 font-bold">
        <span>{leftLabel}</span>
        {detail && <span className="text-[10px] text-black">{detail}</span>}
        <span>{rightLabel}</span>
      </div>
      <div className="relative h-2 border border-black bg-[#FFF6B3]">
        <div
          className="absolute top-0 bottom-0 left-1/2 w-[1px] bg-black"
          aria-hidden="true"
        />
        <div
          className="absolute top-[-1px] bottom-[-1px] w-2 bg-[#FF2E93] border border-black"
          style={{ left: `calc(${pct.toFixed(1)}% - 4px)` }}
        />
      </div>
    </div>
  );
}

export const CreatureInspector = memo(function CreatureInspector({
  data,
  relations = null,
  prevInspectedId = null,
  prevInspectedAlive = false,
  heirChainCount = 0,
  followSelected,
  compact = false,
  followHeir = true,
  labMode = true,
  tourLabel = null,
  tourShortTag = null,
  tourDwellPct = 0,
  bothDrawersOpen = false,
  glassMode = false,
  zIndexClass = 'z-30',
  onBringToFront,
  onToggleFollow,
  onToggleCompact,
  onCompactWidthChange,
  onToggleFollowHeir,
  onOpenLabMode,
  onNextTourShot,
  onJumpToCreature,
  onJumpBack,
  onSelectFittest,
  onClose,
}: CreatureInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>(() => (labMode ? 'both' : 'simple'));
  const tabRefs = useRef<Record<InspectorTab, HTMLButtonElement | null>>({
    simple: null,
    both: null,
    gen: null,
    neat: null,
  });

  const diet = DIET_LABELS[data.dietKind];
  const stage = STAGE_LABELS[data.lifeStage];
  const energyPct = safeRatioPct(data.energy, Math.max(1e-6, data.maxEnergy));
  const healthPct = Math.max(0, Math.min(100, finiteOrZero(data.health) * 100));
  const agePct = safeRatioPct(data.age, Math.max(1e-6, data.maxAge));
  const hue = Math.round(Number.isFinite(data.genome.hue) ? data.genome.hue : 0);

  if (compact) {
    return (
      <CompactInspectorPill
        data={data}
        hue={hue}
        energyPct={energyPct}
        followSelected={followSelected}
        followHeir={followHeir}
        heirChainCount={heirChainCount}
        tourLabel={tourLabel}
        tourShortTag={tourShortTag}
        tourDwellPct={tourDwellPct}
        bothDrawersOpen={bothDrawersOpen}
        glassMode={glassMode}
        zIndexClass={zIndexClass}
        onBringToFront={onBringToFront}
        onToggleFollow={onToggleFollow}
        onToggleCompact={onToggleCompact}
        onWidthChange={onCompactWidthChange}
        onToggleFollowHeir={onToggleFollowHeir}
        onNextTourShot={onNextTourShot}
        onClose={onClose}
      />
    );
  }

  const secHue = Math.round(
    (((hue + (Number.isFinite(data.genome.secondaryHueOffset) ? data.genome.secondaryHueOffset : 0)) %
      360) +
      360) %
      360,
  );
  const somaR = Math.max(8, finiteOrZero(data.genome.baseSize) * 11);
  const organChips = summarizeOrganCounts(data.genome.segments);
  const liveAction = describeLiveAction(data);
  const thought = getTopActiveSignals(data.neurons, 3, 2);

  const totalHidden = data.hiddenTier1Count + data.hiddenTier2Count;
  const isPrimordial =
    totalHidden === 0 &&
    data.genome.segments.length <= 4 &&
    data.genome.patternKind === 'solid' &&
    data.genome.limbCount === 0 &&
    data.geneticDistanceFromFounder < 0.04;

  const guildScale =
    finiteOrZero(data.traits.upkeepScale) ||
    (data.dietKind === 'carnivore' ? 0.58 : data.dietKind === 'omnivore' ? 0.83 : 1.0);
  const metaRate = Math.max(0.2, Math.min(3.0, finiteOrZero(data.genome.metabolicRate) || 1.0));
  const rawTotalUpkeep = Math.max(1e-6, finiteOrZero(data.traits.baseUpkeep));
  const brainCostPerTick = Math.min(
    rawTotalUpkeep,
    Math.max(0, finiteOrZero(data.neuralUpkeep) * metaRate * guildScale),
  );
  const bodyCostPerTick = Math.max(0, rawTotalUpkeep - brainCostPerTick);
  const brainSharePct = (brainCostPerTick / rawTotalUpkeep) * 100;
  const autonomyPct = Math.round(Math.max(0, Math.min(100, (1 - finiteOrZero(data.reflexScale)) * 100)));

  const parentText =
    data.parentIds.length === 0
      ? 'F1 Founder'
      : data.parentIds.map((pid) => `#${pid}`).join(' x ');

  const motorNeurons = data.neurons
    .filter((n) => n.kind === 'motor')
    .sort((a, b) => a.id - b.id);

  const isSimpleView = activeTab === 'simple';
  const showFullChrome = labMode || !isSimpleView;
  const friendlyStage =
    data.lifeStage === 'juvenile'
      ? 'Young'
      : data.lifeStage === 'elder'
        ? 'Elder'
        : 'Adult';
  const friendlyLocomotion = LOCOMOTION_LABELS[data.locomotionMode]
    .toLowerCase()
    .replace('_', ' ');
  const friendlyBodyPlan = BODY_PLAN_LABELS[data.bodyPlan].toLowerCase();
  const plainActionDetail = liveAction.detail.replace(/\s*\([Kr]-sel\)/gi, '');
  const friendlySummary = `${diet.label} (${friendlyBodyPlan} body) moving by ${friendlyLocomotion}. Currently ${plainActionDetail.toLowerCase()}.`;

  return (
    <aside
      aria-label="Organism Inspector"
      onMouseDown={onBringToFront}
      className={`absolute left-3 top-3 ${showFullChrome ? 'w-[392px]' : 'w-[330px]'} ${
        bothDrawersOpen
          ? 'max-w-[min(392px,calc(50%-18px))] 2xl:max-w-[calc(100%-24px)]'
          : 'max-w-[calc(100%-24px)]'
      } max-h-[calc(100%-24px)] es-panel-contain es-focus-inset overflow-hidden bg-white border-4 border-black brutal-shadow-lg ${zIndexClass} flex flex-col`}
      data-testid="creature-inspector"
    >
      {/* Identity Header */}
      <div className="bg-[#FFE600] border-b-4 border-black px-2.5 py-2 flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <span
            className="w-3 h-3 border-2 border-black shrink-0 inline-block"
            style={{ background: `hsl(${hue}, 80%, 56%)` }}
          />
          <strong className="text-xs font-bold whitespace-nowrap" data-testid="inspector-creature-id">
            #{data.id}
          </strong>
          <span
            className="border-2 border-black px-1 py-0 text-[10px] font-bold uppercase shrink-0 text-black"
            style={{ background: diet.bg }}
          >
            {diet.label.slice(0, 4)}
          </span>
          <span className="border border-black bg-white px-1 py-0 text-[10px] font-bold shrink-0">
            F{data.genome.generation}
          </span>
          <span className="text-[10px] font-bold truncate min-w-0" data-testid="inspector-species">
            {data.speciesId}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {prevInspectedId !== null && prevInspectedAlive && onJumpBack && (
            <button
              type="button"
              className="brutal-btn-sm min-h-[24px] min-w-[24px] bg-white bg-dark-focus text-black px-1.5 py-0.5 text-[10px] font-bold inline-flex items-center justify-center"
              onClick={onJumpBack}
              data-testid="btn-inspector-back"
              title={`Back to #${prevInspectedId}`}
              aria-label={`Back to organism #${prevInspectedId}`}
            >
              ←
            </button>
          )}
          <button
            type="button"
            className={`brutal-btn-sm min-h-[24px] px-1.5 py-0.5 text-[10px] font-bold inline-flex items-center gap-1 ${
              followSelected ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white bg-dark-focus text-black'
            }`}
            onClick={onToggleFollow}
            disabled={!data.alive}
            aria-pressed={followSelected}
            data-testid="btn-follow-creature"
            title={data.alive ? 'Lock camera to follow this organism' : 'Cannot follow deceased organism'}
          >
            <Crosshair className="w-3 h-3" aria-hidden="true" />
            <span>{followSelected ? 'FOLLOWING' : 'FOLLOW'}</span>
          </button>
          {showFullChrome && onToggleFollowHeir && (
            <button
              type="button"
              className={`brutal-btn-sm min-h-[24px] px-1.5 py-0.5 text-[10px] font-bold ${
                followHeir ? 'bg-[#FFE600] bg-dark-focus text-black' : 'bg-white bg-dark-focus text-black'
              }`}
              onClick={onToggleFollowHeir}
              aria-pressed={followHeir}
              data-testid="btn-follow-heir"
              title="Auto-handoff Follow camera to offspring or nearest kin when organism dies"
            >
              HEIR{heirChainCount > 0 ? ` ·${heirChainCount}` : ''}
            </button>
          )}
          {onToggleCompact && (
            <button
              type="button"
              className="brutal-btn-sm min-h-[24px] min-w-[24px] bg-white bg-dark-focus text-black p-1 inline-flex items-center justify-center"
              onClick={onToggleCompact}
              data-testid="btn-inspector-compact"
              aria-label="Minimize Inspector to mini badge"
              title="Minimize to mini specimen badge"
            >
              <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="brutal-btn-sm min-h-[24px] min-w-[24px] bg-white bg-dark-focus text-black p-1 inline-flex items-center justify-center"
            onClick={onClose}
            data-testid="btn-close-inspector"
            aria-label="Close Organism Inspector"
            title="Close Inspector (Escape)"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Compact Live Vitals & Action Ribbon (full view only) */}
      {showFullChrome && (
      <div className="bg-white border-b-[3px] border-black px-2.5 py-1.5 space-y-1.5 text-[10px] font-bold tabular-nums shrink-0">
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1 min-w-0">
            <span
              className="border-2 border-black px-1.5 py-0 text-[10px] uppercase shrink-0"
              style={{ background: liveAction.bg, color: liveAction.textColor }}
            >
              {liveAction.tag}
            </span>
            {liveAction.tag === 'HUNTING' && data.huntTargetId !== null && relations?.huntTargetAlive && onJumpToCreature ? (
              <span className="truncate text-[10px] text-black inline-flex items-center gap-1">
                <span>Pursuing</span>
                <button
                  type="button"
                  onClick={() => onJumpToCreature(data.huntTargetId!)}
                  data-testid="btn-jump-hunt-target"
                  className="border border-black bg-[#FFF6B3] hover:bg-[#FFE600] bg-dark-focus text-black px-1.5 min-h-[24px] inline-flex items-center text-[10px] font-bold cursor-pointer"
                  title={`Follow prey #${data.huntTargetId}`}
                >
                  #{data.huntTargetId} →
                </button>
              </span>
            ) : (
              <span className="truncate text-[10px] text-black">{liveAction.detail}</span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {data.gestationTimer > 0 &&
              (relations?.gestationMateId !== null &&
              relations?.gestationMateId !== undefined &&
              relations.gestationMateAlive &&
              onJumpToCreature ? (
                <button
                  type="button"
                  onClick={() => onJumpToCreature(relations.gestationMateId!)}
                  data-testid="inspector-gravid-badge"
                  title={`Jump to mate #${relations.gestationMateId}`}
                  className="border border-black bg-[#FFE600] hover:bg-[#FFF6B3] bg-dark-focus text-black px-1.5 min-h-[24px] inline-flex items-center text-[10px] cursor-pointer"
                >
                  GRAVID {data.gestationTimer}t
                </button>
              ) : (
                <span
                  className="border border-black bg-[#FFE600] text-black px-1 py-0 text-[10px]"
                  data-testid="inspector-gravid-badge"
                >
                  GRAVID {data.gestationTimer}t
                </span>
              ))}
            {(data.parasiteAttachTicks > 0 || data.hostId !== null) &&
              (data.hostId !== null && relations?.hostAlive && onJumpToCreature ? (
                <button
                  type="button"
                  onClick={() => onJumpToCreature(data.hostId!)}
                  data-testid="inspector-parasite-badge"
                  title={`Jump to host #${data.hostId}`}
                  className="border border-black bg-[#FF2E93] bg-pink-focus text-black px-1.5 min-h-[24px] inline-flex items-center text-[10px] cursor-pointer"
                >
                  PAR #{data.hostId} →
                </button>
              ) : (
                <span
                  className="border border-black bg-[#FF2E93] text-black px-1 py-0 text-[10px]"
                  data-testid="inspector-parasite-badge"
                >
                  PAR{data.hostId !== null ? ` #${data.hostId}` : ''}
                </span>
              ))}
            <span
              className="border border-black px-1 py-0 text-[10px] shrink-0"
              style={{ background: stage.bg }}
              data-testid="inspector-life-stage"
            >
              {stage.label}
              {data.lifeStage === 'juvenile' ? ` · ${formatPct(data.somaticMaturity, 0)}%` : ''}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-1.5 text-[10px]">
          <div className="space-y-0.5">
            <div className="flex items-center justify-between">
              <span>ENG</span>
              <span>{formatFixed(energyPct, 0)}%</span>
            </div>
            <div className="h-2 border border-black bg-[#FFF6B3]">
              <div
                className={`h-full ${data.starving ? 'bg-[#FF2E93]' : 'bg-[#34d399]'}`}
                style={{ width: `${energyPct}%` }}
              />
            </div>
          </div>
          <div className="space-y-0.5" data-testid="inspector-health-bar">
            <div className="flex items-center justify-between">
              <span>HP</span>
              <span>{formatFixed(healthPct, 0)}%</span>
            </div>
            <div className="h-2 border border-black bg-[#FFF6B3]">
              <div
                className={`h-full ${healthPct < 35 ? 'bg-[#FF2E93]' : healthPct < 65 ? 'bg-[#FFE600]' : 'bg-[#34d399]'}`}
                style={{ width: `${healthPct}%` }}
              />
            </div>
          </div>
          <div className="space-y-0.5">
            <div className="flex items-center justify-between">
              <span>AGE</span>
              <span>{formatFixed(agePct, 0)}%</span>
            </div>
            <div className="h-2 border border-black bg-[#FFF6B3]">
              <div className="h-full bg-[#FFE600]" style={{ width: `${agePct}%` }} />
            </div>
          </div>
          <div className="space-y-0.5" data-testid="inspector-gut-health">
            <div className="flex items-center justify-between gap-1">
              <span>GUT</span>
              <span
                className={`border border-black px-1 text-[10px] uppercase leading-tight ${
                  data.pathogenLoad > 0.15
                    ? 'bg-[#FF2E93] text-black'
                    : data.immunity > 0.25
                      ? 'bg-[#FFE600] text-black'
                      : 'bg-white text-black'
                }`}
              >
                {data.pathogenLoad > 0.15
                  ? `INF ${formatPct(data.pathogenLoad, 0)}%${data.pathogenStrain > 0 ? ` #${(data.pathogenStrain & 0xff).toString(16).padStart(2, '0')}` : ''}`
                  : data.immunity > 0.25
                    ? `IMM ${formatPct(data.immunity, 0)}%${data.immuneStrain > 0 ? ` #${(data.immuneStrain & 0xff).toString(16).padStart(2, '0')}` : ''}`
                    : 'OK'}
              </span>
            </div>
            <div className="h-2 border border-black bg-[#FFF6B3]">
              <div
                className="h-full bg-[#FFE600]"
                style={{ width: `${safeRatioPct(data.gutFill, Math.max(1, data.gutCapacity))}%` }}
              />
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Focus Tab Bar (shown in Lab Mode or after opening DNA & Brain) */}
      {showFullChrome && (
      <div
        role="tablist"
        aria-label="Inspector view"
        className="grid grid-cols-4 gap-1 bg-[#FFF6B3] border-b-[3px] border-black p-1.5 shrink-0"
      >
        {(
          [
            { id: 'simple', label: 'OVERVIEW', testId: 'inspector-tab-simple' },
            { id: 'both', label: 'BOTH', testId: 'inspector-tab-both' },
            { id: 'gen', label: 'GEN LAB', testId: 'inspector-tab-gen' },
            { id: 'neat', label: 'BRAIN', testId: 'inspector-tab-neat' },
          ] as const
        ).map((tab, idx, allTabs) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => {
                let nextIdx = -1;
                if (e.key === 'ArrowRight') nextIdx = (idx + 1) % allTabs.length;
                else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + allTabs.length) % allTabs.length;
                else if (e.key === 'Home') nextIdx = 0;
                else if (e.key === 'End') nextIdx = allTabs.length - 1;
                if (nextIdx >= 0) {
                  e.preventDefault();
                  const nextTab = allTabs[nextIdx].id;
                  setActiveTab(nextTab);
                  tabRefs.current[nextTab]?.focus();
                }
              }}
              data-testid={tab.testId}
              className={`brutal-btn-sm min-h-[24px] py-1 px-1 text-[10px] font-bold text-center ${
                selected ? 'es-yellow-on-black bg-black bg-dark-focus text-[#FFE600]' : 'bg-white bg-dark-focus text-black'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      )}

      {/* Scrollable Core Body */}
      <div
        role={showFullChrome ? 'tabpanel' : undefined}
        tabIndex={0}
        className="p-2.5 bg-[#FFF6B3] space-y-2.5 flex-1 min-h-0 overflow-y-auto"
      >
        {!data.alive && (
          <div className="border-[3px] border-black bg-[#FF2E93] text-black p-2 flex items-center justify-between gap-2 text-[11px] font-bold">
            <span>Organism deceased (final record).</span>
            <button
              type="button"
              className="brutal-btn-sm bg-white bg-dark-focus text-black px-2 py-0.5 text-[10px] font-bold shrink-0"
              onClick={onSelectFittest}
            >
              Pick Fittest
            </button>
          </div>
        )}

        {/* PLAIN-LANGUAGE OVERVIEW (Watch Mode default) */}
        {isSimpleView && (
          <section
            data-testid="inspector-simple-overview"
            className="border-[3px] border-black bg-white brutal-shadow-sm p-3 space-y-2.5 text-[11px]"
          >
            <div className="flex flex-wrap items-center gap-1.5 font-bold">
              <span
                className="border-2 border-black px-1.5 py-0.5 text-[10px] uppercase"
                style={{ background: diet.bg }}
              >
                {diet.label}
              </span>
              <span
                className="border-2 border-black px-1.5 py-0.5 text-[10px]"
                style={{ background: stage.bg }}
                data-testid="inspector-life-stage"
              >
                {friendlyStage}
              </span>
              <span className="border border-black bg-[#FFF6B3] px-1.5 py-0.5 text-[10px]">
                Gen {data.genome.generation}
              </span>
            </div>

            <div className="border-2 border-black bg-[#FFF6B3] p-2 space-y-1">
              <div className="text-[10px] font-bold uppercase tracking-wide">
                What it is doing
              </div>
              <div className="flex items-center gap-1.5 font-bold">
                <span
                  className="border border-black px-1.5 py-0 text-[10px] uppercase shrink-0"
                  style={{ background: liveAction.bg, color: liveAction.textColor }}
                >
                  {liveAction.tag}
                </span>
                <span className="truncate">{plainActionDetail}</span>
              </div>
              <p className="text-[11px] font-normal leading-snug pt-0.5">
                {friendlySummary}
              </p>
            </div>

            {!showFullChrome && (
              <div className="space-y-1.5 font-bold tabular-nums text-[10px]">
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between">
                    <span>Energy</span>
                    <span>{formatFixed(energyPct, 0)}%</span>
                  </div>
                  <div className="h-2.5 border-2 border-black bg-[#FFF6B3]">
                    <div
                      className={`h-full ${data.starving ? 'bg-[#FF2E93]' : 'bg-[#34d399]'}`}
                      style={{ width: `${energyPct}%` }}
                    />
                  </div>
                </div>
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between">
                    <span>Health</span>
                    <span>{formatFixed(healthPct, 0)}%</span>
                  </div>
                  <div className="h-2.5 border-2 border-black bg-[#FFF6B3]">
                    <div
                      className={`h-full ${healthPct < 35 ? 'bg-[#FF2E93]' : healthPct < 65 ? 'bg-[#FFE600]' : 'bg-[#34d399]'}`}
                      style={{ width: `${healthPct}%` }}
                    />
                  </div>
                </div>
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between">
                    <span>Age</span>
                    <span>{formatFixed(agePct, 0)}%</span>
                  </div>
                  <div className="h-2.5 border-2 border-black bg-[#FFF6B3]">
                    <div className="h-full bg-[#FFE600]" style={{ width: `${agePct}%` }} />
                  </div>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setActiveTab('both');
                onOpenLabMode?.();
              }}
              data-testid="btn-inspector-open-lab"
              className="w-full brutal-btn-sm min-h-[24px] bg-[#FFE600] bg-dark-focus text-black px-2.5 py-1.5 text-[11px] font-bold text-center"
            >
              {labMode ? 'Open DNA & Brain' : 'Open DNA & Brain (Lab)'}
            </button>
          </section>
        )}

        {/* CORE 1: GEN -> PHENOTYPE */}
        {(activeTab === 'both' || activeTab === 'gen') && (
          <section className="border-[3px] border-black bg-white brutal-shadow-sm p-2.5 space-y-2 text-[11px] font-bold tabular-nums">
            <div className="flex items-center justify-between gap-2">
              <span className="bg-[#FFE600] border-2 border-black px-1.5 py-0.5 text-[10px]">
                [01] GEN · DNA → PHENOTYPE
              </span>
              <span
                className={`border border-black px-1.5 py-0.5 text-[10px] uppercase ${
                  isPrimordial ? 'bg-[#FFF6B3] text-black' : 'bg-[#FF2E93] text-black'
                }`}
              >
                {isPrimordial ? 'PRIMORDIAL' : `EVOLVED Δ${formatFixed(data.geneticDistanceFromFounder, 2)}`}
              </span>
            </div>

            <div className="flex items-start gap-2.5">
              <MorphologyDiagram data={data} hue={hue} secHue={secHue} somaR={somaR} />

              <div className="flex-1 min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1 text-[10px]">
                  <span
                    className="border border-black bg-[#FFE600] px-1.5 py-0.5 uppercase"
                    data-testid="inspector-body-plan"
                  >
                    {BODY_PLAN_LABELS[data.bodyPlan]}
                  </span>
                  <span
                    className="border border-black bg-[#FFF6B3] px-1.5 py-0.5 uppercase"
                    data-testid="inspector-locomotion"
                  >
                    {LOCOMOTION_LABELS[data.locomotionMode]}
                  </span>
                  <span className="border border-black bg-white px-1 py-0.5 uppercase">
                    {data.genome.patternKind} · {data.genome.symmetryOrder}x · {data.genome.limbCount}L
                  </span>
                </div>

                <div className="flex flex-wrap gap-1">
                  {organChips.map((chip) => (
                    <span
                      key={chip.type}
                      title={chip.role}
                      className="border border-black px-1 py-0 text-[10px] font-bold"
                      style={{ background: chip.badgeBg }}
                    >
                      {chip.count > 1 ? `${chip.count}× ${chip.label}` : chip.label}
                    </span>
                  ))}
                </div>

                <div className="text-[10px] text-black">
                  ATK {formatFixed(data.attackPower, 2)} / DEF {formatFixed(data.defensePower, 2)} · Mass{' '}
                  {formatFixed(data.traits.mass, 2)} · Armor {formatPct(data.traits.armorFactor, 0)}%
                </div>
              </div>
            </div>

            {/* 3 Anatomy Tug-of-War Spectra */}
            <div
              className="border-2 border-black bg-[#FFF6B3] p-2 space-y-1.5"
              data-testid="inspector-anatomy-tradeoffs"
            >
              <div className="flex items-center justify-between text-[10px] uppercase tracking-wider">
                <span>Anatomy Spectra</span>
                <span className="border border-black bg-white px-1 text-[10px]">
                  FOV {data.fovDegrees}° · T{formatFixed(data.trophicLevel, 1)}
                </span>
              </div>
              {renderSpectrumRow(
                'Short Gut',
                'Long Gut',
                data.genome.gutLength,
                `P${formatFixed(data.traits.plantDigestFactor, 2)}/M${formatFixed(data.traits.meatDigestFactor, 2)}`,
              )}
              {renderSpectrumRow('Molars', 'Fangs', data.genome.dentition)}
              {renderSpectrumRow('Wide Eyes', 'Binocular', data.genome.eyePlacement)}
            </div>

            {/* Visual Habitat & Strategy Bars */}
            <div
              className="border-2 border-black bg-[#FFF6B3] p-2 space-y-1.5"
              data-testid="inspector-niche-genes"
            >
              <div className="flex items-center justify-between text-[10px]">
                <span className="uppercase tracking-wider">Niche &amp; Survival Strategy</span>
                <span className="border border-black bg-[#FFE600] px-1 text-[10px] uppercase">
                  {TERRAIN_LABELS[data.currentTerrain]} · {data.niche}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-x-2.5 gap-y-1 text-[10px]">
                {[
                  { label: 'Aquatic', val: data.genome.aquaticAdaptation, col: '#FFE600' },
                  { label: 'Camouflage', val: data.genome.camouflage, col: '#FFE600' },
                  { label: 'Arid Tol.', val: data.genome.aridTolerance, col: '#FFE600' },
                  { label: 'Thermal', val: data.genome.thermalTolerance, col: '#FFE600' },
                  { label: 'Detritivory', val: data.genome.detritivory, col: '#FF2E93' },
                  { label: 'Photosynth', val: data.genome.photosynthesis, col: '#FF2E93' },
                  { label: 'Dormancy', val: data.genome.dormancyTolerance, col: '#FF2E93' },
                  { label: 'Biolum', val: data.genome.bioluminescence, col: '#FF2E93' },
                  { label: 'Parasitism', val: data.genome.parasitism, col: '#FF2E93' },
                ].map((item) => {
                  const pct = safeRatioPct(item.val, 1);
                  return (
                    <div key={item.label} className="space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span>{item.label}</span>
                        <span>{pct.toFixed(0)}%</span>
                      </div>
                      <div className="h-1.5 border border-black bg-white">
                        <div className="h-full" style={{ width: `${pct}%`, background: item.col }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Body vs Brain Upkeep Split Bar */}
            <div
              className="border-2 border-black bg-white p-2 space-y-1 text-[10px]"
              data-testid="inspector-upkeep-split"
            >
              <div className="flex items-center justify-between gap-2">
                <span>Body {formatFixed(bodyCostPerTick, 3)} E/t</span>
                <span className="text-[#B8005C]">
                  Brain {formatFixed(brainCostPerTick, 4)} E/t ({formatFixed(brainSharePct, 1)}%)
                </span>
              </div>
              <div className="h-2.5 border border-black bg-[#FFF6B3] flex overflow-hidden">
                <div
                  className="h-full bg-[#FFE600]"
                  style={{ width: `${Math.max(0, 100 - brainSharePct)}%` }}
                />
                <div
                  className="h-full bg-[#FF2E93]"
                  style={{ width: `${Math.min(100, brainSharePct)}%` }}
                />
              </div>
            </div>

            {/* Expanded GEN Lab Extras */}
            {activeTab === 'gen' && (
              <>
                <div className="border-2 border-black bg-[#FFF6B3] p-2 space-y-1 text-[10px]">
                  <div className="uppercase tracking-wider">Behavioral &amp; Lineage Traits</div>
                  <div className="grid grid-cols-3 gap-1 text-[10px] text-center">
                    <div className="border border-black bg-white py-0.5" title="Sociality (flocking attraction)">SOC {formatPct(data.genome.sociality, 0)}%</div>
                    <div className="border border-black bg-white py-0.5" title="Caution (predator evasion bias)">CAU {formatPct(data.genome.caution, 0)}%</div>
                    <div className="border border-black bg-white py-0.5" title="Exploration (roaming drive)">EXP {formatPct(data.genome.exploration, 0)}%</div>
                    <div className="border border-black bg-white py-0.5" title="Migration Drive (seasonal dispersal)">MIG {formatPct(data.genome.migrationDrive, 0)}%</div>
                    <div className="border border-black bg-white py-0.5" title="Crowd Tolerance (density stress limit)">TOL {formatPct(data.genome.crowdTolerance, 0)}%</div>
                    <div className="border border-black bg-white py-0.5" title="Starvation Endurance (fasting efficiency)">END {formatPct(data.genome.starvationEndurance, 0)}%</div>
                    <div className="border border-black bg-white py-0.5" title="Territoriality (home defense)">TER {formatPct(data.genome.territoriality, 0)}%</div>
                    <div className="border border-black bg-white py-0.5" title="Pack Coordination (group hunting/moving)">PCK {formatPct(data.genome.packCoordination, 0)}%</div>
                    <div className="border border-black bg-white py-0.5" title="Diet Plasticity (forage adaptability)">PLS {formatPct(data.genome.dietPlasticity, 0)}%</div>
                    <div className="border border-black bg-white py-0.5" title="Clutch Size (offspring per brood)">CLU {formatFixed(data.genome.clutchSize, 1)}</div>
                    <div className="border border-black bg-white py-0.5" title="Immune Investment (pathogen resistance)">IMM {formatPct(data.genome.immuneInvestment, 0)}%</div>
                    <div className="border border-black bg-white py-0.5" title="Somatic Maturity (growth completion)">MAT {formatPct(data.somaticMaturity, 0)}%</div>
                  </div>
                </div>

                <div className="border-2 border-black bg-white p-2 space-y-1 text-[10px]">
                  <div className="uppercase tracking-wider">
                    Organ Blueprint ({data.genome.segments.length} Segments)
                  </div>
                  <div className="space-y-0.5 max-h-32 overflow-y-auto pr-1">
                    {data.genome.segments.map((seg, idx) => (
                      <div
                        key={`${seg.id}-${idx}`}
                        className="flex items-center justify-between border border-black bg-[#FFF6B3] px-1.5 py-0.5 text-[10px]"
                      >
                        <span>
                          #{idx} {seg.type.replaceAll('_', ' ')}
                        </span>
                        <span title="Segment radius and specialization strength">
                          r={seg.radius.toFixed(2)} · p={seg.paramA.toFixed(2)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                  <div className="border-2 border-black bg-[#FFF6B3] p-1.5">
                    <div className="text-[10px] uppercase">Parents / Kin</div>
                    <div className="flex flex-wrap items-center gap-1">
                      {data.parentIds.length === 0 ? (
                        <span>{parentText}</span>
                      ) : (
                        data.parentIds.map((pid) => {
                          const isAlive = Boolean(
                            relations?.aliveParentIds.includes(pid) && onJumpToCreature,
                          );
                          return isAlive ? (
                            <button
                              key={pid}
                              type="button"
                              onClick={() => onJumpToCreature!(pid)}
                              data-testid={`btn-jump-parent-${pid}`}
                              className="border border-black bg-white hover:bg-[#FFE600] bg-dark-focus text-black px-1.5 min-h-[24px] inline-flex items-center text-[10px] font-bold cursor-pointer"
                              title={`Follow parent #${pid}`}
                            >
                              #{pid}→
                            </button>
                          ) : (
                            <span
                              key={pid}
                              className="border border-dashed border-black bg-[#FFF6B3] text-black px-1 py-0 text-[10px] font-bold"
                            >
                              #{pid}†
                            </span>
                          );
                        })
                      )}
                      <span>· {data.lineageAliveCount} alive</span>
                    </div>
                  </div>
                  <div className="border-2 border-black bg-[#FFF6B3] p-1.5">
                    <div className="text-[10px] uppercase">Offspring / Kills</div>
                    <div>{data.offspringCount} / {data.kills}</div>
                  </div>
                  <div className="border-2 border-black bg-[#FFF6B3] p-1.5">
                    <div className="text-[10px] uppercase">Symbiosis / Seeds</div>
                    <div>Sym {data.symbiosisCount} · Seeds {formatFixed(data.gutSeeds, 2)}</div>
                  </div>
                  <div className="border-2 border-black bg-[#FFF6B3] p-1.5">
                    <div className="text-[10px] uppercase">Mut Rate / Speed</div>
                    <div>{formatPct(data.genome.mutationRate, 1)}% · {formatFixed(data.speed, 2)}</div>
                  </div>
                  <div className="border-2 border-black bg-[#FFF6B3] p-1.5 col-span-2">
                    <div className="text-[10px] uppercase">Spatial / Refuge / Aversion Memory</div>
                    <div>
                      Home {formatPct(data.homeStrength, 0)}% · Ref {formatPct(data.refugeStrength, 0)}% ·
                      Avert {data.aversionTimer > 0 ? `${data.aversionTimer}t (${Math.round(data.aversionHue)}°)` : 'None'}
                    </div>
                  </div>
                </div>
              </>
            )}
          </section>
        )}

        {/* CORE 2: NEAT -> BRAIN & BEHAVIOR */}
        {(activeTab === 'both' || activeTab === 'neat') && (
          <section className="border-[3px] border-black bg-white brutal-shadow-sm p-2.5 space-y-2 text-[11px] font-bold tabular-nums">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <span className="bg-[#FFE600] border-2 border-black px-1.5 py-0.5 text-[10px] shrink-0">
                [02] NEAT · LIVE BRAIN
              </span>
              <span className="text-[10px] font-bold">
                T1 {data.hiddenTier1Count}/{MAX_HIDDEN_TIER1} · T2 {data.hiddenTier2Count}/{MAX_HIDDEN_TIER2} ·{' '}
                {data.enabledSynapseCount}/{MAX_SYNAPSES} S · D{data.neuralDepth}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1 border-2 border-black bg-[#FFF6B3] px-2 py-1 text-[10px]">
              <span>Brain {formatFixed(brainCostPerTick, 4)} E/t</span>
              <span>Autonomy {autonomyPct}%</span>
              <span>
                {data.recurrentSynapseCount} rec · {data.memoryNeuronCount} mem
              </span>
            </div>

            {/* Live Thought Stream */}
            <div
              className="border-2 border-black bg-white p-1.5 space-y-1 text-[10px]"
              data-testid="inspector-thought-stream"
            >
              <div className="flex flex-wrap items-center gap-1">
                <span className="bg-black text-[#FFE600] px-1 py-0 uppercase">SENSING</span>
                {thought.sensors.map((s) => (
                  <span
                    key={s.id}
                    className={`border border-black px-1 py-0 ${
                      s.value >= 0.25 ? 'bg-[#FFE600]' : s.value <= -0.25 ? 'bg-[#FF2E93]' : 'bg-[#FFF6B3]'
                    }`}
                  >
                    {s.label} {s.value >= 0 ? '+' : ''}
                    {s.value.toFixed(2)}
                  </span>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <span className="bg-[#FF2E93] text-black border border-black px-1 py-0 uppercase">
                  ACTING
                </span>
                {thought.motors.map((m) => (
                  <span
                    key={m.id}
                    className={`border border-black px-1 py-0 ${
                      m.value >= 0.25 ? 'bg-[#FFE600]' : m.value <= -0.25 ? 'bg-[#FF2E93]' : 'bg-[#FFF6B3]'
                    }`}
                  >
                    {m.label} {m.value >= 0 ? '+' : ''}
                    {m.value.toFixed(2)}
                  </span>
                ))}
              </div>
            </div>

            <NeuralNetGraph
              neurons={data.neurons}
              synapses={data.synapses}
              compactHeight={activeTab === 'both'}
            />

            {/* Expanded NEAT Lab Extras */}
            {activeTab === 'neat' && (
              <>
                <div className="border-2 border-black bg-[#FFF6B3] p-2 space-y-1.5 text-[10px]">
                  <div className="uppercase tracking-wider">All 8 Live Motor Channels</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {motorNeurons.map((m) => {
                      const idx = m.id - FIRST_MOTOR_ID;
                      const label = SHORT_MOTOR_NAMES[idx] ?? MOTOR_LABELS[idx] ?? `M${idx}`;
                      const val = finiteOrZero(m.value);
                      const isSigned = m.activation === 'tanh';
                      const pct = isSigned
                        ? Math.min(50, Math.abs(val) * 50)
                        : Math.min(100, Math.max(0, val * 100));
                      return (
                        <div key={m.id} className="border border-black bg-white p-1 space-y-0.5">
                          <div className="flex items-center justify-between text-[10px]">
                            <span>{label}</span>
                            <span>
                              {val >= 0 ? '+' : ''}
                              {val.toFixed(2)}
                            </span>
                          </div>
                          <div className="relative h-2 border border-black bg-[#FFF6B3]">
                            {isSigned ? (
                              <>
                                <div className="absolute top-0 bottom-0 left-1/2 w-[1px] bg-black" />
                                <div
                                  className={`absolute top-0 bottom-0 ${val >= 0 ? 'bg-[#FFE600]' : 'bg-[#FF2E93]'}`}
                                  style={{
                                    left: val >= 0 ? '50%' : `${50 - pct}%`,
                                    width: `${pct}%`,
                                  }}
                                />
                              </>
                            ) : (
                              <div className="h-full bg-[#FFE600]" style={{ width: `${pct}%` }} />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="border-2 border-black bg-white p-2 space-y-1 text-[10px]">
                  <div className="uppercase tracking-wider">Brain Energy Economics</div>
                  <div className="grid grid-cols-2 gap-1 text-[10px]">
                    <div className="border border-black bg-[#FFF6B3] px-1.5 py-1">
                      Tier 1 / Tier 2: {data.hiddenTier1Count} / {data.hiddenTier2Count}
                    </div>
                    <div className="border border-black bg-[#FFF6B3] px-1.5 py-1">
                      Synapses: {data.enabledSynapseCount} / {MAX_SYNAPSES}
                    </div>
                    <div className="border border-black bg-[#FFF6B3] px-1.5 py-1">
                      Raw Brain Cost: {formatFixed(data.neuralUpkeep, 4)} E/t
                    </div>
                    <div className="border border-black bg-[#FFF6B3] px-1.5 py-1">
                      Spinal Reflex: {100 - autonomyPct}%
                    </div>
                  </div>
                </div>
              </>
            )}
          </section>
        )}
      </div>
    </aside>
  );
});
