// HYPER REALISTIC sun shadows: two pictures of the scene as the sun sees it. A sharp one around the camera,
// drawn every frame, and a wide one for the islands, drawn again only when the camera has moved a long way.
import * as THREE from 'three';
import { H } from './glsl.js';

export const LAYER = { AFTER: 1, SHADOW: 2, FAR: 3, MIRROR: 4, SHADOW_X: 5, FAR_X: 6 };

const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
const _c = new THREE.Vector3(), _f = new THREE.Vector3();

function depthTarget(w, h) {
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
  rt.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
  rt.depthTexture.format = THREE.DepthFormat;
  rt.depthTexture.minFilter = rt.depthTexture.magFilter = THREE.NearestFilter;
  return rt;
}

export class SunShadow {
  constructor(renderer, sunDir, q) {
    this.r = renderer;
    this.sun = sunDir.clone();
    this.near = { rt: depthTarget(q.shadowW, q.shadowH), R: q.shadowR, top: 34, back: 330, fwd: q.shadowR * 0.62 };
    this.far = { rt: depthTarget(q.farW, q.farH), R: 620, top: 60, back: 900, fwd: 260 };
    for (const m of [this.near, this.far]) { m.cam = new THREE.OrthographicCamera(); m.cam.matrixAutoUpdate = false; }
    this.near.cam.layers.set(LAYER.SHADOW);
    this.far.cam.layers.set(LAYER.FAR);
    this.mat = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1.6, polygonOffsetUnits: 3 });
    this.one = { rt: depthTarget(q.name === 'phone' ? 1024 : 2048, q.name === 'phone' ? 512 : 1024), cam: new THREE.OrthographicCamera() };
    this.one.cam.matrixAutoUpdate = false;
    this.one.cam.layers.set(LAYER.SHADOW);
    this.solo = new THREE.Scene();
    this.solo.matrixWorldAutoUpdate = false;
    this.solo.overrideMaterial = this.mat;
    H.uShB.value = this.one.rt.depthTexture;
    H.uSh0.value = this.near.rt.depthTexture;
    H.uSh1.value = this.far.rt.depthTexture;
    this.lastFar = new THREE.Vector3(1e9, 0, 0);
    // the sun's own axes: x sideways, y up, z towards the sun
    this.z = this.sun.clone().normalize();
    this.x = new THREE.Vector3(0, 1, 0).cross(this.z).normalize();
    this.y = this.z.clone().cross(this.x);
  }

  fit(m, camera, matrix, size) {
    camera.getWorldDirection(_f);
    _f.y = 0;
    _f.normalize();
    _c.copy(camera.position).addScaledVector(_f, m.fwd);
    _c.y = 0;
    const { x, y, z } = this, s = z.y, W = m.R, lo = m.R * s + 4, hi = m.R * s + m.top;
    const h = (lo + hi) / 2, mid = (hi - lo) / 2;
    const tx = (2 * W) / m.rt.width, ty = (2 * h) / m.rt.height;
    const cx = Math.round(_c.dot(x) / tx) * tx, cy = Math.round((_c.dot(y) + mid) / ty) * ty, cz = _c.dot(z);
    const cam = m.cam, depth = m.back + m.R * 1.1;
    cam.left = -W; cam.right = W; cam.top = h; cam.bottom = -h; cam.near = 0; cam.far = depth;
    cam.updateProjectionMatrix();
    cam.position.set(0, 0, 0).addScaledVector(x, cx).addScaledVector(y, cy).addScaledVector(z, cz + m.back);
    cam.matrix.makeBasis(x, y, z).setPosition(cam.position);
    cam.matrixWorld.copy(cam.matrix);
    cam.matrixWorldInverse.copy(cam.matrix).invert();
    matrix.multiplyMatrices(BIAS, cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    size.set(2 * W, 2 * h, depth, 1);
  }

  draw(m, scene, layer, layerX) {
    const r = this.r;
    r.setRenderTarget(m.rt);
    r.clear(true, true, false);
    m.cam.layers.set(layer);
    scene.overrideMaterial = this.mat;
    r.render(scene, m.cam);
    scene.overrideMaterial = null;
    m.cam.layers.set(layerX); // leaves and other cut-out shapes bring their own shadow material
    r.render(scene, m.cam);
  }

  /** A very sharp map with one boat in it, so its rails, seats and wings cast fine shadows on itself. */
  boat(model) {
    const box = model && model.userData.box;
    if (!box) return;
    const { x, y, z } = this, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (let i = 0; i < 8; i++) {
      _c.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).applyMatrix4(model.matrixWorld);
      [x, y, z].forEach((a, k) => { const d = _c.dot(a); lo[k] = Math.min(lo[k], d); hi[k] = Math.max(hi[k], d); });
    }
    const cam = this.one.cam, pad = 0.12, w = hi[0] - lo[0] + pad * 2, h = hi[1] - lo[1] + pad * 2, dz = hi[2] - lo[2] + pad * 2;
    cam.left = -w / 2; cam.right = w / 2; cam.top = h / 2; cam.bottom = -h / 2; cam.near = 0; cam.far = dz;
    cam.updateProjectionMatrix();
    cam.position.set(0, 0, 0).addScaledVector(x, (lo[0] + hi[0]) / 2).addScaledVector(y, (lo[1] + hi[1]) / 2).addScaledVector(z, hi[2] + pad);
    cam.matrixWorld.makeBasis(x, y, z).setPosition(cam.position);
    cam.matrix.copy(cam.matrixWorld);
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    H.uShBM.value.multiplyMatrices(BIAS, cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    H.uShBS.value.set(w, h, dz, 1);
    this.r.setRenderTarget(this.one.rt);
    this.r.clear(true, true, false);
    this.solo.children = [model];
    this.r.render(this.solo, cam);
    this.solo.children = [];
  }

  /** Draw the shadow maps for this frame. */
  update(scene, camera, force = false) {
    this.fit(this.near, camera, H.uShM0.value, H.uShS.value);
    this.draw(this.near, scene, LAYER.SHADOW, LAYER.SHADOW_X);
    if (force || this.dirty || this.lastFar.distanceToSquared(camera.position) > 90 * 90) {
      this.dirty = false;
      this.lastFar.copy(camera.position);
      this.fit(this.far, camera, H.uShM1.value, H.uShT.value);
      this.draw(this.far, scene, LAYER.FAR, LAYER.FAR_X);
    }
  }

  dispose() {
    for (const m of [this.near, this.far, this.one]) { m.rt.depthTexture.dispose(); m.rt.dispose(); }
    this.mat.dispose();
  }
}
