import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { IdeaNode } from '../../domain/types';
import { ThinkingPanel } from './ThinkingPanel';

const selectedNode: IdeaNode = {
  id: 'node-1',
  label: '社内FAQ AI',
  type: 'idea',
  state: 'confirmed',
  createdBy: 'user',
  position: { left: '40%', top: '40%' },
};

function renderPanel() {
  render(
    <ThinkingPanel
      selectedNode={selectedNode}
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
