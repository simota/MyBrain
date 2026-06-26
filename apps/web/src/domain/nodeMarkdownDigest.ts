export type NodeMarkdownDigestDensity = 'compact' | 'focused';

export type NodeMarkdownDigestItem =
  | { kind: 'heading'; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'task'; text: string }
  | { kind: 'taskProgress'; completed: number; total: number }
  | { kind: 'quote'; text: string }
  | { kind: 'table'; rows: number; columns: number; header: string[]; sample: string[] }
  | { kind: 'code'; language?: string; lines: number; preview: string[] }
  | { kind: 'image'; alt: string }
  | { kind: 'more'; count: number };

export interface NodeMarkdownDigest {
  density: NodeMarkdownDigestDensity;
  items: NodeMarkdownDigestItem[];
  omittedCount: number;
}

interface DigestLimits {
  maxItems: number;
  maxTaskItems: number;
  maxParagraphLines: number;
  maxQuoteLines: number;
  maxCodePreviewLines: number;
  includeTableSample: boolean;
}

const LIMITS: Record<NodeMarkdownDigestDensity, DigestLimits> = {
  compact: {
    maxItems: 3,
    maxTaskItems: 1,
    maxParagraphLines: 2,
    maxQuoteLines: 1,
    maxCodePreviewLines: 0,
    includeTableSample: false,
  },
  focused: {
    maxItems: 6,
    maxTaskItems: 3,
    maxParagraphLines: 3,
    maxQuoteLines: 2,
    maxCodePreviewLines: 2,
    includeTableSample: true,
  },
};

interface ParsedMarkdown {
  headings: string[];
  paragraphs: string[];
  tasks: { text: string; checked: boolean }[];
  quotes: string[];
  tables: { rows: string[][] }[];
  codeBlocks: { language?: string; lines: string[] }[];
  images: { alt: string }[];
  blockCount: number;
}

export function buildNodeMarkdownDigest(body: string, density: NodeMarkdownDigestDensity = 'compact'): NodeMarkdownDigest {
  const limits = LIMITS[density];
  const parsed = parseMarkdown(body);
  const candidates: NodeMarkdownDigestItem[] = [];

  const heading = parsed.headings[0];
  if (heading) candidates.push({ kind: 'heading', text: heading });

  const unfinishedTasks = parsed.tasks.filter((task) => !task.checked).slice(0, limits.maxTaskItems);
  for (const task of unfinishedTasks) candidates.push({ kind: 'task', text: task.text });

  if (parsed.tasks.length > 0) {
    candidates.push({
      kind: 'taskProgress',
      completed: parsed.tasks.filter((task) => task.checked).length,
      total: parsed.tasks.length,
    });
  }

  const paragraph = parsed.paragraphs[0];
  if (paragraph) candidates.push({ kind: 'paragraph', text: clampVisualLines(paragraph, limits.maxParagraphLines) });

  const quote = parsed.quotes[0];
  if (quote) candidates.push({ kind: 'quote', text: clampVisualLines(quote, limits.maxQuoteLines) });

  const table = parsed.tables[0];
  if (table) {
    const header = table.rows[0] ?? [];
    const sample = limits.includeTableSample ? table.rows[1] ?? [] : [];
    candidates.push({
      kind: 'table',
      rows: Math.max(0, table.rows.length - 1),
      columns: header.length,
      header,
      sample,
    });
  }

  const codeBlock = parsed.codeBlocks[0];
  if (codeBlock) {
    candidates.push({
      kind: 'code',
      language: codeBlock.language,
      lines: codeBlock.lines.length,
      preview: codeBlock.lines.slice(0, limits.maxCodePreviewLines).map((line) => clampText(line, 72)),
    });
  }

  const image = parsed.images[0];
  if (image) candidates.push({ kind: 'image', alt: image.alt || '画像' });

  const rawOmittedCount = Math.max(0, parsed.blockCount - candidates.length);
  const totalRows = candidates.length + (rawOmittedCount > 0 ? 1 : 0);
  const needsReservedMoreRow = totalRows > limits.maxItems;
  const visibleLimit = needsReservedMoreRow ? Math.max(0, limits.maxItems - 1) : limits.maxItems;
  const visible = candidates.slice(0, visibleLimit);
  const omittedCount = Math.max(0, candidates.length - visible.length + rawOmittedCount);
  const items = omittedCount > 0
    ? [...visible, { kind: 'more' as const, count: omittedCount }]
    : visible;

  return {
    density,
    items,
    omittedCount,
  };
}

export function nodeMarkdownDigestVisualLineCount(body: string, density: NodeMarkdownDigestDensity = 'focused'): number {
  return buildNodeMarkdownDigest(body, density).items.reduce((sum, item) => {
    switch (item.kind) {
      case 'code':
        return sum + 1 + item.preview.length;
      case 'table':
        return sum + (item.sample.length > 0 ? 2 : 1);
      default:
        return sum + 1;
    }
  }, 0);
}

