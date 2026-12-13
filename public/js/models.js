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
const fontTextures = [];
// opts: linear (data like bump maps, not colour), repeat (tiles), font (redraw once web fonts have loaded)
function canvasTex(key, w, h, draw, opts = {}) {
  if (texCache.has(key)) return texCache.get(key);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = opts.linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (opts.repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (opts.font) fontTextures.push({ t, c, draw });
  texCache.set(key, t);
  return t;
}
if (typeof document !== 'undefined' && document.fonts) {
  document.fonts.load('400 64px Anton').then(() => {
    for (const f of fontTextures) {
      const ctx = f.c.getContext('2d');
      ctx.clearRect(0, 0, f.c.width, f.c.height);
      f.draw(ctx, f.c.width, f.c.height);
      f.t.needsUpdate = true;
    }
  }).catch(() => {});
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

// Every boat keeps its old shape, size and layout. What changed is how it looks: smooth hulls with crisp
// chines, glossy clearcoat paint, non-skid decks, stitched seats, chrome and tinted glass that reflect the
// sunset, decals that hug the hull, and real lights (navigation lights, glowing jets).

let boatEnv = null;
/** Reflection map for boats (sunset sky above, sea below). The world makes it once at startup. */
export function setBoatEnvironment(tex) { boatEnv = tex; }

const DS = THREE.DoubleSide;
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/* ---------- shared textures (drawn once, used by every boat) */

function speckle(ctx, w, h, amp, seed) {
  const rnd = mulberry32(seed);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (rnd() - 0.5) * amp;
    d[i] += n; d[i + 1] += n; d[i + 2] += n;
  }
  ctx.putImageData(img, 0, 0);
}

// raised-diamond non-skid deck (colour map, or a height map for the bumps)
function nonSkidTex(bump = false) {
  return canvasTex(bump ? 'nonskidB' : 'nonskid', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = bump ? '#585858' : '#e3e3e3';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = bump ? '#d4d4d4' : '#ffffff';
    const st = 16;
    for (let y = 0; y <= h; y += st) {
      for (let x = 0; x <= w; x += st) {
        const cx = x + ((y / st) % 2) * (st / 2);
        ctx.beginPath();
        ctx.moveTo(cx, y - 5); ctx.lineTo(cx + 5, y); ctx.lineTo(cx, y + 5); ctx.lineTo(cx - 5, y);
        ctx.closePath();
        ctx.fill();
      }
    }
    speckle(ctx, w, h, bump ? 40 : 12, 7);
  }, { linear: bump, repeat: true });
}

// twill-weave carbon fibre
function carbonTex() {
  return canvasTex('carbon', 128, 128, (ctx, w, h) => {
    const c = 16;
    for (let y = 0; y < h; y += c) {
      for (let x = 0; x < w; x += c) {
        const across = (x / c + y / c) % 4 < 2;
        const g = across ? ctx.createLinearGradient(x, y, x + c, y) : ctx.createLinearGradient(x, y, x, y + c);
        g.addColorStop(0, '#15171c'); g.addColorStop(0.5, '#3e434d'); g.addColorStop(1, '#15171c');
        ctx.fillStyle = g;
        ctx.fillRect(x, y, c, c);
      }
    }
  }, { repeat: true });
}

// pleated, stitched marine vinyl for seats
function upholsteryTex(bump = false) {
  return canvasTex(bump ? 'uphB' : 'uph', 128, 128, (ctx, w, h) => {
    const p = 32;
    for (let y = 0; y < h; y += p) {
      const g = ctx.createLinearGradient(0, y, 0, y + p);
      const lo = bump ? '#1c1c1c' : '#8a909a';
      g.addColorStop(0, lo); g.addColorStop(0.22, '#ffffff'); g.addColorStop(0.78, '#ffffff'); g.addColorStop(1, lo);
      ctx.fillStyle = g;
      ctx.fillRect(0, y, w, p);
      if (!bump) {
        ctx.strokeStyle = 'rgba(255,255,255,0.6)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        for (const sy of [y + 4, y + p - 4]) { ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(w, sy); ctx.stroke(); }
        ctx.setLineDash([]);
      }
    }
    speckle(ctx, w, h, bump ? 18 : 10, 3);
  }, { linear: bump, repeat: true });
}

// slightly mottled anti-fouling paint for hull bottoms
function bottomTex() {
  return canvasTex('bottom', 128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#d8d8d8';
    ctx.fillRect(0, 0, w, h);
    speckle(ctx, w, h, 26, 11);
  }, { repeat: true });
}

// race number plate with a soft drop shadow (transparent around the plate)
export function numberTexture(num) {
  const s = String(num).padStart(2, '0');
  return canvasTex('ndec' + s, 256, 160, (ctx, w, h) => {
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#fbfaf5';
    roundRect(ctx, 12, 10, w - 24, h - 24, 28);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#11151f';
    roundRect(ctx, 20, 18, w - 40, h - 40, 20);
    ctx.stroke();
    ctx.fillStyle = '#11151f';
    ctx.font = '900 92px "Arial Black", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(s, w / 2, h / 2 - 2);
  });
}

// "SUNWAKE" livery lettering (white, tinted by the material colour)
function textDecalTex(text) {
  return canvasTex('txt' + text, 512, 128, (ctx, w, h) => {
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.transform(1, 0, -0.2, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.font = '400 92px Anton, Impact, "Arial Narrow", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 0, 4);
    ctx.restore();
  }, { font: true });
}

// dashboard with two lit dials
function gaugeTex() {
  return canvasTex('gauge', 256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#0b0e14';
    ctx.fillRect(0, 0, w, h);
    for (const [cx, col, val] of [[66, '#ffb347', 0.62], [190, '#38e1ff', 0.4]]) {
      const cy = 66, r = 50;
      const g = ctx.createRadialGradient(cx, cy, 6, cx, cy, r);
      g.addColorStop(0, '#2a3546'); g.addColorStop(1, '#0c1017');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#c8d1dc'; ctx.lineWidth = 4; ctx.stroke();
      ctx.lineWidth = 3;
      for (let i = 0; i <= 10; i++) {
        const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
        ctx.strokeStyle = i > 7 ? '#ff5a4e' : '#e8eef5';
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * (r - 13), cy + Math.sin(a) * (r - 13));
        ctx.lineTo(cx + Math.cos(a) * (r - 5), cy + Math.sin(a) * (r - 5));
        ctx.stroke();
      }
      const a = Math.PI * 0.75 + val * Math.PI * 1.5;
      ctx.strokeStyle = col; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * (r - 14), cy + Math.sin(a) * (r - 14)); ctx.stroke();
      ctx.fillStyle = '#e8eef5';
      ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.fill();
    }
  });
}

