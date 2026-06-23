import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { createAIProvider, MockAIProvider, type AIProvider, type GenerateMapInput, type HypothesisInput, type SuggestionsInput, type ValidationInput } from "./aiProvider.js";
import type { AuthResolver } from "./auth.js";
import type { PersistenceService, ImportLocalDraftResult } from "./persistence/prismaPersistence.js";
import type { AISuggestionsResponse, SuggestionCandidate } from "./types.js";

class TooManySuggestionsProvider extends MockAIProvider {
  override async generateSuggestions(_input: SuggestionsInput): Promise<AISuggestionsResponse> {
    const candidates: SuggestionCandidate[] = Array.from({ length: 7 }, (_item, index) => ({
      id: `candidate-${index}`,
      label: `Candidate ${index}`,
      type: "problem",
      state: "suggestion",
      reason: "Schema should reject the seventh candidate.",
      confidence: "low",
      evidence_level: "assumption",
      created_by: "ai"
    }));
    return {
      schema_version: "ai.v1",
      candidates,
      questions: []
    };
  }
}

class EmptySuggestionsProvider extends MockAIProvider {
  override async generateSuggestions(_input: SuggestionsInput): Promise<AISuggestionsResponse> {
    return {
      schema_version: "ai.v1",
      candidates: [],
      questions: []
    };
  }
}

class DuplicateSuggestionIdsProvider extends MockAIProvider {
  override async generateSuggestions(_input: SuggestionsInput): Promise<AISuggestionsResponse> {
    const candidates: SuggestionCandidate[] = [
      {
        id: "same-candidate",
        label: "First candidate",
        type: "problem",
        state: "suggestion",
        reason: "Duplicate ids make later accept or dismiss actions ambiguous.",
        confidence: "low",
        evidence_level: "assumption",
        created_by: "ai"
      },
      {
        id: "same-candidate",
        label: "Second candidate",
        type: "risk",
        state: "suggestion",
        reason: "The server contract should reject duplicates before UI state exists.",
        confidence: "low",
        evidence_level: "assumption",
        created_by: "ai"
      }
    ];
    return {
      schema_version: "ai.v1",
      candidates,
      questions: []
    };
  }
}

class LongSuggestionIdProvider extends MockAIProvider {
  override async generateSuggestions(_input: SuggestionsInput): Promise<AISuggestionsResponse> {
    return {
      schema_version: "ai.v1",
      candidates: [
        {
          id: "x".repeat(121),
          label: "Long id candidate",
          type: "problem",
          state: "suggestion",
          reason: "Suggestion ids must stay compatible with the accept contract.",
          confidence: "low",
          evidence_level: "assumption",
          created_by: "ai"
        }
      ],
      questions: []
    };
  }
}

class RootSuggestionProvider implements AIProvider {
  private readonly fallback = new MockAIProvider();

  async generateMap(input: GenerateMapInput): Promise<unknown> {
    return this.fallback.generateMap(input);
  }

  async generateSuggestions(_input: SuggestionsInput): Promise<unknown> {
    return {
      schema_version: "ai.v1",
      candidates: [
        {
          id: "root-candidate",
          label: "Duplicate root",
          type: "root",
          state: "suggestion",
          reason: "Ghost suggestions must not create a second root node.",
          confidence: "low",
          evidence_level: "assumption",
          created_by: "ai"
        }
      ],
      questions: []
    };
  }

  async generateHypothesis(input: HypothesisInput): Promise<unknown> {
    return this.fallback.generateHypothesis(input);
  }

  async generateValidation(input: ValidationInput): Promise<unknown> {
    return this.fallback.generateValidation(input);
  }
}

class CountingSuggestionsProvider extends MockAIProvider {
  calls = 0;

  override async generateSuggestions(input: SuggestionsInput): Promise<AISuggestionsResponse> {
    this.calls += 1;
    return super.generateSuggestions(input);
  }
}

class InvalidProvider implements AIProvider {
  async generateMap(_input: GenerateMapInput): Promise<unknown> {
    return { schema_version: "ai.v1", root: null };
  }

  async generateSuggestions(_input: SuggestionsInput): Promise<unknown> {
    return {
      schema_version: "ai.v1",
      candidates: [
        {
          id: "bad",
          label: "Bad",
          type: "problem",
          state: "confirmed",
          reason: "Confirmed suggestions must not pass.",
          confidence: "low",
          evidence_level: "assumption",
          created_by: "ai"
        }
      ],
      questions: []
    };
  }

  async generateHypothesis(_input: HypothesisInput): Promise<unknown> {
    return { schema_version: "ai.v1" };
  }

  async generateValidation(_input: ValidationInput): Promise<unknown> {
    return { schema_version: "ai.v1" };
  }
}

class RecordingPersistence implements PersistenceService {
  calls: Array<{ externalSubjectId: string; title: string }> = [];

