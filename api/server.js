const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const storage = require('./storage');

const dbFile = process.env.SQLITE_PATH || path.join(__dirname, '..', 'data', 'padel.sqlite');
const sessionLifetimeMs = 7 * 24 * 60 * 60 * 1000;
fs.mkdirSync(path.dirname(dbFile), { recursive: true });
const db = new DatabaseSync(dbFile);
db.exec('PRAGMA journal_mode = WAL');
storage.initialize(db);
const sessions = new Map();
const loginAttempts = new Map();

function send(res, status, body, headers = {}) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(payload);
}
function getData() { return storage.readAppData(db); }
function publicPlayer(player) {
  const { id, username, name, available, stats } = player;
  return { id, username, name, available, stats };
}
function publicData(data) {
  return {
    players: (data.players || []).map(publicPlayer),
    reservations: data.reservations || {},
    blockedDates: data.blockedDates || {},
    scores: data.scores || {}
  };
}
function memberData(data, username) {
  return {
    players: (data.players || []).map(player => player.username === username ? player : publicPlayer(player)),
    reservations: data.reservations || {},
    blockedDates: data.blockedDates || {},
    scores: data.scores || {},
    lastUpdated: data.lastUpdated,
    version: data.version
  };
}
function passwordMatches(password, encoded) {
  const [scheme, salt, hash] = String(encoded || '').split('$');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}
