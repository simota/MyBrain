import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Context } from "hono";
import { publishMapChange } from "./mapEvents.js";
import type { PersistenceService, PersistedMapDocument } from "./persistence/prismaPersistence.js";
import type { LocalIdeaMapDraft } from "./persistenceSchemas.js";

type McpJsonValue = string | number | boolean | null | McpJsonValue[] | { [key: string]: McpJsonValue };

export interface McpServerOptions {
  enabled?: boolean;
  token?: string;
  scopes?: string[];
  subject?: string;
}

interface McpRuntime {
  token: string;
  scopes: Set<string>;
  subject: string;
}

const MCP_SUBJECT = "mcp|local";
const DEFAULT_SCOPES = ["maps:read", "maps:write", "nodes:write", "comments:write", "export:read", "schema:read"];
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";
const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", DEFAULT_PROTOCOL_VERSION, "2024-11-05"];
const REQUEST_LIMIT = 100_000;
const MAX_NODES_PER_WRITE = 30;
const MAX_EDGES_PER_WRITE = 60;
const MAX_COMMENTS_PER_WRITE = 30;
const DEFAULT_PROMPT_ACTION = "customer_profile";

const modeValues = ["発散", "深掘り", "評価", "実験", "検証"] as const;
const nodeTypeValues = ["root", "idea", "customer", "problem", "solution", "revenue", "competitor", "risk", "mvp", "learning"] as const;
const confidenceValues = ["unknown", "low", "medium", "high"] as const;
const evidenceLevelValues = ["none", "assumption", "interview", "landing_page", "paid_commitment"] as const;

const IdSchema = z.string().trim().min(1).max(120);
const PersistedMapIdSchema = z.string().trim().uuid();
const MarkdownSchema = z.string().max(20_000).refine((value) => !/<\s*(script|iframe|embed|object)\b/i.test(value) && !/\son[a-z]+\s*=/i.test(value) && !/javascript:/i.test(value), {
  message: "Unsafe HTML is not allowed in markdown content."
});

const NodeInputSchema = z
  .object({
    id: IdSchema.optional(),
    parentId: IdSchema.optional(),
    label: z.string().trim().min(1).max(120),
    type: z.enum(nodeTypeValues).optional(),
    description: z.string().max(1000).optional(),
    markdownBody: MarkdownSchema.optional(),
    confidence: z.enum(confidenceValues).optional(),
    evidenceLevel: z.enum(evidenceLevelValues).optional()
  })
  .strict();

const EdgeInputSchema = z
  .object({
    id: IdSchema.optional(),
    sourceNodeId: IdSchema,
    targetNodeId: IdSchema
  })
  .strict();

const CommentInputSchema = z
  .object({
    id: IdSchema.optional(),
    nodeId: IdSchema,
    body: z.string().trim().min(1).max(4000),
    commenterLabel: z.string().trim().min(1).max(120).optional(),
    scope: z.string().trim().min(1).max(80).optional()
  })
  .strict();

const ToolCallSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    arguments: z.union([z.record(z.string(), z.unknown()), z.null()]).optional(),
    _meta: z.unknown().optional()
  })
  .strict();

const JsonRpcRequestSchema = z
  .object({
    jsonrpc: z.literal("2.0").optional(),
    id: z.union([z.string(), z.number(), z.null()]).optional(),
    method: z.string().trim().min(1).max(80),
    params: z.unknown().optional(),
    _meta: z.unknown().optional()
  })
  .strict();

const ListMapsArgsSchema = z.object({}).strict();
const GetMapArgsSchema = z.object({ mapId: PersistedMapIdSchema }).strict();
const CreateMapArgsSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    mode: z.enum(modeValues).optional(),
    root: z.object({ label: z.string().trim().min(1).max(120), markdownBody: MarkdownSchema.optional() }).strict().optional(),
    nodes: z.array(NodeInputSchema).max(MAX_NODES_PER_WRITE).optional(),
    edges: z.array(EdgeInputSchema).max(MAX_EDGES_PER_WRITE).optional(),
    comments: z.array(CommentInputSchema).max(MAX_COMMENTS_PER_WRITE).optional(),
    selectedNodeId: IdSchema.optional(),
    selectedPromptActionId: IdSchema.optional()
  })
  .strict();
