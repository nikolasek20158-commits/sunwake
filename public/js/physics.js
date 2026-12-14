// Boat rigid-body physics.
// Each boat is a rigid body (position, velocity, rotation, spin) pushed around by:
//  - buoyancy sampled at 12 points under the hull (so it pitches and rolls on the real waves)
//  - water drag (low along the hull, very high sideways like a keel), planing lift at speed
//  - jet thrust at the stern (only when the jet is in the water), steering, banking into turns
//  - gravity, air drag, contacts with islands and ramps (spring + friction)
import * as THREE from 'three';
import { sampleWater } from './water.js';
import { clamp, smoothstep } from './util.js';

const G = 9.81;
const HULL_DEPTH = 0.6;   // hull depth used for buoyancy (m)
const BUOY = 2.8;         // fully submerged hull floats 2.8x its weight -> rests ~35% submerged
const VDAMP = 6.5;        // vertical water damping (1/s)
const LIFT = 0.42;        // planing lift (fraction of weight) at full speed
const LAT1 = 3.0;         // sideways water resistance (1/s)
const LAT2 = 0.08;        // sideways quadratic resistance (1/m)
const LIN = 0.05;         // small linear drag (1/s)
const AIR = 0.00025;      // air drag (1/m)
const JET_ANGLE = 0.16;   // jet nozzle steering angle (rad)
const YAW_RESP = 6.0;     // how fast the hull reaches the turn rate the rudder asks for (1/s)
const BANK = 1.25;        // lean into turns
const RIGHTING = 3.0;     // extra upright stability in water
const GK = 2600, GC = 80, MU = 0.55; // ground contact spring, damper, friction
const AIR_ROLL = 3.4, AIR_PITCH = 2.4;  // air trick control

const Y = new THREE.Vector3(0, 1, 0);
const F = new THREE.Vector3(), T = new THREE.Vector3();
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3();
const r = new THREE.Vector3(), rf = new THREE.Vector3(), P = new THREE.Vector3(), vp = new THREE.Vector3();
const f = new THREE.Vector3(), tmp = new THREE.Vector3(), dir = new THREE.Vector3(), nrm = new THREE.Vector3(), vt = new THREE.Vector3();
const qInv = new THREE.Quaternion(), dq = new THREE.Quaternion();
const wb = new THREE.Vector3(), Tb = new THREE.Vector3();
const ws = {};

