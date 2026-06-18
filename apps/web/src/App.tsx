import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { MindMapCanvas } from './components/canvas/MindMapCanvas';
import { ThinkingPanel } from './components/panel/ThinkingPanel';
import { SlimNav } from './components/shell/SlimNav';
import { TopBar } from './components/shell/TopBar';
import { useIdeaMap } from './state/useIdeaMap';
import { cssVars } from './theme/cssVars';
import { colorVarsForTheme } from './theme/themes';
import { useTheme } from './theme/useTheme';

const themeTemplates = [
  { label: 'BtoB SaaS', theme: 'バックオフィス向けのAI BtoB SaaS' },
  { label: '個人開発', theme: '個人開発で作れる業務効率化ツール' },
  { label: '既存事業拡張', theme: '既存顧客に追加提案できる新規サービス' },
];

function isEditableTarget(target: EventTarget | null) {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

function App() {
  const ideaMap = useIdeaMap();
  const { theme, setTheme } = useTheme();
  const [themeInput, setThemeInput] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);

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
          projectTitle={ideaMap.hasStarted ? `${ideaMap.theme}案` : '新しい事業テーマ'}
          onToggleFullscreen={ideaMap.hasStarted ? toggleFullscreen : undefined}
          theme={theme}
          onChangeTheme={setTheme}
          mode={ideaMap.mode}
          onSelectMode={ideaMap.setMode}
        />
      )}

      {ideaMap.hasStarted ? (
        <main className={['workspace', isFullscreen ? 'fullscreen' : ''].join(' ').trim()}>
        {isFullscreen ? null : <SlimNav />}

        <MindMapCanvas
          nodes={ideaMap.nodes}
          connections={ideaMap.connections}
          selectedNode={ideaMap.selectedNode}
          visibleGhosts={ideaMap.visibleGhosts}
          acceptedCount={ideaMap.acceptedCount}
          aiRequestStatus={ideaMap.aiRequestStatus}
          mode={ideaMap.mode}
          selectedPromptActionId={ideaMap.selectedPromptActionId}
          onSelectNode={ideaMap.setSelectedNodeId}
          onSelectPromptAction={ideaMap.setSelectedPromptActionId}
          onAcceptGhost={ideaMap.acceptGhost}
          onDismissGhost={ideaMap.dismissGhost}
          onAlternativeGhost={ideaMap.requestAlternative}
          onRequestGhosts={ideaMap.requestGhosts}
          onMoveNode={ideaMap.moveNode}
          onAddConnection={ideaMap.addConnection}
          onRemoveConnection={ideaMap.removeConnection}
          onAddChildNode={ideaMap.addChildNodeFor}
          onAddNode={ideaMap.addNode}
          onDeleteNode={ideaMap.deleteNode}
        />

          {isFullscreen ? (
            <button className="fullscreen-exit" type="button" onClick={toggleFullscreen}>
              ⛶ 通常表示に戻る (Esc)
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

export default App;
