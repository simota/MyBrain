import { draftJson, isJsonObject } from '../domain/draftJson';
import { parseLocalIdeaMapDraft } from '../domain/draftValidation';
import { fromDelta, toDelta } from './draftDelta';
import type { SaveAttempt } from './mapSaveQueue';
import type { LocalIdeaMapDraft } from './persistence';

// One canvas in the local library index: the persisted record this storage reads and writes.
export interface CanvasIndexEntry {
  id: string;
  title: string;
  nodeCount: number;
  createdAt: number;
  updatedAt: number;
  remoteMapId?: string;
  remoteRevision?: number;
  syncedAt?: number;
  dirty?: boolean;
  deleted?: boolean;
  importDraft?: LocalIdeaMapDraft;
  saveAttempt?: SaveAttempt;
  recovery?: boolean;
  deletionComplete?: boolean;
}

const INDEX = 'ideamap.canvas-index.v1';
const PREFIX = 'ideamap.canvas-record.v2.';
const legacyKey = (id: string) => `ideamap.canvas.${id}.v1`;
export interface RecoveryDraft { id: string; title: string; raw: string; reason: string }
interface Snapshot { entry: CanvasIndexEntry; raw: string | null; previous?: string; writtenAt: number }

// Each write is an atomic, self-contained record. Only the observed predecessor is retired.
// Concurrent tabs therefore leave two recoverable branches instead of overwriting an index.
export class CanvasStorage {
  error: string | null = null;
  private heads = new Map<string, string>();
  // Off once space has run out: from then on the second copy of each map gives way to the first.
  private mirroring = true;
  private clock = 0;

  private failed() {
    this.error = '端末への保存に失敗しました。DBへの同期は継続します。閉じる前にJSONを保存してください。';
  }

