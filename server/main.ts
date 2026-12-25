import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig();
const { app, setupToken } = await buildApp(config);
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
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}
