import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { type ElectronApplication, type Page, _electron, chromium, expect, test } from '@playwright/test';

const root = join(import.meta.dirname, '..');
/** A packaged app to test, such as dist/mac-arm64/Recording Studio.app. Without one, the source folder is run. */
const packaged = process.env.APP && resolve(process.env.APP);
const electron = packaged ? join(packaged, 'Contents/MacOS/Recording Studio') : createRequire(import.meta.url)('electron') as unknown as string;
const bin = packaged ? join(packaged, 'Contents/Resources/bin') : join(root, 'bin');
const mac = process.platform === 'darwin';
const shots = process.env.SHOTS;
let app: ElectronApplication;
let win: Page;

/** A picture for the guides, without this computer's own folder in it. */
async function photo(name: string) {
  if (!shots) return;
  await win.evaluate(() => {
    for (const e of document.querySelectorAll('[data-show="folder"]')) e.textContent = 'Movies/Recording Studio';
    document.querySelector('#recordings')!.textContent = '/Users/holly/Movies/Recording Studio';
    scrollTo(0, 0);
  });
  await win.screenshot({ path: join(shots, name), fullPage: true });
}
let home: string;

const launch = async () => {
  app = await _electron.launch({
    executablePath: electron,
    args: [...(packaged ? [] : [root]), ...(mac ? [] : ['--no-sandbox', '--password-store=basic'])], cwd: root,
    // A Mac's keychain is in the real home folder. Without it, macOS stops the app with a question that nobody is there to answer.
    // With this PATH, only the programs inside the app can be found, and a stand-in for the Mac's own "open".
    env: { ...process.env, NODE_OPTIONS: '', PATH: join(home, 'bin'), ...(!mac && { HOME: home }), XDG_VIDEOS_DIR: join(home, 'Videos'), STUDIO_APP_DATA: join(home, 'app') } as Record<string, string>,
  });
  app.process().stderr?.on('data', (d) => { if (process.env.CI) process.stderr.write(d); });
  win = await app.firstWindow();
};
test.beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'studio-app-'));
  mkdirSync(join(home, 'Videos/Recording Studio'), { recursive: true });
  mkdirSync(join(home, 'bin'));
  mkdirSync(join(home, 'app'));
  writeFileSync(join(home, 'bin/open'), `#!/bin/sh\necho "$3" > "${home}/opened"\n`, { mode: 0o755 });
  // A Mac's Movies folder is always the real one, so tests name their own.
  if (mac) writeFileSync(join(home, 'app/settings.json'), JSON.stringify({ recordings: join(home, 'Videos/Recording Studio') }));
});
test.afterEach(async () => {
  await app?.close().catch(() => {});
  rmSync(home, { recursive: true, force: true });
});

const heading = (name: string | RegExp) => win.getByRole('heading', { level: 1, name });
const settings = () => JSON.parse(readFileSync(join(home, 'app/settings.json'), 'utf8'));
/** Starts past the first run, as someone who has used the app before. */
const already = (more = {}) => writeFileSync(join(home, 'app/settings.json'), JSON.stringify({ recordings: join(home, 'Videos/Recording Studio'), begun: true, ...more }));
/** Catches what would open in a browser, and answers for the internet outside. */
const catchLinks = () => app.evaluate(({ shell }) => {
  shell.openExternal = async (url) => void ((globalThis as { opened?: string }).opened = url);
});
const opened = async () => (mac ? existsSync(join(home, 'opened')) && readFileSync(join(home, 'opened'), 'utf8').trim() : app.evaluate(() => (globalThis as { opened?: string }).opened));
const outside = (status: number) => app.evaluate((_e, answer) => {
  const g = globalThis as unknown as { fetch: (url: string, o?: object) => Promise<Response>; real?: typeof fetch };
  g.real ??= fetch;
  const names = process.getBuiltinModule('node:dns/promises').Resolver.prototype as unknown as { resolve4(name: string): Promise<string[]> };
  names.resolve4 = async () => (answer ? ['192.0.2.1'] : Promise.reject(Object.assign(new Error('no such name'), { code: 'ENOTFOUND' })));
  g.fetch = async (url, o) => (String(url).startsWith('https://') ? new Response(answer === 200 ? '{"ok":true}' : 'no', { status: answer }) : g.real!(url, o));
}, status);

