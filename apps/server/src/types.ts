export type NodeType =
  | "root"
  | "idea"
  | "customer"
  | "problem"
  | "solution"
  | "revenue"
  | "competitor"
  | "risk"
  | "mvp"
  | "learning";

export type NodeState =
  | "suggestion"
  | "confirmed"
  | "edited"
  | "hypothesis"
  | "validating"
  | "learned"
  | "rejected"
  | "focused";

export type EvidenceLevel =
  | "none"
  | "assumption"
  | "interview"
  | "landing_page"
  | "paid_commitment";

export type CreatedBy = "user" | "ai";

export interface IdeaNode {
  id: string;
  map_id: string;
  parent_id: string | null;
  label: string;
  type: NodeType;
  state: NodeState;
  description: string;
  rich_content_json?: unknown;
  position_x: number;
  position_y: number;
  collapsed: boolean;
  confidence: "unknown" | "low" | "medium" | "high";
  evidence_level: EvidenceLevel;
  created_by: CreatedBy;
  created_at: string;
  updated_at: string;
}

export interface IdeaEdge {
  id: string;
  map_id: string;
  source_node_id: string;
  target_node_id: string;
  type: "hierarchy" | "relation" | "alternative" | "risk" | "validation";
  state: "suggestion" | "confirmed";
  created_by: CreatedBy;
}

export interface SuggestionCandidate {
  id: string;
  label: string;
  type?: Exclude<NodeType, "root">;
  state: "suggestion";
  reason: string;
  initial_blocks?: unknown[];
  confidence: "unknown" | "low" | "medium" | "high";
  evidence_level: EvidenceLevel;
  created_by: "ai";
}

export interface AISuggestionsResponse {
  schema_version: "ai.v1";
  candidates: SuggestionCandidate[];
  questions: string[];
}

export interface AIMapResponse {
  schema_version: "ai.v1";
  root: IdeaNode;
  nodes: IdeaNode[];
  edges: IdeaEdge[];
  questions: string[];
}

export interface AIHypothesisResponse {
  schema_version: "ai.v1";
  hypothesis: {
    who: string;
    problem: string;
    solution: string;
    revenue: string;
    validation: string;
    confidence: "unknown" | "low" | "medium" | "high";
    open_questions: string[];
  };
}

export interface AIValidationResponse {
  schema_version: "ai.v1";
  actions: Array<{
    method: "interview" | "lp" | "mock" | "manual_service" | "mvp";
    target: string;
    question: string;
    success_signal: string;
  }>;
}
