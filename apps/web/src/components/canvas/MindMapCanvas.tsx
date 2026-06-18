import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import tokens from '../../../design_tokens.json';
import type { PromptActionId } from '../../data/constants';
import { computeNodeDepths } from '../../domain/depth';
import type { GhostSuggestion, IdeaNode, MindMapConnection, Mode } from '../../domain/types';
import type { AiRequestStatus } from '../../state/useIdeaMap';
import { depthLinkStroke } from '../../theme/depthStyle';
import { CommandBar } from './CommandBar';
import { GhostNode } from './GhostNode';
import { MindMapNode } from './MindMapNode';
import { ShortcutHelp } from './ShortcutHelp';

// The 🔗 connect-handle is hidden per product decision. The connection machinery is kept intact
// (just unreachable from the UI) so it can be revived by flipping this flag back to true.
const SHOW_CONNECT_HANDLE = false;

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

interface LinkPoint {
  x: number;
  y: number;
}

interface CanvasPoint {
  x: number;
  y: number;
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

interface CanvasSize {
  width: number;
  height: number;
}

interface CenterOffset {
  x: number;
  y: number;
}

// Draggable world, expressed in logical canvas % (the 0–100 band is one screenful at zoom 1). The
// range extends well beyond a single screen in every direction so nodes can be spread across the
// near-infinite plane and reached by panning, while staying finite so they remain recoverable.
const CANVAS_BOUNDS = {
  minX: -400,
  maxX: 500,
  minY: -300,
  maxY: 400,
};

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function snap(value: number) {
  return Math.round(value);
}

// Viewport (pan/zoom) is ephemeral UI state, not part of the persisted map model.
// Zoom-out floor is intentionally low so the map reads as a vast, near-infinite plane.
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.5;
// Multiplicative step for the +/- zoom buttons.
const ZOOM_BUTTON_STEP = 1.2;

export interface Viewport {
  // Pan offset in canvas pixels; zoom is the scale factor (1 = 100%).
  panX: number;
  panY: number;
  zoom: number;
}

const IDENTITY_VIEWPORT: Viewport = { panX: 0, panY: 0, zoom: 1 };

// Invert the active pan/zoom transform: map a canvas-local pixel point (relative to the canvas
// top-left) back into the logical canvas % space (0–100) that node positions live in. The viewport
// transform is `translate(panX, panY) scale(zoom)` with a top-left origin, so the inverse is
// subtract-pan-then-divide-by-zoom.
export function canvasPointToPercent(localX: number, localY: number, size: CanvasSize, viewport: Viewport): CanvasPoint {
  return {
    x: ((localX - viewport.panX) / viewport.zoom / size.width) * 100,
    y: ((localY - viewport.panY) / viewport.zoom / size.height) * 100,
  };
}

// Zoom by `factor` (clamped to [MIN_ZOOM, MAX_ZOOM]) while keeping the canvas-local point
// (localX, localY) visually fixed — the standard "zoom toward the cursor" behaviour. Pan is
// adjusted by the effective zoom ratio so the point under the cursor does not drift.
export function zoomToward(viewport: Viewport, factor: number, localX: number, localY: number): Viewport {
  const zoom = clamp(viewport.zoom * factor, MIN_ZOOM, MAX_ZOOM);
  const ratio = zoom / viewport.zoom;
  return {
    zoom,
    panX: localX - (localX - viewport.panX) * ratio,
    panY: localY - (localY - viewport.panY) * ratio,
  };
}

// Pixel dimensions of each rendered node variant, pulled from the design tokens. A node renders
// `focus` when selected, `child` when it has subitems, otherwise `standard`. Heights follow the
// CSS: only `.focus` overrides the height, everything else keeps the standard height. Used by the
// drag/nudge coordinate math only — link rendering uses measured DOM rects instead.
function nodeDimensionsPx(node: IdeaNode, isSelected: boolean) {
  if (isSelected) return { width: tokens.node.focused.width, height: tokens.node.focused.height };
  if (node.subitems) return { width: tokens.node.child.width, height: tokens.node.normal.height };
  return { width: tokens.node.normal.width, height: tokens.node.normal.height };
}

// Half the node size as a fraction of the MEASURED canvas — the offset from a right/bottom anchor
// back to the node's top-left corner that the drag math operates in.
function centerOffset(node: IdeaNode, isSelected: boolean, canvas: CanvasSize): CenterOffset {
  const { width, height } = nodeDimensionsPx(node, isSelected);
  return {
    x: (width / 2 / canvas.width) * 100,
    y: (height / 2 / canvas.height) * 100,
  };
}

function positionToCanvasPoint(position: IdeaNode['position'], offset: CenterOffset) {
  // right/bottom anchors measure to the far edge, so subtract the full node size (2× the
  // half-size center offset) to recover the top-left corner the drag math operates on.
  const x =
    typeof position.left === 'string'
      ? Number.parseFloat(position.left)
      : typeof position.right === 'string'
        ? 100 - Number.parseFloat(position.right) - offset.x * 2
        : 50;
  const y =
    typeof position.top === 'string'
      ? Number.parseFloat(position.top)
      : typeof position.bottom === 'string'
        ? 100 - Number.parseFloat(position.bottom) - offset.y * 2
        : 50;

  return { x, y };
}

function pointToPosition(point: CanvasPoint): IdeaNode['position'] {
  return {
    left: `${snap(clamp(point.x, CANVAS_BOUNDS.minX, CANVAS_BOUNDS.maxX))}%`,
    top: `${snap(clamp(point.y, CANVAS_BOUNDS.minY, CANVAS_BOUNDS.maxY))}%`,
  };
}

function linkPath(from: LinkPoint, to: LinkPoint) {
  const midX = (from.x + to.x) / 2;
  return `M ${from.x} ${from.y} C ${midX} ${from.y}, ${midX} ${to.y}, ${to.x} ${to.y}`;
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
  // Real measured canvas pixel size; null until first layout. Drag math still needs this to
  // translate node-size offsets, and the connect-handle relies on it for the same reason.
  const [canvasSize, setCanvasSize] = useState<CanvasSize | null>(null);
  // Measured visual CENTER of each rendered node/ghost, in SVG viewBox units (0–100). Links are
  // drawn between these real centers — not derived from `node.position` — because CSS transforms
  // on `.map-node` (root `translateX(-50%)`, root/focus `scale()`, hover `translateY`) move the
  // card away from its `position`, so only the rendered rect tells us where the card actually is.
  // The geometric center is transform-invariant under `scale`/`translateX(-50%)` (origin: center),
  // so a single layout measurement stays correct through enter/scale/hover animations.
  const [centers, setCenters] = useState<Map<string, LinkPoint>>(() => new Map());
  // Pan/zoom of the whole map. Ephemeral UI state — never persisted (see CHARTER scope guardrails).
  const [viewport, setViewport] = useState<Viewport>(IDENTITY_VIEWPORT);
  const [isPanning, setIsPanning] = useState(false);
  const panStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originPanX: number;
    originPanY: number;
  } | null>(null);

