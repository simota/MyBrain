import type { GhostSuggestion, IdeaNode, MindMapConnection, Mode, NodeComment } from '../domain/types';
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

export interface PersistenceClient {
  importLocalDraft(input: { draft: unknown; projectTitle: string; importId?: string }): Promise<PersistenceSyncResult>;
  saveMap(input: { mapId: string; draft: unknown; projectId?: string; expectedRevision?: number }): Promise<PersistenceSyncResult>;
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
