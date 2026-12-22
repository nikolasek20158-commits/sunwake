// HYPER REALISTIC graphics: shader code and values that everything in the scene shares
// (the sky, the sun, its shadows, the haze), and the function that upgrades normal materials to use them.
import * as THREE from 'three';
import { SKY } from './atmos.js';

/** Values shared by every hyper material (same objects everywhere, so changing one updates all). */
export const H = {
  uSun: { value: new THREE.Vector3(0, 1, 0) },     // direction to the sun
  uSunCol: { value: new THREE.Vector3(1, 1, 1) },  // its light at the ground
  uAmb: { value: new THREE.Vector3(1, 1, 1) },     // light from the whole sky on flat ground
  uSkyLut: { value: null },
  uClouds: { value: null },
  uCloudRot: { value: 0 },
  uHaze: { value: new THREE.Vector3(0.00010, 0.000122, 0.00017) }, // how fast far things fade into the air, per metre
  uHT: { value: 0 },                               // steady clock
  uTW: { value: 0 },                               // wave clock
  uCaustic: { value: null },                       // moving light patterns made by the ripples
  uWind: { value: new THREE.Vector4(0.8, 0.59, 1, 0) },
  uSh0: { value: null }, uSh1: { value: null },    // sun shadow maps: near (sharp) and far
  uShM0: { value: new THREE.Matrix4() }, uShM1: { value: new THREE.Matrix4() },
  uShS: { value: new THREE.Vector4(1, 1, 1, 1) },  // near map: width, height, depth in metres; far width
  uShT: { value: new THREE.Vector4(1, 1, 1, 1) },
  uMirror: { value: 0 },                           // 1 while drawing what the sea reflects
  uN: { value: null },                             // smooth random picture (4 different ones), 64 cells wide
  uShB: { value: null }, uShBM: { value: new THREE.Matrix4() }, uShBS: { value: new THREE.Vector4(1, 1, 1, 1) }, // a third shadow map with only the nearest boat in it
  uFire: { value: new THREE.Vector4(0, 0, 0, 0) }, uFireC: { value: new THREE.Vector3(1, 0.4, 0.1) }, // where the brightest jet flame is, its strength and colour
  uCub: { value: Array.from({ length: 6 }, () => new THREE.Vector3(1, 1, 1)) }, // light from the sky and ground on a wall facing +x -x +y -y +z -z
};

// Colours are squeezed into 0..1 while drawing (and opened up again afterwards), so the smoothing of
// edges works next to very bright things like the sun's glitter.
export const ENC = /* glsl */ `
#define HR 8.0
vec3 enc(vec3 c) { c = max(c, vec3(0.0)) / HR; return sqrt(c / (1.0 + max(c.r, max(c.g, c.b)))); }
vec3 dec(vec3 c) { c *= c; return HR * c / max(1.0 - max(c.r, max(c.g, c.b)), 0.015); }
`;

export const AERIAL = /* glsl */ `
uniform vec3 uHaze;
vec3 hazeCol(vec3 d) { return textureLod(uSkyLut, vec2(atan(d.x, -d.z) * 0.15915494 + 0.5, 0.17), 0.0).rgb; }
vec3 airLeft(float dist) { return exp(-uHaze * dist) * (1.0 - smoothstep(2600.0, 4100.0, dist)); }
vec3 aerial(vec3 c, vec3 dir, float dist) {
  vec3 T = airLeft(dist);
  return c * T + hazeCol(dir) * (1.0 - T);
}
`;

/**
 * Soft sun shadows: sharp where things touch, softer the farther the shadow falls (the sun is not a point).
 * Looks for what is in the way (nb samples up to "search" metres around), then averages nf samples over a disc of the right size.
 * Every sample is written out: a loop over a table of places is several times slower on some graphics chips.
 */
