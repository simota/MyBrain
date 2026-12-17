import { useEffect, useRef, useState, type FormEvent } from 'react';
import { DRAFT_LIMITS, withinTextLimit } from '../../domain/draftValidation';
import { GrowingTextarea } from '../GrowingTextarea';
import { ImportMapButton, type ImportNotice } from '../ImportMapButton';
import type { CanvasImportResult } from '../../state/useCanvasLibrary';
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
  onImport: (value: unknown) => CanvasImportResult | Promise<CanvasImportResult>;
  branchPreview?: (id: string) => BranchPreview | null;
  // The saved maps could not be listed: what is shown is only what this device holds.
  remoteUnavailable?: boolean;
}

interface BranchPreview {
  labels: string[];
  total: number;
  // Saved before its theme was written (older versions stored maps from the "new map" form).
  unstarted?: boolean;
}

// From this many maps on, looking through the cards takes longer than typing a word.
const SEARCHABLE_FROM = 7;

function formatUpdatedAt(updatedAt: number, now = new Date()) {
  const date = new Date(updatedAt);
  if (Number.isNaN(date.getTime())) return '';
  const time = date.toLocaleTimeString('ja-JP', { hour: 'numeric', minute: '2-digit' });
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return `今日 ${time}`;
  if (date.toDateString() === yesterday.toDateString()) return `昨日 ${time}`;
  return date.toLocaleDateString('ja-JP', {
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }), month: 'long', day: 'numeric',
  });
}

