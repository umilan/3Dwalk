// Paint: a mesh whose texture coordinates overlap (a cube from Add maps its whole texture onto every face; its cut
// pieces and Boolean results keep that) would show a stroke on every face that shares those texels. Before the first
// stroke such a mesh gets a layout of its own where nothing overlaps: its pieces (faces joined by shared corners —
// points and texture coordinates both) keep their own layout, are sized by their real area and laid side by side in
// one texture, and the current texture is copied into it — so it looks the same, and paint lands only where it goes.
// Its points, faces and quads stay as they are (only the coordinates change); it gets its own material.
import * as THREE from 'three';

/** How much of a geometry's texture overlaps itself (0 … 1 of the covered area), worked out once per geometry. */
export function uvOverlap(geom) {
  const uv = geom.attributes.uv, pos = geom.attributes.position;
  if (!uv) return 0;
  const u = geom.userData;
  if (u.uvOverlapOf === uv && u.uvOverlapVer === uv.version) return u.uvOverlap;
  const N = 128, cnt = new Uint8Array(N * N), idx = geom.index, n = idx ? idx.count / 3 : pos.count / 3;
  for (let f = 0; f < n && f < 200000; f++) {
    const a = idx ? idx.getX(3 * f) : 3 * f, b = idx ? idx.getX(3 * f + 1) : 3 * f + 1, c = idx ? idx.getX(3 * f + 2) : 3 * f + 2;
    // in one tile: the triangle moved by its first corner's whole tiles (a repeat counts as an overlap)
    const ox = Math.floor(uv.getX(a)), oy = Math.floor(uv.getY(a));
    const P = [[(uv.getX(a) - ox) * N, (uv.getY(a) - oy) * N], [(uv.getX(b) - ox) * N, (uv.getY(b) - oy) * N], [(uv.getX(c) - ox) * N, (uv.getY(c) - oy) * N]];
    const A = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]);
    if (!(Math.abs(A) > 1e-9)) continue;
    const x0 = Math.floor(Math.min(P[0][0], P[1][0], P[2][0])), x1 = Math.ceil(Math.max(P[0][0], P[1][0], P[2][0]));
    const y0 = Math.floor(Math.min(P[0][1], P[1][1], P[2][1])), y1 = Math.ceil(Math.max(P[0][1], P[1][1], P[2][1]));
    if ((x1 - x0) * (y1 - y0) > 8 * N * N) continue;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const cx = x + 0.5, cy = y + 0.5;
      const w0 = ((P[1][0] - cx) * (P[2][1] - cy) - (P[2][0] - cx) * (P[1][1] - cy)) / A;
      const w1 = ((P[2][0] - cx) * (P[0][1] - cy) - (P[0][0] - cx) * (P[2][1] - cy)) / A;
      if (w0 < 0 || w1 < 0 || w0 + w1 > 1) continue;
      const k = (((y % N) + N) % N) * N + (((x % N) + N) % N);
      if (cnt[k] < 255) cnt[k]++;
    }
  }
  let cov = 0, over = 0;
  for (const c of cnt) { if (c) cov++; if (c > 1) over++; }
  u.uvOverlap = cov ? over / cov : 0; u.uvOverlapOf = uv; u.uvOverlapVer = uv.version;
  return u.uvOverlap;
}

/**
 * The non-overlapping layout: a copy of geom with new texture coordinates (in 0 … 1) and, per triangle corner, where
 * it came from — { geom, charts } (charts: per vertex its piece, for the texture copy). null if it can't be made.
 */
