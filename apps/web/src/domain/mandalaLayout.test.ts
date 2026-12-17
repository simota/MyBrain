import { describe, expect, test } from 'vitest';
import { emptyCellParent, layoutMandala, mandalaCenter, mandalaNodeIds } from './mandalaLayout';
import { findDropTarget } from './treeLayout';
import { buildTree, keyboardMove, navigate } from './treeStructure';
import type { IdeaNode } from './types';

const node = (id: string, parentId?: string): IdeaNode => ({
  id, label: id, parentId, type: id === 'root' ? 'root' : 'idea', createdBy: 'user', position: { left: '50%', top: '50%' },
});
const many = (prefix: string, count: number, parentId: string) => Array.from({ length: count }, (_, i) => node(`${prefix}${i}`, parentId));
// Ten main branches: two more than the cells around the middle. The last one has children too.
const tree = buildTree([node('root'), ...many('b', 10, 'root'), ...many('x', 2, 'b0'), ...many('y', 10, 'b1'), node('z', 'b9'), node('deep', 'x0')]);
const layout = layoutMandala(tree, 'root');
const rects = (list = layout) => [...list.boxes.values(), ...list.blocks.flatMap((block) => [...block.empty, ...(block.headId && !block.isCenter ? [block.middle] : [])])];

describe('layoutMandala', () => {
  test('the middle node is at the origin with its children around it in reading order', () => {
    const { boxes } = layout;
    expect(boxes.get('root')!.x + boxes.get('root')!.width / 2).toBe(0);
    expect(boxes.get('b0')!.x).toBeLessThan(0);
    expect(boxes.get('b0')!.y).toBeLessThan(boxes.get('b3')!.y);
    expect(boxes.get('b3')!.y).toBe(boxes.get('b4')!.y);
    expect(boxes.get('b3')!.x).toBeLessThan(boxes.get('b4')!.x);
  });

  test('keeps every child, even past the eighth, and nothing overlaps', () => {
    expect(new Set(layout.boxes.keys())).toEqual(mandalaNodeIds(tree, 'root'));
    for (const id of ['b8', 'b9', 'y9']) expect(layout.boxes.has(id)).toBe(true);
    const all = rects();
    all.forEach((a, i) => all.slice(i + 1).forEach((b) =>
      expect(a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height).toBe(false)));
  });

  test('offers the cells that are left', () => {
    expect(layout.blocks).toHaveLength(9);
    expect(layout.blocks[0]).toMatchObject({ headId: 'b0' });
    expect(layout.blocks[0].empty).toHaveLength(6);
    expect(layout.blocks[1].empty).toHaveLength(0);
    expect(layoutMandala(tree, 'deep').blocks.map((block) => block.headId)).toEqual([null, null, null, null, 'deep', null, null, null, null]);
  });
});

describe('mandalaCenter', () => {
  test('stays while the selection is on the grid and otherwise moves to the node above it', () => {
    expect(mandalaCenter(tree, null, 'x0')).toBe('root');
    expect(mandalaCenter(tree, 'b0', 'deep')).toBe('b0');
    expect(mandalaCenter(tree, 'root', 'deep')).toBe('x0');
    expect(mandalaCenter(tree, 'root', 'z')).toBe('b9');
    expect(mandalaCenter(tree, 'b1', 'x0')).toBe('root');
    expect(mandalaCenter(tree, 'deleted', 'b1')).toBe('root');
  });
});

describe('moving about a mandala', () => {
  const points = new Map([...layout.boxes].map(([id, box]) => [id, { x: box.x + box.width / 2, y: box.y + box.height / 2 }]));
  test('arrows go to the neighbouring card, whatever its branch', () => {
    expect(navigate(tree, points, 'b0', 'right', 'mandala')).toBe('b1');
    expect(navigate(tree, points, 'b1', 'down', 'mandala')).toBe('root');
    expect(navigate(tree, points, 'root', 'left', 'mandala')).toBe('b3');
  });

  test('Alt+arrow and the ends of a card reorder the cells', () => {
    expect(keyboardMove(tree, 'mandala', 'b1', 'left')).toEqual({ parentId: 'root', beforeId: 'b0' });
    expect(keyboardMove(tree, 'mandala', 'x1', 'up')).toEqual({ parentId: 'root', beforeId: 'b1' });
    const b0 = layout.boxes.get('b0')!;
    expect(findDropTarget(tree, 'mandala', layout.boxes, 'b4', { x: b0.x + 5, y: b0.y + 40 })?.move).toEqual({ parentId: 'root', beforeId: 'b0' });
  });

  test('a node dropped on an empty cell goes under that square, but not into its own branch', () => {
    const cell = layout.blocks[0].empty[2];
    const point = { x: cell.x + 10, y: cell.y + 10 };
    expect(emptyCellParent(tree, layout.blocks, 'b4', point)).toBe('b0');
    expect(emptyCellParent(tree, layout.blocks, 'b0', point)).toBeNull();
    expect(emptyCellParent(tree, layout.blocks, 'b4', { x: 9999, y: 0 })).toBeNull();
  });
});
