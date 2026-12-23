import { clamp } from './mathUtils.ts';
import type { SeededRNG } from './prng.ts';
import type {
  ActivationKind,
  BodyPlan,
  DietKind,
  NeuralNetGene,
  NeuronGene,
  NodeKind,
  SynapseGene,
} from './types.ts';

export const SENSOR_COUNT = 32;
export const MOTOR_COUNT = 8;
export const FIRST_MOTOR_ID = SENSOR_COUNT;
export const FIRST_HIDDEN_ID = SENSOR_COUNT + MOTOR_COUNT;
export const MAX_HIDDEN_TIER1 = 16;
export const MAX_HIDDEN_TIER2 = 16;
export const MAX_HIDDEN_NEURONS = MAX_HIDDEN_TIER1 + MAX_HIDDEN_TIER2;
export const MAX_SYNAPSES = 160;
export const MAX_SNAPSHOT_NEURONS = 104;
export const MAX_SNAPSHOT_SYNAPSES = 384;

export const SENSOR_LABELS: readonly string[] = [
  'Local nutrient',
  'Nutrient scent (forward)',
  'Nutrient scent (lateral)',
  'Eye ray: food (nearest)',
  'Eye ray: food angle',
  'Prey / target (nearest)',
  'Prey / target angle',
  'Pheromone scent (lateral)',
  'Hazard / heat level',
  'Energy ratio',
  'Current speed',
  'Internal oscillator',
  'Swarm signal',
  'Eye ray: obstacle (nearest)',
  'Threat (nearest)',
  'Threat angle',
  'Obstacle angle',
  'Hazard scent (lateral)',
  'Local crowd pressure',
  'Habitat affinity',
  'Migration / competition stress',
  'Frontier steer angle',
  'Fear / predation risk',
  'Season / scarcity cue',
  'Circadian daylight',
  'Gut satiety',
  'Pathogen / infection risk',
  'Flow / disturbance stress',
  'Local carcass / carrion',
  'Flora defense / toxicity',
  'Kin / ally proximity',
  'Kin / ally angle',
];

export const MOTOR_LABELS: readonly string[] = [
  'Thrust',
  'Steer',
  'Eat / Bite',
  'Emit pheromone',
  'Reproduce',
  'Broadcast signal',
  'Burst / Stalk',
  'Bio-Pulse / Torpor',
];

export interface InnovationCounter {
  nextId(): number;
  edgeInnovation?(fromNode: number, toNode: number): number;
}

export interface CompiledNeuralNet {
  nodeCount: number;
  nodeIds: Uint16Array;
  idToIndex: Map<number, number>;
  activations: Float32Array;
  prevActivations: Float32Array;
  biases: Float32Array;
  responseRates: Float32Array;
  activationKinds: Uint8Array;
  evalOrder: Uint16Array;
  inStart: Uint16Array;
  inEnd: Uint16Array;
  inFrom: Uint16Array;
  inWeight: Float32Array;
  inRecurrent: Uint8Array;
  neuralDepth: number;
}

const ACTIVATION_CODE: Record<ActivationKind, number> = {
  tanh: 0,
  sigmoid: 1,
  relu: 2,
  sin: 3,
  abs: 4,
  gauss: 5,
};

const HIDDEN_ACTIVATIONS: readonly ActivationKind[] = [
  'tanh',
  'sigmoid',
  'relu',
  'sin',
  'abs',
  'gauss',
];

export function canonicalEdgeInnovation(fromNode: number, toNode: number): number {
  const f = Math.max(0, Math.floor(fromNode)) & 0xfff;
  const t = Math.max(0, Math.floor(toNode)) & 0xfff;
  return f * 4096 + t + 1;
}

function resolveEdgeInnovation(
  tracker: InnovationCounter,
  fromNode: number,
  toNode: number,
): number {
  return tracker.edgeInnovation
    ? tracker.edgeInnovation(fromNode, toNode)
    : canonicalEdgeInnovation(fromNode, toNode);
}

export function resolveHiddenLayer(n: Pick<NeuronGene, 'kind' | 'layer'>): 1 | 2 {
  return n.layer === 2 ? 2 : 1;
}

export function computeNeuralMaturityAndReflex(
  generation: number,
  hiddenCount: number,
  neuralDepth: number,
): { neuralMaturity: number; reflexScale: number } {
  const neuralMaturity = clamp(
    (generation - 1) / 28 + hiddenCount * 0.045 + Math.max(0, neuralDepth - 2) * 0.12,
    0,
    1,
  );
  return {
    neuralMaturity,
    reflexScale: 0.62 - 0.44 * neuralMaturity,
  };
}

export interface NeuralUpkeepBreakdown {
  neuralUpkeep: number;
  tier1Count: number;
  tier2Count: number;
  enabledSynapses: number;
  recurrentSynapses: number;
  memoryNeurons: number;
}

/**
 * Computes biological brain maintenance upkeep from Tier-1/Tier-2 hidden counts,
 * active synapses, recurrent loops, and leaky working-memory neurons.
 */
