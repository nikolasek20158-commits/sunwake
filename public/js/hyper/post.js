// HYPER REALISTIC camera: what happens to the picture between the scene and the screen. Glow around bright light,
// sun rays, a little lens flare, blur from speed, exposure that adapts, film-like colours, and sharpening.
import * as THREE from 'three';
import { pass, target } from './gpu.js';
import { H, ENC } from './glsl.js';

const LUM = 'float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }';

export class Post {
  constructor(gpu, q) {
    this.gpu = gpu;
    this.q = q;
    this.levels = [];
    this.w = this.h = 0;
    this.prevVP = new THREE.Matrix4();
    this.hasPrev = false;
    this.exposure = [0, 1].map(() => {
      const t = target(1, 1, { filter: THREE.NearestFilter });
      gpu.clear(t, 1, 1);
      return t;
    });
    this.ei = 0;
    const tx = () => ({ value: null }), v2 = () => ({ value: new THREE.Vector2() });

    // first step down: averages away single super-bright dots, so they do not flicker
    this.mFirst = pass(`uniform sampler2D t; uniform vec2 px; ${ENC} ${LUM}
      vec3 g(vec2 o) { return min(dec(texture(t, vUv + o * px).rgb), vec3(60.0)); }
      vec3 k(vec3 a, vec3 b, vec3 c, vec3 d) {
        float wa = 1.0 / (1.0 + lum(a)), wb = 1.0 / (1.0 + lum(b)), wc = 1.0 / (1.0 + lum(c)), wd = 1.0 / (1.0 + lum(d));
        return (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
      }
      void main() {
        vec3 a = g(vec2(-1, -1)), b = g(vec2(1, -1)), c = g(vec2(-1, 1)), d = g(vec2(1, 1));
        o = vec4(k(a, b, c, d), 1.0);
      }`, { t: tx(), px: v2() });
    this.mDown = pass(`uniform sampler2D t; uniform vec2 px;
      vec3 g(float x, float y) { return texture(t, vUv + vec2(x, y) * px).rgb; }
      void main() {
        vec3 c = g(0., 0.) * 0.125 + (g(-1., -1.) + g(1., -1.) + g(-1., 1.) + g(1., 1.)) * 0.125
          + (g(-2., 0.) + g(2., 0.) + g(0., -2.) + g(0., 2.)) * 0.0625 + (g(-2., -2.) + g(2., -2.) + g(-2., 2.) + g(2., 2.)) * 0.03125;
        o = vec4(c, 1.0);
      }`, { t: tx(), px: v2() });
    this.mUp = pass(`uniform sampler2D t; uniform vec2 px; uniform float k;
      vec3 g(float x, float y) { return texture(t, vUv + vec2(x, y) * px).rgb; }
      void main() {
        vec3 c = g(0., 0.) * 4.0 + (g(-1., 0.) + g(1., 0.) + g(0., -1.) + g(0., 1.)) * 2.0 + g(-1., -1.) + g(1., -1.) + g(-1., 1.) + g(1., 1.);
        o = vec4(c / 16.0, k);
      }`, { t: tx(), px: v2(), k: { value: 0.6 } }, { blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, transparent: true });

    // the eye gets used to the light (a little: this is a game, not a cave)
    this.mExp = pass(`uniform sampler2D t, last; uniform float dt; ${LUM}
      void main() {
        float s = 0.0, w = 0.0;
        for (int y = 0; y < 8; y++) for (int x = 0; x < 8; x++) {
          vec2 uv = (vec2(x, y) + 0.5) / 8.0;
          float k = 1.0 - 0.7 * length(uv - vec2(0.5, 0.42));
          s += log(max(lum(texture(t, uv).rgb), 1e-3)) * k; w += k;
        }
        float avg = exp(s / w), want = clamp(pow(0.55 / avg, 0.50), 0.50, 1.45);
        float old = texelFetch(last, ivec2(0), 0).r;
        o = vec4(mix(old, want, 1.0 - exp(-dt * 1.6)));
      }`, { t: tx(), last: tx(), dt: { value: 1 } });

    // rays of light around things in front of the sun
    this.mRay = pass(`uniform sampler2D t; uniform sampler2D d; uniform vec2 sun; uniform float asp; ${ENC} ${LUM}
      void main() {
        vec3 c = dec(texture(t, vUv).rgb);
        float far = step(0.99999, texture(d, vUv).r);
        vec2 q = (vUv - sun) * vec2(asp, 1.0);
        o = vec4(min(c, vec3(14.0)) * far * exp(-dot(q, q) * 9.0), 1.0);
      }`, { t: tx(), d: tx(), sun: v2(), asp: { value: 1 } });
    this.mRayBlur = pass(`uniform sampler2D t; uniform vec2 sun; uniform float len;
      void main() {
        vec2 st = (sun - vUv) * len / 12.0, uv = vUv;
        vec3 c = vec3(0.0); float w = 1.0, s = 0.0;
        for (int i = 0; i < 12; i++) { c += texture(t, uv).rgb * w; s += w; w *= 0.94; uv += st; }
        o = vec4(c / s, 1.0);
      }`, { t: tx(), sun: v2(), len: { value: 0.3 } });

    // light bouncing between the lenses of the camera (added to the rays; 0.11 = 0.011 of the picture, because the rays count for a tenth)
    this.mFlare = pass(`uniform sampler2D t;
      void main() {
        vec3 c = vec3(0.0);
        vec2 f = 1.0 - vUv, v = (vec2(0.5) - f);
        for (int i = 0; i < 4; i++) {
          vec2 q = f + v * (float(i) * 0.42 + 0.12);
          float e = smoothstep(0.62, 0.0, length(q - 0.5));
          vec2 ca = normalize(v + 1e-5) * 0.0025;
          vec3 s = vec3(texture(t, q + ca).r, texture(t, q).g, texture(t, q - ca).b);
          c += clamp(s - 2.6, 0.0, 6.0) * e * (i == 1 ? vec3(0.4, 0.8, 1.0) : i == 2 ? vec3(1.0, 0.6, 0.3) : vec3(0.8, 0.9, 0.7));
        }
        o = vec4(c * 0.11, 1.0);
      }`, { t: tx() }, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true });

