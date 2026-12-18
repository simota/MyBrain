import { describe, expect, test } from 'vitest';
import schema from '../../../../contracts/tree_import_format.schema.json';
import { isLocalIdeaMapDraft, nodeTypes, tones } from './draftValidation';
import { isTreeImport, parseTreeImport } from './treeImport';
import { buildTree, outlineOrder } from './treeStructure';

const importedAt = '2026-12-16T00:00:00.000Z';
const parse = (root: unknown, extra: object = {}) => parseTreeImport({ schemaVersion: 'ideamap.tree.v1', root, ...extra }, importedAt);
const withChild = (child: unknown) => parse({ label: 'テーマ', children: [child] });
function draftOf(result: ReturnType<typeof parseTreeImport>) {
  if (result.status !== 'ok') throw new Error(result.reason);
  return result.draft;
}

// A minimal tree and a hand-written one using every common field, as an external tool would send them.
const examples: unknown[] = [
  { schemaVersion: 'ideamap.tree.v1', root: { label: '社内の問い合わせ対応を減らす' } },
  {
    schemaVersion: 'ideamap.tree.v1',
    root: {
      label: '社内の問い合わせ対応を減らす',
      description: '情シスの一次対応を軽くできるか',
      children: [
        {
          label: '情シス担当者',
          type: 'customer',
          children: [{ label: '同じ質問に何度も答えている', type: 'problem', subitems: ['パスワード再設定', 'VPN接続'] }],
        },
        { label: '過去の回答を検索できるようにする', type: 'solution', markdown: '## 確かめたいこと\n\n- 検索だけで解決する割合' },
      ],
    },
  },
];

describe('tree import', () => {
  test('accepts a minimal and a fully featured tree', () => {
    expect(examples).toHaveLength(2);
    for (const example of examples) {
      if (!isTreeImport(example)) throw new Error('example is not a tree import');
      expect(isLocalIdeaMapDraft(draftOf(parseTreeImport(example)))).toBe(true);
    }
  });

  test('publishes the same types and tones in the JSON Schema', () => {
    expect(['root', ...schema.$defs.node.properties.type.enum]).toEqual(nodeTypes);
    expect(schema.$defs.tone.enum).toEqual(tones);
  });

  test('keeps nesting, sibling order and every field', () => {
    const draft = draftOf(parse({
      label: ' テーマ ',
      children: [
        {
          label: 'A', type: 'risk', displayLabel: '要確認', description: '説明', markdown: '# 本文',
          subitems: [' x ', 'y'], tone: 'blue', icon: '⚠', children: [{ label: 'A1' }],
        },
        { label: 'B', markdown: '', children: [] },
      ],
    }));

    expect(draft).toMatchObject({ version: 1, hasStarted: true, theme: 'テーマ', selectedNodeId: 'root', connections: [], nodeComments: [] });
    expect(draft.nodes.map(({ position: _position, ...node }) => node)).toEqual([
      { id: 'root', label: 'テーマ', type: 'root', createdBy: 'user' },
      {
        id: 'user-node-1', parentId: 'root', label: 'A', type: 'risk', createdBy: 'user', displayLabel: '要確認', description: '説明',
        markdownContent: { body: '# 本文', updatedAt: importedAt }, subitems: ['x', 'y'], tone: 'blue', icon: '⚠',
      },
      { id: 'user-node-2', parentId: 'user-node-1', label: 'A1', type: 'idea', createdBy: 'user' },
      { id: 'user-node-3', parentId: 'root', label: 'B', type: 'idea', createdBy: 'user' },
    ]);
    expect(outlineOrder(buildTree(draft.nodes))).toEqual(draft.nodes.map((node) => node.id));
    expect(new Set(draft.nodes.map((node) => JSON.stringify(node.position))).size).toBe(4);
  });

  test.each([
    ['missing root', parse(undefined), 'root: '],
    ['unknown top-level field', parse({ label: 'a' }, { title: 'a' }), 'title: '],
    ['type on the root', parse({ label: 'a', type: 'idea' }), 'root.type: '],
    ['missing label', withChild({}), 'root.children[0].label: '],
    ['blank label', withChild({ label: ' 　' }), 'root.children[0].label: '],
    ['long label', withChild({ label: 'あ'.repeat(121) }), 'root.children[0].label: '],
    ['root type on a child', withChild({ label: 'a', type: 'root' }), 'root.children[0].type: '],
    ['misspelled field', withChild({ label: 'a', chidren: [] }), 'root.children[0].chidren: '],
    ['null optional', withChild({ label: 'a', description: null }), 'root.children[0].description: '],
    ['long description', withChild({ label: 'a', description: 'あ'.repeat(1001) }), 'root.children[0].description: '],
    ['markdown over the byte limit', withChild({ label: 'a', markdown: 'あ'.repeat(6667) }), 'root.children[0].markdown: '],
    ['too many subitems', withChild({ label: 'a', subitems: Array(11).fill('x') }), 'root.children[0].subitems: '],
    ['blank subitem', withChild({ label: 'a', subitems: ['x', ''] }), 'root.children[0].subitems[1]: '],
    ['unknown tone', withChild({ label: 'a', tone: 'red' }), 'root.children[0].tone: '],
    ['long icon', withChild({ label: 'a', icon: 'x'.repeat(41) }), 'root.children[0].icon: '],
    ['children that are not an array', withChild({ label: 'a', children: {} }), 'root.children[0].children: '],
    ['non-object child', withChild('a'), 'root.children[0]: '],
  ])('rejects %s and says where', (_name, result, path) => {
    expect(result).toMatchObject({ status: 'invalid', reason: expect.stringMatching(new RegExp(`^${path.replace(/[[\].]/g, '\\$&')}`)) });
  });

  test('counts characters as code points', () => {
    expect(withChild({ label: '😀'.repeat(120) }).status).toBe('ok');
  });

  test('limits the whole tree to 200 nodes, wide or deep', () => {
    const wide = (count: number) => parse({ label: 'r', children: Array.from({ length: count }, () => ({ label: 'n' })) });
    const deep = (levels: number) => {
      let node: object = { label: 'leaf' };
      for (let level = 1; level < levels; level += 1) node = { label: 'n', children: [node] };
      return parse(node);
    };
    expect(draftOf(wide(199)).nodes).toHaveLength(200);
    expect(wide(200)).toMatchObject({ status: 'invalid', reason: expect.stringContaining('root.children[199]: ') });
    expect(draftOf(deep(200)).nodes).toHaveLength(200);
    expect(deep(5000).status).toBe('invalid');
  });

  test('rejects a tree whose draft would exceed the save limit', () => {
    const children = Array.from({ length: 199 }, () => ({ label: 'n', markdown: '\u0001'.repeat(20_000) }));
    expect(parse({ label: 'r', children })).toEqual({ status: 'invalid', reason: 'root: データ全体が大きすぎます' });
  });
});
