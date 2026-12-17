// Lidar Align — the maths, without three.js (also runs in node for tests). Scans are taken with gravity known
// (phones and lidar rigs level them), so by default only the turn about the vertical (Y) and a shift are
// searched: a coarse search over the turn (5° steps) with the shift found by correlating top-down maps of the
// walls (FFT), then point-to-plane ICP on the overlap.

/** A deterministic random generator (the same samples each run). */
function rng(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

/**
 * Points spread evenly over the surface (by area), with the face normals. P: world positions (xyz), T: triangles.
 * Returns { p, n, count }.
 */
export function samplePoints(P, T, count, seed = 1) {
  const nf = T.length / 3, cum = new Float64Array(nf + 1);
  const N = new Float32Array(3 * nf);
  for (let f = 0; f < nf; f++) {
    const a = 3 * T[3 * f], b = 3 * T[3 * f + 1], c = 3 * T[3 * f + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
    cum[f + 1] = cum[f] + l / 2;
    if (l > 0) { N[3 * f] = nx / l; N[3 * f + 1] = ny / l; N[3 * f + 2] = nz / l; }
  }
  const total = cum[nf], r = rng(seed), p = new Float32Array(3 * count), n = new Float32Array(3 * count);
  if (!(total > 0)) return { p: p.subarray(0, 0), n: n.subarray(0, 0), count: 0 };
  for (let i = 0; i < count; i++) {
    const x = r() * total;
    let lo = 0, hi = nf - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid + 1] < x) lo = mid + 1; else hi = mid; }
    const f = lo, a = 3 * T[3 * f], b = 3 * T[3 * f + 1], c = 3 * T[3 * f + 2];
    let s = r(), t = r();
    if (s + t > 1) { s = 1 - s; t = 1 - t; }
    for (let k = 0; k < 3; k++) {
      p[3 * i + k] = P[a + k] + s * (P[b + k] - P[a + k]) + t * (P[c + k] - P[a + k]);
      n[3 * i + k] = N[3 * f + k];
    }
  }
  return { p, n, count };
}

/** Nearest-neighbour lookups: a uniform grid of cells (hash of the integer cell). */
export class Grid {
  constructor(p, cell) {
    this.p = p; this.cell = cell;
    const n = p.length / 3, keys = new Float64Array(n), ord = new Uint32Array(n);
    for (let i = 0; i < n; i++) { keys[i] = this.key(p[3 * i], p[3 * i + 1], p[3 * i + 2]); ord[i] = i; }
    ord.sort((a, b) => keys[a] - keys[b]);
    this.ord = ord;
    this.start = new Map();
    for (let j = 0; j < n; j++) {
      const k = keys[ord[j]];
      if (j === 0 || keys[ord[j - 1]] !== k) this.start.set(k, j);
    }
    this.keys = keys;
  }
  ci(v) { return Math.floor(v / this.cell) + 65536; }
  key(x, y, z) { return (this.ci(x) * 131072 + this.ci(y)) * 131072 + this.ci(z); }
  /** Index of the nearest point within maxD (≤ cell), or −1. */
  nearest(x, y, z, maxD) {
    const cx = this.ci(x), cy = this.ci(y), cz = this.ci(z), p = this.p, ord = this.ord, keys = this.keys;
    let best = -1, bd = maxD * maxD;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const k = ((cx + dx) * 131072 + (cy + dy)) * 131072 + (cz + dz);
      let j = this.start.get(k);
      if (j === undefined) continue;
      for (; j < ord.length && keys[ord[j]] === k; j++) {
        const i = ord[j], ex = p[3 * i] - x, ey = p[3 * i + 1] - y, ez = p[3 * i + 2] - z, d = ex * ex + ey * ey + ez * ez;
        if (d < bd) { bd = d; best = i; }
      }
    }
    return best;
  }
}

