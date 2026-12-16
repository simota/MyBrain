import type { ReactNode } from 'react';
import { CanvasControlIcon } from '../canvas/CanvasControlIcon';

interface WorkspaceNoticeProps {
  children: ReactNode;
  action?: { label: string; onSelect: () => void };
  onDismiss: () => void;
}

/** What just happened and how to go back, above the dock where the action was taken. */
export function WorkspaceNotice({ children, action, onDismiss }: WorkspaceNoticeProps) {
  return (
    <div className="workspace-notice">
      <span>{children}</span>
      {action ? <button type="button" className="workspace-notice-action" onClick={action.onSelect}>{action.label}</button> : null}
      <button type="button" className="workspace-notice-close" aria-label="お知らせを閉じる" onClick={onDismiss}>
        <CanvasControlIcon id="close" />
      </button>
    </div>
  );
}
