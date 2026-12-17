import tokens from '../../design_tokens.json';
import { canMoveUnder, beforeNext, branchSide, descendantIds, type IdeaTree, type StructureView, type TreeMove, type TreeSide } from './treeStructure';

const { levelGap: LEVEL_GAP, siblingGap: SIBLING_GAP, branchGap: BRANCH_GAP } = tokens.tree;

export interface NodeSize {
  width: number;
  height: number;
}

/** A card's rectangle in map px at 100% zoom; the theme card is centred on (0, 0). */
export interface TreeBox extends NodeSize {
  x: number;
  y: number;
  depth: number;
  /** 0 for the card in the middle; otherwise the direction its branch grows in. */
  side: TreeSide | 0;
  /** Index of the main branch the card belongs to; -1 for the theme. */
  branch: number;
  fan?: number;
  /** The card's siblings lie to its left and right, not above and below it. */
  inRow?: boolean;
  /** Where the links to the children leave a card that has them underneath. */
  outletX?: number;
}

export interface TreeColumn {
  depth: number;
  x: number;
  width: number;
}

export interface TreeLayout {
  boxes: Map<string, TreeBox>;
  /** One entry per level in the logic tree, whose levels share a left edge. Empty in the other views. */
  columns: TreeColumn[];
  bounds: { left: number; top: number; right: number; bottom: number };
}

/**
 * Lays the visible part of the tree out from real card sizes, so cards never overlap however their
 * text wraps. A mind map grows both ways from the theme; a logic tree grows to the right in columns.
 */
export function layoutTree(
  tree: IdeaTree,
  view: 'mindmap' | 'logic',
  visibleIds: ReadonlySet<string>,
  sizeOf: (id: string) => NodeSize,
): TreeLayout {
  const boxes = new Map<string, TreeBox>();
  if (!tree.rootId) return { boxes, columns: [], bounds: { left: 0, top: 0, right: 0, bottom: 0 } };

  const visibleChildren = (id: string) => (tree.childrenOf.get(id) ?? []).filter((child) => visibleIds.has(child));
  const gapBetween = (a: string, b: string) =>
    visibleChildren(a).length > 0 || visibleChildren(b).length > 0 ? BRANCH_GAP : SIBLING_GAP;
  const stackHeight = (ids: string[]): number =>
    ids.reduce((sum, id, index) => sum + bandHeight(id) + (index > 0 ? gapBetween(ids[index - 1], id) : 0), 0);
  const bands = new Map<string, number>();
  function bandHeight(id: string): number {
    const cached = bands.get(id);
    if (cached !== undefined) return cached;
    const height = Math.max(sizeOf(id).height, stackHeight(visibleChildren(id)));
    bands.set(id, height);
    return height;
  }

  const root = tree.nodeById.get(tree.rootId)!;
  const rootSize = sizeOf(tree.rootId);
  const branches = visibleChildren(tree.rootId);
  const branchIndex = new Map((tree.childrenOf.get(tree.rootId) ?? []).map((id, index) => [id, index]));
  const columns = view === 'logic' ? logicColumns(tree, visibleIds, sizeOf) : [];
  boxes.set(tree.rootId, { x: -rootSize.width / 2, y: -rootSize.height / 2, ...rootSize, depth: 0, side: 0, branch: -1 });

  // Places `ids` in consecutive bands from `top` and returns the midpoint of their outer centres.
  function placeStack(ids: string[], top: number, parentBox: TreeBox, side: TreeSide, branch: number): number {
    let cursor = top;
    const centers = ids.map((id, index) => {
      if (index > 0) cursor += gapBetween(ids[index - 1], id);
      const center = placeNode(id, cursor, parentBox, side, branch === -1 ? branchIndex.get(id)! : branch);
      if (view === 'mindmap' && ids.length > 1) {
        boxes.get(id)!.fan = (2 * index) / (ids.length - 1) - 1;
      }
      cursor += bandHeight(id);
      return center;
    });
    return (centers[0] + centers[centers.length - 1]) / 2;
  }

  function placeNode(id: string, top: number, parentBox: TreeBox, side: TreeSide, branch: number): number {
    const size = sizeOf(id);
    const band = bandHeight(id);
    const depth = parentBox.depth + 1;
    const x = view === 'logic'
      ? columns[depth].x
      : side === 1 ? parentBox.x + parentBox.width + LEVEL_GAP : parentBox.x - LEVEL_GAP - size.width;
    const box: TreeBox = { x, y: top + (band - size.height) / 2, ...size, depth, side, branch };
    boxes.set(id, box);
    const children = visibleChildren(id);
    if (children.length > 0) {
      const center = placeStack(children, top + (band - stackHeight(children)) / 2, box, side, branch);
      box.y = Math.min(Math.max(center - size.height / 2, top), top + band - size.height);
    }
    return box.y + size.height / 2;
  }

  const sides: Array<[string[], TreeSide]> = view === 'logic'
    ? [[branches, 1]]
    : ([1, -1] as TreeSide[]).map((side) => [branches.filter((id) => branchSide(root, tree.nodeById.get(id)!) === side), side]);
  for (const [group, side] of sides) {
    if (group.length === 0) continue;
    const center = placeStack(group, 0, boxes.get(tree.rootId)!, side, -1);
    for (const id of group) {
      for (const member of [id, ...descendantIds(tree, id)]) {
        const box = boxes.get(member);
        if (box) box.y -= center;
      }
    }
  }

  const all = [...boxes.values()];
  return {
    boxes,
    columns,
    bounds: {
      left: Math.min(...all.map((box) => box.x)),
      top: Math.min(...all.map((box) => box.y)),
      right: Math.max(...all.map((box) => box.x + box.width)),
      bottom: Math.max(...all.map((box) => box.y + box.height)),
    },
  };
}

