// The people who may record in this studio. The first is the owner, who invites the others. Each sees only their own sessions.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { type RateLimit, addressKey, checkPassword, hashPassword, hashToken, newId, newToken } from './auth.ts';
import type { Db, HostRow, SessionRow } from './db.ts';

const DAY = 86_400_000;
const INVITE_DAYS = 7;
const RESET_DAYS = 1;

interface InviteRow { token_hash: string; id: string; host_id: string | null; note: string; expires_at: number }

/** Sets a new password. Someone else may have had the old one, so everything it opened is closed. */
export function setPassword(db: Db, hostId: string, hash: string) {
  db.tx(() => {
    db.run('UPDATE hosts SET password_hash = ? WHERE id = ?', hash, hostId);
    db.run('DELETE FROM logins WHERE host_id = ?', hostId);
    db.run('DELETE FROM ai_grants WHERE host_id = ?', hostId);
    db.run('DELETE FROM host_invites WHERE host_id = ?', hostId);
    db.run("UPDATE participants SET removed_at = ? WHERE role = 'host' AND removed_at IS NULL AND session_id IN (SELECT id FROM sessions WHERE host_id = ?)", Date.now(), hostId);
  });
}

/** The first account owns the studio. */
export function addHost(db: Db, name: string, email: string, hash: string) {
  const id = newId();
  db.run('INSERT INTO hosts (id, name, email, password_hash, created_at, owner) VALUES (?, ?, ?, ?, ?, NOT EXISTS (SELECT 1 FROM hosts WHERE owner = 1))',
    id, name.trim() || 'Host', email.trim(), hash, Date.now());
  return id;
}

export interface HostDeps {
  db: Db; publicUrl: string;
  /** For guessing a password, and for opening links, which nobody can guess but which cost some work. */
  limit: RateLimit; linkLimit: RateLimit;
  requireHost: (req: FastifyRequest) => HostRow;
  requireOwner: (req: FastifyRequest) => HostRow;
  requireOurPage: (req: FastifyRequest) => void;
  signIn: (req: FastifyRequest, reply: FastifyReply, hostId: string) => void;
  fail: (status: number, message: string) => never;
  usedBy: (hostId: string) => Promise<number>;
  isRecording: (sessionId: string) => boolean;
  deleteSession: (sessionId: string) => Promise<void>;
  /** Closes any studio they have open. */
  kick: (sessionId: string) => void;
}

const text = (max: number, min = 1) => ({ type: 'string', minLength: min, maxLength: max });
const body = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
  ({ schema: { body: { type: 'object', additionalProperties: false, properties, required } } });

