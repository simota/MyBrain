import { describe, expect, test } from 'vitest';
import { findDropTarget, type TreeBox } from './treeLayout';
import { layoutPyramid, pyramidLinkPath } from './pyramidLayout';
import { buildTree, keyboardMove, navigate, outlineOrder } from './treeStructure';
import type { IdeaNode } from './types';

const node = (id: string, parentId?: string): IdeaNode => ({
  id, label: id, parentId, type: id === 'root' ? 'root' : 'idea', createdBy: 'user', position: { left: '50%', top: '50%' },
});
// a lists its leaves; b has a branch of its own, so its children lie in a row.
const tree = buildTree([
  node('root'), node('a', 'root'), node('b', 'root'), node('c', 'root'),
  node('a1', 'a'), node('a2', 'a'), node('a3', 'a'), node('b1', 'b'), node('b2', 'b'), node('b11', 'b1'), node('b12', 'b1'),
]);
const sizeOf = (id: string) => ({ width: 80 + id.length * 30, height: id === 'a' ? 120 : 30 + id.length * 8 });
const { boxes, bounds } = layoutPyramid(tree, new Set(outlineOrder(tree)), sizeOf);
const overlaps = (a: TreeBox, b: TreeBox) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const points = new Map([...boxes].map(([id, box]) => [id, { x: box.x + box.width / 2, y: box.y + box.height / 2 }]));

describe('layoutPyramid', () => {
  test('puts the theme on top at the origin and never overlaps cards', () => {
    const all = [...boxes.values()];
    expect(all).toHaveLength(11);
    all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)));
    expect(points.get('root')).toEqual({ x: 0, y: 0 });
    expect(bounds.top).toBe(boxes.get('root')!.y);
  });

  test('rows share a top edge, and leaves are listed under their parent', () => {
    expect(new Set(['a', 'b', 'c'].map((id) => boxes.get(id)!.y)).size).toBe(1);
    expect(boxes.get('b1')!.y).toBe(boxes.get('b2')!.y);
    expect(new Set(['a1', 'a2', 'a3'].map((id) => boxes.get(id)!.x)).size).toBe(1);
    expect(boxes.get('a2')!.y).toBeGreaterThan(boxes.get('a1')!.y);
  });

  test('links reach the top of a card in a row and the side of a listed one', () => {
    const c = boxes.get('c')!;
    const a1 = boxes.get('a1')!;
    expect(pyramidLinkPath(boxes.get('root')!, c)).toMatch(new RegExp(`L ${c.x + c.width / 2} ${c.y}$`));
    expect(pyramidLinkPath(boxes.get('a')!, a1)).toMatch(new RegExp(`L ${a1.x} ${a1.y + a1.height / 2}$`));
  });

  test('a theme without children and hidden branches still lay out', () => {
    expect([...layoutPyramid(tree, new Set(['root']), sizeOf).boxes.keys()]).toEqual(['root']);
    expect([...layoutPyramid(tree, new Set(['root', 'a', 'b']), sizeOf).boxes.keys()]).toEqual(['root', 'a', 'b']);
  });
});

describe('moving about a pyramid', () => {
  test('arrows follow what is on screen', () => {
    const go = (id: string, direction: Parameters<typeof navigate>[3]) => navigate(tree, points, id, direction, 'pyramid');
    expect(go('root', 'up')).toBeNull();
    expect(go('a', 'right')).toBe('b');
    expect(go('a', 'up')).toBe('root');
    expect(go('a', 'down')).toBe('a1');
    expect(go('a1', 'down')).toBe('a2');
    expect(go('a1', 'up')).toBe('a');
    expect(go('a3', 'down')).toBeNull();
    expect(go('b2', 'left')).toBe('b1');
  });

  test('Alt+arrow reorders along the row or the list, and crosses levels the other way', () => {
    expect(keyboardMove(tree, 'pyramid', 'b', 'left')).toEqual({ parentId: 'root', beforeId: 'a' });
    expect(keyboardMove(tree, 'pyramid', 'b', 'down')).toEqual({ parentId: 'a' });
    expect(keyboardMove(tree, 'pyramid', 'b1', 'up')).toEqual({ parentId: 'root', beforeId: 'c' });
    expect(keyboardMove(tree, 'pyramid', 'a2', 'up')).toEqual({ parentId: 'a', beforeId: 'a1' });
    expect(keyboardMove(tree, 'pyramid', 'a2', 'left')).toEqual({ parentId: 'root', beforeId: 'b' });
  });

  test('the ends of a card in a row mean before and after', () => {
    const b = boxes.get('b')!;
    const at = (ratio: number) => findDropTarget(tree, 'pyramid', boxes, 'c', { x: b.x + b.width * ratio, y: b.y + 5 });
    expect(at(0.1)).toEqual({ overId: 'b', placement: 'before', move: { parentId: 'root', beforeId: 'b' } });
    expect(at(0.5)).toEqual({ overId: 'b', placement: 'child', move: { parentId: 'b' } });
    expect(at(0.9)).toEqual({ overId: 'b', placement: 'after', move: { parentId: 'root' } });
  });
});
