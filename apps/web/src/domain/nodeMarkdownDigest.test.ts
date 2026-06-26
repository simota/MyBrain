import { describe, expect, test } from 'vitest';
import { buildNodeMarkdownDigest, nodeMarkdownDigestTextLines, nodeMarkdownDigestVisualLineCount } from './nodeMarkdownDigest';

describe('node markdown digest', () => {
  test('prioritizes heading, unfinished tasks, task progress, and paragraph in focused density', () => {
    const digest = buildNodeMarkdownDigest(
      ['### 仮説', '本文が先に保存されている', '- [x] 完了済み', '- [ ] ヒアリングする', '- [ ] 価格を確認する'].join('\n'),
      'focused',
    );

    expect(digest.items).toMatchObject([
      { kind: 'heading', text: '仮説' },
      { kind: 'task', text: 'ヒアリングする' },
      { kind: 'task', text: '価格を確認する' },
      { kind: 'taskProgress', completed: 1, total: 3 },
      { kind: 'paragraph', text: '本文が先に保存されている' },
    ]);
  });

  test('keeps compact density to three rows and exposes omitted content', () => {
    const digest = buildNodeMarkdownDigest(
      ['### 見出し', '- [ ] 最初', '- [ ] 二番目', '本文', '> 引用', '```ts', 'const value = 1;', '```'].join('\n'),
      'compact',
    );

    expect(digest.items).toHaveLength(3);
    expect(digest.items).toMatchObject([
      { kind: 'heading', text: '見出し' },
      { kind: 'task', text: '最初' },
      { kind: 'more' },
    ]);
  });

  test('summarizes table, code, and image blocks as digest items', () => {
    const digest = buildNodeMarkdownDigest(
      [
        '| 項目 | 値 |',
        '| --- | --- |',
        '| 削減時間 | 30% |',
        '```ts',
        'const answer = 42;',
        'console.log(answer);',
        '```',
        '![構成図](https://example.com/map.png)',
      ].join('\n'),
      'focused',
    );

    expect(digest.items).toEqual([
      { kind: 'paragraph', text: '構成図' },
      { kind: 'table', rows: 1, columns: 2, header: ['項目', '値'], sample: ['削減時間', '30%'] },
      { kind: 'code', language: 'ts', lines: 2, preview: ['const answer = 42;', 'console.log(answer);'] },
      { kind: 'image', alt: '構成図' },
    ]);
  });

  test('returns stable line estimates for layout from the rendered digest', () => {
    const body = ['### 見出し', '- [ ] 最初', '- [ ] 二番目', '本文', '> 引用'].join('\n');

    expect(nodeMarkdownDigestVisualLineCount(body, 'compact')).toBe(3);
    expect(nodeMarkdownDigestVisualLineCount(body, 'focused')).toBeGreaterThan(3);
    expect(nodeMarkdownDigestTextLines(body, 'compact')).toEqual(['見出し', '最初', '+3']);
  });
});
