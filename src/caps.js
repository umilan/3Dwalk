// Cap holes (mesh edit): close holes with a flat face each. A hole is a closed loop of open edges (edges with a face
// on one side only). With points / edges / faces selected, only the holes that touch the selection are capped;
// with nothing selected, every hole — except the border of an open sheet (a plane, a terrain: a loop whose face
// would be about as big as the whole surface). The cap is one face (a quad or a larger polygon in mesh edit) with
// its own points, so the rim stays a hard edge. One ⌘Z.
import * as THREE from 'three';
import { findHoles } from './holes.js';
import { geomState, setGeomState } from './geomstate.js';

/** Newell's normal of a closed polygon (pts: Vector3s): its length is twice the area. */
function newell(pts) {
  const n = new THREE.Vector3();
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y);
  }
  return n;
}

/** The mesh's surface area (its own units). */
function areaOf(geom) {
  const P = geom.attributes.position, I = geom.index, n = I ? I.count : P.count;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let s = 0;
  for (let i = 0; i + 2 < n; i += 3) {
    a.fromBufferAttribute(P, I ? I.getX(i) : i); b.fromBufferAttribute(P, I ? I.getX(i + 1) : i + 1); c.fromBufferAttribute(P, I ? I.getX(i + 2) : i + 2);
    s += b.sub(a).cross(c.sub(a)).length() / 2;
  }
  return s;
}

/** Cap the holes of the edited mesh (see the top). Returns the number capped. */
export function capHoles(vs) {
  const app = vs.app, d = vs.data();
  if (!d) return 0;
  const geom = d.geom;
  const all = new Uint8Array(d.ng).fill(1);
  let loops = findHoles(d, geom, all, new Uint8Array(0));
  const picked = vs.count && vs.sel;
  if (picked) loops = loops.filter((l) => l.some((g) => vs.sel[g]));
  const pts = loops.map((l) => l.map((g) => new THREE.Vector3(d.gp[3 * g], d.gp[3 * g + 1], d.gp[3 * g + 2])));
  if (!picked && loops.length) { // an open sheet's border is no hole
    const total = areaOf(geom);
    for (let i = loops.length - 1; i >= 0; i--) if (newell(pts[i]).length() / 2 > total * 0.5) { loops.splice(i, 1); pts.splice(i, 1); }
  }
  if (!loops.length) {
    app.toast(picked ? 'No hole touches the selection — select a point or edge on its rim' : 'No holes found', '', 1800);
    return 0;
  }
  const before = geomState(geom);
  const nv0 = geom.attributes.position.count, add = loops.reduce((s, l) => s + l.length, 0), nv = nv0 + add;
  // every attribute grows by the cap points: copied from a point of the rim, then position / normal / uv set
  const attrs = {};
  for (const [name, at] of Object.entries(geom.attributes)) {
    const arr = new at.array.constructor(nv * at.itemSize);
    arr.set(at.array.subarray(0, nv0 * at.itemSize));
    attrs[name] = new THREE.BufferAttribute(arr, at.itemSize, at.normalized);
  }
  const tris = [], polys = [];
  let v = nv0;
  loops.forEach((loop, li) => {
    const P = pts[li], n = newell(P).normalize();
    const t1 = Math.abs(n.x) > 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    t1.sub(n.clone().multiplyScalar(t1.dot(n))).normalize();
    const t2 = n.clone().cross(t1);
    const first = v, corner = [];
    loop.forEach((g, k) => {
      const src = d.gItems[d.gOff[g]];
      for (const [name, at] of Object.entries(attrs)) {
        const s = geom.attributes[name], w = at.itemSize;
        for (let c = 0; c < w; c++) at.array[v * w + c] = s.array[src * w + c];
      }
      attrs.position.setXYZ(v, P[k].x, P[k].y, P[k].z);
      if (attrs.normal) attrs.normal.setXYZ(v, n.x, n.y, n.z);
      if (attrs.uv) attrs.uv.setXY(v, P[k].dot(t1), P[k].dot(t2)); // laid flat on the cap (texture scale: 1 per unit)
      corner.push(v++);
    });
    const flat = P.map((p) => new THREE.Vector2(p.dot(t1), p.dot(t2)));
    const faces = THREE.ShapeUtils.triangulateShape(flat, []);
    const cross = new THREE.Vector3();
    for (const [a, b, c] of faces) {
      cross.subVectors(P[b], P[a]).cross(new THREE.Vector3().subVectors(P[c], P[a]));
      if (cross.dot(n) >= 0) tris.push(first + a, first + b, first + c); else tris.push(first + a, first + c, first + b);
    }
    if (corner.length >= 4) polys.push(corner);
  });
  // the index: the old triangles, then the caps (in the last group's material)
  const I0 = geom.index, n0 = I0 ? I0.count : nv0;
  const idx = new (nv > 65535 ? Uint32Array : Uint16Array)(n0 + tris.length);
  if (I0) idx.set(I0.array.subarray(0, n0)); else for (let i = 0; i < n0; i++) idx[i] = i;
  idx.set(tris, n0);
  const quads = [...(geom.userData.quads || [])], ngons = [...(geom.userData.ngons || [])];
  for (const c of polys) { if (c.length === 4) quads.push(...c); else ngons.push(c.length, ...c); }
  const groups = geom.groups.map((g) => ({ ...g }));
  if (groups.length) groups.push({ start: n0, count: tris.length, materialIndex: groups[groups.length - 1].materialIndex });
  const after = { attrs, index: new THREE.BufferAttribute(idx, 1), groups, quads: quads.length ? quads : undefined, ngons: ngons.length ? ngons : undefined };
  const swap = (s) => { setGeomState(geom, s); vs.changed(geom); };
  const selBefore = vs.sel ? vs.selectedVerts(d) : [];
  swap(after);
  const capVerts = [];
  for (let i = nv0; i < nv; i++) capVerts.push(i);
  vs.selectVerts(capVerts); // the new faces, selected
  vs.recordSel?.();
  const label = `Cap ${loops.length} hole${loops.length > 1 ? 's' : ''}`;
  const undo = () => {
    swap(before);
    if (vs.mesh?.geometry === geom) vs.selectVerts(selBefore);
    app.toast(`${label} undone`, '', 1000);
    return () => { swap(after); if (vs.mesh?.geometry === geom) vs.selectVerts(capVerts); app.toast(`${label} redone`, '', 1000); return undo; };
  };
  app.pushUndo({ undo });
  app.renderSelection?.();
  app.toast(`${label} · ⌘Z undoes`, '', 1800);
  return loops.length;
}