function radialTex(key, stops) {
  return canvasTex(key, 128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    for (const [o, c] of stops) g.addColorStop(o, c);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}
const haloTex = () => radialTex('halo', [[0, 'rgba(255,255,255,1)'], [0.18, 'rgba(255,255,255,0.65)'], [0.45, 'rgba(255,255,255,0.16)'], [1, 'rgba(255,255,255,0)']]);
const jetTex = () => radialTex('jetglow', [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(205,248,255,0.95)'], [0.72, 'rgba(60,195,255,0.5)'], [1, 'rgba(0,80,160,0)']]);

// light materials shared by all boats (never disposed with a boat)
const sharedMats = new Map();
function shared(key, make) {
  if (!sharedMats.has(key)) {
    const m = make();
    m.userData.shared = true;
    sharedMats.set(key, m);
  }
  return sharedMats.get(key);
}
const aoTex = () => radialTex('ao', [[0, 'rgba(255,255,255,0.9)'], [0.55, 'rgba(255,255,255,0.55)'], [1, 'rgba(255,255,255,0)']]);
const aoMat = () => shared('ao', () => new THREE.MeshBasicMaterial({
  map: aoTex(), color: '#000000', transparent: true, opacity: 0.5, depthWrite: false,
  polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -3,
}));
const lampMat = (color) => shared('lamp' + color, () => new THREE.MeshBasicMaterial({ color, toneMapped: false }));
const haloMat = (color) => shared('halo' + color, () => new THREE.SpriteMaterial({
  map: haloTex(), color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
}));

/* ---------- materials (one set per boat so each boat can have its own paint) */

function boatMaterials(colors, paintHex) {
  const env = boatEnv;
  const gloss = (color, o = {}) => new THREE.MeshPhysicalMaterial({
    color, roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05,
    envMap: env, envMapIntensity: 1, side: DS, ...o,
  });
  const std = (o) => new THREE.MeshStandardMaterial({ envMap: env, side: DS, ...o });
  const deck = (color) => std({ color, roughness: 0.88, map: nonSkidTex(), bumpMap: nonSkidTex(true), bumpScale: 1.4 });
  return {
    main: gloss(paintHex || colors.main),
    accent: gloss(colors.accent),
    stripe: gloss(colors.accent, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }),
    trim: gloss(colors.trim, { roughness: 0.38, clearcoat: 0.8, clearcoatRoughness: 0.1 }),
    bottom: std({ color: colors.trim, roughness: 0.62, map: bottomTex() }),
    deck: deck('#ebe4d5'),
    deck2: deck(colors.accent),
    carbon: gloss('#ffffff', { map: carbonTex(), roughness: 0.42, clearcoatRoughness: 0.08 }),
    dark: std({ color: '#1b1f28', roughness: 0.5, metalness: 0.15 }),
    rubber: std({ color: '#121419', roughness: 0.9 }),
    seat: new THREE.MeshPhysicalMaterial({
      color: '#2b3140', map: upholsteryTex(), bumpMap: upholsteryTex(true), bumpScale: 2, roughness: 0.58,
      clearcoat: 0.3, clearcoatRoughness: 0.35, sheen: 0.4, sheenRoughness: 0.5, sheenColor: '#8a9ac0', envMap: env, side: DS,
    }),
    glass: new THREE.MeshPhysicalMaterial({
      color: '#0d1a2c', roughness: 0.03, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02,
      transparent: true, opacity: 0.6, envMap: env, envMapIntensity: 2.2, side: DS, depthWrite: false,
    }),
    window: std({ color: '#0c1520', roughness: 0.05, metalness: 0.6, envMapIntensity: 1.6 }),
    metal: std({ color: '#e3e8f0', roughness: 0.12, metalness: 1, envMapIntensity: 1.25 }),
    brushed: std({ color: '#a9b2bf', roughness: 0.34, metalness: 1 }),
    gauge: new THREE.MeshBasicMaterial({ map: gaugeTex() }),
    glow: new THREE.MeshBasicMaterial({ color: '#d6f6ff', toneMapped: false }),
    jet: new THREE.MeshBasicMaterial({
      map: jetTex(), color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: DS,
    }),
    jetHalo: new THREE.SpriteMaterial({
      map: haloTex(), color: '#9be9ff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0.5,
    }),
  };
}

function decalMat(tex, color = '#ffffff') {
  return new THREE.MeshStandardMaterial({
    map: tex, color, transparent: true, roughness: 0.32, metalness: 0, envMap: boatEnv, side: DS, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
}

/* ---------- geometry helpers */

const part = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  return m;
};

// indexed surface from rows of points: smooth shading inside the patch
function gridGeo(rows, uvFn) {
  const R = rows.length, C = rows[0].length;
  const pos = [], uv = [], idx = [];
  for (let i = 0; i < R; i++) {
    for (let j = 0; j < C; j++) {
      const p = rows[i][j];
      pos.push(p[0], p[1], p[2]);
      const t = uvFn ? uvFn(p, i, j) : [j / (C - 1), i / (R - 1)];
      uv.push(t[0], t[1]);
    }
  }
  for (let i = 0; i < R - 1; i++) {
    for (let j = 0; j < C - 1; j++) {
      const a = i * C + j, b = a + 1, c = a + C, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// flat polygon (fan from the centre)
function fanGeo(loop, uvFn) {
  const c = [0, 0, 0];
  for (const p of loop) { c[0] += p[0] / loop.length; c[1] += p[1] / loop.length; c[2] += p[2] / loop.length; }
  const pts = [c, ...loop];
  const pos = [], uv = [], idx = [];
  for (const p of pts) { pos.push(p[0], p[1], p[2]); const t = uvFn(p); uv.push(t[0], t[1]); }
  for (let i = 1; i <= loop.length; i++) idx.push(0, i, (i % loop.length) + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// rounded box: flat faces with smoothly rounded edges and corners
function rbox(w, h, d, r = 0.05, s = 2) {
  r = Math.max(0.002, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
  const N = 2 * s + 1;
  const g = new THREE.BoxGeometry(1, 1, 1, N, N, N);
  const P = g.attributes.position, Nm = g.attributes.normal;
  const inner = [w / 2 - r, h / 2 - r, d / 2 - r];
  const v = [0, 0, 0], c = [0, 0, 0], src = [0, 0, 0];
  for (let i = 0; i < P.count; i++) {
    src[0] = P.getX(i); src[1] = P.getY(i); src[2] = P.getZ(i);
    for (let a = 0; a < 3; a++) {
      const k = Math.round((src[a] + 0.5) * N);
      v[a] = k <= s
        ? -inner[a] - r * Math.cos((Math.PI / 2) * (k / s))
        : inner[a] + r * Math.cos((Math.PI / 2) * ((N - k) / s));
      c[a] = Math.max(-inner[a], Math.min(inner[a], v[a]));
    }
    const dx = v[0] - c[0], dy = v[1] - c[1], dz = v[2] - c[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    P.setXYZ(i, c[0] + (dx / len) * r, c[1] + (dy / len) * r, c[2] + (dz / len) * r);
    Nm.setXYZ(i, dx / len, dy / len, dz / len);
  }
  return g;
}

function tubeGeo(points, r, radial = 8, closed = false, perPoint = 6) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(p[0], p[1], p[2])), closed, 'centripetal');
  return new THREE.TubeGeometry(curve, Math.max(8, points.length * perPoint), r, radial, closed);
}

// symmetric aerofoil wing: span along X, chord along Z (leading edge forward, -Z)
function wingGeo(span, chord, thick) {
  const t = thick / chord;
  const yt = (x) => 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
  const N = 16, pts = [];
  for (let i = N; i >= 0; i--) { const x = (1 - Math.cos((i / N) * Math.PI)) / 2; pts.push(new THREE.Vector2(chord / 2 - x * chord, yt(x) * chord)); }
  for (let i = 1; i < N; i++) { const x = (1 - Math.cos((i / N) * Math.PI)) / 2; pts.push(new THREE.Vector2(chord / 2 - x * chord, -0.6 * yt(x) * chord)); }
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: span, bevelEnabled: false, curveSegments: 4 });
  g.rotateY(Math.PI / 2);
  g.translate(-span / 2, 0, 0);
  return g;
}

// a fin / post from a side outline [[z, y], ...], extruded sideways (thickness along X)
function finGeo(outline, thick) {
  const sh = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(-z, y)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: thick, bevelEnabled: true, bevelThickness: thick * 0.3, bevelSize: thick * 0.3, bevelSegments: 2 });
  g.rotateY(Math.PI / 2);
  g.translate(-thick / 2, 0, 0);
  return g;
}

/* ---------- hull */

// Lofted hull. Forward is -Z. Groups: 0 bottom, 1 lower band, 2 upper side, 3 deck, 4 transom.
// Each band is shaded smoothly along the boat, with crisp creases at the keel, chine and gunwale.
function hullGeo(o) {
  const { L, W, H, n = 32, keel = 0.3, bowRise = 0.5, sternBeam = 0.9, nose = 1.0, deck = 0.34, sheer = 0.2, chine = -0.16, beamPos = 0.38, band = 0.45 } = o;
  const crown = 0.012 * W;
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
    secs.push({ z, u, hb, yc, yk, yd, ym: lerp(yc, yd, band), cr: crown });
  }
  const V = (s, sd, w) => {
    if (w === 'd') return [sd * s.hb, s.yd, s.z];
    if (w === 'm') return [sd * s.hb * 0.99, s.ym, s.z];
    if (w === 'c') return [sd * s.hb * 0.97, s.yc, s.z];
    return [0, s.yk, s.z];
  };
  const parts = [[], [], [], [], []];
  const sideUV = (p) => [p[2] * 0.5, p[1] * 0.5];
  for (const sd of [-1, 1]) {
    const strip = (a, b, grp, uvf) => parts[grp].push(gridGeo([secs.map((s) => V(s, sd, a)), secs.map((s) => V(s, sd, b))], uvf));
    strip('k', 'c', 0, (p) => [p[2] * 0.5, p[0] * 0.5]);
    strip('c', 'm', 1, sideUV);
    strip('m', 'd', 2, sideUV);
  }
  const across = [-1, -0.5, 0, 0.5, 1];
  parts[3].push(gridGeo(across.map((t) => secs.map((s) => [t * s.hb, s.yd + crown * (1 - t * t), s.z])), (p) => [p[0] * 1.6, p[2] * 1.6]));
  const s0 = secs[0];
  const loop = [V(s0, 1, 'd'), V(s0, 1, 'm'), V(s0, 1, 'c'), V(s0, 0, 'k'), V(s0, -1, 'c'), V(s0, -1, 'm'), V(s0, -1, 'd'),
    ...[-0.5, 0, 0.5].map((t) => [t * s0.hb, s0.yd + crown * (1 - t * t), s0.z])];
  parts[4].push(fanGeo(loop, (p) => [p[0] * 0.5, p[1] * 0.5]));
  return { geo: joinParts(parts), secs };
}

function joinParts(parts) {
  const pos = [], nor = [], uv = [], idx = [];
  const out = new THREE.BufferGeometry();
  let base = 0;
  parts.forEach((list, gi) => {
    const start = idx.length;
    for (const g of list) {
      const P = g.attributes.position.array, N = g.attributes.normal.array, U = g.attributes.uv.array, I = g.index.array;
      for (let i = 0; i < P.length; i++) { pos.push(P[i]); nor.push(N[i]); }
      for (let i = 0; i < U.length; i++) uv.push(U[i]);
      for (let i = 0; i < I.length; i++) idx.push(I[i] + base);
      base += g.attributes.position.count;
    }
    out.addGroup(start, idx.length - start, gi);
  });
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setIndex(idx);
  return out;
}

// hull section at any z (interpolated)
function secAt(secs, z) {
  const first = secs[0], last = secs[secs.length - 1];
  if (z >= first.z) return first;
  if (z <= last.z) return last;
  for (let i = 0; i < secs.length - 1; i++) {
    const a = secs[i], b = secs[i + 1];
    if (z <= a.z && z >= b.z) {
      const t = (z - a.z) / (b.z - a.z || 1);
      return { z, u: lerp(a.u, b.u, t), hb: lerp(a.hb, b.hb, t), yc: lerp(a.yc, b.yc, t), yk: lerp(a.yk, b.yk, t), yd: lerp(a.yd, b.yd, t), ym: lerp(a.ym, b.ym, t), cr: a.cr };
    }
  }
  return first;
}

// half-width of the hull surface at height y
function surfX(s, y) {
  if (y >= s.ym) return s.hb * lerp(0.99, 1, clamp01((y - s.ym) / Math.max(1e-4, s.yd - s.ym)));
  if (y >= s.yc) return s.hb * lerp(0.97, 0.99, clamp01((y - s.yc) / Math.max(1e-4, s.ym - s.yc)));
  return s.hb * 0.97 * clamp01((y - s.yk) / Math.max(1e-4, s.yc - s.yk));
}

// outward direction of the hull side seen from above: [x, z]
function planNormal(secs, sd, z) {
  const a = secAt(secs, z - 0.04), b = secAt(secs, z + 0.04);
  const d = (b.hb - a.hb) / 0.08;
  const l = Math.hypot(1, d);
  return [sd / l, -d / l];
}

const deckY = (s, x) => s.yd + s.cr * (1 - Math.min(1, (x / s.hb) ** 2));

// a strip that hugs the hull side (stripes, decals). u runs from zA to zB, v from yLo to yHi.
function sidePatch(secs, sd, zA, zB, yLo, yHi, { off = 0.008, nu = 18, nv = 2, shear = 0 } = {}) {
  const zMin = secs[secs.length - 1].z + 0.05, zMax = secs[0].z - 0.002;
  const rows = [];
  for (let i = 0; i <= nv; i++) {
    const row = [];
    for (let j = 0; j <= nu; j++) {
      const f = j / nu;
      const z = Math.min(zMax, Math.max(zMin, lerp(zA, zB, f) + shear * (i / nv)));
      const s = secAt(secs, z);
      const y = lerp(yLo(s, f), yHi(s, f), i / nv);
      const [nx, nz] = planNormal(secs, sd, z);
      row.push([sd * surfX(s, y) + nx * off, y, z + nz * off]);
    }
    rows.push(row);
  }
  return gridGeo(rows, (p, i, j) => [j / nu, i / nv]);
}

// a stripe following the upper side band between fractions t0..t1 (0 = lower edge, 1 = gunwale)
const bandStripe = (secs, sd, zA, zB, t0, t1, o) =>
  sidePatch(secs, sd, zA, zB, (s) => lerp(s.ym, s.yd, t0), (s) => lerp(s.ym, s.yd, t1), o);

// a stripe painted on the deck, narrowing with the bow
function deckStripe(secs, xc, w, z0, z1, { off = 0.006, nu = 28, inset = 0.93 } = {}) {
  const rows = [];
  for (const t of [-0.5, 0, 0.5]) {
    const row = [];
    for (let j = 0; j <= nu; j++) {
      const z = lerp(z0, z1, j / nu);
      const s = secAt(secs, z);
      const lim = s.hb * inset;
      const x = Math.max(-lim, Math.min(lim, xc + t * w));
      row.push([x, deckY(s, x) + off, z]);
    }
    rows.push(row);
  }
  return gridGeo(rows, (p, i, j) => [j / nu, i / 2]);
}

// soft dark patch on the deck under a fitting, so it sits on the boat instead of floating
function contactShadow(g, secs, xc, zc, w, d) {
  g.add(part(deckStripe(secs, xc, w, zc - d / 2, zc + d / 2, { off: 0.004, nu: 8, inset: 1 }), aoMat()));
}

// decal hugging the hull side, centred at zc (text reads front-to-back correctly on both sides)
function sideDecal(g, secs, mat, sd, zc, w, h, tc = 0.5, off = 0.012) {
  const s = secAt(secs, zc);
  let yc = lerp(s.ym, s.yd, tc);
  yc = Math.min(yc, s.yd - 0.015 - h / 2);
  const [zA, zB] = sd > 0 ? [zc + w / 2, zc - w / 2] : [zc - w / 2, zc + w / 2];
  g.add(part(sidePatch(secs, sd, zA, zB, () => yc - h / 2, () => yc + h / 2, { off, nu: 10, nv: 4 }), mat));
}

function halo(color, size, x, y, z) {
  const s = new THREE.Sprite(haloMat(color));
  s.scale.setScalar(size);
  s.position.set(x, y, z);
  return s;
}

function lamp(g, color, x, y, z, r = 0.035, size = 0.24) {
  g.add(part(new THREE.SphereGeometry(r, 12, 8), lampMat(color), x, y, z));
  g.add(halo(color, size, x, y, z));
}

// rub rails along the gunwale, lifting strakes under the hull, and red/green navigation lights
function hullDressing(g, secs, m, { rail = m.metal, railR = 0.03, strakes = [0.4, 0.72], navZ = null, navSides = [-1, 1], navY = -0.035 } = {}) {
  for (const sd of [-1, 1]) {
    if (rail) {
      const pts = secs.filter((s, i) => i % 2 === 0 || i === secs.length - 1).map((s) => {
        const [nx, nz] = planNormal(secs, sd, s.z);
        return [sd * s.hb + nx * railR * 0.7, s.yd - railR * 0.6, s.z + nz * railR * 0.7];
      });
      g.add(part(tubeGeo(pts, railR, 6, false, 3), rail));
    }
    for (const f of strakes) {
      const pts = secs.filter((s) => s.u < 0.72).map((s) => [sd * s.hb * 0.97 * f, lerp(s.yk, s.yc, f) - 0.012, s.z]);
      if (pts.length > 2) g.add(part(tubeGeo(pts, 0.022, 4, false, 2), m.bottom));
    }
  }
  if (navZ !== null) {
    for (const sd of navSides) {
      const s = secAt(secs, navZ);
      const [nx, nz] = planNormal(secs, sd, navZ);
      lamp(g, sd < 0 ? '#ff2b2b' : '#25ff6a', sd * s.hb + nx * 0.035, s.yd + navY, navZ + nz * 0.035);
    }
  }
}

/* ---------- parts */

// wrap-around windscreen with a chrome top rail and posts (y up from its base, sides sweep back)
function windshield(w, h, sweep, glass, frame) {
  const g = new THREE.Group();
  const C = 18, R = 3;
  const zAt = (x) => sweep * Math.pow(Math.abs((2 * x) / w), 2.2);
  const rows = [];
  for (let i = 0; i <= R; i++) {
    const row = [];
    for (let j = 0; j <= C; j++) { const x = -w / 2 + (j / C) * w; row.push([x, (i / R) * h, zAt(x)]); }
    rows.push(row);
  }
  g.add(part(gridGeo(rows), glass));
  g.add(part(tubeGeo(rows[R], 0.022, 6, false, 2), frame));
  for (const sd of [-1, 1]) g.add(part(tubeGeo([[sd * w / 2, -0.05, zAt(w / 2)], [sd * w / 2, h, zAt(w / 2)]], 0.02, 6), frame));
  return g;
}

// bubble canopy with a frame ring and centre spine
function canopy(m, r, sx, sy, sz, frame) {
  const g = new THREE.Group();
  const dome = part(new THREE.SphereGeometry(r, 32, 14, 0, Math.PI * 2, 0, Math.PI / 2), m.glass);
  dome.scale.set(sx, sy, sz);
  g.add(dome);
  const ring = [], spine = [];
  for (let i = 0; i < 32; i++) { const a = (i / 32) * Math.PI * 2; ring.push([Math.cos(a) * r * sx, 0.01, Math.sin(a) * r * sz]); }
  for (let i = 0; i <= 16; i++) { const a = (i / 16) * Math.PI; spine.push([0, Math.sin(a) * r * sy, Math.cos(a) * r * sz]); }
  g.add(part(tubeGeo(ring, 0.03, 6, true, 2), frame));
  g.add(part(tubeGeo(spine, 0.022, 6, false, 2), frame));
  return g;
}

function steeringWheel(m, r = 0.16) {
  const w = new THREE.Group();
  w.add(part(new THREE.TorusGeometry(r, 0.022, 8, 28), m.rubber));
  w.add(part(new THREE.CylinderGeometry(0.035, 0.035, 0.05, 12), m.brushed, 0, 0, 0, Math.PI / 2));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
    w.add(part(new THREE.BoxGeometry(0.02, r, 0.012), m.brushed, (Math.cos(a) * r) / 2, (Math.sin(a) * r) / 2, 0, 0, 0, a - Math.PI / 2));
  }
  w.add(part(new THREE.CylinderGeometry(0.025, 0.025, 0.24, 8), m.dark, 0, 0, -0.12, Math.PI / 2));
  return w;
}

// outboard motor with a spinning three-blade propeller
function outboard(m, fx) {
  const g = new THREE.Group();
  g.add(part(rbox(0.46, 0.5, 0.56, 0.15, 3), m.trim, 0, 0.6, 0.06));
  g.add(part(rbox(0.47, 0.07, 0.57, 0.03), m.accent, 0, 0.53, 0.06));
  g.add(part(rbox(0.42, 0.2, 0.5, 0.07), m.dark, 0, 0.27, 0.07));
  g.add(part(rbox(0.17, 0.62, 0.25, 0.06), m.dark, 0, -0.1, 0.1));
  g.add(part(rbox(0.36, 0.025, 0.44, 0.012), m.brushed, 0, -0.33, 0.12));
  g.add(part(new THREE.CapsuleGeometry(0.07, 0.24, 4, 12), m.dark, 0, -0.45, 0.12, Math.PI / 2));
  g.add(part(rbox(0.03, 0.18, 0.12, 0.012), m.dark, 0, -0.57, 0.16));
  g.add(part(rbox(0.2, 0.2, 0.16, 0.04), m.dark, 0, 0.3, -0.2));
  const prop = new THREE.Group();
  prop.userData.keep = true;
  prop.add(part(new THREE.CylinderGeometry(0.04, 0.05, 0.1, 10), m.brushed, 0, 0, 0, Math.PI / 2));
  for (let i = 0; i < 3; i++) {
    const bl = new THREE.Group();
    bl.rotation.z = (i / 3) * Math.PI * 2;
    bl.add(part(rbox(0.13, 0.12, 0.016, 0.006, 1), m.brushed, 0, 0.1, 0, 0, 0.55, 0));
    prop.add(bl);
  }
  prop.position.set(0, -0.45, 0.31);
  g.add(prop);
  fx.props.push(prop);
  return g;
}

// jet nozzle: carbon shell, chrome lip, turbine cone and a glow that brightens with throttle and nitro
function jetNozzle(m, r, len, fx, shellMat = m.carbon) {
  const g = new THREE.Group();
  const prof = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    prof.push(new THREE.Vector2(r * (1.14 - 0.16 * t + 0.05 * Math.sin(t * Math.PI)), (t - 0.5) * len));
  }
  g.add(part(new THREE.LatheGeometry(prof, 28), shellMat, 0, 0, 0, Math.PI / 2));
  g.add(part(new THREE.CylinderGeometry(r * 0.9, r * 0.9, len * 0.98, 24, 1, true), m.dark, 0, 0, 0, Math.PI / 2));
  g.add(part(new THREE.TorusGeometry(r * 0.99, r * 0.09, 10, 28), m.metal, 0, 0, len / 2));
  g.add(part(new THREE.ConeGeometry(r * 0.32, r * 0.9, 16), m.brushed, 0, 0, len / 2 - r * 0.55, Math.PI / 2));
  g.add(part(new THREE.CircleGeometry(r * 0.92, 28), m.jet, 0, 0, len / 2 - 0.02));
  const h = new THREE.Sprite(m.jetHalo);
  h.position.set(0, 0, len / 2 + r * 0.6);
  h.userData.base = r * 3.2;
  h.scale.setScalar(h.userData.base);
  g.add(h);
  fx.halos.push(h);
  return g;
}

