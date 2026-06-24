import type {
  AIHypothesisResponse,
  AIMapResponse,
  AISuggestionsResponse,
  AIValidationResponse,
  IdeaEdge,
  IdeaNode,
  NodeType,
  SuggestionCandidate
} from "./types.js";
import type {
  AcceptSuggestionRequestSchema,
  GenerateMapRequestSchema,
  HypothesisRequestSchema,
  SuggestionsRequestSchema,
  ValidationRequestSchema
} from "./schemas.js";
import type { z } from "zod";

export type GenerateMapInput = z.infer<typeof GenerateMapRequestSchema>;
export type SuggestionsInput = z.infer<typeof SuggestionsRequestSchema> & { nodeId: string };
export type AcceptSuggestionInput = z.infer<typeof AcceptSuggestionRequestSchema>;
export type HypothesisInput = z.infer<typeof HypothesisRequestSchema>;
export type ValidationInput = z.infer<typeof ValidationRequestSchema>;

export interface AIProvider {
  generateMap(input: GenerateMapInput): Promise<unknown>;
  generateSuggestions(input: SuggestionsInput): Promise<unknown>;
  generateHypothesis(input: HypothesisInput): Promise<unknown>;
  generateValidation(input: ValidationInput): Promise<unknown>;
}

const fixedNow = "2026-01-01T00:00:00.000Z";

function node(id: string, mapId: string, label: string, type: NodeType, x: number, y: number): IdeaNode {
  return {
    id,
    map_id: mapId,
    parent_id: id === "root" ? null : "root",
    label,
    type,
    state: "confirmed",
    description: "",
    position_x: x,
    position_y: y,
    collapsed: false,
    confidence: "unknown",
    evidence_level: "assumption",
    created_by: "ai",
    created_at: fixedNow,
    updated_at: fixedNow
  };
}

function candidate(id: string, label: string, type: NonNullable<SuggestionCandidate["type"]>, reason: string): SuggestionCandidate {
  return {
    id,
    label,
    type,
    state: "suggestion",
    reason,
    initial_markdown: reason,
    confidence: "low",
    evidence_level: "assumption",
    created_by: "ai"
  };
}

export class MockAIProvider implements AIProvider {
  async generateMap(_input: GenerateMapInput): Promise<AIMapResponse> {
    const mapId = "mock-map";
    const root = node("root", mapId, "Business Hypothesis", "root", 0, 0);
    const nodes = [
      root,
      node("customer-1", mapId, "Early adopter segment", "customer", -220, 140),
      node("problem-1", mapId, "Repeated workflow friction", "problem", 0, 160),
      node("solution-1", mapId, "Focused AI assistant workflow", "solution", 240, 140),
      node("validation-1", mapId, "Five interview validation", "mvp", 0, 320)
    ];
    const edges: IdeaEdge[] = nodes
      .filter((item) => item.id !== root.id)
      .map((item) => ({
        id: `edge-${root.id}-${item.id}`,
        map_id: mapId,
        source_node_id: root.id,
        target_node_id: item.id,
        type: "hierarchy",
        state: "confirmed",
        created_by: "ai"
      }));
    return {
      schema_version: "ai.v1",
      root,
      nodes,
      edges,
      questions: ["Which customer segment has the strongest repeated pain?"]
    };
  }

  async generateSuggestions(input: SuggestionsInput): Promise<AISuggestionsResponse> {
    const prefix = input.action.replaceAll("_", "-");
    return {
      schema_version: "ai.v1",
      candidates: [
        candidate(`${prefix}-customer`, "Narrow the first customer segment", "customer", "A tighter customer slice makes interviews easier."),
        candidate(`${prefix}-problem`, "Name the repeated manual task", "problem", "Repeated manual work is easier to validate than broad dissatisfaction."),
        candidate(`${prefix}-risk`, "Identify the riskiest assumption", "risk", "The next validation should focus on the highest uncertainty.")
      ],
      questions: [
        "Who experiences this issue every week?",
        "What do they do today instead?",
        "What evidence would change the next decision?"
      ]
    };
  }

  async generateHypothesis(_input: HypothesisInput): Promise<AIHypothesisResponse> {
    return {
      schema_version: "ai.v1",
      hypothesis: {
        who: "A narrow early adopter segment",
        problem: "They repeat a costly workflow with scattered context.",
        solution: "A focused AI assistant reduces repeated setup and review time.",
        revenue: "Subscription pricing after repeated validation signals.",
        validation: "Run five interviews and ask for the current workaround.",
        confidence: "low",
        open_questions: ["Which segment has budget?", "Which workflow repeats weekly?"]
      }
    };
  }

  async generateValidation(_input: ValidationInput): Promise<AIValidationResponse> {
    return {
      schema_version: "ai.v1",
      actions: [
        {
          method: "interview",
          target: "Five likely early adopters",
          question: "When did this workflow last cost meaningful time?",
          success_signal: "At least two people describe the same recent workaround."
        }
      ]
    };
  }
}

class UnavailableAIProvider implements AIProvider {
  async generateMap(_input: GenerateMapInput): Promise<unknown> {
    return { schema_version: "ai.v1", provider_status: "unavailable" };
  }

  async generateSuggestions(_input: SuggestionsInput): Promise<unknown> {
    return { schema_version: "ai.v1", provider_status: "unavailable" };
  }

  async generateHypothesis(_input: HypothesisInput): Promise<unknown> {
    return { schema_version: "ai.v1", provider_status: "unavailable" };
  }

  async generateValidation(_input: ValidationInput): Promise<unknown> {
    return { schema_version: "ai.v1", provider_status: "unavailable" };
  }
}

export function createAIProvider(env: NodeJS.ProcessEnv = process.env): AIProvider {
  const providerMode = env["AI_PROVIDER"] ?? "mock";
  return providerMode === "mock" ? new MockAIProvider() : new UnavailableAIProvider();
}
