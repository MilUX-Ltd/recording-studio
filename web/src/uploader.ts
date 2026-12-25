import { ApiError, api } from './api.ts';
import { type LocalTrack, store } from './store.ts';

export interface UploadState {
  pendingBytes: number; pendingChunks: number;
  /** Tracks the server will not accept. The person can still save them by hand. */
  blocked: { track: LocalTrack; reason: string }[];
  offline: boolean;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** These answers will not change by asking again. */
const isFinal = (e: unknown) => e instanceof ApiError && [400, 401, 403, 404, 409, 413].includes(e.status);

class Job {
  queue: { seq: number; bytes: number }[] = [];
  total: number | null = null;
  newest = -1;
  /** Safe on the server, with a copy still here. */
  sent: number[] = [];
  wake: () => void = () => {};
  readonly track: LocalTrack;
  constructor(track: LocalTrack) {
    this.track = track;
  }
}

export class Uploader {
  private jobs = new Map<string, Job>();
  private active = 0;
  private waiting: { urgent: boolean; go: () => void }[] = [];
  private listeners = new Set<() => void>();
  private tight = false;
  private full = false;
  state: UploadState = { pendingBytes: 0, pendingChunks: 0, blocked: [], offline: false };
  /** While people are talking, video uploads give way to the call. */
  live = false;
  congested: () => boolean = () => false;

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private emit(patch: Partial<UploadState> = {}) {
    let bytes = 0;
    let chunks = 0;
    for (const j of this.jobs.values()) for (const q of j.queue) {
      bytes += q.bytes;
      chunks++;
    }
    this.state = { ...this.state, ...patch, pendingBytes: bytes, pendingChunks: chunks };
    for (const fn of this.listeners) fn();
  }
  get busy() {
    return this.jobs.size > 0;
  }

  /** Begins sending a track that is still being recorded. */
  begin(track: LocalTrack) {
    const job = new Job(track);
    this.jobs.set(track.id, job);
    // The lock marks the track as being handled, so another tab does not mistake it for a crashed one.
    void navigator.locks.request(`track:${track.id}`, () => this.run(job));
  }
  add(trackId: string, seq: number, bytes: number) {
    const job = this.jobs.get(trackId);
    if (!job) return;
    job.newest = Math.max(job.newest, seq);
    job.queue.push({ seq, bytes });
    job.wake();
    this.emit();
  }
  finish(track: LocalTrack) {
    const job = this.jobs.get(track.id);
    if (!job) return;
    job.track.marks = track.marks;
    job.total = track.totalChunks;
    job.wake();
  }

  /** Finds recordings left behind by a closed tab or a crash and sends the rest. */
  async recover() {
    for (const track of await store.tracks()) {
      if (this.jobs.has(track.id)) continue;
      void navigator.locks.request(`track:${track.id}`, { ifAvailable: true }, async (lock) => {
        const fresh = lock && !this.jobs.has(track.id) ? await store.track(track.id) : undefined;
        if (!fresh) return;
        const job = new Job(fresh);
        const seqs = await store.chunkSeqs(track.id);
        job.newest = Math.max(-1, ...seqs);
        job.total = fresh.totalChunks ?? job.newest + 1;
        this.jobs.set(track.id, job);
        await this.run(job);
      });
    }
  }

  async discard(trackId: string) {
    await store.dropTrack(trackId);
    this.emit({ blocked: this.state.blocked.filter((b) => b.track.id !== trackId) });
  }

