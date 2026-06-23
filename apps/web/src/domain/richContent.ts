import type { NodeRichContent, RichAsset, RichBlock, RichBlockType } from './types';

export const ALLOWED_RICH_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const MAX_RICH_IMAGE_BYTES = 5 * 1024 * 1024;
export const LOCAL_RICH_OBJECT_STORAGE_PREFIX = 'ideamap.object-storage.v1.';

export function emptyRichContent(): NodeRichContent {
  return { blocks: [], assets: [], updatedAt: new Date(0).toISOString() };
}

export function normalizeRichContent(content: NodeRichContent | undefined): NodeRichContent {
  if (!content) return emptyRichContent();
  return {
    blocks: Array.isArray(content.blocks) ? content.blocks : [],
    assets: Array.isArray(content.assets) ? content.assets : [],
    updatedAt: typeof content.updatedAt === 'string' ? content.updatedAt : new Date().toISOString(),
  };
}

export function richBlockLabel(type: RichBlockType) {
  switch (type) {
    case 'paragraph':
      return '段落';
    case 'heading':
      return '見出し';
    case 'bullet_list':
      return '箇条書き';
    case 'checklist':
      return 'チェックリスト';
    case 'simple_table':
      return 'テーブル';
    case 'image':
      return '画像';
    case 'link_quote':
      return 'URL / 引用';
    case 'hypothesis':
      return '仮説';
    case 'evidence':
      return '根拠';
    case 'validation_action':
      return '検証アクション';
  }
}

export function createRichBlock(type: Exclude<RichBlockType, 'image'>, rawValue: string, id: string): RichBlock {
  const value = rawValue.trim();
  switch (type) {
    case 'bullet_list':
      return { id, type, items: lines(value).map((text, index) => ({ id: `${id}-item-${index + 1}`, text })) };
    case 'checklist':
      return { id, type, items: lines(value).map((text, index) => ({ id: `${id}-item-${index + 1}`, text, checked: false })) };
    case 'simple_table':
      return { id, type, rows: tableRows(value) };
    case 'link_quote': {
      const [url = '', ...quoteLines] = lines(value);
      return { id, type, url, quote: quoteLines.join('\n'), note: '' };
    }
    case 'paragraph':
    case 'heading':
    case 'hypothesis':
    case 'evidence':
    case 'validation_action':
      return { id, type, text: value };
  }
}

export function createImageRichBlock(input: { id: string; asset: RichAsset; altText?: string }): RichBlock {
  return {
    id: input.id,
    type: 'image',
    assetId: input.asset.id,
    altText: input.altText ?? '',
    displayName: input.asset.displayName,
  };
}

export function updateRichBlockFromText(block: RichBlock, rawValue: string): RichBlock {
  const value = rawValue.trim();
  switch (block.type) {
    case 'bullet_list':
      return { ...block, items: lines(value).map((text, index) => ({ id: block.items[index]?.id ?? `${block.id}-item-${index + 1}`, text })) };
    case 'checklist':
      return {
        ...block,
        items: lines(value).map((text, index) => ({
          id: block.items[index]?.id ?? `${block.id}-item-${index + 1}`,
          text,
          checked: block.items[index]?.checked ?? false,
        })),
      };
    case 'simple_table':
      return { ...block, rows: tableRows(value) };
    case 'link_quote': {
      const [url = '', ...quoteLines] = lines(value);
      return { ...block, url, quote: quoteLines.join('\n') };
    }
    case 'image':
      return { ...block, altText: value };
    case 'paragraph':
    case 'heading':
    case 'hypothesis':
    case 'evidence':
    case 'validation_action':
      return { ...block, text: value };
  }
}

export function serializeRichBlockForEditing(block: RichBlock) {
  switch (block.type) {
    case 'bullet_list':
    case 'checklist':
      return block.items.map((item) => item.text).join('\n');
    case 'simple_table':
      return block.rows.map((row) => row.join(' | ')).join('\n');
    case 'link_quote':
      return [block.url, block.quote].filter(Boolean).join('\n');
    case 'image':
      return block.altText;
    case 'paragraph':
    case 'heading':
    case 'hypothesis':
    case 'evidence':
    case 'validation_action':
      return block.text;
  }
}

export function richContentToMarkdown(content: NodeRichContent | undefined) {
  const normalized = normalizeRichContent(content);
  if (normalized.blocks.length === 0) return '';
  const assetById = new Map(normalized.assets.map((asset) => [asset.id, asset]));
  return normalized.blocks.map((block) => richBlockToMarkdown(block, assetById)).filter(Boolean).join('\n\n');
}

function richBlockToMarkdown(block: RichBlock, assetById: Map<string, RichAsset>) {
  switch (block.type) {
    case 'heading':
      return `### ${block.text}`;
    case 'paragraph':
      return block.text;
    case 'hypothesis':
      return `### 仮説\n${block.text}`;
    case 'evidence':
      return `### 根拠\n${block.text}`;
    case 'validation_action':
      return `### 検証アクション\n${block.text}`;
    case 'bullet_list':
      return block.items.map((item) => `- ${item.text}`).join('\n');
    case 'checklist':
      return block.items.map((item) => `- [${item.checked ? 'x' : ' '}] ${item.text}`).join('\n');
    case 'simple_table':
      return markdownTable(block.rows);
    case 'link_quote':
      return [`> ${block.quote}`, block.url ? `Source: ${block.url}` : '', block.note ?? ''].filter(Boolean).join('\n');
    case 'image': {
      const asset = assetById.get(block.assetId);
      const label = block.altText || asset?.displayName || block.displayName || 'image';
      return `![${label}](${asset?.objectKey ?? block.displayName})`;
    }
  }
}

function lines(value: string) {
  return value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function tableRows(value: string) {
  const rows = lines(value).map((line) => line.split('|').map((cell) => cell.trim()));
  return rows.length > 0 ? rows : [['']];
}

function markdownTable(rows: string[][]) {
  if (rows.length === 0) return '';
  const width = Math.max(...rows.map((row) => row.length), 1);
  const normalized = rows.map((row) => Array.from({ length: width }, (_item, index) => row[index] ?? ''));
  const [head = Array.from({ length: width }, () => ''), ...body] = normalized;
  return [
    `| ${head.join(' | ')} |`,
    `| ${Array.from({ length: width }, () => '---').join(' | ')} |`,
    ...body.map((row) => `| ${row.join(' | ')} |`),
  ].join('\n');
}
