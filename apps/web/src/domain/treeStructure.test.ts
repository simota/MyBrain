import { describe, expect, test } from 'vitest';
import type { IdeaNode } from './types';
import { ancestorIds, buildTree, canMoveUnder, keyboardMove, mainBranches, navigate, nodeSide, outlineOrder, visibleNodeIds } from './treeStructure';
import { structureInsights } from './structureInsights';

const node = (id: string, parentId?: string, left = 80, label = id): IdeaNode => ({
  id, label, parentId, type: id === 'root' ? 'root' : 'idea', createdBy: 'user', position: { left: `${left}%`, top: '50%' },
});

// Right: a(a1, a2), b. Left: c. `loose` has no parent in the document.
const nodes = [node('root', undefined, 44), node('a', 'root'), node('b', 'root'), node('c', 'root', 4), node('a1', 'a'), node('a2', 'a'), node('loose')];
const tree = buildTree(nodes);

describe('buildTree', () => {
  test('hangs parentless nodes off the theme and lists the tree in reading order', () => {
    expect(tree.rootId).toBe('root');
    expect([...tree.floatingIds]).toEqual(['loose']);
    expect(outlineOrder(tree)).toEqual(['root', 'a', 'a1', 'a2', 'b', 'c', 'loose']);
    expect(ancestorIds(tree, 'a2')).toEqual(['root', 'a']);
  });

  test('handles an empty map', () => {
    expect(outlineOrder(buildTree([]))).toEqual([]);
  });

  test('names the first main branches under the theme and counts them all', () => {
    // A node without a parent hangs off the theme, as in the outline, so it counts as a main branch.
    expect(mainBranches(nodes, 2)).toEqual({ labels: ['a', 'b'], total: 4 });
    expect(mainBranches([node('root')], 3)).toEqual({ labels: [], total: 0 });
  });
});

describe('visibleNodeIds', () => {
  test('hides what a fold or the level limit covers, but never the selected node', () => {
    const visible = (collapsed: string[], maxDepth: number, selectedId: string) =>
      [...visibleNodeIds(tree, { collapsedIds: new Set(collapsed), maxDepth, selectedId })].sort();
    expect(visible(['a'], Infinity, 'root')).toEqual(['a', 'b', 'c', 'loose', 'root']);
    expect(visible([], 1, 'root')).toEqual(['a', 'b', 'c', 'loose', 'root']);
    expect(visible([], 1, 'a2')).toEqual(['a', 'a2', 'b', 'c', 'loose', 'root']);
  });
});

describe('moving in the tree', () => {
  test('a node cannot go under itself or its own descendants, and the theme cannot move', () => {
    expect(canMoveUnder(tree, 'a', 'a1')).toBe(false);
    expect(canMoveUnder(tree, 'a', 'a')).toBe(false);
    expect(canMoveUnder(tree, 'root', 'a')).toBe(false);
    expect(canMoveUnder(tree, 'a1', 'b')).toBe(true);
  });

  test('Alt+arrow: reorder, demote under the previous sibling, promote next to the parent', () => {
    expect(keyboardMove(tree, 'logic', 'a1', 'up')).toBeNull();
    expect(keyboardMove(tree, 'logic', 'a1', 'down')).toEqual({ parentId: 'a' });
    expect(keyboardMove(tree, 'logic', 'a2', 'up')).toEqual({ parentId: 'a', beforeId: 'a1' });
    expect(keyboardMove(tree, 'logic', 'a2', 'right')).toEqual({ parentId: 'a1' });
    expect(keyboardMove(tree, 'logic', 'a2', 'left')).toEqual({ parentId: 'root', beforeId: 'b' });
    expect(keyboardMove(tree, 'logic', 'a', 'left')).toBeNull();
  });

  test('in a mind map the outward direction depends on the side, and a main branch can change sides', () => {
    expect(nodeSide(tree, 'a1')).toBe(1);
    expect(nodeSide(tree, 'c')).toBe(-1);
    expect(keyboardMove(tree, 'mindmap', 'c', 'right')).toEqual({ parentId: 'root', side: 1 });
    // c has no sibling above it on its own side, although a and b precede it in the document.
    expect(keyboardMove(tree, 'mindmap', 'c', 'up')).toBeNull();
    expect(keyboardMove(tree, 'mindmap', 'b', 'up')).toEqual({ parentId: 'root', beforeId: 'a', side: 1 });
  });
});

describe('navigate', () => {
  const points = new Map([
    ['root', { x: 0, y: 0 }], ['a', { x: 100, y: -20 }], ['b', { x: 100, y: 40 }], ['c', { x: -100, y: 10 }], ['a1', { x: 200, y: -30 }], ['a2', { x: 200, y: -10 }],
  ]);
  test('follows branches sideways and levels up and down, on the same side of the theme', () => {
    expect(navigate(tree, points, 'root', 'right')).toBe('a');
    expect(navigate(tree, points, 'root', 'left')).toBe('c');
    expect(navigate(tree, points, 'c', 'right')).toBe('root');
    expect(navigate(tree, points, 'a', 'down')).toBe('b');
    expect(navigate(tree, points, 'a2', 'up')).toBe('a1');
    expect(navigate(tree, points, 'a1', 'right')).toBeNull();
  });
});

describe('structureInsights', () => {
  const ids = (list: IdeaNode[], id: string) => structureInsights(buildTree(list), id).map((insight) => insight.id);
  test('asks about leaves, lone branches, crowding, duplicates and uneven depth', () => {
    expect(ids(nodes, 'b')).toEqual(['leaf']);
    expect(ids([node('root'), node('x', 'root')], 'root')).toEqual(['single-branch']);
    expect(ids([node('root'), ...Array.from({ length: 8 }, (_, i) => node(`n${i}`, 'root'))], 'root')).toEqual(['many-branches']);
    expect(ids([node('root'), node('x', 'root', 80, '売上 A'), node('y', 'root', 80, '売上Ａ')], 'root')).toEqual(['duplicate-branches']);
    expect(structureInsights(tree, 'root')).toEqual([expect.objectContaining({ id: 'uneven-depth', nodeIds: ['b', 'c', 'loose'] })]);
    expect(ids(nodes, 'a')).toEqual([]);
  });
});
