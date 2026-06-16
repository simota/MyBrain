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
    const ghosts = await client.getGhostSuggestions({ nodeId: 'faq', action: 'competitor_scan' });

    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/v1/nodes/faq/suggestions', expect.any(Object));
    expect(JSON.parse(String(requestBody))).toMatchObject({ action: 'competitor_scan' });
    expect(ghosts).toHaveLength(1);
    expect(ghosts[0]).toMatchObject({ id: 'ghost-competitor', label: '代替手段', parentId: 'faq', tone: 'amber' });
  });

  test('returns an empty list for invalid, failed, or thrown responses', async () => {
    const client = new HttpAiClient('http://localhost:8787');

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ schema_version: 'ai.v1', candidates: [], questions: [] }))));
    await expect(client.getGhostSuggestions({ nodeId: 'faq' })).resolves.toEqual([]);

    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
    await expect(client.getGhostSuggestions({ nodeId: 'faq' })).resolves.toEqual([]);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network');
      }),
    );
    await expect(client.getGhostSuggestions({ nodeId: 'faq' })).resolves.toEqual([]);
  });
});

describe('MockAiClient', () => {
  test('returns different scoped ghost labels for each prompt action', async () => {
    const client = new MockAiClient();

    const customerGhosts = await client.getGhostSuggestions({ nodeId: 'faq', action: 'customer_profile' });
    const pricingGhosts = await client.getGhostSuggestions({ nodeId: 'faq', action: 'pricing_angle' });

    expect(customerGhosts[0]).toMatchObject({ label: '顧客セグメント', parentId: 'faq' });
    expect(pricingGhosts[0]).toMatchObject({ label: '支払い意欲', parentId: 'faq' });
    expect(customerGhosts[0]?.id).not.toBe(pricingGhosts[0]?.id);
  });
});
