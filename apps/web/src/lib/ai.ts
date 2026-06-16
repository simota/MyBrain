import { initialGhosts } from '../data/seed';
import type { GhostSuggestion } from '../domain/types';
import { parseAiV1SuggestionsResponse } from './schema';

export interface AiSuggestionRequest {
  nodeId: string;
  action?: string;
  context?: Record<string, unknown>;
}

export interface AiClient {
  getGhostSuggestions(input: AiSuggestionRequest): Promise<GhostSuggestion[]>;
}

export class MockAiClient implements AiClient {
  async getGhostSuggestions(input: AiSuggestionRequest): Promise<GhostSuggestion[]> {
    return initialGhosts.map((ghost) => ({
      ...ghost,
      id: `${ghost.id}-${input.nodeId}`,
      parentId: input.nodeId,
    }));
  }
}

export class HttpAiClient implements AiClient {
  constructor(private readonly baseUrl: string) {}

  async getGhostSuggestions(input: AiSuggestionRequest): Promise<GhostSuggestion[]> {
    try {
      const response = await fetch(`${this.baseUrl.replace(/\/$/, '')}/v1/nodes/${encodeURIComponent(input.nodeId)}/suggestions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: input.action ?? 'problem_deep_dive',
          context: input.context ?? {},
        }),
      });

      if (!response.ok) return [];
      return parseAiV1SuggestionsResponse(await response.json(), input.nodeId);
    } catch (_error: unknown) {
      return [];
    }
  }
}

export function createAiClient(baseUrl = import.meta.env.VITE_API_BASE_URL): AiClient {
  return baseUrl ? new HttpAiClient(baseUrl) : new MockAiClient();
}
