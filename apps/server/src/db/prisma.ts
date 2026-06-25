import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import Database from "better-sqlite3";

const SQLITE_BUSY_TIMEOUT_MS = 5000;

declare global {
  // eslint-disable-next-line no-var
  var ideaMapPrisma: PrismaClient | undefined;
}

export function createPrismaClient(env: NodeJS.ProcessEnv = process.env): PrismaClient {
  const databaseUrl = env["DATABASE_URL"];
  if (!databaseUrl && env["IDEAMAP_DESKTOP_MODE"] === "true") {
    throw new Error("Desktop persistence requires DATABASE_URL to point at the OS user data directory.");
  }
  return new PrismaClient({
    adapter: new PrismaBetterSqlite3({
      url: prepareSqliteUrl(databaseUrl ?? "file:./.data/ideamap.dev.db"),
      timeout: SQLITE_BUSY_TIMEOUT_MS
    })
  });
}

export function getPrismaClient(): PrismaClient {
  if (process.env["NODE_ENV"] === "production") {
    return createPrismaClient();
  }
  globalThis.ideaMapPrisma ??= createPrismaClient();
  return globalThis.ideaMapPrisma;
}

function prepareSqliteUrl(databaseUrl: string): string {
  if (!databaseUrl.startsWith("file:")) {
    throw new Error("SQLite personal persistence requires DATABASE_URL to use a file: URL.");
  }
  const sqlitePath = databaseUrl.slice("file:".length);
  if (sqlitePath === ":memory:") {
    return databaseUrl;
  }
  if (path.isAbsolute(sqlitePath)) {
    configureSqliteFile(sqlitePath);
    return databaseUrl;
  }
  const resolvedPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../", sqlitePath);
  configureSqliteFile(resolvedPath);
  return `file:${resolvedPath}`;
}

function configureSqliteFile(sqlitePath: string): void {
  mkdirSync(path.dirname(sqlitePath), { recursive: true });
  const db = new Database(sqlitePath, { timeout: SQLITE_BUSY_TIMEOUT_MS });
  try {
    db.pragma("foreign_keys = ON");
    db.pragma(`busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS}`);
    db.pragma("journal_mode = WAL");
  } finally {
    db.close();
  }
}
