import { type ComponentChildren, render } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { api, message, size } from './api.ts';
import { store } from './store.ts';
import { uploader } from './uploader.ts';

export const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short' });
export const field = (form: HTMLFormElement, name: string) => String(new FormData(form).get(name) ?? '');

export function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api<T>('GET', path).then((d) => { setData(d); setError(''); }, (e) => setError(message(e))), [path]);
  useEffect(() => void load(), [load]);
  return { data, error, load };
}

export function go(path: string) {
  history.pushState(null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
}

export function Link(props: { to: string; class?: string; current?: boolean; children: ComponentChildren }) {
  return (
    <a href={props.to} class={props.class} aria-current={props.current ? 'page' : undefined} onClick={(e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      go(props.to);
    }}>{props.children}</a>
  );
}

export const Problem = ({ children }: { children: ComponentChildren }) => (children ? <p class="problem" role="alert">{children}</p> : null);

/** Asks before something that cannot be taken back, with buttons that say what they do. */
export function ask(question: string, detail: string, yes: string, no: string): Promise<boolean> {
  return new Promise((done) => {
    const at = document.body.appendChild(document.createElement('div'));
    const close = (answer: boolean) => {
      render(null, at);
      at.remove();
      done(answer);
    };
    render(
      <dialog ref={(el) => { if (el && !el.open) el.showModal(); }} aria-labelledby="ask" onCancel={(e) => { e.preventDefault(); close(false); }}>
        <h2 id="ask">{question}</h2>
        <p>{detail}</p>
        <div class="actions">
          <button type="button" class="primary" onClick={() => close(true)}>{yes}</button>
          <button type="button" autofocus onClick={() => close(false)}>{no}</button>
        </div>
      </dialog>, at);
  });
}

/** Runs an action once at a time and shows what went wrong, if anything. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export function Video(props: { stream: MediaStream | null; muted?: boolean; mirror?: boolean; fit?: boolean; label: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el.srcObject !== props.stream) el.srcObject = props.stream;
  }, [props.stream]);
  return <video ref={ref} autoplay playsInline muted={props.muted} aria-label={props.label}
    class={`${props.mirror ? 'mirror' : ''} ${props.fit ? 'fit' : ''}`} />;
}

export function CopyButton(props: { text: string; children: ComponentChildren; class?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" class={props.class} onClick={async () => {
      await navigator.clipboard.writeText(props.text);
      setDone(true);
      setTimeout(() => setDone(false), 2000);
    }}>{done ? 'Copied' : props.children}</button>
  );
}

export function useUploads() {
  const [state, setState] = useState(uploader.state);
  useEffect(() => uploader.subscribe(() => setState(uploader.state)), []);
  return { ...state, busy: uploader.busy };
}

/** Appears on every page while this computer still holds part of a recording. */
export function Uploads() {
  const up = useUploads();
  useEffect(() => {
    if (!up.busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [up.busy]);
  if (!up.offline && !up.blocked.length && (!up.busy || uploader.live)) return null;
  return (
    <aside class="uploads" aria-live="polite">
      {up.busy && !uploader.live && (
        <p><strong>Keep this tab open.</strong> {up.pendingBytes ? `${size(up.pendingBytes)} of your recording is still to upload.` : 'Your upload is finishing.'}</p>
      )}
      {up.offline && <p>The studio cannot be reached. Your recording is safe on this computer and will upload when the connection returns.</p>}
      {up.blocked.map(({ track, reason }) => (
        <div key={track.id} class="blocked">
          <p>Your {track.kind === 'mic' ? 'sound' : track.kind === 'screen' ? 'screen recording' : 'video'} could not be uploaded. {reason} Save a copy and send it to your host.</p>
          <button type="button" onClick={async () => {
            const url = URL.createObjectURL(await store.blob(track.id, track.mime));
            const ext = track.kind === 'mic' ? 's24le' : track.mime.includes('mp4') ? 'mp4' : track.mime.includes('matroska') ? 'mkv' : 'webm';
            Object.assign(document.createElement('a'), { href: url, download: `${track.person}-${track.kind}.${ext}` }).click();
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
          }}>Save a copy</button>
          <button type="button" class="quiet" onClick={async () => await ask('Delete this from your computer?', 'It has not been uploaded, so this is the only copy.', 'Delete it', 'Keep it') && uploader.discard(track.id)}>Delete it</button>
        </div>
      ))}
    </aside>
  );
}
