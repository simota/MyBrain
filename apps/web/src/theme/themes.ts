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
] as const;

export type ThemeId = (typeof THEMES)[number]['id'];

export const DEFAULT_THEME: ThemeId = 'default';
export const THEME_STORAGE_KEY = 'ideamap-theme';

type Palette = typeof tokens.colors;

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
};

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
    '--color-text-muted': palette.textMuted,
    '--color-border': palette.border,
    '--color-border-soft': palette.borderSoft,
    '--color-primary': palette.primary,
    '--color-primary-soft': palette.primarySoft,
    '--color-primary-tint': palette.primaryTint,
    '--color-primary-border': palette.primaryBorder,
    '--color-success': palette.success,
    '--color-warning': palette.warning,
    '--color-danger': palette.danger,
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
  };
}
