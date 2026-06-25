import { makeNode } from '../domain/nodeFactory';
import type { IdeaNode } from '../domain/types';

// A fresh map starts blank: just the central theme node, no demo branches.
export function makeRootNode(theme: string): IdeaNode {
  return makeNode('root', theme, 'root', { left: '44%', top: '40%' }, {
    description: '入力テーマ',
    icon: '⚛',
  });
}

export const initialNodes: IdeaNode[] = [
  makeNode('root', 'BtoB SaaS', 'root', { left: '46%', top: '9%' }, {
    description: '中心テーマ',
    icon: '⚛',
  }),
  makeNode('sales', '営業支援', 'idea', { left: '22%', top: '8%' }, {
    description: '提案書生成 / 顧客分析',
    tone: 'green',
  }),
  makeNode('recruiting', '採用支援', 'idea', { left: '22%', top: '22%' }, {
    description: '面接要約 / 候補者マッチング',
    tone: 'purple',
  }),
  makeNode('reports', '業界特化レポート', 'idea', { right: '9%', top: '8%' }, {
    description: '市場予測',
    tone: 'amber',
  }),
  makeNode('subsidy', '補助金申請', 'idea', { right: '9%', top: '24%' }, {
    description: '要件チェック / 申請書ドラフト',
    tone: 'blue',
  }),
  makeNode('faq', '社内FAQ', 'idea', { left: '45%', top: '31%' }, {
    description: '実験案・未実験',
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
