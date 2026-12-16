import { useState, type FormEvent } from 'react';
import type { CanvasIndexEntry, CanvasSyncStatus } from '../../state/useCanvasLibrary';
import { cssVars } from '../../theme/cssVars';
import { THEMES, colorVarsForTheme, type ThemeId } from '../../theme/themes';
import { StructureIcon } from '../shell/structureViews';
import { syncStatusLabel } from '../syncStatusLabel';

interface CanvasHomeProps {
  canvases: CanvasIndexEntry[];
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
  onCreate: () => void;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  syncStatusById: Record<string, CanvasSyncStatus>;
  canCreate: boolean;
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
  canCreate,
}: CanvasHomeProps) {
  const [deletedTitle, setDeletedTitle] = useState<string | null>(null);
  const libraryStatus = syncStatusById.__library;
  const isCreating = libraryStatus === 'syncing';
  const createDisabled = !canCreate || isCreating;
  const libraryMessage = libraryStatusMessage(libraryStatus, canCreate);
  // Library problems take precedence; otherwise confirm the last deletion (the card itself is gone).
  const statusMessage = libraryMessage || (deletedTitle ? `「${deletedTitle}」を削除しました。` : '');

  return (
    <div className="studio-shell" data-theme={theme} style={{ ...cssVars, ...colorVarsForTheme(theme) }}>
      <header className="top-bar">
        <div className="brand">MyBrain</div>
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

      <main className="canvas-home" aria-label="思考キャンバス一覧">
        <div className="canvas-home-head">
          <div>
            <h1 className="canvas-home-title">マップ一覧</h1>
            <p className="canvas-home-lead">マインドマップで広げ、ロジックツリーで分けて、考えを整理します。</p>
          </div>
          <div className="canvas-home-actions">
            <button type="button" className="primary-action" onClick={onCreate} disabled={createDisabled} aria-busy={isCreating}>
              {isCreating ? '作成中...' : '＋ 新しいマップを作る'}
            </button>
          </div>
        </div>
        {statusMessage ? <p className="canvas-home-status" role="status">{statusMessage}</p> : null}

        {canvases.length === 0 ? (
          <div className="canvas-home-empty">
            <div className="canvas-home-empty-views" aria-hidden="true">
              <StructureIcon id="mindmap" size={72} />
              <StructureIcon id="logic" size={72} />
            </div>
            <p>まだマップはありません。考えたいテーマを1つ書くところから始めましょう。</p>
          </div>
        ) : (
          <ul className="canvas-home-grid" aria-label="キャンバスカード一覧">
            {canvases.map((canvas) => (
              <li key={canvas.id}>
                <CanvasCard
                  canvas={canvas}
                  syncStatus={syncStatusById[canvas.id] ?? (canvas.remoteMapId ? 'synced' : 'idle')}
                  onOpen={onOpen}
                  onRename={onRename}
                  onDelete={(id) => {
                    setDeletedTitle(canvas.title);
                    onDelete(id);
                  }}
                />
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}

function libraryStatusMessage(status: CanvasSyncStatus | undefined, canCreate: boolean): string {
  if (!canCreate || status === 'unconfigured') return 'ローカルDBに接続できません。デスクトップアプリを再起動してください。';
  if (status === 'failed') return 'キャンバスを作成できませんでした。ローカルDBの起動状態を確認して、もう一度試してください。';
  if (status === 'syncing') return 'キャンバスを作成しています。';
  return '';
}

function CanvasCard({
  canvas,
  onOpen,
  onRename,
  onDelete,
  syncStatus,
}: {
  canvas: CanvasIndexEntry;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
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
          {canvas.nodeCount}ノード ・ 更新 {formatUpdatedAt(canvas.updatedAt)}
        </span>
        <span className="canvas-card-meta">同期: {syncStatusLabel(syncStatus)}</span>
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