export class BoatBody {
  constructor(def) {
    this.def = def;
    const m = (this.mass = def.mass);
    const L = def.length, W = def.width, H = def.height;
    this.I = new THREE.Vector3((m * (H * H + L * L)) / 12 * 1.4, (m * (W * W + L * L)) / 12 * 1.2, (m * (W * W + H * H)) / 12 * 1.6);
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.angVel = new THREE.Vector3();
    this.prevPos = new THREE.Vector3();
    this.prevQuat = new THREE.Quaternion();
    this.forward = new THREE.Vector3(0, 0, -1);
    this.rightV = new THREE.Vector3(1, 0, 0);
    this.upV = new THREE.Vector3(0, 1, 0);
    this.powerMul = 1;
    this.dragMul = 1;
    this.grip = def.grip;
    this.radius = W * 0.5;
    // collision circles along the keel line; long hulls (the yacht) get more of them, narrowing towards the bow
    if (L / W < 3.5) {
      this.circleZ = [-L * 0.32, 0, L * 0.32];
      this.circleR = [W * 0.5, W * 0.5, W * 0.5];
    } else {
      const n = Math.max(5, Math.round(L / (W * 0.6)));
      this.circleZ = [];
      this.circleR = [];
      for (let i = 0; i < n; i++) {
        const z = L * (-0.43 + (0.87 * i) / (n - 1));
        const u = Math.max(0, (-z / (L * 0.5) - 0.1) / 0.9);
        this.circleZ.push(z);
        this.circleR.push(W * 0.5 * Math.max(0.3, Math.pow(Math.max(0, 1 - Math.pow(u, 2.2)), 0.75)));
      }
    }
    this.reach = Math.max(...this.circleZ.map((z, i) => Math.abs(z) + this.circleR[i]));
    const thrust = (this.thrust = def.accel * m);
    this.cDrag = (m * (def.accel - LIN * def.top - AIR * def.top * def.top)) / (def.top * def.top);
    this.baseBoost = this.boostThrust = thrust * 0.6 * def.nitro;
    this.canBoost = def.nitro > 0;
    // per-boat hull tuning (big displacement hulls float deeper, barely plane and turn slowly)
    this.hullDepth = def.hullDepth || HULL_DEPTH;
    this.liftMul = def.liftMul ?? 1;
    this.yawResp = def.yawResp || YAW_RESP;
    // buoyancy points: 4 rows x 3 columns under the hull
    const hull = [];
    const yb = def.hullY ?? -0.32 * H;
    for (const z of [-L * 0.42, -L * 0.15, L * 0.12, L * 0.4]) {
      for (const x of [-W * 0.38, 0, W * 0.38]) {
        hull.push({ p: new THREE.Vector3(x, yb + (z < -L * 0.3 ? 0.1 : 0), z), w: x === 0 ? 1.2 : 0.9, lift: z < 0 ? 1.3 : 0.7 });
      }
    }
    const sw = hull.reduce((a, h) => a + h.w, 0);
    for (const h of hull) h.w /= sw;
    this.hull = hull;
    this.contacts = [
      ...hull.map((h) => h.p),
      new THREE.Vector3(0, -0.05 * H, -L * 0.52),
      new THREE.Vector3(-W * 0.48, 0.45 * H, -L * 0.4), new THREE.Vector3(W * 0.48, 0.45 * H, -L * 0.4),
      new THREE.Vector3(-W * 0.48, 0.45 * H, L * 0.42), new THREE.Vector3(W * 0.48, 0.45 * H, L * 0.42),
      new THREE.Vector3(0, 0.95 * H, L * 0.2),
    ];
    // long hulls: extra contacts along the sides and the keel so islands can't slip between the rows
    if (L > 12) {
      for (const k of [-0.3, -0.15, 0, 0.15, 0.3]) {
        const hw = W * 0.45 * (k < -0.2 ? 0.7 : 1);
        this.contacts.push(new THREE.Vector3(-hw, 0.3, L * k), new THREE.Vector3(hw, 0.3, L * k), new THREE.Vector3(0, yb - 0.6, L * k));
      }
    }
    this.jetLocal = new THREE.Vector3(0, yb + 0.05, L * 0.46);
    this.keelY = yb; // the bottom of the hull, measured from the centre (for the jump height)
    // controls
    this.throttle = 0;
    this.steer = 0;
    this.boostWanted = false;
    this.boosting = false;
    this.nitro = 100;
    this.nitroRegen = 5;     // % of the tank refilled per second on the water
    this.nitroAirRegen = 18; // ... and while flying
    this.nitroDrain = 30;    // % used per second while boosting
    this.frozen = false;
    // telemetry
    this.inWater = 1;
    this.wet = 0;
    this.jetIn = 1;
    this.fwdSpeed = 0;
    this.speed = 0;
    this.grounded = 0;
    this.airTime = 0;
    this.airHeight = 0; // while flying: how high the hull is above the water or land under it (m)
    this.airPeak = 0;   // the highest it got on this jump
    this.capsized = 0;
    this.rollAcc = 0;
    this.pitchAcc = 0;
    this.impact = 0;
    this.onLand = null; // callback(airTime, flips, { height, upY }) when a jump lands
  }

  /** Garage nitro upgrades (see nitroStats in catalog.js): boost power, how fast the tank empties and refills. */
  tuneNitro(st) {
    this.boostThrust = this.baseBoost * st.power;
    this.nitroDrain = st.drain;
    this.nitroRegen = st.regen;
    this.nitroAirRegen = st.airRegen;
  }

