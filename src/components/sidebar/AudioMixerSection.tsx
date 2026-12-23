import { memo } from 'react';
import { RotateCcw, Volume2, VolumeX } from 'lucide-react';
import type { AudioSettings, AudioUnlockState } from '../../audio/types.ts';

export interface AudioMixerSectionProps {
  open: boolean;
  onToggle: () => void;
  settings: AudioSettings;
  unlockState: AudioUnlockState;
  onToggleMute: () => void;
  onChange: (patch: Partial<AudioSettings>) => void;
  onReset: () => void;
}

const SLIDER_ROWS: ReadonlyArray<{
  key: Exclude<keyof AudioSettings, 'muted'>;
  label: string;
  id: string;
  testId: string;
}> = [
  { key: 'masterVolume', label: 'Master', id: 'evoslab-audio-master', testId: 'slider-audio-master' },
  { key: 'ambientVolume', label: 'Ambient Bed', id: 'evoslab-audio-ambient', testId: 'slider-audio-ambient' },
  { key: 'bioVolume', label: 'Bio Events', id: 'evoslab-audio-bio', testId: 'slider-audio-bio' },
  { key: 'uiVolume', label: 'Lab UI Foley', id: 'evoslab-audio-ui', testId: 'slider-audio-ui' },
];

export const AudioMixerSection = memo(function AudioMixerSection({
  open,
  onToggle,
  settings,
  unlockState,
  onToggleMute,
  onChange,
  onReset,
}: AudioMixerSectionProps) {
  const statusLabel = settings.muted
    ? 'MUTED'
    : unlockState === 'unavailable'
      ? 'OFF'
      : unlockState === 'running'
        ? 'LIVE'
        : 'STANDBY';

  const statusClass = settings.muted
    ? 'bg-white text-black'
    : unlockState === 'unavailable'
      ? 'bg-[#FF2E93] text-black'
      : unlockState === 'running'
        ? 'bg-[#FFE600] text-black'
        : 'bg-[#FFF6B3] text-black';

  return (
    <section className="border-[3px] border-black bg-white brutal-shadow-sm p-2.5 space-y-2">
      <button
        type="button"
        aria-expanded={open}
        data-testid="toggle-section-audio"
        onClick={onToggle}
        className="w-full flex items-center justify-between gap-2 text-left bg-dark-focus cursor-pointer"
      >
        <span className="text-[11px] font-bold bg-[#FFE600] border-2 border-black px-1.5 py-0.5">
          [07] SOUND &amp; MIXER
        </span>
        <span className="flex items-center gap-1 shrink-0">
          <span
            data-testid="audio-status-badge"
            className={`border-2 border-black px-1 text-[10px] font-bold ${statusClass}`}
          >
            {statusLabel}
          </span>
          <span className="border-2 border-black bg-white px-1 text-[10px] font-bold">
            {open ? '[-]' : '[+]'}
          </span>
        </span>
      </button>

      {open && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={onToggleMute}
              data-testid="btn-sidebar-audio-toggle"
              data-audio-mute-toggle="true"
              aria-pressed={!settings.muted}
              className={`brutal-btn-sm px-2 py-1 text-[10px] font-bold inline-flex items-center justify-center gap-1 ${
                settings.muted
                  ? 'bg-white bg-dark-focus text-black border-dashed'
                  : 'bg-[#FFE600] bg-dark-focus text-black'
              }`}
            >
              {settings.muted ? (
                <>
                  <VolumeX className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>UNMUTE [U]</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>MUTE [U]</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onReset}
              data-testid="btn-audio-reset"
              className="brutal-btn-sm bg-white bg-dark-focus text-black px-2 py-1 text-[10px] font-bold inline-flex items-center justify-center gap-1"
              title="Reset mixer volumes to defaults"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>DEFAULTS</span>
            </button>
          </div>

          <div
            className={`space-y-1.5 ${
              settings.muted ? 'bg-[#F2F2F2] border-2 border-dashed border-black p-1.5 text-[#555555]' : ''
            }`}
          >
            {SLIDER_ROWS.map((row) => {
              const pct = Math.round(settings[row.key] * 100);
              return (
                <div key={row.key} className="space-y-0.5">
                  <div className="flex items-center justify-between text-[11px] font-bold tabular-nums">
                    <label htmlFor={row.id}>{row.label}</label>
                    <span>{pct}%</span>
                  </div>
                  <input
                    id={row.id}
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={settings[row.key]}
                    onChange={(e) => onChange({ [row.key]: Number(e.target.value) })}
                    data-testid={row.testId}
                    aria-label={`${row.label} volume`}
                    aria-valuetext={`${pct}%`}
                    className="brutal-range w-full"
                  />
                </div>
              );
            })}
          </div>

          <div className="text-[10px] font-bold border-t-2 border-black pt-1.5 text-black leading-tight">
            Web Audio synth · Soft limiter · Auto-pauses off-tab
          </div>
        </div>
      )}
    </section>
  );
});
