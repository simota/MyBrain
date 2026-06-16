import type { GhostSuggestion } from '../../domain/types';

interface GhostNodeProps {
  ghost: GhostSuggestion;
  onAccept: (ghost: GhostSuggestion, edited?: boolean) => void;
  onDismiss: (ghostId: string) => void;
  onAlternative: (ghost: GhostSuggestion) => void;
}

export function GhostNode({ ghost, onAccept, onDismiss, onAlternative }: GhostNodeProps) {
  return (
    <article className={['map-node', 'ghost', ghost.tone ?? 'blue'].join(' ')} style={ghost.position} aria-label={`${ghost.label} AI提案`}>
      <span className="node-title">
        <span className="node-icon">✦</span>
        {ghost.label}
      </span>
      <small>{ghost.reason}</small>
      <div className="ghost-actions">
        <button type="button" onClick={() => onAccept(ghost)}>
          採用
        </button>
        <button type="button" onClick={() => onAccept(ghost, true)}>
          編集して採用
        </button>
        <button type="button" onClick={() => onAlternative(ghost)}>
          別案
        </button>
        <button type="button" onClick={() => onDismiss(ghost.id)}>
          消す
        </button>
      </div>
    </article>
  );
}
