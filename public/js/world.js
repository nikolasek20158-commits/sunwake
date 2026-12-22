// Builds a map (islands, props, race course, ramps, coins) and answers physics questions about it.
import * as THREE from 'three';
import { Water, waveState, sampleWater } from './water.js';
import { SKY_PRESETS, makeSkyUniforms, createSky, createLights, createEnvironment, createBoatEnvironment } from './sky.js';
import * as M from './models.js';
import { Track } from './race.js';
import { mulberry32, smoothstep, clamp } from './util.js';
import { look } from './look.js';

const _ws = {};
const _m4 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();

export class World {
  constructor(renderer, scene) {
    this.renderer = renderer;
    this.scene = scene;
    const p = (this.preset = SKY_PRESETS.sunset);
    this.skyUniforms = makeSkyUniforms(p);
    this.sky = createSky(this.skyUniforms);
    scene.add(this.sky);
    const [hemi, sun] = createLights(p);
    scene.add(hemi, sun);
    this.lights = [hemi, sun];
    scene.fog = new THREE.Fog(p.fog, p.fogNear, p.fogFar);
    scene.background = new THREE.Color(p.horizon);
    scene.environment = createEnvironment(renderer, this.skyUniforms);
    this.boatEnv = createBoatEnvironment(renderer, this.skyUniforms);
    M.setBoatEnvironment(this.boatEnv);
    this.water = new Water(this.skyUniforms, p);
    scene.add(this.water.mesh);
    this.sunDir = this.skyUniforms.uSunDir.value;
    this.map = null;
    this.root = null;
    this.islands = [];
    this.ramps = [];
    // ramps are wet and slick: slow boats still ride over them, and a boat that stalls on one slides back into the water
    this.rampMu = 0.22;
    this.mu = null; // friction of the surface the last contact() hit (null = the physics default)
    this.colliders = [];
    this.buoys = null;
    this.coins = null;
    this.gates = [];
    this.track = null;
    this.islandMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0 });
    this.propMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.85, metalness: 0 });
    this.leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.8, side: THREE.DoubleSide });
    this.palmGeos = [11, 23, 37].map((s) => M.palmGeometries(s));
    this.rockGeos = [5, 9, 13].map((s) => M.rockGeometry(s));
    this.buoyGeo = M.buoyGeometry();
    this.coinGeo = M.coinGeometry();
  }

  clear() {
    if (this.root) {
      this.scene.remove(this.root);
      const keep = [this.islandMat, this.propMat, this.leafMat];
      this.root.traverse((o) => {
        if (o.isInstancedMesh) o.dispose();
        if (o.geometry && !this.isShared(o.geometry) && !o.geometry.userData.keep) o.geometry.dispose();
        if (o.material) for (const m of [].concat(o.material)) if (!keep.includes(m) && !m.userData.keep) m.dispose();
      });
    }
    this.root = null;
    this.islands = [];
    this.ramps = [];
    this.colliders = [];
    this.buoys = null;
    this.coins = null;
    this.gates = [];
    this.track = null;
    this.lighthouses = [];
  }

  isShared(g) {
    return g === this.buoyGeo || g === this.coinGeo || this.rockGeos.includes(g) || this.palmGeos.some((p) => p.trunk === g || p.leaves === g);
  }

  /** Show or hide the normal sky, sea and lights (the HYPER REALISTIC graphics bring their own). */
  classicParts(on) {
    this.sky.visible = this.water.mesh.visible = on;
    for (const l of this.lights) l.visible = on;
    if (on) M.setBoatEnvironment(this.boatEnv);
  }

  /** Build the same map again after the look changed. Collected coins and pushed buoys stay as they are. */
  rebuild() {
    const map = this.map, coins = this.coins && this.coins.list, b = this.buoys;
    if (!map) return;
    this.map = null;
    this.load(map);
    if (coins && this.coins) this.coins.list.forEach((c, i) => { c.taken = coins[i].taken; });
    if (b && this.buoys) for (const k of ['ox', 'oz', 'vx', 'vz']) this.buoys[k].set(b[k]);
  }

  load(map) {
    if (this.map === map) return;
    this.clear();
    this.map = map;
    waveState.scale = map.waveScale;
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.lighthouses = [];
    const seedBase = map.kind === 'race' ? 1000 : 60000;

    this.islands = map.islands.map((d, i) => {
      const r = mulberry32(seedBase + i * 7919);
      const isl = {
        ...d, n1: 0.06 + r() * 0.1, n2: 0.03 + r() * 0.06, n3: 0.04 + r() * 0.08,
        p1: r() * 6.28, p2: r() * 6.28, p3: r() * 6.28, bump: r() * 100, seed: seedBase + i * 31,
      };
      isl.maxR = isl.r * (1 + isl.n1 + isl.n2 + isl.n3);
      return isl;
    });
    this.water.setIslands(this.islands.map((i) => ({ x: i.x, z: i.z, r: i.r })));
    if (!look.hyper) for (const isl of this.islands) this.root.add(this.islandMesh(isl));
    const spots = this.decorate();

    if (!look.hyper) for (const m of map.mountains || []) {
      const mesh = new THREE.Mesh(M.mountainGeometry(Math.round(m.x * 3 + m.z), m.r, m.h), this.propMat);
      mesh.position.set(m.x, 0, m.z);
      this.root.add(mesh);
    }

    if (map.track) this.buildRaceCourse(map);
    for (const r of map.ramps || []) this.addRamp(r);
    if (map.coins) this.buildCoins(map.coins);
    if (look.hyper) look.hyper.worldLoaded(this.root, this, spots);
  }

  /* ---------------------------------------------------------- islands */

  radiusAt(isl, a) {
    return isl.r * (1 + isl.n1 * Math.sin(3 * a + isl.p1) + isl.n2 * Math.sin(5 * a + isl.p2) + isl.n3 * Math.sin(2 * a + isl.p3));
  }

  islandHeight(isl, x, z) {
    const dx = x - isl.x, dz = z - isl.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    const rr = this.radiusAt(isl, Math.atan2(dz, dx));
    const t = d / rr;
    if (t >= 1) return Math.max(-16, -(d - rr) * 0.3);
    const beach = isl.rocky ? 0.5 : 1.2;
    const shape = isl.rocky ? 0.8 : 1.25;
    let h = beach * smoothstep(1.0, 0.8, t) + (isl.h - beach) * Math.pow(smoothstep(0.84, 0.0, t), shape);
    h += Math.sin(x * 0.11 + isl.bump) * Math.sin(z * 0.13 + isl.bump * 1.3) * isl.h * 0.07 * smoothstep(0.9, 0.4, t);
    return h;
  }

  groundAt(x, z) {
    let h = -50;
    for (const isl of this.islands) {
      const lim = isl.maxR + 50;
      if (Math.abs(x - isl.x) > lim || Math.abs(z - isl.z) > lim) continue;
      const v = this.islandHeight(isl, x, z);
      if (v > h) h = v;
    }
    return h;
  }

  islandMesh(isl) {
    const segs = clamp(Math.round(isl.r * 0.75), 22, 72);
    const rings = [0, 0.12, 0.25, 0.38, 0.5, 0.62, 0.72, 0.8, 0.87, 0.93, 0.97, 1.0, 1.04, 1.1, 1.2, 1.36];
    const V = rings.map((t) => {
      const row = [];
      for (let k = 0; k < segs; k++) {
        const a = (k / segs) * Math.PI * 2;
        const d = t * this.radiusAt(isl, a);
        const x = isl.x + Math.cos(a) * d, z = isl.z + Math.sin(a) * d;
        row.push(new THREE.Vector3(x, this.islandHeight(isl, x, z), z));
      }
      return row;
    });
    const rnd = mulberry32(isl.seed);
    const pos = [], col = [];
    const C = {
      wet: new THREE.Color('#c9b07a'), sand: new THREE.Color('#f3dca5'), sand2: new THREE.Color('#ead09a'),
      grass: new THREE.Color('#5db65a'), grass2: new THREE.Color('#4aa14e'), rock: new THREE.Color('#8f8a9b'), rock2: new THREE.Color('#a39dab'),
    };
    const ab = new THREE.Vector3(), ac = new THREE.Vector3(), n = new THREE.Vector3();
    const tri = (a, b, c) => {
      ab.subVectors(b, a); ac.subVectors(c, a); n.crossVectors(ab, ac).normalize();
      const y = (a.y + b.y + c.y) / 3;
      let cc;
      if (y < -0.35) cc = C.wet;
      else if (y < (isl.rocky ? 0.9 : 1.7)) cc = rnd() < 0.5 ? C.sand : C.sand2;
      else if (isl.rocky || Math.abs(n.y) < 0.74) cc = rnd() < 0.5 ? C.rock : C.rock2;
      else cc = rnd() < 0.55 ? C.grass : C.grass2;
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      for (let i = 0; i < 3; i++) col.push(cc.r, cc.g, cc.b);
    };
    for (let j = 0; j < rings.length - 1; j++) {
      for (let k = 0; k < segs; k++) {
        const k2 = (k + 1) % segs;
        const a = V[j][k], b = V[j][k2], c = V[j + 1][k2], d = V[j + 1][k];
        if (j === 0) tri(a, c, d);
        else { tri(a, b, c); tri(a, c, d); }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, this.islandMat);
  }

  /** Where props come from: the normal models, or the realistic ones. */
  get kit() { return look.hyper ? look.hyper.props : M; }

  decorate() {
    const palms = [[], [], []];
    const rocks = [[], [], []];
    const placeOn = (isl, rnd, t0, t1) => {
      const a = rnd() * Math.PI * 2;
      const t = t0 + rnd() * (t1 - t0);
      const d = t * this.radiusAt(isl, a);
      const x = isl.x + Math.cos(a) * d, z = isl.z + Math.sin(a) * d;
      return { x, z, a, t, y: this.islandHeight(isl, x, z) };
    };
    for (const isl of this.islands) {
      const rnd = mulberry32(isl.seed + 5);
      for (let i = 0; i < (isl.palms || 0); i++) {
        const p = placeOn(isl, rnd, 0.35, 0.9);
        const s = 0.75 + rnd() * 0.5;
        _q.setFromEuler(_e.set((rnd() - 0.5) * 0.12, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.12));
        palms[i % 3].push(new THREE.Matrix4().compose(_v.set(p.x, p.y - 0.2, p.z), _q, _s.set(s, s, s)));
      }
      for (let i = 0; i < (isl.rocks || 0); i++) {
        const inWater = !isl.lighthouse && rnd() < 0.3;
        const p = inWater ? placeOn(isl, rnd, 1.02, 1.1) : placeOn(isl, rnd, 0.15, 0.95);
        const s = (isl.rocky ? 2.2 : 1.2) + rnd() * (isl.rocky ? 3 : 2.2);
        _q.setFromEuler(_e.set(rnd(), rnd() * 6, rnd()));
        const y = inWater ? -0.6 : p.y;
        rocks[i % 3].push(new THREE.Matrix4().compose(_v.set(p.x, y, p.z), _q, _s.set(s, s * (0.7 + rnd() * 0.6), s)));
        if (inWater) this.colliders.push({ x: p.x, z: p.z, r: s * 0.85, kind: 'rock' });
      }
      for (let i = 0; i < (isl.huts || 0); i++) {
        const p = placeOn(isl, rnd, 0.55, 0.7);
        const hut = this.kit.createHut(isl.seed + i);
        hut.position.set(p.x, p.y - 0.2, p.z);
        hut.rotation.y = -p.a + Math.PI / 2;
        this.root.add(hut);
      }
      if (isl.lighthouse) {
        const lh = this.kit.createLighthouse();
        lh.position.set(isl.x, this.islandHeight(isl, isl.x, isl.z) - 0.3, isl.z);
        lh.rotation.y = 2.4;
        this.root.add(lh);
        this.lighthouses.push(lh);
      }
      if (isl.dock) {
        const dock = this.kit.createDock(30);
        const a = 0.15;
        const d = this.radiusAt(isl, a) * 0.92;
        dock.position.set(isl.x + Math.cos(a) * d, 0, isl.z + Math.sin(a) * d);
        dock.rotation.y = Math.PI / 2 - a;
        this.root.add(dock);
      }
    }
    if (look.hyper) return { palms, rocks }; // it brings its own palms and boulders to the same places
    for (let v = 0; v < 3; v++) {
      if (palms[v].length) {
        const tm = new THREE.InstancedMesh(this.palmGeos[v].trunk, this.propMat, palms[v].length);
        const lm = new THREE.InstancedMesh(this.palmGeos[v].leaves, this.leafMat, palms[v].length);
        palms[v].forEach((m, i) => { tm.setMatrixAt(i, m); lm.setMatrixAt(i, m); });
        tm.computeBoundingSphere(); lm.computeBoundingSphere();
        this.root.add(tm, lm);
      }
      if (rocks[v].length) {
        const rm = new THREE.InstancedMesh(this.rockGeos[v], this.propMat, rocks[v].length);
        rocks[v].forEach((m, i) => rm.setMatrixAt(i, m));
        rm.computeBoundingSphere();
        this.root.add(rm);
      }
    }
  }

  /* ---------------------------------------------------------- race course */

  buildRaceCourse(map) {
    const T = (this.track = new Track(map.track));
    const half = T.width / 2;
    for (const isl of this.islands) {
      for (let s = 0; s < T.length; s += 4) {
        const p = T.sample(s, {});
        if (Math.hypot(p.x - isl.x, p.z - isl.z) < isl.maxR + half + 8) { console.warn('Island too close to track', isl.x, isl.z); break; }
      }
    }
    const G = map.track.gates;
    const gap = T.length / G;
    this.gateObjs = [];
    for (let i = 0; i < G; i++) {
      const p = T.sample(T.startS + i * gap, {});
      const rotY = Math.atan2(-p.rz, p.rx);
      if (i === 0) {
        const arch = this.kit.createStartArch(T.width + 2);
        arch.position.set(p.x, 0, p.z);
        arch.rotation.y = rotY;
        this.root.add(arch);
        for (const sx of [-1, 1]) this.colliders.push({ x: p.x + (p.rx * sx * (T.width + 3)) / 2, z: p.z + (p.rz * sx * (T.width + 3)) / 2, r: 1.6, kind: 'post' });
        this.gateObjs.push(null);
        continue;
      }
      const gate = this.kit.createGate(T.width + 2);
      gate.position.set(p.x, 0, p.z);
      gate.rotation.y = rotY;
      this.root.add(gate);
      this.gateObjs.push(gate);
      for (const sx of [-1, 1]) this.colliders.push({ x: p.x + (p.rx * sx * (T.width + 2)) / 2, z: p.z + (p.rz * sx * (T.width + 2)) / 2, r: 0.95, kind: 'post' });
    }
    // buoys along both edges
    const list = [];
    const step = 16;
    let n = 0;
    for (let s = 0; s < T.length; s += step) {
      const nearGate = this.gateObjs.some((g, i) => {
        let d = Math.abs(T.wrap(s - (T.startS + i * gap)));
        d = Math.min(d, T.length - d);
        return d < 9;
      });
      if (nearGate) continue;
      const p = T.sample(s, {});
      for (const sx of [-1, 1]) {
        list.push({ x: p.x + p.rx * sx * (half + 1.5), z: p.z + p.rz * sx * (half + 1.5), red: (n + (sx > 0 ? 1 : 0)) % 2 === 0 });
      }
      n++;
    }
    this.buildBuoys(list);
    // chevron signs on the outside of sharp turns
    let last = -999;
    for (let s = 0; s < T.length; s += 6) {
      const k = T.curvature(s);
      if (Math.abs(k) < 1 / 75 || s - last < 34) continue;
      last = s;
      const p = T.sample(s, {});
      const outside = k < 0 ? -1 : 1; // right turn -> sign on the left (outside)
      const sign = this.kit.createChevronSign(k > 0);
      const x = p.x + p.rx * outside * (half + 7), z = p.z + p.rz * outside * (half + 7);
      sign.position.set(x, 0, z);
      sign.rotation.y = Math.atan2(-p.tx, -p.tz);
      this.root.add(sign);
      this.colliders.push({ x, z, r: 0.9, kind: 'post' });
    }
  }

  setGateState(i, state) {
    const g = this.gateObjs && this.gateObjs[i];
    if (!g) return;
    const { barMat, haloMat } = g.userData;
    if (state === 'next') { barMat.color.set('#7ff3ff'); haloMat.opacity = 0.45; }
    else if (state === 'after') { barMat.color.set('#2aa8d6'); haloMat.opacity = 0.18; }
    else { barMat.color.set('#1b5f86'); haloMat.opacity = 0.06; }
    g.userData.state = state;
  }

  /* ---------------------------------------------------------- buoys */

  buildBuoys(list) {
    const N = list.length;
    const mesh = look.hyper ? look.hyper.props.buoys(N) : new THREE.InstancedMesh(this.buoyGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, flatShading: true }), N);
    const red = new THREE.Color('#e8322d'), white = new THREE.Color('#f6f4ef');
    const b = {
      mesh, n: N, ax: new Float32Array(N), az: new Float32Array(N), ox: new Float32Array(N), oz: new Float32Array(N),
      vx: new Float32Array(N), vz: new Float32Array(N), grid: new Map(),
    };
    list.forEach((p, i) => {
      b.ax[i] = p.x; b.az[i] = p.z;
      mesh.setColorAt(i, p.red ? red : white);
      const key = `${Math.floor(p.x / 20)},${Math.floor(p.z / 20)}`;
      if (!b.grid.has(key)) b.grid.set(key, []);
      b.grid.get(key).push(i);
    });
    mesh.frustumCulled = false;
    this.root.add(mesh);
    this.buoys = b;
  }

  nearbyBuoys(x, z, out, rad = 20) {
    out.length = 0;
    const b = this.buoys;
    if (!b) return out;
    const cx = Math.floor(x / 20), cz = Math.floor(z / 20);
    const k = Math.max(1, Math.ceil(rad / 20));
    for (let i = -k; i <= k; i++) for (let j = -k; j <= k; j++) {
      const l = b.grid.get(`${cx + i},${cz + j}`);
      if (l) out.push(...l);
    }
    return out;
  }

  updateBuoys(t, dt) {
    const b = this.buoys;
    if (!b) return;
    for (let i = 0; i < b.n; i++) {
      b.vx[i] += (-4 * b.ox[i] - 1.8 * b.vx[i]) * dt;
      b.vz[i] += (-4 * b.oz[i] - 1.8 * b.vz[i]) * dt;
      b.ox[i] += b.vx[i] * dt;
      b.oz[i] += b.vz[i] * dt;
      const x = b.ax[i] + b.ox[i], z = b.az[i] + b.oz[i];
      sampleWater(x, z, t, _ws);
      _q.setFromEuler(_e.set(_ws.gz * 0.8 + b.vz[i] * 0.05, i * 1.7, -_ws.gx * 0.8 - b.vx[i] * 0.05));
      _m4.compose(_v.set(x, _ws.h - 0.35, z), _q, _s.set(1, 1, 1));
      b.mesh.setMatrixAt(i, _m4);
    }
    b.mesh.instanceMatrix.needsUpdate = true;
  }

  /* ---------------------------------------------------------- ramps */

  addRamp(def) {
    let x = def.x, z = def.z, yaw = def.yaw;
    if (def.s != null && this.track) {
      const p = this.track.sample(this.track.startS + def.s, {});
      x = p.x + p.rx * def.lat;
      z = p.z + p.rz * def.lat;
      yaw = Math.atan2(p.tx, p.tz);
    }
    const mesh = this.kit.createRamp(def.w, def.len, def.h);
    mesh.position.set(x, 0, z);
    mesh.rotation.y = yaw;
    this.root.add(mesh);
    const y0 = -0.7;
    const A = Math.atan2(def.h - y0, def.len);
    this.ramps.push({
      x, z, yaw, w: def.w, len: def.len, h: def.h, y0,
      cy: Math.cos(yaw), sy: Math.sin(yaw), cosA: Math.cos(A), sinA: Math.sin(A),
      cx: x + Math.sin(yaw) * def.len / 2, cz: z + Math.cos(yaw) * def.len / 2, rad: Math.hypot(def.w / 2, def.len / 2) + 3,
    });
  }

  /* ---------------------------------------------------------- coins */

  buildCoins(list) {
    const mesh = look.hyper ? look.hyper.props.coins(list.length)
      : new THREE.InstancedMesh(this.coinGeo, new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.75, roughness: 0.25, emissive: '#7a5200', emissiveIntensity: 0.55, flatShading: true }), list.length);
    mesh.frustumCulled = false;
    this.root.add(mesh);
    this.coins = { mesh, list: list.map((c) => ({ ...c, taken: 0 })) };
  }

  updateCoins(t) {
    const c = this.coins;
    if (!c) return;
    const now = performance.now();
    c.list.forEach((coin, i) => {
      if (coin.taken && now > coin.taken) coin.taken = 0;
      const base = coin.air ? coin.y : sampleWater(coin.x, coin.z, t, _ws).h + coin.y;
      coin.cy = base + Math.sin(t * 2 + i) * 0.25;
      const s = coin.taken ? 0.0001 : 1.3;
      _q.setFromEuler(_e.set(0, t * 2.2 + i, 0));
      _m4.compose(_v.set(coin.x, coin.cy, coin.z), _q, _s.set(s, s, s));
      c.mesh.setMatrixAt(i, _m4);
    });
    c.mesh.instanceMatrix.needsUpdate = true;
  }

  /* ---------------------------------------------------------- physics queries */

  /** Penetration of a world point into solid ground (islands / ramps). Writes the push-out normal to n. */
  contact(P, n) {
    let best = 0;
    this.mu = null;
    const h = this.groundAt(P.x, P.z);
    if (h > P.y) {
      const e = 0.6;
      const hx = this.groundAt(P.x + e, P.z) - this.groundAt(P.x - e, P.z);
      const hz = this.groundAt(P.x, P.z + e) - this.groundAt(P.x, P.z - e);
      n.set(-hx / (2 * e), 1, -hz / (2 * e)).normalize();
      best = (h - P.y) * n.y;
    }
    for (const r of this.ramps) {
      const dx = P.x - r.x, dz = P.z - r.z;
      if (Math.abs(P.x - r.cx) > r.rad || Math.abs(P.z - r.cz) > r.rad) continue;
      const u = dx * r.cy - dz * r.sy;
      const v = dx * r.sy + dz * r.cy;
      if (Math.abs(u) > r.w / 2 || v < 0 || v > r.len) continue;
      const ys = r.y0 + ((r.h - r.y0) * v) / r.len;
      if (P.y >= ys || P.y < r.y0 - 0.5) continue;
      const top = (ys - P.y) * r.cosA;
      const back = r.len - v;
      const side = r.w / 2 - Math.abs(u);
      let pen, nx, ny, nz;
      if (top <= back && top <= side) { pen = top; nx = -r.sinA * r.sy; ny = r.cosA; nz = -r.sinA * r.cy; }
      else if (back <= side) { pen = back; nx = r.sy; ny = 0; nz = r.cy; }
      else { const sg = Math.sign(u) || 1; pen = side; nx = sg * r.cy; ny = 0; nz = -sg * r.sy; }
      if (pen > best) { best = pen; n.set(nx, ny, nz); this.mu = this.rampMu; }
    }
    return best;
  }

  /** True when (x, z) is close to an island or ramp (so contact tests are worth doing). */
  /** pad = how far the boat reaches from its centre (big boats touch land from further away). */
  nearSolid(x, z, pad = 0) {
    const extra = Math.max(0, pad - 4);
    for (const isl of this.islands) {
      const lim = isl.maxR + 14 + extra;
      const dx = x - isl.x, dz = z - isl.z;
      if (dx * dx + dz * dz < lim * lim) return true;
    }
    for (const r of this.ramps) if (Math.abs(x - r.cx) < r.rad + 6 + extra && Math.abs(z - r.cz) < r.rad + 6 + extra) return true;
    return false;
  }

  /** t = wave time, clock = steady clock for clouds and the lighthouse. */
  update(t, dt, camera, clock = t) {
    this.skyUniforms.uTime.value = clock % 20000;
    this.water.update(camera, t);
    this.sky.position.copy(camera.position);
    this.updateBuoys(t, dt);
    this.updateCoins(t);
    for (const lh of this.lighthouses || []) lh.userData.beam.rotation.y = clock * 0.6;
  }
}
