// HYPER REALISTIC boats: how paint, chrome, glass, wood and seats look in real light.
// For every type of boat it works out once how open each spot is to the sky (a small 3D picture), so corners, cockpits
// and the space under wings get real soft shadows. The boat you look at also gets its own very sharp sun shadow.
import * as THREE from 'three';
import { H, COMMON, SHADOW, softShadow, hyperize } from './glsl.js';
import { pass } from './gpu.js';
import { LAYER } from './shadow.js';
import { RIPPLE_TILE } from './ocean.js';

const DIRS = 64, GRID = 8;
const _m = new THREE.Matrix4(), _b = new THREE.Box3(), _v = new THREE.Vector3(), _c = new THREE.Vector3(), _s = new THREE.Vector3();

// evenly spread directions
const FAN = Array.from({ length: DIRS }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / DIRS, r = Math.sqrt(1 - y * y), a = i * 2.399963;
  return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
});

/* ------------------------------------------------------------------ shader code */

const VPARS = /* glsl */ `
uniform mat4 uBInv;
varying vec3 vBP, vBN;
`;
const VEND = /* glsl */ `
{
  vec4 bw = modelMatrix * vec4(transformed, 1.0);
  vBP = (uBInv * bw).xyz;
  vBN = mat3(uBInv) * (mat3(modelMatrix) * objectNormal);
}
`;

// shared by the boat materials and the glass
const BOAT = /* glsl */ `
uniform sampler2D uShB;
uniform sampler3D uVol;
uniform mat4 uShM0, uShM1, uShBM, uBInv;
uniform vec4 uShBS;
uniform vec3 uVolA, uVolB;
uniform float uVox, uWet, uCl, uDraft;
varying vec3 vBP, vBN;
// how open a spot is: xyz leans towards the open side, w is the share of all directions that are free
vec4 volAt(vec3 p) { vec4 v = texture(uVol, ((p - uVolA) * uVolB).zxy); return vec4((v.xyz - 0.5) * 0.5, v.w); }
float openTo(vec4 v, vec3 n) { return clamp(v.w + 2.0 * dot(v.xyz, n), 0.0, 1.0); }
float seenAt(vec4 v, vec3 r) { return smoothstep(0.08, 0.8, v.w + 3.0 * dot(v.xyz, r)); }
${softShadow('softBoat', 'uShB', 0.3, 8, 16, '0.007 * uCl')}
float boatSun(vec3 p, vec3 n) {
  float nl = dot(n, uSun);
  if (nl <= 0.0) return 0.0;
  vec3 q = p + n * mix(0.12, 0.05, nl) + uSun * (uCl > 0.5 ? 0.55 : 0.05);
  vec3 c0 = (uShM0 * vec4(q, 1.0)).xyz, c1 = (uShM1 * vec4(p + n * 0.35, 1.0)).xyz;
  if (uMirror > 0.5) return sunSeenFast(c0, c1);
  float s = sunSeenMid(c0, c1);
  if (uCl > 0.5 && s > 0.0) {
    vec3 cb = (uShBM * vec4(p + n * mix(0.03, 0.012, nl) * uCl, 1.0)).xyz;
    s *= softBoat(cb, uShBS.xyz);
  }
  return s;
}
`;

const PARS = /* glsl */ `
${BOAT}
uniform sampler2D uCaustic, uN;
#define ln(p) texture2D(uN, (p) * 0.015625).x
#define ln4(p) texture2D(uN, (p) * 0.015625)
vec3 gWN = vec3(0.0, 1.0, 0.0);
float gWetK = 0.0, gRef = 1.0;
vec2 gQ;   // flat coordinates on the side of the boat we look at, in metres
`;

