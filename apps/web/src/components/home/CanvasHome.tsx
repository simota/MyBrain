import { useState, type FormEvent } from 'react';
import type { CanvasIndexEntry } from '../../data/canvasStore';
import type { CanvasSyncStatus } from '../../state/useCanvasLibrary';
import type { DeletedRemoteMap } from '../../lib/persistence';
import { cssVars } from '../../theme/cssVars';
import { THEMES, colorVarsForTheme, type ThemeId } from '../../theme/themes';

interface CanvasHomeProps {
  canvases: CanvasIndexEntry[];
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
  onCreate: () => void;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  syncStatusById: Record<string, CanvasSyncStatus>;
  onSync: (id: string) => void;
  restoreStatus: CanvasSyncStatus;
  onRestore: () => void;
  deletedRemoteMaps: DeletedRemoteMap[];
  onLoadDeletedRemoteMaps: () => void;
  onRestoreDeletedRemoteMap: (mapId: string) => void;
  onPurgeDeletedRemoteMaps: () => void;
}

function formatUpdatedAt(updatedAt: number) {
  try {
    return new Date(updatedAt).toLocaleDateString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric' });
  } catch (_error: unknown) {
    return '';
  }
}

export function CanvasHome({
  canvases,
  theme,
  onChangeTheme,
  onCreate,
  onOpen,
  onRename,
  onDelete,
  syncStatusById,
  onSync,
  restoreStatus,
  onRestore,
  deletedRemoteMaps,
  onLoadDeletedRemoteMaps,
  onRestoreDeletedRemoteMap,
  onPurgeDeletedRemoteMaps,
}: CanvasHomeProps) {
  return (
    <div className="studio-shell" data-theme={theme} style={{ ...cssVars, ...colorVarsForTheme(theme) }}>
      <header className="top-bar">
        <div className="brand">IdeaMap Studio</div>
        <div className="project-title">AI思考キャンバス一覧</div>
        <label className="theme-select" style={{ marginLeft: 'auto' }}>
          <span className="theme-select-label">テーマ</span>
          <select aria-label="カラーテーマ" value={theme} onChange={(event) => onChangeTheme(event.target.value as ThemeId)}>
            {THEMES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      </header>

      <main className="canvas-home" aria-label="AI思考キャンバス一覧">
        <div className="canvas-home-head">
          <h1 className="canvas-home-title">AI思考キャンバス</h1>
          <div className="canvas-home-actions">
            <button type="button" className="secondary-action" disabled={restoreStatus === 'syncing'} onClick={onRestore}>
              DBから復元
            </button>
            <button type="button" className="secondary-action" disabled={restoreStatus === 'syncing'} onClick={onLoadDeletedRemoteMaps}>
              削除済みDB
            </button>
            <button type="button" className="secondary-action danger" disabled={restoreStatus === 'syncing' || deletedRemoteMaps.length === 0} onClick={onPurgeDeletedRemoteMaps}>
              30日超をpurge
            </button>
            <span className="canvas-home-sync-status">DB復元: {syncStatusLabel(restoreStatus)}</span>
            <button type="button" className="primary-action" onClick={onCreate}>
              ＋ 事業仮説を始める
            </button>
          </div>
        </div>

        {canvases.length === 0 ? (
          <p className="canvas-home-empty">
            まだAI思考キャンバスはありません。最初の事業仮説を始めましょう。
          </p>
        ) : (
          <ul className="canvas-home-grid" aria-label="キャンバスカード一覧">
            {canvases.map((canvas) => (
              <li key={canvas.id}>
                <CanvasCard
                  canvas={canvas}
                  syncStatus={syncStatusById[canvas.id] ?? (canvas.remoteMapId ? 'synced' : 'idle')}
                  onOpen={onOpen}
                  onRename={onRename}
                  onDelete={onDelete}
                  onSync={onSync}
                />
              </li>
            ))}
          </ul>
        )}
        {deletedRemoteMaps.length > 0 ? (
          <section className="canvas-home-deleted" aria-label="削除済みDBキャンバス">
            <h2 className="canvas-home-subtitle">削除済みDB</h2>
            <ul className="canvas-home-grid">
              {deletedRemoteMaps.map((map) => (
                <li key={map.remote.mapId}>
                  <article className="canvas-card">
                    <span className="canvas-card-open">
                      <span className="canvas-card-name">{map.title}</span>
                      <span className="canvas-card-meta">更新 {formatUpdatedAt(map.updatedAt)}</span>
                    </span>
                    <div className="canvas-card-actions">
                      <button type="button" className="secondary-action" onClick={() => onRestoreDeletedRemoteMap(map.remote.mapId)}>
                        復元
                      </button>
                    </div>
                  </article>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </main>
    </div>
  );
}

function CanvasCard({
  canvas,
  onOpen,
  onRename,
  onDelete,
  onSync,
  syncStatus,
}: {
  canvas: CanvasIndexEntry;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  onSync: (id: string) => void;
  syncStatus: CanvasSyncStatus;
}) {
  // A card is either viewing, renaming (inline input), or confirming a delete — only one at a time.
  const [editMode, setEditMode] = useState<'view' | 'rename' | 'confirm-delete'>('view');
  const [draftTitle, setDraftTitle] = useState(canvas.title);

  function handleRenameSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = draftTitle.trim();
    if (next) onRename(canvas.id, next);
    setEditMode('view');
  }

  if (editMode === 'rename') {
    return (
      <form className="canvas-card canvas-card-editing" onSubmit={handleRenameSubmit} aria-label={`${canvas.title} の名前を変更`}>
        <label className="canvas-card-rename-label" htmlFor={`rename-${canvas.id}`}>
          新しいタイトル
        </label>
        <input
          id={`rename-${canvas.id}`}
          className="canvas-card-rename-input"
          value={draftTitle}
          onChange={(event) => setDraftTitle(event.target.value)}
          autoFocus
        />
        <div className="canvas-card-actions">
          <button type="submit" className="primary-action" disabled={draftTitle.trim().length === 0}>
            保存
          </button>
          <button
            type="button"
            className="secondary-action"
            onClick={() => {
              setDraftTitle(canvas.title);
              setEditMode('view');
            }}
          >
            キャンセル
          </button>
        </div>
      </form>
    );
  }

  return (
    <article className="canvas-card">
      <button type="button" className="canvas-card-open" aria-label={`${canvas.title} を開く`} onClick={() => onOpen(canvas.id)}>
        <span className="canvas-card-name">{canvas.title}</span>
        <span className="canvas-card-meta">
          {canvas.nodeCount}正式ノード ・ 更新 {formatUpdatedAt(canvas.updatedAt)}
        </span>
        <span className="canvas-card-meta">DB: {syncStatusLabel(syncStatus)}</span>
      </button>

      {editMode === 'confirm-delete' ? (
        <div className="canvas-card-actions" role="group" aria-label={`${canvas.title} を削除しますか`}>
          <span className="canvas-card-confirm-text">削除しますか？</span>
          <button type="button" className="secondary-action danger" onClick={() => onDelete(canvas.id)}>
            削除する
          </button>
          <button type="button" className="secondary-action" onClick={() => setEditMode('view')}>
            キャンセル
          </button>
        </div>
      ) : (
        <div className="canvas-card-actions">
          <button
            type="button"
            className="secondary-action"
            disabled={syncStatus === 'syncing'}
            onClick={() => onSync(canvas.id)}
          >
            {canvas.remoteMapId ? 'DB再同期' : 'DB同期'}
          </button>
          <button
            type="button"
            className="secondary-action"
            onClick={() => {
              setDraftTitle(canvas.title);
              setEditMode('rename');
            }}
          >
            名前変更
          </button>
          <button type="button" className="secondary-action" onClick={() => setEditMode('confirm-delete')}>
            削除
          </button>
        </div>
      )}
    </article>
  );
}

function syncStatusLabel(status: CanvasSyncStatus) {
  switch (status) {
    case 'syncing':
      return '同期中';
    case 'synced':
      return '同期済み';
    case 'failed':
      return '同期失敗';
    case 'conflict':
      return '競合';
    case 'unconfigured':
      return 'API未設定';
    case 'idle':
      return '未同期';
  }
}
