// Shared game data. Used by the browser AND by server.js, so keep it plain JS (no DOM, no three.js).

export const GAME_NAME = 'SUNWAKE';
export const START_MONEY = 500;
export const COIN_VALUE = 15;
export const MAX_ROOM = 6;          // players in one multiplayer room
export const MIN_LAP_SECONDS = 14;  // sanity check for reported lap times (the fastest boats lap in about 25 s)

// top = top speed (m/s), accel = engine push (m/s²), turn/grip = handling, nitro = boost power.
// The garage shows them in this order (cheapest first).
export const BOATS = [
  {
    id: 'skipper', name: 'SKIPPER', tag: 'Trusty starter runabout', price: 0, model: 'runabout',
    top: 24, accel: 7.5, turn: 1.0, grip: 1.0, nitro: 0.85, mass: 850, length: 5.0, width: 2.1, height: 1.0,
    colors: { main: '#f4f1ea', accent: '#1f6fd1', trim: '#12233f' },
  },
  {
    // an old riveted aluminium fishing skiff with a 25 hp tiller outboard, rods, a cooler and oars: light and slow
    id: 'minnow', name: 'MINNOW 14', tag: 'Old tin fishing skiff, 25 hp tiller', price: 400, model: 'skiff',
    top: 16, accel: 5.5, turn: 1.12, grip: 0.92, nitro: 0.6, mass: 420, length: 4.4, width: 1.75, height: 0.95,
    colors: { main: '#476b4a', accent: '#f4f1ea', trim: '#1d2230' },
  },
  {
    // a tritoon party barge: three aluminium tubes, a fenced deck with couches, a table and a bimini top. The slowest.
    id: 'lagoon', name: 'LAGOON 22', tag: 'Party pontoon with couches and a sun top', price: 900, model: 'pontoon',
    top: 13, accel: 4.2, turn: 0.72, grip: 1.15, nitro: 0.55, mass: 1500, length: 7.0, width: 2.6, height: 1.0,
    liftMul: 0.55, labelY: 3.0, // tubes barely plane; the name floats over the sun top
    colors: { main: '#f2f1ec', accent: '#1f6fd1', trim: '#20252f' },
  },
  {
    id: 'coral', name: 'CORAL DART', tag: 'Light, twitchy sport boat', price: 1500, model: 'sport',
    top: 29, accel: 9, turn: 1.08, grip: 1.0, nitro: 0.95, mass: 880, length: 5.4, width: 2.2, height: 1.0,
    colors: { main: '#ff6b5a', accent: '#f4f1ea', trim: '#1d2230' },
  },
  {
    id: 'reef', name: 'REEF RUNNER', tag: 'Twin-hull catamaran, rock steady', price: 4000, model: 'cat',
    top: 34, accel: 10.5, turn: 1.0, grip: 1.15, nitro: 1.0, mass: 1000, length: 6.0, width: 2.8, height: 1.1,
    colors: { main: '#ffc93c', accent: '#1d2230', trim: '#f4f1ea' },
  },
  {
    // a 1950s varnished mahogany runabout: chrome fittings, tuck-and-roll seats (the paint colour) and a V8 rumble
    id: 'dolce', name: 'DOLCE VITA', tag: '1950s mahogany classic, more style than speed', price: 6000, model: 'classic',
    top: 21, accel: 6.5, turn: 0.95, grip: 1.05, nitro: 0.7, mass: 1300, length: 6.8, width: 2.15, height: 1.05,
    colors: { main: '#a51c24', accent: '#efe6cf', trim: '#3a1a10' },
  },
  {
    id: 'marlin', name: 'MARLIN GT', tag: 'Offshore power boat, huge top end', price: 9000, model: 'offshore',
    top: 39, accel: 11.5, turn: 1.02, grip: 1.05, nitro: 1.1, mass: 1150, length: 6.6, width: 2.5, height: 1.2,
    colors: { main: '#7b5cff', accent: '#f4f1ea', trim: '#1a1533' },
  },
  {
    id: 'typhoon', name: 'TYPHOON 07', tag: 'Twin-jet hydroplane race machine', price: 18000, model: 'hydro',
    top: 44, accel: 13.5, turn: 1.12, grip: 1.1, nitro: 1.2, mass: 1050, length: 6.2, width: 3.0, height: 1.1,
    colors: { main: '#e8322d', accent: '#f6f1e7', trim: '#20252f' },
  },
  {
    id: 'aurora', name: 'AURORA X', tag: 'Prototype hover-racer from the future', price: 35000, model: 'hover',
    top: 50, accel: 15, turn: 1.2, grip: 1.15, nitro: 1.4, mass: 980, length: 6.4, width: 2.9, height: 1.0,
    colors: { main: '#14d8c4', accent: '#0d1220', trim: '#f4f1ea' },
  },
  {
    // a real-size 50 m superyacht: slow, no nitro, free roam only, and the owner gives it a name
    id: 'yacht', name: 'YACHT', tag: 'Just pure luxury', price: 50000, model: 'yacht',
    top: 9.5, accel: 1.1, turn: 0.2, grip: 1.0, nitro: 0, mass: 380000, length: 50, width: 9.3, height: 6,
    freeOnly: true, named: true, horn: true, // hold H (or the phone's H button) for the ship's horn
    // displacement hull: floats with the waterline at the model origin, almost no planing lift, heavy steering
    hullY: -1.0, hullDepth: 2.8, liftMul: 0.12, yawResp: 1.2, labelY: 19,
    colors: { main: '#f7f6f1', accent: '#1b2230', trim: '#f3f1eb' },
  },
  {
    // an offshore race catamaran: twin sponsons, a closed safety cockpit, two surface-drive props and a big wing
    id: 'vortex', name: 'VORTEX 1', tag: 'Offshore race catamaran, 2 x 900 hp', price: 60000, model: 'racecat',
    top: 56, accel: 15.5, turn: 1.08, grip: 1.12, nitro: 1.45, mass: 1350, length: 8.8, width: 3.1, height: 1.15,
    colors: { main: '#f4f4f2', accent: '#e2261c', trim: '#161a22' },
  },
  {
    // a jet-powered water speed record hydroplane: needle hull, two front sponsons and a turbojet with an afterburner
    id: 'comet', name: 'COMET', tag: 'Jet-powered speed record hydroplane', price: 90000, model: 'jetboat',
    top: 63, accel: 16, turn: 0.98, grip: 1.08, nitro: 1.55, mass: 1250, length: 8.4, width: 2.9, height: 1.15,
    labelY: 3.3, // the name floats over the tail fin
    colors: { main: '#1d4fbf', accent: '#f4f4f2', trim: '#0d1422' },
  },
];
export const BOAT_BY_ID = Object.fromEntries(BOATS.map((b) => [b.id, b]));

