import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { size } from './api.ts';
import { store } from './store.ts';
import { uploader } from './uploader.ts';

export function go(path: string) {
  history.pushState(null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
}

export function Link(props: { to: string; class?: string; children: ComponentChildren }) {
  return (
    <a href={props.to} class={props.class} onClick={(e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      go(props.to);
    }}>{props.children}</a>
  );
}

export const Problem = ({ children }: { children: ComponentChildren }) => (children ? <p class="problem" role="alert">{children}</p> : null);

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
        <p><strong>Keep this tab open.</strong> {up.pendingBytes ? `${size(up.pendingBytes)} of your recording still to upload.` : 'Finishing your upload.'}</p>
      )}
      {up.offline && <p>The connection is down. Your recording is safe on this computer and will upload when it returns.</p>}
      {up.blocked.map(({ track, reason }) => (
        <div key={track.id} class="blocked">
          <p>A {track.kind === 'mic' ? 'sound' : 'video'} recording could not be uploaded. {reason}</p>
          <button type="button" onClick={async () => {
            const url = URL.createObjectURL(await store.blob(track.id, track.mime));
            const ext = track.kind === 'mic' ? 's24le' : track.mime.includes('mp4') ? 'mp4' : track.mime.includes('matroska') ? 'mkv' : 'webm';
            Object.assign(document.createElement('a'), { href: url, download: `${track.person}-${track.kind}.${ext}` }).click();
            setTimeout(() => URL.revokeObjectURL(url), 60_000);
          }}>Save a copy</button>
          <button type="button" class="quiet" onClick={() => confirm('Delete this recording from this computer?') && uploader.discard(track.id)}>Delete it</button>
        </div>
      ))}
    </aside>
  );
}
