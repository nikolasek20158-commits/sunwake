// The 3D game: boats, solo races with bots, free roam, multiplayer sync, HUD.
import * as THREE from 'three';
import { BoatBody, collideStatic, collideBoats, collideBuoys } from './physics.js';
import { createBoatModel, repaintBoat, disposeObject, animateBoat, setBoatQuality, boatQualityHi, renameYacht } from './models.js';
import { RACE_MAP, FREE_MAP } from './maps.js';
import { Race } from './race.js';
import { BotDriver } from './bots.js';
import { ChaseCamera, OrbitCamera, MouseLook } from './camera.js';
import { Spray, Wake } from './effects.js';
import { Minimap } from './minimap.js';
import { input, pollInput, consume, clearPressed, touchFeedback } from './input.js';
import { waterHeight, WAVE_PERIOD } from './water.js';
import { BOATS, BOAT_BY_ID, PAINTS, DIFFICULTIES, BOT_NAMES, stuntCash, raceBoatOf, nitroLevels, nitroStats } from './catalog.js';
import { clamp, lerp, fmtTime, fmtMoney, ordinal, mulberry32, el } from './util.js';
import { look } from './look.js';

const H = 1 / 120;              // physics step (s)
const INTERP_DELAY = 140;       // ms: remote boats are shown slightly in the past so they move smoothly
const wrapT = (t) => ((t % WAVE_PERIOD) + WAVE_PERIOD) % WAVE_PERIOD;
export const paintHex = (i) => (Number.isInteger(i) && i >= 0 && i < PAINTS.length ? PAINTS[i] : null);
const yachtKey = (y) => (y ? `${y.name}|${y.style}|${y.color}` : '');
const r2 = (v) => Math.round(v * 100) / 100;
const r4 = (v) => Math.round(v * 10000) / 10000;

const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _r = new THREE.Vector3();
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion();

class Boat {
  constructor(scene, o) {
    this.scene = scene;
    this.id = o.id;
    this.name = o.name || '';
    this.kind = o.kind;            // 'player' | 'bot' | 'remote' | 'show'
    this.isBot = !!o.isBot || o.kind === 'bot';
    this.def = BOAT_BY_ID[o.boat] || BOAT_BY_ID.skipper;
    this.paint = Number.isInteger(o.paint) ? o.paint : -1;
    this.number = o.number ?? 7;
    this.skill = o.skill ?? 1;
    this.yacht = this.def.named ? o.yacht || null : null; // the name painted on a yacht
    this.size = Math.max(1, this.def.length / 7.7);       // 1 for speedboats, ~6.5 for the yacht
    this.body = new BoatBody(this.def);
    this.model = createBoatModel(this.def, { paint: paintHex(this.paint), number: this.number, yacht: this.yacht });
    scene.add(this.model);
    this.wake = o.kind === 'show' ? null : new Wake(scene);
    this.color = paintHex(this.paint) || this.def.colors.main;
    this.driver = null;
    this.racer = null;
    this.label = null;
    this.sprayAcc = 0;
    this.sideAcc = 0;
    this.snaps = [];
    this.seen = false;
    this.lastSnap = 0;
    this.lastSafe = { x: 0, z: 0, yaw: 0 };
    this.safeTimer = 0;
  }

  place(x, z, yaw, tw) {
    this.body.setPose(x, z, yaw, tw);
    this.model.position.copy(this.body.pos);
    this.model.quaternion.copy(this.body.quat);
    if (this.wake) this.wake.break();
    this.lastSafe = { x, z, yaw };
  }

  repaint(paint) {
    this.paint = paint;
    repaintBoat(this.model, paintHex(paint));
    this.color = paintHex(paint) || this.def.colors.main;
  }

  /** Build the model again (after the graphics setting changed), keeping where it is. */
  rebuild() {
    const old = this.model;
    this.model = createBoatModel(this.def, { paint: paintHex(this.paint), number: this.number, yacht: this.yacht });
    this.model.position.copy(old.position);
    this.model.quaternion.copy(old.quaternion);
    this.model.visible = old.visible;
    this.scene.add(this.model);
    this.scene.remove(old);
    disposeObject(old);
  }

  dispose() {
    if (this.hornVoice) { this.hornVoice.stop(); this.hornVoice = null; }
    this.scene.remove(this.model);
    disposeObject(this.model);
    if (this.wake) this.wake.dispose();
    if (this.label) this.label.remove();
    this.label = null;
  }
}

