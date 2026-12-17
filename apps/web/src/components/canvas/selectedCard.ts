// The selected node's card. Only that card is a Tab stop on the canvas, so returning the keyboard to
// the map means focusing it.
export const SELECTED_CARD_SELECTOR = '.map-node[aria-pressed="true"]';

/**
 * Focuses the selected card after the next frame, once a pending render has drawn it. Pass
 * `{ preventScroll: true }` when the viewport is already placed and focusing must not scroll it.
 */
export function focusSelectedCardNextFrame(options?: FocusOptions) {
  requestAnimationFrame(() => document.querySelector<HTMLElement>(SELECTED_CARD_SELECTOR)?.focus(options));
}
