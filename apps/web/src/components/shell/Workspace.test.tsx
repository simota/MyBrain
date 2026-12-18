import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Workspace } from './Workspace';
import { makeRootNode } from '../../data/seed';
import { makeNode } from '../../domain/nodeFactory';
import type { LocalIdeaMapDraft, MapChangeEvent } from '../../lib/persistence';

const root = makeRootNode('テーマ');
const nodeA = makeNode('a', '枝A', 'idea', { left: '30%', top: '40%' }, { parentId: 'root', createdBy: 'ai' });
const nodeB = makeNode('b', '枝B', 'idea', { left: '70%', top: '40%' }, { parentId: 'root', createdBy: 'ai' });
const added = makeNode('m1', 'MCPの枝', 'idea', { left: '30%', top: '70%' }, { parentId: 'a', createdBy: 'ai' });

const draft = (nodes = [root, nodeA, nodeB]): LocalIdeaMapDraft => ({
  version: 1, hasStarted: true, theme: 'テーマ', nodes, connections: [], nodeComments: [],
  selectedNodeId: 'root', selectedPromptActionId: 'customer_profile',
});
const mcpEvent: MapChangeEvent = { type: 'maps_changed', id: 7, reason: 'mcp:add_nodes_from_ai_session', map_id: 'remote-1', revision: 2 };
const canvas = () => within(screen.getByLabelText('思考キャンバス領域'));

function renderWorkspace(extra: Partial<Parameters<typeof Workspace>[0]> = {}) {
  const onDraftPersist = vi.fn();
  const props = {
    canvasId: 'canvas-1', remoteMapId: 'remote-1', remoteRevision: 1, onDraftPersist, onSync: vi.fn(), saveStatus: 'synced' as const,
    onBackToHome: vi.fn(), theme: 'default' as const, onChangeTheme: vi.fn(), onImportExport: vi.fn(), ...extra,
  };
  const view = render(<Workspace {...props} initialDraft={draft()} draftVersion={0} mcpMapChange={null} />);
  const receive = (next: LocalIdeaMapDraft, version: number, event: MapChangeEvent | null, fromMcp = event !== null) =>
    view.rerender(<Workspace {...props} initialDraft={next} draftVersion={version} draftFromMcp={fromMcp} mcpMapChange={event} />);
  return { onDraftPersist, receive };
}

describe('Workspace receiving a newer version of the open map', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"maps":[]}', { headers: { 'Content-Type': 'application/json' } })));
  });
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  test('keeps a title being typed and applies it on top of the newer version', async () => {
    const user = userEvent.setup();
    const { onDraftPersist, receive } = renderWorkspace();
    await user.dblClick(canvas().getByRole('button', { name: /枝A/ }));
    const input = screen.getByLabelText('ノードのラベルを編集');
    fireEvent.change(input, { target: { value: '枝A 書きかけ' } });

    receive(draft([root, nodeA, nodeB, added]), 1, mcpEvent);

    expect(screen.getByLabelText('ノードのラベルを編集')).toBe(input);
    expect(input).toHaveValue('枝A 書きかけ');
    expect(input).toHaveFocus();
    expect(canvas().getByRole('button', { name: /MCPの枝/ })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter' });
    const saved: LocalIdeaMapDraft = onDraftPersist.mock.calls.at(-1)![0];
    expect(saved.nodes.map((node) => [node.id, node.label])).toEqual([
      ['root', 'テーマ'], ['a', '枝A 書きかけ'], ['b', '枝B'], ['m1', 'MCPの枝'],
    ]);
  });

  test('marks only the nodes an MCP write changed', () => {
    const { receive } = renderWorkspace();
    receive(draft(), 0, mcpEvent);
    receive(draft([root, { ...nodeA, description: 'MCPが足した説明' }, nodeB, added]), 1, mcpEvent);

    const marked = [...document.querySelectorAll('.map-node.mcp-highlight')].map((card) => card.textContent);
    expect(marked).toHaveLength(2);
    expect(marked.some((text) => text?.includes('枝A'))).toBe(true);
    expect(marked.some((text) => text?.includes('MCPの枝'))).toBe(true);
  });

  test('marks nothing when a version from elsewhere lands shortly after an MCP event', () => {
    const { receive } = renderWorkspace();
    receive(draft(), 0, mcpEvent);
    // e.g. the server version chosen to resolve a conflict, or another tab's edit
    receive(draft([root, { ...nodeA, label: '別タブで直した枝A' }, nodeB]), 1, mcpEvent, false);

    expect(document.querySelectorAll('.map-node.mcp-highlight')).toHaveLength(0);
  });
});

describe('Workspace save refusals', () => {
  afterEach(cleanup);

  test('offers both versions once the server version of a conflict is in', async () => {
    const user = userEvent.setup();
    const onResolveConflict = vi.fn();
    renderWorkspace({ saveStatus: 'conflict', conflictReady: true, onResolveConflict });
    const alert = screen.getByText(/別の更新と競合しました/).closest('[role="alert"]') as HTMLElement;
    await user.click(within(alert).getByRole('button', { name: 'サーバーの版を読み込む' }));
    await user.click(within(alert).getByRole('button', { name: 'この端末の版で上書き' }));
    expect(onResolveConflict.mock.calls).toEqual([['server'], ['local']]);
  });

  test('says a map deleted elsewhere is no longer sent and offers to keep or drop the copy', async () => {
    const user = userEvent.setup();
    const onResolveDeletedMap = vi.fn();
    renderWorkspace({ saveStatus: 'not_found', onResolveDeletedMap });
    const alert = screen.getByText(/別の画面か端末で削除されました/).closest('[role="alert"]') as HTMLElement;
    await user.click(within(alert).getByRole('button', { name: '別のマップとして保存' }));
    await user.click(within(alert).getByRole('button', { name: 'この端末の編集を破棄' }));
    expect(onResolveDeletedMap.mock.calls).toEqual([['save_as_new'], ['discard']]);
  });
});
