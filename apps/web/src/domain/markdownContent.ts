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

export function initialMarkdownFromText(input: { label: string; reason?: string; description?: string; subitems?: string[] }) {
  const lines = [input.reason, input.description, ...(input.subitems ?? [])].map((value) => value?.trim()).filter(Boolean);
  return lines.length > 0 ? lines.join('\n') : input.label.trim();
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
