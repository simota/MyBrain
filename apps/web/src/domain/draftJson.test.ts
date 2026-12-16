import { describe, expect, test } from 'vitest';
import { makeRootNode } from '../data/seed';
import { draftBytes, draftJson, sameDraft, utf8Bytes } from './draftJson';
import type { LocalIdeaMapDraft } from './types';

function draft(): LocalIdeaMapDraft {
  return {
    version: 1, hasStarted: true, theme: '引用 " と \\ と 😀',
    nodes: [
      { ...makeRootNode('根'), displayLabel: undefined },
      { id: 'a', label: '改行\n \ud800', createdBy: 'user', parentId: 'root', position: { left: '1%', top: '2%' }, subitems: ['甲', '乙'], markdownContent: { body: '本文', updatedAt: 'x' } },
    ],
    connections: [{ id: 'c', sourceNodeId: 'root', targetNodeId: 'a', kind: 'custom' }],
    nodeComments: [], selectedNodeId: 'root', selectedPromptActionId: 'customer_profile',
  };
}

describe('draft serialisation', () => {
  test.each<[string, (value: LocalIdeaMapDraft) => LocalIdeaMapDraft]>([
    ['as built', (value) => value],
    ['with empty lists', (value) => ({ ...value, connections: [], nodeComments: [] })],
    ['with its keys in another order', ({ theme, nodes, ...rest }) => ({ nodes, ...rest, theme })],
    ['after one node was replaced', (value) => ({ ...value, nodes: value.nodes.map((node) => node.id === 'a' ? { ...node, label: '新' } : node) })],
  ])('matches JSON.stringify %s', (_name, change) => {
    const base = draft();
    draftJson(base); // Unchanged items now come from the cache.
    const value = change(base);
    expect(draftJson(value)).toBe(JSON.stringify(value));
    expect(draftBytes(value)).toBe(utf8Bytes(JSON.stringify(value)));
  });

  test('compares by content, not by object', () => {
    const base = draft();
    expect(sameDraft(base, draft())).toBe(true);
    expect(sameDraft(undefined, base)).toBe(false);
    expect(sameDraft({ ...base, selectedNodeId: 'a' }, base)).toBe(false);
    expect(sameDraft({ ...base, nodes: [...base.nodes].reverse() }, base)).toBe(false);
    expect(sameDraft({ ...base, connections: [] }, base)).toBe(false);
    expect(sameDraft({ ...base, nodes: base.nodes.map((node) => ({ ...node, label: `${node.label}!` })) }, base)).toBe(false);
  });
});
