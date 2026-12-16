// Flatten (Select points, mesh edit): rebuild the selected area as the surface around it — for removing bumps,
// blobs and "polyps" from a scan's ground or walls.
//
//  1. The rings of points around the selection give the surface to continue: a plane fitted through them (robustly:
//     posts, walls or other layers in the ring don't tilt it).
//  2. The selected points are laid out on that surface like a stretched membrane (a harmonic map with the ring as
//     its fixed edge): a bump's sides and even an overhang unfold onto the ground without the triangles overlapping,
//     and the ring's height above the plane (slope changes, soft curvature) carries smoothly into the patch.
//  3. Blend also eases a few rings outside the selection; Thin merges the crowded points (a bump has more surface
//     than its flat footprint) to the spacing around and lays them out again; Texture repaints the patch with
//     the texture of the ground next to it (a clone stamp over the whole patch).
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { settings } from './settings.js';
import { geometryEdited } from './simplify.js';

/** Welded-point neighbours (CSR) from the triangles in use. */
export function adjacency(d, geom) {
  const I = geom.index.array, n = geom.index.count, gid = d.gid, ng = d.ng;
  const cnt = new Uint32Array(ng + 1);
  for (let i = 0; i + 2 < n; i += 3) for (let k = 0; k < 3; k++) { const a = gid[I[i + k]], b = gid[I[i + (k + 1) % 3]]; if (a !== b) { cnt[a + 1]++; cnt[b + 1]++; } }
  for (let g = 0; g < ng; g++) cnt[g + 1] += cnt[g];
  const raw = new Int32Array(cnt[ng]), fill = cnt.slice(0, ng);
  for (let i = 0; i + 2 < n; i += 3) for (let k = 0; k < 3; k++) { const a = gid[I[i + k]], b = gid[I[i + (k + 1) % 3]]; if (a !== b) { raw[fill[a]++] = b; raw[fill[b]++] = a; } }
  // without repeats
  const off = new Uint32Array(ng + 1), adj = [];
  for (let g = 0; g < ng; g++) {
    const s = new Set();
    for (let i = cnt[g]; i < cnt[g + 1]; i++) s.add(raw[i]);
    for (const x of s) adj.push(x);
    off[g + 1] = adj.length;
  }
  return { off, adj: Int32Array.from(adj) };
}

/** The selection plus what it encloses: points you couldn't see when selecting (the back of a bump, the ground
 *  under it) form islands of unselected points inside it — those join. The biggest unselected part is "outside";
 *  an island must touch the selection and be at most twice its size. Returns a new mask. */
export function fillEnclosed(d, A, sel) {
  const out = sel.slice(), comp = new Int32Array(d.ng).fill(-1), sizes = [], touches = [], inside = [];
  let nSel = 0, cx = 0, cy = 0, cz = 0;
  const P = d.gp;
  for (let g = 0; g < d.ng; g++) if (sel[g]) { nSel++; cx += P[3 * g]; cy += P[3 * g + 1]; cz += P[3 * g + 2]; }
  if (!nSel) return out;
  cx /= nSel; cy /= nSel; cz /= nSel;
  let r2 = 0;
  for (let g = 0; g < d.ng; g++) if (sel[g]) r2 = Math.max(r2, (P[3 * g] - cx) ** 2 + (P[3 * g + 1] - cy) ** 2 + (P[3 * g + 2] - cz) ** 2);
  r2 *= 1.1;
  for (let g0 = 0; g0 < d.ng; g0++) {
    if (sel[g0] || !d.used[g0] || comp[g0] >= 0) continue;
    const id = sizes.length, stack = [g0];
    comp[g0] = id;
    let size = 0, touch = false, inn = true;
    while (stack.length) {
      const g = stack.pop();
      size++;
      if (inn && (P[3 * g] - cx) ** 2 + (P[3 * g + 1] - cy) ** 2 + (P[3 * g + 2] - cz) ** 2 > r2) inn = false;
      for (let i = A.off[g]; i < A.off[g + 1]; i++) {
        const x = A.adj[i];
        if (sel[x]) { touch = true; continue; }
        if (comp[x] < 0 && d.used[x]) { comp[x] = id; stack.push(x); }
      }
    }
    sizes.push(size); touches.push(touch); inside.push(inn);
  }
  let big = -1;
  for (let i = 0; i < sizes.length; i++) if (big < 0 || sizes[i] > sizes[big]) big = i;
  const take = sizes.map((n, i) => i !== big && touches[i] && inside[i] && n <= 2 * nSel + 50);
  for (let g = 0; g < d.ng; g++) if (comp[g] >= 0 && take[comp[g]]) out[g] = 1;
  return out;
}

/** Ring number of every point from the marked ones (0 = marked), up to K; −1 beyond. */
export function rings(d, A, mark, K) {
  const dist = new Int16Array(d.ng).fill(-1);
  let front = [];
  for (let g = 0; g < d.ng; g++) if (mark[g] && d.used[g]) { dist[g] = 0; front.push(g); }
  for (let k = 1; k <= K && front.length; k++) {
    const next = [];
    for (const g of front) for (let i = A.off[g]; i < A.off[g + 1]; i++) { const x = A.adj[i]; if (dist[x] < 0) { dist[x] = k; next.push(x); } }
    front = next;
  }
  return dist;
}

