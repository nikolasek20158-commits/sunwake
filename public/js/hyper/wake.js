// HYPER REALISTIC wakes. Two moving windows of water around the camera:
//  - waves: a real water-surface simulation. Hulls push water aside, and the bow waves and the V behind them follow by themselves.
//  - foam: where water got churned up (propeller wash, spray falling back, splashes); it drifts, spreads and dissolves.
import * as THREE from 'three';
import { pass, target } from './gpu.js';
import { waterHeight } from '../water.js';

export const MAX = 8;
const C = 5.2;            // how fast the small waves run (m/s)
const _f = new THREE.Vector3();

const HULLS = /* glsl */ `
uniform vec4 uH[${MAX}];  // position, direction
uniform vec4 uP[${MAX}];  // where it was one step earlier
uniform vec4 uS[${MAX}];  // half length, half width, depth in the water, speed
uniform vec4 uX[${MAX}];  // throttle wash, turning, stern wash width, big ship
uniform int uN;
`;

export class Wakes {
  constructor(gpu, q) {
    this.gpu = gpu;
    const n = q.name === 'phone' ? 256 : 512, m = q.name === 'phone' ? 512 : 1024;
    this.span = q.name === 'phone' ? 70 : 104;
    this.span2 = q.name === 'phone' ? 180 : 260;
    const W = () => target(n, n, { wrap: THREE.ClampToEdgeWrapping });
    this.wave = [W(), W()];
    this.out = target(n, n, { mips: true });
    this.foam = [target(m, m), target(m, m, {})];
    this.wi = this.fi = 0;
    this.c = new THREE.Vector2(1e6, 0);
    this.c2 = new THREE.Vector2(1e6, 0);
    this.acc = 0;
    this.empty = true;
    const v = () => Array.from({ length: MAX }, () => new THREE.Vector4());
    this.H = { uH: { value: v() }, uP: { value: v() }, uS: { value: v() }, uX: { value: v() }, uN: { value: 0 } };
    this.last = new WeakMap();
    this.list = [];
    // for the sea's shaders
    this.uniforms = { uWk: { value: null }, uFo: { value: null }, uWkR: { value: new THREE.Vector4(0, 0, 1 / this.span, n) }, uFoR: { value: new THREE.Vector4(0, 0, 1 / this.span2, m) } };

    this.mWave = pass(`uniform sampler2D t; uniform vec2 shift, org; uniform float dx, dt; ${HULLS}
      // how deep a hull presses into the water here
      float dig(vec4 h, vec4 s, float ship, vec2 p) {
        vec2 d = p - h.xy;
        float a = dot(d, h.zw) / s.x, b = (d.x * h.w - d.y * h.z) / s.y;
        if (abs(a) > 1.3 || abs(b) > 1.6) return 0.0;
        float bow = max(a - 0.05, 0.0) / 0.95, w = sqrt(max(1.0 - bow * bow, 0.0)) + 0.02;
        return s.z * (1.0 - smoothstep(0.55 - 0.35 * ship, 1.05 + 0.15 * ship, abs(b) / w)) * (1.0 - smoothstep(0.86 - 0.40 * ship, 1.04, abs(a)));   // (a ship moves the water more gently)
      }
      void main() {
        vec2 px = 1.0 / vec2(textureSize(t, 0)), uv = vUv + shift;
        vec2 c = texture(t, uv).rg;
        float l = texture(t, uv - vec2(px.x, 0)).r, r = texture(t, uv + vec2(px.x, 0)).r, d = texture(t, uv - vec2(0, px.y)).r, u = texture(t, uv + vec2(0, px.y)).r;
        float ld = texture(t, uv - px).r, ru = texture(t, uv + px).r, rd = texture(t, uv + vec2(px.x, -px.y)).r, lu = texture(t, uv + vec2(-px.x, px.y)).r;
        float lap = (l + r + d + u) * 0.6667 + (ld + ru + rd + lu) * 0.1667 - c.r * 3.3333;
        float k = ${C.toFixed(1)} * dt / dx; k = min(k * k, 0.42);
        float vel = (c.r - c.g) * exp(-dt * 0.42);
        float h = c.r + vel + lap * k + lap * 0.018;       // a touch of smoothing keeps it calm
        vec2 p = org + vUv / px * dx;
        for (int i = 0; i < ${MAX}; i++) {
          if (i >= uN) break;
          float ship = uX[i].w, now = dig(uH[i], uS[i], ship, p), was = dig(uP[i], uS[i], ship, p);
          h += (was - now) * 0.62;
          if (ship > 0.5) {  // and piles it up around the stem
            vec4 S = uS[i];
            vec2 m = p - uH[i].xy, f = uH[i].zw;
            float s = dot(m, f) / S.x, st = (1.0 - s) * S.x, bow = max(s - 0.05, 0.0) / 0.95, q = abs(dot(m, vec2(-f.y, f.x))) - S.y * sqrt(max(1.0 - bow * bow, 0.0));
            h += dt * clamp((S.w - 1.5) / 5.0, 0.0, 1.25) * 1.15 * smoothstep(-1.2, 0.0, q) * smoothstep(2.0, 0.2, q) * smoothstep(-1.6, 0.6, st) * smoothstep(9.0, 2.0, st);
          }
        }
        vec2 e = min(vUv, 1.0 - vUv);
        h *= smoothstep(0.0, 0.05, min(e.x, e.y)) * 0.03 + 0.97;
        h = clamp(h, -1.6, 1.6);
        if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { h = 0.0; c.r = 0.0; }
        o = vec4(h, c.r, 0.0, 1.0);
      }`, { t: { value: null }, shift: { value: new THREE.Vector2() }, org: { value: new THREE.Vector2() }, dx: { value: this.span / n }, dt: { value: 1 / 60 }, ...this.H });

    this.mOut = pass(`uniform sampler2D t; uniform float dx;
      void main() {
        vec2 px = 1.0 / vec2(textureSize(t, 0));
        float l = texture(t, vUv - vec2(px.x, 0)).r, r = texture(t, vUv + vec2(px.x, 0)).r, d = texture(t, vUv - vec2(0, px.y)).r, u = texture(t, vUv + vec2(0, px.y)).r;
        vec2 e = min(vUv, 1.0 - vUv);
        float f = smoothstep(0.0, 0.12, min(e.x, e.y));
        vec2 s = vec2(r - l, u - d) / (2.0 * dx) * f;
        o = vec4(texture(t, vUv).r * f, s, dot(s, s));
      }`, { t: { value: null }, dx: { value: this.span / n } });

    this.mFoam = pass(`uniform sampler2D t; uniform vec2 shift, org; uniform float dx, dt, time; ${HULLS}
      float h1(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float ns(vec2 p) { vec2 i = floor(p), f = p - i, u = f * f * (3.0 - 2.0 * f); return mix(mix(h1(i), h1(i + vec2(1, 0)), u.x), mix(h1(i + vec2(0, 1)), h1(i + vec2(1, 1)), u.x), u.y); }
      void main() {
        vec2 px = 1.0 / vec2(textureSize(t, 0)), p = org + vUv / px * dx, uv = vUv + shift;
        // fresh foam pushes outwards, and small swirls tear it apart
        float gl = texture(t, uv - vec2(px.x * 2.0, 0)).g, gr = texture(t, uv + vec2(px.x * 2.0, 0)).g, gd = texture(t, uv - vec2(0, px.y * 2.0)).g, gu = texture(t, uv + vec2(0, px.y * 2.0)).g;
        vec2 out_ = -vec2(gr - gl, gu - gd) * 1.5;
        vec2 q = p * 0.55 + vec2(time * 0.07, 0.0);
        float e = 0.35, a0 = ns(q), a1 = ns(q + vec2(e, 0)), a2 = ns(q + vec2(0, e));
        vec2 swirl = vec2(a2 - a0, a0 - a1) / e * 0.55;
        vec2 from = uv - (out_ + swirl) * dt / (dx / px);
        vec4 c = texture(t, from);
        if (from.x < 0.0 || from.y < 0.0 || from.x > 1.0 || from.y > 1.0) c = vec4(0.0);
        vec4 bl = (texture(t, from + vec2(px.x, 0)) + texture(t, from - vec2(px.x, 0)) + texture(t, from + vec2(0, px.y)) + texture(t, from - vec2(0, px.y))) * 0.25;
        c = mix(c, bl, 1.0 - exp(-dt * 1.5));
        // white water breaks up within a second, the lace it leaves lasts much longer
        c.r = max(0.0, c.r - dt * (0.020 + 0.055 * c.r + 0.95 * smoothstep(0.46, 1.0, c.r)));
        c.g *= exp(-dt * 0.42);
        c.b *= exp(-dt * 1.3);
        for (int i = 0; i < ${MAX}; i++) {
          if (i >= uN) break;
          vec4 S = uS[i], X = uX[i];
          vec2 f = uH[i].zw, r = vec2(-f.y, f.x);
          vec2 a = uP[i].xy - uP[i].zw * S.x * 0.94, b = uH[i].xy - f * S.x * 0.94;   // the stern then and now
          vec2 ab = b - a; float L2 = max(dot(ab, ab), 1e-4);
          float k = clamp(dot(p - a, ab) / L2, 0.0, 1.0);
          vec2 d = p - (a + ab * k);
          float side = abs(dot(d, r)), along = dot(p - b, f);
          float dist = length(d);
          if (dist < S.x * 2.6 + 6.0) {
            float wob = ns(p * 0.9) * 0.45 + ns(p * 2.3 + 7.0) * 0.55;
            // propeller or jet wash
            float w = X.z, wash = (1.0 - smoothstep(w * 0.45, w * 1.15, dist + (wob - 0.5) * w * 0.9)) * X.x;
            c.r = max(c.r, wash * (0.55 + 0.75 * wob));
            c.g = max(c.g, wash);
            c.b = max(c.b, wash * wob);
            // water thrown out along the sides of the hull
            vec2 m = p - uH[i].xy;
            float s = dot(m, f) / S.x, t2 = abs(dot(m, r));
            float bow = max(s - 0.05, 0.0) / 0.95, hw = S.y * sqrt(max(1.0 - bow * bow, 0.0));
            float sp = clamp(S.w / 20.0, 0.0, 1.3) * step(0.02, S.z);
            float band = smoothstep(-0.25, 0.05, t2 - hw) * (1.0 - smoothstep(0.05, 0.25 + 0.8 * sp * (1.0 - 0.45 * s), t2 - hw + (wob - 0.5) * 0.9));
            band *= (1.0 - smoothstep(0.75, 1.02, s)) * smoothstep(-1.12, -0.95, s);
            c.r = max(c.r, band * min(1.0, sp * 1.5) * (0.05 + 0.95 * wob * wob));
            c.g = max(c.g, band * sp * 0.55);
            if (X.w > 0.5) {  // a ship: the wave in front of it is white along its crest and peels away from the stem
              float st = (1.0 - s) * S.x, go = clamp((S.w - 1.5) / 5.0, 0.0, 1.25), wd = 0.45 + 0.07 * st;
              float crest = smoothstep(wd, wd * 0.15, abs(t2 - hw - 0.30 - 0.19 * st + (wob - 0.5) * 1.3)) * smoothstep(-0.7, 0.6, st) * (1.0 - smoothstep(6.0, 21.0, st)) * go;
              float hug = smoothstep(1.0, 0.1, t2 - hw + (wob - 0.5) * 1.0) * smoothstep(-0.5, 0.0, t2 - hw) * smoothstep(-0.5, 0.5, st) * step(-1.0, s) * go * (0.30 + 0.70 * smoothstep(12.0, 1.0, st));
              c.r = max(c.r, max(crest * (0.35 + 1.0 * wob), hug * (0.25 + 0.95 * wob)));
              c.g = max(c.g, max(crest, hug) * 0.8);
              c.b = max(c.b, crest * wob * 0.8);
            }
          }
        }
        o = min(c, vec4(1.6));
      }`, { t: { value: null }, shift: { value: new THREE.Vector2() }, org: { value: new THREE.Vector2() }, dx: { value: this.span2 / m }, dt: { value: 1 / 60 }, time: { value: 0 }, ...this.H });

    // drops and splashes landing on the water leave little patches of foam
    this.maxDrops = 700;
    const g = new THREE.BufferGeometry();
    this.dPos = new THREE.BufferAttribute(new Float32Array(this.maxDrops * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.dAmt = new THREE.BufferAttribute(new Float32Array(this.maxDrops * 2), 2).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.dPos);
    g.setAttribute('aAmt', this.dAmt);
    this.nDrops = 0;
    this.dropMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendEquation: THREE.AddEquation,
      uniforms: { org: this.mFoam.uniforms.org, span: { value: this.span2 }, res: { value: m } },
      vertexShader: `precision highp float; in vec3 position; in vec2 aAmt; uniform vec2 org; uniform float span, res; out float vA;
        void main() { vec2 q = (position.xz - org) / span; gl_Position = vec4(q * 2.0 - 1.0, 0.0, 1.0); gl_PointSize = max(2.0, aAmt.y / span * res * 2.0); vA = aAmt.x; }`,
      fragmentShader: `precision highp float; in float vA; out vec4 o;
        void main() { vec2 q = gl_PointCoord - 0.5; float a = vA * (1.0 - smoothstep(0.15, 0.5, length(q))); o = vec4(a, a * 0.5, a * 0.3, 0.0); }`,
    });
    this.drops = new THREE.Points(g, this.dropMat);
    this.drops.frustumCulled = false;
    this.dropScene = new THREE.Scene();
    this.dropScene.add(this.drops);
    this.cam = new THREE.Camera();
    this.reset();
  }

  /** Foam where something hit the water: amount 0..1, radius in metres. */
  splash(x, z, amount, radius) {
    if (this.nDrops >= this.maxDrops) return;
    const i = this.nDrops++;
    this.dPos.array[i * 3] = x;
    this.dPos.array[i * 3 + 2] = z;
    this.dAmt.array[i * 2] = amount;
    this.dAmt.array[i * 2 + 1] = radius;
  }

  reset() {
    for (const t of [...this.wave, this.out, ...this.foam]) this.gpu.clear(t, 0, 0);
    this.gpu.r.setRenderTarget(null);
    this.uniforms.uWk.value = this.out.texture;
    this.uniforms.uFo.value = this.foam[0].texture;
    this.c.set(1e6, 0);
    this.nDrops = 0;
  }

  /** boats: nearest first. focus: the middle of the action. */
  gather(boats, t) {
    const U = this.H;
    let n = 0;
    const seen = [];
    for (const b of boats) {
      if (n >= MAX) break;
      const M = b.model, B = b.body, def = b.def;
      _f.set(0, 0, -1).applyQuaternion(M.quaternion);
      const l = Math.hypot(_f.x, _f.z) || 1, fx = _f.x / l, fz = _f.z / l;
      const sp = Math.hypot(B.vel.x, B.vel.z), big = b.size > 1.5;
      const depth = waterHeight(M.position.x, M.position.z, t) - (M.position.y + (def.hullY ?? -0.32 * def.height));
      const wet = Math.min(1, Math.max(0, (depth + 0.05) / 0.4)) * (B.inWater > 0.02 ? 1 : 0);
      const prints = M.userData.footprint || [[0, 0, def.length * 0.5, def.width * 0.5]];
      let old = this.last.get(M);
      if (!old) this.last.set(M, (old = []));
      for (let j = 0; j < prints.length && n < MAX; j++, n++) {
        const [ox, oz, hl, hw] = prints[j];
        const x = M.position.x - fz * ox - fx * oz, z = M.position.z + fx * ox - fz * oz;
        const p = old[j] || (old[j] = new THREE.Vector4(x, z, fx, fz));
        if (Math.hypot(p.x - x, p.y - z) > 12) p.set(x, z, fx, fz); // jumped somewhere else
        U.uP.value[n].copy(p);
        U.uH.value[n].set(x, z, fx, fz);
        // planing hulls lift out of the water as they get faster
        const draft = Math.min(big ? 0.75 : 0.30, Math.max(0, depth) * 0.6) * wet * (big ? 1 : 1 - 0.55 * Math.min(1, sp / 26));
        U.uS.value[n].set(hl, hw, draft, sp);
        const th = Math.abs(B.throttle || 0), wash = B.inWater > 0.2 ? Math.min(1.25, th * (big ? 0.35 : 0.55) + sp / (big ? 16 : 24)) * (sp > 0.6 || th > 0.05 ? 1 : 0) : 0;
        U.uX.value[n].set(wash * wet, B.steer || 0, Math.max(0.55, hw * (big ? 0.72 : 0.95)), big ? 1 : 0);
        seen.push([p, x, z, fx, fz]);
      }
    }
    U.uN.value = n;
    return seen;
  }

  update(dt, tw, clock, boats, camera) {
    const g = this.gpu, step = 1 / 60;
    camera.getWorldDirection(_f);
    const fl = Math.hypot(_f.x, _f.z) || 1;
    const place = (c, span, res, ahead) => {
      const dx = span / res, x = Math.round((camera.position.x + (_f.x / fl) * ahead) / dx) * dx, z = Math.round((camera.position.z + (_f.z / fl) * ahead) / dx) * dx;
      const sx = (x - c.x) / span, sz = (z - c.y) / span;
      c.set(x, z);
      return [sx, sz];
    };
    const seen = this.gather(boats, tw);
    if (dt <= 0) return;
    // foam: once per frame
    const F = this.mFoam.uniforms, m = this.foam[0].width;
    let s = place(this.c2, this.span2, m, this.span2 * 0.2);
    F.shift.value.set(s[0], s[1]);
    F.org.value.set(this.c2.x - this.span2 / 2, this.c2.y - this.span2 / 2);
    F.dt.value = Math.min(dt, 0.1);
    F.time.value = clock % 1000;
    F.t.value = this.foam[this.fi].texture;
    this.fi ^= 1;
    g.draw(this.mFoam, this.foam[this.fi]);
    if (this.nDrops) {
      this.drops.geometry.setDrawRange(0, this.nDrops);
      this.dPos.needsUpdate = this.dAmt.needsUpdate = true;
      g.drawScene(this.dropScene, this.cam, this.foam[this.fi]);
      this.nDrops = 0;
    }
    this.uniforms.uFo.value = this.foam[this.fi].texture;
    this.uniforms.uFoR.value.x = F.org.value.x;
    this.uniforms.uFoR.value.y = F.org.value.y;
    // waves: in steps of 1/60 s, so they behave the same on every computer
    this.acc = Math.min(this.acc + dt, step * 3);
    const W = this.mWave.uniforms, n = this.wave[0].width;
    let k = Math.floor(this.acc / step + 0.25);
    if (k < 1) return;
    this.acc = Math.max(0, this.acc - k * step);
    s = place(this.c, this.span, n, this.span * 0.24);
    W.org.value.set(this.c.x - this.span / 2, this.c.y - this.span / 2);
    const P = this.H.uP.value, Q = this.H.uH.value, from = P.map((p) => p.clone()), to = Q.map((p) => p.clone());
    for (let i = 0; i < k; i++) {
      for (let j = 0; j < this.H.uN.value; j++) { P[j].lerpVectors(from[j], to[j], i / k); Q[j].lerpVectors(from[j], to[j], (i + 1) / k); }
      W.shift.value.set(i ? 0 : s[0], i ? 0 : s[1]);
      W.t.value = this.wave[this.wi].texture;
      this.wi ^= 1;
      g.draw(this.mWave, this.wave[this.wi]);
    }
    for (const [p, x, z, fx, fz] of seen) p.set(x, z, fx, fz);
    this.mOut.uniforms.t.value = this.wave[this.wi].texture;
    g.draw(this.mOut, this.out);
    this.uniforms.uWkR.value.x = W.org.value.x;
    this.uniforms.uWkR.value.y = W.org.value.y;
  }

  dispose() {
    for (const t of [...this.wave, this.out, ...this.foam]) t.dispose();
    for (const m of [this.mWave, this.mOut, this.mFoam, this.dropMat]) m.dispose();
    this.drops.geometry.dispose();
  }
}