// the wet edge wanders along the hull, spray runs down the sides, and nothing is perfectly clean
const COLOR = /* glsl */ `
{
  vec3 an = abs(vBN);
  gQ = an.y > max(an.x, an.z) ? vBP.xz : an.x > an.z ? vBP.zy : vBP.xy;
  float line = uDraft + (ln(vec2(vBP.z * 1.3 + 7.0, vBP.x * 0.7)) - 0.5) * 0.12 + 0.05 * uWet;
  gWetK = 1.0 - smoothstep(line, line + 0.1, vBP.y);
  float run = ln(vec2((vBP.z + vBP.x) * 5.0, vBP.y * 0.5 - uHT * 0.35)) * 0.6 + ln(vec2((vBP.z + vBP.x) * 13.0, vBP.y * 1.2 - uHT * 0.8)) * 0.4;
  gWetK = max(gWetK, uWet * smoothstep(0.42, 0.62, run) * (1.0 - smoothstep(0.1, 1.1, vBP.y)) * step(an.y, 0.75));
  float dust = ln(gQ * 1.9 + 3.0) * 0.55 + ln(gQ * 7.0) * 0.45;
  diffuseColor.rgb *= (1.0 + DUST * (dust - 0.5)) * mix(1.0, WETDARK, gWetK);
}
`;
const ROUGH = /* glsl */ `
roughnessFactor = mix(clamp(roughnessFactor * (0.8 + 0.4 * ln(gQ * 5.0 + 9.0)), 0.03, 1.0), min(roughnessFactor, 0.13), gWetK);
`;
const NORMAL = /* glsl */ `
{
  vec3 gn = normalize(vBN) * faceDirection;
  gWN = normalize(vHN) * faceDirection;
  #ifdef USE_CLEARCOAT
    // real glossy paint is never a perfect mirror: it is very slightly wavy
    if (uMirror < 0.5) {
      vec4 pa = ln4(gQ * 1.7), pb = ln4(gQ * 46.0);
      vec2 w = (pa.xy - 0.5) * 0.016 + (pb.zw - 0.5) * 0.007;
      vec3 ta = normalize(cross(nonPerturbedNormal, vec3(0.31, 0.95, 0.07))), tb = cross(nonPerturbedNormal, ta);
      nonPerturbedNormal = normalize(nonPerturbedNormal + ta * w.x + tb * w.y);
    }
  #endif
  vec4 vol = volAt(vBP + gn * uVox * 1.15);
  vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz), ln0 = mat3(uBInv) * wn;
  float open = openTo(vol, ln0);
  vec3 alb = diffuseColor.rgb;
  // light bouncing between nearby surfaces keeps corners from going black, and tints them
  float al = dot(alb, vec3(0.3333)) * 0.75;
  hAO = open / (1.0 - al * (1.0 - open));
  vec3 rd = reflect(normalize(vHW - cameraPosition), wn);
  gRef = seenAt(vol, mat3(uBInv) * rd);
}
`;
const LIGHT = /* glsl */ `
{
  // sunlight thrown back up by the waves dances over the sides
  vec3 wd = normalize(vec3(uSun.x, -0.3 * length(uSun.xz), uSun.z));
  float k = max(dot(gWN, wd), 0.0) * (1.0 - smoothstep(0.0, 2.4, vHW.y));
  if (k > 0.0 && uMirror < 0.5) {
    vec2 q = (vHW.xz - wd.xz / wd.y * vHW.y) / ${RIPPLE_TILE.toFixed(2)};
    float a = textureLod(uCaustic, q * 0.5, 1.0).r, b = textureLod(uCaustic, vec2(q.y, -q.x) * 0.37 + 0.31, 1.5).r;
    reflectedLight.directDiffuse += uSunCol * 0.55 * k * (0.25 + pow(min(a, b) * 1.3, 1.6)) * BRDF_Lambert(material.diffuseColor);
  }
}
`;
const AO = /* glsl */ `
reflectedLight.indirectDiffuse *= hAO;
reflectedLight.indirectSpecular *= mix(0.16 + 0.1 * hAO, 1.0, gRef);
#ifdef USE_CLEARCOAT
  clearcoatSpecularIndirect *= mix(0.16 + 0.1 * hAO, 1.0, gRef);
#endif
`;

/* ------------------------------------------------------------------ */

