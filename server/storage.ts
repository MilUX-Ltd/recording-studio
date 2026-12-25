import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, rename, rm, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

export class Storage {
  private readonly dataDir: string;
  constructor(dataDir: string) {
    this.dataDir = dataDir;
  }
  sessionDir(sessionId: string) {
    return join(this.dataDir, 'sessions', sessionId);
  }
  packDir(sessionId: string, takeId: string) {
    return join(this.sessionDir(sessionId), takeId, 'pack');
  }
  partsDir(sessionId: string, takeId: string, trackId: string) {
    return join(this.sessionDir(sessionId), takeId, 'parts', trackId);
  }
  partFile(dir: string, seq: number) {
    return join(dir, `${String(seq).padStart(7, '0')}.part`);
  }

  /** The browser deletes its copy once we answer, so the bytes must be on disk before we do. */
  async writePart(dir: string, seq: number, body: Buffer): Promise<void> {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const target = this.partFile(dir, seq);
    const tmp = `${target}.${process.hrtime.bigint()}.tmp`;
    const fh = await open(tmp, 'w', 0o600);
    try {
      await fh.writeFile(body);
      await fh.sync();
    } finally {
      await fh.close();
    }
    await rename(tmp, target);
    const dh = await open(dir, 'r');
    try {
      await dh.sync();
    } finally {
      await dh.close();
    }
  }

  async joinParts(dir: string, count: number, target: string): Promise<void> {
    const out = createWriteStream(target, { mode: 0o600 });
    const self = this;
    await pipeline(async function* () {
      for (let seq = 0; seq < count; seq++) yield* createReadStream(self.partFile(dir, seq));
    }, out);
  }

  async remove(path: string) {
    await rm(path, { recursive: true, force: true });
  }

  async freeBytes(): Promise<number> {
    await mkdir(this.dataDir, { recursive: true });
    const s = await statfs(this.dataDir);
    return s.bavail * s.bsize;
  }
}

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
