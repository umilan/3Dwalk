// Add (toolbar): 3D primitives, standing on their base (pivot at the bottom centre). Each one is parametric: its
// sizes, segments, bevel and faces (quads or triangles) live in userData.primParams and the Selection panel's
// "Parametric shape" section rebuilds the mesh from them. The mesh is triangles (two per quad); the quads are
// listed in geometry.userData.quads (4 corners each, in winding order — independent of the index order, which a
// BVH may shuffle), so the wireframes and mesh edit can show quads and OBJ export can write real quads.
import * as THREE from 'three';

/** [kind, label, icon] — the order of the Add menu. */
export const PRIMITIVES = [
  ['cube', 'Cube', 'primCube'],
  ['sphere', 'Sphere', 'primSphere'],
  ['cylinder', 'Cylinder', 'primCylinder'],
  ['cone', 'Cone', 'primCone'],
  ['pyramid', 'Pyramid', 'primPyramid'],
  ['torus', 'Torus', 'primTorus'],
  ['capsule', 'Capsule', 'primCapsule'],
  ['plane', 'Plane', 'primPlane'],
];

/** The parameters of each kind, with their defaults (lengths in metres). */
export const PRIM_DEFAULTS = {
  cube: { w: 1, h: 1, d: 1, sx: 3, sy: 3, sz: 3, bevel: 0, bevelSeg: 3, faces: 'quads' },
  sphere: { dia: 1, type: 'uv', seg: 32, rings: 16, sub: 8, detail: 3 },
  cylinder: { dia: 1, h: 1, sides: 32, hseg: 3, bevel: 0, bevelSeg: 3, faces: 'quads' },
  cone: { dia: 1, top: 0, h: 1, sides: 32, hseg: 3, faces: 'quads' },
  pyramid: { w: 1, h: 1, sides: 4 },
  torus: { dia: 1, tube: 0.25, seg: 64, tubeSeg: 24, faces: 'quads' },
  capsule: { dia: 0.5, h: 1, sides: 32, capSeg: 8, hseg: 3, faces: 'quads' },
  plane: { shape: 'rect', orient: 'floor', w: 1, d: 1, sx: 3, sz: 3, dia: 1, sides: 32, rings: 3, faces: 'quads' },
};

/**
 * The fields of the Parametric shape section: [key, label, type, min, max, title, when]. type: 'len' (metres,
 * shown in the app's unit), 'int', or a list of [value, label] choices. `when` (optional): show the field only then.
 */
