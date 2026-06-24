import type { Confidence, GhostSuggestion, HypothesisSnapshot, IdeaNode, MindMapConnection, Mode, NodeComment } from '../domain/types';
import type { PromptActionId } from '../data/constants';

const LOCAL_SUBJECT_KEY = 'ideamap.persistence-subject.v1';
const AUTH_TOKEN_KEY = 'ideamap.auth-token.v1';
const DEFAULT_LOCAL_API_BASE_URL = 'http://localhost:8787';

export interface RemoteMapRef {
  projectId: string;
  mapId: string;
  revision?: number;
}

export type PersistenceSyncResult = { status: 'ok'; remote: RemoteMapRef } | { status: 'conflict' } | { status: 'unavailable' };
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

export interface ExportHistoryEntry {
  id: string;
  mapId: string;
  format: string;
  title: string;
  createdAt: string;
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

function lowerEnum(value: unknown) {
  return typeof value === 'string' ? value.toLowerCase() : '';
}

function confidence(value: unknown): Confidence {
  const normalized = lowerEnum(value);
  return normalized === 'high' || normalized === 'medium' || normalized === 'low' ? normalized : 'unknown';
}

function mapRemoteConfidence(value: Confidence): 'unknown' | 'low' | 'medium' | 'high' {
  return value;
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

export function createPersistenceClient(
  baseUrl = import.meta.env.VITE_API_BASE_URL?.trim() || DEFAULT_LOCAL_API_BASE_URL,
): PersistenceClient | null {
  return baseUrl ? new HttpPersistenceClient(baseUrl) : null;
}
