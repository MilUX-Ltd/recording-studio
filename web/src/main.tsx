import { render } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import '@fontsource/geist/400.css';
import '@fontsource/geist/500.css';
import '@fontsource/geist/600.css';
import '@fontsource/geist-mono/400.css';
import './style.css';
import { type SessionView, type TakeView, api, clock, message, size } from './api.ts';
import { GreenRoom, StudioRoom } from './studio.tsx';
import type { Local } from './studio-client.ts';
import { CopyButton, Link, Problem, Uploads, ask, go, useAction } from './ui.tsx';
import { uploader } from './uploader.ts';

interface Status { needsSetup: boolean; host: { name: string; email: string } | null; version: string; aiTools: boolean }

const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short' });
const field = (form: HTMLFormElement, name: string) => String(new FormData(form).get(name) ?? '');

function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api<T>('GET', path).then((d) => { setData(d); setError(''); }, (e) => setError(message(e))), [path]);
  useEffect(() => void load(), [load]);
  return { data, error, load };
}

function Setup({ onDone }: { onDone: () => void }) {
  // The Mac app hands the code over after the #, which never leaves the browser.
  const [code] = useState(() => /^#setup=([\w-]+)$/.exec(location.hash)?.[1] ?? '');
  const { busy, error, run } = useAction();
  return (
    <main class="narrow">
      <h1>Set up your studio</h1>
      <p>Create your host account. Guests never need one.</p>
      <form onSubmit={(e) => {
        e.preventDefault();
        const f = e.currentTarget;
        void run(async () => {
          await api('POST', '/api/setup', { token: field(f, 'token').trim(), name: field(f, 'name'), email: field(f, 'email'), password: field(f, 'password') });
          onDone();
        });
      }}>
        {code ? <input name="token" type="hidden" value={code} />
          : <label>Setup code<input name="token" required autocomplete="off" /><span class="hint">This proves the studio is yours. It is in the server’s log, printed when the studio starts.</span></label>}
        <label>Your name<input name="name" required maxLength={80} autocomplete="name" /><span class="hint">Guests see this on their invitation.</span></label>
        <label>Email<input name="email" type="email" required autocomplete="username" /><span class="hint">Only for signing in. The studio never sends email.</span></label>
        <label>Password<input name="password" type="password" required minLength={12} autocomplete="new-password" /><span class="hint">At least 12 characters.</span></label>
        <Problem>{error}</Problem>
        <button class="primary" disabled={busy}>Create your account</button>
      </form>
    </main>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const { busy, error, run } = useAction();
  return (
    <main class="narrow">
      <h1>Sign in</h1>
      <p>Here as a guest? You do not need an account. Open the link your host sent you.</p>
      <form onSubmit={(e) => {
        e.preventDefault();
        const f = e.currentTarget;
        void run(async () => {
          await api('POST', '/api/login', { email: field(f, 'email'), password: field(f, 'password') });
          onDone();
        });
      }}>
        <label>Email<input name="email" type="email" required autocomplete="username" /></label>
        <label>Password<input name="password" type="password" required autocomplete="current-password" /></label>
        <Problem>{error}</Problem>
        <button class="primary" disabled={busy}>Sign in</button>
      </form>
    </main>
  );
}

function Sessions() {
  const { data, error } = useLoad<{ freeBytes: number | null; sessions: { id: string; title: string; createdAt: number; takes: number; guests: string | null }[] }>('/api/sessions');
  const create = useAction();
  return (
    <main>
      <h1>Sessions</h1>
      <form class="row" onSubmit={(e) => {
        e.preventDefault();
        const title = field(e.currentTarget, 'title');
        void create.run(async () => go(`/sessions/${(await api<{ id: string }>('POST', '/api/sessions', { title })).id}`));
      }}>
        <label>Name your next session. Guests see this name.<input name="title" required maxLength={120} placeholder="Conversation with Sam" /></label>
        <button class="primary" disabled={create.busy}>Create session</button>
      </form>
      <Problem>{create.error || error}</Problem>
      {data && (data.sessions.length ? (
        <ul class="list">
          {data.sessions.map((s) => (
            <li key={s.id}>
              <Link to={`/sessions/${s.id}`}>{s.title}</Link>
              <span class="muted">{day.format(s.createdAt)}. {s.takes ? `${s.takes} recording${s.takes > 1 ? 's' : ''}` : 'Nothing recorded yet'}{s.guests && `, with ${s.guests}`}.</span>
            </li>
          ))}
        </ul>
      ) : (
        <section class="card">
          <h2>New here? Try it on your own first</h2>
          <p>Record yourself for a minute and watch it back. You need no guests, and you can delete it afterwards.</p>
          <button type="button" class="primary" disabled={create.busy} onClick={() => create.run(async () => go(`/studio/${(await api<{ id: string }>('POST', '/api/sessions', { title: 'Test recording' })).id}`))}>Make a test recording</button>
        </section>
      ))}
      {data?.freeBytes === null && <p class="notice" role="alert">The studio cannot find your recordings. Connect the disk or network drive that holds them. You cannot record until it is back.</p>}
      {data?.freeBytes != null && <p class="muted">{size(data.freeBytes)} free for recordings. One person in 4K needs about 13 GB an hour, or 6 GB in 1080p.</p>}
    </main>
  );
}

const KIND = { camera: 'Camera', mic: 'Microphone', screen: 'Screen' };

function Take({ take, reload }: { take: TakeView; reload: () => void }) {
  const { busy, error, run } = useAction();
  const [link, setLink] = useState('');
  const files = `/api/takes/${take.id}/files`;
  const mix = take.files.find((f) => f.path === 'synced/mix.m4a');
  const total = take.files.reduce((n, f) => n + f.bytes, 0);
  const failed = take.tracks.some((t) => t.status === 'failed');
  const arriving = take.tracks.some((t) => t.status === 'receiving');
  return (
    <section class="card">
      <h3>Recording {take.number}</h3>
      <p class="muted">{day.format(take.startedAt)}{take.stoppedAt && `, ${clock(take.stoppedAt - take.startedAt)} long`}</p>
      {!take.stoppedAt && (
        <p class="notice">Still recording. <button type="button" disabled={busy} onClick={() => run(() => api('POST', `/api/takes/${take.id}/stop`).then(reload))}>Stop recording</button></p>
      )}
      {take.tracks.length > 0 ? (
        <div class="scroll"><table>
          <thead><tr><th>Person</th><th>What</th><th>Quality</th><th>Size</th><th>State</th></tr></thead>
          <tbody>
            {take.tracks.map((t) => (
              <tr key={t.id}>
                <td>{t.person}</td><td>{KIND[t.kind]}</td>
                <td class={t.width ? 'mono' : ''}>{t.width ? `${t.width} × ${t.height}, ${Math.round(t.fps ?? 0)} fps` : 'Full quality sound'}</td><td class="mono">{size(t.bytes)}</td>
                <td>{t.status === 'ready' ? `Safe on the server${t.error ? `. ${t.error}` : ''}` : t.status === 'failed' ? `Did not work. ${t.error}`
                  : t.status === 'uploaded' ? 'Preparing' : t.totalChunks ? `Uploading, ${t.chunks} of ${t.totalChunks}` : 'Uploading'}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      ) : take.stoppedAt && <p>Nothing was recorded.</p>}
      {take.stoppedAt && (arriving || failed) && (
        <details>
          <summary>{arriving ? 'Is an upload stuck?' : 'Did something fail?'}</summary>
          <p>Ask the guest to open the invitation link again, on the same computer and in the same browser. The rest uploads by itself. If they cannot, use what has arrived so far.</p>
          <button type="button" disabled={busy} onClick={() => run(() => api('POST', `/api/takes/${take.id}/finish-without-missing`).then(reload))}>Use what has arrived</button>
        </details>
      )}
      {take.packStatus === 'building' && <p role="status">Lining up everyone’s sound and video.</p>}
      {take.packStatus === 'failed' && <Problem>The files could not be prepared. The recording itself is safe. {take.packError}</Problem>}
      {take.packStatus === 'ready' && (
        <>
          {mix && <audio controls preload="none" src={`${files}/${mix.path}`} aria-label={`Quick listen to recording ${take.number}`} />}
          <div class="actions">
            <a class="button primary" href={`/api/takes/${take.id}/pack.tar`} download>Download everything ({size(total)})</a>
            <button type="button" disabled={busy} onClick={() => run(async () => setLink((await api<{ url: string }>('POST', `/api/takes/${take.id}/pack-link`)).url))}>Get an editing link</button>
          </div>
          {take.transcriptStatus === 'working' && <p role="status">The transcript is being written.</p>}
          {take.transcriptStatus === 'ready' && <p><a href={`${files}/transcript.md`} download>Download the transcript</a></p>}
          {take.transcriptStatus === 'failed' && (
            <div class="notice"><p>The transcript did not work. The recording is safe. {take.transcriptError}</p>
              <button type="button" disabled={busy} onClick={() => run(() => api('POST', `/api/takes/${take.id}/transcribe`).then(reload))}>Try the transcript again</button></div>
          )}
          {link && (
            <div class="handoff">
              <p>For anyone editing with this project’s own tools, by hand or with an AI assistant. The command fetches the recording, with instructions inside.</p>
              <pre>{`node tools/studio.ts pull ${link}`}</pre>
              <CopyButton text={`node tools/studio.ts pull ${link}`}>Copy</CopyButton>
              <p class="hint">Whoever has this link can download this recording for seven days.</p>
            </div>
          )}
          {take.renderStatus === 'working' && <p role="status">Your episode is being made. {take.renderProgress}</p>}
          {take.renderStatus === 'failed' && <Problem>The episode did not work. {take.renderError}</Problem>}
          {[...take.episodes].sort((a, b) => b.madeAt - a.madeAt).map((e) => <Episode key={e.name + e.madeAt} take={take} episode={e} />)}
          <details><summary>All files</summary>
            <ul class="files">{take.files.map((f) => <li key={f.path}><a href={`${files}/${f.path}`} download>{f.path}</a> <span class="mono muted">{size(f.bytes)}</span></li>)}</ul>
          </details>
        </>
      )}
      {take.markers.length > 0 && <details><summary>Marked moments</summary><ul>{take.markers.map((m, i) => <li key={i}><span class="mono">{clock(m.at)}</span> {m.label}</li>)}</ul></details>}
      <Problem>{error}</Problem>
    </section>
  );
}

function Episode({ take, episode: e }: { take: TakeView; episode: TakeView['episodes'][number] }) {
  const src = `/api/takes/${take.id}/episodes/${e.name}?${e.madeAt}`;
  const label = `${e.draft ? 'Draft' : 'Finished episode'}, made ${day.format(e.madeAt)}`;
  return (
    <figure class="episode">
      {e.name.endsWith('.mp4') ? <video controls preload="metadata" src={src} aria-label={label} /> : <audio controls preload="none" src={src} aria-label={label} />}
      <figcaption>{label}. <a href={src} download={`${e.draft ? 'draft' : 'episode'}-${take.number}.${e.name.split('.').at(-1)}`}>Download ({size(e.bytes)})</a></figcaption>
    </figure>
  );
}

function Session({ id }: { id: string }) {
  const { data, error, load } = useLoad<SessionView>(`/api/sessions/${id}`);
  const act = useAction();
  const active = data?.takes.some((t) => !t.stoppedAt || t.packStatus === 'building' || t.transcriptStatus === 'working' || t.renderStatus === 'working' || (t.packStatus === 'waiting' && t.tracks.length));
  useEffect(() => {
    const timer = setInterval(load, active ? 3000 : 15_000);
    return () => clearInterval(timer);
  }, [active, load]);
  if (!data) return <main><Problem>{error}</Problem></main>;
  return (
    <main>
      <p><Link to="/">All sessions</Link></p>
      <h1>{data.title}</h1>
      <section class="card">
        <h2>Invite your guests</h2>
        {/^http:\/\/localhost[:/]/.test(data.guestUrl)
          ? <p class="notice">This link only works on this computer. To invite people elsewhere, give your studio a web address first. In the Mac app, select Invite guests.</p>
          : <p>Send everyone this link. They need Chrome on a computer, and headphones if they have them.</p>}
        <div class="row">
          <input readOnly aria-label="Invitation link" value={data.guestUrl} onFocus={(e) => e.currentTarget.select()} />
          <CopyButton text={data.guestUrl}>Copy link</CopyButton>
        </div>
        <div class="actions">
          <Link class="button primary" to={`/studio/${data.id}`}>Go to the studio</Link>
          <button type="button" class="quiet" onClick={async () => await ask('Replace the invitation link?', 'The old link stops working, so you will need to send the new one. Guests already in the studio stay.', 'Replace it', 'Keep it') && act.run(() => api('POST', `/api/sessions/${id}/guest-link`).then(load))}>Replace the link</button>
        </div>
      </section>
      <details>
        <summary>What guests agree to</summary>
        <form onSubmit={(e) => {
          e.preventDefault();
          const consent = field(e.currentTarget, 'consent');
          void act.run(async () => { await api('PATCH', `/api/sessions/${id}`, { consent }); await load(); });
        }}>
          <label>Guests tick a box beside these words before they can join
            <textarea name="consent" rows={4} maxLength={2000} defaultValue={data.consent} /></label>
          <p class="hint">Say how you will use the recording and how long you will keep it. Your next session starts with the same words. Clear the box to go back to the standard ones.</p>
          <button disabled={act.busy}>Save these words</button>
        </form>
        {data.agreed.length > 0 && <ul>{data.agreed.map((a) => <li key={a.at}>{a.name} agreed on {day.format(a.at)}: “{a.wording}”</li>)}</ul>}
      </details>
      <h2>Recordings</h2>
      {data.takes.length ? data.takes.map((t) => <Take key={t.id} take={t} reload={load} />) : <p>No recordings yet. They appear here as soon as you start one in the studio.</p>}
      <Problem>{act.error || error}</Problem>
      <p><button type="button" class="quiet" onClick={async () => await ask(`Delete “${data.title}”?`, 'This deletes the session and all its recordings from the studio. You cannot undo it.', 'Delete it', 'Keep it')
        && act.run(async () => { await api('DELETE', `/api/sessions/${id}`); go('/'); })}>Delete this session</button></p>
    </main>
  );
}

/** An AI tool has sent the host here to ask for access. */
function Approve() {
  const [ask] = useState(() => Object.fromEntries([...new URLSearchParams(location.search)]
    .filter(([k]) => ['client_id', 'redirect_uri', 'code_challenge', 'code_challenge_method', 'response_type', 'resource', 'state', 'scope'].includes(k))));
  const [who, setWho] = useState<{ name: string; sentTo: string } | null>(null);
  const [done, setDone] = useState(false);
  const { busy, error, run } = useAction();
  useEffect(() => void run(async () => setWho(await api('POST', '/api/ai-tools/ask', ask))), []);
  const decide = (what: 'allow' | 'refuse') => run(async () => {
    const { redirect } = await api<{ redirect: string }>('POST', `/api/ai-tools/${what}`, ask);
    setDone(true);
    location.assign(redirect);
  });
  if (done) return <main class="narrow"><h1>Go back to your AI tool</h1><p>You can close this tab.</p></main>;
  if (!who) return <main class="narrow"><h1>Connect an AI tool</h1><Problem>{error}</Problem></main>;
  return (
    <main class="narrow">
      <h1>Connect “{who.name}”?</h1>
      <p>Only connect it if you have just asked to. The answer goes to <strong>{who.sentTo}</strong>.</p>
      <h2>It will be able to</h2>
      <ul>
        <li>see your sessions, who is in the studio, and transcripts</li>
        <li>create sessions and invitation links</li>
        <li>start and stop recording, and mark moments</li>
        <li>save edits and make episodes</li>
      </ul>
      <h2>It will not be able to</h2>
      <ul>
        <li>delete anything, or change your settings or password</li>
        <li>join the studio, or hear or watch your recordings, beyond still pictures from an edit</li>
      </ul>
      <p class="hint">Transcripts and pictures from your edits go to whoever runs the tool, unless it runs on your own computer. Check that your guests would be happy with that.</p>
      <Problem>{error}</Problem>
      <div class="actions">
        <button type="button" class="primary" disabled={busy} onClick={() => decide('allow')}>Connect</button>
        <button type="button" disabled={busy} onClick={() => decide('refuse')}>Do not connect</button>
      </div>
    </main>
  );
}

function AiTools() {
  const { data, error, load } = useLoad<{ address: string; connected: { id: string; name: string; since: number; usedAt: number }[] }>('/api/ai-tools');
  const act = useAction();
  if (!data) return <main><Problem>{error}</Problem></main>;
  return (
    <main>
      <h1>AI tools</h1>
      <p>Connect an AI assistant to set up sessions, run recordings and edit by chatting. It works with any tool that supports MCP servers, such as Claude, ChatGPT or Cursor.</p>
      <section class="card">
        <h2>Connect a tool</h2>
        <ol>
          <li>In your AI tool, find where to add a connector or MCP server.</li>
          <li>Paste this address.</li>
          <li>The tool opens this studio and asks you to approve it.</li>
        </ol>
        <div class="row">
          <input readOnly aria-label="Address for AI tools" value={data.address} onFocus={(e) => e.currentTarget.select()} />
          <CopyButton text={data.address}>Copy address</CopyButton>
        </div>
        {data.address.startsWith('http:') && <p class="hint">This address works for tools that run on this computer, such as Claude Code or Cursor. The Claude and ChatGPT apps connect over the internet, so they need your studio’s public address.</p>}
      </section>
      <h2>Connected tools</h2>
      {data.connected.length ? (
        <ul class="list">{data.connected.map((c) => (
          <li key={c.id}><strong>{c.name}</strong><span class="muted">Last used {day.format(c.usedAt)}.</span>
            <button type="button" class="quiet" onClick={async () => await ask(`Disconnect ${c.name}?`, 'It stops working straight away. You can connect it again later.', 'Disconnect', 'Keep it') && act.run(() => api('DELETE', `/api/ai-tools/${c.id}`).then(load))}>Disconnect</button></li>
        ))}</ul>
      ) : <p>No tools are connected.</p>}
      <Problem>{act.error}</Problem>
    </main>
  );
}

/** Checks a remembered place in the studio, so that a reload does not turn one guest into two. */
async function rejoin(key: string): Promise<{ token: string; name: string } | null> {
  const token = localStorage.getItem(key);
  if (!token) return null;
  try {
    return { token, name: (await api<{ name: string }>('GET', '/api/studio/me', undefined, token)).name };
  } catch {
    localStorage.removeItem(key);
    return null;
  }
}

function HostStudio({ id }: { id: string }) {
  const [me, setMe] = useState<{ token: string; name: string } | null>(null);
  const [session, setSession] = useState<SessionView | null>(null);
  const [local, setLocal] = useState<Local | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void (async () => {
      const s = await api<SessionView>('GET', `/api/sessions/${id}`);
      setSession(s);
      const key = `studio-host-${id}`;
      let who = await rejoin(key);
      if (!who) {
        const { token } = await api<{ token: string }>('POST', `/api/sessions/${id}/enter`);
        localStorage.setItem(key, token);
        who = await rejoin(key);
      }
      setMe(who);
    })().catch((e) => setError(message(e)));
  }, [id]);
  if (error) return <main class="narrow"><Problem>{error}</Problem></main>;
  if (!me) return null;
  return local ? <StudioRoom token={me.token} name={me.name} local={local} invite={session?.guestUrl} onLeave={() => go(`/sessions/${id}`)} /> : <GreenRoom title={session?.title ?? ''} onReady={setLocal} />;
}

function Join({ invite, onEnter }: { invite: string; onEnter: () => void }) {
  const [info, setInfo] = useState<{ sessionId: string; title: string; hostName: string; consent: string } | null>(null);
  const [me, setMe] = useState<{ token: string; name: string } | null>(null);
  const [local, setLocal] = useState<Local | null>(null);
  const [error, setError] = useState('');
  const { busy, error: joinError, run } = useAction();
  const key = useRef('');
  useEffect(() => {
    void (async () => {
      const i = await api<{ sessionId: string; title: string; hostName: string; consent: string }>('GET', `/api/join/${invite}`);
      key.current = `studio-guest-${i.sessionId}`;
      setMe(await rejoin(key.current));
      setInfo(i);
    })().catch((e) => setError(message(e)));
  }, [invite]);

  useEffect(() => { if (me) onEnter(); }, [me]);

  if (error) return <main class="narrow"><h1>Join a recording</h1><Problem>{error}</Problem></main>;
  if (!info) return null;
  if (!('MediaRecorder' in window) || !navigator.mediaDevices?.getUserMedia || !navigator.locks) {
    return <main class="narrow"><h1>{info.title}</h1><p>This browser cannot record. Open this link in Chrome on a computer.</p></main>;
  }
  if (me && local) return <StudioRoom token={me.token} name={me.name} local={local} onLeave={() => setLocal(null)} />;
  if (me) return <GreenRoom title={info.title} onReady={setLocal} />;
  return (
    <main class="narrow">
      <p class="eyebrow">{info.hostName} has invited you to a recording</p>
      <h1>{info.title}</h1>
      <form onSubmit={(e) => {
        e.preventDefault();
        const f = e.currentTarget;
        void run(async () => {
          const { token } = await api<{ token: string }>('POST', `/api/join/${invite}`, { name: field(f, 'name'), consent: field(f, 'consent') === 'on', wording: info.consent });
          localStorage.setItem(key.current, token);
          setMe(await rejoin(key.current));
        });
      }}>
        <label>Your name<input name="name" required maxLength={60} autocomplete="name" /><span class="hint">The others see this.</span></label>
        <label class="inline"><input type="checkbox" name="consent" required /> <span class="consent">{info.consent}</span></label>
        <p class="hint">You will always see when recording is on. Your computer sends the recording to {info.hostName}’s studio as you talk. Ask {info.hostName} if you want it deleted later.</p>
        <Problem>{joinError}</Problem>
        <button class="primary" disabled={busy}>Continue</button>
      </form>
      <h2>Before you start</h2>
      <ul>
        <li>Plug in your computer.</li>
        <li>Put on headphones if you have them.</li>
        <li>At the end, keep the tab open until it says your recording is uploaded.</li>
      </ul>
    </main>
  );
}

function App() {
  const [path, setPath] = useState(location.pathname);
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(() => api<Status>('GET', '/api/status').then(setStatus, (e) => setError(message(e))), []);
  useEffect(() => {
    void refresh();
    const onPop = () => setPath(location.pathname);
    addEventListener('popstate', onPop);
    void uploader.recover().catch(() => {});
    return () => removeEventListener('popstate', onPop);
  }, []);

  const [, page, id] = path.split('/');
  const [entered, setEntered] = useState(false);
  const inStudio = page === 'join' || page === 'studio';
  // The studio is dark, so that faces stand out. Every other page is light, the invitation included.
  const dark = page === 'studio' || (page === 'join' && entered);
  let view;
  if (page === 'join' && id) view = <Join invite={id} onEnter={() => setEntered(true)} />;
  else if (!status) view = <main class="narrow"><Problem>{error}</Problem></main>;
  else if (status.needsSetup) view = <Setup onDone={() => { go('/'); void refresh(); }} />;
  else if (!status.host) view = <Login onDone={refresh} />;
  else if (page === 'connect' && status.aiTools) view = location.search.includes('client_id=') ? <Approve /> : <AiTools />;
  else if (page === 'studio' && id) view = <HostStudio key={id} id={id} />;
  else if (page === 'sessions' && id) view = <Session key={id} id={id} />;
  else view = <Sessions />;

  return (
    <div class={dark ? 'dark' : ''}>
      {!inStudio && (
        <nav>
          <Link to="/" class="brand">Recording Studio</Link>
          <span class="gap" />
          {status?.host && status.aiTools && <Link to="/connect">AI tools</Link>}
          {status?.host && <button type="button" class="quiet" onClick={() => api('POST', '/api/logout').then(refresh)}>Sign out</button>}
        </nav>
      )}
      {view}
      <Uploads />
    </div>
  );
}

render(<App />, document.getElementById('app')!);
