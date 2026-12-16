import { positionToCanvasPoint } from './nodePosition';
import { isRootNode } from './nodeContent';
import type { IdeaNode } from './types';

/** How the same parent/child data is drawn. `free` is the only view that uses stored positions. */
export type StructureView = 'mindmap' | 'logic' | 'free';
export type TreeSide = -1 | 1;

export interface IdeaTree {
  rootId: string;
  /** Effective children in document order; parentless nodes other than the root sit on its first level. */
  childrenOf: Map<string, string[]>;
  parentOf: Map<string, string>;
  depthOf: Map<string, number>;
  /** Nodes drawn on the first level although the document gives them no parent. */
  floatingIds: Set<string>;
  nodeById: Map<string, IdeaNode>;
}

/** Where a node goes inside the tree. `beforeId` omitted means "last child". */
export interface TreeMove {
  parentId: string;
  beforeId?: string;
  side?: TreeSide;
}

export function buildTree(nodes: IdeaNode[]): IdeaTree {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const isTopLevel = (node: IdeaNode) => !node.parentId || !nodeById.has(node.parentId);
  const root = nodes.find((node) => isTopLevel(node) && isRootNode(node)) ?? nodes.find(isTopLevel) ?? nodes[0];
  const rootId = root?.id ?? '';
  const childrenOf = new Map<string, string[]>();
  const parentOf = new Map<string, string>();
  const floatingIds = new Set<string>();

  for (const node of nodes) {
    if (node.id === rootId) continue;
    const floating = isTopLevel(node);
    const parentId = floating ? rootId : node.parentId!;
    if (floating) floatingIds.add(node.id);
    parentOf.set(node.id, parentId);
    const siblings = childrenOf.get(parentId);
    if (siblings) siblings.push(node.id);
    else childrenOf.set(parentId, [node.id]);
  }

  const depthOf = new Map<string, number>();
  const visit = (id: string, depth: number) => {
    depthOf.set(id, depth);
    for (const child of childrenOf.get(id) ?? []) visit(child, depth + 1);
  };
  if (root) visit(rootId, 0);
  return { rootId, childrenOf, parentOf, depthOf, floatingIds, nodeById };
}

export function descendantIds(tree: IdeaTree, id: string): string[] {
  return (tree.childrenOf.get(id) ?? []).flatMap((child) => [child, ...descendantIds(tree, child)]);
}

/** Ancestors from the root down to the direct parent. */
export function ancestorIds(tree: IdeaTree, id: string): string[] {
  const path: string[] = [];
  for (let parent = tree.parentOf.get(id); parent !== undefined; parent = tree.parentOf.get(parent)) path.unshift(parent);
  return path;
}

/** Depth-first reading order, as an outline lists the tree. */
export function outlineOrder(tree: IdeaTree): string[] {
  return tree.rootId ? [tree.rootId, ...descendantIds(tree, tree.rootId)] : [];
}

/**
 * Nodes to draw: those within `maxDepth` and outside every collapsed branch. The path to
 * `selectedId` always stays visible so the current focus of thought is never filtered away.
 */
export function visibleNodeIds(
  tree: IdeaTree,
  options: { collapsedIds: ReadonlySet<string>; maxDepth: number; selectedId: string },
): Set<string> {
  const visible = new Set<string>();
  const visit = (id: string) => {
    if ((tree.depthOf.get(id) ?? 0) > options.maxDepth) return;
    visible.add(id);
    if (options.collapsedIds.has(id)) return;
    for (const child of tree.childrenOf.get(id) ?? []) visit(child);
  };
  if (tree.rootId) visit(tree.rootId);
  for (const id of [...ancestorIds(tree, options.selectedId), options.selectedId]) {
    if (tree.depthOf.has(id)) visible.add(id);
  }
  return visible;
}

/**
 * The side of the theme a main branch grows on. It follows the stored position, so it survives
 * reloads, matches the other clients, and adding a branch never makes an existing one jump across.
 */
export function branchSide(root: IdeaNode, branch: IdeaNode): TreeSide {
  const xOf = (node: IdeaNode) => positionToCanvasPoint(node.position, { x: 0, y: 0 }).x;
  return xOf(branch) >= xOf(root) ? 1 : -1;
}

