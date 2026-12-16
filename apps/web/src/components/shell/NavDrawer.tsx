import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { displayFilters, type DisplayFilterId } from '../../data/constants';
import type { IdeaNode, NodeComment } from '../../domain/types';
import { ancestorIds, buildTree, outlineOrder } from '../../domain/treeStructure';
import { THEMES, type ThemeId } from '../../theme/themes';

export type DrawerKind = 'search' | 'memo' | 'settings';
export type SettingsPanelChoice = 'detail' | 'mini' | 'closed';

interface NavDrawerProps {
  kind: DrawerKind;
  nodes: IdeaNode[];
  selectedNodeId: string;
  selectedNodeLabel: string;
  selectedNodeComments: NodeComment[];
  theme: ThemeId;
  displayFilter: DisplayFilterId;
  showNodeDetails: boolean;
  panelChoice: SettingsPanelChoice;
  onSelectNode: (nodeId: string) => void;
  onAddNodeComment: (body: string) => boolean;
  onEditNodeComment: (id: string, body: string) => boolean;
  onDeleteNodeComment: (id: string) => boolean;
  onChangeTheme: (theme: ThemeId) => void;
  onSelectDisplayFilter: (filter: DisplayFilterId) => void;
  onToggleNodeDetails: () => void;
  onSelectPanelChoice: (choice: SettingsPanelChoice) => void;
  onClose: () => void;
}

const DRAWER_TITLES: Record<DrawerKind, string> = {
  search: 'アウトライン',
  memo: '選択ノードのメモ',
  settings: '設定',
};

export function NavDrawer({
  kind,
  nodes,
  selectedNodeId,
  selectedNodeLabel,
  selectedNodeComments,
  theme,
  displayFilter,
  showNodeDetails,
  panelChoice,
  onSelectNode,
  onAddNodeComment,
  onEditNodeComment,
  onDeleteNodeComment,
  onChangeTheme,
  onSelectDisplayFilter,
  onToggleNodeDetails,
  onSelectPanelChoice,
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

      {kind === 'search' ? <SearchDrawer nodes={nodes} selectedNodeId={selectedNodeId} onSelectNode={onSelectNode} onClose={onClose} /> : null}
      {kind === 'memo' ? (
        <MemoDrawer
          selectedNodeLabel={selectedNodeLabel}
          selectedNodeComments={selectedNodeComments}
          onAddNodeComment={onAddNodeComment}
          onEditNodeComment={onEditNodeComment}
          onDeleteNodeComment={onDeleteNodeComment}
        />
      ) : null}
      {kind === 'settings' ? (
        <SettingsDrawer
          theme={theme}
          displayFilter={displayFilter}
          showNodeDetails={showNodeDetails}
          panelChoice={panelChoice}
          onChangeTheme={onChangeTheme}
          onSelectDisplayFilter={onSelectDisplayFilter}
          onToggleNodeDetails={onToggleNodeDetails}
          onSelectPanelChoice={onSelectPanelChoice}
        />
      ) : null}
    </aside>
  );
}

