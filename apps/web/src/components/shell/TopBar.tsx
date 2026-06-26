import { displayFilters, type DisplayFilterId } from '../../data/constants';
import type { RemoteSaveStatus } from '../../state/useIdeaMap';

// Japanese labels for each remote-sync state, shown beside the manual "更新" (sync now) button.
const syncStatusLabels: Record<RemoteSaveStatus, string> = {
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
  onSyncNow,
  syncStatus,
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
      <div className="workspace-title">{title}</div>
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
      {onSyncNow ? (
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
      <button className="primary-action" type="button" onClick={onOpenExport} disabled={!onOpenExport}>
        出力
      </button>
    </header>
  );
}
