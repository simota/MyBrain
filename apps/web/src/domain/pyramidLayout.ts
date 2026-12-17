import tokens from '../../design_tokens.json';
import type { NodeSize, TreeBox, TreeLayout } from './treeLayout';
import { stacksLeaves, type IdeaTree } from './treeStructure';

const { levelGap: LEVEL_GAP, siblingGap: SIBLING_GAP, branchGap: BRANCH_GAP, stackIndent: STACK_INDENT } = tokens.tree;

/**
 * Lays the tree out from the top down: each level is a row, and a parent stands over the middle of its
 * children. Branches that end in leaves list them underneath instead, which keeps the map narrow enough to read.
 */
export function layoutPyramid(tree: IdeaTree, visibleIds: ReadonlySet<string>, sizeOf: (id: string) => NodeSize): TreeLayout {
  const boxes = new Map<string, TreeBox>();
  if (!tree.rootId) return { boxes, columns: [], bounds: { left: 0, top: 0, right: 0, bottom: 0 } };

  const visibleChildren = (id: string) => (tree.childrenOf.get(id) ?? []).filter((child) => visibleIds.has(child));
  const gapBetween = (a: string, b: string) =>
    visibleChildren(a).length > 0 || visibleChildren(b).length > 0 ? BRANCH_GAP : SIBLING_GAP;
  const rowWidth = (ids: string[]): number =>
    ids.reduce((sum, id, index) => sum + bandWidth(id) + (index > 0 ? gapBetween(ids[index - 1], id) : 0), 0);
  const bands = new Map<string, number>();
  function bandWidth(id: string): number {
    const cached = bands.get(id);
    if (cached !== undefined) return cached;
    const children = visibleChildren(id);
    const below = stacksLeaves(tree, id)
      ? Math.max(0, ...children.map((child) => STACK_INDENT + sizeOf(child).width))
      : rowWidth(children);
    const width = Math.max(sizeOf(id).width, below);
    bands.set(id, width);
    return width;
  }

  const rowHeights: number[] = [];
  const measureRow = (id: string, depth: number) => {
    rowHeights[depth] = Math.max(rowHeights[depth] ?? 0, sizeOf(id).height);
    if (!stacksLeaves(tree, id)) for (const child of visibleChildren(id)) measureRow(child, depth + 1);
  };
  measureRow(tree.rootId, 0);
  const rowTops = [0];
  for (const height of rowHeights) rowTops.push(rowTops[rowTops.length - 1] + height + LEVEL_GAP);

  function placeRow(id: string, left: number, depth: number, branch: number): number {
    const size = sizeOf(id);
    const band = bandWidth(id);
    const children = visibleChildren(id);
    const stacked = stacksLeaves(tree, id);
    const branchOf = (index: number) => (id === tree.rootId ? tree.childrenOf.get(id)!.indexOf(children[index]) : branch);
    const box: TreeBox = { x: left, y: rowTops[depth], ...size, depth, side: id === tree.rootId ? 0 : 1, branch, inRow: true };
    boxes.set(id, box);

    if (stacked) {
      let top = rowTops[depth + 1];
      children.forEach((child) => {
        const childSize = sizeOf(child);
        boxes.set(child, { x: left + STACK_INDENT, y: top, ...childSize, depth: depth + 1, side: 1, branch });
        top += childSize.height + SIBLING_GAP;
      });
      box.outletX = left + STACK_INDENT / 2;
      return left + size.width / 2;
    }

    let center = left + band / 2;
    if (children.length > 0) {
      let cursor = left + (band - rowWidth(children)) / 2;
      const centers = children.map((child, index) => {
        if (index > 0) cursor += gapBetween(children[index - 1], child);
        const childCenter = placeRow(child, cursor, depth + 1, branchOf(index));
        cursor += bandWidth(child);
        return childCenter;
      });
      center = (centers[0] + centers[centers.length - 1]) / 2;
    }
    box.x = Math.min(Math.max(center - size.width / 2, left), left + band - size.width);
    box.outletX = box.x + size.width / 2;
    return box.outletX;
  }
  const rootCenter = placeRow(tree.rootId, 0, 0, -1);
  const middle = sizeOf(tree.rootId).height / 2;
  for (const box of boxes.values()) {
    box.x -= rootCenter;
    box.y -= middle;
    if (box.outletX !== undefined) box.outletX -= rootCenter;
  }

  const all = [...boxes.values()];
  return {
    boxes,
    columns: [],
    bounds: {
      left: Math.min(...all.map((box) => box.x)),
      top: Math.min(...all.map((box) => box.y)),
      right: Math.max(...all.map((box) => box.x + box.width)),
      bottom: Math.max(...all.map((box) => box.y + box.height)),
    },
  };
}

/** Bracket from under a parent card to the top of a card in the next row, or to the side of a listed leaf. */
export function pyramidLinkPath(parent: TreeBox, child: TreeBox): string {
  const startX = parent.outletX ?? parent.x + parent.width / 2;
  const startY = parent.y + parent.height;
  if (!child.inRow) {
    const endY = child.y + child.height / 2;
    const corner = Math.min(10, child.x - startX);
    return `M ${startX} ${startY} L ${startX} ${endY - corner} Q ${startX} ${endY}, ${startX + corner} ${endY} L ${child.x} ${endY}`;
  }
  const endX = child.x + child.width / 2;
  const barY = child.y - LEVEL_GAP / 2;
  const corner = Math.min(12, Math.abs(endX - startX) / 2);
  const turn = Math.sign(endX - startX);
  return `M ${startX} ${startY} L ${startX} ${barY - corner} Q ${startX} ${barY}, ${startX + corner * turn} ${barY} L ${endX - corner * turn} ${barY} Q ${endX} ${barY}, ${endX} ${barY + corner} L ${endX} ${child.y}`;
}
