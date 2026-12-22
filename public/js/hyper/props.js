// HYPER REALISTIC things people built: start gantry, light gates, buoys, signs, ramps, lighthouse, huts, pier and coins.
// Same places and sizes as in the normal graphics (the physics does not know the difference), but made of real-looking
// parts: aluminium trusses, weathered boards, painted steel, printed cloth, thatch, polished gold.
import * as THREE from 'three';
import { mulberry32, lerp, smoothstep } from '../util.js';
import { bakeSurface } from './gpu.js';
import { lite, hyperize } from './glsl.js';
import { UNDER, UNDER_LITE } from './land.js';
import { LAYER } from './shadow.js';

const V = THREE.Vector3, TAU = Math.PI * 2;
const col = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };

/* ------------------------------------------------------------ surfaces painted from code */

const WOOD = /* glsl */ `
// eight boards side by side, the grain runs along u
void surf(vec2 uv, out vec3 col, out float h, out float rough, out float ao) {
  float y = uv.y * 8.0, id = floor(y), f = y - id;
  vec3 r = h2(vec2(id, 0.0), 3.0), r2 = h2(vec2(id, 1.0), 7.0);
  vec2 q = vec2(uv.x + r.x, uv.y);
  float warp = fbm(q, vec2(3.0, 16.0), 3, 0.5, 11.0);
  vec3 k = cells(q + 0.13, vec2(5.0, 8.0), 0.75, 21.0);
  float knot = (1.0 - smoothstep(0.0, 0.42, k.x)) * step(0.72, k.z);
  float g = gn(vec2(q.x * 4.0, (q.y + warp * 0.010 + knot * 0.02) * 96.0), vec2(4.0, 96.0), 5.0) * 0.55 + gn(vec2(q.x * 9.0, q.y * 256.0), vec2(9.0, 256.0), 6.0) * 0.45;
  float ring = 0.5 + 0.5 * sin(k.x * 46.0);
  float crack = smoothstep(0.62, 0.80, gn(vec2(q.x * 3.0, q.y * 72.0), vec2(3.0, 72.0), 31.0));
  float edge = smoothstep(0.0, 0.045, f) * (1.0 - smoothstep(0.955, 1.0, f)), round_ = smoothstep(0.0, 0.16, f) * (1.0 - smoothstep(0.84, 1.0, f));
  h = 0.30 + 0.34 * edge + 0.10 * round_ + g * 0.13 - crack * 0.18 - knot * 0.05;
  vec3 a = vec3(0.115, 0.082, 0.054), b = vec3(0.335, 0.268, 0.198), grey = vec3(0.300, 0.285, 0.262);
  col = mix(a, b, clamp(0.5 + g * 0.75 + (r.y - 0.5) * 0.5, 0.0, 1.0));
  col = mix(col, grey * (0.65 + 0.6 * (0.5 + g)), 0.35 + 0.45 * r2.x);
  col = mix(col, vec3(0.085, 0.052, 0.030) * (0.7 + 0.6 * ring), knot * 0.8);
  col *= (1.0 - crack * 0.65) * mix(0.18, 1.0, edge);
  // two nails at each beam
  vec2 np = vec2(fract(uv.x * 2.0 + 0.25) - 0.5, min(abs(f - 0.22), abs(f - 0.78))) * vec2(0.8, 0.2);
  float nail = 1.0 - smoothstep(0.0040, 0.0055, length(np)), stain = exp(-length(np * vec2(0.35, 1.0)) * 110.0);
  col = mix(col, vec3(0.045, 0.032, 0.026), stain * 0.55); col = mix(col, vec3(0.16, 0.13, 0.11), nail);
  h = mix(h, 0.62, nail);
  ao = clamp(edge * 0.75 + 0.25 - crack * 0.4, 0.05, 1.0);
  rough = 0.86 - nail * 0.4;
}`;

const THATCH = /* glsl */ `
void surf(vec2 uv, out vec3 col, out float h, out float rough, out float ao) {
  // rows of dry palm leaves hanging over each other
  float jag = vn(uv * vec2(46.0, 1.0), vec2(46.0, 1.0), 3.0) * 0.20 + vn(uv * vec2(130.0, 1.0), vec2(130.0, 1.0), 8.0) * 0.13;
  float y = uv.y * 4.0 + jag, row = floor(y), f = y - row;
  vec2 q = uv + h2(vec2(mod(row, 4.0), 0.0), 9.0).xy;
  float lean = fbm(q, vec2(9.0, 4.0), 2, 0.5, 5.0) * 0.03;
  float s1 = vn(vec2((q.x + lean) * 90.0, q.y * 6.0), vec2(90.0, 6.0), 1.0), s2 = vn(vec2((q.x + lean * 1.7) * 230.0, q.y * 9.0), vec2(230.0, 9.0), 2.0);
  float s = s1 * 0.55 + s2 * 0.45;
  h = clamp(0.20 + (1.0 - f) * 0.42 + s * 0.40, 0.0, 1.0);
  col = mix(vec3(0.085, 0.062, 0.038), vec3(0.430, 0.330, 0.195), clamp(s * 1.25 - 0.1, 0.0, 1.0));
  col = mix(col, vec3(0.225, 0.205, 0.175) * (0.6 + s), 0.45 * vn(uv * 5.0, vec2(5.0), 14.0));
  col *= mix(0.35, 1.0, smoothstep(1.0, 0.72, f));
  ao = clamp(0.25 + s * 0.7, 0.0, 1.0) * mix(0.35, 1.0, smoothstep(1.0, 0.70, f));
  rough = 0.94;
}`;

// red: wear, green: blotches of dirt, blue: streaks that ran down; the bump is a slightly uneven coat of paint
const GRUNGE = /* glsl */ `
void surf(vec2 uv, out vec3 col, out float h, out float rough, out float ao) {
  float a = 0.5 + 0.5 * fbm(uv, vec2(5.0), 6, 0.58, 1.0), b = 0.5 + 0.5 * fbm(uv, vec2(3.0), 6, 0.6, 21.0);
  float st = 0.5 + 0.5 * fbm(uv, vec2(26.0, 2.0), 5, 0.6, 41.0);
  float fine = 0.5 + 0.5 * fbm(uv + a * 0.03, vec2(37.0), 3, 0.5, 61.0);
  float scr = 0.0;
  for (int i = 0; i < 3; i++) {
    float t = float(i);
    vec2 q = uv * vec2(7.0 + t * 4.0, 7.0 + t * 4.0); float ang = mod(t * 1.7, 3.1);
    vec3 c = cells(uv, vec2(7.0 + t * 4.0), 0.9, 70.0 + t);
    float line = abs(sin((uv.x * floor(cos(ang) * 40.0 + 0.5) + uv.y * floor(sin(ang) * 40.0 + 0.5)) * 6.2831853 + c.z * 40.0));
    scr = max(scr, (1.0 - smoothstep(0.0, 0.05, line)) * step(0.80, c.z) * (1.0 - smoothstep(0.2, 0.45, c.x)));
  }
  col = vec3(clamp(a * 0.75 + fine * 0.25 - scr * 0.35, 0.0, 1.0), clamp((b - 0.28) * 1.7, 0.0, 1.0), clamp((st - 0.3) * 1.9, 0.0, 1.0));
  h = 0.5 + (fine - 0.5) * 0.10 + (a - 0.5) * 0.6 - scr * 0.06;
  rough = 0.5; ao = 1.0;
}`;

/* ------------------------------------------------------------ shapes: plain lists of points, joined per material */

const shape = () => ({ p: [], n: [], u: [], i: [] });
const put = (g, p, n, u) => { g.p.push(p[0], p[1], p[2]); g.n.push(n[0], n[1], n[2]); g.u.push(u[0], u[1]); return g.p.length / 3 - 1; };
/** A triangle, turned so that it faces the way its corners' normals point. */
const tri = (g, a, b, c) => {
  const P = g.p, N = g.n, A = a * 3, B = b * 3, C = c * 3;
  const ux = P[B] - P[A], uy = P[B + 1] - P[A + 1], uz = P[B + 2] - P[A + 2], vx = P[C] - P[A], vy = P[C + 1] - P[A + 1], vz = P[C + 2] - P[A + 2];
  const d = (uy * vz - uz * vy) * (N[A] + N[B] + N[C]) + (uz * vx - ux * vz) * (N[A + 1] + N[B + 1] + N[C + 1]) + (ux * vy - uy * vx) * (N[A + 2] + N[B + 2] + N[C + 2]);
  if (d >= 0) g.i.push(a, b, c); else g.i.push(a, c, b);
};
const quad = (g, a, b, c, d) => { tri(g, a, b, c); tri(g, a, c, d); };

/** A box whose edges are slightly rounded, so they catch the light. grain: the axis the wood grain follows (0 x, 1 y, 2 z). */
function box(w, h, d, b = 0.015, grain = 0, board = -1) {
  const g = shape(), s = [w / 2, h / 2, d / 2], id = {};
  b = Math.min(b, w * 0.3, h * 0.3, d * 0.3);
  const S = [-1, 1];
  for (const x of S) for (const y of S) for (const z of S) for (let a = 0; a < 3; a++) {
    const sg = [x, y, z], p = sg.map((q, k) => q * (s[k] - (k === a ? 0 : b))), n = [0, 0, 0];
    n[a] = sg[a];
    const o = [0, 1, 2].filter((k) => k !== a), along = o.includes(grain) ? grain : o[0], across = o.find((k) => k !== along);
    // a board keeps inside one of the eight painted boards of the wood picture (0.2 m each)
    const v = board >= 0 ? (board + 0.5 + (p[across] / (2 * s[across])) * 0.94) * 0.2 : p[across];
    id[`${x}${y}${z}${a}`] = put(g, p, n, [p[along] + board * 0.37, v]);
  }
  const at = (x, y, z, a) => id[`${x}${y}${z}${a}`];
  for (const q of S) {
    quad(g, at(q, -1, -1, 0), at(q, 1, -1, 0), at(q, 1, 1, 0), at(q, -1, 1, 0));
    quad(g, at(-1, q, -1, 1), at(1, q, -1, 1), at(1, q, 1, 1), at(-1, q, 1, 1));
    quad(g, at(-1, -1, q, 2), at(1, -1, q, 2), at(1, 1, q, 2), at(-1, 1, q, 2));
    for (const r of S) {
      quad(g, at(q, r, -1, 0), at(q, r, 1, 0), at(q, r, 1, 1), at(q, r, -1, 1));
      quad(g, at(q, -1, r, 0), at(q, 1, r, 0), at(q, 1, r, 2), at(q, -1, r, 2));
      quad(g, at(-1, q, r, 1), at(1, q, r, 1), at(1, q, r, 2), at(-1, q, r, 2));
      for (const t of S) tri(g, at(q, r, t, 0), at(q, r, t, 1), at(q, r, t, 2));
    }
  }
  return g;
}

