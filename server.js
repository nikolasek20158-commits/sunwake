// SUNWAKE game server — serves the website and runs accounts, friends, rooms and races.
// No npm packages needed: plain Node.js (18+) with a tiny built-in WebSocket implementation.
//   start:  node server.js          (PORT=4000 node server.js to pick another port)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  BOAT_BY_ID, PAINTS, DIFFICULTIES, LAP_OPTIONS, START_MONEY, COIN_VALUE, MAX_ROOM,
  MP_REWARDS, MP_DNF_REWARD, MIN_LAP_SECONDS, BOT_NAMES, rewardFor, validUsername, stuntCash,
  raceBoatOf, cleanYacht, cleanYachtName, YACHT_STYLES, YACHT_COLORS,
  NITRO_UPS, NITRO_MAX, nitroUpCost, nitroLevels,
} from './public/js/catalog.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3210;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
// Accounts with the admin panel (double-tap P in game). Change with ADMIN_NAMES=Name1,Name2
const ADMINS = new Set(String(process.env.ADMIN_NAMES || 'NetriXxdev').split(',').map((n) => n.trim().toLowerCase()).filter(Boolean));
const MAX_FRAME = 64 * 1024;

/* ------------------------------------------------------------------ storage */

// Accounts live in one JSON document. It is always written to data/db.json, and when
// UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN are set (free at upstash.com) it is also
// saved online, so accounts survive restarts on hosts that wipe their disk (like Render's free plan).
const CLOUD_URL = (process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '').trim().replace(/\/+$/, '');
const CLOUD_TOKEN = (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '').trim();
const CLOUD_KEY = process.env.DB_KEY || 'sunwake:db';
const cloudOn = Boolean(CLOUD_URL && CLOUD_TOKEN);

async function cloudCall(cmd) {
  const res = await fetch(CLOUD_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${CLOUD_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
    signal: AbortSignal.timeout(15000),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || out.error) throw new Error(out.error || `HTTP ${res.status}`);
  return out.result;
}

function useDb(raw) {
  return raw && typeof raw === 'object'
    ? { users: raw.users || {}, laps: raw.laps || {}, meta: raw.meta && typeof raw.meta === 'object' ? raw.meta : {} }
    : { users: {}, laps: {}, meta: {} };
}

let db = useDb(null);
try {
  db = useDb(JSON.parse(fs.readFileSync(DB_FILE, 'utf8')));
} catch (e) {
  if (e.code !== 'ENOENT') console.warn('Could not read', DB_FILE, '-', e.message);
}
if (cloudOn) {
  // Never start with an empty list if the online save can't be reached: that would wipe it.
  let loaded = false;
  for (let i = 1; i <= 5 && !loaded; i++) {
    try {
      const text = await cloudCall(['GET', CLOUD_KEY]);
      if (text) db = useDb(JSON.parse(text));
      loaded = true;
      console.log(`  Online save: loaded ${Object.keys(db.users).length} accounts`);
    } catch (e) {
      console.error(`  Online save: could not load (try ${i}/5): ${e.message}`);
      if (i < 5) await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
  if (!loaded) {
    console.error('  Online save unreachable. Stopping instead of starting with no accounts. Check UPSTASH_REDIS_REST_URL / _TOKEN.');
    process.exit(1);
  }
} else if (process.env.RENDER && !process.env.DATA_DIR) {
  console.warn('\n  WARNING: no online save is set up. Render wipes data/db.json when the server sleeps or restarts,');
  console.warn('  so all accounts will be lost. Add UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN (see README).\n');
}

const tokenIndex = new Map(); // session token -> user key
for (const [key, u] of Object.entries(db.users)) for (const t of u.tokens || []) tokenIndex.set(t, key);

let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; writeNow(); }, 600);
  cloudSave();
}
function writeNow() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = DB_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_FILE);
  } catch (e) {
    console.error('Saving failed:', e.message);
  }
}

// online save: at most one upload every few seconds, retried if it fails
const CLOUD_EVERY = 4000;
let cloudDirty = false, cloudTimer = null, cloudBusy = null;
function cloudSave() {
  if (!cloudOn) return;
  cloudDirty = true;
  if (!cloudTimer && !cloudBusy) cloudTimer = setTimeout(cloudFlush, CLOUD_EVERY);
}
async function cloudFlush() {
  cloudTimer = null;
  if (!cloudOn || !cloudDirty || cloudBusy) return cloudBusy;
  cloudDirty = false;
  cloudBusy = cloudCall(['SET', CLOUD_KEY, JSON.stringify(db)])
    .catch((e) => { console.error('Online save failed, retrying:', e.message); cloudDirty = true; })
    .finally(() => {
      cloudBusy = null;
      if (cloudDirty && !cloudTimer) cloudTimer = setTimeout(cloudFlush, CLOUD_EVERY);
    });
  return cloudBusy;
}

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  for (const c of online.values()) sendBackup(c); // players keep a fresh copy of their account
  if (saveTimer) clearTimeout(saveTimer);
  writeNow();
  if (cloudOn) {
    if (cloudTimer) { clearTimeout(cloudTimer); cloudTimer = null; }
    try { await cloudBusy; if (cloudDirty) await cloudFlush(); } catch { /* logged above */ }
  }
  await new Promise((r) => setTimeout(r, 300)); // let the last messages go out
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

/* ------------------------------------------------------------------ account copies on players' devices */

// Hosts like Render's free plan wipe data/db.json on every update, restart or sleep. So every player's browser
// keeps a sealed copy of their own account (encrypted and signed with AES-256-GCM: it can't be read or edited).
// When the game connects after an update it hands the copy back, and the account returns exactly as it was.
// (The online save in the README does the same for every device at once.)
const BACKUP_V = 1;
const backupKeys = (() => {
  const secrets = [];
  if (process.env.SAVE_SECRET) secrets.push('env:' + process.env.SAVE_SECRET);
  if (process.env.RENDER_SERVICE_ID) secrets.push('render:' + process.env.RENDER_SERVICE_ID); // the same for every deploy
  if (typeof db.meta.secret !== 'string' || db.meta.secret.length < 32) {
    db.meta.secret = crypto.randomBytes(32).toString('hex');
    save();
  }
  secrets.push('save:' + db.meta.secret);
  return secrets.map((x) => crypto.createHash('sha256').update('sunwake-backup|' + x).digest());
})();

