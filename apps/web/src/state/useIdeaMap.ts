import { useEffect, useMemo, useRef, useState } from 'react';
import { UNTITLED_CANVAS_TITLE } from '../data/canvasStore';
import { MAX_VISIBLE_GHOSTS, modeToDefaultAction, modes, promptActions, type PromptActionId } from '../data/constants';
import { initialGhosts, initialNodes, makeRootNode } from '../data/seed';
import { computeAutoLayout } from '../domain/autoLayout';
import { buildHypothesis } from '../domain/hypothesis';
import { deriveNodeDisplayMarker, isRootNode, normalizeGhostInitialBlocks, normalizeNodeRichContent } from '../domain/nodeContent';
import { confirmGhost, makeNode } from '../domain/nodeFactory';
import {
  ALLOWED_RICH_IMAGE_TYPES,
  createImageRichBlock,
  createRichBlock,
  LOCAL_RICH_OBJECT_STORAGE_PREFIX,
  MAX_RICH_IMAGE_BYTES,
  normalizeRichContent,
  richContentToMarkdown,
  updateRichBlockFromText,
} from '../domain/richContent';
import type {
  GhostSuggestion,
  IdeaNode,
  MindMapConnection,
  Mode,
  NodeComment,
  NodePosition,
  RichAsset,
  RichBlock,
  RichBlockType,
} from '../domain/types';
import { createAiClient, type AiClient } from '../lib/ai';
import {
  createPersistenceClient,
  type ExportHistoryEntry,
  type HypothesisHistoryEntry,
  type PersistenceClient,
  type RemoteMapRef,
} from '../lib/persistence';

export type AiRequestStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'unavailable';
export type RemoteSaveStatus = 'idle' | 'saving' | 'synced' | 'conflict' | 'failed' | 'unconfigured';

const LOCAL_DRAFT_STORAGE_KEY = 'ideamap.local-draft.v1';

// Lightweight metadata the document reports to its owner (the canvas library) on every autosave.
export interface PersistedCanvasMeta {
  title: string;
  nodeCount: number;
  updatedAt: number;
}

interface UseIdeaMapOptions {
  // Which localStorage slot this document reads from and autosaves to. Defaults to the single-draft
  // key so standalone use (and the existing test suite) keeps its original behavior; the canvas
  // library passes a per-canvas key.
  storageKey?: string;
  // Notified on each autosave so the canvas index can track title / node count / recency.
  onPersist?: (meta: PersistedCanvasMeta) => void;
  remoteProjectId?: string;
  remoteMapId?: string;
  remoteRevision?: number;
  persistenceClient?: PersistenceClient | null;
  onRemotePersist?: (remote: RemoteMapRef) => void;
}

interface IdeaMapDraft {
  version: 1;
  hasStarted: boolean;
  theme: string;
  mode: Mode;
  nodes: IdeaNode[];
  connections: MindMapConnection[];
  ghosts: GhostSuggestion[];
  nodeComments: NodeComment[];
  selectedNodeId: string;
  selectedPromptActionId: PromptActionId;
}

// A point-in-time copy of the whole editable document, used by the undo/redo stack. Selection is
// captured too so undo restores not just the data but the focus the user was looking at; only the
// document fields (nodes…mode) drive change detection — selection-only moves are not undoable.
interface DocumentSnapshot {
  nodes: IdeaNode[];
  connections: MindMapConnection[];
  ghosts: GhostSuggestion[];
  nodeComments: NodeComment[];
  theme: string;
  mode: Mode;
  selectedNodeId: string;
  selectedPromptActionId: PromptActionId;
}

interface ValidationLogEntry {
  id: string;
  nodeId: string;
  body: string;
  createdAt: string;
}

export type RichImageUploadResult = { status: 'ok' } | { status: 'invalid'; reason: 'type' | 'size' } | { status: 'failed' };

// Cap on retained history depth — deep enough to cover a real editing session, bounded so a long
// session can't grow memory without limit.
const MAX_HISTORY_DEPTH = 60;

function documentChanged(a: DocumentSnapshot, b: DocumentSnapshot) {
  // All document arrays/values are replaced by reference on every mutation (setNodes(map(...)) etc),
  // so a reference compare is a correct and cheap "did the document change?" test.
  return (
    a.nodes !== b.nodes ||
    a.connections !== b.connections ||
    a.ghosts !== b.ghosts ||
    a.nodeComments !== b.nodeComments ||
    a.theme !== b.theme ||
    a.mode !== b.mode
  );
}

