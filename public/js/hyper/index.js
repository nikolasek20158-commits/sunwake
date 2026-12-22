// HYPER REALISTIC graphics. Loaded only when a player switches it on (SETTINGS → GRAPHICS).
// It swaps the look of everything (sky, sea, land, boats, effects, camera) and draws the frame in its own way:
// sun shadows → the sea's mirror image → everything solid → the sea and glass over that → camera effects.
// The game underneath (physics, waves, races, multiplayer) does not change at all.
import * as THREE from 'three';
import { look } from '../look.js';
import { setBoatEnvironment, createBoatModel } from '../models.js';
import { Gpu, target, pass, NOISE } from './gpu.js';
import { Atmosphere, SKY } from './atmos.js';
import { H, COMMON, hyperize } from './glsl.js';
import { SunShadow, LAYER } from './shadow.js';
import { Post } from './post.js';
import { Ocean } from './ocean.js';
import { Land } from './land.js';
import { Props } from './props.js';
import { Boats } from './boats.js';
import { Fx } from './fx.js';
import { BOATS } from '../catalog.js';

export const SUN_DIR = new THREE.Vector3(-0.13, 0.142, -1).normalize();

/** How much to do on this device: phones get smaller pictures of the same things. */
export function tierOf() {
  let force = null;
  try { force = localStorage.getItem('sw_hyper_tier'); } catch { /* private browsing */ }
  const small = force ? force === 'phone' : Math.min(screen.width, screen.height) < 600 || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 2 && /Mac/.test(navigator.platform));
  return small
    ? { name: 'phone', width: 3072, height: 576, passes: 2, noise: 64, samples: 2, shadowW: 2048, shadowH: 768, shadowR: 75, farW: 2048, farH: 512, env: 256, mirror: 0.5, tex: 512, plants: 0.4 }
    : { name: 'full', width: 6144, height: 1024, passes: 3, noise: 128, samples: 4, shadowW: 4096, shadowH: 1536, shadowR: 105, farW: 4096, farH: 1024, env: 512, mirror: 0.5, tex: 1024, plants: 1 };
}

export class Hyper {
  constructor({ renderer, scene, camera, world, game }) {
    Object.assign(this, { renderer, scene, camera, world, game });
    this.q = tierOf();
    this.on = false;
    this.scale = 1;
    this.w = this.h = 0;
    this.main = null;
    this.clock = 0;
    this.cut = true;
  }

  /** Everything slow happens here, once. progress(0..1, text) */
  async prepare(progress = () => {}) {
    const { renderer: r, q } = this;
    this.gpu = new Gpu(r);
    this.noise = target(256, 256, { wrap: THREE.RepeatWrapping, mips: true });
    this.noise.texture.anisotropy = 4;
    const nm = pass(`${NOISE} void main() { vec2 p = vUv * 64.0, k = vec2(64.0); o = vec4(vn(p, k, 1.0), vn(p, k, 2.0), vn(p, k, 3.0), vn(p, k, 4.0)); }`);
    this.gpu.draw(nm, this.noise);
    nm.dispose();
    H.uN.value = this.noise.texture;
    this.atmos = new Atmosphere(this.gpu, SUN_DIR, q);
    await this.atmos.build((p) => progress(p * 0.45, 'Growing the clouds…'));
    H.uSun.value.copy(SUN_DIR);
    H.uSkyLut.value = this.atmos.uniforms.uSkyLut.value;
    H.uClouds.value = this.atmos.uniforms.uClouds.value;
    H.uSunCol.value.copy(this.atmos.sunColor());
    this.light = this.atmos.measure();
    H.uAmb.value.copy(this.light.irradiance);
    this.light.cube.forEach((c, i) => H.uCub.value[i].copy(c));
    progress(0.46, 'Lighting the sky…');
    await this.gpu.rest();
    this.env = this.makeEnvironment();
    this.shadow = new SunShadow(r, SUN_DIR, q);
    this.post = new Post(this.gpu, q);
    progress(0.55, 'Filling the ocean…');
    await this.gpu.rest();
    this.ocean = new Ocean(this.gpu, q);
    this.fx = new Fx(this.gpu, q, this.ocean);
    progress(0.7, 'Growing palms…');
    await this.gpu.rest();
    this.land = new Land(this.gpu, q);
    progress(0.85, 'Building the race course…');
    await this.gpu.rest();
    this.props = new Props(this.gpu, q);
    this.boats = new Boats(this.gpu, q);
    this.gpu.r.setRenderTarget(null);
    this.sky = this.makeSky();
    progress(1, 'Almost there…');
  }

  /* ---------------------------------------------------------- sky and light */

