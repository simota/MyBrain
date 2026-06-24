import { initialMarkdownFromText, normalizeMarkdownContent } from './markdownContent';
import type { GhostSuggestion, IdeaNode, NodeMarkdownContent, NodeType } from './types';

export type NodeDisplayMarker = {
  label: string;
  icon: string;
  source: 'custom' | 'structure' | 'markdown' | 'legacy' | 'default';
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
  const customLabel = node.displayLabel?.trim();
  if (customLabel) {
    return { label: customLabel, icon: node.type ? legacyDisplayIcons[node.type] : '•', source: 'custom' };
  }
  if (isRootNode(node)) return { label: '', icon: '◎', source: 'structure' };

  const body = normalizeNodeMarkdownContent(node).body;
  if (/^- \[[ xX]\]\s+/m.test(body)) return { label: '', icon: '☑', source: 'markdown' };
  if (/^\|.+\|\s*$/m.test(body)) return { label: '', icon: '▦', source: 'markdown' };
  if (/!\[[^\]]*\]\([^)]+\)/.test(body)) return { label: '', icon: '▧', source: 'markdown' };
  const heading = body.match(/^#{1,4}\s+(.+)$/m)?.[1]?.trim();
  if (heading) {
    return { label: '', icon: '◇', source: 'markdown' };
  }

  if (node.type) {
    return {
      label: '',
      icon: legacyDisplayIcons[node.type],
      source: 'legacy',
    };
  }

  return { label: '', icon: '•', source: 'default' };
}

export function legacyNodeTypeForStorage(node: Pick<IdeaNode, 'type' | 'parentId' | 'id'>): NodeType {
  if (node.type) return node.type;
  return isRootNode(node) ? 'root' : 'idea';
}