export function computeNeuralUpkeep(neuralSpec?: NeuralNetGene | null): NeuralUpkeepBreakdown {
  let tier1Count = 0;
  let tier2Count = 0;
  let memoryNeurons = 0;
  const neurons = neuralSpec?.neurons ?? [];
  for (let i = 0; i < neurons.length; i++) {
    const n = neurons[i];
    if (n.kind !== 'hidden') continue;
    if (resolveHiddenLayer(n) === 2) tier2Count++;
    else tier1Count++;
    if ((n.responseRate ?? 1.0) < 0.85) memoryNeurons++;
  }
  let enabledSynapses = 0;
  let recurrentSynapses = 0;
  const synapses = neuralSpec?.synapses ?? [];
  for (let i = 0; i < synapses.length; i++) {
    const s = synapses[i];
    if (!s.enabled) continue;
    enabledSynapses++;
    if (s.recurrent) recurrentSynapses++;
  }
  const hiddenCount = tier1Count + tier2Count;
  const synExcess = Math.max(0, enabledSynapses - 6);
  const synapseCost =
    synExcess * 0.00028 + Math.pow(Math.max(0, enabledSynapses - 32), 1.35) * 0.00020;
  const hiddenLinear = tier1Count * 0.0011 + tier2Count * 0.0016;
  const hiddenSuperLinear = Math.pow(Math.max(0, hiddenCount - 6), 1.45) * 0.00072;
  const recurrentMemoryCost = recurrentSynapses * 0.00028 + memoryNeurons * 0.00045;
  const neuralUpkeep = synapseCost + hiddenLinear + hiddenSuperLinear + recurrentMemoryCost;
  return {
    neuralUpkeep,
    tier1Count,
    tier2Count,
    enabledSynapses,
    recurrentSynapses,
    memoryNeurons,
  };
}

function isRecurrentConnection(
  fromKind: NodeKind,
  fromId: number,
  fromLayer: 1 | 2 | undefined,
  toKind: NodeKind,
  toId: number,
  toLayer: 1 | 2 | undefined,
): boolean {
  if (fromKind === 'motor') return true;
  if (fromKind === 'hidden' && toKind === 'hidden') {
    const fl = fromLayer === 2 ? 2 : 1;
    const tl = toLayer === 2 ? 2 : 1;
    if (fl === 1 && tl === 2) return false;
    if (fl === 2 && tl === 1) return true;
    return fromId >= toId;
  }
  return false;
}

function resolveNodeKind(neurons: readonly NeuronGene[], nodeId: number): NodeKind {
  for (let i = 0; i < neurons.length; i++) {
    if (neurons[i].id === nodeId) return neurons[i].kind;
  }
  if (nodeId < FIRST_MOTOR_ID) return 'sensor';
  if (nodeId < FIRST_HIDDEN_ID) return 'motor';
  return 'hidden';
}

function clampWeight(w: number): number {
  if (!Number.isFinite(w)) return 0;
  if (w < -4) return -4;
  if (w > 4) return 4;
  return w;
}

function clampBias(b: number): number {
  if (!Number.isFinite(b)) return 0;
  if (b < -2.5) return -2.5;
  if (b > 2.5) return 2.5;
  return b;
}

function clampResponseRate(r: number | undefined): number {
  if (r === undefined || !Number.isFinite(r)) return 1.0;
  return clamp(r, 0.2, 1.0);
}

function buildBaseNeurons(): NeuronGene[] {
  const neurons: NeuronGene[] = [];
  for (let i = 0; i < SENSOR_COUNT; i++) {
    neurons.push({ id: i, kind: 'sensor', activation: 'tanh', bias: 0, responseRate: 1.0 });
  }
  const motorActivations: ActivationKind[] = [
    'sigmoid', // Thrust
    'tanh', // Steer
    'sigmoid', // Eat / Bite
    'tanh', // Emit pheromone (+ trail/rally, - alarm/territory)
    'sigmoid', // Reproduce
    'tanh', // Broadcast signal (-1 alarm, +1 gather)
    'tanh', // Burst / Stalk (-1 crouch/stalk, +1 lunge/sprint)
    'tanh', // Bio-Pulse / Torpor (-1 torpor/conserve, +1 bio-pulse/mutualism)
  ];
  const motorBiases = [0.24, 0.0, 0.20, 0.0, -0.60, 0.0, 0.0, 0.0];
  for (let m = 0; m < MOTOR_COUNT; m++) {
    neurons.push({
      id: FIRST_MOTOR_ID + m,
      kind: 'motor',
      activation: motorActivations[m],
      bias: motorBiases[m],
      responseRate: 1.0,
    });
  }
  return neurons;
}

/**
 * Generates a minimal primordial NEAT brain (0 hidden neurons, direct survival sensors -> motors)
 * so Tier-1 and Tier-2 circuit depth evolves naturally under selection.
 */
