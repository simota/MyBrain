import type { IdeaTree } from './treeStructure';

export interface StructureInsight {
  id: 'leaf' | 'single-branch' | 'many-branches' | 'duplicate-branches' | 'uneven-depth';
  message: string;
  /** Branches the question is about, so the reader can jump to them. */
  nodeIds: string[];
}

const MANY_BRANCHES = 7;
const normalizeLabel = (label: string) => label.normalize('NFKC').replace(/\s+/g, '').toLocaleLowerCase();

/**
 * Questions about how the selected node is broken down, derived only from the shape of the tree.
 * They are prompts for the thinker, never judgements: overlap and gaps cannot be decided from shape.
 */
export function structureInsights(tree: IdeaTree, id: string): StructureInsight[] {
  const children = tree.childrenOf.get(id) ?? [];
  if (children.length === 0) {
    return [{ id: 'leaf', nodeIds: [], message: 'ここからさらに分けるとしたら、「なぜ？」「具体的には？」「どうやって？」のどれが近いでしょうか。' }];
  }

  const insights: StructureInsight[] = [];
  if (children.length === 1) {
    insights.push({ id: 'single-branch', nodeIds: [], message: '枝が1つだけです。ほかの見方や選択肢はありそうですか。' });
  }
  if (children.length > MANY_BRANCHES) {
    insights.push({ id: 'many-branches', nodeIds: [], message: `枝が${children.length}本あります。近いもの同士をまとめる上位の枝を置けそうですか。` });
  }

  const byLabel = new Map<string, string[]>();
  for (const child of children) {
    const key = normalizeLabel(tree.nodeById.get(child)!.label);
    byLabel.set(key, [...(byLabel.get(key) ?? []), child]);
  }
  const duplicates = [...byLabel.values()].filter((ids) => ids.length > 1).flat();
  if (duplicates.length > 0) {
    insights.push({ id: 'duplicate-branches', nodeIds: duplicates, message: '同じ名前の枝があります。重なりを1つにまとめるか、違いを名前に表せそうですか。' });
  }

  const undivided = children.filter((child) => (tree.childrenOf.get(child)?.length ?? 0) === 0);
  if (undivided.length > 0 && undivided.length < children.length) {
    insights.push({ id: 'uneven-depth', nodeIds: undivided, message: 'まだ分けていない枝があります。ほかの枝と同じ細かさまで掘り下げますか。' });
  }
  return insights;
}
