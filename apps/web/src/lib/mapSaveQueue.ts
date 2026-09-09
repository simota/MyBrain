import type { LocalIdeaMapDraft, PersistenceSyncResult, RemoteMapRef } from './persistence';

export type MapSaveStatus = 'idle' | 'saving' | 'synced' | 'conflict' | 'failed' | 'unconfigured';
export const sameDraft = (a: LocalIdeaMapDraft | undefined, b: LocalIdeaMapDraft) => JSON.stringify(a) === JSON.stringify(b);

// Owned by the library, so navigation never cancels an outstanding document save.
export class MapSaveQueue {
  private pending: LocalIdeaMapDraft | undefined;
  private confirmed: LocalIdeaMapDraft | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private stopped = false;
  private blocked = false;
  revision?: number;

  constructor(private readonly options: {
    revision?: number;
    confirmed?: LocalIdeaMapDraft;
    save: (draft: LocalIdeaMapDraft, revision?: number) => Promise<PersistenceSyncResult>;
    onSaved: (draft: LocalIdeaMapDraft, remote: RemoteMapRef) => void;
    onStatus: (status: MapSaveStatus) => void;
  }) {
    this.revision = options.revision;
    this.confirmed = options.confirmed;
  }

  get busy() { return Boolean(this.running); }
  get dirty() { return Boolean(this.pending || this.running); }

  acknowledge(draft: LocalIdeaMapDraft, revision?: number) {
    if (this.dirty || this.blocked) return;
    this.confirmed = draft;
    this.revision = revision;
  }

  enqueue(draft: LocalIdeaMapDraft) {
    if (this.stopped) return;
    if (!this.dirty && sameDraft(this.confirmed, draft)) return;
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
    if (this.stopped || this.blocked || !this.pending) return Promise.resolve();
    this.running = this.drain().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async drain() {
    while (this.pending && !this.stopped && !this.blocked) {
      const draft = this.pending;
      this.pending = undefined;
      this.options.onStatus('saving');
      const result = await this.options.save(draft, this.revision).catch(() => ({ status: 'unavailable' as const }));
      if (result.status !== 'ok') {
        this.pending ??= draft;
        this.blocked = result.status === 'conflict';
        this.options.onStatus(this.blocked ? 'conflict' : 'failed');
        break;
      }
      this.revision = result.remote.revision;
      this.confirmed = draft;
      // Even an older successful save owns the revision needed by the next write.
      this.options.onSaved(draft, result.remote);
      if (this.pending && sameDraft(this.pending, draft)) this.pending = undefined;
      if (!this.pending && !this.stopped) this.options.onStatus('synced');
    }
  }

  stop() {
    this.stopped = true;
    this.pending = undefined;
    if (this.timer) clearTimeout(this.timer);
    return this.running ?? Promise.resolve();
  }
}
