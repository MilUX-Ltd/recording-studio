import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { describeRisk } from '../../server/risks.ts';
import { clock, size } from './api.ts';
import { type Choice, MicTap, type Quality, describeCamera, explain, openMedia, pickFormat } from './media.ts';
import { type Local, type Peer, StudioClient } from './studio-client.ts';
import { CopyButton, Problem, ask, Video, useUploads } from './ui.tsx';

const SAVED = 'studio-devices';
const savedChoice = (): Choice => {
  const base: Choice = { cameraId: '', micId: '', headphones: true, quality: 'best' };
  try {
    return { ...base, ...(JSON.parse(localStorage.getItem(SAVED) ?? '{}') as Partial<Choice>) };
  } catch {
    return base;
  }
};

function Level({ tap }: { tap: MicTap }) {
  const ref = useRef<HTMLMeterElement>(null);
  const [heard, setHeard] = useState(false);
  useEffect(() => {
    let frame = 0;
    let shown = 0;
    const draw = () => {
      const peak = tap.level();
      shown = Math.max(peak, shown * 0.92);
      if (ref.current) ref.current.value = Math.min(1, Math.max(0, 1 + (20 * Math.log10(shown + 1e-6)) / 60));
      if (peak > 0.02) setHeard(true);
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, [tap]);
  return (
    <div class="level">
      <label for="level">Microphone level</label>
      <meter id="level" ref={ref} min={0} max={1} high={0.95} value={0} />
      <p class="hint">{heard ? 'Your microphone is working.' : 'Say something. The bar should move.'}</p>
    </div>
  );
}

/** Where people check how they look and sound before anyone else sees them. */
export function GreenRoom(props: { title: string; onReady: (local: Local) => void }) {
  const [choice, setChoice] = useState(savedChoice);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [local, setLocal] = useState<Local | null>(null);
  const [error, setError] = useState('');
  const [entered, setEntered] = useState(false);
  const keep = useRef(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let tap: MicTap | null = null;
    let cancelled = false;
    setLocal(null);
    setError('');
    (async () => {
      try {
        try {
          stream = await openMedia(choice);
        } catch (e) {
          if (!(e instanceof DOMException) || e.name !== 'OverconstrainedError' || !(choice.cameraId || choice.micId)) throw e;
          // The camera or microphone from last time is not here today.
          stream = await openMedia({ ...choice, cameraId: '', micId: '' });
        }
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        setDevices(await navigator.mediaDevices.enumerateDevices());
        tap = new MicTap(stream);
        await tap.ready;
        const camera = describeCamera(stream);
        const mime = await pickFormat(stream, camera);
        if (cancelled) return;
        localStorage.setItem(SAVED, JSON.stringify(choice));
        void navigator.storage?.persist?.();
        setLocal({ stream, tap, camera, mime, headphones: choice.headphones });
      } catch (e) {
        if (!cancelled) setError(explain(e));
      }
    })();
    return () => {
      cancelled = true;
      if (keep.current) return;
      stream?.getTracks().forEach((t) => t.stop());
      tap?.close();
    };
  }, [choice]);

  const pick = (kind: MediaDeviceKind, label: string, value: string, set: (id: string) => void) => (
    <label>{label}
      <select value={value || local?.stream.getTracks().find((t) => t.kind === kind.slice(0, 5))?.getSettings().deviceId || ''}
        onChange={(e) => set(e.currentTarget.value)}>
        {devices.filter((d) => d.kind === kind && d.deviceId).map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || label}</option>)}
      </select>
    </label>
  );
  const cam = local?.camera;

  return (
    <main class="green-room">
      <h1>Check your camera and sound</h1>
      <p>{props.title}. Nobody can see or hear you yet.</p>
      <div class="green-grid">
        <div class="tile">
          {local ? <Video stream={local.stream} muted mirror label="Your camera" /> : <p class="placeholder">{error ? 'No picture yet' : 'Starting your camera'}</p>}
          {cam && <p class="caption"><span>You</span><span class="mono" data-testid="resolution">{cam.width} × {cam.height}, {cam.fps} fps</span></p>}
        </div>
        <form onSubmit={(e) => {
          e.preventDefault();
          if (!local || entered) return;
          keep.current = true;
          setEntered(true);
          void local.tap.context.resume();
          props.onReady(local);
        }}>
          <Problem>{error}</Problem>
          {error && <button type="button" onClick={() => setChoice({ ...choice })}>Try again</button>}
          {pick('videoinput', 'Camera', choice.cameraId, (cameraId) => setChoice({ ...choice, cameraId }))}
          {pick('audioinput', 'Microphone', choice.micId, (micId) => setChoice({ ...choice, micId }))}
          {local && <Level tap={local.tap} />}
          <fieldset>
            <legend>Are you wearing headphones?</legend>
            <label class="inline"><input type="radio" name="hp" checked={choice.headphones} onChange={() => setChoice({ ...choice, headphones: true })} /> Yes</label>
            <label class="inline"><input type="radio" name="hp" checked={!choice.headphones} onChange={() => setChoice({ ...choice, headphones: false })} /> No</label>
            <p class="hint">{choice.headphones ? 'Your voice will be recorded exactly as your microphone hears it.'
              : 'That works, but headphones sound better. Without them, your microphone is filtered so it does not pick up the others.'}</p>
          </fieldset>
          <label>Picture quality
            <select value={choice.quality} onChange={(e) => setChoice({ ...choice, quality: e.currentTarget.value as Quality })}>
              <option value="best">The best your camera can do</option>
              <option value="1080">Up to 1080p</option>
              <option value="720">Up to 720p, for older computers</option>
            </select>
          </label>
          <button type="submit" class="primary" disabled={!local}>{local || error ? 'Enter the studio' : 'Starting your camera'}</button>
        </form>
      </div>
    </main>
  );
}

