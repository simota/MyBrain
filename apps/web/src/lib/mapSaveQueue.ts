import { sameDraft, sameDraftContent } from '../domain/draftJson';
import type { LocalIdeaMapDraft, PersistenceSyncResult, RemoteMapRef } from './persistence';

export type MapSaveStatus = 'idle' | 'saving' | 'synced' | 'conflict' | 'not_found' | 'failed' | 'unconfigured' | 'invalid' | 'too_large';
export interface SaveAttempt { draft: LocalIdeaMapDraft; revision?: number; requestId: string }

// Owned by the library, so navigation never cancels an outstanding document save.
export class MapSaveQueue {
  private pending: LocalIdeaMapDraft | undefined;
  private confirmed: LocalIdeaMapDraft | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private stopped = false;
  // Set when the server refuses the save until the user decides what to keep.
  private blocked: 'conflict' | 'not_found' | undefined;
  private rejected: LocalIdeaMapDraft | undefined;
  private attempt: SaveAttempt | undefined;
  revision?: number;

  constructor(private readonly options: {
    revision?: number;
    confirmed?: LocalIdeaMapDraft;
    save: (draft: LocalIdeaMapDraft, revision?: number, requestId?: string) => Promise<PersistenceSyncResult>;
    attempt?: SaveAttempt;
    onAttempt?: (attempt: SaveAttempt | undefined) => void;
    onSaved: (draft: LocalIdeaMapDraft, remote: RemoteMapRef) => void;
    onStatus: (status: MapSaveStatus) => void;
  }) {
    this.revision = options.revision;
    this.confirmed = options.confirmed;
    this.attempt = options.attempt;
  }

  get busy() { return Boolean(this.running); }
  get blockedBy() { return this.blocked; }
  get dirty() { return Boolean(this.pending || this.running || this.attempt); }

  acknowledge(draft: LocalIdeaMapDraft, revision?: number) {
    if (this.dirty || this.blocked) return;
    this.confirmed = draft;
    this.revision = revision;
  }

  enqueue(draft: LocalIdeaMapDraft) {
    if (this.stopped) return;
    if (sameDraft(this.rejected, draft)) return;
    this.rejected = undefined;
    if (!this.dirty && sameDraftContent(this.confirmed, draft)) return;
    this.pending = draft;
    if (this.blocked) return;
    this.options.onStatus('saving');
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.flush(); }, 700);
  }

  flush(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.running) return this.running;
    if (this.stopped || this.blocked || (!this.pending && !this.attempt)) return Promise.resolve();
    this.running = this.drain().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async drain() {
    while ((this.pending || this.attempt) && !this.stopped && !this.blocked) {
      if (!this.attempt) {
        this.attempt = { draft: this.pending!, revision: this.revision, requestId: crypto.randomUUID() };
        this.pending = undefined;
        this.options.onAttempt?.(this.attempt);
      }
      const { draft, revision, requestId } = this.attempt;
      this.options.onStatus('saving');
      const result = await this.options.save(draft, revision, requestId).catch(() => ({ status: 'unavailable' as const }));
      if (result.status !== 'ok') {
        if (result.status === 'invalid' || result.status === 'too_large') {
          this.rejected = draft;
          this.attempt = undefined;
          this.options.onAttempt?.(undefined);
          this.options.onStatus(result.status);
          if (this.pending && !sameDraft(this.pending, draft)) continue;
          this.pending = undefined;
          break;
        }
        if (result.status === 'conflict' || result.status === 'not_found') this.blocked = result.status;
        this.options.onStatus(this.blocked ?? 'failed');
        break;
      }
      this.revision = result.remote.revision;
      this.confirmed = draft;
      // Even an older successful save owns the revision needed by the next write.
      this.options.onSaved(draft, result.remote);
      this.attempt = undefined;
      this.options.onAttempt?.(undefined);
      if (this.pending && sameDraft(this.pending, draft)) this.pending = undefined;
      if (!this.pending && !this.stopped) this.options.onStatus('synced');
    }
  }

  /** The map was deleted on the server while a conflict waited for the user: only keeping a copy or discarding is left. */
  markNotFound() {
    if (this.stopped || this.blocked !== 'conflict') return;
    this.blocked = 'not_found';
    this.options.onStatus('not_found');
  }

  /** Drops every unsent change and takes `draft` at `revision` as what the server holds. */
  discard(draft: LocalIdeaMapDraft, revision: number) {
    this.clearBlock();
    this.pending = undefined;
    this.confirmed = draft;
    this.revision = revision;
    this.options.onStatus('synced');
  }

  /** Sends `draft` again on top of `revision`, the newer one the server holds. */
  rebase(draft: LocalIdeaMapDraft, revision: number) {
    this.clearBlock();
    this.pending = draft;
    this.revision = revision;
    return this.flush();
  }

  private clearBlock() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.blocked = undefined;
    this.rejected = undefined;
    if (!this.attempt) return;
    this.attempt = undefined;
    this.options.onAttempt?.(undefined);
  }

  stop() {
    this.stopped = true;
    this.pending = undefined;
    if (this.timer) clearTimeout(this.timer);
    return this.running ?? Promise.resolve();
  }
}
