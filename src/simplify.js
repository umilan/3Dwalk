// Simplify brush: thin out a mesh where you brush, keeping its shape.
// Each dab collapses short edges inside the brush (half-edge collapses: a vertex merges into a neighbour, so no
// vertex moves and texture coordinates stay valid) until the edges reach the spacing of the mesh around the brush
// (or a spacing picked from the model). A collapse is allowed only when the surface stays within the "Keep shape"
// tolerance (quadric error), no triangle flips or turns into a sliver, and the vertex is not on an open edge or a
// texture seam. Vertices outside the brush are never touched, so the edit blends into the rest of the mesh.
// Merge layers (option): a surface hidden right behind the one under the brush (within Depth, any object) is
// removed first, so doubled scan layers or two sheets lying on each other become one surface.
// In mesh edit with Symmetry on, every dab is repeated at the mirrored spot (the same plane Sculpt uses).
// Refine (the opposite, refine.js): the same brush splits long edges instead — Shift+drag, or the panel's Refine.
// Alt+drag always simplifies; a plain drag does what the panel's Simplify | Refine switch says.
import { bindBrushKeys } from './brushkeys.js';
import { markEdited } from './meshsave.js';
import * as THREE from 'three';
import { formatLen } from './scale.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { settings, setSetting } from './settings.js';
import { icon } from './icons.js';
import { symPlane, mirrorPoint } from './symmetry.js';
import { RefineStroke } from './refine.js';
import { geomState, setGeomState } from './geomstate.js';

const state = new WeakMap();      // geometry → persistent work state (see prepare)
const simplified = new WeakSet(); // geometries with unused vertices (the exporter compacts them)
const MAX_PER_DAB = 6000;

/** Another tool changed this geometry's triangles or positions: forget the simplify state, compact it on export. */
export function geometryEdited(geom) {
  state.delete(geom);
  simplified.add(geom);
  delete geom.userData.paintBvh;
  geom.userData.editVer = (geom.userData.editVer || 0) + 1;
  markEdited(geom); // kept with the session (meshsave.js)
}

/** The exporter's copy of a simplified geometry: only the vertices still in use. Others are returned as they are. */
export function compactGeometry(geom) {
  if (!geom || !simplified.has(geom) || !geom.index) return geom;
  const idx = geom.index.array, n = geom.index.count, nv = geom.attributes.position.count;
  const remap = new Int32Array(nv).fill(-1);
  let k = 0;
  for (let i = 0; i < n; i++) if (remap[idx[i]] < 0) remap[idx[i]] = k++;
  const g = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(geom.attributes)) {
    const s = a.itemSize, src = a.isInterleavedBufferAttribute ? null : a.array;
    const arr = new a.array.constructor(k * s);
    for (let v = 0; v < nv; v++) {
      const t = remap[v];
      if (t < 0) continue;
      if (src) for (let c = 0; c < s; c++) arr[t * s + c] = src[v * s + c];
      else for (let c = 0; c < s; c++) arr[t * s + c] = a.getComponent(v, c);
    }
    g.setAttribute(name, new THREE.BufferAttribute(arr, s, a.normalized));
  }
  const out = k > 65535 ? new Uint32Array(n) : new Uint16Array(n);
  for (let i = 0; i < n; i++) out[i] = remap[idx[i]];
  g.setIndex(new THREE.BufferAttribute(out, 1));
  for (const gr of geom.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
  g.name = geom.name; g.userData = { ...geom.userData }; delete g.userData.paintBvh;
  if (geom.userData.quads) { // a parametric shape's quads, on the new vertex numbers (those still in use)
    const q = geom.userData.quads, nq = [];
    for (let i = 0; i < q.length; i += 4) if (q[i] < nv && remap[q[i]] >= 0 && remap[q[i + 1]] >= 0 && remap[q[i + 2]] >= 0 && remap[q[i + 3]] >= 0) nq.push(remap[q[i]], remap[q[i + 1]], remap[q[i + 2]], remap[q[i + 3]]);
    g.userData.quads = nq;
  }
  if (geom.userData.ngons) { // larger faces too
    const s = geom.userData.ngons, ns = [];
    for (let i = 0; i < s.length;) { const n = s[i], c = Array.from(s.slice(i + 1, i + 1 + n)); if (c.every((v) => v < nv && remap[v] >= 0)) ns.push(n, ...c.map((v) => remap[v])); i += n + 1; }
    g.userData.ngons = ns;
  }
  return g;
}

export class Simplifier {
  constructor(app) {
    this.app = app;
    this.active = false;
    this.box = document.getElementById('simplify-box');
    this.ring = document.getElementById('simplify-ring');
    this.stroke = null;
    this.picking = false;
    this.lastSpacing = 0; // world metres used by the last stroke (shown in the box)
    this.bind();
    this.mod = null; // a key held: 'simplify' (Alt) or 'refine' (Shift) — what the next stroke does
    bindBrushKeys(this, 'simpSize', 8, 300, { alt: false });
    const setMod = (e) => {
      const m = this.active ? (e.altKey ? 'simplify' : e.shiftKey ? 'refine' : null) : null;
      if (m === this.mod) return;
      this.mod = m;
      if (this.active && !this.stroke) this.render();
    };
    window.addEventListener('keydown', (e) => { if (e.key === 'Alt' || e.key === 'Shift') { if (this.active && e.key === 'Alt') e.preventDefault(); setMod(e); } });
    window.addEventListener('keyup', (e) => { if (e.key === 'Alt' || e.key === 'Shift') setMod(e); });
    window.addEventListener('blur', () => setMod({}));
    window.addEventListener('pointermove', setMod, true);
    new ResizeObserver(() => { if (!this.box.hidden) document.documentElement.style.setProperty('--toolbox-h', `${this.box.classList.contains('docked') ? 0 : this.box.offsetHeight}px`); }).observe(this.box);
  }

  setActive(on) {
    this.active = on;
    this.box.hidden = !on;
    this.picking = false;
    if (!on) this.mod = null;
    if (!on) { this.endStroke(); this.ring.hidden = true; }
    else this.render();
    document.body.classList.toggle('tool-simplify', on);
  }

  // ---------------------------------------------------------------- UI
  /** What a plain drag does now: the key held (Alt: simplify · Shift: refine), else the panel's switch. */
  mode() { return this.mod || (settings.simpMode === 'refine' ? 'refine' : 'simplify'); }

