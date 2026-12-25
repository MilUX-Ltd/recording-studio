// Adds a host, or resets a password: npm run host -- set "Name" name@example.com
import { randomBytes } from 'node:crypto';
import { hashPassword, newId } from './auth.ts';
import { loadConfig } from './config.ts';
import { Db } from './db.ts';

const [command, name, email] = process.argv.slice(2);
if (command !== 'set' || !name || !email) {
  console.error('Usage: npm run host -- set "Name" name@example.com\nAdds a host, or gives an existing host a new password.');
  process.exit(1);
}
const db = new Db(loadConfig().dataDir);
const password = randomBytes(12).toString('base64url');
const hash = await hashPassword(password);
db.run(
  `INSERT INTO hosts VALUES (?, ?, ?, ?, ?)
   ON CONFLICT (email) DO UPDATE SET name = excluded.name, password_hash = excluded.password_hash`, newId(), name, email, hash, Date.now());
// A new password may mean that someone else had the old one, so everything it opened is closed.
const { id } = db.get<{ id: string }>('SELECT id FROM hosts WHERE email = ?', email)!;
db.run('DELETE FROM logins WHERE host_id = ?', id);
db.run('DELETE FROM ai_grants WHERE host_id = ?', id);
db.run("UPDATE participants SET removed_at = ? WHERE role = 'host' AND removed_at IS NULL AND session_id IN (SELECT id FROM sessions WHERE host_id = ?)", Date.now(), id);
db.close();
console.log(`${email} can sign in with this password: ${password}`);
