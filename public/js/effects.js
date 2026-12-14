// Water spray particles and foamy wake trails.
import * as THREE from 'three';
import { waterHeight, DRY_STENCIL } from './water.js';

const NOISE = /* glsl */ `
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}`;

export class Spray {
  constructor(scene, max = 3500) {
    this.max = max;
    this.n = 0;
    const A = () => new Float32Array(max);
    this.px = A(); this.py = A(); this.pz = A(); this.vx = A(); this.vy = A(); this.vz = A();
    this.age = A(); this.life = A(); this.size = A();
    this.pos = new Float32Array(max * 3);
    this.alpha = A();
    this.sz = A();
    const geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.sz, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos);
    geo.setAttribute('aAlpha', this.aAlpha);
    geo.setAttribute('aSize', this.aSize);
    geo.setDrawRange(0, 0);
    this.uniforms = { uScale: { value: 500 }, uColor: { value: new THREE.Color('#f4fbff') } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aAlpha; attribute float aSize; uniform float uScale; varying float vA;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = min(aSize * uScale / max(-mv.z, 0.1), 220.0);
          vA = aAlpha;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          if (d > 0.5) discard;
          gl_FragColor = vec4(uColor, smoothstep(0.5, 0.12, d) * vA);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    scene.add(this.points);
  }

  emit(x, y, z, vx, vy, vz, life, size) {
    let i = this.n;
    if (i >= this.max) i = Math.floor(Math.random() * this.max);
    else this.n++;
    this.px[i] = x; this.py[i] = y; this.pz[i] = z;
    this.vx[i] = vx; this.vy[i] = vy; this.vz[i] = vz;
    this.age[i] = 0; this.life[i] = life; this.size[i] = size;
  }

  update(dt, camera, renderer) {
    const h = renderer.domElement.height;
    this.uniforms.uScale.value = h / (2 * Math.tan((camera.fov * Math.PI) / 360));
    const drag = Math.exp(-1.3 * dt);
    let i = 0;
    while (i < this.n) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        const j = --this.n;
        this.px[i] = this.px[j]; this.py[i] = this.py[j]; this.pz[i] = this.pz[j];
        this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j]; this.vz[i] = this.vz[j];
        this.age[i] = this.age[j]; this.life[i] = this.life[j]; this.size[i] = this.size[j];
        continue;
      }
      this.vy[i] -= 9.0 * dt;
      this.vx[i] *= drag; this.vy[i] *= drag; this.vz[i] *= drag;
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
      const k = this.age[i] / this.life[i];
      this.pos[i * 3] = this.px[i]; this.pos[i * 3 + 1] = this.py[i]; this.pos[i * 3 + 2] = this.pz[i];
      this.alpha[i] = Math.pow(1 - k, 1.3) * 0.8;
      this.sz[i] = this.size[i] * (1 + k * 1.8);
      i++;
    }
    this.points.geometry.setDrawRange(0, this.n);
    this.aPos.needsUpdate = true;
    this.aAlpha.needsUpdate = true;
    this.aSize.needsUpdate = true;
  }

  clear() { this.n = 0; }
}

const WAKE_LIFE = 5.5;

export class Wake {
  constructor(scene, max = 90) {
    this.max = max;
    this.pts = [];
    this.scene = scene;
    this.pos = new Float32Array(max * 2 * 3);
    this.uv = new Float32Array(max * 2 * 2);
    this.alpha = new Float32Array(max * 2);
    const idx = [];
    for (let i = 0; i < max - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, c, b, b, c, d);
    }
    const geo = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aUv = new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage);
    this.aAlpha = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.aPos);
    geo.setAttribute('aUv', this.aUv);
    geo.setAttribute('aAlpha', this.aAlpha);
    geo.setIndex(idx);
    geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      ...DRY_STENCIL, // no wake foam inside open boats
      vertexShader: /* glsl */ `
        attribute vec2 aUv; attribute float aAlpha; varying vec2 vUv; varying float vA;
        void main() { vUv = aUv; vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; varying vec2 vUv; varying float vA;
        ${NOISE}
        void main() {
          float s = abs(vUv.x);
          float n = noise(vec2(vUv.x * 4.0, vUv.y * 0.35)) * 0.6 + noise(vec2(vUv.x * 11.0, vUv.y * 1.3)) * 0.4;
          float edge = smoothstep(0.45, 0.85, s) * (1.0 - smoothstep(0.9, 1.0, s));
          float mid = (1.0 - s) * 0.45;
          float a = clamp((edge * 0.95 + mid) * (0.55 + 0.7 * n) - 0.12, 0.0, 1.0) * vA;
          gl_FragColor = vec4(0.96, 0.99, 1.0, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    scene.add(this.mesh);
    this.dist = 0;
    this.last = null;
  }

  /** Called every frame with the stern position; drops a trail point every ~1.6 m when moving on the water. */
  track(x, z, dx, dz, width, strength, t) {
    if (this.last) {
      const d = Math.hypot(x - this.last.x, z - this.last.z);
      if (d < 1.6) return;
      this.dist += d;
    }
    const p = { x, z, dx, dz, w: width, k: strength, t, d: this.dist };
    this.last = p;
    this.pts.push(p);
    if (this.pts.length > this.max) this.pts.shift();
  }

  break() { this.last = null; if (this.pts.length) this.pts[this.pts.length - 1].k = 0; }

  /** t = steady clock (s), tw = wave time (s) */
  update(t, tw) {
    while (this.pts.length && t - this.pts[0].t > WAKE_LIFE) this.pts.shift();
    const n = this.pts.length;
    for (let i = 0; i < n; i++) {
      const p = this.pts[i];
      const age = t - p.t;
      const w = p.w * (1 + age * 0.9);
      const px = -p.dz * w * 0.5, pz = p.dx * w * 0.5;
      const y = waterHeight(p.x, p.z, tw) + 0.08;
      const a = i * 6;
      this.pos[a] = p.x - px; this.pos[a + 1] = y; this.pos[a + 2] = p.z - pz;
      this.pos[a + 3] = p.x + px; this.pos[a + 4] = y; this.pos[a + 5] = p.z + pz;
      this.uv[i * 4] = -1; this.uv[i * 4 + 1] = p.d;
      this.uv[i * 4 + 2] = 1; this.uv[i * 4 + 3] = p.d;
      const fade = p.k * Math.pow(1 - age / WAKE_LIFE, 1.5) * (i === n - 1 ? 0 : 1);
      this.alpha[i * 2] = this.alpha[i * 2 + 1] = fade;
    }
    this.mesh.geometry.setDrawRange(0, Math.max(0, (n - 1) * 6));
    this.aPos.needsUpdate = true;
    this.aUv.needsUpdate = true;
    this.aAlpha.needsUpdate = true;
    this.mat.uniforms.uTime.value = t;
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
