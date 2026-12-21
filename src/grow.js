// Mesh edit → Grow: take in more of the points / edges / faces around the selection (or give some back).
// Two ways to count "around": Rings — steps along the mesh's edges — and Distance — how far along the
// surface (the edges) from the selection. A blue dot beside the selection: drag it away from the selection's
// middle to grow, back towards it to shrink (a ring shows the reach); or set the amount in the panel and press
// Grow / Shrink. Every grow is one ⌘Z (the selection's own history).
import * as THREE from 'three';
import { settings, setSetting } from './settings.js';
import { formatLen } from './scale.js';

const RING_PX = 28; // a drag this far is one ring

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
export function grown(vs, d, base, mode, amount) {
  const A = adjacency(vs, d), used = d.used;
  let sel = base.slice();
  if (!amount) return sel;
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
      sel = next;
    }
  } else {
    const W = worldPoints(vs, d), dist = new Float64Array(d.ng).fill(Infinity), r = Math.abs(amount);
    if (amount > 0) {
      for (let g = 0; g < d.ng; g++) if (sel[g]) dist[g] = 0;
      spread(d, A, W, dist, r);
      for (let g = 0; g < d.ng; g++) if (used[g] && dist[g] <= r) sel[g] = 1;
    } else { // shrink: drop the selected points within r of an unselected one
      for (let g = 0; g < d.ng; g++) if (used[g] && !sel[g]) dist[g] = 0;
      spread(d, A, W, dist, r);
      for (let g = 0; g < d.ng; g++) if (sel[g] && dist[g] <= r) sel[g] = 0;
    }
  }
  if (vs.selType === 'edge' || vs.selType === 'face') sel = vs.whole(d, sel); // only whole edges / faces
  return sel;
}

/** The amount as words: "+2 rings", "−12 cm". */
export function growLabel(mode, amount) {
  const sign = amount > 0 ? '+' : amount < 0 ? '−' : '';
  if (mode === 'rings') { const n = Math.abs(Math.round(amount)); return `${sign}${n} ring${n === 1 ? '' : 's'}`; }
  return `${sign}${formatLen(Math.abs(amount))}`;
}

/** Grow (or shrink) the selection once by the panel's amount — one ⌘Z. */
export function growOnce(app, sign) {
  const vs = app.vsel;
  vs.syncMesh();
  const d = vs.data();
  if (!d || !vs.count) { app.toast('Select something to grow first', '', 1400); return; }
  const mode = settings.growMode || 'rings', amt = sign * (mode === 'rings' ? settings.growRings : settings.growDist);
  const before = vs.count;
  vs.sel = grown(vs, d, vs.sel, mode, amt);
  vs.lastWeld = null; vs.recount(); vs.recordSel(); vs.render();
  if (vs.count === before) app.toast(sign > 0 ? 'Nothing more around it' : 'Nothing left to give back', '', 1100);
}

/** The Grow dot: beside the selection; drag it out to grow, back in to shrink. */
export class GrowHandle {
  constructor(app) {
    this.app = app;
    this.dot = document.createElement('div');
    this.dot.className = 'grow-dot';
    this.dot.title = 'Drag away from the selection to grow it, back towards it to shrink';
    this.ring = document.createElement('div');
    this.ring.className = 'grow-ring';
    this.dot.hidden = this.ring.hidden = true;
    document.body.append(this.ring, this.dot);
    this.dot.addEventListener('pointerdown', (e) => this.drag(e));
    app.viewer.onUpdate(() => this.update());
  }

  get wanted() {
    const a = this.app, vs = a.vsel;
    return !!(a.meshEdit && a.tool === 'meshop' && settings.meshOp === 'grow' && a.mode.orbit && vs.count && vs.mesh && !a.spacePan);
  }

