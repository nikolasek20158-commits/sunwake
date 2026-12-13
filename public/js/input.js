// Keyboard, gamepad and touch controls -> smooth throttle / steer / nitro values.

const keys = new Set();
const pressed = new Set();
const GAME_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
const DRIVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space']);
let padPrev = [];

// phone / tablet controls: left stick steers, right stick is gas (up) and brake (down), a tap on N2O starts a boost
const touch = {
  steer: 0, throttle: 0,       // -1..1 from the sticks
  steering: false, throttling: false,
  nitro: false,                // a boost was asked for with a tap
  nitroSeen: false,            // ...and the boat has started boosting since
  horn: false,                 // the H button is held (yacht)
};
let nitroBtn = null, nitroLevel = 100, nitroShown = -1, nitroState = '';
const sticks = [];
const NITRO_MIN = 12; // the boat needs this much nitro to start a boost (see physics.js)

export const input = { throttle: 0, steer: 0, nitro: false, analog: false, horn: false };

const typing = (e) => {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
};

window.addEventListener('keydown', (e) => {
  if (typing(e)) return;
  if (!keys.has(e.code)) pressed.add(e.code);
  keys.add(e.code);
  if (GAME_KEYS.has(e.code)) e.preventDefault();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

/** True once per key press. */
export function consume(code) {
  if (pressed.has(code)) { pressed.delete(code); return true; }
  return false;
}
export function clearPressed() { pressed.clear(); }
/** Same as a key press, for on-screen buttons. */
export function press(code) { pressed.add(code); }

function approach(v, target, rate, dt) {
  const d = target - v;
  const s = rate * dt;
  return Math.abs(d) <= s ? target : v + Math.sign(d) * s;
}
const clamp1 = (v) => Math.max(-1, Math.min(1, v));

export function pollInput(dt) {
  let th = 0, st = 0, nitro = false, analog = false, horn = keys.has('KeyH') || touch.horn;
  if (keys.has('KeyW') || keys.has('ArrowUp')) th += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) th -= 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) st -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) st += 1;
  if (keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('Space')) nitro = true;
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const p of pads) {
    if (!p) continue;
    const ax = p.axes[0] || 0;
    if (Math.abs(ax) > 0.12) { st = Math.sign(ax) * Math.min(1, (Math.abs(ax) - 0.12) / 0.8); analog = true; }
    const rt = (p.buttons[7] && p.buttons[7].value) || 0, lt = (p.buttons[6] && p.buttons[6].value) || 0;
    if (rt > 0.05 || lt > 0.05) th = rt - lt;
    if ((p.buttons[0] && p.buttons[0].pressed) || (p.buttons[5] && p.buttons[5].pressed)) nitro = true;
    if (p.buttons[1] && p.buttons[1].pressed) horn = true;
    const now = p.buttons.map((b) => b.pressed);
    if (now[9] && !padPrev[9]) pressed.add('Escape');
    if (now[3] && !padPrev[3]) pressed.add('KeyR');
    if (now[2] && !padPrev[2]) pressed.add('KeyC');
    padPrev = now;
    break;
  }
  let thRate = 4;
  if (touch.steering) { st = clamp1(st + touch.steer); analog = true; }
  if (touch.throttling) { th = clamp1(th + touch.throttle); thRate = 7; }
  if (touch.nitro) {
    // a boost is full gas; pulling the stick back to brake ends it
    if (th < -0.3) setNitro(false);
    else { th = 1; nitro = true; }
  }
  if (analog) input.steer = st;
  else input.steer = approach(input.steer, st, st === 0 || Math.sign(st) !== Math.sign(input.steer) ? 7 : 3.2, dt);
  input.throttle = approach(input.throttle, th, thRate, dt);
  input.nitro = nitro;
  input.analog = analog;
  input.horn = horn;
}

/* ------------------------------------------------------------------ thumb sticks */

const DEAD = 0.1;   // the middle 10% of the stick does nothing
const TRAVEL = 0.72; // full lock when the thumb is this far out (in stick radii)

/**
 * A round stick inside a bigger touch zone. A thumb that lands on the ring drives it right away;
 * a thumb that lands anywhere else in the zone brings the stick to it.
 */
class Stick {
  constructor(zone, axis, onChange) {
    this.zone = zone;
    this.base = zone.querySelector('.stick');
    this.knob = zone.querySelector('.knob');
    this.axis = axis; // 'x' steers, 'y' is gas (up) / brake (down)
    this.onChange = onChange;
    this.id = null;
    this.cx = 0;
    this.cy = 0;
    this.r = 1;
    zone.addEventListener('pointerdown', (e) => this.down(e));
    zone.addEventListener('pointermove', (e) => { if (e.pointerId === this.id) this.move(e); });
    const up = (e) => { if (e.pointerId === this.id) this.up(); };
    zone.addEventListener('pointerup', up);
    zone.addEventListener('pointercancel', up);
    zone.addEventListener('lostpointercapture', up);
  }

