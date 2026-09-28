import { describe, expect, test } from 'vitest';
import { depthNodeVars, toneLinkStroke } from './depthStyle';

describe('depthNodeVars', () => {
  test('carries only the depth font scale, never a colour', () => {
    expect(depthNodeVars(0)).toEqual({ '--depth-font': '1' });
  });

  test('font shrinks as depth grows and stays floored', () => {
    expect(Number(depthNodeVars(4)['--depth-font'])).toBeLessThan(1);
    expect(Number(depthNodeVars(40)['--depth-font'])).toBe(0.9);
  });
});

describe('toneLinkStroke', () => {
  test('maps each tone to its theme connector colour', () => {
    expect(toneLinkStroke('danger')).toBe('var(--connector-depth-4)');
    expect(toneLinkStroke('green')).toBe('var(--connector-depth-1)');
  });

  test('leaves default-tone links on the neutral connector stroke', () => {
    expect(toneLinkStroke('default')).toBeUndefined();
  });
});
