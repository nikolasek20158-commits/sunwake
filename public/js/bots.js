// AI drivers for race bots (also drives the player's boat on autopilot after the finish line).
import { clamp, mulberry32 } from './util.js';

const _p = {};

export class BotDriver {
  /** boat: anything with a .body (BoatBody). */
  constructor(boat, track, { skill = 0.92, lane = 0, seed = 1 } = {}) {
    this.boat = boat;
    this.track = track;
    this.skill = skill;
    this.lane = lane;
    this.rnd = mulberry32(seed);
    this.phase = this.rnd() * 100;
    this.nitroPlan = this.rnd();
    this.s = null;
    this.stuck = 0;
    this.stuckCount = 0;
    this.stuckClock = 0;
    this.reverse = 0;
    this.revSteer = 1;
    this.offTrack = 0;
    this.cruise = false;
    this.wantsRespawn = false;
  }

  reset() {
    this.s = null;
    this.stuck = 0;
    this.stuckCount = 0;
    this.reverse = 0;
    this.offTrack = 0;
    this.wantsRespawn = false;
  }

  update(dt, t, others, started) {
    const b = this.boat.body, T = this.track, def = b.def;
    const half = T.width / 2;
    this.s = T.closest(b.pos.x, b.pos.z, this.s);
    const s = this.s;
    const v = b.fwdSpeed, vAbs = Math.abs(v);
    const fx = b.forward.x, fz = b.forward.z, rx = b.rightV.x, rz = b.rightV.z;

    // ---- look ahead along the track
    const look = clamp(10 + vAbs * 0.8, 13, 44);
    let kMax = 0;
    for (let d = 6; d <= 26 + vAbs * 1.7; d += 5) {
      const k = T.curvature(s + d);
      if (Math.abs(k) > Math.abs(kMax)) kMax = k;
    }
    const kLine = T.curvature(s + look * 1.25);
    // racing line: drift to the inside of the coming turn (k < 0 = right turn = inside is +lateral)
    const turniness = Math.min(1, Math.abs(kLine) * 140);
    let lat = this.lane * (1 - turniness) + clamp(-kLine * 650, -1, 1) * half * 0.48;
    // avoid slower boats right ahead
    for (const o of others) {
      if (o === this.boat || !o.body) continue;
      const ob = o.body;
      const dx = ob.pos.x - b.pos.x, dz = ob.pos.z - b.pos.z;
      const ahead = dx * fx + dz * fz;
      if (ahead < 1 || ahead > 28) continue;
      const side = dx * rx + dz * rz;
      if (Math.abs(side) > 5) continue;
      const closing = v - (ob.vel.x * fx + ob.vel.z * fz);
      if (closing < 0.5) continue;
      lat += (side > 0 ? -1 : 1) * (5.5 - Math.abs(side)) * 1.5;
    }
    // less skilled drivers wander a bit
    lat += Math.sin(t * 0.31 + this.phase) * (1 - this.skill) * 35;
    lat = clamp(lat, -half + 4, half - 4);

    const p = T.sample(s + look, _p);
    const tx = p.x + p.rx * lat, tz = p.z + p.rz * lat;
    const dx = tx - b.pos.x, dz = tz - b.pos.z;
    const ang = Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz);
    let steer = clamp(ang * 2.3, -1, 1);

    // ---- speed plan: can the hull turn fast enough for the coming curve?
    const vRel = Math.min(vAbs / 10, 1);
    const maxRate = def.turn * (0.45 + 0.95 * vRel) * (1 - 0.33 * Math.min(vAbs / def.top, 1.2));
    const need = vAbs * Math.abs(kMax);
    let throttle = 1;
    if (need > maxRate * 0.92) throttle = vAbs > 14 ? -0.4 : 0.35;
    else if (need > maxRate * 0.75) throttle = 0.6;
    if (Math.abs(ang) > 1.0 && vAbs > 10) throttle = Math.min(throttle, 0.15);

    // ---- stuck on something? back off and try again
    const lateral = (b.pos.x - p.x) * p.rx + (b.pos.z - p.z) * p.rz;
    if (started && !b.frozen) {
      this.stuckClock += dt;
      if (this.stuckClock > 12) { this.stuckClock = 0; this.stuckCount = 0; }
      if (vAbs < 1.6 && this.reverse <= 0) this.stuck += dt;
      else this.stuck = Math.max(0, this.stuck - dt * 2);
      if (this.stuck > 1.5) {
        this.reverse = 1.4;
        this.stuck = 0;
        this.revSteer = -(Math.sign(ang) || 1);
        this.stuckCount++;
      }
      this.offTrack = Math.abs(lateral) > half + 45 ? this.offTrack + dt : 0;
      if (b.capsized > 1.8 || this.stuckCount >= 3 || this.offTrack > 4) this.wantsRespawn = true;
    }
    if (this.reverse > 0) {
      this.reverse -= dt;
      throttle = -1;
      steer = this.revSteer;
    }

    // ---- nitro on straights
    let straight = true;
    for (let d = 10; d <= 90; d += 10) if (Math.abs(T.curvature(s + d)) > 1 / 240) { straight = false; break; }
    const boost = started && !this.cruise && straight && vAbs > 14 && Math.abs(ang) < 0.25 &&
      (b.boosting || b.nitro > 35 + this.nitroPlan * 45) && this.reverse <= 0;

    if (this.cruise) throttle = Math.min(throttle, 0.55);
    b.throttle = started ? throttle : 0;
    b.steer = steer;
    b.boostWanted = boost;
  }
}
