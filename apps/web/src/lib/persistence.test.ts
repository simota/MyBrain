import { beforeEach, describe, expect, test, vi } from 'vitest';
import { HttpPersistenceClient, configurePersistenceAuthTokenProvider, getBrowserAuthToken, getLocalPersistenceSubject } from './persistence';

describe('HttpPersistenceClient', () => {
  beforeEach(() => {
    localStorage.clear();
    configurePersistenceAuthTokenProvider(null);
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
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

  test('sends a stable import id for idempotent local draft imports', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ project_id: 'project-db-1', map_id: 'map-db-1', revision: 1 }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'subject-1');

    const result = await client.importLocalDraft({ draft: { version: 1 }, projectTitle: '製造業AI', importId: 'local-canvas-1' });

    expect(result).toEqual({ status: 'ok', remote: { projectId: 'project-db-1', mapId: 'map-db-1', revision: 1 } });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toEqual({
      draft: { version: 1 },
      projectTitle: '製造業AI',
      import_id: 'local-canvas-1',
    });
  });

  test('uses bearer auth instead of the fallback subject header when a token is available', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ project_id: 'project-db-1', map_id: 'map-db-1' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'fallback-subject', () => 'signed-token');

    const result = await client.importLocalDraft({ draft: { version: 1 }, projectTitle: '製造業AI' });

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
      new Response(JSON.stringify({ map: { id: 'map-db-1', project_id: 'project-db-1', revision: 3 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'subject-1');

    const result = await client.saveMap({ mapId: 'map-db-1', draft: { version: 1 }, expectedRevision: 2 });

    expect(result).toEqual({ status: 'ok', remote: { projectId: 'project-db-1', mapId: 'map-db-1', revision: 3 } });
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

  test('records markdown exports for an existing remote map', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('# export', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'subject-1');

    const result = await client.exportMap({ mapId: 'map-db-1' });

    expect(result).toEqual({ status: 'ok' });
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/v1/maps/map-db-1/export', expect.objectContaining({ method: 'GET' }));
  });

  test('lists markdown export history for an existing remote map', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ exports: [{ id: 'export-1', map_id: 'map-db-1', format: 'MARKDOWN', title: 'DB案', created_at: '2026-01-01T00:00:00.000Z' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'subject-1');

    const result = await client.listExports({ mapId: 'map-db-1' });

    expect(result).toEqual({ status: 'ok', exports: [{ id: 'export-1', mapId: 'map-db-1', format: 'MARKDOWN', title: 'DB案', createdAt: '2026-01-01T00:00:00.000Z' }] });
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/v1/maps/map-db-1/exports', expect.objectContaining({ method: 'GET' }));
  });

  test('lists persisted validation logs with local node ids', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        logs: [{
          id: 'log-1',
          map_id: 'map-db-1',
          node_id: 'node-db-1',
          node_local_id: 'root',
          target: '製造業AI',
          result_summary: '課題の強さを確認',
          created_at: '2026-01-01T00:00:00.000Z',
        }],
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'subject-1');

    const result = await client.listValidationLogs({ mapId: 'map-db-1' });

    expect(result).toEqual({
      status: 'ok',
      logs: [{
        id: 'log-1',
        mapId: 'map-db-1',
        nodeId: 'node-db-1',
        nodeLocalId: 'root',
        body: '課題の強さを確認',
        target: '製造業AI',
        createdAt: '2026-01-01T00:00:00.000Z',
      }],
    });
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/v1/maps/map-db-1/validation-logs', expect.objectContaining({ method: 'GET' }));
  });

  test('lists persisted hypothesis snapshots for panel history', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        snapshots: [{
          id: 'snapshot-1',
          map_id: 'map-db-1',
          node_id: 'node-db-1',
          node_local_id: 'root',
          who: '営業責任者',
          problem: '問い合わせ対応が重い',
          solution: '一次回答を自動化する',
          revenue: '月額',
          validation: '5社ヒアリング',
          confidence: 'MEDIUM',
          open_questions_json: ['予算はあるか'],
          created_at: '2026-01-01T00:00:00.000Z',
        }],
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'subject-1');

    const result = await client.listHypothesisSnapshots({ mapId: 'map-db-1' });

    expect(result).toEqual({
      status: 'ok',
      snapshots: [{
        id: 'snapshot-1',
        mapId: 'map-db-1',
        nodeId: 'node-db-1',
        nodeLocalId: 'root',
        revenue: '月額',
        createdAt: '2026-01-01T00:00:00.000Z',
        hypothesis: {
          who: '営業責任者',
          problem: '問い合わせ対応が重い',
          solution: '一次回答を自動化する',
          validation: '5社ヒアリング',
          confidence: 'medium',
          openQuestions: ['予算はあるか'],
        },
      }],
    });
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/v1/maps/map-db-1/hypothesis-snapshots', expect.objectContaining({ method: 'GET' }));
  });

  test('lists deleted remote maps through the deleted scope', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        maps: [{
          id: 'map-db-1',
          project_id: 'project-db-1',
          title: '削除済み案',
          revision: 4,
          updated_at: '2026-01-01T00:00:00.000Z',
        }],
      }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'subject-1');

    const result = await client.listDeletedMaps();

    expect(result).toEqual({
      status: 'ok',
      maps: [{
        remote: { projectId: 'project-db-1', mapId: 'map-db-1', revision: 4 },
        title: '削除済み案',
        updatedAt: Date.parse('2026-01-01T00:00:00.000Z'),
      }],
    });
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/v1/maps?deleted=only', expect.objectContaining({ method: 'GET' }));
  });

  test('restores remote map documents into local draft shape', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ maps: [{ id: 'map-db-1' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        map: {
          id: 'map-db-1',
          project_id: 'project-db-1',
          title: 'DB復元案',
          mode: 'DEEP_DIVE',
          selected_node_id: 'node-db-1',
          selected_prompt_action_id: 'customer_profile',
          revision: 7,
          updated_at: '2026-01-01T00:00:00.000Z',
        },
        nodes: [{
          id: 'node-db-1',
          local_id: 'root',
          parent_id: null,
          label: 'DB復元案',
          type: 'ROOT',
          state: 'CONFIRMED',
          description: '',
          position_x: 50,
          position_y: 10,
          created_by: 'USER',
          confidence: 'UNKNOWN',
          evidence_level: 'ASSUMPTION',
        }],
        edges: [],
        suggestions: [],
        node_comments: [],
      }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://localhost:8787', () => 'subject-1');

    const result = await client.restoreRemoteMaps();

    expect(result).toMatchObject({
      status: 'ok',
      maps: [{
        remote: { projectId: 'project-db-1', mapId: 'map-db-1', revision: 7 },
        title: 'DB復元案',
        draft: { theme: 'DB復元案', selectedNodeId: 'root' },
      }],
    });
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/v1/maps', expect.objectContaining({ method: 'GET' }));
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/v1/maps/map-db-1', expect.objectContaining({ method: 'GET' }));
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
});
