import { memo, useEffect, useRef } from 'react';
import { Crosshair, X } from 'lucide-react';
import { getCompactActionBadge } from '../core/uiFormatters.ts';
import type { BodyPlan, CreatureInspectionData, DietKind } from '../engine/types.ts';

export const DIET_LABELS: Record<DietKind, { label: string; bg: string }> = {
  herbivore: { label: 'Herbivore', bg: '#34d399' },
  omnivore: { label: 'Omnivore', bg: '#FFE600' },
  carnivore: { label: 'Carnivore', bg: '#FF2E93' },
};

export const BODY_PLAN_LABELS: Record<BodyPlan, string> = {
  serpent: 'SERPENT',
  arthropod: 'ARTHROPOD',
  medusa: 'MEDUSA',
  manta: 'MANTA',
  echinoderm: 'ECHINODERM',
  amoeboid: 'AMOEBOID',
  cephalopod: 'CEPHALOPOD',
  crustacean: 'CRUSTACEAN',
  ciliate: 'CILIATE',
  siphonophore: 'SIPHONOPHORE',
  trilobite: 'TRILOBITE',
  nautilus: 'NAUTILUS',
  radiolarian: 'RADIOLARIAN',
  leviathan: 'LEVIATHAN',
  rotifer: 'ROTIFER',
  salp: 'SALP',
  annelid: 'ANNELID',
  crinoid: 'CRINOID',
  eurypterid: 'EURYPTERID',
  comb_jelly: 'COMB JELLY',
};

export interface CompactInspectorPillProps {
  data: CreatureInspectionData;
  hue: number;
  energyPct: number;
  followSelected: boolean;
  followHeir: boolean;
  heirChainCount?: number;
  tourLabel: string | null;
  tourShortTag?: string | null;
  tourDwellPct?: number;
  bothDrawersOpen?: boolean;
  glassMode?: boolean;
  zIndexClass: string;
  onBringToFront?: () => void;
  onToggleFollow: () => void;
  onToggleCompact?: () => void;
  onWidthChange?: (width: number) => void;
  onToggleFollowHeir?: () => void;
  onNextTourShot?: () => void;
  onClose: () => void;
}

