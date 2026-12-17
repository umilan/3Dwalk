// Lidar Heal — the geometry side, without three.js (also runs in node for tests):
// weld a shattered scan into one continuous mesh, cut it into a few large charts and pack them into one atlas.

/**
 * Weld by position (tolerance tol): one vertex per place, triangles without the degenerate and doubled ones.
 * P: positions (xyz per original vertex), I: triangles (original vertex ids).
 * Returns { W: welded positions, T: triangles (welded ids), src: original triangle of each kept triangle }.
 */
export function weld(P, I, tol) {
  const n = P.length / 3, inv = 1 / tol, map = new Map(), wid = new Int32Array(n), W = [];
  for (let i = 0; i < n; i++) {
    const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
    const k = `${Math.round(x * inv)},${Math.round(y * inv)},${Math.round(z * inv)}`;
    let j = map.get(k);
    if (j === undefined) { j = W.length / 3; map.set(k, j); W.push(x, y, z); }
    wid[i] = j;
  }
  const nf = I.length / 3, T = new Uint32Array(I.length), src = new Uint32Array(nf), seen = new Set();
  let m = 0;
  for (let f = 0; f < nf; f++) {
    const a = wid[I[3 * f]], b = wid[I[3 * f + 1]], c = wid[I[3 * f + 2]];
    if (a === b || b === c || a === c) continue;
    // the same triangle twice (scans export doubled faces): keep the first
    const lo = Math.min(a, b, c), hi = Math.max(a, b, c), mid = a + b + c - lo - hi;
    const key = `${lo},${mid},${hi}`;
    if (seen.has(key)) continue;
    seen.add(key);
    T[3 * m] = a; T[3 * m + 1] = b; T[3 * m + 2] = c; src[m] = f; m++;
  }
  return { W: new Float32Array(W), T: T.slice(0, 3 * m), src: src.slice(0, m), wid };
}

/** Unit normals and areas of the triangles. */
function faceInfo(W, T) {
  const nf = T.length / 3, N = new Float32Array(3 * nf), A = new Float64Array(nf);
  for (let f = 0; f < nf; f++) {
    const a = 3 * T[3 * f], b = 3 * T[3 * f + 1], c = 3 * T[3 * f + 2];
    const ux = W[b] - W[a], uy = W[b + 1] - W[a + 1], uz = W[b + 2] - W[a + 2];
    const vx = W[c] - W[a], vy = W[c + 1] - W[a + 1], vz = W[c + 2] - W[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz);
    A[f] = l / 2;
    if (l > 0) { N[3 * f] = nx / l; N[3 * f + 1] = ny / l; N[3 * f + 2] = nz / l; }
  }
  return { N, A };
}

/** Neighbour across each edge (−1: border, or an edge shared by more than two triangles). */
function neighbours(T, nv) {
  const nf = T.length / 3, nb = new Int32Array(3 * nf).fill(-1), first = new Map(), many = new Set();
  for (let h = 0; h < 3 * nf; h++) {
    const f = (h / 3) | 0, k = h % 3, a = T[h], b = T[3 * f + (k + 1) % 3], key = a < b ? a * nv + b : b * nv + a;
    const o = first.get(key);
    if (o === undefined) first.set(key, h);
    else if (nb[o] < 0 && !many.has(key)) { nb[o] = f; nb[h] = (o / 3) | 0; }
    else { many.add(key); nb[o] = -1; nb[h] = -1; }
  }
  // edges of more than two triangles: no neighbours across them (the second's link is cut too)
  if (many.size) for (let h = 0; h < 3 * nf; h++) {
    const f = (h / 3) | 0, k = h % 3, a = T[h], b = T[3 * f + (k + 1) % 3];
    if (many.has(a < b ? a * nv + b : b * nv + a)) nb[h] = -1;
  }
  return nb;
}

/**
 * Charts: grow from a seed over neighbours that face the chart's mean direction (within `angle` degrees, and
 * within `drift` of the seed), so each chart projects flat onto its plane without folding.
 * Returns { chart: chart id per triangle, axes: [nx, ny, nz] per chart, count }.
 */
