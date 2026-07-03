import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useCanvasLibrary } from './useCanvasLibrary';

describe('useCanvasLibrary', () => {
  beforeEach(() => {
    localStorage.clear();
    delete window.__IDEAMAP_DESKTOP__;
    vi.stubEnv('VITE_API_BASE_URL', 'http://example.test');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test('creates a local canvas and marks remote sync failed when the DB import fails', async () => {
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

    let createdId = '';
    act(() => {
      createdId = result.current.createCanvas();
    });

    await waitFor(() => expect(result.current.activeCanvasId).toBe(createdId));
    expect(result.current.activeDraft?.hasStarted).toBe(false);
    await waitFor(() => expect(result.current.syncStatusById[createdId]).toBe('failed'));
    expect(result.current.canCreateCanvas).toBe(true);

    unmount();
  });

  test('discards a pending new canvas when theme creation is canceled', async () => {
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const requestUrl = String(url);
      const method = init?.method ?? 'GET';
      if (requestUrl === 'http://example.test/v1/maps' && method === 'GET') {
        return new Response(JSON.stringify({ maps: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 503 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { result, unmount } = renderHook(() => useCanvasLibrary());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      'http://example.test/v1/maps',
      expect.objectContaining({ method: 'GET' }),
    ));

    let createdId = '';
    act(() => {
      createdId = result.current.createCanvas();
    });

    await waitFor(() => expect(result.current.activeCanvasIsPending).toBe(true));
    expect(result.current.canvases.some((canvas) => canvas.id === createdId)).toBe(true);

    await act(async () => {
      await result.current.cancelActiveCanvasCreation();
    });

    expect(result.current.activeCanvasId).toBeNull();
    expect(result.current.activeDraft).toBeNull();
    expect(result.current.activeCanvasIsPending).toBe(false);
    expect(result.current.canvases.some((canvas) => canvas.id === createdId)).toBe(false);
    expect(localStorage.getItem(`ideamap.canvas.${createdId}.v1`)).toBeNull();

    unmount();
  });

  test('keeps the latest MCP map change payload from the event stream', async () => {
    const listeners = new Map<string, EventListenerOrEventListenerObject[]>();
    class MockEventSource {
      static instances: MockEventSource[] = [];
      close = vi.fn();

      constructor(readonly url: string) {
        MockEventSource.instances.push(this);
      }

      addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
        listeners.set(type, [...(listeners.get(type) ?? []), listener]);
      }
    }
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ maps: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('EventSource', MockEventSource as unknown as typeof EventSource);

    const { result, unmount } = renderHook(() => useCanvasLibrary());
    await waitFor(() => expect(MockEventSource.instances[0]?.url).toBe('http://example.test/v1/maps/events'));

    act(() => {
      const listener = listeners.get('maps_changed')?.[0];
      if (typeof listener === 'function') {
        listener(new MessageEvent('maps_changed', {
          data: JSON.stringify({
            type: 'maps_changed',
            id: 9,
            reason: 'mcp:add_node_comment',
            map_id: 'map-db-1',
            revision: 5,
          }),
        }));
      }
    });

    await waitFor(() =>
      expect(result.current.lastMcpMapChange).toEqual({
        type: 'maps_changed',
        id: 9,
        reason: 'mcp:add_node_comment',
        map_id: 'map-db-1',
        revision: 5,
      }),
    );

    unmount();
    expect(MockEventSource.instances[0]?.close).toHaveBeenCalledTimes(1);
  });
});
