import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import type { NodeComment } from '../../domain/types';
import { NavDrawer } from './NavDrawer';
import { makeNode } from '../../domain/nodeFactory';

const memo: NodeComment = {
  id: 'memo-1',
  nodeId: 'root',
  body: '仮説の前提を確認する',
  commenterLabel: '自分',
  createdAtLabel: '2026-11-07 10:00',
  scope: 'local_note',
};

function renderDrawer(overrides: Partial<Parameters<typeof NavDrawer>[0]> = {}) {
  const props: Parameters<typeof NavDrawer>[0] = {
    kind: 'memo',
    nodes: [makeNode('root', '中心テーマ', 'root', { left: '40%', top: '40%' }), makeNode('a', '顧客', 'customer', { left: '10%', top: '10%' }, { description: '情シス' })],
    selectedNodeId: 'root',
    selectedNodeLabel: '中心テーマ',
    selectedNodeComments: [memo],
    theme: 'default',
    displayFilter: 'all',
    showNodeDetails: true,
    panelChoice: 'detail',
    onSelectNode: vi.fn(),
    onAddNodeComment: vi.fn(() => true),
    onEditNodeComment: vi.fn(() => true),
    onDeleteNodeComment: vi.fn(() => true),
    onChangeTheme: vi.fn(),
    onSelectDisplayFilter: vi.fn(),
    onToggleNodeDetails: vi.fn(),
    onSelectPanelChoice: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<NavDrawer {...props} />);
  return props;
}

describe('NavDrawer memo', () => {
  test('tells the user how to restore a deleted memo', async () => {
    const props = renderDrawer();

    await userEvent.click(screen.getByRole('button', { name: 'メモを削除' }));

    expect(props.onDeleteNodeComment).toHaveBeenCalledWith('memo-1');
    expect(screen.getByRole('status')).toHaveTextContent('メモを削除しました。マップの「元に戻す」');
  });

  test('says nothing when the deletion was refused', async () => {
    renderDrawer({ onDeleteNodeComment: vi.fn(() => false) });

    await userEvent.click(screen.getByRole('button', { name: 'メモを削除' }));

    expect(screen.getByRole('status')).toHaveTextContent('');
  });
});

describe('NavDrawer search', () => {
  test('filters nodes by label or description and selects the chosen one', async () => {
    const props = renderDrawer({ kind: 'search' });

    await userEvent.type(screen.getByLabelText('ノードを検索'), '情シス');
    const results = screen.getByRole('list', { name: '検索結果' });
    // The match shows where it sits in the tree; the theme itself is not a match.
    expect(within(results).getAllByRole('button').map((item) => item.textContent)).toEqual(['顧客中心テーマ情シス']);

    await userEvent.click(screen.getByRole('button', { name: /顧客/ }));
    expect(props.onSelectNode).toHaveBeenCalledWith('a');
    expect(props.onClose).toHaveBeenCalled();
  });

  test('lists the whole map as an outline in reading order until something is typed', () => {
    renderDrawer({
      kind: 'search',
      selectedNodeId: 'b1',
      nodes: [
        makeNode('root', 'テーマ', 'root', { left: '40%', top: '40%' }),
        makeNode('a', '枝A', 'idea', { left: '10%', top: '10%' }, { parentId: 'root' }),
        makeNode('b', '枝B', 'idea', { left: '10%', top: '20%' }, { parentId: 'root' }),
        makeNode('b1', '枝Bの子', 'idea', { left: '10%', top: '20%' }, { parentId: 'b' }),
        makeNode('a1', '枝Aの子', 'idea', { left: '10%', top: '20%' }, { parentId: 'a' }),
      ],
    });

    const items = within(screen.getByRole('list', { name: 'アウトライン' })).getAllByRole('button');
    expect(items.map((item) => item.textContent)).toEqual(['テーマ', '枝A', '枝Aの子', '枝B', '枝Bの子']);
    expect(items[4]).toHaveAttribute('aria-current', 'true');
  });

  test('shows an empty state when nothing matches', async () => {
    renderDrawer({ kind: 'search' });

    await userEvent.type(screen.getByLabelText('ノードを検索'), '該当なし');

    expect(screen.getByText(/に一致するノードがありません。/)).toBeInTheDocument();
  });
});

describe('NavDrawer settings MCP guide', () => {
  test('shows the desktop registration command with the token masked and copies it in full', async () => {
    window.__IDEAMAP_DESKTOP__ = { desktopMode: true, mcp: { enabled: true, endpointUrl: 'http://127.0.0.1:48787/mcp', token: 'mybrain-mcp-0123456789' } };
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      renderDrawer({ kind: 'settings' });
      const section = screen.getByRole('region', { name: 'MCP接続' });

      expect(within(section).getByLabelText('Claude Code の登録コマンド')).toHaveTextContent('Bearer mybr••••••••6789');
      expect(section).not.toHaveTextContent('mybrain-mcp-0123456789');

      await userEvent.click(within(section).getByRole('button', { name: 'Claude Code の登録コマンドをコピー' }));

      expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Bearer mybrain-mcp-0123456789'));
      expect(within(section).getByRole('status')).toHaveTextContent('コピーしました。');

      expect(within(section).getByLabelText('Claude Desktop の設定')).toHaveTextContent('"AUTH_HEADER": "Bearer mybr••••••••6789"');
      await userEvent.click(within(section).getByRole('button', { name: 'Claude Desktop の設定をコピー' }));
      expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining('"AUTH_HEADER": "Bearer mybrain-mcp-0123456789"'));
    } finally {
      delete window.__IDEAMAP_DESKTOP__;
    }
  });

  test('explains how to start the local API with MCP in the browser build', () => {
    renderDrawer({ kind: 'settings' });
    const section = screen.getByRole('region', { name: 'MCP接続' });

    expect(within(section).getByLabelText('ローカルAPIの起動コマンド')).toHaveTextContent('MYBRAIN_MCP_ENABLED=true MYBRAIN_MCP_TOKEN=YOUR_TOKEN npm run server:dev');
    expect(within(section).getByLabelText('Claude Code の登録コマンド')).toHaveTextContent('/mcp --header "Authorization: Bearer YOUR_TOKEN"');
  });
});
