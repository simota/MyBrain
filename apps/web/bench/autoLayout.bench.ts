/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { bench, describe } from 'vitest';
import { computeAutoLayoutTs } from '../src/domain/autoLayout';
import { computeAutoLayoutWithWasmExports, instantiateAutoLayoutWasm } from '../src/domain/autoLayoutWasm';
import type { IdeaNode, NodePosition } from '../src/domain/types';

const NODE_COUNT = 1_200;
const BENCH_OPTIONS = { time: 250, warmupTime: 100 };

let sink = 0;

function makeBenchNodes(count: number): IdeaNode[] {
  const nodes: IdeaNode[] = [
    {
      id: 'root',
      label: 'root',
      type: 'root',
      state: 'edited',
      createdBy: 'user',
      position: { left: '50%', top: '50%' },
    },
  ];

  for (let index = 1; index < count; index += 1) {
    const parentIndex = Math.floor((index - 1) / 4);
    const subitemCount = index % 11 === 0 ? 4 : index % 5 === 0 ? 2 : 0;
    nodes.push({
      id: `node-${index}`,
      label: `node-${index}`,
      type: 'idea',
      state: 'edited',
      createdBy: 'user',
      parentId: nodes[parentIndex].id,
      position: { left: '0%', top: '0%' },
      ...(subitemCount > 0
        ? {
            subitems: Array.from({ length: subitemCount }, (_, itemIndex) => `item-${index}-${itemIndex}`),
          }
        : {}),
    });
  }

  return nodes;
}

function consume(result: Map<string, NodePosition> | null) {
  if (!result) throw new Error('layout failed');
  sink = (sink + result.size) % Number.MAX_SAFE_INTEGER;
}

const benchNodes = makeBenchNodes(NODE_COUNT);
const wasmBytes = await readFile(resolve(process.cwd(), 'src/wasm/canvas_layout.wasm'));
const wasmExports = await instantiateAutoLayoutWasm(wasmBytes);

describe('canvas auto-layout performance', () => {
  bench(
    `TypeScript fallback (${NODE_COUNT} nodes)`,
    () => {
      consume(computeAutoLayoutTs(benchNodes));
    },
    BENCH_OPTIONS,
  );

  bench(
    `Wasm adapter (${NODE_COUNT} nodes)`,
    () => {
      consume(computeAutoLayoutWithWasmExports(benchNodes, wasmExports));
    },
    BENCH_OPTIONS,
  );
});
