import { displayFilters, type DisplayFilterId } from '../../data/constants';

interface TopBarProps {
  projectTitle?: string;
  onToggleFullscreen?: () => void;
  onBackToHome?: () => void;
  displayFilter: DisplayFilterId;
  showNodeDetails: boolean;
  onSelectDisplayFilter: (filter: DisplayFilterId) => void;
  onToggleNodeDetails: () => void;
}

export function TopBar({
  projectTitle = 'BtoB SaaS',
  onToggleFullscreen,
  onBackToHome,
  displayFilter,
  showNodeDetails,
  onSelectDisplayFilter,
  onToggleNodeDetails,
}: TopBarProps) {
  return (
    <header className="top-bar" aria-label="Top Bar">
      {onBackToHome ? (
        <button type="button" className="brand brand-button" onClick={onBackToHome} title="キャンバス一覧に戻る">
          MyBrain
        </button>
      ) : (
        <div className="brand">MyBrain</div>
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
      <button
        className={showNodeDetails ? 'display-filter-tab active' : 'display-filter-tab'}
        type="button"
        aria-pressed={showNodeDetails}
        title="ノード本文やメモをキャンバス上に表示"
        onClick={onToggleNodeDetails}
      >
        内容
      </button>
      {onBackToHome ? (
        <button className="secondary-action" type="button" onClick={onBackToHome}>
          ← キャンバス一覧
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