/** The parts of an account that go into its copy. */
function backupBody(key) {
  const u = db.users[key];
  const lap = (db.laps.coral || []).find((e) => e.name === u.name);
  return {
    v: BACKUP_V, key,
    user: {
      name: u.name, salt: u.salt, hash: u.hash, tokens: u.tokens, money: u.money, boats: u.boats, boat: u.boat,
      paints: u.paints, friends: u.friends, inReq: u.inReq, outReq: u.outReq, stats: u.stats, number: u.number, created: u.created,
      yacht: u.yacht || null, nitroUps: u.nitroUps || {},
    },
    lap: lap ? { time: lap.time, boat: lap.boat } : null,
  };
}
const fingerprint = (body) => crypto.createHash('sha1').update(JSON.stringify(body)).digest('base64');

function sealBackup(body) {
  const at = Date.now();
  const iv = crypto.randomBytes(12);
  const ci = crypto.createCipheriv('aes-256-gcm', backupKeys[0], iv);
  const enc = Buffer.concat([ci.update(JSON.stringify({ ...body, at }), 'utf8'), ci.final()]);
  return { key: body.key, at, b: 'SW1.' + Buffer.concat([iv, ci.getAuthTag(), enc]).toString('base64url') };
}

function openBackup(str) {
  if (typeof str !== 'string' || str.length > 16000 || !str.startsWith('SW1.')) return null;
  const raw = Buffer.from(str.slice(4), 'base64url');
  if (raw.length < 29) return null;
  for (const k of backupKeys) {
    try {
      const de = crypto.createDecipheriv('aes-256-gcm', k, raw.subarray(0, 12));
      de.setAuthTag(raw.subarray(12, 28));
      const out = JSON.parse(Buffer.concat([de.update(raw.subarray(28)), de.final()]).toString('utf8'));
      return out && out.v === BACKUP_V && out.user && typeof out.user === 'object' ? out : null;
    } catch { /* sealed with another key */ }
  }
  return null;
}

/** Sends a player a fresh copy of their account when it changed since the last one. */
function sendBackup(c) {
  if (!c.key || !db.users[c.key]) return;
  const body = backupBody(c.key);
  const fp = fingerprint(body);
  if (fp === c.backupFp) return;
  c.backupFp = fp;
  c.send({ t: 'backup', ...sealBackup(body) });
}
setInterval(() => { for (const c of online.values()) sendBackup(c); }, 5000).unref();

const HEX = /^[0-9a-f]+$/;
const restoredFrom = new Map(); // user key -> { at, fp } for accounts brought back from a copy since this server started

/** Rebuilds an account from a copy, keeping only values this version of the game understands. */
function cleanUser(B) {
  if (!validUsername(B.name) || typeof B.salt !== 'string' || !HEX.test(B.salt) || typeof B.hash !== 'string' || !/^[0-9a-f]{64}$/.test(B.hash)) return null;
  if (typeof B.created !== 'number' || !isFinite(B.created) || B.created <= 0) return null;
  const n = (v) => (typeof v === 'number' && isFinite(v) && v > 0 ? v : 0);
  const keys = (a, max) => (Array.isArray(a) ? [...new Set(a.filter((k) => validUsername(k)).map((k) => k.toLowerCase()))].slice(0, max) : []);
  const boats = Array.isArray(B.boats) ? [...new Set(B.boats.filter((id) => typeof id === 'string' && BOAT_BY_ID[id]))] : [];
  if (!boats.includes('skipper')) boats.unshift('skipper');
  const paints = {};
  if (B.paints && typeof B.paints === 'object') {
    for (const [id, col] of Object.entries(B.paints)) if (boats.includes(id) && Number.isInteger(col) && col >= -1 && col < PAINTS.length) paints[id] = col;
  }
  const st = B.stats && typeof B.stats === 'object' ? B.stats : {};
  const nitroUps = {};
  for (const id of boats) {
    const lv = nitroLevels(B.nitroUps, id);
    if (BOAT_BY_ID[id].nitro > 0 && lv.some((v) => v > 0)) nitroUps[id] = lv;
  }
  return {
    name: B.name, salt: B.salt, hash: B.hash,
    tokens: Array.isArray(B.tokens) ? B.tokens.filter((t) => typeof t === 'string' && t.length === 48 && HEX.test(t)).slice(-6) : [],
    money: n(B.money), boats, boat: boats.includes(B.boat) ? B.boat : 'skipper', paints,
    friends: keys(B.friends, 300), inReq: keys(B.inReq, 60), outReq: keys(B.outReq, 60),
    stats: { races: n(st.races), wins: n(st.wins), podiums: n(st.podiums), coins: n(st.coins), earned: n(st.earned) },
    number: Number.isInteger(B.number) && B.number >= 1 && B.number <= 99 ? B.number : 1,
    created: B.created,
    yacht: boats.includes('yacht') ? cleanYacht(B.yacht, B.name) : null,
    nitroUps,
  };
}

/** Someone made an account with this name after an update wiped it, and the original owner is back. */
function evict(key, cur) {
  for (const t of cur.tokens || []) tokenIndex.delete(t);
  if (db.laps.coral) db.laps.coral = db.laps.coral.filter((e) => e.name.toLowerCase() !== key);
  const c = online.get(key);
  if (c) {
    c.send({ t: 'kicked', reason: `The name ${cur.name} belongs to a player from before the last update, and they are back. Please make a new account with another name.` });
    leaveRoom(c);
    online.delete(key);
    c.key = null;
    c.close();
  }
}

