import { promptActionIds } from '../data/constants';
import { draftBytes, isJsonObject, utf8Bytes } from './draftJson';
import { isNodePosition, parseNodePosition } from './nodePosition';
import type { CreatedBy, LocalIdeaMapDraft, NodeTone, NodeType } from './types';

export { utf8Bytes } from './draftJson';

export const MAX_NODES = 200;
export const MAX_DRAFT_JSON_BYTES = 8 * 1024 * 1024;
// Exports are pretty-printed, so a file may be larger than the compact draft it carries; anything far
// beyond that cannot hold a valid draft and is refused before it is read into memory.
export const MAX_IMPORT_FILE_BYTES = 4 * MAX_DRAFT_JSON_BYTES;
// The server's limits (apps/server-rs/src/models.rs); docs/specs/draft_limits.json holds them for all three
// clients and each test suite checks its copy against it. Text limits count Unicode code points
// (`withinTextLimit`); `*Bytes` limits count UTF-8 bytes (`utf8Bytes`).
// `title` is the stored map title. Editors cap a title at `label` instead, because renaming the theme
// also renames the root node, whose label has the shorter limit.
export const DRAFT_LIMITS = {
  title: 200, id: 120, label: 120, description: 1000, icon: 40, subitems: 10, timestamp: 80,
  markdownBytes: 20_000, commentBytes: 4000, connections: 400, comments: 400,
} as const;
export const withinTextLimit = (value: string, max: number) => [...value].length <= max;

const count = (value: number) => value.toLocaleString('en-US');
/** The editor's messages for each limit, worded once so the numbers always match the limits. */
export const LIMIT_MESSAGES = {
  draftSize: `キャンバス全体の保存上限（${MAX_DRAFT_JSON_BYTES / 1024 / 1024} MiB）を超えています。`,
  markdown: `本文はUTF-8で${count(DRAFT_LIMITS.markdownBytes)}バイト以内にしてください。`,
  connections: `接続線は最大${count(DRAFT_LIMITS.connections)}本です。`,
  comment: `コメントは${count(DRAFT_LIMITS.commentBytes)} UTF-8バイト以内です。`,
  newComment: `コメントは最大${count(DRAFT_LIMITS.comments)}件、本文は${count(DRAFT_LIMITS.commentBytes)} UTF-8バイト以内です。`,
  recoveryHint: `タイトル${count(DRAFT_LIMITS.label)}文字、概要${count(DRAFT_LIMITS.description)}文字、本文${count(DRAFT_LIMITS.markdownBytes)} UTF-8バイト以内。`,
} as const;
/** The same limit for a draft the app built itself, whose unchanged parts need no second look. */
export const ownDraftFitsRequest = (draft: LocalIdeaMapDraft) => draftBytes(draft) <= MAX_DRAFT_JSON_BYTES;
/** For data from outside, which may not even serialise. */
export function draftFitsRequest(value: unknown): boolean {
  try { return utf8Bytes(JSON.stringify(value)) <= MAX_DRAFT_JSON_BYTES; } catch { return false; }
}
const keysOnly = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every((key) => keys.includes(key));
export const nodeTypes: NodeType[] = ['root', 'idea', 'customer', 'problem', 'solution', 'revenue', 'competitor', 'risk', 'mvp', 'learning'];
export const tones: NodeTone[] = ['green', 'purple', 'amber', 'blue', 'danger', 'default'];
export const createdByValues: CreatedBy[] = ['user', 'ai'];
const text = (value: unknown, max: number, min = 0): value is string => typeof value === 'string' && [...value.trim()].length >= min && [...value].length <= max;
const optionalText = (value: unknown, max: number) => value === undefined || text(value, max);
const id = (value: unknown): value is string => text(value, DRAFT_LIMITS.id, 1);
const optionalEnum = (value: unknown, values: string[]) => value === undefined || (typeof value === 'string' && values.includes(value));
/**
 * A draft from outside the running app (device storage, an imported file) as app state, or null
 * when it is not a valid draft. Node positions are brought into their one spelling first
 * (`parseNodePosition`), so the rest of the app never meets a legacy coordinate.
 */
export function parseLocalIdeaMapDraft(value: unknown): LocalIdeaMapDraft | null {
  if (!isJsonObject(value) || !Array.isArray(value.nodes)) return null;
  const nodes = value.nodes.map((node: unknown) => {
    if (!isJsonObject(node)) return node;
    const position = parseNodePosition(node.position);
    return position ? { ...node, position } : node;
  });
  const draft = { ...value, nodes };
  return isLocalIdeaMapDraft(draft) ? draft : null;
}

