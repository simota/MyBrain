import { describe, expect, it } from "vitest";
import { startLocalApi } from "./server.js";

describe("local API server bootstrap", () => {
  it("starts on loopback with a dynamic port and returns a health endpoint", async () => {
    const handle = await startLocalApi({
      host: "127.0.0.1",
      port: 0,
      env: {
        ...process.env,
        IDEAMAP_DESKTOP_MODE: "true",
        DATABASE_URL: "file::memory:"
      }
    });

    try {
      expect(handle.host).toBe("127.0.0.1");
      expect(handle.port).toBeGreaterThan(0);
      expect(handle.baseUrl).toBe(`http://127.0.0.1:${handle.port}`);
      await expect(fetch(`${handle.baseUrl}/v1/healthz`).then((response) => response.json())).resolves.toMatchObject({
        status: "ok"
      });
    } finally {
      await handle.close();
    }
  });

  it("enables MCP from the provided environment", async () => {
    const handle = await startLocalApi({
      host: "127.0.0.1",
      port: 0,
      env: {
        ...process.env,
        IDEAMAP_DESKTOP_MODE: "true",
        MYBRAIN_MCP_ENABLED: "true",
        MYBRAIN_MCP_TOKEN: "server-test-mcp-token",
        DATABASE_URL: "file::memory:"
      }
    });

    try {
      const res = await fetch(`${handle.baseUrl}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer server-test-mcp-token"
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: "tools", method: "tools/list" })
      });
      expect(res.status).toBe(200);
      await expect(res.json()).resolves.toMatchObject({
        result: {
          tools: expect.arrayContaining([expect.objectContaining({ name: "list_maps" })])
        }
      });
    } finally {
      await handle.close();
    }
  });
});
