import { pointToPosition, positionToCanvasPoint } from './nodePosition';
import { computeAutoLayoutWasm, preloadAutoLayoutWasm } from './autoLayoutWasm';
import { computeNodeDepths } from './depth';
import { markdownPlainText } from './markdownContent';
import { isRootNode } from './nodeContent';
import type { IdeaNode, NodePosition } from './types';

export interface AutoLayoutOptions {
  showDetails?: boolean;
}

/**
 * Pure, deterministic radial (bilateral) mind-map auto-layout for the idea map.
 *
 * Reads ONLY the parent/child tree (`parentId`, resolved cycle/orphan-safe via `computeNodeDepths`),
 * the original array order, and each node's rendered HEIGHT (driven by its subitem count), and
 * returns one `{ left, top }` % position per node. Custom `connections` are never laid out here.
 *
 * Shape: a balanced, two-sided horizontal mind-map. The theme sits at the CENTRE; its first-level
 * branches radiate to the LEFT and RIGHT (split to balance each side's vertical extent). Each branch
 * then grows horizontally AWAY from the centre — right-side subtrees extend rightward (columns +1,
 * +2, …), left-side subtrees extend leftward (columns −1, −2, …) — and siblings stack VERTICALLY.
 * Every node is packed into a vertical band sized to its own rendered height, so tall cards (those
 * carrying subitems) reserve the room they actually occupy and never overlap their neighbours; a
 * parent is centred over the vertical span of its children (Reingold–Tilford-lite, two-sided +
 * variable row height). The result reads as radiating from the centre while each branch extends
 * horizontally.
 *
 * Centre: the theme node (the sole root, else the designated structural root node) owns the
 * middle, and every OTHER root is adopted onto its first level. When there is no theme node, the
 * roots themselves are the first-level branches split around a virtual centre point.
 *
 * Positions are written with `pointToPosition` (domain/nodePosition) — the shared clamp + snap +
 * bounds formatter — reused so auto-layout positions obey exactly the same CANVAS_BOUNDS as drag, and
 * always emit `{ left, top }` (never `right`/`bottom`) so re-running on an already-laid-out map is
 * idempotent regardless of a node's previous anchor.
 *
 * Callers apply the result in one batch (one undo entry) and frame it with `fitView`.
 */

// Spacing in logical canvas % (100% ≈ one screenful at zoom 1). COL_STEP is the horizontal gap
// between depth columns. It needs to clear wide text cards and the focused centre card, whose visual
// width is larger than the nominal token width once Japanese text wraps.
const COL_STEP = 40;
// Vertical gap left between two stacked cards, on top of each card's own height. Also absorbs the
// extra line a wrapping description can add (height is modelled from subitems only).
const GAP_PCT = 8;
// Extra vertical gap between sibling branch subtrees on the same side. Only inserted next to a branch
// that has children — two single-card branches read fine at the plain GAP_PCT pitch, and padding every
// leaf branch inflates the vertical extent until fit-to-view shrinks labels below legibility.
const BRANCH_GAP_PCT = 14;

// Rendered card height model, in px, matching the CSS (App.css `.map-node`): a base card with no
// subitems is the ~56px min-height (title + description/placeholder + padding); every subitem adds a
// ~20px bullet row (18px line + 2px list gap, measured in the rendered card). Converted to canvas % via REF_CANVAS_PX so a normal
// card's row pitch (height + GAP) lands near a comfortable spacing.
const NODE_BASE_PX = 56;
const NODE_SUBITEM_PX = 20;
const MARKDOWN_LINE_PX = 14;
const MAX_MARKDOWN_EXTRA_PX = 168;
const MARKDOWN_WRAP_CHARS = 28;
const REF_CANVAS_PX = 700;

// Rendered card height in canvas %, driven by subitem count. Exported so layout tests can assert
// that stacked cards' vertical bands [top, top + height] are genuinely disjoint.
export function heightPctOf(node: IdeaNode, options: AutoLayoutOptions = {}): number {
  const showDetails = options.showDetails !== false;
  const subitems = showDetails ? node.subitems?.length ?? 0 : 0;
  const markdownExtraPx = showDetails ? Math.min(markdownVisualLineCount(node) * MARKDOWN_LINE_PX, MAX_MARKDOWN_EXTRA_PX) : 0;
  return ((NODE_BASE_PX + subitems * NODE_SUBITEM_PX + markdownExtraPx) / REF_CANVAS_PX) * 100;
}

function markdownVisualLineCount(node: IdeaNode): number {
  const body = node.markdownContent?.body.trim();
  if (!body) return 0;
  return markdownPlainText(body).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / MARKDOWN_WRAP_CHARS)), 0);
}

