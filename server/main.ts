import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig();
const { app, setupToken, isBusy } = await buildApp(config);
await app.listen({ port: config.port, host: config.host });
console.log(`Recording Studio is running at ${config.publicUrl}`);
if (setupToken) console.log(`First time here? Open ${config.publicUrl}/setup and enter this setup code: ${setupToken}`);
if (config.recordingsDir !== config.dataDir) console.log(`Recordings are kept in ${config.recordingsDir}`);
if (config.publicUrl.startsWith('https:')) {
  console.log(`At this computer you can also use ${config.origins[1]}`);
  if (!config.turnUrls.length && !config.cloudflareTurn) {
    console.log(config.stunUrls.length ? 'No relay is set, so guests on strict networks may not see or hear the call. See docs/HOSTING.md.'
      : 'Neither a relay nor STUN_URLS is set, so guests outside your network will not see or hear the call. See docs/HOSTING.md.');
  }
}
// When the Mac app runs this, it asks before it stops people mid-recording.
const parent = (process as { parentPort?: { on(e: 'message', f: () => void): void; postMessage(m: unknown): void } }).parentPort;
parent?.on('message', () => parent.postMessage({ busy: isBusy() }));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    // Whatever is unfinished, such as a long transcript, starts again next time.
    setTimeout(() => process.exit(0), 5000).unref();
    void app.close().then(() => process.exit(0));
  });
}
