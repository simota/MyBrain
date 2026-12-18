import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useCanvasLibrary, type CanvasIndexEntry } from './useCanvasLibrary';
import { useIdeaMap } from './useIdeaMap';
import { CanvasStorage } from '../lib/canvasStorage';
import { MapSaveQueue, type SaveAttempt } from '../lib/mapSaveQueue';
import { HttpPersistenceClient, type LocalIdeaMapDraft, type PersistenceSyncResult } from '../lib/persistence';
import { isLocalIdeaMapDraft, MAX_DRAFT_JSON_BYTES } from '../domain/draftValidation';
import { makeRootNode } from '../data/seed';

const draft = (theme = 'test'): LocalIdeaMapDraft => ({ version: 1, hasStarted: true, theme, nodes: [makeRootNode(theme)], connections: [], nodeComments: [], selectedNodeId: 'root', selectedPromptActionId: 'customer_profile' });
const entry = (id: string): CanvasIndexEntry => ({ id, title: id, nodeCount: 1, createdAt: 1, updatedAt: 1, dirty: true });
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

beforeEach(() => { localStorage.clear(); delete window.__IDEAMAP_DESKTOP__; vi.stubEnv('VITE_API_BASE_URL', 'http://example.test'); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('draft recovery and independent tab writes', () => {
  test('keeps an oversized unsynced draft out of remote refresh and offers its original JSON', async () => {
    const invalid = draft(); invalid.nodes[0].markdownContent = { body: 'あ'.repeat(6667), updatedAt: '2020-01-01T00:00:00Z' };
    const raw = JSON.stringify(invalid);
    localStorage.setItem('ideamap.canvas.local.v1', raw);
    localStorage.setItem('ideamap.canvas-index.v1', JSON.stringify({ canvases: [{ ...entry('local'), remoteMapId: 'remote', remoteRevision: 1 }] }));
    const fetchMock = vi.fn(async (_url: string) => json({ maps: [{ id: 'remote', title: 'old', revision: 2 }] }));
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    await act(async () => result.current.openCanvas('local'));
    expect(result.current.activeCanvasId).toBeNull();
    expect(result.current.canvases[0]).toMatchObject({ dirty: true, recovery: true });
    expect(result.current.recoveries[0].raw).toBe(raw);
    expect(fetchMock.mock.calls.every(([url]) => !String(url).endsWith('/v1/maps/remote'))).toBe(true);
    expect(localStorage.getItem('ideamap.canvas.local.v1')).toBe(raw);
    const repaired = draft('repaired');
    act(() => { expect(result.current.recoverDraft(JSON.stringify(repaired)).status).toBe('ok'); });
    expect(result.current.activeDraft?.theme).toBe('repaired');
    expect(localStorage.getItem('ideamap.canvas.local.v1')).toBe(raw);
    unmount();
  });

  test('continues importing and saving when every storage write fails', async () => {
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith(':import-local-draft')) return json({ map_id: 'remote', revision: 1 });
      if (init?.method === 'PUT') return json({ map: { id: 'remote', revision: 2 } });
      return json({ maps: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    act(() => { result.current.createCanvas(); result.current.recordActiveDraft(draft('editing')); });
    // Record after React has exposed the new active id.
    act(() => result.current.recordActiveDraft(draft('editing')));
    await act(async () => result.current.syncActiveCanvas());
    await waitFor(() => expect(result.current.activeSaveStatus).toBe('synced'));
    act(() => result.current.recordActiveDraft(draft('edited')));
    await act(async () => result.current.syncActiveCanvas());
    await waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(true));
    expect(result.current.storageError).toBeTruthy();
    expect(result.current.recoveryBackups.some((backup) => backup.raw.includes('edited'))).toBe(true);
    unmount();
  });

  test('restores both offline creations even when stale tabs overwrite the v1 index', () => {
    const a = new CanvasStorage(), b = new CanvasStorage(); a.read(); b.read();
    a.write(entry('A'), draft('A')); a.mirrorIndex([entry('A')]);
    b.write(entry('B'), draft('B')); b.mirrorIndex([entry('B')]);
    const restored = new CanvasStorage().read();
    expect(restored.entries.map((item) => item.id).sort()).toEqual(['A', 'B']);
    expect(restored.drafts.get('A')?.theme).toBe('A');
    expect(restored.drafts.get('B')?.theme).toBe('B');
  });

  test('preserves both branches when tabs edit the same canvas from one snapshot', () => {
    const seed = new CanvasStorage(); seed.write(entry('same'), draft('base'));
    const a = new CanvasStorage(), b = new CanvasStorage();
    for (const store of [a, b]) { const loaded = store.read(); store.adopt('same', loaded.keys.get('same')); }
    a.write(entry('same'), draft('A'));
    b.write(entry('same'), draft('B'));
    const restored = new CanvasStorage().read();
    const contents = [restored.drafts.get('same')!.theme, ...restored.recoveries.map((item) => (JSON.parse(item.raw) as LocalIdeaMapDraft).theme)];
    expect(contents.sort()).toEqual(['A', 'B']);
  });

  test('finds an orphaned v1 draft without its old index', () => {
    localStorage.setItem('ideamap.canvas.orphan.v1', JSON.stringify(draft('orphan')));
    const restored = new CanvasStorage().read();
    expect(restored.drafts.get('orphan')?.theme).toBe('orphan');
    expect(restored.entries[0]).toMatchObject({ recovery: true, dirty: true, nodeCount: 1 });
    expect(restored.recoveries[0].raw).toContain('orphan');
  });

  const discardAll = (library: { current: ReturnType<typeof useCanvasLibrary> }) => {
    for (const item of library.current.recoveries) act(() => library.current.discardRecovery(item.id, item.raw));
  };
  const reread = () => new CanvasStorage().read();

  test.each<[string, () => void]>([
    ['an orphaned v1 map', () => localStorage.setItem('ideamap.canvas.orphan.v1', JSON.stringify(draft('orphan')))],
    ['an unreadable v1 map in the index', () => {
      localStorage.setItem('ideamap.canvas.bad.v1', '{broken');
      localStorage.setItem('ideamap.canvas-index.v1', JSON.stringify({ canvases: [entry('bad')] }));
    }],
    ['an unreadable index', () => localStorage.setItem('ideamap.canvas-index.v1', '{broken')],
    ['an unreadable v2 record', () => localStorage.setItem('ideamap.canvas-record.v2.x', '{broken')],
    ['a v2 record with an unreadable map and a predecessor left behind', () => {
      const record = (previous?: string) => JSON.stringify({ entry: entry('bad'), raw: '{broken', writtenAt: previous ? 2 : 1, previous });
      localStorage.setItem('ideamap.canvas-record.v2.old', record());
      localStorage.setItem('ideamap.canvas-record.v2.new', record('ideamap.canvas-record.v2.old'));
    }],
  ])('a discarded recovery stays gone after a restart: %s', (_label, seed) => {
    window.__IDEAMAP_DESKTOP__ = { desktopMode: true };
    new CanvasStorage().write({ ...entry('kept') }, draft('kept'));
    seed();
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    expect(result.current.recoveries).toHaveLength(1);
    discardAll(result);
    expect(result.current.recoveries).toEqual([]);
    expect(result.current.canvases.map((item) => item.id)).toEqual(['kept']);
    unmount();
    expect(reread().recoveries).toEqual([]);
    expect(reread().entries.map((item) => item.id)).toEqual(['kept']);
    expect(reread().drafts.get('kept')?.theme).toBe('kept');
  });

  test('discarding one side of a concurrent edit keeps the other', () => {
    window.__IDEAMAP_DESKTOP__ = { desktopMode: true };
    const seed = new CanvasStorage(); seed.write(entry('same'), draft('base'));
    const a = new CanvasStorage(), b = new CanvasStorage();
    for (const store of [a, b]) store.adopt('same', store.read().keys.get('same'));
    a.write(entry('same'), draft('A'));
    b.write(entry('same'), draft('B'));
    const kept = reread().drafts.get('same')!.theme;
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    discardAll(result);
    unmount();
    expect(reread().recoveries).toEqual([]);
    expect(reread().drafts.get('same')?.theme).toBe(kept);
  });

  test('does not discard data that changed after it was shown', () => {
    localStorage.setItem('ideamap.canvas.orphan.v1', JSON.stringify(draft('newer')));
    expect(new CanvasStorage().discard('orphan', JSON.stringify(draft('shown')))).toBe(false);
    expect(reread().recoveries[0].raw).toContain('newer');
  });

  test('discarding a broken copy brings the map back from the server and never deletes it there', async () => {
    localStorage.setItem('ideamap.canvas.local.v1', '{broken');
    localStorage.setItem('ideamap.canvas-index.v1', JSON.stringify({ canvases: [{ ...entry('local'), remoteMapId: 'remote', remoteRevision: 1 }] }));
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => json({ maps: [{ id: 'remote', title: 'server', revision: 2 }] }));
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    await act(async () => {});
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/v1/maps/remote'))).toBe(false);
    discardAll(result);
    await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/v1/maps/remote'))).toBe(true));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);
    expect(reread().entries.some((item) => item.deleted)).toBe(false);
    unmount();
  });

  test('another open tab lets go of a recovery discarded elsewhere', () => {
    window.__IDEAMAP_DESKTOP__ = { desktopMode: true };
    localStorage.setItem('ideamap.canvas.orphan.v1', JSON.stringify(draft('orphan')));
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    const other = new CanvasStorage();
    const [item] = other.read().recoveries;
    other.discard(item.id, item.raw);
    act(() => window.dispatchEvent(new StorageEvent('storage')));
    expect(result.current.recoveries).toEqual([]);
    expect(result.current.canvases).toEqual([]);
    unmount();
  });

  test('incorporates another tab through a storage notification', () => {
    window.__IDEAMAP_DESKTOP__ = { desktopMode: true };
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    const other = new CanvasStorage(); other.write(entry('other'), draft('other'));
    act(() => window.dispatchEvent(new StorageEvent('storage')));
    expect(result.current.canvases.map((item) => item.id)).toContain('other');
    unmount();
  });

  test('follows a peer through multiple edits and acknowledgement without duplicating its PUT', async () => {
    const seed = new CanvasStorage();
    seed.write({ ...entry('peer'), dirty: false, remoteMapId: 'remote', remoteRevision: 1 }, draft('base'));
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => json({ maps: [{ id: 'remote', title: 'base', revision: 1 }] }));
    vi.stubGlobal('fetch', fetchMock);
    const { result, unmount } = renderHook(() => useCanvasLibrary());
    await act(async () => result.current.openCanvas('peer'));
    const peer = new CanvasStorage(); const loaded = peer.read(); peer.adopt('peer', loaded.keys.get('peer'));
    for (const theme of ['peer edit 1', 'peer edit 2']) {
      peer.write({ ...entry('peer'), remoteMapId: 'remote', remoteRevision: 1 }, draft(theme));
      act(() => window.dispatchEvent(new StorageEvent('storage')));
      expect(result.current.activeDraft?.theme).toBe(theme);
    }
    peer.write({ ...entry('peer'), dirty: false, remoteMapId: 'remote', remoteRevision: 2 }, draft('peer edit 2'));
    act(() => window.dispatchEvent(new StorageEvent('storage')));
    expect(result.current.activeCanvas).toMatchObject({ dirty: false, remoteRevision: 2 });
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    unmount();
  });
});

