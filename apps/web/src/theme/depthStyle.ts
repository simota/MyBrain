import type { NodeTone } from '../domain/types';
import type { CssVars } from './cssVars';

// Depth is shown by position and a gentle type scale only; colour belongs to meaning (tone/type),
// so a node's accent never changes just because it moved one level deeper.
//   --depth-font  font-size multiplier; shrinks gently with depth, floored for legibility
export function depthNodeVars(depth: number): CssVars {
  const fontScale = Math.max(1 - Math.min(depth, 5) * 0.02, 0.9);
  return { '--depth-font': `${fontScale}` };
}

// Theme-tuned connector colours, indexed like each theme's `connector.depthStrokes` palette.
const toneConnectorIndex: Record<Exclude<NodeTone, 'default'>, number> = {
  blue: 0,
  green: 1,
  purple: 2,
  amber: 3,
  danger: 4,
};

// Stroke colour for a parent→child link, keyed by the child's tone so a link reads in the colour of
// the node it leads to. A default-tone child keeps the theme's neutral connector stroke.
export function toneLinkStroke(tone: NodeTone): string | undefined {
  return tone === 'default' ? undefined : `var(--connector-depth-${toneConnectorIndex[tone]})`;
}
