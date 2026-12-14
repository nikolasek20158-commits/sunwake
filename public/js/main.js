// SUNWAKE — starts the 3D view and runs the menus: accounts, garage, friends, rooms, chat.
import * as THREE from 'three';
import { World } from './world.js';
import { setBoatQuality } from './models.js';
import { Graphics } from './perf.js';
import { Game } from './game.js';
import { Net } from './net.js';
import { Sound } from './audio.js';
import { setupTouch, press, resetTouch } from './input.js';
import { RACE_MAP } from './maps.js';
import { showScreen, setHidden, toast, seg, icon, MEDAL_COLORS, miniBtn, invitePopup } from './ui.js';
import { BOATS, BOAT_BY_ID, PAINTS, DIFFICULTIES, LAP_OPTIONS, MAX_ROOM, rewardFor, validUsername } from './catalog.js';
import { YACHT_NAME_MAX, YACHT_STYLES, YACHT_COLORS, cleanYachtName, raceBoatOf } from './catalog.js';
import { NITRO_UPS, NITRO_MAX, nitroUpCost, nitroLevels, nitroStats } from './catalog.js';
import { YACHT_FONTS, inkCss, yachtText } from './yacht.js';
import { fmtMoney, fmtTime, ordinal, clamp, el } from './util.js';

const $ = (id) => document.getElementById(id);

const app = {
  profile: null,
  friends: { friends: [], incoming: [], outgoing: [] },
  room: null,
  leftRooms: new Set(),
  screen: 'boot',
  authed: false,
  kicked: false,
  authTab: 'register',
  solo: { difficulty: 'rookie', laps: 3 },
  lastSolo: null,
  garageIdx: 0,
  results: null,
  pauseOpen: false,
  chatOpen: false,
  restored: [], // accounts the server got back from this device's copies
};

/* ------------------------------------------------------------------ 3D setup */

let renderer;
try {
  // stencil: open boats use it to keep the sea from showing inside their hulls
  renderer = new THREE.WebGLRenderer({ antialias: true, stencil: true, powerPreference: 'high-performance' });
} catch (e) {
  $('boot-msg').textContent = 'Your browser could not start 3D graphics (WebGL). Try an up-to-date Chrome, Edge, Firefox or Safari.';
  throw e;
}
const gfx = new Graphics(renderer); // picks the resolution (and keeps adjusting it in AUTO mode)
setBoatQuality(gfx.hi); // detailed boats on AUTO and HIGH, simpler ones on LOW
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
$('stage').append(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.3, 7000);
camera.position.set(30, 6, 130);
const world = new World(renderer, scene);
world.load(RACE_MAP);
const sound = new Sound();
const net = new Net();
const game = new Game({ renderer, scene, camera, world, sound, net, app });
const touchUI = setupTouch($('touch')); // joysticks on phones and tablets
game.warmUp();

let last = performance.now(), frames = 0, errors = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.max(0, (now - last) / 1000);
  last = now;
  try {
    game.tick(dt);
  } catch (e) {
    if (errors++ < 5) console.error(e);
  }
  gfx.frame(dt * 1000, game.playing && !game.paused);
  if (++frames === 3) $('boot').classList.add('gone');
}
requestAnimationFrame(loop);

// fits the 3D view to the window: resizes, phone rotation, foldables opening or closing
let fitW = 0, fitH = 0;
function fit() {
  const w = window.innerWidth, h = window.innerHeight;
  if (w === fitW && h === fitH) return;
  fitW = w;
  fitH = h;
  gfx.onResize();
  renderer.setSize(w, h);
  game.applyView();
  game.minimap.resize();
}
fit();
window.addEventListener('resize', () => { fit(); setTimeout(fit, 300); }); // some phones report the new size late
window.addEventListener('orientationchange', () => setTimeout(fit, 300));
if (window.visualViewport) window.visualViewport.addEventListener('resize', fit);
window.addEventListener('pointerdown', () => sound.init());
window.addEventListener('keydown', () => sound.init());
document.addEventListener('click', (e) => { if (e.target.closest('button')) sound.play('click'); });

/* ------------------------------------------------------------------ helpers */

const paintOf = (boat) => (app.profile && app.profile.paints[boat] != null ? app.profile.paints[boat] : -1);
const STATUS = { menu: 'IN MENU', free: 'FREE ROAM', race: 'RACING', lobby: 'RACE LOBBY', offline: 'OFFLINE' };

function updateTopbar() {
  if (!app.profile) return;
  $('tb-name').textContent = app.profile.name;
  $('tb-money').textContent = fmtMoney(app.profile.money);
}

function setConn(ok, text) {
  $('conn-dot').className = 'dot' + (ok === true ? ' ok' : ok === false ? ' bad' : '');
  $('conn-text').textContent = text || (ok ? 'Connected to the SUNWAKE server' : "Can't reach the game server — retrying…");
}

function menuBackdrop(shift = 0.3) {
  const p = app.profile;
  game.showcase(p.boat, paintOf(p.boat), p.number, RACE_MAP, p.yacht);
  game.setViewShift(shift);
}

function hideOverlays() {
  setHidden('touch', true);
  resetTouch();
  setHidden('chat', true);
}

/* ------------------------------------------------------------------ hooks used by the game */

app.setMoney = (m) => {
  if (app.profile && typeof m === 'number') { app.profile.money = m; updateTopbar(); }
};
app.onEscape = () => {
  if (app.chatOpen) return;
  if (app.yn) { closeYachtNamer(false); return; }
  if (!$('admin').classList.contains('hidden')) { toggleAdmin(false); return; }
  if (app.screen === 'play') { if (app.pauseOpen) closePause(); else openPause(); }
  else if (app.screen === 'race' || app.screen === 'garage' || app.screen === 'friends') goMenu();
};
app.onChatKey = () => { if (!$('chat').classList.contains('hidden')) openChat(); };
app.onSoloFinish = (r) => onSoloFinish(r);

/* ------------------------------------------------------------------ login / create account */

function setAuthTab(tab) {
  app.authTab = tab;
  for (const b of document.querySelectorAll('#scr-auth .tab')) b.classList.toggle('on', b.dataset.tab === tab);
  $('auth-cta').textContent = tab === 'register' ? 'CREATE ACCOUNT' : 'LOG IN';
  $('auth-pass').setAttribute('autocomplete', tab === 'register' ? 'new-password' : 'current-password');
  $('auth-hint').textContent = net.offline
    ? 'Offline mode: no password needed. Your boats and cash are saved in this browser.'
    : tab === 'register' ? 'Pick a name your friends can find you by. 3–16 letters, numbers or _' : 'Welcome back, captain!';
  $('auth-error').textContent = '';
}
for (const b of document.querySelectorAll('#scr-auth .tab')) b.addEventListener('click', () => setAuthTab(b.dataset.tab));

function showAuth(errText = '') {
  closePause();
  setHidden('admin', true);
  game.panelOpen = false;
  app.screen = 'auth';
  showScreen('auth');
  setHidden('topbar', true);
  hideOverlays();
  game.showcase('typhoon', -1, 7, RACE_MAP);
  game.setViewShift(0.34);
  $('auth-error').textContent = errText;
}

