import { memo } from 'react';
import type { BodyPlan, CreatureInspectionData } from '../engine/types.ts';

function renderMorphologySilhouette(
  bodyPlan: BodyPlan,
  hue: number,
  secHue: number,
  symmetryOrder: number,
  limbCount: number,
  bodyAspect: number,
  somaR: number,
) {
  const fill = `hsla(${hue}, 76%, 48%, 0.72)`;
  const stroke = `hsl(${hue}, 88%, 74%)`;
  const secStroke = `hsl(${secHue}, 88%, 68%)`;

  if (bodyPlan === 'manta') {
    const span = 34;
    const len = somaR * 1.45;
    return (
      <g>
        <path
          d={`M ${len} 0 C ${len * 0.45} ${span * 0.42}, -4 ${span * 0.96}, -10 ${span} C -18 ${span * 0.6}, -16 8, -28 0 C -16 -8, -18 ${-span * 0.6}, -10 ${-span} C -4 ${-span * 0.96}, ${len * 0.45} ${-span * 0.42}, ${len} 0 Z`}
          fill={fill}
          stroke={stroke}
          strokeWidth={1.6}
        />
        <line x1={-16} y1={0} x2={-38} y2={0} stroke={secStroke} strokeWidth={2.2} strokeLinecap="round" />
      </g>
    );
  }

  if (bodyPlan === 'medusa') {
    const r = Math.max(12, somaR * 1.15);
    const tentacles = Math.max(3, Math.min(7, limbCount || 5));
    return (
      <g>
        {Array.from({ length: tentacles }).map((_, idx) => {
          const frac = tentacles > 1 ? (idx / (tentacles - 1)) * 2 - 1 : 0;
          const y = frac * r * 0.78;
          return (
            <path
              key={idx}
              d={`M -2 ${y} Q -18 ${y * 0.8 + 4}, -36 ${y * 0.6}`}
              fill="none"
              stroke={idx % 2 === 0 ? stroke : secStroke}
              strokeWidth={1.5}
              strokeLinecap="round"
            />
          );
        })}
        <path
          d={`M ${r * 1.1} 0 C ${r * 1.05} ${r * 1.05}, -4 ${r * 1.05}, -8 ${r * 0.88} Q 0 0, -8 ${-r * 0.88} C -4 ${-r * 1.05}, ${r * 1.05} ${-r * 1.05}, ${r * 1.1} 0 Z`}
          fill={fill}
          stroke={stroke}
          strokeWidth={1.6}
        />
      </g>
    );
  }

  if (bodyPlan === 'arthropod') {
    const pairs = Math.max(2, Math.min(6, limbCount || 3));
    const plateW = Math.min(18, somaR * 1.05);
    const plateH = Math.min(12, somaR * 0.8);
    return (
      <g>
        {Array.from({ length: pairs }).map((_, p) => {
          const frac = pairs > 1 ? p / (pairs - 1) - 0.5 : 0;
          const x = -frac * 24;
          return (
            <g key={p}>
              <polyline
                points={`${x},${plateH * 0.7} ${x - 4},${plateH + 9} ${x - 9},${plateH + 15}`}
                fill="none"
                stroke={secStroke}
                strokeWidth={1.6}
                strokeLinecap="round"
              />
              <polyline
                points={`${x},${-plateH * 0.7} ${x - 4},${-plateH - 9} ${x - 9},${-plateH - 15}`}
                fill="none"
                stroke={secStroke}
                strokeWidth={1.6}
                strokeLinecap="round"
              />
            </g>
          );
        })}
        <ellipse cx={-12} cy={0} rx={plateW * 0.75} ry={plateH * 0.85} fill={fill} stroke={stroke} strokeWidth={1.5} />
        <ellipse cx={2} cy={0} rx={plateW * 0.9} ry={plateH} fill={fill} stroke={stroke} strokeWidth={1.6} />
        <ellipse cx={16} cy={0} rx={plateW * 0.65} ry={plateH * 0.78} fill={fill} stroke={stroke} strokeWidth={1.5} />
      </g>
    );
  }

  if (bodyPlan === 'echinoderm') {
    const arms = Math.max(3, Math.min(7, symmetryOrder));
    const pts: string[] = [];
    for (let i = 0; i < arms * 2; i++) {
      const ang = (i / (arms * 2)) * Math.PI * 2;
      const rad = i % 2 === 0 ? 31 : 11;
      pts.push(`${(Math.cos(ang) * rad).toFixed(1)},${(Math.sin(ang) * rad).toFixed(1)}`);
    }
    return (
      <g>
        <polygon points={pts.join(' ')} fill={fill} stroke={stroke} strokeWidth={1.6} />
        <circle cx={0} cy={0} r={8} fill={fill} stroke={secStroke} strokeWidth={1.4} />
      </g>
    );
  }

  if (bodyPlan === 'amoeboid') {
    const lobes = Math.max(3, Math.min(6, symmetryOrder));
    const pts: string[] = [];
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const rad = 18 + Math.sin(ang * lobes) * 7 + Math.max(0, Math.cos(ang)) * 6;
      pts.push(`${(Math.cos(ang) * rad).toFixed(1)},${(Math.sin(ang) * rad).toFixed(1)}`);
    }
    return (
      <g>
        <polygon points={pts.join(' ')} fill={fill} stroke={stroke} strokeWidth={1.6} />
        <ellipse cx={2} cy={0} rx={10} ry={8} fill="none" stroke={secStroke} strokeWidth={1.4} />
      </g>
    );
  }

  if (bodyPlan === 'cephalopod') {
    const r = Math.max(11, somaR * 1.15);
    return (
      <g>
        {[-2, -1, 0, 1, 2].map((idx) => (
          <path
            key={idx}
            d={`M -6 ${idx * 4.5} Q -20 ${idx * 6 + 3}, -36 ${idx * 5}`}
            fill="none"
            stroke={idx % 2 === 0 ? stroke : secStroke}
            strokeWidth={1.6}
            strokeLinecap="round"
          />
        ))}
        <path
          d={`M ${r * 1.45} 0 Q 6 ${r * 1.2}, -8 ${r * 0.72} L -12 ${-r * 0.72} Q 6 ${-r * 1.2}, ${r * 1.45} 0 Z`}
          fill={fill}
          stroke={stroke}
          strokeWidth={1.6}
        />
        <polygon points={`4,${r * 0.55} -2,${r * 1.45} -9,${r * 0.6}`} fill={fill} stroke={secStroke} strokeWidth={1.2} />
        <polygon points={`4,${-r * 0.55} -2,${-r * 1.45} -9,${-r * 0.6}`} fill={fill} stroke={secStroke} strokeWidth={1.2} />
      </g>
    );
  }

  if (bodyPlan === 'crustacean') {
    const w = Math.min(20, Math.max(12, somaR * 1.05));
    return (
      <g>
        {[-1, 1].map((side) => (
          <g key={side}>
            <polyline
              points={`10,${side * w * 0.55} 22,${side * w * 1.05} 30,${side * w * 0.52}`}
              fill="none"
              stroke={secStroke}
              strokeWidth={2.0}
              strokeLinecap="round"
            />
            <polyline
              points={`-2,${side * w * 0.65} -8,${side * w * 1.35}`}
              fill="none"
              stroke={secStroke}
              strokeWidth={1.5}
              strokeLinecap="round"
            />
          </g>
        ))}
        <polygon
          points={`22,0 10,${w} -14,${w * 0.85} -24,${w * 0.35} -24,${-w * 0.35} -14,${-w * 0.85} 10,${-w}`}
          fill={fill}
          stroke={stroke}
          strokeWidth={1.8}
        />
      </g>
    );
  }

  if (bodyPlan === 'ciliate') {
    return (
      <g>
        {Array.from({ length: 14 }).map((_, k) => {
          const ang = (k / 14) * Math.PI * 2;
          const x1 = Math.cos(ang) * 22;
          const y1 = Math.sin(ang) * 14;
          const x2 = Math.cos(ang) * 29;
          const y2 = Math.sin(ang) * 20;
          return <line key={k} x1={x1} y1={y1} x2={x2} y2={y2} stroke={secStroke} strokeWidth={1.3} strokeLinecap="round" />;
        })}
        <ellipse cx={0} cy={0} rx={22} ry={14} fill={fill} stroke={stroke} strokeWidth={1.6} />
      </g>
    );
  }

  if (bodyPlan === 'siphonophore') {
    return (
      <g>
        <path d="M 24 0 Q 6 6, -12 -4 T -34 2" fill="none" stroke={secStroke} strokeWidth={2.0} />
        {[18, 5, -9, -22, -32].map((zx, idx) => (
          <ellipse
            key={idx}
            cx={zx}
            cy={idx % 2 === 0 ? 1.5 : -1.5}
            rx={Math.max(4, 10 - idx * 1.2)}
            ry={Math.max(3, 7 - idx * 0.8)}
            fill={fill}
            stroke={idx % 2 === 0 ? stroke : secStroke}
            strokeWidth={1.4}
          />
        ))}
      </g>
    );
  }

  if (bodyPlan === 'trilobite') {
    const wid = Math.min(20, Math.max(12, somaR * 1.1));
    return (
      <g>
        {[-12, -2, 8].map((lx, idx) => (
          <g key={idx}>
            <line x1={lx} y1={-wid * 0.7} x2={lx - 5} y2={-wid * 1.32} stroke={secStroke} strokeWidth={1.5} strokeLinecap="round" />
            <line x1={lx} y1={wid * 0.7} x2={lx - 5} y2={wid * 1.32} stroke={secStroke} strokeWidth={1.5} strokeLinecap="round" />
          </g>
        ))}
        <ellipse cx={-2} cy={0} rx={24} ry={wid} fill={fill} stroke={stroke} strokeWidth={1.7} />
        <ellipse cx={-3} cy={0} rx={19} ry={wid * 0.36} fill="none" stroke={secStroke} strokeWidth={1.4} />
        <path d={`M 8 ${-wid * 0.85} Q 20 0, 8 ${wid * 0.85}`} fill="none" stroke={secStroke} strokeWidth={1.4} />
      </g>
    );
  }

  if (bodyPlan === 'nautilus') {
    const r = Math.min(22, Math.max(14, somaR * 1.2));
    return (
      <g>
        {[-1, -0.5, 0, 0.5, 1].map((t, idx) => (
          <line
            key={idx}
            x1={10}
            y1={t * 8}
            x2={28}
            y2={t * 11}
            stroke={idx % 2 === 0 ? stroke : secStroke}
            strokeWidth={1.5}
            strokeLinecap="round"
          />
        ))}
        <circle cx={-5} cy={0} r={r} fill={fill} stroke={stroke} strokeWidth={1.7} />
        <circle cx={-6} cy={0} r={r * 0.55} fill="none" stroke={secStroke} strokeWidth={1.4} strokeDasharray="3 2" />
      </g>
    );
  }

  if (bodyPlan === 'radiolarian') {
    const rays = Math.max(5, Math.min(8, symmetryOrder));
    return (
      <g>
        {Array.from({ length: rays }).map((_, k) => {
          const ang = (k / rays) * Math.PI * 2;
          return (
            <line
              key={k}
              x1={0}
              y1={0}
              x2={Math.cos(ang) * 32}
              y2={Math.sin(ang) * 32}
              stroke={secStroke}
              strokeWidth={1.5}
              strokeLinecap="round"
            />
          );
        })}
        <circle cx={0} cy={0} r={15} fill={fill} stroke={stroke} strokeWidth={1.6} />
        <circle cx={0} cy={0} r={8} fill="none" stroke={secStroke} strokeWidth={1.3} />
      </g>
    );
  }

  if (bodyPlan === 'leviathan') {
    return (
      <g>
        <polygon points="4,10 -6,28 -12,10" fill={fill} stroke={secStroke} strokeWidth={1.4} />
        <polygon points="4,-10 -6,-28 -12,-10" fill={fill} stroke={secStroke} strokeWidth={1.4} />
        <polygon points="-24,0 -36,-15 -30,0 -36,15" fill={fill} stroke={secStroke} strokeWidth={1.5} />
        <path
          d="M 28 0 Q 8 15, -24 5 L -24 -5 Q 8 -15, 28 0 Z"
          fill={fill}
          stroke={stroke}
          strokeWidth={1.8}
        />
      </g>
    );
  }

  if (bodyPlan === 'rotifer') {
    return (
      <g>
        <path d="M 18 -10 Q 0 -18, -20 -6 L -30 -11 M -20 6 L -30 11" fill="none" stroke={secStroke} strokeWidth={1.6} />
        <ellipse cx={0} cy={0} rx={19} ry={11} fill={fill} stroke={stroke} strokeWidth={1.6} />
        <circle cx={20} cy={-8} r={6} fill="none" stroke={secStroke} strokeWidth={1.4} strokeDasharray="2 2" />
        <circle cx={20} cy={8} r={6} fill="none" stroke={secStroke} strokeWidth={1.4} strokeDasharray="2 2" />
      </g>
    );
  }

  if (bodyPlan === 'salp') {
    return (
      <g>
        <ellipse cx={0} cy={0} rx={24} ry={12} fill={fill} stroke={stroke} strokeWidth={1.6} />
        {[-12, -4, 4, 12].map((bx, i) => (
          <line key={i} x1={bx} y1={-10} x2={bx} y2={10} stroke={secStroke} strokeWidth={1.5} />
        ))}
        <circle cx={5} cy={0} r={4.5} fill="#34d399" />
      </g>
    );
  }

  if (bodyPlan === 'annelid') {
    return (
      <g>
        {[-22, -13, -4, 5, 14, 23].map((xPos, i) => (
          <g key={i}>
            <line x1={xPos} y1={-13} x2={xPos} y2={13} stroke={secStroke} strokeWidth={1.4} strokeLinecap="round" />
            <circle cx={xPos} cy={0} r={8.2 - Math.abs(i - 2.5) * 0.7} fill={fill} stroke={stroke} strokeWidth={1.5} />
          </g>
        ))}
      </g>
    );
  }

  if (bodyPlan === 'crinoid') {
    const rays = Math.max(5, Math.min(8, symmetryOrder || 5));
    return (
      <g>
        {Array.from({ length: rays }).map((_, k) => {
          const ang = (k / rays) * Math.PI * 2;
          return (
            <line
              key={k}
              x1={0}
              y1={0}
              x2={Math.cos(ang) * 32}
              y2={Math.sin(ang) * 32}
              stroke={secStroke}
              strokeWidth={1.8}
              strokeLinecap="round"
            />
          );
        })}
        <circle cx={0} cy={0} r={12} fill={fill} stroke={stroke} strokeWidth={1.6} />
        <circle cx={0} cy={0} r={5.5} fill="none" stroke={secStroke} strokeWidth={1.3} />
      </g>
    );
  }

  if (bodyPlan === 'eurypterid') {
    return (
      <g>
        <ellipse cx={-2} cy={-20} rx={11} ry={4} transform="rotate(-25 -2 -20)" fill={fill} stroke={secStroke} strokeWidth={1.3} />
        <ellipse cx={-2} cy={20} rx={11} ry={4} transform="rotate(25 -2 20)" fill={fill} stroke={secStroke} strokeWidth={1.3} />
        <path
          d="M 22 0 Q 12 16, -4 14 L -24 5 L -38 0 L -24 -5 L -4 -14 Q 12 -16, 22 0 Z"
          fill={fill}
          stroke={stroke}
          strokeWidth={1.7}
        />
      </g>
    );
  }

  if (bodyPlan === 'comb_jelly') {
    return (
      <g>
        <path d="M -8 12 Q -22 22, -36 12" fill="none" stroke={secStroke} strokeWidth={1.4} />
        <path d="M -8 -12 Q -22 -22, -36 -12" fill="none" stroke={secStroke} strokeWidth={1.4} />
        <ellipse cx={0} cy={0} rx={22} ry={15} fill={fill} stroke={stroke} strokeWidth={1.6} />
        <line x1={-12} y1={-6} x2={12} y2={-6} stroke={secStroke} strokeWidth={1.5} strokeDasharray="3 2" />
        <line x1={-12} y1={6} x2={12} y2={6} stroke={secStroke} strokeWidth={1.5} strokeDasharray="3 2" />
      </g>
    );
  }

  // Serpent
  const rx = Math.min(26, Math.max(12, somaR * Math.min(1.8, bodyAspect)));
  const ry = Math.max(6.5, somaR * 0.65);
  return (
    <g>
      <path
        d={`M ${rx} 0 Q 4 ${ry}, -16 ${ry * 0.55} L -32 -3 L -16 ${-ry * 0.55} Q 4 ${-ry}, ${rx} 0 Z`}
        fill={fill}
        stroke={stroke}
        strokeWidth={1.6}
      />
      <line x1={rx * 0.7} y1={0} x2={-24} y2={0} stroke={secStroke} strokeWidth={1.4} strokeDasharray="3 2" />
    </g>
  );
}