/** Brings an account back from a copy if the server lost it. Returns the name, or null when nothing changed. */
function restoreAccount(b) {
  const key = b.key;
  if (typeof key !== 'string' || typeof b.user.name !== 'string' || b.user.name.toLowerCase() !== key) return null;
  const u = cleanUser(b.user);
  if (!u) return null;
  const cur = db.users[key];
  if (cur) {
    if (cur.created === u.created) {
      // the same account is already here: only a newer copy may replace one that was itself just restored and not played since
      const r = restoredFrom.get(key);
      if (!r || !(b.at > r.at) || r.fp !== fingerprint(backupBody(key))) return null;
      for (const t of cur.tokens || []) tokenIndex.delete(t);
    } else if (u.created < cur.created) evict(key, cur);
    else return null; // the account on the server is the older one: it stays
  }
  db.users[key] = u;
  for (const t of u.tokens) tokenIndex.set(t, key);
  if (b.lap && typeof b.lap.time === 'number' && isFinite(b.lap.time) && b.lap.time >= MIN_LAP_SECONDS && b.lap.time <= 900) {
    const list = (db.laps.coral ||= []);
    const ex = list.find((e) => e.name === u.name);
    const boat = BOAT_BY_ID[b.lap.boat] ? b.lap.boat : u.boat;
    if (!ex) list.push({ name: u.name, time: b.lap.time, boat });
    else if (b.lap.time < ex.time) { ex.time = b.lap.time; ex.boat = boat; }
    list.sort((x, y) => x.time - y.time);
    if (list.length > 25) list.length = 25;
  }
  restoredFrom.set(key, { at: b.at, fp: fingerprint(backupBody(key)) });
  if (online.get(key)) pushProfile(key);
  for (const k of new Set([...u.friends, ...u.inReq, ...u.outReq, key])) pushFriends(k);
  return u.name;
}

/* ------------------------------------------------------------------ users */

const hashPassword = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');

function newUser(name, password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const num = parseInt(crypto.createHash('md5').update(name.toLowerCase()).digest('hex').slice(0, 6), 16);
  return {
    name, salt, hash: hashPassword(password, salt), tokens: [],
    money: START_MONEY, boats: ['skipper'], boat: 'skipper', paints: {}, nitroUps: {},
    friends: [], inReq: [], outReq: [],
    stats: { races: 0, wins: 0, podiums: 0, coins: 0, earned: 0 },
    number: 1 + (num % 99),
    created: Date.now(),
  };
}

function profileOf(u) {
  return {
    name: u.name, money: u.money, boats: u.boats, boat: u.boat, paints: u.paints, stats: u.stats, number: u.number,
    yacht: u.yacht || null, nitroUps: u.nitroUps || {},
    admin: ADMINS.has(u.name.toLowerCase()),
  };
}

function issueToken(key) {
  const u = db.users[key];
  const tok = crypto.randomBytes(24).toString('hex');
  u.tokens = (u.tokens || []).concat(tok);
  while (u.tokens.length > 6) tokenIndex.delete(u.tokens.shift());
  tokenIndex.set(tok, key);
  return tok;
}

class UserError extends Error {}
const fail = (msg) => { throw new UserError(msg); };
const keyOf = (name) => String(name || '').trim().toLowerCase().slice(0, 32);

/* ------------------------------------------------------------------ websocket */

const conns = new Set();
const online = new Map(); // user key -> Conn
let connSeq = 1;

class Conn {
  constructor(socket, head) {
    this.id = connSeq++;
    this.socket = socket;
    this.buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
    this.frags = [];
    this.fragOp = 0;
    this.alive = true;
    this.key = null;      // logged-in user key
    this.room = null;
    this.status = 'menu';
    this.lastSeen = Date.now();
    this.authTries = [];
    this.msgWindow = 0;
    this.msgCount = 0;
    socket.setNoDelay(true);
    socket.on('data', (d) => this.onData(d));
    socket.on('close', () => this.dispose());
    socket.on('error', () => this.dispose());
    conns.add(this);
    if (this.buf.length) this.onData(Buffer.alloc(0));
  }

  onData(chunk) {
    if (chunk.length) this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    while (this.alive && this.buf.length >= 2) {
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f, off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2); off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        if (this.buf.readUInt32BE(2) !== 0) return this.close();
        len = this.buf.readUInt32BE(6); off = 10;
      }
      if (len > MAX_FRAME || !masked) return this.close();
      if (this.buf.length < off + 4 + len) return;
      const mask = this.buf.subarray(off, off + 4);
      const payload = Buffer.from(this.buf.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < len; i++) payload[i] ^= mask[i & 3];
      this.buf = this.buf.subarray(off + 4 + len);
      this.onFrame(fin, op, payload);
    }
  }

  onFrame(fin, op, payload) {
    this.lastSeen = Date.now();
    if (op === 0x8) return this.close();
    if (op === 0x9) return this.frame(0xa, payload);
    if (op === 0xa) return;
    if (op === 0x1 || op === 0x2) { this.frags = [payload]; this.fragOp = op; }
    else if (op === 0x0 && this.frags.length) this.frags.push(payload);
    else return;
    if (!fin) return;
    const data = Buffer.concat(this.frags);
    this.frags = [];
    if (this.fragOp === 0x1) this.onMessage(data.toString('utf8'));
  }

  frame(op, payload) {
    if (!this.alive) return;
    const len = payload.length;
    let header;
    if (len < 126) header = Buffer.from([0x80 | op, len]);
    else if (len < 65536) { header = Buffer.alloc(4); header[0] = 0x80 | op; header[1] = 126; header.writeUInt16BE(len, 2); }
    else { header = Buffer.alloc(10); header[0] = 0x80 | op; header[1] = 127; header.writeUInt32BE(0, 2); header.writeUInt32BE(len, 6); }
    try { this.socket.write(Buffer.concat([header, payload])); } catch { this.dispose(); }
  }

  sendRaw(str, droppable = false) {
    if (!this.alive) return;
    if (droppable && this.socket.writableLength > 256 * 1024) return; // slow connection: skip position updates
    this.frame(0x1, Buffer.from(str, 'utf8'));
  }
  send(obj) { this.sendRaw(JSON.stringify(obj)); }

  close() {
    if (!this.alive) return;
    this.frame(0x8, Buffer.alloc(0));
    try { this.socket.end(); } catch { /* ignore */ }
    setTimeout(() => this.socket.destroy(), 500);
    this.dispose();
  }

  dispose() {
    if (!this.alive) return;
    this.alive = false;
    conns.delete(this);
    if (this.key) {
      leaveRoom(this);
      if (online.get(this.key) === this) online.delete(this.key);
      notifyFriendsOf(this.key);
      this.key = null;
    }
  }

  onMessage(text) {
    const now = Date.now();
    if (now - this.msgWindow > 1000) { this.msgWindow = now; this.msgCount = 0; }
    if (++this.msgCount > 80) return; // flood protection
    let m;
    try { m = JSON.parse(text); } catch { return; }
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    const h = handlers[m.t];
    if (!h || (!this.key && !PUBLIC_HANDLERS.has(m.t))) {
      if (m.rid) this.send({ t: 're', rid: m.rid, ok: false, err: this.key ? 'Unknown request' : 'Please log in first' });
      return;
    }
    try {
      const data = h(this, m);
      if (m.rid) this.send({ t: 're', rid: m.rid, ok: true, data: data || {} });
    } catch (e) {
      if (!(e instanceof UserError)) console.error('Handler error in', m.t, e);
      if (m.rid) this.send({ t: 're', rid: m.rid, ok: false, err: e instanceof UserError ? e.message : 'Server error' });
    }
  }
}

