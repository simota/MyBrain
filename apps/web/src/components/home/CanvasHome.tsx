import { useState, type FormEvent } from 'react';
import type { CanvasIndexEntry, CanvasSyncStatus } from '../../state/useCanvasLibrary';
import { cssVars } from '../../theme/cssVars';
import { THEMES, colorVarsForTheme, type ThemeId } from '../../theme/themes';
import { ThoughtMark } from '../shell/ThoughtMark';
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
    <div className="studio-shell library" data-theme={theme} style={{ ...cssVars, ...colorVarsForTheme(theme) }}>
      <header className="top-bar">
        <div className="brand"><ThoughtMark />MyBrain</div>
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
      </header>

      <main className="canvas-home" aria-label="思考キャンバス一覧">
        {canvases.length === 0 && <ThoughtIllustration />}
        <div className="canvas-home-head">
          <div>
            <h1 className="canvas-home-title">{canvases.length ? 'マップ一覧' : '何を考えたいですか？'}</h1>
            <p className="canvas-home-lead">{canvases.length
              ? 'マインドマップで広げ、ロジックツリーで分けて、考えを整理します。'
              : 'まだマップはありません。考えたいテーマを1つ書くところから始めましょう。'}</p>
          </div>
          <div className="canvas-home-actions">
            <button type="button" className="primary-action" onClick={onCreate} disabled={createDisabled} aria-busy={isCreating}>
              {isCreating ? '作成中...' : '＋ 新しいマップを作る'}
            </button>
          </div>
        </div>
        {statusMessage ? <p className="canvas-home-status" role="status">{statusMessage}</p> : null}

        {canvases.length > 0 && (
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

function ThoughtIllustration() {
  return (
    <div className="thought-art" aria-hidden="true">
      <svg viewBox="-480 -145 960 290" fill="none">
        {[-1, 1].map((side) => (
          <g key={side} transform={`scale(${side} ${side})`}>
            {Array.from({ length: 32 }, (_, i) => (
              <path key={i} stroke="currentColor" opacity={0.14 + i * 0.012}
                d={`M0 0 C150 ${-12 + i * 2} 150 ${-190 + i * 9} 295 ${-72 + i * 3} S430 ${50 - i * 4} 510 0`} />
            ))}
            <g stroke="currentColor" strokeWidth="1.5" className="thought-branches">
              <path d="M40 0 C142 0 94 89 202 89 H288 M144 74 C197 108 193 29 252 29 H359 M40 0 C112 0 106 -102 172 -102 H228" />
              {[[288, 89], [359, 29], [228, -102], [144, 74]].map(([x, y]) => (
                <circle key={x} cx={x} cy={y} r="6" fill="var(--color-surface)" strokeWidth="3" />
              ))}
            </g>
          </g>
        ))}
      </svg>
      <span><ThoughtMark /></span>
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
        <svg className="card-art" viewBox="0 0 320 96" preserveAspectRatio="none" fill="none" aria-hidden="true">
          {Array.from({ length: 16 }, (_, i) => (
            <path key={i} stroke="currentColor" opacity={0.18 + i * 0.025}
              d={`M-10 ${76 - i * 4} C90 ${-80 + i * 6} 180 ${190 - i * 5 - canvas.nodeCount % 50} 330 ${12 + i * 4}`} />
          ))}
        </svg>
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
