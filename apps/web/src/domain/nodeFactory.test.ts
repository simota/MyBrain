import { describe, expect, test } from 'vitest';
import { makeRootNode } from '../data/seed';
import { makeNode } from './nodeFactory';

describe('makeNode', () => {
  test('creates an IdeaNode with the supplied id, label, type, position', () => {
    const n = makeNode('n1', 'テストラベル', 'solution', { left: '50%', top: '50%' });
    expect(n.id).toBe('n1');
    expect(n.label).toBe('テストラベル');
    expect(n.type).toBe('solution');
    expect(n.position).toEqual({ left: '50%', top: '50%' });
  });

  // Nodes made in the app are the user's; AI-written nodes only arrive from the server over MCP.
  test('defaults createdBy to "user"', () => {
    const n = makeNode('n1', 'x', 'idea', { left: '0%', top: '0%' });
    expect(n.createdBy).toBe('user');
  });

  test('the theme node a user starts is not marked as AI-written', () => {
    expect(makeRootNode('テーマ').createdBy).toBe('user');
  });

  test('overrides are applied over defaults', () => {
    const n = makeNode('n1', 'x', 'idea', { left: '0%', top: '0%' }, { createdBy: 'ai', tone: 'green' });
    expect(n.createdBy).toBe('ai');
    expect(n.tone).toBe('green');
  });
});
