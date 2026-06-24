import type { CSSProperties } from 'react';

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

export type NodeState = 'suggestion' | 'confirmed' | 'edited' | 'hypothesis' | 'validating' | 'learned' | 'rejected' | 'focused';
export type CreatedBy = 'user' | 'ai';
export type Confidence = 'unknown' | 'low' | 'medium' | 'high';
export type EvidenceLevel = 'none' | 'assumption' | 'interview' | 'landing_page' | 'paid_commitment';
export type NodeTone = 'green' | 'purple' | 'amber' | 'blue' | 'danger' | 'default';

export type NodePosition = Pick<CSSProperties, 'left' | 'right' | 'top' | 'bottom'>;

// Thinking mode is the top-level concept above per-suggestion perspectives (PromptActionId).
// Kept in Japanese to match the TopBar tabs and the docs Map.mode enum
// (docs/07_information_architecture_data_model.md:40).
export type Mode = '発散' | '深掘り' | '評価' | '実験';

export interface IdeaNode {
  id: string;
  label: string;
  displayLabel?: string;
  type?: NodeType;
  state: Exclude<NodeState, 'suggestion'>;
  description?: string;
  markdownContent?: NodeMarkdownContent;
  position: NodePosition;
  parentId?: string;
  createdBy: CreatedBy;
  confidence?: Confidence;
  evidenceLevel?: EvidenceLevel;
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

export interface GhostSuggestion {
  id: string;
  label: string;
  type?: Exclude<NodeType, 'root'>;
  reason: string;
  initialMarkdown: string;
  position: NodePosition;
  parentId: string;
  tone?: NodeTone;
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
  scope: string;
}
