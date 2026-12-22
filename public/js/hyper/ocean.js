// HYPER REALISTIC sea. The five big waves are exactly the ones the boats float on (water.js); everything finer is
// added here: thousands of ripples, their glitter in the sun, a true mirror image of boats and islands, water you can
// look into, light patterns on the sea floor, and foam that forms lace and dissolves.
import * as THREE from 'three';
import { WAVES, waveState, WAVE_PERIOD, DRY_STENCIL } from '../water.js';
import { mulberry32 } from '../util.js';
import { pass, target, bakeSurface } from './gpu.js';
import { H, COMMON, SHADOW } from './glsl.js';
import { LAYER } from './shadow.js';
import { Wakes } from './wake.js';

const TAU = Math.PI * 2;
const NW = WAVES.length;
const LA = 37.3, LB = 5.7;        // size of the two ripple tiles (m)
export const RIPPLE_TILE = LB;
const WIND = 0.72;                // direction the ripples run (rad)

// ripples: gravity makes long ones run faster, surface tension the tiniest ones
const omega = (k) => (TAU * Math.max(1, Math.round((Math.sqrt(9.81 * k + 7.4e-5 * k * k * k) * WAVE_PERIOD) / TAU))) / WAVE_PERIOD;

function ripples(L, n, lo, hi, seed, slope, spread) {
  const r = mulberry32(seed), used = new Set(), out = [];
  for (let i = 0; i < n * 3 && out.length < n; i++) {
    const m = lo * Math.pow(hi / lo, ((i % n) + r()) / n);
    let g = 0;
    for (let k = 0; k < 4; k++) g += r() - 0.5;
    const a = WIND + g * spread + (r() < 0.14 ? Math.PI : 0);
    const x = Math.round(m * Math.cos(a)), z = Math.round(m * Math.sin(a)), key = x + ',' + z;
    if ((!x && !z) || used.has(key)) continue;
    used.add(key);
    const k = (TAU * Math.hypot(x, z)) / L;
    out.push({ x, z, k, w: omega(k), phi: r() * TAU, s: slope * (0.7 + 0.6 * r()) });
  }
  return out;
}

/** The same islands the physics uses, for shaders: distance to the shore and the height of the sea floor. */
const ISLES = 40;
const SHORE_GLSL = /* glsl */ `
uniform vec4 uIsl[${ISLES}], uIsN[${ISLES}], uIsP[${ISLES}];
uniform int uIsC;
vec2 shoreAt(vec2 p) {
  float best = 400.0, floorY = -60.0;
  for (int i = 0; i < ${ISLES}; i++) {
    if (i >= uIsC) break;
    vec4 I = uIsl[i];
    vec2 d = p - I.xy;
    float l = length(d);
    if (l > I.z * 1.35 + 140.0) continue;
    float a = atan(d.y, d.x);
    float rr = I.z * (1.0 + uIsN[i].x * sin(3.0 * a + uIsP[i].x) + uIsN[i].y * sin(5.0 * a + uIsP[i].y) + uIsN[i].z * sin(2.0 * a + uIsP[i].z));
    best = min(best, l - rr);
  }
  return vec2(best, 0.0);
}
`;

/** The sea floor as it looks: like the real one next to the beach, then a wide shallow lagoon, then a drop-off. */
export function seaFloor(s) {
  if (s <= 4.4) return -0.3 * s;
  const y = -1.32 - (s - 4.4) * 0.078;
  const k = Math.min(1, Math.max(0, (s - 34) / 34));
  return y - k * k * (3 - 2 * k) * 13 - Math.max(0, s - 68) * 0.2;
}

