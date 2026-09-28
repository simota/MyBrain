import { describe, expect, test } from 'vitest';
import { CANVAS_BOUNDS } from '../components/canvas/MindMapCanvas.geometry';
import { initialNodes } from '../data/seed';
import { childSlotPosition, computeAutoLayout, heightPctOf } from './autoLayout';
import type { IdeaNode } from './types';

function node(id: string, parentId?: string, type: IdeaNode['type'] = 'idea'): IdeaNode {
  return {
    id,
    label: id,
    type,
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

// A node's vertical CENTRE (positions store the top edge; the card extends down by its height).
function centerOf(layout: Map<string, IdeaNode['position']>, n: IdeaNode): number {
  return pct(layout.get(n.id)?.top) + heightPctOf(n) / 2;
}

// Two stacked cards (sorted by top) overlap when the upper card's band reaches into the lower one.
function bandsOverlap(upper: { top: number; node: IdeaNode }, lower: { top: number }): boolean {
  return lower.top < upper.top + heightPctOf(upper.node);
}

function bandsIntersect(a: { top: number; node: IdeaNode }, b: { top: number; node: IdeaNode }): boolean {
  return a.top < b.top + heightPctOf(b.node) && b.top < a.top + heightPctOf(a.node);
}

describe('computeAutoLayout (radial / bilateral)', () => {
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

  test('AC-003 the theme node owns the horizontal centre (left 50%)', () => {
    const nodes = [node('root', undefined, 'root'), node('a', 'root'), node('b', 'root'), node('c', 'root')];
    const layout = computeAutoLayout(nodes);

    expect(pct(layout.get('root')?.left)).toBe(50);
  });

  test('AC-004 a child sits farther from the centre than its parent (one column out)', () => {
    const nodes = [node('root', undefined, 'root'), node('a', 'root'), node('b', 'a'), node('c', 'b')];
    const layout = computeAutoLayout(nodes);

    for (const n of nodes) {
      if (!n.parentId) continue;
      const childOffset = Math.abs(pct(layout.get(n.id)?.left) - 50);
      const parentOffset = Math.abs(pct(layout.get(n.parentId)?.left) - 50);
      expect(childOffset).toBeGreaterThan(parentOffset);
    }
  });

  test('AC-005 siblings share a column (equal left) and stack vertically (distinct tops)', () => {
    // Children of a branch (not of the theme, whose children split across sides) stay on one side.
    const nodes = [node('root', undefined, 'root'), node('b', 'root'), node('c', 'b'), node('d', 'b'), node('e', 'b')];
    const layout = computeAutoLayout(nodes);

    const lefts = ['c', 'd', 'e'].map((id) => pct(layout.get(id)?.left));
    const tops = ['c', 'd', 'e'].map((id) => pct(layout.get(id)?.top));
    expect(new Set(lefts).size).toBe(1);
    expect(new Set(tops).size).toBe(3);
  });

  test('AC-006 is deterministic across repeated calls', () => {
    const make = () => [node('root', undefined, 'root'), node('a', 'root'), node('b', 'root'), node('c', 'a')];
    const first = computeAutoLayout(make());
    const second = computeAutoLayout(make());

    expect([...first.entries()]).toEqual([...second.entries()]);
  });

  test('AC-007 no two nodes overlap', () => {
    const nodes = [
      node('root', undefined, 'root'),
      node('a', 'root'),
      node('b', 'root'),
      node('c', 'root'),
      node('d', 'root'),
    ];
    const layout = computeAutoLayout(nodes);

    const all = [...layout.values()];
    for (let i = 0; i < all.length; i += 1) {
      for (let j = i + 1; j < all.length; j += 1) {
        expect(distance(all[i], all[j])).toBeGreaterThanOrEqual(9);
      }
    }
  });

  test('AC-008 a straight chain extends horizontally to one side (left monotonic, tops equal)', () => {
    const nodes = [node('r', undefined, 'root'), node('a', 'r'), node('b', 'a'), node('c', 'b'), node('d', 'c')];
    const layout = computeAutoLayout(nodes);

    const ids = ['a', 'b', 'c', 'd'];
    const lefts = ids.map((id) => pct(layout.get(id)?.left));
    // One branch → one side; offset from the centre grows strictly with depth.
    for (let i = 1; i < lefts.length; i += 1) {
      expect(Math.abs(lefts[i] - 50)).toBeGreaterThan(Math.abs(lefts[i - 1] - 50));
    }
    const tops = ids.map((id) => pct(layout.get(id)?.top));
    expect(new Set(tops).size).toBe(1); // a single-child chain stays on one horizontal row
  });

  test('AC-009 branches radiate to BOTH sides, each growing away from the centre', () => {
    const nodes = [node('root', undefined, 'root'), node('b1', 'root'), node('g1', 'b1'), node('b2', 'root'), node('g2', 'b2')];
    const layout = computeAutoLayout(nodes);

    const x = (id: string) => pct(layout.get(id)?.left);
    // Two branches → one to each side of the centre.
    const sides = [x('b1'), x('b2')].map((v) => Math.sign(v - 50));
    expect(sides).toContain(1);
    expect(sides).toContain(-1);
    // On each side a child grows farther from the centre than its parent.
    expect(Math.abs(x('g1') - 50)).toBeGreaterThan(Math.abs(x('b1') - 50));
    expect(Math.abs(x('g2') - 50)).toBeGreaterThan(Math.abs(x('b2') - 50));
  });

  test('wide first-level maps keep branch cards out of the centre card band', () => {
    const nodes = [
      {
        ...node('root', undefined, 'root'),
        markdownContent: {
          body: [
            '# 新しい営業支援ツール 構想キャンバス',
            'AIネイティブ前提で「営業現場の手間を消し、勝ちパターンを再現する」ツールを発散。',
            '- 問い: 誰の、どの痛みを、既存ツールより明確に解くか?',
            '- 進め方: まず発散して、有望な枝を選んで深掘りする。',
            '- 差別化は記録ではなく次アクション、再現性、自動実行にある。',
          ].join('\n'),
          updatedAt: '2026-06-25T00:00:00.000Z',
        },
      },
      node('c1', 'root', 'customer'),
      node('c2', 'root', 'customer'),
      node('c3', 'root', 'customer'),
      node('p1', 'root', 'problem'),
      node('p2', 'root', 'problem'),
      node('p3', 'root', 'problem'),
      node('p4', 'root', 'problem'),
      node('i1', 'root', 'solution'),
      node('i2', 'root', 'solution'),
      node('i3', 'root', 'solution'),
      node('i4', 'root', 'solution'),
      node('s1', 'i1', 'solution'),
      node('s2', 'i1', 'solution'),
      node('s3', 'i2', 'solution'),
      node('r1', 'root', 'revenue'),
      node('comp1', 'root', 'competitor'),
      node('risk1', 'root', 'risk'),
      node('risk2', 'root', 'risk'),
      node('risk3', 'root', 'risk'),
      node('mvp1', 'i1', 'mvp'),
      node('l1', 'root', 'learning'),
    ];
    const layout = computeAutoLayout(nodes);
    const rootBand = { top: pct(layout.get('root')?.top), node: nodes[0] };
    const firstLevel = nodes.filter((item) => item.parentId === 'root');

    for (const item of firstLevel) {
      expect(bandsIntersect({ top: pct(layout.get(item.id)?.top), node: item }, rootBand)).toBe(false);
      expect(Math.abs(pct(layout.get(item.id)?.left) - pct(layout.get('root')?.left))).toBeGreaterThanOrEqual(30);
    }
  });

  test('AC-010 an orphan (parent id not present) is laid out, not dropped', () => {
    const nodes = [node('root', undefined, 'root'), node('a', 'root'), node('orphan', 'missing-parent')];
    const layout = computeAutoLayout(nodes);

    expect(layout.has('orphan')).toBe(true);
    // Treated as a root → adopted as a first-level branch, away from the centre.
    expect(Math.abs(pct(layout.get('orphan')?.left) - 50)).toBeGreaterThan(0);
  });

  test('AC-011 a cyclic parent chain terminates and keeps every node exactly once', () => {
    const nodes = [node('a', 'b'), node('b', 'a'), node('c', 'a')];
    const layout = computeAutoLayout(nodes);

    expect(layout.size).toBe(3);
    for (const id of ['a', 'b', 'c']) expect(layout.has(id)).toBe(true);
    for (const pos of layout.values()) {
      expect(String(pos.left)).toMatch(/^-?\d+%$/);
      expect(Number.isFinite(pct(pos.left))).toBe(true);
      expect(Number.isFinite(pct(pos.top))).toBe(true);
    }
  });

  test('AC-012 empty input yields an empty map; a single node is centred', () => {
    expect(computeAutoLayout([]).size).toBe(0);

    const only = node('only');
    const single = computeAutoLayout([only]);
    expect(single.size).toBe(1);
    expect(pct(single.get('only')?.left)).toBe(50);
    expect(centerOf(single, only)).toBeCloseTo(50, 5); // visually centred (card centre at 50%)
  });

  test('AC-013 tall subitem-bearing cards reserve vertical room and do not overlap', () => {
    const subs = ['x', 'y', 'z'];
    // One branch (b) carrying three tall children, so they share a side and stack.
    const withSubs = (id: string): IdeaNode => ({ ...node(id, 'b'), subitems: subs });
    const nodes = [node('root', undefined, 'root'), node('b', 'root'), withSubs('c'), withSubs('d'), withSubs('e')];
    const layout = computeAutoLayout(nodes);

    const stacked = ['c', 'd', 'e']
      .map((id) => ({ top: pct(layout.get(id)?.top), node: nodes.find((n) => n.id === id)! }))
      .sort((p, q) => p.top - q.top);
    for (let i = 1; i < stacked.length; i += 1) {
      expect(bandsOverlap(stacked[i - 1], stacked[i])).toBe(false);
    }
  });

  test('AC-014 subitem-laden siblings are spaced farther apart than plain siblings', () => {
    const plain = computeAutoLayout([node('root', undefined, 'root'), node('b', 'root'), node('c', 'b'), node('d', 'b')]);
    const plainPitch = Math.abs(pct(plain.get('c')?.top) - pct(plain.get('d')?.top));

    const withSubs = (id: string): IdeaNode => ({ ...node(id, 'b'), subitems: ['x', 'y', 'z', 'w'] });
    const tall = computeAutoLayout([node('root', undefined, 'root'), node('b', 'root'), withSubs('c'), withSubs('d')]);
    const tallPitch = Math.abs(pct(tall.get('c')?.top) - pct(tall.get('d')?.top));

    expect(tallPitch).toBeGreaterThan(plainPitch);
  });

  test('detail content only affects spacing when node details are visible', () => {
    const rich = (id: string): IdeaNode => ({
      ...node(id, 'b'),
      subitems: ['x', 'y', 'z'],
      markdownContent: {
        body: ['# Detail', '- one', '- two', '- three', '- four'].join('\n'),
        updatedAt: '2026-06-25T00:00:00.000Z',
      },
    });
    const nodes = [node('root', undefined, 'root'), node('b', 'root'), rich('c'), rich('d')];
    const withDetails = computeAutoLayout(nodes, { showDetails: true });
    const withoutDetails = computeAutoLayout(nodes, { showDetails: false });
    const detailedPitch = Math.abs(pct(withDetails.get('c')?.top) - pct(withDetails.get('d')?.top));
    const compactPitch = Math.abs(pct(withoutDetails.get('c')?.top) - pct(withoutDetails.get('d')?.top));

    expect(detailedPitch).toBeGreaterThan(compactPitch);
  });

  test('lays out the real seed map: theme centred, branches on both sides, subitem cards disjoint, in bounds', () => {
    const layout = computeAutoLayout(initialNodes);

    expect(layout.size).toBe(initialNodes.length);
    expect(pct(layout.get('root')?.left)).toBe(50);

    const lefts = [...layout.entries()].filter(([id]) => id !== 'root').map(([, pos]) => pct(pos.left));
    expect(Math.min(...lefts)).toBeLessThan(50); // some branches to the left
    expect(Math.max(...lefts)).toBeGreaterThan(50); // some branches to the right

    // The seed's subitem cards (customer/problem/solution, 3 subitems each) must not overlap.
    const subitemBands = ['customer', 'problem', 'solution']
      .map((id) => ({ top: pct(layout.get(id)?.top), node: initialNodes.find((n) => n.id === id)! }))
      .sort((p, q) => p.top - q.top);
    for (let i = 1; i < subitemBands.length; i += 1) {
      expect(bandsOverlap(subitemBands[i - 1], subitemBands[i])).toBe(false);
    }

    for (const pos of layout.values()) {
      expect(pct(pos.left)).toBeGreaterThanOrEqual(CANVAS_BOUNDS.minX);
      expect(pct(pos.left)).toBeLessThanOrEqual(CANVAS_BOUNDS.maxX);
      expect(pct(pos.top)).toBeGreaterThanOrEqual(CANVAS_BOUNDS.minY);
      expect(pct(pos.top)).toBeLessThanOrEqual(CANVAS_BOUNDS.maxY);
    }
  });

  test('a branch parent is vertically centred over its children', () => {
    const children = ['c', 'd', 'e'].map((id) => node(id, 'b'));
    const nodes = [node('root', undefined, 'root'), node('b', 'root'), ...children];
    const layout = computeAutoLayout(nodes);

    const childCenters = children.map((child) => centerOf(layout, child));
    const midChildren = (Math.min(...childCenters) + Math.max(...childCenters)) / 2;
    const branch = nodes.find((n) => n.id === 'b')!;
    expect(centerOf(layout, branch)).toBeCloseTo(midChildren, 0);
  });

  test('seed nodes anchored with right/bottom are converted to left/top', () => {
    const layout = computeAutoLayout(initialNodes);

    for (const pos of layout.values()) {
      expect(pos.right).toBeUndefined();
      expect(pos.bottom).toBeUndefined();
    }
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

describe('childSlotPosition', () => {
  function at(n: IdeaNode, left: number, top: number): IdeaNode {
    return { ...n, position: { left: `${left}%`, top: `${top}%` } };
  }

  test('children added one by one to the theme alternate sides and never share a band in a column', () => {
    const nodes: IdeaNode[] = [at(node('root', undefined, 'root'), 50, 46)];
    for (let index = 0; index < 7; index += 1) {
      nodes.push({ ...node(`c${index}`, 'root'), position: childSlotPosition(nodes, nodes[0]) });
    }

    const children = nodes.slice(1);
    expect(children.filter((child) => pct(child.position.left) === 90)).toHaveLength(4);
    expect(children.filter((child) => pct(child.position.left) === 10)).toHaveLength(3);
    for (const a of children) {
      for (const b of children) {
        if (a === b || a.position.left !== b.position.left) continue;
        expect(bandsIntersect({ top: pct(a.position.top), node: a }, { top: pct(b.position.top), node: b })).toBe(false);
      }
    }
  });

  test('a grandchild continues outward on its parent\'s side, level with the parent when it has no siblings', () => {
    const root = at(node('root', undefined, 'root'), 50, 46);
    const leftBranch = at(node('left', 'root'), 10, 30);
    const position = childSlotPosition([root, leftBranch], leftBranch);

    expect(pct(position.left)).toBe(-30);
    expect(pct(position.top)).toBe(30);
  });

  test('steps below an unrelated card already occupying the slot', () => {
    const root = at(node('root', undefined, 'root'), 50, 46);
    const blocker = at(node('blocker'), 90, 46);
    const position = childSlotPosition([root, blocker], root);

    expect(pct(position.left)).toBe(90);
    expect(pct(position.top)).toBeGreaterThanOrEqual(46 + heightPctOf(blocker) + 8);
  });
});
