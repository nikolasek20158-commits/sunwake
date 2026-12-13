// Procedural low-poly models: boats, palms, rocks, buoys, gates, ramps, lighthouse...
import * as THREE from 'three';
import { mulberry32, lerp, smoothstep } from './util.js';

/* ------------------------------------------------------------ geometry helpers */

export function tint(geo, hex) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

export function mergeGeos(list) {
  const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const g of parts) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const g of parts) {
    const c = g.attributes.position.count;
    if (!g.attributes.normal) g.computeVertexNormals();
    pos.set(g.attributes.position.array.subarray(0, c * 3), o * 3);
    nor.set(g.attributes.normal.array.subarray(0, c * 3), o * 3);
    if (g.attributes.color && g.attributes.color.itemSize === 3) col.set(g.attributes.color.array.subarray(0, c * 3), o * 3);
    else col.fill(1, o * 3, (o + c) * 3);
    o += c;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

const mesh = (geo, mat, x = 0, y = 0, z = 0) => {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
};

/* ------------------------------------------------------------ canvas textures */

const texCache = new Map();
function canvasTex(key, w, h, draw) {
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  texCache.set(key, t);
  return t;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function numberTexture(num) {
  const s = String(num).padStart(2, '0');
  return canvasTex('num' + s, 128, 80, (ctx, w, h) => {
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, 4, 4, w - 8, h - 8, 14);
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#11151f';
    ctx.stroke();
    ctx.fillStyle = '#11151f';
    ctx.font = '900 54px "Arial Black", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s, w / 2, h / 2 + 3);
  });
}

function stripeTexture() {
  return canvasTex('stripes', 128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#ffc93c';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#1b1f2a';
    for (let i = -2; i < 6; i++) {
      ctx.beginPath();
      ctx.moveTo(i * 32, 0); ctx.lineTo(i * 32 + 16, 0); ctx.lineTo(i * 32 + 16 + h, h); ctx.lineTo(i * 32 + h, h);
      ctx.fill();
    }
  });
}

export function bannerTexture(text) {
  return canvasTex('banner' + text, 1024, 128, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#0d2a63'); g.addColorStop(1, '#071634');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // checker ends
    const sq = 16;
    for (let y = 0; y < h; y += sq) for (let x = 0; x < 96; x += sq) {
      ctx.fillStyle = ((x + y) / sq) % 2 ? '#ffffff' : '#11151f';
      ctx.fillRect(x, y, sq, sq);
      ctx.fillRect(w - 96 + x, y, sq, sq);
    }
    ctx.fillStyle = '#ffc93c';
    ctx.font = '400 92px Anton, Impact, "Arial Narrow", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, w / 2, h / 2 + 4);
  });
}

function chevronTexture() {
  return canvasTex('chev', 256, 96, (ctx, w, h) => {
    ctx.fillStyle = '#0a1f4a';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, w - 6, h - 6);
    ctx.fillStyle = '#38e1ff';
    for (let i = 0; i < 3; i++) {
      const x = 40 + i * 64;
      ctx.beginPath();
      ctx.moveTo(x, 18); ctx.lineTo(x + 34, h / 2); ctx.lineTo(x, h - 18); ctx.lineTo(x + 18, h - 18);
      ctx.lineTo(x + 52, h / 2); ctx.lineTo(x + 18, 18);
      ctx.closePath();
      ctx.fill();
    }
  });
}

/* ------------------------------------------------------------ boats */

// Lofted hull. Forward is -Z. Returns geometry with groups: 0 bottom, 1 lower band, 2 upper side, 3 deck, 4 transom.
function hullGeo(o) {
  const { L, W, H, n = 14, keel = 0.3, bowRise = 0.5, sternBeam = 0.9, nose = 1.0, deck = 0.34, sheer = 0.2, chine = -0.16, beamPos = 0.38, band = 0.45 } = o;
  const secs = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n; // 0 = stern, 1 = bow
    const z = L / 2 - u * L;
    let hb;
    if (u < beamPos) hb = lerp(sternBeam, 1, Math.sin(((u / beamPos) * Math.PI) / 2));
    else {
      const v = (u - beamPos) / (1 - beamPos);
      hb = Math.pow(Math.max(0, 1 - Math.pow(v, 1.7 * nose)), 0.6);
    }
    hb = Math.max((hb * W) / 2, 0.012);
    const rise = bowRise * H * Math.pow(smoothstep(0.4, 1.0, u), 1.7);
    const yc = chine * H + rise * 0.85;
    const yk = yc - keel * H * (1 - 0.7 * smoothstep(0.45, 1.0, u));
    const yd = deck * H + sheer * H * smoothstep(0.35, 1.0, u);
    secs.push({ z, hb, yc, yk, yd, ym: lerp(yc, yd, band) });
  }
  const groups = [[], [], [], [], []];
  const V = (s, sd, w) => {
    if (w === 'd') return [sd * s.hb, s.yd, s.z];
    if (w === 'm') return [sd * s.hb * 0.99, s.ym, s.z];
    if (w === 'c') return [sd * s.hb * 0.97, s.yc, s.z];
    return [0, s.yk, s.z];
  };
  const quad = (arr, a, b, c, d) => arr.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (let i = 0; i < n; i++) {
    const s0 = secs[i], s1 = secs[i + 1];
    for (const sd of [-1, 1]) {
      quad(groups[0], V(s0, sd, 'c'), V(s0, sd, 'k'), V(s1, sd, 'k'), V(s1, sd, 'c'));
      quad(groups[1], V(s0, sd, 'm'), V(s0, sd, 'c'), V(s1, sd, 'c'), V(s1, sd, 'm'));
      quad(groups[2], V(s0, sd, 'd'), V(s0, sd, 'm'), V(s1, sd, 'm'), V(s1, sd, 'd'));
    }
    quad(groups[3], V(s0, -1, 'd'), V(s1, -1, 'd'), V(s1, 1, 'd'), V(s0, 1, 'd'));
  }
  const s = secs[0];
  const ring = [V(s, -1, 'd'), V(s, -1, 'm'), V(s, -1, 'c'), V(s, 0, 'k'), V(s, 1, 'c'), V(s, 1, 'm'), V(s, 1, 'd')];
  for (let k = 1; k < ring.length - 1; k++) groups[4].push(...ring[0], ...ring[k], ...ring[k + 1]);
  const all = [].concat(...groups);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(all, 3));
  let start = 0;
  groups.forEach((g, i) => { geo.addGroup(start, g.length / 3, i); start += g.length / 3; });
  geo.computeVertexNormals();
  return { geo, secs };
}

