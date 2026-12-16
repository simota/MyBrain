import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { IdeaNode } from '../../domain/types';
import { MindMapCanvas } from './MindMapCanvas';

const salesNode: IdeaNode = {
  id: 'sales',
  label: '営業支援',
  type: 'idea',
  createdBy: 'user',
  position: { left: '20%', top: '10%' },
};

function renderCanvas(overrides: Partial<React.ComponentProps<typeof MindMapCanvas>> = {}) {
  const props: React.ComponentProps<typeof MindMapCanvas> = {
    nodes: [salesNode],
    connections: [],
    selectedNode: salesNode,
    displayFilter: 'all',
    showNodeDetails: true,
    canUndo: false,
    canRedo: false,
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onAutoLayout: vi.fn(),
    onSelectNode: vi.fn(),
    onMoveNode: vi.fn(() => true),
    onStartMove: vi.fn(() => true),
    onCommitMove: vi.fn(() => true),
    onAddConnection: vi.fn(),
    onRemoveConnection: vi.fn(),
    onAddChildNode: vi.fn(),
    onAddNode: vi.fn(),
    onDeleteNode: vi.fn(),
    onEditNode: vi.fn(),
    pendingEditNodeId: null,
    onConsumePendingEdit: vi.fn(),
    ...overrides,
  };

  render(<MindMapCanvas {...props} />);
  const canvas = screen.getByLabelText('思考キャンバス領域');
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

  return props;
}

describe('MindMapCanvas drag commit', () => {
  test('commits the pointer-up position even before the dragged node prop rerenders', () => {
    const onMoveNode = vi.fn(() => true);
    const onCommitMove = vi.fn(() => true);
    renderCanvas({ onMoveNode, onCommitMove });
    const node = screen.getByRole('button', { name: /営業支援/ });

    fireEvent.pointerDown(node, { button: 0, clientX: 200, clientY: 80, pointerId: 1 });
    fireEvent.pointerMove(node, { clientX: 320, clientY: 160, pointerId: 1 });
    fireEvent.pointerUp(node, { clientX: 320, clientY: 160, pointerId: 1 });

    expect(onMoveNode).toHaveBeenLastCalledWith('sales', { left: '32%', top: '20%' });
    expect(onCommitMove).toHaveBeenLastCalledWith('sales', { left: '32%', top: '20%' });
  });
});

describe('MindMapCanvas drag in an auto-arranged view', () => {
  const root: IdeaNode = { ...salesNode, id: 'root', label: 'テーマ', type: 'root', position: { left: '44%', top: '40%' } };
  const first: IdeaNode = { ...salesNode, id: 'first', label: '枝1', parentId: 'root' };
  const second: IdeaNode = { ...salesNode, id: 'second', label: '枝2', parentId: 'root' };

  function dragSecond(to: { clientX: number; clientY: number }) {
    const onMoveInTree = vi.fn(() => true);
    const props = renderCanvas({ nodes: [root, first, second], selectedNode: second, structure: 'logic', onMoveInTree });
    const node = screen.getByRole('button', { name: '枝2' });
    fireEvent.pointerDown(node, { button: 0, clientX: 150, clientY: 30, pointerId: 1 });
    fireEvent.pointerMove(node, { ...to, pointerId: 1 });
    const indicator = document.querySelector('.drop-indicator');
    fireEvent.pointerUp(node, { ...to, pointerId: 1 });
    return { onMoveInTree, onMoveNode: props.onMoveNode, indicator };
  }

  test('dropping a card on another makes it a child and leaves stored positions alone', () => {
    // 100% zoom, theme centred on (0, 0): 枝1 spans x 114–238 and y -51–-7.
    const { onMoveInTree, onMoveNode, indicator } = dragSecond({ clientX: 170, clientY: -29 });
    expect(indicator).toHaveClass('child');
    expect(onMoveInTree).toHaveBeenCalledWith('second', { parentId: 'first' });
    expect(onMoveNode).not.toHaveBeenCalled();
  });

  test('a click that trembles is not a drag', () => {
    expect(dragSecond({ clientX: 153, clientY: 31 }).onMoveInTree).not.toHaveBeenCalled();
  });

  test('a drop on empty space changes nothing', () => {
    expect(dragSecond({ clientX: 900, clientY: 700 }).onMoveInTree).not.toHaveBeenCalled();
  });
});

describe('MindMapCanvas single-key shortcuts', () => {
  test.each(['?', 'l', 'f', 'F'])('ignore "%s" while a form control such as a select has focus', (key) => {
    const childNode: IdeaNode = { ...salesNode, id: 'child', label: '子', parentId: 'sales', position: { left: '60%', top: '40%' } };
    renderCanvas({ nodes: [salesNode, childNode] });
    const select = document.createElement('select');
    select.append(new Option('Light', 'light'), new Option('Forest', 'forest'));
    document.body.appendChild(select);
    select.focus();

    // The key must reach the select (type-ahead) untouched: no shortcut runs, so nothing prevents it.
    const notPrevented = fireEvent.keyDown(select, { key, shiftKey: key === 'F' });
    select.remove();

    expect(notPrevented).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'キーボードショートカット一覧' })).not.toBeInTheDocument();
  });
});
