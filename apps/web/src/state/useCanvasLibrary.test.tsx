import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useCanvasLibrary } from './useCanvasLibrary';
import { makeRootNode } from '../data/seed';
import type { LocalIdeaMapDraft } from '../lib/persistence';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function draft(title = '編集前'): LocalIdeaMapDraft {
  return { version: 1, hasStarted: true, theme: title, nodes: [makeRootNode(title)], connections: [], nodeComments: [], selectedNodeId: 'root', selectedPromptActionId: 'customer_profile' };
}

function remoteDocument(title = '編集前', revision = 1) {
  return { map: { id: 'remote-1', title, revision }, nodes: [{ id: 'db-root', local_id: 'root', label: title, type: 'root', created_by: 'user' }], edges: [], node_comments: [] };
}

function seedRemoteCanvas() {
  localStorage.setItem('ideamap.canvas.local-1.v1', JSON.stringify(draft()));
  localStorage.setItem('ideamap.canvas-index.v1', JSON.stringify({ canvases: [{ id: 'local-1', title: '編集前', remoteMapId: 'remote-1', remoteRevision: 1 }] }));
}

const jsonResponse = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('useCanvasLibrary', () => {
  beforeEach(() => {
    localStorage.clear();
    delete window.__IDEAMAP_DESKTOP__;
    vi.stubEnv('VITE_API_BASE_URL', 'http://example.test');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test('marks a saved map that is still a lone untitled root as unstarted', () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ maps: [] })));
    localStorage.setItem('ideamap.canvas.empty-1.v1', JSON.stringify(draft('無題のキャンバス')));
    localStorage.setItem('ideamap.canvas.named-1.v1', JSON.stringify(draft('集客の仮説')));
    localStorage.setItem('ideamap.canvas-index.v1', JSON.stringify({ canvases: [{ id: 'empty-1', title: '無題のキャンバス' }, { id: 'named-1', title: '集客の仮説' }] }));
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    expect(result.current.branchPreview('empty-1')).toMatchObject({ unstarted: true });
    expect(result.current.branchPreview('named-1')).toEqual({ labels: [], total: 0 });
    unmount();
  });

  test('preserves edits and the local id when an initial import finishes late', async () => {
    const imported = deferred<Response>();
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith(':import-local-draft')) return imported.promise;
      if (init?.method === 'PUT') return Promise.resolve(jsonResponse({ map: { id: 'remote-1', revision: 2 } }));
      return Promise.resolve(jsonResponse({ maps: [] }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    let id = '';
    act(() => { id = result.current.createCanvas(); });
    // The map is first sent when its theme is written; the edit after it lands while that import is out.
    act(() => result.current.recordActiveDraft(draft('最初のテーマ')));
    act(() => result.current.recordActiveDraft(draft('編集中のテーマ')));
    await act(async () => imported.resolve(jsonResponse({ map_id: 'remote-1', revision: 1 })));
    expect(result.current.activeCanvasId).toBe(id);
    expect(result.current.activeDraft?.theme).toBe('編集中のテーマ');
    expect(result.current.activeDraft?.hasStarted).toBe(true);
    expect(JSON.parse(localStorage.getItem(`ideamap.canvas.${id}.v1`)!)).toMatchObject({ theme: '編集中のテーマ' });
    const saved = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(saved?.[1]?.body as string)).toMatchObject({ expected_revision: 1, draft: { theme: '編集中のテーマ' } });
    unmount();
  });

  test('preserves the original import payload after a lost response and saves later edits', async () => {
    let attempts = 0;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith(':import-local-draft')) return ++attempts === 1 ? new Response('{}', { status: 503 }) : jsonResponse({ map_id: 'remote-1', revision: 1 });
      if (init?.method === 'PUT') return jsonResponse({ map: { id: 'remote-1', revision: 2 } });
      return jsonResponse({ maps: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    let id = '';
    act(() => { id = result.current.createCanvas(); });
    act(() => result.current.recordActiveDraft(draft('最初のテーマ')));
    await waitFor(() => expect(result.current.syncStatusById[id]).toBe('failed'));
    act(() => result.current.recordActiveDraft(draft('応答消失後の編集')));
    await act(async () => result.current.syncActiveCanvas());
    const imports = fetchMock.mock.calls.filter(([url]) => url.endsWith(':import-local-draft'));
    expect(JSON.parse(imports[1]![1]!.body as string)).toEqual(JSON.parse(imports[0]![1]!.body as string));
    const saved = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT');
    expect(JSON.parse(saved?.[1]?.body as string)).toMatchObject({ expected_revision: 1, draft: { theme: '応答消失後の編集' } });
    expect(result.current.activeDraft?.theme).toBe('応答消失後の編集');
    expect(result.current.syncStatusById[id]).toBe('synced');
    unmount();
  });

  test('retains a conflicting draft across refresh, retry and restart without overwriting the remote map', async () => {
    seedRemoteCanvas();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') return new Response('{}', { status: 409 });
      if (url.endsWith('/v1/maps')) return jsonResponse({ maps: [{ id: 'remote-1', title: '外部編集', revision: 2 }] });
      return jsonResponse(remoteDocument('外部編集', 2));
    });
    vi.stubGlobal('fetch', fetchMock);
    const first = renderHook(() => useCanvasLibrary());
    await waitFor(() => expect(first.result.current.syncStatusById['local-1']).toBe('conflict'));
    await act(async () => first.result.current.openCanvas('local-1'));
    const version = first.result.current.activeDraftVersion;
    act(() => first.result.current.recordActiveDraft(draft('残す編集')));
    await act(async () => first.result.current.syncActiveCanvas());
    await act(async () => window.dispatchEvent(new Event('online')));
    expect(fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
    expect(first.result.current.activeDraftVersion).toBe(version);
    expect(first.result.current.activeDraft?.theme).toBe('残す編集');
    first.unmount();
    const second = renderHook(() => useCanvasLibrary());
    await act(async () => second.result.current.openCanvas('local-1'));
    expect(second.result.current.activeDraft?.theme).toBe('残す編集');
    expect(second.result.current.activeCanvas?.remoteRevision).toBe(1);
    second.unmount();
  });

  test('ignores a GET response that predates a completed local save', async () => {
    seedRemoteCanvas();
    const index = JSON.parse(localStorage.getItem('ideamap.canvas-index.v1')!);
    index.canvases[0].dirty = false;
    localStorage.setItem('ideamap.canvas-index.v1', JSON.stringify(index));
    const loaded = deferred<Response>();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') return jsonResponse({ map: { id: 'remote-1', revision: 2 } });
      if (url.endsWith('/v1/maps')) return jsonResponse({ maps: [{ id: 'remote-1', title: '編集前', revision: 1 }] });
      return loaded.promise;
    });
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    await act(async () => result.current.openCanvas('local-1'));
    act(() => result.current.recordActiveDraft(draft('保存済みの最新編集')));
    await act(async () => result.current.syncActiveCanvas());
    await act(async () => loaded.resolve(jsonResponse(remoteDocument())));
    expect(result.current.activeDraft?.theme).toBe('保存済みの最新編集');
    expect(result.current.activeCanvas?.remoteRevision).toBe(2);
    expect(result.current.activeDraftVersion).toBe(0);
    unmount();
  });

  test('does not duplicate a canvas when a preexisting refresh sees an in-flight import', async () => {
    const listed = deferred<Response>();
    const imported = deferred<Response>();
    const fetchMock = vi.fn((url: string) => {
      if (url.endsWith('/v1/maps')) return listed.promise;
      if (url.endsWith(':import-local-draft')) return imported.promise;
      return Promise.resolve(jsonResponse(remoteDocument('無題のキャンバス')));
    });
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('http://example.test/v1/maps', expect.anything()));
    let id = '';
    act(() => { id = result.current.createCanvas(); });
    act(() => result.current.recordActiveDraft(draft('無題のキャンバス')));
    await act(async () => listed.resolve(jsonResponse({ maps: [{ id: 'remote-1', title: '無題のキャンバス', revision: 1 }] })));
    expect(result.current.canvases.map((entry) => entry.id)).toEqual([id]);
    await act(async () => imported.resolve(jsonResponse({ map_id: 'remote-1', revision: 1 })));
    expect(result.current.canvases).toHaveLength(1);
    unmount();
  });

  test('matches a remote import to its stable local id even after its response was lost', async () => {
    let importId: string | undefined;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith(':import-local-draft')) {
        importId = JSON.parse(init!.body as string).import_id;
        return new Response('{}', { status: 503 });
      }
      if (url.endsWith('/v1/maps')) return jsonResponse({ maps: importId ? [{ id: 'remote-1', title: '無題のキャンバス', revision: 1, import_client_id: importId }] : [] });
      return jsonResponse(remoteDocument('無題のキャンバス'));
    }));
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    let id = '';
    act(() => { id = result.current.createCanvas(); });
    act(() => result.current.recordActiveDraft(draft('無題のキャンバス')));
    await waitFor(() => expect(result.current.syncStatusById[id]).toBe('failed'));
    await act(async () => window.dispatchEvent(new Event('online')));
    expect(result.current.canvases.map((entry) => entry.id)).toEqual([id]);
    unmount();
  });

  test('keeps unsaved edits across home refresh and reopen', async () => {
    seedRemoteCanvas();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') return new Response('{}', { status: 503 });
      if (url.endsWith('/v1/maps')) return jsonResponse({ maps: [{ id: 'remote-1', title: '編集前', revision: 1 }] });
      return jsonResponse(remoteDocument());
    }));
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    await act(async () => { await Promise.resolve(); });
    await act(async () => result.current.openCanvas(result.current.canvases[0]!.id));
    const id = result.current.activeCanvasId!;
    act(() => result.current.recordActiveDraft(draft('未保存の編集')));
    await act(async () => result.current.goHome());
    await act(async () => result.current.openCanvas(id));
    expect(result.current.activeDraft?.theme).toBe('未保存の編集');
    expect(JSON.parse(localStorage.getItem(`ideamap.canvas.${id}.v1`)!)).toMatchObject({ theme: '未保存の編集' });
    unmount();
  });

  test('never stores or sends a new map whose theme was not written', async () => {
    const fetchMock = vi.fn(async (_url: string) => jsonResponse({ maps: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const first = renderHook(() => useCanvasLibrary());
    act(() => { first.result.current.createCanvas(); });
    await act(async () => window.dispatchEvent(new Event('online')));
    // Leaving the "new map" form by closing or reloading the page.
    first.unmount();
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith(':import-local-draft'))).toBe(false);
    const second = renderHook(() => useCanvasLibrary());
    expect(second.result.current.canvases).toHaveLength(0);
    second.unmount();
  });

  test('deletes an import that succeeds after the new map was deleted', async () => {
    const imported = deferred<Response>();
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith(':import-local-draft')) return imported.promise;
      if (init?.method === 'DELETE') return Promise.resolve(jsonResponse({ status: 'ok' }));
      return Promise.resolve(jsonResponse({ maps: [] }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    let id = '';
    act(() => { id = result.current.createCanvas(); });
    act(() => result.current.recordActiveDraft(draft('すぐ消すテーマ')));
    await act(async () => result.current.deleteCanvas(id));
    await act(async () => imported.resolve(jsonResponse({ map_id: 'remote-1', revision: 1 })));
    expect(fetchMock).toHaveBeenCalledWith('http://example.test/v1/maps/remote-1', expect.objectContaining({ method: 'DELETE' }));
    expect(result.current.canvases).toHaveLength(0);
    unmount();
  });

  test('retries a failed local import when connectivity returns', async () => {
    let available = false;
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith(':import-local-draft')) return available ? jsonResponse({ map_id: 'remote-1', revision: 1 }) : new Response('{}', { status: 503 });
      if (available && url.endsWith('/v1/maps')) return jsonResponse({ maps: [{ id: 'remote-1', title: '無題のキャンバス', revision: 1 }] });
      return available ? jsonResponse(remoteDocument('無題のキャンバス')) : jsonResponse({ maps: [] });
    }));
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    let id = '';
    act(() => { id = result.current.createCanvas(); });
    act(() => result.current.recordActiveDraft(draft('無題のキャンバス')));
    await waitFor(() => expect(result.current.syncStatusById[id]).toBe('failed'));
    available = true;
    await act(async () => window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(result.current.canvases[0]?.remoteMapId).toBe('remote-1'));
    unmount();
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
    act(() => result.current.recordActiveDraft(draft('DBに送れないテーマ')));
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

  test('keeps the latest MCP map change payload from the authenticated event stream', async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } });
    const fetchMock = vi.fn(async (url: string) => url.endsWith('/events')
      ? new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
      : jsonResponse({ maps: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    await act(async () => {
      stream.enqueue(new TextEncoder().encode('event: maps_changed\ndata: {"type":"maps_changed","id":9,"reason":"mcp:add_node_comment","map_id":"map-db-1","revision":5}\n\n'));
    });
    await waitFor(() => expect(result.current.lastMcpMapChange).toEqual({
      type: 'maps_changed', id: 9, reason: 'mcp:add_node_comment', map_id: 'map-db-1', revision: 5,
    }));
    unmount();
  });
});
