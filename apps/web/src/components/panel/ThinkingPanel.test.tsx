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

function renderPanel(node: IdeaNode = selectedNode, onEditNodeSubitems = vi.fn()) {
  render(
    <ThinkingPanel
      selectedNode={node}
      childNodes={[]}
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
      onEditNodeDescription={vi.fn()}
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
