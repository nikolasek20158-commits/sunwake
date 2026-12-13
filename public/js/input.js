// Keyboard, gamepad and touch controls -> smooth throttle / steer / nitro values.

const keys = new Set();
const pressed = new Set();
const touch = { left: false, right: false, gas: false, brake: false, nitro: false };
const GAME_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
let padPrev = [];

export const input = { throttle: 0, steer: 0, nitro: false, analog: false };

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

function approach(v, target, rate, dt) {
  const d = target - v;
  const s = rate * dt;
  return Math.abs(d) <= s ? target : v + Math.sign(d) * s;
}

export function pollInput(dt) {
  let th = 0, st = 0, nitro = false, analog = false;
  if (keys.has('KeyW') || keys.has('ArrowUp') || touch.gas) th += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown') || touch.brake) th -= 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft') || touch.left) st -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight') || touch.right) st += 1;
  if (keys.has('ShiftLeft') || keys.has('ShiftRight') || keys.has('Space') || touch.nitro) nitro = true;
  const pads = navigator.getGamepads ? navigator.getGamepads() : [];
  for (const p of pads) {
    if (!p) continue;
    const ax = p.axes[0] || 0;
    if (Math.abs(ax) > 0.12) { st = Math.sign(ax) * Math.min(1, (Math.abs(ax) - 0.12) / 0.8); analog = true; }
    const rt = (p.buttons[7] && p.buttons[7].value) || 0, lt = (p.buttons[6] && p.buttons[6].value) || 0;
    if (rt > 0.05 || lt > 0.05) th = rt - lt;
    if ((p.buttons[0] && p.buttons[0].pressed) || (p.buttons[5] && p.buttons[5].pressed)) nitro = true;
    const now = p.buttons.map((b) => b.pressed);
    if (now[9] && !padPrev[9]) pressed.add('Escape');
    if (now[3] && !padPrev[3]) pressed.add('KeyR');
    if (now[2] && !padPrev[2]) pressed.add('KeyC');
    padPrev = now;
    break;
  }
  if (analog) input.steer = st;
  else input.steer = approach(input.steer, st, st === 0 || Math.sign(st) !== Math.sign(input.steer) ? 7 : 3.2, dt);
  input.throttle = approach(input.throttle, th, 4, dt);
  input.nitro = nitro;
  input.analog = analog;
}

export function setupTouch(root) {
  const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  if (!isTouch) return false;
  for (const b of root.querySelectorAll('button[data-k]')) {
    const k = b.dataset.k;
    const on = (e) => { e.preventDefault(); touch[k] = true; b.classList.add('on'); };
    const off = (e) => { e.preventDefault(); touch[k] = false; b.classList.remove('on'); };
    b.addEventListener('pointerdown', on);
    b.addEventListener('pointerup', off);
    b.addEventListener('pointercancel', off);
    b.addEventListener('pointerleave', off);
  }
  return true;
}
