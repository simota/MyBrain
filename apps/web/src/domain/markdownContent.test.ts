import { describe, expect, test } from 'vitest';
import { markdownExcerpt } from './markdownContent';

describe('markdownExcerpt', () => {
  test('keeps a short note whole', () => {
    expect(markdownExcerpt('## 見出し\n\n- 一つ目\n- 二つ目')).toEqual({ body: '## 見出し\n\n- 一つ目\n- 二つ目', truncated: false });
  });

  test('cuts a long note at a line end and says so', () => {
    const body = Array.from({ length: 12 }, (_, index) => `- 項目${index + 1}`).join('\n');
    const excerpt = markdownExcerpt(body);
    expect(excerpt.truncated).toBe(true);
    expect(excerpt.body.split('\n')).toEqual(['- 項目1', '- 項目2', '- 項目3', '- 項目4']);
  });

  test('stops before the text grows past the character budget', () => {
    const excerpt = markdownExcerpt(`${'あ'.repeat(100)}\n\n${'い'.repeat(100)}`);
    expect(excerpt).toEqual({ body: 'あ'.repeat(100), truncated: true });
  });

  test('closes a code fence it cuts through', () => {
    const excerpt = markdownExcerpt('```ts\nconst a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\n```');
    expect(excerpt.truncated).toBe(true);
    expect(excerpt.body.endsWith('```')).toBe(true);
    expect(excerpt.body.match(/```/g)).toHaveLength(2);
  });
});
