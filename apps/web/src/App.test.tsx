import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import App from './App';
import { initialGhosts, initialNodes } from './data/seed';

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
      mode: '深掘り',
      nodes,
      connections: [],
      ghosts: initialGhosts,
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

async function renderStartedApp(theme = 'AI BtoB SaaS') {
  const user = userEvent.setup();
  seedSampleCanvas(theme);
  render(<App />);
  // The TOP page is the canvas list; open the seeded canvas to reach its workspace.
  await user.click(screen.getByRole('button', { name: `${theme} を開く` }));

  return user;
}

// Start from an empty home and create a fresh canvas, landing on its (blank) theme-input form.
async function renderNewCanvas() {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole('button', { name: /事業仮説を始める/ }));

  return user;
}

describe('App behavior', () => {
  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
  });

  test('shows an empty canvas home before any canvas exists', () => {
    cleanup();
    render(<App />);

    expect(screen.getByLabelText('AI思考キャンバス一覧')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /事業仮説を始める/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('AI思考キャンバス領域')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('事業テーマ')).not.toBeInTheDocument();
  });

  test('opens on the canvas list even when a canvas was previously active', () => {
    seedSampleCanvas('製造業向けAI');
    render(<App />);

    // The persisted active id is ignored: the TOP page is always the list, never the restored workspace.
    expect(screen.getByLabelText('AI思考キャンバス一覧')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '製造業向けAI を開く' })).toBeInTheDocument();
    expect(screen.queryByLabelText('AI思考キャンバス領域')).not.toBeInTheDocument();
  });

  test('creating a canvas opens its theme input form', async () => {
    await renderNewCanvas();

    expect(screen.getByLabelText('事業テーマ')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '事業仮説を育てる' })).toBeDisabled();
    expect(screen.queryByLabelText('AI思考キャンバス領域')).not.toBeInTheDocument();
  });

  test('submitting a theme opens the initial root map with that theme', async () => {
    const user = await renderNewCanvas();

    await user.type(screen.getByLabelText('事業テーマ'), '教育現場の業務改善AI');
    await user.click(screen.getByRole('button', { name: '事業仮説を育てる' }));

    const selectedThemeNode = screen
      .getAllByRole('button', { name: /教育現場の業務改善AI/ })
      .find((button) => button.getAttribute('aria-pressed') === 'true');

    expect(selectedThemeNode).toBeInTheDocument();
    expect(selectedThemeNode).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: '教育現場の業務改善AI' })).toBeInTheDocument();
    expect(screen.getByLabelText('AI思考キャンバス領域')).toBeInTheDocument();
  });

  test('uses a theme template to start the map', async () => {
    const user = await renderNewCanvas();

    await user.click(screen.getByRole('button', { name: '個人開発' }));
    expect(screen.getByLabelText('事業テーマ')).toHaveValue('個人開発で作れる業務効率化ツール');

    await user.click(screen.getByRole('button', { name: '事業仮説を育てる' }));

    expect(screen.getByRole('heading', { level: 1, name: '個人開発で作れる業務効率化ツール' })).toBeInTheDocument();
  });

  test('starts the map with Enter from the theme input', async () => {
    const user = await renderNewCanvas();

    await user.type(screen.getByLabelText('事業テーマ'), '医療事務AI');
    await user.keyboard('{Enter}');

    expect(screen.getByRole('heading', { level: 1, name: '医療事務AI' })).toBeInTheDocument();
  });

  test('opens the workspace with a restored sample map', async () => {
    await renderStartedApp();
    const selectedThemeNode = screen
      .getAllByRole('button', { name: /AI BtoB SaaS/ })
      .find((button) => button.getAttribute('aria-pressed') === 'true');

    expect(selectedThemeNode).toBeInTheDocument();
    expect(selectedThemeNode).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /社内FAQ AI/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'AI BtoB SaaS' })).toBeInTheDocument();
    expect(screen.getByLabelText('AI思考キャンバス領域')).toBeInTheDocument();
  });

  test('starting a theme opens a blank map with only the theme root (no demo nodes)', async () => {
    const user = await renderNewCanvas();

    await user.type(screen.getByLabelText('事業テーマ'), '医療事務AI');
    await user.click(screen.getByRole('button', { name: '事業仮説を育てる' }));

    expect(screen.getByRole('heading', { level: 1, name: '医療事務AI' })).toBeInTheDocument();
    expect(screen.getByLabelText('AI思考キャンバス領域')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /社内FAQ AI/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /営業支援/ })).not.toBeInTheDocument();
  });

  test('一覧へ returns to the canvas home with the canvas listed', async () => {
    const user = await renderStartedApp('製造業向けAI');
    expect(screen.getByRole('heading', { level: 1, name: '製造業向けAI' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /一覧へ/ }));

    expect(screen.getByLabelText('AI思考キャンバス一覧')).toBeInTheDocument();
    expect(screen.queryByLabelText('AI思考キャンバス領域')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /製造業向けAI を開く/ })).toBeInTheDocument();
  });

  test('shows the bare theme in the top bar without a 案 suffix', async () => {
    await renderStartedApp('製造業向けAI');

    // The top-bar project title is the theme itself — the old "案" suffix is gone.
    expect(screen.queryByText('製造業向けAI案')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Top Bar')).toHaveTextContent('製造業向けAI');
  });

  test('clicking the logo returns to the canvas home', async () => {
    const user = await renderStartedApp('製造業向けAI');
    expect(screen.getByRole('heading', { level: 1, name: '製造業向けAI' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'IdeaMap Studio' }));

    expect(screen.getByLabelText('AI思考キャンバス一覧')).toBeInTheDocument();
    expect(screen.queryByLabelText('AI思考キャンバス領域')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /製造業向けAI を開く/ })).toBeInTheDocument();
  });

  test('selecting a node updates canvas focus and the Thinking Panel', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: /営業支援/ }));
    await user.click(screen.getByRole('button', { name: /候補を作成/ }));

    expect(screen.getByRole('button', { name: /営業支援/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: '営業支援' })).toBeInTheDocument();
    expect(screen.getByText(/営業支援で顧客像を具体化して/)).toBeInTheDocument();
  });

  test('moves a node with pointer drag and keeps links reactive', async () => {
    await renderStartedApp();
    const canvas = screen.getByLabelText('AI思考キャンバス領域');
    const salesNode = screen.getByRole('button', { name: /営業支援/ });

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
    const user = await renderStartedApp();
    const salesNode = screen.getByRole('button', { name: /営業支援/ });

    salesNode.focus();
    // Alt+Arrow nudges (plain arrows now navigate the selection instead); Shift+Alt for a big step.
    await user.keyboard('{Alt>}{ArrowRight}{/Alt}{Shift>}{Alt>}{ArrowDown}{/Alt}{/Shift}');

    expect(salesNode).toHaveAttribute('aria-pressed', 'true');
    expect(salesNode).toHaveStyle({ left: '24%', top: '13%' });
  });

  test('plain arrow keys navigate the selection across the tree (↓ child, → sibling, ↑ parent)', async () => {
    const user = await renderStartedApp();
    // Query by data-node-id: labels like 顧客 also appear inside other nodes' descriptions.
    const nodeById = (id: string) => document.querySelector(`[data-node-id="${id}"]`);
    const faqNode = screen.getByRole('button', { name: /社内FAQ AI/ });

    await user.click(faqNode);
    faqNode.focus();

    await user.keyboard('{ArrowDown}');
    expect(nodeById('customer')).toHaveAttribute('aria-pressed', 'true');

    await user.keyboard('{ArrowRight}');
    expect(nodeById('problem')).toHaveAttribute('aria-pressed', 'true');

    await user.keyboard('{ArrowUp}');
    expect(nodeById('faq')).toHaveAttribute('aria-pressed', 'true');
  });

  test('Alt+arrow nudges without also navigating the selection (stopPropagation isolates the chords)', async () => {
    const user = await renderStartedApp();
    await user.click(screen.getByRole('button', { name: /社内FAQ AI/ }));
    (document.querySelector('[data-node-id="faq"]') as HTMLElement).focus();

    // faq has children; a PLAIN ArrowDown would navigate to a child. Alt+ArrowDown must only nudge,
    // so faq stays selected — proving the node's stopPropagation keeps the nudge from bubbling to nav.
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(document.querySelector('[data-node-id="faq"]')).toHaveAttribute('aria-pressed', 'true');
  });

  test('the ＋ add-child handle opens the new node straight into label editing (create-then-name)', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: '仮説枝を追加' }));

    const input = await screen.findByLabelText('ノードのラベルを編集');
    expect(input).toHaveFocus();
    expect(input).toHaveValue('新しい枝');
  });

  test('Delete removes the selected node and its descendants, and undo restores them', async () => {
    const user = await renderStartedApp();
    await user.click(screen.getByRole('button', { name: /社内FAQ AI/ }));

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
    await user.click(screen.getByRole('button', { name: '仮説枝を追加' }));
    const input = await screen.findByLabelText('ノードのラベルを編集');

    const nodeCount = document.querySelectorAll('[data-node-id]').length;
    await user.type(input, '{Backspace}');

    // The Backspace edits the input text; it must NOT delete a node.
    expect(document.querySelectorAll('[data-node-id]').length).toBe(nodeCount);
  });

  test('Delete is skipped while a connection is in progress', async () => {
    const user = await renderStartedApp();
    const salesNode = screen.getByRole('button', { name: /営業支援/ });

    fireEvent.contextMenu(salesNode, { clientX: 280, clientY: 120 });
    await user.click(screen.getByRole('menuitem', { name: 'ここから接続開始' }));
    expect(screen.getByRole('status')).toHaveTextContent('接続元: 営業支援');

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

  test('Shift+Tab cycles the selection backward (reverse of Tab)', async () => {
    const user = await renderStartedApp();

    // Root is selected by default; assert via aria-pressed (root keeps its `root` variant, not `focus`).
    await user.keyboard('{Tab}');
    expect(document.querySelector('[data-node-id="root"]')).toHaveAttribute('aria-pressed', 'false');

    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(document.querySelector('[data-node-id="root"]')).toHaveAttribute('aria-pressed', 'true');
  });

  test('long-press is cancelled by a short press, a drag past tolerance, or an early lift', async () => {
    await renderStartedApp();
    const canvas = screen.getByLabelText('AI思考キャンバス領域');
    canvas.getBoundingClientRect = () =>
      ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON: () => ({}) }) as DOMRect;
    const node = screen.getByRole('button', { name: /営業支援/ });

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
    const canvas = screen.getByLabelText('AI思考キャンバス領域');
    const salesNode = screen.getByRole('button', { name: /営業支援/ });
    const reportsNode = screen.getByRole('button', { name: /業界特化レポートAI/ });

    fireEvent.contextMenu(salesNode, { clientX: 280, clientY: 120 });
    await user.click(screen.getByRole('menuitem', { name: 'ここから接続開始' }));

    expect(screen.getByRole('status')).toHaveTextContent('接続元: 営業支援');

    fireEvent.contextMenu(reportsNode, { clientX: 720, clientY: 120 });
    await user.click(screen.getByRole('menuitem', { name: 'このノードへ接続' }));

    expect(canvas.querySelector('.map-link.custom-link')).toBeInTheDocument();

    fireEvent.contextMenu(reportsNode, { clientX: 720, clientY: 120 });
    await user.click(screen.getByRole('menuitem', { name: '任意接続を削除' }));

    expect(canvas.querySelector('.map-link.custom-link')).not.toBeInTheDocument();
  });

  test('cancels an in-progress connection with the cancel button', async () => {
    const user = await renderStartedApp();
    const canvas = screen.getByLabelText('AI思考キャンバス領域');
    const salesNode = screen.getByRole('button', { name: /営業支援/ });

    // Connections are started from the node context menu (the 🔗 canvas handle is hidden).
    fireEvent.contextMenu(salesNode, { clientX: 280, clientY: 120 });
    await user.click(screen.getByRole('menuitem', { name: 'ここから接続開始' }));
    await user.click(screen.getByRole('button', { name: 'キャンセル (Esc)' }));

    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(canvas.querySelector('.map-link.custom-link')).not.toBeInTheDocument();
  });

  test('adds a branch from the context menu for the target node', async () => {
    const user = await renderStartedApp();
    const salesNode = screen.getByRole('button', { name: /営業支援/ });

    fireEvent.contextMenu(salesNode, { clientX: 280, clientY: 120 });
    await user.click(screen.getByRole('menuitem', { name: '仮説枝を追加' }));

    expect(screen.getByRole('button', { name: /新しい枝/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: '新しい枝' })).toBeInTheDocument();
  });

  test('shows local evaluation and confidence reasons', async () => {
    await renderStartedApp();

    expect(screen.getByText('評価・確信度')).toBeInTheDocument();
    expect(screen.getAllByText('市場性').length).toBeGreaterThan(0);
    expect(screen.getAllByText('支払い意欲').length).toBeGreaterThan(0);
    expect(screen.getAllByText('検証容易性').length).toBeGreaterThan(0);
    expect(screen.getByText(/予算部署と有料PoCの条件はまだ仮説です。/)).toBeInTheDocument();
  });

  test('shows a local two-axis evaluation map', async () => {
    await renderStartedApp();

    expect(screen.getByText('2軸評価マップ')).toBeInTheDocument();
    expect(screen.getByLabelText('市場性 × 検証容易性')).toBeInTheDocument();
    expect(screen.getByText('検証候補')).toBeInTheDocument();
  });

  test('adds, edits, and deletes nodes from the thinking panel', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: /営業支援/ }));
    await user.clear(screen.getByLabelText('表示名'));
    await user.type(screen.getByLabelText('表示名'), '営業AI支援');
    await user.click(screen.getByRole('button', { name: '名前を更新' }));

    expect(screen.getByRole('heading', { level: 1, name: '営業AI支援' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('新しい仮説枝'), '導入前チェック');
    await user.click(screen.getByRole('button', { name: '追加' }));

    expect(screen.getByRole('button', { name: /導入前チェック/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: '導入前チェック' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '削除' }));

    expect(screen.queryByRole('button', { name: /導入前チェック/ })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: '営業AI支援' })).toBeInTheDocument();
  });

  test('shows local organizing suggestions for merge clustering and weak idea retreat', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: '整理案を見る' }));

    expect(screen.getByText(/統合候補:/)).toBeInTheDocument();
    expect(screen.getByText(/クラスタ:/)).toBeInTheDocument();
    expect(screen.getByText(/退避候補:/)).toBeInTheDocument();
  });

  test('opens a local submap preview for the selected branch', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: /社内FAQ AI/ }));
    await user.click(screen.getByRole('button', { name: 'サブマップを開く' }));

    expect(screen.getByText('社内FAQ AI 詳細サブマップ')).toBeInTheDocument();
    expect(screen.getAllByText('顧客').length).toBeGreaterThan(0);
    expect(screen.getAllByText('課題').length).toBeGreaterThan(0);
  });

  test('shows selected node details from the map data and edits the description', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: /社内FAQ AI/ }));

    const detailRegion = screen.getByRole('region', { name: '選択ノードの詳細' });
    expect(detailRegion).toHaveTextContent('仮説・未検証');
    expect(detailRegion).toHaveTextContent('アイデア');

    const descriptionInput = screen.getByLabelText('詳細');
    await user.clear(descriptionInput);
    await user.type(descriptionInput, '右パネルから更新した詳細');
    await user.click(screen.getByRole('button', { name: '詳細を更新' }));

    expect(detailRegion).toHaveTextContent('右パネルから更新した詳細');
  });

  test('adds and edits rich node blocks from the thinking panel', async () => {
    const user = await renderStartedApp();

    await user.selectOptions(screen.getByLabelText('ブロック'), 'hypothesis');
    await user.type(screen.getByLabelText('内容'), 'FAQ対応時間を半減できる');
    await user.click(screen.getByRole('button', { name: 'ブロックを追加' }));

    expect(screen.getByText('仮説を編集')).toBeInTheDocument();
    expect(screen.getByDisplayValue('FAQ対応時間を半減できる')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('仮説を編集'));
    await user.type(screen.getByLabelText('仮説を編集'), '一次回答を自動化できる');
    await user.click(screen.getByRole('button', { name: '更新' }));

    expect(localStorage.getItem(CANVAS_DOC_KEY)).toContain('一次回答を自動化できる');
  });

  test('switches the right panel between detail, mini, and closed states', async () => {
    const user = await renderStartedApp();

    expect(screen.getByRole('region', { name: '選択ノードの詳細' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'ミニパネルにする' }));
    expect(screen.queryByRole('region', { name: '選択ノードの詳細' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '詳細パネルを開く' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'サイドパネルを閉じる' }));
    expect(screen.getByRole('button', { name: 'サイドパネルを開く' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'サイドパネルを開く' }));
    await user.click(screen.getByRole('button', { name: '詳細パネルを開く' }));
    expect(screen.getByRole('region', { name: '選択ノードの詳細' })).toBeInTheDocument();
  });

  test('records local validation learnings without interview records', async () => {
    const user = await renderStartedApp();

    await user.type(screen.getByLabelText('検証学習メモ'), '価格条件はまだ弱い');
    await user.click(screen.getByRole('button', { name: '学びを追加' }));

    expect(screen.getByText('価格条件はまだ弱い')).toBeInTheDocument();
    expect(screen.getByText(/参加者記録や引用ではありません。/)).toBeInTheDocument();
  });

  test('records node comments per selected node', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: /営業支援/ }));
    await user.type(screen.getByLabelText('ノードコメント'), '営業チーム観点で要確認');
    await user.click(screen.getByRole('button', { name: 'コメントを追加' }));

    expect(screen.getByText('営業チーム観点で要確認')).toBeInTheDocument();
    expect(screen.getByText(/DB同期済みのマップでは自動保存対象です。/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /社内FAQ AI/ }));
    expect(screen.queryByText('営業チーム観点で要確認')).not.toBeInTheDocument();
  });

  test('shows Notion export as a disabled local contract only', async () => {
    await renderStartedApp();

    expect(screen.getByLabelText('Notion連携ローカル契約')).toBeInTheDocument();
    expect(screen.getByText('Markdown外部保存はPost-MVPまで未接続')).toBeInTheDocument();
    expect(screen.getByText('認証: 未設定 / API送信なし')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Notionへ保存' })).toBeDisabled();
    expect(screen.getByText(/Notion認証情報、ワークスペースID、外部保存は扱いません。/)).toBeInTheDocument();
  });

  test('autosaves the local map and restores it after remount', async () => {
    const user = await renderStartedApp('製造業向けAI');

    await user.click(screen.getByRole('button', { name: /営業支援/ }));
    await user.clear(screen.getByLabelText('表示名'));
    await user.type(screen.getByLabelText('表示名'), '製造業営業AI');
    await user.click(screen.getByRole('button', { name: '名前を更新' }));

    expect(screen.getByLabelText('ブラウザ内保存復元')).toBeInTheDocument();
    expect(screen.getByText('ブラウザ内に自動保存中')).toBeInTheDocument();
    expect(localStorage.getItem(CANVAS_DOC_KEY)).toContain('製造業営業AI');

    // Remount lands on the canvas list (the TOP page); reopening the canvas restores the autosaved edit.
    render(<App />);
    await user.click(screen.getByRole('button', { name: '製造業向けAI を開く' }));

    expect(screen.getAllByRole('heading', { level: 1, name: '製造業営業AI' }).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/ローカル保存は常に維持されます。/).length).toBeGreaterThan(0);
  });

  test('generates and copies Markdown output locally', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: 'Markdownを生成' }));

    expect(screen.getByLabelText('Markdown出力プレビュー')).toBeInTheDocument();
    expect(screen.getByText(/# AI BtoB SaaS/)).toBeInTheDocument();
    expect(screen.getByText(/## 仮説/)).toBeInTheDocument();
    expect(screen.getByText(/## マップ概要/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Markdownをコピー' }));

    expect(screen.getByText('Markdownをクリップボードにコピーしました。')).toBeInTheDocument();
  });

  test('supports keyboard shortcuts for node navigation, creation, command focus, and ghost generation', async () => {
    const user = await renderStartedApp();

    await user.keyboard('{Tab}');
    expect(screen.getByRole('heading', { level: 1, name: '営業支援' })).toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(screen.getByRole('heading', { level: 1, name: '新規ノード' })).toBeInTheDocument();

    await user.keyboard('{Meta>}k{/Meta}');
    await user.click(screen.getByRole('button', { name: /候補を作成/ }));
    await user.keyboard('{Meta>}k{/Meta}');
    expect(screen.getByRole('button', { name: '候補を生成' })).toHaveFocus();

    await user.keyboard('[Space]');
    // An explicit request auto-reveals the ghost frame, so the candidates show without a manual expand.
    expect(await screen.findByLabelText('顧客セグメント ゴースト候補')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /候補.*を最小化/ })).toBeInTheDocument();
  });

  test('accepting a ghost turns it into a selected confirmed node', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: /社内FAQ AI/ }));
    await user.click(await screen.findByRole('button', { name: /候補.*を表示/ }));
    const ghost = screen.getByLabelText('競合を考える ゴースト候補');
    await user.click(within(ghost).getByRole('button', { name: '正式ノードにする' }));

    expect(screen.queryByLabelText('競合を考える ゴースト候補')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /競合を考える/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: '競合を考える' })).toBeInTheDocument();
    expect(screen.getByText('正式ノード・仮説')).toBeInTheDocument();
  });

  test('toggles fullscreen to hide app chrome and restores it on exit', async () => {
    const user = await renderStartedApp();

    expect(screen.getByLabelText('Top Bar')).toBeInTheDocument();
    expect(screen.getByLabelText('Thinking Panel')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '⛶ 全画面' }));

    // In fullscreen, the canvas stays but the surrounding chrome is hidden.
    expect(screen.getByLabelText('AI思考キャンバス領域')).toBeInTheDocument();
    expect(screen.queryByLabelText('Top Bar')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Thinking Panel')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /通常表示に戻る/ }));

    expect(screen.getByLabelText('Top Bar')).toBeInTheDocument();
    expect(screen.getByLabelText('Thinking Panel')).toBeInTheDocument();
  });

  test('exits fullscreen with the Escape key', async () => {
    const user = await renderStartedApp();
    await user.click(screen.getByRole('button', { name: '⛶ 全画面' }));
    expect(screen.queryByLabelText('Thinking Panel')).not.toBeInTheDocument();

    await user.keyboard('{Escape}');

    expect(screen.getByLabelText('Thinking Panel')).toBeInTheDocument();
  });

  test('candidate frame is minimized by default and toggles open and closed', async () => {
    const user = await renderStartedApp();
    await user.click(screen.getByRole('button', { name: /社内FAQ AI/ }));

    // Default minimized: ghost cards are not rendered, only a count toggle.
    expect(screen.queryByLabelText('競合を考える ゴースト候補')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /候補.*を表示/ }));
    expect(screen.getByLabelText('競合を考える ゴースト候補')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /候補.*を最小化/ }));
    expect(screen.queryByLabelText('競合を考える ゴースト候補')).not.toBeInTheDocument();
  });

  test('an explicit candidate request auto-reveals the minimized ghost frame', async () => {
    const user = await renderStartedApp();
    await user.click(screen.getByRole('button', { name: /社内FAQ AI/ }));

    // Seeded candidates stay minimized until the user asks — no auto-show on mere selection.
    expect(screen.queryByLabelText('競合を考える ゴースト候補')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /候補を作成/ }));
    await user.click(screen.getByRole('button', { name: '候補を生成' }));

    // The request expands the frame on its own, so the fresh candidates are visible immediately.
    expect(await screen.findByLabelText('顧客セグメント ゴースト候補')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /候補.*を最小化/ })).toBeInTheDocument();
  });

  test('a long-press on a node opens its context menu (touch parity for right-click)', async () => {
    await renderStartedApp();
    const canvas = screen.getByLabelText('AI思考キャンバス領域');
    // jsdom returns zero-sized rects; provide a real one so the pointer→logical-point math succeeds.
    canvas.getBoundingClientRect = () =>
      ({ x: 0, y: 0, left: 0, top: 0, right: 1000, bottom: 800, width: 1000, height: 800, toJSON: () => ({}) }) as DOMRect;
    const salesNode = screen.getByRole('button', { name: /営業支援/ });

    vi.useFakeTimers();
    try {
      fireEvent.pointerDown(salesNode, { button: 0, pointerType: 'touch', pointerId: 1, clientX: 150, clientY: 120 });
      act(() => {
        vi.advanceTimersByTime(600);
      });

      const menu = screen.getByRole('menu');
      expect(within(menu).getByRole('menuitem', { name: '仮説枝を追加' })).toBeInTheDocument();
      expect(within(menu).getByRole('menuitem', { name: 'ノードを削除' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  test('requesting candidates refreshes ghost candidates without confirming them', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: /社内FAQ AI/ }));
    await user.click(await screen.findByRole('button', { name: /候補.*を表示/ }));
    const ghost = screen.getByLabelText('競合を考える ゴースト候補');
    await user.click(within(ghost).getByRole('button', { name: '候補から外す' }));
    expect(screen.queryByLabelText('競合を考える ゴースト候補')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /候補を作成/ }));
    await user.click(screen.getByRole('button', { name: '候補を生成' }));

    expect(await screen.findByLabelText('顧客セグメント ゴースト候補')).toBeInTheDocument();
    expect(screen.getByText('ゴースト候補を更新しました。正式化するまで正式ノードではありません。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /顧客セグメント/ })).not.toBeInTheDocument();
  });

  test('selecting a prompt chip changes the next ghost refresh action', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: /社内FAQ AI/ }));
    await user.click(await screen.findByRole('button', { name: /候補.*を表示/ }));
    await user.click(screen.getByRole('button', { name: /候補を作成/ }));
    await user.click(screen.getByRole('button', { name: 'MVPを小さくする' }));
    expect(screen.getByRole('button', { name: 'MVPを小さくする' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/社内FAQ AIで最小MVPに絞って/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '候補を生成' }));

    expect(await screen.findByLabelText('手動で代替 ゴースト候補')).toBeInTheDocument();
    expect(screen.queryByLabelText('顧客セグメント ゴースト候補')).not.toBeInTheDocument();
  });

  test('generates deepening ghost candidates for the problem category', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: /社内FAQ AI/ }));
    await user.click(await screen.findByRole('button', { name: /候補.*を表示/ }));
    await user.click(screen.getByRole('button', { name: /候補を作成/ }));
    await user.click(screen.getByRole('button', { name: '課題を深掘り' }));
    await user.click(screen.getByRole('button', { name: '候補を生成' }));

    expect(await screen.findByLabelText('切実な課題 ゴースト候補')).toBeInTheDocument();
    expect(screen.getByText(/社内FAQ AIで切実な課題を深掘りして/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /切実な課題/ })).not.toBeInTheDocument();
  });

  test('expands the next validation action into a local interview plan', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: /社内FAQ AI/ }));

    const nextAction = screen.getByRole('button', { name: /検証アクションを作る/ });
    expect(nextAction).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('30分で確認する質問')).not.toBeInTheDocument();

    await user.click(nextAction);

    expect(nextAction).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('30分で確認する質問')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '検証アクション' })).toBeInTheDocument();
    expect(screen.getByText(/MVP:/)).toBeInTheDocument();
    expect(screen.getByText(/LP:/)).toBeInTheDocument();
    expect(screen.getByText('成功条件')).toBeInTheDocument();
    expect(screen.getByText(/これはローカルの検証メモで、参加者記録ではありません。/)).toBeInTheDocument();
  });

  test('defaults to the detail display filter on the started map', async () => {
    await renderStartedApp();

    const canvas = screen.getByLabelText('AI思考キャンバス領域');
    expect(screen.getByRole('button', { name: '仮説詳細まで' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(canvas).getByText('提案書生成AI / 顧客分析AI')).toBeInTheDocument();
  });

  test('display filters control canvas depth and node detail density', async () => {
    const user = await renderStartedApp();
    const canvas = screen.getByLabelText('AI思考キャンバス領域');

    await user.click(screen.getByRole('button', { name: '主要仮説のみ' }));

    expect(screen.getByRole('button', { name: '主要仮説のみ' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(canvas).getByRole('button', { name: /社内FAQ AI/ })).toBeInTheDocument();
    expect(canvas.querySelector('[data-node-id="customer"]')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '検証枝まで' }));

    expect(screen.getByRole('button', { name: '検証枝まで' })).toHaveAttribute('aria-pressed', 'true');
    expect(canvas.querySelector('[data-node-id="customer"]')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '正式ノードすべて' }));

    expect(screen.getByRole('button', { name: '正式ノードすべて' })).toHaveAttribute('aria-pressed', 'true');
    expect(canvas.querySelector('[data-node-id="customer"]')).toBeInTheDocument();
    expect(within(canvas).queryByText('提案書生成AI / 顧客分析AI')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '仮説詳細まで' }));

    expect(screen.getByRole('button', { name: '仮説詳細まで' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(canvas).getByText('提案書生成AI / 顧客分析AI')).toBeInTheDocument();
  });

  test('left rail + button adds a new node to the canvas', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: '正式ノードを追加' }));

    expect(screen.getByRole('heading', { level: 1, name: '新規ノード' })).toBeInTheDocument();
    const addedNode = screen
      .getAllByRole('button', { name: /新規ノード/ })
      .find((button) => button.getAttribute('aria-pressed') === 'true');
    expect(addedNode).toBeInTheDocument();
  });

  test('left rail search drawer filters nodes by label and focuses the picked one', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: '事業仮説を検索' }));
    const drawer = screen.getByLabelText('事業仮説を検索ドロワー');
    expect(within(drawer).getByLabelText('検索結果')).toBeInTheDocument();

    await user.type(within(drawer).getByLabelText('事業仮説検索キーワード'), '営業');
    const results = within(within(drawer).getByLabelText('検索結果')).getAllByRole('button');
    expect(results.some((button) => /営業支援/.test(button.textContent ?? ''))).toBe(true);
    expect(results.some((button) => /社内FAQ AI/.test(button.textContent ?? ''))).toBe(false);

    await user.click(within(drawer).getByRole('button', { name: /営業支援/ }));

    // Picking a result selects the node and closes the drawer.
    expect(screen.queryByLabelText('事業仮説を検索ドロワー')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: '営業支援' })).toBeInTheDocument();
  });

  test('left rail memo drawer adds a memo to the selected node', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: /営業支援/ }));
    await user.click(screen.getByRole('button', { name: '選択仮説のメモ' }));
    const drawer = screen.getByLabelText('選択仮説メモドロワー');
    expect(within(drawer).getByText('対象仮説: 営業支援')).toBeInTheDocument();

    await user.type(within(drawer).getByLabelText('メモを追加'), 'ヒアリング前にKPIを確認');
    await user.click(within(drawer).getByRole('button', { name: 'メモを追加' }));

    expect(within(drawer).getByText('ヒアリング前にKPIを確認')).toBeInTheDocument();
  });

  test('left rail settings drawer controls workspace preferences', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: '設定' }));
    const drawer = screen.getByLabelText('設定ドロワー');

    expect(within(drawer).getByRole('heading', { name: '作業環境' })).toBeInTheDocument();
    expect(screen.getByLabelText('AI思考キャンバス領域')).toBeInTheDocument();
    expect(screen.getByLabelText('Thinking Panel')).toBeInTheDocument();

    await user.selectOptions(within(drawer).getByLabelText('設定 カラーテーマ'), 'ocean');
    expect(document.querySelector('.studio-shell')).toHaveAttribute('data-theme', 'ocean');

    await user.click(within(drawer).getByRole('button', { name: '検証枝まで' }));
    expect(within(screen.getByLabelText('表示フィルター')).getByRole('button', { name: '検証枝まで' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByLabelText('AI思考キャンバス領域').querySelector('[data-node-id="customer"]')).toBeInTheDocument();

    await user.click(within(drawer).getByRole('button', { name: 'ミニ' }));
    expect(within(drawer).getByRole('button', { name: 'ミニ' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('region', { name: '選択ノードの詳細' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '詳細パネルを開く' })).toBeInTheDocument();

    await user.click(within(drawer).getByRole('button', { name: '閉じる' }));
    expect(within(drawer).getByRole('button', { name: '閉じる' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'サイドパネルを開く' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /AI BtoB SaaS/ })).toHaveAttribute('aria-pressed', 'true');

    expect(within(drawer).getByText('ショートカットヘルプは ? キーで開きます。')).toBeInTheDocument();
    expect(within(drawer).getByText(/保存\/同期、AI\/API、アカウント、課金、権限、データ削除/)).toBeInTheDocument();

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

    expect(screen.getByRole('button', { name: /AI BtoB SaaS/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: 'AI BtoB SaaS' })).toBeInTheDocument();

    setItemSpy.mockRestore();
  });

  test('left rail map button closes an open drawer', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: '事業仮説を検索' }));
    expect(screen.getByLabelText('事業仮説を検索ドロワー')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'AI思考キャンバス' }));
    expect(screen.queryByLabelText('事業仮説を検索ドロワー')).not.toBeInTheDocument();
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

  test('closes the local validation plan when selecting another node', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: /社内FAQ AI/ }));
    const nextAction = screen.getByRole('button', { name: /検証アクションを作る/ });
    await user.click(nextAction);
    expect(nextAction).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('30分で確認する質問')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /営業支援/ }));

    expect(screen.getByRole('button', { name: /検証アクションを作る/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('30分で確認する質問')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: '営業支援' })).toBeInTheDocument();
  });

  test('adds a child node from the selected node add-child handle', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: '仮説枝を追加' }));

    expect(screen.getByRole('button', { name: /新しい枝/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { level: 1, name: '新しい枝' })).toBeInTheDocument();
  });

  test('double-clicking empty canvas creates a new node', async () => {
    const user = await renderStartedApp();

    fireEvent.dblClick(screen.getByLabelText('AI思考キャンバス領域'), { clientX: 320, clientY: 360 });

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
    expect(within(dialog).getByText('ゴースト候補を作成')).toBeInTheDocument();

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
    expect(screen.getByLabelText('AI思考キャンバス領域')).toBeInTheDocument();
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

  test('undoes and redoes an edit via the history controls', async () => {
    const user = await renderStartedApp();

    await user.click(screen.getByRole('button', { name: '仮説枝を追加' }));
    expect(screen.getByRole('heading', { level: 1, name: '新しい枝' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /元に戻す/ }));
    expect(screen.queryByRole('button', { name: /新しい枝/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /やり直し/ }));
    expect(screen.getByRole('button', { name: /新しい枝/ })).toBeInTheDocument();
  });

  test('clears validation logs when switching to a different node', async () => {
    const user = await renderStartedApp();

    // Add a log entry on the default selected node (root).
    await user.type(screen.getByLabelText('検証学習メモ'), 'ルートで得た学び');
    await user.click(screen.getByRole('button', { name: '学びを追加' }));
    expect(screen.getByText('ルートで得た学び')).toBeInTheDocument();

    // Switch to a different node — logs from the previous node must not be visible.
    await user.click(screen.getByRole('button', { name: /営業支援/ }));
    expect(screen.queryByText('ルートで得た学び')).not.toBeInTheDocument();
  });

  test('validation log form appends local learning notes from the details tools', async () => {
    const user = await renderStartedApp();

    const logInput = screen.getByLabelText('検証学習メモ');
    expect(logInput).toHaveAttribute('id', 'validation-log-text');

    await user.type(logInput, '初回ヒアリングで得た学び');
    await user.click(screen.getByRole('button', { name: '学びを追加' }));

    expect(screen.getByText('初回ヒアリングで得た学び')).toBeInTheDocument();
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
        mode: '深掘り',
        nodes,
        connections: [],
        ghosts: [],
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
    expect(screen.getByLabelText('AI思考キャンバス領域')).toBeInTheDocument();
  });

  test('creates a new canvas from the home create button', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: /事業仮説を始める/ }));

    // A brand-new canvas lands on its blank theme form.
    expect(screen.getByLabelText('事業テーマ')).toBeInTheDocument();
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

  test('syncs a local canvas to the DB persistence API from the home list', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8787');
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ project_id: 'project-db-1', map_id: 'map-db-1' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    seedHome([{ id: 'c-1', title: '同期する案', updatedAt: 1000 }]);
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'DB同期' }));

    expect(await screen.findByText('DB: 同期済み')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('http://localhost:8787/v1/maps:import-local-draft', expect.any(Object));
    expect(localStorage.getItem('ideamap.canvas-index.v1')).toContain('map-db-1');
  });

  test('shows an API setup status instead of mutating local canvases when DB sync is unconfigured', async () => {
    const user = userEvent.setup();
    seedHome([{ id: 'c-1', title: '未設定案', updatedAt: 1000 }]);
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'DB同期' }));

    expect(screen.getByText('DB: API未設定')).toBeInTheDocument();
    expect(localStorage.getItem('ideamap.canvas-index.v1')).not.toContain('remoteMapId');
  });

  test('restores DB maps into the local canvas list', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8787');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ maps: [{ id: 'map-db-1' }] }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        map: {
          id: 'map-db-1',
          project_id: 'project-db-1',
          title: 'DB復元案',
          mode: 'DEEP_DIVE',
          selected_node_id: 'node-db-1',
          selected_prompt_action_id: 'customer_profile',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
        nodes: [{
          id: 'node-db-1',
          parent_id: null,
          label: 'DB復元案',
          type: 'ROOT',
          state: 'CONFIRMED',
          description: '',
          position_x: 50,
          position_y: 10,
          created_by: 'USER',
          confidence: 'UNKNOWN',
          evidence_level: 'ASSUMPTION',
        }],
        edges: [],
        suggestions: [],
        node_comments: [],
      }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'DBから復元' }));

    expect(await screen.findByRole('button', { name: /DB復元案 を開く/ })).toBeInTheDocument();
    expect(screen.getByText('DB復元: 同期済み')).toBeInTheDocument();
    expect(localStorage.getItem('ideamap.canvas-index.v1')).toContain('map-db-1');
    expect(localStorage.getItem('ideamap.canvas.map-db-1.v1') ?? localStorage.getItem('ideamap.canvas.canvas-db-map-db-1.v1')).toContain('DB復元案');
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
