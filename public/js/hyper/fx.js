// HYPER REALISTIC effects: water flying off the hulls, rooster tails, mist that drifts away and glows against
// the sun, splashes that leave foam, water dripping off a flying boat, drops on the camera, and jets with real flames.
import * as THREE from 'three';
import { H, COMMON } from './glsl.js';
import { NOISE, pass, target } from './gpu.js';
import { LAYER } from './shadow.js';
import { waterHeight } from '../water.js';
import { mulberry32 } from '../util.js';

const G = 9.6, WIND = new THREE.Vector3(1.9, 0, 1.4);
const CHUNK = 0, MIST = 1, DROP = 2;
const BINS = 200;
const _f = new THREE.Vector3(), _r = new THREE.Vector3(), _u = new THREE.Vector3(), _v = new THREE.Vector3(), _d = new THREE.Vector3();
const rnd = Math.random, spread = (a) => (rnd() + rnd() - 1) * a;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// water in the air: scatters light forward, so it glows when the sun is behind it
const WATERY = /* glsl */ `
uniform sampler2D uDepth;
uniform mat4 uShM0, uShM1;
vec3 sprayLight(vec3 p, vec3 D, float thin) {
  float mu = max(dot(D, uSun), 0.0);
  vec3 q = p + uSun * 0.8;
  float seen = sunSeenFast((uShM0 * vec4(q, 1.0)).xyz, (uShM1 * vec4(p + vec3(0.0, 0.4, 0.0), 1.0)).xyz);
  float m2 = mu * mu, m8 = m2 * m2 * m2 * m2;
  return uSunCol * seen * (0.48 + 0.35 * m2 + (1.1 + 2.6 * thin) * m8) * 0.31831;
}
`;

// the quick shadow test again, in a form that also works for corner points
const FAST = /* glsl */ `
uniform sampler2D uSh0, uSh1;
float sunSeenFast(vec3 c0, vec3 c1) {
  vec2 e = abs(c0.xy - 0.5);
  if (max(e.x, e.y) < 0.49 && c0.z < 1.0) return step(c0.z, textureLod(uSh0, c0.xy, 0.0).r);
  vec2 f = abs(c1.xy - 0.5);
  return max(f.x, f.y) < 0.495 && c1.z < 1.0 ? step(c1.z, textureLod(uSh1, c1.xy, 0.0).r) : 1.0;
}
`;

const BLEND = { transparent: true, depthWrite: false, fog: false, toneMapped: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor }; // (alpha: spray stays sharp when the view is blurred by speed)
const GLOW = { ...BLEND, blendDst: THREE.OneMinusSrcColorFactor, blendSrcAlpha: THREE.OneFactor };

/* ------------------------------------------------------------------ flying water */

