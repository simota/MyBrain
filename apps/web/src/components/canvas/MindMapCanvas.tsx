import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import tokens from '../../../design_tokens.json';
import { displayFilterMaxDepth, type DisplayFilterId } from '../../data/constants';
import { findDropTarget, layoutTree, treeLinkPath, type DropTarget, type NodeSize } from '../../domain/treeLayout';
import { emptyCellParent, layoutMandala, mandalaNodeIds } from '../../domain/mandalaLayout';
import { layoutPyramid, pyramidLinkPath } from '../../domain/pyramidLayout';
import {
  ancestorIds,
  buildTree,
  descendantIds,
  keyboardMove,
  navigate,
  visibleNodeIds as computeVisibleNodeIds,
  type Direction,
  type StructureView,
  type TreeMove,
} from '../../domain/treeStructure';
import { effectiveTone, isDeletableNode, isRootNode } from '../../domain/nodeContent';
import type { IdeaNode, MindMapConnection } from '../../domain/types';
import { toneLinkStroke } from '../../theme/depthStyle';
import { isEditableTarget } from '../../lib/editableTarget';
import { dropStrayCaret } from '../../lib/strayCaret';
import { useStableCallback } from '../../lib/useStableCallback';
import {
  addChildHandleTransform,
  baseCenterToViewBox,
  canvasPointToPercent,
  centerOffset,
  rendersAsFocused,
  IDENTITY_VIEWPORT,
  linkPath,
  viewBoxToCanvasPx,
  nodeDimensionsPx,
  pointToPosition,
  positionToCanvasPoint,
  ZOOM_BUTTON_STEP,
  type CanvasPoint,
  type LinkPoint,
  type Viewport,
} from './MindMapCanvas.geometry';
import { clipLink } from './linkClipping';
import { MandalaGrid } from './MandalaGrid';
import { MindMapNode, type CardPlacement } from './MindMapNode';
import { CanvasControlIcon } from './CanvasControlIcon';
import { CanvasViewOptions, MapOverview, OffscreenCues } from './CanvasViewOptions';
import { ShortcutHelp } from './ShortcutHelp';
import { StructureDock } from './StructureDock';
import { BranchComposer } from './BranchComposer';
import { MAX_NODES } from '../../domain/draftValidation';
import type { BranchDraft } from '../../state/useIdeaMap';
import { useNodeSizes } from './useNodeSizes';
import { useCanvasCenters } from './useCanvasCenters';
import { useCanvasViewport } from './useCanvasViewport';
import { SELECTED_CARD_SELECTOR, focusSelectedCardNextFrame } from './selectedCard';

// The 🔗 connect-handle is hidden per product decision. The connection machinery is kept intact
// (just unreachable from the UI) so it can be revived by flipping this flag back to true.
const SHOW_CONNECT_HANDLE = false;

// Touch/pen long-press → context menu. A press held this long without moving more than the
// tolerance (px) opens the same node menu a right-click would — the touch path to connect / add /
// delete, which is otherwise mouse-only. Pointer-move beyond the tolerance reclassifies it as a drag.
const LONG_PRESS_MS = 500;
const LONG_PRESS_MOVE_TOLERANCE = 8;

// Pointer travel (screen px) that turns a press on a card into a drag in the auto-arranged views.
const TREE_DRAG_THRESHOLD = 6;
// Connector hues used for main branches: the theme's connector palette minus its red, which is
// reserved for nodes the user marked as problems or risks.
const BRANCH_HUES = [0, 1, 2, 3, 5];
const NO_COLLAPSED_BRANCHES: ReadonlySet<string> = new Set();
const NO_CHANGED_NODES: ReadonlySet<string> = new Set();

/** The non-negative remainder, also for negative values. */
const modulo = (value: number, size: number) => ((value % size) + size) % size;

const arrowDirections: Record<string, Direction> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

const focusSelectedCard = () => focusSelectedCardNextFrame({ preventScroll: true });

// Re-export viewport types/functions so existing test imports keep working.
export type { Viewport };
export { canvasPointToPercent, zoomToward } from './MindMapCanvas.geometry';

interface MindMapCanvasProps {
  circuitLinks?: boolean;
  searchJump?: number;
  // Names the side sheet open over the canvas, if any. Opening one keeps the selected card in sight.
  coveringSheet?: string | null;
  nodes: IdeaNode[];
  connections: MindMapConnection[];
  selectedNode: IdeaNode;
  displayFilter: DisplayFilterId;
  showNodeDetails: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => boolean;
  onRedo: () => boolean;
  onAutoLayout: () => boolean;
  onSelectNode: (nodeId: string) => void;
  onMoveNode: (nodeId: string, position: IdeaNode['position']) => boolean;
  onStartMove: (nodeId: string) => boolean;
  onCommitMove: (nodeId: string, position: IdeaNode['position']) => boolean;
  onAddConnection: (sourceNodeId: string, targetNodeId: string) => boolean;
  onRemoveConnection: (connectionId: string) => boolean;
  onAddChildNode: (nodeId: string, label: string) => boolean;
  onAddBranches?: (parentId: string, branches: BranchDraft[]) => boolean;
  onAddNode: (label: string, position: IdeaNode['position']) => boolean;
  onDeleteNode: (nodeId: string) => boolean;
  onEditNode: (nodeId: string, label: string) => boolean;
  // Id of a just-created node that should open straight into label editing, plus the callback to
  // clear that intent once it has been handed to the node.
  pendingEditNodeId: string | null;
  onConsumePendingEdit: () => void;
  mcpChangedNodeIds?: ReadonlySet<string>;
  // How the tree is drawn. `free` places cards at their stored positions; the other views arrange
  // them from the tree alone and turn dragging into re-parenting and reordering.
  structure?: StructureView;
  /** The node in the middle of the mandala; the theme unless given. */
  mandalaCenterId?: string;
  collapsedIds?: ReadonlySet<string>;
  onAddSiblingNode?: (nodeId: string, label: string) => boolean;
  onMoveInTree?: (nodeId: string, move: TreeMove) => boolean;
  onToggleCollapse?: (nodeId: string) => void;
  onCancelCreation?: (nodeId: string) => boolean;
  onSelectDisplayFilter?: (filter: DisplayFilterId) => void;
  onToggleNodeDetails?: () => void;
}

interface TreeDragState {
  nodeId: string;
  startX: number;
  startY: number;
  // Offset of the dragged branch from its place in the layout, in map px.
  dx: number;
  dy: number;
  // False until the pointer has travelled far enough to mean a drag rather than a click.
  active: boolean;
  target: DropTarget | null;
}

interface DragState {
  nodeId: string;
  originNode: CanvasPoint;
  originPointer: CanvasPoint;
  // Last preview position written by pointermove. Pointerup can fire before the dragged node prop
  // rerenders, so commit from this ref instead of the possibly stale node.position prop.
  latestPosition?: IdeaNode['position'];
}

interface ContextMenuState {
  // `nodeId` is null for the canvas (empty-space) menu, set for a node's menu.
  nodeId: string | null;
  x: number;
  y: number;
}