const AddNodesArgsSchema = z
  .object({
    mapId: PersistedMapIdSchema,
    expectedRevision: z.number().int().positive(),
    nodes: z.array(NodeInputSchema).min(1).max(MAX_NODES_PER_WRITE),
    edges: z.array(EdgeInputSchema).max(MAX_EDGES_PER_WRITE).optional()
  })
  .strict();
const UpsertMarkdownArgsSchema = z
  .object({
    mapId: PersistedMapIdSchema,
    nodeId: IdSchema,
    expectedRevision: z.number().int().positive(),
    markdownBody: MarkdownSchema
  })
  .strict();
const AddCommentArgsSchema = z
  .object({
    mapId: PersistedMapIdSchema,
    nodeId: IdSchema,
    expectedRevision: z.number().int().positive(),
    body: z.string().trim().min(1).max(4000),
    commenterLabel: z.string().trim().min(1).max(120).optional(),
    scope: z.string().trim().min(1).max(80).optional()
  })
  .strict();

const toolInputSchemas = {
  list_maps: jsonSchema(ListMapsArgsSchema),
  get_map: jsonSchema(GetMapArgsSchema),
  get_current_map_context: jsonSchema(ListMapsArgsSchema),
  export_map_markdown: jsonSchema(GetMapArgsSchema),
  get_usage_guide: jsonSchema(ListMapsArgsSchema),
  get_schema_catalog: jsonSchema(ListMapsArgsSchema),
  create_map_from_ai_session: jsonSchema(CreateMapArgsSchema),
  add_nodes_from_ai_session: jsonSchema(AddNodesArgsSchema),
  upsert_node_markdown: jsonSchema(UpsertMarkdownArgsSchema),
  add_node_comment: jsonSchema(AddCommentArgsSchema)
};

const tools = [
  tool("list_maps", "List persisted map summaries.", "maps:read", toolInputSchemas.list_maps),
  tool("get_map", "Get one persisted map document.", "maps:read", toolInputSchemas.get_map),
  tool("get_current_map_context", "Get current desktop map context when available.", "maps:read", toolInputSchemas.get_current_map_context),
  tool("export_map_markdown", "Export one map as Markdown.", "export:read", toolInputSchemas.export_map_markdown),
  tool("get_usage_guide", "Get LLM-facing usage guidance for this MyBrain MCP server.", "schema:read", toolInputSchemas.get_usage_guide),
  tool("get_schema_catalog", "Get MCP tool schema metadata.", "schema:read", toolInputSchemas.get_schema_catalog),
  tool("create_map_from_ai_session", "Create a map from structured AI wall-chat output.", "maps:write", toolInputSchemas.create_map_from_ai_session),
  tool("add_nodes_from_ai_session", "Add AI-created nodes and edges to an existing map.", "nodes:write", toolInputSchemas.add_nodes_from_ai_session),
  tool("upsert_node_markdown", "Create or update one node Markdown body.", "nodes:write", toolInputSchemas.upsert_node_markdown),
  tool("add_node_comment", "Add one AI-created node comment.", "comments:write", toolInputSchemas.add_node_comment)
] as const;

export function resolveMcpServerOptions(env: NodeJS.ProcessEnv = process.env): McpServerOptions {
  const enabled = (env["MYBRAIN_MCP_ENABLED"] ?? env["IDEAMAP_MCP_ENABLED"]) === "true";
  const token = (env["MYBRAIN_MCP_TOKEN"] ?? env["IDEAMAP_MCP_TOKEN"])?.trim();
  const subject = (env["MYBRAIN_MCP_SUBJECT"] ?? env["IDEAMAP_MCP_SUBJECT"])?.trim();
  return {
    enabled,
    ...(token ? { token } : {}),
    ...(subject ? { subject } : {})
  };
}

