import type { Creature } from './Creature.ts';
import { cloneGenome } from './Genome.ts';
import type { EliteEntry } from './types.ts';

/**
 * Maintains a rolling passive archive of the highest-fitness genomes split across
 * herbivore and predator guilds for lineage tracking and inspection (zero spawning).
 */
export class EliteArchive {
  private readonly maxHerbivores = 14;
  private readonly maxPredators = 10;
  private herbivores: EliteEntry[] = [];
  private predators: EliteEntry[] = [];

  static computeFitness(c: Creature): number {
    return c.age * 0.35 + c.offspringCount * 130 + c.kills * 160 + Math.max(0, c.energy) * 0.4;
  }

  size(): number {
    return this.herbivores.length + this.predators.length;
  }

  clear(): void {
    this.herbivores = [];
    this.predators = [];
  }

  record(c: Creature, tick: number): void {
    const fitness = EliteArchive.computeFitness(c);
    if (!Number.isFinite(fitness) || fitness < 35) return;

    const isPredator = c.traits.dietKind !== 'herbivore';
    const bucket = isPredator ? this.predators : this.herbivores;
    const cap = isPredator ? this.maxPredators : this.maxHerbivores;
    if (bucket.length >= cap && fitness <= bucket[bucket.length - 1].fitness) return;

    // Update existing genome entry if same genome ID
    const existingIdx = bucket.findIndex((e) => e.genome.id === c.genome.id);
    if (existingIdx >= 0) {
      if (fitness > bucket[existingIdx].fitness) {
        bucket[existingIdx].fitness = fitness;
        bucket[existingIdx].recordedTick = tick;
        bucket.sort((a, b) => b.fitness - a.fitness || a.genome.id.localeCompare(b.genome.id));
      }
      return;
    }

    if (bucket.length < cap) {
      bucket.push({
        fitness,
        dietKind: c.traits.dietKind,
        genome: cloneGenome(c.genome),
        recordedTick: tick,
      });
      bucket.sort((a, b) => b.fitness - a.fitness || a.genome.id.localeCompare(b.genome.id));
      return;
    }

    // Replace weakest if stronger
    let minIdx = 0;
    for (let i = 1; i < bucket.length; i++) {
      if (bucket[i].fitness < bucket[minIdx].fitness) minIdx = i;
    }
    if (fitness > bucket[minIdx].fitness) {
      bucket[minIdx] = {
        fitness,
        dietKind: c.traits.dietKind,
        genome: cloneGenome(c.genome),
        recordedTick: tick,
      };
      bucket.sort((a, b) => b.fitness - a.fitness || a.genome.id.localeCompare(b.genome.id));
    }
  }

  exportEntries(): EliteEntry[] {
    return [...this.herbivores, ...this.predators].map((e) => ({
      fitness: e.fitness,
      dietKind: e.dietKind,
      genome: cloneGenome(e.genome),
      recordedTick: e.recordedTick,
    }));
  }

  importEntries(entries: readonly EliteEntry[]): void {
    this.clear();
    const bestById = new Map<string, EliteEntry>();
    for (const entry of entries) {
      if (!Number.isFinite(entry.fitness) || !entry.genome?.id) continue;
      const existing = bestById.get(entry.genome.id);
      if (!existing || entry.fitness > existing.fitness) {
        bestById.set(entry.genome.id, entry);
      }
    }
    const sorted = Array.from(bestById.values()).sort(
      (a, b) => b.fitness - a.fitness || a.genome.id.localeCompare(b.genome.id),
    );
    for (const entry of sorted) {
      const cloned: EliteEntry = {
        fitness: entry.fitness,
        dietKind: entry.dietKind,
        genome: cloneGenome(entry.genome),
        recordedTick: entry.recordedTick,
      };
      if (cloned.dietKind === 'herbivore') {
        if (this.herbivores.length < this.maxHerbivores) this.herbivores.push(cloned);
      } else {
        if (this.predators.length < this.maxPredators) this.predators.push(cloned);
      }
    }
  }
}