export const PRIM_FIELDS = {
  cube: [['w', 'Width', 'len', 0.001], ['h', 'Height', 'len', 0.001], ['d', 'Depth', 'len', 0.001],
    ['sx', 'Segments X', 'int', 2, 64, 'Divisions across the width'], ['sy', 'Segments Y', 'int', 2, 64, 'Divisions up the height'], ['sz', 'Segments Z', 'int', 2, 64, 'Divisions across the depth'],
    ['bevel', 'Bevel', 'len', 0, null, 'Radius of the rounded edges and corners (0 = sharp)'], ['bevelSeg', 'Bevel segments', 'int', 1, 16, 'How smooth the rounded edges are', (p) => p.bevel > 0]],
  sphere: [['dia', 'Diameter', 'len', 0.001], ['type', 'Type', [['uv', 'UV'], ['quad', 'Quad'], ['ico', 'Ico']], null, null, 'UV: rings and segments, like a globe (triangles at the poles) · Quad: a rounded cube, quads only, no poles · Ico: even triangles'],
    ['seg', 'Segments', 'int', 3, 256, 'Divisions around', (p) => p.type === 'uv'], ['rings', 'Rings', 'int', 2, 128, 'Divisions from pole to pole', (p) => p.type === 'uv'],
    ['sub', 'Subdivisions', 'int', 1, 64, 'Divisions of each side of the rounded cube', (p) => p.type === 'quad'], ['detail', 'Detail', 'int', 0, 7, 'Each step splits every triangle into four', (p) => p.type === 'ico']],
  cylinder: [['dia', 'Diameter', 'len', 0.001], ['h', 'Height', 'len', 0.001], ['sides', 'Sides', 'int', 3, 256, 'Divisions around'], ['hseg', 'Height segments', 'int', 2, 64],
    ['bevel', 'Bevel', 'len', 0, null, 'Radius of the rounded top and bottom edges (0 = sharp)'], ['bevelSeg', 'Bevel segments', 'int', 1, 16, 'How smooth the rounded edges are', (p) => p.bevel > 0]],
  cone: [['dia', 'Diameter', 'len', 0.001, null, 'At the base'], ['top', 'Top diameter', 'len', 0, null, '0 = a point; more cuts the cone off flat'], ['h', 'Height', 'len', 0.001], ['sides', 'Sides', 'int', 3, 256, 'Divisions around'], ['hseg', 'Height segments', 'int', 2, 64]],
  pyramid: [['w', 'Base', 'len', 0.001, null, 'Width of the base: twice the distance from its centre to a side'], ['h', 'Height', 'len', 0.001], ['sides', 'Sides', 'int', 3, 32, 'Sides of the base (4 = a square pyramid)']],
  torus: [['dia', 'Diameter', 'len', 0.001, null, 'Outside diameter'], ['tube', 'Thickness', 'len', 0.001, null, 'Diameter of the tube'], ['seg', 'Segments', 'int', 3, 256, 'Divisions around the ring'], ['tubeSeg', 'Tube segments', 'int', 3, 128, 'Divisions around the tube']],
  capsule: [['dia', 'Diameter', 'len', 0.001], ['h', 'Height', 'len', 0.001, null, 'Total height, with the rounded ends'], ['sides', 'Sides', 'int', 3, 256, 'Divisions around'], ['capSeg', 'Cap segments', 'int', 1, 64, 'Divisions of each rounded end'], ['hseg', 'Height segments', 'int', 2, 64]],
  plane: [['shape', 'Shape', [['rect', 'Rectangle'], ['disc', 'Disc']]], ['orient', 'Facing', [['floor', 'Floor'], ['wall', 'Wall']]],
    ['w', 'Width', 'len', 0.001], ['d', 'Depth', 'len', 0.001, null, 'Depth (lying) or height (standing as a wall)'], ['sx', 'Segments X', 'int', 2, 256], ['sz', 'Segments Z', 'int', 2, 256],
    ['dia', 'Diameter', 'len', 0.001], ['sides', 'Sides', 'int', 3, 256, 'Divisions around'], ['rings', 'Rings', 'int', 2, 64, 'Divisions from the centre out']],
};
// Segment counts start at 3 and never go below 2 (one segment gives nothing to edit). Shapes made before (their
// parameters have no v) keep what they were made with — 1 then.
const SEGS = { cube: ['sx', 'sy', 'sz'], cylinder: ['hseg'], cone: ['hseg'], capsule: ['hseg'], plane: ['sx', 'sz', 'rings'] };
const LEGACY = { cube: { sx: 1, sy: 1, sz: 1 }, cylinder: { hseg: 1 }, cone: { hseg: 1 }, capsule: { hseg: 1 }, plane: { sx: 1, sz: 1, rings: 1 } };
/** Kinds with the Quads / Triangles switch. */
export const primHasFaces = (kind) => 'faces' in (PRIM_DEFAULTS[kind] || {});

/** The parameters of a primitive: its own, defaults for anything missing, values kept in range. */
export function primParams(kind, p = {}) {
  const legacy = !!p && Object.keys(p).length > 0 && !p.v; // made before v0.290: 1 segment was the default
  const out = { ...PRIM_DEFAULTS[kind], ...(legacy ? LEGACY[kind] : null), ...p };
  if (legacy) delete out.v; else out.v = 2;
  for (const [k, , t, min, max] of PRIM_FIELDS[kind] || []) {
    if (t === 'int') out[k] = Math.round(THREE.MathUtils.clamp(+out[k] || 0, legacy && SEGS[kind]?.includes(k) ? 1 : min, max));
    else if (t === 'len') out[k] = Math.max(min ?? 0, +out[k] || 0);
    else if (Array.isArray(t) && !t.some((c) => c[0] === out[k])) out[k] = PRIM_DEFAULTS[kind][k];
  }
  if ('faces' in out && out.faces !== 'tris') out.faces = 'quads';
  return out;
}

