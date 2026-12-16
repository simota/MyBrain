import { sameItem } from '../domain/draftJson';
import type { LocalIdeaMapDraft } from '../domain/types';

// A save in flight carries its own copy of the map, nearly always the same as the map it is stored next
// to. Here the items both have in common are written as their index in the stored map.
const LISTS = ['nodes', 'connections', 'nodeComments'] as const;
type ListKey = (typeof LISTS)[number];
export type DraftDelta = Omit<LocalIdeaMapDraft, ListKey> & Record<ListKey, unknown[]>;

export function toDelta(draft: LocalIdeaMapDraft, base: LocalIdeaMapDraft): DraftDelta {
  const delta: DraftDelta = { ...draft };
  for (const key of LISTS) {
    const indexes = new Map<object, number>(base[key].map((item, index) => [item, index]));
    delta[key] = draft[key].map((item, index) =>
      indexes.get(item) ?? (base[key][index] !== undefined && sameItem(item, base[key][index]) ? index : item));
  }
  return delta;
}

/** The full draft again. The result is unchecked: a damaged delta gives a draft that fails validation. */
export function fromDelta(delta: unknown, base: unknown): unknown {
  if (!isRecord(delta) || !isRecord(base)) return undefined;
  const draft: Record<string, unknown> = { ...delta };
  for (const key of LISTS) {
    const [items, source] = [delta[key], base[key]];
    if (!Array.isArray(items) || !Array.isArray(source)) return undefined;
    draft[key] = items.map((item: unknown) => typeof item === 'number' ? source[item] as unknown : item);
  }
  return draft;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
