import {
  memo,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { MarkdownPreview } from '../markdown/MarkdownPreview';
import { normalizeMarkdownContent } from '../../domain/markdownContent';
import type { IdeaNode } from '../../domain/types';
import { deriveNodeDisplayMarker, isRootNode } from '../../domain/nodeContent';
import { depthNodeVars } from '../../theme/depthStyle';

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
  onCommitDescription: (nodeId: string, description: string) => void;
  isConnectionSource: boolean;
  isConnectionTarget: boolean;
  // True for a node that was just created and should open straight into label editing. A primitive
  // (not a callback) so React.memo stays effective — only the freshly-created node sees it flip true.
  autoEdit: boolean;
}

// Which field is being edited. A single editing state (rather than two booleans) makes label and
// description editing mutually exclusive by construction: when `editing` is non-null, neither
// beginEdit path can start, so the two modes can never overlap.
type EditField = 'label' | 'description';
interface EditState {
  field: EditField;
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
  onCommitDescription,
  isConnectionSource,
  isConnectionTarget,
  autoEdit,
}: MindMapNodeProps) {
  // Inline editing lives entirely in local state; the confirmed map state is only touched on commit
  // via onCommitEdit / onCommitDescription. `editing` is the in-progress field + text; `null` means
  // "not editing". A single state keeps label and description editing mutually exclusive.
  const [editing, setEditing] = useState<EditState | null>(null);
  const isEditing = editing !== null;
  const isEditingLabel = editing?.field === 'label';
  const isEditingDescription = editing?.field === 'description';
  const labelInputRef = useRef<HTMLInputElement | null>(null);
  const descriptionInputRef = useRef<HTMLTextAreaElement | null>(null);

  // Focus and select-all when entering edit mode so the user can overwrite or refine immediately.
  // Depend on the field (not the whole `editing` object) so this fires once per edit session — a
  // new object identity on every keystroke would re-select and clobber the typed text.
  const editingField = editing?.field ?? null;
  useEffect(() => {
    if (!editingField) return;
    const field = editingField === 'label' ? labelInputRef.current : descriptionInputRef.current;
    field?.focus();
    field?.select();
  }, [editingField]);

  useEffect(() => {
    if (!showDetails && editing?.field === 'description') setEditing(null);
  }, [editing?.field, showDetails]);

  // Legacy auto-edit support. New manual nodes are named from the details panel, but externally
  // flagged nodes can still open the inline editor.
  useEffect(() => {
    if (autoEdit) beginEditLabel();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fire once on the autoEdit rising edge; beginEditLabel reads fresh node/editing state each call.
  }, [autoEdit]);

  const variant = isRootNode(node) ? 'root' : isSelected ? 'focus' : node.subitems ? 'child' : 'standard';
  const displayMarker = deriveNodeDisplayMarker(node);
  const markdownBody = normalizeMarkdownContent(node.markdownContent).body.trim();
  const description = node.description?.trim();
  // Colour is driven by tree depth (not the semantic `tone`): each level gets a distinct accent,
  // applied via the inline --node-* custom properties below.
  const classes = [
    'map-node',
    variant,
    isRelated ? 'related' : 'dimmed',
    isConnectionSource ? 'connection-source' : '',
    isConnectionTarget ? 'connection-target' : '',
    isEditing ? 'editing' : '',
  ].join(' ');

  function beginEditLabel() {
    // Never start a second edit on top of an in-progress one (keeps label/description exclusive).
    if (isEditing) return;
    // Editing always selects the node first so the rest of the UI reflects the active target.
    onSelect(node.id);
    setEditing({ field: 'label', draft: node.label });
  }

  function beginEditDescription() {
    if (isEditing) return;
    onSelect(node.id);
    setEditing({ field: 'description', draft: node.description ?? '' });
  }

  function commitLabel() {
    if (editing?.field !== 'label') return;
    const label = editing.draft.trim();
    setEditing(null);
    // Title edits keep a non-empty node name; display labels are edited separately in the panel.
    if (!label || label === node.label) return;
    onCommitEdit(node.id, label);
  }

  function commitDescription() {
    if (editing?.field !== 'description') return;
    const description = editing.draft.trim();
    setEditing(null);
    // Unlike the label, an empty value is allowed — it clears the description. Skip no-op edits.
    if (description === (node.description ?? '')) return;
    onCommitDescription(node.id, description);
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

  // Description is a textarea: plain Enter inserts a newline (descriptions can be multi-line), so
  // Cmd/Ctrl+Enter commits instead. Esc cancels. All keys are isolated from the node button.
  function handleDescriptionKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    event.stopPropagation();
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      commitDescription();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancelEdit();
    }
  }

  function handleLabelChange(event: ChangeEvent<HTMLInputElement>) {
    setEditing({ field: 'label', draft: event.target.value });
  }

  function handleDescriptionChange(event: ChangeEvent<HTMLTextAreaElement>) {
    setEditing({ field: 'description', draft: event.target.value });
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
      style={{ ...node.position, ...depthNodeVars(depth) }}
      role="button"
      tabIndex={0}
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
      title={isEditing ? undefined : 'Drag to move · Double-click to edit'}
    >
      <span className="node-title">
        <span className="node-icon">{node.icon ?? displayMarker.icon}</span>
        {isEditingLabel ? (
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
      {!isEditingLabel && displayMarker.label ? <span className="node-display-marker">{displayMarker.label}</span> : null}
      {showDetails && isEditingDescription ? (
        <textarea
          ref={descriptionInputRef}
          className="node-description-input"
          rows={2}
          value={editing.draft}
          aria-label="ノードの概要を編集"
          placeholder="概要を入力（Cmd/Ctrl+Enterで確定、空欄で削除）"
          onChange={handleDescriptionChange}
          onKeyDown={handleDescriptionKeyDown}
          onBlur={commitDescription}
          {...fieldPointerGuards}
        />
      ) : showDetails && markdownBody ? (
        <div
          className="node-description"
          // Stop pointer-down from reaching the button: otherwise handleNodePointerDown calls
          // setPointerCapture on the button, which retargets the subsequent dblclick to the button
          // (firing label editing) so this element's onDoubleClick never runs. The node stays
          // draggable from its title/body; the detail text is an edit affordance instead.
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          onDoubleClick={(event) => {
            event.stopPropagation();
            beginEditDescription();
          }}
        >
          <MarkdownPreview body={markdownBody} className="node-markdown-preview" compact />
        </div>
      ) : showDetails && description ? (
        <small
          className="node-description"
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          onDoubleClick={(event) => {
            event.stopPropagation();
            beginEditDescription();
          }}
        >
          {description}
        </small>
      ) : showDetails ? (
        // No description yet: a subtle placeholder gives an edit trigger for empty nodes.
        <small
          className="node-description-placeholder"
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
          onDoubleClick={(event) => {
            event.stopPropagation();
            beginEditDescription();
          }}
        >
          ＋ 概要を追加
        </small>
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
