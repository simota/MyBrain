import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';
import type { IdeaNode } from '../../domain/types';
import { MindMapCanvas } from './MindMapCanvas';

const salesNode: IdeaNode = {
  id: 'sales',
  label: '営業支援',
  type: 'idea',
  state: 'edited',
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
