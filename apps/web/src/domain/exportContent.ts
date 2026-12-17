import { buildHypothesis } from './hypothesis';
import { isLocalIdeaMapDraft } from './draftValidation';
import { normalizeMarkdownContent } from './markdownContent';
import { deriveNodeDisplayMarker } from './nodeContent';
import type { IdeaNode, MindMapConnection, NodeComment } from './types';
import type { LocalIdeaMapDraft } from './types';

export const IDEA_MAP_EXPORT_SCHEMA_VERSION = 'ideamap.export.v1';

export interface IdeaMapExportV1 {
  schemaVersion: typeof IDEA_MAP_EXPORT_SCHEMA_VERSION;
  exportedAt: string;
  app: {
    name: 'MyBrain';
    packageVersion?: string;
  };
  canvas: {
    title: string;
    document: LocalIdeaMapDraft;
  };
}

export type ParseExportResult =
  | { status: 'ok'; exportData: IdeaMapExportV1 }
  | { status: 'invalid'; reason: string };

export const DEFAULT_PNG_EXPORT_SCALE = 2;

export interface SvgToPngOptions {
  width?: number;
  height?: number;
  scale?: number;
}

export function buildCurrentDraft(input: {
  hasStarted: boolean;
  theme: string;
  nodes: IdeaNode[];
  connections: MindMapConnection[];
  nodeComments: NodeComment[];
  selectedNodeId: string;
  selectedPromptActionId: LocalIdeaMapDraft['selectedPromptActionId'];
}): LocalIdeaMapDraft {
  return {
    version: 1,
    hasStarted: input.hasStarted,
    theme: input.theme,
    nodes: input.nodes,
    connections: input.connections,
    nodeComments: input.nodeComments,
    selectedNodeId: input.selectedNodeId,
    selectedPromptActionId: input.selectedPromptActionId,
  };
}

export function buildIdeaMapExport(draft: LocalIdeaMapDraft, exportedAt = new Date().toISOString()): IdeaMapExportV1 {
  return {
    schemaVersion: IDEA_MAP_EXPORT_SCHEMA_VERSION,
    exportedAt,
    app: { name: 'MyBrain' },
    canvas: {
      title: draft.theme.trim() || '無題のキャンバス',
      document: draft,
    },
  };
}

export function parseIdeaMapExport(value: unknown): ParseExportResult {
  if (!isRecord(value)) return { status: 'invalid', reason: 'マップのJSONではありません。' };
  if (value.schemaVersion !== IDEA_MAP_EXPORT_SCHEMA_VERSION) {
    return { status: 'invalid', reason: 'MyBrainのマップではないか、対応していない形式です。schemaVersion が ideamap.export.v1 か ideamap.tree.v1 のJSONを選んでください。' };
  }
  if (!isRecord(value.canvas) || typeof value.canvas.title !== 'string' || !isLocalIdeaMapDraft(value.canvas.document)) {
    return { status: 'invalid', reason: 'マップの内容が壊れているか、上限を超えているため読み込めません。' };
  }

  return {
    status: 'ok',
    exportData: {
      schemaVersion: IDEA_MAP_EXPORT_SCHEMA_VERSION,
      exportedAt: typeof value.exportedAt === 'string' ? value.exportedAt : new Date(0).toISOString(),
      app: { name: 'MyBrain' },
      canvas: {
        title: value.canvas.title,
        document: value.canvas.document,
      },
    },
  };
}

export function buildExportMarkdown(draft: LocalIdeaMapDraft): string {
  const selectedNode = draft.nodes.find((node) => node.id === draft.selectedNodeId) ?? draft.nodes[0];
  const hypothesis = selectedNode ? buildHypothesis(selectedNode, draft.nodes) : null;
  const visibleNodes = draft.nodes;
  const selectedMarkdown = selectedNode ? normalizeMarkdownContent(selectedNode.markdownContent).body.trim() : '';

  return [
    `# ${draft.theme}`,
    '',
    '## 概要',
    `- ノード数: ${visibleNodes.length}`,
    `- 選択ノード: ${selectedNode?.label ?? 'なし'}`,
    '',
    '## 仮説',
    hypothesis
      ? `${hypothesis.who}では、${hypothesis.problem}。${hypothesis.solution}ことで価値を作れるのではないか。`
      : '仮説はまだありません。',
    '',
    '## マップ',
    ...buildMarkdownMapSection(visibleNodes, draft.connections),
    ...(selectedMarkdown ? ['', '## 選択ノード本文', selectedMarkdown] : []),
    '',
    '## 未実験の問い',
    ...(hypothesis ? hypothesis.openQuestions.map((question) => `- ${question}`) : ['- まだありません。']),
    '',
    '## 次の実験アクション',
    `- ${hypothesis?.validation ?? '次の実験アクションはまだありません。'}`,
  ].join('\n');
}

