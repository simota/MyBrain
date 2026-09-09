export interface DesktopRuntimeConfig {
  desktopMode: boolean;
  apiBaseUrl?: string;
  apiToken?: string;
  mcp?: {
    enabled: boolean;
    endpointUrl?: string;
    token?: string;
  };
  startupError?: string;
  capabilities?: {
    clipboard?: boolean;
    fileDialog?: boolean;
  };
}

function isWindowAvailable(): boolean {
  return typeof window !== 'undefined';
}

export function isTauriRuntime(): boolean {
  if (!isWindowAvailable()) return false;
  return '__TAURI_INTERNALS__' in window || '__TAURI__' in window;
}

export function getDesktopRuntimeConfig(): DesktopRuntimeConfig | null {
  if (!isWindowAvailable()) return null;
  return window.__IDEAMAP_DESKTOP__ ?? null;
}

export async function loadDesktopRuntimeConfig(): Promise<DesktopRuntimeConfig | null> {
  if (!isTauriRuntime()) return null;

  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const config = await invoke<DesktopRuntimeConfig>('desktop_runtime_config');
    window.__IDEAMAP_DESKTOP__ = config;
    return config;
  } catch (_error: unknown) {
    const config: DesktopRuntimeConfig = {
      desktopMode: true,
      mcp: { enabled: false },
      startupError: 'デスクトップローカルAPIを起動できませんでした。',
      capabilities: { clipboard: false, fileDialog: false },
    };
    window.__IDEAMAP_DESKTOP__ = config;
    return config;
  }
}
