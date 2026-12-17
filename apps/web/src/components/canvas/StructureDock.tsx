import { CanvasControlIcon, type CanvasControlIconId } from './CanvasControlIcon';

interface StructureDockProps {
  isRootSelected: boolean;
  /** What Space does with the selected node in this view. */
  branchAction: { label: string; icon: CanvasControlIconId; disabled: boolean };
  onAddChild: () => void;
  onCompose?: () => void;
  onAddSibling: () => void;
  onToggleCollapse: () => void;
  onDelete: () => void;
}

/** The moves that build a tree, in one fixed place: usable by touch, and it teaches their keys. */
export function StructureDock({ isRootSelected, branchAction, onAddChild, onCompose, onAddSibling, onToggleCollapse, onDelete }: StructureDockProps) {
  return (
    <div className="structure-dock" role="toolbar" aria-label="選択ノードの操作">
      <button type="button" aria-keyshortcuts="Tab" title="子を追加 (Tab)" onClick={onAddChild}>
        <CanvasControlIcon id="add-child" />
        <span>子を追加</span>
        <kbd aria-hidden="true">Tab</kbd>
      </button>
      <button type="button" aria-keyshortcuts="Enter" title="同じ階層に追加 (Enter)" disabled={isRootSelected} onClick={onAddSibling}>
        <CanvasControlIcon id="add-sibling" />
        <span>同じ階層に追加</span>
        <kbd aria-hidden="true">Enter</kbd>
      </button>
      {onCompose && (
        <button type="button" className="compose-trigger" title="一括入力 (Shift + Enter)" aria-haspopup="dialog" aria-keyshortcuts="Shift+Enter" onClick={onCompose}>
          <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" aria-hidden="true">
            <path d="M3 12h2c6 0 2-8 8-8h2M5 12h10M5 12c6 0 2 8 8 8h2" />
            {[4, 12, 20].map((y) => <circle key={y} cx="18" cy={y} r="2.5" />)}
          </svg>
          <span>一括入力</span>
          <kbd aria-hidden="true">⇧ ↵</kbd>
        </button>
      )}
      <button type="button" aria-keyshortcuts="Space" title={`${branchAction.label} (Space)`} disabled={branchAction.disabled} onClick={onToggleCollapse}>
        <CanvasControlIcon id={branchAction.icon} />
        <span>{branchAction.label}</span>
        <kbd aria-hidden="true">Space</kbd>
      </button>
      <button type="button" className="danger" aria-label="選択ノードを削除" title="選択ノードを削除 (Delete)" aria-keyshortcuts="Delete" disabled={isRootSelected} onClick={onDelete}>
        <CanvasControlIcon id="delete" />
        <span className="dock-touch-label">削除</span>
      </button>
    </div>
  );
}
