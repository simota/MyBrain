import type { Confidence, GhostSuggestion, HypothesisSnapshot, IdeaNode, MindMapConnection, Mode, NodeComment, NodeType } from '../domain/types';
import type { PromptActionId } from '../data/constants';
import { normalizeGhostInitialMarkdown, normalizeNodeMarkdownContent } from '../domain/nodeContent';

const LOCAL_SUBJECT_KEY = 'ideamap.persistence-subject.v1';
const AUTH_TOKEN_KEY = 'ideamap.auth-token.v1';

export interface RemoteMapRef {
  projectId: string;
  mapId: string;
  revision?: number;
}

export type PersistenceSyncResult = { status: 'ok'; remote: RemoteMapRef } | { status: 'conflict' } | { status: 'unavailable' };
export type PersistenceRestoreResult = { status: 'ok'; maps: RestoredRemoteMap[] } | { status: 'unavailable' };
export type PersistenceMutationResult = { status: 'ok' } | { status: 'unavailable' };
export type PersistenceListExportsResult = { status: 'ok'; exports: ExportHistoryEntry[] } | { status: 'unavailable' };
export type PersistenceListValidationLogsResult = { status: 'ok'; logs: ValidationLogHistoryEntry[] } | { status: 'unavailable' };
export type PersistenceListHypothesisSnapshotsResult = { status: 'ok'; snapshots: HypothesisHistoryEntry[] } | { status: 'unavailable' };

export interface LocalIdeaMapDraft {
  version: 1;
  hasStarted: boolean;
  theme: string;
  mode: Mode;
  nodes: IdeaNode[];
  connections: MindMapConnection[];
  ghosts: GhostSuggestion[];
  nodeComments: NodeComment[];
  selectedNodeId: string;
  selectedPromptActionId: PromptActionId;
}

export interface RestoredRemoteMap {
  remote: RemoteMapRef;
  title: string;
  nodeCount: number;
  updatedAt: number;
  draft: LocalIdeaMapDraft;
}

export interface ExportHistoryEntry {
  id: string;
  mapId: string;
  format: string;
  title: string;
  createdAt: string;
}

export interface DeletedRemoteMap {
  remote: RemoteMapRef;
  title: string;
  updatedAt: number;
}

export interface ValidationLogHistoryEntry {
  id: string;
  mapId: string;
  nodeId: string | null;
  nodeLocalId: string | null;
  body: string;
  target: string;
  createdAt: string;
}

export interface HypothesisHistoryEntry {
  id: string;
  mapId: string;
  nodeId: string | null;
  nodeLocalId: string | null;
  hypothesis: HypothesisSnapshot;
  revenue: string;
  createdAt: string;
}

export interface PersistenceClient {
  importLocalDraft(input: { draft: unknown; projectTitle: string; importId?: string }): Promise<PersistenceSyncResult>;
  saveMap(input: { mapId: string; draft: unknown; projectId?: string; expectedRevision?: number }): Promise<PersistenceSyncResult>;
  saveHypothesisSnapshot(input: { mapId: string; nodeId?: string | null; localNodeId?: string; hypothesis: HypothesisSnapshot }): Promise<PersistenceMutationResult>;
  recordValidationLog(input: { mapId: string; nodeId?: string | null; localNodeId?: string; target: string; resultSummary: string }): Promise<PersistenceMutationResult>;
  listValidationLogs(input: { mapId: string }): Promise<PersistenceListValidationLogsResult>;
  listHypothesisSnapshots(input: { mapId: string }): Promise<PersistenceListHypothesisSnapshotsResult>;
  exportMap(input: { mapId: string }): Promise<PersistenceMutationResult>;
  listExports(input: { mapId: string }): Promise<PersistenceListExportsResult>;
  deleteMap(input: { mapId: string }): Promise<PersistenceMutationResult>;
  listDeletedMaps(): Promise<{ status: 'ok'; maps: DeletedRemoteMap[] } | { status: 'unavailable' }>;
  restoreMap(input: { mapId: string }): Promise<PersistenceMutationResult>;
  purgeDeletedMaps(input: { before?: string }): Promise<PersistenceMutationResult>;
  restoreRemoteMaps(): Promise<PersistenceRestoreResult>;
}

