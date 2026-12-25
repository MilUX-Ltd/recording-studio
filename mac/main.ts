// The Mac app: a window for setting the studio up, and a keeper for the programs behind it.
// Recording happens in Chrome, which is what guests use too.
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, relative } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { BrowserWindow, type UtilityProcess, app, autoUpdater, clipboard, dialog, ipcMain, powerSaveBlocker, safeStorage, shell, utilityProcess } from 'electron';
import { reachable } from './reach.ts';
import { MODEL, PORT, type Secrets, type Settings, defaults, environment, hasToken, heal, lineSays, problems, tidyAddress, tidyToken } from './settings.ts';
import { newer } from './updates.ts';

const here = import.meta.dirname;
const resources = app.isPackaged ? process.resourcesPath : here;
const STUDIO = join(resources, app.isPackaged ? 'studio' : 'stage');
const BIN = join(resources, 'bin');
if (process.env.STUDIO_APP_DATA) app.setPath('userData', process.env.STUDIO_APP_DATA);
const HOME = app.getPath('userData');
const LOCAL = `http://localhost:${PORT}`;
/** Where new versions come from, and whether this copy is signed, which macOS needs before an app can replace itself. */
const me = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')) as { releases: string };
const SIGNED = existsSync(join(resources, 'signed'));

let settings: Settings;
let secrets: Secrets;
let win: BrowserWindow | null = null;
let server: UtilityProcess | null = null;
let tunnel: ChildProcess | null = null;
/** What the tunnel was opened with. While that stays the same, the studio can restart behind it and guests keep their links. */
let tunnelFor = '';
/**
 * The connection for a person's own address. It opens as soon as they paste Cloudflare's command, before the studio needs it,
 * because Cloudflare's page will not let them go on until it does.
 */
let line: { child: ChildProcess; token: string; says: 'connecting' | 'slow' | 'ok' | 'refused' | 'stopped' } | null = null;
let awake: number | null = null;
let phase: 'off' | 'starting' | 'on' = 'off';
let address = '';
let problem = '';
let fetching: number | null = null;
let leaving = false;
/** Whether guests can get in from outside: 'checking', 'ok', or what is wrong. */
let reach = 'checking';
let steps = { account: false, recorded: false };
let chrome = true;
/** 'by-hand' means there is a new version that this copy cannot put in place itself. */
let update: { stage: '' | 'looking' | 'latest' | 'getting' | 'ready' | 'by-hand' | 'failed'; version: string } = { stage: '', version: '' };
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
  settings = heal(settings, secrets);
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

/** "Movies/Recording Studio" says more than the whole path. */
function folderName() {
  const inside = relative(homedir(), settings.recordings);
  return inside.startsWith('..') ? settings.recordings : inside;
}
const state = () => ({
  settings, phase, address, problem, reach, update, version: app.getVersion(), line: line?.says ?? '', steps, chrome, fetching, folderName: folderName(), modelReady: existsSync(modelFile()),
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
    if (!tunnel) {
      address = LOCAL;
      tunnelFor = tunnelKey();
      if (settings.reach === 'temporary') address = await temporaryTunnel();
      if (settings.reach === 'own') watchTunnel(openLine(secrets.tunnelToken));
    }
    if (settings.reach === 'own') address = tidyAddress(settings.address);
    if (mine !== turn) return;
    await startServer();
    if (mine !== turn) return;
    awake ??= powerSaveBlocker.start('prevent-app-suspension');
    phase = 'on';
    void watchSteps(mine);
    if (settings.reach !== 'here') void watchReach(mine);
  } catch (e) {
    if (mine !== turn) return;
    stop();
    problem = e instanceof Error ? e.message : String(e);
  }
  tell();
}

const tunnelKey = () => (settings.reach === 'own' ? `own ${secrets.tunnelToken}` : settings.reach);
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Follows the first run, so that its steps are ticked off as they happen in Chrome. */
async function watchSteps(mine: number) {
  while (mine === turn && !settings.begun) {
    const now = await progress();
    if (now && (now.account !== steps.account || now.recorded !== steps.recorded)) {
      steps = { account: now.account, recorded: now.recorded };
      tell();
    }
    await pause(1500);
  }
}

