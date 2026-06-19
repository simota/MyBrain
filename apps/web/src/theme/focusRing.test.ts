import { describe, expect, it } from 'vitest';
import tokens from '../../design_tokens.json';
import { colorVarsForTheme, THEMES } from './themes';

// WCAG 2.2 SC 1.4.11 requires focus indicators to reach ≥ 3:1 contrast against the adjacent
// background. The opaque focusRingColor values in design_tokens.json replace the previous
// rgba(37,99,235,0.28) ring, which composited to ~1.2:1 on white — well under the threshold.
// These tests assert the token exists and is projected into the --color-focus-ring CSS var.

describe('focusRingColor token', () => {
  it('exists on the default palette', () => {
    expect(typeof tokens.colors.focusRingColor).toBe('string');
    expect(tokens.colors.focusRingColor.length).toBeGreaterThan(0);
  });

  it('is an opaque hex colour (not rgba) on the default palette', () => {
    // Opaque hex guarantees compositing cannot dilute it below the 3:1 threshold.
    expect(tokens.colors.focusRingColor).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });

  it('is an opaque hex colour on the dark palette', () => {
    expect(tokens.themes.dark.focusRingColor).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });

  it('is an opaque hex colour on the ocean palette', () => {
    expect(tokens.themes.ocean.focusRingColor).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });

  it('is an opaque hex colour on the forest palette', () => {
    expect(tokens.themes.forest.focusRingColor).toMatch(/^#[0-9A-Fa-f]{6}$/);
  });
});

describe('--color-focus-ring CSS var', () => {
  it('is projected from the default palette', () => {
    const vars = colorVarsForTheme('default');
    expect(vars['--color-focus-ring']).toBe(tokens.colors.focusRingColor);
  });

  it('is projected from the dark palette', () => {
    const vars = colorVarsForTheme('dark');
    expect(vars['--color-focus-ring']).toBe(tokens.themes.dark.focusRingColor);
  });

  it('differs between default and dark themes (confirming theme-switching works)', () => {
    const defaultVar = colorVarsForTheme('default')['--color-focus-ring'];
    const darkVar = colorVarsForTheme('dark')['--color-focus-ring'];
    expect(defaultVar).not.toBe(darkVar);
  });

  it('every registered theme projects a non-empty --color-focus-ring', () => {
    for (const { id } of THEMES) {
      const vars = colorVarsForTheme(id);
      expect(typeof vars['--color-focus-ring']).toBe('string');
      expect((vars['--color-focus-ring'] as string).length).toBeGreaterThan(0);
    }
  });
});
