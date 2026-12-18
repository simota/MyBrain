import { DEFAULT_PROMPT_ACTION_ID } from '../data/constants';
import type { IdeaNode, LocalIdeaMapDraft } from '../domain/types';
import { getDesktopRuntimeConfig } from './desktopRuntime';
import { createdByValues, draftFitsRequest, nodeTypes, tones } from '../domain/draftValidation';
import { canvasPercent, parseNodePosition } from '../domain/nodePosition';
import { isJsonObject } from '../domain/draftJson';
import { emptyMarkdownContent } from '../domain/markdownContent';

const DEFAULT_BROWSER_API_BASE_URL = 'http://localhost:8787';
const DEFAULT_LOCAL_SUBJECT = 'local|default';

export interface RemoteMapRef {
  mapId: string;
  revision?: number;
}

export interface RemoteMapSummary {
  id: string;
  importId?: string;
  title: string;
  revision: number;
  updatedAt: string;
}

export type PersistenceListResult = { status: 'ok'; maps: RemoteMapSummary[] } | { status: 'unavailable' };
export type PersistenceLoadResult = { status: 'ok'; draft: LocalIdeaMapDraft; remote: RemoteMapRef; updatedAt?: string } | { status: 'not_found' | 'unavailable' };
export type PersistenceSyncResult = { status: 'ok'; remote: RemoteMapRef } | { status: 'conflict' | 'not_found' | 'invalid' | 'too_large' | 'unavailable' };
export type PersistenceMutationResult = { status: 'ok' } | { status: 'unavailable' };
export type PersistenceCreateResult = { status: 'ok'; map: RemoteMapSummary } | { status: 'unavailable' };

export interface CurrentMapContextInput {
  sessionId?: string;
  mapId: string;
  revision?: number;
  title: string;
  selectedNodeId: string;
  selectedNodeLabel: string;
  selectedNodeDescription?: string;
  selectedNodeMarkdownBody?: string;
  selectedNodePosition?: IdeaNode['position'];
  nodeCount: number;
  updatedAt: string;
}

export interface MapChangeEvent {
  type: 'maps_changed';
  id: number;
  reason: string;
  map_id?: string;
  revision?: number;
}

// The persisted draft shape is a domain type; re-exported here for existing importers.
export type { LocalIdeaMapDraft } from '../domain/types';

export interface PersistenceClient {
  listMaps(): Promise<PersistenceListResult>;
  getMap(input: { mapId: string }): Promise<PersistenceLoadResult>;
  createMap(input: { title: string }): Promise<PersistenceCreateResult>;
  importLocalDraft(input: { draft: unknown; importId?: string }): Promise<PersistenceSyncResult>;
  saveMap(input: { mapId: string; draft: unknown; expectedRevision?: number; requestId?: string }): Promise<PersistenceSyncResult>;
  deleteMap(input: { mapId: string }): Promise<PersistenceMutationResult>;
  setCurrentMapContext(input: CurrentMapContextInput): Promise<PersistenceMutationResult>;
  clearCurrentMapContext?(input: { sessionId: string }): Promise<PersistenceMutationResult>;
  subscribeMapChanges(onChange: (event: MapChangeEvent) => void): () => void;
}

export type AuthTokenProvider = () => string | null | Promise<string | null>;
let configuredAuthTokenProvider: AuthTokenProvider | null = null;
// Workspace instances share ordering, including an old workspace's exit and the next one's entry.
let desktopContextWrites: Promise<unknown> = Promise.resolve();
let desktopContextGeneration = 0;

export function getLocalPersistenceSubject(): string {
  return DEFAULT_LOCAL_SUBJECT;
}

/**
 * The Bearer token for REST calls, first match wins: the desktop shell's per-launch token (desktop
 * mode only, and then nothing else), the provider set with `configurePersistenceAuthTokenProvider`,
 * then `VITE_IDEAMAP_DEV_AUTH_TOKEN`. `null` sends no Authorization header.
 */