// ------------------------------------------------------------------ building
/** Collects vertices, quads and triangles; turns every face to point outwards (along its vertex normals). */
class Builder {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.quads = []; this.tris = []; }
  v(x, y, z, nx, ny, nz, u, w) { this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.uv.push(u, w); return this.pos.length / 3 - 1; }
  quad(a, b, c, d) { this.quads.push(a, b, c, d); }
  tri(a, b, c) { this.tris.push(a, b, c); }
  /** Is a b c wound against its normals? */
  flipped(a, b, c) {
    const P = this.pos, N = this.nor;
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const sx = N[3 * a] + N[3 * b] + N[3 * c], sy = N[3 * a + 1] + N[3 * b + 1] + N[3 * c + 1], sz = N[3 * a + 2] + N[3 * b + 2] + N[3 * c + 2];
    return nx * sx + ny * sy + nz * sz < 0;
  }
  /**
   * Weld: coordinates snapped (so a point computed twice — at a seam, on two sides of an edge — is one point,
   * also for mesh edit, which joins copies with the same position), and vertices that are alike in everything
   * (position, normal, UV) shared. Hard edges keep a vertex per side (own normals), but those share the position.
   */
  weld() {
    const snap = (v, k) => (Math.round(v * k) / k) || 0; // || 0: no -0
    const P = this.pos, N = this.nor, U = this.uv, n = P.length / 3;
    for (let i = 0; i < P.length; i++) P[i] = snap(P[i], 1e7);
    const map = new Map(), remap = new Int32Array(n), pos = [], nor = [], uv = [];
    for (let i = 0; i < n; i++) {
      const k = `${P[3 * i]},${P[3 * i + 1]},${P[3 * i + 2]}|${snap(N[3 * i], 1e5)},${snap(N[3 * i + 1], 1e5)},${snap(N[3 * i + 2], 1e5)}|${snap(U[2 * i], 1e6)},${snap(U[2 * i + 1], 1e6)}`;
      let j = map.get(k);
      if (j === undefined) {
        j = pos.length / 3;
        map.set(k, j);
        pos.push(P[3 * i], P[3 * i + 1], P[3 * i + 2]); nor.push(N[3 * i], N[3 * i + 1], N[3 * i + 2]); uv.push(U[2 * i], U[2 * i + 1]);
      }
      remap[i] = j;
    }
    this.pos = pos; this.nor = nor; this.uv = uv;
    const quads = [], tris = [];
    for (let i = 0; i < this.quads.length; i += 4) { // a quad with two corners in one place is a triangle (or nothing)
      const q = this.quads.slice(i, i + 4).map((v) => remap[v]);
      const u = q.filter((v, k) => q.indexOf(v) === k);
      if (u.length === 4) quads.push(...q); else if (u.length === 3) tris.push(...u);
    }
    for (let i = 0; i < this.tris.length; i += 3) {
      const t = this.tris.slice(i, i + 3).map((v) => remap[v]);
      if (t[0] !== t[1] && t[1] !== t[2] && t[2] !== t[0]) tris.push(...t);
    }
    this.quads = quads; this.tris = tris;
  }
  geometry(triangles = false) {
    this.weld();
    const idx = [];
    for (let i = 0; i < this.quads.length; i += 4) {
      let [a, b, c, d] = this.quads.slice(i, i + 4);
      if (this.flipped(a, b, c) || this.flipped(a, c, d)) [b, d] = [d, b];
      if (triangles && (i / 4) % 2) idx.push(a, b, c, a, c, d); // Triangles: the diagonals alternate
      else idx.push(a, b, d, b, c, d);
    }
    const quads = [];
    if (!triangles) for (let i = 0; i < idx.length; i += 6) quads.push(idx[i], idx[i + 1], idx[i + 4], idx[i + 2]);
    for (let i = 0; i < this.tris.length; i += 3) {
      let [a, b, c] = this.tris.slice(i, i + 3);
      if (this.flipped(a, b, c)) [b, c] = [c, b];
      idx.push(a, b, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setIndex(idx);
    if (quads.length) g.userData.quads = quads;
    return g;
  }
  /** A grid of (nu+1) × (nv+1) vertices from at(i, j) → [x, y, z, nx, ny, nz]; quads between them. */
  grid(nu, nv, at) {
    const base = this.pos.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const q = at(i, j); this.v(q[0], q[1], q[2], q[3], q[4], q[5], i / nu, j / nv); }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = base + j * (nu + 1) + i;
      this.quad(a, a + 1, a + nu + 2, a + nu + 1);
    }
  }
  /** A surface of revolution around Y: profile points [r, y, nr, ny] turned `sides` times; triangles at a pole (r = 0). */
  lathe(profile, sides, v0 = 0, v1 = 1) {
    const base = this.pos.length / 3, n = profile.length;
    for (let j = 0; j < n; j++) {
      const [r, y, nr, ny] = profile[j];
      for (let i = 0; i <= sides; i++) {
        const t = (i / sides) * Math.PI * 2, s = Math.sin(t), c = Math.cos(t);
        this.v(r * s, y, r * c, nr * s, ny, nr * c, i / sides, v0 + (v1 - v0) * (n > 1 ? j / (n - 1) : 0));
      }
    }
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < sides; i++) {
      const a = base + j * (sides + 1) + i, b = a + 1, c = a + sides + 2, d = a + sides + 1;
      const r0 = profile[j][0], r1 = profile[j + 1][0];
      if (r0 < 1e-9 && r1 < 1e-9) continue;
      if (r0 < 1e-9) this.tri(a, c, d);
      else if (r1 < 1e-9) this.tri(a, b, c);
      else this.quad(a, b, c, d);
    }
  }
}

