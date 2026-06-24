import { normalizeRichContent, richBlockLabel } from './richContent';
import type { GhostSuggestion, IdeaNode, NodeRichContent, NodeType, RichBlock, RichBlockType } from './types';

export type NodeDisplayMarker = {
  label: string;
  icon: string;
  source: 'structure' | 'block' | 'legacy' | 'default';
};

export type NodeDisplaySummary = {
  text: string;
  source: 'block' | 'description';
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

const blockDisplayOrder: RichBlockType[] = ['hypothesis', 'validation_action', 'evidence', 'checklist', 'image', 'simple_table'];
const blockDisplayIcons: Partial<Record<RichBlockType, string>> = {
  hypothesis: '◇',
  validation_action: '✓',
  evidence: '≡',
  checklist: '☑',
  image: '▧',
  simple_table: '▦',
};

export function isRootNode(node: Pick<IdeaNode, 'parentId' | 'id' | 'type'>): boolean {
  return node.parentId === null || node.type === 'root' || node.id === 'root';
}

export function richContentFromBlocks(blocks: RichBlock[], updatedAt = new Date().toISOString()): NodeRichContent {
  return { blocks, assets: [], updatedAt };
}

export function initialBlocksFromLegacyType(input: {
  idPrefix: string;
  type?: NodeType;
  label: string;
  description?: string;
  reason?: string;
  subitems?: string[];
}): RichBlock[] {
  const body = (input.reason ?? input.description ?? input.subitems?.join('\n') ?? input.label).trim();
  if (!body) return [];

  switch (input.type) {
    case 'customer':
      return [{ id: `${input.idPrefix}-hypothesis-1`, type: 'hypothesis', text: `顧客: ${body}` }];
    case 'problem':
      return [{ id: `${input.idPrefix}-hypothesis-1`, type: 'hypothesis', text: `課題: ${body}` }];
    case 'solution':
      return [{ id: `${input.idPrefix}-hypothesis-1`, type: 'hypothesis', text: `解決策: ${body}` }];
    case 'revenue':
      return [{ id: `${input.idPrefix}-hypothesis-1`, type: 'hypothesis', text: `収益仮説: ${body}` }];
    case 'risk':
      return [{ id: `${input.idPrefix}-validation-1`, type: 'validation_action', text: body }];
    case 'mvp':
      return [{ id: `${input.idPrefix}-validation-1`, type: 'validation_action', text: `MVP: ${body}` }];
    case 'competitor':
    case 'learning':
      return [{ id: `${input.idPrefix}-evidence-1`, type: 'evidence', text: body }];
    case 'root':
    case 'idea':
    default:
      return input.description || input.subitems?.length
        ? [{ id: `${input.idPrefix}-paragraph-1`, type: 'paragraph', text: body }]
        : [];
  }
}

export function normalizeNodeRichContent(node: IdeaNode): NodeRichContent {
  const normalized = normalizeRichContent(node.richContent);
  if (normalized.blocks.length > 0) return normalized;
  return richContentFromBlocks(initialBlocksFromLegacyType({
    idPrefix: node.id,
    type: node.type,
    label: node.label,
    description: node.description,
    subitems: node.subitems,
  }), normalized.updatedAt);
}

export function normalizeGhostInitialBlocks(ghost: GhostSuggestion): RichBlock[] {
  if (ghost.initialBlocks && ghost.initialBlocks.length > 0) return ghost.initialBlocks;
  return initialBlocksFromLegacyType({
    idPrefix: ghost.id,
    type: ghost.type,
    label: ghost.label,
    reason: ghost.reason,
  });
}

export function deriveNodeDisplayMarker(node: IdeaNode): NodeDisplayMarker {
  if (isRootNode(node)) return { label: '中心', icon: '◎', source: 'structure' };

  const content = normalizeNodeRichContent(node);
  const firstDisplayBlock = blockDisplayOrder.find((type) => content.blocks.some((block) => block.type === type));
  if (firstDisplayBlock) {
    return {
      label: richBlockLabel(firstDisplayBlock),
      icon: blockDisplayIcons[firstDisplayBlock] ?? '•',
      source: 'block',
    };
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

export function deriveNodeDisplaySummary(node: IdeaNode): NodeDisplaySummary | null {
  const blockText = [...normalizeRichContent(node.richContent).blocks].reverse().map(richBlockDisplayText).find(Boolean);
  if (blockText) return { text: blockText, source: 'block' };

  const description = node.description?.trim();
  if (description) return { text: description, source: 'description' };

  return null;
}

function richBlockDisplayText(block: RichBlock) {
  switch (block.type) {
    case 'paragraph':
    case 'heading':
    case 'hypothesis':
    case 'evidence':
    case 'validation_action':
      return block.text.trim();
    case 'bullet_list':
    case 'checklist':
      return block.items.map((item) => item.text.trim()).filter(Boolean).join(' / ');
    case 'simple_table':
      return block.rows.flat().map((cell) => cell.trim()).filter(Boolean).join(' / ');
    case 'link_quote':
      return [block.quote, block.note, block.url].map((value) => value?.trim()).filter(Boolean).join(' / ');
    case 'image':
      return (block.altText || block.displayName).trim();
  }
}

export function legacyNodeTypeForStorage(node: Pick<IdeaNode, 'type' | 'parentId' | 'id'>): NodeType {
  if (node.type) return node.type;
  return isRootNode(node) ? 'root' : 'idea';
}
