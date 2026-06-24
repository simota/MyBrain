import { describe, expect, test } from 'vitest';
import { MAX_VISIBLE_GHOSTS } from '../data/constants';
import { isAiV1SuggestionsResponse, parseAiV1SuggestionsResponse } from './schema';

// ─── helpers ────────────────────────────────────────────────────────────────

function candidate(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'cand-1',
    label: '候補ラベル',
    type: 'problem',
    state: 'suggestion',
    reason: '理由です',
    initial_markdown: '理由です',
    confidence: 'low',
    evidence_level: 'assumption',
    created_by: 'ai',
    ...overrides,
  };
}

function validResponse(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 'ai.v1',
    candidates: [candidate()],
    questions: [],
    ...overrides,
  };
}

// ─── toTone – per NodeType ───────────────────────────────────────────────────

describe('parseAiV1SuggestionsResponse – toTone', () => {
  test('risk candidate gets tone "danger"', () => {
    const resp = validResponse({ candidates: [candidate({ id: 'r1', type: 'risk' })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts).toHaveLength(1);
    expect(ghosts[0].tone).toBe('danger');
  });

  test('solution candidate gets tone "purple"', () => {
    const resp = validResponse({ candidates: [candidate({ id: 's1', type: 'solution' })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts[0].tone).toBe('purple');
  });

  test('mvp candidate gets tone "purple"', () => {
    const resp = validResponse({ candidates: [candidate({ id: 'm1', type: 'mvp' })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts[0].tone).toBe('purple');
  });

  test('competitor candidate gets tone "amber"', () => {
    const resp = validResponse({ candidates: [candidate({ id: 'c1', type: 'competitor' })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts[0].tone).toBe('amber');
  });

  test('customer candidate gets tone "blue" (default)', () => {
    const resp = validResponse({ candidates: [candidate({ id: 'cu1', type: 'customer' })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts[0].tone).toBe('blue');
  });

  test('problem candidate gets tone "blue" (default)', () => {
    const resp = validResponse({ candidates: [candidate({ id: 'p1', type: 'problem' })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts[0].tone).toBe('blue');
  });

  test('revenue candidate gets tone "blue" (default)', () => {
    const resp = validResponse({ candidates: [candidate({ id: 'rev1', type: 'revenue' })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts[0].tone).toBe('blue');
  });
});

// ─── label boundary 120 vs 121 ───────────────────────────────────────────────

describe('parseAiV1SuggestionsResponse – label length boundary', () => {
  test('label of exactly 120 chars is accepted', () => {
    const label120 = 'あ'.repeat(120);
    const resp = validResponse({ candidates: [candidate({ id: 'l1', label: label120 })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts).toHaveLength(1);
    expect(ghosts[0].label).toBe(label120);
  });

  test('label of 121 chars is rejected (whole response becomes empty)', () => {
    const label121 = 'あ'.repeat(121);
    const resp = validResponse({ candidates: [candidate({ id: 'l2', label: label121 })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    // isAiV1SuggestionsResponse rejects the whole envelope when any candidate is invalid.
    expect(ghosts).toHaveLength(0);
  });
});

// ─── over-cap (>6) questions rejected ────────────────────────────────────────

describe('isAiV1SuggestionsResponse – cap enforcement', () => {
  test('exactly MAX_VISIBLE_GHOSTS candidates is valid', () => {
    const candidates = Array.from({ length: MAX_VISIBLE_GHOSTS }, (_, i) =>
      candidate({ id: `c${i}` }),
    );
    const resp = validResponse({ candidates, questions: [] });
    expect(isAiV1SuggestionsResponse(resp)).toBe(true);
  });

  test('MAX_VISIBLE_GHOSTS + 1 candidates is invalid', () => {
    const candidates = Array.from({ length: MAX_VISIBLE_GHOSTS + 1 }, (_, i) =>
      candidate({ id: `c${i}` }),
    );
    const resp = validResponse({ candidates, questions: [] });
    expect(isAiV1SuggestionsResponse(resp)).toBe(false);
  });

  test('exactly MAX_VISIBLE_GHOSTS questions is valid', () => {
    const questions = Array.from({ length: MAX_VISIBLE_GHOSTS }, (_, i) => `質問${i}`);
    const resp = validResponse({ candidates: [], questions });
    expect(isAiV1SuggestionsResponse(resp)).toBe(true);
  });

  test('MAX_VISIBLE_GHOSTS + 1 questions is invalid', () => {
    const questions = Array.from({ length: MAX_VISIBLE_GHOSTS + 1 }, (_, i) => `質問${i}`);
    const resp = validResponse({ candidates: [], questions });
    expect(isAiV1SuggestionsResponse(resp)).toBe(false);
  });

  test('over-cap response produces empty ghosts array from parseAiV1SuggestionsResponse', () => {
    const candidates = Array.from({ length: MAX_VISIBLE_GHOSTS + 1 }, (_, i) =>
      candidate({ id: `c${i}` }),
    );
    const resp = validResponse({ candidates, questions: [] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts).toHaveLength(0);
  });
});

// ─── missing id / label / type=root candidates ───────────────────────────────

describe('parseAiV1SuggestionsResponse – invalid candidates return []', () => {
  test('missing id returns empty array', () => {
    const resp = validResponse({ candidates: [candidate({ id: undefined })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts).toHaveLength(0);
  });

  test('missing label returns empty array', () => {
    const resp = validResponse({ candidates: [candidate({ label: undefined })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts).toHaveLength(0);
  });

  test('type="root" is rejected and returns empty array', () => {
    const resp = validResponse({ candidates: [candidate({ type: 'root' })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    // "root" is not in the nodeTypes set so the whole envelope is invalid.
    expect(ghosts).toHaveLength(0);
  });

  test('empty-string id returns empty array', () => {
    const resp = validResponse({ candidates: [candidate({ id: '' })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts).toHaveLength(0);
  });

  test('whitespace-only label returns empty array', () => {
    const resp = validResponse({ candidates: [candidate({ label: '   ' })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts).toHaveLength(0);
  });

  test('non-object candidate returns empty array', () => {
    const resp = validResponse({ candidates: ['not-an-object'] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts).toHaveLength(0);
  });
});

// ─── top-level structure guards ──────────────────────────────────────────────

describe('isAiV1SuggestionsResponse – top-level guards', () => {
  test('returns false for null', () => {
    expect(isAiV1SuggestionsResponse(null)).toBe(false);
  });

  test('returns false for a string', () => {
    expect(isAiV1SuggestionsResponse('ai.v1')).toBe(false);
  });

  test('returns false when schema_version is wrong', () => {
    const resp = validResponse({ schema_version: 'ai.v2' });
    expect(isAiV1SuggestionsResponse(resp)).toBe(false);
  });

  test('returns false when candidates is missing', () => {
    const { candidates: _c, ...rest } = validResponse() as { candidates: unknown; [key: string]: unknown };
    expect(isAiV1SuggestionsResponse(rest)).toBe(false);
  });

  test('returns false when questions is missing', () => {
    const { questions: _q, ...rest } = validResponse() as { questions: unknown; [key: string]: unknown };
    expect(isAiV1SuggestionsResponse(rest)).toBe(false);
  });

  test('returns true for a minimal valid response with empty arrays', () => {
    expect(isAiV1SuggestionsResponse({ schema_version: 'ai.v1', candidates: [], questions: [] })).toBe(true);
  });
});

// ─── ghost id prefixing ───────────────────────────────────────────────────────

describe('parseAiV1SuggestionsResponse – ghost id prefixing', () => {
  test('ghost id is prefixed with "ghost-"', () => {
    const resp = validResponse({ candidates: [candidate({ id: 'my-id' })] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'parent');
    expect(ghosts[0].id).toBe('ghost-my-id');
  });

  test('parentId matches the supplied parentId argument', () => {
    const resp = validResponse({ candidates: [candidate()] });
    const ghosts = parseAiV1SuggestionsResponse(resp, 'node-42');
    expect(ghosts[0].parentId).toBe('node-42');
  });
});
