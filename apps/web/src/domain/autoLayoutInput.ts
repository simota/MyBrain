import { markdownPlainText } from './markdownContent';
import type { IdeaNode } from './types';

// What the auto-layout reads from a card to size it. Shared by the TypeScript layout (autoLayout.ts)
// and the input it writes for the Wasm layout (autoLayoutWasm.ts), which must agree on card heights.

export interface AutoLayoutOptions {
  /** Whether cards show their subitems and Markdown preview. Defaults to true. */
  showDetails?: boolean;
}

export const showsDetails = (options: AutoLayoutOptions) => options.showDetails !== false;

// A card wraps its Markdown preview at about this many characters per line.
const MARKDOWN_WRAP_CHARS = 28;

/** Lines the card's Markdown preview takes once wrapped; 0 without Markdown. */
export function markdownVisualLineCount(node: IdeaNode): number {
  const body = node.markdownContent?.body.trim();
  if (!body) return 0;
  return markdownPlainText(body).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / MARKDOWN_WRAP_CHARS)), 0);
}
