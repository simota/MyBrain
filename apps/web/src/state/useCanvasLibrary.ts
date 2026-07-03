import { useEffect, useMemo, useRef, useState } from 'react';
import { parseIdeaMapExport } from '../domain/exportContent';
import { makeRootNode } from '../data/seed';
import {
  createPersistenceClient,
  type LocalIdeaMapDraft,
  type MapChangeEvent,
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
  remoteMapId?: string;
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

const CANVAS_INDEX_STORAGE_KEY = 'ideamap.canvas-index.v1';
const canvasDocStorageKey = (id: string) => `ideamap.canvas.${id}.v1`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readStoredDraft(id: string): LocalIdeaMapDraft | null {
  if (typeof localStorage === 'undefined') return null;

  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(canvasDocStorageKey(id)) ?? '');
    if (!isRecord(parsed) || parsed.version !== 1 || typeof parsed.theme !== 'string' || !Array.isArray(parsed.nodes)) {
      return null;
    }
      return parsed as unknown as LocalIdeaMapDraft;
  } catch (_error: unknown) {
    return null;
  }
}

function writeStoredDraft(id: string, draft: LocalIdeaMapDraft) {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(canvasDocStorageKey(id), JSON.stringify(draft));
}

function removeStoredDraft(id: string) {
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(canvasDocStorageKey(id));
}

function readStoredLibrary(): { entries: CanvasIndexEntry[]; drafts: Map<string, LocalIdeaMapDraft> } {
  if (typeof localStorage === 'undefined') return { entries: [], drafts: new Map() };

  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(CANVAS_INDEX_STORAGE_KEY) ?? '');
    if (!isRecord(parsed) || !Array.isArray(parsed.canvases)) return { entries: [], drafts: new Map() };

    const drafts = new Map<string, LocalIdeaMapDraft>();
    const entries = parsed.canvases.flatMap((rawEntry): CanvasIndexEntry[] => {
      if (!isRecord(rawEntry) || typeof rawEntry.id !== 'string' || typeof rawEntry.title !== 'string') return [];
      const draft = readStoredDraft(rawEntry.id);
      if (draft) drafts.set(rawEntry.id, draft);
      return [{
        id: rawEntry.id,
        title: rawEntry.title,
        nodeCount: typeof rawEntry.nodeCount === 'number' ? rawEntry.nodeCount : draft?.nodes.length ?? 0,
        createdAt: typeof rawEntry.createdAt === 'number' ? rawEntry.createdAt : Date.now(),
        updatedAt: typeof rawEntry.updatedAt === 'number' ? rawEntry.updatedAt : Date.now(),
        ...(typeof rawEntry.remoteMapId === 'string' ? { remoteMapId: rawEntry.remoteMapId } : {}),
        ...(typeof rawEntry.remoteRevision === 'number' ? { remoteRevision: rawEntry.remoteRevision } : {}),
        ...(typeof rawEntry.syncedAt === 'number' ? { syncedAt: rawEntry.syncedAt } : {}),
      }];
    });

    return { entries, drafts };
  } catch (_error: unknown) {
    return { entries: [], drafts: new Map() };
  }
}

function writeStoredIndex(entries: CanvasIndexEntry[]) {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(
    CANVAS_INDEX_STORAGE_KEY,
    JSON.stringify({
      version: 1,
      activeId: null,
      canvases: entries,
    }),
  );
}

function blankDraft(title = UNTITLED_CANVAS_TITLE): LocalIdeaMapDraft {
  return {
    version: 1,
    hasStarted: false,
    theme: title,
    nodes: [makeRootNode(title)],
    connections: [],
    nodeComments: [],
    selectedNodeId: 'root',
    selectedPromptActionId: 'customer_profile',
  };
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
    ...(typeof revision === 'number' ? { remoteMapId: mapId, remoteRevision: revision, syncedAt: Date.now() } : {}),
  };
}