function halfBeamAt(secs, z) {
  for (let i = 0; i < secs.length - 1; i++) {
    const a = secs[i], b = secs[i + 1];
    if ((z <= a.z && z >= b.z) || (z >= a.z && z <= b.z)) {
      const t = (z - a.z) / (b.z - a.z || 1);
      return { hb: lerp(a.hb, b.hb, t), ym: lerp(a.ym, b.ym, t), yd: lerp(a.yd, b.yd, t), yc: lerp(a.yc, b.yc, t) };
    }
  }
  return secs[0];
}

function boatMaterials(colors, paintHex) {
  const S = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.42, metalness: 0.12, flatShading: true, side: THREE.DoubleSide, envMapIntensity: 0.9, ...o });
  return {
    main: S(paintHex || colors.main, { roughness: 0.32 }),
    accent: S(colors.accent),
    trim: S(colors.trim, { roughness: 0.6 }),
    bottom: S(colors.trim, { roughness: 0.7 }),
    deck: S('#e9e2d4', { roughness: 0.7 }),
    glass: new THREE.MeshStandardMaterial({ color: '#16243a', roughness: 0.05, metalness: 0.7, transparent: true, opacity: 0.85, side: THREE.DoubleSide, envMapIntensity: 1.6 }),
    metal: new THREE.MeshStandardMaterial({ color: '#c3ccd8', roughness: 0.28, metalness: 0.85, flatShading: true }),
    dark: S('#191d26', { roughness: 0.8 }),
    seat: S('#2b3140', { roughness: 0.85 }),
    glow: new THREE.MeshBasicMaterial({ color: '#d6f6ff', toneMapped: false }),
  };
}

function addDecals(g, secs, num, zs, scale = 1) {
  const tex = numberTexture(num);
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 });
  const geo = new THREE.PlaneGeometry(0.66 * scale, 0.41 * scale);
  for (const z of zs) {
    const s = halfBeamAt(secs, z);
    for (const sd of [-1, 1]) {
      const d = mesh(geo, mat, sd * (s.hb + 0.025), lerp(s.ym, s.yd, 0.5), z);
      d.rotation.y = sd * Math.PI / 2;
      d.rotation.x = 0;
      g.add(d);
    }
  }
}

function windshield(w, h, mat, frame) {
  const g = new THREE.Group();
  const glass = mesh(new THREE.BoxGeometry(w, h, 0.04), mat);
  glass.position.y = h / 2;
  g.add(glass);
  const top = mesh(new THREE.BoxGeometry(w + 0.06, 0.05, 0.07), frame, 0, h, 0);
  g.add(top);
  return g;
}

function outboard(m) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(0.46, 0.62, 0.52), m.trim, 0, 0.55, 0.05));
  g.add(mesh(new THREE.BoxGeometry(0.48, 0.1, 0.56), m.accent, 0, 0.84, 0.05));
  g.add(mesh(new THREE.BoxGeometry(0.16, 0.9, 0.22), m.dark, 0, -0.05, 0.08));
  const prop = mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.3, 8), m.metal, 0, -0.45, 0.12);
  prop.rotation.x = Math.PI / 2;
  g.add(prop);
  return g;
}

