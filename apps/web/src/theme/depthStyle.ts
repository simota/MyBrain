import tokens from '../../design_tokens.json';
import type { CssVars } from './cssVars';

// Per-level accent ramp (theme-independent). Cycles once depth exceeds the ramp length so the map
// stays colourful at any depth while keeping "same depth → same colour".
const DEPTH_RAMP = tokens.depthRamp;

function depthRampIndex(depth: number): number {
  return ((depth % DEPTH_RAMP.length) + DEPTH_RAMP.length) % DEPTH_RAMP.length;
}

export function depthAccentHex(depth: number): string {
  return DEPTH_RAMP[depthRampIndex(depth)];
}

// `#RRGGBB` → `rgba(r, g, b, a)`. Ramp entries are all 6-digit hex; non-hex input is returned as-is
// so an unexpected value degrades to a usable colour rather than throwing.
export function hexToRgba(hex: string, alpha: number): string {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex);
  if (!match) return hex;
  const value = Number.parseInt(match[1], 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Stroke colour for a parent→child link, keyed by the child's depth so a branch reads as one colour.
export function depthLinkStroke(depth: number): string {
  return `var(--connector-depth-${depthRampIndex(depth)})`;
}

// CSS custom properties applied inline to a node, derived from its depth:
//   --node-accent       solid accent (border, left bar)
//   --node-accent-soft  faint border for non-emphasised states
//   --node-accent-rail  visible side rail; stronger than the wash but not a full outline
//   --node-accent-halo  hover/focus glow keyed to the same depth colour
//   --node-tint         background wash; alpha FADES with depth (deeper = lighter background)
//   --depth-font        font-size multiplier; shrinks gently with depth, floored for legibility
export function depthNodeVars(depth: number): CssVars {
  const accent = depthAccentHex(depth);
  const tintAlpha = Math.max(0.16 - depth * 0.025, 0.04);
  const fontScale = Math.max(1 - Math.min(depth, 5) * 0.02, 0.9);

  return {
    '--node-accent': accent,
    '--node-accent-soft': hexToRgba(accent, 0.45),
    '--node-accent-rail': hexToRgba(accent, 0.72),
    '--node-accent-halo': hexToRgba(accent, 0.18),
    '--node-tint': hexToRgba(accent, tintAlpha),
    '--depth-font': `${fontScale}`,
  };
}
