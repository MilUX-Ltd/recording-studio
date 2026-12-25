import type { Risk, RiskCode } from '../../server/risks.ts';
import { type Signal, PeerLink } from './call.ts';
import { type Camera, type MicTap, describeCamera } from './media.ts';
import { type Recording, type Who, recordMic, recordVideo } from './recorder.ts';
import { uploader } from './uploader.ts';

export interface Peer {
  id: string; name: string; role: 'host' | 'guest'; muted: boolean; headphones: boolean; ready: boolean; recording: boolean;
  width: number; height: number; fps: number; pendingBytes: number; pendingChunks: number; weak: boolean; risk: string;
}
interface Take { id: string; startsAt: number }
export interface Local { stream: MediaStream; tap: MicTap; camera: Camera; mime: string; headphones: boolean }

export interface StudioState {
  phase: 'connecting' | 'live' | 'reconnecting' | 'closed';
  closedReason: string; title: string; role: 'host' | 'guest'; selfId: string;
  peers: Peer[]; take: Take | null; muted: boolean; recording: boolean; error: string; marked: { at: number; label: string }[]; sharing: boolean;
  /** What is putting the recording at risk. Only a host is told. */
  risks: Risk[];
}

const localNow = () => performance.timeOrigin + performance.now();

export class StudioClient {
  state: StudioState = {
    phase: 'connecting', closedReason: '', title: '', role: 'guest', selfId: '', peers: [], take: null,
    muted: false, recording: false, error: '', marked: [], sharing: false, risks: [],
  };
  readonly links = new Map<string, PeerLink>();
  screen: MediaStream | null = null;
  onServerChange: () => void = () => {};
  private ws: WebSocket | null = null;
  private ice: RTCIceServer[] = [];
  private listeners = new Set<() => void>();
  private pings: { rtt: number; offset: number }[] = [];
  private lastRtt = 0;
  private recordings: Recording[] = [];
  private screenRecording: Recording | null = null;
  private recordingTake: string | null = null;
  private startTimer = 0;
  private attempts = 0;
  private risk: RiskCode | '' = '';
  private heardAt = 0;
  private lowSpace = false;
  private timers: number[] = [];
  private statusTimer = 0;
  private wakeLock: WakeLockSentinel | null = null;
  private stopUploads: () => void;
  private left = false;
  private readonly token: string;
  private readonly person: string;
  private local: Local;

  constructor(token: string, person: string, local: Local) {
    this.token = token;
    this.person = person;
    this.local = local;
    uploader.congested = () => {
      const best = Math.min(...this.pings.map((p) => p.rtt));
      return this.lastRtt > 250 && this.lastRtt > best * 3;
    };
    this.stopUploads = uploader.subscribe(() => this.queueStatus());
    this.connect();
    this.timers.push(window.setInterval(() => this.ping(), 4000), window.setInterval(() => this.mendLinks(), 2000),
      window.setInterval(() => this.checkUp(), 1000), window.setInterval(() => void this.checkSpace(), 15_000));
    void this.checkSpace();
    document.addEventListener('visibilitychange', this.keepAwake);
    void this.keepAwake();
    for (const t of local.stream.getTracks()) {
      t.onended = () => this.fail(`Your ${t.kind === 'audio' ? 'microphone' : 'camera'} was disconnected. Plug it back in, leave the studio and come back.`);
    }
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  private set(patch: Partial<StudioState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }
  private fail = (error: string) => this.set({ error });

  /** The server's clock, from the exchange that spent the least time on the network. */
  serverNow = () => {
    const best = this.pings.reduce<{ rtt: number; offset: number } | null>((a, b) => (!a || b.rtt < a.rtt ? b : a), null);
    return localNow() + (best?.offset ?? 0);
  };

  private keepAwake = async () => {
    if (document.visibilityState !== 'visible' || this.left) return;
    this.wakeLock = await navigator.wakeLock?.request('screen').catch(() => null) ?? null;
  };

  private tell(msg: object) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }
  private ping() {
    this.tell({ t: 'ping', c: localNow() });
  }

  private connect() {
    const ws = (this.ws = new WebSocket(`${location.origin.replace(/^http/, 'ws')}/ws`));
    ws.onopen = () => this.tell({ t: 'hello', token: this.token });
    ws.onmessage = (e) => this.receive(JSON.parse(e.data as string));
    ws.onclose = (e) => {
      if (this.ws !== ws || this.left) return;
      const final: Record<number, string> = {
        4003: 'Your host has ended this session or removed you from it.', 4008: 'The studio is full. Ask your host to make room, then go back in.', 4009: 'You opened the studio in another tab, so this one has closed.',
      };
      if (final[e.code]) {
        void this.leave(final[e.code]);
        return;
      }
      // Recording carries on regardless. The line only matters for hearing each other.
      this.set({ phase: 'reconnecting' });
      setTimeout(() => !this.left && this.connect(), Math.min(8000, 400 * 2 ** this.attempts++) * (0.75 + Math.random() / 2));
    };
  }