$('auth-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = $('auth-name').value.trim();
  const password = $('auth-pass').value;
  const err = $('auth-error');
  err.textContent = '';
  if (app.authTab === 'register' && !validUsername(username)) { err.textContent = 'Names need 3–16 letters, numbers or _ (no spaces)'; return; }
  if (!username) { err.textContent = 'Type your username'; return; }
  if (!net.offline && password.length < 4) { err.textContent = 'Password needs at least 4 characters'; return; }
  if (!net.offline && !net.connected) {
    err.textContent = 'Not connected to the game server yet…';
    setHidden('auth-offline', false);
    return;
  }
  const btn = $('auth-submit');
  btn.disabled = true;
  try {
    onAuthed(await net.request(app.authTab, { username, password }));
  } catch (ex) {
    err.textContent = ex.message;
    sound.play('error');
  } finally {
    btn.disabled = false;
  }
});

$('auth-offline').addEventListener('click', async () => {
  net.goOffline();
  setConn(false, 'Offline mode · progress is saved in this browser');
  setHidden('auth-offline', true);
  setAuthTab('register');
  const tok = localStorage.getItem('sw_token_off');
  if (tok) {
    try { onAuthed(await net.request('resume', { token: tok })); } catch { /* make a new one */ }
  }
});

function onAuthed(res) {
  app.authed = true;
  app.kicked = false;
  if (res.token) localStorage.setItem(net.offline ? 'sw_token_off' : 'sw_token', res.token);
  keepSave(res.backup);
  app.profile = res.profile;
  if (res.friends) app.friends = res.friends;
  $('auth-pass').value = '';
  updateTopbar();
  goMenu();
  const back = app.restored.some((n) => n.toLowerCase() === res.profile.name.toLowerCase());
  app.restored = [];
  toast(back ? `Welcome back, ${res.profile.name}! Your account came back after the game update.` : `Welcome, ${res.profile.name}!`, 'ok');
}

/* ------------------------------------------------------------------ account copies on this device */

// The server seals a copy of your account (it can't be read or changed here) and this browser keeps it.
// If an update wipes the server's save, the game hands the copy back when it connects and your account
// returns as it was: log in as normal, no new account needed.
const SAVES_KEY = 'sw_saves';
const MAX_SAVES = 8;

function readSaves() {
  try {
    const o = JSON.parse(localStorage.getItem(SAVES_KEY) || '{}');
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  } catch {
    return {};
  }
}

function keepSave(s) {
  if (net.offline || !s || typeof s.b !== 'string' || typeof s.key !== 'string' || typeof s.at !== 'number') return;
  const all = readSaves();
  if (all[s.key] && all[s.key].at > s.at) return; // an older copy that arrived late
  all[s.key] = { b: s.b, at: s.at };
  for (const k of Object.keys(all).sort((a, b) => all[b].at - all[a].at).slice(MAX_SAVES)) delete all[k];
  try { localStorage.setItem(SAVES_KEY, JSON.stringify(all)); } catch { /* storage full or blocked */ }
}

async function handBackSaves() {
  if (net.offline) return;
  const saves = Object.values(readSaves()).filter((s) => s && typeof s.b === 'string').sort((a, b) => b.at - a.at).map((s) => s.b);
  if (!saves.length) return;
  try {
    const res = await net.request('restore', { saves: saves.slice(0, MAX_SAVES) });
    if (res && Array.isArray(res.restored)) app.restored.push(...res.restored);
  } catch { /* an older server, or not reachable: carry on as normal */ }
}

async function tryResume() {
  if (app.kicked) return;
  const tok = localStorage.getItem('sw_token');
  if (!tok) { if (!app.authed) showAuth(); return; }
  try {
    const res = await net.request('resume', { token: tok });
    if (!app.authed) { onAuthed(res); return; }
    // reconnected after the connection dropped
    keepSave(res.backup);
    app.profile = res.profile;
    if (res.friends) app.friends = res.friends;
    updateTopbar();
    refreshFriendsUI();
    toast('Reconnected to the server', 'ok');
    if (app.room) {
      app.room = null;
      if (game.mode === 'free' && game.mp) {
        try {
          const r = (await net.request('createRoom', { mode: 'free' })).room;
          app.room = r;
          game.room = r;
          game.syncMembers(r.members, app.profile.name);
        } catch { /* keep riding alone */ }
      } else if (game.mode === 'race' && game.mp) {
        toast('You were disconnected from the race', 'err');
        goMenu();
      } else if (app.screen === 'lobby') goMenu();
    }
  } catch (e) {
    // Only forget the login when the server really doesn't know it. A slow or waking server
    // (timeouts, dropped connection) keeps you logged in and tries again when it reconnects.
    if (!/expired|log in/i.test(e.message)) {
      if (!app.authed) setConn(null, 'Server is waking up… logging you in again in a moment');
      if (net.connected) setTimeout(tryResume, 3000);
      return;
    }
    localStorage.removeItem('sw_token');
    if (app.authed) { app.authed = false; showAuth('Please log in again.'); } else showAuth();
  }
}

/* ------------------------------------------------------------------ server events */

let everConnected = false;
net.on('open', async () => {
  everConnected = true;
  setConn(true);
  setHidden('auth-offline', true);
  await handBackSaves(); // first, so an account the server lost after an update is back before logging in
  tryResume();
});
net.on('backup', (m) => keepSave(m));
net.on('down', () => {
  if (net.offline) return;
  setConn(false);
  if (app.screen === 'auth' || !everConnected) setHidden('auth-offline', false);
});
net.on('close', () => {
  if (app.authed) toast('Lost connection to the server. Reconnecting…', 'err');
});
net.on('kicked', (m) => {
  app.kicked = true;
  app.authed = false;
  app.room = null;
  showAuth(m.reason || 'You logged in somewhere else.');
});
net.on('profile', (m) => {
  app.profile = m.profile;
  updateTopbar();
  if (app.screen === 'garage') renderGarage();
  if (app.screen === 'menu') renderMenu();
});
net.on('friends', (m) => {
  app.friends = m;
  refreshFriendsUI();
});
net.on('toast', (m) => {
  toast(m.text, m.kind || 'info');
  if (m.kind === 'friend') sound.play('invite');
});
net.on('invite', (m) => {
  sound.play('invite');
  invitePopup(m.from, m.mode, (yes) => answerInvite(m, yes));
});
net.on('room', (m) => onRoom(m.room));
net.on('left', (m) => { if (app.profile && m.name !== app.profile.name) toast(`${m.name} left`, 'out'); });
net.on('raceStart', (m) => {
  if (!app.room || app.room.mode !== 'race') return;
  closePause();
  enterPlayUI();
  game.startMpRace(m, app.room, app.profile);
  updateChatVisibility();
});
net.on('raceClosing', (m) => { if (game.mode === 'race' && game.mp) game.msg(`RACE ENDS IN ${m.secs} SECONDS`, true, 4); });
net.on('raceResults', (m) => onMpResults(m.standings));
net.on('st', (m) => game.onState(m));
net.on('chat', (m) => addChat(m.from, m.text));

/* ------------------------------------------------------------------ main menu */

function goMenu() {
  closePause();
  app.screen = 'menu';
  menuBackdrop(0.3);
  showScreen('menu');
  setHidden('topbar', false);
  hideOverlays();
  renderMenu();
}

