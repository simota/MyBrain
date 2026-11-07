import { describe, expect, test } from 'vitest';

// Layer order of apps/web/src (CLAUDE.md "Architecture"): a module may import its own layer or a
// lower one, never a higher one. domain/data hold the pure model; lib and theme are infrastructure;
// state composes them into hooks; components render; App wires the screens.
const LAYER_RANK: Record<string, number> = {
  data: 0,
  domain: 0,
  wasm: 0,
  lib: 1,
  theme: 1,
  state: 2,
  components: 3,
  App: 4,
  main: 4,
};

const sources = import.meta.glob(['./**/*.ts', './**/*.tsx', '!./**/*.test.ts', '!./**/*.test.tsx', '!./**/*.d.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

function layerOf(modulePath: string) {
  return modulePath.replace(/^\.\//, '').split('/')[0].replace(/\.tsx?$/, '');
}

function resolveImport(from: string, specifier: string): string | null {
  const parts = from.split('/').slice(0, -1);
  for (const segment of specifier.split('/')) {
    if (segment === '.') continue;
    if (segment === '..') parts.pop();
    else parts.push(segment);
  }
  const base = parts.join('/');
  return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((candidate) => candidate in sources) ?? null;
}

const graph = new Map<string, string[]>(
  Object.entries(sources).map(([file, code]) => [
    file,
    [...code.matchAll(/from '(\.[^']+)'/g)]
      .map((match) => resolveImport(file, match[1]))
      .filter((target): target is string => target !== null),
  ]),
);

describe('module architecture', () => {
  test('scans the source tree', () => {
    expect(graph.size).toBeGreaterThan(30);
  });

  test('no module imports a higher layer', () => {
    const violations = [...graph].flatMap(([file, targets]) =>
      targets
        .filter((target) => (LAYER_RANK[layerOf(target)] ?? 0) > (LAYER_RANK[layerOf(file)] ?? 0))
        .map((target) => `${file} -> ${target}`),
    );
    expect(violations).toEqual([]);
  });

  test('the import graph has no cycles', () => {
    const state = new Map<string, 'visiting' | 'done'>();
    const cycles: string[] = [];
    const visit = (file: string, trail: string[]) => {
      if (state.get(file) === 'done') return;
      if (state.get(file) === 'visiting') {
        cycles.push([...trail.slice(trail.indexOf(file)), file].join(' -> '));
        return;
      }
      state.set(file, 'visiting');
      for (const target of graph.get(file) ?? []) visit(target, [...trail, file]);
      state.set(file, 'done');
    };
    for (const file of graph.keys()) visit(file, []);
    expect(cycles).toEqual([]);
  });
});
