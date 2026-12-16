import { isEditableTarget } from './editableTarget';

/**
 * Drops the text caret once focus has moved from a field to the map. Browsers keep a collapsed selection
 * where the last field was; nothing shows it, but Chromium looks for the nearest text position from there
 * on every frame, which means walking through the notes of every card (8 ms a frame on a 180-node map).
 * Text the user has actually selected is left alone.
 */
export function dropStrayCaret() {
  if (isEditableTarget(document.activeElement)) return;
  const selection = window.getSelection();
  if (selection && selection.rangeCount > 0 && selection.isCollapsed) selection.removeAllRanges();
}
