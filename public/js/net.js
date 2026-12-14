// Connection to the SUNWAKE server (WebSocket) + an offline stand-in that keeps a profile in this browser.
import {
  BOAT_BY_ID, PAINTS, DIFFICULTIES, LAP_OPTIONS, START_MONEY, COIN_VALUE, MIN_LAP_SECONDS,
  rewardFor, validUsername, stuntCash, raceBoatOf, cleanYacht, cleanYachtName, YACHT_STYLES, YACHT_COLORS,
  NITRO_UPS, NITRO_MAX, nitroUpCost, nitroLevels,
} from './catalog.js';

export class Net {
  constructor() {
    this.ws = null;
    this.connected = false;
    this.offline = false;
    this.local = null;
    this.rid = 1;
    this.pending = new Map();
    this.handlers = new Map();
    this.retry = 0;
    this.retryTimer = null;
    this.pingTimer = null;
    // clock sync: server time = perf clock + offset
    this.base = Date.now() - performance.now();
    this.offset = 0;
    this.offsetTarget = 0;
    this.lastNow = performance.now();
    this.synced = false;
    this.samples = [];
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(fn);
  }

  emit(type, data) {
    for (const fn of this.handlers.get(type) || []) {
      try { fn(data); } catch (e) { console.error('Handler for', type, 'failed:', e); }
    }
  }

  /** Server-synchronised time in ms (smoothly corrected). */
  now() {
    const p = performance.now();
    const dt = p - this.lastNow;
    this.lastNow = p;
    const d = this.offsetTarget - this.offset;
    if (Math.abs(d) > 1500) this.offset = this.offsetTarget;
    else {
      const maxStep = Math.max(0.5, dt * 0.05);
      this.offset += Math.max(-maxStep, Math.min(maxStep, d));
    }
    return this.base + p + this.offset;
  }

  connect() {
    if (this.offline) return;
    clearTimeout(this.retryTimer);
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let ws;
    try { ws = new WebSocket(`${proto}//${location.host}/ws`); } catch { this.scheduleRetry(); return; }
    this.ws = ws;
    ws.onopen = () => {
      this.connected = true;
      this.retry = 0;
      this.samples = [];
      this.emit('open');
      this.syncClock();
      clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => this.syncClock(), 4000);
    };
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.t === 're') {
        const p = this.pending.get(m.rid);
        if (!p) return;
        this.pending.delete(m.rid);
        clearTimeout(p.timer);
        if (m.ok) p.resolve(m.data); else p.reject(new Error(m.err || 'Error'));
        return;
      }
      this.emit(m.t, m);
    };
    ws.onclose = () => {
      const was = this.connected;
      this.connected = false;
      this.ws = null;
      clearInterval(this.pingTimer);
      for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('Lost connection to the server')); }
      this.pending.clear();
      if (was) this.emit('close');
      this.emit('down');
      this.scheduleRetry();
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  scheduleRetry() {
    if (this.offline) return;
    clearTimeout(this.retryTimer);
    const wait = Math.min(8000, 700 * 2 ** this.retry++);
    this.retryTimer = setTimeout(() => this.connect(), wait);
  }

  async syncClock() {
    if (!this.connected) return;
    const c = performance.now();
    try {
      const r = await this.request('ping', { c });
      const now = performance.now();
      const rtt = now - c;
      this.samples.push({ rtt, off: r.s + rtt / 2 - (this.base + now) });
      if (this.samples.length > 10) this.samples.shift();
      const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
      this.offsetTarget = best.off;
      if (!this.synced) { this.offset = best.off; this.synced = true; }
      this.rtt = best.rtt;
    } catch { /* ignore */ }
  }

  goOffline() {
    this.offline = true;
    clearTimeout(this.retryTimer);
    clearInterval(this.pingTimer);
    if (this.ws) { try { this.ws.close(); } catch { /* ignore */ } }
    this.local = new LocalBackend();
    this.offset = this.offsetTarget = 0;
  }

  request(t, data = {}, timeout = 9000) {
    if (this.offline) {
      return new Promise((resolve, reject) => {
        try { resolve(this.local.handle(t, data)); } catch (e) { reject(e); }
      });
    }
    if (!this.connected) return Promise.reject(new Error('Not connected to the server'));
    const rid = this.rid++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(rid);
        reject(new Error('The server did not answer'));
      }, timeout);
      this.pending.set(rid, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ ...data, t, rid }));
    });
  }

  /** Fire and forget (position updates etc). */
  send(t, data = {}) {
    if (this.offline || !this.connected) return;
    if (this.ws.bufferedAmount > 128 * 1024) return;
    this.ws.send(JSON.stringify({ ...data, t }));
  }
}

