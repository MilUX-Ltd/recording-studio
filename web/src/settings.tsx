// What a host can see and change about their studio. The same names are used in the Mac app's window.
import { useEffect, useState } from 'preact/hooks';
import { api, size } from './api.ts';
import { CopyButton, Link, Problem, ask, day, field, useAction, useLoad } from './ui.tsx';

const GUIDES = 'https://github.com/MilUX-Ltd/recording-studio/blob/main/docs';
/** What two people take up in an hour. */
const HOUR_4K = 26e9;
const HOUR_1080 = 12e9;

interface Recording {
  id: string; sessionId: string; title: string; number: number; startedAt: number; bytes: number; downloadedAt: number | null;
  state: 'recording' | 'uploading' | 'preparing' | 'ready' | 'failed' | 'empty';
}
interface SettingsView {
  runsAs: 'mac' | 'docker' | 'code'; owner: string; address: string;
  transcripts: { by: 'nobody' | 'here' | 'server'; where?: string };
  aiTools: { on: boolean; decided: boolean };
  recordings: { where: string | null; freeBytes: number | null; keepFreeBytes: number; list: Recording[] };
}

const PAGES = { recordings: 'Recordings', people: 'People', ai: 'AI tools', studio: 'Studio', account: 'Your account' };

export function Settings({ page, owner, email }: { page: string; owner: boolean; email: string }) {
  const { data, error, load } = useLoad<SettingsView>('/api/settings');
  const shown = Object.entries(PAGES).filter(([key]) => owner || key !== 'people');
  const at = shown.some(([key]) => key === page) ? page : 'recordings';
  return (
    <main>
      <h1>Settings</h1>
      <nav class="tabs" aria-label="Settings">
        {shown.map(([key, name]) => <Link key={key} to={`/settings/${key}`} current={key === at}>{name}</Link>)}
      </nav>
      <Problem>{error}</Problem>
      {data && at === 'recordings' && <Recordings data={data} owner={owner} load={load} />}
      {data && at === 'people' && <People />}
      {data && at === 'ai' && <AiTools data={data} owner={owner} load={load} />}
      {data && at === 'studio' && <Studio data={data} owner={owner} />}
      {at === 'account' && <YourAccount email={email} />}
    </main>
  );
}

const Guide = ({ to, children }: { to: string; children: string }) => <a href={`${GUIDES}/${to}`} target="_blank" rel="noreferrer">{children}</a>;

// ---- Recordings ----

/** Asks first, and says plainly whether a copy has been downloaded. True once it is deleted. */
export async function deleteRecording(r: { id: string; title: string; number: number; downloadedAt: number | null; arriving?: boolean }): Promise<boolean> {
  const sure = await ask(`Delete recording ${r.number} of “${r.title}”?`,
    `${r.arriving ? 'Some of it is still uploading, and that will be lost too. ' : ''}${r.downloadedAt
      ? 'You have downloaded it. Before you delete it here, open your copy and check that it plays.'
      : 'You have not downloaded it since it last changed. If you delete it now, it is gone.'} You cannot undo this.`,
    'Delete it', 'Keep it');
  if (sure) await api('DELETE', `/api/takes/${r.id}`);
  return sure;
}

const hours = (n: number) => (n < 1 ? 'less than an hour' : n < 1.5 ? 'about an hour' : `about ${Math.floor(n)} hours`);

