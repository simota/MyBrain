import type { GhostSuggestion, IdeaNode, NodePosition, NodeTone, NodeType } from './types';
import { initialMarkdownFromText, markdownContentFromBody } from './markdownContent';

export function makeNode(
  id: string,
  label: string,
  type: NodeType,
  position: NodePosition,
  overrides: Partial<IdeaNode> = {},
): IdeaNode {
  return {
    id,
    label,
    type,
    position,
    state: 'confirmed',
    createdBy: 'ai',
    confidence: 'unknown',
    evidenceLevel: 'assumption',
    ...overrides,
  };
}

export function makeGhost(
  id: string,
  label: string,
  type: NonNullable<GhostSuggestion['type']>,
  position: NodePosition,
  parentId: string,
  reason: string,
  tone: NodeTone = 'blue',
): GhostSuggestion {
  const initialMarkdown = initialMarkdownFromText({ label, reason });
  return { id, label, type, initialMarkdown, position, parentId, reason, tone };
}

export function confirmGhost(ghost: GhostSuggestion, edited = false, editedLabel?: string): IdeaNode {
  const trimmedEdit = editedLabel?.trim();
  const label = trimmedEdit ? trimmedEdit : edited ? `${ghost.label}（編集済み）` : ghost.label;
  const id = ghost.id.replace('ghost-', 'accepted-');
  return makeNode(id, label, ghost.type ?? 'idea', ghost.position, {
    parentId: ghost.parentId,
    description: ghost.reason,
    markdownContent: markdownContentFromBody(ghost.initialMarkdown, new Date().toISOString()),
    state: edited ? 'edited' : 'confirmed',
    tone: ghost.tone,
    icon: edited ? '✎' : '✓',
    confidence: 'medium',
  });
}
