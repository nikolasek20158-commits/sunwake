// The ocean: one wave formula used by BOTH the physics (CPU) and the graphics (GPU shader),
// so boats float exactly on the waves you see.
import * as THREE from 'three';
import { SKY_PARS } from './sky.js';

const G = 9.81;
export const WAVE_PERIOD = 600; // every wave repeats exactly every 10 minutes -> all players share the same sea
const C0 = 0.4657596; // average of exp(sin(x) - 1), keeps the mean water level at 0

// [direction (deg), wavelength (m), height (m), phase]
const RAW = [
  [36, 46, 0.42, 0.0],
  [74, 29, 0.27, 1.7],
  [-20, 18, 0.16, 4.1],
  [121, 11.5, 0.085, 2.3],
  [-55, 7, 0.045, 5.2],
];

function periodicOmega(k) {
  const w0 = Math.sqrt(G * k);
  const n = Math.max(1, Math.round((w0 * WAVE_PERIOD) / (2 * Math.PI)));
  return (2 * Math.PI * n) / WAVE_PERIOD;
}

export const WAVES = RAW.map(([deg, L, A, phi]) => {
  const k = (2 * Math.PI) / L;
  const a = (deg * Math.PI) / 180;
  return { dx: Math.cos(a), dz: Math.sin(a), k, A, w: periodicOmega(k), phi, L };
});
const NW = WAVES.length;
export const MAX_HULLS = 16; // hulls (a catamaran has two) that make foam in the water (GRAPHICS: AUTO and HIGH)
// Open boats (a skiff, the classic's cockpits) mark the screen over their insides with 1 in the stencil buffer
// before the sea is drawn (see dryMask in fleet.js). The sea and the wake skip those pixels, so no water shows inside.
export const DRY_STENCIL = {
  stencilWrite: true, stencilWriteMask: 0, stencilRef: 1, stencilFunc: THREE.NotEqualStencilFunc,
  stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp, stencilZPass: THREE.KeepStencilOp,
};

export const waveState = { scale: 1 };

/** Water height + vertical speed + slope at (x,z). `out` is reused to avoid garbage. */
export function sampleWater(x, z, t, out) {
  let h = 0, dhdt = 0, gx = 0, gz = 0;
  const s = waveState.scale;
  for (let i = 0; i < NW; i++) {
    const W = WAVES[i];
    const th = W.k * (W.dx * x + W.dz * z) - W.w * t + W.phi;
    const e = Math.exp(Math.sin(th) - 1);
    const A = W.A * s;
    h += A * (e - C0);
    const de = A * e * Math.cos(th);
    dhdt -= de * W.w;
    gx += de * W.k * W.dx;
    gz += de * W.k * W.dz;
  }
  out.h = h; out.dhdt = dhdt; out.gx = gx; out.gz = gz;
  return out;
}

export function waterHeight(x, z, t) {
  let h = 0;
  const s = waveState.scale;
  for (let i = 0; i < NW; i++) {
    const W = WAVES[i];
    h += W.A * s * (Math.exp(Math.sin(W.k * (W.dx * x + W.dz * z) - W.w * t + W.phi) - 1) - C0);
  }
  return h;
}

// tiny ripples that only exist in the shader (for sparkle), also periodic
const RIPPLES = [
  [0.94, 0.34, 2.6, 0.028, 0.0],
  [-0.5, 0.87, 3.7, 0.02, 1.3],
  [0.2, -0.98, 5.3, 0.014, 2.9],
  [-0.85, -0.53, 7.9, 0.009, 4.4],
].map(([dx, dz, k, a, p]) => `g += vec2(${dx.toFixed(3)}, ${dz.toFixed(3)}) * (${(a * k).toFixed(5)} * cos(${k.toFixed(3)} * dot(vec2(${dx.toFixed(3)}, ${dz.toFixed(3)}), P.xz) - ${periodicOmega(k).toFixed(6)} * uTime + ${p.toFixed(2)}));`).join('\n    ');

// Distance to the nearest island shore is baked once per map into a small texture,
// so the water shader reads it once per pixel instead of checking every island.
const SHORE_RES = 1024;
const SHORE_LO = -8, SHORE_HI = 56; // metres that the texture can hold