describe('editing invariants', () => {
  test('protects an imported root with an arbitrary id, and still deletes its child', () => {
    const imported = draft(); imported.nodes[0].id = imported.selectedNodeId = 'topic';
    imported.nodes.push({ ...makeRootNode('child'), id: 'child', type: 'idea', parentId: 'topic' });
    expect(isLocalIdeaMapDraft(imported)).toBe(true);
    const { result, unmount } = renderHook(() => useIdeaMap({ initialDraft: imported }));
    act(() => { expect(result.current.deleteNode('topic')).toBe(false); expect(result.current.deleteNode('child')).toBe(true); });
    expect(result.current.nodes).toHaveLength(1);
    expect(result.current.selectedNode.id).toBe('topic');
    unmount();
  });

  test('rejects oversized labels, descriptions, markdown and comments before they enter a draft', () => {
    const { result, unmount } = renderHook(() => useIdeaMap({ initialDraft: draft() }));
    act(() => {
      expect(result.current.editNode('root', 'a'.repeat(121))).toBe(false);
      expect(result.current.editNodeDescription('root', 'a'.repeat(1001))).toBe(false);
      expect(result.current.updateNodeMarkdown('root', 'あ'.repeat(6667))).toBe(false);
      expect(result.current.addNodeComment('あ'.repeat(1334))).toBe(false);
      expect(result.current.editNode('root', '😀'.repeat(120))).toBe(true);
    });
    expect(result.current.nodes[0].label).toBe('😀'.repeat(120));
    unmount();
  });

  test('restores the long-press preview without adding undo history', () => {
    const persisted = vi.fn();
    const { result, unmount } = renderHook(() => useIdeaMap({ initialDraft: draft(), onDraftPersist: persisted }));
    const original = result.current.nodes[0].position;
    persisted.mockClear();
    act(() => { result.current.startMove('root'); });
    act(() => { result.current.moveNode('root', { left: '50.2%', top: original.top }); });
    expect(persisted).not.toHaveBeenCalled();
    act(() => { result.current.commitMove('root', original); });
    expect(result.current.nodes[0].position).toEqual(original);
    expect(result.current.canUndo).toBe(false);
    expect(persisted.mock.calls.at(-1)?.[0].nodes[0].position).toEqual(original);
    unmount();
  });

  test('rejects unknown JSON fields at every import boundary', () => {
    const value = draft() as LocalIdeaMapDraft & { extra?: boolean };
    value.extra = true; expect(isLocalIdeaMapDraft(value)).toBe(false); delete value.extra;
    Object.assign(value.nodes[0], { extra: true }); expect(isLocalIdeaMapDraft(value)).toBe(false);
  });

  test('applies the total JSON limit including escaping', () => {
    const value = draft();
    value.nodes = Array.from({ length: 200 }, (_, i) => ({ ...makeRootNode('node'), id: i ? `n-${i}` : 'root', markdownContent: { body: '\u0001'.repeat(20_000), updatedAt: '2020-01-01T00:00:00Z' } }));
    expect(new TextEncoder().encode(JSON.stringify(value)).length).toBeGreaterThan(MAX_DRAFT_JSON_BYTES);
    expect(isLocalIdeaMapDraft(value)).toBe(false);
  });
});

