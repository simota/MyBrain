import type { NodeMarkdownContent } from './types';

export function emptyMarkdownContent(): NodeMarkdownContent {
  return { body: '', updatedAt: new Date(0).toISOString() };
}

export function normalizeMarkdownContent(content: NodeMarkdownContent | undefined): NodeMarkdownContent {
  if (!content) return emptyMarkdownContent();
  return {
    body: typeof content.body === 'string' ? content.body : '',
    updatedAt: typeof content.updatedAt === 'string' ? content.updatedAt : new Date().toISOString(),
  };
}

export function markdownContentFromBody(body: string, updatedAt = new Date().toISOString()): NodeMarkdownContent {
  return { body, updatedAt };
}

export function markdownPlainText(body: string): string[] {
  return body
    .split(/\r?\n/)
    .map((line) => line
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s?/, '')
      .replace(/^[-*+]\s+\[[ xX]\]\s+/, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+\.\s+/, '')
      .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[`*_~]/g, '')
      .trim())
    .filter(Boolean);
}

export interface MarkdownExcerpt { body: string; truncated: boolean }

/**
 * The opening of a note, for a map card. A card that carried a whole note turned a large map into a
 * wall of small text and buried its structure; the full note stays readable and editable in the
 * Thinking Panel. Cuts at line ends only, and closes a code fence it would otherwise leave open.
 */
export function markdownExcerpt(body: string, limits = { lines: 4, chars: 160 }): MarkdownExcerpt {
  const lines = body.split(/\r?\n/);
  const kept: string[] = [];
  let textLines = 0;
  let chars = 0;
  let inFence = false;
  for (const line of lines) {
    const text = line.trim();
    if (text) {
      if (textLines >= limits.lines || (textLines > 0 && chars + text.length > limits.chars)) {
        if (inFence) kept.push('```');
        return { body: kept.join('\n').trimEnd(), truncated: true };
      }
      textLines += 1;
      chars += text.length;
      if (text.startsWith('```')) inFence = !inFence;
    }
    kept.push(line);
  }
  return { body, truncated: false };
}
