import { useEffect, useRef, useState } from 'react';
import { buildTree, descendantIds } from '../../domain/treeStructure';
import type { useIdeaMap } from '../../state/useIdeaMap';

type DeletableMap = Pick<ReturnType<typeof useIdeaMap>, 'nodes' | 'connections' | 'currentDraft' | 'deleteNode' | 'undo' | 'setSelectedNodeId'>;

interface Deletion {
  nodeId: string;
  label: string;
  descendants: number;
}

/**
 * Deletes a branch and remembers it until the document changes again, because only until then does
 * "undo" bring back exactly that branch.
 */
export function useDeletionNotice(map: DeletableMap) {
  const { nodes, connections } = map;
  const comments = map.currentDraft.nodeComments;
  const [deletion, setDeletion] = useState<Deletion | null>(null);
  const announced = useRef<Deletion | null>(null);

  useEffect(() => {
    if (announced.current === deletion) setDeletion(null);
    else announced.current = deletion;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new deletion arrives in the same commit as its document change; any later document change retires it.
  }, [nodes, connections, comments]);

  const [restoredId, setRestoredId] = useState<string | null>(null);
  useEffect(() => {
    if (!restoredId || !nodes.some((node) => node.id === restoredId)) return;
    setRestoredId(null);
    map.setSelectedNodeId(restoredId);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('.map-node[aria-pressed="true"]')?.focus());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once the undone nodes are back; the setter is read fresh from that render.
  }, [restoredId, nodes]);

  function undoDeletion() {
    if (deletion && map.undo()) setRestoredId(deletion.nodeId);
  }

  function deleteNode(nodeId: string) {
    const tree = buildTree(nodes);
    const label = tree.nodeById.get(nodeId)?.label ?? '';
    if (!map.deleteNode(nodeId)) return false;
    setDeletion({ nodeId, label, descendants: descendantIds(tree, nodeId).length });
    return true;
  }

  return { deletion, deleteNode, undoDeletion, dismissDeletion: () => setDeletion(null) };
}