/** The same shape with fewer triangles: all points in one small cell (that face the same way) become one point. */
function simpler(geo, cell) {
  const P = geo.attributes.position.array, N = geo.attributes.normal.array, n = geo.attributes.position.count, I = geo.index ? geo.index.array : Uint32Array.from({ length: n }, (_, i) => i);
  const first = new Map(), to = new Uint32Array(n), q = (v) => Math.round(v / cell) + 512;
  for (let i = 0; i < n; i++) {
    const a = i * 3, x = Math.abs(N[a]), y = Math.abs(N[a + 1]), z = Math.abs(N[a + 2]);
    const side = x > y && x > z ? (N[a] > 0 ? 0 : 1) : y > z ? (N[a + 1] > 0 ? 2 : 3) : N[a + 2] > 0 ? 4 : 5;
    const key = ((q(P[a]) * 1024 + q(P[a + 1])) * 1024 + q(P[a + 2])) * 6 + side, f = first.get(key);
    if (f === undefined) first.set(key, i);
    to[i] = f === undefined ? i : f;
  }
  const out = [];
  for (let k = 0; k + 2 < I.length; k += 3) {
    const a = to[I[k]], b = to[I[k + 1]], c = to[I[k + 2]];
    if (a !== b && b !== c && a !== c) out.push(a, b, c);
  }
  return n < 65536 ? new Uint16Array(out) : new Uint32Array(out);
}