export function charts(W, T, opts = {}) {
  const nf = T.length / 3, nv = W.length / 3;
  const { N, A } = faceInfo(W, T);
  const nb = neighbours(T, nv);
  const cosA = Math.cos((opts.angle ?? 44) * Math.PI / 180), cosD = Math.cos((opts.drift ?? 60) * Math.PI / 180), cosOk = 0.2;
  const chart = new Int32Array(nf).fill(-1), axes = [];
  const queue = new Int32Array(nf);
  let count = 0;
  // seeds: the triangles in order — but flat, large ones first make larger charts
  const order = new Uint32Array(nf);
  for (let f = 0; f < nf; f++) order[f] = f;
  let changed = true;
  while (changed) {
    changed = false;
    for (let s = 0; s < nf; s++) {
      const seed = order[s];
      if (chart[seed] >= 0) continue;
      changed = true;
      const c = count++;
      let ax = N[3 * seed] * A[seed], ay = N[3 * seed + 1] * A[seed], az = N[3 * seed + 2] * A[seed];
      const sx = N[3 * seed], sy = N[3 * seed + 1], sz = N[3 * seed + 2];
      let qh = 0, qt = 0;
      queue[qt++] = seed; chart[seed] = c;
      if (!(A[seed] > 0)) { axes.push(sx || 0, sy || 0, sz || 1); continue; } // a sliver alone
      while (qh < qt) {
        const f = queue[qh++];
        const al = Math.hypot(ax, ay, az) || 1, mx = ax / al, my = ay / al, mz = az / al;
        for (let k = 0; k < 3; k++) {
          const g = nb[3 * f + k];
          if (g < 0 || chart[g] >= 0 || !(A[g] > 0)) continue;
          const gx = N[3 * g], gy = N[3 * g + 1], gz = N[3 * g + 2];
          if (gx * mx + gy * my + gz * mz < cosA || gx * sx + gy * sy + gz * sz < cosD) continue;
          chart[g] = c; queue[qt++] = g;
          ax += gx * A[g]; ay += gy * A[g]; az += gz * A[g];
        }
      }
      const al = Math.hypot(ax, ay, az) || 1, mx = ax / al, my = ay / al, mz = az / al;
      axes.push(mx, my, mz);
      // the mean moved: a triangle that no longer faces it would fold — it starts a chart of its own later
      for (let q = 1; q < qt; q++) {
        const g = queue[q];
        if (N[3 * g] * mx + N[3 * g + 1] * my + N[3 * g + 2] * mz < cosOk) chart[g] = -1;
      }
    }
  }
  // tiny charts (a triangle or two between larger ones): join a neighbour they still face
  const size = new Int32Array(count);
  for (let f = 0; f < nf; f++) size[chart[f]]++;
  for (let pass = 0; pass < 3; pass++) {
    for (let f = 0; f < nf; f++) {
      const c = chart[f];
      if (size[c] > 4) continue;
      let best = -1, bd = cosOk + 0.15;
      for (let k = 0; k < 3; k++) {
        const g = nb[3 * f + k];
        if (g < 0) continue;
        const h = chart[g];
        if (h === c || size[h] <= size[c]) continue;
        const d = N[3 * f] * axes[3 * h] + N[3 * f + 1] * axes[3 * h + 1] + N[3 * f + 2] * axes[3 * h + 2];
        if (d > bd) { bd = d; best = h; }
      }
      if (best >= 0) { size[c]--; size[best]++; chart[f] = best; }
    }
  }
  // number them again without the emptied ones
  const re = new Int32Array(count).fill(-1), ax2 = [];
  let m = 0;
  for (let f = 0; f < nf; f++) {
    const c = chart[f];
    if (re[c] < 0) { re[c] = m++; ax2.push(axes[3 * c], axes[3 * c + 1], axes[3 * c + 2]); }
    chart[f] = re[c];
  }
  return { chart, axes: ax2, count: m, N, A };
}

/**
 * Flatten each chart onto its plane, turn it to its smallest box and pack all into a square atlas.
 * Returns the new vertices ({ vw: welded vertex of each, uv }) and triangles (new vertex ids).
 * pad: texels between charts at the given size.
 */
