/**
 * Custom hook that measures and tracks the visual center of every rendered
 * node card on the canvas, plus the canvas pixel dimensions.
 *
 * Centers are measured in the VIEWPORT-INDEPENDENT "base" space (the position each card would
 * occupy at the identity viewport). The viewport transform is re-applied analytically per render by
 * the caller, so a pan/zoom frame never forces a DOM re-measure — measurement is driven only by the
 * geometry that actually moves cards relative to each other (node set, selection, live drag, and
 * each auto-layout reflow frame).
 *
 * Uses a ResizeObserver so measurements stay current when the canvas resizes.
 */
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { IdeaNode } from '../../domain/types';
import { viewBoxToBaseCenter, type Viewport } from './MindMapCanvas.geometry';
import type { CanvasSize, LinkPoint } from './MindMapCanvas.geometry';

interface UseCanvasCentersOptions {
  canvasRef: RefObject<HTMLElement | null>;
  nodes: IdeaNode[];
  selectedNodeId: string;
  dragState: unknown;
  viewport: Viewport;
  // Bumped each animation frame while nodes glide to new positions (e.g. the auto-layout reflow),
  // where `nodes`/`viewport` are static but the rendered rects keep moving via a CSS transition —
  // forcing a re-measure per frame so links track the moving cards and settle on the final layout.
  measureTick: number;
  // False where the layout already knows every card's centre; only the canvas is measured then.
  measureCards?: boolean;
}

interface UseCanvasCentersResult {
  canvasSize: CanvasSize | null;
  // Card centers in identity-viewport ("base") viewBox space. The caller re-applies the live
  // viewport transform (via baseCenterToViewBox) to get the on-screen link endpoints.
  baseCenters: Map<string, LinkPoint>;
}

export function useCanvasCenters({
  canvasRef,
  nodes,
  selectedNodeId,
  dragState,
  viewport,
  measureTick,
  measureCards = true,
}: UseCanvasCentersOptions): UseCanvasCentersResult {
  // Real measured canvas pixel size; null until first layout.
  const [canvasSize, setCanvasSize] = useState<CanvasSize | null>(null);
  // Measured visual CENTER of each rendered node in IDENTITY-viewport viewBox units (0–100).
  // Links are drawn between these real centers — not derived from `node.position` — because CSS
  // transforms on `.map-node` (root `translateX(-50%)`, root/focus `scale()`, hover `translateY`)
  // move the card away from its `position`, so only the rendered rect tells us where the card is.
  // The measured rect already includes the active VIEWPORT transform, so it is normalised back to
  // base space (viewBoxToBaseCenter) at measure time using the viewport read live from the ref.
  const [baseCenters, setBaseCenters] = useState<Map<string, LinkPoint>>(() => new Map());

  // Latest viewport, read inside `measure` without making it an effect dependency — a pan/zoom must
  // not re-run the (DOM-reading) measure, only update the value used to normalise future measures.
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const measure = () => {
      const rect = canvas.getBoundingClientRect();
      // Fall back to a sane size when the canvas hasn't been laid out (e.g. jsdom reports 0×0).
      const width = rect.width > 0 ? rect.width : 1024;
      const height = rect.height > 0 ? rect.height : 768;
      const size: CanvasSize = { width, height };
      setCanvasSize((current) => current?.width === width && current.height === height ? current : size);
      if (!measureCards) return;

      const activeViewport = viewportRef.current;
      // Convert each measured card center into SVG viewBox space (preserveAspectRatio="none", so x
      // and y map independently to width/height), then strip the active viewport transform so the
      // stored center is viewport-independent. The caller re-applies the live viewport per render.
      const toBase = (clientX: number, clientY: number): LinkPoint =>
        viewBoxToBaseCenter(
          { x: ((clientX - rect.left) / width) * 100, y: ((clientY - rect.top) / height) * 100 },
          activeViewport,
          size,
        );
      const next = new Map<string, LinkPoint>();
      canvas.querySelectorAll<HTMLElement>('[data-node-id]').forEach((element) => {
        const key = element.dataset.nodeId;
        if (!key) return;
        const box = element.getBoundingClientRect();
        next.set(key, toBase(box.left + box.width / 2, box.top + box.height / 2));
      });
      setBaseCenters(next);
    };
    measure();

    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    return () => observer.disconnect();
    // Re-measure whenever the rendered cards move RELATIVE to each other: node set, selection
    // (changes the focused card size), live drag (the dragged card re-renders each move), and each
    // auto-layout reflow frame (measureTick) while cards glide under a CSS transition. The viewport
    // (pan/zoom) is deliberately NOT a dependency — it moves every card uniformly and is re-applied
    // analytically by the caller, so it needs no DOM re-measure.
    // Without card measurements none of those matter, so they are held constant.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, measureCards ? [canvasRef, true, nodes, selectedNodeId, dragState, measureTick] : [canvasRef, false, null, null, null, null]);

  return { canvasSize, baseCenters };
}
