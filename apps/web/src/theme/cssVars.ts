import type { CSSProperties } from 'react';
import tokens from '../../design_tokens.json';

export type CssVars = CSSProperties & Record<`--${string}`, string>;

// Theme-independent design tokens (radius / spacing / shadow / typography / node sizes). Colour
// variables are theme-dependent and projected separately per selected theme — see theme/themes.ts.
export const cssVars: CssVars = {
  '--radius-sm': `${tokens.radius.sm}px`,
  '--radius-md': `${tokens.radius.md}px`,
  '--radius-lg': `${tokens.radius.lg}px`,
  '--radius-xl': `${tokens.radius.xl}px`,
  '--radius-pill': `${tokens.radius.pill}px`,
  '--shadow-e1': tokens.shadow.e1,
  '--shadow-e2': tokens.shadow.e2,
  '--shadow-e3': tokens.shadow.e3,
  '--shadow-focus-ring': tokens.shadow.focusRing,
  '--shadow-focus-node': tokens.shadow.focusNode,
  '--space-1': `${tokens.spacing['1']}px`,
  '--space-2': `${tokens.spacing['2']}px`,
  '--space-3': `${tokens.spacing['3']}px`,
  '--space-4': `${tokens.spacing['4']}px`,
  '--space-6': `${tokens.spacing['6']}px`,
  '--space-8': `${tokens.spacing['8']}px`,
  '--node-width': `${tokens.node.normal.width}px`,
  '--node-height': `${tokens.node.normal.height}px`,
  '--node-focused-width': `${tokens.node.focused.width}px`,
  '--node-focused-height': `${tokens.node.focused.height}px`,
  '--node-child-width': `${tokens.node.child.width}px`,
  '--node-ghost-width': `${tokens.node.ghost.width}px`,
  '--node-ghost-min-height': `${tokens.node.ghost.minHeight}px`,
  '--font-family': tokens.typography.fontFamily,
  '--text-xs': `${tokens.typography.size.xs}px`,
  '--text-sm': `${tokens.typography.size.sm}px`,
  '--text-md': `${tokens.typography.size.md}px`,
  '--text-lg': `${tokens.typography.size.lg}px`,
  '--text-xl': `${tokens.typography.size.xl}px`,
  '--text-2xl': `${tokens.typography.size['2xl']}px`,
  '--text-3xl': `${tokens.typography.size['3xl']}px`,
  '--weight-medium': `${tokens.typography.weight.medium}`,
  '--weight-semibold': `${tokens.typography.weight.semibold}`,
  '--weight-bold': `${tokens.typography.weight.bold}`,
  '--weight-extrabold': `${tokens.typography.weight.extrabold}`,
  '--leading-tight': `${tokens.typography.lineHeight.tight}`,
  '--leading-snug': `${tokens.typography.lineHeight.snug}`,
  '--leading-normal': `${tokens.typography.lineHeight.normal}`,
  '--leading-relaxed': `${tokens.typography.lineHeight.relaxed}`,
};
