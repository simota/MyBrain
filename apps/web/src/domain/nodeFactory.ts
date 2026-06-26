import type { IdeaNode, NodePosition, NodeType } from './types';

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
    createdBy: 'ai',
    ...overrides,
  };
}
