import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import tokens from '../../../design_tokens.json';
import type { PromptActionId } from '../../data/constants';
import type { GhostSuggestion, IdeaNode, MindMapConnection } from '../../domain/types';
import type { AiRequestStatus } from '../../state/useIdeaMap';
import { CommandBar } from './CommandBar';
import { GhostNode } from './GhostNode';
import { MindMapNode } from './MindMapNode';

interface MindMapCanvasProps {
  nodes: IdeaNode[];
  connections: MindMapConnection[];
  selectedNode: IdeaNode;
  visibleGhosts: GhostSuggestion[];
  acceptedCount: number;
  aiRequestStatus: AiRequestStatus;
  selectedPromptActionId: PromptActionId;
  onSelectNode: (nodeId: string) => void;
  onSelectPromptAction: (actionId: PromptActionId) => void;
  onAcceptGhost: (ghost: GhostSuggestion, edited?: boolean, editedLabel?: string) => void;
  onDismissGhost: (ghostId: string) => void;
  onAlternativeGhost: (ghost: GhostSuggestion) => void;
  onRequestGhosts: () => Promise<void>;
  onMoveNode: (nodeId: string, position: IdeaNode['position']) => boolean;
  onAddConnection: (sourceNodeId: string, targetNodeId: string) => boolean;
  onRemoveConnection: (connectionId: string) => boolean;
  onAddChildNode: (nodeId: string, label: string) => boolean;
  onDeleteNode: (nodeId: string) => boolean;
}

interface LinkPoint {
  x: number;
  y: number;
}

interface CanvasPoint {
  x: number;
  y: number;
}

interface DragState {
  nodeId: string;
  originNode: CanvasPoint;
  originPointer: CanvasPoint;
}

interface ContextMenuState {
  nodeId: string;
  x: number;
  y: number;
}

const CANVAS_BOUNDS = {
  minX: 3,
  maxX: 86,
  minY: 4,
  maxY: 78,
};

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function snap(value: number) {
  return Math.round(value);
}

// A node's `position` places its top-left corner; link/drag math needs the card center, so the
// anchor offset is half the node size expressed as a fraction of the canvas. These reference
// dimensions are the design canvas the layout is tuned for. Deriving the offsets from the node
// tokens (instead of hardcoding) keeps the link anchors centered whenever the cards are resized.
const CANVAS_REFERENCE = { width: 1035, height: 654 };
const NODE_X_OFFSET = (tokens.node.normal.width / 2 / CANVAS_REFERENCE.width) * 100;
const NODE_Y_OFFSET = (tokens.node.normal.height / 2 / CANVAS_REFERENCE.height) * 100;

function positionToPoint(position: IdeaNode['position'] | GhostSuggestion['position'], isCentered = false): LinkPoint {
  const xOffset = isCentered ? 0 : NODE_X_OFFSET;
  const yOffset = NODE_Y_OFFSET;

  const x =
    typeof position.left === 'string'
      ? Number.parseFloat(position.left) + xOffset
      : typeof position.right === 'string'
        ? 100 - Number.parseFloat(position.right) - xOffset
        : 50;

  const y =
    typeof position.top === 'string'
      ? Number.parseFloat(position.top) + yOffset
      : typeof position.bottom === 'string'
        ? 100 - Number.parseFloat(position.bottom) - yOffset
        : 50;

  return { x, y };
}

function positionToCanvasPoint(position: IdeaNode['position']) {
  // right/bottom anchors measure to the far edge, so subtract the full node size (2× the
  // half-size center offset) to recover the top-left corner the drag math operates on.
  const x =
    typeof position.left === 'string'
      ? Number.parseFloat(position.left)
      : typeof position.right === 'string'
        ? 100 - Number.parseFloat(position.right) - NODE_X_OFFSET * 2
        : 50;
  const y =
    typeof position.top === 'string'
      ? Number.parseFloat(position.top)
      : typeof position.bottom === 'string'
        ? 100 - Number.parseFloat(position.bottom) - NODE_Y_OFFSET * 2
        : 50;

  return { x, y };
}

function pointToPosition(point: CanvasPoint): IdeaNode['position'] {
  return {
    left: `${snap(clamp(point.x, CANVAS_BOUNDS.minX, CANVAS_BOUNDS.maxX))}%`,
    top: `${snap(clamp(point.y, CANVAS_BOUNDS.minY, CANVAS_BOUNDS.maxY))}%`,
  };
}

function linkPath(from: LinkPoint, to: LinkPoint) {
  const midX = (from.x + to.x) / 2;
  return `M ${from.x} ${from.y} C ${midX} ${from.y}, ${midX} ${to.y}, ${to.x} ${to.y}`;
}

