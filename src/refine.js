// Refine brush (Simplify's opposite, Shift+drag with the Simplify tool): add detail where you brush. Each dab
// splits the long edges inside the brush at their middle (longest first, so triangles stay well shaped) until they
// are no longer than the target spacing. The triangle on the other side of a split edge is split too, so the mesh
// stays closed. Nothing moves: the surface keeps its shape, new points take the average of their edge's two ends
// (texture coordinates, colours, normals), and a texture seam stays a seam (each side gets its own new point).
// Working copies of the geometry live here during a stroke; write() puts them into the geometry.

const KEY = 67108864; // 2^26: edge key = a * KEY + b (welded vertex ids)
const ek = (a, b) => (a < b ? a * KEY + b : b * KEY + a);

/** One Refine stroke on a mesh's geometry (indexed). T: the target edge length (mesh units). */
export class RefineStroke {
  constructor(geom, T) {
    this.geom = geom; this.T = T; this.splits = 0;
    const idx = geom.index, n = idx.count;
    this.F = Array.from(idx.array.subarray(0, n));
    this.nf0 = n / 3;
    this.attrs = Object.entries(geom.attributes).map(([name, a]) => {
      const s = a.itemSize, cnt = a.count, arr = new Array(cnt * s);
      if (a.isInterleavedBufferAttribute) { for (let v = 0; v < cnt; v++) for (let c = 0; c < s; c++) arr[v * s + c] = a.getComponent(v, c); }
      else for (let i = 0; i < cnt * s; i++) arr[i] = a.array[i];
      return { name, s, arr, ctor: a.array.constructor, normalized: a.normalized };
    });
    this.pos = this.attrs.find((a) => a.name === 'position').arr;
    this.nrm = this.attrs.find((a) => a.name === 'normal')?.arr || null;
    // material of each triangle (from the groups)
    this.mat = new Array(this.nf0).fill(0);
    this.hadGroups = geom.groups.length > 0;
    for (const g of geom.groups) for (let f = Math.floor(g.start / 3); f < Math.min(this.nf0, Math.floor((g.start + g.count) / 3)); f++) this.mat[f] = g.materialIndex;
    // welded ids: copies of a point on a texture seam share one id, so the seam is no border
    const nv = this.pos.length / 3, map = new Map();
    this.wid = new Array(nv);
    for (let v = 0; v < nv; v++) {
      const k = `${this.pos[3 * v]},${this.pos[3 * v + 1]},${this.pos[3 * v + 2]}`;
      let g = map.get(k);
      if (g === undefined) { g = map.size; map.set(k, g); }
      this.wid[v] = g;
    }
    this.nw = map.size;
    this.edges = new Map(); // welded edge → triangles on it
    for (let f = 0; f < this.nf0; f++) for (let c = 0; c < 3; c++) this.addEdge(this.F[3 * f + c], this.F[3 * f + (c + 1) % 3], f);
    this.mid = new Map();   // vertex pair → its new middle vertex
    this.midW = new Map();  // welded edge → the welded id of its middle
    this.cut = new Map();   // original triangles that were split → their corners (to drop the quads they made)
  }

