import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { createPrismaClient } from "./prisma.js";

describe("Prisma desktop database configuration", () => {
  it("does not fall back to a repository-local database in desktop mode", () => {
    expect(() => createPrismaClient({ IDEAMAP_DESKTOP_MODE: "true" })).toThrow(
      "Desktop persistence requires DATABASE_URL"
    );
  });

  it("applies bundled migrations for a new desktop database", async () => {
    const directory = mkdtempSync(path.join(tmpdir(), "mybrain-desktop-db-"));
    const databasePath = path.join(directory, "ideamap.sqlite");
    const client = createPrismaClient({
      IDEAMAP_DESKTOP_MODE: "true",
      DATABASE_URL: `file:${databasePath}`
    });

    await client.$disconnect();

    const db = new Database(databasePath);
    try {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>;
      expect(tables.map((table) => table.name)).toEqual(expect.arrayContaining([
        "_mybrain_migrations",
        "maps",
        "nodes",
        "edges",
        "node_comments"
      ]));
    } finally {
      db.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
