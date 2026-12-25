// Lets a host connect an AI tool without giving it a password. OAuth 2.1 as MCP describes it: the tool registers itself, the host
// approves it on a page in the studio, and the tool gets a key that lasts an hour and one that replaces it.
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { addressKey, RateLimit, hashToken, newId, newToken, safeEqual } from './auth.ts';
import type { Config } from './config.ts';
import type { Db, HostRow } from './db.ts';

const HOUR = 3_600_000;
const IDLE_DAYS = 90;
/** A tool that asks twice at once, or never got our answer, may use its last key again for this long. */
const GRACE = 60_000;
const MAX_TOOLS = 200;

interface ToolRow { id: string; name: string; redirect_uris: string; created_at: number }
interface GrantRow {
  id: string; tool_id: string; host_id: string; created_at: number; used_at: number; access_hash: string; access_expires_at: number;
  refresh_hash: string; refreshed_at: number; old_refresh_hash: string | null;
}

/** Where a tool may ask to be answered: a secure site, a program on the host's own computer, or an editor we know. */
export function allowedRedirect(uri: string): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === 'http:') return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return ['https:', 'cursor:', 'vscode:', 'vscode-insiders:'].includes(url.protocol);
}

/** A program on the host's computer picks a free port each time, so the port is not compared. */
export function sameRedirect(registered: string, asked: string): boolean {
  if (registered === asked) return true;
  if (!allowedRedirect(registered) || !allowedRedirect(asked)) return false;
  const [a, b] = [new URL(registered), new URL(asked)];
  if (a.protocol !== 'http:') return false;
  a.port = b.port = '';
  return a.href === b.href;
}

class OAuthError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export interface OAuthDeps {
  db: Db; config: Config;
  requireHost: (req: FastifyRequest) => HostRow;
  fail: (status: number, message: string) => never;
}

