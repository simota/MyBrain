import { getDesktopRuntimeConfig, type DesktopRuntimeConfig } from './desktopRuntime';
import { resolvePersistenceBaseUrl } from './persistence';

export const MCP_SERVER_NAME = 'mybrain';
export const MCP_TOKEN_PLACEHOLDER = 'YOUR_TOKEN';

export type McpSetupGuide =
  | { mode: 'desktop'; endpointUrl: string; token: string }
  | { mode: 'desktop-unavailable'; reason: 'disabled' | 'startup-error' }
  | { mode: 'server'; endpointUrl: string };

export function claudeMcpAddCommand(endpointUrl: string, token: string): string {
  return `claude mcp add --transport http ${MCP_SERVER_NAME} --scope local ${endpointUrl} --header "Authorization: Bearer ${token}"`;
}

export function claudeDesktopConfig(endpointUrl: string, token: string): string {
  const server = {
    command: 'npx',
    args: ['-y', 'mcp-remote', endpointUrl, '--header', 'Authorization:${AUTH_HEADER}'],
    env: { AUTH_HEADER: `Bearer ${token}` },
  };
  return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: server } }, null, 2);
}

export function serverStartCommand(token: string): string {
  return `MYBRAIN_MCP_ENABLED=true MYBRAIN_MCP_TOKEN=${token} npm run server:dev`;
}

export function maskToken(token: string): string {
  return token.length <= 8 ? '•'.repeat(token.length) : `${token.slice(0, 4)}${'•'.repeat(8)}${token.slice(-4)}`;
}

export function resolveMcpSetupGuide(
  desktop: DesktopRuntimeConfig | null = getDesktopRuntimeConfig(),
  browserBaseUrl: string = resolvePersistenceBaseUrl(),
): McpSetupGuide {
  if (!desktop?.desktopMode) return { mode: 'server', endpointUrl: `${browserBaseUrl.replace(/\/$/, '')}/mcp` };
  if (desktop.mcp?.enabled && desktop.mcp.endpointUrl && desktop.mcp.token) {
    return { mode: 'desktop', endpointUrl: desktop.mcp.endpointUrl, token: desktop.mcp.token };
  }
  return { mode: 'desktop-unavailable', reason: desktop.startupError ? 'startup-error' : 'disabled' };
}
