import { modes } from '../../data/constants';

interface TopBarProps {
  projectTitle?: string;
  onToggleFullscreen?: () => void;
}

export function TopBar({ projectTitle = 'AI BtoB SaaS案', onToggleFullscreen }: TopBarProps) {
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
      {onToggleFullscreen ? (
        <button className="secondary-action" type="button" onClick={onToggleFullscreen}>
          ⛶ 全画面
        </button>
      ) : null}
      <button className="secondary-action">共有</button>
      <button className="primary-action">出力</button>
    </header>
  );
}
