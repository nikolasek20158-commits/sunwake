// HYPER REALISTIC plants: shapes and pictures of palms, jungle trees, bushes, grass and boulders,
// all made from code. land.js decides where they stand.
import * as THREE from 'three';
import { mulberry32, lerp, clamp, smoothstep } from '../util.js';

const V = THREE.Vector3;

/* ------------------------------------------------------------ noise for shapes */

const hsh = (x, y, s) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1440662683);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
/** Smooth noise 0..1 */
export function vnoise(x, y, s = 0) {
  const a = Math.floor(x), b = Math.floor(y), fx = x - a, fy = y - b;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return lerp(lerp(hsh(a, b, s), hsh(a + 1, b, s), u), lerp(hsh(a, b + 1, s), hsh(a + 1, b + 1, s), u), v);
}
export function fbm(x, y, oct, s = 0) {
  let v = 0, a = 0.5, n = 0;
  for (let i = 0; i < oct; i++) { v += a * vnoise(x, y, s + i); n += a; const t = x * 1.6 - y * 1.2; y = x * 1.2 + y * 1.6; x = t; a *= 0.5; }
  return v / n;
}
/** Smooth noise in 3D, -1..1 */
function noise3(x, y, z, s) {
  const c = Math.floor(z), f = z - c, w = f * f * (3 - 2 * f);
  return lerp(vnoise(x, y, s + c * 57), vnoise(x, y, s + (c + 1) * 57), w) * 2 - 1;
}

/* ------------------------------------------------------------ geometry collector */

class Geo {
  constructor() { this.p = []; this.n = []; this.uv = []; this.t = []; this.w = []; this.i = []; }
  get count() { return this.p.length / 3; }
  /** position, normal, uv, tint (r,g,b,solid), sway */
  v(p, n, u, v, t, w) { this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.uv.push(u, v); this.t.push(t[0], t[1], t[2], t[3]); this.w.push(w); return this.count - 1; }
  tri(a, b, c) { this.i.push(a, b, c); }
  done() {
    const g = new THREE.BufferGeometry(), A = (a, n) => new THREE.BufferAttribute(new Float32Array(a), n);
    g.setAttribute('position', A(this.p, 3));
    g.setAttribute('normal', A(this.n, 3));
    g.setAttribute('uv', A(this.uv, 2));
    g.setAttribute('aTint', A(this.t, 4));
    g.setAttribute('aW', A(this.w, 1));
    g.setIndex(this.i);
    g.computeBoundingSphere();
    return g;
  }
}

/* ------------------------------------------------------------ coconut palm */

