import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { focusSelectedCardNextFrame } from './selectedCard';
import { MarkdownPreview } from '../markdown/MarkdownPreview';
import { markdownExcerpt, normalizeMarkdownContent } from '../../domain/markdownContent';
import type { IdeaNode } from '../../domain/types';
import { deriveNodeDisplayMarker, effectiveTone, isRootNode } from '../../domain/nodeContent';
import { depthNodeVars } from '../../theme/depthStyle';
import { nodeSizingVars } from './MindMapCanvas.geometry';

/** Where an arranged view draws a card, in CSS pixels; it overrides the stored `node.position`. */
export interface CardPlacement {
  left: string;
  top: string;
}

interface MindMapNodeProps {
  node: IdeaNode;
  placement?: CardPlacement;
  depth: number;
  showDetails: boolean;
  isRelated: boolean;
  isSelected: boolean;
  onSelect: (nodeId: string) => void;
  onPointerDown: (node: IdeaNode, event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (node: IdeaNode, event: PointerEvent<HTMLElement>) => void;
  onPointerEnd: (node: IdeaNode, event: PointerEvent<HTMLElement>) => void;
  onNudge: (node: IdeaNode, delta: { x: number; y: number }) => void;
  onContextMenu: (node: IdeaNode, event: MouseEvent<HTMLElement>) => void;
  onCommitEdit: (nodeId: string, label: string) => void;
  isConnectionSource: boolean;
  isConnectionTarget: boolean;
  // True for a node that was just created and should open straight into label editing. A primitive
  // (not a callback) so React.memo stays effective — only the freshly-created node sees it flip true.
  autoEdit: boolean;
  highlightAsMcp?: boolean;
  // Set in the auto-arranged views, where a selected card keeps its size so the tree stays still.
  keepSizeWhenSelected?: boolean;
  // Hue of the main branch this card belongs to, when the view colours branches.
  branchColor?: string;
  // Only the selected card is a Tab stop in the canvas; the rest are reached with the arrow keys.
  isTabStop?: boolean;
  isDragging?: boolean;
  onAddChild?: (nodeId: string) => void;
  onCancelCreation?: (nodeId: string) => void;
}

interface EditState {
  draft: string;
  // True for the first title edit of a node that was created a moment ago.
  isNew: boolean;
}

const nudgeByKey: Record<string, { x: number; y: number }> = {
  ArrowUp: { x: 0, y: -1 },
  ArrowRight: { x: 1, y: 0 },
  ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
};

// React.memo prevents non-dragged nodes from re-rendering on every drag frame. The parent canvas
// re-renders whenever any node's position changes (drag), but a non-dragged node's props are
// unchanged — memo lets React skip its render entirely via shallow prop equality.
export const MindMapNode = memo(function MindMapNode({
  node,
  placement,
  depth,
  showDetails,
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
  autoEdit,
  highlightAsMcp = false,
  keepSizeWhenSelected = false,
  branchColor,
  isTabStop = true,
  isDragging = false,
  onAddChild,
  onCancelCreation,
}: MindMapNodeProps) {
  // Canvas inline editing is intentionally limited to the node title. Richer node details stay
  // editable in the thinking panel so the canvas remains a lightweight structural surface.
  // A card created for naming is drawn as a field from the start, rather than drawn, measured and replaced.
  const [editing, setEditing] = useState<EditState | null>(() => autoEdit ? { draft: node.label, isNew: true } : null);
  const isEditing = editing !== null;
  const labelInputRef = useRef<HTMLInputElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  // Finishing an edit from the keyboard hands focus back to the card, so the next key acts on it.
  const returnFocusRef = useRef(false);

  // Focus and select-all when entering edit mode so the user can overwrite or refine immediately.
  useEffect(() => {
    if (!isEditing) {
      if (returnFocusRef.current) cardRef.current?.focus({ preventScroll: true });
      returnFocusRef.current = false;
      return;
    }
    labelInputRef.current?.focus();
    labelInputRef.current?.select();
  }, [isEditing]);

  // Legacy auto-edit support. New manual nodes are named from the details panel, but externally
  // flagged nodes can still open the inline editor.
  useEffect(() => {
    if (!autoEdit) return;
    if (isEditing) onSelect(node.id);
    else beginEditLabel(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once on the autoEdit rising edge; beginEditLabel reads fresh node/editing state each call.
  }, [autoEdit]);

  // Set after the update rather than as a prop: taking the tab stop off the card that has focus makes the
  // browser bring all styles up to date on the spot, with the rest of the map's changes still to come.
  useLayoutEffect(() => {
    if (cardRef.current) cardRef.current.tabIndex = isTabStop ? 0 : -1;
  }, [isTabStop]);

  const isRoot = isRootNode(node);
  const rendersAsFocus = isSelected && !isRoot;
  const sizedAsFocus = rendersAsFocus && !keepSizeWhenSelected;
  const variant = isRoot ? 'root' : isSelected ? 'focus' : node.subitems ? 'child' : 'standard';
  const displayMarker = deriveNodeDisplayMarker(node);
  // Type (or the user's display label) sits in a small eyebrow above the title; the title line only
  // carries the node's own icon, or a content glyph for an untyped idea. Structural/default dots are
  // noise and are not drawn.
  const eyebrow = displayMarker.label ? displayMarker : null;
  const leadingIcon = node.icon ?? (displayMarker.source === 'markdown' ? displayMarker.icon : null);
  const markdownBody = normalizeMarkdownContent(node.markdownContent).body.trim();
  const noteExcerpt = showDetails && markdownBody ? markdownExcerpt(markdownBody) : null;
  const description = node.description?.trim();
  const sizingVars = nodeSizingVars(node, sizedAsFocus, { showDetails });
  // Colour carries meaning — the user's tone, else the type's default tone — via the tone class;
  // depth only scales the type (inline --depth-font).
  const tone = effectiveTone(node);
  const classes = [
    'map-node',
    variant,
    tone !== 'default' ? tone : '',
    isRelated ? 'related' : 'dimmed',
    isConnectionSource ? 'connection-source' : '',
    isConnectionTarget ? 'connection-target' : '',
    isEditing ? 'editing' : '',
    highlightAsMcp ? 'mcp-highlight' : '',
    isDragging ? 'dragging' : '',
  ].join(' ');

  function beginEditLabel(isNew = false) {
    if (isEditing) return;
    // Editing always selects the node first so the rest of the UI reflects the active target.
    onSelect(node.id);
    setEditing({ draft: node.label, isNew });
  }

  function commitLabel() {
    if (!editing) return;
    const label = editing.draft.trim();
    setEditing(null);
    // Title edits keep a non-empty node name; display labels are edited separately in the panel.
    if (!label || label === node.label) return;
    onCommitEdit(node.id, label);
  }

  function cancelEdit() {
    setEditing(null);
    if (editing?.isNew) {
      onCancelCreation?.(node.id);
      // This card is gone; the keyboard goes back to the card that was selected before it.
      focusSelectedCardNextFrame({ preventScroll: true });
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Enter' && (isConnectionSource || isConnectionTarget)) {
      event.preventDefault();
      event.stopPropagation();
      onSelect(node.id);
      return;
    }
    // Enter belongs to the canvas's child-creation shortcut; F2 mirrors double-click.
    if (event.key === 'F2' && !isEditing) {
      event.preventDefault();
      beginEditLabel();
      return;
    }

    const nudge = nudgeByKey[event.key];
    if (!nudge) return;

    // Plain arrows navigate the selection across the tree — that is owned by the workspace-level
    // keydown listener, so let the event bubble untouched. Alt+Arrow nudges (moves) this node a few
    // px instead (Shift+Alt for a larger step); stop it from also bubbling into a navigation jump.
    if (!event.altKey) return;
    event.preventDefault();
    event.stopPropagation();
    const multiplier = event.shiftKey ? 5 : 2;
    onNudge(node, { x: nudge.x * multiplier, y: nudge.y * multiplier });
  }

  // Isolate label-input keys from the node button: Enter commits, Esc cancels, and every other key
  // (incl. arrows) must not bubble up to nudge/contextMenu/global shortcuts.
  function handleLabelKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      returnFocusRef.current = true;
      commitLabel();
      if (event.key === 'Tab' && !event.shiftKey) onAddChild?.(node.id);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      returnFocusRef.current = true;
      cancelEdit();
    }
  }

  function handleLabelChange(event: ChangeEvent<HTMLInputElement>) {
    setEditing({ draft: event.target.value, isNew: editing?.isNew ?? false });
  }

  // Keep pointer interactions on an edit field local — never start a drag/select/pan.
  const fieldPointerGuards = {
    onClick: (event: { stopPropagation: () => void }) => event.stopPropagation(),
    onPointerDown: (event: { stopPropagation: () => void }) => event.stopPropagation(),
    onPointerUp: (event: { stopPropagation: () => void }) => event.stopPropagation(),
    onDoubleClick: (event: { stopPropagation: () => void }) => event.stopPropagation(),
  };

  return (
    <div
      ref={cardRef}
      className={classes}
      style={{ ...(placement ?? node.position), ...depthNodeVars(depth), ...sizingVars, ...(branchColor ? { '--branch-color': branchColor } as CSSProperties : {}) }}
      role="button"
      tabIndex={-1}
      data-node-id={node.id}
      data-depth={depth}
      onClick={() => (isEditing ? undefined : onSelect(node.id))}
      onDoubleClick={() => beginEditLabel()}
      onContextMenu={(event) => onContextMenu(node, event)}
      onKeyDown={handleKeyDown}
      onPointerCancel={(event) => (isEditing ? undefined : onPointerEnd(node, event))}
      onPointerDown={(event) => (isEditing ? undefined : onPointerDown(node, event))}
      onPointerMove={(event) => (isEditing ? undefined : onPointerMove(node, event))}
      onPointerUp={(event) => (isEditing ? undefined : onPointerEnd(node, event))}
      aria-pressed={isSelected}
      aria-keyshortcuts="ArrowUp ArrowRight ArrowDown ArrowLeft Alt+ArrowUp Alt+ArrowRight Alt+ArrowDown Alt+ArrowLeft F2"
      title={isEditing ? undefined : 'ドラッグで移動・ダブルクリックで名前を編集'}
    >
      {eyebrow ? (
        <span className="node-eyebrow">
          <span aria-hidden="true">{eyebrow.icon}</span>
          {eyebrow.label}
        </span>
      ) : null}
      <span className="node-title">
        {leadingIcon && !isEditing ? <span className="node-icon" aria-hidden="true">{leadingIcon}</span> : null}
        {isEditing ? (
          <input
            ref={labelInputRef}
            className="node-label-input"
            type="text"
            value={editing.draft}
            aria-label="ノードのラベルを編集"
            onChange={handleLabelChange}
            onKeyDown={handleLabelKeyDown}
            onBlur={commitLabel}
            {...fieldPointerGuards}
          />
        ) : (
          node.label
        )}
      </span>
      {!isEditing && highlightAsMcp ? <span className="node-origin-badge" aria-label="MCP由来のAIノード">MCP</span> : null}
      {noteExcerpt ? (
        <div className={`node-description${noteExcerpt.truncated ? ' is-excerpt' : ''}`}>
          <MarkdownPreview body={noteExcerpt.body} className="node-markdown-preview" />
          {noteExcerpt.truncated ? <span className="node-note-more">続きは本文で</span> : null}
        </div>
      ) : showDetails && description ? (
        <small className="node-description">{description}</small>
      ) : null}
      {showDetails && node.subitems?.length ? (
        <ul className="node-subitems">
          {node.subitems.map((subitem) => (
            <li className="node-subitem" key={subitem}>
              {subitem}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
});
