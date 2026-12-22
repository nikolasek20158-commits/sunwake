// HYPER REALISTIC sky. The air is simulated (Rayleigh, haze and ozone scattering, light bouncing around in it),
// and real 3D clouds are ray-marched through it. That is far too slow to do every frame, but the sun stands still
// in SUNWAKE, so the whole sky is computed once while loading and every frame just looks it up. It keeps getting
// cleaner in the background for a few seconds after that.
import * as THREE from 'three';
import { pass, target } from './gpu.js';

const V3 = THREE.Vector3;
export const SUN_E = 20;          // sunlight above the air; the camera exposure is set to match
const HAZE = 9;                   // sea air is hazy: this many times more than clean mountain air
const ALT = 0.0012;               // km: how high the picture is taken from

const AIR = /* glsl */ `
const float PI = 3.14159265359;
const float Rg = 6360.0, Rt = 6460.0; // km
const vec3 RAY = vec3(5.802, 13.558, 33.1) * 1e-3;
const float MIE = ${(3.996e-3 * HAZE).toExponential(5)}, MIEX = ${(4.44e-3 * HAZE).toExponential(5)};
const vec3 OZO = vec3(0.650, 1.881, 0.085) * 1e-3;
const float SUN_E = ${SUN_E.toFixed(1)};
void air(float h, out vec3 sR, out float sM, out vec3 ext) {
  h = max(h, 0.0);
  float dR = exp(-h / 8.0), dM = exp(-h / 1.2), dO = max(0.0, 1.0 - abs(h - 25.0) / 15.0);
  sR = RAY * dR; sM = MIE * dM; ext = sR + vec3(MIEX * dM) + OZO * dO;
}
// distance along a ray to a sphere round the planet's centre: near and far hits (or -1)
vec2 ball(vec3 o, vec3 d, float r) {
  float b = dot(o, d), c = dot(o, o) - r * r, q = b * b - c;
  if (q < 0.0) return vec2(-1.0);
  q = sqrt(q);
  return vec2(-b - q, -b + q);
}
vec2 transUv(float r, float mu) {
  float H = sqrt(Rt * Rt - Rg * Rg), rho = sqrt(max(r * r - Rg * Rg, 0.0));
  float d = max(0.0, -r * mu + sqrt(max(r * r * (mu * mu - 1.0) + Rt * Rt, 0.0)));
  float a = Rt - r, b = rho + H;
  return vec2((d - a) / (b - a), rho / H);
}
float phR(float m) { return 3.0 / (16.0 * PI) * (1.0 + m * m); }
float phM(float m) { const float g = 0.8; return 3.0 / (8.0 * PI) * (1.0 - g * g) * (1.0 + m * m) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * m, 1.5)); }
`;

const LIGHT = /* glsl */ `
uniform sampler2D uTrans, uMulti;
uniform vec3 uSun;
vec3 sunAt(float r, float mus) {
  // the planet's own shadow
  float edge = -sqrt(max(1.0 - Rg * Rg / (r * r), 0.0));
  return texture(uTrans, transUv(r, mus)).rgb * smoothstep(edge - 0.005, edge + 0.005, mus);
}
// light scattered towards the eye along a ray, and what is left of the light behind it (T)
vec3 scatter(vec3 o, vec3 d, float tmax, int N, out vec3 T) {
  vec2 g = ball(o, d, Rg);
  float t1 = g.x > 0.0 ? g.x : ball(o, d, Rt).y;
  t1 = min(t1, tmax);
  T = vec3(1.0);
  vec3 L = vec3(0.0);
  float mu = dot(d, uSun), pr = phR(mu), pm = phM(mu), prev = 0.0;
  for (int i = 1; i <= N; i++) {
    float x = float(i) / float(N), t = t1 * x * x, dt = t - prev;
    vec3 p = o + d * (prev + dt * 0.4);
    prev = t;
    float r = length(p), h = r - Rg, sM;
    vec3 sR, ext;
    air(h, sR, sM, ext);
    float mus = dot(p, uSun) / r;
    vec3 S = sunAt(r, mus) * (sR * pr + sM * pm) + texture(uMulti, vec2(mus * 0.5 + 0.5, h / (Rt - Rg))).rgb * (sR + sM);
    vec3 a = exp(-ext * dt);
    L += T * (S - S * a) / max(ext, vec3(1e-6));
    T *= a;
  }
  return L * SUN_E;
}
`;

