import { describe, expect, test } from 'vitest';
import { makeRootNode } from '../data/seed';
import { makeNode } from './nodeFactory';
import { DRAFT_LIMITS, isLocalIdeaMapDraft, parseLocalIdeaMapDraft, withinTextLimit } from './draftValidation';
import type { LocalIdeaMapDraft } from './types';

function validDraft(): LocalIdeaMapDraft {
  return {
    version: 1,
    hasStarted: true,
    theme: '検証テーマ',
    nodes: [makeRootNode('検証テーマ'), makeNode('child', '顧客', 'customer', { left: '20%', top: '30%' }, { parentId: 'root' })],
    connections: [{ id: 'edge-1', sourceNodeId: 'root', targetNodeId: 'child', kind: 'custom' }],
    nodeComments: [],
    selectedNodeId: 'root',
    selectedPromptActionId: 'customer_profile',
  };
}

// The draft guard is the single gate for local storage, JSON import and recovery: anything it accepts
// becomes editable map state, so each structural invariant is checked here at the boundary.
describe('isLocalIdeaMapDraft', () => {
  test('accepts a well-formed draft', () => {
    expect(isLocalIdeaMapDraft(validDraft())).toBe(true);
  });

  test('rejects unknown top-level and node fields (no stale ghost/candidate data)', () => {
    expect(isLocalIdeaMapDraft({ ...validDraft(), ghostNodes: [] })).toBe(false);
    const draft = validDraft();
    expect(isLocalIdeaMapDraft({ ...draft, nodes: [{ ...draft.nodes[0], candidate: true }, draft.nodes[1]] })).toBe(false);
  });

  test('rejects parent cycles and dangling parents', () => {
    const draft = validDraft();
    const cyclic = { ...draft, nodes: [{ ...draft.nodes[0], parentId: 'child' }, draft.nodes[1]] };
    expect(isLocalIdeaMapDraft(cyclic)).toBe(false);
    const dangling = { ...draft, nodes: [draft.nodes[0], { ...draft.nodes[1], parentId: 'missing' }] };
    expect(isLocalIdeaMapDraft(dangling)).toBe(false);
  });

  test('rejects duplicate ids, a missing selection and edges to unknown nodes', () => {
    const draft = validDraft();
    expect(isLocalIdeaMapDraft({ ...draft, nodes: [draft.nodes[0], { ...draft.nodes[1], id: 'root' }] })).toBe(false);
    expect(isLocalIdeaMapDraft({ ...draft, selectedNodeId: 'nope' })).toBe(false);
    expect(isLocalIdeaMapDraft({ ...draft, connections: [{ id: 'e', sourceNodeId: 'root', targetNodeId: 'ghost', kind: 'custom' }] })).toBe(false);
  });

  test('enforces text limits at their exact boundary', () => {
    const draft = validDraft();
    const atLimit = 'あ'.repeat(DRAFT_LIMITS.label);
    expect(isLocalIdeaMapDraft({ ...draft, nodes: [draft.nodes[0], { ...draft.nodes[1], label: atLimit }] })).toBe(true);
    expect(isLocalIdeaMapDraft({ ...draft, nodes: [draft.nodes[0], { ...draft.nodes[1], label: `${atLimit}あ` }] })).toBe(false);
    expect(isLocalIdeaMapDraft({ ...draft, nodes: [draft.nodes[0], { ...draft.nodes[1], label: '   ' }] })).toBe(false);
  });

  test('rejects markdown bodies over the UTF-8 byte limit', () => {
    const draft = validDraft();
    const body = 'あ'.repeat(Math.floor(DRAFT_LIMITS.markdownBytes / 3) + 1);
    const node = { ...draft.nodes[1], markdownContent: { body, updatedAt: '2026-11-07T00:00:00Z' } };
    expect(isLocalIdeaMapDraft({ ...draft, nodes: [draft.nodes[0], node] })).toBe(false);
  });
});

describe('position and text helpers', () => {
  test('a draft from outside is valid only in app-state form until it is parsed', () => {
    const draft = validDraft();
    const legacy = { ...draft, nodes: draft.nodes.map((node, index) => index === 0 ? { ...node, position: { right: '8px', bottom: 4 } } : node) };
    expect(isLocalIdeaMapDraft(legacy)).toBe(false);
    const parsed = parseLocalIdeaMapDraft(legacy);
    expect(parsed?.nodes[0]?.position).toEqual({ right: '8%', bottom: '4%' });
    expect(parsed && isLocalIdeaMapDraft(parsed)).toBe(true);
    expect(parseLocalIdeaMapDraft(validDraft())).toEqual(validDraft());
    expect(parseLocalIdeaMapDraft({ ...draft, nodes: [{ ...draft.nodes[0], position: { left: 'calc(1px)' } }] })).toBeNull();
    expect(parseLocalIdeaMapDraft({ ...draft, nodes: [{ ...draft.nodes[0], position: { center: '1%' } }] })).toBeNull();
  });

  test('counts code points, not UTF-16 units', () => {
    expect(withinTextLimit('😀'.repeat(3), 3)).toBe(true);
    expect(withinTextLimit('😀'.repeat(4), 3)).toBe(false);
  });
});