function Recordings({ data, owner, load }: { data: SettingsView; owner: boolean; load: () => void }) {
  const { where, freeBytes, keepFreeBytes, list } = data.recordings;
  const act = useAction();
  // A download marks itself as done when it finishes, which can be long after it was asked for.
  useEffect(() => {
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [load]);
  const room = Math.max(0, (freeBytes ?? 0) - keepFreeBytes);
  const place = data.runsAs === 'mac' ? 'this Mac' : 'the server';
  const state = (r: Recording) => ({
    recording: 'Recording now', uploading: 'Still uploading', preparing: 'Being prepared', failed: 'Could not be prepared', empty: 'Nothing was recorded',
    ready: r.downloadedAt ? `Downloaded ${day.format(r.downloadedAt)}` : 'Not downloaded yet',
  })[r.state];
  return (
    <>
      {freeBytes === null ? <p class="notice" role="alert">The studio cannot find your recordings. Connect the disk or network drive that holds them.</p> : (
        <section class="card">
          <h2>Space</h2>
          <p><strong>{size(freeBytes)} free.</strong> Two people can record for {hours(room / HOUR_1080)} more in 1080p, or {hours(room / HOUR_4K)} in 4K.</p>
          {room < HOUR_4K && <p class="notice">Space is running out. Download what you want to keep, then delete it here.</p>}
          {owner && (
            <p class="hint">Recordings are kept {where ? <>in <strong>{where}</strong> on {place}</> : `on ${place}`}. {data.runsAs === 'mac' ? 'To change this, use the Mac app.'
              : <>To use another disk or a NAS, <Guide to="HOSTING.md#choose-where-recordings-are-kept">change it on the server</Guide>.</>}</p>
          )}
        </section>
      )}
      <h2>Your recordings{list.length > 0 && <span class="muted">, {size(list.reduce((n, r) => n + r.bytes, 0))}</span>}</h2>
      {list.length ? (
        <ul class="list">{list.map((r) => (
          <li key={r.id}>
            <Link to={`/sessions/${r.sessionId}`}>{r.title}</Link>
            <span class="muted">Recording {r.number}, {day.format(r.startedAt)}, {size(r.bytes)}. {state(r)}.</span>
            <div class="actions">
              {r.state === 'ready' && <a class="button" href={`/api/takes/${r.id}/pack.tar`} download aria-label={`Download recording ${r.number} of ${r.title}`}>Download</a>}
              {r.state !== 'recording' && r.state !== 'preparing' && (
                <button type="button" class="quiet" disabled={act.busy} aria-label={`Delete recording ${r.number} of ${r.title}`}
                  onClick={() => act.run(async () => { if (await deleteRecording({ ...r, arriving: r.state === 'uploading' })) load(); })}>Delete</button>
              )}
            </div>
          </li>
        ))}</ul>
      ) : <p>Nothing yet. Each recording appears here once you have made it.</p>}
      <Problem>{act.error}</Problem>
      <p class="hint">A download holds everything: each person’s video and sound, the lined-up versions, the transcript and any episodes. It is one <strong>.tar</strong> file. Double-click it to open it on a Mac. On Windows 11, right-click it and choose Extract All.</p>
    </>
  );
}

// ---- People ----

interface HostsView { hosts: { id: string; name: string; email: string; owner: boolean; bytes: number }[]; invites: { id: string; note: string; expiresAt: number }[] }

function People() {
  const { data, error, load } = useLoad<HostsView>('/api/hosts');
  const [link, setLink] = useState<{ url: string; expiresAt: number; heading: string; text: string } | null>(null);
  const act = useAction();
  if (!data) return <Problem>{error}</Problem>;
  return (
    <>
      <p>Give someone an account and they can run their own sessions here. They see, download and delete only their own recordings. Guests do not need an account.</p>
      <form class="row" onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const note = field(form, 'note');
        void act.run(async () => {
          setLink({ ...await api<{ url: string; expiresAt: number }>('POST', '/api/hosts/invites', { note }), heading: `Send this link to ${note}`, text: 'They choose their own password. It works once.' });
          form.reset();
          load();
        });
      }}>
        <label>Who is it for?<input name="note" required maxLength={80} placeholder="Sam" autocomplete="off" /></label>
        <button class="primary" disabled={act.busy}>Make an invitation</button>
      </form>
      <Problem>{act.error || error}</Problem>
      {link && (
        <section class="card" role="status">
          <h2>{link.heading}</h2>
          <div class="row">
            <input readOnly aria-label="Account link" value={link.url} onFocus={(e) => e.currentTarget.select()} />
            <CopyButton text={link.url}>Copy link</CopyButton>
          </div>
          <p class="hint">{link.text} It stops working on {day.format(link.expiresAt)}. Copy it now, because it is not shown again.</p>
          {link.url.startsWith('http:') && <p class="notice">This link only works on this computer. To invite people elsewhere, give your studio a web address first.</p>}
        </section>
      )}
      <h2>Accounts</h2>
      <ul class="list">
        {data.hosts.map((h) => (
          <li key={h.id}>
            <strong>{h.name}</strong>
            <span class="muted">{h.email}. {h.owner ? 'Owner. ' : ''}{h.bytes ? `Using ${size(h.bytes)}` : 'No recordings'}.</span>
            {!h.owner && (
              <div class="actions">
                <button type="button" aria-label={`Make a password link for ${h.name}`} disabled={act.busy} onClick={() => act.run(async () => {
                  setLink({ ...await api<{ url: string; expiresAt: number }>('POST', `/api/hosts/${h.id}/reset`), heading: `Send this link to ${h.name}`, text: 'They choose a new password with it. Their old one works until then.' });
                })}>New password link</button>
                <button type="button" class="quiet" aria-label={`Remove ${h.name}`} disabled={act.busy} onClick={() => act.run(async () => {
                  if (!await ask(`Remove ${h.name}?`, h.bytes ? `This also deletes their recordings, ${size(h.bytes)} in all. Ask them to download what they want first. You cannot undo it.` : 'They can no longer sign in. You cannot undo it.', h.bytes ? 'Remove them and delete' : 'Remove them', 'Keep them')) return;
                  await api('DELETE', `/api/hosts/${h.id}`);
                  load();
                })}>Remove</button>
              </div>
            )}
          </li>
        ))}
        {data.invites.map((i) => (
          <li key={i.id}>
            <strong>{i.note}</strong>
            <span class="muted">Invited. The link works until {day.format(i.expiresAt)}.</span>
            <button type="button" class="quiet" aria-label={`Cancel the invitation for ${i.note}`} disabled={act.busy} onClick={() => act.run(async () => { await api('DELETE', `/api/hosts/invites/${i.id}`); setLink(null); load(); })}>Cancel the invitation</button>
          </li>
        ))}
      </ul>
    </>
  );
}

