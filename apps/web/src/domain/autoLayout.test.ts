import { describe, expect, test } from 'vitest';
import { CANVAS_BOUNDS } from '../components/canvas/MindMapCanvas.geometry';
import { initialNodes } from '../data/seed';
import { computeAutoLayout } from './autoLayout';
import type { IdeaNode } from './types';

function node(id: string, parentId?: string): IdeaNode {
  return {
    id,
    label: id,
    type: 'idea',
    state: 'edited',
    createdBy: 'user',
    position: { left: '0%', top: '0%' },
    ...(parentId ? { parentId } : {}),
  };
}

function pct(value: string | number | undefined): number {
  return Number.parseFloat(String(value));
}

describe('computeAutoLayout', () => {
  test('AC-001 returns one left/top position per node id', () => {
    const nodes = [node('root'), node('a', 'root'), node('b', 'root')];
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
    const nodes = [node('root'), node('a', 'root'), node('b', 'a'), node('c', 'a')];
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

  test('AC-003 nodes in the same row never share a left', () => {
    const nodes = [node('root'), node('a', 'root'), node('b', 'root'), node('c', 'root')];
    const layout = computeAutoLayout(nodes);

    const lefts: number[][] = [];
    const rowIndex = new Map<string, number>();
    for (const pos of layout.values()) {
      const top = String(pos.top);
      let row = rowIndex.get(top);
      if (row === undefined) {
        row = lefts.length;
        rowIndex.set(top, row);
        lefts.push([]);
      }
      lefts[row].push(pct(pos.left));
    }
    for (const rowLefts of lefts) {
      expect(new Set(rowLefts).size).toBe(rowLefts.length);
    }
  });

  test('AC-004 a child is always below its parent', () => {
    const nodes = [node('root'), node('a', 'root'), node('b', 'a'), node('c', 'b')];
    const layout = computeAutoLayout(nodes);

    for (const n of nodes) {
      if (!n.parentId) continue;
      expect(pct(layout.get(n.id)?.top)).toBeGreaterThan(pct(layout.get(n.parentId)?.top));
    }
  });

  test('AC-005 is deterministic across repeated calls', () => {
    const make = () => [node('root'), node('a', 'root'), node('b', 'root'), node('c', 'a')];
    const first = computeAutoLayout(make());
    const second = computeAutoLayout(make());

    expect([...first.entries()]).toEqual([...second.entries()]);
  });

  test('AC-006 separate trees / standalone nodes occupy disjoint horizontal ranges', () => {
    const nodes = [
      node('r1'),
      node('a', 'r1'),
      node('b', 'r1'),
      node('r2'),
      node('c', 'r2'),
      node('d', 'r2'),
      node('lonely'),
    ];
    const layout = computeAutoLayout(nodes);
    const lefts = (ids: string[]) => ids.map((id) => pct(layout.get(id)?.left));

    const tree1 = lefts(['r1', 'a', 'b']);
    const tree2 = lefts(['r2', 'c', 'd']);
    const lonely = pct(layout.get('lonely')?.left);

    expect(Math.max(...tree1)).toBeLessThan(Math.min(...tree2));
    expect(lonely).toBeGreaterThan(Math.max(...tree2));
  });

  test('AC-007 an orphan (parent id not present) is laid out as a root, not dropped', () => {
    const nodes = [node('root'), node('a', 'root'), node('orphan', 'ghost-missing')];
    const layout = computeAutoLayout(nodes);

    expect(layout.has('orphan')).toBe(true);
    // depth-0 root band — same row as the real root.
    expect(pct(layout.get('orphan')?.top)).toBe(pct(layout.get('root')?.top));
  });

  test('AC-008 a cyclic parent chain terminates and keeps every node exactly once', () => {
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
    }
  });

  test('AC-009 empty input yields an empty map; a single node yields one entry', () => {
    expect(computeAutoLayout([]).size).toBe(0);

    const single = computeAutoLayout([node('only')]);
    expect(single.size).toBe(1);
    expect(single.get('only')).toBeDefined();
  });

  test('AC-010 sibling columns are spaced far enough to clear a card', () => {
    const nodes = [node('root'), node('a', 'root'), node('b', 'root'), node('c', 'root')];
    const layout = computeAutoLayout(nodes);

    const lefts = ['a', 'b', 'c'].map((id) => pct(layout.get(id)?.left)).sort((x, y) => x - y);
    for (let i = 1; i < lefts.length; i += 1) {
      expect(lefts[i] - lefts[i - 1]).toBeGreaterThanOrEqual(14);
    }
  });

  test('lays out the real seed map with every node inside bounds', () => {
    const layout = computeAutoLayout(initialNodes);

    expect(layout.size).toBe(initialNodes.length);
    for (const pos of layout.values()) {
      expect(pct(pos.left)).toBeGreaterThanOrEqual(CANVAS_BOUNDS.minX);
      expect(pct(pos.left)).toBeLessThanOrEqual(CANVAS_BOUNDS.maxX);
      expect(pct(pos.top)).toBeGreaterThanOrEqual(CANVAS_BOUNDS.minY);
      expect(pct(pos.top)).toBeLessThanOrEqual(CANVAS_BOUNDS.maxY);
    }
  });

  test('deep chain: top is strictly monotonic and every node is vertically aligned', () => {
    const nodes = [node('r'), node('a', 'r'), node('b', 'a'), node('c', 'b'), node('d', 'c')];
    const layout = computeAutoLayout(nodes);

    const ids = ['r', 'a', 'b', 'c', 'd'];
    const tops = ids.map((id) => pct(layout.get(id)?.top));
    for (let i = 1; i < tops.length; i += 1) {
      expect(tops[i]).toBeGreaterThan(tops[i - 1]);
    }
    // A straight chain (every node has a single child) stacks straight down: one shared column.
    const lefts = ids.map((id) => pct(layout.get(id)?.left));
    expect(new Set(lefts).size).toBe(1);
  });

  test('a wide root is horizontally centred over its children', () => {
    const children = ['a', 'b', 'c', 'd', 'e'].map((id) => node(id, 'root'));
    const nodes = [node('root'), ...children];
    const layout = computeAutoLayout(nodes);

    const childLefts = children.map((child) => pct(layout.get(child.id)?.left));
    const midChildren = (Math.min(...childLefts) + Math.max(...childLefts)) / 2;
    expect(pct(layout.get('root')?.left)).toBeCloseTo(midChildren, 0);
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
    const nodes = [node('root'), node('a', 'root'), node('b', 'root'), node('c', 'a'), node('d', 'a')];
    const first = computeAutoLayout(nodes);
    const relaid = nodes.map((n) => ({ ...n, position: first.get(n.id) ?? n.position }));
    const second = computeAutoLayout(relaid);

    for (const [id, pos] of first.entries()) {
      expect(second.get(id)).toEqual(pos);
    }
  });
});
