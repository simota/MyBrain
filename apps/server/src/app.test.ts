import { createSign, generateKeyPairSync, type KeyObject } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import { MockAIProvider } from "./aiProvider.js";
import { createAuthResolver, createSignedAuthToken, type AuthResolver } from "./auth.js";
import type {
  ImportLocalDraftResult,
  MapSummary,
  PersistedMapDocument,
  PersistenceService
} from "./persistence/prismaPersistence.js";

const persistedMapId = "22222222-2222-4222-8222-222222222222";
const missingMapId = "33333333-3333-4333-8333-333333333333";
const authTokenSecret = "test-auth-secret-32-bytes-minimum-value";

class RecordingPersistence implements PersistenceService {
  calls: Array<{ externalSubjectId: string; title: string }> = [];
  persistenceCalls: string[] = [];
  readonly map: MapSummary = {
    id: persistedMapId,
    title: "製造業営業AI",
    mode: "DEEP_DIVE",
    selected_node_id: "node-1",
    selected_prompt_action_id: "customer_profile",
    revision: 1,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z"
  };

  async listMaps(externalSubjectId: string): Promise<MapSummary[]> {
    this.persistenceCalls.push(`maps:${externalSubjectId}`);
    return [this.map];
  }

  async createMap(externalSubjectId: string, input: Parameters<PersistenceService["createMap"]>[1]): Promise<MapSummary> {
    this.persistenceCalls.push(`createMap:${externalSubjectId}:${input.title}`);
    return { ...this.map, title: input.title };
  }

  async getMap(externalSubjectId: string, mapId: string): Promise<PersistedMapDocument | null> {
    this.persistenceCalls.push(`getMap:${externalSubjectId}:${mapId}`);
    if (mapId === missingMapId) return null;
    return {
      map: { ...this.map, id: mapId, viewport_json: null },
      nodes: [],
      edges: [],
      node_comments: []
    };
  }

  async saveMap(externalSubjectId: string, mapId: string, input: Parameters<PersistenceService["saveMap"]>[2]): ReturnType<PersistenceService["saveMap"]> {
    this.persistenceCalls.push(`saveMap:${externalSubjectId}:${mapId}:${input.draft.theme}`);
    if (mapId === missingMapId) return { status: "not_found" };
    if (input.expected_revision === 999) return { status: "conflict", document: null };
    return {
      status: "ok",
      document: {
      map: { ...this.map, id: mapId, title: input.draft.theme, viewport_json: null },
      nodes: [],
      edges: [],
      node_comments: []
      }
    };
  }

  async exportMarkdown(externalSubjectId: string, mapId: string): Promise<string | null> {
    this.persistenceCalls.push(`export:${externalSubjectId}:${mapId}`);
    if (mapId === missingMapId) return null;
    return [`# ${this.map.title}`, "", `Map: ${mapId}`].join("\n");
  }

  async deleteMap(externalSubjectId: string, mapId: string): Promise<boolean> {
    this.persistenceCalls.push(`deleteMap:${externalSubjectId}:${mapId}`);
    return mapId !== missingMapId;
  }

  async deleteAccountData(externalSubjectId: string, _input: Parameters<PersistenceService["deleteAccountData"]>[1]): ReturnType<PersistenceService["deleteAccountData"]> {
    this.persistenceCalls.push(`deleteAccount:${externalSubjectId}`);
    return { deleted: true };
  }

  async importLocalDraft(externalSubjectId: string, input: Parameters<PersistenceService["importLocalDraft"]>[1]): Promise<ImportLocalDraftResult> {
    this.calls.push({ externalSubjectId, title: input.draft.theme });
    return {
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

describe("MyBrain backend contract", () => {
  it("returns health status", async () => {
    const res = await createApp().request("/v1/healthz");
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ status: "ok" });
  });

  it("requires a stable subject before listing maps", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/maps");

    expect(res.status).toBe(401);
    expect(persistence.persistenceCalls).toHaveLength(0);
    await expect(res.json()).resolves.toMatchObject({ error_code: "AUTH_REQUIRED" });
  });

  it("rejects trusted subject headers in production auth mode", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), {
      authResolver: productionAuthResolver(),
      persistence
    }).request("/v1/maps", {
      headers: { "x-ideamap-subject": "forged-subject" }
    });

