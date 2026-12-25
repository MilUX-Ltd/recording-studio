import { turnCredentials } from './auth.ts';
import type { Config } from './config.ts';

export interface IceServer { urls: string | string[]; username?: string; credential?: string }

const RENEW_MS = 3600_000;
const LIFE_SECONDS = 24 * 3600;

/** Where browsers look for a route to each other: your own coturn, Cloudflare's relay, a plain STUN server, or nothing on a local network. */
export class Ice {
  private hosted: { servers: IceServer[]; at: number } | null = null;
  private asking = false;
  private readonly config: Config;
  private readonly log: (m: string) => void;
  private readonly timer: NodeJS.Timeout | undefined;

  constructor(config: Config, log: (m: string) => void) {
    this.config = config;
    this.log = log;
    if (!config.cloudflareTurn) return;
    void this.renew();
    this.timer = setInterval(() => void this.renew(), 60_000);
    this.timer.unref();
  }
  close() {
    clearInterval(this.timer);
  }

  for(participantId: string): IceServer[] {
    const { stunUrls, turnUrls, turnSecret } = this.config;
    const hosted = this.hosted && Date.now() - this.hosted.at < (LIFE_SECONDS * 1000) / 2 ? this.hosted.servers : [];
    return [
      ...(stunUrls.length ? [{ urls: stunUrls }] : []),
      ...(turnUrls.length ? [{ urls: turnUrls, ...turnCredentials(turnSecret, participantId) }] : []),
      ...hosted,
    ];
  }

  /** Fetched ahead of time, so that nobody waits on another company's server to enter the studio. */
  async renew() {
    const key = this.config.cloudflareTurn;
    if (!key || this.asking || (this.hosted && Date.now() - this.hosted.at < RENEW_MS)) return;
    this.asking = true;
    try {
      const res = await fetch(`${key.api}/v1/turn/keys/${encodeURIComponent(key.id)}/credentials/generate-ice-servers`, {
        method: 'POST', headers: { authorization: `Bearer ${key.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ ttl: LIFE_SECONDS }), signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`it answered ${res.status}`);
      const { iceServers } = (await res.json()) as { iceServers: IceServer | IceServer[] };
      this.hosted = { servers: [iceServers].flat(), at: Date.now() };
    } catch (e) {
      this.log(`Cloudflare's relay gave no credentials: ${e instanceof Error ? e.message : String(e)}. Check CLOUDFLARE_TURN_KEY_ID and CLOUDFLARE_TURN_TOKEN.`);
    } finally {
      this.asking = false;
    }
  }
}
