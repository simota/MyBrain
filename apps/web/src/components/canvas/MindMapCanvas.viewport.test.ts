import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IdeaNode } from '../../domain/types';
import { canvasPointToPercent, zoomToward, type Viewport } from './MindMapCanvas';
import { FIT_PADDING_PX, centerOffset } from './MindMapCanvas.geometry';
import { useCanvasViewport } from './useCanvasViewport';

const SIZE = { width: 1000, height: 800 };

describe('canvasPointToPercent', () => {
  it('maps local pixels to canvas % with the identity viewport', () => {
    const identity: Viewport = { panX: 0, panY: 0, zoom: 1 };
    expect(canvasPointToPercent(500, 400, SIZE, identity)).toEqual({ x: 50, y: 50 });
    expect(canvasPointToPercent(0, 0, SIZE, identity)).toEqual({ x: 0, y: 0 });
  });

  it('inverts pan and zoom so the logical % is transform-independent', () => {
    // At 2× zoom the canvas centre pixel maps to 25% of the logical coordinate space.
    const zoomed: Viewport = { panX: 0, panY: 0, zoom: 2 };
    expect(canvasPointToPercent(500, 400, SIZE, zoomed)).toEqual({ x: 25, y: 25 });

    const panned: Viewport = { panX: 100, panY: 80, zoom: 1 };
    expect(canvasPointToPercent(100, 80, SIZE, panned)).toEqual({ x: 0, y: 0 });
  });
});

describe('zoomToward', () => {
  it('keeps the point under the cursor visually fixed', () => {
    const before: Viewport = { panX: 30, panY: 10, zoom: 1 };
    const cursorX = 400;
    const cursorY = 300;
    const logicalBefore = canvasPointToPercent(cursorX, cursorY, SIZE, before);

    const after = zoomToward(before, 1.5, cursorX, cursorY);
    const logicalAfter = canvasPointToPercent(cursorX, cursorY, SIZE, after);

    expect(after.zoom).toBeCloseTo(1.5);
    expect(logicalAfter.x).toBeCloseTo(logicalBefore.x);
    expect(logicalAfter.y).toBeCloseTo(logicalBefore.y);
  });

  it('clamps zoom to the allowed range', () => {
    const zoomedIn = zoomToward({ panX: 0, panY: 0, zoom: 2 }, 10, 0, 0);
    expect(zoomedIn.zoom).toBe(2.5);

    const zoomedOut = zoomToward({ panX: 0, panY: 0, zoom: 1 }, 0.01, 0, 0);
    expect(zoomedOut.zoom).toBe(0.25);
  });
});

describe('animated zoom', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function setup() {
    vi.useFakeTimers();
    const canvas = document.createElement('div');
    canvas.getBoundingClientRect = () => new DOMRect(10, 20, SIZE.width, SIZE.height);
    const canvasRef = { current: canvas };
    const { result } = renderHook(() =>
      useCanvasViewport({ canvasRef, nodes: [], selectedNodeId: '', showDetails: false }),
    );
    return { result, canvas };
  }

  it('keeps the center fixed and accumulates button presses during a glide', () => {
    const { result } = setup();
    act(() => result.current.handleZoomButton(1.2));
    act(() => vi.advanceTimersByTime(80));
    const midway = result.current.viewport;
    expect(midway.zoom).toBeGreaterThan(1);
    expect(midway.zoom).toBeLessThan(1.2);
    expect(500 * midway.zoom + midway.panX).toBeCloseTo(500);
    act(() => result.current.handleZoomButton(1.2));
    act(() => vi.advanceTimersByTime(250));
    expect(result.current.viewport.zoom).toBeCloseTo(1.44);
  });

  it('anchors wheel zoom to the pointer and yields immediately to a pan', () => {
    const { canvas, result } = setup();
    act(() => { canvas.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, clientX: 210, clientY: 120, deltaY: -150 })); });
    act(() => vi.advanceTimersByTime(32));
    const midway = result.current.viewport;
    expect(midway.zoom).toBeGreaterThan(1);
    expect(200 * midway.zoom + midway.panX).toBeCloseTo(200);
    expect(100 * midway.zoom + midway.panY).toBeCloseTo(100);
    act(() => { canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: 48 })); });
    act(() => vi.advanceTimersByTime(200));
    expect(result.current.viewport).toEqual({ ...midway, panY: midway.panY - 48 });
  });

  it('skips intermediate frames when motion is reduced', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { result } = setup();
    act(() => result.current.handleZoomButton(1.2));
    expect(result.current.viewport.zoom).toBe(1.2);
  });
});

describe('fitView', () => {
  function card(id: string, left: number, top: number): IdeaNode {
    return { id, label: id, type: 'idea', createdBy: 'user', position: { left: `${left}%`, top: `${top}%` } };
  }

  function fit(nodes: IdeaNode[]): Viewport {
    const canvas = document.createElement('div');
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, SIZE.width, SIZE.height);
    const { result } = renderHook(() =>
      useCanvasViewport({ canvasRef: { current: canvas }, nodes, selectedNodeId: '', showDetails: false }),
    );
    act(() => result.current.fitView());
    return result.current.viewport;
  }

  it('frames a lone card at its designed size instead of magnifying it', () => {
    expect(fit([card('root', 45, 45)]).zoom).toBe(1);
  });

  it('keeps every card edge inside the canvas, padding included', () => {
    const nodes = [card('a', -60, -40), card('b', 140, 120)];
    const viewport = fit(nodes);

    expect(viewport.zoom).toBeLessThan(1);
    for (const node of nodes) {
      const offset = centerOffset(node, false, SIZE, { showDetails: false });
      const left = viewport.panX + (Number.parseFloat(String(node.position.left)) / 100) * SIZE.width * viewport.zoom;
      const top = viewport.panY + (Number.parseFloat(String(node.position.top)) / 100) * SIZE.height * viewport.zoom;
      const right = left + ((offset.x * 2) / 100) * SIZE.width * viewport.zoom;
      const bottom = top + ((offset.y * 2) / 100) * SIZE.height * viewport.zoom;
      expect(left).toBeGreaterThanOrEqual(FIT_PADDING_PX - 0.001);
      expect(top).toBeGreaterThanOrEqual(FIT_PADDING_PX - 0.001);
      expect(right).toBeLessThanOrEqual(SIZE.width - FIT_PADDING_PX + 0.001);
      expect(bottom).toBeLessThanOrEqual(SIZE.height - FIT_PADDING_PX + 0.001);
    }
  });
});