    this.mMain = pass(`
      uniform sampler2D tC, tD, tB, tE, tR; uniform mat4 uInvVP, uPrevVP; uniform vec2 px; uniform vec3 cam;
      uniform float uBlur, uRay, uAsp, uBoost, uExp; uniform vec2 sun; uniform vec3 uTint; uniform float uWet; uniform vec4 uBeads[18];
      ${ENC} ${LUM}
      float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
      const mat3 A_IN = mat3(0.856627153315983, 0.137318972929847, 0.11189821299995, 0.0951212405381588, 0.761241990602591, 0.0767994186031903, 0.0482516061458583, 0.101439036467562, 0.811302368396859);
      const mat3 A_OUT = mat3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826, -0.11060664309660323, 1.157823702216272, -0.11060664309660294, -0.016493938717834573, -0.016493938717834257, 1.2519364065950405);
      const mat3 TO20 = mat3(0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.0880, 0.0433, 0.0113, 0.8956);
      const mat3 TO7 = mat3(1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187);
      vec3 film(vec3 c) {
        c = A_IN * (TO20 * c);
        c = clamp((log2(max(c, 1e-10)) + 12.47393) / 16.5, 0.0, 1.0);
        vec3 x2 = c * c, x4 = x2 * x2;
        c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + 0.4298 * x2 + 0.1191 * c - 0.00232;
        // the look: more contrast and richer colours than plain film stock
        c = pow(max(c, 0.0), vec3(1.30, 1.31, 1.34)) * vec3(1.02, 1.0, 0.985);
        float l = lum(c);
        c = l + (c - l) * 1.34;
        c = A_OUT * c;
        c = pow(max(c, 0.0), vec3(2.2));
        return clamp(TO7 * c, 0.0, 1.0);
      }
      void main() {
        vec2 uv = vUv;
        float bead = 0.0, dim = 1.0;
        vec2 bent = uv;
        if (uWet > 0.0) {
          // drops of water on the lens. They are far too close to be sharp: each shows a small, blurred, upside-down view
          for (int i = 0; i < 18; i++) {
            vec4 q = uBeads[i];
            if (q.w <= 0.0) continue;
            vec2 d = (uv - q.xy) * vec2(uAsp, 1.0);
            float r = q.z;
            if (abs(d.x) > r * 1.5 || abs(d.y) > r * 1.7) continue;
            float an = atan(d.y, d.x), k = float(i);
            r *= 1.0 + 0.13 * sin(an * 2.0 + k * 2.4) + 0.07 * sin(an * 3.0 + k * 4.1) - 0.10 * d.y / r;
            float l = length(d) / r, in_ = (1.0 - smoothstep(0.62, 1.08, l)) * q.w;
            if (in_ <= bead) continue;
            bead = in_;
            bent = q.xy - d / vec2(uAsp, 1.0) * (2.6 + 3.0 * l * l);
            dim = 1.0 - 0.30 * smoothstep(0.1, 0.95, d.y / r) + 0.30 * smoothstep(0.2, 0.9, -d.y / r);
          }
        }
        vec4 C = texture(tC, uv);
        float z = texture(tD, uv).r;
        vec3 c = dec(C.rgb);
        if (uBlur > 0.0) {
          // where was this spot one frame ago? smear along that way (boats stay sharp)
          vec4 p = uInvVP * vec4(vec3(uv, z) * 2.0 - 1.0, 1.0);
          vec4 q = uPrevVP * vec4(p.xyz / p.w, 1.0);
          vec2 vel = (uv - (q.xy / q.w * 0.5 + 0.5)) * uBlur * C.a;
          float l = length(vel * vec2(uAsp, 1.0));
          vel *= min(1.0, 0.035 / max(l, 1e-5));
          if (l * 700.0 > 1.0) {
            float j = ign(gl_FragCoord.xy) - 0.5, w = 1.0;
            for (int i = 0; i < 8; i++) {
              vec2 u = uv + vel * ((float(i) + 0.5 + j) / 8.0 - 0.5);
              vec4 s = texture(tC, u);
              c += dec(s.rgb) * s.a; w += s.a;
            }
            c /= w;
          }
        }
        vec3 b = texture(tB, uv).rgb;
        c = mix(c, b, 0.055);
        if (bead > 0.0) c = mix(c, texture(tB, clamp(bent, vec2(0.004), vec2(0.996))).rgb * dim, bead * 0.92);
        c += texture(tR, uv).rgb * uRay;
        c *= texelFetch(tE, ivec2(0), 0).r * uExp;
        vec2 e = (uv - 0.5) * vec2(uAsp * 0.62, 1.0);
        c *= mix(1.0, 0.72, smoothstep(0.35, 1.08, length(e)));
        c *= uTint;
        c = film(c);
        o = vec4(pow(c, vec3(1.0 / 2.2)), 1.0);
      }`, {
      tC: tx(), tD: tx(), tB: tx(), tE: tx(), tR: tx(), uInvVP: { value: new THREE.Matrix4() }, uPrevVP: { value: this.prevVP }, px: v2(), cam: { value: new THREE.Vector3() },
      uBlur: { value: 0 }, uRay: { value: 0 }, uAsp: { value: 1 }, uBoost: { value: 0 }, uExp: { value: 0.70 }, sun: v2(), uTint: { value: new THREE.Vector3(1, 1, 1) }, uWet: { value: 0 }, uBeads: { value: null },
    });

