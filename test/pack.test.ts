import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { WORDS, type TestStudio, bearer, media, studio, upload } from './helpers.ts';

let s: TestStudio;
before(async () => {
  s = await studio();
  await s.setup();
});
after(() => s.close());

const pcm = (expr: string, seconds: number, rate = 48_000) =>
  media(['-f', 'lavfi', '-i', `aevalsrc='${expr}':s=${rate}:d=${seconds}`, '-f', 's24le'], 'raw');
// Clicks at irregular times, so that there is only one way to line two copies up.
const clicks = (at: number[]) => at.map((t) => `between(t,${t},${t + 0.02})*sin(2*PI*1000*(t-${t}))*0.8`).join('+');

async function sessionWithTake(startedAt: number, seconds: number) {
  const session = await s.newSession('Sync test');
  const takeId = `take${Math.random().toString(36).slice(2, 10)}`;
  s.db.run('INSERT INTO takes (id, session_id, number, started_at, stopped_at) VALUES (?, ?, 1, ?, ?)', takeId, session.id, startedAt, startedAt + seconds * 1000);
  const guest = async (name: string) => (await s.call('POST', `/api/join/${session.guestToken}`, { name, consent: true, wording: WORDS })).json().token as string;
  return { ...session, takeId, guest };
}
const packStatus = async (id: string) => (await s.call('GET', `/api/sessions/${id}`)).json().takes[0];

/** When the first sound louder than a tenth of full scale happens. */
function firstSound(file: string, from = 0): number {
  const raw = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', file, '-ac', '1', '-ar', '48000', '-f', 's16le', '-'], { maxBuffer: 1e9 });
  for (let i = Math.round(from * 48_000); i < raw.length / 2; i++) if (Math.abs(raw.readInt16LE(i * 2)) > 3276) return i / 48_000;
  return -1;
}

test('two people who started at different moments line up in the edit pack', async () => {
  const t0 = Date.now() - 60_000;
  const { id, takeId, guest } = await sessionWithTake(t0, 8);
  const [ann, bob] = [await guest('Ann Lee'), await guest('Bob')];
  const at = [2, 3.3, 5.1];
  // Ann started 100 ms in, Bob 700 ms in, and both hear the clap 2 s into the take.
  const mic = (token: string, track: string, late: number) => upload(s, token, track,
    { takeId, kind: 'mic', mime: 'audio/pcm', startedAt: t0 + late * 1000, sampleRate: 48_000, processedAudio: false },
    pcm(clicks(at.map((t) => t - late)), 7), 288_000, [[48_000, t0 + (late + 1) * 1000], [96_000, t0 + (late + 2) * 1000 + 6]]);
  assert.deepEqual(await mic(ann, 'annmic0001', 0.1), { complete: true, missing: [] });
  await mic(bob, 'bobmic0001', 0.7);
  // Ann's camera clock is 180 ms out. Its sound should correct that.
  const video = media(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=7', '-f', 'lavfi', '-i', `aevalsrc='${clicks(at.map((t) => t - 0.25))}':s=48000:d=7`,
    '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus'], 'webm');
  await upload(s, ann, 'anncam0001', { takeId, kind: 'camera', mime: 'video/webm;codecs=vp9,opus', startedAt: t0 + 430, width: 640, height: 360, fps: 30 }, video, 100_000);
  s.db.run("INSERT INTO markers VALUES ('m1', ?, ?, 'Good bit')", takeId, t0 + 4000);
  s.packs.schedule(takeId);
  await s.packs.idle();

  const take = await packStatus(id);
  assert.equal(take.packStatus, 'ready', s.logs.join('\n'));
  const dir = join(s.dir, 'sessions', id, takeId, 'pack');
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  for (const slug of ['ann-lee', 'bob']) {
    const sound = firstSound(join(dir, 'synced', `${slug}.wav`));
    assert.ok(Math.abs(sound - 2) < 0.002, `${slug} heard the clap at ${sound}`);
  }
  assert.equal(manifest.video[0].alignedBy, 'sound');
  assert.ok(Math.abs(manifest.video[0].offset - 0.25) < 0.01, `camera offset ${manifest.video[0].offset}`);
  assert.deepEqual([manifest.video[0].width, manifest.video[0].height, manifest.video[0].codec], [640, 360, 'vp9']);
  assert.deepEqual(manifest.markers, [{ at: 4, label: 'Good bit' }]);
  assert.ok(existsSync(join(dir, 'synced/mix.m4a')));
  assert.ok(!existsSync(join(s.dir, 'sessions', id, takeId, 'parts/annmic0001')), 'parts are cleared once the track is safe');

  // The pack can be fetched with a link and no sign-in, and only its own files can.
  const { url } = (await s.call('POST', `/api/takes/${takeId}/pack-link`)).json();
  const path = new URL(url).pathname;
  const list = (await s.call('GET', path, undefined, { cookie: '' })).json();
  assert.ok(list.files.some((f: { path: string }) => f.path === 'manifest.json'));
  const partial = await s.call('GET', `${path}/synced/bob.wav`, undefined, { cookie: '', range: 'bytes=0-3' });
  assert.deepEqual([partial.status, partial.body.toString()], [206, 'RIFF']);
  for (const bad of ['..%2F..%2F..%2Fstudio.db', 'nope']) {
    assert.equal((await s.call('GET', `${path}/${bad}`, undefined, { cookie: '' })).status, 404);
  }
  // Plain dots are tidied away before the request leaves, so this asks for /studio.db. With the web app built that is its page.
  const climbed = await s.call('GET', `${path}/../../../../studio.db`, undefined, { cookie: '' });
  assert.ok(!climbed.body.includes('SQLite format'), 'the database must never be served');
  const tar = await s.call('GET', `/api/takes/${takeId}/pack.tar`);
  assert.ok(tar.body.includes('pack/manifest.json'));
});

