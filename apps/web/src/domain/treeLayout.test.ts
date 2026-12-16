import { describe, expect, test } from 'vitest';
import type { IdeaNode } from './types';
import { findDropTarget, layoutTree, treeLinkPath, type TreeBox } from './treeLayout';
import { buildTree, outlineOrder } from './treeStructure';

const node = (id: string, parentId?: string, left = 80): IdeaNode => ({
  id, label: id, parentId, type: id === 'root' ? 'root' : 'idea', createdBy: 'user', position: { left: `${left}%`, top: '50%' },
});

function bushyTree() {
  const nodes = [node('root', undefined, 44)];
  for (let i = 0; i < 6; i += 1) {
    nodes.push(node(`b${i}`, 'root', i % 2 ? 4 : 84));
    for (let j = 0; j < i; j += 1) {
      nodes.push(node(`b${i}-${j}`, `b${i}`));
      if (j % 2) nodes.push(node(`b${i}-${j}-x`, `b${i}-${j}`), node(`b${i}-${j}-y`, `b${i}-${j}`));
    }
  }
  return buildTree(nodes);
}
// Uneven card sizes, including a parent much taller than its children.
const sizeOf = (id: string) => ({ width: 90 + (id.length % 4) * 40, height: id === 'b1' ? 240 : 32 + (id.length % 3) * 30 });
const overlaps = (a: TreeBox, b: TreeBox) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe('layoutTree', () => {
  test.each(['mindmap', 'logic'] as const)('%s: no two cards overlap and the theme stays at the origin', (view) => {
    const tree = bushyTree();
    const { boxes, bounds } = layoutTree(tree, view, new Set(outlineOrder(tree)), sizeOf);
    const all = [...boxes.values()];
    expect(all).toHaveLength(tree.nodeById.size);
    all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)));
    const root = boxes.get('root')!;
    expect([root.x + root.width / 2, root.y + root.height / 2]).toEqual([0, 0]);
    expect(bounds.left).toBe(Math.min(...all.map((box) => box.x)));
  });

  test('mind map branches grow away from the theme on their stored side', () => {
    const tree = bushyTree();
    const { boxes } = layoutTree(tree, 'mindmap', new Set(outlineOrder(tree)), sizeOf);
    expect(boxes.get('b2-1-x')!.x).toBeGreaterThan(boxes.get('b2-1')!.x);
    expect(boxes.get('b3-1-x')!.x).toBeLessThan(boxes.get('b3-1')!.x);
    expect(boxes.get('b3')!.side).toBe(-1);
    expect(['b0', 'b2', 'b4'].map((id) => boxes.get(id)!.fan)).toEqual([-1, 0, 1]);
    expect(['b1', 'b3', 'b5'].map((id) => boxes.get(id)!.fan)).toEqual([-1, 0, 1]);
  });

  test('logic tree levels share one left edge', () => {
    const tree = bushyTree();
    const { boxes, columns } = layoutTree(tree, 'logic', new Set(outlineOrder(tree)), sizeOf);
    for (const box of boxes.values()) expect(box.x).toBe(columns[box.depth].x);
    expect(columns).toHaveLength(4);
  });

  test('leaves hidden nodes out', () => {
    const tree = bushyTree();
    const { boxes } = layoutTree(tree, 'logic', new Set(['root', 'b0', 'b1']), sizeOf);
    expect([...boxes.keys()]).toEqual(['root', 'b0', 'b1']);
  });
});

describe('treeLinkPath', () => {
  const box = (x: number, y: number, side: 1 | -1 | 0): TreeBox => ({ x, y, width: 100, height: 20, depth: 1, side, branch: 0 });
  test('joins facing edges and stays a straight line between level cards', () => {
    const path = treeLinkPath('mindmap', box(0, 0, 0), box(-200, 0, -1));
    expect(path).toMatch(/^M 0 10 C \S+ 10, \S+ 10, \S+ 10 V 10 C \S+ 10, \S+ 10, -91 10 H -100$/);
    expect(treeLinkPath('logic', box(0, 0, 0), box(200, 0, 1))).not.toContain('NaN');
  });

  test('routes opposite branches symmetrically and finishes circuit traces horizontally', () => {
    const root = box(0, 0, 0);
    const left = { ...box(-152, -80, -1), fan: -1 };
    const right = { ...box(152, 80, 1), fan: 1 };
    expect(treeLinkPath('mindmap', root, left, true)).toMatch(/^M 0 5\.6 H .* l -10 -10 H -52$/);
    expect(treeLinkPath('mindmap', root, right, true)).toMatch(/^M 100 14\.4 H .* l 10 10 H 152$/);
  });
});

describe('findDropTarget', () => {
  const tree = buildTree([node('root', undefined, 44), node('a', 'root'), node('b', 'root'), node('a1', 'a')]);
  const { boxes } = layoutTree(tree, 'mindmap', new Set(outlineOrder(tree)), () => ({ width: 100, height: 40 }));
  const at = (id: string, ratio: number) => ({ x: boxes.get(id)!.x + 50, y: boxes.get(id)!.y + 40 * ratio });

  test('the middle of a card means child, its edges mean before and after', () => {
    expect(findDropTarget(tree, 'mindmap', boxes, 'b', at('a1', 0.5))).toMatchObject({ placement: 'child', move: { parentId: 'a1' } });
    expect(findDropTarget(tree, 'mindmap', boxes, 'b', at('a', 0.1))).toMatchObject({ placement: 'before', move: { parentId: 'root', beforeId: 'a', side: 1 } });
    expect(findDropTarget(tree, 'mindmap', boxes, 'a1', at('b', 0.95))).toEqual({ overId: 'b', placement: 'after', move: { parentId: 'root', side: 1 } });
  });

  test('dropping on the theme picks the side under the pointer', () => {
    expect(findDropTarget(tree, 'mindmap', boxes, 'a1', { x: -20, y: 0 })?.move).toEqual({ parentId: 'root', side: -1 });
  });

  test('empty space and the dragged branch itself are not targets', () => {
    expect(findDropTarget(tree, 'mindmap', boxes, 'a', { x: 5000, y: 0 })).toBeNull();
    expect(findDropTarget(tree, 'mindmap', boxes, 'a', at('a1', 0.5))).toBeNull();
  });
});