class Particles {
  constructor(max, atlas, wakes, scene) {
    this.max = max;
    this.n = 0;
    this.wakes = wakes;
    const A = () => new Float32Array(max);
    for (const k of ['px', 'py', 'pz', 'vx', 'vy', 'vz', 'age', 'life', 'size', 'grow', 'alpha', 'rot', 'base', 'key']) this[k] = A();
    this.kind = new Uint8Array(max);
    this.tile = new Uint8Array(max);
    this.order = new Uint16Array(max);
    const g = (this.geo = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(Array.from({ length: 8 }, (_, i) => [Math.cos((i + 0.5) * Math.PI / 4) * 0.5412, Math.sin((i + 0.5) * Math.PI / 4) * 0.5412, 0]).flat()), 3));
    g.setIndex([0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 5, 0, 5, 6, 0, 6, 7]);
    this.at = ['aA', 'aB', 'aC'].map((n) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(n, a);
      return a;
    });
    g.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      ...BLEND, uniforms: { ...H, uAtlas: { value: atlas }, ...scene },
      vertexShader: /* glsl */ `
        ${COMMON}${FAST}${WATERY}
        attribute vec4 aA, aB, aC;   // place + size, speed + age, picture + turn + strength + water level
        varying vec2 vQ;
        varying vec4 vK;
        varying vec3 vSun, vAmb, vHW;
        varying vec4 vLs;
        flat varying vec2 vTile;
        void main() {
          float kind = floor(aC.x / 16.0), tile = aC.x - kind * 16.0;
          vec4 mv = viewMatrix * vec4(aA.xyz, 1.0);
          vec3 vv = mat3(viewMatrix) * aB.xyz;
          float sp = length(vv.xy);
          vec2 ax = sp > 0.3 ? vv.xy / sp : vec2(0.0, 1.0);
          float st = kind == 1.0 ? 0.0 : clamp(sp * (kind == 2.0 ? 0.045 : 0.025), 0.0, 0.55);
          vec2 q = position.xy;
          mv.xy += (ax * q.y * (1.0 + st) + vec2(ax.y, -ax.x) * q.x * (1.0 - 0.15 * st)) * aA.w;
          gl_Position = projectionMatrix * mv;
          float s = sin(aC.y), c = cos(aC.y);
          vQ = mat2(c, s, -s, c) * q;
          vTile = vec2(mod(tile, 4.0), floor(tile / 4.0));
          vK = vec4(aB.w, aC.z, kind, aC.w);
          vHW = (transpose(mat3(viewMatrix)) * (mv.xyz - (viewMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz));
          vec3 D = normalize(aA.xyz - cameraPosition);
          vSun = sprayLight(aA.xyz, D, kind == 0.0 ? 0.5 : 1.0);
          if (uFire.w > 0.0) vSun += fireOn(aA.xyz) * 0.22;
          vAmb = mix(skyOn(vec3(0.0, 1.0, 0.0)), skyOn(D), 0.6) * 0.31831 * 1.18;     // mostly the light from behind it, that is how mist works
          vec3 ls = mat3(viewMatrix) * uSun;
          vLs = vec4(mat2(c, s, -s, c) * vec2(dot(ls.xy, vec2(ax.y, -ax.x)), dot(ls.xy, ax)), aA.w, ls.z);
        }`,
      fragmentShader: /* glsl */ `
        ${COMMON}
        uniform sampler2D uAtlas, uLit, uDepth;
        uniform mat4 projectionMatrix;
        varying vec2 vQ;
        varying vec4 vK;
        varying vec3 vSun, vAmb, vHW;
        varying vec4 vLs;
        flat varying vec2 vTile;
        void main() {
          if (dot(vQ, vQ) > 0.25) discard;
          vec2 uv = (vTile + vQ + 0.5) * 0.25;
          vec4 t = texture2D(uAtlas, uv);
          float age = vK.x, a, thick;
          if (vK.z > 1.5) a = smoothstep(age * 0.62, age * 0.62 + 0.24, t.g) * (1.0 - age * age * age);
          else if (vK.z > 0.5) a = t.r * smoothstep(0.0, 0.10, age) * (1.0 - age) * (1.0 - age * 0.6);
          else {
            // a lump of water tears open from its thin parts, until only strings and drops are left
            float skin = smoothstep(age * 1.25 - 0.12, age * 1.25 + 0.34, t.b) * (1.0 - smoothstep(0.45, 0.85, age));
            float dr = smoothstep(age * 0.66, age * 0.66 + 0.22, t.g);
            a = max(max(skin * 0.88, dr * 0.95), t.r * 0.26 * (1.0 - age)) * (1.0 - age * age * age) * smoothstep(0.0, 0.06, age);
          }
          a *= vK.y;
          if (a < 0.004) discard;
          float z = 1.0 / gl_FragCoord.w, back = projectionMatrix[3][2] / (texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r * 2.0 - 1.0 + projectionMatrix[2][2]);
          a *= smoothstep(0.0, vK.z == 1.0 ? 0.25 + vLs.z * 0.35 : 0.10, back - z) * smoothstep(0.5, 2.2, z) * smoothstep(-0.04, 0.16 + 0.12 * vLs.z, vHW.y - vK.w);
          if (a < 0.004) discard;
          // the side away from the sun is darker, because the light has to get through the spray first
          float lit;
          if (vK.z > 0.5) lit = 0.12 + 1.75 * exp(-textureLod(uAtlas, uv + normalize(vLs.xy + 1e-4) * 0.018, 3.0).r * 3.0);
          else {
            vec4 w = vec4(max(vLs.xy, 0.0), max(-vLs.xy, 0.0));
            float mean = textureLod(uAtlas, uv, 4.0).a, bump = clamp(0.8 + 0.9 * (t.a - mean), 0.35, 1.2);
            lit = dot(w * w, texture2D(uLit, uv)) * 1.25 + vLs.w * vLs.w * (vLs.w > 0.0 ? bump : 1.1 * exp(-mean * 2.0));
            lit = 0.10 + 1.45 * lit * bump + 0.45 * smoothstep(0.75, 1.0, t.g);     // (and single drops glitter)
          }
          vec3 to = vHW - cameraPosition;
          float dist = length(to);
          float low = smoothstep(-0.2, 1.4, vHW.y - vK.w);
          vec3 L = vAmb * (0.98 - 0.45 * t.a) * mix(0.72, 1.0, low) + vSun * lit * mix(0.62, 1.0, low);
          gl_FragColor = vec4(enc(aerial(L, to / dist, dist)) * a, a);
        }`,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.layers.set(LAYER.AFTER);
  }

  add(kind, x, y, z, vx, vy, vz, life, size, alpha = 1, grow = 1, base = 0) {
    let i = this.n;
    if (i >= this.max) i = (rnd() * this.max) | 0; else this.n++;
    this.kind[i] = kind;
    this.tile[i] = kind === DROP ? 8 + ((rnd() * 8) | 0) : (rnd() * 8) | 0;
    this.px[i] = x; this.py[i] = y; this.pz[i] = z;
    this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
    this.age[i] = 0; this.life[i] = life; this.size[i] = size; this.grow[i] = grow; this.alpha[i] = alpha;
    this.rot[i] = rnd() * 6.283; this.base[i] = base;
  }

  drop(i) {
    const j = --this.n;
    if (i === j) return;
    for (const k of ['px', 'py', 'pz', 'vx', 'vy', 'vz', 'age', 'life', 'size', 'grow', 'alpha', 'rot', 'base', 'kind', 'tile']) this[k][i] = this[k][j];
  }

  update(dt, tw, camera) {
    const cam = camera.position, W = this.wakes;
    let i = 0;
    while (i < this.n) {
      this.age[i] += dt / this.life[i];
      if (this.age[i] >= 1) { this.drop(i); continue; }
      const m = this.kind[i] === MIST, k = Math.exp(-(m ? 1.7 : 0.45) * dt);
      const wx = m ? WIND.x : 0, wz = m ? WIND.z : 0;
      this.vx[i] = wx + (this.vx[i] - wx) * k; this.vz[i] = wz + (this.vz[i] - wz) * k;
      this.vy[i] = this.vy[i] * k - (m ? 0.9 : G) * dt;
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
      if (this.vy[i] < 0 && this.py[i] < this.base[i] + 0.7) {
        const w = (this.base[i] = waterHeight(this.px[i], this.pz[i], tw));
        if (!m && this.py[i] < w - 0.05) {
          // it falls back into the sea and leaves a patch of foam
          if (dt > 0 && rnd() < 0.55) W.splash(this.px[i], this.pz[i], 0.16 + 0.2 * rnd(), 0.18 + this.size[i] * 0.42);
          this.drop(i);
          continue;
        }
        if (m) { this.py[i] = Math.max(this.py[i], w + this.size[i] * 0.12); this.vy[i] = Math.max(this.vy[i], 0); }
      }
      i++;
    }
    // far ones first, so near ones cover them properly
    camera.getWorldDirection(_d);
    const n = this.n, bins = this.bins || (this.bins = new Uint32Array(BINS + 1)), key = this.key;
    bins.fill(0);
    let shown = 0;
    for (let j = 0; j < n; j++) {
      const z = (this.px[j] - cam.x) * _d.x + (this.py[j] - cam.y) * _d.y + (this.pz[j] - cam.z) * _d.z;
      if (z < 0.4 || z > 420) { key[j] = -1; continue; }
      const b = BINS - 1 - Math.min(BINS - 1, (Math.sqrt(z) * 9.7) | 0);
      key[j] = b;
      bins[b + 1]++;
      shown++;
    }
    for (let b = 0; b < BINS; b++) bins[b + 1] += bins[b];
    for (let j = 0; j < n; j++) if (key[j] >= 0) this.order[bins[key[j]]++] = j;
    const [a, b, c] = this.at.map((t) => t.array);
    for (let q = 0; q < shown; q++) {
      const j = this.order[q], o = q * 4, t = this.age[j];
      a[o] = this.px[j]; a[o + 1] = this.py[j]; a[o + 2] = this.pz[j]; a[o + 3] = this.size[j] * (1 + this.grow[j] * (1 - (1 - t) * (1 - t)));
      b[o] = this.vx[j]; b[o + 1] = this.vy[j]; b[o + 2] = this.vz[j]; b[o + 3] = t;
      c[o] = this.kind[j] * 16 + this.tile[j]; c[o + 1] = this.rot[j]; c[o + 2] = this.alpha[j]; c[o + 3] = this.base[j];
    }
    for (const t of this.at) { t.clearUpdateRanges(); if (shown) { t.addUpdateRange(0, shown * 4); t.needsUpdate = true; } }
    this.geo.instanceCount = shown;
    this.mesh.visible = shown > 0;
  }

  dispose() { this.geo.dispose(); this.mat.dispose(); }
}