/* ---------- the six boats */

const BUILDERS = {
  runabout(def, m, fx) {
    const g = new THREE.Group();
    const L = def.length, W = def.width;
    const { geo, secs } = hullGeo({ L, W, H: def.height, keel: 0.26, bowRise: 0.42, deck: 0.3, sheer: 0.2, chine: -0.18 });
    g.add(new THREE.Mesh(geo, [m.bottom, m.accent, m.main, m.deck, m.main]));
    hullDressing(g, secs, m, { navZ: -1.55 });
    for (const sd of [-1, 1]) {
      g.add(part(bandStripe(secs, sd, L / 2, -L / 2 + 0.6, 0.5, 0.64), m.stripe));
      g.add(part(bandStripe(secs, sd, L / 2, -L / 2 + 0.75, 0.72, 0.78), m.stripe));
    }
    // wrap-around windscreen
    const ws = windshield(1.74, 0.42, 0.24, m.glass, m.metal);
    ws.position.set(0, 0.36, -0.55);
    ws.rotation.x = 0.5;
    g.add(ws);
    // helm console with lit gauges and a steering wheel
    const con = new THREE.Group();
    con.position.set(0.45, 0.5, -0.25);
    con.add(part(rbox(0.7, 0.42, 0.5, 0.09), m.trim));
    con.add(part(rbox(0.62, 0.1, 0.34, 0.04), m.trim, 0, 0.24, 0, 0.35));
    con.add(part(new THREE.PlaneGeometry(0.46, 0.2), m.gauge, 0, 0.29, 0.018, -1.22));
    const wheel = steeringWheel(m);
    wheel.position.set(0, 0.27, 0.3);
    wheel.rotation.x = -0.5;
    con.add(wheel);
    g.add(con);
    contactShadow(g, secs, 0.45, -0.25, 1.0, 0.85);
    contactShadow(g, secs, 0, 0.68, 1.9, 1.0);
    // bench seat and padded side bolsters
    g.add(part(rbox(1.5, 0.3, 0.55, 0.09), m.seat, 0, 0.45, 0.55));
    g.add(part(rbox(1.5, 0.45, 0.14, 0.06), m.seat, 0, 0.62, 0.86, 0.12));
    for (const sd of [-1, 1]) g.add(part(rbox(0.11, 0.1, 1.2, 0.045), m.seat, sd * 0.9, 0.36, 0.4));
    // bow rail on stanchions
    const yb = (z) => secAt(secs, z).yd + 0.26;
    const xb = (z) => secAt(secs, z).hb - 0.1;
    const rail = [];
    for (const z of [-0.75, -1.2, -1.65, -2.0]) rail.push([-xb(z), yb(z), z]);
    rail.push([0, yb(-2.3), -2.3]);
    for (const z of [-2.0, -1.65, -1.2, -0.75]) rail.push([xb(z), yb(z), z]);
    g.add(part(tubeGeo(rail, 0.018, 6), m.metal));
    for (const z of [-0.75, -1.4, -2.0]) {
      for (const sd of [-1, 1]) g.add(part(tubeGeo([[sd * xb(z), yb(z) - 0.3, z], [sd * xb(z), yb(z), z]], 0.014, 6), m.metal));
    }
    g.add(part(tubeGeo([[0, yb(-2.3) - 0.3, -2.3], [0, yb(-2.3), -2.3]], 0.014, 6), m.metal));
    // stern grab rails, cleats and the white stern light
    for (const sd of [-1, 1]) {
      g.add(part(tubeGeo([[sd * 0.55, 0.3, L / 2 - 0.1], [sd * 0.58, 0.48, L / 2 - 0.1], [sd * 0.85, 0.48, L / 2 - 0.14], [sd * 0.88, 0.3, L / 2 - 0.16]], 0.018, 6), m.metal));
      g.add(part(rbox(0.06, 0.035, 0.16, 0.015), m.brushed, sd * 0.78, 0.33, -1.0));
    }
    g.add(part(tubeGeo([[0.72, 0.3, L / 2 - 0.35], [0.72, 0.98, L / 2 - 0.35]], 0.016, 6), m.metal));
    lamp(g, '#fff4dc', 0.72, 1.0, L / 2 - 0.35, 0.04, 0.3);
    // outboard
    const ob = outboard(m, fx);
    ob.position.set(0, 0.05, L / 2 + 0.12);
    g.add(ob);
    for (const sd of [-1, 1]) sideDecal(g, secs, m.num, sd, -1.2, 0.6, 0.375);
    return { group: g, jets: [new THREE.Vector3(0, -0.35, L / 2 + 0.3)] };
  },

  sport(def, m, fx) {
    const g = new THREE.Group();
    const L = def.length, W = def.width;
    const { geo, secs } = hullGeo({ L, W, H: def.height, keel: 0.3, bowRise: 0.38, deck: 0.33, sheer: 0.16, nose: 1.4, chine: -0.17 });
    g.add(new THREE.Mesh(geo, [m.bottom, m.accent, m.main, m.main, m.accent]));
    hullDressing(g, secs, m, { rail: m.dark, navZ: -1.7 });
    // twin racing stripes on the deck and a speed stripe on each side
    for (const sx of [-0.18, 0.18]) g.add(part(deckStripe(secs, sx, 0.16, -L / 2 + 0.3, 1.0), m.stripe));
    for (const sd of [-1, 1]) {
      g.add(part(sidePatch(secs, sd, L / 2, -0.4, (s) => lerp(s.ym, s.yd, 0.1), (s) => lerp(s.ym, s.yd, 0.52), { shear: -0.35 }), m.stripe));
      sideDecal(g, secs, m.text, sd, 1.55, 0.5, 0.12, 0.8, 0.01);
    }
    const ws = windshield(1.5, 0.32, 0.18, m.glass, m.trim);
    ws.position.set(0, 0.42, -0.35);
    ws.rotation.x = 0.75;
    g.add(ws);
    // two bolstered bucket seats
    g.add(part(rbox(1.42, 0.12, 0.9, 0.04), m.dark, 0, 0.38, 0.5));
    for (const sx of [-0.36, 0.36]) {
      g.add(part(rbox(0.58, 0.16, 0.62, 0.07), m.seat, sx, 0.47, 0.48));
      g.add(part(rbox(0.58, 0.5, 0.14, 0.06), m.seat, sx, 0.7, 0.82, 0.16));
      for (const bx of [-0.26, 0.26]) g.add(part(rbox(0.09, 0.2, 0.58, 0.04), m.seat, sx + bx, 0.54, 0.5));
    }
    contactShadow(g, secs, 0, 0.55, 1.8, 1.3);
    contactShadow(g, secs, 0, 1.65, 1.8, 1.55);
    // engine hatch with a vented grille
    g.add(part(rbox(1.5, 0.22, 1.2, 0.09), m.trim, 0, 0.47, 1.65));
    g.add(part(rbox(1.16, 0.03, 0.86, 0.015), m.dark, 0, 0.58, 1.6));
    for (let i = 0; i < 6; i++) g.add(part(rbox(1.08, 0.03, 0.05, 0.012), m.brushed, 0, 0.597, 1.25 + i * 0.14));
    // rear spoiler
    for (const sx of [-0.6, 0.6]) g.add(part(finGeo([[2.15, -0.2], [2.5, -0.2], [2.52, 0.48], [2.3, 0.48]], 0.07), m.trim, sx, 0.52, 0));
    g.add(part(wingGeo(1.7, 0.42, 0.07), m.accent, 0, 1.0, 2.38));
    for (const sx of [-0.85, 0.85]) g.add(part(rbox(0.03, 0.16, 0.46, 0.012), m.accent, sx, 1.0, 2.38));
    lamp(g, '#fff4dc', 0, 1.05, 2.5, 0.035, 0.28);
    for (const sd of [-1, 1]) sideDecal(g, secs, m.num, sd, -1.0, 0.6, 0.375);
    return { group: g, jets: [new THREE.Vector3(0, -0.3, L / 2 + 0.1)] };
  },

  cat(def, m, fx) {
    const g = new THREE.Group();
    const L = def.length;
    for (const sx of [-1, 1]) {
      const h = hullGeo({ L, W: 0.86, H: def.height, keel: 0.34, bowRise: 0.4, deck: 0.3, sheer: 0.2, nose: 1.3, chine: -0.2, sternBeam: 0.85 });
      const hg = new THREE.Group();
      hg.position.x = sx * 0.98;
      hg.add(new THREE.Mesh(h.geo, [m.bottom, m.accent, m.main, m.main, m.main]));
      hullDressing(hg, h.secs, m, { railR: 0.022, strakes: [0.55], navZ: -L / 2 + 0.9, navSides: [sx] });
      hg.add(part(bandStripe(h.secs, sx, L / 2, -L / 2 + 0.5, 0.62, 0.8), m.stripe));
      sideDecal(hg, h.secs, m.num, sx, -1.3, 0.56, 0.35);
      g.add(hg);
      const ob = outboard(m, fx);
      ob.scale.setScalar(0.85);
      ob.position.set(sx * 0.98, 0.0, L / 2 + 0.1);
      g.add(ob);
    }
    // bridge deck with a non-skid top
    g.add(part(rbox(2.0, 0.2, L * 0.7, 0.07), m.main, 0, 0.36, 0.2));
    g.add(part(rbox(2.0, 0.035, L * 0.7 - 0.06, 0.015), m.deck2, 0, 0.47, 0.2));
    // cabin with tinted side windows and a bubble windscreen
    g.add(part(rbox(1.1, 0.42, 1.9, 0.14), m.trim, 0, 0.68, 0.35));
    for (const sd of [-1, 1]) g.add(part(rbox(0.02, 0.1, 1.2, 0.01), m.window, sd * 0.552, 0.69, 0.4));
    const cp = canopy(m, 0.62, 0.95, 0.75, 1.6, m.metal);
    cp.position.set(0, 0.88, -0.05);
    g.add(cp);
    g.add(part(tubeGeo([[-1.15, 0.42, -1.85], [0, 0.44, -1.86], [1.15, 0.42, -1.85]], 0.045, 8), m.metal));
    g.add(part(tubeGeo([[0, 0.89, 1.15], [0, 1.2, 1.15]], 0.016, 6), m.metal));
    lamp(g, '#fff4dc', 0, 1.22, 1.15, 0.04, 0.3);
    return { group: g, jets: [new THREE.Vector3(-0.98, -0.3, L / 2 + 0.25), new THREE.Vector3(0.98, -0.3, L / 2 + 0.25)] };
  },

  offshore(def, m, fx) {
    const g = new THREE.Group();
    const L = def.length, W = def.width;
    const { geo, secs } = hullGeo({ L, W, H: def.height, keel: 0.36, bowRise: 0.5, deck: 0.32, sheer: 0.18, nose: 1.35, chine: -0.18, band: 0.5 });
    g.add(new THREE.Mesh(geo, [m.bottom, m.accent, m.main, m.main, m.trim]));
    hullDressing(g, secs, m, { navZ: -2.2 });
    g.add(part(deckStripe(secs, 0, W * 0.55, -L / 2 + 0.25, 0.05), m.stripe));
    for (const sd of [-1, 1]) {
      g.add(part(sidePatch(secs, sd, L / 2, -2.3, (s) => lerp(s.ym, s.yd, 0.04), (s) => lerp(s.ym, s.yd, 0.3), { shear: -0.5 }), m.stripe));
      sideDecal(g, secs, m.text, sd, 2.35, 0.62, 0.15, 0.62, 0.01);
    }
    contactShadow(g, secs, 0, 0.1, 2.0, 3.9);
    contactShadow(g, secs, 0, 2.2, 1.75, 1.45);
    // cockpit tub and bubble canopy
    const tub = part(new THREE.CylinderGeometry(0.75, 0.75, 0.12, 40), m.trim, 0, 0.43, 0.1);
    tub.scale.set(1.05, 1, 2.3);
    g.add(tub);
    const cp = canopy(m, 0.75, 1.05, 0.62, 2.3, m.trim);
    cp.position.set(0, 0.48, 0.1);
    g.add(cp);
    // swept tail fins and wing
    for (const sx of [-0.85, 0.85]) g.add(part(finGeo([[2.4, 0], [3.1, 0], [3.15, 0.62], [2.85, 0.62]], 0.07), m.trim, sx, 0.45, 0));
    g.add(part(wingGeo(2.0, 0.6, 0.08), m.main, 0, 1.03, 2.85));
    for (const sx of [-1.0, 1.0]) g.add(part(rbox(0.04, 0.2, 0.62, 0.015), m.accent, sx, 1.03, 2.85));
    lamp(g, '#fff4dc', 0, 1.09, 2.95, 0.035, 0.28);
    // engine deck with twin air scoops
    g.add(part(rbox(1.4, 0.22, 1.1, 0.08), m.trim, 0, 0.45, 2.2));
    for (const sx of [-0.36, 0.36]) {
      g.add(part(rbox(0.34, 0.16, 0.55, 0.07), m.accent, sx, 0.6, 2.05));
      g.add(part(rbox(0.26, 0.09, 0.02, 0.01), m.dark, sx, 0.6, 1.775));
    }
    // chrome exhaust tips
    for (const sx of [-0.5, 0.5]) {
      g.add(part(new THREE.CylinderGeometry(0.1, 0.11, 0.35, 16, 1, true), m.metal, sx, 0.25, L / 2 + 0.05, Math.PI / 2));
      g.add(part(new THREE.CircleGeometry(0.095, 16), m.dark, sx, 0.25, L / 2 + 0.17));
    }
    for (const sd of [-1, 1]) {
      sideDecal(g, secs, m.num, sd, -1.5, 0.66, 0.41, 0.62);
      sideDecal(g, secs, m.num, sd, 1.4, 0.66, 0.41, 0.62);
    }
    return { group: g, jets: [new THREE.Vector3(-0.45, -0.38, L / 2 + 0.2), new THREE.Vector3(0.45, -0.38, L / 2 + 0.2)] };
  },

  hydro(def, m, fx) {
    const g = new THREE.Group();
    const L = def.length;
    const body = hullGeo({ L, W: 1.35, H: def.height, keel: 0.16, bowRise: 0.28, deck: 0.42, sheer: 0.1, nose: 1.7, chine: -0.12, band: 0.35 });
    g.add(new THREE.Mesh(body.geo, [m.bottom, m.accent, m.main, m.main, m.main]));
    hullDressing(g, body.secs, m, { rail: null, strakes: [0.5] });
    for (const sd of [-1, 1]) {
      g.add(part(bandStripe(body.secs, sd, L / 2, -L / 2 + 0.4, 0.08, 0.3), m.stripe));
      sideDecal(g, body.secs, m.num, sd, 0.95, 0.55, 0.34, 0.62);
    }
    // sponsons
    for (const sx of [-1, 1]) {
      const sp = hullGeo({ L: 3.4, W: 0.8, H: 0.95, keel: 0.18, bowRise: 0.35, deck: 0.4, sheer: 0.12, nose: 1.3, chine: -0.18, band: 0.4 });
      const sg = new THREE.Group();
      sg.position.set(sx * 1.12, -0.05, -1.25);
      sg.add(new THREE.Mesh(sp.geo, [m.bottom, m.accent, m.main, m.main, m.accent]));
      hullDressing(sg, sp.secs, m, { rail: null, strakes: [0.6], navZ: -1.2, navSides: [sx], navY: -0.03 });
      for (const lx of [-0.12, 0.1]) sg.add(part(deckStripe(sp.secs, sx * lx, 0.1, -1.15, 1.05), m.stripe));
      sideDecal(sg, sp.secs, m.text, sx, 0.25, 0.72, 0.17, 0.55, 0.01);
      g.add(sg);
    }
    // aerofoil wing between the sponsons
    g.add(part(wingGeo(2.4, 1.5, 0.14), m.main, 0, 0.28, -0.95));
    for (const sx of [-0.62, -0.42, 0.42, 0.62]) g.add(part(rbox(0.1, 0.13, 1.5, 0.04), m.accent, sx, 0.285, -0.95));
    for (let i = 0; i < 3; i++) g.add(part(deckStripe(body.secs, -0.2 + i * 0.2, 0.12, -0.7, 1.9), m.stripe));
    contactShadow(g, body.secs, 0, 0.25, 1.25, 2.2);
    // cockpit canopy and roll hoop
    const cp = canopy(m, 0.55, 0.95, 0.85, 1.7, m.carbon);
    cp.position.set(0, 0.47, 0.25);
    g.add(cp);
    g.add(part(new THREE.TorusGeometry(0.5, 0.05, 10, 24, Math.PI), m.accent, 0, 0.47, 0.55));
    // rear jet pods
    for (const sx of [-0.78, 0.78]) {
      g.add(part(rbox(0.7, 0.55, 1.3, 0.16), m.main, sx, 0.15, 2.3));
      g.add(part(rbox(0.72, 0.1, 1.32, 0.05), m.accent, sx, 0.3, 2.3));
      const n = jetNozzle(m, 0.32, 0.8, fx);
      n.position.set(sx, 0.05, L / 2 + 0.02);
      g.add(n);
    }
    // rear wing with the race number
    for (const sx of [-0.7, 0.7]) g.add(part(finGeo([[2.45, 0], [2.97, 0], [3.0, 0.75], [2.7, 0.75]], 0.08), m.accent, sx, 0.38, 0));
    g.add(part(rbox(2.2, 0.08, 0.7, 0.035), m.main, 0, 1.13, 2.72));
    g.add(part(new THREE.PlaneGeometry(0.6, 0.375), m.num, 0, 1.173, 2.72, -Math.PI / 2));
    g.add(part(rbox(0.66, 0.42, 0.03, 0.012), m.main, 0, 0.62, 2.71));
    g.add(part(new THREE.PlaneGeometry(0.6, 0.375), m.num, 0, 0.62, 2.73));
    lamp(g, '#fff4dc', 0, 1.18, 2.98, 0.035, 0.28);
    return { group: g, jets: [new THREE.Vector3(-0.78, -0.1, L / 2 + 0.4), new THREE.Vector3(0.78, -0.1, L / 2 + 0.4)], glow: true };
  },

  hover(def, m, fx) {
    const g = new THREE.Group();
    const L = def.length, W = def.width;
    const body = hullGeo({ L, W: W * 0.82, H: def.height, keel: 0.1, bowRise: 0.18, deck: 0.3, sheer: 0.05, nose: 2.0, chine: -0.14, beamPos: 0.3, band: 0.3 });
    g.add(new THREE.Mesh(body.geo, [m.dark, m.accent, m.main, m.main, m.accent]));
    hullDressing(g, body.secs, m, { rail: m.accent, strakes: [], navZ: -2.0 });
    const neon = new THREE.MeshBasicMaterial({ color: '#7dfcff', toneMapped: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
    for (const sx of [-1, 1]) {
      g.add(part(rbox(0.5, 0.42, L * 0.72, 0.17), m.accent, sx * (W / 2 - 0.12), 0.05, 0.4));
      g.add(part(new THREE.CapsuleGeometry(0.035, L * 0.68, 4, 10), neon, sx * (W / 2 + 0.15), 0.1, 0.4, Math.PI / 2));
      // tail fin with the race number on its outer face
      const fin = new THREE.Group();
      fin.position.set(sx * 0.55, 0.35, 0);
      fin.rotation.z = sx * 0.2;
      fin.add(part(finGeo([[2.15, 0], [2.85, 0], [3.0, 0.7], [2.65, 0.7]], 0.06), m.main));
      fin.add(part(new THREE.PlaneGeometry(0.4, 0.25), m.num, sx * 0.052, 0.3, 2.6, 0, sx * Math.PI / 2, 0));
      g.add(fin);
      const n = jetNozzle(m, 0.3, 0.7, fx, m.trim);
      n.position.set(sx * 0.62, 0.22, L / 2 - 0.05);
      g.add(n);
    }
    g.add(part(deckStripe(body.secs, 0, 0.06, -L * 0.42, L * 0.37, { off: 0.012 }), neon));
    contactShadow(g, body.secs, 0, 0.1, 1.45, 2.7);
    const cp = canopy(m, 0.55, 1.05, 0.7, 2.1, m.trim);
    cp.position.set(0, 0.32, 0.1);
    g.add(cp);
    g.add(part(rbox(2.5, 0.07, 0.6, 0.03), m.accent, 0, 1.05, 2.8));
    lamp(g, '#fff4dc', 0, 1.1, 3.0, 0.035, 0.28);
    return { group: g, jets: [new THREE.Vector3(-0.62, 0.0, L / 2 + 0.3), new THREE.Vector3(0.62, 0.0, L / 2 + 0.3)], glow: true, neon };
  },
};

/* ---------- assembly */

// Merge all the little parts into one mesh per material (fast to draw). Moving parts and lights stay separate.
function bake(root) {
  root.updateMatrixWorld(true);
  const buckets = new Map(), keep = [];
  const add = (mat, P, N, U, start, count) => {
    let b = buckets.get(mat);
    if (!b) buckets.set(mat, (b = []));
    b.push({ P: P.subarray(start * 3, (start + count) * 3), N: N.subarray(start * 3, (start + count) * 3), U: U ? U.subarray(start * 2, (start + count) * 2) : null, count });
  };
  const addMesh = (o) => {
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    g.applyMatrix4(o.matrixWorld);
    const n = g.attributes.position.count;
    const P = g.attributes.position.array, N = g.attributes.normal.array, U = g.attributes.uv ? g.attributes.uv.array : null;
    if (!Array.isArray(o.material)) { add(o.material, P, N, U, 0, n); return; }
    for (const gr of g.groups) {
      const mat = o.material[gr.materialIndex || 0];
      if (mat) add(mat, P, N, U, gr.start, Math.min(gr.count, n - gr.start));
    }
  };
  const walk = (o) => {
    for (const c of o.children) {
      if (c.userData.keep || c.isSprite) { keep.push(c); continue; }
      if (c.isMesh) addMesh(c);
      walk(c);
    }
  };
  walk(root);
  const out = new THREE.Group();
  for (const [mat, list] of buckets) {
    let n = 0;
    for (const s of list) n += s.count;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    let o = 0;
    for (const s of list) {
      pos.set(s.P, o * 3);
      nor.set(s.N, o * 3);
      if (s.U) uv.set(s.U, o * 2);
      o += s.count;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(geo, mat);
    if (mat.transparent) mesh.renderOrder = 1;
    out.add(mesh);
  }
  for (const k of keep) out.attach(k);
  return out;
}

export function createBoatModel(def, { paint = null, number = 7 } = {}) {
  const m = boatMaterials(def.colors, paint);
  m.num = decalMat(numberTexture(number));
  m.text = decalMat(textDecalTex('SUNWAKE'), def.colors.accent);
  const fx = { props: [], halos: [] };
  const build = BUILDERS[def.model] || BUILDERS.runabout;
  const res = build(def, m, fx);
  const root = new THREE.Group();
  root.add(bake(res.group));
  root.userData = { mats: m, jets: res.jets, def, glow: !!res.glow, neon: res.neon || null, props: fx.props, halos: fx.halos, jetLevel: 0.3 };
  return root;
}

export function repaintBoat(model, hex) {
  model.userData.mats.main.color.set(hex || model.userData.def.colors.main);
}

/** Per-frame touches: propellers spin with the throttle, jet glow flares with throttle and nitro. */
export function animateBoat(model, dt, body) {
  const u = model.userData;
  if (!u || !body) return;
  const th = Math.min(1, Math.abs(body.throttle || 0));
  if (u.props && u.props.length) {
    const spin = dt * (5 + 60 * th);
    for (const p of u.props) p.rotation.z += spin;
  }
  if (u.halos && u.halos.length) {
    const target = 0.3 + 0.7 * th + (body.boosting ? 1.3 : 0);
    u.jetLevel += (target - u.jetLevel) * Math.min(1, dt * 8);
    const k = u.jetLevel;
    u.mats.jet.color.setScalar(0.5 + 0.6 * k);
    u.mats.jetHalo.opacity = Math.min(1, 0.22 + 0.42 * k);
    for (const h of u.halos) h.scale.setScalar(h.userData.base * (0.7 + 0.45 * k));
  }
}

export function disposeObject(obj) {
  const cached = new Set(texCache.values());
  obj.traverse((o) => {
    if (o.geometry && !o.isSprite) o.geometry.dispose();
    if (o.material) {
      for (const mt of [].concat(o.material)) {
        if (mt.userData && mt.userData.shared) continue;
        if (mt.map && !cached.has(mt.map)) mt.map.dispose();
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
