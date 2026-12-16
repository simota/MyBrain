import type { StructureView } from '../../domain/treeStructure';
import type { RemoteSaveStatus } from '../../state/useIdeaMap';
import { CanvasControlIcon } from '../canvas/CanvasControlIcon';
import { syncStatusLabel } from '../syncStatusLabel';
import { StructureIcon, structureViews } from './structureViews';
import { ThoughtMark } from './ThoughtMark';

interface TopBarProps {
  title?: string;
  onToggleFullscreen?: () => void;
  onBackToHome?: () => void;
  structure: StructureView;
  onSelectStructure: (structure: StructureView) => void;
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
  structure,
  onSelectStructure,
  onOpenExport,
  workspaceControlsVisible = true,
  onSyncNow,
  syncStatus,
}: TopBarProps) {
  return (
    <header className="top-bar" aria-label="Top Bar">
      {onBackToHome ? (
        <button type="button" className="brand brand-button" onClick={onBackToHome} title="マップ一覧に戻る">
          <ThoughtMark />MyBrain
        </button>
      ) : (
        <div className="brand"><ThoughtMark />MyBrain</div>
      )}
      {onBackToHome ? (
        <button className="secondary-action compact-action" type="button" onClick={onBackToHome} title="マップ一覧">
          <CanvasControlIcon id="back" /><span className="action-label">マップ一覧</span>
        </button>
      ) : null}
      <div className="workspace-title" title={title}>{title}</div>
      {workspaceControlsVisible ? (
        <nav className="structure-switch" aria-label="マップの表示形式">
          {structureViews.map((view) => (
            <button
              key={view.id}
              type="button"
              aria-pressed={view.id === structure}
              title={view.description}
              onClick={() => onSelectStructure(view.id)}
            >
              <StructureIcon id={view.id} />
              <span>{view.label}</span>
            </button>
          ))}
        </nav>
      ) : null}
      {workspaceControlsVisible && onToggleFullscreen ? (
        <button className="secondary-action compact-action fullscreen-action" type="button" onClick={onToggleFullscreen} title="全画面">
          <CanvasControlIcon id="fullscreen" /><span className="action-label">全画面</span>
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
            <CanvasControlIcon id="sync" /><span className="action-label">同期</span>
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
