// Holes (mesh edit): find the holes an edit opened in a surface and fill them with new triangles at the density
// of the mesh around them — the hole is cut into triangles (ear clipping), refined until its edges are as long as
// the ones around (edge splits, Delaunay flips, smoothing), raised to a smooth surface that meets its rim, and
// textured like a flattened patch (the ground beside it, cloned and healed into the rim).
import * as THREE from 'three';
import { settings } from './settings.js';
import { fillTexture } from './flatten.js';

/** Edges (by welded point) of the triangles that use a `local` point: key → { a, b, n } (a→b as in the last
 *  triangle that had it; for an open edge, n = 1, that is its own direction). */
function edgesNear(d, geom, local) {
  const I = geom.index.array, nI = geom.index.count, gid = d.gid, ng = d.ng, E = new Map();
  for (let i = 0; i + 2 < nI; i += 3) {
    const g0 = gid[I[i]], g1 = gid[I[i + 1]], g2 = gid[I[i + 2]];
    if (!local[g0] && !local[g1] && !local[g2]) continue;
    if (g0 === g1 || g1 === g2 || g0 === g2) continue;
    for (const [a, b] of [[g0, g1], [g1, g2], [g2, g0]]) {
      const key = a < b ? a * ng + b : b * ng + a;
      let e = E.get(key);
      if (!e) E.set(key, (e = { a, b, n: 0 }));
      e.n++; e.a = a; e.b = b;
    }
  }
  return E;
}

/** Vertices (by index) on an open edge (a border or a hole) near the local points — before an edit. */
export function openVerts(d, geom, local) {
  const out = new Uint8Array(geom.attributes.position.count);
  for (const e of edgesNear(d, geom, local).values()) {
    if (e.n !== 1) continue;
    for (const g of [e.a, e.b]) for (let j = d.gOff[g]; j < d.gOff[g + 1]; j++) out[d.gItems[j]] = 1;
  }
  return out;
}

/** Closed loops of open edges near the local points that weren't all open before (wasOpen, by vertex index):
 *  the holes. Each loop runs the way its fill triangles must (against the rim's triangles). */
export function findHoles(d, geom, local, wasOpen) {
  const E = edgesNear(d, geom, local);
  const next = new Map(); // b → [a…]: the fill runs b→a along an open edge a→b
  for (const e of E.values()) {
    if (e.n !== 1 || (!local[e.a] && !local[e.b])) continue;
    if (!next.has(e.b)) next.set(e.b, []);
    next.get(e.b).push(e.a);
  }
  const wasG = (g) => {
    for (let j = d.gOff[g]; j < d.gOff[g + 1]; j++) { const v = d.gItems[j]; if (v < wasOpen.length && wasOpen[v]) return true; }
    return false;
  };
  const loops = [];
  const take = (g) => { const l = next.get(g); return l && l.length ? l.pop() : -1; };
  for (const start of [...next.keys()]) {
    while (next.get(start).length) {
      const path = [start], at = new Map([[start, 0]]);
      let cur = start;
      for (let guard = 0; guard < 20000; guard++) {
        const nx = take(cur);
        if (nx < 0) break; // runs out: not a closed loop
        if (at.has(nx)) { // closes (a figure 8 gives two loops)
          const i = at.get(nx), loop = path.slice(i);
          for (const g of loop) at.delete(g);
          path.length = i + 1; at.set(nx, i);
          // a hole: mostly new edges (a loop along an old border with a bay cut into it is no hole)
          if (loop.length >= 3) {
            let old = 0;
            for (let k = 0; k < loop.length; k++) if (wasG(loop[k]) && wasG(loop[(k + 1) % loop.length])) old++;
            if (old <= loop.length * 0.25) loops.push(loop);
          }
          cur = nx;
          if (i === 0 && !(next.get(start) || []).length) break;
          continue;
        }
        at.set(nx, path.length); path.push(nx); cur = nx;
      }
    }
  }
  return loops.filter((l) => l.length <= 5000);
}

/** The holes as line segments (for an outline in the view), in the mesh's own coordinates. */
export function holeOutline(d, loops) {
  const arr = [];
  for (const l of loops) for (let i = 0; i < l.length; i++) {
    const a = l[i], b = l[(i + 1) % l.length];
    arr.push(d.gp[3 * a], d.gp[3 * a + 1], d.gp[3 * a + 2], d.gp[3 * b], d.gp[3 * b + 1], d.gp[3 * b + 2]);
  }
  return new Float32Array(arr);
}