function jetNozzle(m, r = 0.34, len = 0.9) {
  const g = new THREE.Group();
  const shell = mesh(new THREE.CylinderGeometry(r, r * 1.12, len, 16, 1, true), m.trim);
  shell.rotation.x = Math.PI / 2;
  g.add(shell);
  const ring = mesh(new THREE.TorusGeometry(r * 1.02, r * 0.16, 8, 18), m.metal, 0, 0, len / 2);
  g.add(ring);
  const disc = mesh(new THREE.CircleGeometry(r * 0.92, 18), m.glow, 0, 0, len / 2 - 0.05);
  g.add(disc);
  const back = mesh(new THREE.CircleGeometry(r * 1.1, 18), m.dark, 0, 0, -len / 2);
  back.rotation.y = Math.PI;
  g.add(back);
  return g;
}

const BUILDERS = {
  runabout(def, m, num) {
    const g = new THREE.Group();
    const { geo, secs } = hullGeo({ L: def.length, W: def.width, H: def.height, keel: 0.26, bowRise: 0.42, deck: 0.3, sheer: 0.2, chine: -0.18 });
    g.add(new THREE.Mesh(geo, [m.bottom, m.accent, m.main, m.deck, m.main]));
    const ws = windshield(1.7, 0.42, m.glass, m.metal);
    ws.position.set(0, 0.36, -0.55);
    ws.rotation.x = -0.55;
    g.add(ws);
    g.add(mesh(new THREE.BoxGeometry(0.7, 0.42, 0.5), m.trim, 0.45, 0.5, -0.25));
    g.add(mesh(new THREE.BoxGeometry(1.5, 0.3, 0.55), m.seat, 0, 0.45, 0.55));
    g.add(mesh(new THREE.BoxGeometry(1.5, 0.45, 0.14), m.seat, 0, 0.6, 0.86));
    const wheel = mesh(new THREE.TorusGeometry(0.16, 0.025, 6, 14), m.dark, 0.45, 0.82, -0.32);
    wheel.rotation.x = -0.9;
    g.add(wheel);
    const ob = outboard(m);
    ob.position.set(0, 0.05, def.length / 2 + 0.12);
    g.add(ob);
    g.add(mesh(new THREE.BoxGeometry(def.width * 0.9, 0.06, 0.07), m.metal, 0, 0.38, def.length / 2 - 0.05));
    addDecals(g, secs, num, [-1.2]);
    return { group: g, jets: [new THREE.Vector3(0, -0.35, def.length / 2 + 0.3)] };
  },

  sport(def, m, num) {
    const g = new THREE.Group();
    const { geo, secs } = hullGeo({ L: def.length, W: def.width, H: def.height, keel: 0.3, bowRise: 0.38, deck: 0.33, sheer: 0.16, nose: 1.4, chine: -0.17 });
    g.add(new THREE.Mesh(geo, [m.bottom, m.accent, m.main, m.main, m.accent]));
    for (const sx of [-0.18, 0.18]) g.add(mesh(new THREE.BoxGeometry(0.16, 0.03, def.length * 0.82), m.accent, sx, 0.36 + 0.05, -0.15));
    const ws = windshield(1.5, 0.32, m.glass, m.trim);
    ws.position.set(0, 0.42, -0.35);
    ws.rotation.x = -0.75;
    g.add(ws);
    g.add(mesh(new THREE.BoxGeometry(1.4, 0.32, 0.9), m.seat, 0, 0.5, 0.45));
    g.add(mesh(new THREE.BoxGeometry(1.5, 0.22, 1.2), m.trim, 0, 0.47, 1.65));
    for (let i = 0; i < 4; i++) g.add(mesh(new THREE.BoxGeometry(1.1, 0.04, 0.08), m.dark, 0, 0.59, 1.25 + i * 0.22));
    for (const sx of [-0.6, 0.6]) g.add(mesh(new THREE.BoxGeometry(0.08, 0.45, 0.3), m.trim, sx, 0.75, 2.35));
    g.add(mesh(new THREE.BoxGeometry(1.7, 0.06, 0.42), m.accent, 0, 0.98, 2.38));
    addDecals(g, secs, num, [-1.0]);
    return { group: g, jets: [new THREE.Vector3(0, -0.3, def.length / 2 + 0.1)] };
  },

  cat(def, m, num) {
    const g = new THREE.Group();
    let secs;
    for (const sx of [-1, 1]) {
      const h = hullGeo({ L: def.length, W: 0.86, H: def.height, keel: 0.34, bowRise: 0.4, deck: 0.3, sheer: 0.2, nose: 1.3, chine: -0.2, sternBeam: 0.85 });
      secs = h.secs;
      const hm = new THREE.Mesh(h.geo, [m.bottom, m.accent, m.main, m.main, m.main]);
      hm.position.x = sx * 0.98;
      g.add(hm);
      const ob = outboard(m);
      ob.scale.setScalar(0.85);
      ob.position.set(sx * 0.98, 0.0, def.length / 2 + 0.1);
      g.add(ob);
    }
    g.add(mesh(new THREE.BoxGeometry(2.0, 0.2, def.length * 0.7), m.main, 0, 0.36, 0.2));
    g.add(mesh(new THREE.BoxGeometry(2.05, 0.06, def.length * 0.7), m.accent, 0, 0.47, 0.2));
    g.add(mesh(new THREE.BoxGeometry(1.1, 0.42, 1.9), m.trim, 0, 0.68, 0.35));
    const canopy = mesh(new THREE.SphereGeometry(0.62, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), m.glass, 0, 0.88, -0.05);
    canopy.scale.set(0.95, 0.75, 1.6);
    g.add(canopy);
    g.add(mesh(new THREE.BoxGeometry(2.3, 0.08, 0.12), m.metal, 0, 0.42, -1.85));
    const s = secs;
    const tex = numberTexture(num);
    const dmat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 });
    for (const sx of [-1, 1]) {
      const hb = halfBeamAt(s, -1.3);
      const d = mesh(new THREE.PlaneGeometry(0.56, 0.35), dmat, sx * (0.98 + hb.hb + 0.03), lerp(hb.ym, hb.yd, 0.5), -1.3);
      d.rotation.y = sx * Math.PI / 2;
      g.add(d);
    }
    return { group: g, jets: [new THREE.Vector3(-0.98, -0.3, def.length / 2 + 0.25), new THREE.Vector3(0.98, -0.3, def.length / 2 + 0.25)] };
  },

  offshore(def, m, num) {
    const g = new THREE.Group();
    const { geo, secs } = hullGeo({ L: def.length, W: def.width, H: def.height, keel: 0.36, bowRise: 0.5, deck: 0.32, sheer: 0.18, nose: 1.35, chine: -0.18, band: 0.5 });
    g.add(new THREE.Mesh(geo, [m.bottom, m.accent, m.main, m.main, m.trim]));
    const canopy = mesh(new THREE.SphereGeometry(0.75, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), m.glass, 0, 0.48, 0.1);
    canopy.scale.set(1.05, 0.62, 2.3);
    g.add(canopy);
    g.add(mesh(new THREE.BoxGeometry(def.width * 0.55, 0.05, def.length * 0.5), m.accent, 0, 0.43, -1.6));
    for (const sx of [-0.85, 0.85]) {
      const fin = mesh(new THREE.BoxGeometry(0.07, 0.6, 0.7), m.trim, sx, 0.75, 2.75);
      fin.rotation.x = 0.35;
      g.add(fin);
    }
    g.add(mesh(new THREE.BoxGeometry(2.0, 0.07, 0.6), m.main, 0, 1.02, 2.85));
    g.add(mesh(new THREE.BoxGeometry(2.02, 0.03, 0.62), m.accent, 0, 1.065, 2.85));
    g.add(mesh(new THREE.BoxGeometry(1.4, 0.22, 1.1), m.trim, 0, 0.45, 2.2));
    for (const sx of [-0.5, 0.5]) {
      const ex = mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.35, 8), m.metal, sx, 0.25, def.length / 2 + 0.05);
      ex.rotation.x = Math.PI / 2;
      g.add(ex);
    }
    addDecals(g, secs, num, [-1.5, 1.4], 1.1);
    return { group: g, jets: [new THREE.Vector3(-0.45, -0.38, def.length / 2 + 0.2), new THREE.Vector3(0.45, -0.38, def.length / 2 + 0.2)] };
  },

  hydro(def, m, num) {
    const g = new THREE.Group();
    const body = hullGeo({ L: def.length, W: 1.35, H: def.height, keel: 0.16, bowRise: 0.28, deck: 0.42, sheer: 0.1, nose: 1.7, chine: -0.12, band: 0.35 });
    g.add(new THREE.Mesh(body.geo, [m.bottom, m.accent, m.main, m.main, m.main]));
    for (const sx of [-1, 1]) {
      const sp = hullGeo({ L: 3.4, W: 0.8, H: 0.95, keel: 0.18, bowRise: 0.35, deck: 0.4, sheer: 0.12, nose: 1.3, chine: -0.18, band: 0.4 });
      const sm = new THREE.Mesh(sp.geo, [m.bottom, m.accent, m.main, m.main, m.accent]);
      sm.position.set(sx * 1.12, -0.05, -1.25);
      g.add(sm);
      for (let i = 0; i < 2; i++) g.add(mesh(new THREE.BoxGeometry(0.1, 0.02, 2.2), m.accent, sx * (1.0 + i * 0.22), 0.36, -1.3));
    }
    const wing = mesh(new THREE.BoxGeometry(2.4, 0.12, 1.5), m.main, 0, 0.28, -0.95);
    g.add(wing);
    for (const sx of [-0.62, -0.42, 0.42, 0.62]) g.add(mesh(new THREE.BoxGeometry(0.1, 0.13, 1.5), m.accent, sx, 0.285, -0.95));
    for (let i = 0; i < 3; i++) g.add(mesh(new THREE.BoxGeometry(0.12, 0.03, 2.6), m.accent, -0.2 + i * 0.2, 0.47, 0.6));
    const canopy = mesh(new THREE.SphereGeometry(0.55, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), m.glass, 0, 0.47, 0.25);
    canopy.scale.set(0.95, 0.85, 1.7);
    g.add(canopy);
    const cage = mesh(new THREE.TorusGeometry(0.5, 0.05, 6, 16, Math.PI), m.accent, 0, 0.47, 0.55);
    g.add(cage);
    // rear jet pods
    for (const sx of [-0.78, 0.78]) {
      g.add(mesh(new THREE.BoxGeometry(0.7, 0.55, 1.3), m.main, sx, 0.15, 2.3));
      g.add(mesh(new THREE.BoxGeometry(0.72, 0.1, 1.32), m.accent, sx, 0.3, 2.3));
      const n = jetNozzle(m, 0.32, 0.8);
      n.position.set(sx, 0.05, def.length / 2 + 0.02);
      g.add(n);
    }
    // rear wing with number
    for (const sx of [-0.7, 0.7]) g.add(mesh(new THREE.BoxGeometry(0.08, 0.75, 0.55), m.accent, sx, 0.75, 2.7));
    g.add(mesh(new THREE.BoxGeometry(2.2, 0.08, 0.7), m.main, 0, 1.13, 2.72));
    const wtex = numberTexture(num);
    const wdec = mesh(new THREE.PlaneGeometry(0.6, 0.38), new THREE.MeshStandardMaterial({ map: wtex, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4 }), 0, 1.175, 2.72);
    wdec.rotation.x = -Math.PI / 2;
    g.add(wdec);
    const back = mesh(new THREE.PlaneGeometry(0.62, 0.38), wdec.material, 0, 0.62, def.length / 2 - 0.37);
    g.add(back);
    addDecals(g, body.secs, num, [-0.2], 0.9);
    return { group: g, jets: [new THREE.Vector3(-0.78, -0.1, def.length / 2 + 0.4), new THREE.Vector3(0.78, -0.1, def.length / 2 + 0.4)], glow: true };
  },

  hover(def, m, num) {
    const g = new THREE.Group();
    const body = hullGeo({ L: def.length, W: def.width * 0.82, H: def.height, keel: 0.1, bowRise: 0.18, deck: 0.3, sheer: 0.05, nose: 2.0, chine: -0.14, beamPos: 0.3, band: 0.3 });
    g.add(new THREE.Mesh(body.geo, [m.dark, m.accent, m.main, m.main, m.accent]));
    const neon = new THREE.MeshBasicMaterial({ color: '#7dfcff', toneMapped: false });
    for (const sx of [-1, 1]) {
      const pod = mesh(new THREE.BoxGeometry(0.5, 0.42, def.length * 0.72), m.accent, sx * (def.width / 2 - 0.12), 0.05, 0.4);
      g.add(pod);
      g.add(mesh(new THREE.BoxGeometry(0.06, 0.06, def.length * 0.7), neon, sx * (def.width / 2 + 0.15), 0.1, 0.4));
      const fin = mesh(new THREE.BoxGeometry(0.06, 0.8, 0.9), m.main, sx * 0.55, 0.75, 2.55);
      fin.rotation.x = 0.5;
      fin.rotation.z = sx * 0.2;
      g.add(fin);
      const n = jetNozzle(m, 0.3, 0.7);
      n.position.set(sx * 0.62, 0.22, def.length / 2 - 0.05);
      g.add(n);
    }
    g.add(mesh(new THREE.BoxGeometry(0.06, 0.06, def.length * 0.8), neon, 0, 0.36, -0.2));
    const canopy = mesh(new THREE.SphereGeometry(0.55, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), m.glass, 0, 0.32, 0.1);
    canopy.scale.set(1.05, 0.7, 2.1);
    g.add(canopy);
    g.add(mesh(new THREE.BoxGeometry(2.5, 0.07, 0.6), m.accent, 0, 1.05, 2.8));
    addDecals(g, body.secs, num, [-1.1], 0.9);
    return { group: g, jets: [new THREE.Vector3(-0.62, 0.0, def.length / 2 + 0.3), new THREE.Vector3(0.62, 0.0, def.length / 2 + 0.3)], glow: true, neon };
  },
};

