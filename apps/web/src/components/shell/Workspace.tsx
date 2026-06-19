import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { MindMapCanvas } from '../canvas/MindMapCanvas';
import { NavDrawer, type DrawerKind } from './NavDrawer';
import { ThinkingPanel } from '../panel/ThinkingPanel';
import { SlimNav, type NavActiveItem, type NavSelection } from './SlimNav';
import { TopBar } from './TopBar';
import { type PersistedCanvasMeta, useIdeaMap } from '../../state/useIdeaMap';
import { cssVars } from '../../theme/cssVars';
import { colorVarsForTheme, type ThemeId } from '../../theme/themes';

const themeTemplates = [
  { label: 'BtoB SaaS', theme: 'バックオフィス向けのAI BtoB SaaS' },
  { label: '個人開発', theme: '個人開発で作れる業務効率化ツール' },
  { label: '既存事業拡張', theme: '既存顧客に追加提案できる新規サービス' },
];

function isEditableTarget(target: EventTarget | null) {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

interface WorkspaceProps {
  // localStorage slot for this canvas's document; remount via `key` swaps documents cleanly.
  storageKey: string;
  onPersist: (meta: PersistedCanvasMeta) => void;
  onBackToHome: () => void;
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
}

export function Workspace({ storageKey, onPersist, onBackToHome, theme, onChangeTheme }: WorkspaceProps) {
  const ideaMap = useIdeaMap(undefined, { storageKey, onPersist });
  const [themeInput, setThemeInput] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Left-rail view state: which drawer is open (null = canvas only). The rail "active" item is
  // derived from this — the open drawer wins, otherwise the canvas ('map') is active.
  const [navDrawer, setNavDrawer] = useState<DrawerKind | null>(null);
  const activeNav: NavActiveItem = navDrawer ?? 'map';
  // Right-column (Thinking Panel) collapse is ephemeral UI state, like fullscreen — collapsing it
  // hands its grid track to the canvas; a reopen affordance floats at the canvas's right edge.
  const [panelCollapsed, setPanelCollapsed] = useState(false);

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
        ideaMap.selectNextNode();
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
          mode={ideaMap.mode}
          onSelectMode={ideaMap.setMode}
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
            onSelectNode={ideaMap.setSelectedNodeId}
            onAddNodeComment={ideaMap.addNodeComment}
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
          mode={ideaMap.mode}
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
              mode={ideaMap.mode}
              childNodes={ideaMap.nodes.filter((node) => node.parentId === ideaMap.selectedNode.id)}
              visibleGhosts={ideaMap.visibleGhosts}
              selectedNodeComments={ideaMap.selectedNodeComments}
              markdownDraft={ideaMap.markdownDraft}
              onAddNode={ideaMap.addChildNode}
              onEditNode={ideaMap.editSelectedNode}
              onDeleteNode={ideaMap.deleteSelectedNode}
              onAddNodeComment={ideaMap.addNodeComment}
              onCopyMarkdown={ideaMap.copyMarkdownToClipboard}
              onCollapse={() => setPanelCollapsed(true)}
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
              初期マップへ進む
            </button>
            <p className="theme-note">入力テーマを中心ノードに反映し、ローカルの初期マップへ進みます。</p>
          </form>
        </main>
      )}
    </div>
  );
}
