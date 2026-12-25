// Whether guests can reach the studio from outside, and what to do when they cannot.
import { Resolver } from 'node:dns/promises';

/** 'ok', or what is wrong and what to do about it. */
export async function reachable(address: string): Promise<string> {
  const { hostname } = new URL(address);
  try {
    // Ask Cloudflare's own name server first. A Mac that asks its usual one too early is told "no such name", and remembers that for a while.
    const names = new Resolver({ timeout: 3000, tries: 1 });
    names.setServers(['1.1.1.1']);
    await names.resolve4(hostname);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === 'ENOTFOUND' || code === 'ENODATA') return explain(0, address);
    // Some networks block that. The address may still work.
  }
  try {
    const res = await fetch(`${address}/healthz`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    if (res.status !== 200) return explain(res.status, address);
    const said = await res.json().catch(() => null) as { ok?: boolean } | null;
    return said?.ok === true ? 'ok' : explain(404, address);
  } catch {
    return explain(-1, address);
  }
}

/** 0 is a name that does not exist, and -1 is no answer. The rest are what Cloudflare or the studio answered. */
export function explain(status: number, address: string): string {
  const name = address.replace('https://', '');
  if (status === 0) return `Nobody can find ${name} yet. Check the spelling, and that you selected Add route in Cloudflare. A new address can take a few minutes.`;
  if (status === 530) return `Cloudflare knows ${name}, but it is not joined to this Mac. Check that the route is in the same tunnel as the command you pasted.`;
  if (status >= 502 && status <= 504) return 'Cloudflare reached this Mac, but not the studio. In the route, check that Service URL is http://localhost:3000, starting with http and not https.';
  if ((status >= 300 && status < 400) || status === 401 || status === 403) return `Cloudflare is stopping people before they reach ${name}. If you set up an Access rule or another sign-in for it, turn that off. The studio has its own.`;
  if (status > 0) return `Something else answers at ${name}. Check that the route is in your tunnel, and that no other website uses this address.`;
  return `${name} is not answering. Check this Mac’s internet connection. A new address can take a few minutes.`;
}
