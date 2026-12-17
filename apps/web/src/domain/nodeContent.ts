import { normalizeMarkdownContent } from './markdownContent';
import type { IdeaNode, NodeMarkdownContent, NodeTone, NodeType } from './types';

export type NodeDisplayMarker = {
  label: string;
  icon: string;
  source: 'custom' | 'structure' | 'markdown' | 'legacy' | 'default';
};

// One glyph and one short name per type: type is the map's core vocabulary (customer → problem →
// solution → experiment), so no two types may share a marker, and nothing reads as "done" (✓).
const typeMarkers: Record<NodeType, { icon: string; label: string }> = {
  root: { icon: '◎', label: '' },
  idea: { icon: '•', label: '' },
  customer: { icon: '●', label: '顧客' },
  problem: { icon: '▲', label: '課題' },
  solution: { icon: '◆', label: '解決策' },
  revenue: { icon: '¥', label: '収益' },
  competitor: { icon: '⚑', label: '競合' },
  risk: { icon: '⚠', label: 'リスク' },
  mvp: { icon: '▶', label: 'MVP' },
  learning: { icon: '✎', label: '学び' },
};

// A type's colour when the user has not picked a tone, so the same kind of node reads the same.
const typeTones: Record<NodeType, NodeTone> = {
  root: 'default',
  idea: 'default',
  customer: 'green',
  problem: 'danger',
  solution: 'purple',
  revenue: 'amber',
  competitor: 'blue',
  risk: 'danger',
  mvp: 'green',
  learning: 'amber',
};

export function effectiveTone(node: Pick<IdeaNode, 'tone' | 'type'>): NodeTone {
  if (node.tone && node.tone !== 'default') return node.tone;
  return node.type ? typeTones[node.type] : 'default';
}

/** A node styled and protected as a theme card: typed `root` or with the id `root`, wherever it sits. */
export function isRootNode(node: Pick<IdeaNode, 'id' | 'type'>): boolean {
  return node.type === 'root' || node.id === 'root';
}

/**
 * The map's theme node, whose label is the map title: the first parentless root node, else the first
 * parentless node. Renaming it renames the map, and it cannot be deleted.
 */
export function themeNodeId(nodes: readonly IdeaNode[]): string | undefined {
  return nodes.find((node) => !node.parentId && isRootNode(node))?.id ?? nodes.find((node) => !node.parentId)?.id;
}

/** Whether a node may be deleted: never the theme node or another root node. */
export function isDeletableNode(nodes: readonly IdeaNode[], node: IdeaNode): boolean {
  return node.id !== themeNodeId(nodes) && !isRootNode(node);
}

export function normalizeNodeMarkdownContent(node: IdeaNode): NodeMarkdownContent {
  return normalizeMarkdownContent(node.markdownContent);
}

export function deriveNodeDisplayMarker(node: IdeaNode): NodeDisplayMarker {
  const customLabel = node.displayLabel?.trim();
  if (customLabel) {
    return { label: customLabel, icon: node.type ? typeMarkers[node.type].icon : '•', source: 'custom' };
  }
  if (isRootNode(node)) return { label: '', icon: '◎', source: 'structure' };

  // A typed node keeps its type marker whatever its body contains; content-derived markers only
  // describe untyped ideas.
  if (node.type && node.type !== 'idea') {
    return { ...typeMarkers[node.type], source: 'legacy' };
  }

  const body = normalizeNodeMarkdownContent(node).body;
  if (/^- \[[ xX]\]\s+/m.test(body)) return { label: '', icon: '☑', source: 'markdown' };
  if (/^\|.+\|\s*$/m.test(body)) return { label: '', icon: '▦', source: 'markdown' };
  if (/!\[[^\]]*\]\([^)]+\)/.test(body)) return { label: '', icon: '▧', source: 'markdown' };
  if (/^#{1,4}\s+(.+)$/m.test(body)) return { label: '', icon: '◇', source: 'markdown' };

  return { label: '', icon: '•', source: 'default' };
}
