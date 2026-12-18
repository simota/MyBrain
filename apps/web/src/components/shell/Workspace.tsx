import { DRAFT_LIMITS, MAX_DRAFT_JSON_BYTES } from '../../domain/draftValidation';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { MindMapCanvas } from '../canvas/MindMapCanvas';
import { NavDrawer, type DrawerKind, type SettingsPanelChoice } from './NavDrawer';
import { ThinkingPanel } from '../panel/ThinkingPanel';
import { SlimNav, type NavActiveItem, type NavSelection } from './SlimNav';
import { TopBar } from './TopBar';
import { ExportDrawer } from './ExportDrawer';
import type { CanvasImportResult, ConflictChoice, DeletedMapChoice } from '../../state/useCanvasLibrary';
import { CanvasControlIcon } from '../canvas/CanvasControlIcon';
import { useDeletionNotice } from './useDeletionNotice';
import { WorkspaceNotice } from './WorkspaceNotice';
import { displayFilterMaxDepth, displayFilters, type DisplayFilterId } from '../../data/constants';
import { structureInsights } from '../../domain/structureInsights';
import { mandalaCenter } from '../../domain/mandalaLayout';
import { ancestorIds, buildTree, descendantIds, type StructureView } from '../../domain/treeStructure';
import { readCanvasViewState, writeCanvasViewState, type CanvasViewState } from '../../lib/canvasViewState';
import { StructureIcon, structureViews } from './structureViews';
import { type RemoteSaveStatus, useIdeaMap } from '../../state/useIdeaMap';
import type { LocalIdeaMapDraft, MapChangeEvent, RemoteMapRef } from '../../lib/persistence';
import { cssVars } from '../../theme/cssVars';
import { colorVarsForTheme, type ThemeId } from '../../theme/themes';
import { preloadAutoLayoutWasm } from '../../domain/autoLayoutWasm';
import { isCanvasConnecting, useWorkspaceShortcuts, type TreeStep } from './useWorkspaceShortcuts';
import { isEditableTarget } from '../../lib/editableTarget';
import { focusSelectedCardNextFrame } from '../canvas/selectedCard';
import { GrowingTextarea } from '../GrowingTextarea';

interface WorkspaceProps {
  canvasId: string;
  initialDraft: LocalIdeaMapDraft;
  // Bumped when `initialDraft` is a newer version from elsewhere, which is then taken in place.
  draftVersion?: number;
  // Whether that newer version is the one an MCP write produced.
  draftFromMcp?: boolean;
  remoteMapId?: string;
  remoteRevision?: number;
  mcpMapChange?: MapChangeEvent | null;
  onDraftPersist: (draft: LocalIdeaMapDraft) => void;
  onRemotePersist?: (remote: RemoteMapRef) => void;
  onSync?: () => void;
  saveStatus?: RemoteSaveStatus;
  // Set once the server's version of a refused save has been fetched, so the user can pick one.
  conflictReady?: boolean;
  onResolveConflict?: (choice: ConflictChoice) => void;
  onResolveDeletedMap?: (choice: DeletedMapChoice) => void;
  onBackToHome: () => void;
  theme: ThemeId;
  onChangeTheme: (theme: ThemeId) => void;
  onImportExport: (value: unknown) => CanvasImportResult | Promise<CanvasImportResult>;
}

const NO_NODE_IDS: ReadonlySet<string> = new Set();

