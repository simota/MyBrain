import { useMemo, useState } from 'react';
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
import { createPersistenceClient } from '../lib/persistence';
import type { DeletedRemoteMap, RemoteMapRef } from '../lib/persistence';

// Metadata reported by the active canvas's document whenever it autosaves, so the index stays in
// sync without the home screen ever loading a full document.
export interface ActiveCanvasMeta {
  title: string;
  nodeCount: number;
  updatedAt: number;
}

export type CanvasSyncStatus = 'idle' | 'syncing' | 'synced' | 'failed' | 'conflict' | 'unconfigured';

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
  const [restoreStatus, setRestoreStatus] = useState<CanvasSyncStatus>('idle');
  const [deletedRemoteMaps, setDeletedRemoteMaps] = useState<DeletedRemoteMap[]>([]);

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

  async function syncCanvas(id: string) {
    const entry = index.canvases.find((item) => item.id === id);
    if (!entry) return false;

    const client = createPersistenceClient();
    if (!client) {
      setSyncStatusById((current) => ({ ...current, [id]: 'unconfigured' }));
      return false;
    }

    const draft = readCanvasDoc(id);
    if (!draft) {
      setSyncStatusById((current) => ({ ...current, [id]: 'failed' }));
      return false;
    }

    setSyncStatusById((current) => ({ ...current, [id]: 'syncing' }));
    const result = entry.remoteMapId
      ? await client.saveMap({ mapId: entry.remoteMapId, projectId: entry.remoteProjectId, expectedRevision: entry.remoteRevision, draft })
      : await client.importLocalDraft({ draft, projectTitle: entry.title, importId: id });

    if (result.status === 'conflict') {
      setSyncStatusById((current) => ({ ...current, [id]: 'conflict' }));
      return false;
    }
    if (result.status !== 'ok') {
      setSyncStatusById((current) => ({ ...current, [id]: 'failed' }));
      return false;
    }

    const syncedAt = Date.now();
    commitFromCurrent((current) => ({
      ...current,
      canvases: current.canvases.map((item) =>
        item.id === id
          ? { ...item, remoteProjectId: result.remote.projectId, remoteMapId: result.remote.mapId, remoteRevision: result.remote.revision, syncedAt }
          : item,
      ),
    }));
    setSyncStatusById((current) => ({ ...current, [id]: 'synced' }));
    return true;
  }

  async function restoreRemoteCanvases() {
    const client = createPersistenceClient();
    if (!client) {
      setRestoreStatus('unconfigured');
      return false;
    }

    setRestoreStatus('syncing');
    const result = await client.restoreRemoteMaps();
    if (result.status !== 'ok') {
      setRestoreStatus('failed');
      return false;
    }

    commitFromCurrent((current) => {
      const nextById = new Map(current.canvases.map((entry) => [entry.id, entry]));
      for (const remoteMap of result.maps) {
        const existing = current.canvases.find((entry) => entry.remoteMapId === remoteMap.remote.mapId);
        const id = existing?.id ?? `canvas-db-${remoteMap.remote.mapId}`;
        if (!writeCanvasDoc(id, remoteMap.draft)) continue;

        nextById.set(id, {
          id,
          title: remoteMap.title,
          nodeCount: remoteMap.nodeCount,
          createdAt: existing?.createdAt ?? remoteMap.updatedAt,
          updatedAt: remoteMap.updatedAt,
          remoteProjectId: remoteMap.remote.projectId,
          remoteMapId: remoteMap.remote.mapId,
          remoteRevision: remoteMap.remote.revision,
          syncedAt: Date.now(),
        });
      }

      return { ...current, canvases: Array.from(nextById.values()) };
    });
    setRestoreStatus('synced');
    return true;
  }

  async function loadDeletedRemoteMaps() {
    const client = createPersistenceClient();
    if (!client) {
      setRestoreStatus('unconfigured');
      return false;
    }
    setRestoreStatus('syncing');
    const result = await client.listDeletedMaps();
    if (result.status !== 'ok') {
      setRestoreStatus('failed');
      return false;
    }
    setDeletedRemoteMaps(result.maps);
    setRestoreStatus('synced');
    return true;
  }

  async function restoreDeletedRemoteMap(mapId: string) {
    const client = createPersistenceClient();
    if (!client) {
      setRestoreStatus('unconfigured');
      return false;
    }
    setRestoreStatus('syncing');
    const result = await client.restoreMap({ mapId });
    if (result.status !== 'ok') {
      setRestoreStatus('failed');
      return false;
    }
    setDeletedRemoteMaps((current) => current.filter((item) => item.remote.mapId !== mapId));
    const restored = await restoreRemoteCanvases();
    setRestoreStatus(restored ? 'synced' : 'failed');
    return restored;
  }

  async function purgeDeletedRemoteMaps() {
    const client = createPersistenceClient();
    if (!client) {
      setRestoreStatus('unconfigured');
      return false;
    }
    setRestoreStatus('syncing');
    const result = await client.purgeDeletedMaps({});
    if (result.status !== 'ok') {
      setRestoreStatus('failed');
      return false;
    }
    setDeletedRemoteMaps([]);
    setRestoreStatus('synced');
    return true;
  }

  // Called by the active canvas's document on every autosave (see useIdeaMap onPersist).
  function recordActiveMeta(meta: ActiveCanvasMeta) {
    const id = index.activeId;
    if (!id) return;

    const current = index.canvases.find((entry) => entry.id === id);
    if (
      current &&
      current.title === meta.title &&
      current.nodeCount === meta.nodeCount
    ) {
      // Title and structure unchanged — skip the write to avoid an autosave feedback loop.
      return;
    }

    commit({
      ...index,
      canvases: index.canvases.map((entry) =>
        entry.id === id
          ? { ...entry, title: meta.title, nodeCount: meta.nodeCount, updatedAt: meta.updatedAt }
          : entry,
      ),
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
            remoteProjectId: remote.projectId,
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
    syncCanvas,
    restoreRemoteCanvases,
    loadDeletedRemoteMaps,
    restoreDeletedRemoteMap,
    purgeDeletedRemoteMaps,
    syncStatusById,
    restoreStatus,
    deletedRemoteMaps,
    recordActiveMeta,
    recordActiveRemote,
  };
}
