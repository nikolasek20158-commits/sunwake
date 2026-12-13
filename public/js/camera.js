// Chase camera (3 views) + slow orbit camera for menus + look-around (right mouse, or a finger on phones).
import * as THREE from 'three';
import { waterHeight } from './water.js';
import { clamp, damp, smoothstep, wrapAngle } from './util.js';

const Y = new THREE.Vector3(0, 1, 0);
const VIEWS = [
  { d: 9.5, h: 3.2, look: 7 },
  { d: 15, h: 5.6, look: 10 },
  { d: 0, h: 1.45, look: 40 },
];

const LOOK_SENS = 0.0055; // radians per pixel of mouse movement
const TOUCH_TURN = 6;     // radians for a drag across the long side of a phone or tablet screen
const LOOK_BACK = 4.8;    // how strongly the view glides back after you let go

/**
 * Hold the right mouse button and move the mouse (or drag a finger on the water on a phone)
 * to look around the boat; let go and the view glides back.
 */
export class MouseLook {
  constructor() {
    this.yaw = 0;    // sideways turn (radians)
    this.pitch = 0;  // up/down: positive swings the camera up to look down at the boat
    this.tYaw = 0;
    this.tPitch = 0;
    this.vYaw = 0;
    this.vPitch = 0;
    this.holding = false;
    this.pointer = null;
    this.finger = false;
    this.lx = 0;
    this.ly = 0;
  }

  /** allowed() says whether looking around is possible right now (not paused, typing, ...). */
  attach(el, allowed) {
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('pointerdown', (e) => {
      if (this.holding || !allowed()) return;
      const finger = e.pointerType === 'touch' || e.pointerType === 'pen';
      if (!finger && e.button !== 2) return;
      e.preventDefault();
      this.finger = finger;
      this.lx = e.clientX;
      this.ly = e.clientY;
      this.hold(true);
      this.pointer = e.pointerId;
      try { el.setPointerCapture(e.pointerId); } catch { /* older browsers */ }
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.holding || e.pointerId !== this.pointer) return;
      if ((!this.finger && !(e.buttons & 2)) || !allowed()) { this.hold(false); return; }
      let dx = e.movementX * LOOK_SENS, dy = e.movementY * LOOK_SENS;
      if (this.finger) {
        const k = TOUCH_TURN / Math.max(window.innerWidth, window.innerHeight, 1);
        dx = (e.clientX - this.lx) * k;
        dy = (e.clientY - this.ly) * k;
        this.lx = e.clientX;
        this.ly = e.clientY;
      }
      this.tYaw -= dx;
      this.tPitch = clamp(this.tPitch + dy, -0.3, 1.15);
    });
    el.addEventListener('pointerup', (e) => {
      if (e.pointerId === this.pointer && (this.finger || !(e.buttons & 2))) this.hold(false);
    });
    const lost = (e) => { if (e.pointerId === this.pointer) this.hold(false); };
    el.addEventListener('pointercancel', lost);
    el.addEventListener('lostpointercapture', lost);
    window.addEventListener('blur', () => this.hold(false));
  }

  hold(on) {
    if (on === this.holding) return;
    this.holding = on;
    if (!on) this.pointer = null;
    document.body.classList.toggle('looking', on && !this.finger);
    if (on) {
      this.tYaw = this.yaw;
      this.tPitch = this.pitch;
    } else {
      this.yaw = wrapAngle(this.yaw); // glide back the short way round
      this.vYaw = 0;
      this.vPitch = 0;
    }
  }

  reset() {
    this.hold(false);
    this.yaw = this.pitch = this.vYaw = this.vPitch = 0;
  }

  update(dt) {
    if (this.holding) {
      this.yaw = damp(this.yaw, this.tYaw, 22, dt);
      this.pitch = damp(this.pitch, this.tPitch, 22, dt);
      return;
    }
    // critically damped spring: starts gently, settles exactly back in place without overshooting
    const e = Math.exp(-LOOK_BACK * dt);
    let t = (this.vYaw + LOOK_BACK * this.yaw) * dt;
    this.vYaw = (this.vYaw - LOOK_BACK * t) * e;
    this.yaw = (this.yaw + t) * e;
    t = (this.vPitch + LOOK_BACK * this.pitch) * dt;
    this.vPitch = (this.vPitch - LOOK_BACK * t) * e;
    this.pitch = (this.pitch + t) * e;
    if (Math.abs(this.yaw) < 1e-4 && Math.abs(this.vYaw) < 1e-4) this.yaw = this.vYaw = 0;
    if (Math.abs(this.pitch) < 1e-4 && Math.abs(this.vPitch) < 1e-4) this.pitch = this.vPitch = 0;
  }

  get active() { return this.holding || this.yaw !== 0 || this.pitch !== 0; }
}