export function softShadow(name, map, search, nb, nf, minR) {
  const at = (i, n) => { const r = Math.sqrt((i + 0.5) / n), a = i * 2.39996323; return `u * ${(r * Math.cos(a)).toFixed(4)} + v * ${(r * Math.sin(a)).toFixed(4)}`; };
  const all = (n, f) => Array.from({ length: n }, (_, i) => f(at(i, n))).join('\n  ');
  return /* glsl */ `
float ${name}(vec3 c, vec3 size) {
  float a = shHash(gl_FragCoord.xy) * 6.2831853, s = sin(a), k = cos(a), zb = 0.0, n = 0.0, w = 0.0, d, q;
  vec2 g = ${search.toFixed(3)} / size.xy, u = vec2(k, s) * g, v = vec2(-s, k) * g;
  ${all(nb, (p) => `d = texture2D(${map}, c.xy + ${p}).r; q = step(d, c.z); zb += d * q; n += q;`)}
  if (n < 0.5) return 1.0;
  float r = clamp((c.z - zb / n) * size.z * ${(0.011 / search).toFixed(6)}, ${minR} * ${(1 / search).toFixed(4)}, 1.0);
  u *= r; v *= r;
  ${all(nf, (p) => `w += step(c.z, texture2D(${map}, c.xy + ${p}).r);`)}
  return w * ${(1 / nf).toFixed(6)};
}`;
}

export const SHADOW = /* glsl */ `
uniform sampler2D uSh0, uSh1;
uniform vec4 uShS, uShT;
float shRead(sampler2D m, vec2 uv) { return texture2D(m, uv).r; }
float shHash(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
${softShadow('softNear', 'uSh0', 0.7, 7, 14, '0.035')}
${softShadow('softFar', 'uSh1', 1.4, 5, 9, '0.45')}
${softShadow('softLeaf', 'uSh0', 0.55, 4, 7, '0.06')}
/** The same, quick and hard-edged (for things seen in a reflection). */
float sunSeenFast(vec3 c0, vec3 c1) {
  vec2 e = abs(c0.xy - 0.5);
  if (max(e.x, e.y) < 0.49 && c0.z < 1.0) return step(c0.z, shRead(uSh0, c0.xy));
  vec2 f = abs(c1.xy - 0.5);
  return max(f.x, f.y) < 0.495 && c1.z < 1.0 ? step(c1.z, shRead(uSh1, c1.xy)) : 1.0;
}
/** Fewer samples: for leaves and the sea, where nobody sees the difference. */
float sunSeenMid(vec3 c0, vec3 c1) {
  vec2 e = abs(c0.xy - 0.5);
  if (max(e.x, e.y) < 0.49 && c0.z < 1.0) return softLeaf(c0, uShS.xyz);
  vec2 f = abs(c1.xy - 0.5);
  if (max(f.x, f.y) > 0.495 || c1.z > 1.0) return 1.0;
  float a = shHash(gl_FragCoord.xy) * 6.2831853, s = sin(a) * 0.55, k = cos(a) * 0.55, v = 0.0;
  vec2 perM = 1.0 / uShT.xy;
  v += step(c1.z, shRead(uSh1, c1.xy + vec2(k, s) * perM)); v += step(c1.z, shRead(uSh1, c1.xy + vec2(-s, k) * perM));
  v += step(c1.z, shRead(uSh1, c1.xy - vec2(k, s) * perM)); v += step(c1.z, shRead(uSh1, c1.xy - vec2(-s, k) * perM));
  return v * 0.25;
}
/** c0, c1: the point in both shadow maps. 1 = in the sun, 0 = in the shade. */
float sunSeen(vec3 c0, vec3 c1) {
  vec2 e = abs(c0.xy - 0.5);
  float inNear = 1.0 - smoothstep(0.44, 0.495, max(e.x, e.y));
  float v = 1.0;
  if (inNear < 1.0) {
    vec2 f = abs(c1.xy - 0.5);
    if (max(f.x, f.y) < 0.495 && c1.z < 1.0) v = softFar(c1, uShT.xyz);
  }
  if (inNear > 0.0 && c0.z < 1.0) v = mix(v, softNear(c0, uShS.xyz), inNear);
  return v;
}
`;