export function unwrapGeometry(geom, S) {
  const pos = geom.attributes.position, uv = geom.attributes.uv, idx = geom.index;
  if (!uv) return null;
  const nv = pos.count, nt = idx ? idx.count / 3 : nv / 3;
  const V = (f, k) => (idx ? idx.getX(3 * f + k) : 3 * f + k);
  // pieces: triangles joined by a shared vertex, or across an edge whose two ends are the same points with the same
  // coordinates on both sides — as long as the texture goes on across it (not folded back over itself)
  const par = new Int32Array(nv).map((_, i) => i);
  const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const join = (a, b) => { a = find(a); b = find(b); if (a !== b) par[a] = b; };
  const q = (v) => Math.round(v * 1e5), vk = new Array(nv);
  for (let i = 0; i < nv; i++) vk[i] = `${q(pos.getX(i))},${q(pos.getY(i))},${q(pos.getZ(i))}|${q(uv.getX(i))},${q(uv.getY(i))}`;
  const edges = new Map();
  const turn = (a, b, c) => Math.sign((uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a)) - (uv.getY(b) - uv.getY(a)) * (uv.getX(c) - uv.getX(a)));
  for (let f = 0; f < nt; f++) {
    const t = [V(f, 0), V(f, 1), V(f, 2)];
    join(t[0], t[1]); join(t[1], t[2]);
    for (let k = 0; k < 3; k++) {
      const a = t[k], b = t[(k + 1) % 3], c = t[(k + 2) % 3];
      const key = vk[a] < vk[b] ? `${vk[a]}#${vk[b]}` : `${vk[b]}#${vk[a]}`;
      const o = edges.get(key);
      if (!o) { edges.set(key, { a, b, c }); continue; }
      // the other side's far corner must lie across the edge in the texture
      const s1 = turn(o.a, o.b, o.c), s2 = turn(o.a, o.b, c);
      if (s1 && s2 && s1 !== s2) join(a, o.a);
    }
  }
  // each piece: its box in texture space and its real area (for an even texel size)
  const id = new Map(), pieces = [];
  const ofV = new Int32Array(nv);
  for (let i = 0; i < nv; i++) {
    const r = find(i);
    let c = id.get(r);
    if (c == null) { c = pieces.length; id.set(r, c); pieces.push({ u0: Infinity, v0: Infinity, u1: -Infinity, v1: -Infinity, wa: 0, ua: 0 }); }
    ofV[i] = c;
    const p = pieces[c], u = uv.getX(i), v = uv.getY(i);
    if (u < p.u0) p.u0 = u; if (u > p.u1) p.u1 = u; if (v < p.v0) p.v0 = v; if (v > p.v1) p.v1 = v;
  }
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let f = 0; f < nt; f++) {
    const i0 = V(f, 0), i1 = V(f, 1), i2 = V(f, 2), p = pieces[ofV[i0]];
    a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
    p.wa += b.sub(a).cross(c.sub(a)).length() / 2;
    p.ua += Math.abs((uv.getX(i1) - uv.getX(i0)) * (uv.getY(i2) - uv.getY(i0)) - (uv.getX(i2) - uv.getX(i0)) * (uv.getY(i1) - uv.getY(i0))) / 2;
  }
  // sized by real area, then laid in rows (tallest first)
  let total = 0;
  for (const p of pieces) {
    const k = p.ua > 1e-14 && p.wa > 0 ? Math.sqrt(p.wa / p.ua) : 1;
    p.k = k; p.w = Math.max(1e-9, (p.u1 - p.u0) * k); p.h = Math.max(1e-9, (p.v1 - p.v0) * k);
    total += p.w * p.h;
  }
  if (!(total > 0)) return null;
  // the gap between pieces: a few texels, in the pieces' units (the final scale is about sqrt(total) per side)
  const gap = (Math.sqrt(total) * 1.25 / S) * 4;
  const order = pieces.map((_, i) => i).sort((i, j) => pieces[j].h - pieces[i].h);
  const rowW = Math.max(Math.sqrt(total) * 1.1, ...pieces.map((p) => p.w + 2 * gap));
  let x = gap, y = gap, rowH = 0, maxW = 0;
  for (const i of order) {
    const p = pieces[i];
    if (x + p.w + gap > rowW && x > gap) { x = gap; y += rowH + gap; rowH = 0; }
    p.x = x; p.y = y; x += p.w + gap; rowH = Math.max(rowH, p.h); maxW = Math.max(maxW, x);
  }
  const side = Math.max(maxW, y + rowH + gap), s = 1 / side;
  // the new coordinates
  const out = new Float32Array(nv * 2);
  for (let i = 0; i < nv; i++) {
    const p = pieces[ofV[i]];
    out[2 * i] = (p.x + (uv.getX(i) - p.u0) * p.k) * s;
    out[2 * i + 1] = (p.y + (uv.getY(i) - p.v0) * p.k) * s;
  }
  const g = geom.clone();
  g.userData = { ...geom.userData };
  delete g.userData.paintBvh; delete g.userData.paintBvhState; delete g.userData.uvOverlap; delete g.userData.uvOverlapOf;
  g.setAttribute('uv', new THREE.BufferAttribute(out, 2));
  return { geom: g, oldUv: uv };
}