export async function resolveApiAuthToken(): Promise<string | null> {
  const desktop = getDesktopRuntimeConfig();
  if (desktop?.desktopMode) return desktop.apiToken ?? null;
  const configuredToken = (await configuredAuthTokenProvider?.())?.trim();
  if (configuredToken) return configuredToken;

  return devAuthTokenFromBuild();
}

// Baked into the bundle at build time, so it is for local development only (README).
function devAuthTokenFromBuild(): string | null {
  const devToken = import.meta.env.VITE_IDEAMAP_DEV_AUTH_TOKEN?.trim();
  return devToken || null;
}

export function configurePersistenceAuthTokenProvider(provider: AuthTokenProvider | null) {
  configuredAuthTokenProvider = provider;
}

export function resolvePersistenceBaseUrl(): string {
  const desktopConfig = getDesktopRuntimeConfig();
  if (desktopConfig?.desktopMode) return desktopConfig.apiBaseUrl?.trim() || '';
  return import.meta.env.VITE_API_BASE_URL?.trim() || DEFAULT_BROWSER_API_BASE_URL;
}

function importedMapRef(value: unknown): RemoteMapRef | null {
  if (!isJsonObject(value) || typeof value.map_id !== 'string') return null;
  return { mapId: value.map_id, ...(typeof value.revision === 'number' ? { revision: value.revision } : {}) };
}

function savedMapRef(value: unknown): RemoteMapRef | null {
  if (!isJsonObject(value) || !isJsonObject(value.map) || typeof value.map.id !== 'string') return null;
  return { mapId: value.map.id, ...(typeof value.map.revision === 'number' ? { revision: value.map.revision } : {}) };
}

function remoteMapSummary(value: unknown): RemoteMapSummary | null {
  if (!isJsonObject(value) || typeof value.id !== 'string' || typeof value.title !== 'string') return null;
  return {
    id: value.id,
    ...(typeof value.import_client_id === 'string' ? { importId: value.import_client_id } : {}),
    title: value.title,
    revision: typeof value.revision === 'number' ? value.revision : 0,
    updatedAt: typeof value.updated_at === 'string' ? value.updated_at : new Date().toISOString(),
  };
}

function remoteMapSummaryEnvelope(value: unknown): RemoteMapSummary | null {
  if (isJsonObject(value) && isJsonObject(value.map)) return remoteMapSummary(value.map);
  return remoteMapSummary(value);
}

function remoteMapSummaries(value: unknown): RemoteMapSummary[] | null {
  if (!isJsonObject(value) || !Array.isArray(value.maps)) return null;
  return value.maps.flatMap((item) => remoteMapSummary(item) ?? []);
}


