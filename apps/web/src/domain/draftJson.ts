import type { LocalIdeaMapDraft } from './types';

// Every edit needs the whole map as JSON: to check its size, to keep it on this device and to tell whether
// it still differs from the saved one. An edit replaces only the items it touches, so each node, line and
// comment is serialised once and reused for as long as that object lives. Items are never mutated in place.
interface Fragment { json: string; bytes: number }
const fragments = new WeakMap<object, Fragment>();
/** The draft's item lists; every other draft field is a scalar. */
export const DRAFT_LISTS = ['nodes', 'connections', 'nodeComments'] as const;
export type DraftListKey = (typeof DRAFT_LISTS)[number];
const isList = (key: string): key is DraftListKey => (DRAFT_LISTS as readonly string[]).includes(key);

export const utf8Bytes = (value: string) => new TextEncoder().encode(value).length;

/** A JSON object: not null and not an array. Used to read untrusted parsed JSON. */
export const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function fragmentOf(item: object): Fragment {
  const known = fragments.get(item);
  if (known) return known;
  const json = JSON.stringify(item);
  const fragment = { json, bytes: utf8Bytes(json) };
  fragments.set(item, fragment);
  return fragment;
}

/** The draft with empty lists: everything that is not worth caching. */
function frame(draft: LocalIdeaMapDraft): string {
  return JSON.stringify({ ...draft, nodes: [], connections: [], nodeComments: [] });
}

/** Exactly `JSON.stringify(draft)`. */
export function draftJson(draft: LocalIdeaMapDraft): string {
  const members = Object.entries(draft).flatMap(([key, value]) => {
    if (value === undefined) return [];
    const json = isList(key) ? `[${draft[key].map((item) => fragmentOf(item).json).join(',')}]` : JSON.stringify(value);
    return [`${JSON.stringify(key)}:${json}`];
  });
  return `{${members.join(',')}}`;
}

/** UTF-8 size of `draftJson(draft)`, without building it. */
export function draftBytes(draft: LocalIdeaMapDraft): number {
  return DRAFT_LISTS.reduce(
    (sum, key) => sum + Math.max(draft[key].length - 1, 0) + draft[key].reduce((list, item) => list + fragmentOf(item).bytes, 0),
    utf8Bytes(frame(draft)),
  );
}

/** Whether two items of a draft serialise identically. */
export const sameItem = (a: object, b: object) => a === b || fragmentOf(a).json === fragmentOf(b).json;

/** Whether two drafts serialise identically. */
export function sameDraft(a: LocalIdeaMapDraft | undefined, b: LocalIdeaMapDraft): boolean {
  if (a === b) return true;
  if (!a || DRAFT_LISTS.some((key) => a[key].length !== b[key].length) || frame(a) !== frame(b)) return false;
  return DRAFT_LISTS.every((key) => a[key].every((item, index) => sameItem(item, b[key][index])));
}
