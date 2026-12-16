import { CanvasControlIcon } from './CanvasControlIcon';

interface StructureDockProps {
  isRootSelected: boolean;
  /** null when the selected node has no branch to fold. */
  isCollapsed: boolean | null;
  onAddChild: () => void;
  onAddSibling: () => void;
  onToggleCollapse: () => void;
  onDelete: () => void;
}

/** The moves that build a tree, in one fixed place: usable by touch, and it teaches their keys. */
export function StructureDock({ isRootSelected, isCollapsed, onAddChild, onAddSibling, onToggleCollapse, onDelete }: StructureDockProps) {
  return (
    <div className="structure-dock" role="toolbar" aria-label="選択ノードの操作">
      <button type="button" aria-keyshortcuts="Tab" onClick={onAddChild}>
        <CanvasControlIcon id="add-child" />
        <span>子を追加</span>
        <kbd aria-hidden="true">Tab</kbd>
      </button>
      <button type="button" aria-keyshortcuts="Enter" disabled={isRootSelected} onClick={onAddSibling}>
        <CanvasControlIcon id="add-sibling" />
        <span>同じ階層に追加</span>
        <kbd aria-hidden="true">Enter</kbd>
      </button>
      <button type="button" aria-keyshortcuts="Space" disabled={isCollapsed === null} onClick={onToggleCollapse}>
        <CanvasControlIcon id={isCollapsed ? 'unfold' : 'fold'} />
        <span>{isCollapsed ? '枝を開く' : '枝をたたむ'}</span>
        <kbd aria-hidden="true">Space</kbd>
      </button>
      <button type="button" className="danger" aria-label="選択ノードを削除" title="選択ノードを削除 (Delete)" aria-keyshortcuts="Delete" disabled={isRootSelected} onClick={onDelete}>
        <CanvasControlIcon id="delete" />
      </button>
    </div>
  );
}
