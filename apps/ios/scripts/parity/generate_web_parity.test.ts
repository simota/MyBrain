// Generates apps/ios/MyBrainKit/Tests/MyBrainKitTests/Fixtures/web_parity.json from the web
// app's TypeScript implementation, so the Swift ports (auto-layout, child slot, markers, depth,
// Markdown export, draft validation, server-document mapping) are asserted against the real
// reference output instead of hand-written expectations.
//
//   npx vitest run --config apps/ios/scripts/parity/vitest.config.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { childSlotPosition, computeAutoLayoutTs } from '../../../web/src/domain/autoLayout';
import { computeNodeDepths } from '../../../web/src/domain/depth';
import { isLocalIdeaMapDraft } from '../../../web/src/domain/draftValidation';
import { buildExportMarkdown } from '../../../web/src/domain/exportContent';
import { deriveNodeDisplayMarker } from '../../../web/src/domain/nodeContent';
import { markdownPlainText } from '../../../web/src/domain/markdownContent';
import { initialNodes } from '../../../web/src/data/seed';
import { HttpPersistenceClient, type LocalIdeaMapDraft } from '../../../web/src/lib/persistence';
import type { IdeaNode } from '../../../web/src/domain/types';

const fixtures = resolve(__dirname, '../../MyBrainKit/Tests/MyBrainKitTests/Fixtures');

function draftOf(theme: string, nodes: IdeaNode[], selectedNodeId: string, extra: Partial<LocalIdeaMapDraft> = {}): LocalIdeaMapDraft {
  return { version: 1, hasStarted: true, theme, nodes, connections: [], nodeComments: [], selectedNodeId, selectedPromptActionId: 'customer_profile', ...extra };
}

const treeNodes: IdeaNode[] = [
  { id: 'root', label: '中心', type: 'root', position: { left: '44%', top: '40%' }, createdBy: 'ai' },
  ...Array.from({ length: 5 }, (_, index): IdeaNode => ({
    id: `b${index}`, label: `枝${index}`, position: { left: `${10 * index}%`, top: '5%' }, parentId: 'root', createdBy: 'user',
    ...(index % 2 === 0 ? { subitems: ['a', 'b', 'c'].slice(0, index / 2 + 1) } : {}),
    ...(index === 3 ? { markdownContent: { body: '# 見出し\n- 長い本文の行がここに入ります。折り返しを伴う長さの日本語テキストです。\n- [ ] 検証する', updatedAt: '2026-01-01T00:00:00.000Z' } } : {}),
  })),
  { id: 'c1', label: '孫1', position: { left: '0%', top: '0%' }, parentId: 'b1', createdBy: 'user' },
  { id: 'c2', label: '孫2', position: { left: '0%', top: '0%' }, parentId: 'b1', createdBy: 'user' },
  { id: 'c3', label: '曾孫', position: { left: '0%', top: '0%' }, parentId: 'c2', createdBy: 'user', type: 'risk' },
  { id: 'loose', label: '独立', position: { right: '5%', bottom: '5%' }, createdBy: 'user' },
];
const cycleNodes: IdeaNode[] = [
  { id: 'x', label: 'X', position: { left: '1%', top: '1%' }, parentId: 'y', createdBy: 'user' },
  { id: 'y', label: 'Y', position: { left: '2%', top: '2%' }, parentId: 'x', createdBy: 'user' },
  { id: 'z', label: 'Z', position: { left: '3%', top: '3%' }, parentId: 'missing', createdBy: 'user' },
];

const cases = {
  seed: draftOf('BtoB SaaS', initialNodes, 'faq'),
  tree: draftOf('中心', treeNodes, 'b3', {
    connections: [{ id: 'connection-1', sourceNodeId: 'b0', targetNodeId: 'c3', kind: 'custom' }, { id: 'connection-2', sourceNodeId: 'b0', targetNodeId: 'c3', kind: 'custom' }],
  }),
  cycle: draftOf('循環', cycleNodes, 'x'),
};

const invalidDrafts: Record<string, unknown> = {
  unknownKey: { ...cases.seed, extra: true },
  emptyTheme: { ...cases.seed, theme: '   ' },
  longLabel: { ...cases.seed, nodes: [{ ...initialNodes[0], label: 'あ'.repeat(121) }] },
  label120: { ...cases.seed, nodes: [{ ...initialNodes[0], label: '😀'.repeat(120) }], selectedNodeId: 'root' },
  badCoordinate: { ...cases.seed, nodes: [{ ...initialNodes[0], position: { left: 'calc(1px)' } }], selectedNodeId: 'root' },
  cycle: cases.cycle,
  missingSelected: { ...cases.seed, selectedNodeId: 'nope' },
  elevenSubitems: { ...cases.seed, nodes: [{ ...initialNodes[0], subitems: Array.from({ length: 11 }, (_, i) => `s${i}`) }], selectedNodeId: 'root' },
  badPromptAction: { ...cases.seed, selectedPromptActionId: 'nope' },
  connectionKind: { ...cases.tree, connections: [{ id: 'e', sourceNodeId: 'b0', targetNodeId: 'c3', kind: 'tree' }] },
  badCommentDate: { ...cases.tree, nodeComments: [{ id: 'k', nodeId: 'b0', body: 'x', commenterLabel: 'me', createdAtLabel: 'now', createdAt: 'yesterday', scope: 'local_note' }] },
};

test('generate web parity fixtures', async () => {
  const output: Record<string, unknown> = {};
  for (const [name, draft] of Object.entries(cases)) {
    const nodes = draft.nodes;
    output[name] = {
      draft,
      layout: Object.fromEntries(computeAutoLayoutTs(nodes)),
      layoutCompact: Object.fromEntries(computeAutoLayoutTs(nodes, { showDetails: false })),
      childSlots: Object.fromEntries(nodes.map((node) => [node.id, childSlotPosition(nodes, node)])),
      markers: Object.fromEntries(nodes.map((node) => [node.id, deriveNodeDisplayMarker(node)])),
      depths: Object.fromEntries(computeNodeDepths(nodes)),
      markdown: buildExportMarkdown(draft),
      valid: isLocalIdeaMapDraft(draft),
    };
  }
  output.invalid = Object.fromEntries(Object.entries(invalidDrafts).map(([name, draft]) => [name, { draft, valid: isLocalIdeaMapDraft(draft) }]));
  output.plainText = ['# 見出し\n> 引用\n- [x] 完了\n1. 番号\n![画像](a.png) と [リンク](https://x)\n`code` **bold** ~~s~~', '\n\n  \n'].map((body) => ({ body, lines: markdownPlainText(body) }));

  const serverDocument = JSON.parse(readFileSync(resolve(fixtures, 'server_document.json'), 'utf8'));
  globalThis.fetch = (async () => new Response(JSON.stringify(serverDocument), { status: 200 })) as typeof fetch;
  const loaded = await new HttpPersistenceClient('http://localhost:8787', () => 'local|default', () => 'token').getMap({ mapId: serverDocument.map.id });
  expect(loaded.status).toBe('ok');
  output.serverDocumentMapping = loaded;

  writeFileSync(resolve(fixtures, 'web_parity.json'), `${JSON.stringify(output, null, 2)}\n`);
});