    expect(res.status).toBe(401);
    expect(persistence.persistenceCalls).toHaveLength(0);
    await expect(res.json()).resolves.toMatchObject({ error_code: "AUTH_REQUIRED" });
  });

  it("authenticates persistence APIs with a signed bearer token", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), {
      authResolver: productionAuthResolver(),
      persistence
    }).request("/v1/maps", {
      headers: { Authorization: signedAuthHeader("auth0|user-1") }
    });

    expect(res.status).toBe(200);
    expect(persistence.persistenceCalls).toEqual(["maps:auth0|user-1"]);
    await expect(res.json()).resolves.toEqual({ maps: [persistence.map] });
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
    }).request("/v1/maps", {
      headers: { Authorization: `Bearer ${token}` }
    });

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(persistence.persistenceCalls).toEqual(["maps:clerk|user-1"]);
    await expect(res.json()).resolves.toEqual({ maps: [persistence.map] });
  });

  it("does not fall back to trusted subject headers when bearer authentication fails", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), {
      authResolver: productionAuthResolver(),
      persistence
    }).request("/v1/maps", {
      headers: {
        Authorization: "Bearer invalid-token",
        "x-ideamap-subject": "forged-subject"
      }
    });

    expect(res.status).toBe(401);
    expect(persistence.persistenceCalls).toHaveLength(0);
  });

  it("rejects expired signed bearer tokens", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), {
      authResolver: productionAuthResolver(),
      persistence
    }).request("/v1/maps", {
      headers: { Authorization: signedAuthHeader("auth0|expired", Math.floor(Date.now() / 1000) - 1) }
    });

    expect(res.status).toBe(401);
    expect(persistence.persistenceCalls).toHaveLength(0);
  });

  it("lists maps for the authenticated subject", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/maps", {
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(res.status).toBe(200);
    expect(persistence.persistenceCalls).toEqual(["maps:subject-1"]);
    await expect(res.json()).resolves.toEqual({ maps: [persistence.map] });
  });

  it("lists maps without a project container", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/maps", {
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(res.status).toBe(200);
    expect(persistence.persistenceCalls).toEqual(["maps:subject-1"]);
    await expect(res.json()).resolves.toEqual({ maps: [persistence.map] });
  });

  it("creates maps as top-level persisted documents", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/maps", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({ title: "保存対象", mode: "深掘り" })
    });

    expect(res.status).toBe(201);
    expect(persistence.persistenceCalls).toEqual(["createMap:subject-1:保存対象"]);
    await expect(res.json()).resolves.toMatchObject({
      map: { id: persistedMapId, title: "保存対象" }
    });
  });

  it("rejects invalid map creation payloads and resource ids before invoking persistence", async () => {
    const persistence = new RecordingPersistence();
    const createRes = await createApp(new MockAIProvider(), { persistence }).request("/v1/maps", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({ title: "" })
    });
    const readRes = await createApp(new MockAIProvider(), { persistence }).request("/v1/maps/not-a-uuid", {
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(createRes.status).toBe(400);
    expect(readRes.status).toBe(400);
    expect(persistence.persistenceCalls).toHaveLength(0);
  });

  it("returns a complete persisted map document", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request(`/v1/maps/${persistedMapId}`, {
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(res.status).toBe(200);
    expect(persistence.persistenceCalls).toEqual([`getMap:subject-1:${persistedMapId}`]);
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
    expect(persistence.persistenceCalls).toEqual([`saveMap:subject-1:${persistedMapId}:製造業営業AI`]);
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
    expect(persistence.persistenceCalls).toEqual([`saveMap:subject-1:${persistedMapId}:製造業営業AI`]);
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
    expect(persistence.persistenceCalls).toEqual([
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
    expect(persistence.persistenceCalls).toEqual([`deleteMap:subject-1:${persistedMapId}`]);
  });

  it("returns not found when deleting an inaccessible map", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request(`/v1/maps/${missingMapId}`, {
      method: "DELETE",
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(res.status).toBe(404);
    expect(persistence.persistenceCalls).toEqual([`deleteMap:subject-1:${missingMapId}`]);
    await expect(res.json()).resolves.toMatchObject({ error_code: "NOT_FOUND" });
  });

  it("applies map and account deletion policies behind explicit endpoints", async () => {
    const persistence = new RecordingPersistence();
    const app = createApp(new MockAIProvider(), { persistence });
    const mapDeleteRes = await app.request(`/v1/maps/${persistedMapId}`, {
      method: "DELETE",
      headers: { "x-ideamap-subject": "subject-1" }
    });
    const accountDeleteRes = await app.request("/v1/account:delete-data", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ideamap-subject": "subject-1" },
      body: JSON.stringify({ confirm: "delete-my-account-data" })
    });

    expect(mapDeleteRes.status).toBe(204);
    expect(accountDeleteRes.status).toBe(200);
    expect(persistence.persistenceCalls).toEqual([
      `deleteMap:subject-1:${persistedMapId}`,
      "deleteAccount:subject-1"
    ]);
  });

  it("returns markdown export for a valid map id", async () => {
    const res = await createApp().request("/v1/maps/map-1/export");

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/markdown");
    await expect(res.text()).resolves.toContain("Map: map-1");
  });

  it("returns markdown for authenticated persisted maps without recording history", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request(`/v1/maps/${persistedMapId}/export`, {
      headers: { "x-ideamap-subject": "subject-1" }
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/markdown");
    expect(persistence.persistenceCalls).toEqual([`export:subject-1:${persistedMapId}`]);
    await expect(res.text()).resolves.toContain(`Map: ${persistedMapId}`);
  });

  it("generates hypothesis and validation actions without persisting history rows", async () => {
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
    await expect(hypothesisRes.json()).resolves.toMatchObject({ hypothesis: { who: "A narrow early adopter segment" } });
    await expect(validationRes.json()).resolves.toMatchObject({ actions: [{ target: "Five likely early adopters" }] });
    expect(persistence.persistenceCalls).toEqual([]);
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
    await expect(res.json()).resolves.toEqual({ map_id: "map-1", revision: 1 });
  });

  it("answers CORS preflight for local draft imports", async () => {
    const persistence = new RecordingPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/v1/maps:import-local-draft", {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:5173",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,x-ideamap-subject"
      }
    });

    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
    expect(res.headers.get("access-control-allow-headers")).toContain("x-ideamap-subject");
    expect(persistence.calls).toHaveLength(0);
  });

  it("allows an injected desktop origin without opening CORS to other origins", async () => {
    const persistence = new RecordingPersistence();
    const app = createApp(new MockAIProvider(), {
      persistence,
      allowedOrigins: ["tauri://localhost"]
    });
    const allowed = await app.request("/v1/maps:import-local-draft", {
      method: "OPTIONS",
      headers: {
        Origin: "tauri://localhost",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,x-ideamap-subject"
      }
    });
    const rejected = await app.request("/v1/maps:import-local-draft", {
      method: "OPTIONS",
      headers: {
        Origin: "https://example.invalid",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,x-ideamap-subject"
      }
    });

    expect(allowed.headers.get("access-control-allow-origin")).toBe("tauri://localhost");
    expect(rejected.headers.get("access-control-allow-origin")).toBeNull();
    expect(persistence.calls).toHaveLength(0);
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