export type AuthTokenProvider = () => string | null | Promise<string | null>;
let configuredAuthTokenProvider: AuthTokenProvider | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch (_error: unknown) {
    return null;
  }
}

export function getLocalPersistenceSubject(): string {
  const storage = getStorage();
  const existing = storage?.getItem(LOCAL_SUBJECT_KEY);
  if (existing) return existing;

  const cryptoApi = typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  const subject = `local-${cryptoApi?.randomUUID?.() ?? Date.now().toString(36)}`;
  storage?.setItem(LOCAL_SUBJECT_KEY, subject);
  return subject;
}

export async function getBrowserAuthToken(): Promise<string | null> {
  const configuredToken = (await configuredAuthTokenProvider?.())?.trim();
  if (configuredToken) return configuredToken;

  return getStoredBrowserAuthToken();
}

export function getStoredBrowserAuthToken(): string | null {
  const storage = getStorage();
  const stored = storage?.getItem(AUTH_TOKEN_KEY)?.trim();
  if (stored) return stored;

  const devToken = import.meta.env.VITE_IDEAMAP_DEV_AUTH_TOKEN?.trim();
  return devToken || null;
}

export function configurePersistenceAuthTokenProvider(provider: AuthTokenProvider | null) {
  configuredAuthTokenProvider = provider;
}

function importedMapRef(value: unknown): RemoteMapRef | null {
  if (!isRecord(value) || typeof value.project_id !== 'string' || typeof value.map_id !== 'string') return null;
  return { projectId: value.project_id, mapId: value.map_id, ...(typeof value.revision === 'number' ? { revision: value.revision } : {}) };
}