export function addOAuth(app: FastifyInstance, { db, config, requireHost, fail }: OAuthDeps) {
  const limit = new RateLimit(60, 15 * 60_000);
  /** The studio answers at its own address and at localhost. Each describes itself by the address it was asked at. */
  const originOf = (req: FastifyRequest) => config.origins.find((o) => new URL(o).host === req.headers.host) ?? config.publicUrl;
  const mcpUrl = (origin: string) => `${origin}/mcp`;

  const resource = async (req: FastifyRequest) => {
    const origin = originOf(req);
    return { resource: mcpUrl(origin), authorization_servers: [origin], bearer_methods_supported: ['header'], resource_name: 'Recording Studio' };
  };
  app.get('/.well-known/oauth-protected-resource', resource);
  app.get('/.well-known/oauth-protected-resource/mcp', resource);
  app.get('/.well-known/oauth-authorization-server', async (req) => {
    const origin = originOf(req);
    return {
      issuer: origin, authorization_endpoint: `${origin}/connect`, token_endpoint: `${origin}/oauth/token`, registration_endpoint: `${origin}/oauth/register`,
      response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'], authorization_response_iss_parameter_supported: true,
    };
  });

  const answer = (reply: FastifyReply, status: number, body: unknown) => reply.code(status).header('cache-control', 'no-store').send(body);
  const guard = (work: (req: FastifyRequest) => { status: number; body: unknown }) => async (req: FastifyRequest, reply: FastifyReply) => {
    if (!limit.allow(addressKey(req.ip))) return answer(reply, 429, { error: 'temporarily_unavailable', error_description: 'Too many attempts. Wait 15 minutes and try again.' });
    try {
      const { status, body } = work(req);
      return answer(reply, status, body);
    } catch (e) {
      if (!(e instanceof OAuthError)) throw e;
      return answer(reply, 400, { error: e.code, error_description: e.message });
    }
  };

  // ---- A tool introduces itself. This gives it nothing until a host approves it. ----

  app.post('/oauth/register', guard((req) => {
    const b = (req.body ?? {}) as { client_name?: unknown; redirect_uris?: unknown };
    const uris = Array.isArray(b.redirect_uris) ? b.redirect_uris.filter((u): u is string => typeof u === 'string' && u.length <= 500) : [];
    if (!uris.length || uris.length > 10 || !uris.every(allowedRedirect)) throw new OAuthError('invalid_redirect_uri', 'Give at least one secure address, or one on this computer.');
    // Tools that were never approved are forgotten after a day.
    db.run('DELETE FROM ai_tools WHERE created_at < ? AND id NOT IN (SELECT tool_id FROM ai_grants)', Date.now() - 24 * HOUR);
    // Anyone can introduce a tool, so a crowd of them must not keep out the one a host is adding now. The oldest make way.
    db.run('DELETE FROM ai_tools WHERE id IN (SELECT id FROM ai_tools WHERE id NOT IN (SELECT tool_id FROM ai_grants) ORDER BY created_at DESC LIMIT -1 OFFSET ?)', MAX_TOOLS - 1);
    const id = newId();
    const name = (typeof b.client_name === 'string' ? b.client_name.replace(/\p{C}/gu, '').trim() : '').slice(0, 80) || 'An AI tool';
    db.run('INSERT INTO ai_tools VALUES (?, ?, ?, ?)', id, name, JSON.stringify(uris), Date.now());
    return { status: 201, body: {
      client_id: id, client_name: name, redirect_uris: uris, client_id_issued_at: Math.floor(Date.now() / 1000),
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
    } };
  }));

  // ---- The host decides, on a page in the studio ----

  interface Ask { client_id: string; redirect_uri: string; code_challenge: string; code_challenge_method: string; response_type: string; resource?: string; state?: string }
  const askSchema = { schema: { body: {
    type: 'object', additionalProperties: false, required: ['client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'response_type'],
    properties: Object.fromEntries(['client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'response_type', 'resource', 'state', 'scope']
      .map((k) => [k, { type: 'string', maxLength: 2000 }])),
  } } };
  const checkAsk = (ask: Ask) => {
    const tool = db.get<ToolRow>('SELECT * FROM ai_tools WHERE id = ?', ask.client_id);
    // Without both of these there is no safe place to send anyone, so the page says so instead.
    if (!tool) return fail(400, 'The studio does not know this tool. Remove the studio from your AI tool, then add it again.');
    if (!(JSON.parse(tool.redirect_uris) as string[]).some((u) => sameRedirect(u, ask.redirect_uri))) fail(400, 'This request would send you somewhere the tool did not register. Nothing has been connected.');
    if (ask.response_type !== 'code' || ask.code_challenge_method !== 'S256' || !/^[\w-]{43}$/.test(ask.code_challenge)) fail(400, 'This tool asked in a way the studio does not support.');
    if (ask.resource && !config.origins.some((o) => mcpUrl(o) === ask.resource!.replace(/\/$/, ''))) fail(400, 'This request is for a different studio.');
    return tool;
  };
  const sentTo = (uri: string) => {
    const url = new URL(uri);
    return url.protocol === 'http:' ? 'this computer' : url.protocol === 'https:' ? url.host : `the ${url.protocol.slice(0, -1)} app on this computer`;
  };
  app.post<{ Body: Ask }>('/api/ai-tools/ask', askSchema, async (req) => {
    requireHost(req);
    return { name: checkAsk(req.body).name, sentTo: sentTo(req.body.redirect_uri) };
  });
  const back = (req: FastifyRequest, ask: Ask, extra: Record<string, string>) => {
    const url = new URL(ask.redirect_uri);
    for (const [k, v] of Object.entries({ ...extra, ...(ask.state && { state: ask.state }), iss: originOf(req) })) url.searchParams.set(k, v);
    return { redirect: url.href };
  };
  app.post<{ Body: Ask }>('/api/ai-tools/allow', askSchema, async (req) => {
    const host = requireHost(req);
    const tool = checkAsk(req.body);
    const code = newToken();
    db.run('DELETE FROM ai_codes WHERE expires_at < ?', Date.now());
    db.run('INSERT INTO ai_codes VALUES (?, ?, ?, ?, ?, ?)', hashToken(code), tool.id, host.id, req.body.redirect_uri, req.body.code_challenge, Date.now() + 5 * 60_000);
    return back(req, req.body, { code });
  });
  app.post<{ Body: Ask }>('/api/ai-tools/refuse', askSchema, async (req) => {
    requireHost(req);
    checkAsk(req.body);
    return back(req, req.body, { error: 'access_denied' });
  });
  app.get('/api/ai-tools', async (req) => {
    const host = requireHost(req);
    return {
      address: mcpUrl(originOf(req)),
      connected: db.all('SELECT g.id, t.name, g.created_at AS since, g.used_at AS usedAt FROM ai_grants g JOIN ai_tools t ON t.id = g.tool_id WHERE g.host_id = ? ORDER BY g.created_at DESC', host.id),
    };
  });
  app.delete<{ Params: { id: string } }>('/api/ai-tools/:id', async (req) => {
    const host = requireHost(req);
    if (!db.run('DELETE FROM ai_grants WHERE id = ? AND host_id = ?', req.params.id, host.id)) fail(404, 'That tool is not connected.');
    return { ok: true };
  });

  // ---- Keys ----

  const keys = (access: string, refresh: string) => ({ access_token: access, token_type: 'Bearer', expires_in: HOUR / 1000, refresh_token: refresh });
  // A scope of its own, because a form is the one kind of request that another website can send. Nothing else here accepts one.
  app.register(async (tokens) => {
    tokens.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 16 * 1024 }, (_req, text, done) =>
      done(null, Object.fromEntries(new URLSearchParams(text as string))));
    tokens.post('/oauth/token', guard((req) => {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const s = (k: string) => (typeof b[k] === 'string' ? b[k] : '');
      const now = Date.now();
      const [access, refresh] = [newToken(), newToken()];
      if (s('resource') && !config.origins.some((o) => mcpUrl(o) === s('resource').replace(/\/$/, ''))) throw new OAuthError('invalid_target', 'These keys only work for this studio.');
      if (s('grant_type') === 'authorization_code') {
        const row = db.get<{ tool_id: string; host_id: string; redirect_uri: string; challenge: string; expires_at: number }>('SELECT * FROM ai_codes WHERE code_hash = ?', hashToken(s('code')));
        // Whatever happens next, a code is only ever tried once.
        if (row) db.run('DELETE FROM ai_codes WHERE code_hash = ?', hashToken(s('code')));
        const proof = createHash('sha256').update(s('code_verifier')).digest('base64url');
        if (!row || row.expires_at < now || row.tool_id !== s('client_id') || row.redirect_uri !== s('redirect_uri') || !safeEqual(proof, row.challenge)) {
          throw new OAuthError('invalid_grant', 'That approval has expired or was already used. Connect again.');
        }
        db.tx(() => {
          // Connecting the same tool again replaces its keys, so that the list shows it once.
          db.run('DELETE FROM ai_grants WHERE tool_id = ? AND host_id = ?', row.tool_id, row.host_id);
          db.run('INSERT INTO ai_grants VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)', newId(), row.tool_id, row.host_id, now, now, hashToken(access), now + HOUR, hashToken(refresh), now);
        });
        return { status: 200, body: keys(access, refresh) };
      }
      if (s('grant_type') === 'refresh_token') {
        const hash = hashToken(s('refresh_token'));
        const grant = db.get<GrantRow>('SELECT * FROM ai_grants WHERE (refresh_hash = ? OR old_refresh_hash = ?) AND tool_id = ?', hash, hash, s('client_id'));
        const old = grant && grant.refresh_hash !== hash;
        if (!grant || grant.used_at < now - IDLE_DAYS * 24 * HOUR || (old && grant.refreshed_at < now - GRACE)) {
          // An old key turning up later means someone copied it. Cut off both holders; the host can connect again.
          if (grant) db.run('DELETE FROM ai_grants WHERE id = ?', grant.id);
          throw new OAuthError('invalid_grant', 'This connection has ended. Connect again.');
        }
        db.run('UPDATE ai_grants SET access_hash = ?, access_expires_at = ?, refresh_hash = ?, old_refresh_hash = ?, refreshed_at = ?, used_at = ? WHERE id = ?',
          hashToken(access), now + HOUR, hashToken(refresh), hash, old ? grant.refreshed_at : now, now, grant.id);
        return { status: 200, body: keys(access, refresh) };
      }
      throw new OAuthError('unsupported_grant_type', 'Use authorization_code or refresh_token.');
    }));
  });

  /** Whose studio a request to /mcp may act in, or an answer that tells the tool how to connect. */
  return (req: FastifyRequest, reply: FastifyReply): HostRow | null => {
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const grant = token ? db.get<GrantRow>('SELECT * FROM ai_grants WHERE access_hash = ? AND access_expires_at > ?', hashToken(token), Date.now()) : undefined;
    if (!grant) {
      const where = `resource_metadata="${originOf(req)}/.well-known/oauth-protected-resource/mcp"`;
      void reply.code(401).header('www-authenticate', `Bearer ${token ? 'error="invalid_token", ' : ''}${where}`).send({ error: 'Connect this tool to the studio first.' });
      return null;
    }
    if (grant.used_at < Date.now() - 60_000) db.run('UPDATE ai_grants SET used_at = ? WHERE id = ?', Date.now(), grant.id);
    return db.get<HostRow>('SELECT * FROM hosts WHERE id = ?', grant.host_id)!;
  };
}
