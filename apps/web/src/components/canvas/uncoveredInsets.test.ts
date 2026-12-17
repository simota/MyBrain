import { afterEach, describe, expect, test } from 'vitest';
import { uncoveredInsets } from './useCanvasViewport';

const box = (left: number, width: number) => ({ left, right: left + width, top: 0, bottom: 600, width, height: 600, x: left, y: 0, toJSON: () => ({}) });

function workspace(canvasLeft: number, canvasWidth: number, sheets: Array<[number, number]>) {
  const root = document.createElement('main');
  const canvas = document.createElement('section');
  canvas.getBoundingClientRect = () => box(canvasLeft, canvasWidth) as DOMRect;
  root.append(canvas);
  for (const [left, width] of sheets) {
    const sheet = document.createElement('aside');
    sheet.setAttribute('data-covers-canvas', '');
    sheet.getBoundingClientRect = () => box(left, width) as DOMRect;
    root.append(sheet);
  }
  document.body.append(root);
  return { canvas, rect: box(canvasLeft, canvasWidth) };
}

afterEach(() => { document.body.innerHTML = ''; });

describe('uncoveredInsets', () => {
  test('measures a drawer over the start and a sheet over the end of the canvas', () => {
    const start = workspace(78, 1000, [[78, 280]]);
    expect(uncoveredInsets(start.canvas, start.rect)).toEqual({ left: 280, right: 0 });
    document.body.innerHTML = '';
    const end = workspace(78, 1000, [[658, 420]]);
    expect(uncoveredInsets(end.canvas, end.rect)).toEqual({ left: 0, right: 420 });
  });

  test('ignores a sheet that leaves too little map to aim at, as on a phone', () => {
    const phone = workspace(56, 334, [[56, 280]]);
    expect(uncoveredInsets(phone.canvas, phone.rect)).toEqual({ left: 0, right: 0 });
  });
});