export function createBoatModel(def, { paint = null, number = 7 } = {}) {
  const m = boatMaterials(def.colors, paint);
  const build = BUILDERS[def.model] || BUILDERS.runabout;
  const res = build(def, m, number);
  const root = new THREE.Group();
  root.add(res.group);
  root.userData = { mats: m, jets: res.jets, def, glow: !!res.glow, neon: res.neon || null };
  return root;
}

export function repaintBoat(model, hex) {
  model.userData.mats.main.color.set(hex || model.userData.def.colors.main);
}

export function disposeObject(obj) {
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    if (o.material) {
      for (const mt of [].concat(o.material)) {
        if (mt.map && ![...texCache.values()].includes(mt.map)) mt.map.dispose();
        mt.dispose();
      }
    }
  });
}

/* ------------------------------------------------------------ nature */

export function palmGeometries(seed) {
  const rnd = mulberry32(seed);
  const trunk = [];
  const leaves = [];
  const segs = 7;
  const height = 6.5 + rnd() * 3;
  const bend = 0.5 + rnd() * 1.6;
  for (let i = 0; i < segs; i++) {
    const t0 = i / segs, t1 = (i + 1) / segs;
    const xa = bend * t0 * t0, xb = bend * t1 * t1;
    const ya = height * t0, yb = height * t1;
    const len = Math.hypot(xb - xa, yb - ya);
    const seg = new THREE.CylinderGeometry(lerp(0.3, 0.17, t1), lerp(0.3, 0.17, t0) * 1.12, len, 7, 1);
    seg.rotateZ(-Math.atan2(xb - xa, yb - ya));
    seg.translate((xa + xb) / 2, (ya + yb) / 2, 0);
    trunk.push(tint(seg, i % 2 ? '#8b6440' : '#6f4c31'));
  }
  const top = new THREE.Vector3(bend, height, 0);
  const nF = 7 + Math.floor(rnd() * 3);
  for (let k = 0; k < nF; k++) {
    const yaw = (k / nF) * Math.PI * 2 + rnd() * 0.5;
    const len = 3.4 + rnd() * 1.4;
    const droop = 0.9 + rnd() * 0.7;
    const steps = 6;
    const pos = [];
    const pts = [];
    for (let s = 0; s <= steps; s++) {
      const u = s / steps;
      const w = 0.62 * Math.sin(Math.PI * Math.min(1, u * 1.1)) + 0.02;
      const cx = u * len, cy = (0.55 * u - droop * u * u) * len * 0.5;
      pts.push([[cx, cy - 0.06, -w], [cx, cy + 0.1 * w, 0], [cx, cy - 0.06, w]]);
    }
    for (let s = 0; s < steps; s++) {
      const a = pts[s], b = pts[s + 1];
      for (let side = 0; side < 2; side++) {
        const p0 = a[side], p1 = a[side + 1], p2 = b[side + 1], p3 = b[side];
        pos.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
      }
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    fg.computeVertexNormals();
    fg.rotateZ(-0.15);
    fg.rotateY(yaw);
    fg.translate(top.x, top.y, top.z);
    leaves.push(tint(fg, k % 2 ? '#3aa24a' : '#2d8a3f'));
  }
  for (let c = 0; c < 3; c++) {
    const nut = new THREE.IcosahedronGeometry(0.2, 0);
    nut.translate(top.x + Math.cos(c * 2.1) * 0.28, top.y - 0.25, Math.sin(c * 2.1) * 0.28);
    trunk.push(tint(nut, '#5a3b22'));
  }
  return { trunk: mergeGeos(trunk), leaves: mergeGeos(leaves) };
}

export function rockGeometry(seed, colorA = '#8e8a9c', colorB = '#a7a0ad') {
  const rnd = mulberry32(seed);
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position;
  const offsets = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!offsets.has(key)) offsets.set(key, 0.75 + rnd() * 0.45);
    const k = offsets.get(key);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.8, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  const out = tint(g, colorA);
  const col = out.attributes.color;
  const b = new THREE.Color(colorB);
  for (let i = 0; i < col.count; i += 3) {
    if (rnd() < 0.4) for (let j = 0; j < 3; j++) col.setXYZ(i + j, b.r, b.g, b.b);
  }
  return out;
}

