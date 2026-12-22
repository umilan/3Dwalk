// Material → Texture projection: new texture coordinates for a mesh, from its own shape (its local space):
// planar (straight through its thinnest side), box (each face from the side it faces), spherical, cylindrical
// (around its up axis), or unwrap — the file's own coordinates (a mesh without any: its box sides laid out side by
// side, 3 × 2). The file's coordinates are kept, so going back to Unwrap restores them.
import * as THREE from 'three';

export const PROJECTIONS = [
  ['planar', 'Planar', 'projPlanar', 'Straight through the object from its thinnest side, like a slide projector'],
  ['box', 'Box', 'primCube', 'From six sides: each face takes the side it faces most'],
  ['sphere', 'Spherical', 'primSphere', 'Wrapped around a ball at the object\'s middle'],
  ['cyl', 'Cylindrical', 'primCylinder', 'Wrapped around the object\'s up axis'],
  ['uv', 'Unwrap', 'unwrap', 'The mesh\'s own texture layout (UV map); without one, its sides laid out side by side'],
];

const E = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

/**
 * The projector of a projection: a frame (Matrix4, projector space → the box's space) for a box (min, size) — where
 * the shape the texture comes from sits, how it is turned and how big one tile is:
 * planar: the unit square x, y ∈ [0, 1] at z = 0, looking along its z (through the thinnest side);
 * box: the unit cube [0, 1]³; spherical: a ball of radius 1 at the origin; cylindrical: radius 1 around its y,
 * one tile from y = 0 to 1. Always right-handed, so the gizmo can move, turn and scale it.
 */
export function defaultFrame(kind, box) {
  const min = box.min, size = box.getSize(new THREE.Vector3()), ctr = box.getCenter(new THREE.Vector3());
  const S = [size.x, size.y, size.z], maxD = Math.max(1e-9, ...S), m = new THREE.Matrix4();
  if (kind === 'planar') {
    const thin = S.indexOf(Math.min(...S));
    const X = thin === 0 ? E[1] : E[0], Y = thin === 0 ? E[2] : thin === 1 ? E[2].clone().negate() : E[1];
    const Z = new THREE.Vector3().crossVectors(X, Y);
    const o = min.clone(); if (thin === 1) o.z += maxD; // seen from above: depth runs down the image
    m.makeBasis(X.clone().multiplyScalar(maxD), Y.clone().multiplyScalar(maxD), Z.multiplyScalar(maxD)).setPosition(o);
  } else if (kind === 'sphere') m.makeScale(maxD / 2, maxD / 2, maxD / 2).setPosition(ctr);
  else if (kind === 'cyl') {
    const D = Math.max(1e-9, size.x, size.z);
    m.makeScale(D / 2, Math.PI * D, D / 2).setPosition(ctr.x, min.y, ctr.z);
  } else m.makeScale(maxD, maxD, maxD).setPosition(min); // box (and the unwrap atlas)
  return m;
}

/**
 * Give geom the projection (null / 'uv': its own coordinates back). frame (optional): the projector in the
 * geometry's own space (Matrix4, see defaultFrame); without one, the default fitted to the geometry's box.
 * Cheap when nothing changed.
 */
export function applyProjection(geom, proj, frame = null) {
  if (!geom?.attributes?.position) return;
  const P = geom.attributes.position, ud = geom.userData;
  const want = proj && proj !== 'uv' ? proj : null;
  const ver = `${want}:${P.version}:${P.count}:${frame && want ? frame.elements.map((v) => v.toFixed(5)).join(',') : ''}`;
  if (want == null && !ud.uvOrig && geom.attributes.uv) return; // the file's, untouched
  if (ud.uvProj === ver) return;
  if (ud.uvOrig === undefined) ud.uvOrig = geom.attributes.uv ? geom.attributes.uv.clone() : null; // kept once
  if (want == null && ud.uvOrig && ud.uvOrig.count === P.count) { // back to the file's
    geom.setAttribute('uv', ud.uvOrig.clone());
    ud.uvProj = ver;
    return;
  }
  const kind = want || 'atlas'; // Unwrap without own coordinates: the box sides, side by side
  if (!geom.boundingBox) geom.computeBoundingBox();
  const F = frame && want ? frame : defaultFrame(kind, geom.boundingBox);
  const Fi = F.clone().invert(), L = new THREE.Matrix3().setFromMatrix4(Fi);
  const N = geom.attributes.normal, n = P.count, ctr = geom.boundingBox.getCenter(new THREE.Vector3());
  const uv = new Float32Array(n * 2), p = new THREE.Vector3(), nv = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(P, i);
    if (kind === 'box' || kind === 'atlas') { if (N) nv.fromBufferAttribute(N, i); else nv.copy(p).sub(ctr); nv.applyMatrix3(L); }
    p.applyMatrix4(Fi); // in the projector's space
    let u = 0, v = 0;
    if (kind === 'planar') { u = p.x; v = p.y; }
    else if (kind === 'box' || kind === 'atlas') {
      const an = [Math.abs(nv.x), Math.abs(nv.y), Math.abs(nv.z)];
      const d = an[0] >= an[1] && an[0] >= an[2] ? 0 : an[1] >= an[2] ? 1 : 2, sgn = [nv.x, nv.y, nv.z][d] >= 0 ? 1 : -1;
      if (d === 0) { u = sgn > 0 ? 1 - p.z : p.z; v = p.y; } // the sides read left to right from outside
      else if (d === 1) { u = p.x; v = sgn < 0 ? 1 - p.z : p.z; }
      else { u = sgn < 0 ? 1 - p.x : p.x; v = p.y; }
      if (kind === 'atlas') { const cell = d * 2 + (sgn > 0 ? 0 : 1); u = ((cell % 3) + u * 0.96 + 0.02) / 3; v = (Math.floor(cell / 3) + v * 0.96 + 0.02) / 2; }
    } else if (kind === 'sphere') {
      const len = p.length() || 1;
      u = 0.5 + Math.atan2(p.x, p.z) / (2 * Math.PI);
      v = 0.5 + Math.asin(THREE.MathUtils.clamp(p.y / len, -1, 1)) / Math.PI;
    } else if (kind === 'cyl') {
      u = 0.5 + Math.atan2(p.x, p.z) / (2 * Math.PI);
      v = p.y;
    }
    uv[2 * i] = u; uv[2 * i + 1] = v;
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  ud.uvProj = ver;
}
