import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createPrismaClient } from "../db/prisma.js";
import type { LocalIdeaMapDraft } from "../persistenceSchemas.js";
import { PrismaPersistenceService } from "./prismaPersistence.js";

const runDbIntegration = process.env["IDEAMAP_RUN_DB_INTEGRATION"] === "1";

describe.skipIf(!runDbIntegration)("PrismaPersistenceService DB integration", () => {
  it("imports the same local draft idempotently when import_id is stable", async () => {
    const client = createPrismaClient();
    const service = new PrismaPersistenceService(client);
    const importId = `integration-${randomUUID()}`;
    const subject = `integration-${randomUUID()}`;
    const rootMarkdownContent = {
      body: "## Integration note\n\nSQLite JSON round trip.",
      updatedAt: "2026-06-24T00:00:00.000Z"
    };
    const draft: LocalIdeaMapDraft = {
      version: 1,
      hasStarted: true,
      theme: "Integration DB Map",
      mode: "深掘り",
      nodes: [{
        id: "root",
        label: "Integration DB Map",
        type: "root",
        state: "confirmed",
        markdownContent: rootMarkdownContent,
        position: { left: "50%", top: "10%" },
        createdBy: "user"
      }],
      connections: [],
      ghosts: [{
        id: "ghost-1",
        label: "Interview path",
        type: "customer",
        reason: "Validate the riskiest customer assumption.",
        initialMarkdown: "Ask three people about current workaround.",
        position: { left: "66%", top: "32%" },
        parentId: "root"
      }],
      nodeComments: [],
      selectedNodeId: "root",
      selectedPromptActionId: "customer_profile"
    };

    try {
      const first = await service.importLocalDraft(subject, { draft, projectTitle: draft.theme, import_id: importId });
      const second = await service.importLocalDraft(subject, { draft, projectTitle: draft.theme, import_id: importId });
      const mapDocument = await service.getMap(subject, first.map_id);
      const foreignKeys = await client.$queryRawUnsafe<Array<{ foreign_keys: number | bigint }>>("PRAGMA foreign_keys");
      const journalMode = await client.$queryRawUnsafe<Array<{ journal_mode: string }>>("PRAGMA journal_mode");
      const busyTimeout = await client.$queryRawUnsafe<Array<{ timeout: number | bigint }>>("PRAGMA busy_timeout");

      expect(second).toEqual(first);
      expect(mapDocument?.map.viewport_json).toBeNull();
      expect(mapDocument?.nodes[0]?.rich_content_json).toEqual(rootMarkdownContent);
      expect(mapDocument?.suggestions[0]?.suggested_nodes_json).toEqual([{
        id: "ghost-1",
        label: "Interview path",
        type: "customer",
        reason: "Validate the riskiest customer assumption.",
        initialMarkdown: "Ask three people about current workaround.",
        position: { left: "66%", top: "32%" }
      }]);
      expect(Number(foreignKeys[0]?.foreign_keys)).toBe(1);
      expect(journalMode[0]?.journal_mode).toBe("wal");
      expect(Number(busyTimeout[0]?.timeout)).toBeGreaterThanOrEqual(5000);
    } finally {
      await client.project.deleteMany({ where: { importClientId: importId } });
      await client.$disconnect();
    }
  });
});
