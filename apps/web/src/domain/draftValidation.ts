import { promptActions } from '../data/constants';
import type { LocalIdeaMapDraft } from '../lib/persistence';

export const MAX_NODES = 200;
const nodeTypes = ['root', 'idea', 'customer', 'problem', 'solution', 'revenue', 'competitor', 'risk', 'mvp', 'learning'];
const tones = ['green', 'purple', 'amber', 'blue', 'danger', 'default'];
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, max: number, min = 0): value is string => typeof value === 'string' && [...value.trim()].length >= min && [...value].length <= max;
const optionalText = (value: unknown, max: number) => value === undefined || text(value, max);
const id = (value: unknown): value is string => text(value, 120, 1);
const bytes = (value: string) => new TextEncoder().encode(value).length;
const coordinate = (value: unknown) => value === undefined || (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && /^-?\d+(?:\.\d+)?(?:%|px)?$/.test(value));
const optionalEnum = (value: unknown, values: string[]) => value === undefined || (typeof value === 'string' && values.includes(value));

export function isLocalIdeaMapDraft(value: unknown): value is LocalIdeaMapDraft {
  if (!record(value) || value.version !== 1 || !text(value.theme, 200, 1) || typeof value.hasStarted !== 'boolean') return false;
  if (!Array.isArray(value.nodes) || value.nodes.length === 0 || value.nodes.length > MAX_NODES ||
      !Array.isArray(value.connections) || value.connections.length > 400 ||
      !Array.isArray(value.nodeComments) || value.nodeComments.length > 400) return false;
  if (!promptActions.some((action) => action.id === value.selectedPromptActionId)) return false;

  const parents = new Map<string, string | undefined>();
  for (const node of value.nodes) {
    if (!record(node) || !id(node.id) || parents.has(node.id) || !text(node.label, 120, 1) ||
        !optionalText(node.description, 1000) || !optionalText(node.displayLabel, 120) ||
        !optionalText(node.icon, 40) || !optionalEnum(node.type, nodeTypes) ||
        typeof node.createdBy !== 'string' || !['user', 'ai'].includes(node.createdBy) || !optionalEnum(node.tone, tones) ||
        (node.parentId !== undefined && !id(node.parentId)) || !record(node.position) ||
        !Object.entries(node.position).every(([key, item]) => ['left', 'right', 'top', 'bottom'].includes(key) && coordinate(item))) return false;
    if (node.subitems !== undefined && (!Array.isArray(node.subitems) || node.subitems.length > 10 || !node.subitems.every((item) => text(item, 120, 1)))) return false;
    if (node.markdownContent !== undefined && (!record(node.markdownContent) || typeof node.markdownContent.body !== 'string' ||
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
        typeof edge.sourceNodeId !== 'string' || !parents.has(edge.sourceNodeId) ||
        typeof edge.targetNodeId !== 'string' || !parents.has(edge.targetNodeId)) return false;
    edgeIds.add(edge.id);
  }
  const commentIds = new Set<string>();
  for (const comment of value.nodeComments) {
    if (!record(comment) || !id(comment.id) || commentIds.has(comment.id) ||
        typeof comment.nodeId !== 'string' || !parents.has(comment.nodeId) ||
        !text(comment.body, 4000, 1) || bytes(comment.body) > 4000 ||
        !text(comment.commenterLabel, 120, 1) || !text(comment.createdAtLabel, 80, 1) || !text(comment.scope, 120, 1) ||
        !optionalEnum(comment.createdBy, ['user', 'ai'])) return false;
    commentIds.add(comment.id);
  }
  return true;
}
