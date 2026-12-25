import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { hashToken, newId } from './auth.ts';
import type { Config } from './config.ts';
import type { IceServer } from './ice.ts';
import { type Risk, type RiskCode, describeRisk, isRisk } from './risks.ts';
import type { Db, ParticipantRow, SessionRow, TakeRow } from './db.ts';

const COUNTDOWN_MS = 3500;
/** Browsers ping every four seconds. This long without a word means the line has gone. */
const SILENCE_MS = 20_000;
/** A browser that has fallen this far behind on messages is not listening. Waiting for it would use up the server's memory. */
const BACKLOG = 4 * 1024 * 1024;
/** A line that comes straight back is not worth stopping a conversation for. */
const BLIP_MS = 5000;

/** What each browser tells the others about itself. Shown to people, never trusted for access. */
interface Status {
  muted: boolean; headphones: boolean; ready: boolean; recording: boolean;
  width: number; height: number; fps: number; pendingBytes: number; pendingChunks: number;
  /** The call is poor. The recording is not affected. */
  weak: boolean;
  /** What is putting this person's recording at risk, or nothing. */
  risk: string;
}
const BLANK: Status = {
  muted: false, headphones: true, ready: false, recording: false, width: 0, height: 0, fps: 0, pendingBytes: 0, pendingChunks: 0, weak: false, risk: '',
};

interface Conn { ws: WebSocket; who: ParticipantRow; status: Status; heardAt: number }
interface Room {
  people: Map<string, Conn>;
  /** People who dropped out of the recording under way without meaning to. */
  away: Map<string, { name: string; code: RiskCode; since: number }>;
  /** What the host has been told, by person. */
  told: Map<string, Risk>;
}

export class Studio {
  private rooms = new Map<string, Room>();
  private closing = false;
  private readonly wss: WebSocketServer;
  private readonly timer: NodeJS.Timeout;
  private readonly db: Db;
  private readonly config: Config;
  private readonly hooks: { onStop: (takeId: string) => void; canRecord: () => Promise<string | null>; ice: (participantId: string) => IceServer[] };