export function createMcpRuntime(options: McpServerOptions = {}): McpRuntime | null {
  if (!options.enabled) return null;
  return {
    token: options.token?.trim() || randomBytes(32).toString("base64url"),
    scopes: new Set(options.scopes?.length ? options.scopes : DEFAULT_SCOPES),
    subject: options.subject?.trim() || MCP_SUBJECT
  };
}

export function createMcpHandler(persistence: PersistenceService, runtime: McpRuntime) {
  return async (c: Context): Promise<Response> => {
    if (!authorized(c.req.header("authorization"), runtime.token)) {
      return c.json(jsonError(null, -32001, "MCP_AUTH_REQUIRED"), 401);
    }

    const bodyText = await c.req.text();
    if (Buffer.byteLength(bodyText, "utf8") > REQUEST_LIMIT) {
      return c.json(jsonError(null, -32002, "MCP_PAYLOAD_TOO_LARGE"), 413);
    }

    const body = parseJson(bodyText);
    const parsed = JsonRpcRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(jsonError(null, -32600, "MCP_SCHEMA_INVALID"), 400);
    }

    const request = parsed.data;
    try {
      if (request.method === "initialize") {
        return c.json(jsonResult(request.id, initializeResult(request.params)));
      }
      if (request.method === "notifications/initialized") {
        return new Response(null, { status: 202 });
      }
      if (request.method === "ping") {
        return c.json(jsonResult(request.id, {}));
      }
      if (request.method === "tools/list") {
        return c.json(jsonResult(request.id, { tools: tools.map(({ scope: _scope, ...item }) => item) }));
      }
      if (request.method === "tools/call") {
        const call = ToolCallSchema.parse(request.params);
        const result = await callTool(persistence, runtime, call.name, toolArguments(call.arguments));
        return c.json(jsonResult(request.id, toolCallResult(result)));
      }
      return c.json(jsonError(request.id, -32601, "MCP_TOOL_NOT_FOUND"), 404);
    } catch (error: unknown) {
      if (error instanceof McpError) {
        return jsonErrorResponse(request.id, error.code, error.message, error.status);
      }
      if (error instanceof z.ZodError) {
        return c.json(jsonError(request.id, -32602, "MCP_SCHEMA_INVALID"), 400);
      }
      return c.json(jsonError(request.id, -32603, "MCP_INTERNAL_ERROR"), 500);
    }
  };
}

