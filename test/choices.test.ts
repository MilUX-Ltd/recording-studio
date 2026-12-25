// The choices each person makes when they install the studio.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../server/config.ts';
import { Ice } from '../server/ice.ts';
import { speechSettings } from '../tools/speech.ts';
import { WORDS, bearer, media, sha, studio, upload } from './helpers.ts';

const scratch = () => mkdtempSync(join(tmpdir(), 'studio-choice-'));

test('recordings go to the chosen folder and the database stays behind; a missing share stops uploads without losing them', async () => {
  const nas = join(scratch(), 'nas');
  const s = await studio({ RECORDINGS_DIR: nas });
  await s.setup();
  const session = await s.newSession();
  const token = (await s.call('POST', `/api/join/${session.guestToken}`, { name: 'Gus', consent: true, wording: WORDS })).json().token as string;
  s.db.run('INSERT INTO takes (id, session_id, number, started_at) VALUES (?, ?, 1, ?)', 'take000001', session.id, Date.now());
  await s.call('PUT', '/api/studio/tracks/nasmic0001', { takeId: 'take000001', kind: 'mic', mime: 'audio/pcm', startedAt: Date.now(), sampleRate: 48_000 }, bearer(token));
  const part = Buffer.alloc(300, 1);
  const send = (seq: number) => s.call('PUT', `/api/studio/tracks/nasmic0001/chunks/${seq}`, part, { ...bearer(token), 'content-type': 'application/octet-stream', 'x-sha256': sha(part) });
  assert.equal((await send(0)).status, 200);
  assert.ok(existsSync(join(nas, 'sessions', session.id)));
  assert.ok(existsSync(join(s.dir, 'studio.db')));
  assert.ok(!existsSync(join(s.dir, 'sessions')) && !existsSync(join(nas, 'studio.db')));

  // The share drops, leaving the bare folder it was mounted on.
  renameSync(nas, `${nas}.away`);
  assert.equal((await send(1)).status, 503, 'an answer that browsers try again');
  assert.equal((await s.call('GET', '/api/sessions')).json().freeBytes, null);
  assert.ok(!existsSync(nas), 'nothing is written in its place');
  renameSync(`${nas}.away`, nas);
  assert.equal((await send(1)).status, 200);
  await s.close();
  rmSync(join(nas, '..'), { recursive: true });
});

test('another studio’s recordings folder is not taken over', async () => {
  const nas = scratch();
  const first = await studio({ RECORDINGS_DIR: nas });
  const second = await studio({ RECORDINGS_DIR: nas });
  assert.match(second.logs.join(), /recordings are not in/);
  assert.deepEqual(first.logs, []);
  assert.deepEqual(readdirSync(nas), ['.recording-studio']);
  await first.close();
  await second.close();
  rmSync(nas, { recursive: true });
});

test('a host at the server can use localhost while guests use the public address', async () => {
  const s = await studio({ PUBLIC_URL: 'https://studio.example.com' });
  await s.setup();
  const { id } = (await s.call('POST', '/api/sessions', { title: 'Home' })).json();
  assert.match((await s.call('GET', `/api/sessions/${id}`)).json().guestUrl, /^https:\/\/studio\.example\.com\/join\//);
  const cookie = async (origin: string) => String((await s.call('POST', '/api/login', { email: 'host@example.com', password: 'correct horse battery' }, { origin })).headers['set-cookie']);
  assert.doesNotMatch(await cookie('http://localhost:3000'), /Secure/);
  assert.match(await cookie('https://studio.example.com'), /Secure/);
  assert.equal((await s.call('POST', '/api/sessions', { title: 'x' }, { origin: 'http://localhost:4000' })).status, 403);
  await s.close();
});

test('behind a proxy, a made-up forwarding address does not dodge the limit on sign-in attempts', async () => {
  const s = await studio({ TRUST_PROXY: 'true' });
  await s.setup();
  const attempt = (forwarded: string) => s.call('POST', '/api/login', { email: 'host@example.com', password: 'wrong password' }, { 'x-forwarded-for': forwarded });
  for (let i = 0; i < 10; i++) assert.equal((await attempt(`198.51.100.${i}, 203.0.113.9`)).status, 401);
  assert.equal((await attempt('198.51.100.99, 203.0.113.9')).status, 429);
  assert.equal((await attempt('203.0.113.10')).status, 401, 'someone else can still sign in');
  await s.close();
});

test('Cloudflare’s relay is asked for credentials, and a fault there does not stop the studio', async () => {
  let status = 201;
  const asked: { url: string | undefined; auth: string | undefined }[] = [];
  const cloud = createServer((req, res) => {
    asked.push({ url: req.url, auth: req.headers.authorization });
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ iceServers: [{ urls: ['stun:stun.example.com'] }, { urls: ['turns:turn.example.com:443?transport=tcp'], username: 'u', credential: 'c' }] }));
  }).listen(0, '127.0.0.1');
  await new Promise((r) => cloud.once('listening', r));
  const env = { CLOUDFLARE_TURN_KEY_ID: 'key1', CLOUDFLARE_TURN_TOKEN: 'secret1', CLOUDFLARE_TURN_API: `http://127.0.0.1:${(cloud.address() as AddressInfo).port}` };
  const logs: string[] = [];
  const settle = async (ice: Ice) => {
    for (let i = 0; i < 50 && !ice.for('p').length && !logs.length; i++) await new Promise((r) => setTimeout(r, 20));
  };
  const ice = new Ice(loadConfig(env), (m) => logs.push(m));
  await settle(ice);
  assert.deepEqual(asked, [{ url: '/v1/turn/keys/key1/credentials/generate-ice-servers', auth: 'Bearer secret1' }]);
  assert.equal(ice.for('p')[1]!.credential, 'c');
  ice.close();
  status = 403;
  const broken = new Ice(loadConfig({ ...env, STUN_URLS: 'stun:other.example.com' }), (m) => logs.push(m));
  for (let i = 0; i < 50 && !logs.length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(broken.for('p'), [{ urls: ['stun:other.example.com'] }]);
  assert.match(logs[0]!, /403/);
  assert.doesNotMatch(logs[0]!, /secret1/);
  broken.close();
  cloud.close();
  assert.throws(() => loadConfig({ CLOUDFLARE_TURN_KEY_ID: 'only' }), /both/);
});