// ------------------------------------------------------------------ rigid transforms (4×4, column-major like three)
export function identity() { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
export function mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}
/** Turn about the vertical through (px, pz) by th, then shift. */
export function yawShift(th, px, pz, tx, ty, tz) {
  const c = Math.cos(th), s = Math.sin(th);
  // x' = c x + s z, z' = −s x + c z (about Y), about the pivot
  return [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0,
    px - c * px - s * pz + tx, ty, pz + s * px - c * pz + tz, 1];
}
export function apply(M, p, out, normals = false) {
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    out[i] = M[0] * x + M[4] * y + M[8] * z + (normals ? 0 : M[12]);
    out[i + 1] = M[1] * x + M[5] * y + M[9] * z + (normals ? 0 : M[13]);
    out[i + 2] = M[2] * x + M[6] * y + M[10] * z + (normals ? 0 : M[14]);
  }
  return out;
}

// ------------------------------------------------------------------ FFT (radix 2, in place)
function fft1(re, im, off, stride, n, inv) {
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const a = off + i * stride, b = off + j * stride;
      let t = re[a]; re[a] = re[b]; re[b] = t; t = im[a]; im[a] = im[b]; im[b] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inv ? 2 : -2) * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, cim = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = off + (i + k) * stride, b = off + (i + k + len / 2) * stride;
        const xr = re[b] * cr - im[b] * cim, xi = re[b] * cim + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - cim * wi; cim = cr * wi + cim * wr; cr = t;
      }
    }
  }
}
function fft2(re, im, n, inv) {
  for (let r = 0; r < n; r++) fft1(re, im, r * n, 1, n, inv);
  for (let c = 0; c < n; c++) fft1(re, im, c, n, n, inv);
}

/** Top-down maps (n×n) of the points' horizontal normal (x and z: slopes and walls, whatever the height),
 *  B turned by th about (px, pz); origin = grid centre at (cx, cz). Returns [mapX, mapZ] (mean per cell). */
function raster(S, cx, cz, cell, n, th = 0, px = 0, pz = 0) {
  const gx = new Float64Array(n * n), gz = new Float64Array(n * n), cnt = new Float64Array(n * n);
  const c = Math.cos(th), s = Math.sin(th), h = n / 2, p = S.p, nn = S.n;
  for (let i = 0; i < S.count; i++) {
    const x = p[3 * i] - px, z = p[3 * i + 2] - pz;
    const X = Math.round((c * x + s * z + px - cx) / cell + h), Z = Math.round((-s * x + c * z + pz - cz) / cell + h);
    if (X < 0 || Z < 0 || X >= n || Z >= n) continue;
    const nx = nn[3 * i], nz = nn[3 * i + 2], k = Z * n + X;
    gx[k] += c * nx + s * nz; gz[k] += -s * nx + c * nz; cnt[k]++;
  }
  for (let k = 0; k < n * n; k++) if (cnt[k]) { gx[k] /= cnt[k]; gz[k] /= cnt[k]; }
  // only the local detail (a slope that runs through the whole site would favour the largest overlap)
  const occ = new Float64Array(n * n);
  for (let k = 0; k < n * n; k++) occ[k] = cnt[k] ? 1 : 0;
  const r = Math.max(2, Math.round(n / 32)), mo = boxSum(occ, n, r);
  for (const g of [gx, gz]) {
    const mg = boxSum(g, n, r);
    for (let k = 0; k < n * n; k++) g[k] = occ[k] ? g[k] - mg[k] / Math.max(1, mo[k]) : 0;
  }
  return [blur(gx, n), blur(gz, n)];
}
/** Sum over the (2r+1)² window around each cell (summed-area table). */
function boxSum(g, n, r) {
  const S = new Float64Array((n + 1) * (n + 1)), o = new Float64Array(n * n);
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) S[(z + 1) * (n + 1) + x + 1] = g[z * n + x] + S[z * (n + 1) + x + 1] + S[(z + 1) * (n + 1) + x] - S[z * (n + 1) + x];
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    const x0 = Math.max(0, x - r), x1 = Math.min(n, x + r + 1), z0 = Math.max(0, z - r), z1 = Math.min(n, z + r + 1);
    o[z * n + x] = S[z1 * (n + 1) + x1] - S[z0 * (n + 1) + x1] - S[z1 * (n + 1) + x0] + S[z0 * (n + 1) + x0];
  }
  return o;
}
function blur(g, n) {
  const o = new Float64Array(n * n);
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    let v = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const X = x + dx, Z = z + dz;
      if (X >= 0 && Z >= 0 && X < n && Z < n) v += g[Z * n + X] * ((dx ? 0.5 : 1) * (dz ? 0.5 : 1));
    }
    o[z * n + x] = v / 4;
  }
  return o;
}