export const CompactInspectorPill = memo(function CompactInspectorPill({
  data,
  hue,
  energyPct,
  followSelected,
  followHeir,
  heirChainCount = 0,
  tourLabel,
  tourShortTag = null,
  tourDwellPct = 0,
  bothDrawersOpen = false,
  glassMode = false,
  zIndexClass,
  onBringToFront,
  onToggleFollow,
  onToggleCompact,
  onWidthChange,
  onToggleFollowHeir,
  onNextTourShot,
  onClose,
}: CompactInspectorPillProps) {
  const pillRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = pillRef.current;
    if (!el || !onWidthChange) return;
    const report = () => onWidthChange(el.getBoundingClientRect().width);
    report();
    if (typeof ResizeObserver === 'undefined') {
      return () => onWidthChange(0);
    }
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => {
      ro.disconnect();
      onWidthChange(0);
    };
  }, [onWidthChange]);

  const diet = DIET_LABELS[data.dietKind];
  const hiddenCount = data.hiddenTier1Count + data.hiddenTier2Count;
  const compactAction = !tourLabel && !bothDrawersOpen ? getCompactActionBadge(data) : null;
  const widthLimitClass =
    bothDrawersOpen && !glassMode
      ? 'max-w-[calc(100%-404px)]'
      : glassMode
        ? 'max-w-[calc(100%-336px)]'
        : 'max-w-[calc(100%-24px)]';
  return (
    <aside
      ref={pillRef}
      aria-label="Organism Inspector Pill"
      onMouseDown={onBringToFront}
      data-testid="creature-inspector-compact"
      className={`absolute left-3 top-3 ${widthLimitClass} es-panel-contain es-focus-inset bg-white border-[3px] border-black brutal-shadow-sm ${zIndexClass} flex flex-nowrap overflow-hidden whitespace-nowrap items-center gap-1.5 px-2 py-1 text-[10px] font-bold tabular-nums select-none`}
    >
      <span
        className="w-2.5 h-2.5 border border-black shrink-0 inline-block"
        style={{ background: `hsl(${hue}, 80%, 56%)` }}
      />
      <span className="shrink-0" data-testid="inspector-creature-id">#{data.id}</span>
      <span
        className="border border-black px-1 py-0 uppercase text-[10px] text-black shrink-0"
        style={{ background: diet.bg }}
      >
        {diet.label.slice(0, 4)}
      </span>
      <span
        className={`border border-black bg-[#FFF6B3] px-1 py-0 text-[10px] min-w-0 truncate ${
          bothDrawersOpen && !glassMode ? 'max-w-[92px]' : ''
        }`}
      >
        {BODY_PLAN_LABELS[data.bodyPlan]}
      </span>
      <span className="shrink-0">F{data.genome.generation}</span>
      {!bothDrawersOpen && (
        <span
          className="border border-black bg-[#FFF6B3] px-1 py-0 text-[10px] shrink-0"
          title={`${hiddenCount} hidden brain neurons`}
        >
          {hiddenCount}N
        </span>
      )}
      {data.alive ? (
        <span className="border border-black bg-[#FFE600] px-1 py-0 text-[10px] shrink-0">
          {energyPct.toFixed(0)}% E
        </span>
      ) : (
        <span className="border border-black bg-[#FF2E93] px-1 py-0 text-[10px] shrink-0">
          DECEASED
        </span>
      )}
      {tourLabel ? (
        <>
          <span
            data-testid="pill-tour-tag"
            className="border border-black bg-[#FFE600] px-1 py-0 text-[10px] shrink-0"
            title={tourLabel}
          >
            TOUR · {tourShortTag ?? 'LIVE'}
          </span>
          {onNextTourShot && (!bothDrawersOpen || glassMode) && (
            <button
              type="button"
              onClick={onNextTourShot}
              data-testid="btn-tour-next"
              title="Next Auto-Tour shot (N)"
              aria-label="Next Auto-Tour shot"
              className="brutal-btn-sm min-h-[24px] min-w-[24px] shrink-0 bg-white bg-dark-focus text-black px-1 py-0 text-[10px] font-bold inline-flex items-center justify-center"
            >
              »
            </button>
          )}
        </>
      ) : (
        compactAction && (
          <span
            data-testid="pill-live-action"
            className="border border-black px-1 py-0 text-[10px] text-black shrink-0"
            style={{ background: compactAction.bg }}
          >
            {compactAction.label}
          </span>
        )
      )}
      <button
        type="button"
        className={`brutal-btn-sm min-h-[24px] shrink-0 px-1.5 py-0 text-[10px] font-bold inline-flex items-center gap-1 ${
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
      {onToggleFollowHeir && (
        <button
          type="button"
          className={`brutal-btn-sm min-h-[24px] shrink-0 px-1.5 py-0 text-[10px] font-bold ${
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
          className="brutal-btn-sm min-h-[24px] shrink-0 bg-white bg-dark-focus text-black px-1.5 py-0 text-[10px] font-bold"
          onClick={onToggleCompact}
          data-testid="btn-inspector-expand"
          title="Expand full Organism Inspector"
        >
          DETAILS
        </button>
      )}
      <button
        type="button"
        className="brutal-btn-sm min-h-[24px] min-w-[24px] shrink-0 bg-white bg-dark-focus text-black p-0.5 inline-flex items-center justify-center"
        onClick={onClose}
        data-testid="btn-close-inspector"
        aria-label="Close Organism Inspector"
        title="Close Inspector (Escape)"
      >
        <X className="w-3 h-3" aria-hidden="true" />
      </button>
      {tourLabel && (
        <div className="pointer-events-none absolute left-0 right-0 bottom-0 h-[2px] bg-black">
          <div
            className="h-full bg-[#FF2E93]"
            style={{ width: `${Math.min(100, Math.max(0, tourDwellPct))}%` }}
          />
        </div>
      )}
    </aside>
  );
});