export function addHosts(app: FastifyInstance, d: HostDeps) {
  const { db, fail } = d;
  const other = (req: FastifyRequest, id: string) => {
    const owner = d.requireOwner(req);
    if (owner.id === id) fail(400, 'You cannot do this to your own account here.');
    return db.get<HostRow>('SELECT * FROM hosts WHERE id = ?', id) ?? fail(404, 'That account does not exist.');
  };
  const invite = (hostId: string | null, note: string, days: number) => {
    const token = newToken();
    const expiresAt = Date.now() + days * DAY;
    db.run('DELETE FROM host_invites WHERE expires_at < ? OR host_id = ?', Date.now(), hostId);
    db.run('INSERT INTO host_invites (token_hash, id, host_id, note, expires_at) VALUES (?, ?, ?, ?, ?)', hashToken(token), newId(), hostId, note, expiresAt);
    // After the #, so that it stays in the browser and out of any log on the way.
    return { url: `${d.publicUrl}/account#${token}`, expiresAt };
  };
  const invited = (req: FastifyRequest, token: string) => {
    d.requireOurPage(req);
    if (!d.linkLimit.allow(`invite:${addressKey(req.ip)}`)) fail(429, 'Too many attempts. Wait 15 minutes and try again.');
    return db.get<InviteRow>('SELECT * FROM host_invites WHERE token_hash = ? AND expires_at > ?', hashToken(token), Date.now())
      ?? fail(404, 'This link has been used or has expired. Ask for a new one.');
  };

  app.get('/api/hosts', async (req) => {
    d.requireOwner(req);
    // Names and space, never titles: the owner looks after the studio, not other people's conversations.
    const hosts = db.all<HostRow>('SELECT * FROM hosts ORDER BY owner DESC, created_at');
    return {
      hosts: await Promise.all(hosts.map(async (h) => ({ id: h.id, name: h.name, email: h.email, owner: Boolean(h.owner), bytes: await d.usedBy(h.id) }))),
      invites: db.all('SELECT id, note, expires_at AS expiresAt FROM host_invites WHERE host_id IS NULL AND expires_at > ? ORDER BY expires_at', Date.now()),
    };
  });
  app.post<{ Body: { note: string } }>('/api/hosts/invites', body({ note: text(80) }), async (req) => {
    d.requireOwner(req);
    return invite(null, req.body.note.trim(), INVITE_DAYS);
  });
  app.delete<{ Params: { id: string } }>('/api/hosts/invites/:id', async (req) => {
    d.requireOwner(req);
    if (!db.run('DELETE FROM host_invites WHERE id = ?', req.params.id)) fail(404, 'That invitation has been used or has expired.');
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/hosts/:id/reset', async (req) => invite(other(req, req.params.id).id, '', RESET_DAYS));

  app.delete<{ Params: { id: string } }>('/api/hosts/:id', async (req) => {
    const host = other(req, req.params.id);
    const sessions = db.all<SessionRow>('SELECT * FROM sessions WHERE host_id = ?', host.id);
    if (sessions.some((s) => d.isRecording(s.id))) fail(409, `${host.name} is recording. Wait until they have finished.`);
    // They are locked out first, so that nothing new can start while the files go.
    db.run('DELETE FROM logins WHERE host_id = ?', host.id);
    db.run('DELETE FROM ai_grants WHERE host_id = ?', host.id);
    db.run('DELETE FROM host_invites WHERE host_id = ?', host.id);
    for (const s of sessions) await d.deleteSession(s.id);
    db.run('DELETE FROM hosts WHERE id = ?', host.id);
    return { ok: true };
  });

  // ---- The person who was sent a link ----

  app.post<{ Body: { token: string } }>('/api/account/look', body({ token: text(200) }), async (req) => {
    const i = invited(req, req.body.token);
    const owner = db.get<HostRow>('SELECT * FROM hosts WHERE owner = 1')!;
    return { owner: owner.name, reset: i.host_id ? db.get<HostRow>('SELECT * FROM hosts WHERE id = ?', i.host_id)!.email : null };
  });
  app.post<{ Body: { token: string; name?: string; email?: string; password: string } }>('/api/account',
    body({ token: text(200), name: text(80), email: text(200, 3), password: text(200, 12) }, ['token', 'password']), async (req, reply) => {
      const { token, name, email, password } = req.body;
      const i = invited(req, token);
      if (!i.host_id && (!name?.trim() || !email?.trim())) fail(400, 'Enter your name and email.');
      const hash = await hashPassword(password);
      let id = i.host_id;
      if (id) {
        if (!db.get('SELECT 1 FROM host_invites WHERE token_hash = ?', i.token_hash)) fail(404, 'This link has been used or has expired. Ask for a new one.');
        setPassword(db, id, hash);
        for (const s of db.all<SessionRow>('SELECT * FROM sessions WHERE host_id = ?', id)) if (!d.isRecording(s.id)) d.kick(s.id);
      } else {
        db.tx(() => {
          if (db.get('SELECT 1 FROM hosts WHERE email = ?', email!.trim())) fail(409, 'Someone here already uses that email. Sign in instead, or use another.');
          // Used up here, so that two people with the same link cannot both get in.
          if (!db.run('DELETE FROM host_invites WHERE token_hash = ?', i.token_hash)) fail(404, 'This link has been used or has expired. Ask for a new one.');
          id = addHost(db, name!, email!, hash);
        });
      }
      d.signIn(req, reply, id!);
      return { ok: true };
    });

  /** Changing your own signs you out everywhere else, and disconnects your AI tools. */
  app.post<{ Body: { current: string; password: string } }>('/api/account/password', body({ current: text(200), password: text(200, 12) }), async (req, reply) => {
    const host = d.requireHost(req);
    if (!d.limit.allow(`password:${host.id}`)) fail(429, 'Too many attempts. Wait 15 minutes and try again.');
    if (!(await checkPassword(req.body.current, host.password_hash))) fail(403, 'Your current password is not right.');
    setPassword(db, host.id, await hashPassword(req.body.password));
    d.signIn(req, reply, host.id);
    return { ok: true };
  });
}
