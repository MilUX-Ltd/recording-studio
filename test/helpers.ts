import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';

export const ORIGIN = 'http://localhost:3000';
/** What a guest agrees to when the host has not written their own. */
export const WORDS = 'I agree that Holly Host may record my video, my voice and any screen I share.';
export const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

export async function studio(env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'studio-test-'));
  const config = loadConfig({ DATA_DIR: dir, MIN_FREE_GB: '0', SETUP_TOKEN: 'setup-code', ...env });
  const logs: string[] = [];
  const built = await buildApp(config, { log: (m) => logs.push(m) });
  let cookie = '';
  const call = async (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object | Buffer, headers: Record<string, string> = {}) => {
    const res = await built.app.inject({ method, url, payload, headers: { origin: ORIGIN, cookie, ...headers } });
    return { status: res.statusCode, json: () => res.json(), body: res.rawPayload, headers: res.headers };
  };
  const setCookie = (h: unknown) => {
    cookie = String(h).split(';')[0]!;
  };
  const setup = async () => {
    const res = await call('POST', '/api/setup', { token: 'setup-code', name: 'Holly Host', email: 'host@example.com', password: 'correct horse battery' });
    setCookie(res.headers['set-cookie']);
  };
  const newSession = async (title = 'Pilot') => {
    const { id } = (await call('POST', '/api/sessions', { title })).json();
    const { guestUrl } = (await call('GET', `/api/sessions/${id}`)).json();
    return { id: id as string, guestToken: (guestUrl as string).split('/').pop()! };
  };
  return {
    ...built, dir, logs, call, setup, newSession, setCookie,
    signOut: () => { cookie = ''; },
    close: async () => {
      await built.app.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
export type TestStudio = Awaited<ReturnType<typeof studio>>;

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

export async function upload(s: TestStudio, token: string, trackId: string, meta: object, data: Buffer, chunkSize: number, marks: number[][] = []) {
  const made = await s.call('PUT', `/api/studio/tracks/${trackId}`, meta, bearer(token));
  if (made.status !== 200) throw new Error(`track: ${made.status} ${made.body}`);
  let seq = 0;
  for (let i = 0; i < data.length; i += chunkSize) {
    const part = data.subarray(i, i + chunkSize);
    const res = await s.call('PUT', `/api/studio/tracks/${trackId}/chunks/${seq++}`, part,
      { ...bearer(token), 'content-type': 'application/octet-stream', 'x-sha256': sha(part) });
    if (res.status !== 200) throw new Error(`chunk: ${res.status} ${res.body}`);
  }
  return (await s.call('POST', `/api/studio/tracks/${trackId}/finish`, { totalChunks: seq, marks }, bearer(token))).json();
}

/** Real media made by ffmpeg, shaped like what a browser sends. MEDIA_FFMPEG names one to use for this when the one under test is cut down. */
export function media(args: string[], ext: string): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'studio-media-'));
  try {
    const file = join(dir, `out.${ext}`);
    execFileSync(process.env.MEDIA_FFMPEG ?? 'ffmpeg', ['-loglevel', 'error', '-nostdin', ...args, file]);
    return readFileSync(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
