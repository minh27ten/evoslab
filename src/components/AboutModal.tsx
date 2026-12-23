import { memo, useEffect, useRef } from 'react';
import { X } from 'lucide-react';

export interface AboutModalProps {
  appVersion: string;
  onClose: () => void;
}

const SHORTCUTS: ReadonlyArray<{ keys: string; action: string }> = [
  { keys: 'Space', action: 'Play / Pause simulation' },
  { keys: '.', action: 'Advance 1 simulation tick' },
  { keys: 'R', action: 'Reset current world' },
  { keys: '0', action: 'Reset camera pan & zoom' },
  { keys: 'F11 / F', action: 'Toggle Fullscreen mode (Esc to exit)' },
  { keys: 'Z', action: 'Toggle Terrarium Glass mode' },
  { keys: 'A', action: 'Toggle Auto-Tour nature camera' },
  { keys: 'N', action: 'Skip to next Auto-Tour shot' },
  { keys: 'U', action: 'Mute / Unmute terrarium soundscape' },
  { keys: 'S', action: 'Toggle 0.5x slow-motion pacing' },
  { keys: '[ / ]', action: 'Step simulation speed down / up' },
  { keys: 'M', action: 'Toggle world minimap' },
  { keys: '+ / -', action: 'Zoom camera in / out' },
  { keys: 'Arrow Keys', action: 'Pan camera across arena' },
  { keys: '1 - 9', action: 'Toggle chemical & organism layers' },
  { keys: 'T', action: 'Toggle terrain biome substrate map' },
  { keys: 'K', action: 'Toggle thermal heatmap overlay' },
  { keys: 'H', action: 'Toggle particle effects layer' },
  { keys: 'V', action: 'Cycle Cinematic / Scientific / Turbo' },
  { keys: '?', action: 'Toggle About & Shortcuts dialog' },
  { keys: 'Esc', action: 'Close modal, glass, or inspector' },
  { keys: 'Double-Click', action: 'Zoom & follow organism in compact pill' },
  { keys: 'Shift + Click', action: 'Inspect organism with any brush' },
  { keys: 'Left Drag', action: 'Probe cell, paint fields, or spawn' },
  { keys: 'Right / Alt Drag', action: 'Pan borderless toroidal viewport' },
  { keys: 'Scroll Wheel', action: 'Zoom Overview / Medium / Micro LOD' },
];

export const AboutModal = memo(function AboutModal({ appVersion, onClose }: AboutModalProps) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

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
        className="w-full max-w-2xl max-h-[90vh] overflow-hidden bg-white border-4 border-black brutal-shadow-lg text-black flex flex-col"
      >
        <div className="bg-[#FFE600] border-b-4 border-black px-4 py-2.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="about-modal-title" className="text-sm font-bold tracking-tight uppercase">
              EVOSLAB v{appVersion} — ABOUT &amp; SHORTCUTS
            </h2>
            <span className="border-2 border-black bg-black text-[#FFE600] px-1.5 py-0.5 text-[10px] font-bold">
              100% FREE · OFFLINE
            </span>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            data-testid="btn-close-about"
            aria-label="Close About dialog"
            className="brutal-btn-sm bg-white bg-dark-focus text-black px-2 py-1 text-[11px] font-bold inline-flex items-center gap-1"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span>ESC</span>
          </button>
        </div>

        <div
          tabIndex={0}
          aria-label="About and shortcuts content"
          className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4 text-xs leading-relaxed"
        >
          <section className="border-2 border-black bg-[#FFF6B3] p-3 space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wide">
              Artificial Life &amp; Neural-Body Sandbox
            </div>
            <p className="text-[11px] text-black">
              EvoSlab simulates scalable 16:10 borderless toroidal worlds from 1x (640x400) up to
              4x (2560x1600, default 3x 1920x1200) across reaction-diffusion multi-biome flora,
              co-evolving plant defense &amp; seed zoochory, soil-first carcass mineralization, slow
              biome succession, upwind flow advection, circadian day/night cycles, Q10 thermal
              physiology, cellular ash wildfires &amp; thermal heatmap (K), signed trail/alarm pheromone,
              hazard, and decomposing carcass fields. Closed-loop 32×16×16×8 NEAT food webs radiate
              from minimal primordial ancestors under metabolic neural &amp; immune upkeep, the 10%
              trophic energy pyramid, structural HP/injury combat, active courtship &amp; gestation,
              anabolic juvenile growth, evolvable r/K clutch sizes, predator aposematic aversion &amp;
              mimicry, generalized oasis/refuge spatial memory, strain-specific SIR pathogen waves,
              cleaner, mixotrophic &amp; parasitic symbiosis, Ecology of Fear cascades,
              20 evolved body plans, 12 locomotion modes, 14 coat patterns, 20 functional segments,
              and zero natural animal respawn—paired with passive observation tools (dual-core Gen +
              NEAT Inspector with clickable relationship jumps, pure-edge Glass mode with idle minimap
              tuck &amp; 0.5x dock, documentary Auto-Tour camera with instant skip (N), 0.5x slow-motion
              (S), [/] speed stepping, lineage heir continuity, wildfire minimap radar, clickable
              StatusFooter portals, live ecological dispatches, and an offline procedural Web Audio
              soundscape with biome/circadian/fire ambient bed, stereo bio events, crisp lab UI
              foley, master soft limiter, tab-switch auto-pause, and [07] SOUND &amp; MIXER).
            </p>
          </section>

          <section className="space-y-2">
            <div className="inline-block bg-[#FFE600] border-2 border-black px-2 py-0.5 text-[11px] font-bold">
              KEYBOARD &amp; POINTER SHORTCUTS
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {SHORTCUTS.map((item) => (
                <div
                  key={item.keys}
                  className="border-2 border-black bg-[#FFF6B3] px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]"
                >
                  <kbd className="border-2 border-black bg-[#FFE600] px-1.5 py-0.5 font-bold text-[10px] shrink-0">
                    {item.keys}
                  </kbd>
                  <span className="text-right font-normal">{item.action}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="border-2 border-black bg-white p-3 space-y-2 text-[11px]">
            <div className="font-bold uppercase">Zero Telemetry &amp; Community Links</div>
            <p className="text-black">
              EvoSlab makes zero network requests, collects zero telemetry, and runs entirely inside
              this single offline HTML workbench. Preferences, MAP-Elites archives, and quick-save
              slots (S1-S3) stay strictly on your device via browser IndexedDB and localStorage.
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
                Support: minh27ten@gmail.com
              </a>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
});
