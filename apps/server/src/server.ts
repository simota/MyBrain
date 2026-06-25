import { serve, type ServerType } from "@hono/node-server";
import { createAIProvider } from "./aiProvider.js";
import { createApp, resolveAllowedOrigins, type AppOptions } from "./app.js";
import { resolveMcpServerOptions } from "./mcp.js";

export interface LocalApiOptions {
  env?: NodeJS.ProcessEnv;
  host?: string;
  port?: number;
  appOptions?: AppOptions;
}

export interface LocalApiHandle {
  baseUrl: string;
  host: string;
  port: number;
  close: () => Promise<void>;
}

function parsePort(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 65535 ? parsed : fallback;
}

function closeServer(server: ServerType): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error?: Error) => {
      if (error) {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

export function startLocalApi(options: LocalApiOptions = {}): Promise<LocalApiHandle> {
  const env = options.env ?? process.env;
  const host = options.host ?? env["HOST"] ?? "127.0.0.1";
  const defaultPort = env["IDEAMAP_DESKTOP_MODE"] === "true" ? 0 : 8787;
  const port = options.port ?? parsePort(env["PORT"], defaultPort);
  const appOptions: AppOptions = {
    ...options.appOptions,
    allowedOrigins: options.appOptions?.allowedOrigins ?? resolveAllowedOrigins(env),
    mcp: options.appOptions?.mcp ?? resolveMcpServerOptions(env)
  };
  const app = createApp(createAIProvider(env), appOptions);

  return new Promise((resolve, reject) => {
    const server = serve({ fetch: app.fetch, hostname: host, port }, (info) => {
      const actualHost = info.address === "::" ? host : String(info.address);
      resolve({
        baseUrl: `http://${actualHost}:${info.port}`,
        host: actualHost,
        port: info.port,
        close: () => closeServer(server)
      });
    });
    server.once("error", reject);
  });
}
