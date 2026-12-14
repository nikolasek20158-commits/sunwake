// Map definitions: the race circuit and the free-roam archipelago.
import { mulberry32 } from './util.js';

const MOUNTAINS = [
  { x: 60, z: -1500, r: 380, h: 330 }, { x: -520, z: -1350, r: 260, h: 210 }, { x: 620, z: -1650, r: 300, h: 260 },
  { x: -1550, z: -300, r: 300, h: 200 }, { x: 1550, z: 150, r: 350, h: 240 }, { x: -250, z: 1650, r: 400, h: 220 },
  { x: 950, z: 1350, r: 260, h: 160 }, { x: -1200, z: 1000, r: 280, h: 180 }, { x: 1250, z: -1050, r: 260, h: 190 },
];

export const RACE_MAP = {
  id: 'coral',
  name: 'CORAL CIRCUIT',
  kind: 'race',
  waveScale: 0.7,
  sky: 'sunset',
  bounds: { x: 120, z: -40, r: 950 },
  track: {
    width: 44,
    startS: 60,
    gates: 10,
    points: [
      [0, 180], [0, -60], [10, -250], [100, -335], [215, -300], [260, -160],
      [205, -30], [270, 75], [240, 200], [145, 255], [55, 270], [-25, 225],
    ],
  },
  islands: [
    { x: 125, z: -10, r: 45, h: 14, palms: 16, rocks: 5, huts: 1 },
    { x: 150, z: 150, r: 30, h: 8, palms: 8, rocks: 2 },
    { x: 62, z: -190, r: 17, h: 4, palms: 2, rocks: 4, lighthouse: true },
    { x: -110, z: -80, r: 50, h: 12, palms: 14, rocks: 3, huts: 1 },
    { x: -90, z: 120, r: 30, h: 7, palms: 7, rocks: 2 },
    { x: -120, z: -280, r: 40, h: 9, palms: 9, rocks: 3 },
    { x: 130, z: -470, r: 55, h: 18, palms: 12, rocks: 6 },
    { x: 380, z: -120, r: 45, h: 12, palms: 10, rocks: 3 },
    { x: 300, z: -60, r: 24, h: 6, palms: 5, rocks: 2 },
    { x: 380, z: 230, r: 40, h: 10, palms: 9, rocks: 3, huts: 1 },
    { x: 150, z: 380, r: 45, h: 11, palms: 10, rocks: 3 },
    { x: -100, z: 330, r: 35, h: 8, palms: 7, rocks: 2 },
    { x: -420, z: -620, r: 80, h: 26, palms: 14, rocks: 6 },
    { x: 520, z: -720, r: 90, h: 30, palms: 14, rocks: 6 },
    { x: -600, z: 200, r: 70, h: 20, palms: 12, rocks: 4 },
    { x: 650, z: 300, r: 80, h: 22, palms: 12, rocks: 5 },
    { x: 200, z: 800, r: 100, h: 28, palms: 14, rocks: 6 },
    { x: -300, z: 700, r: 60, h: 15, palms: 10, rocks: 3 },
  ],
  ramps: [
    { s: 230, lat: -12, w: 7, len: 13, h: 2.6 },
    { s: 1075, lat: 11, w: 7, len: 13, h: 2.6 },
  ],
  mountains: MOUNTAINS,
  showcase: { x: 28, z: 105, yaw: 0.25 },
  // the 50 m yacht is too long for the spot by the start line (it would sit across the buoys and the arch),
  // so in the menus and the garage it floats in open water a little further out, 32 m clear of everything
  showcaseBig: { x: 67, z: 90, yaw: 0.25 },
};

