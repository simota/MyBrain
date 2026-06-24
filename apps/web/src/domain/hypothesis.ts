import { normalizeNodeRichContent } from './nodeContent';
import type { HypothesisSnapshot, IdeaNode, NodeType, RichBlock } from './types';

export function buildHypothesis(selectedNode: IdeaNode, nodes: IdeaNode[]): HypothesisSnapshot {
  const activeNodes = nodes.filter((node) => node.state !== 'rejected');
  const blockTexts = (type: RichBlock['type']) =>
    activeNodes.flatMap((node) => normalizeNodeRichContent(node).blocks.flatMap((block) => blockText(block, type)));
  const labelsByLegacyType = (type: NodeType) =>
    nodes
      .filter((node) => node.type === type && node.state !== 'rejected')
      .flatMap((node) => node.subitems ?? [node.label]);

  const hypothesisTexts = blockTexts('hypothesis');
  const evidenceTexts = blockTexts('evidence');
  const validationTexts = blockTexts('validation_action');
  const labels = activeNodes.map((node) => node.label);
  const customers = unique([...pickByKeyword(hypothesisTexts, ['顧客', '利用者', '対象']).map(stripSemanticPrefix), ...labelsByLegacyType('customer')]);
  const problems = unique([...pickByKeyword(hypothesisTexts, ['課題', '困', '損失']).map(stripSemanticPrefix), ...labelsByLegacyType('problem')]);
  const solutions = unique([...pickByKeyword(hypothesisTexts, ['解決', '提供', '機能']).map(stripSemanticPrefix), ...labelsByLegacyType('solution')]);
  const risks = unique([...validationTexts.map(stripSemanticPrefix), ...pickByKeyword(evidenceTexts, ['競合', '代替', '障壁', 'リスク']).map(stripSemanticPrefix), ...labelsByLegacyType('risk')]);
  const mvps = unique([...validationTexts.map(stripSemanticPrefix), ...labelsByLegacyType('mvp')]);
  const competitors = unique([...pickByKeyword(evidenceTexts, ['競合', '代替', '比較']).map(stripSemanticPrefix), ...labelsByLegacyType('competitor')]);

  return {
    who: customers.slice(0, 3).join('や') || '50〜300名規模の企業',
    problem: problems.slice(0, 3).join('、') || hypothesisTexts[0] || `${selectedNode.label}の切実な課題がまだ粗い状態です`,
    solution: `${solutions.slice(0, 3).join('、') || labels.find((label) => label !== selectedNode.label) || selectedNode.label}を組み合わせる`,
    validation: mvps[0] ?? '5社にヒアリングし、問い合わせ件数・既存運用・支払い意欲を確認する',
    confidence: risks.length > 0 || competitors.length > 0 ? 'medium' : 'low',
    openQuestions: [
      '現場で最も時間を奪っている質問は何ですか？',
      competitors.length > 0 ? `${competitors[0]}で十分だと判断される条件は何ですか？` : '既存のFAQ運用での失敗経験はありますか？',
      risks.length > 0 ? `${risks[0]}を最初にどう検証しますか？` : '導入の決め手になりそうな成果指標は何ですか？',
    ],
  };
}

function blockText(block: RichBlock, expectedType: RichBlock['type']) {
  if (block.type !== expectedType) return [];
  switch (block.type) {
    case 'paragraph':
    case 'heading':
    case 'hypothesis':
    case 'evidence':
    case 'validation_action':
      return [block.text].filter(Boolean);
    case 'bullet_list':
    case 'checklist':
      return block.items.map((item) => item.text).filter(Boolean);
    case 'simple_table':
      return block.rows.flat().filter(Boolean);
    case 'link_quote':
      return [block.quote, block.note ?? ''].filter(Boolean);
    case 'image':
      return [block.altText].filter(Boolean);
  }
}

function pickByKeyword(values: string[], keywords: string[]) {
  return values.filter((value) => keywords.some((keyword) => value.includes(keyword)));
}

function stripSemanticPrefix(value: string) {
  return value.replace(/^(顧客|課題|解決策|収益仮説|MVP):\s*/, '').trim();
}

function unique(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}
