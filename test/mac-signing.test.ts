import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'studio-signing-'));
after(() => rmSync(dir, { recursive: true, force: true }));

/** A made-up certificate, as Keychain Access would export it. */
function certificate(name: string, extra: string[] = []) {
  const at = (f: string) => join(dir, f);
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', at('k.pem'), '-out', at('c.pem'), '-subj', `/CN=${name}/O=Example`, '-days', '30'], { stdio: 'ignore' });
  execFileSync('openssl', ['pkcs12', '-export', '-inkey', at('k.pem'), '-in', at('c.pem'), '-out', at('c.p12'), '-passout', 'pass:correct', ...extra], { stdio: 'ignore' });
  return readFileSync(at('c.p12')).toString('base64');
}
const good = {
  MAC_CERTIFICATE: certificate('Developer ID Application: Example Ltd (ABCDE12345)'), MAC_CERTIFICATE_PASSWORD: 'correct',
  APPLE_API_KEY: '-----BEGIN PRIVATE KEY-----\nmade up\n-----END PRIVATE KEY-----', APPLE_API_KEY_ID: 'KEYID', APPLE_API_ISSUER: 'issuer',
};
// Stands in for Apple's tool, which needs a Mac and the internet.
writeFileSync(join(dir, 'xcrun'), '#!/bin/sh\n[ "$APPLE_SAYS" = no ] && { echo "HTTP status code: 401. Unauthenticated"; exit 1; }\nexit 0\n');
chmodSync(join(dir, 'xcrun'), 0o755);

const check = (env: Record<string, string>, args: string[] = []) => {
  const r = spawnSync('sh', [join(import.meta.dirname, '../mac/scripts/check-signing.sh'), ...args], { encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, ...env } });
  return { ok: r.status === 0, says: r.stdout + r.stderr };
};

test('an app is signed with every secret or with none, never with some', () => {
  assert.match(check({}).says, /No signing secrets are set/);
  assert.ok(check({}).ok);
  for (const name of Object.keys(good)) {
    const r = check({ ...good, [name]: '' });
    assert.equal(r.ok, false, name);
    assert.match(r.says, new RegExp(`missing: ${name}\\.`));
  }
});

test('good secrets are ready for packaging, and are not printed', () => {
  const out = mkdtempSync(join(dir, 'out-'));
  const r = check(good, [out]);
  assert.ok(r.ok, r.says);
  assert.deepEqual(readdirSync(out).sort(), ['certificate.p12', 'key.p8']);
  assert.doesNotMatch(r.says, /correct|made up|KEYID/);
});

test('a wrong secret stops the build and says which', () => {
  const cases: [Record<string, string>, RegExp][] = [
    [{ MAC_CERTIFICATE_PASSWORD: 'wrong' }, /MAC_CERTIFICATE_PASSWORD/],
    [{ MAC_CERTIFICATE: '%%%' }, /not base64/],
    [{ MAC_CERTIFICATE: certificate('Apple Development: Holly Host') }, /not a Developer ID Application/],
    [{ MAC_CERTIFICATE: certificate('Developer ID Application: Example', ['-nokeys']) }, /no private key/],
    [{ APPLE_API_KEY: 'AuthKey_KEYID.p8' }, /everything in the \.p8 file/],
    [{ APPLE_SAYS: 'no' }, /401[\s\S]*Apple did not accept/],
  ];
  for (const [change, says] of cases) {
    const r = check({ ...good, ...change });
    assert.equal(r.ok, false, String(says));
    assert.match(r.says, says);
  }
});
