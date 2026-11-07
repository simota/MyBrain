import { render, screen } from '@testing-library/react';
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
    expect(screen.getByRole('status')).toHaveTextContent('メモを削除しました。キャンバスの「元に戻す」');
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

    await userEvent.type(screen.getByLabelText('思考実験検索キーワード'), '情シス');
    const results = screen.getByRole('list', { name: '検索結果' });
    expect(results).toHaveTextContent('顧客');
    expect(results).not.toHaveTextContent('中心テーマ');

    await userEvent.click(screen.getByRole('button', { name: /顧客/ }));
    expect(props.onSelectNode).toHaveBeenCalledWith('a');
    expect(props.onClose).toHaveBeenCalled();
  });

  test('shows an empty state when nothing matches', async () => {
    renderDrawer({ kind: 'search' });

    await userEvent.type(screen.getByLabelText('思考実験検索キーワード'), '該当なし');

    expect(screen.getByText('一致する思考実験がありません。')).toBeInTheDocument();
  });
});
