// Oriented bounding boxes: a box that follows the object's own axes when it is rotated.
// Two cases are detected:
//  1. rotated by its transform (the object, or a group above it, carries a rotation) — exact: the box in its own axes;
//  2. rotation baked into the vertices (identity transform, but e.g. a cube's points are turned) — found from the
//     dominant flat-face directions (area-weighted face normals) and used only when that box is clearly tighter.
// The box is measured once per object in its local frame and cached; drawing it follows the object's current matrix.
import * as THREE from 'three';

const MAX_TRIS = 4000;     // faces sampled for the normal analysis
const MAX_CANDS = 160;     // largest faces tried as an axis
const PARALLEL = 0.9997;   // |cos| for "same direction" (~1.4°)
const PERP = 0.025;        // |cos| for "perpendicular"
const GAIN = 0.97;         // the turned box must be at least 3 % smaller to be used

const cache = new WeakMap();
const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _m = new THREE.Matrix4(), _inv = new THREE.Matrix4();

const skip = (o) => o.userData.measure || o.userData.measurePart || o.userData.lookPart;

/** Collect vertex positions (all) and sampled triangles of everything under root, in root's local frame. */
function gather(root) {
  root.updateWorldMatrix(true, true);
  _inv.copy(root.matrixWorld).invert();
  const parts = [];
  let triTotal = 0;
  const walk = (o) => {
    if (skip(o)) return;
    const g = o.geometry;
    if ((o.isMesh || o.isPoints || o.isLine) && g?.attributes?.position) {
      parts.push(o);
      if (o.isMesh) triTotal += (g.index ? g.index.count : g.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1);
    }
    for (const c of o.children) walk(c);
  };
  walk(root);
  const pts = [];      // flat xyz
  const tris = [];     // [nx, ny, nz, area] (unit normal, area)
  const stride = Math.max(1, Math.ceil(triTotal / MAX_TRIS));
  let triIdx = 0;
  for (const o of parts) {
    const g = o.geometry, pos = g.attributes.position, idx = g.index;
    const inst = o.isInstancedMesh ? o.count : 1;
    for (let k = 0; k < inst; k++) {
      _m.multiplyMatrices(_inv, o.matrixWorld);
      if (o.isInstancedMesh) { const im = new THREE.Matrix4(); o.getMatrixAt(k, im); _m.multiply(im); }
      // positions: all vertices (an instance of a big mesh: its 8 box corners are enough)
      if (o.isInstancedMesh && pos.count > 8) {
        if (!g.boundingBox) g.computeBoundingBox();
        const bb = g.boundingBox;
        for (let i = 0; i < 8; i++) {
          _v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z).applyMatrix4(_m);
          pts.push(_v.x, _v.y, _v.z);
        }
      } else {
        for (let i = 0; i < pos.count; i++) { _v.fromBufferAttribute(pos, i).applyMatrix4(_m); pts.push(_v.x, _v.y, _v.z); }
      }
      if (!o.isMesh) continue;
      const n = (idx ? idx.count : pos.count) / 3;
      for (let t = 0; t < n; t++, triIdx++) {
        if (triIdx % stride) continue;
        const i0 = idx ? idx.getX(3 * t) : 3 * t, i1 = idx ? idx.getX(3 * t + 1) : 3 * t + 1, i2 = idx ? idx.getX(3 * t + 2) : 3 * t + 2;
        _a.fromBufferAttribute(pos, i0).applyMatrix4(_m);
        _b.fromBufferAttribute(pos, i1).applyMatrix4(_m).sub(_a);
        _c.fromBufferAttribute(pos, i2).applyMatrix4(_m).sub(_a);
        _b.cross(_c);
        const len = _b.length();
        if (len < 1e-12) continue;
        _b.divideScalar(len);
        tris.push(_b.x, _b.y, _b.z, len / 2);
      }
    }
  }
  return { pts, tris };
}

/** Best axis among the largest faces: the direction shared (either way) by the most face area. */
function bestAxis(tris, order, accept) {
  let best = null, bestScore = 0;
  const n = tris.length / 4;
  const c = new THREE.Vector3();
  for (const ci of order) {
    c.set(tris[4 * ci], tris[4 * ci + 1], tris[4 * ci + 2]);
    if (!accept(c)) continue;
    let score = 0;
    for (let j = 0; j < n; j++) {
      const d = Math.abs(c.x * tris[4 * j] + c.y * tris[4 * j + 1] + c.z * tris[4 * j + 2]);
      if (d > PARALLEL) score += tris[4 * j + 3];
    }
    if (score > bestScore) { bestScore = score; best = c.clone(); }
  }
  return { axis: best, score: bestScore };
}

/** Extents of the points along three axes: { min, max } as vectors in that frame. */
function extents(pts, ax, ay, az) {
  const min = new THREE.Vector3(Infinity, Infinity, Infinity), max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (let i = 0; i < pts.length; i += 3) {
    const x = pts[i], y = pts[i + 1], z = pts[i + 2];
    const u = x * ax.x + y * ax.y + z * ax.z, v = x * ay.x + y * ay.y + z * ay.z, w = x * az.x + y * az.y + z * az.z;
    if (u < min.x) min.x = u; if (u > max.x) max.x = u;
    if (v < min.y) min.y = v; if (v > max.y) max.y = v;
    if (w < min.z) min.z = w; if (w > max.z) max.z = w;
  }
  return { min, max };
}

const volume = ({ min, max }, eps) => (max.x - min.x + eps) * (max.y - min.y + eps) * (max.z - min.z + eps);

/**
 * The box of root in its local frame: { basis: Matrix4 (rotation inside the local frame), min, max, baked }.
 * baked = the rotation was found in the vertices (not from a transform). null when there is no geometry.
 */
