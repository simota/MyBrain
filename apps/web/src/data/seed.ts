import { makeGhost, makeNode } from '../domain/nodeFactory';
import type { GhostSuggestion, IdeaNode } from '../domain/types';

// A fresh map starts blank: just the central theme node, no demo branches or ghosts. This is what
// startTheme / startOver build. The rich `initialNodes` / `initialGhosts` below are NOT the live
// starting state — they remain as the MockAiClient ghost templates (see lib/ai.ts) and as a sample
// fixture for tests. They are never shown to the user as the initial map.
export function makeRootNode(theme: string): IdeaNode {
  return makeNode('root', theme, 'root', { left: '44%', top: '40%' }, {
    description: '入力テーマ',
    icon: '⚛',
  });
}

export const initialNodes: IdeaNode[] = [
  makeNode('root', 'AI BtoB SaaS', 'root', { left: '46%', top: '9%' }, {
    description: '中心テーマ',
    icon: '⚛',
  }),
  makeNode('sales', '営業支援', 'idea', { left: '22%', top: '8%' }, {
    description: '提案書生成AI / 顧客分析AI',
    tone: 'green',
  }),
  makeNode('recruiting', '採用支援', 'idea', { left: '22%', top: '22%' }, {
    description: '面接要約AI / 候補者マッチング',
    tone: 'purple',
  }),
  makeNode('reports', '業界特化レポートAI', 'idea', { right: '9%', top: '8%' }, {
    description: '市場予測AI',
    tone: 'amber',
  }),
  makeNode('subsidy', '補助金申請AI', 'idea', { right: '9%', top: '24%' }, {
    description: '要件チェック / 申請書ドラフト',
    tone: 'blue',
  }),
  makeNode('faq', '社内FAQ AI', 'idea', { left: '45%', top: '31%' }, {
    description: '仮説・未検証',
    icon: '💬',
    state: 'hypothesis',
  }),
  makeNode('customer', '顧客', 'customer', { left: '18%', bottom: '22%' }, {
    icon: '👥',
    parentId: 'faq',
    subitems: ['50〜300名企業', '情シス', 'バックオフィス'],
    tone: 'green',
  }),
  makeNode('problem', '課題', 'problem', { left: '43%', bottom: '22%' }, {
    icon: '⚠',
    parentId: 'faq',
    subitems: ['情報が散在', '同じ質問が何度も来る', '新人教育に時間'],
    tone: 'danger',
  }),
  makeNode('solution', '解決策', 'solution', { right: '11%', bottom: '22%' }, {
    icon: '💡',
    parentId: 'faq',
    subitems: ['Slack連携', 'Notion連携', '社内文書検索'],
    tone: 'purple',
  }),
];

export const initialGhosts: GhostSuggestion[] = [
  makeGhost('ghost-competition', '競合を考える', 'competitor', { left: '12%', top: '36%' }, 'faq', '既存SaaSだけでなく、Notion検索や人力対応も代替になり得ます。'),
  makeGhost('ghost-barrier', '導入障壁', 'risk', { left: '22%', top: '46%' }, 'faq', '文書整備や権限管理が初期導入の重さになりそうです。', 'danger'),
  makeGhost('ghost-mvp', 'MVPを考える', 'mvp', { right: '7%', top: '36%' }, 'faq', '最初は手動Botで問い合わせ削減の手応えを測れます。', 'purple'),
  makeGhost('ghost-willingness', '支払い意欲', 'risk', { right: '16%', top: '46%' }, 'faq', '予算部署と有料PoCへの温度感が未検証です。', 'amber'),
];
