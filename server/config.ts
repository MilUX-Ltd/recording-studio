import { resolve } from 'node:path';
import { type SpeechChoice, speechSettings } from '../tools/speech.ts';

export interface Config {
  publicUrl: string;
  port: number;
  host: string;
  /** The database. Must be a disk in the machine: SQLite is not safe on a network share. */
  dataDir: string;
  /** Recordings and edit packs. Can be anywhere, such as a NAS. */
  recordingsDir: string;
  /** The studio's own address, and this computer's direct one, for a host sitting at the server. */
  origins: string[];
  trustProxy: boolean;
  /** How to transcribe each recording once it is ready, or null to leave that to whoever edits it. */
  speech: SpeechChoice | null;
  cloudflareTurn: { id: string; token: string; api: string } | null;
  turnSecret: string;
  turnUrls: string[];
  stunUrls: string[];
  maxParticipants: number;
  maxTrackBytes: number;
  minFreeBytes: number;
  setupToken: string;
  /** Whether AI tools may be connected, over MCP. Null leaves it to the hosts, in Settings, where it starts off. */
  aiTools: boolean | null;
  /** What to call the recordings folder in Settings. Inside Docker the real path means nothing to anyone. */
  recordingsName: string;
  /** Which guide tells the host how to change what only the installer can. */
  runsAs: 'mac' | 'docker' | 'code';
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
  const port = num(env, 'PORT', 3000);
  const publicUrl = (env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/+$/, '');
  const url = new URL(publicUrl);
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error('PUBLIC_URL must use https. Browsers only allow camera access on https or localhost.');
  }
  const turnUrls = list(env.TURN_URLS);
  const turnSecret = env.TURN_SECRET ?? '';
  if (turnUrls.length && turnSecret.length < 16) {
    throw new Error('TURN_SECRET must be at least 16 characters when TURN_URLS is set.');
  }
  const cloudflare = [env.CLOUDFLARE_TURN_KEY_ID, env.CLOUDFLARE_TURN_TOKEN].filter(Boolean);
  if (cloudflare.length === 1) throw new Error('Set both CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_TOKEN, or neither.');
  const dataDir = resolve(env.DATA_DIR || './data');
  return {
    publicUrl: url.origin,
    origins: [url.origin, `http://localhost:${port}`],
    port,
    host: env.HOST || '127.0.0.1',
    dataDir,
    recordingsDir: env.RECORDINGS_DIR ? resolve(env.RECORDINGS_DIR) : dataDir,
    speech: env.SPEECH_SERVER || env.SPEECH_MODEL ? speechSettings({}, env) : null,
    cloudflareTurn: cloudflare.length ? { id: cloudflare[0]!, token: cloudflare[1]!, api: env.CLOUDFLARE_TURN_API || 'https://rtc.live.cloudflare.com' } : null,
    trustProxy: env.TRUST_PROXY === 'true',
    turnSecret,
    turnUrls,
    stunUrls: list(env.STUN_URLS),
    maxParticipants: num(env, 'MAX_PARTICIPANTS', 6),
    maxTrackBytes: num(env, 'MAX_TRACK_GB', 80) * 1e9,
    minFreeBytes: num(env, 'MIN_FREE_GB', 5) * 1e9,
    setupToken: env.SETUP_TOKEN ?? '',
    aiTools: env.AI_TOOLS ? env.AI_TOOLS === 'true' : null,
    recordingsName: env.RECORDINGS_NAME ?? '',
    runsAs: env.RUNS_AS === 'mac' || env.RUNS_AS === 'docker' ? env.RUNS_AS : 'code',
  };
}
