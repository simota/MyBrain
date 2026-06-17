import { useMemo, useRef, useState } from 'react';
import { MAX_VISIBLE_GHOSTS, promptActions, type PromptActionId } from '../data/constants';
import { initialGhosts, initialNodes } from '../data/seed';
import { buildHypothesis } from '../domain/hypothesis';
import { confirmGhost } from '../domain/nodeFactory';
import type { GhostSuggestion, IdeaNode } from '../domain/types';
import { createAiClient, type AiClient } from '../lib/ai';

export type AiRequestStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'unavailable';

function toAcceptedNodeId(ghostId: string) {
  return ghostId.replace(/^ghost-/, 'accepted-');
}

function suggestionKey(item: Pick<GhostSuggestion | IdeaNode, 'label' | 'type'>) {
  return `${item.type}:${item.label.trim().toLocaleLowerCase()}`;
}

function uniqueFreshGhosts(input: {
  suggestions: GhostSuggestion[];
  parentId: string;
  nodes: IdeaNode[];
  ghosts: GhostSuggestion[];
}) {
  const existingGhosts = input.ghosts.filter((ghost) => ghost.parentId === input.parentId);
  const confirmedChildren = input.nodes.filter((node) => node.parentId === input.parentId);
  const usedIds = new Set([
    ...existingGhosts.map((ghost) => ghost.id),
    ...confirmedChildren.map((node) => node.id),
    ...confirmedChildren.map((node) => node.id.replace(/^accepted-/, 'ghost-')),
  ]);
  const usedKeys = new Set([...existingGhosts.map(suggestionKey), ...confirmedChildren.map(suggestionKey)]);
  const freshGhosts: GhostSuggestion[] = [];

  for (const suggestion of input.suggestions) {
    const scopedGhost = { ...suggestion, parentId: input.parentId };
    const key = suggestionKey(scopedGhost);

    if (usedIds.has(scopedGhost.id) || usedIds.has(toAcceptedNodeId(scopedGhost.id)) || usedKeys.has(key)) continue;

    usedIds.add(scopedGhost.id);
    usedIds.add(toAcceptedNodeId(scopedGhost.id));
    usedKeys.add(key);
    freshGhosts.push(scopedGhost);
  }

  return freshGhosts.slice(0, MAX_VISIBLE_GHOSTS);
}

export function useIdeaMap(aiClient: AiClient = createAiClient()) {
  const [nodes, setNodes] = useState<IdeaNode[]>(initialNodes);
  const [ghosts, setGhosts] = useState<GhostSuggestion[]>(initialGhosts);
  const [selectedNodeId, setSelectedNodeId] = useState('faq');
  const [selectedPromptActionId, setSelectedPromptActionId] = useState<PromptActionId>('customer_profile');
  const [aiRequestStatus, setAiRequestStatus] = useState<AiRequestStatus>('idle');
  const latestAiRequestId = useRef(0);
  const inFlightAiRequest = useRef<{ nodeId: string; actionId: PromptActionId } | null>(null);

  const selectedNode = nodes.find((node) => node.id === selectedNodeId) ?? nodes[0];
  const selectedPromptAction = promptActions.find((action) => action.id === selectedPromptActionId) ?? promptActions[0];
  const visibleGhosts = ghosts.filter((ghost) => ghost.parentId === selectedNode.id).slice(0, MAX_VISIBLE_GHOSTS);
  const acceptedNodes = nodes.filter((node) => node.parentId === selectedNode.id && node.createdBy === 'ai');
  const hypothesis = useMemo(() => buildHypothesis(selectedNode, nodes), [nodes, selectedNode]);

  function invalidatePendingAiRequest() {
    latestAiRequestId.current += 1;
    inFlightAiRequest.current = null;
    setAiRequestStatus('idle');
  }

  function selectNode(nodeId: string) {
    if (nodeId === selectedNodeId) return;
    if (!nodes.some((node) => node.id === nodeId)) return;

    invalidatePendingAiRequest();
    setSelectedNodeId(nodeId);
  }

  function selectPromptAction(actionId: PromptActionId) {
    if (actionId === selectedPromptActionId) return;

    invalidatePendingAiRequest();
    setSelectedPromptActionId(actionId);
  }

  function acceptGhost(ghost: GhostSuggestion, edited = false) {
    const currentGhost = visibleGhosts.find((item) => item.id === ghost.id);

    if (!currentGhost) return;

    const acceptedNode = confirmGhost(currentGhost, edited);

    setNodes((current) => (current.some((node) => node.id === acceptedNode.id) ? current : [...current, acceptedNode]));
    setGhosts((current) => current.filter((item) => item.id !== ghost.id));
    invalidatePendingAiRequest();
    setSelectedNodeId(acceptedNode.id);
  }

  function dismissGhost(ghostId: string) {
    const currentGhost = visibleGhosts.find((item) => item.id === ghostId);

    if (!currentGhost) return;

    invalidatePendingAiRequest();
    setGhosts((current) => current.filter((item) => item.id !== ghostId));
  }

  function requestAlternative(ghost: GhostSuggestion) {
    const currentGhost = visibleGhosts.find((item) => item.id === ghost.id);

    if (!currentGhost) return;

    invalidatePendingAiRequest();
    setGhosts((current) =>
      current.map((item) =>
        item.id === currentGhost.id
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
    const requestScope = { nodeId: selectedNode.id, actionId: selectedPromptActionId };
    if (
      inFlightAiRequest.current?.nodeId === requestScope.nodeId &&
      inFlightAiRequest.current.actionId === requestScope.actionId
    ) {
      return;
    }

    const requestId = latestAiRequestId.current + 1;
    latestAiRequestId.current = requestId;
    inFlightAiRequest.current = requestScope;
    setAiRequestStatus('loading');

    try {
      const suggestionResult = await aiClient.getGhostSuggestions({
        nodeId: requestScope.nodeId,
        action: requestScope.actionId,
        context: { selectedNode, selectedPromptAction },
      });
      if (requestId !== latestAiRequestId.current) return;

      if (suggestionResult.status === 'unavailable') {
        setAiRequestStatus('unavailable');
        return;
      }

      const scopedGhosts = uniqueFreshGhosts({
        suggestions: suggestionResult.ghosts,
        parentId: selectedNode.id,
        nodes,
        ghosts,
      });

      if (scopedGhosts.length === 0) {
        setAiRequestStatus('empty');
        return;
      }

      setGhosts((current) => [...current.filter((ghost) => ghost.parentId !== selectedNode.id), ...scopedGhosts]);
      setAiRequestStatus('ready');
    } catch (_error: unknown) {
      if (requestId !== latestAiRequestId.current) return;

      setAiRequestStatus('unavailable');
    } finally {
      if (requestId === latestAiRequestId.current) {
        inFlightAiRequest.current = null;
      }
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
    aiRequestStatus,
    selectedPromptAction,
    selectedPromptActionId,
    setSelectedNodeId: selectNode,
    setSelectedPromptActionId: selectPromptAction,
    acceptGhost,
    dismissGhost,
    requestAlternative,
    requestGhosts,
  };
}
