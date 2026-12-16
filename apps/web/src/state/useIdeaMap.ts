import { useEffect, useMemo, useRef, useState } from 'react';
import { UNTITLED_CANVAS_TITLE } from './useCanvasLibrary';
import { promptActions, type PromptActionId } from '../data/constants';
import { initialNodes, makeRootNode } from '../data/seed';
import { childSlotPosition, computeAutoLayout, type AutoLayoutOptions } from '../domain/autoLayout';
import { buildCurrentDraft, buildExportMarkdown } from '../domain/exportContent';
import { buildHypothesis } from '../domain/hypothesis';
import { normalizeMarkdownContent } from '../domain/markdownContent';
import { deriveNodeDisplayMarker, isRootNode, normalizeNodeMarkdownContent } from '../domain/nodeContent';
import { makeNode } from '../domain/nodeFactory';
import { pointToPosition, positionToCanvasPoint } from '../domain/nodePosition';
import { beforeNext, buildTree, canMoveUnder, descendantIds, nodeSide, type TreeMove } from '../domain/treeStructure';
import type {
  IdeaNode,
  MindMapConnection,
  NodeComment,
  NodePosition,
} from '../domain/types';
import {
  createPersistenceClient,
  type LocalIdeaMapDraft,
  type PersistenceClient,
  type RemoteMapRef,
} from '../lib/persistence';
import { copyText } from '../lib/clipboard';
import { getDesktopRuntimeConfig } from '../lib/desktopRuntime';
import { MapSaveQueue, type MapSaveStatus } from '../lib/mapSaveQueue';
import { isLocalIdeaMapDraft, MAX_NODES, DRAFT_LIMITS, withinTextLimit, utf8Bytes, draftFitsRequest, isNodePosition } from '../domain/draftValidation';

export type RemoteSaveStatus = MapSaveStatus;

export interface BranchDraft {
  label: string;
  children: BranchDraft[];
}

// Lightweight metadata the document reports to its owner (the canvas library) on every autosave.
export interface PersistedCanvasMeta {
  title: string;
  nodeCount: number;
  updatedAt: number;
}

interface UseIdeaMapOptions {
  initialDraft?: LocalIdeaMapDraft;
  // Notified on each autosave so the canvas index can track title / node count / recency.
  onPersist?: (meta: PersistedCanvasMeta) => void;
  onDraftPersist?: (draft: LocalIdeaMapDraft) => void;
  remoteMapId?: string;
  remoteRevision?: number;
  persistenceClient?: PersistenceClient | null;
  onRemotePersist?: (remote: RemoteMapRef) => void;
  onSync?: () => void;
  saveStatus?: RemoteSaveStatus;
}

// A point-in-time copy of the whole editable document, used by the undo/redo stack. Selection is
// captured too so undo restores not just the data but the focus the user was looking at; only the
// document fields (nodes…theme) drive change detection — selection-only moves are not undoable.
interface DocumentSnapshot {
  nodes: IdeaNode[];
  connections: MindMapConnection[];
  nodeComments: NodeComment[];
  theme: string;
  selectedNodeId: string;
  selectedPromptActionId: PromptActionId;
}

// Cap on retained history depth — deep enough to cover a real editing session, bounded so a long
// session can't grow memory without limit.
const MAX_HISTORY_DEPTH = 60;
const LEGACY_LOCAL_DRAFT_KEY = 'ideamap.local-draft.v1';

function readLegacyLocalDraft(): LocalIdeaMapDraft | undefined {
  if (typeof localStorage === 'undefined') return undefined;

  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LEGACY_LOCAL_DRAFT_KEY) ?? '');
    if (!isLocalIdeaMapDraft(parsed)) {
      return undefined;
    }
    return parsed;
  } catch (_error: unknown) {
    return undefined;
  }
}

function writeLegacyLocalDraft(draft: LocalIdeaMapDraft): boolean {
  try { localStorage.setItem(LEGACY_LOCAL_DRAFT_KEY, JSON.stringify(draft)); return true; }
  catch { return false; }
}

function documentChanged(a: DocumentSnapshot, b: DocumentSnapshot) {
  // All document arrays/values are replaced by reference on every mutation (setNodes(map(...)) etc),
  // so a reference compare is a correct and cheap "did the document change?" test.
  return (
    a.nodes !== b.nodes ||
    a.connections !== b.connections ||
    a.nodeComments !== b.nodeComments ||
    a.theme !== b.theme
  );
}

function maxSequence(items: string[], prefix: string) {
  return items.reduce((max, item) => {
    if (!item.startsWith(prefix)) return max;

    const value = Number(item.slice(prefix.length));
    return Number.isInteger(value) && value > max ? value : max;
  }, 0);
}

function commentCreatedAtLabel(date = new Date()) {
  return date.toISOString().slice(0, 16).replace('T', ' ');
}

function isPromptActionId(value: unknown): value is PromptActionId {
  return typeof value === 'string' && promptActions.some((action) => action.id === value);
}

