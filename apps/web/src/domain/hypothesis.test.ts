import { describe, expect, test } from 'vitest';
import { buildHypothesis } from './hypothesis';
import type { IdeaNode } from './types';

// ─── helpers ────────────────────────────────────────────────────────────────

function node(
  id: string,
  type: IdeaNode['type'],
  overrides: Partial<IdeaNode> = {},
): IdeaNode {
  return {
    id,
    label: id,
    type,
    state: 'confirmed',
    createdBy: 'user',
    position: { left: '0%', top: '0%' },
    ...overrides,
  };
}

const ROOT = node('root', 'root', { label: 'FAQボット' });

// ─── confidence ─────────────────────────────────────────────────────────────

describe('buildHypothesis – confidence', () => {
  test('is "low" when there are no risks and no competitors', () => {
    const nodes = [
      ROOT,
      node('c1', 'customer'),
      node('p1', 'problem'),
    ];
    const result = buildHypothesis(ROOT, nodes);
    expect(result.confidence).toBe('low');
  });

  test('is "medium" when at least one risk is present', () => {
    const nodes = [ROOT, node('r1', 'risk')];
    const result = buildHypothesis(ROOT, nodes);
    expect(result.confidence).toBe('medium');
  });

  test('is "medium" when at least one competitor is present', () => {
    const nodes = [ROOT, node('comp1', 'competitor')];
    const result = buildHypothesis(ROOT, nodes);
    expect(result.confidence).toBe('medium');
  });

  test('is "medium" when both risks and competitors are present', () => {
    const nodes = [ROOT, node('r1', 'risk'), node('comp1', 'competitor')];
    const result = buildHypothesis(ROOT, nodes);
    expect(result.confidence).toBe('medium');
  });

  test('is "low" with no nodes (root only)', () => {
    const result = buildHypothesis(ROOT, [ROOT]);
    expect(result.confidence).toBe('low');
  });
});

// ─── rejected nodes excluded ─────────────────────────────────────────────────

describe('buildHypothesis – rejected nodes excluded', () => {
  test('rejected risks do not lift confidence to "medium"', () => {
    const nodes = [
      ROOT,
      node('r1', 'risk', { state: 'rejected' }),
    ];
    const result = buildHypothesis(ROOT, nodes);
    expect(result.confidence).toBe('low');
  });

  test('rejected competitors do not lift confidence to "medium"', () => {
    const nodes = [
      ROOT,
      node('comp1', 'competitor', { state: 'rejected' }),
    ];
    const result = buildHypothesis(ROOT, nodes);
    expect(result.confidence).toBe('low');
  });

  test('rejected customers are excluded from who field', () => {
    const nodes = [
      ROOT,
      node('cust-ok', 'customer', { label: '中小企業' }),
      node('cust-rej', 'customer', { label: '大手企業', state: 'rejected' }),
    ];
    const result = buildHypothesis(ROOT, nodes);
    expect(result.who).toBe('中小企業');
    expect(result.who).not.toContain('大手企業');
  });

  test('rejected problems are excluded from problem field', () => {
    const nodes = [
      ROOT,
      node('prob-ok', 'problem', { label: '情報が散在している' }),
      node('prob-rej', 'problem', { label: '問題なし', state: 'rejected' }),
    ];
    const result = buildHypothesis(ROOT, nodes);
    expect(result.problem).toContain('情報が散在している');
    expect(result.problem).not.toContain('問題なし');
  });
});

// ─── fallback values ─────────────────────────────────────────────────────────

describe('buildHypothesis – fallback values', () => {
  test('who falls back to default when no customers exist', () => {
    const result = buildHypothesis(ROOT, [ROOT]);
    expect(result.who).toBe('50〜300名規模の企業');
  });

  test('problem falls back to a string containing the selected node label when no problems exist', () => {
    const result = buildHypothesis(ROOT, [ROOT]);
    expect(result.problem).toContain(ROOT.label);
  });

  test('solution falls back to a string containing the selected node label when no solutions exist', () => {
    const result = buildHypothesis(ROOT, [ROOT]);
    expect(result.solution).toContain(ROOT.label);
  });

  test('validation falls back to default interview action when no mvp exists', () => {
    const result = buildHypothesis(ROOT, [ROOT]);
    expect(result.validation).toContain('5社');
  });

  test('openQuestions always returns exactly 3 items', () => {
    const result = buildHypothesis(ROOT, [ROOT]);
    expect(result.openQuestions).toHaveLength(3);
  });
});

// ─── subitems ────────────────────────────────────────────────────────────────

describe('buildHypothesis – subitems', () => {
  test('node with subitems expands into subitems for who/problem/solution', () => {
    const nodes = [
      ROOT,
      node('c1', 'customer', { subitems: ['中小企業A', '中小企業B'] }),
    ];
    const result = buildHypothesis(ROOT, nodes);
    expect(result.who).toContain('中小企業A');
    expect(result.who).toContain('中小企業B');
  });

  test('openQuestions references the first competitor when present', () => {
    const nodes = [ROOT, node('comp1', 'competitor', { label: 'Slack' })];
    const result = buildHypothesis(ROOT, nodes);
    const hasSlack = result.openQuestions.some((q) => q.includes('Slack'));
    expect(hasSlack).toBe(true);
  });

  test('openQuestions references the first risk when present', () => {
    const nodes = [ROOT, node('r1', 'risk', { label: 'データ漏洩' })];
    const result = buildHypothesis(ROOT, nodes);
    const hasRisk = result.openQuestions.some((q) => q.includes('データ漏洩'));
    expect(hasRisk).toBe(true);
  });
});
