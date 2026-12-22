// The YACHT: a real-size 50 m superyacht, built from code. Forward is -Z and the waterline is y = 0.
// LOW graphics draw the hull, decks, superstructure, windows and the owner's name; AUTO and HIGH add
// railings, furniture, the jacuzzi, anchors, portholes, radars, antennas, flags, lights and other fittings.
import * as THREE from 'three';
import { G } from './round.js';

const DS = THREE.DoubleSide;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

/* ================================================================ the name on the hull */

// lettering styles (font, capitals, letter spacing in em, size), shared with the naming screen
export const YACHT_FONTS = {
  classic: { css: '700 1em "Cinzel", Georgia, "Times New Roman", serif', upper: true, spacing: 0.08, size: 0.95 },
  script: { css: '400 1em "Great Vibes", "Brush Script MT", cursive', upper: false, spacing: 0, size: 1.3 },
  modern: { css: '600 1em "Montserrat", "Helvetica Neue", Arial, sans-serif', upper: true, spacing: 0.3, size: 0.85 },
  elegant: { css: 'italic 700 1em "Playfair Display", Georgia, serif', upper: false, spacing: 0.02, size: 1.05 },
  bold: { css: '400 1em Anton, Impact, "Arial Narrow", sans-serif', upper: true, spacing: 0.05, size: 1 },
  future: { css: '700 1em "Orbitron", "Arial Black", Arial, sans-serif', upper: true, spacing: 0.12, size: 0.8 },
};
// lettering finishes: colour ramp (top to bottom), outline, and how metallic it looks
export const YACHT_INK = {
  chrome: { grad: [[0, '#ffffff'], [0.42, '#cfd4db'], [0.56, '#8b939e'], [1, '#eef1f5']], edge: 'rgba(64,72,84,0.85)', metal: 0.75, rough: 0.2 },
  gold: { grad: [[0, '#fff2c2'], [0.42, '#e6bd62'], [0.56, '#b0842b'], [1, '#f7da8f']], edge: 'rgba(104,72,18,0.85)', metal: 0.75, rough: 0.24 },
  black: { grad: [[0, '#454a53'], [0.5, '#16181c'], [1, '#050506']], edge: null, metal: 0.15, rough: 0.25 },
  navy: { grad: [[0, '#3b5ba0'], [0.5, '#1f3366'], [1, '#101c3c']], edge: null, metal: 0.15, rough: 0.3 },
};
const DEFAULT_YACHT = { name: 'SUNWAKE', style: 'classic', color: 'chrome' };
const fontAt = (st, px) => st.css.replace('1em', px + 'px');
export const yachtText = (y) => ((YACHT_FONTS[y.style] || YACHT_FONTS.classic).upper ? y.name.toUpperCase() : y.name);
/** CSS background for lettering in this finish (used with background-clip: text). */
export const inkCss = (color) => `linear-gradient(180deg, ${(YACHT_INK[color] || YACHT_INK.chrome).grad.map(([o, c]) => `${c} ${Math.round(o * 100)}%`).join(', ')})`;

function drawName(ctx, w, h, y) {
  const st = YACHT_FONTS[y.style] || YACHT_FONTS.classic;
  const ink = YACHT_INK[y.color] || YACHT_INK.chrome;
  const text = yachtText(y);
  ctx.clearRect(0, 0, w, h);
  let px = Math.round(h * 0.6 * st.size);
  const width = (p) => {
    ctx.font = fontAt(st, p);
    if (!st.spacing) return ctx.measureText(text).width;
    let t = 0;
    for (const ch of text) t += ctx.measureText(ch).width + st.spacing * p;
    return t - st.spacing * p;
  };
  let tw = width(px);
  const maxW = w * 0.92;
  if (tw > maxW) { px = Math.floor((px * maxW) / tw); tw = width(px); }
  ctx.font = fontAt(st, px);
  const mt = ctx.measureText(text);
  const asc = mt.actualBoundingBoxAscent || px * 0.72, desc = mt.actualBoundingBoxDescent || px * 0.12;
  const base = h / 2 + (asc - desc) / 2;
  const glyphs = [];
  if (st.spacing) {
    let x = (w - tw) / 2;
    for (const ch of text) { glyphs.push([ch, x]); x += ctx.measureText(ch).width + st.spacing * px; }
  } else glyphs.push([text, (w - tw) / 2]); // script letters join up, so draw them in one go
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const run = (dx, dy, stroke = false) => {
    for (const [s, x] of glyphs) stroke ? ctx.strokeText(s, x + dx, base + dy) : ctx.fillText(s, x + dx, base + dy);
  };
  // raised letters: a soft shadow on the hull below each letter
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.34)';
  ctx.filter = 'blur(3px)';
  run(2, 5);
  ctx.restore();
  const g = ctx.createLinearGradient(0, base - asc, 0, base + desc);
  for (const [o, c] of ink.grad) g.addColorStop(o, c);
  ctx.fillStyle = g;
  run(0, 0);
  if (ink.edge) {
    ctx.strokeStyle = ink.edge;
    ctx.lineWidth = Math.max(1, px / 75);
    run(0, 0, true);
  }
}

