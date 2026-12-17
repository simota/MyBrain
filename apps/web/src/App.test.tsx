import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import App from './App';
import { initialNodes } from './data/seed';
import { buildIdeaMapExport } from './domain/exportContent';
import { MAX_IMPORT_FILE_BYTES } from './domain/draftValidation';
import type { StructureView } from './domain/treeStructure';
import { writeCanvasViewState } from './lib/canvasViewState';
import type { LocalIdeaMapDraft } from './lib/persistence';

const CANVAS_ID = 'canvas-1';
const CANVAS_DOC_KEY = `ideamap.canvas.${CANVAS_ID}.v1`;
const CANVAS_INDEX_KEY = 'ideamap.canvas-index.v1';

// The product starts a fresh theme as a blank, root-only map. Feature tests below need a populated
// map, so they seed the rich sample fixture directly into the canvas store (index + per-canvas
// document) the library restores from — this opens the workspace with sample content, with the
// seeded canvas already active, without going through the home screen or the start form.
function seedSampleCanvas(theme: string) {
  const nodes = initialNodes.map((node) => (node.id === 'root' ? { ...node, label: theme } : node));
  localStorage.setItem(
    CANVAS_DOC_KEY,
    JSON.stringify({
      version: 1,
      hasStarted: true,
      theme,
      nodes,
      connections: [],
      nodeComments: [],
      selectedNodeId: 'root',
      selectedPromptActionId: 'customer_profile',
    }),
  );
  localStorage.setItem(
    CANVAS_INDEX_KEY,
    JSON.stringify({
      version: 1,
      activeId: CANVAS_ID,
      canvases: [{ id: CANVAS_ID, title: theme, nodeCount: nodes.length, createdAt: 1, updatedAt: 1 }],
    }),
  );
}

async function renderStartedApp(theme = 'BtoB SaaS', structure: StructureView = 'mindmap') {
  const user = userEvent.setup();
  seedSampleCanvas(theme);
  writeCanvasViewState(CANVAS_ID, { structure, collapsedIds: [] });
  render(<App />);
  // The TOP page is the canvas list; open the seeded canvas to reach its workspace.
  await user.click(screen.getByRole('button', { name: `${theme} を開く` }));

  return user;
}

// A card on the canvas; the Thinking Panel may offer a button with the same name.
const mapNode = (name: RegExp) => within(screen.getByLabelText('思考キャンバス領域')).getByRole('button', { name });

// Start from an empty home and create a fresh canvas, landing on its (blank) theme-input form.
async function renderNewCanvas() {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole('button', { name: /新しいマップを作る/ }));

  return user;
}

