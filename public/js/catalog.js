// Shared game data. Used by the browser AND by server.js, so keep it plain JS (no DOM, no three.js).

export const GAME_NAME = 'SUNWAKE';
export const START_MONEY = 500;
export const COIN_VALUE = 15;
export const MAX_ROOM = 6;          // players in one multiplayer room
export const MIN_LAP_SECONDS = 20;  // sanity check for reported lap times

// top = top speed (m/s), accel = engine push (m/s²), turn/grip = handling, nitro = boost power.
export const BOATS = [
  {
    id: 'skipper', name: 'SKIPPER', tag: 'Trusty starter runabout', price: 0, model: 'runabout',
    top: 24, accel: 7.5, turn: 1.0, grip: 1.0, nitro: 0.85, mass: 850, length: 5.0, width: 2.1, height: 1.0,
    colors: { main: '#f4f1ea', accent: '#1f6fd1', trim: '#12233f' },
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
];
export const BOAT_BY_ID = Object.fromEntries(BOATS.map((b) => [b.id, b]));

export const PAINTS = [
  '#e8322d', '#ff6b5a', '#ff9f1c', '#ffc93c', '#22c55e', '#14d8c4',
  '#1f6fd1', '#7b5cff', '#ff7ab6', '#f4f1ea', '#20252f',
];

export const DIFFICULTIES = {
  rookie: { id: 'rookie', name: 'ROOKIE', rewards: [400, 250, 150, 60], boats: ['skipper', 'skipper', 'skipper', 'skipper', 'skipper'], skill: [0.86, 0.95] },
  pro: { id: 'pro', name: 'PRO', rewards: [1000, 600, 350, 120], boats: ['coral', 'reef', 'coral', 'reef', 'coral'], skill: [0.88, 0.96] },
  legend: { id: 'legend', name: 'LEGEND', rewards: [2500, 1500, 800, 250], boats: ['marlin', 'typhoon', 'marlin', 'typhoon', 'aurora'], skill: [0.9, 0.98] },
};
export const LAP_OPTIONS = [1, 3, 5];
export const LAP_MULT = { 1: 0.45, 3: 1, 5: 1.6 };
export const MP_REWARDS = [800, 500, 350, 250, 200, 150, 120, 100];
export const MP_DNF_REWARD = 60;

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

/** Boat used for races: free-roam-only boats (the yacht) sit races out, so the best other owned boat races instead. */
export function raceBoatOf(boat, owned = []) {
  const def = BOAT_BY_ID[boat];
  if (def && !def.freeOnly) return boat;
  let best = 'skipper';
  for (const b of BOATS) if (!b.freeOnly && owned.includes(b.id) && b.price >= BOAT_BY_ID[best].price) best = b.id;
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

export function stuntCash(air, flips) {
  return Math.min(250, Math.round(Math.max(0, air - 0.8) * 20) + flips * 60);
}
