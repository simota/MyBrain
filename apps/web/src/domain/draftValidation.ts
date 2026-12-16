import { promptActions } from '../data/constants';
import { draftBytes, utf8Bytes } from './draftJson';
import type { LocalIdeaMapDraft, NodeTone, NodeType } from './types';

export { utf8Bytes } from './draftJson';

export const MAX_NODES = 200;
export const MAX_DRAFT_JSON_BYTES = 8 * 1024 * 1024;
// Exports are pretty-printed, so a file may be larger than the compact draft it carries; anything far
// beyond that cannot hold a valid draft and is refused before it is read into memory.
export const MAX_IMPORT_FILE_BYTES = 4 * MAX_DRAFT_JSON_BYTES;
export const DRAFT_LIMITS = { label: 120, description: 1000, icon: 40, subitems: 10, markdownBytes: 20_000, commentBytes: 4000 } as const;
export const withinTextLimit = (value: string, max: number) => [...value].length <= max;
/** The same limit for a draft the app built itself, whose unchanged parts need no second look. */
export const ownDraftFitsRequest = (draft: LocalIdeaMapDraft) => draftBytes(draft) <= MAX_DRAFT_JSON_BYTES;
/** For data from outside, which may not even serialise. */
export function draftFitsRequest(value: unknown): boolean {
  try { return utf8Bytes(JSON.stringify(value)) <= MAX_DRAFT_JSON_BYTES; } catch { return false; }
}
const keysOnly = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every((key) => keys.includes(key));
export const nodeTypes: NodeType[] = ['root', 'idea', 'customer', 'problem', 'solution', 'revenue', 'competitor', 'risk', 'mvp', 'learning'];
export const tones: NodeTone[] = ['green', 'purple', 'amber', 'blue', 'danger', 'default'];
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number, min = 0): value is string => typeof value === 'string' && [...value.trim()].length >= min && [...value].length <= max;
const optionalText = (value: unknown, max: number) => value === undefined || text(value, max);
const id = (value: unknown): value is string => text(value, 120, 1);
const bytes = (value: string) => new TextEncoder().encode(value).length;
const coordinate = (value: unknown) => value === undefined || (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && /^-?\d+(?:\.\d+)?(?:%|px)?$/.test(value));
const optionalEnum = (value: unknown, values: string[]) => value === undefined || (typeof value === 'string' && values.includes(value));
export const isNodePosition = (value: unknown): value is LocalIdeaMapDraft['nodes'][number]['position'] => record(value) &&
  Object.entries(value).every(([key, item]) => ['left', 'right', 'top', 'bottom'].includes(key) && coordinate(item));

export function isLocalIdeaMapDraft(value: unknown): value is LocalIdeaMapDraft {
  if (!record(value) || value.version !== 1 || !text(value.theme, 200, 1) || typeof value.hasStarted !== 'boolean') return false;
  if (!keysOnly(value, ['version', 'hasStarted', 'theme', 'nodes', 'connections', 'nodeComments', 'selectedNodeId', 'selectedPromptActionId']) || !draftFitsRequest(value)) return false;
  if (!Array.isArray(value.nodes) || value.nodes.length === 0 || value.nodes.length > MAX_NODES ||
      !Array.isArray(value.connections) || value.connections.length > 400 ||
      !Array.isArray(value.nodeComments) || value.nodeComments.length > 400) return false;
  if (!promptActions.some((action) => action.id === value.selectedPromptActionId)) return false;

  const parents = new Map<string, string | undefined>();
  for (const node of value.nodes) {
    if (!record(node) || !id(node.id) || parents.has(node.id) || !text(node.label, 120, 1) ||
        !keysOnly(node, ['id', 'label', 'displayLabel', 'type', 'description', 'position', 'parentId', 'createdBy', 'tone', 'icon', 'subitems', 'markdownContent']) ||
        !optionalText(node.description, 1000) || !optionalText(node.displayLabel, 120) ||
        !optionalText(node.icon, DRAFT_LIMITS.icon) || !optionalEnum(node.type, nodeTypes) ||
        typeof node.createdBy !== 'string' || !['user', 'ai'].includes(node.createdBy) || !optionalEnum(node.tone, tones) ||
        (node.parentId !== undefined && !id(node.parentId)) || !isNodePosition(node.position)) return false;
    if (node.subitems !== undefined && (!Array.isArray(node.subitems) || node.subitems.length > DRAFT_LIMITS.subitems || !node.subitems.every((item) => text(item, DRAFT_LIMITS.label, 1)))) return false;
    if (node.markdownContent !== undefined && (!record(node.markdownContent) || typeof node.markdownContent.body !== 'string' ||
        !keysOnly(node.markdownContent, ['body', 'updatedAt']) ||
        bytes(node.markdownContent.body) > 20_000 || !text(node.markdownContent.updatedAt, 80, 1))) return false;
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
    if (!record(edge) || !id(edge.id) || edgeIds.has(edge.id) || edge.kind !== 'custom' ||
        !keysOnly(edge, ['id', 'sourceNodeId', 'targetNodeId', 'kind']) ||
        typeof edge.sourceNodeId !== 'string' || !parents.has(edge.sourceNodeId) ||
        typeof edge.targetNodeId !== 'string' || !parents.has(edge.targetNodeId)) return false;
    edgeIds.add(edge.id);
  }
  const commentIds = new Set<string>();
  for (const comment of value.nodeComments) {
    if (!record(comment) || !id(comment.id) || commentIds.has(comment.id) ||
        !keysOnly(comment, ['id', 'nodeId', 'body', 'commenterLabel', 'createdAtLabel', 'createdAt', 'scope', 'createdBy']) ||
        (comment.createdAt !== undefined && (typeof comment.createdAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(comment.createdAt) || !Number.isFinite(Date.parse(comment.createdAt)))) ||
        typeof comment.nodeId !== 'string' || !parents.has(comment.nodeId) ||
        !text(comment.body, 4000, 1) || bytes(comment.body) > 4000 ||
        !text(comment.commenterLabel, 120, 1) || !text(comment.createdAtLabel, 80, 1) || !text(comment.scope, 120, 1) ||
        !optionalEnum(comment.createdBy, ['user', 'ai'])) return false;
    commentIds.add(comment.id);
  }
  return true;
}