export class ChaseCamera {
  constructor(camera) {
    this.cam = camera;
    this.view = 0;
    this.off = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.baseY = 0;
    this.ready = false;
    this.shake = 0;
    this._f = new THREE.Vector3();
    this._d = new THREE.Vector3();
    this._p = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._l = new THREE.Vector3();
    this._piv = new THREE.Vector3();
  }

  reset() { this.ready = false; }
  cycle() { this.view = (this.view + 1) % VIEWS.length; this.ready = false; }

  /**
   * pos/forward/speed come from the boat body (or a remote boat). size scales the views for big boats
   * (1 = a normal speedboat); eye = [height, forward] of the driver's seat for the cockpit view.
   */
  update(dt, pos, forward, speed, boosting, world, tw, look = null, size = 1, eye = null) {
    const V0 = VIEWS[this.view];
    const V = size === 1 ? V0 : { d: V0.d * size, h: V0.d ? V0.h * size * 0.9 : V0.h, look: V0.look * size };
    const looking = !!(look && look.active);
    const f = this._f.set(forward.x, 0, forward.z);
    if (f.lengthSq() < 1e-4) f.set(0, 0, -1);
    f.normalize();
    const k = clamp(speed / 45, 0, 1);
    if (this.view === 2) {
      this._p.copy(pos).addScaledVector(Y, eye ? eye[0] : V.h).addScaledVector(f, eye ? eye[1] : 0.4);
      this.cam.position.copy(this._p);
      this.look.copy(pos).addScaledVector(f, V.look).addScaledVector(Y, eye ? eye[0] * 0.55 : 1.0);
      if (looking) {
        // turn your head from the driver's seat
        const d = this._v.copy(this.look).sub(this._p);
        const r = d.length() || 1;
        const az = Math.atan2(d.x, d.z) + look.yaw;
        const el = clamp(Math.asin(clamp(d.y / r, -1, 1)) - look.pitch, -1.2, 1.2);
        const ce = Math.cos(el);
        this.cam.lookAt(this._p.x + Math.sin(az) * ce * r, this._p.y + Math.sin(el) * r, this._p.z + Math.cos(az) * ce * r);
      } else this.cam.lookAt(this.look);
    } else {
      const want = this._d.copy(f).multiplyScalar(-(V.d + k * 2.6 * size));
      want.y = V.h + k * 0.5 * size;
      if (!this.ready) { this.off.copy(want); this.baseY = pos.y; this.look.copy(pos); this.ready = true; }
      this.off.x = damp(this.off.x, want.x, 5, dt);
      this.off.z = damp(this.off.z, want.z, 5, dt);
      this.off.y = damp(this.off.y, want.y, 3, dt);
      this.baseY = damp(this.baseY, pos.y, 4, dt);
      const p = this._p.set(pos.x + this.off.x, this.baseY + this.off.y, pos.z + this.off.z);
      p.y = Math.max(p.y, waterHeight(p.x, p.z, tw) + 1.1, world ? world.groundAt(p.x, p.z) + 1.6 : -99);
      this.cam.position.copy(p);
      const lx = pos.x + f.x * V.look, lz = pos.z + f.z * V.look, ly = this.baseY + 1.2 * size;
      this.look.x = damp(this.look.x, lx, 14, dt);
      this.look.y = damp(this.look.y, ly, 8, dt);
      this.look.z = damp(this.look.z, lz, 14, dt);
      if (looking) this.orbitLook(p, pos, look, world, tw, size);
      else this.cam.lookAt(this.look);
    }
    this.shake = damp(this.shake, boosting ? 1 : 0, 6, dt);
    if (this.shake > 0.02) {
      const s = this.shake * 0.045;
      this.cam.position.x += (Math.random() - 0.5) * s;
      this.cam.position.y += (Math.random() - 0.5) * s;
    }
    const fov = 60 + k * 13 + this.shake * 7;
    if (Math.abs(this.cam.fov - fov) > 0.01) {
      this.cam.fov = damp(this.cam.fov, fov, 3, dt);
      this.cam.updateProjectionMatrix();
    }
  }

