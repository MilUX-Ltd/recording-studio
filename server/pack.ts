import { spawn } from 'node:child_process';
import { copyFile, mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Db, MarkerRow, SessionRow, TakeRow, TrackRow } from './db.ts';
import type { Storage } from './storage.ts';
import { type SpeechChoice, ffmpeg as measure, transcribe } from '../tools/speech.ts';
import { findGaps, findLag, fitClock } from './sync.ts';

const RATE = 48_000;
const PROBE_RATE = 8_000;
/** No honest job takes this long. One that does would hold up every recording after it. */
const LONGEST_JOB_MS = 6 * 3_600_000;
/** A guest whose line dropped goes on recording for a while after the host stops. Their own file keeps all of it. */
const OVERRUN_S = 60;

function run(cmd: string, args: string[], input?: Readable): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], timeout: LONGEST_JOB_MS, killSignal: 'SIGKILL' });
    const out: Buffer[] = [];
    let err = '';
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-4000)));
    child.on('error', reject);
    // A program that stops reading early reports why itself. A piece we cannot read is ours to report.
    let unread: Error | undefined;
    if (input) pipeline(input, child.stdin).catch((e: NodeJS.ErrnoException) => {
      if (['EPIPE', 'ECONNRESET', 'ERR_STREAM_PREMATURE_CLOSE'].includes(e.code ?? '')) return;
      unread = e;
      child.kill();
    });
    else child.stdin.end();
    child.on('close', (code) =>
      unread ? reject(unread) : code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`${cmd} exited ${code}: ${err.trim().slice(-600)}`)));
  });
}
const ffmpeg = (...args: string[]) => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args]);

const ffmpegFrom = (input: Readable, ...args: string[]) => run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], input);

export interface Probe {
  duration: number;
  video?: { codec: string; width: number; height: number; fps: number };
  audio?: { codec: string; sampleRate: number; channels: number };
}

export async function probe(file: string): Promise<Probe> {
  const raw = JSON.parse((await run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file])).toString());
  const v = raw.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  const a = raw.streams.find((s: { codec_type: string }) => s.codec_type === 'audio');
  const ratio = (r: string) => {
    const [n, d] = r.split('/').map(Number);
    return d ? n! / d : 0;
  };
  return {
    duration: Number(raw.format.duration ?? v?.duration ?? a?.duration ?? 0),
    ...(v && { video: { codec: v.codec_name, width: v.width, height: v.height, fps: Math.round(ratio(v.avg_frame_rate) * 100) / 100 } }),
    ...(a && { audio: { codec: a.codec_name, sampleRate: Number(a.sample_rate), channels: a.channels } }),
  };
}

export const slugify = (name: string) =>
  name.normalize('NFKD').replace(/[^\w\s-]/g, '').trim().toLowerCase().replace(/[\s_-]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '') || 'speaker';

/** ffmpeg only takes whole-number sample rates, so express a fractional correction as a ratio of two. */
export function resampleRatio(from: number, to: number): [number, number] {
  const want = to / from;
  let best: [number, number] = [RATE, RATE];
  let err = Math.abs(1 - want);
  for (let p = 40_000; p <= 60_000; p++) {
    const q = Math.round(p * want);
    const e = Math.abs(q / p - want);
    if (e < err) {
      best = [p, q];
      err = e;
    }
  }
  return best;
}

const extension = (mime: string) =>
  mime.startsWith('video/mp4') || /^video\/x-matroska;.*avc1/.test(mime) ? 'mp4' : mime.startsWith('video/x-matroska') ? 'mkv' : 'webm';

interface NamedTrack extends TrackRow { person: string; slug: string; role: string }

export class PackBuilder {
  private queue: Promise<unknown> = Promise.resolve();
  private readonly db: Db;
  private readonly storage: Storage;
  private readonly onChange: (sessionId: string) => void;
  private readonly log: (msg: string) => void;
  private readonly speech: SpeechChoice | null;
  private listening: Promise<unknown> = Promise.resolve();

  constructor(db: Db, storage: Storage, speech: SpeechChoice | null, onChange: (sessionId: string) => void, log: (msg: string) => void) {
    this.speech = speech;
    this.db = db;
    this.storage = storage;
    this.onChange = onChange;
    this.log = log;
  }

