import type { PromptActionId } from '../../data/constants';
import type { GhostSuggestion, IdeaNode } from '../../domain/types';
import type { AiRequestStatus } from '../../state/useIdeaMap';
import { CommandBar } from './CommandBar';
import { GhostNode } from './GhostNode';
import { MindMapNode } from './MindMapNode';

interface MindMapCanvasProps {
  nodes: IdeaNode[];
  selectedNode: IdeaNode;
  visibleGhosts: GhostSuggestion[];
  acceptedCount: number;
  aiRequestStatus: AiRequestStatus;
  selectedPromptActionId: PromptActionId;
  onSelectNode: (nodeId: string) => void;
  onSelectPromptAction: (actionId: PromptActionId) => void;
  onAcceptGhost: (ghost: GhostSuggestion, edited?: boolean) => void;
  onDismissGhost: (ghostId: string) => void;
  onAlternativeGhost: (ghost: GhostSuggestion) => void;
  onRequestGhosts: () => Promise<void>;
}

export function MindMapCanvas({
  nodes,
  selectedNode,
  visibleGhosts,
  acceptedCount,
  aiRequestStatus,
  selectedPromptActionId,
  onSelectNode,
  onSelectPromptAction,
  onAcceptGhost,
  onDismissGhost,
  onAlternativeGhost,
  onRequestGhosts,
}: MindMapCanvasProps) {
  return (
    <section className="canvas" aria-label="Mind-map Canvas">
      <div className="canvas-grid" aria-hidden="true" />
      {nodes.map((node) => (
        <MindMapNode
          key={node.id}
          node={node}
          isRelated={node.id === selectedNode.id || node.parentId === selectedNode.id || selectedNode.parentId === node.id}
          isSelected={node.id === selectedNode.id}
          onSelect={onSelectNode}
        />
      ))}
      {visibleGhosts.map((ghost) => (
        <GhostNode key={ghost.id} ghost={ghost} onAccept={onAcceptGhost} onDismiss={onDismissGhost} onAlternative={onAlternativeGhost} />
      ))}
      <CommandBar
        selectedNode={selectedNode}
        acceptedCount={acceptedCount}
        aiRequestStatus={aiRequestStatus}
        selectedPromptActionId={selectedPromptActionId}
        onSelectPromptAction={onSelectPromptAction}
        onRequestGhosts={onRequestGhosts}
      />
    </section>
  );
}
