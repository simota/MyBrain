import type { GhostSuggestion, IdeaNode, NodePosition, NodeTone, NodeType } from './types';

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
  type: GhostSuggestion['type'],
  position: NodePosition,
  parentId: string,
  reason: string,
  tone: NodeTone = 'blue',
): GhostSuggestion {
  return { id, label, type, position, parentId, reason, tone };
}

export function confirmGhost(ghost: GhostSuggestion, edited = false, editedLabel?: string): IdeaNode {
  const trimmedEdit = editedLabel?.trim();
  const label = trimmedEdit ? trimmedEdit : edited ? `${ghost.label}（編集済み）` : ghost.label;
  return makeNode(ghost.id.replace('ghost-', 'accepted-'), label, ghost.type, ghost.position, {
    parentId: ghost.parentId,
    description: ghost.reason,
    state: edited ? 'edited' : 'confirmed',
    tone: ghost.tone,
    icon: edited ? '✎' : '✓',
    confidence: 'medium',
  });
}