/** The surface to continue: frame (c, n, t1, t2) from the ring's triangles, and a plane fitted to the ring's heights. */
export function fitSurface(d, geom, inFit) {
  const P = d.gp, I = geom.index.array, nI = geom.index.count, gid = d.gid;
  const n = new THREE.Vector3(), c = new THREE.Vector3();
  let cnt = 0;
  for (let g = 0; g < d.ng; g++) if (inFit[g]) { c.x += P[3 * g]; c.y += P[3 * g + 1]; c.z += P[3 * g + 2]; cnt++; }
  if (cnt < 6) return null;
  c.multiplyScalar(1 / cnt);
  for (let i = 0; i + 2 < nI; i += 3) {
    const a = gid[I[i]], b = gid[I[i + 1]], e = gid[I[i + 2]];
    if (!inFit[a] && !inFit[b] && !inFit[e]) continue;
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * e] - P[3 * a], vy = P[3 * e + 1] - P[3 * a + 1], vz = P[3 * e + 2] - P[3 * a + 2];
    n.x += uy * vz - uz * vy; n.y += uz * vx - ux * vz; n.z += ux * vy - uy * vx;
  }
  if (n.lengthSq() < 1e-40) return null;
  n.normalize();
  const t1 = Math.abs(n.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  t1.sub(n.clone().multiplyScalar(t1.dot(n))).normalize();
  const t2 = new THREE.Vector3().crossVectors(n, t1);
  const F = { c, n, t1, t2, q: [0, 0, 0, 0, 0, 0], s: 1 };
  // local coordinates of the ring, its spread (for conditioning) and the least-squares height
  const pts = [];
  let s2 = 0;
  for (let g = 0; g < d.ng; g++) if (inFit[g]) { const l = localOf(F, d.gp[3 * g], d.gp[3 * g + 1], d.gp[3 * g + 2]); pts.push(l); s2 += l[0] * l[0] + l[1] * l[1]; }
  F.s = Math.sqrt(s2 / pts.length) || 1;
  // a plane, fitted twice: the second time without the ring points far off it (posts, walls, other layers).
  // (A curved fit is ill-posed on a ring: any dome fits it — the harmonic layout carries the curvature instead.)
  let keep = pts;
  for (let pass = 0; pass < 2; pass++) {
    const M = [new Float64Array(3), new Float64Array(3), new Float64Array(3)], r = new Float64Array(3);
    for (const [u0, v0, h] of keep) {
      const row = [1, u0 / F.s, v0 / F.s];
      for (let i = 0; i < 3; i++) { r[i] += row[i] * h; for (let j = 0; j < 3; j++) M[i][j] += row[i] * row[j]; }
    }
    for (let i = 0; i < 3; i++) M[i][i] += 1e-9 * (M[0][0] || 1);
    const sol = gauss(M, r);
    if (!sol) break;
    F.q = [sol[0], sol[1], sol[2], 0, 0, 0];
    const res = keep.map(([u, v, h]) => h - heightAt(F, u, v));
    const rms = Math.sqrt(res.reduce((a2, x) => a2 + x * x, 0) / res.length);
    const next = keep.filter((_, i) => Math.abs(res[i]) <= 2.5 * rms + 1e-12);
    if (next.length < 6 || next.length === keep.length) break;
    keep = next;
  }
  return F;
}

// a point's local coordinates (u, v along the surface, h above it) and the fitted height at (u, v)
export function localOf(F, x, y, z) {
  const dx = x - F.c.x, dy = y - F.c.y, dz = z - F.c.z;
  return [dx * F.t1.x + dy * F.t1.y + dz * F.t1.z, dx * F.t2.x + dy * F.t2.y + dz * F.t2.z, dx * F.n.x + dy * F.n.y + dz * F.n.z];
}
export function heightAt(F, u0, v0) { const u = u0 / F.s, v = v0 / F.s, q = F.q; return q[0] + q[1] * u + q[2] * v + q[3] * u * u + q[4] * u * v + q[5] * v * v; }
function worldOf(F, u, v, h) {
  return [F.c.x + u * F.t1.x + v * F.t2.x + h * F.n.x, F.c.y + u * F.t1.y + v * F.t2.y + h * F.n.y, F.c.z + u * F.t1.z + v * F.t2.z + h * F.n.z];
}

