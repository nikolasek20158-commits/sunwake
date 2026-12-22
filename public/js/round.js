// Round shapes for the boats. HYPER REALISTIC asks for smoother ones (more sides);
// with every other GRAPHICS setting these give exactly the plain Three.js shapes.
import * as THREE from 'three';
import { look } from './look.js';

const TAU = Math.PI * 2;
// number of sides: twice as many, with a sensible minimum for the size of the thing
const seg = (n, r = 0.1, arc = TAU) => (look.hyper ? Math.min(72, Math.max(Math.round(n * 1.6), Math.round((r > 0.3 ? 44 : r > 0.08 ? 32 : r > 0.025 ? 20 : r > 0.01 ? 12 : 8) * Math.max(0.25, arc / TAU)))) : n);

export const G = {
  CylinderGeometry: function (rt = 1, rb = 1, h = 1, n = 32, hs = 1, open = false, a = 0, arc = TAU) {
    return new THREE.CylinderGeometry(rt, rb, h, seg(n, Math.max(rt, rb), arc), hs, open, a, arc);
  },
  ConeGeometry: function (r = 1, h = 1, n = 32, hs = 1, open = false, a = 0, arc = TAU) {
    return new THREE.ConeGeometry(r, h, seg(n, r, arc), hs, open, a, arc);
  },
  SphereGeometry: function (r = 1, w = 32, h = 16, a = 0, arc = TAU, b = 0, down = Math.PI) {
    return new THREE.SphereGeometry(r, seg(w, r, arc), look.hyper ? Math.max(h, Math.round((seg(w, r) / 2) * Math.max(0.3, down / Math.PI))) : h, a, arc, b, down);
  },
  CapsuleGeometry: function (r = 1, len = 1, cap = 4, n = 8) {
    return new THREE.CapsuleGeometry(r, len, look.hyper ? Math.max(cap, r > 0.03 ? 8 : 4) : cap, seg(n, r));
  },
  TorusGeometry: function (r = 1, t = 0.4, n = 12, m = 48, arc = TAU) {
    return new THREE.TorusGeometry(r, t, look.hyper ? Math.max(Math.round(n * 1.5), t > 0.03 ? 16 : t > 0.01 ? 12 : 8) : n, seg(m, r * 1.6, arc), arc);
  },
  CircleGeometry: function (r = 1, n = 32, a = 0, arc = TAU) { return new THREE.CircleGeometry(r, seg(n, r, arc), a, arc); },
  RingGeometry: function (r0 = 0.5, r1 = 1, n = 32, m = 1, a = 0, arc = TAU) { return new THREE.RingGeometry(r0, r1, seg(n, r1, arc), m, a, arc); },
  LatheGeometry: function (pts, n = 12, a = 0, arc = TAU) {
    let r = 0.02;
    for (const p of pts) r = Math.max(r, p.x);
    return new THREE.LatheGeometry(pts, seg(n, r, arc), a, arc);
  },
  TubeGeometry: function (curve, len = 64, r = 1, n = 8, closed = false) {
    return look.hyper
      ? new THREE.TubeGeometry(curve, Math.min(900, Math.round(len * 1.7)), r, Math.max(n, r > 0.03 ? 14 : r > 0.012 ? 10 : 7), closed)
      : new THREE.TubeGeometry(curve, len, r, n, closed);
  },
};