/** Fill the holes (loops from findHoles on the current geometry). F: the flattened surface (for the texture),
 *  or null. Returns { tris, undo } or null. */
export function fillHoles(vs, loops, F) {
  const d = vs.data(), geom = d.geom, app = vs.app;
  if (!d || !loops.length) return null;
  const P = d.gp;
  const local = new Uint8Array(d.ng);
  for (const l of loops) for (const g of l) local[g] = 1;
  // the density around: the median edge of the triangles at the rims
  const lens = [];
  for (const e of edgesNear(d, geom, local).values()) if (e.n >= 2) lens.push(Math.hypot(P[3 * e.a] - P[3 * e.b], P[3 * e.a + 1] - P[3 * e.b + 1], P[3 * e.a + 2] - P[3 * e.b + 2]));
  lens.sort((a, b) => a - b);
  const s = lens.length ? lens[lens.length >> 1] : d.edge;
  // each hole → points (3D) and triangles (by its own point numbers; the rim first)
  const parts = [];
  for (const loop of loops) {
    const part = triangulate(loop.map((g) => [P[3 * g], P[3 * g + 1], P[3 * g + 2]]), s);
    if (part) { part.loop = loop; parts.push(part); }
  }
  if (!parts.length) return null;
  // undo state: the rim's vertices (their normals change) and the index
  const rim = [];
  for (const p of parts) for (const g of p.loop) for (let j = d.gOff[g]; j < d.gOff[g + 1]; j++) rim.push(d.gItems[j]);
  const snap = vs.snapshot(geom, rim);
  // new vertices (the rim's too: the fill gets texture coordinates of its own), copied from a rim vertex
  const src = [], xyz = [];
  for (const p of parts) {
    p.base = src.length;
    for (let i = 0; i < p.pts.length; i++) {
      const g = p.loop[i < p.loop.length ? i : p.near[i]];
      src.push(d.gItems[d.gOff[g]]);
      xyz.push(p.pts[i]);
    }
  }
  const n0 = geom.attributes.position.count, K = src.length;
  for (const name of Object.keys(geom.attributes)) {
    const a = geom.attributes[name];
    if (a.count !== n0) continue;
    const sz = a.itemSize, Ctor = a.isInterleavedBufferAttribute ? Float32Array : a.array.constructor;
    const arr = new Ctor((n0 + K) * sz);
    if (!a.isInterleavedBufferAttribute) arr.set(a.array.subarray(0, n0 * sz));
    else for (let v = 0; v < n0; v++) for (let q = 0; q < sz; q++) arr[v * sz + q] = a.getComponent(v, q);
    for (let k = 0; k < K; k++) for (let q = 0; q < sz; q++) arr[(n0 + k) * sz + q] = a.getComponent(src[k], q);
    const na = new THREE.BufferAttribute(arr, sz, a.normalized);
    na.name = a.name;
    if (name === 'position') for (let k = 0; k < K; k++) na.setXYZ(n0 + k, ...xyz[k]);
    geom.setAttribute(name, na);
  }
  // the triangles go at the end of the index (a bigger one when they don't fit)
  const tris = [];
  for (const p of parts) for (const [a, b, c] of p.tris) tris.push(n0 + p.base + a, n0 + p.base + b, n0 + p.base + c);
  const idx = geom.index, cnt = idx.count, need = cnt + tris.length;
  if (need > idx.array.length || (n0 + K > 65535 && !(idx.array instanceof Uint32Array))) {
    const Ctor = n0 + K > 65535 || idx.array instanceof Uint32Array ? Uint32Array : Uint16Array;
    const arr = new Ctor(Math.max(need, idx.array.length));
    arr.set(idx.array);
    const ni = new THREE.BufferAttribute(arr, 1);
    geom.setIndex(ni);
  }
  const J = geom.index.array;
  J.set(tris, cnt);
  geom.index.count = need; geom.index.needsUpdate = true;
  // drawn with the material of the rim (a group of their own when the mesh has groups)
  if (geom.groups.length) {
    let mi = geom.groups[0].materialIndex;
    for (const g of geom.groups) if (g.count) { mi = g.materialIndex; break; }
    geom.addGroup(cnt, tris.length, mi);
  }
  vs.changed(geom);
  const newVerts = [];
  for (let k = 0; k < K; k++) newVerts.push(n0 + k);
  vs.smoothNormals(geom, new Set([...newVerts, ...rim]));
  // texture: like a flattened patch
  // (holes far apart: a chart each — one chart over all would be mostly empty space)
  let undoTex = null;
  if (settings.vselTex && geom.attributes.uv && app.painter) {
    const box = (p) => { const b = new THREE.Box3(); for (const q of p.pts) b.expandByPoint(new THREE.Vector3(...q)); return b; };
    const clusters = [];
    for (const p of parts) {
      const b = box(p), r = b.getSize(new THREE.Vector3()).length();
      const near = clusters.find((c) => c.box.distanceToPoint(b.getCenter(new THREE.Vector3())) <= Math.max(r, c.r) * 1.5);
      if (near) { near.parts.push(p); near.box.union(b); near.r = near.box.getSize(new THREE.Vector3()).length(); } else clusters.push({ parts: [p], box: b, r });
    }
    const undos = [];
    for (const c of clusters) {
      const nrm = new THREE.Vector3(), cv = [], cx = [];
      for (const p of c.parts) {
        nrm.add(newell(p.pts.slice(0, p.loop.length)));
        for (let i = 0; i < p.pts.length; i++) { cv.push(n0 + p.base + i); cx.push(p.pts[i]); }
      }
      const FF = F && clusters.length === 1 ? F : planeOf(cx, nrm);
      try { const u = fillTexture(vs, vs.mesh, FF, cv); if (u) undos.push(u); } catch (e) { console.warn('hole texture', e); }
    }
    // undo the charts last-first, redo them first-first
    if (undos.length) {
      undoTex = () => { const redos = undos.slice().reverse().map((f) => f()).reverse(); const redo = () => { const u2 = redos.map((f) => f()); undos.splice(0, undos.length, ...u2); return undoTex; }; return redo; };
    }
  }
  const undo = (quiet) => {
    const after = vs.snapshot(geom, rim);
    const redoTex = undoTex ? undoTex() : null;
    vs.restore(geom, snap);
    if (!quiet) app.toast('Fill holes undone', '', 1000);
    return () => {
      vs.restore(geom, after);
      if (redoTex) redoTex();
      app.toast('Fill holes redone', '', 1000);
      return undo;
    };
  };
  app.pushUndo({ undo });
  return { tris: tris.length / 3, holes: parts.length, textured: !!undoTex };
}

