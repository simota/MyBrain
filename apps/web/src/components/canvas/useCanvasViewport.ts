/**
 * Custom hook that owns all viewport (pan/zoom) state for the canvas.
 *
 * Returns the current Viewport, isPanning flag, panStateRef, and all
 * pointer/wheel handlers for pan and zoom. The canvasRef must be provided
 * by the caller (MindMapCanvas) so this hook does not own the DOM ref.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import tokens from '../../../design_tokens.json';
import type { TreeLayout } from '../../domain/treeLayout';
import { type IdeaNode } from '../../domain/types';
import {
  IDENTITY_VIEWPORT,
  FIT_MAX_ZOOM,
  FIT_PADDING_PX,
  FOCUS_ZOOM,
  MIN_ZOOM,
  clamp,
  centerOffset,
  rendersAsFocused,
  isNodeVisible,
  panDeltaToCenter,
  positionToCanvasPoint,
  viewportCenteredOn,
  zoomToward,
  type CanvasSize,
  type LinkPoint,
  type Viewport,
} from './MindMapCanvas.geometry';

export type FocusViewportMode = 'off' | 'center' | 'focus';

interface UseCanvasViewportOptions {
  canvasRef: RefObject<HTMLElement | null>;
  nodes: IdeaNode[];
  selectedNodeId: string;
  showDetails: boolean;
  // Extent of an auto-arranged tree in map px. When given, fit-to-view frames it instead of the
  // nodes' stored positions.
  treeBounds?: TreeLayout['bounds'] | null;
}

interface UseCanvasViewportResult {
  viewport: Viewport;
  focusMode: FocusViewportMode;
  isPanning: boolean;
  // True while the view is moving by itself toward a target (zooming, fitting, focusing).
  isGliding: boolean;
  panStateRef: RefObject<{
    pointerId: number;
    startX: number;
    startY: number;
    originPanX: number;
    originPanY: number;
  } | null>;
  handleZoomButton: (factor: number) => void;
  resetZoom: () => void;
  // `keepReadable` is the map-px point to centre on when framing everything would make text illegible.
  fitView: (options?: { keepReadable?: { x: number; y: number }; animate?: boolean }) => void;
  cycleFocusMode: (selectedBase?: LinkPoint | null) => void;
  // Pan the viewport so that `base` (identity-space center) is centred on screen,
  // but only when it is currently off-screen. No-ops when already visible.
  revealNode: (base: LinkPoint) => void;
  // Pan just far enough to bring a map-px rectangle fully on screen.
  revealBox: (box: { x: number; y: number; width: number; height: number }) => void;
  // Bring a map-px point to the middle at the current zoom, as far as the tree's own edges allow.
  recenter: (point: { x: number; y: number }) => void;
  focusNode: (base: LinkPoint, mode?: FocusViewportMode) => void;
  handleCanvasPointerDown: (event: PointerEvent<HTMLElement>) => void;
  handleCanvasPointerMove: (event: PointerEvent<HTMLElement>) => void;
  handleCanvasPointerEnd: (event: PointerEvent<HTMLElement>) => void;
}

// Side sheets (outline, memo, settings, export) float over the canvas instead of narrowing it, so the
// part of the map under them cannot be seen. Framing and revealing aim at the uncovered part, unless
// what is left is too narrow to be worth it (a phone), where the sheet is closed to get back to the map.
const MIN_UNCOVERED_WIDTH = 360;

export function uncoveredInsets(canvas: HTMLElement | null, rect: { left: number; right: number; top: number; bottom: number; width: number }) {
  let left = 0;
  let right = 0;
  canvas?.parentElement?.querySelectorAll<HTMLElement>(':scope > [data-covers-canvas]').forEach((sheet) => {
    const box = sheet.getBoundingClientRect();
    if (box.width === 0 || box.bottom <= rect.top || box.top >= rect.bottom || box.right <= rect.left || box.left >= rect.right) return;
    if (box.left <= rect.left + 1) left = Math.max(left, box.right - rect.left);
    else if (box.right >= rect.right - 1) right = Math.max(right, rect.right - box.left);
  });
  return rect.width - left - right < MIN_UNCOVERED_WIDTH ? { left: 0, right: 0 } : { left, right };
}

export function useCanvasViewport({ canvasRef, nodes, selectedNodeId, showDetails, treeBounds }: UseCanvasViewportOptions): UseCanvasViewportResult {
  const [viewport, setViewport] = useState<Viewport>(IDENTITY_VIEWPORT);
  const displayed = useRef(viewport);
  useLayoutEffect(() => { displayed.current = viewport; }, [viewport]);
  const motion = useRef<{ target: Viewport; frame: number; lastTick: number } | null>(null);
  const [isGliding, setIsGliding] = useState(false);
  const stopMotion = useCallback(() => {
    if (motion.current) cancelAnimationFrame(motion.current.frame);
    motion.current = null;
    setIsGliding(false);
  }, []);

  const glide = useCallback((target: Viewport, duration: number) => {
    const start = motion.current?.lastTick ?? performance.now();
    if (motion.current) cancelAnimationFrame(motion.current.frame);
    motion.current = null;
    const from = displayed.current;
    if (!duration || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      displayed.current = target;
      setIsGliding(false);
      setViewport(target);
      return;
    }
    if (from.zoom === target.zoom && from.panX === target.panX && from.panY === target.panY) {
      setIsGliding(false);
      return;
    }
    function tick(now: number) {
      const t = clamp((now - start) / duration, 0, 1);
      if (t === 1) {
        motion.current = null;
        setIsGliding(false);
        setViewport(target);
        return;
      }
      setIsGliding(true);
      const progress = 1 - (1 - t) ** 3;
      const mix = (a: number, b: number) => a + (b - a) * progress;
      setViewport({
        zoom: mix(from.zoom, target.zoom),
        panX: mix(from.panX, target.panX),
        panY: mix(from.panY, target.panY),
      });
      motion.current = { target, frame: requestAnimationFrame(tick), lastTick: now };
    }
    motion.current = { target, frame: requestAnimationFrame(tick), lastTick: start };
  }, [stopMotion]);

  const zoomAt = useCallback((factor: number, x: number, y: number, duration: number) => {
    const base = motion.current?.target ?? displayed.current;
    glide(zoomToward(base, factor, x, y), duration);
  }, [glide]);
  const [focusMode, setFocusMode] = useState<FocusViewportMode>('off');
  const [isPanning, setIsPanning] = useState(false);
  const panStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originPanX: number;
    originPanY: number;
  } | null>(null);

  // Wheel input: a plain scroll/swipe pans the map, while ctrl/⌘ + wheel (which is also what the
  // browser reports for a trackpad pinch) zooms toward the pointer. Registered as a native,
  // non-passive listener so preventDefault can stop the page from scrolling.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const handleWheel = (event: globalThis.WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-event.deltaY * 0.0015);
        zoomAt(factor, event.clientX - rect.left, event.clientY - rect.top, 95);
      } else {
        stopMotion();
        setViewport((current) => ({ ...current, panX: current.panX - event.deltaX, panY: current.panY - event.deltaY }));
      }
    };

    const interrupt = (event: globalThis.PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest('.canvas-zoom-controls'))) stopMotion();
    };
    canvas.addEventListener('pointerdown', interrupt, true);
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      stopMotion();
      canvas.removeEventListener('pointerdown', interrupt, true);
      canvas.removeEventListener('wheel', handleWheel);
    };
  }, [canvasRef, stopMotion, zoomAt]);

  // +/- buttons zoom toward the canvas center.
  function handleZoomButton(factor: number) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    zoomAt(factor, rect.width / 2, rect.height / 2, 220);
  }

  function resetZoom() {
    handleZoomButton(1 / (motion.current?.target ?? displayed.current).zoom);
  }

  // The closest centre to `point` that leaves no blank side: where the tree reaches past the screen,
  // its edge is drawn no further in than the fit inset; where it does not, it sits in the middle.
  function heldInside(point: { x: number; y: number }, zoom: number, rect: CanvasSize, covered = { left: 0, right: 0 }) {
    if (!treeBounds) return point;
    const { inline, top, bottom } = tokens.tree.fitInset;
    const hold = (value: number, start: number, end: number, visible: number) => {
      const half = visible / zoom / 2;
      return end - start <= half * 2 ? (start + end) / 2 : clamp(value, start + half, end - half);
    };
    return {
      x: hold(point.x, treeBounds.left, treeBounds.right, rect.width - covered.left - covered.right - 2 * inline),
      y: hold(point.y, treeBounds.top, treeBounds.bottom, rect.height - top - bottom),
    };
  }

  // Frame every node card within the viewport — the "go back to my content" action for a canvas where
  // nodes can be spread far across the plane. Card positions come from the model, not the DOM, because
  // this also runs right after auto-layout while cards are still gliding into place; card sizes come
  // from the rendered layout box (unaffected by the glide or by viewport transforms), with the model
  // size for a card not rendered yet. Falls back to the identity viewport when there is nothing to fit.
  function fitView(options: { keepReadable?: { x: number; y: number }; animate?: boolean } = {}) {
    const duration = options.animate ? 320 : 0;
    const canvas = canvasRef.current;
    const rect = canvas?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0 || nodes.length === 0) {
      glide(IDENTITY_VIEWPORT, 0);
      return;
    }

    if (treeBounds) {
      const spanWidth = Math.max(treeBounds.right - treeBounds.left, 1);
      const spanHeight = Math.max(treeBounds.bottom - treeBounds.top, 1);
      // Keep clear of the controls floating over the canvas's top and bottom edges, and of open sheets.
      const { inline, top, bottom } = tokens.tree.fitInset;
      const covered = uncoveredInsets(canvas, rect);
      const visibleWidth = rect.width - covered.left - covered.right;
      const fitting = Math.min((visibleWidth - inline * 2) / spanWidth, (rect.height - top - bottom) / spanHeight);
      // Opening a large map at a size nobody can read helps no one: show the part being worked on instead.
      const center = options.keepReadable && fitting < tokens.tree.readableZoom
        ? { zoom: tokens.tree.readableZoom, ...heldInside(options.keepReadable, tokens.tree.readableZoom, rect, covered) }
        : { zoom: clamp(fitting, MIN_ZOOM, FIT_MAX_ZOOM), x: (treeBounds.left + treeBounds.right) / 2, y: (treeBounds.top + treeBounds.bottom) / 2 };
      glide({
        zoom: center.zoom,
        panX: covered.left + visibleWidth / 2 - center.x * center.zoom,
        panY: (rect.height + top - bottom) / 2 - center.y * center.zoom,
      }, duration);
      return;
    }

    const fallbackCanvas = { width: rect.width > 0 ? rect.width : 1024, height: rect.height > 0 ? rect.height : 768 };

    const renderedCards = new Map<string, HTMLElement>();
    canvas?.querySelectorAll<HTMLElement>('[data-node-id]').forEach((element) => {
      if (element.dataset.nodeId) renderedCards.set(element.dataset.nodeId, element);
    });

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of nodes) {
      const offset = centerOffset(node, rendersAsFocused(node, selectedNodeId), fallbackCanvas, { showDetails });
      const { x, y } = positionToCanvasPoint(node.position, offset);
      const card = renderedCards.get(node.id);
      const width = card?.offsetWidth ? (card.offsetWidth / fallbackCanvas.width) * 100 : offset.x * 2;
      const height = card?.offsetHeight ? (card.offsetHeight / fallbackCanvas.height) * 100 : offset.y * 2;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x + width);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y + height);
    }

    // The padding is screen pixels, so it stays constant however far the fit zooms out.
    const availableWidth = Math.max(fallbackCanvas.width - FIT_PADDING_PX * 2, 1);
    const availableHeight = Math.max(fallbackCanvas.height - FIT_PADDING_PX * 2, 1);
    const spanWidth = ((maxX - minX) / 100) * fallbackCanvas.width;
    const spanHeight = ((maxY - minY) / 100) * fallbackCanvas.height;
    const zoom = clamp(Math.min(availableWidth / spanWidth, availableHeight / spanHeight), MIN_ZOOM, FIT_MAX_ZOOM);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    glide({
      zoom,
      panX: rect.width / 2 - (centerX / 100) * rect.width * zoom,
      panY: rect.height / 2 - (centerY / 100) * rect.height * zoom,
    }, duration);
  }

  // Pan to centre `base` only when it is currently off-screen. Zoom is unchanged.
  function revealNode(base: LinkPoint) {
    stopMotion();
    const canvas = canvasRef.current;
    const rect = canvas?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;

    const size = { width: rect.width, height: rect.height };
    setViewport((current) => {
      if (isNodeVisible(base, current, size)) return current;
      const { dx, dy } = panDeltaToCenter(base, current, size);
      return { ...current, panX: current.panX + dx, panY: current.panY + dy };
    });
  }

  function revealBox(box: { x: number; y: number; width: number; height: number }) {
    stopMotion();
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const covered = uncoveredInsets(canvasRef.current, rect);

    const shift = (start: number, length: number, limit: number) => {
      const margin = Math.min(tokens.tree.revealMargin, Math.max((limit - length) / 2, 0));
      if (start < margin) return margin - start;
      if (start + length > limit - margin) return limit - margin - start - length;
      return 0;
    };
    setViewport((current) => {
      const dx = shift(box.x * current.zoom + current.panX - covered.left, box.width * current.zoom, rect.width - covered.left - covered.right);
      const dy = shift(box.y * current.zoom + current.panY, box.height * current.zoom, rect.height);
      return dx === 0 && dy === 0 ? current : { ...current, panX: current.panX + dx, panY: current.panY + dy };
    });
  }

  function recenter(point: { x: number; y: number }) {
    stopMotion();
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    const { top, bottom } = tokens.tree.fitInset;
    const covered = uncoveredInsets(canvasRef.current, rect);
    setViewport((current) => {
      const center = heldInside(point, current.zoom, rect, covered);
      return {
        ...current,
        panX: covered.left + (rect.width - covered.left - covered.right) / 2 - center.x * current.zoom,
        panY: (rect.height + top - bottom) / 2 - center.y * current.zoom,
      };
    });
  }

  function focusNode(base: LinkPoint, mode = focusMode) {
    const canvas = canvasRef.current;
    const rect = canvas?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0 || mode === 'off') return;

    const size = { width: rect.width, height: rect.height };
    const covered = uncoveredInsets(canvas, rect);
    const offset = (covered.left - covered.right) / 2;
    if (mode === 'focus') {
      const target = viewportCenteredOn(base, FOCUS_ZOOM, size);
      glide({ ...target, panX: target.panX + offset }, 280);
      return;
    }
    stopMotion();
    setViewport((current) => {
      const { dx, dy } = panDeltaToCenter(base, current, size);
      return { ...current, panX: current.panX + dx + offset, panY: current.panY + dy };
    });
  }

  function cycleFocusMode(selectedBase?: LinkPoint | null) {
    const next: FocusViewportMode = focusMode === 'off' ? 'center' : focusMode === 'center' ? 'focus' : 'off';
    setFocusMode(next);
    if (selectedBase) focusNode(selectedBase, next);
  }

  function handleCanvasPointerDown(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    // Only empty canvas starts a pan — let nodes and overlay controls keep their own
    // pointer behaviour (the pointerdown bubbles here from them too).
    const target = event.target as HTMLElement;
    if (target.closest('[data-node-id], button, .node-context-menu, .connection-hint')) {
      return;
    }

    panStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originPanX: viewport.panX,
      originPanY: viewport.panY,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setIsPanning(true);
  }

  function handleCanvasPointerMove(event: PointerEvent<HTMLElement>) {
    const pan = panStateRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;

    setViewport((current) => ({
      ...current,
      panX: pan.originPanX + (event.clientX - pan.startX),
      panY: pan.originPanY + (event.clientY - pan.startY),
    }));
  }

  function handleCanvasPointerEnd(event: PointerEvent<HTMLElement>) {
    const pan = panStateRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;

    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    panStateRef.current = null;
    setIsPanning(false);
  }

  return {
    viewport,
    focusMode,
    isPanning,
    isGliding,
    panStateRef,
    handleZoomButton,
    resetZoom,
    fitView,
    cycleFocusMode,
    revealNode,
    revealBox,
    recenter,
    focusNode,
    handleCanvasPointerDown,
    handleCanvasPointerMove,
    handleCanvasPointerEnd,
  };
}
