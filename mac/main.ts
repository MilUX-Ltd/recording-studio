// The Mac app: a window for setting the studio up, and a keeper for the programs behind it.
// Recording happens in Chrome, which is what guests use too.
import { type ChildProcess, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { BrowserWindow, type UtilityProcess, app, dialog, ipcMain, powerSaveBlocker, safeStorage, shell, utilityProcess } from 'electron';
import { MODEL, PORT, type Secrets, type Settings, defaults, environment, problems, tidyAddress, tidyToken } from './settings.ts';

const here = import.meta.dirname;
const resources = app.isPackaged ? process.resourcesPath : here;
const STUDIO = join(resources, app.isPackaged ? 'studio' : 'stage');
const BIN = join(resources, 'bin');
if (process.env.STUDIO_APP_DATA) app.setPath('userData', process.env.STUDIO_APP_DATA);
const HOME = app.getPath('userData');
const LOCAL = `http://localhost:${PORT}`;

let settings: Settings;
let secrets: Secrets;
let win: BrowserWindow | null = null;
let server: UtilityProcess | null = null;
let tunnel: ChildProcess | null = null;
let awake: number | null = null;
let phase: 'off' | 'starting' | 'on' = 'off';
let address = '';
let problem = '';
let fetching: number | null = null;
let leaving = false;
/** Goes up with every start and stop, so that a slow start that has been overtaken gives up. */
let turn = 0;

const modelFile = () => join(HOME, 'models', MODEL.file);

// ---- Settings ----

async function load() {
  // Test machines have no keychain.
  if (process.platform === 'linux') safeStorage.setUsePlainTextEncryption(true);
  settings = { ...defaults(app.getPath('videos')), ...JSON.parse(await readFile(join(HOME, 'settings.json'), 'utf8').catch(() => '{}')) };
  secrets = { tunnelToken: '', relayToken: '', speechKey: '', setupCode: '' };
  try {
    Object.assign(secrets, JSON.parse((await safeStorage.decryptStringAsync(await readFile(join(HOME, 'secrets.bin')))).result));
  } catch {
    // First run, or a keychain that no longer opens it. Either way the person is asked again.
  }
  if (!secrets.setupCode) {
    secrets.setupCode = randomBytes(18).toString('base64url');
    await save().catch((e) => { problem = `Your settings could not be saved: ${e instanceof Error ? e.message : String(e)}. The studio still works until you quit.`; });
  }
}
async function save() {
  await mkdir(HOME, { recursive: true });
  await writeFile(join(HOME, 'settings.json'), JSON.stringify(settings, null, 2), { mode: 0o600 });
  await writeFile(join(HOME, 'secrets.bin'), await safeStorage.encryptStringAsync(JSON.stringify(secrets)), { mode: 0o600 });
}

const state = () => ({
  settings, phase, address, problem, fetching, modelReady: existsSync(modelFile()),
  has: { tunnelToken: Boolean(secrets.tunnelToken), relayToken: Boolean(secrets.relayToken), speechKey: Boolean(secrets.speechKey) },
});
const tell = () => win?.webContents.send('state', state());

// ---- The studio ----

async function start() {
  const mine = ++turn;
  problem = '';
  const wrong = problems(settings, secrets);
  if (wrong.length) {
    problem = wrong.join(' ');
    return tell();
  }
  phase = 'starting';
  tell();
  try {
    if (await fetch(`${LOCAL}/healthz`).then(() => true, () => false)) {
      throw new Error(`Another program on this Mac is using port ${PORT}. Close it, then try again.`);
    }
    // Only make the usual folder. A missing disk or network share must not be replaced by an empty folder of the same name.
    if (settings.recordings === defaults(app.getPath('videos')).recordings) await mkdir(settings.recordings, { recursive: true });
    if (!existsSync(settings.recordings)) throw new Error('The folder for your recordings is not there. Connect the disk or network share, then try again.');
    address = LOCAL;
    if (settings.reach === 'temporary') address = await temporaryTunnel();
    if (settings.reach === 'own') {
      address = tidyAddress(settings.address);
      watchTunnel(spawn(join(BIN, 'cloudflared'), ['tunnel', '--no-autoupdate', 'run'], { env: { ...process.env, TUNNEL_TOKEN: secrets.tunnelToken }, stdio: ['ignore', 'ignore', 'pipe'] }));
    }
    if (mine !== turn) return;
    await startServer();
    if (mine !== turn) return;
    awake ??= powerSaveBlocker.start('prevent-app-suspension');
    phase = 'on';
  } catch (e) {
    if (mine !== turn) return;
    stop();
    problem = e instanceof Error ? e.message : String(e);
  }
  tell();
}

function startServer() {
  return new Promise<void>((resolve, reject) => {
    const env = environment(settings, secrets, { data: join(HOME, 'data'), publicUrl: address, model: existsSync(modelFile()) ? modelFile() : null });
    const child = utilityProcess.fork(join(STUDIO, 'server/main.ts'), [], {
      serviceName: 'Recording Studio', stdio: 'pipe', cwd: STUDIO,
      env: { ...process.env, ...env, PATH: `${BIN}:${process.env.PATH ?? ''}`, NODE_OPTIONS: '' },
    });
    server = child;
    let words = '';
    child.stderr?.on('data', (d: Buffer) => (words = (words + d.toString()).slice(-4000)));
    child.stdout?.on('data', (d: Buffer) => d.toString().includes('is running at') && resolve());
    child.on('exit', () => {
      reject(new Error(`The studio could not start. ${words.split('\n').filter((l) => /Error/.test(l)).at(-1) ?? ''}`.trim()));
      if (server !== child) return;
      stop();
      problem = 'The studio stopped unexpectedly. Recordings are safe. Start it again, and anyone in the studio will reconnect.';
      tell();
    });
  });
}

/** An address from Cloudflare that lasts until the studio stops. No account needed. */
function temporaryTunnel() {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(join(BIN, 'cloudflared'), ['tunnel', '--no-autoupdate', '--url', LOCAL], { stdio: ['ignore', 'ignore', 'pipe'] });
    watchTunnel(child);
    child.stderr!.on('data', (d: Buffer) => {
      const found = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(d.toString());
      if (found) resolve(found[0]);
    });
    child.on('exit', () => reject(new Error('Cloudflare did not give a temporary address. Check your internet connection, then try again.')));
    setTimeout(() => reject(new Error('Cloudflare took too long to give a temporary address. Try again in a minute.')), 30_000).unref();
  });
}
function watchTunnel(child: ChildProcess) {
  tunnel = child;
  let last = '';
  child.stderr?.on('data', (d: Buffer) => (last = d.toString()));
  child.on('error', () => {});
  child.on('exit', () => {
    if (tunnel !== child) return;
    tunnel = null;
    if (phase !== 'on') return;
    problem = /token/i.test(last) ? 'Cloudflare did not accept the tunnel token. Check it, then start the studio again.'
      : 'The connection for guests has stopped. Recording carries on, but nobody new can join. Stop and start the studio to reconnect.';
    tell();
  });
}