function renderMenu() {
  const p = app.profile;
  if (!p) return;
  $('menu-career').textContent = `CAREER · ${p.stats.wins} WIN${p.stats.wins === 1 ? '' : 'S'} · ${p.stats.races} RACE${p.stats.races === 1 ? '' : 'S'}`;
  $('menu-boat').textContent = BOAT_BY_ID[p.boat].name + (BOAT_BY_ID[p.boat].named && p.yacht ? ' · ' + yachtText(p.yacht) : '');
  const n = app.friends.incoming.length;
  $('menu-badge').textContent = n;
  setHidden('menu-badge', n === 0);
  $('btn-sound').textContent = 'SOUND: ' + (sound.enabled ? 'ON' : 'OFF');
  setHidden('offline-tag', !net.offline);
  for (const e of document.querySelectorAll('.adm-only')) setHidden(e, !(p.admin && !net.offline));
}

for (const b of document.querySelectorAll('#menu-nav button')) {
  b.addEventListener('click', () => {
    const go = b.dataset.go;
    if (go === 'race') goRaceSetup();
    else if (go === 'free') startFree();
    else if (go === 'friends') goFriends();
    else if (go === 'garage') goGarage();
  });
}
for (const b of document.querySelectorAll('[data-back]')) b.addEventListener('click', () => goMenu());
$('btn-sound').addEventListener('click', () => { sound.init(); sound.setEnabled(!sound.enabled); renderMenu(); });

const GFX_INFO = {
  auto: 'Graphics: AUTO. Detailed boats and water. Adjusts the sharpness by itself to keep the game smooth.',
  high: 'Graphics: HIGH. Detailed boats and water at full sharpness (needs a fast device).',
  low: 'Graphics: LOW. Simpler boats and water, fewer pixels. Smoothest on slower devices.',
};
function renderGfx() {
  $('btn-gfx').textContent = gfx.label();
  $('pz-gfx').textContent = gfx.label();
}
for (const id of ['btn-gfx', 'pz-gfx']) {
  $(id).addEventListener('click', () => {
    toast(GFX_INFO[gfx.cycle()]);
    renderGfx();
    game.setQuality(gfx.hi);
  });
}
renderGfx();
$('btn-admin').addEventListener('click', () => toggleAdmin(true));

