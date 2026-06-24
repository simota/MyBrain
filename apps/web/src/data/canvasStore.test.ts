import { beforeEach, describe, expect, test } from 'vitest';
import {
  canvasDocKey,
  loadCanvasIndex,
  renameCanvasDoc,
  saveCanvasIndex,
} from './canvasStore';

const LEGACY_DRAFT_KEY = 'ideamap.local-draft.v1';
const INDEX_KEY = 'ideamap.canvas-index.v1';

function legacyDraft(theme: string) {
  return JSON.stringify({
    version: 1,
    hasStarted: true,
    theme,
    mode: '深掘り',
    nodes: [{ id: 'root', label: theme, type: 'root' }, { id: 'a', label: 'A', type: 'idea' }],
    connections: [],
    ghosts: [],
    nodeComments: [],
    selectedNodeId: 'root',
    selectedPromptActionId: 'customer_profile',
  });
}

describe('canvasStore', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test('returns an empty index when nothing is stored', () => {
    const index = loadCanvasIndex();

    expect(index.activeId).toBeNull();
    expect(index.canvases).toHaveLength(0);
  });

  test('migrates a pre-multi-canvas single draft into the first active canvas', () => {
    localStorage.setItem(LEGACY_DRAFT_KEY, legacyDraft('製造業向け業務支援'));

    const index = loadCanvasIndex();

    expect(index.canvases).toHaveLength(1);
    const [entry] = index.canvases;
    expect(entry.title).toBe('製造業向け業務支援');
    expect(entry.nodeCount).toBe(2);
    expect(index.activeId).toBe(entry.id);

    // The document is moved to its per-canvas slot and the legacy key is cleared.
    expect(localStorage.getItem(canvasDocKey(entry.id))).toContain('製造業向け業務支援');
    expect(localStorage.getItem(LEGACY_DRAFT_KEY)).toBeNull();
  });

  test('does not re-migrate once a canvas index already exists', () => {
    saveCanvasIndex({ version: 1, activeId: null, canvases: [] });
    localStorage.setItem(LEGACY_DRAFT_KEY, legacyDraft('別案'));

    const index = loadCanvasIndex();

    expect(index.canvases).toHaveLength(0);
    // An existing (even empty) index wins; the stray legacy draft is left untouched, not imported.
    expect(localStorage.getItem(LEGACY_DRAFT_KEY)).not.toBeNull();
  });

  test('rename rewrites the stored document theme and root node label', () => {
    localStorage.setItem(LEGACY_DRAFT_KEY, legacyDraft('旧名'));
    const index = loadCanvasIndex();
    const id = index.canvases[0].id;

    renameCanvasDoc(id, '新名');

    const doc = JSON.parse(localStorage.getItem(canvasDocKey(id)) as string);
    expect(doc.theme).toBe('新名');
    expect(doc.nodes.find((node: { id: string }) => node.id === 'root').label).toBe('新名');
  });

  test('persists and reloads the active id', () => {
    saveCanvasIndex({
      version: 1,
      activeId: 'canvas-x',
      canvases: [{ id: 'canvas-x', title: 'X', nodeCount: 1, createdAt: 1, updatedAt: 1, remoteProjectId: 'project-db-1', remoteMapId: 'map-db-1', syncedAt: 2 }],
    });

    expect(loadCanvasIndex().activeId).toBe('canvas-x');
    expect(loadCanvasIndex().canvases[0].remoteMapId).toBe('map-db-1');
  });

  test('drops a stored active id that no longer matches a canvas', () => {
    localStorage.setItem(
      INDEX_KEY,
      JSON.stringify({ version: 1, activeId: 'missing', canvases: [] }),
    );

    expect(loadCanvasIndex().activeId).toBeNull();
  });
});