/** Coordinates from -h to h: `segs` even steps, plus `bs` steps of a bevel r at each end. */
function coords(h, segs, r, bs) {
  if (r <= 1e-9) return Array.from({ length: segs + 1 }, (_, i) => -h + (2 * h * i) / segs);
  const out = [];
  for (let i = 0; i <= bs; i++) out.push(-h + (r * i) / bs);
  const mid = 2 * (h - r);
  if (mid > 1e-9) for (let i = 1; i <= segs; i++) out.push(-h + r + (mid * i) / segs);
  for (let i = 1; i <= bs; i++) out.push(h - r + (r * i) / bs);
  return out;
}

/** A box (centred at the origin, half sizes H) with segments and rounded edges; `map` can bend each point instead. */
function box(B, H, seg, r, bs, map) {
  const C = H.map((h) => h - r); // the inner box the rounding goes around
  const cs = H.map((h, a) => coords(h, seg[a], r, bs));
  for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
    const b = (a + 1) % 3, c = (a + 2) % 3, cb = cs[b], cc = cs[c];
    B.grid(cb.length - 1, cc.length - 1, (i, j) => {
      const p = [0, 0, 0];
      p[a] = s * H[a]; p[b] = cb[i]; p[c] = cc[j];
      if (map) return map(p);
      const k = p.map((x, t) => THREE.MathUtils.clamp(x, -C[t], C[t]));
      const n = [p[0] - k[0], p[1] - k[1], p[2] - k[2]], len = Math.hypot(...n);
      if (len < 1e-9 || r <= 1e-9) { const f = [0, 0, 0]; f[a] = s; return [...p, ...f]; }
      return [k[0] + (n[0] / len) * r, k[1] + (n[1] / len) * r, k[2] + (n[2] / len) * r, n[0] / len, n[1] / len, n[2] / len];
    });
  }
}