/* full screen (phones and tablets that allow it; iPhones use "Add to Home Screen" instead) */
const docEl = document.documentElement;
const canFull = !!(docEl.requestFullscreen || docEl.webkitRequestFullscreen) && !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
function renderFull() {
  const t = isFull() ? 'EXIT FULL SCREEN' : 'FULL SCREEN';
  for (const e of document.querySelectorAll('.fs-only')) {
    setHidden(e, !canFull);
    if (e.tagName === 'BUTTON') e.textContent = t;
  }
}
async function toggleFull() {
  try {
    if (isFull()) await (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else await (docEl.requestFullscreen || docEl.webkitRequestFullscreen).call(docEl, { navigationUI: 'hide' });
  } catch {
    toast('Full screen is not available in this browser', 'err');
  }
  renderFull();
}
for (const id of ['btn-full', 'pz-full']) $(id).addEventListener('click', toggleFull);
document.addEventListener('fullscreenchange', renderFull);
document.addEventListener('webkitfullscreenchange', renderFull);
renderFull();

/* on-screen buttons while playing on a phone or tablet */
for (const b of document.querySelectorAll('#touch [data-act]')) {
  b.addEventListener('click', () => {
    const a = b.dataset.act;
    if (a === 'pause') app.onEscape();
    else if (a === 'camera') press('KeyC');
    else if (a === 'reset') press('KeyR');
    else if (a === 'chat') app.onChatKey(); // straight from the tap, so the phone keyboard opens
  });
}

$('btn-logout').addEventListener('click', async () => {
  const key = net.offline ? 'sw_token_off' : 'sw_token';
  await leaveRoom();
  try { keepSave((await net.request('logout', { token: localStorage.getItem(key) })).backup); } catch { /* ignore */ }
  localStorage.removeItem(key);
  app.authed = false;
  app.profile = null;
  setAuthTab('login');
  showAuth();
});

/* ------------------------------------------------------------------ solo race */

function goRaceSetup() {
  app.screen = 'race';
  showScreen('race');
  menuBackdrop(0.3);
  renderRaceSetup();
  loadBoard();
}

function renderRaceSetup() {
  const p = app.profile, s = app.solo;
  $('race-wins').textContent = String(p.stats.wins).padStart(2, '0');
  seg($('opt-diff'), Object.values(DIFFICULTIES).map((d) => ({ value: d.id, label: d.name })), s.difficulty, (v) => { s.difficulty = v; renderRaceSetup(); });
  seg($('opt-laps'), LAP_OPTIONS.map((l) => ({ value: l, label: String(l) })), s.laps, (v) => { s.laps = v; renderRaceSetup(); });
  const ul = $('race-rewards');
  ul.textContent = '';
  ['1ST', '2ND', '3RD', '4TH+'].forEach((lbl, i) => {
    ul.append(el('li', {}, [icon('i-medal', '', MEDAL_COLORS[i]), el('span', { text: lbl }), el('b', { text: fmtMoney(rewardFor(s.difficulty, i + 1, s.laps)) })]));
  });
  const d = DIFFICULTIES[s.difficulty];
  const botBoats = [...new Set(d.boats)].map((b) => BOAT_BY_ID[b]);
  const fastest = botBoats.reduce((a, b) => (b.top > a.top ? b : a));
  const mine = BOAT_BY_ID[raceBoatOf(p.boat, p.boats)];
  // the yacht is for Free Roam only: races use the best other boat you own
  const swap = BOAT_BY_ID[p.boat].freeOnly ? `Your ${BOAT_BY_ID[p.boat].name} stays in Free Roam, so you race in your ${mine.name}. ` : '';
  $('race-tip').textContent = swap + (mine.top < fastest.top * Math.sqrt(d.skill[1]) - 0.5
    ? `Bots here drive up to the ${fastest.name}. Your ${mine.name} is slower: grab cash in easier races and buy a faster boat!`
    : `Bots drive: ${botBoats.map((b) => b.name).join(', ')}. Your ${mine.name} can win this!`);
}

async function loadBoard() {
  const ol = $('race-board');
  try {
    const res = await net.request('leaderboard');
    ol.textContent = '';
    if (!res.laps.length) ol.append(el('li', { class: 'muted', text: 'No laps yet. Be the first!' }));
    for (const e of res.laps) {
      ol.append(el('li', { class: app.profile && e.name === app.profile.name ? 'me' : '' }, [el('span', { text: e.name }), el('span', { class: 't', text: fmtTime(e.time) })]));
    }
  } catch {
    ol.textContent = '';
    ol.append(el('li', { class: 'muted', text: 'Leaderboard unavailable' }));
  }
}

$('btn-start-race').addEventListener('click', () => startSoloRace(app.solo));

async function startSoloRace(settings) {
  sound.init();
  await leaveRoom();
  app.lastSolo = { ...settings };
  net.request('raceBegin').catch(() => {});
  enterPlayUI();
  game.startSoloRace({ difficulty: settings.difficulty, laps: settings.laps, profile: app.profile });
}

let sidewaysTip = false;
function enterPlayUI() {
  closePause();
  app.screen = 'play';
  showScreen(null);
  setHidden('topbar', true);
  resetTouch();
  setHidden('touch', false); // shown only in touch mode (see style.css)
  updateChatVisibility();
  const w = window.innerWidth, h = window.innerHeight;
  if (touchUI.on && !sidewaysTip && h > w * 1.2 && w < 600) {
    sidewaysTip = true;
    toast('Tip: turn your phone sideways for a wider view');
  }
}

async function onSoloFinish(r) {
  game.hideHud();
  game.setViewShift(0.3);
  closePause();
  const diff = DIFFICULTIES[r.difficulty];
  showResults({
    eyebrow: `SOLO RACE · ${diff.name} · ${r.laps} LAP${r.laps > 1 ? 'S' : ''}`, place: r.place,
    standings: r.standings, reward: null, note: 'Saving your result…', mp: false,
  });
  try {
    const res = await net.request('raceResult', {
      difficulty: r.difficulty, laps: r.laps, place: r.place, total: r.total,
      time: Math.round(r.time * 1000) / 1000, bestLap: r.bestLap == null ? null : Math.round(r.bestLap * 1000) / 1000,
    });
    app.profile = res.profile;
    updateTopbar();
    $('res-reward').textContent = '+' + fmtMoney(res.reward);
    $('res-note').textContent = (res.record ? 'New personal best lap on the leaderboard! ' : '') + `You have ${fmtMoney(app.profile.money)}. ` + nextBoatHint();
    if (res.reward) sound.play('cash');
  } catch (e) {
    $('res-reward').textContent = '+$0';
    $('res-note').textContent = 'Could not save the result: ' + e.message;
  }
}

function nextBoatHint() {
  const p = app.profile;
  // the next real upgrade: the cheapest boat you don't own that is faster than all of yours (else any boat you don't own)
  const best = Math.max(0, ...p.boats.map((id) => (BOAT_BY_ID[id] && !BOAT_BY_ID[id].freeOnly ? BOAT_BY_ID[id].top : 0)));
  const left = BOATS.filter((b) => !p.boats.includes(b.id));
  const next = left.find((b) => !b.freeOnly && b.top > best) || left[0];
  if (!next) return 'You own every boat. Legend!';
  return p.money >= next.price ? `You can buy the ${next.name} in the garage!` : `${fmtMoney(next.price - p.money)} more for the ${next.name}.`;
}

/* ------------------------------------------------------------------ results */

function showResults(o) {
  app.screen = 'results';
  app.results = o;
  showScreen('results');
  setHidden('topbar', false);
  hideOverlays();
  $('res-eyebrow').textContent = o.eyebrow;
  $('res-title').textContent = !o.place ? 'RACE OVER' : o.place === 1 ? '1ST PLACE!' : `${ordinal(o.place)} PLACE`;
  const t = $('res-table');
  t.textContent = '';
  for (const s of o.standings) {
    t.append(el('tr', { class: s.me ? 'me' : '' }, [
      el('td', { text: s.place }),
      el('td', { text: s.name }),
      el('td', { class: 'bot', text: s.bot ? 'BOT' : '' }),
      el('td', { class: 'r', text: s.time != null ? fmtTime(s.time) : 'DNF' }),
      el('td', { class: 'r', text: s.reward ? '+' + fmtMoney(s.reward) : '' }),
    ]));
  }
  $('res-reward').textContent = o.reward == null ? '…' : '+' + fmtMoney(o.reward);
  $('res-note').textContent = o.note || '';
  setHidden('res-again', !!o.mp);
}

$('res-continue').addEventListener('click', () => {
  if (app.results && app.results.mp && app.room && app.room.mode === 'race') goLobby();
  else goMenu();
});
$('res-again').addEventListener('click', () => startSoloRace(app.lastSolo || app.solo));

function onMpResults(standings) {
  if (!(game.mode === 'race' && game.mp) || !app.profile) return;
  closePause();
  const me = standings.find((s) => !s.bot && s.name === app.profile.name);
  game.hideHud();
  game.setViewShift(0.3);
  showResults({
    eyebrow: 'ONLINE RACE · CORAL CIRCUIT', place: me ? me.place : 0,
    standings: standings.map((s) => ({ ...s, me: !s.bot && s.name === app.profile.name })),
    reward: me ? me.reward : 0, note: 'Continue to go back to the lobby and race again.', mp: true,
  });
  if (me && me.reward) sound.play('cash');
}

/* ------------------------------------------------------------------ garage */

function goGarage() {
  app.screen = 'garage';
  app.garageIdx = Math.max(0, BOATS.findIndex((b) => b.id === app.profile.boat));
  showScreen('garage');
  menuBackdrop(0.3);
  renderGarage();
}

// garage stat bars: the best boat in the shop fills a bar (nitro has room for the POWER upgrades)
const STAT_MAX = {
  top: Math.max(...BOATS.map((b) => b.top)),
  accel: Math.max(...BOATS.map((b) => b.accel)),
  handling: Math.max(1.45, ...BOATS.map((b) => b.turn * b.grip)),
  nitro: Math.max(...BOATS.map((b) => b.nitro)) * 1.2,
};

function renderGarage() {
  const p = app.profile;
  const b = BOATS[app.garageIdx];
  const owned = p.boats.includes(b.id);
  const cur = BOAT_BY_ID[p.boat];
  $('gar-owned').textContent = `${p.boats.length}/${BOATS.length}`;
  $('gar-name').textContent = b.name;
  $('gar-tag').textContent = b.tag + (owned ? (b.named && p.yacht ? ` · “${yachtText(p.yacht)}”` : '') : ` · ${fmtMoney(b.price)}`);
  const nitroOf = (d) => d.nitro * nitroStats(nitroLevels(p.nitroUps, d.id)).power; // counting the boat's POWER upgrades
  const stats = [
    ['SPEED', b.top / STAT_MAX.top, `${Math.round(b.top * 3.6)} KM/H`, b.top > cur.top],
    ['ACCEL', b.accel / STAT_MAX.accel, `${(b.top / b.accel).toFixed(1)} S`, b.accel > cur.accel],
    ['HANDLING', (b.turn * b.grip) / STAT_MAX.handling, `${Math.round(b.turn * b.grip * 70)}`, b.turn * b.grip > cur.turn * cur.grip + 1e-6],
    ['NITRO', nitroOf(b) / STAT_MAX.nitro, b.nitro ? `${Math.round(nitroOf(b) * 100)}%` : 'NONE', nitroOf(b) > nitroOf(cur) + 1e-6],
  ];
  const box = $('gar-stats');
  box.textContent = '';
  for (const [name, frac, val, up] of stats) {
    box.append(el('div', { class: 'stat' }, [
      el('span', { text: name }),
      el('div', { class: 'bar' }, [el('i', { class: up ? 'up' : '', style: `width:${Math.round(clamp(frac, 0.06, 1) * 100)}%` })]),
      el('span', { class: 'v', text: val }),
    ]));
  }
  renderNitroUps(b, owned);
  const paint = owned ? paintOf(b.id) : -1;
  const sw = $('gar-paints');
  sw.textContent = '';
  const swatch = (idx) => {
    const btn = el('button', { type: 'button', class: (idx === -1 ? 'def' : '') + (paint === idx ? ' on' : ''), title: idx === -1 ? 'Factory colors' : 'Paint', 'aria-label': idx === -1 ? 'Factory colors' : 'Paint ' + PAINTS[idx] });
    if (idx >= 0) btn.style.background = PAINTS[idx];
    btn.disabled = !owned;
    btn.addEventListener('click', () => setPaint(b.id, idx));
    return btn;
  };
  sw.append(swatch(-1));
  PAINTS.forEach((_, i) => sw.append(swatch(i)));
  const act = $('gar-action'), txt = $('gar-action-text'), hint = $('gar-hint');
  setHidden('gar-yname', !(owned && b.named));
  // the yacht cruises Free Roam only (no nitro, no races)
  const free = b.freeOnly ? ` Free Roam only, no nitro: in races you drive your ${BOAT_BY_ID[raceBoatOf(b.id, p.boats)].name}.` : '';
  if (owned && p.boat === b.id) {
    txt.textContent = 'SELECTED';
    act.disabled = true;
    hint.textContent = (b.named ? 'This is your yacht. Change its name and lettering above!' : 'This is your boat. Upgrade its nitro and pick a paint job above!') + free;
  } else if (owned) {
    txt.textContent = 'SELECT BOAT';
    act.disabled = false;
    hint.textContent = 'You own this boat.' + (b.nitro > 0 ? ' Its nitro upgrades stay with it.' : '') + free;
  } else {
    txt.textContent = 'BUY · ' + fmtMoney(b.price);
    act.disabled = p.money < b.price;
    hint.textContent = (p.money < b.price
      ? `You need ${fmtMoney(b.price - p.money)} more. Win races, grab coins and jump ramps for cash!`
      : 'You can afford this one!') + free + (b.named ? ' You get to name it when you buy it.' : b.nitro > 0 ? ' Once it is yours, you can upgrade its nitro here.' : '');
  }
  // while the naming panel is open, keep showing the name being typed
  game.setShowBoat(b.id, paint, p.number, app.yn ? ynValue() : p.yacht);
}

/** Nitro upgrades for an owned boat with nitro (every boat but the yacht): POWER, DURATION and RECHARGE, 5 levels each. */
function renderNitroUps(b, owned) {
  const show = owned && b.nitro > 0;
  setHidden('gar-nitro', !show);
  if (!show) return;
  const p = app.profile;
  const lv = nitroLevels(p.nitroUps, b.id);
  const st = nitroStats(lv);
  // boost push, how long a full tank lasts, how long an empty one takes to fill up
  const vals = [`+${Math.round((st.power - 1) * 100)}%`, `${(100 / st.drain).toFixed(1)} S`, `${Math.round(100 / st.regen)} S`];
  const rows = $('gar-nitro-rows');
  rows.textContent = '';
  NITRO_UPS.forEach((u, i) => {
    const cost = lv[i] < NITRO_MAX ? nitroUpCost(b, lv[i] + 1) : 0;
    const btn = el('button', {
      type: 'button', class: 'mini ' + (cost ? 'go' : 'max'), text: cost ? '+ ' + fmtMoney(cost) : 'MAX',
      title: cost ? `${u.info}: level ${lv[i] + 1} for ${fmtMoney(cost)}` : `${u.info}: fully upgraded`,
      'aria-label': cost ? `Upgrade nitro ${u.name.toLowerCase()} to level ${lv[i] + 1} for ${fmtMoney(cost)}` : `Nitro ${u.name.toLowerCase()} is maxed out`,
    });
    btn.disabled = !cost || p.money < cost || !!app.nupBusy;
    if (cost) btn.addEventListener('click', () => buyNitroUp(b, i));
    rows.append(el('div', { class: 'nup-row', title: u.info }, [
      el('span', { text: u.name }),
      el('span', { class: 'pips', 'aria-label': `Level ${lv[i]} of ${NITRO_MAX}` }, Array.from({ length: NITRO_MAX }, (_, k) => el('i', { class: k < lv[i] ? 'on' : null }))),
      el('span', { class: 'v', text: vals[i] }),
      btn,
    ]));
  });
}

async function buyNitroUp(b, i) {
  if (app.nupBusy) return;
  const u = NITRO_UPS[i];
  app.nupBusy = true;
  renderGarage();
  try {
    const res = await net.request('nitroUp', { boat: b.id, stat: u.id });
    app.profile = res.profile;
    updateTopbar();
    sound.play('cash');
    toast(`${b.name}: NITRO ${u.name} is now level ${res.level}!`, 'money');
  } catch (e) {
    toast(e.message, 'err');
    sound.play('error');
  }
  app.nupBusy = false;
  if (app.screen === 'garage') renderGarage();
}

$('gar-prev').addEventListener('click', () => { app.garageIdx = (app.garageIdx + BOATS.length - 1) % BOATS.length; renderGarage(); });
$('gar-next').addEventListener('click', () => { app.garageIdx = (app.garageIdx + 1) % BOATS.length; renderGarage(); });
$('gar-action').addEventListener('click', async () => {
  const b = BOATS[app.garageIdx];
  let bought = false;
  try {
    if (app.profile.boats.includes(b.id)) {
      app.profile = (await net.request('select', { boat: b.id })).profile;
      toast(`${b.name} selected`, 'ok');
    } else {
      app.profile = (await net.request('buy', { boat: b.id })).profile;
      sound.play('cash');
      toast(`You bought the ${b.name}!`, 'money');
      bought = true;
    }
    updateTopbar();
    renderGarage();
    if (bought && b.named) openYachtNamer(true); // a brand-new yacht: ask what it should be called
  } catch (e) {
    toast(e.message, 'err');
    sound.play('error');
  }
});

$('gar-yname').addEventListener('click', () => openYachtNamer(false));

/* ------------------------------------------------------------------ name your yacht */

const ynFont = (style, px) => (YACHT_FONTS[style] || YACHT_FONTS.classic).css.replace('1em', px + 'px');
/** The name, lettering and finish picked so far (the name may be empty while typing). */
function ynValue() {
  const s = app.yn;
  return { name: cleanYachtName(s.name), style: s.style, color: s.color };
}

function openYachtNamer(first = false) {
  const p = app.profile;
  if (!p || !p.boats.includes('yacht')) return;
  const y = p.yacht || { name: p.name, style: 'classic', color: 'chrome' };
  app.yn = { name: y.name, style: y.style, color: y.color };
  // show the yacht behind the panel, swing the camera round to its stern
  app.garageIdx = Math.max(0, BOATS.findIndex((b) => b.id === 'yacht'));
  if (app.screen === 'garage') renderGarage();
  game.focusShow(true);
  $('yname-title').textContent = first ? 'NAME YOUR YACHT' : 'RENAME YOUR YACHT';
  $('yname-later').textContent = first ? 'LATER' : 'CANCEL';
  $('yname-input').value = y.name;
  $('yname-err').textContent = '';
  setHidden('yname', false);
  document.body.classList.add('yn-open');
  renderYachtNamer();
  setTimeout(() => {
    const i = $('yname-input');
    if (!app.yn) return;
    i.focus({ preventScroll: true });
    i.select();
  }, 60);
}

function closeYachtNamer(saved) {
  if (!app.yn) return;
  app.yn = null;
  setHidden('yname', true);
  document.body.classList.remove('yn-open');
  $('yname-input').blur();
  game.focusShow(false);
  if (!saved && app.profile && app.profile.yacht) game.previewYacht(app.profile.yacht); // put the saved name back
  if (app.screen === 'garage') renderGarage();
}

function renderYachtNamer() {
  if (!app.yn) return;
  const y = ynValue();
  const sample = y.name || 'Niki';
  // the strip of white hull with the name on it
  const box = $('yname-prev'), span = $('yname-prev-text'), st = YACHT_FONTS[y.style];
  span.textContent = yachtText({ ...y, name: sample });
  span.style.font = ynFont(y.style, 46 * st.size);
  span.style.letterSpacing = st.spacing + 'em';
  span.style.backgroundImage = inkCss(y.color);
  span.style.opacity = y.name ? '1' : '.28';
  const fit = () => {
    span.style.fontSize = 46 * st.size + 'px';
    const k = Math.min(1, (box.clientWidth * 0.86) / Math.max(1, span.offsetWidth));
    span.style.fontSize = 46 * st.size * k + 'px';
  };
  fit();
  if (document.fonts) document.fonts.load(ynFont(y.style, 46), span.textContent).then(() => { if (app.yn) fit(); }).catch(() => {});
  $('yname-count').textContent = `${y.name.length}/${YACHT_NAME_MAX}`;
  // lettering buttons show the name in every style
  const styles = $('yname-styles');
  if (!styles.children.length) {
    for (const s of YACHT_STYLES) {
      styles.append(el('button', { type: 'button', 'data-style': s.id, onclick: () => { app.yn.style = s.id; renderYachtNamer(); } }, [el('b'), el('small', { text: s.name })]));
    }
  }
  for (const btn of styles.children) {
    const id = btn.dataset.style, fs = YACHT_FONTS[id];
    const t = yachtText({ name: sample, style: id });
    const b = btn.firstElementChild;
    b.textContent = t;
    b.style.font = ynFont(id, Math.round(Math.max(11, Math.min(22, (22 * 6) / Math.max(6, t.length * (1 + fs.spacing)))) * fs.size));
    b.style.letterSpacing = fs.spacing + 'em';
    btn.classList.toggle('on', id === y.style);
  }
  const colors = $('yname-colors');
  if (!colors.children.length) {
    for (const c of YACHT_COLORS) {
      colors.append(el('button', { type: 'button', 'data-color': c.id, onclick: () => { app.yn.color = c.id; renderYachtNamer(); } }, [el('i', { style: `background:${inkCss(c.id)}` }), c.name]));
    }
  }
  for (const btn of colors.children) btn.classList.toggle('on', btn.dataset.color === y.color);
  // and the 3D yacht behind the panel
  game.previewYacht(y);
}

$('yname-input').addEventListener('input', (e) => {
  if (!app.yn) return;
  const inp = e.target, raw = inp.value;
  const ok = raw.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9 .'&-]/g, '');
  if (ok !== raw) inp.value = ok;
  $('yname-err').textContent = ok !== raw ? "Letters A–Z, numbers, spaces and . ' & - only" : '';
  app.yn.name = ok;
  renderYachtNamer();
});
$('yname-input').addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') { e.preventDefault(); closeYachtNamer(false); }
});
$('yname-later').addEventListener('click', () => closeYachtNamer(false));
$('yname-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!app.yn) return;
  const y = ynValue();
  if (!y.name) {
    $('yname-err').textContent = 'Type a name for your yacht';
    sound.play('error');
    return;
  }
  const btn = $('yname-save');
  btn.disabled = true;
  try {
    app.profile = (await net.request('nameYacht', y)).profile;
    toast(`Your yacht is now called ${yachtText(app.profile.yacht)}`, 'ok');
    closeYachtNamer(true);
    updateTopbar();
  } catch (err) {
    $('yname-err').textContent = err.message;
    sound.play('error');
  } finally {
    btn.disabled = false;
  }
});

