import { describe, expect, test, vi } from 'vitest';
import { initialNodes } from '../data/seed';
import type { LocalIdeaMapDraft } from '../lib/persistence';
import {
  IDEA_MAP_EXPORT_SCHEMA_VERSION,
  buildExportMarkdown,
  buildExportSvg,
  buildIdeaMapExport,
  captureCanvasSvg,
  parseIdeaMapExport,
  pngExportSize,
  safeExportFileName,
  svgToPngBlob,
} from './exportContent';

function stubBBox(element: Element, box: { x: number; y: number; width: number; height: number }) {
  Object.defineProperty(element, 'getBBox', { value: () => box });
}

function sampleDraft(overrides: Partial<LocalIdeaMapDraft> = {}): LocalIdeaMapDraft {
  return {
    version: 1,
    hasStarted: true,
    theme: 'BtoB SaaS',
    nodes: initialNodes,
    connections: [{ id: 'connection-sales-reports', sourceNodeId: 'sales', targetNodeId: 'reports', kind: 'custom' }],
    nodeComments: [],
    selectedNodeId: 'faq',
    selectedPromptActionId: 'customer_profile',
    ...overrides,
  };
}

describe('exportContent', () => {
  test.each([
    { nodes: [] },
    { nodes: [null] },
    { nodes: [{ ...initialNodes[0], label: 42 }] },
    { nodes: [initialNodes[0], initialNodes[0]] },
    { nodes: [{ ...initialNodes[0], parentId: 'missing' }] },
    { nodes: [{ ...initialNodes[0], parentId: initialNodes[0]!.id }] },
    { selectedNodeId: 'missing' },
    { selectedPromptActionId: 'missing' },
    { connections: [{ id: 'edge', sourceNodeId: 'missing', targetNodeId: 'root', kind: 'custom' }] },
    { nodeComments: [{ id: 'comment', nodeId: 'missing', body: 'text' }] },
    { nodes: Array.from({ length: 201 }, (_, index) => ({ ...initialNodes[0], id: `n-${index}` })) },
  ])('rejects invalid document shape %# before import', (invalid) => {
    const exported = buildIdeaMapExport(sampleDraft());
    Object.assign(exported.canvas.document, invalid);
    expect(parseIdeaMapExport(exported).status).toBe('invalid');
  });

  test('copies hint styles before removing preceding canvas controls', () => {
    const canvas = document.createElement('section');
    canvas.innerHTML = '<div class="canvas-zoom-controls" style="color: rgb(255, 0, 0)">+</div><div class="connection-hint" style="color: rgb(0, 0, 255)">接続先</div>';
    document.body.append(canvas);
    const svg = captureCanvasSvg(canvas);
    const parsed = new DOMParser().parseFromString(svg, 'text/html');
    expect(parsed.querySelector('.connection-hint')?.getAttribute('style')).toContain('rgb(0, 0, 255)');
    canvas.remove();
  });
  test('builds an importable JSON export with a stable schema version', () => {
    const draft = sampleDraft();
    const exportData = buildIdeaMapExport(draft, '2026-06-25T00:00:00.000Z');

    expect(exportData.schemaVersion).toBe(IDEA_MAP_EXPORT_SCHEMA_VERSION);
    expect(exportData.exportedAt).toBe('2026-06-25T00:00:00.000Z');
    expect(exportData.canvas.title).toBe('BtoB SaaS');
    expect(exportData.canvas.document).toEqual(draft);
  });

  test('parses valid exports and rejects unsupported schema versions', () => {
    const valid = parseIdeaMapExport(buildIdeaMapExport(sampleDraft()));
    expect(valid.status).toBe('ok');
    if (valid.status === 'ok') {
      expect(valid.exportData.canvas.document.selectedNodeId).toBe('faq');
    }

    expect(parseIdeaMapExport({ schemaVersion: 'unknown' })).toEqual({
      status: 'invalid',
      reason: expect.stringContaining('対応していない形式'),
    });
  });

  test('builds a Markdown export with summary, hypothesis, map, selected body, questions, and next action', () => {
    const markdown = buildExportMarkdown(sampleDraft({
      nodes: initialNodes.map((node) =>
        node.id === 'faq'
          ? { ...node, markdownContent: { body: '### 根拠\nFAQ対応時間を半減できる', updatedAt: '2026-06-25T00:00:00.000Z' } }
          : node,
      ),
    }));

    expect(markdown).toContain('# BtoB SaaS');
    expect(markdown).toContain('## 概要');
    expect(markdown).toContain('## 仮説');
    expect(markdown).toContain('## マップ');
    expect(markdown).toContain('### 親子ツリー');
    expect(markdown).toContain('- 社内FAQ');
    expect(markdown).toMatch(/- 社内FAQ[\s\S]*  - 顧客[\s\S]*  - 課題[\s\S]*  - 解決策/);
    expect(markdown).toContain('### 関連線');
    expect(markdown).toContain('| From | To | 種別 |');
    expect(markdown).toContain('| 営業支援 (sales) | 業界特化レポート (reports) | custom |');
    expect(markdown).toContain('  - 50〜300名企業');
    expect(markdown).toContain('## 選択ノード本文');
    expect(markdown).toContain('### 根拠');
    expect(markdown).toContain('## 未実験の問い');
    expect(markdown).toContain('## 次の実験アクション');
  });

  test('builds a semantic SVG without executable content', () => {
    const svg = buildExportSvg(sampleDraft());

    expect(svg).toContain('<svg ');
    expect(svg).toContain('viewBox=');
    expect(svg).toContain('社内FAQ');
    expect(svg).toContain('<path ');
    expect(svg).not.toContain('<script');
    expect(svg).not.toContain('<foreignObject');
  });

  test('positions SVG nodes using the same right and bottom anchors as the canvas', () => {
    const svg = buildExportSvg(sampleDraft());
    const sales = svgRect(svg, 'sales');
    const reports = svgRect(svg, 'reports');
    const problem = svgRect(svg, 'problem');
    const solution = svgRect(svg, 'solution');

    expect(reports.x).toBeGreaterThan(sales.x);
    expect(solution.x).toBeGreaterThan(problem.x);
    expect(solution.y).toBeGreaterThan(reports.y);
  });

  test('captures the visible canvas DOM as a WYSIWYG SVG snapshot', () => {
    const canvas = document.createElement('section');
    canvas.className = 'canvas';
    canvas.innerHTML = `
      <div class="canvas-grid"></div>
      <svg class="map-links"><g class="center-links"><path class="map-link" d="M 0 0 L 10 10"></path></g></svg>
      <div class="canvas-viewport"><div class="map-node" data-node-id="root" style="filter: blur(8px); backdrop-filter: blur(8px); box-shadow: 0 0 12px rgba(0, 0, 0, 0.3);">表示中ノード</div></div>
      <div class="canvas-history-controls"><button>?</button></div>
      <div class="canvas-zoom-controls"><button>+</button></div>
      <div class="map-overview"><button>−</button></div>
      <div class="mandala-cell"><button class="mandala-add">＋</button></div>
    `;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 960,
      bottom: 540,
      width: 960,
      height: 540,
      toJSON: () => undefined,
    });
    // jsdom has no SVG geometry; an empty box leaves the frame at the canvas size.
    stubBBox(canvas.querySelector('.map-links path')!, { x: 0, y: 0, width: 0, height: 0 });

    const svg = captureCanvasSvg(canvas);

    expect(svg).toContain('viewBox="0 0 960 540"');
    expect(svg).toContain('<foreignObject');
    expect(svg).toContain('表示中ノード');
    expect(svg).not.toContain('canvas-history-controls');
    expect(svg).not.toContain('canvas-zoom-controls');
    expect(svg).not.toContain('map-overview');
    expect(svg).not.toContain('mandala-add');
    expect(svg).toContain('mandala-cell');
    expect(svg).not.toContain('blur(');
    expect(svg).not.toContain('0 0 12px');
  });

  test('frames every card and link, including off-screen ones, at zoom 1', () => {
    const canvas = document.createElement('section');
    canvas.className = 'canvas';
    canvas.dataset.zoom = '0.5';
    canvas.innerHTML = `
      <svg class="map-links"><g class="center-links"><path class="map-link" d="M 0 0 L 10 10"></path></g></svg>
      <div class="canvas-viewport">
        <div data-node-id="root">中央</div>
        <div data-node-id="far">画面外</div>
      </div>
    `;
    document.body.append(canvas);
    const rect = (left: number, top: number, width: number, height: number) =>
      ({ x: left, y: top, left, top, width, height, right: left + width, bottom: top + height, toJSON: () => undefined }) as DOMRect;
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(rect(100, 50, 960, 540));
    vi.spyOn(canvas.querySelector('[data-node-id="root"]')!, 'getBoundingClientRect').mockReturnValue(rect(400, 300, 200, 80));
    vi.spyOn(canvas.querySelector('[data-node-id="far"]')!, 'getBoundingClientRect').mockReturnValue(rect(1500, 900, 200, 80));
    // The link layer is panned by (40, -20); its paths are measured inside it.
    vi.spyOn(canvas.querySelector('.map-links')!, 'getBoundingClientRect').mockReturnValue(rect(140, 30, 960, 540));
    stubBBox(canvas.querySelector('.map-links path')!, { x: -340, y: 290, width: 600, height: 10 });

    const svg = captureCanvasSvg(canvas);

    // Content spans x -300..1600, y 250..930 (canvas-local); 48px padding at zoom 0.5 is 24px.
    // Captured at 1948×728 on-screen px, scaled back up to zoom 1 inside the HTML.
    expect(svg).toContain('width="3896" height="1456" viewBox="0 0 3896 1456"');
    expect(svg).toContain('scale(2)');
    expect(svg).toContain('画面外');
    canvas.remove();
  });

  test('uses a high-density raster size for PNG exports without changing the SVG viewBox', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540"></svg>';

    expect(pngExportSize(svg)).toEqual({ width: 1920, height: 1080, logicalWidth: 960, logicalHeight: 540, scale: 2 });
    expect(pngExportSize(svg, { width: 320, height: 180, scale: 3 })).toEqual({
      width: 960,
      height: 540,
      logicalWidth: 320,
      logicalHeight: 180,
      scale: 3,
    });
  });

  test('renders PNG exports on a high-density canvas with logical draw coordinates', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540"></svg>';
    const originalCreateElement = document.createElement.bind(document);
    const canvas = originalCreateElement('canvas');
    const context = {
      drawImage: vi.fn(),
      fillRect: vi.fn(),
      fillStyle: '',
      scale: vi.fn(),
    };

    vi.spyOn(canvas, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    vi.spyOn(canvas, 'toBlob').mockImplementation((callback: BlobCallback) => {
      callback(new Blob(['png'], { type: 'image/png' }));
    });
    const createElementSpy = vi.spyOn(document, 'createElement').mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
      if (tagName === 'canvas') return canvas;
      return originalCreateElement(tagName, options);
    }) as typeof document.createElement);
    class MockImage {
      onerror: (() => void) | null = null;
      onload: (() => void) | null = null;

      set src(_value: string) {
        this.onload?.();
      }
    }
    vi.stubGlobal('Image', MockImage);

    try {
      const blob = await svgToPngBlob(svg);

      expect(blob.type).toBe('image/png');
      expect(canvas.width).toBe(1920);
      expect(canvas.height).toBe(1080);
      expect(context.scale).toHaveBeenCalledWith(2, 2);
      expect(context.fillRect).toHaveBeenCalledWith(0, 0, 960, 540);
      expect(context.drawImage).toHaveBeenCalledWith(expect.any(MockImage), 0, 0, 960, 540);
    } finally {
      createElementSpy.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  test('sanitizes export filenames', () => {
    expect(safeExportFileName('営業/FAQ: 実験?', 'json')).toBe('営業-FAQ--実験-.json');
    expect(safeExportFileName('   ', 'md')).toBe('ideamap.md');
  });
});

function svgRect(svg: string, nodeId: string): { x: number; y: number } {
  const match = svg.match(new RegExp(`<g data-node-id="${nodeId}">\\s*<rect x="([\\d.-]+)" y="([\\d.-]+)"`));
  expect(match).not.toBeNull();
  return {
    x: Number.parseFloat(match?.[1] ?? 'NaN'),
    y: Number.parseFloat(match?.[2] ?? 'NaN'),
  };
}