function localBox(root) {
  const { pts, tris } = gather(root);
  if (!pts.length) return null;
  const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
  const plain = extents(pts, X, Y, Z);
  const size = plain.max.clone().sub(plain.min);
  const eps = Math.max(size.x, size.y, size.z) * 1e-3 + 1e-9;
  let result = { basis: new THREE.Matrix4(), min: plain.min, max: plain.max, baked: false };
  const n = tris.length / 4;
  if (n >= 2) {
    // try the largest faces as candidate axes
    const order = [...Array(n).keys()].sort((i, j) => tris[4 * j + 3] - tris[4 * i + 3]).slice(0, MAX_CANDS);
    const a1 = bestAxis(tris, order, () => true).axis;
    if (a1) {
      let a2 = bestAxis(tris, order, (c) => Math.abs(c.dot(a1)) < PERP).axis;
      if (a2) a2.addScaledVector(a1, -a2.dot(a1)).normalize();
      else { // one flat direction only: keep the local axis closest to it, turned to fit
        const ref = [X, Y, Z].sort((p, q) => Math.abs(a1.dot(q)) - Math.abs(a1.dot(p)))[1];
        a2 = ref.clone().addScaledVector(a1, -ref.dot(a1)).normalize();
      }
      const a3 = new THREE.Vector3().crossVectors(a1, a2);
      // name the axes after the local axis each is closest to, so width/depth/height keep their meaning
      const axes = [a1, a2, a3];
      const pick = (ref) => {
        let bi = 0;
        for (let i = 1; i < axes.length; i++) if (Math.abs(axes[i].dot(ref)) > Math.abs(axes[bi].dot(ref))) bi = i;
        const v = axes.splice(bi, 1)[0];
        return v.dot(ref) < 0 ? v.negate() : v;
      };
      const ay = pick(Y), ax = pick(X), az = axes[0];
      if (new THREE.Vector3().crossVectors(ax, ay).dot(az) < 0) az.negate();
      const turned = extents(pts, ax, ay, az);
      if (volume(turned, eps) < GAIN * volume(plain, eps)) {
        result = { basis: new THREE.Matrix4().makeBasis(ax, ay, az), min: turned.min, max: turned.max, baked: true };
      }
    }
  }
  return result;
}

/** World-space description of the oriented box, or null. */
export function orientedBox(root) {
  if (!root) return null;
  let lb = cache.get(root);
  if (lb === undefined) { lb = localBox(root); cache.set(root, lb); }
  if (!lb) return null;
  root.updateWorldMatrix(true, false);
  const m = new THREE.Matrix4().multiplyMatrices(root.matrixWorld, lb.basis);
  const corners = [];
  for (let i = 0; i < 8; i++) {
    corners.push(new THREE.Vector3(i & 1 ? lb.max.x : lb.min.x, i & 2 ? lb.max.y : lb.min.y, i & 4 ? lb.max.z : lb.min.z).applyMatrix4(m));
  }
  // edge vectors from corner 0 along x, y, z
  const ex = corners[1].clone().sub(corners[0]), ey = corners[2].clone().sub(corners[0]), ez = corners[4].clone().sub(corners[0]);
  const r6 = (x) => Math.round(x * 1e6) / 1e6; // 0.9999999 → 1 (so it reads 1.00 m, not 100.0 cm)
  const size = new THREE.Vector3(r6(ex.length()), r6(ey.length()), r6(ez.length()));
  // is it turned in the world? (any edge not along a world axis)
  const off = (v) => { const l = v.length(); return l > 1e-9 && Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) / l < 0.9995; };
  const rotated = off(ex) || off(ey) || off(ez);
  const center = corners[0].clone().add(corners[7]).multiplyScalar(0.5);
  return { corners, size, center, rotated, baked: lb.baked };
}

/** Forget cached boxes (after geometry changes). */
export function clearOrientedBox(root) { cache.delete(root); }

const EDGES = [0, 1, 1, 3, 3, 2, 2, 0, 4, 5, 5, 7, 7, 6, 6, 4, 0, 4, 1, 5, 2, 6, 3, 7];

/** Box outline that can be turned: shows an object's oriented box (or a plain Box3). */
export class OrientedBoxHelper extends THREE.LineSegments {
  constructor(color, { dashed = false } = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24 * 3), 3));
    super(g, dashed ? new THREE.LineDashedMaterial({ color, toneMapped: false, dashSize: 0.2, gapSize: 0.12 }) : new THREE.LineBasicMaterial({ color, toneMapped: false }));
    this.dashed = dashed;
    this.frustumCulled = false;
    this.matrixAutoUpdate = false;
  }

  setCorners(c) {
    const a = this.geometry.attributes.position;
    EDGES.forEach((k, i) => a.setXYZ(i, c[k].x, c[k].y, c[k].z));
    a.needsUpdate = true;
    this.geometry.computeBoundingSphere();
    if (this.dashed) { // dashes scale with the box, about 40 along its longest edge
      this.computeLineDistances();
      let len = 0;
      for (const [i, j] of [[0, 1], [0, 2], [0, 4]]) len = Math.max(len, c[i].distanceTo(c[j]));
      this.material.dashSize = len / 40; this.material.gapSize = len / 60;
    }
  }

  /** Axis-aligned box. Returns false when it is empty. */
  setBox(b) {
    if (b.isEmpty()) return false;
    const c = [];
    for (let i = 0; i < 8; i++) c.push(new THREE.Vector3(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z));
    this.setCorners(c);
    return true;
  }

  /** The object's box in its own axes when it is turned, otherwise the world box. Returns false when empty. */
  setObject(o) {
    const ob = orientedBox(o);
    if (ob?.rotated) { this.setCorners(ob.corners); return true; }
    return this.setBox(new THREE.Box3().setFromObject(o));
  }
}
