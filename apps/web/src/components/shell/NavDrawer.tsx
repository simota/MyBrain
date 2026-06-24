import { useMemo, useState, type FormEvent } from 'react';
import { displayFilters, type DisplayFilterId } from '../../data/constants';
import type { IdeaNode, NodeComment } from '../../domain/types';
import { THEMES, type ThemeId } from '../../theme/themes';

export type DrawerKind = 'search' | 'memo' | 'settings';
export type SettingsPanelChoice = 'detail' | 'mini' | 'closed';

interface NavDrawerProps {
  kind: DrawerKind;
  nodes: IdeaNode[];
  selectedNodeLabel: string;
  selectedNodeComments: NodeComment[];
  theme: ThemeId;
  displayFilter: DisplayFilterId;
  showNodeDetails: boolean;
  panelChoice: SettingsPanelChoice;
  onSelectNode: (nodeId: string) => void;
  onAddNodeComment: (body: string) => boolean;
  onChangeTheme: (theme: ThemeId) => void;
  onSelectDisplayFilter: (filter: DisplayFilterId) => void;
  onToggleNodeDetails: () => void;
  onSelectPanelChoice: (choice: SettingsPanelChoice) => void;
  onClose: () => void;
}

const DRAWER_TITLES: Record<DrawerKind, string> = {
  search: '思考実験を検索',
  memo: '選択実験案メモ',
  settings: '設定',
};

export function NavDrawer({
  kind,
  nodes,
  selectedNodeLabel,
  selectedNodeComments,
  theme,
  displayFilter,
  showNodeDetails,
  panelChoice,
  onSelectNode,
  onAddNodeComment,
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

      {kind === 'search' ? <SearchDrawer nodes={nodes} onSelectNode={onSelectNode} onClose={onClose} /> : null}
      {kind === 'memo' ? (
        <MemoDrawer
          selectedNodeLabel={selectedNodeLabel}
          selectedNodeComments={selectedNodeComments}
          onAddNodeComment={onAddNodeComment}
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
        aria-label="思考実験検索キーワード"
        placeholder="実験案名で検索"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        autoFocus
      />
      {results.length === 0 ? (
        <p className="nav-drawer-empty">一致する思考実験がありません。</p>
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
      <p className="nav-drawer-context">対象実験案: {selectedNodeLabel}</p>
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
        <p className="nav-drawer-empty">この実験案のメモはまだありません。</p>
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
        <h3 id="settings-display-title">思考キャンバス表示</h3>
        <div className="settings-button-grid" role="group" aria-label="設定 表示フィルター">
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
            内容を表示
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

      <section className="settings-section" aria-labelledby="settings-shortcuts-title">
        <h3 id="settings-shortcuts-title">ショートカット</h3>
        <p className="nav-drawer-note">ショートカットヘルプは ? キーで開きます。</p>
      </section>

      <section className="settings-section" aria-labelledby="settings-boundary-title">
        <h3 id="settings-boundary-title">この画面で扱わないこと</h3>
        <p className="nav-drawer-note">保存/同期、API、アカウント、課金、権限、データ削除は初期設定画面では操作しません。</p>
      </section>
    </div>
  );
}
