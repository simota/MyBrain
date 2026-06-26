import {
  memo,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { normalizeMarkdownContent } from '../../domain/markdownContent';
import type { IdeaNode } from '../../domain/types';
import { deriveNodeDisplayMarker, isRootNode } from '../../domain/nodeContent';
import { depthNodeVars } from '../../theme/depthStyle';
import { nodeSizingVars } from './MindMapCanvas.geometry';
import { NodeMarkdownDigest } from './NodeMarkdownDigest';

interface MindMapNodeProps {
  node: IdeaNode;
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
}

interface EditState {
  draft: string;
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
}: MindMapNodeProps) {
  // Canvas inline editing is intentionally limited to the node title. Richer node details stay
  // editable in the thinking panel so the canvas remains a lightweight structural surface.
  const [editing, setEditing] = useState<EditState | null>(null);
  const [hasNodeFocus, setHasNodeFocus] = useState(false);
  const isEditing = editing !== null;
  const labelInputRef = useRef<HTMLInputElement | null>(null);

  // Focus and select-all when entering edit mode so the user can overwrite or refine immediately.
  useEffect(() => {
    if (!isEditing) return;
    labelInputRef.current?.focus();
    labelInputRef.current?.select();
  }, [isEditing]);

  // Legacy auto-edit support. New manual nodes are named from the details panel, but externally
  // flagged nodes can still open the inline editor.
  useEffect(() => {
    if (autoEdit) beginEditLabel();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once on the autoEdit rising edge; beginEditLabel reads fresh node/editing state each call.
  }, [autoEdit]);

  const isRoot = isRootNode(node);
  const rendersAsFocus = isSelected && !isRoot;
  const variant = isRoot ? 'root' : isSelected ? 'focus' : node.subitems ? 'child' : 'standard';
  const displayMarker = deriveNodeDisplayMarker(node);
  const markdownBody = normalizeMarkdownContent(node.markdownContent).body.trim();
  const markdownDensity = rendersAsFocus || hasNodeFocus ? 'focused' : 'compact';
  const description = node.description?.trim();
  const sizingVars = nodeSizingVars(node, rendersAsFocus, { showDetails });
  // Colour is driven by tree depth (not the semantic `tone`): each level gets a distinct accent,
  // applied via the inline --node-* custom properties below.
  const classes = [
    'map-node',
    variant,
    node.tone && node.tone !== 'default' ? node.tone : '',
    isRelated ? 'related' : 'dimmed',
    isConnectionSource ? 'connection-source' : '',
    isConnectionTarget ? 'connection-target' : '',
    isEditing ? 'editing' : '',
    highlightAsMcp ? 'mcp-highlight' : '',
  ].join(' ');

  function beginEditLabel() {
    if (isEditing) return;
    // Editing always selects the node first so the rest of the UI reflects the active target.
    onSelect(node.id);
    setEditing({ draft: node.label });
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
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    // F2/Enter start label editing on a focused node — a keyboard path that mirrors double-click.
    if ((event.key === 'F2' || event.key === 'Enter') && !isEditing) {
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
    if (event.key === 'Enter') {
      event.preventDefault();
      commitLabel();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelEdit();
    }
  }

  function handleLabelChange(event: ChangeEvent<HTMLInputElement>) {
    setEditing({ draft: event.target.value });
  }

  function handleBlur(event: FocusEvent<HTMLElement>) {
    const nextTarget = event.relatedTarget instanceof Node ? event.relatedTarget : null;
    if (!nextTarget || !event.currentTarget.contains(nextTarget)) setHasNodeFocus(false);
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
      className={classes}
      style={{ ...node.position, ...depthNodeVars(depth), ...sizingVars }}
      role="button"
      tabIndex={0}
      data-node-id={node.id}
      data-depth={depth}
      onClick={() => (isEditing ? undefined : onSelect(node.id))}
      onDoubleClick={() => beginEditLabel()}
      onContextMenu={(event) => onContextMenu(node, event)}
      onFocus={() => setHasNodeFocus(true)}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
      onPointerCancel={(event) => (isEditing ? undefined : onPointerEnd(node, event))}
      onPointerDown={(event) => (isEditing ? undefined : onPointerDown(node, event))}
      onPointerMove={(event) => (isEditing ? undefined : onPointerMove(node, event))}
      onPointerUp={(event) => (isEditing ? undefined : onPointerEnd(node, event))}
      aria-pressed={isSelected}
      aria-keyshortcuts="ArrowUp ArrowRight ArrowDown ArrowLeft Alt+ArrowUp Alt+ArrowRight Alt+ArrowDown Alt+ArrowLeft F2"
      title={isEditing ? undefined : 'Drag to move · Double-click to edit'}
    >
      <span className="node-title">
        <span className="node-icon">{node.icon ?? displayMarker.icon}</span>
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
      {!isEditing && displayMarker.label ? <span className="node-display-marker">{displayMarker.label}</span> : null}
      {!isEditing && highlightAsMcp ? <span className="node-origin-badge" aria-label="MCP由来のAIノード">MCP</span> : null}
      {showDetails && markdownBody ? (
        <div className="node-description">
          <NodeMarkdownDigest body={markdownBody} density={markdownDensity} />
        </div>
      ) : showDetails && description ? (
        <small className="node-description">{description}</small>
      ) : null}
      {showDetails
        ? node.subitems?.map((subitem) => (
            <span className="node-subitem" key={subitem}>
              {subitem}
            </span>
          ))
        : null}
    </div>
  );
});