function gauss(M, r) {
  const n = r.length, A = M.map((row, i) => [...row, r[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
    if (Math.abs(A[p][i]) < 1e-300) return null;
    [A[i], A[p]] = [A[p], A[i]];
    for (let k = i + 1; k < n; k++) { const f = A[k][i] / A[i][i]; for (let j = i; j <= n; j++) A[k][j] -= f * A[i][j]; }
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) { let s = A[i][n]; for (let j = i + 1; j < n; j++) s -= A[i][j] * x[j]; x[i] = s / A[i][i]; }
  return x;
}

/** Lay out the region points (dist 0…B) on the surface with the ring (dist B+1) fixed: u, v and the height above
 *  the fitted surface are each harmonic (preconditioned conjugate gradients). Returns { ids, k(g), L (u, v, r per
 *  point), orphans (region points not joined to the ring) }. */
function layout(d, A, F, inRegion, isFixed) {
  const ids = [], k = new Int32Array(d.ng).fill(-1);
  // region points reachable from the ring (others float free: their triangles go)
  const seen = new Uint8Array(d.ng), queue = [];
  for (let g = 0; g < d.ng; g++) if (isFixed[g]) { seen[g] = 1; queue.push(g); }
  for (let qi = 0; qi < queue.length; qi++) {
    const g = queue[qi];
    for (let i = A.off[g]; i < A.off[g + 1]; i++) { const x = A.adj[i]; if (!seen[x] && inRegion[x]) { seen[x] = 1; k[x] = ids.length; ids.push(x); queue.push(x); } }
  }
  const orphans = [];
  for (let g = 0; g < d.ng; g++) if (inRegion[g] && !seen[g] && d.used[g]) orphans.push(g);
  const n = ids.length, L = new Float64Array(n * 3);
  if (!n) return { ids, k, L, orphans };
  const P = d.gp, deg = new Float64Array(n), b = [new Float64Array(n), new Float64Array(n), new Float64Array(n)];
  const fixedVal = (g) => { const l = localOf(F, P[3 * g], P[3 * g + 1], P[3 * g + 2]); return [l[0], l[1], l[2] - heightAt(F, l[0], l[1])]; };
  for (let i = 0; i < n; i++) {
    const g = ids[i];
    deg[i] = A.off[g + 1] - A.off[g];
    for (let j = A.off[g]; j < A.off[g + 1]; j++) { const x = A.adj[j]; if (k[x] < 0) { const v = fixedVal(x); b[0][i] += v[0]; b[1][i] += v[1]; b[2][i] += v[2]; } }
  }
  const mul = (x, out) => {
    for (let i = 0; i < n; i++) {
      const g = ids[i];
      let s = deg[i] * x[i];
      for (let j = A.off[g]; j < A.off[g + 1]; j++) { const kk = k[A.adj[j]]; if (kk >= 0) s -= x[kk]; }
      out[i] = s;
    }
  };
  const x0 = (dim) => { const x = new Float64Array(n); for (let i = 0; i < n; i++) { const g = ids[i]; const l = localOf(F, P[3 * g], P[3 * g + 1], P[3 * g + 2]); x[i] = dim < 2 ? l[dim] : 0; } return x; };
  const r = new Float64Array(n), z = new Float64Array(n), p = new Float64Array(n), Ap = new Float64Array(n);
  for (let dim = 0; dim < 3; dim++) {
    const x = x0(dim), rhs = b[dim];
    mul(x, Ap);
    let bn = 0;
    for (let i = 0; i < n; i++) { r[i] = rhs[i] - Ap[i]; z[i] = r[i] / deg[i]; p[i] = z[i]; bn += rhs[i] * rhs[i]; }
    let rz = 0;
    for (let i = 0; i < n; i++) rz += r[i] * z[i];
    const tol = 1e-12 * Math.max(bn, 1e-30);
    for (let it = 0; it < 3000; it++) {
      mul(p, Ap);
      let pAp = 0;
      for (let i = 0; i < n; i++) pAp += p[i] * Ap[i];
      if (!(pAp > 0)) break;
      const a = rz / pAp;
      let rr = 0;
      for (let i = 0; i < n; i++) { x[i] += a * p[i]; r[i] -= a * Ap[i]; rr += r[i] * r[i]; }
      if (rr < tol) break;
      let rz2 = 0;
      for (let i = 0; i < n; i++) { z[i] = r[i] / deg[i]; rz2 += r[i] * z[i]; }
      const beta = rz2 / rz;
      rz = rz2;
      for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i];
    }
    for (let i = 0; i < n; i++) L[3 * i + dim] = x[i];
  }
  return { ids, k, L, orphans };
}

/** Median length of the edges between ring points: the spacing the patch should have. */
function ringSpacing(d, A, inFit) {
  const P = d.gp, lens = [];
  for (let g = 0; g < d.ng && lens.length < 20000; g++) {
    if (!inFit[g]) continue;
    for (let i = A.off[g]; i < A.off[g + 1]; i++) {
      const x = A.adj[i];
      if (x > g && inFit[x]) lens.push(Math.hypot(P[3 * g] - P[3 * x], P[3 * g + 1] - P[3 * x + 1], P[3 * g + 2] - P[3 * x + 2]));
    }
  }
  lens.sort((a, b) => a - b);
  return lens[lens.length >> 1] || d.edge;
}

/** Remove the region's triangles that lie under another part of the region (seen along the surface normal):
 *  the ground under an overhang, the underside and inside of a scanned object. Returns how many went. */
function removeCovered(d, geom, inRegion, isFixed, F) {
  if (!geom.userData.paintBvh) geom.userData.paintBvh = new MeshBVH(geom, { maxLeafSize: 16 });
  const bvh = geom.userData.paintBvh, I = geom.index.array, nI = geom.index.count, P = d.P, gid = d.gid;
  // how tall the region stands above the surface (rays need go no further)
  let hMin = Infinity, hMax = -Infinity;
  for (let g = 0; g < d.ng; g++) if (inRegion[g]) { const l = localOf(F, d.gp[3 * g], d.gp[3 * g + 1], d.gp[3 * g + 2]); const h = l[2] - heightAt(F, l[0], l[1]); hMin = Math.min(hMin, h); hMax = Math.max(hMax, h); }
  const far = (hMax - hMin) + 4 * d.edge, eps = 0.3 * d.edge;
  const ray = new THREE.Ray(new THREE.Vector3(), F.n.clone()), fn = new THREE.Vector3();
  const kill = new Uint8Array(nI / 3);
  let n = 0;
  for (let f = 0; f < nI / 3; f++) {
    const a = I[3 * f], b = I[3 * f + 1], c = I[3 * f + 2];
    if (!inRegion[gid[a]] || !inRegion[gid[b]] || !inRegion[gid[c]]) continue;
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
    fn.set(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx).normalize();
    ray.origin.set((P[3 * a] + P[3 * b] + P[3 * c]) / 3, (P[3 * a + 1] + P[3 * b + 1] + P[3 * c + 1]) / 3, (P[3 * a + 2] + P[3 * b + 2] + P[3 * c + 2]) / 3)
      .addScaledVector(fn, eps * 0.5).addScaledVector(F.n, eps);
    const h = bvh.raycastFirst(ray, THREE.DoubleSide, 0, far);
    if (!h) continue;
    const hf = h.faceIndex;
    if (inRegion[gid[I[3 * hf]]] || inRegion[gid[I[3 * hf + 1]]] || inRegion[gid[I[3 * hf + 2]]]) { kill[f] = 1; n++; }
  }
  if (!n) return 0;
  // a covered part can be the only link to the rest (the stem of a mushroom): what would be cut off keeps it
  for (let it = 0; it < 30; it++) {
    const adj = new Map(), link = (x, y) => { if (!adj.has(x)) adj.set(x, []); adj.get(x).push(y); };
    for (let f = 0; f < nI / 3; f++) {
      if (kill[f]) continue;
      const a = gid[I[3 * f]], b = gid[I[3 * f + 1]], c = gid[I[3 * f + 2]];
      if (!inRegion[a] && !inRegion[b] && !inRegion[c]) continue;
      link(a, b); link(b, a); link(b, c); link(c, b); link(a, c); link(c, a);
    }
    const seen = new Set(), queue = [];
    for (const g of adj.keys()) if (isFixed[g]) { seen.add(g); queue.push(g); }
    for (let q = 0; q < queue.length; q++) for (const x of adj.get(queue[q]) || []) if (!seen.has(x)) { seen.add(x); queue.push(x); }
    const cut = new Set();
    for (const g of adj.keys()) if (inRegion[g] && !seen.has(g)) cut.add(g);
    if (!cut.size) break;
    let back = 0;
    for (let f = 0; f < nI / 3; f++) {
      if (!kill[f]) continue;
      if (cut.has(gid[I[3 * f]]) || cut.has(gid[I[3 * f + 1]]) || cut.has(gid[I[3 * f + 2]])) { kill[f] = 0; n--; back++; }
    }
    if (!back) break;
  }
  if (!n) return 0;
  // only whole separate layers go: a covered patch whose removal would open a hole in the surface (it is part of
  // the one sheet, like the stem under a mushroom's cap — the layout unfolds that by itself) stays
  {
    const key = (x, y) => (x < y ? x * 4294967296 + y : y * 4294967296 + x);
    const use = new Map(); // welded edge → triangles using it
    for (let f = 0; f < nI / 3; f++) {
      const t = [gid[I[3 * f]], gid[I[3 * f + 1]], gid[I[3 * f + 2]]];
      if (!inRegion[t[0]] && !inRegion[t[1]] && !inRegion[t[2]]) continue;
      for (let k = 0; k < 3; k++) { const e = key(t[k], t[(k + 1) % 3]); use.set(e, (use.get(e) || 0) + 1); }
    }
    // covered patches (connected through shared edges)
    const comp = new Int32Array(nI / 3).fill(-1), edgeTris = new Map();
    for (let f = 0; f < nI / 3; f++) if (kill[f]) for (let k = 0; k < 3; k++) {
      const e = key(gid[I[3 * f + k]], gid[I[3 * f + (k + 1) % 3]]);
      if (!edgeTris.has(e)) edgeTris.set(e, []);
      edgeTris.get(e).push(f);
    }
    const lists = [];
    for (let f0 = 0; f0 < nI / 3; f0++) {
      if (!kill[f0] || comp[f0] >= 0) continue;
      const id = lists.length, list = [f0], stack = [f0];
      comp[f0] = id;
      while (stack.length) {
        const f = stack.pop();
        for (let k = 0; k < 3; k++) for (const x of edgeTris.get(key(gid[I[3 * f + k]], gid[I[3 * f + (k + 1) % 3]])) || []) if (comp[x] < 0) { comp[x] = id; list.push(x); stack.push(x); }
      }
      lists.push(list);
    }
    for (const list of lists) {
      // edges this patch shares: removing it must not leave any of them with exactly one triangle
      const mine = new Map();
      for (const f of list) for (let k = 0; k < 3; k++) { const e = key(gid[I[3 * f + k]], gid[I[3 * f + (k + 1) % 3]]); mine.set(e, (mine.get(e) || 0) + 1); }
      let opens = 0;
      for (const [e, m] of mine) { const left = use.get(e) - m; if (left === 1) opens++; }
      if (opens) for (const f of list) { kill[f] = 0; n--; }
    }
  }
  if (!n) return 0;
  let f = 0;
  const arr = geom.index.array;
  // compact like VertexSelect.compact (same order of groups), keeping the others
  const src = arr.slice(0, nI);
  const ranges = geom.groups.length ? geom.groups.map((g) => ({ s: g.start, e: Math.min(nI, g.start + g.count), m: g.materialIndex })) : [{ s: 0, e: nI, m: 0 }];
  let k = 0;
  const groups = [];
  for (const r of ranges) {
    const start = k;
    for (let i = r.s; i + 2 < r.e; i += 3) { f = i / 3; if (!kill[f]) { arr[k++] = src[i]; arr[k++] = src[i + 1]; arr[k++] = src[i + 2]; } }
    groups.push({ start, count: k - start, materialIndex: r.m });
  }
  arr.fill(k ? arr[0] : 0, k);
  geom.index.count = k; geom.index.needsUpdate = true;
  if (geom.groups.length) { geom.clearGroups(); for (const g of groups) geom.addGroup(g.start, g.count, g.materialIndex); }
  return n;
}

/** Flatten the selection of a VertexSelect. */
export function flatten(vs) {
  vs.syncMesh();
  let d = vs.data();
  const app = vs.app;
  if (!d || !vs.count) { app.toast('Select the bump first (lasso around it, or Auto-mark)', '', 2000); return; }
  const mesh = vs.mesh, geom = d.geom, pos = geom.attributes.position;
  const t0 = performance.now();
  let A = adjacency(d, geom);
  const B = Math.max(0, Math.round(settings.vselBlend));
  vs.sel = fillEnclosed(d, A, vs.sel);
  const verts = vs.selectedVerts(d);
  /** Rings around the selection: the region (0…B), its fixed edge (B+1) and the ring the surface is fitted to. */
  const areas = () => {
    const dist = rings(d, A, vs.sel, B + 4);
    const inRegion = new Uint8Array(d.ng), isFixed = new Uint8Array(d.ng), inFit = new Uint8Array(d.ng);
    let nFit = 0;
    for (let g = 0; g < d.ng; g++) {
      const k = dist[g];
      if (k < 0 || !d.used[g]) continue;
      if (k <= B) inRegion[g] = 1;
      if (k === B + 1) isFixed[g] = 1;
      if (k >= B + 1 && k <= B + 4) { inFit[g] = 1; nFit++; }
    }
    return { dist, inRegion, isFixed, inFit, nFit };
  };
  let M = areas();
  if (M.nFit < 8) { app.toast('Flatten needs mesh all around the selection (it continues the surface around it)', 'warn', 2500); return; }
  const F = fitSurface(d, geom, M.inFit);
  if (!F) { app.toast('Couldn\'t fit a surface to the area around the selection', 'warn', 2000); return; }
  // the undo state: every vertex of the region and its ring (positions + normals), and the index
  const touch = [];
  for (let g = 0; g < d.ng; g++) if (M.inRegion[g] || M.isFixed[g]) for (let j = d.gOff[g]; j < d.gOff[g + 1]; j++) touch.push(d.gItems[j]);
  const snap = vs.snapshot(geom, touch);
  // layers under the top surface (the ground under an overhang, the inside of a scanned object) go first:
  // flattened, they would lie on top of each other
  let removed = removeCovered(d, geom, M.inRegion, M.isFixed, F);
  if (removed) {
    geometryEdited(geom);
    d = vs.data();
    vs.selectVerts(verts);
    A = adjacency(d, geom);
    M = areas();
  }
  const { dist, inRegion, isFixed, inFit } = M;
  const spacing = ringSpacing(d, A, inFit);
  const coreVerts = [];
  for (let g = 0; g < d.ng; g++) if (inRegion[g] && dist[g] === 0) for (let j = d.gOff[g]; j < d.gOff[g + 1]; j++) coreVerts.push(d.gItems[j]);
  const regionVerts = touch.filter((v) => inRegion[d.gid[v]]);

  // pass 1: lay out and place
  let lay = layout(d, A, F, inRegion, isFixed);
  const place = (dd, lay2, weightOf, cluster) => {
    for (let i = 0; i < lay2.ids.length; i++) {
      const g = lay2.ids[i];
      const w = weightOf(g);
      if (w <= 0) continue;
      let u = lay2.L[3 * i], v = lay2.L[3 * i + 1], r = lay2.L[3 * i + 2];
      if (cluster && cluster.has(g)) [u, v, r] = cluster.get(g);
      const [x, y, z] = worldOf(F, u, v, heightAt(F, u, v) + r);
      const gx = dd.gp[3 * g], gy = dd.gp[3 * g + 1], gz = dd.gp[3 * g + 2];
      const px = gx + (x - gx) * w, py = gy + (y - gy) * w, pz = gz + (z - gz) * w;
      for (let j = dd.gOff[g]; j < dd.gOff[g + 1]; j++) pos.setXYZ(dd.gItems[j], px, py, pz);
    }
  };
  const smooth = (t) => t * t * (3 - 2 * t);
  const weight1 = (g) => (dist[g] === 0 ? 1 : smooth(1 - dist[g] / (B + 1)));
  // Thin: the bump had more surface than its footprint — merge the crowded points to the spacing around
  let cluster = null, merged = 0;
  if (settings.vselThin) {
    const lens = [];
    for (let i = 0; i < lay.ids.length && lens.length < 20000; i++) {
      const g = lay.ids[i];
      if (dist[g] !== 0) continue;
      for (let j = A.off[g]; j < A.off[g + 1]; j++) { const kk = lay.k[A.adj[j]]; if (kk > i) lens.push(Math.hypot(lay.L[3 * i] - lay.L[3 * kk], lay.L[3 * i + 1] - lay.L[3 * kk + 1])); }
    }
    lens.sort((a, b) => a - b);
    const med = lens[lens.length >> 1] || spacing;
    if (med < spacing * 0.7) {
      const rad = spacing * 0.6, grid = new Map(), clusters = [];
      for (let i = 0; i < lay.ids.length; i++) {
        const g = lay.ids[i];
        if (dist[g] !== 0) continue;
        const u = lay.L[3 * i], v = lay.L[3 * i + 1], cx = Math.floor(u / rad), cy = Math.floor(v / rad);
        let found = null;
        for (let a = -1; a <= 1 && !found; a++) for (let b = -1; b <= 1 && !found; b++) {
          for (const c of grid.get(`${cx + a},${cy + b}`) || []) if ((c.u - u) ** 2 + (c.v - v) ** 2 <= rad * rad) { found = c; break; }
        }
        if (found) { found.items.push(i); continue; }
        const c = { u, v, items: [i] };
        clusters.push(c);
        const key = `${cx},${cy}`;
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(c);
      }
      cluster = new Map();
      for (const c of clusters) {
        if (c.items.length < 2) continue;
        let u = 0, v = 0, r = 0;
        for (const i of c.items) { u += lay.L[3 * i]; v += lay.L[3 * i + 1]; r += lay.L[3 * i + 2]; }
        const m = [u / c.items.length, v / c.items.length, r / c.items.length];
        for (const i of c.items) cluster.set(lay.ids[i], m);
        merged += c.items.length - 1;
      }
      if (!merged) cluster = null;
    }
  }
  place(d, lay, weight1, cluster);
  pos.needsUpdate = true;
  const orphanG = new Uint8Array(d.ng);
  for (const g of lay.orphans) orphanG[g] = 1;
  const same = (a, b) => pos.getX(a) === pos.getX(b) && pos.getY(a) === pos.getY(b) && pos.getZ(a) === pos.getZ(b);
  removed += vs.compact(geom, (a, b, c) => !(orphanG[d.gid[a]] || orphanG[d.gid[b]] || orphanG[d.gid[c]] || same(a, b) || same(b, c) || same(a, c)));
  geometryEdited(geom);

  // pass 2 (after Thin): lay the merged points out again on the new triangles
  if (cluster) {
    d = vs.data();
    A = adjacency(d, geom);
    const core = new Uint8Array(d.ng);
    for (const v of coreVerts) if (d.used[d.gid[v]]) core[d.gid[v]] = 1;
    const dist2 = rings(d, A, core, 1);
    const reg2 = new Uint8Array(d.ng), fix2 = new Uint8Array(d.ng);
    for (let g = 0; g < d.ng; g++) { if (dist2[g] === 0) reg2[g] = 1; else if (dist2[g] === 1) fix2[g] = 1; }
    const lay2 = layout(d, A, F, reg2, fix2);
    place(d, lay2, () => 1, null);
    pos.needsUpdate = true;
    const orph2 = new Uint8Array(d.ng);
    for (const g of lay2.orphans) orph2[g] = 1;
    removed += vs.compact(geom, (a, b, c) => !(orph2[d.gid[a]] || orph2[d.gid[b]] || orph2[d.gid[c]] || same(a, b) || same(b, c) || same(a, c)));
    geometryEdited(geom);
  }
  // triangles still facing the other way (folded parts of an overhang): gone
  {
    const inR = new Uint8Array(pos.count);
    for (const v of regionVerts) inR[v] = 1;
    const n = F.n, va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
    removed += vs.compact(geom, (a, b, c) => {
      if (!inR[a] && !inR[b] && !inR[c]) return true;
      va.fromBufferAttribute(pos, a); vb.fromBufferAttribute(pos, b); vc.fromBufferAttribute(pos, c);
      vb.sub(va); vc.sub(va);
      return vb.cross(vc).dot(n) > 0;
    });
  }
  vs.changed(geom);
  vs.smoothNormals(geom, new Set(touch));

  // Texture: repaint the patch with the ground next to it
  let undoTex = null;
  if (settings.vselTex && geom.attributes.uv && app.painter) {
    try { undoTex = fillTexture(vs, mesh, F, regionVerts); } catch (e) { console.warn('flatten texture', e); }
  }
  const label = 'Flatten';
  const undo = (quiet) => {
    const after = vs.snapshot(geom, snap.verts);
    const selAfter = vs.mesh?.geometry === geom && vs.sel ? vs.selectedVerts(vs.data()) : [];
    const redoTex = undoTex ? undoTex() : null;
    vs.restore(geom, snap);
    if (vs.mesh?.geometry === geom) vs.selectVerts(verts);
    if (!quiet) app.toast(`${label} undone`, '', 1000);
    return () => {
      vs.restore(geom, after);
      if (redoTex) redoTex();
      if (vs.mesh?.geometry === geom) vs.selectVerts(selAfter);
      app.toast(`${label} redone`, '', 1000);
      return undo;
    };
  };
  const entry = { undo };
  app.pushUndo(entry);
  vs.lastWeld = null;
  vs.selectVerts(coreVerts);
  const parts = [`Flattened ${regionVerts.length.toLocaleString()} vertices`];
  if (merged) parts.push(`thinned ${merged.toLocaleString()} points`);
  if (removed) parts.push(`−${removed.toLocaleString()} triangles`);
  if (undoTex) parts.push('texture from around');
  app.toast(`${parts.join(' · ')} · ⌘Z undoes`, '', 2500);
  return { ms: performance.now() - t0, removed, merged };
}

/** Repaint the triangles of the patch with the texture of the ground beside it: the side whose surface lies
 *  closest to the fitted one (and isn't the patch itself) is cloned over. */
function fillTexture(vs, mesh, F, regionVerts) {
  const d = vs.data(), geom = d.geom, painter = vs.app.painter;
  const inR = new Uint8Array(geom.attributes.position.count);
  for (const v of regionVerts) inR[v] = 1;
  // the bvh first: building it reorders the triangles (face numbers below must stay valid)
  if (!geom.userData.paintBvh) geom.userData.paintBvh = new MeshBVH(geom, { maxLeafSize: 16 });
  const I = geom.index.array, nI = geom.index.count, faces = [];
  for (let i = 0; i + 2 < nI; i += 3) if (inR[I[i]] || inR[I[i + 1]] || inR[I[i + 2]]) faces.push(i / 3);
  if (!faces.length) return null;
  // patch centre and radius along the surface
  const P = d.P;
  let cu = 0, cv = 0, n = 0;
  const pts = [];
  for (const v of regionVerts) { const l = localOf(F, P[3 * v], P[3 * v + 1], P[3 * v + 2]); cu += l[0]; cv += l[1]; n++; if (pts.length < 400) pts.push(v); }
  cu /= n; cv /= n;
  let rad = 0;
  for (const v of regionVerts) { const l = localOf(F, P[3 * v], P[3 * v + 1], P[3 * v + 2]); rad = Math.max(rad, Math.hypot(l[0] - cu, l[1] - cv)); }
  if (!(rad > 0)) return null;
  const bvh = geom.userData.paintBvh, hit = { point: new THREE.Vector3() }, q = new THREE.Vector3();
  const L = rad * 2.2, step = Math.max(1, Math.floor(pts.length / 60));
  let best = null;
  for (let a = 0; a < 12; a++) {
    const th = (a / 12) * Math.PI * 2;
    const dx = Math.cos(th) * F.t1.x + Math.sin(th) * F.t2.x, dy = Math.cos(th) * F.t1.y + Math.sin(th) * F.t2.y, dz = Math.cos(th) * F.t1.z + Math.sin(th) * F.t2.z;
    let score = 0, m = 0;
    for (let i = 0; i < pts.length; i += step) {
      const v = pts[i];
      q.set(P[3 * v] + dx * L, P[3 * v + 1] + dy * L, P[3 * v + 2] + dz * L);
      const r = bvh.closestPointToPoint(q, hit, 0, L);
      m++;
      if (!r) { score += 3; continue; }
      const f = r.faceIndex;
      const inPatch = inR[I[3 * f]] || inR[I[3 * f + 1]] || inR[I[3 * f + 2]];
      score += r.distance / rad + (inPatch ? 3 : 0);
    }
    score /= m;
    if (!best || score < best.score) best = { score, dir: new THREE.Vector3(dx, dy, dz) };
  }
  if (!best || best.score > 1.5) return null; // no ground like it nearby
  mesh.updateWorldMatrix(true, false);
  const mw = mesh.matrixWorld;
  const shift = best.dir.clone().multiplyScalar(L).applyMatrix3(new THREE.Matrix3().setFromMatrix4(mw));
  const offset = shift.clone().negate(); // destination − source
  const centre = new THREE.Vector3(...worldOf(F, cu, cv, heightAt(F, cu, cv))).applyMatrix4(mw);
  return painter.fillPatch(mesh, faces, offset, centre, L * (mw.getMaxScaleOnAxis() || 1) * 1.2);
}

/** Auto-mark: inside a rough selection, keep only what sticks out of the surface around it (and what lies under
 *  an overhang), grown by two rings so its foot goes too. */
export function autoMark(vs) {
  vs.syncMesh();
  const d = vs.data(), app = vs.app;
  if (!d || !vs.count) { app.toast('Lasso roughly around the bump first, then Auto-mark', '', 2000); return; }
  const geom = d.geom, A = adjacency(d, geom);
  vs.sel = fillEnclosed(d, A, vs.sel);
  const dist = rings(d, A, vs.sel, 4);
  const inFit = new Uint8Array(d.ng);
  let nFit = 0;
  for (let g = 0; g < d.ng; g++) if (dist[g] >= 1 && d.used[g]) { inFit[g] = 1; nFit++; }
  const F = nFit >= 8 ? fitSurface(d, geom, inFit) : null;
  if (!F) { app.toast('Auto-mark needs mesh all around the selection', 'warn', 2000); return; }
  const P = d.gp, res = (g) => { const l = localOf(F, P[3 * g], P[3 * g + 1], P[3 * g + 2]); return l[2] - heightAt(F, l[0], l[1]); };
  // the ground's roughness, robustly (posts or walls in the ring don't count): 1.48 × the median deviation
  const devs = [];
  for (let g = 0; g < d.ng; g++) if (inFit[g]) devs.push(Math.abs(res(g)));
  devs.sort((a, b) => a - b);
  const sigma = 1.48 * devs[devs.length >> 1], thr = Math.max(3 * sigma, 1.5 * d.edge);
  const seed = new Uint8Array(d.ng);
  let nSeed = 0, top = 0;
  for (let g = 0; g < d.ng; g++) if (vs.sel[g]) { const r = res(g); if (Math.abs(r) > thr) { seed[g] = 1; nSeed++; top = Math.max(top, r); } }
  // under an overhang: something of the mesh right above the point (along the surface normal)
  if (top > 0) {
    if (!geom.userData.paintBvh) geom.userData.paintBvh = new MeshBVH(geom, { maxLeafSize: 16 });
    const bvh = geom.userData.paintBvh, ray = new THREE.Ray(new THREE.Vector3(), F.n.clone());
    for (let g = 0; g < d.ng; g++) {
      if (!vs.sel[g] || seed[g]) continue;
      ray.origin.set(P[3 * g], P[3 * g + 1], P[3 * g + 2]).addScaledVector(F.n, d.edge * 0.3);
      if (bvh.raycastFirst(ray, THREE.DoubleSide, 0, top * 1.5)) { seed[g] = 1; nSeed++; }
    }
  }
  // specks of rough ground (grass, noise) are not the bump: keep the connected parts at least ⅕ of the biggest
  if (nSeed) {
    const comp = new Int32Array(d.ng).fill(-1), sizes = [];
    for (let g0 = 0; g0 < d.ng; g0++) {
      if (!seed[g0] || comp[g0] >= 0) continue;
      const id = sizes.length, stack = [g0];
      comp[g0] = id;
      let n = 0;
      while (stack.length) { const g = stack.pop(); n++; for (let i = A.off[g]; i < A.off[g + 1]; i++) { const x = A.adj[i]; if (seed[x] && comp[x] < 0) { comp[x] = id; stack.push(x); } } }
      sizes.push(n);
    }
    const big = Math.max(...sizes);
    nSeed = 0;
    for (let g = 0; g < d.ng; g++) if (seed[g]) { if (sizes[comp[g]] * 5 >= big && sizes[comp[g]] >= 3) nSeed++; else seed[g] = 0; }
  }
  if (!nSeed) { app.toast('Nothing sticks out here — the selection already follows the surface around it', '', 2500); return; }
  const grown = rings(d, A, seed, 2);
  vs.sel = new Uint8Array(d.ng);
  for (let g = 0; g < d.ng; g++) if (grown[g] >= 0 && d.used[g]) vs.sel[g] = 1;
  vs.lastWeld = null;
  vs.recount();
  app.toast(`Marked ${vs.count.toLocaleString()} points that stick out (over ${fmt(thr, vs)}) — Flatten removes them`, '', 2500);
}

function fmt(v, vs) {
  const m = v * (vs.mesh.matrixWorld.getMaxScaleOnAxis() || 1);
  return m < 0.01 ? `${(m * 1000).toFixed(1)} mm` : m < 1 ? `${(m * 100).toFixed(1)} cm` : `${m.toFixed(2)} m`;
}