  setPose(x, z, yaw, t) {
    this.pos.set(x, 0, z);
    sampleWater(x, z, t || 0, ws);
    this.pos.y = ws.h - 0.05;
    this.quat.setFromAxisAngle(Y, yaw);
    this.vel.set(0, 0, 0);
    this.angVel.set(0, 0, 0);
    this.prevPos.copy(this.pos);
    this.prevQuat.copy(this.quat);
    this.airTime = 0;
    this.airHeight = 0;
    this.airPeak = 0;
    this.capsized = 0;
    this.updateAxes();
  }

  updateAxes() {
    this.forward.set(0, 0, -1).applyQuaternion(this.quat);
    this.rightV.set(1, 0, 0).applyQuaternion(this.quat);
    this.upV.set(0, 1, 0).applyQuaternion(this.quat);
  }

  get yaw() {
    return Math.atan2(-this.forward.x, -this.forward.z);
  }

  step(dt, t, world) {
    const m = this.mass, q = this.quat, pos = this.pos, vel = this.vel, w = this.angVel, def = this.def;
    this.prevPos.copy(pos);
    this.prevQuat.copy(q);
    F.set(0, -m * G, 0);
    T.set(0, 0, 0);
    fwd.set(0, 0, -1).applyQuaternion(q);
    right.set(1, 0, 0).applyQuaternion(q);
    up.set(0, 1, 0).applyQuaternion(q);
    const vF = vel.dot(fwd);
    const vFa = Math.abs(vF);
    const liftK = vF > 0 ? Math.min(1, (vF * vF) / 196) : 0;

    // ---- buoyancy, heave damping, planing lift, keel resistance at each hull point
    let wet = 0, touchSum = 0;
    for (const hp of this.hull) {
      r.copy(hp.p).applyQuaternion(q);
      P.copy(pos).add(r);
      sampleWater(P.x, P.z, t, ws);
      const depth = ws.h - P.y;
      if (depth <= 0) continue;
      const sub = Math.min(depth / this.hullDepth, 1);
      const touch = Math.min(1, depth / 0.06);
      const wt = hp.w;
      vp.crossVectors(w, r).add(vel);
      // vertical: buoyancy + damping relative to the moving water surface
      f.set(0, BUOY * m * G * wt * sub - VDAMP * m * wt * touch * (vp.y - ws.dhdt), 0);
      if (liftK > 0) f.addScaledVector(up, LIFT * this.liftMul * m * G * wt * liftK * touch * hp.lift);
      F.add(f);
      T.add(tmp.crossVectors(r, f));
      // sideways resistance (applied at hull height of the centre of mass -> no tipping)
      const vl = vp.dot(right);
      const fl = -(LAT1 * this.grip + LAT2 * Math.abs(vl)) * m * wt * touch * vl;
      f.copy(right).multiplyScalar(fl);
      rf.copy(r).addScaledVector(up, -r.dot(up));
      F.add(f);
      T.add(tmp.crossVectors(rf, f));
      wet += wt * sub;
      touchSum += wt * touch;
    }
    this.wet = wet;
    const c = smoothstep(0.05, 0.4, touchSum);
    this.inWater = c;

    // ---- forward drag (sized so each boat reaches its own top speed)
    const back = vF < 0 ? 3 : 1;
    const drag = (this.cDrag * vF * vFa * this.dragMul + LIN * m * vF) * back;
    F.addScaledVector(fwd, -drag * c);

    // ---- jet thrust at the stern
    r.copy(this.jetLocal).applyQuaternion(q);
    P.copy(pos).add(r);
    sampleWater(P.x, P.z, t, ws);
    const jetIn = clamp((ws.h - P.y + 0.3) / 0.4, 0, 1);
    this.jetIn = jetIn;
    if (this.canBoost && this.boostWanted && this.nitro > (this.boosting ? 0 : 12) && !this.frozen) this.boosting = true;
    else if (!this.boostWanted || this.nitro <= 0) this.boosting = false;
    const th = this.frozen ? 0 : this.throttle;
    let thrust = th >= 0 ? th * this.thrust : th * this.thrust * (vF > 1 ? 0.9 : 0.45);
    if (this.boosting) thrust += this.boostThrust;
    thrust *= this.powerMul * jetIn;
    const a = this.steer * JET_ANGLE;
    dir.copy(fwd).multiplyScalar(Math.cos(a)).addScaledVector(right, -Math.sin(a));
    f.copy(dir).multiplyScalar(thrust);
    F.add(f);
    T.add(tmp.crossVectors(r, f));

    // ---- steering: the hull turns towards the yaw rate the rudder asks for
    const vRel = Math.min(vFa / 10, 1);
    const maxRate = def.turn * (0.45 + 0.95 * vRel) * (1 - 0.33 * Math.min(vFa / def.top, 1.2));
    const target = -this.steer * maxRate * (vF < -0.5 ? -1 : 1);
    const yawRate = w.dot(up);
    T.addScaledVector(up, this.I.y * this.yawResp * (target - yawRate) * c);
    // lean into the turn (right turn => right side down)
    T.addScaledVector(fwd, -yawRate * BANK * m * Math.min(vFa / 15, 1) * c);
    // stay upright in the water
    tmp.crossVectors(up, Y);
    T.addScaledVector(tmp, RIGHTING * m * c);

    // ---- air: drag, trick controls
    const sp = vel.length();
    F.addScaledVector(vel, -AIR * sp * m);
    const airborne = c < 0.02 && this.grounded === 0;
    if (airborne && !this.frozen) {
      T.addScaledVector(fwd, this.steer * AIR_ROLL * m);
      T.addScaledVector(right, -this.throttle * AIR_PITCH * m);
    }
    // angular damping (much stronger in water)
    T.addScaledVector(w, -m * (0.15 + 1.6 * c));

    // ---- ground and ramp contacts
    let grounded = 0;
    if (world && world.nearSolid(pos.x, pos.z, this.reach)) {
      const share = m / 6;
      for (const cp of this.contacts) {
        r.copy(cp).applyQuaternion(q);
        P.copy(pos).add(r);
        const pen = world.contact(P, nrm);
        if (pen <= 0) continue;
        vp.crossVectors(w, r).add(vel);
        const vn = vp.dot(nrm);
        let fn = (GK * Math.min(pen, 1.5) - GC * vn) * share;
        if (fn <= 0) continue;
        f.copy(nrm).multiplyScalar(fn);
        vt.copy(vp).addScaledVector(nrm, -vn);
        const vtl = vt.length();
        if (vtl > 0.01) f.addScaledVector(vt, -Math.min((world.mu == null ? MU : world.mu) * fn, vtl * share * 30) / vtl);
        F.add(f);
        T.add(tmp.crossVectors(r, f));
        grounded++;
        if (-vn > this.impact) this.impact = -vn;
      }
    }
    this.grounded = grounded;

    // ---- integrate (semi-implicit Euler)
    vel.addScaledVector(F, dt / m);
    qInv.copy(q).invert();
    Tb.copy(T).applyQuaternion(qInv);
    wb.copy(w).applyQuaternion(qInv);
    wb.x += (Tb.x / this.I.x) * dt;
    wb.y += (Tb.y / this.I.y) * dt;
    wb.z += (Tb.z / this.I.z) * dt;
    w.copy(wb).applyQuaternion(q);
    if (w.lengthSq() > 100) w.setLength(10);
    if (this.frozen) { vel.x = 0; vel.z = 0; w.set(w.x * 0.9, 0, w.z * 0.9); }
    pos.addScaledVector(vel, dt);
    dq.set(w.x * dt * 0.5, w.y * dt * 0.5, w.z * dt * 0.5, 0).multiply(q);
    q.set(q.x + dq.x, q.y + dq.y, q.z + dq.z, q.w + dq.w).normalize();

    if (!isFinite(pos.x) || !isFinite(pos.y) || !isFinite(q.w)) {
      pos.copy(this.prevPos);
      q.copy(this.prevQuat);
      vel.set(0, 0, 0);
      w.set(0, 0, 0);
    }

    // ---- telemetry, nitro, tricks
    this.updateAxes();
    this.fwdSpeed = vel.dot(this.forward);
    this.speed = vel.length();
    if (this.boosting) this.nitro = Math.max(0, this.nitro - this.nitroDrain * dt);
    else this.nitro = Math.min(100, this.nitro + this.nitroRegen * dt);
    if (airborne) {
      this.airTime += dt;
      this.nitro = Math.min(100, this.nitro + this.nitroAirRegen * dt);
      this.rollAcc += w.dot(this.forward) * dt;
      this.pitchAcc += w.dot(this.rightV) * dt;
      // how high the bottom of the hull is above whatever is under it: the waves, or an island
      sampleWater(pos.x, pos.z, t, ws);
      const below = world ? Math.max(ws.h, world.groundAt(pos.x, pos.z)) : ws.h;
      this.airHeight = Math.max(0, pos.y + this.keelY - below);
      if (this.airHeight > this.airPeak) this.airPeak = this.airHeight;
    } else {
      if (this.airTime > 0.45 && this.onLand) {
        const flips = Math.floor(Math.abs(this.rollAcc) / (Math.PI * 1.7)) + Math.floor(Math.abs(this.pitchAcc) / (Math.PI * 1.7));
        this.onLand(this.airTime, flips, { height: this.airPeak, upY: this.upV.y });
      }
      this.airTime = 0;
      this.airHeight = 0;
      this.airPeak = 0;
      this.rollAcc = 0;
      this.pitchAcc = 0;
    }
    this.capsized = this.upV.y < 0.2 && c > 0.2 ? this.capsized + dt : 0;
  }
}

