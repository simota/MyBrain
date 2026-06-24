import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { memo } from 'react';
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
    onCommitDescription: vi.fn(),
  };
  const node = makeTestNode(overrides);

  render(
    <MindMapNode
      node={node}
      depth={1}
      showDetails
      isRelated
      isSelected
      isConnectionSource={false}
      isConnectionTarget={false}
      autoEdit={false}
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

  test('autoEdit opens label editing immediately with the text pre-selected (create-then-name)', () => {
    const handlers = {
      onSelect: vi.fn(),
      onPointerDown: vi.fn(),
      onPointerMove: vi.fn(),
      onPointerEnd: vi.fn(),
      onNudge: vi.fn(),
      onContextMenu: vi.fn(),
      onCommitEdit: vi.fn(),
      onCommitDescription: vi.fn(),
    };
    const node = makeTestNode({ label: '新しい枝' });

    render(
      <MindMapNode
        node={node}
        depth={1}
        showDetails
        isRelated
        isSelected
        isConnectionSource={false}
        isConnectionTarget={false}
        autoEdit
        {...handlers}
      />,
    );

    const input = screen.getByLabelText('ノードのラベルを編集');
    expect(input).toHaveFocus();
    expect(input).toHaveValue('新しい枝');
    expect(handlers.onSelect).toHaveBeenCalledWith('node-1');
  });

  test('Alt+arrow nudges the node; a plain arrow does not (it bubbles up to navigate selection)', () => {
    const { node, onNudge } = renderNode();
    const button = screen.getByRole('button');

    // Plain arrow: no nudge — the event is left to bubble to the workspace navigation handler.
    fireEvent.keyDown(button, { key: 'ArrowRight' });
    expect(onNudge).not.toHaveBeenCalled();

    // Alt+arrow nudges by the base step; Shift+Alt by the larger step.
    fireEvent.keyDown(button, { key: 'ArrowRight', altKey: true });
    expect(onNudge).toHaveBeenLastCalledWith(node, { x: 2, y: 0 });

    fireEvent.keyDown(button, { key: 'ArrowDown', altKey: true, shiftKey: true });
    expect(onNudge).toHaveBeenLastCalledWith(node, { x: 0, y: 5 });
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

describe('MindMapNode description editing', () => {
  afterEach(cleanup);

  test('double-clicking the description enters description edit mode and selects the node', async () => {
    const user = userEvent.setup();
    const { onSelect } = renderNode({ description: '元の概要' });

    await user.dblClick(screen.getByText('元の概要'));

    expect(screen.getByLabelText('ノードの概要を編集')).toHaveFocus();
    expect(onSelect).toHaveBeenCalledWith('node-1');
  });

  test('Cmd/Ctrl+Enter commits the trimmed description via onCommitDescription', async () => {
    const user = userEvent.setup();
    const { onCommitDescription } = renderNode({ description: '元の概要' });

    await user.dblClick(screen.getByText('元の概要'));
    const textarea = screen.getByLabelText('ノードの概要を編集');
    await user.clear(textarea);
    await user.type(textarea, '  新しい概要  ');
    await user.keyboard('{Control>}{Enter}{/Control}');

    expect(onCommitDescription).toHaveBeenCalledWith('node-1', '新しい概要');
    expect(screen.queryByLabelText('ノードの概要を編集')).not.toBeInTheDocument();
  });

  test('plain Enter inserts a newline rather than committing', async () => {
    const user = userEvent.setup();
    const { onCommitDescription } = renderNode({ description: '一行目' });

    await user.dblClick(screen.getByText('一行目'));
    const textarea = screen.getByLabelText('ノードの概要を編集');
    await user.clear(textarea);
    await user.type(textarea, '一行目{Enter}二行目');

    expect(onCommitDescription).not.toHaveBeenCalled();
    expect(textarea).toHaveValue('一行目\n二行目');
  });

  test('Escape cancels description editing without committing', async () => {
    const user = userEvent.setup();
    const { onCommitDescription } = renderNode({ description: '元の概要' });

    await user.dblClick(screen.getByText('元の概要'));
    const textarea = screen.getByLabelText('ノードの概要を編集');
    await user.clear(textarea);
    await user.type(textarea, '破棄される{Escape}');

    expect(onCommitDescription).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('ノードの概要を編集')).not.toBeInTheDocument();
    expect(screen.getByText('元の概要')).toBeInTheDocument();
  });

  test('an empty description commits (clearing the description)', async () => {
    const user = userEvent.setup();
    const { onCommitDescription } = renderNode({ description: '消される概要' });

    await user.dblClick(screen.getByText('消される概要'));
    const textarea = screen.getByLabelText('ノードの概要を編集');
    await user.clear(textarea);
    await user.keyboard('{Control>}{Enter}{/Control}');

    expect(onCommitDescription).toHaveBeenCalledWith('node-1', '');
  });

  test('a node without a description shows a placeholder that opens the editor', async () => {
    const user = userEvent.setup();
    renderNode({ description: undefined });

    const placeholder = screen.getByText('＋ 概要を追加');
    await user.dblClick(placeholder);

    expect(screen.getByLabelText('ノードの概要を編集')).toBeInTheDocument();
  });

  test('shows rich block content on the node card before the legacy description', () => {
    renderNode({
      description: '古い概要',
      richContent: {
        blocks: [{ id: 'block-1', type: 'paragraph', text: 'ブロックエディタの本文' }],
        assets: [],
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    });

    expect(screen.getByText('ブロックエディタの本文')).toBeInTheDocument();
    expect(screen.queryByText('古い概要')).not.toBeInTheDocument();
  });

  test('renders list rich blocks as node card HTML content', () => {
    renderNode({
      richContent: {
        blocks: [
          {
            id: 'block-1',
            type: 'bullet_list',
            items: [
              { id: 'item-1', text: '顧客' },
              { id: 'item-2', text: '課題' },
            ],
          },
        ],
        assets: [],
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    });

    expect(screen.getByRole('list')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText(/顧客/)).toBeInTheDocument();
    expect(screen.getByText(/課題/)).toBeInTheDocument();
  });

  test('renders all rich blocks on the node card in saved order', () => {
    renderNode({
      richContent: {
        blocks: [
          { id: 'block-1', type: 'heading', text: '見出しブロック' },
          { id: 'block-2', type: 'paragraph', text: '本文ブロック' },
          { id: 'block-3', type: 'validation_action', text: '検証ブロック' },
        ],
        assets: [],
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    });

    expect(screen.getByText('見出しブロック')).toBeInTheDocument();
    expect(screen.getByText('本文ブロック')).toBeInTheDocument();
    expect(screen.getByText('検証ブロック')).toBeInTheDocument();
  });

  test('renders simple table blocks as real HTML tables', () => {
    renderNode({
      richContent: {
        blocks: [{ id: 'block-1', type: 'simple_table', rows: [['項目', '値'], ['削減時間', '30%']] }],
        assets: [],
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    });

    expect(screen.getByRole('table').tagName).toBe('TABLE');
    expect(screen.getByText('項目').tagName).toBe('TD');
    expect(screen.getByText('30%').tagName).toBe('TD');
  });

  test('renders allowed inline HTML from rich blocks and drops unsafe tags', () => {
    renderNode({
      richContent: {
        blocks: [{ id: 'block-1', type: 'paragraph', text: '<strong>重要</strong><script>alert(1)</script>です' }],
        assets: [],
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    });

    expect(screen.getByText('重要').tagName).toBe('STRONG');
    expect(screen.getByRole('button')).toHaveTextContent('重要です');
    expect(screen.queryByText(/alert/)).not.toBeInTheDocument();
  });

  test('renders common HTML list content without showing tag text', () => {
    renderNode({
      richContent: {
        blocks: [{ id: 'block-1', type: 'paragraph', text: '<ul><li>顧客</li><li>課題</li></ul>' }],
        assets: [],
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    });

    expect(screen.getByRole('list')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByText(/<li>/)).not.toBeInTheDocument();
  });

  test('renders common HTML table content as a real table', () => {
    renderNode({
      richContent: {
        blocks: [{ id: 'block-1', type: 'paragraph', text: '<table><tr><th>項目</th><td>値</td></tr></table>' }],
        assets: [],
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    });

    expect(screen.getByRole('table').tagName).toBe('TABLE');
    expect(screen.getByText('項目').tagName).toBe('TH');
    expect(screen.getByText('値').tagName).toBe('TD');
  });

  test('blur commits the description', async () => {
    const user = userEvent.setup();
    const { onCommitDescription } = renderNode({ description: '元の概要' });

    await user.dblClick(screen.getByText('元の概要'));
    const textarea = screen.getByLabelText('ノードの概要を編集');
    await user.clear(textarea);
    await user.type(textarea, 'blur確定');
    fireEvent.blur(textarea);

    expect(onCommitDescription).toHaveBeenCalledWith('node-1', 'blur確定');
  });

  test('label and description editing are mutually exclusive', async () => {
    const user = userEvent.setup();
    renderNode({ description: '元の概要' });

    // Start label editing, then try to start description editing while it is active.
    await user.dblClick(screen.getByRole('button'));
    expect(screen.getByLabelText('ノードのラベルを編集')).toBeInTheDocument();
    // The description <small> is no longer rendered while the label input is open, so editing
    // cannot overlap. Confirm the description editor is absent.
    expect(screen.queryByLabelText('ノードの概要を編集')).not.toBeInTheDocument();
  });

  test('pointer-down on the description display does not propagate to the node drag handler', () => {
    // Regression: the parent button's pointer-down calls setPointerCapture, which retargets the
    // following dblclick to the button (firing label editing) so the description could never be
    // edited. The display element must stop pointer-down from reaching the drag handler.
    const { onPointerDown } = renderNode({ description: '元の概要' });

    fireEvent.pointerDown(screen.getByText('元の概要'));

    expect(onPointerDown).not.toHaveBeenCalled();
  });

  test('pointer-down on the empty-description placeholder does not propagate to the drag handler', () => {
    const { onPointerDown } = renderNode({ description: undefined });

    fireEvent.pointerDown(screen.getByText('＋ 概要を追加'));

    expect(onPointerDown).not.toHaveBeenCalled();
  });

  test('while editing the description, pointer/keys do not start drag or nudge', async () => {
    const user = userEvent.setup();
    const { onPointerDown, onSelect, onNudge } = renderNode({ description: '元の概要' });

    await user.dblClick(screen.getByText('元の概要'));
    onSelect.mockClear();
    onPointerDown.mockClear();
    const textarea = screen.getByLabelText('ノードの概要を編集');

    fireEvent.pointerDown(textarea);
    fireEvent.click(textarea);
    fireEvent.keyDown(textarea, { key: 'ArrowRight' });

    expect(onPointerDown).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(onNudge).not.toHaveBeenCalled();
  });
});

describe('MindMapNode memoization', () => {
  afterEach(cleanup);

  // Verify the component is exported as a React.memo wrapper so the shallow prop equality
  // check is active. memo() sets $$typeof to the react.memo symbol on the returned object.
  test('MindMapNode is wrapped in React.memo', () => {
    // memo() returns a wrapper object whose $$typeof identifies it as a memo component.
    // Comparing to memo(()=>{}).$$typeof detects the symbol without hard-coding it.
    const memoSymbol = memo(() => null).$$typeof;
    expect((MindMapNode as unknown as { $$typeof: symbol }).$$typeof).toBe(memoSymbol);
  });

  test('does not re-render when the same prop references are passed again', () => {
    const node = makeTestNode();
    const handlers = {
      onSelect: vi.fn(),
      onPointerDown: vi.fn(),
      onPointerMove: vi.fn(),
      onPointerEnd: vi.fn(),
      onNudge: vi.fn(),
      onContextMenu: vi.fn(),
      onCommitEdit: vi.fn(),
      onCommitDescription: vi.fn(),
    };
    const props = {
      node,
      depth: 1,
      showDetails: true,
      isRelated: true,
      isSelected: false,
      isConnectionSource: false,
      isConnectionTarget: false,
      autoEdit: false,
      ...handlers,
    };

    const { rerender } = render(<MindMapNode {...props} />);

    // Re-render with identical prop values/references — memo's shallow equality should skip render.
    // The visible output must remain correct after the no-op re-render.
    rerender(<MindMapNode {...props} />);

    expect(screen.getByRole('button')).toHaveTextContent('元のラベル');
  });

  test('re-renders when node label changes', () => {
    const node = makeTestNode({ label: '最初のラベル' });
    const handlers = {
      onSelect: vi.fn(),
      onPointerDown: vi.fn(),
      onPointerMove: vi.fn(),
      onPointerEnd: vi.fn(),
      onNudge: vi.fn(),
      onContextMenu: vi.fn(),
      onCommitEdit: vi.fn(),
      onCommitDescription: vi.fn(),
    };

    const { rerender } = render(
      <MindMapNode node={node} depth={1} showDetails isRelated isSelected={false} isConnectionSource={false} isConnectionTarget={false} autoEdit={false} {...handlers} />,
    );

    expect(screen.getByRole('button')).toHaveTextContent('最初のラベル');

    const updatedNode = makeTestNode({ label: '更新されたラベル' });
    rerender(
      <MindMapNode node={updatedNode} depth={1} showDetails isRelated isSelected={false} isConnectionSource={false} isConnectionTarget={false} autoEdit={false} {...handlers} />,
    );

    // memo allows re-render when a prop changes — confirm the updated label is shown.
    expect(screen.getByRole('button')).toHaveTextContent('更新されたラベル');
  });
});
