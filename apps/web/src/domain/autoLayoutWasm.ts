import type { IdeaNode, NodePosition } from './types';
import { isRootNode } from './nodeContent';
import wasmUrl from '../wasm/canvas_layout.wasm?url';

const RECORD_FIELDS = 4;
const OUTPUT_FIELDS = 2;
const BYTES_PER_I32 = 4;
const MARKDOWN_WRAP_CHARS = 28;

interface AutoLayoutWasmExports {
  memory: WebAssembly.Memory;
  alloc: (len: number) => number;
  dealloc: (ptr: number, len: number) => void;
  compute_auto_layout: (inputPtr: number, nodeCount: number, outputPtr: number) => number;
}

let wasmExports: AutoLayoutWasmExports | null = null;
let loadPromise: Promise<boolean> | null = null;
// One scratch buffer per Wasm instance avoids alloc/dealloc churn on repeated layout runs.
const layoutBuffers = new WeakMap<AutoLayoutWasmExports, LayoutBuffer>();

interface LayoutBuffer {
  inputPtr: number;
  inputBytes: number;
  outputPtr: number;
  outputBytes: number;
}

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

export function computeAutoLayoutWasm(nodes: IdeaNode[], options: { showDetails?: boolean } = {}): Map<string, NodePosition> | null {
  if (!wasmExports) return null;
  return computeAutoLayoutWithWasmExports(nodes, wasmExports, options);
}

export function computeAutoLayoutWithWasmExports(
  nodes: IdeaNode[],
  exports: AutoLayoutWasmExports,
  options: { showDetails?: boolean } = {},
): Map<string, NodePosition> | null {
  if (nodes.length === 0) return new Map();

  const inputBytes = nodes.length * RECORD_FIELDS * BYTES_PER_I32;
  const outputBytes = nodes.length * OUTPUT_FIELDS * BYTES_PER_I32;
  const buffer = reserveLayoutBuffer(exports, inputBytes, outputBytes);

  try {
    const memory = new DataView(exports.memory.buffer);
    writeInput(memory, buffer.inputPtr, nodes, options);

    const status = exports.compute_auto_layout(buffer.inputPtr, nodes.length, buffer.outputPtr);
    if (status !== 0) return null;

    const positions = new Map<string, NodePosition>();
    for (let index = 0; index < nodes.length; index += 1) {
      const x = memory.getInt32(buffer.outputPtr + (index * OUTPUT_FIELDS) * BYTES_PER_I32, true);
      const y = memory.getInt32(buffer.outputPtr + (index * OUTPUT_FIELDS + 1) * BYTES_PER_I32, true);
      positions.set(nodes[index].id, { left: `${x}%`, top: `${y}%` });
    }
    return positions;
  } catch {
    return null;
  }
}

function reserveLayoutBuffer(exports: AutoLayoutWasmExports, inputBytes: number, outputBytes: number): LayoutBuffer {
  const existing = layoutBuffers.get(exports);
  if (!existing) {
    const created = {
      inputPtr: exports.alloc(inputBytes),
      inputBytes,
      outputPtr: exports.alloc(outputBytes),
      outputBytes,
    };
    layoutBuffers.set(exports, created);
    return created;
  }

  if (existing.inputBytes < inputBytes) {
    const nextPtr = exports.alloc(inputBytes);
    exports.dealloc(existing.inputPtr, existing.inputBytes);
    existing.inputPtr = nextPtr;
    existing.inputBytes = inputBytes;
  }

  if (existing.outputBytes < outputBytes) {
    const nextPtr = exports.alloc(outputBytes);
    exports.dealloc(existing.outputPtr, existing.outputBytes);
    existing.outputPtr = nextPtr;
    existing.outputBytes = outputBytes;
  }

  return existing;
}

function writeInput(memory: DataView, inputPtr: number, nodes: IdeaNode[], options: { showDetails?: boolean }) {
  const indexById = new Map<string, number>();
  const showDetails = options.showDetails !== false;
  for (let index = 0; index < nodes.length; index += 1) {
    indexById.set(nodes[index].id, index);
  }

  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index];
    const parentIndex = node.parentId ? indexById.get(node.parentId) : undefined;
    const base = inputPtr + index * RECORD_FIELDS * BYTES_PER_I32;
    memory.setInt32(base, parentIndex ?? -1, true);
    memory.setInt32(base + BYTES_PER_I32, isRootNode(node) ? 1 : 0, true);
    memory.setInt32(base + BYTES_PER_I32 * 2, showDetails ? node.subitems?.length ?? 0 : 0, true);
    memory.setInt32(base + BYTES_PER_I32 * 3, showDetails ? markdownVisualLineCount(node) : 0, true);
  }
}

function markdownVisualLineCount(node: IdeaNode): number {
  const body = node.markdownContent?.body.trim();
  if (!body) return 0;
  return body
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / MARKDOWN_WRAP_CHARS)), 0);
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
