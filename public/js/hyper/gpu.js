// HYPER REALISTIC graphics: small helpers for drawing with the graphics card (full-screen passes,
// render targets) and the "texture bakery" that paints realistic materials from code.
import * as THREE from 'three';

const VERT = /* glsl */ `
in vec3 position;
out vec2 vUv;
void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;
const HEAD = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler3D;
in vec2 vUv;
`;

/** Material for a full-screen pass. The fragment code gets vUv and writes its own outputs. */
export function pass(frag, uniforms = {}, opts = {}) {
  const { out = 'layout(location = 0) out vec4 o;', ...rest } = opts;
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: HEAD + out + '\n' + frag, uniforms,
    depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false, ...rest,
  });
}

/** Colour target (half float by default, so bright light keeps its real strength). */
export function target(w, h, o = {}) {
  const { type = THREE.HalfFloatType, filter = THREE.LinearFilter, wrap = THREE.ClampToEdgeWrapping, mips = false, wrapS, wrapT, ...rest } = o;
  const rt = new THREE.WebGLRenderTarget(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)), {
    type, format: THREE.RGBAFormat, magFilter: filter,
    minFilter: mips ? THREE.LinearMipmapLinearFilter : filter,
    wrapS: wrapS ?? wrap, wrapT: wrapT ?? wrap, generateMipmaps: mips, depthBuffer: false, stencilBuffer: false, ...rest,
  });
  return rt;
}

