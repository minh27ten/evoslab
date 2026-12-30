import { memo, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw, X } from 'lucide-react';

export interface AboutModalProps {
  appVersion: string;
  onReplayGuide?: () => void;
  onClose: () => void;
}

const PRIMARY_SHORTCUTS: ReadonlyArray<{ keys: string; action: string }> = [
  { keys: 'Space', action: 'Play / Pause simulation' },
  { keys: 'Click', action: 'Inspect any creature' },
  { keys: 'Scroll / Right-Drag', action: 'Zoom and pan across the world' },
  { keys: 'A', action: 'Toggle Auto-Tour camera' },
  { keys: 'Z', action: 'Toggle fullscreen Glass view' },
];

const LAB_SHORTCUTS: ReadonlyArray<{ keys: string; action: string }> = [
  { keys: '.', action: 'Advance 1 simulation tick' },
  { keys: 'R', action: 'Reset current world' },
  { keys: '0', action: 'Reset camera pan & zoom' },
  { keys: 'F11 / F', action: 'Toggle browser fullscreen' },
  { keys: 'N', action: 'Skip to next Auto-Tour shot' },
  { keys: 'U', action: 'Mute / Unmute sound' },
  { keys: 'S', action: 'Toggle 0.5x slow motion' },
  { keys: '[ / ]', action: 'Step speed down / up' },
  { keys: 'M', action: 'Toggle world minimap' },
  { keys: '+ / -', action: 'Zoom camera in / out' },
  { keys: 'Arrow Keys', action: 'Pan camera' },
  { keys: '1 - 9', action: 'Toggle field & organism layers' },
  { keys: 'T', action: 'Toggle terrain map' },
  { keys: 'K', action: 'Toggle thermal heatmap' },
  { keys: 'H', action: 'Toggle particle effects' },
  { keys: 'V', action: 'Cycle Cinematic / Scientific / Turbo' },
  { keys: '?', action: 'Toggle this guide' },
  { keys: 'Esc', action: 'Close modal, glass, or inspector' },
  { keys: 'Double-Click', action: 'Zoom & follow in mini badge' },
  { keys: 'Shift + Click', action: 'Inspect creature with any brush' },
  { keys: 'Left Drag', action: 'Probe cell, paint fields, or spawn' },
];

