import { pointToPosition } from '../components/canvas/MindMapCanvas.geometry';
import { computeNodeDepths } from './depth';
import type { IdeaNode, NodePosition } from './types';

/**
 * Pure, deterministic radial auto-layout for the idea map.
 *
 * Reads ONLY the parent/child tree (`parentId`, resolved cycle/orphan-safe via `computeNodeDepths`)
 * and the original array order, and returns one `{ left, top }` % position per node. It positions
 * CONFIRMED nodes only — ghost suggestions and custom `connections` are never laid out here.
 *
 * Shape: a radial mind-map. One node owns the CENTRE; every other node fans out around it on
 * concentric rings (ring = distance from the centre). Each node is given an angular slot — leaves
 * take successive slots, a parent sits at the mid-angle of its children — so a subtree occupies a
 * wedge and never overlaps its siblings. The ring radius is sized so angularly-adjacent cards always
 * clear `MIN_SEPARATION`, which is what keeps cards from overlapping ("中心から被らないように放射状に").
 *
 * Centre selection: the sole root when there is exactly one; otherwise the designated theme root
 * (`id`/`type` === 'root') if present; otherwise a virtual centre point and every root sits on the
 * first ring. When a real node owns the centre, the other roots are adopted onto its first ring so
 * the whole map radiates from a single hub.
 *
 * The single import from the canvas geometry module is `pointToPosition` — the shared clamp + snap +
 * bounds formatter — reused so auto-layout positions obey exactly the same CANVAS_BOUNDS as drag, and
 * always emit `{ left, top }` (never `right`/`bottom`) so re-running on an already-laid-out map is
 * idempotent regardless of a node's previous anchor.
 *
 * Callers apply the result in one batch (one undo entry) and frame it with `fitView`.
 */

// The canvas centre, in logical canvas % (the 0–100 band is one screenful at zoom 1).
const CENTRE_X = 50;
const CENTRE_Y = 50;
// Minimum chord (in canvas %) between two angularly-adjacent cards on the same ring. A normal card is
// ~148px on a ~1024px canvas ≈ 14%, so this clears one with margin.
const MIN_SEPARATION = 18;
// Floor on the first ring's radius (and the per-ring step), so a small map still reads as a ring and
// successive rings stay far enough apart to clear a card vertically.
const MIN_RADIUS = 16;
// First slot is placed at the top of the circle, then slots advance clockwise — purely cosmetic.
const START_ANGLE = -Math.PI / 2;

export function computeAutoLayout(nodes: IdeaNode[]): Map<string, NodePosition> {
  const positions = new Map<string, NodePosition>();
  if (nodes.length === 0) return positions;

  const indexOf = new Map(nodes.map((node, index) => [node.id, index]));
  const byIndex = (a: IdeaNode, b: IdeaNode) => (indexOf.get(a.id) ?? 0) - (indexOf.get(b.id) ?? 0);

  // Depth doubles as the ring and as the cycle/orphan-safe root test: depth 0 = no / missing /
  // cyclic parent → its own tree root; depth d > 0 always has a real parent one ring closer in.
  const depths = computeNodeDepths(nodes);
  const depthOf = (id: string) => depths.get(id) ?? 0;

  const roots = nodes.filter((node) => depthOf(node.id) === 0).sort(byIndex);

  // Pick the node that owns the centre: the sole root if there's exactly one, else the designated
  // theme root (id/type 'root') if present, else null → a virtual centre point with every root on
  // the first ring.
  const designated = roots.find((node) => node.id === 'root' || node.type === 'root') ?? null;
  const centre = roots.length === 1 ? roots[0] : designated;

  // Effective children: the real parent/child links, plus — when a real node owns the centre — every
  // OTHER root adopted onto the centre's first ring, so the whole map radiates from one hub.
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
  if (centre) {
    for (const root of roots) {
      if (root.id !== centre.id) pushChild(centre.id, root);
    }
  }
  for (const siblings of childrenOf.values()) siblings.sort(byIndex);

  // The nodes that fan out around the centre: the centre's effective children, or every root when
  // the centre is a virtual point.
  const firstRing = centre ? childrenOf.get(centre.id) ?? [] : roots;

  // Assign each fanned-out node an angular slot and its ring (distance from the centre, ring 1 = the
  // innermost fan). Leaves take the next free slot; a parent sits at the midpoint of its children's
  // slots, so each subtree owns a contiguous angular wedge. `childrenOf` is acyclic (cyclic nodes
  // resolve to depth 0 and are never added as children), so the recursion always terminates.
  const slots = new Map<string, number>();
  const ringOf = new Map<string, number>();
  const cursor = { value: 0 };
  const assignSlot = (node: IdeaNode, ring: number): number => {
    ringOf.set(node.id, ring);
    const children = childrenOf.get(node.id) ?? [];
    if (children.length === 0) {
      const slot = cursor.value;
      cursor.value += 1;
      slots.set(node.id, slot);
      return slot;
    }
    const childSlots = children.map((child) => assignSlot(child, ring + 1));
    const slot = (childSlots[0] + childSlots[childSlots.length - 1]) / 2;
    slots.set(node.id, slot);
    return slot;
  };
  firstRing.forEach((node) => assignSlot(node, 1));

  // Degenerate fallback: any node never reached above (e.g. every node trapped in a parentId cycle so
  // there is no depth-0 root and no centre) gets its own outermost slot, so the output is always
  // finite and every node is placed exactly once.
  for (const node of nodes) {
    if (node.id === centre?.id || slots.has(node.id)) continue;
    ringOf.set(node.id, 1);
    slots.set(node.id, cursor.value);
    cursor.value += 1;
  }

  const totalSlots = cursor.value;
  // Ring step: large enough that angularly-adjacent cards (one slot apart, the tightest gap) clear
  // MIN_SEPARATION on the innermost ring; floored at MIN_RADIUS so tiny maps still spread out. Outer
  // rings reuse the same step and only gain room as their circumference grows.
  const ringStep =
    totalSlots > 1
      ? Math.max(MIN_RADIUS, MIN_SEPARATION / (2 * Math.sin(Math.PI / totalSlots)))
      : MIN_RADIUS;
  const angleStep = totalSlots > 0 ? (2 * Math.PI) / totalSlots : 0;

  // A real centre node sits dead-centre; a virtual centre places nothing here.
  if (centre) {
    positions.set(centre.id, pointToPosition({ x: CENTRE_X, y: CENTRE_Y }));
  }

  for (const node of nodes) {
    if (node.id === centre?.id) continue;
    const slot = slots.get(node.id) ?? 0;
    const ring = ringOf.get(node.id) ?? 1;
    const angle = START_ANGLE + slot * angleStep;
    const radius = ring * ringStep;
    positions.set(
      node.id,
      pointToPosition({
        x: CENTRE_X + radius * Math.cos(angle),
        y: CENTRE_Y + radius * Math.sin(angle),
      }),
    );
  }

  return positions;
}