  const nodeLookup = new Map(nodes.map((node) => [node.id, node]));
  // Tree depth per node, driving the per-level node colour and the hierarchy link colour.
  const nodeDepths = useMemo(() => computeNodeDepths(nodes), [nodes]);
  const depthOf = (nodeId: string) => nodeDepths.get(nodeId) ?? 0;

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const measure = () => {
      const rect = canvas.getBoundingClientRect();
      // Fall back to a sane size when the canvas hasn't been laid out (e.g. jsdom reports 0×0).
      const width = rect.width > 0 ? rect.width : 1024;
      const height = rect.height > 0 ? rect.height : 768;
      setCanvasSize({ width, height });

      // Convert each measured card center into the SVG viewBox space (preserveAspectRatio="none",
      // so x and y map independently to the canvas width/height).
      const toViewBox = (clientX: number, clientY: number): LinkPoint => ({
        x: ((clientX - rect.left) / width) * 100,
        y: ((clientY - rect.top) / height) * 100,
      });
      const next = new Map<string, LinkPoint>();
      canvas.querySelectorAll<HTMLElement>('[data-node-id], [data-ghost-id]').forEach((element) => {
        const key = element.dataset.nodeId ?? element.dataset.ghostId;
        if (!key) return;
        const box = element.getBoundingClientRect();
        next.set(key, toViewBox(box.left + box.width / 2, box.top + box.height / 2));
      });
      setCenters(next);
    };
    measure();

    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(canvas);
    return () => observer.disconnect();
    // Re-measure whenever the rendered cards can move: node/ghost sets, selection (changes the
    // focused card size), ghost expansion, live drag (the dragged card re-renders each move), and
    // pan/zoom (the viewport transform moves every card on screen).
  }, [nodes, visibleGhosts, ghostsExpanded, selectedNode.id, dragState, viewport]);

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

  const nodeLinks = nodes.flatMap((node) => {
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
  });
  const ghostLinks = visibleGhosts.flatMap((ghost) => {
    const parent = nodeLookup.get(ghost.parentId);
    if (!parent) return [];

    return linkBetween(parent.id, ghost.id, {
      id: `${parent.id}-${ghost.id}`,
      isActive: parent.id === selectedNode.id,
      isGhost: true,
      isCustom: false,
    });
  });
  const customLinks = connections.flatMap((connection) => {
    const source = nodeLookup.get(connection.sourceNodeId);
    const target = nodeLookup.get(connection.targetNodeId);
    if (!source || !target) return [];

    const isActive = source.id === selectedNode.id || target.id === selectedNode.id;
    return linkBetween(connection.sourceNodeId, connection.targetNodeId, { id: connection.id, isActive, isGhost: false, isCustom: true });
  });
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

  // Wheel input: a plain scroll/swipe pans the map, while ctrl/⌘ + wheel (which is also what the
  // browser reports for a trackpad pinch) zooms toward the pointer. Registered as a native,
  // non-passive listener so preventDefault can stop the page from scrolling.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const handleWheel = (event: globalThis.WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-event.deltaY * 0.0015);
        setViewport((current) => zoomToward(current, factor, event.clientX - rect.left, event.clientY - rect.top));
      } else {
        setViewport((current) => ({ ...current, panX: current.panX - event.deltaX, panY: current.panY - event.deltaY }));
      }
    };

    canvas.addEventListener('wheel', handleWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', handleWheel);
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
    // Only empty canvas starts a pan — let nodes, ghosts, and overlay controls keep their own
    // pointer behaviour (the pointerdown bubbles here from them too).
    const target = event.target as HTMLElement;
    if (target.closest('[data-node-id], [data-ghost-id], button, .command-bar, .node-context-menu, .connection-hint')) {
      return;
    }

    setContextMenu(null);
    panStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originPanX: viewport.panX,
      originPanY: viewport.panY,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setIsPanning(true);
  }

  function handleCanvasPointerMove(event: PointerEvent<HTMLElement>) {
    const pan = panStateRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;

    setViewport((current) => ({
      ...current,
      panX: pan.originPanX + (event.clientX - pan.startX),
      panY: pan.originPanY + (event.clientY - pan.startY),
    }));
  }

  function handleCanvasPointerEnd(event: PointerEvent<HTMLElement>) {
    const pan = panStateRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;

    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    panStateRef.current = null;
    setIsPanning(false);
  }

  // +/- buttons zoom toward the canvas center.
  function handleZoomButton(factor: number) {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    setViewport((current) => zoomToward(current, factor, rect.width / 2, rect.height / 2));
  }

  // Frame every node within the viewport — the "go back to my content" action for a canvas where
  // nodes can be spread far across the plane. Falls back to the identity viewport when there is
  // nothing measured to fit.
  function fitView() {
    const canvas = canvasRef.current;
    const rect = canvas?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0 || nodes.length === 0) {
      setViewport(IDENTITY_VIEWPORT);
      return;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of nodes) {
      const { x, y } = positionToCanvasPoint(node.position, offsetFor(node));
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }

    // Padding (in logical %) leaves breathing room around the content and absorbs node card size.
    const padding = 16;
    const spanX = Math.max(maxX - minX, 1) + padding * 2;
    const spanY = Math.max(maxY - minY, 1) + padding * 2;
    const zoom = clamp(Math.min(100 / spanX, 100 / spanY), MIN_ZOOM, MAX_ZOOM);
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    setViewport({
      zoom,
      panX: rect.width / 2 - (centerX / 100) * rect.width * zoom,
      panY: rect.height / 2 - (centerY / 100) * rect.height * zoom,
    });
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