  private receive(msg: any) {
    switch (msg.t) {
      case 'pong': {
        const now = localNow();
        this.lastRtt = now - msg.c;
        this.pings = [...this.pings.slice(-59), { rtt: this.lastRtt, offset: msg.s - (msg.c + now) / 2 }];
        // A take may have been waiting for the first clock reading.
        this.followTake();
        return;
      }
      case 'welcome': {
        this.attempts = 0;
        this.ice = msg.ice;
        for (let i = 0; i < 8; i++) setTimeout(() => this.ping(), i * 120);
        for (const id of [...this.links.keys()]) this.drop(id);
        this.set({ phase: 'live', selfId: msg.id, role: msg.role, title: msg.title, peers: msg.peers, take: msg.take });
        for (const p of msg.peers as Peer[]) this.link(p.id);
        this.sendStatus();
        this.followTake();
        return;
      }
      case 'peer': {
        const peer = msg.peer as Peer;
        if (msg.joined) this.drop(peer.id);
        const known = this.state.peers.some((p) => p.id === peer.id);
        this.set({ peers: known ? this.state.peers.map((p) => (p.id === peer.id ? peer : p)) : [...this.state.peers, peer] });
        if (msg.joined) this.link(peer.id);
        return;
      }
      case 'left':
        this.drop(msg.id);
        this.set({ peers: this.state.peers.filter((p) => p.id !== msg.id) });
        return;
      case 'signal':
        if ((msg.data as Signal).reset) {
          this.drop(msg.from);
          this.link(msg.from);
          return;
        }
        void this.link(msg.from).receive(msg.data as Signal).catch((e) => console.warn('signal', e));
        return;
      case 'take':
        this.set({ take: msg.take, ...(msg.take && { marked: [], error: '' }) });
        this.followTake();
        return;
      case 'marked':
        this.set({ marked: [...this.state.marked, { at: msg.at, label: msg.label }] });
        return;
      case 'risks':
        this.set({ risks: msg.risks });
        return;
      case 'changed':
        this.onServerChange();
        return;
      case 'error':
        this.fail(msg.message);
    }
  }

  private link(id: string): PeerLink {
    let link = this.links.get(id);
    if (!link) {
      link = new PeerLink(this.ice, this.state.selfId < id, this.local.stream, (data) => this.tell({ t: 'signal', to: id, data }), () => this.set({}));
      this.links.set(id, link);
      if (this.screen) link.setScreen(this.screen);
    }
    return link;
  }
  /** Now and then two browsers fail to agree a connection. One side then starts both again from nothing. */
  private mendLinks() {
    if (this.state.phase !== 'live') return;
    for (const [id, link] of this.links) {
      if (link.state === 'connected' || Date.now() - link.since < 8000 || this.state.selfId > id) continue;
      this.tell({ t: 'signal', to: id, data: { reset: true } satisfies Signal });
      this.drop(id);
      this.link(id);
    }
  }
  private drop(id: string) {
    this.links.get(id)?.close();
    this.links.delete(id);
  }

  // ---- Recording ----

  private who(takeId: string): Who {
    return { participantId: this.state.selfId, token: this.token, takeId, person: this.person };
  }

  /** Brings what this browser is doing into line with what the session is doing. */
  private followTake() {
    const { take } = this.state;
    if (take?.id === this.recordingTake || (take && !this.pings.length)) return;
    clearTimeout(this.startTimer);
    if (this.recordingTake) void this.stopRecording();
    if (!take) return;
    this.recordingTake = take.id;
    this.startTimer = window.setTimeout(() => void this.startRecording(take.id), Math.max(0, take.startsAt - this.serverNow()));
  }