/* ------------------------------------------------------------------ offline mode */

const LS_KEY = 'sw_offline';

class LocalBackend {
  constructor() {
    try { this.db = JSON.parse(localStorage.getItem(LS_KEY)) || {}; } catch { this.db = {}; }
    this.db.users ||= {};
    this.db.laps ||= [];
    this.key = null;
    this.soloStart = 0;
  }
  save() { try { localStorage.setItem(LS_KEY, JSON.stringify(this.db)); } catch { /* storage full */ } }
  fail(msg) { throw new Error(msg); }
  me() { return this.db.users[this.key]; }
  profile(u = this.me()) { return { name: u.name, money: u.money, boats: u.boats, boat: u.boat, paints: u.paints, stats: u.stats, number: u.number, yacht: u.yacht || null, nitroUps: u.nitroUps || {} }; }
  auth(key) {
    this.key = key;
    const token = 'local:' + key;
    return { token, profile: this.profile(), friends: { t: 'friends', friends: [], incoming: [], outgoing: [] }, time: Date.now() };
  }

  handle(t, m) {
    const H = {
      register: () => {
        if (!validUsername(m.username)) this.fail('Names need 3–16 letters, numbers or _');
        const key = m.username.toLowerCase();
        if (!this.db.users[key]) {
          let h = 0;
          for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
          this.db.users[key] = {
            name: m.username, money: START_MONEY, boats: ['skipper'], boat: 'skipper', paints: {},
            stats: { races: 0, wins: 0, podiums: 0, coins: 0, earned: 0 }, number: 1 + (h % 99),
          };
          this.save();
        }
        return this.auth(key);
      },
      login: () => {
        const key = String(m.username || '').trim().toLowerCase();
        if (!this.db.users[key]) this.fail('No offline profile with that name on this device. Create one!');
        return this.auth(key);
      },
      resume: () => {
        const key = typeof m.token === 'string' && m.token.startsWith('local:') ? m.token.slice(6) : null;
        if (!key || !this.db.users[key]) this.fail('Session expired');
        return this.auth(key);
      },
      logout: () => { this.key = null; return {}; },
      buy: () => {
        const u = this.me(), def = BOAT_BY_ID[m.boat];
        if (!def) this.fail('Unknown boat');
        if (u.boats.includes(m.boat)) this.fail('You already own it');
        if (u.money < def.price) this.fail(`You need $${(def.price - u.money).toLocaleString('en-US')} more`);
        u.money -= def.price;
        u.boats.push(m.boat);
        u.boat = m.boat;
        if (def.named && !u.yacht) u.yacht = cleanYacht(null, u.name);
        this.save();
        return { profile: this.profile() };
      },
      nameYacht: () => {
        const u = this.me();
        if (!u.boats.includes('yacht')) this.fail('Buy the YACHT first');
        const name = cleanYachtName(m.name);
        if (!name) this.fail('Type a name for your yacht');
        if (!YACHT_STYLES.some((s) => s.id === m.style) || !YACHT_COLORS.some((s) => s.id === m.color)) this.fail('Unknown lettering');
        u.yacht = { name, style: m.style, color: m.color };
        this.save();
        return { profile: this.profile() };
      },
      select: () => {
        const u = this.me();
        if (!u.boats.includes(m.boat)) this.fail('You do not own that boat');
        u.boat = m.boat;
        this.save();
        return { profile: this.profile() };
      },
      paint: () => {
        const u = this.me();
        if (!u.boats.includes(m.boat)) this.fail('You do not own that boat');
        if (!Number.isInteger(m.color) || m.color < -1 || m.color >= PAINTS.length) this.fail('Unknown color');
        u.paints[m.boat] = m.color;
        this.save();
        return { profile: this.profile() };
      },
      nitroUp: () => {
        const u = this.me(), def = BOAT_BY_ID[m.boat];
        if (!def || !u.boats.includes(m.boat)) this.fail('You do not own that boat');
        if (!(def.nitro > 0)) this.fail(`The ${def.name} has no nitro`);
        const i = NITRO_UPS.findIndex((s) => s.id === m.stat);
        if (i < 0) this.fail('Unknown upgrade');
        const lv = nitroLevels(u.nitroUps, m.boat);
        if (lv[i] >= NITRO_MAX) this.fail('That one is already maxed out');
        const cost = nitroUpCost(def, lv[i] + 1);
        if (u.money < cost) this.fail(`You need $${(cost - u.money).toLocaleString('en-US')} more`);
        u.money -= cost;
        lv[i]++;
        u.nitroUps = { ...(u.nitroUps || {}), [m.boat]: lv };
        this.save();
        return { profile: this.profile(), level: lv[i], cost };
      },
      raceBegin: () => { this.soloStart = Date.now(); return {}; },
      raceResult: () => {
        const u = this.me();
        if (!DIFFICULTIES[m.difficulty] || !LAP_OPTIONS.includes(m.laps)) this.fail('Unknown race');
        if (!(m.time >= MIN_LAP_SECONDS * m.laps) || !this.soloStart) this.fail('That time looks wrong');
        this.soloStart = 0;
        const reward = rewardFor(m.difficulty, m.place, m.laps);
        u.money += reward;
        u.stats.races++;
        u.stats.earned += reward;
        if (m.place === 1) u.stats.wins++;
        if (m.place <= 3) u.stats.podiums++;
        let record = false;
        if (typeof m.bestLap === 'number' && m.bestLap >= MIN_LAP_SECONDS) {
          const ex = this.db.laps.find((e) => e.name === u.name);
          if (!ex || m.bestLap < ex.time) {
            const boat = raceBoatOf(u.boat, u.boats);
            if (ex) { ex.time = m.bestLap; ex.boat = boat; } else this.db.laps.push({ name: u.name, time: m.bestLap, boat });
            this.db.laps.sort((a, b) => a.time - b.time);
            this.db.laps.length = Math.min(this.db.laps.length, 25);
            record = true;
          }
        }
        this.save();
        return { reward, record, profile: this.profile() };
      },
      pickup: () => {
        const u = this.me();
        u.money += COIN_VALUE;
        u.stats.coins++;
        u.stats.earned += COIN_VALUE;
        this.save();
        return { cash: COIN_VALUE, money: u.money };
      },
      stunt: () => {
        const u = this.me();
        const air = Math.min(12, +m.air || 0);
        const cash = stuntCash(air, Math.min(+m.height || 0, 1.25 * air * air + 15), Math.min(6, m.flips | 0), m.wipe === true);
        if (cash <= 0) return { cash: 0 };
        u.money += cash;
        u.stats.earned += cash;
        this.save();
        return { cash, money: u.money };
      },
      leaderboard: () => ({ laps: this.db.laps.slice(0, 10) }),
      createRoom: () => ({ room: { id: 'local', mode: m.mode, state: m.mode === 'race' ? 'lobby' : 'roam', laps: 3, bots: 3, difficulty: 'pro', host: this.me().name, members: [] } }),
      leaveRoom: () => ({}),
      ping: () => ({ s: Date.now(), c: m.c }),
    };
    const h = H[t];
    if (!h) this.fail('Multiplayer needs the SUNWAKE server. Start it with: node server.js');
    if (t !== 'register' && t !== 'login' && t !== 'resume' && t !== 'ping' && !this.key) this.fail('Please log in first');
    return h();
  }
}