/** One palm in three levels of detail (0 = close up). Same shape in all of them. */
export function palm(seed, lod) {
  const rnd = mulberry32(seed), bark = new Geo(), leaf = new Geo();
  const height = 7.2 + rnd() * 3.6, bend = 0.7 + rnd() * 2.6, sway = (rnd() - 0.5) * 0.7, twist = rnd() * 6.28;
  const at = (t, o) => o.set(bend * t * t * (1.25 - 0.25 * t), height * t, Math.sin(t * 3.1) * sway);
  const rad = (t) => 0.115 + 0.075 * (1 - t) + 0.17 * Math.exp(-t * 16) + 0.03 * smoothstep(0.93, 1, t);
  const rings = [44, 12, 5][lod], seg = [11, 7, 4][lod];
  const c = new V(), d = new V(), T = new V(), X = new V(), Z = new V(), P = new V(), N = new V();
  for (let j = 0; j <= rings; j++) {
    const t = j / rings;
    at(t, c); at(Math.min(1, t + 0.01), d); T.copy(d); at(Math.max(0, t - 0.01), d); T.sub(d).normalize();
    X.set(1, 0, 0).addScaledVector(T, -T.x).normalize();
    Z.crossVectors(X, T);
    const r = rad(t) * (lod === 0 ? 1 + 0.05 * (j % 2) * (1 - 0.5 * t) : 1);
    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2 + twist;
      N.copy(X).multiplyScalar(Math.cos(a)).addScaledVector(Z, Math.sin(a));
      P.copy(c).addScaledVector(N, r);
      const s = 0.82 + 0.3 * rnd() * (lod === 0 ? 1 : 0.4);
      bark.v(P, N, (k / seg) * 2, (t * height) / 1.7, [s, s, s, 0], 0.32 * t * t);
    }
    if (j) for (let k = 0; k < seg; k++) { const a = (j - 1) * (seg + 1) + k, b = a + seg + 1; bark.tri(a, b, a + 1); bark.tri(a + 1, b, b + 1); }
  }
  const top = at(1, new V());
  // coconuts
  if (lod < 2) for (let i = 0, n = 5 + Math.floor(rnd() * 5); i < n; i++) {
    const a = rnd() * 6.28, g = new THREE.IcosahedronGeometry(0.135 + rnd() * 0.035, lod ? 0 : 2), q = g.attributes.position, ox = Math.cos(a) * 0.24, oz = Math.sin(a) * 0.24, oy = -0.12 - rnd() * 0.3;
    const green = rnd() < 0.45, tint = green ? [0.17, 0.2, 0.045, 1] : [0.16, 0.085, 0.035, 1];
    const s = bark.count;
    for (let k = 0; k < q.count; k++) { N.fromBufferAttribute(q, k); P.copy(N); P.y *= 1.18; P.add(top); P.x += ox; P.y += oy; P.z += oz; bark.v(P, N.normalize(), 0, 0, tint, 0.34); }
    for (let k = 0; k < q.count; k += 3) bark.tri(s + k, s + k + 1, s + k + 2);
  }
  // fronds: young ones stand up in the middle, old ones hang down outside
  const nF = [25, 17, 10][lod], segs = [11, 5, 3][lod], H = new V(), S = new V(), U = new V(), A = new V(), nn = new V();
  const all = [];
  for (let k = 0; k < 25; k++) all.push([rnd(), rnd(), rnd(), rnd(), rnd(), rnd()]);
  const frond = (yaw, e0, curl, len, half, tint, roll0, dead) => {
    H.set(Math.cos(yaw), 0, Math.sin(yaw));
    let e = e0;
    P.copy(top).addScaledVector(H, 0.10);
    P.y += dead ? -0.12 : 0.05;
    const row = [];
    for (let s = 0; s <= segs; s++) {
      const u = s / segs;
      e = e0 - curl * Math.pow(u, 1.3);
      T.copy(H).multiplyScalar(Math.cos(e)); T.y = Math.sin(e);
      U.copy(H).multiplyScalar(-Math.sin(e)); U.y = Math.cos(e);
      const roll = roll0 * u;
      S.set(-H.z, 0, H.x);
      A.copy(S).multiplyScalar(Math.cos(roll)).addScaledVector(U, Math.sin(roll));
      nn.copy(U).multiplyScalar(Math.cos(roll)).addScaledVector(S, -Math.sin(roll));
      const hang = (dead ? 0.9 : 0.22) + 0.62 * u, w = half * (lod === 2 ? 1.25 : 1), ca = Math.cos(hang), sa = Math.sin(hang);
      const L = P.clone().addScaledVector(A, -ca * w).addScaledVector(nn, -sa * w), R = P.clone().addScaledVector(A, ca * w).addScaledVector(nn, -sa * w);
      const nL = nn.clone().multiplyScalar(ca).addScaledVector(A, -sa), nR = nn.clone().multiplyScalar(ca).addScaledVector(A, sa), sw = 0.34 + 0.9 * u * u;
      row.push([leaf.v(L, nL, 0.02, u, tint, sw + 0.12), leaf.v(P, nL, 0.5, u, tint, sw), leaf.v(P, nR, 0.5, u, tint, sw), leaf.v(R, nR, 0.98, u, tint, sw + 0.12)]);
      P.addScaledVector(T, len / segs);
      if (s) {
        const a = row[s - 1], b = row[s];
        leaf.tri(a[0], b[0], a[1]); leaf.tri(a[1], b[0], b[1]);
        leaf.tri(a[2], b[2], a[3]); leaf.tri(a[3], b[2], b[3]);
      }
    }
  };
  for (let k = 0; k < nF; k++) {
    const r = all[Math.round((k / nF) * 24)], q = (k + 0.5) / nF; // 0 = youngest
    const shade = 0.72 + 0.5 * r[0], old = smoothstep(0.7, 1, q) * r[1];
    const tint = [shade * (0.86 + old * 1.1), shade * (0.95 + old * 0.35), shade * (1 - old * 0.3), 0];
    frond(k * 2.39996 + r[2] * 0.35, lerp(1.28, -0.35, Math.pow(q, 0.8)) + (r[3] - 0.5) * 0.25, lerp(0.75, 1.35, q) + r[4] * 0.45, lerp(2.6, 4.5, smoothstep(0, 0.3, q)) * (0.9 + 0.22 * r[5]), lod === 2 ? 0.62 : 0.56, tint, (r[1] - 0.5) * 1.5, false);
  }
  if (lod < 2) for (let k = 0, n = 2 + Math.floor(rnd() * 4); k < n; k++) frond(rnd() * 6.28, -1.0 - rnd() * 0.35, 0.25, 2.2 + rnd() * 1.2, 0.34, [2.3, 1.15, 0.6, 0], rnd() - 0.5, true); // dry ones
  return { bark: bark.done(), leaf: leaf.done() };
}