  addEdge(a, b, f) { const k = ek(this.wid[a], this.wid[b]); let s = this.edges.get(k); if (!s) this.edges.set(k, (s = new Set())); s.add(f); }
  delEdge(a, b, f) { const s = this.edges.get(ek(this.wid[a], this.wid[b])); if (s) s.delete(f); }
  len(a, b) { const P = this.pos; return Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]); }

  /** The new vertex halfway along a → b (all attributes averaged; the normal kept unit length). */
  middle(a, b) {
    const key = a < b ? a * KEY + b : b * KEY + a;
    let m = this.mid.get(key);
    if (m !== undefined) return m;
    m = this.wid.length;
    for (const at of this.attrs) for (let c = 0; c < at.s; c++) at.arr.push((at.arr[a * at.s + c] + at.arr[b * at.s + c]) / 2);
    if (this.nrm) {
      const x = this.nrm[3 * m], y = this.nrm[3 * m + 1], z = this.nrm[3 * m + 2], l = Math.hypot(x, y, z);
      if (l > 1e-12) { this.nrm[3 * m] = x / l; this.nrm[3 * m + 1] = y / l; this.nrm[3 * m + 2] = z / l; }
    }
    const wk = ek(this.wid[a], this.wid[b]);
    let w = this.midW.get(wk);
    if (w === undefined) { w = this.nw++; this.midW.set(wk, w); }
    this.wid.push(w);
    this.mid.set(key, m);
    return m;
  }

  /** Split the welded edge under vertices a, b: every triangle on it becomes two. Returns the new triangles. */
  split(a, b, region) {
    const wa = this.wid[a], wb = this.wid[b], key = ek(wa, wb), on = this.edges.get(key);
    if (!on || !on.size) return 0;
    const F = this.F;
    let made = 0;
    for (const f of [...on]) {
      const c = [F[3 * f], F[3 * f + 1], F[3 * f + 2]];
      // the corner whose next corner is the other end (keeps the winding)
      let i = -1;
      for (let k = 0; k < 3; k++) {
        const x = this.wid[c[k]], y = this.wid[c[(k + 1) % 3]];
        if ((x === wa && y === wb) || (x === wb && y === wa)) { i = k; break; }
      }
      if (i < 0) continue;
      const p = c[i], q = c[(i + 1) % 3], r = c[(i + 2) % 3];
      if (f < this.nf0 && !this.cut.has(f)) this.cut.set(f, c);
      const m = this.middle(p, q), g = F.length / 3;
      this.delEdge(q, r, f); this.delEdge(p, q, f);
      F[3 * f] = p; F[3 * f + 1] = m; F[3 * f + 2] = r;
      F.push(m, q, r);
      this.mat.push(this.mat[f]);
      this.addEdge(p, m, f); this.addEdge(m, r, f);
      this.addEdge(m, q, g); this.addEdge(q, r, g); this.addEdge(r, m, g);
      if (region?.has(f)) region.add(g);
      made++;
    }
    this.edges.delete(key);
    return made;
  }

  /** One dab: split the edges longer than the target in the triangles within R of c (mesh space). */
  dab(c, R) {
    const F = this.F, P = this.pos, R2 = R * R, T = this.T;
    const near = (v) => { const dx = P[3 * v] - c.x, dy = P[3 * v + 1] - c.y, dz = P[3 * v + 2] - c.z; return dx * dx + dy * dy + dz * dz <= R2; };
    const region = new Set();
    for (let f = 0; f < F.length / 3; f++) {
      const a = F[3 * f], b = F[3 * f + 1], d = F[3 * f + 2];
      if (near(a) || near(b) || near(d)) { region.add(f); continue; }
      const cx = (P[3 * a] + P[3 * b] + P[3 * d]) / 3 - c.x, cy = (P[3 * a + 1] + P[3 * b + 1] + P[3 * d + 1]) / 3 - c.y, cz = (P[3 * a + 2] + P[3 * b + 2] + P[3 * d + 2]) / 3 - c.z;
      if (cx * cx + cy * cy + cz * cz <= R2) region.add(f);
    }
    let done = 0;
    for (let pass = 0; pass < 12 && done < 4000; pass++) {
      const cand = [];
      for (const f of region) {
        let best = 0, bi = -1;
        for (let k = 0; k < 3; k++) { const L = this.len(F[3 * f + k], F[3 * f + (k + 1) % 3]); if (L > best) { best = L; bi = k; } }
        if (best > T * 1.2) cand.push([best, F[3 * f + bi], F[3 * f + (bi + 1) % 3]]);
      }
      if (!cand.length) break;
      cand.sort((x, y) => y[0] - x[0]);
      let n = 0;
      for (const [L, a, b] of cand) {
        if (Math.abs(this.len(a, b) - L) > 1e-12 * (1 + L) || !this.edges.get(ek(this.wid[a], this.wid[b]))?.size) continue; // split already
        n += this.split(a, b, region);
        if (done + n >= 4000) break;
      }
      done += n;
      if (!n) break;
    }
    this.splits += done;
    return done;
  }

  /** Put the working copies into the geometry (new buffers: they have grown). */
  write(THREE) {
    const g = this.geom, F = this.F, nf = F.length / 3, nv = this.wid.length;
    for (const at of this.attrs) g.setAttribute(at.name, new THREE.BufferAttribute(new at.ctor(at.arr), at.s, at.normalized));
    let order = null;
    if (this.hadGroups) { // triangles of one material together, in the order the materials first appear
      const mats = [...new Set(this.mat)];
      order = [];
      for (const m of mats) for (let f = 0; f < nf; f++) if (this.mat[f] === m) order.push(f);
    }
    const out = nv > 65535 ? new Uint32Array(nf * 3) : new Uint16Array(nf * 3);
    for (let i = 0; i < nf; i++) { const f = order ? order[i] : i; out[3 * i] = F[3 * f]; out[3 * i + 1] = F[3 * f + 1]; out[3 * i + 2] = F[3 * f + 2]; }
    g.setIndex(new THREE.BufferAttribute(out, 1));
    g.clearGroups();
    if (order) { let s = 0; while (s < nf) { const m = this.mat[order[s]]; let e = s; while (e < nf && this.mat[order[e]] === m) e++; g.addGroup(3 * s, 3 * (e - s), m); s = e; } }
    // quads and larger faces that a split went through show as triangles now
    if (this.cut.size) {
      const tris = [...this.cut.values()];
      const inside = (set) => tris.some((t) => set.has(t[0]) && set.has(t[1]) && set.has(t[2]));
      const q = g.userData.quads;
      if (q) { const nq = []; for (let i = 0; i < q.length; i += 4) { const s = new Set([q[i], q[i + 1], q[i + 2], q[i + 3]]); if (!inside(s)) nq.push(q[i], q[i + 1], q[i + 2], q[i + 3]); } g.userData.quads = nq; }
      const ng = g.userData.ngons;
      if (ng) { const out2 = []; for (let i = 0; i < ng.length;) { const k = ng[i], c = Array.from(ng.slice(i + 1, i + 1 + k)); if (!inside(new Set(c))) out2.push(k, ...c); i += k + 1; } g.userData.ngons = out2; }
    }
    g.computeBoundingSphere(); g.computeBoundingBox();
    delete g.userData.paintBvh;
  }
}