test('a sound card that runs slow is stretched back into time', async () => {
  const t0 = Date.now() - 900_000;
  const { id, takeId, guest } = await sessionWithTake(t0, 200);
  const token = await guest('Slow');
  // 500 parts per million slow: over 180 s it would end 90 ms early.
  const rate = 48_000 * (1 - 500e-6);
  const realTimes = [1, 180];
  const data = pcm(clicks(realTimes.map((t) => (t * rate) / 48_000)), 190);
  const marks = Array.from({ length: 94 }, (_, i) => [Math.round(rate * 2 * (i + 1)), t0 + 2000 * (i + 1)]);
  await upload(s, token, 'slowmic001', { takeId, kind: 'mic', mime: 'audio/pcm', startedAt: t0, sampleRate: 48_000 }, data, 4_000_000, marks);
  await s.packs.idle();
  const file = join(s.dir, 'sessions', id, takeId, 'pack/synced/slow.wav');
  assert.ok(Math.abs(firstSound(file) - 1) < 0.003);
  assert.ok(Math.abs(firstSound(file, 170) - 180) < 0.003, `late click at ${firstSound(file, 170)}`);
});

test('sound an overloaded computer dropped leaves a gap, not a voice that runs early', async () => {
  const t0 = Date.now() - 900_000;
  const { id, takeId, guest } = await sessionWithTake(t0, 200);
  const token = await guest('Busy');
  // 400 ms go missing at 90 s, and 60 ms more at 140 s.
  const missing = (t: number) => (t > 90 ? 0.4 : 0) + (t > 140 ? 0.06 : 0);
  const realTimes = [1, 100, 180];
  const data = pcm(clicks(realTimes.map((t) => t - missing(t))), 189.5);
  const marks = Array.from({ length: 94 }, (_, i) => [Math.round(48_000 * (2 * (i + 1) - missing(2 * (i + 1) + 0.1))), t0 + 2000 * (i + 1)]);
  await upload(s, token, `busy${takeId}`, { takeId, kind: 'mic', mime: 'audio/pcm', startedAt: t0, sampleRate: 48_000 }, data, 1_000_000, marks);
  s.packs.schedule(takeId);
  await s.packs.idle();
  const dir = join(s.dir, 'sessions', id, takeId, 'pack');
  for (const t of realTimes) {
    const sound = firstSound(join(dir, 'synced/busy.wav'), t - 0.9);
    assert.ok(Math.abs(sound - t) < 0.005, `the sound at ${t} s was heard at ${sound}`);
  }
  const { participants: [busy] } = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  assert.ok(Math.abs(busy.microphones[0].lostMs - 460) < 5, String(busy.microphones[0].lostMs));
});

