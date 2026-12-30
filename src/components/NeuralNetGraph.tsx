import { memo, useMemo, useState } from 'react';
import { SHORT_MOTOR_NAMES, SHORT_SENSOR_NAMES } from '../core/neuralLabels.ts';
import {
  FIRST_MOTOR_ID,
  MAX_HIDDEN_TIER1,
  MAX_HIDDEN_TIER2,
  MOTOR_COUNT,
  SENSOR_COUNT,
  resolveHiddenLayer,
} from '../engine/NeuralNet.ts';
import type { ActivationKind, InspectedNeuron, SynapseGene } from '../engine/types.ts';

export interface NeuralNetGraphProps {
  neurons: readonly InspectedNeuron[];
  synapses: readonly SynapseGene[];
  compactHeight?: boolean;
}

const SVG_W = 356;
const HEADER_H = 20;

interface StaticNeuronMeta {
  id: number;
  kind: InspectedNeuron['kind'];
  layer: 1 | 2;
  activation: ActivationKind;
  responseRate: number;
}

interface ParsedEnabledSynapse {
  innovationId: number;
  fromNode: number;
  toNode: number;
  weight: number;
  recurrent: boolean;
}

const ACTIVATION_TAG: Record<ActivationKind, string> = {
  tanh: 'T',
  sigmoid: 'S',
  relu: 'R',
  sin: '~',
  abs: 'A',
  gauss: 'G',
};

function nodeFillColor(value: number): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  const mag = Math.min(1, Math.abs(safeVal));
  if (safeVal >= 0.05) {
    return mag > 0.5 ? '#FFE600' : '#FFF6B3';
  }
  if (safeVal <= -0.05) {
    return mag > 0.5 ? '#FF2E93' : '#FFFFFF';
  }
  return '#FFFFFF';
}

function nodeStrokeColor(value: number): string {
  const safeVal = Number.isFinite(value) ? value : 0;
  if (safeVal <= -0.05 && Math.abs(safeVal) <= 0.5) {
    return '#FF2E93';
  }
  return '#000000';
}

function distributeY(idx: number, total: number, topY: number, bottomY: number): number {
  if (total <= 1) return (topY + bottomY) * 0.5;
  return topY + (idx * (bottomY - topY)) / (total - 1);
}