// how the round sky is laid out in a flat picture: more detail near the horizon, the sun in the middle
export const PANO = /* glsl */ `
vec2 panoUv(vec3 d) {
  return vec2(atan(d.x, -d.z) * 0.15915494 + 0.5, sqrt(asin(clamp(d.y, 0.0, 1.0)) * 0.63661977));
}
`;
const PANO_DIR = /* glsl */ `
vec3 panoDir(vec2 uv) {
  float a = (uv.x - 0.5) * 6.2831853, e = uv.y * uv.y * 1.5707963;
  return vec3(sin(a) * cos(e), sin(e), -cos(a) * cos(e));
}
`;
/** For any shader that needs the sky: skyRad(direction, blur) and clearSky(direction). */
export const SKY = /* glsl */ `
uniform sampler2D uSkyLut, uClouds;
uniform float uCloudRot;
${PANO}
vec3 clearSky(vec3 d) { return textureLod(uSkyLut, panoUv(d), 0.0).rgb; }
vec3 skyRad(vec3 d, float lod) {
  vec2 uv = panoUv(d);
  vec4 c = textureLod(uClouds, uv + vec2(uCloudRot, 0.0), lod);
  return textureLod(uSkyLut, uv, 0.0).rgb * c.a + c.rgb;
}
`;

const SHAPE = /* glsl */ `
uvec3 pcg3(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hh(vec3 p) { return vec3(pcg3(uvec3(ivec3(p)) + 77u) >> 8u) * (1.0 / 16777216.0); }
float grad(vec3 x, float f) {
  vec3 p = floor(x), w = x - p, u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
  float r[8];
  for (int i = 0; i < 8; i++) {
    vec3 o = vec3(i & 1, (i >> 1) & 1, (i >> 2) & 1);
    r[i] = dot(hh(mod(p + o, f)) * 2.0 - 1.0, w - o);
  }
  return mix(mix(mix(r[0], r[1], u.x), mix(r[2], r[3], u.x), u.y), mix(mix(r[4], r[5], u.x), mix(r[6], r[7], u.x), u.y), u.z);
}
float worl(vec3 x, float f) {
  vec3 p = floor(x), w = x - p;
  float m = 9.0;
  for (int k = 0; k < 27; k++) {
    vec3 o = vec3(k % 3, (k / 3) % 3, k / 9) - 1.0;
    vec3 d = o + hh(mod(p + o, f)) - w;
    m = min(m, dot(d, d));
  }
  return clamp(1.0 - m, 0.0, 1.0);
}
float worlF(vec3 p, float f) { return worl(p * f, f) * 0.625 + worl(p * f * 2.0, f * 2.0) * 0.25 + worl(p * f * 4.0, f * 4.0) * 0.125; }
float remap(float x, float a, float b, float c, float d) { return c + (x - a) * (d - c) / (b - a); }
uniform float uZ;
`;