const VERT = /* glsl */ `
uniform float uTW, uScale;
uniform vec4 uWaveA[${NW}];
uniform vec2 uWaveB[${NW}];
uniform sampler2D uWk;
uniform vec4 uWkR;
attribute float aSpacing;
varying vec3 vW;
varying float vWk;
uniform mat4 uShM0, uShM1;
varying vec3 vSh0, vSh1;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float h = 0.0;
  for (int i = 0; i < ${NW}; i++) {
    vec4 A = uWaveA[i];
    float lambda = 6.2831853 / A.z;
    float lod = 1.0 - smoothstep(lambda * 0.2, lambda * 0.45, aSpacing);
    h += A.w * uScale * lod * (exp(sin(A.z * dot(A.xy, wp.xz) - uWaveB[i].x * uTW + uWaveB[i].y) - 1.0) - 0.4657596);
  }
  vec2 q = (wp.xz - uWkR.xy) * uWkR.z;
  vWk = all(greaterThan(q, vec2(0.0))) && all(lessThan(q, vec2(1.0))) && aSpacing < 2.5 ? textureLod(uWk, q, 0.0).r : 0.0;
  h += clamp(vWk, -0.5, 0.8);
  wp.y += h;
  vW = wp.xyz;
  vSh0 = (uShM0 * vec4(wp.xyz + vec3(0.0, 0.03, 0.0), 1.0)).xyz;
  vSh1 = (uShM1 * vec4(wp.xyz + vec3(0.0, 0.2, 0.0), 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
${COMMON}${SHADOW}
uniform float uScale;
uniform vec4 uWaveA[${NW}];
uniform vec2 uWaveB[${NW}];
uniform sampler2D uRipA, uRipB, uFoamT, uScene, uDepth, uMir, uMirD, uWk, uFo, uShoreT;
uniform vec4 uWkR, uFoR, uShoreR;
uniform mat4 uMirVP, uMirInv;
uniform vec2 uRes;
uniform vec3 uAbs, uBody;
uniform mat4 projectionMatrix;
uniform float uGust;
varying vec3 vW;
varying float vWk;
varying vec3 vSh0, vSh1;
const float PI = 3.14159265;

#define n2(p) ln(p)
float viewZ(float d) { return projectionMatrix[3][2] / (d * 2.0 - 1.0 + projectionMatrix[2][2]); }

void main() {
  vec3 P = vW, to = P - cameraPosition;
  float dist = length(to);
  vec3 D = to / dist, V = -D;
  vec2 fx = dFdx(P.xz), fy = dFdy(P.xz);
  vec2 uv = gl_FragCoord.xy / uRes;

  // ---- the shape of the surface. Waves too small for one pixel become roughness instead.
  vec2 sl = vec2(0.0);
  float var = 0.0006, crest = 0.0, crestOld = 0.0, amp = 0.0;
  for (int i = 0; i < ${NW}; i++) {
    vec4 A = uWaveA[i];
    float th = A.z * dot(A.xy, P.xz) - uWaveB[i].x * uTW + uWaveB[i].y;
    float e = exp(sin(th) - 1.0), a = A.w * uScale;
    vec2 K = A.xy * A.z;
    float seen = exp(-0.22 * (dot(K, fx) * dot(K, fx) + dot(K, fy) * dot(K, fy)));
    float s = e * cos(th) * a * A.z;
    sl += A.xy * s * seen;
    var += 0.16 * a * a * A.z * A.z * (1.0 - seen * seen);
    crest += a * e; crestOld += a * exp(sin(th + 0.62) - 1.0); amp += a;
  }
  crest /= amp; crestOld /= amp;
  // wind patches: areas with more or fewer ripples
  float gust = 0.50 + 0.85 * smoothstep(0.15, 0.85, n2(P.xz * 0.0085 + vec2(uTW * 0.008, 0.0)) * 0.6 + n2(P.xz * 0.031 - vec2(0.0, uTW * 0.012)) * 0.4);
  gust *= uGust;
  vec4 rA = texture2D(uRipA, P.xz / ${LA.toFixed(2)}), rB = texture2D(uRipB, P.xz / ${LB.toFixed(2)});
  vec2 q = mat2(0.8090, 0.5878, -0.5878, 0.8090) * P.xz;
  vec4 rC = texture2D(uRipB, q / 17.9 + 0.37);
  vec2 cs = transpose(mat2(0.8090, 0.5878, -0.5878, 0.8090)) * rC.xy;
  float kA = 0.9 * gust, kB = 0.85 * gust, kC = 0.6 * gust;
  sl += rA.xy * kA + rB.xy * kB + cs * kC;
  var += max(0.0, rA.z - dot(rA.xy, rA.xy)) * kA * kA + max(0.0, rB.z - dot(rB.xy, rB.xy)) * kB * kB + max(0.0, rC.z - dot(rC.xy, rC.xy)) * kC * kC;

  // ---- wakes
  vec2 wq = (P.xz - uWkR.xy) * uWkR.z, fq = (P.xz - uFoR.xy) * uFoR.z;
  if (all(greaterThan(wq, vec2(0.0))) && all(lessThan(wq, vec2(1.0)))) {
    vec4 w = texture2D(uWk, wq);
    sl += clamp(w.yz, vec2(-1.2), vec2(1.2)) * 0.9;
    var += clamp(w.w - dot(w.yz, w.yz), 0.0, 0.2);
  }
  vec4 fo = vec4(0.0);
  if (all(greaterThan(fq, vec2(0.0))) && all(lessThan(fq, vec2(1.0)))) {
    vec2 e = min(fq, 1.0 - fq);
    fo = texture2D(uFo, fq) * smoothstep(0.0, 0.08, min(e.x, e.y));
  }

  // ---- how deep is it here?
  float zW = 1.0 / gl_FragCoord.w;                    // distance along the view axis
  float zS = viewZ(texture2D(uDepth, uv).r);
  vec2 shore = texture2D(uShoreT, (P.xz - uShoreR.xy) * uShoreR.z).rg;
  float deepMap = max(0.0, P.y - shore.y);
  float slack = 0.02 + dist * dist * 1.2e-6;
  float under = max(0.0, (zS / zW - 1.0) * dist * abs(D.y) - slack);      // metres of water above what is seen there
  float reliable = 1.0 - smoothstep(350.0, 900.0, dist);
  float depth = mix(deepMap, min(under, 40.0), reliable);

  // ---- foam: whitecaps, the shoreline, everything that touches the water, and wakes
  vec4 fT = texture2D(uFoamT, P.xz / 7.3 + vec2(uTW * 0.006, 0.0)), fT2 = texture2D(uFoamT, (P.xz + sl * 0.5) / 2.35 + 0.31);
  float lace = fT.r * 0.62 + fT2.r * 0.38;
  float patchy = n2(P.xz * 0.07 + uTW * 0.05) * 0.65 + n2(P.xz * 0.23) * 0.35;
  float cap = smoothstep(0.84, 1.0, crest + (patchy - 0.5) * 0.30) * 0.66 + smoothstep(0.74, 1.0, crestOld + (patchy - 0.5) * 0.36) * 0.30;
  vec2 al = vec2(dot(P.xz, uWaveA[0].xy), dot(P.xz, vec2(-uWaveA[0].y, uWaveA[0].x)));   // across and along the crest
  float torn = ln4(al * vec2(0.55, 0.14) + 5.0).x, bits = ln4(al * vec2(2.6, 0.9) + 9.0).y;
  cap *= smoothstep(0.38, 0.62, patchy) * smoothstep(0.34, 0.66, torn) * (0.45 + 0.75 * smoothstep(0.30, 0.70, bits)) * smoothstep(0.55, 1.05, uScale) * (1.0 - smoothstep(260.0, 900.0, dist));
  // touching sand, rocks, hulls, posts (measured along the water, so it stays a thin line at a steep hull)
  float reach = depth * length(D.xz) / max(abs(D.y), 0.02);
  float slosh = smoothstep(0.30, 0.85, crestOld + (patchy - 0.5) * 0.7);                              // a wave has just washed over it
  float edge = (1.0 - smoothstep(0.0, 0.16 + 0.10 * patchy, depth)) * (1.0 - smoothstep(0.012, 0.045 + (0.05 + 0.30 * slosh) * lace, reach)) * mix(0.34, 0.70, slosh) * reliable;
  float sd = shore.x + (patchy - 0.5) * 3.4;
  float near = smoothstep(17.0, 3.0, sd) * smoothstep(-3.0, 0.5, sd);
  float line1 = fract(sd / 6.4 + uTW * 0.105), lines = smoothstep(0.55, 0.97, line1) * (1.0 - smoothstep(0.97, 1.0, line1));   // little breakers rolling in
  lines *= smoothstep(0.30, 0.62, n2(vec2(sd * 0.5, 0.0) + P.xz * 0.11 + 3.0));
  float up = shore.x + (patchy - 0.5) * 1.6 + sin(uTW * 0.66 + P.x * 0.06) * 0.8;                      // the last wave running up the sand
  float beach = near * (lines * 0.62 + 0.10) + smoothstep(3.4, 0.3, up) * smoothstep(-6.0, -1.0, up) * (0.30 + 0.34 * patchy) + smoothstep(0.55, 0.0, abs(up - 0.1)) * 0.42;
  beach *= reliable * 0.5 + 0.5;
  float amount = clamp(max(max(cap, edge), max(beach, fo.r)), 0.0, 1.25);
  float soft = 0.20 + 0.25 * smoothstep(20.0, 160.0, dist);
  float foam = smoothstep(1.0 - amount - soft * 0.5, 1.0 - amount + soft, lace * 0.9 + 0.05) * smoothstep(0.02, 0.16, amount);
  foam = max(foam, smoothstep(0.85, 1.2, amount) * 0.9);
  float fresh = clamp(fo.b * 1.2, 0.0, 1.0);
  // churned water is lumpy
  if (foam + fresh > 0.01 && dist < 90.0) {
    float ll = max(0.0, log2(dist * 0.55));
    vec2 l1 = P.xz / 3.3 + vec2(uTW * 0.02, 0.0), l2 = P.xz / 1.15 + 0.4;
    vec2 lump = (vec2(textureLod(uFoamT, l1 + vec2(0.012, 0.0), ll).b, textureLod(uFoamT, l1 + vec2(0.0, 0.012), ll).b) - textureLod(uFoamT, l1, ll).b) * 2.4
      + (vec2(textureLod(uFoamT, l2 + vec2(0.015, 0.0), ll).b, textureLod(uFoamT, l2 + vec2(0.0, 0.015), ll).b) - textureLod(uFoamT, l2, ll).b) * 1.1;
    sl += lump * (0.6 + 3.0 * fresh) * clamp(foam + fresh, 0.0, 1.0) * (1.0 - smoothstep(20.0, 90.0, dist));
  }

  vec3 N = normalize(vec3(-sl.x, 1.0, -sl.y));
  float NV = dot(N, V);
  if (NV < 0.03) { N = normalize(N + V * (0.03 - NV)); NV = 0.03; }

  // ---- shade
  float sun = foam > 0.2 && dist < 70.0 ? sunSeen(vSh0, vSh1) : sunSeenMid(vSh0, vSh1);
  vec3 E = uAmb + uSunCol * max(uSun.y, 0.0) * mix(0.25, 1.0, sun);        // all light arriving on flat water

  // ---- looking into the water
  vec3 Nv = (viewMatrix * vec4(N, 0.0)).xyz, Uv = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  vec2 bend = (Nv.xy - Uv.xy) * vec2(1.0, 1.4) * min(under, 1.6) * 0.30 / (1.0 + dist * 0.09);
  vec2 u2 = clamp(uv + bend, vec2(0.001), vec2(0.999));
  float z2 = viewZ(texture2D(uDepth, u2).r);
  if (z2 < zW) { u2 = uv; z2 = zS; }
  float under2 = mix(depth, max(0.0, (z2 / zW - 1.0) * dist * abs(D.y)), reliable);
  vec3 bottom = dec(texture2D(uScene, u2).rgb);
  vec3 T = exp(-uAbs * under2 * 2.5);
  if (reliable <= 0.0) T *= 0.0;
  float aer = clamp(fo.g * 0.9 + edge * 0.15, 0.0, 1.0);
  vec3 body = uBody * E * (1.0 - T * 0.85);
  body += vec3(0.018, 0.10, 0.095) * E * (1.0 - exp(-under2 * 0.55)) * exp(-under2 * 0.16);   // sand stirred light: turquoise shallows
  body += vec3(0.040, 0.112, 0.112) * E * aer;                                                  // air bubbles under a wake
  // sunlight shining through the tops of the waves
  float back = pow(max(dot(D, normalize(uSun + N * 0.45)), 0.0), 3.5);
  body += vec3(0.010, 0.105, 0.088) * uSunCol * sun * back * smoothstep(0.35, 0.95, crest + clamp(vWk, 0.0, 0.5)) * 0.55;
  vec3 col = bottom * T * (1.0 - aer * 0.8) + body;

  // ---- mirror image: sky, and boats, islands and palms
  float sg = sqrt(var);
  float F = 0.02 + 0.98 * pow(1.0 - NV, 5.0 * exp(-2.69 * sg)) / (1.0 + 22.7 * pow(sg, 1.5));
  vec3 R = reflect(D, N);
  // a ray that would hit the next wave bounces up again: never below the horizon, without a visible fold
  R.y = 0.5 * (R.y + sqrt(R.y * R.y + 0.012)) + sg * 1.25 * (1.0 - abs(R.y));
  R = normalize(R);
  float lod = clamp(1.6 + log2(1.0 + sg * 60.0), 0.0, 6.5);
  vec3 sky = skyRad(R, lod);
  {
    float t = 5.0 + dist * 0.35;
    vec4 a = uMirVP * vec4(P + R * t, 1.0);
    vec2 m = a.xy / a.w * 0.5 + 0.5;
#ifdef PHONE
    // a small mirror image: blend the four nearest spots, so islands and boats end softly in the water instead of in steps
    ivec2 ms = textureSize(uMirD, 0);
    vec2 mq = clamp(m, -1.0, 2.0) * vec2(ms) - 0.5, mf = fract(mq);
    ivec2 mi = ivec2(floor(mq));
    #define MD(x, y) texelFetch(uMirD, clamp(mi + ivec2(x, y), ivec2(0), ms - 1), 0).r
    vec4 md = vec4(MD(0, 0), MD(1, 0), MD(0, 1), MD(1, 1));
    vec4 mw = vec4((1.0 - mf.x) * (1.0 - mf.y), mf.x * (1.0 - mf.y), (1.0 - mf.x) * mf.y, mf.x * mf.y) * step(md, vec4(0.99999));
    float hit = mw.x + mw.y + mw.z + mw.w;
    if (hit > 0.001) {
      vec4 h = uMirInv * vec4(vec3(m, dot(mw, md) / hit) * 2.0 - 1.0, 1.0);
      t = mix(t, clamp(dot(h.xyz / h.w - P, R), 0.3, 400.0), hit);
      a = uMirVP * vec4(P + R * t, 1.0);
      m = a.xy / a.w * 0.5 + 0.5;
    }
#else
    float dz = textureLod(uMirD, m, 0.0).r;
    if (dz < 0.99999) {
      vec4 h = uMirInv * vec4(vec3(m, dz) * 2.0 - 1.0, 1.0);
      t = clamp(dot(h.xyz / h.w - P, R), 0.3, 400.0);
      a = uMirVP * vec4(P + R * t, 1.0);
      m = a.xy / a.w * 0.5 + 0.5;
    }
#endif
    float ml = clamp(0.4 + log2(1.0 + sg * 22.0), 0.0, 4.0);
    vec2 up = vec2(0.0, sg * 0.05);
    vec4 r1 = textureLod(uMir, m, ml), r2 = textureLod(uMir, m + up, ml), r3 = textureLod(uMir, m - up, ml);
    vec4 r = (r1 * 2.0 + r2 + r3) * 0.25;
    vec2 e = min(m, 1.0 - m);
    float in_ = smoothstep(0.0, 0.03, min(e.x, e.y)) * step(0.0, a.w);
    sky = mix(sky, dec(r.rgb / max(r.a, 1e-3)), clamp(r.a, 0.0, 1.0) * in_);
  }
  col = mix(col, sky, F);

  // ---- the sun's glitter
  vec3 Hh = normalize(V + uSun);
  float NH = max(dot(N, Hh), 0.001), NL = max(dot(N, uSun), 0.0), VH = max(dot(V, Hh), 0.0);
  float a2 = 2.0 * var + 0.00035, c2 = NH * NH, t2 = (1.0 - c2) / c2;
  float Dd = exp(-t2 / a2) / (PI * a2 * c2 * c2) + 0.05 / (PI * a2 * pow(1.0 + t2 / a2, 2.2) * c2 * c2);
  float FH = 0.02 + 0.98 * pow(1.0 - VH, 5.0);
  float ga = sqrt(a2), G = 1.0 / (NV + sqrt(a2 + (1.0 - a2) * NV * NV)) / (NL + sqrt(a2 + (1.0 - a2) * NL * NL)) ;
  col += min(uSunCol * Dd * FH * G * NL, vec3(90.0)) * sun;

  // ---- foam on top
  float wrap = clamp(dot(normalize(N * vec3(1.6, 1.0, 1.6)), uSun) * 0.75 + 0.25, 0.0, 1.0);
  vec3 fa = skyOn(normalize(N * vec3(1.5, 1.0, 1.5)));
  fa = mix(vec3(dot(fa, vec3(0.3, 0.5, 0.2))), fa, 0.6);
  vec3 fc = (fa * 0.92 + uSunCol * sun * wrap * 0.78) / PI * mix(0.74, 0.97, clamp(lace * 0.7 + foam * 0.5, 0.0, 1.0));
  fc *= mix(vec3(1.0), vec3(0.80, 0.95, 0.97), 1.0 - clamp(foam, 0.0, 1.0));
  if (uFire.w > 0.0) { vec3 fl = fireOn(P); fc += fl * 0.26; col += fl * vec3(0.03, 0.05, 0.05) * (1.0 + 3.0 * aer); }
  col = mix(col, fc, clamp(foam, 0.0, 1.0) * 0.94);

  gl_FragColor = vec4(enc(aerial(col, D, dist)), 1.0);
}
`;

