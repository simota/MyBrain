import { describe, expect, it } from 'vitest';
import { canvasPointToPercent, zoomToward, type Viewport } from './MindMapCanvas';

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
