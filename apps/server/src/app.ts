import { Hono, type Context } from "hono";
import { randomUUID } from "node:crypto";
import type { AIProvider } from "./aiProvider.js";
import { createAIProvider } from "./aiProvider.js";
import { createAuthResolver, type AuthResolver } from "./auth.js";
import { validateAIOutput } from "./aiValidation.js";
import { problem } from "./errors.js";
import { requestContext, rateLimit, safeAccessLog } from "./middleware.js";
import { createPrismaPersistenceService, type PersistenceService } from "./persistence/prismaPersistence.js";
import {
  CreateMapRequestSchema,
  CreateProjectRequestSchema,
  ImportLocalDraftRequestSchema,
  PersistedResourceIdSchema,
  SaveMapRequestSchema
} from "./persistenceSchemas.js";
import {
  AcceptSuggestionRequestSchema,
  DeleteAccountDataRequestSchema,
  ExportMapIdParamSchema,
  GenerateMapRequestSchema,
  HypothesisRequestSchema,
  ManualHypothesisSnapshotRequestSchema,
  ManualValidationLogRequestSchema,
  PersistedMapIdSchema,
  PurgeDeletedMapsRequestSchema,
  PurgeDeletedProjectsRequestSchema,
  SuggestionNodeIdParamSchema,
  SuggestionsRequestSchema,
  ValidationRequestSchema,
  aiV1Schemas
} from "./schemas.js";
import type { IdeaNode } from "./types.js";

type AppVariables = {
  requestId: string;
  startedAt: number;
};

type AppEnv = {
  Variables: AppVariables;
};

interface AppOptions {
  authResolver?: AuthResolver;
  persistence?: PersistenceService;
}

async function readJson(c: Context<AppEnv>): Promise<unknown | null> {
  try {
    return await c.req.json();
  } catch (_error: unknown) {
    return null;
  }
}

function invalidInput(c: Context<AppEnv>): Response {
  return problem(c, 400, "REQUEST_INVALID", "Invalid Request", "The request body did not match the API contract.");
}

function unauthorized(c: Context<AppEnv>): Response {
  return problem(c, 401, "AUTH_REQUIRED", "Authentication Required", "A stable subject is required for persistence APIs.");
}

function notFound(c: Context<AppEnv>): Response {
  return problem(c, 404, "NOT_FOUND", "Not Found", "The requested resource was not found.");
}

function conflict(c: Context<AppEnv>): Response {
  return problem(c, 409, "REVISION_CONFLICT", "Revision Conflict", "The map was updated elsewhere. Reload before saving again.");
}