/** Profile points along an arc of radius rr around (cr, cy), from angle a0 to a1 (radians), `n` steps. */
const arc = (cr, cy, rr, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => { const t = a0 + ((a1 - a0) * i) / n; return [cr + rr * Math.cos(t), cy + rr * Math.sin(t), Math.cos(t), Math.sin(t)]; });
/** Profile points on a straight line from (r0, y0) to (r1, y1) in n steps, with the normal (nr, ny). */
const line = (r0, y0, r1, y1, n, nr, ny) => Array.from({ length: n + 1 }, (_, i) => [r0 + ((r1 - r0) * i) / n, y0 + ((y1 - y0) * i) / n, nr, ny]);

/** Build the geometry of a primitive from its parameters (base on y = 0, centred on X and Z). */
export function buildPrimitive(kind, params) {
  const p = primParams(kind, params), B = new Builder(), tri = p.faces === 'tris';
  switch (kind) {
    case 'cube': {
      const H = [p.w / 2, p.h / 2, p.d / 2], r = Math.min(p.bevel, ...H);
      box(B, H, [p.sx, p.sy, p.sz], r, p.bevelSeg);
      return B.geometry(tri).translate(0, p.h / 2, 0);
    }
    case 'sphere': {
      const R = p.dia / 2;
      if (p.type === 'ico') {
        const ico = new THREE.IcosahedronGeometry(R, p.detail).translate(0, R, 0); // three's: a triangle each
        const a = ico.attributes; // into the builder: welded like the others
        for (let i = 0; i < a.position.count; i++) B.v(a.position.getX(i), a.position.getY(i), a.position.getZ(i), a.normal.getX(i), a.normal.getY(i), a.normal.getZ(i), a.uv.getX(i), a.uv.getY(i));
        for (let i = 0; i < a.position.count; i += 3) B.tri(i, i + 1, i + 2);
        ico.dispose();
        return B.geometry(true);
      }
      if (p.type === 'quad') { // a cube whose sides are grids, pushed out onto the sphere (tan spacing: even cells)
        const n = p.sub, sp = (x) => Math.tan(x * Math.PI / 4);
        box(B, [1, 1, 1], [n, n, n], 0, 1, (q) => { const v = new THREE.Vector3(sp(q[0]), sp(q[1]), sp(q[2])).normalize(); return [v.x * R, v.y * R, v.z * R, v.x, v.y, v.z]; });
        return B.geometry(false).translate(0, R, 0);
      }
      B.lathe(arc(0, R, R, -Math.PI / 2, Math.PI / 2, p.rings).map((q, i, a) => (i === 0 || i === a.length - 1 ? [0, q[1], 0, q[3]] : q)), p.seg);
      return B.geometry(false);
    }
    case 'cylinder':
    case 'cone': {
      const Rb = p.dia / 2, Rt = kind === 'cylinder' ? Rb : p.top / 2, Hh = p.h;
      const b = kind === 'cylinder' ? Math.min(p.bevel, Rb, Hh / 2) : 0, bs = p.bevelSeg || 1;
      if (b > 1e-9) { // rounded rims: cap · arc · side · arc · cap, one smooth surface
        const prof = [...line(0, 0, Rb - b, 0, 1, 0, -1), ...arc(Rb - b, b, b, -Math.PI / 2, 0, bs).slice(1)];
        if (Hh - 2 * b > 1e-9) prof.push(...line(Rb, b, Rb, Hh - b, p.hseg, 1, 0).slice(1));
        prof.push(...arc(Rb - b, Hh - b, b, 0, Math.PI / 2, bs).slice(1), ...line(Rb - b, Hh, 0, Hh, 1, 0, 1).slice(1));
        B.lathe(prof, p.sides);
      } else {
        const L = Math.hypot(Hh, Rb - Rt) || 1;
        B.lathe(line(0, 0, Rb, 0, 1, 0, -1), p.sides, 0, 0.1);
        B.lathe(line(Rb, 0, Rt, Hh, p.hseg, Hh / L, (Rb - Rt) / L), p.sides, 0.1, 0.9);
        if (Rt > 1e-9) B.lathe(line(Rt, Hh, 0, Hh, 1, 0, 1), p.sides, 0.9, 1);
      }
      return B.geometry(tri);
    }
    case 'pyramid': { // flat sides: a triangle each, and the base
      const N = p.sides, r = p.w / 2 / Math.cos(Math.PI / N), Hh = p.h, off = Math.PI / N + (N % 2 ? Math.PI : 0);
      const pt = (i) => { const t = off + (i / N) * Math.PI * 2; return new THREE.Vector3(r * Math.sin(t), 0, r * Math.cos(t)); };
      const top = new THREE.Vector3(0, Hh, 0);
      for (let i = 0; i < N; i++) {
        const a = pt(i), c = pt(i + 1);
        const n = new THREE.Vector3().crossVectors(c.clone().sub(a), top.clone().sub(a)).normalize();
        if (n.x * (a.x + c.x) + n.z * (a.z + c.z) < 0) n.negate();
        B.tri(B.v(a.x, 0, a.z, n.x, n.y, n.z, 0, 0), B.v(c.x, 0, c.z, n.x, n.y, n.z, 1, 0), B.v(0, Hh, 0, n.x, n.y, n.z, 0.5, 1));
        B.tri(B.v(a.x, 0, a.z, 0, -1, 0, 0.5 + a.x / p.w, 0.5 + a.z / p.w), B.v(c.x, 0, c.z, 0, -1, 0, 0.5 + c.x / p.w, 0.5 + c.z / p.w), B.v(0, 0, 0, 0, -1, 0, 0.5, 0.5));
      }
      return B.geometry(true);
    }
    case 'torus': {
      const rt = Math.min(p.tube, p.dia) / 2, R = Math.max(p.dia / 2 - rt, 0);
      B.grid(p.seg, p.tubeSeg, (i, j) => {
        const t = (i / p.seg) * Math.PI * 2, f = (j / p.tubeSeg) * Math.PI * 2;
        const nx = Math.cos(f) * Math.sin(t), ny = Math.sin(f), nz = Math.cos(f) * Math.cos(t);
        return [R * Math.sin(t) + nx * rt, ny * rt + rt, R * Math.cos(t) + nz * rt, nx, ny, nz];
      });
      return B.geometry(tri);
    }
    case 'capsule': {
      const R = p.dia / 2, Hh = Math.max(p.h, p.dia), cs = p.capSeg;
      const prof = arc(0, R, R, -Math.PI / 2, 0, cs);
      if (Hh - 2 * R > 1e-9) prof.push(...line(R, R, R, Hh - R, p.hseg, 1, 0).slice(1));
      prof.push(...arc(0, Hh - R, R, 0, Math.PI / 2, cs).slice(1));
      prof[0] = [0, 0, 0, -1]; prof[prof.length - 1] = [0, Hh, 0, 1];
      B.lathe(prof, p.sides);
      return B.geometry(tri);
    }
    case 'plane': { // 2D: a rectangle or a disc, lying on the floor or standing up as a wall (facing +Z)
      let half;
      if (p.shape === 'disc') {
        const R = p.dia / 2;
        B.lathe(line(0, 0, R, 0, p.rings, 0, 1), p.sides);
        for (let i = 0; i < B.uv.length / 2; i++) { B.uv[2 * i] = 0.5 + B.pos[3 * i] / p.dia; B.uv[2 * i + 1] = 0.5 - B.pos[3 * i + 2] / p.dia; } // flat mapping
        half = R;
      } else {
        B.grid(p.sx, p.sz, (i, j) => [-p.w / 2 + (p.w * i) / p.sx, 0, -p.d / 2 + (p.d * j) / p.sz, 0, 1, 0]);
        for (let i = 1; i < B.uv.length; i += 2) B.uv[i] = 1 - B.uv[i]; // the image upright (seen from above / the front)
        half = p.d / 2;
      }
      const g = B.geometry(tri);
      return p.orient === 'wall' ? g.rotateX(Math.PI / 2).translate(0, half, 0) : g;
    }
    default: return null;
  }
}