const CLOUDS = /* glsl */ `
uniform sampler3D uShape, uDetail;
uniform sampler2D uSkyLut;
uniform float uSeed;
const float CB = 0.95, CT = 3.9; // km: cloud base and highest tops
float h11(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float remap(float x, float a, float b, float c, float d) { return c + (x - a) * (d - c) / (b - a); }
float sn(vec2 p) {
  vec2 i = floor(p), f = p - i, u = f * f * (3.0 - 2.0 * f);
  return mix(mix(h11(i), h11(i + vec2(1, 0)), u.x), mix(h11(i + vec2(0, 1)), h11(i + vec2(1, 1)), u.x), u.y);
}
float sf(vec2 p) { return sn(p) * 0.55 + sn(p * 2.13 + 7.7) * 0.28 + sn(p * 4.37 + 3.1) * 0.17; }
// where clouds are, and how tall they grow (x = cover, y = height)
vec2 weather(vec2 p) {
  float big = sf(p * 0.052 + vec2(7.7, 52.4));
  float mid = sf(p * 0.17 + vec2(2.1, 9.4));
  float l = length(p), far = smoothstep(9.0, 30.0, l);
  float c = smoothstep(mix(0.47, 0.53, far), mix(0.74, 0.80, far), big * 0.62 + mid * 0.42);
  // the evening sun looks through a gap
  c *= 1.0 - 0.94 * smoothstep(0.972, 0.996, dot(p, normalize(uSun.xz)) / max(l, 0.01));
  float tall = mix(0.24, 1.0, smoothstep(0.45, 0.8, big) * (0.45 + 0.55 * mid));
  return vec2(c, tall);
}
// cloud thickness at a point (km, y = height above the sea)
float dens(vec3 p, float h, bool fine) {
  float k = (h - CB) / (CT - CB);
  if (k <= 0.0 || k >= 1.0) return 0.0;
  vec2 w = weather(p.xz);
  if (w.x < 0.02) return 0.0;
  float ks = k / w.y;                              // 0 at the flat base, 1 at this cloud's top
  if (ks >= 1.0) return 0.0;
  vec4 n = textureLod(uShape, p / 5.6, 0.0);
  float f = dot(n.gba, vec3(0.625, 0.25, 0.125));
  float base = clamp(remap(n.r, f - 1.0, 1.0, 0.0, 1.0), 0.0, 1.0);
  float prof = smoothstep(0.0, 0.05, ks) * (1.0 - smoothstep(0.35, 1.0, ks) * 0.85);
  float cov = w.x * prof;
  float d = clamp(remap(base, 1.0 - cov, 1.0, 0.0, 1.0), 0.0, 1.0) * w.x;
  if (d <= 0.0) return 0.0;
  if (fine) {
    vec3 e = textureLod(uDetail, p / 0.82, 0.0).rgb;
    float q = dot(e, vec3(0.6, 0.27, 0.13));
    q = mix(1.0 - q, q, clamp(ks * 5.0, 0.0, 1.0)); // wispy underneath, cauliflower on top
    vec3 e2 = textureLod(uDetail, p / 0.23 + 0.37, 0.0).rgb;
    q = q * 0.78 + e2.r * 0.22;
    d = clamp(remap(d, q * 0.42, 1.0, 0.0, 1.0), 0.0, 1.0);
  }
  return d * mix(0.55, 1.25, ks);
}
float hg(float m, float g) { return (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * m, 1.5)); }
const float EXT = 62.0; // per km at full thickness
float toSun(vec3 p) {
  float t = 0.0, s = 0.035, o = 0.0;
  for (int i = 0; i < 9; i++) {
    vec3 q = p + uSun * (t + s * 0.5);
    float h = length(q + vec3(0.0, Rg, 0.0)) - Rg;
    o += dens(q, h, i < 4) * s;
    t += s;
    s *= 1.62;
  }
  return o * EXT;
}
float cel(vec2 p) {
  vec2 i = floor(p), f = p - i;
  float m = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 o = vec2(x, y); vec2 r = o + 0.5 + (vec2(h11(i + o), h11(i + o + 57.0)) - 0.5) * 0.9 - f; m = min(m, dot(r, r)); }
  return 1.0 - sqrt(m);
}
// thickness of the small puffs
float puffs(vec2 w, float cv) {
  float c = cel(w * vec2(0.95, 0.62)) * 0.62 + cel(w * vec2(2.3, 1.7) + 9.0) * 0.26 + cel(w * 5.1 + 4.0) * 0.12;
  c += (sf(w * 3.7) - 0.5) * 0.24;
  return smoothstep(0.66 - 0.30 * cv, 0.98 - 0.22 * cv, c) * cv;
}
void main() {
  // jitter inside the pixel and along the ray; the passes are averaged
  vec2 j = vec2(h11(gl_FragCoord.xy + uSeed * 17.31), h11(gl_FragCoord.yx + uSeed * 31.7 + 5.0));
  vec3 d = panoDir((gl_FragCoord.xy + (j - 0.5)) / uRes);
  vec3 o0 = vec3(0.0, Rg + 0.0012, 0.0);
  float mu = dot(d, uSun);
  float a = ball(o0, d, Rg + CB).y, b = ball(o0, d, Rg + CT).y;
  vec3 C = vec3(0.0);
  float Tr = 1.0, sumT = 0.0, sumW = 0.0;
  // light from the whole sky: bluer from above, warm from the horizon
  vec3 up = textureLod(uSkyLut, vec2(0.25, 0.8), 0.0).rgb * 0.6 + textureLod(uSkyLut, vec2(0.75, 0.62), 0.0).rgb * 0.4;
  vec3 low = (textureLod(uSkyLut, vec2(0.2, 0.2), 0.0).rgb + textureLod(uSkyLut, vec2(0.8, 0.2), 0.0).rgb + textureLod(uSkyLut, vec2(0.02, 0.2), 0.0).rgb) / 3.0;
  if (a < 75.0) {
    b = min(b, a + 34.0);
    float fineStep = clamp(a * 0.0022, 0.018, 0.075), coarse = fineStep * 4.0;
    float t = a + coarse * h11(gl_FragCoord.xy * 0.73 + uSeed * 7.77 + 2.0);
    int empty = 6;
    float phS = mix(hg(mu, 0.82), hg(mu, -0.22), 0.3);
    float phS2 = mix(hg(mu, 0.5), hg(mu, -0.12), 0.35), phS3 = mix(hg(mu, 0.25), hg(mu, -0.05), 0.4);
    for (int i = 0; i < 420; i++) {
      if (t > b || Tr < 0.008) break;
      vec3 p = d * t + vec3(0.0, 0.0012, 0.0);
      float h = length(p + vec3(0.0, Rg, 0.0)) - Rg;
      bool inside = empty < 6;
      float q = dens(p, h, inside);
      if (!inside) {
        if (q > 0.0) { t = max(a, t - coarse); empty = 0; } else t += coarse;
        continue;
      }
      if (q > 0.0) {
        empty = 0;
        float ks = clamp((h - CB) / (CT - CB), 0.0, 1.0);
        vec3 pc = p + vec3(0.0, Rg, 0.0);
        vec3 sun = sunAt(Rg + h, dot(pc, uSun) / length(pc)) * SUN_E;
        float od = toSun(p);
        // light that bounced several times inside the cloud, in three rounds
        float lit = phS * exp(-od) + 0.55 * phS2 * exp(-od * 0.32) + 0.34 * phS3 * exp(-od * 0.09);
        lit *= 1.0 - 0.5 * exp(-q * 5.0 - od * 0.25) * (1.0 - smoothstep(-0.9, 0.2, mu)); // soft dark edges away from the sun
        vec3 amb = mix(low * 0.55, up * 1.05, smoothstep(0.0, 0.55, ks)) * mix(0.55, 1.0, ks) * 0.45;
        float ex = q * EXT;
        vec3 S = (sun * lit * 1.9 + amb) * ex;
        float a1 = exp(-ex * fineStep);
        vec3 add = (S - S * a1) / ex;
        C += Tr * add;
        float w = Tr * (1.0 - a1);
        sumT += t * w; sumW += w;
        Tr *= a1;
      } else empty++;
      t += fineStep;
    }
  }
  Tr = Tr < 0.01 ? 0.0 : Tr;
  // the air in front of the clouds: far ones melt into the haze
  if (sumW > 0.0) {
    vec3 T;
    float dist = sumT / sumW;
    vec3 fog = scatter(o0, d, dist, 12, T);
    C = C * T + fog * (1.0 - Tr);
  }
  // a field of small puffs at 4.6 km, in rows like sheep; the sun lights their edges
  float md = ball(o0, d, Rg + 4.6).y;
  if (md < 150.0) {
    vec2 q = mat2(0.94, -0.34, 0.34, 0.94) * (d * md).xz;
    float cv = smoothstep(0.50, 0.70, sf(q * 0.032 + vec2(63.0, 17.0))) * (1.0 - smoothstep(60.0, 145.0, md));
    if (cv > 0.0) {
      vec2 w = q + vec2(sf(q * 0.55), sf(q * 0.55 + 31.0)) * 1.3, sd = normalize(uSun.xz * mat2(0.94, 0.34, -0.34, 0.94)) * 0.16;
      float a0 = puffs(w, cv), a1 = puffs(w + sd, cv), a2 = puffs(w + sd * 2.4, cv);
      float od = a0 * 3.2, al = 1.0 - exp(-od);
      vec3 T;
      vec3 fog = scatter(o0, d, md, 8, T);
      vec3 sun = sunAt(Rg + 4.6, uSun.y) * SUN_E;
      float shade = exp(-(a1 * 1.7 + a2 * 1.3));
      vec3 c = sun * (hg(mu, 0.78) * 0.9 * exp(-od * 0.9) + hg(mu, 0.2) * 1.15 * shade + 0.022) + mix(low, up, 0.55) * 0.30;
      C += Tr * al * (c * T + fog * 0.9);
      Tr *= 1.0 - al * 0.97;
    }
  }
  // high ice clouds: fine threads combed by the wind, with wide open sky between them
  float hi = ball(o0, d, Rg + 8.6).y;
  if (hi < 260.0) {
    vec2 q = mat2(0.82, 0.57, -0.57, 0.82) * (d * hi).xz;
    vec2 wv = vec2(sf(q * 0.05 + 3.0), sf(q * 0.05 + 21.0)) * 6.0 + vec2(sf(q * 0.19 + 13.0), sf(q * 0.19 + 51.0)) * 1.7;
    vec2 k = q + wv;
    float broad = sf(k * vec2(0.05, 0.21));
    float thread = sf(k * vec2(0.16, 1.15) + 9.0) * 0.55 + sf(k * vec2(0.42, 3.7) + 27.0) * 0.30 + sf(k * vec2(0.9, 8.6) + 3.0) * 0.15;
    float cv = smoothstep(0.52, 0.80, sf(q * 0.024 + 40.0));
    float od = pow(clamp(broad * 1.5 - 0.52, 0.0, 1.0), 1.4) * smoothstep(0.28, 0.74, thread) * cv * 0.85;
    float fd = 1.0 - smoothstep(90.0, 220.0, hi);
    float al = (1.0 - exp(-od / max(d.y, 0.22) * 0.42)) * fd;
    vec3 T;
    vec3 fog = scatter(o0, d, hi, 10, T);
    vec3 sun = sunAt(Rg + 8.6, uSun.y) * SUN_E;
    vec3 c = sun * (hg(mu, 0.72) * 0.6 + hg(mu, 0.1) * 0.85) + low * 0.25;
    C += Tr * al * (c * T + fog * 0.9);
    Tr *= 1.0 - al * 0.9;
  }
  o = vec4(C, Tr);
}
`;

