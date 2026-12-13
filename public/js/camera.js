// Chase camera (3 views) + slow orbit camera for menus.
import * as THREE from 'three';
import { waterHeight } from './water.js';
import { clamp, damp } from './util.js';

const Y = new THREE.Vector3(0, 1, 0);
const VIEWS = [
  { d: 9.5, h: 3.2, look: 7 },
  { d: 15, h: 5.6, look: 10 },
  { d: 0, h: 1.45, look: 40 },
];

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
  }

  reset() { this.ready = false; }
  cycle() { this.view = (this.view + 1) % VIEWS.length; this.ready = false; }

  /** pos/forward/speed come from the boat body (or a remote boat). */
  update(dt, pos, forward, speed, boosting, world, tw) {
    const V = VIEWS[this.view];
    const f = this._f.set(forward.x, 0, forward.z);
    if (f.lengthSq() < 1e-4) f.set(0, 0, -1);
    f.normalize();
    const k = clamp(speed / 45, 0, 1);
    if (this.view === 2) {
      this._p.copy(pos).addScaledVector(Y, V.h).addScaledVector(f, 0.4);
      this.cam.position.copy(this._p);
      this.look.copy(pos).addScaledVector(f, V.look).addScaledVector(Y, 1.0);
      this.cam.lookAt(this.look);
    } else {
      const want = this._d.copy(f).multiplyScalar(-(V.d + k * 2.6));
      want.y = V.h + k * 0.5;
      if (!this.ready) { this.off.copy(want); this.baseY = pos.y; this.look.copy(pos); this.ready = true; }
      this.off.x = damp(this.off.x, want.x, 5, dt);
      this.off.z = damp(this.off.z, want.z, 5, dt);
      this.off.y = damp(this.off.y, want.y, 3, dt);
      this.baseY = damp(this.baseY, pos.y, 4, dt);
      const p = this._p.set(pos.x + this.off.x, this.baseY + this.off.y, pos.z + this.off.z);
      p.y = Math.max(p.y, waterHeight(p.x, p.z, tw) + 1.1, world ? world.groundAt(p.x, p.z) + 1.6 : -99);
      this.cam.position.copy(p);
      const lx = pos.x + f.x * V.look, lz = pos.z + f.z * V.look, ly = this.baseY + 1.2;
      this.look.x = damp(this.look.x, lx, 14, dt);
      this.look.y = damp(this.look.y, ly, 8, dt);
      this.look.z = damp(this.look.z, lz, 14, dt);
      this.cam.lookAt(this.look);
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
}

export class OrbitCamera {
  constructor(camera) {
    this.cam = camera;
    this.angle = 0.7;
    this.target = new THREE.Vector3();
  }
  update(dt, pos, tw, radius = 11.5, height = 3.4) {
    this.angle += dt * 0.12;
    this.target.x = damp(this.target.x, pos.x, 3, dt);
    this.target.y = damp(this.target.y, pos.y, 3, dt);
    this.target.z = damp(this.target.z, pos.z, 3, dt);
    const x = this.target.x + Math.sin(this.angle) * radius;
    const z = this.target.z + Math.cos(this.angle) * radius;
    const y = Math.max(this.target.y + height, waterHeight(x, z, tw) + 1.2);
    this.cam.position.set(x, y, z);
    this.cam.lookAt(this.target.x, this.target.y + 0.9, this.target.z);
    if (Math.abs(this.cam.fov - 50) > 0.01) {
      this.cam.fov = damp(this.cam.fov, 50, 4, dt);
      this.cam.updateProjectionMatrix();
    }
  }
}
