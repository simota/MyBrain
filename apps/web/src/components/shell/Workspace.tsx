import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { MindMapCanvas } from '../canvas/MindMapCanvas';
import { NavDrawer, type DrawerKind, type SettingsPanelChoice } from './NavDrawer';
import { ThinkingPanel } from '../panel/ThinkingPanel';
import { SlimNav, type NavActiveItem, type NavSelection } from './SlimNav';
import { TopBar } from './TopBar';
import type { DisplayFilterId } from '../../data/constants';
import { type PersistedCanvasMeta, useIdeaMap } from '../../state/useIdeaMap';
import type { RemoteMapRef } from '../../lib/persistence';
import { cssVars } from '../../theme/cssVars';
import { colorVarsForTheme, type ThemeId } from '../../theme/themes';
import { preloadAutoLayoutWasm } from '../../domain/autoLayoutWasm';

const themeTemplates = [
  { label: 'BtoB SaaS', theme: 'バックオフィス向けのAI BtoB SaaS' },
  { label: '個人開発', theme: '個人開発で作れる業務効率化ツール' },
  { label: '既存事業拡張', theme: '既存顧客に追加提案できる新規サービス' },
];

function isEditableTarget(target: EventTarget | null) {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

// Plain arrow keys navigate the selection across the tree (↑ parent, ↓ child, ←→ siblings).
const arrowKeyToDirection: Record<string, 'up' | 'down' | 'left' | 'right'> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

interface WorkspaceProps {
  // localStorage slot for this canvas's document; remount via `key` swaps documents cleanly.
  storageKey: string;
  remoteProjectId?: string;
  remoteMapId?: string;
  remoteRevision?: number;
  onPersist: (meta: PersistedCanvasMeta) => void;
  onRemotePersist: (remote: RemoteMapRef) => void;
  onBackToHome: () => void;
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
}

export function Workspace({ storageKey, remoteProjectId, remoteMapId, remoteRevision, onPersist, onRemotePersist, onBackToHome, theme, onChangeTheme }: WorkspaceProps) {
  const ideaMap = useIdeaMap(undefined, { storageKey, remoteProjectId, remoteMapId, remoteRevision, onPersist, onRemotePersist });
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
  const [displayFilter, setDisplayFilter] = useState<DisplayFilterId>('details');

  useEffect(() => {
    preloadAutoLayoutWasm();
  }, []);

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
    ideaMap.startTheme(themeInput);
  }

  function handleThemeKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Enter' || event.shiftKey) return;

    event.preventDefault();
    ideaMap.startTheme(themeInput);
  }

  useEffect(() => {
    if (!ideaMap.hasStarted) return undefined;

    async function handleShortcut(event: globalThis.KeyboardEvent) {
      if (isEditableTarget(event.target)) return;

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

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        document.querySelector<HTMLButtonElement>('[data-command-trigger="true"]')?.focus();
        return;
      }

      if (event.key === 'Tab') {
        // Only hijack Tab for node cycling while the user is already inside the canvas
        // (focus on a node or nothing). Elsewhere, let native Tab reach the command bar,
        // ghost actions, and the thinking panel so the keyboard flow is never trapped.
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

      if (event.key === ' ') {
        event.preventDefault();
        await ideaMap.requestGhosts();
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

  // When AI candidates land after an explicit request, move focus to the first ghost action
  // so keyboard users can complete the accept/dismiss loop without hunting for it.
  const previousAiStatus = useRef(ideaMap.aiRequestStatus);
  useEffect(() => {
    const justBecameReady = previousAiStatus.current !== 'ready' && ideaMap.aiRequestStatus === 'ready';
    previousAiStatus.current = ideaMap.aiRequestStatus;
    if (!justBecameReady || ideaMap.visibleGhosts.length === 0) return;

    // Land on the first ghost action when expanded; otherwise on the minimized AI-suggestion toggle.
    requestAnimationFrame(() => {
      const target =
        document.querySelector<HTMLButtonElement>('.ghost-actions button') ??
        document.querySelector<HTMLButtonElement>('.ghost-toggle');
      target?.focus();
    });
  }, [ideaMap.aiRequestStatus, ideaMap.visibleGhosts.length]);

  return (
    <div
      className={['studio-shell', isFullscreen ? 'fullscreen' : ''].join(' ').trim()}
      data-theme={theme}
      style={{ ...cssVars, ...colorVarsForTheme(theme) }}
    >
      {isFullscreen ? null : (
        <TopBar
          projectTitle={ideaMap.hasStarted ? ideaMap.theme : '新しい事業テーマ'}
          onToggleFullscreen={ideaMap.hasStarted ? toggleFullscreen : undefined}
          onBackToHome={onBackToHome}
          theme={theme}
          onChangeTheme={onChangeTheme}
          displayFilter={displayFilter}
          onSelectDisplayFilter={setDisplayFilter}
        />
      )}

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
            panelChoice={panelCollapsed ? 'closed' : panelState}
            onSelectNode={ideaMap.setSelectedNodeId}
            onAddNodeComment={ideaMap.addNodeComment}
            onChangeTheme={onChangeTheme}
            onSelectDisplayFilter={setDisplayFilter}
            onSelectPanelChoice={handleSettingsPanelChoice}
            onClose={() => setNavDrawer(null)}
          />
        )}

        <MindMapCanvas
          nodes={ideaMap.nodes}
          connections={ideaMap.connections}
          selectedNode={ideaMap.selectedNode}
          visibleGhosts={ideaMap.visibleGhosts}
          acceptedCount={ideaMap.acceptedCount}
          aiRequestStatus={ideaMap.aiRequestStatus}
          displayFilter={displayFilter}
          selectedPromptActionId={ideaMap.selectedPromptActionId}
          canUndo={ideaMap.canUndo}
          canRedo={ideaMap.canRedo}
          onUndo={ideaMap.undo}
          onRedo={ideaMap.redo}
          onAutoLayout={ideaMap.autoLayout}
          onSelectNode={ideaMap.setSelectedNodeId}
          onSelectPromptAction={ideaMap.setSelectedPromptActionId}
          onAcceptGhost={ideaMap.acceptGhost}
          onDismissGhost={ideaMap.dismissGhost}
          onAlternativeGhost={ideaMap.requestAlternative}
          onRequestGhosts={ideaMap.requestGhosts}
          onMoveNode={ideaMap.moveNode}
          onStartMove={ideaMap.startMove}
          onCommitMove={ideaMap.commitMove}
          onAddConnection={ideaMap.addConnection}
          onRemoveConnection={ideaMap.removeConnection}
          onAddChildNode={ideaMap.addChildNodeFor}
          onAddNode={ideaMap.addNode}
          onDeleteNode={ideaMap.deleteNode}
          onEditNode={ideaMap.editNode}
          onEditNodeDescription={ideaMap.editNodeDescription}
          pendingEditNodeId={ideaMap.pendingEditNodeId}
          onConsumePendingEdit={ideaMap.consumePendingEdit}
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
              hypothesis={ideaMap.hypothesis}
              selectedNode={ideaMap.selectedNode}
              childNodes={ideaMap.nodes.filter((node) => node.parentId === ideaMap.selectedNode.id)}
              visibleGhosts={ideaMap.visibleGhosts}
              selectedNodeComments={ideaMap.selectedNodeComments}
              selectedNodeValidationLogs={ideaMap.selectedNodeValidationLogs}
              hypothesisHistory={ideaMap.hypothesisHistory}
              exportHistory={ideaMap.exportHistory}
              remoteSaveStatus={ideaMap.remoteSaveStatus}
              markdownDraft={ideaMap.markdownDraft}
              panelState={panelState}
              richContent={ideaMap.selectedNodeRichContent}
              onAddNode={ideaMap.addChildNode}
              onEditNode={ideaMap.editSelectedNode}
              onEditNodeDescription={ideaMap.editNodeDescription}
              onAddRichBlock={ideaMap.addRichBlock}
              onUpdateRichBlock={ideaMap.updateRichBlock}
              onDeleteRichBlock={ideaMap.deleteRichBlock}
              onUploadRichImageBlock={ideaMap.uploadRichImageBlock}
              onDeleteNode={ideaMap.deleteSelectedNode}
              onAddNodeComment={ideaMap.addNodeComment}
              onAddValidationLog={ideaMap.addValidationLog}
              onSaveHypothesisSnapshot={ideaMap.saveHypothesisSnapshot}
              onLoadExportHistory={ideaMap.loadExportHistory}
              onCopyMarkdown={ideaMap.copyMarkdownToClipboard}
              onCollapse={() => setPanelCollapsed(true)}
              onTogglePanelState={() => setPanelState((current) => (current === 'detail' ? 'mini' : 'detail'))}
            />
          )}
      </main>
      ) : (
        <main className="theme-start" aria-label="テーマ入力">
          <form className="theme-form" onSubmit={handleThemeSubmit}>
            <label htmlFor="theme-input">事業テーマ</label>
            <textarea
              id="theme-input"
              name="theme"
              rows={3}
              required
              value={themeInput}
              onChange={(event) => setThemeInput(event.target.value)}
              onKeyDown={handleThemeKeyDown}
            />
            <div className="theme-template-list" aria-label="テーマテンプレート">
              {themeTemplates.map((template) => (
                <button key={template.label} type="button" onClick={() => setThemeInput(template.theme)}>
                  {template.label}
                </button>
              ))}
            </div>
            <button type="submit" disabled={themeInput.trim().length === 0}>
              事業仮説を育てる
            </button>
            <p className="theme-note">入力テーマを中心に、AI思考キャンバスで最初の事業仮説を育てます。</p>
          </form>
        </main>
      )}
    </div>
  );
}