/** A plane through points with the rims' normal (for the texture's chart when there is no flattened surface). */
function planeOf(xyz, normal) {
  const c = new THREE.Vector3();
  for (const p of xyz) c.add(new THREE.Vector3(...p));
  c.divideScalar(xyz.length);
  const n = normal.clone().normalize();
  const t1 = new THREE.Vector3(1, 0, 0);
  if (Math.abs(n.x) > 0.9) t1.set(0, 1, 0);
  t1.sub(n.clone().multiplyScalar(t1.dot(n))).normalize();
  const t2 = n.clone().cross(t1);
  return { c, n, t1, t2, s: 1, q: [0, 0, 0, 0, 0, 0] };
}

/** Newell's normal of a closed polygon: its direction follows the loop's turn. */
function newell(pts) {
  const n = new THREE.Vector3();
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0, z0] = pts[i], [x1, y1, z1] = pts[(i + 1) % pts.length];
    n.x += (y0 - y1) * (z0 + z1); n.y += (z0 - z1) * (x0 + x1); n.z += (x0 - x1) * (y0 + y1);
  }
  return n;
}

/** One hole: its rim (3D, in fill order) → { pts (3D; rim first), tris, near (rim point nearest each point) }. */
function triangulate(rim3, s) {
  const nB = rim3.length;
  const n = newell(rim3);
  if (n.lengthSq() < 1e-30) return null;
  n.normalize();
  const c = new THREE.Vector3();
  for (const p of rim3) c.add(new THREE.Vector3(...p));
  c.divideScalar(nB);
  const t1 = Math.abs(n.x) > 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  t1.sub(n.clone().multiplyScalar(t1.dot(n))).normalize();
  const t2 = n.clone().cross(t1);
  // 2D (counter-clockwise: the normal follows the loop) and the height above the plane
  const X = [], Y = [], H = [];
  for (const p of rim3) {
    const dx = p[0] - c.x, dy = p[1] - c.y, dz = p[2] - c.z;
    X.push(dx * t1.x + dy * t1.y + dz * t1.z); Y.push(dx * t2.x + dy * t2.y + dz * t2.z); H.push(dx * n.x + dy * n.y + dz * n.z);
  }
  const cross = (a, b, q) => (X[b] - X[a]) * (Y[q] - Y[a]) - (Y[b] - Y[a]) * (X[q] - X[a]);
  // ear clipping
  const tris = [], ring = [...Array(nB).keys()];
  let guard = 0;
  while (ring.length > 3 && guard++ < nB * nB) {
    let best = -1, bestQ = -Infinity;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[(i + ring.length - 1) % ring.length], b = ring[i], q = ring[(i + 1) % ring.length];
      const ar = cross(a, b, q);
      if (ar <= 1e-14) continue; // reflex
      let inside = false;
      for (const v of ring) {
        if (v === a || v === b || v === q) continue;
        if (cross(a, b, v) >= 0 && cross(b, q, v) >= 0 && cross(q, a, v) >= 0) { inside = true; break; }
      }
      if (inside) continue;
      // the best-shaped ear first (fewer slivers)
      const la = Math.hypot(X[b] - X[a], Y[b] - Y[a]), lb = Math.hypot(X[q] - X[b], Y[q] - Y[b]), lc = Math.hypot(X[a] - X[q], Y[a] - Y[q]);
      const qual = ar / (la * la + lb * lb + lc * lc);
      if (qual > bestQ) { bestQ = qual; best = i; }
    }
    if (best < 0) { // no clean ear (a folded rim): the most convex corner
      let m = -Infinity;
      for (let i = 0; i < ring.length; i++) { const a = ring[(i + ring.length - 1) % ring.length], b = ring[i], q = ring[(i + 1) % ring.length]; const ar = cross(a, b, q); if (ar > m) { m = ar; best = i; } }
    }
    const a = ring[(best + ring.length - 1) % ring.length], b = ring[best], q = ring[(best + 1) % ring.length];
    tris.push([a, b, q]);
    ring.splice(best, 1);
  }
  if (ring.length === 3) tris.push([ring[0], ring[1], ring[2]]);
  // refine to the density around: split long inner edges, flip to Delaunay, smooth the inner points
  const maxPts = 20000, lim = s * 1.35;
  const key = (a, b) => (a < b ? a * 1048576 + b : b * 1048576 + a);
  const edgeMap = () => {
    const m = new Map();
    tris.forEach((t, i) => { for (let k = 0; k < 3; k++) { const kk = key(t[k], t[(k + 1) % 3]); const l = m.get(kk); if (l) l.push(i); else m.set(kk, [i]); } });
    return m;
  };
  const rot = (t, a) => { const i = t.indexOf(a); return [t[i], t[(i + 1) % 3], t[(i + 2) % 3]]; };
  const flips = () => {
    for (let sweep = 0; sweep < 8; sweep++) {
      const m = edgeMap();
      let any = false;
      const done = new Set();
      for (const [kk, l] of m) {
        if (l.length !== 2 || done.has(l[0]) || done.has(l[1])) continue;
        const a = Math.floor(kk / 1048576), b = kk % 1048576;
        let A = tris[l[0]], Bt = tris[l[1]];
        // A has a→b, B has b→a
        let ta = rot(A, a);
        if (ta[1] !== b) { const tmp = A; A = Bt; Bt = tmp; ta = rot(A, a); if (ta[1] !== b) continue; }
        const tb = rot(Bt, b);
        if (tb[1] !== a) continue;
        const cc = ta[2], dd = tb[2];
        if (cc === dd) continue;
        // d inside the circumcircle of (a, b, c)?
        const ax = X[a] - X[dd], ay = Y[a] - Y[dd], bx = X[b] - X[dd], by = Y[b] - Y[dd], cx = X[cc] - X[dd], cy = Y[cc] - Y[dd];
        const det = (ax * ax + ay * ay) * (bx * cy - cx * by) - (bx * bx + by * by) * (ax * cy - cx * ay) + (cx * cx + cy * cy) * (ax * by - bx * ay);
        if (det <= 1e-18 * (s ** 4)) continue;
        if (cross(cc, a, dd) <= 0 || cross(dd, b, cc) <= 0) continue; // the quad isn't convex
        tris[l[0]] = [cc, a, dd]; tris[l[1]] = [dd, b, cc];
        done.add(l[0]); done.add(l[1]);
        any = true;
      }
      if (!any) break;
    }
  };
  flips();
  for (let pass = 0; pass < 24 && X.length < maxPts; pass++) {
    const m = edgeMap(), busy = new Set();
    const cand = [];
    for (const [kk, l] of m) {
      if (l.length !== 2) continue; // the rim stays as it is
      const a = Math.floor(kk / 1048576), b = kk % 1048576, len = Math.hypot(X[a] - X[b], Y[a] - Y[b]);
      if (len > lim) cand.push([len, a, b, l]);
    }
    if (!cand.length) break;
    cand.sort((p, q) => q[0] - p[0]);
    for (const [, a, b, l] of cand) {
      if (busy.has(l[0]) || busy.has(l[1])) continue;
      let A = tris[l[0]], Bt = tris[l[1]], ia = l[0], ib = l[1];
      let ta = rot(A, a);
      if (ta[1] !== b) { [A, Bt, ia, ib] = [Bt, A, ib, ia]; ta = rot(A, a); if (ta[1] !== b) continue; }
      const tb = rot(Bt, b);
      const m2 = X.length;
      X.push((X[a] + X[b]) / 2); Y.push((Y[a] + Y[b]) / 2); H.push((H[a] + H[b]) / 2);
      tris[ia] = [a, m2, ta[2]]; tris.push([m2, b, ta[2]]);
      tris[ib] = [b, m2, tb[2]]; tris.push([m2, a, tb[2]]);
      busy.add(ia); busy.add(ib); busy.add(tris.length - 1); busy.add(tris.length - 2);
    }
    flips();
    smooth(X, Y, tris, nB, 2, cross);
  }
  flips();
  // heights: a smooth membrane that meets the rim
  const nP = X.length;
  const nbr = Array.from({ length: nP }, () => new Set());
  for (const [a, b, q] of tris) { nbr[a].add(b).add(q); nbr[b].add(a).add(q); nbr[q].add(a).add(b); }
  for (let i = nB; i < nP; i++) H[i] = 0;
  for (let it = 0; it < 300; it++) for (let i = nB; i < nP; i++) { let sum = 0; for (const j of nbr[i]) sum += H[j]; if (nbr[i].size) H[i] = sum / nbr[i].size; }
  // the rim point nearest each inner point (its other attributes are copied from there)
  const near = new Int32Array(nP);
  for (let i = 0; i < nB; i++) near[i] = i;
  for (let i = nB; i < nP; i++) { let bi = 0, bd = Infinity; for (let j = 0; j < nB; j++) { const dd = (X[i] - X[j]) ** 2 + (Y[i] - Y[j]) ** 2; if (dd < bd) { bd = dd; bi = j; } } near[i] = bi; }
  const pts = [];
  for (let i = 0; i < nP; i++) pts.push(i < nB ? rim3[i] : [c.x + X[i] * t1.x + Y[i] * t2.x + H[i] * n.x, c.y + X[i] * t1.y + Y[i] * t2.y + H[i] * n.y, c.z + X[i] * t1.z + Y[i] * t2.z + H[i] * n.z]);
  return { pts, tris, near };
}

/** Move inner points to the middle of their neighbours (only where no triangle turns over). */
function smooth(X, Y, tris, nB, iters, cross) {
  const nP = X.length, nbr = Array.from({ length: nP }, () => new Set()), of = Array.from({ length: nP }, () => []);
  tris.forEach((t, i) => { for (let k = 0; k < 3; k++) { nbr[t[k]].add(t[(k + 1) % 3]).add(t[(k + 2) % 3]); of[t[k]].push(i); } });
  for (let it = 0; it < iters; it++) {
    for (let i = nB; i < nP; i++) {
      if (!nbr[i].size) continue;
      let sx = 0, sy = 0;
      for (const j of nbr[i]) { sx += X[j]; sy += Y[j]; }
      const ox = X[i], oy = Y[i];
      X[i] = sx / nbr[i].size; Y[i] = sy / nbr[i].size;
      if (of[i].some((t) => cross(tris[t][0], tris[t][1], tris[t][2]) <= 0)) { X[i] = ox; Y[i] = oy; }
    }
  }
}