function savedMapRef(value: unknown, fallbackProjectId?: string): RemoteMapRef | null {
  if (!isRecord(value) || !isRecord(value.map) || typeof value.map.id !== 'string') return null;
  const projectId = typeof value.map.project_id === 'string' ? value.map.project_id : fallbackProjectId;
  return projectId ? { projectId, mapId: value.map.id, ...(typeof value.map.revision === 'number' ? { revision: value.map.revision } : {}) } : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asLocalId(value: Record<string, unknown>): string | null {
  return asString(value.local_id) ?? asString(value.id);
}

function remoteMarkdownContent(value: unknown): IdeaNode['markdownContent'] | undefined {
  if (!isRecord(value) || typeof value.body !== 'string') return undefined;
  return {
    body: value.body,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : typeof value.updated_at === 'string' ? value.updated_at : new Date().toISOString(),
  };
}

function dbModeToLocal(value: unknown): Mode {
  switch (value) {
    case 'DIVERGENCE':
      return '発散';
    case 'EVALUATION':
      return '評価';
    case 'VALIDATION':
      return '実験';
    case 'DEEP_DIVE':
    default:
      return '深掘り';
  }
}

function lowerEnum(value: unknown) {
  return typeof value === 'string' ? value.toLowerCase() : '';
}

function nodeType(value: unknown): NodeType {
  const normalized = lowerEnum(value);
  return normalized === 'root' || normalized === 'customer' || normalized === 'problem' || normalized === 'solution' ||
    normalized === 'revenue' || normalized === 'competitor' || normalized === 'risk' || normalized === 'mvp' ||
    normalized === 'learning'
    ? normalized
    : 'idea';
}

function nodeState(value: unknown): IdeaNode['state'] {
  const normalized = lowerEnum(value);
  return normalized === 'edited' || normalized === 'hypothesis' || normalized === 'validating' || normalized === 'learned' ||
    normalized === 'rejected' || normalized === 'focused'
    ? normalized
    : 'confirmed';
}

function createdBy(value: unknown): IdeaNode['createdBy'] {
  return lowerEnum(value) === 'ai' ? 'ai' : 'user';
}

function confidence(value: unknown): Confidence {
  const normalized = lowerEnum(value);
  return normalized === 'high' || normalized === 'medium' || normalized === 'low' ? normalized : 'unknown';
}

function evidenceLevel(value: unknown): IdeaNode['evidenceLevel'] {
  const normalized = lowerEnum(value);
  return normalized === 'interview' || normalized === 'landing_page' || normalized === 'paid_commitment' || normalized === 'none'
    ? normalized
    : 'assumption';
}

function ghostType(value: unknown): GhostSuggestion['type'] {
  const type = nodeType(value);
  return type === 'root' ? 'idea' : type;
}

function promptActionId(value: unknown): PromptActionId {
  const id = asString(value);
  return id === 'problem_frame' || id === 'solution_generation' || id === 'revenue_model' || id === 'competitor_scan' ||
    id === 'mvp_slice' || id === 'pricing_angle'
    ? id
    : 'customer_profile';
}

function toPercent(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? `${value}%` : '0%';
}

function ghostPosition(value: unknown): GhostSuggestion['position'] {
  if (!isRecord(value)) return { left: '0%', top: '0%' };
  return {
    ...(typeof value.left === 'string' || typeof value.left === 'number' ? { left: value.left } : {}),
    ...(typeof value.top === 'string' || typeof value.top === 'number' ? { top: value.top } : {}),
    ...(typeof value.right === 'string' || typeof value.right === 'number' ? { right: value.right } : {}),
    ...(typeof value.bottom === 'string' || typeof value.bottom === 'number' ? { bottom: value.bottom } : {}),
  };
}

function parseUpdatedAt(value: unknown) {
  const raw = asString(value);
  const parsed = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(parsed) ? parsed : Date.now();
}

function timestampLabel(value: unknown, fallback: string) {
  const raw = asString(value);
  if (!raw) return fallback;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return raw;
  return new Date(parsed).toISOString().slice(0, 16).replace('T', ' ');
}

function mapRemoteConfidence(value: Confidence): 'unknown' | 'low' | 'medium' | 'high' {
  return value;
}

function parseDeletedRemoteMap(value: unknown): DeletedRemoteMap | null {
  if (!isRecord(value) || typeof value.id !== 'string') return null;
  const projectId = asString(value.project_id);
  const title = asString(value.title);
  if (!projectId || !title) return null;
  return {
    remote: { projectId, mapId: value.id, ...(typeof value.revision === 'number' ? { revision: value.revision } : {}) },
    title,
    updatedAt: parseUpdatedAt(value.updated_at),
  };
}

function toLocalDraft(value: unknown): RestoredRemoteMap | null {
  if (!isRecord(value) || !isRecord(value.map) || !Array.isArray(value.nodes)) return null;
  const mapId = asString(value.map.id);
  const projectId = asString(value.map.project_id);
  const title = asString(value.map.title);
  if (!mapId || !projectId || !title) return null;
  const remoteRevision = typeof value.map.revision === 'number' ? value.map.revision : undefined;

  const dbToLocalNodeId = new Map<string, string>();
  if (Array.isArray(value.nodes)) {
    for (const item of value.nodes) {
      if (!isRecord(item) || typeof item.id !== 'string') continue;
      const localId = asLocalId(item);
      if (localId) dbToLocalNodeId.set(item.id, localId);
    }
  }

  const nodes = value.nodes.flatMap((item): IdeaNode[] => {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.label !== 'string') return [];
    const localId = asLocalId(item);
    if (!localId) return [];
    const description = asString(item.description) ?? '';
    const parentId = typeof item.parent_id === 'string' ? dbToLocalNodeId.get(item.parent_id) : undefined;
    const node: IdeaNode = {
      id: localId,
      label: item.label,
      type: nodeType(item.type),
      state: nodeState(item.state),
      ...(description ? { description } : {}),
      ...(remoteMarkdownContent(item.rich_content_json) ? { markdownContent: remoteMarkdownContent(item.rich_content_json) } : {}),
      position: { left: toPercent(item.position_x), top: toPercent(item.position_y) },
      ...(parentId ? { parentId } : {}),
      createdBy: createdBy(item.created_by),
      confidence: confidence(item.confidence),
      evidenceLevel: evidenceLevel(item.evidence_level),
    };
    return [{ ...node, markdownContent: normalizeNodeMarkdownContent(node) }];
  });
  const nodeIds = new Set(nodes.map((node) => node.id));
  if (nodes.length === 0) return null;
  const requestedSelectedNodeId = asString(value.map.selected_node_id);
  const selectedNodeId = requestedSelectedNodeId && dbToLocalNodeId.get(requestedSelectedNodeId) && nodeIds.has(dbToLocalNodeId.get(requestedSelectedNodeId) as string)
    ? dbToLocalNodeId.get(requestedSelectedNodeId) as string
    : nodes[0].id;

  const connections = Array.isArray(value.edges)
    ? value.edges.flatMap((item): MindMapConnection[] => {
      if (!isRecord(item) || typeof item.id !== 'string' || typeof item.source_node_id !== 'string' || typeof item.target_node_id !== 'string') return [];
      const sourceNodeId = dbToLocalNodeId.get(item.source_node_id);
      const targetNodeId = dbToLocalNodeId.get(item.target_node_id);
      if (!sourceNodeId || !targetNodeId) return [];
      return [{ id: asString(item.local_id) ?? item.id, sourceNodeId, targetNodeId, kind: 'custom' }];
    })
    : [];
  const ghosts = Array.isArray(value.suggestions) ? value.suggestions.flatMap((item): GhostSuggestion[] => {
    if (!isRecord(item) || !Array.isArray(item.suggested_nodes_json)) return [];
    const parentId = typeof item.source_node_id === 'string' ? dbToLocalNodeId.get(item.source_node_id) ?? selectedNodeId : selectedNodeId;
    if (!nodeIds.has(parentId)) return [];
    return item.suggested_nodes_json.flatMap((candidate): GhostSuggestion[] => {
      if (!isRecord(candidate) || typeof candidate.id !== 'string' || typeof candidate.label !== 'string') return [];
      const ghost: GhostSuggestion = {
        id: candidate.id,
        label: candidate.label,
        type: ghostType(candidate.type),
        reason: asString(candidate.reason) ?? '',
        position: ghostPosition(candidate.position),
        parentId,
        initialMarkdown: asString(candidate.initialMarkdown) ?? asString(candidate.initial_markdown) ?? '',
      };
      return [{ ...ghost, initialMarkdown: normalizeGhostInitialMarkdown(ghost) }];
    });
  }) : [];
  const nodeComments = Array.isArray(value.node_comments) ? value.node_comments.flatMap((item): NodeComment[] => {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.node_id !== 'string' || typeof item.body !== 'string') return [];
    const nodeId = dbToLocalNodeId.get(item.node_id);
    if (!nodeId) return [];
    return [{
      id: asString(item.local_id) ?? item.id,
      nodeId,
      body: item.body,
      commenterLabel: asString(item.commenter_label) ?? 'DBユーザー',
      createdAtLabel: timestampLabel(item.created_at, 'DB復元'),
      scope: asString(item.scope) ?? 'db_restored',
    }];
  }) : [];

  return {
    remote: { projectId, mapId, ...(remoteRevision ? { revision: remoteRevision } : {}) },
    title,
    nodeCount: nodes.length,
    updatedAt: parseUpdatedAt(value.map.updated_at),
    draft: {
      version: 1,
      hasStarted: true,
      theme: title,
      mode: dbModeToLocal(value.map.mode),
      nodes,
      connections,
      ghosts,
      nodeComments,
      selectedNodeId,
      selectedPromptActionId: promptActionId(value.map.selected_prompt_action_id),
    },
  };
}

