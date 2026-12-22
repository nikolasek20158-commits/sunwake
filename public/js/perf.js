// Keeps the game smooth by choosing how many pixels to draw.
// AUTO watches the frame rate while you play and lowers or raises the resolution to hold ~60 FPS.
// HIGH always draws at full sharpness; LOW always draws fewer pixels for slow computers.
// AUTO and HIGH also draw the detailed boats and the foam around hulls; LOW draws the simpler ones.
// HYPER is the HYPER REALISTIC look (js/hyper/): it adjusts its sharpness like AUTO, with its own memory of what this computer can do.
// On phones and tablets HYPER has its own calm rules (see decidePhone), because a small, fine screen shows missing pixels at once.
import { clamp } from './util.js';

export const GFX_MODES = ['low', 'auto', 'high', 'hyper'];
const KEY_MODE = 'sw_gfx';
const KEY_BUDGET = 'sw_gfx_px';
const KEY_HYPER = 'sw_gfx_hpx';
const KEY_PHONE = 'sw_gfx_phone';
const SLOW_MS = 18.5;       // average frame time above this (under ~54 FPS) = struggling
const SMOOTH_MS = 17.4;     // at or under this (~58+ FPS) = smooth on 60 Hz and faster screens
const WINDOW_S = 1.2;       // seconds of frames behind each decision
const STEP = 0.05;
const FIRST_BUDGET = 2.4e6; // pixels per frame on a first visit, before AUTO has learned this computer
const FIRST_HYPER = 1.7e6;  // the same for HYPER REALISTIC, where every pixel is a lot more work
const PHONE_S = 2;          // phones: seconds of frames behind each decision
const PHONE_SLOW = 27;      // phones: only a frame time above this (under ~37 FPS) is worth a less sharp picture

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private browsing */ } },
};

/** Average frame time, ignoring the slowest 10% (one-off hitches are not steady load), or 4% to notice every dropped frame. */
function steadyMs(list, keep = 0.9) {
  const s = list.slice().sort((a, b) => a - b);
  const n = Math.max(1, Math.floor(s.length * keep));
  let sum = 0;
  for (let i = 0; i < n; i++) sum += s[i];
  return sum / n;
}

export class Graphics {
  constructor(renderer) {
    this.r = renderer;
    const saved = store.get(KEY_MODE);
    this.mode = GFX_MODES.includes(saved) ? saved : 'auto';
    this.phone = false;  // set when HYPER REALISTIC runs in its version for phones and tablets
    this.scale = 0;
    this.onScale = null; // HYPER REALISTIC draws at its own resolution and enlarges the picture itself
    this.onStruggle = null; // called once if HYPER REALISTIC stays slow even with the fewest pixels
    this.struggles = 0;
    this.samples = [];
    this.work = 0;       // time the game's own code needed for those frames
    this.elapsed = 0;    // seconds collected for the current decision
    this.trial = null;   // the last change, checked by the next decision
    this.smoothFor = 0;  // seconds of smooth play in a row
    this.upWait = 8;     // smooth seconds needed before trying a sharper picture
    this.downBlock = 0;  // seconds before lowering is tried again
    this.downFails = 0;
    this.slowFor = 0;    // phones: seconds of slow play in a row
    this.step = 1;       // phones: which of the three levels
    this.css = this.cssPixels();
    this.applyMode();
    window.addEventListener('resize', () => this.onResize());
  }

  /** Detailed boats and water: AUTO and HIGH. LOW keeps the simpler look. */
  get hi() { return this.mode !== 'low'; }
  get hyper() { return this.mode === 'hyper'; }
  get hyperPhone() { return this.phone && this.mode === 'hyper'; }
  /** Modes that keep adjusting the sharpness while you play. */
  get adapts() { return this.mode === 'auto' || this.mode === 'hyper'; }
  get max() { return Math.min(window.devicePixelRatio || 1, 2); }
  get min() { return Math.min(this.max, 0.6); }
  cssPixels() { return Math.max(1, window.innerWidth * window.innerHeight); }
  /** HYPER REALISTIC on phones and tablets: the three sharpness levels [if really slow, normal, best]. None of them looks blurry. */
  get levels() {
    const dense = window.devicePixelRatio || 1;
    const good = Math.min(dense, clamp(Math.sqrt(1.4e6 / this.cssPixels()), 1.15, 1.5)); // (tablets have many more pixels to fill)
    return [good * 0.83, good, Math.min(dense, good * 1.17)].map((s) => Math.round(s / STEP) * STEP);
  }
  /** How finely HYPER REALISTIC draws on the screen itself. Its last step enlarges the picture to this size. */
  get screen() { return Math.min(window.devicePixelRatio || 1, this.phone ? 2 : 1.5); }

