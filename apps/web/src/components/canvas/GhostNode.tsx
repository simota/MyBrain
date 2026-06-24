import { useState } from 'react';
import type { GhostSuggestion } from '../../domain/types';

interface GhostNodeProps {
  ghost: GhostSuggestion;
  onAccept: (ghost: GhostSuggestion, edited?: boolean, editedLabel?: string) => void;
  onDismiss: (ghostId: string) => void;
  onAlternative: (ghost: GhostSuggestion) => void;
}

export function GhostNode({ ghost, onAccept, onDismiss, onAlternative }: GhostNodeProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(ghost.label);

  function startEditing() {
    setDraft(ghost.label);
    setIsEditing(true);
  }

  function confirmEdit() {
    if (draft.trim().length === 0) return;
    onAccept(ghost, true, draft);
  }

  return (
    <article
      className={['map-node', 'ghost', ghost.tone ?? 'blue'].join(' ')}
      style={ghost.position}
      data-ghost-id={ghost.id}
      aria-label={`${ghost.label} ゴースト候補`}
    >
      <span className="node-title">
        <span className="node-icon">✦</span>
        {ghost.label}
      </span>
      <small>{ghost.reason}</small>
      {isEditing ? (
        <div className="ghost-edit">
          <label htmlFor={`ghost-edit-${ghost.id}`}>正式ノード名</label>
          <input
            id={`ghost-edit-${ghost.id}`}
            value={draft}
            autoFocus
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                confirmEdit();
              }
              if (event.key === 'Escape') setIsEditing(false);
            }}
          />
          <div className="ghost-edit-actions">
            <button type="button" onClick={confirmEdit} disabled={draft.trim().length === 0}>
              この内容で正式化
            </button>
            <button type="button" onClick={() => setIsEditing(false)}>
              キャンセル
            </button>
          </div>
        </div>
      ) : (
        <div className="ghost-actions">
          <button type="button" onClick={() => onAccept(ghost)}>
            正式ノードにする
          </button>
          <button type="button" onClick={startEditing}>
            編集して正式化
          </button>
          <button type="button" onClick={() => onAlternative(ghost)}>
            別案
          </button>
          <button type="button" onClick={() => onDismiss(ghost.id)}>
            候補から外す
          </button>
        </div>
      )}
    </article>
  );
}
