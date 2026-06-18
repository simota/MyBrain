import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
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
  onCommitEdit: (nodeId: string, label: string) => void;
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
  onCommitEdit,
  isConnectionSource,
  isConnectionTarget,
}: MindMapNodeProps) {
  // Inline label editing lives entirely in local state; the confirmed map state is only touched
  // on commit via onCommitEdit. `draft` is the in-progress text; `null` means "not editing".
  const [draft, setDraft] = useState<string | null>(null);
  const isEditing = draft !== null;
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Focus and select-all when entering edit mode so the user can overwrite or refine immediately.
  useEffect(() => {
    if (!isEditing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [isEditing]);

  const variant = node.type === 'root' ? 'root' : isSelected ? 'focus' : node.subitems ? 'child' : 'standard';
  const classes = [
    'map-node',
    variant,
    node.tone ?? 'default',
    isRelated ? 'related' : 'dimmed',
    isConnectionSource ? 'connection-source' : '',
    isConnectionTarget ? 'connection-target' : '',
    isEditing ? 'editing' : '',
  ].join(' ');

  function beginEdit() {
    // Editing always selects the node first so the rest of the UI reflects the active target.
    onSelect(node.id);
    setDraft(node.label);
  }

  function commitEdit() {
    if (draft === null) return;
    const label = draft.trim();
    setDraft(null);
    // Mirror editSelectedNode's validation: reject empty, skip no-op edits.
    if (!label || label === node.label) return;
    onCommitEdit(node.id, label);
  }

  function cancelEdit() {
    setDraft(null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    // F2/Enter start editing on a focused node — a keyboard path that mirrors double-click.
    if ((event.key === 'F2' || event.key === 'Enter') && !isEditing) {
      event.preventDefault();
      beginEdit();
      return;
    }

    const nudge = nudgeByKey[event.key];
    if (!nudge) return;

    const multiplier = event.shiftKey ? 5 : 2;
    event.preventDefault();
    onNudge(node, { x: nudge.x * multiplier, y: nudge.y * multiplier });
  }

  // Isolate input keys from the node button: Enter commits, Esc cancels, and every other key
  // (incl. arrows) must not bubble up to nudge/contextMenu/global shortcuts.
  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      commitEdit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelEdit();
    }
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    setDraft(event.target.value);
  }

  return (
    <button
      className={classes}
      style={node.position}
      type="button"
      data-node-id={node.id}
      onClick={() => (isEditing ? undefined : onSelect(node.id))}
      onDoubleClick={() => beginEdit()}
      onContextMenu={(event) => onContextMenu(node, event)}
      onKeyDown={handleKeyDown}
      onPointerCancel={(event) => (isEditing ? undefined : onPointerEnd(node, event))}
      onPointerDown={(event) => (isEditing ? undefined : onPointerDown(node, event))}
      onPointerMove={(event) => (isEditing ? undefined : onPointerMove(node, event))}
      onPointerUp={(event) => (isEditing ? undefined : onPointerEnd(node, event))}
      aria-pressed={isSelected}
      aria-keyshortcuts="ArrowUp ArrowRight ArrowDown ArrowLeft Shift+ArrowUp Shift+ArrowRight Shift+ArrowDown Shift+ArrowLeft F2"
      title={isEditing ? undefined : 'Drag to move · Double-click to edit'}
    >
      <span className="node-title">
        {node.icon ? <span className="node-icon">{node.icon}</span> : null}
        {isEditing ? (
          <input
            ref={inputRef}
            className="node-label-input"
            type="text"
            value={draft}
            aria-label="ノードのラベルを編集"
            onChange={handleInputChange}
            onKeyDown={handleInputKeyDown}
            onBlur={commitEdit}
            // Keep pointer interactions on the input local — never start a drag/select/pan.
            onClick={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerUp={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
          />
        ) : (
          node.label
        )}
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