export function createStarterNeuralNet(
  rng: SeededRNG,
  tracker: InnovationCounter,
  dietBias: DietKind = 'herbivore',
  _bodyPlan: BodyPlan = 'amoeboid',
): NeuralNetGene {
  const neurons = buildBaseNeurons();
  const nextNodeId = FIRST_HIDDEN_ID;

  const synapses: SynapseGene[] = [];
  const pushEdge = (fromNode: number, toNode: number, weight: number, recurrent = false) => {
    if (synapses.some((s) => s.fromNode === fromNode && s.toNode === toNode)) return;
    const fKind = resolveNodeKind(neurons, fromNode);
    const tKind = resolveNodeKind(neurons, toNode);
    synapses.push({
      innovationId: resolveEdgeInnovation(tracker, fromNode, toNode),
      fromNode,
      toNode,
      weight: clampWeight(weight),
      enabled: true,
      recurrent: recurrent || isRecurrentConnection(fKind, fromNode, undefined, tKind, toNode, undefined),
    });
  };

  const M_THRUST = FIRST_MOTOR_ID;
  const M_STEER = FIRST_MOTOR_ID + 1;
  const M_EAT = FIRST_MOTOR_ID + 2;
  const M_REPRO = FIRST_MOTOR_ID + 4;

  if (dietBias === 'carnivore') {
    pushEdge(6, M_STEER, rng.range(2.0, 3.0)); // prey_angle -> Steer toward prey
    pushEdge(5, M_THRUST, rng.range(1.3, 2.1)); // prey_prox -> Thrust chase
    pushEdge(5, M_EAT, rng.range(2.0, 3.0)); // prey_prox -> Bite/Eat
    pushEdge(11, M_THRUST, rng.range(0.35, 0.80)); // minimal patrol cruise
    pushEdge(9, M_THRUST, rng.range(-0.85, -0.25)); // conserve energy when full
    pushEdge(17, M_STEER, rng.range(-2.2, -1.3)); // hazard_grad_lat -> Steer away
    pushEdge(21, M_STEER, rng.range(0.9, 1.7)); // open-frontier angle -> Steer
    pushEdge(9, M_REPRO, rng.range(2.0, 3.0)); // energy_ratio -> Reproduce
  } else if (dietBias === 'omnivore') {
    pushEdge(2, M_STEER, rng.range(1.2, 2.0)); // smell_nutrient_lat -> Steer
    pushEdge(6, M_STEER, rng.range(1.2, 2.0)); // prey_angle -> Steer
    pushEdge(1, M_THRUST, rng.range(0.75, 1.45)); // smell_nutrient_fwd -> Thrust
    pushEdge(0, M_EAT, rng.range(1.8, 2.8)); // local_nutrient -> Eat
    pushEdge(5, M_EAT, rng.range(1.6, 2.5)); // prey_prox -> Bite
    pushEdge(15, M_STEER, rng.range(-2.0, -1.2)); // threat_angle -> Steer away
    pushEdge(17, M_STEER, rng.range(-2.2, -1.3)); // hazard_grad_lat -> Steer away
    pushEdge(21, M_STEER, rng.range(0.9, 1.7)); // open-frontier angle -> Steer
    pushEdge(9, M_REPRO, rng.range(2.0, 3.0)); // energy_ratio -> Reproduce
  } else {
    pushEdge(2, M_STEER, rng.range(1.6, 2.5)); // smell_nutrient_lat -> Steer
    pushEdge(1, M_THRUST, rng.range(0.8, 1.5)); // smell_nutrient_fwd -> Thrust
    pushEdge(0, M_EAT, rng.range(2.0, 3.0)); // local_nutrient -> Eat
    pushEdge(0, M_THRUST, rng.range(-1.1, -0.35)); // slow down to graze
    pushEdge(15, M_STEER, rng.range(-2.2, -1.3)); // threat_angle -> Steer away
    pushEdge(17, M_STEER, rng.range(-2.2, -1.3)); // hazard_grad_lat -> Steer away
    pushEdge(21, M_STEER, rng.range(1.0, 1.8)); // open-frontier angle -> Steer
    pushEdge(9, M_REPRO, rng.range(2.0, 3.0)); // energy_ratio -> Reproduce
  }

  return { neurons, synapses, nextNodeId };
}

export function cloneNeuralNetGene(gene: NeuralNetGene): NeuralNetGene {
  return {
    nextNodeId: gene.nextNodeId,
    neurons: gene.neurons.map((n) => ({
      ...n,
      layer: n.kind === 'hidden' ? resolveHiddenLayer(n) : undefined,
      responseRate: clampResponseRate(n.responseRate),
    })),
    synapses: gene.synapses.map((s) => ({ ...s })),
  };
}

function pruneAndSanitize(gene: NeuralNetGene): NeuralNetGene {
  const validNodeIds = new Set<number>();
  const neurons: NeuronGene[] = [];
  let t1Count = 0;
  let t2Count = 0;
  for (const n of gene.neurons) {
    if (validNodeIds.has(n.id)) continue;
    if (n.kind === 'hidden') {
      const layer = resolveHiddenLayer(n);
      if (layer === 1 && t1Count >= MAX_HIDDEN_TIER1) continue;
      if (layer === 2 && t2Count >= MAX_HIDDEN_TIER2) continue;
      if (t1Count + t2Count >= MAX_HIDDEN_NEURONS) continue;
      if (layer === 2) t2Count++;
      else t1Count++;
      validNodeIds.add(n.id);
      neurons.push({
        ...n,
        layer,
        bias: clampBias(n.bias),
        responseRate: clampResponseRate(n.responseRate),
      });
    } else {
      validNodeIds.add(n.id);
      neurons.push({
        ...n,
        layer: undefined,
        bias: clampBias(n.bias),
        responseRate: 1.0,
      });
    }
  }

  const seenPairs = new Set<string>();
  const synapses: SynapseGene[] = [];
  for (const s of gene.synapses) {
    if (!validNodeIds.has(s.fromNode) || !validNodeIds.has(s.toNode)) continue;
    if (s.toNode < SENSOR_COUNT) continue;
    const key = `${s.fromNode}->${s.toNode}`;
    if (seenPairs.has(key)) continue;
    seenPairs.add(key);
    synapses.push({
      ...s,
      weight: clampWeight(s.weight),
    });
    if (synapses.length >= MAX_SYNAPSES) break;
  }

  let maxNeuronId = FIRST_HIDDEN_ID - 1;
  for (let i = 0; i < neurons.length; i++) {
    if (neurons[i].id > maxNeuronId) maxNeuronId = neurons[i].id;
  }
  const safeNextNodeId = Number.isInteger(gene.nextNodeId)
    ? gene.nextNodeId
    : Math.ceil(Number.isFinite(gene.nextNodeId) ? gene.nextNodeId : FIRST_HIDDEN_ID);

  return {
    neurons,
    synapses,
    nextNodeId: Math.max(safeNextNodeId, maxNeuronId + 1, FIRST_HIDDEN_ID),
  };
}

