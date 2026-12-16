import tokens from '../../design_tokens.json';
import type { CssVars } from './cssVars';

// Named colour themes. `default` reuses the baseline `colors` palette; the rest live under
// `themes` in design_tokens.json. Adding a theme = add a palette token + an entry here.
export const THEMES = [
  { id: 'default', label: 'Default' },
  { id: 'dark', label: 'Dark' },
  { id: 'ocean', label: 'Ocean' },
  { id: 'forest', label: 'Forest' },
  { id: 'paper', label: 'ペーパー' },
  { id: 'postit', label: 'Post-it' },
  { id: 'whiteboard', label: 'ホワイトボード' },
  { id: 'blackboard', label: '黒板' },
  { id: 'ascii', label: 'ASCII' },
  { id: 'eink', label: 'E-ink' },
  { id: 'hacker', label: 'Hacker' },
  { id: 'sticky', label: '付箋ボード' },
] as const;

export type ThemeId = (typeof THEMES)[number]['id'];

export const DEFAULT_THEME: ThemeId = 'default';
export const THEME_STORAGE_KEY = 'ideamap-theme';

type Palette = typeof tokens.colors;

export const SEMANTIC_DISPLAY_TOKEN_KEYS = [
  '--node-surface',
  '--node-surface-muted',
  '--node-title-text',
  '--node-supporting-text',
  '--node-border',
  '--node-depth-rail',
  '--node-selected-border',
  '--node-selected-ring',
  '--node-focus-ring',
  '--node-dimmed-opacity',
  '--node-dimmed-filter',
  '--node-mcp-bg',
  '--node-mcp-text',
  '--node-mcp-border',
  '--markdown-text',
  '--markdown-muted-text',
  '--markdown-heading-text',
  '--markdown-link-text',
  '--markdown-link-decoration',
  '--markdown-inline-code-bg',
  '--markdown-inline-code-text',
  '--markdown-code-block-bg',
  '--markdown-code-block-text',
  '--markdown-code-border',
  '--markdown-table-border',
  '--markdown-quote-border',
  '--markdown-quote-bg',
  '--panel-surface',
  '--panel-section-surface',
  '--panel-text',
  '--panel-muted-text',
  '--panel-input-bg',
  '--panel-input-text',
  '--panel-input-border',
  '--panel-preview-bg',
  '--panel-preview-border',
] as const;

const PALETTES: Record<ThemeId, Palette> = {
  default: tokens.colors,
  dark: tokens.themes.dark,
  ocean: tokens.themes.ocean,
  forest: tokens.themes.forest,
  paper: tokens.themes.paper,
  postit: tokens.themes.postit,
  whiteboard: tokens.themes.whiteboard,
  blackboard: tokens.themes.blackboard,
  ascii: tokens.themes.ascii,
  eink: tokens.themes.eink,
  hacker: tokens.themes.hacker,
  sticky: tokens.themes.sticky,
};

const DEFAULT_FONT_FAMILY = tokens.typography.fontFamily;

const THEME_FONT_FAMILIES: Record<ThemeId, string> = {
  default: DEFAULT_FONT_FAMILY,
  dark: DEFAULT_FONT_FAMILY,
  ocean: DEFAULT_FONT_FAMILY,
  forest: DEFAULT_FONT_FAMILY,
  paper: '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", serif',
  postit: '"Comic Sans MS", "Hiragino Maru Gothic ProN", "Yu Gothic", "Noto Sans JP", system-ui, sans-serif',
  whiteboard: '"Hiragino Maru Gothic ProN", "Yu Gothic", "Noto Sans JP", system-ui, sans-serif',
  blackboard: '"Chalkboard SE", "Hiragino Maru Gothic ProN", "Yu Gothic", "Noto Sans JP", system-ui, sans-serif',
  ascii: '"SFMono-Regular", "Menlo", "Consolas", "Liberation Mono", monospace',
  eink: '"Avenir Next", "Helvetica Neue", "Noto Sans JP", system-ui, sans-serif',
  hacker: '"SF Mono", "Menlo", "Consolas", "Noto Sans Mono CJK JP", monospace',
  sticky: '"Avenir Next", "Hiragino Maru Gothic ProN", "Yu Gothic", "Noto Sans JP", sans-serif',
};