export function buildExportSvg(draft: LocalIdeaMapDraft): string {
  const layout = exportSvgLayout(draft.nodes);
  const width = Math.max(640, layout.width);
  const height = Math.max(420, layout.height);
  const nodeRects = layout.nodeRects;
  const links = [
    ...draft.nodes.flatMap((node) => (node.parentId ? [{ sourceNodeId: node.parentId, targetNodeId: node.id }] : [])),
    ...draft.connections,
  ];

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${round(width)} ${round(height)}" role="img" aria-label="${escapeXml(draft.theme)}">`,
    '<rect width="100%" height="100%" fill="#f8fafc"/>',
    ...links.flatMap((link) => {
      const source = nodeRects.get(link.sourceNodeId);
      const target = nodeRects.get(link.targetNodeId);
      if (!source || !target) return [];
      return [`<path d="M ${round(source.cx)} ${round(source.cy)} C ${round((source.cx + target.cx) / 2)} ${round(source.cy)}, ${round((source.cx + target.cx) / 2)} ${round(target.cy)}, ${round(target.cx)} ${round(target.cy)}" fill="none" stroke="#94a3b8" stroke-width="2"/>`];
    }),
    ...draft.nodes.map((node) => {
      const rect = nodeRects.get(node.id) as NodeRect;
      const marker = deriveNodeDisplayMarker(node);
      return [
        `<g data-node-id="${escapeXml(node.id)}">`,
        `<rect x="${round(rect.x)}" y="${round(rect.y)}" width="${round(rect.width)}" height="${round(rect.height)}" rx="8" fill="#ffffff" stroke="#cbd5e1"/>`,
        `<text x="${round(rect.cx)}" y="${round(rect.y + 28)}" text-anchor="middle" fill="#0f172a" font-family="Inter, Noto Sans JP, sans-serif" font-size="14" font-weight="700">${escapeXml(`${marker.icon} ${node.label}`.trim())}</text>`,
        node.description ? `<text x="${round(rect.cx)}" y="${round(rect.y + 48)}" text-anchor="middle" fill="#64748b" font-family="Inter, Noto Sans JP, sans-serif" font-size="11">${escapeXml(node.description)}</text>` : '',
        '</g>',
      ].filter(Boolean).join('');
    }),
    '</svg>',
  ].join('\n');
}

// Padding (in zoom-1 px) kept around the outermost card or link in a canvas image export.
const CANVAS_EXPORT_PADDING = 48;
// Browsers refuse to rasterise canvases beyond these limits, so a very large map lowers the PNG density instead.
const MAX_PNG_SIDE = 16384;
const MAX_PNG_AREA = 1 << 28;

