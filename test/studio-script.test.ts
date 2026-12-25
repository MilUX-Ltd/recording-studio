import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { busy } from '../server/busy.ts';
import { studio } from './helpers.ts';

const dir = mkdtempSync(join(tmpdir(), 'studio-script-'));
after(() => rmSync(dir, { recursive: true, force: true }));
mkdirSync(join(dir, 'deploy'));
mkdirSync(join(dir, 'bin'));
cpSync(join(import.meta.dirname, '../deploy/studio.sh'), join(dir, 'deploy/studio.sh'));
// Stand-ins for Docker and the internet. Both write down what they were asked.
writeFileSync(join(dir, 'bin/docker'), `#!/bin/sh
echo "docker $*" >> "${dir}/asked"
[ "$REFUSED" = yes ] && { echo 'permission denied' >&2; exit 1; }
case "$*" in
  *' ps '*) echo app; echo tunnel ;;
  *' logs '*) echo "$TUNNEL_LOG" ;;
  *' exec '*) echo "$BUSY_SAYS"; exit "\${BUSY:-0}" ;;
esac
`);
writeFileSync(join(dir, 'bin/curl'), `#!/bin/sh
echo "curl $*" >> "${dir}/asked"
case "$*" in
  *dns-query*) [ "$PUBLIC" = no ] && echo '{"Status":3}' || echo '{"Status":0,"Answer":[{}]}' ;;
  *127.0.0.1*|*100.64*) exit 0 ;;
  *) exit "\${FAKE_WEB:-0}" ;;
esac
`);
for (const f of ['docker', 'curl']) chmodSync(join(dir, 'bin', f), 0o755);

const TOKEN = `ey${'Ab3_'.repeat(40)}`;
const HOME = 'DOMAIN=studio.example.com\nTURN_URLS=\n';
function run(args: string[], env: Record<string, string> = {}, file = `${HOME}TUNNEL_TOKEN=${TOKEN}\n`, input = '') {
  writeFileSync(join(dir, '.env'), file);
  writeFileSync(join(dir, 'asked'), '');
  const r = spawnSync('sh', [join(dir, 'deploy/studio.sh'), ...args], { encoding: 'utf8', input, env: { PATH: `${dir}/bin:${process.env.PATH}`, STUDIO_WAIT: '1', ...env } });
  return { code: r.status, says: r.stdout + r.stderr, asked: readFileSync(join(dir, 'asked'), 'utf8') };
}

test('the studio is not turned off while something would be interrupted, unless you insist', () => {
  const no = run(['off'], { BUSY: '1', BUSY_SAYS: 'Not safe to turn off yet' });
  assert.equal(no.code, 1);
  assert.match(no.says, /Not safe/);
  assert.doesNotMatch(no.asked, / stop/);
  assert.match(run(['off', '--anyway'], { BUSY: '1' }).asked, / stop/);
  assert.match(run(['off']).asked, / stop/);
});

test('it starts the parts that this kind of server needs', () => {
  const parts = (env: string) => /up -d --no-deps (.*)/.exec(run(['on'], {}, env).asked)?.[1];
  assert.equal(parts(`${HOME}TUNNEL_TOKEN=${TOKEN}\n`), 'app tunnel');
  assert.equal(parts(`${HOME}TUNNEL_TOKEN=\n`), 'app');
  assert.equal(parts('DOMAIN=studio.example.com\nTURN_SECRET=abc\n'), 'app caddy turn');
  assert.equal(parts('DOMAIN=studio.example.com\nAPP_BIND=100.64.0.10\n'), 'app');
  assert.equal(parts('DOMAIN=studio.example.com\nAPP_UPSTREAM=100.64.0.10:3000\n'), 'caddy turn');
});

test('a token is taken from the whole command, kept private and never shown', () => {
  const r = run(['token'], { TUNNEL_LOG: 'INF Registered tunnel connection' }, `${HOME}TUNNEL_TOKEN=old\nMIN_FREE_GB=20\n`, `sudo cloudflared service install ${TOKEN}\n`);
  assert.equal(r.code, 0, r.says);
  assert.match(r.says, /connected to Cloudflare/);
  assert.ok(!r.says.includes(TOKEN) && !r.asked.includes(TOKEN));
  assert.equal(readFileSync(join(dir, '.env'), 'utf8'), `${HOME}MIN_FREE_GB=20\nTUNNEL_TOKEN=${TOKEN}\n`);
  assert.equal(statSync(join(dir, '.env')).mode & 0o777, 0o600);
});

test('a token hidden by stars, or cut short, changes nothing', () => {
  for (const bad of ['cloudflared service install eyJhIjoi*****', 'eyJhIjoi', '', 'hello']) {
    const r = run(['token'], {}, undefined, `${bad}\n`);
    assert.equal(r.code, 1, bad);
    assert.match(r.says, /Nothing has changed/);
    assert.match(readFileSync(join(dir, '.env'), 'utf8'), new RegExp(TOKEN));
  }
});

test('a Docker that refuses is not mistaken for a studio that is off', () => {
  const r = run(['status'], { REFUSED: 'yes' });
  assert.equal(r.code, 1);
  assert.match(r.says, /Docker did not answer/);
  assert.doesNotMatch(r.says, /studio is off/);
});

test('it says why guests cannot get in, and never looks up an address that does not exist yet', () => {
  assert.match(run(['status']).says, /Guests can reach https:\/\/studio\.example\.com/);
  const early = run(['status'], { PUBLIC: 'no' });
  assert.equal(early.code, 1);
  assert.match(early.says, /does not exist yet/);
  assert.doesNotMatch(early.asked, /https:\/\/studio\.example\.com/);
  assert.match(run(['status'], { FAKE_WEB: '6' }).says, /remember an older answer/);
  assert.match(run(['status'], { FAKE_WEB: '22', TUNNEL_LOG: 'ERR Unauthorized: Invalid tunnel secret' }).says, /refused the tunnel token[\s\S]*does not answer/);
});

test('what is under way is found in the studio itself, by name', async () => {
  const s = await studio();
  try {
    await s.setup();
    assert.deepEqual(busy(s.dir), []);
    const { id } = await s.newSession('Bees \u001b[2J');
    s.db.run('INSERT INTO takes (id, session_id, number, started_at) VALUES (?, ?, 1, 1)', 't', id);
    assert.deepEqual(busy(s.dir), ['"Bees [2J", recording 1, is still recording.']);
    s.db.run("UPDATE takes SET stopped_at = 2, pack_status = 'building'");
    assert.match(busy(s.dir)[0]!, /being prepared/);
    s.db.run("UPDATE takes SET pack_status = 'ready', transcript_status = 'working', render_status = 'working'");
    assert.equal(busy(s.dir).length, 2);
    s.db.run("UPDATE takes SET transcript_status = 'ready', render_status = 'failed'");
    assert.deepEqual(busy(s.dir), []);
  } finally {
    await s.close();
  }
});
