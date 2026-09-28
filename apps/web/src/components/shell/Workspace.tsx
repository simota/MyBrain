import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { MindMapCanvas } from '../canvas/MindMapCanvas';
import { NavDrawer, type DrawerKind, type SettingsPanelChoice } from './NavDrawer';
import { ThinkingPanel } from '../panel/ThinkingPanel';
import { SlimNav, type NavActiveItem, type NavSelection } from './SlimNav';
import { TopBar } from './TopBar';
import { ExportDrawer, type ImportExportResult } from './ExportDrawer';
import type { DisplayFilterId } from '../../data/constants';
import { type PersistedCanvasMeta, type RemoteSaveStatus, useIdeaMap } from '../../state/useIdeaMap';
import type { LocalIdeaMapDraft, MapChangeEvent, RemoteMapRef } from '../../lib/persistence';
import { cssVars } from '../../theme/cssVars';
import { colorVarsForTheme, type ThemeId } from '../../theme/themes';
import { preloadAutoLayoutWasm } from '../../domain/autoLayoutWasm';

function isEditableTarget(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'));
}

// Plain arrow keys navigate the selection across the tree (↑ parent, ↓ child, ←→ siblings).
const arrowKeyToDirection: Record<string, 'up' | 'down' | 'left' | 'right'> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

interface WorkspaceProps {
  initialDraft: LocalIdeaMapDraft;
  remoteMapId?: string;
  remoteRevision?: number;
  mcpMapChange?: MapChangeEvent | null;
  onPersist: (meta: PersistedCanvasMeta) => void;
  onDraftPersist: (draft: LocalIdeaMapDraft) => void;
  onRemotePersist?: (remote: RemoteMapRef) => void;
  onSync?: () => void;
  saveStatus?: RemoteSaveStatus;
  onBackToHome: () => void;
  onThemeStarted?: () => void;
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
  onImportExport: (value: unknown) => ImportExportResult | Promise<ImportExportResult>;
}