export class Atmosphere {
  /** q: { width, height, passes, noise } */
  constructor(gpu, sunDir, q) {
    this.gpu = gpu;
    this.q = q;
    this.sun = sunDir.clone().normalize();
    this.pass = 0;
    this.tile = 0;
    this.uniforms = { uSkyLut: { value: null }, uClouds: { value: null }, uCloudRot: { value: 0 } };
  }

  async build(progress = () => {}) {
    const { gpu, q } = this, W = q.width, H = q.height;
    // how much light gets through the air to every height, for every sun angle
    this.trans = target(256, 64, { type: THREE.FloatType });
    const mT = pass(`${AIR}
      void main() {
        float H = sqrt(Rt * Rt - Rg * Rg), rho = H * vUv.y, r = sqrt(rho * rho + Rg * Rg);
        float a = Rt - r, b = rho + H, d = a + vUv.x * (b - a);
        float mu = d == 0.0 ? 1.0 : clamp((H * H - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0);
        vec3 od = vec3(0.0);
        const int N = 48;
        for (int i = 0; i < N; i++) {
          float t = d * (float(i) + 0.5) / float(N), h = sqrt(r * r + t * t + 2.0 * r * mu * t) - Rg, sM;
          vec3 sR, e;
          air(h, sR, sM, e);
          od += e * d / float(N);
        }
        o = vec4(exp(-od), 1.0);
      }`);
    gpu.draw(mT, this.trans);
    mT.dispose();
    // light that bounced around in the air
    this.multi = target(32, 32, { type: THREE.FloatType });
    const mM = pass(`${AIR}
      uniform sampler2D uTrans;
      void main() {
        float mus = vUv.x * 2.0 - 1.0, r = Rg + 0.01 + vUv.y * (Rt - Rg - 0.02);
        vec3 sun = vec3(sqrt(max(0.0, 1.0 - mus * mus)), mus, 0.0), po = vec3(0.0, r, 0.0), L2 = vec3(0.0), F = vec3(0.0);
        for (int i = 0; i < 64; i++) {
          float z = 1.0 - (float(i) + 0.5) / 32.0, p = 2.39996323 * float(i), s = sqrt(1.0 - z * z);
          vec3 d = vec3(cos(p) * s, z, sin(p) * s);
          vec2 g = ball(po, d, Rg);
          bool hit = g.x > 0.0;
          float t1 = hit ? g.x : ball(po, d, Rt).y, prev = 0.0;
          vec3 T = vec3(1.0);
          for (int k = 1; k <= 20; k++) {
            float t = t1 * float(k) / 20.0, dt = t - prev;
            vec3 q = po + d * (prev + dt * 0.3);
            prev = t;
            float rr = length(q), sM; vec3 sR, e;
            air(rr - Rg, sR, sM, e);
            float m = dot(q, sun) / rr, edge = -sqrt(max(1.0 - Rg * Rg / (rr * rr), 0.0));
            vec3 S = (sR + sM), a = exp(-e * dt), I = (S - S * a) / max(e, vec3(1e-6));
            F += T * I;
            L2 += T * I * texture(uTrans, transUv(rr, m)).rgb * step(edge, m) / (4.0 * PI);
            T *= a;
          }
          if (hit) { float m = max(dot(normalize(po + d * t1), sun), 0.0); L2 += T * texture(uTrans, transUv(Rg, m)).rgb * m * 0.12 / PI; }
        }
        L2 /= 64.0; F /= 64.0;
        o = vec4(L2 / (1.0 - F), 1.0);
      }`, { uTrans: { value: this.trans.texture } });
    gpu.draw(mM, this.multi);
    mM.dispose();
    const base = { uTrans: { value: this.trans.texture }, uMulti: { value: this.multi.texture }, uSun: { value: this.sun } };
    // the clear sky in every direction
    this.lut = target(1024, 256, { wrapS: THREE.RepeatWrapping });
    const mS = pass(`${AIR}${LIGHT}${PANO_DIR}
      void main() { vec3 T; o = vec4(scatter(vec3(0.0, Rg + ${ALT}, 0.0), panoDir(vUv), 1e6, 64, T), 1.0); }`, base);
    gpu.draw(mS, this.lut);
    mS.dispose();
    this.uniforms.uSkyLut.value = this.lut.texture;
    progress(0.1);
    await gpu.rest();

    // 3D noise the clouds are carved from
    const vol = async (n, glsl, from, to) => {
      const rt = new THREE.WebGL3DRenderTarget(n, n, n, { depthBuffer: false });
      Object.assign(rt.texture, {
        format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
        wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping, generateMipmaps: false,
      });
      const m = pass(SHAPE + glsl, { uZ: { value: 0 } });
      for (let z = 0; z < n; z++) {
        m.uniforms.uZ.value = (z + 0.5) / n;
        gpu.draw(m, rt, z);
        if (z % 16 === 15) { progress(from + (to - from) * (z / n)); await gpu.rest(); }
      }
      m.dispose();
      return rt;
    };
    this.shape = await vol(q.noise, `
      void main() {
        vec3 p = vec3(vUv, uZ);
        float f = 4.0, a = 1.0, n = 0.0;
        for (int i = 0; i < 6; i++) { n += a * grad(p * f, f); f *= 2.0; a *= 0.555; }
        n = abs(mix(1.0, n, 0.5) * 2.0 - 1.0);
        float w = worlF(p, 4.0);
        o = vec4(clamp(remap(n, 0.0, 1.0, w, 1.0), 0.0, 1.0), w, worlF(p, 8.0), worlF(p, 16.0));
      }`, 0.1, 0.3);
    this.detail = await vol(32, `
      void main() { vec3 p = vec3(vUv, uZ); o = vec4(worlF(p, 2.0), worlF(p, 4.0), worlF(p, 8.0), 1.0); }`, 0.3, 0.34);

    this.clouds = target(W, H, { wrapS: THREE.RepeatWrapping, mips: true });
    this.clouds.texture.generateMipmaps = false; // made by hand after each full pass
    this.cloudMat = pass(`${AIR}${LIGHT}
      uniform vec2 uRes;
      ${PANO_DIR}${CLOUDS}`, {
      ...base, uShape: { value: this.shape.texture }, uDetail: { value: this.detail.texture }, uSkyLut: { value: this.lut.texture },
      uRes: { value: new THREE.Vector2(W, H) }, uSeed: { value: 0 },
    }, { blending: THREE.CustomBlending, blendSrc: THREE.ConstantAlphaFactor, blendDst: THREE.OneMinusConstantAlphaFactor, transparent: true });
    this.uniforms.uClouds.value = this.clouds.texture;
    this.tiles = this.tileList();
    this.tile = 0;
    this.pass = 0;
    // one pass is grainy; every further one makes the clouds cleaner. As many as fit into a few seconds, refine() does the rest.
    const t0 = performance.now(), n = this.tiles.length, most = 2600;
    for (let i = 0; this.cloudMat; i++) {
      this.drawTile();
      if (i % 2 === 1) {
        await gpu.rest();
        const t = performance.now() - t0;
        progress(0.34 + 0.66 * Math.min(1, Math.max(t / most, (i / n) * 0.2)));
        if ((i + 1) % n === 0 && (t > most || t + (t / (i + 1)) * n > most * 1.35)) break;
      }
    }
    if (this.cloudMat) this.tiles = this.tileList(48, 16);
    progress(1);
  }

