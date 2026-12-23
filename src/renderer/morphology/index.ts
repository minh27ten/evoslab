import type { Creature } from '../../engine/Creature.ts';
import type { CachedPalette } from '../PaletteCache.ts';
import { desiredSpineNodesForCreature, type CreatureSpine } from '../SpinePool.ts';
import type { LodLevel, VisualPreset } from '../types.ts';
import type { WorldScreenTransform } from '../ViewportController.ts';
import {
  renderAmoeboidBody,
  renderArthropodBody,
  renderCephalopodBody,
  renderCiliateBody,
  renderCrustaceanBody,
  renderEchinodermBody,
  renderMantaBody,
  renderMedusaBody,
  renderSerpentBody,
  renderSiphonophoreBody,
} from './BodyPlanDrawersA.ts';
import {
  renderAnnelidBody,
  renderCombJellyBody,
  renderCrinoidBody,
  renderEurypteridBody,
  renderLeviathanBody,
  renderNautilusBody,
  renderRadiolarianBody,
  renderRotiferBody,
  renderSalpBody,
  renderTrilobiteBody,
} from './BodyPlanDrawersB.ts';
import {
  createMorphologyDrawContext,
  type MorphologyDrawContext,
  renderLod0Body,
  renderSpecializedOrganOverlays,
} from './MorphologyContext.ts';

export { createMorphologyDrawContext, renderLod0Body, type MorphologyDrawContext };