/**
 * Coarse placements of B onto A: for each turn about Y (step°), the shift (x, z) where B's walls overlap A's best,
 * and the height shift where their floors / tops line up best. Returns the best few as transforms (world).
 */
export function coarse(A, B, opts = {}) {
  const n = opts.grid || 256, step = (opts.step || 5) * Math.PI / 180;
  const flat = (S) => { const o = []; for (let i = 0; i < S.count; i++) if (Math.abs(S.n[3 * i + 1]) > 0.7) o.push(i); return o; };
  const bounds = (S, sel) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, sx = 0, sz = 0;
    for (const i of sel) { const x = S.p[3 * i], z = S.p[3 * i + 2]; x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); sx += x; sz += z; }
    return { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, mx: sx / sel.length, mz: sz / sel.length, r: Math.hypot(x1 - x0, z1 - z0) / 2 };
  };
  const all = (S) => Array.from({ length: S.count }, (_, i) => i);
  const ba = bounds(A, all(A)), bb = bounds(B, all(B));
  // the grid covers A and B wherever B may go (no wrap-around): A's radius + B's diameter
  const cell = Math.max(1e-3, (2 * ba.r + 2 * bb.r) * 1.1 / n);
  const FA = raster(A, ba.cx, ba.cz, cell, n).map((g) => { const im = new Float64Array(n * n); fft2(g, im, n, false); return [g, im]; });
  const re = new Float64Array(n * n), im = new Float64Array(n * n), r2 = new Float64Array(n * n), i2 = new Float64Array(n * n);
  const found = [];
  for (let th = 0; th < 2 * Math.PI - 1e-9; th += step) {
    // B turned about its own centre, placed with its centre on A's (grid centre)
    const GB = raster(B, bb.cx, bb.cz, cell, n, th, bb.cx, bb.cz);
    re.fill(0); im.fill(0);
    for (let ch = 0; ch < 2; ch++) {
      r2.set(GB[ch]); i2.fill(0);
      fft2(r2, i2, n, false);
      const [Are, Aim] = FA[ch];
      for (let i = 0; i < n * n; i++) { re[i] += Are[i] * r2[i] + Aim[i] * i2[i]; im[i] += Aim[i] * r2[i] - Are[i] * i2[i]; } // A · conj(B)
    }
    fft2(re, im, n, true);
    let best = -Infinity, bi = 0;
    for (let i = 0; i < n * n; i++) if (re[i] > best) { best = re[i]; bi = i; }
    let sx = bi % n, sz = (bi / n) | 0;
    if (sx >= n / 2) sx -= n; if (sz >= n / 2) sz -= n;
    // B's point at q (turned about B's centre) lands at q − B's centre + A's centre + shift
    const tx = ba.cx - bb.cx + sx * cell, tz = ba.cz - bb.cz + sz * cell;
    found.push({ th, tx, tz, score: best });
  }
  found.sort((a, b) => b.score - a.score);
  // the best few, at least 20° apart
  const picks = [];
  for (const f of found) {
    if (picks.some((p) => Math.abs(((f.th - p.th + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) > Math.PI - 20 * Math.PI / 180)) continue;
    picks.push(f);
    if (picks.length >= (opts.keep || 4)) break;
  }
  // heights: correlate the levels of the flat surfaces (floors, tables, roofs)
  const fa = flat(A), fb = flat(B), hy = cell / 2;
  const hist = (S, sel) => {
    let y0 = Infinity, y1 = -Infinity;
    for (const i of sel) { y0 = Math.min(y0, S.p[3 * i + 1]); y1 = Math.max(y1, S.p[3 * i + 1]); }
    const m = Math.max(1, Math.ceil((y1 - y0) / hy) + 1), h = new Float64Array(m);
    for (const i of sel) h[Math.round((S.p[3 * i + 1] - y0) / hy)]++;
    return { y0, h };
  };
  let ty = 0;
  if (fa.length > 50 && fb.length > 50) {
    const ha = hist(A, fa), hb = hist(B, fb);
    let best = -1, bs = 0;
    for (let s = -hb.h.length; s < ha.h.length; s++) {
      let v = 0;
      for (let j = 0; j < hb.h.length; j++) { const i = j + s; if (i >= 0 && i < ha.h.length) v += Math.sqrt(ha.h[i] * hb.h[j]); }
      if (v > best) { best = v; bs = s; }
    }
    ty = ha.y0 + bs * hy - hb.y0;
  }
  return picks.map((f) => ({ M: yawShift(f.th, bb.cx, bb.cz, f.tx, ty, f.tz), score: f.score, deg: f.th * 180 / Math.PI }));
}

/**
 * Point-to-plane ICP of B's samples onto A (grid of A's samples), from the start transform M0.
 * level: only the turn about Y and the shift (4 unknowns) — else all 6. Trimmed: pairs farther than the
 * current threshold are left out; the threshold shrinks to 3 × the median pair distance (≥ minD).
 * Returns { M, rms, inliers (share of B's samples with a pair within minD·2), pairs }.
 */
export function icp(A, gridA, B, M0, opts = {}) {
  const level = opts.level !== false, iters = opts.iters || 40;
  let maxD = opts.maxD || gridA.cell, M = M0.slice();
  const minD = opts.minD || gridA.cell / 8;
  const pb = new Float32Array(B.p.length), nb = new Float32Array(B.n.length);
  let rms = Infinity, used = 0;
  for (let it = 0; it < iters; it++) {
    apply(M, B.p, pb); apply(M, B.n, nb, true);
    // pivot: the centre of B (better conditioned)
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < B.count; i++) { cx += pb[3 * i]; cy += pb[3 * i + 1]; cz += pb[3 * i + 2]; }
    cx /= B.count; cy /= B.count; cz /= B.count;
    const K = level ? 4 : 6, H = new Float64Array(K * K), g = new Float64Array(K), dists = [];
    let se = 0;
    used = 0;
    for (let i = 0; i < B.count; i++) {
      const x = pb[3 * i], y = pb[3 * i + 1], z = pb[3 * i + 2];
      const j = gridA.nearest(x, y, z, maxD);
      if (j < 0) continue;
      const qx = A.p[3 * j], qy = A.p[3 * j + 1], qz = A.p[3 * j + 2];
      const nx = A.n[3 * j], ny = A.n[3 * j + 1], nz = A.n[3 * j + 2];
      // facing alike (either side: scans flip normals of thin parts)
      if (Math.abs(nx * nb[3 * i] + ny * nb[3 * i + 1] + nz * nb[3 * i + 2]) < 0.5) continue;
      const d = Math.hypot(x - qx, y - qy, z - qz);
      dists.push(d);
      const r = nx * (x - qx) + ny * (y - qy) + nz * (z - qz);
      const px = x - cx, py = y - cy, pz = z - cz;
      // Huber weight on the plane distance
      const w = Math.abs(r) < minD ? 1 : minD / Math.abs(r);
      let J;
      if (level) J = [nx * pz - nz * px, nx, ny, nz]; // d/dθ of R_y(θ)p at 0: (z, 0, −x)
      else J = [py * nz - pz * ny, pz * nx - px * nz, px * ny - py * nx, nx, ny, nz];
      for (let a = 0; a < K; a++) { g[a] -= w * J[a] * r; for (let b = 0; b < K; b++) H[a * K + b] += w * J[a] * J[b]; }
      se += r * r; used++;
    }
    // point pairs the user marked (a on A, b on B as it is now): pulled together, as strongly as about a third
    // of the surface pairs together (clicks are only so exact)
    const prs = opts.pairs || [];
    if (prs.length) {
      const W = Math.max(1, 0.3 * used / prs.length);
      const q = [0, 0, 0];
      for (const pr of prs) {
        apply(M, pr.b, q);
        const px = q[0] - cx, py = q[1] - cy, pz = q[2] - cz;
        for (let k = 0; k < 3; k++) {
          const r = q[k] - pr.a[k];
          let J;
          if (level) J = [[pz, 0, -px][k], k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0];
          else J = [[0, pz, -py], [-pz, 0, px], [py, -px, 0]][k].concat([k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0]);
          for (let a = 0; a < K; a++) { g[a] -= W * J[a] * r; for (let b = 0; b < K; b++) H[a * K + b] += W * J[a] * J[b]; }
        }
      }
    }
    if (used < 20 && !prs.length) break;
    rms = Math.sqrt(se / used);
    for (let a = 0; a < K; a++) H[a * K + a] += 1e-9 * (1 + H[a * K + a]);
    const x = solve(H, g, K);
    if (!x) break;
    let D;
    if (level) D = yawShift(x[0], cx, cz, x[1], x[2], x[3]);
    else D = rigid(x[0], x[1], x[2], cx, cy, cz, x[3], x[4], x[5]);
    M = mul(D, M);
    dists.sort((a, b) => a - b);
    const med = dists[dists.length >> 1];
    maxD = Math.max(minD, Math.min(maxD, 3 * med));
    const step = Math.hypot(...x.slice(level ? 1 : 3)) + Math.abs(x[0]) * 2 + (level ? 0 : Math.abs(x[1]) * 2 + Math.abs(x[2]) * 2);
    if (step < minD * 1e-3 && it > 3) break;
  }
  // how much of B lies on A now
  apply(M, B.p, pb);
  let near = 0, se2 = 0;
  for (let i = 0; i < B.count; i++) {
    const j = gridA.nearest(pb[3 * i], pb[3 * i + 1], pb[3 * i + 2], minD * 2);
    // distance to A's surface there (its plane), not to its nearest sample
    if (j >= 0) { near++; const d = (pb[3 * i] - A.p[3 * j]) * A.n[3 * j] + (pb[3 * i + 1] - A.p[3 * j + 1]) * A.n[3 * j + 1] + (pb[3 * i + 2] - A.p[3 * j + 2]) * A.n[3 * j + 2]; se2 += d * d; }
  }
  return { M, rms: near ? Math.sqrt(se2 / near) : Infinity, inliers: near / Math.max(1, B.count), pairs: used };
}

