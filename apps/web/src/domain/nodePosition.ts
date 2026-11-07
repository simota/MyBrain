/**
 * Node position primitives shared by the canvas (drag, nudge) and auto-layout.
 *
 * Node positions are CSS percentages of one logical canvas screen. These pure helpers convert them
 * to and from numeric canvas points and keep every write inside the same bounds and snapping.
 */
import type { IdeaNode } from './types';

export interface CanvasPoint {
  x: number;
  y: number;
}

export interface CenterOffset {
  x: number;
  y: number;
}

// ---------------------------------------------------------------------------
// Canvas bounds
// ---------------------------------------------------------------------------

// Draggable world, expressed in logical canvas % (the 0–100 band is one screenful at zoom 1). The
// range extends well beyond a single screen in every direction so nodes can be spread across the
// near-infinite plane and reached by panning, while staying finite so they remain recoverable.
export const CANVAS_BOUNDS = {
  minX: -400,
  maxX: 500,
  minY: -300,
  maxY: 400,
};

// ---------------------------------------------------------------------------
// Primitive math
// ---------------------------------------------------------------------------

export function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

export function snap(value: number) {
  return Math.round(value);
}

export function positionToCanvasPoint(position: IdeaNode['position'], offset: CenterOffset): CanvasPoint {
  // right/bottom anchors measure to the far edge, so subtract the full node size (2× the
  // half-size center offset) to recover the top-left corner the drag math operates on.
  const x =
    typeof position.left === 'string'
      ? Number.parseFloat(position.left)
      : typeof position.right === 'string'
        ? 100 - Number.parseFloat(position.right) - offset.x * 2
        : 50;
  const y =
    typeof position.top === 'string'
      ? Number.parseFloat(position.top)
      : typeof position.bottom === 'string'
        ? 100 - Number.parseFloat(position.bottom) - offset.y * 2
        : 50;

  return { x, y };
}

export function pointToPosition(point: CanvasPoint): IdeaNode['position'] {
  return {
    left: `${snap(clamp(point.x, CANVAS_BOUNDS.minX, CANVAS_BOUNDS.maxX))}%`,
    top: `${snap(clamp(point.y, CANVAS_BOUNDS.minY, CANVAS_BOUNDS.maxY))}%`,
  };
}