function makePlate(y, env) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const mat = new THREE.MeshStandardMaterial({
    map: tex, transparent: true, depthWrite: false, side: DS, envMap: env,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  const plate = { canvas, tex, mat, y: null };
  paintPlate(plate, y);
  return plate;
}

function paintPlate(plate, y) {
  plate.y = y;
  const ink = YACHT_INK[y.color] || YACHT_INK.chrome;
  plate.mat.metalness = ink.metal;
  plate.mat.roughness = ink.rough;
  const draw = () => {
    if (plate.y !== y) return;
    drawName(plate.canvas.getContext('2d'), plate.canvas.width, plate.canvas.height, y);
    plate.tex.needsUpdate = true;
  };
  draw();
  // web fonts load on first use: draw again once the lettering font is here
  const st = YACHT_FONTS[y.style] || YACHT_FONTS.classic;
  if (typeof document !== 'undefined' && document.fonts && document.fonts.load) document.fonts.load(fontAt(st, 64), yachtText(y)).then(draw).catch(() => {});
}

/** Repaint the name on a yacht model already in the scene (live preview while naming). */
export function renameYacht(model, y) {
  const p = model && model.userData && model.userData.nameplate;
  if (p && y) paintPlate(p, y);
}

/* ================================================================ hull lines (metres) */

const Z_BOW = -25;     // top of the stem
const Z_STEM = -21.2;  // where the stem meets the water
const Z_T = 21.6;      // transom: the back of the main deck
const Z_LOW = 24.2;    // end of the lower stern block under the swim platform
const BEAM = 4.65;     // half beam
const DECK = 2.6;      // main deck height at the stern
const PLAT = 0.5;      // swim platform height

const sb = (z) => clamp((z - Z_BOW) / (Z_T - Z_BOW), 0, 1);
const sheerY = (z) => 2.85 + 2.35 * Math.pow(1 - sb(z), 2.4);
const deckY = (z) => Math.max(DECK, sheerY(z) - 1.0);
const aftTaper = (z) => (z > 10 ? 1 - 0.05 * ((Math.min(z, Z_LOW) - 10) / (Z_LOW - 10)) ** 2 : 1);
function halfBeam(z) {
  const u = clamp((0.42 - sb(z)) / 0.42, 0, 1);
  return BEAM * Math.pow(Math.max(0, 1 - Math.pow(u, 2.3)), 0.72) * aftTaper(z);
}
function wlBeam(z) {
  if (z <= Z_STEM) return 0;
  const u = clamp((-4 - z) / (-4 - Z_STEM), 0, 1);
  return 0.94 * BEAM * Math.pow(Math.max(0, 1 - u * u), 0.75) * aftTaper(z);
}
function keelY(z) {
  if (z < Z_STEM) return 5.2 * Math.pow((Z_STEM - z) / (Z_STEM - Z_BOW), 1 / 0.85); // raked stem above the water
  if (z < -14) { const t = (z - Z_STEM) / (-14 - Z_STEM); return -2.5 * Math.pow(1 - (1 - t) ** 2, 0.6); }
  if (z > 8) return -2.5 + 2.0 * Math.pow((Math.min(z, Z_LOW) - 8) / (Z_LOW - 8), 1.5);
  return -2.5;
}
/** Half width of the hull at length z and height y: round bilge below the water, flared topsides above. */
function hullX(z, y) {
  const ys = sheerY(z), hb = halfBeam(z), yk = keelY(z);
  if (y <= yk) return 0;
  if (yk >= 0) return hb * Math.pow(clamp((y - yk) / Math.max(1e-3, ys - yk), 0, 1), 1.35);
  const hw = wlBeam(z);
  if (y <= 0) { const t = (y - yk) / -yk; return hw * (1 - Math.pow(1 - t, 2.4)); }
  return hw + (hb - hw) * Math.pow(clamp(y / ys, 0, 1), 1.35);
}
function hullN(z, y) { // outward normal on the starboard side
  const e = 0.02;
  const dz = (hullX(z + e, y) - hullX(z - e, y)) / (2 * e);
  const dy = (hullX(z, y + e) - hullX(z, y - e)) / (2 * e);
  const l = Math.hypot(1, dy, dz);
  return [1 / l, -dy / l, -dz / l];
}
const stations = (z0, z1, n, pow = 1) => Array.from({ length: n + 1 }, (_, i) => z0 + (z1 - z0) * Math.pow(i / n, pow));

/* ================================================================ the builder */

export function buildYacht(def, m, fx, H, opts = {}) {
  const { part, rbox, tubeGeo, gridGeo, fanGeo, finGeo, lamp } = H;
  const env = H.env();
  const hi = !!m.hi;
  const g = new THREE.Group();
  // detail parts: on GRAPHICS LOW they are built off to the side and thrown away at the end
  const d = hi ? H.detailGroup(g) : new THREE.Group();
  const V = (x, y, z) => new THREE.Vector3(x, y, z);

  /* ---------- materials (stored on m so they are freed with the boat) */
  const std = (o) => new THREE.MeshStandardMaterial({ envMap: env, side: DS, ...o });
  const lift = (mat) => { const c = mat.clone(); c.polygonOffset = true; c.polygonOffsetFactor = -2; c.polygonOffsetUnits = -4; return c; };
  const M = (m.yacht = {
    bottom: std({ color: '#1f2a3c', roughness: 0.72 }),
    deck: hi ? m.teak : std({ color: '#b28a60', roughness: 0.82 }),
    cushion: hi
      ? new THREE.MeshPhysicalMaterial({
        color: '#ede5d3', map: H.upholsteryTex(), bumpMap: H.upholsteryTex(true), bumpScale: 1.2, roughness: 0.75,
        sheen: 0.5, sheenRoughness: 0.6, sheenColor: '#fff4dc', envMap: env, side: DS,
      })
      : std({ color: '#e6dcc8', roughness: 0.85 }),
    glassPatch: lift(m.window),
    frame: lift(m.metal),
    groove: lift(std({ color: '#2a3039', roughness: 0.5 })),
    radome: new THREE.MeshPhysicalMaterial({ color: '#2b2f36', roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.12, envMap: env, side: DS }),
    gold: std({ color: '#d9b265', roughness: 0.22, metalness: 1 }),
    water: new THREE.MeshPhysicalMaterial({ color: '#3fcadd', roughness: 0.04, clearcoat: 1, emissive: '#0b5563', emissiveIntensity: 0.6, envMap: env, side: DS }),
    wood: std({ color: '#5e3c24', roughness: 0.4, metalness: 0.05 }),
    flag: std({ map: flagTex(), roughness: 0.8 }),
    blue: std({ color: '#2457c5', roughness: 0.8 }),
  });

  /* ---------- geometry helpers */
  const orient = (geo, dx, dy, dz) => {
    const n = geo.attributes.normal.array;
    let s = 0;
    for (let i = 0; i < n.length; i += 3) s += n[i] * dx + n[i + 1] * dy + n[i + 2] * dz;
    if (s >= 0) return geo;
    const idx = geo.index.array;
    for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
    geo.computeVertexNormals();
    return geo;
  };
  // one band of the hull (keel to sheer is split into antifouling, boot stripe and topsides)
  const band = (sd, zs, lo, hi2, n, topY) => {
    const rows = zs.map((z) => {
      const yk = keelY(z), yt = topY(z);
      const a = clamp(lo, yk, yt), b = clamp(hi2, yk, yt);
      const row = [];
      for (let j = 0; j < n; j++) { const y = lerp(a, b, j / (n - 1)); row.push([sd * hullX(z, y), y, z]); }
      return row;
    });
    return orient(gridGeo(rows, (p) => [p[2] / 5, p[1] / 5]), sd, 0, 0);
  };
  // a patch lying on the hull side (windows, grooves, the name); u runs left to right as seen from outside
  const hullPatch = (sd, z0, z1, y0, y1, nz, ny, off = 0.016) => {
    const rows = [];
    for (let i = 0; i <= ny; i++) {
      const y = lerp(y0, y1, i / ny), row = [];
      for (let j = 0; j <= nz; j++) {
        const z = sd > 0 ? lerp(z1, z0, j / nz) : lerp(z0, z1, j / nz);
        const n = hullN(z, y), x = hullX(z, y);
        row.push([sd * (x + n[0] * off), y + n[1] * off, z + n[2] * off]);
      }
      rows.push(row);
    }
    return orient(gridGeo(rows, (p, i, j) => [j / nz, i / ny]), sd, 0, 0);
  };
  // flat face across the hull at length z, from y0 to y1, facing aft
  const crossFace = (z, y0, y1, n) => {
    const rows = [];
    for (let i = 0; i <= n; i++) { const y = lerp(y0, y1, i / n), x = hullX(z, y); rows.push([[-x, y, z], [0, y, z], [x, y, z]]); }
    return orient(gridGeo(rows, (p) => [p[0] / 5, p[1] / 5]), 0, 0, 1);
  };
  // plan of a deck house or deck slab: pointed nose at zf, straight sides, rounded corners at the flat back (zb)
  const plan = (zf, zb, hw, o) => {
    const { nose, p = 1.8, r = 0.6, inset = null, n = 14, ns = 8 } = o;
    const right = [];
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * Math.PI * 0.5;
      right.push([hw * Math.pow(Math.sin(t), 2 / p), zf + nose * (1 - Math.pow(Math.cos(t), 2 / p))]);
    }
    const z0 = zf + nose, z1 = zb - r;
    for (let i = 1; i <= ns; i++) right.push([hw, lerp(z0, z1, i / ns)]);
    for (let i = 1; i <= 5; i++) { const a = (i / 5) * Math.PI * 0.5; right.push([hw - r + r * Math.cos(a), z1 + r * Math.sin(a)]); }
    if (inset != null) for (const q of right) q[0] = Math.min(q[0], Math.max(0.02, halfBeam(q[1]) - inset));
    return [...right.map(([x, z]) => [-x, z]), ...right.slice(1).reverse()];
  };
  const offsetLoop = (pts, dd) => pts.map((q, i) => {
    const a = pts[(i - 1 + pts.length) % pts.length], b = pts[(i + 1) % pts.length];
    let tx = b[0] - a[0], tz = b[1] - a[1];
    const l = Math.hypot(tx, tz) || 1;
    tx /= l; tz /= l;
    return [q[0] - tz * dd, q[1] + tx * dd];
  });
  const ring = (pts, y) => [...pts, pts[0]].map(([x, z]) => [x, y, z]);
  const wall = (A, yA, B, yB) => gridGeo([ring(A, yA), ring(B, yB)], (p, i, j) => [j / 6, i]); // bottom ring first: faces out
  const ledge = (outer, inner, y, dir) => orient(gridGeo([ring(outer, y), ring(inner, y)]), 0, dir, 0);
  const cap = (pts, y, dir, uvs = (p) => [p[0] / 1.2, p[2] / 2.4]) => orient(fanGeo(pts.map(([x, z]) => [x, y, z]), uvs), 0, dir, 0);
  // stainless railing: posts every `step` metres from the base line up to the top line, a top rail and a middle wire
  const rail = (base, top, step = 1.6, r = 0.028, closed = false) => {
    d.add(part(tubeGeo(top, r, 6, closed, 2), m.metal));
    d.add(part(tubeGeo(base.map((b, i) => [b[0], (b[1] + top[i][1]) / 2, b[2]]), r * 0.45, 4, closed, 2), m.metal));
    let acc = step;
    for (let i = 0; i < base.length; i++) {
      if (i > 0) acc += Math.hypot(base[i][0] - base[i - 1][0], base[i][2] - base[i - 1][2]);
      if (acc < step && i !== base.length - 1) continue;
      acc = 0;
      const h = top[i][1] - base[i][1];
      if (h > 0.05) d.add(part(new G.CylinderGeometry(r * 0.75, r * 0.9, h, 6), m.metal, base[i][0], base[i][1] + h / 2, base[i][2]));
    }
  };
  // a deck house: white walls with a recessed band of dark glass all the way round
  const house = (zf, zb, hw, o, [y0, w0, w1, y1]) => {
    const A = plan(zf(y0), zb, hw, o), Bw = plan(zf(w0), zb, hw, o), Cw = plan(zf(w1), zb, hw, o), D = plan(zf(y1), zb, hw, o);
    const Bi = offsetLoop(Bw, -0.07), Ci = offsetLoop(Cw, -0.07);
    g.add(part(wall(A, y0, Bw, w0), m.trim));
    g.add(part(ledge(Bw, Bi, w0, 1), m.trim));
    g.add(part(wall(Bi, w0, Ci, w1), m.window));
    g.add(part(ledge(Cw, Ci, w1, -1), m.trim));
    g.add(part(wall(Cw, w1, D, y1), m.trim));
    // mullions between the panes: every other outline point of one side, mirrored to the other
    const Bm = offsetLoop(Bw, -0.035), Cm = offsetLoop(Cw, -0.035), half = (Bw.length + 1) / 2;
    for (let k = 2; k < half; k += 2) {
      for (const s of [-1, 1]) {
        d.add(part(tubeGeo([[s * Math.abs(Bm[k][0]), w0, Bm[k][1]], [s * Math.abs(Cm[k][0]), w1, Cm[k][1]]], 0.04, 4, false, 1), m.trim));
      }
    }
    return D;
  };
  // an overhanging deck slab with a chamfered edge: teak on top, white underneath
  const slab = (zf, zb, hw, o, y0, y1, under, topMat) => {
    const T = plan(zf, zb, hw, o), Bt = offsetLoop(T, -under);
    g.add(part(wall(Bt, y0, T, y1), m.trim));
    g.add(part(cap(T, y1, 1), topMat));
    g.add(part(cap(Bt, y0, -1), m.trim));
    return T;
  };

  /* ---------- hull */
  const ZS = stations(Z_BOW, Z_T, 64, 1.3), ZL = stations(Z_T, Z_LOW, 4);
  const toSheer = (z) => sheerY(z), toPlat = () => PLAT;
  for (const sd of [-1, 1]) {
    for (const [zs, top] of [[ZS, toSheer], [ZL, toPlat]]) {
      g.add(part(band(sd, zs, -9, -0.08, 10, top), M.bottom));
      g.add(part(band(sd, zs, -0.08, 0.32, 3, top), m.accent));
      g.add(part(band(sd, zs, 0.32, 9, zs === ZS ? 12 : 3, top), m.main));
    }
  }
  // transom above the swim platform, and the back of the lower block under it
  g.add(part(crossFace(Z_T, PLAT, DECK, 10), m.main));
  g.add(part(crossFace(Z_LOW, keelY(Z_LOW), -0.08, 4), M.bottom));
  g.add(part(crossFace(Z_LOW, -0.08, 0.32, 1), m.accent));
  g.add(part(crossFace(Z_LOW, 0.32, PLAT, 1), m.main));
  // deck, bulwarks and the cap rail along the top of the hull
  const DZ = ZS.filter((z) => halfBeam(z) > 0.3);
  const insOf = (z) => Math.min(0.14, halfBeam(z) * 0.4);
  // half width of the deck: the hull gets narrower further down, so near the bow the deck must stay inside it
  const deckW = (z) => { const ins = insOf(z), w = halfBeam(z) - ins; return Math.max(w * 0.3, Math.min(w, hullX(z, deckY(z) + 0.05) - ins * 0.6)); };
  g.add(part(orient(gridGeo(DZ.map((z) => {
    const hb = halfBeam(z), w = deckW(z), y = deckY(z);
    return Array.from({ length: 9 }, (_, j) => { const x = lerp(w, -w, j / 8); return [x, y + 0.05 * (1 - (x / hb) ** 2), z]; });
  }), (p) => [p[0] / 1.2, p[2] / 2.4]), 0, 1, 0), M.deck));
  for (const sd of [-1, 1]) {
    g.add(part(orient(gridGeo(DZ.map((z) => [[sd * deckW(z), deckY(z), z], [sd * (halfBeam(z) - insOf(z)), sheerY(z), z]])), -sd, 0, 0), m.trim));
    g.add(part(orient(gridGeo(DZ.map((z) => { const hb = halfBeam(z), y = sheerY(z); return [[sd * (hb - insOf(z)), y, z], [sd * hb, y, z]]; })), 0, 1, 0), m.trim));
    const hb = halfBeam(Z_T), ins = insOf(Z_T);
    g.add(part(orient(gridGeo([[[sd * (hb - ins), DECK, Z_T], [sd * hb, DECK, Z_T]], [[sd * (hb - ins), sheerY(Z_T), Z_T], [sd * hb, sheerY(Z_T), Z_T]]]), 0, 0, 1), m.main));
  }
  {
    // close the very tip of the bow
    const tip = ZS.filter((z) => z <= DZ[0]);
    const loop = [[0, sheerY(Z_BOW), Z_BOW], ...tip.slice(1).map((z) => [halfBeam(z), sheerY(z), z]), ...tip.slice(1).reverse().map((z) => [-halfBeam(z), sheerY(z), z])];
    g.add(part(orient(fanGeo(loop, (p) => [p[0], p[2]]), 0, 1, 0), m.trim));
    // and the front end of the foredeck well behind it
    const z0 = DZ[0], w = halfBeam(z0) - insOf(z0), wd = deckW(z0);
    g.add(part(orient(gridGeo([[[-wd, deckY(z0), z0], [wd, deckY(z0), z0]], [[-w, sheerY(z0), z0], [w, sheerY(z0), z0]]]), 0, 0, 1), m.trim));
  }

  /* ---------- stern: swim platform, the two outside staircases, beach club door and the name */
  g.add(part(rbox(8.2, 0.12, 4.2, 0.05, 1), M.deck, 0, PLAT, 23.5));
  const RISE = (DECK - 0.56) / 8;
  for (const sd of [-1, 1]) {
    for (let k = 1; k <= 8; k++) {
      const yt = 0.56 + k * RISE, z0 = Z_T + (8 - k) * 0.3;
      g.add(part(rbox(1.42, yt - 0.5, 0.3, 0.02, 1), m.trim, sd * 3.5, (yt + 0.5) / 2, z0 + 0.15));
      if (hi) d.add(part(rbox(1.4, 0.03, 0.31, 0.01, 1), M.deck, sd * 3.5, yt + 0.012, z0 + 0.15));
    }
    // hull side carried down beside the stairs
    g.add(part(finGeo([[Z_T - 0.05, 0.5], [Z_LOW - 0.05, 0.5], [Z_LOW - 0.05, 0.98], [Z_T - 0.05, sheerY(Z_T)]], 0.16), m.main, sd * 4.33, 0, 0));
    // handrails: inner rail on posts, and a rail along the top of the side wall
    const x = sd * 2.86;
    d.add(part(tubeGeo([[x, 1.55, 24.05], [x, 3.55, 21.75]], 0.026, 6, false, 1), m.metal));
    for (const t of [0.1, 0.5, 0.9]) {
      const zz = lerp(24.0, 21.8, t), yb = 0.56 + RISE * clamp(Math.ceil((24.0 - zz) / 0.3), 1, 8), yr = lerp(1.55, 3.55, (24.05 - zz) / 2.3);
      d.add(part(new G.CylinderGeometry(0.02, 0.02, yr - yb, 6), m.metal, x, (yr + yb) / 2, zz));
    }
    d.add(part(tubeGeo([[sd * 4.33, 1.12, 24.1], [sd * 4.33, 3.0, 21.62]], 0.028, 6, false, 1), m.metal));
  }
  g.add(part(new THREE.PlaneGeometry(3.4, 0.9), M.glassPatch, 0, 1.05, Z_T + 0.012));
  for (const [w, h, x, y] of [[3.52, 0.05, 0, 1.52], [3.52, 0.05, 0, 0.58], [0.05, 0.98, -1.74, 1.05], [0.05, 0.98, 1.74, 1.05], [0.04, 0.9, 0, 1.05]]) {
    d.add(part(rbox(w, h, 0.04, 0.012, 1), m.metal, x, y, Z_T + 0.02));
  }
  const plate = makePlate(opts.yacht || DEFAULT_YACHT, env);
  g.add(part(new THREE.PlaneGeometry(5.3, 1.325), plate.mat, 0, 2.1, Z_T + 0.016));
  for (const sd of [-1, 1]) g.add(part(hullPatch(sd, 11.8, 18.6, 1.15, 2.85, 24, 4, 0.018), plate.mat));
  // swim ladder and the stern light
  H.ladder(d, m, 0, 0.5, 25.45, 1.0, 0.44, 3);
  lamp(d, '#ffffff', 0, DECK - 0.12, Z_T + 0.04, 0.04, 0.35);

  /* ---------- hull windows, portholes, grooves, anchors, exhausts */
  for (let i = 0; i < 8; i++) {
    const z = -18.6 + i * 1.25;
    for (const sd of [-1, 1]) {
      g.add(part(hullPatch(sd, z - 0.31, z + 0.31, 2.25, 3.3, 2, 3, 0.024), M.glassPatch));
      d.add(part(hullPatch(sd, z - 0.37, z + 0.37, 2.19, 3.36, 2, 3, 0.017), M.frame));
    }
  }
  for (const z of [-14.2, -13.2, -8.6, -7.6, -3.2, -2.2, 2.2, 3.2, 7.6, 8.6]) {
    for (const sd of [-1, 1]) {
      g.add(part(hullPatch(sd, z - 0.19, z + 0.19, 1.06, 1.42, 2, 2, 0.024), M.glassPatch));
      d.add(part(hullPatch(sd, z - 0.25, z + 0.25, 1.0, 1.48, 2, 2, 0.017), M.frame));
    }
  }
  for (const sd of [-1, 1]) {
    // shadow-line grooves along the hull (broken where the name sits)
    d.add(part(hullPatch(sd, -19.6, 11.2, 1.76, 1.81, 60, 1, 0.012), M.groove));
    d.add(part(hullPatch(sd, 19.2, 21.5, 1.76, 1.81, 5, 1, 0.012), M.groove));
    d.add(part(hullPatch(sd, 4.0, 21.5, 0.7, 0.74, 34, 1, 0.012), M.groove));
    // side boarding door outline and the exhaust outlets
    for (const [z0, z1, y0, y1] of [[9.5, 10.7, 2.37, 2.4], [9.5, 10.7, 0.95, 0.98], [9.5, 9.53, 0.95, 2.4], [10.67, 10.7, 0.95, 2.4]]) {
      d.add(part(hullPatch(sd, z0, z1, y0, y1, 2, 1, 0.012), M.groove));
    }
    for (const z of [18.9, 19.8]) d.add(part(hullPatch(sd, z, z + 0.62, 0.5, 0.66, 2, 1, 0.014), M.groove));
    // anchor in a recessed pocket with a gold rim
    const z = -20.3, y = 3.2, n = hullN(z, y), hx = hullX(z, y);
    const P = V(sd * (hx + n[0] * 0.03), y + n[1] * 0.03, z + n[2] * 0.03);
    const look = P.clone().add(V(sd * n[0], n[1], n[2]));
    const pocket = new THREE.Group(), fit = new THREE.Group();
    for (const o of [pocket, fit]) { o.position.copy(P); o.lookAt(look); }
    const disc = part(new G.CircleGeometry(1, 28), M.groove);
    disc.scale.set(0.62, 0.46, 1);
    pocket.add(disc);
    const rim = part(new G.TorusGeometry(1, 0.06, 6, 28), M.gold, 0, 0, 0.01);
    rim.scale.set(0.62, 0.46, 0.5);
    fit.add(rim);
    fit.add(part(rbox(0.09, 0.62, 0.07, 0.025, 1), m.metal, 0, 0.02, 0.05));
    fit.add(part(rbox(0.52, 0.08, 0.08, 0.03, 1), m.metal, 0, -0.3, 0.05));
    for (const s of [-1, 1]) fit.add(part(rbox(0.1, 0.24, 0.07, 0.03, 1), m.metal, s * 0.25, -0.2, 0.05, 0, 0, s * 0.5));
    fit.add(part(new G.TorusGeometry(0.06, 0.018, 6, 12), m.metal, 0, 0.36, 0.05));
    g.add(pocket);
    d.add(fit);
  }

  /* ---------- main deck house (salon) and its aft deck */
  house((y) => -8.0 + 0.6 * (y - 2.55), 13.6, 3.6, { nose: 5.5, p: 1.8, r: 0.7, inset: 1.0, n: 14, ns: 8 }, [2.55, 3.15, 5.2, 5.5]);
  g.add(part(new THREE.PlaneGeometry(4.8, 0.55), M.glassPatch, 0, 2.89, 13.612));
  for (const x of [-2.4, -0.8, 0.8, 2.4]) d.add(part(rbox(0.06, 2.6, 0.05, 0.015, 1), m.trim, x, 3.9, 13.6));
  // upper deck floor overhanging the aft deck
  const UDS = slab(-8.3, 19.0, 4.3, { nose: 8.5, p: 1.9, r: 1.5, inset: 0.3, n: 16, ns: 10 }, 5.5, 5.85, 0.2, M.deck);
  // aft deck lounge: sofa across the stern, coffee table, two armchairs
  const furniture = [];
  furniture.push([sofa(4.8), 0, DECK + 0.02, 20.2, 0]);
  furniture.push([table(2.2, 0.95, 0.4), 0, DECK + 0.02, 18.75, 0]);
  for (const x of [-1.25, 1.25]) furniture.push([sofa(0.95, 0.85), x, DECK + 0.02, 17.2, Math.PI]);
  // transom railing between the staircases, and the ensign on its staff
  rail([[-2.7, DECK + 0.05, 21.47], [0, DECK + 0.05, 21.5], [2.7, DECK + 0.05, 21.47]], [[-2.7, DECK + 1.0, 21.47], [0, DECK + 1.0, 21.5], [2.7, DECK + 1.0, 21.47]], 1.3);
  d.add(part(tubeGeo([[0, DECK + 0.1, 21.42], [0, DECK + 2.35, 22.2]], 0.025, 6, false, 1), m.metal));
  d.add(part(new THREE.PlaneGeometry(1.05, 0.66), M.flag, 0, DECK + 1.98, 22.74, 0, Math.PI / 2, 0));

  /* ---------- upper deck: wheelhouse with the long dark wrap-around windows, open deck aft */
  house((y) => -7.0 + 0.95 * (y - 5.85), 8.6, 3.75, { nose: 6.5, p: 1.8, r: 0.6, inset: 0.85, n: 14, ns: 6 }, [5.85, 6.4, 8.0, 8.3]);
  g.add(part(new THREE.PlaneGeometry(4.4, 0.5), M.glassPatch, 0, 6.14, 8.612));
  // low white bulwark round the upper deck with a stainless rail on top
  {
    const pts = offsetLoop(UDS, -0.06);
    let k0 = pts.findIndex((q) => q[0] < 0 && q[1] > -3);
    const run = [];
    for (let k = k0; k < pts.length && !(pts[k][0] > 0 && pts[k][1] < -3); k++) run.push(pts[k]);
    const low = run.map(([x, z]) => [x, 5.85, z]), wallTop = run.map(([x, z]) => [x, 6.3, z]);
    g.add(part(gridGeo([low, wallTop]), m.trim));
    rail(wallTop, run.map(([x, z]) => [x, 6.95, z]), 1.6);
  }
  // nav lights on the wheelhouse sides
  lamp(d, '#ff2b2b', -3.82, 6.12, -1.0, 0.05, 0.4);
  lamp(d, '#25ff6a', 3.82, 6.12, -1.0, 0.05, 0.4);
  // al-fresco dining and a lounge sofa at the back
  furniture.push([table(1.3, 3.3, 0.74, true), 0, 5.87, 12.6, 0]);
  for (const sd of [-1, 1]) for (const z of [11.5, 12.25, 13.0, 13.75]) furniture.push([chair(), sd * 1.05, 5.87, z, sd * Math.PI / 2]);
  furniture.push([chair(), 0, 5.87, 14.75, 0]);
  furniture.push([sofa(5.0), 0, 5.87, 17.9, 0]);
  for (const sd of [-1, 1]) furniture.push([sofa(1.6), sd * 2.95, 5.87, 16.6, sd * Math.PI / 2]);

  /* ---------- sun deck: jacuzzi, hardtop with radar arch, bar, sunbeds */
  const SDS = slab(-8.6, 13.2, 4.15, { nose: 7.5, p: 1.9, r: 1.6, inset: 0.5, n: 16, ns: 10 }, 8.3, 8.62, 0.3, M.deck);
  {
    const loop = offsetLoop(SDS, -0.15);
    rail(loop.map(([x, z]) => [x, 8.62, z]), loop.map(([x, z]) => [x, 9.62, z]), 1.6, 0.028, true);
  }
  slab(-3.5, 7.5, 3.4, { nose: 3.2, p: 2.4, r: 1.0, n: 10, ns: 4 }, 11.0, 11.22, 0.12, m.trim);
  for (const sd of [-1, 1]) {
    g.add(part(finGeo([[3.5, 8.6], [7.0, 8.6], [6.3, 11.02], [4.3, 11.02]], 0.32), m.trim, sd * 3.0, 0, 0));
    d.add(part(new G.CylinderGeometry(0.045, 0.05, 2.4, 8), m.metal, sd * 2.6, 9.81, -2.5));
  }
  // mast with the two satellite domes, radars, whip antennas, lights and a flag
  g.add(part(finGeo([[1.6, 11.2], [6.2, 11.2], [5.4, 13.45], [2.9, 13.45]], 0.5), m.trim, 0, 0, 0));
  g.add(part(rbox(4.3, 0.16, 2.8, 0.06, 1), m.trim, 0, 13.5, 4.15));
  for (const sd of [-1, 1]) {
    g.add(part(new G.CylinderGeometry(0.3, 0.38, 0.4, 16), m.trim, sd * 1.3, 13.78, 4.1));
    g.add(part(new G.SphereGeometry(0.68, 24, 16), M.radome, sd * 1.3, 14.6, 4.1));
    d.add(part(new G.SphereGeometry(0.13, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), m.trim, sd * 1.75, 13.58, 5.25));
    whip(sd * 2.0, 13.58, 2.95, 2.3);
  }
  whip(0, 11.22, 0.8, 5.6); // tall whip on the hardtop, in front of the mast
  d.add(part(new G.CylinderGeometry(0.06, 0.06, 0.62, 8), m.trim, 0, 13.89, 5.25));
  const radar = (y, z, len, rate) => {
    const r = new THREE.Group();
    r.position.set(0, y, z);
    r.userData.keep = true;
    r.userData.rate = rate;
    r.add(part(new G.CylinderGeometry(0.11, 0.13, 0.2, 10), m.dark, 0, 0.1, 0));
    r.add(part(rbox(len, 0.17, 0.2, 0.06, 1), m.trim, 0, 0.29, 0));
    d.add(r);
    if (hi) fx.spin.push(r);
  };
  radar(13.58, 2.85, 2.3, 2.2);
  radar(14.2, 5.25, 1.9, -1.7);
  d.add(part(tubeGeo([[-1.3, 13.1, 2.82], [1.3, 13.1, 2.82]], 0.025, 6, false, 1), m.metal));
  d.add(part(new THREE.PlaneGeometry(0.55, 0.36), M.blue, 1.05, 12.88, 2.84));
  lamp(d, '#ffffff', 0, 13.0, 2.55, 0.06, 0.55);
  d.add(part(new G.CylinderGeometry(0.16, 0.14, 0.3, 14), m.dark, 0, 11.42, -2.7, Math.PI / 2));
  d.add(part(new G.CircleGeometry(0.13, 14), lampDisc(), 0, 11.42, -2.86, 0, Math.PI, 0));
  // jacuzzi up front with sunpads either side
  d.add(part(new G.CylinderGeometry(1.45, 1.5, 0.55, 32), m.trim, 0, 8.9, -5.2));
  d.add(part(new G.CylinderGeometry(1.3, 1.3, 0.5, 32, 1, true), M.water, 0, 8.93, -5.2));
  d.add(part(new G.CircleGeometry(1.3, 32), M.water, 0, 9.1, -5.2, -Math.PI / 2));
  for (const sd of [-1, 1]) {
    d.add(part(rbox(1.1, 0.3, 2.0, 0.06, 1), m.trim, sd * 2.2, 8.77, -5.2));
    d.add(part(rbox(1.05, 0.16, 1.95, 0.07, 1), M.cushion, sd * 2.2, 9.0, -5.2));
  }
  // bar under the hardtop, stools, a lounge at the back of the arch
  d.add(part(rbox(3.2, 1.05, 0.65, 0.05, 1), m.trim, 0, 9.15, 0.9));
  d.add(part(rbox(3.4, 0.06, 0.85, 0.02, 1), M.wood, 0, 9.7, 0.85));
  for (const x of [-1.2, -0.4, 0.4, 1.2]) {
    d.add(part(new G.CylinderGeometry(0.03, 0.12, 0.72, 8), m.metal, x, 8.98, 0.0));
    d.add(part(new G.CylinderGeometry(0.2, 0.18, 0.08, 14), M.cushion, x, 9.37, 0.0));
  }
  furniture.push([sofa(4.4), 0, 8.62, 5.9, 0]);
  furniture.push([table(1.8, 0.8, 0.38), 0, 8.62, 4.6, 0]);
  for (const x of [-2.4, -0.8, 0.8, 2.4]) furniture.push([sunbed(), x, 8.62, 10.4, 0]);

  /* ---------- foredeck: sunpad lounge, windlasses, bollards, hatch, jackstaff */
  g.add(part(rbox(5.0, 0.7, 3.8, 0.14, 1), m.trim, 0, 3.08, -12.0));
  g.add(part(rbox(4.8, 0.2, 3.6, 0.09, 1), M.cushion, 0, 3.52, -12.0));
  for (const x of [-1.8, -0.6, 0.6, 1.8]) d.add(part(rbox(1.05, 0.34, 0.24, 0.1, 1), M.cushion, x, 3.78, -10.45, 0.35));
  for (const sd of [-1, 1]) {
    const x = sd * 0.8, y = deckY(-20.8);
    d.add(part(rbox(0.62, 0.26, 0.75, 0.05, 1), m.dark, x, y + 0.13, -20.8));
    d.add(part(new G.CylinderGeometry(0.22, 0.22, 0.34, 16), m.brushed, x, y + 0.42, -20.8, 0, 0, Math.PI / 2));
    d.add(part(new G.CylinderGeometry(0.28, 0.28, 0.08, 16), m.dark, x - sd * 0.22, y + 0.42, -20.8, 0, 0, Math.PI / 2));
    d.add(part(tubeGeo([[x, y + 0.3, -21.15], [x * 0.7, y + 0.06, -22.0], [x * 0.5, y + 0.05, -22.6]], 0.05, 5, false, 3), m.dark));
    for (const z of [-17.5, -11.0, 15.5, 20.2]) H.cleat(d, m, sd * (halfBeam(z) - 0.45), deckY(z) + 0.02, z, Math.PI / 2, 2.6);
  }
  H.hatch(d, m, 0, deckY(-16.4) + 0.03, -16.4, 1.1, 1.1);
  d.add(part(tubeGeo([[0, sheerY(Z_BOW) - 0.05, -24.75], [0, sheerY(Z_BOW) + 1.5, -24.95]], 0.022, 6, false, 1), m.metal));
  lamp(d, '#ffffff', 0, sheerY(Z_BOW) + 0.06, -24.6, 0.04, 0.3);

  // the hull rail all the way round the main deck, joined at the bow
  {
    const zs = DZ.filter((z, i) => i % 2 === 0 && z > -24.3 && z < Z_T - 0.25);
    const topY = (z) => Math.max(sheerY(z) + 0.12, deckY(z) + 1.05);
    for (const sd of [-1, 1]) {
      rail(zs.map((z) => [sd * (halfBeam(z) - 0.07), sheerY(z), z]), zs.map((z) => [sd * (halfBeam(z) - 0.07), topY(z), z]), 1.6);
    }
    const z0 = zs[0], x0 = halfBeam(z0) - 0.07;
    d.add(part(tubeGeo([[-x0, topY(z0), z0], [0, topY(z0) + 0.02, z0 - 0.4], [x0, topY(z0), z0]], 0.028, 6, false, 4), m.metal));
  }

  for (const [o, x, y, z, ry] of furniture) {
    o.position.set(x, y, z);
    o.rotation.y = ry;
    d.add(o);
  }
  if (!hi) {
    // LOW: free the detail parts and the materials only they used
    const used = new Set();
    g.traverse((o) => { if (o.material) for (const mt of [].concat(o.material)) used.add(mt); });
    d.traverse((o) => { if (o.geometry && !o.isSprite) o.geometry.dispose(); });
    for (const mt of Object.values(M)) {
      if (used.has(mt)) continue;
      if (mt.map && mt === M.flag) mt.map.dispose();
      mt.dispose();
    }
  }

  return {
    group: g,
    jets: [V(-1.6, -0.6, 23.4), V(1.6, -0.6, 23.4)],
    nameplate: plate,
    detailDist2: 340 * 340,
  };

  // whip antenna: a slim white fibreglass rod on a chrome base, leaning back a little
  function whip(x, y, z, h) {
    d.add(part(new G.CylinderGeometry(0.045, 0.06, 0.16, 10), m.metal, x, y + 0.08, z));
    d.add(part(new G.CylinderGeometry(0.011, 0.03, h, 6), m.trim, x, y + 0.16 + h / 2, z + 0.03 * h, 0.06, 0, 0));
  }

  /* ---------- furniture (stands on y = 0, faces -Z) */
  function sofa(w, dep = 0.95) {
    const s = new THREE.Group();
    s.add(part(rbox(w, 0.3, dep, 0.05, 1), m.trim, 0, 0.15, 0));
    s.add(part(rbox(w, 0.78, 0.16, 0.05, 1), m.trim, 0, 0.39, dep / 2 - 0.08));
    const n = Math.max(1, Math.round(w / 0.85)), sw = w / n;
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + sw * (i + 0.5);
      s.add(part(rbox(sw - 0.03, 0.16, dep - 0.2, 0.06, 1), M.cushion, x, 0.37, -0.06));
      s.add(part(rbox(sw - 0.06, 0.42, 0.17, 0.07, 1), M.cushion, x, 0.62, dep / 2 - 0.24, 0.14));
    }
    return s;
  }
  function table(w, dep, h, round = false) {
    const t = new THREE.Group();
    if (round) {
      const top = part(new G.CylinderGeometry(0.5, 0.5, 0.05, 32), M.wood, 0, h, 0);
      top.scale.set(w, 1, dep);
      t.add(top);
      for (const z of [-dep * 0.25, dep * 0.25]) t.add(part(new G.CylinderGeometry(0.07, 0.16, h, 10), m.brushed, 0, h / 2, z));
    } else {
      t.add(part(rbox(w, h, dep, 0.05, 1), m.trim, 0, h / 2, 0));
      t.add(part(rbox(w + 0.04, 0.04, dep + 0.04, 0.015, 1), M.wood, 0, h + 0.01, 0));
    }
    return t;
  }
  function chair() {
    const c = new THREE.Group();
    c.add(part(new G.CylinderGeometry(0.04, 0.04, 0.42, 6), m.brushed, 0, 0.21, 0));
    c.add(part(rbox(0.5, 0.1, 0.5, 0.04, 1), M.cushion, 0, 0.47, 0));
    c.add(part(rbox(0.48, 0.5, 0.08, 0.04, 1), M.cushion, 0, 0.75, 0.22, 0.1));
    return c;
  }
  function sunbed() {
    const s = new THREE.Group();
    s.add(part(rbox(0.8, 0.22, 2.0, 0.04, 1), m.trim, 0, 0.11, 0));
    s.add(part(rbox(0.76, 0.12, 1.3, 0.05, 1), M.cushion, 0, 0.28, 0.33));
    const back = new THREE.Group();
    back.position.set(0, 0.25, -0.34);
    back.rotation.x = 0.5;
    back.add(part(rbox(0.76, 0.12, 0.7, 0.05, 1), M.cushion, 0, 0.04, -0.33));
    s.add(back);
    return s;
  }
  function lampDisc() {
    return (m.yacht.lens ||= new THREE.MeshBasicMaterial({ color: '#fffbe8', toneMapped: false }));
  }
}

// a generic red ensign-style flag for the stern
function flagTex() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 80;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#c4122f';
  ctx.fillRect(0, 0, 128, 80);
  ctx.fillStyle = '#1c2b5e';
  ctx.fillRect(0, 0, 54, 36);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, 50, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
