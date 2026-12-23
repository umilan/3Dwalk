// Mesh edit: dragging the selected points by the gizmo's centre dot snaps the pivot onto another point of the mesh
// when the pointer comes near it, and letting go there welds them — the dragged point and that one become one
// point, and triangles squeezed to nothing by it are removed (one ⌘Z with the move: gizmo.js finishPoints).
import * as THREE from 'three';

const SNAP_PX = 16, SNAP_TOUCH = 26; // how near (px on screen) a point pulls the pivot
const _m = new THREE.Matrix4(), _v = new THREE.Vector3();

/**
 * The unselected point of the edited mesh nearest to the pointer on screen, within the snap distance:
 * { g (its welded id), world (Vector3) } or null.
 */
export function snapTarget(app, e, ps) {
  const { d, v } = ps, cam = app.viewer.camera, r = app.viewer.renderer.domElement.getBoundingClientRect();
  if (d.ng > 400000) return null; // (very large meshes: too slow to look through on every move)
  const lim = e.pointerType === 'touch' || e.pointerType === 'pen' ? SNAP_TOUCH : SNAP_PX;
  _m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).multiply(ps.M);
  const m = _m.elements, px = e.clientX - r.left, py = e.clientY - r.top, gp = d.gp;
  const cand = []; // within reach: [g, screen distance², depth]
  for (let g = 0; g < d.ng; g++) {
    if (v.sel[g] || (d.used && !d.used[g])) continue;
    const x = gp[3 * g], y = gp[3 * g + 1], z = gp[3 * g + 2];
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (w <= 0) continue; // behind the camera
    const sx = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) / 2 * r.width;
    const sy = (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) / 2 * r.height;
    const dd = (sx - px) ** 2 + (sy - py) ** 2;
    if (dd < lim * lim) cand.push([g, dd, w]);
  }
  if (!cand.length) return null;
  // the points in front win (one hidden behind the mesh can lie under the pointer too), then the nearest to the pointer
  const wMin = Math.min(...cand.map((c) => c[2])), slack = (d.edge || 0.01) * ps.M.getMaxScaleOnAxis() * 0.5;
  let best = -1, bd = Infinity;
  for (const [g, dd, w] of cand) if (w <= wMin + slack && dd < bd) { bd = dd; best = g; }
  return { g: best, world: _v.set(gp[3 * best], gp[3 * best + 1], gp[3 * best + 2]).applyMatrix4(ps.M).clone() };
}

/**
 * After the drop on point g: the selected points that landed on it take its exact place (one point now), and the
 * triangles with two corners in one place go. Returns how many triangles were removed.
 */
export function weldOnto(ps, g) {
  const { d, v, geom } = ps, pos = geom.attributes.position;
  const tx = d.gp[3 * g], ty = d.gp[3 * g + 1], tz = d.gp[3 * g + 2];
  const tol = 1e-5 * Math.max(1, Math.abs(tx), Math.abs(ty), Math.abs(tz));
  for (const i of ps.selVerts) {
    if (Math.abs(pos.getX(i) - tx) < tol && Math.abs(pos.getY(i) - ty) < tol && Math.abs(pos.getZ(i) - tz) < tol) pos.setXYZ(i, tx, ty, tz);
  }
  pos.needsUpdate = true;
  const same = (a, b) => pos.getX(a) === pos.getX(b) && pos.getY(a) === pos.getY(b) && pos.getZ(a) === pos.getZ(b);
  return v.compact(geom, (a, b, c) => !(same(a, b) || same(b, c) || same(a, c)));
}
