import type { PromptActionId } from '../data/constants';

export type NodeType =
  | 'root'
  | 'idea'
  | 'customer'
  | 'problem'
  | 'solution'
  | 'revenue'
  | 'competitor'
  | 'risk'
  | 'mvp'
  | 'learning';

export type CreatedBy = 'user' | 'ai';
export type Confidence = 'unknown' | 'low' | 'medium' | 'high';
export type NodeTone = 'green' | 'purple' | 'amber' | 'blue' | 'danger' | 'default';

/**
 * A node coordinate: a percentage of the logical canvas (100 = one screenful at zoom 1), always
 * spelled "N%". docs/specs/node_position_contract.md defines it for the server, web and iOS;
 * `parseNodePosition` (domain/nodePosition) is the only way data from outside becomes one.
 */
export type CanvasPercent = `${number}%`;

/** Distance from the named canvas edge to the card's near edge; the app itself writes `{ left, top }`. */
export interface NodePosition {
  left?: CanvasPercent;
  right?: CanvasPercent;
  top?: CanvasPercent;
  bottom?: CanvasPercent;
}

export interface IdeaNode {
  id: string;
  label: string;
  displayLabel?: string;
  type?: NodeType;
  description?: string;
  markdownContent?: NodeMarkdownContent;
  position: NodePosition;
  parentId?: string;
  createdBy: CreatedBy;
  tone?: NodeTone;
  icon?: string;
  subitems?: string[];
}

export interface MindMapConnection {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  kind: 'custom';
}

export interface HypothesisSnapshot {
  who: string;
  problem: string;
  solution: string;
  validation: string;
  confidence: Confidence;
  openQuestions: string[];
}

export interface NodeMarkdownContent {
  body: string;
  updatedAt: string;
}

export interface NodeComment {
  id: string;
  nodeId: string;
  body: string;
  commenterLabel: string;
  createdAtLabel: string;
  createdAt?: string;
  scope: string;
  createdBy?: CreatedBy;
}

// The editable map document as persisted locally and synced to the backend (`ideamap.export.v1`
// payloads wrap it). Owned by the domain so validation and export do not depend on the persistence client.
export interface LocalIdeaMapDraft {
  version: 1;
  hasStarted: boolean;
  theme: string;
  nodes: IdeaNode[];
  connections: MindMapConnection[];
  nodeComments: NodeComment[];
  selectedNodeId: string;
  selectedPromptActionId: PromptActionId;
}