  render() {
    const s = settings, refine = this.mode() === 'refine';
    const sp = s.simpSpacing > 0 ? `${fmtLen(s.simpSpacing)} picked` : this.lastSpacing ? `auto ≈ ${fmtLen(this.lastSpacing)}` : 'auto';
    const seg = (v, label, key, title) => `<button type="button" role="radio" aria-checked="${this.mode() === v}" class="${this.mode() === v ? 'active' : ''}" data-sm="${v}" title="${title}">${label} <kbd>${key}</kbd></button>`;
    this.box.innerHTML = `
      <div class="paint-row"><div class="segmented paint-mode simp-mode" role="radiogroup" aria-label="Brush does">
        ${seg('simplify', 'Simplify', 'Alt', 'Thin out the mesh where you brush (hold Alt to simplify whatever is chosen here)')}${seg('refine', 'Refine', '⇧', 'Add detail where you brush: long edges are split (hold Shift to refine whatever is chosen here)')}
      </div></div>
      <div class="paint-row paint-sliders">
        <label title="Brush size on screen">Size <input type="range" data-k="simpSize" min="8" max="300" step="1" value="${s.simpSize}"><output>${s.simpSize}</output></label>
        ${refine ? `<label title="Edge spacing: the spacing of the mesh under the brush (or the picked one) ÷ this">Finer <input type="range" data-k="refineMul" min="1" max="8" step="0.1" value="${s.refineMul}"><output>÷${(+s.refineMul).toFixed(1)}</output></label>`
    : `<label title="How far the surface may move: flat areas simplify fully, curved ones keep their shape">Keep shape <input type="range" data-k="simpTol" min="0" max="100" step="1" value="${tolToSlider(s.simpTol)}"><output>${fmtLen(s.simpTol)}</output></label>
        <label title="Edge spacing: × the spacing of the mesh around the brush (or the picked one)">Coarser <input type="range" data-k="simpMul" min="0.5" max="6" step="0.1" value="${s.simpMul}"><output>×${(+s.simpMul).toFixed(1)}</output></label>`}
      </div>
      ${refine ? '' : `<div class="paint-row paint-sliders">
        <label class="simp-merge" title="Also remove a surface hidden right behind the one you brush (double layers of a scan, two sheets on each other) — any object"><input type="checkbox" data-c="simpMerge"${s.simpMerge ? ' checked' : ''}> Merge layers</label>
        <label title="How far behind the surface a hidden layer is merged"${s.simpMerge ? '' : ' class="off"'}>Depth <input type="range" data-k="simpDepth" min="0" max="100" step="1" value="${tolToSlider(s.simpDepth)}"${s.simpMerge ? '' : ' disabled'}><output>${fmtLen(s.simpDepth)}</output></label>
      </div>`}
      <div class="paint-row">
        <span class="simp-spacing" title="Target edge length">Spacing: ${sp}</span>
        <button class="btn small paint-pick${this.picking ? ' on' : ''}" data-p="pick" title="Take the spacing from an area of the model with the density you want (then click there)">${icon('eyedropper')}<span>Pick spacing</span></button>
        ${s.simpSpacing > 0 ? '<button class="btn small" data-p="auto" title="Match the mesh around the brush again">Auto</button>' : ''}
      </div>
      <div class="paint-row">
        <span class="paint-tip">${this.tip()}</span>
        <button class="btn small" data-p="undo" title="Undo the last stroke (⌘Z)">Undo</button>
        <button class="btn small" data-p="close" title="⌘S saves the simplified model">Done</button>
      </div>`;
    this.box.querySelector('[data-p="pick"]').onclick = () => { this.picking = !this.picking; this.render(); };
    const auto = this.box.querySelector('[data-p="auto"]');
    if (auto) auto.onclick = () => { setSetting('simpSpacing', 0); this.render(); };
    const mc = this.box.querySelector('[data-c="simpMerge"]');
    if (mc) mc.onchange = (e) => { setSetting('simpMerge', e.target.checked); this.render(); };
    for (const b of this.box.querySelectorAll('[data-sm]')) b.onclick = () => { setSetting('simpMode', b.dataset.sm); this.render(); };
    this.box.querySelector('[data-p="undo"]').onclick = () => this.app.undoDelete();
    this.box.querySelector('[data-p="close"]').onclick = () => this.app.setTool(null);
    for (const r of this.box.querySelectorAll('input[type=range]')) {
      r.oninput = () => {
        const k = r.dataset.k;
        const v = k === 'simpTol' || k === 'simpDepth' ? sliderToTol(+r.value) : +r.value;
        setSetting(k, v);
        r.nextElementSibling.textContent = k === 'simpSize' ? r.value : k === 'simpTol' || k === 'simpDepth' ? fmtLen(v) : k === 'refineMul' ? `÷${v.toFixed(1)}` : `×${v.toFixed(1)}`;
        this.updateRing();
      };
    }
  }

  tip() {
    if (this.picking) return `${this.app.isTouch ? 'Tap' : 'Click'} an area whose density you want`;
    const refine = this.mode() === 'refine';
    if (this.app.isTouch) return refine ? 'Drag where you want more detail' : 'Drag over dense areas to thin them out';
    return `${refine ? 'Brush where you want more detail' : 'Brush over dense areas to thin them out'} · Alt+drag simplifies · Shift+drag refines${this.app.mode.orbit ? ' · right-drag orbits' : ''}`;
  }

  updateRing(x, y) {
    const r = this.ring;
    if (!this.active) { r.hidden = true; return; }
    if (x != null) { this._rx = x; this._ry = y; }
    const center = !this.app.mode.orbit && this.app.input.locked;
    const st = this.app.viewer.renderer.domElement.getBoundingClientRect();
    const px = center ? st.left + st.width / 2 : this._rx, py = center ? st.top + st.height / 2 : this._ry;
    if (px == null) { r.hidden = true; return; }
    const d = settings.simpSize * 2;
    r.hidden = false;
    r.style.width = r.style.height = `${d}px`;
    r.style.left = `${px - d / 2}px`; r.style.top = `${py - d / 2}px`;
  }

