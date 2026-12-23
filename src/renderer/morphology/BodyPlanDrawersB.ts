import type { Creature } from '../../engine/Creature.ts';
import {
  type CachedPalette,
  clampIntFinite,
  DASH_EMPTY,
  safeBodyAspect,
} from '../PaletteCache.ts';
import type { LodLevel, VisualPreset } from '../types.ts';
import {
  type MorphologyDrawContext,
  renderEyespotsOnHead,
  renderFeedingAndSensoryHead,
  renderNucleusCore,
  renderSerpentPatterns,
  resolveBodyColors,
} from './MorphologyContext.ts';

export function renderTrilobiteBody(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  c: Creature,
  sx: number,
  sy: number,
  renderAngle: number,
  headR: number,
  _wMult: number,
  armorNorm: number,
  eyeCount: number,
  eyeSizeFactor: number,
  smellNorm: number,
  jawOpen: number,
  gaitPhase: number,
  pal: CachedPalette,
  secPal: CachedPalette,
  eFrac: number,
  isHit: boolean,
  lod: LodLevel,
  preset: VisualPreset,
  nowSec: number,
  scale: number,
): void {
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const cosA = Math.cos(renderAngle);
  const sinA = Math.sin(renderAngle);
  const perpX = -sinA;
  const perpY = cosA;
  const bodyLen = Math.max(headR * 2.25, c.effectiveRadius() * scale * 1.9 * safeBodyAspect(c.genome.bodyAspect) * 0.72);
  const bodyWid = headR * 1.15;

  // Articulated biramous pleural legs along lateral thoracic margins
  const pairCount = clampIntFinite(c.genome.limbCount, 3, 3, 7);
  const legSpan = bodyWid * (0.65 + 0.35 * c.genome.appendageLength);
  ctx.strokeStyle = pal.armorPlate;
  ctx.lineWidth = Math.max(1.0, headR * 0.14);
  ctx.lineCap = 'round';
  for (let i = 0; i < pairCount; i++) {
    const frac = pairCount > 1 ? i / (pairCount - 1) - 0.5 : 0;
    const ax = sx - cosA * (frac * bodyLen * 0.85);
    const ay = sy - sinA * (frac * bodyLen * 0.85);
    const swing = Math.sin(gaitPhase + i * 0.8) * 0.35;
    for (let side = -1; side <= 1; side += 2) {
      const lAng = renderAngle + side * (Math.PI * 0.58 + swing * side);
      ctx.beginPath();
      ctx.moveTo(ax + perpX * side * bodyWid * 0.55, ay + perpY * side * bodyWid * 0.55);
      ctx.lineTo(ax + Math.cos(lAng) * legSpan, ay + Math.sin(lAng) * legSpan);
      ctx.stroke();
    }
  }

  // 3-lobed ovoid shield carapace
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(renderAngle);
  ctx.fillStyle = colors.fill;
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = Math.max(1.2, (1.25 + armorNorm * 1.8) * colors.armorPxScale);
  ctx.beginPath();
  ctx.ellipse(0, 0, bodyLen * 0.65, bodyWid, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Central rachis axial lobe + curved cephalon suture
  ctx.fillStyle = c.genome.patternKind === 'iridescent' ? secPal.nucOuter : secPal.cyto;
  ctx.beginPath();
  ctx.ellipse(-bodyLen * 0.05, 0, bodyLen * 0.52, bodyWid * 0.36, 0, 0, Math.PI * 2);
  ctx.fill();

  if (lod >= 1) {
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(0.9, headR * 0.09);
    for (let r = -2; r <= 2; r++) {
      const rx = r * bodyLen * 0.16;
      ctx.beginPath();
      ctx.moveTo(rx, -bodyWid * 0.85);
      ctx.quadraticCurveTo(rx + bodyLen * 0.08, 0, rx, bodyWid * 0.85);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(bodyLen * 0.24, -bodyWid * 0.86);
    ctx.quadraticCurveTo(bodyLen * 0.56, 0, bodyLen * 0.24, bodyWid * 0.86);
    ctx.stroke();
  }
  ctx.restore();

  renderNucleusCore(ctx, sx, sy, headR * 0.65, c, pal, secPal, eFrac, nowSec, lod);
  const headX = sx + cosA * bodyLen * 0.38;
  const headY = sy + sinA * bodyLen * 0.38;
  renderFeedingAndSensoryHead(
    ctx,
    c,
    renderAngle,
    headX,
    headY,
    headR * 0.82,
    jawOpen,
    gaitPhase,
    smellNorm,
    pal,
    lod,
  );
  if (eyeCount > 0) {
    renderEyespotsOnHead(ctx, mctx, headX, headY, headR * 0.88, renderAngle, eyeCount, eyeSizeFactor, lod);
  }
}

export function renderNautilusBody(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  c: Creature,
  sx: number,
  sy: number,
  renderAngle: number,
  headR: number,
  spineWidthMult: number,
  armorNorm: number,
  eyeCount: number,
  eyeSizeFactor: number,
  jawOpen: number,
  swimPhase: number,
  pal: CachedPalette,
  secPal: CachedPalette,
  eFrac: number,
  isHit: boolean,
  lod: LodLevel,
  preset: VisualPreset,
  nowSec: number,
  scale: number,
): void {
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const shellR = Math.max(headR * 1.15, c.effectiveRadius() * scale * 1.1 * spineWidthMult);
  const cosA = Math.cos(renderAngle);
  const sinA = Math.sin(renderAngle);
  const headX = sx + cosA * shellR * 0.62;
  const headY = sy + sinA * shellR * 0.62;

  // Cirri / siphon tentacles projecting ahead of aperture
  const tentCount = clampIntFinite(c.genome.limbCount, 4, 4, 8);
  const tentLen = Math.max(5, shellR * (0.72 + 0.45 * c.genome.appendageLength));
  ctx.strokeStyle = secPal.rim;
  ctx.lineWidth = Math.max(1.0, headR * 0.13);
  ctx.lineCap = 'round';
  for (let t = 0; t < tentCount; t++) {
    const frac = tentCount > 1 ? t / (tentCount - 1) - 0.5 : 0;
    const sway = Math.sin(swimPhase * 1.3 + t * 0.8) * 0.24;
    const tAng = renderAngle + frac * 0.95 + sway;
    ctx.beginPath();
    ctx.moveTo(headX, headY);
    ctx.lineTo(headX + Math.cos(tAng) * tentLen, headY + Math.sin(tAng) * tentLen);
    ctx.stroke();
  }

  // Chambered logarithmic spiral shell
  ctx.save();
  ctx.translate(sx - cosA * shellR * 0.18, sy - sinA * shellR * 0.18);
  ctx.rotate(renderAngle);
  ctx.fillStyle = colors.fill;
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = Math.max(1.2, (1.2 + armorNorm * 1.7) * colors.armorPxScale);
  ctx.beginPath();
  ctx.arc(0, 0, shellR, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (lod >= 1) {
    ctx.strokeStyle = c.genome.patternKind === 'iridescent' ? secPal.nucOuter : secPal.rim;
    ctx.lineWidth = Math.max(1.0, shellR * 0.11);
    ctx.beginPath();
    for (let a = 0; a <= Math.PI * 3.2; a += 0.26) {
      const sr = shellR * 0.15 * Math.exp(0.18 * a);
      const px = Math.cos(a) * Math.min(shellR * 0.88, sr);
      const py = Math.sin(a) * Math.min(shellR * 0.88, sr);
      if (a === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();

  renderNucleusCore(ctx, sx, sy, shellR * 0.56, c, pal, secPal, eFrac, nowSec, lod);
  renderFeedingAndSensoryHead(
    ctx,
    c,
    renderAngle,
    headX,
    headY,
    headR * 0.78,
    jawOpen,
    swimPhase,
    0.32,
    pal,
    lod,
  );
  if (eyeCount > 0) {
    renderEyespotsOnHead(ctx, mctx, headX, headY, headR * 0.82, renderAngle, eyeCount, eyeSizeFactor, lod);
  }
}

export function renderRadiolarianBody(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  c: Creature,
  sx: number,
  sy: number,
  renderAngle: number,
  headR: number,
  armorNorm: number,
  eyeCount: number,
  eyeSizeFactor: number,
  gaitPhase: number,
  spinAngle: number,
  pal: CachedPalette,
  secPal: CachedPalette,
  eFrac: number,
  isHit: boolean,
  lod: LodLevel,
  preset: VisualPreset,
  nowSec: number,
  scale: number,
): void {
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const sym = clampIntFinite(c.genome.symmetryOrder, 6, 4, 8);
  const coreR = Math.max(headR * 0.95, c.effectiveRadius() * scale * 0.95);
  const spineLen = coreR * (1.25 + 0.55 * c.genome.appendageLength);
  const rot = renderAngle * 0.35 + spinAngle;

  // Siliceous mineral test rays & hexagonal lattice frame
  ctx.strokeStyle = secPal.rim;
  ctx.lineWidth = Math.max(1.0, coreR * 0.12);
  for (let k = 0; k < sym; k++) {
    const ang = rot + (k / sym) * Math.PI * 2;
    const sxOut = sx + Math.cos(ang) * spineLen;
    const syOut = sy + Math.sin(ang) * spineLen;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sxOut, syOut);
    ctx.stroke();

    if (lod === 2) {
      const nextAng = rot + ((k + 1) / sym) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(sx + Math.cos(ang) * coreR * 0.82, sy + Math.sin(ang) * coreR * 0.82);
      ctx.lineTo(sx + Math.cos(nextAng) * coreR * 0.82, sy + Math.sin(nextAng) * coreR * 0.82);
      ctx.stroke();
    }
  }

  ctx.fillStyle = colors.fill;
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = Math.max(1.1, (1.1 + armorNorm * 1.4) * colors.armorPxScale);
  ctx.beginPath();
  ctx.arc(sx, sy, coreR * (0.76 + 0.08 * Math.sin(gaitPhase)), 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (lod >= 1 && (c.genome.patternKind === 'iridescent' || c.genome.patternKind === 'crystalline')) {
    ctx.strokeStyle = secPal.nucOuter;
    ctx.lineWidth = Math.max(0.9, coreR * 0.11);
    ctx.beginPath();
    ctx.arc(sx, sy, coreR * 0.48, 0, Math.PI * 2);
    ctx.stroke();
  }

  renderNucleusCore(ctx, sx, sy, coreR * 0.55, c, pal, secPal, eFrac, nowSec, lod);
  if (eyeCount > 0) {
    const headX = sx + Math.cos(renderAngle) * coreR * 0.45;
    const headY = sy + Math.sin(renderAngle) * coreR * 0.45;
    renderEyespotsOnHead(ctx, mctx, headX, headY, headR * 0.72, renderAngle, eyeCount, eyeSizeFactor, lod);
  }
}

export function renderLeviathanBody(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  c: Creature,
  renderAngle: number,
  nNodes: number,
  headR: number,
  _wMult: number,
  armorNorm: number,
  eyeCount: number,
  eyeSizeFactor: number,
  smellNorm: number,
  jawOpen: number,
  swimPhase: number,
  pal: CachedPalette,
  secPal: CachedPalette,
  eFrac: number,
  isHit: boolean,
  lod: LodLevel,
  preset: VisualPreset,
  nowSec: number,
  scale: number,
): void {
  const { spineScreenX, spineScreenY, leftX, leftY, rightX, rightY } = mctx;
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const sx0 = spineScreenX[0];
  const sy0 = spineScreenY[0];
  const tailX = spineScreenX[nNodes - 1];
  const tailY = spineScreenY[nNodes - 1];
  const tailPrevX = spineScreenX[Math.max(0, nNodes - 2)];
  const tailPrevY = spineScreenY[Math.max(0, nNodes - 2)];
  const tailAngle = Math.atan2(tailPrevY - tailY, tailPrevX - tailX);

  // Build armored torpedo fusiform contour around Verlet spine
  for (let i = 0; i < nNodes; i++) {
    const frac = i / Math.max(1, nNodes - 1);
    const radiusFactor =
      frac < 0.25 ? 0.76 + (frac / 0.25) * 0.36 : Math.max(0.24, 1.12 * (1 - (frac - 0.25) * 0.92));
    const r = headR * 1.12 * radiusFactor;
    let tx: number;
    let ty: number;
    if (i === 0) {
      tx = Math.cos(renderAngle);
      ty = Math.sin(renderAngle);
    } else {
      tx = spineScreenX[i - 1] - spineScreenX[i];
      ty = spineScreenY[i - 1] - spineScreenY[i];
      const d = Math.hypot(tx, ty) || 1;
      tx /= d;
      ty /= d;
    }
    const nx = -ty;
    const ny = tx;
    leftX[i] = spineScreenX[i] + nx * r;
    leftY[i] = spineScreenY[i] + ny * r;
    rightX[i] = spineScreenX[i] - nx * r;
    rightY[i] = spineScreenY[i] - ny * r;
  }

  // Pectoral hydrofoil stabilizers & lunate caudal tail fluke
  const pectoralSpan = Math.max(headR * 1.35, c.effectiveRadius() * scale * 1.1 * c.genome.appendageLength);
  const pectoralAnchorX = spineScreenX[Math.min(2, nNodes - 1)];
  const pectoralAnchorY = spineScreenY[Math.min(2, nNodes - 1)];
  ctx.fillStyle = pal.fin;
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = Math.max(1.0, headR * 0.12);
  for (let side = -1; side <= 1; side += 2) {
    const finA = renderAngle + side * (1.82 + Math.sin(swimPhase) * 0.12);
    ctx.beginPath();
    ctx.moveTo(pectoralAnchorX, pectoralAnchorY);
    ctx.lineTo(pectoralAnchorX + Math.cos(finA) * pectoralSpan, pectoralAnchorY + Math.sin(finA) * pectoralSpan);
    ctx.lineTo(
      pectoralAnchorX - Math.cos(renderAngle) * headR * 0.85,
      pectoralAnchorY - Math.sin(renderAngle) * headR * 0.85,
    );
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  const flukeSpan = headR * 1.45 * c.genome.appendageLength;
  ctx.beginPath();
  ctx.moveTo(tailX, tailY);
  ctx.lineTo(tailX - Math.cos(tailAngle + 0.72) * flukeSpan, tailY - Math.sin(tailAngle + 0.72) * flukeSpan);
  ctx.lineTo(tailX - Math.cos(tailAngle) * headR * 0.35, tailY - Math.sin(tailAngle) * headR * 0.35);
  ctx.lineTo(tailX - Math.cos(tailAngle - 0.72) * flukeSpan, tailY - Math.sin(tailAngle - 0.72) * flukeSpan);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = colors.fill;
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = Math.max(1.3, (1.35 + armorNorm * 1.9) * colors.armorPxScale);
  ctx.beginPath();
  ctx.moveTo(sx0 + Math.cos(renderAngle) * headR * 0.78, sy0 + Math.sin(renderAngle) * headR * 0.78);
  for (let i = 0; i < nNodes; i++) ctx.lineTo(leftX[i], leftY[i]);
  for (let i = nNodes - 1; i >= 0; i--) ctx.lineTo(rightX[i], rightY[i]);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  renderSerpentPatterns(ctx, mctx, c.genome.patternKind, nNodes, headR, secPal, lod);
  renderNucleusCore(ctx, sx0, sy0, headR * 0.72, c, pal, secPal, eFrac, nowSec, lod);
  renderFeedingAndSensoryHead(
    ctx,
    c,
    renderAngle,
    sx0 + Math.cos(renderAngle) * headR * 0.15,
    sy0 + Math.sin(renderAngle) * headR * 0.15,
    headR * 1.05,
    jawOpen,
    swimPhase,
    smellNorm,
    pal,
    lod,
  );
  if (eyeCount > 0) {
    renderEyespotsOnHead(ctx, mctx, sx0, sy0, headR * 1.02, renderAngle, eyeCount, eyeSizeFactor, lod);
  }
}

export function renderRotiferBody(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  c: Creature,
  sx: number,
  sy: number,
  renderAngle: number,
  headR: number,
  _wMult: number,
  armorNorm: number,
  eyeCount: number,
  eyeSizeFactor: number,
  gaitPhase: number,
  pal: CachedPalette,
  secPal: CachedPalette,
  eFrac: number,
  isHit: boolean,
  lod: LodLevel,
  preset: VisualPreset,
  nowSec: number,
  scale: number,
): void {
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const lenR = headR * (1.2 + 0.3 * Math.min(1.6, safeBodyAspect(c.genome.bodyAspect)));
  const widR = headR * 0.72;
  const crownSpin = gaitPhase * 2.4;

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(renderAngle);

  // Bifurcated anchoring toe tail
  ctx.strokeStyle = secPal.rim;
  ctx.lineWidth = Math.max(1.2, headR * 0.16);
  for (let s = -1; s <= 1; s += 2) {
    ctx.beginPath();
    ctx.moveTo(-lenR * 0.8, s * widR * 0.25);
    ctx.lineTo(-lenR * 1.38, s * widR * 0.58 + Math.sin(gaitPhase) * headR * 0.1);
    ctx.stroke();
  }

  // Translucent vase lorica trunk
  ctx.beginPath();
  ctx.moveTo(lenR * 0.92, -widR * 0.78);
  ctx.quadraticCurveTo(0, -widR * 1.1, -lenR * 0.9, -widR * 0.32);
  ctx.lineTo(-lenR * 0.9, widR * 0.32);
  ctx.quadraticCurveTo(0, widR * 1.1, lenR * 0.92, widR * 0.78);
  ctx.closePath();
  ctx.fillStyle = colors.fill;
  ctx.fill();
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = Math.min(3.5, 1.0 + armorNorm * 2.0 * Math.min(1.4, scale * 0.08));
  ctx.stroke();

  // Twin pulsing corona filter wheels
  for (let side = -1; side <= 1; side += 2) {
    const cy = side * widR * 0.56;
    const cx = lenR * 0.96;
    const cr = widR * 0.44;
    ctx.fillStyle = secPal.fin;
    ctx.beginPath();
    ctx.arc(cx, cy, cr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = secPal.nucOuter;
    ctx.lineWidth = Math.max(1.0, headR * 0.11);
    for (let k = 0; k < 4; k++) {
      const a = crownSpin * side + (k / 4) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * cr * 1.28, cy + Math.sin(a) * cr * 1.28);
      ctx.stroke();
    }
  }

  renderNucleusCore(ctx, -lenR * 0.12, 0, headR * 0.9, c, pal, secPal, eFrac, nowSec, lod);
  ctx.restore();

  renderEyespotsOnHead(
    ctx,
    mctx,
    sx + Math.cos(renderAngle) * lenR * 0.48,
    sy + Math.sin(renderAngle) * lenR * 0.48,
    headR * 0.85,
    renderAngle,
    eyeCount,
    eyeSizeFactor,
    lod,
  );
}

export function renderSalpBody(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  c: Creature,
  sx: number,
  sy: number,
  renderAngle: number,
  nNodes: number,
  headR: number,
  _wMult: number,
  armorNorm: number,
  eyeCount: number,
  eyeSizeFactor: number,
  pulseFactor: number,
  swimPhase: number,
  pal: CachedPalette,
  secPal: CachedPalette,
  eFrac: number,
  isHit: boolean,
  lod: LodLevel,
  preset: VisualPreset,
  nowSec: number,
  scale: number,
): void {
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const rx = headR * (1.42 + 0.35 * Math.min(1.6, safeBodyAspect(c.genome.bodyAspect))) * (0.94 + pulseFactor * 0.12);
  const ry = headR * 0.82 * (1.04 - pulseFactor * 0.10);

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(renderAngle);

  // Translucent barrel tunic
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.fill;
  ctx.fill();
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = Math.min(3.5, 1.1 + armorNorm * 2.0 * Math.min(1.4, scale * 0.08));
  ctx.stroke();

  // Circumferential translucent muscle hoops + dorsal photo bands
  const bandCount = Math.max(3, Math.min(6, nNodes));
  ctx.strokeStyle = secPal.rim;
  ctx.lineWidth = Math.max(1.0, headR * 0.13);
  for (let b = 0; b < bandCount; b++) {
    const frac = -0.58 + (b / (bandCount - 1)) * 1.16;
    const bx = rx * frac;
    const bRy = ry * Math.sqrt(Math.max(0.15, 1 - frac * frac));
    ctx.beginPath();
    ctx.moveTo(bx, -bRy * 0.92);
    ctx.quadraticCurveTo(bx + headR * 0.14 * Math.sin(swimPhase + b), 0, bx, bRy * 0.92);
    ctx.stroke();
  }

  // Glowing chlorophyll/symbiotic visceral nucleus
  ctx.fillStyle = '#34d399';
  ctx.beginPath();
  ctx.arc(rx * 0.18, 0, Math.max(1.8, headR * 0.34), 0, Math.PI * 2);
  ctx.fill();
  renderNucleusCore(ctx, -rx * 0.15, 0, headR * 0.85, c, pal, secPal, eFrac, nowSec, lod);
  ctx.restore();

  renderEyespotsOnHead(
    ctx,
    mctx,
    sx + Math.cos(renderAngle) * rx * 0.56,
    sy + Math.sin(renderAngle) * rx * 0.56,
    headR * 0.78,
    renderAngle,
    eyeCount,
    eyeSizeFactor,
    lod,
  );
}

export function renderAnnelidBody(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  c: Creature,
  renderAngle: number,
  nNodes: number,
  headR: number,
  _wMult: number,
  armorNorm: number,
  eyeCount: number,
  eyeSizeFactor: number,
  smellNorm: number,
  gaitPhase: number,
  pal: CachedPalette,
  secPal: CachedPalette,
  eFrac: number,
  isHit: boolean,
  lod: LodLevel,
  preset: VisualPreset,
  nowSec: number,
  scale: number,
): void {
  const { spineScreenX, spineScreenY } = mctx;
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const bodyWidth = headR * 0.86;

  // Lateral parapodia bristle pairs along articulated spine
  ctx.strokeStyle = secPal.rim;
  ctx.lineWidth = Math.max(1.1, headR * 0.14);
  for (let i = 1; i < nNodes; i++) {
    const px = spineScreenX[i - 1];
    const py = spineScreenY[i - 1];
    const cx = spineScreenX[i];
    const cy = spineScreenY[i];
    let dx = px - cx;
    let dy = py - cy;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d;
    dy /= d;
    const nx = -dy;
    const ny = dx;
    const frac = i / Math.max(1, nNodes - 1);
    const segR = bodyWidth * (1.0 - frac * 0.42);
    const kick = Math.sin(gaitPhase * 1.4 - i * 0.8) * headR * 0.36;

    for (let side = -1; side <= 1; side += 2) {
      ctx.beginPath();
      ctx.moveTo(cx + nx * segR * side * 0.75, cy + ny * segR * side * 0.75);
      ctx.lineTo(cx + nx * segR * side * 1.65 + dx * kick, cy + ny * segR * side * 1.65 + dy * kick);
      ctx.stroke();
    }
  }

  // Repeating metameric rings from tail to head
  const armorPx = Math.min(3.5, 1.0 + armorNorm * 2.0 * Math.min(1.4, scale * 0.08));
  for (let i = nNodes - 1; i >= 0; i--) {
    const frac = i / Math.max(1, nNodes - 1);
    const segR = bodyWidth * (1.05 - frac * 0.45) * (1.0 + 0.08 * Math.sin(gaitPhase * 1.2 - i * 0.7));
    ctx.fillStyle = i % 2 === 1 && c.genome.patternKind === 'banded' ? secPal.cyto : colors.fill;
    ctx.beginPath();
    ctx.arc(spineScreenX[i], spineScreenY[i], Math.max(1.8, segR), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = colors.stroke;
    ctx.lineWidth = armorPx;
    ctx.stroke();
  }

  // Prostomium palps
  const hx = spineScreenX[0];
  const hy = spineScreenY[0];
  if (smellNorm > 0.1 || lod >= 1) {
    ctx.strokeStyle = secPal.nucOuter;
    ctx.lineWidth = Math.max(1.0, headR * 0.12);
    for (let side = -1; side <= 1; side += 2) {
      const a = renderAngle + side * 0.42;
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(hx + Math.cos(a) * headR * 1.2, hy + Math.sin(a) * headR * 1.2);
      ctx.stroke();
    }
  }

  renderNucleusCore(ctx, hx, hy, headR, c, pal, secPal, eFrac, nowSec, lod);
  renderEyespotsOnHead(ctx, mctx, hx, hy, headR * 0.9, renderAngle, eyeCount, eyeSizeFactor, lod);
}

export function renderCrinoidBody(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  c: Creature,
  sx: number,
  sy: number,
  renderAngle: number,
  headR: number,
  armorNorm: number,
  eyeCount: number,
  eyeSizeFactor: number,
  gaitPhase: number,
  spinAngle: number,
  pal: CachedPalette,
  secPal: CachedPalette,
  eFrac: number,
  isHit: boolean,
  lod: LodLevel,
  preset: VisualPreset,
  nowSec: number,
  scale: number,
): void {
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const armCount = clampIntFinite(c.genome.symmetryOrder, 5, 5, 8);
  const armReach = headR * 1.65 * Math.max(0.85, c.genome.appendageLength * 0.95);

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(renderAngle * 0.25 + spinAngle);

  // Feathered pinnule arms radiating from calcified calyx
  for (let k = 0; k < armCount; k++) {
    const ang = (k / armCount) * Math.PI * 2;
    const sway = Math.sin(gaitPhase + k * 0.9) * 0.18;
    const tipX = Math.cos(ang + sway) * armReach;
    const tipY = Math.sin(ang + sway) * armReach;
    ctx.strokeStyle = colors.stroke;
    ctx.lineWidth = Math.max(1.4, headR * 0.18);
    ctx.beginPath();
    ctx.moveTo(Math.cos(ang) * headR * 0.4, Math.sin(ang) * headR * 0.4);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();

    if (lod >= 1) {
      const px = -Math.sin(ang + sway);
      const py = Math.cos(ang + sway);
      ctx.strokeStyle = secPal.nucOuter;
      ctx.lineWidth = Math.max(0.9, headR * 0.08);
      for (let b = 0.45; b <= 0.92; b += 0.22) {
        const bx = tipX * b;
        const by = tipY * b;
        ctx.beginPath();
        ctx.moveTo(bx - px * headR * 0.25, by - py * headR * 0.25);
        ctx.lineTo(bx + px * headR * 0.25, by + py * headR * 0.25);
        ctx.stroke();
      }
    }
  }

  // Calyx cup & holdfast ring
  ctx.fillStyle = colors.fill;
  ctx.beginPath();
  ctx.arc(0, 0, headR * 0.78, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = Math.min(3.5, 1.0 + armorNorm * 2.0 * Math.min(1.4, scale * 0.08));
  ctx.stroke();
  ctx.strokeStyle = secPal.armorPlate;
  ctx.lineWidth = Math.max(1.0, headR * 0.12);
  ctx.beginPath();
  ctx.arc(0, 0, headR * 0.44, 0, Math.PI * 2);
  ctx.stroke();

  renderNucleusCore(ctx, 0, 0, headR * 0.85, c, pal, secPal, eFrac, nowSec, lod);
  ctx.restore();

  renderEyespotsOnHead(
    ctx,
    mctx,
    sx,
    sy,
    headR * 0.65,
    renderAngle,
    eyeCount,
    eyeSizeFactor,
    lod,
  );
}

export function renderEurypteridBody(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  c: Creature,
  sx: number,
  sy: number,
  renderAngle: number,
  nNodes: number,
  headR: number,
  _wMult: number,
  armorNorm: number,
  eyeCount: number,
  eyeSizeFactor: number,
  jawOpen: number,
  gaitPhase: number,
  pal: CachedPalette,
  secPal: CachedPalette,
  eFrac: number,
  isHit: boolean,
  lod: LodLevel,
  preset: VisualPreset,
  nowSec: number,
  scale: number,
): void {
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const shieldLen = headR * 1.15;
  const shieldWid = headR * 1.12;
  const bodyLen = headR * Math.min(2.6, 1.45 + nNodes * 0.16);
  const tailTip = -bodyLen * 1.18;

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(renderAngle);

  // Sweeping swimming paddles (chelicerata oar-legs)
  const swing = Math.sin(gaitPhase) * 0.35;
  ctx.fillStyle = secPal.fin;
  ctx.strokeStyle = secPal.rim;
  ctx.lineWidth = Math.max(1.0, headR * 0.12);
  for (let side = -1; side <= 1; side += 2) {
    ctx.beginPath();
    ctx.ellipse(
      -headR * 0.15,
      side * shieldWid * 1.15,
      headR * 0.65,
      headR * 0.25,
      side * (0.55 + swing),
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.stroke();
  }

  // Tapered armored opisthosoma + terminal telson stinger
  ctx.beginPath();
  ctx.moveTo(shieldLen * 0.95, 0);
  ctx.quadraticCurveTo(shieldLen * 0.72, -shieldWid, -headR * 0.18, -shieldWid * 0.88);
  ctx.lineTo(-bodyLen * 0.75, -shieldWid * 0.28);
  ctx.lineTo(tailTip, Math.sin(gaitPhase * 0.9) * headR * 0.22);
  ctx.lineTo(-bodyLen * 0.75, shieldWid * 0.28);
  ctx.lineTo(-headR * 0.18, shieldWid * 0.88);
  ctx.quadraticCurveTo(shieldLen * 0.72, shieldWid, shieldLen * 0.95, 0);
  ctx.closePath();
  ctx.fillStyle = colors.fill;
  ctx.fill();
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = Math.min(4.0, 1.1 + armorNorm * 2.4 * Math.min(1.5, scale * 0.08));
  ctx.stroke();

  // Articulated chitin plates & frontal chelicerae pincers
  if (lod >= 1) {
    ctx.strokeStyle = secPal.armorPlate;
    ctx.lineWidth = Math.max(1.0, headR * 0.13);
    for (let s = 1; s <= 3; s++) {
      const px = -bodyLen * 0.22 * s;
      const py = shieldWid * (0.76 - s * 0.18);
      ctx.beginPath();
      ctx.moveTo(px, -py);
      ctx.lineTo(px, py);
      ctx.stroke();
    }
    if (c.traits.dietKind !== 'herbivore') {
      const open = 0.22 + jawOpen * 0.45;
      ctx.strokeStyle = 'rgba(251, 113, 133, 0.92)';
      ctx.lineWidth = Math.max(1.2, headR * 0.14);
      for (let side = -1; side <= 1; side += 2) {
        ctx.beginPath();
        ctx.moveTo(shieldLen * 0.75, side * headR * 0.22);
        ctx.lineTo(shieldLen * 1.25, side * headR * open);
        ctx.stroke();
      }
    }
  }

  renderNucleusCore(ctx, headR * 0.15, 0, headR * 0.85, c, pal, secPal, eFrac, nowSec, lod);
  ctx.restore();

  renderEyespotsOnHead(
    ctx,
    mctx,
    sx + Math.cos(renderAngle) * shieldLen * 0.42,
    sy + Math.sin(renderAngle) * shieldLen * 0.42,
    headR * 0.88,
    renderAngle,
    eyeCount,
    eyeSizeFactor,
    lod,
  );
}

export function renderCombJellyBody(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  c: Creature,
  sx: number,
  sy: number,
  renderAngle: number,
  headR: number,
  _wMult: number,
  armorNorm: number,
  eyeCount: number,
  eyeSizeFactor: number,
  pulseFactor: number,
  swimPhase: number,
  pal: CachedPalette,
  secPal: CachedPalette,
  eFrac: number,
  isHit: boolean,
  lod: LodLevel,
  preset: VisualPreset,
  nowSec: number,
  scale: number,
): void {
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const rx = headR * 1.24 * (0.96 + pulseFactor * 0.08);
  const ry = headR * 0.92 * (1.02 - pulseFactor * 0.06);

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(renderAngle);

  // Paired trailing ctenophore fishing tentacles
  ctx.strokeStyle = secPal.rim;
  ctx.lineWidth = Math.max(0.9, headR * 0.10);
  for (let side = -1; side <= 1; side += 2) {
    ctx.beginPath();
    ctx.moveTo(-rx * 0.35, side * ry * 0.52);
    ctx.quadraticCurveTo(
      -rx * 1.15,
      side * ry * 0.9 + Math.sin(swimPhase + side) * headR * 0.45,
      -rx * 1.85,
      side * ry * 0.45 + Math.cos(swimPhase) * headR * 0.35,
    );
    ctx.stroke();
  }

  // Biradial pear-ovoid ctenophore bell
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = colors.fill;
  ctx.fill();
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = Math.min(3.0, 0.9 + armorNorm * 1.8 * Math.min(1.4, scale * 0.08));
  ctx.stroke();

  // Iridescent comb rows pulsing rhythmically down meridians
  const combRows = 4;
  ctx.strokeStyle = secPal.nucOuter;
  ctx.lineWidth = Math.max(1.1, headR * 0.12);
  for (let k = -1; k <= 1; k += 2) {
    for (let row = 0; row < combRows / 2; row++) {
      const yF = k * (0.28 + row * 0.34) * ry;
      const xSpan = rx * Math.sqrt(Math.max(0.18, 1 - (yF / ry) * (yF / ry))) * 0.85;
      ctx.beginPath();
      ctx.setLineDash([Math.max(1.5, headR * 0.16), Math.max(1.2, headR * 0.12)]);
      ctx.lineDashOffset = -(swimPhase * 3 + row * 2);
      ctx.moveTo(-xSpan, yF);
      ctx.lineTo(xSpan, yF);
      ctx.stroke();
    }
  }
  ctx.setLineDash(DASH_EMPTY);

  renderNucleusCore(ctx, rx * 0.12, 0, headR * 0.85, c, pal, secPal, eFrac, nowSec, lod);
  ctx.restore();

  renderEyespotsOnHead(
    ctx,
    mctx,
    sx + Math.cos(renderAngle) * rx * 0.5,
    sy + Math.sin(renderAngle) * rx * 0.5,
    headR * 0.76,
    renderAngle,
    eyeCount,
    eyeSizeFactor,
    lod,
  );
}
