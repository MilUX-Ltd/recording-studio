import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Browser, type BrowserContext, type Page, expect, test } from '@playwright/test';
import { type Manifest, pull, render } from '../tools/studio.ts';

test.describe.configure({ mode: 'serial' });

let host: BrowserContext;
let page: Page;
const shots = process.env.SHOTS;
const shot = async (p: Page, name: string) => shots && p.screenshot({ path: join(shots, `${name}.png`) });
const work = mkdtempSync(join(tmpdir(), 'studio-e2e-out-'));

/** Collects anything the browser complains about; a clean run should have nothing. */
const complaints: string[] = [];
const watch = (p: Page, who: string) => {
  p.on('pageerror', (e) => complaints.push(`${who}: ${e.message}`));
  p.on('console', (m) => ['error', 'warning'].includes(m.type()) && complaints.push(`${who}: ${m.text()}`));
};

async function newSession(title: string) {
  await page.goto('/');
  await page.getByLabel('Name your next session').fill(title);
  await page.getByRole('button', { name: 'Create session' }).click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  return { url: page.url(), invite: await page.getByLabel('Invitation link').inputValue() };
}
async function enter(p: Page) {
  await expect(p.getByText('Your microphone is working.')).toBeVisible();
  await p.getByRole('button', { name: 'Enter the studio' }).click();
}
async function join_(browser: Browser, invite: string, name: string, quality = '720') {
  const context = await browser.newContext({ permissions: ['camera', 'microphone'], baseURL: 'http://localhost:3210' });
  await modest(context, quality);
  const p = await context.newPage();
  watch(p, name);
  await p.goto(invite);
  await p.getByLabel('Your name').fill(name);
  await p.getByLabel(/I agree/).check();
  await shot(p, 'join');
  await p.getByRole('button', { name: 'Continue' }).click();
  return p;
}
/** Software encoding of several 4K cameras at once would swamp a test machine. */
const modest = (c: BrowserContext, quality = '720') =>
  c.addInitScript((q) => localStorage.setItem('studio-devices', JSON.stringify({ quality: q })), quality);
const playing = (p: Page) => p.evaluate(() =>
  [...document.querySelectorAll<HTMLVideoElement>('[data-testid=peer] video')].filter((v) => v.videoWidth > 0 && v.currentTime > 0).length);
async function packOf(url: string, name: string) {
  await page.goto(url);
  await expect(page.getByRole('button', { name: 'Get an editing link' })).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Get an editing link' }).click();
  const link = /http\S+\/pack\/\S+/.exec(await page.locator('.handoff pre').innerText())![0];
  const dir = await pull(link, join(work, name), () => {});
  return { dir, manifest: JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest & { video: { alignedBy: string }[] } };
}

test.beforeAll(async ({ browser }) => {
  host = await browser.newContext({ permissions: ['camera', 'microphone', 'clipboard-write', 'clipboard-read'], baseURL: 'http://localhost:3210' });
  await modest(host);
  page = await host.newPage();
  watch(page, 'host');
});
test.afterAll(async () => {
  await host.close();
  rmSync(work, { recursive: true, force: true });
});
test.afterEach(() => {
  const seen = complaints.splice(0).filter((c) => !/ERR_INTERNET_DISCONNECTED|ERR_CONNECTION/.test(c));
  expect(seen).toEqual([]);
});

test('the first person sets up the studio', async () => {
  await page.goto('/');
  await page.getByLabel('Setup code').fill('e2e-setup');
  await page.getByLabel('Your name').fill('Holly Host');
  await page.getByLabel('Email').fill('holly@example.com');
  await page.getByLabel('Password').fill('a long test password');
  await page.getByRole('button', { name: 'Create your account' }).click();
  await expect(page.getByRole('button', { name: 'Make a test recording' })).toBeVisible();
  await shot(page, 'sessions-empty');
});