async function callTool(persistence: PersistenceService, runtime: McpRuntime, name: string, args: Record<string, unknown>): Promise<McpJsonValue> {
  const definition = tools.find((item) => item.name === name);
  if (!definition) throw new McpError(404, -32601, "MCP_TOOL_NOT_FOUND");
  requireScope(runtime, definition.scope);

  if (name === "list_maps") {
    ListMapsArgsSchema.parse(args);
    const maps = await persistence.listMaps(runtime.subject);
    return { maps: maps.map((map) => ({ id: map.id, title: map.title, mode: map.mode, revision: map.revision, updatedAt: map.updated_at })) };
  }
  if (name === "get_map") {
    const parsed = GetMapArgsSchema.parse(args);
    const document = await loadMapOrThrow(persistence, runtime, parsed.mapId);
    return sanitizeJson(document);
  }
  if (name === "get_current_map_context") {
    ListMapsArgsSchema.parse(args);
    return { status: "unavailable", reason: "Desktop current map context is not connected to the MCP layer yet." };
  }
  if (name === "export_map_markdown") {
    const parsed = GetMapArgsSchema.parse(args);
    const markdown = await persistence.exportMarkdown(runtime.subject, parsed.mapId);
    if (markdown === null) throw new McpError(404, -32004, "MCP_RESOURCE_NOT_FOUND");
    return { mapId: parsed.mapId, markdown };
  }
  if (name === "get_usage_guide") {
    ListMapsArgsSchema.parse(args);
    return usageGuide();
  }
  if (name === "get_schema_catalog") {
    ListMapsArgsSchema.parse(args);
    return {
      version: "mybrain.mcp.v1",
      inputConventions: [
        "Tool arguments use camelCase field names.",
        "Do not send persisted DB/API read fields such as local_id, parent_id, source_node_id, or target_node_id as write arguments.",
        "For new nodes, set nodes[].id to a stable local id and nodes[].parentId to another new node id or root.",
        "For new edges, use edges[].sourceNodeId and edges[].targetNodeId."
      ],
      tools: tools.map((item) => ({
        name: item.name,
        description: item.description,
        requiredScope: item.scope,
        inputSchema: item.inputSchema
      })),
      limits: {
        mapsPerWriteCall: 1,
        nodesPerWriteCall: MAX_NODES_PER_WRITE,
        edgesPerWriteCall: MAX_EDGES_PER_WRITE,
        commentsPerWriteCall: MAX_COMMENTS_PER_WRITE,
        markdownBytesPerNode: 20_000,
        commentBytes: 4_000,
        parsedRequestBodyBytes: REQUEST_LIMIT
      }
    };
  }
  if (name === "create_map_from_ai_session") {
    const parsed = CreateMapArgsSchema.parse(args);
    const draft = createDraft(parsed);
    const result = await persistence.importLocalDraft(runtime.subject, { draft, import_id: `mcp-${randomUUID()}` });
    publishMapChange({ reason: "mcp:create_map_from_ai_session", map_id: result.map_id, revision: result.revision });
    return { map_id: result.map_id, revision: result.revision, node_count: draft.nodes.length, edge_count: draft.connections.length };
  }
  if (name === "add_nodes_from_ai_session") {
    const parsed = AddNodesArgsSchema.parse(args);
    const document = await loadMapOrThrow(persistence, runtime, parsed.mapId);
    const draft = documentToDraft(document);
    const idMap = appendNodesAndEdges(draft, parsed.nodes, parsed.edges ?? []);
    const saved = await persistence.saveMap(runtime.subject, parsed.mapId, { draft, expected_revision: parsed.expectedRevision });
    const result = saveResult(saved, { node_ids: [...idMap.values()] });
    publishSavedMapChange(saved, "mcp:add_nodes_from_ai_session");
    return result;
  }
  if (name === "upsert_node_markdown") {
    const parsed = UpsertMarkdownArgsSchema.parse(args);
    const document = await loadMapOrThrow(persistence, runtime, parsed.mapId);
    const draft = documentToDraft(document);
    const node = findDraftNode(draft, document, parsed.nodeId);
    node.markdownContent = { body: parsed.markdownBody, updatedAt: new Date().toISOString() };
    const saved = await persistence.saveMap(runtime.subject, parsed.mapId, { draft, expected_revision: parsed.expectedRevision });
    const result = saveResult(saved, { node_id: node.id });
    publishSavedMapChange(saved, "mcp:upsert_node_markdown");
    return result;
  }
  if (name === "add_node_comment") {
    const parsed = AddCommentArgsSchema.parse(args);
    const document = await loadMapOrThrow(persistence, runtime, parsed.mapId);
    const draft = documentToDraft(document);
    const node = findDraftNode(draft, document, parsed.nodeId);
    const commentId = `mcp-comment-${randomUUID()}`;
    draft.nodeComments.push({
      id: commentId,
      nodeId: node.id,
      body: parsed.body,
      commenterLabel: parsed.commenterLabel ?? "MCP AI",
      createdAtLabel: new Date().toISOString(),
      scope: parsed.scope ?? "mcp",
      createdBy: "ai"
    });
    const saved = await persistence.saveMap(runtime.subject, parsed.mapId, { draft, expected_revision: parsed.expectedRevision });
    const result = saveResult(saved, { comment_id: commentId });
    publishSavedMapChange(saved, "mcp:add_node_comment");
    return result;
  }

  throw new McpError(404, -32601, "MCP_TOOL_NOT_FOUND");
}

function tool(name: string, description: string, scope: string, inputSchema: McpJsonValue) {
  return {
    name,
    description,
    scope,
    inputSchema
  };
}

function toolArguments(value: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!value) return {};
  const { _meta: _meta, ...args } = value;
  return args;
}

function toolCallResult(result: McpJsonValue): McpJsonValue {
  return {
    content: [{
      type: "text",
      text: JSON.stringify(result, null, 2)
    }],
    structuredContent: result
  };
}

