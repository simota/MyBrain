import { createSign, generateKeyPairSync, type KeyObject } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { createAIProvider, MockAIProvider, type AIProvider, type GenerateMapInput, type HypothesisInput, type SuggestionsInput, type ValidationInput } from "./aiProvider.js";
import { createAuthResolver, createSignedAuthToken, type AuthResolver } from "./auth.js";
import type {
  ImportLocalDraftResult,
  MapSummary,
  PersistedMapDocument,
  PersistenceService,
  ProjectSummary
} from "./persistence/prismaPersistence.js";
import type { AISuggestionsResponse, SuggestionCandidate } from "./types.js";

const persistedProjectId = "11111111-1111-4111-8111-111111111111";
const persistedMapId = "22222222-2222-4222-8222-222222222222";
const missingMapId = "33333333-3333-4333-8333-333333333333";
const missingProjectId = "44444444-4444-4444-8444-444444444444";
const authTokenSecret = "test-auth-secret-32-bytes-minimum-value";

class TooManySuggestionsProvider extends MockAIProvider {
  override async generateSuggestions(_input: SuggestionsInput): Promise<AISuggestionsResponse> {
    const candidates: SuggestionCandidate[] = Array.from({ length: 7 }, (_item, index) => ({
      id: `candidate-${index}`,
      label: `Candidate ${index}`,
      type: "problem",
      state: "suggestion",
      reason: "Schema should reject the seventh candidate.",
      initial_markdown: "Schema should reject the seventh candidate.",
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
        initial_markdown: "Duplicate ids make later accept or dismiss actions ambiguous.",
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
        initial_markdown: "The server contract should reject duplicates before UI state exists.",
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
          initial_markdown: "Suggestion ids must stay compatible with the accept contract.",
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
  projectCalls: string[] = [];
  readonly project: ProjectSummary = {
    id: persistedProjectId,
    title: "製造業営業AI",
    description: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z"
  };
  readonly map: MapSummary = {
    id: persistedMapId,
    project_id: persistedProjectId,
    title: "製造業営業AI",
    mode: "DEEP_DIVE",
    selected_node_id: "node-1",
    selected_prompt_action_id: "customer_profile",
    revision: 1,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z"
  };

  async listProjects(externalSubjectId: string): Promise<ProjectSummary[]> {
    this.projectCalls.push(`list:${externalSubjectId}`);
    return [this.project];
  }

  async createProject(externalSubjectId: string, input: Parameters<PersistenceService["createProject"]>[1]): Promise<ProjectSummary> {
    this.projectCalls.push(`create:${externalSubjectId}:${input.title}`);
    return { ...this.project, title: input.title, description: input.description ?? null };
  }

  async listMaps(externalSubjectId: string, projectId?: string): Promise<MapSummary[]> {
    this.projectCalls.push(`maps:${externalSubjectId}:${projectId ?? "all"}`);
    return [this.map];
  }

  async createMap(externalSubjectId: string, input: Parameters<PersistenceService["createMap"]>[1]): Promise<MapSummary | null> {
    this.projectCalls.push(`createMap:${externalSubjectId}:${input.project_id}:${input.title}`);
    if (input.project_id === missingProjectId) return null;
    return { ...this.map, project_id: input.project_id, title: input.title };
  }

  async getMap(externalSubjectId: string, mapId: string): Promise<PersistedMapDocument | null> {
    this.projectCalls.push(`getMap:${externalSubjectId}:${mapId}`);
    if (mapId === missingMapId) return null;
    return {
      map: { ...this.map, id: mapId, viewport_json: null },
      nodes: [],
      edges: [],
      suggestions: [],
      node_comments: []
    };
  }

  async saveMap(externalSubjectId: string, mapId: string, input: Parameters<PersistenceService["saveMap"]>[2]): ReturnType<PersistenceService["saveMap"]> {
    this.projectCalls.push(`saveMap:${externalSubjectId}:${mapId}:${input.draft.theme}`);
    if (mapId === missingMapId) return { status: "not_found" };
    if (input.expected_revision === 999) return { status: "conflict", document: null };
    return {
      status: "ok",
      document: {
      map: { ...this.map, id: mapId, title: input.draft.theme, viewport_json: null },
      nodes: [],
      edges: [],
      suggestions: [],
      node_comments: []
      }
    };
  }

  async acceptSuggestion(externalSubjectId: string, input: Parameters<PersistenceService["acceptSuggestion"]>[1]) {
    this.projectCalls.push(`acceptSuggestion:${externalSubjectId}:${input.map_id}:${input.suggestion.label}`);
    if (input.map_id === missingMapId) return null;
    const now = "2026-01-01T00:00:00.000Z";
    return {
      id: "accepted-db-node",
      map_id: input.map_id,
      parent_id: input.parent_id ?? null,
      label: input.suggestion.label,
      type: input.suggestion.type ?? "idea",
      state: "confirmed" as const,
      description: "",
      position_x: input.position_x,
      position_y: input.position_y,
      collapsed: false,
      confidence: input.suggestion.confidence,
      evidence_level: input.suggestion.evidence_level,
      created_by: "user" as const,
      created_at: now,
      updated_at: now
    };
  }

  async createHypothesisSnapshot(
    externalSubjectId: string,
    input: Parameters<PersistenceService["createHypothesisSnapshot"]>[1],
    output: Parameters<PersistenceService["createHypothesisSnapshot"]>[2]
  ): Promise<boolean> {
    this.projectCalls.push(`hypothesis:${externalSubjectId}:${input.map_id ?? "none"}:${output.hypothesis.who}`);
    return input.map_id !== missingMapId;
  }

  async createValidationLogs(
    externalSubjectId: string,
    input: Parameters<PersistenceService["createValidationLogs"]>[1],
    output: Parameters<PersistenceService["createValidationLogs"]>[2]
  ): Promise<boolean> {
    this.projectCalls.push(`validation:${externalSubjectId}:${input.map_id ?? "none"}:${output.actions.length}`);
    return input.map_id !== missingMapId;
  }

  async createManualHypothesisSnapshot(
    externalSubjectId: string,
    mapId: string,
    input: Parameters<PersistenceService["createManualHypothesisSnapshot"]>[2]
  ): Promise<boolean> {
    this.projectCalls.push(`manualHypothesis:${externalSubjectId}:${mapId}:${input.hypothesis.who}`);
    return mapId !== missingMapId;
  }

  async createManualValidationLog(
    externalSubjectId: string,
    mapId: string,
    input: Parameters<PersistenceService["createManualValidationLog"]>[2]
  ): Promise<boolean> {
    this.projectCalls.push(`manualValidation:${externalSubjectId}:${mapId}:${input.result_summary}`);
    return mapId !== missingMapId;
  }

  async listValidationLogs(externalSubjectId: string, mapId: string): ReturnType<PersistenceService["listValidationLogs"]> {
    this.projectCalls.push(`validationLogs:${externalSubjectId}:${mapId}`);
    if (mapId === missingMapId) return null;
    return [{
      id: "validation-log-1",
      map_id: mapId,
      node_id: "node-1",
      node_local_id: "root",
      method: "MANUAL_SERVICE",
      target: "製造業営業AI",
      question: "Local validation note",
      success_signal: "Learning captured",
      result_summary: "初回ヒアリングで課題を確認",
      next_decision: null,
      created_at: "2026-01-01T00:00:00.000Z"
    }];
  }

  async listHypothesisSnapshots(externalSubjectId: string, mapId: string): ReturnType<PersistenceService["listHypothesisSnapshots"]> {
    this.projectCalls.push(`hypothesisSnapshots:${externalSubjectId}:${mapId}`);
    if (mapId === missingMapId) return null;
    return [{
      id: "hypothesis-1",
      map_id: mapId,
      node_id: "node-1",
      node_local_id: "root",
      who: "営業部門",
      problem: "問い合わせ対応が重い",
      solution: "FAQ AIで一次回答する",
      revenue: "未設定",
      validation: "5社ヒアリング",
      confidence: "MEDIUM",
      open_questions_json: ["支払い条件は何か"],
      created_at: "2026-01-01T00:00:00.000Z"
    }];
  }

  async exportMarkdown(externalSubjectId: string, mapId: string): Promise<string | null> {
    this.projectCalls.push(`export:${externalSubjectId}:${mapId}`);
    if (mapId === missingMapId) return null;
    return [`# ${this.map.title}`, "", `Map: ${mapId}`].join("\n");
  }

  async deleteMap(externalSubjectId: string, mapId: string): Promise<boolean> {
    this.projectCalls.push(`deleteMap:${externalSubjectId}:${mapId}`);
    return mapId !== missingMapId;
  }

  async listExports(externalSubjectId: string, mapId: string): ReturnType<PersistenceService["listExports"]> {
    this.projectCalls.push(`exports:${externalSubjectId}:${mapId}`);
    if (mapId === missingMapId) return null;
    return [{
      id: "export-1",
      map_id: mapId,
      format: "MARKDOWN",
      title: this.map.title,
      metadata_json: {},
      created_at: "2026-01-01T00:00:00.000Z"
    }];
  }

  async restoreMap(externalSubjectId: string, mapId: string): Promise<boolean> {
    this.projectCalls.push(`restoreMap:${externalSubjectId}:${mapId}`);
    return mapId !== missingMapId;
  }

  async purgeDeletedMaps(externalSubjectId: string, input: Parameters<PersistenceService["purgeDeletedMaps"]>[1]): ReturnType<PersistenceService["purgeDeletedMaps"]> {
    this.projectCalls.push(`purgeMaps:${externalSubjectId}:${input.before ?? "default"}`);
    return { purged_maps: 1 };
  }

  async deleteProject(externalSubjectId: string, projectId: string): Promise<boolean> {
    this.projectCalls.push(`deleteProject:${externalSubjectId}:${projectId}`);
    return projectId !== missingProjectId;
  }

  async restoreProject(externalSubjectId: string, projectId: string): Promise<boolean> {
    this.projectCalls.push(`restoreProject:${externalSubjectId}:${projectId}`);
    return projectId !== missingProjectId;
  }

  async purgeDeletedProjects(externalSubjectId: string, input: Parameters<PersistenceService["purgeDeletedProjects"]>[1]): ReturnType<PersistenceService["purgeDeletedProjects"]> {
    this.projectCalls.push(`purgeProjects:${externalSubjectId}:${input.before ?? "default"}`);
    return { purged_projects: 1 };
  }

  async deleteAccountData(externalSubjectId: string, _input: Parameters<PersistenceService["deleteAccountData"]>[1]): ReturnType<PersistenceService["deleteAccountData"]> {
    this.projectCalls.push(`deleteAccount:${externalSubjectId}`);
    return { deleted: true };
  }

  async importLocalDraft(externalSubjectId: string, input: Parameters<PersistenceService["importLocalDraft"]>[1]): Promise<ImportLocalDraftResult> {
    this.calls.push({ externalSubjectId, title: input.draft.theme });
    return {
      project_id: "project-1",
      map_id: "map-1",
      revision: 1
    };
  }
}

const fixedAuthResolver: AuthResolver = () => ({ externalSubjectId: "resolver-subject" });
const productionAuthResolver = () =>
  createAuthResolver({
    NODE_ENV: "production",
    IDEAMAP_AUTH_TOKEN_SECRET: authTokenSecret
  });

function signedAuthHeader(sub: string, exp = Math.floor(Date.now() / 1000) + 3600) {
  return `Bearer ${createSignedAuthToken({ sub, exp }, authTokenSecret)}`;
}

function encodedJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64url");
}

function signedJwt(input: { privateKey: KeyObject; kid: string; payload: Record<string, unknown> }): string {
  const header = encodedJson({ alg: "RS256", kid: input.kid, typ: "JWT" });
  const payload = encodedJson(input.payload);
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${payload}`);
  signer.end();
  return `${header}.${payload}.${signer.sign(input.privateKey).toString("base64url")}`;
}

function oidcFixture() {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    privateKey,
    publicJwk: {
      ...publicKey.export({ format: "jwk" }),
      alg: "RS256",
      kid: "app-test-key-1",
      use: "sig"
    }
  };
}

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
        initialMarkdown: "次の深掘り候補。",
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

  it("requires a stable subject before listing projects", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/projects");

    expect(res.status).toBe(401);
    expect(persistence.projectCalls).toHaveLength(0);
    await expect(res.json()).resolves.toMatchObject({ error_code: "AUTH_REQUIRED" });
  });

  it("rejects trusted subject headers in production auth mode", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), {
      authResolver: productionAuthResolver(),
      persistence
    }).request("/v1/projects", {
      headers: { "x-ideamap-subject": "forged-subject" }
    });

    expect(res.status).toBe(401);
    expect(persistence.projectCalls).toHaveLength(0);
    await expect(res.json()).resolves.toMatchObject({ error_code: "AUTH_REQUIRED" });
  });

  it("authenticates persistence APIs with a signed bearer token", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), {
      authResolver: productionAuthResolver(),
      persistence
    }).request("/v1/projects", {
      headers: { Authorization: signedAuthHeader("auth0|user-1") }
    });

    expect(res.status).toBe(200);
    expect(persistence.projectCalls).toEqual(["list:auth0|user-1"]);
    await expect(res.json()).resolves.toEqual({ projects: [persistence.project] });
  });

  it("authenticates persistence APIs with a provider OIDC JWT", async () => {
    const persistence = new RecordingPersistence();
    const { privateKey, publicJwk } = oidcFixture();
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ keys: [publicJwk] }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    );
    const token = signedJwt({
      privateKey,
      kid: "app-test-key-1",
      payload: {
        iss: "https://auth.example.test/",
        aud: "ideamap-api",
        sub: "clerk|user-1",
        iat: Math.floor(Date.now() / 1000) - 10,
        exp: Math.floor(Date.now() / 1000) + 3600
      }
    });
    const res = await createApp(new MockAIProvider(), {
      authResolver: createAuthResolver({
        NODE_ENV: "production",
        IDEAMAP_AUTH_JWKS_URL: "https://auth.example.test/.well-known/jwks.json",
        IDEAMAP_AUTH_ISSUER: "https://auth.example.test/",
        IDEAMAP_AUTH_AUDIENCE: "ideamap-api"
      }, { fetch: fetchMock }),
      persistence
    }).request("/v1/projects", {
      headers: { Authorization: `Bearer ${token}` }
    });

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(persistence.projectCalls).toEqual(["list:clerk|user-1"]);
    await expect(res.json()).resolves.toEqual({ projects: [persistence.project] });
  });

  it("does not fall back to trusted subject headers when bearer authentication fails", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), {
      authResolver: productionAuthResolver(),
      persistence
    }).request("/v1/projects", {
      headers: {
        Authorization: "Bearer invalid-token",
        "x-ideamap-subject": "forged-subject"
      }
    });

    expect(res.status).toBe(401);
    expect(persistence.projectCalls).toHaveLength(0);
  });

  it("rejects expired signed bearer tokens", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), {
      authResolver: productionAuthResolver(),
      persistence
    }).request("/v1/projects", {
      headers: { Authorization: signedAuthHeader("auth0|expired", Math.floor(Date.now() / 1000) - 1) }
    });

    expect(res.status).toBe(401);
    expect(persistence.projectCalls).toHaveLength(0);
  });

  it("lists projects for the authenticated subject", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/projects", {
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(res.status).toBe(200);
    expect(persistence.projectCalls).toEqual(["list:subject-1"]);
    await expect(res.json()).resolves.toEqual({ projects: [persistence.project] });
  });

  it("creates a project for the authenticated subject", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({ title: "新規プロジェクト", description: "検証用" })
    });

    expect(res.status).toBe(201);
    expect(persistence.projectCalls).toEqual(["create:subject-1:新規プロジェクト"]);
    await expect(res.json()).resolves.toMatchObject({
      project: { title: "新規プロジェクト", description: "検証用" }
    });
  });

  it("rejects invalid project creation before invoking persistence", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({ title: "" })
    });

    expect(res.status).toBe(400);
    expect(persistence.projectCalls).toHaveLength(0);
    await expect(res.json()).resolves.toMatchObject({ error_code: "REQUEST_INVALID" });
  });

  it("lists maps with an optional project filter", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request(`/v1/maps?project_id=${persistedProjectId}`, {
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(res.status).toBe(200);
    expect(persistence.projectCalls).toEqual([`maps:subject-1:${persistedProjectId}`]);
    await expect(res.json()).resolves.toEqual({ maps: [persistence.map] });
  });

  it("creates maps under an owned project", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/maps", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({ project_id: persistedProjectId, title: "保存対象", mode: "深掘り" })
    });

    expect(res.status).toBe(201);
    expect(persistence.projectCalls).toEqual([`createMap:subject-1:${persistedProjectId}:保存対象`]);
    await expect(res.json()).resolves.toMatchObject({
      map: { project_id: persistedProjectId, title: "保存対象" }
    });
  });

  it("returns not found when creating a map under an inaccessible project", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/maps", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({ project_id: missingProjectId, title: "保存対象" })
    });

    expect(res.status).toBe(404);
    expect(persistence.projectCalls).toEqual([`createMap:subject-1:${missingProjectId}:保存対象`]);
    await expect(res.json()).resolves.toMatchObject({ error_code: "NOT_FOUND" });
  });

  it("rejects invalid persisted resource ids before invoking persistence", async () => {
    const persistence = new RecordingPersistence();
    const createRes = await createApp(new MockAIProvider(), { persistence }).request("/v1/maps", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({ project_id: "not-a-uuid", title: "保存対象" })
    });
    const readRes = await createApp(new MockAIProvider(), { persistence }).request("/v1/maps/not-a-uuid", {
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(createRes.status).toBe(400);
    expect(readRes.status).toBe(400);
    expect(persistence.projectCalls).toHaveLength(0);
  });

  it("returns a complete persisted map document", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request(`/v1/maps/${persistedMapId}`, {
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(res.status).toBe(200);
    expect(persistence.projectCalls).toEqual([`getMap:subject-1:${persistedMapId}`]);
    await expect(res.json()).resolves.toMatchObject({ map: { id: persistedMapId }, nodes: [], edges: [] });
  });

  it("saves a persisted map document", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request(`/v1/maps/${persistedMapId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify(localDraftPayload)
    });

    expect(res.status).toBe(200);
    expect(persistence.projectCalls).toEqual([`saveMap:subject-1:${persistedMapId}:製造業営業AI`]);
    await expect(res.json()).resolves.toMatchObject({ map: { id: persistedMapId, title: "製造業営業AI" } });
  });

