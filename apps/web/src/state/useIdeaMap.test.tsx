import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { useIdeaMap } from './useIdeaMap';
import type { PersistenceClient, PersistenceSyncResult } from '../lib/persistence';
import { makeRootNode } from '../data/seed';

describe('useIdeaMap', () => {
  test('reports the saved revision and clears only its own context on exit', async () => {
    window.__IDEAMAP_DESKTOP__ = { desktopMode: true };
    const setCurrentMapContext = vi.fn().mockResolvedValue({ status: 'ok' });
    const clearCurrentMapContext = vi.fn().mockResolvedValue({ status: 'ok' });
    const saveMap = vi.fn().mockResolvedValue({ status: 'ok', remote: { mapId: 'remote-1', revision: 2 } });
    const persistenceClient = { saveMap, setCurrentMapContext, clearCurrentMapContext } as unknown as PersistenceClient;
    const { result, unmount } = renderHook(() => useIdeaMap(undefined, { remoteMapId: 'remote-1', remoteRevision: 1, persistenceClient }));
    try {
      act(() => { result.current.startTheme('現在のテーマ'); });
      const sessionId = setCurrentMapContext.mock.calls[0]![0].sessionId;
      await act(async () => { result.current.syncNow(); });
      expect(setCurrentMapContext).toHaveBeenLastCalledWith(expect.objectContaining({ revision: 2, sessionId }));
      unmount();
      expect(clearCurrentMapContext).toHaveBeenCalledWith({ sessionId });
    } finally { unmount(); delete window.__IDEAMAP_DESKTOP__; }
  });
  test('rejects both node creation paths at the 200 node limit', () => {
    const { result } = renderHook(() => useIdeaMap(undefined, { initialDraft: {
      version: 1, hasStarted: true, theme: '上限',
      nodes: Array.from({ length: 200 }, (_, i) => ({ ...makeRootNode('上限'), id: i ? `n-${i}` : 'root' })),
      connections: [], nodeComments: [], selectedNodeId: 'root', selectedPromptActionId: 'customer_profile',
    } }));
    act(() => {
      expect(result.current.addChildNodeFor('root', '追加')).toBe(false);
      expect(result.current.addNode('追加', { left: '50%', top: '50%' })).toBe(false);
    });
    expect(result.current.nodes).toHaveLength(200);
  });

  test('can display an empty legacy draft without crashing', () => {
    const { result } = renderHook(() => useIdeaMap(undefined, { initialDraft: {
      version: 1, hasStarted: true, theme: '回復', nodes: [], connections: [], nodeComments: [], selectedNodeId: 'root', selectedPromptActionId: 'customer_profile',
    } }));
    expect(result.current.selectedNode.label).toBe('回復');
    expect(result.current.nodes).toHaveLength(1);
  });
  test('serializes saves and uses the preceding successful revision for the newest draft', async () => {
    vi.useFakeTimers();
    let finishFirst!: (value: PersistenceSyncResult) => void;
    const saveMap = vi.fn<PersistenceClient['saveMap']>()
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
      .mockResolvedValue({ status: 'ok', remote: { mapId: 'remote-1', revision: 3 } });
    const client = { saveMap } as unknown as PersistenceClient;
    const { result, unmount } = renderHook(() => useIdeaMap(undefined, { remoteMapId: 'remote-1', remoteRevision: 1, persistenceClient: client }));
    try {
      act(() => { result.current.startTheme('保存A'); });
      await act(async () => { result.current.syncNow(); });
      act(() => { result.current.editNode('root', '保存B'); });
      await act(async () => { result.current.syncNow(); });
      expect(saveMap).toHaveBeenCalledTimes(1);
      await act(async () => finishFirst({ status: 'ok', remote: { mapId: 'remote-1', revision: 2 } }));
      expect(saveMap).toHaveBeenNthCalledWith(2, expect.objectContaining({ expectedRevision: 2, draft: expect.objectContaining({ theme: '保存B' }) }));
      expect(result.current.remoteSaveStatus).toBe('synced');
    } finally { unmount(); vi.useRealTimers(); }
  });

  test('flushes the last pending edit when the workspace unmounts', async () => {
    const saveMap = vi.fn<PersistenceClient['saveMap']>().mockResolvedValue({ status: 'ok', remote: { mapId: 'remote-1', revision: 2 } });
    const { result, unmount } = renderHook(() => useIdeaMap(undefined, { remoteMapId: 'remote-1', remoteRevision: 1, persistenceClient: { saveMap } as unknown as PersistenceClient }));
    act(() => { result.current.startTheme('退出直前の編集'); });
    await act(async () => unmount());
    expect(saveMap).toHaveBeenCalledWith(expect.objectContaining({ draft: expect.objectContaining({ theme: '退出直前の編集' }) }));
  });

  beforeEach(() => {
    localStorage.clear();
    delete window.__IDEAMAP_DESKTOP__;
  });

  test('lets the user override the prompt action perspective', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.setSelectedPromptActionId('pricing_angle');
    });
    expect(result.current.selectedPromptActionId).toBe('pricing_angle');
  });

  test('editNode updates an arbitrary node label without requiring it to be selected', () => {
    const { result } = renderHook(() => useIdeaMap());

    // Default selection is `faq`; edit a different node by id.
    expect(result.current.selectedNodeId).not.toBe('sales');
    act(() => {
      expect(result.current.editNode('sales', '  営業支援ツール  ')).toBe(true);
    });

    expect(result.current.nodes.find((node) => node.id === 'sales')?.label).toBe('営業支援ツール');
  });

  test('editNode rejects an empty title and an unknown node id', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      expect(result.current.editNode('faq', '   ')).toBe(false);
      expect(result.current.editNode('does-not-exist', 'x')).toBe(false);
    });
  });

  test('editNode on the root node also updates the theme', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.startTheme('元テーマ');
    });
    act(() => {
      expect(result.current.editNode('root', '新テーマ')).toBe(true);
    });

    expect(result.current.theme).toBe('新テーマ');
    expect(result.current.nodes.find((node) => node.id === 'root')?.label).toBe('新テーマ');
  });

  test('editNodeDescription updates the description of an arbitrary node', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      expect(result.current.editNodeDescription('sales', '  営業向けの詳細  ')).toBe(true);
    });

    expect(result.current.nodes.find((node) => node.id === 'sales')?.description).toBe('営業向けの詳細');
  });

  test('editNodeSubitems replaces, trims, and clears the subitem list', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      expect(result.current.editNodeSubitems('sales', ['  トイ ', '', 'バックストリート'])).toBe(true);
    });
    expect(result.current.nodes.find((node) => node.id === 'sales')?.subitems).toEqual(['トイ', 'バックストリート']);

    act(() => {
      expect(result.current.editNodeSubitems('sales', Array.from({ length: 11 }, (_, i) => `項目${i}`))).toBe(false);
    });
    expect(result.current.nodes.find((node) => node.id === 'sales')?.subitems).toEqual(['トイ', 'バックストリート']);

    act(() => {
      expect(result.current.editNodeSubitems('sales', ['  '])).toBe(true);
    });
    expect(result.current.nodes.find((node) => node.id === 'sales')?.subitems).toBeUndefined();
  });

  test('editNodeDisplayLabel updates and clears the optional node label', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      expect(result.current.editNodeDisplayLabel('sales', '  主要  ')).toBe(true);
    });
    expect(result.current.nodes.find((node) => node.id === 'sales')?.displayLabel).toBe('主要');

    act(() => {
      expect(result.current.editNodeDisplayLabel('sales', '   ')).toBe(true);
    });
    expect(result.current.nodes.find((node) => node.id === 'sales')?.displayLabel).toBeUndefined();
  });

  test('editNodeDescription with an empty value clears the description', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.editNodeDescription('sales', '一時的な詳細');
    });
    expect(result.current.nodes.find((node) => node.id === 'sales')?.description).toBe('一時的な詳細');

    act(() => {
      expect(result.current.editNodeDescription('sales', '   ')).toBe(true);
    });
    expect(result.current.nodes.find((node) => node.id === 'sales')?.description).toBeUndefined();
  });

  test('stores markdown content separately from description in the map draft', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.startTheme('BtoB SaaS');
    });
    act(() => {
      expect(result.current.editNodeDescription('root', '説明フィールド')).toBe(true);
    });
    act(() => {
      expect(result.current.updateNodeMarkdown('root', '### 実験案\nFAQ対応時間を半減できる\n\n- 顧客\n- 課題')).toBe(true);
    });

    const node = result.current.nodes.find((item) => item.id === 'root');
    expect(node?.description).toBe('説明フィールド');
    expect(node?.markdownContent?.body).toContain('FAQ対応時間を半減できる');
    expect(localStorage.getItem('ideamap.local-draft.v1')).toContain('FAQ対応時間を半減できる');
    expect(localStorage.getItem('ideamap.local-draft.v1')).not.toContain('richContent');
  });

  test('updates and clears markdown content without changing description', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.editNodeDescription('faq', '既存説明');
      result.current.updateNodeMarkdown('faq', '最初の本文');
      expect(result.current.updateNodeMarkdown('faq', '更新した本文')).toBe(true);
    });
    expect(result.current.nodes.find((node) => node.id === 'faq')?.description).toBe('既存説明');
    expect(result.current.buildMarkdownDraft()).toContain('更新した本文');

    act(() => {
      expect(result.current.updateNodeMarkdown('faq', '')).toBe(true);
    });
    expect(result.current.nodes.find((node) => node.id === 'faq')?.markdownContent?.body).toBe('');
  });

  test('does not expose rich block mutation APIs', () => {
    const { result } = renderHook(() => useIdeaMap());

    expect('addRichBlock' in result.current).toBe(false);
    expect('updateRichBlock' in result.current).toBe(false);
    expect('deleteRichBlock' in result.current).toBe(false);
    expect('moveRichBlock' in result.current).toBe(false);
  });

  test('editNodeDescription rejects an unknown node id but allows the root node', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      expect(result.current.editNodeDescription('does-not-exist', 'x')).toBe(false);
      expect(result.current.editNodeDescription('root', 'ルートの詳細')).toBe(true);
    });

    expect(result.current.nodes.find((node) => node.id === 'root')?.description).toBe('ルートの詳細');
  });

  test('starts from a non-empty theme and applies it to the root node', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      expect(result.current.startTheme('  教育現場の業務改善  ')).toBe(true);
    });

    expect(result.current.hasStarted).toBe(true);
    expect(result.current.theme).toBe('教育現場の業務改善');
    expect(result.current.selectedNode).toMatchObject({ id: 'root', label: '教育現場の業務改善' });
  });

  test('starts a blank map with only the theme root node', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.startTheme('教育現場の業務改善');
    });

    expect(result.current.nodes).toHaveLength(1);
    expect(result.current.nodes[0]).toMatchObject({ id: 'root', type: 'root', label: '教育現場の業務改善' });
    expect(result.current.selectedNode.id).toBe('root');
  });

  test('keeps the map closed when theme input is empty', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      expect(result.current.startTheme('   ')).toBe(false);
    });

    expect(result.current.hasStarted).toBe(false);
    expect(result.current.theme).toBe('BtoB SaaS');
    expect(result.current.selectedNode.id).toBe('faq');
  });

  test('adds, edits, and deletes a manual child node', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.setSelectedNodeId('sales');
    });
    act(() => {
      expect(result.current.editSelectedNode('営業支援ツール')).toBe(true);
    });
    act(() => {
      expect(result.current.addChildNode('導入前チェック')).toBe(true);
    });

    expect(result.current.selectedNode).toMatchObject({
      id: 'user-node-1',
      label: '導入前チェック',
      parentId: 'sales',
      createdBy: 'user',
    });
    // The edge already says where it came from; no boilerplate description crowds the label.
    expect(result.current.selectedNode.description).toBeUndefined();
    // A grandchild the user added has no chosen type, so it must not be labelled as one.
    expect(result.current.selectedNode.type).toBe('idea');

    act(() => {
      expect(result.current.deleteSelectedNode()).toBe(true);
    });

    expect(result.current.selectedNode).toMatchObject({ id: 'sales', label: '営業支援ツール' });
    expect(result.current.nodes.some((node) => node.id === 'user-node-1')).toBe(false);
  });

  test('a newly created child is flagged for immediate title editing, then cleared on consume', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.setSelectedNodeId('sales');
    });
    act(() => {
      expect(result.current.addChildNode('導入前チェック')).toBe(true);
    });

    const createdId = result.current.selectedNode.id;
    expect(result.current.pendingEditNodeId).toBe(createdId);

    act(() => {
      result.current.consumePendingEdit();
    });
    expect(result.current.pendingEditNodeId).toBeNull();
  });

  test('a standalone node added via addNode is also flagged for immediate editing', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      expect(result.current.addNode('独立ノード', { left: '50%', top: '50%' })).toBe(true);
    });

    expect(result.current.pendingEditNodeId).toBe(result.current.selectedNode.id);
  });

  test('selectPreviousNode reverses selectNextNode (Shift+Tab pairing)', () => {
    const { result } = renderHook(() => useIdeaMap());

    const startId = result.current.selectedNode.id;
    act(() => {
      result.current.selectNextNode();
    });
    const afterNextId = result.current.selectedNode.id;
    expect(afterNextId).not.toBe(startId);

    act(() => {
      result.current.selectPreviousNode();
    });
    expect(result.current.selectedNode.id).toBe(startId);
  });

  test('addSiblingNodeFor inserts after the node on the same level; the theme gets a child instead', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => { expect(result.current.addSiblingNodeFor('customer', '代理店')).toBe(true); });
    const ids = result.current.nodes.map((node) => node.id);
    expect(result.current.selectedNode).toMatchObject({ label: '代理店', parentId: 'faq' });
    expect(ids.indexOf('user-node-1')).toBe(ids.indexOf('customer') + 1);

    act(() => { expect(result.current.addSiblingNodeFor('root', '主要な枝')).toBe(true); });
    expect(result.current.selectedNode.parentId).toBe('root');
  });

  test('cancelCreation removes only the node just created and restores the previous selection', () => {
    const { result } = renderHook(() => useIdeaMap());
    const before = result.current.nodes;

    act(() => { result.current.setSelectedNodeId('sales'); });
    act(() => { result.current.addChildNode('新規ノード'); });
    const createdId = result.current.selectedNode.id;
    act(() => { expect(result.current.cancelCreation('sales')).toBe(false); });
    act(() => { expect(result.current.cancelCreation(createdId)).toBe(true); });

    expect(result.current.nodes).toEqual(before);
    expect(result.current.selectedNode.id).toBe('sales');
    act(() => { expect(result.current.cancelCreation(createdId)).toBe(false); });
  });

  test('moveInTree re-parents a whole branch as one undoable step and refuses cycles and no-ops', () => {
    const { result } = renderHook(() => useIdeaMap());
    const parentOf = (id: string) => result.current.nodes.find((node) => node.id === id)?.parentId;
    const before = result.current.nodes;

    act(() => {
      expect(result.current.moveInTree('faq', { parentId: 'customer' })).toBe(false);
      expect(result.current.moveInTree('root', { parentId: 'faq' })).toBe(false);
      expect(result.current.moveInTree('solution', { parentId: 'faq' })).toBe(false);
    });
    expect(result.current.nodes).toBe(before);

    act(() => { expect(result.current.moveInTree('faq', { parentId: 'sales' })).toBe(true); });
    expect(parentOf('faq')).toBe('sales');
    expect(parentOf('customer')).toBe('faq');

    act(() => { expect(result.current.moveInTree('solution', { parentId: 'faq', beforeId: 'customer' })).toBe(true); });
    expect(result.current.nodes.filter((node) => node.parentId === 'faq').map((node) => node.id)).toEqual(['solution', 'customer', 'problem']);

    act(() => { result.current.undo(); });
    act(() => { result.current.undo(); });
    expect(result.current.nodes).toEqual(before);
  });

  test('moveInTree drops a custom line that the new parent link makes redundant', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => { result.current.addConnection('sales', 'customer'); });
    expect(result.current.connections).toHaveLength(1);
    act(() => { result.current.moveInTree('customer', { parentId: 'sales' }); });
    expect(result.current.connections).toHaveLength(0);
  });

  test('stores node comments per node and removes them with deleted nodes', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.setSelectedNodeId('sales');
    });
    act(() => {
      expect(result.current.addNodeComment('営業チーム観点で要確認')).toBe(true);
      expect(result.current.addNodeComment('   ')).toBe(false);
    });

    expect(result.current.selectedNodeComments).toHaveLength(1);
    expect(result.current.selectedNodeComments[0]).toMatchObject({
      nodeId: 'sales',
      body: '営業チーム観点で要確認',
      commenterLabel: '自分',
      scope: 'local_note',
    });

    act(() => {
      result.current.setSelectedNodeId('faq');
    });
    expect(result.current.selectedNodeComments).toHaveLength(0);

    act(() => {
      result.current.setSelectedNodeId('sales');
      result.current.deleteSelectedNode();
    });

    expect(result.current.selectedNode.id).toBe('root');
    expect(result.current.selectedNodeComments).toHaveLength(0);
  });

  test('edits and deletes node comments with scope protection', () => {
    const initialDraft = {
      version: 1 as const,
      hasStarted: true,
      theme: 'BtoB SaaS',
      nodes: [
        { id: 'root', label: 'BtoB SaaS', type: 'idea' as const, position: { left: '50%', top: '50%' }, createdBy: 'user' as const },
        { id: 'sales', label: '営業支援', type: 'idea' as const, position: { left: '40%', top: '50%' }, createdBy: 'user' as const },
        { id: 'faq', label: 'FAQ', type: 'idea' as const, position: { left: '60%', top: '50%' }, createdBy: 'user' as const }
      ],
      connections: [],
      nodeComments: [
        {
          id: 'mcp-comment-1',
          nodeId: 'sales',
          body: 'MCPが追加したコメント',
          commenterLabel: 'AI',
          createdAtLabel: '2026-06-27 12:00',
          scope: 'mcp' as const,
        },
        {
          id: 'other-node-comment',
          nodeId: 'faq',
          body: '別ノードのコメント',
          commenterLabel: '自分',
          createdAtLabel: '2026-06-27 12:01',
          scope: 'local_note' as const,
        }
      ],
      selectedNodeId: 'sales',
      selectedPromptActionId: 'customer_profile' as const,
    };

    const { result } = renderHook(() => useIdeaMap(undefined, { initialDraft }));

    act(() => {
      result.current.setSelectedNodeId('sales');
    });

    act(() => {
      expect(result.current.addNodeComment('編集前のコメント')).toBe(true);
    });

    const localComment = result.current.selectedNodeComments.find((c) => c.scope === 'local_note');
    expect(localComment).toBeDefined();
    const localCommentId = localComment!.id;

    // 1. editNodeComment updates the body and returns true
    act(() => {
      expect(result.current.editNodeComment(localCommentId, '編集後のコメント')).toBe(true);
    });
    expect(result.current.selectedNodeComments.find((c) => c.id === localCommentId)?.body).toBe('編集後のコメント');

    // 2. empty string edit is rejected (returns false) and body remains unchanged
    act(() => {
      expect(result.current.editNodeComment(localCommentId, '   ')).toBe(false);
    });
    expect(result.current.selectedNodeComments.find((c) => c.id === localCommentId)?.body).toBe('編集後のコメント');

    // 3. mcp scope comments cannot be edited (returns false)
    act(() => {
      expect(result.current.editNodeComment('mcp-comment-1', '編集を試みる')).toBe(false);
    });
    expect(result.current.selectedNodeComments.find((c) => c.id === 'mcp-comment-1')?.body).toBe('MCPが追加したコメント');

    // 4. mcp scope comments cannot be deleted (returns false)
    act(() => {
      expect(result.current.deleteNodeComment('mcp-comment-1')).toBe(false);
    });
    expect(result.current.selectedNodeComments.find((c) => c.id === 'mcp-comment-1')).toBeDefined();

    // 5. cannot edit/delete comments of other nodes (not currently selected)
    act(() => {
      result.current.setSelectedNodeId('faq');
    });

    act(() => {
      // Trying to edit sales comment while faq is selected
      expect(result.current.editNodeComment(localCommentId, '別ノード選択時の編集')).toBe(false);
      // Trying to delete sales comment while faq is selected
      expect(result.current.deleteNodeComment(localCommentId)).toBe(false);
    });

    // Verify they weren't affected
    act(() => {
      result.current.setSelectedNodeId('sales');
    });
    expect(result.current.selectedNodeComments.find((c) => c.id === localCommentId)?.body).toBe('編集後のコメント');

    // 6. deleteNodeComment deletes the comment (returns true)
    act(() => {
      expect(result.current.deleteNodeComment(localCommentId)).toBe(true);
    });
    expect(result.current.selectedNodeComments.find((c) => c.id === localCommentId)).toBeUndefined();
  });

  test('deleting a memo is undoable like any other document edit', () => {
    const initialDraft = {
      version: 1 as const,
      hasStarted: true,
      theme: 'メモ',
      nodes: [makeRootNode('メモ')],
      connections: [],
      nodeComments: [],
      selectedNodeId: 'root',
      selectedPromptActionId: 'customer_profile' as const,
    };
    const { result } = renderHook(() => useIdeaMap(undefined, { initialDraft }));

    act(() => {
      expect(result.current.addNodeComment('残したいメモ')).toBe(true);
    });
    const memoId = result.current.selectedNodeComments[0].id;
    act(() => {
      expect(result.current.deleteNodeComment(memoId)).toBe(true);
    });
    expect(result.current.selectedNodeComments).toHaveLength(0);

    act(() => {
      expect(result.current.undo()).toBe(true);
    });
    expect(result.current.selectedNodeComments.map((comment) => comment.body)).toEqual(['残したいメモ']);
  });

  test('autosaves a started map and restores it in a new hook instance', () => {
    const first = renderHook(() => useIdeaMap());

    act(() => {
      first.result.current.startTheme('製造業向け業務支援');
    });
    act(() => {
      first.result.current.addChildNode('製造業営業支援');
    });

    expect(localStorage.getItem('ideamap.local-draft.v1')).toContain('製造業営業支援');

    const second = renderHook(() => useIdeaMap());

    expect(second.result.current.hasStarted).toBe(true);
    expect(second.result.current.theme).toBe('製造業向け業務支援');
    expect(second.result.current.selectedNode).toMatchObject({ id: 'user-node-1', label: '製造業営業支援' });
  });

  test('debounces remote autosave for DB-linked maps', async () => {
    vi.useFakeTimers();
    const saveMap = vi.fn().mockResolvedValue({ status: 'ok', remote: { mapId: 'map-db-1' } });
    const persistenceClient = {
      listMaps: vi.fn(),
      getMap: vi.fn(),
      createMap: vi.fn(),
      importLocalDraft: vi.fn(),
      saveMap,
      deleteMap: vi.fn(),
      setCurrentMapContext: vi.fn(),
      subscribeMapChanges: vi.fn(() => () => undefined),
    };

    try {
      const { result, unmount } = renderHook(() =>
        useIdeaMap(undefined, {
          remoteMapId: 'map-db-1',
          persistenceClient,
        }),
      );

      act(() => {
        result.current.startTheme('製造業向け業務支援');
      });
      act(() => {
        result.current.addChildNode('製造業営業支援');
      });

      await act(async () => {
        vi.advanceTimersByTime(699);
        await Promise.resolve();
      });
      expect(saveMap).not.toHaveBeenCalled();

      await act(async () => {
        vi.advanceTimersByTime(1);
        await Promise.resolve();
      });

      expect(saveMap).toHaveBeenCalledTimes(1);
      expect(saveMap).toHaveBeenCalledWith(expect.objectContaining({
        mapId: 'map-db-1',
        draft: expect.objectContaining({ theme: '製造業向け業務支援' }),
      }));

      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  test('syncNow flushes the draft to the remote map immediately, bypassing the debounce', async () => {
    vi.useFakeTimers();
    const saveMap = vi.fn().mockResolvedValue({ status: 'ok', remote: { mapId: 'map-db-1', revision: 3 } });
    const persistenceClient = {
      listMaps: vi.fn(),
      getMap: vi.fn(),
      createMap: vi.fn(),
      importLocalDraft: vi.fn(),
      saveMap,
      deleteMap: vi.fn(),
      setCurrentMapContext: vi.fn(),
      subscribeMapChanges: vi.fn(() => () => undefined),
    };

    try {
      const { result, unmount } = renderHook(() =>
        useIdeaMap(undefined, {
          remoteMapId: 'map-db-1',
          persistenceClient,
        }),
      );

      act(() => {
        result.current.startTheme('製造業向け業務支援');
      });

      // No autosave timer has elapsed yet — a manual sync must still fire the PUT right away.
      let flushed = false;
      await act(async () => {
        flushed = result.current.syncNow();
      });

      expect(flushed).toBe(true);
      expect(saveMap).toHaveBeenCalledTimes(1);
      expect(saveMap).toHaveBeenCalledWith(expect.objectContaining({
        mapId: 'map-db-1',
        draft: expect.objectContaining({ theme: '製造業向け業務支援' }),
      }));
      expect(result.current.remoteSaveStatus).toBe('synced');

      // The debounce timer was cancelled by syncNow, so advancing it adds no second save.
      await act(async () => {
        vi.advanceTimersByTime(700);
        await Promise.resolve();
      });
      expect(saveMap).toHaveBeenCalledTimes(1);

      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  test('syncNow is a no-op for a local-only map with no remote backing', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.startTheme('ローカルのみ');
    });

    let flushed = true;
    act(() => {
      flushed = result.current.syncNow();
    });

    expect(flushed).toBe(false);
    expect(result.current.remoteSaveStatus).toBe('idle');
  });

  test('moves a known node and ignores unknown node movement', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.startTheme('BtoB SaaS');
    });
    act(() => {
      expect(result.current.moveNode('root', { left: '34%', top: '18%' })).toBe(true);
      expect(result.current.moveNode('missing-node', { left: '1%', top: '1%' })).toBe(false);
    });

    expect(result.current.nodes.find((node) => node.id === 'root')?.position).toEqual({ left: '34%', top: '18%' });
    expect(localStorage.getItem('ideamap.local-draft.v1')).toContain('"left":"34%"');
  });

  test('AC-011 autoLayout records exactly one undo entry that restores prior positions', () => {
    const { result } = renderHook(() => useIdeaMap());
    const before = new Map(result.current.nodes.map((node) => [node.id, node.position]));
    expect(result.current.canUndo).toBe(false);

    act(() => {
      expect(result.current.autoLayout()).toBe(true);
    });

    expect(result.current.canUndo).toBe(true);
    const changed = result.current.nodes.some(
      (node) => JSON.stringify(node.position) !== JSON.stringify(before.get(node.id)),
    );
    expect(changed).toBe(true);

    act(() => {
      result.current.undo();
    });

    // Exactly one entry: a single undo empties the stack and restores every prior position.
    expect(result.current.canUndo).toBe(false);
    for (const node of result.current.nodes) {
      expect(node.position).toEqual(before.get(node.id));
    }
  });

  test('AC-012 autoLayout changes only node positions — not connections or selection', () => {
    const { result } = renderHook(() => useIdeaMap());
    const selectedBefore = result.current.selectedNode.id;
    const identityBefore = result.current.nodes.map((node) => `${node.id}:${node.label}:${node.type}`).join('|');

    act(() => {
      result.current.autoLayout();
    });

    expect(result.current.connections).toEqual([]);
    expect(result.current.selectedNode.id).toBe(selectedBefore);
    expect(result.current.nodes.map((node) => `${node.id}:${node.label}:${node.type}`).join('|')).toBe(identityBefore);
  });

  test('AC-013 autoLayout no-ops (false, no history) on a map with fewer than 2 nodes', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.startTheme('単一ノード');
    });
    expect(result.current.nodes).toHaveLength(1);
    expect(result.current.canUndo).toBe(false);

    act(() => {
      expect(result.current.autoLayout()).toBe(false);
    });
    expect(result.current.canUndo).toBe(false);
  });

  test('adds and removes custom node connections while rejecting invalid links', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.startTheme('BtoB SaaS');
    });
    act(() => {
      result.current.addNode('案A', { left: '20%', top: '20%' });
    });
    act(() => {
      result.current.addNode('案B', { left: '60%', top: '20%' });
    });
    act(() => {
      expect(result.current.addConnection('user-node-1', 'user-node-2')).toBe(true);
      expect(result.current.addConnection('user-node-1', 'user-node-2')).toBe(false);
      expect(result.current.addConnection('user-node-1', 'user-node-1')).toBe(false);
      expect(result.current.addConnection('missing', 'user-node-2')).toBe(false);
    });

    // A custom edge duplicating an implicit parent→child tree link is rejected in both directions.
    act(() => {
      result.current.setSelectedNodeId('sales');
    });
    act(() => {
      expect(result.current.addChildNode('子ノード')).toBe(true);
    });
    act(() => {
      expect(result.current.addConnection('sales', 'user-node-3')).toBe(false);
      expect(result.current.addConnection('user-node-3', 'sales')).toBe(false);
    });

    expect(result.current.connections).toHaveLength(1);
    expect(result.current.connections[0]).toMatchObject({ sourceNodeId: 'user-node-1', targetNodeId: 'user-node-2', kind: 'custom' });
    const connectionId = result.current.connections[0].id;
    expect(localStorage.getItem('ideamap.local-draft.v1')).toContain(connectionId);

    act(() => {
      expect(result.current.removeConnection(connectionId)).toBe(true);
      expect(result.current.removeConnection(connectionId)).toBe(false);
    });

    expect(result.current.connections).toHaveLength(0);
  });

  test('builds a Markdown draft from the current hypothesis and map summary', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.startTheme('教育現場の業務改善');
    });

    expect(result.current.buildMarkdownDraft()).toContain('# 教育現場の業務改善');
    expect(result.current.buildMarkdownDraft()).toContain('## 概要');
    expect(result.current.buildMarkdownDraft()).toContain('## 仮説');
    expect(result.current.buildMarkdownDraft()).toContain('## マップ');
    expect(result.current.buildMarkdownDraft()).toContain('教育現場の業務改善');
    expect(result.current.buildMarkdownDraft()).toContain('## 次の実験アクション');
  });

  test('includes markdown body in the Markdown draft', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.updateNodeMarkdown('faq', '### 根拠\n3社がFAQ工数を課題に挙げた\n\n| 項目 | 値 |\n| --- | --- |\n| 削減時間 | 30% |');
    });

    expect(result.current.buildMarkdownDraft()).toContain('## 選択ノード本文');
    expect(result.current.buildMarkdownDraft()).toContain('### 根拠');
    expect(result.current.buildMarkdownDraft()).toContain('| 項目 | 値 |');
  });

  test('starts with an empty undo/redo history', () => {
    const { result } = renderHook(() => useIdeaMap());

    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(false);
    expect(result.current.undo()).toBe(false);
    expect(result.current.redo()).toBe(false);
  });

  test('undo reverts a document edit and redo re-applies it', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.editNode('sales', '営業支援ツール');
    });
    expect(result.current.nodes.find((node) => node.id === 'sales')?.label).toBe('営業支援ツール');
    expect(result.current.canUndo).toBe(true);

    act(() => {
      expect(result.current.undo()).toBe(true);
    });
    expect(result.current.nodes.find((node) => node.id === 'sales')?.label).toBe('営業支援');
    expect(result.current.canUndo).toBe(false);
    expect(result.current.canRedo).toBe(true);

    act(() => {
      expect(result.current.redo()).toBe(true);
    });
    expect(result.current.nodes.find((node) => node.id === 'sales')?.label).toBe('営業支援ツール');
    expect(result.current.canRedo).toBe(false);
  });

  test('undo restores a deleted node and its descendants', () => {
    const { result } = renderHook(() => useIdeaMap());

    const removedIds = result.current.nodes.filter((node) => node.parentId === 'sales').map((node) => node.id);
    act(() => {
      result.current.deleteNode('sales');
    });
    expect(result.current.nodes.some((node) => node.id === 'sales')).toBe(false);

    act(() => {
      result.current.undo();
    });
    expect(result.current.nodes.some((node) => node.id === 'sales')).toBe(true);
    for (const id of removedIds) {
      expect(result.current.nodes.some((node) => node.id === id)).toBe(true);
    }
  });

  test('undo/redo works for node comment edits and deletions', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.setSelectedNodeId('sales');
    });

    act(() => {
      expect(result.current.addNodeComment('初回コメント')).toBe(true);
    });

    const comment = result.current.selectedNodeComments.find((c) => c.body === '初回コメント');
    expect(comment).toBeDefined();
    const commentId = comment!.id;

    act(() => {
      expect(result.current.editNodeComment(commentId, '編集後のコメント')).toBe(true);
    });
    expect(result.current.selectedNodeComments.find((c) => c.id === commentId)?.body).toBe('編集後のコメント');

    act(() => {
      expect(result.current.undo()).toBe(true);
    });
    expect(result.current.selectedNodeComments.find((c) => c.id === commentId)?.body).toBe('初回コメント');

    act(() => {
      expect(result.current.redo()).toBe(true);
    });
    expect(result.current.selectedNodeComments.find((c) => c.id === commentId)?.body).toBe('編集後のコメント');

    act(() => {
      expect(result.current.deleteNodeComment(commentId)).toBe(true);
    });
    expect(result.current.selectedNodeComments.find((c) => c.id === commentId)).toBeUndefined();

    act(() => {
      expect(result.current.undo()).toBe(true);
    });
    expect(result.current.selectedNodeComments.find((c) => c.id === commentId)?.body).toBe('編集後のコメント');

    act(() => {
      expect(result.current.redo()).toBe(true);
    });
    expect(result.current.selectedNodeComments.find((c) => c.id === commentId)).toBeUndefined();
  });


  test('a new edit after an undo clears the redo future', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.editNode('sales', '一回目');
    });
    act(() => {
      result.current.undo();
    });
    expect(result.current.canRedo).toBe(true);

    act(() => {
      result.current.editNode('reports', '別の編集');
    });
    expect(result.current.canRedo).toBe(false);
    expect(result.current.nodes.find((node) => node.id === 'reports')?.label).toBe('別の編集');
  });

  // AC-DRAG-01: A complete pointer-drag (startMove + N intermediate moveNode calls + commitMove)
  // must produce exactly one undo-stack entry. A single undo must restore every node to its
  // pre-drag position and leave the stack empty (canUndo=false).
  test('AC-DRAG-01 a full drag produces exactly 1 undo entry and restores pre-drag positions', () => {
    const { result } = renderHook(() => useIdeaMap());

    // Capture pre-drag positions for all nodes.
    const preDragPositions = new Map(result.current.nodes.map((node) => [node.id, node.position]));
    expect(result.current.canUndo).toBe(false);

    // Simulate a drag: startMove → several intermediate moveNode calls → commitMove.
    act(() => {
      result.current.startMove('sales');
    });
    act(() => {
      result.current.moveNode('sales', { left: '40%', top: '20%' });
    });
    act(() => {
      result.current.moveNode('sales', { left: '45%', top: '22%' });
    });
    act(() => {
      result.current.moveNode('sales', { left: '50%', top: '25%' });
    });
    act(() => {
      result.current.commitMove('sales', { left: '50%', top: '25%' });
    });

    // After commitMove the final position is visible.
    expect(result.current.nodes.find((node) => node.id === 'sales')?.position).toEqual({ left: '50%', top: '25%' });

    // Exactly one history entry: canUndo is true but a single undo empties the stack.
    expect(result.current.canUndo).toBe(true);

    act(() => {
      result.current.undo();
    });

    expect(result.current.canUndo).toBe(false);
    // All nodes are back to their pre-drag positions.
    for (const node of result.current.nodes) {
      expect(node.position).toEqual(preDragPositions.get(node.id));
    }
  });

  // AC-DRAG-02: Selecting a different node (setSelectedNodeId / Tab-equivalent) must not create
  // a history entry because selection is intentionally excluded from the history effect deps.
  test('AC-DRAG-02 selection-only changes do not add a history entry', () => {
    const { result } = renderHook(() => useIdeaMap());

    expect(result.current.canUndo).toBe(false);

    // Switch the selected node (a pure selection-only change).
    act(() => {
      result.current.setSelectedNodeId('sales');
    });
    expect(result.current.canUndo).toBe(false);

    act(() => {
      result.current.setSelectedNodeId('faq');
    });
    expect(result.current.canUndo).toBe(false);
  });

  // AC-DRAG-03: A tap-drag (startMove + commitMove without any intermediate moveNode) must not
  // create a history entry because the position never changed from the pre-drag snapshot.
  test('AC-DRAG-03 a tap without movement produces no undo entry', () => {
    const { result } = renderHook(() => useIdeaMap());

    const preDragPosition = result.current.nodes.find((node) => node.id === 'sales')?.position;

    act(() => {
      result.current.startMove('sales');
    });
    act(() => {
      // commitMove with the same position (no movement).
      result.current.commitMove('sales', preDragPosition!);
    });

    expect(result.current.canUndo).toBe(false);
    expect(result.current.nodes.find((node) => node.id === 'sales')?.position).toEqual(preDragPosition);
  });
});