function invalidAIOutput(c: Context<AppEnv>): Response {
  return problem(c, 502, "AI_OUTPUT_INVALID", "AI Output Invalid", "The AI provider returned data that failed schema validation.");
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function acceptedNode(input: {
  suggestion: { id: string; label: string; type?: Exclude<IdeaNode["type"], "root"> | undefined; initialBlocks?: unknown[] | undefined };
  map_id: string;
  parent_id?: string | null | undefined;
  position_x: number;
  position_y: number;
}): IdeaNode {
  const now = new Date().toISOString();
  return {
    id: `node-${randomUUID()}`,
    map_id: input.map_id,
    parent_id: input.parent_id ?? null,
    label: input.suggestion.label,
    type: input.suggestion.type ?? "idea",
    state: "confirmed",
    description: "",
    rich_content_json: input.suggestion.initialBlocks ? { blocks: input.suggestion.initialBlocks, assets: [], updatedAt: now } : undefined,
    position_x: input.position_x,
    position_y: input.position_y,
    collapsed: false,
    confidence: "unknown",
    evidence_level: "assumption",
    created_by: "user",
    created_at: now,
    updated_at: now
  };
}

const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "IdeaMap Backend API",
    version: "0.1.0"
  },
  paths: {
    "/v1/healthz": { get: { responses: { "200": { description: "healthy" } } } },
    "/v1/projects": { get: { responses: { "200": { description: "project list" } } }, post: { responses: { "201": { description: "created project" } } } },
    "/v1/maps": { get: { responses: { "200": { description: "map list" } } }, post: { responses: { "201": { description: "created map" } } } },
    "/v1/maps:generate": { post: { responses: { "200": { description: "generated map" } } } },
    "/v1/maps:import-local-draft": { post: { responses: { "201": { description: "imported persisted map" } } } },
    "/v1/maps/{mapId}": { get: { responses: { "200": { description: "complete map document" } } }, put: { responses: { "200": { description: "saved map document" } } }, delete: { responses: { "204": { description: "soft deleted map" } } } },
    "/v1/nodes/{nodeId}/suggestions": { post: { responses: { "200": { description: "suggestions" } } } },
    "/v1/suggestions:accept": { post: { responses: { "200": { description: "confirmed node" } } } },
    "/v1/hypothesis:generate": { post: { responses: { "200": { description: "hypothesis" } } } },
    "/v1/validation:generate": { post: { responses: { "200": { description: "validation actions" } } } },
    "/v1/maps/{mapId}/export": { get: { responses: { "200": { description: "markdown export" } } } },
    "/v1/maps/{mapId}/exports": { get: { responses: { "200": { description: "export history" } } } },
    "/v1/maps/{mapId}/hypothesis-snapshots": { get: { responses: { "200": { description: "hypothesis snapshot history" } } }, post: { responses: { "201": { description: "created hypothesis snapshot" } } } },
    "/v1/maps/{mapId}/validation-logs": { get: { responses: { "200": { description: "validation log history" } } }, post: { responses: { "201": { description: "created validation log" } } } },
    "/v1/maps/{mapId}/restore": { post: { responses: { "204": { description: "restored map" } } } },
    "/v1/maps:purge-deleted": { post: { responses: { "200": { description: "purged soft-deleted maps" } } } },
    "/v1/projects/{projectId}": { delete: { responses: { "204": { description: "soft deleted project" } } } },
    "/v1/projects/{projectId}/restore": { post: { responses: { "204": { description: "restored project" } } } },
    "/v1/projects:purge-deleted": { post: { responses: { "200": { description: "purged soft-deleted projects" } } } },
    "/v1/account:delete-data": { post: { responses: { "200": { description: "hard deleted account product data" } } } },
    "/openapi.json": { get: { responses: { "200": { description: "OpenAPI document" } } } }
  },
  components: {
    schemas: {
      aiV1Map: aiV1Schemas.map,
      aiV1Suggestions: aiV1Schemas.suggestions,
      aiV1Hypothesis: aiV1Schemas.hypothesis,
      aiV1Validation: aiV1Schemas.validation
    }
  }
};

