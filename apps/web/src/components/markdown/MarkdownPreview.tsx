import type { ReactNode } from 'react';

interface MarkdownPreviewProps {
  body: string;
  className?: string;
  compact?: boolean;
}

type MarkdownBlock =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'blockquote'; text: string }
  | { kind: 'code'; text: string; language?: string }
  | { kind: 'list'; ordered: boolean; items: Array<{ text: string; checked?: boolean }> }
  | { kind: 'table'; rows: string[][] }
  | { kind: 'break' };

const allowedSchemePattern = /^(?:https?|mailto|tel):/i;

// Browsers ignore embedded whitespace/control characters when resolving a URL scheme, so
// `java\tscript:` still executes as javascript:. Strip those before testing the scheme.
function isBlockedUrl(url: string): boolean {
  // eslint-disable-next-line no-control-regex -- strip C0 control chars + whitespace that browsers ignore in a scheme
  const compact = url.replace(/[\u0000-\u0020]+/g, "");
  return /^[a-z][a-z\d+.-]*:/i.test(compact) && !allowedSchemePattern.test(compact);
}

export function MarkdownPreview({ body, className, compact = false }: MarkdownPreviewProps) {
  const blocks = parseMarkdownBlocks(body);
  if (blocks.length === 0) return null;

  const visibleBlocks = compact ? compactBlocks(blocks, 4) : blocks;
  return (
    <div className={className ?? 'markdown-preview'} data-compact={compact ? 'true' : undefined}>
      {visibleBlocks.map((block, index) => renderMarkdownBlock(block, index))}
    </div>
  );
}

function compactBlocks(blocks: MarkdownBlock[], maxContentBlocks: number) {
  const visible: MarkdownBlock[] = [];
  let contentCount = 0;
  for (const block of blocks) {
    if (block.kind !== 'break') contentCount += 1;
    if (contentCount > maxContentBlocks) break;
    visible.push(block);
  }
  return visible;
}

function parseMarkdownBlocks(body: string): MarkdownBlock[] {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index] ?? '';
    if (!line.trim()) {
      if (blocks.length > 0) blocks.push({ kind: 'break' });
      index += 1;
      continue;
    }

    const codeFence = line.match(/^\s*```\s*([^\s`]*)?/);
    if (codeFence) {
      const code: string[] = [];
      const language = codeFence[1]?.trim();
      index += 1;
      while (index < lines.length && !(lines[index] ?? '').trimStart().startsWith('```')) {
        code.push(lines[index] ?? '');
        index += 1;
      }
      blocks.push({ kind: 'code', text: code.join('\n'), ...(language ? { language: normalizeCodeLanguage(language) } : {}) });
      if (index < lines.length) index += 1;
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1].length as 1 | 2 | 3 | 4, text: heading[2].trim() });
      index += 1;
      continue;
    }

    if (isTableStart(lines, index)) {
      const rows: string[][] = [];
      while (index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index] ?? '')) {
        const current = lines[index] ?? '';
        if (!/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(current)) {
          rows.push(current.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()));
        }
        index += 1;
      }
      blocks.push({ kind: 'table', rows });
      continue;
    }

    const listMatch = line.match(/^(\s*)([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?(.+)$/);
    if (listMatch) {
      const ordered = /\d+\./.test(listMatch[2]);
      const items: Array<{ text: string; checked?: boolean }> = [];
      while (index < lines.length) {
        const item = (lines[index] ?? '').match(/^(\s*)([-*+]|\d+\.)\s+(\[[ xX]\]\s+)?(.+)$/);
        if (!item || /\d+\./.test(item[2]) !== ordered) break;
        items.push({ text: item[4].trim(), ...(item[3] ? { checked: /\[[xX]\]/.test(item[3]) } : {}) });
        index += 1;
      }
      blocks.push({ kind: 'list', ordered, items });
      continue;
    }

    if (line.startsWith('>')) {
      const quote: string[] = [];
      while (index < lines.length && (lines[index] ?? '').startsWith('>')) {
        quote.push((lines[index] ?? '').replace(/^>\s?/, ''));
        index += 1;
      }
      blocks.push({ kind: 'blockquote', text: quote.join('\n') });
      continue;
    }

    const paragraph: string[] = [];
    while (index < lines.length && (lines[index] ?? '').trim()) {
      if (index !== lines.length - 1 && isTableStart(lines, index)) break;
      paragraph.push(lines[index] ?? '');
      index += 1;
    }
    blocks.push({ kind: 'paragraph', text: paragraph.join(' ') });
  }

  return blocks;
}

