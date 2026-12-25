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

/** A picture for the guides, without this computer's own folder in it. The app reads that text back, so it is put back after. */
async function photo(name: string) {
  if (!shots) return;
  const folder = win.locator('#recordings');
  const real = await folder.evaluate((e) => { const was = e.textContent; e.textContent = '/Users/holly/Movies/Recording Studio'; return was; });
  // The header stays put as the window scrolls, which would leave it halfway down a full-length picture.
  await win.evaluate(() => scrollTo(0, 0));
  await win.screenshot({ path: join(shots, name), fullPage: true });
  await folder.evaluate((e, was) => { e.textContent = was; }, real);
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

test('the app starts a studio that works, using only what is inside the app, and stops it again', async () => {
  await launch();
  await expect(win.getByRole('heading', { name: 'The studio is off' })).toBeVisible();
  await photo('app-off.png');
  await win.getByRole('button', { name: 'Start the studio' }).click();
  await expect(win.getByRole('heading', { name: 'The studio is on' })).toBeVisible();
  await expect(win.getByRole('button', { name: 'Choose a folder' })).toBeDisabled();
  await photo('app-on.png');

  // What the "Open the studio" button opens, caught before it reaches a real browser.
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url) => void ((globalThis as { opened?: string }).opened = url);
  });
  await win.getByRole('button', { name: 'Open the studio in Chrome' }).click();
  const opened = async () => (mac ? existsSync(join(home, 'opened')) && readFileSync(join(home, 'opened'), 'utf8').trim() : app.evaluate(() => (globalThis as { opened?: string }).opened));
  await expect.poll(opened).toMatch(/#setup=/);
  const url = String(await opened());

  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const context = await browser.newContext({ permissions: ['camera', 'microphone'] });
  await context.addInitScript(() => localStorage.setItem('studio-devices', JSON.stringify({ quality: '720' })));
  const page = await context.newPage();
  await page.goto(url);
  await expect(page.getByLabel('Setup code')).toHaveCount(0);
  await page.getByLabel('Your name').fill('Holly Host');
  await page.getByLabel('Email').fill('holly@example.com');
  await page.getByLabel('Password').fill('a long test password');
  await page.getByRole('button', { name: 'Create your account' }).click();
  await page.getByLabel('Name your next session').fill('From the app');
  await page.getByRole('button', { name: 'Create session' }).click();
  await page.getByRole('link', { name: 'Go to the studio' }).click();
  await expect(page.getByText('Your microphone is working.')).toBeVisible();
  await page.getByRole('button', { name: 'Enter the studio' }).click();
  await page.getByRole('button', { name: 'Start recording' }).click();
  await expect(page.locator('.rec')).toBeVisible();
  await page.waitForTimeout(4000);

  // Stopping now would end the call, so it asks first.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = (async () => ({ response: 0, checkboxChecked: false })) as never;
  });
  await win.getByRole('button', { name: 'Stop', exact: true }).click();
  await win.waitForTimeout(1000);
  await expect(win.getByRole('heading', { name: 'The studio is on' })).toBeVisible();

  await page.getByRole('button', { name: 'Stop recording' }).click();
  await page.getByRole('button', { name: 'Leave' }).click();
  await page.getByRole('button', { name: 'See your recordings' }).click();
  await expect(page.getByRole('link', { name: /Download everything/ })).toBeVisible({ timeout: 60_000 });
  await browser.close();
  expect(existsSync(join(home, 'Videos/Recording Studio/sessions'))).toBe(true);

  await win.getByRole('button', { name: 'Stop', exact: true }).click();
  await expect(win.getByRole('heading', { name: 'The studio is off' })).toBeVisible();
  await expect.poll(() => fetch('http://localhost:3000/healthz').then(() => 'up', () => 'down')).toBe('down');
});

test('settings are kept, secrets are never shown again, and mistakes are explained', async () => {
  await launch();
  await win.getByText('Guests, using my own web address').click();
  await win.getByRole('button', { name: 'Start the studio' }).click();
  await expect(win.getByRole('alert')).toContainText('Enter your web address');
  await win.getByRole('textbox', { name: 'Web address' }).fill('https://studio.example.com/');
  await win.getByLabel('Tunnel token').fill(`brew install cloudflared && sudo cloudflared service install eyJ${'a1B2'.repeat(20)}`);
  await win.getByText('Yes, made by another computer').click();
  await win.getByLabel('Address', { exact: true }).fill('http://192.0.2.10:8080');
  await win.getByLabel('Address', { exact: true }).blur();
  await photo('app-own-address.png');
  await app.close();
  expect(readFileSync(join(home, 'app/settings.json'), 'utf8')).not.toContain('eyJ');
  await launch();
  await expect(win.getByRole('textbox', { name: 'Web address' })).toHaveValue('studio.example.com');
  await expect(win.getByLabel('Tunnel token')).toHaveValue('');
  await expect(win.getByLabel('Tunnel token')).toHaveAttribute('placeholder', /Saved/);
  await expect(win.getByLabel('Address', { exact: true })).toHaveValue('http://192.0.2.10:8080');
});

test('a temporary address reaches guests, and a missing disk is reported rather than replaced', async () => {
  // Stands in for Cloudflare's program, which needs the internet.
  const real = join(bin, 'cloudflared');
  const kept = existsSync(real);
  if (kept) renameSync(real, `${real}.kept`);
  writeFileSync(real, '#!/bin/sh\necho "INF |  https://quiet-river-example.trycloudflare.com  |" >&2\nexec /bin/sleep 60\n');
  chmodSync(real, 0o755);
  try {
    await launch();
    await win.getByText('Guests, using a temporary address').click();
    await win.getByRole('button', { name: 'Start the studio' }).click();
    await expect(win.getByText('Guests join at https://quiet-river-example.trycloudflare.com')).toBeVisible();
    await win.getByRole('button', { name: 'Stop', exact: true }).click();
    await app.close();
    const file = join(home, 'app/settings.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), reach: 'here', recordings: join(home, 'nas') }));
    await launch();
    await win.getByRole('button', { name: 'Start the studio' }).click();
    await expect(win.getByRole('alert')).toContainText('folder for your recordings is not there');
    expect(existsSync(join(home, 'nas'))).toBe(false);
  } finally {
    rmSync(real);
    if (kept) renameSync(`${real}.kept`, real);
  }
});
