import { describe, expect, it } from 'vitest';
import tokens from '../../design_tokens.json';
import { colorVarsForTheme, DEFAULT_THEME, isThemeId, THEMES } from './themes';

describe('isThemeId', () => {
  it('accepts known theme ids and rejects everything else', () => {
    expect(isThemeId('dark')).toBe(true);
    expect(isThemeId('default')).toBe(true);
    expect(isThemeId('neon')).toBe(false);
    expect(isThemeId(null)).toBe(false);
    expect(isThemeId(undefined)).toBe(false);
  });
});

describe('colorVarsForTheme', () => {
  it('projects the default palette from tokens.colors', () => {
    const vars = colorVarsForTheme('default');
    expect(vars['--color-bg']).toBe(tokens.colors.background);
    expect(vars['--color-primary']).toBe(tokens.colors.primary);
  });

  it('projects a named palette from tokens.themes', () => {
    const vars = colorVarsForTheme('dark');
    expect(vars['--color-bg']).toBe(tokens.themes.dark.background);
    expect(vars['--color-text']).toBe(tokens.themes.dark.textPrimary);
  });

  it('falls back to the default palette for an unknown theme', () => {
    // @ts-expect-error — intentionally passing an invalid id to exercise the fallback.
    expect(colorVarsForTheme('nope')['--color-bg']).toBe(tokens.colors.background);
  });

  it('every registered theme produces a complete, non-empty var set', () => {
    const defaultKeys = Object.keys(colorVarsForTheme(DEFAULT_THEME));
    for (const { id } of THEMES) {
      const vars = colorVarsForTheme(id);
      expect(Object.keys(vars)).toEqual(defaultKeys);
      expect(Object.values(vars).every((value) => typeof value === 'string' && value.length > 0)).toBe(true);
    }
  });
});