describe('App behavior', () => {
  test('does not submit a theme while confirming IME composition', async () => {
    await renderNewCanvas();
    const input = screen.getByLabelText('思考テーマ');
    fireEvent.change(input, { target: { value: '日本語のテーマ' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true, keyCode: 229 });
    expect(screen.getByLabelText('思考テーマ')).toBeInTheDocument();
    expect(screen.queryByLabelText('思考キャンバス領域')).not.toBeInTheDocument();
  });

  test('honors toolbar Enter and ignores canvas deletion keys outside the canvas', async () => {
    const user = await renderStartedApp();
    const count = document.querySelectorAll('.map-node').length;
    const button = screen.getByRole('button', { name: /出力/ });
    button.focus();
    await user.keyboard('{Delete}{Backspace}{Enter}');
    expect(document.querySelectorAll('.map-node')).toHaveLength(count);
    expect(screen.getByRole('heading', { name: /出力/ })).toBeInTheDocument();
  });

  beforeEach(() => {
    localStorage.clear();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => 'blob:export-url'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
    });
  });

  describe('branch composer', () => {
    beforeEach(() => {
      const prototype = HTMLDialogElement.prototype;
      if (typeof prototype.showModal === 'function') return;
      prototype.showModal = function () { this.open = true; };
      prototype.close = function () { this.open = false; };
      return () => {
        Reflect.deleteProperty(prototype, 'showModal');
        Reflect.deleteProperty(prototype, 'close');
      };
    });

    test('previews pasted branches, edits the matching line and undoes the whole addition at once', async () => {
      const user = await renderStartedApp();
      const root = document.querySelector<HTMLElement>('.map-node.root')!;
      const before = document.querySelectorAll('.map-node').length;
      fireEvent.paste(root, { clipboardData: { getData: () => '行き先\n  京都\n\n  金沢\n宿泊先' } });
      const dialog = screen.getByRole('dialog', { name: '枝をまとめて追加' });
      const input = within(dialog).getByRole('textbox') as HTMLTextAreaElement;
      expect(document.querySelectorAll('.map-node')).toHaveLength(before);
      await user.click(within(dialog).getByRole('button', { name: '金沢' }));
      expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('金沢');
      await user.keyboard('奈良');
      fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true, isComposing: true });
      expect(dialog).toBeInTheDocument();
      fireEvent.keyDown(input, { key: 'Enter', ctrlKey: true });
      expect(document.querySelectorAll('.map-node')).toHaveLength(before + 4);
      expect(mapNode(/奈良/)).toHaveAttribute('data-depth', '2');
      expect(mapNode(/宿泊先/)).toHaveAttribute('data-depth', '1');
      await user.click(screen.getByRole('button', { name: /元に戻す/ }));
      expect(document.querySelectorAll('.map-node')).toHaveLength(before);
      await user.click(screen.getByRole('button', { name: /やり直し/ }));
      expect(mapNode(/奈良/)).toBeInTheDocument();
    });

    test('indents only selected lines and keeps the selection for outdent', async () => {
      const user = await renderStartedApp();
      fireEvent.keyDown(document.querySelector('.map-node.root')!, { key: 'Enter', shiftKey: true });
      const input = screen.getByLabelText('1行にひとつのアイデア') as HTMLTextAreaElement;
      const original = '親\n青\n赤\n次';
      fireEvent.change(input, { target: { value: original } });
      input.setSelectionRange(2, 6);
      fireEvent.keyDown(input, { key: ']', ctrlKey: true, isComposing: true });
      expect(input).toHaveValue(original);
      await user.click(screen.getByRole('button', { name: '階層を下げる' }));
      expect(input).toHaveValue('親\n  青\n  赤\n次');
      expect(input).toHaveFocus();
      fireEvent.keyDown(input, { key: '[', ctrlKey: true });
      expect(input).toHaveValue(original);
      expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('青\n赤\n');
      fireEvent.change(input, { target: { value: '  青\n  赤' } });
      input.setSelectionRange(2, 5, 'backward');
      fireEvent.keyDown(input, { key: '[', metaKey: true });
      expect(input).toHaveValue('青\n赤');
      expect(input.selectionEnd).toBe(2);
      expect(input.selectionDirection).toBe('backward');
    });

    test('rejects oversized outlines without appending a partial branch', async () => {
      const user = await renderStartedApp('旅行', 'logic');
      const root = document.querySelector<HTMLElement>('.map-node.root')!;
      const before = document.querySelectorAll('.map-node').length;
      fireEvent.keyDown(root, { key: 'Enter', shiftKey: true });
      const input = screen.getByLabelText('1行にひとつのアイデア');
      fireEvent.change(input, { target: { value: '最初\n' + 'あ'.repeat(121) } });
      expect(screen.getByRole('alert')).toHaveTextContent('2行目');
      fireEvent.change(input, { target: { value: '旅行\n'.repeat(200) } });
      expect(screen.getByRole('button', { name: 'マップに追加' })).toBeDisabled();
      await user.click(screen.getByRole('button', { name: 'キャンセル' }));
      expect(document.querySelectorAll('.map-node')).toHaveLength(before);
    });
  });

  test('shows an empty canvas home before any canvas exists', () => {
    cleanup();
    render(<App />);

    expect(screen.getByLabelText('思考キャンバス一覧')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /新しいマップを作る/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('思考キャンバス領域')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('思考テーマ')).not.toBeInTheDocument();
  });

  test('opens on the canvas list even when a canvas was previously active', () => {
    seedSampleCanvas('製造業向け業務支援');
    render(<App />);

    // The persisted active id is ignored: the TOP page is always the list, never the restored workspace.
    expect(screen.getByLabelText('思考キャンバス一覧')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '製造業向け業務支援 を開く' })).toBeInTheDocument();
    expect(screen.queryByLabelText('思考キャンバス領域')).not.toBeInTheDocument();
  });

  test('creating a canvas opens its theme input form', async () => {
    await renderNewCanvas();

    expect(screen.getByLabelText('思考テーマ')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'キャンセル' })).toBeInTheDocument();
    expect(screen.queryByLabelText('表示する階層')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '詳細' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '出力' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('思考キャンバス領域')).not.toBeInTheDocument();
  });

  test('says next to the theme field why a map was not made, and lets the user fix it there', async () => {
    const user = await renderNewCanvas();
    const field = screen.getByLabelText('思考テーマ');

    await user.click(screen.getByRole('button', { name: 'マップを作る' }));
    expect(screen.getByRole('alert')).toHaveTextContent('考えたいテーマを書いてから');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveFocus();

    await user.type(field, 'あ'.repeat(121));
    await user.keyboard('{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('120文字以内にしてください（いま121文字）');
    expect(screen.getByLabelText('思考テーマ')).toBeInTheDocument();

    await user.keyboard('{Backspace}');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(screen.queryByLabelText('思考テーマ')).not.toBeInTheDocument();
  });

  test('cancels theme creation and returns to the canvas home', async () => {
    const user = await renderNewCanvas();

    await user.type(screen.getByLabelText('思考テーマ'), '途中のテーマ');
    await user.click(screen.getByRole('button', { name: 'キャンセル' }));

    expect(screen.getByLabelText('思考キャンバス一覧')).toBeInTheDocument();
    expect(screen.queryByLabelText('思考テーマ')).not.toBeInTheDocument();
    // The lead under it depends on whether the saved maps could be listed; this test has no backend.
    expect(screen.getByRole('heading', { level: 1, name: '何を考えたいですか？' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /無題のキャンバス を開く/ })).not.toBeInTheDocument();
  });

  test('submitting a theme opens the initial root map with that theme', async () => {
    const user = await renderNewCanvas();

    await user.type(screen.getByLabelText('思考テーマ'), '教育現場の業務改善');
    await user.click(screen.getByRole('button', { name: 'マップを作る' }));

    const selectedThemeNode = screen
      .getAllByRole('button', { name: /教育現場の業務改善/ })
      .find((button) => button.getAttribute('aria-pressed') === 'true');

    expect(selectedThemeNode).toBeInTheDocument();
    expect(selectedThemeNode).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: '教育現場の業務改善' })).toBeInTheDocument();
    expect(screen.getByLabelText('思考キャンバス領域')).toBeInTheDocument();
  });

  test('does not render theme template choices on the blank theme form', async () => {
    await renderNewCanvas();

    expect(screen.queryByLabelText('テーマテンプレート')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'BtoB SaaS' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '個人開発' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '既存テーマ拡張' })).not.toBeInTheDocument();
  });

  test('starts the map with Enter from the theme input', async () => {
    const user = await renderNewCanvas();

    await user.type(screen.getByLabelText('思考テーマ'), '医療事務支援');
    await user.keyboard('{Enter}');

    expect(screen.getByRole('heading', { level: 1, name: '医療事務支援' })).toBeInTheDocument();
  });

  test('opens the workspace with a restored sample map', async () => {
    await renderStartedApp();
    const selectedThemeNode = screen
      .getAllByRole('button', { name: /BtoB SaaS/ })
      .find((button) => button.getAttribute('aria-pressed') === 'true');

    expect(selectedThemeNode).toBeInTheDocument();
    expect(selectedThemeNode).toHaveAttribute('aria-pressed', 'true');
    expect(mapNode(/社内FAQ/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'BtoB SaaS' })).toBeInTheDocument();
    expect(screen.getByLabelText('思考キャンバス領域')).toBeInTheDocument();
  });

  test('opens the export drawer and copies the Markdown export', async () => {
    const user = await renderStartedApp('出力テスト');
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);

    await user.click(screen.getByRole('button', { name: '出力' }));

    const drawer = screen.getByLabelText('出力ドロワー');
    expect(within(drawer).getByRole('tab', { name: 'JSON' })).toHaveAttribute('aria-selected', 'true');
    expect(within(drawer).getByRole('tab', { name: 'Markdown' })).toBeInTheDocument();
    expect(within(drawer).getByRole('tab', { name: 'PNG' })).toBeInTheDocument();
    expect(within(drawer).getByRole('tab', { name: 'SVG' })).toBeInTheDocument();

    await user.click(within(drawer).getByRole('tab', { name: 'Markdown' }));
    expect(within(drawer).getByRole('heading', { level: 2, name: '仮説' })).toBeInTheDocument();

    await user.click(within(drawer).getByRole('button', { name: 'コピー' }));

    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('## 次の実験アクション'));
    expect(await within(drawer).findByText('Markdown をコピーしました。')).toBeInTheDocument();
  });

  test.each(['PNG', 'SVG'])('previews the %s export as one whole image of the map', async (format) => {
    const user = await renderStartedApp('出力テスト');
    await user.click(screen.getByRole('button', { name: '出力' }));
    const drawer = screen.getByLabelText('出力ドロワー');

    await user.click(within(drawer).getByRole('tab', { name: format }));

    const preview = within(drawer).getByRole('img', { name: `${format} のプレビュー` });
    expect(preview.getAttribute('src')).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
    expect(preview.closest('.export-image-preview')).not.toBeNull();
  });

  test('keeps one side sheet open at a time, and the help dialog above it', async () => {
    const user = await renderStartedApp('シートテスト');

    await user.click(screen.getByRole('button', { name: '設定' }));
    expect(screen.getByLabelText('設定ドロワー')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '出力' }));
    expect(screen.getByLabelText('出力ドロワー')).toBeInTheDocument();
    expect(screen.queryByLabelText('設定ドロワー')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'アウトラインと検索' }));
    expect(screen.queryByLabelText('出力ドロワー')).not.toBeInTheDocument();

    // The dialog is drawn on the shell, outside the canvas that would stack it under the drawer.
    const trigger = screen.getByRole('button', { name: 'ショートカットを表示 (?)' });
    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'キーボードショートカット一覧' });
    expect(dialog.parentElement).toBe(document.querySelector('.studio-shell'));
    await user.keyboard('{Escape}');
    expect(trigger).toHaveFocus();
  });

  test('imports an export JSON from the export drawer as a new canvas', async () => {
    const user = await renderStartedApp('既存キャンバス');
    const draft: LocalIdeaMapDraft = {
      version: 1,
      hasStarted: true,
      theme: '読み込みテスト',
      nodes: initialNodes.map((node) => (node.id === 'root' ? { ...node, label: '読み込みテスト' } : node)),
      connections: [],
      nodeComments: [],
      selectedNodeId: 'root',
      selectedPromptActionId: 'customer_profile',
    };

    await user.click(screen.getByRole('button', { name: '出力' }));
    await user.upload(
      screen.getByLabelText('JSON を読み込む'),
      new File([JSON.stringify(buildIdeaMapExport(draft))], 'ideamap.json', { type: 'application/json' }),
    );

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 1, name: '読み込みテスト' })).toBeInTheDocument();
    });
    expect(screen.getByLabelText('思考キャンバス領域')).toBeInTheDocument();
  });

  test('imports a tree JSON as a new canvas and reports where an invalid one is wrong', async () => {
    const user = await renderStartedApp('既存キャンバス');
    const treeFile = (child: object) => new File(
      [JSON.stringify({ schemaVersion: 'ideamap.tree.v1', root: { label: 'ツリー読み込み', children: [child] } })],
      'tree.json',
      { type: 'application/json' },
    );

    await user.click(screen.getByRole('button', { name: '出力' }));
    await user.upload(screen.getByLabelText('JSON を読み込む'), treeFile({ label: '' }));
    expect(await screen.findByText(/^root\.children\[0\]\.label: /)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: '既存キャンバス' })).toBeInTheDocument();

    await user.upload(screen.getByLabelText('JSON を読み込む'), treeFile({ label: '取り込んだ枝' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'ツリー読み込み' })).toBeInTheDocument();
    expect(within(screen.getByLabelText('思考キャンバス領域')).getAllByText('取り込んだ枝').length).toBeGreaterThan(0);
  });

  test('rejects an oversized import file before reading it', async () => {
    const user = await renderStartedApp('既存キャンバス');
    const file = new File(['{}'], 'huge.json', { type: 'application/json' });
    Object.defineProperty(file, 'size', { value: MAX_IMPORT_FILE_BYTES + 1 });
    const read = vi.spyOn(file, 'text');

    await user.click(screen.getByRole('button', { name: '出力' }));
    await user.upload(screen.getByLabelText('JSON を読み込む'), file);

    expect(await screen.findByText('JSON ファイルが大きすぎるため読み込めません。')).toBeInTheDocument();
    expect(read).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1, name: '既存キャンバス' })).toBeInTheDocument();
  });

  test('starting a theme opens a blank map with only the theme root (no demo nodes)', async () => {
    const user = await renderNewCanvas();

    await user.type(screen.getByLabelText('思考テーマ'), '医療事務支援');
    await user.click(screen.getByRole('button', { name: 'マップを作る' }));

    expect(screen.getByRole('heading', { level: 1, name: '医療事務支援' })).toBeInTheDocument();
    expect(screen.getByLabelText('思考キャンバス領域')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /社内FAQ/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /営業支援/ })).not.toBeInTheDocument();
  });

  test('canvas list button returns to the canvas home with the canvas listed', async () => {
    const user = await renderStartedApp('製造業向け業務支援');
    expect(screen.getByRole('heading', { level: 1, name: '製造業向け業務支援' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /マップ一覧/ }));

    expect(screen.getByLabelText('思考キャンバス一覧')).toBeInTheDocument();
    expect(screen.queryByLabelText('思考キャンバス領域')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /製造業向け業務支援 を開く/ })).toBeInTheDocument();
  });

  test('shows the bare theme in the top bar without a 案 suffix', async () => {
    await renderStartedApp('製造業向け業務支援');

    // The top-bar title is the theme itself — the old "案" suffix is gone.
    expect(screen.queryByText('製造業向け業務支援案')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Top Bar')).toHaveTextContent('製造業向け業務支援');
  });

  test('clicking the logo returns to the canvas home', async () => {
    const user = await renderStartedApp('製造業向け業務支援');
    expect(screen.getByRole('heading', { level: 1, name: '製造業向け業務支援' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'MyBrain' }));

    expect(screen.getByLabelText('思考キャンバス一覧')).toBeInTheDocument();
    expect(screen.queryByLabelText('思考キャンバス領域')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /製造業向け業務支援 を開く/ })).toBeInTheDocument();
  });

  test('selecting a node updates canvas focus and the Thinking Panel', async () => {
    const user = await renderStartedApp();

    await user.click(mapNode(/営業支援/));

    expect(mapNode(/営業支援/)).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: '営業支援' })).toBeInTheDocument();
  });

  test('moves a node with pointer drag and keeps links reactive', async () => {
    await renderStartedApp('BtoB SaaS', 'free');
    const canvas = screen.getByLabelText('思考キャンバス領域');
    const salesNode = mapNode(/営業支援/);

    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 1000,
      bottom: 800,
      width: 1000,
      height: 800,
      toJSON: () => undefined,
    });

    fireEvent.pointerDown(salesNode, { button: 0, clientX: 220, clientY: 64, pointerId: 1 });
    fireEvent.pointerMove(salesNode, { clientX: 320, clientY: 144, pointerId: 1 });
    fireEvent.pointerUp(salesNode, { pointerId: 1 });

    expect(salesNode).toHaveAttribute('aria-pressed', 'true');
    expect(salesNode).toHaveStyle({ left: '32%', top: '18%' });
    expect(canvas.querySelector('.map-link')).toBeInTheDocument();
  });

  test('nudges the focused node with Alt+arrow keys as a keyboard alternative', async () => {
    const user = await renderStartedApp('BtoB SaaS', 'free');
    const salesNode = mapNode(/営業支援/);

    salesNode.focus();
    // Alt+Arrow nudges (plain arrows now navigate the selection instead); Shift+Alt for a big step.
    await user.keyboard('{Alt>}{ArrowRight}{/Alt}{Shift>}{Alt>}{ArrowDown}{/Alt}{/Shift}');

    expect(salesNode).toHaveAttribute('aria-pressed', 'true');
    expect(salesNode).toHaveStyle({ left: '24%', top: '13%' });
  });

  test('arrow keys select the card that lies in that direction', async () => {
    const user = await renderStartedApp('BtoB SaaS', 'logic');
    const nodeById = (id: string) => document.querySelector<HTMLElement>(`[data-node-id="${id}"]`)!;
    nodeById('root').focus();

    await user.keyboard('{ArrowRight}{ArrowDown}');
    const onFirstLevel = document.querySelector('[aria-pressed="true"][data-node-id]');
    expect(onFirstLevel).toHaveAttribute('data-depth', '1');

    await user.click(nodeById('faq'));
    nodeById('faq').focus();
    await user.keyboard('{ArrowRight}');
    expect(nodeById('problem')).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(nodeById('problem')).toHaveFocus());
    await user.keyboard('{ArrowDown}');
    expect(nodeById('solution')).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{ArrowLeft}');
    expect(nodeById('faq')).toHaveAttribute('aria-pressed', 'true');
  });

  test('Alt+arrow nudges without also navigating the selection (stopPropagation isolates the chords)', async () => {
    const user = await renderStartedApp('BtoB SaaS', 'free');
    await user.click(mapNode(/社内FAQ/));
    (document.querySelector('[data-node-id="faq"]') as HTMLElement).focus();

    // faq has children; a plain ArrowDown would navigate to a child. Alt+ArrowDown must only nudge,
    // so faq stays selected — proving the node's stopPropagation keeps the nudge from bubbling to nav.
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(document.querySelector('[data-node-id="faq"]')).toHaveAttribute('aria-pressed', 'true');
  });

  test('the ＋ add-child handle opens the new node straight into title editing (create-then-name)', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: 'ノードを追加' }));

    const input = await screen.findByLabelText('ノードのラベルを編集');
    expect(input).toHaveFocus();
    expect(input).toHaveValue('新しい枝');
  });

  test('Delete removes the selected node and its descendants, and undo restores them', async () => {
    const user = await renderStartedApp();
    await user.click(mapNode(/社内FAQ/));

    expect(document.querySelector('[data-node-id="faq"]')).toBeInTheDocument();
    expect(document.querySelector('[data-node-id="customer"]')).toBeInTheDocument();

    await user.keyboard('{Delete}');
    expect(document.querySelector('[data-node-id="faq"]')).not.toBeInTheDocument();
    expect(document.querySelector('[data-node-id="customer"]')).not.toBeInTheDocument();

    await user.keyboard('{Meta>}z{/Meta}');
    expect(document.querySelector('[data-node-id="faq"]')).toBeInTheDocument();
    expect(document.querySelector('[data-node-id="customer"]')).toBeInTheDocument();
  });

  test('Delete/Backspace does not fire while typing in a node label editor (editable-target guard)', async () => {
    const user = await renderStartedApp();
    await user.click(screen.getByRole('button', { name: 'ノードを追加' }));
    const input = await screen.findByLabelText('ノードのラベルを編集');

    const nodeCount = document.querySelectorAll('[data-node-id]').length;
    await user.type(input, '{Backspace}');

    // The Backspace edits the input text; it must NOT delete a node.
    expect(document.querySelectorAll('[data-node-id]').length).toBe(nodeCount);
  });

  test('Delete is skipped while a connection is in progress', async () => {
    const user = await renderStartedApp();
    const salesNode = mapNode(/営業支援/);

    fireEvent.contextMenu(salesNode, { clientX: 280, clientY: 120 });
    await user.click(screen.getByRole('menuitem', { name: 'ここから接続開始' }));
    expect(within(screen.getByLabelText('思考キャンバス領域')).getByRole('status')).toHaveTextContent('接続元: 営業支援');

    const nodeCount = document.querySelectorAll('[data-node-id]').length;
    await user.keyboard('{Delete}');
    expect(document.querySelectorAll('[data-node-id]').length).toBe(nodeCount);
  });

  test('Delete on the root node is a no-op', async () => {
    const user = await renderStartedApp();
    // The seeded canvas selects root by default.
    const nodeCount = document.querySelectorAll('[data-node-id]').length;

    await user.keyboard('{Delete}');

    expect(document.querySelector('[data-node-id="root"]')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-node-id]').length).toBe(nodeCount);
  });

  test('Tab adds a child of the focused node and Enter a node on the same level', async () => {
    const user = await renderStartedApp();
    const labels = () => [...document.querySelectorAll('.map-node')].map((node) => [node.getAttribute('data-depth'), node.querySelector('.node-title')?.textContent]);
    const faq = document.querySelector<HTMLElement>('[data-node-id="recruiting"]')!;
    await user.click(faq);
    faq.focus();

    await user.keyboard('{Tab}');
    await screen.findByLabelText('ノードのラベルを編集');
    await user.keyboard('書類選考{Enter}');
    expect(labels()).toContainEqual(['2', '書類選考']);

    await user.keyboard('{Enter}');
    await screen.findByLabelText('ノードのラベルを編集');
    await user.keyboard('面接{Enter}');
    expect(labels()).toContainEqual(['2', '面接']);
  });

  test('abandoning the first title of a new node takes the node back', async () => {
    const user = await renderStartedApp();
    const sales = document.querySelector<HTMLElement>('[data-node-id="sales"]')!;
    await user.click(sales);
    sales.focus();
    const count = document.querySelectorAll('.map-node').length;

    await user.keyboard('{Tab}');
    await screen.findByLabelText('ノードのラベルを編集');
    await user.keyboard('途中{Escape}');

    expect(document.querySelectorAll('.map-node')).toHaveLength(count);
    expect(document.querySelector('[data-node-id="sales"]')).toHaveAttribute('aria-pressed', 'true');
    // The keyboard stays on the map, so the next Tab or Enter acts on the card that was selected.
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-node-id="sales"]')));
  });

  test('finds folded Markdown with a full-width query and returns focus to the revealed card', async () => {
    const user = await renderStartedApp();
    await user.click(document.querySelector('[data-node-id="customer"]')!);
    const input = screen.getByLabelText('Markdown');
    fireEvent.change(input, { target: { value: '対応コード abc123' } });
    fireEvent.keyDown(input, { key: 'k', ctrlKey: true });
    expect(screen.queryByLabelText('ノードを検索')).toBeNull();
    const faq = document.querySelector<HTMLElement>('[data-node-id="faq"]')!;
    await user.click(faq);
    faq.focus();
    await user.keyboard(' ');
    expect(document.querySelector('[data-node-id="customer"]')).toBeNull();
    fireEvent.keyDown(faq, { key: 'k', metaKey: true });
    const search = screen.getByLabelText('ノードを検索');
    expect(search).toHaveFocus();
    fireEvent.change(search, { target: { value: 'ＡＢＣ１２３' } });
    const result = within(screen.getByLabelText('検索結果')).getByRole('button');
    expect(result).toHaveTextContent('対応コード abc123');
    expect(result.querySelector('mark')).toHaveTextContent('abc123');
    fireEvent.keyDown(search, { key: 'Enter', isComposing: true });
    expect(search).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(result).toHaveFocus();
    await user.keyboard('{Enter}');
    const customer = document.querySelector('[data-node-id="customer"]');
    expect(customer).toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(customer).toHaveFocus());
  });

  test('folding a branch hides its nodes until it is opened or one of them is selected', async () => {
    const user = await renderStartedApp();
    const faq = document.querySelector<HTMLElement>('[data-node-id="faq"]')!;
    await user.click(faq);
    faq.focus();

    await user.keyboard(' ');
    expect(document.querySelector('[data-node-id="customer"]')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '枝を開く（3件）' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'アウトラインと検索' }));
    await user.click(within(screen.getByLabelText('アウトラインと検索ドロワー')).getByRole('button', { name: '顧客' }));
    expect(document.querySelector('[data-node-id="customer"]')).toHaveAttribute('aria-pressed', 'true');
  });

  test('Alt+arrow re-orders and re-parents a node in the tree views, and undo takes it back', async () => {
    const user = await renderStartedApp('BtoB SaaS', 'logic');
    const depthOf = (id: string) => document.querySelector(`[data-node-id="${id}"]`)?.getAttribute('data-depth');
    const order = () => [...document.querySelectorAll('.map-node')].map((node) => node.getAttribute('data-node-id'));
    const problem = document.querySelector<HTMLElement>('[data-node-id="problem"]')!;
    await user.click(problem);
    problem.focus();

    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(order().indexOf('problem')).toBeLessThan(order().indexOf('customer'));
    await waitFor(() => expect(document.querySelector('[data-node-id="problem"]')).toHaveFocus());

    await user.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    expect(depthOf('problem')).toBe('1');
    await user.keyboard('{Meta>}z{/Meta}');
    expect(depthOf('problem')).toBe('2');
  });

  test('switching the view keeps the map and is remembered for that map', async () => {
    const user = await renderStartedApp();
    const count = document.querySelectorAll('.map-node').length;
    const stored = localStorage.getItem(CANVAS_DOC_KEY);

    await user.click(screen.getByRole('button', { name: 'ロジックツリー' }));
    expect(screen.getByLabelText('思考キャンバス領域')).toHaveAttribute('data-structure', 'logic');
    expect(document.querySelectorAll('.map-node')).toHaveLength(count);
    expect(JSON.parse(localStorage.getItem(CANVAS_DOC_KEY)!).nodes.map((node: { position: unknown }) => node.position))
      .toEqual(JSON.parse(stored!).nodes.map((node: { position: unknown }) => node.position));

    await user.click(screen.getByRole('button', { name: /マップ一覧/ }));
    await user.click(screen.getByRole('button', { name: 'BtoB SaaS を開く' }));
    expect(screen.getByLabelText('思考キャンバス領域')).toHaveAttribute('data-structure', 'logic');
  });

  test.each(['ピラミッド', 'マンダラ'])('%s draws the same map without changing what is stored', async (label) => {
    const user = await renderStartedApp();
    const positions = () => JSON.parse(localStorage.getItem(CANVAS_DOC_KEY)!).nodes.map((node: { id: string; position: unknown }) => [node.id, node.position]);
    const stored = positions();
    await user.click(screen.getByRole('button', { name: label }));
    expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true');
    expect(document.querySelectorAll('.map-node')).toHaveLength(stored.length);
    expect(positions()).toEqual(stored);
  });

  test('the mandala moves a branch to the middle and back, and fills its next empty cell', async () => {
    const user = await renderStartedApp('BtoB SaaS', 'mandala');
    const selected = () => document.querySelector('.map-node[aria-pressed="true"]')?.getAttribute('data-node-id');
    const heads = () => screen.queryAllByRole('button', { name: /を中心にする$/ }).length;
    const customer = document.querySelector<HTMLElement>('[data-node-id="customer"]')!;
    await user.click(customer);
    customer.focus();

    await user.keyboard(' ');
    expect(document.querySelector('[data-node-id="root"]')).toBeNull();
    await user.click(screen.getByRole('button', { name: '「顧客」のマスに追加' }));
    expect(document.querySelector('[data-node-id="customer"]')).toBeInTheDocument();
    expect(heads()).toBeGreaterThan(0);

    await user.click(document.querySelector<HTMLElement>('[data-node-id="customer"]')!);
    await user.click(screen.getByRole('button', { name: '上の階層へ戻る' }));
    expect(selected()).toBe('customer');
    expect(screen.getByRole('button', { name: '「顧客」を中心にする' })).toBeInTheDocument();
  });

  test('the canvas is not a keyboard trap: Shift+Tab steps out and Esc moves on', async () => {
    const user = await renderStartedApp();
    const root = document.querySelector<HTMLElement>('[data-node-id="root"]')!;
    const inCanvas = () => screen.getByLabelText('思考キャンバス領域').contains(document.activeElement);

    root.focus();
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(inCanvas()).toBe(false);
    expect(document.activeElement).not.toBe(document.body);

    root.focus();
    const count = document.querySelectorAll('.map-node').length;
    await user.keyboard('{Escape}');
    expect(screen.getByRole('button', { name: '縮小' })).toHaveFocus();
    for (let step = 0; step < 20 && inCanvas(); step += 1) await user.keyboard('{Tab}');
    expect(inCanvas()).toBe(false);
    expect(document.querySelectorAll('.map-node')).toHaveLength(count);
  });

  test('keyboard focus follows the selection back onto the root node', async () => {
    const user = await renderStartedApp();

    await user.keyboard('{Control>}n{/Control}');
    await waitFor(() => expect(document.querySelector('.map-node[data-node-id="sales"]')).toHaveFocus());

    // The root keeps its `root` variant when selected; focus must still land on it.
    await user.keyboard('{Control>}p{/Control}');
    await waitFor(() => expect(document.querySelector('.map-node[data-node-id="root"]')).toHaveFocus());
  });

  test('Ctrl+N and Ctrl+P cycle the selected node forward and backward', async () => {
    const user = await renderStartedApp();

    await user.keyboard('{Control>}n{/Control}');
    expect(screen.getByRole('heading', { level: 1, name: '営業支援' })).toBeInTheDocument();
    expect(document.querySelector('[data-node-id="root"]')).toHaveAttribute('aria-pressed', 'false');

    await user.keyboard('{Control>}p{/Control}');
    expect(document.querySelector('[data-node-id="root"]')).toHaveAttribute('aria-pressed', 'true');
  });

  test('long-press is cancelled by a short press, a drag past tolerance, or an early lift', async () => {
    await renderStartedApp();
    const canvas = screen.getByLabelText('思考キャンバス領域');
    canvas.getBoundingClientRect = () =>
      ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON: () => ({}) }) as DOMRect;
    const node = mapNode(/営業支援/);

    vi.useFakeTimers();
    try {
      // (a) Under the 500ms threshold → no menu (distinguishes a real timer from fire-immediately).
      fireEvent.pointerDown(node, { button: 0, pointerType: 'touch', pointerId: 1, clientX: 150, clientY: 120 });
      act(() => {
        vi.advanceTimersByTime(400);
      });
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      fireEvent.pointerUp(node, { pointerId: 1, clientX: 150, clientY: 120 });

      // (b) Move past the 8px tolerance → reclassified as a drag, timer cancelled.
      fireEvent.pointerDown(node, { button: 0, pointerType: 'touch', pointerId: 2, clientX: 150, clientY: 120 });
      fireEvent.pointerMove(node, { pointerId: 2, clientX: 150, clientY: 160 });
      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
      fireEvent.pointerUp(node, { pointerId: 2, clientX: 150, clientY: 160 });

      // (c) Lift before the threshold → a tap stays a tap, timer cancelled.
      fireEvent.pointerDown(node, { button: 0, pointerType: 'touch', pointerId: 3, clientX: 150, clientY: 120 });
      fireEvent.pointerUp(node, { pointerId: 3, clientX: 150, clientY: 120 });
      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  test('creates and removes custom connections from the node context menu', async () => {
    const user = await renderStartedApp();
    const canvas = screen.getByLabelText('思考キャンバス領域');
    const salesNode = mapNode(/営業支援/);
    const reportsNode = mapNode(/業界特化レポート/);

    fireEvent.contextMenu(salesNode, { clientX: 280, clientY: 120 });
    await user.click(screen.getByRole('menuitem', { name: 'ここから接続開始' }));

    expect(within(screen.getByLabelText('思考キャンバス領域')).getByRole('status')).toHaveTextContent('接続元: 営業支援');

    fireEvent.contextMenu(reportsNode, { clientX: 720, clientY: 120 });
    await user.click(screen.getByRole('menuitem', { name: 'このノードへ接続' }));

    expect(canvas.querySelector('.map-link.custom-link')).toBeInTheDocument();

    fireEvent.contextMenu(reportsNode, { clientX: 720, clientY: 120 });
    await user.click(screen.getByRole('menuitem', { name: '任意接続を削除' }));

    expect(canvas.querySelector('.map-link.custom-link')).not.toBeInTheDocument();
  });

  test('cancels an in-progress connection with the cancel button', async () => {
    const user = await renderStartedApp();
    const canvas = screen.getByLabelText('思考キャンバス領域');
    const salesNode = mapNode(/営業支援/);

    // Connections are started from the node context menu (the 🔗 canvas handle is hidden).
    fireEvent.contextMenu(salesNode, { clientX: 280, clientY: 120 });
    await user.click(screen.getByRole('menuitem', { name: 'ここから接続開始' }));
    await user.click(screen.getByRole('button', { name: 'キャンセル (Esc)' }));

    expect(within(screen.getByLabelText('思考キャンバス領域')).queryByRole('status')).not.toBeInTheDocument();
    expect(canvas.querySelector('.map-link.custom-link')).not.toBeInTheDocument();
  });

  test('adds a branch from the context menu for the target node', async () => {
    const user = await renderStartedApp();
    const salesNode = mapNode(/営業支援/);

    fireEvent.contextMenu(salesNode, { clientX: 280, clientY: 120 });
    await user.click(screen.getByRole('menuitem', { name: 'ノードを追加' }));

    expect(screen.getByRole('button', { name: /新しい枝/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: '新しい枝' })).toBeInTheDocument();
  });

  test('edits the selected node title from the thinking panel', async () => {
    const user = await renderStartedApp();

    await user.click(mapNode(/営業支援/));
    await user.clear(screen.getByLabelText('タイトル'));
    await user.type(screen.getByLabelText('タイトル'), '営業支援ツール');

    expect(screen.getByRole('heading', { level: 1, name: '営業支援ツール' })).toBeInTheDocument();
  });

  test('edits the optional node display label from the thinking panel', async () => {
    const user = await renderStartedApp();

    await user.click(mapNode(/営業支援/));
    const salesNode = mapNode(/営業支援/);
    expect(within(salesNode).queryByText('アイデア')).not.toBeInTheDocument();

    const detailRegion = screen.getByRole('region', { name: '選択ノードの基本情報' });
    await user.type(within(detailRegion).getByLabelText('ラベル'), '主要');

    expect(within(salesNode).getByText('主要')).toBeInTheDocument();
  });

  test('shows selected node summary from the map data and edits the description', async () => {
    const user = await renderStartedApp();

    await user.click(mapNode(/社内FAQ/));

    const detailRegion = screen.getByRole('region', { name: '選択ノードの基本情報' });
    expect(within(detailRegion).getByLabelText('タイトル')).toHaveValue('社内FAQ');
    expect(within(detailRegion).getByLabelText('概要')).toBeInTheDocument();

    const descriptionInput = screen.getByLabelText('概要');
    await user.clear(descriptionInput);
    await user.type(descriptionInput, '右パネルから更新した概要');

    expect(detailRegion).toHaveTextContent('右パネルから更新した概要');
  });

  test('edits markdown node body from the thinking panel in realtime', async () => {
    const user = await renderStartedApp();

    const markdownInput = screen.getByLabelText('Markdown');
    await user.type(markdownInput, '### FAQ対応時間を半減できる');

    expect(screen.queryByLabelText('ブロック')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'ブロックを追加' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /FAQ対応時間を半減できる/ })).toBeInTheDocument();

    await user.clear(markdownInput);
    await user.type(markdownInput, '一次回答を自動化できる');

    expect(screen.queryByRole('button', { name: '更新' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /一次回答を自動化できる/ })).toBeInTheDocument();
    expect(localStorage.getItem(CANVAS_DOC_KEY)).toContain('一次回答を自動化できる');

    await user.clear(markdownInput);
    await user.type(markdownInput, '導入後の問い合わせを分類する\n\n一次回答を自動化できる');

    const selectedNode = screen
      .getAllByRole('button', { name: /BtoB SaaS/ })
      .find((button) => button.getAttribute('aria-pressed') === 'true');
    expect(selectedNode).toHaveTextContent(/導入後の問い合わせを分類する[\s\S]*一次回答を自動化できる/);

    const persistedCanvas = localStorage.getItem(CANVAS_DOC_KEY) ?? '';
    expect(persistedCanvas.indexOf('導入後の問い合わせを分類する')).toBeLessThan(persistedCanvas.indexOf('一次回答を自動化できる'));
  });

  test('switches the right panel between detail, mini, and closed states', async () => {
    const user = await renderStartedApp();

    expect(screen.getByRole('region', { name: '選択ノードの基本情報' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'ミニパネルにする' }));
    expect(screen.queryByRole('region', { name: '選択ノードの基本情報' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '詳細パネルを開く' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'サイドパネルを閉じる' }));
    expect(screen.getByRole('button', { name: 'サイドパネルを開く' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'サイドパネルを開く' }));
    await user.click(screen.getByRole('button', { name: '詳細パネルを開く' }));
    expect(screen.getByRole('region', { name: '選択ノードの基本情報' })).toBeInTheDocument();
  });

  test('autosaves the local map and restores it after remount', async () => {
    const user = await renderStartedApp('製造業向け業務支援');

    await user.click(mapNode(/営業支援/));
    await user.clear(screen.getByLabelText('タイトル'));
    await user.type(screen.getByLabelText('タイトル'), '製造業営業支援');

    expect(localStorage.getItem(CANVAS_DOC_KEY)).toContain('製造業営業支援');

    // Remount lands on the canvas list (the TOP page); reopening the canvas restores the autosaved edit.
    render(<App />);
    await user.click(screen.getByRole('button', { name: '製造業向け業務支援 を開く' }));

    expect(screen.getAllByRole('heading', { level: 1, name: '製造業営業支援' }).length).toBeGreaterThan(0);
  });

  test('puts the keyboard on the selected node when a map opens', async () => {
    await renderStartedApp();
    await waitFor(() => expect(document.querySelector('.map-node[data-node-id="root"]')).toHaveFocus());
  });

  test('toggles fullscreen to hide app chrome and restores it on exit', async () => {
    const user = await renderStartedApp();

    expect(screen.getByLabelText('Top Bar')).toBeInTheDocument();
    expect(screen.getByLabelText('Thinking Panel')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '全画面' }));

    // In fullscreen, the canvas stays but the surrounding chrome is hidden.
    expect(screen.getByLabelText('思考キャンバス領域')).toBeInTheDocument();
    expect(screen.queryByLabelText('Top Bar')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Thinking Panel')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /通常表示に戻る/ }));

    expect(screen.getByLabelText('Top Bar')).toBeInTheDocument();
    expect(screen.getByLabelText('Thinking Panel')).toBeInTheDocument();
  });

  test('a deleted branch can be brought back from its notice until something else changes', async () => {
    const user = await renderStartedApp();
    const faq = document.querySelector<HTMLElement>('[data-node-id="faq"]')!;
    await user.click(faq);
    faq.focus();

    await user.keyboard('{Delete}');
    expect(document.querySelector('[data-node-id="faq"]')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '元に戻す' }));
    expect(document.querySelector('[data-node-id="faq"]')).toBeInTheDocument();
    expect(document.querySelector('[data-node-id="faq"]')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: '元に戻す' })).not.toBeInTheDocument();

    const restored = document.querySelector<HTMLElement>('[data-node-id="faq"]')!;
    await user.click(restored);
    restored.focus();
    await user.keyboard('{Delete}');
    expect(screen.getByRole('button', { name: '元に戻す' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('概要'), '別の編集');
    expect(screen.queryByRole('button', { name: '元に戻す' })).not.toBeInTheDocument();
  });

  test('exits fullscreen with the Escape key', async () => {
    const user = await renderStartedApp();
    await user.click(screen.getByRole('button', { name: '全画面' }));
    expect(screen.queryByLabelText('Thinking Panel')).not.toBeInTheDocument();

    await user.keyboard('{Escape}');

    expect(screen.getByLabelText('Thinking Panel')).toBeInTheDocument();
  });

  test('a long-press on a node opens its context menu (touch parity for right-click)', async () => {
    await renderStartedApp();
    const canvas = screen.getByLabelText('思考キャンバス領域');
    // jsdom returns zero-sized rects; provide a real one so the pointer→logical-point math succeeds.
    canvas.getBoundingClientRect = () =>
      ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON: () => ({}) }) as DOMRect;
    const salesNode = mapNode(/営業支援/);

    vi.useFakeTimers();
    try {
      fireEvent.pointerDown(salesNode, { button: 0, pointerType: 'touch', pointerId: 1, clientX: 150, clientY: 120 });
      act(() => {
        vi.advanceTimersByTime(600);
      });

      const menu = screen.getByRole('menu');
      expect(within(menu).getByRole('menuitem', { name: 'ノードを追加' })).toBeInTheDocument();
      expect(within(menu).getByRole('menuitem', { name: 'ノードを削除' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  test('defaults to all nodes with node content visible on the started map', async () => {
    await renderStartedApp();

    const canvas = screen.getByLabelText('思考キャンバス領域');
    expect(within(screen.getByRole('group', { name: '表示する階層' })).getByRole('button', { name: 'すべて' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: '詳細' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(canvas).getByText('提案書生成 / 顧客分析')).toBeInTheDocument();
  });

  test('display filters control canvas depth separately from node content', async () => {
    const user = await renderStartedApp();
    const canvas = screen.getByLabelText('思考キャンバス領域');

    await user.click(screen.getByRole('button', { name: '1階層' }));

    expect(screen.getByRole('button', { name: '1階層' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(canvas).getByRole('button', { name: /社内FAQ/ })).toBeInTheDocument();
    expect(canvas.querySelector('[data-node-id="customer"]')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '2階層' }));

    expect(screen.getByRole('button', { name: '2階層' })).toHaveAttribute('aria-pressed', 'true');
    expect(canvas.querySelector('[data-node-id="customer"]')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'すべて' }));

    expect(screen.getByRole('button', { name: 'すべて' })).toHaveAttribute('aria-pressed', 'true');
    expect(canvas.querySelector('[data-node-id="customer"]')).toBeInTheDocument();
    expect(within(canvas).getByText('提案書生成 / 顧客分析')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '詳細' }));

    expect(screen.getByRole('button', { name: '詳細' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(canvas).queryByText('提案書生成 / 顧客分析')).not.toBeInTheDocument();
  });

  test('left rail + button adds a new node to the canvas', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: '選択ノードに子を追加' }));

    expect(screen.getByRole('heading', { level: 1, name: '新規ノード' })).toBeInTheDocument();
    const addedNode = screen
      .getAllByRole('button', { name: /新規ノード/ })
      .find((button) => button.getAttribute('aria-pressed') === 'true');
    expect(addedNode).toBeInTheDocument();
  });

  test('left rail search drawer filters nodes by label and focuses the picked one', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: 'アウトラインと検索' }));
    const drawer = screen.getByLabelText('アウトラインと検索ドロワー');
    expect(within(drawer).getByRole('list', { name: 'アウトライン' })).toBeInTheDocument();

    await user.type(within(drawer).getByLabelText('ノードを検索'), '営業');
    const results = within(within(drawer).getByLabelText('検索結果')).getAllByRole('button');
    expect(results.some((button) => /営業支援/.test(button.textContent ?? ''))).toBe(true);
    expect(results.some((button) => /社内FAQ/.test(button.textContent ?? ''))).toBe(false);

    await user.click(within(drawer).getByRole('button', { name: /営業支援/ }));

    // Picking a result selects the node and closes the drawer.
    expect(screen.queryByLabelText('アウトラインと検索ドロワー')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: '営業支援' })).toBeInTheDocument();
  });

  test('left rail memo drawer adds a memo to the selected node', async () => {
    const user = await renderStartedApp();

    await user.click(mapNode(/営業支援/));
    await user.click(screen.getByRole('button', { name: '選択ノードのメモ' }));
    const drawer = screen.getByLabelText('選択ノードのメモドロワー');
    expect(within(drawer).getByText('対象: 営業支援')).toBeInTheDocument();

    await user.type(within(drawer).getByLabelText('メモを追加'), 'ヒアリング前にKPIを確認');
    await user.click(within(drawer).getByRole('button', { name: 'メモを追加' }));

    expect(within(drawer).getByText('ヒアリング前にKPIを確認')).toBeInTheDocument();
  });

  test('left rail settings drawer controls workspace preferences', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: '設定' }));
    const drawer = screen.getByLabelText('設定ドロワー');

    expect(within(drawer).getByRole('heading', { name: '作業環境' })).toBeInTheDocument();
    expect(screen.getByLabelText('思考キャンバス領域')).toBeInTheDocument();
    expect(screen.getByLabelText('Thinking Panel')).toBeInTheDocument();

    await user.selectOptions(within(drawer).getByLabelText('設定 カラーテーマ'), 'blackboard');
    expect(document.querySelector('.studio-shell')).toHaveAttribute('data-theme', 'blackboard');

    await user.click(within(drawer).getByRole('button', { name: '2階層' }));
    expect(within(screen.getByRole('group', { name: '表示する階層' })).getByRole('button', { name: '2階層' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByLabelText('思考キャンバス領域').querySelector('[data-node-id="customer"]')).toBeInTheDocument();

    await user.click(within(drawer).getByRole('checkbox', { name: /詳細を表示/ }));
    expect(within(screen.getByLabelText('思考キャンバス領域')).getByRole('button', { name: '詳細' })).toHaveAttribute('aria-pressed', 'false');

    await user.click(within(drawer).getByRole('button', { name: 'ミニ' }));
    expect(within(drawer).getByRole('button', { name: 'ミニ' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('region', { name: '選択ノードの基本情報' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '詳細パネルを開く' })).toBeInTheDocument();

    await user.click(within(drawer).getByRole('button', { name: '隠す' }));
    expect(within(drawer).getByRole('button', { name: '隠す' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'サイドパネルを開く' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /BtoB SaaS/ })).toHaveAttribute('aria-pressed', 'true');

    expect(within(drawer).queryByText('ショートカット')).not.toBeInTheDocument();
    expect(within(drawer).queryByText('ショートカットヘルプは ? キーで開きます。')).not.toBeInTheDocument();
    expect(within(drawer).queryByText('この画面で扱わないこと')).not.toBeInTheDocument();
    expect(within(drawer).queryByText(/保存\/同期、API、アカウント、課金、権限、データ削除/)).not.toBeInTheDocument();

    // Clicking 設定 again (now active) closes the drawer.
    await user.click(screen.getByRole('button', { name: '設定' }));
    expect(screen.queryByLabelText('設定ドロワー')).not.toBeInTheDocument();
  });

  test('settings drawer keeps the map intact when theme persistence fails', async () => {
    const user = await renderStartedApp();
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('quota');
    });

    await user.click(screen.getByRole('button', { name: '設定' }));
    await user.selectOptions(within(screen.getByLabelText('設定ドロワー')).getByLabelText('設定 カラーテーマ'), 'forest');

    expect(screen.getByRole('button', { name: /BtoB SaaS/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: 'BtoB SaaS' })).toBeInTheDocument();

    setItemSpy.mockRestore();
  });

  test('left rail map button closes an open drawer', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: 'アウトラインと検索' }));
    expect(screen.getByLabelText('アウトラインと検索ドロワー')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'マップだけを表示' }));
    expect(screen.queryByLabelText('アウトラインと検索ドロワー')).not.toBeInTheDocument();
  });

  test('right column (thinking panel) collapses and reopens via the toggle', async () => {
    const user = await renderStartedApp();

    // The panel is open by default.
    expect(screen.getByLabelText('Thinking Panel')).toBeInTheDocument();

    // Collapsing hides the panel and surfaces a reopen affordance.
    await user.click(screen.getByRole('button', { name: 'サイドパネルを閉じる' }));
    expect(screen.queryByLabelText('Thinking Panel')).not.toBeInTheDocument();
    const reopen = screen.getByRole('button', { name: 'サイドパネルを開く' });

    // Reopening restores the panel.
    await user.click(reopen);
    expect(screen.getByLabelText('Thinking Panel')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'サイドパネルを開く' })).not.toBeInTheDocument();
  });

  test('updates the panel title when selecting another node', async () => {
    const user = await renderStartedApp();

    await user.click(mapNode(/社内FAQ/));
    expect(screen.getByRole('heading', { level: 1, name: '社内FAQ' })).toBeInTheDocument();

    await user.click(mapNode(/営業支援/));

    expect(screen.getByRole('heading', { level: 1, name: '営業支援' })).toBeInTheDocument();
  });

  test('adds a child node from the selected node add-child handle', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: 'ノードを追加' }));

    expect(screen.getByRole('button', { name: /新しい枝/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: '新しい枝' })).toBeInTheDocument();
  });

  test('double-clicking empty canvas creates a new node', async () => {
    const user = await renderStartedApp();

    fireEvent.dblClick(screen.getByLabelText('思考キャンバス領域'), { clientX: 320, clientY: 360 });

    // The Thinking Panel heading reflects the selected node, so a level-1 "新規ノード" heading proves
    // the node was both created and selected.
    expect(screen.getByRole('heading', { level: 1, name: '新規ノード' })).toBeInTheDocument();
    void user;
  });

  test('opens and closes the keyboard shortcut legend', async () => {
    const user = await renderStartedApp();

    expect(screen.queryByRole('dialog', { name: 'キーボードショートカット一覧' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /ショートカットを表示/ }));
    const dialog = screen.getByRole('dialog', { name: 'キーボードショートカット一覧' });
    expect(within(dialog).getByText('全体をウィンドウに合わせて表示')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'ヘルプを閉じる' }));
    expect(screen.queryByRole('dialog', { name: 'キーボードショートカット一覧' })).not.toBeInTheDocument();
  });

  test('F key fits the view and is ignored while typing in an input', async () => {
    const user = await renderStartedApp();

    // F on the window fires fitView (no observable DOM change, but the handler must not throw).
    fireEvent.keyDown(window, { key: 'f' });

    // Guard: F inside an input field must NOT call fitView (no error; canvas stays rendered).
    const themeInput = document.createElement('input');
    document.body.appendChild(themeInput);
    themeInput.focus();
    fireEvent.keyDown(themeInput, { key: 'f' });
    themeInput.remove();

    // Canvas should still be rendered — no side-effects from the guarded press.
    expect(screen.getByLabelText('思考キャンバス領域')).toBeInTheDocument();
    void user;
  });

  test('P key toggles the right Thinking Panel and is ignored while typing', async () => {
    const user = await renderStartedApp();

    // Panel is open by default.
    expect(screen.getByLabelText('Thinking Panel')).toBeInTheDocument();

    // P collapses the panel.
    fireEvent.keyDown(window, { key: 'p' });
    expect(screen.queryByLabelText('Thinking Panel')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'サイドパネルを開く' })).toBeInTheDocument();

    // P again reopens it.
    fireEvent.keyDown(window, { key: 'p' });
    expect(screen.getByLabelText('Thinking Panel')).toBeInTheDocument();

    // Guard: P inside an input must NOT toggle the panel.
    const guard = document.createElement('input');
    document.body.appendChild(guard);
    guard.focus();
    fireEvent.keyDown(guard, { key: 'p' });
    guard.remove();
    expect(screen.getByLabelText('Thinking Panel')).toBeInTheDocument();
    void user;
  });

  test('number keys switch how the map is drawn, and ⌘/Ctrl+Shift+F toggles fullscreen', async () => {
    await renderStartedApp();
    const canvas = () => screen.getByLabelText('思考キャンバス領域');

    fireEvent.keyDown(window, { key: '2' });
    expect(canvas()).toHaveAttribute('data-structure', 'logic');
    fireEvent.keyDown(window, { key: '5' });
    expect(canvas()).toHaveAttribute('data-structure', 'free');
    fireEvent.keyDown(window, { key: '1' });
    expect(canvas()).toHaveAttribute('data-structure', 'mindmap');

    fireEvent.keyDown(window, { key: 'F', metaKey: true, shiftKey: true });
    expect(screen.queryByLabelText('Top Bar')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'f', ctrlKey: true, shiftKey: true });
    expect(screen.getByLabelText('Top Bar')).toBeInTheDocument();
  });

  test('⌘/Ctrl+↑/↓ steps to the parent and first child, and Home returns to the theme', async () => {
    const user = await renderStartedApp();
    const selected = () => document.querySelector('.map-node[aria-pressed="true"]')?.getAttribute('data-node-id');
    const problem = document.querySelector<HTMLElement>('[data-node-id="problem"]')!;
    await user.click(problem);
    problem.focus();

    await user.keyboard('{Meta>}{ArrowUp}{/Meta}');
    expect(selected()).toBe('faq');
    await waitFor(() => expect(document.querySelector('[data-node-id="faq"]')).toHaveFocus());

    await user.keyboard('{Control>}{ArrowDown}{/Control}');
    expect(selected()).toBe('customer');

    await user.keyboard('{Home}');
    expect(selected()).toBe('root');
    await user.keyboard('{Meta>}{ArrowUp}{/Meta}');
    expect(selected()).toBe('root');
  });

  test('[ and ] step the shown levels, D toggles details, and keys are ignored while typing', async () => {
    await renderStartedApp();
    const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed');

    fireEvent.keyDown(window, { key: '[' });
    expect(pressed('2階層')).toBe('true');
    fireEvent.keyDown(window, { key: '[' });
    fireEvent.keyDown(window, { key: '[' });
    expect(pressed('1階層')).toBe('true');
    fireEvent.keyDown(window, { key: ']' });
    fireEvent.keyDown(window, { key: ']' });
    fireEvent.keyDown(window, { key: ']' });
    expect(pressed('すべて')).toBe('true');

    fireEvent.keyDown(window, { key: 'd' });
    expect(pressed('詳細')).toBe('false');

    const guard = document.createElement('input');
    document.body.appendChild(guard);
    guard.focus();
    fireEvent.keyDown(guard, { key: 'd' });
    fireEvent.keyDown(guard, { key: '2' });
    guard.remove();
    expect(pressed('詳細')).toBe('false');
    expect(screen.getByLabelText('思考キャンバス領域')).toHaveAttribute('data-structure', 'mindmap');
  });

  test('Shift+Space folds every branch outside the selected one, and again opens them all', async () => {
    const user = await renderStartedApp();
    const sales = document.querySelector<HTMLElement>('[data-node-id="sales"]')!;
    await user.click(sales);
    sales.focus();

    await user.keyboard('{Shift>} {/Shift}');
    expect(document.querySelector('[data-node-id="customer"]')).not.toBeInTheDocument();
    expect(document.querySelector('[data-node-id="sales"]')).toHaveAttribute('aria-pressed', 'true');

    await user.keyboard('{Shift>} {/Shift}');
    expect(document.querySelector('[data-node-id="customer"]')).toBeInTheDocument();
  });

  test('+, − and 0 zoom the canvas like its zoom buttons', async () => {
    const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ width: 1200, height: 800 }));
    await renderStartedApp();
    const level = () => screen.getByRole('button', { name: /^表示倍率/ }).textContent;
    const settle = { timeout: 4000, interval: 300 };

    await waitFor(() => {
      fireEvent.keyDown(window, { key: '+' });
      expect(level()).not.toBe('100%');
    }, settle);
    fireEvent.keyDown(window, { key: '0' });
    await waitFor(() => expect(level()).toBe('100%'), settle);
    fireEvent.keyDown(window, { key: '-' });
    await waitFor(() => expect(level()).not.toBe('100%'), settle);
    rect.mockRestore();
  });

  test('undoes and redoes an edit via the history controls', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: 'ノードを追加' }));
    expect(screen.getByRole('heading', { level: 1, name: '新しい枝' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /元に戻す/ }));
    expect(screen.queryByRole('button', { name: /新しい枝/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /やり直し/ }));
    expect(screen.getByRole('button', { name: /新しい枝/ })).toBeInTheDocument();
  });

});

