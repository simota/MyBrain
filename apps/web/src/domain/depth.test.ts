import { describe, expect, test } from 'vitest';
import { computeNodeDepths } from './depth';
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

describe('computeNodeDepths', () => {
  test('a node without a parent is depth 0', () => {
    const depths = computeNodeDepths([node('root'), node('orphan')]);

    expect(depths.get('root')).toBe(0);
    expect(depths.get('orphan')).toBe(0);
  });

  test('counts parent hops down a chain', () => {
    const depths = computeNodeDepths([node('a'), node('b', 'a'), node('c', 'b'), node('d', 'c')]);

    expect(depths.get('a')).toBe(0);
    expect(depths.get('b')).toBe(1);
    expect(depths.get('c')).toBe(2);
    expect(depths.get('d')).toBe(3);
  });

  test('a parentId pointing at a missing node falls back to depth 0', () => {
    const depths = computeNodeDepths([node('child', 'missing-parent')]);

    expect(depths.get('child')).toBe(0);
  });

  test('a cyclic parent chain resolves without infinite recursion', () => {
    const depths = computeNodeDepths([node('a', 'b'), node('b', 'a')]);

    expect(depths.get('a')).toBeTypeOf('number');
    expect(depths.get('b')).toBeTypeOf('number');
  });
});