function bakeShore(list) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const i of list) {
    x0 = Math.min(x0, i.x - i.r); x1 = Math.max(x1, i.x + i.r);
    z0 = Math.min(z0, i.z - i.r); z1 = Math.max(z1, i.z + i.r);
  }
  if (!list.length) { x0 = z0 = -1; x1 = z1 = 1; }
  const pad = SHORE_HI + 16;
  const size = Math.max(x1 - x0, z1 - z0) + pad * 2;
  const minX = (x0 + x1) / 2 - size / 2, minZ = (z0 + z1) / 2 - size / 2;
  const N = SHORE_RES, cell = size / N;
  const dist = new Float32Array(N * N).fill(SHORE_HI);
  for (const isl of list) {
    const reach = isl.r + SHORE_HI;
    const i0 = Math.max(0, Math.floor((isl.x - reach - minX) / cell)), i1 = Math.min(N - 1, Math.ceil((isl.x + reach - minX) / cell));
    const j0 = Math.max(0, Math.floor((isl.z - reach - minZ) / cell)), j1 = Math.min(N - 1, Math.ceil((isl.z + reach - minZ) / cell));
    for (let j = j0; j <= j1; j++) {
      const dz = minZ + (j + 0.5) * cell - isl.z;
      for (let i = i0; i <= i1; i++) {
        const dx = minX + (i + 0.5) * cell - isl.x;
        const d = Math.sqrt(dx * dx + dz * dz) - isl.r;
        const k = j * N + i;
        if (d < dist[k]) dist[k] = d;
      }
    }
  }
  const data = new Uint8Array(N * N);
  const span = SHORE_HI - SHORE_LO;
  for (let k = 0; k < N * N; k++) {
    const v = (dist[k] - SHORE_LO) / span;
    data[k] = Math.round((v < 0 ? 0 : v > 1 ? 1 : v) * 255);
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return { tex, rect: new THREE.Vector4(minX, minZ, 1 / size, 0) };
}

