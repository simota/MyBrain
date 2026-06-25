import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import Database from "better-sqlite3";

const SQLITE_BUSY_TIMEOUT_MS = 5000;
const DESKTOP_MIGRATIONS_TABLE = "_mybrain_migrations";

declare global {
  // eslint-disable-next-line no-var
  var ideaMapPrisma: PrismaClient | undefined;
}

export function createPrismaClient(env: NodeJS.ProcessEnv = process.env): PrismaClient {
  const databaseUrl = env["DATABASE_URL"];
  if (!databaseUrl && env["IDEAMAP_DESKTOP_MODE"] === "true") {
    throw new Error("Desktop persistence requires DATABASE_URL to point at the OS user data directory.");
  }
  const sqliteUrl = prepareSqliteUrl(databaseUrl ?? "file:./.data/ideamap.dev.db", env["IDEAMAP_DESKTOP_MODE"] === "true");
  return new PrismaClient({
    adapter: new PrismaBetterSqlite3({
      url: sqliteUrl,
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

function prepareSqliteUrl(databaseUrl: string, applyDesktopMigrations = false): string {
  if (!databaseUrl.startsWith("file:")) {
    throw new Error("SQLite personal persistence requires DATABASE_URL to use a file: URL.");
  }
  const sqlitePath = databaseUrl.slice("file:".length);
  if (sqlitePath === ":memory:") {
    return databaseUrl;
  }
  if (path.isAbsolute(sqlitePath)) {
    configureSqliteFile(sqlitePath, applyDesktopMigrations);
    return databaseUrl;
  }
  const resolvedPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../", sqlitePath);
  configureSqliteFile(resolvedPath, applyDesktopMigrations);
  return `file:${resolvedPath}`;
}

function configureSqliteFile(sqlitePath: string, applyDesktopMigrations: boolean): void {
  mkdirSync(path.dirname(sqlitePath), { recursive: true });
  const db = new Database(sqlitePath, { timeout: SQLITE_BUSY_TIMEOUT_MS });
  try {
    db.pragma("foreign_keys = ON");
    db.pragma(`busy_timeout = ${SQLITE_BUSY_TIMEOUT_MS}`);
    db.pragma("journal_mode = WAL");
    if (applyDesktopMigrations) {
      applyBundledMigrations(db);
    }
  } finally {
    db.close();
  }
}

function applyBundledMigrations(db: Database.Database): void {
  const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../prisma/migrations");
  if (!existsSync(migrationsDir)) {
    throw new Error(`Desktop persistence migrations directory was not found: ${migrationsDir}`);
  }

  db.exec(`CREATE TABLE IF NOT EXISTS "${DESKTOP_MIGRATIONS_TABLE}" (
    "name" TEXT NOT NULL PRIMARY KEY,
    "applied_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);

  const applied = new Set(
    db.prepare(`SELECT "name" FROM "${DESKTOP_MIGRATIONS_TABLE}"`).all().map((row) => (row as { name: string }).name)
  );
  const migrations = readdirSync(migrationsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  for (const migration of migrations) {
    if (applied.has(migration)) continue;
    const migrationSql = path.join(migrationsDir, migration, "migration.sql");
    if (!existsSync(migrationSql)) continue;
    db.exec(readFileSync(migrationSql, "utf8"));
    db.prepare(`INSERT INTO "${DESKTOP_MIGRATIONS_TABLE}" ("name") VALUES (?)`).run(migration);
  }
}
