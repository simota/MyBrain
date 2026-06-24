import { createHmac, createPublicKey, timingSafeEqual, verify as verifySignature, type JsonWebKeyInput } from "node:crypto";
import type { Context } from "hono";

export interface AuthPrincipal {
  externalSubjectId: string;
}

export type AuthResolver = (c: Context) => AuthPrincipal | null | Promise<AuthPrincipal | null>;

const MIN_AUTH_SECRET_LENGTH = 32;
const DEFAULT_JWKS_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_BEARER_TOKEN_LENGTH = 8192;
const CLOCK_SKEW_SECONDS = 60;
const DEFAULT_PERSONAL_SUBJECT = "local|default";

type AuthFetch = typeof fetch;

interface AuthResolverOptions {
  fetch?: AuthFetch;
  now?: () => number;
  jwksCacheTtlMs?: number;
}

interface OidcAuthConfig {
  jwksUrl: string;
  issuer: string | null;
  audience: string | null;
  subjectClaim: string;
  fetch: AuthFetch;
  now: () => number;
  jwksCacheTtlMs: number;
  cache: {
    keys: Jwk[];
    expiresAt: number;
  } | null;
}

type Jwk = Record<string, unknown> & {
  alg?: string;
  kid?: string;
  kty?: string;
  use?: string;
};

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