/** Small rotation (rx, ry, rz) about (cx, cy, cz) then a shift — as a 4×4. */
function rigid(rx, ry, rz, cx, cy, cz, tx, ty, tz) {
  const ang = Math.hypot(rx, ry, rz);
  let R = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (ang > 1e-12) {
    const kx = rx / ang, ky = ry / ang, kz = rz / ang, c = Math.cos(ang), s = Math.sin(ang), v = 1 - c;
    // row-major 3×3 (Rodrigues)
    R = [c + kx * kx * v, kx * ky * v - kz * s, kx * kz * v + ky * s,
      ky * kx * v + kz * s, c + ky * ky * v, ky * kz * v - kx * s,
      kz * kx * v - ky * s, kz * ky * v + kx * s, c + kz * kz * v];
  }
  const px = cx - (R[0] * cx + R[1] * cy + R[2] * cz) + tx;
  const py = cy - (R[3] * cx + R[4] * cy + R[5] * cz) + ty;
  const pz = cz - (R[6] * cx + R[7] * cy + R[8] * cz) + tz;
  return [R[0], R[3], R[6], 0, R[1], R[4], R[7], 0, R[2], R[5], R[8], 0, px, py, pz, 1];
}

function solve(H, g, K) {
  const A = Array.from({ length: K }, (_, r) => [...H.slice(r * K, r * K + K), g[r]]);
  for (let c = 0; c < K; c++) {
    let p = c;
    for (let r = c + 1; r < K; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-18) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < K; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k <= K; k++) A[r][k] -= f * A[c][k];
    }
  }
  return A.map((row, r) => row[K] / row[r]);
}

