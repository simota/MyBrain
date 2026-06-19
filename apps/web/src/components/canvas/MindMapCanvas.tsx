import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import type { PromptActionId } from '../../data/constants';
import { computeNodeDepths } from '../../domain/depth';
import type { GhostSuggestion, IdeaNode, MindMapConnection, Mode } from '../../domain/types';
import type { AiRequestStatus } from '../../state/useIdeaMap';
import { depthLinkStroke } from '../../theme/depthStyle';
import { CommandBar } from './CommandBar';
import { GhostNode } from './GhostNode';
import {
  baseCenterToViewBox,
  canvasPointToPercent,
  centerOffset,
  linkPath,
  pointToPosition,
  positionToCanvasPoint,
  ZOOM_BUTTON_STEP,
  type CanvasPoint,
  type LinkPoint,
  type Viewport,
} from './MindMapCanvas.geometry';
import { MindMapNode } from './MindMapNode';
import { ShortcutHelp } from './ShortcutHelp';
import { useCanvasCenters } from './useCanvasCenters';
import { useCanvasViewport } from './useCanvasViewport';

// The 🔗 connect-handle is hidden per product decision. The connection machinery is kept intact
// (just unreachable from the UI) so it can be revived by flipping this flag back to true.
const SHOW_CONNECT_HANDLE = false;

// Re-export viewport types/functions so existing test imports keep working.
export type { Viewport };
export { canvasPointToPercent, zoomToward } from './MindMapCanvas.geometry';

interface MindMapCanvasProps {
  nodes: IdeaNode[];
  connections: MindMapConnection[];
  selectedNode: IdeaNode;
  visibleGhosts: GhostSuggestion[];
  acceptedCount: number;
  aiRequestStatus: AiRequestStatus;
  mode: Mode;
  selectedPromptActionId: PromptActionId;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => boolean;
  onRedo: () => boolean;
  onAutoLayout: () => boolean;
  onSelectNode: (nodeId: string) => void;
  onSelectPromptAction: (actionId: PromptActionId) => void;
  onAcceptGhost: (ghost: GhostSuggestion, edited?: boolean, editedLabel?: string) => void;
  onDismissGhost: (ghostId: string) => void;
  onAlternativeGhost: (ghost: GhostSuggestion) => void;
  onRequestGhosts: () => Promise<void>;
  onMoveNode: (nodeId: string, position: IdeaNode['position']) => boolean;
  onAddConnection: (sourceNodeId: string, targetNodeId: string) => boolean;
  onRemoveConnection: (connectionId: string) => boolean;
  onAddChildNode: (nodeId: string, label: string) => boolean;
  onAddNode: (label: string, position: IdeaNode['position']) => boolean;
  onDeleteNode: (nodeId: string) => boolean;
  onEditNode: (nodeId: string, label: string) => boolean;
  onEditNodeDescription: (nodeId: string, description: string) => boolean;
}

interface DragState {
  nodeId: string;
  originNode: CanvasPoint;
  originPointer: CanvasPoint;
}

interface ContextMenuState {
  // `nodeId` is null for the canvas (empty-space) menu, set for a node's menu.
  nodeId: string | null;
  x: number;
  y: number;
}

