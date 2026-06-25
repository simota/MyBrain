import { useEffect, useMemo, useRef, useState } from 'react';
import { parseIdeaMapExport } from '../domain/exportContent';
import {
  createPersistenceClient,
  type LocalIdeaMapDraft,
  type PersistenceClient,
  type RemoteMapRef,
  type RemoteMapSummary,
} from '../lib/persistence';

export const UNTITLED_CANVAS_TITLE = '無題のキャンバス';

export interface CanvasIndexEntry {
  id: string;
  title: string;
  nodeCount: number;
  createdAt: number;
  updatedAt: number;
  remoteMapId: string;
  remoteRevision?: number;
  syncedAt?: number;
}

// Metadata reported by the active canvas's document whenever it autosaves, so the home screen can
// reflect the DB-backed document without reloading the full map on every keystroke.
export interface ActiveCanvasMeta {
  title: string;
  nodeCount: number;
  updatedAt: number;
}

export type CanvasSyncStatus = 'idle' | 'syncing' | 'synced' | 'failed' | 'conflict' | 'unconfigured';
export type CanvasImportResult =
  | { status: 'ok'; title: string }
  | { status: 'invalid'; reason: string }
  | { status: 'failed'; reason: string };

function updatedAtMs(value: string | undefined): number {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function entryFromRemote(summary: RemoteMapSummary, draft?: LocalIdeaMapDraft): CanvasIndexEntry {
  return {
    id: summary.id,
    title: summary.title.trim() || draft?.theme.trim() || UNTITLED_CANVAS_TITLE,
    nodeCount: draft?.nodes.length ?? 0,
    createdAt: updatedAtMs(summary.updatedAt),
    updatedAt: updatedAtMs(summary.updatedAt),
    remoteMapId: summary.id,
    remoteRevision: summary.revision,
    syncedAt: Date.now(),
  };
}

function entryFromDraft(mapId: string, draft: LocalIdeaMapDraft, revision?: number, updatedAt = Date.now()): CanvasIndexEntry {
  return {
    id: mapId,
    title: draft.theme.trim() || UNTITLED_CANVAS_TITLE,
    nodeCount: draft.nodes.length,
    createdAt: updatedAt,
    updatedAt,
    remoteMapId: mapId,
    remoteRevision: revision,
    syncedAt: Date.now(),
  };
}

export function useCanvasLibrary() {
  const client = useMemo(() => createPersistenceClient(), []);
  const [canvases, setCanvases] = useState<CanvasIndexEntry[]>([]);
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(null);
  const [activeDraft, setActiveDraft] = useState<LocalIdeaMapDraft | null>(null);
  const [activeDraftVersion, setActiveDraftVersion] = useState(0);
  const [syncStatusById, setSyncStatusById] = useState<Record<string, CanvasSyncStatus>>({});
  const draftsByMapId = useRef<Map<string, LocalIdeaMapDraft>>(new Map());
  const refreshInFlight = useRef(false);
  const activeCanvasIdRef = useRef<string | null>(null);
  const activeRemoteRevisionRef = useRef<number | undefined>(undefined);

  const sortedCanvases = useMemo(
    () => [...canvases].sort((a, b) => b.updatedAt - a.updatedAt),
    [canvases],
  );
  const activeCanvas = activeCanvasId ? canvases.find((entry) => entry.id === activeCanvasId) ?? null : null;

  useEffect(() => {
    activeCanvasIdRef.current = activeCanvasId;
  }, [activeCanvasId]);

  useEffect(() => {
    activeRemoteRevisionRef.current = activeCanvas?.remoteRevision;
  }, [activeCanvas?.remoteRevision]);

  async function loadMapDraft(mapId: string) {
    if (!client) return null;
    const result = await client.getMap({ mapId }).catch(() => null);
    if (!result) return null;
    if (result.status !== 'ok') return null;
    draftsByMapId.current.set(mapId, result.draft);
    return result;
  }

  async function refreshRemoteMaps() {
    if (!client || refreshInFlight.current) return;
    refreshInFlight.current = true;
    try {
      const listed = await client.listMaps();
      if (listed.status !== 'ok') {
        setSyncStatusById((current) => ({ ...current, __library: 'unconfigured' }));
        return;
      }

      const entries = await Promise.all(listed.maps.map(async (summary) => {
        const loaded = await loadMapDraft(summary.id);
        return entryFromRemote(summary, loaded?.draft);
      }));

      setCanvases(entries);
      const currentActiveCanvasId = activeCanvasIdRef.current;
      if (currentActiveCanvasId) {
        const refreshedEntry = entries.find((entry) => entry.id === currentActiveCanvasId);
        const refreshedDraft = draftsByMapId.current.get(currentActiveCanvasId) ?? null;
        const revisionChanged = refreshedEntry?.remoteRevision !== activeRemoteRevisionRef.current;
        if (!refreshedEntry || !refreshedDraft) {
          setActiveCanvasId(null);
          setActiveDraft(null);
        } else if (revisionChanged) {
          setActiveDraft(refreshedDraft);
          setActiveDraftVersion((version) => version + 1);
        }
      }
      setSyncStatusById((current) => {
        const next: Record<string, CanvasSyncStatus> = {};
        for (const entry of entries) next[entry.id] = current[entry.id] ?? 'synced';
        return next;
      });
    } finally {
      refreshInFlight.current = false;
    }
  }

  useEffect(() => {
    void refreshRemoteMaps();
    const unsubscribe = client?.subscribeMapChanges(() => void refreshRemoteMaps()) ?? (() => {});
    const timer = window.setInterval(() => void refreshRemoteMaps(), 3000);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- client is stable for the app lifetime.
  }, []);

  async function createRemoteCanvas() {
    if (!client) {
      setSyncStatusById((current) => ({ ...current, __library: 'unconfigured' }));
      return;
    }

    setSyncStatusById((current) => ({ ...current, __library: 'syncing' }));
    try {
      const created = await client.createMap({ title: UNTITLED_CANVAS_TITLE, mode: '発散' });
      if (created.status !== 'ok') {
        setSyncStatusById((current) => ({ ...current, __library: 'failed' }));
        return;
      }

      const loaded = await loadMapDraft(created.map.id);
      if (!loaded) {
        setSyncStatusById((current) => ({ ...current, __library: 'failed', [created.map.id]: 'failed' }));
        return;
      }

      const entry = entryFromDraft(created.map.id, loaded.draft, loaded.remote.revision, updatedAtMs(loaded.updatedAt));
      setCanvases((current) => [entry, ...current.filter((item) => item.id !== entry.id)]);
      setActiveCanvasId(entry.id);
      setActiveDraft(loaded.draft);
      setSyncStatusById((current) => {
        const { __library: _removed, ...rest } = current;
        return { ...rest, [entry.id]: 'synced' };
      });
    } catch (_error: unknown) {
      setSyncStatusById((current) => ({ ...current, __library: 'failed' }));
    }
  }

  function createCanvas(): string {
    void createRemoteCanvas();
    return '';
  }

  async function openCanvas(id: string) {
    const cached = draftsByMapId.current.get(id);
    if (cached) {
      setActiveCanvasId(id);
      setActiveDraft(cached);
      return;
    }

    const loaded = await loadMapDraft(id);
    if (!loaded) {
      setSyncStatusById((current) => ({ ...current, [id]: 'failed' }));
      return;
    }
    setActiveCanvasId(id);
    setActiveDraft(loaded.draft);
  }

  function goHome() {
    setActiveCanvasId(null);
    setActiveDraft(null);
    void refreshRemoteMaps();
  }

  async function renameCanvas(id: string, rawTitle: string) {
    const title = rawTitle.trim();
    if (!title || !client) return;

    const loaded = draftsByMapId.current.get(id) ? null : await loadMapDraft(id);
    const draft = draftsByMapId.current.get(id) ?? loaded?.draft;
    if (!draft) {
      setSyncStatusById((current) => ({ ...current, [id]: 'failed' }));
      return;
    }

    const renamedDraft: LocalIdeaMapDraft = {
      ...draft,
      theme: title,
      nodes: draft.nodes.map((node) => (node.id === 'root' ? { ...node, label: title } : node)),
    };
    const entry = canvases.find((item) => item.id === id);
    setSyncStatusById((current) => ({ ...current, [id]: 'syncing' }));
    const saved = await client.saveMap({ mapId: id, expectedRevision: entry?.remoteRevision, draft: renamedDraft });
    if (saved.status !== 'ok') {
      setSyncStatusById((current) => ({ ...current, [id]: saved.status === 'conflict' ? 'conflict' : 'failed' }));
      return;
    }

    draftsByMapId.current.set(id, renamedDraft);
    setCanvases((current) =>
      current.map((item) =>
        item.id === id
          ? { ...item, title, remoteRevision: saved.remote.revision, updatedAt: Date.now(), syncedAt: Date.now() }
          : item,
      ),
    );
    if (activeCanvasId === id) setActiveDraft(renamedDraft);
    setSyncStatusById((current) => ({ ...current, [id]: 'synced' }));
  }

  async function deleteCanvas(id: string) {
    setCanvases((current) => current.filter((entry) => entry.id !== id));
    draftsByMapId.current.delete(id);
    if (activeCanvasId === id) {
      setActiveCanvasId(null);
      setActiveDraft(null);
    }

    const result = await client?.deleteMap({ mapId: id });
    if (result?.status !== 'ok') setSyncStatusById((current) => ({ ...current, [id]: 'failed' }));
  }

  async function importCanvasExport(value: unknown): Promise<CanvasImportResult> {
    const parsed = parseIdeaMapExport(value);
    if (parsed.status !== 'ok') return { status: 'invalid', reason: parsed.reason };
    if (!client) return { status: 'failed', reason: 'DBに接続できませんでした。' };

    const draft = { ...parsed.exportData.canvas.document, hasStarted: true };
    const imported = await client.importLocalDraft({ draft });
    if (imported.status !== 'ok') return { status: 'failed', reason: 'DBへ読み込めませんでした。' };

    draftsByMapId.current.set(imported.remote.mapId, draft);
    const entry = entryFromDraft(imported.remote.mapId, draft, imported.remote.revision);
    setCanvases((current) => [entry, ...current.filter((item) => item.id !== entry.id)]);
    setActiveCanvasId(entry.id);
    setActiveDraft(draft);
    setSyncStatusById((current) => ({ ...current, [entry.id]: 'synced' }));
    return { status: 'ok', title: entry.title };
  }

  function recordActiveMeta(meta: ActiveCanvasMeta) {
    const id = activeCanvasId;
    if (!id) return;

    setCanvases((current) =>
      current.map((entry) =>
        entry.id === id
          ? { ...entry, title: meta.title, nodeCount: meta.nodeCount, updatedAt: meta.updatedAt }
          : entry,
      ),
    );
  }

  function recordActiveRemote(remote: RemoteMapRef) {
    const id = activeCanvasId;
    if (!id) return;

    setCanvases((current) =>
      current.map((entry) =>
        entry.id === id
          ? { ...entry, remoteMapId: remote.mapId, remoteRevision: remote.revision, syncedAt: Date.now() }
          : entry,
      ),
    );
  }

  function recordActiveDraft(draft: LocalIdeaMapDraft) {
    const id = activeCanvasId;
    if (!id) return;
    draftsByMapId.current.set(id, draft);
  }

  return {
    canvases: sortedCanvases,
    activeCanvasId,
    activeCanvas,
    activeDraft,
    activeDraftVersion,
    canCreateCanvas: Boolean(client),
    createCanvas,
    openCanvas,
    goHome,
    renameCanvas,
    deleteCanvas,
    importCanvasExport,
    syncStatusById,
    recordActiveMeta,
    recordActiveRemote,
    recordActiveDraft,
  };
}
