import { MindMapCanvas } from './components/canvas/MindMapCanvas';
import { ThinkingPanel } from './components/panel/ThinkingPanel';
import { SlimNav } from './components/shell/SlimNav';
import { TopBar } from './components/shell/TopBar';
import { useIdeaMap } from './state/useIdeaMap';
import { cssVars } from './theme/cssVars';

function App() {
  const ideaMap = useIdeaMap();

  return (
    <div className="studio-shell" style={cssVars}>
      <TopBar />

      <main className="workspace">
        <SlimNav />

        <MindMapCanvas
          nodes={ideaMap.nodes}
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
        />

        <ThinkingPanel hypothesis={ideaMap.hypothesis} selectedNode={ideaMap.selectedNode} visibleGhosts={ideaMap.visibleGhosts} />
      </main>
    </div>
  );
}

export default App;