function jsonSchema(schema: z.ZodType): McpJsonValue {
  return sanitizeJson(z.toJSONSchema(schema));
}

function usageGuide(): McpJsonValue {
  return {
    version: "mybrain.mcp.usage.v1",
    serverName: "mybrain",
    transport: "HTTP Streamable-compatible JSON-RPC over POST /mcp",
    endpoint: {
      path: "/mcp",
      desktopDefaultUrl: "http://127.0.0.1:48787/mcp",
      auth: "Authorization: Bearer <MYBRAIN_MCP_TOKEN>"
    },
    startup: {
      desktop: "MyBrain desktop starts the local API and enables MCP by default.",
      serverDev: "Set MYBRAIN_MCP_ENABLED=true and MYBRAIN_MCP_TOKEN before starting apps/server.",
      packagedMac: "Set launchctl setenv MYBRAIN_MCP_TOKEN <token> before launching through Finder or open when using a fixed external token."
    },
    recommendedFirstCalls: [
      { method: "tools/list", purpose: "Discover available tools." },
      { tool: "get_usage_guide", purpose: "Read operating rules and workflows." },
      { tool: "get_schema_catalog", purpose: "Read tool names, scopes, input schemas, field conventions, and limits." },
      { tool: "list_maps", purpose: "Find persisted maps before reading or writing." }
    ],
    inputConventions: [
      "Use camelCase for all write arguments, matching tools/list inputSchema and get_schema_catalog.",
      "Do not copy persisted read-model field names into write calls: local_id -> id, parent_id -> parentId, source_node_id -> sourceNodeId, target_node_id -> targetNodeId.",
      "create_map_from_ai_session requires title. Optional nodes use id, parentId, label, type, description, markdownBody, confidence, and evidenceLevel.",
      "If an edge or comment references a node created in the same call, reference that node's nodes[].id."
    ],
    operatingRules: [
      "Call list_maps before modifying an existing map unless the user already provided a map id and current revision.",
      "Call get_map before any existing-map write so you can use the latest revision and valid node ids.",
      "Use expectedRevision from the most recent get_map result for existing-map writes.",
      "Prefer additive writes: create nodes, add comments, or append focused Markdown sections.",
      "Keep each write small and split large AI session summaries into multiple calls.",
      "If a write returns result.status = conflict, call get_map again and ask the user before retrying with merged content.",
      "Do not use MCP for deletion, filesystem, clipboard, account deletion, external sends, or public network exposure."
    ],
    workflows: [
      {
        name: "Create a new map from an AI session",
        calls: ["create_map_from_ai_session"],
        notes: "Use structured nodes, edges, and comments. Stable local ids help connect nodes in the same call."
      },
      {
        name: "Add ideas to an existing map",
        calls: ["list_maps", "get_map", "add_nodes_from_ai_session"],
        notes: "Pass expectedRevision from get_map and use existing node ids for parents or edges."
      },
      {
        name: "Update one node Markdown body",
        calls: ["get_map", "upsert_node_markdown"],
        notes: "Preserve user content unless the user explicitly asked for replacement."
      },
      {
        name: "Add an AI comment",
        calls: ["get_map", "add_node_comment"],
        notes: "Use comments for critique, uncertainty, follow-up questions, and wall-chat observations."
      },
      {
        name: "Export context",
        calls: ["list_maps", "export_map_markdown"],
        notes: "This returns Markdown only; it does not write files."
      }
    ],
    safety: {
      localOnly: true,
      destructiveToolsExposed: false,
      logsIncludePayloads: false,
      currentMapContext: "get_current_map_context currently returns unavailable until the desktop bridge is wired."
    }
  };
}

function initializeResult(params: unknown): McpJsonValue {
  const requestedVersion = requestedProtocolVersion(params);
  return {
    protocolVersion: requestedVersion && SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
      ? requestedVersion
      : DEFAULT_PROTOCOL_VERSION,
    capabilities: {
      tools: {}
    },
    serverInfo: {
      name: "mybrain",
      title: "MyBrain",
      version: "0.1.0"
    }
  };
}

