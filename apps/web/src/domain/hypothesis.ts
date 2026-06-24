import { markdownPlainText } from './markdownContent';
import type { HypothesisSnapshot, IdeaNode, NodeType } from './types';

export function buildHypothesis(selectedNode: IdeaNode, nodes: IdeaNode[]): HypothesisSnapshot {
  const activeNodes = nodes.filter((node) => node.state !== 'rejected');
  const markdownTexts = activeNodes.flatMap((node) => markdownPlainText(node.markdownContent?.body ?? ''));
  const labelsByLegacyType = (type: NodeType) =>
    nodes
      .filter((node) => node.type === type && node.state !== 'rejected')
      .flatMap((node) => node.subitems ?? [node.label]);

  const hypothesisTexts = markdownTexts;
  const evidenceTexts = markdownTexts;
  const validationTexts = pickByKeyword(markdownTexts, ['検証', 'MVP', '確認', 'ヒアリング']);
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
      risks.length > 0 ? `${risks[0]}を最初にどう実験しますか？` : '導入の決め手になりそうな成果指標は何ですか？',
    ],
  };
}

function pickByKeyword(values: string[], keywords: string[]) {
  return values.filter((value) => keywords.some((keyword) => value.includes(keyword)));
}

function stripSemanticPrefix(value: string) {
  return value.replace(/^(顧客|課題|解決策|収益実験案|MVP):\s*/, '').trim();
}

function unique(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}
