// Stroke icons for the on-canvas controls, drawn in the same 24px stroke idiom as the slim nav
// (SlimNav's NavIcon) so the canvas toolbar and the nav read as one set.
export type CanvasControlIconId = 'zoom-out' | 'zoom-in' | 'undo' | 'redo' | 'layout' | 'help'
  | 'add-child' | 'add-sibling' | 'fold' | 'unfold' | 'delete';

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
    case 'add-child':
      return (
        <svg {...common}>
          <rect x="2" y="8" width="8" height="8" rx="2" />
          <path d="M10 12h4" />
          <path d="M18 8v8" />
          <path d="M14 12h8" />
        </svg>
      );
    case 'add-sibling':
      return (
        <svg {...common}>
          <rect x="5" y="3" width="14" height="7" rx="2" />
          <path d="M12 14v8" />
          <path d="M8 18h8" />
        </svg>
      );
    case 'fold':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" />
          <path d="M8.5 12h7" />
        </svg>
      );
    case 'unfold':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" />
          <path d="M8.5 12h7" />
          <path d="M12 8.5v7" />
        </svg>
      );
    case 'delete':
      return (
        <svg {...common}>
          <path d="M4 7h16" />
          <path d="M9 7V4h6v3" />
          <path d="M6.5 7l1 13h9l1-13" />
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