export class HttpPersistenceClient implements PersistenceClient {
  constructor(
    private readonly baseUrl: string,
    private readonly subjectProvider: () => string = getLocalPersistenceSubject,
    private readonly tokenProvider: AuthTokenProvider = getBrowserAuthToken,
  ) {}

  async importLocalDraft(input: { draft: unknown; projectTitle: string; importId?: string }): Promise<PersistenceSyncResult> {
    const response = await this.request('/v1/maps:import-local-draft', {
      method: 'POST',
      body: JSON.stringify({
        draft: input.draft,
        projectTitle: input.projectTitle,
        ...(input.importId ? { import_id: input.importId } : {}),
      }),
    });
    if (!response.ok) return { status: 'unavailable' };

    const remote = importedMapRef(await response.json());
    return remote ? { status: 'ok', remote } : { status: 'unavailable' };
  }

  async saveMap(input: { mapId: string; draft: unknown; projectId?: string; expectedRevision?: number }): Promise<PersistenceSyncResult> {
    const response = await this.request(`/v1/maps/${encodeURIComponent(input.mapId)}`, {
      method: 'PUT',
      body: JSON.stringify({
        draft: input.draft,
        ...(typeof input.expectedRevision === 'number' ? { expected_revision: input.expectedRevision } : {}),
      }),
    });
    if (response.status === 409) return { status: 'conflict' };
    if (!response.ok) return { status: 'unavailable' };

    const remote = savedMapRef(await response.json(), input.projectId);
    return remote ? { status: 'ok', remote } : { status: 'unavailable' };
  }

