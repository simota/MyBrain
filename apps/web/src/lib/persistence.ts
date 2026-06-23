const LOCAL_SUBJECT_KEY = 'ideamap.persistence-subject.v1';

export interface RemoteMapRef {
  projectId: string;
  mapId: string;
}

export type PersistenceSyncResult = { status: 'ok'; remote: RemoteMapRef } | { status: 'unavailable' };

export interface PersistenceClient {
  importLocalDraft(input: { draft: unknown; projectTitle: string }): Promise<PersistenceSyncResult>;
  saveMap(input: { mapId: string; draft: unknown; projectId?: string }): Promise<PersistenceSyncResult>;
}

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

function importedMapRef(value: unknown): RemoteMapRef | null {
  if (!isRecord(value) || typeof value.project_id !== 'string' || typeof value.map_id !== 'string') return null;
  return { projectId: value.project_id, mapId: value.map_id };
}

function savedMapRef(value: unknown, fallbackProjectId?: string): RemoteMapRef | null {
  if (!isRecord(value) || !isRecord(value.map) || typeof value.map.id !== 'string') return null;
  const projectId = typeof value.map.project_id === 'string' ? value.map.project_id : fallbackProjectId;
  return projectId ? { projectId, mapId: value.map.id } : null;
}

export class HttpPersistenceClient implements PersistenceClient {
  constructor(
    private readonly baseUrl: string,
    private readonly subjectProvider: () => string = getLocalPersistenceSubject,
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

  private request(path: string, init: RequestInit) {
    return fetch(`${this.baseUrl.replace(/\/$/, '')}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'x-ideamap-subject': this.subjectProvider(),
      },
    });
  }
}

export function createPersistenceClient(baseUrl = import.meta.env.VITE_API_BASE_URL): PersistenceClient | null {
  return baseUrl ? new HttpPersistenceClient(baseUrl) : null;
}