describe('Canvas home CRUD', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function seedDoc(id: string, theme: string) {
    const nodes = initialNodes.map((node) => (node.id === 'root' ? { ...node, label: theme } : node));
    localStorage.setItem(
      `ideamap.canvas.${id}.v1`,
      JSON.stringify({
        version: 1,
        hasStarted: true,
        theme,
        nodes,
        connections: [],
        nodeComments: [],
        selectedNodeId: 'root',
        selectedPromptActionId: 'customer_profile',
      }),
    );
  }

  // Seed a home with multiple canvases and no active one, so App opens on the list.
  function seedHome(entries: Array<{ id: string; title: string; updatedAt: number }>) {
    for (const entry of entries) seedDoc(entry.id, entry.title);
    localStorage.setItem(
      'ideamap.canvas-index.v1',
      JSON.stringify({
        version: 1,
        activeId: null,
        canvases: entries.map((entry) => ({
          id: entry.id,
          title: entry.title,
          nodeCount: 9,
          createdAt: entry.updatedAt,
          updatedAt: entry.updatedAt,
        })),
      }),
    );
  }

  test('lists canvases newest-first and opens the picked one', async () => {
    const user = userEvent.setup();
    seedHome([
      { id: 'c-old', title: '古い案', updatedAt: 1000 },
      { id: 'c-new', title: '新しい案', updatedAt: 2000 },
    ]);
    render(<App />);

    const cards = within(screen.getByLabelText('キャンバスカード一覧')).getAllByRole('button', { name: /を開く/ });
    expect(cards[0]).toHaveAccessibleName(/新しい案/);
    expect(cards[1]).toHaveAccessibleName(/古い案/);

    await user.click(screen.getByRole('button', { name: /古い案 を開く/ }));

    expect(screen.getByRole('heading', { level: 1, name: '古い案' })).toBeInTheDocument();
    expect(screen.getByLabelText('思考キャンバス領域')).toBeInTheDocument();
  });

  test('creates a new canvas from the home create button', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /新しいマップを作る/ }));

    // A brand-new canvas lands on its blank theme form.
    expect(screen.getByLabelText('思考テーマ')).toBeInTheDocument();
  });

  test('starts a thought experiment in a separate new canvas without changing existing canvases', async () => {
    const user = userEvent.setup();
    seedHome([{ id: 'c-existing', title: '既存キャンバス', updatedAt: 1000 }]);
    render(<App />);

    await user.click(screen.getByRole('button', { name: /新しいマップを作る/ }));
    await user.type(screen.getByLabelText('思考テーマ'), '新規実験テーマ');
    await user.click(screen.getByRole('button', { name: 'マップを作る' }));

    expect(screen.getByRole('heading', { level: 1, name: '新規実験テーマ' })).toBeInTheDocument();
    await waitFor(() => expect(localStorage.getItem('ideamap.canvas-index.v1')).toContain('新規実験テーマ'));

    await user.click(screen.getByRole('button', { name: /マップ一覧/ }));

    expect(screen.getByRole('button', { name: /既存キャンバス を開く/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /新規実験テーマ を開く/ })).toBeInTheDocument();
    expect(localStorage.getItem('ideamap.canvas.c-existing.v1')).toContain('既存キャンバス');
  });

  test('renames a canvas from the home list', async () => {
    const user = userEvent.setup();
    seedHome([{ id: 'c-1', title: '元タイトル', updatedAt: 1000 }]);
    render(<App />);

    await user.click(screen.getByRole('button', { name: '名前変更' }));
    const input = screen.getByLabelText('新しいタイトル');
    await user.clear(input);
    await user.type(input, '新タイトル');
    await user.click(screen.getByRole('button', { name: '保存' }));

    expect(screen.getByRole('button', { name: /新タイトル を開く/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /元タイトル を開く/ })).not.toBeInTheDocument();
    expect(localStorage.getItem('ideamap.canvas-index.v1')).toContain('新タイトル');
    expect(localStorage.getItem('ideamap.canvas.c-1.v1')).toContain('新タイトル');
  });

  test('automatically syncs a local canvas to the default local DB persistence API from the home list', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ map_id: 'map-db-1' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    seedHome([{ id: 'c-1', title: '同期する案', updatedAt: 1000 }]);
    render(<App />);

    expect(await screen.findByText('同期: 同期済み')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/v1/maps:import-local-draft', expect.any(Object));
    expect(localStorage.getItem('ideamap.canvas-index.v1')).toContain('map-db-1');
  });

  test('deletes a canvas from the home list after confirmation', async () => {
    const user = userEvent.setup();
    seedHome([
      { id: 'c-keep', title: '残す案', updatedAt: 2000 },
      { id: 'c-drop', title: '消す案', updatedAt: 1000 },
    ]);
    render(<App />);

    const dropCard = screen.getByRole('button', { name: /消す案 を開く/ }).closest('article') as HTMLElement;
    await user.click(within(dropCard).getByRole('button', { name: '削除' }));
    await user.click(within(dropCard).getByRole('button', { name: '削除する' }));

    expect(screen.queryByRole('button', { name: /消す案 を開く/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /残す案 を開く/ })).toBeInTheDocument();
    expect(localStorage.getItem('ideamap.canvas.c-drop.v1')).toBeNull();
  });
});