/**
 * How well B (placed by M) agrees with A where both have surface: per top-down cell of A (size cell), B's points
 * near one of A's heights there agree, points far from all of them conflict (they would cut through A's surface:
 * a wrong placement that slides one scan over another). Cells A doesn't cover say nothing.
 */
export function agreement(A, B, M, cell, tol) {
  const map = new Map();
  for (let i = 0; i < A.count; i++) {
    const k = Math.floor(A.p[3 * i] / cell) * 1e6 + Math.floor(A.p[3 * i + 2] / cell);
    let l = map.get(k);
    if (!l) map.set(k, l = []);
    l.push(A.p[3 * i + 1]);
  }
  for (const l of map.values()) l.sort((x, y) => x - y);
  const pb = apply(M, B.p, new Float32Array(B.p.length));
  let agree = 0, conflict = 0;
  for (let i = 0; i < B.count; i++) {
    const l = map.get(Math.floor(pb[3 * i] / cell) * 1e6 + Math.floor(pb[3 * i + 2] / cell));
    if (!l || l.length < 3) continue;
    const y = pb[3 * i + 1];
    let lo = 0, hi = l.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (l[m] < y) lo = m + 1; else hi = m; }
    const d = Math.min(Math.abs(l[lo] - y), lo > 0 ? Math.abs(l[lo - 1] - y) : Infinity);
    if (d < tol) agree++; else conflict++;
  }
  return { agree, conflict, score: (agree - 3 * conflict) / Math.max(1, B.count) };
}

