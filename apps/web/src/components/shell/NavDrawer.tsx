import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { displayFilters, type DisplayFilterId } from '../../data/constants';
import type { IdeaNode, NodeComment } from '../../domain/types';
import { ancestorIds, buildTree, outlineOrder } from '../../domain/treeStructure';
import { commentTimeLabel } from '../../domain/commentTime';
import { CanvasControlIcon } from '../canvas/CanvasControlIcon';
import { THEMES, type ThemeId } from '../../theme/themes';
import { McpSetupSection } from './McpSetupSection';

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

const PANEL_CHOICES: { id: SettingsPanelChoice; label: string; description: string }[] = [
  { id: 'detail', label: '詳細', description: '選んだノードの内容・枝・問い・本文を編集できます。' },
  { id: 'mini', label: 'ミニ', description: '選んだノードの名前だけを小さく出します。' },
  { id: 'closed', label: '隠す', description: 'マップを広く使います。P キーか「パネル」でまた開けます。' },
];

const DRAWER_TITLES: Record<DrawerKind, string> = {
  search: 'アウトラインと検索',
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
    <aside className="nav-drawer" data-covers-canvas aria-label={`${DRAWER_TITLES[kind]}ドロワー`}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}>
      <header className="nav-drawer-head">
        <h2 className="nav-drawer-title">{DRAWER_TITLES[kind]}</h2>
        <button type="button" className="nav-drawer-close" aria-label="ドロワーを閉じる" onClick={onClose}>
          <CanvasControlIcon id="close" />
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

function normalizeSearch(value: string) {
  return value.normalize('NFKC').toLowerCase();
}

