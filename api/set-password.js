const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const storage = require('./storage');

async function main() {
  const username = String(process.argv[2] || '').trim().toLowerCase();
  if (!username) throw new Error('Gebruik: node set-password.js gebruikersnaam [--admin]');
  const password = await promptPassword();
  if (password.length < 10) throw new Error('Gebruik minstens 10 tekens.');
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = `scrypt$${salt}$${crypto.scryptSync(password, salt, 64).toString('hex')}`;
  const dbFile = process.env.SQLITE_PATH || path.join(__dirname, '..', 'data', 'padel.sqlite');
  const db = new DatabaseSync(dbFile);
  storage.initialize(db);
  const isAdmin = process.argv.includes('--admin') ? 1 : 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('INSERT INTO users(username, password_hash, is_admin) VALUES (?, ?, ?) ON CONFLICT(username) DO UPDATE SET password_hash=excluded.password_hash, is_admin=excluded.is_admin')
      .run(username, hash, isAdmin);
    if (isAdmin) {
      const data = storage.readAppData(db);
      const admins = Array.isArray(data.admins) ? data.admins : Object.values(data.admins || {});
      if (!admins.some(name => String(name).toLowerCase() === username)) admins.push(username);
      data.admins = admins;
      storage.replaceAppData(db, data);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  console.log(`Wachtwoord ingesteld voor ${username}${isAdmin ? ' (beheerder)' : ''}.`);
  db.close();
}
function promptPassword() {
  if (!process.stdin.isTTY || !process.stdin.setRawMode) throw new Error('Voer dit uit in een interactieve terminal zodat het wachtwoord verborgen kan worden ingevoerd.');
  return new Promise(resolve => {
    process.stdout.write('Nieuw wachtwoord (minstens 10 tekens): ');
    process.stdin.setRawMode(true);
    process.stdin.setEncoding('utf8');
    process.stdin.resume();
    let value = '';
    const onData = key => {
      if (key === '\r' || key === '\n') {
        process.stdin.off('data', onData);
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdout.write('\n');
        resolve(value);
      } else if (key === '\u0003') process.exit(130);
      else if (key === '\u007f' || key === '\b') value = value.slice(0, -1);
      else if (key >= ' ') value += key;
    };
    process.stdin.on('data', onData);
  });
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