describe('save retries', () => {
  test('replays a lost PUT before saving newer edits, including after queue reconstruction', async () => {
    let revision = 1; let persistedAttempt: SaveAttempt | undefined;
    const receipts = new Map<string, PersistenceSyncResult>();
    const calls: Array<{ title: string; revision?: number; requestId?: string }> = [];
    const save = async (value: LocalIdeaMapDraft, expected?: number, requestId?: string): Promise<PersistenceSyncResult> => {
      calls.push({ title: value.theme, revision: expected, requestId });
      if (receipts.has(requestId!)) return receipts.get(requestId!)!;
      if (expected !== revision) return { status: 'conflict' };
      const response: PersistenceSyncResult = { status: 'ok', remote: { mapId: 'map', revision: ++revision } };
      receipts.set(requestId!, response);
      if (calls.length === 1) throw new Error('response lost');
      return response;
    };
    const saved = vi.fn(), status = vi.fn();
    const first = new MapSaveQueue({ revision: 1, save, onSaved: saved, onStatus: status, onAttempt: (attempt) => { persistedAttempt = attempt; } });
    first.enqueue(draft('first')); await first.flush(); await first.stop();
    const second = new MapSaveQueue({ revision: 1, attempt: persistedAttempt, save, onSaved: saved, onStatus: status });
    second.enqueue(draft('second')); await second.flush();
    expect(calls.map((call) => [call.title, call.revision])).toEqual([['first', 1], ['first', 1], ['second', 2]]);
    expect(calls[0].requestId).toBe(calls[1].requestId);
    expect(calls[2].requestId).not.toBe(calls[1].requestId);
    expect(status).toHaveBeenLastCalledWith('synced');
    expect(revision).toBe(3);
    await second.stop();
  });

  test('a refused save waits for the user, then resends on the newer revision or takes the server version', async () => {
    const attempts: Array<SaveAttempt | undefined> = [];
    const save = vi.fn().mockResolvedValueOnce({ status: 'conflict' }).mockResolvedValue({ status: 'ok', remote: { mapId: 'map', revision: 6 } });
    const status = vi.fn();
    const queue = new MapSaveQueue({ revision: 1, save, onSaved: vi.fn(), onStatus: status, onAttempt: (attempt) => attempts.push(attempt) });
    queue.enqueue(draft('local')); await queue.flush();
    expect(queue.blockedBy).toBe('conflict');
    queue.enqueue(draft('later')); await queue.flush();
    expect(save).toHaveBeenCalledTimes(1);
    const refusedRequest = save.mock.calls[0][2];
    await queue.rebase(draft('later'), 5);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1].slice(0, 2)).toEqual([draft('later'), 5]);
    expect(save.mock.calls[1][2]).not.toBe(refusedRequest);
    expect(queue.blockedBy).toBeUndefined();
    expect(attempts.at(-1)).toBeUndefined();
    expect(status).toHaveBeenLastCalledWith('synced');

    const other = new MapSaveQueue({ revision: 1, save: vi.fn().mockResolvedValue({ status: 'conflict' }), onSaved: vi.fn(), onStatus: status, onAttempt: (attempt) => attempts.push(attempt) });
    other.enqueue(draft('local')); await other.flush();
    other.discard(draft('server'), 5);
    expect(other.blockedBy).toBeUndefined();
    expect(other.dirty).toBe(false);
    expect(attempts.at(-1)).toBeUndefined();
    expect(status).toHaveBeenLastCalledWith('synced');
    other.enqueue({ ...draft('server'), selectedNodeId: 'elsewhere' });
    expect(other.dirty).toBe(false);
    await other.stop();
  });

  test('stops sending a map the server no longer has', async () => {
    const save = vi.fn().mockResolvedValue({ status: 'not_found' });
    const status = vi.fn();
    const queue = new MapSaveQueue({ revision: 1, save, onSaved: vi.fn(), onStatus: status });
    queue.enqueue(draft()); await queue.flush();
    queue.enqueue(draft('again')); await queue.flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(queue.blockedBy).toBe('not_found');
    expect(status).toHaveBeenLastCalledWith('not_found');
    await queue.stop();
  });

  test.each([
    ['the map list leaves the map out', { maps: [] }, 'not_found'],
    ['the map list still has the map', { maps: [{ id: 'map', title: 't', revision: 1 }] }, 'unavailable'],
    ['the map list is unreachable too (wrong base URL or proxy)', null, 'unavailable'],
  ] as const)('a 404 counts as deleted only when %s', async (_case, list, expected) => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/v1/maps') && list
      ? new Response(JSON.stringify(list), { headers: { 'Content-Type': 'application/json' } })
      : new Response('', { status: 404 })));
    const client = new HttpPersistenceClient('http://example.test');
    expect(await client.saveMap({ mapId: 'map', draft: draft() })).toEqual({ status: expected });
    expect(await client.getMap({ mapId: 'map' })).toEqual({ status: expected });
    vi.unstubAllGlobals();
  });

  test('a selection-only change of a saved map is not sent', async () => {
    const save = vi.fn().mockResolvedValue({ status: 'ok', remote: { mapId: 'map', revision: 2 } });
    const queue = new MapSaveQueue({ revision: 1, confirmed: draft(), save, onSaved: vi.fn(), onStatus: vi.fn() });
    queue.enqueue({ ...draft(), selectedNodeId: 'other', selectedPromptActionId: 'problem_frame' });
    await queue.flush();
    expect(save).not.toHaveBeenCalled();
    queue.enqueue({ ...draft('edited'), selectedNodeId: 'other' }); await queue.flush();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ theme: 'edited', selectedNodeId: 'other' }), 1, expect.any(String));
    await queue.stop();
  });

  test('stops retrying invalid input until the user changes it', async () => {
    const save = vi.fn().mockResolvedValueOnce({ status: 'invalid' }).mockResolvedValue({ status: 'ok', remote: { mapId: 'map', revision: 2 } });
    const queue = new MapSaveQueue({ revision: 1, save, onSaved: vi.fn(), onStatus: vi.fn() });
    queue.enqueue(draft()); await queue.flush(); queue.enqueue(draft()); await queue.flush();
    expect(save).toHaveBeenCalledTimes(1);
    queue.enqueue(draft('fixed')); await queue.flush();
    expect(save).toHaveBeenCalledTimes(2);
    await queue.stop();
  });

  test('distinguishes HTTP size and input errors from network failures', async () => {
    const client = new HttpPersistenceClient('http://example.test');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response('', { status: 413 })).mockResolvedValueOnce(new Response('', { status: 400 })));
    expect(await client.saveMap({ mapId: 'map', draft: draft() })).toEqual({ status: 'too_large' });
    expect(await client.importLocalDraft({ draft: draft() })).toEqual({ status: 'invalid' });
  });

  test('loads legacy coordinates as canvas percentages and keeps comment timestamps', async () => {
    // Rows stored before the position contract: a "px" spelling, a number an MCP agent wrote, and
    // a row with only the numeric columns. All of them mean canvas percent (contracts/node_position_cases.json).
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({
      map: { id: 'map', title: 'round trip', revision: 1, selected_node_id: 'db-node' },
      nodes: [{ id: 'db-node', local_id: 'topic', label: 'topic', created_by: 'USER', position_x: 100, position_y: 5,
        rich_content_json: { position: { left: '100px', bottom: '20px' } } },
      { id: 'db-ai', local_id: 'ai', parent_id: 'db-node', label: 'ai', created_by: 'AI', position_x: 20, position_y: 30,
        rich_content_json: { position: { left: 20, top: 30 } } },
      { id: 'db-old', local_id: 'old', parent_id: 'db-node', label: 'old', created_by: 'USER', position_x: 35.5, position_y: 45 }], edges: [],
      node_comments: [{ id: 'db-comment', local_id: 'comment', node_id: 'db-node', body: 'old', commenter_label: '自分', scope: 'local_note',
        created_at: '2019-03-04T05:06:07Z', created_at_label: '過去のメモ', created_by: 'USER' }],
    })));
    const loaded = await new HttpPersistenceClient('http://example.test').getMap({ mapId: 'map' });
    expect(loaded.status).toBe('ok');
    if (loaded.status !== 'ok') throw new Error('load failed');
    expect(loaded.draft.nodes.map((node) => node.position)).toEqual([
      { left: '100%', bottom: '20%' }, { left: '20%', top: '30%' }, { left: '35.5%', top: '45%' },
    ]);
    expect(loaded.draft.nodeComments[0]).toMatchObject({ createdAt: '2019-03-04T05:06:07Z', createdAtLabel: '過去のメモ' });
    expect(isLocalIdeaMapDraft(loaded.draft)).toBe(true);
  });

  test('uses the REST token delivered by desktop IPC for API and SSE requests', async () => {
    window.__IDEAMAP_DESKTOP__ = { desktopMode: true, apiBaseUrl: 'http://example.test', apiToken: 'test-rest-token', mcp: { enabled: true, token: 'different-mcp-token' } };
    const fetchMock = vi.fn().mockResolvedValue(json({ maps: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const client = new HttpPersistenceClient('http://example.test');
    await client.listMaps();
    const stop = client.subscribeMapChanges(vi.fn());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls.every(([, init]) => init.headers.Authorization === 'Bearer test-rest-token')).toBe(true);
    expect(fetchMock.mock.calls.every(([, init]) => !('x-ideamap-subject' in init.headers))).toBe(true);
    stop();
  });
});