/** A new primitive mesh (its own grey material), or null for an unknown kind. */
export function makePrimitive(kind, params) {
  if (!PRIM_DEFAULTS[kind]) return null;
  const p = primParams(kind, params);
  const g = buildPrimitive(kind, p);
  const label = PRIMITIVES.find((x) => x[0] === kind)[1];
  const mat = new THREE.MeshStandardMaterial({ color: 0xd9d9d9, roughness: 0.8, metalness: 0, side: kind === 'plane' ? THREE.DoubleSide : THREE.FrontSide });
  mat.name = label;
  const m = new THREE.Mesh(g, mat);
  m.name = label;
  m.userData.prim = kind;
  m.userData.primParams = p;
  m.castShadow = m.receiveShadow = true;
  return m;
}

// ------------------------------------------------------------------ quads
const ekey = (a, b) => (a < b ? a * 4194304 + b : b * 4194304 + a);
const infoCache = new WeakMap();
/**
 * The mesh's polygons of 4 or more corners — quads (userData.quads: 4 corners each) and larger faces
 * (userData.ngons: [n, corner…, n, corner…]) — that the index still holds whole (all n − 2 triangles):
 * { p: [[corner…]…], diag: Map(inner edge key → polygon number) } — null when it has none. Edits keep them: moved
 * points keep their polygons; one whose triangles are no longer all in the mesh (deleted, welded, thinned) is
 * triangles from then on.
 */
