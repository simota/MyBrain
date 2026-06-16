import type { MiddlewareHandler } from "hono";
import { randomUUID } from "node:crypto";
import { problem } from "./errors.js";

type Bucket = {
  count: number;
  resetAt: number;
};

const buckets = new Map<string, Bucket>();

export const requestContext: MiddlewareHandler = async (c, next) => {
  const requestId = c.req.header("x-request-id") ?? randomUUID();
  c.set("requestId", requestId);
  c.set("startedAt", Date.now());
  c.header("x-request-id", requestId);
  await next();
};

export const safeAccessLog: MiddlewareHandler = async (c, next) => {
  await next();
  const startedAt = c.get("startedAt") as number | undefined;
  const latencyMs = startedAt ? Date.now() - startedAt : 0;
  const requestId = c.get("requestId") as string | undefined;
  console.info(
    JSON.stringify({
      request_id: requestId ?? "unknown",
      action: c.req.method,
      path: c.req.path,
      status: c.res.status,
      latency_ms: latencyMs
    })
  );
};

export function rateLimit(limit = 30, windowMs = 60_000): MiddlewareHandler {
  return async (c, next) => {
    const now = Date.now();
    const forwardedFor = c.req.header("x-forwarded-for");
    const key = forwardedFor?.split(",")[0]?.trim() || "local";
    const current = buckets.get(key);
    if (!current || current.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      await next();
      return;
    }
    if (current.count >= limit) {
      c.header("Retry-After", String(Math.ceil((current.resetAt - now) / 1000)));
      return problem(c, 429, "RATE_LIMITED", "Too Many Requests", "The AI route rate limit was exceeded.");
    }
    current.count += 1;
    await next();
  };
}
