import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { initialNodes } from '../data/seed';
import { canvasDocKey, loadCanvasIndex, readCanvasDoc, writeCanvasDoc } from '../data/canvasStore';
import { buildIdeaMapExport } from '../domain/exportContent';
import type { LocalIdeaMapDraft } from '../lib/persistence';
import { useCanvasLibrary } from './useCanvasLibrary';

describe('useCanvasLibrary', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  test('keeps remote sync metadata when active canvas metadata autosaves after DB sync', () => {
    const { result, rerender } = renderHook(() => useCanvasLibrary());
    let canvasId = '';

    act(() => {
      canvasId = result.current.createCanvas();
    });
    rerender();

    act(() => {
      result.current.recordActiveRemote({
        mapId: 'map-db-1',
        revision: 2,
      });
      result.current.recordActiveMeta({
        title: '同期済みキャンバス',
        nodeCount: 3,
        updatedAt: 1234,
      });
    });

    const entry = loadCanvasIndex().canvases.find((canvas) => canvas.id === canvasId);
    expect(entry).toMatchObject({
      title: '同期済みキャンバス',
      nodeCount: 3,
      remoteMapId: 'map-db-1',
      remoteRevision: 2,
    });
  });

  test('automatically imports a local draft with the default local API URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ map_id: 'map-db-1', revision: 1 }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { result, rerender } = renderHook(() => useCanvasLibrary());
    let canvasId = '';

    act(() => {
      canvasId = result.current.createCanvas();
    });
    rerender();

    writeCanvasDoc(canvasId, { version: 1, theme: '自動同期キャンバス' });
    act(() => {
      result.current.recordActiveMeta({
        title: '自動同期キャンバス',
        nodeCount: 1,
        updatedAt: 1234,
      });
    });

    await waitFor(() => {
      const entry = loadCanvasIndex().canvases.find((canvas) => canvas.id === canvasId);
      expect(entry?.remoteMapId).toBe('map-db-1');
    });
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/v1/maps:import-local-draft', expect.any(Object));
  });

  test('does not auto-retry continuously after a DB sync failure', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    const { result, rerender } = renderHook(() => useCanvasLibrary());
    let canvasId = '';

    act(() => {
      canvasId = result.current.createCanvas();
    });
    rerender();

    writeCanvasDoc(canvasId, { version: 1, theme: '失敗する自動同期キャンバス' });
    act(() => {
      result.current.recordActiveMeta({
        title: '失敗する自動同期キャンバス',
        nodeCount: 1,
        updatedAt: 1234,
      });
    });

    await waitFor(() => {
      expect(result.current.syncStatusById[canvasId]).toBe('failed');
    });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('imports an export JSON as a new active canvas without overwriting existing canvases', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 500 })));
    const { result } = renderHook(() => useCanvasLibrary());
    let originalId = '';

    act(() => {
      originalId = result.current.createCanvas();
    });
    writeCanvasDoc(originalId, { version: 1, theme: '既存キャンバス' });

    const draft: LocalIdeaMapDraft = {
      version: 1,
      hasStarted: true,
      theme: '読み込みキャンバス',
      mode: '深掘り',
      nodes: initialNodes.map((node) => (node.id === 'root' ? { ...node, label: '読み込みキャンバス' } : node)),
      connections: [],
      nodeComments: [],
      selectedNodeId: 'root',
      selectedPromptActionId: 'customer_profile',
    };

    act(() => {
      expect(result.current.importCanvasExport(buildIdeaMapExport(draft))).toEqual({
        status: 'ok',
        title: '読み込みキャンバス',
      });
    });

    const index = loadCanvasIndex();
    expect(index.activeId).not.toBe(originalId);
    expect(index.canvases).toHaveLength(2);
    expect(index.canvases.find((canvas) => canvas.id === originalId)?.title).toBe('無題のキャンバス');
    expect(localStorage.getItem(canvasDocKey(originalId))).toContain('既存キャンバス');
    expect(readCanvasDoc(index.activeId ?? '')).toMatchObject({
      theme: '読み込みキャンバス',
      selectedNodeId: 'root',
    });
  });

  test('rejects invalid export JSON during import', () => {
    const { result } = renderHook(() => useCanvasLibrary());

    act(() => {
      expect(result.current.importCanvasExport({ schemaVersion: 'unknown' })).toEqual({
        status: 'invalid',
        reason: 'Unsupported export schema version.',
      });
    });

    expect(loadCanvasIndex().canvases).toHaveLength(0);
  });
});