export class Game {
  constructor({ renderer, scene, camera, world, sound, net, app }) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.world = world;
    this.sound = sound;
    this.net = net;
    this.app = app;
    this.hiQuality = boatQualityHi(); // detailed boats and water (GRAPHICS: AUTO and HIGH)
    this.mode = 'none';           // 'show' | 'race' | 'free'
    this.boats = [];              // boats simulated on this computer
    this.remotes = new Map();     // boats driven by other players (or by the host's bots)
    this.player = null;
    this.show = null;
    this.showZoom = 1;            // the menu camera moves in a little while the yacht is being named
    this.race = null;
    this.mp = false;              // multiplayer race / online free-roam room
    this.room = null;
    this.isHost = false;
    this.paused = false;
    this.chatOpen = false;
    this.panelOpen = false;
    this.hudOn = false;
    this.viewShift = 0;
    this.chase = new ChaseCamera(camera);
    this.orbit = new OrbitCamera(camera);
    this.look = new MouseLook();
    this.look.attach(renderer.domElement, () => (this.playing ? !this.paused && !this.chatOpen && !this.panelOpen : !!this.show));
    this.spray = new Spray(scene);
    this.minimap = new Minimap(document.getElementById('minimap'));
    this.labels = document.getElementById('labels');
    this.simTime = net.now() / 1000;
    this.tw = wrapT(this.simTime);
    this.clock = 0;
    this.buoyScratch = [];
    this.lastSend = 0;
    this.hudTimer = 0;
    this.mapTimer = 0;
    this.msgUntil = 0;
    this.countMark = null;
    this.coinsGot = 0;
    this.hitCool = 0;
    this.wasBoosting = false;
    this.landing = null;  // a jump that just landed, watched for a moment to see if the boat flips over
    this.airOn = false;   // the jump meter is showing
    this.airUntil = 0;    // ... until then, with a landed jump's final numbers
    const $ = (id) => document.getElementById(id);
    this.hudEl = $('hud');
    this.hud = {
      pos: $('hud-pos'), posOf: $('hud-pos-of'), lap: $('hud-lap'), time: $('hud-time'), best: $('hud-best'),
      standings: $('hud-standings'), mode: $('hud-mode'), money: $('hud-money'), coins: $('hud-coins'),
      players: $('hud-players'), big: $('hud-big'), msg: $('hud-msg'), speed: $('hud-speed'), nitro: $('hud-nitro'),
      pops: $('hud-pops'), help: $('hud-help'), boost: $('boost-fx'),
      air: $('hud-air'), airT: $('hud-air-t'), airH: $('hud-air-h'), airHl: $('hud-air-hl'),
    };
  }

  get playing() { return this.mode === 'race' || this.mode === 'free'; }

  /** GRAPHICS changed between LOW and AUTO/HIGH: rebuild every boat and get the new shaders ready. */
  setQuality(hi) {
    hi = !!hi;
    if (hi === this.hiQuality) return;
    this.hiQuality = hi;
    setBoatQuality(hi);
    for (const b of this.boats) b.rebuild();
    for (const r of this.remotes.values()) r.rebuild();
    if (this.show) this.show.rebuild();
    if (!hi) this.world.water.setHulls(null, 0);
    this.warmUp();
  }

  /** The whole look changed (HYPER REALISTIC on or off): rebuild the boats and everything that shows on the map. */
  relook() {
    for (const b of this.boats) b.rebuild();
    for (const r of this.remotes.values()) r.rebuild();
    if (this.show) this.show.rebuild();
    this.updateGateStates();
    if (this.world.map) this.minimap.setWorld(this.world);
  }

  /** Boats whose hulls make foam in the water: all of them, nearest first when there are many. */
  nearBoats() {
    const out = this._near || (this._near = []);
    out.length = 0;
    for (const b of this.boats) if (b.model.visible) out.push(b);
    for (const r of this.remotes.values()) if (r.seen && r.model.visible) out.push(r);
    if (this.show && this.show.model.visible) out.push(this.show);
    if (out.length > 4) {
      const c = this.camera.position;
      out.sort((a, b) => a.model.position.distanceToSquared(c) - b.model.position.distanceToSquared(c));
    }
    return out;
  }

  /**
   * Get every boat's shaders ready while the game loads, and keep them ready: otherwise the
   * graphics card has to prepare them when a race starts, which freezes the picture for a moment.
   */
  warmUp() {
    const box = new THREE.Group();
    box.visible = false;
    for (const def of BOATS) box.add(createBoatModel(def, { number: 7 }));
    new Wake(box);
    this.scene.add(box);
    try { this.renderer.compile(this.scene, this.camera); } catch (e) { console.warn(e); }
    this.scene.remove(box);
    // free the shapes, but keep the materials (never disposed) so their shaders stay compiled
    this.warmMaterials = [];
    box.traverse((o) => {
      if (o.geometry && !o.isSprite) o.geometry.dispose();
      if (o.material) this.warmMaterials.push(o.material);
    });
  }

  /** Pausing only freezes the world when nobody else is in it. */
  soloSim() { return !this.mp || (this.mode === 'free' && this.remotes.size === 0); }

  /* ================================================================ setup / teardown */

  clearAll() {
    for (const b of this.boats) b.dispose();
    for (const r of this.remotes.values()) r.dispose();
    if (this.show) this.show.dispose();
    this.boats = [];
    this.remotes.clear();
    this.player = null;
    this.show = null;
    this.race = null;
    this.mp = false;
    this.room = null;
    this.isHost = false;
    this.paused = false;
    this.countMark = null;
    this.spray.clear();
    this.hideHud();
    this.hud.boost.classList.remove('on');
    this.hud.pops.textContent = '';
    this.hud.msg.classList.remove('show', 'warn');
    this.hud.big.classList.remove('show', 'go');
    this.labels.textContent = '';
    this.wasBoosting = false;
    this.landing = null;
    this.hideAir();
  }

  loadMap(map) {
    this.world.load(map);
    this.minimap.setWorld(this.world);
  }

  /** race: free-roam-only boats (the yacht) stay home and the player's best racing boat is used instead. */
  makePlayer(profile, race = false) {
    const boat = race ? raceBoatOf(profile.boat, profile.boats) : profile.boat;
    const b = new Boat(this.scene, { id: 'me', name: profile.name, kind: 'player', boat, paint: profile.paints[boat] ?? -1, number: profile.number, yacht: profile.yacht });
    // the nitro upgrades bought for this boat in the garage
    if (b.body.canBoost) b.body.tuneNitro(nitroStats(nitroLevels(profile.nitroUps, boat)));
    b.body.onLand = (air, flips, info) => this.onLand(b, air, flips, info);
    this.player = b;
    this.boats.push(b);
    return b;
  }

  addLabel(b) {
    b.label = el('div', { class: 'tag' + (b.isBot ? ' bot' : ''), text: b.name });
    b.label.style.display = 'none';
    this.labels.append(b.label);
  }

  /** Menu background: the chosen boat floating near the start line. */
  showcase(boat, paint, number, map = null, yacht = null) {
    if (this.mode !== 'show' || (map && this.world.map !== map)) {
      this.clearAll();
      this.mode = 'show';
      this.loadMap(map || this.world.map || RACE_MAP);
    }
    this.setShowBoat(boat, paint, number, yacht);
  }

  setShowBoat(boat, paint, number, yacht = null) {
    const named = !!(BOAT_BY_ID[boat] && BOAT_BY_ID[boat].named);
    if (this.show && this.show.def.id === boat && this.show.number === number && yachtKey(this.show.yacht) === yachtKey(named ? yacht : null)) {
      if (this.show.paint !== paint) this.show.repaint(paint);
      return;
    }
    if (this.show) this.show.dispose();
    const m = this.world.map;
    const sc = (BOAT_BY_ID[boat] && BOAT_BY_ID[boat].length > 20 && m.showcaseBig) || m.showcase || m.spawn;
    this.show = new Boat(this.scene, { id: 'show', kind: 'show', boat, paint, number, yacht });
    this.show.place(sc.x, sc.z, sc.yaw || 0, this.tw);
    // the yacht has a spot of its own: cut the camera straight there instead of sweeping it across empty water
    const T = this.orbit.target;
    if (Math.hypot(T.x - sc.x, T.z - sc.z) > 20) T.copy(this.show.body.pos);
  }

  /** Live preview while the owner types the yacht's name: repaint the lettering, no rebuild. */
  previewYacht(y) {
    const b = this.show;
    if (!b || !b.def.named || !y) return;
    renameYacht(b.model, y);
    b.yacht = y;
  }

  /** Swing the menu camera round to the yacht's stern quarter (side and back names in view), or let it orbit again. */
  focusShow(on) {
    this.orbit.aim = on && this.show ? this.show.body.yaw + 0.62 : null;
  }

  setViewShift(frac) {
    this.viewShift = frac;
    this.applyView();
  }

  applyView() {
    const w = window.innerWidth, h = window.innerHeight;
    const cam = this.camera;
    if (this.viewShift > 0 && w > 760) {
      const s = w * this.viewShift;
      cam.aspect = (w + s) / h;
      cam.setViewOffset(w + s, h, 0, 0, w, h);
    } else {
      cam.aspect = w / h;
      cam.clearViewOffset();
    }
    cam.updateProjectionMatrix();
  }

  enterPlay(kind) {
    this.mode = kind === 'race' ? 'race' : 'free';
    this.hudEl.classList.remove('race', 'free');
    this.hudEl.classList.add(kind);
    this.showHud();
    this.chase.reset();
    this.look.reset();
    this.setViewShift(0);
    this.paused = false;
    clearPressed();
    this.minimap.setWorld(this.world);
    const horn = !!(this.player && this.player.def.horn);
    this.hud.help.textContent = 'ESC pause · R reset · C camera · RIGHT MOUSE look' + (horn ? ' · H horn' : '') + (this.mp ? ' · T chat' : '');
    document.body.classList.toggle('has-horn', horn); // the phone's H button
    // boats without nitro (the yacht) hide the nitro bar and the N2O button
    document.body.classList.toggle('no-nitro', !!this.player && !this.player.body.canBoost);
    this.updateGateStates();
    this.updateHud(true);
  }

  showHud() { this.hudOn = true; this.hudEl.classList.remove('hidden'); document.body.classList.add('hud-on'); }
  hideHud() { this.hudOn = false; this.hudEl.classList.add('hidden'); document.body.classList.remove('hud-on'); }

  /* ================================================================ solo race */

  startSoloRace({ difficulty, laps, profile }) {
    this.clearAll();
    this.loadMap(RACE_MAP);
    this.mp = false;
    const T = this.world.track;
    const race = (this.race = new Race(T, laps, RACE_MAP.track.gates));
    const diff = DIFFICULTIES[difficulty] || DIFFICULTIES.rookie;
    this.raceInfo = { difficulty, laps };
    const total = 6, playerSlot = 4;
    const rnd = mulberry32((Date.now() & 0xffffff) + 17);
    const off = Math.floor(rnd() * BOT_NAMES.length);
    const lanes = [-8, 8, -3, 3, 0];
    let bi = 0;
    for (let slot = 0; slot < total; slot++) {
      const g = T.gridSlot(slot);
      if (slot === playerSlot) {
        const p = this.makePlayer(profile, true);
        p.place(g.x, g.z, g.yaw, this.tw);
        p.racer = race.addRacer({ id: 'me', name: profile.name, kind: 'player', entity: p, slot });
        continue;
      }
      const i = bi++;
      const skill = +(diff.skill[0] + ((diff.skill[1] - diff.skill[0]) * (i % 3)) / 2).toFixed(3);
      const b = new Boat(this.scene, {
        id: 'bot' + i, name: BOT_NAMES[(off + i) % BOT_NAMES.length], kind: 'bot', boat: diff.boats[i % diff.boats.length],
        paint: Math.floor(rnd() * PAINTS.length), number: 10 + ((off * 7 + i * 13) % 89), skill,
      });
      b.place(g.x, g.z, g.yaw, this.tw);
      b.driver = new BotDriver(b, T, { skill, lane: lanes[i % lanes.length], seed: 100 + i * 7 + off });
      b.racer = race.addRacer({ id: b.id, name: b.name, kind: 'bot', entity: b, slot });
      b.body.onLand = (air) => this.splash(b, Math.min(1, air / 2));
      this.boats.push(b);
      this.addLabel(b);
    }
    race.clock = -4;
    this.setupRace();
    this.enterPlay('race');
  }

  setupRace() {
    const race = this.race;
    for (const b of this.boats) { b.body.frozen = true; b.body.nitro = 100; }
    race.onGate = (r) => {
      if (r.kind === 'player') { this.sound.play('gate'); this.updateGateStates(); }
    };
    race.onLap = (r) => {
      if (r.kind !== 'player') return;
      const lap = race.lapOf(r);
      this.sound.play('lap');
      this.msg(lap === race.laps ? 'FINAL LAP' : `LAP ${lap}/${race.laps}`, false, 2.2);
      this.popup(fmtTime(r.lapTimes[r.lapTimes.length - 1]), true);
    };
    race.onFinish = (r) => {
      if (r.kind === 'player') this.playerFinished(r);
      else if (r.kind === 'bot') {
        if (r.entity && r.entity.driver) r.entity.driver.cruise = true;
        if (this.mp && this.isHost) this.net.request('raceFinish', { bots: [{ id: r.id, time: r.finishTime }] }).catch(() => {});
      }
    };
  }

  updateGateStates() {
    const race = this.race;
    if (!race || !this.player || !this.player.racer) return;
    const r = this.player.racer;
    for (let i = 0; i < race.G; i++) {
      const st = r.finished ? 'idle' : i === r.next ? 'next' : i === (r.next + 1) % race.G ? 'after' : 'idle';
      this.world.setGateState(i, st);
    }
  }

  go() {
    const race = this.race;
    race.started = true;
    for (const b of this.boats) b.body.frozen = false;
    this.countMark = 0;
    this.big('GO!', true);
    this.sound.play('go');
  }

  playerFinished(r) {
    const race = this.race;
    const place = race.racers.filter((x) => x.finished && x.finishTime <= r.finishTime).length;
    this.sound.play('finish');
    this.big(ordinal(place), place === 1);
    this.msg(place === 1 ? 'YOU WIN!' : 'FINISHED', false, 4);
    const d = new BotDriver(this.player, race.track, { skill: 1, lane: 0, seed: 3 });
    d.cruise = true;
    this.player.driver = d;
    this.updateGateStates();
    if (this.mp) {
      const bots = this.isHost ? race.racers.filter((x) => x.kind === 'bot' && x.finished).map((x) => ({ id: x.id, time: x.finishTime })) : undefined;
      this.net.request('raceFinish', { time: r.finishTime, bestLap: r.bestLap, bots }).catch(() => {});
      this.msg('WAITING FOR THE OTHERS…', false, 5);
      return;
    }
    setTimeout(() => {
      if (this.race !== race) return;
      const standings = race.standings().map((x, i) => ({
        place: i + 1, name: x.name, bot: x.kind === 'bot', me: x.kind === 'player',
        time: x.finished ? x.finishTime : null,
      }));
      this.app.onSoloFinish({ ...this.raceInfo, place, total: race.racers.length, time: r.finishTime, bestLap: r.bestLap, standings });
    }, 3200);
  }

  /* ================================================================ multiplayer race */

  startMpRace(msg, room, profile) {
    this.clearAll();
    this.loadMap(RACE_MAP);
    this.mp = true;
    this.room = room;
    const me = profile.name;
    this.isHost = msg.host === me;
    this.startAt = msg.startAt;
    this.raceInfo = { laps: msg.laps, difficulty: msg.difficulty };
    const T = this.world.track;
    const race = (this.race = new Race(T, msg.laps, RACE_MAP.track.gates));
    const members = new Map(((room && room.members) || []).map((m) => [m.name, m]));
    const lanes = [-8, 8, -3, 3, 0, -6, 6];
    msg.grid.forEach((id, slot) => {
      const g = T.gridSlot(slot);
      const bot = msg.bots.find((b) => b.id === id);
      if (id === me) {
        const p = this.makePlayer(profile, true);
        p.place(g.x, g.z, g.yaw, this.tw);
        p.racer = race.addRacer({ id: me, name: me, kind: 'player', entity: p, slot });
      } else if (bot && this.isHost) {
        const b = new Boat(this.scene, { id: bot.id, name: bot.name, kind: 'bot', boat: bot.boat, paint: (slot * 3) % PAINTS.length, number: bot.number, skill: bot.skill });
        b.place(g.x, g.z, g.yaw, this.tw);
        b.driver = new BotDriver(b, T, { skill: bot.skill, lane: lanes[slot % lanes.length], seed: 50 + slot });
        b.racer = race.addRacer({ id: bot.id, name: bot.name, kind: 'bot', entity: b, slot });
        b.body.onLand = (air) => this.splash(b, Math.min(1, air / 2));
        this.boats.push(b);
        this.addLabel(b);
      } else {
        const m = bot ? { boat: bot.boat, paint: (slot * 3) % PAINTS.length, number: bot.number } : members.get(id) || { boat: 'skipper', paint: -1, number: 7 };
        const b = new Boat(this.scene, { id, name: bot ? bot.name : id, kind: 'remote', isBot: !!bot, boat: m.boat, paint: m.paint, number: m.number });
        b.place(g.x, g.z, g.yaw, this.tw);
        b.racer = race.addRacer({ id, name: b.name, kind: 'remote', entity: b, slot });
        this.remotes.set(id, b);
        this.addLabel(b);
      }
    });
    race.clock = (this.net.now() - msg.startAt) / 1000;
    this.setupRace();
    this.enterPlay('race');
  }

  /* ================================================================ free roam */

  startFree({ profile, room }) {
    this.clearAll();
    this.loadMap(FREE_MAP);
    this.room = room || null;
    this.mp = !!room && room.id !== 'local';
    const sp = FREE_MAP.spawn;
    const p = this.makePlayer(profile);
    // in a room everyone starts spread around the spawn point (big boats further out, so they don't land on anyone)
    const a = Math.random() * Math.PI * 2, d = this.mp ? (p.size > 1.5 ? 40 + Math.random() * 30 : 8 + Math.random() * 22) : 0;
    p.place(sp.x + Math.cos(a) * d, sp.z + Math.sin(a) * d, sp.yaw, this.tw);
    this.coinsGot = 0;
    this.mode = 'free';
    if (room) this.syncMembers(room.members, profile.name);
    this.enterPlay('free');
  }

  /** Keep remote boats in free roam in line with the room's member list. */
  syncMembers(members, me) {
    if (this.mode !== 'free') return;
    const names = new Set();
    for (const m of members) {
      if (m.name === me) continue;
      names.add(m.name);
      let r = this.remotes.get(m.name);
      if (r && (r.def.id !== m.boat || yachtKey(r.yacht) !== yachtKey(r.def.named ? m.yacht : null))) { r.dispose(); this.remotes.delete(m.name); r = null; }
      else if (r && r.paint !== m.paint) r.repaint(m.paint);
      if (!r) {
        r = new Boat(this.scene, { id: m.name, name: m.name, kind: 'remote', boat: m.boat, paint: m.paint, number: m.number, yacht: m.yacht });
        r.model.visible = false;
        this.remotes.set(m.name, r);
        this.addLabel(r);
      }
    }
    for (const [k, r] of this.remotes) if (!names.has(k)) { r.dispose(); this.remotes.delete(k); }
    this.updateHud(true);
  }

  /* ================================================================ network state */

  onState(m) {
    const r = this.remotes.get(m.n);
    if (r) {
      this.pushSnap(r, m.ts, m.d);
      r.hornWanted = Array.isArray(m.d) && m.d[17] === 1 && !!r.def.horn;
    }
    if (Array.isArray(m.b) && this.mode === 'race' && this.mp && !this.isHost) {
      for (const e of m.b) {
        const rb = this.remotes.get(e[0]);
        if (rb && rb.isBot) this.pushSnap(rb, m.ts, e.slice(1));
      }
    }
  }

  pushSnap(r, ts, d) {
    if (!Array.isArray(d) || d.length < 13) return;
    const s = r.snaps;
    if (s.length && ts <= s[s.length - 1].ts) return;
    // how far behind our clock this sender's timestamps arrive (latency + clock mismatch)
    const lag = this.net.now() - ts;
    r.lag = r.lag == null || lag < r.lag ? lag : r.lag + (lag - r.lag) * 0.02;
    s.push({ ts, d });
    if (s.length > 40) s.shift();
    r.seen = true;
    r.lastSnap = performance.now();
    if (r.racer && d.length >= 17) {
      r.racer.progress = d[13];
      r.racer.finished = !!d[15];
      r.racer.finishTime = d[15] ? d[16] : null;
    }
  }

  packBoat(x) {
    const B = x.body, r = x.racer;
    return [
      r2(B.pos.x), r2(B.pos.y), r2(B.pos.z), r4(B.quat.x), r4(B.quat.y), r4(B.quat.z), r4(B.quat.w),
      r2(B.vel.x), r2(B.vel.y), r2(B.vel.z), r2(B.steer), r2(B.throttle), B.boosting ? 1 : 0,
      r ? Math.round(r.progress * 1000) / 1000 : 0, r && this.race ? this.race.lapOf(r) : 0, r && r.finished ? 1 : 0, r && r.finished ? r2(r.finishTime) : 0,
      x.hornWanted ? 1 : 0, // [17] the yacht's horn is sounding
    ];
  }

  sendState() {
    if (!this.mp || !this.player || !this.net.connected) return;
    if (this.clock - this.lastSend < 0.05) return;
    this.lastSend = this.clock;
    const msg = { ts: Math.round(this.net.now()), d: this.packBoat(this.player) };
    if (this.mode === 'race' && this.isHost) msg.b = this.boats.filter((x) => x.kind === 'bot').map((x) => [x.id, ...this.packBoat(x)]);
    this.net.send('st', msg);
  }

  updateRemote(r, tw) {
    const s = r.snaps;
    const M = r.model, B = r.body;
    if (!s.length) return;
    if (performance.now() - r.lastSnap > 4000) { M.visible = false; return; }
    M.visible = true;
    const rt = this.net.now() - (r.lag || 0) - INTERP_DELAY;
    while (s.length > 2 && s[1].ts < rt - 1000) s.shift();
    let a = null, b = null;
    for (let i = s.length - 1; i >= 0; i--) if (s[i].ts <= rt) { a = s[i]; b = s[i + 1] || null; break; }
    if (!a) { a = s[0]; b = null; }
    const A = a.d;
    if (b) {
      const k = clamp((rt - a.ts) / Math.max(1, b.ts - a.ts), 0, 1);
      const D = b.d;
      B.pos.set(lerp(A[0], D[0], k), lerp(A[1], D[1], k), lerp(A[2], D[2], k));
      _qa.set(A[3], A[4], A[5], A[6]).normalize();
      _qb.set(D[3], D[4], D[5], D[6]).normalize();
      B.quat.slerpQuaternions(_qa, _qb, k);
      B.vel.set(lerp(A[7], D[7], k), lerp(A[8], D[8], k), lerp(A[9], D[9], k));
    } else {
      const ex = clamp((rt - a.ts) / 1000, 0, 0.25);
      B.pos.set(A[0] + A[7] * ex, A[1] + A[8] * ex, A[2] + A[9] * ex);
      B.quat.set(A[3], A[4], A[5], A[6]).normalize();
      B.vel.set(A[7], A[8], A[9]);
    }
    const last = s[s.length - 1].d;
    B.steer = last[10];
    B.throttle = last[11];
    B.boosting = !!last[12];
    B.updateAxes();
    B.fwdSpeed = B.vel.dot(B.forward);
    B.speed = B.vel.length();
    const wet = B.pos.y < waterHeight(B.pos.x, B.pos.z, tw) + 0.55 ? 1 : 0;
    B.inWater = wet;
    B.jetIn = wet;
    M.position.copy(B.pos);
    M.quaternion.copy(B.quat);
  }

  /* ================================================================ frame */

  tick(dtReal) {
    const dt = Math.min(dtReal, 0.1);
    this.clock += dt;
    pollInput(dt);
    this.handleKeys();

    const target = this.net.now() / 1000;
    const freeze = this.paused && this.soloSim();
    let alpha = 1;
    if (freeze) {
      this.simTime = target;
    } else {
      if (target - this.simTime > 0.25 || target < this.simTime - 0.5) this.simTime = target - H;
      this.applyControls(dt);
      let n = 0;
      while (this.simTime + H <= target && n < 8) {
        this.simTime += H;
        this.step(H, wrapT(this.simTime));
        n++;
      }
      alpha = clamp((target - this.simTime) / H, 0, 1);
    }
    const tw = (this.tw = wrapT(this.simTime - H + alpha * H));

    // move models
    for (const b of this.boats) this.syncModel(b, freeze ? 1 : alpha);
    if (this.show) this.syncModel(this.show, freeze ? 1 : alpha);
    for (const r of this.remotes.values()) this.updateRemote(r, tw);
    const camPos = this.camera.position;
    for (const b of this.boats) animateBoat(b.model, dt, b.body, camPos);
    if (this.show) animateBoat(this.show.model, dt, this.show.body, camPos);
    for (const r of this.remotes.values()) animateBoat(r.model, dt, r.body, camPos);

    // effects
    for (const b of this.boats) { this.emitSpray(b, dt, tw); this.trackWake(b, tw); }
    for (const r of this.remotes.values()) { this.emitSpray(r, dt, tw); this.trackWake(r, tw); }
    this.spray.update(dt, this.camera, this.renderer);

    // camera
    this.look.update(dt);
    if (this.player && this.playing) {
      const M = this.player.model;
      _f.set(0, 0, -1).applyQuaternion(M.quaternion);
      const B = this.player.body;
      this.chase.update(dt, M.position, _f, Math.hypot(B.vel.x, B.vel.z), B.boosting, this.world, tw, this.look, this.player.size, this.player.def.eye || null);
    } else if (this.show) {
      const L = this.show.def.length;
      this.showZoom += ((this.orbit.aim != null ? 0.78 : 1) - this.showZoom) * Math.min(1, dt * 2.5);
      const z = this.showZoom;
      if (L > 20) this.orbit.update(dt, this.show.model.position, tw, L * 1.22 * z, L * 0.17 * z, this.look, L * 0.1 * z);
      else this.orbit.update(dt, this.show.model.position, tw, L * 1.6 + 3.2, 2.1, this.look);
    }

    if (this.hiQuality) this.world.water.setHulls(this.nearBoats(), tw);
    this.world.update(tw, dt, this.camera, this.clock);
    if (this.mode === 'free') this.checkCoins();
    this.gameplayUpdate(dt);
    this.sendState();
    this.updateLabels();
    this.updateSound();
    this.updateHorns();
    if (look.hyper) look.hyper.render(dt, tw, freeze);
    else this.renderer.render(this.scene, this.camera);
  }

  /** Yacht horns: ours while H is held, and other players' (quieter the farther away they are). */
  updateHorns() {
    const cam = this.camera.position;
    const run = (b, on, vol) => {
      if (on && !b.hornVoice) {
        b.hornVoice = this.sound.hornStart(vol);
        b.hornSince = this.clock;
      } else if (b.hornVoice) {
        if (on) b.hornVoice.setVol(vol);
        else if (this.clock - b.hornSince > 0.8) { b.hornVoice.stop(); b.hornVoice = null; } // even a quick tap gives a proper blast
      }
    };
    const p = this.player;
    if (p) run(p, this.playing && !!p.hornWanted, 1);
    for (const r of this.remotes.values()) {
      const d = r.model.position.distanceTo(cam);
      run(r, !!r.hornWanted && r.model.visible && d < 1500, Math.min(1, 1.15 / (1 + d / 70)));
    }
  }

  handleKeys() {
    if (consume('Escape')) this.app.onEscape();
    if (!this.playing || this.paused || this.chatOpen || this.panelOpen) { consume('KeyR'); consume('KeyC'); consume('KeyT'); consume('Enter'); return; }
    if (consume('KeyR')) this.resetPlayer();
    if (consume('KeyC')) this.chase.cycle();
    if (consume('KeyT') || consume('Enter')) this.app.onChatKey();
  }

  applyControls(dt) {
    const p = this.player;
    if (p && !p.driver) {
      const blocked = this.paused || this.chatOpen || this.panelOpen || !this.hudOn;
      p.body.throttle = blocked ? 0 : input.throttle;
      p.body.steer = blocked ? 0 : input.steer;
      p.body.boostWanted = !blocked && input.nitro;
      p.hornWanted = !blocked && input.horn && !!p.def.horn;
    }
    const race = this.race;
    const started = race ? race.started : true;
    if (!this.boats.some((b) => b.driver)) return;
    const others = [...this.boats];
    for (const r of this.remotes.values()) if (r.seen) others.push(r);
    // keep races close: bots ease off when far ahead, push when behind
    let ref = null;
    if (race && race.started && this.player && this.player.racer) {
      if (this.mp) {
        ref = this.player.racer.progress;
        for (const r of race.racers) if (r.kind === 'remote' && r.entity && !r.entity.isBot) ref = Math.max(ref, r.progress);
      } else if (!this.player.racer.finished) ref = this.player.racer.progress;
    }
    for (const b of this.boats) {
      if (!b.driver) continue;
      if (b.kind === 'bot') b.body.powerMul = b.skill * (ref == null ? 1 : clamp(1 - (b.racer.progress - ref) * 0.035, 0.86, 1.07));
      b.driver.update(dt, this.clock, others, started);
      if (b.driver.wantsRespawn && race && b.racer) this.respawnRacer(b);
    }
  }

  respawnRacer(b) {
    const rp = this.race.respawnPoint(b.racer);
    b.place(rp.x, rp.z, rp.yaw, this.tw);
    b.racer.prevX = null;
    b.racer.s = null;
    if (b.driver) b.driver.reset();
    if (!this.race.started) b.body.frozen = true;
  }

  step(h, tw) {
    const boats = this.boats, world = this.world;
    for (const b of boats) b.body.step(h, tw, world);
    if (this.show) this.show.body.step(h, tw, world);
    for (const b of boats) {
      const hit = collideStatic(b.body, world.colliders);
      collideBuoys(b.body, world, this.buoyScratch);
      if (hit > 3 && b === this.player) this.onHit(hit);
      this.applyBounds(b, h);
    }
    for (let i = 0; i < boats.length; i++) {
      for (let j = i + 1; j < boats.length; j++) {
        const hit = collideBoats(boats[i].body, boats[j].body);
        if (hit > 3 && (boats[i] === this.player || boats[j] === this.player)) this.onHit(hit);
      }
      for (const r of this.remotes.values()) {
        if (!r.seen || !r.model.visible) continue;
        const hit = collideBoats(boats[i].body, r.body, true);
        if (hit > 3 && boats[i] === this.player) this.onHit(hit);
      }
    }
    const race = this.race;
    if (race) {
      if (this.mp) race.clock = this.simTime - this.startAt / 1000;
      else race.clock += h;
      if (!race.started && race.clock >= 0) this.go();
      for (const b of boats) {
        if (!b.racer) continue;
        const B = b.body;
        race.updateLocal(b.racer, B.pos.x, B.pos.z, B.vel.x, B.vel.z, h);
      }
    }
  }

  syncModel(b, alpha) {
    const B = b.body;
    b.model.position.lerpVectors(B.prevPos, B.pos, alpha);
    b.model.quaternion.slerpQuaternions(B.prevQuat, B.quat, alpha);
  }

  applyBounds(b, h) {
    const bd = this.world.map && this.world.map.bounds;
    if (!bd) return;
    const B = b.body;
    const dx = B.pos.x - bd.x, dz = B.pos.z - bd.z;
    const d = Math.hypot(dx, dz);
    if (d <= bd.r) return;
    const nx = dx / d, nz = dz / d;
    const push = (d - bd.r) * 0.8 * h;
    B.vel.x -= nx * push;
    B.vel.z -= nz * push;
    const out = B.vel.x * nx + B.vel.z * nz;
    if (out > 0) { B.vel.x -= nx * out * 2 * h; B.vel.z -= nz * out * 2 * h; }
  }

  onHit(v) {
    if (this.clock < this.hitCool) return;
    this.hitCool = this.clock + 0.35;
    this.sound.play('hit', Math.min(1.2, v / 10));
    this.chase.shake = Math.max(this.chase.shake, Math.min(1, v / 8));
  }

  onLand(b, air, flips, info) {
    this.splash(b, Math.min(1, air / 2));
    if (b !== this.player) return;
    this.sound.play('splash', Math.min(1.2, air / 1.5));
    if (this.landing) this.judgeLanding(this.landing.minUp < -0.25); // bounced into another jump: settle the last one first
    if (air < 0.9 && flips === 0) return; // just a hop over a wave
    const height = (info && info.height) || 0;
    // keep the final numbers up, and watch the boat for a moment: only flipping over counts as a bad landing
    this.landing = { air, flips, height, t: 0, minUp: info ? info.upY : 1 };
    this.showAir(air, height, true);
    this.airUntil = this.clock + 2.2;
  }

  /** Called a moment after a jump lands: pays for it (half for a wipeout) and shows how it went. */
  judgeLanding(wipe) {
    const L = this.landing;
    this.landing = null;
    if (!L) return;
    const { air, flips, height } = L;
    const label = wipe ? 'WIPEOUT!' : flips > 1 ? `${flips}x FLIP!` : flips === 1 ? 'FLIP!' : air > 2.2 ? 'HUGE AIR!' : 'BIG AIR!';
    if (wipe) { // the red banner: only when the boat really flips over
      this.msg('WIPEOUT · HALF CASH', true, 1.8);
      this.wipeUntil = this.clock + 1.3; // shown a moment before "PRESS R TO FLIP BACK" takes its place
    }
    const p = this.player;
    if (!p || p.driver || stuntCash(air, height, flips, wipe) <= 0) { this.popup(label, true, wipe); return; }
    this.net.request('stunt', { air: r2(Math.min(air, 12)), height: r2(Math.min(height, 150)), flips: Math.min(flips, 6), wipe }).then((res) => {
      if (res.cash > 0) {
        this.popup(`${label} +$${res.cash}`, false, wipe);
        this.sound.play('cash');
        this.app.setMoney(res.money);
        if (this.hudOn) this.updateHud(true);
      } else this.popup(label, true, wipe);
    }).catch(() => this.popup(label, true, wipe));
  }

  /** The jump meter: seconds in the air and metres up (live while flying, then the jump's peak). */
  showAir(t, h, landed) {
    const H = this.hud;
    if (!H.air) return;
    const ts = t.toFixed(1), hs = h.toFixed(1);
    if (H.airT.textContent !== ts) H.airT.textContent = ts;
    if (H.airH.textContent !== hs) H.airH.textContent = hs;
    const hl = landed ? 'M PEAK' : 'M HIGH';
    if (H.airHl.textContent !== hl) H.airHl.textContent = hl;
    if (!this.airOn) { this.airOn = true; H.air.classList.add('show'); }
    H.air.classList.toggle('landed', landed);
  }

  hideAir() {
    this.airOn = false;
    this.airUntil = 0;
    if (this.hud.air) this.hud.air.classList.remove('show', 'landed');
  }

  resetPlayer() {
    const p = this.player;
    if (!p || p.driver) return;
    // reset straight after a jump: settle it first (a wipeout if the boat went over or is lying on its side)
    if (this.landing) this.judgeLanding(this.landing.minUp < -0.25 || p.body.capsized > 0.3 || p.body.upV.y < 0.2);
    if (this.race && p.racer) {
      this.respawnRacer(p);
    } else {
      let { x, z } = p.body.pos;
      let yaw = p.body.yaw;
      if (this.world.groundAt(x, z) > (p.size > 1.5 ? -3.5 : -1.2)) ({ x, z, yaw } = p.lastSafe);
      p.place(x, z, yaw, this.tw);
    }
    this.chase.reset();
  }

  checkCoins() {
    const c = this.world.coins;
    if (!c || !this.player) return;
    const P = this.player.model.position;
    const now = performance.now();
    // long hulls (the yacht) pick up every coin they sail over, not just the ones at their middle
    const def = this.player.def, F = this.player.body.forward;
    const half = def.length > 12 ? def.length * 0.46 : 0, wide = def.width * 0.5 + 1;
    for (const coin of c.list) {
      if (coin.taken) continue;
      let dx = coin.x - P.x, dz = coin.z - P.z;
      if (half) {
        const along = clamp(dx * F.x + dz * F.z, -half, half);
        dx -= F.x * along;
        dz -= F.z * along;
        if (dx * dx + dz * dz > wide * wide) continue;
      } else if (dx * dx + dz * dz > 10) continue;
      if (Math.abs((coin.cy ?? 0) - P.y) > (half ? 7 : 3)) continue;
      coin.taken = now + 40000;
      this.coinsGot++;
      this.sound.play('coin');
      this.net.request('pickup', { id: coin.id }).then((res) => {
        if (res.cash > 0) { this.popup(`+$${res.cash}`); this.app.setMoney(res.money); }
      }).catch(() => {});
    }
  }

  /** Per-frame game rules: countdown, warnings, auto-reset, HUD. */
  gameplayUpdate(dt) {
    const race = this.race, p = this.player;
    if (race && !race.started) {
      const n = Math.ceil(-race.clock);
      if (n >= 1 && n <= 3 && n !== this.countMark) {
        this.countMark = n;
        this.big(String(n));
        this.sound.play('beep');
      }
    }
    if (p && this.playing && !this.paused) {
      const B = p.body;
      // remember the last good spot on open water (for resets)
      p.safeTimer += dt;
      if (p.safeTimer > 0.5) {
        p.safeTimer = 0;
        if (B.inWater > 0.5 && B.upV.y > 0.8 && this.world.groundAt(B.pos.x, B.pos.z) < (p.size > 1.5 ? -4 : -2)) p.lastSafe = { x: B.pos.x, z: B.pos.z, yaw: B.yaw };
      }
      if (B.capsized > 2.5 && !p.driver) { this.resetPlayer(); this.msg('FLIPPED · RESET', true, 1.5); }
      else if (B.capsized > 0.8 && this.clock > (this.wipeUntil || 0)) this.msg('PRESS R TO FLIP BACK', true, 0.3);
      const r = p.racer;
      if (race && race.started && r && !r.finished) {
        if (r.missed) this.msg('MISSED A GATE · TURN BACK OR PRESS R', true, 0.3);
        else if (r.wrongWay > 1.2) this.msg('WRONG WAY', true, 0.3);
      }
      const bd = this.world.map.bounds;
      if (bd && Math.hypot(B.pos.x - bd.x, B.pos.z - bd.z) > bd.r - 25) this.msg('EDGE OF THE MAP · TURN BACK', true, 0.3);
      if (B.boosting && !this.wasBoosting) this.sound.play('boost');
      this.wasBoosting = B.boosting;
      this.hud.boost.classList.toggle('on', B.boosting);
      // a landed jump: a wipeout only if the boat ends up upside down, or lying on its side in the water
      const L = this.landing;
      if (L) {
        L.t += dt;
        L.minUp = Math.min(L.minUp, B.upV.y);
        const flipped = L.minUp < -0.25 || B.capsized > 0.5; // went over past its side, or lies on it in the water
        const upright = L.t > 0.3 && B.upV.y > 0.75;          // back on its belly (a nose-dive that came back is fine)
        if (flipped || upright || L.t > 2) this.judgeLanding(flipped || B.upV.y < 0.2);
      }
      // the jump meter
      if (B.airTime > 0.35) { this.airUntil = 0; this.showAir(B.airTime, B.airHeight, false); }
      else if (this.airOn && (!this.airUntil || this.clock > this.airUntil)) this.hideAir();
    } else this.hud.boost.classList.remove('on');

    if (this.msgUntil && this.clock > this.msgUntil) {
      this.msgUntil = 0;
      this.hud.msg.classList.remove('show');
    }
    if (this.hudOn && p) {
      const B = p.body;
      this.hud.speed.textContent = Math.round(Math.hypot(B.vel.x, B.vel.z) * 3.6);
      this.hud.nitro.style.width = B.nitro.toFixed(1) + '%';
      this.hud.nitro.classList.toggle('low', B.nitro < 12 && !B.boosting);
      touchFeedback(B.boosting, B.nitro);
      this.hudTimer -= dt;
      if (this.hudTimer <= 0) { this.hudTimer = 0.12; this.updateHud(); }
      this.mapTimer -= dt;
      if (this.mapTimer <= 0) { this.mapTimer = 1 / 15; this.drawMinimap(); }
    }
  }

  updateHud(force = false) {
    const p = this.player;
    if (!p || (!this.hudOn && !force)) return;
    const h = this.hud;
    if (this.race && p.racer) {
      const race = this.race, me = p.racer;
      const st = race.standings();
      h.pos.textContent = st.indexOf(me) + 1;
      h.posOf.textContent = '/' + st.length;
      h.lap.textContent = race.started ? `LAP ${race.lapOf(me)}/${race.laps}` : `${race.laps} LAP${race.laps > 1 ? 'S' : ''}`;
      h.time.textContent = fmtTime(me.finished ? me.finishTime : Math.max(0, race.clock));
      h.best.textContent = me.bestLap ? 'BEST LAP ' + fmtTime(me.bestLap) : '';
      h.standings.textContent = '';
      st.slice(0, 8).forEach((r, i) => {
        h.standings.append(el('li', { class: r === me ? 'me' : '' }, [
          el('i', { text: i + 1 }),
          el('span', { text: r.name }),
          r.finished ? el('span', { class: 'fin', text: fmtTime(r.finishTime) }) : null,
        ]));
      });
    } else {
      const others = this.remotes.size;
      h.mode.textContent = this.mp ? (others ? `FREE ROAM · ${others + 1} PLAYERS` : 'FREE ROAM · ONLINE') : 'FREE ROAM';
      h.money.textContent = fmtMoney(this.app.profile ? this.app.profile.money : 0);
      h.coins.textContent = `COINS ${this.coinsGot}`;
      h.players.textContent = '';
      if (others) {
        h.players.append(el('li', { text: p.name + ' (you)' }));
        for (const r of this.remotes.values()) h.players.append(el('li', { text: r.name }));
      }
    }
  }

  drawMinimap() {
    const p = this.player;
    if (!p) return;
    const list = [];
    for (const b of this.boats) {
      if (b === p) continue;
      list.push({ x: b.body.pos.x, z: b.body.pos.z, fx: b.body.forward.x, fz: b.body.forward.z, color: '#e4e9f5' });
    }
    for (const r of this.remotes.values()) {
      if (!r.seen || !r.model.visible) continue;
      list.push({ x: r.body.pos.x, z: r.body.pos.z, fx: r.body.forward.x, fz: r.body.forward.z, color: r.isBot ? '#e4e9f5' : '#38e1ff', pin: !r.isBot });
    }
    let gate = null;
    if (this.race && p.racer && !p.racer.finished) gate = this.race.gates[p.racer.next];
    this.minimap.draw({ x: p.body.pos.x, z: p.body.pos.z, fx: p.body.forward.x, fz: p.body.forward.z }, list, gate, this.mode === 'free' ? this.world.coins : null);
  }

  updateLabels() {
    const w = window.innerWidth, h = window.innerHeight;
    const cam = this.camera.position;
    const show = (b) => {
      const e = b.label;
      if (!e) return;
      if (!this.hudOn || !b.model.visible) { e.style.display = 'none'; return; }
      _v.copy(b.model.position);
      _v.y += b.def.labelY || 2.4;
      const dist = _v.distanceTo(cam);
      // friends in free roam: always tagged, with the distance, so you can find each other
      const friend = this.mode === 'free' && b.kind === 'remote' && !b.isBot;
      const maxD = friend ? 6000 : 340;
      _v.project(this.camera);
      if (_v.z > 1 || dist > maxD || Math.abs(_v.x) > 1.2 || Math.abs(_v.y) > 1.2) { e.style.display = 'none'; return; }
      if (friend) {
        const t = dist > 60 ? `${b.name} · ${Math.round(dist / 10) * 10} m` : b.name;
        if (e.textContent !== t) e.textContent = t;
      }
      e.style.display = '';
      e.style.opacity = !friend && dist > 220 ? String(clamp((340 - dist) / 120, 0, 1)) : '1';
      e.style.transform = `translate3d(${((_v.x * 0.5 + 0.5) * w).toFixed(1)}px, ${((-_v.y * 0.5 + 0.5) * h).toFixed(1)}px, 0) translate(-50%, -100%)`;
    };
    for (const b of this.boats) show(b);
    for (const r of this.remotes.values()) show(r);
  }

  updateSound() {
    const p = this.player;
    if (p && this.playing && !(this.paused && this.soloSim())) {
      const B = p.body;
      const sp = Math.hypot(B.vel.x, B.vel.z);
      const air = B.inWater < 0.2 ? Math.abs(B.throttle) * 0.35 : 0;
      const rpm = clamp(Math.abs(B.fwdSpeed) / B.def.top, 0, 1.2) * 0.85 + air + (B.boosting ? 0.15 : 0);
      // a big ship's diesels: a deep, slow rumble
      const deep = p.size > 1.5 ? 0.42 : 1;
      this.sound.engine(true, rpm * deep, Math.abs(B.throttle) * deep, B.boosting, B.inWater, sp);
    } else this.sound.engine(false, 0, 0, false, 0, 0);
  }

  /* ================================================================ effects */

  emitSpray(b, dt, tw) {
    if (look.hyper) { if (!(this.paused && this.soloSim())) look.hyper.fx.boat(b, dt, tw); return; }
    const B = b.body, M = b.model;
    if (!M.visible) return;
    const sp = Math.hypot(B.vel.x, B.vel.z);
    const q = M.quaternion;
    _f.set(0, 0, -1).applyQuaternion(q);
    const th = Math.abs(B.throttle);
    if (b.size > 1.5) { this.shipSpray(b, dt, tw, sp, th); return; }
    if (B.jetIn > 0.25 && (th > 0.05 || sp > 4)) {
      const jets = M.userData.jets;
      b.sprayAcc += (sp * 6.5 + th * 35) * (B.boosting ? 1.7 : 1) * dt;
      let n = Math.min(40, Math.floor(b.sprayAcc));
      b.sprayAcc -= n;
      while (n-- > 0) {
        _v.copy(jets[n % jets.length]).applyQuaternion(q).add(M.position);
        const back = 2 + sp * 0.32 + th * 3;
        const up = 1.4 + sp * 0.16 + (B.boosting ? 2.5 : 0) + Math.random() * 1.6;
        const spread = 0.8 + sp * 0.04;
        this.spray.emit(_v.x, _v.y, _v.z,
          -_f.x * back + B.vel.x * 0.35 + (Math.random() - 0.5) * spread * 2, up,
          -_f.z * back + B.vel.z * 0.35 + (Math.random() - 0.5) * spread * 2,
          0.5 + Math.random() * 0.6, 0.35 + sp * 0.014 + Math.random() * 0.25);
      }
    }
    if (B.inWater > 0.3 && sp > 7) {
      b.sideAcc += (sp - 6) * (1.5 + Math.abs(B.steer) * 2) * dt;
      let n = Math.min(20, Math.floor(b.sideAcc));
      b.sideAcc -= n;
      const L = b.def.length, W = b.def.width;
      _r.set(1, 0, 0).applyQuaternion(q);
      while (n-- > 0) {
        const sd = n % 2 ? 1 : -1;
        _v.copy(M.position).addScaledVector(_f, L * (0.02 + Math.random() * 0.22)).addScaledVector(_r, sd * W * 0.52);
        const y = waterHeight(_v.x, _v.z, tw) + 0.1;
        const out = 1.4 + sp * 0.11;
        this.spray.emit(_v.x, y, _v.z, _r.x * sd * out + B.vel.x * 0.55, 1.1 + Math.random() * 1.6 + sp * 0.05, _r.z * sd * out + B.vel.z * 0.55,
          0.45 + Math.random() * 0.4, 0.3 + Math.random() * 0.3);
      }
    }
  }

  /** Big ships: churned white water behind the propellers and a bow wave peeling off the stem (no rooster tail). */
  shipSpray(b, dt, tw, sp, th) {
    const B = b.body, M = b.model, q = M.quaternion;
    const L = b.def.length, W = b.def.width;
    _r.set(1, 0, 0).applyQuaternion(q);
    if (B.inWater > 0.3 && (th > 0.05 || sp > 1.5)) {
      b.sprayAcc += (sp * 3.2 + th * 14) * dt;
      let n = Math.min(24, Math.floor(b.sprayAcc));
      b.sprayAcc -= n;
      while (n-- > 0) {
        const sd = Math.random() - 0.5;
        _v.copy(M.position).addScaledVector(_f, -L * (0.47 + Math.random() * 0.06)).addScaledVector(_r, sd * W * 0.6);
        const y = waterHeight(_v.x, _v.z, tw) + 0.05;
        this.spray.emit(_v.x, y, _v.z,
          -_f.x * (1 + th * 2) + B.vel.x * 0.5 + _r.x * sd * 2, 0.4 + Math.random() * 0.9, -_f.z * (1 + th * 2) + B.vel.z * 0.5 + _r.z * sd * 2,
          0.9 + Math.random() * 0.8, 0.7 + Math.random() * 0.7);
      }
    }
    if (B.inWater > 0.3 && sp > 3) {
      b.sideAcc += (sp - 2.5) * 3.5 * dt;
      let n = Math.min(16, Math.floor(b.sideAcc));
      b.sideAcc -= n;
      while (n-- > 0) {
        const sd = n % 2 ? 1 : -1;
        _v.copy(M.position).addScaledVector(_f, L * (0.38 + Math.random() * 0.04)).addScaledVector(_r, sd * (0.4 + Math.random() * 1.4));
        const y = waterHeight(_v.x, _v.z, tw) + 0.15;
        const out = 1.2 + sp * 0.22;
        this.spray.emit(_v.x, y, _v.z, _r.x * sd * out + B.vel.x * 0.75, 1.0 + Math.random() * 1.3 + sp * 0.08, _r.z * sd * out + B.vel.z * 0.75,
          0.6 + Math.random() * 0.5, 0.5 + Math.random() * 0.5);
      }
    }
  }

  splash(b, k) {
    if (look.hyper) { look.hyper.fx.splash(b, k); return; }
    const P = b.model.position;
    const n = Math.round(30 + k * 60);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = 1.5 + Math.random() * 4 * (0.5 + k);
      this.spray.emit(P.x + Math.cos(a) * 1.2, P.y, P.z + Math.sin(a) * 1.2, Math.cos(a) * s, 2.5 + Math.random() * 5 * (0.4 + k), Math.sin(a) * s,
        0.6 + Math.random() * 0.7, 0.45 + Math.random() * 0.5);
    }
  }

  trackWake(b, tw) {
    if (!b.wake) return;
    b.wake.mesh.visible = !look.hyper; // HYPER REALISTIC makes its own waves and foam
    if (look.hyper) return;
    const B = b.body, M = b.model;
    if (M.visible) {
      const sp = Math.hypot(B.vel.x, B.vel.z);
      _f.set(0, 0, -1).applyQuaternion(M.quaternion);
      const l = Math.hypot(_f.x, _f.z) || 1;
      const fx = _f.x / l, fz = _f.z / l;
      if (B.inWater > 0.3 && sp > 2.5) {
        const L = b.def.length, big = b.size > 1.5;
        const back = L * (big ? 0.48 : 0.45), ref = big ? b.def.top * 0.75 : 16;
        b.wake.track(M.position.x - fx * back, M.position.z - fz * back, fx, fz, b.def.width * 0.95, clamp(sp / ref, 0.25, 1), this.clock);
      } else if (B.inWater < 0.1) b.wake.break();
    }
    b.wake.update(this.clock, tw);
  }

  /* ================================================================ HUD helpers */

  msg(text, warn = false, secs = 2) {
    const e = this.hud.msg;
    if (e.textContent !== text) e.textContent = text;
    e.classList.toggle('warn', warn);
    e.classList.add('show');
    this.msgUntil = this.clock + secs;
  }

  big(text, go = false) {
    const e = this.hud.big;
    e.textContent = text;
    e.classList.remove('show', 'go');
    void e.offsetWidth;
    e.classList.add('show');
    if (go) e.classList.add('go');
  }

  popup(text, cyan = false, red = false) {
    const e = el('div', { class: 'popup' + (red ? ' red' : cyan ? ' cy' : ''), text });
    this.hud.pops.append(e);
    setTimeout(() => e.remove(), 1700);
  }

  /** Free roam: jump into the water right next to another player. */
  teleportTo(name) {
    const r = this.remotes.get(name), p = this.player;
    if (!r || !r.seen || !p || this.mode !== 'free') return false;
    const B = r.body;
    const k = Math.max(1, (p.body.reach + B.reach) / 8); // keep big boats (the yacht) from landing on each other
    for (const [a, sd] of [[-14, 0], [0, 10], [0, -10], [-24, 6], [14, 0], [0, 22], [0, -22]]) {
      const x = B.pos.x + B.forward.x * a * k + B.rightV.x * sd * k;
      const z = B.pos.z + B.forward.z * a * k + B.rightV.z * sd * k;
      if (this.world.groundAt(x, z) < (p.size > 1.5 ? -3.5 : -1.5)) {
        p.place(x, z, B.yaw, this.tw);
        this.chase.reset();
        return true;
      }
    }
    return false;
  }

  /** Names of the other real players in this free-roam room (for the pause menu). */
  otherPlayers() {
    return [...this.remotes.values()].filter((r) => !r.isBot).map((r) => ({ name: r.name, seen: r.seen && r.model.visible }));
  }

  setPaused(p) {
    this.paused = p;
    if (!p) clearPressed();
  }
}
