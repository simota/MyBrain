import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

declare global {
  // eslint-disable-next-line no-var
  var ideaMapPrisma: PrismaClient | undefined;
}

export function createPrismaClient(env: NodeJS.ProcessEnv = process.env): PrismaClient {
  const connectionString = env["DATABASE_URL"];
  if (!connectionString) {
    throw new Error("DATABASE_URL is required to create the Prisma client.");
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

export function getPrismaClient(): PrismaClient {
  if (process.env["NODE_ENV"] === "production") {
    return createPrismaClient();
  }
  globalThis.ideaMapPrisma ??= createPrismaClient();
  return globalThis.ideaMapPrisma;
}