function stringValue(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function numberValue(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && allowed.includes(value.toLowerCase() as T)
    ? value.toLowerCase() as T
    : fallback;
}

function nodeMarkdownContent(value: unknown): IdeaNode['markdownContent'] | undefined {
  if (!isJsonObject(value) || typeof value.body !== 'string') return undefined;
  return {
    body: value.body,
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : new Date().toISOString(),
  };
}

function nodeUiMetadata(value: unknown): Pick<IdeaNode, 'displayLabel' | 'tone' | 'icon' | 'subitems'> {
  if (!isJsonObject(value)) return {};
  return {
    ...(typeof value.displayLabel === 'string' ? { displayLabel: value.displayLabel } : {}),
    ...(typeof value.tone === 'string' && (tones as string[]).includes(value.tone) ? { tone: value.tone as IdeaNode['tone'] } : {}),
    ...(typeof value.icon === 'string' ? { icon: value.icon } : {}),
    ...(Array.isArray(value.subitems) ? { subitems: value.subitems.filter((item): item is string => typeof item === 'string') } : {}),
  };
}

// Rows without a stored position (written before positions were kept whole) fall back to the
// numeric columns, which hold the same canvas percentages.
function columnPosition(node: Record<string, unknown>): IdeaNode['position'] {
  return {
    left: canvasPercent(numberValue(node.position_x, 50)) ?? '50%',
    top: canvasPercent(numberValue(node.position_y, 10)) ?? '10%',
  };
}

function persistedMapDraft(value: unknown): PersistenceLoadResult | null {
  if (!isJsonObject(value) || !isJsonObject(value.map) || typeof value.map.id !== 'string') return null;
  const map = value.map;
  const mapId = String(map.id);
  const rawNodes = Array.isArray(value.nodes) ? value.nodes.filter(isJsonObject) : [];
  const rawEdges = Array.isArray(value.edges) ? value.edges.filter(isJsonObject) : [];
  const rawComments = Array.isArray(value.node_comments) ? value.node_comments.filter(isJsonObject) : [];
  const idsByDbId = new Map(rawNodes.map((node) => [stringValue(node.id), stringValue(node.local_id, stringValue(node.id))]));

  const nodes: IdeaNode[] = rawNodes.map((node, index) => {
    const id = stringValue(node.local_id, stringValue(node.id, `remote-node-${index}`));
    const parentId = idsByDbId.get(stringValue(node.parent_id));
    // The workspace gives every node a body (empty when absent), so the loaded draft must too:
    // otherwise opening the map alone differs from the acknowledged draft and re-saves it.
    const markdownContent = nodeMarkdownContent(node.rich_content_json) ?? emptyMarkdownContent();
    const uiMetadata = nodeUiMetadata(node.rich_content_json);
    return {
      id,
      label: stringValue(node.label, 'Untitled node'),
      ...uiMetadata,
      type: enumValue(node.type, nodeTypes, 'idea'),
      description: stringValue(node.description),
      position: (isJsonObject(node.rich_content_json) && parseNodePosition(node.rich_content_json.position)) || columnPosition(node),
      ...(parentId ? { parentId } : {}),
      createdBy: enumValue(node.created_by, createdByValues, 'user'),
      markdownContent,
    };
  });

  if (nodes.length === 0) {
    nodes.push({
      id: 'root',
      label: stringValue(map.title, 'Untitled map'),
      type: 'root',
      description: '',
      position: { left: '50%', top: '10%' },
      createdBy: 'user',
      markdownContent: emptyMarkdownContent(),
    });
  }

  const nodeIds = new Set(nodes.map((node) => node.id));
  const selectedNodeId = idsByDbId.get(stringValue(map.selected_node_id)) ?? nodes[0]?.id ?? 'root';
  const draft: LocalIdeaMapDraft = {
    version: 1,
    hasStarted: true,
    theme: stringValue(map.title, 'Untitled map'),
    nodes,
    connections: rawEdges.flatMap((edge, index) => {
      const sourceNodeId = idsByDbId.get(stringValue(edge.source_node_id));
      const targetNodeId = idsByDbId.get(stringValue(edge.target_node_id));
      return sourceNodeId && targetNodeId
        ? [{ id: stringValue(edge.local_id, stringValue(edge.id, `remote-edge-${index}`)), sourceNodeId, targetNodeId, kind: 'custom' as const }]
        : [];
    }),
    nodeComments: rawComments.flatMap((comment, index) => {
      const nodeId = idsByDbId.get(stringValue(comment.node_id));
      return nodeId && nodeIds.has(nodeId)
        ? [{
          id: stringValue(comment.local_id, stringValue(comment.id, `remote-comment-${index}`)),
          nodeId,
          body: stringValue(comment.body),
          commenterLabel: stringValue(comment.commenter_label, 'MCP'),
          createdAtLabel: stringValue(comment.created_at_label, stringValue(comment.created_at, new Date().toISOString())),
          createdAt: stringValue(comment.created_at, new Date().toISOString()),
          scope: stringValue(comment.scope, 'mcp'),
          createdBy: enumValue(comment.created_by, createdByValues, 'user'),
        }]
        : [];
    }),
    selectedNodeId: nodeIds.has(selectedNodeId) ? selectedNodeId : nodes[0]?.id ?? 'root',
    selectedPromptActionId: stringValue(map.selected_prompt_action_id, DEFAULT_PROMPT_ACTION_ID) as LocalIdeaMapDraft['selectedPromptActionId'],
  };

  return {
    status: 'ok',
    draft,
    remote: { mapId, ...(typeof map.revision === 'number' ? { revision: map.revision } : {}) },
    ...(typeof map.updated_at === 'string' ? { updatedAt: map.updated_at } : {}),
  };
}

export class HttpPersistenceClient implements PersistenceClient {
  constructor(
    private readonly baseUrl: string,
    private readonly subjectProvider: () => string = getLocalPersistenceSubject,
    private readonly tokenProvider: AuthTokenProvider = resolveApiAuthToken,
  ) {}

  async listMaps(): Promise<PersistenceListResult> {
    const response = await this.request('/v1/maps', { method: 'GET' });
    if (!response?.ok) return { status: 'unavailable' };

    const maps = remoteMapSummaries(await response.json());
    return maps ? { status: 'ok', maps } : { status: 'unavailable' };
  }

  async getMap(input: { mapId: string }): Promise<PersistenceLoadResult> {
    const response = await this.request(`/v1/maps/${encodeURIComponent(input.mapId)}`, { method: 'GET' });
    if (response?.status === 404) return await this.confirmedMissing(input.mapId) ? { status: 'not_found' } : { status: 'unavailable' };
    if (!response?.ok) return { status: 'unavailable' };

    return persistedMapDraft(await response.json()) ?? { status: 'unavailable' };
  }

  // A 404 alone also comes from a wrong base URL or a proxy without the route, and treating that as a
  // deletion would offer to discard edits for a map that still exists. Only a map list that loads and
  // leaves the map out says it is gone.
  private async confirmedMissing(mapId: string): Promise<boolean> {
    const listed = await this.listMaps().catch(() => null);
    return listed?.status === 'ok' && !listed.maps.some((map) => map.id === mapId);
  }

  async createMap(input: { title: string }): Promise<PersistenceCreateResult> {
    const response = await this.request('/v1/maps', {
      method: 'POST',
      body: JSON.stringify({
        title: input.title,
      }),
    });
    if (!response?.ok) return { status: 'unavailable' };

    const map = remoteMapSummaryEnvelope(await response.json());
    return map ? { status: 'ok', map } : { status: 'unavailable' };
  }

  async importLocalDraft(input: { draft: unknown; importId?: string }): Promise<PersistenceSyncResult> {
    if (!draftFitsRequest(input.draft)) return { status: 'too_large' };
    const response = await this.request('/v1/maps:import-local-draft', {
      method: 'POST',
      body: JSON.stringify({
        draft: input.draft,
        ...(input.importId ? { import_id: input.importId } : {}),
      }),
    });
    if (!response?.ok) return syncFailure(response);

    const remote = importedMapRef(await response.json());
    return remote ? { status: 'ok', remote } : { status: 'unavailable' };
  }

  async saveMap(input: { mapId: string; draft: unknown; expectedRevision?: number; requestId?: string }): Promise<PersistenceSyncResult> {
    if (!draftFitsRequest(input.draft)) return { status: 'too_large' };
    const response = await this.request(`/v1/maps/${encodeURIComponent(input.mapId)}`, {
      method: 'PUT',
      body: JSON.stringify({
        draft: input.draft,
        ...(typeof input.expectedRevision === 'number' ? { expected_revision: input.expectedRevision } : {}),
        ...(input.requestId ? { request_id: input.requestId } : {}),
      }),
    });
    if (response?.status === 404) return await this.confirmedMissing(input.mapId) ? { status: 'not_found' } : { status: 'unavailable' };
    if (!response?.ok) return syncFailure(response);

    const remote = savedMapRef(await response.json());
    return remote ? { status: 'ok', remote } : { status: 'unavailable' };
  }

  async deleteMap(input: { mapId: string }): Promise<PersistenceMutationResult> {
    const response = await this.request(`/v1/maps/${encodeURIComponent(input.mapId)}`, {
      method: 'DELETE',
    });
    return response?.ok || response?.status === 404 ? { status: 'ok' } : { status: 'unavailable' };
  }

  async setCurrentMapContext(input: CurrentMapContextInput): Promise<PersistenceMutationResult> {
    return this.writeCurrentMapContext('PUT', input);
  }

  async clearCurrentMapContext(input: { sessionId: string }): Promise<PersistenceMutationResult> {
    return this.writeCurrentMapContext('DELETE', input);
  }

  private writeCurrentMapContext(method: string, input: unknown): Promise<PersistenceMutationResult> {
    const generation = ++desktopContextGeneration;
    const write = desktopContextWrites.catch(() => {}).then(async (): Promise<PersistenceMutationResult> => {
      if (generation !== desktopContextGeneration) return { status: 'ok' };
      const response = await this.request('/v1/desktop/current-map-context', { method, body: JSON.stringify(input) });
      return response?.ok ? { status: 'ok' } : { status: 'unavailable' };
    });
    desktopContextWrites = write;
    return write;
  }

  subscribeMapChanges(onChange: (event: MapChangeEvent) => void): () => void {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const connect = async () => {
      try {
        const response = await this.request('/v1/maps/events', { method: 'GET', signal: controller.signal, headers: { Accept: 'text/event-stream' } });
        if (!response?.ok || !response.body || controller.signal.aborted || !response.headers.get('Content-Type')?.includes('text/event-stream')) return;
        reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '', name = '', data: string[] = [];
        while (!controller.signal.aborted) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer += decoder.decode(chunk.value, { stream: true });
          if (buffer.length > 262_144) break;
          let newline: number;
          while ((newline = buffer.indexOf('\n')) !== -1) {
            const line = buffer.slice(0, newline).replace(/\r$/, '');
            buffer = buffer.slice(newline + 1);
            if (!line) {
              if (name === 'maps_changed' && data.length) onChange(mapChangeEventFromMessage(new MessageEvent(name, { data: data.join('\n') })));
              name = ''; data = [];
            } else if (line.startsWith('event:')) name = line.slice(6).trim();
            else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
          }
        }
      } catch {
        // Reconnect with freshly resolved authentication after a dropped stream.
      } finally {
        await reader?.cancel().catch(() => {});
        reader = undefined;
        if (!controller.signal.aborted) timer = setTimeout(() => { void connect(); }, 3000);
      }
    };
    void connect();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
      void reader?.cancel().catch(() => {});
    };
  }

  private async request(path: string, init: RequestInit) {
    const token = (await this.tokenProvider())?.trim();
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...Object.fromEntries(new Headers(init.headers)) };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    } else {
      headers['x-ideamap-subject'] = this.subjectProvider();
    }

    try {
      return await fetch(`${this.baseUrl.replace(/\/$/, '')}${path}`, {
        ...init,
        signal: init.signal ?? AbortSignal.timeout(15_000),
        headers,
      });
    } catch (_error: unknown) {
      return null;
    }
  }
}