// Snapshot the whole map — every card and link, including those panned or zoomed out of view — as a
// WYSIWYG SVG. The live canvas is cloned, shifted so the content bounds sit inside the frame, and the
// result is sized at zoom 1 so the export does not depend on the current zoom level.
export function captureCanvasSvg(canvasElement: HTMLElement): string {
  const rect = canvasElement.getBoundingClientRect();
  const canvasWidth = Math.max(1, Math.round(rect.width || canvasElement.clientWidth));
  const canvasHeight = Math.max(1, Math.round(rect.height || canvasElement.clientHeight));
  const zoom = Number.parseFloat(canvasElement.dataset.zoom ?? '');
  const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const content = canvasContentBounds(canvasElement, rect);
  const padding = content ? CANVAS_EXPORT_PADDING * scale : 0;
  const bounds = content ?? { left: 0, top: 0, right: canvasWidth, bottom: canvasHeight };
  const left = Math.floor(bounds.left - padding);
  const top = Math.floor(bounds.top - padding);
  const width = Math.max(1, Math.ceil(bounds.right + padding) - left);
  const height = Math.max(1, Math.ceil(bounds.bottom + padding) - top);

  const clone = canvasElement.cloneNode(true) as HTMLElement;
  inlineComputedStyles(canvasElement, clone);

  clone
    .querySelectorAll(
      '.canvas-history-controls, .canvas-zoom-controls, .shortcut-help-overlay, .node-context-menu, .add-child-handle, .connect-handle, .structure-dock, .canvas-view-options, .drop-indicator, .map-overview, .mandala-add, .branch-toggle:not([aria-expanded="false"])',
    )
    .forEach((node) => node.remove());
  removeBlurEffects(clone);
  drawWholeLinks(clone);
  const sourceGrid = canvasElement.querySelector<HTMLElement>('.canvas-grid');
  const cloneGrid = clone.querySelector<HTMLElement>('.canvas-grid');
  if (sourceGrid && cloneGrid) {
    // Stretch the grid over the exported area, keeping its pattern where it sits on screen.
    const gridRect = sourceGrid.getBoundingClientRect();
    placeBox(cloneGrid, left, top, width, height);
    cloneGrid.style.transform = 'none';
    cloneGrid.style.backgroundPosition = shiftBackgroundPosition(
      window.getComputedStyle(sourceGrid).backgroundPosition, gridRect.left - rect.left - left, gridRect.top - rect.top - top);
  }
  clone.style.position = 'absolute';
  placeBox(clone, -left, -top, canvasWidth, canvasHeight);
  clone.style.margin = '0';
  clone.style.overflow = 'visible';
  clone.style.background = 'none';
  clone.removeAttribute('aria-label');

  // The stage holds the map at its on-screen (zoomed) size and is scaled back to zoom 1 inside the
  // HTML itself: an SVG viewBox does not reliably scale foreignObject content when it is rasterised.
  const canvasStyle = window.getComputedStyle(canvasElement);
  const stage = document.createElement('div');
  stage.style.position = 'absolute';
  stage.style.left = '0';
  stage.style.top = '0';
  stage.style.width = `${width}px`;
  stage.style.height = `${height}px`;
  stage.style.overflow = 'hidden';
  stage.style.transform = `scale(${1 / scale})`;
  stage.style.transformOrigin = '0 0';
  stage.style.backgroundColor = canvasStyle.backgroundColor;
  stage.style.backgroundImage = canvasStyle.backgroundImage;
  stage.append(clone);

  const outputWidth = Math.ceil(width / scale);
  const outputHeight = Math.ceil(height / scale);
  const wrapper = document.createElement('div');
  wrapper.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  wrapper.style.position = 'relative';
  wrapper.style.width = `${outputWidth}px`;
  wrapper.style.height = `${outputHeight}px`;
  wrapper.style.margin = '0';
  wrapper.style.overflow = 'hidden';
  wrapper.append(stage);

  const body = new XMLSerializer().serializeToString(wrapper);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${outputWidth}" height="${outputHeight}" viewBox="0 0 ${outputWidth} ${outputHeight}" role="img" aria-label="canvas export">`,
    `<foreignObject width="${outputWidth}" height="${outputHeight}">`,
    body,
    '</foreignObject>',
    '</svg>',
  ].join('\n');
}

export async function svgToPngBlob(svg: string, widthOrOptions: number | SvgToPngOptions = {}, height?: number): Promise<Blob> {
  const { width: outputWidth, height: outputHeight, logicalWidth, logicalHeight, scale } = pngExportSize(
    svg,
    typeof widthOrOptions === 'number' ? { width: widthOrOptions, height } : widthOrOptions,
  );
  const image = new Image();
  const source = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error('SVG image could not be loaded.'));
    image.src = source;
  });

  const canvas = document.createElement('canvas');
  canvas.width = outputWidth;
  canvas.height = outputHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas context is unavailable.');
  context.scale(scale, scale);
  context.fillStyle = '#f8fafc';
  context.fillRect(0, 0, logicalWidth, logicalHeight);
  context.drawImage(image, 0, 0, logicalWidth, logicalHeight);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('PNG generation failed.'));
    }, 'image/png');
  });
}

export interface PngExportSize {
  width: number;
  height: number;
  logicalWidth: number;
  logicalHeight: number;
  scale: number;
}