  /** Picks up anything a restart interrupted. */
  resume() {
    this.db.run("UPDATE takes SET pack_status = 'waiting' WHERE pack_status = 'building'");
    for (const { id } of this.db.all<{ id: string }>("SELECT id FROM takes WHERE pack_status = 'waiting'")) this.schedule(id);
    for (const { id } of this.db.all<{ id: string }>("SELECT id FROM takes WHERE pack_status = 'ready' AND transcript_status = 'working'")) this.listen(id);
  }

  /** One job at a time: ffmpeg must not starve uploads on a small server. */
  schedule(takeId: string) {
    this.queue = this.queue.then(() => this.work(takeId)).catch((e) => this.log(`pack ${takeId}: ${String(e)}`));
  }
  async idle() {
    await this.queue;
    await this.listening;
  }

  /** Transcribes in its own queue, so that a slow or missing speech server never holds up a recording. */
  listen(takeId: string) {
    const { speech } = this;
    if (!speech) return false;
    this.db.run("UPDATE takes SET transcript_status = 'working', transcript_error = NULL WHERE id = ?", takeId);
    this.listening = this.listening.then(async () => {
      const take = this.db.get<TakeRow>('SELECT * FROM takes WHERE id = ?', takeId);
      if (!take || take.pack_status !== 'ready') return;
      try {
        await transcribe(this.storage.packDir(take.session_id, takeId), speech, () => {});
        this.db.run("UPDATE takes SET transcript_status = 'ready', downloaded_at = NULL WHERE id = ?", takeId);
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        this.log(`transcript ${takeId}: ${reason}`);
        this.db.run("UPDATE takes SET transcript_status = 'failed', transcript_error = ? WHERE id = ?", reason.slice(0, 500), takeId);
      }
      this.onChange(take.session_id);
    }).catch((e) => this.log(`transcript ${takeId}: ${String(e)}`));
    return true;
  }

  private tracks(takeId: string): NamedTrack[] {
    const rows = this.db.all<TrackRow & { person: string; role: string }>(
      `SELECT t.*, p.name AS person, p.role AS role FROM tracks t JOIN participants p ON p.id = t.participant_id
       WHERE t.take_id = ? ORDER BY p.role DESC, p.created_at, p.id, t.started_at, t.id`, takeId);
    const slugs = new Map<string, string>();
    const used = new Set<string>();
    return rows.map((r) => {
      let slug = slugs.get(r.participant_id);
      if (!slug) {
        const base = slugify(r.person);
        slug = base;
        for (let i = 2; used.has(slug); i++) slug = `${base}-${i}`;
        used.add(slug);
        slugs.set(r.participant_id, slug);
      }
      return { ...r, slug };
    });
  }

  private async work(takeId: string) {
    const take = this.db.get<TakeRow>('SELECT * FROM takes WHERE id = ?', takeId);
    if (!take) return;
    for (const track of this.tracks(takeId)) if (track.status === 'uploaded') await this.assemble(take, track);
    const fresh = this.db.get<TakeRow>('SELECT * FROM takes WHERE id = ?', takeId);
    const all = this.tracks(takeId);
    const done = fresh?.stopped_at && all.length > 0 && all.every((t) => t.status === 'ready' || t.status === 'failed');
    if (!fresh || !done || fresh.pack_status !== 'waiting') return;
    this.db.run("UPDATE takes SET pack_status = 'building', pack_error = NULL WHERE id = ?", takeId);
    this.onChange(take.session_id);
    try {
      await this.build(fresh, all.filter((t) => t.status === 'ready'));
      // A late upload may have set the take back to waiting while we worked; leave that alone.
      this.db.run("UPDATE takes SET pack_status = 'ready', downloaded_at = NULL WHERE id = ? AND pack_status = 'building'", takeId);
      this.listen(takeId);
    } catch (e) {
      this.log(`pack ${takeId}: ${String(e)}`);
      this.db.run("UPDATE takes SET pack_status = 'failed', pack_error = ? WHERE id = ?", String(e).slice(0, 500), takeId);
    }
    this.onChange(take.session_id);
  }

