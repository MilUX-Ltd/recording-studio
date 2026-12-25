// What a stranger, or a guest who means harm, can throw at a studio that is open to the internet.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, renameSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import * as auth from '../server/auth.ts';
import { ORIGIN, WORDS, type TestStudio, bearer, media, sha, studio, upload } from './helpers.ts';

let s: TestStudio;
let port: number;
before(async () => {
  s = await studio({ MAX_PARTICIPANTS: '2', AI_TOOLS: 'true' });
  await s.setup();
  await s.app.listen({ port: 0, host: '127.0.0.1' });
  port = (s.app.server.address() as { port: number }).port;
});
after(() => s.close());

const raw = (text: string) => new Promise<string>((resolve) => {
  const c = connect(port, '127.0.0.1', () => c.write(text));
  let heard = '';
  c.on('data', (d) => (heard += d.toString()));
  c.on('close', () => resolve(heard));
  c.on('error', () => resolve(heard));
});
const alive = async () => (await fetch(`http://127.0.0.1:${port}/healthz`)).status === 200;
const voice = (seconds: number) => media(['-f', 'lavfi', '-i', `aevalsrc='0.3*sin(440*2*PI*t)':s=48000:d=${seconds}`, '-f', 's24le'], 'raw');
const join_ = async (guestToken: string, name: string) =>
  (await s.call('POST', `/api/join/${guestToken}`, { name, consent: true, wording: WORDS })).json().token as string;
async function take(seconds: number) {
  const session = await s.newSession();
  const takeId = `take${Math.random().toString(36).slice(2, 10)}`;
  const t0 = Date.now() - 60_000;
  s.db.run('INSERT INTO takes (id, session_id, number, started_at, stopped_at) VALUES (?, ?, 1, ?, ?)', takeId, session.id, t0, t0 + seconds * 1000);
  const pack = join(s.dir, 'sessions', session.id, takeId, 'pack');
  return { ...session, takeId, t0, pack, meta: { takeId, kind: 'mic', mime: 'audio/pcm', startedAt: t0, sampleRate: 48_000 } };
}
const arrive = async (token: string) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: ORIGIN });
  const heard: Record<string, unknown>[] = [];
  ws.on('message', (m) => heard.push(JSON.parse(m.toString()) as Record<string, unknown>));
  await new Promise((r) => ws.once('open', r));
  ws.send(JSON.stringify({ t: 'hello', token }));
  const code = await new Promise<number>((r) => {
    ws.once('message', () => r(0));
    ws.once('close', r);
  });
  return { ws, heard, code };
};

test('a malformed connection does not stop the studio', async () => {
  const upgrade = (path: string) => `GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`;
  assert.match(await raw(upgrade('//')), /403/);
  for (let i = 0; i < 20; i++) {
    await new Promise<void>((r) => {
      const c = connect(port, '127.0.0.1', () => {
        c.write(upgrade('/nope'));
        c.resetAndDestroy();
        r();
      });
      c.on('error', () => {});
    });
  }
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(await alive());
});

test('a stranger is turned away before the studio reads what they send', async () => {
  const head = (path: string, method: string) => `${method} ${path} HTTP/1.1\r\nHost: x\r\nContent-Type: application/octet-stream\r\nContent-Length: 60000000\r\nConnection: close\r\n\r\n`;
  // None of the body is sent, so only a studio that does not wait for it can answer.
  assert.match(await raw(head('/api/studio/tracks/abcdefgh/chunks/0', 'PUT')), /^HTTP\/1.1 401/);
  assert.match(await raw(head('/api/login', 'POST')), /^HTTP\/1.1 4(13|15)/);
  assert.ok(s.app.server.requestTimeout > 0, 'an upload that never ends is dropped');
});

test('nonsense about time from one guest does not spoil the recording for everyone', async () => {
  const t = await take(3);
  const [good, bad] = [await join_(t.guestToken, 'Good'), await join_(t.guestToken, 'Bad')];
  await upload(s, good, 'goodtrack1', t.meta, voice(3), 200_000);
  await s.packs.idle();
  assert.ok(existsSync(join(t.pack, 'synced/good.wav')));
  await upload(s, bad, 'badtrack01', t.meta, voice(1), 200_000, [[0, t.t0 + 9e12], [48_000, t.t0 + 9e12 + 1000]]);
  await s.packs.idle();
  const { packStatus } = (await s.call('GET', `/api/sessions/${t.id}`)).json().takes[0];
  assert.equal(packStatus, 'ready');
  const manifest = JSON.parse(readFileSync(join(t.pack, 'manifest.json'), 'utf8'));
  assert.ok(manifest.duration < 65, `the take is ${manifest.duration} seconds long`);
  assert.equal(manifest.participants.find((p: { id: string }) => p.id === 'bad').microphones[0].offset, 0);
});

test('files that are ready stay ready when a rebuild fails', async () => {
  const t = await take(2);
  const token = await join_(t.guestToken, 'Gus');
  await upload(s, token, 'firsttrack', t.meta, voice(2), 200_000);
  await s.packs.idle();
  const stem = readFileSync(join(t.pack, 'synced/gus.wav'));
  const file = s.db.get<{ file: string }>("SELECT file FROM tracks WHERE id = 'firsttrack'")!.file;
  renameSync(join(t.pack, file), join(t.pack, `${file}.gone`));
  s.db.run("UPDATE takes SET pack_status = 'waiting' WHERE id = ?", t.takeId);
  s.packs.schedule(t.takeId);
  await s.packs.idle();
  assert.deepEqual(readFileSync(join(t.pack, 'synced/gus.wav')), stem);
});