export function buoyGeometry() {
  const body = new THREE.CylinderGeometry(0.42, 0.5, 1.1, 10);
  body.translate(0, 0.25, 0);
  const band = new THREE.CylinderGeometry(0.45, 0.45, 0.16, 10);
  band.translate(0, 0.5, 0);
  const top = new THREE.ConeGeometry(0.3, 0.55, 8);
  top.translate(0, 1.07, 0);
  const lamp = new THREE.IcosahedronGeometry(0.13, 0);
  lamp.translate(0, 1.42, 0);
  return mergeGeos([tint(body, '#ffffff'), tint(band, '#ffffff'), tint(top, '#ffffff'), tint(lamp, '#fff2c2')]);
}

export function coinGeometry() {
  const disc = new THREE.CylinderGeometry(1, 1, 0.22, 22);
  disc.rotateX(Math.PI / 2);
  const rim = new THREE.TorusGeometry(1, 0.12, 6, 22);
  const star = new THREE.CylinderGeometry(0.45, 0.45, 0.3, 5);
  star.rotateX(Math.PI / 2);
  return mergeGeos([tint(disc, '#ffd34d'), tint(rim, '#ffb21e'), tint(star, '#fff0a8')]);
}

export function mountainGeometry(seed, radius, height) {
  const rnd = mulberry32(seed);
  const g = new THREE.ConeGeometry(radius, height, 9, 4);
  const p = g.attributes.position;
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const key = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
    if (!seen.has(key)) seen.set(key, [(rnd() - 0.5) * radius * 0.25, (rnd() - 0.5) * height * 0.12, (rnd() - 0.5) * radius * 0.25]);
    const o = seen.get(key);
    const top = y > height / 2 - 0.01;
    p.setXYZ(i, x + (top ? 0 : o[0]), y + (top ? 0 : o[1]), z + (top ? 0 : o[2]));
  }
  g.translate(0, height / 2 - 2, 0);
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();
  const pos = ng.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  const lo = new THREE.Color('#7f6f9e'), hi = new THREE.Color('#b9a0c4'), snow = new THREE.Color('#e9d6e2');
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / height;
    c.copy(lo).lerp(hi, Math.min(1, t * 1.3));
    if (t > 0.82) c.lerp(snow, 0.6);
    cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
  }
  ng.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return ng;
}

