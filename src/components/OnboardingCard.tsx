import { memo } from 'react';
import { Compass, Microscope, MousePointerClick, X } from 'lucide-react';

export interface OnboardingCardProps {
  forceVisible?: boolean;
  onToggleTour: () => void;
  onInspectCreature: () => void;
  onEnterLabMode: () => void;
  onDismiss: () => void;
}

export const OnboardingCard = memo(function OnboardingCard({
  forceVisible = false,
  onToggleTour,
  onInspectCreature,
  onEnterLabMode,
  onDismiss,
}: OnboardingCardProps) {
  return (
    <section
      aria-label="Quick start guide"
      data-testid="onboarding-card"
      className={`es-panel-contain es-focus-inset shrink-0 bg-[#FFF6B3] border-b-[3px] border-black px-2.5 py-1 items-center justify-between gap-2 text-[11px] text-black select-none ${
        forceVisible ? 'flex flex-wrap' : 'hidden min-[1200px]:flex'
      }`}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 flex-1 leading-snug">
        <span className="inline-flex items-center gap-1 bg-[#FFE600] border-2 border-black px-1.5 py-0.5 text-[10px] font-bold uppercase shrink-0">
          <Compass className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>QUICK GUIDE</span>
        </span>
        <span>
          Green patches are plants; lineages inherit their own color &amp; shape while grazers feed on flora and hunters pursue prey.
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={onToggleTour}
          data-testid="btn-onboarding-tour"
          className="brutal-btn-sm min-h-[24px] bg-white bg-dark-focus text-black px-2 py-0.5 text-[10px] font-bold inline-flex items-center gap-1"
        >
          <Compass className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>Auto-Tour</span>
        </button>
        <button
          type="button"
          onClick={onInspectCreature}
          data-testid="btn-onboarding-pick"
          className="brutal-btn-sm min-h-[24px] bg-white bg-dark-focus text-black px-2 py-0.5 text-[10px] font-bold inline-flex items-center gap-1"
        >
          <MousePointerClick className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>Pick Creature</span>
        </button>
        <button
          type="button"
          onClick={() => {
            onEnterLabMode();
            onDismiss();
          }}
          data-testid="btn-onboarding-lab"
          className="brutal-btn-sm min-h-[24px] bg-black es-yellow-on-black bg-dark-focus text-[#FFE600] px-2 py-0.5 text-[10px] font-bold inline-flex items-center gap-1"
        >
          <Microscope className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>Lab</span>
        </button>
        <button
          type="button"
          onClick={onDismiss}
          data-testid="btn-dismiss-onboarding"
          aria-label="Got it, close quick guide"
          title="Close guide (Esc to close, ? to reopen)"
          className="brutal-btn-sm min-h-[24px] min-w-[24px] bg-[#FF2E93] bg-pink-focus text-black px-2 py-0.5 text-[10px] font-bold inline-flex items-center justify-center gap-0.5"
        >
          <span>GOT IT</span>
          <X className="w-3 h-3 shrink-0" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
});