/* ------------------------------------------------------------------ jets */

const JET_V = /* glsl */ `
varying vec3 vL;
flat varying vec3 vC;
varying float vWy;
void main() {
  vL = position;
  vWy = (modelMatrix * vec4(position, 1.0)).y;
  vC = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
const JET_F = /* glsl */ `
${COMMON}
uniform vec4 uJ;      // power, nitro, seed, blue
uniform float uLevel; // height of the sea there
varying vec3 vL;
varying float vWy;
flat varying vec3 vC;
void main() {
  vec3 ro = vC, rd = normalize(vL - vC);
  float a = dot(rd.xy, rd.xy), b = dot(ro.xy, rd.xy), c = dot(ro.xy, ro.xy) - 1.0, h = b * b - a * c;
  if (h <= 0.0) discard;
  h = sqrt(h);
  vec2 z = (vec2(0.0, 1.0) - ro.z) / rd.z;
  float t0 = max(max((-b - h) / a, min(z.x, z.y)), 0.0), t1 = min((-b + h) / a, max(z.x, z.y));
  float sea = (uLevel - cameraPosition.y) / (vWy - cameraPosition.y) * distance(vL, vC);   // the flame ends where the water begins
  if (cameraPosition.y < uLevel) t0 = max(t0, sea); else if (sea > 0.0) t1 = min(t1, sea);
  if (t1 <= t0) discard;
  float dt = (t1 - t0) / 14.0, t = t0 + dt * fract(52.98 * fract(dot(gl_FragCoord.xy, vec2(0.0671, 0.00584))));
  vec3 sum = vec3(0.0);
  float pw = uJ.x, ni = uJ.y;
  vec3 hot = mix(vec3(1.0, 0.27, 0.035), vec3(0.09, 0.32, 1.0), uJ.w), core = mix(vec3(1.0, 0.60, 0.25), vec3(0.45, 0.76, 1.0), uJ.w), root = mix(vec3(0.35, 0.45, 1.0), vec3(0.75, 0.55, 1.0), uJ.w);
  for (int i = 0; i < 14; i++, t += dt) {
    vec3 p = ro + rd * t;
    float r = length(p.xy), s = p.z, an = atan(p.y, p.x) * 1.3;
    float n = ln4(vec2(an + uJ.z * 9.0, s * 5.0 - uHT * 17.0)).x * 0.6 + ln4(vec2(an * 2.6, s * 13.0 - uHT * 31.0 + uJ.z)).y * 0.4;
    float wide = mix(0.50, 0.30 + 0.45 * n, s), fade = pow(max(1.0 - s, 0.0), 1.4);
    float outer = smoothstep(wide, wide * 0.35, r) * fade * (0.35 + 1.2 * n);
    float cr = mix(0.34, 0.05, pow(s, 0.7));
    float inner = exp(-r * r / (cr * cr)) * fade;
    // shock diamonds: the jet squeezes and widens, and burns brightest where it is narrow
    float ph = s * 6.5 - 0.5, cell = abs(fract(ph) - 0.5) * 2.0, dia = pow(1.0 - cell, 3.0) * exp(-s * 3.4) * smoothstep(0.32 * (1.0 - cell) + 0.05, 0.0, r);
    sum += (hot * outer * (0.30 + 1.1 * ni) + mix(hot, core, 0.25 + 0.75 * ni) * inner * (0.5 + 1.1 * ni) + (core * 1.1 + 0.25) * dia * 7.0 * ni + root * exp(-s * 16.0) * inner * ni * 1.2) * dt;
  }
  sum *= pw * pw * 1.55;
  if (uMirror > 0.5 && max(sum.r, sum.b) < 0.10) discard;
  gl_FragColor = vec4(enc(sum), uMirror);
}
`;

/* ------------------------------------------------------------------ */

export class Fx {
  constructor(gpu, q, ocean) {
    this.gpu = gpu;
    this.q = q;
    this.ocean = ocean;
    this.root = new THREE.Group();
    this.bake(q.name === 'phone' ? 1024 : 2048);
    const seen = { uDepth: ocean.uniforms.uDepth, uLit: { value: this.lit.texture } };
    this.drops = new Particles(q.name === 'phone' ? 1500 : 4200, this.atlas.texture, ocean.wakes, seen);
    this.root.add(this.drops.mesh);
    this.k = q.name === 'phone' ? 0.45 : 1;
    this.tube = new THREE.CylinderGeometry(1, 1, 1, 24, 1).rotateX(Math.PI / 2).translate(0, 0, 0.5);
    this.state = new WeakMap(); // one entry per boat model
    this.lens = { wet: 0, beads: Array.from({ length: 18 }, () => new THREE.Vector4(0, 0, 0.02, 0)), run: new Float32Array(18), next: 0 }; // water on the camera lens
    this.tw = 0;
    this.cam = new THREE.Vector3();
  }

  /**
   * Pictures of water in the air, made by scattering tens of thousands of drops in clumps of clumps, the way water breaks up.
   * 16 splashes: 8 thick ones, 8 with only loose drops. r: mist, g: loose drops, b: the thick middle (g and b: higher = lasts longer), a: thickness for shading.
   */
  bake(size) {
    const r = mulberry32(77), g3 = () => (r() + r() + r() + r() - 2) / 1.15;         // about -1.7..1.7, mostly near 0
    const small = (lo, hi) => lo * Math.pow(1 - r() * (1 - Math.pow(lo / hi, 2.3)), -1 / 2.3); // many small, few big
    const at = [], col = [];
    const put = (x, y, rad, a1, a2, a3, soft = 0) => { at.push(x, y, rad, soft); col.push(a1, a2, a3); };
    const tile = (t, x, y, rad, skin, drop, thick, soft) => {
      if (Math.hypot(x, y) + rad < 0.48) put(((t % 4) + 0.5 + x) / 4, ((t >> 2) + 0.5 + y) / 4, rad / 4, skin, drop, thick, soft);
    };
    for (let t = 8; t < 16; t++) {
      for (let i = 0; i < 90; i++) {
        const q = r() * 6.283, d = 0.42 * Math.pow(r(), 0.7), X = Math.cos(q) * d, Y = Math.sin(q) * d, w = 0.4 + 1.3 * r();
        for (let n = 0; n < 11; n++) tile(t, X + g3() * 0.030 * w, Y + g3() * 0.030 * w, small(0.0012, 0.0068), 0, 0.2 + 0.8 * r(), 0.15, 0);
      }
      for (let i = 0; i < 500; i++) { const q = r() * 6.283, d = 0.47 * Math.sqrt(r()); tile(t, Math.cos(q) * d, Math.sin(q) * d, small(0.0010, 0.0045), 0, 0.3 + 0.7 * r(), 0, 0); }
    }
    for (let t = 0; t < 8; t++) {
      // thrown water: clumps of clumps of drops, drawn out away from the middle, thinner and finer farther out
      const lean = r() * 6.283, cl = Math.cos(lean), sl = Math.sin(lean), flat = 0.62 + 0.38 * r();
      for (let i = 0; i < 64; i++) {
        const q = r() * 6.283, d = 0.33 * Math.pow(r(), 1.1), c = Math.cos(q), s = Math.sin(q), w = 0.55 + 0.9 * r();
        for (let j = 5 + ((r() * 7) | 0); j > 0; j--) {
          const al = d + g3() * (0.020 + 0.17 * d) * w, ac = g3() * (0.014 + 0.075 * d) * w, X = c * al - s * ac, Y = (s * al + c * ac) * flat, k = Math.max(0.12, 1 - Math.hypot(X, Y) / 0.34);
          for (let n = Math.round(8 + 30 * k * r()); n > 0; n--) {
            const x = X + g3() * 0.023 * w * (1 + 2.5 * d), y = Y + g3() * 0.023 * w * (1 + 2.5 * d);
            tile(t, cl * x - sl * y, sl * x + cl * y, small(0.0012, 0.0042 + 0.0042 * k), (0.25 + 0.75 * r()) * (0.25 + 0.75 * k), 0.2 + 0.8 * r(), 0.25, 0);
          }
        }
      }
      for (let i = 0; i < 80; i++) tile(t, g3() * 0.13, g3() * 0.13, 0.025 + 0.060 * r(), 0.035, 0, 0.09, 1);   // fine spray between them
      for (let i = 0; i < 900; i++) {
        const q = r() * 6.283, d = 0.06 + 0.41 * Math.pow(r(), 0.8);
        tile(t, Math.cos(q) * d, Math.sin(q) * d, small(0.0011, 0.0058), 0, 0.3 + 0.7 * r(), 0, 0);
      }
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aP', new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
    g.setAttribute('aC', new THREE.InstancedBufferAttribute(new Float32Array(col), 3));
    g.instanceCount = at.length / 4;
    const dm = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      vertexShader: 'precision highp float; in vec3 position; in vec4 aP; in vec3 aC; out vec2 q; out vec3 c; flat out float s; void main() { q = position.xy; c = aC; s = aP.w; gl_Position = vec4((aP.xy + q * aP.z) * 2.0 - 1.0, 0.0, 1.0); }',
      fragmentShader: 'precision highp float; in vec2 q; in vec3 c; flat in float s; out vec4 o; void main() { float k = 1.0 - dot(q, q); if (k <= 0.0) discard; o = vec4(c * (s > 0.5 ? k * k : min(1.0, sqrt(k) * 1.4)), 0.0); }',
    });
    const mesh = new THREE.Mesh(g, dm), scene = new THREE.Scene();
    mesh.frustumCulled = false;
    scene.add(mesh);
    const raw = target(size, size);
    this.atlas = target(size, size, { type: THREE.UnsignedByteType, mips: true });
    this.atlas.texture.anisotropy = 2;
    this.gpu.clear(raw, 0, 0);
    this.gpu.drawScene(scene, new THREE.Camera(), raw);
    const m = pass(`uniform sampler2D t; ${NOISE}
      void main() {
        vec2 g = vUv * 4.0, id = floor(g), p = g - id, c = p - 0.5;
        float s = (id.x + id.y * 4.0) * 7.0, r = length(c) * 2.0;
        vec2 w = vec2(fbm(p, vec2(4.0), 4, 0.5, s + 100.0), fbm(p, vec2(4.0), 4, 0.5, s + 130.0));
        float n = fbm(p + w * 0.16, vec2(5.0), 6, 0.58, s + 160.0) * 0.5 + 0.5;
        float mist = smoothstep(1.0, 0.05, r + (n - 0.5) * 1.5) * mix(0.25, 1.0, smoothstep(0.30, 0.72, n)) * smoothstep(1.0, 0.72, r);
        vec4 S = texture(t, vUv), L = texture(t, (id + clamp(p + w * 0.05, 0.002, 0.998)) * 0.25);
        float body = 1.0 - exp(-(S.r * 0.60 + L.b * 0.12) * mix(0.55, 1.3, n));
        float edge = smoothstep(0.99, 0.88, r);
        o = vec4(mist, min(1.0, S.g * 0.9) * edge, body * edge, clamp(1.0 - exp(-S.b * 0.8) + mist * 0.25, 0.0, 1.0));
      }`, { t: { value: raw.texture } });
    this.gpu.draw(m, this.atlas);
    // how much sunlight gets through to each spot of the thick ones when it comes from the right, the top, the left, the bottom
    this.lit = target(size / 2, size / 2, { type: THREE.UnsignedByteType, mips: true });
    const ml = pass(`uniform sampler2D t;
      float th(vec2 id, vec2 p) { return texture(t, (id + clamp(p, 0.003, 0.997)) * 0.25).b; }
      float way(vec2 id, vec2 p, vec2 d) {
        vec2 e = vec2(-d.y, d.x) * 0.011;
        float s = 0.0;
        for (int i = 0; i < 20; i++) { vec2 q = p + d * (0.006 + 0.017 * float(i)); s += th(id, q) + th(id, q + e) + th(id, q - e); }
        return exp(-s * 0.017 * 0.3333 * 5.5);
      }
      void main() {
        vec2 g = vUv * 4.0, id = floor(g), p = g - id;
        o = vec4(way(id, p, vec2(1, 0)), way(id, p, vec2(0, 1)), way(id, p, vec2(-1, 0)), way(id, p, vec2(0, -1)));
      }`, { t: { value: raw.texture } });
    this.gpu.draw(ml, this.lit);
    for (const x of [m, ml, dm, g, raw]) x.dispose();
  }

  of(model) {
    let s = this.state.get(model);
    if (!s) {
      s = { acc: 0, acc2: 0, acc3: 0, wasIn: 1, drip: 0, vy: 0 };
      this.state.set(model, s);
    }
    return s;
  }

  clear() {
    this.drops.n = 0;
    this.state = new WeakMap();
    for (const b of this.lens.beads) b.w = 0;
  }

  /** Called for every moving boat, every frame. */
  boat(b, dt, tw) {
    const B = b.body, M = b.model, U = M.userData;
    if (!M.visible || dt <= 0) return;
    const s = this.of(M);
    const q = M.quaternion, P = M.position, L = b.def.length, W = b.def.width, big = b.size > 1.5;
    _f.set(0, 0, -1).applyQuaternion(q);
    _r.set(1, 0, 0).applyQuaternion(q);
    _u.set(0, 1, 0).applyQuaternion(q);
    const sp = Math.hypot(B.vel.x, B.vel.z), th = Math.abs(B.throttle || 0), away = P.distanceTo(this.cam);
    const lod = this.k * clamp(70 / Math.max(away, 1), 0.12, 1);
    if (away > 380) return;
    const add = this.drops, near = away < 26 && !big;
    if (big) this.ship(b, s, dt, tw, sp, th, lod);
    else {
      // rooster tail and churned water behind the propellers or jets
      if (B.jetIn > 0.25 && (th > 0.05 || sp > 4)) {
        s.acc += (sp * 6.0 + th * 32) * (B.boosting ? 1.25 : 1) * lod * dt;
        for (let n = Math.min(60, Math.floor(s.acc)); n > 0; n--) {
          s.acc--;
          const j = U.jets[(rnd() * U.jets.length) | 0];
          _v.copy(j).applyQuaternion(q).add(P).addScaledVector(_f, -sp * dt * rnd());
          const back = 2 + sp * 0.26 + th * 3, up = 0.8 + sp * 0.125 * (0.30 + 1.0 * rnd()) + (B.boosting ? 1.0 : 0) * rnd() + rnd() * rnd() * 1.6, w = 0.45 + sp * 0.034;
          const vx = -_f.x * back + B.vel.x * 0.38 + _r.x * spread(w), vz = -_f.z * back + B.vel.z * 0.38 + _r.z * spread(w), t = rnd();
          const y = Math.max(_v.y, waterHeight(_v.x, _v.z, tw) - 0.05);
          if (t < 0.46) add.add(CHUNK, _v.x, y, _v.z, vx, up, vz, 0.60 + rnd() * 0.5, 0.32 + sp * 0.009 + rnd() * 0.30, 0.74, 2.0, y);
          else if (t < 0.80) add.add(DROP, _v.x, y, _v.z, vx * 1.1, up * 1.25, vz * 1.1, 0.8 + rnd() * 0.6, 0.5 + rnd() * 0.5 + sp * 0.008, 0.9, 1.1, y);
          else add.add(MIST, _v.x, y + 0.2, _v.z, vx * 0.7, up * 0.9, vz * 0.7, 1.2 + rnd() * 1.6, 0.6 + rnd() * 0.5 + sp * 0.014, clamp(0.04 + sp * 0.0035, 0, 0.18), 2.6, y);
        }
      }
      // water thrown out along both sides of the hull
      if (B.inWater > 0.25 && sp > 6) {
        s.acc2 += (sp - 5) * (11 + Math.abs(B.steer || 0) * 6) * lod * dt;
        for (let n = Math.min(60, Math.floor(s.acc2)); n > 0; n--) {
          s.acc2--;
          const F = U.footprint[(rnd() * U.footprint.length) | 0], sd = rnd() < 0.5 + 0.22 * (B.steer || 0) ? 1 : -1;
          const z = F[1] + F[2] * (rnd() * 0.75 - clamp(0.5 - sp * 0.016, 0.02, 0.5));
          _v.copy(P).addScaledVector(_r, F[0] + sd * F[3] * 1.05).addScaledVector(_f, -z);
          _v.addScaledVector(_f, -sp * dt * rnd());
          const y = waterHeight(_v.x, _v.z, tw) + 0.05, k = rnd(), out = (0.9 + sp * 0.135) * (0.45 + 0.9 * k), up = 0.7 + sp * 0.080 * (0.35 + 1.1 * rnd()), t = rnd();
          const vx = _r.x * sd * out + B.vel.x * 0.32, vz = _r.z * sd * out + B.vel.z * 0.32;
          if (t < 0.52) add.add(DROP, _v.x, y, _v.z, vx, up * 1.1, vz, 0.6 + rnd() * 0.5, 0.40 + rnd() * 0.5, 0.85, 1.4, y);
          else if (t < 0.80) add.add(CHUNK, _v.x, y, _v.z, vx * (0.5 + 0.3 * k), up * 0.9, vz * (0.5 + 0.3 * k), 0.40 + rnd() * 0.35, 0.24 + rnd() * 0.26 + sp * 0.004, 0.62, 2.1, y);
          else add.add(MIST, _v.x, y + 0.15, _v.z, vx * 0.8, up * 0.8, vz * 0.8, 0.8 + rnd() * 0.9, 0.7 + rnd() * 0.6, clamp(sp * 0.0050, 0, 0.17), 2.4, y);
        }
      }
    }
    // the bow slams into a wave
    const slam = clamp((B.inWater - s.wasIn) / Math.max(dt, 0.004), 0, 30) * clamp(-s.vy, 0, 9) * 0.02 + clamp((B.vel.y - s.vy) / Math.max(dt, 0.004) - 14, 0, 60) * 0.012;
    if (!big && slam > 0.10 && sp > 5 && B.inWater > 0.1) {
      const k = Math.min(1, slam);
      for (let n = Math.round((6 + 34 * k) * lod); n > 0; n--) {
        const sd = rnd() < 0.5 ? -1 : 1;
        _v.copy(P).addScaledVector(_f, L * (0.05 + rnd() * 0.33)).addScaledVector(_r, sd * W * (0.25 + rnd() * 0.25));
        const y = waterHeight(_v.x, _v.z, tw), o = 1.5 + rnd() * 4.5 * (0.4 + k), up = 1.4 + rnd() * 3.6 * (0.4 + k), t = rnd();
        add.add(t < 0.45 ? CHUNK : t < 0.8 ? DROP : MIST, _v.x, y, _v.z, _r.x * sd * o + B.vel.x * 0.6, up, _r.z * sd * o + B.vel.z * 0.6, 0.6 + rnd() * 0.6, 0.35 + rnd() * 0.5, t < 0.8 ? 0.9 : 0.25, t < 0.8 ? 1.5 : 2.4, y);
      }
      if (near && b.kind === 'player' && k > 0.45) this.hitLens(k * 0.4);
    }
    // water pours off a boat that has just left the sea
    s.drip = B.inWater > 0.05 ? Math.min(1, s.drip + dt * 3) : Math.max(0, s.drip - dt * 0.7);
    if (B.inWater <= 0.05 && s.drip > 0) {
      s.acc3 += 60 * s.drip * lod * dt;
      for (let n = Math.floor(s.acc3); n > 0; n--) {
        s.acc3--;
        const F = U.footprint[(rnd() * U.footprint.length) | 0];
        _v.copy(P).addScaledVector(_r, F[0] + spread(F[3])).addScaledVector(_f, -F[1] - spread(F[2])).addScaledVector(_u, -0.25);
        add.add(rnd() < 0.8 ? DROP : CHUNK, _v.x, _v.y, _v.z, B.vel.x * 0.9 + spread(0.5), B.vel.y * 0.8 - 0.4, B.vel.z * 0.9 + spread(0.5), 0.8 + rnd() * 0.7, 0.2 + rnd() * 0.35, 0.85, 1.6, waterHeight(_v.x, _v.z, tw));
      }
    }
    s.wasIn = B.inWater;
    s.vy = B.vel.y;
  }

  /** Big ships: white water behind the propellers, a bow wave peeling off the stem, a little mist. */
  ship(b, s, dt, tw, sp, th, lod) {
    const B = b.body, P = b.model.position, L = b.def.length, W = b.def.width, add = this.drops;
    if (B.inWater <= 0.3) return;
    if (th > 0.05 || sp > 1.5) {
      s.acc += (sp * 3.4 + th * 15) * lod * dt;
      for (let n = Math.min(24, Math.floor(s.acc)); n > 0; n--) {
        s.acc--;
        const x = spread(0.5);
        _v.copy(P).addScaledVector(_f, -L * (0.47 + rnd() * 0.06)).addScaledVector(_r, x * W * 0.62);
        const y = waterHeight(_v.x, _v.z, tw), t = rnd();
        add.add(t < 0.6 ? CHUNK : t < 0.8 ? DROP : MIST, _v.x, y, _v.z, -_f.x * (1 + th * 2) + B.vel.x * 0.5 + _r.x * x * 2, 0.8 + rnd() * (1.1 + sp * 0.1), -_f.z * (1 + th * 2) + B.vel.z * 0.5 + _r.z * x * 2,
          0.9 + rnd() * 0.8, 0.7 + rnd() * 0.8, t < 0.8 ? 0.85 : 0.18, 1.6, y);
      }
    }
    if (sp > 2) {
      s.acc2 += (sp - 1.8) * 34 * lod * dt;
      for (let n = Math.min(40, Math.floor(s.acc2)); n > 0; n--) {
        s.acc2--;
        const sd = n % 2 ? 1 : -1, st = 0.2 + rnd() * rnd() * 9.5, k = 1 - st / 12;   // metres behind the stem
        // it flies off the crest of the wave the stem pushes up (see wake.js: 1.5 m high, spreading out sideways)
        _v.copy(P).addScaledVector(_f, L * 0.424 - st).addScaledVector(_r, sd * (0.4 + 1.72 * Math.sqrt(st)) * (0.78 + 0.24 * rnd()));
        const y = waterHeight(_v.x, _v.z, tw) + 1.4 * clamp((sp - 1.5) / 7, 0, 1) * clamp((10.5 - st) / 3, 0, 1), out = 0.7 + sp * 0.20 * (0.6 + 0.8 * rnd()), t = rnd();
        add.add(t < 0.42 ? CHUNK : t < 0.88 ? DROP : MIST, _v.x, y + 0.05, _v.z, _r.x * sd * out + B.vel.x * 0.62, (0.8 + rnd() * (1.0 + sp * 0.24)) * k, _r.z * sd * out + B.vel.z * 0.62,
          0.6 + rnd() * 0.6, 0.55 + rnd() * 0.80, t < 0.42 ? 0.75 : t < 0.88 ? 0.9 : 0.18, 1.7, y);
      }
    }
  }

  /** A boat comes down from a jump: a crown of water, mist and a patch of foam. k: 0..1 how hard. */
  splash(b, k) {
    const P = b.model.position, big = Math.max(1, b.size * 0.6), away = P.distanceTo(this.cam), lod = this.k * clamp(90 / Math.max(away, 1), 0.2, 1);
    const w = waterHeight(P.x, P.z, this.tw), L = b.def.length, W = b.def.width, B = b.body, add = this.drops;
    _f.set(0, 0, -1).applyQuaternion(b.model.quaternion);
    _r.set(1, 0, 0).applyQuaternion(b.model.quaternion);
    for (let n = Math.round((80 + 260 * k) * lod); n > 0; n--) {
      const a = rnd() * 6.283, c = Math.cos(a), d = Math.sin(a), t = rnd();
      _v.copy(P).addScaledVector(_f, c * L * 0.42).addScaledVector(_r, d * W * 0.5);
      const ox = _f.x * c * 0.7 + _r.x * d, oz = _f.z * c * 0.7 + _r.z * d;
      const o = (1.2 + rnd() * 5.5 * (0.45 + k)) * Math.sqrt(big), up = (1.6 + rnd() * rnd() * 11 * (0.35 + k)) * Math.sqrt(big);
      const kind = t < 0.36 ? CHUNK : t < 0.82 ? DROP : MIST;
      add.add(kind, _v.x, w, _v.z, ox * o + B.vel.x * 0.45, kind === MIST ? up * 0.6 : up, oz * o + B.vel.z * 0.45, (kind === MIST ? 1.4 : 0.8) + rnd() * 0.9, (0.45 + rnd() * 0.65) * big, kind === MIST ? 0.22 : kind === DROP ? 0.9 : 0.72, kind === MIST ? 2.8 : 2.0, w);
    }
    for (let n = 0; n < 26; n++) this.ocean.wakes.splash(P.x + spread(L * 0.6), P.z + spread(L * 0.6), 0.35 + 0.5 * k * rnd(), (0.5 + rnd() * 1.2) * big);
    if (b.kind === 'player' && away < 40) this.hitLens(0.3 + 0.6 * k);
  }

  /** Jet engines: called once a boat has been built. */
  jets(model) {
    const U = model.userData, list = U.nozzles;
    if (!list || !list.length) return;
    U.plumes = list.map((n, i) => {
      const u = { ...H, uLevel: { value: 0 }, uJ: { value: new THREE.Vector4(0, 0, i * 0.37 + 0.1, n.blue) } };
      const m = new THREE.Mesh(this.tube, new THREE.ShaderMaterial({ ...GLOW, uniforms: u, vertexShader: JET_V, fragmentShader: JET_F }));
      m.position.set(n.x, n.y, n.z);
      m.userData = { r: n.r, u: u.uJ.value, level: u.uLevel };
      m.layers.set(LAYER.AFTER);
      m.layers.enable(LAYER.MIRROR);
      m.renderOrder = 7;
      m.frustumCulled = false;
      m.visible = false;
      model.add(m);
      return m;
    });
  }

  update(dt, tw, game, camera) {
    this.cam.copy(camera.position);
    this.tw = tw;
    this.drops.update(dt, tw, camera);
    const F = H.uFire.value;
    F.w = 0;
    for (const b of game.nearBoats()) {
      const U = b.model.userData;
      if (!U.plumes) continue;
      const k = U.jetLevel, nitro = clamp((k - 1.05) / 1.2, 0, 1), pw = clamp((k - 0.34) / 0.66, 0, 1);
      if (nitro > 0.05 && F.w === 0) { // the nearest burning boat lights up its surroundings
        const p = U.plumes[0], z = p.position.z + 0.9;
        _v.set(U.plumes.length > 1 ? 0 : p.position.x, p.position.y, z).applyQuaternion(b.model.quaternion).add(b.model.position);
        F.set(_v.x, _v.y, _v.z, nitro * (4.5 + 1.5 * rnd()));
        if (U.nozzles[0].blue) H.uFireC.value.set(0.25, 0.55, 1.2); else H.uFireC.value.set(1.2, 0.50, 0.13);
      }
      for (const m of U.plumes) {
        m.visible = pw > 0.02;
        const len = (0.5 + pw * 0.9 + nitro * 3.4) * (0.94 + 0.12 * rnd()), r = m.userData.r * (1.9 + nitro * 0.5);
        m.scale.set(r, r, len);
        m.userData.u.x = 0.35 + 0.35 * pw + 0.5 * nitro;
        m.userData.u.y = nitro;
        m.userData.level.value = waterHeight(b.model.position.x, b.model.position.z, tw);
      }
    }
    this.dryLens(dt);
  }

  /** Water hits the camera. k: 0..1 how much. */
  hitLens(k) {
    const L = this.lens;
    for (let n = Math.round(2 + 9 * k); n > 0; n--) {
      const i = L.next = (L.next + 1) % L.beads.length, big = rnd() * rnd() * rnd();
      L.beads[i].set(rnd(), 0.05 + rnd() * 0.95, 0.007 + 0.036 * big, 1);
      L.run[i] = 0;
    }
  }

  /** Big drops slide down, all of them shrink and dry. */
  dryLens(dt) {
    const L = this.lens;
    let wet = 0;
    L.beads.forEach((b, i) => {
      if (b.w <= 0) return;
      if (b.z > 0.016) L.run[i] = Math.min(0.5, L.run[i] + dt * (b.z - 0.012) * 9);
      b.y -= L.run[i] * dt;
      b.z -= dt * (0.0018 + b.z * 0.16);
      b.w = Math.min(1, Math.max(0, (b.z - 0.004) / 0.004));
      if (b.y < -0.1) b.w = 0;
      wet = Math.max(wet, b.w);
    });
    L.wet = wet;
  }

  dispose() {
    this.clear();
    this.drops.dispose();
    this.atlas.dispose();
    this.lit.dispose();
    this.tube.dispose();
  }
}