const SLICES = 24;
function buildGrid(N, near, R) {
  const P = 4.2, a = (near * N) / (2 * R);
  const map = (s) => Math.sign(s) * R * (a * Math.abs(s) + (1 - a) * Math.pow(Math.abs(s), P));
  const spacing = (s) => R * (a + (1 - a) * P * Math.pow(Math.abs(s), P - 1)) * (2 / N);
  const n1 = N + 1, pos = new Float32Array(n1 * n1 * 3), sp = new Float32Array(n1 * n1);
  let k = 0;
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++, k++) {
    const sx = (i / N) * 2 - 1, sz = (j / N) * 2 - 1;
    pos[k * 3] = map(sx);
    pos[k * 3 + 2] = map(sz);
    sp[k] = Math.max(spacing(sx), spacing(sz));
  }
  // the middle is always drawn; the wide ring around it is cut like a cake, and only the slices in view are drawn
  const inner = [], cake = Array.from({ length: SLICES }, () => []);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const v = j * n1 + i, sx = ((i + 0.5) / N) * 2 - 1, sz = ((j + 0.5) / N) * 2 - 1;
    const into = Math.max(Math.abs(sx), Math.abs(sz)) < 0.36 ? inner : cake[Math.floor(((Math.atan2(map(sz), map(sx)) + Math.PI) / TAU) * SLICES) % SLICES];
    into.push(v, v + n1, v + 1, v + 1, v + n1, v + n1 + 1);
  }
  const at = { position: new THREE.BufferAttribute(pos, 3), aSpacing: new THREE.BufferAttribute(sp, 1) };
  const make = (list) => {
    const g = new THREE.BufferGeometry();
    for (const k in at) g.setAttribute(k, at[k]);
    g.setIndex(new THREE.BufferAttribute(Uint32Array.from(list), 1));
    return g;
  };
  const starts = [0], ring = [];
  for (let k = 0; k < SLICES * 2; k++) { for (const v of cake[k % SLICES]) ring.push(v); starts.push(ring.length); }   // twice round, so any run of slices is one piece
  return { geo: make(inner), ring: make(ring), starts, cell: (2 * R * a) / N };
}

