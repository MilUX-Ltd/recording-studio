import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig();
const { app, setupToken } = await buildApp(config);
await app.listen({ port: config.port, host: config.host });
console.log(`Recording Studio is running at ${config.publicUrl}`);
if (setupToken) console.log(`First time here? Open ${config.publicUrl}/setup and enter this setup code: ${setupToken}`);
if (!config.turnUrls.length && config.publicUrl.startsWith('https:')) {
  console.log('No TURN server is set, so guests on strict networks may not see or hear the call. See docs/HOSTING.md.');
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}
