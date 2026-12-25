// After a cut (CSG) a mesh comes back as loose triangles. This welds them again and finds its polygons, so mesh edit
// keeps working with quads: the old mesh's faces that are still whole (each its triangles, matched by plane and
// area — also when the cut added points along their sides) and, of the rest, two coplanar triangles that make a
// convex quad (the walls a hole adds).
import * as THREE from 'three';
import { quadInfo, setPolygons } from './primitives.js';

const R = (x, k) => Math.round(x * k);

/** Weld geom (non-indexed or indexed, same position + normal + uv) and set its quads / larger faces from old's. */
export function rebuildPolygons(geom, old) {
  const pos = geom.attributes.position, nrm = geom.attributes.normal, uv = geom.attributes.uv;
  const src = geom.index ? Array.from(geom.index.array) : [...Array(pos.count).keys()];
  // ---- weld
  const map = new Map(), keep = [], idx = new Array(src.length);
  src.forEach((v, i) => {
    const key = [R(pos.getX(v), 1e5), R(pos.getY(v), 1e5), R(pos.getZ(v), 1e5), nrm ? R(nrm.getX(v), 1e3) : 0, nrm ? R(nrm.getY(v), 1e3) : 0, nrm ? R(nrm.getZ(v), 1e3) : 0, uv ? R(uv.getX(v), 1e4) : 0, uv ? R(uv.getY(v), 1e4) : 0].join();
    let k = map.get(key);
    if (k == null) { k = keep.length; keep.push(v); map.set(key, k); }
    idx[i] = k;
  });
  for (const [name, a] of Object.entries(geom.attributes)) {
    const s = a.itemSize, arr = new Float32Array(keep.length * s);
    keep.forEach((v, k) => { for (let c = 0; c < s; c++) arr[k * s + c] = a.getComponent(v, c); });
    geom.setAttribute(name, new THREE.BufferAttribute(arr, s));
  }
  geom.setIndex(new THREE.BufferAttribute(keep.length > 65535 ? new Uint32Array(idx) : new Uint16Array(idx), 1));
  const P = geom.attributes.position, nT = idx.length / 3;
  const pt = (v) => new THREE.Vector3().fromBufferAttribute(P, v);
  const triN = [], triC = [], triA = [];
  for (let t = 0; t < nT; t++) {
    const a = pt(idx[3 * t]), b = pt(idx[3 * t + 1]), c = pt(idx[3 * t + 2]), n = b.clone().sub(a).cross(c.clone().sub(a));
    triA.push(n.length() / 2); triN.push(n.normalize()); triC.push(a.add(b).add(c).divideScalar(3));
  }
  const used = new Uint8Array(nT), loops = [];
  // ---- the old faces that are still whole
  const info = old ? quadInfo(old) : null, OP = old?.attributes.position;
  if (info) for (const L of info.p) {
    const V = L.map((v) => new THREE.Vector3().fromBufferAttribute(OP, v));
    const n = V[1].clone().sub(V[0]).cross(V[2].clone().sub(V[0])).normalize();
    if (n.lengthSq() < 0.5) continue;
    let area = 0; for (let i = 1; i + 1 < V.length; i++) area += V[i].clone().sub(V[0]).cross(V[i + 1].clone().sub(V[0])).length() / 2;
    const u = V[1].clone().sub(V[0]).normalize(), w = n.clone().cross(u), P2 = V.map((q) => [q.clone().sub(V[0]).dot(u), q.clone().sub(V[0]).dot(w)]);
    const inPoly = (q) => { const x = q.clone().sub(V[0]).dot(u), y = q.clone().sub(V[0]).dot(w); let ins = false; for (let i = 0, j = P2.length - 1; i < P2.length; j = i++) { const [xi, yi] = P2[i], [xj, yj] = P2[j]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) ins = !ins; } return ins; };
    const mine = [];
    let sum = 0;
    for (let t = 0; t < nT; t++) if (!used[t] && triN[t].dot(n) > 0.999 && Math.abs(triC[t].clone().sub(V[0]).dot(n)) < 1e-4 && inPoly(triC[t])) { mine.push(t); sum += triA[t]; }
    if (!mine.length || Math.abs(sum - area) > area * 1e-3) continue; // (cut into: its triangles are left as they are)
    const loop = boundary(mine, idx);
    if (!loop || loop.length - 2 !== mine.length) continue;
    mine.forEach((t) => { used[t] = 1; });
    if (loop.length >= 4) loops.push(loop);
  }
  // ---- two coplanar triangles that make a convex quad
  const edges = new Map();
  for (let t = 0; t < nT; t++) if (!used[t]) for (let k = 0; k < 3; k++) { const a = idx[3 * t + k], b = idx[3 * t + (k + 1) % 3], key = a < b ? `${a},${b}` : `${b},${a}`; (edges.get(key) || edges.set(key, []).get(key)).push(t); }
  const pairs = [];
  for (const [key, ts] of edges) {
    if (ts.length !== 2 || used[ts[0]] || used[ts[1]] || triN[ts[0]].dot(triN[ts[1]]) < 0.9999) continue;
    const [a, b] = key.split(',').map(Number);
    pairs.push([pt(a).distanceTo(pt(b)), ts[0], ts[1]]);
  }
  pairs.sort((x, y) => y[0] - x[0]); // (longest shared edge first: a rectangle's diagonal)
  for (const [, t1, t2] of pairs) {
    if (used[t1] || used[t2]) continue;
    const loop = boundary([t1, t2], idx);
    if (!loop || loop.length !== 4 || !convex(loop.map(pt), triN[t1])) continue;
    used[t1] = used[t2] = 1;
    loops.push(loop);
  }
  // ---- the triangles still left: each a piece of its own, then neighbouring coplanar pieces (also the polygons above)
  //      join while they stay convex — a wall cut into a fan, a sliver beside a quad
  const pieces = loops.map((L) => ({ L, n: normalOf(L.map(pt)) }));
  for (let t = 0; t < nT; t++) if (!used[t]) pieces.push({ L: [idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]], n: triN[t] });
  for (let changed = true; changed;) {
    changed = false;
    const byV = new Map(); // corner → the pieces at it (only pieces that touch one: no pairs of far-apart faces)
    pieces.forEach((q, k) => { if (q) for (const v of q.L) (byV.get(v) || byV.set(v, []).get(v)).push(k); });
    for (let x = 0; x < pieces.length; x++) if (pieces[x]?.L.length === 3 || pieces[x]?.grown) for (const y of new Set(pieces[x].L.flatMap((v) => byV.get(v)))) {
      if (y === x) continue;
      const A = pieces[x], B = pieces[y];
      if (!A || !B || (A.L.length > 3 && !A.grown && B.L.length > 3 && !B.grown) || A.n.dot(B.n) < 0.9999) continue; // (two whole faces stay two)
      const M = join(A.L, B.L);
      if (!M || !convexN(M.map(pt), A.n)) continue;
      pieces[x] = { L: M, n: A.n, grown: true }; pieces[y] = null; changed = true; break;
    }
  }
  loops.length = 0;
  for (const q of pieces) if (q && q.L.length >= 4) loops.push(q.L);
  setPolygons(geom, loops);
  return geom;
}