/** Turned shape. prof: [radius, height, 1 = sharp edge here] from bottom to top. */
function lathe(prof, seg = 24, a0 = 0, a1 = TAU) {
  const g = shape(), rows = [], R0 = Math.max(0.3, Math.round(Math.max(...prof.map((q) => q[0])) * 10) / 10);
  let len = 0;
  for (let j = 0; j < prof.length; j++) {
    const q = prof[j], a = prof[j - 1], b = prof[j + 1];
    if (a) len += Math.hypot(q[0] - a[0], q[1] - a[1]);
    const nrm = (c, d) => [d[1] - c[1], c[0] - d[0]];       // as long as the part it belongs to: long parts decide how a shared edge is lit
    const n0 = a && nrm(a, q), n1 = b && nrm(q, b);
    const ns = !n0 ? [n1] : !n1 ? [n0] : q[2] ? [n0, n1] : [[n0[0] + n1[0], n0[1] + n1[1]]];
    ns.forEach((n, k) => {
      const row = [], l = Math.hypot(n[0], n[1]) || 1;
      for (let i = 0; i <= seg; i++) {
        const t = a0 + ((a1 - a0) * i) / seg, c = Math.cos(t), s = Math.sin(t);
        row.push(put(g, [q[0] * c, q[1], q[0] * s], [(n[0] / l) * c, n[1] / l, (n[0] / l) * s], [t * R0, len]));
      }
      if (rows.length && (k === 0)) rows.push({ row, join: true }); else rows.push({ row, join: false });
    });
  }
  for (let j = 1; j < rows.length; j++) if (rows[j].join) for (let i = 0; i < seg; i++) quad(g, rows[j - 1].row[i], rows[j - 1].row[i + 1], rows[j].row[i + 1], rows[j].row[i]);
  return g;
}

/** Round bar along a line of points. */
function rod(pts, r, seg = 7, caps = false) {
  const g = shape(), T = new V(), X = new V(), Y = new V(), P = pts.map((p) => new V(...p)), up = new V();
  let len = 0, last = null;
  P.forEach((p, j) => {
    T.copy(P[Math.min(j + 1, P.length - 1)]).sub(P[Math.max(j - 1, 0)]).normalize();
    up.set(0, 1, 0); if (Math.abs(T.y) > 0.9) up.set(1, 0, 0);
    X.crossVectors(up, T).normalize(); Y.crossVectors(T, X);
    if (j) len += p.distanceTo(P[j - 1]);
    const rr = Array.isArray(r) ? r[j] : r, row = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * TAU, c = Math.cos(a), s = Math.sin(a), n = [X.x * c + Y.x * s, X.y * c + Y.y * s, X.z * c + Y.z * s];
      row.push(put(g, [p.x + n[0] * rr, p.y + n[1] * rr, p.z + n[2] * rr], n, [len, (i / seg) * 0.19]));
    }
    if (last) for (let i = 0; i < seg; i++) quad(g, last[i], last[i + 1], row[i + 1], row[i]);
    if (caps && (j === 0 || j === P.length - 1)) {
      const n = [T.x * (j ? 1 : -1), T.y * (j ? 1 : -1), T.z * (j ? 1 : -1)], c = put(g, [p.x, p.y, p.z], n, [0, 0]), ring = [];
      for (let i = 0; i <= seg; i++) ring.push(put(g, [g.p[row[i] * 3], g.p[row[i] * 3 + 1], g.p[row[i] * 3 + 2]], n, [Math.cos((i / seg) * TAU) * rr, Math.sin((i / seg) * TAU) * rr]));
      for (let i = 0; i < seg; i++) tri(g, c, ring[i], ring[i + 1]);
    }
    last = row;
  });
  return g;
}

/** Flat or bent sheet: f(u, v) gives [x, y, z]; both sides show. */
function sheet(nx, ny, f, uv = (u, v) => [u, v]) {
  const g = shape(), A = new V(), B = new V(), C = new V();
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const u = i / nx, v = j / ny, e = 0.01, p = f(u, v), a = f(Math.min(1, u + e), v), b = f(Math.max(0, u - e), v), c = f(u, Math.min(1, v + e)), d = f(u, Math.max(0, v - e));
    A.set(a[0] - b[0], a[1] - b[1], a[2] - b[2]); B.set(c[0] - d[0], c[1] - d[1], c[2] - d[2]); C.crossVectors(A, B).normalize();
    put(g, p, [C.x, C.y, C.z], uv(u, v));
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i; quad(g, a, a + 1, a + nx + 2, a + nx + 1); }
  return g;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new V(), _s = new V(), _n = new V(), _fr = new THREE.Frustum();

/** Collects parts and gives back one mesh per material. */
class Kit {
  constructor() { this.b = new Map(); this.base = new THREE.Matrix4(); }
  /** o: { x, y, z, rx, ry, rz, s, c: colour, a: openness 0..1 (or cloth: how much it waves), f: function (point) => [colour, openness] } */
  add(mat, g, o = {}) {
    let b = this.b.get(mat);
    if (!b) this.b.set(mat, (b = { p: [], n: [], u: [], c: [], i: [] }));
    const s = o.s ?? 1;
    _m.compose(_p.set(o.x || 0, o.y || 0, o.z || 0), _q.setFromEuler(_e.set(o.rx || 0, o.ry || 0, o.rz || 0, 'YXZ')), Array.isArray(s) ? _s.set(...s) : _s.set(s, s, s)).premultiply(this.base);
    const v0 = b.p.length / 3, c = o.c || [1, 1, 1], a = o.a ?? 1;
    for (let i = 0; i < g.p.length; i += 3) {
      const raw = [g.p[i], g.p[i + 1], g.p[i + 2]];
      _p.set(...raw).applyMatrix4(_m);
      _n.set(g.n[i], g.n[i + 1], g.n[i + 2]).transformDirection(_m);
      b.p.push(_p.x, _p.y, _p.z);
      b.n.push(_n.x, _n.y, _n.z);
      const k = i / 3, e = o.f ? o.f(raw, [g.u[k * 2], g.u[k * 2 + 1]]) : null, cc = (e && e[0]) || c;
      b.u.push(g.u[k * 2] + (o.uo || 0), g.u[k * 2 + 1] + (o.vo || 0));
      b.c.push(cc[0], cc[1], cc[2], e && e[1] != null ? e[1] : a);
    }
    for (const i of g.i) b.i.push(v0 + i);
    return this;
  }
  /** Everything added inside f is moved together. */
  at(x, y, z, ry, f) {
    const old = this.base.clone();
    this.base.multiply(new THREE.Matrix4().makeRotationY(ry || 0).setPosition(x, y, z));
    f(this);
    this.base.copy(old);
    return this;
  }
  done() {
    return [...this.b].map(([mat, b]) => {
      const g = new THREE.BufferGeometry(), A = (a, n) => new THREE.BufferAttribute(new Float32Array(a), n);
      g.setAttribute('position', A(b.p, 3)); g.setAttribute('normal', A(b.n, 3)); g.setAttribute('aU', A(b.u, 2)); g.setAttribute('aC', A(b.c, 4));
      g.setIndex(b.i);
      g.computeBoundingSphere();
      g.userData.keep = true;
      return [g, mat];
    });
  }
}

/**
 * Many copies of one thing (buoys, coins). The game moves all of them every frame, as if this were one InstancedMesh; before
 * drawing, the ones in view are sorted into a detailed version for near ones and a simple one for far ones.
 */
class Crowd extends THREE.Group {
  /** r: how big one is; levels: [{ geo, mat, to: metres }] */
  constructor(n, r, levels) {
    super();
    this.n = n;
    this.r = r;
    this.m = new Float32Array(n * 16);
    this.c = null;
    this.instanceMatrix = { needsUpdate: false };
    this.levels = levels.map(({ geo, mat, to }, k) => {
      const im = new THREE.InstancedMesh(geo, mat, n);
      im.count = 0;
      im.frustumCulled = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.userData.own = true; // picks its own drawing steps
      im.layers.enable(LAYER.MIRROR);
      if (k === 0) im.layers.enable(LAYER.SHADOW);
      this.add(im);
      return { im, to, n: 0 };
    });
  }

  setMatrixAt(i, m) {
    const e = m.elements, a = this.m, o = i * 16;
    for (let j = 0; j < 16; j++) a[o + j] = e[j];
  }

  setColorAt(i, c) {
    if (!this.c) {
      this.c = new Float32Array(this.n * 3).fill(1);
      for (const l of this.levels) l.im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    }
    c.toArray(this.c, i * 3);
  }

  /** hide: { x, z, r } = nothing is drawn in this circle */
  arrange(cam, planes, hide) {
    const M = this.m, C = this.c, L = this.levels, max = L[L.length - 1].to;
    for (const l of L) l.n = 0;
    for (let i = 0; i < this.n; i++) {
      const o = i * 16, x = M[o + 12], y = M[o + 13], z = M[o + 14], d = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
      if (d > max || Math.abs(M[o + 5]) < 0.01) continue; // (a coin that was just collected is shrunk to nothing)
      if (hide && Math.hypot(x - hide.x, z - hide.z) < hide.r) continue;
      if (d > 26) { // near ones may still cast their shadow into the picture
        let out = false; // only left and right count: the mirror image in the water may show what is above the picture
        for (let k = 0; k < 2 && !out; k++) { const p = planes[k]; out = p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < -this.r; }
        if (out) continue;
      }
      let l = L[0];
      for (let k = 0; d > l.to; k++) l = L[k + 1];
      const a = l.im.instanceMatrix.array, b = l.n * 16;
      for (let j = 0; j < 16; j++) a[b + j] = M[o + j];
      if (C) l.im.instanceColor.array.set([C[i * 3], C[i * 3 + 1], C[i * 3 + 2]], l.n * 3);
      l.n++;
    }
    for (const { im, n } of L) {
      im.count = n;
      im.visible = n > 0;
      for (const [t, k] of [[im.instanceMatrix, 16], [im.instanceColor, 3]]) if (t && n) { t.clearUpdateRanges(); t.addUpdateRange(0, n * k); t.needsUpdate = true; }
    }
  }
}

/** Square lattice mast or beam along +y (h metres), side w. */
function truss(k, mat, h, w, bays, r, c, o = {}) {
  const e = w / 2, sides = o.sides || 4, pts = [];
  for (let i = 0; i < sides; i++) { const a = (i / sides) * TAU + (o.turn ?? Math.PI / 4), q = sides === 4 ? e * Math.SQRT2 : e; pts.push([Math.cos(a) * q, Math.sin(a) * q]); }
  for (const [x, z] of pts) k.add(mat, rod([[x, 0, z], [x, h, z]], r, 8), { c });
  for (let i = 0; i < sides; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % sides];
    for (let j = 0; j <= bays; j++) {
      const y = (h * j) / bays;
      if (j % 2 === 0 || o.rings) k.add(mat, rod([[ax, y, az], [bx, y, bz]], r * 0.5, 5), { c });
      if (j < bays) { const y1 = (h * (j + 1)) / bays, f = (j + i) % 2; k.add(mat, rod([[f ? bx : ax, y, f ? bz : az], [f ? ax : bx, y1, f ? az : bz]], r * 0.45, 5), { c }); }
    }
  }
}

