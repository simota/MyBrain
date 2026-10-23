// True when a key event is aimed at a field that consumes typed characters (text inputs, selects with
// type-ahead, rich-text editors), so single-key shortcuts must leave it alone.
export function isEditableTarget(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'));
}
