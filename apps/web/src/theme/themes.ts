import tokens from '../../design_tokens.json';
import type { CssVars } from './cssVars';

// Named colour themes. `default` reuses the baseline `colors` palette; the rest live under
// `themes` in design_tokens.json. Adding a theme = add a palette token + an entry here.
export const THEMES = [
  { id: 'default', label: 'Default' },
  { id: 'dark', label: 'Dark' },
  { id: 'ocean', label: 'Ocean' },
  { id: 'forest', label: 'Forest' },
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
};

export function isThemeId(value: string | null | undefined): value is ThemeId {
  return THEMES.some((theme) => theme.id === value);
}

// Project a theme's palette into the `--color-*` custom properties consumed by App.css.
export function colorVarsForTheme(id: ThemeId): CssVars {
  const palette = PALETTES[id] ?? PALETTES[DEFAULT_THEME];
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
    '--color-ghost': palette.ghostNode,
    '--color-focus-ring': palette.focusRingColor,
  };
}