  /** The selection's middle and its screen box (CSS px). */
  frame() {
    const vs = this.app.vsel, d = vs.data();
    if (!d || !vs.sel || vs.sel.length !== d.ng) return null;
    const cam = this.app.viewer.camera, cv = this.app.viewer.renderer.domElement.getBoundingClientRect();
    vs.mesh.updateWorldMatrix(true, false);
    const M = vs.mesh.matrixWorld, v = new THREE.Vector3(), c = new THREE.Vector3();
    let n = 0, x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    const step = Math.max(1, Math.floor(vs.count / 4000));
    let k = 0;
    for (let g = 0; g < d.ng; g++) {
      if (!vs.sel[g] || (k++ % step)) continue;
      v.fromArray(d.gp, 3 * g).applyMatrix4(M); c.add(v); n++;
      v.project(cam);
      if (v.z > 1) continue;
      const x = cv.left + (v.x * 0.5 + 0.5) * cv.width, y = cv.top + (-v.y * 0.5 + 0.5) * cv.height;
      x1 = Math.min(x1, x); x2 = Math.max(x2, x); y1 = Math.min(y1, y); y2 = Math.max(y2, y);
    }
    if (!n || x1 > x2) return null;
    c.multiplyScalar(1 / n);
    const s = c.clone().project(cam);
    if (s.z > 1) return null;
    const cx = cv.left + (s.x * 0.5 + 0.5) * cv.width, cy = cv.top + (-s.y * 0.5 + 0.5) * cv.height;
    // scene metres per screen pixel at the middle
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
    const s2 = c.clone().add(right).project(cam);
    const pxPerM = Math.abs(s2.x - s.x) * 0.5 * cv.width || 1;
    return { cx, cy, r0: Math.max(24, Math.hypot(x2 - cx, y2 - cy, 0) * 0.75 + 20), mPerPx: 1 / pxPerM };
  }

  update() {
    if (this.dragging) return;
    const f = this.wanted && this.frame();
    this.dot.hidden = !f; this.ring.hidden = true;
    if (!f) return;
    const a = -Math.PI / 4; // up and to the right of the middle
    this.place(this.dot, f.cx + Math.cos(a) * f.r0, f.cy + Math.sin(a) * f.r0);
  }

  place(el, x, y) { el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`; }

  hit(x, y) {
    if (this.dot.hidden) return false;
    const r = this.dot.getBoundingClientRect();
    return Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2)) < 14;
  }

  /** Dragging the dot (or the selection): the reach follows the pointer's distance from the selection's middle. */
  drag(e0) {
    const app = this.app, vs = app.vsel;
    e0.preventDefault(); e0.stopPropagation();
    vs.syncMesh();
    const d = vs.data(), f = this.frame();
    if (!d || !f || !vs.count) return;
    const base = vs.sel.slice(), mode = settings.growMode || 'rings';
    const start = Math.hypot(e0.clientX - f.cx, e0.clientY - f.cy);
    const tip = document.createElement('div');
    tip.className = 'gizmo-tip';
    document.body.appendChild(tip);
    this.dragging = true; vs._grow = true;
    this.dot.classList.add('drag');
    this.ring.hidden = false;
    let amt = 0, last = null;
    const show = (x, y) => {
      tip.innerHTML = `<span class="gt-note">Grow</span><span class="gt-item">${growLabel(mode, amt)}</span><span class="gt-note">${vs.countLabel()} · out: more · in: less · Esc</span>`;
      tip.style.transform = `translate(${Math.round(x + 16)}px, ${Math.round(y + 20)}px)`;
    };
    const move = (e) => {
      const r = Math.hypot(e.clientX - f.cx, e.clientY - f.cy), dr = r - start;
      let next = mode === 'rings' ? Math.trunc(dr / RING_PX) : dr * f.mPerPx;
      if (mode !== 'rings') next = Math.abs(next) < 1e-6 ? 0 : +(e.shiftKey ? Math.round(next / 0.01) * 0.01 : next).toPrecision(3);
      this.place(this.dot, e.clientX, e.clientY);
      const rr = Math.max(4, r);
      this.ring.style.width = this.ring.style.height = `${2 * rr}px`;
      this.place(this.ring, f.cx - rr, f.cy - rr);
      if (next !== last) {
        last = amt = next;
        vs.sel = grown(vs, d, base, mode, amt);
        vs.lastWeld = null; vs.recount(); vs.render?.();
      }
      show(e.clientX, e.clientY);
    };
    const end = (ok) => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('keydown', key, true);
      tip.remove();
      this.dragging = false; vs._grow = false;
      this.dot.classList.remove('drag');
      this.ring.hidden = true;
      if (!ok) { vs.sel = base; vs.recount(); vs.render(); app.toast('Grow cancelled', '', 900); return; }
      if (amt) {
        if (mode === 'rings') setSetting('growRings', Math.max(1, Math.abs(amt))); else setSetting('growDist', Math.abs(amt));
        vs.recordSel(); vs.render();
      }
    };
    const up = () => end(true);
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); end(false); } };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('keydown', key, true);
    move(e0);
  }
}