/* ------------------------------------------------------------------ helpers */

// A friendship (or request) only counts when both accounts agree. After an update, accounts come back one by
// one, so a list can name a player who isn't back yet, or someone new who took that name.
const isFriend = (a, b) => !!(db.users[a] && db.users[b] && db.users[a].friends.includes(b) && db.users[b].friends.includes(a));
const hasRequest = (from, to) => !!(db.users[from] && db.users[to] && db.users[from].outReq.includes(to) && db.users[to].inReq.includes(from));

function friendsPayload(key) {
  const u = db.users[key];
  return {
    t: 'friends',
    friends: u.friends.filter((k) => isFriend(key, k)).map((fk) => {
      const f = db.users[fk];
      const fc = online.get(fk);
      const r = fc && fc.room;
      return {
        name: f.name,
        online: !!fc,
        status: fc ? fc.status : 'offline',
        joinable: !!(r && r.members.size < MAX_ROOM && (r.mode === 'free' || r.state === 'lobby')),
        boat: f.boat,
      };
    }),
    incoming: u.inReq.filter((k) => hasRequest(k, key)).map((k) => db.users[k].name),
    outgoing: u.outReq.filter((k) => hasRequest(key, k)).map((k) => db.users[k].name),
  };
}
const pushFriends = (key) => { const c = online.get(key); if (c) c.send(friendsPayload(key)); };
function notifyFriendsOf(key) {
  const u = db.users[key];
  if (u) for (const fk of u.friends) pushFriends(fk);
}
const pushProfile = (key) => { const c = online.get(key); if (c) c.send({ t: 'profile', profile: profileOf(db.users[key]) }); };
const toast = (key, text, kind = 'info') => { const c = online.get(key); if (c) c.send({ t: 'toast', text, kind }); };

function attach(c, key) {
  const prev = online.get(key);
  if (prev && prev !== c) {
    prev.send({ t: 'kicked', reason: 'You logged in somewhere else.' });
    leaveRoom(prev);
    prev.key = null;
    prev.close();
  }
  c.key = key;
  c.status = 'menu';
  online.set(key, c);
  notifyFriendsOf(key);
  const body = backupBody(key);
  c.backupFp = fingerprint(body);
  return { profile: profileOf(db.users[key]), friends: friendsPayload(key), time: Date.now(), backup: sealBackup(body) };
}

function makeFriends(a, b) {
  const A = db.users[a], B = db.users[b];
  for (const [X, k] of [[A, b], [B, a]]) {
    X.inReq = X.inReq.filter((x) => x !== k);
    X.outReq = X.outReq.filter((x) => x !== k);
    if (!X.friends.includes(k)) X.friends.push(k);
  }
  save();
  pushFriends(a); pushFriends(b);
  toast(a, `You and ${B.name} are now friends!`, 'friend');
  toast(b, `You and ${A.name} are now friends!`, 'friend');
}

function recordLap(u, lap) {
  if (typeof lap !== 'number' || !isFinite(lap) || lap < MIN_LAP_SECONDS || lap > 900) return false;
  const list = (db.laps.coral ||= []);
  const ex = list.find((e) => e.name === u.name);
  if (ex && ex.time <= lap) return false;
  const boat = raceBoatOf(u.boat, u.boats); // the yacht sits races out
  if (ex) { ex.time = lap; ex.boat = boat; } else list.push({ name: u.name, time: lap, boat });
  list.sort((x, y) => x.time - y.time);
  if (list.length > 25) list.length = 25;
  return list.findIndex((e) => e.name === u.name) < 10;
}

/* ------------------------------------------------------------------ rooms */

const rooms = new Map();
let roomSeq = 1;

class Room {
  constructor(mode, hostKey) {
    this.id = 'r' + roomSeq++ + crypto.randomBytes(3).toString('hex');
    this.mode = mode;            // 'free' | 'race'
    this.host = hostKey;
    this.members = new Set();
    this.invited = new Map();    // user key -> time
    this.state = mode === 'race' ? 'lobby' : 'roam';
    this.laps = 3;
    this.bots = 3;
    this.difficulty = 'pro';
    this.race = null;
  }
}

function roomInfo(r) {
  return {
    id: r.id, mode: r.mode, state: r.state, laps: r.laps, bots: r.bots, difficulty: r.difficulty,
    host: db.users[r.host] ? db.users[r.host].name : '',
    members: [...r.members].map((k) => {
      const u = db.users[k];
      // in race rooms a free-roam-only boat (the yacht) is swapped for the player's best racing boat
      const boat = r.mode === 'race' ? raceBoatOf(u.boat, u.boats) : u.boat;
      const m = { name: u.name, boat, paint: u.paints[boat] ?? -1, number: u.number };
      if (boat === 'yacht' && u.yacht) m.yacht = u.yacht;
      return m;
    }),
  };
}

function broadcastRoom(r, msg, except = null, droppable = false) {
  const s = JSON.stringify(msg);
  for (const k of r.members) {
    const c = online.get(k);
    if (c && c !== except) c.sendRaw(s, droppable);
  }
}

