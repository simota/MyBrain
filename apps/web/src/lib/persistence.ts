import type { GhostSuggestion, IdeaNode, MindMapConnection, Mode, NodeComment, NodeType } from '../domain/types';
import type { PromptActionId } from '../data/constants';

const LOCAL_SUBJECT_KEY = 'ideamap.persistence-subject.v1';
const AUTH_TOKEN_KEY = 'ideamap.auth-token.v1';

export interface RemoteMapRef {
  projectId: string;
  mapId: string;
}

export type PersistenceSyncResult = { status: 'ok'; remote: RemoteMapRef } | { status: 'unavailable' };
export type PersistenceRestoreResult = { status: 'ok'; maps: RestoredRemoteMap[] } | { status: 'unavailable' };
export type PersistenceMutationResult = { status: 'ok' } | { status: 'unavailable' };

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

export interface PersistenceClient {
  importLocalDraft(input: { draft: unknown; projectTitle: string }): Promise<PersistenceSyncResult>;
  saveMap(input: { mapId: string; draft: unknown; projectId?: string }): Promise<PersistenceSyncResult>;
  exportMap(input: { mapId: string }): Promise<PersistenceMutationResult>;
  restoreRemoteMaps(): Promise<PersistenceRestoreResult>;
}

export type AuthTokenProvider = () => string | null;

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

export function getBrowserAuthToken(): string | null {
  const storage = getStorage();
  const stored = storage?.getItem(AUTH_TOKEN_KEY)?.trim();
  if (stored) return stored;

  const devToken = import.meta.env.VITE_IDEAMAP_DEV_AUTH_TOKEN?.trim();
  return devToken || null;
}

function importedMapRef(value: unknown): RemoteMapRef | null {
  if (!isRecord(value) || typeof value.project_id !== 'string' || typeof value.map_id !== 'string') return null;
  return { projectId: value.project_id, mapId: value.map_id };
}

function savedMapRef(value: unknown, fallbackProjectId?: string): RemoteMapRef | null {
  if (!isRecord(value) || !isRecord(value.map) || typeof value.map.id !== 'string') return null;
  const projectId = typeof value.map.project_id === 'string' ? value.map.project_id : fallbackProjectId;
  return projectId ? { projectId, mapId: value.map.id } : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function dbModeToLocal(value: unknown): Mode {
  switch (value) {
    case 'DIVERGENCE':
      return '発散';
    case 'EVALUATION':
      return '評価';
    case 'VALIDATION':
      return '検証';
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

function confidence(value: unknown): IdeaNode['confidence'] {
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

function toLocalDraft(value: unknown): RestoredRemoteMap | null {
  if (!isRecord(value) || !isRecord(value.map) || !Array.isArray(value.nodes)) return null;
  const mapId = asString(value.map.id);
  const projectId = asString(value.map.project_id);
  const title = asString(value.map.title);
  if (!mapId || !projectId || !title) return null;

  const nodes = value.nodes.flatMap((item): IdeaNode[] => {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.label !== 'string') return [];
    const description = asString(item.description) ?? '';
    return [{
      id: item.id,
      label: item.label,
      type: nodeType(item.type),
      state: nodeState(item.state),
      ...(description ? { description } : {}),
      position: { left: toPercent(item.position_x), top: toPercent(item.position_y) },
      ...(typeof item.parent_id === 'string' ? { parentId: item.parent_id } : {}),
      createdBy: createdBy(item.created_by),
      confidence: confidence(item.confidence),
      evidenceLevel: evidenceLevel(item.evidence_level),
    }];
  });
  const nodeIds = new Set(nodes.map((node) => node.id));
  if (nodes.length === 0) return null;
  const requestedSelectedNodeId = asString(value.map.selected_node_id);
  const selectedNodeId = requestedSelectedNodeId && nodeIds.has(requestedSelectedNodeId) ? requestedSelectedNodeId : nodes[0].id;

  const connections = Array.isArray(value.edges)
    ? value.edges.flatMap((item): MindMapConnection[] => {
      if (!isRecord(item) || typeof item.id !== 'string' || typeof item.source_node_id !== 'string' || typeof item.target_node_id !== 'string') return [];
      return [{ id: item.id, sourceNodeId: item.source_node_id, targetNodeId: item.target_node_id, kind: 'custom' }];
    })
    : [];
  const ghosts = Array.isArray(value.suggestions) ? value.suggestions.flatMap((item): GhostSuggestion[] => {
    if (!isRecord(item) || !Array.isArray(item.suggested_nodes_json)) return [];
    const parentId = typeof item.source_node_id === 'string' ? item.source_node_id : selectedNodeId;
    if (!nodeIds.has(parentId)) return [];
    return item.suggested_nodes_json.flatMap((candidate): GhostSuggestion[] => {
      if (!isRecord(candidate) || typeof candidate.id !== 'string' || typeof candidate.label !== 'string') return [];
      return [{
        id: candidate.id,
        label: candidate.label,
        type: ghostType(candidate.type),
        reason: asString(candidate.reason) ?? '',
        position: ghostPosition(candidate.position),
        parentId,
      }];
    });
  }) : [];
  const nodeComments = Array.isArray(value.node_comments) ? value.node_comments.flatMap((item): NodeComment[] => {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.node_id !== 'string' || typeof item.body !== 'string') return [];
    return [{ id: item.id, nodeId: item.node_id, body: item.body, commenterLabel: 'Local teammate', createdAtLabel: 'DB復元', scope: 'local_mock' }];
  }) : [];

  return {
    remote: { projectId, mapId },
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

  async importLocalDraft(input: { draft: unknown; projectTitle: string }): Promise<PersistenceSyncResult> {
    const response = await this.request('/v1/maps:import-local-draft', {
      method: 'POST',
      body: JSON.stringify({ draft: input.draft, projectTitle: input.projectTitle }),
    });
    if (!response.ok) return { status: 'unavailable' };

    const remote = importedMapRef(await response.json());
    return remote ? { status: 'ok', remote } : { status: 'unavailable' };
  }

  async saveMap(input: { mapId: string; draft: unknown; projectId?: string }): Promise<PersistenceSyncResult> {
    const response = await this.request(`/v1/maps/${encodeURIComponent(input.mapId)}`, {
      method: 'PUT',
      body: JSON.stringify({ draft: input.draft }),
    });
    if (!response.ok) return { status: 'unavailable' };

    const remote = savedMapRef(await response.json(), input.projectId);
    return remote ? { status: 'ok', remote } : { status: 'unavailable' };
  }

  async exportMap(input: { mapId: string }): Promise<PersistenceMutationResult> {
    const response = await this.request(`/v1/maps/${encodeURIComponent(input.mapId)}/export`, {
      method: 'GET',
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

  private request(path: string, init: RequestInit) {
    const token = this.tokenProvider()?.trim();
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
