import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { makeRootNode } from '../data/seed';
import type { LocalIdeaMapDraft } from '../domain/types';
import { CanvasStorage, type CanvasIndexEntry } from './canvasStorage';

const draft = (theme: string, body = ''): LocalIdeaMapDraft => ({
  version: 1, hasStarted: true, theme,
  nodes: [makeRootNode(theme), { ...makeRootNode('子'), id: 'child', type: 'idea', parentId: 'root', markdownContent: { body, updatedAt: '2026-01-01T00:00:00Z' } }],
  connections: [], nodeComments: [], selectedNodeId: 'root', selectedPromptActionId: 'customer_profile',
});
const entry = (id: string, rest: Partial<CanvasIndexEntry> = {}): CanvasIndexEntry => ({ id, title: id, nodeCount: 2, createdAt: 1, updatedAt: 1, dirty: true, ...rest });
const used = () => Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!)
  .reduce((sum, key) => sum + key.length + localStorage.getItem(key)!.length, 0);

/** Gives the test's storage a fixed size, as browsers do. */
function limitStorage(chars: number) {
  const setItem = localStorage.setItem.bind(localStorage);
  vi.spyOn(localStorage, 'setItem').mockImplementation((key: string, value: string) => {
    const replaced = localStorage.getItem(key);
    if (used() - (replaced === null ? 0 : key.length + replaced.length) + key.length + value.length > chars) throw new DOMException('full', 'QuotaExceededError');
    setItem(key, value);
  });
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('CanvasStorage', () => {
  test('restores a save in flight exactly, whether or not the map has moved on since', () => {
    const sent = draft('送信中', 'x'.repeat(500));
    const edited = { ...sent, nodes: sent.nodes.map((node) => node.id === 'child' ? { ...node, label: '編集後' } : node) };
    const imported = draft('初回');
    for (const current of [sent, edited]) {
      localStorage.clear();
      new CanvasStorage().write(entry('a', { saveAttempt: { draft: sent, revision: 3, requestId: 'r' }, importDraft: imported }), current);
      const restored = new CanvasStorage().read();
      expect(restored.drafts.get('a')).toEqual(current);
      expect(restored.entries[0].saveAttempt).toEqual({ draft: sent, revision: 3, requestId: 'r' });
      expect(restored.entries[0].importDraft).toEqual(imported);
    }
  });

  test('stores the notes of a map once more, not twice, while it is being saved', () => {
    const body = 'x'.repeat(10_000);
    const storage = new CanvasStorage();
    const value = draft('a', body);
    storage.write(entry('a', { saveAttempt: { draft: value, requestId: 'r' } }), value);
    storage.mirrorIndex([entry('a', { saveAttempt: { draft: value, requestId: 'r' } })]);
    expect(used()).toBeLessThan(2 * body.length + 3000); // The record and its v1 mirror.
  });

  test('gives up redundant mirrors before it gives up an edit', () => {
    const body = 'x'.repeat(10_000);
    const storage = new CanvasStorage();
    storage.write(entry('other'), draft('other', body));
    storage.write(entry('a'), draft('a', body));
    limitStorage(used() + 2000); // No room for a second record of `a`.
    for (const theme of ['一', '二']) expect(storage.write(entry('a'), draft(theme, body))).toBe(true);
    expect(storage.error).toBeNull();
    expect(localStorage.getItem('ideamap.canvas.a.v1')).toBeNull();
    const restored = new CanvasStorage().read();
    expect(restored.drafts.get('a')?.theme).toBe('二');
    expect(restored.drafts.get('other')?.nodes[1].markdownContent?.body).toBe(body);
    expect(restored.recoveries).toEqual([]);
  });

  test('keeps a mirror that differs from the record, and still reports a full storage', () => {
    const storage = new CanvasStorage();
    storage.write(entry('a'), draft('a', 'x'.repeat(5000)));
    localStorage.setItem('ideamap.canvas.a.v1', '"different"');
    limitStorage(used() + 1000);
    expect(storage.write(entry('a'), draft('b', 'x'.repeat(5000)))).toBe(false);
    expect(storage.error).toContain('保存に失敗');
    expect(localStorage.getItem('ideamap.canvas.a.v1')).toBe('"different"');
    expect(new CanvasStorage().read().drafts.get('a')?.theme).toBe('a');
  });
});
