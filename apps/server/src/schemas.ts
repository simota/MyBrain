import { z } from "zod";

export const MAX_VISIBLE_CANDIDATES = 6;

const nodeTypeValues = [
  "root",
  "idea",
  "customer",
  "problem",
  "solution",
  "revenue",
  "competitor",
  "risk",
  "mvp",
  "learning"
] as const;

const suggestionNodeTypeValues = [
  "idea",
  "customer",
  "problem",
  "solution",
  "revenue",
  "competitor",
  "risk",
  "mvp",
  "learning"
] as const;

const nodeStateValues = [
  "suggestion",
  "confirmed",
  "edited",
  "hypothesis",
  "validating",
  "learned",
  "rejected",
  "focused"
] as const;

const evidenceLevelValues = [
  "none",
  "assumption",
  "interview",
  "landing_page",
  "paid_commitment"
] as const;

export const GenerateMapRequestSchema = z.object({
  theme: z.string().trim().min(1).max(500),
  target: z.string().trim().max(200).optional(),
  strengths: z.array(z.string().trim().min(1).max(120)).max(10).optional()
});

export const SuggestionsRequestSchema = z.object({
  action: z
    .enum([
      "initial_map_generation",
      "customer_deep_dive",
      "problem_deep_dive",
      "solution_generation",
      "competitor_analysis",
      "critical_review",
      "hypothesis_generation",
      "validation_plan_generation"
    ])
    .default("problem_deep_dive"),
  context: z.record(z.string(), z.unknown()).default({})
});

export const SuggestionNodeIdParamSchema = z.string().trim().min(1).max(120);
export const ExportMapIdParamSchema = z.string().trim().min(1).max(120);
export const OptionalPersistedMapIdSchema = z.string().trim().uuid().optional();
export const OptionalPersistedNodeIdSchema = z.string().trim().uuid().nullable().optional();
export const PersistedMapIdSchema = z.string().trim().uuid();

export const AcceptSuggestionRequestSchema = z.object({
  suggestion: z.object({
    id: z.string().trim().min(1).max(120),
    label: z.string().trim().min(1).max(120),
    type: z.enum(suggestionNodeTypeValues).optional(),
    state: z.literal("suggestion"),
    reason: z.string().trim().min(1).max(500),
    initialBlocks: z.array(z.unknown()).max(20).optional(),
    confidence: z.enum(["unknown", "low", "medium", "high"]),
    evidence_level: z.enum(evidenceLevelValues),
    created_by: z.literal("ai")
  }),
  map_id: z.string().trim().min(1).max(120),
  parent_id: z.string().trim().min(1).max(120).nullable().optional(),
  position_x: z.number().finite().default(0),
  position_y: z.number().finite().default(0)
});

export const HypothesisRequestSchema = z.object({
  map: z.record(z.string(), z.unknown()),
  map_id: OptionalPersistedMapIdSchema,
  node_id: OptionalPersistedNodeIdSchema
});

export const ValidationRequestSchema = z.object({
  hypothesis: z.record(z.string(), z.unknown()),
  map_id: OptionalPersistedMapIdSchema,
  node_id: OptionalPersistedNodeIdSchema
});

export const ManualHypothesisSnapshotRequestSchema = z
  .object({
    node_id: OptionalPersistedNodeIdSchema,
    local_node_id: z.string().trim().min(1).max(120).optional(),
    hypothesis: z.object({
      who: z.string().trim().min(1).max(500),
      problem: z.string().trim().min(1).max(1000),
      solution: z.string().trim().min(1).max(1000),
      revenue: z.string().trim().max(1000).default("未設定"),
      validation: z.string().trim().min(1).max(1000),
      confidence: z.enum(["unknown", "low", "medium", "high"]),
      open_questions: z.array(z.string().trim().min(1).max(500)).max(20).default([])
    })
  })
  .strict();

export const ManualValidationLogRequestSchema = z
  .object({
    node_id: OptionalPersistedNodeIdSchema,
    local_node_id: z.string().trim().min(1).max(120).optional(),
    target: z.string().trim().min(1).max(500),
    question: z.string().trim().min(1).max(500).default("Local validation note"),
    success_signal: z.string().trim().min(1).max(500).default("Learning captured"),
    result_summary: z.string().trim().min(1).max(2000),
    next_decision: z.enum(["CONTINUE", "PIVOT", "REJECT", "REFINE"]).optional()
  })
  .strict();

export const PurgeDeletedMapsRequestSchema = z
  .object({
    confirm: z.literal("purge-deleted-maps"),
    before: z.string().trim().datetime().optional()
  })
  .strict();

export const PurgeDeletedProjectsRequestSchema = z
  .object({
    confirm: z.literal("purge-deleted-projects"),
    before: z.string().trim().datetime().optional()
  })
  .strict();

export const DeleteAccountDataRequestSchema = z
  .object({
    confirm: z.literal("delete-my-account-data")
  })
  .strict();

export type ManualHypothesisSnapshotRequest = z.infer<typeof ManualHypothesisSnapshotRequestSchema>;
export type ManualValidationLogRequest = z.infer<typeof ManualValidationLogRequestSchema>;
export type PurgeDeletedMapsRequest = z.infer<typeof PurgeDeletedMapsRequestSchema>;
export type PurgeDeletedProjectsRequest = z.infer<typeof PurgeDeletedProjectsRequestSchema>;
export type DeleteAccountDataRequest = z.infer<typeof DeleteAccountDataRequestSchema>;

