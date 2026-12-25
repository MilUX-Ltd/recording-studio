// Several people recording in one studio: the owner looks after it, and nobody reaches anyone else's recordings.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { Db } from '../server/db.ts';
import { type TestStudio, studio } from './helpers.ts';

let s: TestStudio;
let owner = '';
before(async () => {
  s = await studio();
  await s.setup();
  owner = String((await s.call('POST', '/api/login', { email: 'host@example.com', password: 'correct horse battery' })).headers['set-cookie']).split(';')[0]!;
});
after(() => s.close());

const PASSWORD = 'a long enough password';
const as = (cookie: string) => (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, body?: object) => s.call(method, url, body, { cookie });
const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]!;
const tokenIn = (url: string) => url.split('#')[1]!;
async function invited(name: string) {
  const { url } = (await as(owner)('POST', '/api/hosts/invites', { note: name })).json();
  assert.match(url, /^http:\/\/localhost:3000\/account#[\w-]{20,}$/);
  const res = await as('')('POST', '/api/account', { token: tokenIn(url), name, email: `${name}@example.com`, password: PASSWORD });
  assert.equal(res.status, 200);
  return { cookie: cookieOf(res), url };
}
/** A finished recording with a file of a known size. */
async function recorded(cookie: string, title: string, bytes: number) {
  const { id } = (await as(cookie)('POST', '/api/sessions', { title })).json();
  const takeId = `take${Math.random().toString(36).slice(2, 10)}`;
  s.db.run("INSERT INTO takes (id, session_id, number, started_at, stopped_at, pack_status) VALUES (?, ?, 1, ?, ?, 'ready')", takeId, id, Date.now() - 60_000, Date.now());
  const dir = join(s.dir, 'sessions', id, takeId);
  mkdirSync(join(dir, 'pack'), { recursive: true });
  writeFileSync(join(dir, 'pack', 'voice.wav'), Buffer.alloc(bytes));
  return { id: id as string, takeId, dir };
}

test('the owner invites someone, once per link, and each sees only their own', async () => {
  const { cookie, url } = await invited('ada');
  assert.equal((await as('')('POST', '/api/account', { token: tokenIn(url), name: 'Eve', email: 'eve@example.com', password: PASSWORD })).status, 404);
  assert.equal((await as(cookie)('GET', '/api/status')).json().host.owner, false);
  const mine = await recorded(owner, 'Private to the owner', 5000);
  const theirs = await recorded(cookie, 'Private to Ada', 7000);
  for (const [who, not] of [[cookie, mine], [owner, theirs]] as const) {
    for (const path of [`/api/sessions/${not.id}`, `/api/takes/${not.takeId}/pack.tar`, `/api/takes/${not.takeId}/files/voice.wav`]) assert.equal((await as(who)('GET', path)).status, 404, path);
    assert.equal((await as(who)('DELETE', `/api/takes/${not.takeId}`)).status, 404);
    assert.ok(!(await as(who)('GET', '/api/settings')).body.toString().includes(not.takeId));
  }
  const { hosts } = (await as(owner)('GET', '/api/hosts')).json();
  assert.deepEqual(hosts.map((h: { name: string; bytes: number }) => [h.name, h.bytes]), [['Holly Host', 5000], ['ada', 7000]]);
  assert.ok(!(await as(owner)('GET', '/api/hosts')).body.toString().includes('Private to Ada'));
});

test('someone who is not the owner cannot look after accounts or change the studio', async () => {
  const { cookie } = await invited('bo');
  const id = s.db.get<{ id: string }>("SELECT id FROM hosts WHERE name = 'Holly Host'")!.id;
  assert.equal((await as(cookie)('GET', '/api/hosts')).status, 403);
  assert.equal((await as(cookie)('POST', '/api/hosts/invites', { note: 'x' })).status, 403);
  assert.equal((await as(cookie)('POST', `/api/hosts/${id}/reset`)).status, 403);
  assert.equal((await as(cookie)('DELETE', `/api/hosts/${id}`)).status, 403);
  assert.equal((await as(cookie)('PATCH', '/api/settings', { aiTools: true })).status, 403);
  assert.equal((await as(cookie)('GET', '/api/settings')).json().recordings.where, null);
  assert.equal((await as(owner)('DELETE', `/api/hosts/${id}`)).status, 400, 'the owner cannot remove themselves');
});

test('an invitation can be cancelled, and runs out', async () => {
  const link = async () => tokenIn((await as(owner)('POST', '/api/hosts/invites', { note: 'Cy' })).json().url);
  const cancelled = await link();
  const { invites } = (await as(owner)('GET', '/api/hosts')).json();
  await as(owner)('DELETE', `/api/hosts/invites/${invites[0].id}`);
  assert.equal((await as('')('POST', '/api/account/look', { token: cancelled })).status, 404);
  const old = await link();
  assert.deepEqual((await as('')('POST', '/api/account/look', { token: old })).json(), { owner: 'Holly Host', reset: null });
  s.db.run('UPDATE host_invites SET expires_at = 1');
  assert.equal((await as('')('POST', '/api/account/look', { token: old })).status, 404);
});

test('a reset link sets a new password and closes what the old one opened', async () => {
  const { cookie } = await invited('di');
  const id = s.db.get<{ id: string }>("SELECT id FROM hosts WHERE name = 'di'")!.id;
  const { url } = (await as(owner)('POST', `/api/hosts/${id}/reset`)).json();
  assert.equal((await as('')('POST', '/api/account/look', { token: tokenIn(url) })).json().reset, 'di@example.com');
  assert.equal((await as('')('POST', '/api/account', { token: tokenIn(url), password: 'another long password' })).status, 200);
  assert.equal((await as(cookie)('GET', '/api/sessions')).status, 401);
  assert.equal((await as('')('POST', '/api/account', { token: tokenIn(url), password: 'another long password' })).status, 404);
  assert.equal((await as('')('POST', '/api/login', { email: 'di@example.com', password: 'another long password' })).status, 200);
});

test('people change their own password only if they know it', async () => {
  const { cookie } = await invited('ed');
  assert.equal((await as(cookie)('POST', '/api/account/password', { current: 'wrong', password: 'another long password' })).status, 403);
  const res = await as(cookie)('POST', '/api/account/password', { current: PASSWORD, password: 'another long password' });
  assert.equal(res.status, 200);
  assert.equal((await as(cookie)('GET', '/api/sessions')).status, 401);
  assert.equal((await as(cookieOf(res))('GET', '/api/sessions')).status, 200);
});

test('removing someone deletes their recordings and lets nobody in as them', async () => {
  const { cookie } = await invited('flo');
  const r = await recorded(cookie, 'Gone', 100);
  const id = s.db.get<{ id: string }>("SELECT id FROM hosts WHERE name = 'flo'")!.id;
  assert.equal((await as(owner)('DELETE', `/api/hosts/${id}`)).status, 200);
  assert.ok(!existsSync(r.dir));
  assert.equal((await as(cookie)('GET', '/api/sessions')).status, 401);
  assert.equal(s.db.get('SELECT 1 FROM sessions WHERE id = ?', r.id), undefined);
});

test('a host downloads a recording, is told that they have, then deletes only that one', async () => {
  const { cookie } = await invited('gil');
  const a = await recorded(cookie, 'First', 300_000);
  mkdirSync(join(a.dir, 'edits', '.work'), { recursive: true });
  writeFileSync(join(a.dir, 'edits', 'episode.mp4'), 'the finished episode');
  const b = await recorded(cookie, 'Second', 400);
  const list = async () => (await as(cookie)('GET', '/api/settings')).json().recordings.list as { id: string; bytes: number; downloadedAt: number | null }[];
  assert.equal((await list()).find((t) => t.id === a.takeId)!.downloadedAt, null);

  await s.app.listen({ port: 0, host: '127.0.0.1' });
  const { port } = s.app.server.address() as { port: number };
  const get = (init: RequestInit = {}) => fetch(`http://127.0.0.1:${port}/api/takes/${a.takeId}/pack.tar`, { headers: { cookie }, ...init });
  const tar = Buffer.from(await (await get()).arrayBuffer());
  assert.ok(tar.includes('pack/voice.wav') && tar.includes('edits/episode.mp4') && !tar.includes('.work'));
  for (let i = 0; i < 50 && !(await list()).find((t) => t.id === a.takeId)!.downloadedAt; i++) await new Promise((r) => setTimeout(r, 20));
  assert.ok((await list()).find((t) => t.id === a.takeId)!.downloadedAt! > Date.now() - 60_000);

  assert.equal((await as(cookie)('DELETE', `/api/takes/${a.takeId}`)).status, 200);
  assert.ok(!existsSync(a.dir) && existsSync(b.dir));
  assert.deepEqual((await list()).map((t) => t.id), [b.takeId]);
  s.db.run('UPDATE takes SET stopped_at = NULL WHERE id = ?', b.takeId);
  assert.equal((await as(cookie)('DELETE', `/api/takes/${b.takeId}`)).status, 409, 'not while recording');
});

test('a studio from before accounts keeps everything, and its first host becomes the owner', () => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-old-'));
  try {
    new Db(dir).close();
    const raw = new DatabaseSync(join(dir, 'studio.db'));
    raw.exec(`DROP TABLE host_invites; ALTER TABLE hosts DROP COLUMN owner; ALTER TABLE takes DROP COLUMN downloaded_at; ALTER TABLE tracks DROP COLUMN cut_short; PRAGMA user_version = 3;
      INSERT INTO hosts VALUES ('late', 'Late', 'l@example.com', 'x.y', 20), ('first', 'First', 'f@example.com', 'x.y', 10);
      INSERT INTO sessions (id, host_id, title, guest_token, created_at) VALUES ('s', 'first', 'Kept', 'g', 1);
      INSERT INTO takes (id, session_id, number, started_at) VALUES ('t', 's', 1, 1);`);
    raw.close();
    const db = new Db(dir);
    assert.deepEqual(db.all<{ id: string }>('SELECT id FROM hosts WHERE owner = 1').map((h) => h.id), ['first']);
    assert.ok(db.get("SELECT 1 FROM takes t JOIN sessions s ON s.id = t.session_id WHERE s.title = 'Kept'"));
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
