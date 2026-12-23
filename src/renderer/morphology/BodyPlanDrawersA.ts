import type { Creature } from '../../engine/Creature.ts';
import {
  type CachedPalette,
  clampIntFinite,
  safeBodyAspect,
} from '../PaletteCache.ts';
import type { LodLevel, VisualPreset } from '../types.ts';
import {
  type MorphologyDrawContext,
  renderEyespotsOnHead,
  renderFeedingAndSensoryHead,
  renderNucleusCore,
  renderPropulsionAppendages,
  renderSerpentPatterns,
  resolveBodyColors,
} from './MorphologyContext.ts';

export function renderSerpentBody(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  c: Creature,
  renderAngle: number,
  nNodes: number,
  headR: number,
  wMult: number,
  speedFactor: number,
  armorNorm: number,
  eyeCount: number,
  eyeSizeFactor: number,
  smellNorm: number,
  hasGland: boolean,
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
  const segs = c.genome.segments;
  const cosA = Math.cos(renderAngle);
  const sinA = Math.sin(renderAngle);
  const turgor = 0.86 + eFrac * 0.24;
  const aspectSlim = Math.max(0.62, Math.min(1.12, 1.15 / Math.sqrt(safeBodyAspect(c.genome.bodyAspect))));

  for (let i = 0; i < nNodes; i++) {
    let tx: number;
    let ty: number;
    if (i === 0) {
      tx = cosA;
      ty = sinA;
    } else if (i === nNodes - 1) {
      tx = spineScreenX[i - 1] - spineScreenX[i];
      ty = spineScreenY[i - 1] - spineScreenY[i];
    } else {
      tx = spineScreenX[i - 1] - spineScreenX[i + 1];
      ty = spineScreenY[i - 1] - spineScreenY[i + 1];
    }
    let len = Math.hypot(tx, ty);
    if (len < 1e-4) {
      tx = cosA;
      ty = sinA;
      len = 1;
    }
    tx /= len;
    ty /= len;

    const nx = -ty;
    const ny = tx;
    const segIdx = Math.min(segs.length - 1, Math.floor((i / nNodes) * segs.length));
    const baseSegRadius = (segs[segIdx]?.radius ?? c.traits.boundingRadius * 0.65) * scale;
    const frac = i / (nNodes - 1);
    const envelope =
      i === 0
        ? 0.86
        : frac < 0.72
          ? 1.0 - frac * 0.24
          : Math.max(0.22, 0.82 - (frac - 0.72) * 2.1);
    const halfWidthPx = Math.max(1.9, baseSegRadius * envelope * wMult * turgor * aspectSlim);

    leftX[i] = spineScreenX[i] + nx * halfWidthPx;
    leftY[i] = spineScreenY[i] + ny * halfWidthPx;
    rightX[i] = spineScreenX[i] - nx * halfWidthPx;
    rightY[i] = spineScreenY[i] - ny * halfWidthPx;
  }

  const headX = spineScreenX[0];
  const headY = spineScreenY[0];
  const tailX = spineScreenX[nNodes - 1];
  const tailY = spineScreenY[nNodes - 1];
  const thrustAbs = Math.abs(c.lastThrust);
  const tailDx = tailX - spineScreenX[nNodes - 2];
  const tailDy = tailY - spineScreenY[nNodes - 2];
  const tailAngle =
    Math.hypot(tailDx, tailDy) > 0.01 ? Math.atan2(tailDy, tailDx) : renderAngle + Math.PI;

  renderPropulsionAppendages(
    ctx,
    mctx,
    c,
    renderAngle,
    nNodes,
    headR,
    tailX,
    tailY,
    tailAngle,
    swimPhase,
    thrustAbs,
    speedFactor,
    pal,
    secPal,
    lod,
  );

  renderFeedingAndSensoryHead(
    ctx,
    c,
    renderAngle,
    headX,
    headY,
    headR,
    jawOpen,
    swimPhase,
    smellNorm,
    pal,
    lod,
  );

  const noseX = headX + cosA * headR * 0.72;
  const noseY = headY + sinA * headR * 0.72;

  ctx.beginPath();
  ctx.moveTo(noseX, noseY);
  for (let i = 0; i < nNodes - 1; i++) {
    const mx = (rightX[i] + rightX[i + 1]) * 0.5;
    const my = (rightY[i] + rightY[i + 1]) * 0.5;
    ctx.quadraticCurveTo(rightX[i], rightY[i], mx, my);
  }
  ctx.lineTo(tailX, tailY);
  for (let i = nNodes - 1; i > 0; i--) {
    const mx = (leftX[i] + leftX[i - 1]) * 0.5;
    const my = (leftY[i] + leftY[i - 1]) * 0.5;
    ctx.quadraticCurveTo(leftX[i], leftY[i], mx, my);
  }
  ctx.quadraticCurveTo(leftX[0], leftY[0], noseX, noseY);
  ctx.closePath();

  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const armorPx = Math.min(5.6, 1.1 + armorNorm * 3.8 * Math.min(1.6, scale * 0.085));
  ctx.strokeStyle = 'rgba(3, 6, 14, 0.58)';
  ctx.lineWidth = armorPx + 1.6;
  ctx.stroke();

  ctx.fillStyle = colors.fill;
  ctx.fill();

  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = armorPx;
  ctx.stroke();

  // Pattern markings along spine (striped / banded / spotted)
  renderSerpentPatterns(ctx, mctx, c.genome.patternKind, nNodes, headR, secPal, lod);

  if (armorNorm > 0.18) {
    const maxPlates = lod === 2 ? Math.min(4, nNodes - 2) : Math.min(2, nNodes - 2);
    ctx.strokeStyle = pal.armorPlate;
    ctx.lineWidth = Math.max(1.1, armorPx * 0.62);
    for (let p = 1; p <= maxPlates; p++) {
      const ni = Math.min(
        nNodes - 2,
        Math.max(1, Math.floor((p / (maxPlates + 1)) * (nNodes - 1))),
      );
      const midX = (leftX[ni] + rightX[ni]) * 0.5;
      const midY = (leftY[ni] + rightY[ni]) * 0.5;
      ctx.beginPath();
      ctx.moveTo(leftX[ni] * 0.85 + midX * 0.15, leftY[ni] * 0.85 + midY * 0.15);
      ctx.quadraticCurveTo(
        midX + cosA * headR * 0.25,
        midY + sinA * headR * 0.25,
        rightX[ni] * 0.85 + midX * 0.15,
        rightY[ni] * 0.85 + midY * 0.15,
      );
      ctx.stroke();
    }
  }

  const nucNode = Math.min(nNodes - 1, 1);
  const nucX = spineScreenX[nucNode];
  const nucY = spineScreenY[nucNode];
  const breath = c.starving ? 0.85 : 1 + 0.12 * Math.sin(nowSec * (2.6 + eFrac * 3.2) + c.id);
  const nucR = Math.max(
    1.6,
    headR * (c.starving ? 0.14 + eFrac * 0.20 : 0.20 + eFrac * 0.40) * breath,
  );

  ctx.fillStyle = pal.nucOuter;
  ctx.beginPath();
  ctx.arc(nucX, nucY, nucR, 0, Math.PI * 2);
  ctx.fill();

  if (nucR > 2.6 && !c.starving) {
    ctx.fillStyle = pal.nucCore;
    ctx.beginPath();
    ctx.arc(nucX, nucY, nucR * 0.44, 0, Math.PI * 2);
    ctx.fill();
  }

  if (hasGland && nNodes >= 5) {
    const gIdx = Math.max(2, nNodes - 2);
    const gx = spineScreenX[gIdx];
    const gy = spineScreenY[gIdx];
    const gActive = Math.abs(c.lastPheromone) > 0.35 || c.activeSignal !== 0;
    ctx.fillStyle = gActive ? 'rgba(192, 132, 252, 0.92)' : 'rgba(167, 139, 250, 0.55)';
    ctx.beginPath();
    ctx.arc(gx, gy, Math.max(1.4, headR * (gActive ? 0.24 : 0.16)), 0, Math.PI * 2);
    ctx.fill();
  }

  if (lod === 2 && nucR > 2.6) {
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.32)';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    for (let i = 0; i < nNodes - 1; i++) {
      if (i === 0) ctx.moveTo(spineScreenX[i], spineScreenY[i]);
      else ctx.lineTo(spineScreenX[i], spineScreenY[i]);
    }
    ctx.stroke();

    for (let s = 0; s < segs.length; s++) {
      const nodeIdx = Math.min(
        nNodes - 1,
        Math.round((s / Math.max(1, segs.length - 1)) * (nNodes - 2)),
      );
      const gx = spineScreenX[nodeIdx];
      const gy = spineScreenY[nodeIdx];
      const segType = segs[s].type;
      const firing =
        segType === 'thruster' || segType === 'fin_wing'
          ? thrustAbs
          : segType === 'herbivore_mouth' || segType === 'carnivore_mouth'
            ? c.lastEat
            : segType === 'pheromone_gland'
              ? Math.abs(c.lastPheromone)
              : 0.35;
      if (firing > 0.15) {
        ctx.fillStyle =
          segType === 'pheromone_gland'
            ? `rgba(192, 132, 252, ${0.42 + Math.min(0.58, firing)})`
            : `rgba(125, 211, 252, ${0.38 + Math.min(0.62, firing * 0.6)})`;
        ctx.beginPath();
        ctx.arc(gx, gy, Math.max(1.3, headR * 0.14), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  renderEyespotsOnHead(ctx, mctx, headX, headY, headR, renderAngle, eyeCount, eyeSizeFactor, lod);
}

export function renderCephalopodBody(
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
  smellNorm: number,
  jawOpen: number,
  gaitPhase: number,
  pulseFactor: number,
  pal: CachedPalette,
  secPal: CachedPalette,
  eFrac: number,
  isHit: boolean,
  lod: LodLevel,
  preset: VisualPreset,
  nowSec: number,
  _scale: number,
): void {
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const armCount = clampIntFinite(c.genome.limbCount, 6, 4, 8);
  const armLen = headR * (1.25 + c.genome.appendageLength * 1.15);
  const cosA = Math.cos(renderAngle);
  const sinA = Math.sin(renderAngle);
  const perpX = -sinA;
  const perpY = cosA;

  const mLen = headR * (1.25 + 0.18 * pulseFactor);
  const mWid = headR * 0.78 * (0.94 + 0.14 * (1 - pulseFactor));
  const tailX = mctx.spineScreenX[Math.max(1, nNodes - 1)];
  const tailY = mctx.spineScreenY[Math.max(1, nNodes - 1)];

  // Trailing sinuous cephalopod arms from rear collar
  ctx.lineCap = 'round';
  for (let t = 0; t < armCount; t++) {
    const frac = armCount > 1 ? (t / (armCount - 1)) * 2 - 1 : 0;
    const anchorLat = frac * mWid * 0.52;
    const ax = sx - cosA * mLen * 0.35 + perpX * anchorLat;
    const ay = sy - sinA * mLen * 0.35 + perpY * anchorLat;
    const wave = Math.sin(gaitPhase - t * 0.85) * headR * 0.45;
    const ctrlX = (ax + tailX) * 0.5 - cosA * armLen * 0.28 + perpX * (anchorLat * 0.9 + wave);
    const ctrlY = (ay + tailY) * 0.5 - sinA * armLen * 0.28 + perpY * (anchorLat * 0.9 + wave);
    const endX = ax - cosA * armLen + perpX * (anchorLat * 0.45 - wave * 0.7);
    const endY = ay - sinA * armLen + perpY * (anchorLat * 0.45 - wave * 0.7);

    ctx.strokeStyle = t % 2 === 0 ? pal.rim : secPal.rim;
    ctx.lineWidth = Math.max(1.0, headR * 0.14 * (1 - Math.abs(frac) * 0.25));
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.quadraticCurveTo(ctrlX, ctrlY, endX, endY);
    ctx.stroke();

    if (lod === 2 && t % 2 === 0) {
      ctx.fillStyle = secPal.nucOuter;
      ctx.beginPath();
      ctx.arc(endX, endY, Math.max(1.1, headR * 0.09), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Hydrodynamic mantle cone + flaring lateral stabilizer fins
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(renderAngle);
  ctx.fillStyle = secPal.fin;
  ctx.beginPath();
  ctx.moveTo(mLen * 0.25, 0);
  ctx.lineTo(-mLen * 0.10, mWid * 1.38);
  ctx.lineTo(-mLen * 0.50, mWid * 0.55);
  ctx.lineTo(-mLen * 0.50, -mWid * 0.55);
  ctx.lineTo(-mLen * 0.10, -mWid * 1.38);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = colors.fill;
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = Math.max(1.0, headR * (0.09 + armorNorm * 0.08));
  ctx.beginPath();
  ctx.moveTo(mLen * 1.10, 0);
  ctx.quadraticCurveTo(mLen * 0.35, mWid * 1.15, -mLen * 0.22, mWid * 0.68);
  ctx.lineTo(-mLen * 0.52, mWid * 0.45);
  ctx.quadraticCurveTo(-mLen * 0.40, 0, -mLen * 0.52, -mWid * 0.45);
  ctx.lineTo(-mLen * 0.22, -mWid * 0.68);
  ctx.quadraticCurveTo(mLen * 0.35, -mWid * 1.15, mLen * 1.10, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (lod >= 1 && (c.genome.patternKind === 'biolum_rings' || c.genome.patternKind === 'spotted')) {
    ctx.strokeStyle = secPal.nucOuter;
    ctx.lineWidth = Math.max(0.9, headR * 0.09);
    ctx.beginPath();
    ctx.arc(mLen * 0.25, 0, mWid * 0.48, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  const headX = sx + cosA * headR * 0.12;
  const headY = sy + sinA * headR * 0.12;
  renderNucleusCore(ctx, headX, headY, headR * 0.68, c, pal, secPal, eFrac, nowSec, lod);
  if (eyeCount > 0) {
    renderEyespotsOnHead(ctx, mctx, headX, headY, headR * 0.85, renderAngle, eyeCount, eyeSizeFactor, lod);
  }
  renderFeedingAndSensoryHead(ctx, c, renderAngle, sx + cosA * headR * 0.42, sy + sinA * headR * 0.42, headR * 0.82, jawOpen, gaitPhase, smellNorm, pal, lod);
}

export function renderCrustaceanBody(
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
  _scale: number,
): void {
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const carapaceW = headR * 1.18;
  const carapaceL = headR * 1.38;
  const legPairs = clampIntFinite(c.genome.limbCount, 3, 2, 4);
  const cosA = Math.cos(renderAngle);
  const sinA = Math.sin(renderAngle);

  // Paired heavy cheliped pincer claws in front + armored walking legs along carapace
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(renderAngle);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const pinchAngle = 0.28 + jawOpen * 0.42 + Math.sin(gaitPhase * 0.7) * 0.08;
  ctx.strokeStyle = secPal.armorPlate;
  ctx.lineWidth = Math.max(1.4, headR * 0.22);
  for (let side = -1; side <= 1; side += 2) {
    const shX = carapaceL * 0.48;
    const shY = side * carapaceW * 0.65;
    const elbX = carapaceL * 1.05;
    const elbY = side * carapaceW * 1.15;
    const clawX = elbX + headR * 0.58;
    const clawY = elbY - side * headR * 0.36;
    ctx.beginPath();
    ctx.moveTo(shX, shY);
    ctx.lineTo(elbX, elbY);
    ctx.lineTo(clawX, clawY);
    ctx.stroke();

    // Pincer tips
    ctx.strokeStyle = c.traits.dietKind === 'carnivore' ? 'rgba(251,113,133,0.92)' : pal.rim;
    ctx.lineWidth = Math.max(1.1, headR * 0.14);
    ctx.beginPath();
    ctx.moveTo(clawX, clawY);
    ctx.lineTo(clawX + headR * 0.42, clawY + side * pinchAngle * headR * 0.55);
    ctx.moveTo(clawX, clawY);
    ctx.lineTo(clawX + headR * 0.46, clawY - side * 0.14 * headR);
    ctx.stroke();
    ctx.strokeStyle = secPal.armorPlate;
    ctx.lineWidth = Math.max(1.4, headR * 0.22);
  }

  for (let p = 0; p < legPairs; p++) {
    const lx = carapaceL * (0.18 - (p / Math.max(1, legPairs)) * 0.75);
    const stride = Math.sin(gaitPhase + p * 1.65) * headR * 0.24;
    for (let side = -1; side <= 1; side += 2) {
      const kneeY = side * carapaceW * 1.18;
      const footY = side * carapaceW * 1.52;
      ctx.strokeStyle = secPal.rim;
      ctx.lineWidth = Math.max(1.0, headR * 0.12);
      ctx.beginPath();
      ctx.moveTo(lx, side * carapaceW * 0.62);
      ctx.lineTo(lx - headR * 0.18 + stride * side * 0.4, kneeY);
      ctx.lineTo(lx - headR * 0.34 - stride * side, footY);
      ctx.stroke();
    }
  }

  // Segmented tail fan at the abdomen rear
  ctx.fillStyle = secPal.fin;
  ctx.beginPath();
  ctx.moveTo(-carapaceL * 0.75, 0);
  ctx.lineTo(-carapaceL * 1.25, carapaceW * 0.56);
  ctx.lineTo(-carapaceL * 1.32, 0);
  ctx.lineTo(-carapaceL * 1.25, -carapaceW * 0.56);
  ctx.closePath();
  ctx.fill();

  // Heavy armored hexagonal carapace shield
  ctx.fillStyle = colors.fill;
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = Math.max(1.4, headR * (0.14 + armorNorm * 0.12));
  ctx.beginPath();
  ctx.moveTo(carapaceL * 0.96, 0);
  ctx.lineTo(carapaceL * 0.52, carapaceW * 0.96);
  ctx.lineTo(-carapaceL * 0.48, carapaceW * 0.88);
  ctx.lineTo(-carapaceL * 0.92, carapaceW * 0.38);
  ctx.lineTo(-carapaceL * 0.92, -carapaceW * 0.38);
  ctx.lineTo(-carapaceL * 0.48, -carapaceW * 0.88);
  ctx.lineTo(carapaceL * 0.52, -carapaceW * 0.96);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (lod >= 1 && nNodes >= 4) {
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(0.9, headR * 0.08);
    for (let plate = -1; plate <= 1; plate++) {
      const px = plate * carapaceL * 0.32;
      ctx.beginPath();
      ctx.moveTo(px, -carapaceW * 0.74);
      ctx.quadraticCurveTo(px - headR * 0.22, 0, px, carapaceW * 0.74);
      ctx.stroke();
    }
  }
  ctx.restore();

  const headX = sx + cosA * headR * 0.25;
  const headY = sy + sinA * headR * 0.25;
  renderNucleusCore(ctx, sx, sy, headR * 0.62, c, pal, secPal, eFrac, nowSec, lod);
  if (eyeCount > 0) {
    renderEyespotsOnHead(ctx, mctx, headX, headY, headR * 0.86, renderAngle, eyeCount, eyeSizeFactor, lod);
  }
  if (smellNorm > 0.2) {
    renderFeedingAndSensoryHead(ctx, c, renderAngle, headX + cosA * headR * 0.3, headY + sinA * headR * 0.3, headR * 0.8, jawOpen, gaitPhase, smellNorm, pal, lod);
  }
}

export function renderCiliateBody(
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
  jawOpen: number,
  gaitPhase: number,
  pal: CachedPalette,
  secPal: CachedPalette,
  eFrac: number,
  isHit: boolean,
  lod: LodLevel,
  preset: VisualPreset,
  nowSec: number,
  _scale: number,
): void {
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const rx = headR * 1.28;
  const ry = headR * 0.78;
  const ciliaCount = lod === 2 ? 22 : 14;
  const ciliaLen = headR * (0.28 + 0.16 * c.genome.appendageLength);

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(renderAngle);

  // Rhythmic metachronal ciliary fringe orbiting the entire pellicle membrane
  ctx.strokeStyle = pal.cilia;
  ctx.lineWidth = Math.max(0.85, headR * 0.085);
  ctx.lineCap = 'round';
  for (let k = 0; k < ciliaCount; k++) {
    const ang = (k / ciliaCount) * Math.PI * 2;
    const bx = Math.cos(ang) * rx * 0.96;
    const by = Math.sin(ang) * ry * 0.96;
    const metachronal = Math.sin(gaitPhase * 1.8 - k * 0.65) * 0.42;
    const tipAng = ang + metachronal;
    ctx.beginPath();
    ctx.moveTo(bx, by);
    ctx.lineTo(bx + Math.cos(tipAng) * ciliaLen, by + Math.sin(tipAng) * ciliaLen);
    ctx.stroke();
  }

  // Streamlined slipper-cell membrane with oral groove indentation
  ctx.fillStyle = colors.fill;
  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = Math.max(1.0, headR * (0.09 + armorNorm * 0.07));
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Contractile vacuole star + macronucleus ribbon inside
  if (lod >= 1) {
    ctx.strokeStyle = secPal.rim;
    ctx.lineWidth = Math.max(0.9, headR * 0.09);
    ctx.beginPath();
    ctx.ellipse(-rx * 0.25, 0, rx * 0.38, ry * 0.42, 0.15, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  const cosA = Math.cos(renderAngle);
  const sinA = Math.sin(renderAngle);
  const headX = sx + cosA * headR * 0.35;
  const headY = sy + sinA * headR * 0.35;
  renderNucleusCore(ctx, sx, sy, headR * 0.65, c, pal, secPal, eFrac, nowSec, lod);
  if (eyeCount > 0) {
    renderEyespotsOnHead(ctx, mctx, headX, headY, headR * 0.72, renderAngle, eyeCount, eyeSizeFactor, lod);
  }
  renderFeedingAndSensoryHead(ctx, c, renderAngle, headX, headY, headR * 0.75, jawOpen, gaitPhase, 0.35, pal, lod);
}

export function renderSiphonophoreBody(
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
  hasGland: boolean,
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
  const { spineScreenX, spineScreenY } = mctx;
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const tentacleDrop = headR * (0.75 + c.genome.appendageLength * 0.75);

  // Central luminescent stolon stem connecting colonial zooids
  ctx.lineCap = 'round';
  ctx.strokeStyle = secPal.rim;
  ctx.lineWidth = Math.max(1.2, headR * 0.22);
  ctx.beginPath();
  for (let i = 0; i < nNodes; i++) {
    if (i === 0) ctx.moveTo(spineScreenX[i], spineScreenY[i]);
    else ctx.lineTo(spineScreenX[i], spineScreenY[i]);
  }
  ctx.stroke();

  // Individual translucent zooid capsules + trailing stinging filaments
  for (let i = nNodes - 1; i >= 0; i--) {
    const frac = i / Math.max(1, nNodes - 1);
    const zx = spineScreenX[i];
    const zy = spineScreenY[i];
    const zRad = Math.max(2.0, headR * (i === 0 ? 0.92 : (0.76 - frac * 0.42)));
    const ang =
      i === 0
        ? renderAngle
        : Math.atan2(spineScreenY[i - 1] - zy, spineScreenX[i - 1] - zx);

    if (i > 0 && i % 2 === 1 && lod >= 1) {
      const sway = Math.sin(swimPhase - i * 0.95) * headR * 0.35;
      const pX = -Math.sin(ang);
      const pY = Math.cos(ang);
      for (let side = -1; side <= 1; side += 2) {
        ctx.strokeStyle = secPal.cilia;
        ctx.lineWidth = Math.max(0.75, headR * 0.08);
        ctx.beginPath();
        ctx.moveTo(zx, zy);
        ctx.quadraticCurveTo(
          zx - Math.cos(ang) * tentacleDrop * 0.4 + pX * side * zRad * 1.4,
          zy - Math.sin(ang) * tentacleDrop * 0.4 + pY * side * zRad * 1.4,
          zx - Math.cos(ang) * tentacleDrop + pX * (side * zRad * 0.8 + sway),
          zy - Math.sin(ang) * tentacleDrop + pY * (side * zRad * 0.8 + sway),
        );
        ctx.stroke();
      }
    }

    ctx.save();
    ctx.translate(zx, zy);
    ctx.rotate(ang);
    ctx.fillStyle = i % 2 === 0 ? colors.fill : secPal.cyto;
    ctx.strokeStyle = i === 0 ? colors.stroke : secPal.rim;
    ctx.lineWidth = Math.max(0.9, zRad * (0.14 + armorNorm * 0.08));
    ctx.beginPath();
    ctx.ellipse(0, 0, zRad * 1.18, zRad * 0.82, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    if (lod >= 1 && (i === 0 || i % 2 === 0)) {
      ctx.fillStyle = i % 2 === 0 ? pal.nucOuter : secPal.nucOuter;
      ctx.beginPath();
      ctx.arc(zx, zy, Math.max(1.1, zRad * 0.34), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const headX = spineScreenX[0];
  const headY = spineScreenY[0];
  renderNucleusCore(ctx, headX, headY, headR * 0.72, c, pal, secPal, eFrac, nowSec, lod);
  if (eyeCount > 0) {
    renderEyespotsOnHead(ctx, mctx, headX, headY, headR * 0.78, renderAngle, eyeCount, eyeSizeFactor, lod);
  }
  renderFeedingAndSensoryHead(ctx, c, renderAngle, headX, headY, headR * 0.78, jawOpen, swimPhase, smellNorm, pal, lod);
  if (hasGland && nNodes >= 3) {
    const gx = spineScreenX[nNodes - 1];
    const gy = spineScreenY[nNodes - 1];
    ctx.fillStyle = secPal.nucCore;
    ctx.beginPath();
    ctx.arc(gx, gy, Math.max(1.5, scale * 0.22), 0, Math.PI * 2);
    ctx.fill();
  }
}

export function renderArthropodBody(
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
  const bodyLen = Math.max(headR * 2.2, c.effectiveRadius() * scale * 2.2 * safeBodyAspect(c.genome.bodyAspect) * 0.78);
  const bodyWid = Math.max(headR * 0.72, headR * 0.96);
  const pairs = clampIntFinite(c.genome.limbCount, 3, 2, 6);
  const legLen = bodyWid * (1.0 + c.genome.appendageLength * 0.75);
  const cosA = Math.cos(renderAngle);
  const sinA = Math.sin(renderAngle);

  // 1. Articulated 2-segment jointed legs with alternating tripod stride gait
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(renderAngle);

  const armorPx = Math.min(4.6, 1.1 + armorNorm * 2.8);
  const legStrokeW = Math.max(1.1, headR * 0.14);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let p = 0; p < pairs; p++) {
    const frac = pairs > 1 ? p / (pairs - 1) - 0.5 : 0;
    const hipX = -frac * bodyLen * 0.72;
    const hipY = bodyWid * 0.62;
    const sweepBase = -frac * 0.52;

    for (let side = -1; side <= 1; side += 2) {
      const legPhase = gaitPhase + p * Math.PI + (side > 0 ? Math.PI : 0);
      const stride = Math.sin(legPhase) * 0.42;
      const lift = Math.max(0, Math.cos(legPhase));

      const femurAng = side * (Math.PI * 0.46 + sweepBase) + stride * 0.65;
      const kneeX = hipX + Math.cos(femurAng) * legLen * 0.56;
      const kneeY = side * hipY + Math.sin(femurAng) * legLen * 0.56;

      const tibiaAng = femurAng + side * (0.48 - lift * 0.18);
      const footX = kneeX + Math.cos(tibiaAng) * legLen * 0.54;
      const footY = kneeY + Math.sin(tibiaAng) * legLen * 0.54;

      ctx.strokeStyle = 'rgba(3, 6, 14, 0.65)';
      ctx.lineWidth = legStrokeW + 1.2;
      ctx.beginPath();
      ctx.moveTo(hipX, side * hipY);
      ctx.lineTo(kneeX, kneeY);
      ctx.lineTo(footX, footY);
      ctx.stroke();

      ctx.strokeStyle = secPal.rim;
      ctx.lineWidth = legStrokeW;
      ctx.stroke();

      if (lod === 2) {
        ctx.fillStyle = pal.armorPlate;
        ctx.beginPath();
        ctx.arc(kneeX, kneeY, Math.max(1.0, legStrokeW * 0.75), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 2. Three chitinized tagmata plates (abdomen -> thorax -> cephalon head)
  const segCount = Math.max(3, Math.min(5, Math.floor(nNodes * 0.7)));
  for (let s = segCount - 1; s >= 0; s--) {
    const frac = segCount > 1 ? s / (segCount - 1) : 0;
    const cx = (0.44 - frac * 0.96) * bodyLen * 0.5;
    const rx = (s === 0 ? 0.34 : 0.28) * bodyLen * (1 - frac * 0.15);
    const ry = bodyWid * (s === 0 ? 0.86 : 1.0 - frac * 0.28);

    ctx.beginPath();
    ctx.ellipse(cx, 0, Math.max(2, rx), Math.max(2, ry), 0, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(3, 6, 14, 0.72)';
    ctx.lineWidth = armorPx + 1.5;
    ctx.stroke();

    ctx.fillStyle = s % 2 === 1 && c.genome.patternKind === 'banded' ? secPal.cyto : colors.fill;
    ctx.fill();

    ctx.strokeStyle = colors.stroke;
    ctx.lineWidth = armorPx;
    ctx.stroke();

    if (c.genome.patternKind === 'spotted' && lod >= 1) {
      ctx.fillStyle = secPal.nucOuter;
      ctx.beginPath();
      ctx.arc(cx, 0, Math.max(1.2, ry * 0.34), 0, Math.PI * 2);
      ctx.fill();
    } else if (c.genome.patternKind === 'crystalline' && lod >= 1) {
      ctx.strokeStyle = secPal.armorPlate;
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(cx - rx * 0.45, 0);
      ctx.lineTo(cx, ry * 0.52);
      ctx.lineTo(cx + rx * 0.45, 0);
      ctx.lineTo(cx, -ry * 0.52);
      ctx.closePath();
      ctx.stroke();
    }
  }

  // Glowing dorsal core on thorax
  ctx.fillStyle = pal.nucOuter;
  ctx.beginPath();
  ctx.arc(bodyLen * 0.04, 0, Math.max(1.5, bodyWid * (0.22 + eFrac * 0.22)), 0, Math.PI * 2);
  ctx.fill();
  if (!c.starving && lod === 2) {
    ctx.fillStyle = pal.nucCore;
    ctx.beginPath();
    ctx.arc(bodyLen * 0.04, 0, Math.max(1.0, bodyWid * 0.14), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  // 3. Mandibles, antennae & eyespots on world-aligned cephalon
  const headX = sx + cosA * bodyLen * 0.28;
  const headY = sy + sinA * bodyLen * 0.28;
  renderFeedingAndSensoryHead(
    ctx,
    c,
    renderAngle,
    headX,
    headY,
    headR * 0.92,
    jawOpen,
    gaitPhase,
    Math.max(0.35, smellNorm),
    pal,
    lod,
  );
  renderEyespotsOnHead(
    ctx,
    mctx,
    headX,
    headY,
    headR * 0.95,
    renderAngle,
    eyeCount,
    eyeSizeFactor,
    lod,
  );
  void nowSec;
}

export function renderMedusaBody(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  c: Creature,
  sx: number,
  sy: number,
  renderAngle: number,
  nNodes: number,
  headR: number,
  armorNorm: number,
  eyeCount: number,
  eyeSizeFactor: number,
  gaitPhase: number,
  pulseFactor: number,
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
  const lobes = clampIntFinite(c.genome.symmetryOrder, 5, 4, 7);
  const tentacles = clampIntFinite(c.genome.limbCount, 5, 3, 8);
  const tentacleLen = headR * (1.25 + c.genome.appendageLength * 1.15);
  const cosA = Math.cos(renderAngle);
  const sinA = Math.sin(renderAngle);
  const perpX = -sinA;
  const perpY = cosA;

  // Bell stretches radially and flattens axially during jet contraction pulse
  const bellRad = headR * (1.12 + 0.22 * (1 - pulseFactor));
  const bellDepth = headR * (0.86 + 0.28 * pulseFactor);
  const bellCx = sx + cosA * headR * 0.18;
  const bellCy = sy + sinA * headR * 0.18;

  // 1. Trailing bioluminescent tentacles anchored along rear bell margin
  const tailX = mctx.spineScreenX[nNodes - 1];
  const tailY = mctx.spineScreenY[nNodes - 1];
  ctx.lineCap = 'round';
  for (let t = 0; t < tentacles; t++) {
    const frac = tentacles > 1 ? (t / (tentacles - 1)) * 2 - 1 : 0;
    const anchorLat = frac * bellRad * 0.72;
    const ax = bellCx - cosA * bellDepth * 0.20 + perpX * anchorLat;
    const ay = bellCy - sinA * bellDepth * 0.20 + perpY * anchorLat;

    const phaseT = gaitPhase - t * 0.75;
    const sway1 = Math.sin(phaseT) * headR * 0.42;
    const sway2 = Math.sin(phaseT - 1.4) * headR * 0.56;
    const ctrlX = (ax + tailX) * 0.5 - cosA * tentacleLen * 0.22 + perpX * (anchorLat * 0.7 + sway1);
    const ctrlY = (ay + tailY) * 0.5 - sinA * tentacleLen * 0.22 + perpY * (anchorLat * 0.7 + sway1);
    const endX = ax - cosA * tentacleLen + perpX * (anchorLat * 0.4 + sway2);
    const endY = ay - sinA * tentacleLen + perpY * (anchorLat * 0.4 + sway2);

    const isOuter = t === 0 || t === tentacles - 1;
    ctx.strokeStyle = isOuter ? pal.rim : secPal.rim;
    ctx.lineWidth = Math.max(
      0.9,
      headR * (c.traits.dietKind === 'carnivore' ? 0.13 : 0.10),
    );
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.quadraticCurveTo(ctrlX, ctrlY, endX, endY);
    ctx.stroke();

    // Oral/nematocyst bulbs at tentacle tips
    if (lod === 2 || c.traits.dietKind === 'carnivore') {
      ctx.fillStyle = c.traits.dietKind === 'carnivore' ? 'rgba(251, 113, 133, 0.90)' : secPal.nucOuter;
      ctx.beginPath();
      ctx.arc(endX, endY, Math.max(1.2, headR * 0.11), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 2. Scalloped translucent bell dome
  ctx.save();
  ctx.translate(bellCx, bellCy);
  ctx.rotate(renderAngle);

  ctx.beginPath();
  ctx.moveTo(bellDepth * 0.92, 0);
  ctx.bezierCurveTo(
    bellDepth * 0.88,
    bellRad * 0.95,
    -bellDepth * 0.18,
    bellRad * 1.05,
    -bellDepth * 0.34,
    bellRad * 0.88,
  );
  // Scalloped margin across rear bell rim
  for (let l = 0; l < lobes; l++) {
    const f1 = 1 - (2 * (l + 0.5)) / lobes;
    const f2 = 1 - (2 * (l + 1)) / lobes;
    const midY = f1 * bellRad * 0.88;
    const endY = f2 * bellRad * 0.88;
    ctx.quadraticCurveTo(-bellDepth * 0.12, midY, -bellDepth * 0.34, endY);
  }
  ctx.bezierCurveTo(
    -bellDepth * 0.18,
    -bellRad * 1.05,
    bellDepth * 0.88,
    -bellRad * 0.95,
    bellDepth * 0.92,
    0,
  );
  ctx.closePath();

  const armorPx = Math.min(4.2, 1.0 + armorNorm * 2.5 * Math.min(1.5, scale * 0.08));
  ctx.strokeStyle = 'rgba(3, 6, 14, 0.56)';
  ctx.lineWidth = armorPx + 1.4;
  ctx.stroke();

  ctx.fillStyle = colors.fill;
  ctx.fill();

  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = armorPx;
  ctx.stroke();

  // Inner glowing mesoglea dome & radial canals
  ctx.fillStyle = secPal.fin;
  ctx.beginPath();
  ctx.ellipse(bellDepth * 0.24, 0, bellDepth * 0.45, bellRad * 0.62, 0, 0, Math.PI * 2);
  ctx.fill();

  if (lod >= 1) {
    ctx.strokeStyle = secPal.nucOuter;
    ctx.lineWidth = Math.max(0.9, headR * 0.09);
    for (let k = 0; k < lobes; k++) {
      const f = lobes > 1 ? (k / (lobes - 1)) * 1.8 - 0.9 : 0;
      ctx.beginPath();
      ctx.moveTo(bellDepth * 0.16, 0);
      ctx.lineTo(-bellDepth * 0.22, f * bellRad * 0.78);
      ctx.stroke();
    }
  }

  // Pulsing gonad/energy core inside bell
  const breath = c.starving ? 0.85 : 1 + 0.14 * Math.sin(nowSec * 3.0 + c.id);
  ctx.fillStyle = pal.nucOuter;
  ctx.beginPath();
  ctx.arc(bellDepth * 0.18, 0, Math.max(1.6, headR * (0.24 + eFrac * 0.24) * breath), 0, Math.PI * 2);
  ctx.fill();
  if (!c.starving) {
    ctx.fillStyle = pal.nucCore;
    ctx.beginPath();
    ctx.arc(bellDepth * 0.18, 0, Math.max(1.0, headR * 0.15 * breath), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  // Bell rim eyespots (rhopalia)
  renderEyespotsOnHead(
    ctx,
    mctx,
    bellCx + cosA * bellDepth * 0.35,
    bellCy + sinA * bellDepth * 0.35,
    bellRad * 0.86,
    renderAngle,
    eyeCount,
    eyeSizeFactor,
    lod,
  );
}

export function renderMantaBody(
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
  const flap = Math.sin(gaitPhase) * 0.18;
  const wingSpan =
    headR *
    (1.85 + c.genome.appendageLength * 0.92) *
    Math.max(0.75, 1.0 / Math.sqrt(safeBodyAspect(c.genome.bodyAspect))) *
    (1.0 - Math.abs(flap) * 0.45);
  const bodyLen = headR * 1.48;
  const tailX = mctx.spineScreenX[nNodes - 1];
  const tailY = mctx.spineScreenY[nNodes - 1];

  // 1. Slender whip tail along Verlet spine
  ctx.strokeStyle = 'rgba(3, 6, 14, 0.55)';
  ctx.lineWidth = Math.max(2.0, headR * 0.30);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  for (let i = 1; i < nNodes; i++) {
    ctx.lineTo(mctx.spineScreenX[i], mctx.spineScreenY[i]);
  }
  ctx.lineTo(tailX - Math.cos(renderAngle) * headR * 0.65, tailY - Math.sin(renderAngle) * headR * 0.65);
  ctx.stroke();

  ctx.strokeStyle = secPal.rim;
  ctx.lineWidth = Math.max(1.1, headR * 0.17);
  ctx.stroke();

  // 2. Swept hydrodynamic pectoral wings
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(renderAngle);

  const wingSweep = -bodyLen * (0.35 + flap * 0.42);
  ctx.beginPath();
  ctx.moveTo(bodyLen * 0.92, 0);
  ctx.bezierCurveTo(
    bodyLen * 0.55,
    wingSpan * 0.42,
    wingSweep + bodyLen * 0.25,
    wingSpan * 0.96,
    wingSweep - bodyLen * 0.15,
    wingSpan,
  );
  ctx.bezierCurveTo(
    wingSweep - bodyLen * 0.45,
    wingSpan * 0.68,
    -bodyLen * 0.72,
    headR * 0.55,
    -bodyLen * 0.88,
    0,
  );
  ctx.bezierCurveTo(
    -bodyLen * 0.72,
    -headR * 0.55,
    wingSweep - bodyLen * 0.45,
    -wingSpan * 0.68,
    wingSweep - bodyLen * 0.15,
    -wingSpan,
  );
  ctx.bezierCurveTo(
    wingSweep + bodyLen * 0.25,
    -wingSpan * 0.96,
    bodyLen * 0.55,
    -wingSpan * 0.42,
    bodyLen * 0.92,
    0,
  );
  ctx.closePath();

  const armorPx = Math.min(4.6, 1.1 + armorNorm * 2.8 * Math.min(1.5, scale * 0.085));
  ctx.strokeStyle = 'rgba(3, 6, 14, 0.60)';
  ctx.lineWidth = armorPx + 1.5;
  ctx.stroke();

  ctx.fillStyle = colors.fill;
  ctx.fill();

  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = armorPx;
  ctx.stroke();

  // Wing patterns (veined / striped / spotted)
  ctx.strokeStyle = secPal.rim;
  ctx.fillStyle = secPal.nucOuter;
  for (let side = -1; side <= 1; side += 2) {
    if (c.genome.patternKind === 'spotted') {
      ctx.beginPath();
      ctx.arc(wingSweep * 0.35, side * wingSpan * 0.52, Math.max(1.4, headR * 0.22), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.lineWidth = Math.max(0.9, headR * 0.10);
      ctx.beginPath();
      ctx.moveTo(bodyLen * 0.22, side * headR * 0.22);
      ctx.quadraticCurveTo(wingSweep * 0.25, side * wingSpan * 0.48, wingSweep - bodyLen * 0.05, side * wingSpan * 0.82);
      ctx.stroke();
    }
  }

  // Streamlined central torso + nucleus
  ctx.fillStyle = pal.armorPlate;
  ctx.beginPath();
  ctx.ellipse(0, 0, bodyLen * 0.62, headR * 0.48, 0, 0, Math.PI * 2);
  ctx.fill();

  const breath = c.starving ? 0.85 : 1 + 0.1 * Math.sin(nowSec * 2.8 + c.id);
  ctx.fillStyle = pal.nucOuter;
  ctx.beginPath();
  ctx.arc(bodyLen * 0.14, 0, Math.max(1.5, headR * (0.20 + eFrac * 0.26) * breath), 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();

  const headX = sx + Math.cos(renderAngle) * bodyLen * 0.42;
  const headY = sy + Math.sin(renderAngle) * bodyLen * 0.42;
  renderFeedingAndSensoryHead(
    ctx,
    c,
    renderAngle,
    headX,
    headY,
    headR * 0.85,
    jawOpen,
    gaitPhase,
    smellNorm,
    pal,
    lod,
  );
  renderEyespotsOnHead(
    ctx,
    mctx,
    headX,
    headY,
    headR * 1.15,
    renderAngle,
    eyeCount,
    eyeSizeFactor,
    lod,
  );
}

export function renderEchinodermBody(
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
  const { lobeX, lobeY } = mctx;
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const arms = clampIntFinite(c.genome.symmetryOrder, 5, 3, 7);
  const armLen = headR * (1.42 + c.genome.appendageLength * 0.72);
  const innerR = headR * 0.66;
  const baseRot = renderAngle * 0.35 + spinAngle;

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(baseRot);

  // Build smooth radial star polygon using pre-allocated lobe buffers
  const totalPts = arms * 2;
  for (let k = 0; k < arms; k++) {
    const armAng = (k / arms) * Math.PI * 2;
    const sway = Math.sin(gaitPhase + k * 1.25) * 0.14;
    const tipA = armAng + sway;
    lobeX[k * 2] = Math.cos(tipA) * armLen;
    lobeY[k * 2] = Math.sin(tipA) * armLen;

    const valleyAng = ((k + 0.5) / arms) * Math.PI * 2;
    lobeX[k * 2 + 1] = Math.cos(valleyAng) * innerR;
    lobeY[k * 2 + 1] = Math.sin(valleyAng) * innerR;
  }

  // Tube-feet / sensory cilia along arms at LOD 2
  if (lod === 2) {
    ctx.strokeStyle = secPal.cilia;
    ctx.lineWidth = Math.max(0.85, headR * 0.08);
    for (let k = 0; k < arms; k++) {
      const tx = lobeX[k * 2];
      const ty = lobeY[k * 2];
      const ang = Math.atan2(ty, tx);
      const px = -Math.sin(ang);
      const py = Math.cos(ang);
      for (let s = 1; s <= 3; s++) {
        const f = 0.36 + s * 0.18;
        const bx = tx * f;
        const by = ty * f;
        const tickLen = headR * (0.28 - s * 0.04);
        ctx.beginPath();
        ctx.moveTo(bx + px * tickLen * 0.5, by + py * tickLen * 0.5);
        ctx.lineTo(bx + px * tickLen * 1.3, by + py * tickLen * 1.3);
        ctx.moveTo(bx - px * tickLen * 0.5, by - py * tickLen * 0.5);
        ctx.lineTo(bx - px * tickLen * 1.3, by - py * tickLen * 1.3);
        ctx.stroke();
      }
    }
  }

  ctx.beginPath();
  const firstMidX = (lobeX[totalPts - 1] + lobeX[0]) * 0.5;
  const firstMidY = (lobeY[totalPts - 1] + lobeY[0]) * 0.5;
  ctx.moveTo(firstMidX, firstMidY);
  for (let i = 0; i < totalPts; i++) {
    const next = (i + 1) % totalPts;
    const mx = (lobeX[i] + lobeX[next]) * 0.5;
    const my = (lobeY[i] + lobeY[next]) * 0.5;
    ctx.quadraticCurveTo(lobeX[i], lobeY[i], mx, my);
  }
  ctx.closePath();

  const armorPx = Math.min(4.8, 1.2 + armorNorm * 3.0 * Math.min(1.5, scale * 0.085));
  ctx.strokeStyle = 'rgba(3, 6, 14, 0.62)';
  ctx.lineWidth = armorPx + 1.5;
  ctx.stroke();

  ctx.fillStyle = colors.fill;
  ctx.fill();

  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = armorPx;
  ctx.stroke();

  // Radial ossicle ridges & spines
  ctx.strokeStyle = secPal.armorPlate;
  ctx.lineWidth = Math.max(1.0, headR * 0.12);
  for (let k = 0; k < arms; k++) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(lobeX[k * 2] * 0.82, lobeY[k * 2] * 0.82);
    ctx.stroke();
  }

  // Central oral disk + ring canal
  const diskR = Math.max(2.2, headR * 0.54);
  ctx.fillStyle = secPal.cyto;
  ctx.beginPath();
  ctx.arc(0, 0, diskR, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = pal.rim;
  ctx.lineWidth = Math.max(0.9, headR * 0.09);
  ctx.stroke();

  const breath = c.starving ? 0.85 : 1 + 0.12 * Math.sin(nowSec * 2.8 + c.id);
  ctx.fillStyle = pal.nucOuter;
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(1.4, diskR * (0.38 + eFrac * 0.30) * breath), 0, Math.PI * 2);
  ctx.fill();

  // Eyespots / ocelli near arm bases or central disk
  const eyeR = Math.max(1.15, headR * (0.11 + eyeSizeFactor * 0.09));
  for (let e = 0; e < Math.min(arms, Math.max(2, eyeCount)); e++) {
    const ex = lobeX[e * 2] * 0.42;
    const ey = lobeY[e * 2] * 0.42;
    ctx.fillStyle = '#e0f2fe';
    ctx.beginPath();
    ctx.arc(ex, ey, eyeR, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

export function renderAmoeboidBody(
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
  const { lobeX, lobeY } = mctx;
  const colors = resolveBodyColors(mctx, c, pal, isHit, preset);
  const lobes = clampIntFinite(c.genome.symmetryOrder, 4, 3, 6);
  const nPts = 12;
  const baseR = headR * 1.15;
  const reach = 0.28 + c.genome.appendageLength * 0.16;

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(renderAngle);

  // Dynamic morphing pseudopod cell contour biased forward along heading
  for (let i = 0; i < nPts; i++) {
    const ang = (i / nPts) * Math.PI * 2;
    const fwdBias = Math.max(0, Math.cos(ang)) * 0.22;
    const harmonic =
      Math.sin(ang * lobes + gaitPhase) * reach +
      Math.cos(ang * (lobes - 1) - gaitPhase * 0.7) * (reach * 0.45);
    const rad = baseR * (0.88 + fwdBias + harmonic);
    lobeX[i] = Math.cos(ang) * rad;
    lobeY[i] = Math.sin(ang) * rad;
  }

  ctx.beginPath();
  const startX = (lobeX[nPts - 1] + lobeX[0]) * 0.5;
  const startY = (lobeY[nPts - 1] + lobeY[0]) * 0.5;
  ctx.moveTo(startX, startY);
  for (let i = 0; i < nPts; i++) {
    const next = (i + 1) % nPts;
    const mx = (lobeX[i] + lobeX[next]) * 0.5;
    const my = (lobeY[i] + lobeY[next]) * 0.5;
    ctx.quadraticCurveTo(lobeX[i], lobeY[i], mx, my);
  }
  ctx.closePath();

  const armorPx = Math.min(4.2, 1.0 + armorNorm * 2.4 * Math.min(1.5, scale * 0.08));
  ctx.strokeStyle = 'rgba(3, 6, 14, 0.55)';
  ctx.lineWidth = armorPx + 1.4;
  ctx.stroke();

  ctx.fillStyle = colors.fill;
  ctx.fill();

  ctx.strokeStyle = colors.stroke;
  ctx.lineWidth = armorPx;
  ctx.stroke();

  // Inner contrasting endoplasm sac
  ctx.fillStyle = secPal.fin;
  ctx.beginPath();
  ctx.ellipse(
    Math.cos(gaitPhase * 0.5) * headR * 0.14,
    Math.sin(gaitPhase * 0.5) * headR * 0.14,
    baseR * 0.56,
    baseR * 0.48,
    gaitPhase * 0.25,
    0,
    Math.PI * 2,
  );
  ctx.fill();

  // Pulsing nucleus + floating vacuoles at LOD 1/2
  const breath = c.starving ? 0.85 : 1 + 0.12 * Math.sin(nowSec * 2.5 + c.id);
  const nucR = Math.max(1.8, headR * (0.24 + eFrac * 0.30) * breath);
  ctx.fillStyle = pal.nucOuter;
  ctx.beginPath();
  ctx.arc(headR * 0.08, 0, nucR, 0, Math.PI * 2);
  ctx.fill();

  if (lod >= 1) {
    const vacCount = clampIntFinite(c.genome.limbCount, 3, 2, 4);
    ctx.fillStyle = secPal.nucOuter;
    for (let v = 0; v < vacCount; v++) {
      const va = (v / vacCount) * Math.PI * 2 + gaitPhase * 0.35;
      const vr = baseR * 0.48;
      ctx.beginPath();
      ctx.arc(Math.cos(va) * vr, Math.sin(va) * vr, Math.max(1.1, headR * 0.12), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Phagocytic jaws / cilia at leading pseudopod
  if (c.traits.dietKind === 'carnivore') {
    const open = 0.24 + jawOpen * 0.48;
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.92)';
    ctx.lineWidth = Math.max(1.2, headR * 0.14);
    for (let side = -1; side <= 1; side += 2) {
      ctx.beginPath();
      ctx.moveTo(baseR * 0.72, side * headR * 0.18);
      ctx.lineTo(baseR * 1.18, side * headR * open);
      ctx.stroke();
    }
  }

  ctx.restore();

  renderEyespotsOnHead(
    ctx,
    mctx,
    sx + Math.cos(renderAngle) * headR * 0.32,
    sy + Math.sin(renderAngle) * headR * 0.32,
    headR * 0.85,
    renderAngle,
    eyeCount,
    eyeSizeFactor,
    lod,
  );
}