/* ------------------------------------------------------------ jungle trees and bushes: clouds of leafy cards */

/** o: { blobs: [[x, y, z, r]...], cards, size, cells, trunk: height or 0, core } */
export function leafy(seed, o) {
  const rnd = mulberry32(seed), g = new Geo(), mid = new V(), P = new V(), N = new V(), D = new V(), A = new V(), B = new V(), E = new V(), Q = new V();
  let w = 0;
  for (const b of o.blobs) { mid.x += b[0] * b[3]; mid.y += b[1] * b[3]; mid.z += b[2] * b[3]; w += b[3]; }
  mid.multiplyScalar(1 / w);
  let lo = 1e9, hi = -1e9;
  for (const b of o.blobs) { lo = Math.min(lo, b[1] - b[3]); hi = Math.max(hi, b[1] + b[3]); }
  const total = o.blobs.reduce((s, b) => s + b[3] * b[3], 0);
  let k = 0;
  for (const b of o.blobs) {
    const n = Math.max(2, Math.round((o.cards * b[3] * b[3]) / total));
    for (let i = 0; i < n; i++, k++) {
      const y = lerp(1, -0.45, (i + 0.5) / n), a = i * 2.39996 + rnd() * 0.8, r = Math.sqrt(Math.max(0, 1 - y * y));
      D.set(Math.cos(a) * r, y, Math.sin(a) * r);
      const f = 0.58 + 0.40 * rnd();
      P.set(b[0], b[1], b[2]).addScaledVector(D, b[3] * f);
      // smooth light over the whole crown, as if it was one soft shape
      N.copy(P).sub(mid).normalize().multiplyScalar(0.55).addScaledVector(D, 0.75).add(E.set(0, 0.25, 0)).normalize();
      E.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(1.3).add(D).normalize();
      A.set(-E.z, 0, E.x); if (A.lengthSq() < 0.01) A.set(1, 0, 0);
      A.normalize(); B.crossVectors(E, A);
      const roll = rnd() * 6.28, cr = Math.cos(roll), sr = Math.sin(roll), s = o.size * b[3] * (0.8 + 0.45 * rnd());
      Q.copy(A).multiplyScalar(cr).addScaledVector(B, sr); B.multiplyScalar(cr).addScaledVector(A, -sr); A.copy(Q);
      const open = clamp(0.30 + 0.75 * smoothstep(lo, hi, P.y) + 0.25 * (f - 0.8), 0.28, 1), sh = open * (0.8 + 0.42 * rnd());
      const cell = o.cells[Math.floor(rnd() * o.cells.length)], cu = (cell % 2) * 0.5, cv = Math.floor(cell / 2) * 0.5, hue = rnd();
      const t = [sh * (0.82 + 0.26 * hue), sh, sh * (0.85 + 0.2 * rnd()), 0], sw = 0.10 + 0.30 * smoothstep(lo, hi, P.y), v0 = g.count;
      for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        Q.copy(P).addScaledVector(A, x * s).addScaledVector(B, z * s);
        E.copy(N).addScaledVector(A, x * 0.3).addScaledVector(B, z * 0.3).normalize();
        g.v(Q, E, cu + (x * 0.485 + 0.5) * 0.5, cv + (z * 0.485 + 0.5) * 0.5, t, sw);
      }
      g.tri(v0, v0 + 1, v0 + 2); g.tri(v0, v0 + 2, v0 + 3);
    }
  }
  if (o.core) { // dark middle, so no light shines straight through
    let rx = 0;
    for (const b of o.blobs) rx = Math.max(rx, Math.hypot(b[0] - mid.x, b[2] - mid.z) + b[3] * 0.25);
    const c = new THREE.IcosahedronGeometry(1, 1), q = c.attributes.position, v0 = g.count, ry = (hi - lo) * 0.27;
    for (let i = 0; i < q.count; i++) { P.fromBufferAttribute(q, i); N.copy(P).normalize(); P.set(P.x * rx * 0.62 + mid.x, P.y * ry + mid.y, P.z * rx * 0.62 + mid.z); g.v(P, N, (o.cells[0] % 2) * 0.5 + 0.25 + 0.2 * Math.sin(P.x * 1.9 + P.z * 1.2), Math.floor(o.cells[0] / 2) * 0.5 + 0.25 + 0.2 * Math.sin(P.y * 2.1 + P.z * 0.9 - P.x * 0.7), [0.36, 0.40, 0.34, 0.5], 0.1); }
    for (let i = 0; i < q.count; i += 3) g.tri(v0 + i, v0 + i + 1, v0 + i + 2);
  }
  if (o.trunk) {
    const top = mid, s = 6, v0 = g.count, R = o.trunk;
    for (let j = 0; j <= 3; j++) for (let i = 0; i <= s; i++) {
      const a = (i / s) * 6.283, t = j / 3, r = R * (1 - 0.55 * t) * (1 + 0.6 * Math.exp(-t * 9));
      N.set(Math.cos(a), 0, Math.sin(a));
      P.set(top.x * t * t + N.x * r, top.y * t - 0.4 * (1 - t), top.z * t * t + N.z * r);
      g.v(P, N, 0, 0, [0.085, 0.066, 0.050, 1], 0.05 * t);
    }
    for (let j = 0; j < 3; j++) for (let i = 0; i < s; i++) { const a = v0 + j * (s + 1) + i, b = a + s + 1; g.tri(a, b, a + 1); g.tri(a + 1, b, b + 1); }
  }
  return g.done();
}