/**
 * The texture copied into the new layout: a canvas of size S where every triangle shows what it showed before
 * (old: the old texture; its repeat / offset / turn and wrapping are followed). Returns the canvas.
 */
export function bakeInto(geom, oldUv, oldTex, S) {
  const img = oldTex.image, sw = img.width, sh = img.height;
  const src = document.createElement('canvas');
  src.width = sw; src.height = sh;
  const sg = src.getContext('2d', { willReadFrequently: true });
  sg.drawImage(img, 0, 0);
  const sd = sg.getImageData(0, 0, sw, sh).data;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const out = g.createImageData(S, S), od = out.data;
  if (oldTex.matrixAutoUpdate) oldTex.updateMatrix();
  const m = oldTex.matrix.elements, flip = oldTex.flipY;
  const wrap = (v, mode) => (mode === THREE.ClampToEdgeWrapping ? Math.min(1, Math.max(0, v)) : mode === THREE.MirroredRepeatWrapping ? (Math.floor(v) % 2 ? 1 - (v - Math.floor(v)) : v - Math.floor(v)) : v - Math.floor(v));
  const uv = geom.attributes.uv, idx = geom.index, n = idx ? idx.count / 3 : uv.count / 3;
  for (let f = 0; f < n; f++) {
    const I = [0, 1, 2].map((k) => (idx ? idx.getX(3 * f + k) : 3 * f + k));
    const X = I.map((i) => uv.getX(i) * S), Y = I.map((i) => (1 - uv.getY(i)) * S); // (the new texture: flipY)
    const A = (X[1] - X[0]) * (Y[2] - Y[0]) - (X[2] - X[0]) * (Y[1] - Y[0]);
    if (!(Math.abs(A) > 1e-9)) continue;
    const x0 = Math.max(0, Math.floor(Math.min(...X) - 2)), x1 = Math.min(S - 1, Math.ceil(Math.max(...X) + 2));
    const y0 = Math.max(0, Math.floor(Math.min(...Y) - 2)), y1 = Math.min(S - 1, Math.ceil(Math.max(...Y) + 2));
    const l0 = Math.hypot(X[2] - X[1], Y[2] - Y[1]) || 1, l1 = Math.hypot(X[0] - X[2], Y[0] - Y[2]) || 1, l2 = Math.hypot(X[1] - X[0], Y[1] - Y[0]) || 1;
    const U = I.map((i) => oldUv.getX(i)), W = I.map((i) => oldUv.getY(i));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const cx = x + 0.5, cy = y + 0.5;
      const w0 = ((X[1] - cx) * (Y[2] - cy) - (X[2] - cx) * (Y[1] - cy)) / A;
      const w1 = ((X[2] - cx) * (Y[0] - cy) - (X[0] - cx) * (Y[2] - cy)) / A;
      const w2 = 1 - w0 - w1;
      const aA = Math.abs(A);
      if (w0 * aA / l0 < -2 || w1 * aA / l1 < -2 || w2 * aA / l2 < -2) continue; // inside, or within 2 texels (bleed)
      const c0 = Math.min(1, Math.max(0, w0)), c1 = Math.min(1, Math.max(0, w1)), c2 = Math.max(0, 1 - c0 - c1);
      const u0 = c0 * U[0] + c1 * U[1] + c2 * U[2], v0 = c0 * W[0] + c1 * W[1] + c2 * W[2];
      const u = wrap(m[0] * u0 + m[3] * v0 + m[6], oldTex.wrapS), v = wrap(m[1] * u0 + m[4] * v0 + m[7], oldTex.wrapT);
      const sx = Math.min(sw - 1, Math.floor(u * sw)), sy = Math.min(sh - 1, Math.floor((flip ? 1 - v : v) * sh));
      const so = (sy * sw + sx) * 4, o = (y * S + x) * 4;
      od[o] = sd[so]; od[o + 1] = sd[so + 1]; od[o + 2] = sd[so + 2]; od[o + 3] = sd[so + 3];
    }
  }
  g.putImageData(out, 0, 0);
  return cv;
}