/** True only for a draft already in app-state form (canonical positions); see `parseLocalIdeaMapDraft`. */
export function isLocalIdeaMapDraft(value: unknown): value is LocalIdeaMapDraft {
  if (!isJsonObject(value) || value.version !== 1 || !text(value.theme, DRAFT_LIMITS.title, 1) || typeof value.hasStarted !== 'boolean') return false;
  if (!keysOnly(value, ['version', 'hasStarted', 'theme', 'nodes', 'connections', 'nodeComments', 'selectedNodeId', 'selectedPromptActionId']) || !draftFitsRequest(value)) return false;
  if (!Array.isArray(value.nodes) || value.nodes.length === 0 || value.nodes.length > MAX_NODES ||
      !Array.isArray(value.connections) || value.connections.length > DRAFT_LIMITS.connections ||
      !Array.isArray(value.nodeComments) || value.nodeComments.length > DRAFT_LIMITS.comments) return false;
  if (!(promptActionIds as readonly unknown[]).includes(value.selectedPromptActionId)) return false;

  const parents = new Map<string, string | undefined>();
  for (const node of value.nodes) {
    if (!isJsonObject(node) || !id(node.id) || parents.has(node.id) || !text(node.label, DRAFT_LIMITS.label, 1) ||
        !keysOnly(node, ['id', 'label', 'displayLabel', 'type', 'description', 'position', 'parentId', 'createdBy', 'tone', 'icon', 'subitems', 'markdownContent']) ||
        !optionalText(node.description, DRAFT_LIMITS.description) || !optionalText(node.displayLabel, DRAFT_LIMITS.label) ||
        !optionalText(node.icon, DRAFT_LIMITS.icon) || !optionalEnum(node.type, nodeTypes) ||
        typeof node.createdBy !== 'string' || !createdByValues.includes(node.createdBy as CreatedBy) || !optionalEnum(node.tone, tones) ||
        (node.parentId !== undefined && !id(node.parentId)) || !isNodePosition(node.position)) return false;
    if (node.subitems !== undefined && (!Array.isArray(node.subitems) || node.subitems.length > DRAFT_LIMITS.subitems || !node.subitems.every((item) => text(item, DRAFT_LIMITS.label, 1)))) return false;
    if (node.markdownContent !== undefined && (!isJsonObject(node.markdownContent) || typeof node.markdownContent.body !== 'string' ||
        !keysOnly(node.markdownContent, ['body', 'updatedAt']) ||
        utf8Bytes(node.markdownContent.body) > DRAFT_LIMITS.markdownBytes || !text(node.markdownContent.updatedAt, DRAFT_LIMITS.timestamp, 1))) return false;
    parents.set(node.id, node.parentId as string | undefined);
  }
  if (typeof value.selectedNodeId !== 'string' || !parents.has(value.selectedNodeId)) return false;
  for (const [nodeId, parent] of parents) {
    const visited = new Set([nodeId]);
    let current = parent;
    while (current !== undefined) {
      if (!parents.has(current) || visited.has(current)) return false;
      visited.add(current);
      current = parents.get(current);
    }
  }
  const edgeIds = new Set<string>();
  for (const edge of value.connections) {
    if (!isJsonObject(edge) || !id(edge.id) || edgeIds.has(edge.id) || edge.kind !== 'custom' ||
        !keysOnly(edge, ['id', 'sourceNodeId', 'targetNodeId', 'kind']) ||
        typeof edge.sourceNodeId !== 'string' || !parents.has(edge.sourceNodeId) ||
        typeof edge.targetNodeId !== 'string' || !parents.has(edge.targetNodeId)) return false;
    edgeIds.add(edge.id);
  }
  const commentIds = new Set<string>();
  for (const comment of value.nodeComments) {
    if (!isJsonObject(comment) || !id(comment.id) || commentIds.has(comment.id) ||
        !keysOnly(comment, ['id', 'nodeId', 'body', 'commenterLabel', 'createdAtLabel', 'createdAt', 'scope', 'createdBy']) ||
        (comment.createdAt !== undefined && (typeof comment.createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(comment.createdAt) || !Number.isFinite(Date.parse(comment.createdAt)))) ||
        typeof comment.nodeId !== 'string' || !parents.has(comment.nodeId) ||
        !text(comment.body, Infinity, 1) || utf8Bytes(comment.body) > DRAFT_LIMITS.commentBytes ||
        !text(comment.commenterLabel, DRAFT_LIMITS.label, 1) || !text(comment.createdAtLabel, DRAFT_LIMITS.timestamp, 1) || !text(comment.scope, DRAFT_LIMITS.id, 1) ||
        !optionalEnum(comment.createdBy, createdByValues)) return false;
    commentIds.add(comment.id);
  }
  return true;
}
