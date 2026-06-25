// Local, browser-only multi-canvas store. This is the v0.x "minimal local persistence slot"
// (docs/18_product_roadmap.md TM-0.3a) — NOT the v1.0 DB/auth layer. Each canvas owns one map
// document (the same shape useIdeaMap persists), keyed separately, plus a small shared index that
// the home screen lists without loading every full document.

const INDEX_KEY = 'ideamap.canvas-index.v1';
const LEGACY_DRAFT_KEY = 'ideamap.local-draft.v1';
const DOC_KEY_PREFIX = 'ideamap.canvas.';
const DOC_KEY_SUFFIX = '.v1';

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

export interface CanvasIndex {
  version: 1;
  activeId: string | null;
  canvases: CanvasIndexEntry[];
}

export const UNTITLED_CANVAS_TITLE = '無題のキャンバス';

export function canvasDocKey(id: string) {
  return `${DOC_KEY_PREFIX}${id}${DOC_KEY_SUFFIX}`;
}

function emptyIndex(): CanvasIndex {
  return { version: 1, activeId: null, canvases: [] };
}

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch (_error: unknown) {
    return null;
  }
}

export function makeCanvasId(): string {
  // crypto.randomUUID is available in modern browsers and the jsdom/Node test runtime; fall back to
  // a timestamp-based id where it is missing so canvas creation never throws.
  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoApi?.randomUUID) return `canvas-${cryptoApi.randomUUID()}`;
  return `canvas-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function stripRemovedDraftFields(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const { ghosts: _removedGhosts, ...draft } = value;
  return draft;
}

function parseIndex(raw: string | null): CanvasIndex | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.canvases)) return null;

    const canvases = parsed.canvases.flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.title !== 'string') return [];
      const output: CanvasIndexEntry = {
        id: entry.id,
        title: entry.title,
        nodeCount: typeof entry.nodeCount === 'number' ? entry.nodeCount : 0,
        createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : Date.now(),
        updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : Date.now(),
      };
      if (typeof entry.remoteMapId === 'string') output.remoteMapId = entry.remoteMapId;
      if (typeof entry.remoteRevision === 'number') output.remoteRevision = entry.remoteRevision;
      if (typeof entry.syncedAt === 'number') output.syncedAt = entry.syncedAt;
      return [output];
    });
    const activeId = typeof parsed.activeId === 'string' && canvases.some((c) => c.id === parsed.activeId)
      ? parsed.activeId
      : null;

    return { version: 1, activeId, canvases };
  } catch (_error: unknown) {
    return null;
  }
}

// Convert a pre-multi-canvas single draft into the first canvas so existing local work is not lost.
function migrateLegacyDraft(storage: Storage): CanvasIndex | null {
  const raw = storage.getItem(LEGACY_DRAFT_KEY);
  if (!raw) return null;

  let draft: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    draft = parsed;
  } catch (_error: unknown) {
    return null;
  }

  const id = makeCanvasId();
  const now = Date.now();
  const theme = typeof draft.theme === 'string' ? draft.theme : UNTITLED_CANVAS_TITLE;
  const nodeCount = Array.isArray(draft.nodes) ? draft.nodes.length : 0;
  const index: CanvasIndex = {
    version: 1,
    activeId: id,
    canvases: [{ id, title: theme.trim() || UNTITLED_CANVAS_TITLE, nodeCount, createdAt: now, updatedAt: now }],
  };

  try {
    storage.setItem(canvasDocKey(id), JSON.stringify(stripRemovedDraftFields(draft)));
    storage.setItem(INDEX_KEY, JSON.stringify(index));
    storage.removeItem(LEGACY_DRAFT_KEY);
  } catch (_error: unknown) {
    // Best-effort migration: if storage writes fail, fall through to an empty store.
    return null;
  }

  return index;
}

export function loadCanvasIndex(): CanvasIndex {
  const storage = getStorage();
  if (!storage) return emptyIndex();

  const existing = parseIndex(storage.getItem(INDEX_KEY));
  if (existing) return existing;

  return migrateLegacyDraft(storage) ?? emptyIndex();
}

export function saveCanvasIndex(index: CanvasIndex): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(INDEX_KEY, JSON.stringify(index));
  } catch (_error: unknown) {
    // Local persistence is best-effort; the in-memory library state stays the source of truth.
  }
}

export function removeCanvasDoc(id: string): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(canvasDocKey(id));
  } catch (_error: unknown) {
    // ignore
  }
}

export function readCanvasDoc(id: string): unknown | null {
  const storage = getStorage();
  if (!storage) return null;

  try {
    const raw = storage.getItem(canvasDocKey(id));
    return raw ? stripRemovedDraftFields(JSON.parse(raw)) : null;
  } catch (_error: unknown) {
    return null;
  }
}

export function writeCanvasDoc(id: string, draft: unknown): boolean {
  const storage = getStorage();
  if (!storage) return false;

  try {
    storage.setItem(canvasDocKey(id), JSON.stringify(draft));
    return true;
  } catch (_error: unknown) {
    return false;
  }
}

// Rename rewrites the canvas's stored document so its theme (the central node label) stays the
// single source of truth for the title — autosave re-derives the index title from the theme, so a
// rename that only touched the index would be overwritten on the next edit.
export function renameCanvasDoc(id: string, title: string): void {
  const storage = getStorage();
  if (!storage) return;

  const raw = storage.getItem(canvasDocKey(id));
  if (!raw) return;

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return;

    parsed.theme = title;
    if (Array.isArray(parsed.nodes)) {
      parsed.nodes = parsed.nodes.map((node) =>
        isRecord(node) && node.id === 'root' ? { ...node, label: title } : node,
      );
    }
    storage.setItem(canvasDocKey(id), JSON.stringify(parsed));
  } catch (_error: unknown) {
    // ignore — the index title update still applies even if the document patch fails.
  }
}
