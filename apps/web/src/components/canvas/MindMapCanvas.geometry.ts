/**
 * Pure geometry helpers and constants for the MindMapCanvas coordinate system.
 *
 * All functions here are stateless and free of React — they operate on plain
 * data types and design tokens so they can be unit-tested in isolation.
 */
import tokens from '../../../design_tokens.json';
import { markdownPlainText } from '../../domain/markdownContent';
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

export type NodeSizingVars = Record<'--node-card-width' | '--node-card-max-width', string>;

// ---------------------------------------------------------------------------
// Viewport types and constants
// ---------------------------------------------------------------------------

// Viewport (pan/zoom) is ephemeral UI state, not part of the persisted map model.
// Zoom-out floor is intentionally low so the map reads as a vast, near-infinite plane.
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 2.5;
// Fit-to-view never magnifies past 1: node cards and type are specified at 1× in the design tokens,
// so framing a small map beyond that only enlarges them past their designed size.
export const FIT_MAX_ZOOM = 1;
// Screen-space margin fit-to-view keeps between the outermost card edges and the canvas edge.
export const FIT_PADDING_PX = 24;
// Multiplicative step for the +/- zoom buttons.
export const ZOOM_BUTTON_STEP = 1.2;
export const FOCUS_ZOOM = 1.5;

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
export function nodeDimensionsPx(node: IdeaNode, isSelected: boolean, options: { showDetails?: boolean } = {}) {
  const base = baseNodeDimensionsPx(node, isSelected);
  return { width: nodeWidthPx(node, isSelected, options), height: base.height };
}

export function nodeSizingVars(node: IdeaNode, isSelected: boolean, options: { showDetails?: boolean } = {}): Partial<NodeSizingVars> {
  const base = baseNodeDimensionsPx(node, isSelected);
  const width = nodeWidthPx(node, isSelected, options);
  if (width <= base.width) return {};
  return {
    '--node-card-width': `${width}px`,
    '--node-card-max-width': `${width}px`,
  };
}

function baseNodeDimensionsPx(node: IdeaNode, isSelected: boolean) {
  if (isSelected) return { width: tokens.node.focused.width, height: tokens.node.focused.height };
  if (node.subitems) return { width: tokens.node.child.width, height: tokens.node.normal.height };
  return { width: tokens.node.normal.width, height: tokens.node.normal.height };
}

function nodeWidthPx(node: IdeaNode, isSelected: boolean, options: { showDetails?: boolean }) {
  const base = baseNodeDimensionsPx(node, isSelected).width;
  if (options.showDetails !== true) return base;

  const detailLines = nodeDetailLines(node, isSelected);
  if (detailLines.length === 0) return base;

  const longestLine = Math.max(...detailLines.map(visualCharLength));
  const totalLength = detailLines.reduce((sum, line) => sum + visualCharLength(line), 0);
  const widthFromLongest = 88 + Math.min(longestLine, 46) * 6.2;
  const widthFromVolume = base + Math.min(96, Math.max(0, totalLength - 40) * 0.45);
  const target = Math.max(base, 184, widthFromLongest, widthFromVolume);

  return Math.ceil(clamp(target, base, maxNodeWidthPx(node, isSelected)));
}

function maxNodeWidthPx(node: IdeaNode, isSelected: boolean) {
  if (isSelected) return 440;
  if (node.subitems) return 400;
  return 380;
}

function nodeDetailLines(node: IdeaNode, _isSelected: boolean) {
  const markdownBody = node.markdownContent?.body.trim();
  const primaryLines = markdownBody
    ? markdownPlainText(markdownBody)
    : [node.description?.trim() ?? ''].filter(Boolean);
  return [...primaryLines, ...(node.subitems ?? [])].filter(Boolean);
}

