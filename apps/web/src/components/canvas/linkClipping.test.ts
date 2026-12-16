import { describe, expect, test } from 'vitest';
import { clipLink } from './linkClipping';

const numbers = (d: string) => d.match(/-?[\d.]+(?:e-?\d+)?/g)!.map(Number);
const bezier = (points: number[], t: number) => [0, 1].map((axis) => {
  const s = 1 - t;
  return s ** 3 * points[axis] + 3 * s * s * t * points[axis + 2] + 3 * s * t * t * points[axis + 4] + t ** 3 * points[axis + 6];
});
const lengthOf = (points: number[], until = 1) => {
  let [length, last] = [0, bezier(points, 0)];
  for (let step = 1; step <= 20_000; step += 1) {
    const next = bezier(points, (until * step) / 20_000);
    length += Math.hypot(next[0] - last[0], next[1] - last[1]);
    last = next;
  }
  return length;
};

describe('clipLink', () => {
  test('keeps a link that fits in the region as it is', () => {
    const clipped = clipLink({ x: 10, y: 20 }, { x: 200, y: 400 }, { left: 0, top: 0, right: 1000, bottom: 1000 })!;
    expect(numbers(clipped.d)).toEqual([10, 20, 105, 20, 105, 400, 200, 400]);
    expect(clipped.skipped).toBe(0);
  });

  test.each([
    ['downwards', { x: 300, y: -50_000 }, { x: 900, y: 60_000 }],
    ['upwards and to the left', { x: 900, y: 60_000 }, { x: 300, y: -50_000 }],
    ['straight down', { x: 500, y: -50_000 }, { x: 500, y: 60_000 }],
  ])('cuts a long link running %s to the part inside, on the same curve and dash phase', (_name, from, to) => {
    const region = { left: -2000, top: 0, right: 3000, bottom: 2000 };
    const clipped = clipLink(from, to, region)!;
    const part = numbers(clipped.d);
    const ends = [part[1], part[7]].sort((a, b) => a - b);
    expect(ends[0]).toBeCloseTo(0, 3);
    expect(ends[1]).toBeCloseTo(2000, 3);

    const middle = (from.x + to.x) / 2;
    const whole = [from.x, from.y, middle, from.y, middle, to.y, to.x, to.y];
    // Find each cut on the whole curve by its height, then compare the sideways position and the length.
    const tAt = (y: number) => {
      let [a, b] = [0, 1];
      for (let step = 0; step < 60; step += 1) {
        const t = (a + b) / 2;
        if ((bezier(whole, t)[1] < y) === (to.y > from.y)) a = t; else b = t;
      }
      return (a + b) / 2;
    };
    for (const t of [0, 0.3, 0.7, 1]) {
      const [x, y] = bezier(part, t);
      expect(bezier(whole, tAt(y))[0]).toBeCloseTo(x, 2);
    }
    expect(Math.abs(clipped.skipped - lengthOf(whole, tAt(part[1])))).toBeLessThan(0.5);
  });

  test('leaves out a link that never enters the region', () => {
    const region = { left: 0, top: 0, right: 100, bottom: 100 };
    expect(clipLink({ x: 200, y: 0 }, { x: 300, y: 50 }, region)).toBeNull();
    expect(clipLink({ x: -50, y: 90 }, { x: 60, y: 500 }, region)).toBeNull(); // Passes below the corner.
  });
});
