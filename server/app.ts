import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import {
  RateLimit, addressKey, checkPassword, hashPassword, hashToken, newId, newToken, safeEqual, signPack, verifyPack,
} from './auth.ts';
import type { Config } from './config.ts';
import { Edits } from './edits.ts';
import { addHost, addHosts } from './hosts.ts';
import { Ice } from './ice.ts';
import { addMcp } from './mcp.ts';
import { addOAuth } from './oauth.ts';
import { Db, type HostRow, type MarkerRow, type ParticipantRow, type SessionRow, type TakeRow, type TrackRow } from './db.ts';
import { PackBuilder, type Probe } from './pack.ts';
import { Storage, sha256 } from './storage.ts';
import { Studio } from './studio.ts';
import type { ClockMark } from './types.ts';

const VERSION = '0.3.0';
const LOGIN_DAYS = 30;
const PACK_LINK_DAYS = 7;
const MAX_CHUNK = 64 * 1024 * 1024;
/** Pieces one person may be sending at once. Each is held in memory until it is on disk. A browser sends four at most. */
const MAX_SENDING = 12;
/** A piece holds two seconds, so even a very slow line has long finished sending one by then. */
const SLOWEST_REQUEST_MS = 15 * 60_000;
/** How long someone who was removed may still hand over a recording that the studio has not heard of. */
const LATE_TRACK_MS = 86_400_000;
const COOKIE = 'studio_login';
const DAY = 86_400_000;

class HttpError extends Error {
  readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}
const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};

const str = (max: number, min = 1) => ({ type: 'string', minLength: min, maxLength: max });
const body = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
  ({ body: { type: 'object', additionalProperties: false, properties, required } });
const TRACK_ID = '^[a-zA-Z0-9]{8,40}$';

/** Believe only the proxy that is talking to us. Anything further back in X-Forwarded-For was typed by whoever sent the request. */
const nearestProxyOnly = (_address: string, hop: number) => hop === 0;