export function layout(W, T, ch, size, pad = 4) {
  const nf = T.length / 3, nv = W.length / 3, { chart, axes, count } = ch;
  // triangles by chart
  const off = new Uint32Array(count + 1);
  for (let f = 0; f < nf; f++) off[chart[f] + 1]++;
  for (let c = 0; c < count; c++) off[c + 1] += off[c];
  const items = new Uint32Array(nf), fill = off.slice(0, count);
  for (let f = 0; f < nf; f++) items[fill[chart[f]]++] = f;
  // new vertices: one per (chart, welded vertex)
  const stamp = new Int32Array(nv).fill(-1), local = new Int32Array(nv);
  const vw = [], U = [], NT = new Uint32Array(3 * nf);
  const box = new Float64Array(4 * count); // per chart: minx, miny, w, h (in units)
  const vOff = new Uint32Array(count + 1);
  for (let c = 0; c < count; c++) {
    const nx = axes[3 * c], ny = axes[3 * c + 1], nz = axes[3 * c + 2];
    // a basis of the plane
    let tx, ty, tz;
    if (Math.abs(nx) < 0.9) { tx = 0; ty = -nz; tz = ny; } else { tx = nz; ty = 0; tz = -nx; }
    const tl = Math.hypot(tx, ty, tz); tx /= tl; ty /= tl; tz /= tl;
    const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
    const first = vw.length;
    vOff[c] = first;
    for (let i = off[c]; i < off[c + 1]; i++) {
      const f = items[i];
      for (let k = 0; k < 3; k++) {
        const v = T[3 * f + k];
        if (stamp[v] !== c) {
          stamp[v] = c; local[v] = vw.length; vw.push(v);
          const x = W[3 * v], y = W[3 * v + 1], z = W[3 * v + 2];
          U.push(x * tx + y * ty + z * tz, x * bx + y * by + z * bz);
        }
        NT[3 * f + k] = local[v];
      }
    }
    // turn to the principal direction: a tighter box
    const last = vw.length;
    let mx = 0, my = 0;
    for (let i = first; i < last; i++) { mx += U[2 * i]; my += U[2 * i + 1]; }
    mx /= (last - first); my /= (last - first);
    let sxx = 0, sxy = 0, syy = 0;
    for (let i = first; i < last; i++) { const x = U[2 * i] - mx, y = U[2 * i + 1] - my; sxx += x * x; sxy += x * y; syy += y * y; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), co = Math.cos(th), si = Math.sin(th);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = first; i < last; i++) {
      const x = U[2 * i] - mx, y = U[2 * i + 1] - my, rx = x * co + y * si, ry = -x * si + y * co;
      U[2 * i] = rx; U[2 * i + 1] = ry;
      if (rx < x0) x0 = rx; if (rx > x1) x1 = rx; if (ry < y0) y0 = ry; if (ry > y1) y1 = ry;
    }
    // wider than tall (lower shelves)
    if (y1 - y0 > x1 - x0) {
      for (let i = first; i < last; i++) { const x = U[2 * i], y = U[2 * i + 1]; U[2 * i] = y; U[2 * i + 1] = -x; }
      [x0, x1, y0, y1] = [y0, y1, -x1, -x0];
    }
    box[4 * c] = x0; box[4 * c + 1] = y0; box[4 * c + 2] = x1 - x0; box[4 * c + 3] = y1 - y0;
  }
  vOff[count] = vw.length;
  // pack: shelves, tallest first; the scale (texels per unit) as large as still fits
  const ord = Array.from({ length: count }, (_, i) => i).sort((a, b) => box[4 * b + 3] - box[4 * a + 3]);
  const place = new Float64Array(2 * count);
  const tryPack = (s) => {
    let x = 0, y = 0, rowH = 0;
    for (const c of ord) {
      const w = Math.ceil(box[4 * c + 2] * s) + 2 * pad, h = Math.ceil(box[4 * c + 3] * s) + 2 * pad;
      if (w > size) return false;
      if (x + w > size) { y += rowH; x = 0; rowH = 0; }
      if (rowH === 0) rowH = h;
      if (y + h > size) return false;
      place[2 * c] = x + pad; place[2 * c + 1] = y + pad;
      x += w;
    }
    return true;
  };
  let area = 0;
  for (let c = 0; c < count; c++) area += box[4 * c + 2] * box[4 * c + 3];
  let lo = 0, hi = size / Math.sqrt(Math.max(area, 1e-12)); // can't beat the boxes' area
  for (let it = 0; it < 30; it++) { const mid = (lo + hi) / 2; if (tryPack(mid)) lo = mid; else hi = mid; }
  const s = lo;
  tryPack(s);
  const uv = new Float32Array(U.length);
  for (let c = 0; c < count; c++) {
    const ox = place[2 * c] - box[4 * c] * s, oy = place[2 * c + 1] - box[4 * c + 1] * s;
    for (let i = vOff[c]; i < vOff[c + 1]; i++) { uv[2 * i] = (U[2 * i] * s + ox) / size; uv[2 * i + 1] = (U[2 * i + 1] * s + oy) / size; }
  }
  return { vw: Uint32Array.from(vw), uv, T: NT, scale: s };
}