export function MindMapCanvas({
  nodes,
  connections,
  selectedNode,
  visibleGhosts,
  acceptedCount,
  aiRequestStatus,
  mode,
  selectedPromptActionId,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onAutoLayout,
  onSelectNode,
  onSelectPromptAction,
  onAcceptGhost,
  onDismissGhost,
  onAlternativeGhost,
  onRequestGhosts,
  onMoveNode,
  onAddConnection,
  onRemoveConnection,
  onAddChildNode,
  onAddNode,
  onDeleteNode,
  onEditNode,
  onEditNodeDescription,
}: MindMapCanvasProps) {
  const canvasRef = useRef<HTMLElement | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [connectionSourceId, setConnectionSourceId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  // AI suggestion (ghost) frame is minimized by default; users expand it via the toggle.
  const [ghostsExpanded, setGhostsExpanded] = useState(false);
  // Keyboard/pointer shortcut legend overlay; opened via the "?" key or the help button.
  const [helpOpen, setHelpOpen] = useState(false);
  // True only during a layout reflow so the `data-laying-out` CSS transition is live in the DOM
  // before node positions change; cleared after the animation so drag/nudge writes stay instant.
  const [isLayingOut, setIsLayingOut] = useState(false);
  // Bumped each reflow frame so link endpoints re-measure and track the cards as they glide.
  const [layoutTick, setLayoutTick] = useState(0);
  // Set true by an auto-layout action so the post-commit effect frames the tidied tree exactly once.
  const fitAfterLayoutRef = useRef(false);

  const { viewport, isPanning, handleZoomButton, fitView, handleCanvasPointerDown: handleViewportPointerDown, handleCanvasPointerMove, handleCanvasPointerEnd } =
    useCanvasViewport({ canvasRef, nodes, selectedNodeId: selectedNode.id });

  const { canvasSize, baseCenters } = useCanvasCenters({
    canvasRef,
    nodes,
    visibleGhosts,
    ghostsExpanded,
    selectedNodeId: selectedNode.id,
    dragState,
    viewport,
    measureTick: layoutTick,
  });

  const nodeLookup = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
  // Tree depth per node, driving the per-level node colour and the hierarchy link colour.
  const nodeDepths = useMemo(() => computeNodeDepths(nodes), [nodes]);
  const depthOf = (nodeId: string) => nodeDepths.get(nodeId) ?? 0;

  // Live on-screen link endpoints: re-apply the viewport transform to the viewport-independent base
  // centers. This is the only viewport-dependent work per pan/zoom frame — pure arithmetic over the
  // already-measured centers, with NO DOM read. Memoised so it only recomputes when the centers or
  // the viewport actually change. Endpoints are bit-identical to a fresh DOM measure (the projection
  // is the exact inverse of the normalisation done at measure time).
  const centers = useMemo(() => {
    if (!canvasSize) return baseCenters;
    const projected = new Map<string, LinkPoint>();
    baseCenters.forEach((base, key) => {
      projected.set(key, baseCenterToViewBox(base, viewport, canvasSize));
    });
    return projected;
  }, [baseCenters, viewport, canvasSize]);

  // Drag/nudge math operates in the `position` (top-left %) model, not on rendered rects, so it
  // still needs the node-size offset to recover the corner from a right/bottom anchor.
  const offsetFor = (node: IdeaNode) => centerOffset(node, node.id === selectedNode.id, canvasSize ?? { width: 1, height: 1 });

  // Build a link between two measured centers; skip if either endpoint isn't measured yet.
  const linkBetween = (
    fromKey: string,
    toKey: string,
    meta: { id: string; isActive: boolean; isGhost: boolean; isCustom: boolean; accent?: string },
  ) => {
    const from = centers.get(fromKey);
    const to = centers.get(toKey);
    if (!from || !to) return [];
    return [{ ...meta, d: linkPath(from, to) }];
  };

  const nodeLinks = useMemo(
    () =>
      nodes.flatMap((node) => {
        if (!node.parentId) return [];
        const parent = nodeLookup.get(node.parentId);
        if (!parent) return [];

        const isActive = node.id === selectedNode.id || parent.id === selectedNode.id;
        return linkBetween(parent.id, node.id, {
          id: `${parent.id}-${node.id}`,
          isActive,
          isGhost: false,
          isCustom: false,
          accent: depthLinkStroke(depthOf(node.id)),
        });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- linkBetween/depthOf are stable derivations of (centers, nodeLookup, nodeDepths); listing the inputs they read keeps this correct without re-creating the closures.
    [nodes, centers, nodeLookup, nodeDepths, selectedNode.id],
  );
  const ghostLinks = useMemo(
    () =>
      visibleGhosts.flatMap((ghost) => {
        const parent = nodeLookup.get(ghost.parentId);
        if (!parent) return [];

        return linkBetween(parent.id, ghost.id, {
          id: `${parent.id}-${ghost.id}`,
          isActive: parent.id === selectedNode.id,
          isGhost: true,
          isCustom: false,
        });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- linkBetween reads (centers, nodeLookup); listed here.
    [visibleGhosts, centers, nodeLookup, selectedNode.id],
  );
  const customLinks = useMemo(
    () =>
      connections.flatMap((connection) => {
        const source = nodeLookup.get(connection.sourceNodeId);
        const target = nodeLookup.get(connection.targetNodeId);
        if (!source || !target) return [];

        const isActive = source.id === selectedNode.id || target.id === selectedNode.id;
        return linkBetween(connection.sourceNodeId, connection.targetNodeId, { id: connection.id, isActive, isGhost: false, isCustom: true });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- linkBetween reads (centers, nodeLookup); listed here.
    [connections, centers, nodeLookup, selectedNode.id],
  );
  const contextNode = contextMenu?.nodeId ? nodeLookup.get(contextMenu.nodeId) : null;
  const connectedToContextNode = contextNode
    ? connections.filter((connection) => connection.sourceNodeId === contextNode.id || connection.targetNodeId === contextNode.id)
    : [];

  // Esc cancels an in-progress connection from anywhere.
  useEffect(() => {
    if (!connectionSourceId) return undefined;

    function handleEscape(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') setConnectionSourceId(null);
    }

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [connectionSourceId]);

  // "?" toggles the shortcut legend from anywhere on the canvas, except while typing in a field
  // (where "?" is a literal character). The overlay owns its own Esc handling once open.
  useEffect(() => {
    function handleHelpKey(event: globalThis.KeyboardEvent) {
      if (event.key !== '?') return;
      const target = event.target as HTMLElement | null;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      event.preventDefault();
      setHelpOpen((open) => !open);
    }

    window.addEventListener('keydown', handleHelpKey);
    return () => window.removeEventListener('keydown', handleHelpKey);
  }, []);

  // Trigger a layout: flip the reflow flag. The actual reposition happens one frame later (in the
  // effect below) so the `data-laying-out` transition is already live in the DOM when positions
  // change — otherwise the browser snaps instead of gliding. Guarded like the button's disabled
  // state so an "L" press on a 0/1-node map is a clean no-op.
  function handleAutoLayout() {
    if (nodes.length <= 1) return;
    setIsLayingOut(true);
  }
  // Keep a live handle so the window "L" listener (bound once) always calls the current closure
  // (fresh nodes), never a stale first-render one.
  const handleAutoLayoutRef = useRef(handleAutoLayout);
  handleAutoLayoutRef.current = handleAutoLayout;

  // Drive the reflow: on the frame after `data-laying-out` goes live, commit the batch (so the CSS
  // transition animates rather than snaps) and arm the one-shot fit; then re-measure link endpoints
  // every frame so connectors track the gliding cards, and drop the flag once the transition ends.
  useEffect(() => {
    if (!isLayingOut) return undefined;
    // Run the measure loop slightly past the 380ms `left`/`top` transition (App.css) so the final
    // frame re-measures after the cards have settled, locking link endpoints to the final layout.
    const DURATION = 420;
    let frame = 0;
    let startedAt = 0;
    const step = (now: number) => {
      if (startedAt === 0) {
        startedAt = now;
        if (onAutoLayout()) fitAfterLayoutRef.current = true;
      }
      setLayoutTick((tick) => tick + 1);
      if (now - startedAt < DURATION) {
        frame = requestAnimationFrame(step);
      } else {
        setIsLayingOut(false);
      }
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on the flag's rising edge; onAutoLayout is read fresh from this render
  }, [isLayingOut]);

  // After the auto-layout batch commits new positions, frame the tidied tree once. Guarded by a ref
  // so ordinary position changes (drag, nudge, add) don't trigger a fit; fitView reads the fresh
  // `nodes` from this render, so it measures the laid-out positions.
  useEffect(() => {
    if (!fitAfterLayoutRef.current) return;
    fitAfterLayoutRef.current = false;
    fitView();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fitView is read fresh each render; we
    // re-run only when the node set changes (i.e. after the layout batch commits).
  }, [nodes]);

  // "L" tidies the map into a tree from anywhere on the canvas, except while typing in a field.
  useEffect(() => {
    function handleLayoutKey(event: globalThis.KeyboardEvent) {
      if (event.key.toLowerCase() !== 'l' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      event.preventDefault();
      handleAutoLayoutRef.current();
    }

    window.addEventListener('keydown', handleLayoutKey);
    return () => window.removeEventListener('keydown', handleLayoutKey);
  }, []);

  function getPointerPoint(clientX: number, clientY: number): CanvasPoint | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;

    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;

    // Invert the viewport transform so drag/context-menu math keeps operating in logical % space
    // regardless of the current pan/zoom.
    return canvasPointToPercent(clientX - rect.left, clientY - rect.top, { width: rect.width, height: rect.height }, viewport);
  }

  function handleNodeSelect(nodeId: string) {
    // While a connection is in progress, a click/tap/Enter on any other node completes it —
    // this is the intuitive direct path; the right-click menu remains as a fallback.
    if (connectionSourceId && connectionSourceId !== nodeId) {
      completeConnection(nodeId);
      return;
    }
    onSelectNode(nodeId);
  }

  function handleNodePointerDown(node: IdeaNode, event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return;
    // In connection mode, do not start a drag/select on pointer-down — let the click land as
    // a connection completion (handled by handleNodeSelect).
    if (connectionSourceId) return;

    const pointer = getPointerPoint(event.clientX, event.clientY);
    if (!pointer) return;

    event.currentTarget.setPointerCapture?.(event.pointerId);
    onSelectNode(node.id);
    setContextMenu(null);
    setDragState({
      nodeId: node.id,
      originNode: positionToCanvasPoint(node.position, offsetFor(node)),
      originPointer: pointer,
    });
  }

  function handleNodePointerMove(node: IdeaNode, event: PointerEvent<HTMLButtonElement>) {
    if (!dragState || dragState.nodeId !== node.id) return;

    const pointer = getPointerPoint(event.clientX, event.clientY);
    if (!pointer) return;

    onMoveNode(
      node.id,
      pointToPosition({
        x: dragState.originNode.x + pointer.x - dragState.originPointer.x,
        y: dragState.originNode.y + pointer.y - dragState.originPointer.y,
      }),
    );
  }

  function handleNodePointerEnd(node: IdeaNode, event: PointerEvent<HTMLButtonElement>) {
    if (dragState?.nodeId !== node.id) return;

    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
    setDragState(null);
  }

  function handleNodeNudge(node: IdeaNode, delta: CanvasPoint) {
    onSelectNode(node.id);
    const current = positionToCanvasPoint(node.position, offsetFor(node));
    onMoveNode(node.id, pointToPosition({ x: current.x + delta.x, y: current.y + delta.y }));
  }

  function handleNodeContextMenu(node: IdeaNode, event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    onSelectNode(node.id);
    setContextMenu({ nodeId: node.id, x: event.clientX, y: event.clientY });
  }

  function handleCanvasContextMenu(event: MouseEvent<HTMLElement>) {
    event.preventDefault();
    // A right-click that bubbled up from a node is stopped in handleNodeContextMenu; reaching here
    // means the user clicked empty canvas, so open the canvas (create-node) menu.
    setContextMenu({ nodeId: null, x: event.clientX, y: event.clientY });
  }

  function handleCanvasDoubleClick(event: MouseEvent<HTMLElement>) {
    // Only a double-click on empty canvas creates a node — double-clicking a node edits its label,
    // and clicks on overlay controls keep their own behaviour.
    const target = event.target as HTMLElement;
    if (target.closest('[data-node-id], [data-ghost-id], button, .command-bar, .node-context-menu, .connection-hint, .shortcut-help-overlay')) {
      return;
    }

    // Use the click point when the canvas is measured; otherwise fall back to centre, mirroring the
    // context-menu create path so the action always lands a node.
    const point = getPointerPoint(event.clientX, event.clientY);
    onAddNode('新規ノード', point ? pointToPosition(point) : pointToPosition({ x: 50, y: 50 }));
  }

  function handleCanvasPointerDown(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    // Only empty canvas clears the context menu and starts pan; node/ghost/overlay targets keep
    // their own pointer behaviour.
    const target = event.target as HTMLElement;
    if (target.closest('[data-node-id], [data-ghost-id], button, .command-bar, .node-context-menu, .connection-hint')) {
      return;
    }
    setContextMenu(null);
    handleViewportPointerDown(event);
  }

  function addNodeAtContextMenu() {
    if (!contextMenu) return;

    const point = getPointerPoint(contextMenu.x, contextMenu.y);
    const position = point ? pointToPosition(point) : pointToPosition({ x: 50, y: 50 });
    onAddNode('新規ノード', position);
    setContextMenu(null);
  }

  function startConnection(nodeId: string) {
    setConnectionSourceId(nodeId);
    setContextMenu(null);
  }

  function completeConnection(targetNodeId: string) {
    if (!connectionSourceId) return;

    onAddConnection(connectionSourceId, targetNodeId);
    setConnectionSourceId(null);
    setContextMenu(null);
  }

  function cancelConnection() {
    setConnectionSourceId(null);
  }

  function addBranch(nodeId: string) {
    onAddChildNode(nodeId, '新しい枝');
    setContextMenu(null);
  }

  function deleteContextNode(nodeId: string) {
    onDeleteNode(nodeId);
    setContextMenu(null);
    if (connectionSourceId === nodeId) setConnectionSourceId(null);
  }

  return (
    <section
      className="canvas"
      aria-label="Mind-map Canvas"
      data-connecting={connectionSourceId ? 'true' : undefined}
      data-dragging={dragState ? 'true' : undefined}
      data-laying-out={isLayingOut ? 'true' : undefined}
      data-panning={isPanning ? 'true' : undefined}
      onContextMenu={handleCanvasContextMenu}
      onDoubleClick={handleCanvasDoubleClick}
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handleCanvasPointerMove}
      onPointerUp={handleCanvasPointerEnd}
      onPointerCancel={handleCanvasPointerEnd}
      ref={canvasRef}
    >
      <div
        className="canvas-grid"
        aria-hidden="true"
        style={{
          backgroundPosition: `${viewport.panX}px ${viewport.panY}px`,
          backgroundSize: `${72 * viewport.zoom}px ${72 * viewport.zoom}px, ${36 * viewport.zoom}px ${36 * viewport.zoom}px, ${36 * viewport.zoom}px ${36 * viewport.zoom}px`,
        }}
      />
      <svg className="map-links" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {[...nodeLinks, ...customLinks, ...(ghostsExpanded ? ghostLinks : [])].map((link) => (
          <path
            className={[
              'map-link',
              link.isActive ? 'active' : '',
              link.isGhost ? 'ghost-link' : '',
              link.isCustom ? 'custom-link' : '',
            ].join(' ')}
            d={link.d}
            key={link.id}
            pathLength={1}
            style={link.accent ? { stroke: link.accent } : undefined}
          />
        ))}
      </svg>
      <div
        className="canvas-viewport"
        style={{ transform: `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})` }}
      >
        {nodes.map((node) => (
          <MindMapNode
            key={node.id}
            node={node}
            depth={depthOf(node.id)}
            isRelated={node.id === selectedNode.id || node.parentId === selectedNode.id || selectedNode.parentId === node.id}
            isSelected={node.id === selectedNode.id}
            onSelect={handleNodeSelect}
            onPointerDown={handleNodePointerDown}
            onPointerMove={handleNodePointerMove}
            onPointerEnd={handleNodePointerEnd}
            onNudge={handleNodeNudge}
            onContextMenu={handleNodeContextMenu}
            onCommitEdit={onEditNode}
            onCommitDescription={onEditNodeDescription}
            isConnectionSource={connectionSourceId === node.id}
            isConnectionTarget={Boolean(connectionSourceId && connectionSourceId !== node.id)}
          />
        ))}
        {ghostsExpanded
          ? visibleGhosts.map((ghost) => (
              <GhostNode key={ghost.id} ghost={ghost} onAccept={onAcceptGhost} onDismiss={onDismissGhost} onAlternative={onAlternativeGhost} />
            ))
          : null}
        {!connectionSourceId && !dragState ? (
          <button
            className="add-child-handle"
            type="button"
            // Anchor to the selected node's position, then offset to sit centered just below the card.
            // Root is centered via translateX(-50%) (normal width 148, height 56); other selected
            // nodes render as `.focus` (208×68) anchored top-left, so the centering math differs.
            style={{
              ...selectedNode.position,
              transform: selectedNode.id === 'root' ? 'translate(-50%, 62px)' : 'translate(calc(104px - 50%), 74px)',
            }}
            // Accessible name is kept label-free on purpose: the handle is visually anchored to the
            // selected node, and embedding the node's label would collide with label-based queries.
            aria-label="子ノードを追加"
            title="子ノードを追加（Enter）"
            onClick={() => onAddChildNode(selectedNode.id, '新しい枝')}
            onPointerDown={(event) => event.stopPropagation()}
          >
            ＋
          </button>
        ) : null}
        {SHOW_CONNECT_HANDLE && !connectionSourceId && selectedNode.id !== 'root' ? (
          <button
            className="connect-handle"
            type="button"
            style={selectedNode.position}
            aria-label="選択中のノードから接続を作成"
            title="ここから接続を作成（接続先ノードをクリック）"
            onClick={() => startConnection(selectedNode.id)}
            onPointerDown={(event) => event.stopPropagation()}
          >
            🔗
          </button>
        ) : null}
      </div>
      {visibleGhosts.length > 0 ? (
        <button
          type="button"
          className="ghost-toggle"
          aria-expanded={ghostsExpanded}
          onClick={() => setGhostsExpanded((current) => !current)}
        >
          <span className="node-icon">✦</span>
          AI提案 {visibleGhosts.length}件{ghostsExpanded ? 'を最小化' : 'を表示'}
        </button>
      ) : null}
      <div className="canvas-zoom-controls" role="group" aria-label="表示倍率">
        <button type="button" aria-label="縮小" onClick={() => handleZoomButton(1 / ZOOM_BUTTON_STEP)}>
          −
        </button>
        <button
          type="button"
          className="zoom-level"
          aria-label={`表示倍率 ${Math.round(viewport.zoom * 100)}%、クリックで全体を表示`}
          title="全体を表示"
          onClick={fitView}
        >
          {Math.round(viewport.zoom * 100)}%
        </button>
        <button type="button" aria-label="拡大" onClick={() => handleZoomButton(ZOOM_BUTTON_STEP)}>
          ＋
        </button>
      </div>
      <div className="canvas-history-controls" role="group" aria-label="編集履歴">
        <button type="button" aria-label="元に戻す (⌘/Ctrl+Z)" title="元に戻す (⌘/Ctrl+Z)" disabled={!canUndo} onClick={() => onUndo()}>
          ↶
        </button>
        <button type="button" aria-label="やり直し (⌘/Ctrl+Shift+Z)" title="やり直し (⌘/Ctrl+Shift+Z)" disabled={!canRedo} onClick={() => onRedo()}>
          ↷
        </button>
        <button
          type="button"
          aria-label="ノードを整列 (L)"
          title="ノードをツリー状に整列 (L)"
          disabled={nodes.length <= 1}
          onClick={handleAutoLayout}
        >
          ⊞
        </button>
        <button type="button" className="help-trigger" aria-label="ショートカットを表示 (?)" title="ショートカットを表示 (?)" aria-haspopup="dialog" onClick={() => setHelpOpen(true)}>
          ?
        </button>
      </div>
      {helpOpen ? <ShortcutHelp onClose={() => setHelpOpen(false)} /> : null}
      <CommandBar
        selectedNode={selectedNode}
        acceptedCount={acceptedCount}
        aiRequestStatus={aiRequestStatus}
        mode={mode}
        selectedPromptActionId={selectedPromptActionId}
        onSelectPromptAction={onSelectPromptAction}
        onRequestGhosts={onRequestGhosts}
      />
      {connectionSourceId ? (
        <div className="connection-hint" role="status">
          <span>
            接続元: {nodeLookup.get(connectionSourceId)?.label ?? '選択中'}。接続先のノードをクリックしてください。
          </span>
          <button type="button" className="connection-cancel" onClick={cancelConnection}>
            キャンセル (Esc)
          </button>
        </div>
      ) : null}
      {contextMenu && contextNode ? (
        <div
          className="node-context-menu"
          role="menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <strong>{contextNode.label}</strong>
          <button type="button" role="menuitem" onClick={() => startConnection(contextNode.id)}>
            ここから接続開始
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!connectionSourceId || connectionSourceId === contextNode.id}
            onClick={() => completeConnection(contextNode.id)}
          >
            このノードへ接続
          </button>
          <button type="button" role="menuitem" onClick={() => addBranch(contextNode.id)}>
            子ノードを追加
          </button>
          {connectedToContextNode.map((connection) => (
            <button
              key={connection.id}
              type="button"
              role="menuitem"
              onClick={() => {
                onRemoveConnection(connection.id);
                setContextMenu(null);
              }}
            >
              任意接続を削除
            </button>
          ))}
          <button type="button" role="menuitem" disabled={contextNode.id === 'root'} onClick={() => deleteContextNode(contextNode.id)}>
            ノードを削除
          </button>
        </div>
      ) : null}
      {contextMenu && !contextMenu.nodeId ? (
        <div
          className="node-context-menu"
          role="menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <button type="button" role="menuitem" onClick={addNodeAtContextMenu}>
            新規ノードを作成
          </button>
        </div>
      ) : null}
    </section>
  );
}