  private async assemble(take: TakeRow, track: NamedTrack) {
    const parts = this.storage.partsDir(take.session_id, take.id, track.id);
    const pack = this.storage.packDir(take.session_id, take.id);
    const sub = track.kind === 'mic' ? 'audio' : 'video';
    const ext = track.kind === 'mic' ? 'wav' : extension(track.mime);
    // The track id keeps a rejoined guest's second recording from replacing the first.
    const file = `${sub}/${track.slug}-${track.kind}-${track.id.slice(0, 4)}.${ext}`;
    const partial = join(pack, `${file}.partial.${ext}`);
    try {
      await mkdir(join(pack, sub), { recursive: true, mode: 0o700 });
      const whole = this.storage.joined(parts, track.total_chunks ?? 0);
      if (track.kind === 'mic') {
        await ffmpegFrom(whole, '-f', 's24le', '-ar', String(track.sample_rate ?? RATE), '-ac', '1', '-i', 'pipe:0', '-c:a', 'pcm_s24le', '-rf64', 'auto', partial);
      } else {
        // Copying the streams keeps every pixel as recorded, and adds the index a browser leaves out.
        await ffmpegFrom(whole, '-i', 'pipe:0', '-map', '0', '-c', 'copy', ...(ext === 'mp4' ? ['-movflags', '+faststart'] : []), partial);
      }
      const info = await probe(partial);
      if (!(info.duration > 0)) throw new Error('The recording is empty.');
      await rename(partial, join(pack, file));
      // If the rest arrived meanwhile, this copy is already out of date and the next run makes the whole one.
      const settled = this.db.run("UPDATE tracks SET status = 'ready', file = ?, probe = ?, error = NULL WHERE id = ? AND total_chunks = ? AND cut_short = ?",
        file, JSON.stringify(info), track.id, track.total_chunks, track.cut_short);
      if (settled && !track.cut_short) await this.storage.remove(parts);
    } catch (e) {
      // The uploaded parts stay on disk, so nothing is lost and the host can try again.
      this.log(`track ${track.id}: ${String(e)}`);
      this.db.run("UPDATE tracks SET status = 'failed', error = ? WHERE id = ? AND cut_short = ?", String(e).slice(0, 500), track.id, track.cut_short);
      await rm(partial, { force: true });
    }
    this.onChange(take.session_id);
  }

