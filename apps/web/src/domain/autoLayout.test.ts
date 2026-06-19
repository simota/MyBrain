import { describe, expect, test } from 'vitest';
import { CANVAS_BOUNDS } from '../components/canvas/MindMapCanvas.geometry';
import { initialNodes } from '../data/seed';
import { computeAutoLayout } from './autoLayout';
import type { IdeaNode } from './types';

function node(id: string, parentId?: string, type: IdeaNode['type'] = 'idea'): IdeaNode {
  return {
    id,
    label: id,
    type,
    state: 'edited',
    createdBy: 'user',
    position: { left: '0%', top: '0%' },
    ...(parentId ? { parentId } : {}),
  };
}

function pct(value: string | number | undefined): number {
  return Number.parseFloat(String(value));
}

// Euclidean distance between two layout positions, in canvas %.
function distance(a: IdeaNode['position'] | undefined, b: IdeaNode['position'] | undefined): number {
  return Math.hypot(pct(a?.left) - pct(b?.left), pct(a?.top) - pct(b?.top));
}

// Distance of a position from the canvas centre (50%, 50%) — its ring radius.
function radius(pos: IdeaNode['position'] | undefined): number {
  return Math.hypot(pct(pos?.left) - 50, pct(pos?.top) - 50);
}

describe('computeAutoLayout (radial)', () => {
  test('AC-001 returns one left/top position per node id', () => {
    const nodes = [node('root', undefined, 'root'), node('a', 'root'), node('b', 'root')];
    const layout = computeAutoLayout(nodes);

    expect(layout.size).toBe(3);
    for (const n of nodes) {
      const pos = layout.get(n.id);
      expect(pos).toBeDefined();
      expect(typeof pos?.left).toBe('string');
      expect(typeof pos?.top).toBe('string');
    }
  });

  test('AC-002 positions are left/top % only and within CANVAS_BOUNDS', () => {
    const nodes = [node('root', undefined, 'root'), node('a', 'root'), node('b', 'a'), node('c', 'a')];
    const layout = computeAutoLayout(nodes);

    for (const pos of layout.values()) {
      expect(pos.right).toBeUndefined();
      expect(pos.bottom).toBeUndefined();
      expect(String(pos.left)).toMatch(/^-?\d+%$/);
      expect(String(pos.top)).toMatch(/^-?\d+%$/);
      expect(pct(pos.left)).toBeGreaterThanOrEqual(CANVAS_BOUNDS.minX);
      expect(pct(pos.left)).toBeLessThanOrEqual(CANVAS_BOUNDS.maxX);
      expect(pct(pos.top)).toBeGreaterThanOrEqual(CANVAS_BOUNDS.minY);
      expect(pct(pos.top)).toBeLessThanOrEqual(CANVAS_BOUNDS.maxY);
    }
  });

  test('AC-003 the centre node sits at the canvas centre (50%, 50%)', () => {
    const nodes = [node('root', undefined, 'root'), node('a', 'root'), node('b', 'root')];
    const layout = computeAutoLayout(nodes);

    expect(layout.get('root')).toEqual({ left: '50%', top: '50%' });
  });

  test('AC-004 a child is farther from the centre than its parent (one ring out)', () => {
    const nodes = [node('root', undefined, 'root'), node('a', 'root'), node('b', 'a'), node('c', 'b')];
    const layout = computeAutoLayout(nodes);

    for (const n of nodes) {
      if (!n.parentId) continue;
      expect(radius(layout.get(n.id))).toBeGreaterThan(radius(layout.get(n.parentId)) + 5);
    }
  });

  test('AC-005 is deterministic across repeated calls', () => {
    const make = () => [node('root', undefined, 'root'), node('a', 'root'), node('b', 'root'), node('c', 'a')];
    const first = computeAutoLayout(make());
    const second = computeAutoLayout(make());

    expect([...first.entries()]).toEqual([...second.entries()]);
  });

  test('AC-006 no two nodes overlap — every pair clears a card width', () => {
    const nodes = [
      node('root', undefined, 'root'),
      node('a', 'root'),
      node('b', 'root'),
      node('c', 'root'),
      node('d', 'a'),
      node('e', 'a'),
    ];
    const layout = computeAutoLayout(nodes);

    const all = [...layout.values()];
    for (let i = 0; i < all.length; i += 1) {
      for (let j = i + 1; j < all.length; j += 1) {
        expect(distance(all[i], all[j])).toBeGreaterThanOrEqual(12);
      }
    }
  });

  test('AC-007 nodes radiate in 2D — not collapsed onto a horizontal row', () => {
    const children = ['a', 'b', 'c', 'd'].map((id) => node(id, 'root'));
    const nodes = [node('root', undefined, 'root'), ...children];
    const layout = computeAutoLayout(nodes);

    const tops = [...layout.values()].map((pos) => pct(pos.top));
    const lefts = [...layout.values()].map((pos) => pct(pos.left));
    // The bug being fixed laid every node on one horizontal line (≈ identical top). A radial layout
    // spreads them across both axes.
    expect(Math.max(...tops) - Math.min(...tops)).toBeGreaterThanOrEqual(20);
    expect(Math.max(...lefts) - Math.min(...lefts)).toBeGreaterThanOrEqual(20);
  });

  test('AC-008 multiple roots all radiate around the single theme centre', () => {
    // Mirrors the seed shape: a theme root plus several standalone idea roots and one small subtree.
    const nodes = [
      node('root', undefined, 'root'),
      node('sales'),
      node('recruiting'),
      node('faq'),
      node('customer', 'faq'),
      node('problem', 'faq'),
    ];
    const layout = computeAutoLayout(nodes);

    expect(layout.get('root')).toEqual({ left: '50%', top: '50%' });
    // Every other root is pushed out onto a ring around the centre, not left at the centre.
    for (const id of ['sales', 'recruiting', 'faq']) {
      expect(radius(layout.get(id))).toBeGreaterThanOrEqual(12);
    }
    // faq's children sit on the next ring out, beyond faq itself.
    expect(radius(layout.get('customer'))).toBeGreaterThan(radius(layout.get('faq')) + 5);
    expect(radius(layout.get('problem'))).toBeGreaterThan(radius(layout.get('faq')) + 5);
  });

  test('AC-009 an orphan (parent id not present) is laid out as a ring node, not dropped', () => {
    const nodes = [node('root', undefined, 'root'), node('a', 'root'), node('orphan', 'ghost-missing')];
    const layout = computeAutoLayout(nodes);

    expect(layout.has('orphan')).toBe(true);
    // Treated as a root → adopted onto the centre's ring, away from the centre.
    expect(radius(layout.get('orphan'))).toBeGreaterThanOrEqual(12);
  });

  test('AC-010 a cyclic parent chain terminates and keeps every node exactly once', () => {
    const nodes = [node('a', 'b'), node('b', 'a'), node('c', 'a')];
    const layout = computeAutoLayout(nodes);

    expect(layout.size).toBe(3);
    expect(layout.has('a')).toBe(true);
    expect(layout.has('b')).toBe(true);
    expect(layout.has('c')).toBe(true);
    // Even with no depth-0 root, every position must be a finite % — never "NaN%".
    for (const pos of layout.values()) {
      expect(String(pos.left)).toMatch(/^-?\d+%$/);
      expect(Number.isFinite(pct(pos.left))).toBe(true);
      expect(Number.isFinite(pct(pos.top))).toBe(true);
    }
  });

  test('AC-011 empty input yields an empty map; a single node is placed at the centre', () => {
    expect(computeAutoLayout([]).size).toBe(0);

    const single = computeAutoLayout([node('only')]);
    expect(single.size).toBe(1);
    expect(single.get('only')).toEqual({ left: '50%', top: '50%' });
  });

  test('lays out the real seed map with every node inside bounds and the theme centred', () => {
    const layout = computeAutoLayout(initialNodes);

    expect(layout.size).toBe(initialNodes.length);
    expect(layout.get('root')).toEqual({ left: '50%', top: '50%' });
    for (const pos of layout.values()) {
      expect(pct(pos.left)).toBeGreaterThanOrEqual(CANVAS_BOUNDS.minX);
      expect(pct(pos.left)).toBeLessThanOrEqual(CANVAS_BOUNDS.maxX);
      expect(pct(pos.top)).toBeGreaterThanOrEqual(CANVAS_BOUNDS.minY);
      expect(pct(pos.top)).toBeLessThanOrEqual(CANVAS_BOUNDS.maxY);
    }
  });

  test('a straight chain radiates outward along a single ray (shared left)', () => {
    const nodes = [node('r', undefined, 'root'), node('a', 'r'), node('b', 'a'), node('c', 'b'), node('d', 'c')];
    const layout = computeAutoLayout(nodes);

    // A single-child chain has one angular slot, so every node shares the centre's column and steps
    // straight out ring by ring (radius strictly increasing).
    const ids = ['a', 'b', 'c', 'd'];
    const lefts = ids.map((id) => pct(layout.get(id)?.left));
    expect(new Set(lefts).size).toBe(1);
    const radii = ids.map((id) => radius(layout.get(id)));
    for (let i = 1; i < radii.length; i += 1) {
      expect(radii[i]).toBeGreaterThan(radii[i - 1]);
    }
  });

  test('seed nodes anchored with right/bottom are converted to left/top', () => {
    const layout = computeAutoLayout(initialNodes);

    for (const pos of layout.values()) {
      expect(pos.right).toBeUndefined();
      expect(pos.bottom).toBeUndefined();
    }
    // 'reports' / 'solution' used right anchors in the seed; they must now read as left.
    expect(String(layout.get('reports')?.left)).toMatch(/^-?\d+%$/);
    expect(String(layout.get('solution')?.left)).toMatch(/^-?\d+%$/);
  });

  test('is idempotent: re-running on already-laid-out nodes yields identical positions', () => {
    const nodes = [node('root', undefined, 'root'), node('a', 'root'), node('b', 'root'), node('c', 'a'), node('d', 'a')];
    const first = computeAutoLayout(nodes);
    const relaid = nodes.map((n) => ({ ...n, position: first.get(n.id) ?? n.position }));
    const second = computeAutoLayout(relaid);

    for (const [id, pos] of first.entries()) {
      expect(second.get(id)).toEqual(pos);
    }
  });
});
