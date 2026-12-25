#!/usr/bin/env node
// Command-line tools for turning an edit pack into a finished episode. See docs/EDITING.md.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';

const RATE = 48_000;

export interface VideoTrack {
  kind: 'camera' | 'screen'; file: string; participant: string; offset: number; endOffset: number; duration: number; width?: number; height?: number;
}
export interface Manifest {
  format: string; version: number; session: string; duration: number;
  participants: { id: string; name: string; role: string; stem: string | null }[];
  /** The sound of what each person shared, if any. */
  screenSound?: { id: string; participant: string; stem: string }[];
  video: VideoTrack[]; markers: { at: number; label: string }[];
}
export interface Segment { from: number; to: number; layout?: string; mute?: string[]; note?: string }
export interface Edit {
  pack?: string; output: string; size?: [number, number]; fps?: number; loudness?: number; quality?: number;
  voices?: Record<string, { gain?: number; filters?: string }>;
  segments: Segment[];
}

export function run(cmd: string, args: string[]): Promise<Buffer> {
  return new Promise((done, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let err = '';
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-8000)));
    child.on('error', (e: NodeJS.ErrnoException) =>
      reject(e.code === 'ENOENT' ? new Error(`${cmd} is not installed. On a Mac: brew install ${cmd === 'whisper-cli' ? 'whisper-cpp' : 'ffmpeg'}`) : e));
    child.on('close', (code) => (code === 0 ? done(Buffer.concat([...out, Buffer.from(cmd === 'ffmpeg' && !out.length ? err : '')]))
      : reject(new Error(`${cmd} failed: ${err.trim().split('\n').slice(-6).join('\n')}`))));
  });
}
const ffmpeg = (args: string[], level = 'error') => run('ffmpeg', ['-hide_banner', '-loglevel', level, '-nostdin', '-y', ...args]);

// ---- pull ----

