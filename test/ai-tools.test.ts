import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { allowedRedirect, sameRedirect } from '../server/oauth.ts';
import { WORDS, ORIGIN, type TestStudio, bearer, media, studio, upload } from './helpers.ts';

const BACK = 'https://assistant.example.com/callback';
let s: TestStudio;
before(async () => {
  s = await studio({ AI_TOOLS: 'true' });
  await s.setup();
  await s.app.listen({ port: 0, host: '127.0.0.1' });
});
after(() => s.close());

const form = (o: Record<string, string>) => ({ body: Buffer.from(new URLSearchParams(o).toString()), headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: '' } });
const token = async (o: Record<string, string>) => {
  const { body, headers } = form(o);
  const res = await s.call('POST', '/oauth/token', body, headers);
  return { status: res.status, ...res.json() } as { status: number; access_token: string; refresh_token: string; error: string };
};
async function connect(name = 'Test Assistant') {
  const { client_id } = (await s.call('POST', '/oauth/register', { client_name: name, redirect_uris: [BACK] }, { cookie: '' })).json();
  const verifier = randomBytes(32).toString('base64url');
  const ask = {
    client_id, redirect_uri: BACK, response_type: 'code', state: 'abc', resource: `${ORIGIN}/mcp`,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
  };
  const url = new URL((await s.call('POST', '/api/ai-tools/allow', ask)).json().redirect);
  const code = url.searchParams.get('code')!;
  return { ask, url, code, verifier, exchange: { grant_type: 'authorization_code', code, client_id, redirect_uri: BACK, code_verifier: verifier } };
}
const port = () => (s.app.server.address() as { port: number }).port;
async function assistant(access: string, versionNegotiation?: object) {
  const client = new Client({ name: 'test', version: '1' }, versionNegotiation ? { versionNegotiation } as never : {});
  await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port()}/mcp`), { requestInit: { headers: bearer(access) } }));
  const call = async (name: string, args: object = {}) => {
    const res = await client.callTool({ name, arguments: args as Record<string, unknown> });
    const content = res.content as { type: string; text: string; data: string }[];
    return { bad: Boolean(res.isError), text: content[0]!.text, content, json: () => JSON.parse(content[0]!.text) };
  };
  return { client, call };
}

test('nothing is offered until the owner turns it on', async () => {
  const off = await studio();
  try {
    await off.setup();
    const setting = async () => (await off.call('GET', '/api/settings')).json().aiTools;
    assert.deepEqual(await setting(), { on: false, decided: false });
    for (const url of ['/mcp', '/oauth/token', '/oauth/register']) assert.equal((await off.call('POST', url, {})).status, 404);
    for (const url of ['/.well-known/oauth-authorization-server', '/api/ai-tools']) assert.equal((await off.call('GET', url)).status, 404);
    assert.equal((await off.call('PATCH', '/api/settings', { aiTools: true }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await off.call('PATCH', '/api/settings', { aiTools: true })).status, 200);
    assert.equal((await off.call('GET', '/api/ai-tools')).json().address, 'http://localhost:3000/mcp');
    assert.equal((await off.call('POST', '/mcp', {})).status, 401);
    await off.call('PATCH', '/api/settings', { aiTools: false });
    assert.equal((await off.call('POST', '/mcp', {})).status, 404);
  } finally {
    await off.close();
  }
  const never = await studio({ AI_TOOLS: 'false' });
  try {
    await never.setup();
    assert.equal((await never.call('PATCH', '/api/settings', { aiTools: true })).status, 409);
  } finally {
    await never.close();
  }
});

test('a tool without a key is told where to get one', async () => {
  const res = await s.call('POST', '/mcp', {}, { cookie: '' });
  assert.equal(res.status, 401);
  const where = /resource_metadata="([^"]+)"/.exec(String(res.headers['www-authenticate']))![1]!;
  const about = (await s.call('GET', new URL(where).pathname, undefined, { host: 'localhost:3000' })).json();
  assert.equal(about.resource, `${ORIGIN}/mcp`);
  const server = (await s.call('GET', '/.well-known/oauth-authorization-server', undefined, { host: 'localhost:3000' })).json();
  assert.equal(server.issuer, about.authorization_servers[0]);
  assert.deepEqual(server.code_challenge_methods_supported, ['S256']);
  // The host's own cookie is not a key: a web page they visit must not be able to use it here.
  assert.equal((await s.call('POST', '/mcp', {})).status, 401);
});

test('only safe places can be registered to receive an approval', async () => {
  for (const ok of [BACK, 'http://localhost:9999/x', 'http://127.0.0.1/callback', 'cursor://anysphere.cursor-retrieval/oauth/callback']) assert.ok(allowedRedirect(ok), ok);
  for (const bad of ['http://assistant.example.com/cb', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'https://a@b.example/', 'https://a.example/#x', 'nonsense']) {
    assert.ok(!allowedRedirect(bad), bad);
    assert.equal((await s.call('POST', '/oauth/register', { redirect_uris: [bad] })).status, 400);
  }
  assert.ok(sameRedirect('http://localhost/callback', 'http://localhost:51234/callback'));
  assert.ok(!sameRedirect('http://localhost/callback', 'http://localhost:51234/other'));
  assert.ok(!sameRedirect('https://a.example/cb', 'https://a.example:444/cb'));
});

test('approving needs the signed-in host, on the studio’s own page', async () => {
  const { ask } = await connect();
  assert.equal((await s.call('POST', '/api/ai-tools/allow', ask, { cookie: '' })).status, 401);
  assert.equal((await s.call('POST', '/api/ai-tools/allow', ask, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await s.call('POST', '/api/ai-tools/allow', { ...ask, redirect_uri: 'https://evil.example/cb' })).status, 400);
  assert.equal((await s.call('POST', '/api/ai-tools/allow', { ...ask, resource: 'https://other.example/mcp' })).status, 400);
  assert.equal((await s.call('POST', '/api/ai-tools/allow', { ...ask, code_challenge_method: 'plain' })).status, 400);
  assert.deepEqual((await s.call('POST', '/api/ai-tools/ask', ask)).json(), { name: 'Test Assistant', sentTo: 'assistant.example.com' });
  const no = new URL((await s.call('POST', '/api/ai-tools/refuse', ask)).json().redirect);
  assert.equal(no.searchParams.get('error'), 'access_denied');
});

test('an approval works once, only for the tool that asked, and keys are stored hashed', async () => {
  const a = await connect();
  assert.equal(a.url.searchParams.get('state'), 'abc');
  assert.equal(a.url.searchParams.get('iss'), ORIGIN);
  assert.equal((await token({ ...a.exchange, code_verifier: 'wrong' })).error, 'invalid_grant');
  assert.equal((await token(a.exchange)).error, 'invalid_grant', 'a failed try uses the code up');
  const b = await connect();
  const keys = await token(b.exchange);
  assert.equal(keys.status, 200);
  assert.equal((await token(b.exchange)).error, 'invalid_grant');
  const stored = JSON.stringify(s.db.all('SELECT * FROM ai_grants'));
  assert.ok(!stored.includes(keys.access_token) && !stored.includes(keys.refresh_token));
});

test('a copied old key ends the connection for whoever holds it', async () => {
  const c = await connect('Copied');
  const first = await token(c.exchange);
  const renew = (refresh_token: string) => token({ grant_type: 'refresh_token', refresh_token, client_id: c.ask.client_id });
  const second = await renew(first.refresh_token);
  assert.equal(second.status, 200);
  assert.equal((await s.call('POST', '/mcp', {}, { cookie: '', ...bearer(first.access_token) })).status, 401);
  const third = await renew(first.refresh_token);
  assert.equal(third.status, 200, 'a repeat straight away is a lost answer, not a thief');
  s.db.run('UPDATE ai_grants SET refreshed_at = refreshed_at - 120000');
  assert.equal((await renew(first.refresh_token)).error, 'invalid_grant');
  assert.equal((await renew(third.refresh_token)).error, 'invalid_grant');
});

test('disconnecting a tool stops it at once', async () => {
  const c = await connect('Short-lived');
  const { access_token } = await token(c.exchange);
  const { connected } = (await s.call('GET', '/api/ai-tools')).json() as { connected: { id: string; name: string }[] };
  await s.call('DELETE', `/api/ai-tools/${connected.find((x) => x.name === 'Short-lived')!.id}`);
  assert.equal((await s.call('POST', '/mcp', {}, { cookie: '', ...bearer(access_token) })).status, 401);
});

for (const [era, versionNegotiation] of [['today’s', { mode: 'auto' }], ['older', undefined]] as const) {
  test(`${era} assistants find the tools, and none of them deletes anything`, async () => {
    const { client, call } = await assistant((await token((await connect(era)).exchange)).access_token, versionNegotiation);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name).sort(), ['create_session', 'get_edit', 'get_session', 'list_sessions', 'mark_moment', 'read_transcript', 'render_edit', 'save_edit', 'start_recording', 'stop_recording']);
    assert.ok(tools.every((t) => t.annotations?.destructiveHint !== true));
    assert.match(client.getInstructions() ?? '', /Never start a recording until/);
    assert.equal((await call('list_sessions')).bad, false);
    await client.close();
  });
}

test('from an empty studio to a finished episode, by chat', async () => {
  const { client, call } = await assistant((await token((await connect('Producer')).exchange)).access_token);
  const made = (await call('create_session', { title: 'Tea with Gus' })).json();
  const id = made.session_id as string;
  assert.match(made.invitation_link_for_guests, /\/join\//);

  const early = await call('start_recording', { session_id: id });
  assert.ok(early.bad && /host is not in the studio/.test(early.text));

  // The host and a guest arrive in their browsers.
  const hostToken = (await s.call('POST', `/api/sessions/${id}/enter`)).json().token as string;
  const guestToken = (await s.call('POST', `/api/join/${made.invitation_link_for_guests.split('/').pop()}`, { name: 'Gus', consent: true, wording: WORDS })).json().token as string;
  const arrive = async (t: string) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port()}/ws`, { headers: { origin: ORIGIN } } as never);
    const heard: { t: string }[] = [];
    ws.onmessage = (m) => heard.push(JSON.parse(String(m.data)));
    await new Promise((r) => { ws.onopen = r; });
    const say = (m: object) => ws.send(JSON.stringify(m));
    say({ t: 'hello', token: t });
    const until = async (kind: string) => {
      for (let i = 0; i < 200 && !heard.some((m) => m.t === kind); i++) await new Promise((r) => setTimeout(r, 10));
      assert.ok(heard.some((m) => m.t === kind), `expected ${kind}`);
    };
    await until('welcome');
    return { say, until, close: () => ws.close() };
  };
  const host = await arrive(hostToken);
  const gus = await arrive(guestToken);
  host.say({ t: 'status', status: { ready: true, width: 1920, height: 1080, fps: 30 } });
  await gus.until('peer');
  const notReady = await call('start_recording', { session_id: id });
  assert.ok(notReady.bad && /Not ready yet: Gus/.test(notReady.text));
  gus.say({ t: 'status', status: { ready: true } });
  await host.until('peer');
  await new Promise((r) => setTimeout(r, 50));
  const started = (await call('start_recording', { session_id: id })).json();
  assert.deepEqual(started.recording, ['Holly Host', 'Gus']);
  await gus.until('take');
  assert.equal((await call('mark_moment', { session_id: id, label: 'Good bit' })).bad, false);
  await host.until('marked');
  assert.equal((await call('stop_recording', { session_id: id })).bad, false);
  host.close();
  gus.close();

  const take = started.recording_id as string;
  const at = s.db.get<{ started_at: number }>('SELECT started_at FROM takes WHERE id = ?', take)!.started_at;
  s.db.run('UPDATE takes SET stopped_at = started_at + 6000 WHERE id = ?', take);
  const camera = media(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=6', '-f', 'lavfi', '-i', 'anoisesrc=d=6:a=0.2:seed=4', '-c:v', 'libvpx', '-c:a', 'libopus'], 'webm');
  await upload(s, guestToken, 'gusCamera001', { takeId: take, kind: 'camera', mime: 'video/webm', startedAt: at }, camera, 50_000);
  const mic = media(['-f', 'lavfi', '-i', 'anoisesrc=d=6:a=0.2:seed=4:r=48000', '-ac', '1', '-c:a', 'pcm_s24le'], 'wav').subarray(44);
  await upload(s, guestToken, 'gusMic000001', { takeId: take, kind: 'mic', mime: 'audio/pcm', startedAt: at, sampleRate: 48000 }, mic, 48000 * 3 * 2);
  await s.packs.idle();
  const seen = (await call('get_session', { session_id: id })).json();
  assert.equal(seen.recordings[0].state, 'ready');

  assert.match((await call('read_transcript', { recording_id: take })).text, /not set up to write transcripts/);
  const pack = join(s.edits.dir(s.db.get('SELECT * FROM takes WHERE id = ?', take)!), '../pack');
  writeFileSync(join(pack, 'words.json'), JSON.stringify([
    { who: 'gus', from: 1, to: 1.4, text: 'Hello' }, { who: 'gus', from: 1.5, to: 1.9, text: 'there.' }, { who: 'gus', from: 4.2, to: 4.8, text: 'Goodbye.' }]));
  s.db.run("UPDATE takes SET transcript_status = 'ready' WHERE id = ?", take);
  const heard = await call('read_transcript', { recording_id: take });
  assert.match(heard.text, /\[1\.0-1\.9\] gus: Hello there\./);
  assert.match(heard.text, /Good bit/);
  assert.match((await call('read_transcript', { recording_id: take, from: 4, words: true })).text, /4\.20-4\.80 gus: Goodbye\./);

  const wrong = await call('save_edit', { recording_id: take, segments: [{ from: 1, to: 2, layout: 'only:nobody' }] });
  assert.ok(wrong.bad && /was not saved/.test(wrong.text));
  assert.ok((await call('render_edit', { recording_id: take })).bad, 'there is no edit to make an episode from');
  const saved = await call('save_edit', { recording_id: take, size: [640, 360], gain: { gus: 2 }, segments: [{ from: 1, to: 2 }, { from: 4, to: 5, layout: 'only:gus' }] });
  assert.match(saved.text, /2 segments, 00:00:02\.0 long/);
  assert.equal(Buffer.from(saved.content[1]!.data, 'base64').subarray(1, 4).toString(), 'PNG');
  assert.equal((await call('get_edit', { recording_id: take })).json().segments.length, 2);

  assert.equal((await call('render_edit', { recording_id: take })).bad, false);
  await s.edits.idle();
  await call('render_edit', { recording_id: take, draft: false });
  await s.edits.idle();
  const view = (await s.call('GET', `/api/sessions/${id}`)).json().takes[0];
  assert.equal(view.renderError, null);
  assert.deepEqual(view.episodes.map((e: { name: string }) => e.name), ['episode.draft.mp4', 'episode.mp4']);
  const episode = await s.call('GET', `/api/takes/${take}/episodes/episode.mp4`);
  assert.equal(episode.status, 200);
  assert.equal(episode.body.subarray(4, 8).toString(), 'ftyp');
  assert.equal((await s.call('GET', `/api/takes/${take}/episodes/edit.json`)).status, 404);
  assert.equal((await s.call('GET', `/api/takes/${take}/episodes/episode.mp4`, undefined, { cookie: '' })).status, 401);
  await client.close();
});

