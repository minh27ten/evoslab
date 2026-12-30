export const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aPos;

void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const FRAGMENT_SHADER_SRC = `#version 300 es
precision highp float;

uniform sampler2D uFieldTex;
uniform sampler2D uTerrainTex;
uniform sampler2D uAuxTex;
uniform vec2 uCanvasSizePx;
uniform vec2 uOriginPx;
uniform vec2 uWorldSizePx;
uniform vec2 uGridSize;
uniform vec3 uLayerFlags;   // x: nutrients, y: pheromones, z: hazard
uniform vec2 uExtraFlags;   // x: contours, y: grid
uniform float uVisualPreset; // 0: cinematic, 1: scientific, 2: turbo
uniform float uTerrainFlag;  // 1: render terrain biomes, 0: plain abyss
uniform float uToroidal;     // 1: seamless toroidal UV wrap, 0: clamped
uniform float uDaylight;     // 0: midnight, 1: noon
uniform float uTempFlag;     // 1: thermal heatmap overlay, 0: off
uniform vec2 uDisturbance;   // x: 0=none,1=drought,2=heatwave,3=toxic_bloom,4=wildfire, y: intensity
uniform vec3 uDisturbanceZone; // xy: center cell coords, z: radius in cells (<=0: global)

out vec4 fragColor;

float contourLine(float val, float steps) {
  float scaled = val * steps;
  float dist = abs(fract(scaled - 0.5) - 0.5);
  float fw = max(fwidth(scaled), 0.0005);
  return 1.0 - smoothstep(0.0, fw * 1.35, dist);
}

vec2 wrapOrClampUv(vec2 uv, vec2 minUv, vec2 maxUv) {
  if (uToroidal > 0.5) {
    return fract(uv);
  }
  return clamp(uv, minUv, maxUv);
}

vec3 computeTerrainSubstrate(vec2 uv, vec2 cUv, vec2 minUv, vec2 maxUv, vec4 tData) {
  float codeVal = floor(tData.r * 5.0 + 0.5);
  float waterProx = tData.g;
  float fertility = tData.b;

  if (uTerrainFlag < 0.5) {
    return mix(vec3(0.0196, 0.0314, 0.0667), vec3(0.0392, 0.0667, 0.1255), fertility);
  }

  vec3 baseCol;
  if (codeVal < 0.5) {
    // 0: Water (cerulean / sapphire abyss)
    baseCol = mix(vec3(0.028, 0.125, 0.245), vec3(0.055, 0.270, 0.440), 0.35 + 0.65 * fertility);
  } else if (codeVal < 1.5) {
    // 1: Impassable Rock (crisp basalt slate + outer-perimeter bevel only)
    baseCol = vec3(0.220, 0.275, 0.355);
    vec2 texel = 1.0 / uGridSize;
    vec2 cellLocal = fract(uv * uGridSize);
    float cL = floor(texture(uTerrainTex, wrapOrClampUv(cUv - vec2(texel.x, 0.0), minUv, maxUv)).r * 5.0 + 0.5);
    float cR = floor(texture(uTerrainTex, wrapOrClampUv(cUv + vec2(texel.x, 0.0), minUv, maxUv)).r * 5.0 + 0.5);
    float cU = floor(texture(uTerrainTex, wrapOrClampUv(cUv - vec2(0.0, texel.y), minUv, maxUv)).r * 5.0 + 0.5);
    float cD = floor(texture(uTerrainTex, wrapOrClampUv(cUv + vec2(0.0, texel.y), minUv, maxUv)).r * 5.0 + 0.5);
    float edgeL = abs(cL - 1.0) > 0.25 ? (1.0 - smoothstep(0.0, 0.22, cellLocal.x)) : 0.0;
    float edgeU = abs(cU - 1.0) > 0.25 ? (1.0 - smoothstep(0.0, 0.22, cellLocal.y)) : 0.0;
    float edgeR = abs(cR - 1.0) > 0.25 ? smoothstep(0.78, 1.0, cellLocal.x) : 0.0;
    float edgeD = abs(cD - 1.0) > 0.25 ? smoothstep(0.78, 1.0, cellLocal.y) : 0.0;
    float litEdge = max(edgeL, edgeU);
    float darkEdge = max(edgeR, edgeD);
    baseCol = mix(baseCol, vec3(0.390, 0.465, 0.575), litEdge * 0.58);
    baseCol = mix(baseCol, vec3(0.115, 0.145, 0.195), darkEdge * 0.58);
  } else if (codeVal < 2.5) {
    // 2: Fertile Soil / Oasis (moss emerald enriched by shoreline moisture)
    baseCol = mix(vec3(0.035, 0.115, 0.082), vec3(0.070, 0.215, 0.135), 0.35 * fertility + 0.65 * waterProx);
  } else if (codeVal < 3.5) {
    // 3: Barren Badlands (dry ochre-umber buffer zone)
    baseCol = mix(vec3(0.115, 0.082, 0.055), vec3(0.185, 0.130, 0.088), fertility * 0.8 + 0.2);
  } else {
    // 4: Canopy Refuge (sheltered deep teal-slate)
    baseCol = mix(vec3(0.035, 0.165, 0.155), vec3(0.068, 0.255, 0.235), 0.4 + 0.6 * waterProx);
    if (uVisualPreset > 0.5 && uVisualPreset < 1.5) {
      // Subtle canopy grid dapple in Scientific mode
      vec2 gridCheck = step(0.5, fract(uv * uGridSize * 0.5));
      float dapple = abs(gridCheck.x - gridCheck.y);
      baseCol += vec3(0.015, 0.040, 0.038) * dapple;
    }
  }

  if (uVisualPreset > 0.5 && uVisualPreset < 1.5 && codeVal > 0.5) {
    baseCol = mix(baseCol, baseCol * 1.18 + vec3(0.015, 0.022, 0.035), 0.35);
  }
  return baseCol;
}

void main() {
  vec2 screenPx = vec2(gl_FragCoord.x, uCanvasSizePx.y - gl_FragCoord.y);
  vec2 uv = (screenPx - uOriginPx) / uWorldSizePx;

  // Dark Abyss void outside world bounds (#050811)
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    fragColor = vec4(0.0196, 0.0314, 0.0667, 1.0);
    return;
  }

  vec2 minUv = 0.5 / uGridSize;
  vec2 maxUv = 1.0 - minUv;
  vec2 cUv = wrapOrClampUv(uv, minUv, maxUv);
  vec4 tMeta = texture(uTerrainTex, cUv);
  vec3 color = computeTerrainSubstrate(uv, cUv, minUv, maxUv, tMeta);
  vec4 data = texture(uFieldTex, cUv);
  float nutrient = data.r;
  float pSigned = clamp((data.g * 255.0 - 128.0) / 127.0, -1.0, 1.0);
  float pheromone = abs(pSigned);
  float hazard = data.b;
  float carcass = data.a;

  // Nutrients / Multi-biome flora channel
  if (uLayerFlags.x > 0.5 && nutrient > 0.012) {
    float n = clamp(nutrient, 0.0, 1.0);
    float tCode = floor(tMeta.r * 5.0 + 0.5);
    float fVar = tMeta.a;

    vec3 lowCol;
    vec3 highCol;
    if (tCode < 0.5) {
      // Water phytoplankton & littoral bloom: deep cerulean -> bioluminescent teal
      lowCol = vec3(0.055, 0.34, 0.38);
      highCol = vec3(0.18, 0.90, 0.84);
    } else {
      // Multi-biome terrestrial flora ramp: riparian emerald -> broadleaf lime -> savanna olive -> upland lichen
      vec3 ripLow = vec3(0.045, 0.32, 0.21);
      vec3 ripHigh = vec3(0.15, 0.89, 0.61);
      vec3 meadowLow = vec3(0.10, 0.37, 0.14);
      vec3 meadowHigh = vec3(0.46, 0.92, 0.31);
      vec3 steppeLow = vec3(0.24, 0.34, 0.11);
      vec3 steppeHigh = vec3(0.76, 0.72, 0.25);
      vec3 lichenLow = vec3(0.08, 0.36, 0.35);
      vec3 lichenHigh = vec3(0.32, 0.87, 0.77);

      float w1 = smoothstep(0.22, 0.52, fVar);
      float w2 = smoothstep(0.54, 0.82, fVar);
      float w3 = smoothstep(0.80, 0.96, fVar);
      lowCol = mix(mix(mix(ripLow, meadowLow, w1), steppeLow, w2), lichenLow, w3);
      highCol = mix(mix(mix(ripHigh, meadowHigh, w1), steppeHigh, w2), lichenHigh, w3);
    }

    vec3 nCol = mix(lowCol, highCol, smoothstep(0.03, 0.88, n));
    float alpha = smoothstep(0.015, 0.86, n) * (uVisualPreset > 0.5 && uVisualPreset < 1.5 ? 0.82 : 0.72);
    color += nCol * alpha;
  }

  // Circadian day/night tint applied to substrate & flora before glowing chemical overlays
  float dayAmt = clamp(uDaylight, 0.0, 1.0);
  if (dayAmt < 0.99) {
    vec3 nightTint = mix(vec3(0.46, 0.54, 0.78), vec3(1.0), dayAmt);
    color *= nightTint;
  }
  if (uDisturbance.y > 0.01) {
    float dInt = uDisturbance.y;
    if (uDisturbanceZone.z > 0.01) {
      vec2 zDelta = (uv * uGridSize) - uDisturbanceZone.xy;
      if (uToroidal > 0.5) {
        zDelta = mod(zDelta + uGridSize * 0.5, uGridSize) - uGridSize * 0.5;
      }
      float zDist = length(zDelta);
      float t = clamp(1.0 - zDist / uDisturbanceZone.z, 0.0, 1.0);
      dInt *= t * t * (3.0 - 2.0 * t);
    }
    if (dInt > 0.01) {
      if (uDisturbance.x > 0.5 && uDisturbance.x < 1.5) {
        color = mix(color, color * vec3(1.08, 0.94, 0.78), 0.32 * dInt);
      } else if (uDisturbance.x >= 1.5 && uDisturbance.x < 2.5) {
        color += vec3(0.11, 0.04, 0.01) * dInt;
      } else if (uDisturbance.x >= 2.5 && uDisturbance.x < 3.5) {
        color = mix(color, color * vec3(0.88, 1.08, 0.90), 0.22 * dInt);
      } else if (uDisturbance.x >= 3.5) {
        color += vec3(0.32, 0.10, 0.015) * dInt;
      }
    }
  }

  // Diffusing decaying carcass trace (soft warm sepia haze)
  if (uLayerFlags.x > 0.5 && carcass > 0.02) {
    float k = clamp(carcass, 0.0, 1.0);
    color += vec3(0.68, 0.46, 0.22) * (smoothstep(0.02, 0.65, k) * 0.42);
  }

  // Signed pheromones channel: cyan-violet (+) kin/trail cues vs amber-magenta (-) alarm/territory cues
  if (uLayerFlags.y > 0.5 && pheromone > 0.015) {
    vec3 pPos = mix(vec3(0.22, 0.84, 0.96), vec3(0.48, 0.42, 0.98), smoothstep(0.35, 0.92, pheromone));
    vec3 pNeg = mix(vec3(0.98, 0.56, 0.18), vec3(0.96, 0.22, 0.62), smoothstep(0.35, 0.92, pheromone));
    vec3 pCol = pSigned >= 0.0 ? pPos : pNeg;
    color = mix(color, color + pCol * 0.62, smoothstep(0.015, 0.85, pheromone) * 0.78);
  }

  // Hazard channel: crimson-coral to molten ember
  if (uLayerFlags.z > 0.5 && hazard > 0.015) {
    float h = clamp(hazard, 0.0, 1.0);
    vec3 hCol = mix(vec3(0.55, 0.12, 0.26), vec3(0.98, 0.38, 0.24), smoothstep(0.15, 0.92, h));
    color += hCol * (smoothstep(0.02, 0.88, h) * 0.72);
  }

  // Thermal heatmap (uTempFlag > 0.5) & per-cell cellular wildfire embers (aux.g)
  vec4 aux = texture(uAuxTex, cUv);
  if (uTempFlag > 0.5) {
    float tempV = clamp(aux.r, 0.0, 1.0);
    vec3 cCold = vec3(0.11, 0.20, 0.58);
    vec3 cCool = vec3(0.12, 0.70, 0.76);
    vec3 cMid = vec3(0.28, 0.80, 0.42);
    vec3 cWarm = vec3(0.98, 0.68, 0.16);
    vec3 cHot = vec3(0.96, 0.20, 0.18);
    vec3 tCol = mix(cCold, cCool, smoothstep(0.15, 0.38, tempV));
    tCol = mix(tCol, cMid, smoothstep(0.38, 0.54, tempV));
    tCol = mix(tCol, cWarm, smoothstep(0.54, 0.74, tempV));
    tCol = mix(tCol, cHot, smoothstep(0.74, 0.94, tempV));
    float tAlpha = uVisualPreset > 0.5 && uVisualPreset < 1.5 ? 0.56 : 0.48;
    color = mix(color, tCol, tAlpha);
  }
  if (aux.g > 0.015) {
    float f = clamp(aux.g, 0.0, 1.0);
    vec3 fCol = mix(vec3(0.94, 0.22, 0.06), vec3(1.0, 0.86, 0.32), smoothstep(0.25, 0.92, f));
    color += fCol * (smoothstep(0.015, 0.88, f) * 0.95);
  }

  // Topographic isoline contours
  if (uExtraFlags.x > 0.5 && uVisualPreset < 1.5) {
    float cMask = 0.0;
    if (uLayerFlags.x > 0.5 && nutrient > 0.06) {
      cMask = max(cMask, contourLine(nutrient, 9.0) * smoothstep(0.06, 0.24, nutrient) * 0.34);
    }
    if (uLayerFlags.z > 0.5 && hazard > 0.10) {
      cMask = max(cMask, contourLine(hazard, 8.0) * smoothstep(0.10, 0.28, hazard) * 0.38);
    }
    if (uLayerFlags.y > 0.5 && pheromone > 0.12) {
      cMask = max(cMask, contourLine(pheromone, 7.0) * smoothstep(0.12, 0.32, pheromone) * 0.28);
    }
    if (uTempFlag > 0.5) {
      cMask = max(cMask, contourLine(aux.r, 10.0) * 0.26);
    }
    color += vec3(0.72, 0.90, 1.0) * cMask;
  }

  // Ultra-faint microscopy micro-grid (only compute derivatives when zoomed in or explicit grid enabled)
  float cellPx = uWorldSizePx.x / max(1.0, uGridSize.x);
  if (uVisualPreset < 1.5 && (uExtraFlags.y > 0.5 || cellPx >= 2.2)) {
    vec2 cellPos = uv * uGridSize;
    vec2 majorPos = cellPos / 10.0;
    vec2 majorDist = abs(fract(majorPos - 0.5) - 0.5);
    vec2 majorFw = max(fwidth(majorPos), vec2(0.001));
    float majorLine = 1.0 - min(
      smoothstep(0.0, majorFw.x * 1.15, majorDist.x),
      smoothstep(0.0, majorFw.y * 1.15, majorDist.y)
    );

    if (uExtraFlags.y > 0.5) {
      vec2 minorDist = abs(fract(cellPos - 0.5) - 0.5);
      vec2 minorFw = max(fwidth(cellPos), vec2(0.002));
      float minorFade = 1.0 - smoothstep(0.15, 0.45, max(minorFw.x, minorFw.y));
      float minorLine = (1.0 - min(
        smoothstep(0.0, minorFw.x * 1.1, minorDist.x),
        smoothstep(0.0, minorFw.y * 1.1, minorDist.y)
      )) * minorFade;

      color = mix(color, vec3(0.32, 0.52, 0.74), majorLine * 0.22 + minorLine * 0.08);
    } else {
      color = mix(color, vec3(0.18, 0.32, 0.52), majorLine * 0.07);
    }
  }

  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`;
