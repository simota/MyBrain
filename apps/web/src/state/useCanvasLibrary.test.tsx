import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useCanvasLibrary } from './useCanvasLibrary';

describe('useCanvasLibrary', () => {
  beforeEach(() => {
    delete window.__IDEAMAP_DESKTOP__;
    vi.stubEnv('VITE_API_BASE_URL', 'http://example.test');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test('returns create status to failed when the created map cannot be loaded', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const requestUrl = String(url);
      const method = init?.method ?? 'GET';
      if (requestUrl === 'http://example.test/v1/maps' && method === 'GET') {
        return new Response(JSON.stringify({ maps: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (requestUrl === 'http://example.test/v1/maps' && method === 'POST') {
        return new Response(JSON.stringify({
          map: {
            id: 'map-db-1',
            title: '無題のキャンバス',
            revision: 1,
            updated_at: '2026-06-25T00:00:00.000Z',
          },
        }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (requestUrl === 'http://example.test/v1/maps/map-db-1' && method === 'GET') {
        return new Response('not json', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result, unmount } = renderHook(() => useCanvasLibrary());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      'http://example.test/v1/maps',
      expect.objectContaining({ method: 'GET' }),
    ));

    act(() => {
      result.current.createCanvas();
    });

    await waitFor(() => expect(result.current.syncStatusById.__library).toBe('failed'));
    expect(result.current.canCreateCanvas).toBe(true);

    unmount();
  });
});
