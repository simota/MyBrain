import { afterEach, describe, expect, test } from 'vitest';
import { dropStrayCaret } from './strayCaret';

function select(node: Node, start: number, end: number) {
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, end);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}
const ranges = () => window.getSelection()!.rangeCount;

afterEach(() => { document.body.innerHTML = ''; });

describe('dropStrayCaret', () => {
  test('drops a caret left behind in the panel, but not a text selection', () => {
    document.body.innerHTML = '<p>本文です</p>';
    const text = document.querySelector('p')!.firstChild!;
    select(text, 1, 3);
    dropStrayCaret();
    expect(ranges()).toBe(1);
    select(text, 1, 1);
    dropStrayCaret();
    expect(ranges()).toBe(0);
  });

  test('leaves the caret of a field that still has focus', () => {
    document.body.innerHTML = '<p>本文</p><textarea></textarea>';
    document.querySelector('textarea')!.focus();
    select(document.querySelector('p')!, 0, 0);
    dropStrayCaret();
    expect(ranges()).toBe(1);
  });
});