describe('remote map round trip', () => {
  test('opening a remote map without Markdown bodies does not re-save it', async () => {
    // MCP-created nodes have no Markdown body on the server. The workspace fills in an empty body
    // for every node, so the loaded draft must already carry it: otherwise merely opening (or
    // SSE-refreshing) the map differs from the acknowledged draft, queues a PUT, and that PUT can
    // collide with the agent's next write and leave the canvas blocked in a revision conflict.
    const document = {
      map: { id: 'remote', title: 'T', revision: 3, selected_node_id: 'db-root', selected_prompt_action_id: 'customer_profile' },
      nodes: [
        { id: 'db-root', local_id: 'root', label: 'T', type: 'ROOT', description: '', created_by: 'USER', rich_content_json: { position: { left: '50%', top: '10%' } } },
        { id: 'db-ai', local_id: 'mcp-node-1', parent_id: 'db-root', label: 'AI idea', type: 'IDEA', description: '', created_by: 'AI', rich_content_json: { position: { left: 30, top: 30 } } },
        { id: 'db-body', local_id: 'with-body', parent_id: 'db-root', label: 'Body', type: 'IDEA', description: '', created_by: 'USER', rich_content_json: { position: { left: '60%', top: '30%' }, body: '本文', updatedAt: '2020-01-01T00:00:00.000Z' } },
      ],
      edges: [], node_comments: [],
    };
    vi.stubGlobal('fetch', vi.fn(async () => json(document)));
    const loaded = await new HttpPersistenceClient('http://example.test').getMap({ mapId: 'remote' });
    if (loaded.status !== 'ok') throw new Error(`load failed: ${loaded.status}`);
    const persisted = vi.fn();
    const { unmount } = renderHook(() => useIdeaMap({ initialDraft: loaded.draft, remoteMapId: 'remote', persistenceClient: null, onDraftPersist: persisted }));
    expect(persisted).toHaveBeenCalled();
    expect(JSON.stringify(persisted.mock.calls[0][0])).toBe(JSON.stringify(loaded.draft));
    expect(loaded.draft.nodes.find((node) => node.id === 'with-body')?.markdownContent).toEqual({ body: '本文', updatedAt: '2020-01-01T00:00:00.000Z' });
    unmount();
  });
});