const _p = new THREE.Vector3(), _t = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Vector4(), _pl = new THREE.Plane();

export class Ocean {
  constructor(gpu, q) {
    this.gpu = gpu;
    this.q = q;
    const phone = q.name === 'phone', n = phone ? 192 : 256, modes = phone ? 40 : 72;
    this.sets = [
      { L: LA, m: ripples(LA, modes, 4, 38, 11, 0.0128, 1.25) },
      { L: LB, m: ripples(LB, modes, 4, 46, 29, 0.0172, 1.5) },
    ];
    this.rip = this.sets.map(() => {
      const t = target(n, n, { wrap: THREE.RepeatWrapping, mips: true });
      t.texture.anisotropy = phone ? 2 : 4;
      return t;
    });
    this.ripMat = this.sets.map((s) => pass(`uniform vec4 uM[${s.m.length}];
      void main() {
        vec2 sl = vec2(0.0); float h = 0.0;
        for (int i = 0; i < ${s.m.length}; i++) {
          vec4 M = uM[i];
          float th = 6.2831853 * dot(M.xy, vUv) + M.z, l = length(M.xy);
          float c = cos(th), s = sin(th);
          c += 0.35 * c * s;                                       // sharper crests than plain sine waves
          sl += M.xy / l * c * M.w;
          h += s * M.w / l;
        }
        o = vec4(sl, dot(sl, sl), h * ${(s.L / TAU).toFixed(5)});
      }`, { uM: { value: s.m.map((m) => new THREE.Vector4(m.x, m.z, 0, m.s)) } }));

    // light patterns on the sea floor: bend a fine net of sunbeams at the ripples and see where they bunch up
    const cn = phone ? 160 : 288, cg = new THREE.PlaneGeometry(1, 1, cn, cn);
    this.caus = target(phone ? 256 : 512, phone ? 256 : 512, { wrap: THREE.RepeatWrapping, mips: true });
    this.causMat = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
      uniforms: { t: { value: this.rip[1].texture }, u2: { value: this.rip[0].texture } },
      vertexShader: `precision highp float; in vec3 position; uniform sampler2D t, u2; out vec2 a; out vec2 b;
        void main() {
          vec2 uv = position.xy * 1.24 + 0.5;
          vec2 s = textureLod(t, uv, 1.0).xy;
          a = uv; b = uv - s * 0.115;
          gl_Position = vec4(b * 2.0 - 1.0, 0.0, 1.0);
        }`,
      fragmentShader: `precision highp float; in vec2 a, b; out vec4 o;
        void main() {
          float A = abs(dFdx(a.x) * dFdy(a.y) - dFdx(a.y) * dFdy(a.x)), B = abs(dFdx(b.x) * dFdy(b.y) - dFdx(b.y) * dFdy(b.x));
          o = vec4(vec3(min(A / max(B, 1e-9), 9.0)), 1.0);
        }`,
    });
    this.causMesh = new THREE.Mesh(cg, this.causMat);
    this.causMesh.frustumCulled = false;
    this.causScene = new THREE.Scene();
    this.causScene.add(this.causMesh);
    this.cam0 = new THREE.Camera();
    H.uCaustic.value = this.caus.texture;

    this.foamT = bakeSurface(gpu, phone ? 512 : 1024, /* glsl */ `
      float net(vec2 uv, vec2 per, float s, float w) { vec3 c = cells(uv, per, 0.95, s); return 1.0 - smoothstep(0.0, w, c.y - c.x); }
      void surf(vec2 uv, out vec3 col, out float h, out float rough, out float ao) {
        vec2 w = uv + vec2(fbm(uv, vec2(5.0), 4, 0.5, 3.0), fbm(uv, vec2(5.0), 4, 0.5, 13.0)) * 0.055;
        float a = net(w, vec2(9.0), 1.0, 0.42), b = net(w + 0.21, vec2(21.0), 2.0, 0.40), c = net(w + 0.47, vec2(48.0), 5.0, 0.42);
        float n = 0.5 + 0.5 * fbm(uv, vec2(6.0), 5, 0.55, 31.0);
        float l = max(a * 0.95, max(b * 0.80, c * 0.60)) * mix(0.62, 1.12, n) + (n - 0.5) * 0.55;
        vec3 f = cells(uv + 0.1, vec2(90.0), 1.0, 9.0);
        float bub = 1.0 - smoothstep(0.0, 0.62, f.x);
        col = vec3(clamp(l * 0.86 + bub * 0.10, 0.0, 1.0), clamp(n * 0.6 + bub * 0.4, 0.0, 1.0), n);
        h = 0.5; rough = 0.5; ao = 1.0;
      }`, { aniso: 4 });
    this.foamT.col.colorSpace = THREE.NoColorSpace;

    this.shore = target(2048, 2048, { type: THREE.HalfFloatType });
    this.shoreMat = pass(`uniform vec4 uR; ${SHORE_GLSL}
      float floorAt(float s) {
        if (s <= 4.4) return -0.3 * s;
        float y = -1.32 - (s - 4.4) * 0.078, k = smoothstep(34.0, 68.0, s);
        return y - k * 13.0 - max(0.0, s - 68.0) * 0.2;
      }
      void main() { float s = shoreAt(uR.xy + vUv / uR.z).x; o = vec4(s, max(-60.0, floorAt(s)), 0.0, 1.0); }`, {
      uR: { value: new THREE.Vector4() }, uIsC: { value: 0 },
      ...Object.fromEntries(['uIsl', 'uIsN', 'uIsP'].map((k) => [k, { value: Array.from({ length: ISLES }, () => new THREE.Vector4()) }])),
    });

    this.wakes = new Wakes(gpu, q);
    const { geo, ring, starts, cell } = buildGrid(phone ? 240 : 400, phone ? 0.6 : 0.42, 5200);
    this.cell = cell;
    this.starts = starts;
    this.uniforms = {
      ...H, ...this.wakes.uniforms,
      uScale: { value: 1 },
      uWaveA: { value: WAVES.map((w) => new THREE.Vector4(w.dx, w.dz, w.k, w.A)) },
      uWaveB: { value: WAVES.map((w) => new THREE.Vector2(w.w, w.phi)) },
      uRipA: { value: this.rip[0].texture }, uRipB: { value: this.rip[1].texture }, uFoamT: { value: this.foamT.col },
      uScene: { value: null }, uDepth: { value: null }, uMir: { value: null }, uMirD: { value: null },
      uMirVP: { value: new THREE.Matrix4() }, uMirInv: { value: new THREE.Matrix4() }, uRes: { value: new THREE.Vector2(1, 1) },
      uShoreT: { value: this.shore.texture }, uShoreR: { value: new THREE.Vector4(0, 0, 1, 0) },
      uAbs: { value: new THREE.Vector3(0.34, 0.052, 0.034) },           // water swallows red first
      uBody: { value: new THREE.Vector3(0.0016, 0.0178, 0.0262) },
      uGust: { value: 1 },
    };
    this.material = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG, defines: phone ? { PHONE: 1 } : {}, ...DRY_STENCIL });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    this.mesh.layers.set(LAYER.AFTER);
    this.ring = new THREE.Mesh(ring, this.material);
    this.ring.frustumCulled = false;
    this.ring.renderOrder = -1;
    this.ring.layers.set(LAYER.AFTER);
    this.mesh.add(this.ring);

    this.mcam = new THREE.PerspectiveCamera();
    this.mcam.layers.set(LAYER.MIRROR);
    this.mcam.matrixAutoUpdate = false;
  }

  setMap(world) {
    const U = this.shoreMat.uniforms, L = world.islands.slice(0, ISLES);
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    L.forEach((i, k) => {
      U.uIsl.value[k].set(i.x, i.z, i.r, i.h);
      U.uIsN.value[k].set(i.n1, i.n2, i.n3, 0);
      U.uIsP.value[k].set(i.p1, i.p2, i.p3, 0);
      x0 = Math.min(x0, i.x - i.maxR); x1 = Math.max(x1, i.x + i.maxR); z0 = Math.min(z0, i.z - i.maxR); z1 = Math.max(z1, i.z + i.maxR);
    });
    U.uIsC.value = L.length;
    const size = Math.max(x1 - x0, z1 - z0) + 300;
    U.uR.value.set((x0 + x1) / 2 - size / 2, (z0 + z1) / 2 - size / 2, 1 / size, 0);
    this.uniforms.uShoreR.value.copy(U.uR.value);
    this.gpu.draw(this.shoreMat, this.shore);
    this.gpu.r.setRenderTarget(null);
    this.wakes.reset();
  }

  resize(w, h) {
    const k = this.q.mirror, mw = Math.max(8, Math.round(w * k)), mh = Math.max(8, Math.round(h * k));
    if (this.mir) { this.mir.depthTexture.dispose(); this.mir.dispose(); }
    this.mir = target(mw, mh, { depthBuffer: true, mips: true });
    this.mir.depthTexture = new THREE.DepthTexture(mw, mh, THREE.UnsignedIntType);
    this.uniforms.uMir.value = this.mir.texture;
    this.uniforms.uMirD.value = this.mir.depthTexture;
    this.uniforms.uRes.value.set(w, h);
  }

  free() {
    if (this.mir) { this.mir.depthTexture.dispose(); this.mir.dispose(); this.mir = null; }
  }

  /** Ripples, light patterns and wakes for this frame. */
  simulate(dt, tw, clock, boats, camera) {
    const g = this.gpu;
    this.sets.forEach((s, i) => {
      const U = this.ripMat[i].uniforms.uM.value;
      s.m.forEach((m, j) => { U[j].z = (m.phi - m.w * tw) % TAU; });
      g.draw(this.ripMat[i], this.rip[i]);
    });
    g.r.setClearColor(0x000000, 0);
    g.drawScene(this.causScene, this.cam0, this.caus, true);
    this.wakes.update(dt, tw, clock, boats, camera);
    this.uniforms.uScale.value = waveState.scale;
    camera.getWorldDirection(_d);
    const c = this.cell, l = Math.hypot(_d.x, _d.z) || 1;
    this.mesh.position.set(Math.round((camera.position.x + (_d.x / l) * 34) / c) * c, 0, Math.round((camera.position.z + (_d.z / l) * 34) / c) * c);
    this.mesh.updateMatrixWorld();
    this.aim(camera);
  }

  /** Which slices of the ring can the camera see? */
  aim(camera) {
    const v = Math.tan((camera.fov * Math.PI) / 360) / camera.zoom, h = v * camera.aspect;
    camera.getWorldDirection(_d);
    const yaw = Math.atan2(_d.z, _d.x);
    let lo = 0, hi = 0, all = Math.hypot(_d.x, _d.z) < 0.35;
    for (let i = 0; i < 9 && !all; i++) {
      _t.set(((i % 3) - 1) * h, (Math.floor(i / 3) - 1) * v, -1).normalize().applyQuaternion(camera.quaternion);
      if (Math.hypot(_t.x, _t.z) < 0.3) all = true; // looking steeply down
      let a = Math.atan2(_t.z, _t.x) - yaw;
      a -= Math.round(a / TAU) * TAU;
      lo = Math.min(lo, a); hi = Math.max(hi, a);
    }
    const w = TAU / SLICES, from = Math.floor((yaw + Math.PI + lo - 0.45) / w), n = Math.ceil((yaw + Math.PI + hi + 0.45) / w) - from;
    if (all || n >= SLICES) { this.ring.geometry.setDrawRange(0, this.starts[SLICES]); return; }
    const s = ((from % SLICES) + SLICES) % SLICES;
    this.ring.geometry.setDrawRange(this.starts[s], this.starts[s + n] - this.starts[s]);
  }

  /** Draw everything above the water as seen from below the surface: what the sea will mirror. */
  mirror(scene, camera, level = 0) {
    const r = this.gpu.r, v = this.mcam;
    // the camera, mirrored at the water level
    _p.copy(camera.position);
    camera.getWorldDirection(_d);
    _t.copy(_p).add(_d);
    v.position.set(_p.x, 2 * level - _p.y, _p.z);
    v.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    v.up.y *= -1;
    v.up.negate();
    v.lookAt(_t.x, 2 * level - _t.y, _t.z);
    v.updateMatrix();
    v.matrixWorld.copy(v.matrix);
    v.matrixWorldInverse.copy(v.matrixWorld).invert();
    v.projectionMatrix.copy(camera.projectionMatrix);
    // cut away everything under water
    _pl.setComponents(0, 1, 0, -(level - 0.35)).applyMatrix4(v.matrixWorldInverse);
    _q.set(_pl.normal.x, _pl.normal.y, _pl.normal.z, _pl.constant);
    const e = v.projectionMatrix.elements;
    const x = (Math.sign(_q.x) + e[8]) / e[0], y = (Math.sign(_q.y) + e[9]) / e[5], w = (1 + e[10]) / e[14];
    const k = 2 / (_q.x * x + _q.y * y - _q.z + _q.w * w);
    e[2] = _q.x * k; e[6] = _q.y * k; e[10] = _q.z * k + 1; e[14] = _q.w * k;
    v.projectionMatrixInverse.copy(v.projectionMatrix).invert();
    this.uniforms.uMirVP.value.multiplyMatrices(v.projectionMatrix, v.matrixWorldInverse);
    this.uniforms.uMirInv.value.copy(this.uniforms.uMirVP.value).invert();
    H.uMirror.value = 1;
    r.setRenderTarget(this.mir);
    r.setClearColor(0x000000, 0);
    r.clear(true, true, false);
    r.render(scene, v);
    H.uMirror.value = 0;
  }

  dispose() {
    this.free();
    for (const t of [...this.rip, this.caus, this.shore]) t.dispose();
    for (const m of [...this.ripMat, this.causMat, this.shoreMat, this.material]) m.dispose();
    this.foamT.dispose();
    this.causMesh.geometry.dispose();
    this.mesh.geometry.dispose();
    this.ring.geometry.dispose();
    this.wakes.dispose();
  }
}
