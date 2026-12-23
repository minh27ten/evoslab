import { memo, useEffect, useRef, useState } from 'react';
import { Camera, Dices, Download, Save, Trash2, Upload } from 'lucide-react';
import { parseSeedInput } from '../../core/exportUtils.ts';
import { QUICK_SAVE_SLOTS } from '../../core/slotStorage.ts';
import type { QuickSaveSlotId, QuickSaveSlotMap } from '../../core/slotStorage.ts';

export interface SeedSlotsExportSectionProps {
  open: boolean;
  onToggle: () => void;
  seed: number;
  slots: QuickSaveSlotMap;
  slotBusy: QuickSaveSlotId | null;
  capturingPng: boolean;
  hasHistory: boolean;
  onApplySeed: (seed: number) => void;
  onRandomizeSeed: () => void;
  onSaveSlot: (slotId: QuickSaveSlotId) => void;
  onLoadSlot: (slotId: QuickSaveSlotId) => void;
  onClearSlot: (slotId: QuickSaveSlotId) => void;
  onCapturePNG: () => void;
  onExportCSV: () => void;
}

export const SeedSlotsExportSection = memo(function SeedSlotsExportSection({
  open,
  onToggle,
  seed,
  slots,
  slotBusy,
  capturingPng,
  hasHistory,
  onApplySeed,
  onRandomizeSeed,
  onSaveSlot,
  onLoadSlot,
  onClearSlot,
  onCapturePNG,
  onExportCSV,
}: SeedSlotsExportSectionProps) {
  const [seedDraft, setSeedDraft] = useState<string>(() => String(seed));
  const [seedError, setSeedError] = useState<string | null>(null);
  const [armedClearSlot, setArmedClearSlot] = useState<QuickSaveSlotId | null>(null);
  const clearArmTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setSeedDraft(String(seed));
    setSeedError(null);
  }, [seed]);

  useEffect(() => {
    if (armedClearSlot && (!slots[armedClearSlot] || slotBusy !== null)) {
      if (clearArmTimerRef.current !== null) {
        window.clearTimeout(clearArmTimerRef.current);
        clearArmTimerRef.current = null;
      }
      setArmedClearSlot(null);
    }
  }, [armedClearSlot, slots, slotBusy]);

  useEffect(() => {
    return () => {
      if (clearArmTimerRef.current !== null) {
        window.clearTimeout(clearArmTimerRef.current);
      }
    };
  }, []);

  const handleArmOrClearSlot = (slotId: QuickSaveSlotId) => {
    if (armedClearSlot === slotId) {
      if (clearArmTimerRef.current !== null) {
        window.clearTimeout(clearArmTimerRef.current);
        clearArmTimerRef.current = null;
      }
      setArmedClearSlot(null);
      onClearSlot(slotId);
      return;
    }
    if (clearArmTimerRef.current !== null) {
      window.clearTimeout(clearArmTimerRef.current);
    }
    setArmedClearSlot(slotId);
    clearArmTimerRef.current = window.setTimeout(() => {
      clearArmTimerRef.current = null;
      setArmedClearSlot((curr) => (curr === slotId ? null : curr));
    }, 3000);
  };

  const handleSeedSubmit = () => {
    const parsed = parseSeedInput(seedDraft);
    if (parsed === null) {
      setSeedError('Enter integer 0 - 4294967295');
      return;
    }
    setSeedError(null);
    onApplySeed(parsed);
  };

  return (
    <section
      className="border-[3px] border-black bg-white brutal-shadow-sm p-2.5 space-y-2.5"
      data-testid="section-seed-slots-export"
    >
      <button
        type="button"
        aria-expanded={open}
        data-testid="toggle-section-seed-slots"
        onClick={onToggle}
        className="w-full flex items-center justify-between gap-2 text-left bg-dark-focus cursor-pointer"
      >
        <span className="text-[11px] font-bold bg-[#FFE600] border-2 border-black px-1.5 py-0.5">
          [06] SEED, SLOTS &amp; EXPORT
        </span>
        <span className="border-2 border-black bg-white px-1 text-[10px] font-bold">
          {open ? '[-]' : '[+]'}
        </span>
      </button>

      {open && (
        <>
          <div className="space-y-1.5 border-2 border-black bg-[#FFF6B3] p-2">
            <div className="flex items-center justify-between text-[10px] font-bold">
              <label htmlFor="evoslab-seed-input">WORLD SEED</label>
              <span data-testid="active-seed-label" className="text-black">
                #{seed}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <input
                id="evoslab-seed-input"
                type="text"
                inputMode="numeric"
                value={seedDraft}
                onChange={(e) => {
                  setSeedDraft(e.target.value);
                  if (seedError) setSeedError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSeedSubmit();
                  }
                }}
                data-testid="input-world-seed"
                aria-label="World seed integer"
                className="min-w-0 flex-1 border-2 border-black bg-white px-1.5 py-1 text-[11px] font-bold text-black"
              />
              <button
                type="button"
                onClick={handleSeedSubmit}
                data-testid="btn-apply-seed"
                className="brutal-btn-sm bg-[#FFE600] bg-dark-focus text-black px-2 py-1 text-[10px] font-bold"
                title="Reset world using entered seed"
              >
                SET
              </button>
              <button
                type="button"
                onClick={onRandomizeSeed}
                data-testid="btn-random-seed"
                className="brutal-btn-sm bg-white bg-dark-focus text-black px-1.5 py-1 text-[10px] font-bold inline-flex items-center gap-1"
                title="Generate random seed and reset world"
              >
                <Dices className="w-3 h-3" aria-hidden="true" />
                <span>RND</span>
              </button>
            </div>
            {seedError && (
              <div
                className="border-2 border-black bg-[#FF2E93] text-black px-1.5 py-0.5 text-[10px] font-bold"
                role="alert"
              >
                {seedError}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <div className="text-[10px] font-bold text-black uppercase">
              Quick-Save Slots (IndexedDB)
            </div>
            {QUICK_SAVE_SLOTS.map((slotId, index) => {
              const summary = slots[slotId];
              const slotLabel = `S${index + 1}`;
              const isBusy = slotBusy === slotId;
              const summaryText = isBusy
                ? 'Working...'
                : summary
                  ? `t${summary.tick} · ${summary.population} orgs · g${summary.maxGeneration} · ${Math.max(1, Math.round(summary.byteLength / 1024))}KB`
                  : 'Empty slot';
              return (
                <div
                  key={slotId}
                  data-testid={`quick-slot-${slotId}`}
                  className="border-2 border-black bg-[#FFF6B3] px-2 py-1.5 space-y-1"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="border border-black bg-[#FFE600] px-1 text-[10px] font-bold shrink-0">
                      {slotLabel}
                    </span>
                    <span
                      className="text-[10px] font-bold truncate flex-1 min-w-0 tabular-nums"
                      data-testid={`slot-summary-${slotId}`}
                      title={summary ? `${summaryText} (${summary.preset} #${summary.seed})` : 'Empty slot'}
                    >
                      {summaryText}
                    </span>
                  </div>
                  <div className="grid grid-cols-[1fr_1fr_auto] gap-1">
                    <button
                      type="button"
                      onClick={() => onSaveSlot(slotId)}
                      disabled={slotBusy !== null}
                      data-testid={`btn-slot-save-${slotId}`}
                      title={summary ? `Overwrite ${slotLabel}` : `Save current world to ${slotLabel}`}
                      className="brutal-btn-sm bg-[#FFE600] bg-dark-focus text-black px-1 py-0.5 text-[10px] font-bold inline-flex items-center justify-center gap-0.5"
                    >
                      <Save className="w-2.5 h-2.5" aria-hidden="true" />
                      <span>{summary ? 'OVERWRITE' : 'SAVE'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onLoadSlot(slotId)}
                      disabled={!summary || slotBusy !== null}
                      data-testid={`btn-slot-load-${slotId}`}
                      title={`Load world from ${slotLabel}`}
                      className="brutal-btn-sm bg-white bg-dark-focus text-black px-1.5 py-0.5 text-[10px] font-bold inline-flex items-center justify-center gap-0.5"
                    >
                      <Upload className="w-2.5 h-2.5" aria-hidden="true" />
                      <span>LOAD</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleArmOrClearSlot(slotId)}
                      disabled={!summary || slotBusy !== null}
                      data-testid={`btn-slot-clear-${slotId}`}
                      aria-label={
                        armedClearSlot === slotId
                          ? `Confirm clear ${slotLabel}`
                          : `Clear ${slotLabel}`
                      }
                      title={
                        armedClearSlot === slotId
                          ? `Click again to confirm clearing ${slotLabel}`
                          : `Clear ${slotLabel}`
                      }
                      className={`brutal-btn-sm ml-1 px-1.5 py-0.5 text-[10px] font-bold inline-flex items-center justify-center gap-1 ${
                        armedClearSlot === slotId
                          ? 'bg-[#FF2E93] bg-pink-focus text-black'
                          : 'bg-white bg-dark-focus text-black'
                      }`}
                    >
                      <Trash2 className="w-2.5 h-2.5" aria-hidden="true" />
                      {armedClearSlot === slotId && <span>CONFIRM</span>}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={onCapturePNG}
              disabled={capturingPng}
              data-testid="btn-capture-png"
              title="Capture composite HiDPI PNG frame"
              className="brutal-btn bg-[#FF2E93] bg-pink-focus text-black px-2 py-1.5 text-[11px] font-bold inline-flex items-center justify-center gap-1"
            >
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{capturingPng ? 'SAVING...' : 'PNG FRAME'}</span>
            </button>
            <button
              type="button"
              onClick={onExportCSV}
              disabled={!hasHistory}
              data-testid="btn-export-csv"
              title="Export ecology telemetry samples to CSV"
              className="brutal-btn-sm bg-[#FFE600] bg-dark-focus text-black px-2 py-1.5 text-[11px] font-bold inline-flex items-center justify-center gap-1"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>CSV DATA</span>
            </button>
          </div>
        </>
      )}
    </section>
  );
});