  // ---------------------------------------------------------------- input
  bind() {
    const app = this.app;
    const cv = app.viewer.renderer.domElement;
    cv.addEventListener('pointerdown', (e) => {
      if (!this.active || this.stroke) return;
      if (e.metaKey || e.ctrlKey) return; // ⌘/Ctrl+drag: orbit the view
      if (app.spacePan) return; // Space held: the drag pans the view (like Figma's hand tool)
      const locked = e.pointerType === 'mouse' && app.input.locked;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const pos = locked ? null : { x: e.clientX, y: e.clientY };
      const hit = this.hit(pos);
      if (!hit) return; // the sky: orbit / look as usual
      e.preventDefault(); e.stopImmediatePropagation();
      if (this.picking) { this.pickSpacing(hit); return; }
      const mode = e.altKey ? 'simplify' : e.shiftKey ? 'refine' : settings.simpMode === 'refine' ? 'refine' : 'simplify';
      const w = this.prepare(hit.mesh);
      if (!w) return;
      if (!locked) { try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic */ } }
      if (mode === 'refine') { this.startRefine(e, pos, locked, hit, w); return; }
      this.stroke = { id: e.pointerId, pos, last: pos, locked, mesh: hit.mesh, w, log: new Map(), normals: new Map(), removed: 0, lastDab: 0, target: 0, dirty: false, others: new Map() };
      this.beginStroke(this.stroke, hit);
      this.dab(hit);
      this.loop();
    }, true);
    window.addEventListener('pointermove', (e) => {
      if (this.active && e.target === cv && !(e.pointerType === 'mouse' && app.input.locked)) this.updateRing(e.clientX, e.clientY);
      const s = this.stroke;
      if (!s || e.pointerId !== s.id || s.locked) return;
      const to = { x: e.clientX, y: e.clientY };
      const from = s.last, step = Math.max(3, settings.simpSize * 0.5);
      const dist = Math.hypot(to.x - from.x, to.y - from.y);
      for (let t = step; t <= dist; t += step) {
        const p = { x: from.x + (to.x - from.x) * (t / dist), y: from.y + (to.y - from.y) * (t / dist) };
        const h = this.hit(p);
        if (h && (h.mesh === s.mesh || (settings.simpMerge && !s.r))) this.dab(h);
        s.last = p;
      }
      s.pos = to;
    }, true);
    const end = (e) => { if (this.stroke && e.pointerId === this.stroke.id) { this.endStroke(); app.toolDone(); } };
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
    cv.addEventListener('pointerleave', () => { if (!this.stroke && !app.input.locked) this.ring.hidden = true; });
  }

  loop() {
    const tick = () => {
      const s = this.stroke;
      if (!s) return;
      const now = performance.now();
      if (now - s.lastDab > 90) { const h = this.hit(s.locked ? null : s.pos); if (h && (h.mesh === s.mesh || (settings.simpMerge && !s.r))) this.dab(h); }
      if (now - (s.shown || 0) > 60) {
        if (s.r) { if (s.dirty) { s.r.write(THREE); s.dirty = false; } } // Refine: the grown mesh in new buffers
        else for (const c of [s, ...s.others.values()]) if (c.dirty) { this.show(c.w); c.dirty = false; }
        s.shown = now;
      }
      if (s.locked) this.updateRing();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  /** The surface under a screen point (null = the crosshair): { mesh, local, rLocal, scale } or null. */
  hit(pos) {
    const app = this.app;
    const h = app.pick(pos);
    const mesh = h?.object;
    if (app.meshEdit && mesh !== app.meshEdit) return null; // editing one mesh: only it
    if (!mesh?.isMesh || mesh.isInstancedMesh || mesh.isSkinnedMesh) return null;
    mesh.updateWorldMatrix(true, false);
    const scale = mesh.matrixWorld.getMaxScaleOnAxis() || 1;
    const local = h.point.clone().applyMatrix4(mesh.matrixWorld.clone().invert());
    // brush radius: screen px → world at that depth → mesh units
    const cam = app.viewer.camera, el = app.viewer.renderer.domElement;
    const n = h.point.clone().project(cam);
    const m = new THREE.Vector3(n.x + (2 * settings.simpSize) / el.clientWidth, n.y, n.z).unproject(cam);
    return { mesh, local, world: h.point, normal: h.normal, scale, rLocal: m.distanceTo(h.point) / scale };
  }

  // ---------------------------------------------------------------- mesh state
  /** Work state for the mesh's geometry: its triangles (kept here, written to the index when shown), a vertex grid. */
  prepare(mesh) {
    const geom = mesh.geometry;
    if (!geom?.attributes?.position) return null;
    if (Object.keys(geom.morphAttributes || {}).length) { this.app.toast('Objects with shape keys (morph targets) can\'t be simplified', 'warn', 2500); return null; }
    let w = state.get(geom);
    if (w && w.attr === geom.index && w.attr.array === w.full) return w;
    if (!geom.index) {
      // a triangle soup: join vertices that share position and texture coordinates (normals are recomputed)
      const tmp = geom.clone();
      tmp.deleteAttribute('normal');
      if (!tmp.boundingSphere) tmp.computeBoundingSphere();
      const merged = mergeVertices(tmp, Math.max(1e-9, tmp.boundingSphere.radius * 1e-7));
      for (const k of Object.keys(geom.attributes)) geom.deleteAttribute(k);
      for (const [k, a] of Object.entries(merged.attributes)) geom.setAttribute(k, a);
      geom.setIndex(merged.index);
      geom.computeVertexNormals();
      tmp.dispose(); merged.dispose();
    }
    const attr = geom.index;
    const nf = Math.floor(attr.count / 3);
    const F = new Uint32Array(attr.array.subarray(0, nf * 3));
    const groups = geom.groups.length ? geom.groups.map((g) => ({ f0: Math.floor(g.start / 3), f1: Math.floor(Math.min(attr.count, g.start + g.count) / 3), m: g.materialIndex })) : null;
    w = { geom, attr, full: attr.array, F, alive: new Uint8Array(nf).fill(1), nf, groups, grid: buildGrid(geom.attributes.position), pos: geom.attributes.position };
    w.P = w.grid.P;
    weld(w);
    state.set(geom, w);
    return w;
  }

  /** Per stroke: vertex → triangles (CSR), quadrics, the target spacing. */
  beginStroke(s, hit) {
    this.beginStrokeCsr(s);
    s.vf = new Map();  // vertex → its triangles, once changed
    s.Q = new Map();   // vertex → quadric (10 numbers)
    s.tol = settings.simpTol / hit.scale; // mesh units
    s.scale = hit.scale;
    const picked = settings.simpSpacing > 0 ? settings.simpSpacing / hit.scale : 0;
    // auto: the mesh around the brush, but never denser than the object's typical edge (so a big dense patch thins too)
    const base = picked || Math.max(this.spacingAround(s, hit.local, hit.rLocal, true), this.typicalEdge(s.w)) || hit.rLocal * 0.5;
    s.target = base * settings.simpMul;
    this.lastSpacing = s.target * hit.scale;
    const el = this.box.querySelector('.simp-spacing');
    if (el) el.textContent = `Spacing: ${settings.simpSpacing > 0 ? `${fmtLen(settings.simpSpacing)} picked` : `auto ≈ ${fmtLen(this.lastSpacing)}`}${settings.simpMul !== 1 ? ` (×${(+settings.simpMul).toFixed(1)})` : ''}`;
  }

  vf(s, v) {
    let a = s.vf.get(v);
    if (a) return a;
    const { off, items } = s.csr, F = s.w.F, al = s.w.alive;
    a = [];
    for (let i = off[v]; i < off[v + 1]; i++) { const f = items[i]; if (al[f] && (F[3 * f] === v || F[3 * f + 1] === v || F[3 * f + 2] === v)) a.push(f); }
    s.vf.set(v, a);
    return a;
  }

  /** Typical edge length around the brush: edges with a vertex in the ring R..3R (the 60th percentile). */
  spacingAround(s, c, R, ring) {
    const w = s.w, P = w.P, F = w.F, lens = [];
    const seen = new Set();
    w.grid.query(P, c, ring ? 3 * R : R, (v, d2) => {
      if (ring && d2 < R * R) return;
      if (lens.length > 4000) return;
      for (const f of this.vf(s, v)) {
        if (seen.has(f)) continue; seen.add(f);
        const a = F[3 * f], b = F[3 * f + 1], d = F[3 * f + 2];
        lens.push(dist(P, a, b), dist(P, b, d), dist(P, d, a));
      }
    });
    if (lens.length < 6) return 0;
    lens.sort((x, y) => x - y);
    return lens[Math.floor(lens.length * 0.6)];
  }

  /** Median edge length of the whole object (sampled; once per geometry). */
  typicalEdge(w) {
    if (w.typical) return w.typical;
    const P = w.P, F = w.F, lens = [];
    const step = Math.max(1, Math.floor(w.nf / 20000));
    for (let f = 0; f < w.nf; f += step) if (w.alive[f]) lens.push(dist(P, F[3 * f], F[3 * f + 1]), dist(P, F[3 * f + 1], F[3 * f + 2]), dist(P, F[3 * f + 2], F[3 * f]));
    lens.sort((a, b) => a - b);
    return (w.typical = lens.length ? lens[Math.floor(lens.length / 2)] : 0);
  }

  pickSpacing(h) {
    const w = this.prepare(h.mesh);
    if (!w) return;
    const s = { w, vf: new Map() };
    this.beginStrokeCsr(s);
    const sp = this.spacingAround(s, h.local, Math.max(h.rLocal, 1e-9), false);
    this.picking = false;
    if (!sp) { this.app.toast('No mesh there to take a spacing from', 'warn', 1500); this.render(); return; }
    setSetting('simpSpacing', sp * h.scale);
    this.render(); this.updateRing();
    this.app.toast(`Spacing ${fmtLen(sp * h.scale)}`, '', 1200);
  }

  beginStrokeCsr(s) {
    const w = s.w, nv = w.pos.count;
    const cnt = new Uint32Array(nv + 1);
    for (let f = 0; f < w.nf; f++) if (w.alive[f]) { cnt[w.F[3 * f] + 1]++; cnt[w.F[3 * f + 1] + 1]++; cnt[w.F[3 * f + 2] + 1]++; }
    for (let i = 0; i < nv; i++) cnt[i + 1] += cnt[i];
    const items = new Uint32Array(cnt[nv]), fill = cnt.slice(0, nv);
    for (let f = 0; f < w.nf; f++) if (w.alive[f]) for (let c = 0; c < 3; c++) items[fill[w.F[3 * f + c]]++] = f;
    s.csr = { off: cnt, items };
  }

  /** Quadric of a welded vertex (all its copies share the position): the planes of all its triangles. */
  quadric(s, g) {
    let q = s.Q.get(g);
    if (q) return q;
    q = new Float64Array(10);
    const P = s.w.P, F = s.w.F, v = rep(s.w, g);
    for (const f of this.gFaces(s, g)) {
      const n = faceNormal(P, F[3 * f], F[3 * f + 1], F[3 * f + 2]);
      const len = Math.hypot(n[0], n[1], n[2]);
      if (len < 1e-30) continue;
      const a = n[0] / len, b = n[1] / len, c = n[2] / len, d = -(a * P[3 * v] + b * P[3 * v + 1] + c * P[3 * v + 2]);
      q[0] += a * a; q[1] += a * b; q[2] += a * c; q[3] += a * d; q[4] += b * b; q[5] += b * c; q[6] += b * d; q[7] += c * c; q[8] += c * d; q[9] += d * d;
    }
    s.Q.set(g, q);
    return q;
  }

  // ---------------------------------------------------------------- welded vertices
  // Scans (Scaniverse, Polycam…) split every vertex on a texture seam into copies at the same position, so the mesh
  // is a patchwork of pieces. Topology here works on welded vertices (all copies of a position): a seam is not a
  // border, and a collapse moves every copy into the copy of the target in its own piece, so seams stay closed and
  // each piece keeps its own texture coordinates.

  /** Triangles of all copies of a welded vertex. */
  gFaces(s, g) {
    const w = s.w, out = [];
    for (let i = w.gOff[g]; i < w.gOff[g + 1]; i++) for (const f of this.vf(s, w.gItems[i])) out.push(f);
    return out;
  }

  gNeighbours(s, g) {
    const w = s.w, F = w.F, out = new Set();
    for (const f of this.gFaces(s, g)) for (let c = 0; c < 3; c++) { const x = w.gid[F[3 * f + c]]; if (x !== g) out.add(x); }
    return out;
  }

  /** On an open edge or a non-manifold edge of the welded surface: stays (the border keeps its shape). */
  gBoundary(s, g, memo) {
    if (memo.has(g)) return memo.get(g);
    const w = s.w, F = w.F, count = new Map();
    for (const f of this.gFaces(s, g)) for (let c = 0; c < 3; c++) { const x = w.gid[F[3 * f + c]]; if (x !== g) count.set(x, (count.get(x) || 0) + 1); }
    let b = !count.size;
    for (const k of count.values()) if (k !== 2) { b = true; break; }
    memo.set(g, b);
    return b;
  }

  // ---------------------------------------------------------------- the dab
  /** A Refine stroke starts: the target spacing (the mesh under the brush, or the picked one, ÷ Finer), a work copy. */
  startRefine(e, pos, locked, hit, w) {
    const s0 = { w, vf: new Map() };
    this.beginStrokeCsr(s0);
    const picked = settings.simpSpacing > 0 ? settings.simpSpacing / hit.scale : 0;
    const base = picked || this.spacingAround(s0, hit.local, hit.rLocal, false) || this.typicalEdge(w) || hit.rLocal * 0.5;
    const T = base / Math.max(1, +settings.refineMul || 2);
    const geom = hit.mesh.geometry;
    state.delete(geom); // the triangles change: Simplify starts afresh next time
    this.lastSpacing = T * hit.scale;
    this.stroke = { id: e.pointerId, pos, last: pos, locked, mesh: hit.mesh, r: new RefineStroke(geom, T), before: geomState(geom), target: T, scale: hit.scale, lastDab: 0, dirty: false, others: new Map() };
    this.dab(hit);
    this.loop();
  }

  dab(h) {
    const s = this.stroke;
    s.lastDab = performance.now();
    if (s.r) { // Refine
      if (h.mesh !== s.mesh) return;
      if (s.r.dab(h.local, h.rLocal)) s.dirty = true;
      const sp = this.app.meshEdit === h.mesh && settings.sculptSym ? symPlane(h.mesh, settings.sculptSym, settings.sculptSymOffset || 0) : null;
      if (sp && s.r.dab(mirrorPoint(h.local.clone(), sp), h.rLocal)) s.dirty = true;
      return;
    }
    if (settings.simpMerge) this.mergeDab(s, h);
    if (h.mesh !== s.mesh) return;
    this.dabAt(s, h.local, h.rLocal);
    // mesh edit with Symmetry on: the same at the mirrored spot, so the thinning stays mirrored
    const sp = this.app.meshEdit === h.mesh && settings.sculptSym ? symPlane(h.mesh, settings.sculptSym, settings.sculptSymOffset || 0) : null;
    if (sp) this.dabAt(s, mirrorPoint(h.local.clone(), sp), h.rLocal);
  }

  /** Collapse the short edges within R of c (mesh space). */
  dabAt(s, c, R) {
    const w = s.w, P = w.P, T = s.target, tol2 = s.tol * s.tol;
    const gid = w.gid;
    const inR = new Set();
    w.grid.query(P, c, R, (v) => { if (this.vf(s, v).length) inR.add(gid[v]); });
    if (inR.size < 2) return;
    let done = 0;
    for (let pass = 0; pass < 4 && done < MAX_PER_DAB; pass++) {
      // candidate edges u → v (u merges into v), shortest first
      const cand = [];
      const bnd = new Map();
      for (const u of inR) {
        if (!this.gFaces(s, u).length) continue;
        if (this.gBoundary(s, u, bnd)) continue;
        for (const v of this.gNeighbours(s, u)) {
          if (!inR.has(v)) continue;
          const L = dist(P, rep(w, u), rep(w, v));
          if (L < T * 0.75) cand.push([L, u, v]);
        }
      }
      if (!cand.length) break;
      cand.sort((a, b) => a[0] - b[0]);
      const touched = new Set();
      let n = 0;
      for (const [, u, v] of cand) {
        if (touched.has(u) || touched.has(v)) continue;
        if (!this.gFaces(s, u).length || !this.gFaces(s, v).length) continue;
        const map = this.canCollapse(s, u, v, T, tol2);
        if (!map) continue;
        const nb = this.gNeighbours(s, u);
        this.collapse(s, u, v, map);
        touched.add(u); touched.add(v); for (const x of nb) touched.add(x);
        inR.delete(u);
        n++;
        if (done + n >= MAX_PER_DAB) break;
      }
      done += n;
      if (!n) break;
    }
    if (done) s.dirty = true;
  }

  /** Work context of another mesh touched by Merge layers (the stroke itself is the context of its own mesh). */
  ctxFor(s, mesh) {
    if (mesh === s.mesh || mesh.geometry === s.w.geom) return s;
    let c = s.others.get(mesh.geometry);
    if (c) return c;
    const w = this.prepare(mesh);
    if (!w) return null;
    c = { w, mesh, vf: new Map(), Q: new Map(), log: new Map(), removed: 0, dirty: false };
    this.beginStrokeCsr(c);
    s.others.set(mesh.geometry, c);
    return c;
  }

  /** Visible model meshes (once per stroke) whose bounds touch the sphere. */
  meshesNear(s, sphere) {
    if (!s.meshes) {
      s.meshes = [];
      for (const e of this.app.models.entries) e.inner.traverse((o) => {
        if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || o.userData.lookPart || o.userData.measure || !o.geometry?.attributes?.position) return;
        if (this.app.meshEdit && o !== this.app.meshEdit) return;
        for (let p = o; p; p = p.parent) if (!p.visible) return;
        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        o.updateWorldMatrix(true, false);
        s.meshes.push({ o, bs: o.geometry.boundingSphere.clone().applyMatrix4(o.matrixWorld) });
      });
    }
    return s.meshes.filter((m) => m.bs.intersectsSphere(sphere)).map((m) => m.o);
  }

  /** Merge layers: drop triangles in the brush that lie right under another surface facing the same way.
   *  "Under" is measured along the triangle's own normal (on the side towards you), not along the view, and the
   *  whole triangle must be covered — so a surface beside an object (a car on the ground) is never cut. */
  mergeDab(s, h) {
    const bvh = this.app.collider?.geometry?.boundsTree;
    if (!bvh) return;
    const cam = this.app.viewer.camera, ortho = !!this.app.viewer.ortho || cam.isOrthographicCamera;
    const eye = cam.getWorldPosition(new THREE.Vector3());
    const fwd = cam.getWorldDirection(new THREE.Vector3());
    const dir = ortho ? fwd.clone() : h.world.clone().sub(eye).normalize();
    const nHit = h.normal ? h.normal.clone().normalize() : dir.clone().negate();
    const Rw = h.rLocal * h.scale, D = settings.simpDepth;
    const reach = Math.hypot(Rw, D);
    const eps = Math.max(1e-5, D * 0.01);
    const ray = new THREE.Ray();
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), cen = new THREE.Vector3(), n = new THREE.Vector3(), q = new THREE.Vector3(), pt = new THREE.Vector3();
    // is there a same-facing surface within D above this point (along d)?
    const covered = (from, d) => {
      ray.origin.copy(from).addScaledVector(d, eps); ray.direction.copy(d);
      const hit = bvh.raycastFirst(ray, THREE.DoubleSide);
      return !!hit && hit.distance + eps <= D && hit.face.normal.dot(n) > 0.8; // same facing (winding) as this triangle
    };
    for (const mesh of this.meshesNear(s, new THREE.Sphere(h.world, reach))) {
      const ctx = this.ctxFor(s, mesh);
      if (!ctx) continue;
      const w = ctx.w, F = w.F, P = w.P, mw = mesh.matrixWorld;
      ctx.front ||= new Set(); // triangles found uncovered: not tested again this stroke
      const minScale = Math.min(...new THREE.Vector3().setFromMatrixScale(mw).toArray().map(Math.abs)) || 1;
      const faces = new Set();
      w.grid.query(P, h.world.clone().applyMatrix4(mw.clone().invert()), reach / minScale, (v) => { for (const f of this.vf(ctx, v)) faces.add(f); });
      for (const f of faces) {
        if (!w.alive[f] || ctx.front.has(f)) continue;
        a.fromArray(P, 3 * F[3 * f]).applyMatrix4(mw); b.fromArray(P, 3 * F[3 * f + 1]).applyMatrix4(mw); c.fromArray(P, 3 * F[3 * f + 2]).applyMatrix4(mw);
        cen.copy(a).add(b).add(c).multiplyScalar(1 / 3);
        // inside the brush: within the brush radius of the view ray (the circle on screen), and within Depth of
        // the brushed surface's plane (measured along its normal, so an oblique view doesn't shorten it)
        q.copy(cen).sub(h.world);
        if (Math.abs(q.dot(nHit)) > D) continue;
        if (q.addScaledVector(dir, -q.dot(dir)).length() > Rw) continue;
        n.subVectors(b, a).cross(q.subVectors(c, a));
        if (n.lengthSq() < 1e-30) continue;
        n.normalize();
        // the triangle's front side: the one towards you (a layer "in front" of it lies along that normal)
        const toEye = ortho ? fwd.clone().negate() : eye.clone().sub(cen).normalize();
        const side = n.dot(toEye) >= 0 ? 1 : -1;
        const d = n.clone().multiplyScalar(side);
        // covered everywhere: the centre, the corners and the edge midpoints (just inside the triangle)
        let all = covered(cen, d);
        for (const [p0, p1] of [[a, a], [b, b], [c, c], [a, b], [b, c], [c, a]]) {
          if (!all) break;
          all = covered(pt.copy(p0).add(p1).multiplyScalar(0.5).lerp(cen, 0.03), d);
        }
        if (all) this.kill(ctx, f);
        else ctx.front.add(f);
      }
    }
  }

  kill(ctx, f) {
    const w = ctx.w, F = w.F;
    if (!ctx.log.has(f)) ctx.log.set(f, [F[3 * f], F[3 * f + 1], F[3 * f + 2], w.alive[f]]);
    w.alive[f] = 0;
    ctx.removed++;
    ctx.merged = (ctx.merged || 0) + 1;
    for (let k = 0; k < 3; k++) { const arr = ctx.vf.get(F[3 * f + k]); if (arr) { const i = arr.indexOf(f); if (i >= 0) arr.splice(i, 1); } }
    ctx.dirty = true;
  }

  /** Can welded vertex gu merge into gv? Returns the copy pairs [u, v] to collapse, or null. */
  canCollapse(s, gu, gv, T, tol2) {
    const w = s.w, P = w.P, F = w.F, gid = w.gid;
    const Nu = this.gNeighbours(s, gu), Nv = this.gNeighbours(s, gv);
    // link condition: an interior edge shares exactly two neighbours (else the mesh would pinch)
    let common = 0;
    for (const x of Nu) if (Nv.has(x)) common++;
    if (common !== 2) return null;
    const pv = rep(w, gv);
    // new edges no longer than the spacing (a little slack, so the result evens out at ~T)
    for (const x of Nu) if (x !== gv && dist(P, rep(w, x), pv) > T * 1.2) return null;
    // shape: the distance of v from the planes u stood for (and v already stands for)
    if (evalQ(this.quadric(s, gu), P, pv) + evalQ(this.quadric(s, gv), P, pv) > tol2) return null;
    // each copy of u goes to the copy of v in its own piece (they share a triangle); none there → a seam would open
    const map = [];
    for (let i = w.gOff[gu]; i < w.gOff[gu + 1]; i++) {
      const u = w.gItems[i], fu = this.vf(s, u);
      if (!fu.length) continue;
      let v = -1;
      for (const f of fu) { for (let c = 0; c < 3; c++) { const x = F[3 * f + c]; if (gid[x] === gv) { v = x; break; } } if (v >= 0) break; }
      if (v < 0) return null;
      // no flipped triangle and no new sliver
      for (const f of fu) {
        const a = F[3 * f], b = F[3 * f + 1], c = F[3 * f + 2];
        if (a === v || b === v || c === v) continue;
        if (gid[a] === gv || gid[b] === gv || gid[c] === gv) return null; // touches another copy of v: odd topology
        const n0 = faceNormal(P, a, b, c);
        const a2 = a === u ? v : a, b2 = b === u ? v : b, c2 = c === u ? v : c;
        const n1 = faceNormal(P, a2, b2, c2);
        const l0 = Math.hypot(n0[0], n0[1], n0[2]), l1 = Math.hypot(n1[0], n1[1], n1[2]);
        if (l1 < 1e-20) return null;
        if (l0 > 1e-20 && (n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2]) / (l0 * l1) < 0.5) return null;
        const q1 = quality(P, a2, b2, c2, l1), q0 = l0 > 1e-20 ? quality(P, a, b, c, l0) : 0;
        if (q1 < Math.min(0.2, q0)) return null;
      }
      map.push([u, v]);
    }
    return map.length ? map : null;
  }

  collapse(s, gu, gv, map) {
    const q = this.quadric(s, gv), qu = this.quadric(s, gu);
    for (let i = 0; i < 10; i++) q[i] += qu[i];
    for (const [u, v] of map) this.collapseCopy(s, u, v);
    s.normalsTouched ||= new Set();
    s.normalsTouched.add(gv);
  }

  /** Half-edge collapse of one vertex copy into its neighbour v (same piece of the mesh). */
  collapseCopy(s, u, v) {
    const w = s.w, F = w.F;
    const fu = this.vf(s, u), fv = this.vf(s, v);
    for (const f of fu) {
      if (!s.log.has(f)) s.log.set(f, [F[3 * f], F[3 * f + 1], F[3 * f + 2], w.alive[f]]);
      const hasV = F[3 * f] === v || F[3 * f + 1] === v || F[3 * f + 2] === v;
      if (hasV) {
        w.alive[f] = 0;
        s.removed++;
        for (let c = 0; c < 3; c++) {
          const x = F[3 * f + c];
          if (x === u) continue;
          const a = this.vf(s, x), i = a.indexOf(f);
          if (i >= 0) a.splice(i, 1);
        }
      } else {
        for (let c = 0; c < 3; c++) if (F[3 * f + c] === u) F[3 * f + c] = v;
        fv.push(f);
      }
    }
    s.vf.set(u, []);
  }

  // ---------------------------------------------------------------- show / finish / undo
  /** Write the live triangles into the geometry's index (same buffer, shorter count), groups kept in order. */
  show(w) {
    const out = w.full, F = w.F, al = w.alive;
    let k = 0;
    const groups = [];
    const ranges = w.groups || [{ f0: 0, f1: w.nf, m: 0 }];
    for (const g of ranges) {
      const start = k;
      for (let f = g.f0; f < g.f1; f++) if (al[f]) { out[k++] = F[3 * f]; out[k++] = F[3 * f + 1]; out[k++] = F[3 * f + 2]; }
      if (w.groups) groups.push({ start, count: k - start, materialIndex: g.m });
    }
    // the same buffer (a GPU buffer can't shrink): the count says how much is drawn, the rest is a degenerate tail
    out.fill(k ? out[0] : 0, k);
    const attr = w.attr;
    attr.count = k;
    attr.needsUpdate = true;
    if (w.groups) { w.geom.clearGroups(); for (const g of groups) w.geom.addGroup(g.start, g.count, g.materialIndex); }
    w.geom.computeBoundingSphere();
    delete w.geom.userData.paintBvh;
    simplified.add(w.geom);
    w.geom.userData.editVer = (w.geom.userData.editVer || 0) + 1;
    markEdited(w.geom);
  }

  endStroke() {
    this.app.session?.saveState(); // the thinned mesh is kept with the session
    const s = this.stroke;
    this.stroke = null;
    if (!s) return;
    if (s.r) { this.endRefine(s); return; }
    const ctxs = [s, ...s.others.values()].filter((c) => c.log.size);
    if (!ctxs.length) {
      // nothing thinner to do: the mesh is already at the target spacing (or curved beyond the tolerance)
      this.app.toast(settings.simpMerge ? `Nothing to merge or thin here (spacing ≈ ${fmtLen(s.target * s.scale)}, depth ${fmtLen(settings.simpDepth)}) — raise Depth or Coarser` : `Already at ≈ ${fmtLen(s.target * s.scale)} spacing here — raise Coarser, Pick spacing from a coarser area, or loosen Keep shape`, '', 3500);
      return;
    }
    const undos = [];
    let removed = 0, merged = 0, left = 0;
    for (const c of ctxs) {
      const w = c.w;
      // normals of the vertices whose triangles changed (collapses)
      const nAttr = w.geom.attributes.normal;
      const oldN = new Map();
      if (nAttr && c.normalsTouched) {
        const P = w.P, F = w.F;
        const verts = new Set();
        for (const g of c.normalsTouched) { verts.add(g); for (const x of this.gNeighbours(c, g)) verts.add(x); }
        for (const g of verts) {
          // one normal for all copies of a welded vertex (smooth across texture seams)
          let x = 0, y = 0, z = 0;
          for (const f of this.gFaces(c, g)) { const n = faceNormal(P, F[3 * f], F[3 * f + 1], F[3 * f + 2]); x += n[0]; y += n[1]; z += n[2]; }
          const l = Math.hypot(x, y, z);
          if (l < 1e-30) continue;
          for (let i = w.gOff[g]; i < w.gOff[g + 1]; i++) {
            const v = w.gItems[i];
            if (!oldN.has(v)) oldN.set(v, [nAttr.getX(v), nAttr.getY(v), nAttr.getZ(v)]);
            nAttr.setXYZ(v, x / l, y / l, z / l);
          }
        }
        nAttr.needsUpdate = true;
      }
      this.show(w);
      removed += c.removed; merged += c.merged || 0;
      left += w.alive.reduce((n, a) => n + a, 0);
      const log = c.log;
      // undo ↔ redo: the triangles (and normals) before the stroke are in log / oldN, after it are read back
      const undo = () => {
        const after = new Map(), afterN = new Map();
        for (const f of log.keys()) after.set(f, [w.F[3 * f], w.F[3 * f + 1], w.F[3 * f + 2], w.alive[f]]);
        if (nAttr) for (const v of oldN.keys()) afterN.set(v, [nAttr.getX(v), nAttr.getY(v), nAttr.getZ(v)]);
        for (const [f, [a, b, cc, al]] of log) { w.F[3 * f] = a; w.F[3 * f + 1] = b; w.F[3 * f + 2] = cc; w.alive[f] = al; }
        if (nAttr && oldN.size) { for (const [v, [x, y, z]] of oldN) nAttr.setXYZ(v, x, y, z); nAttr.needsUpdate = true; }
        this.show(w);
        return () => {
          for (const [f, [a, b, cc, al]] of after) { w.F[3 * f] = a; w.F[3 * f + 1] = b; w.F[3 * f + 2] = cc; w.alive[f] = al; }
          if (nAttr && afterN.size) { for (const [v, [x, y, z]] of afterN) nAttr.setXYZ(v, x, y, z); nAttr.needsUpdate = true; }
          this.show(w);
          return undo;
        };
      };
      undos.push(undo);
    }
    const scene = this.app;
    const both = (fns, word) => () => {
      const back = [...fns].reverse().map((f) => f());
      scene.scheduleColliderRebuild();
      scene.toast(`Simplify stroke ${word}`, '', 1000);
      return both(back, word === 'undone' ? 'redone' : 'undone');
    };
    scene.pushUndo({ undo: both(undos, 'undone') });
    scene.scheduleColliderRebuild();
    const parts = [`−${removed.toLocaleString()} triangles`];
    if (merged) parts.push(`${merged.toLocaleString()} from hidden layers`);
    parts.push(`${left.toLocaleString()} left${ctxs.length > 1 ? ` in ${ctxs.length} objects` : ''}`);
    scene.toast(`${parts.join(' · ')}${this._told ? '' : ' · ⌘Z undoes · ⌘S saves'}`, '', 2000);
    this._told = true;
    if (this.box && !this.box.hidden) this.render();
  }
}

