import type { IdeaNode, NodePosition, NodeType } from './types';

/** A node made in the app. Nodes written by an AI agent arrive from the server (MCP), not from here. */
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
    createdBy: 'user',
    ...overrides,
  };
}
