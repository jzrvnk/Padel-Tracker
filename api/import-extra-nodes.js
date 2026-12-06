const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

function main() {
  const filename = process.argv[2];
  if (!filename) throw new Error('Gebruik: node import-extra-nodes.js export.json');
  const source = JSON.parse(fs.readFileSync(filename, 'utf8'));
  const dbFile = process.env.SQLITE_PATH || path.join(__dirname, '..', 'data', 'padel.sqlite');
  const db = new DatabaseSync(dbFile);
  db.exec('CREATE TABLE IF NOT EXISTS imported_firebase_nodes (node_name TEXT PRIMARY KEY, data_json TEXT NOT NULL, imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  const save = db.prepare(`INSERT INTO imported_firebase_nodes(node_name, data_json, imported_at) VALUES (?, ?, datetime('now'))
    ON CONFLICT(node_name) DO UPDATE SET data_json=excluded.data_json, imported_at=excluded.imported_at`);
  const nodes = Object.entries(source).filter(([name]) => name !== 'padel-data');
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const [name, data] of nodes) save.run(name, JSON.stringify(data));
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  console.log(`Extra Firebase-nodes opgeslagen in SQLite: ${nodes.map(([name]) => name).join(', ') || 'geen'}`);
  db.close();
}
try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