function joinRoom(c, r) {
  if (c.room === r) return;
  leaveRoom(c);
  r.members.add(c.key);
  r.invited.delete(c.key);
  c.room = r;
  c.status = r.mode === 'free' ? 'free' : r.state === 'racing' ? 'race' : 'lobby';
  broadcastRoom(r, { t: 'room', room: roomInfo(r) });
  notifyFriendsOf(c.key);
}

function leaveRoom(c) {
  const r = c.room;
  if (!r) return;
  r.members.delete(c.key);
  c.room = null;
  c.status = 'menu';
  if (r.members.size === 0) {
    if (r.race) { clearTimeout(r.race.timer); clearTimeout(r.race.finalTimer); }
    rooms.delete(r.id);
  } else {
    if (r.host === c.key) r.host = r.members.values().next().value;
    broadcastRoom(r, { t: 'left', name: db.users[c.key] ? db.users[c.key].name : '' });
    broadcastRoom(r, { t: 'room', room: roomInfo(r) });
    if (r.race && r.state === 'racing') maybeFinishRace(r);
    for (const k of r.members) notifyFriendsOf(k);
  }
  notifyFriendsOf(c.key);
}

function maybeFinishRace(r) {
  const race = r.race;
  if (!race || race.done) return;
  const waiting = [...race.humans].filter((k) => r.members.has(k) && !race.finishes.has(k));
  if (waiting.length === 0) return finishRace(r);
  const anyHumanDone = [...race.humans].some((k) => race.finishes.has(k));
  if (anyHumanDone && !race.finalTimer) {
    race.finalTimer = setTimeout(() => finishRace(r), 30000);
    broadcastRoom(r, { t: 'raceClosing', secs: 30 });
  }
}

function finishRace(r) {
  const race = r.race;
  if (!race || race.done) return;
  race.done = true;
  clearTimeout(race.timer);
  clearTimeout(race.finalTimer);
  const entries = [];
  for (const k of race.humans) {
    if (!db.users[k]) continue;
    entries.push({ key: k, name: db.users[k].name, bot: false, fin: race.finishes.get(k), prog: race.progress.get(k) ?? 0, here: r.members.has(k) });
  }
  for (const b of race.bots) entries.push({ key: b.id, name: b.name, bot: true, fin: race.finishes.get(b.id), prog: race.progress.get(b.id) ?? 0, here: true });
  entries.sort((a, b) => {
    if (a.fin && b.fin) return a.fin.time - b.fin.time;
    if (a.fin) return -1;
    if (b.fin) return 1;
    return b.prog - a.prog;
  });
  const standings = entries.map((e, i) => {
    let reward = 0;
    if (!e.bot && e.here) {
      const u = db.users[e.key];
      reward = e.fin ? MP_REWARDS[i] ?? 100 : MP_DNF_REWARD;
      u.money += reward;
      u.stats.races++;
      u.stats.earned += reward;
      if (e.fin && i === 0) u.stats.wins++;
      if (e.fin && i < 3) u.stats.podiums++;
    }
    return { place: i + 1, name: e.name, bot: e.bot, time: e.fin ? e.fin.time : null, reward };
  });
  save();
  r.state = 'lobby';
  r.race = null;
  for (const k of r.members) {
    const c = online.get(k);
    if (c) c.status = 'lobby';
    pushProfile(k);
  }
  broadcastRoom(r, { t: 'raceResults', standings });
  broadcastRoom(r, { t: 'room', room: roomInfo(r) });
  for (const k of r.members) notifyFriendsOf(k);
}

/* ------------------------------------------------------------------ message handlers */

const PUBLIC_HANDLERS = new Set(['register', 'login', 'resume', 'ping', 'restore']);
const me = (c) => db.users[c.key];
const num = (v, lo, hi) => typeof v === 'number' && isFinite(v) && v >= lo && v <= hi;

function authThrottle(c) {
  const now = Date.now();
  c.authTries = c.authTries.filter((t) => now - t < 60000);
  if (c.authTries.length >= 12) fail('Too many tries. Wait a minute and try again.');
  c.authTries.push(now);
}