test('a host and two guests record together, and the pack renders', async ({ browser }) => {
  const { url, invite } = await newSession('Episode 1');
  await page.getByRole('link', { name: 'Go to the studio' }).click();
  await expect(page.getByTestId('resolution')).toHaveText(/1280 × 720/);
  await shot(page, 'green-room');
  await enter(page);
  const gus = await join_(browser, invite, 'Gus Guest');
  await enter(gus);
  const gail = await join_(browser, invite, 'Gail Guest');
  await enter(gail);
  for (const p of [page, gus, gail]) await expect.poll(() => playing(p), { timeout: 30_000 }).toBe(2);

  await page.getByRole('button', { name: 'Start recording' }).click();
  await expect(gus.getByText(/Recording in/)).toBeVisible();
  for (const p of [page, gus, gail]) await expect(p.locator('.rec')).toBeVisible();
  await page.waitForTimeout(6000);
  await page.getByLabel('Note for this moment').fill('Good answer');
  await page.getByRole('button', { name: 'Mark this moment' }).click();
  await expect(page.getByText(/Marked “Good answer”/)).toBeVisible();
  await expect(page.getByText('Recorded safely')).toHaveCount(2);
  await expect(page.getByText('Pause the conversation')).toBeHidden();
  await shot(page, 'studio-recording');
  await shot(gus, 'studio-guest');
  await page.waitForTimeout(4000);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  for (const p of [gus, gail]) {
    await expect(p.getByText('Your recording is uploaded.')).toBeVisible({ timeout: 60_000 });
    await p.getByRole('button', { name: 'Leave' }).click();
    await expect(p.getByText('Everything you recorded is uploaded.')).toBeVisible({ timeout: 60_000 });
    await p.context().close();
  }
  await page.getByRole('button', { name: 'Leave' }).click();
  await expect(page.getByText('Everything you recorded is uploaded.')).toBeVisible({ timeout: 60_000 });

  const { dir, manifest } = await packOf(url, 'three');
  await shot(page, 'session-ready');
  expect(manifest.participants.map((p) => p.id)).toEqual(['holly-host', 'gus-guest', 'gail-guest']);
  expect(manifest.markers.map((m) => m.label)).toEqual(['Good answer']);
  expect(manifest.video).toHaveLength(3);
  for (const v of manifest.video) {
    expect([v.width, v.height]).toEqual([1280, 720]);
    expect(v.alignedBy).toBe('sound');
    expect(v.duration).toBeGreaterThan(9);
    expect(Math.abs(v.offset)).toBeLessThan(1);
  }
  console.log(JSON.stringify(manifest, null, 1));
  const edit = join(dir, 'edit.json');
  writeFileSync(edit, JSON.stringify({ output: 'episode.mp4', segments: [{ from: 1, to: 3, layout: 'grid' }, { from: 5, to: 6, layout: 'only:gus-guest' }] }));
  const out = await render(edit, { draft: true }, () => {});
  expect(Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]).toString())).toBeCloseTo(3, 1);
});

test('a guest who loses the connection and then the tab loses no recording', async ({ browser }) => {
  const { url, invite } = await newSession('Bad line');
  await page.getByRole('link', { name: 'Go to the studio' }).click();
  await enter(page);
  let gus = await join_(browser, invite, 'Gus');
  await enter(gus);
  await expect.poll(() => playing(page)).toBe(1);
  await page.getByRole('button', { name: 'Start recording' }).click();
  await expect(gus.locator('.rec')).toBeVisible();
  await gus.waitForTimeout(3000);
  await gus.context().setOffline(true);
  await gus.waitForTimeout(6000);
  // The tab dies while offline: nothing had a chance to finish.
  const context = gus.context();
  await gus.close({ runBeforeUnload: false });
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await page.getByRole('button', { name: 'Leave' }).click();
  await expect(page.getByText('Everything you recorded is uploaded.')).toBeVisible({ timeout: 60_000 });

  gus = await context.newPage();
  watch(gus, 'gus again');
  await gus.goto(invite);
  // Known on this computer, so straight to the green room. The upload resumes by itself.
  await expect(gus.getByRole('button', { name: 'Enter the studio' })).toBeEnabled();
  const { manifest } = await packOf(url, 'lost');
  const video = manifest.video.find((v) => v.participant === 'gus')!;
  expect(video.duration).toBeGreaterThan(6);
  await context.close();
});

