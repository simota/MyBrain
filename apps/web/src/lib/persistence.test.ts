import { beforeEach, describe, expect, test, vi } from 'vitest';
import { HttpPersistenceClient, getLocalPersistenceSubject } from './persistence';

describe('HttpPersistenceClient', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  test('imports a local draft with the stable browser subject header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ project_id: 'project-db-1', map_id: 'map-db-1' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787/', () => 'subject-1');

    const result = await client.importLocalDraft({ draft: { version: 1 }, projectTitle: '製造業AI' });

    expect(result).toEqual({ status: 'ok', remote: { projectId: 'project-db-1', mapId: 'map-db-1' } });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:8787/v1/maps:import-local-draft',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-ideamap-subject': 'subject-1' },
      }),
    );
  });

  test('updates an existing remote map without retrying failed mutations', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ map: { id: 'map-db-1', project_id: 'project-db-1' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'subject-1');

    const result = await client.saveMap({ mapId: 'map-db-1', draft: { version: 1 } });

    expect(result).toEqual({ status: 'ok', remote: { projectId: 'project-db-1', mapId: 'map-db-1' } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/v1/maps/map-db-1', expect.objectContaining({ method: 'PUT' }));
  });

  test('stores a non-secret local subject once per browser', () => {
    const first = getLocalPersistenceSubject();
    const second = getLocalPersistenceSubject();

    expect(first).toMatch(/^local-/);
    expect(second).toBe(first);
  });
});
