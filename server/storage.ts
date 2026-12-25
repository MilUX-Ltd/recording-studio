import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, open, readFile, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';

const MARK = '.recording-studio';

export class Storage {
  private readonly root: string;
  /** Written into the recordings folder, so that an unplugged disk or a NAS that is not connected is not mistaken for an empty one. */
  private readonly mark: string;
  constructor(root: string, mark: string) {
    this.root = root;
    this.mark = mark;
  }

  /** Takes on an empty folder, or checks that it is the one we know. Never takes over another studio's. */
  async open(isNew: boolean) {
    if (!isNew || existsSync(join(this.root, MARK))) return this.check();
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    await writeFile(join(this.root, MARK), `${this.mark}\n`, { mode: 0o600 });
    return true;
  }
  async check(): Promise<boolean> {
    return (await readFile(join(this.root, MARK), 'utf8').catch(() => '')).trim() === this.mark;
  }
  sessionDir(sessionId: string) {
    return join(this.root, 'sessions', sessionId);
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
    } catch (e) {
      // Some network shares cannot do this for a folder. The file itself is already flushed.
      if (!['EINVAL', 'ENOTSUP', 'EPERM', 'EBADF', 'ENOSYS'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
    } finally {
      await dh.close();
    }
  }

  /** A track's pieces end to end, without writing a joined copy: an hour of 4K is 13 GB. */
  joined(dir: string, count: number): Readable {
    const self = this;
    return Readable.from((async function* () {
      for (let seq = 0; seq < count; seq++) yield* createReadStream(self.partFile(dir, seq));
    })(), { objectMode: false });
  }

  async remove(path: string) {
    await rm(path, { recursive: true, force: true });
  }

  /** Everything a session or recording takes up. */
  async sizeOf(dir: string): Promise<number> {
    let total = 0;
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const path = join(dir, e.name);
      total += e.isDirectory() ? await this.sizeOf(path) : await stat(path).then((s) => s.size, () => 0);
    }
    return total;
  }
  takeDir(sessionId: string, takeId: string) {
    return join(this.sessionDir(sessionId), takeId);
  }

  async freeBytes(): Promise<number> {
    const s = await statfs(this.root);
    return s.bavail * s.bsize;
  }
}

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