export const PAINTS = [
  '#e8322d', '#ff6b5a', '#ff9f1c', '#ffc93c', '#22c55e', '#14d8c4',
  '#1f6fd1', '#7b5cff', '#ff7ab6', '#f4f1ea', '#20252f',
];

export const DIFFICULTIES = {
  // prize money (1st, 2nd, 3rd, the rest), about a quarter more than before the nitro upgrades came in
  rookie: { id: 'rookie', name: 'ROOKIE', rewards: [500, 320, 200, 80], boats: ['skipper', 'skipper', 'skipper', 'skipper', 'skipper'], skill: [0.86, 0.95] },
  pro: { id: 'pro', name: 'PRO', rewards: [1250, 750, 450, 150], boats: ['coral', 'reef', 'coral', 'reef', 'coral'], skill: [0.88, 0.96] },
  legend: { id: 'legend', name: 'LEGEND', rewards: [3100, 1900, 1000, 320], boats: ['marlin', 'typhoon', 'marlin', 'typhoon', 'aurora'], skill: [0.9, 0.98] },
};
export const LAP_OPTIONS = [1, 3, 5];
export const LAP_MULT = { 1: 0.45, 3: 1, 5: 1.6 };
export const MP_REWARDS = [1000, 650, 450, 320, 250, 200, 150, 120];
export const MP_DNF_REWARD = 80;

export const BOT_NAMES = [
  'Captain Kelp', 'Salty Sam', 'Wavey Davey', 'Nova Fin', 'Jet Jessie', 'Coral Cody',
  'Tidal Tina', 'Marlin Max', 'Rip Current', 'Lady Lagoon', 'Turbo Tuna', 'Splash Gordon',
];

export function rewardFor(difficulty, place, laps) {
  const d = DIFFICULTIES[difficulty];
  if (!d) return 0;
  const base = d.rewards[Math.min(place - 1, d.rewards.length - 1)];
  return Math.round((base * (LAP_MULT[laps] || 1)) / 5) * 5;
}

export function validUsername(n) {
  return typeof n === 'string' && /^[A-Za-z0-9_]{3,16}$/.test(n);
}

/** Boat used for races: free-roam-only boats (the yacht) sit races out, so the fastest other owned boat races instead. */
export function raceBoatOf(boat, owned = []) {
  const def = BOAT_BY_ID[boat];
  if (def && !def.freeOnly) return boat;
  let best = 'skipper';
  for (const b of BOATS) if (!b.freeOnly && owned.includes(b.id) && b.top > BOAT_BY_ID[best].top) best = b.id;
  return best;
}