export function renderMorphologyCreature(
  ctx: CanvasRenderingContext2D,
  mctx: MorphologyDrawContext,
  t: WorldScreenTransform,
  c: Creature,
  wx: number,
  wy: number,
  sx: number,
  sy: number,
  renderAngle: number,
  spine: CreatureSpine | undefined,
  pal: CachedPalette,
  secPal: CachedPalette,
  eFrac: number,
  isHit: boolean,
  lod: LodLevel,
  preset: VisualPreset,
  nowSec: number,
  ghostOffsetX = 0,
  ghostOffsetY = 0,
): void {
  const scale = t.scale;
  const ageMod = c.getAgeModifiers();
  const ageScale = ageMod.sizeScale;
  const segs = c.genome.segments;
  const lMult = spine ? spine.lengthMult : 1.0;
  const wMult = (spine ? spine.widthMult : 1.0) * ageScale;
  const speedFactor = spine ? spine.speedFactor : 0.35;
  const armorNorm = spine ? spine.armorNorm : Math.min(1, c.traits.armorFactor / 0.62);
  const eyeCount = spine ? spine.eyeCount : Math.min(4, Math.max(1, c.traits.eyeRays.length));
  const eyeSizeFactor = spine ? spine.eyeSizeFactor : 0.4;
  const smellNorm = spine ? spine.smellNorm : Math.min(1, c.traits.smellGain / 1.5);
  const hasGland = spine ? spine.hasGland : c.traits.pheromonePower > 0.15;

  const nNodes = spine ? spine.nodeCount : desiredSpineNodesForCreature(c);
  const effRadius = c.effectiveRadius();
  const headLead = effRadius * 0.44 * lMult;
  const totalLength = Math.max(0.55, effRadius * 2.05 * lMult);
  const step = totalLength / Math.max(1, nNodes - 1);
  const cosA = Math.cos(renderAngle);
  const sinA = Math.sin(renderAngle);

  for (let i = 0; i < nNodes; i++) {
    const nodeWx = (spine ? spine.x[i] : wx + cosA * headLead - cosA * i * step) + ghostOffsetX;
    const nodeWy = (spine ? spine.y[i] : wy + sinA * headLead - sinA * i * step) + ghostOffsetY;
    mctx.spineScreenX[i] = t.originX + nodeWx * scale;
    mctx.spineScreenY[i] = t.originY + nodeWy * scale;
  }

  const headR = Math.max(
    2.6,
    (segs[0]?.radius ?? c.traits.boundingRadius * 0.65) * scale * wMult,
  );
  const swimPhase = spine ? spine.swimPhase : (c.id * 1.1) % (Math.PI * 2);
  const gaitPhase = spine ? spine.gaitPhase : swimPhase;
  const pulseFactor = spine ? spine.pulseFactor : 0.5 + 0.5 * Math.sin(gaitPhase);
  const spinAngle = spine ? spine.spinAngle : 0;
  const jawOpen = spine ? spine.jawOpen : 0;
  const stalkAlpha = spine && spine.stalkFactor > 0.1 ? 1.0 - spine.stalkFactor * 0.25 : 1.0;
  mctx.currentEyePlacement = spine ? spine.eyePlacement : c.genome.eyePlacement;

  ctx.save();
  if (stalkAlpha < 0.99) {
    ctx.globalAlpha = stalkAlpha;
  }

  const bodyPlan = c.traits.bodyPlan;
  if (bodyPlan === 'arthropod') {
    renderArthropodBody(
      ctx, mctx, c, sx, sy, renderAngle, nNodes, headR, wMult, armorNorm,
      eyeCount, eyeSizeFactor, smellNorm, jawOpen, gaitPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'medusa') {
    renderMedusaBody(
      ctx, mctx, c, sx, sy, renderAngle, nNodes, headR, armorNorm,
      eyeCount, eyeSizeFactor, gaitPhase, pulseFactor, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'manta') {
    renderMantaBody(
      ctx, mctx, c, sx, sy, renderAngle, nNodes, headR, wMult, armorNorm,
      eyeCount, eyeSizeFactor, smellNorm, jawOpen, gaitPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'echinoderm') {
    renderEchinodermBody(
      ctx, mctx, c, sx, sy, renderAngle, headR, armorNorm,
      eyeCount, eyeSizeFactor, gaitPhase, spinAngle, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'amoeboid') {
    renderAmoeboidBody(
      ctx, mctx, c, sx, sy, renderAngle, headR, armorNorm,
      eyeCount, eyeSizeFactor, jawOpen, gaitPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'cephalopod') {
    renderCephalopodBody(
      ctx, mctx, c, sx, sy, renderAngle, nNodes, headR, wMult, armorNorm,
      eyeCount, eyeSizeFactor, smellNorm, jawOpen, gaitPhase, pulseFactor, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'crustacean') {
    renderCrustaceanBody(
      ctx, mctx, c, sx, sy, renderAngle, nNodes, headR, wMult, armorNorm,
      eyeCount, eyeSizeFactor, smellNorm, jawOpen, gaitPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'ciliate') {
    renderCiliateBody(
      ctx, mctx, c, sx, sy, renderAngle, headR, wMult, armorNorm,
      eyeCount, eyeSizeFactor, jawOpen, gaitPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'siphonophore') {
    renderSiphonophoreBody(
      ctx, mctx, c, renderAngle, nNodes, headR, wMult, armorNorm,
      eyeCount, eyeSizeFactor, smellNorm, hasGland, jawOpen, swimPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'trilobite') {
    renderTrilobiteBody(
      ctx, mctx, c, sx, sy, renderAngle, headR, wMult, armorNorm,
      eyeCount, eyeSizeFactor, smellNorm, jawOpen, gaitPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'nautilus') {
    renderNautilusBody(
      ctx, mctx, c, sx, sy, renderAngle, headR, spine ? spine.widthMult : 1.0, armorNorm,
      eyeCount, eyeSizeFactor, jawOpen, swimPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'radiolarian') {
    renderRadiolarianBody(
      ctx, mctx, c, sx, sy, renderAngle, headR, armorNorm,
      eyeCount, eyeSizeFactor, gaitPhase, spinAngle, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'leviathan') {
    renderLeviathanBody(
      ctx, mctx, c, renderAngle, nNodes, headR, wMult, armorNorm,
      eyeCount, eyeSizeFactor, smellNorm, jawOpen, swimPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'rotifer') {
    renderRotiferBody(
      ctx, mctx, c, sx, sy, renderAngle, headR, wMult, armorNorm,
      eyeCount, eyeSizeFactor, gaitPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'salp') {
    renderSalpBody(
      ctx, mctx, c, sx, sy, renderAngle, nNodes, headR, wMult, armorNorm,
      eyeCount, eyeSizeFactor, pulseFactor, swimPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'annelid') {
    renderAnnelidBody(
      ctx, mctx, c, renderAngle, nNodes, headR, wMult, armorNorm,
      eyeCount, eyeSizeFactor, smellNorm, gaitPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'crinoid') {
    renderCrinoidBody(
      ctx, mctx, c, sx, sy, renderAngle, headR, armorNorm,
      eyeCount, eyeSizeFactor, gaitPhase, spinAngle, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'eurypterid') {
    renderEurypteridBody(
      ctx, mctx, c, sx, sy, renderAngle, nNodes, headR, wMult, armorNorm,
      eyeCount, eyeSizeFactor, jawOpen, gaitPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else if (bodyPlan === 'comb_jelly') {
    renderCombJellyBody(
      ctx, mctx, c, sx, sy, renderAngle, headR, wMult, armorNorm,
      eyeCount, eyeSizeFactor, pulseFactor, swimPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  } else {
    renderSerpentBody(
      ctx, mctx, c, renderAngle, nNodes, headR, wMult, speedFactor, armorNorm,
      eyeCount, eyeSizeFactor, smellNorm, hasGland, jawOpen, swimPhase, pal, secPal,
      eFrac, isHit, lod, preset, nowSec, scale,
    );
  }

  if (lod >= 1 && preset !== 'turbo') {
    renderSpecializedOrganOverlays(
      ctx,
      c,
      sx,
      sy,
      renderAngle,
      headR,
      pal,
      secPal,
      swimPhase,
      nowSec,
      lod,
    );
  }

  ctx.restore();
}
