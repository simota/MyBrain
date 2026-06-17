import { act, renderHook } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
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
    position: { left: `${index}%`, top: `${index}%` },
    parentId: 'faq',
  };
}

describe('useIdeaMap', () => {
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
});
