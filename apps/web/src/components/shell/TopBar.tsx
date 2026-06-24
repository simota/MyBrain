import { displayFilters, type DisplayFilterId } from '../../data/constants';
import { THEMES, type ThemeId } from '../../theme/themes';

interface TopBarProps {
  projectTitle?: string;
  onToggleFullscreen?: () => void;
  onBackToHome?: () => void;
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
  displayFilter: DisplayFilterId;
  onSelectDisplayFilter: (filter: DisplayFilterId) => void;
}

export function TopBar({
  projectTitle = 'AI BtoB SaaS',
  onToggleFullscreen,
  onBackToHome,
  theme,
  onChangeTheme,
  displayFilter,
  onSelectDisplayFilter,
}: TopBarProps) {
  return (
    <header className="top-bar" aria-label="Top Bar">
      {onBackToHome ? (
        <button type="button" className="brand brand-button" onClick={onBackToHome} title="AI思考キャンバス一覧へ">
          IdeaMap Studio
        </button>
      ) : (
        <div className="brand">IdeaMap Studio</div>
      )}
      <div className="project-title">{projectTitle}</div>
      <nav className="display-filter-tabs" aria-label="表示フィルター">
        {displayFilters.map((item) => (
          <button
            key={item.id}
            type="button"
            className={item.id === displayFilter ? 'display-filter-tab active' : 'display-filter-tab'}
            aria-pressed={item.id === displayFilter}
            title={item.description}
            onClick={() => onSelectDisplayFilter(item.id)}
          >
            {item.label}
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
      {onBackToHome ? (
        <button className="secondary-action" type="button" onClick={onBackToHome}>
          ← 一覧へ
        </button>
      ) : null}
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
