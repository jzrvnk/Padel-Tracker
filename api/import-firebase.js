const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const storage = require('./storage');

function passwordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `scrypt$${salt}$${crypto.scryptSync(String(password), salt, 64).toString('hex')}`;
}
function adminsFrom(data) {
  return Array.isArray(data.admins) ? data.admins : Object.values(data.admins || {});
}
function main() {
  const filename = process.argv[2];
  if (!filename) throw new Error('Gebruik: node import-firebase.js export.json');
  const source = JSON.parse(fs.readFileSync(filename, 'utf8'));
  const data = source['padel-data'] || source;
  if (!data || !Array.isArray(data.players)) throw new Error('Export bevat geen geldige padel-data met spelers.');
  const dbFile = process.env.SQLITE_PATH || path.join(__dirname, '..', 'data', 'padel.sqlite');
  fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = new DatabaseSync(dbFile);
  storage.initialize(db);
  const admins = adminsFrom(data);
  for (const username of ['frans','jzrvnk']) if (!admins.some(name => String(name).toLowerCase() === username)) admins.push(username);
  data.admins = admins;
  db.exec('BEGIN IMMEDIATE');
  try {
    const putUser = db.prepare('INSERT INTO users(username,password_hash,is_admin) VALUES (?,?,?) ON CONFLICT(username) DO UPDATE SET password_hash=excluded.password_hash,is_admin=excluded.is_admin');
    for (const player of data.players) {
      const isAdmin = admins.some(name => String(name).toLowerCase() === String(player.username).toLowerCase());
      if (player.username && player.password && !isAdmin) putUser.run(player.username, passwordHash(player.password), 0);
      delete player.password;
    }
    storage.replaceAppData(db, data);
    storage.replacePublicSchedule(db, source['public-schedule'] || {});
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  console.log(`Geïmporteerd: ${data.players.length} spelers; appdata en public-schedule zijn verdeeld over SQLite-tabellen.`);
  console.log(`Beheerders: ${admins.join(', ')}.`);
  db.close();
}
try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
