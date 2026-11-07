import { displayFilters, type DisplayFilterId } from '../../data/constants';
import type { RemoteSaveStatus } from '../../state/useIdeaMap';
import { syncStatusLabel } from '../syncStatusLabel';

interface TopBarProps {
  title?: string;
  onToggleFullscreen?: () => void;
  onBackToHome?: () => void;
  displayFilter: DisplayFilterId;
  showNodeDetails: boolean;
  onSelectDisplayFilter: (filter: DisplayFilterId) => void;
  onToggleNodeDetails: () => void;
  onOpenExport?: () => void;
  workspaceControlsVisible?: boolean;
  // Provided only for remote-backed canvases; absent for local-only maps (no sync control rendered).
  onSyncNow?: () => void;
  syncStatus?: RemoteSaveStatus;
}

export function TopBar({
  title = 'BtoB SaaS',
  onToggleFullscreen,
  onBackToHome,
  displayFilter,
  showNodeDetails,
  onSelectDisplayFilter,
  onToggleNodeDetails,
  onOpenExport,
  workspaceControlsVisible = true,
  onSyncNow,
  syncStatus,
}: TopBarProps) {
  const nodeDetailModeLabel = showNodeDetails ? '詳細' : 'シンプル';
  const nodeDetailModeIcon = showNodeDetails ? '▤' : '□';
  const nodeDetailModeTitle = showNodeDetails ? 'シンプル表示に切り替え' : '詳細表示に切り替え';
  const nodeDetailModeClassName = `display-filter-tab node-detail-mode-toggle${showNodeDetails ? ' active' : ''}`;

  return (
    <header className="top-bar" aria-label="Top Bar">
      {onBackToHome ? (
        <button type="button" className="brand brand-button" onClick={onBackToHome} title="キャンバス一覧に戻る">
          MyBrain
        </button>
      ) : (
        <div className="brand">MyBrain</div>
      )}
      <div className="workspace-title">{title}</div>
      {workspaceControlsVisible ? (
        <>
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
            className={nodeDetailModeClassName}
            type="button"
            aria-pressed={showNodeDetails}
            title={nodeDetailModeTitle}
            onClick={onToggleNodeDetails}
          >
            <span aria-hidden="true" className="mode-toggle-icon">
              {nodeDetailModeIcon}
            </span>
            <span>{nodeDetailModeLabel}</span>
          </button>
        </>
      ) : null}
      {onBackToHome ? (
        <button className="secondary-action compact-action" type="button" onClick={onBackToHome} title="キャンバス一覧">
          <span aria-hidden="true">←</span> <span className="action-label">キャンバス一覧</span>
        </button>
      ) : null}
      {workspaceControlsVisible && onToggleFullscreen ? (
        <button className="secondary-action compact-action" type="button" onClick={onToggleFullscreen} title="全画面">
          <span>⛶</span> <span className="action-label">全画面</span>
        </button>
      ) : null}
      {workspaceControlsVisible && onSyncNow ? (
        <div className="sync-control">
          <button
            className="secondary-action sync-action compact-action"
            type="button"
            onClick={onSyncNow}
            disabled={syncStatus === 'saving'}
            title="サーバと今すぐ同期"
          >
            <span>⟳</span> <span className="action-label">更新</span>
          </button>
          {syncStatus ? (
            <span className={`sync-status sync-status-${syncStatus}`} role="status" aria-live="polite">
              {syncStatusLabel(syncStatus)}
            </span>
          ) : null}
        </div>
      ) : null}
      {workspaceControlsVisible ? (
        <button className="primary-action" type="button" onClick={onOpenExport} disabled={!onOpenExport}>
          出力
        </button>
      ) : null}
    </header>
  );
}
