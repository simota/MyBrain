import { navItems, type NavItemId } from '../../data/constants';

// The rail surfaces both momentary actions (add/idea: act then keep the map active) and
// view/drawer toggles (map/memo/search/settings). `settings` lives outside `navItems` so it can
// pin to the bottom, but it is wired through the same controlled `onSelect` contract.
export type NavSelection = NavItemId | 'settings';

// Only view/drawer toggles render as active; momentary actions never latch.
export type NavActiveItem = 'map' | 'memo' | 'search' | 'settings';

interface SlimNavProps {
  activeItem: NavActiveItem;
  onSelect: (id: NavSelection) => void;
}

export function SlimNav({ activeItem, onSelect }: SlimNavProps) {
  return (
    <aside className="slim-nav" aria-label="Slim Nav">
      {navItems.map((item) => {
        const isActive = item.id === activeItem;
        return (
          <button
            key={item.id}
            type="button"
            className={isActive ? 'nav-item active' : 'nav-item'}
            title={item.hint}
            aria-label={item.hint}
            aria-pressed={isActive}
            aria-current={isActive ? 'page' : undefined}
            onClick={() => onSelect(item.id)}
          >
            {item.label}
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
        設定
      </button>
    </aside>
  );
}