/** Everything a hand-written hyper shader needs. */
export const COMMON = /* glsl */ `
uniform vec3 uSun, uSunCol, uAmb;
uniform float uHT, uTW, uMirror;
uniform sampler2D uN;
uniform vec3 uCub[6];
uniform vec4 uFire;
uniform vec3 uFireC;
vec3 fireOn(vec3 p) { vec3 d = uFire.xyz - p; return uFireC * uFire.w / (1.0 + dot(d, d) * 0.8); }   // light from a jet flame
#define ln(p) texture2D(uN, (p) * 0.015625).x
#define ln4(p) texture2D(uN, (p) * 0.015625)
${ENC}${SKY}${AERIAL}
// light arriving from the whole surroundings on a surface facing n
vec3 skyOn(vec3 n) {
  vec3 s = n * n;
  return s.x * (n.x < 0.0 ? uCub[1] : uCub[0]) + s.y * (n.y < 0.0 ? uCub[3] : uCub[2]) + s.z * (n.z < 0.0 ? uCub[5] : uCub[4]);
}
`;

/**
 * A quick material for land and plants (they fill the screen, so every step counts): one sun with soft shadows, light from the
 * sky and ground, a simple shine, haze. The color code sets diffuseColor.rgb, gN (normal), gR (roughness), hAO (openness).
 * cut: alpha of a cut-out picture, set by the color code in "al". back: light shining through leaves.
 */
export function lite(o) {
  const { cut = false, side = THREE.FrontSide, shadow = 'sunSeenMid' } = o;
  const m = new THREE.ShaderMaterial({
    uniforms: { ...H, ...o.uniforms }, side, fog: false, toneMapped: false,
    vertexShader: `
      uniform mat4 uShM0, uShM1; uniform float uHT, uTW;
      varying vec3 vHW, vHN, vSh0, vSh1;
      ${o.vpars || ''}
      void main() {
        vec3 transformed = position;
        ${o.vert || ''}
        vec4 hw = vec4(transformed, 1.0);
        vec3 hn = normal;
        #ifdef USE_INSTANCING
          hw = instanceMatrix * hw;
          hn = mat3(instanceMatrix) * hn;
        #endif
        hw = modelMatrix * hw;
        hn = normalize(mat3(modelMatrix) * hn);
        vHW = hw.xyz; vHN = hn;
        vSh0 = (uShM0 * vec4(hw.xyz + hn * 0.05, 1.0)).xyz;
        vSh1 = (uShM1 * vec4(hw.xyz + hn * 0.35, 1.0)).xyz;
        ${o.vend || ''}
        gl_Position = projectionMatrix * viewMatrix * hw;
      }`,
    fragmentShader: `
      ${COMMON}${SHADOW}
      varying vec3 vHW, vHN, vSh0, vSh1;
      float hSun = 1.0, hAO = 1.0, gR = 1.0, gM = 0.0;   // gM: metal, gE: light it gives off
      vec3 gN, gE = vec3(0.0);
      // what a shiny surface mirrors: the sky above, the sea below
      vec3 envAt(vec3 r, float rough) {
        vec3 up = skyRad(normalize(vec3(r.x, abs(r.y) + 0.015, r.z)), rough * 7.5);
        float f = 0.02 + 0.98 * pow(1.0 - min(abs(r.y) * 1.05 + 0.1, 1.0), 5.0), s = 0.02 + rough * 0.35;
        return mix(up * f + vec3(0.012, 0.075, 0.095) * uAmb, up, smoothstep(-s, s, r.y));
      }
      ${o.pars || ''}
      void main() {
        vec4 diffuseColor = vec4(1.0);
        gN = normalize(vHN);
        float al = 1.0;
        ${o.color}
        ${cut ? `if (uMirror > 0.5) { if (al < 0.5) discard; al = 1.0; } else { al = smoothstep(0.5, 0.5 + max(fwidth(al), 0.001), al); if (al <= 0.0) discard; }` : ''}
        vec3 to = vHW - cameraPosition;
        float dist = length(to);
        vec3 D = to / dist, L = uSun;
        hSun *= ${shadow === 'none' ? '1.0' : `uMirror > 0.5 ? sunSeenFast(vSh0, vSh1) : ${shadow}(vSh0, vSh1)`};
        vec3 sunC = uSunCol * hSun;
        ${o.light || ''}
        float nl = max(dot(gN, L), 0.0);
        vec3 c = diffuseColor.rgb * ${o.metal ? '(1.0 - gM) * ' : ''}0.31831 * (skyOn(gN) * hAO + sunC * nl) + gE;
        ${o.shine === false ? '' : `
        vec3 hv = normalize(L - D);
        float nh = max(dot(gN, hv), 0.0), lh = max(dot(L, hv), 0.0), a = gR * gR, d = nh * nh * (a * a - 1.0) + 1.00001;
        ${o.metal ? 'vec3 F0 = mix(vec3(0.04), diffuseColor.rgb, gM);' : ''}
        c += sunC * nl * ${cut ? '0.0022' : o.metal ? '0.31831 * F0' : '0.0127'} * a * a / (d * d * max(0.1, lh * lh) * (a * 4.0 + 2.0));
        float nv = ${cut ? 'abs(dot(gN, D))' : 'max(dot(gN, -D), 0.0)'}, F5 = pow(1.0 - nv, 5.0);
        ${o.metal ? 'vec3 F = F0 + (max(vec3(1.0 - gR), F0) - F0) * F5;' : `float F = ${cut ? '0.03 + 0.05' : '0.04 + (1.0 - gR) * 0.96'} * F5;`}
        vec3 rf = reflect(D, gN);
        ${o.wet ? 'c += F * hAO * (gR < 0.62 ? mix(envAt(rf, gR), skyOn(rf) * 0.31831, smoothstep(0.4, 0.62, gR)) : skyOn(rf) * 0.31831);' : 'c += F * hAO * 0.31831 * skyOn(rf);'}`}
        ${o.back || ''}
        gl_FragColor = vec4(enc(aerial(c, D, dist)), al);
      }`,
  });
  m.alphaToCoverage = cut;
  m.userData.hyper = true;
  return m;
}

