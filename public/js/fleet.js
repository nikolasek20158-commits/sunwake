// The newer boats, built from code like the rest: two slow ones (an old aluminium fishing skiff and a party
// pontoon), a 1950s varnished mahogany classic, and two record breakers (an offshore race catamaran and a
// turbojet hydroplane). models.js hands every builder its kit of shared helpers (K) and the boat's materials (m).
// Forward is -Z, up is +Y. Each builder returns { group, jets } like the boats in models.js.
import * as THREE from 'three';

const DS = THREE.DoubleSide;
const lerp = (a, b, t) => a + (b - a) * t;
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = new THREE.Vector3(0, 1, 0);

/* ================================================================ textures */

// a canvas texture drawn again once its web font has loaded
function fontTex(K, key, w, h, draw, font) {
  const t = K.canvasTex(key, w, h, draw);
  if (!t.userData.fontHook && typeof document !== 'undefined' && document.fonts) {
    t.userData.fontHook = true;
    document.fonts.load(font).then(() => {
      const c = t.image;
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, c.width, c.height);
      draw(ctx, c.width, c.height);
      t.needsUpdate = true;
    }).catch(() => {});
  }
  return t;
}

// brushed aluminium: fine streaks along the length
function brushedTex(K) {
  return K.canvasTex('f-brushed', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#dfe3e7';
    ctx.fillRect(0, 0, w, h);
    const rnd = K.mulberry32(41);
    for (let i = 0; i < 1400; i++) {
      const y = rnd() * h, x = rnd() * w - 60, l = 30 + rnd() * 160;
      const v = 170 + Math.floor(rnd() * 85);
      ctx.strokeStyle = `rgba(${v},${v + 3},${Math.min(255, v + 8)},${0.08 + rnd() * 0.22})`;
      ctx.lineWidth = 0.5 + rnd() * 1.1;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + l, y); ctx.stroke();
    }
  }, { repeat: true });
}

// riveted aluminium plates (a height map): rivet rows over the ribs every 0.5 m, and soft dents between them
function rivetTex(K) {
  return K.canvasTex('f-rivets', 512, 512, (ctx, w, h) => {
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, w, h);
    const rnd = K.mulberry32(77);
    for (let i = 0; i < 40; i++) {
      const x = rnd() * w, y = rnd() * h, r = 30 + rnd() * 60;
      const gr = ctx.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, rnd() > 0.5 ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)');
      gr.addColorStop(1, 'rgba(128,128,128,0)');
      ctx.fillStyle = gr;
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    for (let c = 0; c < 4; c++) {
      const x = (c + 0.5) * (w / 4);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(x - 9, 0, 1.5, h); // the edge of the rib plate under the rivets
      for (let y = 6; y < h; y += 16) {
        const gr = ctx.createRadialGradient(x - 0.8, y - 0.8, 0, x, y, 3.2);
        gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.65, '#d0d0d0'); gr.addColorStop(1, 'rgba(128,128,128,0)');
        ctx.fillStyle = gr;
        ctx.beginPath(); ctx.arc(x, y, 3.2, 0, Math.PI * 2); ctx.fill();
      }
    }
  }, { linear: true, repeat: true });
}

// aluminium diamond tread plate (colour, or the height map for the raised lozenges)
function treadTex(K, bump = false) {
  return K.canvasTex(bump ? 'f-treadB' : 'f-tread', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = bump ? '#5c5c5c' : '#b3b9c0';
    ctx.fillRect(0, 0, w, h);
    const st = 16;
    for (let y = 0; y <= h; y += st) {
      for (let x = 0; x <= w; x += st) {
        const flip = ((x + y) / st) % 2 === 0;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(flip ? 0.785 : -0.785);
        const gr = ctx.createLinearGradient(0, -3, 0, 3);
        if (bump) { gr.addColorStop(0, '#8a8a8a'); gr.addColorStop(0.5, '#ffffff'); gr.addColorStop(1, '#8a8a8a'); } else { gr.addColorStop(0, '#858c94'); gr.addColorStop(0.45, '#f1f4f7'); gr.addColorStop(1, '#79808a'); }
        ctx.fillStyle = gr;
        ctx.beginPath(); ctx.ellipse(0, 0, 8.5, 2.4, 0, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }
    K.speckle(ctx, w, h, bump ? 18 : 10, 13);
  }, { linear: bump, repeat: true });
}

// varnished mahogany planks. Sides: planks along u with fine dark seams. Deck: planks along v with white caulking.
function mahoganyTex(K, deck) {
  return K.canvasTex(deck ? 'f-mahoD' : 'f-mahoS', 512, 512, (ctx, w, h) => {
    const rnd = K.mulberry32(deck ? 19 : 23);
    const n = deck ? 8 : 16;
    const pw = w / n;
    ctx.save();
    if (!deck) { ctx.translate(w, 0); ctx.rotate(Math.PI / 2); } // same drawing, turned a quarter for the sides
    for (let i = 0; i < n; i++) {
      const b = 0.8 + rnd() * 0.32;
      const c = (r, g, bl) => `rgb(${Math.round(r * b)},${Math.round(g * b)},${Math.round(bl * b)})`;
      const x0 = i * pw;
      const gr = ctx.createLinearGradient(x0, 0, x0 + pw, 0);
      gr.addColorStop(0, c(104, 40, 19)); gr.addColorStop(0.5, c(140, 60, 28)); gr.addColorStop(1, c(100, 38, 18));
      ctx.fillStyle = gr;
      ctx.fillRect(x0, 0, pw, h);
      for (let k = 0; k < 16; k++) {
        const x = x0 + 2 + rnd() * (pw - 4);
        ctx.strokeStyle = rnd() > 0.45 ? `rgba(58,16,5,${0.16 + rnd() * 0.26})` : `rgba(196,104,52,${0.1 + rnd() * 0.18})`;
        ctx.lineWidth = 0.6 + rnd() * 1.8;
        const wv = 0.8 + rnd() * 3, f = 40 + rnd() * 50, ph = rnd() * 6;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        for (let y = 16; y <= h; y += 16) ctx.lineTo(x + Math.sin(y / f + ph) * wv, y);
        ctx.stroke();
      }
      ctx.fillStyle = deck ? '#f1ece0' : 'rgba(36,10,3,0.9)';
      ctx.fillRect(x0, 0, deck ? 3 : 1.6, h);
    }
    ctx.restore();
    K.speckle(ctx, w, h, 8, 5);
  }, { repeat: true });
}

// woven acrylic canvas (bimini top), tinted by the material colour
function fabricTex(K) {
  return K.canvasTex('f-fabric', 128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < w; i += 2) {
      ctx.fillStyle = i % 4 ? 'rgba(0,0,0,0.05)' : 'rgba(0,0,0,0.11)';
      ctx.fillRect(i, 0, 1, h);
      ctx.fillRect(0, i, w, 1);
    }
    K.speckle(ctx, w, h, 14, 31);
  }, { repeat: true });
}

// woven vinyl deck flooring (pontoon)
function vinylFloorTex(K) {
  return K.canvasTex('f-vinyl', 256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#8c8f93';
    ctx.fillRect(0, 0, w, h);
    const s = 8;
    for (let y = 0; y < h; y += s) {
      for (let x = 0; x < w; x += s) {
        const horiz = ((x + y) / s) % 2 === 0;
        const gr = horiz ? ctx.createLinearGradient(x, y, x, y + s) : ctx.createLinearGradient(x, y, x + s, y);
        gr.addColorStop(0, '#6a6e73'); gr.addColorStop(0.5, '#b7bbc0'); gr.addColorStop(1, '#6a6e73');
        ctx.fillStyle = gr;
        ctx.fillRect(x + 0.5, y + 0.5, s - 1, s - 1);
      }
    }
    K.speckle(ctx, w, h, 16, 3);
  }, { repeat: true });
}

// lettering on a clear background, squeezed to fit (decal materials tint white text)
function textTex(K, key, text, { w = 512, h = 128, font = '400 92px Anton, Impact, sans-serif', color = '#ffffff', italic = 0, stroke = null } = {}) {
  const draw = (ctx, cw, ch) => {
    ctx.clearRect(0, 0, cw, ch);
    ctx.save();
    ctx.translate(cw / 2, ch / 2);
    if (italic) ctx.transform(1, 0, -italic, 1, 0, 0);
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width;
    if (tw > cw * 0.94) ctx.scale((cw * 0.94) / tw, 1);
    if (stroke) { ctx.lineJoin = 'round'; ctx.lineWidth = stroke[1]; ctx.strokeStyle = stroke[0]; ctx.strokeText(text, 0, 4); }
    ctx.fillStyle = color;
    ctx.fillText(text, 0, 4);
    ctx.restore();
  };
  return fontTex(K, 'f-txt-' + key, w, h, draw, font.replace(/,.*$/, ''));
}