test('transcription follows .env, and the command line wins', () => {
  const env = { SPEECH_SERVER: 'http://speech.example.com:8000', SPEECH_MODEL: 'large-v3', SPEECH_LANGUAGE: 'cy' };
  assert.deepEqual(speechSettings({}, env), { server: env.SPEECH_SERVER, model: 'large-v3', language: 'cy' });
  assert.deepEqual(speechSettings({ model: '/models/a.bin' }, env), { server: undefined, model: '/models/a.bin', language: 'cy' });
  assert.deepEqual(speechSettings({ server: 'http://b.example.com' }, env), { server: 'http://b.example.com', model: undefined, language: 'cy' });
  assert.deepEqual(speechSettings({}, { SPEECH_MODEL: '/m.bin' }), { server: undefined, model: '/m.bin', language: 'en' });
  assert.throws(() => speechSettings({}, {}), /Choose how to transcribe/);
});

test('each recording is transcribed by itself, and a speech server that is down can be tried again', async () => {
  let up = false;
  const speech = createServer((req, res) => {
    req.resume().on('end', () => res.writeHead(up ? 200 : 503).end(JSON.stringify({ text: 'Hello', words: [{ word: 'Hello', start: 0.5, end: 1 }] })));
  }).listen(0, '127.0.0.1');
  await new Promise((r) => speech.once('listening', r));
  const s = await studio({ SPEECH_SERVER: `http://127.0.0.1:${(speech.address() as AddressInfo).port}` });
  await s.setup();
  const session = await s.newSession();
  const token = (await s.call('POST', `/api/join/${session.guestToken}`, { name: 'Gus', consent: true, wording: WORDS })).json().token as string;
  const t0 = Date.now() - 60_000;
  s.db.run('INSERT INTO takes (id, session_id, number, started_at, stopped_at) VALUES (?, ?, 1, ?, ?)', 'takespeech', session.id, t0, t0 + 2000);
  await upload(s, token, 'speechmic1', { takeId: 'takespeech', kind: 'mic', mime: 'audio/pcm', startedAt: t0, sampleRate: 48_000 },
    media(['-f', 'lavfi', '-i', 'sine=f=300:d=2:r=48000', '-f', 's24le', '-ac', '1'], 'raw'), 100_000);
  await s.packs.idle();
  const take = async () => (await s.call('GET', `/api/sessions/${session.id}`)).json().takes[0];
  assert.deepEqual([(await take()).packStatus, (await take()).transcriptStatus], ['ready', 'failed'], 'the recording is ready all the same');
  assert.match((await take()).transcriptError, /503/);
  up = true;
  assert.equal((await s.call('POST', '/api/takes/takespeech/transcribe')).status, 200);
  await s.packs.idle();
  assert.equal((await take()).transcriptStatus, 'ready');
  assert.match((await s.call('GET', '/api/takes/takespeech/files/transcript.md')).body.toString(), /\*\*Gus\*\*.*\nHello/);
  await s.close();
  speech.close();
});