/** Tries the address from outside until it works. A new one takes a while, so the first failures are not worth showing. */
async function watchReach(mine: number) {
  const began = Date.now();
  reach = 'checking';
  tell();
  while (mine === turn) {
    const found = tunnel ? await reachable(address) : 'Cloudflare closed the connection to this Mac. Copy the command from your tunnel again, and paste it in step 2.';
    if (mine !== turn) return;
    const waited = Date.now() - began;
    if (found === 'ok' || !tunnel || waited > 25_000) {
      reach = found;
      tell();
    }
    if (found === 'ok' || !tunnel) return;
    await pause(waited > 120_000 ? 30_000 : 4000);
  }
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
function openLine(token: string): ChildProcess {
  if (line && line.token === token && line.says !== 'refused' && line.says !== 'stopped') return line.child;
  closeLine();
  const child = spawn(join(BIN, 'cloudflared'), ['tunnel', '--no-autoupdate', 'run'], { env: { ...process.env, TUNNEL_TOKEN: token }, stdio: ['ignore', 'ignore', 'pipe'] });
  const mine: NonNullable<typeof line> = { child, token, says: 'connecting' };
  line = mine;
  const say = (says: typeof mine.says) => {
    if (mine.says === says) return;
    mine.says = says;
    if (line === mine) tell();
  };
  child.stderr!.on('data', (d: Buffer) => {
    const says = lineSays(d.toString());
    if (says) say(says);
  });
  child.on('error', () => say('stopped'));
  child.on('exit', () => mine.says !== 'refused' && say('stopped'));
  setTimeout(() => mine.says === 'connecting' && say('slow'), 20_000).unref();
  return child;
}
/** Closes a connection that was opened for setting up. One that guests are using stays. */
function closeLine() {
  if (line && line.child !== tunnel) line.child.kill();
  line = null;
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
    reach = lineSays(last) === 'refused' ? 'Cloudflare did not accept the command you pasted. Copy it again from your tunnel, and paste it in step 2.'
      : 'The connection for guests has stopped. Recording carries on, but nobody new can join. Stop and start the studio to reconnect.';
    tell();
  });
}

function stop({ keepTunnel = false } = {}) {
  turn++;
  const [s, t] = [server, tunnel];
  server = null;
  s?.kill();
  if (!keepTunnel) {
    tunnel = null;
    t?.kill();
    if (line?.child === t) line = null;
    address = '';
  }
  if (awake !== null) powerSaveBlocker.stop(awake);
  awake = null;
  phase = 'off';
}

interface Progress { busy: boolean; occupied: boolean; account: boolean; recorded: boolean }
/** Asks the studio how things stand. Null when it is off or does not answer. */
function progress(): Promise<Progress | null> {
  const asked = server;
  if (!asked) return Promise.resolve(null);
  return new Promise((resolve) => {
    asked.once('message', resolve);
    asked.postMessage('progress');
    setTimeout(() => resolve(null), 1500);
  });
}

/** Stopping is harmless to recordings, but people would lose the call. */
async function mayStop(): Promise<boolean> {
  const now = await progress();
  if (!now?.busy && !now?.occupied) return true;
  const { response } = await dialog.showMessageBox(win!, {
    type: 'warning', message: now.busy ? 'People are still recording or uploading' : 'Somebody is in the studio', buttons: ['Keep it running', 'Stop anyway'], defaultId: 0, cancelId: 0,
    detail: 'The studio has to stop for this. They would lose the call. Their recordings stay on their own computers and upload when the studio is running again.',
  });
  return response === 1;
}

