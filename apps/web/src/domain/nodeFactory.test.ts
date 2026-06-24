import { describe, expect, test } from 'vitest';
import { confirmGhost, makeGhost, makeNode } from './nodeFactory';
import type { GhostSuggestion } from './types';

// ─── helpers ────────────────────────────────────────────────────────────────

function ghost(overrides: Partial<GhostSuggestion> = {}): GhostSuggestion {
  return {
    id: 'ghost-001',
    label: '候補ラベル',
    type: 'problem',
    reason: '重要な課題です',
    initialBlocks: [{ id: 'ghost-001-hypothesis-1', type: 'hypothesis', text: '課題: 重要な課題です' }],
    position: { left: '20%', top: '30%' },
    parentId: 'parent-1',
    tone: 'blue',
    ...overrides,
  };
}

// ─── confirmGhost – not edited ───────────────────────────────────────────────

describe('confirmGhost – edited=false (default)', () => {
  test('preserves the ghost label verbatim', () => {
    const node = confirmGhost(ghost());
    expect(node.label).toBe('候補ラベル');
  });

  test('rewrites ghost-<id> to accepted-<id>', () => {
    const node = confirmGhost(ghost({ id: 'ghost-abc123' }));
    expect(node.id).toBe('accepted-abc123');
  });

  test('state is "confirmed"', () => {
    const node = confirmGhost(ghost());
    expect(node.state).toBe('confirmed');
  });

  test('icon is "✓"', () => {
    const node = confirmGhost(ghost());
    expect(node.icon).toBe('✓');
  });

  test('inherits parentId and position from ghost', () => {
    const g = ghost({ parentId: 'p-99', position: { left: '15%', top: '25%' } });
    const node = confirmGhost(g);
    expect(node.parentId).toBe('p-99');
    expect(node.position).toEqual({ left: '15%', top: '25%' });
  });

  test('confidence is "medium"', () => {
    const node = confirmGhost(ghost());
    expect(node.confidence).toBe('medium');
  });
});

// ─── confirmGhost – edited=true, empty editedLabel ──────────────────────────

describe('confirmGhost – edited=true, empty or whitespace-only editedLabel', () => {
  test('appends （編集済み） suffix when editedLabel is undefined', () => {
    const node = confirmGhost(ghost(), true);
    expect(node.label).toBe('候補ラベル（編集済み）');
  });

  test('appends （編集済み） suffix when editedLabel is empty string', () => {
    const node = confirmGhost(ghost(), true, '');
    expect(node.label).toBe('候補ラベル（編集済み）');
  });

  test('appends （編集済み） suffix when editedLabel is whitespace only', () => {
    const node = confirmGhost(ghost(), true, '   ');
    expect(node.label).toBe('候補ラベル（編集済み）');
  });

  test('state is "edited"', () => {
    const node = confirmGhost(ghost(), true);
    expect(node.state).toBe('edited');
  });

  test('icon is "✎"', () => {
    const node = confirmGhost(ghost(), true);
    expect(node.icon).toBe('✎');
  });
});

// ─── confirmGhost – edited=true, trimmed editedLabel ─────────────────────────

describe('confirmGhost – edited=true, non-empty trimmed editedLabel', () => {
  test('uses the trimmed custom label, not the ghost label', () => {
    const node = confirmGhost(ghost(), true, '新しいラベル');
    expect(node.label).toBe('新しいラベル');
  });

  test('trims surrounding whitespace from the custom label', () => {
    const node = confirmGhost(ghost(), true, '  整形済み  ');
    expect(node.label).toBe('整形済み');
  });

  test('does NOT append （編集済み） when custom label is provided', () => {
    const node = confirmGhost(ghost(), true, '独自ラベル');
    expect(node.label).not.toContain('（編集済み）');
  });

  test('state is "edited" even with a custom label', () => {
    const node = confirmGhost(ghost(), true, '独自ラベル');
    expect(node.state).toBe('edited');
  });

  test('id rewrite still applies with a custom label', () => {
    const node = confirmGhost(ghost({ id: 'ghost-xyz' }), true, '独自ラベル');
    expect(node.id).toBe('accepted-xyz');
  });
});

// ─── confirmGhost – id rewrite ───────────────────────────────────────────────

describe('confirmGhost – id rewrite', () => {
  test('replaces the leading "ghost-" prefix with "accepted-"', () => {
    const node = confirmGhost(ghost({ id: 'ghost-competitor-01' }));
    expect(node.id).toBe('accepted-competitor-01');
  });

  test('result id does not start with "ghost-"', () => {
    const node = confirmGhost(ghost());
    expect(node.id.startsWith('ghost-')).toBe(false);
  });
});

// ─── makeNode ────────────────────────────────────────────────────────────────

describe('makeNode', () => {
  test('creates an IdeaNode with the supplied id, label, type, position', () => {
    const n = makeNode('n1', 'テストラベル', 'solution', { left: '50%', top: '50%' });
    expect(n.id).toBe('n1');
    expect(n.label).toBe('テストラベル');
    expect(n.type).toBe('solution');
    expect(n.position).toEqual({ left: '50%', top: '50%' });
  });

  test('defaults state to "confirmed"', () => {
    const n = makeNode('n1', 'x', 'idea', { left: '0%', top: '0%' });
    expect(n.state).toBe('confirmed');
  });

  test('overrides are applied over defaults', () => {
    const n = makeNode('n1', 'x', 'idea', { left: '0%', top: '0%' }, { state: 'edited', createdBy: 'user' });
    expect(n.state).toBe('edited');
    expect(n.createdBy).toBe('user');
  });
});

// ─── makeGhost ───────────────────────────────────────────────────────────────

describe('makeGhost', () => {
  test('creates a GhostSuggestion with all required fields', () => {
    const g = makeGhost('ghost-g1', 'ゴーストラベル', 'customer', { left: '10%', top: '20%' }, 'parent-x', '理由です');
    expect(g.id).toBe('ghost-g1');
    expect(g.label).toBe('ゴーストラベル');
    expect(g.type).toBe('customer');
    expect(g.parentId).toBe('parent-x');
    expect(g.reason).toBe('理由です');
  });

  test('defaults tone to "blue" when omitted', () => {
    const g = makeGhost('ghost-g1', 'x', 'idea', { left: '0%', top: '0%' }, 'p', 'r');
    expect(g.tone).toBe('blue');
  });

  test('accepts an explicit tone override', () => {
    const g = makeGhost('ghost-g1', 'x', 'risk', { left: '0%', top: '0%' }, 'p', 'r', 'danger');
    expect(g.tone).toBe('danger');
  });
});
