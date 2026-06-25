import { useEffect, useMemo, useRef, useState } from 'react';
import {
  loadCanvasIndex,
  makeCanvasId,
  readCanvasDoc,
  removeCanvasDoc,
  renameCanvasDoc,
  saveCanvasIndex,
  UNTITLED_CANVAS_TITLE,
  writeCanvasDoc,
  type CanvasIndex,
  type CanvasIndexEntry,
} from '../data/canvasStore';
import { parseIdeaMapExport } from '../domain/exportContent';
import { createPersistenceClient } from '../lib/persistence';
import type { RemoteMapRef } from '../lib/persistence';

// Metadata reported by the active canvas's document whenever it autosaves, so the index stays in
// sync without the home screen ever loading a full document.
export interface ActiveCanvasMeta {
  title: string;
  nodeCount: number;
  updatedAt: number;
}

export type CanvasSyncStatus = 'idle' | 'syncing' | 'synced' | 'failed' | 'conflict' | 'unconfigured';
export type CanvasImportResult = { status: 'ok'; title: string } | { status: 'invalid'; reason: string } | { status: 'failed'; reason: string };

// Owns the list of local canvases and which one is active. The active canvas's document itself is
// owned by useIdeaMap (keyed by canvasDocKey); this hook only tracks the lightweight index.
export function useCanvasLibrary() {
  // The TOP page is always the canvas list: ignore any persisted active id on load so a refresh or
  // revisit lands on the list rather than jumping back into the last-open canvas. The active id is
  // session-only from here — set by createCanvas/openCanvas and cleared by goHome.
  const [index, setIndex] = useState<CanvasIndex>(() => {
    const loaded = loadCanvasIndex();
    return loaded.activeId === null ? loaded : { ...loaded, activeId: null };
  });
  const [syncStatusById, setSyncStatusById] = useState<Record<string, CanvasSyncStatus>>({});
  const autoSyncInFlight = useRef<Set<string>>(new Set());

  // Newest-first so the home screen leads with the most recently touched canvas.
  const canvases = useMemo(
    () => [...index.canvases].sort((a, b) => b.updatedAt - a.updatedAt),
    [index.canvases],
  );
  const activeCanvasId = index.activeId;
  const activeCanvas = activeCanvasId ? index.canvases.find((entry) => entry.id === activeCanvasId) ?? null : null;

  function commit(next: CanvasIndex) {
    setIndex(next);
    saveCanvasIndex(next);
  }

  function commitFromCurrent(updater: (current: CanvasIndex) => CanvasIndex) {
    setIndex((current) => {
      const next = updater(current);
      saveCanvasIndex(next);
      return next;
    });
  }

  function createCanvas(): string {
    const id = makeCanvasId();
    const now = Date.now();
    const entry: CanvasIndexEntry = {
      id,
      title: UNTITLED_CANVAS_TITLE,
      nodeCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    commit({ ...index, activeId: id, canvases: [...index.canvases, entry] });
    return id;
  }

  function openCanvas(id: string) {
    if (!index.canvases.some((entry) => entry.id === id)) return;
    if (id === index.activeId) return;
    commit({ ...index, activeId: id });
  }

  function goHome() {
    if (index.activeId === null) return;
    commit({ ...index, activeId: null });
  }

  function renameCanvas(id: string, rawTitle: string) {
    const title = rawTitle.trim();
    if (!title) return;

    renameCanvasDoc(id, title);
    commit({
      ...index,
      canvases: index.canvases.map((entry) =>
        entry.id === id ? { ...entry, title, updatedAt: Date.now() } : entry,
      ),
    });
  }

  function deleteCanvas(id: string) {
    const entry = index.canvases.find((item) => item.id === id);
    removeCanvasDoc(id);
    const remaining = index.canvases.filter((entry) => entry.id !== id);
    commit({
      ...index,
      activeId: index.activeId === id ? null : index.activeId,
      canvases: remaining,
    });
    if (entry?.remoteMapId) {
      const client = createPersistenceClient();
      void client?.deleteMap({ mapId: entry.remoteMapId }).then((result) => {
        if (result.status !== 'ok') setSyncStatusById((current) => ({ ...current, [id]: 'failed' }));
      });
    }
  }

  function importCanvasExport(value: unknown): CanvasImportResult {
    const parsed = parseIdeaMapExport(value);
    if (parsed.status !== 'ok') return { status: 'invalid', reason: parsed.reason };

    const id = makeCanvasId();
    const now = Date.now();
    const document = { ...parsed.exportData.canvas.document, hasStarted: true };
    if (!writeCanvasDoc(id, document)) return { status: 'failed', reason: 'キャンバスを書き込めませんでした。' };

    const title = parsed.exportData.canvas.title.trim() || document.theme.trim() || UNTITLED_CANVAS_TITLE;
    commitFromCurrent((current) => ({
      ...current,
      activeId: id,
      canvases: [
        ...current.canvases,
        {
          id,
          title,
          nodeCount: document.nodes.length,
          createdAt: now,
          updatedAt: now,
        },
      ],
    }));
    return { status: 'ok', title };
  }

  async function syncCanvasEntry(entry: CanvasIndexEntry) {
    if (autoSyncInFlight.current.has(entry.id)) return false;
    autoSyncInFlight.current.add(entry.id);
    const client = createPersistenceClient();
    if (!client) {
      setSyncStatusById((current) => ({ ...current, [entry.id]: 'unconfigured' }));
      autoSyncInFlight.current.delete(entry.id);
      return false;
    }

    const draft = readCanvasDoc(entry.id);
    if (!draft) {
      setSyncStatusById((current) => ({ ...current, [entry.id]: 'failed' }));
      autoSyncInFlight.current.delete(entry.id);
      return false;
    }

    try {
      setSyncStatusById((current) => ({ ...current, [entry.id]: 'syncing' }));
      const result = entry.remoteMapId
        ? await client.saveMap({ mapId: entry.remoteMapId, expectedRevision: entry.remoteRevision, draft })
        : await client.importLocalDraft({ draft, importId: entry.id });

      if (result.status === 'conflict') {
        setSyncStatusById((current) => ({ ...current, [entry.id]: 'conflict' }));
        return false;
      }
      if (result.status !== 'ok') {
        setSyncStatusById((current) => ({ ...current, [entry.id]: 'failed' }));
        return false;
      }

      const syncedAt = Date.now();
      commitFromCurrent((current) => ({
        ...current,
        canvases: current.canvases.map((item) =>
          item.id === entry.id
            ? { ...item, remoteMapId: result.remote.mapId, remoteRevision: result.remote.revision, syncedAt }
            : item,
        ),
      }));
      setSyncStatusById((current) => ({ ...current, [entry.id]: 'synced' }));
      return true;
    } catch (_error: unknown) {
      setSyncStatusById((current) => ({ ...current, [entry.id]: 'failed' }));
      return false;
    } finally {
      autoSyncInFlight.current.delete(entry.id);
    }
  }

  useEffect(() => {
    for (const entry of canvases) {
      const status = syncStatusById[entry.id];
      if (
        entry.remoteMapId ||
        status === 'syncing' ||
        status === 'synced' ||
        status === 'failed' ||
        status === 'conflict' ||
        status === 'unconfigured'
      ) continue;
      if (autoSyncInFlight.current.has(entry.id)) continue;
      if (!readCanvasDoc(entry.id)) continue;

      void syncCanvasEntry(entry);
    }
  }, [canvases, syncStatusById]);

  // Called by the active canvas's document on every autosave (see useIdeaMap onPersist).
  function recordActiveMeta(meta: ActiveCanvasMeta) {
    commitFromCurrent((current) => {
      const id = current.activeId;
      if (!id) return current;

      const activeEntry = current.canvases.find((entry) => entry.id === id);
      if (
        activeEntry &&
        activeEntry.title === meta.title &&
        activeEntry.nodeCount === meta.nodeCount
      ) {
        // Title and structure unchanged — skip the write to avoid an autosave feedback loop.
        return current;
      }

      return {
        ...current,
        canvases: current.canvases.map((entry) =>
          entry.id === id
            ? { ...entry, title: meta.title, nodeCount: meta.nodeCount, updatedAt: meta.updatedAt }
            : entry,
        ),
      };
    });
  }

  function recordActiveRemote(remote: RemoteMapRef) {
    const id = index.activeId;
    if (!id) return;

    commitFromCurrent((current) => ({
      ...current,
      canvases: current.canvases.map((entry) =>
        entry.id === id
          ? {
            ...entry,
            remoteMapId: remote.mapId,
            remoteRevision: remote.revision,
            syncedAt: Date.now(),
          }
          : entry,
      ),
    }));
  }

  return {
    canvases,
    activeCanvasId,
    activeCanvas,
    createCanvas,
    openCanvas,
    goHome,
    renameCanvas,
    deleteCanvas,
    importCanvasExport,
    syncStatusById,
    recordActiveMeta,
    recordActiveRemote,
  };
}
