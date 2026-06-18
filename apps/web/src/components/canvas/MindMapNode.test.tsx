import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { IdeaNode } from '../../domain/types';
import { MindMapNode } from './MindMapNode';

function makeTestNode(overrides: Partial<IdeaNode> = {}): IdeaNode {
  return {
    id: 'node-1',
    label: '元のラベル',
    type: 'idea',
    state: 'edited',
    createdBy: 'user',
    position: { left: '40%', top: '40%' },
    ...overrides,
  };
}

function renderNode(overrides: Partial<IdeaNode> = {}) {
  const handlers = {
    onSelect: vi.fn(),
    onPointerDown: vi.fn(),
    onPointerMove: vi.fn(),
    onPointerEnd: vi.fn(),
    onNudge: vi.fn(),
    onContextMenu: vi.fn(),
    onCommitEdit: vi.fn(),
  };
  const node = makeTestNode(overrides);

  render(
    <MindMapNode
      node={node}
      isRelated
      isSelected
      isConnectionSource={false}
      isConnectionTarget={false}
      {...handlers}
    />,
  );

  return { node, ...handlers };
}

describe('MindMapNode inline editing', () => {
  afterEach(cleanup);

  test('double-click enters edit mode, selects the node, and focuses the input', async () => {
    const user = userEvent.setup();
    const { onSelect } = renderNode();

    await user.dblClick(screen.getByRole('button'));

    const input = screen.getByLabelText('ノードのラベルを編集');
    expect(input).toHaveFocus();
    expect(onSelect).toHaveBeenCalledWith('node-1');
  });

  test('Enter commits the trimmed label via onCommitEdit', async () => {
    const user = userEvent.setup();
    const { onCommitEdit } = renderNode();

    await user.dblClick(screen.getByRole('button'));
    const input = screen.getByLabelText('ノードのラベルを編集');
    await user.clear(input);
    await user.type(input, '  新しいラベル  {Enter}');

    expect(onCommitEdit).toHaveBeenCalledWith('node-1', '新しいラベル');
    expect(screen.queryByLabelText('ノードのラベルを編集')).not.toBeInTheDocument();
  });

  test('Escape cancels editing without committing and restores the label', async () => {
    const user = userEvent.setup();
    const { onCommitEdit } = renderNode();

    await user.dblClick(screen.getByRole('button'));
    const input = screen.getByLabelText('ノードのラベルを編集');
    await user.clear(input);
    await user.type(input, '破棄される{Escape}');

    expect(onCommitEdit).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('ノードのラベルを編集')).not.toBeInTheDocument();
    expect(screen.getByRole('button')).toHaveTextContent('元のラベル');
  });

  test('an empty (whitespace-only) label is rejected on commit', async () => {
    const user = userEvent.setup();
    const { onCommitEdit } = renderNode();

    await user.dblClick(screen.getByRole('button'));
    const input = screen.getByLabelText('ノードのラベルを編集');
    await user.clear(input);
    await user.type(input, '   {Enter}');

    expect(onCommitEdit).not.toHaveBeenCalled();
  });

  test('an unchanged label is treated as a no-op commit', async () => {
    const user = userEvent.setup();
    const { onCommitEdit } = renderNode();

    await user.dblClick(screen.getByRole('button'));
    // No edits, just confirm.
    await user.type(screen.getByLabelText('ノードのラベルを編集'), '{Enter}');

    expect(onCommitEdit).not.toHaveBeenCalled();
  });

  test('blur commits the edit', async () => {
    const user = userEvent.setup();
    const { onCommitEdit } = renderNode();

    await user.dblClick(screen.getByRole('button'));
    const input = screen.getByLabelText('ノードのラベルを編集');
    await user.clear(input);
    await user.type(input, 'blur確定');
    fireEvent.blur(input);

    expect(onCommitEdit).toHaveBeenCalledWith('node-1', 'blur確定');
  });

  test('while editing, pointer/click on the input do not start drag or selection', async () => {
    const user = userEvent.setup();
    const { onPointerDown, onSelect } = renderNode();

    await user.dblClick(screen.getByRole('button'));
    // dblClick fired pointer/click on the button before edit mode engaged; reset to assert only
    // the in-edit input interactions below.
    onSelect.mockClear();
    onPointerDown.mockClear();
    const input = screen.getByLabelText('ノードのラベルを編集');

    fireEvent.pointerDown(input);
    fireEvent.click(input);

    expect(onPointerDown).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
  });

  test('while editing, arrow keys in the input do not trigger nudge', async () => {
    const user = userEvent.setup();
    const { onNudge } = renderNode();

    await user.dblClick(screen.getByRole('button'));
    const input = screen.getByLabelText('ノードのラベルを編集');
    fireEvent.keyDown(input, { key: 'ArrowRight' });

    expect(onNudge).not.toHaveBeenCalled();
  });

  test('F2 on a focused node starts editing', async () => {
    const user = userEvent.setup();
    renderNode();

    const button = screen.getByRole('button');
    button.focus();
    await user.keyboard('{F2}');

    expect(screen.getByLabelText('ノードのラベルを編集')).toBeInTheDocument();
  });
});