async function setPaint(boat, idx) {
  try {
    app.profile = (await net.request('paint', { boat, color: idx })).profile;
    renderGarage();
  } catch (e) {
    toast(e.message, 'err');
  }
}

/* ------------------------------------------------------------------ friends */

function goFriends() {
  app.screen = 'friends';
  showScreen('friends');
  menuBackdrop(0.42);
  $('fr-me').textContent = app.profile.name;
  $('fr-error').textContent = '';
  renderFriends();
  if (!net.offline && !touchUI.on) setTimeout(() => $('fr-input').focus(), 60);
}

function refreshFriendsUI() {
  if (app.screen === 'friends') renderFriends();
  if (app.screen === 'menu') renderMenu();
  if (app.screen === 'lobby') renderLobby();
  if (app.pauseOpen) renderPauseFriends();
}

function renderFriends() {
  const F = app.friends, off = net.offline;
  $('fr-offline').textContent = off ? 'You are playing offline. Friends and multiplayer need the SUNWAKE server: start it with "node server.js" and open the address it prints.' : '';
  $('fr-input').disabled = off;
  const req = $('fr-requests');
  req.textContent = '';
  for (const n of F.incoming) {
    req.append(el('li', {}, [
      el('span', { class: 'nm', text: n }, [el('span', { class: 'st on', text: 'wants to be your friend' })]),
      el('span', { class: 'acts' }, [miniBtn('ACCEPT', 'yes', () => friendCall('friendRespond', { name: n, accept: true })), miniBtn('DECLINE', 'no', () => friendCall('friendRespond', { name: n, accept: false }))]),
    ]));
  }
  for (const n of F.outgoing) {
    req.append(el('li', {}, [
      el('span', { class: 'nm', text: n }, [el('span', { class: 'st', text: 'request sent · waiting' })]),
      el('span', { class: 'acts' }, [miniBtn('CANCEL', 'no', () => friendCall('friendCancel', { name: n }))]),
    ]));
  }
  setHidden('fr-req-wrap', !F.incoming.length && !F.outgoing.length);
  const list = $('fr-list');
  list.textContent = '';
  const onlineN = F.friends.filter((f) => f.online).length;
  $('fr-count').textContent = F.friends.length ? `· ${onlineN}/${F.friends.length} ONLINE` : '';
  if (!F.friends.length) list.append(el('li', { class: 'empty', text: off ? 'Friends need the online server.' : 'No friends yet. Type a username above and send a request!' }));
  const sorted = [...F.friends].sort((a, b) => (b.online - a.online) || a.name.localeCompare(b.name));
  for (const f of sorted) {
    const acts = [];
    if (f.online) {
      if (f.joinable) acts.push(miniBtn('JOIN', 'yes', () => joinFriend(f.name)));
      acts.push(miniBtn('RIDE', 'go', () => inviteFriend(f.name, 'free')));
      acts.push(miniBtn('RACE', 'cy', () => inviteFriend(f.name, 'race')));
    }
    acts.push(miniBtn('✕', 'no', async () => {
      if (window.confirm(`Remove ${f.name} from your friends?`)) await friendCall('friendRemove', { name: f.name });
    }));
    const boat = BOAT_BY_ID[f.boat];
    list.append(el('li', {}, [
      el('span', { class: 'sdot' + (f.online ? ' on' : '') }),
      el('span', { class: 'nm', text: f.name }, [el('span', { class: 'st' + (f.online ? ' on' : ''), text: f.online ? `online · ${STATUS[f.status] || 'online'}${boat ? ' · ' + boat.name : ''}` : 'offline' })]),
      el('span', { class: 'acts' }, acts),
    ]));
  }
}

