import { memo, useMemo, useState } from 'react';
import type { HistorySample } from '../engine/types.ts';

export interface EcologyChartProps {
  history: readonly HistorySample[];
  onExportCSV?: () => void;
}

function buildPolyline(
  samples: readonly HistorySample[],
  accessor: (s: HistorySample) => number,
  maxVal: number,
  w: number,
  h: number,
  padX: number,
  padTop: number,
  padBottom: number,
): string {
  if (samples.length === 0) return '';
  const innerW = w - padX * 2;
  const innerH = h - padTop - padBottom;
  const denomX = Math.max(1, samples.length - 1);
  const safeMax = Number.isFinite(maxVal) && maxVal > 1e-6 ? maxVal : 1e-6;

  return samples
    .map((s, idx) => {
      const x = samples.length === 1 ? padX + innerW * 0.5 : padX + (idx * innerW) / denomX;
      const raw = accessor(s);
      const safeVal = Number.isFinite(raw) ? raw : 0;
      const normY = Math.min(1, Math.max(0, safeVal / safeMax));
      const y = padTop + innerH * (1 - normY);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function computeSingleY(val: number, maxVal: number, h: number, padTop: number, padBottom: number): number {
  const innerH = h - padTop - padBottom;
  const safeMax = Number.isFinite(maxVal) && maxVal > 1e-6 ? maxVal : 1e-6;
  const safeVal = Number.isFinite(val) ? val : 0;
  const normY = Math.min(1, Math.max(0, safeVal / safeMax));
  return padTop + innerH * (1 - normY);
}

export const EcologyChart = memo(function EcologyChart({ history, onExportCSV }: EcologyChartProps) {
  const [mode, setMode] = useState<'pop' | 'energy'>('pop');

  const W = 276;
  const H = 120;
  const padX = 6;
  const padTop = 22;
  const padBottom = 20;

  const {
    firstTick,
    lastTick,
    maxPop,
    maxEnergy,
    maxNutrients,
    maxLineages,
    popPoints,
    herbPoints,
    omniPoints,
    carnPoints,
    energyPoints,
    nutrPoints,
    lineagePoints,
  } = useMemo(() => {
    const first = history.length > 0 && Number.isFinite(history[0].tick) ? history[0].tick : 0;
    const last =
      history.length > 0 && Number.isFinite(history[history.length - 1].tick)
        ? history[history.length - 1].tick
        : 0;

    let mPop = 10;
    let mEnergy = 100;
    let mNutr = 0.1;
    let mLineages = 10;
    if (mode === 'pop') {
      for (let i = 0; i < history.length; i++) {
        const s = history[i];
        if (Number.isFinite(s.population) && s.population > mPop) mPop = s.population;
      }
    } else {
      for (let i = 0; i < history.length; i++) {
        const s = history[i];
        if (Number.isFinite(s.totalBioEnergy) && s.totalBioEnergy > mEnergy) mEnergy = s.totalBioEnergy;
        if (Number.isFinite(s.meanNutrients) && s.meanNutrients * 1.15 > mNutr) {
          mNutr = s.meanNutrients * 1.15;
        }
        if (Number.isFinite(s.lineages) && s.lineages > mLineages) mLineages = s.lineages;
      }
    }

    const hasMulti = history.length > 1;
    const isPop = mode === 'pop';
    return {
      firstTick: first,
      lastTick: last,
      maxPop: mPop,
      maxEnergy: mEnergy,
      maxNutrients: mNutr,
      maxLineages: mLineages,
      popPoints:
        hasMulti && isPop ? buildPolyline(history, (s) => s.population, mPop, W, H, padX, padTop, padBottom) : '',
      herbPoints:
        hasMulti && isPop ? buildPolyline(history, (s) => s.herbivores, mPop, W, H, padX, padTop, padBottom) : '',
      omniPoints:
        hasMulti && isPop ? buildPolyline(history, (s) => s.omnivores, mPop, W, H, padX, padTop, padBottom) : '',
      carnPoints:
        hasMulti && isPop ? buildPolyline(history, (s) => s.carnivores, mPop, W, H, padX, padTop, padBottom) : '',
      energyPoints:
        hasMulti && !isPop
          ? buildPolyline(history, (s) => s.totalBioEnergy, mEnergy, W, H, padX, padTop, padBottom)
          : '',
      nutrPoints:
        hasMulti && !isPop
          ? buildPolyline(history, (s) => s.meanNutrients, mNutr, W, H, padX, padTop, padBottom)
          : '',
      lineagePoints:
        hasMulti && !isPop ? buildPolyline(history, (s) => s.lineages, mLineages, W, H, padX, padTop, padBottom) : '',
    };
  }, [history, mode]);

  const singleSample = history.length === 1 ? history[0] : null;
  const singleY = (val: number, maxVal: number): number => computeSingleY(val, maxVal, H, padTop, padBottom);
  const singleX = W * 0.5;
  const topReadout =
    mode === 'pop'
      ? `MAX ${maxPop}`
      : `BIO-E ${Math.round(maxEnergy)} · NUTR ${(maxNutrients * 100).toFixed(0)}% · LIN ${maxLineages}`;
  const bottomReadout = `t:${firstTick}→${lastTick}`;

  return (
    <section
      className="border-[3px] border-black bg-white brutal-shadow-sm p-2.5 space-y-2"
      data-testid="ecology-chart"
    >
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-[10px] font-bold bg-[#FFE600] border-2 border-black px-1 py-0.5 whitespace-nowrap shrink-0">
          [01] ECOLOGY CHART
        </span>
        <div className="flex items-center gap-0.5 shrink-0">
          <div role="tablist" aria-label="Chart mode" className="flex items-center gap-0.5">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'pop'}
              className={`brutal-btn-sm min-h-[24px] px-1.5 py-0.5 text-[10px] font-bold ${
                mode === 'pop' ? 'es-yellow-on-black bg-black bg-dark-focus text-[#FFE600]' : 'bg-white text-black'
              }`}
              onClick={() => setMode('pop')}
              data-testid="chart-tab-pop"
            >
              POP
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'energy'}
              className={`brutal-btn-sm min-h-[24px] px-1.5 py-0.5 text-[10px] font-bold ${
                mode === 'energy' ? 'es-yellow-on-black bg-black bg-dark-focus text-[#FFE600]' : 'bg-white text-black'
              }`}
              onClick={() => setMode('energy')}
              data-testid="chart-tab-energy"
            >
              ENERGY
            </button>
          </div>
          <button
            type="button"
            onClick={onExportCSV}
            disabled={!onExportCSV || history.length === 0}
            data-testid="btn-chart-csv"
            title="Export ecology telemetry history as CSV"
            className="brutal-btn-sm min-h-[24px] px-1.5 py-0.5 text-[10px] font-bold bg-[#FFE600] bg-dark-focus text-black whitespace-nowrap"
          >
            CHART CSV
          </button>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto border-2 border-black bg-[#FFF6B3] block"
        role="img"
        aria-label="Ecology time-series chart"
      >
        <line x1={padX} y1={padTop} x2={W - padX} y2={padTop} stroke="#000000" strokeOpacity={0.18} />
        <line x1={padX} y1={(padTop + (H - padBottom)) * 0.5} x2={W - padX} y2={(padTop + (H - padBottom)) * 0.5} stroke="#000000" strokeOpacity={0.18} />
        <line x1={padX} y1={H - padBottom} x2={W - padX} y2={H - padBottom} stroke="#000000" strokeOpacity={0.35} />

        {history.length === 0 && (
          <text
            x={W * 0.5}
            y={H * 0.5 + 3}
            textAnchor="middle"
            fontSize="11"
            fontWeight="bold"
            fill="#000000"
            fontFamily="var(--font-mono)"
          >
            Waiting for telemetry...
          </text>
        )}

        {singleSample && mode === 'pop' && (
          <>
            <rect
              x={singleX - 2}
              y={singleY(singleSample.population, maxPop) - 2}
              width={4}
              height={4}
              fill="#0284C7"
            />
            <rect
              x={singleX - 2}
              y={singleY(singleSample.herbivores, maxPop) - 2}
              width={4}
              height={4}
              fill="#059669"
            />
            <rect
              x={singleX - 2}
              y={singleY(singleSample.omnivores, maxPop) - 2}
              width={4}
              height={4}
              fill="#D97706"
            />
            <rect
              x={singleX - 2}
              y={singleY(singleSample.carnivores, maxPop) - 2}
              width={4}
              height={4}
              fill="#FF2E93"
            />
          </>
        )}

        {singleSample && mode === 'energy' && (
          <>
            <rect
              x={singleX - 2}
              y={singleY(singleSample.totalBioEnergy, maxEnergy) - 2}
              width={4}
              height={4}
              fill="#0284C7"
            />
            <rect
              x={singleX - 2}
              y={singleY(singleSample.meanNutrients, maxNutrients) - 2}
              width={4}
              height={4}
              fill="#059669"
            />
            <rect
              x={singleX - 2}
              y={singleY(singleSample.lineages, maxLineages) - 2}
              width={4}
              height={4}
              fill="#B45309"
            />
          </>
        )}

        {history.length > 1 && mode === 'pop' && (
          <>
            <polyline
              fill="none"
              stroke="#0284C7"
              strokeWidth={2}
              points={popPoints}
            />
            <polyline
              fill="none"
              stroke="#059669"
              strokeWidth={1.8}
              points={herbPoints}
            />
            <polyline
              fill="none"
              stroke="#D97706"
              strokeWidth={1.8}
              points={omniPoints}
            />
            <polyline
              fill="none"
              stroke="#FF2E93"
              strokeWidth={1.8}
              points={carnPoints}
            />
          </>
        )}

        {history.length > 1 && mode === 'energy' && (
          <>
            <polyline
              fill="none"
              stroke="#0284C7"
              strokeWidth={2}
              points={energyPoints}
            />
            <polyline
              fill="none"
              stroke="#059669"
              strokeWidth={1.8}
              points={nutrPoints}
            />
            <polyline
              fill="none"
              stroke="#B45309"
              strokeWidth={1.6}
              points={lineagePoints}
            />
          </>
        )}

        {history.length > 0 && (
          <>
            <rect
              x={padX}
              y={3}
              width={Math.min(W - padX * 2, topReadout.length * 6.8 + 6)}
              height={15}
              fill="#FFF6B3"
            />
            <text
              x={padX + 2}
              y={14}
              fontSize="11"
              fontWeight="bold"
              fill="#000000"
              fontFamily="var(--font-mono)"
            >
              {topReadout}
            </text>
            <rect
              x={Math.max(padX, W - padX - bottomReadout.length * 6.8 - 6)}
              y={H - 17}
              width={bottomReadout.length * 6.8 + 6}
              height={15}
              fill="#FFF6B3"
            />
            <text
              x={W - padX - 2}
              y={H - 6}
              textAnchor="end"
              fontSize="11"
              fontWeight="bold"
              fill="#000000"
              fontFamily="var(--font-mono)"
            >
              {bottomReadout}
            </text>
          </>
        )}
      </svg>

      {mode === 'pop' ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-bold">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 border border-black inline-block bg-[#0284C7]" />
            Total
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 border border-black inline-block bg-[#059669]" />
            Herbivore
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 border border-black inline-block bg-[#D97706]" />
            Omnivore
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 border border-black inline-block bg-[#FF2E93]" />
            Carnivore
          </span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-bold">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 border border-black inline-block bg-[#0284C7]" />
            Bio-Energy
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 border border-black inline-block bg-[#059669]" />
            Nutrients
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-2.5 border border-black inline-block bg-[#B45309]" />
            Lineages
          </span>
        </div>
      )}
    </section>
  );
});
