// HYPER REALISTIC land: beaches that run on under water, grass, rock and jungle, and the mountains on the horizon.
// The ground under a boat is exactly the one the physics uses (world.islandHeight); only the hills get extra shape.
import * as THREE from 'three';
import { mulberry32, smoothstep, clamp, lerp } from '../util.js';
import { bakeSurface } from './gpu.js';
import { H, COMMON, SHADOW, lite } from './glsl.js';
import { LAYER } from './shadow.js';
import { seaFloor, RIPPLE_TILE } from './ocean.js';
import { palm, leafy, crown, tuft, boulder, vnoise, fbm, frondPicture, leafPicture } from './plants.js';

const TAU = Math.PI * 2;

/* ------------------------------------------------------------ painted ground */

const SAND = /* glsl */ `
void surf(vec2 uv, out vec3 col, out float h, out float rough, out float ao) {
  float big = fbm(uv, vec2(3.0), 4, 0.5, 1.0), mid = fbm(uv, vec2(11.0), 4, 0.55, 20.0);
  float w = fbm(uv, vec2(3.0, 4.0), 3, 0.5, 41.0);
  float rip = 0.5 + 0.5 * sin((uv.y * 17.0 + w * 1.5) * 6.2831853);
  rip = pow(rip, 1.5) * smoothstep(-0.25, 0.35, fbm(uv, vec2(2.0), 2, 0.5, 60.0));
  vec3 g = h2(floor(uv * 700.0), 3.0), g2 = h2(floor(uv * 350.0), 8.0);
  vec3 c = cells(uv, vec2(26.0), 1.0, 5.0), c2 = cells(uv + 0.3, vec2(60.0), 1.0, 15.0);
  float shell = (1.0 - smoothstep(0.06, 0.10, c.x)) * step(0.80, c.z), bit = (1.0 - smoothstep(0.08, 0.16, c2.x)) * step(0.62, c2.z);
  h = 0.46 + big * 0.26 + mid * 0.20 + rip * 0.10 + (g.x - 0.5) * 0.018 + shell * 0.09 + bit * 0.03;
  col = mix(vec3(0.50, 0.405, 0.285), vec3(0.70, 0.595, 0.445), clamp(0.5 + big * 0.7 + mid * 0.5, 0.0, 1.0));
  col *= 0.90 + 0.22 * g.y;
  col = mix(col, vec3(0.20, 0.15, 0.10), step(0.965, g2.x) * 0.45);
  col = mix(col, vec3(0.90, 0.83, 0.74), step(0.955, g2.y) * 0.5);
  col = mix(col, mix(vec3(0.86, 0.79, 0.70), vec3(0.70, 0.45, 0.36), step(0.93, c.z)), shell * 0.85);
  col = mix(col, vec3(0.30, 0.22, 0.15), bit * 0.35);
  ao = clamp(0.80 + (big + mid) * 0.35 + rip * 0.15, 0.35, 1.0);
  rough = 0.94 - 0.2 * shell;
}`;

const GRASS = /* glsl */ `
float blades(vec2 uv, vec2 per, float s, out float id) {
  // thin strokes lying in many directions
  float best = 0.0; id = 0.0;
  for (int k = 0; k < 3; k++) {
    vec3 c = cells(uv + float(k) * 0.37, per, 1.0, s + float(k) * 7.0);
    vec2 p = uv * per, i = floor(p);
    float a = c.z * 6.2831853;
    vec3 q = h2(mod(i, per), s + float(k) * 7.0);
    float v = (1.0 - smoothstep(0.0, 0.55, c.x)) * (0.6 + 0.4 * sin(a + c.x * 9.0));
    if (v > best) { best = v; id = c.z; }
  }
  return best;
}
void surf(vec2 uv, out vec3 col, out float h, out float rough, out float ao) {
  float big = fbm(uv, vec2(4.0), 4, 0.55, 1.0), mid = fbm(uv, vec2(14.0), 4, 0.6, 9.0), id, id2;
  vec2 w = uv + vec2(fbm(uv, vec2(9.0), 2, 0.5, 70.0), fbm(uv, vec2(9.0), 2, 0.5, 80.0)) * 0.02;
  float b = blades(w * vec2(1.0), vec2(34.0), 11.0, id), b2 = blades(w, vec2(88.0, 70.0), 31.0, id2);
  float fine = gn(uv * 256.0, vec2(256.0), 90.0);
  h = clamp(0.30 + big * 0.22 + mid * 0.22 + b * 0.24 + b2 * 0.16 + fine * 0.05, 0.0, 1.0);
  vec3 lo = vec3(0.018, 0.030, 0.008), hi = vec3(0.100, 0.135, 0.032), dry = vec3(0.225, 0.180, 0.075);
  col = mix(lo, hi, clamp(h * 1.5 - 0.15 + (id - 0.5) * 0.3, 0.0, 1.0));
  col = mix(col, dry, clamp(smoothstep(0.55, 1.0, id2) * 0.35 + smoothstep(0.15, 0.6, big) * 0.35, 0.0, 1.0));
  float soil = smoothstep(0.12, 0.40, -mid - big * 0.5);
  col = mix(col, vec3(0.085, 0.055, 0.032), soil * 0.7);
  ao = clamp(0.25 + h * 1.15, 0.2, 1.0);
  rough = 0.92;
}`;

const ROCK = /* glsl */ `
void surf(vec2 uv, out vec3 col, out float h, out float rough, out float ao) {
  vec2 w = uv + vec2(fbm(uv, vec2(4.0), 4, 0.5, 1.0), fbm(uv, vec2(4.0), 4, 0.5, 11.0)) * 0.05;
  float big = fbm(uv, vec2(3.0), 5, 0.55, 21.0), r = ridged(w, vec2(4.0, 6.0), 5, 0.52, 31.0), fine = fbm(uv, vec2(40.0), 4, 0.6, 5.0);
  vec3 a = cells(w, vec2(5.0, 8.0), 0.9, 3.0), b = cells(w + 0.2, vec2(13.0, 18.0), 0.95, 6.0);
  float ck = 1.0 - smoothstep(0.0, 0.07, a.y - a.x), ck2 = 1.0 - smoothstep(0.0, 0.09, b.y - b.x);
  float layer = 0.5 + 0.5 * sin((uv.y * 12.0 + big * 2.2) * 6.2831853);
  h = clamp(0.42 + big * 0.24 + r * 0.20 + (a.z - 0.5) * 0.20 + (b.z - 0.5) * 0.07 + fine * 0.10 + layer * 0.05 - ck * 0.26 - ck2 * 0.09, 0.0, 1.0);
  col = mix(vec3(0.105, 0.095, 0.085), vec3(0.285, 0.262, 0.232), clamp(h * 1.25 - 0.1 + fine * 0.25, 0.0, 1.0));
  col = mix(col, vec3(0.30, 0.20, 0.12), smoothstep(0.10, 0.45, fbm(uv, vec2(5.0), 4, 0.55, 51.0)) * 0.35);           // rust
  float li = smoothstep(0.20, 0.34, fbm(uv, vec2(11.0), 5, 0.6, 61.0)) * smoothstep(0.38, 0.55, h);
  col = mix(col, mix(vec3(0.36, 0.37, 0.30), vec3(0.30, 0.28, 0.10), step(0.6, a.z)), li * 0.55);                       // lichen
  col *= 1.0 - ck * 0.65 - ck2 * 0.25;
  ao = clamp(0.35 + h * 0.95 - ck * 0.4, 0.1, 1.0);
  rough = 0.86 - li * 0.1;
}`;