export function pngExportSize(svg: string, options: SvgToPngOptions = {}): PngExportSize {
  const size = svgDisplaySize(svg);
  const baseWidth = Math.ceil(options.width ?? size.width);
  const baseHeight = Math.ceil(options.height ?? size.height);
  const scale = Math.min(
    positiveScale(options.scale ?? DEFAULT_PNG_EXPORT_SCALE),
    MAX_PNG_SIDE / baseWidth,
    MAX_PNG_SIDE / baseHeight,
    Math.sqrt(MAX_PNG_AREA / (baseWidth * baseHeight)),
  );
  return {
    width: Math.ceil(baseWidth * scale),
    height: Math.ceil(baseHeight * scale),
    logicalWidth: baseWidth,
    logicalHeight: baseHeight,
    scale,
  };
}

export function safeExportFileName(title: string, extension: string): string {
  const base = title
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '-')
    .slice(0, 80) || 'ideamap';
  return `${base}.${extension}`;
}

function buildMarkdownMapSection(nodes: IdeaNode[], connections: MindMapConnection[]): string[] {
  if (nodes.length === 0) return ['- ノードはまだありません。'];

  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const childrenByParent = new Map<string, IdeaNode[]>();
  for (const node of nodes) {
    if (!node.parentId || !nodesById.has(node.parentId)) continue;
    childrenByParent.set(node.parentId, [...(childrenByParent.get(node.parentId) ?? []), node]);
  }

  const visited = new Set<string>();
  const rootNodes = nodes.filter((node) => !node.parentId || !nodesById.has(node.parentId));
  const treeLines = rootNodes.flatMap((node) => markdownTreeLines(node, childrenByParent, visited));
  const missingLines = nodes
    .filter((node) => !visited.has(node.id))
    .flatMap((node) => markdownTreeLines(node, childrenByParent, visited));
  const linkLines = markdownConnectionLines(connections, nodesById);

  return [
    '### 親子ツリー',
    ...treeLines,
    ...missingLines,
    '',
    '### 関連線',
    ...(linkLines.length > 0 ? linkLines : ['- 追加の関連リンクはありません。']),
  ];
}

function markdownTreeLines(
  node: IdeaNode,
  childrenByParent: Map<string, IdeaNode[]>,
  visited: Set<string>,
  depth = 0,
): string[] {
  if (visited.has(node.id)) return [];
  visited.add(node.id);

  return [
    markdownNodeLine(node, depth),
    ...(node.subitems ?? []).map((item) => `${'  '.repeat(depth + 1)}- ${item}`),
    ...(childrenByParent.get(node.id) ?? []).flatMap((child) => markdownTreeLines(child, childrenByParent, visited, depth + 1)),
  ];
}