  async importLocalDraft(externalSubjectId: string, input: Parameters<PersistenceService["importLocalDraft"]>[1]): Promise<ImportLocalDraftResult> {
    this.calls.push({ externalSubjectId, title: input.draft.theme });
    return {
      project_id: "project-1",
      map_id: "map-1"
    };
  }
}

const fixedAuthResolver: AuthResolver = () => ({ externalSubjectId: "resolver-subject" });

const localDraftPayload = {
  draft: {
    version: 1,
    hasStarted: true,
    theme: "製造業営業AI",
    mode: "深掘り",
    nodes: [
      {
        id: "root",
        label: "製造業営業AI",
        type: "root",
        state: "confirmed",
        position: { left: "50%", top: "10%" },
        createdBy: "user"
      },
      {
        id: "customer-1",
        label: "中堅製造業の営業責任者",
        type: "customer",
        state: "confirmed",
        position: { left: "55%", top: "35%" },
        parentId: "root",
        createdBy: "ai"
      }
    ],
    connections: [
      {
        id: "connection-root-customer-1",
        sourceNodeId: "root",
        targetNodeId: "customer-1",
        kind: "custom"
      }
    ],
    ghosts: [
      {
        id: "ghost-problem-1",
        label: "情報が散らばる",
        type: "problem",
        reason: "次の深掘り候補。",
        position: { left: "70%", top: "50%" },
        parentId: "customer-1"
      }
    ],
    nodeComments: [
      {
        id: "local-comment-1",
        nodeId: "customer-1",
        body: "次回確認する。",
        commenterLabel: "Local teammate",
        createdAtLabel: "now",
        scope: "local_mock"
      }
    ],
    selectedNodeId: "customer-1",
    selectedPromptActionId: "customer_profile"
  }
};

function hasCandidates(value: unknown): value is { candidates: Array<{ state: string; created_by: string }> } {
  return (
    typeof value === "object" &&
    value !== null &&
    "candidates" in value &&
    Array.isArray(value.candidates)
  );
}