  setMode(mode) {
    this.mode = GFX_MODES.includes(mode) ? mode : 'auto';
    store.set(KEY_MODE, this.mode);
    this.applyMode();
  }

  applyMode() {
    this.samples.length = 0;
    this.elapsed = 0;
    this.trial = null;
    this.smoothFor = 0;
    this.upWait = this.hyper ? 5 : 8;
    this.downBlock = this.downFails = this.slowFor = 0;
    this.scale = 0;
    if (this.hyper) this.r.setPixelRatio(this.screen);
    if (this.hyperPhone) {
      const [, good, best] = this.levels;
      this.upWait = 10;
      this.set(store.get(KEY_PHONE) === 'best' ? best : good);
    } else if (this.mode === 'high') this.set(this.max);
    else if (this.mode === 'low') this.set(Math.min(this.max, 0.8));
    else {
      const saved = parseFloat(store.get(this.hyper ? KEY_HYPER : KEY_BUDGET));
      const fit = Math.sqrt((saved > 1e5 ? saved : this.hyper ? FIRST_HYPER : FIRST_BUDGET) / this.cssPixels());
      this.set(saved > 1e5 ? fit : Math.min(fit, 1.5));
    }
  }

  set(s) {
    s = Math.round(s / STEP) * STEP;
    if (this.hyperPhone) {
      const L = this.levels, off = L.map((v) => Math.abs(v - s));
      this.step = off.indexOf(Math.min(...off));
      s = L[this.step];
    } else s = clamp(s, this.min, this.max);
    if (Math.abs(s - this.scale) < 0.001) return false;
    this.scale = s;
    if (this.hyper) { if (this.onScale) this.onScale(s); } else this.r.setPixelRatio(s);
    this.samples.length = 0;
    this.elapsed = 0;
    return true;
  }

  onResize() {
    const css = this.cssPixels();
    if (this.hyper) this.r.setPixelRatio(this.screen);
    if (this.hyperPhone && this.scale) { // turned, unfolded, or the keyboard opened: the same level as before
      this.set(this.levels[this.step]);
      this.trial = null;
    } else if (this.adapts && this.scale) {
      this.set(this.scale * Math.sqrt(this.css / css)); // keep drawing about as many pixels as before
      this.trial = null;
    } else this.applyMode(); // the screen's pixel density may have changed
    this.css = css;
  }

  /** Once per frame. ms = real time since the last frame; active = racing or roaming, not paused; cpu = how long the game's code took. */
  frame(ms, active, cpu = 0) {
    if (this.downBlock > 0) this.downBlock -= Math.min(ms, 250) / 1000;
    if (!this.adapts || !active || document.hidden) {
      this.samples.length = 0;
      this.elapsed = this.work = 0;
      return;
    }
    if (ms > 250) return; // a tab switch or a one-off hitch
    if (!this.samples.length) this.work = 0;
    this.samples.push(ms);
    this.work += cpu;
    this.elapsed += ms / 1000;
    if (this.elapsed < (this.hyperPhone ? PHONE_S : WINDOW_S) || this.samples.length < 20) return;
    const avg = steadyMs(this.samples, this.hyper && !this.phone ? 0.96 : 0.9), busy = this.work / this.samples.length;
    const secs = this.elapsed;
    this.samples.length = 0;
    this.elapsed = 0;
    if (this.hyperPhone) this.decidePhone(avg, secs); else this.decide(avg, secs, busy);
  }