  private async startRecording(takeId: string) {
    const { stream, tap, camera, mime, headphones } = this.local;
    uploader.live = true;
    const who = this.who(takeId);
    try {
      this.recordings.push(recordVideo(who, 'camera', stream, camera, mime, this.serverNow, this.fail));
    } catch (e) {
      this.fail(`Your video is not being recorded: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (this.screen) this.startScreenRecording();
    try {
      const mic = await recordMic(who, tap, !headphones, this.serverNow, this.fail);
      if (this.recordingTake !== takeId) return void mic.stop();
      this.recordings.push(mic);
    } catch (e) {
      this.fail(`Your microphone is not being recorded: ${e instanceof Error ? e.message : String(e)}`);
    }
    this.heardAt = performance.now();
    this.set({ recording: true });
    this.sendStatus();
  }

  private async stopRecording() {
    const all = [...this.recordings, ...(this.screenRecording ? [this.screenRecording] : [])];
    this.recordings = [];
    this.screenRecording = null;
    this.recordingTake = null;
    uploader.live = false;
    this.set({ recording: false });
    await Promise.all(all.map((r) => r.stop()));
    this.sendStatus();
  }

  private startScreenRecording() {
    if (!this.screen || !this.recordingTake || this.screenRecording) return;
    try {
      this.screenRecording = recordVideo(this.who(this.recordingTake), 'screen', this.screen, describeCamera(this.screen),
        this.local.mime, this.serverNow, this.fail);
    } catch (e) {
      this.fail(`Your screen is not being recorded: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // ---- Is this recording safe? ----

  private async checkSpace() {
    const { usage = 0, quota = Infinity } = (await navigator.storage?.estimate?.().catch(() => null)) ?? {};
    this.lowSpace = quota - usage < 1e9;
  }
  private checkUp() {
    const now = performance.now();
    const heard = this.recordings.find((r) => r.kind === 'mic')?.heardAt?.() ?? now;
    this.heardAt = this.state.muted || !this.state.recording ? now : Math.max(this.heardAt, heard);
    const risk = this.state.recording ? this.findRisk(now) : '';
    if (risk === this.risk) return;
    this.risk = risk;
    this.sendStatus();
  }
  private findRisk(now: number): RiskCode | '' {
    const ended = (kind: string) => this.local.stream.getTracks().some((t) => t.kind === kind && t.readyState === 'ended');
    // Pieces arrive every two seconds. Ten without one means they are not reaching the disk.
    const stuck = (kind: Recording['kind']) => !this.recordings.some((r) => r.kind === kind && now - r.savedAt() < 10_000);
    if (ended('audio')) return 'microphone';
    if (stuck('mic')) return 'saving';
    // A live microphone always hears something. Filtering can take out a quiet room, so allow longer for that.
    if (now - this.heardAt > (this.local.headphones ? 15_000 : 90_000)) return 'silent';
    if (ended('video') || stuck('camera')) return 'camera';
    if (uploader.state.blocked.length) return 'refused';
    if (now - (this.recordings.find((r) => r.kind === 'mic')?.lostAt?.() ?? -Infinity) < 20_000) return 'busy';
    return this.lowSpace ? 'space' : '';
  }

  // ---- What the person can do ----

  start = () => this.tell({ t: 'start' });
  stop = () => this.tell({ t: 'stop' });
  mark = (label: string) => this.tell({ t: 'mark', label });
  remove = (id: string) => this.tell({ t: 'remove', id });
  clearError = () => this.set({ error: '' });

  toggleMute = () => {
    const muted = !this.state.muted;
    for (const t of this.local.stream.getAudioTracks()) t.enabled = !muted;
    this.set({ muted });
    this.sendStatus();
  };

  shareScreen = async () => {
    if (this.screen) return this.stopScreen();
    try {
      this.screen = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30 } },
        // The sound of a shared tab, untouched. Never the whole computer's: that would record the other voices twice.
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        systemAudio: 'exclude', selfBrowserSurface: 'exclude', surfaceSwitching: 'include',
      } as DisplayMediaStreamOptions);
    } catch (e) {
      // Closing the browser's chooser is not a fault.
      if (!(e instanceof DOMException) || e.name !== 'NotAllowedError') this.fail(`Your screen could not be shared: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    this.screen.getVideoTracks()[0]!.onended = () => this.stopScreen();
    for (const link of this.links.values()) link.setScreen(this.screen);
    this.set({ sharing: true });
    if (this.state.recording) this.startScreenRecording();
  };
  private stopScreen() {
    void this.screenRecording?.stop();
    this.screenRecording = null;
    for (const t of this.screen?.getTracks() ?? []) t.stop();
    this.screen = null;
    for (const link of this.links.values()) link.setScreen(null);
    this.set({ sharing: false });
  }

  /** Stops everything except uploads, which carry on until they are done. */
  leave = async (reason = '') => {
    if (this.left) return;
    this.left = true;
    clearTimeout(this.startTimer);
    this.timers.forEach(clearInterval);
    if (this.screen) this.stopScreen();
    await this.stopRecording();
    for (const id of [...this.links.keys()]) this.drop(id);
    this.ws?.close();
    this.stopUploads();
    document.removeEventListener('visibilitychange', this.keepAwake);
    void this.wakeLock?.release();
    for (const t of this.local.stream.getTracks()) t.stop();
    this.local.tap.close();
    this.set({ phase: 'closed', closedReason: reason });
  };

  private queueStatus() {
    if (this.statusTimer) return;
    this.statusTimer = window.setTimeout(() => {
      this.statusTimer = 0;
      this.sendStatus();
    }, 1000);
  }
  private sendStatus() {
    const { camera, headphones } = this.local;
    this.tell({
      t: 'status', status: {
        ...camera, headphones, muted: this.state.muted, ready: true, recording: this.state.recording,
        pendingBytes: uploader.state.pendingBytes, pendingChunks: uploader.state.pendingChunks,
        weak: this.lastRtt > 600 || uploader.state.offline, risk: this.risk,
      },
    });
  }
}
