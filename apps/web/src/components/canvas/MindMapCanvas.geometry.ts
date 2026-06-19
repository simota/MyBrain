/**
 * Pure geometry helpers and constants for the MindMapCanvas coordinate system.
 *
 * All functions here are stateless and free of React — they operate on plain
 * data types and design tokens so they can be unit-tested in isolation.
 */
import tokens from '../../../design_tokens.json';
import type { IdeaNode } from '../../domain/types';

// ---------------------------------------------------------------------------
// Shared point/size types
// ---------------------------------------------------------------------------

export interface LinkPoint {
  x: number;
  y: number;
}

export interface CanvasPoint {
  x: number;
  y: number;
}

export interface CanvasSize {
  width: number;
  height: number;
}

export interface CenterOffset {
  x: number;
  y: number;
}

// ---------------------------------------------------------------------------
// Viewport types and constants
// ---------------------------------------------------------------------------

// Viewport (pan/zoom) is ephemeral UI state, not part of the persisted map model.
// Zoom-out floor is intentionally low so the map reads as a vast, near-infinite plane.
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2.5;
// Multiplicative step for the +/- zoom buttons.
export const ZOOM_BUTTON_STEP = 1.2;

export interface Viewport {
  // Pan offset in canvas pixels; zoom is the scale factor (1 = 100%).
  panX: number;
  panY: number;
  zoom: number;
}

export const IDENTITY_VIEWPORT: Viewport = { panX: 0, panY: 0, zoom: 1 };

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
// Viewport transforms
// ---------------------------------------------------------------------------

// Invert the active pan/zoom transform: map a canvas-local pixel point (relative to the canvas
// top-left) back into the logical canvas % space (0–100) that node positions live in. The viewport
// transform is `translate(panX, panY) scale(zoom)` with a top-left origin, so the inverse is
// subtract-pan-then-divide-by-zoom.
export function canvasPointToPercent(localX: number, localY: number, size: CanvasSize, viewport: Viewport): CanvasPoint {
  return {
    x: ((localX - viewport.panX) / viewport.zoom / size.width) * 100,
    y: ((localY - viewport.panY) / viewport.zoom / size.height) * 100,
  };
}

// Zoom by `factor` (clamped to [MIN_ZOOM, MAX_ZOOM]) while keeping the canvas-local point
// (localX, localY) visually fixed — the standard "zoom toward the cursor" behaviour. Pan is
// adjusted by the effective zoom ratio so the point under the cursor does not drift.
export function zoomToward(viewport: Viewport, factor: number, localX: number, localY: number): Viewport {
  const zoom = clamp(viewport.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  const ratio = zoom / viewport.zoom;
  return {
    zoom,
    panX: localX - (localX - viewport.panX) * ratio,
    panY: localY - (localY - viewport.panY) * ratio,
  };
}

// ---------------------------------------------------------------------------
// Link-center / viewport decoupling
// ---------------------------------------------------------------------------
//
// A card center measured from the DOM is already in SCREEN viewBox space — i.e. it reflects the
// viewport transform `translate(panX, panY) scale(zoom)` (top-left origin) that is applied to the
// `.canvas-viewport` the card lives in. In viewBox units (0–100, width/height map independently):
//
//   screenVb = base * zoom + (pan / sizePx) * 100
//
// where `base` is the card center as it would sit at the IDENTITY viewport (pan 0, zoom 1). The
// per-node CSS transforms (root translateX(-50%), focus scale, hover translateY) are inside the
// transformed container, so they are baked into `base` and stay constant as the viewport pans/zooms.
//
// This lets the SVG `.map-links` layer — a sibling OUTSIDE the transform, drawn in static viewBox
// space — be kept aligned without re-measuring the DOM on every pan/zoom frame: measure `base` once
// per geometry change, then re-derive `screenVb` analytically per render. The two helpers below are
// exact inverses, so a measured-then-reprojected center is bit-identical to a freshly measured one
// when the viewport is unchanged.

// Strip the viewport transform from a measured (screen) viewBox center, recovering the identity-space
// base center. `panX`/`panY` are canvas pixels; `size` is the measured canvas pixel size.
export function viewBoxToBaseCenter(screen: LinkPoint, viewport: Viewport, size: CanvasSize): LinkPoint {
  return {
    x: (screen.x - (viewport.panX / size.width) * 100) / viewport.zoom,
    y: (screen.y - (viewport.panY / size.height) * 100) / viewport.zoom,
  };
}

// Re-apply a viewport transform to an identity-space base center, producing the on-screen viewBox
// center the link layer should draw to. Inverse of viewBoxToBaseCenter.
export function baseCenterToViewBox(base: LinkPoint, viewport: Viewport, size: CanvasSize): LinkPoint {
  return {
    x: base.x * viewport.zoom + (viewport.panX / size.width) * 100,
    y: base.y * viewport.zoom + (viewport.panY / size.height) * 100,
  };
}

// ---------------------------------------------------------------------------
// Node geometry
// ---------------------------------------------------------------------------

// Pixel dimensions of each rendered node variant, pulled from the design tokens. A node renders
// `focus` when selected, `child` when it has subitems, otherwise `standard`. Heights follow the
// CSS: only `.focus` overrides the height, everything else keeps the standard height. Used by the
// drag/nudge coordinate math only — link rendering uses measured DOM rects instead.
export function nodeDimensionsPx(node: IdeaNode, isSelected: boolean) {
  if (isSelected) return { width: tokens.node.focused.width, height: tokens.node.focused.height };
  if (node.subitems) return { width: tokens.node.child.width, height: tokens.node.normal.height };
  return { width: tokens.node.normal.width, height: tokens.node.normal.height };
}

// Half the node size as a fraction of the MEASURED canvas — the offset from a right/bottom anchor
// back to the node's top-left corner that the drag math operates in.
export function centerOffset(node: IdeaNode, isSelected: boolean, canvas: CanvasSize): CenterOffset {
  const { width, height } = nodeDimensionsPx(node, isSelected);
  return {
    x: (width / 2 / canvas.width) * 100,
    y: (height / 2 / canvas.height) * 100,
  };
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

export function linkPath(from: LinkPoint, to: LinkPoint): string {
  const midX = (from.x + to.x) / 2;
  return `M ${from.x} ${from.y} C ${midX} ${from.y}, ${midX} ${to.y}, ${to.x} ${to.y}`;
}
