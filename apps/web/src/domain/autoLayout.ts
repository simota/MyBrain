import { pointToPosition } from '../components/canvas/MindMapCanvas.geometry';
import { computeNodeDepths } from './depth';
import type { IdeaNode, NodePosition } from './types';

/**
 * Pure, deterministic auto-layout for the idea map.
 *
 * Reads ONLY the parent/child tree (`parentId`, resolved cycle/orphan-safe via `computeNodeDepths`)
 * and the original array order, and returns one `{ left, top }` % position per node. It positions
 * CONFIRMED nodes only — ghost suggestions and custom `connections` are never laid out here.
 *
 * Shape: a tidy top-down tree (Reingold–Tilford-lite). Leaves take successive columns; each parent
 * centres over its children; depth is the vertical band. Multiple roots / standalone nodes (depth 0)
 * are packed into disjoint horizontal column ranges so separate trees never overlap. Output is
 * always `{ left, top }` (never `right`/`bottom`), so re-running on an already-laid-out map is
 * idempotent regardless of a node's previous anchor.
 *
 * The single import from the canvas geometry module is `pointToPosition` — the shared clamp + snap +
 * bounds formatter — reused so auto-layout positions obey exactly the same CANVAS_BOUNDS as drag.
 *
 * Callers apply the result in one batch (one undo entry) and frame it with `fitView`.
 */

// Spacing in logical canvas % (100% ≈ one screenful at zoom 1). COL_STEP clears a normal card
// (~148px on a ~1024px canvas ≈ 14%); ROW_STEP stacks the depth bands; GAP_COLS separates trees.
const COL_STEP = 16;
const ROW_STEP = 14;
const GAP_COLS = 2;
const ORIGIN_Y = 10;

export function computeAutoLayout(nodes: IdeaNode[]): Map<string, NodePosition> {
  const positions = new Map<string, NodePosition>();
  if (nodes.length === 0) return positions;

  const indexOf = new Map(nodes.map((node, index) => [node.id, index]));
  const byIndex = (a: IdeaNode, b: IdeaNode) => (indexOf.get(a.id) ?? 0) - (indexOf.get(b.id) ?? 0);

  // Depth doubles as the row and as the cycle/orphan-safe root test: depth 0 = no / missing /
  // cyclic parent → its own tree root; depth d > 0 always has a real parent exactly one band above.
  const depths = computeNodeDepths(nodes);
  const depthOf = (id: string) => depths.get(id) ?? 0;

  const roots = nodes.filter((node) => depthOf(node.id) === 0).sort(byIndex);
  const childrenOf = new Map<string, IdeaNode[]>();
  for (const node of nodes) {
    if (depthOf(node.id) === 0 || !node.parentId) continue;
    const siblings = childrenOf.get(node.parentId);
    if (siblings) siblings.push(node);
    else childrenOf.set(node.parentId, [node]);
  }
  for (const siblings of childrenOf.values()) siblings.sort(byIndex);

  // Pass 1: assign each node a column. Leaves take the next free column; parents centre over the
  // span of their children. A single cursor shared across roots gives every tree a disjoint range.
  const columns = new Map<string, number>();
  const cursor = { value: 0 };
  const assignColumn = (id: string): number => {
    const children = childrenOf.get(id) ?? [];
    if (children.length === 0) {
      const column = cursor.value;
      cursor.value += 1;
      columns.set(id, column);
      return column;
    }
    const childColumns = children.map((child) => assignColumn(child.id));
    const column = (childColumns[0] + childColumns[childColumns.length - 1]) / 2;
    columns.set(id, column);
    return column;
  };
  roots.forEach((root, index) => {
    if (index > 0) cursor.value += GAP_COLS;
    assignColumn(root.id);
  });

  // Degenerate fallback: if NO node resolved to depth 0 (every node trapped in a parentId cycle —
  // unreachable via the UI, but possible from a corrupted persisted draft), `columns` would stay
  // empty and Pass 2's midColumn would be NaN → "NaN%" positions. Give every still-unplaced node its
  // own column in array order so the output is always finite and non-overlapping.
  for (const node of nodes) {
    if (columns.has(node.id)) continue;
    columns.set(node.id, cursor.value);
    cursor.value += 1;
  }

  // Pass 2: centre the whole forest around left:50% and convert (column, depth) → clamped %.
  let minColumn = Infinity;
  let maxColumn = -Infinity;
  for (const column of columns.values()) {
    if (column < minColumn) minColumn = column;
    if (column > maxColumn) maxColumn = column;
  }
  const midColumn = (minColumn + maxColumn) / 2;

  for (const node of nodes) {
    const column = columns.get(node.id) ?? 0;
    positions.set(
      node.id,
      pointToPosition({
        x: 50 + (column - midColumn) * COL_STEP,
        y: ORIGIN_Y + depthOf(node.id) * ROW_STEP,
      }),
    );
  }

  return positions;
}