const normalizeTitle = (value: string) => value.normalize('NFKC').toLowerCase();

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
  onImport,
  branchPreview,
  remoteUnavailable = false,
}: CanvasHomeProps) {
  const [importNotice, setImportNotice] = useState<ImportNotice | null>(null);
  const [query, setQuery] = useState('');
  const searchable = canvases.length >= SEARCHABLE_FROM;
  const word = searchable ? normalizeTitle(query.trim()) : '';
  const shown = word ? canvases.filter((canvas) => normalizeTitle(canvas.title).includes(word)) : canvases;
  const [deletedTitle, setDeletedTitle] = useState<string | null>(null);
  const libraryStatus = syncStatusById.__library;
  const isCreating = libraryStatus === 'syncing';
  const createDisabled = !canCreate || isCreating;
  const libraryMessage = libraryStatusMessage(libraryStatus, canCreate);
  // Library problems take precedence; otherwise confirm the last deletion (the card itself is gone).
  const statusMessage = libraryMessage || (deletedTitle ? `「${deletedTitle}」を削除しました。` : '');
  const offlineMessage = remoteUnavailable && !libraryMessage
    ? (canvases.length
      ? '保存先につながりません。この端末にあるマップだけを表示しています。つながりしだい、ほかのマップも読み込みます。'
      : '保存先につながらないため、保存済みのマップを読み込めていません。つながりしだい、ここに表示します。')
    : '';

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
              : remoteUnavailable
                ? 'この端末にはまだマップがありません。新しいマップは今すぐ作れます。'
                : 'まだマップはありません。考えたいテーマを1つ書くところから始めましょう。'}</p>
          </div>
          <div className="canvas-home-actions">
            <button type="button" className="primary-action" onClick={onCreate} disabled={createDisabled} aria-busy={isCreating}>
              {isCreating ? '作成中...' : '＋ 新しいマップを作る'}
            </button>
            <ImportMapButton onImport={onImport} onNotice={setImportNotice} disabled={createDisabled} />
          </div>
        </div>
        {importNotice?.tone === 'error' ? <p className="canvas-home-status" data-tone="error" role="alert">{importNotice.text}</p> : null}
        {statusMessage ? <p className="canvas-home-status" role="status">{statusMessage}</p> : null}
        {offlineMessage ? <p className="canvas-home-status" data-tone="warning" role="status">{offlineMessage}</p> : null}

        {searchable ? (
          <div className="canvas-home-search">
            <input type="search" aria-label="マップを名前で探す" placeholder="マップを名前で探す" value={query} onChange={(event) => setQuery(event.target.value)} />
            <span role="status">{word ? `${shown.length}件の一致` : `${canvases.length}件`}</span>
          </div>
        ) : null}
        {word && shown.length === 0 ? (
          <div className="canvas-home-no-match">
            <p>「{query.trim()}」を名前に含むマップはありません。</p>
            <button type="button" className="secondary-action" onClick={() => setQuery('')}>すべてのマップを表示</button>
          </div>
        ) : null}

        {shown.length > 0 && (
          <ul className="canvas-home-grid" aria-label="キャンバスカード一覧">
            {shown.map((canvas) => (
              <li key={canvas.id}>
                <CanvasCard
                  canvas={canvas}
                  branches={branchPreview?.(canvas.id) ?? null}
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
  if (status === 'failed') return 'マップを作成できませんでした。ローカルDBの起動状態を確認して、もう一度試してください。';
  if (status === 'syncing') return 'マップを作成しています。';
  return '';
}

function CanvasCard({
  canvas,
  branches,
  onOpen,
  onRename,
  onDelete,
  syncStatus,
}: {
  canvas: CanvasIndexEntry;
  branches: BranchPreview | null;
  onOpen: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  syncStatus: CanvasSyncStatus;
}) {
  // A card is either viewing, renaming (inline input), or confirming a delete — only one at a time.
  const [editMode, setEditMode] = useState<'view' | 'rename' | 'confirm-delete'>('view');
  const [draftTitle, setDraftTitle] = useState(canvas.title);
  const returnFocusTo = useRef<'rename' | 'confirm-delete' | null>(null);
  const actionsRef = useRef<HTMLDivElement>(null);

  // The pressed button is replaced while renaming or confirming; give the keyboard its place back.
  useEffect(() => {
    if (editMode !== 'view') returnFocusTo.current = editMode;
    else if (returnFocusTo.current) {
      actionsRef.current?.querySelector<HTMLElement>(`[data-action="${returnFocusTo.current}"]`)?.focus();
      returnFocusTo.current = null;
    }
  }, [editMode]);

  function cancelRename() {
    setDraftTitle(canvas.title);
    setEditMode('view');
  }

  function handleRenameSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitRename();
  }

  function submitRename() {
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
        <GrowingTextarea
          id={`rename-${canvas.id}`}
          className="canvas-card-rename-input"
          rows={1}
          singleLine
          value={draftTitle}
          onValueChange={(value) => { if (withinTextLimit(value, DRAFT_LIMITS.label)) setDraftTitle(value); }}
          onEnter={() => submitRename()}
          onKeyDown={(event) => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) cancelRename(); }}
          autoFocus
        />
        <div className="canvas-card-actions">
          <button type="submit" className="primary-action" disabled={draftTitle.trim().length === 0}>
            保存
          </button>
          <button
            type="button"
            className="secondary-action"
            onClick={cancelRename}
          >
            キャンセル
          </button>
        </div>
      </form>
    );
  }

  const name = branches?.unstarted ? 'テーマ未入力のマップ' : canvas.title;
  return (
    <article className="canvas-card">
      <button type="button" className="canvas-card-open" aria-label={`${name} を開く`} onClick={() => onOpen(canvas.id)}>
        <svg className="card-art" viewBox="0 0 320 96" preserveAspectRatio="none" fill="none" aria-hidden="true">
          {Array.from({ length: 16 }, (_, i) => (
            <path key={i} stroke="currentColor" opacity={0.18 + i * 0.025}
              d={`M-10 ${76 - i * 4} C90 ${-80 + i * 6} 180 ${190 - i * 5 - canvas.nodeCount % 50} 330 ${12 + i * 4}`} />
          ))}
        </svg>
        <span className="canvas-card-name">{name}</span>
        {branches?.unstarted ? (
          <span className="canvas-card-branch-empty">開いてテーマを書くか、不要なら削除してください。</span>
        ) : branches ? (
          <span className="canvas-card-branches">
            {branches.labels.length ? (
              <>
                <span className="visually-hidden">主な枝: </span>
                {branches.labels.map((label, index) => (
                  <span key={index} className="canvas-card-branch">{label}</span>
                ))}
                {branches.total > branches.labels.length ? (
                  <span className="canvas-card-branch-more">ほか{branches.total - branches.labels.length}本</span>
                ) : null}
              </>
            ) : <span className="canvas-card-branch-empty">まだ枝はありません</span>}
          </span>
        ) : null}
        <span className="canvas-card-meta">
          <span>{canvas.nodeCount}ノード</span>
          <span title={new Date(canvas.updatedAt).toLocaleString('ja-JP')}>{formatUpdatedAt(canvas.updatedAt)}に更新</span>
          <span className={`canvas-card-sync sync-status-${syncStatus}`}>同期: {syncStatusLabel(syncStatus)}</span>
        </span>
      </button>

      {editMode === 'confirm-delete' ? (
        <div className="canvas-card-actions" role="group" aria-label={`${name} を削除しますか`}>
          <span className="canvas-card-confirm-text">このマップを削除しますか？ 元に戻せません。</span>
          <button type="button" className="secondary-action danger" onClick={() => onDelete(canvas.id)}>
            削除する
          </button>
          <button type="button" className="secondary-action" autoFocus onClick={() => setEditMode('view')}>
            キャンセル
          </button>
        </div>
      ) : (
        <div className="canvas-card-actions" ref={actionsRef}>
          <button
            type="button"
            data-action="rename"
            className="secondary-action"
            onClick={() => {
              setDraftTitle(canvas.title);
              setEditMode('rename');
            }}
          >
            名前変更
          </button>
          <button type="button" data-action="confirm-delete" className="secondary-action" onClick={() => setEditMode('confirm-delete')}>
            削除
          </button>
        </div>
      )}
    </article>
  );
}
