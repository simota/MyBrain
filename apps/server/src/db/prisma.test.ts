import { describe, expect, it } from "vitest";
import { createPrismaClient } from "./prisma.js";

describe("Prisma desktop database configuration", () => {
  it("does not fall back to a repository-local database in desktop mode", () => {
    expect(() => createPrismaClient({ IDEAMAP_DESKTOP_MODE: "true" })).toThrow(
      "Desktop persistence requires DATABASE_URL"
    );
  });
});