/** Tree crowns are a few round shapes grown together. */
export function crown(seed) {
  const r = mulberry32(seed), n = 5 + Math.floor(r() * 3), out = [], H = 3.9 + r() * 1.7;
  for (let i = 0; i < n; i++) { const a = (i / n) * 6.283 + r(), d = 1.5 + r() * 1.2; out.push([Math.cos(a) * d, H + (r() - 0.6) * 1.9, Math.sin(a) * d, 1.45 + r() * 0.85]); }
  out.push([(r() - 0.5) * 1.2, H + 1.0 + r() * 0.8, (r() - 0.5) * 1.2, 1.9 + r() * 0.6]);
  return out;
}

export function tuft(seed, n = 5) {
  const rnd = mulberry32(seed), g = new Geo(), P = new V(), N = new V(0, 1, 0), A = new V();
  for (let i = 0; i < n; i++) {
    const a = rnd() * 3.1416, h = 0.55 + rnd() * 0.4, w = 0.36 + rnd() * 0.16, ox = (rnd() - 0.5) * 0.5, oz = (rnd() - 0.5) * 0.5, lean = (rnd() - 0.5) * 0.35, s = 0.8 + rnd() * 0.4, v0 = g.count;
    A.set(Math.cos(a), 0, Math.sin(a));
    for (let j = 0; j <= 2; j++) for (const x of [-1, 1]) {
      const t = j / 2, k = (0.45 + 0.55 * t) * s;
      P.set(ox + A.x * x * w - A.z * lean * t * t, h * t - 0.06, oz + A.z * x * w + A.x * lean * t * t);
      g.v(P, N, 0.5 + (x * 0.485 + 0.5) * 0.5, 0.505 + t * 0.485, [k * 1.05, k, k * 0.8, 0], 0.5 * t * t);
    }
    for (let j = 0; j < 2; j++) { const b = v0 + j * 2; g.tri(b, b + 1, b + 2); g.tri(b + 1, b + 3, b + 2); }
  }
  return g.done();
}

/* ------------------------------------------------------------ boulders */