/* ------------------------------------------------------------ race furniture */

export function createGate(width) {
  const g = new THREE.Group();
  const barMat = new THREE.MeshBasicMaterial({ color: '#38e1ff', toneMapped: false });
  const haloMat = new THREE.MeshBasicMaterial({ color: '#38e1ff', transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const baseMat = new THREE.MeshStandardMaterial({ color: '#eef3fb', roughness: 0.5, flatShading: true });
  const capMat = new THREE.MeshStandardMaterial({ color: '#1b2233', roughness: 0.6 });
  const posts = [];
  for (const sx of [-1, 1]) {
    const p = new THREE.Group();
    p.position.x = (sx * width) / 2;
    p.add(mesh(new THREE.CylinderGeometry(0.8, 0.95, 0.9, 10), baseMat, 0, 0.1, 0));
    p.add(mesh(new THREE.CylinderGeometry(0.26, 0.26, 7.2, 8), barMat, 0, 4.1, 0));
    p.add(mesh(new THREE.CylinderGeometry(0.75, 0.75, 7.6, 10, 1, true), haloMat, 0, 4.1, 0));
    p.add(mesh(new THREE.BoxGeometry(0.7, 0.35, 0.7), capMat, 0, 7.85, 0));
    g.add(p);
    posts.push(p);
  }
  g.userData = { barMat, haloMat, posts };
  return g;
}

export function createStartArch(width) {
  const g = new THREE.Group();
  const pylon = new THREE.MeshStandardMaterial({ color: '#f2f4fa', roughness: 0.5, flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: '#13203d', roughness: 0.6, flatShading: true });
  const red = new THREE.MeshStandardMaterial({ color: '#e8322d', roughness: 0.5, flatShading: true });
  for (const sx of [-1, 1]) {
    const x = (sx * (width + 3)) / 2;
    g.add(mesh(new THREE.CylinderGeometry(1.6, 1.9, 1.2, 10), red, x, 0.2, 0));
    g.add(mesh(new THREE.BoxGeometry(1.3, 10, 1.3), pylon, x, 5.6, 0));
    for (let i = 0; i < 5; i++) g.add(mesh(new THREE.BoxGeometry(1.34, 0.5, 1.34), i % 2 ? dark : red, x, 1.8 + i * 1.6, 0));
  }
  const banner = new THREE.MeshStandardMaterial({ map: bannerTexture('SUNWAKE CUP'), roughness: 0.6, emissive: '#ffffff', emissiveIntensity: 0.15, emissiveMap: bannerTexture('SUNWAKE CUP') });
  const bar = mesh(new THREE.BoxGeometry(width + 4.4, 2.4, 0.6), [dark, dark, dark, dark, banner, banner], 0, 11.2, 0);
  g.add(bar);
  return g;
}

export function createChevronSign(pointLeft) {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ map: chevronTexture(), side: THREE.DoubleSide, toneMapped: false });
  const board = mesh(new THREE.PlaneGeometry(4.2, 1.6), mat, 0, 2.4, 0);
  if (pointLeft) board.scale.x = -1;
  g.add(board);
  const post = new THREE.MeshStandardMaterial({ color: '#e6ebf5', roughness: 0.6, flatShading: true });
  g.add(mesh(new THREE.CylinderGeometry(0.12, 0.12, 2.0, 6), post, 0, 0.9, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.7, 0.8, 0.6, 8), new THREE.MeshStandardMaterial({ color: '#ff7a1a', roughness: 0.5, flatShading: true }), 0, 0, 0));
  return g;
}

