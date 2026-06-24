import { initialMarkdownFromText, normalizeMarkdownContent } from './markdownContent';
import type { GhostSuggestion, IdeaNode, NodeMarkdownContent, NodeType } from './types';

export type NodeDisplayMarker = {
  label: string;
  icon: string;
  source: 'structure' | 'markdown' | 'legacy' | 'default';
};

const legacyDisplayLabels: Record<NodeType, string> = {
  root: '中心',
  idea: 'アイデア',
  customer: '仮説',
  problem: '仮説',
  solution: '仮説',
  revenue: '仮説',
  competitor: '根拠',
  risk: '検証',
  mvp: '検証',
  learning: '根拠',
};

const legacyDisplayIcons: Record<NodeType, string> = {
  root: '◎',
  idea: '•',
  customer: '◇',
  problem: '◇',
  solution: '◇',
  revenue: '◇',
  competitor: '≡',
  risk: '✓',
  mvp: '✓',
  learning: '≡',
};

export function isRootNode(node: Pick<IdeaNode, 'parentId' | 'id' | 'type'>): boolean {
  return node.parentId === null || node.type === 'root' || node.id === 'root';
}

export function normalizeNodeMarkdownContent(node: IdeaNode): NodeMarkdownContent {
  return normalizeMarkdownContent(node.markdownContent);
}

export function normalizeGhostInitialMarkdown(ghost: GhostSuggestion): string {
  return ghost.initialMarkdown.trim() || initialMarkdownFromText({ label: ghost.label, reason: ghost.reason });
}

export function deriveNodeDisplayMarker(node: IdeaNode): NodeDisplayMarker {
  if (isRootNode(node)) return { label: '中心', icon: '◎', source: 'structure' };

  const body = normalizeNodeMarkdownContent(node).body;
  if (/^- \[[ xX]\]\s+/m.test(body)) return { label: 'チェック', icon: '☑', source: 'markdown' };
  if (/^\|.+\|\s*$/m.test(body)) return { label: 'テーブル', icon: '▦', source: 'markdown' };
  if (/!\[[^\]]*\]\([^)]+\)/.test(body)) return { label: '画像', icon: '▧', source: 'markdown' };
  const heading = body.match(/^#{1,4}\s+(.+)$/m)?.[1]?.trim();
  if (heading) {
    return { label: heading.slice(0, 12), icon: '◇', source: 'markdown' };
  }

  if (node.type) {
    return {
      label: legacyDisplayLabels[node.type],
      icon: legacyDisplayIcons[node.type],
      source: 'legacy',
    };
  }

  return { label: 'メモ', icon: '•', source: 'default' };
}

export function legacyNodeTypeForStorage(node: Pick<IdeaNode, 'type' | 'parentId' | 'id'>): NodeType {
  if (node.type) return node.type;
  return isRootNode(node) ? 'root' : 'idea';
}
