import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { MockAIProvider } from "./aiProvider.js";
import type {
  ImportLocalDraftResult,
  MapSummary,
  PersistedMapDocument,
  PersistenceService,
  SaveMapResult
} from "./persistence/prismaPersistence.js";
import type { ImportLocalDraftRequest, SaveMapRequest } from "./persistenceSchemas.js";

const token = "test-mcp-token";
const subject = "mcp|test";
const mapId = "22222222-2222-4222-8222-222222222222";
const missingMapId = "33333333-3333-4333-8333-333333333333";

class McpPersistence implements PersistenceService {
  calls: string[] = [];
  importedDraft: ImportLocalDraftRequest["draft"] | null = null;
  savedDraft: SaveMapRequest["draft"] | null = null;
  readonly summary: MapSummary = {
    id: mapId,
    title: "MCP Map",
    mode: "DIVERGENCE",
    selected_node_id: "node-root",
    selected_prompt_action_id: "customer_profile",
    revision: 3,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-02T00:00:00.000Z"
  };

  async listMaps(externalSubjectId: string): Promise<MapSummary[]> {
    this.calls.push(`list:${externalSubjectId}`);
    return [this.summary];
  }

  async createMap(): Promise<MapSummary> {
    throw new Error("not used");
  }

  async getMap(externalSubjectId: string, requestedMapId: string): Promise<PersistedMapDocument | null> {
    this.calls.push(`get:${externalSubjectId}:${requestedMapId}`);
    if (requestedMapId === missingMapId) return null;
    return {
      map: { ...this.summary, id: requestedMapId, viewport_json: null },
      nodes: [
        {
          id: "node-root",
          local_id: "root",
          parent_id: null,
          label: "MCP Map",
          type: "ROOT",
          state: "CONFIRMED",
          description: "root description",
          rich_content_json: null,
          position_x: 50,
          position_y: 10,
          collapsed: false,
          confidence: "UNKNOWN",
          evidence_level: "ASSUMPTION",
          created_by: "USER",
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z"
        },
        {
          id: "node-existing",
          local_id: "existing",
          parent_id: "node-root",
          label: "Existing node",
          type: "IDEA",
          state: "CONFIRMED",
          description: "keep this",
          rich_content_json: null,
          position_x: 55,
          position_y: 30,
          collapsed: false,
          confidence: "LOW",
          evidence_level: "ASSUMPTION",
          created_by: "AI",
          created_at: "2026-01-01T00:00:00.000Z",
          updated_at: "2026-01-01T00:00:00.000Z"
        }
      ],
      edges: [],
      node_comments: []
    };
  }

  async saveMap(externalSubjectId: string, requestedMapId: string, input: SaveMapRequest): Promise<SaveMapResult> {
    this.calls.push(`save:${externalSubjectId}:${requestedMapId}:${input.expected_revision ?? "none"}`);
    this.savedDraft = input.draft;
    if (input.expected_revision === 999) return { status: "conflict", document: null };
    return {
      status: "ok",
      document: {
        map: { ...this.summary, id: requestedMapId, revision: this.summary.revision + 1, viewport_json: null },
        nodes: [],
        edges: [],
        node_comments: []
      }
    };
  }

  async exportMarkdown(externalSubjectId: string, requestedMapId: string): Promise<string | null> {
    this.calls.push(`export:${externalSubjectId}:${requestedMapId}`);
    if (requestedMapId === missingMapId) return null;
    return `# MCP Map\n\nMap: ${requestedMapId}`;
  }

  async deleteMap(): Promise<boolean> {
    throw new Error("delete must not be exposed through MCP");
  }

  async deleteAccountData(): Promise<{ deleted: true }> {
    throw new Error("account deletion must not be exposed through MCP");
  }

  async importLocalDraft(externalSubjectId: string, input: ImportLocalDraftRequest): Promise<ImportLocalDraftResult> {
    this.calls.push(`import:${externalSubjectId}:${input.draft.theme}`);
    this.importedDraft = input.draft;
    return { map_id: mapId, revision: 1 };
  }
}

