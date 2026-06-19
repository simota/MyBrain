import { describe, expect, it } from 'vitest';
import {
  clamp,
  snap,
  nodeDimensionsPx,
  centerOffset,
  positionToCanvasPoint,
  pointToPosition,
  linkPath,
  baseCenterToViewBox,
  viewBoxToBaseCenter,
  type Viewport,
  CANVAS_BOUNDS,
} from './MindMapCanvas.geometry';
import type { IdeaNode } from '../../domain/types';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const baseNode: IdeaNode = {
  id: 'n1',
  label: 'Test',
  type: 'idea',
  state: 'confirmed',
  position: { left: '50%', top: '50%' },
  createdBy: 'user',
};

const nodeWithSubitems: IdeaNode = { ...baseNode, subitems: ['a', 'b'] };

const CANVAS = { width: 1000, height: 800 };

// ---------------------------------------------------------------------------
// clamp
// ---------------------------------------------------------------------------

describe('clamp', () => {
  it('returns value when inside range', () => {
    expect(clamp(5, 0, 10)).toBe(5);
  });
  it('clamps to min', () => {
    expect(clamp(-1, 0, 10)).toBe(0);
  });
  it('clamps to max', () => {
    expect(clamp(11, 0, 10)).toBe(10);
  });
  it('returns min when min === max', () => {
    expect(clamp(7, 3, 3)).toBe(3);
  });
  it('returns exact boundary values unchanged', () => {
    expect(clamp(0, 0, 10)).toBe(0);
    expect(clamp(10, 0, 10)).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// snap
// ---------------------------------------------------------------------------

describe('snap', () => {
  it('rounds to nearest integer', () => {
    expect(snap(3.2)).toBe(3);
    expect(snap(3.7)).toBe(4);
  });
  it('rounds 0.5 up', () => {
    expect(snap(2.5)).toBe(3);
  });
  it('passes integers unchanged', () => {
    expect(snap(5)).toBe(5);
  });
  it('handles negative values', () => {
    expect(snap(-3.4)).toBe(-3);
    expect(snap(-3.6)).toBe(-4);
  });
});

// ---------------------------------------------------------------------------
// nodeDimensionsPx
// ---------------------------------------------------------------------------

describe('nodeDimensionsPx', () => {
  it('returns focused dimensions when selected', () => {
    const dim = nodeDimensionsPx(baseNode, true);
    expect(dim.width).toBe(208);
    expect(dim.height).toBe(68);
  });
  it('returns normal dimensions for an unselected node without subitems', () => {
    const dim = nodeDimensionsPx(baseNode, false);
    expect(dim.width).toBe(148);
    expect(dim.height).toBe(56);
  });
  it('returns child width with normal height for a node with subitems', () => {
    const dim = nodeDimensionsPx(nodeWithSubitems, false);
    expect(dim.width).toBe(164);
    expect(dim.height).toBe(56);
  });
  it('selected takes priority over subitems', () => {
    const dim = nodeDimensionsPx(nodeWithSubitems, true);
    expect(dim.width).toBe(208);
    expect(dim.height).toBe(68);
  });
});

// ---------------------------------------------------------------------------
// centerOffset
// ---------------------------------------------------------------------------

describe('centerOffset', () => {
  it('returns half the node size as a % of canvas for a normal node', () => {
    const off = centerOffset(baseNode, false, CANVAS);
    // normal: 148×56; canvas: 1000×800
    expect(off.x).toBeCloseTo((148 / 2 / 1000) * 100);
    expect(off.y).toBeCloseTo((56 / 2 / 800) * 100);
  });
  it('uses focused dimensions when selected', () => {
    const off = centerOffset(baseNode, true, CANVAS);
    expect(off.x).toBeCloseTo((208 / 2 / 1000) * 100);
    expect(off.y).toBeCloseTo((68 / 2 / 800) * 100);
  });
});

// ---------------------------------------------------------------------------
// positionToCanvasPoint
// ---------------------------------------------------------------------------

describe('positionToCanvasPoint', () => {
  const offset = { x: 10, y: 5 };

  it('reads left/top anchor directly', () => {
    const pt = positionToCanvasPoint({ left: '30%', top: '40%' }, offset);
    expect(pt).toEqual({ x: 30, y: 40 });
  });
  it('converts right anchor to x', () => {
    const pt = positionToCanvasPoint({ right: '20%', top: '40%' }, offset);
    // x = 100 - 20 - 10*2 = 60
    expect(pt.x).toBeCloseTo(60);
    expect(pt.y).toBe(40);
  });
  it('converts bottom anchor to y', () => {
    const pt = positionToCanvasPoint({ left: '30%', bottom: '10%' }, offset);
    // y = 100 - 10 - 5*2 = 80
    expect(pt.y).toBeCloseTo(80);
    expect(pt.x).toBe(30);
  });
  it('falls back to 50 when no positional key is provided', () => {
    const pt = positionToCanvasPoint({}, offset);
    expect(pt).toEqual({ x: 50, y: 50 });
  });
});

// ---------------------------------------------------------------------------
// pointToPosition (and round-trip with positionToCanvasPoint)
// ---------------------------------------------------------------------------

describe('pointToPosition', () => {
  it('serialises point to left/top % strings', () => {
    const pos = pointToPosition({ x: 42, y: 17 });
    expect(pos.left).toBe('42%');
    expect(pos.top).toBe('17%');
  });
  it('snaps fractional values', () => {
    const pos = pointToPosition({ x: 12.7, y: 33.2 });
    expect(pos.left).toBe('13%');
    expect(pos.top).toBe('33%');
  });
  it('clamps x to CANVAS_BOUNDS', () => {
    expect(pointToPosition({ x: CANVAS_BOUNDS.minX - 10, y: 50 }).left).toBe(`${CANVAS_BOUNDS.minX}%`);
    expect(pointToPosition({ x: CANVAS_BOUNDS.maxX + 10, y: 50 }).left).toBe(`${CANVAS_BOUNDS.maxX}%`);
  });
  it('clamps y to CANVAS_BOUNDS', () => {
    expect(pointToPosition({ x: 50, y: CANVAS_BOUNDS.minY - 10 }).top).toBe(`${CANVAS_BOUNDS.minY}%`);
    expect(pointToPosition({ x: 50, y: CANVAS_BOUNDS.maxY + 10 }).top).toBe(`${CANVAS_BOUNDS.maxY}%`);
  });
  it('round-trips through positionToCanvasPoint for a left/top position', () => {
    const original = { x: 35, y: 60 };
    const pos = pointToPosition(original);
    const recovered = positionToCanvasPoint(pos, { x: 0, y: 0 });
    expect(recovered.x).toBeCloseTo(original.x);
    expect(recovered.y).toBeCloseTo(original.y);
  });
});

// ---------------------------------------------------------------------------
// linkPath
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// viewBoxToBaseCenter / baseCenterToViewBox (viewport ↔ link-center decoupling)
// ---------------------------------------------------------------------------

describe('viewBoxToBaseCenter / baseCenterToViewBox', () => {
  const SIZE = { width: 1000, height: 800 };

  it('is the identity at the identity viewport', () => {
    const identity: Viewport = { panX: 0, panY: 0, zoom: 1 };
    const measured = { x: 42, y: 17 };
    expect(viewBoxToBaseCenter(measured, identity, SIZE)).toEqual(measured);
    expect(baseCenterToViewBox(measured, identity, SIZE)).toEqual(measured);
  });

  it('reprojects a base center under zoom≠1 the same way the viewport transform moves the card', () => {
    // A card whose identity-space center is (30,40): at 2× zoom (pan 0) it sits at (60,80) viewBox.
    const zoomed: Viewport = { panX: 0, panY: 0, zoom: 2 };
    const base = { x: 30, y: 40 };
    const screen = baseCenterToViewBox(base, zoomed, SIZE);
    expect(screen.x).toBeCloseTo(60);
    expect(screen.y).toBeCloseTo(80);
  });

  it('reprojects a base center under pan≠0 by the pan-as-%-of-canvas offset', () => {
    // pan 100px on a 1000px-wide canvas = +10 viewBox x; 80px on 800px = +10 viewBox y.
    const panned: Viewport = { panX: 100, panY: 80, zoom: 1 };
    const base = { x: 30, y: 40 };
    const screen = baseCenterToViewBox(base, panned, SIZE);
    expect(screen.x).toBeCloseTo(40);
    expect(screen.y).toBeCloseTo(50);
  });

  it('round-trips measured → base → measured under combined pan+zoom (links stay aligned)', () => {
    const viewport: Viewport = { panX: 137, panY: -64, zoom: 1.75 };
    const measured = { x: 22.5, y: 71.25 };
    const base = viewBoxToBaseCenter(measured, viewport, SIZE);
    const reprojected = baseCenterToViewBox(base, viewport, SIZE);
    expect(reprojected.x).toBeCloseTo(measured.x);
    expect(reprojected.y).toBeCloseTo(measured.y);
  });

  it('a base measured under one viewport reprojects correctly to a different viewport', () => {
    // Measure a card at viewport A, then the user pans/zooms to B. The reprojected screen center
    // must match what a fresh DOM measurement at B would have reported.
    const a: Viewport = { panX: 50, panY: 20, zoom: 1.2 };
    const b: Viewport = { panX: -90, panY: 140, zoom: 0.6 };
    // The card's identity-space center is fixed; pick it and synthesise both screen measurements.
    const trueBase = { x: 33, y: 66 };
    const measuredAtA = baseCenterToViewBox(trueBase, a, SIZE);
    const recoveredBase = viewBoxToBaseCenter(measuredAtA, a, SIZE);
    const reprojectedToB = baseCenterToViewBox(recoveredBase, b, SIZE);
    const freshMeasureAtB = baseCenterToViewBox(trueBase, b, SIZE);
    expect(reprojectedToB.x).toBeCloseTo(freshMeasureAtB.x);
    expect(reprojectedToB.y).toBeCloseTo(freshMeasureAtB.y);
  });
});

describe('linkPath', () => {
  it('produces a cubic bezier string with shared midX', () => {
    const path = linkPath({ x: 0, y: 0 }, { x: 100, y: 50 });
    expect(path).toBe('M 0 0 C 50 0, 50 50, 100 50');
  });
  it('handles same-y endpoints (horizontal link)', () => {
    const path = linkPath({ x: 10, y: 20 }, { x: 90, y: 20 });
    expect(path).toBe('M 10 20 C 50 20, 50 20, 90 20');
  });
  it('handles same-x endpoints (vertical link)', () => {
    const path = linkPath({ x: 50, y: 0 }, { x: 50, y: 100 });
    expect(path).toBe('M 50 0 C 50 0, 50 100, 50 100');
  });
});