  /** Swing the chase camera around the boat by the mouse-look angles. */
  orbitLook(p, pos, look, world, tw, size = 1) {
    const piv = this._piv.set(pos.x, this.baseY + 1.0 * size, pos.z);
    const v = this._v.copy(p).sub(piv);
    const r = v.length() || 1;
    const az = Math.atan2(v.x, v.z) + look.yaw;
    const el = clamp(Math.asin(clamp(v.y / r, -1, 1)) + look.pitch, -0.1, 1.35);
    const ce = Math.cos(el);
    p.set(piv.x + Math.sin(az) * ce * r, piv.y + Math.sin(el) * r, piv.z + Math.cos(az) * ce * r);
    p.y = Math.max(p.y, waterHeight(p.x, p.z, tw) + 1.1, world ? world.groundAt(p.x, p.z) + 1.6 : -99);
    this.cam.position.copy(p);
    // the aim point turns with the camera; looking down from above, it slides onto the boat
    const L = this._l.copy(this.look).sub(piv);
    const c = Math.cos(look.yaw), s = Math.sin(look.yaw);
    const w = 1 - 0.85 * smoothstep(0, 1.1, look.pitch);
    const lx = (L.x * c + L.z * s) * w, lz = (-L.x * s + L.z * c) * w;
    this.cam.lookAt(piv.x + lx, piv.y + L.y + Math.max(0, -look.pitch) * 7 * size, piv.z + lz);
  }
}

export class OrbitCamera {
  constructor(camera) {
    this.cam = camera;
    this.angle = 0.7;
    this.aim = null; // an angle to swing round to and hold, instead of circling
    this.target = new THREE.Vector3();
  }
  update(dt, pos, tw, radius = 11.5, height = 3.4, look = null, aimY = 0.9) {
    if (this.aim != null) {
      const d = this.aim - this.angle;
      this.angle += Math.atan2(Math.sin(d), Math.cos(d)) * Math.min(1, dt * 2.2);
    } else if (!(look && look.holding)) this.angle += dt * 0.12;
    this.target.x = damp(this.target.x, pos.x, 3, dt);
    this.target.y = damp(this.target.y, pos.y, 3, dt);
    this.target.z = damp(this.target.z, pos.z, 3, dt);
    const ang = this.angle + (look ? look.yaw : 0);
    const lift = look ? clamp(look.pitch, -0.3, 1.15) : 0;
    const flat = radius * Math.cos(lift);
    const x = this.target.x + Math.sin(ang) * flat;
    const z = this.target.z + Math.cos(ang) * flat;
    const y = Math.max(this.target.y + height + Math.sin(lift) * radius, waterHeight(x, z, tw) + 1.2);
    this.cam.position.set(x, y, z);
    this.cam.lookAt(this.target.x, this.target.y + aimY, this.target.z);
    if (Math.abs(this.cam.fov - 50) > 0.01) {
      this.cam.fov = damp(this.cam.fov, 50, 4, dt);
      this.cam.updateProjectionMatrix();
    }
  }
}