export async function pull(link: string, into: string, say: (m: string) => void = console.log): Promise<string> {
  const base = link.replace(/\/+$/, '');
  const ask = async (path: string, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, { headers });
    if (res.status === 404) throw new Error('This link has expired, or the recording was deleted. Make a new link in the studio.');
    if (!res.ok && res.status !== 416) throw new Error(`The studio answered with an error (${res.status}).`);
    return res;
  };
  const { files } = (await (await ask('')).json()) as { files: { path: string; bytes: number }[] };
  for (const f of files) {
    const target = resolve(into, f.path);
    // The list comes from a server. Never let it write outside the folder it was given.
    const inside = relative(resolve(into), target);
    if (inside.startsWith('..') || isAbsolute(inside)) throw new Error(`The studio sent an unsafe file name: ${f.path}`);
    if (existsSync(target) && (await stat(target)).size === f.bytes && extname(target) !== '.json') continue;
    await mkdir(dirname(target), { recursive: true });
    const part = `${target}.part`;
    const url = '/' + f.path.split('/').map(encodeURIComponent).join('/');
    for (let attempt = 1; ; attempt++) {
      let have = existsSync(part) ? (await stat(part)).size : 0;
      if (have > f.bytes) {
        await rm(part);
        have = 0;
      }
      try {
        if (have < f.bytes) {
          say(`${f.path} (${(f.bytes / 1e6).toFixed(0)} MB)${have ? `, resuming at ${Math.floor((100 * have) / f.bytes)}%` : ''}`);
          const res = await ask(url, have ? { range: `bytes=${have}-` } : {});
          await pipeline(Readable.fromWeb(res.body as never), createWriteStream(part, { flags: res.status === 206 ? 'a' : 'w' }));
        }
        if ((await stat(part)).size !== f.bytes) throw new Error('The download stopped early.');
        await rename(part, target);
        break;
      } catch (e) {
        if (attempt >= 5) throw e;
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
  }
  return resolve(into);
}

// ---- edit checking ----

export function checkEdit(edit: Edit, m: Manifest): string[] {
  const problems: string[] = [];
  const ids = new Set(m.participants.map((p) => p.id));
  const known = [...ids].join(', ');
  const sounds = new Set([...ids, ...(m.screenSound ?? []).map((s) => s.id)]);
  if (!edit.output) problems.push('"output" is missing.');
  if (edit.fps !== undefined && ![24, 25, 30, 50, 60].includes(edit.fps)) problems.push('"fps" must be 24, 25, 30, 50 or 60.');
  if (edit.size && (edit.size.length !== 2 || edit.size.some((n) => !Number.isInteger(n) || n < 2 || n % 2))) problems.push('"size" must be two even whole numbers.');
  for (const id of Object.keys(edit.voices ?? {})) if (!sounds.has(id)) problems.push(`"voices" names "${id}", which is not in this recording. Choose from: ${[...sounds].join(', ')}.`);
  if (!edit.segments?.length) problems.push('"segments" is empty.');
  (edit.segments ?? []).forEach((s, i) => {
    const at = `Segment ${i + 1}`;
    if (!(s.to > s.from)) problems.push(`${at}: "to" must be later than "from".`);
    if (s.from < 0 || s.to > m.duration + 0.05) problems.push(`${at}: runs outside the recording (0 to ${m.duration}).`);
    const layout = s.layout ?? 'grid';
    const [kind, who] = layout.split(':');
    if (layout !== 'grid' && !((kind === 'only' || kind === 'screen') && who && ids.has(who))) {
      problems.push(`${at}: layout "${layout}" is not known. Use "grid", "only:<id>" or "screen:<id>". People: ${known}.`);
    } else if (kind === 'screen' && !m.video.some((v) => v.kind === 'screen' && v.participant === who)) {
      problems.push(`${at}: ${who} did not share a screen.`);
    }
    for (const id of s.mute ?? []) if (!sounds.has(id)) problems.push(`${at}: "mute" names "${id}", which is not in this recording. Choose from: ${[...sounds].join(', ')}.`);
  });
  return problems;
}

// ---- video ----

/** Where in a video file a moment of the recording is, allowing for any drift across the file. */
export function fileTime(v: VideoTrack, at: number): number {
  const progress = v.duration > 0 ? Math.min(1, Math.max(0, (at - v.offset) / v.duration)) : 0;
  return at - (v.offset + (v.endOffset - v.offset) * progress);
}

export function pickTrack(m: Manifest, who: string, kind: VideoTrack['kind'], from: number, to: number): VideoTrack | undefined {
  const overlap = (v: VideoTrack) => Math.min(to, v.offset + v.duration) - Math.max(from, v.offset);
  return m.video.filter((v) => v.participant === who && v.kind === kind && overlap(v) > 0).sort((a, b) => overlap(b) - overlap(a))[0];
}

interface Cell { track: VideoTrack; x: number; y: number; w: number; h: number; fit: boolean }

export function arrange(m: Manifest, s: Segment, [W, H]: [number, number]): Cell[] {
  const [kind, who] = (s.layout ?? 'grid').split(':');
  const cam = (id: string) => pickTrack(m, id, 'camera', s.from, s.to);
  const even = (n: number) => Math.round(n / 2) * 2;
  if (kind === 'screen') {
    const screen = pickTrack(m, who!, 'screen', s.from, s.to);
    const inset = cam(who!);
    const [w, h] = [even(W * 0.22), even(W * 0.22 * (9 / 16))];
    return [
      ...(screen ? [{ track: screen, x: 0, y: 0, w: W, h: H, fit: true }] : []),
      ...(inset ? [{ track: inset, x: W - w - even(W * 0.02), y: H - h - even(W * 0.02), w, h, fit: false }] : []),
    ];
  }
  const tracks = (kind === 'only' ? [who!] : m.participants.map((p) => p.id)).flatMap((id) => cam(id) ?? []);
  const rows = tracks.length <= 2 ? 1 : 2;
  const cols = Math.max(1, Math.ceil(tracks.length / rows));
  const [w, h] = [even(W / cols), even(H / rows)];
  return tracks.map((track, i) => {
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, tracks.length - row * cols);
    return { track, x: even((W - inRow * w) / 2) + (i % cols) * w, y: row * h, w, h, fit: false };
  });
}

