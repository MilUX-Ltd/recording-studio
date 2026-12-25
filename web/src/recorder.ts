import { type Camera, type MicTap, videoBitrate } from './media.ts';
import { type LocalTrack, store } from './store.ts';
import { uploader } from './uploader.ts';

const CHUNK_MS = 2000;

export interface Who { participantId: string; token: string; takeId: string; person: string }
export interface Recording { kind: LocalTrack['kind']; stop(): Promise<void>; /** When this computer last stored a piece. */ savedAt(): number; /** When the recorded sound was last anything but silence. */ heardAt?(): number; /** When this computer was last seen to be losing sound. */ lostAt?(): number }

const newTrackId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

class TrackWriter {
  private seq = 0;
  savedAt = performance.now();
  private tail: Promise<void>;
  readonly track: LocalTrack;
  private readonly onError: (m: string) => void;
  constructor(track: LocalTrack, onError: (m: string) => void) {
    this.track = track;
    this.onError = onError;
    // Whatever the disk says, the upload begins. A piece that cannot be stored can still be sent.
    this.tail = store.saveTrack(track).then(() => {}, () => this.failed()).then(() => uploader.begin(track));
  }
  private failed() {
    this.onError('Your computer cannot save the recording. It may be out of disk space, or this may be a private window. Tell your host and keep this page open.');
  }
  write(data: Blob | Uint8Array<ArrayBuffer>) {
    if (!(data instanceof Blob ? data.size : data.byteLength)) return;
    // Read at once, because when a browser runs out of room the blobs it has already handed over can become unreadable.
    const ready = data instanceof Blob ? data.arrayBuffer().then((b) => new Uint8Array(b), () => null) : data;
    // Nothing in here may throw, or every later piece would be skipped.
    this.tail = this.tail.then(async () => {
      const bytes = await ready;
      // The browser could not keep it. The pieces on both sides still play.
      if (!bytes) return this.failed();
      const chunk = { trackId: this.track.id, seq: this.seq++, bytes };
      try {
        await store.addChunk(chunk).catch(async () => {
          await uploader.freeSpace();
          await store.addChunk(chunk);
        });
        this.savedAt = performance.now();
      } catch {
        store.hold(chunk);
        this.failed();
      }
      uploader.add(chunk.trackId, chunk.seq, bytes.byteLength);
    });
  }
  async close() {
    await this.tail;
    this.track.totalChunks = this.seq;
    await store.saveTrack(this.track).catch(() => this.failed());
    uploader.finish(this.track);
  }
}

export function recordVideo(
  who: Who, kind: 'camera' | 'screen', stream: MediaStream, cam: Camera, mime: string, serverNow: () => number, onError: (m: string) => void,
): Recording {
  const rec = new MediaRecorder(stream, {
    mimeType: mime, videoBitsPerSecond: videoBitrate(cam), audioBitsPerSecond: 192_000,
    // Regular key frames make cutting quick, and limit what a crash can cost when the format is MP4.
    videoKeyFrameIntervalDuration: CHUNK_MS,
  } as MediaRecorderOptions);
  const writer = new TrackWriter({
    ...who, id: newTrackId(), kind, mime: rec.mimeType || mime, startedAt: serverNow(),
    width: cam.width, height: cam.height, fps: cam.fps, marks: [], totalChunks: null,
  }, onError);
  rec.ondataavailable = (e) => writer.write(e.data);
  const stopped = new Promise<void>((resolve) => {
    rec.onstop = () => resolve();
    rec.onerror = () => {
      onError(kind === 'camera' ? 'Your camera stopped recording. Your sound is still being recorded. Tell your host.' : 'Your screen stopped recording. Share it again to carry on.');
      resolve();
    };
  }).then(() => writer.close());
  rec.start(CHUNK_MS);
  return {
    kind, savedAt: () => writer.savedAt,
    stop: () => {
      if (rec.state !== 'inactive') rec.stop();
      return stopped;
    },
  };
}

/** Uncompressed 24-bit sound, straight from the microphone. */
export async function recordMic(
  who: Who, tap: MicTap, processedAudio: boolean, serverNow: () => number, onError: (m: string) => void,
): Promise<Recording> {
  await tap.ready;
  const node = new AudioWorkletNode(tap.context, 'pcm-tap', { numberOfOutputs: 0 });
  const rate = tap.context.sampleRate;
  const writer = new TrackWriter({
    ...who, id: newTrackId(), kind: 'mic', mime: 'audio/x-s24le', startedAt: serverNow(), sampleRate: rate, processedAudio, marks: [], totalChunks: null,
  }, onError);
  let total = 0;
  let parts: Uint8Array<ArrayBuffer>[] = [];
  let held = 0;
  let heardAt = performance.now();
  const flush = () => {
    const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) {
      all.set(p, at);
      at += p.length;
    }
    writer.write(all);
    parts = [];
    held = 0;
  };
  // How far the sound has fallen behind the clock. A late delivery recovers within a few pieces. Lost sound does not.
  let lostAt = -Infinity;
  const behind: number[] = [];
  const noteLoss = () => {
    behind.push(performance.now() - (total / rate) * 1000);
    if (behind.length > 15) behind.shift();
    if (behind.length === 15 && Math.min(...behind.slice(10)) - Math.min(...behind.slice(0, 5)) > 100) lostAt = performance.now();
  };
  let done!: () => void;
  const finished = new Promise<void>((r) => (done = r));
  node.port.onmessage = (e: MessageEvent<{ samples: Float32Array; last: boolean }>) => {
    const { samples, last } = e.data;
    total += samples.length;
    held += samples.length;
    if (samples.some((v) => Math.abs(v) > 1e-5)) heardAt = performance.now();
    parts.push(toS24(samples));
    if (held >= (rate * CHUNK_MS) / 1000 || last) {
      if (!last) {
        writer.track.marks.push([total, serverNow()]);
        noteLoss();
        // So that a recording rescued after a crash still lines up.
        if (writer.track.marks.length % 10 === 0) void store.saveTrack(writer.track).catch(() => {});
      }
      flush();
    }
    if (last) done();
  };
  tap.source.connect(node);
  return {
    kind: 'mic', savedAt: () => writer.savedAt, heardAt: () => heardAt, lostAt: () => lostAt,
    stop: async () => {
      node.port.postMessage('stop');
      // If the audio thread has died it will never answer; keep what we have.
      await Promise.race([finished, new Promise((r) => setTimeout(r, 2000))]);
      if (parts.length) flush();
      tap.source.disconnect(node);
      await writer.close();
    },
  };
}

export function toS24(samples: Float32Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(samples.length * 3);
  for (let i = 0, o = 0; i < samples.length; i++) {
    const v = Math.max(-8_388_608, Math.min(8_388_607, Math.round(samples[i]! * 8_388_608)));
    out[o++] = v & 255;
    out[o++] = (v >> 8) & 255;
    out[o++] = (v >> 16) & 255;
  }
  return out;
}