  makeSky() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const m = new THREE.ShaderMaterial({
      uniforms: H, depthWrite: false, depthTest: true, fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vec4 p = inverse(projectionMatrix) * vec4(position.xy, 1.0, 1.0);
          vDir = transpose(mat3(viewMatrix)) * (p.xyz / p.w);
          gl_Position = vec4(position.xy, 1.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${COMMON}
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          vec3 c;
          if (d.y > 0.0) {
            c = skyRad(d, 0.0);
            float s = dot(d, uSun), clear = textureLod(uClouds, panoUv(d) + vec2(uCloudRot, 0.0), 0.0).a;
            float r = acos(clamp(s, -1.0, 1.0)) / 0.0062;       // the sun's disc, darker towards its edge
            float disc = (1.0 - smoothstep(0.9, 1.05, r)) * (0.45 + 0.55 * sqrt(max(1.0 - r * r * 0.9, 0.0)));
            c += uSunCol * 34.0 * disc * clear * clear;
          } else c = hazeCol(d);
          gl_FragColor = vec4(enc(c), 1.0);
        }`,
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1000; // last of the solid things, so only the open sky is drawn
    return mesh;
  }

  /** What shiny things reflect: the sky, and the sea below the horizon with the sun's path on it. */
  makeEnvironment() {
    const r = this.renderer, scene = new THREE.Scene();
    const mat = new THREE.ShaderMaterial({
      uniforms: H, side: THREE.BackSide, depthWrite: false, toneMapped: false,
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: /* glsl */ `
        ${COMMON}
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir), c;
          if (d.y > 0.0) c = skyRad(d, 0.0);
          else {
            float f = 0.02 + 0.98 * pow(1.0 - min(-d.y * 1.05 + 0.10, 1.0), 5.0);
            vec3 up = normalize(vec3(d.x, -d.y + 0.10, d.z));
            c = skyRad(up, 3.0) * f + vec3(0.012, 0.075, 0.095) * uAmb;
            // the sun's glitter, spread out by the waves
            vec2 az = normalize(d.xz + 1e-5), sz = normalize(uSun.xz);
            float side = acos(clamp(dot(az, sz), -1.0, 1.0));
            c += uSunCol * f * 2.4 * exp(-side * side * 26.0) * exp(-pow((d.y + 0.14) * 3.4, 2.0));
            c = mix(c, hazeCol(d), exp(d.y * 60.0));
          }
          gl_FragColor = vec4(min(c, vec3(40.0)), 1.0);
        }`,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 64, 48), mat);
    scene.add(dome);
    const pm = new THREE.PMREMGenerator(r);
    const size = this.q.env, set = pm._setSize.bind(pm);
    pm._setSize = () => set(size);
    const tone = r.toneMapping;
    r.toneMapping = THREE.NoToneMapping;
    const rt = pm.fromScene(scene, 0, 0.1, 100);
    r.toneMapping = tone;
    dome.geometry.dispose();
    mat.dispose();
    pm.dispose();
    this.envRT = rt;
    return rt.texture;
  }

  /* ---------------------------------------------------------- switching on and off */

  enable() {
    if (this.on) return;
    this.on = true;
    look.hyper = this;
    const { scene, world, game } = this;
    this.saved = { background: scene.background, environment: scene.environment, fog: scene.fog };
    scene.background = null;
    scene.environment = this.env;
    scene.fog = null;
    setBoatEnvironment(this.env);
    world.classicParts(false);
    scene.add(this.sky, this.ocean.mesh, this.land.root, this.fx.root);
    game.spray.clear();
    world.rebuild();
    game.relook();
    this.cut = true;
    this.shadow.dirty = true;
  }

  disable() {
    if (!this.on) return;
    this.on = false;
    look.hyper = null;
    const { scene, world, game } = this;
    Object.assign(scene, this.saved);
    scene.remove(this.sky, this.ocean.mesh, this.land.root, this.fx.root);
    this.land.clear();
    this.fx.clear();
    world.classicParts(true);
    world.rebuild();
    game.relook();
    this.free();
  }

  free() {
    if (this.main) { this.main.depthTexture.dispose(); this.main.dispose(); this.main = null; }
    this.post.free();
    this.post.w = this.post.h = 0;
    this.ocean.free();
    this.w = this.h = 0;
  }

  dispose() {
    this.disable();
    this.free();
    this.post.dispose();
    this.shadow.dispose();
    this.ocean.dispose();
    this.land.dispose();
    this.props.dispose();
    this.boats.dispose();
    this.fx.dispose();
    for (const m of this.warm || []) if (!m.userData.shared) m.dispose();
    this.warm = null;
    this.atmos.dispose();
    this.envRT.dispose();
    this.noise.dispose();
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.gpu.dispose();
  }

  /** Get every shader ready before the picture is shown, so nothing freezes later. */
  async ready(progress = () => {}) {
    const { renderer: r, scene, camera } = this;
    this.hold = true; // nothing is drawn meanwhile
    try {
      this.resize();
      // build every boat once: their shaders and soft shadows are ready before one drives into view
      const box = new THREE.Group();
      box.visible = false;
      if (!this.warm) for (let i = 0; i < BOATS.length; i++) {
        progress((i / BOATS.length) * 0.6, 'Polishing the boats…');
        const m = createBoatModel(BOATS[i], { number: 7 });
        this.boats.measure(m);
        box.add(m);
        await this.gpu.rest();
      }
      progress(0.6, 'Preparing the light…');
      scene.add(box);
      r.setRenderTarget(this.main);
      const todo = r.compile(scene, camera), all = todo.size, t0 = performance.now();
      r.setRenderTarget(null);
      // the browser builds the shaders in the background. (A friend may start a race just now: that throws the old map's materials away.)
      while (todo.size && performance.now() - t0 < 45000) {
        for (const m of todo) { const p = r.properties.get(m).currentProgram; if (!p || p.isReady()) todo.delete(m); }
        progress(0.6 + 0.4 * (1 - todo.size / all));
        await new Promise((ok) => setTimeout(ok, 15));
      }
      scene.remove(box);
      if (!this.warm) {
        this.warm = [];
        box.traverse((o) => { if (o.geometry && !o.isSprite) o.geometry.dispose(); if (o.material) this.warm.push(...[].concat(o.material)); });
      }
      progress(1, 'Here we go!');
    } finally {
      this.hold = false;
    }
  }

  /* ---------------------------------------------------------- dressing things up */

  /** Give any object the hyper materials and put its parts in the right drawing steps. */
  dress(root, { still = false, mirror = true, mask = 1 } = {}) {
    root.traverse((o) => {
      if (!o.material || o.userData.own) return;
      const mats = [].concat(o.material);
      for (const m of mats) if (!m.isShaderMaterial) hyperize(m, { mask });
      const m = mats[0], add = m.userData.hyper && m.blending === THREE.CustomBlending;
      const dry = m.colorWrite === false;
      if (dry) return;
      const after = o.isSprite || add || (m.transparent && !m.map);
      if (after) o.layers.set(LAYER.AFTER);
      else if (!m.transparent) {
        o.layers.enable(LAYER.SHADOW);
        if (still) o.layers.enable(LAYER.FAR);
      }
      if (mirror && !after) o.layers.enable(LAYER.MIRROR); // (glass and glows have no background in the mirror image)
    });
    return root;
  }

  boat(model, def) {
    this.boats.skin(model, def, this.ocean.uniforms.uScene);
    this.dress(model, { mask: 0 });
    if (this.q.name === 'phone') this.boats.lighten(model, def);
    this.fx.jets(model);
  }

  worldLoaded(root, world, spots) {
    this.dress(root, { still: true });
    this.land.build(world, spots);
    this.ocean.setMap(world);
    this.shadow.dirty = true;
    this.cut = true;
  }

  /* ---------------------------------------------------------- the frame */

  setScale(s) { this.scale = s; }

  resize() {
    const w = Math.max(16, Math.round(window.innerWidth * this.scale)), h = Math.max(16, Math.round(window.innerHeight * this.scale));
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    if (this.main) { this.main.depthTexture.dispose(); this.main.dispose(); }
    const rt = (this.main = target(w, h, { samples: this.q.samples, depthBuffer: true, stencilBuffer: true, resolveStencilBuffer: false, type: 'UNSIGNED_INT_2_10_10_10_REV', internalFormat: 'RGB10_A2' })); // 10 bits per colour: half the memory traffic
    rt.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedInt248Type);
    rt.depthTexture.format = THREE.DepthStencilFormat;
    this.post.resize(w, h);
    this.ocean.resize(w, h);
    this.ocean.uniforms.uScene.value = rt.texture;
    this.ocean.uniforms.uDepth.value = rt.depthTexture;
  }

  render(dt, tw, frozen = false) {
    if (this.hold) return;
    const sim = frozen ? 0 : dt;
    const { renderer: r, scene, camera } = this;
    this.resize();
    this.clock = (this.clock + dt) % 36000;
    H.uHT.value = this.clock;
    H.uTW.value = tw;
    if (!this.game.playing || this.game.paused || (this.beat = (this.beat | 0) + 1) % 4 === 0) this.atmos.refine(); // (only slow computers still have clouds to finish here)
    const auto = r.autoClear;
    r.autoClear = false;
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    scene.matrixWorldAutoUpdate = false;

    const near = this.boats.update(this.game, sim, camera);
    this.fx.update(sim, tw, this.game, camera);
    this.land.update(camera);
    this.props.arrange(camera, this.game.show);
    this.ocean.simulate(sim, tw, this.clock, this.game.nearBoats(), camera);
    this.shadow.update(scene, camera);
    this.shadow.boat(near);
    this.ocean.mirror(scene, camera);

    camera.layers.set(0);
    r.setRenderTarget(this.main);
    r.clear(true, true, true);
    r.render(scene, camera);
    camera.layers.set(LAYER.AFTER);
    r.render(scene, camera);
    camera.layers.set(0);

    this.post.render(this.main, camera, dt, { cut: this.cut, lens: this.fx.lens, blur: this.q.name === 'phone' ? 0.55 : 1 });
    this.cut = false;
    r.setRenderTarget(null);
    scene.matrixWorldAutoUpdate = true;
    r.autoClear = auto;
  }
}
