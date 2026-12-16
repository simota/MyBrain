import { navItems, type NavItemId } from '../../data/constants';

// The rail surfaces both a momentary action (add: acts, then keeps the map active) and
// view/drawer toggles (map/memo/search/settings). `settings` lives outside `navItems` so it can
// pin to the bottom, but it is wired through the same controlled `onSelect` contract.
export type NavSelection = NavItemId | 'settings';

// Only view/drawer toggles render as active; the momentary action never latches.
export type NavActiveItem = 'map' | 'memo' | 'search' | 'settings';

interface SlimNavProps {
  activeItem: NavActiveItem;
  onSelect: (id: NavSelection) => void;
  /** Memos on the selected node, so what was written there is noticed without opening the drawer. */
  memoCount?: number;
}

export function SlimNav({ activeItem, onSelect, memoCount = 0 }: SlimNavProps) {
  return (
    <aside className="slim-nav" aria-label="Slim Nav">
      {navItems.map((item) => {
        const isActive = item.id === activeItem;
        const count = item.id === 'memo' ? memoCount : 0;
        const name = count > 0 ? `${item.hint}（${count}件）` : item.hint;
        return (
          <button
            key={item.id}
            type="button"
            className={isActive ? 'nav-item active' : 'nav-item'}
            title={name}
            aria-label={name}
            aria-pressed={isActive}
            aria-current={isActive ? 'page' : undefined}
            onClick={() => onSelect(item.id)}
          >
            <NavIcon id={item.id} />
            <span className="nav-item-label" aria-hidden="true">{item.label}</span>
            {count > 0 ? <span className="nav-item-count" aria-hidden="true">{count}</span> : null}
          </button>
        );
      })}
      <button
        type="button"
        className={activeItem === 'settings' ? 'nav-item settings active' : 'nav-item settings'}
        title="設定"
        aria-label="設定"
        aria-pressed={activeItem === 'settings'}
        aria-current={activeItem === 'settings' ? 'page' : undefined}
        onClick={() => onSelect('settings')}
      >
        <NavIcon id="settings" />
        <span className="nav-item-label" aria-hidden="true">設定</span>
      </button>
    </aside>
  );
}

function NavIcon({ id }: { id: NavSelection }) {
  const common = {
    width: 22,
    height: 22,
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
    case 'add':
      return (
        <svg {...common}>
          <path d="M12 5v14" />
          <path d="M5 12h14" />
        </svg>
      );
    case 'map':
      return (
        <svg {...common}>
          <rect x="3" y="4" width="7" height="7" rx="2" />
          <rect x="14" y="4" width="7" height="7" rx="2" />
          <rect x="3" y="15" width="7" height="5" rx="2" />
          <path d="M10 7.5h4" />
          <path d="M6.5 11v4" />
        </svg>
      );
    case 'memo':
      return (
        <svg {...common}>
          <path d="M6 4h9l3 3v13H6z" />
          <path d="M14 4v4h4" />
          <path d="M9 12h6" />
          <path d="M9 16h4" />
        </svg>
      );
    case 'search':
      return (
        <svg {...common}>
          <path d="M4 5h9" />
          <path d="M8 10h5" />
          <path d="M8 15h3" />
          <circle cx="16" cy="15" r="4" />
          <path d="m19 18 2.5 2.5" />
        </svg>
      );
    case 'settings':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2v3" />
          <path d="M12 19v3" />
          <path d="m4.9 4.9 2.1 2.1" />
          <path d="m17 17 2.1 2.1" />
          <path d="M2 12h3" />
          <path d="M19 12h3" />
          <path d="m4.9 19.1 2.1-2.1" />
          <path d="m17 7 2.1-2.1" />
        </svg>
      );
  }
}