export function useCanvasLibrary() {
  const client = useMemo(() => createPersistenceClient(), []);
  const storedLibrary = useMemo(() => readStoredLibrary(), []);
  const [canvases, setCanvases] = useState<CanvasIndexEntry[]>(storedLibrary.entries);
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(null);
  const [activeDraft, setActiveDraft] = useState<LocalIdeaMapDraft | null>(null);
  const [activeDraftVersion, setActiveDraftVersion] = useState(0);
  const [pendingCanvasId, setPendingCanvasId] = useState<string | null>(null);
  const [syncStatusById, setSyncStatusById] = useState<Record<string, CanvasSyncStatus>>({});
  const [lastMcpMapChange, setLastMcpMapChange] = useState<MapChangeEvent | null>(null);
  const draftsByMapId = useRef<Map<string, LocalIdeaMapDraft>>(storedLibrary.drafts);
  const canvasesRef = useRef<CanvasIndexEntry[]>(storedLibrary.entries);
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
    canvasesRef.current = canvases;
  }, [canvases]);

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

      setCanvases((current) => {
        const remoteIds = new Set(entries.map((entry) => entry.id));
        const localOnly = current.filter((entry) => !entry.remoteMapId && !remoteIds.has(entry.id));
        const next = [...entries, ...localOnly];
        writeStoredIndex(next);
        return next;
      });
      const currentActiveCanvasId = activeCanvasIdRef.current;
      if (currentActiveCanvasId) {
        const refreshedEntry = entries.find((entry) => entry.id === currentActiveCanvasId);
        const refreshedDraft = draftsByMapId.current.get(currentActiveCanvasId) ?? null;
        const revisionChanged = refreshedEntry?.remoteRevision !== activeRemoteRevisionRef.current;
        const currentEntryIsLocal = canvasesRef.current.find((entry) => entry.id === currentActiveCanvasId && !entry.remoteMapId);
        if (!refreshedEntry && !currentEntryIsLocal) {
          setActiveCanvasId(null);
          setActiveDraft(null);
        } else if (refreshedEntry && refreshedDraft && revisionChanged) {
          setActiveDraft(refreshedDraft);
          setActiveDraftVersion((version) => version + 1);
        }
      }
      setSyncStatusById((current) => {
        const next: Record<string, CanvasSyncStatus> = {};
        for (const entry of entries) next[entry.id] = current[entry.id] ?? 'synced';
        for (const entry of canvasesRef.current) {
          if (!entry.remoteMapId) next[entry.id] = current[entry.id] ?? 'idle';
        }
        return next;
      });
    } finally {
      refreshInFlight.current = false;
    }
  }

  async function syncLocalCanvas(entry: CanvasIndexEntry, draft: LocalIdeaMapDraft) {
    if (!client || entry.remoteMapId) return;

    setSyncStatusById((current) => ({ ...current, [entry.id]: 'syncing' }));
    const synced = await client.importLocalDraft({ draft, importId: entry.id }).catch(() => null);
    if (!synced || synced.status !== 'ok') {
      setSyncStatusById((current) => ({ ...current, [entry.id]: 'failed' }));
      return;
    }

    const remoteId = synced.remote.mapId;
    draftsByMapId.current.delete(entry.id);
    draftsByMapId.current.set(remoteId, draft);
    writeStoredDraft(remoteId, draft);
    if (remoteId !== entry.id) removeStoredDraft(entry.id);

    setCanvases((current) => {
      const next = current.map((item) =>
        item.id === entry.id
          ? { ...item, id: remoteId, remoteMapId: remoteId, remoteRevision: synced.remote.revision, syncedAt: Date.now() }
          : item,
      );
      writeStoredIndex(next);
      return next;
    });
    if (activeCanvasIdRef.current === entry.id) setActiveCanvasId(remoteId);
    setPendingCanvasId((current) => (current === entry.id ? remoteId : current));
    setSyncStatusById((current) => {
      const { [entry.id]: _removed, ...rest } = current;
      return { ...rest, [remoteId]: 'synced' };
    });
  }

  async function syncLocalCanvases() {
    const pending = canvasesRef.current.filter((entry) => !entry.remoteMapId);
    await Promise.all(pending.map(async (entry) => {
      const draft = draftsByMapId.current.get(entry.id) ?? readStoredDraft(entry.id);
      if (draft) await syncLocalCanvas(entry, draft);
    }));
  }

  useEffect(() => {
    void (async () => {
      if (canvasesRef.current.some((entry) => !entry.remoteMapId)) {
        await syncLocalCanvases();
        return;
      }
      await refreshRemoteMaps();
    })();
    const unsubscribe = client?.subscribeMapChanges((event) => {
      if (event.reason.startsWith('mcp:')) setLastMcpMapChange(event);
      void refreshRemoteMaps();
    }) ?? (() => {});
    const timer = window.setInterval(() => void refreshRemoteMaps(), 3000);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- client is stable for the app lifetime.
  }, []);

  function createCanvas(): string {
    const id = crypto.randomUUID();
    const draft = blankDraft();
    const entry = entryFromDraft(id, draft);

    draftsByMapId.current.set(id, draft);
    writeStoredDraft(id, draft);
    setCanvases((current) => {
      const next = [entry, ...current.filter((item) => item.id !== entry.id)];
      writeStoredIndex(next);
      return next;
    });
    setActiveCanvasId(id);
    setActiveDraft(draft);
    setPendingCanvasId(id);
    setSyncStatusById((current) => ({ ...current, [id]: 'idle' }));
    void syncLocalCanvas(entry, draft);
    return id;
  }

  async function openCanvas(id: string) {
    const cached = draftsByMapId.current.get(id);
    if (cached) {
      setActiveCanvasId(id);
      setActiveDraft(cached);
      setPendingCanvasId(null);
      return;
    }

    const loaded = await loadMapDraft(id);
    if (!loaded) {
      setSyncStatusById((current) => ({ ...current, [id]: 'failed' }));
      return;
    }
    setActiveCanvasId(id);
    setActiveDraft(loaded.draft);
    setPendingCanvasId(null);
  }

  function goHome() {
    setActiveCanvasId(null);
    setActiveDraft(null);
    void refreshRemoteMaps();
  }

  async function cancelActiveCanvasCreation() {
    const id = activeCanvasIdRef.current;
    if (!id || pendingCanvasId !== id) {
      goHome();
      return;
    }

    setPendingCanvasId(null);
    await deleteCanvas(id);
  }

  function markActiveCanvasStarted() {
    const id = activeCanvasIdRef.current;
    if (!id) return;
    setPendingCanvasId((current) => (current === id ? null : current));
  }

  async function renameCanvas(id: string, rawTitle: string) {
    const title = rawTitle.trim();
    if (!title) return;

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

    draftsByMapId.current.set(id, renamedDraft);
    writeStoredDraft(id, renamedDraft);
    setCanvases((current) =>
      {
        const next = current.map((item) =>
        item.id === id
          ? { ...item, title, updatedAt: Date.now() }
          : item,
        );
        writeStoredIndex(next);
        return next;
      },
    );
    if (activeCanvasId === id) setActiveDraft(renamedDraft);

    if (!client || !entry?.remoteMapId) {
      setSyncStatusById((current) => ({ ...current, [id]: entry?.remoteMapId ? 'failed' : 'idle' }));
      return;
    }

    setSyncStatusById((current) => ({ ...current, [id]: 'syncing' }));
    const saved = await client.saveMap({ mapId: entry.remoteMapId, expectedRevision: entry.remoteRevision, draft: renamedDraft });
    if (saved.status !== 'ok') {
      setSyncStatusById((current) => ({ ...current, [id]: saved.status === 'conflict' ? 'conflict' : 'failed' }));
      return;
    }

    setCanvases((current) => {
      const next = current.map((item) =>
        item.id === id
          ? { ...item, remoteRevision: saved.remote.revision, syncedAt: Date.now() }
          : item,
      );
      writeStoredIndex(next);
      return next;
    });
    setSyncStatusById((current) => ({ ...current, [id]: 'synced' }));
  }

  async function deleteCanvas(id: string) {
    const entry = canvasesRef.current.find((item) => item.id === id);
    setCanvases((current) => {
      const next = current.filter((item) => item.id !== id);
      writeStoredIndex(next);
      canvasesRef.current = next;
      return next;
    });
    draftsByMapId.current.delete(id);
    removeStoredDraft(id);
    if (activeCanvasId === id) {
      setActiveCanvasId(null);
      setActiveDraft(null);
    }
    setPendingCanvasId((current) => (current === id ? null : current));

    const result = entry?.remoteMapId ? await client?.deleteMap({ mapId: entry.remoteMapId }) : { status: 'ok' as const };
    if (result?.status !== 'ok') setSyncStatusById((current) => ({ ...current, [id]: 'failed' }));
  }

  async function importCanvasExport(value: unknown): Promise<CanvasImportResult> {
    const parsed = parseIdeaMapExport(value);
    if (parsed.status !== 'ok') return { status: 'invalid', reason: parsed.reason };

    const draft = { ...parsed.exportData.canvas.document, hasStarted: true };
    const id = crypto.randomUUID();
    draftsByMapId.current.set(id, draft);
    writeStoredDraft(id, draft);
    const entry = entryFromDraft(id, draft);
    setCanvases((current) => {
      const next = [entry, ...current.filter((item) => item.id !== entry.id)];
      writeStoredIndex(next);
      return next;
    });
    setActiveCanvasId(entry.id);
    setActiveDraft(draft);
    setPendingCanvasId(null);
    setSyncStatusById((current) => ({ ...current, [entry.id]: 'idle' }));

    void syncLocalCanvas(entry, draft);
    return { status: 'ok', title: entry.title };
  }

  function recordActiveMeta(meta: ActiveCanvasMeta) {
    const id = activeCanvasId;
    if (!id) return;

    setCanvases((current) => {
      const next = current.map((entry) =>
        entry.id === id
          ? { ...entry, title: meta.title, nodeCount: meta.nodeCount, updatedAt: meta.updatedAt }
          : entry,
      );
      writeStoredIndex(next);
      return next;
    });
  }

  function recordActiveRemote(remote: RemoteMapRef) {
    const id = activeCanvasId;
    if (!id) return;

    setCanvases((current) => {
      const next = current.map((entry) =>
        entry.id === id
          ? { ...entry, remoteMapId: remote.mapId, remoteRevision: remote.revision, syncedAt: Date.now() }
          : entry,
      );
      writeStoredIndex(next);
      return next;
    });
  }

  function recordActiveDraft(draft: LocalIdeaMapDraft) {
    const id = activeCanvasId;
    if (!id) return;
    draftsByMapId.current.set(id, draft);
    writeStoredDraft(id, draft);
    if (draft.hasStarted) setPendingCanvasId((current) => (current === id ? null : current));
  }

  return {
    canvases: sortedCanvases,
    activeCanvasId,
    activeCanvasIsPending: Boolean(activeCanvasId && pendingCanvasId === activeCanvasId),
    activeCanvas,
    activeDraft,
    activeDraftVersion,
    lastMcpMapChange,
    canCreateCanvas: Boolean(client),
    createCanvas,
    openCanvas,
    goHome,
    cancelActiveCanvasCreation,
    markActiveCanvasStarted,
    renameCanvas,
    deleteCanvas,
    importCanvasExport,
    syncStatusById,
    recordActiveMeta,
    recordActiveRemote,
    recordActiveDraft,
  };
}
