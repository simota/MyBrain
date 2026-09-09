import { displayFilters, type DisplayFilterId } from '../../data/constants';
import type { RemoteSaveStatus } from '../../state/useIdeaMap';

// Japanese labels for each remote-sync state, shown beside the manual "更新" (sync now) button.
const syncStatusLabels: Record<RemoteSaveStatus, string> = {
  invalid: '入力の確認が必要',
  too_large: '保存サイズ超過',
  idle: '未同期',
  saving: '同期中…',
  synced: '同期済み',
  conflict: '競合あり',
  failed: '同期失敗',
  unconfigured: 'オフライン',
};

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
        <button className="secondary-action" type="button" onClick={onBackToHome}>
          ← キャンバス一覧
        </button>
      ) : null}
      {workspaceControlsVisible && onToggleFullscreen ? (
        <button className="secondary-action" type="button" onClick={onToggleFullscreen}>
          ⛶ 全画面
        </button>
      ) : null}
      {workspaceControlsVisible && onSyncNow ? (
        <div className="sync-control">
          <button
            className="secondary-action sync-action"
            type="button"
            onClick={onSyncNow}
            disabled={syncStatus === 'saving'}
            title="サーバと今すぐ同期"
          >
            ⟳ 更新
          </button>
          {syncStatus ? (
            <span className={`sync-status sync-status-${syncStatus}`} role="status" aria-live="polite">
              {syncStatusLabels[syncStatus]}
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
