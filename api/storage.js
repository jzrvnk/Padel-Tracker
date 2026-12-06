const CORE_PLAYER_FIELDS = new Set(['id', 'username', 'name', 'email', 'phone', 'available', 'notifications', 'stats', 'password']);
const STAT_FIELDS = ['matchesPlayed', 'matchesWon', 'matchesLost', 'setsWon', 'setsLost'];

function hasTable(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}
function encode(value) {
  return JSON.stringify(value === undefined ? null : value);
}
function decode(value) {
  return value == null ? undefined : JSON.parse(value);
}
function intBool(value) {
  return value == null ? null : value ? 1 : 0;
}
function boolInt(value) {
  return value == null ? undefined : Boolean(value);
}
function createSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_state (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, scores_present INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS app_meta (meta_key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS admins (ordinal INTEGER NOT NULL, username TEXT PRIMARY KEY COLLATE NOCASE);
    CREATE TABLE IF NOT EXISTS user_email_map (username TEXT PRIMARY KEY COLLATE NOCASE, email TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS players (
      id_json TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, username TEXT NOT NULL COLLATE NOCASE UNIQUE,
      name TEXT, email TEXT, phone TEXT, available INTEGER, notifications INTEGER,
      matches_played INTEGER, matches_won INTEGER, matches_lost INTEGER, sets_won INTEGER, sets_lost INTEGER,
      present_fields TEXT NOT NULL, stats_present_fields TEXT NOT NULL, extra_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reservations (
      date TEXT NOT NULL, slot_key TEXT NOT NULL, court INTEGER, position INTEGER, player_id_json TEXT,
      PRIMARY KEY(date, slot_key)
    );
    CREATE TABLE IF NOT EXISTS blocked_dates (date TEXT PRIMARY KEY, blocked INTEGER, reason TEXT, present_fields TEXT NOT NULL, extra_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS scores (score_key TEXT PRIMARY KEY, date TEXT, court INTEGER, team1_sets INTEGER, team2_sets INTEGER, extra_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS logs (
      log_id INTEGER PRIMARY KEY, ordinal INTEGER NOT NULL, timestamp_json TEXT, user_name TEXT, action TEXT,
      details_json TEXT, present_fields TEXT NOT NULL, extra_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS public_schedule_meta (meta_key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS public_players (
      id_json TEXT PRIMARY KEY, ordinal INTEGER NOT NULL, username TEXT NOT NULL COLLATE NOCASE,
      name TEXT, email TEXT, phone TEXT, matches_played INTEGER, matches_won INTEGER, matches_lost INTEGER,
      sets_won INTEGER, sets_lost INTEGER, present_fields TEXT NOT NULL, stats_present_fields TEXT NOT NULL, extra_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS public_reservations (
      date TEXT NOT NULL, slot_key TEXT NOT NULL, court INTEGER, position INTEGER, player_id_json TEXT,
      PRIMARY KEY(date, slot_key)
    );
    CREATE TABLE IF NOT EXISTS users (username TEXT PRIMARY KEY COLLATE NOCASE, password_hash TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0);`);
  try { db.exec('ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0'); }
  catch (error) { if (!String(error.message).includes('duplicate column')) throw error; }
  db.prepare('INSERT OR IGNORE INTO schema_state(id,version,scores_present) VALUES (1,1,0)').run();
}

function putPlayers(db, table, players) {
  const columns = table === 'players'
    ? 'id_json,ordinal,username,name,email,phone,available,notifications,matches_played,matches_won,matches_lost,sets_won,sets_lost,present_fields,stats_present_fields,extra_json'
    : 'id_json,ordinal,username,name,email,phone,matches_played,matches_won,matches_lost,sets_won,sets_lost,present_fields,stats_present_fields,extra_json';
  const placeholders = columns.split(',').map(() => '?').join(',');
  const statement = db.prepare(`INSERT INTO ${table}(${columns}) VALUES (${placeholders})`);
  const insertStats = (stats, key) => stats?.[key] == null ? null : Number(stats[key]);
  for (let ordinal = 0; ordinal < (players || []).length; ordinal++) {
    const player = players[ordinal] || {};
    const stats = player.stats || {};
    const statValues = STAT_FIELDS.map(key => insertStats(stats, key));
    const fields = Object.keys(player).filter(key => key !== 'password');
    const statsFields = Object.keys(stats);
    const extra = Object.fromEntries(Object.entries(player).filter(([key]) => !CORE_PLAYER_FIELDS.has(key)));
    const prefix = [encode(player.id), ordinal, String(player.username || ''), player.name ?? null, player.email ?? null, player.phone ?? null];
    if (table === 'players') prefix.push(intBool(player.available), intBool(player.notifications));
    statement.run(...prefix, ...statValues, JSON.stringify(fields), JSON.stringify(statsFields), JSON.stringify(extra));
  }
}

function readPlayers(db, table) {
  const rows = db.prepare(`SELECT * FROM ${table} ORDER BY ordinal`).all();
  return rows.map(row => {
    const fields = new Set(JSON.parse(row.present_fields));
    const statFields = new Set(JSON.parse(row.stats_present_fields));
    const player = JSON.parse(row.extra_json);
    if (fields.has('id')) player.id = decode(row.id_json);
    if (fields.has('username')) player.username = row.username;
    if (fields.has('name')) player.name = row.name;
    if (fields.has('email')) player.email = row.email;
    if (fields.has('phone')) player.phone = row.phone;
    if (table === 'players') {
      if (fields.has('available')) player.available = boolInt(row.available);
      if (fields.has('notifications')) player.notifications = boolInt(row.notifications);
    }
    if (fields.has('stats')) {
      const stats = {};
      const values = [row.matches_played, row.matches_won, row.matches_lost, row.sets_won, row.sets_lost];
      STAT_FIELDS.forEach((key, index) => { if (statFields.has(key)) stats[key] = values[index]; });
      player.stats = stats;
    }
    return player;
  });
}

function replaceReservations(db, table, reservationMap) {
  db.prepare(`DELETE FROM ${table}`).run();
  const insert = db.prepare(`INSERT INTO ${table}(date,slot_key,court,position,player_id_json) VALUES (?,?,?,?,?)`);
  for (const [date, slots] of Object.entries(reservationMap || {})) {
    for (const [key, playerId] of Object.entries(slots || {})) {
      const match = key.match(/^(\d{4}-\d{2}-\d{2})-(\d+)-(\d+)$/);
      const court = match ? Number(match[2]) : null;
      const position = match ? Number(match[3]) : null;
      insert.run(date, key, court, position, encode(playerId));
    }
  }
}
function readReservations(db, table) {
  const result = {};
  for (const row of db.prepare(`SELECT date,slot_key,player_id_json FROM ${table} ORDER BY date,slot_key`).all()) {
    result[row.date] ||= {};
    result[row.date][row.slot_key] = decode(row.player_id_json);
  }
  return result;
}

function replaceAppData(db, data) {
  for (const table of ['app_meta','admins','user_email_map','players','reservations','blocked_dates','scores','logs']) db.prepare(`DELETE FROM ${table}`).run();
  const metadata = Object.fromEntries(Object.entries(data || {}).filter(([key]) => !['players','reservations','blockedDates','scores','logs','admins','userEmailMap'].includes(key)));
  const putMeta = db.prepare('INSERT INTO app_meta(meta_key,value_json) VALUES (?,?)');
  for (const [key, value] of Object.entries(metadata)) putMeta.run(key, encode(value));
  db.prepare('UPDATE schema_state SET scores_present=? WHERE id=1').run(Object.prototype.hasOwnProperty.call(data || {}, 'scores') ? 1 : 0);
  const putAdmin = db.prepare('INSERT INTO admins(ordinal,username) VALUES (?,?)');
  const adminList = Array.isArray(data?.admins) ? data.admins : Object.values(data?.admins || {});
  adminList.forEach((username, ordinal) => putAdmin.run(ordinal, String(username)));
  const putEmail = db.prepare('INSERT INTO user_email_map(username,email) VALUES (?,?)');
  for (const [username, email] of Object.entries(data?.userEmailMap || {})) putEmail.run(username, String(email));
  putPlayers(db, 'players', data?.players || []);
  replaceReservations(db, 'reservations', data?.reservations || {});
  const putBlocked = db.prepare('INSERT INTO blocked_dates(date,blocked,reason,present_fields,extra_json) VALUES (?,?,?,?,?)');
  for (const [date, value] of Object.entries(data?.blockedDates || {})) {
    const item = value && typeof value === 'object' ? value : { blocked: value };
    const known = new Set(['blocked','reason']);
    putBlocked.run(date, intBool(item.blocked), item.reason ?? null, JSON.stringify(Object.keys(item)), encode(Object.fromEntries(Object.entries(item).filter(([key]) => !known.has(key)))));
  }
  const putScore = db.prepare('INSERT INTO scores(score_key,date,court,team1_sets,team2_sets,extra_json) VALUES (?,?,?,?,?,?)');
  for (const [key, value] of Object.entries(data?.scores || {})) {
    const match = key.match(/^(\d{4}-\d{2}-\d{2})-(\d+)$/);
    const score = value || {};
    putScore.run(key, match?.[1] || null, match ? Number(match[2]) : null, score.team1Sets ?? null, score.team2Sets ?? null, encode(Object.fromEntries(Object.entries(score).filter(([field]) => !['team1Sets','team2Sets'].includes(field)))));
  }
  const putLog = db.prepare('INSERT INTO logs(log_id,ordinal,timestamp_json,user_name,action,details_json,present_fields,extra_json) VALUES (?,?,?,?,?,?,?,?)');
  (data?.logs || []).forEach((log, ordinal) => {
    const value = log || {};
    const known = new Set(['timestamp','user','action','details']);
    putLog.run(ordinal + 1, ordinal, encode(value.timestamp), value.user ?? null, value.action ?? null, encode(value.details), JSON.stringify(Object.keys(value)), encode(Object.fromEntries(Object.entries(value).filter(([key]) => !known.has(key)))));
  });
}

function readAppData(db) {
  const data = {};
  for (const row of db.prepare('SELECT meta_key,value_json FROM app_meta').all()) data[row.meta_key] = decode(row.value_json);
  data.players = readPlayers(db, 'players');
  data.reservations = readReservations(db, 'reservations');
  data.blockedDates = {};
  for (const row of db.prepare('SELECT * FROM blocked_dates ORDER BY date').all()) {
    const value = decode(row.extra_json) || {};
    if (JSON.parse(row.present_fields).includes('blocked')) value.blocked = boolInt(row.blocked);
    if (JSON.parse(row.present_fields).includes('reason')) value.reason = row.reason;
    data.blockedDates[row.date] = value;
  }
  const scoresPresent = db.prepare('SELECT scores_present FROM schema_state WHERE id=1').get()?.scores_present;
  if (scoresPresent) {
    data.scores = {};
    for (const row of db.prepare('SELECT * FROM scores ORDER BY score_key').all()) data.scores[row.score_key] = { ...(decode(row.extra_json) || {}), team1Sets: row.team1_sets, team2Sets: row.team2_sets };
  }
  data.logs = db.prepare('SELECT * FROM logs ORDER BY ordinal').all().map(row => {
    const log = decode(row.extra_json) || {};
    const fields = new Set(JSON.parse(row.present_fields));
    if (fields.has('timestamp')) log.timestamp = decode(row.timestamp_json);
    if (fields.has('user')) log.user = row.user_name;
    if (fields.has('action')) log.action = row.action;
    if (fields.has('details')) log.details = decode(row.details_json);
    return log;
  });
  data.admins = db.prepare('SELECT username FROM admins ORDER BY ordinal').all().map(row => row.username);
  data.userEmailMap = Object.fromEntries(db.prepare('SELECT username,email FROM user_email_map ORDER BY username').all().map(row => [row.username,row.email]));
  return data;
}

function replacePublicSchedule(db, schedule) {
  db.prepare('DELETE FROM public_schedule_meta').run();
  db.prepare('DELETE FROM public_players').run();
  db.prepare('DELETE FROM public_reservations').run();
  for (const [key, value] of Object.entries(schedule || {}).filter(([key]) => !['players','reservations'].includes(key))) {
    db.prepare('INSERT INTO public_schedule_meta(meta_key,value_json) VALUES (?,?)').run(key, encode(value));
  }
  putPlayers(db, 'public_players', schedule?.players || []);
  replaceReservations(db, 'public_reservations', schedule?.reservations || {});
}

function migrateLegacy(db) {
  const version = db.prepare('SELECT version FROM schema_state WHERE id=1').get()?.version || 1;
  if (version >= 2) return;
  const legacy = hasTable(db, 'app_data') ? db.prepare('SELECT document FROM app_data WHERE id=1').get() : null;
  const root = legacy ? JSON.parse(legacy.document) : {};
  const appData = root['padel-data'] || root;
  let publicSchedule = root['public-schedule'];
  if (!publicSchedule && hasTable(db, 'imported_firebase_nodes')) {
    const row = db.prepare("SELECT data_json FROM imported_firebase_nodes WHERE node_name='public-schedule'").get();
    if (row) publicSchedule = JSON.parse(row.data_json);
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    replaceAppData(db, appData);
    replacePublicSchedule(db, publicSchedule || {});
    if (hasTable(db, 'app_data')) db.exec('DROP TABLE app_data');
    if (hasTable(db, 'imported_firebase_nodes')) db.exec('DROP TABLE imported_firebase_nodes');
    db.prepare('UPDATE schema_state SET version=2 WHERE id=1').run();
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function initialize(db) {
  createSchema(db);
  migrateLegacy(db);
}

module.exports = { initialize, readAppData, replaceAppData, replacePublicSchedule, encode, decode };
