export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export async function api<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
  const raw = body instanceof Blob;
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: {
        ...(body !== undefined && !raw && { 'content-type': 'application/json' }),
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'Cannot reach the studio. Check your connection.');
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? `The server answered with an error (${res.status}).`);
  return data;
}

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface TrackView {
  id: string; person: string; kind: 'camera' | 'mic' | 'screen'; status: 'receiving' | 'uploaded' | 'ready' | 'failed'; error: string | null;
  width: number | null; height: number | null; fps: number | null; chunks: number; totalChunks: number | null; bytes: number;
}
export interface TakeView {
  id: string; number: number; startedAt: number; stoppedAt: number | null; downloadedAt: number | null; packStatus: 'waiting' | 'building' | 'ready' | 'failed';
  transcriptStatus: 'working' | 'ready' | 'failed' | null; transcriptError: string | null;
  renderStatus: 'working' | 'ready' | 'failed' | null; renderError: string | null; renderProgress: string | null;
  episodes: { name: string; draft: boolean; bytes: number; madeAt: number }[];
  packError: string | null; files: { path: string; bytes: number }[]; markers: { at: number; label: string }[]; tracks: TrackView[];
}
export interface SessionView { id: string; title: string; createdAt: number; guestUrl: string; consent: string; agreed: { name: string; at: number; wording: string }[]; takes: TakeView[] }

export const size = (bytes: number) =>
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : bytes >= 1e6 ? `${Math.round(bytes / 1e6)} MB` : `${Math.max(bytes ? 1 : 0, Math.round(bytes / 1e3))} KB`;
export const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor(s / 60) % 60).padStart(2, '0');
  return `${h ? `${h}:` : ''}${mm}:${String(s % 60).padStart(2, '0')}`;
};