function makePasswordHash(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `scrypt$${salt}$${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}
function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map(part => part.trim().split(/=(.*)/s).slice(0, 2)).filter(([key, value]) => key && value));
}
async function readJson(req) {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 2_000_000) throw new Error('body_too_large');
  }
  return text ? JSON.parse(text) : {};
}
function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function identityFields(player) {
  return { id: player.id, username: player.username, name: player.name, available: player.available, stats: player.stats };
}
function buildMemberUpdate(current, input, username) {
  if (!Array.isArray(input.players) || input.players.length !== current.players.length) throw new Error('member_player_update_invalid');
  const ownPlayer = current.players.find(player => player.username === username);
  if (!ownPlayer) throw new Error('player_profile_missing');
  const updatedPlayers = current.players.map(player => {
    const submitted = input.players.find(item => item.username === player.username);
    if (!submitted) throw new Error('member_player_update_invalid');
    if (player.username !== username) {
      if (!same(identityFields(player), identityFields(submitted))) throw new Error('member_cannot_edit_other_players');
      return player;
    }
    if (!same(player.id, submitted.id) || !same(player.username, submitted.username) || !same(player.stats, submitted.stats) || submitted.password) {
      throw new Error('member_profile_fields_forbidden');
    }
    const updated = { ...player };
    for (const field of ['name', 'email', 'phone']) {
      if (Object.hasOwn(submitted, field)) {
        if (typeof submitted[field] !== 'string' || submitted[field].length > 320) throw new Error('profile_field_invalid');
        updated[field] = submitted[field];
      }
    }
    for (const field of ['available', 'notifications']) {
      if (Object.hasOwn(submitted, field)) {
        if (typeof submitted[field] !== 'boolean') throw new Error('profile_field_invalid');
        updated[field] = submitted[field];
      }
    }
    return updated;
  });

  if (!input.reservations || typeof input.reservations !== 'object' || Array.isArray(input.reservations)) throw new Error('invalid_reservations');
  const empty = value => value === undefined || value === null || value === '';
  const playerId = ownPlayer.id;
  const dates = new Set([...Object.keys(current.reservations || {}), ...Object.keys(input.reservations)]);
  for (const date of dates) {
    const oldSlots = current.reservations?.[date] || {};
    const newSlots = input.reservations?.[date] || {};
    const keys = new Set([...Object.keys(oldSlots), ...Object.keys(newSlots)]);
    for (const key of keys) {
      const oldValue = oldSlots[key];
      const newValue = newSlots[key];
      if (same(oldValue, newValue)) continue;
      if ((!empty(oldValue) && !same(oldValue, playerId)) || (!empty(newValue) && !same(newValue, playerId))) {
        throw new Error('member_reservation_not_owned');
      }
    }
  }
  return {
    ...current,
    players: updatedPlayers,
    reservations: input.reservations,
    lastUpdated: new Date().toISOString(),
    version: '3.2'
  };
}
function attemptKey(req, username) {
  const address = req.headers['x-real-ip'] || req.socket.remoteAddress || 'unknown';
  return `${address}:${username}`;
}
function loginBlocked(req, username) {
  const key = attemptKey(req, username);
  const entry = loginAttempts.get(key);
  if (!entry) return false;
  if (Date.now() - entry.startedAt > 15 * 60 * 1000) { loginAttempts.delete(key); return false; }
  return entry.count >= 10;
}
function recordLoginFailure(req, username) {
  const key = attemptKey(req, username);
  const entry = loginAttempts.get(key);
  if (!entry || Date.now() - entry.startedAt > 15 * 60 * 1000) loginAttempts.set(key, { startedAt: Date.now(), count: 1 });
  else entry.count++;
}
function activeSession(id) {
  if (!id) return null;
  const session = sessions.get(id);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) { sessions.delete(id); return null; }
  return session;
}
function isAdmin(username) {
  return Boolean(db.prepare('SELECT is_admin FROM users WHERE username=?').get(username)?.is_admin);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const cookies = parseCookies(req.headers.cookie);
  const cookieName = process.env.COOKIE_SECURE === 'true' ? '__Host-padel_sid' : 'padel_sid';
  const cookie = cookies[cookieName];
  const session = activeSession(cookie);
  try {
    if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true });
    if (req.method === 'GET' && url.pathname === '/api/public-data') return send(res, 200, publicData(getData()));
    if (req.method === 'GET' && url.pathname === '/api/session') return send(res, 200, { username: session?.username || null, isAdmin: session ? isAdmin(session.username) : false });
    if (req.method === 'GET' && url.pathname === '/api/member-data') {
      if (!session) return send(res, 401, { error: 'login_required' });
      return send(res, 200, memberData(getData(), session.username));
    }
    if (req.method === 'GET' && url.pathname === '/api/data') {
      if (!session) return send(res, 401, { error: 'login_required' });
      if (!isAdmin(session.username)) return send(res, 403, { error: 'admin_required' });
      return send(res, 200, getData());
    }
    if (req.method === 'POST' && url.pathname === '/api/login') {
      const input = await readJson(req);
      const username = String(input.username || '').trim().toLowerCase();
      if (loginBlocked(req, username)) return send(res, 429, { error: 'too_many_attempts' });
      const password = String(input.password || '');
      const account = password.length <= 256 ? db.prepare('SELECT password_hash, is_admin FROM users WHERE username = ?').get(username) : null;
      if (!account || !passwordMatches(password, account.password_hash)) {
        recordLoginFailure(req, username);
        return send(res, 401, { error: 'invalid_credentials' });
      }
      loginAttempts.delete(attemptKey(req, username));
      const id = crypto.randomBytes(32).toString('hex');
      const expiresAt = Date.now() + sessionLifetimeMs;
      sessions.set(id, { username, expiresAt });
      const secure = process.env.COOKIE_SECURE === 'true';
      const cookieName = secure ? '__Host-padel_sid' : 'padel_sid';
      const secureAttr = secure ? '; Secure' : '';
      return send(res, 200, { username, isAdmin: Boolean(account.is_admin) }, { 'Set-Cookie': `${cookieName}=${id}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${secureAttr}` });
    }
    if (req.method === 'POST' && url.pathname === '/api/logout') {
      if (cookie) sessions.delete(cookie);
      const secure = process.env.COOKIE_SECURE === 'true';
      const cookieName = secure ? '__Host-padel_sid' : 'padel_sid';
      const secureAttr = secure ? '; Secure' : '';
      return send(res, 204, undefined, { 'Set-Cookie': `${cookieName}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureAttr}` });
    }
    if (req.method === 'PUT' && url.pathname === '/api/data') {
      if (!session) return send(res, 401, { error: 'login_required' });
      const input = await readJson(req);
      const current = getData();
      const admin = isAdmin(session.username);
      let next;
      if (admin) {
        next = { ...input, lastUpdated: new Date().toISOString(), version: '3.2' };
        if (!Array.isArray(next.players) || !next.reservations || typeof next.reservations !== 'object' || Array.isArray(next.reservations) || !next.blockedDates || typeof next.blockedDates !== 'object') return send(res, 400, { error: 'invalid_data' });
      } else {
        try { next = buildMemberUpdate(current, input, session.username); }
        catch (error) { return send(res, 403, { error: error.message }); }
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        if (admin) {
          const saveUser = db.prepare('INSERT INTO users(username, password_hash, is_admin) VALUES (?, ?, ?) ON CONFLICT(username) DO UPDATE SET password_hash=excluded.password_hash, is_admin=excluded.is_admin');
          const updateRole = db.prepare('UPDATE users SET is_admin = ? WHERE username = ?');
          const admins = Array.isArray(next.admins) ? next.admins : Object.values(next.admins || {});
          for (const player of next.players) {
            if (player.password && player.username) {
              if (String(player.password).length < 10) throw new Error('password_too_short');
              const playerIsAdmin = admins.some(name => String(name).toLowerCase() === String(player.username).toLowerCase());
              saveUser.run(player.username, makePasswordHash(String(player.password)), playerIsAdmin ? 1 : 0);
            }
            delete player.password;
          }
          for (const username of admins) updateRole.run(1, String(username));
          for (const username of (Array.isArray(current.admins) ? current.admins : Object.values(current.admins || {}))) {
            if (!admins.some(name => String(name).toLowerCase() === String(username).toLowerCase())) updateRole.run(0, String(username));
          }
        }
        storage.replaceAppData(db, next);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        if (error.message === 'password_too_short') return send(res, 400, { error: 'password_too_short' });
        throw error;
      }
      return send(res, 200, admin ? getData() : memberData(getData(), session.username));
    }
    return send(res, 404, { error: 'not_found' });
  } catch (error) {
    console.error('Request failed:', error.message);
    return send(res, error.message === 'body_too_large' ? 413 : 400, { error: 'request_failed' });
  }
});

const port = Number(process.env.PORT || 3000);
server.listen(port, '0.0.0.0', () => console.log(`Padel API listening on ${port}; SQLite: ${dbFile}`));