/* ---------------------------------------------------------------- collisions */

const ca = new THREE.Vector3(), cb = new THREE.Vector3(), rel = new THREE.Vector3();

const NEAR = 2.5; // extra margin for the quick distance checks

function circleCenter(body, i, out) {
  return out.set(0, 0, body.circleZ[i]).applyQuaternion(body.quat).add(body.pos);
}

function applyImpulse(body, px, pz, nx, nz, j) {
  body.vel.x += (nx * j) / body.mass;
  body.vel.z += (nz * j) / body.mass;
  const rx = px - body.pos.x, rz = pz - body.pos.z;
  const rn = rz * nx - rx * nz; // (r x n).y
  body.angVel.y += (rn * j) / body.I.y;
}

/** Bounce a boat off fixed posts / rocks: list of {x, z, r}. */
export function collideStatic(body, list) {
  let hit = 0;
  for (const s of list) {
    const dx0 = body.pos.x - s.x, dz0 = body.pos.z - s.z;
    if (dx0 * dx0 + dz0 * dz0 > (s.r + body.reach + NEAR) ** 2) continue;
    for (let i = 0; i < body.circleZ.length; i++) {
      circleCenter(body, i, ca);
      const dx = ca.x - s.x, dz = ca.z - s.z;
      const d = Math.hypot(dx, dz);
      const pen = body.circleR[i] + s.r - d;
      if (pen <= 0 || d < 1e-4) continue;
      const nx = dx / d, nz = dz / d;
      body.pos.x += nx * pen;
      body.pos.z += nz * pen;
      const px = s.x + nx * s.r, pz = s.z + nz * s.r;
      const rx = px - body.pos.x, rz = pz - body.pos.z;
      const vnx = body.vel.x + body.angVel.y * rz, vnz = body.vel.z - body.angVel.y * rx;
      const vn = vnx * nx + vnz * nz;
      if (vn < 0) {
        const rn = rz * nx - rx * nz;
        const k = 1 / body.mass + (rn * rn) / body.I.y;
        const j = (-(1.3) * vn) / k;
        applyImpulse(body, px, pz, nx, nz, j);
        body.vel.multiplyScalar(0.94);
        hit = Math.max(hit, -vn);
      }
    }
  }
  return hit;
}