const V_PARS = /* glsl */ `
varying vec3 vHW;
varying vec3 vHN;
uniform mat4 uShM0, uShM1;
varying vec3 vSh0, vSh1;
`;
const V_MAIN = /* glsl */ `
{
  vec4 hw = vec4(transformed, 1.0);
  vec3 hn = vec3(0.0, 1.0, 0.0);
  #ifdef HYPER_LIT
    hn = objectNormal;
  #endif
  #ifdef USE_INSTANCING
    hw = instanceMatrix * hw;
    hn = mat3(instanceMatrix) * hn;
  #endif
  hw = modelMatrix * hw;
  hn = normalize(mat3(modelMatrix) * hn);
  vHW = hw.xyz;
  vHN = hn;
  vec4 hs = vec4(hw.xyz + hn * 0.05, 1.0);
  vSh0 = (uShM0 * hs).xyz;
  vSh1 = (uShM1 * vec4(hw.xyz + hn * 0.35, 1.0)).xyz;
}
`;

const V_SPRITE = /* glsl */ `
vHW = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
vHN = vec3(0.0, 1.0, 0.0);
vSh0 = (uShM0 * vec4(vHW, 1.0)).xyz;
vSh1 = (uShM1 * vec4(vHW, 1.0)).xyz;
`;

/**
 * Upgrades a built-in material: real sunlight with soft shadows, haze, and the shared colour squeeze.
 * o: { mask: written to the picture's alpha (0 = stays sharp when the view is blurred by speed),
 *      shadow: false to skip, frag / vert / color / rough / normal / light / final: extra shader code,
 *      pars, vpars: extra declarations, uniforms, key }
 */