  read() {
    const entries = new Map<string, CanvasIndexEntry>();
    const drafts = new Map<string, LocalIdeaMapDraft>();
    const recoveries: RecoveryDraft[] = [];
    const keys = new Map<string, string>();
    const snapshots = new Map<string, Snapshot>();
    const legacy = new Map<string, { entry: CanvasIndexEntry; raw: string | null }>();
    try {
      const indexRaw = localStorage.getItem(INDEX);
      if (indexRaw) {
        try {
          const index: unknown = JSON.parse(indexRaw);
          if (!isJsonObject(index) || !Array.isArray(index.canvases)) throw new Error('index shape');
          for (const value of index.canvases) {
            const entry = readEntry(value);
            if (entry) legacy.set(entry.id, { entry, raw: localStorage.getItem(legacyKey(entry.id)) });
          }
        } catch {
          recoveries.push({ id: INDEX, title: '以前のキャンバス一覧', raw: indexRaw, reason: '一覧の形式を読み取れません。本文は個別に探索しました。' });
        }
      }
      const storedKeys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)).filter((key): key is string => key !== null);
      for (const key of storedKeys) {
        const orphan = key.match(/^ideamap\.canvas\.(.+)\.v1$/);
        if (orphan && !legacy.has(orphan[1])) {
          // Without the index we cannot know whether an earlier import was acknowledged.
          // Recover under a new id instead of treating an old import receipt as this payload's save.
          const entry = readEntry({ id: orphan[1], title: '復元したキャンバス', dirty: true, recovery: true })!;
          legacy.set(entry.id, { entry, raw: localStorage.getItem(key) });
        }
        if (!key.startsWith(PREFIX)) continue;
        const raw = localStorage.getItem(key);
        if (raw === null) continue;
        try {
          const value: unknown = JSON.parse(raw);
          const entry = isJsonObject(value) ? readEntry(value.delta === true ? withFullDrafts(value.entry, value.raw) : value.entry) : null;
          if (!isJsonObject(value) || !entry || (value.raw !== null && typeof value.raw !== 'string') || typeof value.writtenAt !== 'number') throw new Error('record shape');
          snapshots.set(key, { entry, raw: value.raw as string | null, writtenAt: value.writtenAt, ...(typeof value.previous === 'string' ? { previous: value.previous } : {}) });
        } catch {
          recoveries.push({ id: key, title: '読み取れない保存データ', raw, reason: '保存データの形式を確認してください。' });
        }
      }
    } catch { this.failed(); }

    const superseded = new Set([...snapshots.values()].flatMap((snapshot) => snapshot.previous ? [snapshot.previous] : []));
    const groups = new Map<string, Array<[string, Snapshot]>>();
    for (const item of snapshots) {
      if (superseded.has(item[0])) continue;
      const group = groups.get(item[1].entry.id) ?? [];
      group.push(item);
      groups.set(item[1].entry.id, group);
    }
    const accept = (entry: CanvasIndexEntry, raw: string | null) => {
      if (entry.deleted) { entries.set(entry.id, entry); return; }
      let draft: LocalIdeaMapDraft | undefined;
      try { const parsed: unknown = JSON.parse(raw ?? ''); draft = parseLocalIdeaMapDraft(parsed) ?? undefined; } catch { /* Preserve the raw value below. */ }
      const recovery = entry.recovery === true || (!draft && (raw !== null || entry.dirty !== false));
      entries.set(entry.id, { ...entry, nodeCount: draft?.nodes.length ?? entry.nodeCount, recovery, dirty: recovery || entry.dirty !== false });
      if (draft) drafts.set(entry.id, draft);
      if (recovery) recoveries.push({ id: entry.id, title: entry.title, raw: raw ?? '', reason: '未同期データを保護しています。JSONを修正して別のキャンバスとして復元できます。' });
    };
    for (const [id, { entry, raw }] of legacy) if (!groups.has(id)) accept(entry, raw);
    for (const [id, group] of groups) {
      group.sort((a, b) => b[1].writtenAt - a[1].writtenAt || b[0].localeCompare(a[0]));
      const [key, primary] = group[0];
      keys.set(id, key);
      accept(primary.entry, primary.raw);
      for (const [branchKey, branch] of group.slice(1)) {
        if (branch.raw && branch.raw !== primary.raw && branch.entry.dirty !== false && !branch.entry.deleted) {
          recoveries.push({ id: branchKey, title: `${branch.entry.title}（別タブの編集）`, raw: branch.raw, reason: '同時編集した内容を別に保護しています。必要な内容を別のキャンバスとして復元してください。' });
        }
      }
    }
    return { entries: [...entries.values()], drafts, recoveries, keys };
  }

  adopt(id: string, key: string | undefined) {
    if (key) this.heads.set(id, key);
  }

  write(entry: CanvasIndexEntry, draft: LocalIdeaMapDraft | undefined) {
    try {
      const previous = this.heads.get(entry.id);
      // Metadata updates must never replace an unreadable draft with an empty value.
      const json = draft && draftJson(draft);
      let raw = json ?? null;
      if (!draft && !entry.deletionComplete) {
        if (previous) {
          const stored: unknown = JSON.parse(localStorage.getItem(previous) ?? 'null');
          if (isJsonObject(stored) && typeof stored.raw === 'string') raw = stored.raw;
        } else raw = localStorage.getItem(legacyKey(entry.id));
      }
      const key = `${PREFIX}${crypto.randomUUID()}`;
      this.clock = Math.max(Date.now(), this.clock + 1);
      const snapshot = { entry: draft ? withDeltas(entry, draft) : entry, raw, previous, writtenAt: this.clock, ...(draft ? { delta: true } : {}) };
      const value = JSON.stringify(snapshot);
      try { localStorage.setItem(key, value); }
      catch (error) {
        if (!this.dropMirrors()) throw error;
        localStorage.setItem(key, value);
      }
      this.heads.set(entry.id, key);
      if (previous) localStorage.removeItem(previous);
      // Retain the v1 mirror for migration/downgrade. It is no longer the source of the index.
      if (entry.deleted) localStorage.removeItem(legacyKey(entry.id));
      else if (json !== undefined) this.mirror(entry.id, json);
      return true;
    } catch { this.failed(); return false; }
  }

  // The map is already stored when this runs, so a mirror that does not fit is no loss; a stale one would be.
  private mirror(id: string, json: string) {
    if (this.mirroring) {
      try { localStorage.setItem(legacyKey(id), json); return; }
      catch { this.mirroring = false; }
    }
    localStorage.removeItem(legacyKey(id));
  }

  // Frees the space taken by v1 mirrors, only where a current record holds exactly the same map.
  private dropMirrors(): boolean {
    this.mirroring = false;
    let dropped = false;
    for (const [id, key] of this.heads) {
      const mirror = localStorage.getItem(legacyKey(id));
      if (mirror === null) continue;
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (!isJsonObject(stored) || stored.raw !== mirror) continue;
      localStorage.removeItem(legacyKey(id));
      dropped = true;
    }
    return dropped;
  }

  /**
   * Deletes protected data from this device for good. Does nothing when it is no longer what the user was shown.
   * A v1 copy that differs from the deleted map stays, and is reported on its own by the next read.
   */
  discard(id: string, shownRaw: string): boolean {
    const { recoveries, keys } = this.read();
    if (!recoveries.some((item) => item.id === id && item.raw === shownRaw)) return false;
    if (id === INDEX || id.startsWith(PREFIX)) {
      this.removeWithPredecessors(id);
      return true;
    }
    const key = keys.get(id);
    if (key) this.removeWithPredecessors(key);
    if (!key || localStorage.getItem(legacyKey(id)) === shownRaw) localStorage.removeItem(legacyKey(id));
    this.heads.delete(id);
    return true;
  }

  // A predecessor left behind by an interrupted write would otherwise come back as the current record.
  private removeWithPredecessors(key: string) {
    for (let next: string | null = key; next;) {
      const raw: string | null = localStorage.getItem(next);
      localStorage.removeItem(next);
      next = raw && predecessorOf(raw);
    }
  }

  mirrorIndex(entries: CanvasIndexEntry[]) {
    // The maps of saves in flight stay in the records; the index only lists.
    const canvases = entries.map(({ importDraft: _importDraft, saveAttempt: _saveAttempt, ...entry }) => entry);
    try { localStorage.setItem(INDEX, JSON.stringify({ version: 1, activeId: null, canvases })); }
    catch { this.failed(); }
  }
}