const BARK = /* glsl */ `
void surf(vec2 uv, out vec3 col, out float h, out float rough, out float ao) {
  float w = fbm(uv, vec2(3.0, 6.0), 4, 0.5, 1.0);
  float y = uv.y * 13.0 + w * 0.55, f = fract(y), id = h2(vec2(mod(floor(y), 13.0), 0.0), 4.0).x;
  float ring = smoothstep(0.0, 0.10, f) * (1.0 - smoothstep(0.74, 1.0, f) * 0.75);
  float fib = fbm(uv, vec2(48.0, 5.0), 3, 0.55, 9.0), crack = smoothstep(0.55, 0.8, vn(uv * vec2(30.0, 9.0), vec2(30.0, 9.0), 3.0));
  h = clamp(0.30 + ring * 0.40 + fib * 0.24 + (id - 0.5) * 0.16 - crack * 0.22, 0.0, 1.0);
  col = mix(vec3(0.085, 0.066, 0.050), vec3(0.330, 0.285, 0.230), clamp(h * 1.15 + (id - 0.5) * 0.35, 0.0, 1.0));
  col = mix(col, vec3(0.42, 0.42, 0.37), smoothstep(0.25, 0.55, fbm(uv, vec2(5.0, 7.0), 4, 0.6, 71.0)) * 0.4);
  ao = clamp(0.3 + h, 0.2, 1.0); rough = 0.9;
}`;

/* ------------------------------------------------------------ shader pieces */

const ROCK3 = /* glsl */ `
uniform sampler2D tRockC, tRockN;
// rock painted on from three sides, so cliffs do not smear
void rock3(vec3 P, vec3 N, float tile, out vec4 c, out vec4 n, out vec3 bump) {
  vec3 w = pow(abs(N), vec3(4.0)); w /= w.x + w.y + w.z;
  vec3 q = P / tile;
  vec4 cx = texture2D(tRockC, q.zy), cy = texture2D(tRockC, q.xz), cz = texture2D(tRockC, q.xy);
  vec4 nx = texture2D(tRockN, q.zy), ny = texture2D(tRockN, q.xz), nz = texture2D(tRockN, q.xy);
  c = cx * w.x + cy * w.y + cz * w.z;
  n = nx * w.x + ny * w.y + nz * w.z;
  bump = vec3(0.0, nx.y * 2.0 - 1.0, nx.x * 2.0 - 1.0) * w.x + vec3(ny.x * 2.0 - 1.0, 0.0, ny.y * 2.0 - 1.0) * w.y + vec3(nz.x * 2.0 - 1.0, nz.y * 2.0 - 1.0, 0.0) * w.z;
}
`;

// sunlight under water: bent downwards, dimmer, and gathered into dancing lines by the ripples
export const UNDER = /* glsl */ `
uniform sampler2D uCaustic;
float hU = 0.0;
float causticAt(vec3 P) {
  float d = max(-P.y, 0.0), lod = clamp(abs(d - 1.3) * 0.7, 0.0, 5.0);
  vec2 q = (P.xz + uSun.xz * 1.1 * d) / ${RIPPLE_TILE.toFixed(2)};
  float a = textureLod(uCaustic, q * 0.62, lod).r, b = textureLod(uCaustic, vec2(q.y, -q.x) * 0.47 + 0.31, lod).r;
  return mix(1.0, pow(min(a, b) * 1.25, 1.5) + 0.12, smoothstep(0.05, 0.7, d));
}
`;
export const UNDER_LIGHT = /* glsl */ `
  if (hU > 0.0) {
    directLight.direction = normalize(mix(directLight.direction, (viewMatrix * vec4(normalize(vec3(uSun.x * 0.74, 0.67, uSun.z * 0.74)), 0.0)).xyz, hU));
    directLight.color *= mix(1.0, uSun.y * 1.9 * causticAt(vHW), hU);
  }
`;
export const UNDER_LITE = /* glsl */ `
  if (hU > 0.0) {
    L = normalize(mix(L, normalize(vec3(uSun.x * 0.74, 0.67, uSun.z * 0.74)), hU));
    sunC *= mix(1.0, uSun.y * 1.9 * causticAt(vHW), hU);
  }
`;

/* ------------------------------------------------------------ many copies of one thing, near ones detailed, far ones simple */

const _up = new THREE.Vector3(0, 1, 0), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _fr = new THREE.Frustum(), _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler();

const BINS = 256, _bin = new Uint32Array(BINS + 1), _vi = new Uint32Array(24000), _vo = new Uint32Array(24000), _vb = new Uint16Array(24000), _vd = new Float32Array(24000);

class Scatter {
  /** items: [{ m: Matrix4, r }] sorted by group; levels: [{ to: metres, parts: [[geometry, material]] }] */
  constructor(root, items, levels, { shadow = null, far = null, mirror = null, height = 4, tiny = 0.0024 } = {}) {
    this.tiny = tiny; // smaller than this (size / distance) is not worth drawing
    this.items = items;
    this.n = items.length;
    this.root = root;
    this.mat = new Float32Array(this.n * 16);
    this.pos = new Float32Array(this.n * 4);
    items.forEach((it, i) => {
      it.m.toArray(this.mat, i * 16);
      const e = it.m.elements, s = Math.hypot(e[4], e[5], e[6]);
      this.pos.set([e[12], e[13] + height * s * 0.5, e[14], it.r * s], i * 4);
    });
    this.groups = [];
    let a = 0;
    for (let i = 1; i <= this.n; i++) if (i === this.n || items[i].g !== items[a].g) {
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, y1 = -1e9;
      for (let j = a; j < i; j++) { const p = j * 4, r = this.pos[p + 3]; x0 = Math.min(x0, this.pos[p] - r); x1 = Math.max(x1, this.pos[p] + r); z0 = Math.min(z0, this.pos[p + 2] - r); z1 = Math.max(z1, this.pos[p + 2] + r); y1 = Math.max(y1, this.pos[p + 1] + r); }
      this.groups.push({ a, b: i, x: (x0 + x1) / 2, y: y1 / 2, z: (z0 + z1) / 2, r: Math.hypot(x1 - x0, z1 - z0, y1) / 2 });
      a = i;
    }
    const make = (geo, mat, n, layers, order = 0) => {
      const im = new THREE.InstancedMesh(geo, mat, n);
      im.frustumCulled = false;
      im.count = 0;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.layers.mask = 0;
      for (const l of layers) im.layers.enable(l);
      im.matrixAutoUpdate = false;
      im.renderOrder = order;
      root.add(im);
      return im;
    };
    this.levels = levels.map((l, k) => ({ to: l.to, n: 0, m: l.parts.map(([g, m]) => make(g, m, this.n, [0], m.alphaToCoverage ? 1 + k : 0)) }));
    this.mirror = mirror && { n: 0, to: mirror.to, m: mirror.parts.map(([g, m]) => make(g, m, this.n, [LAYER.MIRROR])) };
    this.max = levels[levels.length - 1].to;
    this.shadow = shadow && shadow.parts.map(([g, m]) => make(g, m, this.n, [LAYER.SHADOW_X]));
    this.shadowTo = shadow ? shadow.to : 0;
    this.sx = 1e9;
    if (far) for (const [g, m] of far.parts) {
      const im = make(g, m, this.n, [LAYER.FAR_X]);
      im.instanceMatrix.array.set(this.mat);
      im.count = this.n;
      im.instanceMatrix.needsUpdate = true;
    }
  }