test('a tool cannot slip a file name or an ffmpeg filter into an edit', async () => {
  const { client, call } = await assistant((await token((await connect('Sly')).exchange)).access_token);
  const take = s.db.get<{ id: string }>("SELECT id FROM takes WHERE pack_status = 'ready'")!.id;
  await call('save_edit', { recording_id: take, output: '../../../evil.mp4', pack: '/etc', voices: { gus: { filters: 'amovie=/etc/passwd' } }, segments: [{ from: 1, to: 2 }] });
  const kept = JSON.stringify(await s.edits.current(s.db.get('SELECT * FROM takes WHERE id = ?', take)!));
  assert.ok(!/evil|etc|amovie/.test(kept));
  await client.close();
});

test('one host’s tool cannot reach another host’s sessions', async () => {
  const { client, call } = await assistant((await token((await connect('Nosy')).exchange)).access_token);
  s.db.run("INSERT INTO hosts VALUES ('other', 'Other', 'o@example.com', 'x.y', 0, 0)");
  s.db.run("INSERT INTO sessions VALUES ('theirs', 'other', 'Private', 'tok', 0, NULL)");
  s.db.run("INSERT INTO takes (id, session_id, number, started_at, pack_status) VALUES ('theirtake', 'theirs', 1, 0, 'ready')");
  assert.ok((await call('get_session', { session_id: 'theirs' })).bad);
  assert.ok((await call('stop_recording', { session_id: 'theirs' })).bad);
  for (const name of ['read_transcript', 'get_edit', 'render_edit']) assert.ok((await call(name, { recording_id: 'theirtake' })).bad);
  assert.ok(!(await call('list_sessions')).text.includes('Private'));
  await client.close();
});