test('the host is told to pause when a recording is at risk, and when it is safe again', async ({ browser }) => {
  const { url, invite } = await newSession('At risk');
  await page.getByRole('link', { name: 'Go to the studio' }).click();
  await enter(page);
  const gus = await join_(browser, invite, 'Gus');
  await gus.addInitScript(() => {
    const make = AudioContext.prototype.createMediaStreamSource;
    AudioContext.prototype.createMediaStreamSource = function (stream) {
      return ((window as unknown as { mic: AudioNode }).mic = make.call(this, stream));
    };
  });
  await expect(gus.getByText('Your microphone is working.')).toBeVisible();
  await gus.reload();
  await enter(gus);
  await expect.poll(() => playing(page)).toBe(1);
  await page.getByRole('button', { name: 'Start recording' }).click();
  await expect(page.getByText('Recorded safely')).toBeVisible();

  // The microphone goes quiet, as a headset does when its own mute button is pressed.
  await gus.evaluate(() => (window as unknown as { mic: AudioNode }).mic.disconnect());
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Pause the conversation', { timeout: 25_000 });
  await expect(alert).toContainText(/Gus’s (microphone|computer)/);
  await expect(page.getByText('Recording at risk')).toBeVisible();
  await shot(page, 'studio-at-risk');

  // They reload, which is what the message asks for.
  await gus.reload();
  await expect(alert).toContainText('Gus closed the studio');
  await enter(gus);
  await expect(alert).toBeHidden({ timeout: 20_000 });
  await expect(page.getByText('Recorded safely')).toBeVisible();
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await expect(gus.getByText('Your recording is uploaded.')).toBeVisible({ timeout: 60_000 });
  await gus.context().close();
  await page.getByRole('button', { name: 'Leave' }).click();
  await expect(page.getByText('Everything you recorded is uploaded.')).toBeVisible({ timeout: 60_000 });
  const { manifest } = await packOf(url, 'risk');
  expect(manifest.markers.map((m) => m.label)).toEqual(expect.arrayContaining([expect.stringMatching(/^Problem: .*Gus/), 'Gus is being recorded again']));
});