function SearchDrawer({
  nodes,
  selectedNodeId,
  onSelectNode,
  onClose,
}: {
  nodes: IdeaNode[];
  selectedNodeId: string;
  onSelectNode: (nodeId: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const trimmed = query.trim().toLocaleLowerCase();
  const results = useMemo(() => {
    const tree = buildTree(nodes);
    const entries = outlineOrder(tree).map((id) => ({
      node: tree.nodeById.get(id)!,
      depth: tree.depthOf.get(id) ?? 0,
      path: ancestorIds(tree, id).map((ancestor) => tree.nodeById.get(ancestor)!.label).join(' › '),
    }));
    if (!trimmed) return entries;
    return entries.filter(
      ({ node }) =>
        node.label.toLocaleLowerCase().includes(trimmed) ||
        (node.description?.toLocaleLowerCase().includes(trimmed) ?? false),
    );
  }, [nodes, trimmed]);

  return (
    <div className="nav-drawer-body">
      <input
        type="search"
        className="nav-drawer-search"
        aria-label="ノードを検索"
        placeholder="ノード名や概要で検索"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        autoFocus
      />
      {results.length === 0 ? (
        <p className="nav-drawer-empty">一致するノードがありません。</p>
      ) : (
        <ul className="nav-drawer-results" aria-label={trimmed ? '検索結果' : 'アウトライン'} data-outline={trimmed ? undefined : 'true'}>
          {results.map(({ node, depth, path }) => (
            <li key={node.id} style={trimmed ? undefined : { paddingInlineStart: `${Math.min(depth, 6) * 14}px` }}>
              <button
                type="button"
                className="nav-drawer-result"
                aria-current={node.id === selectedNodeId ? 'true' : undefined}
                onClick={() => {
                  onSelectNode(node.id);
                  onClose();
                }}
              >
                <span className="nav-drawer-result-label">{node.label}</span>
                {trimmed && path ? <span className="nav-drawer-result-desc">{path}</span> : null}
                {trimmed && node.description ? <span className="nav-drawer-result-desc">{node.description}</span> : null}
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
  onEditNodeComment,
  onDeleteNodeComment,
}: {
  selectedNodeLabel: string;
  selectedNodeComments: NodeComment[];
  onAddNodeComment: (body: string) => boolean;
  onEditNodeComment: (id: string, body: string) => boolean;
  onDeleteNodeComment: (id: string) => boolean;
}) {
  const [draft, setDraft] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [notice, setNotice] = useState('');

  // Cancel an in-progress edit when its target comment leaves the visible set — e.g. the user
  // selects another node (comments swap to that node's) or the comment is deleted. Without this,
  // the stale edit box would silently resurface pre-filled when the original node is re-selected.
  useEffect(() => {
    if (editingId && !selectedNodeComments.some((comment) => comment.id === editingId)) {
      setEditingId(null);
      setEditValue('');
    }
  }, [editingId, selectedNodeComments]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (onAddNodeComment(draft)) {
      setDraft('');
      setNotice('');
    }
  }

  function handleDelete(id: string) {
    // Deletion is a regular document edit, so the canvas undo restores it; say so right where it happened.
    if (onDeleteNodeComment(id)) setNotice('メモを削除しました。キャンバスの「元に戻す」(⌘/Ctrl+Z) で復元できます。');
  }

  function handleStartEdit(id: string, currentBody: string) {
    setEditingId(id);
    setEditValue(currentBody);
  }

  function handleCancelEdit() {
    setEditingId(null);
    setEditValue('');
  }

  function handleSaveEdit(id: string) {
    if (onEditNodeComment(id, editValue)) {
      setEditingId(null);
      setEditValue('');
    }
  }

  return (
    <div className="nav-drawer-body">
      <p className="nav-drawer-context">対象: {selectedNodeLabel}</p>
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
      <p className="nav-drawer-status" role="status">{notice}</p>
      {selectedNodeComments.length === 0 ? (
        <p className="nav-drawer-empty">このノードのメモはまだありません。</p>
      ) : (
        <ul className="nav-drawer-memo-list" aria-label="メモ一覧">
          {selectedNodeComments.map((comment) => {
            const isEditing = editingId === comment.id;
            return (
              <li key={comment.id} className={`nav-drawer-memo-item${isEditing ? ' editing' : ''}`}>
                {isEditing ? (
                  <div className="nav-drawer-memo-edit-container">
                    <textarea
                      className="nav-drawer-memo-edit-input"
                      rows={2}
                      value={editValue}
                      onChange={(event) => setEditValue(event.target.value)}
                      autoFocus
                    />
                    <div className="nav-drawer-memo-edit-actions">
                      <button
                        type="button"
                        className="secondary-action"
                        onClick={handleCancelEdit}
                      >
                        キャンセル
                      </button>
                      <button
                        type="button"
                        className="primary-action"
                        disabled={editValue.trim().length === 0}
                        onClick={() => handleSaveEdit(comment.id)}
                      >
                        保存
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="nav-drawer-memo-header">
                      <p className="nav-drawer-memo-body">{comment.body}</p>
                      {comment.scope === 'local_note' && (
                        <div className="nav-drawer-memo-actions">
                          <button
                            type="button"
                            className="nav-drawer-memo-btn edit-btn"
                            aria-label="メモを編集"
                            onClick={() => handleStartEdit(comment.id, comment.body)}
                          >
                            ✏️
                          </button>
                          <button
                            type="button"
                            className="nav-drawer-memo-btn delete-btn"
                            aria-label="メモを削除"
                            onClick={() => handleDelete(comment.id)}
                          >
                            🗑
                          </button>
                        </div>
                      )}
                    </div>
                    <span className="nav-drawer-memo-meta">{comment.createdAtLabel}</span>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function SettingsDrawer({
  theme,
  displayFilter,
  showNodeDetails,
  panelChoice,
  onChangeTheme,
  onSelectDisplayFilter,
  onToggleNodeDetails,
  onSelectPanelChoice,
}: {
  theme: ThemeId;
  displayFilter: DisplayFilterId;
  showNodeDetails: boolean;
  panelChoice: SettingsPanelChoice;
  onChangeTheme: (theme: ThemeId) => void;
  onSelectDisplayFilter: (filter: DisplayFilterId) => void;
  onToggleNodeDetails: () => void;
  onSelectPanelChoice: (choice: SettingsPanelChoice) => void;
}) {
  return (
    <div className="nav-drawer-body">
      <section className="settings-section" aria-labelledby="settings-workspace-title">
        <h3 id="settings-workspace-title">作業環境</h3>
        <label className="settings-field">
          <span>カラーテーマ</span>
          <select aria-label="設定 カラーテーマ" value={theme} onChange={(event) => onChangeTheme(event.target.value as ThemeId)}>
            {THEMES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section className="settings-section" aria-labelledby="settings-display-title">
        <h3 id="settings-display-title">マップの表示</h3>
        <div className="settings-button-grid" role="group" aria-label="設定 表示する階層">
          {displayFilters.map((item) => (
            <button
              key={item.id}
              type="button"
              className={displayFilter === item.id ? 'settings-choice active' : 'settings-choice'}
              aria-pressed={displayFilter === item.id}
              title={item.description}
              onClick={() => onSelectDisplayFilter(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="settings-button-grid" role="group" aria-label="設定 ノード内容">
          <button
            type="button"
            className={showNodeDetails ? 'settings-choice active' : 'settings-choice'}
            aria-pressed={showNodeDetails}
            onClick={onToggleNodeDetails}
          >
            詳細を表示
          </button>
        </div>
      </section>

      <section className="settings-section" aria-labelledby="settings-panel-title">
        <h3 id="settings-panel-title">パネル</h3>
        <div className="settings-button-grid" role="group" aria-label="設定 右パネル">
          {[
            { id: 'detail', label: '詳細' },
            { id: 'mini', label: 'ミニ' },
            { id: 'closed', label: '閉じる' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              className={panelChoice === item.id ? 'settings-choice active' : 'settings-choice'}
              aria-pressed={panelChoice === item.id}
              onClick={() => onSelectPanelChoice(item.id as SettingsPanelChoice)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </section>

    </div>
  );
}