function luminance(hex: string): number | null {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!match) return null;
  const value = Number.parseInt(match[1], 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrastRatio(foreground: string, background: string): number | null {
  const foregroundLuminance = luminance(foreground);
  const backgroundLuminance = luminance(background);
  if (foregroundLuminance === null || backgroundLuminance === null) return null;
  const lighter = Math.max(foregroundLuminance, backgroundLuminance);
  const darker = Math.min(foregroundLuminance, backgroundLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

function mixHex(from: string, to: string, weight: number): string {
  const channel = (hex: string, index: number) => Number.parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16);
  return `#${[0, 1, 2]
    .map((index) => Math.round(channel(from, index) * (1 - weight) + channel(to, index) * weight).toString(16).padStart(2, '0'))
    .join('')}`;
}

// Text colour that keeps `foreground`'s hue but meets WCAG AA (4.5:1) on every given background,
// moving it toward the palette's primary text colour only as far as needed. Palette tokens are shared
// with the iOS client, so the web derives its text-safe variants here instead of editing the tokens.
export function readableTextColor(foreground: string, backgrounds: string[], towards: string, minimum = 4.5): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(foreground) || !/^#[0-9a-fA-F]{6}$/.test(towards)) return foreground;
  for (let step = 0; step <= 20; step += 1) {
    const candidate = step === 0 ? foreground : mixHex(foreground, towards, step / 20);
    if (backgrounds.every((background) => (contrastRatio(candidate, background) ?? minimum) >= minimum)) return candidate;
  }
  return towards;
}

function readableAccentText(palette: Palette): string {
  const primaryContrast = contrastRatio(palette.primary, palette.surface);
  return primaryContrast !== null && primaryContrast >= 4.5 ? palette.primary : palette.textPrimary;
}

function semanticDisplayVars(palette: Palette): CssVars {
  const linkText = readableAccentText(palette);

  return {
    '--node-surface': palette.surface,
    '--node-surface-muted': `color-mix(in srgb, ${palette.surface} 82%, ${palette.background} 18%)`,
    '--node-title-text': palette.textPrimary,
    '--node-supporting-text': palette.textSecondary,
    '--node-border': palette.borderSoft,
    '--node-depth-rail': 'var(--node-accent-rail)',
    '--node-selected-border': palette.primary,
    '--node-selected-ring': `color-mix(in srgb, ${palette.primary} 24%, transparent)`,
    '--node-focus-ring': palette.focusRingColor,
    '--node-dimmed-opacity': '0.72',
    '--node-dimmed-filter': 'saturate(0.9) contrast(1.02)',
    '--node-mcp-bg': `color-mix(in srgb, ${palette.primarySoft} 78%, ${palette.surface} 22%)`,
    '--node-mcp-text': palette.textPrimary,
    '--node-mcp-border': palette.primaryBorder,
    '--markdown-text': palette.textPrimary,
    '--markdown-muted-text': palette.textSecondary,
    '--markdown-heading-text': palette.textPrimary,
    '--markdown-link-text': linkText,
    '--markdown-link-decoration': palette.primary,
    '--markdown-inline-code-bg': `color-mix(in srgb, ${palette.primarySoft} 52%, ${palette.surface} 48%)`,
    '--markdown-inline-code-text': palette.textPrimary,
    '--markdown-code-block-bg': '#0f172a',
    '--markdown-code-block-text': '#e2e8f0',
    '--markdown-code-border': '#334155',
    '--markdown-table-border': palette.border,
    '--markdown-quote-border': palette.primaryBorder,
    '--markdown-quote-bg': `color-mix(in srgb, ${palette.primaryTint} 58%, ${palette.surface} 42%)`,
    '--panel-surface': palette.surface,
    '--panel-section-surface': `color-mix(in srgb, ${palette.surface} 82%, ${palette.background} 18%)`,
    '--panel-text': palette.textPrimary,
    '--panel-muted-text': palette.textSecondary,
    '--panel-input-bg': `color-mix(in srgb, ${palette.surface} 88%, ${palette.background} 12%)`,
    '--panel-input-text': palette.textPrimary,
    '--panel-input-border': `color-mix(in srgb, ${palette.border} 82%, ${palette.primaryBorder} 18%)`,
    '--panel-preview-bg': `color-mix(in srgb, ${palette.surface} 76%, ${palette.background} 24%)`,
    '--panel-preview-border': palette.borderSoft,
  };
}

export function isThemeId(value: string | null | undefined): value is ThemeId {
  return THEMES.some((theme) => theme.id === value);
}

// Project a theme's palette and typeface into the custom properties consumed by App.css.
export function colorVarsForTheme(id: ThemeId): CssVars {
  const palette = PALETTES[id] ?? PALETTES[DEFAULT_THEME];
  const fontFamily = THEME_FONT_FAMILIES[id] ?? THEME_FONT_FAMILIES[DEFAULT_THEME];
  return {
    '--color-bg': palette.background,
    '--color-surface': palette.surface,
    '--color-text': palette.textPrimary,
    '--color-text-secondary': palette.textSecondary,
    // Muted and status colours are used as text (meta lines, sync status, destructive labels), so
    // they are projected as contrast-safe variants; fills and borders keep the raw status colours.
    '--color-text-muted': readableTextColor(palette.textMuted, [palette.surface, palette.background], palette.textPrimary),
    '--color-border': palette.border,
    '--color-border-soft': palette.borderSoft,
    '--color-primary': palette.primary,
    // The accent as text (also on its own tint) and as a fill under surface-coloured text.
    '--color-primary-text': readableTextColor(palette.primary, [palette.surface, palette.background, palette.primaryTint], palette.textPrimary),
    '--color-primary-fill': readableTextColor(palette.primary, [palette.surface], palette.textPrimary),
    '--color-primary-soft': palette.primarySoft,
    '--color-primary-tint': palette.primaryTint,
    '--color-primary-border': palette.primaryBorder,
    '--color-success': palette.success,
    '--color-warning': palette.warning,
    '--color-danger': palette.danger,
    '--color-danger-text': readableTextColor(palette.danger, [palette.surface, palette.background], palette.textPrimary),
    '--color-danger-tint': `color-mix(in srgb, ${palette.danger} 12%, ${palette.surface})`,
    '--color-success-text': readableTextColor(palette.success, [palette.surface, palette.background], palette.textPrimary),
    '--color-warning-text': readableTextColor(palette.warning, [palette.surface, palette.background], palette.textPrimary),
    '--color-purple': palette.purple,
    '--color-focus-ring': palette.focusRingColor,
    '--connector-stroke': palette.connector.stroke,
    '--connector-active-stroke': palette.connector.activeStroke,
    '--connector-custom-stroke': palette.connector.customStroke,
    '--connector-custom-active-stroke': palette.connector.customActiveStroke,
    '--connector-stroke-width': palette.connector.strokeWidth,
    '--connector-active-stroke-width': palette.connector.activeStrokeWidth,
    '--connector-custom-stroke-width': palette.connector.customStrokeWidth,
    '--connector-custom-active-stroke-width': palette.connector.customActiveStrokeWidth,
    '--connector-custom-dasharray': palette.connector.customDasharray,
    '--connector-shadow': palette.connector.shadow,
    '--connector-depth-0': palette.connector.depthStrokes[0],
    '--connector-depth-1': palette.connector.depthStrokes[1],
    '--connector-depth-2': palette.connector.depthStrokes[2],
    '--connector-depth-3': palette.connector.depthStrokes[3],
    '--connector-depth-4': palette.connector.depthStrokes[4],
    '--connector-depth-5': palette.connector.depthStrokes[5],
    '--font-family': fontFamily,
    ...semanticDisplayVars(palette),
  };
}
