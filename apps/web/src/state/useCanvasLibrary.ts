import { DEFAULT_PROMPT_ACTION_ID, UNTITLED_CANVAS_TITLE } from '../data/constants';
import { removeCanvasViewState } from '../lib/canvasViewState';
import { useEffect, useMemo, useRef, useState } from 'react';
import { parseIdeaMapExport } from '../domain/exportContent';
import { isTreeImport, parseTreeImport } from '../domain/treeImport';
import { mainBranches } from '../domain/treeStructure';
import { makeRootNode } from '../data/seed';
import { isLocalIdeaMapDraft, parseLocalIdeaMapDraft, DRAFT_LIMITS, withinTextLimit } from '../domain/draftValidation';
import { sameDraft, sameDraftContent } from '../domain/draftJson';
import { MapSaveQueue } from '../lib/mapSaveQueue';
import { CanvasStorage, type CanvasIndexEntry } from '../lib/canvasStorage';
import { buildIdeaMapExport } from '../domain/exportContent';
import { themeNodeId } from '../domain/nodeContent';
import {
  createPersistenceClient,
  type LocalIdeaMapDraft,
  type MapChangeEvent,
  type RemoteMapSummary,
} from '../lib/persistence';


// The canvas index entry is the storage record's shape; re-exported for existing importers.
export type { CanvasIndexEntry } from '../lib/canvasStorage';

export type CanvasSyncStatus = 'idle' | 'syncing' | 'synced' | 'failed' | 'conflict' | 'not_found' | 'unconfigured' | 'invalid' | 'too_large';
/** What to keep after a save was refused because the server holds a newer revision. */
export type ConflictChoice = 'server' | 'local';
/** What to do with this device's copy of a map that was deleted elsewhere. */
export type DeletedMapChoice = 'save_as_new' | 'discard';
interface RemoteVersion { draft: LocalIdeaMapDraft; revision: number }
export type CanvasImportResult =
  | { status: 'ok'; title: string }
  | { status: 'invalid'; reason: string }
  | { status: 'failed'; reason: string };