function highlightMatch(value: string, query: string, offset: number, clip: boolean) {
  // Compatibility characters can expand or contract, shifting the match in the original string.
  const end = offset + query.length;
  const source = normalizeSearch(value.slice(offset, end)) === query ? value : normalizeSearch(value);
  const before = source.slice(0, offset);
  const after = source.slice(end);
  return (
    <>
      {clip && before.length > 18 ? '…' + before.slice(-18).replace(/^[\uDC00-\uDFFF]/, '') : before}
      <mark>{source.slice(offset, end)}</mark>
      {clip && after.length > 42 ? after.slice(0, 42).replace(/[\uD800-\uDBFF]$/, '') + '…' : after}
    </>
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
  const trimmed = normalizeSearch(query.trim());
  const entries = useMemo(() => {
    const tree = buildTree(nodes);
    return outlineOrder(tree).map((id) => {
      const node = tree.nodeById.get(id)!;
      return {
        node,
        depth: tree.depthOf.get(id) ?? 0,
        path: ancestorIds(tree, id).map((ancestor) => tree.nodeById.get(ancestor)!.label).join(' › '),
        fields: [node.label, node.displayLabel, node.description, ...(node.subitems ?? []), node.markdownContent?.body]
          .filter((value): value is string => !!value)
          .map((value) => ({ value, normalized: normalizeSearch(value) })),
      };
    });
  }, [nodes]);
  const results = useMemo(() => entries.flatMap((entry) => {
    const match = entry.fields.find(({ normalized }) => normalized.includes(trimmed));
    if (!match) return [];
    const offset = match.normalized.indexOf(trimmed);
    const inTitle = match === entry.fields[0];
    const highlighted = trimmed && highlightMatch(match.value, trimmed, offset, !inTitle);
    const label = inTitle && highlighted ? highlighted : entry.node.label;
    const excerpt = inTitle ? entry.node.description : highlighted;
    return [{ ...entry, label, excerpt, rank: inTitle ? (offset === 0 ? 0 : 1) : 2 }];
  }).sort((a, b) => a.rank - b.rank), [entries, trimmed]);

  function choose(id: string) {
    onSelectNode(id);
    onClose();
  }

  return (
    <div className="nav-drawer-body node-search" onKeyDown={(event) => {
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (event.key === 'Enter' && event.target instanceof HTMLInputElement && results.length) {
        event.preventDefault();
        choose(results[0].node.id);
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('input, .nav-drawer-result'));
      const index = controls.indexOf(event.target as HTMLElement);
      controls[(index + (event.key === 'ArrowDown' ? 1 : -1) + controls.length) % controls.length]?.focus();
    }}>
      <input
        type="search"
        className="nav-drawer-search"
        aria-label="ノードを検索"
        placeholder="名前・概要・本文を検索"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        autoFocus
      />
      <div className="search-summary">
        <span role="status">{trimmed ? `${results.length}件の一致` : `${entries.length}ノード`}</span>
        <span>↑ ↓ 選択　↵ 移動</span>
      </div>
      {results.length === 0 ? (
        <p className="nav-drawer-empty">「{query.trim()}」に一致するノードがありません。別の言葉や短い言葉で試してください。</p>
      ) : (
        <ul className="nav-drawer-results" aria-label={trimmed ? '検索結果' : 'アウトライン'} data-outline={trimmed ? undefined : 'true'}>
          {results.map(({ node, label, depth, path, excerpt }) => (
            <li key={node.id} style={trimmed ? undefined : { paddingInlineStart: `${Math.min(depth, 6) * 14}px` }}>
              <button
                type="button"
                className="nav-drawer-result"
                aria-current={node.id === selectedNodeId ? 'true' : undefined}
                onClick={() => choose(node.id)}
              >
                <span className="nav-drawer-result-label">{label}</span>
                {trimmed && path ? <span className="nav-drawer-result-desc">{path}</span> : null}
                {trimmed && excerpt ? <span className="nav-drawer-result-desc">{excerpt}</span> : null}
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
    if (onDeleteNodeComment(id)) setNotice('メモを削除しました。マップの「元に戻す」(⌘/Ctrl+Z) で復元できます。');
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
                      aria-label="メモを編集"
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
                            <CanvasControlIcon id="edit" />
                          </button>
                          <button
                            type="button"
                            className="nav-drawer-memo-btn delete-btn"
                            aria-label="メモを削除"
                            onClick={() => handleDelete(comment.id)}
                          >
                            <CanvasControlIcon id="delete" />
                          </button>
                        </div>
                      )}
                    </div>
                    <span className="nav-drawer-memo-meta">{commentTimeLabel(comment)}</span>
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
        <div className="settings-field">
          <span id="settings-depth-label">表示する階層</span>
          <div className="settings-segmented" role="group" aria-label="設定 表示する階層">
            {displayFilters.map((item) => (
              <button
                key={item.id}
                type="button"
                className={displayFilter === item.id ? 'settings-choice active' : 'settings-choice'}
                aria-pressed={displayFilter === item.id}
                aria-describedby="settings-depth-note"
                onClick={() => onSelectDisplayFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <p className="settings-note" id="settings-depth-note">
            {displayFilters.find((item) => item.id === displayFilter)?.description}
          </p>
        </div>
        <label className="settings-check">
          <input type="checkbox" checked={showNodeDetails} onChange={onToggleNodeDetails} />
          <span>
            <span className="settings-check-label">詳細を表示</span>
            <span className="settings-note">カードに概要・詳細項目・本文の冒頭を出します。</span>
          </span>
        </label>
      </section>

      <section className="settings-section" aria-labelledby="settings-panel-title">
        <h3 id="settings-panel-title">Thinkingパネル</h3>
        <div className="settings-field">
          <span>右側のパネル</span>
          <div className="settings-segmented" role="group" aria-label="設定 右パネル">
            {PANEL_CHOICES.map((item) => (
              <button
                key={item.id}
                type="button"
                className={panelChoice === item.id ? 'settings-choice active' : 'settings-choice'}
                aria-pressed={panelChoice === item.id}
                aria-describedby="settings-panel-note"
                onClick={() => onSelectPanelChoice(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <p className="settings-note" id="settings-panel-note">
            {PANEL_CHOICES.find((item) => item.id === panelChoice)?.description}
          </p>
        </div>
      </section>

      <McpSetupSection />
    </div>
  );
}