function stop() {
  turn++;
  const [s, t] = [server, tunnel];
  server = null;
  tunnel = null;
  s?.kill();
  t?.kill();
  if (awake !== null) powerSaveBlocker.stop(awake);
  awake = null;
  phase = 'off';
  address = '';
}

/** Stopping is harmless to recordings, but people would lose the call. */
async function mayStop(): Promise<boolean> {
  if (!server) return true;
  const busy = await new Promise<boolean>((resolve) => {
    server!.once('message', (m: { busy: boolean }) => resolve(m.busy));
    server!.postMessage('busy?');
    setTimeout(() => resolve(false), 1500);
  });
  if (!busy) return true;
  const { response } = await dialog.showMessageBox(win!, {
    type: 'warning', message: 'People are still recording or uploading', buttons: ['Keep it running', 'Stop anyway'], defaultId: 0, cancelId: 0,
    detail: 'If you stop now, they lose the call. Their recordings stay on their own computers and upload when the studio is running again.',
  });
  return response === 1;
}

// ---- The speech model ----

async function fetchModel() {
  if (fetching !== null || existsSync(modelFile())) return;
  fetching = 0;
  problem = '';
  tell();
  const part = `${modelFile()}.part`;
  try {
    await mkdir(join(HOME, 'models'), { recursive: true });
    const res = await fetch(MODEL.url);
    if (!res.ok || !res.body) throw new Error(`it answered ${res.status}`);
    let got = 0;
    let shown = 0;
    const counted = Readable.fromWeb(res.body as never).on('data', (d: Buffer) => {
      got += d.length;
      fetching = Math.min(99, Math.floor((100 * got) / MODEL.bytes));
      if (fetching !== shown) tell();
      shown = fetching;
    });
    await pipeline(counted, createWriteStream(part));
    const hash = createHash('sha1');
    await pipeline(createReadStream(part), hash);
    if (hash.digest('hex') !== MODEL.sha1) throw new Error('the file was damaged on the way');
    await rename(part, modelFile());
    if (phase === 'on') problem = 'The speech model is ready. Stop and start the studio to use it.';
  } catch (e) {
    await rm(part, { force: true });
    problem = `The speech model could not be downloaded: ${e instanceof Error ? e.message : String(e)}. Try again.`;
  }
  fetching = null;
  tell();
}

