import { describe, expect, test } from 'vitest';
import { depthAccentHex, depthLinkStroke, depthNodeVars, hexToRgba } from './depthStyle';

describe('depthAccentHex', () => {
  test('maps the first levels to the ramp head', () => {
    expect(depthAccentHex(0)).toBe('#2563EB');
    expect(depthAccentHex(1)).toBe('#0D9488');
  });

  test('cycles once depth exceeds the ramp length', () => {
    expect(depthAccentHex(6)).toBe(depthAccentHex(0));
    expect(depthAccentHex(7)).toBe(depthAccentHex(1));
  });
});

describe('hexToRgba', () => {
  test('converts 6-digit hex to rgba', () => {
    expect(hexToRgba('#2563EB', 0.5)).toBe('rgba(37, 99, 235, 0.5)');
  });

  test('returns the input unchanged when it is not 6-digit hex', () => {
    expect(hexToRgba('rgba(0,0,0,1)', 0.5)).toBe('rgba(0,0,0,1)');
  });
});

describe('depthNodeVars', () => {
  test('exposes the accent and a neutral font scale at depth 0', () => {
    const vars = depthNodeVars(0);

    expect(vars['--node-accent']).toBe('#2563EB');
    expect(vars['--node-accent-rail']).toBe('rgba(37, 99, 235, 0.72)');
    expect(vars['--node-accent-halo']).toBe('rgba(37, 99, 235, 0.18)');
    expect(vars['--depth-font']).toBe('1');
  });

  test('background tint fades and font shrinks as depth grows', () => {
    const shallow = depthNodeVars(0);
    const deep = depthNodeVars(4);

    const alpha = (tint: string) => Number(/rgba\([^)]*,\s*([0-9.]+)\)/.exec(tint)?.[1]);
    expect(alpha(deep['--node-tint'] as string)).toBeLessThan(alpha(shallow['--node-tint'] as string));
    expect(Number(deep['--depth-font'])).toBeLessThan(Number(shallow['--depth-font']));
  });
});

describe('depthLinkStroke', () => {
  test('references the theme-projected depth connector variable', () => {
    expect(depthLinkStroke(1)).toBe('var(--connector-depth-1)');
  });

  test('cycles connector variables with the depth ramp', () => {
    expect(depthLinkStroke(7)).toBe('var(--connector-depth-1)');
  });
});
