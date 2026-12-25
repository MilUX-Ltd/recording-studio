import assert from 'node:assert/strict';
import { test } from 'node:test';
import { explain } from '../mac/reach.ts';
import { type Secrets, defaults, hasToken, heal, lineSays, problems, tidyToken } from '../mac/settings.ts';

const nothing = (): Secrets => ({ tunnelToken: '', relayToken: '', speechKey: '', setupCode: 'x' });

test('a new app has nothing to choose before it can start', () => {
  assert.deepEqual(problems(defaults('/Movies'), nothing()), []);
  assert.equal(defaults('/Movies').begun, false);
});

test('half-finished settings are turned off, and finished ones are kept', () => {
  const half = { ...defaults('/Movies'), reach: 'own' as const, address: 'studio.example.com', speech: 'server' as const, speechServer: 'nowhere', relayKeyId: 'abc' };
  const healed = heal(half, nothing());
  assert.deepEqual([healed.reach, healed.speech, healed.relayKeyId], ['here', 'none', '']);
  assert.equal(healed.address, 'studio.example.com', 'what was typed is still there to finish');
  assert.deepEqual(problems(healed, nothing()), []);
  const whole = { ...half, speechServer: 'http://192.0.2.10:8080' };
  assert.deepEqual(heal(whole, { ...nothing(), tunnelToken: 't', relayToken: 'r' }), whole);
});

test('the token is found in whichever command was copied', () => {
  const token = `eyJ${'a1B2'.repeat(20)}`;
  assert.equal(tidyToken(`sudo cloudflared service install ${token}\n`), token);
  assert.equal(tidyToken(`cloudflared tunnel run --token ${token}`), token);
});

test('a command copied by hand, with its middle hidden, is not taken for a whole one', () => {
  assert.ok(!hasToken('cloudflared.exe service install eyJhIjoi********************MSJ9'));
  assert.ok(hasToken(`cloudflared.exe service install eyJ${'a1B2'.repeat(20)}`));
});

test('Cloudflare’s own words say whether the connection is up', () => {
  assert.equal(lineSays('2026-01-01T00:00:00Z INF Registered tunnel connection connIndex=0 location=lhr01'), 'ok');
  assert.equal(lineSays('ERR Register tunnel error from server side error="Unauthorized: Invalid tunnel secret"'), 'refused');
  assert.equal(lineSays('Provided Tunnel token is not valid.'), 'refused');
  assert.equal(lineSays('INF Starting tunnel tunnelID=x'), null);
});

test('each way an address can fail says what to do', () => {
  const says = (status: number) => explain(status, 'https://studio.example.com');
  assert.match(says(0), /Nobody can find studio\.example\.com yet/);
  assert.match(says(530), /same tunnel/);
  assert.match(says(502), /http and not https/);
  assert.match(says(302), /Access/);
  assert.match(says(404), /Something else answers/);
  assert.match(says(-1), /not answering/);
});