function collectNodeAndDescendantIds(nodes: IdeaNode[], nodeId: string) {
  const ids = new Set([nodeId]);
  let changed = true;

  while (changed) {
    changed = false;
    for (const node of nodes) {
      if (node.parentId && ids.has(node.parentId) && !ids.has(node.id)) {
        ids.add(node.id);
        changed = true;
      }
    }
  }

  return ids;
}

export function useIdeaMap(_unusedAiClient?: unknown, options: UseIdeaMapOptions = {}) {
  const persistenceClient = useMemo(
    () => options.persistenceClient ?? createPersistenceClient(),
    [options.persistenceClient],
  );
  // Held in a ref so a fresh onPersist identity each render does not re-trigger the autosave effect.
  const onPersistRef = useRef(options.onPersist);
  onPersistRef.current = options.onPersist;
  const onDraftPersistRef = useRef(options.onDraftPersist);
  onDraftPersistRef.current = options.onDraftPersist;
  const onRemotePersistRef = useRef(options.onRemotePersist);
  onRemotePersistRef.current = options.onRemotePersist;

  const restoredDraft = options.initialDraft ?? (!options.remoteMapId ? readLegacyLocalDraft() : undefined);
  const [hasStarted, setHasStarted] = useState(restoredDraft?.hasStarted ?? false);
  const [theme, setTheme] = useState(restoredDraft?.theme ?? 'BtoB SaaS');
  const [nodes, setNodes] = useState<IdeaNode[]>((restoredDraft?.nodes.length === 0 ? [makeRootNode(restoredDraft.theme)] : restoredDraft?.nodes ?? initialNodes).map((node) => ({ ...node, markdownContent: normalizeNodeMarkdownContent(node) })));
  const nodeCountRef = useRef(nodes.length);
  nodeCountRef.current = nodes.length;
  const [editingError, setEditingError] = useState<string | null>(null);
  const [connections, setConnections] = useState<MindMapConnection[]>(restoredDraft?.connections ?? []);
  const connectionsRef = useRef(restoredDraft?.connections ?? []);
  const [nodeComments, setNodeComments] = useState<NodeComment[]>(restoredDraft?.nodeComments ?? []);
  const [remoteSaveStatus, setRemoteSaveStatus] = useState<RemoteSaveStatus>(options.remoteMapId && !persistenceClient ? 'unconfigured' : 'idle');
  const [selectedNodeId, setSelectedNodeId] = useState(restoredDraft?.selectedNodeId ?? 'faq');
  // The id of a just-created node that should open straight into title editing.
  const [pendingEditNodeId, setPendingEditNodeId] = useState<string | null>(null);
  const [selectedPromptActionId, setSelectedPromptActionId] = useState<PromptActionId>(
    restoredDraft?.selectedPromptActionId ?? 'customer_profile',
  );
  const creationOrigin = useRef<{ nodeId: string; selectedNodeId: string } | null>(null);
  const manualNodeSequence = useRef(maxSequence((restoredDraft?.nodes ?? initialNodes).map((node) => node.id), 'user-node-'));
  const commentSequence = useRef(maxSequence((restoredDraft?.nodeComments ?? []).map((comment) => comment.id), 'local-comment-'));
  const remoteRevisionRef = useRef(options.remoteRevision);
  const [savedRevision, setSavedRevision] = useState(options.remoteRevision);
  const contextSessionId = useMemo(() => crypto.randomUUID(), [options.remoteMapId]);
  const saveQueue = useMemo(() => !options.onSync && options.remoteMapId && persistenceClient ? new MapSaveQueue({
    revision: options.remoteRevision,
    save: (draft, revision, requestId) => persistenceClient.saveMap({ mapId: options.remoteMapId!, expectedRevision: revision, requestId, draft }),
    onSaved: (_draft, remote) => {
      remoteRevisionRef.current = remote.revision;
      setSavedRevision(remote.revision);
      onRemotePersistRef.current?.(remote);
    },
    onStatus: setRemoteSaveStatus,
  }) : null, [options.remoteMapId, Boolean(options.onSync), persistenceClient]);

  useEffect(() => {
    remoteRevisionRef.current = options.remoteRevision;
    setSavedRevision(options.remoteRevision);
  }, [options.remoteRevision]);

  useEffect(() => () => { void saveQueue?.flush(); }, [saveQueue]);

  useEffect(() => () => {
    if (options.remoteMapId && getDesktopRuntimeConfig()?.desktopMode) {
      void persistenceClient?.clearCurrentMapContext?.({ sessionId: contextSessionId }).catch(() => {});
    }
  }, [contextSessionId, options.remoteMapId, persistenceClient]);

  useEffect(() => {
    if (!options.remoteMapId) {
      setRemoteSaveStatus('idle');
      return;
    }
    if (!persistenceClient) {
      setRemoteSaveStatus('unconfigured');
      return;
    }

    setRemoteSaveStatus('idle');
  }, [options.remoteMapId, persistenceClient]);

  // Undo/redo stacks. `present` is the last committed snapshot; user edits push it onto `past`,
  // undo/redo shuttle snapshots between `past`/`future`. Held in refs (not state) because the stacks
  // are mutated imperatively; `historyVersion` is bumped to re-render so canUndo/canRedo stay fresh.
  const history = useRef<{ past: DocumentSnapshot[]; future: DocumentSnapshot[] }>({ past: [], future: [] });
  const presentSnapshot = useRef<DocumentSnapshot | null>(null);
  // True only while a snapshot is being applied by undo/redo, so the recording effect skips it
  // instead of recording the restore as a brand-new edit.
  const isRestoring = useRef(false);
  const [historyVersion, setHistoryVersion] = useState(0);
  // True while a node drag is in progress. Both the history effect and the remote autosave effect
  // check this ref and skip their work during the drag; only the final commitMove clears it,
  // allowing a single snapshot and save to happen at drag-end.
  const isDragging = useRef(false);
  // The nodes array reference captured at drag-start. Compared with the nodes reference at
  // commitMove time: if they differ (the drag actually moved the node), the history effect records
  // exactly one entry for the whole drag, not one per pointermove frame.
  const preDragNodes = useRef<IdeaNode[] | null>(null);

  connectionsRef.current = connections;

  const selectedNode = nodes.find((node) => node.id === selectedNodeId) ?? nodes[0] ?? makeRootNode(theme);
  const selectedPromptAction = promptActions.find((action) => action.id === selectedPromptActionId) ?? promptActions[0];
  const acceptedNodes = nodes.filter((node) => node.parentId === selectedNode.id && node.createdBy === 'ai');
  const selectedNodeComments = nodeComments.filter((comment) => comment.nodeId === selectedNode.id);
  const selectedNodeMarkdownContent = useMemo(() => normalizeMarkdownContent(selectedNode.markdownContent), [selectedNode.markdownContent]);
  const hypothesis = useMemo(() => buildHypothesis(selectedNode, nodes), [nodes, selectedNode]);
  const currentDraft = useMemo(
    () => buildCurrentDraft({ hasStarted, theme, nodes, connections, nodeComments, selectedNodeId: selectedNode.id, selectedPromptActionId }),
    [connections, hasStarted, nodeComments, nodes, selectedNode.id, selectedPromptActionId, theme],
  );
  const markdownDraft = useMemo(() => buildExportMarkdown(currentDraft), [currentDraft]);

  function acceptEdit(valid: boolean, message: string): boolean {
    setEditingError(valid ? null : message);
    return valid;
  }

  function acceptText(value: string, max: number, name: string): boolean {
    return acceptEdit(withinTextLimit(value, max), `${name}は${max}文字以内で入力してください。`);
  }

  function acceptNodes(next: IdeaNode[], nextTheme = theme): boolean {
    return acceptEdit(draftFitsRequest({ ...currentDraft, nodes: next, theme: nextTheme }), 'キャンバス全体の保存上限（8 MiB）を超えています。本文を短くしてください。');
  }

  const currentSnapshot: DocumentSnapshot = {
    nodes,
    connections,
    nodeComments,
    theme,
    selectedNodeId: selectedNode.id,
    selectedPromptActionId,
  };
  const canUndo = history.current.past.length > 0;
  const canRedo = history.current.future.length > 0;
  // `historyVersion` is read so React treats canUndo/canRedo as depending on history mutations.
  void historyVersion;


  useEffect(() => {
    // Skip the autosave flush on every intermediate drag frame; commitMove clears isDragging
    // so the effect runs exactly once at drag-end (when nodes reference has the final position).
    if (isDragging.current) return;

    if (!hasStarted) return;

    onPersistRef.current?.({
      title: theme.trim() || UNTITLED_CANVAS_TITLE,
      nodeCount: nodes.length,
      updatedAt: Date.now(),
    });

    const draft = currentDraft;
    onDraftPersistRef.current?.(draft);
    if (!options.initialDraft && !options.remoteMapId && !writeLegacyLocalDraft(draft)) {
      setEditingError('端末に保存できませんでした。「出力」からJSONを保存してください。');
    }

    saveQueue?.enqueue(draft);
  }, [
    connections,
    hasStarted,
    nodeComments,
    nodes,
    options.remoteMapId,
    saveQueue,
    persistenceClient,
    selectedNode.id,
    selectedPromptActionId,
    theme,
  ]);

  useEffect(() => {
    const mapId = options.remoteMapId;
    if (!hasStarted || !mapId || !persistenceClient) return;
    if (!getDesktopRuntimeConfig()?.desktopMode) return;

    const report = () => persistenceClient.setCurrentMapContext({
      sessionId: contextSessionId,
      mapId,
      ...(typeof remoteRevisionRef.current === 'number' ? { revision: remoteRevisionRef.current } : {}),
      title: theme.trim() || UNTITLED_CANVAS_TITLE,
      selectedNodeId: selectedNode.id,
      selectedNodeLabel: selectedNode.label,
      ...(selectedNode.description ? { selectedNodeDescription: selectedNode.description } : {}),
      ...(selectedNodeMarkdownContent.body ? { selectedNodeMarkdownBody: selectedNodeMarkdownContent.body } : {}),
      selectedNodePosition: selectedNode.position,
      nodeCount: nodes.length,
      updatedAt: new Date().toISOString(),
    }).catch((_error: unknown) => {
      // Desktop context is best-effort; map saves and reloads remain the durable path.
    });
    void report();
    const timer = window.setInterval(() => { void report(); }, 10_000);
    return () => window.clearInterval(timer);
  }, [
    contextSessionId,
    savedRevision,
    hasStarted,
    nodes.length,
    options.remoteMapId,
    persistenceClient,
    selectedNode.description,
    selectedNode.id,
    selectedNode.label,
    selectedNode.position,
    selectedNodeMarkdownContent.body,
    theme,
  ]);

  // Record document edits onto the undo stack. Deps are the document fields only — selection-only
  // changes (selectedNodeId/selectedPromptActionId) must not create history entries. The first run
  // just seeds `present`; subsequent real edits push the prior `present` onto `past` and drop the
  // redo future. Restores set `isRestoring`, which this effect consumes without recording.
  // During a node drag, isDragging is true for every intermediate pointermove frame; the effect
  // returns early so only commitMove's final setNodes produces one history entry.
  useEffect(() => {
    if (isDragging.current) return;

    if (isRestoring.current) {
      isRestoring.current = false;
      presentSnapshot.current = currentSnapshot;
      return;
    }

    const previous = presentSnapshot.current;
    presentSnapshot.current = currentSnapshot;
    if (!previous || !documentChanged(previous, currentSnapshot)) return;

    history.current.past.push(previous);
    if (history.current.past.length > MAX_HISTORY_DEPTH) history.current.past.shift();
    history.current.future = [];
    setHistoryVersion((version) => version + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selection fields are intentionally excluded
  }, [nodes, connections, nodeComments, theme]);

  function applySnapshot(snapshot: DocumentSnapshot) {
    // Flag first so the batched re-render's recording effect treats this as a restore, not an edit.
    isRestoring.current = true;
    setNodes(snapshot.nodes);
    connectionsRef.current = snapshot.connections;
    setConnections(snapshot.connections);
    setNodeComments(snapshot.nodeComments);
    setTheme(snapshot.theme);
    setSelectedNodeId(snapshot.selectedNodeId);
    setSelectedPromptActionId(snapshot.selectedPromptActionId);
  }

  function undo() {
    if (history.current.past.length === 0 || !presentSnapshot.current) return false;

    const previous = history.current.past.pop() as DocumentSnapshot;
    history.current.future.unshift(presentSnapshot.current);
    applySnapshot(previous);
    setHistoryVersion((version) => version + 1);
    return true;
  }

  function redo() {
    if (history.current.future.length === 0 || !presentSnapshot.current) return false;

    const next = history.current.future.shift() as DocumentSnapshot;
    history.current.past.push(presentSnapshot.current);
    applySnapshot(next);
    setHistoryVersion((version) => version + 1);
    return true;
  }

  function resetHistory() {
    history.current = { past: [], future: [] };
    presentSnapshot.current = null;
    isRestoring.current = false;
    setHistoryVersion((version) => version + 1);
  }

  function invalidatePendingAiRequest() {
    return;
  }

  function selectNode(nodeId: string) {
    if (nodeId === selectedNodeId) return;
    if (!nodes.some((node) => node.id === nodeId)) return;

    invalidatePendingAiRequest();
    setSelectedNodeId(nodeId);
  }

  function selectPromptAction(actionId: PromptActionId) {
    if (actionId === selectedPromptActionId) return;

    invalidatePendingAiRequest();
    setSelectedPromptActionId(actionId);
  }

  function selectNextNode() {
    const selectedIndex = nodes.findIndex((node) => node.id === selectedNode.id);
    const nextNode = nodes[(selectedIndex + 1) % nodes.length] ?? nodes[0];
    if (!nextNode || nextNode.id === selectedNode.id) return;

    invalidatePendingAiRequest();
    setSelectedNodeId(nextNode.id);
  }

  // Reverse of selectNextNode: cycle to the previous node (wrapping past the start). Bound to
  // Shift+Tab so the forward/backward keyboard pair matches the OS-standard expectation.
  function selectPreviousNode() {
    const selectedIndex = nodes.findIndex((node) => node.id === selectedNode.id);
    const previousNode = nodes[(selectedIndex - 1 + nodes.length) % nodes.length] ?? nodes[0];
    if (!previousNode || previousNode.id === selectedNode.id) return;

    invalidatePendingAiRequest();
    setSelectedNodeId(previousNode.id);
  }

  function startTheme(rawTheme: string) {
    const nextTheme = rawTheme.trim();
    if (!nextTheme || !acceptText(nextTheme, DRAFT_LIMITS.label, 'テーマ')) return false;

    invalidatePendingAiRequest();
    // A fresh theme starts a new, blank document — just the central theme node.
    resetHistory();
    setTheme(nextTheme);
    setNodes([makeRootNode(nextTheme)]);
    connectionsRef.current = [];
    setConnections([]);
    setNodeComments([]);
    setSelectedNodeId('root');
    setHasStarted(true);
    return true;
  }

  function reserveNode() {
    if (nodeCountRef.current >= MAX_NODES) {
      setEditingError(`ノードは最大${MAX_NODES}個です。不要なノードを削除してから追加してください。`);
      return false;
    }
    nodeCountRef.current += 1;
    setEditingError(null);
    return true;
  }

  // Creates a node under `parentNode`, after `previousSiblingId` in document order when given.
  function insertNode(parentNode: IdeaNode, rawLabel: string, previousSiblingId?: string) {
    const label = rawLabel.trim();
    if (!label || !acceptText(label, DRAFT_LIMITS.label, 'タイトル')) return false;
    if (!reserveNode()) return false;

    manualNodeSequence.current += 1;
    const side = previousSiblingId ? nodeSide(buildTree(nodes), previousSiblingId) : undefined;
    const node = makeNode(
      `user-node-${manualNodeSequence.current}`,
      label,
      // The user never picked a type here, so the node claims none; a typed marker would mislabel it.
      'idea',
      childSlotPosition(nodes, parentNode, side),
      {
        parentId: parentNode.id,
        createdBy: 'user',
      },
    );

    if (!acceptNodes([...nodes, node])) { nodeCountRef.current -= 1; return false; }
    invalidatePendingAiRequest();
    setNodes((current) => {
      const index = current.findIndex((item) => item.id === previousSiblingId);
      return index < 0 ? [...current, node] : [...current.slice(0, index + 1), node, ...current.slice(index + 1)];
    });
    creationOrigin.current = { nodeId: node.id, selectedNodeId: selectedNode.id };
    setSelectedNodeId(node.id);
    setPendingEditNodeId(node.id);
    return true;
  }

  function addChildNodeFor(parentNodeId: string, rawLabel = '') {
    const parentNode = nodes.find((node) => node.id === parentNodeId);
    return parentNode ? insertNode(parentNode, rawLabel) : false;
  }

  function addBranches(parentId: string, branches: BranchDraft[]): boolean {
    const parent = nodes.find((item) => item.id === parentId);
    if (!parent || !branches.length) return false;
    const next = [...nodes];
    let sequence = manualNodeSequence.current;
    function append(target: IdeaNode, items: BranchDraft[]): boolean {
      for (const item of items) {
        const label = item.label.trim();
        if (!label || next.length >= MAX_NODES || !acceptText(label, DRAFT_LIMITS.label, 'タイトル')) return false;
        const child = makeNode(`user-node-${++sequence}`, label, 'idea', childSlotPosition(next, target), {
          parentId: target.id, createdBy: 'user',
        });
        next.push(child);
        if (!append(child, item.children)) return false;
      }
      return true;
    }
    if (!append(parent, branches) || !acceptNodes(next)) return false;
    manualNodeSequence.current = sequence;
    nodeCountRef.current = next.length;
    invalidatePendingAiRequest();
    creationOrigin.current = null;
    setPendingEditNodeId(null);
    setNodes(next);
    setSelectedNodeId(next[nodes.length].id);
    return true;
  }

  // Adds a node next to `nodeId` on the same level. The theme has no level of its own, so it gets a child.
  function addSiblingNodeFor(nodeId: string, rawLabel = '') {
    const tree = buildTree(nodes);
    const parentNode = tree.nodeById.get(tree.parentOf.get(nodeId) ?? '');
    return parentNode ? insertNode(parentNode, rawLabel, nodeId) : addChildNodeFor(nodeId, rawLabel);
  }

  // Takes back a node whose very first title edit was abandoned, returning to where the user was.
  function cancelCreation(nodeId: string) {
    const origin = creationOrigin.current;
    if (origin?.nodeId !== nodeId || !undo()) return false;
    creationOrigin.current = null;
    setSelectedNodeId(origin.selectedNodeId);
    return true;
  }

  // Re-parents and/or reorders a node together with its whole branch. The branch's stored positions
  // shift along with it, so the free view and other clients show it near its new parent.
  function moveInTree(nodeId: string, move: TreeMove) {
    const tree = buildTree(nodes);
    const node = tree.nodeById.get(nodeId);
    const parent = tree.nodeById.get(move.parentId);
    if (!node || !parent || !canMoveUnder(tree, nodeId, move.parentId)) return false;

    const sideChanges = move.side !== undefined && move.side !== nodeSide(tree, nodeId);
    const parentChanges = node.parentId !== parent.id;
    const siblings = (tree.childrenOf.get(parent.id) ?? []);
    const currentNext = beforeNext(siblings, nodeId).beforeId;
    if (!parentChanges && !sideChanges && (move.beforeId === nodeId || move.beforeId === currentNext)) return false;

    const moved = new Map<string, IdeaNode>([[nodeId, { ...node, parentId: parent.id }]]);
    if (parentChanges || sideChanges) {
      const others = nodes.filter((item) => item.id !== nodeId);
      const from = positionToCanvasPoint(node.position, { x: 0, y: 0 });
      const position = childSlotPosition(others, parent, move.side);
      const to = positionToCanvasPoint(position, { x: 0, y: 0 });
      moved.set(nodeId, { ...node, parentId: parent.id, position });
      for (const id of descendantIds(tree, nodeId)) {
        const descendant = tree.nodeById.get(id)!;
        const point = positionToCanvasPoint(descendant.position, { x: 0, y: 0 });
        moved.set(id, { ...descendant, position: pointToPosition({ x: point.x + to.x - from.x, y: point.y + to.y - from.y }) });
      }
    }

    const next = nodes.filter((item) => item.id !== nodeId).map((item) => moved.get(item.id) ?? item);
    const index = next.findIndex((item) => item.id === move.beforeId);
    next.splice(index < 0 ? next.length : index, 0, moved.get(nodeId)!);
    if (!acceptNodes(next)) return false;

    setNodes(next);
    // The new parent link already says what a custom line between the two would.
    const redundant = connectionsRef.current.filter((connection) =>
      [connection.sourceNodeId, connection.targetNodeId].every((id) => id === nodeId || id === parent.id));
    if (redundant.length > 0) {
      connectionsRef.current = connectionsRef.current.filter((connection) => !redundant.includes(connection));
      setConnections(connectionsRef.current);
    }
    return true;
  }

  function addChildNode(rawLabel = '') {
    return addChildNodeFor(selectedNode.id, rawLabel);
  }

  // Clear title-edit intent after the canvas has consumed it.
  function consumePendingEdit() {
    setPendingEditNodeId(null);
  }

  function addNode(rawLabel: string, position: NodePosition) {
    const label = rawLabel.trim();
    if (!label || !acceptText(label, DRAFT_LIMITS.label, 'タイトル') || !isNodePosition(position)) return false;
    if (!reserveNode()) return false;

    manualNodeSequence.current += 1;
    // Standalone top-level node (no parentId): no parent link, the user can connect it later via
    // the 🔗 handle. Treated as a user-authored idea, like a second root-less starting point.
    const node = makeNode(`user-node-${manualNodeSequence.current}`, label, 'idea', position, {
      createdBy: 'user',
    });

    if (!acceptNodes([...nodes, node])) { nodeCountRef.current -= 1; return false; }
    invalidatePendingAiRequest();
    setNodes((current) => [...current, node]);
    setSelectedNodeId(node.id);
    setPendingEditNodeId(node.id);
    return true;
  }

  function editNode(nodeId: string, rawLabel: string) {
    const label = rawLabel.trim();
    if (!label || !acceptText(label, DRAFT_LIMITS.label, 'タイトル')) return false;
    if (!nodes.some((node) => node.id === nodeId)) return false;
    if (!acceptNodes(nodes.map((node) => node.id === nodeId ? { ...node, label } : node), nodeId === primaryRootId() ? label : theme)) return false;

    invalidatePendingAiRequest();
    setNodes((current) =>
      current.map((node) =>
        node.id === nodeId ? { ...node, label } : node,
      ),
    );
    if (nodeId === primaryRootId()) setTheme(label);
    return true;
  }

  function editSelectedNode(rawLabel: string) {
    return editNode(selectedNode.id, rawLabel);
  }

  function editNodeDisplayLabel(nodeId: string, rawDisplayLabel: string) {
    if (!nodes.some((node) => node.id === nodeId)) return false;

    const displayLabel = rawDisplayLabel.trim();
    if (!acceptText(displayLabel, DRAFT_LIMITS.label, 'ラベル') || !acceptNodes(nodes.map((node) => node.id === nodeId ? { ...node, displayLabel } : node))) return false;
    invalidatePendingAiRequest();
    setNodes((current) =>
      current.map((node) => {
        if (node.id !== nodeId) return node;
        if (!displayLabel) {
          const { displayLabel: _removed, ...rest } = node;
          return rest;
        }
        return { ...node, displayLabel };
      }),
    );
    return true;
  }

  function editNodeDescription(nodeId: string, rawDescription: string) {
    if (!nodes.some((node) => node.id === nodeId)) return false;

    // Unlike the label, the description may be cleared: an empty (whitespace-only) value drops the
    // property entirely so it matches IdeaNode['description'] being optional.
    const description = rawDescription.trim();
    if (!acceptText(description, DRAFT_LIMITS.description, '概要') || !acceptNodes(nodes.map((node) => node.id === nodeId ? { ...node, description } : node))) return false;

    invalidatePendingAiRequest();
    setNodes((current) =>
      current.map((node) => {
        if (node.id !== nodeId) return node;
        if (!description) {
          const { description: _removed, ...rest } = node;
          return rest;
        }
        return { ...node, description };
      }),
    );
    return true;
  }

  // Subitems are edited as a whole list: blank entries are dropped, and an empty list removes the
  // property. An edit that leaves the list unchanged (e.g. a trailing newline) is a no-op.
  function editNodeSubitems(nodeId: string, rawItems: string[]) {
    const target = nodes.find((node) => node.id === nodeId);
    if (!target) return false;

    const subitems = rawItems.map((item) => item.trim()).filter(Boolean);
    if (!acceptEdit(subitems.length <= DRAFT_LIMITS.subitems, `詳細項目は${DRAFT_LIMITS.subitems}項目以内で入力してください。`)) return false;
    if (!subitems.every((item) => acceptText(item, DRAFT_LIMITS.label, '詳細項目'))) return false;
    if (subitems.join('\n') === (target.subitems ?? []).join('\n')) return true;
    if (!acceptNodes(nodes.map((node) => node.id === nodeId ? { ...node, subitems } : node))) return false;

    invalidatePendingAiRequest();
    setNodes((current) =>
      current.map((node) => {
        if (node.id !== nodeId) return node;
        if (subitems.length === 0) {
          const { subitems: _removed, ...rest } = node;
          return rest;
        }
        return { ...node, subitems };
      }),
    );
    return true;
  }

  function updateNodeMarkdown(nodeId: string, body: string) {
    if (!nodes.some((node) => node.id === nodeId)) return false;
    if (!acceptEdit(utf8Bytes(body) <= DRAFT_LIMITS.markdownBytes, '本文はUTF-8で20,000バイト以内にしてください。')) return false;
    if (!acceptNodes(nodes.map((node) => node.id === nodeId ? { ...node, markdownContent: { body, updatedAt: new Date().toISOString() } } : node))) return false;

    invalidatePendingAiRequest();
    setNodes((current) =>
      current.map((node) => {
        if (node.id !== nodeId) return node;
        const markdownContent = { body, updatedAt: new Date().toISOString() };
        return { ...node, markdownContent };
      }),
    );
    return true;
  }

  function primaryRootId() {
    return nodes.find((node) => !node.parentId && isRootNode(node))?.id ?? nodes.find((node) => !node.parentId)?.id;
  }

  function deleteNode(nodeId: string) {
    const targetNode = nodes.find((node) => node.id === nodeId);
    if (!targetNode || targetNode.id === primaryRootId() || isRootNode(targetNode)) return false;

    const removedIds = collectNodeAndDescendantIds(nodes, targetNode.id);
    const remaining = nodes.filter((node) => !removedIds.has(node.id));
    if (!remaining.length || removedIds.has(primaryRootId() ?? '')) return false;
    const nextSelectedNodeId = remaining.find((node) => node.id === targetNode.parentId)?.id ?? remaining[0].id;

    invalidatePendingAiRequest();
    setNodes((current) => current.filter((node) => !removedIds.has(node.id)));
    setConnections((current) => {
      const next = current.filter((connection) => !removedIds.has(connection.sourceNodeId) && !removedIds.has(connection.targetNodeId));
      connectionsRef.current = next;
      return next;
    });
    setNodeComments((current) => current.filter((comment) => !removedIds.has(comment.nodeId)));
    setSelectedNodeId(nextSelectedNodeId);
    return true;
  }

  function deleteSelectedNode() {
    return deleteNode(selectedNode.id);
  }

  function moveNode(nodeId: string, position: NodePosition) {
    if (!nodes.some((node) => node.id === nodeId) || !isNodePosition(position)) return false;

    setNodes((current) => current.map((node) => (node.id === nodeId ? { ...node, position } : node)));
    return true;
  }

  // Signal that a pointer-drag is about to begin. Sets isDragging so intermediate pointermove
  // setNodes calls skip the history and autosave effects until commitMove is called.
  function startMove(nodeId: string) {
    if (!nodes.some((node) => node.id === nodeId)) return false;

    isDragging.current = true;
    preDragNodes.current = nodes;
    return true;
  }

  // Finalize a drag: write the terminal position, then clear isDragging so the next React render's
  // history and autosave effects fire exactly once for the whole drag. If the position has not
  // changed from the pre-drag snapshot (tap-without-move) we skip setNodes entirely to avoid
  // creating a new array reference, which would otherwise push a spurious history entry.
  function commitMove(nodeId: string, position: NodePosition) {
    const savedPreDrag = preDragNodes.current;
    isDragging.current = false;
    preDragNodes.current = null;

    if (!nodes.some((node) => node.id === nodeId)) return false;

    // If position is unchanged from drag-start, skip setNodes to avoid a spurious history entry.
    const preDragNode = savedPreDrag?.find((node) => node.id === nodeId);
    if (preDragNode && JSON.stringify(preDragNode.position) === JSON.stringify(position)) {
      // A long press cancels its small preview movement as well as the drag flags.
      if (nodes !== savedPreDrag) setNodes(savedPreDrag!);
      return true;
    }

    setNodes((current) => current.map((node) => (node.id === nodeId ? { ...node, position } : node)));
    return true;
  }

  // Reposition the whole map into a tidy top-down tree in one batch. A single setNodes replaces the
  // nodes array by reference, so the history effect records exactly one undo entry; selection and
  // every other document field are left untouched. No-ops (returns false, no history) on a map too
  // small to arrange. The caller frames the result with fitView — the hook owns no canvas viewport.
  function autoLayout(options?: AutoLayoutOptions) {
    if (nodes.length < 2) return false;

    const layout = computeAutoLayout(nodes, options);

    invalidatePendingAiRequest();
    setNodes((current) =>
      current.map((node) => {
        const position = layout.get(node.id);
        return position ? { ...node, position } : node;
      }),
    );
    return true;
  }

  function addConnection(sourceNodeId: string, targetNodeId: string) {
    if (sourceNodeId === targetNodeId) return false;
    if (!acceptEdit(connectionsRef.current.length < 400, '接続線は最大400本です。')) return false;

    const source = nodes.find((node) => node.id === sourceNodeId);
    const target = nodes.find((node) => node.id === targetNodeId);
    if (!source || !target) return false;
    // Skip when the tree already implies this edge in either direction — a custom connection
    // duplicating the implicit parent→child link is redundant clutter.
    if (target.parentId === source.id || source.parentId === target.id) return false;
    if (connectionsRef.current.some((connection) => connection.sourceNodeId === source.id && connection.targetNodeId === target.id)) return false;

    const nextConnections: MindMapConnection[] = [
      ...connectionsRef.current,
      {
        id: `connection-${crypto.randomUUID()}`,
        sourceNodeId: source.id,
        targetNodeId: target.id,
        kind: 'custom',
      },
    ];
    if (!acceptEdit(draftFitsRequest({ ...currentDraft, connections: nextConnections }), 'キャンバス全体の保存上限（8 MiB）を超えています。')) return false;
    connectionsRef.current = nextConnections;
    setConnections(nextConnections);
    return true;
  }

  function removeConnection(connectionId: string) {
    if (!connectionsRef.current.some((connection) => connection.id === connectionId)) return false;

    const nextConnections = connectionsRef.current.filter((connection) => connection.id !== connectionId);
    connectionsRef.current = nextConnections;
    setConnections(nextConnections);
    return true;
  }

  function addNodeComment(rawBody: string) {
    const body = rawBody.trim();
    if (!body) return false;
    if (!acceptEdit(nodeComments.length < 400 && utf8Bytes(body) <= DRAFT_LIMITS.commentBytes, 'コメントは最大400件、本文は4,000 UTF-8バイト以内です。')) return false;
    commentSequence.current += 1;
    const comment: NodeComment = {
      id: `local-comment-${commentSequence.current}`, nodeId: selectedNode.id, body,
      commenterLabel: '自分', createdAtLabel: commentCreatedAtLabel(), createdAt: new Date().toISOString(), scope: 'local_note',
    };
    if (!acceptEdit(draftFitsRequest({ ...currentDraft, nodeComments: [comment, ...nodeComments] }), 'キャンバス全体の保存上限（8 MiB）を超えています。')) return false;
    setNodeComments((current) => [comment, ...current]);
    return true;
  }

  function editNodeComment(id: string, rawBody: string): boolean {
    const body = rawBody.trim();
    if (!body) return false;
    if (!acceptEdit(utf8Bytes(body) <= DRAFT_LIMITS.commentBytes, 'コメントは4,000 UTF-8バイト以内です。')) return false;
    if (!acceptEdit(draftFitsRequest({ ...currentDraft, nodeComments: nodeComments.map((comment) => comment.id === id ? { ...comment, body } : comment) }), 'キャンバス全体の保存上限（8 MiB）を超えています。')) return false;

    const hasComment = nodeComments.some(
      (c) => c.id === id && c.scope === 'local_note' && c.nodeId === selectedNode.id
    );
    if (!hasComment) return false;

    setNodeComments((current) =>
      current.map((c) =>
        c.id === id && c.scope === 'local_note' && c.nodeId === selectedNode.id
          ? { ...c, body }
          : c
      )
    );
    return true;
  }

  function deleteNodeComment(id: string): boolean {
    const hasComment = nodeComments.some(
      (c) => c.id === id && c.scope === 'local_note' && c.nodeId === selectedNode.id
    );
    if (!hasComment) return false;

    setNodeComments((current) =>
      current.filter(
        (c) => !(c.id === id && c.scope === 'local_note' && c.nodeId === selectedNode.id)
      )
    );
    return true;
  }

  async function copyMarkdownToClipboard() {
    return copyText(markdownDraft);
  }

  // The library also handles first-time imports; standalone hooks require a remote map.
  function syncNow() {
    if (options.onSync) { options.onSync(); return true; }
    if (!options.remoteMapId || !persistenceClient) return false;
    saveQueue?.enqueue(currentDraft);
    void saveQueue?.flush();
    return true;
  }

  return {
    editingError,
    nodes,
    connections,
    theme,
    hasStarted,
    selectedNode,
    selectedNodeId,
    selectedNodeComments,
    selectedNodeMarkdownContent,
    acceptedCount: acceptedNodes.length,
    hypothesis,
    remoteSaveStatus: options.saveStatus ?? remoteSaveStatus,
    syncNow,
    currentDraft,
    markdownDraft,
    selectedPromptAction,
    selectedPromptActionId,
    pendingEditNodeId,
    consumePendingEdit,
    setSelectedNodeId: selectNode,
    selectNextNode,
    selectPreviousNode,
    setSelectedPromptActionId: selectPromptAction,
    startTheme,
    addChildNode,
    addChildNodeFor,
    addBranches,
    addSiblingNodeFor,
    cancelCreation,
    moveInTree,
    addNode,
    editNode,
    editSelectedNode,
    editNodeDisplayLabel,
    editNodeDescription,
    editNodeSubitems,
    updateNodeMarkdown,
    deleteSelectedNode,
    deleteNode,
    moveNode,
    startMove,
    commitMove,
    autoLayout,
    addConnection,
    removeConnection,
    addNodeComment,
    editNodeComment,
    deleteNodeComment,
    copyMarkdownToClipboard,
    canUndo,
    canRedo,
    undo,
    redo,
  };
}