/** Applies new settings. Guests keep their links unless the address itself has changed. */
async function restart() {
  const gone = new Promise((done) => (server ? server.once('exit', done) : done(null)));
  stop({ keepTunnel: Boolean(tunnel) && tunnelFor === tunnelKey() });
  const mine = turn;
  phase = 'starting';
  tell();
  // The port is only free once the old one has finished closing.
  await Promise.race([gone, pause(8000)]);
  if (mine === turn) await start();
}

// ---- New versions ----

const updateIs = (stage: typeof update.stage, version = update.version) => {
  update = { stage, version };
  tell();
};
/** Looks for a new version, and downloads it. Never while the studio is on, because a call needs the connection. */
async function findUpdate() {
  if (phase !== 'off' || ['looking', 'getting', 'ready'].includes(update.stage)) return;
  updateIs('looking');
  const from = `${me.releases}/latest/download/update.json`;
  try {
    const res = await fetch(from, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok && res.status !== 404) throw new Error(`it answered ${res.status}`);
    const latest = res.ok ? (await res.json()).currentRelease : null;
    if (!newer(latest, app.getVersion())) return updateIs('latest');
    // macOS replaces an app only where it was properly installed, and only with one signed by the same people.
    if (!SIGNED || !app.isInApplicationsFolder()) return updateIs('by-hand', latest);
    if (phase !== 'off') return updateIs('');
    updateIs('getting', latest);
    autoUpdater.setFeedURL({ url: from, serverType: 'json' });
    autoUpdater.checkForUpdates();
  } catch {
    updateIs('failed');
  }
}
// From here macOS waits for the app to quit, and then puts the new version in its place.
autoUpdater.on('update-downloaded', () => updateIs('ready'));
autoUpdater.on('update-not-available', () => updateIs('latest'));
autoUpdater.on('error', (e) => {
  console.error('The update did not work.', e.message);
  leaving = false;
  updateIs('by-hand');
});

// ---- The speech model ----

async function fetchModel() {
  if (fetching !== null || existsSync(modelFile())) return;
  fetching = 0;
  problem = '';
  tell();
  const part = `${modelFile()}.part`;
  let ready = false;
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
    ready = true;
  } catch (e) {
    await rm(part, { force: true });
    problem = `Transcripts could not be set up, because the download failed: ${e instanceof Error ? e.message : String(e)}. To try again, open Transcripts and select Save.`;
  }
  fetching = null;
  tell();
  if (!ready || phase !== 'on' || settings.speech !== 'here') return;
  const now = await progress();
  if (now?.busy || now?.occupied) {
    problem = 'Transcripts are ready to use. Stop and start the studio when everyone has left.';
    return tell();
  }
  await restart();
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

const openStudio = (page = `#setup=${secrets.setupCode}`) => openInChrome(`${LOCAL}/${page}`);

/** Looks where Chrome usually is, then asks the Mac. */
function findChrome() {
  if (process.platform !== 'darwin') return;
  const usual = ['/Applications', join(homedir(), 'Applications')].some((folder) => existsSync(join(folder, 'Google Chrome.app')));
  if (usual) return void (chrome = true);
  execFile('/usr/bin/mdfind', ["kMDItemCFBundleIdentifier == 'com.google.Chrome'"], (e, out) => {
    chrome = Boolean(e) || out.trim() !== '';
    tell();
  });
}

const text = (v: unknown) => String(v ?? '').trim().slice(0, 4000);
const oneOf = <T extends string>(v: unknown, from: readonly T[], otherwise: T) => (from.includes(v as T) ? v as T : otherwise);