export class Gpu {
  constructor(renderer) {
    this.r = renderer;
    this.scene = new THREE.Scene();
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.mesh = new THREE.Mesh(g, undefined);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  /** Run a full-screen pass into a target (null = the screen). layer picks a slice of a 3D target. */
  draw(mat, rt = null, layer = 0) {
    const r = this.r, auto = r.autoClear;
    r.autoClear = false;
    this.mesh.material = mat;
    r.setRenderTarget(rt, layer);
    r.render(this.scene, this.cam);
    r.autoClear = auto;
  }

  /** Draw any small scene (points, grids) into a target without clearing it. */
  drawScene(scene, cam, rt, clear = false) {
    const r = this.r, auto = r.autoClear;
    r.autoClear = false;
    r.setRenderTarget(rt);
    if (clear) r.clear(true, true, true);
    r.render(scene, cam);
    r.autoClear = auto;
  }

  clear(rt, c = 0, a = 0) {
    const r = this.r, old = new THREE.Color(), oa = r.getClearAlpha();
    r.getClearColor(old);
    r.setRenderTarget(rt);
    r.setClearColor(new THREE.Color(c, c, c), a);
    r.clear(true, true, true);
    r.setClearColor(old, oa);
  }

  /** Let the page breathe between two pieces of loading work (the game keeps running meanwhile). */
  async rest() {
    this.r.setRenderTarget(null);
    await nextFrame();
  }

  dispose() { this.mesh.geometry.dispose(); }
}

const nextFrame = () => new Promise((ok) => {
  let done = false;
  const go = () => { if (!done) { done = true; ok(); } };
  requestAnimationFrame(go);
  setTimeout(go, 60); // hidden tabs do not get animation frames
});

/* ------------------------------------------------------------------ noise, all of it tileable */

export const NOISE = /* glsl */ `
#define PI 3.14159265359
uvec3 pcg3(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 h3(vec3 p) { return vec3(pcg3(uvec3(ivec3(floor(p)) + 32768)) >> 8u) * (1.0 / 16777216.0); }
vec3 h2(vec2 p, float s) { return h3(vec3(p, s)); }
// value noise on a lattice that repeats every per cells
float vn(vec2 p, vec2 per, float s) {
  vec2 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = h2(mod(i, per), s).x, b = h2(mod(i + vec2(1, 0), per), s).x;
  float c = h2(mod(i + vec2(0, 1), per), s).x, d = h2(mod(i + vec2(1, 1), per), s).x;
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
// gradient noise, about -1..1
float gn(vec2 p, vec2 per, float s) {
  vec2 i = floor(p), f = p - i, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  #define GG(o) dot(normalize(h2(mod(i + o, per), s).xy * 2.0 - 1.0 + 1e-4), f - o)
  return mix(mix(GG(vec2(0, 0)), GG(vec2(1, 0)), u.x), mix(GG(vec2(0, 1)), GG(vec2(1, 1)), u.x), u.y) * 1.5;
}
float fbm(vec2 uv, vec2 per, int oct, float gain, float s) {
  float v = 0.0, a = 0.5, n = 0.0;
  for (int i = 0; i < oct; i++) { v += a * gn(uv * per, per, s + float(i)); n += a; per *= 2.0; a *= gain; }
  return v / n;
}
float ridged(vec2 uv, vec2 per, int oct, float gain, float s) {
  float v = 0.0, a = 0.5, n = 0.0, w = 1.0;
  for (int i = 0; i < oct; i++) {
    float r = 1.0 - abs(gn(uv * per, per, s + float(i)));
    r *= r * w; w = clamp(r * 1.6, 0.0, 1.0);
    v += a * r; n += a; per *= 2.0; a *= gain;
  }
  return v / n;
}
// cells: x = nearest distance, y = second nearest, z = id of the nearest cell
vec3 cells(vec2 uv, vec2 per, float jit, float s) {
  vec2 p = uv * per, i = floor(p), f = p - i;
  vec3 r = vec3(9.0, 9.0, 0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 o = vec2(x, y);
    vec3 h = h2(mod(i + o, per), s);
    vec2 d = o + 0.5 + (h.xy - 0.5) * jit - f;
    float l = dot(d, d);
    if (l < r.x) { r.y = r.x; r.x = l; r.z = h.z; } else if (l < r.y) r.y = l;
  }
  return vec3(sqrt(r.xy), r.z);
}
`;

/* ------------------------------------------------------------------ the texture bakery */

/**
 * Paints a tileable material. glsl must define
 *   void surf(vec2 uv, out vec3 col, out float h, out float rough, out float ao)
 * (uv 0..1 repeats, colour linear, h in the same units as `relief` metres per tile).
 * Gives { col: colour + height in alpha, nrm: normal xy, roughness, occlusion }.
 */
export function bakeSurface(gpu, size, glsl, { relief = 1, aniso = 8, w = size, h = size } = {}) {
  const mk = (srgb) => {
    const rt = target(w, h, { type: THREE.UnsignedByteType, wrap: THREE.RepeatWrapping, mips: true });
    if (srgb) rt.texture.colorSpace = THREE.SRGBColorSpace;
    rt.texture.anisotropy = aniso;
    return rt;
  };
  const a = mk(true), b = mk(false);
  const U = { uPx: { value: new THREE.Vector2(1 / w, 1 / h) }, uRelief: { value: relief } };
  const A = pass(`${NOISE}\n${glsl}\nvoid main() { vec3 c; float h, r, a; surf(vUv, c, h, r, a); o = vec4(clamp(c, 0.0, 1.0), clamp(h, 0.0, 1.0)); }`, U);
  const B = pass(`uniform vec2 uPx; uniform float uRelief;\n${NOISE}\n${glsl}
    void main() {
      vec3 c; float h, r, a, hx, hy, hx2, hy2, t;
      surf(vUv, c, h, r, a);
      surf(vUv + vec2(uPx.x, 0.0), c, hx, t, t); surf(vUv + vec2(0.0, uPx.y), c, hy, t, t);
      surf(vUv - vec2(uPx.x, 0.0), c, hx2, t, t); surf(vUv - vec2(0.0, uPx.y), c, hy2, t, t);
      vec3 n = normalize(vec3((hx2 - hx) * uRelief / (2.0 * uPx.x), (hy2 - hy) * uRelief / (2.0 * uPx.y), 1.0));
      o = vec4(n.xy * 0.5 + 0.5, clamp(r, 0.02, 1.0), clamp(a, 0.0, 1.0));
    }`, U);
  gpu.draw(A, a);
  gpu.draw(B, b);
  A.dispose();
  B.dispose();
  return { col: a.texture, nrm: b.texture, dispose() { a.dispose(); b.dispose(); } };
}
