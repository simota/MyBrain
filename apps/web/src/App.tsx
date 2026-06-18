import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import { MindMapCanvas } from './components/canvas/MindMapCanvas';
import { ThinkingPanel } from './components/panel/ThinkingPanel';
import { SlimNav } from './components/shell/SlimNav';
import { TopBar } from './components/shell/TopBar';
import { useIdeaMap } from './state/useIdeaMap';
import { cssVars } from './theme/cssVars';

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
  const [themeInput, setThemeInput] = useState('');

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
        event.preventDefault();
        ideaMap.selectNextNode();
        return;
      }

      if (event.key === 'Enter') {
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

  return (
    <div className="studio-shell" style={cssVars}>
      <TopBar projectTitle={ideaMap.hasStarted ? `${ideaMap.theme}案` : '新しい事業テーマ'} />

      {ideaMap.hasStarted ? (
        <main className="workspace">
        <SlimNav />

        <MindMapCanvas
          nodes={ideaMap.nodes}
          connections={ideaMap.connections}
          selectedNode={ideaMap.selectedNode}
          visibleGhosts={ideaMap.visibleGhosts}
          acceptedCount={ideaMap.acceptedCount}
          aiRequestStatus={ideaMap.aiRequestStatus}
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
          onDeleteNode={ideaMap.deleteNode}
        />

          <ThinkingPanel
            hypothesis={ideaMap.hypothesis}
            selectedNode={ideaMap.selectedNode}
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