export function Workspace({ initialDraft, remoteMapId, remoteRevision, mcpMapChange, onPersist, onDraftPersist, onRemotePersist, onSync, saveStatus, onBackToHome, onThemeStarted, theme, onChangeTheme, onImportExport }: WorkspaceProps) {
  const ideaMap = useIdeaMap(undefined, { initialDraft, remoteMapId, remoteRevision, onPersist, onDraftPersist, onRemotePersist, onSync, saveStatus });
  const [themeInput, setThemeInput] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Left-rail view state: which drawer is open (null = canvas only). The rail "active" item is
  // derived from this — the open drawer wins, otherwise the canvas ('map') is active.
  const [navDrawer, setNavDrawer] = useState<DrawerKind | null>(null);
  const activeNav: NavActiveItem = navDrawer ?? 'map';
  // Right-column (Thinking Panel) collapse is ephemeral UI state, like fullscreen — collapsing it
  // hands its grid track to the canvas; a reopen affordance floats at the canvas's right edge.
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [panelState, setPanelState] = useState<'mini' | 'detail'>('detail');
  const [displayFilter, setDisplayFilter] = useState<DisplayFilterId>('all');
  const [showNodeDetails, setShowNodeDetails] = useState(true);
  const [exportOpen, setExportOpen] = useState(false);
  const [mcpChangeVisible, setMcpChangeVisible] = useState(false);
  const mcpChangeMatches = Boolean(mcpMapChange?.reason.startsWith('mcp:') && (!mcpMapChange.map_id || mcpMapChange.map_id === remoteMapId));
  const mcpChangeActive = mcpChangeMatches && mcpChangeVisible;

  useEffect(() => {
    preloadAutoLayoutWasm();
  }, []);

  useEffect(() => {
    if (!mcpChangeMatches) {
      setMcpChangeVisible(false);
      return;
    }

    setMcpChangeVisible(true);
    const timer = window.setTimeout(() => setMcpChangeVisible(false), 8000);
    return () => window.clearTimeout(timer);
  }, [mcpChangeMatches, mcpMapChange?.id, mcpMapChange?.map_id, mcpMapChange?.reason]);

  function handleNavSelect(id: NavSelection) {
    switch (id) {
      case 'add':
        // Momentary action: drop a standalone node near the canvas centre and return to the map.
        ideaMap.addNode('新規ノード', { left: '46%', top: '46%' });
        setNavDrawer(null);
        return;
      case 'map':
        // Back to the bare canvas view.
        setNavDrawer(null);
        return;
      case 'idea':
        // Momentary action: jump focus to the next idea/node so the user can hop between branches.
        ideaMap.selectNextNode();
        setNavDrawer(null);
        return;
      case 'search':
      case 'memo':
      case 'settings':
        // View/drawer toggles: clicking the active one closes it, otherwise switch drawer.
        setNavDrawer((current) => (current === id ? null : id));
        return;
    }
  }

  function handleSettingsPanelChoice(choice: SettingsPanelChoice) {
    if (choice === 'closed') {
      setPanelCollapsed(true);
      return;
    }

    setPanelState(choice);
    setPanelCollapsed(false);
  }

  function toggleFullscreen() {
    const entering = !isFullscreen;
    setIsFullscreen(entering);
    // Best-effort native fullscreen on top of the chrome-collapsing layout; guarded for
    // environments without the Fullscreen API (e.g. tests).
    try {
      if (entering) {
        document.documentElement.requestFullscreen?.();
      } else if (document.fullscreenElement) {
        document.exitFullscreen?.();
      }
    } catch {
      /* ignore — the layout-level fullscreen still applies */
    }
  }

  function handleThemeSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (ideaMap.startTheme(themeInput)) onThemeStarted?.();
  }

  function handleThemeKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;

    event.preventDefault();
    if (ideaMap.startTheme(themeInput)) onThemeStarted?.();
  }

  useEffect(() => {
    if (!ideaMap.hasStarted) return undefined;

    async function handleShortcut(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || isEditableTarget(event.target)) return;
      const active = document.activeElement;
      const insideCanvas = !active || active === document.body || active.classList.contains('map-node') || active.classList.contains('canvas');
      if (!insideCanvas) return;

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        // ⌘/Ctrl+Z undoes; adding Shift (or ⌘/Ctrl+Y) redoes.
        event.preventDefault();
        if (event.shiftKey) ideaMap.redo();
        else ideaMap.undo();
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        ideaMap.redo();
        return;
      }

      if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        const key = event.key.toLowerCase();
        if (key === 'n' || key === 'p') {
          event.preventDefault();
          if (key === 'n') ideaMap.selectNextNode();
          else ideaMap.selectPreviousNode();
          requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.map-node.focus')?.focus());
          return;
        }
      }

      if (event.key === 'Tab') {
        // Only hijack Tab for node cycling while the user is already inside the canvas
        // (focus on a node or nothing). Elsewhere, let native Tab reach controls and the thinking
        // panel so the keyboard flow is never trapped.
        const active = document.activeElement;
        const insideCanvas = !active || active === document.body || active.classList.contains('map-node');
        if (!insideCanvas) return;

        event.preventDefault();
        // Shift+Tab cycles backward, plain Tab forward — the OS-standard forward/back pair.
        if (event.shiftKey) ideaMap.selectPreviousNode();
        else ideaMap.selectNextNode();
        requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.map-node.focus')?.focus());
        return;
      }

      const arrowDirection = arrowKeyToDirection[event.key];
      if (arrowDirection) {
        // Plain arrows move the selection across the tree, but only while focus is inside the canvas
        // (on a node or nowhere) — elsewhere, native arrow behaviour (scrolling, field caret) is
        // left intact. Alt+Arrow nudges the node instead and is handled (and stopped) by the node
        // itself, so it never reaches here. Mirrors the Tab handler's focus follow-through.
        const active = document.activeElement;
        const insideCanvas = !active || active === document.body || active.classList.contains('map-node');
        if (!insideCanvas) return;

        event.preventDefault();
        ideaMap.selectInDirection(arrowDirection);
        requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.map-node.focus')?.focus());
        return;
      }

      if (event.key === 'Enter') {
        // While a connection is in progress, let the focused target node's own Enter complete
        // the connection instead of adding a child node.
        if (document.querySelector('.canvas[data-connecting="true"]')) return;
        event.preventDefault();
        ideaMap.addChildNode('新規ノード');
        return;
      }

      if (event.key === 'Delete' || event.key === 'Backspace') {
        // Delete/Backspace removes the selected node and its descendants. The editable-target guard
        // at the top keeps this from firing while typing in a field; deleting the root is a no-op;
        // and the removal is undoable (⌘/Ctrl+Z), which is the safety net this shortcut relies on.
        // Skipped mid-connection so it never races the connection's own keyboard handling.
        if (document.querySelector('.canvas[data-connecting="true"]')) return;
        event.preventDefault();
        // On a successful delete the focused node's button is removed; move focus to the node the
        // selection falls back to (parent/root) so keyboard & screen-reader users keep their place,
        // mirroring the Tab/Arrow focus follow-through. Guarded on success so a no-op root delete
        // (deleteSelectedNode returns false) never steals focus.
        if (ideaMap.deleteSelectedNode()) {
          // Select the now-selected node by its pressed state, not the `.focus` variant class — the
          // root node keeps its `root` variant even when selected, so a fall-back to root would
          // otherwise leave focus stranded on <body>.
          requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.map-node[aria-pressed="true"]')?.focus());
        }
        return;
      }

      if (event.key.toLowerCase() === 'p' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        // "P" toggles the right Thinking Panel collapsed/expanded. Bare key only; no modifier.
        event.preventDefault();
        setPanelCollapsed((current) => !current);
      }
    }

    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [ideaMap]);

  // Esc exits fullscreen, unless a connection is in progress (Esc cancels that first).
  useEffect(() => {
    if (!isFullscreen) return undefined;

    function handleEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (document.querySelector('.canvas[data-connecting="true"]')) return;
      setIsFullscreen(false);
    }

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [isFullscreen]);

  return (
    <div
      className={['studio-shell', isFullscreen ? 'fullscreen' : ''].join(' ').trim()}
      data-theme={theme}
      style={{ ...cssVars, ...colorVarsForTheme(theme) }}
    >
      {isFullscreen ? null : (
        <TopBar
          title={ideaMap.hasStarted ? ideaMap.theme : '新しい思考テーマ'}
          onToggleFullscreen={ideaMap.hasStarted ? toggleFullscreen : undefined}
          onBackToHome={onBackToHome}
          displayFilter={displayFilter}
          showNodeDetails={showNodeDetails}
          onSelectDisplayFilter={setDisplayFilter}
          onToggleNodeDetails={() => setShowNodeDetails((current) => !current)}
          onOpenExport={ideaMap.hasStarted ? () => setExportOpen(true) : undefined}
          workspaceControlsVisible={ideaMap.hasStarted}
          onSyncNow={ideaMap.hasStarted ? ideaMap.syncNow : undefined}
          syncStatus={ideaMap.remoteSaveStatus}
        />
      )}

      {ideaMap.editingError && <p role="alert">{ideaMap.editingError}</p>}
      {ideaMap.remoteSaveStatus === 'invalid' && <p role="alert">保存データの形式を確認してください。編集内容は保持しています。修正するまで再送を停止しています。</p>}
      {ideaMap.remoteSaveStatus === 'too_large' && <p role="alert">キャンバス全体の保存上限（8 MiB）を超えました。「出力」からJSONを保存し、本文を短くしてください。</p>}
      {ideaMap.remoteSaveStatus === 'conflict' && <p role="alert">別の更新と競合しました。編集はこの端末に保持しています。「出力」からJSONを保存できます。</p>}
      {ideaMap.hasStarted ? (
        <main
          className={['workspace', isFullscreen ? 'fullscreen' : ''].join(' ').trim()}
          data-panel-collapsed={!isFullscreen && panelCollapsed ? 'true' : undefined}
        >
        {isFullscreen ? null : <SlimNav activeItem={activeNav} onSelect={handleNavSelect} />}

        {isFullscreen || navDrawer === null ? null : (
          <NavDrawer
            kind={navDrawer}
            nodes={ideaMap.nodes}
            selectedNodeLabel={ideaMap.selectedNode.label}
            selectedNodeComments={ideaMap.selectedNodeComments}
            theme={theme}
            displayFilter={displayFilter}
            showNodeDetails={showNodeDetails}
            panelChoice={panelCollapsed ? 'closed' : panelState}
            onSelectNode={ideaMap.setSelectedNodeId}
            onAddNodeComment={ideaMap.addNodeComment}
            onEditNodeComment={ideaMap.editNodeComment}
            onDeleteNodeComment={ideaMap.deleteNodeComment}
            onChangeTheme={onChangeTheme}
            onSelectDisplayFilter={setDisplayFilter}
            onToggleNodeDetails={() => setShowNodeDetails((current) => !current)}
            onSelectPanelChoice={handleSettingsPanelChoice}
            onClose={() => setNavDrawer(null)}
          />
        )}

        {isFullscreen || !exportOpen ? null : (
          <ExportDrawer
            draft={ideaMap.currentDraft}
            onClose={() => setExportOpen(false)}
            onImportExport={onImportExport}
            getCanvasElement={() => document.querySelector<HTMLElement>('.workspace .canvas')}
          />
        )}

        <MindMapCanvas
          nodes={ideaMap.nodes}
          connections={ideaMap.connections}
          selectedNode={ideaMap.selectedNode}
          displayFilter={displayFilter}
          showNodeDetails={showNodeDetails}
          canUndo={ideaMap.canUndo}
          canRedo={ideaMap.canRedo}
          onUndo={ideaMap.undo}
          onRedo={ideaMap.redo}
          onAutoLayout={() => ideaMap.autoLayout({ showDetails: showNodeDetails })}
          onSelectNode={ideaMap.setSelectedNodeId}
          onMoveNode={ideaMap.moveNode}
          onStartMove={ideaMap.startMove}
          onCommitMove={ideaMap.commitMove}
          onAddConnection={ideaMap.addConnection}
          onRemoveConnection={ideaMap.removeConnection}
          onAddChildNode={ideaMap.addChildNodeFor}
          onAddNode={ideaMap.addNode}
          onDeleteNode={ideaMap.deleteNode}
          onEditNode={ideaMap.editNode}
          pendingEditNodeId={ideaMap.pendingEditNodeId}
          onConsumePendingEdit={ideaMap.consumePendingEdit}
          highlightMcpAiNodes={mcpChangeActive}
        />

          {isFullscreen ? (
            <button className="fullscreen-exit" type="button" onClick={toggleFullscreen}>
              ⛶ 通常表示に戻る (Esc)
            </button>
          ) : panelCollapsed ? (
            <button
              type="button"
              className="panel-reopen"
              aria-label="サイドパネルを開く"
              aria-expanded={false}
              title="サイドパネルを開く"
              onClick={() => setPanelCollapsed(false)}
            >
              ‹
            </button>
          ) : (
            <ThinkingPanel
              selectedNode={ideaMap.selectedNode}
              childNodes={ideaMap.nodes.filter((node) => node.parentId === ideaMap.selectedNode.id)}
              panelState={panelState}
              markdownContent={ideaMap.selectedNodeMarkdownContent}
              selectedNodeComments={ideaMap.selectedNodeComments}
              mcpChangeActive={mcpChangeActive}
              onEditNode={ideaMap.editSelectedNode}
              onEditNodeDisplayLabel={ideaMap.editNodeDisplayLabel}
              onEditChildNodeLabel={ideaMap.editNode}
              onEditNodeDescription={ideaMap.editNodeDescription}
              onEditNodeSubitems={ideaMap.editNodeSubitems}
              onUpdateMarkdown={ideaMap.updateNodeMarkdown}
              onCollapse={() => setPanelCollapsed(true)}
              onTogglePanelState={() => setPanelState((current) => (current === 'detail' ? 'mini' : 'detail'))}
            />
          )}
      </main>
      ) : (
        <main className="theme-start" aria-label="テーマ入力">
          <form className="theme-form" onSubmit={handleThemeSubmit}>
            <label htmlFor="theme-input">思考テーマ</label>
            <textarea
              id="theme-input"
              name="theme"
              rows={3}
              required
              value={themeInput}
              onChange={(event) => setThemeInput(event.target.value)}
              onKeyDown={handleThemeKeyDown}
            />
            <div className="theme-form-actions">
              <button type="submit" disabled={themeInput.trim().length === 0}>
                テーマを作成
              </button>
              <button type="button" className="theme-form-cancel" onClick={onBackToHome}>
                キャンセル
              </button>
            </div>
            <p className="theme-note">入力テーマを中心に、思考キャンバスで最初の思考実験を育てます。</p>
          </form>
        </main>
      )}
    </div>
  );
}