    // to the screen: enlarge without going soft, sharpen, fine film grain
    this.mOut = pass(`uniform sampler2D t; uniform vec2 px, res; uniform float uT, uSharp, uCA;
      vec3 cubic(vec2 uv) {
        vec2 p = uv / px, c = floor(p - 0.5) + 0.5, f = p - c;
        vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f);
        vec2 w12 = w1 + w2, o12 = w2 / w12, a = (c - 1.0) * px, b = (c + 2.0) * px, m = (c + o12) * px;
        vec3 r = texture(t, vec2(m.x, a.y)).rgb * w12.x * w0.y + texture(t, vec2(a.x, m.y)).rgb * w0.x * w12.y + texture(t, m).rgb * w12.x * w12.y
          + texture(t, vec2(b.x, m.y)).rgb * w3.x * w12.y + texture(t, vec2(m.x, b.y)).rgb * w12.x * w3.y;
        return r / (w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y);
      }
      float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      void main() {
        vec3 a = texture(t, vUv + vec2(0.0, -px.y)).rgb, b = texture(t, vUv + vec2(-px.x, 0.0)).rgb, d = texture(t, vUv + vec2(px.x, 0.0)).rgb, e = texture(t, vUv + vec2(0.0, px.y)).rgb;
        vec3 c = clamp(cubic(vUv), 0.0, 1.0);
        vec3 lo = min(c, min(min(a, b), min(d, e))), hi = max(c, max(max(a, b), max(d, e)));
        vec3 amp = sqrt(clamp(min(lo, 1.0 - hi) / max(hi, 1e-3), 0.0, 1.0));
        vec3 w = -amp * uSharp;
        c = clamp((c + (a + b + d + e) * w) / (1.0 + 4.0 * w), 0.0, 1.0);
        vec2 q = vUv - 0.5;
        float r2 = dot(q, q);
        if (uCA > 0.0) { // colours split a tiny bit in the corners, like a real lens
          vec2 s = q * r2 * uCA;
          c.r += texture(t, vUv - s).r - texture(t, vUv).r;
          c.b += texture(t, vUv + s).b - texture(t, vUv).b;
        }
        float g = h(gl_FragCoord.xy + fract(uT) * 517.0) + h(gl_FragCoord.xy * 1.31 + fract(uT * 1.7) * 311.0) - 1.0;
        c += g * 0.018 * (1.0 - 0.6 * dot(c, vec3(0.33)));
        o = vec4(c, 1.0);
      }`, { t: tx(), px: v2(), res: v2(), uT: { value: 0 }, uSharp: { value: 0.17 }, uCA: { value: 0.005 } });

