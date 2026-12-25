import { memo, useEffect, useState } from 'react';
import { ChevronRight, Compass, Microscope, MousePointerClick, X } from 'lucide-react';

export interface OnboardingCardProps {
  onToggleTour: () => void;
  onInspectCreature: () => void;
  onEnterLabMode: () => void;
  onDismiss: () => void;
}

const TOTAL_STEPS = 3;

export const OnboardingCard = memo(function OnboardingCard({
  onToggleTour,
  onInspectCreature,
  onEnterLabMode,
  onDismiss,
}: OnboardingCardProps) {
  const [step, setStep] = useState<number>(0);

  useEffect(() => {
    setStep(0);
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onDismiss();
    }
  };

  return (
    <section
      aria-label="Quick start guide"
      data-testid="onboarding-card"
      onKeyDown={handleKeyDown}
      className="absolute bottom-3 left-3 z-[38] w-[296px] lg:w-[310px] max-w-[calc(100%-24px)] bg-white border-4 border-black brutal-shadow-lg text-black select-none"
    >
      <div className="bg-[#FFE600] border-b-[3px] border-black px-2.5 py-1.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] font-bold uppercase tracking-tight">
            Quick Guide
          </span>
          <span
            className="border-2 border-black bg-black text-[#FFE600] px-1 py-0 text-[10px] font-bold tabular-nums"
            data-testid="onboarding-step-indicator"
          >
            {step + 1}/{TOTAL_STEPS}
          </span>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          data-testid="btn-dismiss-onboarding"
          aria-label="Skip quick guide"
          title="Close guide (reopen anytime with ?)"
          className="brutal-btn-sm bg-white bg-dark-focus text-black px-1.5 py-0.5 text-[10px] font-bold inline-flex items-center gap-0.5"
        >
          <span>Skip</span>
          <X className="w-3 h-3" aria-hidden="true" />
        </button>
      </div>

      <div className="p-2.5 space-y-2.5 text-[11px] leading-snug bg-[#FFF6B3]">
        {step === 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 font-bold">
              <Compass className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>1. Watch the ecosystem</span>
            </div>
            <p className="text-[11px]">
              Green patches are plants. Yellow and cyan creatures graze; red ones hunt.
              Nothing respawns artificially, so every population rises and crashes on its own.
            </p>
            <div className="flex items-center justify-between gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={onToggleTour}
                data-testid="btn-onboarding-tour"
                className="brutal-btn-sm bg-white bg-dark-focus text-black px-2 py-1 text-[10px] font-bold"
              >
                Try Auto-Tour
              </button>
              <button
                type="button"
                onClick={() => setStep(1)}
                data-testid="btn-onboarding-next"
                className="brutal-btn-sm bg-[#FF2E93] bg-pink-focus text-black px-2.5 py-1 text-[10px] font-bold inline-flex items-center gap-0.5"
              >
                <span>Next</span>
                <ChevronRight className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 font-bold">
              <MousePointerClick className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>2. Inspect any creature</span>
            </div>
            <p className="text-[11px]">
              Click any swimming creature to open a plain summary of what it eats, its
              energy and health, and what it is doing right now.
            </p>
            <div className="flex items-center justify-between gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={onInspectCreature}
                data-testid="btn-onboarding-pick"
                className="brutal-btn-sm bg-white bg-dark-focus text-black px-2 py-1 text-[10px] font-bold"
              >
                Pick a Creature
              </button>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setStep(0)}
                  className="brutal-btn-sm bg-white bg-dark-focus text-black px-2 py-1 text-[10px] font-bold"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  data-testid="btn-onboarding-next"
                  className="brutal-btn-sm bg-[#FF2E93] bg-pink-focus text-black px-2.5 py-1 text-[10px] font-bold inline-flex items-center gap-0.5"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 font-bold">
              <Microscope className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>3. Shape the world or open Lab</span>
            </div>
            <p className="text-[11px]">
              Switch worlds at the top anytime. Open Lab Mode whenever you want brushes,
              genetics, neural networks, snapshots, and custom rule experiments.
            </p>
            <div className="flex items-center justify-between gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => {
                  onEnterLabMode();
                  onDismiss();
                }}
                data-testid="btn-onboarding-lab"
                className="brutal-btn-sm bg-white bg-dark-focus text-black px-2 py-1 text-[10px] font-bold"
              >
                Open Lab Mode
              </button>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="brutal-btn-sm bg-white bg-dark-focus text-black px-2 py-1 text-[10px] font-bold"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={onDismiss}
                  data-testid="btn-onboarding-done"
                  className="brutal-btn-sm bg-[#FF2E93] bg-pink-focus text-black px-2.5 py-1 text-[10px] font-bold"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
});
