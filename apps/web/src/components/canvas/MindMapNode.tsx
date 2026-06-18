import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import type { IdeaNode } from '../../domain/types';

interface MindMapNodeProps {
  node: IdeaNode;
  isRelated: boolean;
  isSelected: boolean;
  onSelect: (nodeId: string) => void;
  onPointerDown: (node: IdeaNode, event: PointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (node: IdeaNode, event: PointerEvent<HTMLButtonElement>) => void;
  onPointerEnd: (node: IdeaNode, event: PointerEvent<HTMLButtonElement>) => void;
  onNudge: (node: IdeaNode, delta: { x: number; y: number }) => void;
  onContextMenu: (node: IdeaNode, event: MouseEvent<HTMLButtonElement>) => void;
  isConnectionSource: boolean;
  isConnectionTarget: boolean;
}

const nudgeByKey: Record<string, { x: number; y: number }> = {
  ArrowUp: { x: 0, y: -1 },
  ArrowRight: { x: 1, y: 0 },
  ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
};

export function MindMapNode({
  node,
  isRelated,
  isSelected,
  onSelect,
  onPointerDown,
  onPointerMove,
  onPointerEnd,
  onNudge,
  onContextMenu,
  isConnectionSource,
  isConnectionTarget,
}: MindMapNodeProps) {
  const variant = node.type === 'root' ? 'root' : isSelected ? 'focus' : node.subitems ? 'child' : 'standard';
  const classes = [
    'map-node',
    variant,
    node.tone ?? 'default',
    isRelated ? 'related' : 'dimmed',
    isConnectionSource ? 'connection-source' : '',
    isConnectionTarget ? 'connection-target' : '',
  ].join(' ');

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const nudge = nudgeByKey[event.key];
    if (!nudge) return;

    const multiplier = event.shiftKey ? 5 : 2;
    event.preventDefault();
    onNudge(node, { x: nudge.x * multiplier, y: nudge.y * multiplier });
  }

  return (
    <button
      className={classes}
      style={node.position}
      type="button"
      data-node-id={node.id}
      onClick={() => onSelect(node.id)}
      onContextMenu={(event) => onContextMenu(node, event)}
      onKeyDown={handleKeyDown}
      onPointerCancel={(event) => onPointerEnd(node, event)}
      onPointerDown={(event) => onPointerDown(node, event)}
      onPointerMove={(event) => onPointerMove(node, event)}
      onPointerUp={(event) => onPointerEnd(node, event)}
      aria-pressed={isSelected}
      aria-keyshortcuts="ArrowUp ArrowRight ArrowDown ArrowLeft Shift+ArrowUp Shift+ArrowRight Shift+ArrowDown Shift+ArrowLeft"
      title="Drag to move"
    >
      <span className="node-title">
        {node.icon ? <span className="node-icon">{node.icon}</span> : null}
        {node.label}
      </span>
      {node.description ? <small>{node.description}</small> : null}
      {node.subitems?.map((subitem) => (
        <span className="node-subitem" key={subitem}>
          {subitem}
        </span>
      ))}
    </button>
  );
}
