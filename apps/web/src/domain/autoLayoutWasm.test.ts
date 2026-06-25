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

function makeWideTree(count: number): IdeaNode[] {
  const nodes = [node('root', undefined, 'root'), node('loose-a'), node('loose-b')];
  for (let index = nodes.length; index < count; index += 1) {
    const parentIndex = Math.max(0, Math.floor((index - 1) / 3));
    nodes.push({
      ...node(`node-${index}`, nodes[parentIndex].id),
      ...(index % 7 === 0 ? { subitems: ['a', 'b', 'c'] } : {}),
    });
  }
  return nodes;
}

async function loadExports() {
  const bytes = await readFile(resolve(process.cwd(), 'src/wasm/canvas_layout.wasm'));
  return instantiateAutoLayoutWasm(bytes);
}

describe('canvas_layout.wasm auto-layout parity', () => {
  test('matches the TypeScript layout for empty and single-node maps', async () => {
    const exports = await loadExports();
    const single = [node('root', undefined, 'root')];
    expect(computeAutoLayoutWithWasmExports([], exports)).toEqual(computeAutoLayoutTs([]));
    expect(computeAutoLayoutWithWasmExports(single, exports)).toEqual(computeAutoLayoutTs(single));
  });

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

  test('matches TypeScript layout when detail content is hidden', async () => {
    const exports = await loadExports();
    const rich = (id: string): IdeaNode => ({
      ...node(id, 'branch'),
      subitems: ['a', 'b', 'c', 'd'],
      markdownContent: {
        body: ['# Detail', '- one', '- two', '- three'].join('\n'),
        updatedAt: '2026-06-25T00:00:00.000Z',
      },
    });
    const nodes = [node('root', undefined, 'root'), node('branch', 'root'), rich('a'), rich('b'), rich('c')];
    expect(computeAutoLayoutWithWasmExports(nodes, exports, { showDetails: false })).toEqual(
      computeAutoLayoutTs(nodes, { showDetails: false }),
    );
  });

  test('matches wide multi-root branch balancing from the TypeScript layout', async () => {
    const exports = await loadExports();
    const nodes = makeWideTree(96);
    expect(computeAutoLayoutWithWasmExports(nodes, exports)).toEqual(computeAutoLayoutTs(nodes));
  });

  test('reuses wasm heap buffers between repeated layout calls', () => {
    const memory = new WebAssembly.Memory({ initial: 1 });
    let nextPtr = 0;
    let allocCount = 0;
    let deallocCount = 0;
    const fakeExports = {
      memory,
      alloc: (len: number) => {
        const ptr = nextPtr;
        nextPtr += len;
        allocCount += 1;
        return ptr;
      },
      dealloc: () => {
        deallocCount += 1;
      },
      compute_auto_layout: (_inputPtr: number, nodeCount: number, outputPtr: number) => {
        const view = new DataView(memory.buffer);
        for (let index = 0; index < nodeCount; index += 1) {
          view.setInt32(outputPtr + index * 2 * 4, 50, true);
          view.setInt32(outputPtr + (index * 2 + 1) * 4, 46, true);
        }
        return 0;
      },
    };
    const nodes = [node('root', undefined, 'root'), node('child', 'root')];

    expect(computeAutoLayoutWithWasmExports(nodes, fakeExports)).toEqual(
      new Map([
        ['root', { left: '50%', top: '46%' }],
        ['child', { left: '50%', top: '46%' }],
      ]),
    );
    computeAutoLayoutWithWasmExports(nodes, fakeExports);

    expect(allocCount).toBe(2);
    expect(deallocCount).toBe(0);
  });
});