/**
 * Where a newly added child of `parent` goes, without moving any existing node: one COL_STEP column
 * outward from the parent, below the lowest card already in that column's way — the same column
 * pitch and GAP the auto-layout uses, so adding and then pressing L moves cards as little as possible.
 *
 * Outward is the parent's side of its own parent. A top-level parent (the theme) has no side, so the
 * child goes to whichever side currently holds fewer of its children (right on a tie), matching the
 * auto-layout's left/right balancing, unless `topLevelSide` asks for one.
 */
export function childSlotPosition(nodes: IdeaNode[], parent: IdeaNode, topLevelSide?: -1 | 1): NodePosition {
  const pointOf = (node: IdeaNode) => positionToCanvasPoint(node.position, { x: 0, y: 0 });
  const parentPoint = pointOf(parent);
  const grandParent = parent.parentId ? nodes.find((node) => node.id === parent.parentId) : undefined;

  let sign: number;
  if (grandParent) {
    sign = parentPoint.x >= pointOf(grandParent).x ? 1 : -1;
  } else if (topLevelSide) {
    sign = topLevelSide;
  } else {
    const children = nodes.filter((node) => node.parentId === parent.id);
    const rightCount = children.filter((child) => pointOf(child).x >= parentPoint.x).length;
    sign = rightCount <= children.length - rightCount ? 1 : -1;
  }

  const x = parentPoint.x + sign * COL_STEP;
  const height = (NODE_BASE_PX / REF_CANVAS_PX) * 100;
  const column = nodes
    .filter((node) => Math.abs(pointOf(node).x - x) < COL_STEP / 2)
    .map((node) => ({ top: pointOf(node).y, bottom: pointOf(node).y + heightPctOf(node) }))
    .sort((a, b) => a.top - b.top);

  // Start level with the parent's vertical centre, then step below every card the slot would overlap.
  let y = parentPoint.y + heightPctOf(parent) / 2 - height / 2;
  for (const card of column) {
    if (y < card.bottom + GAP_PCT && card.top < y + height + GAP_PCT) y = card.bottom + GAP_PCT;
  }
  return pointToPosition({ x, y });
}

export function computeAutoLayout(nodes: IdeaNode[], options: AutoLayoutOptions = {}): Map<string, NodePosition> {
  preloadAutoLayoutWasm();
  return computeAutoLayoutWasm(nodes, options) ?? computeAutoLayoutTs(nodes, options);
}

