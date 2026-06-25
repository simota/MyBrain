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
});
