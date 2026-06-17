import { modes } from '../../data/constants';

interface TopBarProps {
  projectTitle?: string;
}

export function TopBar({ projectTitle = 'AI BtoB SaaS案' }: TopBarProps) {
  return (
    <header className="top-bar" aria-label="Top Bar">
      <div className="brand">IdeaMap Studio</div>
      <div className="project-title">{projectTitle}</div>
      <nav className="mode-tabs" aria-label="モード">
        {modes.map((mode) => (
          <button key={mode} className={mode === '深掘り' ? 'mode-tab active' : 'mode-tab'}>
            {mode}
          </button>
        ))}
      </nav>
      <button className="secondary-action">共有</button>
      <button className="primary-action">出力</button>
    </header>
  );
}