/**
 * Applies NEAT structural and parametric mutations including activation kind,
 * leaky memory responseRate, canonical edge addition, and synapse splitting.
 */
export function mutateNeuralNet(
  parent: NeuralNetGene,
  rng: SeededRNG,
  mutationRate: number,
  tracker: InnovationCounter,
): NeuralNetGene {
  const child = cloneNeuralNetGene(parent);

  // 1. Mutate weights, enabled flags, biases, activations & leaky response rates
  let enabledCount = 0;
  for (let i = 0; i < child.synapses.length; i++) {
    if (child.synapses[i].enabled) enabledCount++;
  }

  for (let i = 0; i < child.synapses.length; i++) {
    const s = child.synapses[i];
    if (rng.next() < mutationRate * 1.65) {
      if (rng.next() < 0.12) {
        s.weight = rng.range(-2.8, 2.8);
      } else {
        s.weight = clampWeight(s.weight + rng.gaussian(0, 0.36));
      }
    }
    const toggleProb =
      (mutationRate * (s.enabled ? 0.22 : 0.45)) / Math.max(6, child.synapses.length * 0.5);
    if (rng.next() < toggleProb && (enabledCount > 6 || !s.enabled)) {
      s.enabled = !s.enabled;
      enabledCount += s.enabled ? 1 : -1;
    }
  }

  for (let i = 0; i < child.neurons.length; i++) {
    const n = child.neurons[i];
    if (n.kind === 'sensor') continue;
    if (rng.next() < mutationRate * 0.9) {
      n.bias = clampBias(n.bias + rng.gaussian(0, 0.22));
    }
    if (n.kind === 'hidden') {
      if (rng.next() < mutationRate * 0.22) {
        n.activation = HIDDEN_ACTIVATIONS[rng.int(0, HIDDEN_ACTIVATIONS.length)];
      }
      if (rng.next() < mutationRate * 0.35) {
        n.responseRate = clampResponseRate((n.responseRate ?? 1.0) + rng.gaussian(0, 0.14));
      }
    }
  }

  // 2. Structural mutation: add synapse with canonical innovation alignment
  const hiddenPool = child.neurons.filter((n) => n.kind === 'hidden');
  const fromCandidates = child.neurons;
  const toCandidates = child.neurons.filter((n) => n.kind !== 'sensor');
  const tryAddSynapse = () => {
    if (
      child.synapses.length >= MAX_SYNAPSES ||
      fromCandidates.length === 0 ||
      toCandidates.length === 0
    ) {
      return;
    }
    let from = fromCandidates[rng.int(0, fromCandidates.length)];
    let to = toCandidates[rng.int(0, toCandidates.length)];
    if (hiddenPool.length > 0 && rng.next() < 0.45) {
      if (rng.next() < 0.5) {
        from = hiddenPool[rng.int(0, hiddenPool.length)];
      } else {
        to = hiddenPool[rng.int(0, hiddenPool.length)];
      }
    }
    const exists = child.synapses.some((s) => s.fromNode === from.id && s.toNode === to.id);
    if (exists) return;
    const fromLayer = from.kind === 'hidden' ? resolveHiddenLayer(from) : undefined;
    const toLayer = to.kind === 'hidden' ? resolveHiddenLayer(to) : undefined;
    const recurrent = isRecurrentConnection(
      from.kind,
      from.id,
      fromLayer,
      to.kind,
      to.id,
      toLayer,
    );
    child.synapses.push({
      innovationId: resolveEdgeInnovation(tracker, from.id, to.id),
      fromNode: from.id,
      toNode: to.id,
      weight: rng.range(-2.0, 2.0),
      enabled: true,
      recurrent,
    });
    enabledCount++;
  };
  if (
    child.synapses.length < MAX_SYNAPSES &&
    rng.next() < mutationRate * (enabledCount < 20 ? 2.4 : 1.55)
  ) {
    tryAddSynapse();
  }
  if (
    child.synapses.length < MAX_SYNAPSES &&
    enabledCount < 16 &&
    rng.next() < mutationRate * 1.15
  ) {
    tryAddSynapse();
  }

  // 3. Structural mutation: remove synapse (keep minimum viable connectivity)
  if (child.synapses.length > 6 && rng.next() < mutationRate * 0.30) {
    const rmIdx = rng.int(0, child.synapses.length);
    child.synapses.splice(rmIdx, 1);
  }

  // 4. Structural mutation: split an enabled synapse to insert a Tier-1 or Tier-2 hidden neuron
  const hiddenNeurons = child.neurons.filter((n) => n.kind === 'hidden');
  let t1Count = 0;
  let t2Count = 0;
  for (let i = 0; i < hiddenNeurons.length; i++) {
    if (resolveHiddenLayer(hiddenNeurons[i]) === 2) t2Count++;
    else t1Count++;
  }
  const splitMult =
    hiddenNeurons.length < 4 ? 1.55 : hiddenNeurons.length < 10 ? 1.05 : 0.65;
  if (
    (t1Count < MAX_HIDDEN_TIER1 || t2Count < MAX_HIDDEN_TIER2) &&
    child.synapses.length + 2 <= MAX_SYNAPSES &&
    rng.next() < mutationRate * splitMult
  ) {
    const enabledIndices: number[] = [];
    for (let i = 0; i < child.synapses.length; i++) {
      if (child.synapses[i].enabled) enabledIndices.push(i);
    }
    if (enabledIndices.length > 0) {
      let pickPool = enabledIndices;
      if (t1Count > 0 && t2Count < MAX_HIDDEN_TIER2 && rng.next() < 0.35) {
        const t1Ids = new Set<number>();
        for (let i = 0; i < hiddenNeurons.length; i++) {
          if (resolveHiddenLayer(hiddenNeurons[i]) === 1) t1Ids.add(hiddenNeurons[i].id);
        }
        const t1Outgoing = enabledIndices.filter((idx) => t1Ids.has(child.synapses[idx].fromNode));
        if (t1Outgoing.length > 0) pickPool = t1Outgoing;
      }
      const targetIdx = pickPool[rng.int(0, pickPool.length)];
      const target = child.synapses[targetIdx];
      target.enabled = false;

      const nodeById = new Map<number, NeuronGene>();
      for (let i = 0; i < child.neurons.length; i++) {
        nodeById.set(child.neurons[i].id, child.neurons[i]);
      }
      const fromNodeObj = nodeById.get(target.fromNode);
      const toNodeObj = nodeById.get(target.toNode);
      const fromKind = fromNodeObj?.kind ?? resolveNodeKind(child.neurons, target.fromNode);
      const toKind = toNodeObj?.kind ?? resolveNodeKind(child.neurons, target.toNode);
      const fromLayer = fromKind === 'hidden' && fromNodeObj ? resolveHiddenLayer(fromNodeObj) : undefined;
      const toLayer = toKind === 'hidden' && toNodeObj ? resolveHiddenLayer(toNodeObj) : undefined;

      let newLayer: 1 | 2;
      if (fromKind === 'sensor' && (toKind === 'motor' || toLayer === 2)) {
        newLayer = t1Count < MAX_HIDDEN_TIER1 ? 1 : 2;
      } else if (fromKind === 'hidden' && fromLayer === 1 && toKind === 'motor') {
        newLayer = t2Count < MAX_HIDDEN_TIER2 ? 2 : 1;
      } else if (fromKind === 'hidden' && fromLayer === 2) {
        newLayer = t2Count < MAX_HIDDEN_TIER2 ? 2 : 1;
      } else if (t2Count < MAX_HIDDEN_TIER2 && t2Count <= t1Count) {
        newLayer = 2;
      } else {
        newLayer = t1Count < MAX_HIDDEN_TIER1 ? 1 : 2;
      }

      const newNodeId = child.nextNodeId++;
      child.neurons.push({
        id: newNodeId,
        kind: 'hidden',
        layer: newLayer,
        activation: HIDDEN_ACTIVATIONS[rng.int(0, HIDDEN_ACTIVATIONS.length)],
        bias: 0,
        responseRate: rng.next() < 0.45 ? rng.range(0.25, 0.72) : 1.0,
      });

      child.synapses.push({
        innovationId: resolveEdgeInnovation(tracker, target.fromNode, newNodeId),
        fromNode: target.fromNode,
        toNode: newNodeId,
        weight: 1.0,
        enabled: true,
        recurrent: isRecurrentConnection(
          fromKind,
          target.fromNode,
          fromLayer,
          'hidden',
          newNodeId,
          newLayer,
        ),
      });
      child.synapses.push({
        innovationId: resolveEdgeInnovation(tracker, newNodeId, target.toNode),
        fromNode: newNodeId,
        toNode: target.toNode,
        weight: target.weight,
        enabled: true,
        recurrent: isRecurrentConnection(
          'hidden',
          newNodeId,
          newLayer,
          toKind,
          target.toNode,
          toLayer,
        ),
      });
    }
  }

  // 5. Structural mutation: occasionally prune an unused or random hidden neuron
  if (
    hiddenNeurons.length > 0 &&
    rng.next() < mutationRate * (hiddenNeurons.length <= 2 ? 0.08 : 0.16)
  ) {
    const victim = hiddenNeurons[rng.int(0, hiddenNeurons.length)];
    child.neurons = child.neurons.filter((n) => n.id !== victim.id);
    child.synapses = child.synapses.filter(
      (s) => s.fromNode !== victim.id && s.toNode !== victim.id,
    );
  }

  return pruneAndSanitize(child);
}

