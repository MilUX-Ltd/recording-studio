import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { RateLimit, signPack, turnCredentials, verifyPack } from '../server/auth.ts';
import { loadConfig } from '../server/config.ts';
import { WORDS, type TestStudio, bearer, sha, studio } from './helpers.ts';

let s: TestStudio;
before(async () => {
  s = await studio();
});
after(() => s.close());

test('setup needs the code from the log, and works only once', async () => {
  const form = { token: 'wrong', name: 'A', email: 'a@example.com', password: 'long enough password' };
  assert.equal((await s.call('POST', '/api/setup', form)).status, 403);
  assert.equal((await s.call('POST', '/api/setup', { ...form, token: 'setup-code', password: 'short' })).status, 400);
  await s.setup();
  assert.equal((await s.call('POST', '/api/setup', { ...form, token: 'setup-code' })).status, 409);
});

test('login accepts the right password only', async () => {
  assert.equal((await s.call('POST', '/api/login', { email: 'host@example.com', password: 'nope' })).status, 401);
  const ok = await s.call('POST', '/api/login', { email: 'HOST@example.com', password: 'correct horse battery' });
  assert.equal(ok.status, 200);
  assert.match(String(ok.headers['set-cookie']), /HttpOnly; SameSite=Strict/);
});

test('host pages refuse strangers and requests from other sites', async () => {
  const { id } = await s.newSession();
  assert.equal((await s.call('POST', '/api/sessions', { title: 'x' }, { origin: 'https://evil.example' })).status, 403);
  for (const url of ['/api/sessions', `/api/sessions/${id}`]) assert.equal((await s.call('GET', url, undefined, { cookie: '' })).status, 401);
});

test('one host cannot see another host’s session', async () => {
  const { id } = await s.newSession();
  s.db.run("INSERT INTO hosts VALUES ('other', 'Other', 'o@example.com', 'x.y', 0, 0)");
  s.db.run("UPDATE sessions SET host_id = 'other' WHERE id = ?", id);
  assert.equal((await s.call('GET', `/api/sessions/${id}`)).status, 404);
  assert.equal((await s.call('DELETE', `/api/sessions/${id}`)).status, 404);
  assert.equal((await s.call('POST', `/api/sessions/${id}/enter`)).status, 404);
});

test('a guest joins by link, must consent, and loses the link when it is replaced', async () => {
  const { id, guestToken } = await s.newSession('Chat');
  assert.deepEqual((await s.call('GET', `/api/join/${guestToken}`, undefined, { cookie: '' })).json(), { sessionId: id, title: 'Chat', hostName: 'Holly Host', consent: WORDS });
  assert.equal((await s.call('POST', `/api/join/${guestToken}`, { name: 'Gus', consent: false, wording: WORDS })).status, 400);
  const { token } = (await s.call('POST', `/api/join/${guestToken}`, { name: 'Gus', consent: true, wording: WORDS })).json();
  assert.equal((await s.call('GET', '/api/studio/me', undefined, bearer(token))).json().role, 'guest');
  assert.ok(s.db.get<{ consent_at: number }>("SELECT consent_at FROM participants WHERE name = 'Gus'")!.consent_at > 0);
  await s.call('POST', `/api/sessions/${id}/guest-link`);
  assert.equal((await s.call('GET', `/api/join/${guestToken}`)).status, 404);
  // Someone already inside keeps their place.
  assert.equal((await s.call('GET', '/api/studio/me', undefined, bearer(token))).status, 200);
});

test('a host can write what guests agree to, and the words each guest saw are kept', async () => {
  const { id, guestToken } = await s.newSession('Interview');
  const consent = 'I agree to take part in this interview.\nIt will be deleted after 30 days.';
  await s.call('PATCH', `/api/sessions/${id}`, { consent });
  assert.equal((await s.call('GET', `/api/join/${guestToken}`)).json().consent, consent);
  assert.equal((await s.call('POST', `/api/join/${guestToken}`, { name: 'Gus', consent: true, wording: WORDS })).status, 409, 'nobody agrees to words they did not see');
  assert.equal((await s.call('POST', `/api/join/${guestToken}`, { name: 'Gus', consent: true, wording: consent })).status, 200);
  await s.call('PATCH', `/api/sessions/${id}`, { consent: 'Something else' });
  const view = (await s.call('GET', `/api/sessions/${id}`)).json();
  assert.equal(view.title, 'Interview');
  assert.equal(view.agreed[0].wording, consent);
  const next = await s.newSession('Second interview');
  assert.equal((await s.call('GET', `/api/join/${next.guestToken}`)).json().consent, 'Something else');
  await s.call('PATCH', `/api/sessions/${next.id}`, { consent: '' });
  assert.equal((await s.call('GET', `/api/join/${next.guestToken}`)).json().consent, WORDS);
});

