import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { IdeaNode } from '../../domain/types';
import { ThinkingPanel } from './ThinkingPanel';

const selectedNode: IdeaNode = {
  id: 'node-1',
  label: '社内FAQ AI',
  type: 'idea',
  createdBy: 'user',
  position: { left: '40%', top: '40%' },
};

function renderPanel(
  node: IdeaNode = selectedNode,
  onEditNodeSubitems = vi.fn(),
  { childNodes = [] as IdeaNode[], onEditChildNodeLabel = vi.fn(), onEditNodeDescription = vi.fn(), onSelectNode = vi.fn() } = {},
) {
  render(
    <ThinkingPanel
      selectedNode={node}
      childNodes={childNodes}
      panelState="detail"
      markdownContent={{ body: '', updatedAt: '2026-06-25T00:00:00.000Z' }}
      selectedNodeComments={[{
        id: 'comment-1',
        nodeId: 'node-1',
        body: '代替手段を先に確認する',
        commenterLabel: 'MCP AI',
        createdAtLabel: '2026-06-25T00:00:00.000Z',
        scope: 'mcp',
        createdBy: 'ai',
      }]}
      onEditNode={vi.fn()}
      onEditNodeDisplayLabel={vi.fn()}
      onEditChildNodeLabel={onEditChildNodeLabel}
      onSelectNode={onSelectNode}
      onEditNodeDescription={onEditNodeDescription}
      onEditNodeSubitems={onEditNodeSubitems}
      onUpdateMarkdown={vi.fn()}
    />,
  );
}

describe('ThinkingPanel MCP insights', () => {
  afterEach(cleanup);

  test('shows MCP-scoped comments as incoming questions', () => {
    renderPanel();

    expect(screen.getByRole('region', { name: 'MCPから届いた問い' })).toBeInTheDocument();
    expect(screen.getByText('代替手段を先に確認する')).toBeInTheDocument();
    expect(screen.getByText(/MCP AI/)).toBeInTheDocument();
  });
});

describe('ThinkingPanel subitems', () => {
  afterEach(cleanup);

  test('edits subitems one per line', () => {
    const onEditNodeSubitems = vi.fn().mockReturnValue(true);
    renderPanel({ ...selectedNode, subitems: ['トイ', 'バックストリート'] }, onEditNodeSubitems);

    const textarea = screen.getByLabelText('詳細項目');
    expect(textarea).toHaveValue('トイ\nバックストリート');

    fireEvent.change(textarea, { target: { value: 'トイ\nバックストリート\n島' } });
    expect(onEditNodeSubitems).toHaveBeenLastCalledWith('node-1', ['トイ', 'バックストリート', '島']);
    expect(textarea).toHaveValue('トイ\nバックストリート\n島');
  });

  test('rejects more than ten items without committing', () => {
    const onEditNodeSubitems = vi.fn();
    renderPanel(selectedNode, onEditNodeSubitems);

    fireEvent.change(screen.getByLabelText('詳細項目'), { target: { value: Array.from({ length: 11 }, (_, i) => `項目${i}`).join('\n') } });
    expect(onEditNodeSubitems).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('詳細項目は10項目以内');
  });
});

describe('ThinkingPanel child nodes', () => {
  afterEach(cleanup);

  test('edits a child node title and description in place', () => {
    const child: IdeaNode = { ...selectedNode, id: 'child-1', label: '収支・精算', description: '売上を確認。', parentId: 'node-1' };
    const onEditChildNodeLabel = vi.fn().mockReturnValue(true);
    const onEditNodeDescription = vi.fn().mockReturnValue(true);
    renderPanel(selectedNode, vi.fn(), { childNodes: [child], onEditChildNodeLabel, onEditNodeDescription });

    fireEvent.change(screen.getByLabelText('収支・精算 のタイトル'), { target: { value: '収支' } });
    expect(onEditChildNodeLabel).toHaveBeenLastCalledWith('child-1', '収支');

    fireEvent.change(screen.getByLabelText('収支・精算 の概要'), { target: { value: 'Tシャツ含め約10万円。' } });
    expect(onEditNodeDescription).toHaveBeenLastCalledWith('child-1', 'Tシャツ含め約10万円。');
  });

  test('a branch without a summary opens its field from the row and closes it again if left empty', () => {
    const child: IdeaNode = { ...selectedNode, id: 'child-2', label: '集客', description: undefined, parentId: 'node-1' };
    const onEditNodeDescription = vi.fn().mockReturnValue(true);
    renderPanel(selectedNode, vi.fn(), { childNodes: [child], onEditNodeDescription });

    expect(screen.queryByLabelText('集客 の概要')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '集客 に概要を追加' }));
    const field = screen.getByLabelText('集客 の概要');
    expect(field).toHaveFocus();
    fireEvent.blur(field);
    expect(screen.queryByLabelText('集客 の概要')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '集客 に概要を追加' }));
    fireEvent.change(screen.getByLabelText('集客 の概要'), { target: { value: '駅前で配る' } });
    fireEvent.blur(screen.getByLabelText('集客 の概要'));
    expect(onEditNodeDescription).toHaveBeenLastCalledWith('child-2', '駅前で配る');
    expect(screen.getByLabelText('集客 の概要')).toHaveValue('駅前で配る');
  });

  test('keeps an emptied child title local instead of committing it', () => {
    const child: IdeaNode = { ...selectedNode, id: 'child-1', label: '収支', parentId: 'node-1' };
    const onEditChildNodeLabel = vi.fn();
    renderPanel(selectedNode, vi.fn(), { childNodes: [child], onEditChildNodeLabel });

    const input = screen.getByLabelText('収支 のタイトル');
    fireEvent.change(input, { target: { value: '' } });
    expect(onEditChildNodeLabel).not.toHaveBeenCalled();
    expect(input).toHaveValue('');
  });

  test('opens a branch from its row and never puts a line break in a title', () => {
    const child: IdeaNode = { ...selectedNode, id: 'child-1', label: '収支', parentId: 'node-1' };
    const onSelectNode = vi.fn();
    const onEditChildNodeLabel = vi.fn().mockReturnValue(true);
    renderPanel(selectedNode, vi.fn(), { childNodes: [child], onSelectNode, onEditChildNodeLabel });

    fireEvent.change(screen.getByLabelText('収支 のタイトル'), { target: { value: '収支\nの見通し' } });
    expect(onEditChildNodeLabel).toHaveBeenLastCalledWith('child-1', '収支 の見通し');

    fireEvent.click(screen.getByRole('button', { name: '収支 へ移動' }));
    expect(onSelectNode).toHaveBeenCalledWith('child-1');
  });
});
