/// <reference types="vite/client" />

interface Window {
  __IDEAMAP_DESKTOP__?: import('./lib/desktopRuntime').DesktopRuntimeConfig;
  __TAURI__?: unknown;
  __TAURI_INTERNALS__?: unknown;
}
