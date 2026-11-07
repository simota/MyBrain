import { bench, describe } from 'vitest';
import { CanvasStorage, type CanvasIndexEntry } from '../src/lib/canvasStorage';
import { sameDraft } from '../src/lib/mapSaveQueue';
import type { LocalIdeaMapDraft } from '../src/lib/persistence';

// Every committed edit writes the active canvas record (draft + index entry) to localStorage and
// compares drafts before queueing a save, so both run once or more per edit.
const BENCH_OPTIONS = { time: 0, iterations: 1500, warmupTime: 100 };

function makeDraft(count: number): LocalIdeaMapDraft {
  return {
    version: 1,
    hasStarted: true,
    theme: 'bench',
    nodes: Array.from({ length: count }, (_, index) => ({
      id: index === 0 ? 'root' : `node-${index}`,
      label: `ノード ${index}`,
      description: '説明'.repeat(20),
      position: { left: `${index % 100}%`, top: `${Math.floor(index / 100)}%` },
      createdBy: 'user' as const,
      ...(index === 0 ? {} : { parentId: index === 1 ? 'root' : `node-${Math.floor((index - 1) / 4) || 1}` }),
      markdownContent: { body: `# 見出し\n\n本文 ${index}`, updatedAt: '2026-01-01T00:00:00.000Z' },
    })),
    connections: [],
    nodeComments: [],
    selectedNodeId: 'root',
    selectedPromptActionId: 'customer_profile',
  } as LocalIdeaMapDraft;
}

for (const count of [10, 200]) {
  const draft = makeDraft(count);
  const entry: CanvasIndexEntry = { id: 'bench', title: 'bench', nodeCount: count, createdAt: 1, updatedAt: 1, dirty: true };
  const storage = new CanvasStorage();
  describe(`canvas persistence (${count} nodes)`, () => {
    bench('CanvasStorage.write', () => {
      storage.write(entry, draft);
    }, BENCH_OPTIONS);
    bench('sameDraft (same draft object)', () => {
      sameDraft(draft, draft);
    }, BENCH_OPTIONS);
  });
}
