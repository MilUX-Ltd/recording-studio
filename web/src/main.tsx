import { render } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import '@fontsource/bai-jamjuree/400.css';
import '@fontsource/bai-jamjuree/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/roboto-mono/400.css';
import './style.css';
import { type SessionView, type TakeView, api, clock, message, size } from './api.ts';
import { GreenRoom, StudioRoom } from './studio.tsx';
import type { Local } from './studio-client.ts';
import { CopyButton, Link, Problem, Uploads, go, useAction } from './ui.tsx';
import { uploader } from './uploader.ts';

interface Status { needsSetup: boolean; host: { name: string; email: string } | null; version: string }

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
      <p>You are the first person here, so this creates the host account. Guests never need one.</p>
      <form onSubmit={(e) => {
        e.preventDefault();
        const f = e.currentTarget;
        void run(async () => {
          await api('POST', '/api/setup', { token: field(f, 'token').trim(), name: field(f, 'name'), email: field(f, 'email'), password: field(f, 'password') });
          onDone();
        });
      }}>
        {code ? <input name="token" type="hidden" value={code} />
          : <label>Setup code<input name="token" required autocomplete="off" /><span class="hint">Printed in the server log when the studio starts.</span></label>}
        <label>Your name<input name="name" required maxLength={80} autocomplete="name" /><span class="hint">Guests see this.</span></label>
        <label>Email<input name="email" type="email" required autocomplete="username" /></label>
        <label>Password<input name="password" type="password" required minLength={12} autocomplete="new-password" /><span class="hint">At least 12 characters.</span></label>
        <Problem>{error}</Problem>
        <button class="primary" disabled={busy}>Create the studio</button>
      </form>
    </main>
  );
}

function Login({ onDone }: { onDone: () => void }) {
  const { busy, error, run } = useAction();
  return (
    <main class="narrow">
      <h1>Sign in</h1>
      <p>Here to be interviewed? You do not need to sign in. Use the link your host sent you.</p>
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
        <label>New session<input name="title" required maxLength={120} placeholder="Episode 1 with Sam" /></label>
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
      ) : <p>Nothing here yet. Create a session, send your guest the link, and record.</p>)}
      {data?.freeBytes === null && <p class="notice" role="alert">The place where recordings are kept is not connected. Check the disk or network share.</p>}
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
          <thead><tr><th>Person</th><th>Track</th><th>Quality</th><th>Size</th><th>State</th></tr></thead>
          <tbody>
            {take.tracks.map((t) => (
              <tr key={t.id}>
                <td>{t.person}</td><td>{KIND[t.kind]}</td>
                <td class="mono">{t.width ? `${t.width} × ${t.height}, ${Math.round(t.fps ?? 0)} fps` : '24-bit WAV'}</td><td class="mono">{size(t.bytes)}</td>
                <td>{t.status === 'ready' ? 'Safe on the server' : t.status === 'failed' ? `Failed. ${t.error}`
                  : t.status === 'uploaded' ? 'Preparing' : t.totalChunks ? `Uploading, ${t.chunks} of ${t.totalChunks}` : 'Uploading'}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      ) : take.stoppedAt && <p>Nothing has arrived for this recording.</p>}
      {take.stoppedAt && (arriving || failed) && (
        <details>
          <summary>{arriving ? 'Is an upload stuck?' : 'Did something fail?'}</summary>
          <p>If a guest closed their browser early, ask them to open the invitation link again on the same computer. The rest uploads by itself. If they cannot, you can build the recording from what has arrived.</p>
          <button type="button" disabled={busy} onClick={() => run(() => api('POST', `/api/takes/${take.id}/finish-without-missing`).then(reload))}>Use what has arrived</button>
        </details>
      )}
      {take.packStatus === 'building' && <p role="status">Lining up everyone’s sound and video.</p>}
      {take.packStatus === 'failed' && <Problem>Could not build the edit pack. {take.packError}</Problem>}
      {take.packStatus === 'ready' && (
        <>
          {mix && <audio controls preload="none" src={`${files}/${mix.path}`} aria-label={`Quick listen to recording ${take.number}`} />}
          <div class="actions">
            <button type="button" class="primary" disabled={busy} onClick={() => run(async () => setLink((await api<{ url: string }>('POST', `/api/takes/${take.id}/pack-link`)).url))}>Edit with Claude</button>
            <a class="button" href={`/api/takes/${take.id}/pack.tar`} download>Download everything ({size(total)})</a>
          </div>
          {take.transcriptStatus === 'working' && <p role="status">Writing the transcript. You can start editing when it is done.</p>}
          {take.transcriptStatus === 'ready' && <p><a href={`${files}/transcript.md`} download>Download the transcript</a></p>}
          {take.transcriptStatus === 'failed' && (
            <div class="notice"><p>The transcript could not be made. The recording is safe. {take.transcriptError}</p>
              <button type="button" disabled={busy} onClick={() => run(() => api('POST', `/api/takes/${take.id}/transcribe`).then(reload))}>Try the transcript again</button></div>
          )}
          {link && (
            <div class="handoff">
              <p>In your copy of this project, open Claude Code and paste this. The link works for seven days and gives access to this recording only.</p>
              <pre>{`Edit my recording with me. Fetch it with:\nnode tools/studio.ts pull ${link}`}</pre>
              <CopyButton text={`Edit my recording with me. Fetch it with:\nnode tools/studio.ts pull ${link}`}>Copy</CopyButton>
            </div>
          )}
          <details><summary>Files</summary>
            <ul class="files">{take.files.map((f) => <li key={f.path}><a href={`${files}/${f.path}`} download>{f.path}</a> <span class="mono muted">{size(f.bytes)}</span></li>)}</ul>
          </details>
        </>
      )}
      {take.markers.length > 0 && <details><summary>Marked moments</summary><ul>{take.markers.map((m, i) => <li key={i}><span class="mono">{clock(m.at)}</span> {m.label}</li>)}</ul></details>}
      <Problem>{error}</Problem>
    </section>
  );
}