const handlers = {
  ping(c, m) {
    return { s: Date.now(), c: m.c };
  },

  register(c, { username, password }) {
    authThrottle(c);
    if (!validUsername(username)) fail('Names need 3–16 letters, numbers or _');
    if (typeof password !== 'string' || password.length < 4 || password.length > 64) fail('Password needs at least 4 characters');
    const key = username.toLowerCase();
    if (db.users[key]) fail('That name is taken. Try another one!');
    db.users[key] = newUser(username, password);
    const token = issueToken(key);
    save();
    return { token, ...attach(c, key) };
  },

  login(c, { username, password }) {
    authThrottle(c);
    const key = keyOf(username);
    const u = db.users[key];
    if (!u || typeof password !== 'string') fail('Wrong name or password');
    const a = Buffer.from(hashPassword(password, u.salt), 'hex');
    const b = Buffer.from(u.hash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) fail('Wrong name or password');
    const token = issueToken(key);
    save();
    return { token, ...attach(c, key) };
  },

  /** The game hands back the account copies kept on this device; accounts the server lost come back. */
  restore(c, { saves }) {
    if (!Array.isArray(saves) || !saves.length) return { restored: [] };
    authThrottle(c);
    const restored = [];
    for (const str of saves.slice(0, 8)) {
      const b = openBackup(str);
      const name = b && restoreAccount(b);
      if (name) restored.push(name);
    }
    if (restored.length) {
      save();
      console.log(`  Restored from players' copies: ${restored.join(', ')}`);
    }
    return { restored };
  },

  resume(c, { token }) {
    const key = typeof token === 'string' ? tokenIndex.get(token) : null;
    if (!key || !db.users[key]) fail('Session expired, please log in');
    return { token, ...attach(c, key) };
  },

  logout(c, { token }) {
    const u = me(c);
    if (typeof token === 'string' && u.tokens.includes(token)) {
      u.tokens = u.tokens.filter((t) => t !== token);
      tokenIndex.delete(token);
      save();
    }
    const key = c.key;
    const backup = sealBackup(backupBody(key)); // the device's copy, without the session that just ended
    leaveRoom(c);
    online.delete(key);
    c.key = null;
    notifyFriendsOf(key);
    return { backup };
  },

  /* ---------- garage */
  buy(c, { boat }) {
    const u = me(c);
    const def = BOAT_BY_ID[boat];
    if (!def) fail('Unknown boat');
    if (u.boats.includes(boat)) fail('You already own it');
    if (u.money < def.price) fail(`You need $${(def.price - u.money).toLocaleString('en-US')} more`);
    u.money -= def.price;
    u.boats.push(boat);
    u.boat = boat;
    if (def.named && !u.yacht) u.yacht = cleanYacht(null, u.name); // named after the owner until they pick a name
    save();
    if (c.room) broadcastRoom(c.room, { t: 'room', room: roomInfo(c.room) });
    return { profile: profileOf(u) };
  },
  nameYacht(c, { name, style, color }) {
    const u = me(c);
    if (!u.boats.includes('yacht')) fail('Buy the YACHT first');
    const clean = cleanYachtName(name);
    if (!clean) fail('Type a name for your yacht');
    if (!YACHT_STYLES.some((s) => s.id === style)) fail('Unknown lettering style');
    if (!YACHT_COLORS.some((s) => s.id === color)) fail('Unknown lettering colour');
    u.yacht = { name: clean, style, color };
    save();
    if (c.room) broadcastRoom(c.room, { t: 'room', room: roomInfo(c.room) });
    return { profile: profileOf(u) };
  },
  select(c, { boat }) {
    const u = me(c);
    if (!u.boats.includes(boat)) fail('You do not own that boat');
    u.boat = boat;
    save();
    if (c.room) broadcastRoom(c.room, { t: 'room', room: roomInfo(c.room) });
    return { profile: profileOf(u) };
  },
  paint(c, { boat, color }) {
    const u = me(c);
    if (!u.boats.includes(boat)) fail('You do not own that boat');
    if (!Number.isInteger(color) || color < -1 || color >= PAINTS.length) fail('Unknown color');
    u.paints[boat] = color;
    save();
    return { profile: profileOf(u) };
  },
  /** Buy the next level of a boat's nitro power, duration or recharge. */
  nitroUp(c, { boat, stat }) {
    const u = me(c);
    const def = BOAT_BY_ID[boat];
    if (!def || !u.boats.includes(boat)) fail('You do not own that boat');
    if (!(def.nitro > 0)) fail(`The ${def.name} has no nitro`);
    const i = NITRO_UPS.findIndex((s) => s.id === stat);
    if (i < 0) fail('Unknown upgrade');
    const lv = nitroLevels(u.nitroUps, boat);
    if (lv[i] >= NITRO_MAX) fail('That one is already maxed out');
    const cost = nitroUpCost(def, lv[i] + 1);
    if (u.money < cost) fail(`You need $${(cost - u.money).toLocaleString('en-US')} more`);
    u.money -= cost;
    lv[i]++;
    if (!u.nitroUps || typeof u.nitroUps !== 'object') u.nitroUps = {};
    u.nitroUps[boat] = lv;
    save();
    return { profile: profileOf(u), level: lv[i], cost };
  },

  /* ---------- solo money */
  raceBegin(c) {
    c.soloStart = Date.now();
    return {};
  },
  raceResult(c, { difficulty, laps, place, total, time, bestLap }) {
    const u = me(c);
    const now = Date.now();
    if (!DIFFICULTIES[difficulty] || !LAP_OPTIONS.includes(laps)) fail('Unknown race');
    if (!Number.isInteger(place) || !Number.isInteger(total) || total < 2 || total > 8 || place < 1 || place > total) fail('Bad result');
    if (!num(time, MIN_LAP_SECONDS * laps, 3600)) fail('That time looks wrong');
    if (!c.soloStart || (now - c.soloStart) / 1000 < time - 3) fail('That race was too quick');
    c.soloStart = 0;
    const reward = rewardFor(difficulty, place, laps);
    u.money += reward;
    u.stats.races++;
    u.stats.earned += reward;
    if (place === 1) u.stats.wins++;
    if (place <= 3) u.stats.podiums++;
    const record = recordLap(u, bestLap);
    save();
    return { reward, record, profile: profileOf(u) };
  },
  pickup(c, { id }) {
    const u = me(c);
    if (!c.room || c.room.mode !== 'free' || !Number.isInteger(id) || id < 0 || id > 999) return { cash: 0 };
    const now = Date.now();
    c.coinTimes ||= new Map();
    if (now - (c.coinTimes.get(id) || 0) < 40000 || now - (c.lastPickup || 0) < 200) return { cash: 0 };
    c.coinTimes.set(id, now);
    c.lastPickup = now;
    u.money += COIN_VALUE;
    u.stats.coins++;
    u.stats.earned += COIN_VALUE;
    save();
    return { cash: COIN_VALUE, money: u.money };
  },
  /** A jump landed: air time (s), the highest the hull got (m), flips, and whether it was a wipeout (pays half). */
  stunt(c, { air, height, flips, wipe }) {
    const u = me(c);
    const now = Date.now();
    if (!num(air, 0, 12) || !Number.isInteger(flips) || flips < 0 || flips > 6) return { cash: 0 };
    // one jump at a time: two can't be paid closer together than the second one's flight took
    // (less a little: the client settles a landing up to ~1 s after touchdown, so close jumps can bunch up)
    if (now - (c.lastStunt || 0) < Math.max(300, air * 1000 - 1200)) return { cash: 0 };
    c.lastStunt = now;
    // a jump this long can't go higher than this (even dropping off an island)
    const h = num(height, 0, 150) ? Math.min(height, 1.25 * air * air + 15) : 0;
    const cash = stuntCash(air, h, flips, wipe === true);
    if (cash <= 0) return { cash: 0 };
    u.money += cash;
    u.stats.earned += cash;
    save();
    return { cash, money: u.money };
  },
  leaderboard() {
    return { laps: (db.laps.coral || []).slice(0, 10) };
  },

  /* ---------- friends */
  friendRequest(c, { name }) {
    const u = me(c);
    const tk = keyOf(name);
    if (!tk) fail('Type your friend\'s username');
    const t = db.users[tk];
    if (!t) fail(`No player is called "${String(name).trim().slice(0, 20)}"`);
    if (tk === c.key) fail('That is you! 😄');
    if (isFriend(c.key, tk)) fail(`You are already friends with ${t.name}`);
    if (hasRequest(tk, c.key)) { makeFriends(c.key, tk); return { accepted: true, name: t.name }; }
    if (hasRequest(c.key, tk)) fail(`You already sent ${t.name} a request`);
    // forget one-sided leftovers (from accounts that came back after an update) before asking again
    u.friends = u.friends.filter((x) => x !== tk);
    u.inReq = u.inReq.filter((x) => x !== tk);
    u.outReq = u.outReq.filter((x) => x !== tk);
    t.friends = t.friends.filter((x) => x !== c.key);
    t.inReq = t.inReq.filter((x) => x !== c.key);
    t.outReq = t.outReq.filter((x) => x !== c.key);
    if (t.inReq.length >= 60) fail(`${t.name} has too many requests`);
    u.outReq.push(tk);
    t.inReq.push(c.key);
    save();
    pushFriends(c.key);
    pushFriends(tk);
    toast(tk, `${u.name} sent you a friend request`, 'friend');
    return { sent: true, name: t.name };
  },
  friendRespond(c, { name, accept }) {
    const u = me(c);
    const tk = keyOf(name);
    if (!hasRequest(tk, c.key)) {
      u.inReq = u.inReq.filter((x) => x !== tk);
      pushFriends(c.key);
      fail('That request is no longer there');
    }
    if (accept) { makeFriends(c.key, tk); return {}; }
    u.inReq = u.inReq.filter((x) => x !== tk);
    if (db.users[tk]) db.users[tk].outReq = db.users[tk].outReq.filter((x) => x !== c.key);
    save();
    pushFriends(c.key);
    pushFriends(tk);
    return {};
  },
  friendCancel(c, { name }) {
    const u = me(c);
    const tk = keyOf(name);
    u.outReq = u.outReq.filter((x) => x !== tk);
    if (db.users[tk]) db.users[tk].inReq = db.users[tk].inReq.filter((x) => x !== c.key);
    save();
    pushFriends(c.key);
    pushFriends(tk);
    return {};
  },
  friendRemove(c, { name }) {
    const u = me(c);
    const tk = keyOf(name);
    u.friends = u.friends.filter((x) => x !== tk);
    if (db.users[tk]) db.users[tk].friends = db.users[tk].friends.filter((x) => x !== c.key);
    save();
    pushFriends(c.key);
    pushFriends(tk);
    return {};
  },

  /* ---------- rooms */
  createRoom(c, { mode }) {
    if (mode !== 'free' && mode !== 'race') fail('Unknown mode');
    const r = new Room(mode, c.key);
    rooms.set(r.id, r);
    joinRoom(c, r);
    return { room: roomInfo(r) };
  },
  leaveRoom(c) {
    leaveRoom(c);
    return {};
  },
  invite(c, { name, mode }) {
    const u = me(c);
    if (mode !== 'free' && mode !== 'race') fail('Unknown mode');
    const tk = keyOf(name);
    if (!isFriend(c.key, tk)) fail('You can only invite friends');
    const tc = online.get(tk);
    if (!tc) fail(`${db.users[tk] ? db.users[tk].name : name} is offline`);
    let r = c.room;
    if (!r || r.mode !== mode || (r.mode === 'race' && r.state !== 'lobby')) {
      r = new Room(mode, c.key);
      rooms.set(r.id, r);
      joinRoom(c, r);
    }
    if (r.members.has(tk)) fail(`${db.users[tk].name} is already here`);
    if (r.members.size >= MAX_ROOM) fail('Your room is full');
    r.invited.set(tk, Date.now());
    tc.send({ t: 'invite', from: u.name, mode, roomId: r.id });
    return { room: roomInfo(r) };
  },
  inviteRespond(c, { roomId, accept }) {
    const u = me(c);
    const r = rooms.get(roomId);
    if (!accept) {
      if (r) toast(r.host, `${u.name} can't join right now`);
      return {};
    }
    if (!r || !r.invited.has(c.key)) fail('That invite has expired');
    if (r.members.size >= MAX_ROOM) fail('That room is full');
    if (r.mode === 'race' && r.state !== 'lobby') fail('They already started racing. Try again after the race!');
    joinRoom(c, r);
    return { room: roomInfo(r) };
  },
  joinFriend(c, { name }) {
    const u = me(c);
    const tk = keyOf(name);
    if (!isFriend(c.key, tk)) fail('You can only join friends');
    const tc = online.get(tk);
    const r = tc && tc.room;
    if (!r) fail('Your friend is not riding right now');
    if (r.members.size >= MAX_ROOM) fail('That room is full');
    if (r.mode === 'race' && r.state !== 'lobby') fail('They are in the middle of a race');
    joinRoom(c, r);
    return { room: roomInfo(r) };
  },
  roomConfig(c, { laps, bots, difficulty }) {
    const r = c.room;
    if (!r || r.mode !== 'race' || r.state !== 'lobby') fail('Not in a race lobby');
    if (r.host !== c.key) fail('Only the host can change the race');
    if (LAP_OPTIONS.includes(laps)) r.laps = laps;
    if (Number.isInteger(bots) && bots >= 0 && bots <= 5) r.bots = bots;
    if (DIFFICULTIES[difficulty]) r.difficulty = difficulty;
    broadcastRoom(r, { t: 'room', room: roomInfo(r) });
    return {};
  },
  roomStart(c) {
    const r = c.room;
    if (!r || r.mode !== 'race' || r.state !== 'lobby') fail('Not in a race lobby');
    if (r.host !== c.key) fail('Only the host can start');
    const humans = [...r.members].map((k) => db.users[k].name);
    const total = Math.min(8, humans.length + r.bots);
    const d = DIFFICULTIES[r.difficulty];
    const bots = [];
    const offset = Math.floor(Math.random() * BOT_NAMES.length);
    for (let i = 0; humans.length + bots.length < total; i++) {
      const lo = d.skill[0], hi = d.skill[1];
      bots.push({
        id: 'bot' + i,
        name: BOT_NAMES[(offset + i) % BOT_NAMES.length],
        boat: d.boats[i % d.boats.length],
        skill: +(lo + ((hi - lo) * (i % 3)) / 2).toFixed(3),
        number: 10 + ((offset * 7 + i * 13) % 89),
      });
    }
    r.state = 'racing';
    r.race = {
      startAt: Date.now() + 5000, laps: r.laps, difficulty: r.difficulty,
      humans: new Set(r.members), finishes: new Map(), progress: new Map(), bots,
      timer: null, finalTimer: null, done: false,
    };
    r.race.timer = setTimeout(() => finishRace(r), (r.laps * 240 + 40) * 1000);
    for (const k of r.members) { const mc = online.get(k); if (mc) mc.status = 'race'; }
    broadcastRoom(r, {
      t: 'raceStart', startAt: r.race.startAt, laps: r.laps, difficulty: r.difficulty,
      grid: [...humans, ...bots.map((b) => b.id)], bots, host: db.users[r.host].name,
    });
    broadcastRoom(r, { t: 'room', room: roomInfo(r) });
    for (const k of r.members) notifyFriendsOf(k);
    return {};
  },
  st(c, m) {
    const r = c.room;
    if (!r || !Array.isArray(m.d) || m.d.length > 20 || !m.d.every((v) => typeof v === 'number')) return;
    let bots;
    if (Array.isArray(m.b) && r.host === c.key && m.b.length <= 8) {
      bots = m.b.filter((b) => Array.isArray(b) && b.length <= 20 && typeof b[0] === 'string' && b.slice(1).every((v) => typeof v === 'number'));
    }
    if (r.race && !r.race.done) {
      r.race.progress.set(c.key, m.d[13] || 0);
      if (bots) for (const b of bots) r.race.progress.set(b[0], b[14] || 0);
    }
    broadcastRoom(r, { t: 'st', n: me(c).name, ts: typeof m.ts === 'number' ? m.ts : Date.now(), d: m.d, b: bots }, c, true);
  },
  raceFinish(c, { time, bestLap, bots }) {
    const r = c.room;
    if (!r || !r.race || r.race.done) return {};
    const race = r.race;
    if (num(time, MIN_LAP_SECONDS * race.laps * 0.9, 3600) && !race.finishes.has(c.key)) {
      race.finishes.set(c.key, { time });
      recordLap(me(c), bestLap);
      save();
    }
    if (r.host === c.key && Array.isArray(bots)) {
      for (const b of bots) {
        if (b && typeof b.id === 'string' && num(b.time, 1, 3600) && !race.finishes.has(b.id) && race.bots.some((x) => x.id === b.id)) {
          race.finishes.set(b.id, { time: b.time });
        }
      }
    }
    maybeFinishRace(r);
    return {};
  },
  /* ---------- admin panel */
  adminPlayers(c, { q }) {
    if (!ADMINS.has(c.key)) fail('Admins only');
    const query = typeof q === 'string' ? q.trim().toLowerCase().slice(0, 16) : '';
    const players = Object.entries(db.users)
      .filter(([k]) => !query || k.includes(query))
      .map(([k, u]) => ({ name: u.name, money: u.money, online: online.has(k), boat: u.boat }))
      .sort((a, b) => (b.online - a.online) || (b.money - a.money))
      .slice(0, 60);
    return { players, total: Object.keys(db.users).length };
  },
  adminGive(c, { name, amount }) {
    if (!ADMINS.has(c.key)) fail('Admins only');
    const tk = keyOf(name);
    const t = db.users[tk];
    if (!t) fail(`No player is called "${String(name || '').trim().slice(0, 20)}"`);
    if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 1e9) fail('Amount must be a whole number (max 1,000,000,000)');
    const before = t.money;
    t.money = Math.max(0, Math.min(1e12, t.money + amount));
    const given = t.money - before;
    save();
    if (tk !== c.key) {
      pushProfile(tk);
      if (given > 0) toast(tk, `An admin gave you $${given.toLocaleString('en-US')}!`, 'money');
      else if (given < 0) toast(tk, `An admin took $${(-given).toLocaleString('en-US')}`, 'err');
    }
    console.log(`[admin] ${me(c).name} -> ${t.name}: ${given >= 0 ? '+' : ''}${given}`);
    return { name: t.name, money: t.money, given, profile: tk === c.key ? profileOf(t) : undefined };
  },

  chat(c, { text }) {
    const r = c.room;
    if (!r) return {};
    const now = Date.now();
    if (now - (c.lastChat || 0) < 700) return {};
    c.lastChat = now;
    const s = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    if (s) broadcastRoom(r, { t: 'chat', from: me(c).name, text: s });
    return {};
  },
};