async function friendCall(t, data) {
  try {
    await net.request(t, data);
  } catch (e) {
    toast(e.message, 'err');
    sound.play('error');
  }
}

$('fr-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = $('fr-input').value.trim();
  $('fr-error').textContent = '';
  if (!name) return;
  try {
    const res = await net.request('friendRequest', { name });
    $('fr-input').value = '';
    if (!res.accepted) toast(`Friend request sent to ${res.name}`, 'friend');
  } catch (ex) {
    $('fr-error').textContent = ex.message;
    sound.play('error');
  }
});

/* ------------------------------------------------------------------ rooms (multiplayer) */

async function inviteFriend(name, mode) {
  try {
    const res = await net.request('invite', { name, mode });
    toast(`Invite sent to ${name}`, 'friend');
    enterRoom(res.room);
  } catch (e) {
    toast(e.message, 'err');
    sound.play('error');
  }
}

async function joinFriend(name) {
  try {
    enterRoom((await net.request('joinFriend', { name })).room);
  } catch (e) {
    toast(e.message, 'err');
    sound.play('error');
  }
}

async function answerInvite(m, yes) {
  try {
    const res = await net.request('inviteRespond', { roomId: m.roomId, accept: yes });
    if (yes && res.room) enterRoom(res.room);
  } catch (e) {
    toast(e.message, 'err');
  }
}

