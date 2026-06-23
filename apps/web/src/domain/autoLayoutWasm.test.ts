/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { initialNodes } from '../data/seed';
import { computeAutoLayoutTs } from './autoLayout';
import { computeAutoLayoutWithWasmExports, instantiateAutoLayoutWasm } from './autoLayoutWasm';
import type { IdeaNode } from './types';

function node(id: string, parentId?: string, type: IdeaNode['type'] = 'idea'): IdeaNode {
  return {
    id,
    label: id,
    type,
    state: 'edited',
    createdBy: 'user',
    position: { left: '0%', top: '0%' },
    ...(parentId ? { parentId } : {}),
  };
}

async function loadExports() {
  const bytes = await readFile(resolve(process.cwd(), 'src/wasm/canvas_layout.wasm'));
  return instantiateAutoLayoutWasm(bytes);
}

describe('canvas_layout.wasm auto-layout parity', () => {
  test('matches the TypeScript layout for the seed map', async () => {
    const exports = await loadExports();
    expect(computeAutoLayoutWithWasmExports(initialNodes, exports)).toEqual(computeAutoLayoutTs(initialNodes));
  });

  test('matches orphan and cycle-safe TypeScript behavior', async () => {
    const exports = await loadExports();
    const nodes = [node('a', 'b'), node('b', 'a'), node('c', 'missing'), node('root', undefined, 'root')];
    expect(computeAutoLayoutWithWasmExports(nodes, exports)).toEqual(computeAutoLayoutTs(nodes));
  });

  test('matches tall-card spacing from the TypeScript layout', async () => {
    const exports = await loadExports();
    const tall = (id: string): IdeaNode => ({ ...node(id, 'branch'), subitems: ['a', 'b', 'c', 'd'] });
    const nodes = [node('root', undefined, 'root'), node('branch', 'root'), tall('a'), tall('b'), tall('c')];
    expect(computeAutoLayoutWithWasmExports(nodes, exports)).toEqual(computeAutoLayoutTs(nodes));
  });
});