export function quadInfo(geom) {
  const q0 = geom?.userData?.quads, g0 = geom?.userData?.ngons;
  if ((!q0?.length && !g0?.length) || !geom.index) return null;
  const idx = geom.index, ver = `${idx.version}:${idx.count}`;
  let c = infoCache.get(geom);
  if (c?.q0 === q0 && c.g0 === g0 && c.ver === ver) return c.p.length ? c : null;
  const cand = [];
  if (q0) for (let i = 0; i + 3 < q0.length; i += 4) cand.push([q0[i], q0[i + 1], q0[i + 2], q0[i + 3]]);
  if (g0) for (let i = 0; i < g0.length;) { const n = g0[i]; if (!(n >= 3)) break; cand.push(Array.from(g0.slice(i + 1, i + 1 + n))); i += n + 1; }
  const byV = new Map(), sets = cand.map((P) => new Set(P)), tris = cand.map(() => []);
  cand.forEach((P, pi) => { for (const v of P) { let l = byV.get(v); if (!l) byV.set(v, (l = [])); l.push(pi); } });
  const I = idx.array, n = idx.count;
  for (let i = 0; i + 2 < n; i += 3) {
    const a = I[i], b = I[i + 1], d = I[i + 2];
    if (a === b || b === d || a === d) continue;
    const l = byV.get(a);
    if (l) for (const pi of l) if (sets[pi].has(b) && sets[pi].has(d)) { tris[pi].push(a, b, d); break; }
  }
  const p = [], diag = new Map();
  cand.forEach((P, pi) => {
    const T = tris[pi];
    if (T.length / 3 !== P.length - 2) return;
    const k = p.length;
    p.push(P);
    const sides = new Set(P.map((v, i) => ekey(v, P[(i + 1) % P.length])));
    for (let t = 0; t < T.length; t += 3) for (const [x, y] of [[T[t], T[t + 1]], [T[t + 1], T[t + 2]], [T[t + 2], T[t]]]) { const key = ekey(x, y); if (!sides.has(key)) diag.set(key, k); }
  });
  c = { q0, g0, ver, p, diag };
  infoCache.set(geom, c);
  return p.length ? c : null;
}
/** Store the faces of 4 or more corners (loops of vertex indices) as the mesh's quads and larger polygons. */
export function setPolygons(geom, loops) {
  const quads = [], ngons = [];
  for (const L of loops) { if (L.length === 4) quads.push(...L); else if (L.length > 4) ngons.push(L.length, ...L); }
  if (quads.length) geom.userData.quads = quads; else delete geom.userData.quads;
  if (ngons.length) geom.userData.ngons = ngons; else delete geom.userData.ngons;
}
/** Is the edge a b inside a polygon (a quad's diagonal…) (info from quadInfo)? */
export const isDiagonal = (info, a, b) => !!info && info.diag.has(ekey(a, b));
/** The polygon (its number) one of whose inner edges is one of the triangle's edges, or -1. */
export function quadOfTriangle(info, a, b, c) {
  if (!info) return -1;
  return info.diag.get(ekey(a, b)) ?? info.diag.get(ekey(b, c)) ?? info.diag.get(ekey(c, a)) ?? -1;
}