function enterRoom(room) {
  app.leftRooms.delete(room.id);
  app.room = room;
  if (room.mode === 'free') {
    if (game.mode === 'free' && game.mp && game.room && game.room.id === room.id) {
      game.syncMembers(room.members, app.profile.name);
      return;
    }
    startFree(room);
  } else goLobby();
}

function onRoom(room) {
  if (app.leftRooms.has(room.id)) return;
  const prev = app.room && app.room.id === room.id ? app.room : null;
  app.room = room;
  if (prev && app.profile) {
    const before = new Set(prev.members.map((m) => m.name));
    for (const m of room.members) if (!before.has(m.name) && m.name !== app.profile.name) toast(`${m.name} joined!`, 'friend');
  }
  if (room.mode === 'free' && game.mode === 'free' && game.mp) {
    game.room = room;
    game.syncMembers(room.members, app.profile.name);
  }
  if (app.screen === 'lobby') renderLobby();
  if (app.screen === 'friends') renderFriends();
  if (app.pauseOpen) { renderPauseFriends(); renderPausePlayers(); }
  updateChatVisibility();
}

async function leaveRoom() {
  const r = app.room;
  if (!r) return;
  app.leftRooms.add(r.id);
  app.room = null;
  if (net.offline) return;
  try { await net.request('leaveRoom'); } catch { /* gone anyway */ }
}

async function startFree(room = null) {
  sound.init();
  if (!room) {
    await leaveRoom();
    if (!net.offline) {
      try { room = (await net.request('createRoom', { mode: 'free' })).room; } catch { room = null; }
    }
  }
  app.room = net.offline ? null : room;
  enterPlayUI();
  game.startFree({ profile: app.profile, room: app.room });
  updateChatVisibility();
}

/* ------------------------------------------------------------------ race lobby */

function goLobby() {
  closePause();
  app.screen = 'lobby';
  menuBackdrop(0.3);
  showScreen('lobby');
  setHidden('topbar', false);
  setHidden('touch', true);
  resetTouch();
  renderLobby();
  updateChatVisibility();
}

function renderLobby() {
  const r = app.room;
  if (!r || r.mode !== 'race') return;
  const me = app.profile.name;
  const host = r.host === me;
  const ul = $('lobby-members');
  ul.textContent = '';
  for (const m of r.members) {
    ul.append(el('li', {}, [
      el('span', { class: 'sdot on' }),
      el('span', { class: 'nm', text: m.name + (m.name === me ? ' (you)' : '') }, [el('span', { class: 'st', text: BOAT_BY_ID[m.boat] ? BOAT_BY_ID[m.boat].name : '' })]),
      m.name === r.host ? el('span', { class: 'host', text: 'HOST' }) : null,
    ]));
  }
  const open = MAX_ROOM - r.members.length;
  if (open > 0) ul.append(el('li', { class: 'empty', text: `${open} open slot${open > 1 ? 's' : ''} · invite friends →` }));
  const cfg = (o) => net.request('roomConfig', o).catch((e) => toast(e.message, 'err'));
  seg($('lobby-laps'), LAP_OPTIONS.map((l) => ({ value: l, label: String(l) })), r.laps, (v) => cfg({ laps: v }), !host);
  seg($('lobby-bots'), [0, 1, 2, 3, 4, 5].map((n) => ({ value: n, label: n === 0 ? 'NONE' : String(n) })), r.bots, (v) => cfg({ bots: v }), !host);
  seg($('lobby-diff'), Object.values(DIFFICULTIES).map((d) => ({ value: d.id, label: d.name })), r.difficulty, (v) => cfg({ difficulty: v }), !host);
  const racers = Math.min(8, r.members.length + r.bots);
  const grid = r.bots === 0 ? `Friends only, no bots (${racers} boat${racers > 1 ? 's' : ''}).` : `${racers} boats on the grid.`;
  $('lobby-hint').textContent = r.state !== 'lobby'
    ? 'A race is running in this room. Hang tight!'
    : host
      ? `${grid} ${r.members.length < 2 ? 'Invite friends from the list' + (r.bots ? ', or race the bots.' : '.') : 'Everyone ready? Hit start!'}`
      : `Waiting for ${r.host} to start the race… ${grid}`;
  $('lobby-start').disabled = !host || r.state !== 'lobby';
  const fl = $('lobby-friends');
  fl.textContent = '';
  const inRoom = new Set(r.members.map((m) => m.name));
  const cands = app.friends.friends.filter((f) => f.online && !inRoom.has(f.name));
  if (!cands.length) fl.append(el('li', { class: 'empty', text: app.friends.friends.length ? 'No other friends online right now' : 'Add friends in MULTIPLAYER first' }));
  for (const f of cands) {
    fl.append(el('li', {}, [
      el('span', { class: 'sdot on' }),
      el('span', { class: 'nm', text: f.name }, [el('span', { class: 'st on', text: STATUS[f.status] || 'online' })]),
      el('span', { class: 'acts' }, [miniBtn('INVITE', 'cy', () => inviteFriend(f.name, 'race'))]),
    ]));
  }
}

$('lobby-start').addEventListener('click', () => net.request('roomStart').catch((e) => toast(e.message, 'err')));
$('lobby-leave').addEventListener('click', async () => { await leaveRoom(); goMenu(); });

/* ------------------------------------------------------------------ pause */

function openPause() {
  if (!game.playing || app.screen !== 'play') return;
  app.pauseOpen = true;
  game.setPaused(true);
  showScreen('pause');
  $('pz-mode').textContent = game.mode === 'race'
    ? (game.mp ? 'ONLINE RACE · CORAL CIRCUIT' : 'SOLO RACE · CORAL CIRCUIT')
    : (game.mp ? 'FREE ROAM · ONLINE' : 'FREE ROAM · SUNSET ISLANDS');
  setHidden('pz-invite', !(game.mode === 'free' && game.mp));
  setHidden('pz-friends', true);
  renderPausePlayers();
  $('pz-reset').disabled = !!(game.player && game.player.driver);
}

function closePause() {
  if (!app.pauseOpen) return;
  app.pauseOpen = false;
  game.setPaused(false);
  showScreen(null);
}

function renderPausePlayers() {
  const list = game.mode === 'free' && game.mp ? game.otherPlayers() : [];
  setHidden('pz-players-wrap', !list.length);
  const ul = $('pz-players');
  ul.textContent = '';
  for (const p of list) {
    ul.append(el('li', {}, [
      el('span', { class: 'sdot' + (p.seen ? ' on' : '') }),
      el('span', { class: 'nm', text: p.name }),
      el('span', { class: 'acts' }, [miniBtn('GO TO', 'cy', async () => {
        if (game.teleportTo(p.name)) closePause();
        else toast(`Can't find ${p.name} on the water yet`, 'err');
      })]),
    ]));
  }
}

