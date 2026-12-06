const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dbFile = process.env.SQLITE_PATH || path.join(__dirname, '..', 'data', 'padel.sqlite');
const db = new DatabaseSync(dbFile);
const result = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
console.log('SQLite WAL-checkpoint:', result);
db.close();