/** A boulder: rounded where the sea worked on it, split along flat planes, cracked. Fits the old rock's size. */
export function boulder(seed, detail) {
  const rnd = mulberry32(seed), planes = [];
  for (let i = 0; i < 15; i++) {
    const y = rnd() * 2 - 1, a = rnd() * 6.283, r = Math.sqrt(1 - y * y);
    planes.push([Math.cos(a) * r, y, Math.sin(a) * r, 0.74 + rnd() * 0.28]);
  }
  const s = Math.floor(rnd() * 1000), P = new V();
  const shape = (d, o) => {
    let m = 1.12;
    for (const p of planes) { const c = d.x * p[0] + d.y * p[1] + d.z * p[2]; if (c > 0.05) { const v = p[3] / c; const h = clamp(0.5 + (0.5 * (m - v)) / 0.07, 0, 1); m = lerp(m, v, h) - 0.07 * h * (1 - h); } }
    const n = noise3(d.x * 2.1 + 9, d.y * 2.1, d.z * 2.1, s) * 0.09 + noise3(d.x * 5.2, d.y * 5.2 + 7, d.z * 5.2, s + 3) * 0.045 + noise3(d.x * 12, d.y * 12, d.z * 12 + 3, s + 5) * 0.018;
    const cr = Math.abs(noise3(d.x * 2.7 + 3, d.y * 4.0, d.z * 2.7, s + 9)), crack = Math.exp(-cr * cr * 260) * 0.055;
    return o.copy(d).multiplyScalar(m + n - crack).multiply(_sq);
  };
  const g = new THREE.IcosahedronGeometry(1, detail), q = g.attributes.position, nor = g.attributes.normal, tint = new Float32Array(q.count * 4), wv = new Float32Array(q.count);
  const d = new V(), a = new V(), b = new V(), p1 = new V(), p2 = new V(), e = 0.03;
  for (let i = 0; i < q.count; i++) {
    d.fromBufferAttribute(q, i).normalize();
    shape(d, P);
    a.set(-d.z, 0, d.x); if (a.lengthSq() < 1e-4) a.set(1, 0, 0);
    a.normalize(); b.crossVectors(d, a);
    shape(p1.copy(d).addScaledVector(a, e).normalize(), p1); shape(p2.copy(d).addScaledVector(b, e).normalize(), p2);
    p1.sub(P); p2.sub(P);
    const n = p1.cross(p2).normalize();
    if (n.dot(d) < 0) n.negate();
    q.setXYZ(i, P.x, P.y, P.z);
    nor.setXYZ(i, n.x, n.y, n.z);
    tint.set([1, 1, 1, 0], i * 4);
  }
  g.setAttribute('aTint', new THREE.BufferAttribute(tint, 4));
  g.setAttribute('aW', new THREE.BufferAttribute(wv, 1));
  g.computeBoundingSphere();
  return g;
}
const _sq = new V(1, 0.8, 1);

/* ------------------------------------------------------------ painted pictures with cut-out edges */

/** Paint on a canvas and give back a texture whose edges keep the right colour (no dark outlines when far away). */
function cutout(w, h, back, draw) {
  const a = document.createElement('canvas'), b = document.createElement('canvas');
  a.width = b.width = w;
  a.height = b.height = h;
  const A = a.getContext('2d', { willReadFrequently: true }), B = b.getContext('2d', { willReadFrequently: true });
  draw(A, w, h);
  B.fillStyle = back;
  B.fillRect(0, 0, w, h);
  for (const r of [6, 3, 1.5, 0]) for (let i = 0; i < (r ? 6 : 1); i++) { const t = (i / 6) * 6.283; B.drawImage(a, Math.cos(t) * r, Math.sin(t) * r); }
  const x = A.getImageData(0, 0, w, h).data, y = B.getImageData(0, 0, w, h).data, out = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const s = ((h - 1 - j) * w + i) * 4, d = (j * w + i) * 4;
    out[d] = y[s]; out[d + 1] = y[s + 1]; out[d + 2] = y[s + 2]; out[d + 3] = x[s + 3];
  }
  const t = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

const rgb = (r, g, b, a = 1) => `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${a})`;