test('someone removed can finish what they recorded, but not add to the session later', async () => {
  const t = await take(2);
  const token = await join_(t.guestToken, 'Gone');
  const removed = (ago: number) => s.db.run("UPDATE participants SET removed_at = ? WHERE name = 'Gone'", Date.now() - ago);
  removed(60_000);
  assert.equal((await s.call('PUT', '/api/studio/tracks/latetrack1', t.meta, bearer(token))).status, 200);
  removed(25 * 3_600_000);
  assert.equal((await s.call('PUT', '/api/studio/tracks/latetrack2', t.meta, bearer(token))).status, 403);
  const part = Buffer.from('abc');
  assert.equal((await s.call('PUT', '/api/studio/tracks/latetrack1/chunks/0', part,
    { ...bearer(token), 'content-type': 'application/octet-stream', 'x-sha256': sha(part) })).status, 200);
});

test('a full studio still has room for its host', async () => {
  const { id, guestToken } = await s.newSession();
  const guests = [];
  for (const name of ['A', 'B', 'C']) guests.push(await arrive(await join_(guestToken, name)));
  assert.deepEqual(guests.map((g) => g.code), [0, 4008, 4008], 'one of the two places is kept for the host');
  const host = await arrive((await s.call('POST', `/api/sessions/${id}/enter`)).json().token as string);
  assert.equal(host.code, 0);
  for (const g of [...guests, host]) g.ws.terminate();
});

test('a guest cannot make the studio repeat large messages to them', async () => {
  const { guestToken } = await s.newSession();
  const g = await arrive(await join_(guestToken, 'Echo'));
  const id = g.heard[0]!.id;
  const big = 'x'.repeat(100_000);
  g.ws.send(JSON.stringify({ t: 'signal', to: id, data: big }));
  g.ws.send(JSON.stringify({ t: 'ping', c: big }));
  g.ws.send(JSON.stringify({ t: 'ping', c: 5 }));
  while (!g.heard.some((m) => m.c === 5)) await new Promise((r) => setTimeout(r, 10));
  assert.ok(!JSON.stringify(g.heard).includes('xxx'));
  g.ws.terminate();
});

test('an edit cannot be made far longer than its recording', async () => {
  const t = await take(10);
  await upload(s, await join_(t.guestToken, 'Gus'), 'edittrack1', t.meta, voice(10), 500_000);
  await s.packs.idle();
  const row = s.db.get('SELECT * FROM takes WHERE id = ?', t.takeId) as never;
  const loops = (n: number) => ({ segments: Array.from({ length: n }, () => ({ from: 0, to: 10 })) });
  assert.deepEqual(await s.edits.save(row, loops(2)), []);
  assert.match((await s.edits.save(row, loops(50))).join(), /twice as long/);
});

test('sign-in only answers the studio’s own pages', async () => {
  const form = { email: 'host@example.com', password: 'correct horse battery' };
  assert.equal((await s.call('POST', '/api/login', form, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await s.call('POST', '/api/login', Buffer.from(new URLSearchParams(form).toString()), { 'content-type': 'application/x-www-form-urlencoded' })).status, 415);
  assert.equal((await s.call('POST', '/api/login', form)).status, 200);
});

test('one home on IPv6 counts as one address', () => {
  assert.equal(auth.addressKey('2001:db8:1:2:3:4:5:6'), auth.addressKey('2001:db8:1:2::9'));
  assert.notEqual(auth.addressKey('2001:db8:1:2::9'), auth.addressKey('2001:db8:1:3::9'));
  assert.equal(auth.addressKey('::ffff:192.0.2.1'), '192.0.2.1');
  assert.equal(auth.addressKey('2001:db8::1'), auth.addressKey('2001:db8:0:0:ffff::1'));
});

test('a crowd of unapproved AI tools does not keep a real one out', async () => {
  for (let i = 0; i < 200; i++) s.db.run('INSERT INTO ai_tools VALUES (?, ?, ?, ?)', `crowd${i}`, 'Crowd', '[]', Date.now() - 1000 + i);
  const res = await s.call('POST', '/oauth/register', { client_name: 'Real', redirect_uris: ['https://tool.example/back'] }, { cookie: '' });
  assert.equal(res.status, 201);
  assert.ok(!s.db.get("SELECT 1 FROM ai_tools WHERE id = 'crowd0'"), 'the oldest made way');
});

test('deleting waits until the recordings can really be deleted', async () => {
  const t = await take(1);
  renameSync(join(s.dir, '.recording-studio'), join(s.dir, '.away'));
  try {
    assert.equal((await s.call('DELETE', `/api/sessions/${t.id}`)).status, 503);
  } finally {
    renameSync(join(s.dir, '.away'), join(s.dir, '.recording-studio'));
  }
  assert.equal((await s.call('GET', `/api/sessions/${t.id}`)).status, 200);
  assert.equal((await s.call('DELETE', `/api/sessions/${t.id}`)).status, 200);
});

// Last, because it changes the password.
test('a new password also ends the host’s places in studios and their AI connections', async () => {
  const { id } = await s.newSession();
  const { token } = (await s.call('POST', `/api/sessions/${id}/enter`)).json();
  const host = s.db.get<{ id: string }>('SELECT id FROM hosts')!.id;
  s.db.run("INSERT INTO ai_tools VALUES ('t1', 'T', '[]', 0)");
  s.db.run("INSERT INTO ai_grants VALUES ('g1', 't1', ?, 0, 0, 'a', 0, 'b', 0, NULL)", host);
  execFileSync('node', ['server/cli.ts', 'set', 'Holly Host', 'host@example.com'], { env: { ...process.env, DATA_DIR: s.dir } });
  assert.equal((await s.call('GET', '/api/studio/me', undefined, bearer(token))).status, 403);
  assert.equal(s.db.get('SELECT 1 FROM ai_grants'), undefined);
});
