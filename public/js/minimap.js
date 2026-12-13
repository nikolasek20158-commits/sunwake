// Round minimap in the corner: whole circuit in races, a moving window in free roam.

export class Minimap {
  constructor(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.size = 200;
    this.track = null;
    this.islands = [];
    this.ramps = [];
    this.fit = null;
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const s = this.cv.clientWidth || 200;
    this.size = s;
    this.cv.width = Math.round(s * dpr);
    this.cv.height = Math.round(s * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  setWorld(world) {
    this.islands = world.islands.map((i) => ({ x: i.x, z: i.z, r: i.r, rocky: i.rocky }));
    this.ramps = world.ramps.map((r) => ({ x: r.x, z: r.z, yaw: r.yaw }));
    this.track = world.track;
    this.fit = null;
    if (this.track) {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < this.track.n; i++) {
        x0 = Math.min(x0, this.track.x[i]); x1 = Math.max(x1, this.track.x[i]);
        z0 = Math.min(z0, this.track.z[i]); z1 = Math.max(z1, this.track.z[i]);
      }
      const span = Math.max(x1 - x0, z1 - z0) + 80;
      this.fit = { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, scale: (this.size * 0.86) / span };
    }
  }

  /** boats: [{x, z, fx, fz, color, me}], gate: {x, z} or null, coins: world.coins or null */
  draw(player, boats, gate, coins) {
    const c = this.ctx, S = this.size, H = S / 2;
    if (this.cv.clientWidth && Math.abs(this.cv.clientWidth - S) > 1) this.resize();
    c.clearRect(0, 0, S, S);
    c.save();
    c.beginPath();
    c.arc(H, H, H - 1, 0, Math.PI * 2);
    c.clip();
    let cx, cz, sc;
    if (this.fit) { cx = this.fit.cx; cz = this.fit.cz; sc = this.fit.scale; }
    else { cx = player.x; cz = player.z; sc = S / 520; }
    const X = (x) => H + (x - cx) * sc, Z = (z) => H + (z - cz) * sc;

    // islands
    for (const i of this.islands) {
      const x = X(i.x), z = Z(i.z), r = Math.max(2, i.r * sc);
      if (x + r < 0 || x - r > S || z + r < 0 || z - r > S) continue;
      c.fillStyle = i.rocky ? 'rgba(170,165,185,.75)' : 'rgba(243,220,165,.8)';
      c.beginPath(); c.arc(x, z, r, 0, Math.PI * 2); c.fill();
      if (!i.rocky && r > 4) {
        c.fillStyle = 'rgba(93,182,90,.85)';
        c.beginPath(); c.arc(x, z, r * 0.6, 0, Math.PI * 2); c.fill();
      }
    }
    // track
    if (this.track) {
      const T = this.track;
      c.strokeStyle = 'rgba(56,225,255,.28)';
      c.lineWidth = Math.max(3, T.width * sc);
      c.lineJoin = 'round';
      c.beginPath();
      for (let i = 0; i <= T.n; i += 2) {
        const k = i % T.n;
        if (i === 0) c.moveTo(X(T.x[k]), Z(T.z[k])); else c.lineTo(X(T.x[k]), Z(T.z[k]));
      }
      c.closePath();
      c.stroke();
      c.strokeStyle = 'rgba(255,255,255,.55)';
      c.lineWidth = 1.2;
      c.stroke();
    }
    // ramps
    c.fillStyle = '#ff9f1c';
    for (const r of this.ramps) {
      const x = X(r.x), z = Z(r.z);
      if (x < -4 || x > S + 4 || z < -4 || z > S + 4) continue;
      c.fillRect(x - 2, z - 2, 4, 4);
    }
    // coins
    if (coins && !this.fit) {
      c.fillStyle = '#ffc93c';
      for (const k of coins.list) {
        if (k.taken) continue;
        const x = X(k.x), z = Z(k.z);
        if (x < 0 || x > S || z < 0 || z > S) continue;
        c.fillRect(x - 1, z - 1, 2.2, 2.2);
      }
    }
    // next gate
    if (gate) {
      const x = X(gate.x), z = Z(gate.z);
      c.strokeStyle = '#7ff3ff';
      c.lineWidth = 2;
      c.beginPath(); c.arc(x, z, 5, 0, Math.PI * 2); c.stroke();
    }
    // boats (player last, on top)
    const tri = (b, size) => {
      const x = X(b.x), z = Z(b.z);
      const fl = Math.hypot(b.fx, b.fz) || 1;
      const fx = b.fx / fl, fz = b.fz / fl;
      c.beginPath();
      c.moveTo(x + fx * size, z + fz * size);
      c.lineTo(x - fx * size * 0.7 - fz * size * 0.65, z - fz * size * 0.7 + fx * size * 0.65);
      c.lineTo(x - fx * size * 0.7 + fz * size * 0.65, z - fz * size * 0.7 - fx * size * 0.65);
      c.closePath();
      c.fill();
      c.stroke();
    };
    c.lineWidth = 1;
    c.strokeStyle = 'rgba(6,18,48,.9)';
    for (const b of boats) {
      if (b.me) continue;
      c.fillStyle = b.color || '#ffffff';
      const x = X(b.x), z = Z(b.z), dx = x - H, dz = z - H, d = Math.hypot(dx, dz), lim = H - 9;
      if (b.pin && d > lim) {
        // far away: show a marker on the rim pointing towards them
        const ex = H + (dx / d) * lim, ez = H + (dz / d) * lim;
        c.beginPath(); c.arc(ex, ez, 5.5, 0, Math.PI * 2); c.fill(); c.stroke();
        continue;
      }
      tri(b, b.pin ? 6 : 5);
    }
    c.fillStyle = '#ffc93c';
    c.lineWidth = 1.5;
    tri(player, 7);
    c.restore();
    // north marker
    c.fillStyle = 'rgba(255,255,255,.7)';
    c.font = '700 10px "Space Mono", monospace';
    c.textAlign = 'center';
    c.fillText('N', H, 13);
  }
}