export function computeAutoLayoutTs(nodes: IdeaNode[], options: AutoLayoutOptions = {}): Map<string, NodePosition> {
  const positions = new Map<string, NodePosition>();
  if (nodes.length === 0) return positions;

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const indexOf = new Map(nodes.map((node, index) => [node.id, index]));
  const byIndex = (a: IdeaNode, b: IdeaNode) => (indexOf.get(a.id) ?? 0) - (indexOf.get(b.id) ?? 0);

  // Depth doubles as the cycle/orphan-safe root test: depth 0 = no / missing / cyclic parent → its
  // own tree root; depth d > 0 always has a real parent one level closer to the centre.
  const depths = computeNodeDepths(nodes);
  const depthOf = (id: string) => depths.get(id) ?? 0;

  const roots = nodes.filter((node) => depthOf(node.id) === 0).sort(byIndex);

  // Pick the centre: the sole root if there's exactly one, else the designated theme root if present,
  // else null → a virtual centre point with every root as a first-level branch.
  const designated = roots.find(isRootNode) ?? null;
  const theme = roots.length === 1 ? roots[0] : designated;

  // Effective children: the real parent/child links, plus — when a theme node owns the centre —
  // every OTHER root adopted onto the theme's first level.
  const childrenOf = new Map<string, IdeaNode[]>();
  const pushChild = (parentId: string, child: IdeaNode) => {
    const siblings = childrenOf.get(parentId);
    if (siblings) siblings.push(child);
    else childrenOf.set(parentId, [child]);
  };
  for (const node of nodes) {
    if (depthOf(node.id) === 0 || !node.parentId) continue;
    pushChild(node.parentId, node);
  }
  if (theme) {
    for (const root of roots) {
      if (root.id !== theme.id) pushChild(theme.id, root);
    }
  }
  for (const siblings of childrenOf.values()) siblings.sort(byIndex);

  // First-level branches that radiate from the centre: the theme's effective children, or every root
  // when the centre is a virtual point.
  const branches = theme ? childrenOf.get(theme.id) ?? [] : roots;

  // Split the branches into left/right groups, balancing each side's total vertical weight (a
  // subtree's combined leaf height). Process heaviest-first and drop each onto the lighter side, then
  // restore index order within each side for readable top-to-bottom ordering. Deterministic.
  const branchWeight = (node: IdeaNode): number => {
    const children = childrenOf.get(node.id) ?? [];
    if (children.length === 0) return heightPctOf(node, options);
    return children.reduce((sum, child) => sum + branchWeight(child), 0);
  };
  const weighted = branches
    .map((branch) => ({ branch, weight: branchWeight(branch), index: indexOf.get(branch.id) ?? 0 }))
    .sort((a, b) => b.weight - a.weight || a.index - b.index);
  const right: IdeaNode[] = [];
  const left: IdeaNode[] = [];
  let rightWeight = 0;
  let leftWeight = 0;
  for (const { branch, weight } of weighted) {
    if (rightWeight <= leftWeight) {
      right.push(branch);
      rightWeight += weight;
    } else {
      left.push(branch);
      leftWeight += weight;
    }
  }
  right.sort(byIndex);
  left.sort(byIndex);

  // Per-node signed column (depth × side) and vertical centre, in canvas %.
  const columns = new Map<string, number>();
  const centers = new Map<string, number>();

  // Room inserted through the middle of each side's top-level branch stack: the centre card's own
  // band plus a gap, so balanced wide maps never place a first-level branch level with the centre card.
  const centerGap = theme ? heightPctOf(theme, options) + GAP_PCT : 0;
  const hasChildren = (node: IdeaNode) => (childrenOf.get(node.id)?.length ?? 0) > 0;

  // Pack one side: lay its branch subtrees out with a height-aware vertical cursor (each leaf
  // consumes a band the size of its own height + GAP, so tall cards never overlap), a parent centred
  // over its children, then shift the whole side so the centre gap (or, for a single branch, its
  // vertical EXTENT) is centred on 50%. `sign`
  // is +1 (right, columns grow positive) or −1 (left, columns grow negative). `childrenOf` is acyclic
  // (cyclic nodes resolve to depth 0 and never become children), so the recursion terminates.
  const packSide = (group: IdeaNode[], sign: number) => {
    const cursor = { value: 0 };
    const members: string[] = [];
    const centerGapIndex = group.length > 1 ? Math.floor(group.length / 2) : -1;
    const assign = (node: IdeaNode, depth: number): number => {
      columns.set(node.id, sign * depth);
      members.push(node.id);
      const height = heightPctOf(node, options);
      const children = childrenOf.get(node.id) ?? [];
      if (children.length === 0) {
        const center = cursor.value + height / 2;
        cursor.value += height + GAP_PCT;
        centers.set(node.id, center);
        return center;
      }
      const childCenters = children.map((child) => assign(child, depth + 1));
      const center = (childCenters[0] + childCenters[childCenters.length - 1]) / 2;
      centers.set(node.id, center);
      return center;
    };
    // Midpoint of the free band between the previous card's bottom edge (the cursor sits one GAP_PCT
    // below it) and the next branch — the side is shifted so this lands on the centre card's midline.
    let gapMid: number | null = null;
    group.forEach((branch, index) => {
      const previousBottom = cursor.value - GAP_PCT;
      if (index > 0 && (hasChildren(group[index - 1]) || hasChildren(branch))) cursor.value += BRANCH_GAP_PCT;
      if (index === centerGapIndex) {
        cursor.value += centerGap;
        gapMid = (previousBottom + cursor.value) / 2;
      }
      assign(branch, 1);
    });
    if (members.length === 0) return;
    let top = Infinity;
    let bottom = -Infinity;
    for (const id of members) {
      const center = centers.get(id) ?? 0;
      const half = heightPctOf(nodeById.get(id)!, options) / 2;
      if (center - half < top) top = center - half;
      if (center + half > bottom) bottom = center + half;
    }
    const mid = gapMid ?? (top + bottom) / 2;
    for (const id of members) centers.set(id, (centers.get(id) ?? 0) - mid + 50);
  };
  packSide(right, 1);
  packSide(left, -1);

  // The theme owns the centre.
  if (theme) {
    columns.set(theme.id, 0);
    centers.set(theme.id, 50);
  }

  // Degenerate fallback: any node never reached above (every node trapped in a parentId cycle, so no
  // depth-0 root and no theme) is stacked just below the centre on the right, so the output is always
  // finite and every node is placed exactly once.
  const fallback = { value: 0 };
  for (const node of nodes) {
    if (columns.has(node.id) || node.id === theme?.id) continue;
    const height = heightPctOf(node, options);
    columns.set(node.id, 1);
    centers.set(node.id, 50 + fallback.value + height / 2);
    fallback.value += height + GAP_PCT;
  }

  for (const node of nodes) {
    const column = columns.get(node.id) ?? 0;
    const center = centers.get(node.id) ?? 50;
    positions.set(
      node.id,
      pointToPosition({
        x: 50 + column * COL_STEP,
        y: center - heightPctOf(node, options) / 2,
      }),
    );
  }

  return positions;
}
