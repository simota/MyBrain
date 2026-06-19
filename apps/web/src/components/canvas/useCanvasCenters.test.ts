import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GhostSuggestion, IdeaNode } from '../../domain/types';
import type { Viewport } from './MindMapCanvas.geometry';
import { useCanvasCenters } from './useCanvasCenters';

const IDENTITY: Viewport = { panX: 0, panY: 0, zoom: 1 };

function ideaNode(id: string): IdeaNode {
  return { id, label: id, type: 'idea', state: 'edited', createdBy: 'user', position: { left: '0%', top: '0%' } };
}

// A detached canvas element with one [data-node-id] child per id, mounted on document.body so the
// hook's querySelectorAll + getBoundingClientRect run against a real DOM.
function buildCanvas(ids: string[]) {
  const canvas = document.createElement('section');
  for (const id of ids) {
    const el = document.createElement('div');
    el.dataset.nodeId = id;
    canvas.appendChild(el);
  }
  document.body.appendChild(canvas);
  return canvas;
}

function domRect(x: number, y: number, width: number, height: number): DOMRect {
  return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height, toJSON: () => ({}) } as DOMRect;
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('useCanvasCenters', () => {
  it('does NOT re-measure the DOM on a pan/zoom-only change (perf-regression guard)', () => {
    // Locks in the optimization: panning/zooming re-applies the viewport analytically, so it must
    // never force an O(nodes) getBoundingClientRect reflow. If a refactor re-adds `viewport` to the
    // measure effect's deps, this test fails.
    const canvas = buildCanvas(['root', 'a', 'b']);
    const rectSpy = vi.spyOn(Element.prototype, 'getBoundingClientRect');

    const nodes = [ideaNode('root'), ideaNode('a'), ideaNode('b')];
    const visibleGhosts: GhostSuggestion[] = [];
    const baseProps = {
      canvasRef: { current: canvas },
      nodes,
      visibleGhosts,
      ghostsExpanded: false,
      selectedNodeId: 'root',
      dragState: null,
      viewport: IDENTITY,
      measureTick: 0,
    };

    const { rerender } = renderHook((props) => useCanvasCenters(props), { initialProps: baseProps });
    const afterInitial = rectSpy.mock.calls.length;
    expect(afterInitial).toBeGreaterThan(0); // measured once: 1 canvas + 3 nodes

    // Pan + zoom only — every other input keeps its reference, so the measure effect must NOT re-run.
    rerender({ ...baseProps, viewport: { panX: 120, panY: 90, zoom: 2 } });
    expect(rectSpy.mock.calls.length).toBe(afterInitial);

    // A geometry change (reflow tick) DOES re-measure — proving the effect still fires when it should.
    rerender({ ...baseProps, viewport: { panX: 120, panY: 90, zoom: 2 }, measureTick: 1 });
    expect(rectSpy.mock.calls.length).toBeGreaterThan(afterInitial);
  });

  it('stores centers in viewport-independent base space (strips the active viewport at measure time)', () => {
    const canvas = buildCanvas(['n']);
    const nodeEl = canvas.querySelector<HTMLElement>('[data-node-id]')!;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this === canvas) return domRect(0, 0, 1000, 800);
      if (this === nodeEl) return domRect(580, 470, 40, 20); // centre (600, 480)
      return domRect(0, 0, 0, 0);
    });

    // Stable references for every input — fresh arrays/refs per render would change the measure
    // effect's deps each pass and re-measure → setState → re-render → infinite loop (a test bug, not
    // a hook bug: in the app these come from state/useRef and stay referentially stable).
    const props = {
      canvasRef: { current: canvas },
      nodes: [ideaNode('n')],
      visibleGhosts: [] as GhostSuggestion[],
      ghostsExpanded: false,
      selectedNodeId: 'n',
      dragState: null,
      viewport: { panX: 100, panY: 80, zoom: 2 } as Viewport,
      measureTick: 0,
    };
    const { result } = renderHook(() => useCanvasCenters(props));

    // Screen viewBox centre = (60, 60); stripping viewport {pan 100/80, zoom 2} over a 1000×800 canvas
    // → base (25, 25), independent of the viewport.
    const base = result.current.baseCenters.get('n');
    expect(base?.x).toBeCloseTo(25);
    expect(base?.y).toBeCloseTo(25);
  });
});