function requestedProtocolVersion(params: unknown): string | null {
  if (!params || typeof params !== "object") return null;
  const value = (params as { protocolVersion?: unknown }).protocolVersion;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch (_error: unknown) {
    return null;
  }
}

function authorized(header: string | undefined, token: string): boolean {
  const [scheme, value, extra] = header?.trim().split(/\s+/) ?? [];
  if (extra || scheme?.toLowerCase() !== "bearer" || !value) return false;
  const left = Buffer.from(value);
  const right = Buffer.from(token);
  return left.length === right.length && timingSafeEqual(left, right);
}

function requireScope(runtime: McpRuntime, scope: string) {
  if (!runtime.scopes.has(scope)) throw new McpError(403, -32003, "MCP_CAPABILITY_DENIED");
}

async function loadMapOrThrow(persistence: PersistenceService, runtime: McpRuntime, mapId: string): Promise<PersistedMapDocument> {
  const document = await persistence.getMap(runtime.subject, mapId);
  if (!document) throw new McpError(404, -32004, "MCP_RESOURCE_NOT_FOUND");
  return document;
}

function createDraft(input: z.infer<typeof CreateMapArgsSchema>): LocalIdeaMapDraft {
  const rootId = "root";
  const rootLabel = input.root?.label ?? input.title;
  const draft: LocalIdeaMapDraft = {
    version: 1,
    hasStarted: true,
    theme: input.title,
    mode: input.mode ?? "発散",
    nodes: [{
      id: rootId,
      label: rootLabel,
      type: "root",
      state: "confirmed",
      description: "",
      position: { left: "50%", top: "10%" },
      createdBy: "ai",
      ...(input.root?.markdownBody ? { markdownContent: { body: input.root.markdownBody, updatedAt: new Date().toISOString() } } : {})
    }],
    connections: [],
    nodeComments: [],
    selectedNodeId: input.selectedNodeId ?? rootId,
    selectedPromptActionId: input.selectedPromptActionId ?? DEFAULT_PROMPT_ACTION
  };
  appendNodesAndEdges(draft, input.nodes ?? [], input.edges ?? []);
  if (!draft.nodes.some((node) => node.id === draft.selectedNodeId)) draft.selectedNodeId = rootId;
  appendComments(draft, input.comments ?? []);
  return draft;
}

function appendNodesAndEdges(draft: LocalIdeaMapDraft, nodes: z.infer<typeof NodeInputSchema>[], edges: z.infer<typeof EdgeInputSchema>[]): Map<string, string> {
  const idMap = new Map<string, string>();
  for (const [index, input] of nodes.entries()) {
    const requestedId = input.id ?? `mcp-node-${randomUUID()}`;
    const id = uniqueDraftId(draft, requestedId);
    idMap.set(requestedId, id);
    const parentId = input.parentId ? resolveDraftNodeId(draft, idMap, input.parentId) : draft.nodes[0]?.id;
    draft.nodes.push({
      id,
      label: input.label,
      type: input.type ?? "idea",
      state: "confirmed",
      description: input.description ?? "",
      position: { left: 20 + (index % 5) * 15, top: 30 + Math.floor(index / 5) * 15 },
      ...(parentId ? { parentId } : {}),
      createdBy: "ai",
      confidence: input.confidence ?? "unknown",
      evidenceLevel: input.evidenceLevel ?? "assumption",
      ...(input.markdownBody ? { markdownContent: { body: input.markdownBody, updatedAt: new Date().toISOString() } } : {})
    });
  }
  for (const input of edges) {
    const sourceNodeId = resolveDraftNodeId(draft, idMap, input.sourceNodeId);
    const targetNodeId = resolveDraftNodeId(draft, idMap, input.targetNodeId);
    draft.connections.push({
      id: uniqueConnectionId(draft, input.id ?? `mcp-edge-${randomUUID()}`),
      sourceNodeId,
      targetNodeId,
      kind: "custom"
    });
  }
  return idMap;
}