test('a guest’s token opens nothing that belongs to the host or to another guest', async () => {
  const { id, guestToken } = await s.newSession();
  const join = async (name: string) => (await s.call('POST', `/api/join/${guestToken}`, { name, consent: true, wording: WORDS })).json().token as string;
  const [gus, gail] = [await join('Gus'), await join('Gail')];
  assert.equal((await s.call('GET', `/api/sessions/${id}`, undefined, { ...bearer(gus), cookie: '' })).status, 401);
  s.db.run("INSERT INTO takes (id, session_id, number, started_at) VALUES ('takeA', ?, 1, ?)", id, Date.now());
  const meta = { takeId: 'takeA', kind: 'mic', mime: 'audio/pcm', startedAt: Date.now() };
  assert.equal((await s.call('PUT', '/api/studio/tracks/trackAAAA', meta, bearer(gus))).status, 200);
  assert.equal((await s.call('PUT', '/api/studio/tracks/trackAAAA', meta, bearer(gail))).status, 409);
  const part = Buffer.from('abc');
  const put = (token: string, body = part, digest = sha(part)) => s.call('PUT', '/api/studio/tracks/trackAAAA/chunks/0', body,
    { ...bearer(token), 'content-type': 'application/octet-stream', 'x-sha256': digest });
  assert.equal((await put(gail)).status, 404);
  assert.equal((await put(gus, part, 'bad')).status, 422);
  assert.equal((await put(gus)).status, 200);
  assert.equal((await put(gus)).status, 200, 'sending the same piece twice is harmless');
  assert.equal((await put(gus, Buffer.from('xyz'), sha(Buffer.from('xyz')))).status, 409);
  const other = await s.newSession();
  const outsider = (await s.call('POST', `/api/join/${other.guestToken}`, { name: 'O', consent: true, wording: WORDS })).json().token;
  assert.equal((await s.call('PUT', '/api/studio/tracks/trackBBBB', meta, bearer(outsider))).status, 404);
});

test('a track may not start hours outside its take', async () => {
  const { id, guestToken } = await s.newSession();
  const { token } = (await s.call('POST', `/api/join/${guestToken}`, { name: 'G', consent: true, wording: WORDS })).json();
  s.db.run("INSERT INTO takes (id, session_id, number, started_at) VALUES ('takeC', ?, 1, ?)", id, Date.now());
  const meta = { takeId: 'takeC', kind: 'mic', mime: 'audio/pcm', startedAt: Date.now() - 86_400_000 };
  assert.equal((await s.call('PUT', '/api/studio/tracks/trackCCCC', meta, bearer(token))).status, 400);
});

test('pack links expire and cannot be altered', () => {
  const link = signPack('secret', 'take1', 2000);
  assert.equal(verifyPack('secret', link, 1000), 'take1');
  assert.equal(verifyPack('secret', link, 3000), null);
  assert.equal(verifyPack('secret', link.replace('take1', 'take2'), 1000), null);
  assert.equal(verifyPack('secret', link.replace('2000', '9999'), 1000), null);
  assert.equal(verifyPack('other', link, 1000), null);
});

test('rate limit, TURN credentials and configuration checks', () => {
  const limit = new RateLimit(2, 1000);
  assert.deepEqual([limit.allow('a', 0), limit.allow('a', 1), limit.allow('a', 2), limit.allow('b', 2), limit.allow('a', 2000)], [true, true, false, true, true]);
  // Checked against: echo -n "43200:p1" | openssl dgst -sha1 -hmac secret -binary | base64
  assert.deepEqual(turnCredentials('secret', 'p1', 0), { username: '43200:p1', credential: TURN_EXPECTED });
  assert.throws(() => loadConfig({ PUBLIC_URL: 'http://studio.example.com' }), /https/);
  assert.throws(() => loadConfig({ TURN_URLS: 'turn:x', TURN_SECRET: 'short' }), /TURN_SECRET/);
  assert.throws(() => loadConfig({ PORT: 'abc' }), /PORT/);
});

test('every response carries the security headers', async () => {
  const res = await s.call('GET', '/api/status');
  assert.match(String(res.headers['content-security-policy']), /default-src 'none'/);
  assert.equal(res.headers['referrer-policy'], 'no-referrer');
});

const TURN_EXPECTED = 'Kd/g6Hy45LCaA6wUb/aLhPT10dw=';
