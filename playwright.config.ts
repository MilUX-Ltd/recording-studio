import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

const dataDir = (process.env.E2E_DATA ??= mkdtempSync(join(tmpdir(), 'studio-e2e-')));

export default defineConfig({
  testDir: 'e2e',
  testMatch: '*.e2e.ts',
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:3210',
    permissions: ['camera', 'microphone', 'clipboard-read', 'clipboard-write'],
    viewport: { width: 1280, height: 800 },
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--auto-select-desktop-capture-source=Entire screen'] },
  },
  webServer: {
    command: 'node server/main.ts', url: 'http://localhost:3210/healthz', reuseExistingServer: false,
    env: { PUBLIC_URL: 'http://localhost:3210', PORT: '3210', DATA_DIR: dataDir, SETUP_TOKEN: 'e2e-setup', MIN_FREE_GB: '1', AI_TOOLS: 'true' },
  },
});