const edgeCache = new WeakMap();
/** The edges of a parametric mesh with quads (no diagonals), as a LineSegments geometry; null without quads. */
export function quadEdges(geom) {
  const info = quadInfo(geom);
  if (!info) return null;
  const hit = edgeCache.get(geom);
  const Na = geom.attributes.normal;
  const ver = `${geom.index.version}:${geom.attributes.position.version}:${Na ? Na.version : -1}`; // points moved (mesh edit) → new lines
  if (hit && hit.userData.ver === ver && hit.userData.q === info.p) return hit;
  const idx = geom.index.array, n = geom.index.count, P = geom.attributes.position.array, seen = new Set(), out = [], nrm = [];
  const N = Na && !Na.isInterleavedBufferAttribute ? Na.array : null; // the lines' normals: which way they face (mesh edit)
  const edge = (a, b) => {
    const k = ekey(a, b);
    if (seen.has(k) || info.diag.has(k)) return;
    seen.add(k);
    out.push(P[3 * a], P[3 * a + 1], P[3 * a + 2], P[3 * b], P[3 * b + 1], P[3 * b + 2]);
    if (N) nrm.push(N[3 * a], N[3 * a + 1], N[3 * a + 2], N[3 * b], N[3 * b + 1], N[3 * b + 2]);
  };
  for (let i = 0; i + 2 < n; i += 3) { edge(idx[i], idx[i + 1]); edge(idx[i + 1], idx[i + 2]); edge(idx[i + 2], idx[i]); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  if (N) g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  Object.assign(g.userData, { ver, q: info.p });
  hit?.dispose();
  edgeCache.set(geom, g);
  return g;
}

/** Flip normals: the quads turn inside out with their triangles. */
export function flipQuads(geom) {
  const q = geom?.userData?.quads;
  if (q) for (let i = 0; i < q.length; i += 4) { const t = q[i + 1]; q[i + 1] = q[i + 3]; q[i + 3] = t; }
}

/** Turn a geometry's faces inside out (winding, quads and normals); userData.flipped says whether it is. */
export function flipGeometry(g) {
  g.userData.flipped = !g.userData.flipped; // (shown by Material → Flip normals; kept by clones)
  flipQuads(g);
  const idx = g.index;
  if (idx) {
    const a = idx.array;
    for (let i = 0; i + 2 < idx.count; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; }
    idx.needsUpdate = true;
  } else { // no index: swap the 2nd and 3rd corner of each triangle in every attribute
    const swap = (attr) => {
      if (!attr || attr.isInterleavedBufferAttribute) return;
      const s = attr.itemSize, a = attr.array;
      for (let v = 0; v + 2 < attr.count; v += 3) for (let k = 0; k < s; k++) { const p = (v + 1) * s + k, q = (v + 2) * s + k, t = a[p]; a[p] = a[q]; a[q] = t; }
      attr.needsUpdate = true;
    };
    for (const k of Object.keys(g.attributes)) swap(g.attributes[k]);
    for (const list of Object.values(g.morphAttributes || {})) for (const attr of list) swap(attr);
  }
  const neg = (attr) => {
    if (!attr) return;
    for (let i = 0; i < attr.count; i++) attr.setXYZ(i, -attr.getX(i), -attr.getY(i), -attr.getZ(i));
    attr.needsUpdate = true;
  };
  neg(g.attributes.normal);
  for (const attr of g.morphAttributes?.normal || []) neg(attr);
}