// ---- AI tools ----

interface AiView { address: string; connected: { id: string; name: string; since: number; usedAt: number }[] }

function AiTools({ data, owner, load }: { data: SettingsView; owner: boolean; load: () => void }) {
  const act = useAction();
  const { on, decided } = data.aiTools;
  const turn = (aiTools: boolean) => act.run(async () => { await api('PATCH', '/api/settings', { aiTools }); load(); });
  return (
    <>
      <p>Connect an AI assistant to set up sessions, run recordings and edit by chatting. It works with any tool that supports MCP servers, such as Claude, ChatGPT or Cursor. It cannot delete anything or change settings, and it reaches only the recordings of whoever connects it.</p>
      <section class="card">
        <h2>AI tools are {on ? 'on' : 'off'}</h2>
        {decided ? <p>{data.runsAs === 'mac' ? 'To change this, use the Mac app.' : <>This was decided on the server. <Guide to="AI-TOOLS.md#turn-it-on">How to change it</Guide></>}</p>
          : !owner ? <p>{on ? `${data.owner} has turned them on for this studio.` : `Only ${data.owner}, who owns this studio, can turn them on.`}</p>
          : on ? <button type="button" disabled={act.busy} onClick={async () => await ask('Turn AI tools off?', 'Everyone’s connected tools stop working straight away. They work again if you turn this back on.', 'Turn them off', 'Keep them on') && turn(false)}>Turn off</button>
          : <><p>Nothing can connect until you turn this on. After that, you approve each tool yourself.</p><button type="button" class="primary" disabled={act.busy} onClick={() => turn(true)}>Turn on</button></>}
        <Problem>{act.error}</Problem>
      </section>
      {on && <Connections transcripts={data.transcripts.by !== 'nobody'} />}
    </>
  );
}

function Connections({ transcripts }: { transcripts: boolean }) {
  const { data, error, load } = useLoad<AiView>('/api/ai-tools');
  const act = useAction();
  if (!data) return <Problem>{error}</Problem>;
  return (
    <>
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
        {!transcripts && <p class="hint">To edit by chatting, the studio needs transcripts too. They are not set up yet.</p>}
        <p class="hint"><Guide to="AI-TOOLS.md">Steps for each tool</Guide></p>
      </section>
      <h2>Your connected tools</h2>
      {data.connected.length ? (
        <ul class="list">{data.connected.map((c) => (
          <li key={c.id}><strong>{c.name}</strong><span class="muted">Last used {day.format(c.usedAt)}.</span>
            <button type="button" class="quiet" onClick={async () => await ask(`Disconnect ${c.name}?`, 'It stops working straight away. You can connect it again later.', 'Disconnect', 'Keep it') && act.run(() => api('DELETE', `/api/ai-tools/${c.id}`).then(load))}>Disconnect</button></li>
        ))}</ul>
      ) : <p>No tools are connected.</p>}
      <Problem>{act.error}</Problem>
    </>
  );
}