function isTableStart(lines: string[], index: number) {
  const current = lines[index] ?? '';
  const next = lines[index + 1] ?? '';
  return /^\s*\|.*\|\s*$/.test(current) && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(next);
}

function renderMarkdownBlock(block: MarkdownBlock, index: number) {
  switch (block.kind) {
    case 'heading': {
      const Tag = `h${block.level}` as 'h1' | 'h2' | 'h3' | 'h4';
      return <Tag key={index}>{renderInlineMarkdown(block.text)}</Tag>;
    }
    case 'paragraph':
      return <p key={index}>{renderInlineMarkdown(block.text)}</p>;
    case 'break':
      return <br key={index} />;
    case 'blockquote':
      return <blockquote key={index}>{renderInlineMarkdown(block.text)}</blockquote>;
    case 'code':
      return (
        <pre key={index} className="markdown-code-block" data-language={block.language}>
          {block.language ? <span className="markdown-code-language">{block.language}</span> : null}
          <code>{block.text}</code>
        </pre>
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag key={index} className="node-markdown-list">
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex} data-checked={item.checked}>
              {typeof item.checked === 'boolean' ? (
                <input
                  type="checkbox"
                  checked={item.checked}
                  readOnly
                  tabIndex={-1}
                  aria-label={item.checked ? '完了済みチェック項目' : '未完了チェック項目'}
                />
              ) : (
                <span aria-hidden="true">{listMarker(block.ordered, itemIndex)}</span>
              )}
              {renderInlineMarkdown(item.text)}
            </li>
          ))}
        </Tag>
      );
    }
    case 'table':
      return (
        <table key={index}>
          <tbody>
            {block.rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, cellIndex) => rowIndex === 0
                  ? <th key={cellIndex}>{renderInlineMarkdown(cell)}</th>
                  : <td key={cellIndex}>{renderInlineMarkdown(cell)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      );
  }
}

function normalizeCodeLanguage(language: string) {
  const normalized = language.toLowerCase().replace(/[^a-z0-9_+.#-]/g, '');
  return normalized || undefined;
}

function listMarker(ordered: boolean, index: number) {
  return ordered ? `${index + 1}.` : '•';
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(!\[([^\]]*)\]\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*)/g;
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > cursor) pushTextWithLineBreaks(nodes, text.slice(cursor, match.index), `text-${cursor}`);
    const key = `${match.index}-${match[0]}`;
    if (match[2] !== undefined && match[3] !== undefined && !isBlockedUrl(match[3])) {
      nodes.push(<img key={key} src={match[3]} alt={match[2]} />);
    } else if (match[4] !== undefined && match[5] !== undefined && !isBlockedUrl(match[5])) {
      nodes.push(<a key={key} href={match[5]} rel="noreferrer">{match[4]}</a>);
    } else if (match[6] !== undefined) {
      nodes.push(<code key={key}>{match[6]}</code>);
    } else if (match[7] !== undefined) {
      nodes.push(<strong key={key}>{match[7]}</strong>);
    } else if (match[8] !== undefined) {
      nodes.push(<em key={key}>{match[8]}</em>);
    } else {
      pushTextWithLineBreaks(nodes, match[0], key);
    }
    cursor = pattern.lastIndex;
  }

  if (cursor < text.length) pushTextWithLineBreaks(nodes, text.slice(cursor), `text-${cursor}`);
  return nodes;
}

function pushTextWithLineBreaks(nodes: ReactNode[], text: string, keyPrefix: string) {
  const parts = text.split('\n');
  parts.forEach((part, index) => {
    if (index > 0) nodes.push(<br key={`${keyPrefix}-br-${index}`} />);
    if (part) nodes.push(part);
  });
}
