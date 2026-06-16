import type { HypothesisSnapshot, IdeaNode, NodeType } from './types';

export function buildHypothesis(selectedNode: IdeaNode, nodes: IdeaNode[]): HypothesisSnapshot {
  const labelsByType = (type: NodeType) =>
    nodes
      .filter((node) => node.type === type && node.state !== 'rejected')
      .flatMap((node) => node.subitems ?? [node.label]);

  const customers = labelsByType('customer');
  const problems = labelsByType('problem');
  const solutions = labelsByType('solution');
  const risks = labelsByType('risk');
  const mvps = labelsByType('mvp');
  const competitors = labelsByType('competitor');

  return {
    who: customers.slice(0, 3).join('や') || '50〜300名規模の企業',
    problem: problems.slice(0, 3).join('、') || `${selectedNode.label}の切実な課題がまだ粗い状態です`,
    solution: `${solutions.slice(0, 3).join('、') || selectedNode.label}を組み合わせる`,
    validation: mvps[0] ?? '5社にヒアリングし、問い合わせ件数・既存運用・支払い意欲を確認する',
    confidence: risks.length > 0 || competitors.length > 0 ? 'medium' : 'low',
    openQuestions: [
      '現場で最も時間を奪っている質問は何ですか？',
      competitors.length > 0 ? `${competitors[0]}で十分だと判断される条件は何ですか？` : '既存のFAQ運用での失敗経験はありますか？',
      risks.length > 0 ? `${risks[0]}を最初にどう検証しますか？` : '導入の決め手になりそうな成果指標は何ですか？',
    ],
  };
}