  /**
   * Phones and tablets: three levels, all of them sharp. A warm phone, a finger on the screen or saving power make frames late now and
   * then, however few pixels are drawn. So the picture gets less sharp only when the game is slow for several seconds, and only if that helps.
   */
  decidePhone(avg, secs) {
    const [least, good, best] = this.levels, t = this.trial, near = (a, b) => Math.abs(a - b) < 0.001;
    this.trial = null;
    if (t && t.kind === 'down' && avg > t.ms * 0.92) { // it did not help: the sharp picture back, and leave it alone for a long time
      this.set(t.from);
      this.downBlock = this.downFails++ ? 600 : 180;
      this.slowFor = 0;
      return;
    }
    if (t && t.kind === 'up' && avg > t.limit) { // too much for this phone: back, and wait longer before trying again
      this.set(t.from);
      this.upWait = Math.min(this.upWait * 2, 240);
      return;
    }
    const top = near(this.scale, best) && best > good, low = near(this.scale, least) && least < good;
    if (t) store.set(KEY_PHONE, top ? 'best' : 'good');
    this.slowFor = avg > (top ? 19.5 : PHONE_SLOW) ? this.slowFor + secs : 0;
    this.smoothFor = avg <= (low ? 21 : SMOOTH_MS) ? this.smoothFor + secs : 0;
    if (avg > 45 && (low || this.downBlock > 0) && ++this.struggles === 4 && this.onStruggle) this.onStruggle();
    const from = this.scale;
    if (this.slowFor >= (top ? 4 : 6) && !low && (top || this.downBlock <= 0)) {
      this.slowFor = 0;
      if (this.set(top ? good : least) && !top) this.trial = { kind: 'down', from, ms: avg };
      else store.set(KEY_PHONE, 'good');
    } else if (this.smoothFor >= this.upWait && !top) {
      this.smoothFor = 0;
      if (this.set(low ? good : best)) this.trial = { kind: 'up', from, limit: low ? PHONE_SLOW : 18.2 };
    }
  }

  decide(avg, secs, busy = avg) {
    const t = this.trial;
    this.trial = null;
    let go = null;
    if (t && t.kind === 'down' && avg > t.ms * 0.93 && !(this.hyper && avg <= SMOOTH_MS)) {
      // Fewer pixels did not help. HYPER REALISTIC keeps the graphics chip busy, so while the game's own code needs only a small
      // part of a frame, a warm chip or a heavier view may just hide the gain: go on until half of the pixels are gone
      if (this.hyper && busy < avg * 0.5 && this.scale > t.from * 0.71 && this.scale > this.min + 0.001) go = t;
      else {
        // the processor, the browser or the screen itself (some show only 30 or 50 pictures per second) sets the limit: undo it
        this.set(t.from);
        this.downFails++;
        this.downBlock = Math.min(600, 45 * 2 ** (this.downFails - 1));
        return;
      }
    }
    if (t && t.kind === 'up' && avg > SMOOTH_MS) {
      // too sharp for this computer (even a few dropped frames): go back, and wait longer before trying again
      this.set(t.from);
      this.upWait = Math.min(this.upWait * 2, 300);
      return;
    }
    if (t && !go) this.save();

    if (avg > (this.hyper ? SMOOTH_MS : SLOW_MS)) { // (HYPER REALISTIC has smaller steps, so it can keep closer to 60)
      this.smoothFor = 0;
      if (this.hyper && avg > 40 && (this.downBlock > 0 || this.scale <= this.min + 0.001) && ++this.struggles === 4 && this.onStruggle) this.onStruggle();
      if (this.downBlock > 0) return;
      const from = this.scale;
      if (this.set(from * clamp(Math.sqrt(15.5 / avg), 0.72, this.hyper ? 0.96 : 0.9))) this.trial = go || { kind: 'down', from, ms: avg };
    } else if (avg <= SMOOTH_MS) {
      this.smoothFor += secs;
      if (this.smoothFor >= this.upWait && this.scale < this.max - 0.001) {
        const from = this.scale;
        this.smoothFor = 0;
        if (this.set(Math.min(this.max, from * (this.hyper ? 1.06 : 1.12) + 0.02))) this.trial = { kind: 'up', from };
      }
    } else this.smoothFor = 0;
  }

  /** Remember how many pixels this computer handles, so the next visit starts there. */
  save() {
    store.set(this.hyper ? KEY_HYPER : KEY_BUDGET, String(Math.round(this.scale * this.scale * this.cssPixels())));
  }
}