  put(im, k, i) {
    const a = im.instanceMatrix.array, o = i * 16, b = k * 16, M = this.mat;
    for (let j = 0; j < 16; j++) a[b + j] = M[o + j];
  }

  finish(im, n) {
    im.count = n;
    const a = im.instanceMatrix;
    a.clearUpdateRanges();
    if (n) { a.addUpdateRange(0, n * 16); a.needsUpdate = true; }
  }

  update(cam, planes) {
    const L = this.levels, P = this.pos, cx = cam.x, cy = cam.y, cz = cam.z;
    for (const l of L) l.n = 0;
    const M = this.mirror, tiny = this.tiny;
    if (M) M.n = 0;
    const out = (x, y, z, r) => { for (let i = 0; i < 6; i++) { const p = planes[i]; if (p.normal.x * x + p.normal.y * y + p.normal.z * z + p.constant < -r) return true; } return false; };
    const max = this.max;
    let n = 0;
    _bin.fill(0);
    for (const g of this.groups) {
      const d = Math.hypot(g.x - cx, g.z - cz);
      if (d - g.r > max || out(g.x, g.y, g.z, g.r)) continue;
      for (let i = g.a; i < g.b; i++) {
        const o = i * 4, x = P[o], y = P[o + 1], z = P[o + 2], dx = x - cx, dy = y - cy, dz = z - cz, dd = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dd > max || P[o + 3] < dd * tiny || out(x, y, z, P[o + 3] + 1)) continue;
        const b = Math.min(BINS - 1, (Math.sqrt(dd) * 5) | 0);
        _bin[b + 1]++;
        _vi[n] = i; _vd[n] = dd; _vb[n++] = b;
      }
    }
    for (let b = 0; b < BINS; b++) _bin[b + 1] += _bin[b];
    for (let j = 0; j < n; j++) _vo[_bin[_vb[j]]++] = j;
    for (let j = 0; j < n; j++) {
      const q = _vo[j], i = _vi[q], dd = _vd[q];
      let k = 0;
      while (dd > L[k].to) k++;
      for (const im of L[k].m) this.put(im, L[k].n, i);
      L[k].n++;
      if (M && dd < M.to) { for (const im of M.m) this.put(im, M.n, i); M.n++; }
    }
    for (const l of L) for (const im of l.m) this.finish(im, l.n);
    if (M) for (const im of M.m) this.finish(im, M.n);
    if (this.shadow && Math.hypot(cx - this.sx, cz - this.sz) > 9) {
      this.sx = cx; this.sz = cz;
      let n = 0;
      const to = this.shadowTo;
      for (const g of this.groups) {
        if (Math.hypot(g.x - cx, g.z - cz) - g.r > to) continue;
        for (let i = g.a; i < g.b; i++) if (Math.hypot(P[i * 4] - cx, P[i * 4 + 2] - cz) < to) { for (const im of this.shadow) this.put(im, n, i); n++; }
      }
      for (const im of this.shadow) this.finish(im, n);
    }
  }
}

/* ------------------------------------------------------------ the land */

export class Land {
  constructor(gpu, q) {
    this.gpu = gpu;
    this.q = q;
    const t = q.tex;
    this.tex = {
      sand: bakeSurface(gpu, t, SAND, { relief: 0.035, aniso: 12 }),
      grass: bakeSurface(gpu, t, GRASS, { relief: 0.05, aniso: 8 }),
      rock: bakeSurface(gpu, t, ROCK, { relief: 0.085, aniso: 8 }),
      bark: bakeSurface(gpu, t / 2, BARK, { relief: 0.030, aniso: 4 }),
    };
    this.pics = { frond: frondPicture(q.name === 'phone' ? 1 : 2), leaf: leafPicture(q.name === 'phone' ? 1024 : 2048) };
    this.root = new THREE.Group();
    this.root.matrixAutoUpdate = false;
    this.scatters = [];
    this.isles = [];
    this.last = { p: new THREE.Vector3(1e9, 0, 0), q: new THREE.Quaternion(), fov: 0 };
    this.makeMaterials();
    this.makeShapes();
  }