export function MindMapCanvas({
  circuitLinks = false,
  searchJump = 0,
  coveringSheet = null,
  nodes,
  connections,
  selectedNode,
  displayFilter,
  showNodeDetails,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onAutoLayout,
  onSelectNode,
  onMoveNode,
  onStartMove,
  onCommitMove,
  onAddConnection,
  onRemoveConnection,
  onAddChildNode,
  onAddBranches,
  onAddNode,
  onDeleteNode,
  onEditNode,
  pendingEditNodeId,
  onConsumePendingEdit,
  mcpChangedNodeIds = NO_CHANGED_NODES,
  structure = 'free',
  mandalaCenterId,
  collapsedIds = NO_COLLAPSED_BRANCHES,
  onAddSiblingNode,
  onMoveInTree,
  onToggleCollapse,
  onCancelCreation,
  onSelectDisplayFilter,
  onToggleNodeDetails,
}: MindMapCanvasProps) {
  const canvasRef = useRef<HTMLElement | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  // Kept in sync with dragState so the reveal effect can read it without being a dependency.
  const dragStateRef = useRef<DragState | null>(null);
  // Live refs used by memoised callbacks so they always see the latest value without listing the
  // value itself as a useCallback dependency (which would invalidate the callback each render).
  const canvasSizeRef = useRef<ReturnType<typeof useCanvasCenters>['canvasSize']>(null);
  const selectedNodeRef = useRef<IdeaNode | null>(null);
  // viewport is initialised to IDENTITY_VIEWPORT; the ref is updated each render after the hook runs.
  const viewportRef = useRef<Viewport>(IDENTITY_VIEWPORT);
  const connectionSourceIdRef = useRef<string | null>(null);
  const [connectionSourceId, setConnectionSourceId] = useState<string | null>(null);
  // Pending touch/pen long-press: the timer that will open the context menu, and the pointer origin
  // used to cancel it if the press turns into a drag. Both null when no press is being tracked.
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  // Keyboard/pointer shortcut legend overlay; opened via the "?" key or the help button.
  const [helpOpen, setHelpOpen] = useState(false);
  const [composer, setComposer] = useState<{ parentId: string; text: string } | null>(null);
  // True only during a layout reflow so the `data-laying-out` CSS transition is live in the DOM
  // before node positions change; cleared after the animation so drag/nudge writes stay instant.
  const [isLayingOut, setIsLayingOut] = useState(false);
  // Bumped each reflow frame so link endpoints re-measure and track the cards as they glide.
  const [layoutTick, setLayoutTick] = useState(0);
  // Set true by an auto-layout action so the post-commit effect frames the tidied tree exactly once.
  const fitAfterLayoutRef = useRef(false);
  const initialFitRef = useRef(false);
  const tree = useMemo(() => buildTree(nodes), [nodes]);
  const treeView = structure === 'free' ? null : structure;
  const isMandala = structure === 'mandala';
  // Where a branch added to the map as a whole goes, and what the view is built around.
  const hubId = isMandala ? mandalaCenterId ?? tree.rootId : tree.rootId;
  const visibleNodeIdsRef = useRef<ReadonlySet<string>>(new Set());
  const visibleNodeIds = useMemo(() => {
    const next = isMandala ? mandalaNodeIds(tree, hubId) : computeVisibleNodeIds(tree, {
      // The free view has no fold controls, so it never hides a branch without a way to open it.
      collapsedIds: treeView ? collapsedIds : NO_COLLAPSED_BRANCHES,
      maxDepth: displayFilterMaxDepth[displayFilter],
      selectedId: selectedNode.id,
    });
    // Selecting a card rarely changes which cards are drawn. Keeping the set then keeps everything derived
    // from it: the layout, the card measurements and the links.
    const current = visibleNodeIdsRef.current;
    if (next.size !== current.size || [...next].some((id) => !current.has(id))) visibleNodeIdsRef.current = next;
    return visibleNodeIdsRef.current;
  }, [tree, treeView, isMandala, hubId, collapsedIds, displayFilter, selectedNode.id]);
  const visibleNodes = useMemo(() => nodes.filter((node) => visibleNodeIds.has(node.id)), [nodes, visibleNodeIds]);

  const [treeDrag, setTreeDrag] = useState<TreeDragState | null>(null);
  const treeDragRef = useRef<TreeDragState | null>(null);
  const nodeSizes = useNodeSizes(canvasRef, { enabled: treeView !== null && !isMandala, nodes: visibleNodes, showDetails: showNodeDetails });
  const mandala = useMemo(() => (isMandala ? layoutMandala(tree, hubId) : null), [isMandala, tree, hubId]);
  const layout = useMemo(() => {
    if (!treeView || treeView === 'mandala') return mandala;
    const sizeOf = (id: string): NodeSize =>
      nodeSizes.get(id) ?? nodeDimensionsPx(tree.nodeById.get(id)!, false, { showDetails: showNodeDetails });
    return treeView === 'pyramid' ? layoutPyramid(tree, visibleNodeIds, sizeOf) : layoutTree(tree, treeView, visibleNodeIds, sizeOf);
  }, [treeView, mandala, tree, visibleNodeIds, nodeSizes, showNodeDetails]);
  const draggedIds = useMemo(
    () => new Set(treeDrag?.active ? [treeDrag.nodeId, ...descendantIds(tree, treeDrag.nodeId)] : []),
    [tree, treeDrag?.active, treeDrag?.nodeId],
  );
  // A main branch keeps one hue to its tips: its own colour if the user gave it one.
  const branchColorOf = (branch: number) => {
    const branchNode = tree.nodeById.get(tree.childrenOf.get(tree.rootId)![branch])!;
    return toneLinkStroke(effectiveTone(branchNode)) ?? `var(--connector-depth-${BRANCH_HUES[branch % BRANCH_HUES.length]})`;
  };
  // Nodes as drawn: the free view uses each stored position (canvas %); the arranged views draw a
  // card where the layout puts it, as a CSS-pixel placement beside the untouched node. An unmoved
  // card keeps its placement object so the memoised card skips re-rendering.
  const placementsRef = useRef(new Map<string, CardPlacement>());
  const drawnNodes = useMemo(() => visibleNodes.map((node): { node: IdeaNode; placement?: CardPlacement } => {
    const box = layout?.boxes.get(node.id);
    if (!box) return { node };
    const shift = draggedIds.has(node.id) ? treeDrag! : { dx: 0, dy: 0 };
    // A root card is anchored at its horizontal centre (CSS translateX(-50%)), the others at their corner.
    const left = `${box.x + shift.dx + (isRootNode(node) ? box.width / 2 : 0)}px`;
    const top = `${box.y + shift.dy}px`;
    const cached = placementsRef.current.get(node.id);
    if (cached?.left === left && cached.top === top) return { node, placement: cached };
    const placement = { left, top };
    placementsRef.current.set(node.id, placement);
    return { node, placement };
  }), [visibleNodes, layout, draggedIds, treeDrag]);

  // The logic tree's level names stand above the cards and belong in the frame.
  const framedBounds = layout && { ...layout.bounds, top: layout.bounds.top - (layout.columns.length > 0 ? tokens.tree.columnLabelOffset : 0) };
  const { viewport, focusMode, isPanning, isGliding, handleZoomButton, resetZoom, fitView, cycleFocusMode, revealNode, revealBox, recenter, focusNode, handleCanvasPointerDown: handleViewportPointerDown, handleCanvasPointerMove, handleCanvasPointerEnd } =
    useCanvasViewport({ canvasRef, nodes: visibleNodes, selectedNodeId: selectedNode.id, showDetails: showNodeDetails, treeBounds: framedBounds });
  const frameMap = () => {
    const box = layout?.boxes.get(selectedNode.id);
    fitView(box ? { keepReadable: { x: box.x + box.width / 2, y: box.y + box.height / 2 } } : {});
  };
  const frameMapRef = useRef(frameMap);
  frameMapRef.current = frameMap;

  const { canvasSize, baseCenters: measuredCenters } = useCanvasCenters({
    canvasRef,
    nodes: visibleNodes,
    selectedNodeId: selectedNode.id,
    dragState,
    viewport,
    measureTick: layoutTick,
    measureCards: treeView === null,
  });
  // The layout already knows where every card ends up, including while cards are still gliding there.
  const baseCenters = useMemo(() => {
    if (!layout || !canvasSize) return measuredCenters;
    return new Map<string, LinkPoint>([...layout.boxes].map(([id, box]) => [
      id,
      { x: ((box.x + box.width / 2) / canvasSize.width) * 100, y: ((box.y + box.height / 2) / canvasSize.height) * 100 },
    ]));
  }, [layout, canvasSize, measuredCenters]);

  // Keep live refs in sync so memoised callbacks below always read the current value without listing
  // it as a useCallback dependency (which would re-create the closure each render they change).
  canvasSizeRef.current = canvasSize;
  selectedNodeRef.current = selectedNode;
  viewportRef.current = viewport;
  connectionSourceIdRef.current = connectionSourceId;

  const nodeLookup = useMemo(() => new Map(visibleNodes.map((node) => [node.id, node])), [visibleNodes]);
  const depthOf = (nodeId: string) => tree.depthOf.get(nodeId) ?? 0;

  // Link endpoints at the current zoom, before panning: the link layer as a whole is moved by the pan, so
  // a pan frame draws no link anew. A zoom frame re-derives them from the already-measured centers — pure
  // arithmetic with NO DOM read. (Panned, the endpoints are those of a fresh DOM measure: the projection
  // is the exact inverse of the normalisation done at measure time.)
  const { zoom } = viewport;
  const centers = useMemo(() => {
    if (!canvasSize) return baseCenters;
    const projected = new Map<string, LinkPoint>();
    baseCenters.forEach((base, key) => {
      projected.set(key, baseCenterToViewBox(base, { zoom, panX: 0, panY: 0 }, canvasSize));
    });
    return projected;
  }, [baseCenters, zoom, canvasSize]);

  // Build a link between two measured centers; skip if either endpoint isn't measured yet.
  const linkBetween = (
    fromKey: string,
    toKey: string,
    meta: { id: string; isActive: boolean; isCustom: boolean; accent?: string },
  ) => {
    const from = centers.get(fromKey);
    const to = centers.get(toKey);
    if (!from || !to || !canvasSize) return [];
    return [{ ...meta, d: linkPath(viewBoxToCanvasPx(from, canvasSize), viewBoxToCanvasPx(to, canvasSize)) }];
  };

  const nodeLinks = useMemo(
    () =>
      (layout ? [] : visibleNodes).flatMap((node) => {
        if (!node.parentId) return [];
        const parent = nodeLookup.get(node.parentId);
        if (!parent) return [];

        const isActive = node.id === selectedNode.id || parent.id === selectedNode.id;
        return linkBetween(parent.id, node.id, {
          id: `${parent.id}-${node.id}`,
          isActive,
          isCustom: false,
          accent: toneLinkStroke(effectiveTone(node)),
        });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- linkBetween is a stable derivation of (centers, nodeLookup); listing the inputs it reads keeps this correct without re-creating the closure.
    [layout, visibleNodes, centers, nodeLookup, selectedNode.id],
  );
  const treeLinks = useMemo(() => {
    if (!layout || !treeView || treeView === 'mandala') return [];
    const selectedPath = new Set([...ancestorIds(tree, selectedNode.id), selectedNode.id]);
    return [...layout.boxes].flatMap(([id, box]) => {
      const parentId = tree.parentOf.get(id);
      const parentBox = parentId === undefined ? undefined : layout.boxes.get(parentId);
      if (!parentBox || draggedIds.has(id)) return [];
      const tone = effectiveTone(tree.nodeById.get(id)!);
      return [{
        id,
        d: treeView === 'pyramid' ? pyramidLinkPath(parentBox, box) : treeLinkPath(treeView, parentBox, box, circuitLinks),
        tipX: box.inRow ? box.x + box.width / 2 : box.side === -1 ? box.x + box.width + 9 : box.x - 9,
        tipY: box.inRow ? box.y - 9 : box.y + box.height / 2,
        depth: box.depth,
        onPath: selectedPath.has(id),
        floating: tree.floatingIds.has(id),
        color: treeView === 'mindmap' ? toneLinkStroke(tone) ?? branchColorOf(box.branch) : undefined,
      }];
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- branchColorOf only reads `tree`.
  }, [layout, treeView, tree, circuitLinks, selectedNode.id, draggedIds]);
  // The screens around the visible one, in steps of a screen so that panning rarely changes them.
  const column = canvasSize ? Math.floor(-viewport.panX / canvasSize.width) : 0;
  const row = canvasSize ? Math.floor(-viewport.panY / canvasSize.height) : 0;
  const customLinks = useMemo(
    () =>
      (isMandala ? [] : connections).flatMap((connection) => {
        const source = nodeLookup.get(connection.sourceNodeId);
        const target = nodeLookup.get(connection.targetNodeId);
        if (!source || !target) return [];

        const isActive = source.id === selectedNode.id || target.id === selectedNode.id;
        const from = centers.get(source.id);
        const to = centers.get(target.id);
        return linkBetween(source.id, target.id, { id: connection.id, isActive, isCustom: true }).map((link) => {
          const { width, height } = canvasSize!;
          const clipped = clipLink(viewBoxToCanvasPx(from!, canvasSize!), viewBoxToCanvasPx(to!, canvasSize!), {
            left: (column - 1) * width, top: (row - 1) * height, right: (column + 3) * width, bottom: (row + 3) * height,
          });
          return { ...link, d: clipped?.d ?? '', skipped: clipped?.skipped ?? 0, whole: link.d };
        });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- linkBetween reads (centers, nodeLookup); listed here.
    [isMandala, connections, centers, canvasSize, column, row, nodeLookup, selectedNode.id],
  );
  const contextNode = contextMenu?.nodeId ? nodeLookup.get(contextMenu.nodeId) : null;
  const connectedToContextNode = contextNode
    ? connections.filter((connection) => connection.sourceNodeId === contextNode.id || connection.targetNodeId === contextNode.id)
    : [];
  const focusModeLabel = focusMode === 'center' ? 'フォーカス: 中央固定' : focusMode === 'focus' ? 'フォーカス: 中央 + ズーム' : null;

  // Cancel any pending long-press timer (drag started, pointer lifted, or component unmounting).
  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  }, []);

  useEffect(() => clearLongPress, [clearLongPress]);

  // DB-restored maps may have valid positions outside the default 0..100 viewport. Frame the map
  // once on open so persisted layouts are visible immediately without requiring the user to press F.
  useEffect(() => {
    if (initialFitRef.current || visibleNodes.length === 0) return undefined;
    let attempts = 0;
    let frame = 0;
    const run = () => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if ((!rect || rect.width === 0 || rect.height === 0) && attempts < 5) {
        attempts += 1;
        frame = requestAnimationFrame(run);
        return;
      }
      initialFitRef.current = true;
      frameMapRef.current();
    };
    frame = requestAnimationFrame(run);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot initial frame; fitView reads fresh nodes from this render.
  }, [visibleNodes.length]);

  // Changing what is drawn, or how, changes the extent of the map: frame the new one.
  const drawnAsRef = useRef({ structure, hubId, displayFilter, showNodeDetails });
  useEffect(() => {
    const previous = drawnAsRef.current;
    drawnAsRef.current = { structure, hubId, displayFilter, showNodeDetails };
    const changed = previous.structure !== structure || (isMandala && previous.hubId !== hubId) ||
      (structure !== 'free' && (previous.displayFilter !== displayFilter || previous.showNodeDetails !== showNodeDetails));
    if (!changed) return undefined;
    const frame = requestAnimationFrame(() => frameMapRef.current());
    return () => cancelAnimationFrame(frame);
  }, [structure, isMandala, hubId, displayFilter, showNodeDetails]);

  // Opening a map puts the keyboard on the selected card, so typing a structure can start at once.
  useEffect(() => {
    if (document.activeElement !== document.body) return;
    canvasRef.current?.querySelector<HTMLElement>(SELECTED_CARD_SELECTOR)?.focus({ preventScroll: true });
  }, []);

  // Older flows may still pass a transient edit intent. Clear it after render so it never
  // re-triggers; new manual nodes are named from the details panel instead.
  useEffect(() => {
    if (!pendingEditNodeId) return undefined;
    const frame = requestAnimationFrame(() => onConsumePendingEdit());
    return () => cancelAnimationFrame(frame);
  }, [pendingEditNodeId, onConsumePendingEdit]);

  // Esc cancels an in-progress connection from anywhere.
  useEffect(() => {
    if (!connectionSourceId) return undefined;

    function handleEscape(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') setConnectionSourceId(null);
    }

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [connectionSourceId]);

  const previousSize = useRef(canvasSize);
  // When the selected node changes (e.g. from the search drawer, Tab cycle, or next-node jump)
  // and its card is currently off-screen, pan the viewport to bring it into view. When already
  // visible nothing moves, and zoom is never changed. Skipped during auto-layout reflows so
  // fitView (which frames the entire tree) remains the authority for that path. Also skipped
  // during pointer-drag: the drag itself selected the node by clicking it on-canvas, so it is
  // already visible (and shifting pan mid-drag would corrupt the drag coordinates).
  useEffect(() => {
    const previous = previousSize.current;
    previousSize.current = canvasSize;
    // Let fitView handle the auto-layout path.
    if (fitAfterLayoutRef.current) return;
    // A drag-initiated select happens on a visible on-canvas node — reveal would be a no-op
    // anyway, but bail early to avoid any risk of pan-during-drag coordinate corruption.
    if (dragStateRef.current || treeDragRef.current) return;
    const base = baseCenters.get(selectedNode.id);
    if (!base) return;
    const box = layout?.boxes.get(selectedNode.id);
    if (focusMode === 'off' && box && previous && canvasSize &&
        (previous.width !== canvasSize.width || previous.height !== canvasSize.height)) {
      recenter({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
    } else if (focusMode === 'off' && box) revealBox(box);
    else if (focusMode === 'off') revealNode(base);
    else focusNode(base, focusMode);
    // Reveal on selection, layout or canvas resize. baseCenters is intentionally excluded so a
    // pan/zoom frame (which rebuilds baseCenters analytically) never triggers another reveal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNode.id, layout?.boxes.get(selectedNode.id)?.x, layout?.boxes.get(selectedNode.id)?.y, canvasSize?.width, canvasSize?.height]);

  const lastSheet = useRef(coveringSheet);
  useEffect(() => {
    if (lastSheet.current === coveringSheet) return undefined;
    lastSheet.current = coveringSheet;
    const box = layout?.boxes.get(selectedNode.id);
    if (!coveringSheet || !box) return undefined;
    // After the sheet is laid out, so its edge is where the uncovered area is measured from.
    const frame = requestAnimationFrame(() => revealBox(box));
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when a sheet opens or changes; reads this render's layout.
  }, [coveringSheet]);

  const lastJump = useRef(0);
  useEffect(() => {
    if (searchJump === lastJump.current) return;
    const base = baseCenters.get(selectedNode.id);
    if (!base) return;
    lastJump.current = searchJump;
    focusNode(base, focusMode === 'focus' ? 'focus' : 'center');
  }, [searchJump, baseCenters, selectedNode.id, focusMode, focusNode]);

  // "?" toggles the shortcut legend from anywhere on the canvas, except while typing in a field
  // (where "?" is a literal character). The overlay owns its own Esc handling once open.
  useEffect(() => {
    function handleHelpKey(event: globalThis.KeyboardEvent) {
      if (event.key !== '?') return;
      if (isEditableTarget(event.target)) return;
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
    // The auto-arranged views are always tidy, so there "tidy up" means bringing all of it into view.
    if (layout) {
      fitView({ animate: true });
      return;
    }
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
    fitView({ animate: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fitView is read fresh each render; we
    // re-run only when the node set changes (i.e. after the layout batch commits).
  }, [nodes]);

  // "L" tidies the map into a tree from anywhere on the canvas, except while typing in a field.
  useEffect(() => {
    function handleLayoutKey(event: globalThis.KeyboardEvent) {
      if (event.key.toLowerCase() !== 'l' || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      handleAutoLayoutRef.current();
    }

    window.addEventListener('keydown', handleLayoutKey);
    return () => window.removeEventListener('keydown', handleLayoutKey);
  }, []);

  // "F" fits the whole map into view from anywhere on the canvas, except while typing in a field.
  // Mirrors the zoom "%" button action and the same guard pattern as the "L" handler above.
  useEffect(() => {
    function handleFitKey(event: globalThis.KeyboardEvent) {
      if (event.key.toLowerCase() !== 'f' || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      fitView({ animate: true });
    }

    window.addEventListener('keydown', handleFitKey);
    return () => window.removeEventListener('keydown', handleFitKey);
  }, [fitView]);

  useEffect(() => {
    function handleZoomKey(event: globalThis.KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey || isEditableTarget(event.target)) return;
      const zoom = event.key === '+' || event.key === '=' ? () => handleZoomButton(ZOOM_BUTTON_STEP)
        : event.key === '-' ? () => handleZoomButton(1 / ZOOM_BUTTON_STEP)
        : event.key === '0' ? resetZoom
        : null;
      if (!zoom) return;
      event.preventDefault();
      zoom();
    }

    window.addEventListener('keydown', handleZoomKey);
    return () => window.removeEventListener('keydown', handleZoomKey);
  }, [handleZoomButton, resetZoom]);

  useEffect(() => {
    function handleFocusModeKey(event: globalThis.KeyboardEvent) {
      if (event.key.toLowerCase() !== 'f' || !event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      cycleFocusMode(baseCenters.get(selectedNode.id));
    }

    window.addEventListener('keydown', handleFocusModeKey);
    return () => window.removeEventListener('keydown', handleFocusModeKey);
  }, [baseCenters, cycleFocusMode, selectedNode.id]);

  // Arrow keys move the selection to the card that lies in that direction.
  useEffect(() => {
    function handleArrowKey(event: globalThis.KeyboardEvent) {
      const direction = arrowDirections[event.key];
      if (!direction || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if (isEditableTarget(event.target)) return;
      const active = document.activeElement;
      if (active && active !== document.body && !active.classList.contains('map-node')) return;
      event.preventDefault();
      const next = navigate(tree, baseCenters, selectedNode.id, direction, structure);
      if (next) onSelectNode(next);
      focusSelectedCard();
    }

    window.addEventListener('keydown', handleArrowKey);
    return () => window.removeEventListener('keydown', handleArrowKey);
  }, [tree, baseCenters, selectedNode.id, structure, onSelectNode]);

  // Read the pointer position in logical (%) canvas space, inverting the viewport transform.
  // Reads canvasRef and viewportRef directly so it is stable across renders that change viewport.
  const getPointerPoint = useCallback((clientX: number, clientY: number): CanvasPoint | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;

    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;

    // Invert the viewport transform so drag/context-menu math keeps operating in logical % space
    // regardless of the current pan/zoom.
    return canvasPointToPercent(clientX - rect.left, clientY - rect.top, { width: rect.width, height: rect.height }, viewportRef.current);
  // canvasRef and viewportRef are refs — their identity never changes, so the empty dep array is correct.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The cards' handlers keep one identity for the canvas's lifetime, so an edit re-renders only the cards
  // it changed.
  // completeConnection is declared below; forward-declare the ref so handleNodeSelect can call it.
  const completeConnectionRef = useRef<(targetNodeId: string) => void>(() => undefined);

  const handleNodeSelect = useStableCallback((nodeId: string) => {
    // While a connection is in progress, a click/tap/Enter on any other node completes it —
    // this is the intuitive direct path; the right-click menu remains as a fallback.
    if (connectionSourceIdRef.current && connectionSourceIdRef.current !== nodeId) {
      completeConnectionRef.current(nodeId);
      return;
    }
    onSelectNode(nodeId);
  });

  // Touch/pen: a long press opens the node's context menu — the touch parity for a right-click. It
  // first ends the optimistic drag with a no-op commit (clears the hook's drag flag, records no
  // history since the position is unchanged), then opens the menu at the press point. A drag
  // (pointer-move past the tolerance) or an early lift cancels it via clearLongPress.
  const armLongPress = useStableCallback((node: IdeaNode, event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
    const { clientX, clientY } = event;
    longPressOriginRef.current = { x: clientX, y: clientY };
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null;
      longPressOriginRef.current = null;
      if (treeDragRef.current) treeDragRef.current = null;
      else onCommitMove(node.id, node.position);
      dragStateRef.current = null;
      setDragState(null);
      setContextMenu({ nodeId: node.id, x: clientX, y: clientY });
    }, LONG_PRESS_MS);
  });

  const handleNodePointerDown = useStableCallback((node: IdeaNode, event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    // In connection mode, do not start a drag/select on pointer-down — let the click land as
    // a connection completion (handled by handleNodeSelect).
    if (connectionSourceIdRef.current) return;

    const pointer = getPointerPoint(event.clientX, event.clientY);
    if (!pointer) return;

    event.currentTarget.setPointerCapture?.(event.pointerId);
    onSelectNode(node.id);
    setContextMenu(null);
    if (treeView) {
      treeDragRef.current = { nodeId: node.id, startX: event.clientX, startY: event.clientY, dx: 0, dy: 0, active: false, target: null };
      armLongPress(node, event);
      return;
    }
    onStartMove(node.id);
    const newDrag = {
      nodeId: node.id,
      originNode: positionToCanvasPoint(
        node.position,
        centerOffset(node, rendersAsFocused(node, selectedNodeRef.current?.id), canvasSizeRef.current ?? { width: 1, height: 1 }, { showDetails: showNodeDetails }),
      ),
      originPointer: pointer,
    };
    dragStateRef.current = newDrag;
    setDragState(newDrag);

    armLongPress(node, event);
  });

  const handleNodePointerMove = useStableCallback((node: IdeaNode, event: PointerEvent<HTMLElement>) => {
    // A real drag cancels a pending touch/pen long-press once the pointer travels past the tolerance.
    const longPressOrigin = longPressOriginRef.current;
    if (longPressOrigin) {
      const dx = event.clientX - longPressOrigin.x;
      const dy = event.clientY - longPressOrigin.y;
      if (dx * dx + dy * dy > LONG_PRESS_MOVE_TOLERANCE * LONG_PRESS_MOVE_TOLERANCE) clearLongPress();
    }

    const branchDrag = treeDragRef.current;
    if (branchDrag && layout && treeView) {
      const { panX, panY, zoom } = viewportRef.current;
      const rect = canvasRef.current?.getBoundingClientRect();
      const active = branchDrag.active ||
        Math.hypot(event.clientX - branchDrag.startX, event.clientY - branchDrag.startY) > TREE_DRAG_THRESHOLD;
      if (!active || !rect || node.id === tree.rootId) return;
      const point = { x: (event.clientX - rect.left - panX) / zoom, y: (event.clientY - rect.top - panY) / zoom };
      const cellParent = mandala && emptyCellParent(tree, mandala.blocks, node.id, point);
      const next: TreeDragState = {
        ...branchDrag,
        active,
        dx: (event.clientX - branchDrag.startX) / zoom,
        dy: (event.clientY - branchDrag.startY) / zoom,
        target: cellParent
          ? { overId: cellParent, placement: 'child', move: { parentId: cellParent } }
          : findDropTarget(tree, treeView, layout.boxes, node.id, point),
      };
      treeDragRef.current = next;
      setTreeDrag(next);
      return;
    }

    // Read from the ref so this callback never takes dragState as a dep (dragState changes every
    // drag frame, which would re-create the closure and force all nodes to re-render).
    const drag = dragStateRef.current;
    if (!drag || drag.nodeId !== node.id) return;

    const pointer = getPointerPoint(event.clientX, event.clientY);
    if (!pointer) return;

    const latestPosition = pointToPosition({
      x: drag.originNode.x + pointer.x - drag.originPointer.x,
      y: drag.originNode.y + pointer.y - drag.originPointer.y,
    });
    dragStateRef.current = { ...drag, latestPosition };
    onMoveNode(node.id, latestPosition);
  });

  const handleNodePointerEnd = useStableCallback((node: IdeaNode, event: PointerEvent<HTMLElement>) => {
    // A lift always ends any pending long-press (a quick tap stays a select/tap, not a menu).
    clearLongPress();

    const branchDrag = treeDragRef.current;
    if (branchDrag) {
      treeDragRef.current = null;
      setTreeDrag(null);
      if (branchDrag.active && branchDrag.target && event.type !== 'pointercancel') {
        onMoveInTree?.(node.id, branchDrag.target.move);
        focusSelectedCard();
      }
      return;
    }

    const drag = dragStateRef.current;
    if (drag?.nodeId !== node.id) return;

    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }

    onCommitMove(node.id, drag.latestPosition ?? node.position);

    dragStateRef.current = null;
    setDragState(null);
  });

  const handleNodeNudge = useStableCallback((node: IdeaNode, delta: CanvasPoint) => {
    onSelectNode(node.id);
    if (treeView) {
      const direction: Direction = delta.x > 0 ? 'right' : delta.x < 0 ? 'left' : delta.y > 0 ? 'down' : 'up';
      const move = keyboardMove(tree, treeView, node.id, direction);
      if (move && onMoveInTree?.(node.id, move)) focusSelectedCard();
      return;
    }
    const offset = centerOffset(node, rendersAsFocused(node, selectedNodeRef.current?.id), canvasSizeRef.current ?? { width: 1, height: 1 }, { showDetails: showNodeDetails });
    const current = positionToCanvasPoint(node.position, offset);
    onMoveNode(node.id, pointToPosition({ x: current.x + delta.x, y: current.y + delta.y }));
  });

  const handleNodeContextMenu = useStableCallback((node: IdeaNode, event: MouseEvent<HTMLElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onSelectNode(node.id);
    setContextMenu({ nodeId: node.id, x: event.clientX, y: event.clientY });
  });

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
    if (target.closest('[data-node-id], button, [role="toolbar"], .node-context-menu, .connection-hint, .shortcut-help-overlay')) {
      return;
    }
    if (layout) {
      onAddChildNode(hubId, '新規ノード');
      return;
    }

    // Use the click point when the canvas is measured; otherwise fall back to centre, mirroring the
    // context-menu create path so the action always lands a node.
    const point = getPointerPoint(event.clientX, event.clientY);
    onAddNode('新規ノード', point ? pointToPosition(point) : pointToPosition({ x: 50, y: 50 }));
  }

  function handleCanvasPointerDown(event: PointerEvent<HTMLElement>) {
    if (event.button !== 0) return;
    // Only empty canvas clears the context menu and starts pan; node/overlay targets keep their own
    // pointer behaviour.
    const target = event.target as HTMLElement;
    if (target.closest('[data-node-id], button, .node-context-menu, .connection-hint')) {
      return;
    }
    setContextMenu(null);
    handleViewportPointerDown(event);
  }

  function addNodeAtContextMenu() {
    if (!contextMenu) return;
    if (layout) {
      onAddChildNode(hubId, '新規ノード');
      setContextMenu(null);
      return;
    }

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
    const sourceId = connectionSourceIdRef.current;
    if (!sourceId) return;

    onAddConnection(sourceId, targetNodeId);
    setConnectionSourceId(null);
    setContextMenu(null);
  }
  // Keep the ref in sync so the memoised handleNodeSelect can call the current closure without
  // taking connectionSourceId as a dependency (which would re-create it on every connection toggle).
  completeConnectionRef.current = completeConnection;

  function cancelConnection() {
    setConnectionSourceId(null);
  }

  function addBranch(nodeId: string) {
    onAddChildNode(nodeId, '新しい枝');
    setContextMenu(null);
  }

  const addChildTo = useStableCallback((nodeId: string) => { onAddChildNode(nodeId, '新規ノード'); });
  const commitEdit = useStableCallback(onEditNode);
  const cancelCreation = useStableCallback((nodeId: string) => { onCancelCreation?.(nodeId); });

  const hiddenCount = (nodeId: string) => descendantIds(tree, nodeId).filter((id) => !visibleNodeIds.has(id)).length;

  const selectedBox = layout?.boxes.get(selectedNode.id);
  // On the open end of a card without branches; below the card where the outward edge holds a fold control.
  const treeHandlePosition: CSSProperties = !selectedBox ? {} : structure === 'pyramid'
    ? selectedBox.inRow && !tree.childrenOf.has(selectedNode.id)
      ? { left: selectedBox.x + selectedBox.width / 2 - 12, top: selectedBox.y + selectedBox.height + 4 }
      : { left: selectedBox.x + selectedBox.width + 4, top: selectedBox.y + selectedBox.height / 2 - 12 }
    : tree.childrenOf.has(selectedNode.id)
    ? { left: selectedBox.x + selectedBox.width / 2 - 12, top: selectedBox.y + selectedBox.height - 6 }
    : {
        left: selectedBox.side === -1 ? selectedBox.x - 28 : selectedBox.x + selectedBox.width + 4,
        top: selectedBox.y + selectedBox.height / 2 - 12,
      };

  const selectedIsFolded = selectedNode.id !== tree.rootId && hiddenCount(selectedNode.id) > 0;

  const toggleBranch = useStableCallback((nodeId: string) => { onToggleCollapse?.(nodeId); });
  const togglesShown = treeDrag === null;
  const labelOf = useCallback((id: string) => tree.nodeById.get(id)?.label ?? '', [tree]);
  const branchToggles = useMemo(() => layout && togglesShown ? [...layout.boxes].flatMap(([id, box]) => {
    if (isMandala) {
      const children = tree.childrenOf.get(id)?.length ?? 0;
      const label = id === hubId ? '上の階層へ戻る' : `この枝を中心にする（${children}件）`;
      if (id === hubId ? id === tree.rootId : children === 0 || visibleNodeIds.has(tree.childrenOf.get(id)![0])) return [];
      return [
        <button
          key={`toggle-${id}`}
          type="button"
          tabIndex={-1}
          className="branch-toggle"
          aria-expanded={id === hubId ? undefined : false}
          aria-label={label}
          title={label}
          style={{ left: box.x + box.width - 15, top: box.y - 8 }}
          onClick={() => toggleBranch(id)}
        >
          {id === hubId ? '↑' : children}
        </button>,
      ];
    }
    if (id === tree.rootId || !tree.childrenOf.has(id)) return [];
    const hidden = hiddenCount(id);
    return [
      <button
        key={`toggle-${id}`}
        type="button"
        // Space folds from the keyboard, so these never lengthen the Tab order.
        tabIndex={-1}
        className={id === selectedNode.id ? 'branch-toggle of-selected' : 'branch-toggle'}
        aria-expanded={hidden === 0}
        aria-label={hidden > 0 ? `枝を開く（${hidden}件）` : '枝をたたむ'}
        title={hidden > 0 ? `枝を開く（${hidden}件）` : '枝をたたむ'}
        style={box.outletX !== undefined
          ? { left: box.outletX - 11, top: box.y + box.height + 6 }
          : { left: box.side === -1 ? box.x - 28 : box.x + box.width + 6, top: box.y + box.height / 2 - 11 }}
        onClick={() => toggleBranch(id)}
      >
        {hidden > 0 ? hidden : '−'}
      </button>,
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hiddenCount only reads `tree` and `visibleNodeIds`.
  }) : null, [layout, isMandala, hubId, togglesShown, tree, visibleNodeIds, selectedNode.id, toggleBranch]);

  const dropTarget = treeDrag?.target;
  const dropBox = dropTarget ? layout?.boxes.get(dropTarget.overId) : undefined;
  const dropIndicator = dropTarget && dropBox ? (
    <div
      className={`drop-indicator ${dropTarget.placement}`}
      style={dropTarget.placement === 'child'
        ? { left: dropBox.x - 5, top: dropBox.y - 5, width: dropBox.width + 10, height: dropBox.height + 10 }
        : dropBox.inRow ? { left: dropTarget.placement === 'before' ? dropBox.x - 6 : dropBox.x + dropBox.width + 2, top: dropBox.y, width: 4, height: dropBox.height }
        : { left: dropBox.x, top: dropTarget.placement === 'before' ? dropBox.y - 9 : dropBox.y + dropBox.height + 5, width: dropBox.width, height: 4 }}
    />
  ) : null;

  function deleteContextNode(nodeId: string) {
    onDeleteNode(nodeId);
    setContextMenu(null);
    if (connectionSourceId === nodeId) setConnectionSourceId(null);
  }

  // What follows does not depend on the viewport, so a pan or zoom frame reuses it as it is.
  const treeLinkElement = (link: (typeof treeLinks)[number]) => (
    <g key={link.id} style={{ color: link.color ?? 'var(--color-primary)' }}>
      <path
        className={['map-link', 'tree-link', link.onPath ? 'on-path' : '', link.floating ? 'floating' : ''].join(' ')}
        d={link.d}
        pathLength={link.floating ? undefined : 1}
        data-depth={link.depth}
        style={{ d: `path("${link.d}")` } as CSSProperties}
      />
      {link.onPath && (
        <rect className="link-terminal" x={link.tipX - 3.5} y={link.tipY - 3.5} width="7" height="7" rx={circuitLinks ? 1 : 3.5} />
      )}
    </g>
  );
  const treeLinkElements = useMemo(() => {
    const path = treeLinks.filter((link) => link.onPath);
    return (
      <>
        {/* Grouped so that one filter can shade all of them: a filter per link is redrawn per link. */}
        <g className="tree-links" data-receded={path.length > 0 ? 'true' : undefined}>
          {treeLinks.filter((link) => !link.onPath).map(treeLinkElement)}
        </g>
        {/* The selected path is drawn over the others. Its own group keeps the rest in place in the DOM. */}
        <g>{path.map(treeLinkElement)}</g>
      </>
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- treeLinkElement only reads its argument and `circuitLinks`, which `treeLinks` depends on.
  }, [treeLinks]);
  const centerLinkElements = useMemo(() => [...nodeLinks.map((link) => ({ ...link, whole: undefined, skipped: 0 })), ...customLinks].map((link) => (
    <path
      className={['map-link', link.isActive ? 'active' : '', link.isCustom ? 'custom-link' : ''].join(' ')}
      d={link.d}
      key={link.id}
      data-whole={link.whole}
      style={link.accent ? { stroke: link.accent } : link.skipped ? { '--skipped': link.skipped } as CSSProperties : undefined}
    />
  )), [nodeLinks, customLinks]);
  const cardElements = useMemo(() => drawnNodes.map(({ node, placement }) => (
    <MindMapNode
      key={node.id}
      node={node}
      placement={placement}
      depth={depthOf(node.id)}
      showDetails={showNodeDetails && !isMandala}
      keepSizeWhenSelected={layout !== null}
      branchColor={treeView === 'mindmap' && node.id !== tree.rootId ? branchColorOf(layout!.boxes.get(node.id)!.branch) : undefined}
      isTabStop={node.id === selectedNode.id}
      isDragging={draggedIds.has(node.id)}
      onAddChild={addChildTo}
      onCancelCreation={cancelCreation}
      isRelated={layout !== null || node.id === selectedNode.id || node.parentId === selectedNode.id || selectedNode.parentId === node.id}
      isSelected={node.id === selectedNode.id}
      onSelect={handleNodeSelect}
      onPointerDown={handleNodePointerDown}
      onPointerMove={handleNodePointerMove}
      onPointerEnd={handleNodePointerEnd}
      onNudge={handleNodeNudge}
      onContextMenu={handleNodeContextMenu}
      onCommitEdit={commitEdit}
      isConnectionSource={connectionSourceId === node.id}
      isConnectionTarget={Boolean(connectionSourceId && connectionSourceId !== node.id)}
      autoEdit={node.id === pendingEditNodeId}
      highlightAsMcp={mcpChangedNodeIds.has(node.id)}
    />
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the handlers never change identity; depthOf and branchColorOf only read `tree`.
  )), [drawnNodes, tree, treeView, isMandala, layout, showNodeDetails, selectedNode.id, selectedNode.parentId, draggedIds, connectionSourceId, pendingEditNodeId, mcpChangedNodeIds]);

  const compose = layout && onAddBranches && !connectionSourceId && !treeDrag
    ? (text: string) => {
        setContextMenu(null);
        setComposer({ parentId: selectedNode.id, text });
      }
    : undefined;
  const composerParent = composer && nodeLookup.get(composer.parentId);

  const canvas = (
    <section
      className="canvas"
      onKeyDown={(event) => {
        if (!compose || event.key !== 'Enter' || !event.shiftKey || event.metaKey || event.ctrlKey || event.altKey ||
            event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
            !(event.target as HTMLElement).classList.contains('map-node')) return;
        event.preventDefault();
        event.stopPropagation();
        compose('');
      }}
      onPaste={(event) => {
        if (!compose || !(event.target as HTMLElement).classList.contains('map-node')) return;
        const text = event.clipboardData.getData('text/plain');
        if (!text.trim().includes('\n')) return;
        event.preventDefault();
        compose(text);
      }}
      aria-label="思考キャンバス領域"
      aria-keyshortcuts="F Shift+F L ? Tab Enter Shift+Enter Space Escape Control+N Control+P ArrowUp ArrowRight ArrowDown ArrowLeft Delete Backspace"
      data-structure={structure}
      data-connecting={connectionSourceId ? 'true' : undefined}
      data-dragging={dragState || treeDrag ? 'true' : undefined}
      data-dropping={dropIndicator ? 'true' : undefined}
      data-laying-out={isLayingOut ? 'true' : undefined}
      data-panning={isPanning ? 'true' : undefined}
      data-zoom={viewport.zoom}
      onFocusCapture={dropStrayCaret}
      // A press on the empty canvas takes focus from the field only after this event.
      onMouseDownCapture={() => requestAnimationFrame(dropStrayCaret)}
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
        // The pattern repeats, so moving it by the pan's remainder looks like moving it by the pan. One tile of
        // bleed on every side keeps the canvas covered, and the browser moves the layer without repainting it.
        style={{
          inset: -72 * viewport.zoom,
          transform: `translate(${modulo(viewport.panX, 72 * viewport.zoom)}px, ${modulo(viewport.panY, 72 * viewport.zoom)}px)`,
          backgroundSize: `${72 * viewport.zoom}px ${72 * viewport.zoom}px, ${36 * viewport.zoom}px ${36 * viewport.zoom}px, ${36 * viewport.zoom}px ${36 * viewport.zoom}px`,
        }}
      />
      <svg
        className="map-links"
        viewBox={canvasSize ? `0 0 ${canvasSize.width} ${canvasSize.height}` : undefined}
        data-gliding={isGliding ? 'true' : undefined}
        style={{ '--map-zoom': viewport.zoom, transform: `translate(${viewport.panX}px, ${viewport.panY}px)` } as CSSProperties}
        aria-hidden="true"
      >
        <g
          style={{ '--link-min': 1 / viewport.zoom } as CSSProperties}
          transform={`scale(${viewport.zoom})`}
        >
          {treeLinkElements}
        </g>
        <g className="center-links">{centerLinkElements}</g>
      </svg>
      <div
        className="canvas-viewport"
        style={{ transform: `translate(${viewport.panX}px, ${viewport.panY}px) scale(${viewport.zoom})` }}
      >
        {layout?.columns.map((column) => (
          <div
            key={column.depth}
            className="tree-column-label"
            aria-hidden="true"
            style={{ left: column.x, top: layout.bounds.top - tokens.tree.columnLabelOffset, width: column.width }}
          >
            {column.depth === 0 ? 'テーマ' : `第${column.depth}階層`}
          </div>
        ))}
        {mandala && <MandalaGrid blocks={mandala.blocks} labelOf={labelOf} onCenter={toggleBranch} onAdd={addChildTo} />}
        {cardElements}
        {branchToggles}
        {dropIndicator}
        {!connectionSourceId && !dragState && !treeDrag && !isMandala ? (
          <button
            className="add-child-handle"
            type="button"
            // Anchor to the selected node's position, then offset to sit centered just below the card.
            // Root is centered via translateX(-50%) (normal width 124, height 44); other selected
            // nodes render as `.focus` (172×56) anchored top-left, so the centering math differs.
            style={layout ? treeHandlePosition : {
              ...selectedNode.position,
              transform: addChildHandleTransform(
                isRootNode(selectedNode),
                nodeDimensionsPx(selectedNode, !isRootNode(selectedNode), { showDetails: showNodeDetails }).width,
              ),
            }}
            // Accessible name is kept label-free on purpose: the handle is visually anchored to the
            // selected node, and embedding the node's label would collide with label-based queries.
            aria-label="ノードを追加"
            title="子を追加（Tab）"
            onClick={() => onAddChildNode(selectedNode.id, '新しい枝')}
            onPointerDown={(event) => event.stopPropagation()}
          >
            ＋
          </button>
        ) : null}
        {SHOW_CONNECT_HANDLE && !connectionSourceId && !isRootNode(selectedNode) ? (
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
      {focusModeLabel ? (
        <div className="focus-mode-badge" role="status" aria-live="polite">
          {focusModeLabel}
        </div>
      ) : null}
      <div className="canvas-zoom-controls" role="group" aria-label="表示倍率">
        <button type="button" aria-label="縮小" onClick={() => handleZoomButton(1 / ZOOM_BUTTON_STEP)}>
          <CanvasControlIcon id="zoom-out" />
        </button>
        <button
          type="button"
          className="zoom-level"
          aria-label={`表示倍率 ${Math.round(viewport.zoom * 100)}%、クリックで全体を表示`}
          title="全体を表示"
          onClick={() => fitView({ animate: true })}
        >
          {Math.round(viewport.zoom * 100)}%
        </button>
        <button type="button" aria-label="拡大" onClick={() => handleZoomButton(ZOOM_BUTTON_STEP)}>
          <CanvasControlIcon id="zoom-in" />
        </button>
      </div>
      <div className="canvas-history-controls" role="group" aria-label="編集履歴">
        <button type="button" aria-label="元に戻す (⌘/Ctrl+Z)" title="元に戻す (⌘/Ctrl+Z)" disabled={!canUndo} onClick={() => onUndo()}>
          <CanvasControlIcon id="undo" />
        </button>
        <button type="button" aria-label="やり直し (⌘/Ctrl+Shift+Z)" title="やり直し (⌘/Ctrl+Shift+Z)" disabled={!canRedo} onClick={() => onRedo()}>
          <CanvasControlIcon id="redo" />
        </button>
        {layout ? null : <button
          type="button"
          aria-label="ノードを整列 (L)"
          title="ノードを自動整列（放射状） (L)"
          disabled={nodes.length <= 1}
          onClick={handleAutoLayout}
        >
          <CanvasControlIcon id="layout" />
        </button>}
        <button type="button" className="help-trigger" aria-label="ショートカットを表示 (?)" title="ショートカットを表示 (?)" aria-haspopup="dialog" onClick={() => setHelpOpen(true)}>
          <CanvasControlIcon id="help" />
        </button>
      </div>
      {layout && canvasSize && !treeDrag && !connectionSourceId && (
        <MapOverview layout={layout} links={treeLinks} viewport={viewport} size={canvasSize}
          selectedId={selectedNode.id}
          onCenter={(x, y) => focusNode({ x: x * 100 / canvasSize.width, y: y * 100 / canvasSize.height }, 'center')} />
      )}
      {layout && canvasSize && !treeDrag && !connectionSourceId && !isMandala && (
        <OffscreenCues layout={layout} viewport={viewport} size={canvasSize}
          onReveal={(x, y) => focusNode({ x: x * 100 / canvasSize.width, y: y * 100 / canvasSize.height }, 'center')} />
      )}
      {onSelectDisplayFilter && onToggleNodeDetails && !isMandala ? (
        <CanvasViewOptions
          displayFilter={displayFilter}
          showNodeDetails={showNodeDetails}
          onSelectDisplayFilter={onSelectDisplayFilter}
          onToggleNodeDetails={onToggleNodeDetails}
        />
      ) : null}
      {layout ? (
        <StructureDock
          onCompose={compose && (() => compose(''))}
          isRootSelected={selectedNode.id === tree.rootId}
          branchAction={isMandala
            ? { label: selectedNode.id === hubId ? '上の階層へ' : '中心にする', icon: selectedNode.id === hubId ? 'fold' : 'unfold', disabled: selectedNode.id === tree.rootId && hubId === tree.rootId }
            : selectedIsFolded
              ? { label: '枝を開く', icon: 'unfold', disabled: false }
              : { label: '枝をたたむ', icon: 'fold', disabled: selectedNode.id === tree.rootId || !tree.childrenOf.has(selectedNode.id) }}
          onAddChild={() => addChildTo(selectedNode.id)}
          onAddSibling={() => onAddSiblingNode?.(selectedNode.id, '新規ノード')}
          onToggleCollapse={() => onToggleCollapse?.(selectedNode.id)}
          onDelete={() => { if (onDeleteNode(selectedNode.id)) focusSelectedCard(); }}
        />
      ) : null}
      {treeDrag?.active && (
        <div className="drop-guidance" role="status">
          {dropTarget ? (
            <>
              <strong>{nodeLookup.get(treeDrag.nodeId)?.label}</strong>
              <span>を</span>
              <strong>{nodeLookup.get(dropTarget.overId)?.label}</strong>
              <span>{({ child: 'の子にする', before: 'の前に移動', after: 'の後に移動' })[dropTarget.placement]}</span>
            </>
          ) : '移動先のノードに重ねてください'}
        </div>
      )}
      {helpOpen ? <ShortcutHelp onClose={() => setHelpOpen(false)} container={canvasRef.current?.closest('.studio-shell')} /> : null}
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
            ノードを追加
          </button>
          {contextNode.id !== tree.rootId && onAddSiblingNode ? (
            <button type="button" role="menuitem" onClick={() => { onAddSiblingNode(contextNode.id, '新規ノード'); setContextMenu(null); }}>
              同じ階層に追加
            </button>
          ) : null}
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
          <hr className="node-context-menu-separator" />
          <button type="button" role="menuitem" className="danger" disabled={!isDeletableNode(nodes, contextNode)} onClick={() => deleteContextNode(contextNode.id)}>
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
            {layout ? '主要な枝を追加' : '新規ノードを作成'}
          </button>
        </div>
      ) : null}
    </section>
  );

  return (
    <>
      {canvas}
      {composer && composerParent && onAddBranches && (
        <BranchComposer
          parent={composerParent.label}
          initialText={composer.text}
          remaining={MAX_NODES - nodes.length}
          onApply={(branches) => {
            if (!onAddBranches(composer.parentId, branches)) return false;
            requestAnimationFrame(() => frameMapRef.current());
            return true;
          }}
          onClose={() => { setComposer(null); focusSelectedCard(); }}
        />
      )}
    </>
  );
}