function videoArgs(pack: string, m: Manifest, s: Segment, size: [number, number], fps: number, frames: number): string[] {
  const cells = arrange(m, s, size);
  const args = ['-f', 'lavfi', '-i', `color=c=0x0d2506:s=${size[0]}x${size[1]}:r=${fps}`];
  const graph: string[] = [];
  cells.forEach((c, i) => {
    const start = fileTime(c.track, s.from);
    const late = Math.max(0, -start);
    args.push('-ss', Math.max(0, start).toFixed(4), '-t', (frames / fps + 1).toFixed(4), '-i', join(pack, c.track.file));
    const shape = c.fit
      ? `scale=${c.w}:${c.h}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${c.w}:${c.h}:-1:-1:color=0x0d2506`
      : `scale=${c.w}:${c.h}:force_original_aspect_ratio=increase:force_divisible_by=2,crop=${c.w}:${c.h}`;
    // Browsers record a variable frame rate. A steady one is what keeps lips and sound together.
    graph.push(`[${i + 1}:v]fps=${fps}:start_time=0,${shape},setsar=1,format=yuv420p${late ? `,setpts=PTS+${late.toFixed(4)}/TB` : ''}[v${i}]`);
  });
  let last = '[0:v]';
  cells.forEach((c, i) => {
    graph.push(`${last}[v${i}]overlay=${c.x}:${c.y}:eof_action=repeat[o${i}]`);
    last = `[o${i}]`;
  });
  graph.push(`${last}format=yuv420p[out]`);
  return [...args, '-filter_complex', graph.join(';'), '-map', '[out]', '-frames:v', String(frames)];
}

// ---- render ----

async function loadPack(dir: string): Promise<Manifest> {
  const m = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as Manifest;
  if (m.format !== 'recording-studio/edit-pack' || m.version !== 1) throw new Error('This is not an edit pack that these tools understand.');
  return m;
}

export async function loadEdit(file: string) {
  const edit = JSON.parse(await readFile(file, 'utf8')) as Edit;
  const pack = resolve(dirname(file), edit.pack ?? '.');
  const manifest = await loadPack(pack);
  const problems = checkEdit(edit, manifest);
  if (problems.length) throw new Error(`The edit has problems:\n- ${problems.join('\n- ')}`);
  return { edit, pack, manifest };
}

