import { getDesktopRuntimeConfig } from './desktopRuntime';

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_error: unknown) {
    // Fall through to the desktop command when the WebView denies browser clipboard access.
  }

  if (!getDesktopRuntimeConfig()?.desktopMode) return false;

  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('write_clipboard_text', { text });
    return true;
  } catch (_error: unknown) {
    return false;
  }
}