describe("IdeaMap backend contract", () => {
  it("returns health status", async () => {
    const res = await createApp().request("/v1/healthz");
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ status: "ok" });
  });

  it("returns only AI-created suggestion candidates on suggestions route", async () => {
    const res = await createApp().request("/v1/nodes/node-1/suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "problem_deep_dive", context: { selected: "node-1" } })
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(hasCandidates(body)).toBe(true);
    if (!hasCandidates(body)) {
      throw new Error("response did not include candidates");
    }
    expect(body.candidates.length).toBeLessThanOrEqual(6);
    expect(body.candidates.every((candidate: { state: string; created_by: string }) => candidate.state === "suggestion" && candidate.created_by === "ai")).toBe(true);
  });

  it("rejects provider suggestions over the visible cap", async () => {
    const res = await createApp(new TooManySuggestionsProvider()).request("/v1/nodes/node-1/suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "problem_deep_dive", context: {} })
    });
    expect(res.status).toBe(502);
    expect(res.headers.get("content-type")).toContain("application/problem+json");
    await expect(res.json()).resolves.toMatchObject({ error_code: "AI_OUTPUT_INVALID" });
  });

  it("allows empty suggestion responses as a valid empty state", async () => {
    const res = await createApp(new EmptySuggestionsProvider()).request("/v1/nodes/node-1/suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "problem_deep_dive", context: {} })
    });

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      schema_version: "ai.v1",
      candidates: [],
      questions: []
    });
  });

  it("rejects duplicate suggestion candidate ids before they reach callers", async () => {
    const res = await createApp(new DuplicateSuggestionIdsProvider()).request("/v1/nodes/node-1/suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "problem_deep_dive", context: {} })
    });

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({ error_code: "AI_OUTPUT_INVALID" });
  });

  it("rejects suggestion candidate ids that would not satisfy accept payload validation", async () => {
    const res = await createApp(new LongSuggestionIdProvider()).request("/v1/nodes/node-1/suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "problem_deep_dive", context: {} })
    });

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({ error_code: "AI_OUTPUT_INVALID" });
  });

  it.each(["%20", "x".repeat(121)])("rejects invalid suggestion node id %s before invoking the provider", async (nodeId) => {
    const provider = new CountingSuggestionsProvider();
    const res = await createApp(provider).request(`/v1/nodes/${nodeId}/suggestions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "problem_deep_dive", context: {} })
    });

    expect(res.status).toBe(400);
    expect(provider.calls).toBe(0);
    await expect(res.json()).resolves.toMatchObject({ error_code: "REQUEST_INVALID" });
  });

  it("rejects confirmed suggestions before they reach callers", async () => {
    const res = await createApp(new InvalidProvider()).request("/v1/nodes/node-1/suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "problem_deep_dive", context: {} })
    });
    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({ error_code: "AI_OUTPUT_INVALID" });
  });

  it("rejects root-typed AI suggestion candidates before they reach callers", async () => {
    const res = await createApp(new RootSuggestionProvider()).request("/v1/nodes/node-1/suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "problem_deep_dive", context: {} })
    });

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({ error_code: "AI_OUTPUT_INVALID" });
  });

  it("does not fall back to mock suggestions for unsupported provider modes", async () => {
    const provider = createAIProvider({ AI_PROVIDER: "real", M0_GATE_PASSED: "true" });
    const res = await createApp(provider).request("/v1/nodes/node-1/suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "problem_deep_dive", context: {} })
    });

    expect(res.status).toBe(502);
    await expect(res.json()).resolves.toMatchObject({ error_code: "AI_OUTPUT_INVALID" });
  });

  it("accept creates the only confirmed node path", async () => {
    const res = await createApp().request("/v1/suggestions:accept", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        map_id: "map-1",
        suggestion: {
          id: "suggestion-1",
          label: "Validated pain point",
          type: "problem",
          state: "suggestion",
          reason: "This was proposed as an AI candidate before the user accepted it.",
          confidence: "low",
          evidence_level: "assumption",
          created_by: "ai"
        }
      })
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      node: {
        map_id: "map-1",
        label: "Validated pain point",
        type: "problem",
        state: "confirmed",
        created_by: "user"
      }
    });
  });

  it("rejects accept payloads that are not AI-created suggestions", async () => {
    for (const suggestion of [
      {
        id: "confirmed-1",
        label: "Already confirmed node",
        type: "problem",
        state: "confirmed",
        reason: "Confirmed nodes cannot be accepted as ghost suggestions.",
        confidence: "low",
        evidence_level: "assumption",
        created_by: "ai"
      },
      {
        id: "user-1",
        label: "User-created candidate",
        type: "problem",
        state: "suggestion",
        reason: "User-created payloads must not masquerade as AI suggestions.",
        confidence: "low",
        evidence_level: "assumption",
        created_by: "user"
      }
    ]) {
      const res = await createApp().request("/v1/suggestions:accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ map_id: "map-1", suggestion })
      });
      expect(res.status).toBe(400);
      await expect(res.json()).resolves.toMatchObject({ error_code: "REQUEST_INVALID" });
    }
  });

  it("rejects root-typed accept payloads", async () => {
    const res = await createApp().request("/v1/suggestions:accept", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        map_id: "map-1",
        suggestion: {
          id: "root-candidate",
          label: "Duplicate root",
          type: "root",
          state: "suggestion",
          reason: "Accepting a root suggestion would create a second map root.",
          confidence: "low",
          evidence_level: "assumption",
          created_by: "ai"
        }
      })
    });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({ error_code: "REQUEST_INVALID" });
  });

  it("returns markdown export for a valid map id", async () => {
    const res = await createApp().request("/v1/maps/map-1/export");

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/markdown");
    await expect(res.text()).resolves.toContain("Map: map-1");
  });

  it.each(["%20", "x".repeat(121)])("rejects invalid export map id %s", async (mapId) => {
    const res = await createApp().request(`/v1/maps/${mapId}/export`);

    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toContain("application/problem+json");
    await expect(res.json()).resolves.toMatchObject({ error_code: "REQUEST_INVALID" });
  });

  it("requires a stable subject before importing a local draft", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/maps:import-local-draft", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(localDraftPayload)
    });

    expect(res.status).toBe(401);
    expect(persistence.calls).toHaveLength(0);
    await expect(res.json()).resolves.toMatchObject({ error_code: "AUTH_REQUIRED" });
  });

  it("imports a valid local draft through the persistence service", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/maps:import-local-draft", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify(localDraftPayload)
    });

    expect(res.status).toBe(201);
    expect(persistence.calls).toEqual([{ externalSubjectId: "subject-1", title: "製造業営業AI" }]);
    await expect(res.json()).resolves.toEqual({ project_id: "project-1", map_id: "map-1" });
  });

  it("imports through an injected auth resolver without depending on a provider-specific header", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { authResolver: fixedAuthResolver, persistence }).request("/v1/maps:import-local-draft", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(localDraftPayload)
    });

    expect(res.status).toBe(201);
    expect(persistence.calls).toEqual([{ externalSubjectId: "resolver-subject", title: "製造業営業AI" }]);
  });

  it("rejects invalid local draft imports before invoking persistence", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/maps:import-local-draft", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({
        draft: {
          ...localDraftPayload.draft,
          selectedNodeId: "missing-node"
        }
      })
    });

    expect(res.status).toBe(400);
    expect(persistence.calls).toHaveLength(0);
    await expect(res.json()).resolves.toMatchObject({ error_code: "REQUEST_INVALID" });
  });
});
