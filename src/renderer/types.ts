import type { FieldChannel } from '../engine/types.ts';

export type RendererMode = 'webgl2' | 'canvas2d';
export type VisualPreset = 'cinematic' | 'scientific' | 'turbo';
export type LodLevel = 0 | 1 | 2;

export type BrushTool =
  | 'probe'
  | FieldChannel
  | 'spawn_creature'
  | 'spawn_object'
  | 'clear';

export interface LayerVisibility {
  terrain: boolean;
  nutrients: boolean;
  pheromones: boolean;
  hazard: boolean;
  temperature: boolean;
  contours: boolean;
  grid: boolean;
  creatures: boolean;
  sensorRays: boolean;
  objects: boolean;
  signals: boolean;
  particles: boolean;
}

export interface BrushState {
  tool: BrushTool;
  radius: number;
  strength: number;
}