export function Workspace({ canvasId, initialDraft, draftVersion = 0, draftFromMcp = false, remoteMapId, remoteRevision, mcpMapChange, onDraftPersist, onRemotePersist, onSync, saveStatus, conflictReady = false, onResolveConflict, onResolveDeletedMap, onBackToHome, theme, onChangeTheme, onImportExport }: WorkspaceProps) {
  const ideaMap = useIdeaMap({ initialDraft, remoteMapId, remoteRevision, onDraftPersist, onRemotePersist, onSync, saveStatus });
  const { deletion, deleteNode, undoDeletion, dismissDeletion } = useDeletionNotice(ideaMap);
  const [offlineNoticeClosed, setOfflineNoticeClosed] = useState(false);
  // Retries pass through "saving" every few seconds; the notice stays put until a save gets through.
  const [saveFailed, setSaveFailed] = useState(false);
  const [themeInput, setThemeInput] = useState('');
  const [themeError, setThemeError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Left-rail view state: which drawer is open (null = canvas only). The rail "active" item is
  // derived from this — the open drawer wins, otherwise the canvas ('map') is active.
  const [navDrawer, setNavDrawer] = useState<DrawerKind | null>(null);
  const [searchJump, setSearchJump] = useState(0);
  const activeNav: NavActiveItem = navDrawer ?? 'map';
  // Right-column (Thinking Panel) collapse is ephemeral UI state, like fullscreen — collapsing it
  // hands its grid track to the canvas; a reopen affordance floats at the canvas's right edge.
  // On a phone the panel would take half the map, so there it starts closed.
  const [panelCollapsed, setPanelCollapsed] = useState(() => window.innerWidth <= 760);
  const [panelState, setPanelState] = useState<'mini' | 'detail'>('detail');
  const [displayFilter, setDisplayFilter] = useState<DisplayFilterId>('all');
  const [showNodeDetails, setShowNodeDetails] = useState(true);
  const [viewState, setViewState] = useState<CanvasViewState>(() => readCanvasViewState(canvasId));
  const { structure } = viewState;
  const tree = useMemo(() => buildTree(ideaMap.nodes), [ideaMap.nodes]);
  const collapsedIds = useMemo(() => new Set(viewState.collapsedIds), [viewState.collapsedIds]);
  const [exportOpen, setExportOpen] = useState(false);
  const [mcpChangeVisible, setMcpChangeVisible] = useState(false);
  const mcpChangeMatches = Boolean(mcpMapChange?.reason.startsWith('mcp:') && (!mcpMapChange.map_id || mcpMapChange.map_id === remoteMapId));
  const mcpChangeActive = mcpChangeMatches && mcpChangeVisible;
  const [mcpChangedIds, setMcpChangedIds] = useState(NO_NODE_IDS);
  const appliedDraftVersion = useRef(draftVersion);

  useEffect(() => {
    if (ideaMap.hasStarted) writeCanvasViewState(canvasId, viewState);
  }, [canvasId, ideaMap.hasStarted, viewState]);

  // Selecting a node inside a folded branch (from the outline, or by adding to it) unfolds the way to it.
  useEffect(() => {
    const ancestors = ancestorIds(tree, ideaMap.selectedNode.id);
    setViewState((current) => current.collapsedIds.some((id) => ancestors.includes(id))
      ? { ...current, collapsedIds: current.collapsedIds.filter((id) => !ancestors.includes(id)) }
      : current);
  }, [tree, ideaMap.selectedNode.id]);

  const selectedNodeId = ideaMap.selectedNode.id;
  const selectNode = ideaMap.setSelectedNodeId;
  const [requestedCenterId, setRequestedCenterId] = useState<string | null>(null);
  const mandalaCenterId = useMemo(() => mandalaCenter(tree, requestedCenterId, selectedNodeId), [tree, requestedCenterId, selectedNodeId]);
  // Where the selection led stays the middle, rather than jumping back when the earlier one is selected again.
  useEffect(() => setRequestedCenterId(mandalaCenterId), [mandalaCenterId]);
  const toggleCollapse = useCallback((nodeId: string) => {
    if (structure === 'mandala') {
      const next = nodeId === mandalaCenterId ? tree.parentOf.get(nodeId) : nodeId;
      if (next === undefined) return;
      setRequestedCenterId(next);
      selectNode(nodeId);
      return;
    }
    if (structure === 'free' || nodeId === tree.rootId || !tree.childrenOf.has(nodeId)) return;
    const hiddenByLevel = (tree.depthOf.get(nodeId) ?? 0) >= displayFilterMaxDepth[displayFilter];
    if (hiddenByLevel) setDisplayFilter('all');
    if (hiddenByLevel || collapsedIds.has(nodeId)) {
      setViewState((current) => ({ ...current, collapsedIds: current.collapsedIds.filter((id) => id !== nodeId) }));
      return;
    }
    if (ancestorIds(tree, selectedNodeId).includes(nodeId)) selectNode(nodeId);
    setViewState((current) => ({ ...current, collapsedIds: [...current.collapsedIds, nodeId] }));
  }, [structure, mandalaCenterId, tree, displayFilter, collapsedIds, selectedNodeId, selectNode]);
  const selectStructure = (next: StructureView) => setViewState((current) => ({ ...current, structure: next }));

  useEffect(() => {
    if (ideaMap.remoteSaveStatus === 'failed') setSaveFailed(true);
    if (ideaMap.remoteSaveStatus === 'synced') {
      setSaveFailed(false);
      setOfflineNoticeClosed(false);
    }
  }, [ideaMap.remoteSaveStatus]);

  useEffect(() => {
    preloadAutoLayoutWasm();
  }, []);

  useEffect(() => {
    if (!mcpChangeMatches) {
      setMcpChangeVisible(false);
      return;
    }

    setMcpChangeVisible(true);
    setMcpChangedIds(NO_NODE_IDS);
    const timer = window.setTimeout(() => setMcpChangeVisible(false), 8000);
    return () => window.clearTimeout(timer);
  }, [mcpChangeMatches, mcpMapChange?.id, mcpMapChange?.map_id, mcpMapChange?.reason]);

  // Declared after the effect above, so a version arriving with its own event keeps the nodes it marks.
  useEffect(() => {
    if (draftVersion === appliedDraftVersion.current) return;
    appliedDraftVersion.current = draftVersion;
    const changed = ideaMap.replaceDocument(initialDraft);
    // Another tab or a resolved conflict is not the agent's doing, even shortly after an MCP event.
    setMcpChangedIds(draftFromMcp && mcpChangeMatches ? changed : NO_NODE_IDS);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new version is taken in; the draft that comes with it is read from that render.
  }, [draftVersion]);

  function handleNavSelect(id: NavSelection) {
    switch (id) {
      case 'add':
        // Momentary action: grow the tree from the selected node and return to the map.
        ideaMap.addChildNode('新規ノード');
        setNavDrawer(null);
        return;
      case 'map':
        // Back to the bare canvas view.
        setNavDrawer(null);
        return;
      case 'search':
      case 'memo':
      case 'settings':
        // View/drawer toggles: clicking the active one closes it, otherwise switch drawer. One side
        // sheet at a time, so the export sheet makes way rather than leaving a sliver of map between them.
        setExportOpen(false);
        setNavDrawer((current) => (current === id ? null : id));
        return;
    }
  }

  function handleSettingsPanelChoice(choice: SettingsPanelChoice) {
    if (choice === 'closed') {
      setPanelCollapsed(true);
      return;
    }

    setPanelState(choice);
    setPanelCollapsed(false);
  }

  function toggleFullscreen() {
    const entering = !isFullscreen;
    setIsFullscreen(entering);
    // Best-effort native fullscreen on top of the chrome-collapsing layout. The API is absent in some
    // environments (e.g. tests) and rejects asynchronously when the browser refuses (no user
    // activation, iframe policy); either way the layout-level fullscreen still applies.
    const ignoreRefusal = () => undefined;
    try {
      if (entering) {
        document.documentElement.requestFullscreen?.()?.catch(ignoreRefusal);
      } else if (document.fullscreenElement) {
        document.exitFullscreen?.()?.catch(ignoreRefusal);
      }
    } catch {
      /* synchronous throw from a partial implementation — same fallback */
    }
  }

  // Checked here, next to the field, so the reason a map is not made shows where the user is typing.
  function submitTheme() {
    const length = [...themeInput.trim()].length;
    const problem = length === 0
      ? '考えたいテーマを書いてから「マップを作る」を押してください。'
      : length > DRAFT_LIMITS.label ? `テーマは${DRAFT_LIMITS.label}文字以内にしてください（いま${length}文字）。` : null;
    setThemeError(problem);
    if (problem) {
      document.getElementById('theme-input')?.focus();
      return;
    }
    ideaMap.startTheme(themeInput);
  }

  function handleThemeSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitTheme();
  }

  function openExport() {
    setNavDrawer(null);
    setExportOpen(true);
  }

  const togglePanelCollapsed = useCallback(() => setPanelCollapsed((current) => !current), []);
  const foldsBranches = structure !== 'mandala' && structure !== 'free';
  function toggleAllBranches() {
    if (!foldsBranches) return;
    if (collapsedIds.size > 0) {
      setViewState((current) => ({ ...current, collapsedIds: [] }));
      return;
    }
    const kept = new Set([selectedNodeId, ...ancestorIds(tree, selectedNodeId), ...descendantIds(tree, selectedNodeId)]);
    setViewState((current) => ({ ...current, collapsedIds: [...tree.childrenOf.keys()].filter((id) => id !== tree.rootId && !kept.has(id)) }));
  }
  function stepDisplayFilter(step: -1 | 1) {
    if (structure === 'mandala') return;
    const index = displayFilters.findIndex((filter) => filter.id === displayFilter) + step;
    const next = displayFilters[index];
    if (next) setDisplayFilter(next.id);
  }
  function stepInTree(step: TreeStep) {
    const next = step === 'root' ? tree.rootId : step === 'parent' ? tree.parentOf.get(selectedNodeId) : tree.childrenOf.get(selectedNodeId)?.[0];
    if (!next) return false;
    selectNode(next);
    return true;
  }
  useWorkspaceShortcuts({ ...ideaMap, deleteSelectedNode: () => deleteNode(ideaMap.selectedNode.id) }, {
    enabled: ideaMap.hasStarted,
    onTogglePanel: togglePanelCollapsed,
    onToggleCollapse: toggleCollapse,
    onToggleAllBranches: toggleAllBranches,
    onSelectStructure: selectStructure,
    onToggleFullscreen: toggleFullscreen,
    onToggleNodeDetails: () => { if (structure !== 'mandala') setShowNodeDetails((current) => !current); },
    onStepDisplayFilter: stepDisplayFilter,
    onStepInTree: stepInTree,
  });

  useEffect(() => {
    if (!ideaMap.hasStarted) return;
    function openSearch(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
          event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      if (isEditableTarget(event.target) || isCanvasConnecting() || document.querySelector('[role="dialog"], dialog[open]')) return;
      event.preventDefault();
      setExportOpen(false);
      setNavDrawer('search');
      document.querySelector<HTMLInputElement>('.nav-drawer-search')?.focus();
    }
    window.addEventListener('keydown', openSearch);
    return () => window.removeEventListener('keydown', openSearch);
  }, [ideaMap.hasStarted]);

  // Esc exits fullscreen, unless a connection is in progress (Esc cancels that first).
  useEffect(() => {
    if (!isFullscreen) return undefined;

    function handleEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (isCanvasConnecting()) return;
      setIsFullscreen(false);
    }

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [isFullscreen]);

  return (
    <div
      className={['studio-shell', isFullscreen ? 'fullscreen' : ''].join(' ').trim()}
      data-theme={theme}
      style={{ ...cssVars, ...colorVarsForTheme(theme) }}
    >
      {isFullscreen ? null : (
        <TopBar
          title={ideaMap.hasStarted ? ideaMap.theme : '新しいマップ'}
          onToggleFullscreen={ideaMap.hasStarted ? toggleFullscreen : undefined}
          onBackToHome={onBackToHome}
          structure={structure}
          onSelectStructure={selectStructure}
          onOpenExport={ideaMap.hasStarted ? openExport : undefined}
          workspaceControlsVisible={ideaMap.hasStarted}
          onSyncNow={ideaMap.hasStarted ? ideaMap.syncNow : undefined}
          syncStatus={ideaMap.remoteSaveStatus}
        />
      )}

      {/* Save problems float as a banner over the workspace instead of pushing the full-height grid
          below the fold. The texts say what was kept and what to do next. */}
      <div className="workspace-alerts">
        {ideaMap.editingError && <p className="workspace-alert" role="alert">{ideaMap.editingError}</p>}
        {ideaMap.remoteSaveStatus === 'invalid' && <p className="workspace-alert" role="alert">保存データの形式を確認してください。編集内容は保持しています。修正するまで再送を停止しています。</p>}
        {ideaMap.remoteSaveStatus === 'too_large' && <p className="workspace-alert" role="alert">マップ全体の保存上限（{MAX_DRAFT_JSON_BYTES / 1024 / 1024} MiB）を超えました。「出力」からJSONを保存し、本文を短くしてください。</p>}
        {ideaMap.remoteSaveStatus === 'conflict' && (
          <div className="workspace-alert" role="alert">
            <p>別の更新と競合しました。編集はこの端末に保持しています。「出力」からJSONを保存できます。</p>
            {conflictReady && onResolveConflict ? (
              <>
                <p>サーバーの版を読み込むと、この端末の未保存の編集は消えます。この端末の版で上書きすると、サーバーに届いた別の更新が消えます。</p>
                <div className="workspace-alert-actions">
                  <button type="button" onClick={() => onResolveConflict('server')}>サーバーの版を読み込む</button>
                  <button type="button" onClick={() => onResolveConflict('local')}>この端末の版で上書き</button>
                </div>
              </>
            ) : null}
          </div>
        )}
        {ideaMap.remoteSaveStatus === 'not_found' && (
          <div className="workspace-alert" role="alert">
            <p>このマップは別の画面か端末で削除されました。編集はこの端末に保持しています。再送は停止しています。</p>
            {onResolveDeletedMap ? (
              <div className="workspace-alert-actions">
                <button type="button" onClick={() => onResolveDeletedMap('save_as_new')}>別のマップとして保存</button>
                <button type="button" onClick={() => onResolveDeletedMap('discard')}>この端末の編集を破棄</button>
              </div>
            ) : null}
          </div>
        )}
      </div>
      {ideaMap.hasStarted ? (
        <main
          className={['workspace', isFullscreen ? 'fullscreen' : ''].join(' ').trim()}
          data-panel-collapsed={!isFullscreen && panelCollapsed ? 'true' : undefined}
          data-sheet-open={!isFullscreen && navDrawer ? 'start' : undefined}
        >
        {isFullscreen ? null : <SlimNav activeItem={activeNav} onSelect={handleNavSelect} memoCount={ideaMap.selectedNodeComments.filter((comment) => comment.scope !== 'mcp').length} />}

        {navDrawer === null || (isFullscreen && navDrawer !== 'search') ? null : (
          <NavDrawer
            kind={navDrawer}
            nodes={ideaMap.nodes}
            selectedNodeId={ideaMap.selectedNode.id}
            selectedNodeLabel={ideaMap.selectedNode.label}
            selectedNodeComments={ideaMap.selectedNodeComments}
            theme={theme}
            displayFilter={displayFilter}
            showNodeDetails={showNodeDetails}
            panelChoice={panelCollapsed ? 'closed' : panelState}
            onSelectNode={(id) => {
              ideaMap.setSelectedNodeId(id);
              setSearchJump((version) => version + 1);
            }}
            onAddNodeComment={ideaMap.addNodeComment}
            onEditNodeComment={ideaMap.editNodeComment}
            onDeleteNodeComment={ideaMap.deleteNodeComment}
            onChangeTheme={onChangeTheme}
            onSelectDisplayFilter={setDisplayFilter}
            onToggleNodeDetails={() => setShowNodeDetails((current) => !current)}
            onSelectPanelChoice={handleSettingsPanelChoice}
            onClose={() => {
              setNavDrawer(null);
              if (navDrawer === 'search') {
                focusSelectedCardNextFrame({ preventScroll: true });
              } else {
                document.querySelector<HTMLElement>('.nav-item.active')?.focus();
              }
            }}
          />
        )}

        {isFullscreen || !exportOpen ? null : (
          <ExportDrawer
            draft={ideaMap.currentDraft}
            onClose={() => setExportOpen(false)}
            onImportExport={onImportExport}
            getCanvasElement={() => document.querySelector<HTMLElement>('.workspace > .canvas')}
          />
        )}

        <MindMapCanvas
          circuitLinks={theme === 'hacker'}
          searchJump={searchJump}
          coveringSheet={isFullscreen ? null : navDrawer ?? (exportOpen ? 'export' : null)}
          nodes={ideaMap.nodes}
          connections={ideaMap.connections}
          selectedNode={ideaMap.selectedNode}
          displayFilter={displayFilter}
          showNodeDetails={showNodeDetails}
          canUndo={ideaMap.canUndo}
          canRedo={ideaMap.canRedo}
          onUndo={ideaMap.undo}
          onRedo={ideaMap.redo}
          onAutoLayout={() => ideaMap.autoLayout({ showDetails: showNodeDetails })}
          onSelectNode={ideaMap.setSelectedNodeId}
          onMoveNode={ideaMap.moveNode}
          onStartMove={ideaMap.startMove}
          onCommitMove={ideaMap.commitMove}
          onAddConnection={ideaMap.addConnection}
          onRemoveConnection={ideaMap.removeConnection}
          onAddChildNode={ideaMap.addChildNodeFor}
          onAddBranches={(parentId, branches) => {
            if (!ideaMap.addBranches(parentId, branches)) return false;
            setDisplayFilter('all');
            return true;
          }}
          onAddNode={ideaMap.addNode}
          onDeleteNode={deleteNode}
          onEditNode={ideaMap.editNode}
          pendingEditNodeId={ideaMap.pendingEditNodeId}
          onConsumePendingEdit={ideaMap.consumePendingEdit}
          mcpChangedNodeIds={mcpChangeActive ? mcpChangedIds : NO_NODE_IDS}
          structure={structure}
          mandalaCenterId={mandalaCenterId}
          collapsedIds={collapsedIds}
          onAddSiblingNode={ideaMap.addSiblingNodeFor}
          onMoveInTree={ideaMap.moveInTree}
          onToggleCollapse={toggleCollapse}
          onCancelCreation={ideaMap.cancelCreation}
          onSelectDisplayFilter={setDisplayFilter}
          onToggleNodeDetails={() => setShowNodeDetails((current) => !current)}
        />

        <div className="workspace-notices" role="status">
          {deletion ? (
            <WorkspaceNotice
              action={{ label: '元に戻す', onSelect: undoDeletion }}
              onDismiss={dismissDeletion}
            >
              「{deletion.label}」{deletion.descendants > 0 ? `と下の${deletion.descendants}件` : ''}を削除しました。
            </WorkspaceNotice>
          ) : saveFailed && !offlineNoticeClosed ? (
            <WorkspaceNotice onDismiss={() => setOfflineNoticeClosed(true)}>
              保存先につながりません。編集はこの端末に残してあり、つながりしだい自動で送ります。
            </WorkspaceNotice>
          ) : null}
        </div>

          {isFullscreen ? (
            <button className="fullscreen-exit" type="button" aria-label="通常表示に戻る (Esc)" title="通常表示に戻る (Esc)" onClick={toggleFullscreen}>
              <CanvasControlIcon id="shrink" />
            </button>
          ) : panelCollapsed ? (
            <button
              type="button"
              className="panel-reopen"
              aria-label="サイドパネルを開く"
              aria-expanded={false}
              title="サイドパネルを開く"
              onClick={() => setPanelCollapsed(false)}
            >
              <CanvasControlIcon id="panel-open" />
              <span>パネル</span>
            </button>
          ) : (
            <ThinkingPanel
              selectedNode={ideaMap.selectedNode}
              childNodes={ideaMap.nodes.filter((node) => node.parentId === ideaMap.selectedNode.id)}
              path={ancestorIds(tree, ideaMap.selectedNode.id).map((id) => tree.nodeById.get(id)!)}
              insights={structureInsights(tree, ideaMap.selectedNode.id)}
              nodeLabel={(id) => tree.nodeById.get(id)?.label ?? ''}
              onSelectNode={ideaMap.setSelectedNodeId}
              onAddChildNode={() => ideaMap.addChildNode('新規ノード')}
              panelState={panelState}
              markdownContent={ideaMap.selectedNodeMarkdownContent}
              selectedNodeComments={ideaMap.selectedNodeComments}
              mcpChangeActive={mcpChangeActive}
              onEditNode={ideaMap.editSelectedNode}
              onEditNodeDisplayLabel={ideaMap.editNodeDisplayLabel}
              onEditChildNodeLabel={ideaMap.editNode}
              onEditNodeDescription={ideaMap.editNodeDescription}
              onEditNodeSubitems={ideaMap.editNodeSubitems}
              onUpdateMarkdown={ideaMap.updateNodeMarkdown}
              onCollapse={() => setPanelCollapsed(true)}
              onTogglePanelState={() => setPanelState((current) => (current === 'detail' ? 'mini' : 'detail'))}
            />
          )}
      </main>
      ) : (
        <main className="theme-start" aria-label="テーマ入力">
          <form className="theme-form" onSubmit={handleThemeSubmit} noValidate>
            <h1 className="theme-form-title">
              <label htmlFor="theme-input">思考テーマ</label>
            </h1>
            <p className="theme-note" id="theme-input-note">考えたいことを、ひとことか問いの形で書いてください。あとから変えられます。</p>
            <div className="theme-field">
              <GrowingTextarea
                id="theme-input"
                name="theme"
                rows={2}
                singleLine
                required
                autoFocus
                placeholder="例: 新規事業の売上を伸ばすには？"
                aria-invalid={themeError ? true : undefined}
                aria-describedby={themeError ? 'theme-input-error theme-input-note' : 'theme-input-note theme-input-count'}
                value={themeInput}
                onValueChange={(value) => {
                  setThemeInput(value);
                  if (themeError && value.trim() && [...value.trim()].length <= DRAFT_LIMITS.label) setThemeError(null);
                }}
                onEnter={submitTheme}
              />
              <div className="theme-field-foot">
                {themeError ? <p className="theme-error" id="theme-input-error" role="alert">{themeError}</p> : <span />}
                <span
                  className={`theme-count${[...themeInput.trim()].length > DRAFT_LIMITS.label ? ' over' : ''}`}
                  id="theme-input-count"
                >{[...themeInput.trim()].length} / {DRAFT_LIMITS.label}文字</span>
              </div>
            </div>
            <fieldset className="structure-choice">
              <legend>どう考え始めますか</legend>
              {structureViews.filter((view) => view.id !== 'free').map((view) => (
                <label key={view.id} className="structure-choice-card">
                  <input type="radio" name="structure" value={view.id} checked={structure === view.id} onChange={() => selectStructure(view.id)} />
                  <StructureIcon id={view.id} size={44} />
                  <span className="structure-choice-title">{view.label}</span>
                  <span className="structure-choice-description">{view.description}</span>
                </label>
              ))}
            </fieldset>
            <div className="theme-form-actions">
              <button type="submit">
                マップを作る
              </button>
              <button type="button" className="theme-form-cancel" onClick={onBackToHome}>
                キャンセル
              </button>
            </div>
            <p className="theme-note">表示はいつでも切り替えられます。書いた内容はそのまま引き継がれます。</p>
          </form>
        </main>
      )}
    </div>
  );
}