// ------------------------------------------------------------------ Refine: finish a stroke (one ⌘Z)
Simplifier.prototype.endRefine = function endRefine(s) {
  const app = this.app, geom = s.mesh.geometry, n = s.r.splits;
  if (!n) {
    app.toast(`Already at ≈ ${fmtLen(s.target * s.scale)} spacing here — raise Finer, or Pick spacing from a finer area`, '', 3000);
    return;
  }
  s.r.write(THREE);
  const vs = app.vsel, changed = () => { if (vs?.mesh === s.mesh) vs.changed(geom); else { geometryEdited(geom); app.scheduleColliderRebuild(); app.session?.saveState(); } };
  changed();
  const before = s.before;
  const undo = () => {
    const after = geomState(geom);
    setGeomState(geom, before); changed();
    app.toast('Refine stroke undone', '', 1000);
    return () => { setGeomState(geom, after); changed(); app.toast('Refine stroke redone', '', 1000); return undo; };
  };
  app.pushUndo({ undo });
  const nf = geom.index.count / 3;
  app.toast(`+${n.toLocaleString()} triangles (${Math.round(nf).toLocaleString()} now)${this._told ? '' : ' · ⌘Z undoes'}`, '', 2000);
  this._told = true;
  if (this.box && !this.box.hidden) this.render();
};