test('a shared screen is recorded as its own track, and a muted guest stays silent', async ({ browser }) => {
  const { url, invite } = await newSession('Screen');
  const gus = await join_(browser, invite, 'Gus');
  await enter(gus);
  await gus.getByRole('button', { name: 'Mute' }).click();
  await page.getByRole('link', { name: 'Go to the studio' }).click();
  await enter(page);
  await expect(page.getByText('Gus (muted)')).toBeVisible();
  await page.getByRole('button', { name: 'Start recording' }).click();
  await expect(page.locator('.rec')).toBeVisible();
  // A test machine has no real screen sound to capture, so draw and play something instead.
  await page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
      const pen = canvas.getContext('2d')!;
      setInterval(() => {
        pen.fillStyle = `hsl(${Date.now() % 360} 80% 40%)`;
        pen.fillRect(0, 0, canvas.width, canvas.height);
      }, 50);
      const audio = new AudioContext();
      const tone = audio.createOscillator();
      const out = audio.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      const stream = canvas.captureStream(20);
      stream.addTrack(out.stream.getAudioTracks()[0]!);
      return stream;
    };
  });
  await page.getByRole('button', { name: 'Share screen' }).click();
  await expect(gus.getByText('Holly Host’s screen')).toBeVisible();
  // The guest sees it move and hears it.
  await expect.poll(() => gus.evaluate(() => {
    const v = document.querySelector<HTMLVideoElement>('video[aria-label="Holly Host’s screen"]')!;
    return v.videoWidth > 0 && !v.muted && (v.srcObject as MediaStream).getAudioTracks().length;
  })).toBe(1);
  await page.waitForTimeout(5000);
  await page.getByRole('button', { name: 'Stop sharing' }).click();
  await expect(gus.getByText('Holly Host’s screen')).toBeHidden();
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await page.getByRole('button', { name: 'Leave' }).click();
  await expect(page.getByText('Everything you recorded is uploaded.')).toBeVisible({ timeout: 60_000 });
  const { dir, manifest } = await packOf(url, 'screen');
  expect(manifest.video.filter((v) => v.kind === 'screen')).toHaveLength(1);
  const loudest = (id: string) => Number(/max_volume: (-?[\d.]+)/.exec(spawnSync('ffmpeg',
    ['-i', join(dir, `synced/${id}.wav`), '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr)![1]);
  expect(loudest('gus')).toBeLessThan(-80);
  expect(loudest('holly-host')).toBeGreaterThan(-40);
  expect(loudest('holly-host.screen')).toBeGreaterThan(-10);
  await gus.context().close();
});

test('a removed guest is out, and a replaced link stops working', async ({ browser }) => {
  const { url, invite } = await newSession('Removal');
  const gus = await join_(browser, invite, 'Gus');
  await enter(gus);
  await page.getByRole('link', { name: 'Go to the studio' }).click();
  await enter(page);
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(gus.getByText('Your host has ended this session or removed you from it.')).toBeVisible();
  await gus.context().close();
  await page.getByRole('button', { name: 'Leave' }).click();
  await page.goto(url);
  await page.getByRole('button', { name: 'Replace the link' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Replace it' }).click();
  await expect(page.getByLabel('Invitation link')).not.toHaveValue(invite);
});

test('a 4K camera is recorded in 4K', async ({ browser }) => {
  const { url, invite } = await newSession('Big picture');
  const gus = await join_(browser, invite, 'Gus', 'best');
  await expect(gus.getByTestId('resolution')).toHaveText(/3840 × 2160/);
  await enter(gus);
  await page.getByRole('link', { name: 'Go to the studio' }).click();
  await enter(page);
  await page.getByRole('button', { name: 'Start recording' }).click();
  await page.waitForTimeout(8000);
  await page.getByRole('button', { name: 'Stop recording' }).click();
  await gus.getByRole('button', { name: 'Leave' }).click();
  await expect(gus.getByText('Everything you recorded is uploaded.')).toBeVisible({ timeout: 90_000 });
  await gus.context().close();
  await page.getByRole('button', { name: 'Leave' }).click();
  const { manifest } = await packOf(url, 'big');
  const v = manifest.video.find((x) => x.participant === 'gus')!;
  expect([v.width, v.height]).toEqual([3840, 2160]);
});

test('a host connects an AI tool after seeing what it may do, and can disconnect it', async ({ request }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('link', { name: 'AI tools' }).click();
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByLabel('Address for AI tools')).toHaveValue('http://localhost:3210/mcp');
  const redirect_uri = 'http://localhost:3210/healthz';
  const { client_id } = await (await request.post('/oauth/register', { data: { client_name: 'Test Assistant', redirect_uris: [redirect_uri] } })).json();
  const verifier = 'v'.repeat(43);
  const code_challenge = createHash('sha256').update(verifier).digest('base64url');
  await page.goto(`/connect?${new URLSearchParams({ client_id, redirect_uri, code_challenge, code_challenge_method: 'S256', response_type: 'code', state: 'xyz' })}`);
  await expect(page.getByRole('heading', { name: 'Connect “Test Assistant”?' })).toBeVisible();
  await expect(page.getByText('this computer', { exact: true })).toBeVisible();
  await shot(page, 'connect-approve');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await page.waitForURL(/healthz\?code=/);
  const back = new URL(page.url()).searchParams;
  expect(back.get('state')).toBe('xyz');
  const keys = await (await request.post('/oauth/token', { form: { grant_type: 'authorization_code', code: back.get('code')!, client_id, redirect_uri, code_verifier: verifier } })).json();
  expect(keys.token_type).toBe('Bearer');
  await page.goto('/settings/ai');
  await expect(page.getByText('Test Assistant')).toBeVisible();
  await shot(page, 'connect');
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByText('No tools are connected.')).toBeVisible();
});

test('the owner gives someone an account, who sees nothing of the owner’s, and removes it again', async ({ browser }) => {
  await page.goto('/settings/people');
  await page.getByLabel('Who is it for?').fill('Ada');
  await page.getByRole('button', { name: 'Make an invitation' }).click();
  const link = await page.getByLabel('Account link').inputValue();
  const context = await browser.newContext({ baseURL: 'http://localhost:3210' });
  const ada = await context.newPage();
  await ada.goto(link);
  await expect(ada.getByRole('heading', { name: /has given you an account/ })).toBeVisible();
  await ada.getByLabel('Your name').fill('Ada');
  await ada.getByLabel('Email').fill('ada@example.com');
  await ada.getByLabel('Password').fill('a long enough password');
  await ada.getByRole('button', { name: 'Create your account' }).click();
  await expect(ada.getByRole('button', { name: 'Make a test recording' })).toBeVisible();
  await ada.getByRole('link', { name: 'Settings' }).click();
  await expect(ada.getByText('Nothing yet.')).toBeVisible();
  await expect(ada.getByRole('link', { name: 'People' })).toHaveCount(0);
  await ada.goto('/settings/account');
  await ada.getByLabel('Current password').fill('a long enough password');
  await ada.getByLabel('New password').fill('another long password');
  await ada.getByRole('button', { name: 'Change password' }).click();
  await expect(ada.getByText('Your password is changed.')).toBeVisible();
  await page.goto('/settings/people');
  await page.getByRole('button', { name: 'Remove Ada' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove them' }).click();
  await expect(page.getByText('ada@example.com')).toHaveCount(0);
  await ada.goto('/');
  await expect(ada.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await context.close();
});

test('a host downloads a recording, sees that they have, and deletes it to free the space', async () => {
  await page.goto('/settings/recordings');
  const row = page.locator('.list li').filter({ hasText: 'Not downloaded yet' }).first();
  const name = await row.getByRole('link', { name: /^Download/ }).getAttribute('aria-label');
  const rows = await page.locator('.list li').count();
  const [download] = await Promise.all([page.waitForEvent('download'), row.getByRole('link', { name: /^Download/ }).click()]);
  expect(await download.failure()).toBeNull();
  const same = page.locator('.list li').filter({ has: page.getByRole('link', { name: name!, exact: true }) });
  await expect(same.getByText(/Downloaded \d/)).toBeVisible({ timeout: 15_000 });
  await same.getByRole('button', { name: /^Delete/ }).click();
  await expect(page.getByRole('dialog')).toContainText('You have downloaded it.');
  await page.getByRole('dialog').getByRole('button', { name: 'Delete it' }).click();
  await expect(page.locator('.list li')).toHaveCount(rows - 1);
});

test('no page has an accessibility fault that a checker can find', async ({ browser }) => {
  const { url, invite } = await newSession('Access');
  // The checker is injected into the page, which our content security policy would rightly refuse.
  const context = await browser.newContext({ bypassCSP: true, permissions: ['camera', 'microphone'], baseURL: 'http://localhost:3210' });
  await modest(context);
  await context.addCookies(await host.cookies());
  const p = await context.newPage();
  const checker = readFileSync(join(import.meta.dirname, '../node_modules/axe-core/axe.min.js'), 'utf8');
  const check = async (name: string) => {
    await p.evaluate(checker);
    const faults = await p.evaluate(async () => {
      const { axe } = window as unknown as { axe: { run(o: object): Promise<{ violations: { id: string; nodes: { html: string }[] }[] }> } };
      return (await axe.run({ runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] })).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`);
    });
    expect(faults, name).toEqual([]);
  };
  await p.goto('/');
  await expect(p.getByLabel('Name your next session')).toBeVisible();
  await check('sessions');
  for (const [tab, heading] of [['recordings', 'Space'], ['people', 'Accounts'], ['ai', /AI tools are/], ['studio', 'Transcripts'], ['account', 'Change your password']] as const) {
    await p.goto(`/settings/${tab}`);
    await expect(p.getByRole('heading', { name: heading })).toBeVisible();
    await check(`settings, ${tab}`);
    const wide = p.viewportSize()!;
    await p.setViewportSize({ width: 360, height: 740 });
    expect(await p.evaluate(() => document.documentElement.scrollWidth), `settings, ${tab}, fits a phone`).toBeLessThanOrEqual(360);
    await p.setViewportSize(wide);
  }
  await p.goto(url);
  await expect(p.getByLabel('Invitation link')).toBeVisible();
  await check('session');
  await p.goto(invite);
  await p.getByLabel('Your name').fill('Gus');
  await check('join');
  await p.getByLabel(/I agree/).check();
  await p.getByRole('button', { name: 'Continue' }).click();
  await expect(p.getByText('Your microphone is working.')).toBeVisible();
  await check('green room');
  await p.getByRole('button', { name: 'Enter the studio' }).click();
  await expect(p.getByText('Not recording')).toBeVisible();
  await check('studio');
  await context.close();
});

/** The loudness of a stretch of a sound file, in decibels. */
const loudness = (file: string, from: number, seconds: number) =>
  Number(/max_volume: (-?[\d.]+)/.exec(spawnSync('ffmpeg', ['-ss', String(from), '-t', String(seconds), '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr)?.[1] ?? -99);

/** Fills the browser's storage. A private window, which is what these tests use, refuses at about 1 GB while claiming to have more. */
const fill = (p: Page, leaveMb: number) => p.evaluate(async (leave) => {
  const db = await new Promise<IDBDatabase>((done) => {
    const q = indexedDB.open('filler', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('c');
    q.onsuccess = () => done(q.result);
  });
  const change = (work: (c: IDBObjectStore) => void) => new Promise<boolean>((done) => {
    const t = db.transaction('c', 'readwrite');
    work(t.objectStore('c'));
    t.oncomplete = () => done(true);
    t.onerror = t.onabort = () => done(false);
  });
  const piece = (kb: number) => new Blob(Array(kb).fill(crypto.getRandomValues(new Uint8Array(1024))));
  let n = 0;
  for (const kb of [20_000, 1000, 100]) while (n < 5000 && await change((c) => c.put(piece(kb), n))) n++;
  for (let i = 1; i <= leave; i++) await change((c) => c.delete(50 + i - 1));
  return n;
}, leaveMb);

test('a full disk costs the guest nothing, and the host hears of it only while it matters', async ({ browser }) => {
  for (const [name, spare] of [['Uma', 0], ['Vic', 6]] as const) {
    const { url, invite } = await newSession(`Full disk, ${name}`);
    const guest = await join_(browser, invite, name);
    await expect(guest.getByText('Your microphone is working.')).toBeVisible();
    expect(await fill(guest, spare)).toBeGreaterThan(50);
    await enter(guest);
    await page.getByRole('link', { name: 'Go to the studio' }).click();
    await enter(page);
    await expect.poll(() => playing(page), { timeout: 20_000 }).toBe(1);
    await page.getByRole('button', { name: 'Start recording' }).click();
    if (spare) {
      // Room for a few seconds. After that, only giving up copies the server already has can keep it going.
      await page.waitForTimeout(30_000);
      await expect(guest.getByText('cannot save the recording')).toBeHidden();
      await expect(page.getByRole('heading', { name: 'Pause the conversation' })).toBeHidden();
    } else {
      await expect(guest.getByText('cannot save the recording')).toBeVisible();
      await expect(page.getByText(`${name}’s computer has stopped saving the recording.`, { exact: true })).toBeVisible({ timeout: 25_000 });
    }
    await page.getByRole('button', { name: 'Stop recording' }).click();
    await expect(guest.getByText(/recording is uploaded/)).toBeVisible({ timeout: 30_000 });
    await guest.context().close();
    const { dir, manifest } = await packOf(url, `full-${name}`);
    expect(manifest.participants.every((p) => p.stem)).toBe(true);
    // With no room at all, Chrome loses pictures too, but never the voice.
    const voice = join(dir, manifest.participants.find((p) => p.name === name)!.stem!);
    expect(loudness(voice, manifest.duration - 3, 2.5)).toBeGreaterThan(-40);
    if (spare) expect(manifest.video.find((v) => v.participant === name.toLowerCase())!.duration).toBeGreaterThan(manifest.duration - 1);
  }
});