  private async build(take: TakeRow, tracks: NamedTrack[]) {
    const pack = this.storage.packDir(take.session_id, take.id);
    const session = this.db.get<SessionRow>('SELECT * FROM sessions WHERE id = ?', take.session_id)!;
    // Made beside the files people may already be using, which stay until these are finished.
    const fresh = join(pack, '../synced.tmp');
    const at = (file: string) => join(fresh, basename(file));
    await rm(fresh, { recursive: true, force: true });
    await mkdir(fresh, { recursive: true, mode: 0o700 });
    const longest = (take.stopped_at! - take.started_at) / 1000 + OVERRUN_S;

    const items = tracks.map((t) => {
      const info = JSON.parse(t.probe!) as Probe;
      const nominal = t.sample_rate ?? RATE;
      let { gaps, marks } = t.kind === 'mic' ? findGaps(this.db.marks(t), nominal) : { gaps: [], marks: [] };
      let clock = t.kind === 'mic' ? fitClock(marks, nominal, t.started_at) : { startMs: t.started_at, rate: nominal };
      let lost = gaps.reduce((n, g) => n + g.ms, 0) / 1000;
      // The marks come from the guest's browser. If they put the sound far from where the track began, they are wrong, and the start time will do.
      if (!(Math.abs(clock.startMs - t.started_at) < OVERRUN_S * 1000) || !(lost < longest)) {
        [gaps, clock, lost] = [[], { startMs: t.started_at, rate: nominal }, 0];
      }
      return { t, info, clock, nominal, gaps, offset: (clock.startMs - take.started_at) / 1000, duration: (info.duration * nominal) / clock.rate + lost };
    });
    const length = Math.min(Math.max(...items.map((i) => i.offset + i.duration), 0.1), longest);

    // One stem per person: silence where they were absent, rejoined recordings in their true place.
    const people = [...new Map(tracks.map((t) => [t.participant_id, t])).values()];
    const stems = new Map<string, string>();
    const screenStems = new Map<string, string>();
    const whole = Math.ceil(length * RATE);
    const makeStem = async (sources: typeof items, stem: string) => {
      const inputs: string[] = [];
      const graph = sources.map((m, i) => {
        const [from, to] = resampleRatio(m.clock.rate, RATE);
        const start = Math.round(m.offset * RATE);
        const place = start >= 0 ? `adelay=${start}S:all=1` : `atrim=start_sample=${-start},asetpts=PTS-STARTPTS`;
        if (m.t.kind !== 'mic') {
          // A browser leaves gaps in a screen's sound while it is silent. Fill them, or what follows would come early.
          inputs.push('-i', join(pack, m.t.file!));
          return `[${inputs.filter((x) => x === '-i').length - 1}:a]aresample=${RATE}:async=1:first_pts=0,aformat=channel_layouts=mono,${place}[a${i}]`;
        }
        // Where the computer dropped sound, silence takes its place. The file goes in once for each stretch between.
        const file = inputs.filter((x) => x === '-i').length;
        const pieces = [{ at: 0, ms: 0 }, ...m.gaps].map((g, k, all) => {
          const end = all[k + 1]?.at;
          inputs.push('-ss', (g.at / m.nominal).toFixed(6), ...(end ? ['-t', ((end - g.at) / m.nominal).toFixed(6)] : []), '-i', join(pack, m.t.file!));
          return `[${file + k}:a]asetrate=${from},aresample=${to},asetrate=${RATE},adelay=${Math.round((g.ms * RATE) / 1000)}S:all=1[p${i}_${k}]`;
        });
        return `${pieces.join(';')};${pieces.map((_, k) => `[p${i}_${k}]`).join('')}concat=n=${pieces.length}:v=0:a=1,${place}[a${i}]`;
      });
      graph.push(`${sources.map((_, i) => `[a${i}]`).join('')}amix=inputs=${sources.length}:normalize=0,apad=whole_len=${whole},atrim=end_sample=${whole}[out]`);
      await ffmpeg(...inputs, '-filter_complex', graph.join(';'), '-map', '[out]',
        '-c:a', 'pcm_s24le', '-rf64', 'auto', at(stem));
      return stem;
    };
    // One track that cannot be read must not cost everyone else theirs. When none can, the fault is ours: a full disk, perhaps.
    let unreadable: unknown;
    this.db.run("UPDATE tracks SET error = NULL WHERE take_id = ? AND status = 'ready'", take.id);
    const tryStem = async (sources: typeof items, stem: string) => {
      try {
        return await makeStem(sources, stem);
      } catch (e) {
        unreadable = e;
        this.log(`stem ${stem}: ${String(e)}`);
        for (const { t } of sources) this.db.run('UPDATE tracks SET error = ? WHERE id = ?', 'Its sound could not be lined up. The file itself is with the others.', t.id);
        return null;
      }
    };
    for (const p of people) {
      const mine = items.filter((i) => i.t.participant_id === p.participant_id);
      const mics = mine.filter((i) => i.t.kind === 'mic');
      const voice = mics.length ? await tryStem(mics, `synced/${p.slug}.wav`) : null;
      if (voice) stems.set(p.participant_id, voice);
      const shared = mine.filter((i) => i.t.kind === 'screen' && i.info.audio);
      // The dot cannot appear in anyone's id, so this can never be mistaken for a person.
      const sound = shared.length ? await tryStem(shared, `synced/${p.slug}.screen.wav`) : null;
      if (sound) screenStems.set(p.participant_id, sound);
    }
    if (unreadable && !stems.size && !screenStems.size) throw unreadable;

    const video = [];
    for (const item of items.filter((i) => i.t.kind !== 'mic')) {
      const stem = stems.get(item.t.participant_id);
      const aligned = item.t.kind === 'camera' && stem
        ? await this.alignVideo(join(pack, item.t.file!), at(stem), item.offset, item.info.duration) : null;
      video.push({
        kind: item.t.kind, file: item.t.file!, participant: item.t.slug,
        offset: round(aligned?.offset ?? item.offset), endOffset: round(aligned?.endOffset ?? aligned?.offset ?? item.offset),
        duration: round(item.info.duration), alignedBy: aligned ? 'sound' : 'clock', ...item.info.video,
      });
    }

    const files = [...stems.values(), ...screenStems.values()];
    if (files.length) {
      // Only for a quick listen, so made the quick way: measure, turn up, and hold back the peaks.
      const inputs = files.flatMap((f) => ['-i', at(f)]);
      const mix = `amix=inputs=${files.length}:normalize=0`;
      const heard = (await measure([...inputs, '-filter_complex', `${mix},ebur128=framelog=quiet`, '-f', 'null', '-'], 'info')).toString();
      const level = Number(/I:\s+(-?[\d.]+) LUFS/.exec(heard)?.[1] ?? -16);
      await ffmpeg(...inputs, '-filter_complex', `${mix},volume=${Math.min(30, -16 - level).toFixed(1)}dB,alimiter=limit=0.84:level=0`,
        '-c:a', 'aac', '-aac_coder', 'fast', '-b:a', '160k', '-movflags', '+faststart', at('synced/mix.m4a'));
    }

    const manifest = {
      format: 'recording-studio/edit-pack', version: 1,
      session: session.title, take: take.number, recordedAt: new Date(take.started_at).toISOString(), duration: round(length),
      participants: people.map((p) => ({
        id: p.slug, name: p.person, role: p.role, stem: stems.get(p.participant_id) ?? null,
        microphones: items.filter((i) => i.t.kind === 'mic' && i.t.participant_id === p.participant_id).map((i) => ({
          file: i.t.file!, offset: round(i.offset), duration: round(i.duration), nominalRate: i.nominal,
          measuredRate: Math.round(i.clock.rate * 1000) / 1000, browserProcessing: Boolean(i.t.processed_audio),
          ...(i.gaps.length && { lostMs: Math.round(i.gaps.reduce((n, g) => n + g.ms, 0)) }),
        })),
      })),
      screenSound: people.flatMap((p) => screenStems.has(p.participant_id)
        ? [{ id: `${p.slug}.screen`, participant: p.slug, stem: screenStems.get(p.participant_id)! }] : []),
      video, mix: files.length ? 'synced/mix.m4a' : null,
      markers: this.db.all<MarkerRow>('SELECT * FROM markers WHERE take_id = ? ORDER BY at', take.id)
        .map((m) => ({ at: round((m.at - take.started_at) / 1000), label: m.label })),
    };
    await copyFile(new URL('../docs/EDITING.md', import.meta.url), join(pack, 'EDITING.md'));
    await rm(join(pack, 'synced'), { recursive: true, force: true });
    await rename(fresh, join(pack, 'synced'));
    const tmp = join(pack, 'manifest.json.tmp');
    await writeFile(tmp, JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
    await rename(tmp, join(pack, 'manifest.json'));
  }

  /** The camera file holds the same voice as the microphone file, so their sound gives an exact match. */
  private async alignVideo(video: string, stem: string, hint: number, duration: number) {
    const read = async (file: string, from: number, seconds: number) => {
      const pcm = await ffmpeg('-ss', from.toFixed(6), '-t', String(seconds), '-i', file, '-vn', '-af', 'aresample=async=1:first_pts=0',
        '-ac', '1', '-ar', String(PROBE_RATE), '-f', 'f32le', '-');
      return new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + (pcm.length & ~3)));
    };
    const measure = async (from: number, around: number, windowSeconds: number) => {
      const at = Math.max(from, -around);
      const seconds = Math.min(windowSeconds, duration - at);
      if (seconds < 1) return null;
      const lag = findLag(await read(stem, at + around, seconds), await read(video, at, seconds), PROBE_RATE / 2);
      return lag === null ? null : around - lag / PROBE_RATE;
    };
    try {
      let offset: number | null = null;
      // Someone may say nothing at first, so listen further in before giving up.
      for (const from of [0, 30, 90, 240]) {
        if (from && from > duration - 5) break;
        offset = await measure(from, hint, 30);
        if (offset !== null) break;
      }
      if (offset === null) return null;
      const endOffset = duration > 300 ? await measure(duration - 60, offset, 60) : null;
      return { offset, endOffset };
    } catch (e) {
      this.log(`align: ${String(e)}`);
      return null;
    }
  }
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;