    // Phones: their screens have two or three times as many pixels as the picture. This enlarges along the edges of things:
    // it finds out which way an edge runs at every spot and smooths only in that direction, so nothing shows steps or dots.
    if (q.name === 'phone') {
      this.mOut.dispose();
      this.mOut = pass(`uniform sampler2D t; uniform vec2 px, res; uniform float uT, uSharp;
        float L(vec3 c) { return dot(c, vec3(0.30, 0.59, 0.11)); }
        float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        vec2 g; float across, along; vec4 sum, wide;
        void add(vec3 c, vec2 d) {
          vec2 e = vec2(dot(d, g) * across, (d.y * g.x - d.x * g.y) * along);
          float r2 = min(dot(e, e), 4.0), r = sqrt(r2);
          float w = r < 1.0 ? 1.0 + r2 * (1.5 * r - 2.5) : 2.0 - 4.0 * r + 2.5 * r2 - 0.5 * r2 * r;
          sum += vec4(c, 1.0) * w;
          float v = max(0.0, 1.0 - dot(d, d) * 0.20);
          wide += vec4(c, 1.0) * v * v;
        }
        void main() {
          vec2 p = vUv / px - 0.5, f = fract(p);
          ivec2 i = ivec2(floor(p)), m = textureSize(t, 0) - 1;
          #define T(x, y) texelFetch(t, clamp(i + ivec2(x, y), ivec2(0), m), 0).rgb
          vec3 n1 = T(0, -1), n2 = T(1, -1), w1 = T(-1, 0), a = T(0, 0), b = T(1, 0), e1 = T(2, 0), w2 = T(-1, 1), c = T(0, 1), d = T(1, 1), e2 = T(2, 1), s1 = T(0, 2), s2 = T(1, 2);
          float la = L(a), lb = L(b), lc = L(c), ld = L(d);
          vec4 k = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y);
          vec4 gx = vec4(lb - L(w1), L(e1) - la, ld - L(w2), L(e2) - lc), gy = vec4(lc - L(n1), ld - L(n2), L(s1) - la, L(s2) - lb);
          float A = dot(k, gx * gx), B = dot(k, gx * gy), C = dot(k, gy * gy), D = sqrt((A - C) * (A - C) + 4.0 * B * B);
          float clear = D / (A + C + 1e-4) * smoothstep(0.0006, 0.012, A + C);     // is there an edge, and does it have one direction?
          g = A >= C ? vec2(A - C + D, 2.0 * B) : vec2(2.0 * B, C - A + D);
          g = dot(g, g) > 1e-12 ? normalize(g) : vec2(1.0, 0.0);
          across = 1.0 + 0.12 * clear; along = 1.0 - 0.52 * clear;
          sum = wide = vec4(0.0);
          add(n1, vec2(0, -1) - f); add(n2, vec2(1, -1) - f); add(w1, vec2(-1, 0) - f); add(a, -f); add(b, vec2(1, 0) - f); add(e1, vec2(2, 0) - f);
          add(w2, vec2(-1, 1) - f); add(c, vec2(0, 1) - f); add(d, vec2(1, 1) - f); add(e2, vec2(2, 1) - f); add(s1, vec2(0, 2) - f); add(s2, vec2(1, 2) - f);
          vec3 lo = min(min(a, b), min(c, d)), hi = max(max(a, b), max(c, d)), o3 = clamp(sum.rgb / sum.w, lo, hi);
          // sharpen fine detail; edges are sharp already
          vec3 amp = sqrt(clamp(min(lo, 1.0 - hi) / max(hi, 1e-3), 0.0, 1.0));
          o3 += (o3 - wide.rgb / wide.w) * amp * uSharp * (1.0 - 0.75 * clear);
          float n = h(gl_FragCoord.xy + fract(uT) * 517.0) + h(gl_FragCoord.xy * 1.31 + fract(uT * 1.7) * 311.0) - 1.0;
          o3 += n * 0.016 * (1.0 - 0.6 * dot(o3, vec3(0.33)));
          o = vec4(clamp(o3, 0.0, 1.0), 1.0);
        }`, { t: tx(), px: v2(), res: v2(), uT: { value: 0 }, uSharp: { value: 0.9 } });
    }
  }

  resize(w, h) {
    if (w === this.w && h === this.h) return;
    this.free();
    this.w = w;
    this.h = h;
    let a = w, b = h;
    for (let i = 0; i < 7 && Math.min(a, b) > 12; i++) {
      a = Math.max(2, Math.round(a / 2));
      b = Math.max(2, Math.round(b / 2));
      this.levels.push(target(a, b));
    }
    const rw = Math.round(w / 4), rh = Math.round(h / 4);
    this.ray = [target(rw, rh), target(rw, rh)];
    this.ldr = target(w, h, { type: THREE.UnsignedByteType });
    this.hasPrev = false;
  }

  free() {
    for (const l of this.levels) l.dispose();
    this.levels = [];
    if (this.ray) for (const r of this.ray) r.dispose();
    if (this.ldr) this.ldr.dispose();
    this.ray = this.ldr = null;
  }

  render(main, camera, dt, o) {
    const g = this.gpu, L = this.levels, W = this.w, Hh = this.h;
    const go = (m, src, dst, w, h) => { m.uniforms.t.value = src; if (m.uniforms.px) m.uniforms.px.value.set(1 / w, 1 / h); g.draw(m, dst); };
    // glow
    go(this.mFirst, main.texture, L[0], W, Hh);
    for (let i = 1; i < L.length; i++) go(this.mDown, L[i - 1].texture, L[i], L[i - 1].width, L[i - 1].height);
    const low = L[L.length - 2];
    this.mExp.uniforms.last.value = this.exposure[this.ei].texture;
    this.mExp.uniforms.dt.value = o.cut ? 100 : dt;
    this.ei ^= 1;
    go(this.mExp, low.texture, this.exposure[this.ei], 1, 1);
    for (let i = L.length - 1; i > 0; i--) {
      this.mUp.uniforms.k.value = 0.62;
      go(this.mUp, L[i].texture, L[i - 1], L[i].width, L[i].height);
    }
    // sun rays
    const U = this.mMain.uniforms;
    const s = _v.copy(H.uSun.value).multiplyScalar(3000).add(camera.position).project(camera);
    const vis = s.z < 1 && H.uSun.value.dot(camera.getWorldDirection(_d)) > 0 ? Math.max(0, 1 - Math.max(0, Math.max(Math.abs(s.x), Math.abs(s.y)) - 0.9) * 2.2) : 0;
    const sx = s.x * 0.5 + 0.5, sy = s.y * 0.5 + 0.5;
    if (vis > 0) {
      const M = this.mRay.uniforms, B = this.mRayBlur.uniforms;
      M.t.value = main.texture; M.d.value = main.depthTexture; M.sun.value.set(sx, sy); M.asp.value = W / Hh;
      g.draw(this.mRay, this.ray[0]);
      B.sun.value.set(sx, sy);
      B.t.value = this.ray[0].texture; B.len.value = 0.12; g.draw(this.mRayBlur, this.ray[1]);
      B.t.value = this.ray[1].texture; B.len.value = 0.8; g.draw(this.mRayBlur, this.ray[0]);
      this.mFlare.uniforms.t.value = L[0].texture; g.draw(this.mFlare, this.ray[0]);
    }
    U.uRay.value = 0.10 * vis;
    U.sun.value.set(sx, sy);
    U.tR.value = this.ray[0].texture;
    U.tC.value = main.texture; U.tD.value = main.depthTexture; U.tB.value = L[0].texture; U.tE.value = this.exposure[this.ei].texture;
    U.px.value.set(1 / W, 1 / Hh);
    U.uAsp.value = W / Hh;
    U.uWet.value = o.lens.wet;
    U.uBeads.value = o.lens.beads;
    _m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    U.uInvVP.value.copy(_m).invert();
    U.uBlur.value = this.hasPrev && !o.cut ? Math.min(1, 0.0040 / Math.max(dt, 0.004)) * (o.blur ?? 1) : 0;
    g.draw(this.mMain, this.ldr);
    this.prevVP.copy(_m);
    this.hasPrev = true;
    // to the screen
    const O = this.mOut.uniforms;
    O.t.value = this.ldr.texture; O.px.value.set(1 / W, 1 / Hh); O.uT.value = (performance.now() / 1000) % 61;
    g.draw(this.mOut, null);
  }

  dispose() {
    this.free();
    for (const e of this.exposure) e.dispose();
    for (const k of Object.keys(this)) if (this[k] && this[k].isMaterial) this[k].dispose();
  }
}

const _v = new THREE.Vector3(), _d = new THREE.Vector3(), _m = new THREE.Matrix4();
