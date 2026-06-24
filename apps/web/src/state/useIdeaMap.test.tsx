import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { MAX_VISIBLE_GHOSTS } from '../data/constants';
import type { GhostSuggestion } from '../domain/types';
import type { AiClient } from '../lib/ai';
import { useIdeaMap } from './useIdeaMap';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });

  return { promise, resolve };
}

function ghost(index: number): GhostSuggestion {
  return {
    id: `ghost-extra-${index}`,
    label: `追加提案${index}`,
    type: 'risk',
    reason: `理由${index}`,
    initialMarkdown: `理由${index}`,
    position: { left: `${index}%`, top: `${index}%` },
    parentId: 'faq',
  };
}

describe('useIdeaMap', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test('defaults to the 深掘り thinking mode', () => {
    const { result } = renderHook(() => useIdeaMap());

    expect(result.current.mode).toBe('深掘り');
  });

  test('setMode switches the mode and auto-selects the mode default perspective', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.setMode('発散');
    });
    expect(result.current.mode).toBe('発散');
    expect(result.current.selectedPromptActionId).toBe('solution_generation');

    act(() => {
      result.current.setMode('評価');
    });
    expect(result.current.mode).toBe('評価');
    expect(result.current.selectedPromptActionId).toBe('competitor_scan');

    act(() => {
      result.current.setMode('検証');
    });
    expect(result.current.mode).toBe('検証');
    expect(result.current.selectedPromptActionId).toBe('mvp_slice');
  });

  test('lets the user override the perspective after a mode switch (not forced)', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.setMode('発散');
    });
    expect(result.current.selectedPromptActionId).toBe('solution_generation');

    act(() => {
      result.current.setSelectedPromptActionId('pricing_angle');
    });
    expect(result.current.selectedPromptActionId).toBe('pricing_angle');
    // The mode stays 発散 even though the perspective no longer matches its default.
    expect(result.current.mode).toBe('発散');
  });

  test('persists the selected mode and restores it in a new hook instance', () => {
    const first = renderHook(() => useIdeaMap());

    act(() => {
      first.result.current.startTheme('製造業向けAI');
    });
    act(() => {
      first.result.current.setMode('評価');
    });

    expect(localStorage.getItem('ideamap.local-draft.v1')).toContain('評価');

    const second = renderHook(() => useIdeaMap());
    expect(second.result.current.mode).toBe('評価');
  });

  test('editNode updates an arbitrary node label without requiring it to be selected', () => {
    const { result } = renderHook(() => useIdeaMap());

    // Default selection is `faq`; edit a different node by id.
    expect(result.current.selectedNodeId).not.toBe('sales');
    act(() => {
      expect(result.current.editNode('sales', '  営業支援AI  ')).toBe(true);
    });

    expect(result.current.nodes.find((node) => node.id === 'sales')?.label).toBe('営業支援AI');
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
      result.current.startTheme('AI BtoB SaaS');
    });
    act(() => {
      expect(result.current.editNodeDescription('root', '説明フィールド')).toBe(true);
    });
    act(() => {
      expect(result.current.updateNodeMarkdown('root', '### 仮説\nFAQ対応時間を半減できる\n\n- 顧客\n- 課題')).toBe(true);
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
    expect(result.current.markdownDraft).toContain('更新した本文');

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
      expect(result.current.startTheme('  教育現場の業務改善AI  ')).toBe(true);
    });

    expect(result.current.hasStarted).toBe(true);
    expect(result.current.theme).toBe('教育現場の業務改善AI');
    expect(result.current.selectedNode).toMatchObject({ id: 'root', label: '教育現場の業務改善AI' });
  });

  test('starts a blank map with only the theme root node', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.startTheme('教育現場の業務改善AI');
    });

    expect(result.current.nodes).toHaveLength(1);
    expect(result.current.nodes[0]).toMatchObject({ id: 'root', type: 'root', label: '教育現場の業務改善AI' });
    expect(result.current.selectedNode.id).toBe('root');
    expect(result.current.visibleGhosts).toHaveLength(0);
  });

  test('keeps the map closed when theme input is empty', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      expect(result.current.startTheme('   ')).toBe(false);
    });

    expect(result.current.hasStarted).toBe(false);
    expect(result.current.theme).toBe('AI BtoB SaaS');
    expect(result.current.selectedNode.id).toBe('faq');
  });

  test('adds, edits, and deletes a manual child node', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.setSelectedNodeId('sales');
    });
    act(() => {
      expect(result.current.editSelectedNode('営業AI支援')).toBe(true);
    });
    act(() => {
      expect(result.current.addChildNode('導入前チェック')).toBe(true);
    });

    expect(result.current.selectedNode).toMatchObject({
      id: 'user-node-1',
      label: '導入前チェック',
      parentId: 'sales',
      createdBy: 'user',
      state: 'edited',
    });

    act(() => {
      expect(result.current.deleteSelectedNode()).toBe(true);
    });

    expect(result.current.selectedNode).toMatchObject({ id: 'sales', label: '営業AI支援' });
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

  test('selectInDirection walks the tree (↓ child, → sibling, ↑ parent) and no-ops at edges', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.setSelectedNodeId('faq');
    });
    act(() => {
      result.current.selectInDirection('down');
    });
    expect(result.current.selectedNode.id).toBe('customer');

    act(() => {
      result.current.selectInDirection('right');
    });
    expect(result.current.selectedNode.id).toBe('problem');

    act(() => {
      result.current.selectInDirection('up');
    });
    expect(result.current.selectedNode.id).toBe('faq');

    // Root has no parent, so ↑ is a clean no-op rather than a surprising jump.
    act(() => {
      result.current.setSelectedNodeId('root');
    });
    act(() => {
      result.current.selectInDirection('up');
    });
    expect(result.current.selectedNode.id).toBe('root');
  });

  test('selectInDirection: ← moves to the previous sibling and the sibling edges are no-ops', () => {
    const { result } = renderHook(() => useIdeaMap());

    // customer / problem / solution are siblings (parentId 'faq') in that order.
    act(() => {
      result.current.setSelectedNodeId('problem');
    });
    act(() => {
      result.current.selectInDirection('left');
    });
    expect(result.current.selectedNode.id).toBe('customer');

    // 'customer' is the first sibling, so ← is a clean no-op.
    act(() => {
      result.current.selectInDirection('left');
    });
    expect(result.current.selectedNode.id).toBe('customer');

    // 'solution' is the last sibling, so → is a clean no-op.
    act(() => {
      result.current.setSelectedNodeId('solution');
    });
    act(() => {
      result.current.selectInDirection('right');
    });
    expect(result.current.selectedNode.id).toBe('solution');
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

  test('autosaves a started map and restores it in a new hook instance', () => {
    const first = renderHook(() => useIdeaMap());

    act(() => {
      first.result.current.startTheme('製造業向けAI');
    });
    act(() => {
      first.result.current.addChildNode('製造業営業AI');
    });

    expect(localStorage.getItem('ideamap.local-draft.v1')).toContain('製造業営業AI');

    const second = renderHook(() => useIdeaMap());

    expect(second.result.current.hasStarted).toBe(true);
    expect(second.result.current.theme).toBe('製造業向けAI');
    expect(second.result.current.selectedNode).toMatchObject({ id: 'user-node-1', label: '製造業営業AI' });
  });

  test('debounces remote autosave for DB-linked maps', async () => {
    vi.useFakeTimers();
    const saveMap = vi.fn().mockResolvedValue({ status: 'ok', remote: { projectId: 'project-db-1', mapId: 'map-db-1' } });
    const persistenceClient = {
      importLocalDraft: vi.fn(),
      saveMap,
      saveHypothesisSnapshot: vi.fn(),
      recordValidationLog: vi.fn(),
      listValidationLogs: vi.fn().mockResolvedValue({ status: 'ok', logs: [] }),
      listHypothesisSnapshots: vi.fn().mockResolvedValue({ status: 'ok', snapshots: [] }),
      exportMap: vi.fn(),
      listExports: vi.fn().mockResolvedValue({ status: 'ok', exports: [] }),
      deleteMap: vi.fn(),
      listDeletedMaps: vi.fn(),
      restoreMap: vi.fn(),
      purgeDeletedMaps: vi.fn(),
      restoreRemoteMaps: vi.fn(),
    };

    try {
      const { result, unmount } = renderHook(() =>
        useIdeaMap(undefined, {
          remoteProjectId: 'project-db-1',
          remoteMapId: 'map-db-1',
          persistenceClient,
        }),
      );

      act(() => {
        result.current.startTheme('製造業向けAI');
      });
      act(() => {
        result.current.addChildNode('製造業営業AI');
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
        projectId: 'project-db-1',
        draft: expect.objectContaining({ theme: '製造業向けAI' }),
      }));

      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  test('moves a known node and ignores unknown node movement', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.startTheme('AI BtoB SaaS');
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

  test('AC-012 autoLayout changes only node positions — not ghosts, connections, or selection', () => {
    const { result } = renderHook(() => useIdeaMap());
    const ghostsBefore = result.current.ghosts;
    const selectedBefore = result.current.selectedNode.id;
    const identityBefore = result.current.nodes.map((node) => `${node.id}:${node.label}:${node.type}`).join('|');

    act(() => {
      result.current.autoLayout();
    });

    expect(result.current.ghosts).toEqual(ghostsBefore);
    expect(result.current.connections).toEqual([]);
    expect(result.current.selectedNode.id).toBe(selectedBefore);
    expect(result.current.nodes.map((node) => `${node.id}:${node.label}:${node.type}`).join('|')).toBe(identityBefore);
  });

  test('AC-013 autoLayout cancels an in-flight AI request', () => {
    const aiClient: AiClient = {
      getGhostSuggestions: () => new Promise<never>(() => {}),
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));

    act(() => {
      void result.current.requestGhosts();
    });
    expect(result.current.aiRequestStatus).toBe('loading');

    act(() => {
      expect(result.current.autoLayout()).toBe(true);
    });
    expect(result.current.aiRequestStatus).toBe('idle');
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
      result.current.startTheme('AI BtoB SaaS');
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

    expect(result.current.connections).toHaveLength(1);
    expect(result.current.connections[0]).toMatchObject({ sourceNodeId: 'user-node-1', targetNodeId: 'user-node-2', kind: 'custom' });
    expect(localStorage.getItem('ideamap.local-draft.v1')).toContain('connection-user-node-1-user-node-2');

    act(() => {
      expect(result.current.removeConnection('connection-user-node-1-user-node-2')).toBe(true);
      expect(result.current.removeConnection('connection-user-node-1-user-node-2')).toBe(false);
    });

    expect(result.current.connections).toHaveLength(0);
  });

  test('builds a Markdown draft from the current hypothesis and map summary', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.startTheme('教育現場の業務改善AI');
    });

    expect(result.current.markdownDraft).toContain('# 教育現場の業務改善AI');
    expect(result.current.markdownDraft).toContain('## 仮説');
    expect(result.current.markdownDraft).toContain('## マップ概要');
    expect(result.current.markdownDraft).toContain('教育現場の業務改善AI');
    expect(result.current.markdownDraft).toContain('## 次の検証アクション');
  });

  test('includes markdown body in the Markdown draft', () => {
    const { result } = renderHook(() => useIdeaMap());

    act(() => {
      result.current.updateNodeMarkdown('faq', '### 根拠\n3社がFAQ工数を課題に挙げた\n\n| 項目 | 値 |\n| --- | --- |\n| 削減時間 | 30% |');
    });

    expect(result.current.markdownDraft).toContain('## 選択ノード本文');
    expect(result.current.markdownDraft).toContain('### 根拠');
    expect(result.current.markdownDraft).toContain('| 項目 | 値 |');
  });

  test('clamps visible ghosts to MAX_VISIBLE_GHOSTS', async () => {
    const requestedActions: Array<string | undefined> = [];
    const aiClient: AiClient = {
      async getGhostSuggestions(input) {
        requestedActions.push(input.action);
        return { status: 'ok', ghosts: Array.from({ length: MAX_VISIBLE_GHOSTS + 2 }, (_item, index) => ghost(index)) };
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));

    await act(async () => {
      await result.current.requestGhosts();
    });

    expect(result.current.visibleGhosts).toHaveLength(MAX_VISIBLE_GHOSTS);
    expect(result.current.aiRequestStatus).toBe('ready');
    expect(requestedActions).toEqual(['customer_profile']);
  });

  test('keeps AI ghosts out of confirmed nodes until acceptGhost is called', async () => {
    const aiGhost = ghost(1);
    const aiClient: AiClient = {
      async getGhostSuggestions() {
        return { status: 'ok', ghosts: [aiGhost] };
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));
    const initialNodeCount = result.current.nodes.length;

    await act(async () => {
      await result.current.requestGhosts();
    });

    expect(result.current.nodes).toHaveLength(initialNodeCount);
    expect(result.current.visibleGhosts[0]).toMatchObject({ id: aiGhost.id, label: aiGhost.label });

    act(() => {
      result.current.acceptGhost(aiGhost);
    });

    expect(result.current.nodes).toHaveLength(initialNodeCount + 1);
    expect(result.current.selectedNode).toMatchObject({ label: aiGhost.label, state: 'confirmed' });
  });

  test('accepts a ghost only once when the same suggestion is submitted twice', async () => {
    const aiGhost = ghost(2);
    const aiClient: AiClient = {
      async getGhostSuggestions() {
        return { status: 'ok', ghosts: [aiGhost] };
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));

    await act(async () => {
      await result.current.requestGhosts();
    });

    act(() => {
      result.current.acceptGhost(aiGhost);
      result.current.acceptGhost(aiGhost);
    });

    expect(result.current.nodes.filter((node) => node.label === aiGhost.label)).toHaveLength(1);
    expect(result.current.visibleGhosts).toHaveLength(0);
  });

  test('ignores ghost acceptance after the selected node context changes', () => {
    const { result } = renderHook(() => useIdeaMap());
    const staleGhost = result.current.visibleGhosts[0];
    const initialNodeCount = result.current.nodes.length;

    if (!staleGhost) throw new Error('expected an initial visible ghost');

    act(() => {
      result.current.setSelectedNodeId('sales');
    });
    act(() => {
      result.current.acceptGhost(staleGhost);
    });

    expect(result.current.selectedNode.id).toBe('sales');
    expect(result.current.nodes).toHaveLength(initialNodeCount);
    expect(result.current.nodes.some((node) => node.id === staleGhost.id.replace('ghost-', 'accepted-'))).toBe(false);
  });

  test('ignores ghost dismissal after the selected node context changes', () => {
    const { result } = renderHook(() => useIdeaMap());
    const staleGhost = result.current.visibleGhosts[0];

    if (!staleGhost) throw new Error('expected an initial visible ghost');

    act(() => {
      result.current.setSelectedNodeId('sales');
    });
    act(() => {
      result.current.dismissGhost(staleGhost.id);
    });
    act(() => {
      result.current.setSelectedNodeId('faq');
    });

    expect(result.current.visibleGhosts.some((item) => item.id === staleGhost.id)).toBe(true);
  });

  test('ignores ghost alternative requests after the selected node context changes', () => {
    const { result } = renderHook(() => useIdeaMap());
    const staleGhost = result.current.visibleGhosts[0];

    if (!staleGhost) throw new Error('expected an initial visible ghost');

    act(() => {
      result.current.setSelectedNodeId('sales');
    });
    act(() => {
      result.current.requestAlternative(staleGhost);
    });
    act(() => {
      result.current.setSelectedNodeId('faq');
    });

    expect(result.current.visibleGhosts.find((item) => item.id === staleGhost.id)).toMatchObject({
      label: staleGhost.label,
      reason: staleGhost.reason,
    });
  });

  test('ignores unknown node selection without resetting local AI request state', async () => {
    const aiClient: AiClient = {
      async getGhostSuggestions() {
        return { status: 'ok', ghosts: [ghost(40)] };
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));

    await act(async () => {
      await result.current.requestGhosts();
    });

    const selectedNodeId = result.current.selectedNodeId;
    const visibleGhostIds = result.current.visibleGhosts.map((item) => item.id);

    act(() => {
      result.current.setSelectedNodeId('missing-node');
    });

    expect(result.current.selectedNodeId).toBe(selectedNodeId);
    expect(result.current.selectedNode.id).toBe(selectedNodeId);
    expect(result.current.visibleGhosts.map((item) => item.id)).toEqual(visibleGhostIds);
    expect(result.current.aiRequestStatus).toBe('ready');
  });

  test('does not mutate confirmed nodes when AI suggestions are empty', async () => {
    const aiClient: AiClient = {
      async getGhostSuggestions() {
        return { status: 'ok', ghosts: [] };
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));
    const initialNodeCount = result.current.nodes.length;

    await act(async () => {
      await result.current.requestGhosts();
    });

    expect(result.current.nodes).toHaveLength(initialNodeCount);
    expect(result.current.aiRequestStatus).toBe('empty');
  });

  test('treats duplicate AI suggestions as empty without replacing current ghosts', async () => {
    const aiClient: AiClient = {
      async getGhostSuggestions() {
        return { status: 'ok', ghosts: [{ ...ghost(3), label: '競合を考える', type: 'competitor' }] };
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));
    const initialVisibleGhostIds = result.current.visibleGhosts.map((item) => item.id);

    await act(async () => {
      await result.current.requestGhosts();
    });

    expect(result.current.visibleGhosts.map((item) => item.id)).toEqual(initialVisibleGhostIds);
    expect(result.current.aiRequestStatus).toBe('empty');
  });

  test('filters already confirmed AI suggestions while keeping fresh suggestions', async () => {
    const duplicateSuggestion = { ...ghost(4), label: '競合を考える', type: 'competitor' } satisfies GhostSuggestion;
    const freshGhost = ghost(5);
    const aiClient: AiClient = {
      async getGhostSuggestions() {
        return { status: 'ok', ghosts: [duplicateSuggestion, freshGhost] };
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));
    const visibleGhost = result.current.visibleGhosts.find((item) => item.label === duplicateSuggestion.label);

    if (!visibleGhost) throw new Error('expected a duplicate initial visible ghost');

    act(() => {
      result.current.acceptGhost(visibleGhost);
    });
    act(() => {
      result.current.setSelectedNodeId('faq');
    });
    await act(async () => {
      await result.current.requestGhosts();
    });

    expect(result.current.visibleGhosts).toHaveLength(1);
    expect(result.current.visibleGhosts[0]).toMatchObject({ id: freshGhost.id, label: freshGhost.label });
    expect(result.current.nodes.filter((node) => node.label === duplicateSuggestion.label)).toHaveLength(1);
    expect(result.current.aiRequestStatus).toBe('ready');
  });

  test('marks AI suggestions unavailable without mutating confirmed nodes', async () => {
    const aiClient: AiClient = {
      async getGhostSuggestions() {
        return { status: 'unavailable' };
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));
    const initialNodeCount = result.current.nodes.length;
    const initialVisibleGhostIds = result.current.visibleGhosts.map((item) => item.id);

    await act(async () => {
      await result.current.requestGhosts();
    });

    expect(result.current.nodes).toHaveLength(initialNodeCount);
    expect(result.current.visibleGhosts.map((item) => item.id)).toEqual(initialVisibleGhostIds);
    expect(result.current.aiRequestStatus).toBe('unavailable');
  });

  test('replaces ghosts only for the selected node', async () => {
    const aiGhost = ghost(7);
    const aiClient: AiClient = {
      async getGhostSuggestions() {
        return { status: 'ok', ghosts: [aiGhost] };
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));

    act(() => {
      result.current.setSelectedNodeId('sales');
    });
    await act(async () => {
      await result.current.requestGhosts();
    });

    expect(result.current.visibleGhosts).toHaveLength(1);
    expect(result.current.visibleGhosts[0]).toMatchObject({ id: aiGhost.id, parentId: 'sales' });
    expect(result.current.ghosts.some((item) => item.parentId === 'faq')).toBe(true);
  });

  test('uses the selected prompt action for AI requests', async () => {
    const requestedActions: Array<string | undefined> = [];
    const aiClient: AiClient = {
      async getGhostSuggestions(input) {
        requestedActions.push(input.action);
        return { status: 'ok', ghosts: [ghost(8)] };
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));

    act(() => {
      result.current.setSelectedPromptActionId('pricing_angle');
    });
    await act(async () => {
      await result.current.requestGhosts();
    });

    expect(result.current.selectedPromptAction.command).toBe('高単価BtoBに寄せて');
    expect(requestedActions).toEqual(['pricing_angle']);
  });

  test('ignores duplicate in-flight AI requests for the same selected node and action', async () => {
    const requests: Array<{
      resolve: (value: Awaited<ReturnType<AiClient['getGhostSuggestions']>>) => void;
    }> = [];
    const aiClient: AiClient = {
      getGhostSuggestions() {
        const pending = deferred<Awaited<ReturnType<AiClient['getGhostSuggestions']>>>();
        requests.push({ resolve: pending.resolve });
        return pending.promise;
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));

    let firstRequest: Promise<void> | undefined;
    await act(async () => {
      firstRequest = result.current.requestGhosts();
    });
    await act(async () => {
      await result.current.requestGhosts();
    });

    expect(requests).toHaveLength(1);

    await act(async () => {
      requests[0]?.resolve({ status: 'ok', ghosts: [ghost(19)] });
      await firstRequest;
    });

    expect(result.current.visibleGhosts).toHaveLength(1);
    expect(result.current.visibleGhosts[0]).toMatchObject({ id: 'ghost-extra-19', label: '追加提案19' });
    expect(result.current.aiRequestStatus).toBe('ready');
  });

  test('ignores stale AI suggestions when an older request resolves after a newer one', async () => {
    const requests: Array<{
      action: string | undefined;
      resolve: (value: Awaited<ReturnType<AiClient['getGhostSuggestions']>>) => void;
    }> = [];
    const aiClient: AiClient = {
      getGhostSuggestions(input) {
        const pending = deferred<Awaited<ReturnType<AiClient['getGhostSuggestions']>>>();
        requests.push({ action: input.action, resolve: pending.resolve });
        return pending.promise;
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));

    let firstRequest: Promise<void> | undefined;
    await act(async () => {
      firstRequest = result.current.requestGhosts();
    });
    act(() => {
      result.current.setSelectedPromptActionId('pricing_angle');
    });

    let secondRequest: Promise<void> | undefined;
    await act(async () => {
      secondRequest = result.current.requestGhosts();
    });

    await act(async () => {
      requests[1]?.resolve({ status: 'ok', ghosts: [ghost(20)] });
      await secondRequest;
    });
    await act(async () => {
      requests[0]?.resolve({ status: 'ok', ghosts: [ghost(10)] });
      await firstRequest;
    });

    expect(requests.map((request) => request.action)).toEqual(['customer_profile', 'pricing_angle']);
    expect(result.current.visibleGhosts).toHaveLength(1);
    expect(result.current.visibleGhosts[0]).toMatchObject({ id: 'ghost-extra-20', label: '追加提案20' });
    expect(result.current.aiRequestStatus).toBe('ready');
  });

  test('ignores in-flight AI suggestions after the selected node changes', async () => {
    const requests: Array<{
      resolve: (value: Awaited<ReturnType<AiClient['getGhostSuggestions']>>) => void;
    }> = [];
    const aiClient: AiClient = {
      getGhostSuggestions() {
        const pending = deferred<Awaited<ReturnType<AiClient['getGhostSuggestions']>>>();
        requests.push({ resolve: pending.resolve });
        return pending.promise;
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));

    let request: Promise<void> | undefined;
    await act(async () => {
      request = result.current.requestGhosts();
    });
    act(() => {
      result.current.setSelectedNodeId('sales');
    });

    await act(async () => {
      requests[0]?.resolve({ status: 'ok', ghosts: [ghost(30)] });
      await request;
    });

    expect(result.current.selectedNode.id).toBe('sales');
    expect(result.current.ghosts.some((item) => item.id === 'ghost-extra-30')).toBe(false);
    expect(result.current.aiRequestStatus).toBe('idle');
  });

  test('ignores in-flight AI suggestions after the prompt action changes', async () => {
    const requests: Array<{
      resolve: (value: Awaited<ReturnType<AiClient['getGhostSuggestions']>>) => void;
    }> = [];
    const aiClient: AiClient = {
      getGhostSuggestions() {
        const pending = deferred<Awaited<ReturnType<AiClient['getGhostSuggestions']>>>();
        requests.push({ resolve: pending.resolve });
        return pending.promise;
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));

    let request: Promise<void> | undefined;
    await act(async () => {
      request = result.current.requestGhosts();
    });
    act(() => {
      result.current.setSelectedPromptActionId('pricing_angle');
    });

    await act(async () => {
      requests[0]?.resolve({ status: 'ok', ghosts: [ghost(31)] });
      await request;
    });

    expect(result.current.selectedPromptActionId).toBe('pricing_angle');
    expect(result.current.ghosts.some((item) => item.id === 'ghost-extra-31')).toBe(false);
    expect(result.current.aiRequestStatus).toBe('idle');
  });

  test('ignores in-flight AI suggestions after accepting a ghost changes the selected node', async () => {
    const requests: Array<{
      resolve: (value: Awaited<ReturnType<AiClient['getGhostSuggestions']>>) => void;
    }> = [];
    const aiClient: AiClient = {
      getGhostSuggestions() {
        const pending = deferred<Awaited<ReturnType<AiClient['getGhostSuggestions']>>>();
        requests.push({ resolve: pending.resolve });
        return pending.promise;
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));
    const visibleGhost = result.current.visibleGhosts[0];

    if (!visibleGhost) throw new Error('expected an initial visible ghost');

    let request: Promise<void> | undefined;
    await act(async () => {
      request = result.current.requestGhosts();
    });
    act(() => {
      result.current.acceptGhost(visibleGhost);
    });

    await act(async () => {
      requests[0]?.resolve({ status: 'ok', ghosts: [ghost(32)] });
      await request;
    });

    expect(result.current.selectedNode.id).toBe(visibleGhost.id.replace('ghost-', 'accepted-'));
    expect(result.current.ghosts.some((item) => item.id === 'ghost-extra-32')).toBe(false);
    expect(result.current.aiRequestStatus).toBe('idle');
  });

  test('ignores in-flight AI suggestions after dismissing a visible ghost', async () => {
    const requests: Array<{
      resolve: (value: Awaited<ReturnType<AiClient['getGhostSuggestions']>>) => void;
    }> = [];
    const aiClient: AiClient = {
      getGhostSuggestions() {
        const pending = deferred<Awaited<ReturnType<AiClient['getGhostSuggestions']>>>();
        requests.push({ resolve: pending.resolve });
        return pending.promise;
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));
    const visibleGhost = result.current.visibleGhosts[0];

    if (!visibleGhost) throw new Error('expected an initial visible ghost');

    let request: Promise<void> | undefined;
    await act(async () => {
      request = result.current.requestGhosts();
    });
    act(() => {
      result.current.dismissGhost(visibleGhost.id);
    });

    await act(async () => {
      requests[0]?.resolve({ status: 'ok', ghosts: [ghost(33)] });
      await request;
    });

    expect(result.current.visibleGhosts.some((item) => item.id === visibleGhost.id)).toBe(false);
    expect(result.current.ghosts.some((item) => item.id === 'ghost-extra-33')).toBe(false);
    expect(result.current.aiRequestStatus).toBe('idle');
  });

  test('ignores in-flight AI suggestions after requesting a local alternative', async () => {
    const requests: Array<{
      resolve: (value: Awaited<ReturnType<AiClient['getGhostSuggestions']>>) => void;
    }> = [];
    const aiClient: AiClient = {
      getGhostSuggestions() {
        const pending = deferred<Awaited<ReturnType<AiClient['getGhostSuggestions']>>>();
        requests.push({ resolve: pending.resolve });
        return pending.promise;
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));
    const visibleGhost = result.current.visibleGhosts[0];

    if (!visibleGhost) throw new Error('expected an initial visible ghost');

    let request: Promise<void> | undefined;
    await act(async () => {
      request = result.current.requestGhosts();
    });
    act(() => {
      result.current.requestAlternative(visibleGhost);
    });

    await act(async () => {
      requests[0]?.resolve({ status: 'ok', ghosts: [ghost(34)] });
      await request;
    });

    expect(result.current.visibleGhosts.find((item) => item.id === visibleGhost.id)).toMatchObject({
      label: `${visibleGhost.label}の別案`,
    });
    expect(result.current.ghosts.some((item) => item.id === 'ghost-extra-34')).toBe(false);
    expect(result.current.aiRequestStatus).toBe('idle');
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
      result.current.editNode('sales', '営業AI支援');
    });
    expect(result.current.nodes.find((node) => node.id === 'sales')?.label).toBe('営業AI支援');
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
    expect(result.current.nodes.find((node) => node.id === 'sales')?.label).toBe('営業AI支援');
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