function appendComments(draft: LocalIdeaMapDraft, comments: z.infer<typeof CommentInputSchema>[]) {
  for (const input of comments) {
    const nodeId = resolveDraftNodeId(draft, new Map(), input.nodeId);
    draft.nodeComments.push({
      id: uniqueCommentId(draft, input.id ?? `mcp-comment-${randomUUID()}`),
      nodeId,
      body: input.body,
      commenterLabel: input.commenterLabel ?? "MCP AI",
      createdAtLabel: new Date().toISOString(),
      scope: input.scope ?? "mcp",
      createdBy: "ai"
    });
  }
}

function documentToDraft(document: PersistedMapDocument): LocalIdeaMapDraft {
  const idsByDbId = new Map(document.nodes.map((node) => [node.id, node.local_id ?? node.id]));
  const nodes: LocalIdeaMapDraft["nodes"] = document.nodes.map((node) => {
    const parentId = node.parent_id ? idsByDbId.get(node.parent_id) : undefined;
    const markdownContent = nodeMarkdownContent(node.rich_content_json);
    const uiMetadata = nodeUiMetadata(node.rich_content_json);
    return {
      id: node.local_id ?? node.id,
      label: node.label,
      ...uiMetadata,
      type: dbValue(node.type, nodeTypeValues) ?? "idea",
      state: dbValue(node.state, ["confirmed", "edited", "hypothesis", "validating", "learned", "rejected", "focused"] as const) ?? "confirmed",
      description: node.description,
      position: { left: node.position_x, top: node.position_y },
      ...(parentId ? { parentId } : {}),
      createdBy: dbValue(node.created_by, ["user", "ai"] as const) ?? "user",
      confidence: dbValue(node.confidence, confidenceValues) ?? "unknown",
      evidenceLevel: dbValue(node.evidence_level, evidenceLevelValues) ?? "assumption",
      ...(markdownContent ? { markdownContent } : {})
    };
  });
  if (nodes.length === 0) {
    nodes.push({
      id: "root",
      label: document.map.title,
      type: "root",
      state: "confirmed",
      description: "",
      position: { left: "50%", top: "10%" },
      createdBy: "user"
    });
  }
  const nodeIds = new Set(nodes.map((node) => node.id));
  const selectedNodeId = idsByDbId.get(document.map.selected_node_id ?? "") ?? nodes[0]?.id ?? "root";
  return {
    version: 1,
    hasStarted: true,
    theme: document.map.title,
    mode: localMode(document.map.mode),
    nodes,
    connections: document.edges.flatMap((edge) => {
      const sourceNodeId = idsByDbId.get(edge.source_node_id);
      const targetNodeId = idsByDbId.get(edge.target_node_id);
      return sourceNodeId && targetNodeId
        ? [{ id: edge.local_id ?? edge.id, sourceNodeId, targetNodeId, kind: "custom" as const }]
        : [];
    }),
    nodeComments: document.node_comments.flatMap((comment) => {
      const nodeId = idsByDbId.get(comment.node_id);
      return nodeId && nodeIds.has(nodeId)
        ? [{
          id: comment.local_id ?? comment.id,
          nodeId,
          body: comment.body,
          commenterLabel: comment.commenter_label ?? "MCP",
          createdAtLabel: comment.created_at,
          scope: comment.scope ?? "mcp",
          createdBy: dbValue(comment.created_by, ["user", "ai"] as const) ?? "user"
        }]
        : [];
    }),
    selectedNodeId: nodeIds.has(selectedNodeId) ? selectedNodeId : nodes[0]?.id ?? "root",
    selectedPromptActionId: document.map.selected_prompt_action_id || DEFAULT_PROMPT_ACTION
  };
}

function findDraftNode(draft: LocalIdeaMapDraft, document: PersistedMapDocument, id: string): LocalIdeaMapDraft["nodes"][number] {
  const dbMatch = document.nodes.find((node) => node.id === id || node.local_id === id);
  const localId = dbMatch?.local_id ?? dbMatch?.id ?? id;
  const node = draft.nodes.find((item) => item.id === localId);
  if (!node) throw new McpError(404, -32004, "MCP_RESOURCE_NOT_FOUND");
  return node;
}

