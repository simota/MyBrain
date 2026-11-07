import { useEffect } from 'react';
import { isEditableTarget } from '../../lib/editableTarget';
import type { useIdeaMap } from '../../state/useIdeaMap';

type ShortcutMap = Pick<
  ReturnType<typeof useIdeaMap>,
  | 'nodes'
  | 'selectedNode'
  | 'undo'
  | 'redo'
  | 'selectNextNode'
  | 'selectPreviousNode'
  | 'selectInDirection'
  | 'addChildNode'
  | 'deleteSelectedNode'
>;

// Plain arrow keys navigate the selection across the tree (↑ parent, ↓ child, ←→ siblings).
const arrowKeyToDirection: Record<string, 'up' | 'down' | 'left' | 'right'> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
};

// The selected node is the one whose button is pressed. The root keeps its `root` variant class
// when selected, so a `.focus` class lookup would miss it and strand focus on <body>.
const SELECTED_NODE_SELECTOR = '.map-node[aria-pressed="true"]';

function focusSelectedNode() {
  requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(SELECTED_NODE_SELECTOR)?.focus());
}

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

/**
 * Global keyboard shortcuts of the workspace canvas (undo/redo, node navigation, add/delete, panel
 * toggle). Registered only once the map has started.
 *
 * Tab / Shift+Tab cycle the node selection, but at the end of the cycle (last node forward, first
 * node backward) the key is left to the browser so keyboard users can always leave the canvas and
 * reach the top bar, rail and Thinking Panel — the cycle is never a keyboard trap.
 */
export function useWorkspaceShortcuts(map: ShortcutMap, options: { enabled: boolean; onTogglePanel: () => void }) {
  const { enabled, onTogglePanel } = options;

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
        if (!focusIsOnMap({ includeCanvasSurface: false })) return;
        const selectedIndex = map.nodes.findIndex((node) => node.id === map.selectedNode.id);
        const atCycleEnd = event.shiftKey ? selectedIndex <= 0 : selectedIndex >= map.nodes.length - 1;
        // Let the browser move focus out of the canvas at the end of the cycle.
        if (atCycleEnd) return;

        event.preventDefault();
        // Shift+Tab cycles backward, plain Tab forward — the OS-standard forward/back pair.
        if (event.shiftKey) map.selectPreviousNode();
        else map.selectNextNode();
        focusSelectedNode();
        return;
      }

      const arrowDirection = arrowKeyToDirection[event.key];
      if (arrowDirection) {
        // Alt+Arrow nudges the node instead and is handled (and stopped) by the node itself.
        if (!focusIsOnMap({ includeCanvasSurface: false })) return;
        event.preventDefault();
        map.selectInDirection(arrowDirection);
        focusSelectedNode();
        return;
      }

      if (event.key === 'Enter') {
        // While a connection is in progress, the focused target node's own Enter completes it.
        if (isConnecting()) return;
        event.preventDefault();
        map.addChildNode('新規ノード');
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

      if (event.key.toLowerCase() === 'p' && !event.metaKey && !event.ctrlKey && !event.altKey) {
        // "P" toggles the right Thinking Panel collapsed/expanded. Bare key only; no modifier.
        event.preventDefault();
        onTogglePanel();
      }
    }

    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [enabled, map, onTogglePanel]);
}

export { isConnecting as isCanvasConnecting };