export interface MorphologyDiagramProps {
  data: CreatureInspectionData;
  hue: number;
  secHue: number;
  somaR: number;
}

const SEG_SCALE = 22;

export const MorphologyDiagram = memo(function MorphologyDiagram({
  data,
  hue,
  secHue,
  somaR,
}: MorphologyDiagramProps) {
  return (
    <svg
      viewBox="-48 -48 96 96"
      width="96"
      height="96"
      className="border-2 border-black bg-[#050811] shrink-0"
      data-testid="morphology-svg"
      role="img"
      aria-label="Organism morphology diagram"
    >
      {/* Rotate -90 deg so forward nose (angle 0) points upward */}
      <g transform="rotate(-90)">
        {renderMorphologySilhouette(
          data.bodyPlan,
          hue,
          secHue,
          data.genome.symmetryOrder,
          data.genome.limbCount,
          data.genome.bodyAspect,
          somaR,
        )}

        {data.genome.segments.map((seg, idx) => {
          const dist = seg.distance * SEG_SCALE;
          const lx = Math.cos(seg.angleOffset) * dist;
          const ly = Math.sin(seg.angleOffset) * dist;
          const parent = seg.parentIndex >= 0 && seg.parentIndex < idx ? data.genome.segments[seg.parentIndex] : null;
          const px = parent ? Math.cos(parent.angleOffset) * parent.distance * SEG_SCALE : 0;
          const py = parent ? Math.sin(parent.angleOffset) * parent.distance * SEG_SCALE : 0;
          const sr = Math.max(3.0, seg.radius * SEG_SCALE * 0.68);
          const segKey = `${seg.id}-${idx}`;

          return (
            <g key={segKey}>
              <line
                x1={px}
                y1={py}
                x2={lx}
                y2={ly}
                stroke="rgba(148,163,184,0.45)"
                strokeWidth={1.0}
              />
              {seg.type === 'eye_ray' ? (
                <g>
                  <line
                    x1={lx}
                    y1={ly}
                    x2={lx + Math.cos(seg.angleOffset) * 14}
                    y2={ly + Math.sin(seg.angleOffset) * 14}
                    stroke="rgba(56,189,248,0.65)"
                    strokeWidth={1.1}
                    strokeDasharray="2 2"
                  />
                  <circle cx={lx} cy={ly} r={sr * 0.72} fill="#f8fafc" />
                  <circle cx={lx + 1} cy={ly} r={sr * 0.34} fill="#0ea5e9" />
                </g>
              ) : seg.type === 'thruster' ? (
                <polygon
                  points={`${lx - sr},${ly} ${lx + sr * 0.6},${ly - sr * 0.65} ${lx + sr * 0.6},${ly + sr * 0.65}`}
                  fill={`hsla(${hue}, 82%, 62%, 0.9)`}
                />
              ) : seg.type === 'carnivore_mouth' ? (
                <polygon
                  points={`${lx + sr * 1.15},${ly} ${lx - sr * 0.45},${ly - sr * 0.7} ${lx - sr * 0.45},${ly + sr * 0.7}`}
                  fill="#fb7185"
                />
              ) : seg.type === 'herbivore_mouth' ? (
                <circle cx={lx} cy={ly} r={sr * 0.82} fill="#34d399" />
              ) : seg.type === 'olfactory' ? (
                <line x1={0} y1={0} x2={lx} y2={ly} stroke="#fde047" strokeWidth={1.6} />
              ) : seg.type === 'pheromone_gland' ? (
                <circle cx={lx} cy={ly} r={sr * 0.78} fill="#c084fc" />
              ) : seg.type === 'fin_wing' ? (
                <polygon
                  points={`${lx},${ly} ${lx - sr * 1.1},${ly - sr} ${lx - sr * 1.1},${ly + sr}`}
                  fill={`hsla(${secHue}, 86%, 64%, 0.85)`}
                />
              ) : seg.type === 'limb_leg' ? (
                <polyline
                  points={`${px},${py} ${(px + lx) * 0.5},${(py + ly) * 0.5 + sr * 0.7} ${lx},${ly}`}
                  fill="none"
                  stroke="#fbbf24"
                  strokeWidth={1.8}
                />
              ) : seg.type === 'tentacle_cilia' ? (
                <path
                  d={`M ${px} ${py} Q ${(px + lx) * 0.5} ${(py + ly) * 0.5 - 5}, ${lx} ${ly}`}
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth={1.6}
                />
              ) : seg.type === 'fat_vacuole' ? (
                <circle
                  cx={lx}
                  cy={ly}
                  r={sr * 0.85}
                  fill="rgba(250, 204, 21, 0.78)"
                  stroke="#fef08a"
                  strokeWidth={1.2}
                />
              ) : seg.type === 'toxin_gland' ? (
                <polygon
                  points={`${lx},${ly - sr * 0.85} ${lx + sr * 0.85},${ly} ${lx},${ly + sr * 0.85} ${lx - sr * 0.85},${ly}`}
                  fill="#f43f5e"
                  stroke="#fecdd3"
                  strokeWidth={1.1}
                />
              ) : seg.type === 'digestive_sac' ? (
                <g>
                  <circle cx={lx - sr * 0.28} cy={ly} r={sr * 0.56} fill="#84cc16" stroke="#ecfccb" strokeWidth={1.0} />
                  <circle cx={lx + sr * 0.28} cy={ly} r={sr * 0.52} fill="#65a30d" stroke="#ecfccb" strokeWidth={1.0} />
                </g>
              ) : seg.type === 'venom_fang' ? (
                <polygon
                  points={`${lx + sr * 1.15},${ly} ${lx - sr * 0.5},${ly - sr * 0.55} ${lx - sr * 0.3},${ly + sr * 0.55}`}
                  fill="#FF2E93"
                  stroke="#fecdd3"
                  strokeWidth={1.1}
                />
              ) : seg.type === 'filter_fan' ? (
                <path
                  d={`M ${lx - sr * 0.5} ${ly} Q ${lx + sr * 0.4} ${ly - sr * 0.9}, ${lx + sr} ${ly - sr * 0.5} M ${lx - sr * 0.5} ${ly} Q ${lx + sr * 0.4} ${ly + sr * 0.9}, ${lx + sr} ${ly + sr * 0.5}`}
                  fill="none"
                  stroke="#2dd4bf"
                  strokeWidth={1.6}
                />
              ) : seg.type === 'photo_lobe' ? (
                <ellipse
                  cx={lx}
                  cy={ly}
                  rx={sr * 0.92}
                  ry={sr * 0.58}
                  fill="#10b981"
                  stroke="#d1fae5"
                  strokeWidth={1.1}
                />
              ) : seg.type === 'biolum_lure' ? (
                <circle
                  cx={lx}
                  cy={ly}
                  r={sr * 0.85}
                  fill="#22d3ee"
                  stroke="#cffafe"
                  strokeWidth={1.3}
                />
              ) : seg.type === 'chitin_plate' ? (
                <rect
                  x={lx - sr * 0.85}
                  y={ly - sr * 0.65}
                  width={sr * 1.7}
                  height={sr * 1.3}
                  fill="#d97706"
                  stroke="#fef3c7"
                  strokeWidth={1.2}
                />
              ) : seg.type === 'electro_organ' ? (
                <polyline
                  points={`${lx - sr * 0.7},${ly - sr * 0.5} ${lx},${ly + sr * 0.35} ${lx + sr * 0.25},${ly - sr * 0.3} ${lx + sr * 0.85},${ly + sr * 0.55}`}
                  fill="none"
                  stroke="#fde047"
                  strokeWidth={1.8}
                />
              ) : seg.type === 'anchor_sucker' ? (
                <circle
                  cx={lx}
                  cy={ly}
                  r={sr * 0.82}
                  fill="#6366f1"
                  stroke="#e0e7ff"
                  strokeWidth={1.4}
                />
              ) : (
                <circle
                  cx={lx}
                  cy={ly}
                  r={sr * 0.78}
                  fill="none"
                  stroke="#e2e8f0"
                  strokeWidth={1.6}
                />
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
});