/** Several parts as one mesh with the average colour of each. */
function onePiece(parts, cell) {
  const pos = [], nor = [], col = [], idx = [], c = new THREE.Color(), v = new THREE.Vector3(), nm = new THREE.Matrix3();
  for (const o of parts) {
    const g = o.geometry, m = o.material, P = g.attributes.position, N = g.attributes.normal, I = simpler(g, cell), at = new Map();
    c.copy(m.color || c.set('#888888')).multiply(average(m.map)).multiplyScalar(m.metalness > 0.6 ? 0.55 : 1);
    nm.getNormalMatrix(o.matrixWorld);
    for (const k of I) {
      let n = at.get(k);
      if (n === undefined) {
        at.set(k, (n = pos.length / 3));
        v.fromBufferAttribute(P, k).applyMatrix4(o.matrixWorld); pos.push(v.x, v.y, v.z);
        v.fromBufferAttribute(N, k).applyMatrix3(nm).normalize(); nor.push(v.x, v.y, v.z);
        col.push(c.r, c.g, c.b);
      }
      idx.push(n);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

const averages = new Map();
function average(map) {
  if (!map || !map.image || !map.image.getContext) return averages.get(null) || averages.set(null, new THREE.Color(1, 1, 1)).get(null);
  if (!averages.has(map)) {
    const c = document.createElement('canvas'), x = c.getContext('2d', { willReadFrequently: true });
    c.width = c.height = 8;
    x.drawImage(map.image, 0, 0, 8, 8);
    const d = x.getImageData(0, 0, 8, 8).data, s = [0, 0, 0];
    for (let i = 0; i < 256; i++) if (i % 4 < 3) s[i % 4] += d[i] / 255 / 64;
    averages.set(map, new THREE.Color().setRGB(s[0], s[1], s[2], THREE.SRGBColorSpace));
  }
  return averages.get(map);
}

export class Boats {
  constructor(gpu, q) {
    this.gpu = gpu;
    this.vols = new Map();
    this.lites = new Map(); // (phones) the simpler version of each type of boat
    this.plain = hyperize(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0, side: THREE.DoubleSide }), { mask: 0 });
    this.plain.userData.shared = true;
    this.solo = new THREE.Scene(); // draws one boat by itself
    this.solo.matrixWorldAutoUpdate = false;
    this.depth = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
    this.cam.matrixAutoUpdate = false;
    this.cam.layers.set(LAYER.SHADOW);
    this.tile = q.name === 'phone' ? 128 : 256;
    this.cells = q.name === 'phone' ? 70e3 : 220e3;
    this.fill = pass(/* glsl */ `
      uniform sampler2D uAtlas; uniform vec3 uDir[${DIRS}], uMin, uSize, uC; uniform vec2 uYR; uniform float uBias;
      void main() {
        vec3 q = (uMin + vec3(vUv.y, uYR.x, vUv.x) * uSize - uC) / uYR.y;
        vec4 s = vec4(0.0);
        for (int i = 0; i < ${DIRS}; i++) {
          vec3 d = uDir[i], r = normalize(cross(abs(d.y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0), d)), u = cross(d, r);
          vec2 t = clamp(vec2(dot(q, r), dot(q, u)) * 0.5 + 0.5, 0.003, 0.997);
          float z = textureLod(uAtlas, (vec2(i % ${GRID}, i / ${GRID}) + t) / ${GRID}.0, 0.0).r;
          s += vec4(d, 1.0) * step(0.5 - 0.5 * dot(q, d), z + uBias);
        }
        s /= ${DIRS}.0;
        o = vec4(s.xyz * 2.0 + 0.5, s.w);
      }`, { uAtlas: { value: null }, uDir: { value: FAN }, uMin: { value: new THREE.Vector3() }, uSize: { value: new THREE.Vector3() }, uC: { value: new THREE.Vector3() }, uYR: { value: new THREE.Vector2() }, uBias: { value: 0.01 } });
    // spots inside solid parts are black; give them the light of their neighbours, so it does not leak out
    this.mend = pass(/* glsl */ `
      precision highp sampler3D;
      uniform sampler3D t; uniform float uZ;
      void main() {
        ivec3 p = ivec3(ivec2(gl_FragCoord.xy), int(uZ)), m = textureSize(t, 0) - 1;
        vec4 c = texelFetch(t, p, 0);
        if (c.w < 0.05) {
          vec4 s = vec4(0.0); float n = 0.0;
          for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec4 v = texelFetch(t, clamp(p + ivec3(x, y, z), ivec3(0), m), 0);
            if (v.w >= 0.05) { s += v; n += 1.0; }
          }
          if (n > 0.0) c = s / n;
        }
        o = c;
      }`, { t: { value: null }, uZ: { value: 0 } });
  }

  /** How open every spot in and around this boat is to its surroundings: worked out once per type of boat. */
  volume(key, model) {
    if (this.vols.has(key)) return this.vols.get(key);
    const r = this.gpu.r, box = new THREE.Box3();
    model.updateMatrixWorld(true);
    _m.copy(model.matrixWorld).invert();
    model.traverse((o) => {
      if (!o.isMesh || !(o.layers.mask & (1 << LAYER.SHADOW))) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      _b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld).applyMatrix4(_m);
      box.union(_b);
    });
    box.getCenter(_c);
    const R = box.getSize(_s).length() / 2 + 0.05;
    const G = this.tile * GRID;
    const rt = new THREE.WebGLRenderTarget(G, G, { type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    rt.depthTexture = new THREE.DepthTexture(G, G, THREE.UnsignedIntType);
    rt.depthTexture.format = THREE.DepthFormat;
    rt.depthTexture.minFilter = rt.depthTexture.magFilter = THREE.NearestFilter;
    rt.scissorTest = true;
    const auto = r.autoClear, cam = this.cam, old = r.getRenderTarget();
    r.autoClear = false;
    this.solo.children = [model];
    this.solo.overrideMaterial = this.depth;
    cam.left = -R; cam.right = R; cam.top = R; cam.bottom = -R; cam.near = 0; cam.far = 2 * R;
    cam.updateProjectionMatrix();
    const X = new THREE.Vector3(), Y = new THREE.Vector3(), ref = new THREE.Vector3();
    FAN.forEach((d, i) => {
      ref.set(Math.abs(d.y) < 0.9 ? 0 : 1, Math.abs(d.y) < 0.9 ? 1 : 0, 0);
      X.crossVectors(ref, d).normalize();
      Y.crossVectors(d, X);
      cam.matrixWorld.makeBasis(X, Y, d).setPosition(_v.copy(_c).addScaledVector(d, R));
      cam.matrixWorld.premultiply(model.matrixWorld);
      cam.matrix.copy(cam.matrixWorld);
      cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
      rt.viewport.set((i % GRID) * this.tile, Math.floor(i / GRID) * this.tile, this.tile, this.tile);
      rt.scissor.copy(rt.viewport);
      r.setRenderTarget(rt);
      r.clear(true, true, false);
      r.render(this.solo, cam);
    });
    this.solo.overrideMaterial = null;
    this.solo.children = [];
    // the 3D picture: x = along the boat, y = across, z = up
    const vox = Math.max(0.035, Math.cbrt((_s.x * _s.y * _s.z) / (this.cells * (_s.z > 20 ? 5 : 1))));
    const pad = vox * 2.5, min = box.min.clone().subScalar(pad), size = _s.clone().addScalar(pad * 2);
    const nx = Math.ceil(size.x / vox), ny = Math.ceil(size.y / vox), nz = Math.ceil(size.z / vox);
    size.set(nx * vox, ny * vox, nz * vox);
    const make = () => {
      const t = new THREE.WebGL3DRenderTarget(nz, nx, ny, { depthBuffer: false });
      Object.assign(t.texture, { format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
      return t;
    };
    const a = make(), b = make(), u = this.fill.uniforms;
    u.uAtlas.value = rt.depthTexture;
    u.uMin.value.copy(min);
    u.uSize.value.copy(size);
    u.uC.value.copy(_c);
    u.uBias.value = (vox * 0.35) / (2 * R);
    for (let k = 0; k < ny; k++) { u.uYR.value.set((k + 0.5) / ny, R); this.gpu.draw(this.fill, a, k); }
    this.mend.uniforms.t.value = a.texture;
    for (let k = 0; k < ny; k++) { this.mend.uniforms.uZ.value = k; this.gpu.draw(this.mend, b, k); }
    a.dispose();
    rt.depthTexture.dispose();
    rt.dispose();
    r.autoClear = auto;
    r.setRenderTarget(old);
    const vol = { rt: b, min, inv: new THREE.Vector3(1 / size.x, 1 / size.y, 1 / size.z), vox, box: box.clone(), n: nx * ny * nz };
    this.vols.set(key, vol);
    return vol;
  }

  /* ---------------------------------------------------------- materials */

  /** Give a new boat its materials. The parts already have their drawing layers (dress() ran). */
  skin(root, def, scene) {
    const U = root.userData, M = U.mats;
    const own = {
      uBInv: { value: new THREE.Matrix4() }, uVol: { value: null }, uVolA: { value: new THREE.Vector3() }, uVolB: { value: new THREE.Vector3(1, 1, 1) },
      uHot: { value: 0.3 }, uBlue: { value: def.model === 'hover' ? 1 : 0 }, uVox: { value: 0.06 }, uWet: { value: 0 }, uCl: { value: 0 }, uDraft: { value: def.named ? 0.12 : 0.02 },
    };
    U.hy = own;
    // jet engines: a real flame instead of the round glow (js/hyper/fx.js draws it)
    U.nozzles = (U.halos || []).map((h) => {
      h.visible = false;
      return def.model === 'jetboat' ? { x: h.position.x, y: h.position.y, z: h.position.z - 0.33, r: 0.28, blue: 0 } : { x: h.position.x, y: h.position.y, z: h.position.z - (h.userData.base / 3.2) * 0.72, r: (h.userData.base / 3.2) * 0.88, blue: own.uBlue.value };
    });
    for (const f of U.flames || []) f.visible = false;
    const seen = new Set();
    root.traverse((o) => {
      if (!o.material) return;
      if (o.material === M.glass || (o.material.transparent && !o.material.map && o.material.isMeshStandardMaterial)) { o.material = this.glass(own, o.material, scene); return; }
      if (o.material === M.jet || o.material.userData.hot) { o.material = this.turbine(own, o.material); return; }
      for (const m of [].concat(o.material)) {
        if (seen.has(m) || m.userData.hyper) continue;
        seen.add(m);
        this.tune(m, M, def);
        if (m.isMeshStandardMaterial && !m.userData.shared) this.paint(m, own);
        else hyperize(m, { mask: 0, final: m.isMeshBasicMaterial && !m.map && m.color && m.toneMapped === false ? 'gl_FragColor.rgb *= 1.7;' : '' });
      }
    });
  }

  tune(m, M) {
    if (m.envMapIntensity !== undefined) m.envMapIntensity = 1;
    if (m === M.main || m === M.accent || m === M.stripe) { if (!m.normalMap) m.roughness = 0.42; m.clearcoatRoughness = 0.035; }
    if (m === M.trim) { m.roughness = 0.42; m.clearcoat = 1; m.clearcoatRoughness = 0.06; }
    if (m === M.metal) { m.color.set('#dfe3e8'); m.roughness = 0.07; }
    if (m === M.window) { m.metalness = 0; m.roughness = 0.03; m.color.set('#070b10'); }
    if (m === M.num || m === M.text) m.roughness = 0.12;
  }

  paint(m, own) {
    hyperize(m, {
      mask: 0, key: 'boat', uniforms: { ...own, uShB: H.uShB, uShBM: H.uShBM, uShBS: H.uShBS }, vpars: VPARS, vend: VEND, pars: PARS, color: COLOR.replace('WETDARK', m.metalness > 0.6 ? '0.95' : m.roughness > 0.55 ? '0.55' : '0.82').replace('DUST', m.clearcoat ? '0.05' : '0.16'),
      rough: ROUGH, normal: NORMAL, light: LIGHT, occlude: AO, sun: 'boatSun(vHW, gWN)',
    });
  }

  /** Real glass: you look through it, and it mirrors the sky more and more the flatter you look at it. */
  glass(own, from, scene) {
    if (from.userData.glass) return from.userData.glass;
    const T = Math.pow(1 - (from.opacity ?? 0.6) * 0.86, 1), c = from.color;
    const tint = new THREE.Vector3(T * (0.86 + c.r * 2), T * (0.96 + c.g), T * (1.02 + c.b * 0.5));
    const m = new THREE.ShaderMaterial({
      uniforms: { ...H, ...own, uTint: { value: tint }, uScene: scene },
      side: THREE.DoubleSide, transparent: true, depthWrite: false, fog: false, toneMapped: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: /* glsl */ `
        uniform mat4 uBInv;
        varying vec3 vHW, vHN, vBP, vBN;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vHW = w.xyz;
          vHN = mat3(modelMatrix) * normal;
          vBP = (uBInv * w).xyz;
          vBN = mat3(uBInv) * vHN;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        ${COMMON}${SHADOW}${BOAT}
        uniform vec3 uTint; uniform sampler2D uScene;
        varying vec3 vHW, vHN;
        void main() {
          vec3 to = vHW - cameraPosition;
          float dist = length(to);
          vec3 D = to / dist, n = normalize(vHN);
          if (dot(n, D) > 0.0) n = -n;
          // dried salt and a little dirt, thicker at the edges of the noise; running water when it is wet
          vec2 q = vBP.xy * 3.0 + vBP.z * 1.7;
          float run = ln(vec2((vBP.x + vBP.z) * 22.0, vBP.y * 3.0 - uHT * 1.4));
          vec3 wob = (ln4(q * 5.0).xyz - 0.5) * (0.012 + uWet * 0.10 * smoothstep(0.5, 0.7, run));
          n = normalize(n + wob);
          float nv = clamp(-dot(n, D), 0.0, 1.0), F = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
          F = 2.0 * F / (1.0 + F);                                   // both faces of the pane
          vec3 r = reflect(D, n);
          vec4 vol = volAt(vBP + mat3(uBInv) * n * uVox * 1.2);
          float seen = seenAt(vol, mat3(uBInv) * r);
          float up = smoothstep(-0.02, 0.02, r.y);
          vec3 env = mix(vec3(0.012, 0.075, 0.095) * uAmb + 0.05 * skyRad(normalize(vec3(r.x, abs(r.y) + 0.03, r.z)), 3.0), skyRad(normalize(vec3(r.x, abs(r.y) + 0.002, r.z)), 0.6), up);
          float sun = boatSun(vHW, n);
          vec3 h = normalize(uSun - D);
          float nh = max(dot(n, h), 0.0), a2 = 0.00045, d = nh * nh * (a2 - 1.0) + 1.0;
          vec3 c = env * F * mix(0.2, 1.0, seen) + uSunCol * sun * max(dot(n, uSun), 0.0) * min(a2 / (3.14159 * d * d) * 0.25, 60.0) * F;
          float dirt = (0.012 + 0.03 * smoothstep(0.45, 0.85, ln(q * 1.3) * 0.6 + ln(q * 9.0) * 0.4)) * (1.0 - 0.7 * uWet);
          c += dirt * 0.31831 * (skyOn(n) * openTo(vol, mat3(uBInv) * n) + uSunCol * sun * (0.3 + abs(dot(n, uSun))));
          vec3 T = pow(uTint, vec3(1.0 / max(nv, 0.3))) * (1.0 - F) * (1.0 - dirt * 2.0);
          c = aerial(c, D, dist) * 1.0;
          // the picture is stored squeezed, so work out how much darker the stored value behind the glass has to get
          vec3 back = uMirror > 0.5 ? vec3(0.3) : max(dec(texelFetch(uScene, ivec2(gl_FragCoord.xy), 0).rgb), vec3(0.02));
          vec3 e0 = enc(back), e1 = enc(back * T + c), ec = enc(c);
          float left = clamp(dot(e1 - ec, vec3(0.333)) / dot(e0, vec3(0.333)), 0.0, 1.0);
          gl_FragColor = vec4(ec, 1.0 - left);
        }`,
    });
    m.userData.hyper = true;
    from.userData.glass = m;
    return m;
  }

  /** Looking into a jet engine: guide vanes round a hub, glowing hotter and hotter with the throttle. */
  turbine(own, from) {
    if (from.userData.turbine) return from.userData.turbine;
    const m = new THREE.ShaderMaterial({
      uniforms: { ...H, uHot: own.uHot, uBlue: own.uBlue }, side: THREE.DoubleSide, fog: false, toneMapped: false,
      vertexShader: 'varying vec2 vU; varying vec3 vHW, vHN; void main() { vU = uv * 2.0 - 1.0; vec4 w = modelMatrix * vec4(position, 1.0); vHW = w.xyz; vHN = mat3(modelMatrix) * normal; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: /* glsl */ `
        ${COMMON}
        uniform float uHot, uBlue;
        varying vec2 vU;
        varying vec3 vHW, vHN;
        void main() {
          float r = length(vU), a = atan(vU.y, vU.x), dist = distance(vHW, cameraPosition);
          float vane = smoothstep(0.15, 0.9, 0.5 + 0.5 * cos(a * 24.0 + r * 2.5)), hub = 1.0 - smoothstep(0.27, 0.30, r);
          float k = clamp((uHot - 0.25) / 0.9, 0.0, 2.2), n = ln4(vec2(a * 3.0, uHT * 9.0)).x;
          float ring = exp(-pow((r - 0.62) * 3.4, 2.0));
          float heat = k * (0.35 + 0.9 * ring) * (0.45 + 0.55 * vane) * (0.8 + 0.4 * n) * (1.0 - hub * 0.6);
          vec3 fire = mix(vec3(1.0, 0.20 + 0.20 * heat, 0.02 + 0.09 * heat * heat), vec3(0.10 + 0.20 * heat, 0.42 + 0.20 * heat, 1.0), uBlue);
          vec3 c = vec3(0.05, 0.052, 0.056) * (0.25 + 0.75 * vane + hub) * skyOn(normalize(vHN)) * 0.31831 * (0.35 + 0.65 * smoothstep(1.0, 0.6, r));
          c += fire * heat * heat * (1.0 + 1.6 * heat);
          gl_FragColor = vec4(enc(c * airLeft(dist)), uMirror);
        }`,
    });
    m.userData.hyper = true;
    from.userData.turbine = m;
    return m;
  }

  /* ---------------------------------------------------------- less work for phones */

  /**
   * Phones: a second, much simpler version of the boat. Its mirror image, its shadow on the sea and boats far away are only a few pixels
   * big, so nobody sees the difference, but the phone has a lot less to draw and stays cooler.
   */
  lighten(model, def) {
    const U = model.userData, M = U.mats, big = def.length > 20, cell = big ? 0.16 : 0.075, full = [], lite = [], rest = [], parts = [];
    let types = this.lites.get(def.id);
    if (!types) this.lites.set(def.id, (types = { index: [], one: null }));
    model.updateMatrixWorld(true);
    model.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material) || !(o.layers.mask & (1 << LAYER.SHADOW))) return;
      let fine = false, moves = false;
      for (let p = o; p; p = p.parent) { if (p === U.detail) fine = true; if (p.userData.keep) moves = true; }
      const painted = o.material === M.main || o.material === M.accent || o.material === M.stripe;
      if (moves || (fine && !big)) { o.layers.disable(LAYER.MIRROR); if (!moves) rest.push(o); return; } // propellers, rails, cleats, screws
      if (o.geometry.index && o.geometry.index.count > 1500) full.push(o); else { rest.push(o); if (painted) return; }
      if (!painted) { parts.push(o); o.layers.disable(LAYER.MIRROR); }
    });
    // the same parts with fewer triangles
    for (const [i, o] of full.entries()) {
      const g = new THREE.BufferGeometry();
      for (const k in o.geometry.attributes) g.setAttribute(k, o.geometry.attributes[k]);
      if (!types.index[i]) types.index[i] = simpler(o.geometry, cell);
      g.setIndex(new THREE.BufferAttribute(types.index[i], 1));
      g.boundingSphere = o.geometry.boundingSphere;
      const l = new THREE.Mesh(g, o.material);
      l.renderOrder = o.renderOrder;
      l.position.copy(o.position); l.quaternion.copy(o.quaternion); l.scale.copy(o.scale);
      l.layers.mask = 0;
      if (o.layers.isEnabled(LAYER.MIRROR)) { o.layers.disable(LAYER.MIRROR); l.layers.enable(LAYER.MIRROR); } // painted: keeps the player's own colour
      lite.push(l);
    }
    full.forEach((o, i) => o.parent.add(lite[i]));
    // everything that is not painted, in one single piece, for the mirror image and the shadow
    if (!types.one) types.one = onePiece(parts, cell);
    const one = new THREE.Mesh(types.one, this.plain);
    one.layers.set(LAYER.MIRROR);
    model.add(one);
    const far = 26 + def.length * 2.2;
    U.lite = { full, lite, rest, one, far: false, best: true, d2: far * far };
    if (!big) U.detailDist2 = Math.min(U.detailDist2, far * far); // (the yacht keeps its flag and furniture much longer)
  }

  /** far: draw the simple version. best: the boat with the sharp shadow, which needs every part. */
  level(L, far, best) {
    if (L.far === far && L.best === best) return;
    L.far = far;
    L.best = best;
    const set = (o, l, on) => { if (on) o.layers.enable(l); else o.layers.disable(l); };
    for (const o of L.full) { set(o, 0, !far); set(o, LAYER.SHADOW, best); }
    for (const o of L.rest) set(o, LAYER.SHADOW, best);
    for (const o of L.lite) { set(o, 0, far); set(o, LAYER.SHADOW, !best && o.layers.isEnabled(LAYER.MIRROR)); }
    set(L.one, LAYER.SHADOW, !best);
  }

  /* ---------------------------------------------------------- every frame */

  /** boats: all the boats in sight. Returns the one that gets the sharp shadow. */
  update(game, dt, camera) {
    let best = null, bd = 1e9;
    const list = game.nearBoats();
    for (const b of list) {
      const m = b.model, u = m.userData.hy;
      if (!u) continue;
      u.uBInv.value.copy(m.matrixWorld).invert();
      u.uCl.value = 0;
      u.uHot.value = m.userData.jetLevel;
      const d = m.position.distanceToSquared(camera.position) * (b === game.player ? 0.2 : 1);
      if (d < bd) { bd = d; best = b; }
      // spray keeps the boat wet while it moves; it dries slowly
      const v = b.body && b.body.vel ? Math.hypot(b.body.vel.x, b.body.vel.z) : 0;
      const want = Math.min(1, Math.max(0, (v - 6) / 16));
      u.uWet.value += (want - u.uWet.value) * Math.min(1, dt * (want > u.uWet.value ? 0.8 : 0.05));
      // each type of boat is measured the first time one is seen
      if (!u.uVol.value) this.measure(m);
    }
    if (best && bd >= 120 * 120) best = null;
    for (const b of list) {
      const L = b.model.userData.lite;
      if (L) this.level(L, b.model.position.distanceToSquared(camera.position) > L.d2, b === best);
    }
    if (best) {
      const u = best.model.userData.hy;
      u.uCl.value = Math.max(1, best.def.length / 14);
      return best.model;
    }
    return null;
  }

  measure(m) {
    const u = m.userData.hy, d = m.userData.detail, was = d && d.visible;
    if (d) d.visible = true;
    if (m.userData.lite) this.level(m.userData.lite, false, true);
    const v = this.volume(m.userData.def.id, m);
    if (d) d.visible = was;
    u.uVol.value = v.rt.texture;
    u.uVolA.value.copy(v.min);
    u.uVolB.value.copy(v.inv);
    u.uVox.value = v.vox;
    m.userData.box = v.box;
  }

  dispose() {
    for (const v of this.vols.values()) v.rt.dispose();
    this.vols.clear();
    for (const l of this.lites.values()) if (l.one) l.one.dispose();
    this.lites.clear();
    this.plain.dispose();
    this.fill.dispose();
    this.mend.dispose();
    this.depth.dispose();
  }
}
