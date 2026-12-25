/**
 * Every piece of a recording is written to this browser's own disk before
 * anything else happens to it. A lost connection, a closed tab or a crash
 * then costs at most the last couple of seconds.
 */
export interface LocalTrack {
  id: string; participantId: string; token: string; takeId: string; person: string;
  kind: 'camera' | 'mic' | 'screen'; mime: string; startedAt: number;
  width?: number; height?: number; fps?: number; sampleRate?: number; processedAudio?: boolean;
  marks: [number, number][];
  /** Set when recording ended cleanly. After a crash the count of stored pieces is used. */
  totalChunks: number | null;
}
export interface LocalChunk { trackId: string; seq: number; blob: Blob }

let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('recording-studio', 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore('tracks', { keyPath: 'id' });
      req.result.createObjectStore('chunks', { keyPath: ['trackId', 'seq'] });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      opening = null;
      reject(req.error ?? new Error('This browser will not let the studio store recordings.'));
    };
  }));
}

async function tx<T>(stores: string[], mode: IDBTransactionMode, work: (t: IDBTransaction) => IDBRequest | void): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    // Strict: resolve only when the operating system has the data, not just the browser.
    const t = db.transaction(stores, mode, { durability: mode === 'readwrite' ? 'strict' : 'default' });
    const req = work(t);
    t.oncomplete = () => resolve(req?.result as T);
    t.onerror = t.onabort = () => reject(t.error ?? new Error('Could not save to this computer.'));
  });
}

const range = (trackId: string) => IDBKeyRange.bound([trackId, 0], [trackId, Infinity]);

export const store = {
  tracks: () => tx<LocalTrack[]>(['tracks'], 'readonly', (t) => t.objectStore('tracks').getAll()),
  track: (id: string) => tx<LocalTrack | undefined>(['tracks'], 'readonly', (t) => t.objectStore('tracks').get(id)),
  saveTrack: (track: LocalTrack) => tx<unknown>(['tracks'], 'readwrite', (t) => t.objectStore('tracks').put(track)),
  addChunk: (chunk: LocalChunk) => tx<unknown>(['chunks'], 'readwrite', (t) => t.objectStore('chunks').put(chunk)),
  chunk: (trackId: string, seq: number) => tx<LocalChunk | undefined>(['chunks'], 'readonly', (t) => t.objectStore('chunks').get([trackId, seq])),
  /** Which pieces are stored, without loading them. */
  chunkSeqs: async (trackId: string) =>
    (await tx<IDBValidKey[]>(['chunks'], 'readonly', (t) => t.objectStore('chunks').getAllKeys(range(trackId)))).map((k) => (k as [string, number])[1]),
  dropChunk: (trackId: string, seq: number) => tx<void>(['chunks'], 'readwrite', (t) => void t.objectStore('chunks').delete([trackId, seq])),
  blob: async (trackId: string, mime: string) =>
    new Blob((await tx<LocalChunk[]>(['chunks'], 'readonly', (t) => t.objectStore('chunks').getAll(range(trackId)))).map((c) => c.blob), { type: mime }),
  dropTrack: (id: string) =>
    tx<void>(['tracks', 'chunks'], 'readwrite', (t) => {
      t.objectStore('chunks').delete(range(id));
      t.objectStore('tracks').delete(id);
    }),
};