function predecessorOf(raw: string): string | null {
  try {
    const value: unknown = JSON.parse(raw);
    return isJsonObject(value) && typeof value.previous === 'string' && value.previous.startsWith(PREFIX) ? value.previous : null;
  } catch { return null; }
}

function withDeltas(entry: CanvasIndexEntry, base: LocalIdeaMapDraft) {
  return {
    ...entry,
    ...(entry.importDraft ? { importDraft: toDelta(entry.importDraft, base) } : {}),
    ...(entry.saveAttempt ? { saveAttempt: { ...entry.saveAttempt, draft: toDelta(entry.saveAttempt.draft, base) } } : {}),
  };
}

function withFullDrafts(entry: unknown, raw: unknown): unknown {
  if (!isJsonObject(entry) || typeof raw !== 'string' || (!entry.importDraft && !entry.saveAttempt)) return entry;
  let base: unknown;
  // An unreadable map is reported as such by the reader; its deltas simply fail validation.
  try { base = JSON.parse(raw); } catch { return entry; }
  return {
    ...entry,
    importDraft: fromDelta(entry.importDraft, base),
    ...(isJsonObject(entry.saveAttempt) ? { saveAttempt: { ...entry.saveAttempt, draft: fromDelta(entry.saveAttempt.draft, base) } } : {}),
  };
}

function readEntry(value: unknown): CanvasIndexEntry | null {
  if (!isJsonObject(value) || typeof value.id !== 'string' || typeof value.title !== 'string') return null;
  const importDraft = parseLocalIdeaMapDraft(value.importDraft);
  const saveAttemptDraft = isJsonObject(value.saveAttempt) ? parseLocalIdeaMapDraft(value.saveAttempt.draft) : null;
  return {
    id: value.id, title: value.title,
    nodeCount: typeof value.nodeCount === 'number' ? value.nodeCount : 0,
    createdAt: typeof value.createdAt === 'number' ? value.createdAt : Date.now(),
    updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : Date.now(),
    dirty: value.dirty !== false, deleted: value.deleted === true, deletionComplete: value.deletionComplete === true, recovery: value.recovery === true,
    ...(typeof value.remoteMapId === 'string' ? { remoteMapId: value.remoteMapId } : {}),
    ...(typeof value.remoteRevision === 'number' ? { remoteRevision: value.remoteRevision } : {}),
    ...(typeof value.syncedAt === 'number' ? { syncedAt: value.syncedAt } : {}),
    ...(importDraft ? { importDraft } : {}),
    ...(isJsonObject(value.saveAttempt) && saveAttemptDraft && typeof value.saveAttempt.requestId === 'string'
      ? { saveAttempt: { draft: saveAttemptDraft, requestId: value.saveAttempt.requestId, ...(typeof value.saveAttempt.revision === 'number' ? { revision: value.saveAttempt.revision } : {}) } } : {}),
  };
}
