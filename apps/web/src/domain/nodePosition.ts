/**
 * Node position primitives shared by the canvas (drag, nudge), auto-layout and export.
 *
 * Node positions are percentages of one logical canvas screen, always spelled "N%"
 * (docs/specs/node_position_contract.md, shared with the server and iOS). `parseNodePosition` turns
 * data from outside (storage, imports, the server) into that form; the other helpers convert it to
 * and from numeric canvas points and keep every write inside the same bounds and snapping.
 */
import { isJsonObject } from './draftJson';
import type { CanvasPercent, IdeaNode, NodePosition } from './types';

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

// ---------------------------------------------------------------------------
// The position contract
// ---------------------------------------------------------------------------

/**
 * Larger coordinates are refused: they lie ten thousand screens away (the app clamps its own writes
 * to CANVAS_BOUNDS), and the bound keeps every value printable as plain decimal digits.
 */
export const MAX_COORDINATE_PERCENT = 1_000_000;
const COORDINATE_TEXT = /^(-?\d+(?:\.\d+)?)(?:%|px)?$/;
const CANONICAL_TEXT = /^-?\d+(?:\.\d+)?%$/;
const POSITION_KEYS = ['left', 'right', 'top', 'bottom'] as const;

/** A number of percent as a coordinate: at most four decimals, no exponent. */
export function canvasPercent(value: number): CanvasPercent | null {
  if (!Number.isFinite(value) || Math.abs(value) > MAX_COORDINATE_PERCENT) return null;
  const digits = value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  return `${digits === '-0' ? '0' : digits}%` as CanvasPercent;
}

/**
 * A coordinate as it may arrive from outside. "N%" is kept as written; a JSON number, "N" and "Npx"
 * are read as the same number of percent, which is what the editing math, the server's numeric
 * columns and the export always took them to mean (only CSS drew them differently).
 */
export function parseCanvasPercent(value: unknown): CanvasPercent | null {
  if (typeof value === 'number') return canvasPercent(value);
  if (typeof value !== 'string') return null;
  const digits = COORDINATE_TEXT.exec(value)?.[1];
  if (digits === undefined || Math.abs(Number(digits)) > MAX_COORDINATE_PERCENT) return null;
  return `${digits}%` as CanvasPercent;
}

/** True only for the canonical spelling, which is all the app's own state may hold. */
export function isCanvasPercent(value: unknown): value is CanvasPercent {
  return typeof value === 'string' && CANONICAL_TEXT.test(value) && Math.abs(Number.parseFloat(value)) <= MAX_COORDINATE_PERCENT;
}

export function isNodePosition(value: unknown): value is NodePosition {
  return isJsonObject(value) && Object.entries(value).every(([key, item]) =>
    (POSITION_KEYS as readonly string[]).includes(key) && (item === undefined || isCanvasPercent(item)));
}

/** A position from outside in canonical form, or null when it is not a position at all. */
export function parseNodePosition(value: unknown): NodePosition | null {
  if (!isJsonObject(value)) return null;
  const position: NodePosition = {};
  for (const [key, item] of Object.entries(value)) {
    if (!(POSITION_KEYS as readonly string[]).includes(key)) return null;
    if (item === undefined) continue;
    const coordinate = parseCanvasPercent(item);
    if (!coordinate) return null;
    position[key as (typeof POSITION_KEYS)[number]] = coordinate;
  }
  return position;
}

/** The number of percent a canonical coordinate stands for. */
export function percentValue(coordinate: CanvasPercent): number {
  return Number.parseFloat(coordinate);
}

export function positionToCanvasPoint(position: IdeaNode['position'], offset: CenterOffset): CanvasPoint {
  // right/bottom anchors measure to the far edge, so subtract the full node size (2× the
  // half-size center offset) to recover the top-left corner the drag math operates on.
  const x = position.left
    ? percentValue(position.left)
    : position.right
      ? 100 - percentValue(position.right) - offset.x * 2
      : 50;
  const y = position.top
    ? percentValue(position.top)
    : position.bottom
      ? 100 - percentValue(position.bottom) - offset.y * 2
      : 50;

  return { x, y };
}

export function pointToPosition(point: CanvasPoint): IdeaNode['position'] {
  return {
    left: `${snap(clamp(point.x, CANVAS_BOUNDS.minX, CANVAS_BOUNDS.maxX))}%`,
    top: `${snap(clamp(point.y, CANVAS_BOUNDS.minY, CANVAS_BOUNDS.maxY))}%`,
  };
}
