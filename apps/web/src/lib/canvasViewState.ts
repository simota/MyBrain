import type { StructureView } from '../domain/treeStructure';

/** How one canvas was last viewed on this device. Not part of the map document. */
export interface CanvasViewState {
  structure: StructureView;
  collapsedIds: string[];
}

const keyFor = (canvasId: string) => `ideamap.view-state.v1.${canvasId}`;
const STRUCTURES: readonly unknown[] = ['mindmap', 'logic', 'pyramid', 'mandala', 'free'];

export const DEFAULT_VIEW_STATE: CanvasViewState = { structure: 'mindmap', collapsedIds: [] };

export function readCanvasViewState(canvasId: string): CanvasViewState {
  try {
    const value = JSON.parse(localStorage.getItem(keyFor(canvasId)) ?? 'null') as Partial<CanvasViewState> | null;
    if (!value || !STRUCTURES.includes(value.structure) || !Array.isArray(value.collapsedIds)) return DEFAULT_VIEW_STATE;
    return { structure: value.structure!, collapsedIds: value.collapsedIds.filter((id) => typeof id === 'string') };
  } catch {
    return DEFAULT_VIEW_STATE;
  }
}

/** Best effort: a full or blocked storage only loses the view preference, never map data. */
export function writeCanvasViewState(canvasId: string, state: CanvasViewState): void {
  try {
    localStorage.setItem(keyFor(canvasId), JSON.stringify(state));
  } catch {
    return;
  }
}

export function removeCanvasViewState(canvasId: string): void {
  try {
    localStorage.removeItem(keyFor(canvasId));
  } catch {
    return;
  }
}