// ------------------------------------------------------------------ helpers

/** Weld by position: w.gid[vertex] = welded id; w.gOff / w.gItems list the copies of each welded vertex. */
function weld(w) {
  const P = w.P, n = P.length / 3;
  const bits = new Uint32Array(P.buffer, P.byteOffset, P.length);
  const map = new Map(), gid = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const k = `${bits[3 * i]},${bits[3 * i + 1]},${bits[3 * i + 2]}`;
    let g = map.get(k);
    if (g === undefined) { g = map.size; map.set(k, g); }
    gid[i] = g;
  }
  const ng = map.size, off = new Uint32Array(ng + 1);
  for (let i = 0; i < n; i++) off[gid[i] + 1]++;
  for (let g = 0; g < ng; g++) off[g + 1] += off[g];
  const items = new Uint32Array(n), fill = off.slice(0, ng);
  for (let i = 0; i < n; i++) items[fill[gid[i]]++] = i;
  w.gid = gid; w.gOff = off; w.gItems = items; w.ng = ng;
}

/** A vertex of a welded group (all copies share its position). */
function rep(w, g) { return w.gItems[w.gOff[g]]; }


function dist(P, a, b) { return Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]); }

function faceNormal(P, a, b, c) {
  const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
  const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

/** 1 for an equilateral triangle, → 0 for a sliver (|n| = twice the area). */
function quality(P, a, b, c, nlen) {
  const s = dist(P, a, b) ** 2 + dist(P, b, c) ** 2 + dist(P, c, a) ** 2;
  return s > 0 ? (2 * Math.sqrt(3) * nlen) / s : 0;
}

function evalQ(q, P, v) {
  const x = P[3 * v], y = P[3 * v + 1], z = P[3 * v + 2];
  return q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9];
}