/** Every k-th sample. */
function sub(S, k) {
  const m = Math.ceil(S.count / k), p = new Float32Array(3 * m), n = new Float32Array(3 * m);
  for (let i = 0, j = 0; i < S.count; i += k, j++) for (let q = 0; q < 3; q++) { p[3 * j + q] = S.p[3 * i + q]; n[3 * j + q] = S.n[3 * i + q]; }
  return { p, n, count: m };
}

/**
 * B's correction from point pairs ({ a: [x, y, z] on A, b: [x, y, z] on B as it is now }): one pair shifts;
 * two or more also turn (about the vertical when level, else freely from three on).
 */
export function fromPairs(pairs, level = true) {
  const n = pairs.length;
  if (!n) return identity();
  const ca = [0, 0, 0], cb = [0, 0, 0];
  for (const p of pairs) for (let k = 0; k < 3; k++) { ca[k] += p.a[k] / n; cb[k] += p.b[k] / n; }
  if (n === 1) return yawShift(0, 0, 0, ca[0] - cb[0], ca[1] - cb[1], ca[2] - cb[2]);
  if (level || n < 3) {
    // the turn about Y that best lays B's pairs onto A's (in x, z), about their middle; heights by the mean
    let sxx = 0, sxz = 0;
    for (const p of pairs) {
      const ax = p.a[0] - ca[0], az = p.a[2] - ca[2], bx = p.b[0] - cb[0], bz = p.b[2] - cb[2];
      sxx += bx * ax + bz * az; sxz += bx * az - bz * ax;
    }
    const th = -Math.atan2(sxz, sxx);
    return yawShift(th, cb[0], cb[2], ca[0] - cb[0], ca[1] - cb[1], ca[2] - cb[2]);
  }
  // free: Horn's quaternion (largest eigenvector of the 4×4 built from the cross-covariance)
  const S = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of pairs) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[i][j] += (p.b[i] - cb[i]) * (p.a[j] - ca[j]);
  const [[xx, xy, xz], [yx, yy, yz], [zx, zy, zz]] = S;
  const N = [[xx + yy + zz, yz - zy, zx - xz, xy - yx], [yz - zy, xx - yy - zz, xy + yx, zx + xz],
    [zx - xz, xy + yx, -xx + yy - zz, yz + zy], [xy - yx, zx + xz, yz + zy, -xx - yy + zz]];
  const [w, x, y, z] = topEigen(N);
  const R = [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)]; // row-major
  const t = [0, 1, 2].map((r) => ca[r] - (R[3 * r] * cb[0] + R[3 * r + 1] * cb[1] + R[3 * r + 2] * cb[2]));
  return [R[0], R[3], R[6], 0, R[1], R[4], R[7], 0, R[2], R[5], R[8], 0, t[0], t[1], t[2], 1];
}
/** Eigenvector of the largest eigenvalue of a symmetric 4×4 (Jacobi). */
function topEigen(M) {
  const a = M.map((r) => r.slice()), v = [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) off += a[p][q] ** 2;
    if (off < 1e-20) break;
    for (let p = 0; p < 4; p++) for (let q = p + 1; q < 4; q++) {
      if (Math.abs(a[p][q]) < 1e-30) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 4; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
      for (let k = 0; k < 4; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < 4; k++) { const vkp = v[k][p], vkq = v[k][q]; v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq; }
    }
  }
  let bi = 0;
  for (let i = 1; i < 4; i++) if (a[i][i] > a[bi][bi]) bi = i;
  return [v[0][bi], v[1][bi], v[2][bi], v[3][bi]];
}