export function createAuthResolver(env: NodeJS.ProcessEnv = process.env, options: AuthResolverOptions = {}): AuthResolver {
  const secret = authTokenSecret(env);
  const oidcConfig = oidcAuthConfig(env, options);
  const allowTrustedHeader = env["IDEAMAP_AUTH_ALLOW_TRUSTED_HEADER"] === "true" || env["NODE_ENV"] === "test";
  const personalSubject = personalModeSubject(env);

  return async (c) => {
    const authorization = c.req.header("authorization")?.trim();
    if (authorization) {
      const token = bearerToken(authorization);
      if (!token) return null;

      if (secret && token.startsWith("v1.")) {
        const payload = verifySignedAuthToken(token, secret);
        return payload ? { externalSubjectId: payload.sub } : null;
      }

      if (oidcConfig) {
        const payload = await verifyOidcBearerToken(token, oidcConfig);
        if (payload) return { externalSubjectId: payload.sub };
      }

      if (secret) {
        const payload = verifySignedAuthToken(token, secret);
        return payload ? { externalSubjectId: payload.sub } : null;
      }

      return null;
    }

    const trustedPrincipal = allowTrustedHeader ? trustedHeaderAuthResolver(c) : null;
    return trustedPrincipal ?? (personalSubject ? { externalSubjectId: personalSubject } : null);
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

function oidcAuthConfig(env: NodeJS.ProcessEnv, options: AuthResolverOptions): OidcAuthConfig | null {
  const jwksUrl = env["IDEAMAP_AUTH_JWKS_URL"]?.trim();
  if (!jwksUrl) return null;

  return {
    jwksUrl,
    issuer: env["IDEAMAP_AUTH_ISSUER"]?.trim() || null,
    audience: env["IDEAMAP_AUTH_AUDIENCE"]?.trim() || null,
    subjectClaim: env["IDEAMAP_AUTH_SUBJECT_CLAIM"]?.trim() || "sub",
    fetch: options.fetch ?? fetch,
    now: options.now ?? Date.now,
    jwksCacheTtlMs: options.jwksCacheTtlMs ?? DEFAULT_JWKS_CACHE_TTL_MS,
    cache: null
  };
}

function personalModeSubject(env: NodeJS.ProcessEnv): string | null {
  if (env["IDEAMAP_AUTH_PERSONAL_MODE"] !== "true") return null;
  const subject = env["IDEAMAP_AUTH_PERSONAL_SUBJECT"]?.trim() || DEFAULT_PERSONAL_SUBJECT;
  return subject.length <= 200 ? subject : null;
}

function bearerToken(authorization: string): string | null {
  const [scheme, token, extra] = authorization.split(/\s+/);
  if (extra || scheme?.toLowerCase() !== "bearer" || !token) return null;
  if (token.length > MAX_BEARER_TOKEN_LENGTH) return null;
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

async function verifyOidcBearerToken(token: string, config: OidcAuthConfig): Promise<{ sub: string } | null> {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  if (!encodedHeader || !encodedPayload || !encodedSignature) return null;

  const header = parseJwtPart(encodedHeader);
  const payload = parseJwtPart(encodedPayload);
  if (!header || !payload) return null;
  if (header["alg"] !== "RS256") return null;

  const keys = await oidcJwks(config);
  const signedPayload = Buffer.from(`${encodedHeader}.${encodedPayload}`);
  const signature = Buffer.from(encodedSignature, "base64url");
  const kid = typeof header["kid"] === "string" ? header["kid"] : null;
  const verified = keys.some((key) => verifyJwtSignature(key, kid, signedPayload, signature));
  if (!verified) return null;

  return oidcSubject(payload, config);
}

function parseJwtPart(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    return typeof parsed === "object" && parsed !== null ? parsed as Record<string, unknown> : null;
  } catch (_error: unknown) {
    return null;
  }
}

async function oidcJwks(config: OidcAuthConfig): Promise<Jwk[]> {
  const now = config.now();
  if (config.cache && config.cache.expiresAt > now) return config.cache.keys;

  try {
    const response = await config.fetch(config.jwksUrl, { headers: { Accept: "application/json" } });
    if (!response.ok) return [];

    const body: unknown = await response.json();
    const keys = typeof body === "object" && body !== null && Array.isArray((body as { keys?: unknown }).keys)
      ? ((body as { keys: unknown[] }).keys.filter(isJwk))
      : [];
    config.cache = { keys, expiresAt: now + config.jwksCacheTtlMs };
    return keys;
  } catch (_error: unknown) {
    return [];
  }
}

function isJwk(value: unknown): value is Jwk {
  return typeof value === "object" && value !== null && typeof (value as { kty?: unknown }).kty === "string";
}

function verifyJwtSignature(key: Jwk, kid: string | null, signedPayload: Buffer, signature: Buffer): boolean {
  if (key.kty !== "RSA") return false;
  if (key.use && key.use !== "sig") return false;
  if (key.alg && key.alg !== "RS256") return false;
  if (kid && key.kid !== kid) return false;

  try {
    const publicKey = createPublicKey({ key: key as JsonWebKeyInput["key"], format: "jwk" });
    return verifySignature("RSA-SHA256", signedPayload, publicKey, signature);
  } catch (_error: unknown) {
    return false;
  }
}

function oidcSubject(payload: Record<string, unknown>, config: OidcAuthConfig): { sub: string } | null {
  const nowSeconds = Math.floor(config.now() / 1000);
  const exp = payload["exp"];
  if (typeof exp !== "number" || !Number.isInteger(exp) || exp <= nowSeconds - CLOCK_SKEW_SECONDS) return null;

  const nbf = payload["nbf"];
  if (nbf !== undefined && (typeof nbf !== "number" || !Number.isInteger(nbf) || nbf > nowSeconds + CLOCK_SKEW_SECONDS)) return null;

  const iat = payload["iat"];
  if (iat !== undefined && (typeof iat !== "number" || !Number.isInteger(iat) || iat > nowSeconds + CLOCK_SKEW_SECONDS)) return null;

  if (config.issuer && payload["iss"] !== config.issuer) return null;
  if (config.audience && !audienceMatches(payload["aud"], config.audience)) return null;

  const subject = payload[config.subjectClaim];
  if (typeof subject !== "string" || subject.trim().length === 0 || subject.length > 200) return null;
  return { sub: subject };
}

function audienceMatches(value: unknown, expected: string): boolean {
  if (typeof value === "string") return value === expected;
  return Array.isArray(value) && value.some((item) => item === expected);
}
