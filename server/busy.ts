// Is it safe to turn the studio off? Exit 0 for yes, 1 for not yet. deploy/studio.sh asks this before it stops anything.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { loadConfig } from './config.ts';

/** What would be interrupted, in words for the person at the keyboard. Only reads, so it is safe beside a running studio. */
export function busy(dataDir: string): string[] {
  const file = join(dataDir, 'studio.db');
  if (!existsSync(file)) return [];
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const takes = db.prepare('SELECT t.*, s.title FROM takes t JOIN sessions s ON s.id = t.session_id ORDER BY t.started_at').all();
    const late = db.prepare("SELECT DISTINCT p.name FROM tracks k JOIN participants p ON p.id = k.participant_id WHERE k.take_id = ? AND k.status = 'receiving'");
    return takes.flatMap((t) => {
      // Titles and names are typed by people, so nothing in them may move the cursor or colour the terminal.
      const plain = (v: unknown) => String(v).replace(/\p{C}/gu, '');
      const name = `"${plain(t.title)}", recording ${t.number}`;
      const waiting = late.all(t.id!).map((p) => plain(p.name));
      const why: string[] = [];
      if (!t.stopped_at) why.push(`${name}, is still recording.`);
      else if (waiting.length) why.push(`${name}, is waiting for uploads from ${waiting.join(', ')}.`);
      else if (t.pack_status === 'waiting' || t.pack_status === 'building') why.push(`${name}, is being prepared.`);
      if (t.transcript_status === 'working') why.push(`${name}, is being transcribed.`);
      if (t.render_status === 'working') why.push(`${name}, has an episode being made.`);
      return why;
    });
  } finally {
    db.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const why = busy(loadConfig().dataDir);
  console.log(why.length ? `Not safe to turn off yet:\n${why.map((w) => `- ${w}`).join('\n')}` : 'Safe to turn off. Nothing is recording, uploading or being made.');
  process.exitCode = why.length ? 1 : 0;
}
