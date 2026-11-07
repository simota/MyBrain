// Browser fallback for saving a file when the desktop file dialog is unavailable: click a temporary
// object-URL link. The URL is revoked on the next task, after the browser has started the download
// (revoking synchronously can cancel it in some browsers).
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
