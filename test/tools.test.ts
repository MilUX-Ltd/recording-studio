import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { type Manifest, type Word, arrange, checkEdit, dropUnheard, fileTime, look, pull, render, turns } from '../tools/studio.ts';

const dir = mkdtempSync(join(tmpdir(), 'studio-tools-'));
const ff = (...args: string[]) => execFileSync('ffmpeg', ['-loglevel', 'error', '-nostdin', '-y', ...args], { cwd: dir });
const manifest: Manifest = {
  format: 'recording-studio/edit-pack', version: 1, session: 'Test', duration: 10,
  participants: [{ id: 'ann', name: 'Ann', role: 'host', stem: 'synced/ann.wav' }, { id: 'bob', name: 'Bob', role: 'guest', stem: 'synced/bob.wav' }],
  video: [
    { kind: 'camera', file: 'video/ann.mp4', participant: 'ann', offset: 0.5, endOffset: 0.5, duration: 9.5 },
    { kind: 'camera', file: 'video/bob.mp4', participant: 'bob', offset: 0, endOffset: 0, duration: 10 },
  ],
  markers: [],
};
before(() => {
  mkdirSync(join(dir, 'video'));
  mkdirSync(join(dir, 'synced'));
  // Ann's picture flashes white and her sound starts at the same moment, 4 s into the recording. Her camera started 0.5 s late.
  ff('-f', 'lavfi', '-i', "color=red:s=320x180:r=30:d=9.5,geq=lum='if(gte(T,3.5),235,60)':cb=128:cr=128", 'video/ann.mp4');
  ff('-f', 'lavfi', '-i', 'color=blue:s=320x180:r=30:d=10', 'video/bob.mp4');
  ff('-f', 'lavfi', '-i', "aevalsrc='if(gte(t,4),0.3*sin(2*PI*500*t),0)':s=48000:d=10", '-c:a', 'pcm_s24le', 'synced/ann.wav');
  ff('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono', '-t', '10', '-c:a', 'pcm_s24le', 'synced/bob.wav');
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest));
});
after(() => rmSync(dir, { recursive: true, force: true }));

test('a rendered cut keeps picture and sound together, in the order written', async () => {
  const file = join(dir, 'edit.json');
  writeFileSync(file, JSON.stringify({
    output: 'out.mp4', size: [640, 360], segments: [{ from: 1, to: 2.5, layout: 'grid' }, { from: 3, to: 6, layout: 'only:ann' }, { from: 0, to: 0.4, layout: 'only:ann' }],
  }));
  const quiet = () => {};
  const out = await render(file, {}, quiet);
  const luma = ff2(out, ['-vf', 'scale=1:1,format=gray', '-f', 'rawvideo']);
  assert.equal(luma.length, 147, 'frames: 45 + 90 + 12');
  const flash = luma.findIndex((v) => v > 180) / 30;
  const pcm = ff2(out, ['-ac', '1', '-ar', '48000', '-f', 's16le']);
  let beep = 0;
  while (Math.abs(pcm.readInt16LE(beep * 2)) < 1500) beep++;
  assert.ok(Math.abs(flash - 2.5) < 0.05, `flash ${flash}`);
  assert.ok(Math.abs(beep / 48_000 - 2.5) < 0.02, `beep ${beep / 48_000}`);
  assert.ok(luma[140]! < 60, 'before Ann’s camera started there is only background');
  const again = Date.now();
  await render(file, {}, quiet);
  assert.ok(Date.now() - again < 3000, 'an unchanged edit reuses its segments');
  assert.ok(readFileSync(await look(file)).length > 500);
});
const ff2 = (file: string, args: string[]) => execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, ...args, '-'], { maxBuffer: 1e9 });

test('sound only, with an entirely silent episode', async () => {
  const file = join(dir, 'quiet.json');
  writeFileSync(file, JSON.stringify({ output: 'quiet.mp3', segments: [{ from: 0, to: 2, mute: ['ann', 'bob'] }] }));
  const out = await render(file, {}, () => {});
  assert.match(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type:format=duration', '-of', 'csv', out]).toString(), /stream,audio\s+format,2\.0/);
});

test('mistakes in an edit are explained', () => {
  const problems = checkEdit({ output: 'a.mp4', fps: 29.97, voices: { zed: {} }, segments: [{ from: 5, to: 4 }, { from: 0, to: 99, layout: 'only:zed' }, { from: 0, to: 1, layout: 'screen:ann' }] }, manifest);
  assert.equal(problems.length, 6);
  assert.match(problems.join('\n'), /did not share a screen/);
});

test('layouts fill the picture and never overlap', () => {
  for (const n of [1, 2, 3, 4, 5, 6]) {
    const people = Array.from({ length: n }, (_, i) => `p${i}`);
    const m: Manifest = { ...manifest, participants: people.map((id) => ({ id, name: id, role: 'guest', stem: null })),
      video: people.map((id) => ({ kind: 'camera', file: id, participant: id, offset: 0, endOffset: 0, duration: 10 })) };
    const cells = arrange(m, { from: 0, to: 1 }, [1920, 1080]);
    assert.equal(cells.length, n);
    for (const a of cells) {
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= 1920 && a.y + a.h <= 1080);
      for (const b of cells) if (a !== b) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
    }
  }
});

test('camera drift is spread across the file', () => {
  const v = { ...manifest.video[0]!, offset: 1, endOffset: 1.1, duration: 100 };
  assert.equal(fileTime(v, 1), 0);
  assert.ok(Math.abs(fileTime(v, 51) - 49.95) < 1e-9);
});

test('words invented during silence are dropped, and turns read naturally', () => {
  const rate = 16_000;
  const pcm = Float32Array.from({ length: rate * 4 }, (_, i) => (i < rate ? 0.2 * Math.sin(i / 5) : 0.0001 * Math.sin(i)));
  const words: Word[] = [{ who: 'ann', from: 0.2, to: 0.6, text: 'Hello' }, { who: 'ann', from: 3, to: 3.4, text: 'Thanks for watching' }];
  assert.deepEqual(dropUnheard(words, pcm, rate).map((w) => w.text), ['Hello']);
  const said = turns([{ who: 'a', from: 0, to: 1, text: 'Yes' }, { who: 'a', from: 1, to: 1.1, text: ',' }, { who: 'b', from: 1.2, to: 2, text: 'No' }, { who: 'b', from: 9, to: 10, text: 'Maybe' }]);
  assert.deepEqual(said.map((t) => t.text), ['Yes,', 'No', 'Maybe']);
});

test('pull resumes a broken download and refuses to write outside its folder', async () => {
  const data = Buffer.from('0123456789');
  let files = [{ path: 'video/a.bin', bytes: 10 }];
  const ranges: (string | undefined)[] = [];
  const server = createServer((req, res) => {
    if (req.url === '/pack/x') return void res.end(JSON.stringify({ files }));
    ranges.push(req.headers.range);
    const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0);
    res.writeHead(from ? 206 : 200).end(data.subarray(from));
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const link = `http://127.0.0.1:${(server.address() as AddressInfo).port}/pack/x`;
  const into = join(dir, 'pulled');
  mkdirSync(join(into, 'video'), { recursive: true });
  writeFileSync(join(into, 'video/a.bin.part'), data.subarray(0, 4));
  await pull(link, into, () => {});
  assert.deepEqual(readFileSync(join(into, 'video/a.bin')), data);
  assert.deepEqual(ranges, ['bytes=4-']);
  files = [{ path: '../../evil', bytes: 10 }];
  await assert.rejects(pull(link, into, () => {}), /unsafe/);
  server.close();
});
