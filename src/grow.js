// Mesh edit → Grow / Shrink (an action on the selection, in the panel's Tools; ⌘+ / ⌘−): take in more of the
// points / edges / faces around the selection, or give some back. Two ways to count "around": Rings — steps
// along the mesh's edges — and Distance — how far along the surface (the edges) from the selection.
// Every grow is one ⌘Z (the selection's own history). Randomize (0–1) dissolves the new border: each point a grow
// takes in is left out at random, more often the further out it lies; a shrink leaves some of what it gives back,
// more of it near the old border. With Symmetry on, twins share their chance, so the result stays mirrored.
import * as THREE from 'three';
import { settings, setSetting } from './settings.js';
import { meshSymPlane, twins } from './meshsym.js';

/** Welded point → its neighbours along edges (cached on the mesh data). */
function adjacency(vs, d) {
  const el = vs.elements(d);
  if (d.adj?.el === el) return d.adj;
  const E = el.edges, deg = new Uint32Array(d.ng + 1);
  for (let i = 0; i < E.length; i++) deg[E[i] + 1]++;
  for (let g = 0; g < d.ng; g++) deg[g + 1] += deg[g];
  const nb = new Uint32Array(E.length), fill = deg.slice(0, d.ng);
  for (let i = 0; i < E.length; i += 2) { nb[fill[E[i]]++] = E[i + 1]; nb[fill[E[i + 1]]++] = E[i]; }
  return (d.adj = { el, off: deg, nb });
}

/** The points in the scene (the mesh may be moved or scaled). */
function worldPoints(vs, d) {
  vs.mesh.updateWorldMatrix(true, false);
  const M = vs.mesh.matrixWorld, out = new Float32Array(d.ng * 3), v = new THREE.Vector3();
  for (let g = 0; g < d.ng; g++) { v.fromArray(d.gp, 3 * g).applyMatrix4(M); out[3 * g] = v.x; out[3 * g + 1] = v.y; out[3 * g + 2] = v.z; }
  return out;
}