function toAcceptedNodeId(ghostId: string) {
  return ghostId.replace(/^ghost-/, 'accepted-');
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isPromptActionId(value: unknown): value is PromptActionId {
  return typeof value === 'string' && promptActions.some((action) => action.id === value);
}

function isMode(value: unknown): value is Mode {
  return typeof value === 'string' && (modes as string[]).includes(value);
}

function getLocalStorage() {
  if (typeof window === 'undefined') return null;

  try {
    return window.localStorage;
  } catch (_error: unknown) {
    return null;
  }
}

function storeObjectStorageImage(objectKey: string, dataUrl: string) {
  const storage = getLocalStorage();
  try {
    storage?.setItem(`${LOCAL_RICH_OBJECT_STORAGE_PREFIX}${objectKey}`, dataUrl);
  } catch (_error: unknown) {
    // Object storage writes are best-effort in the local adapter. The map draft keeps only refs.
  }
}

function readFileAsDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Image read failed'));
    });
    reader.addEventListener('error', () => reject(reader.error ?? new Error('Image read failed')));
    reader.readAsDataURL(file);
  });
}

function readLocalDraft(storageKey: string): IdeaMapDraft | null {
  const storage = getLocalStorage();
  if (!storage) return null;

  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return null;

    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== 1) return null;
    if (typeof parsed.theme !== 'string' || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.ghosts)) return null;
    if (!Array.isArray(parsed.nodeComments) || typeof parsed.selectedNodeId !== 'string') return null;
    if (!isPromptActionId(parsed.selectedPromptActionId)) return null;
    if (!parsed.nodes.some((node) => isRecord(node) && node.id === parsed.selectedNodeId)) return null;

    return {
      version: 1,
      hasStarted: parsed.hasStarted === true,
      theme: parsed.theme,
      // Older drafts predate the mode field; fall back to the default thinking mode.
      mode: isMode(parsed.mode) ? parsed.mode : '深掘り',
      nodes: (parsed.nodes as IdeaNode[]).map((node) => ({ ...node, richContent: normalizeNodeRichContent(node) })),
      connections: Array.isArray(parsed.connections) ? (parsed.connections as MindMapConnection[]) : [],
      ghosts: (parsed.ghosts as GhostSuggestion[]).map((ghost) => ({ ...ghost, initialBlocks: normalizeGhostInitialBlocks(ghost) })),
      nodeComments: parsed.nodeComments as NodeComment[],
      selectedNodeId: parsed.selectedNodeId,
      selectedPromptActionId: parsed.selectedPromptActionId,
    };
  } catch (_error: unknown) {
    return null;
  }
}

function suggestionKey(item: GhostSuggestion | IdeaNode) {
  return item.label.trim().toLocaleLowerCase();
}

