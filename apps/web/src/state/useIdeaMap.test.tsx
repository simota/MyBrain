import { act, renderHook } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { MAX_VISIBLE_GHOSTS } from '../data/constants';
import type { GhostSuggestion } from '../domain/types';
import type { AiClient } from '../lib/ai';
import { useIdeaMap } from './useIdeaMap';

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
    const aiClient: AiClient = {
      async getGhostSuggestions() {
        return Array.from({ length: MAX_VISIBLE_GHOSTS + 2 }, (_item, index) => ghost(index));
      },
    };
    const { result } = renderHook(() => useIdeaMap(aiClient));

    await act(async () => {
      await result.current.requestGhosts();
    });

    expect(result.current.visibleGhosts).toHaveLength(MAX_VISIBLE_GHOSTS);
    expect(result.current.aiRequestStatus).toBe('ready');
  });

  test('keeps AI ghosts out of confirmed nodes until acceptGhost is called', async () => {
    const aiGhost = ghost(1);
    const aiClient: AiClient = {
      async getGhostSuggestions() {
        return [aiGhost];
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

  test('does not mutate confirmed nodes when AI suggestions are empty', async () => {
    const aiClient: AiClient = {
      async getGhostSuggestions() {
        return [];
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

  test('replaces ghosts only for the selected node', async () => {
    const aiGhost = ghost(7);
    const aiClient: AiClient = {
      async getGhostSuggestions() {
        return [aiGhost];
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
});