const quality = (p: { width: number; height: number; fps: number }) => (p.width ? `${p.width} × ${p.height}, ${p.fps} fps` : '');

function Timer({ startsAt, now }: { startsAt: number; now: () => number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 200);
    return () => clearInterval(id);
  }, []);
  const at = now() - startsAt;
  return at < 0
    ? <p class="countdown" role="status">Recording in {Math.ceil(-at / 1000)}</p>
    : <p class="rec"><span class="dot" aria-hidden="true" /> Recording <span class="mono">{clock(at)}</span></p>;
}

export function StudioRoom(props: { token: string; name: string; local: Local; invite?: string; onLeave: () => void }) {
  const client = useMemo(() => new StudioClient(props.token, props.name, props.local), []);
  const [s, setState] = useState(client.state);
  const [note, setNote] = useState('');
  const [seen, setSeen] = useState('');
  const uploads = useUploads();
  useEffect(() => {
    const off = client.subscribe(() => setState({ ...client.state }));
    if (import.meta.env.DEV) Object.assign(window, { studio: client });
    return () => {
      off();
      void client.leave();
    };
  }, []);

  // Start and Stop share a spot, so a double click on Stop must not begin a new recording.
  const [settling, setSettling] = useState(false);
  const [recorded, setRecorded] = useState(false);
  useEffect(() => {
    if (s.take) return () => {
      setSettling(true);
      setRecorded(true);
    };
    const id = setTimeout(() => setSettling(false), 1500);
    return () => clearTimeout(id);
  }, [s.take]);

  if (s.phase === 'closed') {
    return (
      <main class="narrow">
        <h1>{uploads.busy ? 'Nearly done' : 'You have left the studio'}</h1>
        {s.closedReason && <p>{s.closedReason}</p>}
        <p>{uploads.busy ? 'Your recording is still uploading. Keep this tab open until it finishes.' : uploads.blocked.length ? 'Part of your recording could not be uploaded. Save a copy before you close this tab, and tell your host.' : 'Everything you recorded is uploaded. You can close this tab.'}</p>
        <button type="button" onClick={props.onLeave}>{s.role === 'host' ? 'See your recordings' : 'Go back in'}</button>
      </main>
    );
  }

  const isHost = s.role === 'host';
  const caption = (p: Peer) => {
    const link = client.links.get(p.id);
    return (
      <p class="caption">
        <span>{p.name}{p.muted && ' (muted)'}</span>
        <span class="mono">{quality(p)}{p.pendingBytes > 0 && `, ${size(p.pendingBytes)} to upload`}</span>
        {link && link.state !== 'connected' && <span>{link.state === 'failed' ? 'You cannot see or hear each other. Recording still works' : 'Connecting'}</span>}
        {isHost && s.take && (s.risks.some((r) => r.id === p.id) ? <span class="warn">Recording at risk</span>
          : !p.recording ? <span class="warn">Not recording yet</span> : <span class="safe">Recorded safely</span>)}
        {isHost && p.weak && <span>Weak connection</span>}
        {isHost && p.role === 'guest' && <button type="button" class="quiet" onClick={async () => await ask(`Remove ${p.name}?`, 'What they have recorded still uploads. To stop them coming back, replace the invitation link on the session page.', 'Remove', 'Keep them here') && client.remove(p.id)}>Remove</button>}
      </p>
    );
  };
  const screens = [
    ...(client.screen ? [{ id: 'self', name: 'Your screen', stream: client.screen, own: true }] : []),
    ...s.peers.flatMap((p) => {
      const stream = client.links.get(p.id)?.screen;
      return stream ? [{ id: p.id, name: `${p.name}’s screen`, stream, own: false }] : [];
    }),
  ];
  const risky = s.risks.map((r) => r.id + r.code).join();
  const waiting = s.peers.filter((p) => p.pendingBytes > 0);

  return (
    <main class="studio">
      <header>
        <h1>{s.title || 'Connecting'}</h1>
        {s.take ? <Timer startsAt={s.take.startsAt} now={client.serverNow} /> : <p class="muted">Not recording</p>}
      </header>
      {s.phase === 'reconnecting' && <p class="notice" role="status">The connection dropped. {s.recording && 'You are still being recorded, so carry on. '}Reconnecting.</p>}
      {s.risks.length > 0 && risky !== seen && (
        <div class="pause" role="alert">
          <h2>Pause the conversation</h2>
          {s.risks.map((r) => {
            const { what, fix } = describeRisk(r, r.id === s.selfId);
            return <p key={r.id}><strong>{what}</strong> {fix}</p>;
          })}
          <p>Leave the recording on. This moment is marked, so you can cut it out later.</p>
          <div><button type="button" onClick={() => setSeen(risky)}>Carry on anyway</button></div>
        </div>
      )}
      {s.error && <div class="notice" role="alert"><p>{s.error}</p><button type="button" class="quiet" onClick={client.clearError}>Dismiss</button></div>}
      <div class={screens.length ? `grid sharing s${screens.length}` : `grid n${Math.min(6, 1 + s.peers.length)}`}
        style={screens.length ? `--rows: ${Math.max(3, 1 + s.peers.length)}` : ''}>
        {screens.map((v) => <div class="tile shared" key={`screen-${v.id}`}><Video stream={v.stream} muted={v.own} fit label={v.name} /><p class="caption"><span>{v.name}</span></p></div>)}
        <div class="tile">
          <Video stream={props.local.stream} muted mirror label="Your camera" />
          <p class="caption"><span>You{s.muted && ' (muted)'}</span><span class="mono">{quality(props.local.camera)}</span></p>
        </div>
        {s.peers.map((p) => (
          <div class="tile" key={p.id} data-testid="peer"><Video stream={client.links.get(p.id)?.camera ?? null} label={`${p.name}’s camera`} />{caption(p)}</div>
        ))}
      </div>
      {!s.peers.length && !recorded && <p class="muted">{isHost ? 'Nobody else is here yet. Copy the invitation and send it to your guests.' : 'Your host is not here yet. Stay on this page and they will appear.'}</p>}
      {!isHost && recorded && !s.take && !uploads.busy && !uploads.blocked.length && <p role="status">Your recording is uploaded. You can leave whenever your host is ready.</p>}
      {s.take && s.marked.length > 0 && <p class="muted" role="status">Marked “{s.marked.at(-1)!.label}” at <span class="mono">{clock(s.marked.at(-1)!.at)}</span></p>}
      {isHost && !s.take && waiting.length > 0 && <p class="muted">Still uploading: {waiting.map((p) => p.name).join(', ')}. Ask them to keep the tab open.</p>}
      <footer>
        <button type="button" aria-pressed={s.muted} onClick={client.toggleMute}>{s.muted ? 'Unmute' : 'Mute'}</button>
        {'getDisplayMedia' in navigator.mediaDevices && <button type="button" aria-pressed={s.sharing} onClick={client.shareScreen}>{s.sharing ? 'Stop sharing' : 'Share screen'}</button>}
        <button type="button" onClick={async () => {
          if (!s.take || await ask('Leave while recording?', isHost ? 'Your own recording stops. Everyone else is still recorded until you stop the recording.' : 'Your recording stops now. You can come back in with the same link.', 'Leave', 'Stay')) void client.leave();
        }}>Leave</button>
        {isHost && props.invite && <CopyButton text={props.invite}>Copy invitation</CopyButton>}
        <span class="gap" />
        {isHost && (s.take ? (
          <>
            <form class="mark" onSubmit={(e) => {
              e.preventDefault();
              client.mark(note);
              setNote('');
            }}>
              <input aria-label="Note for this moment" placeholder="Note (optional)" value={note} onInput={(e) => setNote(e.currentTarget.value)} maxLength={200} />
              <button type="submit">Mark this moment</button>
            </form>
            <button type="button" class="record" onClick={client.stop}>Stop recording</button>
          </>
        ) : <button type="button" class="record" disabled={s.phase !== 'live' || settling} onClick={client.start}>Start recording</button>)}
      </footer>
    </main>
  );
}