/** Stands in for Cloudflare's program, which needs the internet. */
async function withTunnel(run: () => Promise<void>) {
  const real = join(bin, 'cloudflared');
  const kept = existsSync(real);
  if (kept) renameSync(real, `${real}.kept`);
  writeFileSync(real, `#!/bin/sh\necho started >> "${home}/tunnels"\ncase "$TUNNEL_TOKEN" in *refused*) echo 'ERR Register tunnel error from server side error="Unauthorized: Invalid tunnel secret"' >&2;; ?*) echo "INF Registered tunnel connection connIndex=0" >&2;; *) echo "INF |  https://quiet-river-example.trycloudflare.com  |" >&2;; esac\nexec /bin/sleep 60\n`);
  chmodSync(real, 0o755);
  try {
    await run();
  } finally {
    rmSync(real);
    if (kept) renameSync(`${real}.kept`, real);
  }
}

test('a first run leads to a recording that works, using only what is inside the app', async () => {
  await launch();
  await catchLinks();
  await expect(heading('Record your first conversation')).toBeVisible();
  await photo('1-welcome.png');
  await win.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(heading('Carry on in Chrome')).toBeVisible();
  await expect.poll(opened).toMatch(/#setup=/);
  await photo('2-account.png');
  const url = String(await opened());

  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const context = await browser.newContext({ permissions: ['camera', 'microphone'], viewport: { width: 1180, height: 760 } });
  await context.addInitScript(() => localStorage.setItem('studio-devices', JSON.stringify({ quality: '720' })));
  const page = await context.newPage();
  await page.goto(url);
  await expect(page.getByLabel('Setup code')).toHaveCount(0);
  await page.getByLabel('Your name').fill('Holly Host');
  await page.getByLabel('Email').fill('holly@example.com');
  await page.getByLabel('Password').fill('a long test password');
  await page.getByRole('button', { name: 'Create your account' }).click();
  await expect(heading('Now record yourself')).toBeVisible();
  await photo('3-record.png');
  await expect(page.getByRole('button', { name: 'Make a test recording' })).toBeVisible();
  if (shots) await page.screenshot({ path: join(shots, '3b-chrome.png') });
  await page.getByRole('button', { name: 'Make a test recording' }).click();
  await expect(page.getByText('Your microphone is working.')).toBeVisible();
  await page.getByRole('button', { name: 'Enter the studio' }).click();
  await page.getByRole('button', { name: 'Start recording' }).click();
  await expect(page.locator('.rec')).toBeVisible();
  await page.waitForTimeout(4000);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await page.getByRole('button', { name: 'Leave' }).click();
  await page.getByRole('button', { name: 'See your recordings' }).click();
  await expect(page.getByRole('link', { name: /Download everything/ })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText('This link only works on this computer.')).toBeVisible();
  expect(existsSync(join(home, 'Videos/Recording Studio/sessions'))).toBe(true);

  await expect(heading('Your studio works')).toBeVisible();
  await photo('4-works.png');
  await win.getByRole('button', { name: 'Carry on' }).click();
  await expect(heading('The studio is on')).toBeVisible();
  await photo('5-home.png');

  // Stopping while someone is in the studio would end the call, so it asks first.
  await page.getByRole('link', { name: 'Go to the studio' }).click();
  await page.getByRole('button', { name: 'Enter the studio' }).click();
  await expect(page.getByRole('button', { name: 'Start recording' })).toBeVisible();
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async () => ({ response: 0, checkboxChecked: false })) as never;
  });
  await win.getByRole('button', { name: 'Stop', exact: true }).click();
  await win.waitForTimeout(1000);
  await expect(heading('The studio is on')).toBeVisible();
  await browser.close();
  await win.waitForTimeout(1000);
  await win.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(heading('The studio is off')).toBeVisible();
  await expect.poll(() => fetch('http://localhost:3000/healthz').then(() => 'up', () => 'down')).toBe('down');

  // Next time it opens on the everyday screen.
  await app.close();
  await launch();
  await expect(heading('The studio is off')).toBeVisible();
});

