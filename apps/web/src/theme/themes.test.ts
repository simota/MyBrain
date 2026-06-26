import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import tokens from '../../design_tokens.json';
import { colorVarsForTheme, DEFAULT_THEME, isThemeId, THEMES } from './themes';

const appCss = readFileSync(resolve(process.cwd(), 'src/App.css'), 'utf8');

describe('isThemeId', () => {
  it('accepts known theme ids and rejects everything else', () => {
    expect(isThemeId('dark')).toBe(true);
    expect(isThemeId('default')).toBe(true);
    expect(isThemeId('paper')).toBe(true);
    expect(isThemeId('postit')).toBe(true);
    expect(isThemeId('whiteboard')).toBe(true);
    expect(isThemeId('blackboard')).toBe(true);
    expect(isThemeId('ascii')).toBe(true);
    expect(isThemeId('eink')).toBe(true);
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
    expect(vars['--connector-stroke']).toBe(tokens.colors.connector.stroke);
    expect(vars['--connector-depth-0']).toBe(tokens.colors.connector.depthStrokes[0]);
  });

  it('projects a named palette from tokens.themes', () => {
    const vars = colorVarsForTheme('dark');
    expect(vars['--color-bg']).toBe(tokens.themes.dark.background);
    expect(vars['--color-text']).toBe(tokens.themes.dark.textPrimary);
    expect(vars['--connector-active-stroke']).toBe(tokens.themes.dark.connector.activeStroke);
    expect(vars['--connector-depth-5']).toBe(tokens.themes.dark.connector.depthStrokes[5]);
  });

  it('registers the board and paper themes with their palette tokens', () => {
    expect(THEMES).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'paper', label: 'ペーパー' }),
        expect.objectContaining({ id: 'postit', label: 'Post-it' }),
        expect.objectContaining({ id: 'whiteboard', label: 'ホワイトボード' }),
        expect.objectContaining({ id: 'blackboard', label: '黒板' }),
        expect.objectContaining({ id: 'ascii', label: 'ASCII' }),
        expect.objectContaining({ id: 'eink', label: 'E-ink' }),
      ]),
    );
    expect(colorVarsForTheme('paper')['--color-bg']).toBe(tokens.themes.paper.background);
    expect(colorVarsForTheme('postit')['--color-primary']).toBe(tokens.themes.postit.primary);
    expect(colorVarsForTheme('whiteboard')['--color-primary']).toBe(tokens.themes.whiteboard.primary);
    expect(colorVarsForTheme('blackboard')['--color-text']).toBe(tokens.themes.blackboard.textPrimary);
    expect(colorVarsForTheme('ascii')['--color-bg']).toBe(tokens.themes.ascii.background);
    expect(colorVarsForTheme('eink')['--color-primary']).toBe(tokens.themes.eink.primary);
  });

  it('projects theme-specific font families', () => {
    expect(colorVarsForTheme('default')['--font-family']).toBe(tokens.typography.fontFamily);
    expect(colorVarsForTheme('paper')['--font-family']).toContain('Yu Mincho');
    expect(colorVarsForTheme('postit')['--font-family']).toContain('Hiragino Maru Gothic ProN');
    expect(colorVarsForTheme('whiteboard')['--font-family']).toContain('Hiragino Maru Gothic ProN');
    expect(colorVarsForTheme('blackboard')['--font-family']).toContain('Chalkboard SE');
    expect(colorVarsForTheme('ascii')['--font-family']).toContain('monospace');
    expect(colorVarsForTheme('eink')['--font-family']).toContain('Avenir Next');
  });

  it('falls back to the default palette for an unknown theme', () => {
    // @ts-expect-error — intentionally passing an invalid id to exercise the fallback.
    expect(colorVarsForTheme('nope')['--color-bg']).toBe(tokens.colors.background);
    // @ts-expect-error — intentionally passing an invalid id to exercise the fallback.
    expect(colorVarsForTheme('nope')['--font-family']).toBe(tokens.typography.fontFamily);
  });

  it('every registered theme produces a complete, non-empty var set', () => {
    const defaultKeys = Object.keys(colorVarsForTheme(DEFAULT_THEME));
    for (const { id } of THEMES) {
      const vars = colorVarsForTheme(id);
      expect(Object.keys(vars)).toEqual(defaultKeys);
      expect(Object.values(vars).every((value) => typeof value === 'string' && value.length > 0)).toBe(true);
    }
  });

  it('projects a full connector token set for every theme', () => {
    const connectorKeys = [
      '--connector-stroke',
      '--connector-active-stroke',
      '--connector-custom-stroke',
      '--connector-custom-active-stroke',
      '--connector-stroke-width',
      '--connector-active-stroke-width',
      '--connector-custom-stroke-width',
      '--connector-custom-active-stroke-width',
      '--connector-custom-dasharray',
      '--connector-shadow',
      '--connector-depth-0',
      '--connector-depth-1',
      '--connector-depth-2',
      '--connector-depth-3',
      '--connector-depth-4',
      '--connector-depth-5',
    ] as const;

    for (const { id } of THEMES) {
      const vars = colorVarsForTheme(id);
      for (const key of connectorKeys) {
        expect(vars[key]).toEqual(expect.any(String));
        expect(vars[key]).not.toBe('');
      }
    }
  });
});

describe('theme-aware node surfaces', () => {
  it('drives map connector rendering from connector variables', () => {
    expect(appCss).toMatch(/\.map-link\s*\{[^}]*stroke: var\(--connector-stroke\);/);
    expect(appCss).toMatch(/\.map-link\s*\{[^}]*stroke-width: var\(--connector-stroke-width\);/);
    expect(appCss).toMatch(/\.map-link\.active\s*\{[^}]*stroke: var\(--connector-active-stroke\);/);
    expect(appCss).toMatch(/\.map-link\.custom-link\s*\{[^}]*stroke: var\(--connector-custom-stroke\);/);
    expect(appCss).toMatch(/\.map-link\.custom-link\s*\{[^}]*stroke-dasharray: var\(--connector-custom-dasharray\);/);
    expect(appCss).toMatch(/\.map-link\.custom-link\.active\s*\{[^}]*stroke: var\(--connector-custom-active-stroke\);/);
  });

  it('defines node surface variables for the material themes', () => {
    for (const id of ['paper', 'postit', 'whiteboard', 'blackboard', 'ascii', 'eink']) {
      expect(appCss).toMatch(new RegExp(`\\[data-theme="${id}"\\]\\s*\\{[^}]*--node-card-sheen:`));
      expect(appCss).toMatch(new RegExp(`\\[data-theme="${id}"\\]\\s*\\{[^}]*--node-card-texture:`));
      expect(appCss).toMatch(new RegExp(`\\[data-theme="${id}"\\]\\s*\\{[^}]*--node-root-sheen:`));
      expect(appCss).toMatch(new RegExp(`\\[data-theme="${id}"\\]\\s*\\{[^}]*--node-material-shadow:`));
    }
  });

  it('keeps node depth tint active in blackboard by avoiding a hard map-node background override', () => {
    expect(appCss).not.toMatch(/\[data-theme="blackboard"\]\s+\.map-node[\s,{]/);
  });

  it('adds post-it note shaping to map nodes without replacing their composed background', () => {
    expect(appCss).toMatch(/\[data-theme="postit"\]\s+\.map-node\s*\{[^}]*border-radius: var\(--radius-xs\);/);
    expect(appCss).not.toMatch(/\[data-theme="postit"\]\s+\.map-node\s*\{[^}]*background:/);
  });
});