function visualCharLength(value: string) {
  return Array.from(value.replace(/[#*_`>|[\]()!-]/g, '')).reduce((sum, char) => {
    return sum + (/^[\x00-\x7F]$/.test(char) ? 0.62 : 1);
  }, 0);
}

// Half the node size as a fraction of the MEASURED canvas — the offset from a right/bottom anchor
// back to the node's top-left corner that the drag math operates in.
export function centerOffset(node: IdeaNode, isSelected: boolean, canvas: CanvasSize, options: { showDetails?: boolean } = {}): CenterOffset {
  const { width, height } = nodeDimensionsPx(node, isSelected, options);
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

// Link endpoints are tracked in canvas % (the viewBox space the centers are measured in); the link
// layer draws in canvas px so strokes and dashes keep true, direction-independent px sizes.
export function viewBoxToCanvasPx(point: LinkPoint, size: CanvasSize): LinkPoint {
  return { x: (point.x / 100) * size.width, y: (point.y / 100) * size.height };
}

export function linkPath(from: LinkPoint, to: LinkPoint): string {
  const midX = (from.x + to.x) / 2;
  return `M ${from.x} ${from.y} C ${midX} ${from.y}, ${midX} ${to.y}, ${to.x} ${to.y}`;
}

// ---------------------------------------------------------------------------
// Add-child handle positioning
// ---------------------------------------------------------------------------

// Small vertical gap (px) between the bottom of the selected card and the add-child handle.
// No matching spacing token exists for this value; keep it here as the single source of truth.
const HANDLE_GAP_PX = 6;

// Return the CSS `transform` string that positions the add-child handle centred just below the
// selected node's card. Root uses normal dimensions (centered via translateX(-50%)); all other
// selected nodes render as `.focus` cards anchored at their top-left, so the X offset shifts by
// half the focus width.
//
// For the current design tokens this produces byte-identical output to the previous hardcoded strings:
//   isRoot=true  → 'translate(-50%, 50px)'   (44 + 6)
//   isRoot=false → 'translate(calc(86px - 50%), 62px)'  (172/2 + 6; 56 + 6)
export function addChildHandleTransform(isRoot: boolean, nodeWidthPx = tokens.node.focused.width): string {
  if (isRoot) {
    const yPx = tokens.node.normal.height + HANDLE_GAP_PX;
    return `translate(-50%, ${yPx}px)`;
  }
  const xPx = nodeWidthPx / 2;
  const yPx = tokens.node.focused.height + HANDLE_GAP_PX;
  return `translate(calc(${xPx}px - 50%), ${yPx}px)`;
}

// ---------------------------------------------------------------------------
// Off-screen reveal helpers
// ---------------------------------------------------------------------------
//
// When a node is selected from an off-canvas source (search drawer, Tab cycle,
// next-node jump), the viewport must pan to bring it into view without changing
// zoom. The two helpers below are pure and testable in isolation.

// Margin (in viewBox %) kept from the visible edge so the revealed node is not
// flush against the canvas border.
export const REVEAL_MARGIN = 10;

// Return true when the base-space center `base` is already visible in the current
// viewport — i.e. its on-screen viewBox coordinate is within [REVEAL_MARGIN,
// 100 − REVEAL_MARGIN] on both axes. When true the caller should NOT pan.
export function isNodeVisible(base: LinkPoint, viewport: Viewport, size: CanvasSize): boolean {
  const screen = baseCenterToViewBox(base, viewport, size);
  return (
    screen.x >= REVEAL_MARGIN &&
    screen.x <= 100 - REVEAL_MARGIN &&
    screen.y >= REVEAL_MARGIN &&
    screen.y <= 100 - REVEAL_MARGIN
  );
}

// Compute the pan delta (in canvas pixels) required to centre `base` at viewBox
// (50, 50) — i.e. the visual middle of the canvas — without changing zoom. Returns
// { dx, dy } that should be ADDED to the current `panX`/`panY`.
//
// Derivation: we want baseCenterToViewBox(base, newViewport, size) = {x:50, y:50}.
//   50 = base.x * zoom + (newPanX / width) * 100
//   newPanX = (50 − base.x * zoom) * (width / 100)
//   dx = newPanX − panX
export function panDeltaToCenter(base: LinkPoint, viewport: Viewport, size: CanvasSize): { dx: number; dy: number } {
  const newPanX = (50 - base.x * viewport.zoom) * (size.width / 100);
  const newPanY = (50 - base.y * viewport.zoom) * (size.height / 100);
  return { dx: newPanX - viewport.panX, dy: newPanY - viewport.panY };
}

export function viewportCenteredOn(base: LinkPoint, zoom: number, size: CanvasSize): Viewport {
  const nextZoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
  return {
    zoom: nextZoom,
    panX: (50 - base.x * nextZoom) * (size.width / 100),
    panY: (50 - base.y * nextZoom) * (size.height / 100),
  };
}
