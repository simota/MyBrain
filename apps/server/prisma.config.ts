import "dotenv/config";
import { defineConfig } from "prisma/config";

const placeholderDatabaseUrl = "file:./.data/ideamap.dev.db";
const databaseUrl = process.env["DATABASE_URL"] ?? placeholderDatabaseUrl;

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: databaseUrl
  }
});
