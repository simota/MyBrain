import { useEffect } from 'react';
import { isEditableTarget } from '../../lib/editableTarget';
import type { useIdeaMap } from '../../state/useIdeaMap';
import { focusSelectedCardNextFrame } from '../canvas/selectedCard';
import type { StructureView } from '../../domain/treeStructure';
import { structureViews } from './structureViews';

type ShortcutMap = Pick<
  ReturnType<typeof useIdeaMap>,
  | 'selectedNode'
  | 'undo'
  | 'redo'
  | 'selectNextNode'
  | 'selectPreviousNode'
  | 'addChildNode'
  | 'addSiblingNodeFor'
  | 'deleteSelectedNode'
>;

// The selected node is the one whose button is pressed. The root keeps its `root` variant class
// when selected, so a `.focus` class lookup would miss it and strand focus on <body>.
const CANVAS_CONTROL_SELECTOR = '.canvas-zoom-controls button';
const NEW_NODE_LABEL = '新規ノード';
const focusSelectedNode = () => focusSelectedCardNextFrame();

function isConnecting() {
  return document.querySelector('.canvas[data-connecting="true"]') !== null;
}

// Shortcuts act on the map only while focus is on the map: a node, nothing (<body>), or — for the
// non-navigation shortcuts — the canvas surface itself. Elsewhere native keyboard behaviour wins.
function focusIsOnMap(options: { includeCanvasSurface: boolean }) {
  const active = document.activeElement;
  if (!active || active === document.body || active.classList.contains('map-node')) return true;
  return options.includeCanvasSurface && active.classList.contains('canvas');
}

function cardHasFocus() {
  return document.activeElement?.classList.contains('map-node') ?? false;
}

/**
 * Global keyboard shortcuts of the workspace canvas (undo/redo, building, walking and folding the
 * tree, how it is drawn, panel and fullscreen toggles). Registered only once the map has started. Arrow keys belong to the canvas, which
 * knows where the cards are.
 *
 * Tab adds a child and Enter a node on the same level, as outliners do. The canvas is still never a
 * keyboard trap: only the selected card is a Tab stop, so Shift+Tab steps back out of the map, and
 * Esc moves on to the canvas controls that follow it. The shortcut legend and the canvas's
 * description both say so.
 */
export type TreeStep = 'root' | 'parent' | 'child';

interface WorkspaceShortcutOptions {
  enabled: boolean;
  onTogglePanel: () => void;
  onToggleCollapse: (nodeId: string) => void;
  onToggleAllBranches: () => void;
  onSelectStructure: (structure: StructureView) => void;
  onToggleFullscreen: () => void;
  onToggleNodeDetails: () => void;
  onStepDisplayFilter: (step: -1 | 1) => void;
  onStepInTree: (step: TreeStep) => boolean;
}

const treeStepKeys: Record<string, TreeStep> = { ArrowUp: 'parent', ArrowDown: 'child' };

export function useWorkspaceShortcuts(map: ShortcutMap, options: WorkspaceShortcutOptions) {
  const { enabled, onTogglePanel, onToggleCollapse, onToggleAllBranches, onSelectStructure, onToggleFullscreen, onToggleNodeDetails, onStepDisplayFilter, onStepInTree } = options;

  useEffect(() => {
    if (!enabled) return undefined;

    function handleShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || isEditableTarget(event.target)) return;
      if (!focusIsOnMap({ includeCanvasSurface: true })) return;

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        // ⌘/Ctrl+Z undoes; adding Shift (or ⌘/Ctrl+Y) redoes.
        event.preventDefault();
        if (event.shiftKey) map.redo();
        else map.undo();
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        map.redo();
        return;
      }

      if ((event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        onToggleFullscreen();
        return;
      }

      const treeStep = treeStepKeys[event.key];
      if (treeStep && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
        if (!focusIsOnMap({ includeCanvasSurface: false })) return;
        event.preventDefault();
        if (onStepInTree(treeStep)) focusSelectedNode();
        return;
      }

      if (event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
        const key = event.key.toLowerCase();
        if (key === 'n' || key === 'p') {
          event.preventDefault();
          if (key === 'n') map.selectNextNode();
          else map.selectPreviousNode();
          focusSelectedNode();
          return;
        }
      }

      if (event.key === 'Tab') {
        // Tab grows the tree only from a focused card. Shift+Tab and Esc are the ways out.
        if (event.shiftKey || !cardHasFocus()) return;
        event.preventDefault();
        map.addChildNode(NEW_NODE_LABEL);
        return;
      }

      if (event.key === 'Escape') {
        if (isConnecting() || !cardHasFocus()) return;
        document.querySelector<HTMLButtonElement>(CANVAS_CONTROL_SELECTOR)?.focus();
        return;
      }

      const bare = !event.metaKey && !event.ctrlKey && !event.altKey;

      if (bare && event.key === 'Home') {
        event.preventDefault();
        if (onStepInTree('root')) focusSelectedNode();
        return;
      }

      const structure = structureViews[Number(event.key) - 1];
      if (bare && structure && /^[1-9]$/.test(event.key)) {
        event.preventDefault();
        onSelectStructure(structure.id);
        return;
      }

      if (bare && (event.key === '[' || event.key === ']')) {
        event.preventDefault();
        onStepDisplayFilter(event.key === '[' ? -1 : 1);
        return;
      }

      if (bare && !event.shiftKey && event.key.toLowerCase() === 'd') {
        event.preventDefault();
        onToggleNodeDetails();
        return;
      }

      if (bare && event.shiftKey && event.key === ' ') {
        event.preventDefault();
        onToggleAllBranches();
        return;
      }

      if (event.key === ' ') {
        if (!focusIsOnMap({ includeCanvasSurface: false })) return;
        event.preventDefault();
        onToggleCollapse(map.selectedNode.id);
        return;
      }

      if (event.key === 'Enter') {
        // While a connection is in progress, the focused target node's own Enter completes it.
        if (isConnecting()) return;
        event.preventDefault();
        map.addSiblingNodeFor(map.selectedNode.id, NEW_NODE_LABEL);
        return;
      }

      if (event.key === 'Delete' || event.key === 'Backspace') {
        // Removes the selected node and its descendants; deleting the root is a no-op and the removal
        // is undoable (⌘/Ctrl+Z). Skipped mid-connection so it never races the connection's own keys.
        if (isConnecting()) return;
        event.preventDefault();
        // On success the focused node's button is gone; move focus to the node the selection falls
        // back to so keyboard and screen-reader users keep their place.
        if (map.deleteSelectedNode()) focusSelectedNode();
        return;
      }

      if (bare && event.key.toLowerCase() === 'p') {
        // "P" toggles the right Thinking Panel collapsed/expanded. Bare key only; no modifier.
        event.preventDefault();
        onTogglePanel();
      }
    }

    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [enabled, map, onTogglePanel, onToggleCollapse, onToggleAllBranches, onSelectStructure, onToggleFullscreen, onToggleNodeDetails, onStepDisplayFilter, onStepInTree]);
}

export { isConnecting as isCanvasConnecting };