/** Uniform grid of vertex ids (counting sort), for "vertices within R of a point". */
function buildGrid(posAttr) {
  const n = posAttr.count;
  let P = posAttr.array;
  if (posAttr.isInterleavedBufferAttribute || posAttr.itemSize !== 3 || !(P instanceof Float32Array)) {
    P = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { P[3 * i] = posAttr.getX(i); P[3 * i + 1] = posAttr.getY(i); P[3 * i + 2] = posAttr.getZ(i); }
  }
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const x = P[3 * i + c]; if (x < min[c]) min[c] = x; if (x > max[c]) max[c] = x; }
  const ext = [0, 1, 2].map((c) => Math.max(1e-9, max[c] - min[c]));
  let h = Math.cbrt((ext[0] * ext[1] * ext[2]) / Math.max(1, n / 4)) || 1;
  let dims;
  for (;;) {
    dims = ext.map((e) => Math.max(1, Math.ceil(e / h)));
    if (dims[0] * dims[1] * dims[2] <= 4_000_000) break;
    h *= 1.5;
  }
  const [nx, ny, nz] = dims;
  const cellOf = (i) => {
    const x = Math.min(nx - 1, Math.floor((P[3 * i] - min[0]) / h)), y = Math.min(ny - 1, Math.floor((P[3 * i + 1] - min[1]) / h)), z = Math.min(nz - 1, Math.floor((P[3 * i + 2] - min[2]) / h));
    return (z * ny + y) * nx + x;
  };
  const start = new Uint32Array(nx * ny * nz + 1);
  const cells = new Uint32Array(n);
  for (let i = 0; i < n; i++) { cells[i] = cellOf(i); start[cells[i] + 1]++; }
  for (let i = 0; i < nx * ny * nz; i++) start[i + 1] += start[i];
  const items = new Uint32Array(n), fill = start.slice(0, nx * ny * nz);
  for (let i = 0; i < n; i++) items[fill[cells[i]]++] = i;
  return {
    P,
    /** cb(vertex, distance²) for every vertex within r of c (the grid's own copy of positions is used for the test). */
    query(_P, c, r, cb) {
      const r2 = r * r;
      const lo = [0, 1, 2].map((k) => Math.max(0, Math.floor(([c.x, c.y, c.z][k] - r - min[k]) / h)));
      const hi = [0, 1, 2].map((k) => Math.min(dims[k] - 1, Math.floor(([c.x, c.y, c.z][k] + r - min[k]) / h)));
      if ((hi[0] - lo[0] + 1) * (hi[1] - lo[1] + 1) * (hi[2] - lo[2] + 1) > 2_000_000) return;
      for (let z = lo[2]; z <= hi[2]; z++) for (let y = lo[1]; y <= hi[1]; y++) for (let x = lo[0]; x <= hi[0]; x++) {
        const cell = (z * ny + y) * nx + x;
        for (let j = start[cell]; j < start[cell + 1]; j++) {
          const i = items[j];
          const dx = P[3 * i] - c.x, dy = P[3 * i + 1] - c.y, dz = P[3 * i + 2] - c.z;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 <= r2) cb(i, d2);
        }
      }
    },
  };
}

// "Keep shape" slider: 0..100 → 0.5 mm .. 50 cm, logarithmic
function sliderToTol(t) { return 0.0005 * Math.pow(1000, t / 100); }
function tolToSlider(v) { return Math.round((Math.log(Math.max(0.0005, v) / 0.0005) / Math.log(1000)) * 100); }

export function fmtLen(m) {
  if (!(m > 0)) return '0';
  return formatLen(m);
}