/** Boat vs boat. If `bIsGhost` the other boat is remote/kinematic and only `a` is moved. */
export function collideBoats(a, b, bIsGhost = false) {
  const dx0 = a.pos.x - b.pos.x, dz0 = a.pos.z - b.pos.z;
  const lim = a.reach + b.reach + NEAR;
  if (dx0 * dx0 + dz0 * dz0 > lim * lim || Math.abs(a.pos.y - b.pos.y) > 3) return 0;
  let best = 0, bi = 0, bj = 0;
  for (let i = 0; i < a.circleZ.length; i++) {
    circleCenter(a, i, ca);
    for (let j = 0; j < b.circleZ.length; j++) {
      circleCenter(b, j, cb);
      const pen = a.circleR[i] + b.circleR[j] - Math.hypot(ca.x - cb.x, ca.z - cb.z);
      if (pen > best) { best = pen; bi = i; bj = j; }
    }
  }
  if (best <= 0) return 0;
  circleCenter(a, bi, ca);
  circleCenter(b, bj, cb);
  let nx = ca.x - cb.x, nz = ca.z - cb.z;
  const d = Math.hypot(nx, nz) || 1;
  nx /= d; nz /= d;
  const ma = a.mass, mb = b.mass;
  // the lighter boat gets pushed out (a remote boat is moved on its own player's screen the same way)
  const sa = mb / (ma + mb);
  a.pos.x += nx * best * sa;
  a.pos.z += nz * best * sa;
  if (!bIsGhost) { b.pos.x -= nx * best * (1 - sa); b.pos.z -= nz * best * (1 - sa); }
  const px = (ca.x + cb.x) / 2, pz = (ca.z + cb.z) / 2;
  rel.subVectors(a.vel, b.vel);
  const vn = rel.x * nx + rel.z * nz;
  if (vn >= 0) return 0;
  const e = 0.35;
  const j = (-(1 + e) * vn) / (1 / ma + 1 / mb);
  applyImpulse(a, px, pz, nx, nz, j);
  if (!bIsGhost) applyImpulse(b, px, pz, -nx, -nz, j);
  return -vn;
}

/** Push buoys around (they are anchored and spring back). */
export function collideBuoys(body, world, scratch) {
  const b = world.buoys;
  if (!b) return 0;
  const near = world.nearbyBuoys(body.pos.x, body.pos.z, scratch, body.reach + 1);
  let hit = 0;
  for (const i of near) {
    const bx = b.ax[i] + b.ox[i], bz = b.az[i] + b.oz[i];
    for (let k = 0; k < body.circleZ.length; k++) {
      circleCenter(body, k, ca);
      const dx = bx - ca.x, dz = bz - ca.z;
      const d = Math.hypot(dx, dz);
      const pen = body.circleR[k] + 0.55 - d;
      if (pen <= 0 || d < 1e-4) continue;
      const nx = dx / d, nz = dz / d;
      b.ox[i] += nx * pen;
      b.oz[i] += nz * pen;
      const vn = body.vel.x * nx + body.vel.z * nz;
      if (vn > 0) {
        b.vx[i] += nx * vn * 1.4;
        b.vz[i] += nz * vn * 1.4;
        const loss = vn * 0.05;
        body.vel.x -= nx * loss;
        body.vel.z -= nz * loss;
        hit = Math.max(hit, vn);
      }
    }
  }
  return hit;
}
