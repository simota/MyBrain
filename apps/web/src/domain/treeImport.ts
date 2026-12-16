import { computeAutoLayout } from './autoLayout';
import { DRAFT_LIMITS, MAX_NODES, draftFitsRequest, isLocalIdeaMapDraft, nodeTypes, tones, utf8Bytes, withinTextLimit } from './draftValidation';
import { markdownContentFromBody } from './markdownContent';
import type { IdeaNode, LocalIdeaMapDraft } from './types';

export const TREE_IMPORT_SCHEMA_VERSION = 'ideamap.tree.v1';

export type ParseTreeImportResult =
  | { status: 'ok'; draft: LocalIdeaMapDraft }
  | { status: 'invalid'; reason: string };

type JsonObject = Record<string, unknown>;

class TreeImportError extends Error {}

const rootFields = ['label', 'displayLabel', 'description', 'markdown', 'subitems', 'tone', 'icon', 'children'];
const childFields = [...rootFields, 'type'];
const childTypes = nodeTypes.filter((type) => type !== 'root');

const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

export function isTreeImport(value: unknown): value is JsonObject {
  return isObject(value) && value.schemaVersion === TREE_IMPORT_SCHEMA_VERSION;
}

export function parseTreeImport(value: JsonObject, importedAt = new Date().toISOString()): ParseTreeImportResult {
  try {
    rejectUnknownFields(value, ['schemaVersion', 'root'], '');
    const nodes = readNodes(value.root, importedAt);
    const positions = computeAutoLayout(nodes);
    const draft: LocalIdeaMapDraft = {
      version: 1,
      hasStarted: true,
      theme: nodes[0]!.label,
      nodes: nodes.map((node) => ({ ...node, position: positions.get(node.id)! })),
      connections: [],
      nodeComments: [],
      selectedNodeId: 'root',
      selectedPromptActionId: 'customer_profile',
    };
    if (!draftFitsRequest(draft)) fail('root', 'データ全体が大きすぎます');
    if (!isLocalIdeaMapDraft(draft)) fail('root', 'マップに変換できませんでした');
    return { status: 'ok', draft };
  } catch (error: unknown) {
    if (error instanceof TreeImportError) return { status: 'invalid', reason: error.message };
    throw error;
  }
}

function readNodes(root: unknown, importedAt: string): IdeaNode[] {
  const nodes: IdeaNode[] = [];

  function visit(value: unknown, path: string, parentId?: string) {
    if (nodes.length >= MAX_NODES) fail(path, `ノードは全体で${MAX_NODES}個以内にしてください`);
    if (!isObject(value)) fail(path, 'オブジェクトで指定してください');
    rejectUnknownFields(value, parentId === undefined ? rootFields : childFields, `${path}.`);

    const id = parentId === undefined ? 'root' : `user-node-${nodes.length}`;
    const markdown = optional(value.markdown, (item) => readMarkdown(item, `${path}.markdown`));
    nodes.push({
      id,
      label: readTitle(value.label, `${path}.label`),
      type: parentId === undefined ? 'root' : optional(value.type, (item) => readEnum(item, childTypes, `${path}.type`)) ?? 'idea',
      position: {},
      createdBy: 'user',
      ...defined({
        parentId,
        displayLabel: optional(value.displayLabel, (item) => readText(item, DRAFT_LIMITS.label, `${path}.displayLabel`)),
        description: optional(value.description, (item) => readText(item, DRAFT_LIMITS.description, `${path}.description`)),
        subitems: optional(value.subitems, (item) => readSubitems(item, `${path}.subitems`)),
        tone: optional(value.tone, (item) => readEnum(item, tones, `${path}.tone`)),
        icon: optional(value.icon, (item) => readText(item, DRAFT_LIMITS.icon, `${path}.icon`)),
        markdownContent: markdown ? markdownContentFromBody(markdown, importedAt) : undefined,
      }),
    });

    const children = optional(value.children, (item) => readArray(item, `${path}.children`)) ?? [];
    children.forEach((child, index) => visit(child, `${path}.children[${index}]`, id));
  }

  visit(root, 'root');
  return nodes;
}

function readText(value: unknown, max: number, path: string): string {
  if (typeof value !== 'string') fail(path, '文字列で指定してください');
  if (!withinTextLimit(value, max)) fail(path, `${max}文字以内にしてください`);
  return value;
}

function readTitle(value: unknown, path: string): string {
  const title = readText(value, DRAFT_LIMITS.label, path).trim();
  if (!title) fail(path, '1文字以上入力してください');
  return title;
}

function readMarkdown(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, '文字列で指定してください');
  if (utf8Bytes(value) > DRAFT_LIMITS.markdownBytes) fail(path, `UTF-8で${DRAFT_LIMITS.markdownBytes}バイト以内にしてください`);
  return value;
}

function readSubitems(value: unknown, path: string): string[] {
  const items = readArray(value, path);
  if (items.length > DRAFT_LIMITS.subitems) fail(path, `${DRAFT_LIMITS.subitems}件以内にしてください`);
  return items.map((item, index) => readTitle(item, `${path}[${index}]`));
}

function readArray(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail(path, '配列で指定してください');
  return value;
}

function readEnum<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  const match = allowed.find((item) => item === value);
  if (match === undefined) fail(path, `${allowed.join(' / ')} のいずれかを指定してください`);
  return match;
}

function rejectUnknownFields(value: JsonObject, allowed: string[], prefix: string) {
  const unknown = Object.keys(value).find((key) => !allowed.includes(key));
  if (unknown !== undefined) fail(`${prefix}${unknown}`, 'ここでは使えない項目です');
}

function optional<T>(value: unknown, read: (value: unknown) => T): T | undefined {
  return value === undefined ? undefined : read(value);
}

function defined<T extends object>(fields: T): Partial<T> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>;
}

function fail(path: string, message: string): never {
  throw new TreeImportError(`${path}: ${message}`);
}