/* ------------------------------------------------------------------ http */

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer((req, res) => {
  let urlPath;
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end(); }
  if (urlPath === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
  if (urlPath.endsWith('/')) urlPath += 'index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

server.on('upgrade', (req, socket, head) => {
  let pathname = '';
  try { pathname = new URL(req.url, 'http://x').pathname; } catch { /* ignore */ }
  const key = req.headers['sec-websocket-key'];
  if (pathname !== '/ws' || String(req.headers.upgrade).toLowerCase() !== 'websocket' || !key) {
    socket.destroy();
    return;
  }
  const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  new Conn(socket, head);
});

// drop dead connections
setInterval(() => {
  const now = Date.now();
  for (const c of conns) if (now - c.lastSeen > 45000) c.close();
  for (const r of rooms.values()) for (const [k, t] of r.invited) if (now - t > 120000) r.invited.delete(k);
}, 10000);

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`\nPort ${PORT} is already used by another program. Try:  PORT=4000 node server.js\n`);
  else console.error(e);
  process.exit(1);
});

server.listen(PORT, () => {
  const lan = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  console.log('\n  SUNWAKE server is running!');
  console.log(`  Play here:            http://localhost:${PORT}`);
  for (const ip of lan) console.log(`  Friends on your Wi-Fi: http://${ip}:${PORT}`);
  console.log(cloudOn ? '  Accounts are saved online (Upstash) and in ' + (path.relative(process.cwd(), DB_FILE) || DB_FILE) + '\n'
    : `  Accounts are saved in ${path.relative(process.cwd(), DB_FILE) || DB_FILE}\n`);
});