/** Shortest distance along edges from the sources (dist 0) to every point, up to max. */
function spread(d, A, W, dist, max) {
  const heap = [], push = (g, k) => { heap.push([k, g]); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  for (let g = 0; g < d.ng; g++) if (dist[g] === 0) push(g, 0);
  while (heap.length) {
    const [k, g] = pop();
    if (k > dist[g]) continue;
    for (let j = A.off[g]; j < A.off[g + 1]; j++) {
      const n = A.nb[j];
      const dx = W[3 * n] - W[3 * g], dy = W[3 * n + 1] - W[3 * g + 1], dz = W[3 * n + 2] - W[3 * g + 2];
      const nk = k + Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (nk < dist[n] && nk <= max) { dist[n] = nk; push(n, nk); }
    }
  }
}

/** The base selection grown by amount: rings (whole steps) or a distance (scene metres); negative shrinks. */
/** A small seeded random (the same seed: the same pattern — a Randomize slider moves smoothly). */
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function grown(vs, d, base, mode, amount, random = 0, seed = 1) {
  const A = adjacency(vs, d), used = d.used;
  let sel = base.slice();
  if (!amount) return sel;
  const depth = random > 0 ? new Float32Array(d.ng) : null; // how far into the change each changed point is (0–1)
  if (mode === 'rings') {
    const n = Math.round(Math.abs(amount)), grow = amount > 0;
    for (let s = 0; s < n; s++) {
      const next = sel.slice();
      for (let g = 0; g < d.ng; g++) {
        if (!used[g] || !sel[g]) continue;
        for (let j = A.off[g]; j < A.off[g + 1]; j++) {
          const nb = A.nb[j];
          if (grow && !sel[nb] && used[nb]) next[nb] = 1;
          if (!grow && !sel[nb] && used[nb]) { next[g] = 0; break; }
        }
      }
      if (depth) for (let g = 0; g < d.ng; g++) if (next[g] !== sel[g]) depth[g] = (s + 0.5) / n;
      sel = next;
    }
  } else {
    const W = worldPoints(vs, d), dist = new Float64Array(d.ng).fill(Infinity), r = Math.abs(amount);
    if (amount > 0) {
      for (let g = 0; g < d.ng; g++) if (sel[g]) dist[g] = 0;
      spread(d, A, W, dist, r);
      for (let g = 0; g < d.ng; g++) if (used[g] && dist[g] <= r) { if (depth && !sel[g]) depth[g] = dist[g] / r; sel[g] = 1; }
    } else { // shrink: drop the selected points within r of an unselected one
      for (let g = 0; g < d.ng; g++) if (used[g] && !sel[g]) dist[g] = 0;
      spread(d, A, W, dist, r);
      for (let g = 0; g < d.ng; g++) if (sel[g] && dist[g] <= r) { if (depth) depth[g] = dist[g] / r; sel[g] = 0; }
    }
  }
  if (depth) { // dissolve the changed band: a grown point stays with 1 − random·depth, a shrunk one with random·(1 − depth)
    const sp = meshSymPlane(vs), tw = sp ? twins(d, sp) : null, roll = new Float32Array(d.ng);
    const rnd = rng(seed);
    for (let g = 0; g < d.ng; g++) roll[g] = rnd();
    if (tw) for (let g = 0; g < d.ng; g++) if (tw[g] >= 0) roll[g] = roll[Math.min(g, tw[g])];
    for (let g = 0; g < d.ng; g++) {
      if (sel[g] === base[g] || !used[g]) continue;
      const t = Math.min(1, Math.max(0.02, depth[g]));
      if (sel[g] && roll[g] < random * t) sel[g] = 0; // grown: left out
      else if (!sel[g] && roll[g] < random * (1 - t)) sel[g] = 1; // shrunk: kept
    }
  }
  if (vs.selType === 'edge' || vs.selType === 'face') sel = vs.whole(d, sel); // only whole edges / faces
  return sel;
}

/** Grow (or shrink) the selection once by the panel's amount — one ⌘Z. Its settings then show in the panel, and
 *  changing them redoes this grow (growLive / regrow). */
export function growOnce(app, sign) {
  const vs = app.vsel;
  vs.syncMesh();
  const d = vs.data();
  if (!d || !vs.count) { app.toast('Select something to grow first', '', 1400); return; }
  const before = vs.count, st = app.undoStack || [];
  const gl = { sign, base: vs.sel.slice(), prevRec: vs._rec, geom: d.geom, below: st[st.length - 1], seed: (Math.random() * 2 ** 31) | 0 };
  apply(vs, d, gl);
  vs.lastGrow = gl;
  vs.render();
  if (vs.count === before) app.toast(sign > 0 ? 'Nothing more around it' : 'Nothing left to give back', '', 1100);
}

function apply(vs, d, gl) {
  const mode = settings.growMode || 'rings', amt = gl.sign * (mode === 'rings' ? settings.growRings : settings.growDist);
  const st = vs.app.undoStack || [], n = st.length;
  vs.sel = grown(vs, d, gl.base, mode, amt, +settings.growRandom || 0, gl.seed);
  vs.lastWeld = null; vs.recount(); vs.recordSel();
  gl.entry = st.length > n ? st[st.length - 1] : null;
}

/** The last Grow / Shrink can still be adjusted (nothing else happened since). */
export function growLive(vs) {
  const gl = vs.lastGrow, st = vs.app.undoStack || [];
  if (!gl || vs.mesh?.geometry !== gl.geom) return null;
  return st[st.length - 1] === (gl.entry || gl.below) ? gl : null;
}

/** Redo the last Grow / Shrink with the panel's settings now (the same one ⌘Z). quiet: a slider is being dragged
 *  (the canvas follows, the panel stays). */
export function regrow(app, quiet = false) {
  const vs = app.vsel, gl = growLive(vs), d = vs.data();
  if (!gl || !d || gl.base.length !== d.ng) return;
  const st = app.undoStack || [];
  if (gl.entry) st.pop();
  vs._rec = gl.prevRec;
  vs._quiet = quiet;
  try { apply(vs, d, gl); } finally { vs._quiet = false; }
  if (!quiet) vs.render();
}
