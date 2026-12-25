export type Quality = 'best' | '1080' | '720';
export interface Choice { cameraId: string; micId: string; headphones: boolean; quality: Quality }
export interface Camera { width: number; height: number; fps: number }

const HEIGHTS: Record<Quality, number> = { best: 2160, 1080: 1080, 720: 720 };

/** With headphones there is no echo to remove, so the microphone is left completely untouched. */
const audio = (c: Choice): MediaTrackConstraints => ({
  ...(c.micId && { deviceId: { exact: c.micId } }),
  echoCancellation: !c.headphones, noiseSuppression: !c.headphones, autoGainControl: false,
  channelCount: { ideal: 1 }, sampleRate: { ideal: 48_000 },
});

export async function openMedia(c: Choice): Promise<MediaStream> {
  const height = HEIGHTS[c.quality];
  const video = (fps: ConstrainDouble): MediaTrackConstraints => ({
    ...(c.cameraId && { deviceId: { exact: c.cameraId } }), width: { ideal: (height * 16) / 9 }, height: { ideal: height }, frameRate: fps,
  });
  try {
    // Some webcams offer their top resolution only at a handful of frames a second. Ask for motion first.
    return await navigator.mediaDevices.getUserMedia({ audio: audio(c), video: video({ ideal: 30, min: 24 }) });
  } catch (e) {
    if (!(e instanceof DOMException) || e.name !== 'OverconstrainedError') throw e;
    return navigator.mediaDevices.getUserMedia({ audio: audio(c), video: video({ ideal: 30 }) });
  }
}

export function explain(e: unknown): string {
  switch (e instanceof DOMException ? e.name : '') {
    case 'NotAllowedError':
      return 'Your browser is blocking the camera or microphone. Select the icon beside the address bar, allow both, then try again. On a Mac, also check System Settings, Privacy and Security.';
    case 'NotFoundError':
      return 'No camera or microphone was found. Plug one in, then try again.';
    case 'NotReadableError':
      return 'Another app is using your camera or microphone. Close it, then try again.';
    case 'OverconstrainedError':
      return 'That camera or microphone is no longer connected. Choose another.';
    default:
      return e instanceof Error ? e.message : String(e);
  }
}

export function describeCamera(stream: MediaStream): Camera {
  const s = stream.getVideoTracks()[0]?.getSettings() ?? {};
  return { width: s.width ?? 0, height: s.height ?? 0, fps: Math.round(s.frameRate ?? 0) };
}

/** Generous rates: this copy is the master, and editing will compress it again. */
export function videoBitrate(cam: Camera): number {
  const base = cam.height >= 2000 ? 28e6 : cam.height >= 1400 ? 18e6 : cam.height >= 1000 ? 12e6 : cam.height >= 700 ? 7e6 : 4e6;
  return cam.fps > 40 ? base * 1.5 : base;
}

/**
 * H.264 comes first because computers encode it in hardware. In software, 4K would drop frames.
 * Matroska comes before MP4 because Chrome releases it every two seconds. It holds MP4 back until
 * the next key frame, so a crash would lose more. The server turns it into MP4 afterwards.
 */
const FORMATS = [
  'video/x-matroska;codecs=avc1.640034,opus', 'video/x-matroska;codecs=avc1.640033,opus',
  'video/mp4;codecs=avc1.640034,mp4a.40.2', 'video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4;codecs=avc1.640033,opus',
  'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4',
];

/** Browsers sometimes claim a format and then fail with a real camera, so record a second and see. */
export async function pickFormat(stream: MediaStream, cam: Camera): Promise<string> {
  for (const mimeType of FORMATS) {
    if (!MediaRecorder.isTypeSupported(mimeType)) continue;
    const works = await new Promise<boolean>((resolve) => {
      try {
        const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: videoBitrate(cam) });
        let bytes = 0;
        rec.ondataavailable = (e) => (bytes += e.data.size);
        rec.onerror = () => resolve(false);
        rec.onstop = () => resolve(bytes > 1000);
        rec.start();
        setTimeout(() => rec.state !== 'inactive' && rec.stop(), 1000);
      } catch {
        resolve(false);
      }
    });
    if (works) return mimeType;
    if (stream.getTracks().some((t) => t.readyState === 'ended')) break;
  }
  throw new Error('This browser cannot record video. Use an up-to-date version of Chrome.');
}

/** One audio graph per microphone, shared by the level meter and the recorder. */
export class MicTap {
  readonly context: AudioContext;
  readonly source: MediaStreamAudioSourceNode;
  private readonly analyser: AnalyserNode;
  private readonly buffer: Float32Array<ArrayBuffer>;
  readonly ready: Promise<void>;
  constructor(stream: MediaStream) {
    this.context = new AudioContext({ sampleRate: 48_000, latencyHint: 'playback' });
    this.source = this.context.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = 2048;
    this.buffer = new Float32Array(this.analyser.fftSize);
    this.source.connect(this.analyser);
    this.ready = this.context.audioWorklet.addModule('/pcm-worklet.js');
    void this.context.resume();
  }
  /** Peak level from 0 to 1. */
  level(): number {
    this.analyser.getFloatTimeDomainData(this.buffer);
    let peak = 0;
    for (const v of this.buffer) peak = Math.max(peak, Math.abs(v));
    return peak;
  }
  close() {
    void this.context.close();
  }
}
