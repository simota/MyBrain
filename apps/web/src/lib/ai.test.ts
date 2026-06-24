import { afterEach, describe, expect, test, vi } from 'vitest';
import { HttpAiClient, MockAiClient } from './ai';

describe('HttpAiClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('parses schema-valid ai.v1 suggestions into scoped ghosts', async () => {
    let requestBody: BodyInit | null | undefined;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestBody = init?.body;
      return new Response(
        JSON.stringify({
          schema_version: 'ai.v1',
          candidates: [
            {
              id: 'competitor',
              label: '代替手段',
              type: 'competitor',
              state: 'suggestion',
              reason: '既存の手作業や検索運用も比較対象です。',
              initial_markdown: '既存の手作業や検索運用も比較対象です。',
              confidence: 'low',
              evidence_level: 'assumption',
              created_by: 'ai',
            },
          ],
          questions: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = new HttpAiClient('http://localhost:8787/');
    const result = await client.getGhostSuggestions({ nodeId: 'faq', action: 'competitor_scan' });

    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/v1/nodes/faq/suggestions', expect.any(Object));
    expect(JSON.parse(String(requestBody))).toMatchObject({ action: 'competitor_analysis' });
    expect(result).toMatchObject({ status: 'ok' });
    expect(result.status === 'ok' ? result.ghosts : []).toHaveLength(1);
    expect(result.status === 'ok' ? result.ghosts[0] : null).toMatchObject({
      id: 'ghost-competitor',
      label: '代替手段',
      parentId: 'faq',
      tone: 'amber',
    });
  });

  test('maps local prompt actions to ai.v1 suggestion actions', async () => {
    let requestBody: BodyInit | null | undefined;
    const client = new HttpAiClient('http://localhost:8787');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        requestBody = init?.body;
        return new Response(JSON.stringify({ schema_version: 'ai.v1', candidates: [], questions: [] }));
      }),
    );

    await client.getGhostSuggestions({ nodeId: 'faq', action: 'customer_profile' });

    expect(JSON.parse(String(requestBody))).toMatchObject({ action: 'customer_deep_dive' });
  });

  test('returns ok with no ghosts for schema-valid empty responses', async () => {
    const client = new HttpAiClient('http://localhost:8787');

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ schema_version: 'ai.v1', candidates: [], questions: [] }))));
    await expect(client.getGhostSuggestions({ nodeId: 'faq' })).resolves.toEqual({ status: 'ok', ghosts: [] });
  });

  test('marks over-cap suggestion responses unavailable instead of trimming them', async () => {
    const client = new HttpAiClient('http://localhost:8787');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            schema_version: 'ai.v1',
            candidates: Array.from({ length: 7 }, (_item, index) => ({
              id: `candidate-${index}`,
              label: `候補${index}`,
              type: 'problem',
              state: 'suggestion',
              reason: '候補数上限を超える応答は契約違反です。',
              confidence: 'low',
              evidence_level: 'assumption',
              created_by: 'ai',
            })),
            questions: [],
          }),
        ),
      ),
    );

    await expect(client.getGhostSuggestions({ nodeId: 'faq' })).resolves.toEqual({ status: 'unavailable' });
  });

  test('marks invalid, failed, or thrown responses unavailable', async () => {
    const client = new HttpAiClient('http://localhost:8787');

    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    await expect(client.getGhostSuggestions({ nodeId: 'faq' })).resolves.toEqual({ status: 'unavailable' });

    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
    await expect(client.getGhostSuggestions({ nodeId: 'faq' })).resolves.toEqual({ status: 'unavailable' });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network');
      }),
    );
    await expect(client.getGhostSuggestions({ nodeId: 'faq' })).resolves.toEqual({ status: 'unavailable' });
  });
});

describe('MockAiClient', () => {
  test('returns different scoped ghost labels for each prompt action', async () => {
    const client = new MockAiClient();

    const customerResult = await client.getGhostSuggestions({ nodeId: 'faq', action: 'customer_profile' });
    const pricingResult = await client.getGhostSuggestions({ nodeId: 'faq', action: 'pricing_angle' });
    const customerGhosts = customerResult.status === 'ok' ? customerResult.ghosts : [];
    const pricingGhosts = pricingResult.status === 'ok' ? pricingResult.ghosts : [];

    expect(customerGhosts[0]).toMatchObject({ label: '顧客セグメント', parentId: 'faq' });
    expect(pricingGhosts[0]).toMatchObject({ label: '支払い意欲', parentId: 'faq' });
    expect(customerGhosts[0]?.id).not.toBe(pricingGhosts[0]?.id);
  });

  test('returns local deepening candidates for customer, problem, solution, and revenue categories', async () => {
    const client = new MockAiClient();

    const results = await Promise.all([
      client.getGhostSuggestions({ nodeId: 'faq', action: 'customer_profile' }),
      client.getGhostSuggestions({ nodeId: 'faq', action: 'problem_frame' }),
      client.getGhostSuggestions({ nodeId: 'faq', action: 'solution_generation' }),
      client.getGhostSuggestions({ nodeId: 'faq', action: 'revenue_model' }),
    ]);
    const firstGhosts = results.map((result) => (result.status === 'ok' ? result.ghosts[0] : null));

    expect(firstGhosts).toEqual([
      expect.objectContaining({ label: '顧客セグメント', type: 'customer' }),
      expect.objectContaining({ label: '切実な課題', type: 'problem' }),
      expect.objectContaining({ label: '最小解決策', type: 'solution' }),
      expect.objectContaining({ label: '月額課金', type: 'revenue' }),
    ]);
  });
});
