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
        position: { left: "50%", top: "10%" },
        createdBy: "user"
      }],
      connections: [],
      ghosts: [],
      nodeComments: [],
      selectedNodeId: "root",
      selectedPromptActionId: "customer_profile"
    };

    try {
      const first = await service.importLocalDraft(subject, { draft, projectTitle: draft.theme, import_id: importId });
      const second = await service.importLocalDraft(subject, { draft, projectTitle: draft.theme, import_id: importId });

      expect(second).toEqual(first);
    } finally {
      await client.user.deleteMany({ where: { externalSubjectId: subject } });
      await client.$disconnect();
    }
  });
});
