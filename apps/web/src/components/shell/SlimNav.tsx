import { navItems } from '../../data/constants';

export function SlimNav() {
  return (
    <aside className="slim-nav" aria-label="Slim Nav">
      {navItems.map((item) => (
        <button key={item} className={item === 'マップ' ? 'nav-item active' : 'nav-item'}>
          {item}
        </button>
      ))}
      <button className="nav-item settings">設定</button>
    </aside>
  );
}
