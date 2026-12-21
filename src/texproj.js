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

const AX = [[1, 2], [0, 2], [0, 1]]; // the two axes left when looking along x / y / z

/** Give geom the projection (null / 'uv': its own coordinates back). Cheap when nothing changed. */
export function applyProjection(geom, proj) {
  if (!geom?.attributes?.position) return;
  const P = geom.attributes.position, ud = geom.userData;
  const want = proj && proj !== 'uv' ? proj : null;
  const ver = `${want}:${P.version}:${P.count}`;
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
  const bb = geom.boundingBox, min = bb.min, size = bb.getSize(new THREE.Vector3()), ctr = bb.getCenter(new THREE.Vector3());
  const S = [size.x, size.y, size.z], M = [min.x, min.y, min.z], maxD = Math.max(1e-9, ...S);
  const N = geom.attributes.normal, n = P.count;
  const uv = new Float32Array(n * 2), p = new THREE.Vector3(), nv = new THREE.Vector3();
  const thin = S.indexOf(Math.min(...S));
  for (let i = 0; i < n; i++) {
    p.fromBufferAttribute(P, i);
    const c = [p.x, p.y, p.z];
    let u = 0, v = 0;
    if (kind === 'planar') {
      const [a, b] = AX[thin];
      u = (c[a] - M[a]) / maxD; v = (c[b] - M[b]) / maxD;
      if (thin === 1) v = 1 - v; // seen from above: depth runs down the image
    } else if (kind === 'box' || kind === 'atlas') {
      if (N) nv.fromBufferAttribute(N, i); else nv.copy(p).sub(ctr);
      const an = [Math.abs(nv.x), Math.abs(nv.y), Math.abs(nv.z)];
      const d = an[0] >= an[1] && an[0] >= an[2] ? 0 : an[1] >= an[2] ? 1 : 2, sgn = [nv.x, nv.y, nv.z][d] >= 0 ? 1 : -1;
      const [a, b] = AX[d];
      u = (c[a] - M[a]) / maxD; v = (c[b] - M[b]) / maxD;
      if (d === 0) { u = (c[2] - M[2]) / maxD; if (sgn > 0) u = 1 - u; } // the sides read left to right from outside
      else if (d === 2 && sgn < 0) u = 1 - u;
      if (d === 1) { v = (c[2] - M[2]) / maxD; if (sgn < 0) v = 1 - v; } else v = (c[1] - M[1]) / maxD;
      if (kind === 'atlas') { const cell = d * 2 + (sgn > 0 ? 0 : 1); u = ((cell % 3) + u * 0.96 + 0.02) / 3; v = (Math.floor(cell / 3) + v * 0.96 + 0.02) / 2; }
    } else if (kind === 'sphere') {
      p.sub(ctr);
      const len = p.length() || 1;
      u = 0.5 + Math.atan2(p.x, p.z) / (2 * Math.PI);
      v = 0.5 + Math.asin(THREE.MathUtils.clamp(p.y / len, -1, 1)) / Math.PI;
    } else if (kind === 'cyl') {
      u = 0.5 + Math.atan2(p.x - ctr.x, p.z - ctr.z) / (2 * Math.PI);
      v = (p.y - min.y) / Math.max(1e-9, Math.PI * Math.max(size.x, size.z)); // the image keeps its proportions around it
    }
    uv[2 * i] = u; uv[2 * i + 1] = v;
  }
  geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  ud.uvProj = ver;
}