  it("returns revision conflict when saving a stale persisted map document", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request(`/v1/maps/${persistedMapId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({ ...localDraftPayload, expected_revision: 999 })
    });

    expect(res.status).toBe(409);
    expect(persistence.projectCalls).toEqual([`saveMap:subject-1:${persistedMapId}:製造業営業AI`]);
    await expect(res.json()).resolves.toMatchObject({ error_code: "REVISION_CONFLICT" });
  });

  it("returns not found when reading or saving an inaccessible map", async () => {
    const persistence = new RecordingPersistence();
    const getRes = await createApp(new MockAIProvider(), { persistence }).request(`/v1/maps/${missingMapId}`, {
      headers: { "x-ideamap-subject": "subject-1" }
    });
    const putRes = await createApp(new MockAIProvider(), { persistence }).request(`/v1/maps/${missingMapId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify(localDraftPayload)
    });

    expect(getRes.status).toBe(404);
    expect(putRes.status).toBe(404);
    expect(persistence.projectCalls).toEqual([
      `getMap:subject-1:${missingMapId}`,
      `saveMap:subject-1:${missingMapId}:製造業営業AI`
    ]);
  });

  it("soft deletes a persisted map", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request(`/v1/maps/${persistedMapId}`, {
      method: "DELETE",
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(res.status).toBe(204);
    expect(persistence.projectCalls).toEqual([`deleteMap:subject-1:${persistedMapId}`]);
  });

  it("returns not found when deleting an inaccessible map", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request(`/v1/maps/${missingMapId}`, {
      method: "DELETE",
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(res.status).toBe(404);
    expect(persistence.projectCalls).toEqual([`deleteMap:subject-1:${missingMapId}`]);
    await expect(res.json()).resolves.toMatchObject({ error_code: "NOT_FOUND" });
  });

  it("restores maps and exposes deleted map listing scope", async () => {
    const persistence = new RecordingPersistence();
    const app = createApp(new MockAIProvider(), { persistence });
    const listRes = await app.request("/v1/maps?deleted=only", {
      headers: { "x-ideamap-subject": "subject-1" }
    });
    const restoreRes = await app.request(`/v1/maps/${persistedMapId}/restore`, {
      method: "POST",
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(listRes.status).toBe(200);
    expect(restoreRes.status).toBe(204);
    expect(persistence.projectCalls).toEqual([
      "maps:subject-1:all",
      `restoreMap:subject-1:${persistedMapId}`
    ]);
  });

  it("applies project and account deletion policies behind explicit endpoints", async () => {
    const persistence = new RecordingPersistence();
    const app = createApp(new MockAIProvider(), { persistence });
    const projectDeleteRes = await app.request(`/v1/projects/${persistedProjectId}`, {
      method: "DELETE",
      headers: { "x-ideamap-subject": "subject-1" }
    });
    const projectRestoreRes = await app.request(`/v1/projects/${persistedProjectId}/restore`, {
      method: "POST",
      headers: { "x-ideamap-subject": "subject-1" }
    });
    const projectPurgeRes = await app.request("/v1/projects:purge-deleted", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({ confirm: "purge-deleted-projects" })
    });
    const accountDeleteRes = await app.request("/v1/account:delete-data", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({ confirm: "delete-my-account-data" })
    });

    expect(projectDeleteRes.status).toBe(204);
    expect(projectRestoreRes.status).toBe(204);
    expect(projectPurgeRes.status).toBe(200);
    expect(accountDeleteRes.status).toBe(200);
    expect(persistence.projectCalls).toEqual([
      `deleteProject:subject-1:${persistedProjectId}`,
      `restoreProject:subject-1:${persistedProjectId}`,
      "purgeProjects:subject-1:default",
      "deleteAccount:subject-1"
    ]);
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
          initialMarkdown: "This was proposed as an AI candidate before the user accepted it.",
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

  it("persists accepted suggestions for authenticated persisted maps", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/suggestions:accept", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({
        map_id: persistedMapId,
        parent_id: null,
        position_x: 32,
        position_y: 48,
        suggestion: {
          id: "suggestion-db-1",
          label: "Persisted accepted branch",
          type: "problem",
          state: "suggestion",
          reason: "Authenticated persisted maps should record the accept action.",
          initialMarkdown: "Authenticated persisted maps should record the accept action.",
          confidence: "low",
          evidence_level: "assumption",
          created_by: "ai"
        }
      })
    });

    expect(res.status).toBe(200);
    expect(persistence.projectCalls).toEqual([`acceptSuggestion:subject-1:${persistedMapId}:Persisted accepted branch`]);
    await expect(res.json()).resolves.toMatchObject({
      node: { id: "accepted-db-node", map_id: persistedMapId, label: "Persisted accepted branch" }
    });
  });

  it("returns not found when accepting a suggestion into an inaccessible persisted map", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/suggestions:accept", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({
        map_id: missingMapId,
        suggestion: {
          id: "suggestion-db-1",
          label: "Missing accepted branch",
          type: "problem",
          state: "suggestion",
          reason: "The map is not accessible.",
          initialMarkdown: "The map is not accessible.",
          confidence: "low",
          evidence_level: "assumption",
          created_by: "ai"
        }
      })
    });

    expect(res.status).toBe(404);
    expect(persistence.projectCalls).toEqual([`acceptSuggestion:subject-1:${missingMapId}:Missing accepted branch`]);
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
          initialMarkdown: "Accepting a root suggestion would create a second map root.",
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

  it("records markdown exports for authenticated persisted maps", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request(`/v1/maps/${persistedMapId}/export`, {
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/markdown");
    expect(persistence.projectCalls).toEqual([`export:subject-1:${persistedMapId}`]);
    await expect(res.text()).resolves.toContain(`Map: ${persistedMapId}`);
  });

  it("persists generated hypothesis and validation actions when a persisted map id is supplied", async () => {
    const persistence = new RecordingPersistence();
    const app = createApp(new MockAIProvider(), { persistence });
    const hypothesisRes = await app.request("/v1/hypothesis:generate", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({ map_id: persistedMapId, map: { title: "保存対象" } })
    });
    const validationRes = await app.request("/v1/validation:generate", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({ map_id: persistedMapId, hypothesis: { who: "early adopters" } })
    });

    expect(hypothesisRes.status).toBe(200);
    expect(validationRes.status).toBe(200);
    expect(persistence.projectCalls).toEqual([
      `hypothesis:subject-1:${persistedMapId}:A narrow early adopter segment`,
      `validation:subject-1:${persistedMapId}:1`
    ]);
  });

  it("lists persisted validation logs and hypothesis snapshots", async () => {
    const persistence = new RecordingPersistence();
    const app = createApp(new MockAIProvider(), { persistence });
    const logsRes = await app.request(`/v1/maps/${persistedMapId}/validation-logs`, {
      headers: { "x-ideamap-subject": "subject-1" }
    });
    const snapshotsRes = await app.request(`/v1/maps/${persistedMapId}/hypothesis-snapshots`, {
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(logsRes.status).toBe(200);
    expect(snapshotsRes.status).toBe(200);
    await expect(logsRes.json()).resolves.toMatchObject({ logs: [{ node_local_id: "root" }] });
    await expect(snapshotsRes.json()).resolves.toMatchObject({ snapshots: [{ node_local_id: "root" }] });
    expect(persistence.projectCalls).toEqual([
      `validationLogs:subject-1:${persistedMapId}`,
      `hypothesisSnapshots:subject-1:${persistedMapId}`
    ]);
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
    await expect(res.json()).resolves.toEqual({ project_id: "project-1", map_id: "map-1", revision: 1 });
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