ipcMain.handle('state', () => state());
ipcMain.handle('open', (_e, page: unknown) => openStudio(page === 'connect' ? 'connect' : undefined));
ipcMain.handle('start', () => start());
ipcMain.handle('begin', async () => {
  if (phase === 'off') await start();
  if (phase === 'on') await openStudio();
});
ipcMain.handle('begun', async () => {
  settings.begun = true;
  await save();
  tell();
});
ipcMain.handle('stop', async () => {
  if (!(await mayStop())) return;
  stop();
  problem = '';
  tell();
});
ipcMain.handle('check', () => (phase === 'on' && settings.reach !== 'here' ? void watchReach(turn) : undefined));
ipcMain.handle('find-update', () => findUpdate());
ipcMain.handle('update', () => {
  if (update.stage !== 'ready' || phase !== 'off') return;
  leaving = true;
  closeLine();
  autoUpdater.quitAndInstall();
});
ipcMain.handle('copy', () => clipboard.writeText(LOCAL));
ipcMain.handle('choose-folder', async () => {
  const { filePaths: [folder] } = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], defaultPath: settings.recordings });
  return folder ?? null;
});
ipcMain.handle('guide', (_e, page: string) => {
  const guides = 'https://github.com/MilUX-Ltd/recording-studio/blob/main/docs';
  const pages: Record<string, string> = {
    help: `${guides}/MAC-APP.md`, privacy: `${guides}/PRIVACY.md`, relay: `${guides}/TUNNEL.md#if-a-guest-cannot-see-or-hear-you`,
    download: `${me.releases}/latest`, chrome: 'https://www.google.com/chrome/', cloudflare: 'https://dash.cloudflare.com/', tunnels: 'https://dash.cloudflare.com/?to=/:account/tunnels',
  };
  if (Object.hasOwn(pages, page)) return shell.openExternal(pages[page]);
});
/** Kept and connected as soon as it is pasted, because Cloudflare's page waits for the connection. */
ipcMain.handle('keep-token', async (_e, typed: unknown) => {
  if (hasToken(text(typed))) {
    secrets.tunnelToken = tidyToken(text(typed));
    await save();
  }
  if (secrets.tunnelToken) openLine(secrets.tunnelToken);
  tell();
});
/** They left without finishing. Nothing should stay connected that is not in use. */
ipcMain.handle('leave-line', () => {
  if (line && line.child !== tunnel) closeLine();
  tell();
});
/** Changes some settings, restarting the studio if it is on. False when something is wrong, or the person decided not to stop it. */
ipcMain.handle('change', async (_e, given: { settings: Partial<Settings>; secrets: Partial<Secrets>; start: boolean }) => {
  const g = { ...settings, ...given.settings };
  const next: Settings = {
    reach: oneOf(g.reach, ['here', 'temporary', 'own'], 'here'), speech: oneOf(g.speech, ['none', 'here', 'server'], 'none'),
    address: tidyAddress(text(g.address)).replace('https://', '') || text(g.address), recordings: text(g.recordings), relayKeyId: text(g.relayKeyId),
    speechServer: text(g.speechServer), speechModel: text(g.speechModel), language: text(g.language) || 'en', aiTools: g.aiTools === true, begun: settings.begun,
  };
  // An empty box means "leave it as it was", because saved secrets are never shown again.
  const kept = { ...secrets };
  if (given.secrets.relayToken) kept.relayToken = text(given.secrets.relayToken);
  if (given.secrets.speechKey) kept.speechKey = text(given.secrets.speechKey);
  if (!next.relayKeyId) kept.relayToken = '';
  problem = problems(next, kept).join(' ');
  if (problem) {
    tell();
    return false;
  }
  if (phase === 'on' && !(await mayStop())) return false;
  [settings, secrets] = [next, kept];
  await save();
  if (phase === 'on') void restart();
  else if (given.start) void start();
  else tell();
  if (settings.speech === 'here') void fetchModel();
  return true;
});

function show() {
  if (win) return win.show();
  win = new BrowserWindow({
    width: 680, height: 800, minWidth: 560, minHeight: 480, title: 'Recording Studio', backgroundColor: '#ffffff',
    webPreferences: { preload: join(here, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => (win = null));
  win.on('focus', findChrome);
  findChrome();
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
    closeLine();
    app.quit();
  });
});
// Not awaited at the top of the file: Electron is only ready once this file has finished loading.
void app.whenReady().then(load).then(show).then(findUpdate);
setInterval(findUpdate, 6 * 3_600_000).unref();