export const AboutModal = memo(function AboutModal({
  appVersion,
  onReplayGuide,
  onClose,
}: AboutModalProps) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [showAllShortcuts, setShowAllShortcuts] = useState(false);

  useEffect(() => {
    closeButtonRef.current?.focus();

    const handleWindowKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key !== 'Tab' || !modalRef.current) return;

      const focusables = modalRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (focusables.length === 0) {
        e.preventDefault();
        modalRef.current.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (e.shiftKey) {
        if (
          active === first ||
          active === modalRef.current ||
          !modalRef.current.contains(active)
        ) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !modalRef.current.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', handleWindowKeyDown, true);
    return () => window.removeEventListener('keydown', handleWindowKeyDown, true);
  }, []);

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/60 flex items-center justify-center p-4"
      data-testid="about-modal-backdrop"
      onClick={onClose}
    >
      <div
        ref={modalRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-modal-title"
        data-testid="about-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl max-h-[90vh] overflow-hidden bg-white border-4 border-black brutal-shadow-lg text-black flex flex-col"
      >
        <div className="bg-[#FFE600] border-b-4 border-black px-4 py-2.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="about-modal-title" className="text-sm font-bold tracking-tight uppercase">
              EVOSLAB <span className="normal-case">v{appVersion}</span> - GUIDE &amp; SHORTCUTS
            </h2>
            <span className="border-2 border-black bg-black text-[#FFE600] px-1.5 py-0.5 text-[10px] font-bold">
              FREE · OFFLINE
            </span>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            data-testid="btn-close-about"
            aria-label="Close guide dialog"
            className="brutal-btn-sm bg-white bg-dark-focus text-black px-2 py-1 text-[11px] font-bold inline-flex items-center gap-1"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>ESC</span>
          </button>
        </div>

        <div
          tabIndex={0}
          aria-label="Guide and shortcuts content"
          className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 text-xs leading-relaxed"
        >
          <section className="border-2 border-black bg-[#FFF6B3] p-3 space-y-2">
            <p className="text-[12px] text-black">
              EvoSlab is an offline artificial life terrarium running right inside your browser.
              Plants grow on their own, creatures graze and hunt without rescue spawns, and
              lineages gradually adapt over time.
            </p>
            <p className="text-[11px] text-black">
              Start in <strong>Watch Mode</strong> to observe calmly, or click{' '}
              <strong>LAB MODE</strong> in the top bar whenever you want brushes, DNA/brain
              views, world snapshots, and rule experiments.
            </p>
            {onReplayGuide && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={onReplayGuide}
                  data-testid="btn-replay-onboarding"
                  className="brutal-btn-sm bg-[#FFE600] bg-dark-focus text-black px-2.5 py-1 text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Replay Quick Guide</span>
                </button>
              </div>
            )}
          </section>

          <section className="space-y-2">
            <div className="inline-block bg-[#FFE600] border-2 border-black px-2 py-0.5 text-[11px] font-bold">
              5 ESSENTIAL CONTROLS
            </div>
            <div className="space-y-1.5">
              {PRIMARY_SHORTCUTS.map((item) => (
                <div
                  key={item.keys}
                  className="border-2 border-black bg-[#FFF6B3] px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                >
                  <kbd className="border-2 border-black bg-[#FFE600] px-1.5 py-0.5 font-bold text-[10px] shrink-0">
                    {item.keys}
                  </kbd>
                  <span className="text-right">{item.action}</span>
                </div>
              ))}
            </div>

            <div className="pt-1">
              <button
                type="button"
                onClick={() => setShowAllShortcuts((v) => !v)}
                aria-expanded={showAllShortcuts}
                data-testid="btn-toggle-all-shortcuts"
                className="w-full brutal-btn-sm bg-white bg-dark-focus text-black px-2.5 py-1.5 text-[11px] font-bold flex items-center justify-between"
              >
                <span>More Lab Shortcuts ({LAB_SHORTCUTS.length})</span>
                {showAllShortcuts ? (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
              {showAllShortcuts && (
                <div
                  data-testid="all-shortcuts-panel"
                  className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5"
                >
                  {LAB_SHORTCUTS.map((item) => (
                    <div
                      key={item.keys}
                      className="border-2 border-black bg-[#FFF6B3] px-2 py-1 flex items-center justify-between gap-2 text-[10px]"
                    >
                      <kbd className="border border-black bg-[#FFE600] px-1 py-0.5 font-bold text-[10px] shrink-0">
                        {item.keys}
                      </kbd>
                      <span className="text-right">{item.action}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          <section className="border-2 border-black bg-white p-3 space-y-2 text-[11px]">
            <div className="font-bold uppercase">Local-Only &amp; Links</div>
            <p className="text-black">
              Runs strictly on your device with no network calls or analytics. Saves stay in your
              browser storage.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <a
                href="https://minh27ten.itch.io/evoslab"
                target="_blank"
                rel="noopener noreferrer"
                className="brutal-btn-sm bg-[#FFF6B3] bg-dark-focus text-[#B8005C] px-2.5 py-1 text-[11px] font-bold underline"
              >
                itch.io/evoslab
              </a>
              <a
                href="https://minh27ten.itch.io/tools"
                target="_blank"
                rel="noopener noreferrer"
                className="brutal-btn-sm bg-white bg-dark-focus text-[#B8005C] px-2.5 py-1 text-[11px] font-bold underline"
              >
                All Tools (minh27ten)
              </a>
              <a
                href="mailto:minh27ten@gmail.com"
                className="brutal-btn-sm bg-[#FFF6B3] bg-dark-focus text-[#B8005C] px-2.5 py-1 text-[11px] font-bold underline"
              >
                minh27ten@gmail.com
              </a>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
});
