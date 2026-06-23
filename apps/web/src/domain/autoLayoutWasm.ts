import { computeNodeDepths } from './depth';
import type { IdeaNode, NodePosition } from './types';
import wasmUrl from '../wasm/canvas_layout.wasm?url';

const RECORD_FIELDS = 4;
const OUTPUT_FIELDS = 2;
const BYTES_PER_I32 = 4;

interface AutoLayoutWasmExports {
  memory: WebAssembly.Memory;
  alloc: (len: number) => number;
  dealloc: (ptr: number, len: number) => void;
  compute_auto_layout: (inputPtr: number, nodeCount: number, outputPtr: number) => number;
}

let wasmExports: AutoLayoutWasmExports | null = null;
let loadPromise: Promise<boolean> | null = null;

export function isAutoLayoutWasmReady() {
  return wasmExports !== null;
}

export function preloadAutoLayoutWasm() {
  void loadAutoLayoutWasm();
}

export async function loadAutoLayoutWasm(): Promise<boolean> {
  if (wasmExports) return true;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      if (typeof fetch === 'undefined') return false;
      const response = await fetch(wasmUrl);
      if (!response.ok) return false;
      const bytes = await response.arrayBuffer();
      const loaded = await instantiateAutoLayoutWasm(bytes);
      wasmExports = loaded;
      return true;
    } catch {
      return false;
    }
  })();

  return loadPromise;
}

export async function instantiateAutoLayoutWasm(bytes: BufferSource): Promise<AutoLayoutWasmExports> {
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return normalizeExports(instance.exports);
}

export function computeAutoLayoutWasm(nodes: IdeaNode[]): Map<string, NodePosition> | null {
  if (!wasmExports) return null;
  return computeAutoLayoutWithWasmExports(nodes, wasmExports);
}

export function computeAutoLayoutWithWasmExports(nodes: IdeaNode[], exports: AutoLayoutWasmExports): Map<string, NodePosition> | null {
  if (nodes.length === 0) return new Map();

  const inputBytes = nodes.length * RECORD_FIELDS * BYTES_PER_I32;
  const outputBytes = nodes.length * OUTPUT_FIELDS * BYTES_PER_I32;
  const inputPtr = exports.alloc(inputBytes);
  const outputPtr = exports.alloc(outputBytes);

  try {
    const memory = new DataView(exports.memory.buffer);
    writeInput(memory, inputPtr, nodes);

    const status = exports.compute_auto_layout(inputPtr, nodes.length, outputPtr);
    if (status !== 0) return null;

    const positions = new Map<string, NodePosition>();
    for (let index = 0; index < nodes.length; index += 1) {
      const x = memory.getInt32(outputPtr + (index * OUTPUT_FIELDS) * BYTES_PER_I32, true);
      const y = memory.getInt32(outputPtr + (index * OUTPUT_FIELDS + 1) * BYTES_PER_I32, true);
      positions.set(nodes[index].id, { left: `${x}%`, top: `${y}%` });
    }
    return positions;
  } catch {
    return null;
  } finally {
    exports.dealloc(inputPtr, inputBytes);
    exports.dealloc(outputPtr, outputBytes);
  }
}

function writeInput(memory: DataView, inputPtr: number, nodes: IdeaNode[]) {
  const depths = computeNodeDepths(nodes);
  const indexById = new Map(nodes.map((node, index) => [node.id, index]));

  nodes.forEach((node, index) => {
    const parentIndex = node.parentId && indexById.has(node.parentId) ? indexById.get(node.parentId)! : -1;
    const base = inputPtr + index * RECORD_FIELDS * BYTES_PER_I32;
    memory.setInt32(base, parentIndex, true);
    memory.setInt32(base + BYTES_PER_I32, depths.get(node.id) ?? 0, true);
    memory.setInt32(base + BYTES_PER_I32 * 2, node.id === 'root' || node.type === 'root' ? 1 : 0, true);
    memory.setInt32(base + BYTES_PER_I32 * 3, node.subitems?.length ?? 0, true);
  });
}

function normalizeExports(exports: WebAssembly.Exports): AutoLayoutWasmExports {
  const memory = exports.memory;
  const alloc = exports.alloc;
  const dealloc = exports.dealloc;
  const computeAutoLayout = exports.compute_auto_layout;

  if (!(memory instanceof WebAssembly.Memory)) throw new Error('canvas_layout.wasm is missing memory');
  if (typeof alloc !== 'function') throw new Error('canvas_layout.wasm is missing alloc');
  if (typeof dealloc !== 'function') throw new Error('canvas_layout.wasm is missing dealloc');
  if (typeof computeAutoLayout !== 'function') throw new Error('canvas_layout.wasm is missing compute_auto_layout');

  return {
    memory,
    alloc: alloc as AutoLayoutWasmExports['alloc'],
    dealloc: dealloc as AutoLayoutWasmExports['dealloc'],
    compute_auto_layout: computeAutoLayout as AutoLayoutWasmExports['compute_auto_layout'],
  };
}