/**
 * NEAT innovation-aligned crossover between fitter parent A and mate parent B.
 * Supports homologous weight blending, disabled-gene re-enablement, and equal-fitness excess retention.
 */
export function crossoverNeuralNet(
  parentA: NeuralNetGene,
  parentB: NeuralNetGene,
  rng: SeededRNG,
  fitnessEqual = false,
): NeuralNetGene {
  const bSynByInnov = new Map<number, SynapseGene>();
  for (const s of parentB.synapses) {
    bSynByInnov.set(s.innovationId, s);
  }

  const bNeuronById = new Map<number, NeuronGene>();
  for (const n of parentB.neurons) {
    bNeuronById.set(n.id, n);
  }

  const seenInnov = new Set<number>();
  const synapses: SynapseGene[] = [];
  for (const synA of parentA.synapses) {
    seenInnov.add(synA.innovationId);
    const synB = bSynByInnov.get(synA.innovationId);
    if (synB) {
      const picked = rng.next() < 0.5 ? synA : synB;
      const weight =
        rng.next() < 0.30
          ? clampWeight((synA.weight + synB.weight) * 0.5)
          : clampWeight(picked.weight);
      const eitherDisabled = !synA.enabled || !synB.enabled;
      const enabled = eitherDisabled ? rng.next() >= 0.75 : true;
      synapses.push({
        ...picked,
        weight,
        enabled,
      });
    } else {
      synapses.push({ ...synA });
    }
  }

  if (fitnessEqual) {
    for (const synB of parentB.synapses) {
      if (synapses.length >= MAX_SYNAPSES) break;
      if (!seenInnov.has(synB.innovationId) && rng.next() < 0.5) {
        synapses.push({ ...synB });
      }
    }
  }

  const neuronMap = new Map<number, NeuronGene>();
  for (const n of parentA.neurons) {
    const partnerN = bNeuronById.get(n.id);
    if (partnerN && rng.next() < 0.5) {
      neuronMap.set(n.id, {
        ...partnerN,
        layer: partnerN.kind === 'hidden' ? resolveHiddenLayer(partnerN) : undefined,
        responseRate: clampResponseRate(partnerN.responseRate),
      });
    } else {
      neuronMap.set(n.id, {
        ...n,
        layer: n.kind === 'hidden' ? resolveHiddenLayer(n) : undefined,
        responseRate: clampResponseRate(n.responseRate),
      });
    }
  }

  for (const s of synapses) {
    if (!neuronMap.has(s.fromNode)) {
      const bN = bNeuronById.get(s.fromNode);
      if (bN) {
        neuronMap.set(bN.id, {
          ...bN,
          layer: bN.kind === 'hidden' ? resolveHiddenLayer(bN) : undefined,
          responseRate: clampResponseRate(bN.responseRate),
        });
      }
    }
    if (!neuronMap.has(s.toNode)) {
      const bN = bNeuronById.get(s.toNode);
      if (bN) {
        neuronMap.set(bN.id, {
          ...bN,
          layer: bN.kind === 'hidden' ? resolveHiddenLayer(bN) : undefined,
          responseRate: clampResponseRate(bN.responseRate),
        });
      }
    }
  }

  const allNeurons = Array.from(neuronMap.values());
  const base = allNeurons.filter((n) => n.kind !== 'hidden');
  const hidden: NeuronGene[] = [];
  let cT1 = 0;
  let cT2 = 0;
  for (const n of allNeurons) {
    if (n.kind !== 'hidden') continue;
    const layer = resolveHiddenLayer(n);
    if (layer === 1 && cT1 < MAX_HIDDEN_TIER1) {
      cT1++;
      hidden.push({ ...n, layer });
    } else if (layer === 2 && cT2 < MAX_HIDDEN_TIER2) {
      cT2++;
      hidden.push({ ...n, layer });
    }
    if (hidden.length >= MAX_HIDDEN_NEURONS) break;
  }

  const merged: NeuralNetGene = {
    neurons: [...base, ...hidden],
    synapses,
    nextNodeId: Math.max(parentA.nextNodeId, parentB.nextNodeId),
  };

  return pruneAndSanitize(merged);
}