// ---- What only the installer can change ----

function Studio({ data, owner }: { data: SettingsView; owner: boolean }) {
  const t = data.transcripts;
  const local = data.address.startsWith('http:');
  const change = (to: string) => owner && <p class="hint">{data.runsAs === 'mac' ? 'To change this, use the Mac app.' : <Guide to={to}>How to change this on the server</Guide>}</p>;
  return (
    <>
      <section class="card">
        <h2>Guests</h2>
        <p>{local ? 'Off. Only this computer can use the studio.' : <>They join at <strong>{data.address}</strong></>}</p>
        {change('TUNNEL.md')}
      </section>
      <section class="card">
        <h2>Transcripts</h2>
        <p>{t.by === 'nobody' ? 'Off. Recordings are not transcribed.' : t.by === 'here' ? `Made on ${data.runsAs === 'mac' ? 'this Mac' : 'the server'}, as soon as a recording is ready.` : <>Made by <strong>{t.where}</strong>, as soon as a recording is ready. It receives everyone’s voice.</>}</p>
        {change('TRANSCRIPTS.md')}
      </section>
    </>
  );
}

// ---- Your account ----

function YourAccount({ email }: { email: string }) {
  const { busy, error, run } = useAction();
  const [done, setDone] = useState(false);
  return (
    <>
      <p>You sign in as <strong>{email}</strong>.</p>
      <h2>Change your password</h2>
      <form onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        setDone(false);
        void run(async () => {
          await api('POST', '/api/account/password', { current: field(form, 'current'), password: field(form, 'password') });
          form.reset();
          setDone(true);
        });
      }}>
        <input type="text" name="username" autocomplete="username" value={email} readOnly hidden />
        <label>Current password<input name="current" type="password" required autocomplete="current-password" /></label>
        <label>New password<input name="password" type="password" required minLength={12} autocomplete="new-password" /><span class="hint">At least 12 characters.</span></label>
        <Problem>{error}</Problem>
        {done && <p role="status">Your password is changed.</p>}
        <button class="primary" disabled={busy}>Change password</button>
        <p class="hint">This signs you out on every other computer and disconnects your AI tools.</p>
      </form>
    </>
  );
}

/** Someone was sent a link to make an account, or to choose a new password. */
export function Account({ onDone }: { onDone: () => void }) {
  const [token] = useState(() => location.hash.slice(1));
  const [about, setAbout] = useState<{ owner: string; reset: string | null } | null>(null);
  const { busy, error, run } = useAction();
  useEffect(() => void run(async () => setAbout(await api('POST', '/api/account/look', { token }))), []);
  if (!about) return <main class="narrow"><h1>Your account</h1><Problem>{error}</Problem></main>;
  return (
    <main class="narrow">
      <h1>{about.reset ? 'Choose a new password' : `${about.owner} has given you an account`}</h1>
      {about.reset ? <p>For <strong>{about.reset}</strong>. This signs you out everywhere else.</p>
        : <p>You can record your own conversations in this studio. Only you see your recordings in it. {about.owner} runs the studio, so they can see how much space you use, and could reach the files on its disk.</p>}
      <form onSubmit={(e) => {
        e.preventDefault();
        const f = e.currentTarget;
        void run(async () => {
          await api('POST', '/api/account', { token, password: field(f, 'password'), ...(!about.reset && { name: field(f, 'name'), email: field(f, 'email') }) });
          onDone();
        });
      }}>
        {!about.reset && (
          <>
            <label>Your name<input name="name" required maxLength={80} autocomplete="name" /><span class="hint">Your guests see this on their invitation.</span></label>
            <label>Email<input name="email" type="email" required autocomplete="username" /><span class="hint">Only for signing in. The studio never sends email.</span></label>
          </>
        )}
        <label>Password<input name="password" type="password" required minLength={12} autocomplete="new-password" /><span class="hint">At least 12 characters.</span></label>
        <Problem>{error}</Problem>
        <button class="primary" disabled={busy}>{about.reset ? 'Save and sign in' : 'Create your account'}</button>
      </form>
    </main>
  );
}
