// Race track (spline) and race rules: gates, laps, positions.
import * as THREE from 'three';
import { clamp } from './util.js';

export class Track {
  constructor(def) {
    const pts = def.points.map(([x, z]) => new THREE.Vector3(x, 0, z));
    const curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal');
    this.length = curve.getLength();
    const N = Math.max(240, Math.round(this.length / 2));
    const sp = curve.getSpacedPoints(N);
    this.n = N;
    this.ds = this.length / N;
    this.width = def.width;
    this.startS = def.startS;
    this.x = new Float32Array(N);
    this.z = new Float32Array(N);
    this.tx = new Float32Array(N);
    this.tz = new Float32Array(N);
    this.k = new Float32Array(N);
    for (let i = 0; i < N; i++) { this.x[i] = sp[i].x; this.z[i] = sp[i].z; }
    for (let i = 0; i < N; i++) {
      const a = (i - 1 + N) % N, b = (i + 1) % N;
      const dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a];
      const l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l; this.tz[i] = dz / l;
    }
    // signed curvature (1/m): negative = right-hand turn, positive = left-hand turn
    const raw = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = (i - 2 + N) % N, b = (i + 2) % N;
      raw[i] = (this.tz[a] * this.tx[b] - this.tx[a] * this.tz[b]) / (4 * this.ds);
    }
    for (let i = 0; i < N; i++) {
      let s = 0;
      for (let j = -3; j <= 3; j++) s += raw[(i + j + N) % N];
      this.k[i] = s / 7;
    }
  }

  wrap(s) {
    const L = this.length;
    return ((s % L) + L) % L;
  }

  /** Point, tangent and right-vector at distance s (metres) along the centre line. */
  sample(s, out = {}) {
    const f = this.wrap(s) / this.ds;
    const i = Math.floor(f) % this.n, j = (i + 1) % this.n, t = f - Math.floor(f);
    out.x = this.x[i] + (this.x[j] - this.x[i]) * t;
    out.z = this.z[i] + (this.z[j] - this.z[i]) * t;
    let tx = this.tx[i] + (this.tx[j] - this.tx[i]) * t;
    let tz = this.tz[i] + (this.tz[j] - this.tz[i]) * t;
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    out.tx = tx; out.tz = tz;
    out.rx = -tz; out.rz = tx;
    out.k = this.k[i] + (this.k[j] - this.k[i]) * t;
    return out;
  }

  curvature(s) {
    const f = this.wrap(s) / this.ds;
    return this.k[Math.floor(f) % this.n];
  }

  /** Closest distance-along-track for a world position. Pass the last result as `hint` to search nearby only. */
  closest(x, z, hint = null, range = 80) {
    const N = this.n;
    let best = 0, bestD = Infinity;
    if (hint == null || !isFinite(hint)) {
      for (let i = 0; i < N; i++) {
        const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
        if (d < bestD) { bestD = d; best = i; }
      }
    } else {
      const c = Math.round(this.wrap(hint) / this.ds);
      const R = Math.ceil(range / this.ds);
      for (let j = -R; j <= R; j++) {
        const i = (((c + j) % N) + N) % N;
        const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
        if (d < bestD) { bestD = d; best = i; }
      }
      if (bestD > range * range) return this.closest(x, z, null);
    }
    const proj = (x - this.x[best]) * this.tx[best] + (z - this.z[best]) * this.tz[best];
    return this.wrap(best * this.ds + clamp(proj, -this.ds, this.ds));
  }

  lateral(x, z, s) {
    const p = this.sample(s, _tmp);
    return (x - p.x) * p.rx + (z - p.z) * p.rz;
  }

  gridSlot(i) {
    const row = Math.floor(i / 2), col = i % 2;
    const p = this.sample(this.startS - 14 - row * 13, {});
    const lat = (col ? 1 : -1) * 7.5;
    return { x: p.x + p.rx * lat, z: p.z + p.rz * lat, yaw: Math.atan2(-p.tx, -p.tz) };
  }
}
const _tmp = {};

