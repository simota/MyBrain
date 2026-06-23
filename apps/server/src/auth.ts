import type { Context } from "hono";

export interface AuthPrincipal {
  externalSubjectId: string;
}

export type AuthResolver = (c: Context) => AuthPrincipal | null;

export const trustedHeaderAuthResolver: AuthResolver = (c) => {
  const subject = c.req.header("x-ideamap-subject")?.trim();
  return subject ? { externalSubjectId: subject } : null;
};
