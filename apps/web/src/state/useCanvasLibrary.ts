import { useMemo, useState } from 'react';
import {
  loadCanvasIndex,
  makeCanvasId,
  removeCanvasDoc,
  renameCanvasDoc,
  saveCanvasIndex,
  UNTITLED_CANVAS_TITLE,
  type CanvasIndex,
  type CanvasIndexEntry,
} from '../data/canvasStore';

// Metadata reported by the active canvas's document whenever it autosaves, so the index stays in
// sync without the home screen ever loading a full document.
export interface ActiveCanvasMeta {
  title: string;
  nodeCount: number;
  updatedAt: number;
}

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

  // Newest-first so the home screen leads with the most recently touched canvas.
  const canvases = useMemo(
    () => [...index.canvases].sort((a, b) => b.updatedAt - a.updatedAt),
    [index.canvases],
  );
  const activeCanvasId = index.activeId;

  function commit(next: CanvasIndex) {
    setIndex(next);
    saveCanvasIndex(next);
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
    removeCanvasDoc(id);
    const remaining = index.canvases.filter((entry) => entry.id !== id);
    commit({
      ...index,
      activeId: index.activeId === id ? null : index.activeId,
      canvases: remaining,
    });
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

  return {
    canvases,
    activeCanvasId,
    createCanvas,
    openCanvas,
    goHome,
    renameCanvas,
    deleteCanvas,
    recordActiveMeta,
  };
}