export function hyperize(mat, o = {}) {
  if (mat.userData.hyper) return mat;
  mat.userData.hyper = true;
  const lit = !!(mat.isMeshStandardMaterial);
  const add = mat.blending === THREE.AdditiveBlending;
  const shadow = o.shadow !== false && lit;
  const old = mat.onBeforeCompile && mat.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile ? mat.onBeforeCompile : null;
  mat.fog = false;
  mat.toneMapped = false;
  if (add) {
    // light that adds up, but never past the brightest value that can be stored
    mat.blending = THREE.CustomBlending;
    mat.blendSrc = THREE.OneFactor;
    mat.blendDst = THREE.OneMinusSrcColorFactor;
    mat.blendSrcAlpha = THREE.ZeroFactor;
    mat.blendDstAlpha = THREE.OneFactor;
  }
  mat.onBeforeCompile = (sh, r) => {
    if (old) old(sh, r);
    Object.assign(sh.uniforms, H, o.uniforms);
    let v = sh.vertexShader, f = sh.fragmentShader;
    v = v.replace('void main() {', `${lit ? '#define HYPER_LIT' : ''}\n${V_PARS}${o.vpars || ''}\nvoid main() {`);
    if (o.vert) v = v.replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.vert}`);
    v = v.replace(/#include <fog_vertex>/, `${mat.isSpriteMaterial ? V_SPRITE : V_MAIN}\n${o.vend || ''}`);
    f = f.replace('void main() {', `
      varying vec3 vHW, vHN, vSh0, vSh1;
      uniform vec3 uSun, uSunCol, uAmb;
      uniform float uHT, uTW, uMirror;
      ${ENC}${SKY}${AERIAL}${shadow ? SHADOW : ''}
      float hSun = 1.0;          // how much of the sun this point sees
      float hAO = 1.0;           // how open it is to the sky
      ${o.pars || ''}
      void main() {`);
    if (o.color) f = f.replace('#include <color_fragment>', `#include <color_fragment>\n${o.color}`);
    if (o.normal) f = f.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${o.normal}`);
    if (o.rough) f = f.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${o.rough}`);
    if (lit) {
      // one sun, with our own shadows
      f = f.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(
        /#if \( NUM_DIR_LIGHTS > 0 \) && defined\( RE_Direct \)[\s\S]*?#endif\s*(?=#if \( NUM_RECT_AREA_LIGHTS)/,
        `${!shadow ? '' : o.sun ? `hSun *= ${o.sun};` : 'hSun *= uMirror > 0.5 ? sunSeenFast(vSh0, vSh1) : sunSeen(vSh0, vSh1);'}
         directLight.direction = (viewMatrix * vec4(uSun, 0.0)).xyz;
         directLight.color = uSunCol * hSun;
         directLight.visible = true;
         ${o.light || ''}
         RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );\n`));
      f = f.replace('#include <aomap_fragment>', `
        #include <aomap_fragment>
        ${o.occlude || `reflectedLight.indirectDiffuse *= hAO;
        reflectedLight.indirectSpecular *= mix(hAO, 1.0, 0.25);
        #ifdef USE_CLEARCOAT
          clearcoatSpecularIndirect *= mix(hAO, 1.0, 0.25);
        #endif`}
        ${o.ao || ''}`);
    }
    f = f.replace('#include <fog_fragment>', `
      vec3 hTo = vHW - cameraPosition;
      float hDist = length(hTo);
      ${o.final || ''}
      ${add
    ? 'gl_FragColor.rgb = enc(gl_FragColor.rgb * gl_FragColor.a * airLeft(hDist));'
    : 'gl_FragColor.rgb = enc(aerial(gl_FragColor.rgb, hTo / max(hDist, 0.001), hDist));'}
      ${!mat.transparent && !add && !mat.alphaToCoverage ? `gl_FragColor.a = ${(o.mask ?? 1) < 1 ? `uMirror > 0.5 ? 1.0 : ${(o.mask).toFixed(1)}` : '1.0'};` : ''}`);
    f = f.replace('#include <tonemapping_fragment>', '').replace('#include <colorspace_fragment>', '');
    sh.vertexShader = v;
    sh.fragmentShader = f;
    mat.userData.shader = sh;
  };
  const key = `hyper|${o.key || ''}|${shadow}|${add}|${o.mask ?? 1}|${mat.transparent}|${[o.vert, o.vpars, o.vend, o.pars, o.color, o.normal, o.rough, o.light, o.ao, o.final, o.occlude, o.sun].map((s) => (s ? hash(s) : 0)).join(',')}`;
  mat.customProgramCacheKey = () => key;
  mat.needsUpdate = true;
  return mat;
}

function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return h;
}