  down(e) {
    if (this.id !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
    e.preventDefault();
    this.id = e.pointerId;
    try { this.zone.setPointerCapture(e.pointerId); } catch { /* old browsers */ }
    const z = this.zone.getBoundingClientRect();
    const b = this.base;
    this.r = b.offsetWidth / 2;
    const hx = z.left + b.offsetLeft + this.r, hy = z.top + b.offsetTop + this.r; // home spot (ignores the float offset)
    if (Math.hypot(e.clientX - hx, e.clientY - hy) <= this.r * 1.1) {
      this.cx = hx;
      this.cy = hy;
    } else {
      const m = this.r + 4;
      this.cx = Math.min(Math.max(e.clientX, m), window.innerWidth - m);
      this.cy = Math.min(Math.max(e.clientY, m), window.innerHeight - m);
    }
    b.style.transform = `translate(${(this.cx - hx).toFixed(1)}px, ${(this.cy - hy).toFixed(1)}px)`;
    this.zone.classList.add('on', 'used');
    this.move(e);
  }

  move(e) {
    const T = this.r * TRAVEL;
    const raw = clamp1(this.axis === 'x' ? (e.clientX - this.cx) / T : (this.cy - e.clientY) / T);
    const k = (raw * T).toFixed(1);
    this.knob.style.transform = this.axis === 'x' ? `translate(${k}px, 0)` : `translate(0, ${-k}px)`;
    const a = Math.abs(raw);
    let v = a < DEAD ? 0 : Math.sign(raw) * (a - DEAD) / (1 - DEAD);
    if (this.axis === 'x') v *= 0.55 + 0.45 * Math.abs(v); // finer steering near the middle
    this.zone.classList.toggle('pos', v > 0.05);
    this.zone.classList.toggle('neg', v < -0.05);
    this.onChange(v, true);
  }

  up() {
    if (this.id === null) return;
    const id = this.id;
    this.id = null;
    try { if (this.zone.hasPointerCapture(id)) this.zone.releasePointerCapture(id); } catch { /* already gone */ }
    this.knob.style.transform = '';
    this.base.style.transform = '';
    this.zone.classList.remove('on', 'pos', 'neg');
    this.onChange(0, false);
  }
}

/* ------------------------------------------------------------------ nitro button */

function setNitro(on) {
  touch.nitro = on;
  touch.nitroSeen = false;
  showNitro();
}

function showNitro() {
  if (!nitroBtn) return;
  const state = touch.nitro ? 'on' : nitroLevel >= NITRO_MIN ? 'ready' : 'low';
  if (state !== nitroState) {
    nitroState = state;
    nitroBtn.classList.toggle('on', state === 'on');
    nitroBtn.classList.toggle('low', state === 'low');
  }
  const n = Math.round(nitroLevel);
  if (n !== nitroShown) {
    nitroShown = n;
    nitroBtn.style.setProperty('--n', (n / 100).toFixed(2));
  }
}

/** The game tells the nitro button how full the tank is and whether the boat is boosting. */
export function touchFeedback(boosting, level) {
  nitroLevel = level;
  if (touch.nitro) {
    if (boosting) touch.nitroSeen = true;
    else if (touch.nitroSeen) { touch.nitro = false; touch.nitroSeen = false; } // tank ran dry
  }
  showNitro();
}

/* ------------------------------------------------------------------ setup */

/**
 * Wires the on-screen controls. Touch mode is on for phones and tablets, switches on at the first
 * touch on any screen, and switches off when someone drives with a keyboard.
 */
export function setupTouch(root, onMode) {
  sticks.push(
    new Stick(root.querySelector('#t-steer'), 'x', (v, held) => { touch.steer = v; touch.steering = held; }),
    new Stick(root.querySelector('#t-throttle'), 'y', (v, held) => { touch.throttle = v; touch.throttling = held; }),
  );

  nitroBtn = root.querySelector('#t-nitro');
  nitroBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (touch.nitro) setNitro(false);
    else if (nitroLevel >= NITRO_MIN) setNitro(true);
    else {
      nitroBtn.classList.remove('empty');
      void nitroBtn.offsetWidth; // restart the shake
      nitroBtn.classList.add('empty');
    }
  });
  nitroBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  showNitro();

  // yacht horn: sounds for as long as the button is held
  const hornBtn = root.querySelector('#t-horn');
  const hornUp = () => { touch.horn = false; hornBtn.classList.remove('on'); };
  hornBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { hornBtn.setPointerCapture(e.pointerId); } catch { /* not needed */ }
    touch.horn = true;
    hornBtn.classList.add('on');
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) hornBtn.addEventListener(t, hornUp);
  hornBtn.addEventListener('contextmenu', (e) => e.preventDefault());

  // no pinch-zoom (iOS ignores user-scalable=no), and no scrolling, magnifier or double-tap zoom on the sticks
  for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, (e) => e.preventDefault(), { passive: false });
  for (const el of [...root.querySelectorAll('.t-zone'), nitroBtn, hornBtn]) el.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false });

  let on = matchMedia('(pointer: coarse)').matches;
  const set = (v) => {
    document.body.classList.toggle('touch-ui', v);
    if (v === on) return;
    on = v;
    if (!v) resetTouch();
    if (onMode) onMode(v);
  };
  set(on);
  window.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') set(true); }, true);
  window.addEventListener('keydown', (e) => { if (!typing(e) && DRIVE_KEYS.has(e.code)) set(false); }, true);
  return { get on() { return on; } };
}

/** Lets go of everything (used when the controls hide). */
export function resetTouch() {
  for (const s of sticks) s.up();
  touch.steer = touch.throttle = 0;
  touch.steering = touch.throttling = false;
  touch.horn = false;
  setNitro(false);
}
