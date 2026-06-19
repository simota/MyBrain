import { modes } from '../../data/constants';
import type { Mode } from '../../domain/types';
import { THEMES, type ThemeId } from '../../theme/themes';

interface TopBarProps {
  projectTitle?: string;
  onToggleFullscreen?: () => void;
  onBackToHome?: () => void;
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
  mode: Mode;
  onSelectMode: (mode: Mode) => void;
}

export function TopBar({ projectTitle = 'AI BtoB SaaS案', onToggleFullscreen, onBackToHome, theme, onChangeTheme, mode, onSelectMode }: TopBarProps) {
  return (
    <header className="top-bar" aria-label="Top Bar">
      {onBackToHome ? (
        <button type="button" className="brand brand-button" onClick={onBackToHome} title="キャンバス一覧へ">
          IdeaMap Studio
        </button>
      ) : (
        <div className="brand">IdeaMap Studio</div>
      )}
      <div className="project-title">{projectTitle}</div>
      <nav className="mode-tabs" aria-label="モード">
        {modes.map((item) => (
          <button
            key={item}
            type="button"
            className={item === mode ? 'mode-tab active' : 'mode-tab'}
            aria-pressed={item === mode}
            onClick={() => onSelectMode(item)}
          >
            {item}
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
