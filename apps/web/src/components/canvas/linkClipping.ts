import type { LinkPoint } from './MindMapCanvas.geometry';

export interface Region { left: number; top: number; right: number; bottom: number }
export interface ClippedLink {
  d: string;
  /** Length of the curve left out before `d`, so a dash pattern can go on as if it were drawn. */
  skipped: number;
}

/**
 * The stretch of a link (see `linkPath`) that lies in `region`, as a curve of its own; null when none does.
 * A dashed line is cut into its dashes over its whole length each time any part of it is drawn, so lines
 * running the height of a large map would otherwise cost more than all its cards.
 */
export function clipLink(from: LinkPoint, to: LinkPoint, region: Region): ClippedLink | null {
  // Both coordinates only ever move one way along the curve, so each one is inside for a single interval.
  const midX = (from.x + to.x) / 2;
  const xs: Curve = [from.x, midX, midX, to.x];
  const ys: Curve = [from.y, from.y, to.y, to.y];
  const across = insideInterval(xs, region.left, region.right);
  const down = insideInterval(ys, region.top, region.bottom);
  if (!across || !down) return null;
  const start = Math.max(across[0], down[0]);
  const end = Math.min(across[1], down[1]);
  if (start >= end) return null;
  const [x0, x1, x2, x3] = section(xs, start, end);
  const [y0, y1, y2, y3] = section(ys, start, end);
  return { d: `M ${x0} ${y0} C ${x1} ${y1}, ${x2} ${y2}, ${x3} ${y3}`, skipped: lengthUpTo(xs, ys, start) };
}

type Curve = [number, number, number, number];

function at([a, b, c, d]: Curve, t: number): number {
  const s = 1 - t;
  return s * s * s * a + 3 * s * s * t * b + 3 * s * t * t * c + t * t * t * d;
}

function slope([a, b, c, d]: Curve, t: number): number {
  const s = 1 - t;
  return 3 * (s * s * (b - a) + 2 * s * t * (c - b) + t * t * (d - c));
}

/** Where a monotonic curve is between `low` and `high`, as a range of t. */
function insideInterval(curve: Curve, low: number, high: number): [number, number] | null {
  const [first, , , last] = curve;
  if (Math.max(first, last) < low || Math.min(first, last) > high) return null;
  const rising = last >= first;
  const crossing = (value: number) => {
    let [a, b] = [0, 1];
    for (let step = 0; step < 40; step += 1) {
      const middle = (a + b) / 2;
      if ((at(curve, middle) < value) === rising) a = middle; else b = middle;
    }
    return (a + b) / 2;
  };
  const inside = (value: number) => value >= low && value <= high;
  return [inside(first) ? 0 : crossing(rising ? low : high), inside(last) ? 1 : crossing(rising ? high : low)];
}

/** Control points of the part of a curve between two values of t (de Casteljau, in polar form). */
function section([a, b, c, d]: Curve, start: number, end: number): Curve {
  const blossom = (u: number, v: number, w: number) => {
    const mix = (p: number, q: number, t: number) => p + (q - p) * t;
    const [p, q, r] = [mix(a, b, u), mix(b, c, u), mix(c, d, u)];
    return mix(mix(p, q, v), mix(q, r, v), w);
  };
  return [blossom(start, start, start), blossom(start, start, end), blossom(start, end, end), blossom(end, end, end)];
}

function lengthUpTo(xs: Curve, ys: Curve, end: number): number {
  if (end === 0) return 0;
  const STEPS = 128; // Simpson's rule; well under a pixel off on the longest line a map can have.
  let sum = 0;
  for (let step = 0; step <= STEPS; step += 1) {
    const t = (end * step) / STEPS;
    sum += Math.hypot(slope(xs, t), slope(ys, t)) * (step === 0 || step === STEPS ? 1 : step % 2 === 1 ? 4 : 2);
  }
  return (sum * end) / STEPS / 3;
}