test('your own address is set up a step at a time, checked, and kept', () => withTunnel(async () => {
  already();
  await launch();
  await catchLinks();
  await outside(0);
  await win.getByRole('button', { name: 'Guests: change' }).click();
  await photo('6-guests.png');
  await win.getByRole('button', { name: 'Set up my address' }).click();
  await photo('7-domain.png');
  await win.getByRole('button', { name: 'My domain is on Cloudflare' }).click();
  const command = win.getByLabel('The command from Cloudflare');
  await command.fill('sudo cloudflared service install');
  await expect(win.getByText('That does not look like')).toBeVisible();
  await win.getByRole('button', { name: 'Next' }).click();
  await expect(heading('Make a tunnel')).toBeVisible();
  await command.fill('cloudflared.exe service install eyJhIjoi********************MSJ9');
  await expect(win.getByText('hidden by stars')).toBeVisible();
  await command.fill(`sudo cloudflared service install eyJ${'refused'.repeat(12)}`);
  await expect(win.getByText('Cloudflare did not accept that command.')).toBeVisible();
  rmSync(join(home, 'tunnels'));
  // Cloudflare's page only lets anyone go on once the connection is up, so pasting alone must open it, with the studio still off.
  await command.fill(`cloudflared.exe service install eyJ${'a1B2'.repeat(20)}`);
  await expect(win.getByText('Connected. Go back to Cloudflare’s page')).toBeVisible();
  await photo('8-tunnel.png');
  await win.getByRole('button', { name: 'Next' }).click();
  await win.getByLabel('Your new address').fill('nonsense');
  await win.getByRole('button', { name: 'Check that it works' }).click();
  await expect(win.getByRole('alert')).toContainText('Enter your web address');
  await win.getByLabel('Your new address').fill('https://studio.example.com/');
  await win.getByRole('button', { name: 'Copy it' }).click();
  await expect(win.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe('http://localhost:3000');
  await win.getByRole('button', { name: 'Check that it works' }).click();
  await expect(heading('Checking your address')).toBeVisible();
  await expect(win.locator('#check-text')).toContainText('Nobody can find studio.example.com yet.', { timeout: 45_000 });
  await photo('9-not-yet.png');
  await outside(200);
  await expect(heading('Your address works')).toBeVisible();
  await photo('10-address-works.png');
  await win.getByRole('button', { name: 'Done' }).click();
  await expect(win.getByText('They can join at https://studio.example.com')).toBeVisible();
  await photo('11-home-guests.png');

  // Another change restarts the studio behind the same tunnel, so guests keep their links.
  await win.getByRole('button', { name: 'AI assistant: change' }).click();
  await win.getByRole('button', { name: 'Let AI tools connect' }).click();
  await expect(win.getByRole('button', { name: 'Connect one in Chrome' })).toBeVisible();
  await expect(win.getByRole('alert')).toBeHidden();
  expect(readFileSync(join(home, 'tunnels'), 'utf8').trim()).toBe('started');
  await photo('12-ai.png');

  expect(readFileSync(join(home, 'app/settings.json'), 'utf8')).not.toContain('eyJ');
  await app.close();
  await launch();
  expect(settings()).toMatchObject({ reach: 'own', address: 'studio.example.com', aiTools: true });
  await win.getByRole('button', { name: 'Guests: change' }).click();
  await win.getByRole('button', { name: 'Set up my address' }).click();
  await win.getByRole('button', { name: 'My domain is on Cloudflare' }).click();
  await expect(win.getByLabel('The command from Cloudflare')).toHaveValue('');
  // Someone who stopped half way comes back to a page that is still waiting, so it connects again by itself.
  await expect(win.getByText('Connected. Go back to Cloudflare’s page')).toBeVisible();
}));

test('a temporary address takes one step, and a missing disk is reported rather than replaced', () => withTunnel(async () => {
  already();
  await launch();
  await outside(200);
  await win.getByRole('button', { name: 'Guests: change' }).click();
  await win.getByRole('button', { name: 'Get a temporary address' }).click();
  await expect(win.getByText('They can join at https://quiet-river-example.trycloudflare.com')).toBeVisible();
  await win.getByRole('button', { name: 'Stop', exact: true }).click();
  await app.close();
  already({ recordings: join(home, 'nas') });
  await launch();
  await win.getByRole('button', { name: 'Start the studio' }).click();
  await expect(win.getByRole('alert')).toContainText('folder for your recordings is not there');
  expect(existsSync(join(home, 'nas'))).toBe(false);
}));

test('transcripts explain what they need, and half-finished settings from before do not stop the studio', async () => {
  already({ reach: 'own', address: '', speech: 'server', speechServer: 'nowhere' });
  await launch();
  await expect(win.getByText('Only this Mac can use the studio.')).toBeVisible();
  await win.getByRole('button', { name: 'Transcripts: change' }).click();
  await photo('13-transcripts.png');
  await win.getByText('Send them to another computer').click();
  await win.getByLabel('Address', { exact: true }).fill('nowhere');
  await win.getByRole('button', { name: 'Save' }).click();
  await expect(win.getByRole('alert')).toContainText('Enter the speech server’s address');
  await win.getByLabel('Address', { exact: true }).fill('http://192.0.2.10:8080');
  await win.getByRole('button', { name: 'Save' }).click();
  await expect(win.getByText('Made by 192.0.2.10:8080')).toBeVisible();
  await win.getByRole('button', { name: 'Start the studio' }).click();
  await expect(heading('The studio is on')).toBeVisible();
});

test('a new version is offered only while the studio is off, and never put in place while it is on', async () => {
  already();
  await launch();
  await catchLinks();
  // Stands in for GitHub, and for the part of macOS that replaces an app.
  const release = (version: string) => app.evaluate(({ autoUpdater }, latest) => {
    const g = globalThis as unknown as { fetch: (url: string, o?: object) => Promise<Response>; real?: typeof fetch; did: string[] };
    g.did = [];
    g.real ??= fetch;
    g.fetch = async (url, o) => (String(url).startsWith('https://') ? new Response(JSON.stringify({ currentRelease: latest }), { status: latest ? 200 : 404 }) : g.real!(url, o));
    autoUpdater.setFeedURL = () => {};
    autoUpdater.checkForUpdates = () => void g.did.push('download');
    autoUpdater.quitAndInstall = () => void g.did.push('install');
  }, version);
  const did = () => app.evaluate(() => (globalThis as unknown as { did: string[] }).did);
  const look = win.getByRole('button', { name: 'Check for updates' });
  await expect(look).toBeVisible();

  await release('');
  await look.click();
  await expect(win.getByText('You have the latest.')).toBeVisible();

  // This copy is not signed, so it says where to get the new one instead.
  await release('9.9.9');
  await look.click();
  await expect(win.getByText('Version 9.9.9 is out.')).toBeVisible();
  expect(await did()).toEqual([]);
  await win.getByRole('button', { name: 'Get the new version' }).click();
  if (!mac) expect(await opened()).toMatch(/releases\/latest$/);

  await app.evaluate(({ autoUpdater }) => void autoUpdater.emit('update-downloaded'));
  await expect(win.getByRole('button', { name: 'Restart to update' })).toBeVisible();
  await photo('14-update.png');
  await win.getByRole('button', { name: 'Start the studio' }).click();
  await expect(heading('The studio is on')).toBeVisible();
  await expect(win.getByRole('button', { name: 'Restart to update' })).toBeHidden();
  await expect(look).toBeHidden();
  await win.evaluate(() => (window as unknown as { studio: { ask: (what: string) => Promise<void> } }).studio.ask('update'));
  expect(await did()).toEqual([]);
  await win.getByRole('button', { name: 'Stop', exact: true }).click();
  await win.getByRole('button', { name: 'Restart to update' }).click();
  await expect.poll(did).toEqual(['install']);
});