function print(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
const FONT = 'Anton, Impact, "Arial Narrow", sans-serif';

/* ------------------------------------------------------------ materials */

const PV = {
  vpars: 'attribute vec2 aU; attribute vec4 aC; varying vec2 vU; varying vec4 vC; varying vec3 vLoc;',
  vend: 'vU = aU; vC = aC; vLoc = position;\n#ifdef USE_INSTANCING_COLOR\nvC.rgb *= mix(vec3(1.0), instanceColor, step(aC.a, 1.5));\n#endif\n',
};
const PF = /* glsl */ `
varying vec2 vU; varying vec4 vC; varying vec3 vLoc;
uniform sampler2D tGr, tGrN;
vec3 bumpN(vec3 N, vec2 b, vec2 uv) {
  vec3 dx = dFdx(vHW), dy = dFdy(vHW); vec2 ux = dFdx(uv), uy = dFdy(uv);
  vec3 p2 = cross(dy, N), p1 = cross(N, dx), T = p2 * ux.x + p1 * uy.x, B = p2 * ux.y + p1 * uy.y;
  return normalize(N + (T * b.x + B * b.y) * inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-12)));
}
`;
// what the sea does to everything that stands in it: slime at the waterline, dark and shiny where it is wet, a crust of salt above
const SEA = /* glsl */ `
{
  float wl = LEVEL - 0.09 * sin(uTW * 1.1 + vHW.x * 0.23 + vHW.z * 0.17) + (g1.g - 0.5) * 0.24;
  col = mix(col, vec3(0.62, 0.60, 0.56), smoothstep(0.50, 0.9, g2.g) * (1.0 - smoothstep(0.7, 1.7, wl)) * 0.30 * (1.0 - gM));
  float slime = 1.0 - smoothstep(-0.02, 0.26, wl);
  col = mix(col, vec3(0.040, 0.046, 0.016) * (0.5 + g2.r), slime * 0.8);
  gM *= 1.0 - slime;
  float wet = 1.0 - smoothstep(0.10, 0.55, wl);
  col *= mix(1.0, 0.66, wet);
  gR = mix(gR, 0.14, wet * 0.85);
  hU = smoothstep(0.02, -0.22, vHW.y);
}
`;

export class Props {
  constructor(gpu, q) {
    this.q = q;
    const t = q.tex, T = (this.tex = {
      wood: bakeSurface(gpu, t, WOOD, { relief: 0.022, aniso: 8 }),
      thatch: bakeSurface(gpu, t / 2, THATCH, { relief: 0.05, aniso: 8 }),
      grunge: bakeSurface(gpu, t, GRUNGE, { relief: 0.008, aniso: 8 }),
    });
    const u = (x) => ({ value: x }), base = { tGr: u(T.grunge.col), tGrN: u(T.grunge.nrm) }, seaY = (y) => SEA.replace('LEVEL', y);
    const G = 'vec4 g1 = texture2D(tGr, vU * 0.45), g2 = texture2D(tGr, vU * 1.9 + 0.37); vec3 N0 = gN, col = vC.rgb;';
    const mk = (o) => lite({ shadow: 'sunSeen', wet: true, metal: true, ...PV, light: UNDER_LITE, ...o, uniforms: { ...base, ...o.uniforms }, pars: `${PF}${UNDER}${o.pars || ''}` });
    // paint, gelcoat, plastic
    const paint = (rust, gloss, level = 'vHW.y') => mk({
      color: /* glsl */ `${G}
        col *= mix(0.80, 1.08, g1.r);
        float dirt = smoothstep(0.35, 0.95, g1.g * 0.55 + texture2D(tGr, vU * vec2(1.2, 0.22)).b * 0.55);
        col = mix(col, col * vec3(0.52, 0.45, 0.36), dirt * 0.50);
        gR = ${gloss.toFixed(2)} + 0.26 * g1.g + 0.12 * g2.r;
        ${rust ? `{ float ch = smoothstep(${(0.86 - rust * 0.12).toFixed(2)}, ${(0.90 - rust * 0.12).toFixed(2)}, g2.g * 0.55 + g1.g * 0.50); col = mix(col, vec3(0.17, 0.066, 0.026) * (0.5 + g2.r), ch * 0.9); gR = mix(gR, 0.9, ch);
          col = mix(col, vec3(0.26, 0.12, 0.05), smoothstep(0.60, 1.0, texture2D(tGr, vU * vec2(0.8, 0.10) + 0.6).b * g1.g * 1.7) * 0.40); }` : ''}
        gN = bumpN(N0, (texture2D(tGrN, vU * 0.8).xy * 2.0 - 1.0) * 0.30, vU);
        hAO = min(vC.a, 1.0);
        ${seaY(level)}
        diffuseColor.rgb = col;`,
    });
    this.paint = paint(0, 0.26);
    this.steel = paint(0.6, 0.34);
    this.plaster = mk({
      color: /* glsl */ `${G}
        vec4 b1 = texture2D(tGrN, vU * 0.55), b2 = texture2D(tGrN, vU * 2.7);
        col *= mix(0.78, 1.06, g1.r);
        float run = texture2D(tGr, vU * vec2(0.9, 0.13) + 0.21).b;
        col = mix(col, col * vec3(0.58, 0.50, 0.40), smoothstep(0.30, 0.95, run * 0.65 + g1.g * 0.45) * 0.62);
        float off = smoothstep(0.80, 0.835, g2.g * 0.42 + g1.g * 0.62);          // flaked-off paint shows the plaster below
        col = mix(col, vec3(0.42, 0.37, 0.31) * (0.7 + 0.5 * g2.r), off * 0.85);
        col = mix(col, vec3(0.055, 0.062, 0.028), smoothstep(2.4, 0.2, vLoc.y) * smoothstep(0.45, 0.9, g1.g + g2.r * 0.3) * 0.6);   // moss near the ground
        gR = 0.72 + 0.2 * g1.g;
        gN = bumpN(N0, (b1.xy * 2.0 - 1.0) * 0.55 + (b2.xy * 2.0 - 1.0) * 0.5, vU);
        hAO = min(vC.a, 1.0);
        diffuseColor.rgb = col;`,
    });
    this.metal = mk({
      color: /* glsl */ `${G}
        gM = 1.0;
        col *= mix(0.62, 1.05, g1.r) * mix(1.0, 0.72, smoothstep(0.55, 0.95, g1.g));
        gR = 0.27 + 0.30 * g1.g + 0.15 * g2.r;
        gN = bumpN(N0, (texture2D(tGrN, vU * 2.0).xy * 2.0 - 1.0) * 0.25, vU);
        hAO = min(vC.a, 1.0);
        ${seaY('vHW.y')}
        diffuseColor.rgb = col;`,
    });
    const wood = { tWd: u(T.wood.col), tWdN: u(T.wood.nrm) };
    const woodC = (extra) => /* glsl */ `${G}
        vec4 wc = texture2D(tWd, vU / 1.6), wn = texture2D(tWdN, vU / 1.6);
        col = wc.rgb * vC.rgb * mix(0.70, 1.18, g1.r);
        gR = wn.b; hAO = wn.a * min(vC.a, 1.0);
        gN = bumpN(N0, (wn.xy * 2.0 - 1.0) * 1.3, vU);
        ${extra}
        ${seaY('vHW.y')}
        diffuseColor.rgb = col;`;
    this.wood = mk({ uniforms: wood, pars: 'uniform sampler2D tWd, tWdN;', color: woodC('') });
    // ramp deck: arrows and a red-white edge, painted long ago and worn by hundreds of hulls (vC.rg: metres across and along, b: half width)
    this.deck = mk({
      uniforms: wood, pars: 'uniform sampler2D tWd, tWdN;',
      color: woodC('').replace('vC.rgb * mix(0.70', 'mix(0.70').replace('gR = wn.b;', /* glsl */ `
        vec2 dk = vC.rg; float hw = vC.b, ax = abs(dk.x);
        float ch = dk.y * 0.42 + ax * 0.62 + 0.1, arrow = step(0.52, fract(ch)) * (1.0 - step(hw * 0.62, ax));
        float rim = step(hw - 0.42, ax), stripe = step(0.5, fract(dk.y * 0.62));
        float worn = smoothstep(0.30, 0.62, g1.r * 0.55 + g2.r * 0.35 + wc.a * 0.35 - 0.10 * (1.0 - smoothstep(0.5, 2.2, ax)));
        col = mix(col, vec3(0.70, 0.67, 0.60) * mix(0.7, 1.05, g1.r), arrow * worn * 0.88);
        col = mix(col, mix(vec3(0.68, 0.65, 0.58), vec3(0.50, 0.035, 0.022), stripe) * mix(0.7, 1.05, g1.r), rim * worn * 0.92);
        gR = mix(wn.b, 0.5, max(arrow, rim) * worn);
        float splash = 1.0 - smoothstep(1.2, 3.4, vHW.y + (g1.g - 0.5) * 2.0);                         // spray keeps the boards wet
        col *= mix(1.0, 0.62, splash); gR = mix(gR, 0.24, splash * 0.7);`),
    });
    this.thatch = mk({
      side: THREE.DoubleSide, uniforms: { tTh: u(T.thatch.col), tThN: u(T.thatch.nrm) }, pars: 'uniform sampler2D tTh, tThN;',
      color: /* glsl */ `${G}
        vec4 wc = texture2D(tTh, vU / 1.3), wn = texture2D(tThN, vU / 1.3);
        if (!gl_FrontFacing) N0 = -N0;
        col = wc.rgb * vC.rgb * mix(0.72, 1.2, g1.r); gR = 0.95; hAO = wn.a * min(vC.a, 1.0);
        gN = bumpN(N0, (wn.xy * 2.0 - 1.0) * 1.5, vU);
        diffuseColor.rgb = col;`,
    });
    const cloth = (map) => mk({
      side: THREE.DoubleSide, uniforms: { tMap: u(map) }, pars: 'uniform sampler2D tMap;',
      vert: '{ float t = uHT * 2.6 + position.x * 0.9 + position.z * 1.1 + position.y * 0.6; transformed += normal * aC.w * (sin(t) * 0.6 + sin(t * 2.3 + position.y * 2.1) * 0.3 + sin(t * 4.1 + position.x * 3.0) * 0.12); }',
      color: /* glsl */ `${G}
        vec2 q = vU; if (!gl_FrontFacing) { N0 = -N0; q.x = 1.0 - q.x; }
        col = texture2D(tMap, q).rgb * vC.rgb * mix(0.86, 1.04, texture2D(tGr, vHW.xy * 0.33 + vHW.z * 0.21).r);
        vec2 f = vec2(ln(vHW.xy * vec2(0.9, 2.2) + vHW.z + vec2(uHT * 0.5, 0.0)), ln(vHW.xy * vec2(1.3, 1.0) + 40.0 + vHW.z)) - 0.5;
        gN = normalize(N0 + vec3(f.x, f.y, f.x) * 0.35);
        gR = 0.72; hAO = 1.0; diffuseColor.rgb = col;`,
      back: 'c += sunC * diffuseColor.rgb * max(-dot(gN, L), 0.0) * 0.10;',
    });
    this.maps = {
      banner: print(q.tex * 4, q.tex / 2, (c, w, h) => {
        const g = c.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, '#0f3276'); g.addColorStop(0.55, '#0a2256'); g.addColorStop(1, '#06163a');
        c.fillStyle = g; c.fillRect(0, 0, w, h);
        c.fillStyle = 'rgba(56,190,230,.16)';
        for (let i = -4; i < 40; i++) { c.beginPath(); c.moveTo(i * h * 0.6, h); c.lineTo(i * h * 0.6 + h * 0.8, 0); c.lineTo(i * h * 0.6 + h * 1.0, 0); c.lineTo(i * h * 0.6 + h * 0.2, h); c.fill(); }
        const s = h / 8, e = s * 6;
        for (let y = 0; y < h; y += s) for (let x = 0; x < e; x += s) { c.fillStyle = ((x + y) / s) % 2 < 1 ? '#f3f1ea' : '#0d1017'; c.fillRect(x, y, s, s); c.fillRect(w - e + x, y, s, s); }
        c.fillStyle = '#e94b25'; c.fillRect(e, h * 0.90, w - 2 * e, h * 0.05);
        c.textAlign = 'center'; c.textBaseline = 'middle';
        c.font = `400 ${h * 0.70}px ${FONT}`;
        c.fillStyle = 'rgba(0,0,0,.45)'; c.fillText('SUNWAKE CUP', w / 2 + h * 0.02, h * 0.50);
        c.fillStyle = '#ffc93c'; c.fillText('SUNWAKE CUP', w / 2, h * 0.47);
        c.font = `400 ${h * 0.24}px ${FONT}`; c.fillStyle = '#f3f1ea';
        c.fillText('START', w * 0.215, h * 0.47); c.fillText('FINISH', w * 0.785, h * 0.47);
      }),
      tall: print(q.tex / 4, q.tex * 2, (c, w, h) => {
        const g = c.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, '#e94b25'); g.addColorStop(0.35, '#c22f1c'); g.addColorStop(0.36, '#0f3276'); g.addColorStop(1, '#06163a');
        c.fillStyle = g; c.fillRect(0, 0, w, h);
        c.save(); c.translate(w * 0.52, h * 0.60); c.rotate(-Math.PI / 2); c.textAlign = 'center'; c.textBaseline = 'middle';
        c.font = `400 ${w * 0.78}px ${FONT}`; c.fillStyle = '#f6f3ea'; c.fillText('SUNWAKE', 0, 0); c.restore();
        c.fillStyle = '#ffc93c'; c.beginPath(); c.arc(w / 2, h * 0.16, w * 0.26, Math.PI, 0); c.fill();
        c.strokeStyle = '#f6f3ea'; c.lineWidth = w * 0.045;
        for (let i = 0; i < 3; i++) { c.beginPath(); for (let x = 0; x <= 20; x++) c.lineTo(w * 0.16 + (x / 20) * w * 0.68, h * (0.182 + i * 0.022) + Math.sin(x * 0.95) * h * 0.005); c.stroke(); }
        const s = w / 6; for (let y = 0; y < 3; y++) for (let x = 0; x < 6; x++) { c.fillStyle = (x + y) % 2 ? '#0d1017' : '#f3f1ea'; c.fillRect(x * s, h - (y + 1) * s, s, s); }
      }),
      chevron: print(q.tex, Math.round(q.tex * 0.375), (c, w, h) => {
        c.fillStyle = '#f2b705'; c.fillRect(0, 0, w, h);
        c.strokeStyle = '#14151a'; c.lineWidth = h * 0.045; c.strokeRect(h * 0.045, h * 0.045, w - h * 0.09, h - h * 0.09);
        c.fillStyle = '#14151a';
        for (let i = 0; i < 3; i++) {
          const x = w * (0.135 + i * 0.255), a = h * 0.16, b = h * 0.84, d = h * 0.34, k = h * 0.30;
          c.beginPath(); c.moveTo(x, a); c.lineTo(x + d, h / 2); c.lineTo(x, b); c.lineTo(x + k, b); c.lineTo(x + d + k, h / 2); c.lineTo(x + k, a); c.closePath(); c.fill();
        }
      }),
      flag: print(256, 160, (c, w, h) => {
        const g = c.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#ff7a3a'); g.addColorStop(1, '#e8322d');
        c.fillStyle = g; c.fillRect(0, 0, w, h); c.fillStyle = '#ffd25a'; c.beginPath(); c.arc(w * 0.45, h * 0.56, h * 0.27, Math.PI, 0); c.fill();
        c.strokeStyle = '#fff6e6'; c.lineWidth = 9; for (let i = 0; i < 2; i++) { c.beginPath(); for (let x = 0; x <= 20; x++) c.lineTo(w * 0.2 + x * w * 0.025, h * (0.66 + i * 0.12) + Math.sin(x * 0.9) * 4); c.stroke(); }
      }),
      checker: print(256, 160, (c, w, h) => { for (let y = 0; y < 5; y++) for (let x = 0; x < 8; x++) { c.fillStyle = (x + y) % 2 ? '#14161c' : '#f4f2ec'; c.fillRect((x * w) / 8, (y * h) / 5, w / 8 + 1, h / 5 + 1); } }),
    };
    this.cloths = Object.fromEntries(Object.entries(this.maps).filter(([k]) => k !== 'chevron').map(([k, m]) => [k, cloth(m)]));
    // reflecting foil on a metal board
    this.sign = mk({ uniforms: { tMap: u(this.maps.chevron) }, pars: 'uniform sampler2D tMap;', color: /* glsl */ `${G}
      col = texture2D(tMap, vU).rgb * mix(0.80, 1.05, texture2D(tGr, vU * vec2(1.9, 0.7)).r);
      gR = 0.30 + 0.25 * g1.g; hAO = 1.0; gE = col * 0.10; diffuseColor.rgb = col;` });
    this.glass = mk({ color: `${G} col = vec3(0.012, 0.016, 0.020); gR = 0.06; hAO = 1.0; diffuseColor.rgb = col;` });
    this.lens = mk({ color: `${G} col = vec3(0.10, 0.125, 0.12); gR = 0.05; hAO = 1.0; gE = vec3(1.5, 1.05, 0.55) * (0.25 + 0.75 * g2.r); diffuseColor.rgb = col;` });
    this.bulb = this.light('#ffe2ae', 9);
    this.amber = this.light('#ff8a12', 2.6);
    this.redLamp = this.light('#ff2a16', 5);

    // buoys: moulded plastic, coloured per buoy (aC.a above 1.5 = keeps its own colour: 2 foil band, 3 lamp)
    this.buoyM = mk({ color: /* glsl */ `${G}
      float kind = vC.a;
      col *= mix(0.80, 1.05, g1.r); col = mix(col, col * vec3(0.55, 0.48, 0.40), smoothstep(0.4, 0.95, g1.g) * 0.45);
      gR = 0.34 + 0.25 * g1.g;
      gN = bumpN(N0, (texture2D(tGrN, vU * 1.1).xy * 2.0 - 1.0) * 0.45, vU);
      hAO = 1.0;
      ${seaY('(vLoc.y - 0.35)')}
      if (kind > 2.5) { col = vec3(0.5, 0.42, 0.25); gE = vec3(1.6, 1.1, 0.45); gR = 0.15; gM = 0.0; }
      else if (kind > 1.5) { gM = 0.7; gR = 0.22 + 0.2 * step(0.5, fract((vU.x + vU.y) * 16.0)); }
      diffuseColor.rgb = col;` });
    this.goldM = mk({ color: /* glsl */ `
      vec3 N0 = gN; vec4 g1 = texture2D(tGr, vU * 0.9), g2 = texture2D(tGr, vU * 3.1);
      gM = 1.0; gR = 0.13 + 0.16 * g1.g + 0.10 * (1.0 - g2.r);
      if (vC.a > 1.5) { float a = atan(vLoc.y, vLoc.x) * 96.0; gN = normalize(N0 + normalize(vec3(cross(N0, vec3(0.0, 1.0, 0.0)))) * 0.55 * sin(a)); }
      else gN = bumpN(N0, (texture2D(tGrN, vU * 1.7).xy * 2.0 - 1.0) * 0.16, vU);
      hAO = min(vC.a, 1.0); diffuseColor.rgb = vC.rgb; gE = vC.rgb * 0.16;` });
    this.cache = new Map();
    this.crowd = {};
    for (const m of [this.paint, this.steel, this.plaster, this.metal, this.wood, this.deck, this.thatch, this.sign, this.glass, this.lens, this.bulb, this.amber, this.redLamp, this.buoyM, this.goldM, ...Object.values(this.cloths)]) m.userData.keep = true;
  }

  /** Something that glows by itself. */
  light(hex, power) {
    return hyperize(new THREE.MeshBasicMaterial({ color: hex }), {
      key: 'glow' + power, vpars: 'varying vec3 vNn;', vend: 'vNn = normal;\n#ifdef USE_INSTANCING\nvNn = mat3(instanceMatrix) * vNn;\n#endif\nvNn = normalize(mat3(modelMatrix) * vNn);', pars: 'varying vec3 vNn;',
      final: `gl_FragColor.rgb *= ${power.toFixed(1)} * (0.40 + 0.60 * abs(dot(normalize(vNn), hTo / max(hDist, 0.01))));`,
    });
  }

  /** Light hanging in the air: strongest in the middle, no visible edge. */
  haze(hex, opacity, fade = '1.0') {
    return hyperize(new THREE.MeshBasicMaterial({ color: hex, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), {
      key: 'haze' + fade, vpars: 'varying vec3 vNn; varying vec3 vLoc;', vend: 'vNn = normalize(mat3(modelMatrix) * normal); vLoc = position;', pars: 'varying vec3 vNn; varying vec3 vLoc;',
      final: `{ float k = abs(dot(normalize(vNn), hTo / max(hDist, 0.01))); gl_FragColor.a *= k * k * k * ${fade}; }`,
    });
  }

  /** Build a thing once, then hand out copies that share its geometry. */
  make(key, f) {
    if (!this.cache.has(key)) { const k = new Kit(); f(k); this.cache.set(key, k.done()); }
    const g = new THREE.Group();
    for (const [geo, mat] of this.cache.get(key)) g.add(new THREE.Mesh(geo, mat));
    return g;
  }

  /* ---------------------------------------------------------- race course */

  float_(k, r, c, stripe) {
    k.add(this.steel, lathe([[0, -0.75], [r * 0.80, -0.75, 1], [r * 0.98, -0.45], [r, -0.3, 1], [r, 0.30, 1], [r * 0.97, 0.36, 1], [r * 0.97, 0.50, 1], [r * 0.90, 0.56], [0, 0.58]], 28), { f: (p) => [p[1] > 0.31 && p[1] < 0.52 && Math.hypot(p[0], p[2]) > r * 0.9 ? stripe : c, 1] });
    k.add(this.paint, rod(Array.from({ length: 29 }, (_, i) => { const a = (i / 28) * TAU; return [Math.cos(a) * (r + 0.02), 0.16, Math.sin(a) * (r + 0.02)]; }), 0.085, 8), { c: col('#17181b') });
    for (let i = 0; i < 4; i++) { const a = i * 1.571 + 0.785; k.add(this.metal, rod([[Math.cos(a) * r * 0.80, 0.55, Math.sin(a) * r * 0.80], [Math.cos(a) * r * 0.80, 0.74, Math.sin(a) * r * 0.80]], 0.045, 8, true), { c: [0.45, 0.46, 0.48] }); }
  }

  createStartArch(width) {
    const W = width + 3, alu = [0.80, 0.81, 0.83];
    return this.make('arch' + width, (k) => {
      for (const sx of [-1, 1]) k.at((sx * W) / 2, 0, 0, 0, () => {
        this.float_(k, 1.72, col('#c4261d'), col('#f2efe6'));
        k.add(this.metal, box(1.35, 0.06, 1.35, 0.01), { y: 0.62, c: [0.6, 0.61, 0.62] });
        k.at(0, 0.62, 0, 0, () => truss(k, this.metal, 12.1, 0.95, 12, 0.055, alu));
        for (const s of [-1, 1]) {
          k.add(this.cloths.tall, sheet(4, 24, (u, v) => [s * (u - 0.5) * 1.0, 2.1 + v * 7.9, s * 0.52]), { f: (p) => [null, 0.035 * Math.sin(((p[1] - 2.1) / 7.9) * Math.PI)] });
          k.add(this.cloths.tall, sheet(4, 24, (u, v) => [s * 0.52, 2.1 + v * 7.9, -s * (u - 0.5) * 1.0]), { f: (p) => [null, 0.035 * Math.sin(((p[1] - 2.1) / 7.9) * Math.PI)] });
        }
        for (const [y, r] of [[2.1, 0.03], [10, 0.03]]) for (const s of [-1, 1]) { k.add(this.metal, rod([[-0.54, y, s * 0.52], [0.54, y, s * 0.52]], r, 6), { c: alu }); k.add(this.metal, rod([[s * 0.52, y, -0.54], [s * 0.52, y, 0.54]], r, 6), { c: alu }); }
        // guard rail, steps and a rolled-up rope
        for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU + 0.39, x = Math.cos(a) * 1.5, z = Math.sin(a) * 1.5; k.add(this.metal, rod([[x, 0.55, z], [x, 1.45, z]], 0.022, 6), { c: alu }); }
        for (const y of [1.0, 1.45]) k.add(this.metal, rod(Array.from({ length: 25 }, (_, i) => [Math.cos((i / 24) * TAU) * 1.5, y, Math.sin((i / 24) * TAU) * 1.5]), 0.018, 6), { c: alu });
        k.add(this.paint, rod(Array.from({ length: 41 }, (_, i) => { const a = i * 0.7, r = 0.20 + (i % 9) * 0.006; return [0.95 + Math.cos(a) * r, 0.60 + i * 0.0045, 0.75 + Math.sin(a) * r]; }), 0.022, 5), { c: col('#d8cdb2') });
        // red-white flag on top
        k.add(this.metal, rod([[0, 12.7, 0], [0, 15.4, 0]], 0.03, 7), { c: alu });
        k.add(this.cloths.flag, sheet(14, 6, (u, v) => [0.03 + u * 1.75, 14.2 + v * 1.1, 0]), { f: (p) => [null, 0.15 * Math.max(0, p[0])] });
        k.add(this.redLamp, lathe([[0, 0], [0.09, 0, 1], [0.09, 0.08], [0.05, 0.15], [0, 0.17]], 12), { y: 15.4 });
      });
      // the beam across, with lamps under it
      k.base.makeRotationZ(-Math.PI / 2).setPosition(-W / 2 - 0.4, 12.15, 0);
      truss(k, this.metal, W + 0.8, 0.95, 48, 0.055, alu);
      k.base.identity();
      for (const s of [-1, 1]) {
        k.add(this.cloths.banner, sheet(64, 5, (u, v) => [s * (u - 0.5) * (W - 1.4), 9.95 + v * 2.55, s * 0.60]), { f: (p) => [null, 0.045 * Math.sin(((p[1] - 9.95) / 2.55) * Math.PI)] });
        for (const y of [9.95, 12.5]) k.add(this.metal, rod([[-W / 2 + 0.6, y, s * 0.60], [W / 2 - 0.6, y, s * 0.60]], 0.028, 6), { c: alu });
        for (let i = 0; i <= 12; i++) { const x = lerp(-W / 2 + 0.7, W / 2 - 0.7, i / 12); k.add(this.metal, rod([[x, 9.95, s * 0.60], [x, 12.5, s * 0.60]], 0.02, 5), { c: alu }); }
      }
      for (let i = 0; i < 14; i++) {
        const x = lerp(-W / 2 + 2, W / 2 - 2, i / 13), t = i % 2 ? 0.45 : -0.45;
        k.add(this.paint, lathe([[0, 0], [0.10, 0.02, 1], [0.13, 0.30, 1], [0.105, 0.30, 1], [0.10, 0.25]], 14), { x, y: 9.72, z: 0, rx: Math.PI + t, c: col('#17181b') });
        k.add(this.bulb, lathe([[0.102, 0], [0, 0.0]], 14), { x, y: 9.72 - Math.cos(t) * 0.27, z: -Math.sin(t) * 0.27, rx: Math.PI + t });
      }
      // five start lamps in the middle
      k.add(this.paint, box(3.4, 0.62, 0.30, 0.04), { y: 9.30, c: col('#17181b') });
      for (const s of [-1, 1]) for (let i = 0; i < 5; i++) {
        k.add(this.paint, lathe([[0.24, 0], [0.26, 0.02], [0.26, 0.16, 1], [0.235, 0.16, 1], [0.235, 0.02]], 18, s > 0 ? Math.PI : 0, s > 0 ? TAU : Math.PI), { x: (i - 2) * 0.64, y: 9.30, z: s * 0.15, rx: (s * Math.PI) / 2, c: col('#101114') });
        k.add(this.redLamp, lathe([[0.20, 0.0], [0.12, 0.028], [0, 0.035]], 18), { x: (i - 2) * 0.64, y: 9.30, z: s * 0.15, rx: (s * Math.PI) / 2 });
      }
    });
  }

  createGate(width) {
    const alu = [0.78, 0.79, 0.81];
    const g = new THREE.Group(), posts = [];
    const barMat = this.light('#38e1ff', 6.5), haloMat = this.haze('#38e1ff', 0.22, '(0.45 * k * k * exp(-pow(abs(vLoc.y - 4.3) / 3.4, 4.0)))');
    for (const m of [barMat, haloMat]) m.userData.keep = false;
    if (!this.cache.has('gatebar')) {
      const K = new Kit();
      K.add('a', lathe([[0, 0.98], [0.15, 0.98, 1], [0.165, 1.05], [0.165, 7.55], [0.15, 7.62, 1], [0, 7.62]], 18));
      this.cache.set('gatebar', K.done());
      const h = new Kit();
      h.add('a', lathe([[0.86, 0.4], [0.86, 2.5], [0.86, 6.0], [0.86, 8.4]], 28));
      this.cache.set('gatehalo', h.done());
    }
    for (const sx of [-1, 1]) {
      const p = this.make('gate', (k) => {
        this.float_(k, 0.92, col('#d9dde2'), col('#ef7d18'));
        k.at(0, 0.58, 0, 0, () => truss(k, this.metal, 7.2, 0.30, 15, 0.030, alu, { sides: 3, turn: 0.3 }));
        for (const y of [0.62, 7.72]) k.add(this.metal, lathe([[0, 0], [0.38, 0, 1], [0.38, 0.05, 1], [0, 0.05]], 20), { y, c: [0.55, 0.56, 0.58] });
        for (let i = 1; i < 4; i++) k.add(this.metal, lathe([[0.175, 0], [0.20, 0, 1], [0.20, 0.05, 1], [0.175, 0.05]], 18), { y: 0.95 + i * 1.66, c: [0.5, 0.51, 0.53] });
        // solar panel, battery box, small lamp
        k.add(this.glass, box(0.62, 0.03, 0.46, 0.006), { y: 8.06, z: 0.05, rx: 0.42 });
        k.add(this.metal, rod([[0, 7.77, 0], [0, 8.05, 0.03]], 0.025, 6), { c: alu });
        k.add(this.paint, box(0.44, 0.36, 0.28, 0.03), { y: 0.78, z: -0.52, c: col('#23262c') });
        k.add(this.amber, lathe([[0, 0], [0.05, 0, 1], [0.05, 0.05], [0, 0.10]], 10), { x: 0.24, y: 7.77 });
      });
      p.position.x = (sx * width) / 2;
      p.add(new THREE.Mesh(this.cache.get('gatebar')[0][0], barMat), new THREE.Mesh(this.cache.get('gatehalo')[0][0], haloMat));
      g.add(p);
      posts.push(p);
    }
    g.userData = { barMat, haloMat, posts };
    return g;
  }

  createChevronSign(left) {
    return this.make('chevron' + left, (k) => {
      const alu = [0.74, 0.75, 0.77], W = 4.2, H = 1.6;
      for (const s of [-1, 1]) {
        k.add(this.sign, sheet(1, 1, (u, v) => [s * (u - 0.5) * W, 1.6 + v * H, s * 0.032], (u, v) => [(s > 0) === left ? 1 - u : u, v]));
        for (const y of [1.6, 3.2]) k.add(this.metal, box(W + 0.12, 0.07, 0.09, 0.012), { y, c: alu });
        k.add(this.metal, box(0.07, H, 0.09, 0.012), { x: s * (W / 2 + 0.02), y: 2.4, c: alu });
        k.add(this.metal, rod([[s * 1.35, 0.25, 0.09], [s * 1.35, 3.1, 0.09]], 0.045, 8), { c: alu });
        k.add(this.metal, rod([[s * 1.35, 0.42, -0.72], [s * 1.35, 2.2, 0.07]], 0.028, 7), { c: alu });
        // it stands on two barrels
        k.add(this.paint, lathe([[0, -1.55], [0.28, -1.55, 1], [0.32, -1.48], [0.32, -0.52], [0.345, -0.50], [0.345, -0.44], [0.32, -0.42], [0.32, 0.42], [0.345, 0.44], [0.345, 0.50], [0.32, 0.52], [0.32, 1.48], [0.28, 1.55, 1], [0, 1.55]], 20), { x: 0, y: 0.02, z: s * 0.62, rz: Math.PI / 2, c: col('#ee6d12') });
        k.add(this.metal, box(0.09, 0.07, 1.7, 0.012, 2), { x: s * 1.35, y: 0.36, c: alu });
        k.add(this.amber, lathe([[0, 0], [0.085, 0, 1], [0.085, 0.04], [0.06, 0.11], [0, 0.13]], 14), { x: s * 1.9, y: 3.24 });
        k.add(this.paint, lathe([[0.095, -0.03], [0.10, 0.0], [0.095, 0.02]], 14), { x: s * 1.9, y: 3.25, c: col('#17181b') });
      }
    });
  }

  buoys(n) {
    if (!this.cache.has('buoy')) {
      const k = new Kit(), w = [1, 1, 1];
      k.add(this.buoyM, lathe([[0, -0.52], [0.20, -0.50], [0.38, -0.44], [0.475, -0.32], [0.50, -0.16], [0.50, 0.10], [0.512, 0.115], [0.512, 0.145], [0.50, 0.16], [0.50, 0.42], [0.485, 0.50, 1], [0.445, 0.53, 1], [0.405, 0.76, 1], [0.38, 0.79, 1], [0.27, 1.02], [0.16, 1.22], [0.125, 1.26, 1], [0.105, 1.27]], 18), { f: (p) => [w, 1] });
      k.add(this.buoyM, lathe([[0.449, 0.545], [0.416, 0.745]], 18), { c: [0.92, 0.92, 0.95], a: 2 });
      k.add(this.buoyM, lathe([[0.105, 1.26], [0.105, 1.36], [0.075, 1.45], [0, 1.48]], 12), { c: w, a: 3 });
      k.add(this.buoyM, rod(Array.from({ length: 9 }, (_, i) => [Math.cos((i / 8) * Math.PI) * 0.12, 1.22 + Math.sin((i / 8) * Math.PI) * 0.30, 0]), 0.012, 5), { c: [0.5, 0.5, 0.52], a: 2 });
      this.cache.set('buoy', k.done());
      const f = new Kit();
      f.add(this.buoyM, lathe([[0.20, -0.50], [0.475, -0.32], [0.50, -0.16], [0.50, 0.42], [0.445, 0.53, 1], [0.405, 0.76, 1], [0.27, 1.02], [0.125, 1.26]], 9), { c: w });
      f.add(this.buoyM, lathe([[0.452, 0.545], [0.419, 0.745]], 9), { c: [0.92, 0.92, 0.95], a: 2 });
      f.add(this.buoyM, lathe([[0.105, 1.26], [0.09, 1.42], [0, 1.48]], 6), { c: w, a: 3 });
      this.cache.set('buoy far', f.done());
    }
    return (this.crowd.buoys = new Crowd(n, 2.6, [{ geo: this.cache.get('buoy')[0][0], mat: this.buoyM, to: 48 }, { geo: this.cache.get('buoy far')[0][0], mat: this.buoyM, to: 1500 }]));
  }

  /** Before drawing: which of the buoys and coins are in view, and how detailed. (No buoy right in front of the boat on show.) */
  arrange(camera, show) {
    const p = show && show.model.position, hide = p ? { x: p.x, z: p.z, r: show.def.length / 2 + 2.2 } : null;
    _fr.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const k in this.crowd) {
      const c = this.crowd[k];
      if (c.parent && c.parent.parent) c.arrange(camera.position, _fr.planes, hide); else delete this.crowd[k]; // (its map is gone)
    }
  }

  coins(n) {
    if (!this.cache.has('coin')) {
      const k = new Kit(), gold = [1.0, 0.70, 0.26], light = [1.0, 0.80, 0.42], S = 34;
      const face = lathe([[0.965, 0.115], [0.93, 0.128], [0.84, 0.128], [0.80, 0.105], [0.76, 0.066], [0.70, 0.062], [0, 0.062]], S), edge = lathe([[0.965, -0.115, 1], [0.985, -0.09, 1], [0.985, 0.09, 1], [0.965, 0.115]], S);
      const far = new Kit(), face2 = lathe([[0.975, 0.115], [0.84, 0.128], [0.72, 0.062], [0, 0.062]], 14);
      far.add(this.goldM, lathe([[0.98, -0.115, 1], [0.98, 0.115, 1]], 14), { rx: Math.PI / 2, c: gold, a: 2 });
      for (const s of [1, -1]) {
        k.add(this.goldM, face, { rx: (s * Math.PI) / 2, c: gold });
        // a raised star with sloping sides
        const st = shape();
        for (let i = 0; i < 10; i++) {
          const P = (j) => { const a = (j / 10) * TAU + Math.PI / 2, r = j % 2 ? 0.23 : 0.56; return [Math.cos(a) * r, Math.sin(a) * r, 0.055]; }, a = P(i), b = P(i + 1), t = [0, 0, 0.165];
          const n = new V(...b).sub(new V(...a)).cross(new V(...t).sub(new V(...a))).normalize(), N = [n.x, n.y, n.z];
          tri(st, put(st, a, N, [a[0], a[1]]), put(st, b, N, [b[0], b[1]]), put(st, t, N, [0, 0]));
        }
        k.add(this.goldM, st, { ry: s > 0 ? 0 : Math.PI, c: light });
        far.add(this.goldM, face2, { rx: (s * Math.PI) / 2, c: gold });
        far.add(this.goldM, st, { ry: s > 0 ? 0 : Math.PI, c: light });
      }
      this.cache.set('coin far', far.done());
      k.add(this.goldM, edge, { rx: Math.PI / 2, c: gold, a: 2 });
      this.cache.set('coin', k.done());
    }
    return (this.crowd.coins = new Crowd(n, 1.8, [{ geo: this.cache.get('coin')[0][0], mat: this.goldM, to: 48 }, { geo: this.cache.get('coin far')[0][0], mat: this.goldM, to: 1500 }]));
  }

  /** Local +z = launch direction; the boards lie exactly on the slope the boats ride on. */
  createRamp(w, len, h) {
    return this.make(`ramp${w},${len},${h}`, (k) => {
      const rnd = mulberry32(Math.round(w * 100 + len * 10 + h)), y0 = -0.7, L = Math.hypot(len, h - y0), A = Math.atan2(h - y0, len), N = Math.round(L / 0.24), dz = L / N, steel = col('#8d9196');
      const at = (d, up = 0) => [y0 + d * Math.sin(A) + up * Math.cos(A), d * Math.cos(A) - up * Math.sin(A)];
      for (let i = 0; i < N; i++) {
        const d = (i + 0.5) * dz, [y, z] = at(d, -0.03), wob = (rnd() - 0.5) * 0.05;
        k.add(this.deck, box(w - 0.02 + wob, 0.06, dz - 0.012, 0.008, 0, Math.floor(rnd() * 8)), { y, z, rx: -A, uo: rnd() * 5, f: (p) => [[p[0], d + p[2], w / 2], 1] });
      }
      // frame below: long beams, legs, cross braces
      for (const x of [-w / 2 + 0.12, -w / 6, w / 6, w / 2 - 0.12]) { const a = at(0.2, -0.14), b = at(L - 0.1, -0.14); k.add(this.steel, rod([[x, a[0], a[1]], [x, b[0], b[1]]], 0.075, 8, true), { c: steel }); }
      for (let i = 1; i <= 4; i++) {
        const z = (len * i) / 4 - 0.15, y = y0 + ((h - y0) * z) / len - 0.16;
        for (const x of [-w / 2 + 0.12, w / 2 - 0.12]) k.add(this.steel, rod([[x, -0.9, z], [x, y, z]], 0.06, 8), { c: steel });
        k.add(this.steel, rod([[-w / 2 + 0.12, y - 0.05, z], [w / 2 - 0.12, y - 0.05, z]], 0.05, 7), { c: steel });
        if (y > 0.7) { k.add(this.steel, rod([[-w / 2 + 0.12, 0.05, z], [w / 2 - 0.12, y - 0.1, z]], 0.035, 6), { c: steel }); k.add(this.steel, rod([[w / 2 - 0.12, 0.05, z], [-w / 2 + 0.12, y - 0.1, z]], 0.035, 6), { c: steel }); }
      }
      // planked sides and back
      const plank = (x0, z0, x1, z1, n, topY) => {
        const dx = (x1 - x0) / n, dzz = (z1 - z0) / n, ry = Math.atan2(-dzz, dx), l = Math.hypot(dx, dzz);
        for (let i = 0; i < n; i++) {
          const x = x0 + dx * (i + 0.5), z = z0 + dzz * (i + 0.5), top = topY(z) - 0.07, H = top + 0.55 - rnd() * 0.05;
          if (H < 0.1) continue;
          k.add(this.wood, box(l - 0.022, H, 0.035, 0.006, 1, Math.floor(rnd() * 8)), { x, y: top - H / 2, z, ry, uo: rnd() * 5, c: [0.80 + rnd() * 0.3, 0.80 + rnd() * 0.26, 0.80 + rnd() * 0.2] });
        }
      };
      const top = (z) => y0 + ((h - y0) * z) / len;
      for (const s of [-1, 1]) {
        plank((s * w) / 2, 0.8, (s * w) / 2, len, Math.round((len - 0.8) / 0.22), top);
        k.add(this.steel, rod([[(s * w) / 2 + s * 0.05, ...at(0.1, 0.0)], [(s * w) / 2 + s * 0.05, ...at(L, 0.0)]], 0.062, 9, true), { c: col('#c22a1e') });
        for (let i = 0; i < Math.floor(len / 1.25); i++) k.add(this.paint, lathe([[0, -0.44], [0.25, -0.44, 1], [0.285, -0.40], [0.285, -0.15], [0.30, -0.13], [0.30, -0.10], [0.285, -0.08], [0.285, 0.08], [0.30, 0.10], [0.30, 0.13], [0.285, 0.15], [0.285, 0.40], [0.25, 0.44, 1], [0, 0.44]], 18), { x: (s * w) / 2 + s * 0.30, y: -0.08 + rnd() * 0.05, z: 0.9 + i * 1.25, rx: Math.PI / 2, c: rnd() < 0.75 ? col('#1f4f8f') : col('#d8dcdf') });
      }
      plank(-w / 2, len, w / 2, len, Math.round(w / 0.22), () => h);
      k.add(this.paint, rod([[-w / 2, h - 0.02, len + 0.03], [w / 2, h - 0.02, len + 0.03]], 0.075, 9, true), { c: col('#17181b') });
      for (const s of [-1, 1]) { k.add(this.metal, rod([[(s * w) / 2, h, len - 0.1], [(s * w) / 2, h + 1.3, len - 0.1]], 0.022, 6), { c: [0.7, 0.71, 0.73] }); k.add(this.cloths.checker, sheet(10, 4, (u, v) => [(s * w) / 2, h + 0.75 + v * 0.5, len - 0.1 + 0.02 + u * 0.8]), { f: (p) => [null, 0.16 * Math.max(0, p[2] - len + 0.1)] }); }
    });
  }

  /* ---------------------------------------------------------- on land */

  createLighthouse() {
    const g = this.make('lighthouse', (k) => {
      const R = (y) => lerp(2.5, 1.55, y / 17) + 0.22 * Math.exp(-y * 0.9), red = col('#a3150f'), white = col('#ece6da'), stone = [0.36, 0.33, 0.29], dark = col('#1c2129');
      for (let b = 0; b < 6; b++) {
        const ring = [];
        for (let i = 0; i <= 6; i++) { const y = ((b + i / 6) * 17) / 6; ring.push([R(y), y]); }
        k.add(this.plaster, lathe(ring, 48), { c: b % 2 ? white : red, vo: b * 2.83, f: (p) => [null, 0.75 + 0.25 * smoothstep(0, 1.6, p[1]) * (1 - 0.6 * smoothstep(16, 17, p[1]))] });
      }
      k.add(this.plaster, lathe([[3.3, -1.2], [3.2, 0.12], [3.05, 0.22, 1], [2.2, 0.24]], 40), { c: stone });
      // door, steps, windows
      k.at(0, 0, 0, 0.35, () => {
        k.add(this.plaster, box(1.5, 2.6, 0.5, 0.06), { y: 1.45, z: 2.62, c: white });
        k.add(this.wood, box(0.95, 2.05, 0.12, 0.02, 1), { y: 1.25, z: 2.86, c: [0.55, 0.75, 0.80] });
        for (let i = 0; i < 3; i++) k.add(this.plaster, box(1.7 - i * 0.1, 0.18, 0.4, 0.02), { y: 0.12 - i * 0.13, z: 3.1 + i * 0.3, c: stone });
        for (const [y, a] of [[5.2, 0.4], [9.4, -0.9], [13.2, 0.9], [7.4, 2.7], [11.6, 3.6]]) k.at(0, 0, 0, a, () => {
          k.add(this.plaster, box(0.86, 1.25, 0.4, 0.05), { y, z: R(y) - 0.08, c: white });
          k.add(this.glass, box(0.55, 0.92, 0.1, 0.01), { y, z: R(y) + 0.10 });
          for (const [w, h] of [[0.06, 0.95], [0.58, 0.05]]) k.add(this.paint, box(w, h, 0.06, 0.01), { y, z: R(y) + 0.155, c: white });
        });
      });
      // gallery
      k.add(this.plaster, lathe([[1.5, 16.35], [1.62, 16.6], [2.2, 17.0, 1], [2.32, 17.02, 1], [2.32, 17.30, 1], [1.2, 17.32]], 44), { c: white, a: 0.85 });
      for (let i = 0; i < 22; i++) { const a = (i / 22) * TAU; k.add(this.steel, rod([[Math.cos(a) * 2.2, 17.3, Math.sin(a) * 2.2], [Math.cos(a) * 2.2, 18.32, Math.sin(a) * 2.2]], 0.022, 6), { c: dark }); }
      for (const [y, r] of [[17.65, 0.016], [18.0, 0.016], [18.32, 0.032]]) k.add(this.steel, rod(Array.from({ length: 45 }, (_, i) => [Math.cos((i / 44) * TAU) * 2.2, y, Math.sin((i / 44) * TAU) * 2.2]), r, 6), { c: dark });
      // lamp room
      k.add(this.steel, lathe([[1.18, 17.3], [1.18, 17.72, 1], [1.1, 17.74]], 32), { c: red });
      for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; k.add(this.steel, rod([[Math.cos(a) * 1.12, 17.7, Math.sin(a) * 1.12], [Math.cos(a) * 1.12, 19.05, Math.sin(a) * 1.12]], 0.028, 6), { c: dark }); }
      for (const y of [18.15, 18.6]) k.add(this.steel, rod(Array.from({ length: 13 }, (_, i) => [Math.cos((i / 12) * TAU) * 1.12, y, Math.sin((i / 12) * TAU) * 1.12]), 0.016, 5), { c: dark });
      k.add(this.steel, lathe([[1.40, 18.98], [1.44, 19.06, 1], [1.30, 19.16], [1.05, 19.55], [0.62, 19.95], [0.25, 20.15], [0.16, 20.2, 1], [0.16, 20.38], [0.24, 20.5], [0.16, 20.64], [0.03, 20.72], [0.02, 21.6]], 32), { c: red });
      // keeper's house
      k.at(4.4, 0, 1.6, 0, () => {
        const wall = col('#efe8da'), tile = [0.40, 0.125, 0.065];
        k.add(this.plaster, box(4.2, 2.9, 3.3, 0.05), { y: 1.15, c: wall });
        k.add(this.plaster, box(4.5, 0.5, 3.6, 0.05), { y: -0.05, c: stone });
        for (const s of [-1, 1]) {
          for (let r = 0; r < 9; r++) for (let i = 0; i < 17; i++) { const t = (r + 0.5) / 9; k.add(this.plaster, rod([[-2.38 + i * 0.297, 2.45 + (1 - t) * 1.35 + 0.04, s * (0.02 + t * 1.98) - s * 0.13], [-2.38 + i * 0.297, 2.45 + (1 - t) * 1.35 - 0.11, s * (0.02 + t * 1.98) + s * 0.13]], [0.105, 0.135], 6), { c: tile.map((c, j) => c * (0.72 + ((r * 7 + i * 13 + j) % 10) * 0.05)) }); }
          const gable = shape(), n = [s, 0, 0], a = put(gable, [s * 2.1, 2.58, -1.65], n, [0, 0]), b = put(gable, [s * 2.1, 2.58, 1.65], n, [3.3, 0]), c = put(gable, [s * 2.1, 3.75, 0], n, [1.65, 1.2]);
          tri(gable, a, b, c); k.add(this.plaster, gable, { c: wall });
          k.at(s * 1.15, 1.45, 1.66, 0, () => window_(k, this, white));
        }
        k.add(this.wood, box(0.9, 1.95, 0.1, 0.015, 1), { y: 1.0, z: 1.66, c: [0.45, 0.68, 0.74] });
        k.add(this.plaster, box(0.55, 1.5, 0.55, 0.03), { x: 1.2, y: 3.7, z: -0.5, c: stone });
      });
    });
    // the lamp turns: a stack of glass rings around a bulb, and two beams you only notice when you look for them
    const beam = new THREE.Group();
    beam.position.y = 18.4;
    if (!this.beamM) {
      this.beamM = this.haze('#ffe9bd', 0.16, '(0.35 * smoothstep(1.2, 8.0, abs(vLoc.x)) * pow(max(0.0, 1.0 - abs(vLoc.x) / 85.0), 1.6))');
      const k = new Kit();
      k.add('a', lathe([[0.55, 0], [3.4, 85]], 24), { rz: -Math.PI / 2 }).add('a', lathe([[0.55, 0], [3.4, 85]], 24), { rz: Math.PI / 2 });
      this.cache.set('beam', k.done());
    }
    beam.add(this.make('lens', (k) => {
      for (let i = -5; i <= 5; i++) k.add(this.lens, lathe([[0.62 - i * i * 0.008, i * 0.1 - 0.045], [0.70 - i * i * 0.010, i * 0.1], [0.62 - i * i * 0.008, i * 0.1 + 0.045]], 26));
      k.add(this.bulb, lathe([[0, -0.32], [0.17, -0.22], [0.2, 0], [0.17, 0.22], [0, 0.32]], 14));
    }), new THREE.Mesh(this.cache.get('beam')[0][0], this.beamM));
    g.add(beam);
    g.userData.beam = beam;
    g.userData.clear = 7.5;
    return g;
  }

  /** A beach hut on stilts with a thatched roof, a porch and a lamp. */
  createHut(seed) {
    const g = this.make('hut' + (seed % 3), (k) => {
      const rnd = mulberry32(seed % 3 + 5), W = 3.4, D = 3.0, F = 1.25, tone = () => { const t = 0.85 + rnd() * 0.35; return [t, t * 0.97, t * 0.92]; };
      for (const x of [-1.5, 0, 1.5]) for (const z of [-1.35, 1.35, 2.7]) k.add(this.wood, rod([[x, -1.4, z], [x + (rnd() - 0.5) * 0.05, z > 2 ? 2.95 : 1.2, z]], 0.095, 9, true), { c: [0.75, 0.68, 0.6], vo: Math.floor(rnd() * 8) * 0.2 + 0.005, uo: rnd() * 3 });
      const nB = 24, dz = (D + 1.5) / nB;
      for (let i = 0; i < nB; i++) k.add(this.wood, box(W + 0.1 + (rnd() - 0.5) * 0.06, 0.05, dz - 0.012, 0.007, 0, Math.floor(rnd() * 8)), { y: F, z: -D / 2 + (i + 0.5) * dz, c: tone(), uo: rnd() * 4 });
      for (const x of [-1.5, 0, 1.5]) k.add(this.wood, box(0.1, 0.16, D + 1.5, 0.01, 2), { x, y: F - 0.11, z: 0.75, c: [0.6, 0.52, 0.45] });
      // walls of upright boards, with a doorway and shutters
      const wall = (x0, z0, x1, z1, gap) => {
        const L = Math.hypot(x1 - x0, z1 - z0), n = Math.round(L / 0.17), ry = Math.atan2(-(z1 - z0), x1 - x0);
        for (let i = 0; i < n; i++) {
          const t = (i + 0.5) / n, d = t * L, x = lerp(x0, x1, t), z = lerp(z0, z1, t), o = gap && gap.find((q) => d > q[0] && d < q[1]);
          const put_ = (a, b) => k.add(this.wood, box(L / n - 0.008, b - a, 0.03, 0.006, 1, Math.floor(rnd() * 8)), { x, y: (a + b) / 2, z, ry, c: tone(), uo: rnd() * 4 });
          if (!o) put_(F + 0.02, F + 1.95); else { if (o[2] > F + 0.1) put_(F + 0.02, o[2]); if (o[3] < F + 1.9) put_(o[3], F + 1.95); }
        }
      };
      const a = W / 2 - 0.2, b = D / 2 - 0.15;
      wall(-a, b, a, b, [[0.35, 1.25, F, F + 1.75], [1.75, 2.65, F + 0.75, F + 1.55]]);
      wall(-a, -b, a, -b); wall(-a, -b, -a, b, [[0.9, 1.8, F + 0.75, F + 1.55]]); wall(a, -b, a, b, [[0.9, 1.8, F + 0.75, F + 1.55]]);
      k.add(this.paint, box(a * 2 - 0.1, 1.9, b * 2 - 0.1, 0.01), { y: F + 0.95, c: [0.012, 0.009, 0.007], a: 0.1 });
      for (const x of [-a, a]) for (const z of [-b, b]) k.add(this.wood, rod([[x, F, z], [x, F + 2.05, z]], 0.075, 9), { c: [0.72, 0.63, 0.54], vo: 0.205 });
      for (const [x, ry] of [[0.70, -0.75], [1.60, 0.75]]) k.add(this.wood, box(0.45, 0.82, 0.03, 0.006, 1), { x: x + 0.05, y: F + 1.15, z: b + 0.17, ry, c: [0.35, 0.72, 0.72] });
      // thatch in four overlapping layers with a ragged edge
      const pitch = 0.62 + rnd() * 0.08, top = F + 3.55, hw = W / 2 + 0.75, d0 = -D / 2 - 0.65, d1 = D / 2 + 1.75;
      for (let l = 0; l < 4; l++) for (const s of [-1, 1]) {
        const t0 = Math.max(0, l * 0.23 - 0.06), t1 = Math.min(1.0, l * 0.23 + 0.30);
        k.add(this.thatch, sheet(40, 4, (u, v) => { const t = lerp(t1, t0, v) + (v === 0 ? 0.03 + 0.018 * Math.sin(u * 97 + l) + 0.012 * Math.sin(u * 41 + s) : 0), z = lerp(d0, d1, u); return [s * hw * t * 1.0, top - hw * t * pitch * 1.25 + 0.10 * (1 - v), z]; }, (u, v) => [u * (d1 - d0), v * 0.72 + l * 0.33]), { c: [0.95 + rnd() * 0.15, 0.95 + rnd() * 0.1, 0.92], f: (p) => [null, 0.9] });
      }
      k.add(this.thatch, sheet(30, 6, (u, v) => { const q = (v - 0.5) * 2.0; return [q * 0.42, top + 0.12 - q * q * 0.24, lerp(d0 - 0.05, d1 + 0.05, u)]; }, (u, v) => [u * 5, v * 0.7]), { c: [0.8, 0.76, 0.7] });
      for (const z of [d0 + 0.1, d1 - 0.1]) for (const s of [-1, 1]) k.add(this.wood, rod([[0, top - 0.05, z], [s * hw * 0.98, top - hw * pitch * 1.22, z]], 0.05, 7), { c: [0.7, 0.6, 0.5], vo: 0.41 });
      for (const s of [-1, 1]) { const gab = shape(), n = [0, 0, s], z = s * b, h0 = F + 1.95; tri(gab, put(gab, [-a, h0, z], n, [0, 0]), put(gab, [a, h0, z], n, [0, a * 2]), put(gab, [0, top - 0.2, z], n, [1.4, a])); k.add(this.thatch, gab, { c: [0.8, 0.75, 0.68], a: 0.55 }); }
      // porch rail, steps, lamp
      for (const s of [-1, 1]) {
        k.add(this.wood, rod([[s * 1.5, F + 0.85, 1.4], [s * 1.5, F + 0.85, 2.7]], 0.035, 7), { c: [0.8, 0.7, 0.6], vo: 0.61 });
        for (let i = 0; i < 5; i++) k.add(this.wood, rod([[s * 1.5, F, 1.6 + i * 0.22], [s * 1.5, F + 0.85, 1.6 + i * 0.22]], 0.018, 5), { c: [0.8, 0.7, 0.6], vo: 0.61 });
        k.add(this.wood, rod([[s * 1.5, F + 0.85, 2.7], [s * 0.55, F + 0.85, 2.7]], 0.035, 7), { c: [0.8, 0.7, 0.6], vo: 0.61 });
      }
      for (let i = 0; i < 5; i++) k.add(this.wood, box(1.0, 0.045, 0.24, 0.007, 0, i), { y: F - 0.22 - i * 0.24, z: 3.0 + i * 0.24, c: tone() });
      k.add(this.metal, lathe([[0.10, -0.02], [0.11, 0.0, 1], [0.02, 0.09], [0, 0.12]], 10), { x: 0, y: F + 1.98, z: 2.3, c: [0.25, 0.22, 0.2] });
      k.add(this.bulb, lathe([[0, -0.13], [0.06, -0.10], [0.07, 0], [0.06, 0.02]], 10), { x: 0, y: F + 1.95, z: 2.3 });
    });
    g.userData.clear = 4.2;
    return g;
  }

  createDock(len) {
    return this.make('dock' + len, (k) => {
      const rnd = mulberry32(9), n = Math.round(len / 0.2), dz = len / n, dark = [0.62, 0.52, 0.44];
      for (let i = 0; i < n; i++) { const t = 0.8 + rnd() * 0.4; k.add(this.wood, box(3.0 + (rnd() - 0.5) * 0.09, 0.05, dz - 0.014, 0.008, 0, Math.floor(rnd() * 8)), { x: (rnd() - 0.5) * 0.03, y: 1.10 + (rnd() - 0.5) * 0.008, z: (i + 0.5) * dz, ry: (rnd() - 0.5) * 0.008, c: [t, t * 0.97, t * 0.93], uo: rnd() * 5 }); }
      for (const x of [-1.25, 0, 1.25]) k.add(this.wood, box(0.12, 0.22, len, 0.012, 2), { x, y: 0.96, z: len / 2, c: dark });
      for (let z = 1, j = 0; z < len; z += 4, j++) {
        for (const s of [-1, 1]) {
          const h = j % 2 ? 1.75 : 2.05;
          k.add(this.wood, rod([[s * 1.42, -4.5, z], [s * (1.42 + (rnd() - 0.5) * 0.04), h, z]], 0.15, 12, true), { c: dark, vo: 0.205 + Math.floor(rnd() * 7) * 0.2 });
          k.add(this.metal, lathe([[0.155, -0.10], [0.16, 0, 1], [0.05, 0.07], [0, 0.08]], 12), { x: s * 1.42, y: h, z, c: [0.42, 0.50, 0.48] });
          for (let q = 0; q < 4; q++) k.add(this.paint, rod(Array.from({ length: 17 }, (_, i) => [s * 1.42 + Math.cos((i / 16) * TAU) * 0.165, 1.34 + q * 0.035, z + Math.sin((i / 16) * TAU) * 0.165]), 0.018, 5), { c: col('#cbbd9b') });
          if (z + 4 < len) k.add(this.paint, rod(Array.from({ length: 13 }, (_, i) => { const t = i / 12; return [s * 1.42, 1.62 - 0.34 * Math.sin(t * Math.PI), z + t * 4]; }), 0.022, 6), { c: col('#cbbd9b') });
        }
        k.add(this.wood, rod([[-1.42, 0.55, z], [1.42, 0.55, z]], 0.08, 8), { c: dark, vo: 0.41 });
        k.add(this.wood, rod([[-1.42, -0.9, z + 0.05], [1.42, 0.6, z + 0.05]], 0.05, 7), { c: dark, vo: 0.41 });
        if (j % 2) for (const s of [j % 4 === 1 ? 1 : -1]) {
          k.add(this.metal, rod([[s * 1.42, 1.7, z], [s * 1.42, 3.0, z], [s * 1.30, 3.25, z], [s * 1.0, 3.3, z]], 0.028, 7), { c: [0.2, 0.21, 0.22] });
          k.add(this.metal, lathe([[0.15, -0.06], [0.16, -0.03, 1], [0.04, 0.10], [0, 0.12]], 14), { x: s * 1.0, y: 3.22, z, c: [0.2, 0.21, 0.22] });
          k.add(this.bulb, lathe([[0, -0.15], [0.055, -0.13], [0.075, -0.06], [0.05, 0.0]], 12), { x: s * 1.0, y: 3.18, z });
        }
      }
      for (const s of [-1, 1]) { k.add(this.metal, rod([[s * 1.15, 1.12, len - 1.2], [s * 1.15, 1.32, len - 1.2]], 0.07, 10, true), { c: [0.3, 0.31, 0.33] }); k.add(this.metal, rod([[s * 1.15, 1.31, len - 1.36], [s * 1.15, 1.31, len - 1.04]], 0.045, 8, true), { c: [0.3, 0.31, 0.33] }); }
      for (const s of [-1, 1]) k.add(this.metal, rod([[s * 0.25, -1.0, len + 0.06], [s * 0.25, 1.9, len + 0.06], [s * 0.25, 2.0, len - 0.1], [s * 0.25, 1.15, len - 0.4]], 0.025, 7), { c: [0.75, 0.76, 0.78] });
      for (let i = 0; i < 6; i++) k.add(this.metal, rod([[-0.25, -0.8 + i * 0.32, len + 0.06], [0.25, -0.8 + i * 0.32, len + 0.06]], 0.018, 6), { c: [0.75, 0.76, 0.78] });
      // an old lifebuoy on a post
      k.add(this.paint, rod(Array.from({ length: 33 }, (_, i) => [1.42 + 0.19, 1.45 + Math.cos((i / 32) * TAU) * 0.27, 9 + Math.sin((i / 32) * TAU) * 0.27]), 0.07, 9), { f: (p) => [Math.floor(((Math.atan2(p[2] - 9, p[1] - 1.45) + Math.PI) / TAU) * 8) % 2 ? col('#f0ece2') : col('#d8391f'), 1] });
    });
  }

  dispose() {
    for (const l of this.cache.values()) for (const [g] of l) g.dispose();
    this.cache.clear();
    for (const t of Object.values(this.tex)) t.dispose();
    for (const t of Object.values(this.maps)) t.dispose();
    for (const m of [this.paint, this.steel, this.plaster, this.metal, this.wood, this.deck, this.thatch, this.sign, this.glass, this.lens, this.bulb, this.amber, this.redLamp, this.buoyM, this.goldM, this.beamM, ...Object.values(this.cloths)]) if (m) m.dispose();
  }
}

function window_(k, P, white) {
  k.add(P.glass, box(0.72, 0.86, 0.06, 0.01));
  for (const [w, h, x, y] of [[0.86, 0.08, 0, 0.46], [0.94, 0.09, 0, -0.47], [0.08, 0.94, -0.40, 0], [0.08, 0.94, 0.40, 0], [0.04, 0.86, 0, 0], [0.72, 0.04, 0, 0.08]]) k.add(P.paint, box(w, h, 0.10, 0.012), { x, y, z: 0.02, c: white });
  for (const s of [-1, 1]) k.add(P.wood, box(0.38, 0.98, 0.04, 0.008, 1), { x: s * 0.66, z: 0.02, c: [0.45, 0.68, 0.74] });
}