export async function render(file: string, opts: { draft?: boolean } = {}, say: (m: string) => void = console.log): Promise<string> {
  const { edit, pack, manifest: m } = await loadEdit(file);
  const fps = edit.fps ?? 30;
  const full = edit.size ?? [1920, 1080];
  const size: [number, number] = opts.draft ? [640, Math.round((640 * full[1]) / full[0] / 2) * 2] : full;
  const work = join(pack, '.render');
  await mkdir(work, { recursive: true });
  const wanted = resolve(dirname(file), edit.output);
  const ext = extname(wanted).toLowerCase();
  const soundOnly = ['.m4a', '.mp3', '.wav'].includes(ext);
  const output = opts.draft ? wanted.slice(0, -ext.length) + '.draft' + ext : wanted;

  // Unchanged parts are reused, so a small change to a long episode renders quickly.
  const cached = async (key: unknown, suffix: string, make: (path: string) => Promise<unknown>) => {
    const path = join(work, createHash('sha256').update(JSON.stringify(key)).digest('hex').slice(0, 20) + suffix);
    if (!existsSync(path)) {
      const tmp = path.replace(suffix, `.tmp${suffix}`);
      await make(tmp);
      await rename(tmp, path);
    }
    return path;
  };

  const voices = [
    ...m.participants.flatMap((p) => (p.stem ? [{ id: p.id, stem: p.stem, filters: 'highpass=f=80' }] : [])),
    ...(m.screenSound ?? []).map((s) => ({ ...s, filters: 'anull' })),
  ];
  const stems = new Map<string, string>();
  for (const p of voices) {
    const v = edit.voices?.[p.id] ?? {};
    const chain = [v.filters ?? p.filters, ...(v.gain ? [`volume=${v.gain}dB`] : [])].filter(Boolean).join(',');
    stems.set(p.id, await cached(['voice', p.stem, chain, m.duration], '.wav', (out) =>
      ffmpeg(['-i', join(pack, p.stem), '-af', chain, '-ar', String(RATE), '-ac', '1', '-c:a', 'pcm_s24le', '-rf64', 'auto', out])));
  }

  const sounds: string[] = [];
  const pictures: string[] = [];
  for (const [i, s] of edit.segments.entries()) {
    const frames = Math.max(1, Math.round((s.to - s.from) * fps));
    const samples = (frames * RATE) / fps;
    const heard = voices.filter((p) => !s.mute?.includes(p.id));
    sounds.push(await cached(['sound', s.from, frames, fps, heard.map((p) => stems.get(p.id))], '.wav', (out) => {
      const seconds = samples / RATE;
      const inputs = heard.length
        ? heard.flatMap((p) => ['-ss', s.from.toFixed(4), '-t', (seconds + 0.1).toFixed(4), '-i', stems.get(p.id)!])
        : ['-f', 'lavfi', '-i', `anullsrc=r=${RATE}:cl=mono`];
      // Five-millisecond fades stop each cut from clicking.
      const mix = `amix=inputs=${Math.max(1, heard.length)}:normalize=0,apad,atrim=end_sample=${samples},afade=t=in:d=0.005,afade=t=out:st=${(seconds - 0.005).toFixed(4)}:d=0.005`;
      return ffmpeg([...inputs, '-filter_complex', mix, '-c:a', 'pcm_s24le', out]);
    }));
    if (soundOnly) continue;
    say(`Segment ${i + 1} of ${edit.segments.length}`);
    const quality = opts.draft ? ['-preset', 'ultrafast', '-crf', '28'] : ['-preset', 'medium', '-crf', String(edit.quality ?? 18)];
    pictures.push(await cached(['picture', videoArgs('', m, s, size, fps, frames), quality], '.mp4', (out) =>
      ffmpeg([...videoArgs(pack, m, s, size, fps, frames), '-an', '-c:v', 'libx264', ...quality, '-r', String(fps), '-pix_fmt', 'yuv420p',
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', out])));
  }

  const listing = async (name: string, files: string[]) => {
    const path = join(work, name);
    await writeFile(path, files.map((f) => `file '${basename(f)}'`).join('\n') + '\n');
    return path;
  };
  say('Setting the loudness');
  const soundList = await listing('sounds.txt', sounds);
  const joined = ['-f', 'concat', '-safe', '0', '-i', soundList];
  const target = `loudnorm=I=${edit.loudness ?? -16}:TP=-1.5:LRA=11`;
  const report = (await ffmpeg([...joined, '-af', `${target}:print_format=json`, '-f', 'null', '-'], 'info')).toString();
  const measured = JSON.parse(report.slice(report.lastIndexOf('{'), report.lastIndexOf('}') + 1)) as Record<string, string>;
  // Silence measures as minus infinity, which the second pass refuses.
  const second = Number.isFinite(Number(measured.input_i))
    ? `${target}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true`
    : 'anull';
  await mkdir(dirname(output), { recursive: true });
  const tmp = join(work, `finished${ext}`);
  const codec = ext === '.wav' ? ['-c:a', 'pcm_s24le'] : ext === '.mp3' ? ['-c:a', 'libmp3lame', '-b:a', '192k'] : ['-c:a', 'aac', '-b:a', '256k'];
  const videoIn = soundOnly ? [] : ['-f', 'concat', '-safe', '0', '-i', await listing('pictures.txt', pictures)];
  await ffmpeg([...joined, ...videoIn, '-map', '0:a', ...(soundOnly ? [] : ['-map', '1:v', '-c:v', 'copy']),
    '-af', second, '-ar', String(RATE), ...codec, ...(ext === '.mp4' || ext === '.m4a' ? ['-movflags', '+faststart'] : []), tmp]);
  await copyFile(tmp, output);
  await rm(tmp);
  return output;
}

/** One small picture per segment, so that an edit can be checked by eye without rendering it. */
export async function look(file: string): Promise<string> {
  const { edit, pack, manifest } = await loadEdit(file);
  const work = join(pack, '.render', 'look');
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  const full = edit.size ?? [1920, 1080];
  const size: [number, number] = [480, Math.round((480 * full[1]) / full[0] / 2) * 2];
  for (const [i, s] of edit.segments.entries()) {
    const middle = (s.from + s.to) / 2;
    await ffmpeg([...videoArgs(pack, manifest, { ...s, from: middle, to: s.to }, size, 30, 1), join(work, `${String(i).padStart(5, '0')}.png`)]);
  }
  const cols = Math.min(4, edit.segments.length);
  const out = file.replace(/\.json$/, '') + '.look.png';
  await ffmpeg(['-framerate', '1', '-i', join(work, '%05d.png'), '-vf', `tile=${cols}x${Math.ceil(edit.segments.length / cols)}:padding=4`, '-frames:v', '1', out]);
  return out;
}

// ---- transcribe ----

export interface Word { who: string; from: number; to: number; text: string }

/** Speech models invent words in silence, and every stem is mostly silence. Keep only words with sound under them. */
export function dropUnheard(words: Word[], pcm: Float32Array, rate: number): Word[] {
  const step = Math.round(rate / 100);
  const loud: number[] = [];
  for (let i = 0; i + step <= pcm.length; i += step) {
    let sum = 0;
    for (let j = i; j < i + step; j++) sum += pcm[j]! ** 2;
    loud.push(10 * Math.log10(sum / step + 1e-12));
  }
  const heard = loud.filter((d) => d > -60).sort((a, b) => a - b);
  const speech = heard[Math.floor(heard.length * 0.9)] ?? 0;
  const floor = Math.max(-55, speech - 30);
  return words.filter((w) => loud.slice(Math.max(0, Math.floor(w.from * 100) - 10), Math.ceil(w.to * 100) + 10).some((d) => d > floor));
}

export function turns(words: Word[]): Word[] {
  const out: Word[] = [];
  for (const w of [...words].sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && last.who === w.who && w.from - last.to < 1.5) {
      last.text += /^[.,!?;:'’]/.test(w.text) ? w.text : ` ${w.text}`;
      last.to = Math.max(last.to, w.to);
    } else out.push({ ...w });
  }
  return out;
}

const stamp = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;

/** Timed words, straight from whichever program heard them. */
type Heard = { from: number; to: number; text: string }[];

async function hearHere(wav: string, model: string, language: string): Promise<Heard> {
  const out = wav.replace(/\.wav$/, '');
  // One word per entry, split on whole words.
  await run('whisper-cli', ['-m', model, '-l', language, '-f', wav, '-ml', '1', '-sow', '-oj', '-of', out, '-np']);
  const raw = JSON.parse(await readFile(`${out}.json`, 'utf8')) as { transcription: { offsets: { from: number; to: number }; text: string }[] };
  return raw.transcription.map((w) => ({ from: w.offsets.from / 1000, to: w.offsets.to / 1000, text: w.text }));
}

const SPEECH_RATE = 16_000;
const PIECE_SECONDS = 600;

/** Where to divide a long recording for a speech server: the quietest tenth of a second near the end of each piece. */
export function pieces(pcm: Float32Array, rate: number, seconds = PIECE_SECONDS): [number, number][] {
  const out: [number, number][] = [];
  const step = Math.round(rate / 10);
  for (let from = 0; from < pcm.length;) {
    let to = from + seconds * rate;
    if (to >= pcm.length) to = pcm.length;
    else {
      let least = Infinity;
      const end = to;
      for (let at = Math.max(from + step, end - 30 * rate); at + step <= end; at += step) {
        let sum = 0;
        for (let i = at; i < at + step; i++) sum += pcm[i]! ** 2;
        if (sum < least) {
          least = sum;
          to = at + (step >> 1);
        }
      }
    }
    out.push([from, to]);
    from = to;
  }
  return out;
}

/** Servers differ: words may sit at the top or inside each segment, whole or in fragments. A fragment has no space before it. */
export function serverWords(res: { words?: ServerWord[]; segments?: { words?: ServerWord[] }[] }): Heard {
  const lists = res.words?.length ? [res.words] : (res.segments ?? []).map((s) => s.words ?? []);
  const spaced = lists.some((l) => l.some((w) => /^\s/.test(w.word)));
  return lists.flatMap((list) => {
    const out: Heard = [];
    for (const w of list) {
      const last = out.at(-1);
      if (spaced && last && !/^\s/.test(w.word)) {
        last.text += w.word;
        last.to = w.end;
      } else out.push({ from: w.start, to: w.end, text: w.word });
    }
    return out;
  });
}
interface ServerWord { word: string; start: number; end: number }

/** Any server that speaks OpenAI's transcription format, such as whisper.cpp's own, on a machine with a faster graphics card. */
async function hearThere(server: string, pcm: Float32Array, model: string | undefined, language: string, say: (m: string) => void): Promise<Heard> {
  const url = /\/audio\/transcriptions$/.test(server) ? server : `${server.replace(/\/+$/, '').replace(/\/v1$/, '')}/v1/audio/transcriptions`;
  const parts = pieces(pcm, SPEECH_RATE);
  const key = process.env.SPEECH_KEY;
  const heard: Heard = [];
  for (const [i, [from, to]] of parts.entries()) {
    if (parts.length > 1) say(`  part ${i + 1} of ${parts.length}`);
    const form = new FormData();
    form.set('file', new Blob([wavOf(pcm.subarray(from, to), SPEECH_RATE)], { type: 'audio/wav' }), 'speech.wav');
    form.set('model', model ?? 'whisper-1');
    form.set('language', language);
    form.set('response_format', 'verbose_json');
    form.set('timestamp_granularities[]', 'word');
    const res = await fetch(url, { method: 'POST', body: form, headers: key ? { authorization: `Bearer ${key}` } : {} }).catch((e: Error) => {
      throw new Error(`The speech server at ${new URL(url).host} did not answer: ${(e.cause as Error | undefined)?.message ?? e.message}`);
    });
    if (!res.ok) throw new Error(`The speech server answered with an error (${res.status}): ${(await res.text()).slice(0, 300)}`);
    const body = (await res.json()) as { text?: string };
    const words = serverWords(body as Parameters<typeof serverWords>[0]);
    if (!words.length && body.text?.trim()) throw new Error('The speech server sent text without the time of each word, which editing needs. Use a server or model that gives word timestamps.');
    const offset = from / SPEECH_RATE;
    heard.push(...words.map((w) => ({ from: w.from + offset, to: w.to + offset, text: w.text })));
  }
  return heard;
}

function wavOf(pcm: Float32Array, rate: number): Buffer<ArrayBuffer> {
  const out = Buffer.alloc(44 + pcm.length * 2);
  out.write('RIFF', 0);
  out.writeUInt32LE(36 + pcm.length * 2, 4);
  out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(rate, 24);
  out.writeUInt32LE(rate * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36);
  out.writeUInt32LE(pcm.length * 2, 40);
  for (let i = 0; i < pcm.length; i++) out.writeInt16LE(Math.max(-32_768, Math.min(32_767, Math.round(pcm[i]! * 32_767))), 44 + i * 2);
  return out;
}

export async function transcribe(
  pack: string, by: { model?: string; server?: string; language: string }, say: (m: string) => void = console.log,
): Promise<string> {
  const m = await loadPack(pack);
  const work = join(pack, '.render');
  await mkdir(work, { recursive: true });
  const words: Word[] = [];
  for (const p of m.participants.filter((x) => x.stem)) {
    say(`Listening to ${p.name}`);
    const wav = join(work, `${p.id}.16k.wav`);
    await ffmpeg(['-i', join(pack, p.stem!), '-ar', String(SPEECH_RATE), '-ac', '1', '-c:a', 'pcm_s16le', wav]);
    const raw = await ffmpeg(['-i', wav, '-f', 'f32le', '-']);
    const pcm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + (raw.length & ~3)));
    // Each stem holds one voice, so the speaker is always known.
    const heard = by.server ? await hearThere(by.server, pcm, by.model, by.language, say) : await hearHere(wav, by.model!, by.language);
    const found = heard.map((w) => ({ who: p.id, from: w.from, to: w.to, text: w.text.trim() })).filter((w) => w.text && !/^[[(].*[\])]$/.test(w.text));
    words.push(...dropUnheard(found, pcm, SPEECH_RATE));
  }
  words.sort((a, b) => a.from - b.from);
  await writeFile(join(pack, 'words.json'), JSON.stringify(words, null, 0).replaceAll('},{', '},\n{') + '\n');
  const name = new Map(m.participants.map((p) => [p.id, p.name]));
  const out = join(pack, 'transcript.md');
  await writeFile(out, `# ${m.session}\n\n${turns(words).map((t) => `**${name.get(t.who)}** \`${stamp(t.from)} to ${stamp(t.to)}\` (${t.from.toFixed(2)})\n${t.text}`).join('\n\n')}\n`);
  return out;
}

// ---- command line ----

/** What was typed wins over .env. Choosing one way in the command sets the other way's settings aside. */
export function speechSettings(typed: { model?: string; server?: string; language?: string }, env: NodeJS.ProcessEnv) {
  const chosen = typed.server || typed.model;
  const server = typed.server || (chosen ? undefined : env.SPEECH_SERVER) || undefined;
  const model = typed.model || (chosen ? undefined : env.SPEECH_MODEL) || undefined;
  if (!server && !model) {
    throw new Error('Choose how to transcribe. Set SPEECH_MODEL (a whisper.cpp model file) or SPEECH_SERVER (the address of a speech server) in .env, or use --model or --server. docs/EDITING.md explains both.');
  }
  return { server, model, language: typed.language || env.SPEECH_LANGUAGE || 'en' };
}

const HELP = `Usage: node tools/studio.ts <command>

  pull <link> [folder]            Download an edit pack. Run it again to resume.
  transcribe <folder>             Write transcript.md and words.json. Choose how in .env, or with
                                  --model <file>                       whisper.cpp on this computer
                                  --server <address> [--model <name>]  a speech server
                                  --language <code>                    if it is not English
  check <edit.json>               Report mistakes in an edit.
  look <edit.json>                Make one picture that shows every segment.
  render <edit.json> [--draft]    Make the finished video, or sound only if the output is .m4a, .mp3 or .wav.`;

async function main() {
  const settings = new URL('../.env', import.meta.url);
  if (existsSync(settings)) process.loadEnvFile(settings);
  const { positionals: [command, target, extra], values } = parseArgs({
    allowPositionals: true, options: { draft: { type: 'boolean' }, model: { type: 'string' }, server: { type: 'string' }, language: { type: 'string' } },
  });
  if (!command || !target) {
    console.log(HELP);
    process.exit(command ? 1 : 0);
  }
  if (command === 'pull') {
    const dir = await pull(target, extra ?? join('packs', new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')));
    console.log(`Saved to ${dir}\nNext: read ${join(dir, 'EDITING.md')}`);
  } else if (command === 'transcribe') {
    const by = speechSettings(values, process.env);
    console.log(by.server ? `Sending the voices to ${by.server}` : 'Transcribing on this computer');
    console.log(await transcribe(target, by));
  } else if (command === 'check') {
    const { edit } = await loadEdit(target);
    console.log(`No problems. ${edit.segments.length} segments, ${stamp(edit.segments.reduce((n, s) => n + s.to - s.from, 0))} long.`);
  } else if (command === 'look') console.log(await look(target));
  else if (command === 'render') console.log(await render(target, { draft: values.draft }));
  else {
    console.log(HELP);
    process.exit(1);
  }
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  main().catch((e: Error) => {
    console.error(e.message);
    process.exit(1);
  });
}
