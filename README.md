# SUNWAKE · boat racing website

A 3D boat racing game that runs in the browser. Make an account with your username, race bots for cash,
buy faster boats, ride the islands in free roam, and add friends by username to ride or race together.

## Start it

You need Node.js 18 or newer. No `npm install` is needed: the game has no dependencies.

```bash
node server.js
```

Then open **http://localhost:3210** in your browser.

- Want another port? `PORT=4000 node server.js`
- Accounts, cash, boats, friends and best laps are saved in `data/db.json`.

## Play with friends

Everyone must open the game from **the same server**:

- **Same Wi-Fi:** the server prints a "Friends on your Wi-Fi" address like `http://192.168.1.23:3210`. Friends open that.
- **Over the internet:** run the server on a computer everyone can reach (any Node.js host works: it is one
  `node server.js` process and needs WebSockets), or expose your computer with a tunnel such as
  `cloudflared tunnel --url http://localhost:3210` and share the address it prints.

Then: **MULTIPLAYER → type your friend's username → SEND REQUEST.** Once they accept you can press
**RIDE** (free roam together), **RACE** (race lobby, add 0–5 bots) or **JOIN** (hop into the room they are in).

If the page can't reach the server, there is an **offline mode**: solo races, garage and free roam still work and
your progress is kept in that browser.

## Controls

| Key | Action |
| --- | --- |
| W / ↑ | Throttle |
| S / ↓ | Brake and reverse |
| A D / ← → | Steer (in the air: roll for flips) |
| Shift or Space | Nitro (refills over time and while airborne) |
| R | Reset boat |
| C | Change camera |
| Hold right mouse button + move | Look around the boat (the view glides back when you let go) |
| T or Enter | Chat (when friends are in your room) |
| Esc | Pause |

Gamepads work too (left stick, RT/LT, A for nitro), and phones/tablets get touch buttons.

**GRAPHICS** (main menu and pause menu): **AUTO** (default) watches the frame rate while you play and
adjusts the sharpness by itself to stay smooth, and remembers what your computer can handle.
**HIGH** always draws at full sharpness, and **LOW** draws fewer pixels for slow computers.

## What's in it

- **Accounts:** username + password (passwords are hashed with scrypt on the server).
- **Solo races** on Coral Circuit against 5 bots: Rookie, Pro and Legend difficulty, 1, 3 or 5 laps.
  Bots follow a racing line, brake for corners, use nitro on straights and recover when they crash.
- **Cash:** win races (1st place pays the most), grab coins and land jumps and flips in free roam.
- **Garage:** 6 boats from the Skipper runabout to the Aurora X hover racer, plus paint colors.
- **Free roam** on Sunset Islands: 30 islands, ramps, coins, a lighthouse and docks.
- **Multiplayer:** friend requests by username, invites, ride together, online races with bots, chat,
  and a best-lap leaderboard.
- **Physics:** each boat is a rigid body floating on shared waves (12 buoyancy points), with planing lift,
  keel grip, jet thrust that only works when the jet is in the water, banking, air control and collisions.

## Files

- `server.js` - web server, accounts, friends, rooms, races (plain Node.js, built-in WebSocket)
- `public/index.html`, `public/css/style.css` - the page and menus
- `public/js/` - the game: `game.js` (game loop), `physics.js`, `water.js`, `world.js`, `maps.js`, `models.js`,
  `bots.js`, `race.js`, `net.js`, `camera.js` (cameras and mouse look), `perf.js` (AUTO graphics), `main.js` (menus) and friends

## Keep accounts when hosting for free (Render)

Render's free plan wipes the server's files whenever it sleeps or restarts, which deletes every account.
Fix it with a free online save from Upstash:

1. Make a free account at upstash.com, then **Create Database** (Redis, free plan, the region closest to your Render server).
2. On the database page, under **REST API**, copy `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
3. In Render: your service → **Environment** → add both as environment variables → **Save, rebuild and deploy**.

The server log then says `Accounts are saved online (Upstash)`. Admin accounts are set with `ADMIN_NAMES` (default `NetriXxdev`).