export function createApp(provider: AIProvider = createAIProvider(), options: AppOptions = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  const aiRouteLimit = rateLimit();
  const authResolver = options.authResolver ?? createAuthResolver();
  let persistence = options.persistence;

  function getPersistence(): PersistenceService {
    persistence ??= createPrismaPersistenceService();
    return persistence;
  }

  app.use("*", requestContext);
  app.use("*", safeAccessLog);

  app.get("/v1/healthz", (c) =>
    c.json({
      status: "ok",
      schema_version: "ai.v1"
    })
  );

  app.get("/openapi.json", (c) => c.json(openApiDocument));

  app.get("/v1/projects", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    return c.json({ projects: await getPersistence().listProjects(principal.externalSubjectId) });
  });

  app.post("/v1/projects", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const body = await readJson(c);
    const parsed = CreateProjectRequestSchema.safeParse(body);
    if (!parsed.success) {
      return invalidInput(c);
    }
    const project = await getPersistence().createProject(principal.externalSubjectId, parsed.data);
    return c.json({ project }, 201);
  });

  app.delete("/v1/projects/:projectId", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const parsedProjectId = PersistedResourceIdSchema.safeParse(c.req.param("projectId"));
    if (!parsedProjectId.success) {
      return invalidInput(c);
    }
    const deleted = await getPersistence().deleteProject(principal.externalSubjectId, parsedProjectId.data);
    if (!deleted) {
      return notFound(c);
    }
    return c.body(null, 204);
  });

  app.post("/v1/projects/:projectId/restore", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const parsedProjectId = PersistedResourceIdSchema.safeParse(c.req.param("projectId"));
    if (!parsedProjectId.success) {
      return invalidInput(c);
    }
    const restored = await getPersistence().restoreProject(principal.externalSubjectId, parsedProjectId.data);
    if (!restored) {
      return notFound(c);
    }
    return c.body(null, 204);
  });

  app.post("/v1/projects:purge-deleted", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const body = await readJson(c);
    const parsed = PurgeDeletedProjectsRequestSchema.safeParse(body);
    if (!parsed.success) {
      return invalidInput(c);
    }
    return c.json(await getPersistence().purgeDeletedProjects(principal.externalSubjectId, parsed.data));
  });

  app.post("/v1/account:delete-data", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const body = await readJson(c);
    const parsed = DeleteAccountDataRequestSchema.safeParse(body);
    if (!parsed.success) {
      return invalidInput(c);
    }
    return c.json(await getPersistence().deleteAccountData(principal.externalSubjectId, parsed.data));
  });

  app.get("/v1/maps", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const projectId = c.req.query("project_id")?.trim();
    const deleted = c.req.query("deleted")?.trim();
    const scope = deleted === "only" ? "deleted" : deleted === "all" ? "all" : "active";
    return c.json({ maps: await getPersistence().listMaps(principal.externalSubjectId, projectId || undefined, scope) });
  });

  app.post("/v1/maps", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const body = await readJson(c);
    const parsed = CreateMapRequestSchema.safeParse(body);
    if (!parsed.success) {
      return invalidInput(c);
    }
    const map = await getPersistence().createMap(principal.externalSubjectId, parsed.data);
    if (!map) {
      return notFound(c);
    }
    return c.json({ map }, 201);
  });

  app.post("/v1/maps:generate", aiRouteLimit, async (c) => {
    const body = await readJson(c);
    const parsed = GenerateMapRequestSchema.safeParse(body);
    if (!parsed.success) {
      return invalidInput(c);
    }
    const output = await provider.generateMap(parsed.data);
    const validated = validateAIOutput("map", output);
    if (!validated.ok) {
      return invalidAIOutput(c);
    }
    return c.json(validated.value);
  });

  app.post("/v1/nodes/:nodeId/suggestions", aiRouteLimit, async (c) => {
    const parsedNodeId = SuggestionNodeIdParamSchema.safeParse(c.req.param("nodeId"));
    if (!parsedNodeId.success) {
      return invalidInput(c);
    }
    const body = await readJson(c);
    const parsed = SuggestionsRequestSchema.safeParse(body);
    if (!parsed.success) {
      return invalidInput(c);
    }
    const output = await provider.generateSuggestions({ ...parsed.data, nodeId: parsedNodeId.data });
    const validated = validateAIOutput("suggestions", output);
    if (!validated.ok) {
      return invalidAIOutput(c);
    }
    return c.json(validated.value);
  });

  app.post("/v1/suggestions:accept", async (c) => {
    const body = await readJson(c);
    const parsed = AcceptSuggestionRequestSchema.safeParse(body);
    if (!parsed.success) {
      return invalidInput(c);
    }
    const principal = await authResolver(c);
    if (principal && isUuid(parsed.data.map_id)) {
      const node = await getPersistence().acceptSuggestion(principal.externalSubjectId, parsed.data);
      if (!node) {
        return notFound(c);
      }
      return c.json({ node });
    }
    return c.json({
      node: acceptedNode(parsed.data)
    });
  });

  app.post("/v1/maps:import-local-draft", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }

    const body = await readJson(c);
    const parsed = ImportLocalDraftRequestSchema.safeParse(body);
    if (!parsed.success) {
      return invalidInput(c);
    }

    const result = await getPersistence().importLocalDraft(principal.externalSubjectId, parsed.data);
    return c.json(result, 201);
  });

  app.get("/v1/maps/:mapId", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const parsedMapId = PersistedResourceIdSchema.safeParse(c.req.param("mapId"));
    if (!parsedMapId.success) {
      return invalidInput(c);
    }
    const map = await getPersistence().getMap(principal.externalSubjectId, parsedMapId.data);
    if (!map) {
      return notFound(c);
    }
    return c.json(map);
  });

  app.put("/v1/maps/:mapId", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const parsedMapId = PersistedResourceIdSchema.safeParse(c.req.param("mapId"));
    if (!parsedMapId.success) {
      return invalidInput(c);
    }
    const body = await readJson(c);
    const parsed = SaveMapRequestSchema.safeParse(body);
    if (!parsed.success) {
      return invalidInput(c);
    }
    const result = await getPersistence().saveMap(principal.externalSubjectId, parsedMapId.data, parsed.data);
    if (result.status === "not_found") {
      return notFound(c);
    }
    if (result.status === "conflict") {
      return conflict(c);
    }
    return c.json(result.document);
  });

  app.delete("/v1/maps/:mapId", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const parsedMapId = PersistedResourceIdSchema.safeParse(c.req.param("mapId"));
    if (!parsedMapId.success) {
      return invalidInput(c);
    }
    const deleted = await getPersistence().deleteMap(principal.externalSubjectId, parsedMapId.data);
    if (!deleted) {
      return notFound(c);
    }
    return c.body(null, 204);
  });

  app.post("/v1/maps/:mapId/restore", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const parsedMapId = PersistedMapIdSchema.safeParse(c.req.param("mapId"));
    if (!parsedMapId.success) {
      return invalidInput(c);
    }
    const restored = await getPersistence().restoreMap(principal.externalSubjectId, parsedMapId.data);
    if (!restored) {
      return notFound(c);
    }
    return c.body(null, 204);
  });

  app.post("/v1/maps:purge-deleted", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const body = await readJson(c);
    const parsed = PurgeDeletedMapsRequestSchema.safeParse(body);
    if (!parsed.success) {
      return invalidInput(c);
    }
    return c.json(await getPersistence().purgeDeletedMaps(principal.externalSubjectId, parsed.data));
  });

  app.post("/v1/maps/:mapId/hypothesis-snapshots", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const parsedMapId = PersistedMapIdSchema.safeParse(c.req.param("mapId"));
    if (!parsedMapId.success) {
      return invalidInput(c);
    }
    const body = await readJson(c);
    const parsed = ManualHypothesisSnapshotRequestSchema.safeParse(body);
    if (!parsed.success) {
      return invalidInput(c);
    }
    const saved = await getPersistence().createManualHypothesisSnapshot(principal.externalSubjectId, parsedMapId.data, parsed.data);
    if (!saved) {
      return notFound(c);
    }
    return c.body(null, 201);
  });

  app.get("/v1/maps/:mapId/hypothesis-snapshots", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const parsedMapId = PersistedMapIdSchema.safeParse(c.req.param("mapId"));
    if (!parsedMapId.success) {
      return invalidInput(c);
    }
    const snapshots = await getPersistence().listHypothesisSnapshots(principal.externalSubjectId, parsedMapId.data);
    if (!snapshots) {
      return notFound(c);
    }
    return c.json({ snapshots });
  });

  app.post("/v1/maps/:mapId/validation-logs", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const parsedMapId = PersistedMapIdSchema.safeParse(c.req.param("mapId"));
    if (!parsedMapId.success) {
      return invalidInput(c);
    }
    const body = await readJson(c);
    const parsed = ManualValidationLogRequestSchema.safeParse(body);
    if (!parsed.success) {
      return invalidInput(c);
    }
    const saved = await getPersistence().createManualValidationLog(principal.externalSubjectId, parsedMapId.data, parsed.data);
    if (!saved) {
      return notFound(c);
    }
    return c.body(null, 201);
  });

  app.get("/v1/maps/:mapId/validation-logs", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const parsedMapId = PersistedMapIdSchema.safeParse(c.req.param("mapId"));
    if (!parsedMapId.success) {
      return invalidInput(c);
    }
    const logs = await getPersistence().listValidationLogs(principal.externalSubjectId, parsedMapId.data);
    if (!logs) {
      return notFound(c);
    }
    return c.json({ logs });
  });

  app.post("/v1/hypothesis:generate", aiRouteLimit, async (c) => {
    const body = await readJson(c);
    const parsed = HypothesisRequestSchema.safeParse(body);
    if (!parsed.success) {
      return invalidInput(c);
    }
    const output = await provider.generateHypothesis(parsed.data);
    const validated = validateAIOutput("hypothesis", output);
    if (!validated.ok) {
      return invalidAIOutput(c);
    }
    const principal = await authResolver(c);
    if (principal && parsed.data.map_id) {
      const saved = await getPersistence().createHypothesisSnapshot(principal.externalSubjectId, parsed.data, validated.value);
      if (!saved) {
        return notFound(c);
      }
    }
    return c.json(validated.value);
  });

  app.post("/v1/validation:generate", aiRouteLimit, async (c) => {
    const body = await readJson(c);
    const parsed = ValidationRequestSchema.safeParse(body);
    if (!parsed.success) {
      return invalidInput(c);
    }
    const output = await provider.generateValidation(parsed.data);
    const validated = validateAIOutput("validation", output);
    if (!validated.ok) {
      return invalidAIOutput(c);
    }
    const principal = await authResolver(c);
    if (principal && parsed.data.map_id) {
      const saved = await getPersistence().createValidationLogs(principal.externalSubjectId, parsed.data, validated.value);
      if (!saved) {
        return notFound(c);
      }
    }
    return c.json(validated.value);
  });

  app.get("/v1/maps/:mapId/export", async (c) => {
    const parsedMapId = ExportMapIdParamSchema.safeParse(c.req.param("mapId"));
    if (!parsedMapId.success) {
      return invalidInput(c);
    }
    const principal = await authResolver(c);
    if (principal && isUuid(parsedMapId.data)) {
      const markdown = await getPersistence().exportMarkdown(principal.externalSubjectId, parsedMapId.data);
      if (!markdown) {
        return notFound(c);
      }
      c.header("Content-Type", "text/markdown; charset=utf-8");
      return c.body(markdown);
    }
    c.header("Content-Type", "text/markdown; charset=utf-8");
    return c.body(
      [
        "# Business Hypothesis",
        "",
        `Map: ${parsedMapId.data}`,
        "",
        "## Summary",
        "Export generation is available as an API contract endpoint.",
        "",
        "## Next Actions",
        "- Generate or accept map nodes before producing a full report."
      ].join("\n")
    );
  });

  app.get("/v1/maps/:mapId/exports", async (c) => {
    const principal = await authResolver(c);
    if (!principal) {
      return unauthorized(c);
    }
    const parsedMapId = PersistedMapIdSchema.safeParse(c.req.param("mapId"));
    if (!parsedMapId.success) {
      return invalidInput(c);
    }
    const exports = await getPersistence().listExports(principal.externalSubjectId, parsedMapId.data);
    if (!exports) {
      return notFound(c);
    }
    return c.json({ exports });
  });

  app.notFound((c) => problem(c, 404, "NOT_FOUND", "Not Found", "The requested endpoint was not found."));

  app.onError((_error, c) =>
    problem(c, 500, "INTERNAL_ERROR", "Internal Server Error", "The request could not be completed.")
  );

  return app;
}
