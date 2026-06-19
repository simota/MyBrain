/**
 * Custom hook that measures and tracks the visual center of every rendered
 * node and ghost card on the canvas, plus the canvas pixel dimensions.
 *
 * Uses a ResizeObserver so measurements stay current when the canvas resizes,
 * nodes/ghosts are added/removed, the selection changes (focus card is larger),
 * or the pan/zoom viewport shifts.
 */
import { useLayoutEffect, useState, type RefObject } from 'react';
import type { GhostSuggestion, IdeaNode } from '../../domain/types';
import type { Viewport } from './MindMapCanvas.geometry';
import type { CanvasSize, LinkPoint } from './MindMapCanvas.geometry';

interface UseCanvasCentersOptions {
  canvasRef: RefObject<HTMLElement | null>;
  nodes: IdeaNode[];
  visibleGhosts: GhostSuggestion[];
  ghostsExpanded: boolean;
  selectedNodeId: string;
  dragState: unknown;
  viewport: Viewport;
  // Bumped each animation frame while nodes glide to new positions (e.g. the auto-layout reflow),
  // where `nodes`/`viewport` are static but the rendered rects keep moving via a CSS transition —
  // forcing a re-measure per frame so links track the moving cards and settle on the final layout.
  measureTick: number;
}

interface UseCanvasCentersResult {
  canvasSize: CanvasSize | null;
  centers: Map<string, LinkPoint>;
}

export function useCanvasCenters({
  canvasRef,
  nodes,
  visibleGhosts,
  ghostsExpanded,
  selectedNodeId,
  dragState,
  viewport,
  measureTick,
}: UseCanvasCentersOptions): UseCanvasCentersResult {
  // Real measured canvas pixel size; null until first layout.
  const [canvasSize, setCanvasSize] = useState<CanvasSize | null>(null);
  // Measured visual CENTER of each rendered node/ghost, in SVG viewBox units (0–100). Links are
  // drawn between these real centers — not derived from `node.position` — because CSS transforms
  // on `.map-node` (root `translateX(-50%)`, root/focus `scale()`, hover `translateY`) move the
  // card away from its `position`, so only the rendered rect tells us where the card actually is.
  const [centers, setCenters] = useState<Map<string, LinkPoint>>(() => new Map());

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const measure = () => {
      const rect = canvas.getBoundingClientRect();
      // Fall back to a sane size when the canvas hasn't been laid out (e.g. jsdom reports 0×0).
      const width = rect.width > 0 ? rect.width : 1024;
      const height = rect.height > 0 ? rect.height : 768;
      setCanvasSize({ width, height });

      // Convert each measured card center into the SVG viewBox space (preserveAspectRatio="none",
      // so x and y map independently to the canvas width/height).
      const toViewBox = (clientX: number, clientY: number): LinkPoint => ({
        x: ((clientX - rect.left) / width) * 100,
        y: ((clientY - rect.top) / height) * 100,
      });
      const next = new Map<string, LinkPoint>();
      canvas.querySelectorAll<HTMLElement>('[data-node-id], [data-ghost-id]').forEach((element) => {
        const key = element.dataset.nodeId ?? element.dataset.ghostId;
        if (!key) return;
        const box = element.getBoundingClientRect();
        next.set(key, toViewBox(box.left + box.width / 2, box.top + box.height / 2));
      });
      setCenters(next);
    };
    measure();

    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    return () => observer.disconnect();
    // Re-measure whenever the rendered cards can move: node/ghost sets, selection (changes the
    // focused card size), ghost expansion, live drag (the dragged card re-renders each move),
    // pan/zoom (the viewport transform moves every card on screen), and each auto-layout reflow
    // frame (measureTick) while cards glide under a CSS transition with `nodes` otherwise static.
  }, [canvasRef, nodes, visibleGhosts, ghostsExpanded, selectedNodeId, dragState, viewport, measureTick]);

  return { canvasSize, centers };
}
