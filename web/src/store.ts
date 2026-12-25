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
export interface Chunk { trackId: string; seq: number; bytes: Uint8Array<ArrayBuffer> }
interface LocalChunk { trackId: string; seq: number; blob: Blob }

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

/**
 * Pieces the disk would not take, kept in memory until they are uploaded. They are lost if the tab closes, so the host is told.
 * A private window refuses at about 1 GB, whatever it says it has. They are bytes, not blobs, because Chrome keeps blobs in the same
 * place that has just filled up, and then cannot read them back.
 */
const held = new Map<string, Chunk>();
const heldKey = (trackId: string, seq: number) => `${trackId} ${seq}`;
const heldOf = (trackId: string) => [...held.values()].filter((c) => c.trackId === trackId);

const range = (trackId: string) => IDBKeyRange.bound([trackId, 0], [trackId, Infinity]);

export const store = {
  tracks: () => tx<LocalTrack[]>(['tracks'], 'readonly', (t) => t.objectStore('tracks').getAll()),
  track: (id: string) => tx<LocalTrack | undefined>(['tracks'], 'readonly', (t) => t.objectStore('tracks').get(id)),
  saveTrack: (track: LocalTrack) => tx<unknown>(['tracks'], 'readwrite', (t) => t.objectStore('tracks').put(track)),
  /** Reads the piece back before it counts as saved. A browser that is out of room can report success and keep something unreadable. */
  addChunk: async ({ trackId, seq, bytes }: Chunk) => {
    await tx<unknown>(['chunks'], 'readwrite', (t) => t.objectStore('chunks').put({ trackId, seq, blob: new Blob([bytes]) } satisfies LocalChunk));
    const kept = await tx<LocalChunk | undefined>(['chunks'], 'readonly', (t) => t.objectStore('chunks').get([trackId, seq]));
    if ((await kept?.blob.arrayBuffer())?.byteLength !== bytes.byteLength) throw new Error('Could not save to this computer.');
  },
  hold: (chunk: Chunk) => void held.set(heldKey(chunk.trackId, chunk.seq), chunk),
  /** One piece's bytes, or undefined if it is not here. */
  chunk: async (trackId: string, seq: number): Promise<ArrayBuffer | undefined> => held.get(heldKey(trackId, seq))?.bytes.buffer
    ?? (await tx<LocalChunk | undefined>(['chunks'], 'readonly', (t) => t.objectStore('chunks').get([trackId, seq])))?.blob.arrayBuffer(),
  /** Which pieces are stored, without loading them. */
  chunkSeqs: async (trackId: string) =>
    [...(await tx<IDBValidKey[]>(['chunks'], 'readonly', (t) => t.objectStore('chunks').getAllKeys(range(trackId)))).map((k) => (k as [string, number])[1]),
      ...heldOf(trackId).map((c) => c.seq)],
  dropChunks: async (trackId: string, seqs: number[]) => {
    for (const seq of seqs) held.delete(heldKey(trackId, seq));
    await tx<void>(['chunks'], 'readwrite', (t) => seqs.forEach((seq) => t.objectStore('chunks').delete([trackId, seq])));
  },
  blob: async (trackId: string, mime: string) =>
    new Blob([...await tx<LocalChunk[]>(['chunks'], 'readonly', (t) => t.objectStore('chunks').getAll(range(trackId))), ...heldOf(trackId)]
      .sort((a, b) => a.seq - b.seq).map((c) => ('blob' in c ? c.blob : c.bytes)), { type: mime }),
  dropTrack: (id: string) => {
    for (const c of heldOf(id)) held.delete(heldKey(id, c.seq));
    return tx<void>(['tracks', 'chunks'], 'readwrite', (t) => {
      t.objectStore('chunks').delete(range(id));
      t.objectStore('tracks').delete(id);
    });
  },
};
