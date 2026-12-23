import type { Creature } from '../../engine/Creature.ts';
import type { PatternKind } from '../../engine/types.ts';
import {
  type CachedPalette,
  clampIntFinite,
} from '../PaletteCache.ts';
import { type CreatureSpine, MAX_SPINE_NODES } from '../SpinePool.ts';
import type { LodLevel, VisualPreset } from '../types.ts';

const MAX_LOBE_POINTS = 24;

export interface BodyColorScratch {
  fill: string;
  stroke: string;
  armorPxScale: number;
}

export interface MorphologyDrawContext {
  readonly spineScreenX: Float32Array;
  readonly spineScreenY: Float32Array;
  readonly leftX: Float32Array;
  readonly leftY: Float32Array;
  readonly rightX: Float32Array;
  readonly rightY: Float32Array;
  readonly lobeX: Float32Array;
  readonly lobeY: Float32Array;
  currentEyePlacement: number;
  readonly bodyColorsScratch: BodyColorScratch;
}

export function createMorphologyDrawContext(): MorphologyDrawContext {
  return {
    spineScreenX: new Float32Array(MAX_SPINE_NODES),
    spineScreenY: new Float32Array(MAX_SPINE_NODES),
    leftX: new Float32Array(MAX_SPINE_NODES),
    leftY: new Float32Array(MAX_SPINE_NODES),
    rightX: new Float32Array(MAX_SPINE_NODES),
    rightY: new Float32Array(MAX_SPINE_NODES),
    lobeX: new Float32Array(MAX_LOBE_POINTS),
    lobeY: new Float32Array(MAX_LOBE_POINTS),
    currentEyePlacement: 0.5,
    bodyColorsScratch: { fill: '', stroke: '', armorPxScale: 1 },
  };
}

export function resolveBodyColors(
  mctx: MorphologyDrawContext,
  c: Creature,
  pal: CachedPalette,
  isHit: boolean,
  preset: VisualPreset,
): BodyColorScratch {
  const stage = c.getAgeModifiers().stage;
  const fill = isHit
    ? 'hsla(350, 92%, 70%, 0.88)'
    : stage === 'elder'
      ? 'hsla(215, 24%, 64%, 0.72)'
      : preset === 'scientific'
        ? pal.cytoSci
        : pal.cyto;
  const stroke = isHit
    ? 'rgba(255, 228, 232, 0.94)'
    : stage === 'juvenile'
      ? 'rgba(224, 242, 254, 0.90)'
      : stage === 'elder'
        ? 'rgba(203, 213, 225, 0.75)'
        : pal.rim;
  mctx.bodyColorsScratch.fill = fill;
  mctx.bodyColorsScratch.stroke = stroke;
  mctx.bodyColorsScratch.armorPxScale = 1;
  return mctx.bodyColorsScratch;
}

