import { resolve } from 'node:path';

export interface Config {
  publicUrl: string;
  port: number;
  host: string;
  dataDir: string;
  trustProxy: boolean;
  turnSecret: string;
  turnUrls: string[];
  stunUrls: string[];
  maxParticipants: number;
  maxTrackBytes: number;
  minFreeBytes: number;
  setupToken: string;
}

const list = (v: string | undefined) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

function num(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a positive number, got "${raw}"`);
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const publicUrl = (env.PUBLIC_URL || 'http://localhost:3000').replace(/\/+$/, '');
  const url = new URL(publicUrl);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error('PUBLIC_URL must use https. Browsers only allow camera access on https or localhost.');
  }
  const turnUrls = list(env.TURN_URLS);
  const turnSecret = env.TURN_SECRET ?? '';
  if (turnUrls.length && turnSecret.length < 16) {
    throw new Error('TURN_SECRET must be at least 16 characters when TURN_URLS is set.');
  }
  return {
    publicUrl: url.origin,
    port: num(env, 'PORT', 3000),
    host: env.HOST || '127.0.0.1',
    dataDir: resolve(env.DATA_DIR || './data'),
    trustProxy: env.TRUST_PROXY === 'true',
    turnSecret,
    turnUrls,
    stunUrls: list(env.STUN_URLS),
    maxParticipants: num(env, 'MAX_PARTICIPANTS', 6),
    maxTrackBytes: num(env, 'MAX_TRACK_GB', 80) * 1e9,
    minFreeBytes: num(env, 'MIN_FREE_GB', 5) * 1e9,
    setupToken: env.SETUP_TOKEN ?? '',
  };
}