const stringSchema = { type: "string", minLength: 1, maxLength: 500 } as const;
const suggestionCandidateIdSchema = { type: "string", minLength: 1, maxLength: 120 } as const;
const confidenceSchema = { enum: ["unknown", "low", "medium", "high"] } as const;
const evidenceLevelSchema = { enum: evidenceLevelValues } as const;
const nodeTypeSchema = { enum: nodeTypeValues } as const;
const suggestionNodeTypeSchema = { enum: suggestionNodeTypeValues } as const;
const nodeStateSchema = { enum: nodeStateValues } as const;

export const aiV1NodeJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "id",
    "map_id",
    "parent_id",
    "label",
    "type",
    "state",
    "description",
    "position_x",
    "position_y",
    "collapsed",
    "confidence",
    "evidence_level",
    "created_by",
    "created_at",
    "updated_at"
  ],
  properties: {
    id: stringSchema,
    map_id: stringSchema,
    parent_id: { anyOf: [stringSchema, { type: "null" }] },
    label: { type: "string", minLength: 1, maxLength: 120 },
    type: nodeTypeSchema,
    state: nodeStateSchema,
    description: { type: "string", maxLength: 1000 },
    position_x: { type: "number" },
    position_y: { type: "number" },
    collapsed: { type: "boolean" },
    confidence: confidenceSchema,
    evidence_level: evidenceLevelSchema,
    created_by: { enum: ["user", "ai"] },
    created_at: { type: "string", minLength: 1, maxLength: 80 },
    updated_at: { type: "string", minLength: 1, maxLength: 80 }
  }
} as const;

export const aiV1SuggestionCandidateJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "id",
    "label",
    "state",
    "reason",
    "confidence",
    "evidence_level",
    "created_by"
  ],
  properties: {
    id: suggestionCandidateIdSchema,
    label: { type: "string", minLength: 1, maxLength: 120 },
    type: suggestionNodeTypeSchema,
    state: { const: "suggestion" },
    reason: { type: "string", minLength: 1, maxLength: 500 },
    initial_blocks: {
      type: "array",
      maxItems: 20,
      items: {
        type: "object",
        additionalProperties: true,
        required: ["type"],
        properties: {
          id: stringSchema,
          type: { enum: ["paragraph", "heading", "bullet_list", "checklist", "simple_table", "hypothesis", "evidence", "validation_action"] },
          text: { type: "string", maxLength: 5000 },
          items: { type: "array", maxItems: 50 },
          rows: { type: "array", maxItems: 10 }
        }
      }
    },
    confidence: confidenceSchema,
    evidence_level: evidenceLevelSchema,
    created_by: { const: "ai" }
  }
} as const;

export const aiV1Schemas = {
  map: {
    $id: "ai.v1.map",
    type: "object",
    additionalProperties: false,
    required: ["schema_version", "root", "nodes", "edges", "questions"],
    properties: {
      schema_version: { const: "ai.v1" },
      root: aiV1NodeJsonSchema,
      nodes: { type: "array", minItems: 1, maxItems: 8, items: aiV1NodeJsonSchema },
      edges: {
        type: "array",
        maxItems: 16,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["id", "map_id", "source_node_id", "target_node_id", "type", "state", "created_by"],
          properties: {
            id: stringSchema,
            map_id: stringSchema,
            source_node_id: stringSchema,
            target_node_id: stringSchema,
            type: { enum: ["hierarchy", "relation", "alternative", "risk", "validation"] },
            state: { enum: ["suggestion", "confirmed"] },
            created_by: { enum: ["user", "ai"] }
          }
        }
      },
      questions: { type: "array", maxItems: 6, items: stringSchema }
    }
  },
  suggestions: {
    $id: "ai.v1.suggestions-response",
    type: "object",
    additionalProperties: false,
    required: ["schema_version", "candidates", "questions"],
    properties: {
      schema_version: { const: "ai.v1" },
      candidates: {
        type: "array",
        minItems: 0,
        maxItems: MAX_VISIBLE_CANDIDATES,
        items: aiV1SuggestionCandidateJsonSchema
      },
      questions: { type: "array", maxItems: 6, items: stringSchema }
    }
  },
  hypothesis: {
    $id: "ai.v1.hypothesis",
    type: "object",
    additionalProperties: false,
    required: ["schema_version", "hypothesis"],
    properties: {
      schema_version: { const: "ai.v1" },
      hypothesis: {
        type: "object",
        additionalProperties: false,
        required: ["who", "problem", "solution", "revenue", "validation", "confidence", "open_questions"],
        properties: {
          who: stringSchema,
          problem: stringSchema,
          solution: stringSchema,
          revenue: stringSchema,
          validation: stringSchema,
          confidence: confidenceSchema,
          open_questions: { type: "array", maxItems: 6, items: stringSchema }
        }
      }
    }
  },
  validation: {
    $id: "ai.v1.validation",
    type: "object",
    additionalProperties: false,
    required: ["schema_version", "actions"],
    properties: {
      schema_version: { const: "ai.v1" },
      actions: {
        type: "array",
        minItems: 1,
        maxItems: 6,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["method", "target", "question", "success_signal"],
          properties: {
            method: { enum: ["interview", "lp", "mock", "manual_service", "mvp"] },
            target: stringSchema,
            question: stringSchema,
            success_signal: stringSchema
          }
        }
      }
    }
  }
} as const;
