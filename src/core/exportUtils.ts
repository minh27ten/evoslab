import type { HistorySample } from '../engine/types.ts';

export const MAX_SEED_VALUE = 0xffffffff;

export function parseSeedInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > MAX_SEED_VALUE) {
    return null;
  }
  return parsed >>> 0;
}

export function generateRandomSeed(): number {
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    cryptoApi.getRandomValues(buf);
    const val = buf[0] & 0x7fffffff;
    return val === 0 ? 1 : val;
  }
  return 1 + Math.floor(Math.random() * 0x7ffffffe);
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export function formatEcologyHistoryCSV(history: readonly HistorySample[]): string {
  const header =
    'tick,population,herbivores,omnivores,carnivores,lineages,totalBioEnergy,meanNutrients,maxGeneration';
  const rows = history.map((sample) =>
    [
      Math.round(finiteOrZero(sample.tick)),
      Math.round(finiteOrZero(sample.population)),
      Math.round(finiteOrZero(sample.herbivores)),
      Math.round(finiteOrZero(sample.omnivores)),
      Math.round(finiteOrZero(sample.carnivores)),
      Math.round(finiteOrZero(sample.lineages)),
      finiteOrZero(sample.totalBioEnergy).toFixed(2),
      finiteOrZero(sample.meanNutrients).toFixed(4),
      Math.round(finiteOrZero(sample.maxGeneration)),
    ].join(',')
  );
  return rows.length > 0 ? `${header}\n${rows.join('\n')}\n` : `${header}\n`;
}

export async function compositeCanvasesToBlob(
  bgCanvas: HTMLCanvasElement,
  fgCanvas: HTMLCanvasElement,
  backgroundColor = '#050811'
): Promise<Blob> {
  const width = Math.max(bgCanvas.width, fgCanvas.width);
  const height = Math.max(bgCanvas.height, fgCanvas.height);
  if (width <= 0 || height <= 0) {
    throw new Error('Cannot capture PNG frame from zero-sized canvas');
  }

  const out = document.createElement('canvas');
  out.width = width;
  out.height = height;
  const ctx = out.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas context unavailable for PNG capture');
  }

  ctx.fillStyle = backgroundColor;
  ctx.fillRect(0, 0, width, height);
  if (bgCanvas.width > 0 && bgCanvas.height > 0) {
    ctx.drawImage(bgCanvas, 0, 0, width, height);
  }
  if (fgCanvas.width > 0 && fgCanvas.height > 0) {
    ctx.drawImage(fgCanvas, 0, 0, width, height);
  }

  return await new Promise<Blob>((resolve, reject) => {
    out.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Failed to encode PNG blob'));
        return;
      }
      resolve(blob);
    }, 'image/png');
  });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  try {
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    if (anchor.parentNode) {
      anchor.parentNode.removeChild(anchor);
    }
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