test('a lost piece is reported, and the host can finish without it', async () => {
  const t0 = Date.now() - 60_000;
  const { id, takeId, guest } = await sessionWithTake(t0, 6);
  const token = await guest('Gone');
  const meta = { takeId, kind: 'mic', mime: 'audio/pcm', startedAt: t0, sampleRate: 48_000 };
  await s.call('PUT', '/api/studio/tracks/gonemic001', meta, bearer(token));
  const { sha } = await import('./helpers.ts');
  const part = pcm('0.5*sin(440*2*PI*t)', 1);
  for (const seq of [0, 1, 3]) {
    await s.call('PUT', `/api/studio/tracks/gonemic001/chunks/${seq}`, part, { ...bearer(token), 'content-type': 'application/octet-stream', 'x-sha256': sha(part) });
  }
  const res = await s.call('POST', '/api/studio/tracks/gonemic001/finish', { totalChunks: 5, marks: [] }, bearer(token));
  assert.deepEqual(res.json(), { complete: false, missing: [2, 4] });
  assert.equal((await packStatus(id)).packStatus, 'waiting');
  await s.call('POST', `/api/takes/${takeId}/finish-without-missing`);
  await s.packs.idle();
  const take = await packStatus(id);
  assert.equal(take.packStatus, 'ready');
  const manifest = JSON.parse(readFileSync(join(s.dir, 'sessions', id, takeId, 'pack/manifest.json'), 'utf8'));
  assert.equal(manifest.participants[0].microphones[0].duration, 2, 'keeps the two seconds before the gap');

  // The guest comes back after all. Their browser deletes its copy as soon as it hears "complete", so that must not be said too early.
  const again = () => s.call('POST', '/api/studio/tracks/gonemic001/finish', { totalChunks: 5, marks: [] }, bearer(token));
  assert.deepEqual((await again()).json(), { complete: false, missing: [2, 4] });
  assert.equal((await packStatus(id)).packStatus, 'ready', 'the host keeps what they had until the rest is here');
  for (const seq of [2, 4]) {
    const put = await s.call('PUT', `/api/studio/tracks/gonemic001/chunks/${seq}`, part, { ...bearer(token), 'content-type': 'application/octet-stream', 'x-sha256': sha(part) });
    assert.equal(put.status, 200);
  }
  assert.deepEqual((await again()).json(), { complete: true, missing: [] });
  await s.packs.idle();
  const whole = JSON.parse(readFileSync(join(s.dir, 'sessions', id, takeId, 'pack/manifest.json'), 'utf8'));
  assert.equal(whole.participants[0].microphones[0].duration, 5, 'the whole recording replaces the short one');
  assert.ok(!existsSync(join(s.dir, 'sessions', id, takeId, 'parts/gonemic001')));
});

test('a damaged video does not cost the rest of the take, and its pieces are kept', async () => {
  const t0 = Date.now() - 60_000;
  const { id, takeId, guest } = await sessionWithTake(t0, 3);
  const token = await guest('Mixed');
  await upload(s, token, 'badcam0001', { takeId, kind: 'camera', mime: 'video/webm', startedAt: t0 }, Buffer.alloc(5000, 7), 2000);
  await upload(s, token, 'goodmic001', { takeId, kind: 'mic', mime: 'audio/pcm', startedAt: t0, sampleRate: 48_000 }, pcm('0.1', 2), 100_000);
  await s.packs.idle();
  const take = await packStatus(id);
  assert.equal(take.packStatus, 'ready');
  assert.deepEqual(take.tracks.map((t: { kind: string; status: string }) => [t.kind, t.status]), [['camera', 'failed'], ['mic', 'ready']]);
  assert.ok(existsSync(join(s.dir, 'sessions', id, takeId, 'parts/badcam0001/0000000.part')));
});

test('deleting a session deletes its files', async () => {
  const { id } = await sessionWithTake(Date.now(), 1);
  const dir = join(s.dir, 'sessions', id);
  execFileSync('mkdir', ['-p', dir]);
  writeFileSync(join(dir, 'x'), 'x');
  await s.call('DELETE', `/api/sessions/${id}`);
  assert.ok(!existsSync(dir));
});

test('the sound of a shared screen gets its own track in the right place, gaps and all', async () => {
  const t0 = Date.now() - 60_000;
  const { id, takeId, guest } = await sessionWithTake(t0, 10);
  const token = await guest('Sharer');
  await upload(s, token, 'sharemic01', { takeId, kind: 'mic', mime: 'audio/pcm', startedAt: t0, sampleRate: 48_000 }, pcm('0', 9), 900_000);
  // Shared 2 s in. The tab is silent, and sends nothing, between 1 s and 4 s, then clicks at 4.5 s: 6.5 s into the take.
  const screen = media(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10:d=6', '-f', 'lavfi', '-i', `aevalsrc='${clicks([4.5])}':s=48000:d=6`,
    '-af', "aselect='lt(t,1)+gte(t,4)'", '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus'], 'webm');
  await upload(s, token, 'sharescr01', { takeId, kind: 'screen', mime: 'video/webm;codecs=vp9,opus', startedAt: t0 + 2000, width: 320, height: 180, fps: 10 }, screen, 100_000);
  await s.packs.idle();
  const dir = join(s.dir, 'sessions', id, takeId, 'pack');
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.screenSound, [{ id: 'sharer.screen', participant: 'sharer', stem: 'synced/sharer.screen.wav' }]);
  assert.equal(firstSound(join(dir, 'synced/sharer.wav')), -1);
  const heard = firstSound(join(dir, 'synced/sharer.screen.wav'));
  assert.ok(Math.abs(heard - 6.5) < 0.03, `heard at ${heard}`);
});
