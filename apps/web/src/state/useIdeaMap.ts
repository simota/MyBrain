import { useMemo, useState } from 'react';
import { MAX_VISIBLE_GHOSTS } from '../data/constants';
import { initialGhosts, initialNodes } from '../data/seed';
import { buildHypothesis } from '../domain/hypothesis';
import { confirmGhost } from '../domain/nodeFactory';
import type { GhostSuggestion, IdeaNode } from '../domain/types';
import { createAiClient, type AiClient } from '../lib/ai';

export function useIdeaMap(aiClient: AiClient = createAiClient()) {
  const [nodes, setNodes] = useState<IdeaNode[]>(initialNodes);
  const [ghosts, setGhosts] = useState<GhostSuggestion[]>(initialGhosts);
  const [selectedNodeId, setSelectedNodeId] = useState('faq');

  const selectedNode = nodes.find((node) => node.id === selectedNodeId) ?? nodes[0];
  const visibleGhosts = ghosts.filter((ghost) => ghost.parentId === selectedNode.id).slice(0, MAX_VISIBLE_GHOSTS);
  const acceptedNodes = nodes.filter((node) => node.parentId === selectedNode.id && node.createdBy === 'ai');
  const hypothesis = useMemo(() => buildHypothesis(selectedNode, nodes), [nodes, selectedNode]);

  function acceptGhost(ghost: GhostSuggestion, edited = false) {
    const acceptedNode = confirmGhost(ghost, edited);

    setNodes((current) => [...current, acceptedNode]);
    setGhosts((current) => current.filter((item) => item.id !== ghost.id));
    setSelectedNodeId(acceptedNode.id);
  }

  function dismissGhost(ghostId: string) {
    setGhosts((current) => current.filter((item) => item.id !== ghostId));
  }

  function requestAlternative(ghost: GhostSuggestion) {
    setGhosts((current) =>
      current.map((item) =>
        item.id === ghost.id
          ? {
              ...item,
              label: `${item.label}の別案`,
              reason: `${item.reason} 角度を変えて、最初に確認すべき前提へ絞ります。`,
            }
          : item,
      ),
    );
  }

  async function requestGhosts() {
    const nextGhosts = await aiClient.getGhostSuggestions({ nodeId: selectedNode.id, context: { selectedNode } });
    if (nextGhosts.length > 0) {
      setGhosts(nextGhosts.slice(0, MAX_VISIBLE_GHOSTS));
    }
  }

  return {
    nodes,
    ghosts,
    selectedNode,
    selectedNodeId,
    visibleGhosts,
    acceptedCount: acceptedNodes.length,
    hypothesis,
    setSelectedNodeId,
    acceptGhost,
    dismissGhost,
    requestAlternative,
    requestGhosts,
  };
}
