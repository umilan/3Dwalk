// Actions → Subdivide: every face is split into quads — a quad into 4, a triangle into 3, an n-gon into n (one new
// point in the middle of each face and of each edge). Flat keeps the shape exactly (more faces to edit, sculpt or
// bevel); Smooth rounds it (Catmull-Clark: the new and old points move towards the average of their neighbours, a
// cube becomes a rounded box, an open border stays in its line). Points shared by faces stay shared, the faces stay
// quads (no diagonals), UVs and the material groups carry over; Flat keeps the normals (hard edges stay hard), Smooth
// makes them smooth.
import * as THREE from 'three';
import { quadInfo, quadOfTriangle, setPolygons } from './primitives.js';

/** The mesh as welded points and faces (corner = { p: point, v: source vertex }), with each face's material group. */
function faceLoops(geom) {
  const pos = geom.attributes.position, n = pos.count;
  const pid = new Int32Array(n), key = new Map(), P = [];
  for (let i = 0; i < n; i++) {
    const k = `${Math.round(pos.getX(i) * 1e5)},${Math.round(pos.getY(i) * 1e5)},${Math.round(pos.getZ(i) * 1e5)}`;
    let p = key.get(k);
    if (p === undefined) { p = P.length; key.set(k, p); P.push(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i))); }
    pid[i] = p;
  }
  const idx = geom.index ? geom.index.array : null, count = geom.index ? geom.index.count : n;
  const tri = (t) => (idx ? idx[t] : t);
  const groupOf = (t) => { for (const g of geom.groups) if (t >= g.start && t < g.start + g.count) return g.materialIndex ?? 0; return 0; };
  const faces = [];
  const qi = quadInfo(geom);
  if (qi) for (const L of qi.p) { // a polygon: its group from one of its triangles
    let g = 0;
    for (let t = 0; t + 2 < count; t += 3) if (quadOfTriangle(qi, tri(t), tri(t + 1), tri(t + 2)) === qi.p.indexOf(L)) { g = groupOf(t); break; }
    faces.push({ c: L.map((v) => ({ p: pid[v], v })), g });
  }
  for (let t = 0; t + 2 < count; t += 3) {
    const a = tri(t), b = tri(t + 1), c = tri(t + 2);
    if (qi && quadOfTriangle(qi, a, b, c) >= 0) continue;
    if (pid[a] === pid[b] || pid[b] === pid[c] || pid[c] === pid[a]) continue; // degenerate
    faces.push({ c: [{ p: pid[a], v: a }, { p: pid[b], v: b }, { p: pid[c], v: c }], g: groupOf(t) });
  }
  return { P, faces };
}

