import { initialGhosts } from '../data/seed';
import type { GhostSuggestion } from '../domain/types';
import { isAiV1SuggestionsResponse, parseAiV1SuggestionsResponse } from './schema';

export interface AiSuggestionRequest {
  nodeId: string;
  action?: string;
  context?: Record<string, unknown>;
}

export type AiSuggestionResult = { status: 'ok'; ghosts: GhostSuggestion[] } | { status: 'unavailable' };

export interface AiClient {
  getGhostSuggestions(input: AiSuggestionRequest): Promise<AiSuggestionResult>;
}

type MockGhostTemplate = Pick<GhostSuggestion, 'label' | 'type' | 'reason' | 'tone'>;

const mockGhostTemplatesByAction: Record<string, MockGhostTemplate[]> = {
  customer_profile: [
    { label: '顧客セグメント', type: 'customer', reason: '企業規模、部署、緊急度を分けると初回検証が絞れます。', tone: 'green' },
    { label: '利用場面', type: 'problem', reason: 'いつ困るのかを特定すると、価値を感じる瞬間が見えます。', tone: 'danger' },
    { label: '決裁者', type: 'revenue', reason: '利用者と支払者が違う可能性を早めに確認します。', tone: 'amber' },
    { label: '初回接点', type: 'learning', reason: '最初に話を聞ける相手を具体化すると検証が進みます。', tone: 'blue' },
  ],
  competitor_scan: [
    { label: '競合を考える', type: 'competitor', reason: '既存SaaSだけでなく、Notion検索や人力対応も代替になり得ます。', tone: 'amber' },
    { label: '導入障壁', type: 'risk', reason: '文書整備や権限管理が初期導入の重さになりそうです。', tone: 'danger' },
    { label: '乗り換え理由', type: 'learning', reason: '今の方法から変える理由が弱いと導入されません。', tone: 'blue' },
    { label: '比較軸', type: 'competitor', reason: '価格、精度、初期設定の軽さで比べると差が出ます。', tone: 'amber' },
  ],
  mvp_slice: [
    { label: 'MVPを考える', type: 'mvp', reason: '最初は手動Botで問い合わせ削減の手応えを測れます。', tone: 'purple' },
    { label: '手動で代替', type: 'mvp', reason: '自動化前に人力運用で価値だけを確認できます。', tone: 'purple' },
    { label: '成功条件', type: 'learning', reason: '削減時間や再質問率など、1つだけ測る指標を決めます。', tone: 'blue' },
    { label: '捨てる範囲', type: 'risk', reason: '最初から権限管理や全社検索に広げると検証が重くなります。', tone: 'danger' },
  ],
  pricing_angle: [
    { label: '支払い意欲', type: 'risk', reason: '予算部署と有料PoCへの温度感が未検証です。', tone: 'amber' },
    { label: '高単価条件', type: 'revenue', reason: '削減額か売上増に近い部署ほど単価を上げやすくなります。', tone: 'green' },
    { label: '有料PoC', type: 'mvp', reason: '月額ではなく短期PoCで支払い意思を先に測れます。', tone: 'purple' },
    { label: '導入稟議', type: 'risk', reason: '稟議に必要な成果指標を事前に聞く必要があります。', tone: 'danger' },
  ],
};

export class MockAiClient implements AiClient {
  async getGhostSuggestions(input: AiSuggestionRequest): Promise<AiSuggestionResult> {
    const templates = mockGhostTemplatesByAction[input.action ?? ''] ?? initialGhosts;

    return {
      status: 'ok',
      ghosts: templates.map((template, index) => ({
        ...initialGhosts[index % initialGhosts.length],
        ...template,
        id: `${initialGhosts[index % initialGhosts.length].id}-${input.action ?? 'default'}-${input.nodeId}`,
        parentId: input.nodeId,
      })),
    };
  }
}

export class HttpAiClient implements AiClient {
  constructor(private readonly baseUrl: string) {}

  async getGhostSuggestions(input: AiSuggestionRequest): Promise<AiSuggestionResult> {
    try {
      const response = await fetch(`${this.baseUrl.replace(/\/$/, '')}/v1/nodes/${encodeURIComponent(input.nodeId)}/suggestions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: input.action ?? 'problem_deep_dive',
          context: input.context ?? {},
        }),
      });

      if (!response.ok) return { status: 'unavailable' };

      const output: unknown = await response.json();
      if (!isAiV1SuggestionsResponse(output)) return { status: 'unavailable' };

      return { status: 'ok', ghosts: parseAiV1SuggestionsResponse(output, input.nodeId) };
    } catch (_error: unknown) {
      return { status: 'unavailable' };
    }
  }
}

export function createAiClient(baseUrl = import.meta.env.VITE_API_BASE_URL): AiClient {
  return baseUrl ? new HttpAiClient(baseUrl) : new MockAiClient();
}