// Jump ramp. Local +Z = launch direction. Low edge at z=0 (under water), top edge at z=len.
export function createRamp(w, len, h) {
  const g = new THREE.Group();
  const y0 = -0.7;
  const v = [
    [-w / 2, y0, 0], [w / 2, y0, 0], [w / 2, h, len], [-w / 2, h, len], // slope
    [-w / 2, y0, len], [w / 2, y0, len],
  ];
  const P = (i) => v[i];
  const slope = new THREE.BufferGeometry();
  slope.setAttribute('position', new THREE.Float32BufferAttribute([...P(0), ...P(1), ...P(2), ...P(0), ...P(2), ...P(3)], 3));
  slope.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, w / 3, 0, w / 3, len / 3, 0, 0, w / 3, len / 3, 0, len / 3], 2));
  slope.computeVertexNormals();
  const tex = stripeTexture().clone();
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  g.add(new THREE.Mesh(slope, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, side: THREE.DoubleSide })));
  const sides = new THREE.BufferGeometry();
  sides.setAttribute('position', new THREE.Float32BufferAttribute([
    ...P(0), ...P(3), ...P(4), ...P(1), ...P(5), ...P(2),
    ...P(4), ...P(3), ...P(2), ...P(4), ...P(2), ...P(5),
  ], 3));
  sides.computeVertexNormals();
  g.add(new THREE.Mesh(sides, new THREE.MeshStandardMaterial({ color: '#e5621f', roughness: 0.7, flatShading: true, side: THREE.DoubleSide })));
  const floatMat = new THREE.MeshStandardMaterial({ color: '#f2f4fa', roughness: 0.5, flatShading: true });
  for (const sx of [-1, 1]) {
    const f = mesh(new THREE.CylinderGeometry(0.55, 0.55, len * 0.95, 10), floatMat, (sx * w) / 2, -0.25, len / 2);
    f.rotation.x = Math.PI / 2;
    g.add(f);
  }
  return g;
}

