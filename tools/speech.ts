// Turns each voice into timed words. Used by the server as soon as a recording is ready, and by tools/studio.ts.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { setPriority, tmpdir } from 'node:os';
import { join } from 'node:path';

export interface SpeechChoice { model?: string | undefined; server?: string | undefined; language: string }

export function run(cmd: string, args: string[]): Promise<Buffer> {
  return new Promise((done, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    // Transcripts and episodes can wait. A recording that is arriving cannot.
    try {
      if (child.pid) setPriority(child.pid, 10);
    } catch { /* It ran and finished already, or the system does not allow it. */ }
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
export const ffmpeg = (args: string[], level = 'error') => run('ffmpeg', ['-hide_banner', '-loglevel', level, '-nostdin', '-y', ...args]);

/** What was typed wins over .env. Choosing one way in the command sets the other way's settings aside. */
export function speechSettings(typed: { model?: string; server?: string; language?: string }, env: NodeJS.ProcessEnv): SpeechChoice {
  const chosen = typed.server || typed.model;
  const server = typed.server || (chosen ? undefined : env.SPEECH_SERVER) || undefined;
  const model = typed.model || (chosen ? undefined : env.SPEECH_MODEL) || undefined;
  if (!server && !model) {
    throw new Error('Choose how to transcribe. Set SPEECH_MODEL (a whisper.cpp model file) or SPEECH_SERVER (the address of a speech server) in .env, or use --model or --server. docs/TRANSCRIPTS.md explains both.');
  }
  return { server, model, language: typed.language || env.SPEECH_LANGUAGE || 'en' };
}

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

export const stamp = (s: number) => `${String(Math.floor(s / 3600)).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;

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
  pack: string, by: SpeechChoice, say: (m: string) => void = console.log,
): Promise<string> {
  const m = JSON.parse(await readFile(join(pack, 'manifest.json'), 'utf8')) as { session: string; participants: { id: string; name: string; stem: string | null }[] };
  const work = await mkdtemp(join(tmpdir(), 'recording-studio-speech-'));
  try {
    return await listen(pack, work, m, by, say);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function listen(pack: string, work: string, m: { session: string; participants: { id: string; name: string; stem: string | null }[] }, by: SpeechChoice, say: (m: string) => void) {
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
  // Swapped in whole, so that nobody downloads half a transcript.
  const save = async (file: string, text: string) => {
    await writeFile(`${join(pack, file)}.tmp`, text, { mode: 0o600 });
    await rename(`${join(pack, file)}.tmp`, join(pack, file));
    return join(pack, file);
  };
  await save('words.json', JSON.stringify(words, null, 0).replaceAll('},{', '},\n{') + '\n');
  const name = new Map(m.participants.map((p) => [p.id, p.name]));
  return save('transcript.md', `# ${m.session}\n\n${turns(words).map((t) => `**${name.get(t.who)}** \`${stamp(t.from)} to ${stamp(t.to)}\` (${t.from.toFixed(2)})\n${t.text}`).join('\n\n')}\n`);
}