/** Side of the theme a node is drawn on; undefined for the theme itself. */
export function nodeSide(tree: IdeaTree, id: string): TreeSide | undefined {
  if (id === tree.rootId) return undefined;
  const branchId = ancestorIds(tree, id)[1] ?? id;
  return branchSide(tree.nodeById.get(tree.rootId)!, tree.nodeById.get(branchId)!);
}

export function canMoveUnder(tree: IdeaTree, id: string, parentId: string): boolean {
  return id !== tree.rootId && id !== parentId && tree.nodeById.has(parentId) && !ancestorIds(tree, parentId).includes(id);
}

export type Direction = 'up' | 'down' | 'left' | 'right';

/** Alt+arrow restructuring: reorder among siblings, promote toward the theme, or demote away from it. */
export function keyboardMove(tree: IdeaTree, view: StructureView, id: string, direction: Direction): TreeMove | null {
  const parentId = tree.parentOf.get(id);
  if (parentId === undefined) return null;
  const twoSided = view === 'mindmap';
  const side = twoSided ? nodeSide(tree, id)! : 1;
  const onFirstLevel = parentId === tree.rootId;
  const siblings = (tree.childrenOf.get(parentId) ?? []).filter(
    (sibling) => !twoSided || !onFirstLevel || nodeSide(tree, sibling) === side,
  );
  const index = siblings.indexOf(id);
  const keepSide = twoSided && onFirstLevel ? { side } : {};

  if (direction === 'up') return index > 0 ? { parentId, beforeId: siblings[index - 1], ...keepSide } : null;
  if (direction === 'down') {
    return index < siblings.length - 1 ? { parentId, ...beforeNext(siblings, siblings[index + 1]), ...keepSide } : null;
  }

  const outward = (direction === 'right') === (side === 1);
  if (outward) return index > 0 ? { parentId: siblings[index - 1] } : null;
  if (onFirstLevel) return twoSided ? { parentId, side: side === 1 ? -1 : 1 } : null;
  const grandParentId = tree.parentOf.get(parentId)!;
  return {
    parentId: grandParentId,
    ...beforeNext(tree.childrenOf.get(grandParentId) ?? [], parentId),
    ...(twoSided && grandParentId === tree.rootId ? { side } : {}),
  };
}

/** Insertion point right after `id`: before its next sibling, or at the end. */
export function beforeNext(siblings: string[], id: string): { beforeId?: string } {
  const next = siblings[siblings.indexOf(id) + 1];
  return next === undefined ? {} : { beforeId: next };
}

/**
 * Arrow-key selection by what is on screen: left/right follow the branch toward a child or the
 * parent, up/down step through the cards of the same level, across branches.
 */
export function navigate(
  tree: IdeaTree,
  points: ReadonlyMap<string, { x: number; y: number }>,
  id: string,
  direction: Direction,
): string | null {
  const from = points.get(id);
  if (!from) return null;

  if (direction === 'left' || direction === 'right') {
    const sign = direction === 'right' ? 1 : -1;
    const lies = (other: string) => {
      const point = points.get(other);
      return point !== undefined && (point.x - from.x) * sign > 0;
    };
    const children = (tree.childrenOf.get(id) ?? []).filter(lies);
    if (children.length > 0) return nearest(children, (child) => Math.abs(points.get(child)!.y - from.y));
    const parentId = tree.parentOf.get(id);
    return parentId !== undefined && lies(parentId) ? parentId : null;
  }

  const sign = direction === 'down' ? 1 : -1;
  const depth = tree.depthOf.get(id);
  const candidates = [...points.keys()].filter(
    (other) => other !== id && tree.depthOf.get(other) === depth && (points.get(other)!.y - from.y) * sign > 0,
  );
  // Horizontal distance weighs more, so the step stays on the same side of a two-sided map.
  return nearest(candidates, (other) => Math.abs(points.get(other)!.y - from.y) + 2 * Math.abs(points.get(other)!.x - from.x));
}

function nearest(ids: string[], distance: (id: string) => number): string | null {
  let best: string | null = null;
  for (const id of ids) if (best === null || distance(id) < distance(best)) best = id;
  return best;
}