function enabledApp(persistence: McpPersistence, scopes?: string[]) {
  return createApp(new MockAIProvider(), {
    persistence,
    mcp: { enabled: true, token, subject, ...(scopes ? { scopes } : {}) }
  });
}

function mcpRequest(method: string, params?: unknown, authToken = token) {
  return {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${authToken}`
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: "test", method, ...(params === undefined ? {} : { params }) })
  };
}

function callTool(name: string, args: Record<string, unknown> = {}, authToken = token) {
  return mcpRequest("tools/call", { name, arguments: args }, authToken);
}

type JsonRpcToolResult = {
  result: {
    content: Array<{
      type: string;
      text: string;
    }>;
    structuredContent: Record<string, unknown>;
  };
};

async function expectToolResult(res: Response) {
  const body = await res.json() as JsonRpcToolResult;
  expect(body).toMatchObject({
    result: {
      content: [
        expect.objectContaining({
          type: "text",
          text: expect.any(String)
        })
      ],
      structuredContent: expect.any(Object)
    }
  });
  return body;
}

describe("local MCP server", () => {
  it("is unreachable when disabled", async () => {
    const persistence = new McpPersistence();
    const res = await createApp(new MockAIProvider(), { persistence }).request("/mcp", mcpRequest("tools/list"));

    expect(res.status).toBe(404);
    expect(persistence.calls).toEqual([]);
  });

  it("requires a dedicated MCP bearer token", async () => {
    const persistence = new McpPersistence();
    const res = await enabledApp(persistence).request("/mcp", mcpRequest("tools/list", undefined, "wrong"));

    expect(res.status).toBe(401);
    expect(persistence.calls).toEqual([]);
    await expect(res.json()).resolves.toMatchObject({ error: { message: "MCP_AUTH_REQUIRED" } });
  });

  it("supports MCP lifecycle initialization", async () => {
    const persistence = new McpPersistence();
    const res = await enabledApp(persistence).request("/mcp", mcpRequest("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test-client", version: "0.0.0" }
    }));

    expect(res.status).toBe(200);
    expect(persistence.calls).toEqual([]);
    await expect(res.json()).resolves.toMatchObject({
      result: {
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "mybrain", title: "MyBrain", version: "0.1.0" }
      }
    });
  });

  it("negotiates older MCP protocol versions conservatively", async () => {
    const persistence = new McpPersistence();
    const legacyRes = await enabledApp(persistence).request("/mcp", mcpRequest("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "legacy-client", version: "0.0.0" }
    }));
    const unknownRes = await enabledApp(persistence).request("/mcp", mcpRequest("initialize", {
      protocolVersion: "1900-01-01",
      capabilities: {},
      clientInfo: { name: "unknown-client", version: "0.0.0" }
    }));

    expect(legacyRes.status).toBe(200);
    await expect(legacyRes.json()).resolves.toMatchObject({
      result: { protocolVersion: "2024-11-05" }
    });
    expect(unknownRes.status).toBe(200);
    await expect(unknownRes.json()).resolves.toMatchObject({
      result: { protocolVersion: "2025-03-26" }
    });
  });

  it("accepts MCP initialized notifications without a response body", async () => {
    const persistence = new McpPersistence();
    const res = await enabledApp(persistence).request("/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })
    });

    expect(res.status).toBe(202);
    expect(await res.text()).toBe("");
    expect(persistence.calls).toEqual([]);
  });

  it("responds to MCP ping requests", async () => {
    const persistence = new McpPersistence();
    const res = await enabledApp(persistence).request("/mcp", mcpRequest("ping"));

    expect(res.status).toBe(200);
    expect(persistence.calls).toEqual([]);
    await expect(res.json()).resolves.toMatchObject({ result: {} });
  });

  it("rejects unsupported MCP GET streams explicitly", async () => {
    const persistence = new McpPersistence();
    const res = await enabledApp(persistence).request("/mcp", {
      method: "GET",
      headers: { Accept: "text/event-stream", Authorization: `Bearer ${token}` }
    });

    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
    expect(persistence.calls).toEqual([]);
  });

  it("lists precise input schemas for tool arguments", async () => {
    const persistence = new McpPersistence();
    const res = await enabledApp(persistence).request("/mcp", mcpRequest("tools/list"));

    expect(res.status).toBe(200);
    expect(persistence.calls).toEqual([]);
    await expect(res.json()).resolves.toMatchObject({
      result: {
        tools: expect.arrayContaining([
          expect.objectContaining({
            name: "create_map_from_ai_session",
            inputSchema: expect.objectContaining({
              type: "object",
              required: ["title"],
              additionalProperties: false,
              properties: expect.objectContaining({
                title: expect.objectContaining({ type: "string" }),
                nodes: expect.objectContaining({
                  items: expect.objectContaining({
                    properties: expect.objectContaining({
                      id: expect.objectContaining({ type: "string" }),
                      parentId: expect.objectContaining({ type: "string" }),
                      label: expect.objectContaining({ type: "string" })
                    })
                  })
                }),
                edges: expect.objectContaining({
                  items: expect.objectContaining({
                    required: ["sourceNodeId", "targetNodeId"],
                    properties: expect.objectContaining({
                      sourceNodeId: expect.objectContaining({ type: "string" }),
                      targetNodeId: expect.objectContaining({ type: "string" })
                    })
                  })
                })
              })
            })
          })
        ])
      }
    });
  });

  it("lists map summaries without node or markdown content", async () => {
    const persistence = new McpPersistence();
    const res = await enabledApp(persistence).request("/mcp", callTool("list_maps"));

    expect(res.status).toBe(200);
    expect(persistence.calls).toEqual([`list:${subject}`]);
    const body = await expectToolResult(res);
    expect(body).toMatchObject({
      result: {
        structuredContent: {
          maps: [{ id: mapId, title: "MCP Map", mode: "DIVERGENCE", revision: 3, updatedAt: "2026-01-02T00:00:00.000Z" }]
        }
      }
    });
  });

  it("ignores MCP metadata on argument-free tool calls", async () => {
    const persistence = new McpPersistence();
    const request = {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "test",
        method: "tools/call",
        params: {
          name: "get_schema_catalog",
          arguments: {
            _meta: {
              progressToken: "client-progress"
            }
          },
          _meta: {
            clientRequestId: "client-request"
          }
        },
        _meta: {
          protocolVersion: "2025-06-18"
        }
      })
    };

    const res = await enabledApp(persistence).request("/mcp", request);

    expect(res.status).toBe(200);
    expect(persistence.calls).toEqual([]);
    const body = await expectToolResult(res);
    expect(body).toMatchObject({
      result: {
        structuredContent: {
          version: "mybrain.mcp.v1",
          inputConventions: expect.arrayContaining([
            expect.stringContaining("camelCase"),
            expect.stringContaining("local_id")
          ]),
          tools: expect.arrayContaining([
            expect.objectContaining({
              name: "create_map_from_ai_session",
              inputSchema: expect.objectContaining({
                properties: expect.objectContaining({
                  nodes: expect.objectContaining({
                    items: expect.objectContaining({
                      properties: expect.objectContaining({
                        parentId: expect.objectContaining({ type: "string" })
                      })
                    })
                  })
                })
              })
            }),
            expect.objectContaining({ name: "get_schema_catalog" })
          ])
        }
      }
    });
  });

  it("returns LLM-facing MCP usage guidance", async () => {
    const persistence = new McpPersistence();
    const listRes = await enabledApp(persistence).request("/mcp", mcpRequest("tools/list"));

    expect(listRes.status).toBe(200);
    await expect(listRes.json()).resolves.toMatchObject({
      result: {
        tools: expect.arrayContaining([
          expect.objectContaining({
            name: "get_usage_guide",
            description: "Get LLM-facing usage guidance for this MyBrain MCP server."
          })
        ])
      }
    });

    const guideRes = await enabledApp(persistence).request("/mcp", callTool("get_usage_guide"));

    expect(guideRes.status).toBe(200);
    expect(persistence.calls).toEqual([]);
    const body = await expectToolResult(guideRes);
    expect(body.result.content.at(0)?.text).toContain("mybrain.mcp.usage.v1");
    expect(body).toMatchObject({
      result: {
        structuredContent: {
          version: "mybrain.mcp.usage.v1",
          serverName: "mybrain",
          endpoint: {
            desktopDefaultUrl: "http://127.0.0.1:48787/mcp"
          },
          recommendedFirstCalls: expect.arrayContaining([
            expect.objectContaining({ tool: "get_schema_catalog" }),
            expect.objectContaining({ tool: "list_maps" })
          ]),
          inputConventions: expect.arrayContaining([
            expect.stringContaining("camelCase"),
            expect.stringContaining("local_id -> id")
          ]),
          safety: {
            localOnly: true,
            destructiveToolsExposed: false
          }
        }
      }
    });
  });

  it("does not expose destructive tools", async () => {
    const persistence = new McpPersistence();
    const res = await enabledApp(persistence).request("/mcp", callTool("delete_map", { mapId }));

    expect(res.status).toBe(404);
    expect(persistence.calls).toEqual([]);
    await expect(res.json()).resolves.toMatchObject({ error: { message: "MCP_TOOL_NOT_FOUND" } });
  });

  it("creates a map from structured AI wall-chat output", async () => {
    const persistence = new McpPersistence();
    const res = await enabledApp(persistence).request("/mcp", callTool("create_map_from_ai_session", {
      title: "AI wall chat map",
      root: { label: "AI wall chat map", markdownBody: "## Summary\nAI discussion." },
      nodes: [{ id: "problem-1", label: "Repeated handoff friction", type: "problem", markdownBody: "Evidence to validate." }],
      edges: [{ sourceNodeId: "root", targetNodeId: "problem-1" }],
      comments: [{ nodeId: "problem-1", body: "Ask in the next interview." }]
    }));

    expect(res.status).toBe(200);
    expect(persistence.calls).toEqual([`import:${subject}:AI wall chat map`]);
    expect(persistence.importedDraft?.nodes.find((node) => node.id === "problem-1")).toMatchObject({
      createdBy: "ai",
      markdownContent: { body: "Evidence to validate." }
    });
    expect(persistence.importedDraft?.nodeComments[0]).toMatchObject({ createdBy: "ai" });
    const body = await expectToolResult(res);
    expect(body).toMatchObject({
      result: {
        structuredContent: { map_id: mapId, revision: 1, node_count: 2, edge_count: 1 }
      }
    });
  });

  it("returns conflict instead of overwriting stale maps", async () => {
    const persistence = new McpPersistence();
    const res = await enabledApp(persistence).request("/mcp", callTool("add_nodes_from_ai_session", {
      mapId,
      expectedRevision: 999,
      nodes: [{ id: "risk-1", label: "Budget risk", type: "risk" }]
    }));

    expect(res.status).toBe(200);
    expect(persistence.calls).toEqual([`get:${subject}:${mapId}`, `save:${subject}:${mapId}:999`]);
    const body = await expectToolResult(res);
    expect(body).toMatchObject({ result: { structuredContent: { status: "conflict" } } });
  });

  it("updates node markdown without changing description", async () => {
    const persistence = new McpPersistence();
    const res = await enabledApp(persistence).request("/mcp", callTool("upsert_node_markdown", {
      mapId,
      nodeId: "existing",
      expectedRevision: 3,
      markdownBody: "## Updated\nKeep description separate."
    }));

    expect(res.status).toBe(200);
    const updated = persistence.savedDraft?.nodes.find((node) => node.id === "existing");
    expect(updated).toMatchObject({
      description: "keep this",
      markdownContent: { body: "## Updated\nKeep description separate." }
    });
    const body = await expectToolResult(res);
    expect(body).toMatchObject({ result: { structuredContent: { status: "ok" } } });
  });

  it("denies tools when the token lacks the required capability", async () => {
    const persistence = new McpPersistence();
    const res = await enabledApp(persistence, ["maps:read"]).request("/mcp", callTool("create_map_from_ai_session", {
      title: "No write scope"
    }));

    expect(res.status).toBe(403);
    expect(persistence.calls).toEqual([]);
    await expect(res.json()).resolves.toMatchObject({ error: { message: "MCP_CAPABILITY_DENIED" } });
  });
});