const scratchSynBByInnov = new Map<number, SynapseGene>();
const scratchHiddenBById = new Map<number, NeuronGene>();

/**
 * Stanley-Miikkulainen NEAT compatibility distance normalized into [0, 1].
 */
export function computeNeuralDistance(a: NeuralNetGene, b: NeuralNetGene): number {
  const synA = a.synapses;
  const synB = b.synapses;
  const maxSyn = Math.max(1, synA.length, synB.length);

  scratchSynBByInnov.clear();
  scratchHiddenBById.clear();

  try {
    for (let i = 0; i < synB.length; i++) {
      scratchSynBByInnov.set(synB[i].innovationId, synB[i]);
    }

    let matched = 0;
    let weightDiffSum = 0;
    for (let i = 0; i < synA.length; i++) {
      const match = scratchSynBByInnov.get(synA[i].innovationId);
      if (match) {
        matched++;
        weightDiffSum += Math.abs(synA[i].weight - match.weight);
      }
    }

    const disjointOrExcess = synA.length + synB.length - 2 * matched;
    const topologyFrac = clamp(disjointOrExcess / maxSyn, 0, 1);
    const weightDist = matched > 0 ? clamp(weightDiffSum / matched / 3.0, 0, 1) : 0;

    let hiddenACount = 0;
    let hiddenBCount = 0;
    for (let i = 0; i < b.neurons.length; i++) {
      const nb = b.neurons[i];
      if (nb.kind === 'hidden') {
        hiddenBCount++;
        scratchHiddenBById.set(nb.id, nb);
      }
    }

    let matchedNodes = 0;
    let actDiff = 0;
    for (let i = 0; i < a.neurons.length; i++) {
      const na = a.neurons[i];
      if (na.kind !== 'hidden') continue;
      hiddenACount++;
      const hb = scratchHiddenBById.get(na.id);
      if (hb) {
        matchedNodes++;
        if (hb.activation !== na.activation) actDiff += 0.5;
        if (resolveHiddenLayer(hb) !== resolveHiddenLayer(na)) actDiff += 0.25;
        actDiff += Math.abs(clampResponseRate(hb.responseRate) - clampResponseRate(na.responseRate));
      }
    }

    const nodeDiff = Math.abs(hiddenACount - hiddenBCount) / Math.max(1, hiddenACount, hiddenBCount, 3);
    const nodeParamDiff = matchedNodes > 0 ? clamp(actDiff / matchedNodes, 0, 1) : 0;

    return clamp(
      topologyFrac * 0.45 + weightDist * 0.30 + clamp(nodeDiff, 0, 1) * 0.15 + nodeParamDiff * 0.10,
      0,
      1,
    );
  } finally {
    scratchSynBByInnov.clear();
    scratchHiddenBById.clear();
  }
}

