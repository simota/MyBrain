import { describe, expect, test } from 'vitest';
import { claudeMcpAddCommand, maskToken, resolveMcpSetupGuide } from './mcpSetup';

describe('resolveMcpSetupGuide', () => {
  test('uses the desktop endpoint and token when MCP is enabled', () => {
    expect(
      resolveMcpSetupGuide({ desktopMode: true, mcp: { enabled: true, endpointUrl: 'http://127.0.0.1:48787/mcp', token: 'mybrain-mcp-abc' } }, 'unused'),
    ).toEqual({ mode: 'desktop', endpointUrl: 'http://127.0.0.1:48787/mcp', token: 'mybrain-mcp-abc' });
  });

  test('tells a disabled desktop MCP apart from a failed local API', () => {
    expect(resolveMcpSetupGuide({ desktopMode: true, mcp: { enabled: false } }, '')).toEqual({ mode: 'desktop-unavailable', reason: 'disabled' });
    expect(resolveMcpSetupGuide({ desktopMode: true, mcp: { enabled: false }, startupError: 'x' }, '')).toEqual({ mode: 'desktop-unavailable', reason: 'startup-error' });
  });

  test('points the browser build at the API base URL', () => {
    expect(resolveMcpSetupGuide(null, 'http://localhost:8787/')).toEqual({ mode: 'server', endpointUrl: 'http://localhost:8787/mcp' });
  });
});

test('builds the Claude Code registration command', () => {
  expect(claudeMcpAddCommand('http://127.0.0.1:48787/mcp', 't')).toBe(
    'claude mcp add --transport http mybrain --scope local http://127.0.0.1:48787/mcp --header "Authorization: Bearer t"',
  );
});

test('keeps only the ends of a token visible', () => {
  expect(maskToken('mybrain-mcp-0123456789')).toBe('mybr••••••••6789');
  expect(maskToken('short')).toBe('•••••');
});
