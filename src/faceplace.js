// Face placing: dragging the gizmo's centre dot (object mode) over other objects puts the selection on the face
// under the pointer, turned to it. Of the selection's box (in the first layer's own axes) the face that needs the least
// turn is laid on the surface: the box turns so that face looks into the surface (its outward normal against the
// surface's normal) and the face's centre lands on the point under the pointer — a cube sits on a wall or a slope,
// a 2D plane lies flat on it (its box has only two faces with an area). When the pivot sits on a face of the box
// (Bottom centre, a side, a shape's origin at its base) that face is the one laid down, and the pivot itself lands
// under the pointer — the gizmo's dot stays where you drag it. Alt while dragging: no face placing.
import * as THREE from 'three';

const KEEP = 0.08; // the face in use stays until another one fits this much better (no flicker between two)

/** At the start of a drag: the selection's box faces (world, at the start). Null without a box. */
export function placeFaces(objs, pivot = null) {
  if (!objs.length) return null;
  const o = objs[0], box = new THREE.Box3(), m = new THREE.Matrix4();
  for (const x of objs) x.updateWorldMatrix(true, true);
  const M = o.matrixWorld.clone(), inv = M.clone().invert();
  for (const ob of objs) ob.traverse((x) => {
    if (!x.geometry || !(x.isMesh || x.isPoints) || x.userData.lookPart || x.userData.measurePart) return;
    if (!x.geometry.boundingBox) x.geometry.computeBoundingBox();
    box.union(x.geometry.boundingBox.clone().applyMatrix4(m.multiplyMatrices(inv, x.matrixWorld)));
  });
  if (box.isEmpty()) return null;
  const s = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3()), big = Math.max(s.x, s.y, s.z);
  if (!(big > 0)) return null;
  const faces = [];
  for (let a = 0; a < 3; a++) {
    const b = (a + 1) % 3, d = (a + 2) % 3;
    if (s.getComponent(b) <= big * 1e-4 || s.getComponent(d) <= big * 1e-4) continue; // no area: an edge of a flat thing
    for (const sg of [-1, 1]) {
      const centre = c.clone().setComponent(a, sg > 0 ? box.max.getComponent(a) : box.min.getComponent(a)).applyMatrix4(M);
      const n = new THREE.Vector3().setComponent(a, sg).transformDirection(M);
      // the pivot on this face (in its plane, inside it): that face goes down, the pivot is the contact point
      let at = null;
      if (pivot) {
        const lp = pivot.clone().applyMatrix4(inv), tol = big * 1e-3;
        const onPlane = Math.abs(lp.getComponent(a) - (sg > 0 ? box.max.getComponent(a) : box.min.getComponent(a))) <= tol;
        const inside = [b, d].every((k) => lp.getComponent(k) >= box.min.getComponent(k) - tol && lp.getComponent(k) <= box.max.getComponent(k) + tol);
        if (onPlane && inside) at = pivot.clone();
      }
      faces.push({ centre: at || centre, n, pivotOn: !!at });
    }
  }
  if (!faces.length) return null;
  const own = faces.filter((f) => f.pivotOn);
  return { faces: own.length ? own : faces, cur: -1 };
}

/** During the drag: the change (world matrix) that lays the best face on the surface point p with normal n. */
export function placeOnFace(pf, p, n) {
  const into = n.clone().negate();
  let best = -1, bd = -2;
  pf.faces.forEach((f, i) => { const v = f.n.dot(into) + (i === pf.cur ? KEEP : 0); if (v > bd) { bd = v; best = i; } });
  pf.cur = best;
  const f = pf.faces[best];
  const R = new THREE.Quaternion().setFromUnitVectors(f.n, into);
  const D = new THREE.Matrix4().makeTranslation(p.x, p.y, p.z).multiply(new THREE.Matrix4().makeRotationFromQuaternion(R))
    .multiply(new THREE.Matrix4().makeTranslation(-f.centre.x, -f.centre.y, -f.centre.z));
  return { D, R };
}
