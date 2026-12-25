import type { Server } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import { hashToken, newId } from './auth.ts';
import type { Config } from './config.ts';
import type { IceServer } from './ice.ts';
import type { Db, ParticipantRow, SessionRow, TakeRow } from './db.ts';

const COUNTDOWN_MS = 3500;

/** What each browser tells the others about itself. Shown to people, never trusted for access. */
interface Status {
  muted: boolean; headphones: boolean; ready: boolean; recording: boolean;
  width: number; height: number; fps: number; pendingBytes: number; pendingChunks: number;
}
const BLANK: Status = {
  muted: false, headphones: true, ready: false, recording: false, width: 0, height: 0, fps: 0, pendingBytes: 0, pendingChunks: 0,
};

interface Conn { ws: WebSocket; who: ParticipantRow; status: Status; alive: boolean }

export class Studio {
  private rooms = new Map<string, Map<string, Conn>>();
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
      if (new URL(req.url ?? '/', 'http://x').pathname !== '/ws' || !config.origins.includes(req.headers.origin ?? '')) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => this.accept(ws));
    });
    this.timer = setInterval(() => this.sweep(), 15_000);
    this.timer.unref();
  }

  currentTake(sessionId: string) {
    return this.db.get<TakeRow>('SELECT * FROM takes WHERE session_id = ? AND stopped_at IS NULL ORDER BY number DESC LIMIT 1', sessionId);
  }

  /** Someone would notice if the studio stopped now. */
  isBusy() {
    return [...this.rooms].some(([id, room]) => this.currentTake(id) || [...room.values()].some((c) => c.status.pendingBytes > 0));
  }

  close() {
    clearInterval(this.timer);
    for (const ws of this.wss.clients) ws.terminate();
    this.wss.close();
  }

  kickSession(sessionId: string) {
    for (const c of this.rooms.get(sessionId)?.values() ?? []) c.ws.close(4003, 'closed');
  }

  /** Tells the host's screen to fetch the session again. */
  changed(sessionId: string) {
    for (const c of this.rooms.get(sessionId)?.values() ?? []) if (c.who.role === 'host') send(c.ws, { t: 'changed' });
  }

  stopTake(sessionId: string) {
    const take = this.currentTake(sessionId);
    if (!take) return;
    // Stopping inside the countdown still leaves a valid, very short take.
    this.db.run('UPDATE takes SET stopped_at = ? WHERE id = ?', Math.max(Date.now(), take.started_at + 1), take.id);
    this.broadcast(sessionId, { t: 'take', take: null });
    this.changed(sessionId);
    this.hooks.onStop(take.id);
  }

  private accept(ws: WebSocket) {
    let conn: Conn | null = null;
    const giveUp = setTimeout(() => ws.close(4001, 'no hello'), 10_000);
    ws.on('error', () => ws.terminate());
    ws.on('close', () => {
      clearTimeout(giveUp);
      if (conn) this.leave(conn);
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
      conn.alive = true;
      this.handle(conn, msg).catch(() => send(ws, { t: 'error', message: 'Something went wrong on the server.' }));
    });
  }

  private join(ws: WebSocket, token: string): Conn | null {
    const who = this.db.get<ParticipantRow>('SELECT * FROM participants WHERE token_hash = ? AND removed_at IS NULL', hashToken(token));
    if (!who) {
      ws.close(4003, 'not allowed');
      return null;
    }
    const room = this.rooms.get(who.session_id) ?? new Map<string, Conn>();
    this.rooms.set(who.session_id, room);
    const old = room.get(who.id);
    if (!old && room.size >= this.config.maxParticipants) {
      ws.close(4008, 'full');
      return null;
    }
    const conn: Conn = { ws, who, status: { ...BLANK }, alive: true };
    room.set(who.id, conn);
    old?.ws.close(4009, 'opened elsewhere');
    const session = this.db.get<SessionRow>('SELECT * FROM sessions WHERE id = ?', who.session_id)!;
    const take = this.currentTake(who.session_id);
    send(ws, {
      t: 'welcome', id: who.id, role: who.role, title: session.title, take: take ? { id: take.id, startsAt: take.started_at } : null,
      ice: this.hooks.ice(who.id),
      peers: [...room.values()].filter((c) => c !== conn).map(describe),
    });
    this.broadcast(who.session_id, { t: 'peer', peer: describe(conn), joined: true }, conn);
    return conn;
  }

  private leave(conn: Conn) {
    const room = this.rooms.get(conn.who.session_id);
    if (room?.get(conn.who.id) !== conn) return;
    room.delete(conn.who.id);
    if (room.size === 0) this.rooms.delete(conn.who.session_id);
    this.broadcast(conn.who.session_id, { t: 'left', id: conn.who.id });
  }

  private async handle(conn: Conn, msg: Record<string, unknown>) {
    const { who } = conn;
    const isHost = who.role === 'host';
    switch (msg.t) {
      case 'ping':
        return send(conn.ws, { t: 'pong', c: msg.c, s: Date.now() });
      case 'signal': {
        const target = this.rooms.get(who.session_id)?.get(String(msg.to));
        if (target) send(target.ws, { t: 'signal', from: who.id, data: msg.data });
        return;
      }
      case 'status': {
        const s = msg.status as Record<string, unknown> | undefined;
        if (!s || typeof s !== 'object') return;
        for (const key of Object.keys(BLANK) as (keyof Status)[]) {
          if (typeof s[key] === typeof BLANK[key]) (conn.status as unknown as Record<string, unknown>)[key] = s[key];
        }
        return this.broadcast(who.session_id, { t: 'peer', peer: describe(conn) }, conn);
      }
      case 'start': {
        if (!isHost || this.currentTake(who.session_id)) return;
        const problem = await this.hooks.canRecord();
        if (problem) return send(conn.ws, { t: 'error', message: problem });
        if (this.currentTake(who.session_id)) return;
        const id = newId();
        const startsAt = Date.now() + COUNTDOWN_MS;
        this.db.run(
          'INSERT INTO takes (id, session_id, number, started_at) VALUES (?, ?, (SELECT COALESCE(MAX(number), 0) + 1 FROM takes WHERE session_id = ?), ?)',
          id, who.session_id, who.session_id, startsAt);
        return this.broadcast(who.session_id, { t: 'take', take: { id, startsAt } });
      }
      case 'stop':
        if (isHost) this.stopTake(who.session_id);
        return;
      case 'mark': {
        const take = this.currentTake(who.session_id);
        if (!isHost || !take) return;
        const label = String(msg.label ?? '').trim().slice(0, 200) || 'Marker';
        const at = Math.max(Date.now(), take.started_at);
        this.db.run('INSERT INTO markers (id, take_id, at, label) VALUES (?, ?, ?, ?)', newId(), take.id, at, label);
        return send(conn.ws, { t: 'marked', at: at - take.started_at, label });
      }
      case 'remove': {
        if (!isHost || msg.id === who.id) return;
        const changed = this.db.run(
          "UPDATE participants SET removed_at = ? WHERE id = ? AND session_id = ? AND role = 'guest'", Date.now(), String(msg.id), who.session_id);
        if (changed) this.rooms.get(who.session_id)?.get(String(msg.id))?.ws.close(4003, 'removed');
        return;
      }
    }
  }

  private broadcast(sessionId: string, msg: unknown, except?: Conn) {
    for (const c of this.rooms.get(sessionId)?.values() ?? []) if (c !== except) send(c.ws, msg);
  }

  private sweep() {
    for (const room of this.rooms.values()) {
      for (const c of room.values()) {
        // Browsers ping every few seconds; silence for a full sweep means the line has gone.
        if (!c.alive) c.ws.terminate();
        c.alive = false;
      }
    }
  }
}

const describe = (c: Conn) => ({ id: c.who.id, name: c.who.name, role: c.who.role, ...c.status });
function send(ws: WebSocket, msg: unknown) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}