/** How far each pair stays apart with B placed by M. */
export function pairErrors(pairs, M) {
  const q = [0, 0, 0];
  return pairs.map((p) => { apply(M, p.b, q); return Math.hypot(q[0] - p.a[0], q[1] - p.a[1], q[2] - p.a[2]); });
}

/**
 * Align B onto A. A, B: samples ({ p, n, count }, world); spacing: typical distance between A's samples.
 * opts: level, pairs (see fromPairs), surfaces (fit the surfaces too, with pairs; default on), tol (how far
 * apart surfaces may still be matched, m; default 3 × spacing), start: 'auto' (as placed if it clearly fits,
 * else search), 'current' (only refine where it is) or 'search' (also try every turn).
 * With pairs, the fit starts from them and they keep pulling. The candidates are ranked by agreement — most
 * of B on A's surface, little of it cutting through. Returns the best ({ M, rms, inliers, agree, from, good,
 * pairErr }) with .cands: the distinct candidates, best first (at most 3).
 */
export function align(A, B, opts = {}) {
  const s = opts.spacing, progress = opts.progress || (() => {}), pairs = opts.pairs || [];
  const tol = opts.tol > 0 ? opts.tol : s * 3;
  const A1 = sub(A, 4), B1 = sub(B, 4), s1 = s * 2; // sparse: a quarter of the samples (twice the spacing)
  const grid1 = new Grid(A1.p, Math.max(s1 * 6, tol)), grid = new Grid(A.p, tol);
  const good = (r) => r.pairs >= 20 && r.agree.agree >= 0.08 * B.count && r.agree.conflict <= 0.5 * r.agree.agree;
  const finish = (r, from) => {
    r.from = from;
    r.agree = agreement(A, B, r.M, s * 4, Math.max(s * 1.5, tol / 2));
    r.score = (r.pairs < 20 && !pairs.length) || !isFinite(r.rms) ? -Infinity : r.agree.score;
    r.good = pairs.length ? true : good(r);
    r.pairErr = pairErrors(pairs, r.M);
    opts.onTry?.(r);
    return r;
  };
  const fit = (M0, from) => {
    const r1 = icp(A1, grid1, B1, M0, { level: opts.level, maxD: Math.max(s1 * 6, tol), minD: s1, iters: 40, pairs });
    const r = icp(A, grid, B, r1.M, { level: opts.level, maxD: tol, minD: Math.min(s * 0.5, tol / 4), iters: 30, pairs });
    return finish(r, from);
  };
  progress(0.05);
  const all = [];
  if (pairs.length) {
    const M0 = fromPairs(pairs, opts.level !== false);
    if (opts.surfaces === false) {
      const r = { M: M0, rms: NaN, inliers: 0, pairs: 0 };
      all.push(finish(r, `${pairs.length} point pair${pairs.length > 1 ? 's' : ''}`));
      all[0].rms = all[0].pairErr.length ? Math.sqrt(all[0].pairErr.reduce((t, e) => t + e * e, 0) / all[0].pairErr.length) : NaN;
    } else all.push(fit(M0, `${pairs.length} point pair${pairs.length > 1 ? 's' : ''} + surfaces`));
    return withCands(all, s);
  }
  // as placed: kept when it lies on A clearly — or, when it was already roughly in place, agrees clearly
  // better than before (scans of a changing place never agree everywhere)
  const start = agreement(A, B, identity(), s * 4, s * 1.5);
  const here = fit(identity(), 'as placed');
  if (!here.good && here.pairs >= 20 && here.agree.agree >= 0.08 * B.count && start.agree >= 0.04 * B.count && here.score > start.score + 0.05) here.good = true;
  all.push(here);
  if (opts.start === 'current' || (opts.start !== 'search' && here.good)) return withCands(all, s);
  progress(0.2);
  const cands = coarse(A1, B1, { keep: 4 });
  cands.forEach((c, i) => {
    opts.onCoarse?.(c);
    all.push(fit(c.M, `turned ${Math.round(c.deg)}°`));
    progress(0.25 + 0.75 * (i + 1) / cands.length);
  });
  return withCands(all, s);
}