function syncFailure(response: Response | null): PersistenceSyncResult {
  if (response?.status === 409) return { status: 'conflict' };
  if (response?.status === 413) return { status: 'too_large' };
  if (response?.status === 400 || response?.status === 422) return { status: 'invalid' };
  return { status: 'unavailable' };
}

function mapChangeEventFromMessage(event: Event): MapChangeEvent {
  if (event instanceof MessageEvent && typeof event.data === 'string') {
    try {
      const parsed: unknown = JSON.parse(event.data);
      if (isJsonObject(parsed) && parsed.type === 'maps_changed' && typeof parsed.reason === 'string') {
        return {
          type: 'maps_changed',
          id: typeof parsed.id === 'number' ? parsed.id : 0,
          reason: parsed.reason,
          ...(typeof parsed.map_id === 'string' ? { map_id: parsed.map_id } : {}),
          ...(typeof parsed.revision === 'number' ? { revision: parsed.revision } : {}),
        };
      }
    } catch (_error: unknown) {
      // Fall through to a non-sensitive generic event.
    }
  }

  return { type: 'maps_changed', id: 0, reason: 'unknown' };
}

export function createPersistenceClient(
  baseUrl = resolvePersistenceBaseUrl(),
): PersistenceClient | null {
  return baseUrl ? new HttpPersistenceClient(baseUrl) : null;
}