function resolveDraftNodeId(draft: LocalIdeaMapDraft, idMap: Map<string, string>, value: string): string {
  const mapped = idMap.get(value);
  if (mapped) return mapped;
  if (draft.nodes.some((node) => node.id === value)) return value;
  throw new McpError(400, -32602, "MCP_SCHEMA_INVALID");
}

function saveResult(result: Awaited<ReturnType<PersistenceService["saveMap"]>>, extra: Record<string, McpJsonValue>): McpJsonValue {
  if (result.status === "conflict") return { status: "conflict", ...extra };
  if (result.status === "not_found") throw new McpError(404, -32004, "MCP_RESOURCE_NOT_FOUND");
  return { status: "ok", map_id: result.document.map.id, revision: result.document.map.revision, ...extra };
}

function publishSavedMapChange(result: Awaited<ReturnType<PersistenceService["saveMap"]>>, reason: string) {
  if (result.status !== "ok") return;
  publishMapChange({ reason, map_id: result.document.map.id, revision: result.document.map.revision });
}

function uniqueDraftId(draft: LocalIdeaMapDraft, id: string): string {
  return draft.nodes.some((node) => node.id === id) ? `mcp-node-${randomUUID()}` : id;
}

function uniqueConnectionId(draft: LocalIdeaMapDraft, id: string): string {
  return draft.connections.some((connection) => connection.id === id) ? `mcp-edge-${randomUUID()}` : id;
}

function uniqueCommentId(draft: LocalIdeaMapDraft, id: string): string {
  return draft.nodeComments.some((comment) => comment.id === id) ? `mcp-comment-${randomUUID()}` : id;
}

function dbValue<T extends readonly string[]>(value: string, allowed: T): T[number] | null {
  const normalized = value.toLowerCase();
  return (allowed as readonly string[]).includes(normalized) ? normalized as T[number] : null;
}

function localMode(value: string): LocalIdeaMapDraft["mode"] {
  if (value === "DEEP_DIVE") return "深掘り";
  if (value === "EVALUATION") return "評価";
  if (value === "VALIDATION") return "検証";
  return "発散";
}

function nodeMarkdownContent(value: unknown): LocalIdeaMapDraft["nodes"][number]["markdownContent"] | null {
  if (!value || typeof value !== "object") return null;
  const body = (value as { body?: unknown }).body;
  const updatedAt = (value as { updatedAt?: unknown }).updatedAt;
  return typeof body === "string"
    ? { body, updatedAt: typeof updatedAt === "string" ? updatedAt : new Date().toISOString() }
    : null;
}

function nodeUiMetadata(value: unknown): Pick<LocalIdeaMapDraft["nodes"][number], "displayLabel" | "tone" | "icon" | "subitems"> {
  if (!value || typeof value !== "object") return {};
  const record = value as { displayLabel?: unknown; tone?: unknown; icon?: unknown; subitems?: unknown };
  const tone = typeof record.tone === "string"
    ? dbValue(record.tone, ["green", "purple", "amber", "blue", "danger", "default"] as const)
    : null;
  return {
    ...(typeof record.displayLabel === "string" ? { displayLabel: record.displayLabel } : {}),
    ...(tone ? { tone } : {}),
    ...(typeof record.icon === "string" ? { icon: record.icon } : {}),
    ...(Array.isArray(record.subitems) ? { subitems: record.subitems.filter((item): item is string => typeof item === "string") } : {})
  };
}

function sanitizeJson(value: unknown): McpJsonValue {
  return JSON.parse(JSON.stringify(value)) as McpJsonValue;
}

function jsonResult(id: string | number | null | undefined, result: McpJsonValue) {
  return { jsonrpc: "2.0", id: id ?? null, result };
}

function jsonError(id: string | number | null | undefined, code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

function jsonErrorResponse(id: string | number | null | undefined, code: number, message: string, status: number): Response {
  return new Response(JSON.stringify(jsonError(id, code, message)), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}

class McpError extends Error {
  constructor(readonly status: number, readonly code: number, message: string) {
    super(message);
  }
}