const VERT = /* glsl */ `
uniform float uTime;
uniform float uScale;
uniform vec4 uWaveA[${NW}];
uniform vec2 uWaveB[${NW}];
uniform vec3 uCenter;
attribute float aSpacing;
varying vec3 vWorld;
varying float vH;
varying float vDist;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float dist = length(wp.xz - uCenter.xz);
  float h = 0.0;
  for (int i = 0; i < ${NW}; i++) {
    vec4 A = uWaveA[i];
    float lambda = 6.2831853 / A.z;
    float lod = 1.0 - smoothstep(lambda * 0.16, lambda * 0.3, aSpacing);
    float th = A.z * dot(A.xy, wp.xz) - uWaveB[i].x * uTime + uWaveB[i].y;
    h += A.w * uScale * lod * (exp(sin(th) - 1.0) - ${C0});
  }
  h *= 1.0 - smoothstep(380.0, 950.0, dist);
  wp.y += h;
  vH = h;
  vWorld = wp.xyz;
  vDist = length(wp.xyz - cameraPosition);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform float uScale;
uniform vec4 uWaveA[${NW}];
uniform vec2 uWaveB[${NW}];
uniform vec3 uDeep;
uniform vec3 uMid;
uniform vec3 uShallow;
uniform vec3 uFoam;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform sampler2D uShore;
uniform vec4 uShoreRect;
uniform vec4 uHull[${MAX_HULLS}];
uniform vec4 uHullS[${MAX_HULLS}];
uniform vec4 uHullG[${MAX_HULLS}];
uniform int uHullN;
varying vec3 vWorld;
varying float vH;
varying float vDist;
${SKY_PARS}

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}

void main() {
  vec3 P = vWorld;
  // analytic slope of the big waves
  float gx = 0.0, gz = 0.0, crest = 0.0;
  for (int i = 0; i < ${NW}; i++) {
    vec4 A = uWaveA[i];
    float th = A.z * dot(A.xy, P.xz) - uWaveB[i].x * uTime + uWaveB[i].y;
    float e = exp(sin(th) - 1.0);
    float d = e * cos(th) * A.w * uScale * A.z;
    gx += d * A.x; gz += d * A.y;
    crest += A.w * uScale * e;
  }
  // small ripples (normal only), faded with distance to avoid shimmering; skipped where they can't be seen
  vec2 g = vec2(0.0);
  float near = 1.0 - smoothstep(30.0, 260.0, vDist);
  if (near > 0.0) {
    ${RIPPLES}
  }
  gx += g.x * near; gz += g.y * near;
  float nfade = 1.0 - smoothstep(500.0, 2200.0, vDist) * 0.85;
  vec3 N = normalize(vec3(-gx * nfade, 1.0, -gz * nfade));
  vec3 V = normalize(cameraPosition - P);

  // distance to the nearest island shore (baked texture) -> shallow turquoise water + shore foam
  float shore = texture2D(uShore, (P.xz - uShoreRect.xy) * uShoreRect.z).r * ${(SHORE_HI - SHORE_LO).toFixed(1)} + ${SHORE_LO.toFixed(1)};
  float shallow = 1.0 - smoothstep(0.0, 38.0, shore);

  // water body colour
  float c = clamp(crest / max(uScale, 0.05) * 1.25 - 0.15, 0.0, 1.0);
  float streak = noise(P.xz * vec2(0.018, 0.05) + vec2(uTime * 0.01, 0.0));
  vec3 body = mix(uDeep, uMid, 0.42 + 0.45 * c + 0.18 * streak);
  body = mix(body, uShallow, shallow * 0.85);
  float sunUp = max(dot(N, uSunDir), 0.0);
  body *= 0.82 + 0.3 * sunUp;

  // reflection of the sky
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  fres = clamp(fres * 1.15, 0.0, 0.92);
  vec3 col = mix(body, skyGradient(normalize(R)), fres);

  // sun glitter
  float rs = max(dot(R, uSunDir), 0.0);
  col += uSunColor * (pow(rs, 700.0) * 14.0 + pow(rs, 80.0) * 0.55) * (0.6 + 0.4 * near);

  // foam: wave crests + island shore line
  float fn = 0.5;
  if (near > 0.0 || shore < 6.0) fn = noise(P.xz * 0.9 + vec2(uTime * 0.35, uTime * 0.2)) * 0.6 + noise(P.xz * 2.7 - uTime * 0.4) * 0.4;
  float crestFoam = smoothstep(0.78, 1.0, c + fn * 0.22) * near;
  float sh = shore + (fn - 0.5) * 3.0 + sin(uTime * 1.3 + P.x * 0.05) * 0.6;
  float shoreFoam = (1.0 - smoothstep(0.0, 3.0, sh)) * step(-4.0, shore);
  col = mix(col, uFoam, clamp(crestFoam * 0.55 + shoreFoam * 0.85, 0.0, 1.0));

  // boats (GRAPHICS: AUTO and HIGH): white water where the hulls cut the surface, a soft shade under them,
  // and the glow under hover boats
  if (uHullN > 0 && near > 0.0) {
    float hf = 0.0, hs = 0.0;
    vec3 hg = vec3(0.0);
    for (int i = 0; i < ${MAX_HULLS}; i++) {
      if (i >= uHullN) break;
      vec4 H = uHull[i];
      vec4 S = uHullS[i];
      vec2 d = P.xz - H.xy;
      float reach = S.x + 4.0;
      if (dot(d, d) > reach * reach) continue;
      // hull outline: square stern, full beam to just ahead of the middle, then narrowing to a pointed bow
      float s = dot(d, H.zw);                              // metres toward the bow
      float t = abs(d.x * H.w - d.y * H.z);                // metres to the side
      float sc = clamp(s, -S.x, S.x);
      float u = max(sc / S.x - 0.1, 0.0) / 0.9;
      float w = S.y * sqrt(max(1.0 - u * u, 0.0));
      float dist = s == sc ? t - w : length(vec2(s - sc, max(t - w, 0.0))); // metres outside (negative inside)
      float a = sc / S.x;                                  // -1 at the stern, +1 at the bow
      float spd = S.z;
      float wid = 0.22 + 0.7 * spd + 0.9 * spd * smoothstep(0.2, 1.0, a);
      float ring = (1.0 - smoothstep(0.0, wid, dist)) * smoothstep(-0.3, 0.0, dist);
      hf = max(hf, ring * S.w * (0.45 + 0.55 * fn));
      hs = max(hs, (1.0 - smoothstep(-0.4, 1.3, dist)) * S.w);
      hg += uHullG[i].rgb * uHullG[i].a * (1.0 - smoothstep(-1.2, 3.0, dist));
    }
    col *= 1.0 - 0.3 * hs;
    col += hg * (0.85 + 0.15 * sin(uTime * 5.0));
    col = mix(col, uFoam, clamp(hf, 0.0, 0.9));
  }

  // haze into the horizon
  float f = smoothstep(uFogNear, uFogFar, vDist);
  if (f > 0.0) {
    vec3 hz = skyGradient(normalize(vec3(-V.x, 0.0, -V.z) + vec3(0.0, 0.015, 0.0)));
    col = mix(col, mix(uFogColor, hz, 0.6), f);
  }

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function buildGrid() {
  // A single grid whose cells grow with distance: ~0.8 m near the camera, ~100 m at the horizon.
  const N = 254, R = 4200, P = 4;
  const a = (0.8 * N) / (2 * R);
  const map = (s) => Math.sign(s) * R * (a * Math.abs(s) + (1 - a) * Math.pow(Math.abs(s), P));
  const spacing = (s) => R * (a + (1 - a) * P * Math.pow(Math.abs(s), P - 1)) * (2 / N);
  const pos = new Float32Array((N + 1) * (N + 1) * 3);
  const sp = new Float32Array((N + 1) * (N + 1));
  let k = 0;
  for (let j = 0; j <= N; j++) {
    const sz = (j / N) * 2 - 1;
    for (let i = 0; i <= N; i++) {
      const sx = (i / N) * 2 - 1;
      pos[k * 3] = map(sx);
      pos[k * 3 + 1] = 0;
      pos[k * 3 + 2] = map(sz);
      sp[k] = Math.max(spacing(sx), spacing(sz));
      k++;
    }
  }
  const idx = new Uint16Array(N * N * 6);
  let q = 0;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const v = j * (N + 1) + i;
      idx[q++] = v; idx[q++] = v + N + 1; idx[q++] = v + 1;
      idx[q++] = v + 1; idx[q++] = v + N + 1; idx[q++] = v + N + 2;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSpacing', new THREE.BufferAttribute(sp, 1));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), R * 1.5);
  return { geo, cell: (2 * R * a) / N };
}

const _dir = new THREE.Vector3();
const _fwd = new THREE.Vector3();

export class Water {
  constructor(skyUniforms, preset) {
    const { geo, cell } = buildGrid();
    this.cell = cell;
    const shore = bakeShore([]);
    this.uniforms = {
      ...skyUniforms,
      uTime: { value: 0 },
      uScale: { value: 1 },
      uWaveA: { value: WAVES.map((w) => new THREE.Vector4(w.dx, w.dz, w.k, w.A)) },
      uWaveB: { value: WAVES.map((w) => new THREE.Vector2(w.w, w.phi)) },
      uCenter: { value: new THREE.Vector3() },
      uDeep: { value: new THREE.Color('#0b5f95') },
      uMid: { value: new THREE.Color('#1fb3cf') },
      uShallow: { value: new THREE.Color('#72ecd9') },
      uFoam: { value: new THREE.Color('#f4fbff') },
      uSunColor: { value: new THREE.Color('#fff0d0') },
      uFogColor: { value: new THREE.Color(preset.fog) },
      uFogNear: { value: preset.fogNear },
      uFogFar: { value: preset.fogFar },
      uShore: { value: shore.tex },
      uShoreRect: { value: shore.rect },
      uHull: { value: Array.from({ length: MAX_HULLS }, () => new THREE.Vector4()) },
      uHullS: { value: Array.from({ length: MAX_HULLS }, () => new THREE.Vector4(1, 1, 0, 0)) },
      uHullG: { value: Array.from({ length: MAX_HULLS }, () => new THREE.Vector4()) },
      uHullN: { value: 0 },
    };
    // keep sky uniforms shared (same objects) but give water its own time
    this.material = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG, fog: false, ...DRY_STENCIL });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
  }

  setIslands(list) {
    const shore = bakeShore(list);
    this.uniforms.uShore.value.dispose();
    this.uniforms.uShore.value = shore.tex;
    this.uniforms.uShoreRect.value.copy(shore.rect);
  }

  /** Boats nearest the camera first (or null): where their hulls meet the water. */
  setHulls(list, t) {
    const U = this.uniforms;
    let n = 0;
    for (let k = 0; list && k < list.length && n < MAX_HULLS; k++) {
      const b = list[k], M = b.model, B = b.body, def = b.def;
      _fwd.set(0, 0, -1).applyQuaternion(M.quaternion);
      const l = Math.hypot(_fwd.x, _fwd.z) || 1;
      const fx = _fwd.x / l, fz = _fwd.z / l; // forward; right is (-fz, fx)
      const sp = Math.hypot(B.vel.x, B.vel.z);
      const depth = waterHeight(M.position.x, M.position.z, t) - (M.position.y + (def.hullY ?? -0.32 * def.height));
      const sub = Math.min(1, Math.max(0, (depth + 0.15) / 0.45)); // 0 while flying off a ramp
      const g = M.userData.waterGlow;
      const prints = M.userData.footprint || [[0, 0, def.length * 0.5, def.width * 0.5]];
      for (let j = 0; j < prints.length && n < MAX_HULLS; j++, n++) {
        const [ox, oz, hl, hw] = prints[j];
        U.uHull.value[n].set(M.position.x - fz * ox - fx * oz, M.position.z + fx * ox - fz * oz, fx, fz);
        U.uHullS.value[n].set(hl, hw, Math.min(1, sp / 22), sub);
        if (g && j === 0) U.uHullG.value[n].set(g.r, g.g, g.b, 0.5 * sub);
        else U.uHullG.value[n].set(0, 0, 0, 0);
      }
    }
    U.uHullN.value = n;
  }

  update(camera, t) {
    const f = _dir;
    camera.getWorldDirection(f);
    f.y = 0;
    if (f.lengthSq() < 1e-6) f.set(0, 0, -1);
    f.normalize();
    const cx = camera.position.x + f.x * 30;
    const cz = camera.position.z + f.z * 30;
    const c = this.cell;
    this.mesh.position.set(Math.round(cx / c) * c, 0, Math.round(cz / c) * c);
    this.uniforms.uCenter.value.set(camera.position.x, 0, camera.position.z);
    this.uniforms.uTime.value = t;
    this.uniforms.uScale.value = waveState.scale;
  }
}
