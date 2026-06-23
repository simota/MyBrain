import { createHmac, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";

export interface AuthPrincipal {
  externalSubjectId: string;
}

export type AuthResolver = (c: Context) => AuthPrincipal | null;

const MIN_AUTH_SECRET_LENGTH = 32;

export const trustedHeaderAuthResolver: AuthResolver = (c) => {
  const subject = c.req.header("x-ideamap-subject")?.trim();
  return subject ? { externalSubjectId: subject } : null;
};

export interface SignedAuthTokenPayload {
  sub: string;
  exp: number;
  iat?: number;
  email?: string;
  display_name?: string;
}

export function createAuthResolver(env: NodeJS.ProcessEnv = process.env): AuthResolver {
  const secret = authTokenSecret(env);
  const allowTrustedHeader = env["IDEAMAP_AUTH_ALLOW_TRUSTED_HEADER"] === "true" || env["NODE_ENV"] === "test";

  return (c) => {
    const authorization = c.req.header("authorization")?.trim();
    if (authorization) {
      if (!secret) return null;

      const token = bearerToken(authorization);
      if (!token) return null;

      const payload = verifySignedAuthToken(token, secret);
      return payload ? { externalSubjectId: payload.sub } : null;
    }

    return allowTrustedHeader ? trustedHeaderAuthResolver(c) : null;
  };
}

export function createSignedAuthToken(payload: SignedAuthTokenPayload, secret: string): string {
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signature = signPayload(encodedPayload, secret);
  return `v1.${encodedPayload}.${signature}`;
}

export function verifySignedAuthToken(token: string, secret: string, now = Date.now()): SignedAuthTokenPayload | null {
  if (secret.trim().length < MIN_AUTH_SECRET_LENGTH) return null;

  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;

  const encodedPayload = parts[1];
  const encodedSignature = parts[2];
  if (!encodedPayload || !encodedSignature) return null;

  const expectedSignature = signPayload(encodedPayload, secret);
  if (!safeEqual(encodedSignature, expectedSignature)) return null;

  const parsed = parsePayload(encodedPayload);
  if (!parsed) return null;

  const nowSeconds = Math.floor(now / 1000);
  if (parsed.exp <= nowSeconds) return null;
  if (parsed.iat !== undefined && parsed.iat > nowSeconds + 60) return null;

  return parsed;
}

function authTokenSecret(env: NodeJS.ProcessEnv): string | null {
  const secret = env["IDEAMAP_AUTH_TOKEN_SECRET"]?.trim();
  return secret && secret.length >= MIN_AUTH_SECRET_LENGTH ? secret : null;
}

function bearerToken(authorization: string): string | null {
  const [scheme, token, extra] = authorization.split(/\s+/);
  if (extra || scheme?.toLowerCase() !== "bearer" || !token) return null;
  return token;
}

function parsePayload(encodedPayload: string): SignedAuthTokenPayload | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8"));
    if (typeof value !== "object" || value === null) return null;
    const record = value as Record<string, unknown>;
    if (typeof record["sub"] !== "string" || record["sub"].trim().length === 0) return null;
    if (record["sub"].length > 200) return null;
    if (typeof record["exp"] !== "number" || !Number.isInteger(record["exp"])) return null;
    if (record["iat"] !== undefined && (typeof record["iat"] !== "number" || !Number.isInteger(record["iat"]))) return null;
    if (record["email"] !== undefined && typeof record["email"] !== "string") return null;
    if (record["display_name"] !== undefined && typeof record["display_name"] !== "string") return null;

    return {
      sub: record["sub"],
      exp: record["exp"],
      ...(record["iat"] === undefined ? {} : { iat: record["iat"] }),
      ...(record["email"] === undefined ? {} : { email: record["email"] }),
      ...(record["display_name"] === undefined ? {} : { display_name: record["display_name"] })
    };
  } catch (_error: unknown) {
    return null;
  }
}

function signPayload(encodedPayload: string, secret: string): string {
  return createHmac("sha256", secret).update(`v1.${encodedPayload}`).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

function base64UrlEncode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url");
}
