import { modes } from '../../data/constants';
import { THEMES, type ThemeId } from '../../theme/themes';

interface TopBarProps {
  projectTitle?: string;
  onToggleFullscreen?: () => void;
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
}

export function TopBar({ projectTitle = 'AI BtoB SaaS案', onToggleFullscreen, theme, onChangeTheme }: TopBarProps) {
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
      <label className="theme-select">
        <span className="theme-select-label">テーマ</span>
        <select aria-label="カラーテーマ" value={theme} onChange={(event) => onChangeTheme(event.target.value as ThemeId)}>
          {THEMES.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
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