/** One level of subdivision of geom → a new BufferGeometry (indexed, with polygons, groups, uv, normals). */
export function subdivideGeometry(geom, smooth) {
  const { P, faces } = faceLoops(geom);
  const uvA = geom.attributes.uv, nA = geom.attributes.normal;
  const ek = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  // edges: their faces; face points
  const edges = new Map();
  const F = faces.map((f) => { const c = new THREE.Vector3(); for (const k of f.c) c.add(P[k.p]); return c.multiplyScalar(1 / f.c.length); });
  faces.forEach((f, fi) => {
    const L = f.c;
    for (let i = 0; i < L.length; i++) {
      const a = L[i].p, b = L[(i + 1) % L.length].p, k = ek(a, b);
      let e = edges.get(k);
      if (!e) edges.set(k, (e = { a, b, faces: [] }));
      e.faces.push(fi);
    }
  });
  // edge points
  for (const e of edges.values()) {
    const m = P[e.a].clone().add(P[e.b]).multiplyScalar(0.5);
    e.mid = m;
    e.pt = smooth && e.faces.length === 2 ? P[e.a].clone().add(P[e.b]).add(F[e.faces[0]]).add(F[e.faces[1]]).multiplyScalar(0.25) : m;
  }
  // old points, moved (Smooth)
  let NP = P;
  if (smooth) {
    const fSum = P.map(() => new THREE.Vector3()), fN = new Int32Array(P.length);
    faces.forEach((f, fi) => { for (const k of f.c) { fSum[k.p].add(F[fi]); fN[k.p]++; } });
    const eSum = P.map(() => new THREE.Vector3()), eN = new Int32Array(P.length);
    const bSum = P.map(() => new THREE.Vector3()), bN = new Int32Array(P.length);
    for (const e of edges.values()) {
      for (const p of [e.a, e.b]) { eSum[p].add(e.mid); eN[p]++; }
      if (e.faces.length === 1) { bSum[e.a].add(P[e.b]); bN[e.a]++; bSum[e.b].add(P[e.a]); bN[e.b]++; }
    }
    NP = P.map((p, i) => {
      if (bN[i] === 2) return p.clone().multiplyScalar(6).add(bSum[i]).multiplyScalar(1 / 8); // on an open border: along it
      if (bN[i] || !fN[i] || fN[i] !== eN[i]) return p.clone(); // a corner of a border, a loose point: stays
      const n = fN[i], Q = fSum[i].multiplyScalar(1 / n), R = eSum[i].multiplyScalar(1 / n);
      return Q.add(R.multiplyScalar(2)).add(p.clone().multiplyScalar(n - 3)).multiplyScalar(1 / n);
    });
  }
  // the new mesh: vertices shared where point, uv and normal agree
  const verts = new Map(), outP = [], outUV = [], outN = [], pointOf = [];
  const vert = (pi, pt, uv, nr) => {
    const k = `${pi}|${uv ? `${uv.x.toFixed(5)},${uv.y.toFixed(5)}` : ''}|${!smooth && nr ? `${nr.x.toFixed(3)},${nr.y.toFixed(3)},${nr.z.toFixed(3)}` : ''}`;
    let v = verts.get(k);
    if (v === undefined) {
      v = outP.length / 3; verts.set(k, v);
      outP.push(pt.x, pt.y, pt.z); pointOf.push(pi);
      if (uvA) outUV.push(uv.x, uv.y);
      if (nA) outN.push(nr.x, nr.y, nr.z);
    }
    return v;
  };
  const nP = P.length, eIds = new Map(); // point ids: old points, then edge points, then face points
  let next = nP;
  for (const k of edges.keys()) eIds.set(k, next++);
  const at = (A, v) => (A ? new THREE.Vector3(A.getX(v), A.getY(v), A.itemSize > 2 ? A.getZ(v) : 0) : null);
  const avg = (list) => { if (!list[0]) return null; const s = new THREE.Vector3(); for (const x of list) s.add(x); return s.multiplyScalar(1 / list.length); };
  const loops = [], byGroup = new Map();
  faces.forEach((f, fi) => {
    const L = f.c, n = L.length;
    const cu = L.map((k) => at(uvA, k.v)), cn = L.map((k) => at(nA, k.v));
    const fuv = avg(cu), fn = avg(cn)?.normalize();
    const fv = vert(next + fi, F[fi], fuv, fn);
    const ev = L.map((k, i) => {
      const j = (i + 1) % n, e = edges.get(ek(k.p, L[j].p));
      return vert(eIds.get(ek(k.p, L[j].p)), e.pt, cu[0] && cu[i].clone().add(cu[j]).multiplyScalar(0.5), cn[0] && cn[i].clone().add(cn[j]).normalize());
    });
    const cv = L.map((k, i) => vert(k.p, NP[k.p], cu[i], cn[i]));
    for (let i = 0; i < n; i++) {
      const q = [cv[i], ev[i], fv, ev[(i + n - 1) % n]];
      loops.push(q);
      if (!byGroup.has(f.g)) byGroup.set(f.g, []);
      byGroup.get(f.g).push(q);
    }
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(outP, 3));
  if (uvA) out.setAttribute('uv', new THREE.Float32BufferAttribute(outUV, 2));
  if (nA) out.setAttribute('normal', new THREE.Float32BufferAttribute(outN, 3));
  const index = [];
  const groups = [...byGroup.keys()].sort((a, b) => a - b);
  for (const g of groups) {
    const start = index.length;
    for (const q of byGroup.get(g)) index.push(q[0], q[1], q[2], q[0], q[2], q[3]);
    out.addGroup(start, index.length - start, g);
  }
  out.setIndex(index);
  if (geom.groups.length <= 1 && groups.length <= 1) out.clearGroups();
  setPolygons(out, loops);
  if (smooth || !nA) { // smooth normals per point (across uv seams too)
    out.computeVertexNormals();
    const acc = new Map(), N = out.attributes.normal;
    for (let v = 0; v < N.count; v++) { const p = pointOf[v]; const a = acc.get(p) || new THREE.Vector3(); a.x += N.getX(v); a.y += N.getY(v); a.z += N.getZ(v); acc.set(p, a); }
    for (let v = 0; v < N.count; v++) { const a = acc.get(pointOf[v]).clone().normalize(); N.setXYZ(v, a.x, a.y, a.z); }
  }
  out.computeBoundingBox(); out.computeBoundingSphere();
  return { geom: out, faces: loops.length };
}
