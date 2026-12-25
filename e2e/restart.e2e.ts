import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Page, expect, test } from '@playwright/test';

const PORT = '3211';
const base = `http://localhost:${PORT}`;
const data = mkdtempSync(join(tmpdir(), 'studio-restart-'));
let server: ChildProcess;
const start = async () => {
  server = spawn('node', ['server/main.ts'], {
    stdio: 'ignore', env: { ...process.env, PUBLIC_URL: base, PORT, DATA_DIR: data, SETUP_TOKEN: 'restart-setup', MIN_FREE_GB: '1' },
  });
  await expect.poll(() => fetch(`${base}/healthz`).then((r) => r.ok, () => false)).toBe(true);
};
test.afterAll(() => {
  server.kill();
  rmSync(data, { recursive: true, force: true });
});

test('a server that dies in the middle of a recording costs none of it', async ({ browser }) => {
  await start();
  const open = async () => {
    const context = await browser.newContext({ permissions: ['camera', 'microphone'], baseURL: base });
    await context.addInitScript(() => localStorage.setItem('studio-devices', JSON.stringify({ quality: '720' })));
    return context.newPage();
  };
  const enter = async (p: Page) => {
    await expect(p.getByText('Your microphone is working.')).toBeVisible();
    await p.getByRole('button', { name: 'Enter the studio' }).click();
  };
  const host = await open();
  await host.goto('/');
  await host.getByLabel('Setup code').fill('restart-setup');
  await host.getByLabel('Your name').fill('Holly Host');
  await host.getByLabel('Email').fill('holly@example.com');
  await host.getByLabel('Password').fill('a long test password');
  await host.getByRole('button', { name: 'Create your account' }).click();
  await host.getByLabel('Name your next session').fill('Restart');
  await host.getByRole('button', { name: 'Create session' }).click();
  const invite = await host.getByLabel('Invitation link').inputValue();
  const url = host.url();
  const guest = await open();
  await guest.goto(invite);
  await guest.getByLabel('Your name').fill('Gus');
  await guest.getByLabel(/I agree/).check();
  await guest.getByRole('button', { name: 'Continue' }).click();
  await enter(guest);
  await host.getByRole('link', { name: 'Go to the studio' }).click();
  await enter(host);
  await expect(host.getByTestId('peer')).toBeVisible();
  await host.getByRole('button', { name: 'Start recording' }).click();
  await expect(host.locator('.rec')).toBeVisible();
  const began = Date.now();
  await host.waitForTimeout(4000);

  server.kill('SIGKILL');
  await expect(guest.getByText(/You are still being recorded/)).toBeVisible();
  await host.waitForTimeout(3000);
  await start();
  await expect(guest.getByText(/The connection dropped/)).toBeHidden();
  await expect(host.getByText(/The connection dropped/)).toBeHidden();
  await expect(host.getByTestId('peer')).toBeVisible();
  await host.waitForTimeout(2000);
  const lasted = (Date.now() - began) / 1000;
  await host.getByRole('button', { name: 'Stop recording' }).click();
  await expect(guest.getByText('Your recording is uploaded.')).toBeVisible();

  await host.goto(url);
  await expect(host.getByRole('button', { name: 'Get an editing link' })).toBeVisible({ timeout: 60_000 });
  const files = execFileSync('find', [data, '-path', '*/pack/*', '(', '-name', '*-mic-*', '-o', '-name', '*-camera-*', ')']).toString().trim().split('\n');
  expect(files).toHaveLength(4);
  for (const f of files) {
    const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]));
    expect(seconds, f).toBeGreaterThan(lasted - 0.5);
  }
  await host.context().close();
  await guest.context().close();
});
