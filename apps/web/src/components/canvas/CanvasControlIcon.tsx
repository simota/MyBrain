// Stroke icons for the on-canvas controls, drawn in the same 24px stroke idiom as the slim nav
// (SlimNav's NavIcon) so the canvas toolbar and the nav read as one set.
export type CanvasControlIconId = 'zoom-out' | 'zoom-in' | 'undo' | 'redo' | 'layout' | 'help';

export function CanvasControlIcon({ id }: { id: CanvasControlIconId }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    focusable: false,
  };

  switch (id) {
    case 'zoom-out':
      return (
        <svg {...common}>
          <path d="M5 12h14" />
        </svg>
      );
    case 'zoom-in':
      return (
        <svg {...common}>
          <path d="M12 5v14" />
          <path d="M5 12h14" />
        </svg>
      );
    case 'undo':
      return (
        <svg {...common}>
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
        </svg>
      );
    case 'redo':
      return (
        <svg {...common}>
          <path d="m15 14 5-5-5-5" />
          <path d="M20 9H10a6 6 0 0 0 0 12h3" />
        </svg>
      );
    case 'layout':
      // A centre card with branch cards on both sides: the radial auto-layout.
      return (
        <svg {...common}>
          <rect x="9" y="10" width="6" height="4" rx="1" />
          <rect x="2" y="4" width="4" height="3" rx="1" />
          <rect x="2" y="17" width="4" height="3" rx="1" />
          <rect x="18" y="4" width="4" height="3" rx="1" />
          <rect x="18" y="17" width="4" height="3" rx="1" />
          <path d="M9 12 6 5.5M9 12l-3 6.5M15 12l3-6.5M15 12l3 6.5" />
        </svg>
      );
    case 'help':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6" />
          <path d="M12 17h.01" />
        </svg>
      );
  }
}
