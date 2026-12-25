import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ClockMark, TrackKind, TrackStatus } from './types.ts';

// Each entry runs once, in order. Never edit a released entry; add another.
const MIGRATIONS = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE hosts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE logins (
    token_hash TEXT PRIMARY KEY, host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY, host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE,
    title TEXT NOT NULL, guest_token TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL
  );
  CREATE TABLE participants (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('host','guest')), name TEXT NOT NULL,
    token_hash TEXT NOT NULL UNIQUE, consent_at INTEGER, removed_at INTEGER, created_at INTEGER NOT NULL
  );
  CREATE TABLE takes (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    number INTEGER NOT NULL, started_at INTEGER NOT NULL, stopped_at INTEGER,
    pack_status TEXT NOT NULL DEFAULT 'waiting', pack_error TEXT, UNIQUE (session_id, number)
  );
  CREATE TABLE markers (
    id TEXT PRIMARY KEY, take_id TEXT NOT NULL REFERENCES takes(id) ON DELETE CASCADE,
    at REAL NOT NULL, label TEXT NOT NULL
  );
  CREATE TABLE tracks (
    id TEXT PRIMARY KEY, take_id TEXT NOT NULL REFERENCES takes(id) ON DELETE CASCADE,
    participant_id TEXT NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('camera','mic','screen')), mime TEXT NOT NULL,
    width INTEGER, height INTEGER, fps REAL, sample_rate INTEGER, processed_audio INTEGER,
    started_at REAL NOT NULL, marks TEXT NOT NULL DEFAULT '[]', total_chunks INTEGER,
    status TEXT NOT NULL DEFAULT 'receiving', error TEXT, file TEXT, probe TEXT, created_at INTEGER NOT NULL
  );
  CREATE TABLE chunks (
    track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL, bytes INTEGER NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY (track_id, seq)
  ) WITHOUT ROWID;
  CREATE INDEX tracks_take ON tracks(take_id);
  CREATE INDEX participants_session ON participants(session_id);
  `,
  `
  ALTER TABLE takes ADD COLUMN transcript_status TEXT;
  ALTER TABLE takes ADD COLUMN transcript_error TEXT;
  `,
  `
  ALTER TABLE takes ADD COLUMN render_status TEXT;
  ALTER TABLE takes ADD COLUMN render_error TEXT;
  ALTER TABLE sessions ADD COLUMN consent TEXT;
  ALTER TABLE participants ADD COLUMN consent TEXT;
  CREATE TABLE ai_tools (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE ai_codes (
    code_hash TEXT PRIMARY KEY, tool_id TEXT NOT NULL REFERENCES ai_tools(id) ON DELETE CASCADE,
    host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE, redirect_uri TEXT NOT NULL, challenge TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE ai_grants (
    id TEXT PRIMARY KEY, tool_id TEXT NOT NULL REFERENCES ai_tools(id) ON DELETE CASCADE,
    host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE, created_at INTEGER NOT NULL, used_at INTEGER NOT NULL,
    access_hash TEXT NOT NULL UNIQUE, access_expires_at INTEGER NOT NULL,
    refresh_hash TEXT NOT NULL UNIQUE, refreshed_at INTEGER NOT NULL, old_refresh_hash TEXT
  );
  `,
  `
  ALTER TABLE hosts ADD COLUMN owner INTEGER NOT NULL DEFAULT 0;
  UPDATE hosts SET owner = 1 WHERE id = (SELECT id FROM hosts ORDER BY created_at, rowid LIMIT 1);
  CREATE TABLE host_invites (
    token_hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, host_id TEXT REFERENCES hosts(id) ON DELETE CASCADE,
    note TEXT NOT NULL, expires_at INTEGER NOT NULL
  );
  ALTER TABLE takes ADD COLUMN downloaded_at INTEGER;
  `,
  `
  ALTER TABLE tracks ADD COLUMN cut_short INTEGER NOT NULL DEFAULT 0;
  `,
];

export interface HostRow { id: string; name: string; email: string; password_hash: string; created_at: number; owner: 0 | 1 }
export interface SessionRow { id: string; host_id: string; title: string; guest_token: string; created_at: number; consent: string | null }
export interface ParticipantRow {
  id: string; session_id: string; role: 'host' | 'guest'; name: string; token_hash: string;
  consent_at: number | null; removed_at: number | null; created_at: number;
  /** The exact words this person agreed to. */
  consent: string | null;
}
export interface TakeRow {
  id: string; session_id: string; number: number; started_at: number; stopped_at: number | null; transcript_status: 'working' | 'ready' | 'failed' | null; transcript_error: string | null;
  render_status: 'working' | 'ready' | 'failed' | null; render_error: string | null;
  pack_status: 'waiting' | 'building' | 'ready' | 'failed'; pack_error: string | null;
  /** When everything was last sent to the host in full. Null again once something new is made. */
  downloaded_at: number | null;
}
export interface TrackRow {
  id: string; take_id: string; participant_id: string; kind: TrackKind; mime: string;
  width: number | null; height: number | null; fps: number | null; sample_rate: number | null;
  processed_audio: number | null; started_at: number; marks: string; total_chunks: number | null;
  status: TrackStatus; error: string | null; file: string | null; probe: string | null; created_at: number;
  /** The host went ahead without the rest. The pieces are kept, in case the guest comes back with it. */
  cut_short: number;
}
export interface MarkerRow { id: string; take_id: string; at: number; label: string }

type Param = string | number | null;

export class Db {
  readonly raw: DatabaseSync;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.raw = new DatabaseSync(join(dataDir, 'studio.db'));
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    const { user_version: at } = this.raw.prepare('PRAGMA user_version').get() as { user_version: number };
    for (let v = at; v < MIGRATIONS.length; v++) {
      this.tx(() => {
        this.raw.exec(MIGRATIONS[v]!);
        this.raw.exec(`PRAGMA user_version = ${v + 1}`);
      });
    }
  }

  get<T>(sql: string, ...params: Param[]): T | undefined {
    return this.raw.prepare(sql).get(...params) as T | undefined;
  }
  all<T>(sql: string, ...params: Param[]): T[] {
    return this.raw.prepare(sql).all(...params) as T[];
  }
  run(sql: string, ...params: Param[]): number {
    return Number(this.raw.prepare(sql).run(...params).changes);
  }
  tx<T>(fn: () => T): T {
    this.raw.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      this.raw.exec('COMMIT');
      return out;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }
  /** A choice made in Settings. */
  setting(key: string): string | undefined {
    return this.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)?.value;
  }
  set(key: string, value: string) {
    this.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value);
  }
  /** A value created on first use and kept, such as the signing key. */
  secret(key: string, make: () => string): string {
    this.run('INSERT OR IGNORE INTO meta (key, value) VALUES (?, ?)', key, make());
    return this.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)!.value;
  }
  marks(track: TrackRow): ClockMark[] {
    return JSON.parse(track.marks) as ClockMark[];
  }
  close() {
    this.raw.close();
  }
}