function Session({ id }: { id: string }) {
  const { data, error, load } = useLoad<SessionView>(`/api/sessions/${id}`);
  const act = useAction();
  const active = data?.takes.some((t) => !t.stoppedAt || t.packStatus === 'building' || t.transcriptStatus === 'working' || (t.packStatus === 'waiting' && t.tracks.length));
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
        <p>Everyone can use the same link. They need a computer with Chrome and, ideally, headphones.</p>
        <div class="row">
          <input readOnly aria-label="Invitation link" value={data.guestUrl} onFocus={(e) => e.currentTarget.select()} />
          <CopyButton text={data.guestUrl}>Copy link</CopyButton>
        </div>
        <div class="actions">
          <Link class="button primary" to={`/studio/${data.id}`}>Go to the studio</Link>
          <button type="button" class="quiet" onClick={() => confirm('Replace the link? The old one stops working. Guests already in the studio stay.') && act.run(() => api('POST', `/api/sessions/${id}/guest-link`).then(load))}>Replace the link</button>
        </div>
      </section>
      <h2>Recordings</h2>
      {data.takes.length ? data.takes.map((t) => <Take key={t.id} take={t} reload={load} />) : <p>Nothing here yet. Recordings appear after you stop.</p>}
      <Problem>{act.error || error}</Problem>
      <p><button type="button" class="quiet" onClick={() => confirm(`Delete “${data.title}” and all its recordings? This cannot be undone.`)
        && act.run(async () => { await api('DELETE', `/api/sessions/${id}`); go('/'); })}>Delete this session</button></p>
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

function Join({ invite }: { invite: string }) {
  const [info, setInfo] = useState<{ sessionId: string; title: string; hostName: string } | null>(null);
  const [me, setMe] = useState<{ token: string; name: string } | null>(null);
  const [local, setLocal] = useState<Local | null>(null);
  const [error, setError] = useState('');
  const { busy, error: joinError, run } = useAction();
  const key = useRef('');
  useEffect(() => {
    void (async () => {
      const i = await api<{ sessionId: string; title: string; hostName: string }>('GET', `/api/join/${invite}`);
      key.current = `studio-guest-${i.sessionId}`;
      setMe(await rejoin(key.current));
      setInfo(i);
    })().catch((e) => setError(message(e)));
  }, [invite]);

  if (error) return <main class="narrow"><h1>Join a recording</h1><Problem>{error}</Problem></main>;
  if (!info) return null;
  if (!('MediaRecorder' in window) || !navigator.mediaDevices?.getUserMedia || !navigator.locks) {
    return <main class="narrow"><h1>{info.title}</h1><p>This browser cannot record. Open this page in an up-to-date version of Chrome on a computer.</p></main>;
  }
  if (me && local) return <StudioRoom token={me.token} name={me.name} local={local} onLeave={() => setLocal(null)} />;
  if (me) return <GreenRoom title={info.title} onReady={setLocal} />;
  return (
    <main class="narrow">
      <p class="eyebrow">{info.hostName} has invited you to record</p>
      <h1>{info.title}</h1>
      <form onSubmit={(e) => {
        e.preventDefault();
        const f = e.currentTarget;
        void run(async () => {
          const { token } = await api<{ token: string }>('POST', `/api/join/${invite}`, { name: field(f, 'name'), consent: field(f, 'consent') === 'on' });
          localStorage.setItem(key.current, token);
          setMe(await rejoin(key.current));
        });
      }}>
        <label>Your name<input name="name" required maxLength={60} autocomplete="name" /><span class="hint">The others see this.</span></label>
        <label class="inline"><input type="checkbox" name="consent" required /> I agree that {info.hostName} may record my video, sound and any screen I share.</label>
        <p class="hint">Recording happens on your own computer and is sent to {info.hostName}’s server while you talk. You will always see when recording is on. To have your recording deleted, ask {info.hostName}.</p>
        <Problem>{joinError}</Problem>
        <button class="primary" disabled={busy}>Continue</button>
      </form>
      <h2>Before you start</h2>
      <ul>
        <li>Use Chrome on a computer that is plugged in.</li>
        <li>Wear headphones if you have them.</li>
        <li>Keep the tab open at the end until it says your upload is finished.</li>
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
  const inStudio = page === 'join' || page === 'studio';
  let view;
  if (page === 'join' && id) view = <Join invite={id} />;
  else if (!status) view = <main class="narrow"><Problem>{error}</Problem></main>;
  else if (status.needsSetup) view = <Setup onDone={() => { go('/'); void refresh(); }} />;
  else if (!status.host) view = <Login onDone={refresh} />;
  else if (page === 'studio' && id) view = <HostStudio key={id} id={id} />;
  else if (page === 'sessions' && id) view = <Session key={id} id={id} />;
  else view = <Sessions />;

  return (
    <div class={inStudio ? 'dark' : ''}>
      {!inStudio && (
        <nav>
          <Link to="/" class="brand">Recording Studio</Link>
          {status?.host && <button type="button" class="quiet" onClick={() => api('POST', '/api/logout').then(refresh)}>Sign out</button>}
        </nav>
      )}
      {view}
      <Uploads />
    </div>
  );
}

render(<App />, document.getElementById('app')!);