function uniqueFreshGhosts(input: {
  suggestions: GhostSuggestion[];
  parentId: string;
  nodes: IdeaNode[];
  ghosts: GhostSuggestion[];
}) {
  const existingGhosts = input.ghosts.filter((ghost) => ghost.parentId === input.parentId);
  const confirmedChildren = input.nodes.filter((node) => node.parentId === input.parentId);
  const usedIds = new Set([
    ...existingGhosts.map((ghost) => ghost.id),
    ...confirmedChildren.map((node) => node.id),
    ...confirmedChildren.map((node) => node.id.replace(/^accepted-/, 'ghost-')),
  ]);
  const usedKeys = new Set([...existingGhosts.map(suggestionKey), ...confirmedChildren.map(suggestionKey)]);
  const freshGhosts: GhostSuggestion[] = [];

  for (const suggestion of input.suggestions) {
    const scopedGhost = { ...suggestion, parentId: input.parentId };
    const key = suggestionKey(scopedGhost);

    if (usedIds.has(scopedGhost.id) || usedIds.has(toAcceptedNodeId(scopedGhost.id)) || usedKeys.has(key)) continue;

    usedIds.add(scopedGhost.id);
    usedIds.add(toAcceptedNodeId(scopedGhost.id));
    usedKeys.add(key);
    freshGhosts.push(scopedGhost);
  }

  return freshGhosts.slice(0, MAX_VISIBLE_GHOSTS);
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

function buildMarkdownDraft(input: { theme: string; nodes: IdeaNode[]; selectedNode: IdeaNode; hypothesis: ReturnType<typeof buildHypothesis> }) {
  const confirmedNodes = input.nodes.filter((node) => node.state !== 'rejected');
  const childNodes = input.nodes.filter((node) => node.parentId === input.selectedNode.id);
  const selectedRichMarkdown = richContentToMarkdown(input.selectedNode.richContent);

  return [
    `# ${input.theme}`,
    '',
    '## 仮説',
    `${input.hypothesis.who}では、${input.hypothesis.problem}。${input.hypothesis.solution}ことで価値を作れるのではないか。`,
    '',
    '## マップ概要',
    ...confirmedNodes.map((node) => {
      const marker = deriveNodeDisplayMarker(node);
      return `- ${node.label} [${marker.label}]${node.description ? `: ${node.description}` : ''}`;
    }),
    '',
    `## 選択中の枝: ${input.selectedNode.label}`,
    ...(childNodes.length > 0 ? childNodes.map((node) => `- ${node.label}: ${node.description ?? '説明なし'}`) : ['- 仮説枝はまだありません。']),
    ...(selectedRichMarkdown ? ['', '## 選択ノード本文', selectedRichMarkdown] : []),
    '',
    '## 未検証の問い',
    ...input.hypothesis.openQuestions.map((question) => `- ${question}`),
    '',
    '## 次の検証アクション',
    `- ${input.hypothesis.validation}`,
  ].join('\n');
}

export function useIdeaMap(aiClient: AiClient = createAiClient(), options: UseIdeaMapOptions = {}) {
  const storageKey = options.storageKey ?? LOCAL_DRAFT_STORAGE_KEY;
  const persistenceClient = useMemo(
    () => options.persistenceClient ?? createPersistenceClient(),
    [options.persistenceClient],
  );
  // Held in a ref so a fresh onPersist identity each render does not re-trigger the autosave effect.
  const onPersistRef = useRef(options.onPersist);
  onPersistRef.current = options.onPersist;
  const onRemotePersistRef = useRef(options.onRemotePersist);
  onRemotePersistRef.current = options.onRemotePersist;

  const restoredDraft = useMemo(() => readLocalDraft(storageKey), [storageKey]);
  const [hasStarted, setHasStarted] = useState(restoredDraft?.hasStarted ?? false);
  const [theme, setTheme] = useState(restoredDraft?.theme ?? 'AI BtoB SaaS');
  // Default to '深掘り' — it preserves the previously hardcoded active TopBar tab and keeps the
  // selected-node-centric Thinking Panel as the initial thinking surface.
  const [mode, setModeState] = useState<Mode>(restoredDraft?.mode ?? '深掘り');
  const [nodes, setNodes] = useState<IdeaNode[]>(restoredDraft?.nodes ?? initialNodes);
  const [connections, setConnections] = useState<MindMapConnection[]>(restoredDraft?.connections ?? []);
  const connectionsRef = useRef(restoredDraft?.connections ?? []);
  const [ghosts, setGhosts] = useState<GhostSuggestion[]>(restoredDraft?.ghosts ?? initialGhosts);
  const [nodeComments, setNodeComments] = useState<NodeComment[]>(restoredDraft?.nodeComments ?? []);
  const [validationLogs, setValidationLogs] = useState<ValidationLogEntry[]>([]);
  const [exportHistory, setExportHistory] = useState<ExportHistoryEntry[]>([]);
  const [hypothesisHistory, setHypothesisHistory] = useState<HypothesisHistoryEntry[]>([]);
  const [remoteSaveStatus, setRemoteSaveStatus] = useState<RemoteSaveStatus>(options.remoteMapId && !persistenceClient ? 'unconfigured' : 'idle');
  const [selectedNodeId, setSelectedNodeId] = useState(restoredDraft?.selectedNodeId ?? 'faq');
  // The id of a just-created node that should open straight into label editing (create-then-name in
  // one motion, the mind-map norm). Set by node-creating actions, consumed once by the canvas after
  // the node has entered edit mode. Never persisted — it is transient creation intent, not map state.
  const [pendingEditNodeId, setPendingEditNodeId] = useState<string | null>(null);
  const [selectedPromptActionId, setSelectedPromptActionId] = useState<PromptActionId>(
    restoredDraft?.selectedPromptActionId ?? 'customer_profile',
  );
  const [aiRequestStatus, setAiRequestStatus] = useState<AiRequestStatus>('idle');
  const latestAiRequestId = useRef(0);
  const manualNodeSequence = useRef(maxSequence((restoredDraft?.nodes ?? initialNodes).map((node) => node.id), 'user-node-'));
  const commentSequence = useRef(maxSequence((restoredDraft?.nodeComments ?? []).map((comment) => comment.id), 'local-comment-'));
  const richBlockSequence = useRef(maxSequence((restoredDraft?.nodes ?? initialNodes).flatMap((node) => node.richContent?.blocks.map((block) => block.id) ?? []), 'rich-block-'));
  const richAssetSequence = useRef(maxSequence((restoredDraft?.nodes ?? initialNodes).flatMap((node) => node.richContent?.assets.map((asset) => asset.id) ?? []), 'rich-asset-'));
  const inFlightAiRequest = useRef<{ nodeId: string; actionId: PromptActionId } | null>(null);
  const remoteSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remoteSaveSequence = useRef(0);
  const remoteRevisionRef = useRef(options.remoteRevision);

  useEffect(() => {
    remoteRevisionRef.current = options.remoteRevision;
  }, [options.remoteRevision]);

  useEffect(() => {
    if (!options.remoteMapId) {
      setRemoteSaveStatus('idle');
      return;
    }
    if (!persistenceClient) {
      setRemoteSaveStatus('unconfigured');
      return;
    }

    void loadRemotePersistenceHistory(options.remoteMapId, persistenceClient).catch((_error: unknown) => {
      setRemoteSaveStatus('failed');
    });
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
  // True while a node drag is in progress. Both the history effect and the autosave effect check
  // this ref and skip their work during the drag; only the final commitMove clears it, allowing a
  // single snapshot to be recorded (and a single localStorage flush to happen) at drag-end.
  const isDragging = useRef(false);
  // The nodes array reference captured at drag-start. Compared with the nodes reference at
  // commitMove time: if they differ (the drag actually moved the node), the history effect records
  // exactly one entry for the whole drag, not one per pointermove frame.
  const preDragNodes = useRef<IdeaNode[] | null>(null);

  connectionsRef.current = connections;

  const selectedNode = nodes.find((node) => node.id === selectedNodeId) ?? nodes[0];
  const selectedPromptAction = promptActions.find((action) => action.id === selectedPromptActionId) ?? promptActions[0];
  const visibleGhosts = ghosts.filter((ghost) => ghost.parentId === selectedNode.id).slice(0, MAX_VISIBLE_GHOSTS);
  const acceptedNodes = nodes.filter((node) => node.parentId === selectedNode.id && node.createdBy === 'ai');
  const selectedNodeComments = nodeComments.filter((comment) => comment.nodeId === selectedNode.id);
  const selectedNodeValidationLogs = validationLogs.filter((log) => log.nodeId === selectedNode.id).slice(0, 5);
  const selectedNodeRichContent = useMemo(() => normalizeRichContent(selectedNode.richContent), [selectedNode.richContent]);
  const hypothesis = useMemo(() => buildHypothesis(selectedNode, nodes), [nodes, selectedNode]);
  const markdownDraft = useMemo(() => buildMarkdownDraft({ theme, nodes, selectedNode, hypothesis }), [hypothesis, nodes, selectedNode, theme]);

  const currentSnapshot: DocumentSnapshot = {
    nodes,
    connections,
    ghosts,
    nodeComments,
    theme,
    mode,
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

    const draft: IdeaMapDraft = {
      version: 1,
      hasStarted,
      theme,
      mode,
      nodes,
      connections,
      ghosts,
      nodeComments,
      selectedNodeId: selectedNode.id,
      selectedPromptActionId,
    };

    const storage = getLocalStorage();
    try {
      storage?.setItem(storageKey, JSON.stringify(draft));
    } catch (_error: unknown) {
      // Local autosave is best-effort; UI state must remain usable if storage is unavailable.
    }

    if (!options.remoteMapId || !persistenceClient) return;

    if (remoteSaveTimer.current) clearTimeout(remoteSaveTimer.current);
    const sequence = remoteSaveSequence.current + 1;
    remoteSaveSequence.current = sequence;
    setRemoteSaveStatus('saving');
    remoteSaveTimer.current = setTimeout(() => {
      void persistenceClient.saveMap({
        mapId: options.remoteMapId as string,
        projectId: options.remoteProjectId,
        expectedRevision: remoteRevisionRef.current,
        draft,
      }).then((result) => {
        if (sequence !== remoteSaveSequence.current) return;
        if (result.status === 'ok') {
          remoteRevisionRef.current = result.remote.revision;
          setRemoteSaveStatus('synced');
          onRemotePersistRef.current?.(result.remote);
        } else if (result.status === 'conflict') {
          setRemoteSaveStatus('conflict');
        } else {
          setRemoteSaveStatus('failed');
        }
      }).catch((_error: unknown) => {
        if (sequence === remoteSaveSequence.current) setRemoteSaveStatus('failed');
        // Remote autosave is best-effort; explicit DB sync remains available from the home screen.
      });
    }, 700);

    return () => {
      if (remoteSaveTimer.current) clearTimeout(remoteSaveTimer.current);
    };
  }, [
    connections,
    ghosts,
    hasStarted,
    mode,
    nodeComments,
    nodes,
    options.remoteMapId,
    options.remoteProjectId,
    persistenceClient,
    selectedNode.id,
    selectedPromptActionId,
    storageKey,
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
  }, [nodes, connections, ghosts, nodeComments, theme, mode]);

  function applySnapshot(snapshot: DocumentSnapshot) {
    // Flag first so the batched re-render's recording effect treats this as a restore, not an edit.
    isRestoring.current = true;
    // A restore invalidates any in-flight AI request so a late response can't graft ghosts onto the
    // restored document.
    latestAiRequestId.current += 1;
    inFlightAiRequest.current = null;
    setAiRequestStatus('idle');

    setNodes(snapshot.nodes);
    connectionsRef.current = snapshot.connections;
    setConnections(snapshot.connections);
    setGhosts(snapshot.ghosts);
    setNodeComments(snapshot.nodeComments);
    setTheme(snapshot.theme);
    setModeState(snapshot.mode);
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
    latestAiRequestId.current += 1;
    inFlightAiRequest.current = null;
    setAiRequestStatus('idle');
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

  function setMode(nextMode: Mode) {
    if (nextMode === mode) return;

    setModeState(nextMode);
    // Pre-select the mode's default perspective so the next AI request matches the mode intent.
    // This is a soft default, not a lock: the user can override it via the command bar chips.
    const defaultActionId = modeToDefaultAction[nextMode];
    if (defaultActionId !== selectedPromptActionId) {
      invalidatePendingAiRequest();
      setSelectedPromptActionId(defaultActionId);
    }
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

  // Arrow-key selection navigation across the tree: ↑ parent, ↓ first child, ←/→ previous/next
  // sibling (siblings share a parentId; standalone top-level nodes are treated as siblings of each
  // other). Each direction is a clean no-op at its edge — root has no parent, a leaf has no child,
  // the first/last sibling has no neighbour — so a press at a boundary never jumps somewhere
  // surprising. selectNode handles the AI-request invalidation and the no-op/missing-node guards.
  function selectInDirection(direction: 'up' | 'down' | 'left' | 'right') {
    const current = nodes.find((node) => node.id === selectedNode.id);
    if (!current) return;

    if (direction === 'up') {
      if (current.parentId) selectNode(current.parentId);
      return;
    }
    if (direction === 'down') {
      const firstChild = nodes.find((node) => node.parentId === current.id);
      if (firstChild) selectNode(firstChild.id);
      return;
    }

    const siblings = nodes.filter((node) => node.parentId === current.parentId);
    const index = siblings.findIndex((node) => node.id === current.id);
    if (index === -1) return;
    const neighbour = siblings[index + (direction === 'left' ? -1 : 1)];
    if (neighbour) selectNode(neighbour.id);
  }

  function startTheme(rawTheme: string) {
    const nextTheme = rawTheme.trim();
    if (!nextTheme) return false;

    invalidatePendingAiRequest();
    // A fresh theme starts a new, blank document — just the central theme node. The user grows the
    // map from scratch via manual nodes and AI suggestions; no demo branches or ghosts are seeded.
    resetHistory();
    setTheme(nextTheme);
    setNodes([makeRootNode(nextTheme)]);
    connectionsRef.current = [];
    setConnections([]);
    setGhosts([]);
    setNodeComments([]);
    setSelectedNodeId('root');
    setHasStarted(true);
    return true;
  }

  function addChildNodeFor(parentNodeId: string, rawLabel: string) {
    const label = rawLabel.trim();
    if (!label) return false;

    const parentNode = nodes.find((node) => node.id === parentNodeId);
    if (!parentNode) return false;

    const childCount = nodes.filter((node) => node.parentId === parentNode.id).length;
    manualNodeSequence.current += 1;
    const childNode = makeNode(
      `user-node-${manualNodeSequence.current}`,
      label,
      isRootNode(parentNode) ? 'idea' : 'learning',
      { left: `${18 + (childCount % 4) * 18}%`, top: `${42 + Math.floor(childCount / 4) * 12}%` },
      {
        parentId: parentNode.id,
        createdBy: 'user',
        state: 'edited',
        description: `${parentNode.label}から手動追加`,
      },
    );

    invalidatePendingAiRequest();
    setNodes((current) => [...current, childNode]);
    setSelectedNodeId(childNode.id);
    // Open the fresh node straight into label editing so the user names it in one motion instead of
    // being left with the「新しい枝」placeholder and having to hunt for the rename gesture.
    setPendingEditNodeId(childNode.id);
    return true;
  }

  function addChildNode(rawLabel: string) {
    return addChildNodeFor(selectedNode.id, rawLabel);
  }

  // Clear the create-then-name intent once the canvas has handed it to the node. Called after the
  // target node has entered edit mode so the flag never re-triggers on later renders.
  function consumePendingEdit() {
    setPendingEditNodeId(null);
  }

  function addNode(rawLabel: string, position: NodePosition) {
    const label = rawLabel.trim();
    if (!label) return false;

    manualNodeSequence.current += 1;
    // Standalone top-level node (no parentId): no parent link, the user can connect it later via
    // the 🔗 handle. Treated as a user-authored idea, like a second root-less starting point.
    const node = makeNode(`user-node-${manualNodeSequence.current}`, label, 'idea', position, {
      createdBy: 'user',
      state: 'edited',
      description: '手動で追加したノード',
    });

    invalidatePendingAiRequest();
    setNodes((current) => [...current, node]);
    setSelectedNodeId(node.id);
    // Same create-then-name flow as child nodes: a standalone node opens straight into editing.
    setPendingEditNodeId(node.id);
    return true;
  }

  function editNode(nodeId: string, rawLabel: string) {
    const label = rawLabel.trim();
    if (!label) return false;
    if (!nodes.some((node) => node.id === nodeId)) return false;

    invalidatePendingAiRequest();
    setNodes((current) =>
      current.map((node) =>
        node.id === nodeId ? { ...node, label, state: node.id === 'root' ? node.state : 'edited' } : node,
      ),
    );
    if (nodeId === 'root') setTheme(label);
    return true;
  }

  function editSelectedNode(rawLabel: string) {
    return editNode(selectedNode.id, rawLabel);
  }

  function editNodeDescription(nodeId: string, rawDescription: string) {
    if (!nodes.some((node) => node.id === nodeId)) return false;

    // Unlike the label, the description may be cleared: an empty (whitespace-only) value drops the
    // property entirely so it matches IdeaNode['description'] being optional.
    const description = rawDescription.trim();

    invalidatePendingAiRequest();
    setNodes((current) =>
      current.map((node) => {
        if (node.id !== nodeId) return node;
        const state = node.id === 'root' ? node.state : 'edited';
        if (!description) {
          const { description: _removed, ...rest } = node;
          return { ...rest, state };
        }
        return { ...node, description, state };
      }),
    );
    return true;
  }

  function updateNodeRichContent(nodeId: string, updater: (content: ReturnType<typeof normalizeRichContent>) => ReturnType<typeof normalizeRichContent>) {
    if (!nodes.some((node) => node.id === nodeId)) return false;

    invalidatePendingAiRequest();
    setNodes((current) =>
      current.map((node) => {
        if (node.id !== nodeId) return node;
        const nextContent = updater(normalizeRichContent(node.richContent));
        const richContent = { ...nextContent, updatedAt: new Date().toISOString() };
        return { ...node, richContent, state: node.id === 'root' ? node.state : 'edited' };
      }),
    );
    return true;
  }

  function addRichBlock(nodeId: string, type: Exclude<RichBlockType, 'image'>, rawValue: string) {
    const value = rawValue.trim();
    if (!value) return false;

    richBlockSequence.current += 1;
    const block = createRichBlock(type, value, `rich-block-${richBlockSequence.current}`);
    return updateNodeRichContent(nodeId, (content) => ({ ...content, blocks: [...content.blocks, block] }));
  }

  function updateRichBlock(nodeId: string, blockId: string, rawValue: string) {
    const value = rawValue.trim();
    if (!value) return false;

    return updateNodeRichContent(nodeId, (content) => ({
      ...content,
      blocks: content.blocks.map((block) => (block.id === blockId ? updateRichBlockFromText(block, value) : block)),
    }));
  }

  function deleteRichBlock(nodeId: string, blockId: string) {
    return updateNodeRichContent(nodeId, (content) => {
      const removed = content.blocks.find((block) => block.id === blockId);
      const remainingBlocks = content.blocks.filter((block) => block.id !== blockId);
      const usedAssetIds = new Set(remainingBlocks.flatMap((block) => (block.type === 'image' ? [block.assetId] : [])));
      return {
        ...content,
        blocks: remainingBlocks,
        assets: removed?.type === 'image' ? content.assets.filter((asset) => usedAssetIds.has(asset.id)) : content.assets,
      };
    });
  }

  async function uploadRichImageBlock(nodeId: string, file: File): Promise<RichImageUploadResult> {
    if (!ALLOWED_RICH_IMAGE_TYPES.includes(file.type as (typeof ALLOWED_RICH_IMAGE_TYPES)[number])) {
      return { status: 'invalid', reason: 'type' };
    }
    if (file.size > MAX_RICH_IMAGE_BYTES) {
      return { status: 'invalid', reason: 'size' };
    }
    if (!nodes.some((node) => node.id === nodeId)) return { status: 'failed' };

    richAssetSequence.current += 1;
    richBlockSequence.current += 1;
    const assetId = `rich-asset-${richAssetSequence.current}`;
    const objectKey = `maps/${storageKey}/nodes/${nodeId}/${assetId}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;

    try {
      const dataUrl = await readFileAsDataUrl(file);
      // #TODO(agent): Replace the local adapter with the production object-storage upload API after provider selection.
      storeObjectStorageImage(objectKey, dataUrl);
    } catch (_error: unknown) {
      return { status: 'failed' };
    }

    const asset: RichAsset = {
      id: assetId,
      type: 'image',
      objectKey,
      displayUrl: `ideamap-object://${objectKey}`,
      mimeType: file.type,
      size: file.size,
      displayName: file.name,
      createdAt: new Date().toISOString(),
    };
    const block: RichBlock = createImageRichBlock({ id: `rich-block-${richBlockSequence.current}`, asset });

    const updated = updateNodeRichContent(nodeId, (content) => ({
      ...content,
      blocks: [...content.blocks, block],
      assets: [...content.assets, asset],
    }));
    return updated ? { status: 'ok' } : { status: 'failed' };
  }

  function deleteNode(nodeId: string) {
    const targetNode = nodes.find((node) => node.id === nodeId);
    if (!targetNode || targetNode.id === 'root') return false;

    const removedIds = collectNodeAndDescendantIds(nodes, targetNode.id);
    const nextSelectedNodeId = targetNode.parentId ?? 'root';

    invalidatePendingAiRequest();
    setNodes((current) => current.filter((node) => !removedIds.has(node.id)));
    setGhosts((current) => current.filter((ghost) => !removedIds.has(ghost.parentId)));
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
    if (!nodes.some((node) => node.id === nodeId)) return false;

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
    if (preDragNode && preDragNode.position.left === position.left && preDragNode.position.top === position.top) {
      return true;
    }

    setNodes((current) => current.map((node) => (node.id === nodeId ? { ...node, position } : node)));
    return true;
  }

  // Reposition the whole map into a tidy top-down tree in one batch. A single setNodes replaces the
  // nodes array by reference, so the history effect records exactly one undo entry; selection and
  // every other document field are left untouched. No-ops (returns false, no history) on a map too
  // small to arrange. The caller frames the result with fitView — the hook owns no canvas viewport.
  function autoLayout() {
    if (nodes.length < 2) return false;

    const layout = computeAutoLayout(nodes);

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

    const source = nodes.find((node) => node.id === sourceNodeId);
    const target = nodes.find((node) => node.id === targetNodeId);
    if (!source || !target) return false;
    if (target.parentId === source.id) return false;
    if (connectionsRef.current.some((connection) => connection.sourceNodeId === source.id && connection.targetNodeId === target.id)) return false;

    const nextConnections: MindMapConnection[] = [
      ...connectionsRef.current,
      {
        id: `connection-${source.id}-${target.id}`,
        sourceNodeId: source.id,
        targetNodeId: target.id,
        kind: 'custom',
      },
    ];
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

    commentSequence.current += 1;
    setNodeComments((current) => [
      {
        id: `local-comment-${commentSequence.current}`,
        nodeId: selectedNode.id,
        body,
        commenterLabel: '自分',
        createdAtLabel: commentCreatedAtLabel(),
        scope: 'local_note',
      },
      ...current,
    ]);
    return true;
  }

  function addValidationLog(rawBody: string) {
    const body = rawBody.trim();
    if (!body) return false;

    setValidationLogs((current) => [
      {
        id: `validation-log-${Date.now().toString(36)}-${current.length + 1}`,
        nodeId: selectedNode.id,
        body,
        createdAt: new Date().toISOString(),
      },
      ...current,
    ]);

    if (options.remoteMapId && persistenceClient) {
      void persistenceClient.recordValidationLog({
        mapId: options.remoteMapId,
        localNodeId: selectedNode.id,
        target: selectedNode.label,
        resultSummary: body,
      }).catch((_error: unknown) => {
        // DB logging is best-effort; the local note remains visible in the current session.
      });
    }

    return true;
  }

  async function saveHypothesisSnapshot() {
    if (!options.remoteMapId || !persistenceClient) return false;

    const result = await persistenceClient.saveHypothesisSnapshot({
      mapId: options.remoteMapId,
      localNodeId: selectedNode.id,
      hypothesis,
    });
    return result.status === 'ok';
  }

  async function loadExportHistory() {
    if (!options.remoteMapId || !persistenceClient) return false;

    const result = await persistenceClient.listExports({ mapId: options.remoteMapId });
    if (result.status !== 'ok') return false;
    setExportHistory(result.exports);
    return true;
  }

  async function loadRemotePersistenceHistory(mapId: string, client: PersistenceClient) {
    const [logsResult, snapshotsResult, exportsResult] = await Promise.all([
      client.listValidationLogs({ mapId }),
      client.listHypothesisSnapshots({ mapId }),
      client.listExports({ mapId }),
    ]);

    if (logsResult.status === 'ok') {
      setValidationLogs(logsResult.logs.flatMap((log): ValidationLogEntry[] => {
        if (!log.nodeLocalId || !log.body) return [];
        return [{ id: log.id, nodeId: log.nodeLocalId, body: log.body, createdAt: log.createdAt }];
      }));
    }
    if (snapshotsResult.status === 'ok') setHypothesisHistory(snapshotsResult.snapshots);
    if (exportsResult.status === 'ok') setExportHistory(exportsResult.exports);
  }

  function acceptGhost(ghost: GhostSuggestion, edited = false, editedLabel?: string) {
    const currentGhost = visibleGhosts.find((item) => item.id === ghost.id);

    if (!currentGhost) return;

    const acceptedNode = confirmGhost(currentGhost, edited, editedLabel);

    setNodes((current) => (current.some((node) => node.id === acceptedNode.id) ? current : [...current, acceptedNode]));
    setGhosts((current) => current.filter((item) => item.id !== ghost.id));
    invalidatePendingAiRequest();
    setSelectedNodeId(acceptedNode.id);
  }

  function dismissGhost(ghostId: string) {
    const currentGhost = visibleGhosts.find((item) => item.id === ghostId);

    if (!currentGhost) return;

    invalidatePendingAiRequest();
    setGhosts((current) => current.filter((item) => item.id !== ghostId));
  }

  function requestAlternative(ghost: GhostSuggestion) {
    const currentGhost = visibleGhosts.find((item) => item.id === ghost.id);

    if (!currentGhost) return;

    invalidatePendingAiRequest();
    setGhosts((current) =>
      current.map((item) =>
        item.id === currentGhost.id
          ? {
              ...item,
              label: `${item.label}の別案`,
              reason: `${item.reason} 角度を変えて、最初に確認すべき前提へ絞ります。`,
            }
          : item,
      ),
    );
  }

  async function requestGhosts() {
    const requestScope = { nodeId: selectedNode.id, actionId: selectedPromptActionId };
    if (
      inFlightAiRequest.current?.nodeId === requestScope.nodeId &&
      inFlightAiRequest.current.actionId === requestScope.actionId
    ) {
      return;
    }

    const requestId = latestAiRequestId.current + 1;
    latestAiRequestId.current = requestId;
    inFlightAiRequest.current = requestScope;
    setAiRequestStatus('loading');

    try {
      const suggestionResult = await aiClient.getGhostSuggestions({
        nodeId: requestScope.nodeId,
        action: requestScope.actionId,
        context: { selectedNode, selectedPromptAction },
      });
      if (requestId !== latestAiRequestId.current) return;

      if (suggestionResult.status === 'unavailable') {
        setAiRequestStatus('unavailable');
        return;
      }

      const scopedGhosts = uniqueFreshGhosts({
        suggestions: suggestionResult.ghosts,
        parentId: selectedNode.id,
        nodes,
        ghosts,
      });

      if (scopedGhosts.length === 0) {
        setAiRequestStatus('empty');
        return;
      }

      setGhosts((current) => [...current.filter((ghost) => ghost.parentId !== selectedNode.id), ...scopedGhosts]);
      setAiRequestStatus('ready');
    } catch (_error: unknown) {
      if (requestId !== latestAiRequestId.current) return;

      setAiRequestStatus('unavailable');
    } finally {
      if (requestId === latestAiRequestId.current) {
        inFlightAiRequest.current = null;
      }
    }
  }

  async function copyMarkdownToClipboard() {
    if (!navigator.clipboard?.writeText) return false;

    try {
      if (options.remoteMapId && persistenceClient) {
        void persistenceClient.exportMap({ mapId: options.remoteMapId }).then((result) => {
          if (result.status === 'ok') void loadExportHistory();
        }).catch((_error: unknown) => {
          // Export history is best-effort; clipboard export remains the primary user action.
        });
      }
      await navigator.clipboard.writeText(markdownDraft);
      return true;
    } catch (_error: unknown) {
      return false;
    }
  }

  return {
    nodes,
    connections,
    ghosts,
    theme,
    mode,
    hasStarted,
    selectedNode,
    selectedNodeId,
    selectedNodeComments,
    selectedNodeValidationLogs,
    selectedNodeRichContent,
    visibleGhosts,
    acceptedCount: acceptedNodes.length,
    hypothesis,
    hypothesisHistory,
    exportHistory,
    remoteSaveStatus,
    markdownDraft,
    aiRequestStatus,
    selectedPromptAction,
    selectedPromptActionId,
    pendingEditNodeId,
    consumePendingEdit,
    setSelectedNodeId: selectNode,
    selectNextNode,
    selectPreviousNode,
    selectInDirection,
    setMode,
    setSelectedPromptActionId: selectPromptAction,
    startTheme,
    addChildNode,
    addChildNodeFor,
    addNode,
    editNode,
    editSelectedNode,
    editNodeDescription,
    addRichBlock,
    updateRichBlock,
    deleteRichBlock,
    uploadRichImageBlock,
    deleteSelectedNode,
    deleteNode,
    moveNode,
    startMove,
    commitMove,
    autoLayout,
    addConnection,
    removeConnection,
    addNodeComment,
    addValidationLog,
    saveHypothesisSnapshot,
    loadExportHistory,
    copyMarkdownToClipboard,
    acceptGhost,
    dismissGhost,
    requestAlternative,
    requestGhosts,
    canUndo,
    canRedo,
    undo,
    redo,
  };
}