function logicColumns(tree: IdeaTree, visibleIds: ReadonlySet<string>, sizeOf: (id: string) => NodeSize): TreeColumn[] {
  const widths: number[] = [];
  for (const id of visibleIds) {
    const depth = tree.depthOf.get(id) ?? 0;
    widths[depth] = Math.max(widths[depth] ?? 0, sizeOf(id).width);
  }
  let x = -sizeOf(tree.rootId).width / 2;
  return widths.map((width, depth) => {
    const column = { depth, x, width };
    x += width + LEVEL_GAP;
    return column;
  });
}

/** Connector from a parent card's edge to its child's: a curve in a mind map, a bracket in a logic tree. */
export function treeLinkPath(view: 'mindmap' | 'logic', parent: TreeBox, child: TreeBox, circuit = false): string {
  const rightward = child.side !== -1;
  const startX = rightward ? parent.x + parent.width : parent.x;
  const endX = rightward ? child.x : child.x + child.width;
  const startY = parent.y + parent.height / 2;
  const endY = child.y + child.height / 2;
  if (view === 'mindmap') {
    const fan = child.fan ?? 0;
    const originY = startY + fan * Math.min(14, parent.height * .22);
    const lane = startX + (endX - startX) * (.64 - .26 * Math.abs(fan));
    const turn = Math.sign(endY - originY);
    const rise = turn * Math.min(circuit ? 10 : 42, Math.abs(endY - originY) / 2);
    const direction = rightward ? 1 : -1;
    if (circuit) {
      const dx = direction * Math.abs(rise);
      return `M ${startX} ${originY} H ${lane - dx} l ${dx} ${rise} V ${endY - rise} l ${dx} ${rise} H ${endX}`;
    }
    const lead = endX - direction * 9;
    const departure = startX + (lane - startX) * .48;
    const approach = lead + (lane - lead) * .48;
    return [
      `M ${startX} ${originY}`,
      `C ${departure} ${originY}, ${lane} ${originY + rise * .32}, ${lane} ${originY + rise}`,
      `V ${endY - rise}`,
      `C ${lane} ${endY - rise * .32}, ${approach} ${endY}, ${lead} ${endY}`,
      `H ${endX}`,
    ].join(' ');
  }
  const trunkX = endX - LEVEL_GAP / 2;
  const corner = Math.min(12, Math.abs(endY - startY) / 2);
  const turn = Math.sign(endY - startY);
  return `M ${startX} ${startY} L ${trunkX - corner} ${startY} Q ${trunkX} ${startY}, ${trunkX} ${startY + corner * turn} L ${trunkX} ${endY - corner * turn} Q ${trunkX} ${endY}, ${trunkX + corner} ${endY} L ${endX} ${endY}`;
}

export interface DropTarget {
  overId: string;
  placement: 'before' | 'after' | 'child';
  move: TreeMove;
}

/** What dropping `draggedId` at a map point would do, or null where a drop changes nothing. */
export function findDropTarget(
  tree: IdeaTree,
  view: Exclude<StructureView, 'free'>,
  boxes: ReadonlyMap<string, TreeBox>,
  draggedId: string,
  point: { x: number; y: number },
): DropTarget | null {
  for (const [id, box] of boxes) {
    if (!canMoveUnder(tree, draggedId, id)) continue;
    // The catch area reaches half-way to the neighbours and, on the open end, into the next level.
    const sideways = view === 'mindmap' || view === 'logic';
    const reachLeft = !sideways ? SIBLING_GAP / 2 : box.side === 1 ? 16 : LEVEL_GAP;
    const reachRight = !sideways ? SIBLING_GAP / 2 : box.side === -1 ? 16 : LEVEL_GAP;
    if (point.x < box.x - reachLeft || point.x > box.x + box.width + reachRight) continue;
    if (point.y < box.y - SIBLING_GAP / 2 || point.y > box.y + box.height + SIBLING_GAP / 2) continue;

    const overCard = point.x >= box.x - 16 && point.x <= box.x + box.width + 16;
    const ratio = box.inRow ? (point.x - box.x) / box.width : (point.y - box.y) / box.height;
    if (box.side === 0 || !overCard || (ratio >= 0.3 && ratio <= 0.7)) {
      const side = view === 'mindmap' && id === tree.rootId ? { side: (point.x >= 0 ? 1 : -1) as TreeSide } : {};
      return { overId: id, placement: 'child', move: { parentId: id, ...side } };
    }
    const parentId = tree.parentOf.get(id)!;
    const siblings = (tree.childrenOf.get(parentId) ?? []).filter((sibling) => sibling !== draggedId);
    const side = view === 'mindmap' && parentId === tree.rootId ? { side: box.side as TreeSide } : {};
    return ratio < 0.3
      ? { overId: id, placement: 'before', move: { parentId, beforeId: id, ...side } }
      : { overId: id, placement: 'after', move: { parentId, ...beforeNext(siblings, id), ...side } };
  }
  return null;
}