// safety stencils on race boats: a framed label (DANGER, NO STEP, RESCUE...)
function stencilTex(K, key, text, { bg = '#ffffff', fg = '#c8191c', w = 256, h = 64, arrow = false } = {}) {
  return K.canvasTex('f-sten-' + key, w, h, (ctx) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = bg;
    K.roundRect(ctx, 3, 3, w - 6, h - 6, 6);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = fg;
    K.roundRect(ctx, 7, 7, w - 14, h - 14, 4);
    ctx.stroke();
    ctx.fillStyle = fg;
    let x = w / 2;
    if (arrow) {
      ctx.beginPath(); ctx.moveTo(18, h / 2 - 14); ctx.lineTo(44, h / 2); ctx.lineTo(18, h / 2 + 14); ctx.closePath(); ctx.fill();
      x = w / 2 + 16;
    }
    ctx.font = `700 ${Math.round(h * 0.42)}px Arial, Helvetica, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width, room = w - (arrow ? 70 : 30);
    ctx.save();
    ctx.translate(x, h / 2 + 1);
    if (tw > room) ctx.scale(room / tw, 1);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  });
}

// cream classic gauge with a red needle
function classicGaugeTex(K) {
  return K.canvasTex('f-gauge2', 128, 128, (ctx, w, h) => {
    const cx = 64, cy = 64, r = 60;
    const gr = ctx.createRadialGradient(cx, cy - 12, 4, cx, cy, r);
    gr.addColorStop(0, '#fbf6e8'); gr.addColorStop(1, '#d6c8a6');
    ctx.fillStyle = gr;
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#2a2219';
    for (let i = 0; i <= 20; i++) {
      const a = Math.PI * 0.75 + (i / 20) * Math.PI * 1.5, l = i % 5 ? 7 : 13;
      ctx.lineWidth = i % 5 ? 1.5 : 3;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 6 - l), cy + Math.sin(a) * (r - 6 - l));
      ctx.lineTo(cx + Math.cos(a) * (r - 6), cy + Math.sin(a) * (r - 6));
      ctx.stroke();
    }
    ctx.fillStyle = '#2a2219';
    ctx.font = '700 12px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('SUNWAKE', cx, cy + 27);
    const a = Math.PI * 0.75 + 0.42 * Math.PI * 1.5;
    ctx.strokeStyle = '#b3261e';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(a) * (r - 14), cy + Math.sin(a) * (r - 14)); ctx.stroke();
    ctx.fillStyle = '#1b1712';
    ctx.beginPath(); ctx.arc(cx, cy, 5, 0, Math.PI * 2); ctx.fill();
  });
}

// fish finder screen: depth contour and fish arches
function sonarTex(K) {
  return K.canvasTex('f-sonar', 128, 96, (ctx, w, h) => {
    ctx.fillStyle = '#071a3a';
    ctx.fillRect(0, 0, w, h);
    const rnd = K.mulberry32(9);
    ctx.fillStyle = '#c23a1a';
    ctx.beginPath(); ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 4) ctx.lineTo(x, 62 + Math.sin(x / 13) * 6 + rnd() * 3);
    ctx.lineTo(w, h); ctx.fill();
    ctx.fillStyle = '#e8b42a';
    ctx.beginPath(); ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 4) ctx.lineTo(x, 72 + Math.sin(x / 13) * 6);
    ctx.lineTo(w, h); ctx.fill();
    ctx.strokeStyle = '#7cf3ff';
    ctx.lineWidth = 2;
    for (const [x, y] of [[30, 30], [70, 44], [96, 22]]) { ctx.beginPath(); ctx.arc(x, y + 6, 7, Math.PI * 1.15, Math.PI * 1.85); ctx.stroke(); }
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 12px Arial, sans-serif';
    ctx.fillText('12.4m', 4, 13);
  });
}

// outboard cowling decal: big horsepower number over a red stripe
function motorDecalTex(K, hp) {
  const draw = (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#d23b2a';
    ctx.fillRect(6, 88, w - 12, 9);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(6, 100, w - 12, 3);
    ctx.font = '400 70px Anton, Impact, sans-serif';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(hp, 12, 80);
    const x = 12 + ctx.measureText(hp).width + 10;
    ctx.font = '700 19px Arial, sans-serif';
    ctx.fillText('FOUR', x, 56);
    ctx.fillText('STROKE', x, 78);
  };
  return fontTex(K, 'f-motor' + hp, 256, 128, draw, '400 70px Anton');
}

// the classic's ensign: a setting sun over white waves on deep blue
function ensignTex(K) {
  return K.canvasTex('f-ensign', 192, 128, (ctx, w, h) => {
    ctx.fillStyle = '#1d3a7a';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f2c14e';
    for (let i = 0; i < 9; i++) {
      const a = Math.PI + ((i + 0.5) / 9) * Math.PI;
      ctx.beginPath();
      ctx.moveTo(w * 0.4, h * 0.56);
      ctx.lineTo(w * 0.4 + Math.cos(a - 0.06) * 60, h * 0.56 + Math.sin(a - 0.06) * 60);
      ctx.lineTo(w * 0.4 + Math.cos(a + 0.06) * 60, h * 0.56 + Math.sin(a + 0.06) * 60);
      ctx.fill();
    }
    ctx.beginPath(); ctx.arc(w * 0.4, h * 0.56, 24, Math.PI, 0); ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 7;
    for (const y of [80, 98, 116]) {
      ctx.beginPath();
      for (let x = 0; x <= w; x += 6) ctx.lineTo(x, y + Math.sin(x / 15) * 4);
      ctx.stroke();
    }
  });
}

// the classic's transom: the name in gold script and the home port under it
function transomNameTex(K, name) {
  const draw = (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const gold = (y0, y1) => {
      const gr = ctx.createLinearGradient(0, y0, 0, y1);
      gr.addColorStop(0, '#fff2c4'); gr.addColorStop(0.45, '#e2b55c'); gr.addColorStop(0.6, '#a8792a'); gr.addColorStop(1, '#f2d58a');
      return gr;
    };
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = '400 104px "Great Vibes", "Brush Script MT", cursive';
    ctx.save();
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.filter = 'blur(2px)';
    ctx.fillText(name, w / 2 + 2, 118);
    ctx.restore();
    ctx.fillStyle = gold(40, 125);
    ctx.fillText(name, w / 2, 115);
    ctx.font = '700 26px Cinzel, Georgia, serif';
    ctx.fillStyle = gold(140, 168);
    ctx.fillText('S U N W A K E   B A Y', w / 2, 166);
  };
  return fontTex(K, 'f-transom-' + name, 512, 192, draw, '400 104px "Great Vibes"');
}

// pontoon fence graphics: two bands sweeping up toward the bow and the model name (white, tinted by the
// decal colour). On the left side the bow is at the left of the picture, so the bands are drawn mirrored there.
function swooshTex(K, mirror = false) {
  const draw = (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    if (mirror) { ctx.translate(w, 0); ctx.scale(-1, 1); }
    const band = (y0, y1, rise, alpha) => {
      ctx.fillStyle = `rgba(255,255,255,${alpha})`;
      ctx.beginPath();
      ctx.moveTo(0, y0);
      ctx.bezierCurveTo(w * 0.35, y0, w * 0.55, y0 - rise, w, y0 - rise * 1.4);
      ctx.lineTo(w, y1 - rise * 1.4);
      ctx.bezierCurveTo(w * 0.55, y1 - rise, w * 0.35, y1, 0, y1);
      ctx.closePath();
      ctx.fill();
    };
    band(112, 126, 34, 1);
    band(96, 104, 30, 0.6);
    ctx.restore();
    ctx.save();
    ctx.translate(w * (mirror ? 0.2 : 0.8), 50);
    ctx.transform(1, 0, -0.22, 1, 0, 0);
    ctx.font = '400 50px Anton, Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    ctx.fillText('LAGOON 22', 0, 0);
    ctx.restore();
  };
  return fontTex(K, mirror ? 'f-swooshM' : 'f-swoosh', 1024, 128, draw, '400 50px Anton');
}

// heat-tinted titanium: straw, purple and blue bands along v (jet nozzles, exhausts)
function heatTex(K) {
  return K.canvasTex('f-heat', 64, 256, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, h, 0, 0);
    gr.addColorStop(0, '#a3a9b1'); gr.addColorStop(0.3, '#b99b5e'); gr.addColorStop(0.5, '#7b4f8f'); gr.addColorStop(0.72, '#3f5ca6'); gr.addColorStop(1, '#2b303b');
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, w, h);
    const rnd = K.mulberry32(3);
    for (let i = 0; i < 60; i++) { ctx.fillStyle = `rgba(255,255,255,${rnd() * 0.08})`; ctx.fillRect(rnd() * w, 0, 1, h); }
  });
}

// afterburner flame: bright at the nozzle (v = 0), fading to nothing at the tip (v = 1)
function flameTex(K) {
  return K.canvasTex('f-flame', 32, 128, (ctx, w, h) => {
    const gr = ctx.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, 'rgba(255,60,10,0)'); gr.addColorStop(0.4, 'rgba(255,110,30,0.5)'); gr.addColorStop(0.78, 'rgba(255,196,110,0.9)'); gr.addColorStop(1, 'rgba(255,250,236,1)');
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, w, h);
  });
}

/* ================================================================ shared bits */

const std = (K, o) => new THREE.MeshStandardMaterial({ envMap: K.env(), side: DS, ...o });
const phys = (K, o) => new THREE.MeshPhysicalMaterial({ envMap: K.env(), side: DS, ...o });

// Open boats sit with their floors close to the waterline. This invisible lid over the opening marks the
// screen in the stencil buffer before the sea is drawn, and the sea skips those pixels, so it never shows inside.
function dryMask(K, g, geo) {
  const mat = K.shared('dry', () => new THREE.MeshBasicMaterial({
    colorWrite: false, depthWrite: false, side: DS,
    stencilWrite: true, stencilRef: 1, stencilFunc: THREE.AlwaysStencilFunc,
    stencilZPass: THREE.ReplaceStencilOp, stencilFail: THREE.KeepStencilOp, stencilZFail: THREE.KeepStencilOp,
  }));
  const mk = new THREE.Mesh(geo, mat);
  mk.renderOrder = -2; // before the sea (-1)
  mk.userData.keep = true;
  g.add(mk);
}

// a patch of deck between x = xa(s) and xb(s), from z0 to z1, following the hull's deck camber
function deckPatch(K, secs, z0, z1, xa, xb, { nu = 24, nv = 4, off = 0, uv = 1.6 } = {}) {
  const rows = [];
  for (let i = 0; i <= nv; i++) {
    const row = [];
    for (let j = 0; j <= nu; j++) {
      const z = lerp(z0, z1, j / nu);
      const s = K.secAt(secs, z);
      const x = lerp(xa(s), xb(s), i / nv);
      row.push([x, K.deckY(s, x) + off, z]);
    }
    rows.push(row);
  }
  return K.gridGeo(rows, (p) => [p[0] * uv, p[2] * uv]);
}

// rbox squeezes a texture into the middle of each face, which is fine for plain paint but not for upholstery or
// grilles. This gives a rounded box flat, box-projected UVs instead: s repeats per metre, swap turns the pattern 90°.
function boxUV(geo, s = 4, swap = false) {
  const P = geo.attributes.position, U = geo.attributes.uv, idx = geo.index;
  geo.groups.forEach((gr, f) => {
    const axis = f >> 1; // BoxGeometry faces: +x, -x, +y, -y, +z, -z
    for (let k = gr.start; k < gr.start + gr.count; k++) {
      const i = idx.getX(k), x = P.getX(i), y = P.getY(i), z = P.getZ(i);
      let [u, v] = axis === 0 ? [z, y] : axis === 1 ? [x, z] : [x, y];
      if (swap) [u, v] = [v, u];
      U.setXY(i, u * s, v * s);
    }
  });
  U.needsUpdate = true;
  return geo;
}
// a flat panel facing +Z with its texture repeated su x sv times
function panelGeo(w, h, su = 1, sv = 1) {
  const g = new THREE.PlaneGeometry(w, h);
  const U = g.attributes.uv;
  for (let i = 0; i < U.count; i++) U.setXY(i, U.getX(i) * su, U.getY(i) * sv);
  return g;
}

// turn an object built along +Y so it points along dir; with `down`, also spin it so its -Z side hangs downward
function aim(obj, dir, down = false) {
  const d = dir.clone().normalize();
  obj.quaternion.setFromUnitVectors(UP, d);
  if (down) {
    const want = V3(0, -1, 0).addScaledVector(d, d.y).normalize();
    const cur = V3(0, 0, -1).applyQuaternion(obj.quaternion);
    const a = Math.atan2(d.dot(V3().crossVectors(cur, want)), cur.dot(want));
    obj.rotateOnAxis(UP, a);
  }
}

// Outboard motor hung on a transom whose top is at the origin; it looks forward (-Z).
// o.s scales it (1 = a 25 hp tiller motor); o.shaft = transom top down to the anti-ventilation plate.
function outboardMotor(K, mt, fx, o) {
  const { part, rbox, tubeGeo, finGeo } = K;
  const s = o.s || 1, sh = o.shaft;
  const g = new THREE.Group();
  // clamp bracket over the transom
  g.add(part(rbox(0.22 * s, 0.045 * s, 0.17 * s, 0.015 * s), mt.pan, 0, 0.02 * s, 0));
  g.add(part(rbox(0.22 * s, 0.2 * s, 0.035 * s, 0.012 * s), mt.pan, 0, -0.08 * s, 0.075 * s));
  if (o.tiller) {
    g.add(part(rbox(0.2 * s, 0.14 * s, 0.03 * s, 0.01 * s), mt.pan, 0, -0.05 * s, -0.08 * s));
    for (const x of [-0.07, 0.07]) {
      g.add(part(new THREE.CylinderGeometry(0.011 * s, 0.011 * s, 0.1 * s, 8), mt.metal, x * s, -0.07 * s, -0.12 * s, Math.PI / 2));
      g.add(part(rbox(0.1 * s, 0.016 * s, 0.016 * s, 0.006 * s), mt.dark, x * s, -0.07 * s, -0.17 * s));
    }
  }
  // tilt tube and swivel bracket
  g.add(part(new THREE.CylinderGeometry(0.026 * s, 0.026 * s, 0.27 * s, 12), mt.metal, 0, 0.01 * s, 0.1 * s, 0, 0, Math.PI / 2));
  g.add(part(rbox(0.13 * s, 0.22 * s, 0.11 * s, 0.035 * s), mt.pan, 0, 0.03 * s, 0.16 * s));
  // powerhead: lower pan, the seam, the top cowl with its rear vent, decals on both sides
  g.add(part(rbox(0.34 * s, 0.15 * s, 0.5 * s, 0.05 * s), mt.pan, 0, 0.2 * s, 0.22 * s));
  g.add(part(rbox(0.346 * s, 0.024 * s, 0.506 * s, 0.01 * s), mt.dark, 0, 0.28 * s, 0.22 * s));
  g.add(part(rbox(0.33 * s, 0.3 * s, 0.48 * s, 0.08 * s), mt.cowl, 0, 0.43 * s, 0.23 * s));
  for (let i = 0; i < 3; i++) g.add(part(rbox(0.15 * s, 0.014 * s, 0.012 * s, 0.005 * s), mt.dark, 0, (0.47 + i * 0.035) * s, 0.47 * s));
  if (mt.decal) {
    for (const sd of [-1, 1]) g.add(part(new THREE.PlaneGeometry(0.28 * s, 0.14 * s), mt.decal, sd * 0.1665 * s, 0.43 * s, 0.24 * s, 0, (sd * Math.PI) / 2, 0));
  }
  // midsection down to the anti-ventilation plate, gearcase, skeg, water intakes, propeller
  const top = 0.13 * s, bot = -sh + 0.02 * s;
  g.add(part(rbox(0.12 * s, top - bot, 0.2 * s, 0.05 * s), mt.pan, 0, (top + bot) / 2, 0.2 * s));
  g.add(part(rbox(0.3 * s, 0.018 * s, 0.36 * s, 0.008 * s), mt.pan, 0, -sh, 0.23 * s));
  g.add(part(rbox(0.075 * s, 0.1 * s, 0.24 * s, 0.03 * s), mt.pan, 0, -sh - 0.05 * s, 0.21 * s));
  g.add(part(new THREE.CapsuleGeometry(0.058 * s, 0.2 * s, 4, 14), mt.pan, 0, -sh - 0.11 * s, 0.21 * s, Math.PI / 2));
  g.add(part(finGeo([[0.1 * s, -sh - 0.14 * s], [0.3 * s, -sh - 0.14 * s], [0.31 * s, -sh - 0.3 * s], [0.2 * s, -sh - 0.28 * s]], 0.016 * s), mt.pan));
  for (const sd of [-1, 1]) g.add(part(rbox(0.004, 0.035 * s, 0.07 * s, 0.002), mt.dark, sd * 0.039 * s, -sh - 0.065 * s, 0.17 * s));
  g.add(part(rbox(0.04 * s, 0.035 * s, 0.08 * s, 0.01 * s), mt.dark, 0, -sh - 0.022 * s, 0.37 * s));
  const prop = K.propeller(null, fx, 0.125 * s, 3, mt.prop);
  prop.position.set(0, -sh - 0.11 * s, 0.37 * s);
  g.add(prop);
  if (o.tiller) {
    // tiller arm with a twist grip, kill switch, shift lever and pull-start handle
    const arm = new THREE.Group();
    arm.position.set(0, 0.2 * s, 0);
    arm.rotation.x = 0.1;
    arm.add(part(rbox(0.065 * s, 0.05 * s, 0.42 * s, 0.02 * s), mt.pan, 0, 0, -0.24 * s));
    arm.add(part(new THREE.CapsuleGeometry(0.024 * s, 0.13 * s, 4, 10), mt.rubber, 0, 0, -0.5 * s, Math.PI / 2));
    arm.add(part(new THREE.CylinderGeometry(0.027 * s, 0.027 * s, 0.014 * s, 14), mt.red, 0, 0, -0.43 * s, Math.PI / 2));
    g.add(arm);
    g.add(part(new THREE.CylinderGeometry(0.014 * s, 0.014 * s, 0.02 * s, 10), mt.red, 0.05 * s, 0.25 * s, -0.04 * s));
    g.add(part(tubeGeo([[0.17 * s, 0.19 * s, 0.12 * s], [0.2 * s, 0.27 * s, 0.08 * s], [0.21 * s, 0.33 * s, 0.05 * s]], 0.008 * s, 5), mt.metal));
    g.add(part(new THREE.SphereGeometry(0.02 * s, 10, 8), mt.rubber, 0.21 * s, 0.335 * s, 0.05 * s));
    g.add(part(rbox(0.11 * s, 0.026 * s, 0.03 * s, 0.01 * s), mt.dark, 0, 0.36 * s, -0.02 * s));
  } else {
    // steering arm and link, the rigging tube with the cables, and the power trim rams
    g.add(part(rbox(0.05 * s, 0.04 * s, 0.22 * s, 0.015 * s), mt.pan, 0, 0.14 * s, -0.06 * s));
    g.add(part(tubeGeo([[-0.18 * s, 0.14 * s, -0.13 * s], [0.18 * s, 0.14 * s, -0.13 * s]], 0.016 * s, 8), mt.metal));
    g.add(part(tubeGeo([[0.08 * s, 0.22 * s, -0.02 * s], [0.12 * s, 0.25 * s, -0.12 * s], [0.14 * s, 0.32 * s, -0.25 * s]], 0.022 * s, 8), mt.rubber));
    for (const x of [-0.08, 0.08]) g.add(part(tubeGeo([[x * s, -0.16 * s, 0.08 * s], [x * s, 0.04 * s, 0.15 * s]], 0.016 * s, 8), mt.metal));
  }
  g.add(part(new THREE.CylinderGeometry(0.014 * s, 0.014 * s, 0.03 * s, 8), mt.dark, 0.1 * s, 0.17 * s, -0.04 * s, Math.PI / 2));
  return g;
}

// fishing rod along +Y from the butt: cork grips, reel seat, graphite blank, guides and a spinning reel on its -Z side
function fishingRod(K, mt, len) {
  const { part } = K;
  const r = new THREE.Group();
  r.add(part(new THREE.CylinderGeometry(0.014, 0.016, 0.3, 10), mt.cork, 0, 0.15, 0));
  r.add(part(new THREE.CylinderGeometry(0.0125, 0.0125, 0.07, 10), mt.dark, 0, 0.335, 0));
  r.add(part(new THREE.CylinderGeometry(0.012, 0.0135, 0.09, 10), mt.cork, 0, 0.415, 0));
  const bl = len - 0.46;
  r.add(part(new THREE.CylinderGeometry(0.0022, 0.0072, bl, 8), mt.graphite, 0, 0.46 + bl / 2, 0));
  for (let i = 0; i < 6; i++) {
    const t = i / 5, y = 0.6 + t * (bl - 0.12), rr = 0.016 - t * 0.011;
    r.add(part(new THREE.TorusGeometry(rr, 0.0016, 4, 12), mt.chrome, 0, y, -(rr + 0.008), Math.PI / 2));
  }
  r.add(part(new THREE.BoxGeometry(0.006, 0.05, 0.05), mt.dark, 0, 0.335, -0.03));
  r.add(part(new THREE.CylinderGeometry(0.022, 0.026, 0.045, 14), mt.dark, 0, 0.35, -0.072));
  r.add(part(new THREE.CylinderGeometry(0.025, 0.025, 0.028, 16), mt.chrome, 0, 0.388, -0.072));
  r.add(part(new THREE.TorusGeometry(0.03, 0.0018, 4, 16, Math.PI), mt.chrome, 0, 0.405, -0.072, Math.PI / 2));
  r.add(part(new THREE.BoxGeometry(0.045, 0.006, 0.006), mt.chrome, 0.03, 0.35, -0.072));
  r.add(part(new THREE.CylinderGeometry(0.006, 0.006, 0.018, 8), mt.dark, 0.052, 0.35, -0.06, Math.PI / 2));
  return r;
}

// Danforth anchor lying flat: shank along Z (ring at -Z), stock and two flukes at the crown
function danforth(K, mt, s = 1) {
  const { part } = K;
  const a = new THREE.Group();
  a.add(part(new THREE.BoxGeometry(0.03 * s, 0.012 * s, 0.4 * s), mt.galv, 0, 0.006 * s, 0));
  a.add(part(new THREE.TorusGeometry(0.02 * s, 0.005 * s, 5, 12), mt.galv, 0, 0.008 * s, -0.215 * s, Math.PI / 2));
  a.add(part(new THREE.CylinderGeometry(0.007 * s, 0.007 * s, 0.36 * s, 6), mt.galv, 0, 0.014 * s, 0.17 * s, 0, 0, Math.PI / 2));
  const sh = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.13 * s, 0), new THREE.Vector2(0.05 * s, 0.25 * s)]);
  for (const e of [-1, 1]) {
    const geo = new THREE.ExtrudeGeometry(sh, { depth: 0.006 * s, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    if (e < 0) geo.scale(-1, 1, 1);
    a.add(part(geo, mt.galv, e * 0.016 * s, 0.002 * s, 0.17 * s));
  }
  return a;
}

// wooden oar: handle end at the origin, blade toward -Z
function oar(K, mt, len = 2.1) {
  const { part, rbox } = K;
  const o = new THREE.Group();
  o.add(part(new THREE.CylinderGeometry(0.017, 0.017, 0.16, 10), mt.wood, 0, 0, -0.08, Math.PI / 2));
  o.add(part(new THREE.CylinderGeometry(0.021, 0.021, len - 0.62, 10), mt.wood, 0, 0, -0.16 - (len - 0.62) / 2, Math.PI / 2));
  o.add(part(new THREE.CylinderGeometry(0.025, 0.025, 0.16, 10), mt.leather, 0, 0, -0.62, Math.PI / 2));
  o.add(part(rbox(0.15, 0.014, 0.48, 0.006), mt.wood, 0, 0, -len + 0.24));
  return o;
}

/* ================================================================ MINNOW: old aluminium fishing skiff */

function skiff(def, m, fx, K) {
  const { part, rbox, tubeGeo, gridGeo, secAt, surfX, planNormal, lamp, cleat } = K;
  const g = new THREE.Group();
  const L = def.length, W = def.width, H = def.height;
  const alu = std(K, { color: '#c9cfd6', map: brushedTex(K), bumpMap: rivetTex(K), bumpScale: 1.6, metalness: 0.72, roughness: 0.42 });
  const aluBare = std(K, { color: '#c4cad1', map: brushedTex(K), metalness: 0.8, roughness: 0.34 });
  const tread = std(K, { color: '#ffffff', map: treadTex(K), bumpMap: treadTex(K, true), bumpScale: 2.4, metalness: 0.68, roughness: 0.45 });
  // the paint (the garage colours it): an old, slightly chalky enamel over the riveted plates
  Object.assign(m.main, { roughness: 0.6, clearcoat: 0.22, clearcoatRoughness: 0.5, bumpMap: rivetTex(K), bumpScale: 1.6 });
  m.main.needsUpdate = true;

  const { geo, secs } = K.hullGeo({ L, W, H, keel: 0.22, bowRise: 0.5, deck: 0.42, sheer: 0.24, chine: -0.17, nose: 0.9, sternBeam: 0.9, beamPos: 0.45, band: 0.4 });
  g.add(new THREE.Mesh(geo, [alu, m.main, m.main, null, alu])); // open on top
  K.hullDressing(g, secs, { ...m, bottom: alu }, { rail: aluBare, railR: 0.026, strakes: [0.42, 0.76] });

  const zT = L / 2, yF = 0.03, zB = -1.3, zTip = -L / 2 + 0.02;
  const sAt = (z) => secAt(secs, z);
  const xIn = (z, y) => Math.max(0.01, surfX(sAt(z), y) - 0.012);

  // two pressed stiffening ribs along the topsides
  for (const sd of [-1, 1]) {
    for (const f of [0.3, 0.68]) {
      const pts = [];
      for (const s of secs) {
        if (s.u > 0.9) continue;
        const y = lerp(s.ym, s.yd, f);
        const [nx, nz] = planNormal(secs, sd, s.z);
        pts.push([sd * surfX(s, y) + nx * 0.004, y, s.z + nz * 0.004]);
      }
      g.add(part(tubeGeo(pts, 0.01, 5, false, 2), m.main));
    }
  }
  // diamond-plate floor, the bow casting deck and the bulkhead under its edge
  const across = [-1, -0.5, 0, 0.5, 1];
  g.add(part(gridGeo(across.map((t) => Array.from({ length: 25 }, (_, j) => {
    const z = lerp(zT - 0.02, zB, j / 24);
    return [t * xIn(z, yF), yF, z];
  })), (p) => [p[0] * 2, p[2] * 2]), tread));
  g.add(part(gridGeo(across.map((t) => Array.from({ length: 13 }, (_, j) => {
    const z = lerp(zB, zTip, j / 12), s = sAt(z), y = s.yd - 0.035;
    return [t * Math.max(0.005, surfX(s, y) - 0.01), y, z];
  })), (p) => [p[0] * 2, p[2] * 2]), tread));
  const yBow = sAt(zB).yd - 0.035;
  g.add(part(gridGeo([0, 1].map((k) => {
    const y = lerp(yF, yBow, k);
    return across.map((t) => [t * xIn(zB, y), y, zB]);
  })), alu));
  g.add(part(rbox(2 * xIn(zB, yBow) - 0.02, 0.03, 0.04, 0.008), aluBare, 0, yBow - 0.008, zB + 0.012));

  // bench seats (thwarts) with closed seat boxes under them
  const thwart = (z, d, y) => {
    const w = 2 * Math.min(xIn(z - d / 2, y), xIn(z + d / 2, y));
    g.add(part(rbox(w, 0.035, d, 0.012), aluBare, 0, y, z));
    for (const e of [-1, 1]) {
      const ze = z + e * (d / 2 - 0.012);
      g.add(part(rbox(2 * Math.min(xIn(ze, yF + 0.01), xIn(ze, y)), y - yF, 0.018, 0.006), alu, 0, (y + yF) / 2, ze));
    }
    return w;
  };
  thwart(-0.95, 0.26, 0.25);
  thwart(0.15, 0.28, 0.26);
  const wRear = thwart(1.5, 0.44, 0.24);

  // tiller outboard on the transom
  const mot = {
    cowl: phys(K, { color: '#16181c', roughness: 0.32, clearcoat: 0.9, clearcoatRoughness: 0.08 }),
    pan: phys(K, { color: '#2b2f35', roughness: 0.45, clearcoat: 0.4 }),
    dark: m.dark, metal: m.metal, rubber: m.rubber, prop: aluBare,
    red: std(K, { color: '#d0261c', roughness: 0.4 }),
    decal: K.decalMat(motorDecalTex(K, '25')),
  };
  const ob = outboardMotor(K, mot, fx, { s: 1, shaft: 0.7, tiller: true });
  ob.position.set(0, secs[0].yd, zT + 0.02);
  g.add(ob);

  // keep the sea out of the open boat
  dryMask(K, g, gridGeo(across.map((t) => Array.from({ length: 17 }, (_, j) => {
    const z = lerp(zT, zB, j / 16), s = sAt(z);
    return [t * s.hb, s.yd, z];
  }))));

  // registration numbers on the bow, the model name on the quarters
  const reg = K.decalMat(textTex(K, 'reg', 'SW 4127 KF', { font: '700 84px Arial, Helvetica, sans-serif', color: '#16181c' }));
  const badge = K.decalMat(textTex(K, 'minnow', 'Minnow 14', { font: 'italic 700 78px "Playfair Display", Georgia, serif', color: '#f6f2e8' }));
  for (const sd of [-1, 1]) {
    K.sideDecal(g, secs, reg, sd, -1.42, 0.9, 0.12, 0.62);
    K.sideDecal(g, secs, badge, sd, 1.25, 0.62, 0.14, 0.5);
  }

  if (m.hi) skiffDetails(K.detailGroup(g), def, m, fx, K, { secs, sAt, xIn, zT, yF, zB, wRear, alu, aluBare });
  return { group: g, jets: [V3(0, -0.45, zT + 0.38)] };
}

function skiffDetails(d, def, m, fx, K, c) {
  const { part, rbox, tubeGeo, lamp, cleat } = K;
  const { sAt, zT, yF, aluBare } = c;
  const seat = phys(K, { color: '#3b4436', map: K.upholsteryTex(), bumpMap: K.upholsteryTex(true), bumpScale: 2, roughness: 0.62, clearcoat: 0.2, sheen: 0.3 });
  const plastic = (color, r = 0.5) => phys(K, { color, roughness: r, clearcoat: 0.15 });
  const mt = {
    cork: std(K, { color: '#b98f5f', roughness: 0.9 }),
    graphite: phys(K, { color: '#1f242b', roughness: 0.25, clearcoat: 1 }),
    chrome: m.metal, dark: m.dark,
    galv: std(K, { color: '#9ba3aa', map: brushedTex(K), roughness: 0.55, metalness: 0.8 }),
    wood: std(K, { color: '#c79c63', roughness: 0.6 }),
    leather: std(K, { color: '#3a2a1d', roughness: 0.8 }),
  };
  // swivel fishing seat on the middle thwart, a cushion for the driver on the back one
  const sw = new THREE.Group();
  sw.position.set(0, 0.2775, 0.15);
  sw.rotation.y = 0.35;
  sw.add(part(new THREE.CylinderGeometry(0.06, 0.07, 0.02, 16), m.dark, 0, 0.01, 0));
  sw.add(part(new THREE.CylinderGeometry(0.025, 0.025, 0.1, 10), aluBare, 0, 0.06, 0));
  sw.add(part(rbox(0.36, 0.025, 0.34, 0.01), m.dark, 0, 0.115, 0));
  sw.add(part(boxUV(rbox(0.38, 0.07, 0.36, 0.03), 4, true), seat, 0, 0.16, 0));
  const bk = new THREE.Group();
  bk.position.set(0, 0.17, 0.17);
  bk.rotation.x = 0.18;
  bk.add(part(boxUV(rbox(0.36, 0.3, 0.05, 0.025), 4), seat, 0, 0.17, 0));
  bk.add(part(rbox(0.33, 0.27, 0.02, 0.01), m.dark, 0, 0.17, 0.03));
  sw.add(bk);
  d.add(sw);
  d.add(part(boxUV(rbox(0.42, 0.05, 0.34, 0.02), 4, true), seat, 0.36, 0.282, 1.5));
  // lid of the storage box in the back seat
  for (const [w, dd, x, z] of [[0.5, 0.006, -0.2, 1.36], [0.5, 0.006, -0.2, 1.64], [0.006, 0.28, -0.45, 1.5], [0.006, 0.28, 0.05, 1.5]]) d.add(part(rbox(w, 0.004, dd, 0.002), m.dark, x, 0.259, z));
  d.add(part(rbox(0.07, 0.012, 0.025, 0.005), m.metal, -0.2, 0.262, 1.35));
  // portable fuel tank and its fuel line with a primer bulb, over the floor to the motor
  const tankMat = plastic('#c42018', 0.48);
  const tank = new THREE.Group();
  tank.position.set(-0.42, yF, 1.96);
  tank.add(part(rbox(0.3, 0.22, 0.42, 0.05), tankMat, 0, 0.11, 0));
  tank.add(part(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 14), m.dark, 0.08, 0.232, -0.14));
  tank.add(part(new THREE.CylinderGeometry(0.03, 0.03, 0.012, 14), m.metal, -0.07, 0.225, -0.14));
  tank.add(part(tubeGeo([[0, 0.215, 0.06], [0, 0.29, 0.09], [0, 0.29, 0.17], [0, 0.215, 0.2]], 0.012, 6), tankMat));
  tank.add(part(rbox(0.04, 0.03, 0.03, 0.008), m.dark, 0.1, 0.19, 0.215));
  d.add(tank);
  const ys = sAt(zT).yd;
  d.add(part(tubeGeo([[-0.32, 0.22, 2.19], [-0.24, 0.06, 2.12], [-0.05, 0.045, 2.08], [0.07, 0.1, 2.15], [0.09, 0.36, 2.17], [0.1, ys + 0.12, 2.18], [0.1, ys + 0.17, zT - 0.02]], 0.0085, 5, false, 3), m.rubber));
  const bulb = part(new THREE.SphereGeometry(0.03, 12, 8), m.rubber, -0.15, 0.055, 2.1);
  bulb.scale.set(1.8, 1, 1);
  bulb.rotation.y = -0.25;
  d.add(bulb);
  // cooler and tackle box
  const coolB = plastic('#2a63ad', 0.42);
  const co = new THREE.Group();
  co.position.set(0.3, yF, 0.95);
  co.rotation.y = 0.08;
  co.add(part(rbox(0.36, 0.28, 0.56, 0.035), plastic('#f1f0ea', 0.55), 0, 0.14, 0));
  co.add(part(rbox(0.375, 0.055, 0.575, 0.025), coolB, 0, 0.3, 0));
  for (const e of [-1, 1]) co.add(part(rbox(0.12, 0.035, 0.03, 0.012), coolB, 0, 0.22, e * 0.29));
  co.add(part(rbox(0.012, 0.04, 0.06, 0.004), m.dark, -0.186, 0.27, 0));
  d.add(co);
  const tb = new THREE.Group();
  tb.position.set(-0.4, yF, 0.72);
  tb.rotation.y = -0.12;
  const tbm = plastic('#2f5d3a', 0.5);
  tb.add(part(rbox(0.22, 0.16, 0.4, 0.02), tbm, 0, 0.08, 0));
  tb.add(part(rbox(0.224, 0.006, 0.404, 0.003), m.dark, 0, 0.13, 0));
  tb.add(part(tubeGeo([[0, 0.16, -0.1], [0, 0.2, -0.07], [0, 0.2, 0.07], [0, 0.16, 0.1]], 0.009, 5), tbm));
  for (const e of [-1, 1]) tb.add(part(rbox(0.012, 0.03, 0.04, 0.004), m.metal, 0.112, 0.125, e * 0.12));
  d.add(tb);
  // a pair of oars resting on the seats, oarlocks on the gunwales
  for (const sd of [-1, 1]) {
    const p0 = V3(sd * 0.44, 0.305, -1.15), p1 = V3(sd * 0.6, 0.3, 0.92);
    const o = oar(K, mt, p0.distanceTo(p1));
    o.position.copy(p1);
    o.rotation.y = Math.atan2(-(p0.x - p1.x), -(p0.z - p1.z));
    d.add(o);
    const zl = 0.32, s = sAt(zl), xl = sd * (s.hb - 0.03);
    d.add(part(new THREE.CylinderGeometry(0.014, 0.014, 0.08, 8), mt.galv, xl, s.yd - 0.02, zl));
    d.add(part(new THREE.TorusGeometry(0.035, 0.007, 5, 12, Math.PI), mt.galv, xl, s.yd + 0.02, zl, 0, Math.PI / 2, 0));
  }
  // two rods standing in gunwale rod holders
  for (const [z, back] of [[0.55, 0.3], [1.02, 0.5]]) {
    const dir = V3(0.42, 0.82, back).normalize();
    const base = V3(0.78, 0.27, z);
    const hold = part(new THREE.CylinderGeometry(0.022, 0.019, 0.2, 10, 1, true), aluBare);
    hold.position.copy(base).addScaledVector(dir, 0.08);
    aim(hold, dir);
    d.add(hold);
    const rod = fishingRod(K, mt, 1.85);
    rod.position.copy(base);
    aim(rod, dir, true);
    d.add(rod);
  }
  // anchor, its rope coiled on the bow deck, the bow cleat, eye and light
  const za = -1.68, sa = sAt(za), ya = sa.yd - 0.035;
  const anc = danforth(K, mt, 0.9);
  anc.position.set(-0.1, ya + 0.002, za);
  anc.rotation.x = K.deckTilt(c.secs, za);
  d.add(anc);
  const rope = std(K, { color: '#dcd2b4', roughness: 0.95 });
  for (let k = 0; k < 3; k++) d.add(part(new THREE.TorusGeometry(0.1 - k * 0.012, 0.011, 6, 22), rope, 0.14, ya + 0.012 + k * 0.016, -1.5 - k * 0.01, Math.PI / 2 - 0.08));
  d.add(part(tubeGeo([[0.05, ya + 0.02, -1.55], [-0.04, ya + 0.02, -1.75], [-0.1, ya + 0.012, -1.87]], 0.008, 5), rope));
  const zc = -1.98, sc = sAt(zc);
  cleat(d, m, 0, sc.yd - 0.035, zc, Math.PI / 2, 0.8);
  const st = sAt(-L2(def));
  d.add(part(new THREE.TorusGeometry(0.03, 0.007, 6, 14), mt.galv, 0, st.yk + 0.32, -def.length / 2 + 0.02));
  const zl = -2.08, sl = sAt(zl);
  d.add(part(rbox(0.07, 0.035, 0.06, 0.012), m.dark, 0, sl.yd - 0.012, zl));
  lamp(d, '#ff2b2b', -0.02, sl.yd + 0.012, zl - 0.02, 0.012, 0.12);
  lamp(d, '#25ff6a', 0.02, sl.yd + 0.012, zl - 0.02, 0.012, 0.12);
  // white stern light on a removable pole
  const ps = sAt(2.0);
  d.add(part(new THREE.CylinderGeometry(0.03, 0.03, 0.04, 10), m.dark, -(ps.hb - 0.08), ps.yd, 2.0));
  d.add(part(new THREE.CylinderGeometry(0.009, 0.009, 0.9, 6), aluBare, -(ps.hb - 0.08), ps.yd + 0.45, 2.0));
  lamp(d, '#fff4dc', -(ps.hb - 0.08), ps.yd + 0.92, 2.0, 0.025, 0.22);
  // fish finder on a swivel mount, the transducer and its cable on the transom
  const ff = new THREE.Group();
  const sf = sAt(1.22);
  ff.position.set(sf.hb - 0.1, sf.yd + 0.01, 1.22);
  ff.rotation.y = -0.9;
  ff.add(part(new THREE.CylinderGeometry(0.03, 0.035, 0.03, 10), m.dark, 0, 0.015, 0));
  ff.add(part(rbox(0.03, 0.07, 0.03, 0.01), m.dark, 0, 0.06, 0));
  ff.add(part(rbox(0.17, 0.12, 0.05, 0.015), m.dark, 0, 0.12, 0, -0.25));
  ff.add(part(new THREE.PlaneGeometry(0.135, 0.095), std(K, { map: sonarTex(K), emissive: '#ffffff', emissiveMap: sonarTex(K), roughness: 0.2 }), 0, 0.124, 0.026, -0.25));
  d.add(ff);
  d.add(part(finGeo4(K, zT + 0.04), m.dark, 0.38, 0, 0));
  d.add(part(tubeGeo([[0.38, -0.2, zT + 0.04], [0.42, 0.0, zT + 0.015], [0.45, sAt(zT).yd - 0.02, zT + 0.01], [0.45, sAt(zT).yd + 0.03, zT - 0.06]], 0.006, 4), m.rubber));
  // carry handles on the transom corners and the drain plug
  for (const sd of [-1, 1]) {
    const x = sd * (sAt(zT).hb - 0.13), y = sAt(zT).yd;
    d.add(part(tubeGeo([[x - 0.07, y - 0.01, zT - 0.02], [x - 0.06, y + 0.05, zT + 0.02], [x + 0.06, y + 0.05, zT + 0.02], [x + 0.07, y - 0.01, zT - 0.02]], 0.011, 6), aluBare));
  }
  d.add(part(new THREE.CylinderGeometry(0.02, 0.02, 0.03, 10), std(K, { color: '#b38a3e', metalness: 1, roughness: 0.35 }), -0.22, -0.24, zT + 0.012, Math.PI / 2));
  // inside frames over the rivet rows
  for (const z of [-0.75, -0.25, 0.75, 1.25]) {
    for (const sd of [-1, 1]) d.add(part(K.sidePatch(c.secs, sd, z + 0.02, z - 0.02, () => yF, (s) => s.yd - 0.03, { off: -0.014, nu: 1, nv: 4 }), aluBare));
  }
}
const L2 = (def) => def.length / 2 - 0.05;
// the transducer: a small wedge hanging off the transom (side outline, extruded across)
function finGeo4(K, z) {
  return K.finGeo([[z - 0.05, -0.16], [z + 0.03, -0.16], [z + 0.03, -0.26], [z - 0.07, -0.24]], 0.05);
}

/* ================================================================ LAGOON 22: party pontoon (tritoon) */

// pontoon tube along Z: domed rear cap, straight body, ogive nose that sweeps up
function pontoonTube(R, zEnd, zNose, zTip) {
  const pts = [new THREE.Vector2(0.0005, zEnd + 0.045), new THREE.Vector2(R * 0.62, zEnd + 0.034), new THREE.Vector2(R * 0.93, zEnd + 0.013), new THREE.Vector2(R, zEnd)];
  for (let i = 1; i <= 8; i++) pts.push(new THREE.Vector2(R, lerp(zEnd, zNose, i / 8)));
  for (let i = 1; i <= 12; i++) {
    const t = i / 12;
    pts.push(new THREE.Vector2(Math.max(0.0005, R * Math.sqrt(Math.max(0, 1 - t ** 1.8))), lerp(zNose, zTip, t)));
  }
  const geo = new THREE.LatheGeometry(pts, 30);
  geo.rotateX(Math.PI / 2);
  const P = geo.attributes.position;
  for (let i = 0; i < P.count; i++) {
    const z = P.getZ(i);
    if (z >= zNose) continue;
    const t = (zNose - z) / (zNose - zTip), y = P.getY(i);
    P.setY(i, y + Math.pow(t, 1.6) * R * 0.6 * (1 - y / R) * 0.5);
  }
  geo.computeVertexNormals();
  return geo;
}

function pontoon(def, m, fx, K) {
  const { part, rbox, tubeGeo, gridGeo } = K;
  const g = new THREE.Group();
  const tubeMat = std(K, { color: '#d9dee3', map: brushedTex(K), metalness: 0.85, roughness: 0.26 });
  const frame = std(K, { color: '#bcc3cb', metalness: 0.85, roughness: 0.3 });
  const floorTex = vinylFloorTex(K);
  const floor = std(K, { color: '#ffffff', map: floorTex, roughness: 0.85 });
  Object.assign(m.main, { roughness: 0.34, clearcoat: 0.6, clearcoatRoughness: 0.12 }); // the fence panels (garage paint)
  const R = 0.32, tubeY = -0.04, yD = 0.43;
  // three tubes, weld rings, lifting strakes, the motor pod on the centre one
  for (const [x, zEnd, zNose, zTip] of [[-0.98, 3.1, -2.35, -3.2], [0, 3.22, -2.2, -3.05], [0.98, 3.1, -2.35, -3.2]]) {
    g.add(part(pontoonTube(R, zEnd, zNose, zTip), tubeMat, x, tubeY, 0));
    for (const z of [zNose, -0.55, 1.35]) g.add(part(new THREE.TorusGeometry(R + 0.002, 0.006, 5, 30), frame, x, tubeY, z));
    for (const a of x === 0 ? [-2.3, -0.84] : [x < 0 ? -2.45 : -0.69, x < 0 ? -2.95 : -0.19]) {
      g.add(part(tubeGeo([[x + Math.cos(a) * R, tubeY + Math.sin(a) * R, zEnd - 0.1], [x + Math.cos(a) * R, tubeY + Math.sin(a) * R, zNose + 0.1]], 0.016, 5, false, 1), tubeMat));
    }
  }
  g.add(part(rbox(0.46, 0.34, 0.1, 0.03), frame, 0, 0.17, 3.24));
  // cross members and saddles under the deck
  for (let z = -2.7; z <= 3.0; z += 0.55) {
    g.add(part(rbox(2.5, 0.08, 0.045, 0.006), frame, 0, 0.335, z));
    for (const x of [-0.98, 0, 0.98]) g.add(part(rbox(0.13, 0.05, 0.06, 0.01), frame, x, 0.285, z));
  }
  // deck: rounded at the front, vinyl flooring on top
  const sh = new THREE.Shape();
  const rf = 0.5, rb = 0.1, x0 = -1.3, x1 = 1.3, yb = -3.15, yf = 3.0; // shape y = -world z
  sh.moveTo(x0 + rb, yb);
  sh.lineTo(x1 - rb, yb);
  sh.absarc(x1 - rb, yb + rb, rb, -Math.PI / 2, 0, false);
  sh.lineTo(x1, yf - rf);
  sh.absarc(x1 - rf, yf - rf, rf, 0, Math.PI / 2, false);
  sh.lineTo(x0 + rf, yf);
  sh.absarc(x0 + rf, yf - rf, rf, Math.PI / 2, Math.PI, false);
  sh.lineTo(x0, yb + rb);
  sh.absarc(x0 + rb, yb + rb, rb, Math.PI, Math.PI * 1.5, false);
  const deckGeo = new THREE.ExtrudeGeometry(sh, { depth: 0.05, bevelEnabled: false, curveSegments: 10 });
  deckGeo.rotateX(-Math.PI / 2);
  deckGeo.translate(0, yD - 0.05, 0);
  const uv = deckGeo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * 2);
  g.add(part(deckGeo, floor));
  // rub rail around the deck edge, with a chrome insert
  const edge = sh.getPoints(10).map((p) => [p.x * 1.004, yD - 0.025, -p.y * 1.002]);
  g.add(part(tubeGeo(edge, 0.032, 6, true, 1), m.rubber));
  g.add(part(tubeGeo(edge.map((p) => [p[0] * 1.012, p[1] + 0.012, p[2] * 1.006]), 0.008, 5, true, 1), m.metal));
  // front skirt under the rounded bow of the deck
  const skirt = edge.filter((p) => p[2] < -2.45);
  skirt.sort((a, b) => a[0] - b[0]);
  g.add(part(gridGeo([skirt.map((p) => [p[0] * 0.985, 0.16, p[2] * 0.995 + 0.02]), skirt.map((p) => [p[0] * 0.985, yD - 0.05, p[2] * 0.995 + 0.02])]), frame));

  // fence: panels in the garage paint, top and bottom rails, posts, two gates
  const line = (xa, za, xb, zb, n) => Array.from({ length: n + 1 }, (_, i) => [lerp(xa, xb, i / n), lerp(za, zb, i / n)]);
  const arc = (cx, cz, r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => { const a = lerp(a0, a1, i / n); return [cx + r * Math.cos(a), cz + r * Math.sin(a)]; });
  const join = (...ps) => ps.reduce((acc, p) => acc.concat(acc.length ? p.slice(1) : p), []);
  const runs = [
    join(arc(-1.14, 2.45, 0.1, Math.PI / 2, Math.PI, 3), line(-1.24, 2.45, -1.24, -2.5, 20), arc(-0.8, -2.5, 0.44, Math.PI, Math.PI * 1.5, 8), line(-0.8, -2.94, -0.38, -2.94, 2)),
    join(line(0.38, -2.94, 0.8, -2.94, 2), arc(0.8, -2.5, 0.44, -Math.PI / 2, 0, 8), line(1.24, -2.5, 1.24, 2.45, 20), arc(1.14, 2.45, 0.1, 0, Math.PI / 2, 3), line(1.14, 2.55, -0.5, 2.55, 7)),
  ];
  const yP0 = 0.5, yP1 = 1.12, yRail = 1.15;
  for (const run of runs) {
    g.add(part(gridGeo([run.map(([x, z]) => [x, yP0, z]), run.map(([x, z]) => [x, yP1, z])]), m.main));
    g.add(part(tubeGeo(run.map(([x, z]) => [x, yRail, z]), 0.026, 7, false, 1), frame));
    g.add(part(tubeGeo(run.map(([x, z]) => [x, yP0 - 0.02, z]), 0.016, 5, false, 1), frame));
    let acc = 0;
    run.forEach(([x, z], i) => {
      if (i) acc += Math.hypot(x - run[i - 1][0], z - run[i - 1][1]);
      if (i === 0 || i === run.length - 1 || acc > 0.68) {
        acc = 0;
        g.add(part(new THREE.CylinderGeometry(0.017, 0.017, yRail - yD, 8), frame, x, (yRail + yD) / 2, z));
      }
    });
  }
  for (const sd of [-1, 1]) {
    const swoosh = K.decalMat(swooshTex(K, sd < 0), def.colors.accent);
    g.add(part(new THREE.PlaneGeometry(4.6, 0.6), swoosh, sd * 1.247, (yP0 + yP1) / 2, -0.05, 0, (sd * Math.PI) / 2, 0));
  }
  // gates: bow and stern
  for (const [xa, xb, z] of [[-0.37, 0.37, -2.94], [-1.12, -0.52, 2.55]]) {
    const w = xb - xa, xc = (xa + xb) / 2;
    g.add(part(rbox(w - 0.03, yP1 - yP0 - 0.02, 0.022, 0.008), m.main, xc, (yP0 + yP1) / 2, z));
    g.add(part(tubeGeo([[xa + 0.01, yP0 - 0.02, z], [xa + 0.01, yRail, z], [xb - 0.01, yRail, z], [xb - 0.01, yP0 - 0.02, z]], 0.016, 6, false, 2), frame));
  }

  // furniture: a lounge couch along local Z, seat facing local +X, back toward -X
  const vinyl = phys(K, { color: '#f4f1e9', map: K.upholsteryTex(), bumpMap: K.upholsteryTex(true), bumpScale: 2, roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.3 });
  const vinylAcc = phys(K, { color: def.colors.accent, map: K.upholsteryTex(), roughness: 0.45, clearcoat: 0.4 });
  const baseMat = phys(K, { color: '#e7e4dc', roughness: 0.45, clearcoat: 0.3 });
  const couch = (x, z, len, ry, { back = true } = {}) => {
    const c = new THREE.Group();
    c.position.set(x, yD, z);
    c.rotation.y = ry;
    const dp = 0.56;
    c.add(part(rbox(dp, 0.34, len, 0.03), baseMat, 0, 0.17, 0));
    c.add(part(rbox(dp * 0.9, 0.05, len - 0.04, 0.02), m.dark, 0.03, 0.025, 0));
    c.add(part(boxUV(rbox(dp, 0.11, len, 0.05), 3), vinyl, 0, 0.395, 0));
    c.add(part(tubeGeo([[dp / 2 + 0.002, 0.45, -len / 2 + 0.04], [dp / 2 + 0.002, 0.45, len / 2 - 0.04]], 0.009, 5, false, 1), vinylAcc));
    if (back) {
      const bk = new THREE.Group();
      bk.position.set(-dp / 2 + 0.08, 0.45, 0);
      bk.rotation.z = 0.13;
      bk.add(part(boxUV(rbox(0.14, 0.34, len, 0.06), 3), vinyl, 0, 0.17, 0));
      bk.add(part(boxUV(rbox(0.145, 0.07, len - 0.02, 0.03), 3), vinylAcc, 0, 0.27, 0));
      c.add(bk);
    }
    g.add(c);
    return c;
  };
  // the bow lounge: two side couches and two corner seats that follow the rounded bow
  couch(-0.94, -1.64, 1.0, 0);
  couch(0.94, -1.64, 1.0, Math.PI);
  couch(-0.835, -2.535, 0.5, -Math.PI / 4);
  couch(0.835, -2.535, 0.5, (-3 * Math.PI) / 4);
  couch(-0.94, -0.1, 1.9, 0);
  couch(0.33, 2.25, 1.5, Math.PI / 2);
  couch(0.94, 1.6, 0.8, Math.PI);
  // table between the bow lounges
  g.add(part(new THREE.CylinderGeometry(0.045, 0.06, 0.3, 12), frame, 0, yD + 0.15, -1.85));
  g.add(part(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 10), frame, 0, yD + 0.5, -1.85));
  g.add(part(new THREE.CylinderGeometry(0.34, 0.34, 0.035, 32), baseMat, 0, yD + 0.72, -1.85));
  // helm console with gauges, wheel, throttle and a small windscreen; captain's chair behind it
  const hc = new THREE.Group();
  hc.position.set(0.9, yD, -0.5);
  hc.add(part(rbox(0.62, 0.8, 0.66, 0.08), baseMat, 0, 0.4, 0));
  hc.add(part(rbox(0.56, 0.06, 0.4, 0.03), m.dark, 0, 0.83, 0.1, 0.45));
  hc.add(part(new THREE.PlaneGeometry(0.5, 0.25), m.gauge, 0, 0.867, 0.12, -Math.PI / 2 + 0.45));
  const wheel = K.steeringWheel(m, 0.17);
  wheel.position.set(-0.05, 0.74, 0.42);
  wheel.rotation.x = -0.45;
  hc.add(wheel);
  const ws = K.windshield(0.58, 0.2, 0.1, m.glass, frame);
  ws.position.set(0, 0.8, -0.3);
  ws.rotation.x = 0.35;
  hc.add(ws);
  g.add(hc);
  const chair = K.bucketSeat(m, 0.5, 0.36, 0.48);
  chair.position.set(0.9, yD + 0.46, 0.45);
  g.add(chair);
  g.add(part(new THREE.CylinderGeometry(0.04, 0.04, 0.42, 10), frame, 0.9, yD + 0.23, 0.45));
  g.add(part(new THREE.CylinderGeometry(0.16, 0.18, 0.02, 20), frame, 0.9, yD + 0.01, 0.45));
  // cabinet with a counter on the left, by the stern gate
  g.add(part(rbox(0.5, 0.78, 0.66, 0.04), baseMat, -0.95, yD + 0.39, 1.35));
  g.add(part(rbox(0.54, 0.04, 0.7, 0.015), std(K, { color: '#a9a49b', roughness: 0.28 }), -0.95, yD + 0.8, 1.35));

  // bimini top: three bows fanning out from side mounts, navy canvas stretched over them
  const canvasMat = std(K, { color: '#22304d', map: fabricTex(K), roughness: 0.92 });
  const zm = -0.2, yTop = 2.18;
  const bowsZ = [-1.3, -0.2, 0.95];
  for (const zb of bowsZ) {
    const pts = [[-1.24, yRail + 0.02, zm], [-1.22, lerp(yRail, yTop, 0.55), lerp(zm, zb, 0.6)], [-1.15, yTop - 0.04, zb], [-0.6, yTop + 0.06, zb], [0, yTop + 0.09, zb], [0.6, yTop + 0.06, zb], [1.15, yTop - 0.04, zb], [1.22, lerp(yRail, yTop, 0.55), lerp(zm, zb, 0.6)], [1.24, yRail + 0.02, zm]];
    g.add(part(tubeGeo(pts, 0.016, 6, false, 4), frame));
  }
  const crown = (x) => 0.1 * (1 - (x / 1.2) ** 2);
  const canvasRows = [];
  for (let i = 0; i <= 12; i++) {
    const x = lerp(-1.2, 1.2, i / 12), row = [];
    for (let j = 0; j <= 16; j++) {
      const z = lerp(-1.36, 1.01, j / 16);
      const between = Math.min(...bowsZ.map((b) => Math.abs(z - b)));
      row.push([x, yTop - 0.03 + crown(x) - 0.035 * Math.min(1, between / 0.55) + 0.022, z]);
    }
    canvasRows.push(row);
  }
  g.add(part(gridGeo(canvasRows, (p) => [p[0] * 2, p[2] * 2]), canvasMat));
  for (const sd of [-1, 1]) {
    g.add(part(tubeGeo(canvasRows[sd < 0 ? 0 : 12].map((p) => [p[0], p[1] - 0.015, p[2]]), 0.012, 5, false, 1), canvasMat));
    g.add(part(tubeGeo([[sd * 1.12, yTop - 0.02, -1.33], [sd * 1.2, yRail + 0.02, -2.5]], 0.007, 4), m.dark));
    g.add(part(tubeGeo([[sd * 1.12, yTop - 0.02, 0.98], [sd * 1.2, yRail + 0.02, 2.35]], 0.007, 4), m.dark));
  }

  // big outboard on the centre tube's pod
  const mot = {
    cowl: phys(K, { color: '#1a1c21', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.06 }),
    pan: phys(K, { color: '#2c3037', roughness: 0.42, clearcoat: 0.5 }),
    dark: m.dark, metal: m.metal, rubber: m.rubber, prop: std(K, { color: '#c3cad2', metalness: 1, roughness: 0.22 }),
    red: std(K, { color: '#d0261c', roughness: 0.4 }),
    decal: K.decalMat(motorDecalTex(K, '150')),
  };
  const ob = outboardMotor(K, mot, fx, { s: 1.5, shaft: 0.72 });
  ob.position.set(0, 0.36, 3.3);
  g.add(ob);

  if (m.hi) pontoonDetails(K.detailGroup(g), def, m, K, { yD, yRail, frame, baseMat, vinylAcc });
  return { group: g, jets: [V3(0, -0.62, 3.95)] };
}

function pontoonDetails(d, def, m, K, c) {
  const { part, rbox, tubeGeo, lamp, cleat } = K;
  const { yD, yRail, frame } = c;
  // cleats outside the fence (along the rounded bow corners and at the stern), ladder and fuel filler on the aft deck
  for (const [x, z, ry] of [[-1.13, -2.83, Math.PI / 4], [1.13, -2.83, -Math.PI / 4], [-1.2, 3.02, Math.PI / 2], [1.2, 3.02, Math.PI / 2]]) cleat(d, m, x, yD, z, ry, 0.9);
  K.ladder(d, m, -0.85, yD, 3.12, 0.95, 0.36, 4);
  d.add(part(new THREE.CylinderGeometry(0.045, 0.045, 0.012, 16), m.metal, 0.6, yD + 0.006, 2.9));
  // navigation lights on the bow rail, the stern light on a pole
  for (const [x, col] of [[-0.62, '#ff2b2b'], [0.62, '#25ff6a']]) {
    d.add(part(rbox(0.07, 0.05, 0.05, 0.015), m.dark, x, yRail + 0.045, -2.94));
    lamp(d, col, x, yRail + 0.06, -2.97, 0.016, 0.16);
  }
  d.add(part(new THREE.CylinderGeometry(0.012, 0.012, 1.05, 6), frame, 1.12, yRail + 0.52, 2.5));
  lamp(d, '#fff4dc', 1.12, yRail + 1.06, 2.5, 0.025, 0.24);
  // speakers in the couch bases, blue courtesy lights along the floor
  for (const [x, z, ry] of [[-0.66, -1.64, Math.PI / 2], [0.66, -1.64, -Math.PI / 2], [-0.66, -0.4, Math.PI / 2], [-0.66, 0.35, Math.PI / 2]]) {
    d.add(part(new THREE.CircleGeometry(0.075, 20), m.dark, x + Math.sign(-x) * 0.002, yD + 0.2, z, 0, ry, 0));
    d.add(part(new THREE.TorusGeometry(0.075, 0.008, 5, 20), m.metal, x + Math.sign(-x) * 0.004, yD + 0.2, z, 0, ry, 0));
  }
  for (const [x, z] of [[-0.65, -2.0], [-0.65, -1.3], [0.65, -2.0], [0.65, -1.3], [-0.65, -0.9], [-0.65, 0.7], [0.32, 1.95], [-0.2, 1.95]]) lamp(d, '#49b6ff', x, yD + 0.03, z, 0.01, 0.1);
  // cup holders on the table, the stereo at the helm, a compass on the dash
  for (const [x, z] of [[0.18, -1.75], [-0.18, -1.95], [-0.1, -1.62]]) d.add(part(new THREE.TorusGeometry(0.04, 0.008, 5, 16), m.metal, x, yD + 0.74, z, Math.PI / 2));
  d.add(part(rbox(0.2, 0.06, 0.012, 0.01), m.dark, 0.9, yD + 0.62, -0.163));
  d.add(part(rbox(0.16, 0.012, 0.004, 0.003), K.lampMat('#5ad1ff'), 0.9, yD + 0.63, -0.156));
  d.add(part(new THREE.SphereGeometry(0.045, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), m.glass, 0.72, yD + 0.86, -0.42));
  d.add(part(new THREE.CylinderGeometry(0.05, 0.05, 0.02, 14), m.dark, 0.72, yD + 0.855, -0.42));
  // throttle lever on the side of the console
  d.add(part(rbox(0.04, 0.12, 0.14, 0.015), m.dark, 1.215, yD + 0.62, -0.35));
  d.add(part(tubeGeo([[1.24, yD + 0.64, -0.35], [1.27, yD + 0.74, -0.38], [1.28, yD + 0.8, -0.42]], 0.01, 5), m.metal));
  d.add(part(new THREE.SphereGeometry(0.025, 10, 8), K.knobMat(), 1.28, yD + 0.81, -0.43));
  // a small stainless sink and tap in the counter
  d.add(part(new THREE.CircleGeometry(0.12, 24), m.brushed, -0.95, yD + 0.822, 1.45, -Math.PI / 2));
  d.add(part(new THREE.TorusGeometry(0.12, 0.008, 5, 24), m.metal, -0.95, yD + 0.822, 1.45, Math.PI / 2));
  d.add(part(tubeGeo([[-1.12, yD + 0.82, 1.45], [-1.12, yD + 0.98, 1.45], [-1.04, yD + 1.0, 1.45], [-0.99, yD + 0.95, 1.45]], 0.01, 6), m.metal));
  // grab rail on the counter, life ring hanging on the stern rail
  d.add(part(tubeGeo([[-0.72, yD + 0.82, 1.1], [-0.7, yD + 0.9, 1.1], [-0.7, yD + 0.9, 1.6], [-0.72, yD + 0.82, 1.6]], 0.012, 6), m.metal));
  // life ring with four white tapes wrapped round it, hanging on the stern rail
  const ring = std(K, { color: '#f36a1f', roughness: 0.6 });
  const tape = std(K, { color: '#f4f2ea', roughness: 0.7 });
  const tapeGeo = new THREE.TorusGeometry(0.051, 0.012, 6, 12).rotateY(Math.PI / 2);
  d.add(part(new THREE.TorusGeometry(0.2, 0.05, 10, 26), ring, 0.6, yRail - 0.24, 2.6));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    d.add(part(tapeGeo, tape, 0.6 + Math.cos(a) * 0.2, yRail - 0.24 + Math.sin(a) * 0.2, 2.6, 0, 0, a + Math.PI / 2));
  }
  d.add(part(tubeGeo([[0.6, yRail - 0.04, 2.58], [0.6, yRail, 2.56]], 0.01, 4), m.dark));
}

/* ================================================================ DOLCE VITA: 1950s mahogany runabout */

function classic(def, m, fx, K) {
  const { part, rbox, tubeGeo, gridGeo, secAt, surfX } = K;
  const g = new THREE.Group();
  const L = def.length, W = def.width, H = def.height;
  const wood = phys(K, { color: '#ffffff', map: mahoganyTex(K, false), roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.03 });
  const woodDeck = phys(K, { color: '#ffffff', map: mahoganyTex(K, true), roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.03 });
  const floorboards = phys(K, { color: '#a7887a', map: mahoganyTex(K, true), roughness: 0.5, clearcoat: 0.3 });
  const bottomPaint = std(K, { color: '#6c1a14', roughness: 0.62 });
  const boot = phys(K, { color: '#f4f0e6', roughness: 0.3, clearcoat: 0.8 });
  const gold = std(K, { color: '#d9ac52', metalness: 1, roughness: 0.25 });
  const ivory = phys(K, { color: '#efe6cf', roughness: 0.28, clearcoat: 0.8 });
  // the upholstery is the paint the garage changes: tuck-and-roll vinyl
  Object.assign(m.main, { map: K.upholsteryTex(), bumpMap: K.upholsteryTex(true), bumpScale: 2.2, roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.25, sheen: 0.3, sheenRoughness: 0.5 });
  m.main.needsUpdate = true;

  const { geo, secs } = K.hullGeo({ L, W, H, keel: 0.27, bowRise: 0.36, deck: 0.38, sheer: 0.2, chine: -0.15, nose: 1.0, sternBeam: 0.86, beamPos: 0.5, band: 0.22 });
  g.add(new THREE.Mesh(geo, [bottomPaint, boot, wood, null, wood]));
  K.hullDressing(g, secs, { ...m, bottom: bottomPaint }, { rail: m.metal, railR: 0.02, strakes: [0.55] });
  for (const sd of [-1, 1]) g.add(part(K.bandStripe(secs, sd, L / 2 - 0.02, -L / 2 + 0.3, 0.79, 0.83), gold)); // gold cove line

  // varnished deck with two cockpits cut into it
  const SIDE = 0.19;
  const xo = (s) => Math.max(0.05, s.hb - SIDE);
  const cockpits = [[-1.28, -0.02], [1.12, 2.28]];
  const dk = (z0, z1, xa, xb, nu) => g.add(part(deckPatch(K, secs, z0, z1, xa, xb, { nu, nv: 6 }), woodDeck));
  dk(-L / 2 + 0.001, cockpits[0][0], (s) => -s.hb, (s) => s.hb, 28);
  dk(cockpits[0][1], cockpits[1][0], (s) => -s.hb, (s) => s.hb, 10);
  dk(cockpits[1][1], L / 2, (s) => -s.hb, (s) => s.hb, 10);
  const ySole = 0.02;
  for (const [z0, z1] of cockpits) {
    dk(z0, z1, (s) => -s.hb, (s) => -xo(s), 10);
    dk(z0, z1, (s) => xo(s), (s) => s.hb, 10);
    const zs = Array.from({ length: 11 }, (_, j) => lerp(z0, z1, j / 10));
    // upholstered side walls, the sole (floorboards) and the end walls
    for (const sd of [-1, 1]) {
      g.add(part(gridGeo([zs.map((z) => { const s = secAt(secs, z); return [sd * xo(s), ySole, z]; }), zs.map((z) => { const s = secAt(secs, z); return [sd * xo(s), K.deckY(s, xo(s)), z]; })], (p) => [(p[1] - ySole) * 1.6, p[2] * 2.5]), m.main));
    }
    g.add(part(gridGeo([-1, -0.5, 0, 0.5, 1].map((t) => zs.map((z) => { const s = secAt(secs, z); return [t * Math.min(xo(s), surfX(s, ySole) - 0.01), ySole, z]; })), (p) => [p[0] * 1.6, p[2] * 1.6]), floorboards));
    for (const [z, mat] of [[z0, z0 < 0 ? wood : m.main], [z1, m.main]]) {
      const s = secAt(secs, z);
      g.add(part(gridGeo([0, 1].map((k) => [-1, -0.5, 0, 0.5, 1].map((t) => [t * xo(s), k ? K.deckY(s, t * xo(s)) : ySole, z])), (p) => [p[0] * 0.5, p[1] * 0.5]), mat));
    }
    // chrome trim around the opening
    const rim = [];
    for (const z of zs) { const s = secAt(secs, z); rim.push([-xo(s), K.deckY(s, xo(s)) + 0.008, z]); }
    for (const t of [-0.5, 0, 0.5]) { const s = secAt(secs, z1); rim.push([t * xo(s), K.deckY(s, t * xo(s)) + 0.008, z1]); }
    for (const z of [...zs].reverse()) { const s = secAt(secs, z); rim.push([xo(s), K.deckY(s, xo(s)) + 0.008, z]); }
    for (const t of [0.5, 0, -0.5]) { const s = secAt(secs, z0); rim.push([t * xo(s), K.deckY(s, t * xo(s)) + 0.008, z0]); }
    g.add(part(tubeGeo(rim, 0.011, 5, true, 1), m.metal));
    dryMask(K, g, gridGeo([-1, 0, 1].map((t) => zs.map((z) => { const s = secAt(secs, z); return [t * xo(s), K.deckY(s, xo(s)), z]; }))));
  }
  // bench seats with piping, backrests standing just over the deck
  const bench = (zc) => {
    const s = secAt(secs, zc), w = 2 * xo(s) - 0.05;
    g.add(part(boxUV(rbox(w, 0.22, 0.44, 0.03), 4, true), m.main, 0, ySole + 0.11, zc));
    g.add(part(boxUV(rbox(w, 0.11, 0.5, 0.05), 4, true), m.main, 0, ySole + 0.275, zc - 0.01));
    g.add(part(tubeGeo([[-w / 2 + 0.03, ySole + 0.33, zc - 0.258], [w / 2 - 0.03, ySole + 0.33, zc - 0.258]], 0.009, 5, false, 1), ivory));
    const bk = new THREE.Group();
    bk.position.set(0, ySole + 0.3, zc + 0.29);
    bk.rotation.x = 0.2;
    bk.add(part(boxUV(rbox(w, 0.42, 0.12, 0.06), 4, true), m.main, 0, 0.21, 0));
    bk.add(part(tubeGeo([[-w / 2 + 0.04, 0.425, -0.05], [w / 2 - 0.04, 0.425, -0.05]], 0.009, 5, false, 1), ivory));
    g.add(bk);
  };
  bench(-0.52);
  bench(1.72);
  // three-piece windscreen in chrome frames
  const zw = -1.45, sw = secAt(secs, zw), yw = K.deckY(sw, 0.4) - 0.01;
  const up = V3(0, 0.29, 0.105);
  const pane = (a, b) => {
    const pts = [[a.x, a.y, a.z], [b.x, b.y, b.z], [b.x + up.x, b.y + up.y, b.z + up.z], [a.x + up.x, a.y + up.y, a.z + up.z]];
    g.add(part(gridGeo([[pts[0], pts[1]], [pts[3], pts[2]]]), m.glass));
    g.add(part(tubeGeo([...pts, pts[0]], 0.012, 6, false, 1), m.metal));
  };
  const c0 = V3(-0.4, yw, zw), c1 = V3(0.4, yw, zw);
  pane(c0, c1);
  pane(V3(-0.4 - 0.4 * Math.cos(0.38), yw - 0.01, zw + 0.4 * Math.sin(0.38)), c0);
  pane(c1, V3(0.4 + 0.4 * Math.cos(0.38), yw - 0.01, zw + 0.4 * Math.sin(0.38)));
  // dashboard: chrome-bezel gauges on the mahogany, a big ivory wheel
  const gaugeMat = new THREE.MeshBasicMaterial({ map: classicGaugeTex(K) });
  const zd = cockpits[0][0] + 0.004, sd0 = secAt(secs, zd), yDash = K.deckY(sd0, 0) - 0.14;
  for (const [x, y, r] of [[0.38, yDash + 0.02, 0.058], [0.2, yDash, 0.042], [0.56, yDash, 0.042], [-0.05, yDash, 0.035], [0.05, yDash - 0.07, 0.03]]) {
    g.add(part(new THREE.CircleGeometry(r, 26), gaugeMat, x, y, zd + 0.002));
    g.add(part(new THREE.TorusGeometry(r, 0.008, 6, 26), m.metal, x, y, zd + 0.004));
  }
  const wheel = new THREE.Group();
  wheel.position.set(0.38, yDash - 0.03, -1.0);
  wheel.rotation.x = -0.48;
  wheel.add(part(new THREE.TorusGeometry(0.2, 0.013, 10, 44), ivory));
  wheel.add(part(new THREE.TorusGeometry(0.1, 0.005, 6, 30), m.metal));
  wheel.add(part(new THREE.CylinderGeometry(0.035, 0.035, 0.04, 16), m.metal, 0, 0, 0, Math.PI / 2));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 - Math.PI / 2;
    wheel.add(part(new THREE.CylinderGeometry(0.006, 0.006, 0.19, 6), m.metal, Math.cos(a) * 0.1, Math.sin(a) * 0.1, 0, 0, 0, a - Math.PI / 2));
  }
  wheel.add(part(new THREE.CylinderGeometry(0.018, 0.022, 0.3, 10), m.metal, 0, 0, -0.15, Math.PI / 2));
  g.add(wheel);
  // engine hatch between the cockpits: chrome louvres and handles
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const z = 0.18 + i * 0.13, s = secAt(secs, z);
      g.add(part(rbox(0.3, 0.012, 0.04, 0.005), m.metal, sx * 0.42, K.deckY(s, 0.42) + 0.014, z, 0.5));
    }
  }
  g.add(part(rbox(0.03, 0.008, 1.08, 0.003), m.metal, 0, K.deckY(secAt(secs, 0.55), 0) + 0.004, 0.55));
  // underwater: shaft, strut, bronze propeller and rudder, a keel strip
  const bronze = std(K, { color: '#b9793d', metalness: 1, roughness: 0.32 });
  g.add(part(tubeGeo([[0, -0.4, 1.5], [0, -0.67, 2.72]], 0.022, 8), bronze));
  g.add(part(K.finGeo([[2.25, -0.43], [2.5, -0.43], [2.58, -0.66], [2.46, -0.68]], 0.02), bronze));
  const prop = K.propeller(null, fx, 0.17, 3, bronze);
  prop.position.set(0, -0.68, 2.78);
  prop.rotation.x = -0.12;
  g.add(prop);
  g.add(part(K.finGeo([[2.98, -0.43], [3.2, -0.43], [3.18, -0.86], [3.0, -0.84]], 0.025), bronze));
  g.add(part(K.finGeo(secs.filter((s) => s.u > 0.25 && s.u < 0.8).map((s) => [s.z, s.yk + 0.01]).concat(secs.filter((s) => s.u > 0.25 && s.u < 0.8).reverse().map((s) => [s.z, s.yk - 0.045])), 0.03), bottomPaint));
  // chrome stem band from the forefoot up the bow
  const stem = secs.filter((s) => s.u > 0.66).map((s) => [0, s.yk - 0.004, s.z - 0.004]);
  const tip = secs[secs.length - 1];
  for (let k = 1; k <= 4; k++) stem.push([0, lerp(tip.yk, tip.yd, k / 4) - 0.004, tip.z - 0.008]);
  g.add(part(tubeGeo(stem, 0.016, 6, false, 2), m.metal));
  // the name on the transom
  g.add(part(new THREE.PlaneGeometry(1.3, 0.4875), K.decalMat(transomNameTex(K, 'Dolce Vita')), 0, 0.12, L / 2 + 0.004));

  if (m.hi) classicDetails(K.detailGroup(g), def, m, K, { secs, gold, ivory, bronze, cockpits, xo });
  return { group: g, jets: [V3(0, -0.42, L / 2 + 0.02)] };
}

function classicDetails(d, def, m, K, c) {
  const { part, rbox, tubeGeo, lamp, cleat, secAt } = K;
  const { secs, ivory } = c;
  const L = def.length;
  const dy = (z, x = 0) => K.deckY(secAt(secs, z), x);
  // bow: torpedo light with red and green lenses, a pennant staff, cleat, twin trumpet horns, cowl vents
  const zb = -3.08;
  const bl = part(new THREE.CapsuleGeometry(0.026, 0.13, 6, 14), m.metal, 0, dy(zb) + 0.05, zb, Math.PI / 2);
  d.add(bl);
  d.add(part(rbox(0.02, 0.05, 0.06, 0.008), m.metal, 0, dy(zb) + 0.022, zb + 0.02));
  lamp(d, '#ff2b2b', -0.024, dy(zb) + 0.052, zb - 0.03, 0.013, 0.13);
  lamp(d, '#25ff6a', 0.024, dy(zb) + 0.052, zb - 0.03, 0.013, 0.13);
  const zs = -L / 2 + 0.08;
  d.add(part(new THREE.CylinderGeometry(0.008, 0.01, 0.42, 8), m.metal, 0, dy(zs) + 0.21, zs));
  const pen = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0, 0.11), new THREE.Vector2(0.24, 0.055)]);
  d.add(part(new THREE.ShapeGeometry(pen), std(K, { color: '#c8201f', roughness: 0.7 }), 0.004, dy(zs) + 0.3, zs, 0, -Math.PI / 2, 0));
  cleat(d, m, 0, dy(-2.75), -2.75, Math.PI / 2, 0.9);
  for (const sx of [-0.11, 0.11]) {
    const prof = [];
    for (let i = 0; i <= 10; i++) { const t = i / 10; prof.push(new THREE.Vector2(0.012 + 0.05 * t ** 3, -0.2 * t)); }
    const horn = part(new THREE.LatheGeometry(prof, 18), m.metal, sx, dy(-2.3) + 0.05, -2.2, Math.PI / 2);
    d.add(horn);
    d.add(part(rbox(0.03, 0.05, 0.05, 0.01), m.metal, sx, dy(-2.3) + 0.025, -2.18));
  }
  for (const sx of [-0.46, 0.46]) {
    const z = -1.85, y = dy(z, sx);
    d.add(part(tubeGeo([[sx, y, z + 0.05], [sx, y + 0.1, z + 0.03], [sx, y + 0.15, z - 0.03]], 0.035, 12, false, 4), m.metal));
    const prof = [];
    for (let i = 0; i <= 8; i++) { const t = i / 8; prof.push(new THREE.Vector2(0.035 + 0.035 * t * t, 0.09 * t)); }
    d.add(part(new THREE.LatheGeometry(prof, 18), m.metal, sx, y + 0.16, z - 0.04, -Math.PI / 2 + 0.25));
    d.add(part(new THREE.CircleGeometry(0.066, 18), m.dark, sx, y + 0.17, z - 0.13, 0, 0.0, 0));
  }
  // gear and throttle levers with ivory knobs, a grab bar for the passenger, the ignition
  const [zf0] = c.cockpits[0];
  const xr = c.xo(secAt(secs, -0.85)) - 0.03;
  d.add(part(rbox(0.04, 0.1, 0.16, 0.012), m.metal, xr, 0.36, -0.85));
  for (const [dz, col] of [[-0.03, ivory], [0.03, K.knobMat()]]) {
    d.add(part(tubeGeo([[xr - 0.01, 0.39, -0.85 + dz], [xr - 0.03, 0.5, -0.88 + dz], [xr - 0.04, 0.56, -0.92 + dz]], 0.007, 5), m.metal));
    d.add(part(new THREE.SphereGeometry(0.022, 12, 8), col, xr - 0.04, 0.57, -0.925 + dz));
  }
  const yDash = K.deckY(secAt(secs, zf0), 0) - 0.14;
  d.add(part(tubeGeo([[-0.6, yDash + 0.03, zf0 + 0.01], [-0.58, yDash + 0.07, zf0 + 0.06], [-0.3, yDash + 0.07, zf0 + 0.06], [-0.28, yDash + 0.03, zf0 + 0.01]], 0.011, 6), m.metal));
  d.add(part(new THREE.CylinderGeometry(0.018, 0.018, 0.015, 14), m.metal, 0.1, yDash - 0.07, zf0 + 0.008, Math.PI / 2));
  // engine hatch handles
  for (const sx of [-0.25, 0.25]) d.add(part(tubeGeo([[sx - 0.06, dy(0.08, sx), 0.08], [sx - 0.05, dy(0.08, sx) + 0.03, 0.08], [sx + 0.05, dy(0.08, sx) + 0.03, 0.08], [sx + 0.06, dy(0.08, sx), 0.08]], 0.008, 5), m.metal));
  // afterdeck: the ensign on its staff, stern light, cleats, filler cap, clamshell vents
  const zf = L / 2 - 0.12, yf = dy(zf);
  const dir = V3(0, Math.cos(0.32), Math.sin(0.32));
  d.add(part(new THREE.CylinderGeometry(0.02, 0.024, 0.04, 12), m.metal, 0, yf + 0.02, zf));
  const staff = part(new THREE.CylinderGeometry(0.008, 0.011, 0.9, 8), m.metal);
  staff.position.set(0, yf + dir.y * 0.45, zf + dir.z * 0.45);
  staff.rotation.x = 0.32;
  d.add(staff);
  d.add(part(new THREE.SphereGeometry(0.016, 10, 8), m.metal, 0, yf + dir.y * 0.9, zf + dir.z * 0.9));
  const top = V3(0, yf + dir.y * 0.86, zf + dir.z * 0.86);
  const rows = [];
  for (let i = 0; i <= 4; i++) {
    const row = [];
    for (let j = 0; j <= 8; j++) {
      const u = j / 8, v = i / 4;
      row.push([0.035 * Math.sin(u * 7 + v * 1.5) * u, top.y - v * 0.27 - u * 0.05, top.z + 0.012 + u * 0.4 + (1 - v) * 0.01]);
    }
    rows.push(row);
  }
  d.add(part(K.gridGeo(rows, (p, i, j) => [j / 8, 1 - i / 4]), std(K, { map: ensignTex(K), roughness: 0.8 })));
  const xl = -(secAt(secs, zf).hb - 0.18);
  d.add(part(new THREE.CylinderGeometry(0.008, 0.008, 0.5, 8), m.metal, xl, yf + 0.25, zf - 0.05));
  lamp(d, '#fff4dc', xl, yf + 0.52, zf - 0.05, 0.022, 0.2);
  for (const sx of [-1, 1]) {
    const z = L / 2 - 0.35, x = sx * (secAt(secs, z).hb - 0.12);
    cleat(d, m, x, dy(z, x), z, Math.PI / 2, 0.8);
    const z2 = 2.62, x2 = sx * 0.42;
    d.add(part(new THREE.SphereGeometry(0.07, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), m.metal, x2, dy(z2, x2), z2));
    d.add(part(rbox(0.1, 0.03, 0.012, 0.005), m.dark, x2, dy(z2, x2) + 0.025, z2 + 0.064));
  }
  d.add(part(new THREE.CylinderGeometry(0.04, 0.04, 0.012, 16), m.metal, 0.55, dy(2.45, 0.55) + 0.006, 2.45));
  // chrome exhaust outlets and lifting eyes on the transom
  for (const sx of [-0.55, 0.55]) {
    d.add(part(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 16, 1, true), m.metal, sx, 0.02, L / 2 + 0.02, Math.PI / 2));
    d.add(part(new THREE.CircleGeometry(0.046, 16), m.dark, sx, 0.02, L / 2 + 0.008));
    d.add(part(new THREE.TorusGeometry(0.025, 0.006, 6, 12), m.metal, sx * 1.35, 0.3, L / 2 + 0.012));
  }
}

/* ================================================================ VORTEX: offshore race catamaran */

function racecat(def, m, fx, K) {
  const { part, rbox, tubeGeo, gridGeo, secAt, surfX } = K;
  const g = new THREE.Group();
  const L = def.length, SX = 1.06, zTF = -3.05;
  const sp = K.hullGeo({ L, W: 0.98, H: 1.05, keel: 0.34, bowRise: 0.55, deck: 0.42, sheer: 0.13, chine: -0.2, nose: 1.25, sternBeam: 0.92, beamPos: 0.5, band: 0.45 });
  const ss = sp.secs;
  const sAt = (z) => secAt(ss, z);
  const hulls = [];
  for (const sx of [-1, 1]) {
    const hg = new THREE.Group();
    hg.position.x = sx * SX;
    hg.add(new THREE.Mesh(sp.geo, [m.bottom, m.accent, m.main, m.main, m.trim]));
    K.hullDressing(hg, ss, m, { rail: null, strakes: [0.35, 0.65], navZ: -L / 2 + 0.75, navSides: [sx] });
    // livery: a long slanted red band and a black pinstripe on the outer side, the name decal at the bow
    hg.add(part(K.sidePatch(ss, sx, L / 2, -1.2, (s) => lerp(s.ym, s.yd, 0.06), (s) => lerp(s.ym, s.yd, 0.5), { shear: -0.9, nu: 24 }), m.stripe));
    hg.add(part(K.sidePatch(ss, sx, L / 2, -1.5, (s) => lerp(s.ym, s.yd, 0.58), (s) => lerp(s.ym, s.yd, 0.66), { shear: -0.9, nu: 24 }), m.trim));
    K.sideDecal(hg, ss, m.text, sx, -2.35, 1.3, 0.3, 0.55);
    K.sideDecal(hg, ss, m.num, sx, 0.4, 0.6, 0.375, 0.7);
    g.add(hg);
    hulls.push(hg);
  }
  // one smooth deck over both hulls and the tunnel between them
  const xe = (z) => SX + sAt(z).hb;
  const yDeck = (x, z) => { const s = sAt(z), e = SX + s.hb; return s.yd + 0.006 + 0.07 * (1 - Math.min(1, (x / e) ** 2)); };
  const deckRows = [];
  for (let i = 0; i <= 16; i++) {
    const t = -1 + i / 8, row = [];
    for (let j = 0; j <= 40; j++) { const z = lerp(zTF, L / 2 - 0.002, j / 40), x = t * xe(z); row.push([x, yDeck(x, z), z]); }
    deckRows.push(row);
  }
  g.add(part(gridGeo(deckRows, (p) => [p[0] * 0.5, p[2] * 0.5]), m.main));
  const xi = (z) => SX - surfX(sAt(z), 0.14) + 0.01;
  const across = Array.from({ length: 9 }, (_, i) => -1 + i / 4);
  // rounded tunnel nose, the tunnel roof and its transom
  g.add(part(gridGeo(Array.from({ length: 9 }, (_, k) => {
    const a = (Math.PI * k) / 8;
    return across.map((t) => {
      const x = t * xi(zTF), yt = yDeck(x, zTF), ym = (yt + 0.14) / 2, hr = (yt - 0.14) / 2;
      return [x, ym + hr * Math.cos(a), zTF - 0.12 * Math.sin(a)];
    });
  })), m.main));
  g.add(part(gridGeo(across.map((t) => Array.from({ length: 21 }, (_, j) => { const z = lerp(zTF, L / 2, j / 20); return [t * xi(z), 0.14, z]; }))), m.dark));
  g.add(part(gridGeo([0, 1].map((k) => across.map((t) => { const x = t * xi(L / 2); return [x, k ? yDeck(x, L / 2) : 0.14, L / 2]; }))), m.trim));
  // red racing stripe down the deck, black pinstripes, the number on the nose
  const deckStrip = (xa, xb, z0, z1, mat, off = 0.004) => g.add(part(gridGeo([0, 0.5, 1].map((k) => Array.from({ length: 21 }, (_, j) => {
    const z = lerp(z0, z1, j / 20), x = lerp(xa, xb, k);
    return [x, yDeck(x, z) + off, z];
  }))), mat));
  deckStrip(-0.2, 0.2, zTF + 0.02, -1.9, m.stripe);
  for (const sx of [-1, 1]) deckStrip(sx * 0.26, sx * 0.3, zTF + 0.02, -1.9, m.trim);
  g.add(part(new THREE.PlaneGeometry(0.9, 0.5625), m.num, 0, yDeck(0, zTF + 0.75) + 0.008, zTF + 0.75, -Math.PI / 2));

  // safety-cell canopy: painted shell, dark tinted windows with rubber seals
  const cz = -0.6, cy = yDeck(0, cz) - 0.03, CS = [0.78, 0.52, 1.45];
  const shell = part(new THREE.SphereGeometry(1, 48, 16, 0, Math.PI * 2, 0, Math.PI / 2), m.main, 0, cy, cz);
  shell.scale.set(...CS);
  g.add(shell);
  const ell = (phi, th, k) => [-Math.cos(phi) * Math.sin(th) * CS[0] * k, cy + Math.cos(th) * CS[1] * k, cz + Math.sin(phi) * Math.sin(th) * CS[2] * k];
  const tint = std(K, { color: '#0b121c', roughness: 0.04, metalness: 0.55, envMapIntensity: 1.8 });
  const windows = [[Math.PI * 1.5 - 0.72, Math.PI * 1.5 + 0.72, 0.42, 1.2], [Math.PI + 0.12, Math.PI + 0.72, 0.72, 1.3], [Math.PI * 2 - 0.72, Math.PI * 2 - 0.12, 0.72, 1.3]];
  for (const [p0, p1, t0, t1] of windows) {
    const w = part(new THREE.SphereGeometry(1, 24, 8, p0, p1 - p0, t0, t1 - t0), tint, 0, cy, cz);
    w.scale.set(CS[0] * 1.006, CS[1] * 1.006, CS[2] * 1.006);
    g.add(w);
    const pts = [];
    for (let i = 0; i <= 10; i++) pts.push(ell(lerp(p0, p1, i / 10), t0, 1.009));
    for (let i = 1; i <= 6; i++) pts.push(ell(p1, lerp(t0, t1, i / 6), 1.009));
    for (let i = 1; i <= 10; i++) pts.push(ell(lerp(p1, p0, i / 10), t1, 1.009));
    for (let i = 1; i < 6; i++) pts.push(ell(p0, lerp(t1, t0, i / 6), 1.009));
    g.add(part(tubeGeo(pts, 0.013, 5, true, 1), m.rubber));
  }
  const seal = [];
  for (let i = 0; i < 40; i++) { const a = (i / 40) * Math.PI * 2; seal.push([Math.cos(a) * CS[0], cy + 0.015, cz + Math.sin(a) * CS[2]]); }
  g.add(part(tubeGeo(seal, 0.02, 5, true, 1), m.trim));
  // engine deck: two tall air scoops with grilles, a carbon centre panel and a spine
  const ys = (x, z) => yDeck(x, z);
  for (const sx of [-0.48, 0.48]) {
    g.add(part(rbox(0.42, 0.34, 1.15, 0.12), m.main, sx, ys(sx, 1.55) + 0.14, 1.55));
    g.add(part(rbox(0.34, 0.25, 0.03, 0.04), m.dark, sx, ys(sx, 1.55) + 0.15, 0.97));
    g.add(part(rbox(0.43, 0.06, 1.16, 0.03), m.stripe, sx, ys(sx, 1.55) + 0.24, 1.55));
  }
  g.add(part(rbox(1.3, 0.1, 2.2, 0.05), m.main, 0, ys(0, 2.5) + 0.02, 2.5));
  g.add(part(rbox(0.46, 0.012, 1.7, 0.006), m.carbon, 0, ys(0, 2.5) + 0.075, 2.55));
  g.add(part(K.finGeo([[1.0, 0], [3.45, 0], [3.35, 0.2], [1.6, 0.27]], 0.05), m.accent, 0, ys(0, 2) + 0.05, 0));
  // twin stabiliser fins carrying the wing, the race number outside and the name inside
  const yf0 = yDeck(1.24, 3.7) - 0.01, finTop = yf0 + 1.22;
  // (a fin of thickness t is 1.6 t thick with its rounded edges, so decals sit 0.8 t + a little out)
  for (const sx of [-1, 1]) {
    g.add(part(K.finGeo([[3.05, 0], [4.38, 0], [4.48, 1.22], [3.92, 1.22]], 0.07), m.main, sx * 1.24, yf0, 0));
    g.add(part(K.finGeo([[3.05, 0], [3.25, 0], [3.98, 1.22], [3.92, 1.22]], 0.076), m.stripe, sx * 1.24, yf0, 0));
    g.add(part(new THREE.PlaneGeometry(0.6, 0.375), m.num, sx * (1.24 + 0.062), yf0 + 0.6, 4.02, 0, (sx * Math.PI) / 2, 0));
  }
  g.add(part(K.wingGeo(2.56, 0.76, 0.1), m.main, 0, finTop - 0.07, 4.18));
  g.add(part(rbox(2.5, 0.035, 0.014, 0.006), m.dark, 0, finTop - 0.05, 4.56));
  // surface drives with five-blade cleaver props, steering rams, trim tabs, titanium exhausts
  const heat = std(K, { color: '#ffffff', map: heatTex(K), metalness: 1, roughness: 0.3 });
  for (const sx of [-1, 1]) {
    const x = sx * 0.48;
    g.add(part(rbox(0.2, 0.18, 0.8, 0.07), m.brushed, x, -0.08, L / 2 + 0.36));
    g.add(part(K.finGeo([[L / 2 + 0.15, -0.14], [L / 2 + 0.72, -0.14], [L / 2 + 0.7, -0.38], [L / 2 + 0.4, -0.38]], 0.025), m.brushed, x, 0, 0));
    const pr = K.propeller(null, fx, 0.32, 5, m.brushed);
    pr.position.set(x, -0.1, L / 2 + 0.82);
    g.add(pr);
    g.add(part(tubeGeo([[x + sx * 0.18, 0.16, L / 2], [x + sx * 0.08, -0.02, L / 2 + 0.5]], 0.022, 8), m.metal));
    g.add(part(rbox(0.36, 0.02, 0.24, 0.008), m.brushed, sx * SX, -0.47, L / 2 + 0.12));
    for (const ex of [0.2, 0.62]) {
      if (ex > 0.5 && Math.abs(sx * ex) > xi(L / 2)) continue;
      g.add(part(new THREE.CylinderGeometry(0.07, 0.075, 0.2, 18, 1, true), heat, sx * ex * 0.9, 0.36, L / 2 + 0.08, Math.PI / 2));
      g.add(part(new THREE.CircleGeometry(0.066, 18), m.dark, sx * ex * 0.9, 0.36, L / 2 + 0.02));
    }
  }
  if (m.hi) racecatDetails(K.detailGroup(g), def, m, K, { yDeck, cz, cy, CS, finTop, sAt, SX });
  return { group: g, jets: [V3(-0.48, -0.25, L / 2 + 0.85), V3(0.48, -0.25, L / 2 + 0.85)] };
}

function racecatDetails(d, def, m, K, c) {
  const { part, rbox, tubeGeo, lamp } = K;
  const { yDeck, cz, cy, CS, finTop } = c;
  const L = def.length;
  // cockpit seen through the windows: floor, two seats, the dash, wheel and throttles
  K.cockpitFloor(d, m, 0, cy + 0.03, cz, 0.62, 1.2);
  for (const sx of [-0.3, 0.3]) {
    const s = K.bucketSeat(m, 0.38, 0.24, 0.4);
    s.position.set(sx, cy + 0.03, cz + 0.35);
    d.add(s);
  }
  const dash = K.dashboard(m, 0.9, 0.12, 0.18, 2);
  dash.position.set(0, cy + 0.2, cz - 0.6);
  d.add(dash);
  const wh = K.steeringWheel(m, 0.12);
  wh.position.set(-0.3, cy + 0.3, cz - 0.38);
  wh.rotation.x = -0.5;
  d.add(wh);
  const th = K.throttles(m, 2);
  th.position.set(0.3, cy + 0.2, cz - 0.4);
  d.add(th);
  // roof: the escape hatch outline, the GPS dome and two antennas, rear-view camera pods on the sides
  const roofAt = (x, z) => cy + CS[1] * Math.sqrt(Math.max(0, 1 - (x / CS[0]) ** 2 - ((z - cz) / CS[2]) ** 2));
  const halfW = (y, z) => CS[0] * Math.sqrt(Math.max(0, 1 - ((y - cy) / CS[1]) ** 2 - ((z - cz) / CS[2]) ** 2));
  for (const [w, dd, x, z] of [[0.5, 0.012, 0, cz - 0.2], [0.5, 0.012, 0, cz + 0.32], [0.012, 0.52, -0.25, cz + 0.06], [0.012, 0.52, 0.25, cz + 0.06]]) d.add(part(rbox(w, 0.006, dd, 0.003), m.dark, x, roofAt(x, z) + 0.001, z));
  d.add(part(new THREE.SphereGeometry(0.07, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), std(K, { color: '#f4f4f2', roughness: 0.5 }), 0, roofAt(0, cz + 0.75) - 0.012, cz + 0.75));
  for (const sx of [-0.15, 0.15]) K.antenna(d, m, sx, roofAt(sx, cz + 0.95) - 0.02, cz + 0.95, 0.75, 0.12);
  for (const sx of [-1, 1]) {
    const x = sx * (halfW(cy + 0.2, cz + 0.2) + 0.03);
    d.add(part(rbox(0.07, 0.06, 0.12, 0.02), m.dark, x, cy + 0.2, cz + 0.2));
    d.add(part(new THREE.CircleGeometry(0.018, 12), m.window, x, cy + 0.2, cz + 0.261));
  }
  // yellow RESCUE arrows on the deck, pointing at the canopy from both sides
  const rescue = K.decalMat(stencilTex(K, 'rescue', 'RESCUE', { bg: '#ffd21f', fg: '#111111', arrow: true }));
  for (const sd of [-1, 1]) {
    const x = sd * (CS[0] + 0.3), z = cz + 0.1;
    d.add(part(new THREE.PlaneGeometry(0.4, 0.1), rescue, x, yDeck(x, z) + 0.006, z, -Math.PI / 2, 0, sd > 0 ? Math.PI : 0));
  }
  // deck: lifting eyes, NACA ducts, the extinguisher pull, grilles in the scoops
  for (const [x, z] of [[-0.9, -2.3], [0.9, -2.3], [-0.95, 2.9], [0.95, 2.9]]) d.add(part(new THREE.TorusGeometry(0.04, 0.01, 6, 14), m.metal, x, yDeck(x, z) + 0.02, z, 0, Math.PI / 2, 0));
  for (const sx of [-0.85, 0.85]) {
    const duct = new THREE.Shape([new THREE.Vector2(-0.04, 0), new THREE.Vector2(0.04, 0), new THREE.Vector2(0.08, 0.36), new THREE.Vector2(-0.08, 0.36)]);
    d.add(part(new THREE.ShapeGeometry(duct), m.dark, sx, yDeck(sx, 1.2) + 0.005, 1.0, -Math.PI / 2));
  }
  d.add(part(rbox(0.1, 0.02, 0.03, 0.008), std(K, { color: '#d21d1d', roughness: 0.4 }), 0.62, yDeck(0.62, -1.6) + 0.015, -1.6));
  d.add(part(rbox(0.012, 0.02, 0.09, 0.005), std(K, { color: '#d21d1d', roughness: 0.4 }), 0.62, yDeck(0.62, -1.6) + 0.03, -1.6));
  const exitS = K.decalMat(stencilTex(K, 'fire', 'FIRE PULL', { bg: '#ffffff', fg: '#c8191c' }));
  d.add(part(new THREE.PlaneGeometry(0.2, 0.05), exitS, 0.62, yDeck(0.62, -1.48) + 0.006, -1.48, -Math.PI / 2));
  if (m.grille) for (const sx of [-0.48, 0.48]) d.add(part(panelGeo(0.32, 0.23, 2.5, 1.8), m.grille, sx, yDeck(sx, 1.55) + 0.15, 0.952, 0, Math.PI, 0));
  // team decals on the scoops, the name on the fins and transom, quick-release pins on the engine hatch
  const team = K.decalMat(stencilTex(K, 'team', 'SUNWAKE RACING', { bg: '#111317', fg: '#ffffff', w: 512, h: 96 }));
  for (const sx of [-1, 1]) d.add(part(new THREE.PlaneGeometry(0.8, 0.15), team, sx * (0.48 + 0.212), yDeck(0.48, 1.55) + 0.14, 1.6, 0, (sx * Math.PI) / 2, 0));
  const nameW = K.decalMat(textTex(K, 'vortex', 'VORTEX', { color: '#ffffff', italic: 0.2 }));
  const nameR = K.decalMat(textTex(K, 'vortexR', 'VORTEX', { color: '#ffffff', italic: 0.2 }), def.colors.accent);
  for (const sx of [-1, 1]) d.add(part(new THREE.PlaneGeometry(0.9, 0.225), nameR, sx * (1.24 - 0.062), c.finTop - 0.55, 3.95, 0, (-sx * Math.PI) / 2, 0));
  d.add(part(new THREE.PlaneGeometry(0.56, 0.14), nameW, 0, 0.215, L / 2 + 0.004));
  for (const [x, z] of [[-0.6, 1.45], [0.6, 1.45], [-0.6, 3.55], [0.6, 3.55]]) d.add(part(new THREE.CylinderGeometry(0.018, 0.018, 0.012, 10), m.metal, x, yDeck(x, z) + 0.075, z));
  // red race light on the wing, white stern light, tow eyes at the bows
  if (m.brake) K.brakeLight(d, m, 0, finTop - 0.06, 4.575, 0.7, [-0.3, 0.3]);
  lamp(d, '#fff4dc', 0, finTop - 0.0, 4.4, 0.025, 0.22);
  for (const sx of [-1, 1]) {
    const z = -L / 2 + 0.12, s = c.sAt(z);
    d.add(part(new THREE.TorusGeometry(0.035, 0.009, 6, 14), m.metal, sx * c.SX, lerp(s.yk, s.yd, 0.45), z - 0.02));
  }
  // fuel and oil filler caps on the engine hatch, a grab handle by the canopy
  for (const x of [-0.3, 0.3]) d.add(part(new THREE.CylinderGeometry(0.045, 0.045, 0.012, 16), m.metal, x, yDeck(x, 3.1) + 0.077, 3.1));
  d.add(part(tubeGeo([[0.55, yDeck(0.55, cz - 0.2), cz - 0.2], [0.56, yDeck(0.56, cz) + 0.05, cz], [0.55, yDeck(0.55, cz + 0.2), cz + 0.2]], 0.012, 6), m.metal));
}

/* ================================================================ COMET: turbojet record hydroplane */

// a decal wrapped round a cylinder lying along Z (radius r, centre height yc), on the +X side (sd = 1) or -X side
function wrapDecal(K, r, yc, z0, z1, span, sd) {
  const rows = [];
  for (let i = 0; i <= 4; i++) {
    const b = -span / 2 + (span * i) / 4, row = [];
    for (let j = 0; j <= 12; j++) { const z = lerp(z0, z1, j / 12); row.push([sd * r * Math.cos(b), yc + r * Math.sin(b), z]); }
    rows.push(row);
  }
  return K.gridGeo(rows, (p, i, j) => [sd > 0 ? 1 - j / 12 : j / 12, i / 4]);
}

function jetboat(def, m, fx, K) {
  const { part, rbox, tubeGeo, gridGeo, secAt } = K;
  const g = new THREE.Group();
  const L = def.length;
  // needle fuselage
  const fu = K.hullGeo({ L, W: 1.1, H: 1.15, keel: 0.22, bowRise: 0.24, deck: 0.42, sheer: 0.06, chine: -0.14, nose: 2.1, sternBeam: 0.95, beamPos: 0.3, band: 0.36 });
  const fs = fu.secs;
  g.add(new THREE.Mesh(fu.geo, [m.bottom, m.accent, m.main, m.main, m.trim]));
  K.hullDressing(g, fs, m, { rail: null, strakes: [0.5] });
  for (const sd of [-1, 1]) {
    g.add(part(K.bandStripe(fs, sd, L / 2, -L / 2 + 0.7, 0.12, 0.3), m.stripe));
    g.add(part(K.bandStripe(fs, sd, L / 2, -L / 2 + 1.1, 0.36, 0.42), m.trim));
    K.sideDecal(g, fs, m.text, sd, 1.4, 1.2, 0.27, 0.72);
  }
  // forward sponsons on short aerofoil struts
  const sp = K.hullGeo({ L: 3.1, W: 0.62, H: 0.85, keel: 0.22, bowRise: 0.45, deck: 0.45, sheer: 0.12, chine: -0.2, nose: 1.3, sternBeam: 0.8, band: 0.42 });
  for (const sx of [-1, 1]) {
    const sg = new THREE.Group();
    sg.position.set(sx * 1.18, -0.05, -2.15);
    sg.add(new THREE.Mesh(sp.geo, [m.bottom, m.accent, m.main, m.main, m.trim]));
    K.hullDressing(sg, sp.secs, m, { rail: null, strakes: [0.55], navZ: -1.25, navSides: [sx] });
    sg.add(part(K.deckStripe(sp.secs, 0, 0.14, -1.45, 1.5), m.stripe));
    K.sideDecal(sg, sp.secs, m.num, sx, 0.2, 0.62, 0.3875, 0.55);
    g.add(sg);
    g.add(part(K.wingGeo(0.66, 1.3, 0.11), m.main, sx * 0.72, 0.24, -2.15));
    g.add(part(rbox(0.66, 0.012, 0.16, 0.005), m.stripe, sx * 0.72, 0.29, -2.62));
  }
  // cockpit under a bubble canopy, ahead of the engine
  const zc = -0.95, yc = K.deckY(secAt(fs, zc), 0);
  K.cockpitFloor(g, m, 0, yc + 0.003, zc, 0.36, 0.62);
  const cp = K.canopy(m, 0.4, 1.0, 0.95, 1.7, m.metal);
  cp.position.set(0, yc, zc);
  g.add(cp);
  // the turbojet: painted nacelle, bare hot section, chrome intake lip with the compressor inside
  const N = { y: 1.02, z0: 0.32, z1: 3.55 };
  const prof = (pts) => new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), 40).rotateX(Math.PI / 2);
  const front = prof([[0.415, N.z0 + 0.02], [0.432, 0.6], [0.444, 1.1], [0.446, 1.7], [0.44, 2.3], [0.432, 2.6]]);
  g.add(part(front, m.main, 0, N.y, 0));
  const heat = std(K, { color: '#ffffff', map: heatTex(K), metalness: 1, roughness: 0.28 });
  g.add(part(prof([[0.432, 2.6], [0.42, 3.0], [0.395, 3.3], [0.37, N.z1]]), heat, 0, N.y, 0));
  g.add(part(new THREE.TorusGeometry(0.4, 0.028, 12, 40), m.metal, 0, N.y, N.z0));
  g.add(part(new THREE.CylinderGeometry(0.385, 0.385, 0.5, 40, 1, true), m.dark, 0, N.y, N.z0 + 0.25, Math.PI / 2));
  g.add(part(new THREE.CircleGeometry(0.385, 40), m.dark, 0, N.y, N.z0 + 0.5, 0, Math.PI, 0));
  g.add(part(new THREE.ConeGeometry(0.13, 0.26, 24), m.metal, 0, N.y, N.z0 + 0.36, -Math.PI / 2));
  // compressor fan: 22 twisted blades round a hub, one merged mesh that spins with the throttle
  const fanProto = new THREE.Group();
  fanProto.add(part(new THREE.CylinderGeometry(0.11, 0.11, 0.07, 24), m.brushed, 0, 0, 0, Math.PI / 2));
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2;
    const bl = part(rbox(0.012, 0.25, 0.06, 0.004), m.brushed);
    bl.position.set(Math.cos(a) * 0.235, Math.sin(a) * 0.235, 0);
    bl.rotation.set(0, 0.5, a - Math.PI / 2, 'ZYX'); // pitch round the blade's own length, then turn it into place
    fanProto.add(bl);
  }
  const fan = K.bake(fanProto);
  fan.userData.keep = true;
  fan.position.set(0, N.y, N.z0 + 0.46);
  g.add(fan);
  fx.props.push(fan);
  // convergent nozzle petals, the glowing exhaust and its afterburner flame (it grows with throttle and nitro)
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const pet = new THREE.Group();
    pet.position.set(0, N.y, N.z1);
    pet.rotation.z = a;
    const p = part(rbox(0.17, 0.014, 0.46, 0.005), heat, 0, 0.355, 0.22);
    p.rotation.x = 0.13;
    pet.add(p);
    g.add(pet);
  }
  g.add(part(new THREE.CylinderGeometry(0.3, 0.3, 0.3, 32, 1, true), m.dark, 0, N.y, N.z1 + 0.15, Math.PI / 2));
  const glowMat = new THREE.MeshBasicMaterial({ color: '#ffb46a', toneMapped: false });
  g.add(part(new THREE.CircleGeometry(0.29, 32), glowMat, 0, N.y, N.z1 + 0.2));
  g.add(part(new THREE.ConeGeometry(0.11, 0.3, 20), heat, 0, N.y, N.z1 + 0.12, Math.PI / 2));
  const hal = new THREE.Sprite(new THREE.SpriteMaterial({ map: K.haloTex(), color: '#ff9a4a', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0.7 }));
  hal.position.set(0, N.y, N.z1 + 0.55);
  hal.userData.base = 1.5;
  hal.scale.setScalar(1.5);
  g.add(hal);
  fx.halos.push(hal);
  const flameMat = new THREE.MeshBasicMaterial({ map: flameTex(K), color: '#ffffff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: DS });
  const coreMat = new THREE.MeshBasicMaterial({ map: flameTex(K), color: '#9fd8ff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: DS });
  const cone = new THREE.LatheGeometry([new THREE.Vector2(1, 0), new THREE.Vector2(0.86, 0.3), new THREE.Vector2(0.52, 0.7), new THREE.Vector2(0.001, 1)], 24).rotateX(Math.PI / 2);
  for (const [mat, wid, len] of [[flameMat, 0.28, 3.2], [coreMat, 0.16, 1.7]]) {
    const f = new THREE.Mesh(cone, mat);
    f.position.set(0, N.y, N.z1 + 0.32);
    f.userData = { keep: true, wid, len };
    f.scale.set(wid, wid, len * 0.4);
    f.renderOrder = 2;
    g.add(f);
    fx.flames.push(f);
  }
  // pylons under the engine, the tall fin with a T-tail, the water rudder and planing shoe, the pitot on the nose
  for (const [za, zb] of [[0.7, 1.5], [2.2, 3.0]]) g.add(part(K.finGeo([[za, K.deckY(secAt(fs, za), 0) - 0.02], [zb, K.deckY(secAt(fs, zb), 0) - 0.02], [zb - 0.1, N.y - 0.36], [za + 0.15, N.y - 0.36]], 0.14), m.trim));
  const fin = [[2.15, N.y + 0.4], [3.5, N.y + 0.33], [3.78, 2.62], [3.22, 2.62]];
  g.add(part(K.finGeo(fin, 0.07), m.main));
  g.add(part(K.finGeo([[2.15, N.y + 0.4], [2.45, N.y + 0.39], [3.36, 2.62], [3.22, 2.62]], 0.076), m.stripe));
  for (const sd of [-1, 1]) g.add(part(new THREE.PlaneGeometry(0.5, 0.3125), m.num, sd * 0.062, 1.95, 3.25, 0, (sd * Math.PI) / 2, 0));
  g.add(part(K.wingGeo(1.5, 0.5, 0.05), m.accent, 0, 2.62, 3.55));
  const ys = secs0(fs);
  g.add(part(K.finGeo([[3.45, ys + 0.02], [4.1, ys + 0.02], [4.05, ys - 0.3], [3.72, ys - 0.3]], 0.03), m.brushed));
  g.add(part(rbox(0.52, 0.04, 0.6, 0.015), m.dark, 0, ys - 0.005, 3.85));
  const nose = fs[fs.length - 1];
  g.add(part(new THREE.CylinderGeometry(0.004, 0.012, 0.6, 8), m.metal, 0, nose.yd - 0.03, nose.z - 0.3, -Math.PI / 2));
  // the name wrapped round the nacelle
  const nameMat = K.decalMat(textTex(K, 'comet', 'COMET', { color: '#ffffff', italic: 0.18 }), def.colors.accent);
  for (const sd of [-1, 1]) g.add(part(wrapDecal(K, 0.452, N.y + 0.03, 1.05, 2.25, 0.62, sd), nameMat));
  if (m.hi) jetboatDetails(K.detailGroup(g), def, m, K, { fs, N, zc, yc });
  return { group: g, jets: [V3(0, -0.42, L / 2 - 0.3)], glow: true };
}
const secs0 = (fs) => fs[0].yk;

function jetboatDetails(d, def, m, K, c) {
  const { part, rbox, tubeGeo, lamp } = K;
  const { N, zc, yc, fs } = c;
  // cockpit: seat, dash with the dials, a small wheel, canopy frames
  const seat = K.bucketSeat(m, 0.36, 0.2, 0.36);
  seat.position.set(0, yc, zc + 0.24);
  d.add(seat);
  const dash = K.dashboard(m, 0.4, 0.1, 0.14, 1);
  dash.position.set(0, yc + 0.12, zc - 0.36);
  d.add(dash);
  const wh = K.steeringWheel(m, 0.1);
  wh.position.set(0, yc + 0.2, zc - 0.14);
  wh.rotation.x = -0.5;
  d.add(wh);
  K.canopyFrames(d, m.metal, [0, yc, zc], 0.4, 0.38, 0.68, [-0.75, 0.75], 0.012);
  // engine: panel lines, fuel and sensor lines with clamps, the intake warning
  for (const z of [0.95, 1.7, 2.45]) d.add(part(new THREE.TorusGeometry(0.447, 0.004, 4, 40), m.dark, 0, N.y, z));
  const danger = K.decalMat(stencilTex(K, 'intake', 'DANGER  JET INTAKE', { bg: '#ffffff', fg: '#c8191c' }));
  const noStep = K.decalMat(stencilTex(K, 'nostep', 'NO STEP', { bg: '#ffffff', fg: '#111111' }));
  for (const sd of [-1, 1]) {
    const pts = [];
    for (let i = 0; i <= 8; i++) { const z = lerp(0.7, 3.2, i / 8), r = 0.46 - (z > 2.6 ? (z - 2.6) * 0.06 : 0); pts.push([sd * r * Math.cos(0.5), N.y - r * Math.sin(0.5), z]); }
    d.add(part(tubeGeo(pts, 0.012, 6, false, 2), m.brushed));
    for (const z of [1.0, 1.8, 2.6]) d.add(part(new THREE.TorusGeometry(0.016, 0.005, 5, 10), m.dark, sd * 0.4, N.y - 0.22, z, 0, 0, 0));
    d.add(part(wrapDecal(K, 0.452, N.y - 0.2, 0.55, 1.0, 0.18, sd), danger));
    // NO STEP on the wing struts (on the top of the aerofoil, just behind its thickest part)
    d.add(part(new THREE.PlaneGeometry(0.28, 0.07), noStep, sd * 0.72, 0.281, -1.95, -Math.PI / 2));
  }
  d.add(part(new THREE.TorusGeometry(0.432, 0.012, 6, 40), std(K, { color: '#d21d1d', roughness: 0.4 }), 0, N.y, N.z0 + 0.09));
  const rescue = K.decalMat(stencilTex(K, 'rescue', 'RESCUE', { bg: '#ffd21f', fg: '#111111', arrow: true }));
  d.add(part(new THREE.PlaneGeometry(0.3, 0.075), rescue, 0.34, K.deckY(K.secAt(fs, zc + 0.75), 0.34) + 0.004, zc + 0.75, -Math.PI / 2, 0, Math.PI / 2));
  // fin: rudder hinge line, tail light and antenna; brake light under the tail
  d.add(part(rbox(0.074, 1.0, 0.012, 0.004), m.dark, 0, 1.95, 3.5, 0.24));
  lamp(d, '#fff4dc', 0, 2.62, 3.82, 0.022, 0.2);
  K.antenna(d, m, 0, 2.64, 3.4, 0.5, 0.15);
  if (m.brake) K.brakeLight(d, m, 0, 0.3, def.length / 2 + 0.004, 0.5, [-0.2, 0.2]);
}

/* ================================================================ export */

export const FLEET = { skiff, pontoon, classic, racecat, jetboat };
// where the new boats sit in the water, for the foam: [x, z, half length, half width]
export const FLEET_FOOTPRINT = {
  skiff: [[0, 0.05, 2.1, 0.84]],
  pontoon: [[-0.98, 0.05, 3.15, 0.33], [0, 0.05, 3.2, 0.33], [0.98, 0.05, 3.15, 0.33]],
  classic: [[0, 0.1, 3.3, 1.0]],
  racecat: [[-1.06, 0.1, 4.2, 0.46], [1.06, 0.1, 4.2, 0.46]],
  jetboat: [[0, 1.2, 2.9, 0.5], [-1.18, -2.15, 1.45, 0.3], [1.18, -2.15, 1.45, 0.3]],
};
export const FLEET_FINISH = { jetboat: 'metal' };
