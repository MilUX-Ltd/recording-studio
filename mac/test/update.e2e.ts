// The real thing, on GitHub's Mac: an installed copy finds a newer one, downloads it, and macOS puts it in place.
// The two copies are signed with a certificate made here, so this needs no real signing details, only a Mac that can be thrown away.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { _electron, expect, test } from '@playwright/test';

const from = process.env.UPDATE_FROM;
test.skip(!from || !process.env.CI || process.platform !== 'darwin', 'Changes what the Mac trusts, so it runs only on GitHub');
test.setTimeout(600_000);

const run = (what: string, ...args: string[]) => execFileSync(what, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
const versionOf = (app: string) => run('plutil', '-extract', 'CFBundleShortVersionString', 'raw', join(app, 'Contents/Info.plist')).trim();

test('an installed app replaces itself with a newer one', async () => {
  const work = mkdtempSync(join(tmpdir(), 'studio-update-'));
  const at = (name: string) => join(work, name);
  run('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=Studio update test', '-keyout', at('k.pem'), '-out', at('c.pem'),
    '-addext', 'keyUsage=critical,digitalSignature', '-addext', 'extendedKeyUsage=critical,codeSigning');
  run('/usr/bin/openssl', 'pkcs12', '-export', '-inkey', at('k.pem'), '-in', at('c.pem'), '-out', at('c.p12'), '-passout', 'pass:test');
  const chain = at('test.keychain-db');
  run('security', 'create-keychain', '-p', 'test', chain);
  run('security', 'unlock-keychain', '-p', 'test', chain);
  run('security', 'import', at('c.p12'), '-k', chain, '-P', 'test', '-T', '/usr/bin/codesign');
  run('security', 'set-key-partition-list', '-S', 'apple-tool:,apple:', '-s', '-k', 'test', chain);
  run('security', 'list-keychains', '-d', 'user', '-s', chain, 'login.keychain-db');
  run('sudo', 'security', 'add-trusted-cert', '-d', '-r', 'trustRoot', '-p', 'codeSign', '-k', '/Library/Keychains/System.keychain', at('c.pem'));

  const signed = join(import.meta.dirname, '../dist/signed');
  const asked: string[] = [];
  const server = createServer((req, res) => {
    asked.push(req.url!);
    res.end(readFileSync(join(signed, basename(req.url!))));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const releases = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  /** Signs a copy just as a real release is, apart from asking Apple. */
  const release = (version: string) => {
    const copy = at(`${version}/Recording Studio.app`);
    cpSync(resolve(from!), copy, { recursive: true, verbatimSymlinks: true });
    const file = join(copy, 'Contents/Resources/app/package.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), releases, version }));
    for (const key of ['CFBundleShortVersionString', 'CFBundleVersion']) run('plutil', '-replace', key, '-string', version, join(copy, 'Contents/Info.plist'));
    run('ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', copy, at(`${version}.zip`));
    execFileSync('sh', [join(import.meta.dirname, '../scripts/release.sh'), at(`${version}.zip`)], { stdio: 'inherit', env: { ...process.env, TRIAL: 'yes', SIGN_AS: 'Studio update test', RELEASES: releases } });
  };
  const installed = join(homedir(), 'Applications/Recording Studio.app');
  rmSync(installed, { recursive: true, force: true });
  mkdirSync(join(homedir(), 'Applications'), { recursive: true });
  // Installed from its .dmg, as a person would.
  release('9.9.8');
  mkdirSync(at('disk'));
  run('hdiutil', 'attach', '-quiet', '-nobrowse', '-readonly', '-mountpoint', at('disk'), join(signed, 'Recording-Studio-9.9.8.dmg'));
  run('ditto', at('disk/Recording Studio.app'), installed);
  run('hdiutil', 'detach', '-quiet', at('disk'));
  release('9.9.9');
  // Another copy's keychain entry would make macOS stop and ask.
  try { run('security', 'delete-generic-password', '-s', 'Recording Studio Safe Storage'); } catch { /* there was none */ }

  mkdirSync(at('app'));
  writeFileSync(at('app/settings.json'), JSON.stringify({ begun: true, recordings: at('recordings') }));
  const app = await _electron.launch({ executablePath: join(installed, 'Contents/MacOS/Recording Studio'), env: { ...process.env, NODE_OPTIONS: '', STUDIO_APP_DATA: at('app') } as Record<string, string> });
  app.process().stderr?.on('data', (d) => process.stderr.write(d));
  try {
    const win = await app.firstWindow();
    const ready = win.getByRole('button', { name: 'Restart to update' });
    await expect(ready).toBeVisible({ timeout: 120_000 });
    expect(asked).toContain('/download/v9.9.9/Recording-Studio-9.9.9.zip');
    expect(versionOf(installed)).toBe('9.9.8');
    await ready.click().catch(() => {});
    await expect.poll(() => existsSync(join(installed, 'Contents/Info.plist')) && versionOf(installed), { timeout: 90_000 }).toBe('9.9.9');
    run('codesign', '--verify', '--deep', '--strict', installed);
    // It opens again by itself.
    await expect.poll(() => { try { return run('pgrep', '-f', `${installed}/Contents/MacOS/Recording Studio`).trim() !== ''; } catch { return false; } }, { timeout: 60_000 }).toBe(true);
  } finally {
    try { run('pkill', '-f', `${installed}/Contents/MacOS`); } catch { /* already gone */ }
    server.close();
  }
});