export function createLighthouse() {
  const g = new THREE.Group();
  const red = new THREE.MeshStandardMaterial({ color: '#d9312b', roughness: 0.55, flatShading: true });
  const white = new THREE.MeshStandardMaterial({ color: '#f5f0e8', roughness: 0.55, flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: '#22283a', roughness: 0.6, flatShading: true });
  const H = 17, bands = 6;
  for (let i = 0; i < bands; i++) {
    const r0 = lerp(2.5, 1.55, i / bands), r1 = lerp(2.5, 1.55, (i + 1) / bands);
    g.add(mesh(new THREE.CylinderGeometry(r1, r0, H / bands, 14), i % 2 ? white : red, 0, (i + 0.5) * (H / bands), 0));
  }
  g.add(mesh(new THREE.CylinderGeometry(2.2, 2.2, 0.35, 16), dark, 0, H + 0.15, 0));
  g.add(mesh(new THREE.TorusGeometry(2.1, 0.06, 4, 20), dark, 0, H + 0.9, 0).rotateX(Math.PI / 2));
  const lamp = new THREE.MeshBasicMaterial({ color: '#fff1b0', toneMapped: false });
  g.add(mesh(new THREE.CylinderGeometry(1.1, 1.1, 1.7, 12), lamp, 0, H + 1.2, 0));
  g.add(mesh(new THREE.ConeGeometry(1.45, 1.5, 12), red, 0, H + 2.8, 0));
  g.add(mesh(new THREE.SphereGeometry(0.22, 8, 6), dark, 0, H + 3.65, 0));
  const beamMat = new THREE.MeshBasicMaterial({ color: '#fff3c4', transparent: true, opacity: 0.13, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const beamGeo = new THREE.ConeGeometry(4, 70, 16, 1, true);
  beamGeo.translate(0, -35, 0);
  beamGeo.rotateZ(Math.PI / 2);
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.y = H + 1.2;
  g.add(beam);
  // keeper's house
  const house = new THREE.Group();
  house.add(mesh(new THREE.BoxGeometry(4, 2.6, 3.2), white, 0, 1.3, 0));
  const roof = mesh(new THREE.ConeGeometry(3.2, 1.8, 4), red, 0, 3.4, 0);
  roof.rotation.y = Math.PI / 4;
  roof.scale.set(1, 1, 0.8);
  house.add(roof);
  house.add(mesh(new THREE.BoxGeometry(0.8, 1.4, 0.1), dark, 0.6, 0.7, 1.62));
  house.position.set(4.2, 0, 1.5);
  g.add(house);
  g.userData.beam = beam;
  return g;
}

export function createHut(seed) {
  const rnd = mulberry32(seed);
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: '#b98a5a', roughness: 0.8, flatShading: true });
  const straw = new THREE.MeshStandardMaterial({ color: '#dcb36b', roughness: 0.9, flatShading: true });
  for (const [x, z] of [[-1.3, -1.1], [1.3, -1.1], [-1.3, 1.1], [1.3, 1.1]]) g.add(mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.6, 5), wood, x, 0.4, z));
  g.add(mesh(new THREE.BoxGeometry(3.2, 0.2, 2.8), wood, 0, 1.2, 0));
  g.add(mesh(new THREE.BoxGeometry(2.6, 1.7, 2.2), wood, 0, 2.15, 0));
  const roof = mesh(new THREE.ConeGeometry(2.6, 1.8 + rnd() * 0.6, 4), straw, 0, 3.8, 0);
  roof.rotation.y = Math.PI / 4;
  g.add(roof);
  g.add(mesh(new THREE.BoxGeometry(0.7, 1.1, 0.08), new THREE.MeshStandardMaterial({ color: '#3b2a1c' }), 0, 1.85, 1.12));
  return g;
}

export function createDock(len) {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: '#a7774b', roughness: 0.85, flatShading: true });
  const dark = new THREE.MeshStandardMaterial({ color: '#6b4a2f', roughness: 0.9, flatShading: true });
  g.add(mesh(new THREE.BoxGeometry(3, 0.25, len), wood, 0, 1.0, len / 2));
  for (let z = 1; z < len; z += 4) {
    for (const sx of [-1.4, 1.4]) g.add(mesh(new THREE.CylinderGeometry(0.16, 0.16, 4, 6), dark, sx, -0.6, z));
  }
  return g;
}