  tileList(nx = 12, ny = 4) {
    const { width: W, height: H } = this.q, tw = Math.ceil(W / nx), th = Math.ceil(H / ny), out = [];
    for (let y = 0; y < H; y += th) for (let x = 0; x < W; x += tw) out.push([x, y, Math.min(tw, W - x), Math.min(th, H - y)]);
    return out;
  }

  /** Draw one piece of the cloud picture. Every finished round makes the picture less grainy. */
  drawTile() {
    const rt = this.clouds, m = this.cloudMat, [x, y, w, h] = this.tiles[this.tile];
    m.uniforms.uSeed.value = this.pass * 3.17 + 1;
    m.blendAlpha = 1 / (this.pass + 1);
    rt.scissorTest = true;
    rt.scissor.set(x, y, w, h);
    this.gpu.draw(m, rt);
    rt.scissorTest = false;
    if (++this.tile >= this.tiles.length) {
      this.tile = 0;
      this.pass++;
      this.mips();
      if (this.pass >= this.q.passes) this.finish();
    }
  }

  mips() {
    // three.js makes mipmaps when a target is unbound with generateMipmaps on: do it once, now
    const t = this.clouds.texture, r = this.gpu.r;
    t.generateMipmaps = true;
    r.setRenderTarget(this.clouds);
    const gl = r.getContext(), tex = r.properties.get(t).__webglTexture;
    r.setRenderTarget(null);
    r.state.bindTexture(gl.TEXTURE_2D, tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    r.state.unbindTexture();
    t.generateMipmaps = false;
  }

  /** A little more cleaning up of the cloud picture (called every frame until it is done). */
  refine(n = 1) {
    for (; n > 0 && this.cloudMat; n--) this.drawTile();
    return !!this.cloudMat;
  }

  finish() {
    if (this.cloudMat) { this.cloudMat.dispose(); this.cloudMat = null; }
    for (const k of ['shape', 'detail']) if (this[k]) { this[k].dispose(); this[k] = null; }
  }

  /** Sunlight reaching the ground: how strong each colour is after its long way through the air. */
  sunColor() {
    const Rg = 6360, Rt = 6460, mu = this.sun.y, r = Rg + 0.002, N = 200;
    const d = -r * mu + Math.sqrt(r * r * (mu * mu - 1) + Rt * Rt);
    const od = [0, 0, 0];
    for (let i = 0; i < N; i++) {
      const t = (d * (i + 0.5)) / N, h = Math.sqrt(r * r + t * t + 2 * r * mu * t) - Rg;
      const dR = Math.exp(-h / 8), dM = Math.exp(-h / 1.2) * 4.44e-3 * HAZE, dO = Math.max(0, 1 - Math.abs(h - 25) / 15);
      [[5.802e-3, 0.65e-3], [13.558e-3, 1.881e-3], [33.1e-3, 0.085e-3]].forEach(([R, O], k) => { od[k] += ((R * dR + dM + O * dO) * d) / N; });
    }
    return new V3(...od.map((v) => SUN_E * Math.exp(-v)));
  }

  /** Averages the sky by reading a tiny copy back: light from above, and the colour of the horizon. */
  measure() {
    const rt = target(64, 32, { type: THREE.FloatType });
    const m = pass(`${SKY}
      void main() {
        float a = (vUv.x - 0.5) * 6.2831853, e = vUv.y * 1.5707963;
        o = vec4(skyRad(vec3(sin(a) * cos(e), sin(e), -cos(a) * cos(e)), 5.0), 1.0);
      }`, this.uniforms);
    this.gpu.draw(m, rt);
    const px = new Float32Array(64 * 32 * 4);
    this.gpu.r.readRenderTargetPixels(rt, 0, 0, 64, 32, px);
    m.dispose();
    rt.dispose();
    const irr = [0, 0, 0], hor = [0, 0, 0], avg = [0, 0, 0];
    let wi = 0;
    for (let j = 0; j < 32; j++) {
      const e = ((j + 0.5) / 32) * Math.PI * 0.5, dw = Math.cos(e) * (Math.PI * 0.5 / 32) * (Math.PI * 2 / 64);
      for (let i = 0; i < 64; i++) {
        const k = (j * 64 + i) * 4;
        for (let c = 0; c < 3; c++) {
          irr[c] += px[k + c] * Math.sin(e) * dw;
          avg[c] += px[k + c] * dw;
          if (j < 2) hor[c] += px[k + c] / 128;
        }
        wi += dw;
      }
    }
    // the same light on walls facing six ways; from below comes what sunny sand, grass and sea throw back
    const sun = this.sunColor(), E = [0, 1, 2].map((c) => irr[c] + sun.getComponent(c) * Math.max(0, this.sun.y)), low = [0.17, 0.155, 0.11].map((a, c) => (a * E[c]) / Math.PI);
    const cube = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map(([x, y, z]) => {
      const s = [0, 0, 0];
      for (let j = 0; j < 32; j++) {
        const e = ((j + 0.5) / 32) * Math.PI * 0.5, ce = Math.cos(e), se = Math.sin(e), dw = ce * (Math.PI * 0.5 / 32) * (Math.PI * 2 / 64);
        for (let i = 0; i < 64; i++) {
          const a = ((i + 0.5) / 64 - 0.5) * Math.PI * 2, dx = Math.sin(a) * ce, dz = -Math.cos(a) * ce, up = Math.max(0, dx * x + se * y + dz * z), dn = Math.max(0, dx * x - se * y + dz * z), k = (j * 64 + i) * 4;
          for (let c = 0; c < 3; c++) s[c] += (px[k + c] * up + low[c] * dn) * dw;
        }
      }
      return new V3(...s);
    });
    return { cube, irradiance: new V3(...irr), horizon: new V3(...hor), average: new V3(...avg.map((v) => v / wi)) };
  }

  dispose() {
    this.finish();
    for (const k of ['trans', 'multi', 'lut', 'clouds']) if (this[k]) { this[k].dispose(); this[k] = null; }
  }
}
