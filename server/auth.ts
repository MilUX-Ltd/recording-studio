import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb) as (
  pw: string, salt: Buffer, len: number, opts: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;
const PARAMS = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

export const newToken = () => randomBytes(24).toString('base64url');
export const newId = () => randomBytes(9).toString('base64url').replace(/[-_]/g, 'x');
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, 32, PARAMS);
  return `${salt.toString('base64url')}.${key.toString('base64url')}`;
}

export async function checkPassword(password: string, stored: string): Promise<boolean> {
  const [salt, key] = stored.split('.');
  if (!salt || !key) return false;
  const actual = await scrypt(password.normalize('NFKC'), Buffer.from(salt, 'base64url'), 32, PARAMS);
  return timingSafeEqual(actual, Buffer.from(key, 'base64url'));
}

/** A link that names one take and expires, so a computer can fetch a pack without the host's password. */
export function signPack(secret: string, takeId: string, expiresAt: number): string {
  const body = `${takeId}.${expiresAt}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

export function verifyPack(secret: string, token: string, now = Date.now()): string | null {
  const [takeId, expires] = token.split('.');
  if (!takeId || !expires || !(Number(expires) > now)) return null;
  return safeEqual(token, signPack(secret, takeId, Number(expires))) ? takeId : null;
}

/** Short-lived coturn credentials (use-auth-secret), so the TURN secret never reaches a browser. */
export function turnCredentials(secret: string, participantId: string, now = Date.now()) {
  const username = `${Math.floor(now / 1000) + 12 * 3600}:${participantId}`;
  return { username, credential: createHmac('sha1', secret).update(username).digest('base64') };
}

/** One home or server is given a whole /64 of IPv6 addresses, so counting single ones would limit nobody. */
export function addressKey(ip: string): string {
  const v4 = /^::ffff:([\d.]+)$/i.exec(ip)?.[1];
  if (v4 || !ip.includes(':')) return v4 ?? ip;
  const [head = '', tail] = ip.split('%')[0]!.split('::');
  const front = head ? head.split(':') : [];
  const back = tail ? tail.split(':') : [];
  const all = tail === undefined ? front : [...front, ...Array<string>(Math.max(0, 8 - front.length - back.length)).fill('0'), ...back];
  return all.slice(0, 4).map((h) => parseInt(h, 16).toString(16)).join(':');
}

/** Fixed-window limiter. Enough for one small server; it forgets on restart. */
export class RateLimit {
  private hits = new Map<string, { n: number; until: number }>();
  private readonly max: number;
  private readonly windowMs: number;
  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
  }
  allow(key: string, now = Date.now()): boolean {
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.until < now) this.hits.delete(k);
    const hit = this.hits.get(key);
    if (!hit || hit.until < now) {
      this.hits.set(key, { n: 1, until: now + this.windowMs });
      return true;
    }
    return ++hit.n <= this.max;
  }
}
