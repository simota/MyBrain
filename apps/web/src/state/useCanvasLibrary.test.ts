import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { loadCanvasIndex, writeCanvasDoc } from '../data/canvasStore';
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
        projectId: 'project-db-1',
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
      remoteProjectId: 'project-db-1',
      remoteMapId: 'map-db-1',
      remoteRevision: 2,
    });
  });

  test('automatically imports a local draft with the default local API URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ project_id: 'project-db-1', map_id: 'map-db-1', revision: 1 }), {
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
});
