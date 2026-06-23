import "dotenv/config";
import { defineConfig, env } from "prisma/config";

const placeholderDatabaseUrl = "postgresql://ideamap:ideamap@localhost:55432/ideamap?schema=public";
const allowsPlaceholderDatabaseUrl = process.argv.some(
  (arg) => arg === "validate" || arg === "generate" || arg === "format"
);
const databaseUrl =
  process.env["DATABASE_URL"] ?? (allowsPlaceholderDatabaseUrl ? placeholderDatabaseUrl : env("DATABASE_URL"));

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: databaseUrl
  }
});
