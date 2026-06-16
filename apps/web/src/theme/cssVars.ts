import type { CSSProperties } from 'react';
import tokens from '../../design_tokens.json';

export type CssVars = CSSProperties & Record<`--${string}`, string>;

export const cssVars: CssVars = {
  '--color-bg': tokens.colors.background,
  '--color-surface': tokens.colors.surface,
  '--color-text': tokens.colors.textPrimary,
  '--color-text-secondary': tokens.colors.textSecondary,
  '--color-border': tokens.colors.border,
  '--color-primary': tokens.colors.primary,
  '--color-primary-soft': tokens.colors.primarySoft,
  '--color-success': tokens.colors.success,
  '--color-warning': tokens.colors.warning,
  '--color-danger': tokens.colors.danger,
  '--color-purple': tokens.colors.purple,
  '--color-ghost': tokens.colors.ghostNode,
  '--radius-sm': `${tokens.radius.sm}px`,
  '--radius-md': `${tokens.radius.md}px`,
  '--radius-lg': `${tokens.radius.lg}px`,
  '--radius-xl': `${tokens.radius.xl}px`,
  '--shadow-soft': tokens.shadow.soft,
  '--shadow-focus': tokens.shadow.focus,
  '--node-width': `${tokens.node.normal.width}px`,
  '--node-height': `${tokens.node.normal.height}px`,
  '--node-focused-width': `${tokens.node.focused.width}px`,
  '--node-focused-height': `${tokens.node.focused.height}px`,
  '--font-family': tokens.typography.fontFamily,
};
