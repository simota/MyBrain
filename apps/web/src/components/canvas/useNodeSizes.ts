import { useLayoutEffect, useState, type RefObject } from 'react';
import type { NodeSize } from '../../domain/treeLayout';
import type { IdeaNode } from '../../domain/types';

/**
 * Rendered size of every card on the canvas, in map px (pan/zoom transforms do not affect it).
 * Read before paint when the drawn cards change, and again whenever a card resizes on its own (an image or
 * font arriving, a title being typed). The map keeps its identity while nothing changed size.
 */
export function useNodeSizes(canvasRef: RefObject<HTMLElement | null>, options: { enabled: boolean; nodes: IdeaNode[]; showDetails: boolean }): ReadonlyMap<string, NodeSize> {
  const { enabled, nodes, showDetails } = options;
  const [sizes, setSizes] = useState<ReadonlyMap<string, NodeSize>>(() => new Map());

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!enabled || !canvas) return undefined;

    const cards = [...canvas.querySelectorAll<HTMLElement>('[data-node-id]')];
    const measure = () => {
      setSizes((current) => {
        const next = new Map<string, NodeSize>();
        for (const card of cards) {
          if (card.offsetWidth > 0) next.set(card.dataset.nodeId!, { width: card.offsetWidth, height: card.offsetHeight });
        }
        const unchanged = next.size === current.size &&
          [...next].every(([id, size]) => current.get(id)?.width === size.width && current.get(id)?.height === size.height);
        return unchanged ? current : next;
      });
    };
    measure();

    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    cards.forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [canvasRef, enabled, nodes, showDetails]);

  return sizes;
}