/** The best, with .cands: the distinct results (not the same placement twice), best first, at most 3. */
function withCands(all, s) {
  all.sort((a, b) => b.score - a.score);
  const out = [];
  for (const r of all) {
    if (!isFinite(r.score) && out.length) continue;
    if (out.some((o) => same(o.M, r.M, s * 10))) continue;
    out.push(r);
    if (out.length >= 3) break;
  }
  const best = out[0];
  best.cands = out;
  return best;
}
function same(M, N, d) {
  const dt = Math.hypot(M[12] - N[12], M[13] - N[13], M[14] - N[14]);
  const dr = Math.abs(M[0] - N[0]) + Math.abs(M[2] - N[2]) + Math.abs(M[8] - N[8]) + Math.abs(M[5] - N[5]);
  return dt < d && dr < 0.05;
}

/** Distance from each of B's samples (placed by M) to the nearest of A's within maxD (−1: none). */
export function distances(A, B, M, maxD) {
  const grid = new Grid(A.p, maxD), pb = apply(M, B.p, new Float32Array(B.p.length)), d = new Float32Array(B.count);
  for (let i = 0; i < B.count; i++) {
    const j = grid.nearest(pb[3 * i], pb[3 * i + 1], pb[3 * i + 2], maxD);
    d[i] = j < 0 ? -1 : Math.hypot(pb[3 * i] - A.p[3 * j], pb[3 * i + 1] - A.p[3 * j + 1], pb[3 * i + 2] - A.p[3 * j + 2]);
  }
  return { p: pb, d };
}
