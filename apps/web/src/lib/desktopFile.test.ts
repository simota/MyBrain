import { beforeEach, describe, expect, test, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { openDesktopJsonFile, saveDesktopBlobFile, saveDesktopTextFile } from './desktopFile';

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);

describe('desktop file helpers', () => {
  beforeEach(() => {
    delete window.__IDEAMAP_DESKTOP__;
    invokeMock.mockReset();
  });

  test('returns unavailable outside desktop file-dialog mode', async () => {
    await expect(saveDesktopTextFile({ body: '{}', filename: 'map.json', extension: 'json' })).resolves.toEqual({
      status: 'unavailable',
    });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  test('saves text files through the Tauri file command', async () => {
    window.__IDEAMAP_DESKTOP__ = {
      desktopMode: true,
      apiBaseUrl: 'http://127.0.0.1:49152',
      capabilities: { fileDialog: true },
    };
    invokeMock.mockResolvedValue(true);

    await expect(saveDesktopTextFile({ body: '# Export', filename: 'map.md', extension: 'md' })).resolves.toEqual({
      status: 'saved',
    });
    expect(invokeMock).toHaveBeenCalledWith('save_file', {
      request: {
        fileName: 'map.md',
        extension: 'md',
        contents: '# Export',
      },
    });
  });

  test('saves text files through the Tauri file command when the local API is unavailable', async () => {
    window.__IDEAMAP_DESKTOP__ = {
      desktopMode: true,
      startupError: 'デスクトップローカルAPIを起動できませんでした。',
      capabilities: { fileDialog: true },
    };
    invokeMock.mockResolvedValue(true);

    await expect(saveDesktopTextFile({ body: '{}', filename: 'map.json', extension: 'json' })).resolves.toEqual({
      status: 'saved',
    });
    expect(invokeMock).toHaveBeenCalledWith('save_file', {
      request: {
        fileName: 'map.json',
        extension: 'json',
        contents: '{}',
      },
    });
  });

  test('saves blobs as base64 through the Tauri file command', async () => {
    window.__IDEAMAP_DESKTOP__ = {
      desktopMode: true,
      apiBaseUrl: 'http://127.0.0.1:49152',
      capabilities: { fileDialog: true },
    };
    invokeMock.mockResolvedValue(true);

    await expect(saveDesktopBlobFile({ blob: new Blob(['PNG']), filename: 'map.png', extension: 'png' })).resolves.toEqual({
      status: 'saved',
    });
    expect(invokeMock).toHaveBeenCalledWith('save_file', {
      request: {
        fileName: 'map.png',
        extension: 'png',
        contentsBase64: 'UE5H',
      },
    });
  });

  test('opens and parses JSON through the Tauri file command', async () => {
    window.__IDEAMAP_DESKTOP__ = {
      desktopMode: true,
      apiBaseUrl: 'http://127.0.0.1:49152',
      capabilities: { fileDialog: true },
    };
    invokeMock.mockResolvedValue('{"version":"ideamap.export.v1"}');

    await expect(openDesktopJsonFile()).resolves.toEqual({
      status: 'selected',
      value: { version: 'ideamap.export.v1' },
    });
    expect(invokeMock).toHaveBeenCalledWith('open_json_file');
  });
});
