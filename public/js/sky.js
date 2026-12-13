// Sunset sky dome (gradient + sun + soft clouds) and the matching lights.
import * as THREE from 'three';

// Shared with the water shader so reflections match the sky exactly.
export const SKY_PARS = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uZenith;
uniform vec3 uMidSky;
uniform vec3 uHorizon;
uniform vec3 uSunGlow;
vec3 skyGradient(vec3 d) {
  float y = d.y;
  vec3 col = mix(uHorizon, uMidSky, smoothstep(-0.01, 0.2, y));
  col = mix(col, uZenith, smoothstep(0.16, 0.72, y));
  float sd = max(dot(d, uSunDir), 0.0);
  float glow = pow(sd, 5.0) * 0.42 + pow(sd, 32.0) * 0.55 + pow(sd, 260.0) * 1.1;
  col += uSunGlow * glow * (1.0 - 0.55 * smoothstep(0.0, 0.5, y));
  return col;
}
`;

export const SKY_PRESETS = {
  sunset: {
    sunDir: [-0.13, 0.115, -1],
    zenith: '#7f95dc', midSky: '#f2b0c7', horizon: '#ffd4b2', sunGlow: '#ffe6ac', sunDisc: '#fffbea',
    cloudLit: '#ffe4d4', cloudShade: '#c48fb6',
    fog: '#efc0c3', fogNear: 260, fogFar: 2800,
    hemiSky: '#ffd8e6', hemiGround: '#3f86ad', hemiI: 1.35,
    sunColor: '#ffd9b5', sunI: 2.4,
  },
};

export function makeSkyUniforms(p) {
  return {
    uSunDir: { value: new THREE.Vector3(...p.sunDir).normalize() },
    uZenith: { value: new THREE.Color(p.zenith) },
    uMidSky: { value: new THREE.Color(p.midSky) },
    uHorizon: { value: new THREE.Color(p.horizon) },
    uSunGlow: { value: new THREE.Color(p.sunGlow) },
    uSunDisc: { value: new THREE.Color(p.sunDisc) },
    uCloudLit: { value: new THREE.Color(p.cloudLit) },
    uCloudShade: { value: new THREE.Color(p.cloudShade) },
    uTime: { value: 0 },
  };
}

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}
`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDisc;
uniform vec3 uCloudLit;
uniform vec3 uCloudShade;
varying vec3 vDir;
${SKY_PARS}
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0; float a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return v;
}
void main() {
  vec3 d = normalize(vDir);
  vec3 col = skyGradient(d);
  float sd = dot(d, uSunDir);
  if (d.y > -0.02) {
    vec2 uv = d.xz / (max(d.y, 0.0) + 0.09);
    float n = fbm(uv * 0.55 + vec2(uTime * 0.003, uTime * 0.001));
    float n2 = fbm(uv * 1.7 - vec2(uTime * 0.002, 0.0));
    float cover = smoothstep(0.52, 0.74, n * 0.78 + n2 * 0.32);
    float band = smoothstep(-0.02, 0.07, d.y) * (1.0 - smoothstep(0.3, 0.72, d.y));
    float lit = pow(max(sd, 0.0), 4.0);
    vec3 cc = mix(uCloudShade, uCloudLit, clamp(0.3 + 0.6 * lit + 0.3 * n2, 0.0, 1.0));
    col = mix(col, cc, cover * band * 0.88);
  }
  col = mix(col, uSunDisc, smoothstep(0.99955, 0.9998, sd));
  if (d.y < 0.0) col = mix(col, uHorizon, smoothstep(0.0, -0.06, d.y));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createSky(uniforms) {
  const mat = new THREE.ShaderMaterial({
    uniforms, vertexShader: VERT, fragmentShader: FRAG, side: THREE.BackSide, depthWrite: false, fog: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(4000, 48, 24), mat);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

export function createLights(p) {
  const hemi = new THREE.HemisphereLight(p.hemiSky, p.hemiGround, p.hemiI);
  const sun = new THREE.DirectionalLight(p.sunColor, p.sunI);
  sun.position.set(...p.sunDir).normalize().multiplyScalar(1000);
  return [hemi, sun];
}

// Build a blurred environment map from the sky so shiny boats reflect the sunset.
export function createEnvironment(renderer, uniforms) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  const sky = createSky(uniforms);
  sky.scale.setScalar(0.02);
  scene.add(sky);
  const rt = pmrem.fromScene(scene, 0.035, 0.1, 500);
  sky.geometry.dispose();
  sky.material.dispose();
  pmrem.dispose();
  return rt.texture;
}

// Reflections for the boats: the same sunset sky above, and the sea below the horizon (with the sun's
// glitter path), so glossy hulls, chrome and glass look like they are sitting on water.
export function createBoatEnvironment(renderer, uniforms) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  const sky = createSky(uniforms);
  sky.scale.setScalar(0.02);
  scene.add(sky);
  const sea = new THREE.Mesh(
    new THREE.SphereGeometry(60, 48, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { ...uniforms, uSeaFar: { value: new THREE.Color('#1fb3cf') }, uSeaNear: { value: new THREE.Color('#0b5f95') } },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSeaFar;
        uniform vec3 uSeaNear;
        varying vec3 vDir;
        ${SKY_PARS}
        void main() {
          vec3 d = normalize(vDir);
          vec3 sea = mix(uSeaFar, uSeaNear, smoothstep(0.0, -0.45, d.y));
          vec3 mirrored = skyGradient(vec3(d.x, -d.y, d.z));
          float fres = 1.0 - smoothstep(0.0, -0.16, d.y);
          gl_FragColor = vec4(mix(sea, mirrored, 0.25 + 0.6 * fres), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }),
  );
  sea.renderOrder = -5;
  scene.add(sea);
  const rt = pmrem.fromScene(scene, 0.03, 0.1, 500);
  sky.geometry.dispose();
  sky.material.dispose();
  sea.geometry.dispose();
  sea.material.dispose();
  pmrem.dispose();
  return rt.texture;
}