/**
 * Topologically orders hidden DAG nodes via Kahn's algorithm (deterministic ID tie-breaking)
 * and computes network feed-forward depth.
 */
function orderHiddenTopologically(
  hidden: readonly NeuronGene[],
  synapses: readonly SynapseGene[],
): { orderedHidden: NeuronGene[]; neuralDepth: number } {
  const hCount = hidden.length;
  if (hCount === 0) {
    return { orderedHidden: [], neuralDepth: 1 };
  }

  const hiddenById = new Map<number, number>();
  for (let i = 0; i < hCount; i++) {
    hiddenById.set(hidden[i].id, i);
  }

  const adj: number[][] = Array.from({ length: hCount }, () => []);
  const inDegree = new Int32Array(hCount);
  const depth = new Int32Array(hCount).fill(1);
  let hasActiveMotorOrSensorEdge = false;

  for (let i = 0; i < synapses.length; i++) {
    const s = synapses[i];
    if (!s.enabled) continue;
    const fromH = hiddenById.get(s.fromNode);
    const toH = hiddenById.get(s.toNode);
    if (fromH !== undefined || toH !== undefined) {
      hasActiveMotorOrSensorEdge = true;
    }
    if (!s.recurrent && fromH !== undefined && toH !== undefined && fromH !== toH) {
      adj[fromH].push(toH);
      inDegree[toH]++;
    }
  }

  const ready: number[] = [];
  for (let i = 0; i < hCount; i++) {
    if (inDegree[i] === 0) ready.push(i);
  }

  const orderedHidden: NeuronGene[] = [];
  const placed = new Uint8Array(hCount);

  while (ready.length > 0) {
    // Pick smallest (tier, neuronId) among ready nodes for deterministic Tier-1 -> Tier-2 ordering
    let bestPos = 0;
    let bestLayer = resolveHiddenLayer(hidden[ready[0]]);
    for (let r = 1; r < ready.length; r++) {
      const rLayer = resolveHiddenLayer(hidden[ready[r]]);
      if (
        rLayer < bestLayer ||
        (rLayer === bestLayer && hidden[ready[r]].id < hidden[ready[bestPos]].id)
      ) {
        bestPos = r;
        bestLayer = rLayer;
      }
    }
    const u = ready[bestPos];
    ready.splice(bestPos, 1);

    placed[u] = 1;
    orderedHidden.push(hidden[u]);

    const edges = adj[u];
    for (let k = 0; k < edges.length; k++) {
      const v = edges[k];
      if (depth[u] + 1 > depth[v]) {
        depth[v] = depth[u] + 1;
      }
      inDegree[v]--;
      if (inDegree[v] === 0) {
        ready.push(v);
      }
    }
  }

  // Append any remaining cyclic nodes deterministically in ID order
  let maxHiddenDepth = 1;
  for (let i = 0; i < hCount; i++) {
    if (!placed[i]) {
      orderedHidden.push(hidden[i]);
    }
    if (depth[i] > maxHiddenDepth) {
      maxHiddenDepth = depth[i];
    }
  }

  const neuralDepth = hasActiveMotorOrSensorEdge ? 1 + maxHiddenDepth : 1;
  return { orderedHidden, neuralDepth };
}

/**
 * Compiles a NeuralNetGene into flat CSR TypedArrays with topological hidden ordering
 * and leaky working-memory rates for zero-allocation forward evaluation.
 */