/** The outline of the triangles as one loop of vertices (in their winding), or null if it is not one loop. */
function boundary(ts, I) {
  const cnt = new Map(), next = new Map();
  for (const t of ts) for (let k = 0; k < 3; k++) { const a = I[3 * t + k], b = I[3 * t + (k + 1) % 3], key = a < b ? `${a},${b}` : `${b},${a}`; cnt.set(key, (cnt.get(key) || 0) + 1); }
  for (const t of ts) for (let k = 0; k < 3; k++) { const a = I[3 * t + k], b = I[3 * t + (k + 1) % 3], key = a < b ? `${a},${b}` : `${b},${a}`; if (cnt.get(key) === 1) { if (next.has(a)) return null; next.set(a, b); } }
  if (!next.size) return null;
  const start = next.keys().next().value, loop = [start];
  for (let v = next.get(start); v !== start; v = next.get(v)) { if (v == null || loop.length > next.size) return null; loop.push(v); }
  return loop.length === next.size ? loop : null;
}

/** Two loops sharing one side (a → b in one, b → a in the other) as one loop, or null. */
function join(A, B) {
  for (let i = 0; i < A.length; i++) {
    const a = A[i], b = A[(i + 1) % A.length], j = B.indexOf(b);
    if (j < 0 || B[(j + 1) % B.length] !== a) continue;
    const rest = []; for (let k = 2; k < B.length; k++) rest.push(B[(j + k) % B.length]); // (B from after a round to before b)
    const M = [...A.slice(0, i + 1), ...rest, ...A.slice(i + 1)];
    return new Set(M).size === M.length ? M : null; // (more than one side shared: not this way)
  }
  return null;
}

/** A loop's normal (Newell). */
function normalOf(Q) {
  const n = new THREE.Vector3();
  for (let i = 0; i < Q.length; i++) { const a = Q[i], b = Q[(i + 1) % Q.length]; n.x += (a.y - b.y) * (a.z + b.z); n.y += (a.z - b.z) * (a.x + b.x); n.z += (a.x - b.x) * (a.y + b.y); }
  return n.normalize();
}

/** Is the loop convex (no corner turning back; straight corners are fine)? */
function convexN(Q, n) {
  for (let i = 0; i < Q.length; i++) {
    const a = Q[i], b = Q[(i + 1) % Q.length], c = Q[(i + 2) % Q.length];
    if (b.clone().sub(a).cross(c.clone().sub(b)).dot(n) < -1e-12) return false;
  }
  return true;
}

/** Is the quad convex (turning the same way round its normal at every corner)? */
function convex(Q, n) {
  for (let i = 0; i < 4; i++) {
    const a = Q[i], b = Q[(i + 1) % 4], c = Q[(i + 2) % 4];
    if (b.clone().sub(a).cross(c.clone().sub(b)).dot(n) <= 1e-12) return false;
  }
  return true;
}