export function nodeMarkdownDigestTextLines(body: string, density: NodeMarkdownDigestDensity = 'focused'): string[] {
  return buildNodeMarkdownDigest(body, density).items.flatMap((item) => {
    switch (item.kind) {
      case 'heading':
      case 'paragraph':
      case 'task':
      case 'quote':
        return [item.text];
      case 'taskProgress':
        return [`完了 ${item.completed}/${item.total}`];
      case 'table':
        return [`表 ${item.rows}x${item.columns}`, item.sample.length > 0 ? `${item.header.join(' ')} ${item.sample.join(' ')}` : ''].filter(Boolean);
      case 'code':
        return [`${item.language ? `${item.language} ` : ''}code ${item.lines}行`, ...item.preview];
      case 'image':
        return [`画像 ${item.alt}`];
      case 'more':
        return [`+${item.count}`];
    }
  });
}

function parseMarkdown(body: string): ParsedMarkdown {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const parsed: ParsedMarkdown = {
    headings: [],
    paragraphs: [],
    tasks: [],
    quotes: [],
    tables: [],
    codeBlocks: [],
    images: [],
    blockCount: 0,
  };

  for (let index = 0; index < lines.length;) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed) {
      index += 1;
      continue;
    }

    const codeFence = trimmed.match(/^```([A-Za-z0-9_-]+)?\s*$/);
    if (codeFence) {
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !lines[index].trim().startsWith('```')) {
        codeLines.push(lines[index]);
        index += 1;
      }
      parsed.codeBlocks.push({ language: codeFence[1]?.toLowerCase(), lines: codeLines });
      parsed.blockCount += 1;
      index += index < lines.length ? 1 : 0;
      continue;
    }

    const heading = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (heading) {
      parsed.headings.push(cleanInlineText(heading[1]));
      parsed.blockCount += 1;
      index += 1;
      continue;
    }

    if (isTableStart(lines, index)) {
      const rows: string[][] = [];
      while (index < lines.length && isTableRow(lines[index])) {
        if (!isTableSeparator(lines[index])) rows.push(splitTableRow(lines[index]));
        index += 1;
      }
      parsed.tables.push({ rows });
      parsed.blockCount += 1;
      continue;
    }

    const task = trimmed.match(/^[-*+]\s+\[([ xX])\]\s+(.+)$/);
    if (task) {
      parsed.tasks.push({ checked: task[1].toLowerCase() === 'x', text: cleanInlineText(task[2]) });
      parsed.blockCount += 1;
      index += 1;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith('>')) {
        quoteLines.push(lines[index].trim().replace(/^>\s?/, ''));
        index += 1;
      }
      parsed.quotes.push(cleanInlineText(quoteLines.join(' ')));
      parsed.blockCount += 1;
      continue;
    }

    const imageMatches = [...trimmed.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)];
    for (const match of imageMatches) parsed.images.push({ alt: cleanInlineText(match[1]) });

    const paragraphLines: string[] = [];
    while (index < lines.length && isParagraphContinuation(lines, index)) {
      paragraphLines.push(lines[index].trim());
      index += 1;
    }
    const paragraph = cleanInlineText(paragraphLines.join(' '));
    if (paragraph) {
      parsed.paragraphs.push(paragraph);
      parsed.blockCount += 1;
    }
  }

  return parsed;
}

function isParagraphContinuation(lines: string[], index: number) {
  const trimmed = lines[index].trim();
  if (!trimmed) return false;
  if (/^```/.test(trimmed)) return false;
  if (/^#{1,6}\s+/.test(trimmed)) return false;
  if (/^[-*+]\s+\[[ xX]\]\s+/.test(trimmed)) return false;
  if (trimmed.startsWith('>')) return false;
  if (isTableStart(lines, index)) return false;
  return true;
}

function isTableStart(lines: string[], index: number) {
  return isTableRow(lines[index]) && index + 1 < lines.length && isTableSeparator(lines[index + 1]);
}

function isTableRow(line: string) {
  return /^\s*\|.+\|\s*$/.test(line);
}

function isTableSeparator(line: string) {
  return /^\s*\|?[\s:-]*-{3,}[\s|:-]*\|?\s*$/.test(line);
}

function splitTableRow(line: string) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cleanInlineText(cell));
}

function cleanInlineText(value: string) {
  return value
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/<[^>]+>/g, (tag) => tag)
    .replace(/[`*_~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function clampVisualLines(value: string, maxLines: number) {
  return clampText(value, maxLines * 34);
}

function clampText(value: string, maxChars: number) {
  const chars = Array.from(value.trim());
  if (chars.length <= maxChars) return value.trim();
  return `${chars.slice(0, Math.max(0, maxChars - 1)).join('').trimEnd()}…`;
}
