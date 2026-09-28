import { describe, expect, test } from 'vitest';
import { deriveNodeDisplayMarker, effectiveTone } from './nodeContent';
import type { IdeaNode, NodeType } from './types';

const TYPES: NodeType[] = ['customer', 'problem', 'solution', 'revenue', 'competitor', 'risk', 'mvp', 'learning'];

function typed(type: NodeType, extra: Partial<IdeaNode> = {}): IdeaNode {
  return { id: type, label: type, type, parentId: 'root', createdBy: 'user', position: { left: '0%', top: '0%' }, ...extra };
}

describe('deriveNodeDisplayMarker', () => {
  test('gives every type its own glyph and name', () => {
    const markers = TYPES.map((type) => deriveNodeDisplayMarker(typed(type)));
    expect(new Set(markers.map((marker) => marker.icon)).size).toBe(TYPES.length);
    expect(new Set(markers.map((marker) => marker.label)).size).toBe(TYPES.length);
  });

  test('never marks a risk as done', () => {
    expect(deriveNodeDisplayMarker(typed('risk')).icon).not.toBe('✓');
  });

  test('a typed node keeps its type marker even when its body has a heading', () => {
    const node = typed('mvp', { markdownContent: { body: '## 検証', updatedAt: '2026-09-28T00:00:00.000Z' } });
    expect(deriveNodeDisplayMarker(node)).toMatchObject({ label: 'MVP', source: 'legacy' });
  });
});

describe('effectiveTone', () => {
  test('uses the user tone when set', () => {
    expect(effectiveTone({ type: 'problem', tone: 'blue' })).toBe('blue');
  });

  test('falls back to the type tone, and plain ideas stay neutral', () => {
    expect(effectiveTone({ type: 'risk' })).toBe('danger');
    expect(effectiveTone({ type: 'idea' })).toBe('default');
  });
});