export function compileNeuralNet(
  gene: NeuralNetGene,
  savedActivations?: readonly number[],
): CompiledNeuralNet {
  const seenIds = new Set<number>();
  const sensors: NeuronGene[] = [];
  const hiddenRaw: NeuronGene[] = [];
  const motors: NeuronGene[] = [];
  for (let i = 0; i < gene.neurons.length; i++) {
    const n = gene.neurons[i];
    if (!Number.isInteger(n.id) || n.id < 0 || seenIds.has(n.id)) continue;
    seenIds.add(n.id);
    if (n.kind === 'sensor') sensors.push(n);
    else if (n.kind === 'hidden') hiddenRaw.push(n);
    else if (n.kind === 'motor') motors.push(n);
  }
  sensors.sort((a, b) => a.id - b.id);
  hiddenRaw.sort((a, b) => a.id - b.id);
  motors.sort((a, b) => a.id - b.id);

  const { orderedHidden, neuralDepth } = orderHiddenTopologically(hiddenRaw, gene.synapses);
  const maxHiddenSlot = Math.max(0, MAX_SNAPSHOT_NEURONS - sensors.length - motors.length);
  const cappedHidden =
    orderedHidden.length > maxHiddenSlot ? orderedHidden.slice(0, maxHiddenSlot) : orderedHidden;
  const ordered = [...sensors, ...cappedHidden, ...motors].slice(0, MAX_SNAPSHOT_NEURONS);
  const nodeCount = ordered.length;
  const nodeIds = new Uint16Array(nodeCount);
  const idToIndex = new Map<number, number>();
  const activations = new Float32Array(nodeCount);
  const prevActivations = new Float32Array(nodeCount);
  const biases = new Float32Array(nodeCount);
  const responseRates = new Float32Array(nodeCount);
  const activationKinds = new Uint8Array(nodeCount);

  for (let i = 0; i < nodeCount; i++) {
    const n = ordered[i];
    nodeIds[i] = n.id;
    idToIndex.set(n.id, i);
    biases[i] = clampBias(n.bias);
    responseRates[i] = n.kind === 'hidden' ? clampResponseRate(n.responseRate) : 1.0;
    activationKinds[i] = ACTIVATION_CODE[n.activation] ?? 0;
    if (savedActivations && i < savedActivations.length) {
      const v = savedActivations[i];
      activations[i] = Number.isFinite(v) ? v : 0;
      prevActivations[i] = activations[i];
    }
  }

  let actualSensors = 0;
  for (let i = 0; i < nodeCount; i++) {
    if (ordered[i].kind === 'sensor') actualSensors++;
  }
  const evalCount = Math.max(0, nodeCount - actualSensors);
  const evalOrder = new Uint16Array(evalCount);
  for (let i = 0; i < evalCount; i++) {
    evalOrder[i] = actualSensors + i;
  }

  const incomingByDest: Array<Array<{ fromIdx: number; weight: number; recurrent: number }>> =
    Array.from({ length: nodeCount }, () => []);

  let totalEdges = 0;
  for (let i = 0; i < gene.synapses.length && totalEdges < MAX_SNAPSHOT_SYNAPSES; i++) {
    const s = gene.synapses[i];
    if (!s.enabled) continue;
    const fromIdx = idToIndex.get(s.fromNode);
    const toIdx = idToIndex.get(s.toNode);
    if (fromIdx === undefined || toIdx === undefined) continue;
    if (toIdx < actualSensors) continue;

    const isRecurrent = s.recurrent || fromIdx >= toIdx ? 1 : 0;
    incomingByDest[toIdx].push({
      fromIdx,
      weight: clampWeight(s.weight),
      recurrent: isRecurrent,
    });
    totalEdges++;
  }

  const inStart = new Uint16Array(nodeCount);
  const inEnd = new Uint16Array(nodeCount);
  const inFrom = new Uint16Array(totalEdges);
  const inWeight = new Float32Array(totalEdges);
  const inRecurrent = new Uint8Array(totalEdges);

  let cursor = 0;
  for (let dest = 0; dest < nodeCount; dest++) {
    inStart[dest] = cursor;
    const edges = incomingByDest[dest];
    for (let k = 0; k < edges.length; k++) {
      inFrom[cursor] = edges[k].fromIdx;
      inWeight[cursor] = edges[k].weight;
      inRecurrent[cursor] = edges[k].recurrent;
      cursor++;
    }
    inEnd[dest] = cursor;
  }

  return {
    nodeCount,
    nodeIds,
    idToIndex,
    activations,
    prevActivations,
    biases,
    responseRates,
    activationKinds,
    evalOrder,
    inStart,
    inEnd,
    inFrom,
    inWeight,
    inRecurrent,
    neuralDepth,
  };
}

/**
 * Evaluates the compiled neural network in-place with zero heap allocations.
 */
export function forwardCompiledNet(net: CompiledNeuralNet, sensors: Float32Array): void {
  const act = net.activations;
  const prev = net.prevActivations;
  const count = net.nodeCount;

  for (let i = 0; i < count; i++) {
    prev[i] = act[i];
  }

  const sLen = Math.min(SENSOR_COUNT, sensors.length, count);
  for (let i = 0; i < sLen; i++) {
    const v = sensors[i];
    act[i] = Number.isFinite(v) ? v : 0;
  }

  const evalOrder = net.evalOrder;
  const biases = net.biases;
  const rates = net.responseRates;
  const kinds = net.activationKinds;
  const inStart = net.inStart;
  const inEnd = net.inEnd;
  const inFrom = net.inFrom;
  const inWeight = net.inWeight;
  const inRec = net.inRecurrent;

  for (let e = 0; e < evalOrder.length; e++) {
    const nodeIdx = evalOrder[e];
    let sum = biases[nodeIdx];
    const start = inStart[nodeIdx];
    const end = inEnd[nodeIdx];
    for (let k = start; k < end; k++) {
      const fromIdx = inFrom[k];
      const srcVal = inRec[k] ? prev[fromIdx] : act[fromIdx];
      sum += srcVal * inWeight[k];
    }

    if (!Number.isFinite(sum)) sum = 0;
    const kind = kinds[nodeIdx];
    let rawOut = 0;
    if (kind === 0) {
      rawOut = Math.tanh(sum);
    } else if (kind === 1) {
      const clamped = sum < -15 ? -15 : sum > 15 ? 15 : sum;
      rawOut = 1.0 / (1.0 + Math.exp(-clamped));
    } else if (kind === 2) {
      rawOut = sum > 0 ? (sum > 4 ? 4 : sum) : 0;
    } else if (kind === 3) {
      rawOut = Math.sin(sum);
    } else if (kind === 4) {
      const a = sum < 0 ? -sum : sum;
      rawOut = a > 4 ? 4 : a;
    } else {
      const clamped = sum < -4 ? -4 : sum > 4 ? 4 : sum;
      rawOut = Math.exp(-clamped * clamped);
    }

    const rate = rates[nodeIdx];
    const out = rate < 0.999 ? prev[nodeIdx] * (1.0 - rate) + rawOut * rate : rawOut;
    act[nodeIdx] = Number.isFinite(out) ? out : 0;
  }
}