export function frondPicture(k) {
  const w = 256 * k, h = 1024 * k, rnd = mulberry32(5);
  return cutout(w, h, rgb(72, 92, 36), (c) => {
    const n = 92;
    c.lineCap = 'round';
    for (const side of [-1, 1]) for (let i = 0; i < n; i++) {
      const v = 0.035 + (i / n) * 0.955 + (rnd() - 0.5) * 0.006, y = h * (1 - v);
      const L = w * 0.485 * (0.35 + 0.65 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.16 + v * 0.80)), 0.7)) * (0.86 + rnd() * 0.16);
      const ang = lerp(0.42, 1.0, v) + (rnd() - 0.5) * 0.14, len = Math.min(L / Math.cos(ang), w * 0.9), W = w * lerp(0.021, 0.014, v) * (0.85 + rnd() * 0.35);
      const x1 = w / 2 + side * Math.cos(ang) * len, y1 = y - Math.sin(ang) * len, cx = w / 2 + side * Math.cos(ang * 0.7) * len * 0.55, cy = y - Math.sin(ang * 0.7) * len * 0.5;
      const t = rnd(), R = 58 + 34 * t, G = 88 + 34 * t, Bl = 30 + 14 * rnd(), dry = rnd() < 0.10 ? 0.6 : 0;
      const g = c.createLinearGradient(w / 2, y, x1, y1);
      g.addColorStop(0, rgb(R * 0.75, G * 0.78, Bl)); g.addColorStop(0.55, rgb(R + dry * 40, G + dry * 6, Bl)); g.addColorStop(1, rgb(R * 1.25 + 30 * t, G * 1.02, Bl * 0.9));
      const nx = -(y1 - y), ny = x1 - w / 2, l = Math.hypot(nx, ny) || 1, ox = (nx / l) * W, oy = (ny / l) * W;
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(w / 2 - ox * 0.5, y - oy * 0.5);
      c.quadraticCurveTo(cx - ox, cy - oy, x1, y1);
      c.quadraticCurveTo(cx + ox, cy + oy, w / 2 + ox * 0.5, y + oy * 0.5);
      c.fill();
      c.strokeStyle = rgb(150, 165, 92, 0.42); // fold in the middle
      c.lineWidth = Math.max(1, W * 0.22);
      c.beginPath(); c.moveTo(w / 2, y); c.quadraticCurveTo(cx, cy, x1, y1); c.stroke();
      c.fillStyle = rgb(12, 26, 6, 0.26);    // its shaded half
      c.beginPath(); c.moveTo(w / 2, y); c.quadraticCurveTo(cx, cy, x1, y1); c.quadraticCurveTo(cx + ox * side, cy + oy * side, w / 2 + ox * 0.5 * side, y + oy * 0.5 * side); c.fill();
    }
    const g = c.createLinearGradient(0, h, 0, 0);
    g.addColorStop(0, rgb(142, 122, 62)); g.addColorStop(0.5, rgb(128, 132, 58)); g.addColorStop(1, rgb(98, 118, 46));
    c.fillStyle = g;
    c.beginPath(); c.moveTo(w * 0.462, h); c.lineTo(w * 0.538, h); c.lineTo(w * 0.504, h * 0.02); c.lineTo(w * 0.496, h * 0.02); c.fill();
  });
}

