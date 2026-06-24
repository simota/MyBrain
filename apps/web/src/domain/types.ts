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
export type Mode = '発散' | '深掘り' | '評価' | '検証';

export interface IdeaNode {
  id: string;
  label: string;
  /** Legacy compatibility only. New behavior derives meaning from richContent blocks. */
  type?: NodeType;
  state: Exclude<NodeState, 'suggestion'>;
  description?: string;
  richContent?: NodeRichContent;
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
  /** Legacy compatibility only. Accepted nodes persist initialBlocks, not a node type. */
  type?: Exclude<NodeType, 'root'>;
  reason: string;
  initialBlocks: RichBlock[];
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

export type RichBlockType =
  | 'paragraph'
  | 'heading'
  | 'bullet_list'
  | 'checklist'
  | 'simple_table'
  | 'image'
  | 'link_quote'
  | 'hypothesis'
  | 'evidence'
  | 'validation_action';

export interface RichListItem {
  id: string;
  text: string;
  checked?: boolean;
}

export type RichBlock =
  | { id: string; type: 'paragraph' | 'heading' | 'hypothesis' | 'evidence' | 'validation_action'; text: string }
  | { id: string; type: 'bullet_list' | 'checklist'; items: RichListItem[] }
  | { id: string; type: 'simple_table'; rows: string[][] }
  | { id: string; type: 'image'; assetId: string; altText: string; displayName: string }
  | { id: string; type: 'link_quote'; url: string; quote: string; note?: string };

export interface RichAsset {
  id: string;
  type: 'image';
  objectKey: string;
  displayUrl: string;
  mimeType: string;
  size: number;
  displayName: string;
  createdAt: string;
}

export interface NodeRichContent {
  blocks: RichBlock[];
  assets: RichAsset[];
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
