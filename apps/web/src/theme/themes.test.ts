import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import tokens from '../../design_tokens.json';
import { cssVars } from './cssVars';
import { colorVarsForTheme, DEFAULT_THEME, isThemeId, readableTextColor, SEMANTIC_DISPLAY_TOKEN_KEYS, THEMES } from './themes';

const appCss = readFileSync(resolve(process.cwd(), 'src/App.css'), 'utf8');
const structureCss = readFileSync(resolve(process.cwd(), 'src/structure.css'), 'utf8');
const allCss = `${appCss}\n${structureCss}`;

function luminance(hex: string): number {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!match) throw new Error(`Expected 6-digit hex color, received ${hex}`);
  const value = Number.parseInt(match[1], 16);
  const [red, green, blue] = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = luminance(foreground);
  const backgroundLuminance = luminance(background);
  const lighter = Math.max(foregroundLuminance, backgroundLuminance);
  const darker = Math.min(foregroundLuminance, backgroundLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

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
        expect.objectContaining({ id: 'hacker', label: 'Hacker' }),
        expect.objectContaining({ id: 'sticky', label: '付箋ボード' }),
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
    expect(colorVarsForTheme('hacker')['--font-family']).toContain('monospace');
    expect(colorVarsForTheme('sticky')['--font-family']).toContain('Hiragino Maru Gothic ProN');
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

  it('projects a full semantic display token set for every theme', () => {
    for (const { id } of THEMES) {
      const vars = colorVarsForTheme(id);
      for (const key of SEMANTIC_DISPLAY_TOKEN_KEYS) {
        expect(vars[key]).toEqual(expect.any(String));
        expect(vars[key]).not.toBe('');
      }
    }
  });

  it('keeps high-priority text tokens tied to readable palette roles', () => {
    for (const { id } of THEMES) {
      const vars = colorVarsForTheme(id);
      expect(vars['--node-title-text']).toBe(vars['--color-text']);
      expect(vars['--markdown-text']).toBe(vars['--color-text']);
      expect(vars['--panel-text']).toBe(vars['--color-text']);
      expect(vars['--node-supporting-text']).toBe(vars['--color-text-secondary']);
      expect(vars['--panel-muted-text']).toBe(vars['--color-text-secondary']);
    }
  });

  it('keeps primary semantic text pairs above the WCAG AA readability floor', () => {
    for (const { id } of THEMES) {
      const vars = colorVarsForTheme(id);
      expect(contrastRatio(vars['--node-title-text'], vars['--node-surface'])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(vars['--node-supporting-text'], vars['--node-surface'])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(vars['--markdown-text'], vars['--panel-surface'])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(vars['--panel-text'], vars['--panel-surface'])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(vars['--panel-muted-text'], vars['--panel-surface'])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('projects muted and status text colours that stay readable on both surface and background', () => {
    for (const { id } of THEMES) {
      const vars = colorVarsForTheme(id);
      for (const key of ['--color-text-muted', '--color-danger-text', '--color-success-text', '--color-warning-text'] as const) {
        expect(contrastRatio(vars[key], vars['--color-surface']), `${id} ${key} on surface`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(vars[key], vars['--color-bg']), `${id} ${key} on background`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('keeps palette colours unchanged when they already meet the contrast floor', () => {
    expect(readableTextColor('#334155', ['#ffffff'], '#0f172a')).toBe('#334155');
    // A light grey on white is pulled toward the primary text colour just far enough to pass.
    const adjusted = readableTextColor('#94a3b8', ['#ffffff'], '#0f172a');
    expect(adjusted).not.toBe('#94a3b8');
    expect(contrastRatio(adjusted, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(adjusted, '#ffffff')).toBeLessThan(contrastRatio('#0f172a', '#ffffff'));
  });

  it('defines every custom property App.css reads without a fallback', () => {
    const defined = new Set([
      ...Object.keys(cssVars),
      ...Object.keys(colorVarsForTheme(DEFAULT_THEME)),
      ...[...allCss.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((match) => match[1]),
    ]);
    const readWithoutFallback = [...allCss.matchAll(/var\((--[a-z0-9-]+)\s*\)/g)].map((match) => match[1]);
    expect([...new Set(readWithoutFallback.filter((name) => !defined.has(name)))]).toEqual([]);
  });
});

describe('theme-aware node surfaces', () => {
  it('drives map connector rendering from connector variables', () => {
    expect(appCss).toMatch(/\.map-link\s*\{[^}]*stroke: var\(--connector-stroke\);/);
    expect(appCss).toMatch(/\.map-link\s*\{[^}]*stroke-width: calc\(var\(--connector-stroke-width\) \* var\(--map-zoom, 1\)\);/);
    expect(appCss).toMatch(/\.map-link\.active\s*\{[^}]*stroke: var\(--connector-active-stroke\);/);
    expect(appCss).toMatch(/\.map-link\.custom-link\s*\{[^}]*stroke: var\(--connector-custom-stroke\);/);
    expect(appCss).toMatch(/\.map-link\.custom-link\s*\{[^}]*stroke-dasharray: var\(--connector-custom-dasharray\);/);
    expect(appCss).toMatch(/\.map-link\.custom-link\.active\s*\{[^}]*stroke: var\(--connector-custom-active-stroke\);/);
  });

  it('drives node readability and state rendering from semantic display variables', () => {
    expect(appCss).toMatch(/\.map-node\s*\{[^}]*color: var\(--node-title-text/);
    expect(appCss).toMatch(/\.node-title\s*\{[^}]*color: var\(--node-title-text/);
    expect(appCss).toMatch(/\.node-description\s*\{[^}]*color: var\(--node-supporting-text/);
    expect(appCss).toMatch(/\.node-eyebrow\s*\{[^}]*color: color-mix\(in srgb, var\(--node-accent[^;]*var\(--node-title-text/);
    expect(appCss).toMatch(/\.node-subitem\s*\{[^}]*color: var\(--node-supporting-text/);
    expect(appCss).toMatch(/\.map-node\.focus\s*\{[^}]*border: 2px solid var\(--node-selected-border/);
    expect(appCss).toMatch(/\.map-node\.dimmed\s*\{[^}]*opacity: var\(--node-dimmed-opacity\);/);
    expect(appCss).toMatch(/\.map-node\.dimmed\s*\{[^}]*filter: var\(--node-dimmed-filter\);/);
  });

  it('drives markdown and panel readability from semantic display variables', () => {
    expect(appCss).toMatch(/\.markdown-preview\s*\{[^}]*color: var\(--markdown-text/);
    expect(appCss).toMatch(/\.markdown-preview h1,\n\.markdown-preview h2,\n\.markdown-preview h3,\n\.markdown-preview h4\s*\{[^}]*color: var\(--markdown-heading-text/);
    expect(appCss).toMatch(/\.node-markdown-preview a,\n\.markdown-preview a\s*\{[^}]*color: var\(--markdown-link-text\);/);
    expect(appCss).toMatch(/\.node-markdown-preview \.markdown-code-block,\n\.markdown-preview \.markdown-code-block\s*\{[^}]*background: var\(--markdown-code-block-bg\);/);
    expect(appCss).toMatch(/\.thinking-panel\s*\{[^}]*color: var\(--panel-text/);
    expect(appCss).toMatch(/\.thinking-panel\s*\{[^}]*background: var\(--panel-surface/);
    expect(appCss).toMatch(/\.markdown-preview-pane\s*\{[^}]*background: var\(--panel-preview-bg/);
    expect(appCss).toMatch(/\.node-detail-form input,\n\.node-detail-form textarea\s*\{[^}]*color: var\(--panel-input-text/);
  });

  it('defines node surface variables for the material themes', () => {
    for (const id of ['paper', 'postit', 'whiteboard', 'blackboard', 'ascii', 'eink', 'hacker', 'sticky']) {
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

describe('top bar responsive layout', () => {
  it('allows the shell to fit narrow windows instead of forcing the old desktop width', () => {
    expect(appCss).toMatch(/body\s*\{[^}]*min-width: 0;/);
    expect(appCss).toMatch(/@media \(max-width: 1180px\)\s*\{[\s\S]*\.top-bar\s*\{[\s\S]*overflow-x: auto;/);
  });

  it('keeps the current view named when the switch shrinks to icons', () => {
    expect(structureCss).toMatch(/@media \(max-width: 1000px\)\s*\{\s*\.structure-switch button:not\(\[aria-pressed="true"\]\) span/);
  });
});

describe('accent colours', () => {
  it.each(THEMES.map((theme) => theme.id))('stay readable as text and under text in %s', (id) => {
    const vars = colorVarsForTheme(id) as Record<string, string>;
    expect(contrastRatio(vars['--color-primary-text'], vars['--color-surface'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(vars['--color-primary-text'], vars['--color-bg'])).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(vars['--color-surface'], vars['--color-primary-fill'])).toBeGreaterThanOrEqual(4.5);
  });
});
