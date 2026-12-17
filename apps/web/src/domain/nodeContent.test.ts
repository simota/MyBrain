import { describe, expect, test } from 'vitest';
import { deriveNodeDisplayMarker, effectiveTone, isDeletableNode, themeNodeId } from './nodeContent';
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

describe('themeNodeId / isDeletableNode', () => {
  const at = { left: '0%', top: '0%' } as const;
  const theme: IdeaNode = { id: 'theme', label: 'テーマ', type: 'root', createdBy: 'user', position: at };
  const branch: IdeaNode = { id: 'b', label: '枝', type: 'idea', parentId: 'theme', createdBy: 'user', position: at };
  const nestedRoot: IdeaNode = { id: 'r2', label: '別のルート', type: 'root', parentId: 'b', createdBy: 'user', position: at };

  test('the theme is the first parentless root node, else the first parentless node', () => {
    expect(themeNodeId([branch, theme])).toBe('theme');
    expect(themeNodeId([{ ...theme, type: 'idea' }, branch])).toBe('theme');
    expect(themeNodeId([])).toBeUndefined();
  });

  test('neither the theme node nor any root-typed node can be deleted', () => {
    const nodes = [theme, branch, nestedRoot];
    expect(isDeletableNode(nodes, theme)).toBe(false);
    expect(isDeletableNode(nodes, nestedRoot)).toBe(false);
    expect(isDeletableNode(nodes, branch)).toBe(true);
  });
});