// ---- The window ----

function openInChrome(url: string) {
  if (process.platform !== 'darwin') return shell.openExternal(url);
  return new Promise<void>((resolve) => {
    spawn('open', ['-a', 'Google Chrome', url]).on('exit', (code) => {
      if (code) void shell.openExternal(url);
      resolve();
    }).on('error', () => resolve(shell.openExternal(url)));
  });
}

ipcMain.handle('state', () => state());
ipcMain.handle('open', () => openInChrome(`${LOCAL}/#setup=${secrets.setupCode}`));
ipcMain.handle('start', () => start());
ipcMain.handle('stop', async () => {
  if (!(await mayStop())) return;
  stop();
  problem = '';
  tell();
});
ipcMain.handle('fetch-model', () => fetchModel());
ipcMain.handle('choose-folder', async () => {
  const { filePaths: [folder] } = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], defaultPath: settings.recordings });
  return folder ?? null;
});
ipcMain.handle('guide', (_e, page: string) => {
  const pages: Record<string, string> = {
    tunnel: 'https://github.com/MilUX-Ltd/recording-studio/blob/main/docs/TUNNEL.md',
    help: 'https://github.com/MilUX-Ltd/recording-studio/blob/main/docs/MAC-APP.md',
  };
  if (pages[page]) return shell.openExternal(pages[page]);
});
ipcMain.handle('save', async (_e, given: { settings: Settings; secrets: Partial<Secrets> }) => {
  if (phase !== 'off') return;
  const text = (v: unknown) => String(v ?? '').trim().slice(0, 4000);
  const g = given.settings;
  settings = {
    reach: ['here', 'temporary', 'own'].includes(g.reach) ? g.reach : 'here',
    speech: ['none', 'here', 'server'].includes(g.speech) ? g.speech : 'none',
    address: tidyAddress(text(g.address)).replace('https://', '') || text(g.address), recordings: text(g.recordings), relayKeyId: text(g.relayKeyId),
    speechServer: text(g.speechServer), speechModel: text(g.speechModel), language: text(g.language) || 'en', aiTools: g.aiTools === true,
  };
  // An empty box means "leave it as it was", because saved secrets are never shown again.
  if (given.secrets.tunnelToken) secrets.tunnelToken = tidyToken(text(given.secrets.tunnelToken));
  if (given.secrets.relayToken) secrets.relayToken = text(given.secrets.relayToken);
  if (given.secrets.speechKey) secrets.speechKey = text(given.secrets.speechKey);
  if (!settings.relayKeyId) secrets.relayToken = '';
  await save();
  problem = '';
  tell();
});

function show() {
  if (win) return win.show();
  win = new BrowserWindow({
    width: 760, height: 820, minWidth: 560, minHeight: 480, title: 'Recording Studio', backgroundColor: '#ffffff',
    webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => (win = null));
  void win.loadFile(join(here, 'window/index.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', show);
app.on('activate', show);
// The studio keeps running with its window closed, as Mac apps do.
app.on('window-all-closed', () => {});
app.on('before-quit', (e) => {
  if (leaving) return;
  e.preventDefault();
  if (!win) show();
  void mayStop().then((yes) => {
    if (!yes) return;
    leaving = true;
    stop();
    app.quit();
  });
});
// Not awaited at the top of the file: Electron is only ready once this file has finished loading.
void app.whenReady().then(load).then(show);