export class Race {
  constructor(track, laps, gateCount) {
    this.track = track;
    this.laps = laps;
    this.G = gateCount;
    this.gap = track.length / gateCount;
    this.gates = [];
    for (let i = 0; i < gateCount; i++) {
      const s = track.wrap(track.startS + i * this.gap);
      const p = track.sample(s, {});
      this.gates.push({ i, s, x: p.x, z: p.z, tx: p.tx, tz: p.tz, rx: p.rx, rz: p.rz });
    }
    this.racers = [];
    this.clock = -999;
    this.started = false;
    this.finishedCount = 0;
    this.onGate = null;
    this.onLap = null;
    this.onFinish = null;
  }

  addRacer(o) {
    const r = {
      id: o.id, name: o.name, kind: o.kind, entity: o.entity || null,
      passed: 0, next: 0, s: null, progress: 0,
      finished: false, finishTime: null, lapStart: null, lapTimes: [], bestLap: null,
      prevX: null, prevZ: null, missed: false, wrongWay: 0, slot: o.slot ?? this.racers.length,
    };
    this.racers.push(r);
    return r;
  }

  lapOf(r) {
    return clamp(Math.floor((r.passed - 1) / this.G) + 1, 1, this.laps);
  }

  updateLocal(r, x, z, vx, vz, dt) {
    const T = this.track;
    r.s = T.closest(x, z, r.s);
    if (r.finished) { r.prevX = x; r.prevZ = z; return; }
    if (this.started && r.prevX != null) {
      const g = this.gates[r.next];
      const d0 = (r.prevX - g.x) * g.tx + (r.prevZ - g.z) * g.tz;
      const d1 = (x - g.x) * g.tx + (z - g.z) * g.tz;
      const lat = (x - g.x) * g.rx + (z - g.z) * g.rz;
      const tol = T.width / 2 + (r.kind === 'bot' ? 30 : 7);
      if (d0 < 0 && d1 >= 0 && Math.abs(lat) < tol) this.passGate(r);
      else if (r.kind === 'bot') {
        let ahead = T.wrap(g.s - r.s);
        if (ahead > T.length / 2) ahead -= T.length;
        if (ahead < -12 && ahead > -80) this.passGate(r);
      }
    }
    r.prevX = x; r.prevZ = z;
    const g = this.gates[r.next];
    let ahead = T.wrap(g.s - r.s);
    if (ahead > T.length / 2) ahead -= T.length;
    r.missed = this.started && ahead < -30;
    r.progress = r.passed + clamp(1 - ahead / this.gap, 0, 1);
    const p = T.sample(r.s, _tmp);
    const along = vx * p.tx + vz * p.tz;
    r.wrongWay = this.started && along < -3 ? r.wrongWay + dt : 0;
  }

  passGate(r) {
    r.passed++;
    if (r.next === 0) {
      if (r.passed === 1) r.lapStart = this.clock;
      else {
        const lt = this.clock - r.lapStart;
        r.lapTimes.push(lt);
        r.lapStart = this.clock;
        if (r.bestLap == null || lt < r.bestLap) r.bestLap = lt;
        if (r.passed >= this.laps * this.G + 1) {
          r.finished = true;
          r.finishTime = this.clock;
          this.finishedCount++;
          if (this.onFinish) this.onFinish(r);
        } else if (this.onLap) this.onLap(r);
      }
    }
    r.next = (r.next + 1) % this.G;
    if (this.onGate) this.onGate(r);
  }

  standings() {
    return [...this.racers].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
  }

  /** Where to put a racer back after a crash: just after the last gate it passed. */
  respawnPoint(r) {
    if (r.passed === 0) return this.track.gridSlot(r.slot);
    const g = this.gates[(r.next - 1 + this.G) % this.G];
    const p = this.track.sample(g.s + 8, {});
    return { x: p.x, z: p.z, yaw: Math.atan2(-p.tx, -p.tz) };
  }
}
