import { useRef, useState, type PointerEvent } from 'react';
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
  onMoveNode: (nodeId: string, position: IdeaNode['position']) => boolean;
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

function positionToPoint(position: IdeaNode['position'] | GhostSuggestion['position'], isCentered = false): LinkPoint {
  const xOffset = isCentered ? 0 : 8.5;
  const yOffset = 5.5;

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
  const x =
    typeof position.left === 'string'
      ? Number.parseFloat(position.left)
      : typeof position.right === 'string'
        ? 100 - Number.parseFloat(position.right) - 17
        : 50;
  const y =
    typeof position.top === 'string'
      ? Number.parseFloat(position.top)
      : typeof position.bottom === 'string'
        ? 100 - Number.parseFloat(position.bottom) - 11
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
}: MindMapCanvasProps) {
  const canvasRef = useRef<HTMLElement | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const nodeLookup = new Map(nodes.map((node) => [node.id, node]));
  const nodeLinks = nodes.flatMap((node) => {
    if (!node.parentId) return [];
    const parent = nodeLookup.get(node.parentId);
    if (!parent) return [];

    const from = positionToPoint(parent.position, parent.type === 'root');
    const to = positionToPoint(node.position, node.type === 'root');
    const isActive = node.id === selectedNode.id || parent.id === selectedNode.id;

    return [{ id: `${parent.id}-${node.id}`, d: linkPath(from, to), isActive, isGhost: false }];
  });
  const ghostLinks = visibleGhosts.flatMap((ghost) => {
    const parent = nodeLookup.get(ghost.parentId);
    if (!parent) return [];

    const from = positionToPoint(parent.position, parent.type === 'root');
    const to = positionToPoint(ghost.position);

    return [{ id: `${parent.id}-${ghost.id}`, d: linkPath(from, to), isActive: parent.id === selectedNode.id, isGhost: true }];
  });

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

  function handleNodePointerDown(node: IdeaNode, event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;

    const pointer = getPointerPoint(event.clientX, event.clientY);
    if (!pointer) return;

    event.currentTarget.setPointerCapture?.(event.pointerId);
    onSelectNode(node.id);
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

  return (
    <section className="canvas" aria-label="Mind-map Canvas" data-dragging={dragState ? 'true' : undefined} ref={canvasRef}>
      <div className="canvas-grid" aria-hidden="true" />
      <svg className="map-links" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {[...nodeLinks, ...ghostLinks].map((link) => (
          <path
            className={['map-link', link.isActive ? 'active' : '', link.isGhost ? 'ghost-link' : ''].join(' ')}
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
          onSelect={onSelectNode}
          onPointerDown={handleNodePointerDown}
          onPointerMove={handleNodePointerMove}
          onPointerEnd={handleNodePointerEnd}
          onNudge={handleNodeNudge}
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
