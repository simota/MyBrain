import type { Context } from "hono";

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  error_code: string;
  request_id: string;
}

export function problem(
  c: Context,
  status: 400 | 401 | 403 | 404 | 409 | 429 | 500 | 502,
  errorCode: string,
  title: string,
  detail: string
): Response {
  const requestId = c.get("requestId") as string | undefined;
  const body: ProblemDetails = {
    type: `https://ideamap.local/problems/${errorCode.toLowerCase()}`,
    title,
    status,
    detail,
    instance: c.req.path,
    error_code: errorCode,
    request_id: requestId ?? "unknown"
  };
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/problem+json"
    }
  });
}