  constructor(server: Server, db: Db, config: Config, hooks: Studio['hooks']) {
    this.db = db;
    this.config = config;
    this.hooks = hooks;
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
    server.on('upgrade', (req, socket, head) => {
      // Nothing else listens for a fault on this line, and one that nobody listens for stops the whole studio.
      socket.on('error', () => socket.destroy());
      if ((req.url ?? '').split('?')[0] !== '/ws' || !config.origins.includes(req.headers.origin ?? '')) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.accept(ws));
    });
    this.timer = setInterval(() => this.sweep(), 2500);
    this.timer.unref();
  }

  currentTake(sessionId: string) {
    return this.db.get<TakeRow>('SELECT * FROM takes WHERE session_id = ? AND stopped_at IS NULL ORDER BY number DESC LIMIT 1', sessionId);
  }

  /** Whether people are being recorded in this session now, rather than one that ended badly long ago. */
  isRecordingIn(sessionId: string) {
    return this.rooms.has(sessionId) && Boolean(this.currentTake(sessionId));
  }

  isRecording() {
    return Boolean(this.db.get('SELECT 1 FROM takes WHERE stopped_at IS NULL LIMIT 1')) && [...this.rooms.keys()].some((id) => this.currentTake(id));
  }

  /** Someone would notice if the studio stopped now. */
  isBusy() {
    return [...this.rooms].some(([id, room]) => this.currentTake(id) || [...room.people.values()].some((c) => c.status.pendingBytes > 0));
  }

  /** Somebody is in a studio now, recording or not. */
  isOccupied() {
    return [...this.rooms.values()].some((room) => room.people.size > 0);
  }

  close() {
    this.closing = true;
    clearInterval(this.timer);
    for (const ws of this.wss.clients) ws.terminate();
    this.wss.close();
  }

  kickSession(sessionId: string) {
    for (const c of this.rooms.get(sessionId)?.people.values() ?? []) c.ws.close(4003, 'closed');
  }

  /** Tells the host's screen to fetch the session again. */
  changed(sessionId: string) {
    for (const c of this.rooms.get(sessionId)?.people.values() ?? []) if (c.who.role === 'host') send(c.ws, { t: 'changed' });
  }

  /** Who is in the studio now, as their own browsers describe them. */
  people(sessionId: string) {
    return [...(this.rooms.get(sessionId)?.people.values() ?? [])].map(describe);
  }

  /** Starts a recording, or says why it cannot. */
  async startTake(sessionId: string): Promise<string | null> {
    const problem = await this.hooks.canRecord();
    if (problem || this.currentTake(sessionId)) return problem;
    const id = newId();
    const startsAt = Date.now() + COUNTDOWN_MS;
    this.db.run(
      'INSERT INTO takes (id, session_id, number, started_at) VALUES (?, ?, (SELECT COALESCE(MAX(number), 0) + 1 FROM takes WHERE session_id = ?), ?)',
      id, sessionId, sessionId, startsAt);
    this.broadcast(sessionId, { t: 'take', take: { id, startsAt } });
    return null;
  }

  mark(sessionId: string, text: string) {
    const take = this.currentTake(sessionId);
    if (!take) return null;
    const label = text.trim().slice(0, 200) || 'Marker';
    const at = Math.max(Date.now(), take.started_at);
    this.db.run('INSERT INTO markers (id, take_id, at, label) VALUES (?, ?, ?, ?)', newId(), take.id, at, label);
    const marked = { at: at - take.started_at, label };
    for (const c of this.rooms.get(sessionId)?.people.values() ?? []) if (c.who.role === 'host') send(c.ws, { t: 'marked', ...marked });
    return marked;
  }

  stopTake(sessionId: string) {
    const take = this.currentTake(sessionId);
    if (!take) return;
    // Stopping inside the countdown still leaves a valid, very short take.
    this.db.run('UPDATE takes SET stopped_at = ? WHERE id = ?', Math.max(Date.now(), take.started_at + 1), take.id);
    this.broadcast(sessionId, { t: 'take', take: null });
    this.rooms.get(sessionId)?.away.clear();
    this.watch(sessionId);
    this.changed(sessionId);
    this.hooks.onStop(take.id);
  }

  private accept(ws: WebSocket) {
    let conn: Conn | null = null;
    const giveUp = setTimeout(() => ws.close(4001, 'no hello'), 10_000);
    ws.on('error', () => ws.terminate());
    ws.on('close', (code) => {
      clearTimeout(giveUp);
      // When the studio itself stops, nobody has left. They will be back when it is.
      if (conn && !this.closing) this.leave(conn, code);
    });
    ws.on('message', (data) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(data.toString()) as Record<string, unknown>;
        if (typeof msg !== 'object' || msg === null) return;
      } catch {
        return;
      }
      if (!conn) {
        if (msg.t !== 'hello' || typeof msg.token !== 'string') return ws.close(4001, 'no hello');
        clearTimeout(giveUp);
        conn = this.join(ws, msg.token);
        return;
      }
      conn.heardAt = Date.now();
      this.handle(conn, msg).catch(() => send(ws, { t: 'error', message: 'Something went wrong on the server.' }));
    });
  }

  private join(ws: WebSocket, token: string): Conn | null {
    const who = this.db.get<ParticipantRow>('SELECT * FROM participants WHERE token_hash = ? AND removed_at IS NULL', hashToken(token));
    if (!who) {
      ws.close(4003, 'not allowed');
      return null;
    }
    const room = this.rooms.get(who.session_id) ?? { people: new Map(), away: new Map(), told: new Map() };
    this.rooms.set(who.session_id, room);
    const old = room.people.get(who.id);
    // One place is kept for the host, so that a leaked link cannot shut them out of their own studio.
    const guests = [...room.people.values()].filter((c) => c.who.role === 'guest').length;
    if (!old && who.role === 'guest' && guests >= this.config.maxParticipants - 1) {
      ws.close(4008, 'full');
      return null;
    }
    const conn: Conn = { ws, who, status: { ...BLANK }, heardAt: Date.now() };
    room.people.set(who.id, conn);
    room.away.delete(who.id);
    old?.ws.close(4009, 'opened elsewhere');
    const session = this.db.get<SessionRow>('SELECT * FROM sessions WHERE id = ?', who.session_id)!;
    const take = this.currentTake(who.session_id);
    send(ws, {
      t: 'welcome', id: who.id, role: who.role, title: session.title, take: take ? { id: take.id, startsAt: take.started_at } : null,
      ice: this.hooks.ice(who.id),
      peers: [...room.people.values()].filter((c) => c !== conn).map(describe),
    });
    this.broadcast(who.session_id, { t: 'peer', peer: describe(conn), joined: true }, conn);
    if (who.role === 'host') send(ws, { t: 'risks', risks: [...room.told.values()] });
    return conn;
  }

  private leave(conn: Conn, code: number) {
    const { who } = conn;
    const room = this.rooms.get(who.session_id);
    if (room?.people.get(who.id) !== conn) return;
    room.people.delete(who.id);
    // 1001 is a closed tab and 1006 a broken line. Anything else was meant.
    if ((code === 1001 || code === 1006) && this.currentTake(who.session_id)) {
      room.away.set(who.id, { name: who.name, code: code === 1001 ? 'closed' : 'lost', since: Date.now() });
    }
    if (room.people.size === 0) this.rooms.delete(who.session_id);
    this.broadcast(who.session_id, { t: 'left', id: who.id });
    this.watch(who.session_id);
  }

  private async handle(conn: Conn, msg: Record<string, unknown>) {
    const { who } = conn;
    const isHost = who.role === 'host';
    switch (msg.t) {
      case 'ping':
        return send(conn.ws, { t: 'pong', c: typeof msg.c === 'number' ? msg.c : 0, s: Date.now() });
      case 'signal': {
        const target = this.rooms.get(who.session_id)?.people.get(String(msg.to));
        if (target && target !== conn) send(target.ws, { t: 'signal', from: who.id, data: msg.data });
        return;
      }
      case 'status': {
        const s = msg.status as Record<string, unknown> | undefined;
        if (!s || typeof s !== 'object') return;
        for (const key of Object.keys(BLANK) as (keyof Status)[]) {
          if (typeof s[key] === typeof BLANK[key]) (conn.status as unknown as Record<string, unknown>)[key] = s[key];
        }
        if (!isRisk(conn.status.risk)) conn.status.risk = '';
        this.broadcast(who.session_id, { t: 'peer', peer: describe(conn) }, conn);
        return this.watch(who.session_id);
      }
      case 'start': {
        const problem = isHost && await this.startTake(who.session_id);
        if (problem) send(conn.ws, { t: 'error', message: problem });
        return;
      }
      case 'stop':
        if (isHost) this.stopTake(who.session_id);
        return;
      case 'mark': {
        if (isHost) this.mark(who.session_id, String(msg.label ?? ''));
        return;
      }
      case 'remove': {
        if (!isHost || msg.id === who.id) return;
        const changed = this.db.run(
          "UPDATE participants SET removed_at = ? WHERE id = ? AND session_id = ? AND role = 'guest'", Date.now(), String(msg.id), who.session_id);
        if (changed) this.rooms.get(who.session_id)?.people.get(String(msg.id))?.ws.close(4003, 'removed');
        return;
      }
    }
  }

  /** What is putting the recording under way at risk. Nothing is, when nothing is being recorded. */
  risks(sessionId: string): Risk[] {
    const room = this.rooms.get(sessionId);
    if (!room || !this.currentTake(sessionId)) return [];
    return [
      ...[...room.people.values()].flatMap((c) => (isRisk(c.status.risk) ? [{ id: c.who.id, name: c.who.name, code: c.status.risk }] : [])),
      ...[...room.away].flatMap(([id, a]) => (a.code === 'lost' && a.since > Date.now() - BLIP_MS ? [] : [{ id, name: a.name, code: a.code }])),
    ];
  }

  /** Tells the host when a risk appears or passes, and marks both moments so that they are easy to find when editing. */
  private watch(sessionId: string) {
    const room = this.rooms.get(sessionId);
    if (!room) return;
    const now = new Map(this.risks(sessionId).map((r) => [r.id, r]));
    const appeared = [...now.values()].filter((r) => room.told.get(r.id)?.code !== r.code);
    const passed = [...room.told.values()].filter((r) => !now.has(r.id));
    if (!appeared.length && !passed.length) return;
    room.told = now;
    for (const c of room.people.values()) if (c.who.role === 'host') send(c.ws, { t: 'risks', risks: [...now.values()] });
    for (const r of appeared) this.mark(sessionId, `Problem: ${describeRisk(r).what}`);
    for (const r of passed) this.mark(sessionId, `${r.name} is being recorded again`);
  }

  private broadcast(sessionId: string, msg: unknown, except?: Conn) {
    for (const c of this.rooms.get(sessionId)?.people.values() ?? []) if (c !== except) send(c.ws, msg);
  }

  private sweep() {
    for (const [id, room] of this.rooms) {
      for (const c of room.people.values()) if (c.heardAt < Date.now() - SILENCE_MS) c.ws.terminate();
      this.watch(id);
    }
  }
}

const describe = (c: Conn) => ({ id: c.who.id, name: c.who.name, role: c.who.role, ...c.status });
function send(ws: WebSocket, msg: unknown) {
  if (ws.bufferedAmount > BACKLOG) return ws.terminate();
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