function renderPauseFriends() {
  const ul = $('pz-friends');
  if (ul.classList.contains('hidden')) return;
  ul.textContent = '';
  const inRoom = new Set(((app.room && app.room.members) || []).map((m) => m.name));
  const cands = app.friends.friends.filter((f) => f.online && !inRoom.has(f.name));
  if (!cands.length) ul.append(el('li', { class: 'empty', text: 'No friends online right now' }));
  for (const f of cands) {
    ul.append(el('li', {}, [el('span', { class: 'nm', text: f.name }), el('span', { class: 'acts' }, [miniBtn('INVITE', 'go', () => inviteFriend(f.name, 'free'))])]));
  }
}

$('pz-resume').addEventListener('click', () => closePause());
$('pz-reset').addEventListener('click', () => { closePause(); game.resetPlayer(); });
$('pz-invite').addEventListener('click', () => {
  const ul = $('pz-friends');
  setHidden(ul, !ul.classList.contains('hidden'));
  renderPauseFriends();
});
$('pz-quit').addEventListener('click', async () => {
  closePause();
  await leaveRoom();
  goMenu();
});

/* ------------------------------------------------------------------ chat */

function updateChatVisibility() {
  const show = !!app.room && !net.offline && (app.screen === 'play' || app.screen === 'lobby') && app.room.members.length > 1;
  setHidden('chat', !show);
  setHidden('t-chat', !(show && app.screen === 'play'));
  if (!show && app.chatOpen) closeChat();
}

function openChat() {
  app.chatOpen = true;
  game.chatOpen = true;
  document.body.classList.add('chatting');
  const inp = $('chat-input');
  setHidden(inp, false);
  inp.value = '';
  inp.focus();
}

function closeChat() {
  app.chatOpen = false;
  game.chatOpen = false;
  document.body.classList.remove('chatting');
  const inp = $('chat-input');
  setHidden(inp, true);
  inp.blur();
}

$('chat-input').addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    e.preventDefault();
    const text = e.target.value.trim();
    if (text) net.request('chat', { text }).catch(() => {});
    closeChat();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    closeChat();
  }
});
$('chat-input').addEventListener('blur', () => { if (app.chatOpen) closeChat(); });
document.addEventListener('keydown', (e) => {
  if (app.screen === 'lobby' && e.key === 'Enter' && !app.chatOpen && e.target === document.body && !$('chat').classList.contains('hidden')) openChat();
});

function addChat(from, text) {
  const log = $('chat-log');
  const li = el('li', {}, [el('b', { text: from }), document.createTextNode(text)]);
  log.append(li);
  while (log.children.length > 8) log.firstElementChild.remove();
  setTimeout(() => li.classList.add('old'), 9000);
  if (app.profile && from !== app.profile.name) sound.play('click');
}

/* ------------------------------------------------------------------ admin panel (double-tap P) */

let lastP = 0;
document.addEventListener('keydown', (e) => {
  if (e.code !== 'KeyP' || e.repeat) return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  if (!app.profile || !app.profile.admin || net.offline) return;
  const now = performance.now();
  if (now - lastP < 450) { lastP = 0; toggleAdmin(); } else lastP = now;
});

function toggleAdmin(open = $('admin').classList.contains('hidden')) {
  if (open && !(app.profile && app.profile.admin)) return;
  setHidden('admin', !open);
  game.panelOpen = open;
  if (open) {
    if (!$('adm-name').value) $('adm-name').value = app.profile.name;
    $('adm-error').textContent = '';
    loadAdminPlayers();
  } else if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
}

const shortMoney = (v) => (v >= 1e6 ? v / 1e6 + 'M' : v >= 1e3 ? v / 1e3 + 'K' : String(v));
for (const v of [1000, 10000, 100000, 1000000]) {
  const b = el('button', { type: 'button', class: 'mini', text: '$' + shortMoney(v) });
  b.addEventListener('click', () => { $('adm-amount').value = v; });
  $('adm-quick').append(b);
}
$('adm-close').addEventListener('click', () => toggleAdmin(false));
$('adm-me').addEventListener('click', () => { $('adm-name').value = app.profile.name; });
$('adm-form').addEventListener('submit', (e) => {
  e.preventDefault();
  adminGive($('adm-name').value.trim(), parseInt($('adm-amount').value, 10));
});
let admTimer = 0;
$('adm-q').addEventListener('input', () => { clearTimeout(admTimer); admTimer = setTimeout(loadAdminPlayers, 250); });

async function adminGive(name, amount) {
  const err = $('adm-error');
  err.textContent = '';
  if (!name) { err.textContent = 'Type a username'; return; }
  if (!Number.isInteger(amount) || amount === 0) { err.textContent = 'Type an amount'; return; }
  try {
    const res = await net.request('adminGive', { name, amount });
    if (res.profile) {
      app.profile = res.profile;
      updateTopbar();
      if (app.screen === 'menu') renderMenu();
      if (app.screen === 'garage') renderGarage();
      if (app.screen === 'race') renderRaceSetup();
    }
    toast(res.given >= 0 ? `Gave ${fmtMoney(res.given)} to ${res.name} · now ${fmtMoney(res.money)}` : `Took ${fmtMoney(-res.given)} from ${res.name} · now ${fmtMoney(res.money)}`, 'money');
    sound.play('cash');
    loadAdminPlayers();
  } catch (ex) {
    err.textContent = ex.message;
    sound.play('error');
  }
}

async function loadAdminPlayers() {
  const ul = $('adm-players');
  try {
    const res = await net.request('adminPlayers', { q: $('adm-q').value });
    $('adm-total').textContent = `· ${res.total}`;
    ul.textContent = '';
    if (!res.players.length) ul.append(el('li', { class: 'empty', text: 'No players found' }));
    for (const p of res.players) {
      const mine = app.profile && p.name === app.profile.name;
      ul.append(el('li', {}, [
        el('span', { class: 'sdot' + (p.online ? ' on' : '') }),
        el('span', { class: 'nm', text: p.name + (mine ? ' (you)' : '') }, [el('span', { class: 'st' + (p.online ? ' on' : ''), text: fmtMoney(p.money) + (p.online ? ' · online' : '') })]),
        el('span', { class: 'acts' }, [
          miniBtn('+1K', 'go', () => adminGive(p.name, 1000)),
          miniBtn('+10K', 'go', () => adminGive(p.name, 10000)),
          miniBtn('PICK', '', async () => { $('adm-name').value = p.name; }),
        ]),
      ]));
    }
  } catch (e) {
    ul.textContent = '';
    ul.append(el('li', { class: 'empty', text: e.message }));
  }
}

// handy for testing on your own computer
if (/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) window.SUNWAKE = { game, app, net };

/* ------------------------------------------------------------------ start */

setAuthTab(localStorage.getItem('sw_token') ? 'login' : 'register');
showAuth();
if (location.protocol === 'file:') {
  net.goOffline();
  setConn(false, 'Offline mode · open the game through the server to play with friends');
  setAuthTab('register');
} else {
  setConn(null, 'Connecting to the SUNWAKE server…');
  net.connect();
  setTimeout(() => { if (!net.connected && !net.offline) setHidden('auth-offline', false); }, 3500);
}
