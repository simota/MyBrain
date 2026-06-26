import { beforeEach, describe, expect, test, vi } from 'vitest';
import { HttpPersistenceClient, configurePersistenceAuthTokenProvider, createPersistenceClient, getBrowserAuthToken, getLocalPersistenceSubject, resolvePersistenceBaseUrl } from './persistence';

describe('HttpPersistenceClient', () => {
  beforeEach(() => {
    localStorage.clear();
    delete window.__IDEAMAP_DESKTOP__;
    configurePersistenceAuthTokenProvider(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test('imports a local draft with the stable browser subject header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ map_id: 'map-db-1' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787/', () => 'subject-1');

    const result = await client.importLocalDraft({ draft: { version: 1 } });

    expect(result).toEqual({ status: 'ok', remote: { mapId: 'map-db-1' } });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:8787/v1/maps:import-local-draft',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ideamap-subject': 'subject-1' },
      }),
    );
  });

  test('sends a stable import id for idempotent local draft imports', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ map_id: 'map-db-1', revision: 1 }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'subject-1');

    const result = await client.importLocalDraft({ draft: { version: 1 }, importId: 'local-canvas-1' });

    expect(result).toEqual({ status: 'ok', remote: { mapId: 'map-db-1', revision: 1 } });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      draft: { version: 1 },
      import_id: 'local-canvas-1',
    });
  });

  test('uses bearer auth instead of the fallback subject header when a token is available', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ map_id: 'map-db-1' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'fallback-subject', () => 'signed-token');

    const result = await client.importLocalDraft({ draft: { version: 1 } });

    expect(result.status).toBe('ok');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:8787/v1/maps:import-local-draft',
      expect.objectContaining({
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer signed-token' },
      }),
    );
  });

  test('updates an existing remote map without retrying failed mutations', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ map: { id: 'map-db-1', revision: 3 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'subject-1');

    const result = await client.saveMap({ mapId: 'map-db-1', draft: { version: 1 }, expectedRevision: 2 });

    expect(result).toEqual({ status: 'ok', remote: { mapId: 'map-db-1', revision: 3 } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/v1/maps/map-db-1', expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify({ draft: { version: 1 }, expected_revision: 2 }),
    }));
  });

  test('reports stale remote map saves as conflicts', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 409 }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'subject-1');

    await expect(client.saveMap({ mapId: 'map-db-1', draft: { version: 1 }, expectedRevision: 1 })).resolves.toEqual({ status: 'conflict' });
  });

  test('updates the desktop current map context endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787/', () => 'subject-1');

    await expect(client.setCurrentMapContext({
      mapId: '22222222-2222-4222-8222-222222222222',
      revision: 3,
      title: '営業支援',
      selectedNodeId: 'customer-1',
      selectedNodeLabel: '営業責任者',
      selectedNodeDescription: '見積もり前の情報整理',
      selectedNodeMarkdownBody: '### メモ',
      selectedNodePosition: { left: '75%', top: '60%' },
      nodeCount: 4,
      updatedAt: '2026-06-25T00:00:00.000Z',
    })).resolves.toEqual({ status: 'ok' });

    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:8787/v1/desktop/current-map-context',
      expect.objectContaining({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-ideamap-subject': 'subject-1' },
      }),
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      mapId: '22222222-2222-4222-8222-222222222222',
      revision: 3,
      title: '営業支援',
      selectedNodeId: 'customer-1',
      selectedNodeLabel: '営業責任者',
      selectedNodeDescription: '見積もり前の情報整理',
      selectedNodeMarkdownBody: '### メモ',
      selectedNodePosition: { left: '75%', top: '60%' },
      nodeCount: 4,
      updatedAt: '2026-06-25T00:00:00.000Z',
    });
  });

  test('creates a remote map from the wrapped API response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        map: {
          id: 'map-db-1',
          title: '無題のキャンバス',
          revision: 1,
          updated_at: '2026-06-25T00:00:00.000Z',
        },
      }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'subject-1');

    await expect(client.createMap({ title: '無題のキャンバス' })).resolves.toEqual({
      status: 'ok',
      map: {
        id: 'map-db-1',
        title: '無題のキャンバス',
        revision: 1,
        updatedAt: '2026-06-25T00:00:00.000Z',
      },
    });
  });

  test('restores persisted node layout and UI metadata as canvas draft fields', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        map: {
          id: 'map-db-1',
          title: '営業支援',
          selected_node_id: 'node-db-1',
          selected_prompt_action_id: 'customer_profile',
          revision: 2,
          updated_at: '2026-06-25T00:00:00.000Z',
        },
        nodes: [{
          id: 'node-db-1',
          local_id: 'customer-1',
          parent_id: null,
          label: '営業責任者',
          type: 'CUSTOMER',
          state: 'EDITED',
          description: '見積もり前の情報整理',
          rich_content_json: {
            body: '### メモ',
            updatedAt: '2026-06-25T00:00:00.000Z',
            displayLabel: '責任者',
            tone: 'blue',
            icon: 'target',
            subitems: ['見積もり準備'],
          },
          position_x: 75,
          position_y: 60,
          created_by: 'AI',
          confidence: 'LOW',
          evidence_level: 'ASSUMPTION',
        }],
        edges: [],
        node_comments: [],
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'subject-1');

    const result = await client.getMap({ mapId: 'map-db-1' });

    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    expect(result.draft.nodes[0]).toMatchObject({
      id: 'customer-1',
      position: { left: '75%', top: '60%' },
      displayLabel: '責任者',
      tone: 'blue',
      icon: 'target',
      subitems: ['見積もり準備'],
      markdownContent: { body: '### メモ' },
    });
  });

  test('subscribes to map change events from the API base URL', () => {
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
    vi.stubGlobal('EventSource', MockEventSource as unknown as typeof EventSource);
    const client = new HttpPersistenceClient('http://localhost:8787/', () => 'subject-1');
    const onChange = vi.fn();

    const unsubscribe = client.subscribeMapChanges(onChange);
    const listener = listeners.get('maps_changed')?.[0];
    if (typeof listener === 'function') {
      listener(new MessageEvent('maps_changed', {
        data: JSON.stringify({
          type: 'maps_changed',
          id: 7,
          reason: 'mcp:add_node_comment',
          map_id: '22222222-2222-4222-8222-222222222222',
          revision: 4,
        }),
      }));
    }
    unsubscribe();

    expect(MockEventSource.instances[0]?.url).toBe('http://localhost:8787/v1/maps/events');
    expect(onChange).toHaveBeenCalledWith({
      type: 'maps_changed',
      id: 7,
      reason: 'mcp:add_node_comment',
      map_id: '22222222-2222-4222-8222-222222222222',
      revision: 4,
    });
    expect(MockEventSource.instances[0]?.close).toHaveBeenCalledTimes(1);
  });

  test('uses the stable local persistence subject', () => {
    const first = getLocalPersistenceSubject();
    const second = getLocalPersistenceSubject();

    expect(first).toBe('local|default');
    expect(second).toBe(first);
  });

  test('reads the browser auth token from the dev env fallback', async () => {
    vi.stubEnv('VITE_IDEAMAP_DEV_AUTH_TOKEN', 'env-token');

    await expect(getBrowserAuthToken()).resolves.toBe('env-token');
  });

  test('reads a configured session token provider before browser storage', async () => {
    localStorage.setItem('ideamap.auth-token.v1', 'stored-token');
    configurePersistenceAuthTokenProvider(() => 'session-token');

    await expect(getBrowserAuthToken()).resolves.toBe('session-token');

    configurePersistenceAuthTokenProvider(null);
  });

  test('uses the desktop runtime API URL ahead of the browser default', async () => {
    window.__IDEAMAP_DESKTOP__ = { desktopMode: true, apiBaseUrl: 'http://127.0.0.1:49152' };
    expect(resolvePersistenceBaseUrl()).toBe('http://127.0.0.1:49152');

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ map_id: 'map-db-1' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    await createPersistenceClient()?.importLocalDraft({ draft: { version: 1 } });

    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:49152/v1/maps:import-local-draft',
      expect.any(Object),
    );
  });

  test('does not create a desktop API client when the runtime API URL is unavailable', () => {
    window.__IDEAMAP_DESKTOP__ = { desktopMode: true };

    expect(resolvePersistenceBaseUrl()).toBe('');
    expect(createPersistenceClient()).toBeNull();
  });
});