function updatedAtMs(value: string | undefined): number {
  const parsed = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Date.now();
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
    selectedPromptActionId: DEFAULT_PROMPT_ACTION_ID,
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

const BRANCH_PREVIEW_COUNT = 3;

export function useCanvasLibrary() {
  const client = useMemo(() => createPersistenceClient(), []);
  const storage = useMemo(() => new CanvasStorage(), []);
  const stored = useMemo(() => {
    const loaded = storage.read();
    for (const [id, key] of loaded.keys) storage.adopt(id, key);
    return loaded;
  }, [storage]);
  const [storageError, setStorageError] = useState(storage.error);
  const [recoveries, setRecoveries] = useState(stored.recoveries);
  const [canvases, setCanvases] = useState(stored.entries);
  const entriesRef = useRef(stored.entries);
  const drafts = useRef(stored.drafts);
  // Whether the last look at the saved maps got an answer; until then the list is this device's copy.
  const [remoteListReachable, setRemoteListReachable] = useState<boolean | null>(null);
  const queues = useRef(new Map<string, MapSaveQueue>());
  // Live peer drafts stay owned by that tab until this user edits or explicitly syncs them.
  // On restart all persisted pending work is eligible for recovery again.
  const followingPeers = useRef(new Set<string>());
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(null);
  const activeId = useRef<string | null>(null);
  const [activeDraft, setActiveDraft] = useState<LocalIdeaMapDraft | null>(null);
  const [activeDraftVersion, setActiveDraftVersion] = useState(0);
  // Whether the latest `activeDraftVersion` is the revision an MCP write produced, so only those changes are marked as the agent's.
  const [activeDraftFromMcp, setActiveDraftFromMcp] = useState(false);
  const mcpRevisions = useRef(new Map<string, number>());
  const [pendingCanvasId, setPendingCanvasIdState] = useState<string | null>(null);
  // A map whose theme has not been written yet lives only in memory: closing or reloading the page on
  // the "new map" form must not leave an empty, untitled map in the list or on the server.
  const pendingId = useRef<string | null>(null);
  function setPendingCanvasId(next: string | null | ((current: string | null) => string | null)) {
    const value = typeof next === 'function' ? next(pendingId.current) : next;
    pendingId.current = value;
    setPendingCanvasIdState(value);
  }
  const [syncStatusById, setSyncStatusById] = useState<Record<string, CanvasSyncStatus>>({});
  const [lastMcpMapChange, setLastMcpMapChange] = useState<MapChangeEvent | null>(null);
  // The server's version of each map whose save was refused, kept so the user can choose between the two.
  const [conflicts, setConflicts] = useState<Record<string, RemoteVersion>>({});
  const conflictsRef = useRef(conflicts);
  const conflictLoads = useRef(new Set<string>());
  const refreshInFlight = useRef(false);
  const deletionInFlight = useRef(new Set<string>());
  const navigation = useRef(0);

  function updateEntries(change: (entries: CanvasIndexEntry[]) => CanvasIndexEntry[]) {
    const before = entriesRef.current;
    const next = change(entriesRef.current);
    entriesRef.current = next;
    setCanvases(next);
    const pending = pendingId.current;
    for (const entry of next) {
      if (entry.id !== pending && before.find((item) => item.id === entry.id) !== entry) storage.write(entry, drafts.current.get(entry.id));
    }
    for (const entry of before) {
      if (entry.id !== pending && !next.some((item) => item.id === entry.id)) storage.write({ ...entry, deleted: true, deletionComplete: true }, undefined);
    }
    storage.mirrorIndex(pending ? next.filter((entry) => entry.id !== pending) : next);
    setStorageError(storage.error);
  }

  function setActive(id: string | null, draft: LocalIdeaMapDraft | null) {
    activeId.current = id;
    setActiveCanvasId(id);
    setActiveDraft(draft);
  }

  async function finishDeletion(id: string) {
    if (!client || deletionInFlight.current.has(id)) return;
    const entry = entriesRef.current.find((item) => item.id === id);
    if (!entry?.deleted || entry.deletionComplete || queues.current.get(id)?.busy) return;
    deletionInFlight.current.add(id);
    try {
      // Retain a tombstone and its import id until even a lost import response is reconciled.
      let remoteMapId = entry.remoteMapId;
      if (!remoteMapId) {
        const draft = entry.importDraft ?? drafts.current.get(id) ?? blankDraft(entry.title);
        const imported = await client.importLocalDraft({ draft, importId: id });
        if (imported.status !== 'ok') return;
        remoteMapId = imported.remote.mapId;
        updateEntries((items) => items.map((item) => item.id === id ? { ...item, remoteMapId } : item));
      }
      const deleted = await client.deleteMap({ mapId: remoteMapId });
      if (deleted.status !== 'ok') return;
      updateEntries((items) => items.filter((item) => item.id !== id));
      drafts.current.delete(id);
      queues.current.delete(id);
    } catch {
      // The persisted tombstone is retried after connectivity returns.
    } finally {
      deletionInFlight.current.delete(id);
    }
  }

  function queueFor(id: string): MapSaveQueue | undefined {
    if (!client || id === pendingId.current) return;
    const existing = queues.current.get(id);
    if (existing) return existing;
    const entry = entriesRef.current.find((item) => item.id === id);
    if (!entry || entry.deleted || entry.recovery) return;
    const queue = new MapSaveQueue({
      revision: entry.remoteRevision,
      attempt: entry.saveAttempt,
      onAttempt: (saveAttempt) => updateEntries((items) => items.map((item) => item.id === id ? { ...item, saveAttempt } : item)),
      confirmed: entry.dirty === false ? drafts.current.get(id) : undefined,
      save: async (draft, revision, requestId) => {
        const latest = entriesRef.current.find((item) => item.id === id);
        if (!latest || latest.deleted) return { status: 'unavailable' };
        if (latest.remoteMapId) return client.saveMap({ mapId: latest.remoteMapId, expectedRevision: revision ?? 1, requestId, draft });
        // Idempotent imports acknowledge the first payload, even when their first response was lost.
        const importedDraft = latest.importDraft ?? draft;
        updateEntries((items) => items.map((item) => item.id === id ? { ...item, importDraft: importedDraft } : item));
        const imported = await client.importLocalDraft({ draft: importedDraft, importId: id });
        if (imported.status === 'invalid' || imported.status === 'too_large') {
          updateEntries((items) => items.map((item) => item.id === id ? { ...item, importDraft: undefined } : item));
        }
        if (imported.status !== 'ok') return imported;
        updateEntries((items) => items.map((item) => item.id === id ? { ...item, remoteMapId: imported.remote.mapId, remoteRevision: 1 } : item));
        if (entriesRef.current.find((item) => item.id === id)?.deleted) return imported;
        if (!sameDraft(importedDraft, draft) || (imported.remote.revision !== undefined && imported.remote.revision !== 1)) {
          return client.saveMap({ mapId: imported.remote.mapId, expectedRevision: 1, requestId, draft });
        }
        return imported;
      },
      onSaved: (savedDraft, remote) => {
        updateEntries((items) => items.map((item) => item.id === id ? {
          ...item, remoteMapId: remote.mapId, remoteRevision: remote.revision,
          importDraft: undefined, saveAttempt: undefined,
          syncedAt: Date.now(), dirty: !sameDraft(drafts.current.get(id), savedDraft),
        } : item));
      },
      onStatus: (status) => {
        setSyncStatusById((current) => ({ ...current, [id]: status === 'saving' ? 'syncing' : status }));
        if (status === 'conflict') void loadConflict(id);
      },
    });
    queues.current.set(id, queue);
    return queue;
  }

  // `touch` counts looking at the map as recent use, even when its content is unchanged.
  function storeDraft(id: string, draft: LocalIdeaMapDraft, touch = false) {
    const entry = entriesRef.current.find((item) => item.id === id);
    if (!entry || entry.deleted) return;
    const previous = drafts.current.get(id);
    const changed = !sameDraft(previous, draft);
    // Selection is kept with the map but is not an edit: it neither creates a revision nor waits to be sent.
    const edited = changed && !sameDraftContent(previous, draft);
    if (!edited && followingPeers.current.has(id)) return;
    if (edited) followingPeers.current.delete(id);
    drafts.current.set(id, draft);
    // Writing the theme turns the in-memory map into a saved one: the update below stores it, and it is
    // sent at once, as a map created by import is.
    const started = draft.hasStarted && pendingId.current === id;
    if (started) setPendingCanvasId(null);
    updateEntries((items) => items.map((item) => item.id === id ? {
      ...item, title: draft.theme.trim() || UNTITLED_CANVAS_TITLE, nodeCount: draft.nodes.length,
      updatedAt: changed || touch ? Date.now() : item.updatedAt, dirty: edited || item.dirty === true,
    } : item));
    if (activeId.current === id) setActiveDraft(draft);
    if (!followingPeers.current.has(id) && (edited || entry.dirty || !entry.remoteMapId)) queueFor(id)?.enqueue(draft);
    if (started) void syncCanvas(id);
  }

  async function refreshRemoteMaps() {
    if (!client || refreshInFlight.current) return;
    // A create event can arrive before its import response gives us the remote id.
    if (entriesRef.current.some((entry) => !entry.remoteMapId && queues.current.get(entry.id)?.busy)) return;
    refreshInFlight.current = true;
    const requestedEntries = new Map(entriesRef.current.map((entry) => [entry.id, entry]));
    try {
      const listed = await client.listMaps();
      setRemoteListReachable(listed.status === 'ok');
      if (listed.status !== 'ok') return;
      const changed = listed.maps.filter((summary) => {
        const entry = entriesRef.current.find((item) => item.remoteMapId === summary.id || item.id === summary.importId);
        return !entry || (!entry.deleted && !entry.recovery && !entry.dirty && !queues.current.get(entry.id)?.dirty &&
          (!drafts.current.has(entry.id) || entry.remoteRevision === undefined || summary.revision > entry.remoteRevision));
      });
      const loaded = await Promise.all(changed.map(async (summary) => ({
        summary, result: await client.getMap({ mapId: summary.id }).catch(() => null),
      })));
      for (const { summary, result } of loaded) {
        if (result?.status !== 'ok') continue;
        const entry = entriesRef.current.find((item) => item.remoteMapId === summary.id || item.id === summary.importId);
        if (entry?.deleted) continue;
        if (!entry && entriesRef.current.some((item) => !item.remoteMapId && (queues.current.get(item.id)?.busy || deletionInFlight.current.has(item.id)))) continue;
        const id = entry?.id ?? summary.id;
        const queue = queues.current.get(id);
        // The GET may have started before a local edit or before an acknowledged PUT.
        if (entry?.dirty || queue?.dirty) continue;
        const revision = result.remote.revision ?? summary.revision;
        if (entry?.remoteRevision !== undefined && revision <= entry.remoteRevision) continue;
        drafts.current.set(id, result.draft);
        queue?.acknowledge(result.draft, revision);
        updateEntries((items) => [
          ...items.filter((item) => item.id !== id),
          { ...entryFromRemote(summary, result.draft), ...entry, id,
            title: result.draft.theme, nodeCount: result.draft.nodes.length,
            remoteMapId: summary.id, remoteRevision: revision, dirty: false,
            updatedAt: updatedAtMs(result.updatedAt ?? summary.updatedAt), syncedAt: Date.now() },
        ]);
        if (activeId.current === id) {
          setActiveDraft(result.draft);
          setActiveDraftFromMcp(mcpRevisions.current.get(summary.id) === revision);
          setActiveDraftVersion((version) => version + 1);
        }
      }
      const remoteIds = new Set(listed.maps.map((summary) => summary.id));
      updateEntries((items) => items.filter((entry) =>
        entry.deleted || !entry.remoteMapId || remoteIds.has(entry.remoteMapId) ||
        entry.dirty || queues.current.get(entry.id)?.dirty || requestedEntries.get(entry.id) !== entry,
      ));
      if (activeId.current && !entriesRef.current.some((entry) => entry.id === activeId.current)) setActive(null, null);
    } catch {
      setSyncStatusById((current) => ({ ...current, __library: 'failed' }));
    } finally {
      refreshInFlight.current = false;
    }
  }

  async function syncCanvas(id: string, claim = false) {
    if (id === pendingId.current) return;
    if (claim) followingPeers.current.delete(id);
    if (followingPeers.current.has(id)) return;
    const entry = entriesRef.current.find((item) => item.id === id);
    if (!entry) return;
    if (entry.deleted) { await finishDeletion(id); return; }
    const draft = drafts.current.get(id);
    if (draft && (entry.dirty || !entry.remoteMapId)) {
      const queue = queueFor(id);
      queue?.enqueue(draft);
      await queue?.flush();
    }
  }

  async function retryPending() {
    await Promise.all(entriesRef.current.map((entry) => syncCanvas(entry.id)));
    // The server may move on again while the user decides, so the version offered is kept current.
    await Promise.all([...queues.current].filter(([, queue]) => queue.blockedBy === 'conflict').map(([id]) => loadConflict(id)));
    await refreshRemoteMaps();
  }

  function setConflict(id: string, version: RemoteVersion | undefined) {
    const { [id]: _replaced, ...others } = conflictsRef.current;
    conflictsRef.current = version ? { ...others, [id]: version } : others;
    setConflicts(conflictsRef.current);
  }

  async function loadConflict(id: string) {
    const entry = entriesRef.current.find((item) => item.id === id);
    if (!client || !entry?.remoteMapId || conflictLoads.current.has(id)) return;
    conflictLoads.current.add(id);
    try {
      const loaded = await client.getMap({ mapId: entry.remoteMapId }).catch(() => null);
      const queue = queues.current.get(id);
      if (queue?.blockedBy !== 'conflict') return;
      if (loaded?.status === 'not_found') {
        setConflict(id, undefined);
        queue.markNotFound();
        return;
      }
      if (loaded?.status !== 'ok' || loaded.remote.revision === undefined) return;
      setConflict(id, { draft: loaded.draft, revision: loaded.remote.revision });
    } finally {
      conflictLoads.current.delete(id);
    }
  }

  // Both choices are the user's: neither version replaces the other until one is picked.
  function resolveConflict(id: string, choice: ConflictChoice) {
    const conflict = conflictsRef.current[id];
    const queue = queues.current.get(id);
    const local = drafts.current.get(id);
    if (!conflict || !queue || !local) return;
    setConflict(id, undefined);
    if (choice === 'local') {
      updateEntries((items) => items.map((item) => item.id === id ? { ...item, remoteRevision: conflict.revision } : item));
      void queue.rebase(local, conflict.revision);
      return;
    }
    queue.discard(conflict.draft, conflict.revision);
    drafts.current.set(id, conflict.draft);
    updateEntries((items) => items.map((item) => item.id === id ? {
      ...item, title: conflict.draft.theme.trim() || UNTITLED_CANVAS_TITLE, nodeCount: conflict.draft.nodes.length,
      remoteRevision: conflict.revision, dirty: false, importDraft: undefined, saveAttempt: undefined,
      updatedAt: Date.now(), syncedAt: Date.now(),
    } : item));
    if (activeId.current === id) {
      setActiveDraft(conflict.draft);
      setActiveDraftFromMcp(false);
      setActiveDraftVersion((version) => version + 1);
    }
  }

  // The server already forgot the map, so dropping this device's entry leaves no tombstone to send.
  function forgetCanvas(id: string) {
    void queues.current.get(id)?.stop();
    queues.current.delete(id);
    drafts.current.delete(id);
    removeCanvasViewState(id);
    updateEntries((items) => items.filter((item) => item.id !== id));
  }

  function resolveDeletedMap(id: string, choice: DeletedMapChoice) {
    const draft = drafts.current.get(id);
    if (queues.current.get(id)?.blockedBy !== 'not_found' || !draft) return;
    forgetCanvas(id);
    if (choice === 'save_as_new') addCanvas({ ...draft, hasStarted: true }, false);
    else if (activeId.current === id) goHome();
  }

  useEffect(() => {
    void retryPending();
    const unsubscribe = client?.subscribeMapChanges((event) => {
      if (event.reason.startsWith('mcp:')) {
        if (event.map_id && event.revision !== undefined) mcpRevisions.current.set(event.map_id, event.revision);
        setLastMcpMapChange(event);
      }
      void refreshRemoteMaps();
    }) ?? (() => {});
    const timer = window.setInterval(() => { void retryPending(); }, 3000);
    const online = () => { void retryPending(); };
    const readOtherTabs = () => {
      const loaded = storage.read();
      setRecoveries(loaded.recoveries);
      setStorageError(storage.error);
      const next = entriesRef.current.filter((entry) => !entry.recovery || loaded.entries.some((item) => item.id === entry.id));
      for (const entry of loaded.entries) {
        const index = next.findIndex((item) => item.id === entry.id);
        const current = next[index];
        if (!followingPeers.current.has(entry.id) && (current?.dirty || queues.current.get(entry.id)?.dirty)) continue;
        followingPeers.current.add(entry.id);
        if (index < 0) next.push(entry); else next[index] = entry;
        const draft = loaded.drafts.get(entry.id);
        const previousDraft = drafts.current.get(entry.id);
        if (draft) drafts.current.set(entry.id, draft);
        if (draft && !entry.dirty) queues.current.get(entry.id)?.acknowledge(draft, entry.remoteRevision);
        storage.adopt(entry.id, loaded.keys.get(entry.id));
        if (activeId.current === entry.id && entry.deleted) setActive(null, null);
        else if (activeId.current === entry.id && draft && !sameDraft(previousDraft, draft)) {
          setActiveDraft(draft);
          setActiveDraftFromMcp(false);
          setActiveDraftVersion((version) => version + 1);
        }
      }
      entriesRef.current = next;
      setCanvases(next);
    };
    const flush = () => { for (const queue of queues.current.values()) void queue.flush(); };
    window.addEventListener('online', online);
    window.addEventListener('pagehide', flush);
    window.addEventListener('storage', readOtherTabs);
    return () => {
      unsubscribe();
      window.clearInterval(timer);
      window.removeEventListener('online', online);
      window.removeEventListener('pagehide', flush);
      window.removeEventListener('storage', readOtherTabs);
      flush();
    };
    // The client and ref-owned queues have one lifetime per library.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function addCanvas(draft: LocalIdeaMapDraft, pending: boolean) {
    if (activeId.current) void queues.current.get(activeId.current)?.flush();
    navigation.current += 1;
    const id = crypto.randomUUID();
    // An earlier map that never got its theme is dropped rather than kept half-made.
    const abandoned = pendingId.current;
    if (abandoned) {
      updateEntries((items) => items.filter((item) => item.id !== abandoned));
      drafts.current.delete(abandoned);
    }
    setPendingCanvasId(pending ? id : null);
    drafts.current.set(id, draft);
    updateEntries((items) => [{ ...entryFromDraft(id, draft), dirty: true }, ...items]);
    setActive(id, draft);
    void syncCanvas(id);
    return id;
  }

  async function openCanvas(id: string) {
    const request = ++navigation.current;
    if (activeId.current) void queues.current.get(activeId.current)?.flush();
    const entry = entriesRef.current.find((item) => item.id === id && !item.deleted);
    if (!entry || entry.recovery || entry.deletionComplete) return;
    let draft = drafts.current.get(id);
    if (!draft && entry.remoteMapId && client) {
      const loaded = await client.getMap({ mapId: entry.remoteMapId }).catch(() => null);
      if (loaded?.status === 'ok') {
        draft = loaded.draft;
        drafts.current.set(id, draft);
        storage.write(entry, draft);
        setStorageError(storage.error);
      }
    }
    if (!draft || request !== navigation.current || entriesRef.current.find((item) => item.id === id)?.deleted) return;
    setActive(id, draft);
    setPendingCanvasId(null);
  }

  function goHome() {
    navigation.current += 1;
    const id = activeId.current;
    setActive(null, null);
    if (id) void queues.current.get(id)?.flush();
    void refreshRemoteMaps();
  }

  async function deleteCanvas(id: string) {
    if (id === pendingId.current) {
      // Never stored or sent anywhere, so there is nothing to tombstone.
      updateEntries((items) => items.filter((item) => item.id !== id));
      drafts.current.delete(id);
      setPendingCanvasId(null);
      if (activeId.current === id) goHome();
      return;
    }
    followingPeers.current.delete(id);
    updateEntries((items) => items.map((item) => item.id === id ? { ...item, deleted: true } : item));
    setRecoveries((items) => items.filter((item) => item.id !== id));
    removeCanvasViewState(id);
    if (activeId.current === id) goHome();
    setPendingCanvasId((current) => current === id ? null : current);
    const queue = queues.current.get(id);
    // Do not wait for a slow import to return before closing the workspace.
    void (queue?.stop() ?? Promise.resolve()).then(() => finishDeletion(id));
  }

  // Only this device's copy goes: no tombstone is written, so a map the server holds is listed again.
  function discardRecovery(id: string, shownRaw: string) {
    if (storage.discard(id, shownRaw)) {
      const others = entriesRef.current.filter((entry) => entry.id !== id);
      storage.mirrorIndex(others);
      const loaded = storage.read();
      const remaining = loaded.entries.find((entry) => entry.id === id);
      const draft = loaded.drafts.get(id);
      drafts.current.delete(id);
      if (draft) drafts.current.set(id, draft);
      storage.adopt(id, loaded.keys.get(id));
      entriesRef.current = remaining ? [...others, remaining] : others;
      setCanvases(entriesRef.current);
    }
    setRecoveries(storage.read().recoveries);
    setStorageError(storage.error);
    void retryPending();
  }

  async function cancelActiveCanvasCreation() {
    if (activeId.current && activeId.current === pendingCanvasId) await deleteCanvas(activeId.current);
    else goHome();
  }

  async function renameCanvas(id: string, rawTitle: string) {
    const title = rawTitle.trim();
    const draft = drafts.current.get(id);
    if (!title || !draft || !withinTextLimit(title, DRAFT_LIMITS.label)) return;
    const rootId = themeNodeId(draft.nodes);
    const renamed = { ...draft, theme: title, nodes: draft.nodes.map((node) => node.id === rootId ? { ...node, label: title } : node) };
    if (!isLocalIdeaMapDraft(renamed)) return;
    storeDraft(id, renamed);
    await syncCanvas(id);
  }

  function importCanvasExport(value: unknown): CanvasImportResult {
    if (isTreeImport(value)) {
      const tree = parseTreeImport(value);
      if (tree.status !== 'ok') return tree;
      addCanvas(tree.draft, false);
      return { status: 'ok', title: tree.draft.theme };
    }
    const parsed = parseIdeaMapExport(value);
    if (parsed.status !== 'ok') return { status: 'invalid', reason: parsed.reason };
    const draft = { ...parsed.exportData.canvas.document, hasStarted: true };
    addCanvas(draft, false);
    return { status: 'ok', title: draft.theme };
  }

  function recordActiveDraft(draft: LocalIdeaMapDraft) {
    if (activeCanvasId) storeDraft(activeCanvasId, draft, true);
  }

  const activeEntry = canvases.find((entry) => entry.id === activeCanvasId) ?? null;
  // A map opened and not edited yet has no save of its own to report: it is as synced as its entry says.
  const activeStatus = syncStatusById[activeCanvasId ?? ''] ?? (activeEntry?.remoteMapId && !activeEntry.dirty ? 'synced' as const : undefined);
  return {
    storageError, recoveries, discardRecovery,
    recoveryBackups: storageError ? [...drafts.current].map(([id, draft]) => ({
      id, title: draft.theme,
      // Written out only when the user asks for it, not on every render of every map.
      get raw() { return JSON.stringify(buildIdeaMapExport(draft), null, 2); },
    })) : [],
    recoverDraft: (raw: string): CanvasImportResult => {
      try {
        const parsed: unknown = JSON.parse(raw);
        const draft = parseLocalIdeaMapDraft(parsed);
        if (draft) { addCanvas({ ...draft, hasStarted: true }, false); return { status: 'ok', title: draft.theme }; }
        return importCanvasExport(parsed);
      } catch { return { status: 'invalid', reason: 'JSONの形式を確認してください。' }; }
    },
    canvases: [...canvases].filter((entry) => !entry.deleted).sort((a, b) => b.updatedAt - a.updatedAt),
    remoteListUnavailable: Boolean(client) && remoteListReachable === false,
    // Read from the drafts already in memory when the list draws, so the stored index stays as it is.
    branchPreview: (id: string) => {
      const draft = drafts.current.get(id);
      if (!draft) return null;
      // The server keeps no "started" flag, so a map saved from the new-map form by older versions comes
      // back as a lone root still carrying the placeholder title.
      const unstarted = !draft.hasStarted || (draft.nodes.length === 1 && (draft.theme.trim() || UNTITLED_CANVAS_TITLE) === UNTITLED_CANVAS_TITLE);
      return unstarted ? { labels: [], total: 0, unstarted: true } : mainBranches(draft.nodes, BRANCH_PREVIEW_COUNT);
    },
    activeCanvasId,
    activeCanvasIsPending: Boolean(activeCanvasId && pendingCanvasId === activeCanvasId),
    activeCanvas: activeEntry,
    activeDraft, activeDraftVersion, activeDraftFromMcp, lastMcpMapChange,
    activeConflictReady: Boolean(activeCanvasId && conflicts[activeCanvasId]),
    resolveActiveConflict: (choice: ConflictChoice) => { if (activeCanvasId) resolveConflict(activeCanvasId, choice); },
    resolveActiveDeletedMap: (choice: DeletedMapChoice) => { if (activeCanvasId) resolveDeletedMap(activeCanvasId, choice); },
    activeSaveStatus: activeStatus === 'syncing' ? 'saving' as const : activeStatus,
    canCreateCanvas: true,
    createCanvas: () => addCanvas(blankDraft(), true),
    openCanvas, goHome, cancelActiveCanvasCreation,
    renameCanvas, deleteCanvas, importCanvasExport, syncStatusById,
    recordActiveDraft,
    syncActiveCanvas: () => activeCanvasId ? syncCanvas(activeCanvasId, true) : Promise.resolve(),
  };
}
