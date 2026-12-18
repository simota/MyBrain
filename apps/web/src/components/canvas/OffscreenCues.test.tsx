import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { OffscreenCues } from './CanvasViewOptions';
import type { TreeLayout } from '../../domain/treeLayout';

function layoutOf(boxes: Record<string, [number, number]>): TreeLayout {
  return {
    boxes: new Map(Object.entries(boxes).map(([id, [x, y]]) => [id, { x, y, width: 100, height: 40 } as never])),
    columns: [],
    bounds: { left: -1000, top: -1000, right: 1000, bottom: 1000 },
  };
}

describe('OffscreenCues', () => {
  const size = { width: 800, height: 600 };
  const viewport = { zoom: 1, panX: 0, panY: 0 };

  test('counts only cards wholly beyond each edge', () => {
    render(<OffscreenCues size={size} viewport={viewport} onReveal={vi.fn()} layout={layoutOf({
      inside: [300, 300], partly: [-50, 300], farLeft: [-400, 300], nearLeft: [-150, 100], right: [900, 200], below: [300, 700],
    })} />);
    expect(screen.getByRole('button', { name: /左に見えていないノードが2個/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /右に見えていないノードが1個/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /下に見えていないノードが1個/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /上に/ })).toBeNull();
  });

  test('brings the nearest hidden card on that side to the middle', () => {
    const onReveal = vi.fn();
    render(<OffscreenCues size={size} viewport={viewport} onReveal={onReveal} layout={layoutOf({ far: [-600, 280], near: [-200, 280] })} />);
    fireEvent.click(screen.getByRole('button', { name: /左に/ }));
    expect(onReveal).toHaveBeenCalledWith(-150, 300);
  });

  test('draws nothing when every card is in view', () => {
    const { container } = render(<OffscreenCues size={size} viewport={viewport} onReveal={vi.fn()} layout={layoutOf({ a: [10, 10] })} />);
    expect(container).toBeEmptyDOMElement();
  });
});