  makeMaterials() {
    const T = this.tex, u = (t) => ({ value: t });
    const rockU = { tRockC: u(T.rock.col), tRockN: u(T.rock.nrm) };

    this.ground = lite({
      uniforms: { ...rockU, tSandC: u(T.sand.col), tSandN: u(T.sand.nrm), tGrassC: u(T.grass.col), tGrassN: u(T.grass.nrm) },
      vpars: 'attribute vec3 aG; varying vec3 vG;', vend: 'vG = aG;', shadow: 'sunSeen', wet: true,
      pars: `varying vec3 vG;   // distance to the shore, rocky island, how much jungle stands here
        uniform sampler2D tSandC, tSandN, tGrassC, tGrassN; ${ROCK3}${UNDER}`,
      color: /* glsl */ `
        vec3 P = vHW, Ng = gN;
        vec4 m1 = ln4(P.xz * 0.045), m2 = ln4(P.xz * 0.17);
        float macro = m1.x * 0.6 + m2.x * 0.4;
        vec4 sc = texture2D(tSandC, P.xz / 3.3), sn = texture2D(tSandN, P.xz / 3.3), s2 = texture2D(tSandC, P.xz / 19.0 + 0.3), s2n = texture2D(tSandN, P.xz / 19.0 + 0.3);
        vec4 gc = texture2D(tGrassC, P.zx / 4.7), gn_ = texture2D(tGrassN, P.zx / 4.7);
        vec4 rc = vec4(0.2, 0.2, 0.2, 0.5), rn = vec4(0.5, 0.5, 0.9, 1.0); vec3 rb = vec3(0.0);
        if (vG.y > 0.01 || Ng.y < 0.93) rock3(P, Ng, 7.5, rc, rn, rb);
        // sand
        vec3 col = sc.rgb * mix(0.84, 1.14, s2.a);
        vec3 bump = vec3(sn.x * 2.0 - 1.0, 0.0, sn.y * 2.0 - 1.0) * 0.9 + vec3(s2n.x * 2.0 - 1.0, 0.0, s2n.y * 2.0 - 1.0) * 0.5;
        gR = 0.95; hAO = mix(1.0, sn.a, 0.6);
        // things the tide left behind
        vec4 m3 = ln4(P.xz * 1.3);
        float wr = smoothstep(0.16, 0.0, abs(P.y - 0.74 - (macro - 0.5) * 0.5)) * smoothstep(0.52, 0.72, m3.x * 0.6 + ln(P.xz * 5.0) * 0.4) * (1.0 - vG.y * 0.5);
        col = mix(col, vec3(0.055, 0.040, 0.024), wr * 0.7);
        // grass and undergrowth
        float line = mix(1.75, 1.05, vG.y) + (macro - 0.5) * 1.7;
        float g = smoothstep(-0.30, 0.40, (P.y - line) + (gc.a - 0.45) * 1.1);
        vec3 grass = gc.rgb * mix(0.72, 1.32, m2.y) * mix(vec3(1.0), vec3(1.35, 1.10, 0.75), smoothstep(0.45, 0.8, m1.y));
        grass = mix(grass, vec3(0.045, 0.034, 0.018) * (0.5 + gc.a), vG.z * 0.75);
        col = mix(col, grass, g);
        bump = mix(bump, vec3(gn_.y * 2.0 - 1.0, 0.0, gn_.x * 2.0 - 1.0) * 0.55, g);
        hAO = mix(hAO, gn_.a * mix(1.0, 0.5, vG.z), g);
        // bare rock where it is steep, and all over the rocky islands
        float steep = smoothstep(0.84, 0.68, Ng.y + (macro - 0.5) * 0.22 - (rc.a - 0.5) * 0.12) * smoothstep(1.0, 2.4, P.y);
        float bare = vG.y * smoothstep(0.25, 1.1, P.y + (macro - 0.5) * 1.2) * smoothstep(0.30, 0.52, macro * 0.6 + (1.0 - Ng.y) * 1.6 + (rc.a - 0.4) * 0.4);
        float r = clamp(max(steep, bare), 0.0, 1.0);
        r = smoothstep(0.25, 0.75, r + (rc.a - 0.5) * 0.5 * step(0.02, r));
        col = mix(col, rc.rgb * mix(0.75, 1.2, macro), r);
        bump = mix(bump, rb * 1.5, r);
        hAO = mix(hAO, rn.a, r);
        gR = mix(gR, rn.b, r);
        // the sea keeps the edge of the beach wet; each wave runs up a little
        float swash = 0.11 * sin(uTW * 0.66 + P.x * 0.06) + 0.05;
        float wet = 1.0 - smoothstep(0.10, 0.52, P.y - swash + (macro - 0.5) * 0.22 + (sc.a - 0.5) * 0.12);
        col *= mix(vec3(1.0), vec3(0.46, 0.43, 0.41), wet);
        float film = 1.0 - smoothstep(-0.02, 0.20, P.y - swash + (sc.a - 0.5) * 0.10);
        gR = mix(gR, 0.34, wet * 0.8); gR = mix(gR, 0.09, film * (1.0 - r));
        bump *= mix(1.0, 0.40, wet) * mix(1.0, 0.4, film);
        hU = smoothstep(0.02, -0.22, P.y);
        gN = normalize(Ng + bump);
        diffuseColor.rgb = col;`,
      light: UNDER_LITE,
    });

    // under water: seen through the waves, so it can be simple. Sand, sea grass, coral heads, dancing light.
    this.bed = lite({
      uniforms: { ...rockU, tSandC: u(T.sand.col), tSandN: u(T.sand.nrm), tGrassC: u(T.grass.col) }, shadow: 'sunSeenFast', shine: false,
      pars: `${UNDER} uniform sampler2D tSandC, tSandN, tGrassC, tRockC, tRockN;`,
      color: /* glsl */ `
        vec3 P = vHW;
        float d = max(-P.y, 0.0);
        vec4 m1 = ln4(P.xz * 0.055 + 7.0), m2 = ln4(P.xz * 0.27), m3 = ln4(P.xz * 0.16 + 31.0), m4 = ln4(P.xz * 0.62 + 3.0);
        vec4 sc = texture2D(tSandC, P.xz / 3.3), sn = texture2D(tSandN, P.xz / 3.3), gc = texture2D(tGrassC, P.zx / 4.7), rc = texture2D(tRockC, P.xz / 5.0), rn = texture2D(tRockN, P.xz / 5.0);
        vec3 col = sc.rgb * mix(0.84, 1.14, m2.y) * mix(vec3(0.46, 0.43, 0.41), vec3(0.80), smoothstep(0.1, 1.2, d)), N0 = gN;
        gN = normalize(N0 + vec3(sn.x * 2.0 - 1.0, 0.0, sn.y * 2.0 - 1.0) * 0.7);
        hAO = mix(1.0, sn.a, 0.6);
        float meadow = smoothstep(0.50, 0.60, m1.x * 0.65 + m2.x * 0.35 + (gc.a - 0.5) * 0.16) * smoothstep(1.5, 2.3, d);
        float coral = smoothstep(0.64, 0.70, m3.x * 0.55 + m4.x * 0.45 + (rc.a - 0.5) * 0.12) * smoothstep(1.35, 1.9, d);
        col = mix(col, vec3(0.040, 0.062, 0.024) * (0.5 + gc.a * 1.4), meadow * 0.86);
        vec3 cc = mix(vec3(0.17, 0.10, 0.055), mix(vec3(0.23, 0.17, 0.08), vec3(0.17, 0.09, 0.14), step(0.62, m4.y)), step(0.4, m4.y)) * (0.45 + rc.a * 1.3);
        col = mix(col, cc, coral * 0.92);
        gN = normalize(mix(gN, N0 + vec3(rn.x * 2.0 - 1.0, 0.0, rn.y * 2.0 - 1.0) * 2.0, coral));
        hAO *= mix(1.0, rn.a * 0.8, coral);
        diffuseColor.rgb = col * mix(1.0, 0.30, smoothstep(6.0, 16.0, d));
        hU = 1.0;`,
      light: UNDER_LITE,
    });

    const WIND = /* glsl */ `{
      vec3 wp = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      float ph = dot(wp.xz, vec2(0.071, 0.053)), gust = 0.55 + 0.45 * sin(uHT * 0.43 + ph * 1.7) * sin(uHT * 0.19 + ph);
      vec2 dir = normalize(vec2(0.75, 0.66)) * inverse(mat2(instanceMatrix[0].xz, instanceMatrix[2].xz)) * length(instanceMatrix[1].xyz);
      transformed.xz += dir * aW * (0.16 * gust + 0.10 * gust * sin(uHT * 1.55 + ph * 3.0) + 0.035 * sin(uHT * 3.7 + ph * 9.0 + position.x * 1.3));
      transformed.y += aW * gust * 0.035 * sin(uHT * 4.6 + position.x * 2.7 + position.z * 3.1);
      SHRINK
    }`;
    const VP = 'attribute vec4 aTint; attribute float aW; varying vec4 vTint; varying vec2 vLUv;';
    const VE = `{ vec3 wp = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz; float k = fract(sin(dot(wp.xz, vec2(12.9898, 78.233))) * 43758.5453), k2 = fract(k * 57.31);
      vTint = vec4(aTint.rgb * mix(vec3(1.0), vec3(0.66 + 0.46 * k2, 0.80 + 0.40 * k, 0.75 + 0.4 * k2), step(aTint.w, 0.75)), aTint.w); vLUv = uv; }`;
    const shrink = 'float far = distance(wp, cameraPosition); transformed *= 1.0 - smoothstep(90.0, 128.0, far);';
    // flip: the two faces of a real leaf; without it, a card is a piece of a round crown and keeps the crown's light
    const foliage = (tex, { small = false, back = 0.5, flip = false, dim = 1 }) => {
      const uniforms = { tLeaf: u(tex) }, size = tex.image.width;
      const m = lite({
        cut: true, side: THREE.DoubleSide, uniforms, vpars: VP, vert: WIND.replace('SHRINK', small ? shrink : ''), vend: VE,
        pars: 'varying vec4 vTint; varying vec2 vLUv; uniform sampler2D tLeaf;',
        color: /* glsl */ `
          vec4 tx = texture2D(tLeaf, vLUv);
          vec2 du = fwidth(vLUv) * ${size.toFixed(1)};
          float solid = step(0.25, vTint.w), plain = step(0.75, vTint.w);          // leaves with holes, solid leaves, plain colour
          al = mix(tx.a * (1.0 + 0.28 * max(0.0, log2(max(max(du.x, du.y), 1e-4)))), 1.0, solid);
          diffuseColor.rgb = mix(tx.rgb, vec3(1.0), plain) * vTint.rgb * ${dim.toFixed(2)};
          ${flip ? 'if (!gl_FrontFacing) gN = -gN;' : ''}
          hAO = mix(clamp(dot(vTint.rgb, vec3(0.42)), 0.25, 1.0), 0.6, plain);
          gR = mix(0.62, 0.95, plain);`,
        back: /* glsl */ `{
          // leaves let some light through: they glow when the sun is behind them
          float thru = max(-dot(gN, L), 0.0) * 0.55 + 0.75 * pow(max(dot(D, L), 0.0), 5.0);
          c += sunC * diffuseColor.rgb * vec3(0.62, 1.12, 0.36) * min(thru, 0.9) * ${back.toFixed(2)} * (1.0 - vTint.w);
        }`,
      });
      // its shadow has the same holes
      const s = new THREE.ShaderMaterial({
        side: THREE.DoubleSide, colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1.6, polygonOffsetUnits: 3, uniforms: { ...uniforms, uHT: H.uHT },
        vertexShader: `attribute vec4 aTint; attribute float aW; varying vec3 vS; uniform float uHT;
          void main() { vec3 transformed = position; ${WIND.replace('SHRINK', '')} vS = vec3(uv, aTint.w); gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(transformed, 1.0); }`,
        fragmentShader: 'varying vec3 vS; uniform sampler2D tLeaf; void main() { if (texture2D(tLeaf, vS.xy).a + vS.z < 0.42) discard; gl_FragColor = vec4(1.0); }',
      });
      s.userData.hyper = true;
      return [m, s];
    };
    [this.leafM, this.leafS] = foliage(this.pics.leaf, { back: 0.42 });
    [this.tuftM] = foliage(this.pics.leaf, { small: true });
    [this.frondM, this.frondS] = foliage(this.pics.frond, { flip: true, dim: 0.78 });

    this.barkM = lite({
      vpars: VP, vert: WIND.replace('SHRINK', ''), vend: VE, uniforms: { tBarkC: u(T.bark.col), tBarkN: u(T.bark.nrm) }, shadow: 'sunSeen',
      pars: 'varying vec4 vTint; varying vec2 vLUv; uniform sampler2D tBarkC, tBarkN;',
      color: /* glsl */ `
        vec4 tc = texture2D(tBarkC, vLUv), bn = texture2D(tBarkN, vLUv);
        diffuseColor.rgb = mix(tc.rgb, vec3(1.0), vTint.w) * vTint.rgb;
        hAO = mix(bn.a, 1.0, vTint.w); gR = mix(bn.b, 0.45, vTint.w);
        vec3 sd = normalize(cross(vec3(0.0, 1.0, 0.0), gN)); vec2 b = (bn.xy * 2.0 - 1.0) * (1.0 - vTint.w);
        gN = normalize(gN + sd * b.x * 1.1 + vec3(0.0, b.y * 1.1, 0.0));`,
    });
    this.solidS = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.6, polygonOffsetUnits: 3 });
    this.solidS.userData.hyper = true;

    this.rockM = lite({
      uniforms: rockU, shadow: 'sunSeen', wet: true, pars: `${ROCK3}${UNDER}`,
      color: /* glsl */ `
        vec3 P = vHW, Ng = gN; vec4 rc, rn, r2, r3; vec3 rb, rb2;
        rock3(P, Ng, 3.4, rc, rn, rb);
        rock3(P + 5.0, Ng, 13.0, r2, r3, rb2);
        float macro = ln(P.xz * 0.6 + P.y * 0.8);
        vec3 col = rc.rgb * mix(0.62, 1.30, r2.a) * vec3(1.05, 1.0, 0.94);
        gR = rn.b; hAO = rn.a * r3.a;
        // green on top, dark and slimy at the waterline
        float top = smoothstep(0.62, 0.90, Ng.y + (rc.a - 0.5) * 0.35 + (macro - 0.5) * 0.5) * smoothstep(1.6, 3.0, P.y);
        col = mix(col, vec3(0.050, 0.066, 0.020) * (0.6 + rc.a), top * 0.75);
        float wl = P.y - 0.10 * sin(uTW * 0.66 + P.x * 0.06) + (rc.a - 0.5) * 0.30;
        float algae = (1.0 - smoothstep(0.10, 0.48, wl)) * smoothstep(-1.2, -0.1, P.y);
        col = mix(col, vec3(0.034, 0.038, 0.014), algae * 0.72);
        float wet = 1.0 - smoothstep(0.35, 0.95, wl);
        col *= mix(1.0, 0.52, wet);
        gR = mix(gR, 0.24, wet * 0.85);
        hU = smoothstep(0.02, -0.22, P.y);
        gN = normalize(Ng + rb * 1.25 + rb2 * 0.8);
        diffuseColor.rgb = col;`,
      light: UNDER_LITE,
    });

    this.mountM = lite({
      uniforms: rockU, shadow: 'none', shine: false, vpars: 'attribute vec2 aG; varying vec2 vG;', vend: 'vG = aG;', pars: `varying vec2 vG; ${ROCK3}`,
      color: /* glsl */ `
        vec3 P = vHW, Ng = gN; vec4 rc, rn, r2, r3; vec3 rb, rb2;
        rock3(P, Ng, 95.0, rc, rn, rb);
        rock3(P + 40.0, Ng, 27.0, r2, r3, rb2);
        float macro = ln(P.xz * 0.012) * 0.6 + ln(P.xz * 0.05) * 0.4;
        vec3 col = mix(rc.rgb, r2.rgb, 0.5) * 1.25;
        float tree = smoothstep(0.52, 0.72, Ng.y + (rc.a - 0.5) * 0.45 + (macro - 0.5) * 0.4) * (1.0 - smoothstep(0.62, 1.0, vG.x + (macro - 0.5) * 0.4) * 0.65);
        float cano = r2.a;
        col = mix(col, mix(vec3(0.016, 0.026, 0.009), vec3(0.060, 0.078, 0.024), cano) * mix(0.8, 1.25, macro), tree);
        col = mix(col, vec3(0.40, 0.34, 0.26), smoothstep(5.0, 2.0, P.y + (macro - 0.5) * 4.0) * 0.8);
        hAO = mix(rn.a, 0.35 + cano * 0.8, tree) * vG.y;
        hSun = mix(0.55, 1.0, vG.y);
        gN = normalize(Ng + mix(rb * 1.3 + rb2 * 1.2, rb2 * 1.7, tree));
        diffuseColor.rgb = col;`,
    });
    this.materials = [this.ground, this.bed, this.leafM, this.leafS, this.tuftM, this.frondM, this.frondS, this.barkM, this.solidS, this.rockM, this.mountM];
  }

  makeShapes() {
    const phone = this.q.name === 'phone', k = phone ? 0.55 : 1, C = (n) => Math.max(5, Math.round(n * k));
    this.palms = [11, 23, 37, 58].map((s) => [0, 1, 2].map((l) => palm(s, Math.min(2, l + (phone ? 1 : 0)))));
    this.trees = [3, 8, 15].map((s) => {
      const b = crown(s), cells = s === 8 ? [1, 1, 0] : [0, 0, 1];
      return [leafy(s, { blobs: b, cards: C(150), size: 0.50, cells, trunk: 0.24, core: true }), leafy(s, { blobs: b, cards: C(58), size: 0.76, cells, trunk: 0.24, core: true }), leafy(s, { blobs: b, cards: C(22), size: 1.12, cells, trunk: 0, core: false })];
    });
    const bush = (s) => { const r = mulberry32(s), o = [[0, 0.62, 0, 0.78]]; for (let i = 0; i < 3; i++) { const a = i * 2.1 + r(); o.push([Math.cos(a) * 0.62, 0.36 + r() * 0.22, Math.sin(a) * 0.62, 0.46 + r() * 0.2]); } return o; };
    this.bushes = [5, 9, 21].map((s, i) => {
      const cells = [[0], [1], [2]][i];
      return [leafy(s, { blobs: bush(s), cards: C(34), size: i === 2 ? 0.74 : 0.6, cells, trunk: 0, core: i !== 2 }), leafy(s, { blobs: bush(s), cards: C(13), size: 0.95, cells, trunk: 0, core: false })];
    });
    this.tufts = [2, 7].map((s) => tuft(s, phone ? 3 : 5));
    this.rocks = [5, 9, 13].map((s) => [boulder(s, phone ? 7 : 13), boulder(s, 3)]);
  }

  /** Extra shape for the hills; nothing changes on the beach, where boats can touch the ground. */
  relief(isl, x, z, y, t) {
    const k = smoothstep(1.6, isl.rocky ? 3.2 : 7, y);
    if (k <= 0) return 0;
    const a = isl.rocky ? 0.30 : 0.16, n = fbm(x * 0.045, z * 0.045, 4, isl.seed % 997) - 0.5, r = 1 - Math.abs(fbm(x * 0.03 + 50, z * 0.03, 4, (isl.seed + 7) % 997) * 2 - 1);
    return k * (n * 1.7 + (r - 0.72) * (isl.rocky ? 1.5 : 0.7)) * Math.min(isl.h * a, 5.5);
  }

  heightAt(isl, x, z) {
    const y = this.world.islandHeight(isl, x, z);
    return y > 0 ? y + this.relief(isl, x, z, y) : y;
  }

  /** How dense the jungle is at a spot: 0..1 */
  jungle(isl, x, z, y, t) {
    if (isl.rocky) return 0;
    const n = fbm(x * 0.032 + 9, z * 0.032, 3, (isl.seed + 3) % 991);
    return smoothstep(0.36, 0.50, n + smoothstep(0.75, 0.3, t) * 0.12) * smoothstep(2.0, 3.6, y) * smoothstep(0.90, 0.76, t) * (isl.lighthouse || isl.huts || isl.dock ? 0.8 : 1);
  }

  island(isl) {
    const W = this.world, phone = this.q.name === 'phone', R = isl.r;
    const segs = clamp(Math.round((TAU * R) / (phone ? 3.6 : 2.1)), 56, phone ? 176 : 300) & ~3, nIn = clamp(Math.round(R / (phone ? 3 : 1.8)), 12, phone ? 34 : 60);
    const rows = [];
    for (let j = 1; j <= nIn; j++) rows.push([1 - Math.pow(1 - j / nIn, 1.55), 0]);
    for (const s of [0.5, 1.1, 1.8, 2.7, 3.8, 5.2, 7, 9.5, 13, 17, 22, 28, 34, 40, 47, 55, 64, 74]) rows.push([1, s]);
    const shoreRow = nIn + 1; // from here on it is always under water
    const n = rows.length, N = 1 + n * segs, pos = new Float32Array(N * 3), nor = new Float32Array(N * 3), ag = new Float32Array(N * 3);
    const cy = this.heightAt(isl, isl.x, isl.z);
    pos.set([isl.x, cy, isl.z], 0);
    ag.set([-R, isl.rocky ? 1 : 0, 0], 0);
    for (let k = 0; k < segs; k++) {
      const a = (k / segs) * TAU, ca = Math.cos(a), sa = Math.sin(a), rr = W.radiusAt(isl, a);
      for (let j = 0; j < n; j++) {
        const [t, s] = rows[j], d = t * rr + s, x = isl.x + ca * d, z = isl.z + sa * d, o = (1 + j * segs + k) * 3;
        const y = s > 0 ? seaFloor(s) : this.heightAt(isl, x, z);
        pos[o] = x; pos[o + 1] = y; pos[o + 2] = z;
        ag[o] = s > 0 ? s : d - rr; ag[o + 1] = isl.rocky ? 1 : 0; ag[o + 2] = s > 0 ? 0 : this.jungle(isl, x, z, y, t);
      }
    }
    const make = (sj, sk, j0, j1) => {
      const idx = [], js = [];
      for (let j = j0; j < j1; j += sj) js.push(j);
      js.push(j1);
      const at = (j, k) => 1 + j * segs + (k % segs);
      if (j0 === 0) for (let k = 0; k < segs; k += sk) idx.push(0, at(js[0], k + sk), at(js[0], k));
      for (let q = 0; q < js.length - 1; q++) for (let k = 0; k < segs; k += sk) {
        const a = at(js[q], k), b = at(js[q], k + sk), c = at(js[q + 1], k), d = at(js[q + 1], k + sk);
        idx.push(a, b, c, b, d, c);
      }
      return idx;
    };
    const full = make(1, 1, 0, n - 1), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
    for (let i = 0; i < full.length; i += 3) {
      const a = full[i] * 3, b = full[i + 1] * 3, c = full[i + 2] * 3;
      v1.set(pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]);
      v2.set(pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]);
      v3.crossVectors(v1, v2);
      for (const o of [a, b, c]) { nor[o] += v3.x; nor[o + 1] += v3.y; nor[o + 2] += v3.z; }
    }
    for (let i = 0; i < N; i++) { const l = Math.hypot(nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]) || 1; nor[i * 3] /= l; nor[i * 3 + 1] /= l; nor[i * 3 + 2] /= l; }
    const A = { position: new THREE.BufferAttribute(pos, 3), normal: new THREE.BufferAttribute(nor, 3), aG: new THREE.BufferAttribute(ag, 3) };
    const mk = (idx, bed) => {
      const g = new THREE.BufferGeometry();
      for (const key of Object.keys(A)) g.setAttribute(key, A[key]);
      g.setIndex(N > 65535 ? new THREE.BufferAttribute(new Uint32Array(idx), 1) : new THREE.BufferAttribute(new Uint16Array(idx), 1));
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, bed ? this.bed : this.ground);
      m.matrixAutoUpdate = false;
      m.renderOrder = bed ? 6 : 0;
      if (!bed) { m.layers.enable(LAYER.MIRROR); m.layers.enable(LAYER.SHADOW); }
      this.root.add(m);
      return m;
    };
    const near = mk(make(1, 1, 0, shoreRow)), far = mk(make(3, 4, 0, shoreRow));
    mk(make(1, 2, shoreRow - 1, n - 1), true);
    far.layers.set(LAYER.FAR); // the wide shadow map always uses the simple one
    this.isles.push({ isl, near, far, r: isl.maxR });
  }

  /** Place everything. palms and rocks: where the game already had them (3 lists of matrices each). */
  build(world, { palms, rocks }) {
    this.clear();
    this.world = world;
    for (const isl of world.islands) this.island(isl);
    const K = this.q.plants, P = [[], [], [], []], T = [[], [], []], B = [[], [], []], G = [[], []], R = [[], [], []];
    const group = (e) => { let b = 0, bd = 1e9; world.islands.forEach((i, k) => { const d = (i.x - e[12]) ** 2 + (i.z - e[14]) ** 2; if (d < bd) { bd = d; b = k; } }); return b; };
    let c = 0;
    for (const l of palms) for (const m of l) P[c++ % 4].push({ m, r: 9, g: group(m.elements) });
    rocks.forEach((l, i) => { for (const m of l) R[i].push({ m, r: 1.2, g: group(m.elements) }); });
    const huts = world.root.children.filter((o) => o.userData.clear).map((o) => ({ x: o.position.x, z: o.position.z, r: o.userData.clear }));
    world.islands.forEach((isl, g) => {
      const rnd = mulberry32(isl.seed + 404), area = Math.PI * isl.r * isl.r;
      const spot = (t0, t1) => {
        const a = rnd() * TAU, t = Math.sqrt(lerp(t0 * t0, t1 * t1, rnd())), d = t * world.radiusAt(isl, a), x = isl.x + Math.cos(a) * d, z = isl.z + Math.sin(a) * d;
        return { x, z, t, y: this.heightAt(isl, x, z) };
      };
      const free = (p, pad) => huts.every((h) => (h.x - p.x) ** 2 + (h.z - p.z) ** 2 > (h.r + pad) ** 2);
      const put = (list, p, s, lean, r, dy = 0, tilt = 0) => {
        _q.setFromEuler(_e.set((rnd() - 0.5) * lean, rnd() * TAU, (rnd() - 0.5) * lean));
        if (tilt) { // grass grows out of a slope, not out of the air beside it
          const e = 0.5;
          _q.premultiply(_q2.setFromUnitVectors(_up, _v.set((this.heightAt(isl, p.x - e, p.z) - this.heightAt(isl, p.x + e, p.z)) * tilt, 2 * e, (this.heightAt(isl, p.x, p.z - e) - this.heightAt(isl, p.x, p.z + e)) * tilt).normalize()));
        }
        list.push({ m: new THREE.Matrix4().compose(_v.set(p.x, p.y + dy, p.z), _q, _s.set(s * (0.9 + rnd() * 0.2), s * (0.88 + rnd() * 0.26), s * (0.9 + rnd() * 0.2))), r, g });
      };
      const slope = (p) => { const e = 1.2; return Math.hypot(this.heightAt(isl, p.x + e, p.z) - p.y, this.heightAt(isl, p.x, p.z + e) - p.y) / e; };
      if (!isl.rocky) {
        for (let i = 0, n = Math.min(900, area / 13) * K; i < n; i++) { const p = spot(0, 0.86), j = this.jungle(isl, p.x, p.z, p.y, p.t); if (rnd() < j && free(p, 3) && slope(p) < 1.3) put(T[Math.floor(rnd() * 3)], p, 0.72 + rnd() * 0.62, 0.16, 5.2, -0.3); }
        for (let i = 0, n = Math.min(60, 2 + isl.palms * 1.3) * (K < 1 ? 0.6 : 1); i < n; i++) { const p = spot(0.45, 0.9); if (p.y > 1.15 && free(p, 2.5) && slope(p) < 0.8) put(P[Math.floor(rnd() * 4)], p, 0.72 + rnd() * 0.5, 0.2, 9, -0.2); }
      }
      for (let i = 0, n = Math.min(1100, area / (isl.rocky ? 22 : 6)) * K; i < n; i++) {
        const p = spot(isl.rocky ? 0.1 : 0.3, 0.92), j = this.jungle(isl, p.x, p.z, p.y, p.t), edge = smoothstep(0.02, 0.4, j) * (1 - smoothstep(0.75, 1, j) * 0.35), belt = smoothstep(1.5, 2.1, p.y) * smoothstep(5.5, 2.4, p.y) * smoothstep(0.42, 0.6, vnoise(p.x * 0.10, p.z * 0.10, isl.seed % 97));
        if (rnd() < Math.max(edge, belt * 0.9, isl.rocky ? 0.35 * smoothstep(1.8, 3, p.y) : 0) && free(p, 1.4) && slope(p) < 1.2) put(B[Math.floor(rnd() * rnd() * 3)], p, 0.62 + rnd() * 1.15, 0.3, 1.9, -0.12, 0.7);
      }
      for (let i = 0, n = Math.min(3200, area / 2) * K * K; i < n; i++) {
        const p = spot(0.12, 0.95), dens = smoothstep(1.15, 1.9, p.y) * (0.35 + 0.65 * smoothstep(0.35, 0.65, vnoise(p.x * 0.16, p.z * 0.16, isl.seed % 89)));
        if (rnd() < dens && free(p, 0.4)) put(G[Math.floor(rnd() * 2)], p, 0.6 + rnd() * 0.85, 0.16, 1, -0.07, 1);
      }
      for (let i = 0, n = Math.min(90, area / 70) * K; i < n; i++) { const p = spot(isl.rocky ? 0.2 : 0.55, 1.06); if (p.t < 0.98 || rnd() < 0.3) { p.y = Math.max(p.y, -0.6); put(R[Math.floor(rnd() * 3)], p, 0.16 + rnd() * rnd() * (isl.rocky ? 1.5 : 0.55), 1.5, 1.2, -0.05); } }
    });
    const add = (items, levels, o) => { items.sort((a, b) => a.g - b.g); if (items.length) this.scatters.push(new Scatter(this.root, items, levels, o)); };
    const near = this.q.name === 'phone' ? 0.55 : 1;
    this.palms.forEach((L, i) => {
      const pt = (l) => [[L[l].bark, this.barkM], [L[l].leaf, this.frondM]], sh = (l) => [[L[l].bark, this.solidS], [L[l].leaf, this.frondS]];
      add(P[i], [{ to: 95 * near, parts: pt(0) }, { to: 330 * near, parts: pt(1) }, { to: 2600, parts: pt(2) }], { shadow: { to: 220, parts: sh(1) }, far: { parts: sh(2) }, mirror: { to: 900, parts: pt(2) }, height: 9 });
    });
    this.trees.forEach((L, i) => add(T[i], [{ to: 75 * near, parts: [[L[0], this.leafM]] }, { to: 260 * near, parts: [[L[1], this.leafM]] }, { to: 2600, parts: [[L[2], this.leafM]] }], { shadow: { to: 200, parts: [[L[2], this.leafS]] }, far: { parts: [[L[2], this.leafS]] }, mirror: { to: 800, parts: [[L[2], this.leafM]] }, height: 6 }));
    this.bushes.forEach((L, i) => add(B[i], [{ to: 60 * near, parts: [[L[0], this.leafM]] }, { to: 600 * near, parts: [[L[1], this.leafM]] }], { shadow: { to: 120, parts: [[L[1], this.leafS]] }, mirror: { to: 160, parts: [[L[1], this.leafM]] }, height: 1 }));
    this.tufts.forEach((L, i) => add(G[i], [{ to: 128, parts: [[L, this.tuftM]] }], { height: 0.6 }));
    this.rocks.forEach((L, i) => add(R[i], [{ to: 60 * near, parts: [[L[0], this.rockM]] }, { to: 1100, parts: [[L[1], this.rockM]] }], { shadow: { to: 130, parts: [[L[1], this.solidS]] }, mirror: { to: 300, parts: [[L[1], this.rockM]] }, height: 0, tiny: 0.0034 }));
    for (const m of (world.map && world.map.mountains) || []) this.mountain(m);
    this.last.p.set(1e9, 0, 0);
    this.stats = { palms: P.map((l) => l.length), trees: T.map((l) => l.length), bushes: B.map((l) => l.length), tufts: G.map((l) => l.length), rocks: R.map((l) => l.length) };
  }

  /** A worn-down volcanic mountain: ridges, gullies and cliffs carved by rain. */
  mountain(d) {
    const n = this.q.name === 'phone' ? 72 : 128, R = d.r * 1.45, Hh = d.h * 0.66, seed = Math.abs(Math.round(d.x * 3 + d.z)) % 9973, pos = new Float32Array((n + 1) * (n + 1) * 3), ag = new Float32Array((n + 1) * (n + 1) * 2);
    const h = (u, v) => {
      const wu = u + (fbm(u * 2.2 + 5, v * 2.2, 3, seed) - 0.5) * 0.42, wv = v + (fbm(u * 2.2, v * 2.2 + 9, 3, seed + 31) - 0.5) * 0.42, r = Math.hypot(wu, wv);
      const base = Math.pow(Math.max(0, 1 - r), 1.35);
      let f = 0, a = 0.5, x = u * 2.6 + 3, y = v * 2.6, w = 1;
      for (let o = 0; o < 6; o++) { let k = 1 - Math.abs(vnoise(x, y, seed + o * 13) * 2 - 1); k = k * k * w; w = clamp(k * 1.7, 0, 1); f += k * a; a *= 0.5; const t = x * 1.7 - y * 1.1; y = x * 1.1 + y * 1.7; x = t; }
      return (base * (0.58 + 0.62 * f) + smoothstep(1.02, 0.86, r) * 0.035 + (f - 0.4) * 0.10 * smoothstep(1.0, 0.55, r)) * Hh - 5 * smoothstep(0.90, 1.05, Math.hypot(u, v) + (r - Math.hypot(u, v)) * 0.6) - 1;
    };
    const Y = new Float32Array((n + 1) * (n + 1));
    for (let j = 0, i = 0; j <= n; j++) for (let k = 0; k <= n; k++, i++) {
      const u = (k / n) * 2 - 1, v = (j / n) * 2 - 1;
      Y[i] = h(u, v);
      pos.set([d.x + u * R, Y[i], d.z + v * R], i * 3);
    }
    for (let j = 0, i = 0; j <= n; j++) for (let k = 0; k <= n; k++, i++) {
      // hollows get less light than ridges
      let s = 0, c = 0;
      for (const [a, b] of [[-3, 0], [3, 0], [0, -3], [0, 3], [-6, -6], [6, 6], [-6, 6], [6, -6]]) { const q = clamp(j + b, 0, n) * (n + 1) + clamp(k + a, 0, n); s += Y[q]; c++; }
      ag[i * 2] = clamp(Y[i] / Hh, 0, 1);
      ag[i * 2 + 1] = clamp(0.80 + ((Y[i] - s / c) / Hh) * 7, 0.25, 1);
    }
    const idx = [];
    for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) {
      const a = j * (n + 1) + k, b = a + 1, c = a + n + 1, e = c + 1;
      if (Math.max(Y[a], Y[b], Y[c], Y[e]) < -2.5) continue;
      idx.push(a, c, b, b, c, e);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aG', new THREE.BufferAttribute(ag, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, this.mountM);
    m.renderOrder = 5;
    m.matrixAutoUpdate = false;
    m.layers.enable(LAYER.MIRROR);
    this.root.add(m);
  }

  /** Choose what to draw, and how detailed, for this camera. */
  update(camera) {
    const L = this.last;
    if (L.p.distanceToSquared(camera.position) < 0.09 && Math.abs(L.q.dot(camera.quaternion)) > 0.99999 && L.fov === camera.projectionMatrix.elements[5] + camera.projectionMatrix.elements[8]) return;
    L.p.copy(camera.position);
    L.q.copy(camera.quaternion);
    L.fov = camera.projectionMatrix.elements[5] + camera.projectionMatrix.elements[8];
    _fr.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const s of this.scatters) s.update(camera.position, _fr.planes);
    for (const i of this.isles) {
      const simple = Math.hypot(i.isl.x - camera.position.x, i.isl.z - camera.position.z) - i.r > (this.q.name === 'phone' ? 170 : 330);
      if (simple === i.simple) continue;
      i.simple = simple;
      const on = (m, v) => { for (const l of [0, LAYER.MIRROR]) if (v) m.layers.enable(l); else m.layers.disable(l); };
      on(i.near, !simple);
      on(i.far, simple);
      if (simple) i.near.layers.disable(LAYER.SHADOW); else i.near.layers.enable(LAYER.SHADOW);
    }
  }

  clear() {
    for (const o of [...this.root.children]) {
      this.root.remove(o);
      if (o.isInstancedMesh) o.dispose();
      else o.geometry.dispose();
    }
    this.scatters = [];
    this.isles = [];
  }

  dispose() {
    this.clear();
    for (const t of Object.values(this.tex)) t.dispose();
    for (const t of Object.values(this.pics)) t.dispose();
    for (const m of this.materials) m.dispose();
    for (const l of this.palms) for (const p of l) { p.bark.dispose(); p.leaf.dispose(); }
    for (const l of [...this.trees, ...this.bushes, ...this.rocks]) for (const g of l) g.dispose();
    for (const g of this.tufts) g.dispose();
  }
}
