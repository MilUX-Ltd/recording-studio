// Adds a host, or resets a password: npm run host -- set "Name" name@example.com
import { randomBytes } from 'node:crypto';
import { hashPassword } from './auth.ts';
import { loadConfig } from './config.ts';
import { Db } from './db.ts';
import { addHost, setPassword } from './hosts.ts';

const [command, name, email] = process.argv.slice(2);
if (command !== 'set' || !name || !email) {
  console.error('Usage: npm run host -- set "Name" name@example.com\nAdds a host, or gives an existing host a new password.');
  process.exit(1);
}
const db = new Db(loadConfig().dataDir);
const password = randomBytes(12).toString('base64url');
const hash = await hashPassword(password);
const known = db.get<{ id: string }>('SELECT id FROM hosts WHERE email = ?', email);
if (known) {
  db.run('UPDATE hosts SET name = ? WHERE id = ?', name, known.id);
  setPassword(db, known.id, hash);
} else addHost(db, name, email, hash);
db.close();
console.log(`${email} can sign in with this password: ${password}`);