/** Four pictures: broad leaves, other broad leaves with blossom, big jungle leaves, grass. */
export function leafPicture(size) {
  const s = size / 2, rnd = mulberry32(77);
  return cutout(size, size, rgb(48, 66, 26), (c) => {
    const leaf = (x, y, a, L, W, col, fold) => {
      c.save();
      c.translate(x, y); c.rotate(a);
      const g = c.createLinearGradient(0, 0, L, 0);
      g.addColorStop(0, rgb(col[0] * 0.55, col[1] * 0.58, col[2] * 0.6)); g.addColorStop(0.6, rgb(...col)); g.addColorStop(1, rgb(col[0] * 1.2, col[1] * 1.12, col[2]));
      c.fillStyle = g;
      c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(L * 0.25, -W, L * 0.7, -W * 0.9, L, 0); c.bezierCurveTo(L * 0.7, W * 0.9, L * 0.25, W, 0, 0); c.fill();
      c.fillStyle = rgb(8, 18, 4, fold);
      c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(L * 0.25, W, L * 0.7, W * 0.9, L, 0); c.closePath(); c.fill();
      c.strokeStyle = rgb(col[0] * 1.5 + 24, col[1] * 1.35 + 20, col[2] * 1.4 + 14, 0.65);
      c.lineWidth = Math.max(1, W * 0.10);
      c.beginPath(); c.moveTo(0, 0); c.lineTo(L * 0.96, 0); c.stroke();
      c.lineWidth = Math.max(0.6, W * 0.045);
      c.globalAlpha = 0.5;
      for (let i = 1; i < 7; i++) { const q = (i / 7.5) * L, e = W * 0.7 * Math.sin((i / 7.5) * 3.0); c.beginPath(); c.moveTo(q, 0); c.lineTo(q + L * 0.09, -e); c.moveTo(q, 0); c.lineTo(q + L * 0.09, e); c.stroke(); }
      c.restore();
    };
    const cluster = (ox, oy, n, L0, W0, base, spread) => {
      c.save();
      c.beginPath(); c.rect(ox, oy, s, s); c.clip();
      const mx = ox + s / 2, my = oy + s / 2;
      c.strokeStyle = rgb(58, 46, 30); c.lineWidth = s * 0.008;
      for (let i = 0; i < 9; i++) { const a = i * 0.698 + rnd() * 0.5; c.beginPath(); c.moveTo(mx, my); c.quadraticCurveTo(mx + Math.cos(a + 0.3) * s * 0.2, my + Math.sin(a + 0.3) * s * 0.2, mx + Math.cos(a) * s * 0.4, my + Math.sin(a) * s * 0.4); c.stroke(); }
      for (let i = 0; i < n; i++) {
        const q = i / n, a = rnd() * 6.283, d = Math.sqrt(rnd()) * s * lerp(0.36, 0.22, q), l = L0 * s * (0.75 + rnd() * 0.5) * lerp(1, 0.85, q), k = lerp(0.55, 1.12, q) * (0.82 + rnd() * 0.36), yel = rnd() * rnd();
        const room = s * 0.49 - d; // stay inside the picture
        leaf(mx + Math.cos(a) * d, my + Math.sin(a) * d, a + (rnd() - 0.5) * spread, Math.min(l, room * 1.02), W0 * s * (0.8 + rnd() * 0.4), [base[0] * k * (1 + yel * 0.7), base[1] * k * (1 + yel * 0.18), base[2] * k], 0.10 + rnd() * 0.24);
      }
      c.restore();
    };
    // canvas y runs down, the picture's v runs up: row 0 (v 0..0.5) is the lower half
    cluster(0, s, 250, 0.125, 0.027, [70, 98, 36], 1.6);
    cluster(s, s, 300, 0.092, 0.027, [82, 104, 38], 1.9);
    for (let i = 0; i < 26; i++) { // a little blossom
      const a = rnd() * 6.283, d = Math.sqrt(rnd()) * s * 0.3, x = s * 1.5 + Math.cos(a) * d, y = s * 1.5 + Math.sin(a) * d, r = s * 0.010;
      c.fillStyle = rnd() < 0.5 ? rgb(226, 86, 108) : rgb(238, 150, 160);
      for (let k = 0; k < 5; k++) { c.beginPath(); c.arc(x + Math.cos(k * 1.257) * r, y + Math.sin(k * 1.257) * r, r * 0.8, 0, 6.3); c.fill(); }
      c.fillStyle = rgb(250, 220, 120); c.beginPath(); c.arc(x, y, r * 0.5, 0, 6.3); c.fill();
    }
    cluster(0, 0, 70, 0.22, 0.046, [58, 92, 34], 0.9);
    // grass: blades from the lower edge of the last picture
    c.save();
    c.beginPath(); c.rect(s, 0, s, s); c.clip();
    for (let i = 0; i < 120; i++) {
      const q = i / 120, x = s + s * (0.06 + 0.88 * rnd()), l = s * (0.38 + 0.60 * rnd()) * (0.42 + 0.58 * Math.sin(3.1416 * clamp((x - s) / s, 0, 1))) * lerp(1, 0.8, q), lean = (rnd() - 0.5) * s * 0.34, W = s * (0.006 + 0.006 * rnd()), k = lerp(0.6, 1.15, q) * (0.85 + rnd() * 0.3), dry = rnd() < 0.24;
      const g = c.createLinearGradient(0, s, 0, s - l), col = dry ? [150, 130, 74] : [92, 112, 42];
      g.addColorStop(0, rgb(col[0] * k * 0.55, col[1] * k * 0.6, col[2] * k * 0.6)); g.addColorStop(1, rgb(col[0] * k * 1.2, col[1] * k * 1.12, col[2] * k));
      const tx = clamp(x + lean, s * 1.02, s * 1.98);
      c.fillStyle = g;
      c.beginPath(); c.moveTo(x - W, s); c.quadraticCurveTo(x - W * 0.8 + lean * 0.2, s - l * 0.6, tx, s - l); c.quadraticCurveTo(x + W * 0.8 + lean * 0.2, s - l * 0.6, x + W, s); c.fill();
    }
    c.restore();
  });
}