  private async run(job: Job) {
    const { track } = job;
    try {
      await this.retry(() => api('PUT', `/api/studio/tracks/${track.id}`, {
        takeId: track.takeId, kind: track.kind, mime: track.mime, startedAt: track.startedAt,
        width: track.width, height: track.height, fps: track.fps, sampleRate: track.sampleRate, processedAudio: track.processedAudio,
      }, track.token));
      for (;;) {
        // Take a snapshot; pieces recorded meanwhile are picked up on the next pass.
        const batch = [...job.queue];
        if (batch.length) {
          await Promise.all(batch.map((item) => this.send(job, item)));
        } else if (job.total !== null) {
          const res = await this.retry(() => api<{ complete: boolean; missing: number[] }>(
            'POST', `/api/studio/tracks/${track.id}/finish`, { totalChunks: job.total, marks: track.marks }, track.token));
          if (res.complete) break;
          for (const seq of res.missing) {
            const chunk = await store.chunk(track.id, seq);
            if (!chunk) throw new ApiError(409, 'Part of it is missing from this computer.');
            job.queue.push({ seq, bytes: chunk.byteLength });
          }
          this.emit();
        } else {
          await new Promise<void>((r) => (job.wake = r));
        }
      }
      await store.dropTrack(track.id).catch(() => {});
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      this.emit({ blocked: [...this.state.blocked, { track, reason }] });
    } finally {
      this.jobs.delete(track.id);
      this.emit();
    }
  }

  private async send(job: Job, item: { seq: number; bytes: number }) {
    await this.slot(job.track.kind === 'mic');
    try {
      for (let i = 0; i < 5 && this.live && job.track.kind !== 'mic' && this.congested(); i++) await wait(2000);
      const data = await store.chunk(job.track.id, item.seq);
      if (!data) throw new ApiError(409, 'Part of it is missing from this computer.');
      const sha = hex(await crypto.subtle.digest('SHA-256', data));
      await this.retry(async () => {
        let res: Response;
        try {
          res = await fetch(`/api/studio/tracks/${job.track.id}/chunks/${item.seq}`, {
            method: 'PUT', body: data,
            headers: { 'content-type': 'application/octet-stream', 'x-sha256': sha, authorization: `Bearer ${job.track.token}` },
          });
        } catch {
          throw new ApiError(0, 'offline');
        }
        if (!res.ok) throw new ApiError(res.status, ((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Error ${res.status}`);
      });
      job.queue = job.queue.filter((q) => q !== item);
      job.sent.push(item.seq);
      await this.makeRoom(job, item.seq);
      this.emit();
    } finally {
      this.release();
    }
  }

  /** Keeps a full local copy until the server has the whole track, unless this computer is short of space. */
  private async makeRoom(job: Job, seq: number) {
    if (seq % 15 === 0) {
      const { usage = 0, quota = Infinity } = (await navigator.storage?.estimate?.()) ?? {};
      this.tight = this.full || usage > quota * 0.6;
    }
    if (this.tight) await this.dropSent(job).catch(() => {});
  }
  /** The newest piece always stays: after a crash it is how we know where the track ended. */
  private async dropSent(job: Job) {
    const spare = job.sent.filter((seq) => seq < job.newest);
    if (!spare.length) return;
    job.sent = job.sent.filter((seq) => !spare.includes(seq));
    await store.dropChunks(job.track.id, spare);
  }
  /** The disk has refused a piece. Give up every copy that the server already has, and keep no more from now on. */
  async freeSpace() {
    this.full = this.tight = true;
    await Promise.all([...this.jobs.values()].map((job) => this.dropSent(job).catch(() => {})));
  }

  private async retry<T>(fn: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        const out = await fn();
        if (this.state.offline) this.emit({ offline: false });
        return out;
      } catch (e) {
        if (isFinal(e)) throw e;
        if (attempt > 1 && !this.state.offline) this.emit({ offline: true });
        await wait(Math.min(15_000, 500 * 2 ** attempt) * (0.75 + Math.random() / 2));
      }
    }
  }

  private slot(urgent: boolean): Promise<void> {
    if (this.active < (this.live ? 2 : 4)) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise((go) => this.waiting.push({ urgent, go }));
  }
  private release() {
    // Sound first: a podcast survives late video, not late voices.
    const next = this.waiting.findIndex((w) => w.urgent);
    const [w] = this.waiting.splice(next < 0 ? 0 : next, 1);
    if (w) w.go();
    else this.active--;
  }
}

export const uploader = new Uploader();