function genArchipelago() {
  const rnd = mulberry32(90210);
  const islands = [
    { x: 0, z: -60, r: 120, h: 42, palms: 34, rocks: 12, huts: 3 },
    { x: 420, z: -380, r: 24, h: 5, palms: 3, rocks: 4, lighthouse: true },
    { x: -95, z: 420, r: 38, h: 7, palms: 9, rocks: 2, huts: 2, dock: true },
  ];
  const spawn = { x: 40, z: 330 };
  let tries = 0;
  while (islands.length < 30 && tries++ < 4000) {
    const ang = rnd() * Math.PI * 2;
    const dist = 200 + Math.sqrt(rnd()) * 1150;
    const r = 16 + Math.pow(rnd(), 1.6) * 62;
    const x = Math.cos(ang) * dist, z = Math.sin(ang) * dist;
    if (Math.hypot(x - spawn.x, z - spawn.z) < 170 + r) continue;
    if (islands.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + r + 75)) continue;
    const rocky = rnd() < 0.22;
    islands.push({
      x: Math.round(x), z: Math.round(z), r: Math.round(r), h: Math.round(rocky ? 5 + r * 0.25 : 4 + r * 0.3 + rnd() * 6),
      palms: rocky ? 0 : Math.round(2 + r * 0.22), rocks: Math.round(1 + r * 0.06 + (rocky ? 5 : 0)), rocky, huts: !rocky && r > 40 && rnd() < 0.5 ? 1 : 0,
    });
  }
  const clearOf = (x, z, pad) => islands.every((o) => Math.hypot(o.x - x, o.z - z) > o.r + pad) && Math.hypot(x, z) < 1350;
  const ramps = [];
  // a couple of ramps right in front of the spawn so the fun starts immediately
  ramps.push({ x: 40, z: 190, yaw: Math.PI, w: 8, len: 14, h: 3.0 });
  ramps.push({ x: 150, z: 260, yaw: Math.PI * 0.75, w: 7, len: 12, h: 2.4 });
  tries = 0;
  while (ramps.length < 16 && tries++ < 3000) {
    const x = (rnd() - 0.5) * 2400, z = (rnd() - 0.5) * 2400;
    if (!clearOf(x, z, 70) || ramps.some((r) => Math.hypot(r.x - x, r.z - z) < 160)) continue;
    const big = rnd() < 0.3;
    ramps.push({ x: Math.round(x), z: Math.round(z), yaw: rnd() * Math.PI * 2, w: big ? 9 : 7, len: big ? 17 : 13, h: big ? 4.2 : 2.8 });
  }
  const coins = [];
  // coins floating in lines on the water
  tries = 0;
  while (coins.length < 84 && tries++ < 5000) {
    const x = (rnd() - 0.5) * 2300, z = (rnd() - 0.5) * 2300;
    const dir = rnd() * Math.PI * 2;
    const line = [];
    for (let i = 0; i < 5; i++) {
      const cx = x + Math.cos(dir) * i * 13, cz = z + Math.sin(dir) * i * 13;
      if (!clearOf(cx, cz, 25)) { line.length = 0; break; }
      line.push({ x: Math.round(cx), z: Math.round(cz), y: 1.5 });
    }
    coins.push(...line);
  }
  // coins in the air after each ramp: jump through them!
  for (const r of ramps) {
    const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw);
    for (let i = 0; i < 3; i++) {
      const d = r.len + 9 + i * 9;
      coins.push({ x: Math.round(r.x + fx * d), z: Math.round(r.z + fz * d), y: r.h + 2.6 - i * 0.6, air: true });
    }
  }
  coins.forEach((c, i) => (c.id = i));
  return { islands, ramps, coins, spawn };
}

const ARCH = genArchipelago();

export const FREE_MAP = {
  id: 'islands',
  name: 'SUNSET ISLANDS',
  kind: 'free',
  waveScale: 1.0,
  sky: 'sunset',
  bounds: { x: 0, z: 0, r: 1480 },
  islands: ARCH.islands,
  ramps: ARCH.ramps,
  coins: ARCH.coins,
  spawn: { x: ARCH.spawn.x, z: ARCH.spawn.z, yaw: 0 },
  mountains: MOUNTAINS.map((m) => ({ ...m, x: m.x * 1.35, z: m.z * 1.35 })),
};

export const MAPS = { coral: RACE_MAP, islands: FREE_MAP };