export function MindMapCanvas({
  nodes,
  connections,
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
  onMoveNode,
  onAddConnection,
  onRemoveConnection,
  onAddChildNode,
  onDeleteNode,
}: MindMapCanvasProps) {
  const canvasRef = useRef<HTMLElement | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [connectionSourceId, setConnectionSourceId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  // AI suggestion (ghost) frame is minimized by default; users expand it via the toggle.
  const [ghostsExpanded, setGhostsExpanded] = useState(false);
  const nodeLookup = new Map(nodes.map((node) => [node.id, node]));
  const nodeLinks = nodes.flatMap((node) => {
    if (!node.parentId) return [];
    const parent = nodeLookup.get(node.parentId);
    if (!parent) return [];

    const from = positionToPoint(parent.position, parent.type === 'root');
    const to = positionToPoint(node.position, node.type === 'root');
    const isActive = node.id === selectedNode.id || parent.id === selectedNode.id;

    return [{ id: `${parent.id}-${node.id}`, d: linkPath(from, to), isActive, isGhost: false, isCustom: false }];
  });
  const ghostLinks = visibleGhosts.flatMap((ghost) => {
    const parent = nodeLookup.get(ghost.parentId);
    if (!parent) return [];

    const from = positionToPoint(parent.position, parent.type === 'root');
    const to = positionToPoint(ghost.position);

    return [{ id: `${parent.id}-${ghost.id}`, d: linkPath(from, to), isActive: parent.id === selectedNode.id, isGhost: true, isCustom: false }];
  });
  const customLinks = connections.flatMap((connection) => {
    const source = nodeLookup.get(connection.sourceNodeId);
    const target = nodeLookup.get(connection.targetNodeId);
    if (!source || !target) return [];

    const from = positionToPoint(source.position, source.type === 'root');
    const to = positionToPoint(target.position, target.type === 'root');
    const isActive = source.id === selectedNode.id || target.id === selectedNode.id;

    return [{ id: connection.id, d: linkPath(from, to), isActive, isGhost: false, isCustom: true }];
  });
  const contextNode = contextMenu ? nodeLookup.get(contextMenu.nodeId) : null;
  const connectedToContextNode = contextNode
    ? connections.filter((connection) => connection.sourceNodeId === contextNode.id || connection.targetNodeId === contextNode.id)
    : [];

  // Esc cancels an in-progress connection from anywhere.
  useEffect(() => {
    if (!connectionSourceId) return undefined;

    function handleEscape(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') setConnectionSourceId(null);
    }

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [connectionSourceId]);

  function getPointerPoint(clientX: number, clientY: number): CanvasPoint | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;

    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;

    return {
      x: ((clientX - rect.left) / rect.width) * 100,
      y: ((clientY - rect.top) / rect.height) * 100,
    };
  }

  function handleNodeSelect(nodeId: string) {
    // While a connection is in progress, a click/tap/Enter on any other node completes it —
    // this is the intuitive direct path; the right-click menu remains as a fallback.
    if (connectionSourceId && connectionSourceId !== nodeId) {
      completeConnection(nodeId);
      return;
    }
    onSelectNode(nodeId);
  }

  function handleNodePointerDown(node: IdeaNode, event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    // In connection mode, do not start a drag/select on pointer-down — let the click land as
    // a connection completion (handled by handleNodeSelect).
    if (connectionSourceId) return;

    const pointer = getPointerPoint(event.clientX, event.clientY);
    if (!pointer) return;

    event.currentTarget.setPointerCapture?.(event.pointerId);
    onSelectNode(node.id);
    setContextMenu(null);
    setDragState({
      nodeId: node.id,
      originNode: positionToCanvasPoint(node.position),
      originPointer: pointer,
    });
  }

  function handleNodePointerMove(node: IdeaNode, event: PointerEvent<HTMLButtonElement>) {
    if (!dragState || dragState.nodeId !== node.id) return;

    const pointer = getPointerPoint(event.clientX, event.clientY);
    if (!pointer) return;

    onMoveNode(
      node.id,
      pointToPosition({
        x: dragState.originNode.x + pointer.x - dragState.originPointer.x,
        y: dragState.originNode.y + pointer.y - dragState.originPointer.y,
      }),
    );
  }

  function handleNodePointerEnd(node: IdeaNode, event: PointerEvent<HTMLButtonElement>) {
    if (dragState?.nodeId !== node.id) return;

    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
    setDragState(null);
  }

  function handleNodeNudge(node: IdeaNode, delta: CanvasPoint) {
    onSelectNode(node.id);
    const current = positionToCanvasPoint(node.position);
    onMoveNode(node.id, pointToPosition({ x: current.x + delta.x, y: current.y + delta.y }));
  }

  function handleNodeContextMenu(node: IdeaNode, event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    onSelectNode(node.id);
    setContextMenu({ nodeId: node.id, x: event.clientX, y: event.clientY });
  }

  function startConnection(nodeId: string) {
    setConnectionSourceId(nodeId);
    setContextMenu(null);
  }

  function completeConnection(targetNodeId: string) {
    if (!connectionSourceId) return;

    onAddConnection(connectionSourceId, targetNodeId);
    setConnectionSourceId(null);
    setContextMenu(null);
  }

  function cancelConnection() {
    setConnectionSourceId(null);
  }

  function addBranch(nodeId: string) {
    onAddChildNode(nodeId, '新しい枝');
    setContextMenu(null);
  }

  function deleteContextNode(nodeId: string) {
    onDeleteNode(nodeId);
    setContextMenu(null);
    if (connectionSourceId === nodeId) setConnectionSourceId(null);
  }

  return (
    <section
      className="canvas"
      aria-label="Mind-map Canvas"
      data-connecting={connectionSourceId ? 'true' : undefined}
      data-dragging={dragState ? 'true' : undefined}
      onContextMenu={(event) => event.preventDefault()}
      ref={canvasRef}
    >
      <div className="canvas-grid" aria-hidden="true" />
      <svg className="map-links" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {[...nodeLinks, ...customLinks, ...(ghostsExpanded ? ghostLinks : [])].map((link) => (
          <path
            className={[
              'map-link',
              link.isActive ? 'active' : '',
              link.isGhost ? 'ghost-link' : '',
              link.isCustom ? 'custom-link' : '',
            ].join(' ')}
            d={link.d}
            key={link.id}
            pathLength={1}
          />
        ))}
      </svg>
      {nodes.map((node) => (
        <MindMapNode
          key={node.id}
          node={node}
          isRelated={node.id === selectedNode.id || node.parentId === selectedNode.id || selectedNode.parentId === node.id}
          isSelected={node.id === selectedNode.id}
          onSelect={handleNodeSelect}
          onPointerDown={handleNodePointerDown}
          onPointerMove={handleNodePointerMove}
          onPointerEnd={handleNodePointerEnd}
          onNudge={handleNodeNudge}
          onContextMenu={handleNodeContextMenu}
          isConnectionSource={connectionSourceId === node.id}
          isConnectionTarget={Boolean(connectionSourceId && connectionSourceId !== node.id)}
        />
      ))}
      {visibleGhosts.length > 0 ? (
        <button
          type="button"
          className="ghost-toggle"
          aria-expanded={ghostsExpanded}
          onClick={() => setGhostsExpanded((current) => !current)}
        >
          <span className="node-icon">✦</span>
          AI提案 {visibleGhosts.length}件{ghostsExpanded ? 'を最小化' : 'を表示'}
        </button>
      ) : null}
      {ghostsExpanded
        ? visibleGhosts.map((ghost) => (
            <GhostNode key={ghost.id} ghost={ghost} onAccept={onAcceptGhost} onDismiss={onDismissGhost} onAlternative={onAlternativeGhost} />
          ))
        : null}
      {!connectionSourceId && selectedNode.id !== 'root' ? (
        <button
          className="connect-handle"
          type="button"
          style={selectedNode.position}
          aria-label="選択中のノードから接続を作成"
          title="ここから接続を作成（接続先ノードをクリック）"
          onClick={() => startConnection(selectedNode.id)}
          onPointerDown={(event) => event.stopPropagation()}
        >
          🔗
        </button>
      ) : null}
      <CommandBar
        selectedNode={selectedNode}
        acceptedCount={acceptedCount}
        aiRequestStatus={aiRequestStatus}
        selectedPromptActionId={selectedPromptActionId}
        onSelectPromptAction={onSelectPromptAction}
        onRequestGhosts={onRequestGhosts}
      />
      {connectionSourceId ? (
        <div className="connection-hint" role="status">
          <span>
            接続元: {nodeLookup.get(connectionSourceId)?.label ?? '選択中'}。接続先のノードをクリックしてください。
          </span>
          <button type="button" className="connection-cancel" onClick={cancelConnection}>
            キャンセル (Esc)
          </button>
        </div>
      ) : null}
      {contextMenu && contextNode ? (
        <div
          className="node-context-menu"
          role="menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <strong>{contextNode.label}</strong>
          <button type="button" role="menuitem" onClick={() => startConnection(contextNode.id)}>
            ここから接続開始
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!connectionSourceId || connectionSourceId === contextNode.id}
            onClick={() => completeConnection(contextNode.id)}
          >
            このノードへ接続
          </button>
          <button type="button" role="menuitem" onClick={() => addBranch(contextNode.id)}>
            子ノードを追加
          </button>
          {connectedToContextNode.map((connection) => (
            <button
              key={connection.id}
              type="button"
              role="menuitem"
              onClick={() => {
                onRemoveConnection(connection.id);
                setContextMenu(null);
              }}
            >
              任意接続を削除
            </button>
          ))}
          <button type="button" role="menuitem" disabled={contextNode.id === 'root'} onClick={() => deleteContextNode(contextNode.id)}>
            ノードを削除
          </button>
        </div>
      ) : null}
    </section>
  );
}