  async saveHypothesisSnapshot(input: { mapId: string; nodeId?: string | null; localNodeId?: string; hypothesis: HypothesisSnapshot }): Promise<PersistenceMutationResult> {
    const response = await this.request(`/v1/maps/${encodeURIComponent(input.mapId)}/hypothesis-snapshots`, {
      method: 'POST',
      body: JSON.stringify({
        node_id: input.nodeId ?? null,
        ...(input.localNodeId ? { local_node_id: input.localNodeId } : {}),
        hypothesis: {
          who: input.hypothesis.who,
          problem: input.hypothesis.problem,
          solution: input.hypothesis.solution,
          revenue: '未設定',
          validation: input.hypothesis.validation,
          confidence: mapRemoteConfidence(input.hypothesis.confidence),
          open_questions: input.hypothesis.openQuestions,
        },
      }),
    });
    return response.ok ? { status: 'ok' } : { status: 'unavailable' };
  }

  async recordValidationLog(input: { mapId: string; nodeId?: string | null; localNodeId?: string; target: string; resultSummary: string }): Promise<PersistenceMutationResult> {
    const response = await this.request(`/v1/maps/${encodeURIComponent(input.mapId)}/validation-logs`, {
      method: 'POST',
      body: JSON.stringify({
        node_id: input.nodeId ?? null,
        ...(input.localNodeId ? { local_node_id: input.localNodeId } : {}),
        target: input.target,
        result_summary: input.resultSummary,
      }),
    });
    return response.ok ? { status: 'ok' } : { status: 'unavailable' };
  }

