import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  MAX_COORDINATE_PERCENT, canvasPercent, isCanvasPercent, isNodePosition, parseCanvasPercent, parseNodePosition,
  pointToPosition, positionToCanvasPoint,
} from './nodePosition';

// The cases the server (models.rs) and iOS (Geometry.swift) assert too: docs/specs/node_position_contract.md.
const cases = JSON.parse(readFileSync(resolve(process.cwd(), '../../docs/specs/node_position_cases.json'), 'utf8')) as {
  maxPercent: number;
  canonical: { input: unknown; output: string }[];
  rejected: unknown[];
  positions: { input: unknown; output: Record<string, string> }[];
  rejectedPositions: unknown[];
};

describe('the shared node position contract', () => {
  test('uses the same bound as the other clients', () => {
    expect(MAX_COORDINATE_PERCENT).toBe(cases.maxPercent);
  });

  test.each(cases.canonical)('reads $input as $output', ({ input, output }) => {
    const parsed = parseCanvasPercent(input);
    expect(parsed).toBe(output);
    expect(isCanvasPercent(parsed)).toBe(true);
    expect(parseCanvasPercent(parsed)).toBe(parsed);
  });

  test.each(cases.rejected.map((input) => [input]))('rejects %j', (input) => {
    expect(parseCanvasPercent(input)).toBeNull();
    expect(isCanvasPercent(input)).toBe(false);
  });

  test('parses whole positions and refuses anything else', () => {
    for (const { input, output } of cases.positions) {
      expect(parseNodePosition(input)).toEqual(output);
      expect(isNodePosition(output)).toBe(true);
    }
    for (const input of cases.rejectedPositions) expect(parseNodePosition(input)).toBeNull();
  });
});

describe('coordinates and canvas points', () => {
  test('a legacy spelling lands where the canonical one does', () => {
    // A JSON number used to be drawn as CSS pixels while drag and fit read it as 50%.
    const legacy = parseNodePosition({ left: 64, top: '42px' })!;
    expect(positionToCanvasPoint(legacy, { x: 0, y: 0 })).toEqual({ x: 64, y: 42 });
    expect(positionToCanvasPoint(parseNodePosition({ right: '10' })!, { x: 5, y: 0 })).toEqual({ x: 80, y: 50 });
  });

  test('every point the canvas writes is a canonical coordinate', () => {
    for (const point of [{ x: 12.4, y: -0.4 }, { x: 9999, y: -9999 }, { x: -12.5, y: 33.5 }]) {
      const position = pointToPosition(point);
      expect(isNodePosition(position)).toBe(true);
      expect(position).not.toHaveProperty('left', '-0%');
    }
    expect(canvasPercent(Number.NaN)).toBeNull();
  });
});
