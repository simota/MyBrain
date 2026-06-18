import type { GhostSuggestion, IdeaNode } from './types';

// Depth = distance from a root along the parentId chain. A node with no parent (the central root or
// a standalone idea) is depth 0; each parent hop adds 1. Used to drive the per-level node colouring.
//
// Resolution is memoised and cycle-safe: a parentId that points at a missing node, or a chain that
// loops back on itself, resolves to 0 rather than recursing forever.
export function computeNodeDepths(nodes: IdeaNode[]): Map<string, number> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const depths = new Map<string, number>();

  function depthOf(id: string, seen: Set<string>): number {
    const cached = depths.get(id);
    if (cached !== undefined) return cached;

    const node = byId.get(id);
    const parentId = node?.parentId;
    if (!node || !parentId || !byId.has(parentId) || seen.has(id)) {
      depths.set(id, 0);
      return 0;
    }

    seen.add(id);
    const depth = depthOf(parentId, seen) + 1;
    depths.set(id, depth);
    return depth;
  }

  for (const node of nodes) depthOf(node.id, new Set());
  return depths;
}

// A ghost is a candidate child of its parent, so it sits one level below it.
export function ghostDepth(ghost: GhostSuggestion, nodeDepths: Map<string, number>): number {
  return (nodeDepths.get(ghost.parentId) ?? 0) + 1;
}
