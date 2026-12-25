import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { WORDS, ORIGIN, type TestStudio, studio } from './helpers.ts';

let s: TestStudio;
before(async () => {
  s = await studio();
  await s.setup();
  await s.app.listen({ port: 0, host: '127.0.0.1' });
});
after(() => s.close());

interface Msg { t: string; risks?: { name: string; code: string }[] }
async function arrive(token: string) {
  const { port } = s.app.server.address() as { port: number };
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: ORIGIN });
  const heard: Msg[] = [];
  ws.on('message', (m) => heard.push(JSON.parse(m.toString()) as Msg));
  await new Promise((r) => ws.once('open', r));
  ws.send(JSON.stringify({ t: 'hello', token }));
  const until = async (what: string, ok: (m: Msg) => boolean, ms = 3000) => {
    for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 10))) if (heard.some(ok)) return;
    assert.fail(`never heard: ${what}`);
  };
  await until('welcome', (m) => m.t === 'welcome');
  const status = (o: object) => ws.send(JSON.stringify({ t: 'status', status: { ready: true, recording: true, ...o } }));
  return { ws, heard, until, status, risks: () => heard.filter((m) => m.t === 'risks').at(-1)?.risks?.map((r) => `${r.name} ${r.code}`) };
}
async function recording() {
  const { id, guestToken } = await s.newSession();
  const hostToken = (await s.call('POST', `/api/sessions/${id}/enter`)).json().token as string;
  const token = (await s.call('POST', `/api/join/${guestToken}`, { name: 'Gus', consent: true, wording: WORDS })).json().token as string;
  const [host, gus] = [await arrive(hostToken), await arrive(token)];
  host.ws.send(JSON.stringify({ t: 'start' }));
  await gus.until('take', (m) => m.t === 'take');
  const marks = () => s.db.all<{ label: string }>('SELECT m.label FROM markers m JOIN takes t ON t.id = m.take_id WHERE t.session_id = ? ORDER BY m.at', id).map((m) => m.label);
  return { host, gus, token, marks };
}
const risky = (code: string) => (m: Msg) => Boolean(m.t === 'risks' && m.risks?.some((r) => r.code === code));
const calm = (m: Msg, i = 0) => Boolean(m.t === 'risks' && m.risks?.length === 0 && i >= 0);

test('a risk reaches the host at once, is marked, and is taken back when it passes', async () => {
  const { host, gus, marks } = await recording();
  gus.status({ risk: 'silent' });
  await host.until('silent', risky('silent'));
  assert.ok(!gus.heard.some((m) => m.t === 'risks'), 'a guest is not told about other people’s faults');
  gus.status({ risk: '' });
  host.heard.length = 0;
  await host.until('all clear', calm);
  assert.deepEqual(marks(), ['Problem: No sound is coming from Gus’s microphone.', 'Gus is being recorded again']);
});

test('a poor call or a slow upload never raises the alarm, and nor does nonsense', async () => {
  const { host, gus, marks } = await recording();
  gus.status({ weak: true, pendingBytes: 9e9, risk: 'toString' });
  gus.status({ weak: true, risk: '<b>x</b>' });
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(!host.heard.some((m) => m.t === 'risks' && m.risks?.length));
  assert.deepEqual(marks(), []);
});

test('a closed tab is told apart from someone leaving, and coming back clears it', async () => {
  const { host, gus, token } = await recording();
  gus.ws.close(1001);
  await host.until('closed', risky('closed'));
  const again = await arrive(token);
  await new Promise((r) => setTimeout(r, 50));
  host.heard.length = 0;
  again.status({});
  await new Promise((r) => setTimeout(r, 200));
  again.ws.close(1000);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(!host.heard.some((m) => m.t === 'risks' && m.risks?.length), 'leaving on purpose is not a fault');
});

test('a broken line is only a risk once it has lasted', async () => {
  const { host, gus } = await recording();
  gus.ws.terminate();
  await new Promise((r) => setTimeout(r, 1000));
  assert.ok(!host.heard.some((m) => m.t === 'risks' && m.risks?.length));
  await host.until('lost', risky('lost'), 9000);
});
