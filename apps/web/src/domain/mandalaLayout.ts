import tokens from '../../design_tokens.json';
import type { TreeBox, TreeLayout } from './treeLayout';
import { canMoveUnder, type IdeaTree } from './treeStructure';

const { cellWidth: CELL_WIDTH, cellHeight: CELL_HEIGHT, cellGap: CELL_GAP, blockGap: BLOCK_GAP } = tokens.tree.mandala;
const COLUMNS = 3;
const MIDDLE = 4;
const SURROUNDING = 8;
const BLOCK_WIDTH = COLUMNS * CELL_WIDTH + (COLUMNS - 1) * CELL_GAP;

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A 3×3 square: one node in the middle and its children around it. */
export interface MandalaBlock {
  /** null where the central node has no child for this square yet. */
  headId: string | null;
  isCenter: boolean;
  frame: Rect;
  middle: Rect;
  empty: Rect[];
}

export interface MandalaLayout extends TreeLayout {
  blocks: MandalaBlock[];
}

/** Children fill the cells in reading order around the middle; from the ninth on they continue in rows below. */
const cellOf = (index: number) => (index < MIDDLE ? index : index + 1);
const blockRows = (children: number) => Math.max(COLUMNS, Math.ceil((children + 1) / COLUMNS));

export function mandalaNodeIds(tree: IdeaTree, centerId: string): Set<string> {
  const children = tree.childrenOf.get(centerId) ?? [];
  return new Set([
    ...(tree.nodeById.has(centerId) ? [centerId] : []),
    ...children,
    ...children.slice(0, SURROUNDING).flatMap((child) => tree.childrenOf.get(child) ?? []),
  ]);
}

/** The node in the middle: the requested one while the selected node is on its grid, else the one above the selection. */
export function mandalaCenter(tree: IdeaTree, requestedId: string | null, selectedId: string): string {
  const requested = requestedId ?? tree.rootId;
  if (mandalaNodeIds(tree, requested).has(selectedId)) return requested;
  return mandalaNodeIds(tree, tree.rootId).has(selectedId) ? tree.rootId : tree.parentOf.get(selectedId) ?? tree.rootId;
}

export function layoutMandala(tree: IdeaTree, centerId: string): MandalaLayout {
  const boxes = new Map<string, TreeBox>();
  const blocks: MandalaBlock[] = [];
  const children = tree.childrenOf.get(centerId) ?? [];
  const heads = Array.from({ length: SURROUNDING + 1 }, (_, block) =>
    block === MIDDLE ? centerId : children[block < MIDDLE ? block : block - 1] ?? null);
  const childrenOf = (head: string | null) => (head === null ? [] : tree.childrenOf.get(head) ?? []);
  const centerDepth = tree.depthOf.get(centerId) ?? 0;

  let top = 0;
  for (let row = 0; row < COLUMNS; row += 1) {
    const rowHeads = heads.slice(row * COLUMNS, (row + 1) * COLUMNS);
    const rows = Math.max(...rowHeads.map((head) => blockRows(childrenOf(head).length)));
    const height = rows * CELL_HEIGHT + (rows - 1) * CELL_GAP;
    rowHeads.forEach((headId, column) => {
      const isCenter = row * COLUMNS + column === MIDDLE;
      const left = column * (BLOCK_WIDTH + BLOCK_GAP);
      const cell = (index: number): Rect => ({
        x: left + (index % COLUMNS) * (CELL_WIDTH + CELL_GAP),
        y: top + Math.floor(index / COLUMNS) * (CELL_HEIGHT + CELL_GAP),
        width: CELL_WIDTH,
        height: CELL_HEIGHT,
      });
      const members = childrenOf(headId);
      const depth = centerDepth + (isCenter ? 1 : 2);
      if (isCenter) boxes.set(centerId, { ...cell(MIDDLE), depth: centerDepth, side: 0, branch: -1 });
      members.forEach((id, index) => boxes.set(id, {
        ...cell(cellOf(index)), depth, side: 1, branch: isCenter ? index : children.indexOf(headId!), inRow: true,
      }));
      blocks.push({
        headId,
        isCenter,
        frame: { x: left, y: top, width: BLOCK_WIDTH, height },
        middle: cell(MIDDLE),
        empty: headId === null ? [] : Array.from({ length: Math.max(0, SURROUNDING - members.length) }, (_, index) => cell(cellOf(members.length + index))),
      });
    });
    top += height + BLOCK_GAP;
  }

  const middle = blocks[MIDDLE].middle;
  const shift = { x: middle.x + CELL_WIDTH / 2, y: middle.y + CELL_HEIGHT / 2 };
  const moved = <T extends Rect>(rect: T): T => ({ ...rect, x: rect.x - shift.x, y: rect.y - shift.y });
  return {
    boxes: new Map([...boxes].map(([id, box]) => [id, moved(box)])),
    columns: [],
    blocks: blocks.map((block) => ({ ...block, frame: moved(block.frame), middle: moved(block.middle), empty: block.empty.map(moved) })),
    bounds: {
      left: -shift.x,
      top: -shift.y,
      right: COLUMNS * BLOCK_WIDTH + (COLUMNS - 1) * BLOCK_GAP - shift.x,
      bottom: top - BLOCK_GAP - shift.y,
    },
  };
}

/** The node whose empty cell lies at a map point, if `draggedId` can go under it. */
export function emptyCellParent(tree: IdeaTree, blocks: MandalaBlock[], draggedId: string, point: { x: number; y: number }): string | null {
  const block = blocks.find(({ empty }) => empty.some((cell) =>
    point.x >= cell.x && point.x <= cell.x + cell.width && point.y >= cell.y && point.y <= cell.y + cell.height));
  return block?.headId && canMoveUnder(tree, draggedId, block.headId) ? block.headId : null;
}