/* ---- yacht name: shown on both sides of the hull and on the transom */
export const YACHT_NAME_MAX = 12;
export const YACHT_STYLES = [
  { id: 'classic', name: 'CLASSIC' },
  { id: 'script', name: 'SCRIPT' },
  { id: 'modern', name: 'MODERN' },
  { id: 'elegant', name: 'ELEGANT' },
  { id: 'bold', name: 'BOLD' },
  { id: 'future', name: 'FUTURE' },
];
export const YACHT_COLORS = [
  { id: 'chrome', name: 'CHROME', hex: '#c9ced6' },
  { id: 'gold', name: 'GOLD', hex: '#d4a94e' },
  { id: 'black', name: 'BLACK', hex: '#16191f' },
  { id: 'navy', name: 'NAVY', hex: '#1c2f5c' },
];
export function cleanYachtName(s) {
  if (typeof s !== 'string') return '';
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '') // é -> e, č -> c
    .replace(/[^A-Za-z0-9 .'&-]/g, '').replace(/\s+/g, ' ').trim().slice(0, YACHT_NAME_MAX).trim();
}
/** A valid {name, style, color} for a yacht (fills in defaults, falls back to the owner's name). */
export function cleanYacht(y, owner = '') {
  const o = y && typeof y === 'object' ? y : {};
  const name = cleanYachtName(o.name) || cleanYachtName(owner) || 'SUNWAKE';
  const style = YACHT_STYLES.some((s) => s.id === o.style) ? o.style : 'classic';
  const color = YACHT_COLORS.some((c) => c.id === o.color) ? o.color : 'chrome';
  return { name, style, color };
}

/* ---- jumps: cash for the time in the air and how high the hull got above the water (or land) under it */
export const STUNT_MAX = 600;
/** Cash for one jump. Hops under 0.9 s pay nothing; a wipeout (the boat lands flipped over) pays half. */
export function stuntCash(air, height = 0, flips = 0, wipe = false) {
  air = Number(air) || 0;
  height = Number(height) || 0;
  flips = Math.max(0, Math.floor(Number(flips) || 0));
  if (air < 0.9 && flips === 0) return 0;
  const raw = Math.max(0, air - 0.6) * 30 + Math.max(0, height - 1.5) * 7 + flips * 75;
  const cash = Math.min(STUNT_MAX, Math.round(raw / 5) * 5);
  return wipe ? Math.round(cash / 10) * 5 : cash; // half, still a round number
}

/* ---- nitro upgrades, bought in the garage: every boat with nitro has its own three levels (0 to NITRO_MAX) */
export const NITRO_MAX = 5;
export const NITRO_UPS = [
  { id: 'power', name: 'POWER', info: 'How hard the boost pushes' },
  { id: 'time', name: 'DURATION', info: 'How long a full tank of nitro lasts' },
  { id: 'charge', name: 'RECHARGE', info: 'How fast an empty tank fills up again' },
];
const NITRO_PRICES = [250, 450, 700, 1000, 1400]; // levels 1 to 5, before the boat's class is counted
/** Price of a level (1 to 5): faster, pricier boats cost more to tune. 0 = no such level. */
export function nitroUpCost(def, level) {
  const base = NITRO_PRICES[level - 1];
  if (!base || !def || !(def.nitro > 0)) return 0;
  return Math.round((base * (1 + def.price / 15000)) / 50) * 50;
}
/** A boat's [power, duration, recharge] levels, read from a profile's upgrades (missing or bad values count as 0). */
export function nitroLevels(ups, boat) {
  const a = ups && typeof ups === 'object' ? ups[boat] : null;
  return [0, 1, 2].map((i) => (Array.isArray(a) && Number.isInteger(a[i]) ? Math.max(0, Math.min(NITRO_MAX, a[i])) : 0));
}
/**
 * What the levels do. power: boost push multiplier (+10% a level). drain: % of the tank used per second
 * (a full tank lasts 3.3 s, up to 6 s). regen / airRegen: % refilled per second on the water / in the air
 * (empty to full in 20 s, down to 10 s).
 */
export function nitroStats(lv) {
  const [p, t, c] = Array.isArray(lv) ? lv : [0, 0, 0];
  return { power: 1 + 0.1 * p, drain: 30 / (1 + 0.16 * t), regen: 5 * (1 + 0.2 * c), airRegen: 18 * (1 + 0.2 * c) };
}