export async function buildApp(config: Config, opts: { webDir?: string; log?: (msg: string) => void } = {}) {
  const log = opts.log ?? ((m: string) => console.error(m));
  const db = new Db(config.dataDir);
  // Moving the recordings means moving the folder with its mark, so only a studio with nothing recorded may start a fresh one.
  const storage = new Storage(config.recordingsDir, db.secret('recordings_mark', newId));
  const atHand = await storage.open(!db.get('SELECT 1 FROM tracks LIMIT 1'));
  if (!atHand) log(`The recordings are not in ${config.recordingsDir}. Connect the disk or network share that holds them. Nothing can be recorded or uploaded until then.`);
  const packSecret = db.secret('pack_secret', newToken);
  const setupToken = config.setupToken || newToken();
  // Request logging stays off: guest and pack links carry their token in the path.
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024, trustProxy: config.trustProxy ? nearestProxyOnly : false, forceCloseConnections: true, requestTimeout: SLOWEST_REQUEST_MS });
  await app.register(cookie);

  const NOT_AT_HAND = 'The place where recordings are kept is not connected. Check the disk or network share, then try again.';
  const canRecord = async () => !(await storage.check()) ? NOT_AT_HAND
    : (await storage.freeBytes()) < config.minFreeBytes ? 'The server is nearly out of disk space. Delete old recordings before you record.' : null;
  const packs = new PackBuilder(db, storage, config.speech, (id) => studio.changed(id), log);
  const ice = new Ice(config, log);
  const studio = new Studio(app.server, db, config, { onStop: (id) => packs.schedule(id), canRecord, ice: (id) => ice.for(id) });

  const edits = new Edits(db, storage, config.minFreeBytes, (id) => studio.changed(id), log);

  const wsUrl = config.publicUrl.replace(/^http/, 'ws');
  const csp = [
    "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'", "img-src 'self' data:", "media-src 'self' blob:",
    `connect-src 'self' ${wsUrl}`, "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join('; ');
  app.addHook('onSend', async (req, reply) => {
    reply.header('content-security-policy', csp);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('permissions-policy', 'camera=(self), microphone=(self), display-capture=(self), screen-wake-lock=(self)');
    if (config.publicUrl.startsWith('https:')) reply.header('strict-transport-security', 'max-age=31536000');
    if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
  });
  app.setErrorHandler((err: Error & { statusCode?: number; validation?: unknown }, _req, reply) => {
    const status = err.statusCode ?? 500;
    if (status >= 500) log(err.stack ?? String(err));
    const message = err instanceof HttpError ? err.message
      : err.validation ? 'Some of the details are missing or not valid.'
      : status >= 500 ? 'Something went wrong on the server.' : err.message;
    return reply.code(status).send({ error: message });
  });

  // ---- Who is asking ----

  const loginLimit = new RateLimit(10, 15 * 60_000);
  const joinLimit = new RateLimit(60, 15 * 60_000);

  const hostOf = (req: FastifyRequest) => {
    const token = req.cookies[COOKIE];
    return token ? db.get<HostRow>(
      'SELECT h.* FROM hosts h JOIN logins l ON l.host_id = h.id WHERE l.token_hash = ? AND l.expires_at > ?', hashToken(token), Date.now()) : undefined;
  };
  const requireHost = (req: FastifyRequest): HostRow => {
    // The cookie is SameSite=Strict; checking Origin as well stops a sibling subdomain from acting for the host.
    if (req.method !== 'GET' && !config.origins.includes(req.headers.origin ?? '')) fail(403, 'This request did not come from the studio.');
    return hostOf(req) ?? fail(401, 'Sign in first.');
  };
  const requireOwner = (req: FastifyRequest): HostRow => {
    const host = requireHost(req);
    return host.owner ? host : fail(403, 'Only the owner of this studio can do that.');
  };
  const ownSession = (req: FastifyRequest, id: string) =>
    db.get<SessionRow>('SELECT * FROM sessions WHERE id = ? AND host_id = ?', id, requireHost(req).id) ?? fail(404, 'That session does not exist.');
  const ownTake = (req: FastifyRequest, id: string) =>
    db.get<TakeRow>('SELECT t.* FROM takes t JOIN sessions s ON s.id = t.session_id WHERE t.id = ? AND s.host_id = ?', id, requireHost(req).id)
      ?? fail(404, 'That recording does not exist.');
  const requireParticipant = (req: FastifyRequest): ParticipantRow => {
    const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    const who = token ? db.get<ParticipantRow>('SELECT * FROM participants WHERE token_hash = ?', hashToken(token)) : undefined;
    return who ?? fail(401, 'This recording session has ended or been deleted.');
  };
  const ownTrack = (who: ParticipantRow, id: string) =>
    db.get<TrackRow>('SELECT * FROM tracks WHERE id = ? AND participant_id = ?', id, who.id) ?? fail(404, 'That track does not exist.');

  const requireOurPage = (req: FastifyRequest) => {
    if (!config.origins.includes(req.headers.origin ?? '')) fail(403, `This request did not come from the studio. Open it at ${config.publicUrl}`);
  };

  const signIn = (req: FastifyRequest, reply: FastifyReply, hostId: string) => {
    const token = newToken();
    db.run('DELETE FROM logins WHERE expires_at < ?', Date.now());
    db.run('INSERT INTO logins (token_hash, host_id, expires_at) VALUES (?, ?, ?)', hashToken(token), hostId, Date.now() + LOGIN_DAYS * DAY);
    reply.setCookie(COOKIE, token, {
      path: '/', httpOnly: true, sameSite: 'strict', secure: Boolean(req.headers.origin?.startsWith('https:')), maxAge: LOGIN_DAYS * 86_400,
    });
  };
  const needsSetup = () => !db.get('SELECT 1 FROM hosts LIMIT 1');

  // ---- Hosts ----

  app.get('/healthz', async () => ({ ok: true }));
  app.get('/api/status', async (req) => {
    const host = hostOf(req);
    return { version: VERSION, needsSetup: needsSetup(), host: host ? { name: host.name, email: host.email, owner: Boolean(host.owner) } : null };
  });

  app.post<{ Body: { token: string; name: string; email: string; password: string } }>('/api/setup',
    { schema: body({ token: str(200), name: str(80), email: str(200, 3), password: str(200, 12) }) }, async (req, reply) => {
      requireOurPage(req);
      if (!loginLimit.allow(`setup:${addressKey(req.ip)}`)) fail(429, 'Too many attempts. Wait 15 minutes and try again.');
      if (!needsSetup()) fail(409, 'This studio is already set up. Sign in instead.');
      if (!safeEqual(req.body.token, setupToken)) fail(403, 'That setup code is not right. Use the latest one in the server’s log.');
      const hash = await hashPassword(req.body.password);
      const id = db.tx(() => {
        if (!needsSetup()) fail(409, 'This studio is already set up. Sign in instead.');
        return addHost(db, req.body.name, req.body.email, hash);
      });
      signIn(req, reply, id);
      return { ok: true };
    });

  const decoy = await hashPassword(newToken());
  app.post<{ Body: { email: string; password: string } }>('/api/login', { schema: body({ email: str(200), password: str(200) }) }, async (req, reply) => {
    requireOurPage(req);
    if (!loginLimit.allow(`login:${addressKey(req.ip)}`)) fail(429, 'Too many attempts. Wait 15 minutes and try again.');
    const host = db.get<HostRow>('SELECT * FROM hosts WHERE email = ?', req.body.email.trim());
    // Do the same work for an unknown address, so timing does not reveal who has an account.
    const ok = await checkPassword(req.body.password, host?.password_hash ?? decoy);
    if (!host || !ok) return fail(401, 'That email and password do not match.');
    signIn(req, reply, host.id);
    return { ok: true };
  });
  app.post('/api/logout', async (req, reply) => {
    requireHost(req);
    db.run('DELETE FROM logins WHERE token_hash = ?', hashToken(req.cookies[COOKIE]!));
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  // ---- Sessions ----

  const guestUrl = (s: SessionRow) => `${config.publicUrl}/join/${s.guest_token}`;

  app.get('/api/sessions', async (req) => {
    const host = requireHost(req);
    return {
      freeBytes: (await storage.check()) ? await storage.freeBytes() : null,
      sessions: db.all(
        `SELECT s.id, s.title, s.created_at AS createdAt, (SELECT COUNT(*) FROM takes WHERE session_id = s.id) AS takes,
           (SELECT GROUP_CONCAT(DISTINCT p.name) FROM participants p JOIN tracks t ON t.participant_id = p.id WHERE p.session_id = s.id AND p.role = 'guest') AS guests
         FROM sessions s WHERE s.host_id = ? ORDER BY s.created_at DESC`, host.id),
    };
  });
  app.post<{ Body: { title: string } }>('/api/sessions', { schema: body({ title: str(120) }) }, async (req) => {
    const host = requireHost(req);
    return { id: createSession(host.id, req.body.title) };
  });
  function createSession(hostId: string, title: string) {
    const id = newId();
    // Someone who has written their own consent wording will want it next time too.
    const last = db.get<SessionRow>('SELECT * FROM sessions WHERE host_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1', hostId);
    db.run('INSERT INTO sessions (id, host_id, title, guest_token, created_at, consent) VALUES (?, ?, ?, ?, ?, ?)',
      id, hostId, title.trim() || 'Untitled', newToken(), Date.now(), last?.consent ?? null);
    return id;
  }
  app.get<{ Params: { id: string } }>('/api/sessions/:id', async (req) => {
    const s = ownSession(req, req.params.id);
    const takes = db.all<TakeRow>('SELECT * FROM takes WHERE session_id = ? ORDER BY number DESC', s.id);
    return {
      id: s.id, title: s.title, createdAt: s.created_at, guestUrl: guestUrl(s), consent: consentTo(s, requireHost(req).name),
      agreed: db.all('SELECT name, consent_at AS at, consent AS wording FROM participants WHERE session_id = ? AND consent IS NOT NULL ORDER BY created_at', s.id),
      takes: await Promise.all(takes.map(async (t) => ({
        id: t.id, number: t.number, startedAt: t.started_at, stoppedAt: t.stopped_at, downloadedAt: t.downloaded_at, packStatus: t.pack_status, packError: t.pack_error,
        transcriptStatus: t.transcript_status, transcriptError: t.transcript_error,
        renderStatus: t.render_status, renderError: t.render_error, renderProgress: edits.progressOf(t.id), episodes: await edits.episodes(t),
        files: t.pack_status === 'ready' ? await packFiles(storage.packDir(s.id, t.id)) : [],
        markers: db.all<MarkerRow>('SELECT * FROM markers WHERE take_id = ? ORDER BY at', t.id).map((m) => ({ at: m.at - t.started_at, label: m.label })),
        tracks: db.all<TrackRow & { person: string }>(
          'SELECT t.*, p.name AS person FROM tracks t JOIN participants p ON p.id = t.participant_id WHERE take_id = ? ORDER BY p.role DESC, p.name, t.kind', t.id,
        ).map((r) => {
          const got = db.get<{ n: number; b: number | null }>('SELECT COUNT(*) AS n, SUM(bytes) AS b FROM chunks WHERE track_id = ?', r.id)!;
          // Once assembled, report what the file really holds: a struggling computer records fewer frames than its camera promised.
          const real = r.probe ? (JSON.parse(r.probe) as Probe).video : undefined;
          return {
            id: r.id, person: r.person, kind: r.kind, status: r.status, error: r.error,
            width: real?.width ?? r.width, height: real?.height ?? r.height, fps: real?.fps ?? r.fps,
            chunks: got.n, totalChunks: r.total_chunks, bytes: got.b ?? 0,
          };
        }),
      }))),
    };
  });
  app.patch<{ Params: { id: string }; Body: { title?: string; consent?: string } }>('/api/sessions/:id', { schema: body({ title: str(120), consent: str(2000, 0) }, []) }, async (req) => {
    const s = ownSession(req, req.params.id);
    db.run('UPDATE sessions SET title = ?, consent = ? WHERE id = ?', req.body.title?.trim() || s.title,
      req.body.consent === undefined ? s.consent : req.body.consent.trim() || null, s.id);
    return { ok: true };
  });
  app.delete<{ Params: { id: string } }>('/api/sessions/:id', async (req) => {
    await deleteSession(ownSession(req, req.params.id).id);
    return { ok: true };
  });
  async function deleteSession(id: string) {
    if (!(await storage.check())) fail(503, NOT_AT_HAND);
    studio.kickSession(id);
    // Files first. If they cannot be deleted, the session stays in the list, so that nobody believes they are gone.
    await storage.remove(storage.sessionDir(id));
    db.run('DELETE FROM sessions WHERE id = ?', id);
    // A piece that was arriving meanwhile may have made the folder again.
    await storage.remove(storage.sessionDir(id));
  }
  /** Frees the space of one recording and keeps the rest of its session. */
  app.delete<{ Params: { id: string } }>('/api/takes/:id', async (req) => {
    const take = ownTake(req, req.params.id);
    if (!take.stopped_at) fail(409, 'Stop the recording first.');
    if (take.pack_status === 'building' || take.transcript_status === 'working' || take.render_status === 'working') fail(409, 'The studio is still working on this recording. Try again when it has finished.');
    if (!(await storage.check())) fail(503, NOT_AT_HAND);
    const dir = storage.takeDir(take.session_id, take.id);
    await storage.remove(dir);
    db.run('DELETE FROM takes WHERE id = ?', take.id);
    await storage.remove(dir);
    studio.changed(take.session_id);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/sessions/:id/guest-link', async (req) => {
    const s = ownSession(req, req.params.id);
    db.run('UPDATE sessions SET guest_token = ? WHERE id = ?', newToken(), s.id);
    return { guestUrl: guestUrl(db.get<SessionRow>('SELECT * FROM sessions WHERE id = ?', s.id)!) };
  });

  // ---- Entering the studio ----

  /** What a guest agrees to, unless the host has written their own. */
  const consentTo = (s: SessionRow, hostName: string) => s.consent ?? `I agree that ${hostName} may record my video, my voice and any screen I share.`;
  const enter = (sessionId: string, role: 'host' | 'guest', name: string, consent: string | null) => {
    const token = newToken();
    db.run('INSERT INTO participants (id, session_id, role, name, token_hash, consent_at, created_at, consent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      newId(), sessionId, role, name, hashToken(token), consent && Date.now(), Date.now(), consent);
    return { token };
  };
  app.post<{ Params: { id: string } }>('/api/sessions/:id/enter', async (req) => {
    const s = ownSession(req, req.params.id);
    return enter(s.id, 'host', requireHost(req).name, null);
  });
  const invited = (req: FastifyRequest, token: string) => {
    if (!joinLimit.allow(addressKey(req.ip))) fail(429, 'Too many attempts. Wait 15 minutes and try again.');
    return db.get<SessionRow & { host_name: string }>(
      'SELECT s.*, h.name AS host_name FROM sessions s JOIN hosts h ON h.id = s.host_id WHERE s.guest_token = ?', token)
      ?? fail(404, 'This invitation link no longer works. Ask your host for a new one.');
  };
  app.get<{ Params: { token: string } }>('/api/join/:token', async (req) => {
    const s = invited(req, req.params.token);
    return { sessionId: s.id, title: s.title, hostName: s.host_name, consent: consentTo(s, s.host_name) };
  });
  app.post<{ Params: { token: string }; Body: { name: string; consent: boolean; wording: string } }>('/api/join/:token',
    { schema: body({ name: str(60), consent: { type: 'boolean' }, wording: str(2200) }) }, async (req) => {
      const s = invited(req, req.params.token);
      if (!req.body.consent) fail(400, 'You need to agree to be recorded before you can join.');
      const name = req.body.name.trim();
      if (!name) fail(400, 'Enter your name.');
      if (req.body.wording !== consentTo(s, s.host_name)) fail(409, 'What you are asked to agree to has just changed. Open the invitation again to read it.');
      return enter(s.id, 'guest', name, req.body.wording);
    });
  app.get('/api/studio/me', async (req) => {
    const who = requireParticipant(req);
    if (who.removed_at) fail(403, 'The host has removed you from this session.');
    return { id: who.id, name: who.name, role: who.role };
  });

  // ---- Uploads. A removed guest may still finish uploading what was recorded before they left. ----

  interface NewTrack {
    takeId: string; kind: 'camera' | 'mic' | 'screen'; mime: string; startedAt: number;
    width?: number; height?: number; fps?: number; sampleRate?: number; processedAudio?: boolean;
  }
  app.put<{ Params: { id: string }; Body: NewTrack }>('/api/studio/tracks/:id', {
    schema: {
      params: { type: 'object', properties: { id: { type: 'string', pattern: TRACK_ID } } },
      ...body({
        takeId: str(40), kind: { enum: ['camera', 'mic', 'screen'] }, mime: str(120), startedAt: { type: 'number' },
        width: { type: 'integer', minimum: 0, maximum: 16384 }, height: { type: 'integer', minimum: 0, maximum: 16384 },
        fps: { type: 'number', minimum: 0, maximum: 1000 }, sampleRate: { type: 'integer', minimum: 8000, maximum: 384000 },
        processedAudio: { type: 'boolean' },
      }, ['takeId', 'kind', 'mime', 'startedAt']),
    },
  }, async (req) => {
    const who = requireParticipant(req);
    const { id } = req.params;
    const b = req.body;
    const existing = db.get<TrackRow>('SELECT * FROM tracks WHERE id = ?', id);
    if (existing) return existing.participant_id === who.id ? { ok: true } : fail(409, 'That track belongs to someone else.');
    const take = db.get<TakeRow>('SELECT * FROM takes WHERE id = ? AND session_id = ?', b.takeId, who.session_id);
    if (!take) return fail(404, 'That recording does not exist.');
    // The start time comes from the guest's browser. Outside the take it would put sound hours from where it belongs.
    if (b.startedAt < take.started_at - 60_000 || b.startedAt > (take.stopped_at ?? Date.now()) + 60_000) fail(400, 'The start time is outside the recording.');
    if (who.removed_at && who.removed_at < Date.now() - LATE_TRACK_MS) fail(403, 'The host has removed you from this session.');
    const count = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM tracks WHERE take_id = ? AND participant_id = ?', take.id, who.id)!.n;
    if (count >= 200) fail(429, 'Too many tracks in this recording.');
    db.tx(() => {
      db.run(
        `INSERT INTO tracks (id, take_id, participant_id, kind, mime, width, height, fps, sample_rate, processed_audio, started_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, take.id, who.id, b.kind, b.mime, b.width ?? null, b.height ?? null, b.fps ?? null, b.sampleRate ?? null,
        b.processedAudio === undefined ? null : Number(b.processedAudio), b.startedAt, Date.now());
      db.run("UPDATE takes SET pack_status = 'waiting' WHERE id = ?", take.id);
    });
    studio.changed(who.session_id);
    return { ok: true };
  });

  const usedBytes = (trackId: string) => db.get<{ b: number | null }>('SELECT SUM(bytes) AS b FROM chunks WHERE track_id = ?', trackId)!.b ?? 0;

  const sending = new Map<string, number>();
  // A scope of its own: only here does the studio accept large pieces, and only once it knows who is sending.
  await app.register(async (uploads) => {
    uploads.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_CHUNK }, (_req, b, done) => done(null, b));
    uploads.put<{ Params: { id: string; seq: string }; Body: Buffer }>('/api/studio/tracks/:id/chunks/:seq', {
      onRequest: async (req, reply) => {
        const who = requireParticipant(req);
        ownTrack(who, req.params.id);
        const now = sending.get(who.id) ?? 0;
        if (now >= MAX_SENDING) fail(503, 'Too many pieces at once. Send this one again.');
        sending.set(who.id, now + 1);
        reply.raw.once('close', () => {
          const left = sending.get(who.id)! - 1;
          if (left) sending.set(who.id, left);
          else sending.delete(who.id);
        });
      },
    }, async (req) => {
      const who = requireParticipant(req);
      const track = ownTrack(who, req.params.id);
      const seq = Number(req.params.seq);
      if (!Number.isInteger(seq) || seq < 0 || seq > 1_000_000 || !Buffer.isBuffer(req.body) || !req.body.length) return fail(400, 'That is not a valid piece of a recording.');
      const digest = sha256(req.body);
      if (req.headers['x-sha256'] !== digest) fail(422, 'The piece arrived damaged. Send it again.');
      const have = db.get<{ sha256: string }>('SELECT sha256 FROM chunks WHERE track_id = ? AND seq = ?', track.id, seq);
      if (have) return have.sha256 === digest ? { ok: true } : fail(409, 'A different piece is already stored there.');
      if (track.status !== 'receiving' && !track.cut_short) fail(409, 'This track is already complete.');
      if (usedBytes(track.id) + req.body.length > config.maxTrackBytes) fail(413, 'This track is larger than the server allows.');
      // Recording stops being possible well before the disk is full; uploads may use the last of the margin.
      // Not a final answer, so the browser keeps its copy and tries again.
      if (!(await storage.check())) fail(503, NOT_AT_HAND);
      if ((await storage.freeBytes()) < Math.min(config.minFreeBytes, 1e9) + req.body.length) fail(507, 'The server is out of disk space.');
      const take = db.get<TakeRow>('SELECT * FROM takes WHERE id = ?', track.take_id)!;
      await storage.writePart(storage.partsDir(take.session_id, take.id, track.id), seq, req.body);
      db.run('INSERT OR IGNORE INTO chunks (track_id, seq, bytes, sha256) SELECT ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM tracks WHERE id = ?)',
        track.id, seq, req.body.length, digest, track.id);
      return { ok: true };
    });
  });

  const missing = (trackId: string, total: number) => {
    const have = new Set(db.all<{ seq: number }>('SELECT seq FROM chunks WHERE track_id = ?', trackId).map((r) => r.seq));
    const out: number[] = [];
    for (let i = 0; i < total && out.length < 1000; i++) if (!have.has(i)) out.push(i);
    return out;
  };

  app.post<{ Params: { id: string }; Body: { totalChunks: number; marks: ClockMark[] } }>('/api/studio/tracks/:id/finish', {
    bodyLimit: 4 * 1024 * 1024,
    onRequest: async (req) => void ownTrack(requireParticipant(req), req.params.id),
    schema: body({
      totalChunks: { type: 'integer', minimum: 0, maximum: 1_000_000 },
      marks: { type: 'array', maxItems: 50_000, items: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number' } } },
    }),
  }, async (req) => {
    const who = requireParticipant(req);
    const track = ownTrack(who, req.params.id);
    // The browser deletes its copy when it hears "complete". That is not true of a track the host cut short.
    const shorter = track.cut_short && req.body.totalChunks < (track.total_chunks ?? 0);
    if (shorter || (track.status !== 'receiving' && !track.cut_short)) return { complete: true, missing: [] };
    const gaps = missing(track.id, req.body.totalChunks);
    if (gaps.length) return { complete: false, missing: gaps };
    finishTrack(track, req.body.totalChunks, req.body.marks);
    studio.changed(who.session_id);
    return { complete: true, missing: [] };
  });

  function finishTrack(track: TrackRow, total: number, marks: ClockMark[] | null, cutShort = false) {
    db.run('UPDATE tracks SET status = ?, error = ?, total_chunks = ?, marks = COALESCE(?, marks), cut_short = ? WHERE id = ?',
      total ? 'uploaded' : 'failed', total ? null : 'Nothing was recorded.', total, marks ? JSON.stringify(marks) : null, Number(cutShort), track.id);
    db.run("UPDATE takes SET pack_status = 'waiting' WHERE id = ?", track.take_id);
    packs.schedule(track.take_id);
  }

  // ---- Recordings ----

  app.post<{ Params: { id: string } }>('/api/takes/:id/stop', async (req) => {
    const take = ownTake(req, req.params.id);
    if (!take.stopped_at) studio.stopTake(take.session_id);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/takes/:id/transcribe', async (req) => {
    const take = ownTake(req, req.params.id);
    if (take.pack_status !== 'ready') fail(409, 'The recording is not ready yet.');
    if (take.transcript_status === 'working') return { ok: true };
    if (!packs.listen(take.id)) fail(409, 'No way to transcribe has been chosen for this studio.');
    return { ok: true };
  });
  /** For a guest who never came back: build from whatever arrived in one unbroken run from the start. */
  app.post<{ Params: { id: string } }>('/api/takes/:id/finish-without-missing', async (req) => {
    const take = ownTake(req, req.params.id);
    if (!take.stopped_at) fail(409, 'Stop the recording first.');
    for (const t of db.all<TrackRow>("SELECT * FROM tracks WHERE take_id = ? AND status IN ('receiving', 'failed')", take.id)) {
      const count = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM chunks WHERE track_id = ?', t.id)!.n;
      finishTrack(t, missing(t.id, count)[0] ?? count, null, t.status === 'receiving' || Boolean(t.cut_short));
    }
    db.run("UPDATE takes SET pack_status = 'waiting' WHERE id = ?", take.id);
    packs.schedule(take.id);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/takes/:id/pack-link', async (req) => {
    const take = ownTake(req, req.params.id);
    if (take.pack_status !== 'ready') fail(409, 'The recording is not ready yet.');
    const expiresAt = Date.now() + PACK_LINK_DAYS * DAY;
    // A host at the server itself should not send the download out to the internet and back.
    return { url: `${req.headers.origin}/pack/${signPack(packSecret, take.id, expiresAt)}`, expiresAt };
  });

  async function packFiles(dir: string) {
    const names = (await readdir(dir, { recursive: true })).filter((n) => !n.includes('.partial.') && !n.endsWith('.tmp'));
    const out: { path: string; bytes: number }[] = [];
    for (const name of names.sort()) {
      const s = await stat(join(dir, name));
      if (s.isFile()) out.push({ path: name, bytes: s.size });
    }
    return out;
  }
  const sendPackFile = async (reply: FastifyReply, take: TakeRow, path: string) => {
    const dir = storage.packDir(take.session_id, take.id);
    // Only names that are in the pack can be asked for, which rules out climbing out of it.
    if (!(await packFiles(dir).catch(() => [])).some((f) => f.path === path)) return fail(404, 'That file does not exist.');
    reply.header('cache-control', 'private, no-store');
    return reply.sendFile(path, dir);
  };

  app.get<{ Params: { id: string; '*': string } }>('/api/takes/:id/files/*', async (req, reply) =>
    sendPackFile(reply, ownTake(req, req.params.id), req.params['*']));
  app.get<{ Params: { id: string } }>('/api/takes/:id/pack.tar', async (req, reply) => {
    const take = ownTake(req, req.params.id);
    if (take.pack_status !== 'ready') fail(409, 'The recording is not ready yet.');
    // Finished episodes and the edit go too, so that nothing is left behind when the host then deletes the recording.
    const extra = existsSync(edits.dir(take)) ? ['--exclude', '.work', 'edits'] : [];
    const child = spawn('tar', ['-cf', '-', '-C', storage.takeDir(take.session_id, take.id), 'pack', ...extra], { stdio: ['ignore', 'pipe', 'ignore'] });
    const whole = new Promise<boolean>((done) => {
      child.on('error', (e) => { log(`tar: ${String(e)}`); done(false); });
      child.on('exit', (code) => done(code === 0));
    });
    reply.raw.on('close', () => {
      const sent = reply.raw.writableFinished;
      child.kill();
      void whole.then((ok) => {
        if (ok && sent && req.method === 'GET') db.run('UPDATE takes SET downloaded_at = ? WHERE id = ?', Date.now(), take.id);
      }).catch(() => {});
    });
    reply.header('content-disposition', `attachment; filename="recording-take-${take.number}.tar"`);
    return reply.type('application/x-tar').send(child.stdout);
  });
  app.get<{ Params: { id: string; name: string } }>('/api/takes/:id/episodes/:name', async (req, reply) => {
    const take = ownTake(req, req.params.id);
    if (!(await edits.episodes(take)).some((e) => e.name === req.params.name)) return fail(404, 'That file does not exist.');
    reply.header('cache-control', 'private, no-store');
    return reply.sendFile(req.params.name, edits.dir(take));
  });
  const linkedTake = (token: string) => {
    const id = verifyPack(packSecret, token);
    const take = id ? db.get<TakeRow>('SELECT * FROM takes WHERE id = ?', id) : undefined;
    return take ?? fail(404, 'This link has expired or the recording was deleted.');
  };
  app.get<{ Params: { token: string } }>('/pack/:token', async (req, reply) => {
    const take = linkedTake(req.params.token);
    reply.header('cache-control', 'no-store');
    return { files: await packFiles(storage.packDir(take.session_id, take.id)) };
  });
  app.get<{ Params: { token: string; '*': string } }>('/pack/:token/*', async (req, reply) =>
    sendPackFile(reply, linkedTake(req.params.token), req.params['*']));

  // ---- AI tools ----

  /** Off until the owner turns it on in Settings, unless whoever installed the studio has decided for them. */
  const aiOn = () => config.aiTools ?? db.setting('ai_tools') === 'on';
  await app.register(async (ai) => {
    ai.addHook('onRequest', async () => aiOn() ? undefined : fail(404, 'Not found.'));
    const whoIs = addOAuth(ai, { db, config, requireHost, fail });
    addMcp(ai, { db, studio, storage, edits, version: VERSION, link: (path) => config.publicUrl + path, guestUrl, createSession, whoIs, origins: config.origins });
  });

  // ---- Settings ----

  const sizes = async (hostId: string) => Promise.all(db.all<TakeRow & { title: string }>(
    'SELECT t.*, s.title FROM takes t JOIN sessions s ON s.id = t.session_id WHERE s.host_id = ? ORDER BY t.started_at DESC', hostId,
  ).map(async (t) => ({ take: t, bytes: await storage.sizeOf(storage.takeDir(t.session_id, t.id)) })));

  app.get('/api/settings', async (req) => {
    const host = requireHost(req);
    const there = await storage.check();
    const mine = there ? await sizes(host.id) : [];
    const { speech } = config;
    return {
      runsAs: config.runsAs, owner: db.get<HostRow>('SELECT * FROM hosts WHERE owner = 1')?.name ?? '',
      address: config.publicUrl,
      // The machine's name is enough. An address can hold a password.
      transcripts: !speech ? { by: 'nobody' } : speech.server ? { by: 'server', where: new URL(speech.server).host } : { by: 'here' },
      aiTools: { on: aiOn(), decided: config.aiTools !== null },
      recordings: {
        where: host.owner ? config.recordingsName || (config.runsAs === 'docker' ? '' : config.recordingsDir) : null,
        freeBytes: there ? await storage.freeBytes() : null, keepFreeBytes: config.minFreeBytes,
        list: mine.map(({ take: t, bytes }) => ({
          id: t.id, sessionId: t.session_id, title: t.title, number: t.number, startedAt: t.started_at, bytes, downloadedAt: t.downloaded_at,
          state: !t.stopped_at ? 'recording' : t.pack_status === 'ready' ? 'ready' : t.pack_status === 'building' ? 'preparing'
            : db.get("SELECT 1 FROM tracks WHERE take_id = ? AND status = 'receiving'", t.id) ? 'uploading' : t.pack_status === 'failed' ? 'failed' : db.get('SELECT 1 FROM tracks WHERE take_id = ?', t.id) ? 'preparing' : 'empty',
        })),
      },
    };
  });
  app.patch<{ Body: { aiTools: boolean } }>('/api/settings', { schema: body({ aiTools: { type: 'boolean' } }) }, async (req) => {
    requireOwner(req);
    if (config.aiTools !== null) fail(409, 'This is decided where the studio was installed.');
    db.set('ai_tools', req.body.aiTools ? 'on' : 'off');
    return { ok: true };
  });

  addHosts(app, {
    db, publicUrl: config.publicUrl, limit: loginLimit, linkLimit: joinLimit, requireHost, requireOwner, requireOurPage, signIn, fail, deleteSession,
    usedBy: async (hostId) => (await sizes(hostId)).reduce((n, t) => n + t.bytes, 0),
    isRecording: (id) => studio.isRecordingIn(id), kick: (id) => studio.kickSession(id),
  });

  // ---- The web app ----

  const webDir = opts.webDir ?? join(import.meta.dirname, '../web/dist');
  const built = existsSync(join(webDir, 'index.html'));
  await app.register(fastifyStatic, { root: built ? webDir : import.meta.dirname, serve: built, wildcard: true, index: false });
  app.get('/', async (_req, reply) => built ? reply.sendFile('index.html') : fail(503, 'The web app is not built. Run: npm run build'));
  app.setNotFoundHandler((req, reply) => {
    if (built && req.method === 'GET' && !/^\/(api|pack|assets|mcp|oauth|\.well-known)\//.test(req.url)) return reply.sendFile('index.html');
    return reply.code(404).send({ error: 'Not found.' });
  });

  app.addHook('onClose', async () => {
    studio.close();
    ice.close();
    await packs.idle();
    await edits.idle();
    db.close();
  });
  if (atHand) packs.resume();
  else {
    const returned = setInterval(() => void storage.check().then((ok) => {
      if (!ok) return;
      clearInterval(returned);
      log('The recordings are back.');
      packs.resume();
    }), 15_000);
    returned.unref();
    app.addHook('onClose', async () => clearInterval(returned));
  }
  const isBusy = () => studio.isBusy() || Boolean(db.get("SELECT 1 FROM takes WHERE pack_status = 'building' OR render_status = 'working'"));
  /** What the Mac app needs to know, to guide a first run and to ask before it stops the studio. */
  const progress = () => ({
    busy: isBusy(), occupied: studio.isOccupied(), account: !needsSetup(), recorded: Boolean(db.get("SELECT 1 FROM takes WHERE pack_status = 'ready'")),
  });
  return { app, db, packs, edits, isBusy, progress, setupToken: needsSetup() ? setupToken : null };
}
