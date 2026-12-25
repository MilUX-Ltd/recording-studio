// Edits proposed through a connected AI tool, and the episodes made from them. They sit beside the edit pack, never in it.
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Edit, type Manifest, checkEdit, look, render } from '../tools/studio.ts';
import type { Db, TakeRow } from './db.ts';
import type { Storage } from './storage.ts';

/** What an AI tool may set. No file names and no ffmpeg filters: those could read other files on the server. */
export interface Proposal {
  sound_only?: boolean; size?: [number, number]; fps?: number; loudness?: number;
  gain?: Record<string, number>; segments: Edit['segments'];
}

/** Room to play a trailer twice or repeat a clip, but not to fill the disk. */
const LONGEST = 2;

const EPISODE = /^episode(\.draft)?\.(mp4|m4a)$/;

export class Edits {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly progress = new Map<string, string>();
  private readonly db: Db;
  private readonly storage: Storage;
  private readonly minFreeBytes: number;
  private readonly changed: (sessionId: string) => void;
  private readonly log: (m: string) => void;

  constructor(db: Db, storage: Storage, minFreeBytes: number, changed: (sessionId: string) => void, log: (m: string) => void) {
    this.db = db;
    this.storage = storage;
    this.minFreeBytes = minFreeBytes;
    this.changed = changed;
    this.log = log;
    db.run("UPDATE takes SET render_status = 'failed', render_error = 'The studio restarted before this finished. Ask for it again.' WHERE render_status = 'working'");
  }

  dir(take: TakeRow) {
    return join(this.storage.packDir(take.session_id, take.id), '..', 'edits');
  }
  manifest(take: TakeRow): Promise<Manifest> {
    return readFile(join(this.storage.packDir(take.session_id, take.id), 'manifest.json'), 'utf8').then((t) => JSON.parse(t) as Manifest);
  }
  async current(take: TakeRow): Promise<Edit | null> {
    return readFile(join(this.dir(take), 'edit.json'), 'utf8').then((t) => JSON.parse(t) as Edit, () => null);
  }

  /** Keeps an edit if it makes sense, and says what is wrong if it does not. */
  async save(take: TakeRow, p: Proposal): Promise<string[]> {
    const edit: Edit = {
      pack: '../pack', output: p.sound_only ? 'episode.m4a' : 'episode.mp4',
      ...(p.size && { size: p.size }), ...(p.fps && { fps: p.fps }), ...(p.loudness !== undefined && { loudness: p.loudness }),
      ...(p.gain && { voices: Object.fromEntries(Object.entries(p.gain).map(([id, gain]) => [id, { gain }])) }),
      segments: p.segments,
    };
    const manifest = await this.manifest(take);
    const problems = checkEdit(edit, manifest);
    const length = edit.segments.reduce((n, s) => n + s.to - s.from, 0);
    if (length > manifest.duration * LONGEST + 60) problems.push('The episode would be more than twice as long as the recording. Use fewer or shorter segments.');
    if (problems.length) return problems;
    const dir = this.dir(take);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(join(dir, 'edit.json.tmp'), JSON.stringify(edit, null, 2) + '\n', { mode: 0o600 });
    await rename(join(dir, 'edit.json.tmp'), join(dir, 'edit.json'));
    return [];
  }

  /** One picture showing the middle of every segment. */
  async picture(take: TakeRow): Promise<Buffer> {
    const png = await look(join(this.dir(take), 'edit.json'), join(this.dir(take), '.work', 'look'));
    const bytes = await readFile(png);
    await rm(png);
    return bytes;
  }

  start(take: TakeRow, draft: boolean) {
    this.db.run("UPDATE takes SET render_status = 'working', render_error = NULL WHERE id = ?", take.id);
    this.progress.set(take.id, 'Waiting to start');
    this.changed(take.session_id);
    this.queue = this.queue.then(async () => {
      let error: string | null = null;
      try {
        if ((await this.storage.freeBytes()) < this.minFreeBytes) throw new Error('The server is nearly out of disk space. Delete old recordings, then make the episode again.');
        await render(join(this.dir(take), 'edit.json'), { draft, work: join(this.dir(take), '.work') }, (m) => this.progress.set(take.id, m));
      } catch (e) {
        error = (e instanceof Error ? e.message : String(e)).slice(0, 500);
        this.log(`render ${take.id}: ${error}`);
      }
      this.progress.delete(take.id);
      this.db.run('UPDATE takes SET render_status = ?, render_error = ? WHERE id = ?', error ? 'failed' : 'ready', error, take.id);
      if (!error) this.db.run('UPDATE takes SET downloaded_at = NULL WHERE id = ?', take.id);
      this.changed(take.session_id);
    }).catch((e) => this.log(`render ${take.id}: ${String(e)}`));
  }
  progressOf(takeId: string) {
    return this.progress.get(takeId) ?? null;
  }
  idle() {
    return this.queue;
  }

  async episodes(take: TakeRow): Promise<{ name: string; draft: boolean; bytes: number; madeAt: number }[]> {
    const dir = this.dir(take);
    if (!existsSync(dir)) return [];
    const names = (await readdir(dir)).filter((n) => EPISODE.test(n)).sort();
    return Promise.all(names.map(async (name) => {
      const s = await stat(join(dir, name));
      return { name, draft: name.includes('.draft.'), bytes: s.size, madeAt: Math.round(s.mtimeMs) };
    }));
  }
}