export const NeuralNetGraph = memo(function NeuralNetGraph({
  neurons,
  synapses,
  compactHeight = true,
}: NeuralNetGraphProps) {
  const [viewMode, setViewMode] = useState<'active' | 'all'>('active');
  const [hoveredNodeId, setHoveredNodeId] = useState<number | null>(null);
  const [pinnedNodeId, setPinnedNodeId] = useState<number | null>(null);

  const focusNodeId = pinnedNodeId ?? hoveredNodeId;

  let topologySig = '';
  for (let i = 0; i < neurons.length; i++) {
    const n = neurons[i];
    const layer = n.kind === 'hidden' ? resolveHiddenLayer(n) : 1;
    topologySig += `${n.id}:${n.kind}:${layer}:${n.activation}:${n.responseRate.toFixed(2)};`;
  }

  let synapseSig = '';
  for (let i = 0; i < synapses.length; i++) {
    const s = synapses[i];
    if (!s.enabled) continue;
    const w = Number.isFinite(s.weight) ? s.weight : 0;
    synapseSig += `${s.innovationId},${s.fromNode},${s.toNode},${w},${s.recurrent ? 1 : 0};`;
  }

  const { allSensors, t1Nodes, t2Nodes, motorNodes, allNodeMeta } = useMemo(() => {
    const sNodes: StaticNeuronMeta[] = [];
    const t1: StaticNeuronMeta[] = [];
    const t2: StaticNeuronMeta[] = [];
    const mNodes: StaticNeuronMeta[] = [];
    const metaMap = new Map<number, StaticNeuronMeta>();

    if (topologySig.length > 0) {
      const parts = topologySig.split(';');
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (!part) continue;
        const [idStr, kindRaw, layerStr, actRaw, rateStr] = part.split(':');
        const id = Number(idStr);
        const kind = kindRaw as InspectedNeuron['kind'];
        const layer: 1 | 2 = layerStr === '2' ? 2 : 1;
        const meta: StaticNeuronMeta = {
          id,
          kind,
          layer,
          activation: (actRaw as ActivationKind) || 'tanh',
          responseRate: Number(rateStr) || 1.0,
        };
        metaMap.set(id, meta);
        if (kind === 'sensor') sNodes.push(meta);
        else if (kind === 'hidden') {
          if (layer === 2) t2.push(meta);
          else t1.push(meta);
        } else if (kind === 'motor') mNodes.push(meta);
      }
    }

    sNodes.sort((a, b) => a.id - b.id);
    t1.sort((a, b) => a.id - b.id);
    t2.sort((a, b) => a.id - b.id);
    mNodes.sort((a, b) => a.id - b.id);

    return {
      allSensors: sNodes,
      t1Nodes: t1,
      t2Nodes: t2,
      motorNodes: mNodes,
      allNodeMeta: metaMap,
    };
  }, [topologySig]);

  const enabledSynapses = useMemo(() => {
    const out: ParsedEnabledSynapse[] = [];
    if (synapseSig.length === 0) return out;
    const parts = synapseSig.split(';');
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!part) continue;
      const [innStr, fromStr, toStr, wStr, recStr] = part.split(',');
      out.push({
        innovationId: Number(innStr),
        fromNode: Number(fromStr),
        toNode: Number(toStr),
        weight: Number(wStr),
        recurrent: recStr === '1',
      });
    }
    return out;
  }, [synapseSig]);

  const neuronMap = useMemo(() => {
    const nMap = new Map<number, InspectedNeuron>();
    for (let i = 0; i < neurons.length; i++) {
      nMap.set(neurons[i].id, neurons[i]);
    }
    return nMap;
  }, [neurons]);

  const connectedNodeIds = useMemo(() => {
    const set = new Set<number>();
    for (let i = 0; i < enabledSynapses.length; i++) {
      set.add(enabledSynapses[i].fromNode);
      set.add(enabledSynapses[i].toNode);
    }
    return set;
  }, [enabledSynapses]);

  const displayedSensors = useMemo(() => {
    if (viewMode === 'all') return allSensors;
    const chosen = new Set<number>();
    for (let i = 0; i < allSensors.length; i++) {
      const s = allSensors[i];
      const val = neuronMap.get(s.id)?.value ?? 0;
      if (connectedNodeIds.has(s.id) || Math.abs(val) > 0.25) {
        chosen.add(s.id);
      }
    }
    if (chosen.size < 6) {
      const ranked = [...allSensors].sort((a, b) => {
        const va = Math.abs(neuronMap.get(a.id)?.value ?? 0);
        const vb = Math.abs(neuronMap.get(b.id)?.value ?? 0);
        return Math.abs(vb - va) > 1e-6 ? vb - va : a.id - b.id;
      });
      for (let i = 0; i < ranked.length && chosen.size < 6; i++) {
        chosen.add(ranked[i].id);
      }
    }
    return allSensors.filter((s) => chosen.has(s.id));
  }, [allSensors, connectedNodeIds, neuronMap, viewMode]);

  const svgHeight =
    viewMode === 'all'
      ? 560
      : compactHeight
        ? Math.max(256, Math.min(312, 74 + Math.max(displayedSensors.length, t1Nodes.length, t2Nodes.length, motorNodes.length) * 19))
        : 360;

  const posMap = useMemo(() => {
    const pMap = new Map<number, { x: number; y: number }>();
    const topY = HEADER_H + 14;
    const bottomY = svgHeight - 14;

    for (let i = 0; i < displayedSensors.length; i++) {
      pMap.set(displayedSensors[i].id, {
        x: 92,
        y: distributeY(i, displayedSensors.length, topY, bottomY),
      });
    }

    const placeTier = (nodes: readonly StaticNeuronMeta[], centerX: number) => {
      const twoCol = nodes.length > 8;
      const colRows = twoCol ? Math.ceil(nodes.length / 2) : nodes.length;
      for (let i = 0; i < nodes.length; i++) {
        const col = twoCol ? i % 2 : 0;
        const row = twoCol ? Math.floor(i / 2) : i;
        const x = twoCol ? (col === 0 ? centerX - 11 : centerX + 11) : centerX;
        const y = distributeY(row, colRows, topY + 6, bottomY - 6);
        pMap.set(nodes[i].id, { x, y });
      }
    };

    placeTier(t1Nodes, 148);
    placeTier(t2Nodes, 204);

    for (let i = 0; i < motorNodes.length; i++) {
      pMap.set(motorNodes[i].id, {
        x: 240,
        y: distributeY(i, motorNodes.length, topY + 10, bottomY - 10),
      });
    }

    return pMap;
  }, [displayedSensors, motorNodes, svgHeight, t1Nodes, t2Nodes]);

  if (neurons.length === 0) {
    return (
      <div className="space-y-1.5">
        <div
          className="border-2 border-black bg-[#FFF6B3] p-4 text-[11px] font-bold text-black text-center"
          data-testid="neural-net-graph"
        >
          No neural genome data available.
        </div>
      </div>
    );
  }

  const focusInfo = (() => {
    if (focusNodeId === null) return null;
    const meta = allNodeMeta.get(focusNodeId);
    const live = neuronMap.get(focusNodeId);
    if (!meta || !live) return null;
    let inCount = 0;
    let outCount = 0;
    for (let i = 0; i < enabledSynapses.length; i++) {
      if (enabledSynapses[i].toNode === focusNodeId) inCount++;
      if (enabledSynapses[i].fromNode === focusNodeId) outCount++;
    }
    const label =
      meta.kind === 'sensor'
        ? SHORT_SENSOR_NAMES[meta.id] ?? `S${meta.id}`
        : meta.kind === 'motor'
          ? SHORT_MOTOR_NAMES[meta.id - FIRST_MOTOR_ID] ?? `M${meta.id - FIRST_MOTOR_ID}`
          : `T${meta.layer} #${meta.id}`;
    const tierTag =
      meta.kind === 'sensor' ? 'IN' : meta.kind === 'motor' ? 'OUT' : `T${meta.layer}`;
    const memStr = meta.kind === 'hidden' && live.responseRate < 0.85 ? ` · Mem ${live.responseRate.toFixed(2)}` : '';
    const actStr = meta.kind !== 'sensor' ? ` · ${meta.activation}` : '';
    return `${tierTag} ${label}${actStr}${memStr} · val ${live.value >= 0 ? '+' : ''}${live.value.toFixed(2)} · ${inCount} in / ${outCount} out`;
  })();

  const connectedToFocus = new Set<number>();
  if (focusNodeId !== null) {
    connectedToFocus.add(focusNodeId);
    for (let i = 0; i < enabledSynapses.length; i++) {
      const s = enabledSynapses[i];
      if (s.fromNode === focusNodeId) connectedToFocus.add(s.toNode);
      if (s.toNode === focusNodeId) connectedToFocus.add(s.fromNode);
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-[10px] font-bold">
        <span className="uppercase tracking-wide text-black">
          IN → T1 ({t1Nodes.length}/{MAX_HIDDEN_TIER1}) → T2 ({t2Nodes.length}/{MAX_HIDDEN_TIER2}) → OUT
        </span>
        <button
          type="button"
          onClick={() => setViewMode((m) => (m === 'active' ? 'all' : 'active'))}
          data-testid="btn-neural-view-mode"
          className={`brutal-btn-sm bg-dark-focus px-1.5 py-0.5 text-[10px] font-bold ${
            viewMode === 'all' ? 'bg-[#FFE600] text-black' : 'bg-white text-black'
          }`}
          title="Toggle between active/connected sensors and all 32 sensory inputs"
        >
          {viewMode === 'active' ? `ACTIVE (${displayedSensors.length})` : `ALL ${SENSOR_COUNT}`}
        </button>
      </div>

      <svg
        viewBox={`0 0 ${SVG_W} ${svgHeight}`}
        className="w-full h-auto border-2 border-black bg-white block select-none"
        data-testid="neural-net-graph"
        role="img"
        aria-label="Live 32x16x16x8 neural network activation graph"
        onClick={() => setPinnedNodeId(null)}
      >
        {/* Column Header Bar */}
        <rect x={0} y={0} width={SVG_W} height={HEADER_H} fill="#FFF6B3" />
        <line x1={0} y1={HEADER_H} x2={SVG_W} y2={HEADER_H} stroke="#000000" strokeWidth={1.5} />
        <line x1={118} y1={0} x2={118} y2={svgHeight} stroke="rgba(0,0,0,0.14)" strokeWidth={1} strokeDasharray="3 3" />
        <line x1={176} y1={0} x2={176} y2={svgHeight} stroke="rgba(0,0,0,0.14)" strokeWidth={1} strokeDasharray="3 3" />
        <line x1={232} y1={0} x2={232} y2={svgHeight} stroke="rgba(0,0,0,0.14)" strokeWidth={1} strokeDasharray="3 3" />

        <text x={58} y={14} textAnchor="middle" fontSize="10.5" fontWeight="bold" fill="#000000" fontFamily="var(--font-mono)">
          IN ({displayedSensors.length}/{SENSOR_COUNT})
        </text>
        <text x={147} y={14} textAnchor="middle" fontSize="10.5" fontWeight="bold" fill="#000000" fontFamily="var(--font-mono)">
          T1 ({t1Nodes.length})
        </text>
        <text x={204} y={14} textAnchor="middle" fontSize="10.5" fontWeight="bold" fill="#000000" fontFamily="var(--font-mono)">
          T2 ({t2Nodes.length})
        </text>
        <text x={294} y={14} textAnchor="middle" fontSize="10.5" fontWeight="bold" fill="#000000" fontFamily="var(--font-mono)">
          OUT ({MOTOR_COUNT})
        </text>

        {/* Empty Tier Placeholders */}
        {t1Nodes.length === 0 && (
          <g>
            <rect
              x={132}
              y={svgHeight * 0.5 - 18}
              width={32}
              height={36}
              fill="#FFF6B3"
              stroke="#000000"
              strokeWidth={1.2}
              strokeDasharray="3 2"
            />
            <text x={148} y={svgHeight * 0.5 + 4} textAnchor="middle" fontSize="11" fontWeight="bold" fill="#000000" fontFamily="var(--font-mono)">
              0
            </text>
          </g>
        )}
        {t2Nodes.length === 0 && (
          <g>
            <rect
              x={188}
              y={svgHeight * 0.5 - 18}
              width={32}
              height={36}
              fill="#FFF6B3"
              stroke="#000000"
              strokeWidth={1.2}
              strokeDasharray="3 2"
            />
            <text x={204} y={svgHeight * 0.5 + 4} textAnchor="middle" fontSize="11" fontWeight="bold" fill="#000000" fontFamily="var(--font-mono)">
              0
            </text>
          </g>
        )}

        {/* Synapses */}
        {enabledSynapses.map((s, idx) => {
          const p1 = posMap.get(s.fromNode);
          const p2 = posMap.get(s.toNode);
          if (!p1 || !p2) return null;

          const synKey = `${s.innovationId}-${s.fromNode}-${s.toNode}-${idx}`;
          const src = neuronMap.get(s.fromNode);
          const srcVal = src && Number.isFinite(src.value) ? src.value : 0;
          const weightVal = Number.isFinite(s.weight) ? s.weight : 0;
          const signal = src ? Math.abs(srcVal * weightVal) : 0.2;
          const isFocusEdge =
            focusNodeId !== null && (s.fromNode === focusNodeId || s.toNode === focusNodeId);
          const baseOpacity = Math.min(0.95, 0.28 + signal * 0.52);
          const opacity = focusNodeId === null ? baseOpacity : isFocusEdge ? 0.96 : 0.10;
          const strokeWidth = Math.min(2.8, (isFocusEdge ? 1.25 : 0.85) + Math.abs(weightVal) * 0.40);
          const color = weightVal >= 0 ? '#000000' : weightVal < -1.0 ? '#FF2E93' : '#B8005C';

          if (s.fromNode === s.toNode) {
            return (
              <rect
                key={synKey}
                x={p1.x - 6}
                y={p1.y - 14}
                width={12}
                height={12}
                fill="none"
                stroke={color}
                strokeOpacity={opacity}
                strokeWidth={strokeWidth}
                strokeDasharray="2 2"
              />
            );
          }

          const midX = (p1.x + p2.x) * 0.5;
          const bend = s.recurrent ? -16 : 0;
          const pathD = `M ${p1.x} ${p1.y} C ${midX} ${p1.y + bend}, ${midX} ${p2.y + bend}, ${p2.x} ${p2.y}`;

          return (
            <path
              key={synKey}
              d={pathD}
              fill="none"
              stroke={color}
              strokeOpacity={opacity}
              strokeWidth={strokeWidth}
              strokeDasharray={s.recurrent ? '3 2' : undefined}
            />
          );
        })}

        {/* Sensor nodes */}
        {displayedSensors.map((meta) => {
          const n = neuronMap.get(meta.id);
          const p = posMap.get(meta.id)!;
          const safeVal = n && Number.isFinite(n.value) ? n.value : 0;
          const active = Math.abs(safeVal) > 0.2;
          const isWired = connectedNodeIds.has(meta.id);
          const dimmed = focusNodeId !== null && !connectedToFocus.has(meta.id);
          const sz = viewMode === 'all' ? (active ? 8 : 7) : active ? 9 : 8;
          const sensorName = SHORT_SENSOR_NAMES[meta.id] ?? `S${meta.id}`;
          return (
            <g
              key={meta.id}
              role="button"
              tabIndex={0}
              aria-label={`Sensor ${sensorName} value ${safeVal.toFixed(2)}`}
              aria-pressed={pinnedNodeId === meta.id}
              opacity={dimmed ? 0.35 : isWired || active ? 1 : 0.72}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHoveredNodeId(meta.id)}
              onMouseLeave={() => setHoveredNodeId((curr) => (curr === meta.id ? null : curr))}
              onFocus={() => setHoveredNodeId(meta.id)}
              onBlur={() => setHoveredNodeId((curr) => (curr === meta.id ? null : curr))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  setPinnedNodeId((curr) => (curr === meta.id ? null : meta.id));
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                setPinnedNodeId((curr) => (curr === meta.id ? null : meta.id));
              }}
            >
              <text
                x={p.x - 8}
                y={p.y + 3.5}
                textAnchor="end"
                fontSize="10.5"
                fontWeight={active || focusNodeId === meta.id ? 'bold' : 'normal'}
                fill="#000000"
                fontFamily="var(--font-mono)"
              >
                {sensorName}
              </text>
              <rect
                x={p.x - sz * 0.5}
                y={p.y - sz * 0.5}
                width={sz}
                height={sz}
                fill={nodeFillColor(safeVal)}
                stroke={focusNodeId === meta.id ? '#FF2E93' : nodeStrokeColor(safeVal)}
                strokeWidth={focusNodeId === meta.id ? 2.2 : safeVal <= -0.05 && Math.abs(safeVal) <= 0.5 ? 1.8 : active ? 1.7 : 1.1}
              />
            </g>
          );
        })}

        {/* Hidden Tier 1 & Tier 2 nodes */}
        {[...t1Nodes, ...t2Nodes].map((meta) => {
          const n = neuronMap.get(meta.id);
          const p = posMap.get(meta.id)!;
          const safeVal = n && Number.isFinite(n.value) ? n.value : 0;
          const active = Math.abs(safeVal) > 0.2;
          const isMemory = (n?.responseRate ?? 1) < 0.85;
          const actCode = ACTIVATION_TAG[n?.activation ?? 'tanh'] ?? 'T';
          const dimmed = focusNodeId !== null && !connectedToFocus.has(meta.id);
          return (
            <g
              key={meta.id}
              role="button"
              tabIndex={0}
              aria-label={`Hidden T${meta.layer} neuron #${meta.id} ${n?.activation ?? 'tanh'} value ${safeVal.toFixed(2)}`}
              aria-pressed={pinnedNodeId === meta.id}
              opacity={dimmed ? 0.35 : 1}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHoveredNodeId(meta.id)}
              onMouseLeave={() => setHoveredNodeId((curr) => (curr === meta.id ? null : curr))}
              onFocus={() => setHoveredNodeId(meta.id)}
              onBlur={() => setHoveredNodeId((curr) => (curr === meta.id ? null : curr))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  setPinnedNodeId((curr) => (curr === meta.id ? null : meta.id));
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                setPinnedNodeId((curr) => (curr === meta.id ? null : meta.id));
              }}
            >
              {isMemory && (
                <rect
                  x={p.x - 10.5}
                  y={p.y - 10.5}
                  width={21}
                  height={21}
                  fill="none"
                  stroke="#000000"
                  strokeWidth={1.1}
                  strokeDasharray="2 1.5"
                />
              )}
              <rect
                x={p.x - 8}
                y={p.y - 8}
                width={16}
                height={16}
                fill={nodeFillColor(safeVal)}
                stroke={focusNodeId === meta.id ? '#FF2E93' : nodeStrokeColor(safeVal)}
                strokeWidth={focusNodeId === meta.id ? 2.2 : safeVal <= -0.05 && Math.abs(safeVal) <= 0.5 ? 1.8 : active ? 2 : 1.3}
              />
              <text
                x={p.x}
                y={p.y + 3.5}
                textAnchor="middle"
                fontSize="10.5"
                fontWeight="bold"
                fill="#000000"
                fontFamily="var(--font-mono)"
              >
                {actCode}
              </text>
            </g>
          );
        })}

        {/* Motor nodes + unidirectional/bidirectional gauges */}
        {motorNodes.map((meta) => {
          const mIdx = meta.id - FIRST_MOTOR_ID;
          const n = neuronMap.get(meta.id);
          const p = posMap.get(meta.id)!;
          const safeVal = n && Number.isFinite(n.value) ? n.value : 0;
          const active = Math.abs(safeVal) > 0.25;
          const isSigned = meta.activation === 'tanh';
          const dimmed = focusNodeId !== null && !connectedToFocus.has(meta.id);
          const motorName = SHORT_MOTOR_NAMES[mIdx] ?? `M${mIdx}`;
          const gx = 306;
          const gw = 42;
          const midG = gx + gw * 0.5;
          const barX = isSigned
            ? safeVal >= 0
              ? midG
              : midG - Math.min(gw * 0.5, Math.abs(safeVal) * gw * 0.5)
            : gx;
          const barW = isSigned
            ? Math.min(gw * 0.5, Math.abs(safeVal) * gw * 0.5)
            : Math.min(gw, Math.max(0, safeVal) * gw);

          return (
            <g
              key={meta.id}
              role="button"
              tabIndex={0}
              aria-label={`Motor ${motorName} value ${safeVal.toFixed(2)}`}
              aria-pressed={pinnedNodeId === meta.id}
              opacity={dimmed ? 0.35 : 1}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => setHoveredNodeId(meta.id)}
              onMouseLeave={() => setHoveredNodeId((curr) => (curr === meta.id ? null : curr))}
              onFocus={() => setHoveredNodeId(meta.id)}
              onBlur={() => setHoveredNodeId((curr) => (curr === meta.id ? null : curr))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  setPinnedNodeId((curr) => (curr === meta.id ? null : meta.id));
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                setPinnedNodeId((curr) => (curr === meta.id ? null : meta.id));
              }}
            >
              <rect
                x={p.x - 5.5}
                y={p.y - 5.5}
                width={11}
                height={11}
                fill={nodeFillColor(safeVal)}
                stroke={focusNodeId === meta.id ? '#FF2E93' : nodeStrokeColor(safeVal)}
                strokeWidth={focusNodeId === meta.id ? 2.2 : safeVal <= -0.05 && Math.abs(safeVal) <= 0.5 ? 1.8 : active ? 2 : 1.4}
              />
              <text
                x={p.x + 8}
                y={p.y + 3.5}
                textAnchor="start"
                fontSize="10.5"
                fontWeight={active || focusNodeId === meta.id ? 'bold' : 'normal'}
                fill="#000000"
                fontFamily="var(--font-mono)"
              >
                {motorName}
              </text>
              <rect
                x={gx}
                y={p.y - 4}
                width={gw}
                height={8}
                fill="#FFF6B3"
                stroke="#000000"
                strokeWidth={1}
              />
              {barW > 0.3 && (
                <rect
                  x={barX}
                  y={p.y - 4}
                  width={barW}
                  height={8}
                  fill={safeVal >= 0 ? '#FFE600' : '#FF2E93'}
                />
              )}
              {isSigned && (
                <line x1={midG} y1={p.y - 4} x2={midG} y2={p.y + 4} stroke="#000000" strokeWidth={1} />
              )}
            </g>
          );
        })}
      </svg>

      <div className="border-2 border-black bg-[#FFF6B3] px-2 py-1 text-[10px] font-bold truncate tabular-nums">
        {focusInfo ?? 'Hover or click any neuron to trace its circuit'}
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-bold" data-testid="neural-legend">
        <span className="inline-flex items-center gap-1">
          <span className="w-3.5 border-t-2 border-black inline-block" />
          + Weight
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-3.5 border-t-2 border-[#FF2E93] inline-block" />
          - Weight
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-3.5 border-t-2 border-dashed border-black inline-block" />
          Recurrent
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 border border-black inline-block bg-[#FFE600]" />
          Active
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 border border-dashed border-black inline-block bg-white" />
          Mem
        </span>
      </div>
    </div>
  );
});
