import { beforeEach, describe, expect, test, vi } from 'vitest';
import { HttpPersistenceClient, configurePersistenceAuthTokenProvider, createPersistenceClient, getBrowserAuthToken, getLocalPersistenceSubject, resolvePersistenceBaseUrl } from './persistence';

describe('HttpPersistenceClient', () => {
  beforeEach(() => {
    localStorage.clear();
    delete window.__IDEAMAP_DESKTOP__;
    configurePersistenceAuthTokenProvider(null);
    vi.restoreAllMocks();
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

  test('stores a non-secret local subject once per browser', () => {
    const first = getLocalPersistenceSubject();
    const second = getLocalPersistenceSubject();

    expect(first).toMatch(/^local-/);
    expect(second).toBe(first);
  });

  test('reads the browser auth token from local storage before dev env fallback', async () => {
    vi.stubEnv('VITE_IDEAMAP_DEV_AUTH_TOKEN', 'env-token');
    localStorage.setItem('ideamap.auth-token.v1', ' stored-token ');

    await expect(getBrowserAuthToken()).resolves.toBe('stored-token');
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

  test('fails closed in desktop mode when the runtime API URL is unavailable', () => {
    window.__IDEAMAP_DESKTOP__ = { desktopMode: true };

    expect(resolvePersistenceBaseUrl()).toBe('');
    expect(createPersistenceClient()).toBeNull();
  });
});
