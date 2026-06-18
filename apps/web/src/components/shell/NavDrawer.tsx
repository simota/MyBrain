import { useMemo, useState, type FormEvent } from 'react';
import type { IdeaNode, NodeComment } from '../../domain/types';

export type DrawerKind = 'search' | 'memo' | 'settings';

interface NavDrawerProps {
  kind: DrawerKind;
  nodes: IdeaNode[];
  selectedNodeLabel: string;
  selectedNodeComments: NodeComment[];
  onSelectNode: (nodeId: string) => void;
  onAddNodeComment: (body: string) => boolean;
  onClose: () => void;
}

const DRAWER_TITLES: Record<DrawerKind, string> = {
  search: 'ノードを検索',
  memo: 'メモ',
  settings: '設定',
};

export function NavDrawer({
  kind,
  nodes,
  selectedNodeLabel,
  selectedNodeComments,
  onSelectNode,
  onAddNodeComment,
  onClose,
}: NavDrawerProps) {
  return (
    <aside className="nav-drawer" aria-label={`${DRAWER_TITLES[kind]}ドロワー`}>
      <header className="nav-drawer-head">
        <h2 className="nav-drawer-title">{DRAWER_TITLES[kind]}</h2>
        <button type="button" className="nav-drawer-close" aria-label="ドロワーを閉じる" onClick={onClose}>
          ×
        </button>
      </header>

      {kind === 'search' ? <SearchDrawer nodes={nodes} onSelectNode={onSelectNode} onClose={onClose} /> : null}
      {kind === 'memo' ? (
        <MemoDrawer
          selectedNodeLabel={selectedNodeLabel}
          selectedNodeComments={selectedNodeComments}
          onAddNodeComment={onAddNodeComment}
        />
      ) : null}
      {kind === 'settings' ? <SettingsDrawer /> : null}
    </aside>
  );
}

function SearchDrawer({
  nodes,
  onSelectNode,
  onClose,
}: {
  nodes: IdeaNode[];
  onSelectNode: (nodeId: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const trimmed = query.trim().toLocaleLowerCase();
  const results = useMemo(() => {
    if (!trimmed) return nodes;
    return nodes.filter(
      (node) =>
        node.label.toLocaleLowerCase().includes(trimmed) ||
        (node.description?.toLocaleLowerCase().includes(trimmed) ?? false),
    );
  }, [nodes, trimmed]);

  return (
    <div className="nav-drawer-body">
      <input
        type="search"
        className="nav-drawer-search"
        aria-label="ノード検索キーワード"
        placeholder="ノード名で検索"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        autoFocus
      />
      {results.length === 0 ? (
        <p className="nav-drawer-empty">一致するノードがありません。</p>
      ) : (
        <ul className="nav-drawer-results" aria-label="検索結果">
          {results.map((node) => (
            <li key={node.id}>
              <button
                type="button"
                className="nav-drawer-result"
                onClick={() => {
                  onSelectNode(node.id);
                  onClose();
                }}
              >
                <span className="nav-drawer-result-label">{node.label}</span>
                {node.description ? <span className="nav-drawer-result-desc">{node.description}</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MemoDrawer({
  selectedNodeLabel,
  selectedNodeComments,
  onAddNodeComment,
}: {
  selectedNodeLabel: string;
  selectedNodeComments: NodeComment[];
  onAddNodeComment: (body: string) => boolean;
}) {
  const [draft, setDraft] = useState('');

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (onAddNodeComment(draft)) setDraft('');
  }

  return (
    <div className="nav-drawer-body">
      <p className="nav-drawer-context">対象ノード: {selectedNodeLabel}</p>
      <form className="nav-drawer-memo-form" onSubmit={handleSubmit}>
        <label htmlFor="nav-drawer-memo-input">メモを追加</label>
        <textarea
          id="nav-drawer-memo-input"
          rows={2}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <button type="submit" className="primary-action" disabled={draft.trim().length === 0}>
          メモを追加
        </button>
      </form>
      {selectedNodeComments.length === 0 ? (
        <p className="nav-drawer-empty">このノードのメモはまだありません。</p>
      ) : (
        <ul className="nav-drawer-memo-list" aria-label="メモ一覧">
          {selectedNodeComments.map((comment) => (
            <li key={comment.id} className="nav-drawer-memo-item">
              <p className="nav-drawer-memo-body">{comment.body}</p>
              <span className="nav-drawer-memo-meta">{comment.createdAtLabel}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SettingsDrawer() {
  return (
    <div className="nav-drawer-body">
      <p className="nav-drawer-placeholder">設定画面は今後対応予定です。</p>
      <p className="nav-drawer-note">カラーテーマの切り替えは上部バーの「テーマ」から行えます。</p>
    </div>
  );
}
