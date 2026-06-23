import { PrismaClient } from "@prisma/client";

declare global {
  // eslint-disable-next-line no-var
  var ideaMapPrisma: PrismaClient | undefined;
}

export function createPrismaClient(): PrismaClient {
  return new PrismaClient();
}

export const prisma = globalThis.ideaMapPrisma ?? createPrismaClient();

if (process.env["NODE_ENV"] !== "production") {
  globalThis.ideaMapPrisma = prisma;
}