  async listValidationLogs(input: { mapId: string }): Promise<PersistenceListValidationLogsResult> {
    const response = await this.request(`/v1/maps/${encodeURIComponent(input.mapId)}/validation-logs`, { method: 'GET' });
    if (!response.ok) return { status: 'unavailable' };
    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body.logs)) return { status: 'unavailable' };
    return {
      status: 'ok',
      logs: body.logs.flatMap((item): ValidationLogHistoryEntry[] => {
        if (!isRecord(item) || typeof item.id !== 'string') return [];
        return [{
          id: item.id,
          mapId: asString(item.map_id) ?? input.mapId,
          nodeId: asString(item.node_id),
          nodeLocalId: asString(item.node_local_id),
          body: asString(item.result_summary) ?? '',
          target: asString(item.target) ?? '',
          createdAt: asString(item.created_at) ?? '',
        }];
      }),
    };
  }

  async listHypothesisSnapshots(input: { mapId: string }): Promise<PersistenceListHypothesisSnapshotsResult> {
    const response = await this.request(`/v1/maps/${encodeURIComponent(input.mapId)}/hypothesis-snapshots`, { method: 'GET' });
    if (!response.ok) return { status: 'unavailable' };
    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body.snapshots)) return { status: 'unavailable' };
    return {
      status: 'ok',
      snapshots: body.snapshots.flatMap((item): HypothesisHistoryEntry[] => {
        if (!isRecord(item) || typeof item.id !== 'string') return [];
        const openQuestions = Array.isArray(item.open_questions_json)
          ? item.open_questions_json.filter((question): question is string => typeof question === 'string')
          : [];
        return [{
          id: item.id,
          mapId: asString(item.map_id) ?? input.mapId,
          nodeId: asString(item.node_id),
          nodeLocalId: asString(item.node_local_id),
          revenue: asString(item.revenue) ?? '',
          createdAt: asString(item.created_at) ?? '',
          hypothesis: {
            who: asString(item.who) ?? '',
            problem: asString(item.problem) ?? '',
            solution: asString(item.solution) ?? '',
            validation: asString(item.validation) ?? '',
            confidence: confidence(item.confidence),
            openQuestions,
          },
        }];
      }),
    };
  }

  async exportMap(input: { mapId: string }): Promise<PersistenceMutationResult> {
    const response = await this.request(`/v1/maps/${encodeURIComponent(input.mapId)}/export`, {
      method: 'GET',
    });
    return response.ok ? { status: 'ok' } : { status: 'unavailable' };
  }

  async listExports(input: { mapId: string }): Promise<PersistenceListExportsResult> {
    const response = await this.request(`/v1/maps/${encodeURIComponent(input.mapId)}/exports`, {
      method: 'GET',
    });
    if (!response.ok) return { status: 'unavailable' };

    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body.exports)) return { status: 'unavailable' };

    return {
      status: 'ok',
      exports: body.exports.flatMap((item): ExportHistoryEntry[] => {
        if (!isRecord(item) || typeof item.id !== 'string') return [];
        return [{
          id: item.id,
          mapId: asString(item.map_id) ?? input.mapId,
          format: asString(item.format) ?? 'MARKDOWN',
          title: asString(item.title) ?? '',
          createdAt: asString(item.created_at) ?? '',
        }];
      }),
    };
  }

  async deleteMap(input: { mapId: string }): Promise<PersistenceMutationResult> {
    const response = await this.request(`/v1/maps/${encodeURIComponent(input.mapId)}`, {
      method: 'DELETE',
    });
    return response.ok ? { status: 'ok' } : { status: 'unavailable' };
  }

  async listDeletedMaps(): Promise<{ status: 'ok'; maps: DeletedRemoteMap[] } | { status: 'unavailable' }> {
    const response = await this.request('/v1/maps?deleted=only', { method: 'GET' });
    if (!response.ok) return { status: 'unavailable' };
    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body.maps)) return { status: 'unavailable' };
    return { status: 'ok', maps: body.maps.flatMap((item): DeletedRemoteMap[] => {
      const map = parseDeletedRemoteMap(item);
      return map ? [map] : [];
    }) };
  }

  async restoreMap(input: { mapId: string }): Promise<PersistenceMutationResult> {
    const response = await this.request(`/v1/maps/${encodeURIComponent(input.mapId)}/restore`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    return response.ok ? { status: 'ok' } : { status: 'unavailable' };
  }

  async purgeDeletedMaps(input: { before?: string }): Promise<PersistenceMutationResult> {
    const response = await this.request('/v1/maps:purge-deleted', {
      method: 'POST',
      body: JSON.stringify({ confirm: 'purge-deleted-maps', ...(input.before ? { before: input.before } : {}) }),
    });
    return response.ok ? { status: 'ok' } : { status: 'unavailable' };
  }

  async restoreRemoteMaps(): Promise<PersistenceRestoreResult> {
    const listResponse = await this.request('/v1/maps', { method: 'GET' });
    if (!listResponse.ok) return { status: 'unavailable' };

    const listBody: unknown = await listResponse.json();
    if (!isRecord(listBody) || !Array.isArray(listBody.maps)) return { status: 'unavailable' };

    const maps: RestoredRemoteMap[] = [];
    for (const map of listBody.maps) {
      if (!isRecord(map) || typeof map.id !== 'string') continue;
      const response = await this.request(`/v1/maps/${encodeURIComponent(map.id)}`, { method: 'GET' });
      if (!response.ok) continue;
      const restored = toLocalDraft(await response.json());
      if (restored) maps.push(restored);
    }

    return { status: 'ok', maps };
  }

  private async request(path: string, init: RequestInit) {
    const token = (await this.tokenProvider())?.trim();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    } else {
      headers['x-ideamap-subject'] = this.subjectProvider();
    }

    return fetch(`${this.baseUrl.replace(/\/$/, '')}${path}`, {
      ...init,
      headers,
    });
  }
}

export function createPersistenceClient(baseUrl = import.meta.env.VITE_API_BASE_URL): PersistenceClient | null {
  return baseUrl ? new HttpPersistenceClient(baseUrl) : null;
}