export function renderSerpentPatterns(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  pattern: PatternKind,
  nNodes: number,
  headR: number,
  secPal: CachedPalette,
  lod: LodLevel,
): void {
  if (pattern === 'solid' || nNodes < 4) return;
  const { spineScreenX, spineScreenY, leftX, leftY, rightX, rightY } = mctx;
  if (pattern === 'striped' || pattern === 'veined') {
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(1.0, headR * 0.16);
    ctx.beginPath();
    for (let i = 0; i < nNodes - 1; i++) {
      if (i === 0) ctx.moveTo(spineScreenX[i], spineScreenY[i]);
      else ctx.lineTo(spineScreenX[i], spineScreenY[i]);
    }
    ctx.stroke();
  } else if (pattern === 'banded' || pattern === 'crystalline') {
    ctx.strokeStyle = secPal.cyto;
    ctx.lineWidth = Math.max(1.2, headR * 0.22);
    for (let i = 1; i < nNodes - 1; i += 2) {
      ctx.beginPath();
      ctx.moveTo(leftX[i], leftY[i]);
      ctx.lineTo(rightX[i], rightY[i]);
      ctx.stroke();
    }
  } else if (pattern === 'spotted' && lod >= 1) {
    ctx.fillStyle = secPal.nucOuter;
    const dotR = Math.max(1.2, headR * 0.18);
    for (let i = 1; i < nNodes - 1; i += 2) {
      ctx.beginPath();
      ctx.arc(spineScreenX[i], spineScreenY[i], dotR, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (pattern === 'biolum_rings' && lod >= 1) {
    ctx.strokeStyle = secPal.nucOuter;
    ctx.lineWidth = Math.max(1.0, headR * 0.12);
    for (let i = 1; i < nNodes - 1; i += 2) {
      const ringR = Math.max(1.6, headR * (0.42 - (i / nNodes) * 0.18));
      ctx.beginPath();
      ctx.arc(spineScreenX[i], spineScreenY[i], ringR, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (pattern === 'mosaic' && lod >= 1) {
    ctx.fillStyle = secPal.armorPlate;
    const tileR = Math.max(1.2, headR * 0.18);
    for (let i = 1; i < nNodes - 1; i++) {
      const off = i % 2 === 0 ? 1 : -1;
      const mx = (spineScreenX[i] + (off > 0 ? leftX[i] : rightX[i])) * 0.5;
      const my = (spineScreenY[i] + (off > 0 ? leftY[i] : rightY[i])) * 0.5;
      ctx.fillRect(mx - tileR * 0.5, my - tileR * 0.5, tileR, tileR);
    }
  } else if (pattern === 'reticulated' && lod >= 1) {
    ctx.strokeStyle = secPal.armorPlate;
    ctx.lineWidth = Math.max(0.9, headR * 0.11);
    for (let i = 1; i < nNodes - 1; i++) {
      ctx.beginPath();
      ctx.moveTo(leftX[i - 1], leftY[i - 1]);
      ctx.lineTo(rightX[i], rightY[i]);
      ctx.moveTo(rightX[i - 1], rightY[i - 1]);
      ctx.lineTo(leftX[i], leftY[i]);
      ctx.stroke();
    }
  } else if (pattern === 'iridescent' && lod >= 1) {
    ctx.strokeStyle = secPal.nucOuter;
    ctx.lineWidth = Math.max(1.1, headR * 0.14);
    ctx.beginPath();
    for (let i = 0; i < nNodes - 1; i++) {
      const mx = (spineScreenX[i] + leftX[i]) * 0.5;
      const my = (spineScreenY[i] + leftY[i]) * 0.5;
      if (i === 0) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    }
    ctx.stroke();
  } else if (pattern === 'chevron' && lod >= 1) {
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(1.1, headR * 0.16);
    for (let i = 1; i < nNodes - 1; i += 2) {
      ctx.beginPath();
      ctx.moveTo(leftX[i], leftY[i]);
      ctx.lineTo(spineScreenX[i - 1], spineScreenY[i - 1]);
      ctx.lineTo(rightX[i], rightY[i]);
      ctx.stroke();
    }
  } else if (pattern === 'ocelli' && lod >= 1) {
    for (let i = 1; i < nNodes - 1; i += 2) {
      const rx = i % 4 === 1 ? leftX[i] : rightX[i];
      const ry = i % 4 === 1 ? leftY[i] : rightY[i];
      const ox = (spineScreenX[i] + rx) * 0.5;
      const oy = (spineScreenY[i] + ry) * 0.5;
      const oR = Math.max(1.8, headR * 0.25);
      ctx.fillStyle = secPal.nucOuter;
      ctx.beginPath();
      ctx.arc(ox, oy, oR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#09111f';
      ctx.beginPath();
      ctx.arc(ox, oy, oR * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (pattern === 'countershaded' && lod >= 1) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.42)';
    ctx.beginPath();
    for (let i = 0; i < nNodes; i++) {
      if (i === 0) ctx.moveTo(spineScreenX[i], spineScreenY[i]);
      else ctx.lineTo(leftX[i], leftY[i]);
    }
    for (let i = nNodes - 1; i >= 0; i--) {
      ctx.lineTo(spineScreenX[i], spineScreenY[i]);
    }
    ctx.closePath();
    ctx.fill();
  } else if (pattern === 'fractal_spots' && lod >= 1) {
    ctx.fillStyle = secPal.cyto;
    const rMain = Math.max(1.1, headR * 0.14);
    for (let i = 1; i < nNodes - 1; i += 2) {
      const cx = spineScreenX[i];
      const cy = spineScreenY[i];
      ctx.beginPath();
      ctx.arc(cx, cy, rMain, 0, Math.PI * 2);
      ctx.arc((cx + leftX[i]) * 0.5, (cy + leftY[i]) * 0.5, rMain * 0.65, 0, Math.PI * 2);
      ctx.arc((cx + rightX[i]) * 0.5, (cy + rightY[i]) * 0.5, rMain * 0.65, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export function renderNucleusCore(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rad: number,
  c: Creature,
  pal: CachedPalette,
  secPal: CachedPalette,
  eFrac: number,
  nowSec: number,
  lod: LodLevel,
): void {
  const pulse = 1 + 0.08 * Math.sin(nowSec * 3.4 + c.id);
  const rOuter = Math.max(1.5, rad * (0.28 + eFrac * 0.24) * pulse);
  ctx.fillStyle = pal.nucOuter;
  ctx.beginPath();
  ctx.arc(cx, cy, rOuter, 0, Math.PI * 2);
  ctx.fill();
  if (!c.starving && lod === 2) {
    ctx.fillStyle = c.traits.dietKind === 'carnivore' ? secPal.nucCore : pal.nucCore;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(1.0, rOuter * 0.48), 0, Math.PI * 2);
    ctx.fill();
  }
}

export function renderSpecializedOrganOverlays(
  ctx: CanvasRenderingContext2D,
  c: Creature,
  sx: number,
  sy: number,
  renderAngle: number,
  headR: number,
  _pal: CachedPalette,
  _secPal: CachedPalette,
  swimPhase: number,
  nowSec: number,
  lod: LodLevel,
): void {
  // 1. Mixotrophic chlorophyll dorsal frond cue
  if (c.traits.photoAutotrophy > 0.16 && lod >= 1) {
    const cosA = Math.cos(renderAngle);
    const sinA = Math.sin(renderAngle);
    const perpX = -sinA;
    const perpY = cosA;
    const lobeR = Math.max(1.6, headR * 0.24);
    ctx.fillStyle = 'rgba(52, 211, 153, 0.78)';
    ctx.strokeStyle = 'rgba(236, 253, 245, 0.72)';
    ctx.lineWidth = 0.8;
    for (let side = -1; side <= 1; side += 2) {
      const lx = sx + perpX * headR * 0.62 * side - cosA * headR * 0.12;
      const ly = sy + perpY * headR * 0.62 * side - sinA * headR * 0.12;
      ctx.beginPath();
      ctx.arc(lx, ly, lobeR, 0, Math.PI * 2);
      ctx.fill();
      if (lod === 2) ctx.stroke();
    }
  }

  // 2. Bioluminescent lure stalk / beacon ring
  if (c.traits.biolumPower > 0.18 && lod >= 1) {
    const pulse = 0.65 + 0.35 * Math.sin(nowSec * 4.5 + c.id);
    const lx = sx + Math.cos(renderAngle) * headR * 1.18;
    const ly = sy + Math.sin(renderAngle) * headR * 1.18;
    ctx.fillStyle = `rgba(34, 211, 238, ${0.45 + 0.45 * pulse})`;
    ctx.beginPath();
    ctx.arc(lx, ly, Math.max(1.5, headR * 0.24 * pulse), 0, Math.PI * 2);
    ctx.fill();
    if (c.lastBurst < -0.15) {
      ctx.strokeStyle = `rgba(103, 232, 249, ${0.42 * pulse})`;
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.arc(lx, ly, headR * (0.45 + 0.25 * pulse), 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // 3. Bio-electric stun/discharge crackle cue
  if (c.stunTimer > 0 || (c.traits.shockPower > 0.15 && c.shockCooldown > 28)) {
    ctx.strokeStyle = c.stunTimer > 0 ? '#fde047' : '#38bdf8';
    ctx.lineWidth = Math.max(1.1, headR * 0.13);
    ctx.beginPath();
    for (let k = 0; k < 5; k++) {
      const a = swimPhase * 2 + (k / 5) * Math.PI * 2;
      const rIn = headR * 0.95;
      const rOut = headR * 1.48;
      ctx.moveTo(sx + Math.cos(a) * rIn, sy + Math.sin(a) * rIn);
      ctx.lineTo(sx + Math.cos(a + 0.25) * rOut, sy + Math.sin(a + 0.25) * rOut);
    }
    ctx.stroke();
  }
}

export function renderEyespotsOnHead(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  headX: number,
  headY: number,
  headR: number,
  renderAngle: number,
  eyeCount: number,
  eyeSizeFactor: number,
  lod: LodLevel,
): void {
  const cosA = Math.cos(renderAngle);
  const sinA = Math.sin(renderAngle);
  const ep = mctx.currentEyePlacement;
  const eyeRadius = Math.max(1.25, headR * (0.14 + eyeSizeFactor * 0.13));
  const eyeForward = headR * (0.18 + ep * 0.38);
  const eyeSideMax = headR * (0.64 - ep * 0.34);
  const perpX = -sinA;
  const perpY = cosA;

  for (let e = 0; e < eyeCount; e++) {
    let sideFrac = 0;
    if (eyeCount === 2) sideFrac = e === 0 ? -0.9 : 0.9;
    else if (eyeCount === 3) sideFrac = e === 0 ? -1.0 : e === 1 ? 0 : 1.0;
    else if (eyeCount >= 4) sideFrac = (e / (eyeCount - 1)) * 2 - 1;

    const fwd = eyeForward * (1 - Math.abs(sideFrac) * 0.25);
    const ex = headX + cosA * fwd + perpX * eyeSideMax * sideFrac;
    const ey = headY + sinA * fwd + perpY * eyeSideMax * sideFrac;

    ctx.fillStyle = '#e0f2fe';
    ctx.beginPath();
    ctx.arc(ex, ey, eyeRadius, 0, Math.PI * 2);
    ctx.fill();

    if (lod === 2 && eyeRadius > 1.7) {
      ctx.fillStyle = '#09111f';
      ctx.beginPath();
      ctx.arc(
        ex + cosA * eyeRadius * 0.28,
        ey + sinA * eyeRadius * 0.28,
        eyeRadius * 0.48,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }
}

export function renderPropulsionAppendages(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  c: Creature,
  renderAngle: number,
  nNodes: number,
  headR: number,
  tailX: number,
  tailY: number,
  tailAngle: number,
  swimPhase: number,
  thrustAbs: number,
  speedFactor: number,
  pal: CachedPalette,
  secPal: CachedPalette,
  lod: LodLevel,
): void {
  const segs = c.genome.segments;
  const appMult = c.genome.appendageLength;
  const flagellumLen = Math.max(
    5,
    headR * (0.95 + speedFactor * 1.15 + Math.min(0.65, thrustAbs * 0.65)) * appMult,
  );
  const waveAmp = Math.max(
    1.6,
    headR * (0.20 + speedFactor * 0.22 + Math.min(0.55, thrustAbs * 0.5)),
  );
  const tx = Math.cos(tailAngle);
  const ty = Math.sin(tailAngle);
  const px = -ty;
  const py = tx;

  ctx.strokeStyle = pal.rim;
  ctx.lineWidth = Math.max(1.0, headR * (0.14 + speedFactor * 0.08));
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(tailX, tailY);

  const w1 = Math.sin(swimPhase) * waveAmp;
  const w2 = Math.sin(swimPhase - 1.55) * waveAmp * 1.18;
  ctx.bezierCurveTo(
    tailX + tx * flagellumLen * 0.35 + px * w1,
    tailY + ty * flagellumLen * 0.35 + py * w1,
    tailX + tx * flagellumLen * 0.72 - px * w2,
    tailY + ty * flagellumLen * 0.72 - py * w2,
    tailX + tx * flagellumLen + px * w2 * 0.65,
    tailY + ty * flagellumLen + py * w2 * 0.65,
  );
  ctx.stroke();

  const maxFins = lod === 2 ? 3 : 2;
  let drawnFins = 0;
  for (let s = 0; s < segs.length && drawnFins < maxFins; s++) {
    if (segs[s].type !== 'thruster' && segs[s].type !== 'fin_wing') continue;
    drawnFins += 1;
    const nodeIdx = Math.min(
      nNodes - 2,
      Math.max(1, Math.round((s / Math.max(1, segs.length)) * (nNodes - 1))),
    );
    const sx = mctx.spineScreenX[nodeIdx];
    const sy = mctx.spineScreenY[nodeIdx];
    const finSwing = Math.sin(swimPhase - s * 0.85) * (0.20 + thrustAbs * 0.48);
    const ratio = segs[s].radius / Math.max(0.15, c.traits.boundingRadius);
    const finLen = Math.max(
      4,
      headR * (0.58 + ratio * 0.30 + speedFactor * 0.34) * appMult,
    );

    const bodyDx = mctx.spineScreenX[nodeIdx - 1] - mctx.spineScreenX[nodeIdx];
    const bodyDy = mctx.spineScreenY[nodeIdx - 1] - mctx.spineScreenY[nodeIdx];
    const bodyAng = Math.hypot(bodyDx, bodyDy) > 0.01 ? Math.atan2(bodyDy, bodyDx) : renderAngle;

    ctx.fillStyle = segs[s].type === 'fin_wing' ? secPal.fin : pal.fin;
    for (let side = -1; side <= 1; side += 2) {
      const finAng = bodyAng + side * (Math.PI * 0.68 + finSwing);
      const fx = sx + Math.cos(finAng) * finLen;
      const fy = sy + Math.sin(finAng) * finLen;

      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(
        sx + Math.cos(finAng - side * 0.35) * finLen * 0.65,
        sy + Math.sin(finAng - side * 0.35) * finLen * 0.65,
        fx,
        fy,
      );
      ctx.quadraticCurveTo(
        sx + Math.cos(finAng + side * 0.25) * finLen * 0.45,
        sy + Math.sin(finAng + side * 0.25) * finLen * 0.45,
        sx,
        sy,
      );
      ctx.fill();
    }
  }
}

export function renderFeedingAndSensoryHead(
  ctx: CanvasRenderingContext2D,
  c: Creature,
  renderAngle: number,
  headX: number,
  headY: number,
  headR: number,
  jawOpen: number,
  swimPhase: number,
  smellNorm: number,
  pal: CachedPalette,
  lod: LodLevel,
): void {
  const cosA = Math.cos(renderAngle);
  const sinA = Math.sin(renderAngle);
  const tipX = headX + cosA * headR * 0.64;
  const tipY = headY + sinA * headR * 0.64;

  if (smellNorm > 0.22) {
    const antLen = Math.max(4, headR * (0.40 + smellNorm * 0.52) * c.genome.appendageLength);
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.72)';
    ctx.lineWidth = Math.max(0.85, headR * 0.08);
    for (let side = -1; side <= 1; side += 2) {
      const sway = Math.sin(swimPhase * 0.9 + side) * 0.14;
      const antA = renderAngle + side * (0.72 + sway);
      const midX = headX + cosA * headR * 0.5 + Math.cos(antA) * antLen * 0.55;
      const midY = headY + sinA * headR * 0.5 + Math.sin(antA) * antLen * 0.55;
      const endX = headX + cosA * headR * 0.5 + Math.cos(antA - side * 0.18) * antLen;
      const endY = headY + sinA * headR * 0.5 + Math.sin(antA - side * 0.18) * antLen;
      ctx.beginPath();
      ctx.moveTo(headX + cosA * headR * 0.42, headY + sinA * headR * 0.42);
      ctx.quadraticCurveTo(midX, midY, endX, endY);
      ctx.stroke();

      if (lod === 2) {
        ctx.fillStyle = '#7dd3fc';
        ctx.beginPath();
        ctx.arc(endX, endY, Math.max(1.2, headR * 0.09), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.lineCap = 'round';
  const dentition = c.genome.dentition;
  if (c.traits.dietKind === 'carnivore' || dentition >= 0.62) {
    const openAngle = 0.22 + jawOpen * 0.58;
    const jawLen = Math.max(4.5, headR * (0.82 + dentition * 0.28));
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.95)';
    ctx.lineWidth = Math.max(1.3, headR * 0.17);

    for (let side = -1; side <= 1; side += 2) {
      const baseA = renderAngle + side * openAngle;
      const elbowX = tipX + Math.cos(baseA) * jawLen * 0.65;
      const elbowY = tipY + Math.sin(baseA) * jawLen * 0.65;
      const pincerX = elbowX + Math.cos(renderAngle - side * 0.36) * jawLen * 0.58;
      const pincerY = elbowY + Math.sin(renderAngle - side * 0.36) * jawLen * 0.58;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.quadraticCurveTo(elbowX, elbowY, pincerX, pincerY);
      ctx.stroke();
    }
  } else if (c.traits.dietKind === 'omnivore' || dentition >= 0.34) {
    const openAngle = 0.24 + jawOpen * 0.44;
    const jawLen = Math.max(3.8, headR * (0.62 + dentition * 0.18));
    ctx.strokeStyle = pal.cilia;
    ctx.lineWidth = Math.max(1.1, headR * 0.13);

    for (let side = -1; side <= 1; side += 2) {
      const baseA = renderAngle + side * openAngle;
      const elbowX = tipX + Math.cos(baseA) * jawLen * 0.65;
      const elbowY = tipY + Math.sin(baseA) * jawLen * 0.65;
      const pincerX = elbowX + Math.cos(renderAngle - side * 0.28) * jawLen * 0.5;
      const pincerY = elbowY + Math.sin(renderAngle - side * 0.28) * jawLen * 0.5;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.quadraticCurveTo(elbowX, elbowY, pincerX, pincerY);
      ctx.stroke();
    }
  } else {
    // Flat grinding molar plate flanked by filtering cilia for specialized herbivores
    const molarW = Math.max(2.6, headR * 0.46);
    const molarT = Math.max(1.2, headR * 0.16);
    ctx.save();
    ctx.translate(tipX, tipY);
    ctx.rotate(renderAngle);
    ctx.fillStyle = pal.cilia;
    ctx.fillRect(-molarT * 0.5, -molarW * 0.5, molarT, molarW);
    ctx.restore();

    const ciliaCount = lod === 2 ? 7 : 5;
    const ciliaLen = Math.max(3, headR * 0.58);
    ctx.strokeStyle = pal.cilia;
    ctx.lineWidth = Math.max(0.85, headR * 0.085);
    for (let i = 0; i < ciliaCount; i++) {
      const frac = ciliaCount > 1 ? i / (ciliaCount - 1) - 0.5 : 0;
      const a = renderAngle + frac * 1.15 + Math.sin(swimPhase * 1.35 + i * 0.9) * 0.16;
      const bx = tipX + Math.cos(a) * (headR * 0.12);
      const by = tipY + Math.sin(a) * (headR * 0.12);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + Math.cos(a) * ciliaLen, by + Math.sin(a) * ciliaLen);
      ctx.stroke();
    }
  }
}

export function renderLod0Body(
  ctx: CanvasRenderingContext2D,
  c: Creature,
  spine: CreatureSpine | undefined,
  renderAngle: number,
  sx: number,
  sy: number,
  scale: number,
  pal: CachedPalette,
  secPal: CachedPalette,
  isHit: boolean,
  isScientific: boolean,
): void {
  const ageMod = c.getAgeModifiers();
  const rPx = Math.max(2.2, c.traits.boundingRadius * ageMod.sizeScale * scale);
  const lMult = spine ? spine.lengthMult : 1.0;
  const wMult = spine ? spine.widthMult : 1.0;
  const bodyPlan = c.traits.bodyPlan;
  const sym = clampIntFinite(c.genome.symmetryOrder, 5, 3, 7);
  const spin = spine ? spine.spinAngle : 0;
  const phase = spine ? spine.gaitPhase : (c.id * 0.9) % (Math.PI * 2);

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(
    bodyPlan === 'echinoderm' || bodyPlan === 'radiolarian'
      ? renderAngle * 0.35 + spin
      : renderAngle,
  );
  if (ageMod.stage === 'elder') {
    ctx.globalAlpha = 0.82;
  }

  const needsOutline = c.traits.armorFactor > 0.18 || isScientific || ageMod.stage !== 'adult';
  const outlineStrokeStyle =
    ageMod.stage === 'juvenile'
      ? 'rgba(224, 242, 254, 0.85)'
      : ageMod.stage === 'elder'
        ? 'rgba(203, 213, 225, 0.72)'
        : pal.rim;
  const outlineLineWidth = 0.85 + c.traits.armorFactor * 1.4;
  let outlined = false;

  const bodyFillStyle = isHit
    ? 'hsl(350, 92%, 72%)'
    : isScientific
      ? pal.lod0Sci
      : pal.lod0Fill;
  ctx.fillStyle = bodyFillStyle;

  if (bodyPlan === 'manta') {
    const span = rPx * 1.55 * Math.max(0.85, c.genome.appendageLength * 0.9);
    const len = rPx * 1.15;
    ctx.beginPath();
    ctx.moveTo(len * 0.95, 0);
    ctx.lineTo(0, span);
    ctx.lineTo(-len * 0.72, span * 0.32);
    ctx.lineTo(-len * 1.38, 0);
    ctx.lineTo(-len * 0.72, -span * 0.32);
    ctx.lineTo(0, -span);
    ctx.closePath();
    ctx.fill();
  } else if (bodyPlan === 'medusa') {
    const bellR = rPx * 0.96;
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(0.8, rPx * 0.16);
    for (let t = -1; t <= 1; t++) {
      const ty = t * bellR * 0.45;
      ctx.beginPath();
      ctx.moveTo(0, ty);
      ctx.lineTo(-rPx * 1.35, ty + Math.sin(phase + t) * rPx * 0.24);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(bellR * 0.22, 0, bellR, -Math.PI * 0.56, Math.PI * 0.56);
    ctx.quadraticCurveTo(-bellR * 0.12, 0, bellR * 0.22, -bellR);
    ctx.closePath();
    ctx.fill();
  } else if (bodyPlan === 'arthropod') {
    const len = rPx * 1.25 * lMult;
    const wid = rPx * 0.78 * wMult;
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(0.85, rPx * 0.16);
    for (let p = -1; p <= 1; p++) {
      const lx = p * len * 0.42;
      ctx.beginPath();
      ctx.moveTo(lx, -wid * 0.65);
      ctx.lineTo(lx - len * 0.12, -wid * 1.42);
      ctx.moveTo(lx, wid * 0.65);
      ctx.lineTo(lx - len * 0.12, wid * 1.42);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(len * 0.96, 0);
    ctx.lineTo(len * 0.42, wid * 0.85);
    ctx.lineTo(-len * 0.78, wid * 0.72);
    ctx.lineTo(-len * 1.05, 0);
    ctx.lineTo(-len * 0.78, -wid * 0.72);
    ctx.lineTo(len * 0.42, -wid * 0.85);
    ctx.closePath();
    ctx.fill();
  } else if (bodyPlan === 'echinoderm') {
    const pts = sym * 2;
    const outerR = rPx * 1.38;
    const innerR = rPx * 0.52;
    ctx.beginPath();
    for (let p = 0; p < pts; p++) {
      const ang = (p / pts) * Math.PI * 2;
      const rad = p % 2 === 0 ? outerR : innerR;
      const px = Math.cos(ang) * rad;
      const py = Math.sin(ang) * rad;
      if (p === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else if (bodyPlan === 'amoeboid') {
    const pts = 8;
    ctx.beginPath();
    for (let p = 0; p < pts; p++) {
      const ang = (p / pts) * Math.PI * 2;
      const rad = rPx * (0.86 + 0.34 * Math.sin(ang * sym + phase));
      const px = Math.cos(ang) * rad;
      const py = Math.sin(ang) * rad;
      if (p === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else if (bodyPlan === 'cephalopod') {
    const mLen = rPx * 1.45 * lMult;
    const mWid = rPx * 0.72 * wMult;
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(0.85, rPx * 0.14);
    for (let t = -1; t <= 1; t += 0.66) {
      ctx.beginPath();
      ctx.moveTo(-mLen * 0.38, t * mWid * 0.42);
      ctx.lineTo(-mLen * 1.32, t * mWid * 0.62 + Math.sin(phase + t * 2) * rPx * 0.25);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(mLen * 1.05, 0);
    ctx.quadraticCurveTo(mLen * 0.35, mWid * 1.15, -mLen * 0.15, mWid * 0.72);
    ctx.lineTo(-mLen * 0.45, mWid * 0.48);
    ctx.lineTo(-mLen * 0.45, -mWid * 0.48);
    ctx.lineTo(-mLen * 0.15, -mWid * 0.72);
    ctx.quadraticCurveTo(mLen * 0.35, -mWid * 1.15, mLen * 1.05, 0);
    ctx.closePath();
    ctx.fill();
  } else if (bodyPlan === 'crustacean') {
    const len = rPx * 1.28 * lMult;
    const wid = rPx * 0.94 * wMult;
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(1.0, rPx * 0.19);
    for (let side = -1; side <= 1; side += 2) {
      ctx.beginPath();
      ctx.moveTo(len * 0.45, side * wid * 0.55);
      ctx.lineTo(len * 1.18, side * wid * 0.95);
      ctx.lineTo(len * 1.38, side * wid * 0.45);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(len * 0.95, 0);
    ctx.lineTo(len * 0.40, wid * 0.98);
    ctx.lineTo(-len * 0.65, wid * 0.76);
    ctx.lineTo(-len * 1.10, wid * 0.28);
    ctx.lineTo(-len * 1.10, -wid * 0.28);
    ctx.lineTo(-len * 0.65, -wid * 0.76);
    ctx.lineTo(len * 0.40, -wid * 0.98);
    ctx.closePath();
    ctx.fill();
  } else if (bodyPlan === 'ciliate') {
    const len = rPx * 1.32 * lMult;
    const wid = rPx * 0.76 * wMult;
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(0.75, rPx * 0.11);
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * Math.PI * 2;
      const bx = Math.cos(ang) * len * 0.95;
      const by = Math.sin(ang) * wid * 0.95;
      const beat = Math.sin(phase * 1.6 + k) * 0.28;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + Math.cos(ang + beat) * rPx * 0.42, by + Math.sin(ang + beat) * rPx * 0.42);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.ellipse(0, 0, len, wid, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (bodyPlan === 'siphonophore') {
    const zLen = rPx * 1.72 * lMult;
    const zR = Math.max(1.4, rPx * 0.48 * wMult);
    for (let z = 0; z < 4; z++) {
      const frac = z / 3;
      const zx = zLen * (0.68 - frac * 1.52);
      const zy = Math.sin(phase - z * 0.9) * rPx * (0.14 + frac * 0.28);
      ctx.fillStyle = z % 2 === 0 ? bodyFillStyle : secPal.lod0Fill;
      ctx.beginPath();
      ctx.arc(zx, zy, zR * (1.0 - frac * 0.34), 0, Math.PI * 2);
      ctx.fill();
      if (needsOutline) {
        ctx.strokeStyle = outlineStrokeStyle;
        ctx.lineWidth = outlineLineWidth;
        ctx.stroke();
      }
    }
    ctx.fillStyle = bodyFillStyle;
    outlined = true;
  } else if (bodyPlan === 'trilobite') {
    const len = rPx * 1.32 * lMult;
    const wid = rPx * 0.96 * wMult;
    ctx.beginPath();
    ctx.ellipse(-len * 0.05, 0, len, wid, 0, 0, Math.PI * 2);
    ctx.fill();
    if (needsOutline) {
      ctx.strokeStyle = outlineStrokeStyle;
      ctx.lineWidth = outlineLineWidth;
      ctx.stroke();
      outlined = true;
    }
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(0.8, rPx * 0.14);
    ctx.beginPath();
    ctx.moveTo(len * 0.32, -wid * 0.92);
    ctx.quadraticCurveTo(len * 0.65, 0, len * 0.32, wid * 0.92);
    ctx.stroke();
  } else if (bodyPlan === 'nautilus') {
    const shellR = rPx * 1.05;
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(0.8, rPx * 0.12);
    for (let t = -1; t <= 1; t++) {
      ctx.beginPath();
      ctx.moveTo(shellR * 0.55, t * shellR * 0.35);
      ctx.lineTo(shellR * 1.38, t * shellR * 0.45 + Math.sin(phase + t) * rPx * 0.18);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(-shellR * 0.15, 0, shellR, 0, Math.PI * 2);
    ctx.fill();
  } else if (bodyPlan === 'radiolarian') {
    const sp = sym;
    const outerR = rPx * 1.45;
    const innerR = rPx * 0.72;
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(0.8, rPx * 0.12);
    for (let k = 0; k < sp; k++) {
      const ang = (k / sp) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * innerR * 0.8, Math.sin(ang) * innerR * 0.8);
      ctx.lineTo(Math.cos(ang) * outerR, Math.sin(ang) * outerR);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, innerR, 0, Math.PI * 2);
    ctx.fill();
  } else if (bodyPlan === 'leviathan') {
    const len = rPx * 1.62 * lMult;
    const wid = rPx * 0.72 * wMult;
    const sway = Math.sin(phase) * wid * 0.42;
    ctx.beginPath();
    ctx.moveTo(len * 1.08, 0);
    ctx.lineTo(len * 0.35, wid * 0.96);
    ctx.lineTo(-len * 0.52, wid * 0.45 + sway * 0.4);
    ctx.lineTo(-len * 1.25, wid * 0.82 - sway * 0.5);
    ctx.lineTo(-len * 0.92, -sway * 0.3);
    ctx.lineTo(-len * 1.25, -wid * 0.82 - sway * 0.5);
    ctx.lineTo(-len * 0.52, -wid * 0.45 + sway * 0.4);
    ctx.lineTo(len * 0.35, -wid * 0.96);
    ctx.closePath();
    ctx.fill();
  } else if (bodyPlan === 'rotifer') {
    const rx = rPx * 1.05;
    const ry = rPx * 0.62;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = secPal.nucOuter;
    ctx.beginPath();
    ctx.arc(rx * 0.85, -ry * 0.55, rPx * 0.34, 0, Math.PI * 2);
    ctx.arc(rx * 0.85, ry * 0.55, rPx * 0.34, 0, Math.PI * 2);
    ctx.fill();
  } else if (bodyPlan === 'salp') {
    const rx = rPx * 1.25 * lMult;
    const ry = rPx * 0.62 * wMult;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(0.8, rPx * 0.14);
    ctx.stroke();
  } else if (bodyPlan === 'annelid') {
    const lenR = rPx * 1.56 * lMult;
    const widR = rPx * 0.52 * wMult;
    ctx.beginPath();
    ctx.ellipse(0, 0, lenR, widR, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(0.8, rPx * 0.12);
    for (let t = -2; t <= 2; t++) {
      ctx.beginPath();
      ctx.moveTo(t * lenR * 0.32, -widR);
      ctx.lineTo(t * lenR * 0.32, widR);
      ctx.stroke();
    }
  } else if (bodyPlan === 'crinoid') {
    const armCount = 5;
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(0.9, rPx * 0.14);
    for (let k = 0; k < armCount; k++) {
      const ang = (k / armCount) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(ang) * rPx * 1.4, Math.sin(ang) * rPx * 1.4);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, 0, rPx * 0.68, 0, Math.PI * 2);
    ctx.fill();
  } else if (bodyPlan === 'eurypterid') {
    const len = rPx * 1.38 * lMult;
    const wid = rPx * 0.78 * wMult;
    ctx.beginPath();
    ctx.moveTo(len * 0.95, 0);
    ctx.lineTo(len * 0.32, wid);
    ctx.lineTo(-len * 0.55, wid * 0.55);
    ctx.lineTo(-len * 1.32, 0);
    ctx.lineTo(-len * 0.55, -wid * 0.55);
    ctx.lineTo(len * 0.32, -wid);
    ctx.closePath();
    ctx.fill();
  } else if (bodyPlan === 'comb_jelly') {
    const rx = rPx * 1.1;
    const ry = rPx * 0.85;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = secPal.nucOuter;
    ctx.lineWidth = Math.max(0.8, rPx * 0.13);
    for (let r = -1; r <= 1; r++) {
      ctx.beginPath();
      ctx.moveTo(rx * 0.5, r * ry * 0.48);
      ctx.lineTo(-rx * 0.5, r * ry * 0.48);
      ctx.stroke();
    }
  } else {
    // Serpent sinuous ribbon
    const lenR = rPx * 1.48 * lMult;
    const widR = rPx * 0.62 * wMult;
    const sway = Math.sin(phase) * widR * 0.55;
    ctx.beginPath();
    ctx.moveTo(lenR, 0);
    ctx.quadraticCurveTo(lenR * 0.25, widR, -lenR * 0.3, widR * 0.48 + sway * 0.5);
    ctx.lineTo(-lenR * 1.22, -sway);
    ctx.lineTo(-lenR * 0.3, -widR * 0.48 + sway * 0.5);
    ctx.quadraticCurveTo(lenR * 0.25, -widR, lenR, 0);
    ctx.closePath();
    ctx.fill();
  }

  if (needsOutline && !outlined) {
    ctx.strokeStyle = outlineStrokeStyle;
    ctx.lineWidth = outlineLineWidth;
    ctx.stroke();
  }

  // Subtle secondary accent core dot for immediate species distinction at overview
  if (rPx >= 3.0) {
    ctx.fillStyle = secPal.nucOuter;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1.1, rPx * 0.28), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}