function markdownConnectionLines(connections: MindMapConnection[], nodesById: Map<string, IdeaNode>): string[] {
  const seen = new Set<string>();
  const rows = connections.flatMap((connection) => {
    const source = nodesById.get(connection.sourceNodeId);
    const target = nodesById.get(connection.targetNodeId);
    if (!source || !target || source.id === target.id) return [];
    const key = `${source.id}->${target.id}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [`| ${markdownTableCell(`${source.label} (${source.id})`)} | ${markdownTableCell(`${target.label} (${target.id})`)} | custom |`];
  });

  return rows.length > 0 ? ['| From | To | 種別 |', '| --- | --- | --- |', ...rows] : [];
}

function markdownNodeLine(node: IdeaNode, depth: number): string {
  const marker = deriveNodeDisplayMarker(node);
  const prefix = `${'  '.repeat(depth)}-`;
  return `${prefix} ${node.label}${marker.label ? ` [${marker.label}]` : ''}${node.description ? `: ${node.description}` : ''}`;
}


function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function inlineComputedStyles(source: Element, target: Element) {
  copyComputedStyle(source, target);

  const sourceChildren = Array.from(source.children);
  const targetChildren = Array.from(target.children);
  sourceChildren.forEach((sourceChild, index) => {
    const targetChild = targetChildren[index];
    if (targetChild) inlineComputedStyles(sourceChild, targetChild);
  });
}

function copyComputedStyle(source: Element, target: Element) {
  const targetStyle = (target as HTMLElement | SVGElement).style;
  if (!targetStyle) return;

  const computed = window.getComputedStyle(source);
  for (let index = 0; index < computed.length; index += 1) {
    const property = computed.item(index);
    targetStyle.setProperty(property, computed.getPropertyValue(property), computed.getPropertyPriority(property));
  }
}

// Union of every card and link box, in px relative to the canvas's top-left corner. Links are read
// with getBBox(): the link layer's viewBox maps 1:1 to canvas px, so only the layer's own offset (the pan) is added.
function canvasContentBounds(canvasElement: HTMLElement, origin: DOMRect) {
  const boxes: Array<{ left: number; top: number; width: number; height: number }> = [];
  canvasElement.querySelectorAll('.canvas-viewport :is([data-node-id], .mandala-block)').forEach((element) => {
    const box = element.getBoundingClientRect();
    boxes.push({ left: box.left - origin.left, top: box.top - origin.top, width: box.width, height: box.height });
  });
  // Tree-view connectors sit in a transformed group and never reach past the cards they join.
  const layer = canvasElement.querySelector('.map-links')?.getBoundingClientRect() ?? origin;
  canvasElement.querySelectorAll<SVGGraphicsElement>('.map-links .center-links path').forEach((path) => {
    const box = path.getBBox();
    boxes.push({ left: box.x + layer.left - origin.left, top: box.y + layer.top - origin.top, width: box.width, height: box.height });
  });

  let bounds: { left: number; top: number; right: number; bottom: number } | null = null;
  for (const box of boxes) {
    if (box.width === 0 && box.height === 0) continue;
    const right = box.left + box.width;
    const bottom = box.top + box.height;
    bounds = bounds
      ? {
          left: Math.min(bounds.left, box.left),
          top: Math.min(bounds.top, box.top),
          right: Math.max(bounds.right, right),
          bottom: Math.max(bounds.bottom, bottom),
        }
      : { left: box.left, top: box.top, right, bottom };
  }
  return bounds;
}

// Position an element whose computed styles were inlined. The inlined logical insets and sizes
// (inset-block-start, block-size, …) would otherwise override a later top/left/width/height.
function placeBox(element: HTMLElement, left: number, top: number, width: number, height: number) {
  for (const property of ['inset', 'inset-block', 'inset-inline', 'inset-block-start', 'inset-block-end', 'inset-inline-start', 'inset-inline-end', 'block-size', 'inline-size']) {
    element.style.removeProperty(property);
  }
  element.style.left = `${left}px`;
  element.style.top = `${top}px`;
  element.style.right = 'auto';
  element.style.bottom = 'auto';
  element.style.width = `${width}px`;
  element.style.height = `${height}px`;
}

// Offset every layer of a computed `background-position` (e.g. "12px 34px, 12px 34px") by dx/dy px.
function shiftBackgroundPosition(value: string, dx: number, dy: number): string {
  return value
    .split(',')
    .map((layer) => {
      const [x = '0px', y = '0px'] = layer.trim().split(/\s+/);
      return `${Number.parseFloat(x) + dx}px ${Number.parseFloat(y) + dy}px`;
    })
    .join(', ');
}

// On screen a long custom line is cut to the part near the viewport; an export shows all of it.
function drawWholeLinks(root: HTMLElement) {
  root.querySelectorAll<SVGPathElement>('path[data-whole]').forEach((path) => {
    const whole = path.dataset.whole!;
    path.setAttribute('d', whole);
    path.style.setProperty('d', `path("${whole}")`);
    path.style.setProperty('stroke-dashoffset', '0');
    path.removeAttribute('data-whole');
  });
}

function removeBlurEffects(root: HTMLElement) {
  const elements = [root, ...Array.from(root.querySelectorAll<HTMLElement | SVGElement>('*'))];
  elements.forEach((element) => {
    const style = element.style;
    style.setProperty('filter', 'none');
    style.setProperty('backdrop-filter', 'none');
    style.setProperty('-webkit-backdrop-filter', 'none');
    style.setProperty('box-shadow', 'none');
    style.setProperty('text-shadow', 'none');
  });
}

interface NodeRect {
  x: number;
  y: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
}

interface ExportSvgLayout {
  width: number;
  height: number;
  nodeRects: Map<string, NodeRect>;
}

const EXPORT_PERCENT_X = 10;
const EXPORT_PERCENT_Y = 7;
const EXPORT_PADDING = 48;

function exportSvgLayout(nodes: IdeaNode[]): ExportSvgLayout {
  const rawRects = nodes.map((node) => [node.id, nodeRect(node)] as const);
  if (rawRects.length === 0) {
    return { width: 640, height: 420, nodeRects: new Map() };
  }

  const minX = Math.min(...rawRects.map(([, rect]) => rect.x));
  const minY = Math.min(...rawRects.map(([, rect]) => rect.y));
  const maxX = Math.max(...rawRects.map(([, rect]) => rect.x + rect.width));
  const maxY = Math.max(...rawRects.map(([, rect]) => rect.y + rect.height));
  const nodeRects = new Map(
    rawRects.map(([id, rect]) => {
      const shifted = shiftRect(rect, EXPORT_PADDING - minX, EXPORT_PADDING - minY);
      return [id, shifted] as const;
    }),
  );

  return {
    width: maxX - minX + EXPORT_PADDING * 2,
    height: maxY - minY + EXPORT_PADDING * 2,
    nodeRects,
  };
}

function nodeRect(node: IdeaNode): NodeRect {
  const width = exportNodeWidth(node);
  const height = exportNodeHeight(node);
  const anchorX = horizontalAnchorPercent(node.position);
  const anchorY = verticalAnchorPercent(node.position);
  const x = anchorX * EXPORT_PERCENT_X - (hasRightAnchor(node.position) ? width : node.type === 'root' ? width / 2 : 0);
  const y = anchorY * EXPORT_PERCENT_Y - (hasBottomAnchor(node.position) ? height : 0);
  return { x, y, width, height, cx: x + width / 2, cy: y + height / 2 };
}

function shiftRect(rect: NodeRect, dx: number, dy: number): NodeRect {
  const x = rect.x + dx;
  const y = rect.y + dy;
  return { ...rect, x, y, cx: x + rect.width / 2, cy: y + rect.height / 2 };
}

function exportNodeWidth(node: IdeaNode): number {
  if (node.type === 'root') return 190;
  if (node.subitems) return 180;
  return 170;
}

function exportNodeHeight(node: IdeaNode): number {
  if (node.markdownContent?.body?.trim() || node.description || node.subitems?.length) return 76;
  return 58;
}

function horizontalAnchorPercent(position: IdeaNode['position']): number {
  if (typeof position.left === 'string' || typeof position.left === 'number') return positionPercent(position.left, 50);
  if (typeof position.right === 'string' || typeof position.right === 'number') return 100 - positionPercent(position.right, 50);
  return 50;
}

function verticalAnchorPercent(position: IdeaNode['position']): number {
  if (typeof position.top === 'string' || typeof position.top === 'number') return positionPercent(position.top, 50);
  if (typeof position.bottom === 'string' || typeof position.bottom === 'number') return 100 - positionPercent(position.bottom, 50);
  return 50;
}

function hasRightAnchor(position: IdeaNode['position']): boolean {
  return typeof position.right === 'string' || typeof position.right === 'number';
}

function hasBottomAnchor(position: IdeaNode['position']): boolean {
  return typeof position.bottom === 'string' || typeof position.bottom === 'number';
}

function positionPercent(value: string | number | undefined, fallback: number): number {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return fallback;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function positiveScale(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_PNG_EXPORT_SCALE;
}

// The SVG's intended display size: its width/height attributes, falling back to the viewBox.
function svgDisplaySize(svg: string): { width: number; height: number } {
  const root = svg.match(/<svg\b[^>]*>/)?.[0] ?? '';
  const width = Number.parseFloat(root.match(/\swidth="([\d.]+)"/)?.[1] ?? '');
  const height = Number.parseFloat(root.match(/\sheight="([\d.]+)"/)?.[1] ?? '');
  return width > 0 && height > 0 ? { width, height } : svgViewBoxSize(svg);
}

function svgViewBoxSize(svg: string): { width: number; height: number } {
  const match = svg.match(/viewBox="[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)"/);
  const width = match?.[1] ? Number.parseFloat(match[1]) : 1600;
  const height = match?.[2] ? Number.parseFloat(match[2]) : 1000;
  return {
    width: Number.isFinite(width) && width > 0 ? width : 1600,
    height: Number.isFinite(height) && height > 0 ? height : 1000,
  };
}

function markdownTableCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
}
