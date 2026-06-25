import { getDesktopRuntimeConfig } from './desktopRuntime';

type DesktopFileStatus = 'saved' | 'selected' | 'cancelled' | 'unavailable' | 'failed';

export type DesktopSaveResult = { status: Exclude<DesktopFileStatus, 'selected'> };
export type DesktopOpenJsonResult =
  | { status: 'selected'; value: unknown }
  | { status: Exclude<DesktopFileStatus, 'saved' | 'selected'>; reason?: string };

function hasDesktopFileDialog(): boolean {
  const config = getDesktopRuntimeConfig();
  return Boolean(config?.desktopMode && config.capabilities?.fileDialog);
}

export async function saveDesktopTextFile(input: {
  body: string;
  filename: string;
  extension: string;
}): Promise<DesktopSaveResult> {
  if (!hasDesktopFileDialog()) return { status: 'unavailable' };

  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const saved = await invoke<boolean>('save_file', {
      request: {
        fileName: input.filename,
        extension: input.extension,
        contents: input.body,
      },
    });
    return { status: saved ? 'saved' : 'cancelled' };
  } catch (_error: unknown) {
    return { status: 'failed' };
  }
}

export async function saveDesktopBlobFile(input: {
  blob: Blob;
  filename: string;
  extension: string;
}): Promise<DesktopSaveResult> {
  if (!hasDesktopFileDialog()) return { status: 'unavailable' };

  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const saved = await invoke<boolean>('save_file', {
      request: {
        fileName: input.filename,
        extension: input.extension,
        contentsBase64: await blobToBase64(input.blob),
      },
    });
    return { status: saved ? 'saved' : 'cancelled' };
  } catch (_error: unknown) {
    return { status: 'failed' };
  }
}

export async function openDesktopJsonFile(): Promise<DesktopOpenJsonResult> {
  if (!hasDesktopFileDialog()) return { status: 'unavailable' };

  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const contents = await invoke<string | null>('open_json_file');
    if (!contents) return { status: 'cancelled' };
    return { status: 'selected', value: JSON.parse(contents) };
  } catch (_error: unknown) {
    return { status: 'failed', reason: 'JSON ファイルを読み込めませんでした。' };
  }
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary);
}
