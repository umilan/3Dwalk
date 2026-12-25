// Size handles on a shape made with Add (a cube, sphere, …), while it is the one thing selected with Select: a small
// square on the shape for each of its sizes (a cube: width, depth, height; a cylinder: diameter, height; …). Dragging
// one changes that size live (the mesh is rebuilt from its parameters, like the Parametric shape fields) — one ⌘Z for
// the drag. Widths and diameters grow on both sides of the middle; heights grow up from the base. Shift: steps of
// 1 cm × the Shift multiplier. Every side's middle has a handle, and every corner too: a cube's corner changes all three sizes, a rectangle's
// corner both. The gizmo's pivot stays put: the handles sit on the sides away from it, and the shape grows
// around it (moved after each rebuild so the pivot's point of the shape stays where it was — one ⌘Z with the size).
// change both sizes at once (⌘ / Ctrl: in proportion; Shift: whole steps, as everywhere). Rebuilt at most once a frame, just before it is drawn.
import * as THREE from 'three';
import { settings } from './settings.js';
import { formatLen } from './scale.js';

/** Each kind's handles: [param, axis (0 x, 1 y up, 2 z), from ('c': the middle, 'min': the base), label]. */
const HANDLES = {
  cube: [['w', 0, 'c', 'Width'], ['d', 2, 'c', 'Depth'], ['h', 1, 'min', 'Height']],
  sphere: [['dia', 0, 'c', 'Diameter'], ['dia', 2, 'c', 'Diameter'], ['dia', 1, 'c', 'Diameter']],
  cylinder: [['dia', 0, 'c', 'Diameter'], ['dia', 2, 'c', 'Diameter'], ['h', 1, 'min', 'Height']],
  cone: [['dia', 0, 'c', 'Diameter'], ['dia', 2, 'c', 'Diameter'], ['h', 1, 'min', 'Height']],
  pyramid: [['w', 0, 'c', 'Base'], ['w', 2, 'c', 'Base'], ['h', 1, 'min', 'Height']],
  torus: [['dia', 0, 'c', 'Diameter'], ['dia', 2, 'c', 'Diameter'], ['tube', 1, 'c', 'Thickness']],
  capsule: [['dia', 0, 'c', 'Diameter'], ['dia', 2, 'c', 'Diameter'], ['h', 1, 'min', 'Height']],
  plane: [['w', 0, 'c', 'Width'], ['d', 2, 'c', 'Depth'], ['dia', 0, 'c', 'Diameter'], ['dia', 2, 'c', 'Diameter']],
};
/** Which of them apply to these parameters (a plane: rectangle or disc, lying or standing), as
 *  { keys, axes, from, signs, label, corner } — a side handle has one key, a corner two. */
const handlesOf = (kind, p) => {
  const side = (HANDLES[kind] || []).filter(([key]) => kind !== 'plane' || (p.shape === 'disc' ? key === 'dia' : key !== 'dia'))
    .map((h) => (kind === 'plane' && h[0] === 'd' && p.orient === 'wall' ? ['d', 1, 'min', 'Height'] : h))
    .filter((h) => !(kind === 'plane' && p.shape === 'disc' && p.orient === 'wall' && h[1] === 2)) // (a standing disc: no depth)
    .flatMap(([k, a, f, l]) => [1, -1].map((sg) => ({ keys: [k], axes: [a], from: [f], signs: [sg], label: l }))); // (both sides of each axis)
  const corners = [];
  if (kind === 'cube') { // every corner: all three sizes
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) corners.push({ keys: ['w', 'h', 'd'], axes: [0, 1, 2], from: ['c', 'min', 'c'], signs: [sx, sy, sz], label: 'Size', corner: true });
  } else if (kind === 'plane' && p.shape !== 'disc') { // a rectangle's four corners: its two sizes
    const wall = p.orient === 'wall', a2 = wall ? 1 : 2, l = wall ? 'Width × height' : 'Width × depth';
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) corners.push({ keys: ['w', 'd'], axes: [0, a2], from: ['c', wall ? 'min' : 'c'], signs: [sx, sz], label: l, corner: true });
  }
  return [...side, ...corners];
};
/** Cones and pyramids are widest at the base: their width handle sits there; the others half-way up. */
/** Every size of a shape that has a handle (what ⌘ scales in proportion). */
function allKeys(kind, p) { return [...new Set(handlesOf(kind, p).flatMap((h) => h.keys))].filter((k) => typeof p[k] === 'number'); }

const AT_BASE = new Set(['cone', 'pyramid']);

const _v = new THREE.Vector3(), _inv = new THREE.Matrix4();

/** The part of the view no panel covers, as a CSS clip-path for a full-screen overlay (drawn handles stay off the panels). */
export function viewClip(canvas) {
  const r = canvas.getBoundingClientRect(), W = innerWidth, H = innerHeight;
  let l = r.left, rt = r.right;
  for (const id of ['side-rail', 'left-panel', 'right-panel']) {
    const el = document.getElementById(id);
    if (!el || el.hidden || getComputedStyle(el).display === 'none') continue;
    const b = el.getBoundingClientRect();
    if (b.width < 8 || b.height < H * 0.5) continue; // (a sheet along the bottom on phones: not a side)
    if (b.left + b.width / 2 < W / 2) l = Math.max(l, b.right); else rt = Math.min(rt, b.left); // (by which half it sits in)
  }
  return `inset(${Math.round(r.top)}px ${Math.round(W - rt)}px ${Math.round(H - r.bottom)}px ${Math.round(l)}px)`;
}

export class PrimHandles {
  constructor(app) {
    this.app = app;
    this.el = document.createElement('div');
    this.el.className = 'prim-handles';
    document.body.appendChild(this.el);
    this.drag = null;
    this.key = '';
    this.hover = null; // the handle under the pointer: its faces show see-through
    // the panels change size without the view redrawing: then clip again
    const reclip = () => { if (!this.el) return; this.clip = viewClip(this.app.viewer.renderer.domElement); this.el.style.clipPath = this.clip; };
    if (window.ResizeObserver) { const ro = new ResizeObserver(reclip); for (const id of ['side-rail', 'left-panel', 'right-panel']) { const e = document.getElementById(id); if (e) ro.observe(e); } }
    addEventListener('resize', reclip);
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.svg.setAttribute('class', 'prim-faces');
    // while a handle is held: the lines Set pivot… shows (the box, spokes from its middle to its sides); the gizmo hides
    this.guides = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.guides.setAttribute('class', 'pv-lines ph-guides');
    this.guides.innerHTML = `<g class="pv-box">${'<line/>'.repeat(12)}</g>${[0, 0, 1, 1, 2, 2].map((ax) => `<line class="spoke ax${ax}"/>`).join('')}<circle class="ph-pivot" r="4"/>`;
    // a side's handle: a small flat plate on that side, facing along its axis (as the gizmo's scale plates), in perspective
    this.plates = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.plates.setAttribute('class', 'prim-plates');
    this.el.append(this.guides, this.svg, this.plates);
  }

  /** The box's edges and the six spokes, on screen (only while a handle is held). */
  drawGuides(m, bb, toScreen) {
    const g = this.guides;
    const on = !!(this.drag || this.sizing);
    g.style.display = on ? '' : 'none';
    if (!on) return;
    const c = bb.getCenter(new THREE.Vector3()), P = (x, y, z) => toScreen(new THREE.Vector3(x, y, z));
    const set = (ln, a, b) => { ln.style.display = a && b ? '' : 'none'; if (a && b) { ln.setAttribute('x1', a[0]); ln.setAttribute('y1', a[1]); ln.setAttribute('x2', b[0]); ln.setAttribute('y2', b[1]); } };
    const xs = [bb.min.x, bb.max.x], ys = [bb.min.y, bb.max.y], zs = [bb.min.z, bb.max.z], E = [];
    for (const y of ys) for (const z of zs) E.push([P(xs[0], y, z), P(xs[1], y, z)]);
    for (const x of xs) for (const z of zs) E.push([P(x, ys[0], z), P(x, ys[1], z)]);
    for (const x of xs) for (const y of ys) E.push([P(x, y, zs[0]), P(x, y, zs[1])]);
    g.querySelectorAll('.pv-box line').forEach((ln, i) => set(ln, ...E[i]));
    const cs = toScreen(c), camL = this.app.viewer.camera.position.clone().applyMatrix4(_inv.copy(m.matrixWorld).invert());
    g.querySelectorAll('.spoke').forEach((ln, i) => {
      const ax = i >> 1, sg = i & 1 ? 1 : -1, f = c.clone();
      f.setComponent(ax, (sg > 0 ? bb.max : bb.min).getComponent(ax));
      set(ln, cs, toScreen(f));
      ln.classList.toggle('away', (camL.getComponent(ax) - f.getComponent(ax)) * sg < 0); // (a side facing away: dimmed)
    });
    // the gizmo's point (what the shape grows around): kept in view
    const pv = this.app.gizmo?.proxy.position.clone().project(this.app.viewer.camera), rr = this.app.viewer.renderer.domElement.getBoundingClientRect(), dot = g.querySelector('.ph-pivot');
    const okp = pv && pv.z <= 1 && pv.z >= -1;
    dot.style.display = okp ? '' : 'none';
    if (okp) { dot.setAttribute('cx', rr.left + (pv.x + 1) / 2 * rr.width); dot.setAttribute('cy', rr.top + (1 - pv.y) / 2 * rr.height); }
  }

  /** The shape the handles are for, or null (one parametric shape selected, the gizmo shown, nothing else going on). */
  target() {
    const app = this.app, gz = app.gizmo;
    if (this.drag) return this.drag.m;
    if (this.sizing) { // the sizing view: as long as its shape stays the one selected
      if (app.primPanel?.target(app.tree.selection) === this.sizing && !app.meshEdit && !gz?.pickEl) return this.sizing;
      this.endSizing();
    }
    if (!gz?.root.visible || gz.drag || gz.pickEl || gz.pts || app.meshEdit) return null;
    return app.primPanel?.target(app.tree.selection) || null;
  }

  /** Every frame: the handles follow the shape and the view. */
  update() {
    const m = this.target();
    if (!m) { if (this.key) { this.el.replaceChildren(this.guides, this.svg, this.plates); this.svg.replaceChildren(); this.plates.replaceChildren(); this.guides.style.display = 'none'; this.key = ''; this.hover = null; } return; }
    const p = m.userData.primParams, hs = handlesOf(m.userData.prim, p), key = `${m.id}:${hs.map((h) => JSON.stringify(h)).join('|')}`;
    if (key !== this.key) { // (another shape, or another set of handles): build them
      this.key = key;
      this.hover = null;
      this.plates.replaceChildren(...hs.map(() => document.createElementNS('http://www.w3.org/2000/svg', 'polygon')));
      this.el.replaceChildren(this.guides, this.svg, this.plates, ...hs.map((h) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = `prim-handle${h.corner ? ' corner' : ''}`; b.dataset.label = h.label;
        b.setAttribute('aria-label', `Drag to change the ${h.label.toLowerCase()}`);
        b.addEventListener('pointerdown', (e) => { const i = hs.indexOf(h), eh = this.eff?.[i]; if (eh) this.down(e, m, eh, i); });
        b.addEventListener('pointerenter', () => { this.hover = hs.indexOf(h); }); // (an index: the handles are made anew each frame)
        b.addEventListener('pointerleave', () => { if (this.hover === hs.indexOf(h)) this.hover = null; });
        return b;
      }));
    }
    const g = m.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox, c = bb.getCenter(new THREE.Vector3());
    const cam = this.app.viewer.camera, r = this.app.viewer.renderer.domElement.getBoundingClientRect();
    m.updateWorldMatrix(true, false);
    { const c = viewClip(this.app.viewer.renderer.domElement); if (c !== this.clip) this.el.style.clipPath = this.clip = c; } // (off the panels)
    const toScreen = (v) => { const s = v.clone().applyMatrix4(m.matrixWorld).project(cam); return s.z > 1 || s.z < -1 ? null : [r.left + (s.x + 1) / 2 * r.width, r.top + (1 - s.y) / 2 * r.height]; };
    const f = this.drag?.f || this.fractions(m, bb), eff = hs.map((h) => this.placed(h, f));
    this.eff = eff;
    const hv = this.drag?.h || (this.hover != null ? eff[this.hover] : null);
    this.drawFaces(hv, bb, toScreen, f);
    this.drawGuides(m, bb, toScreen);
    const plates = [...this.plates.querySelectorAll(':scope > polygon')], tab = document.body.classList.contains('tablet'), big = tab ? 4.5 : 3.5, cub = tab ? 6 : 5; // (half a plate's / a cube's side, px)
    const camL = this.app.viewer.camera.position.clone().applyMatrix4(_inv.copy(m.matrixWorld).invert());
    [...this.el.querySelectorAll('.prim-handle')].forEach((b, i) => {
      const ax = hs[i].axes[0], eh = eff[i], pl = plates[i];
      if (!eh) { b.hidden = true; pl?.setAttribute('points', ''); const ce = pl?.nextElementSibling; if (ce?.classList?.contains('cube-of')) ce.remove(); return; }
      const loc = this.handlePos(m, eh, bb, c);
      const at = eh.pos || eh, away = !at.axes.some((a, j) => (camL.getComponent(a) - (at.signs[j] > 0 ? bb.max : bb.min).getComponent(a)) * at.signs[j] > 0);
      const s = _v.copy(loc).applyMatrix4(m.matrixWorld).project(cam);
      const sx = r.left + (s.x + 1) / 2 * r.width, sy = r.top + (1 - s.y) / 2 * r.height;
      // hidden: behind the shape (none of its sides here faces the camera), or under the gizmo (the gizmo stays on top)
      const off = s.z > 1 || s.z < -1 || (away && !(this.drag && this.drag.i === i)) || (!this.drag && !this.sizing && !!this.app.gizmo?.covers(sx, sy));
      b.hidden = off;
      if (pl) { // a side: its plate (the two other axes span it); hovered / dragged: bigger
        const P0 = toScreen(loc), [a1, a2] = [0, 1, 2].filter((a) => a !== ax);
        const e = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z) * 0.01 || 0.01;
        const vec = (a) => { const q = loc.clone(); q.setComponent(a, q.getComponent(a) + e); const S = toScreen(q); return S && P0 ? [S[0] - P0[0], S[1] - P0[1]] : null; };
        const u = vec(a1), v = vec(a2);
        if (hs[i].corner && !off && P0) { // a corner: a small cube, its three sides toward the camera shaded
          const V = [vec(0), vec(1), vec(2)];
          const hot = (this.drag && this.drag.i === i) || this.hover === i || this.picked === i;
          if (V.every(Boolean)) {
            const k = (hot ? cub : cub / 3) / Math.max(...V.map((q) => Math.hypot(...q)), 1e-6);
            const pt = (sx, sy, sz) => `${(P0[0] + (sx * V[0][0] + sy * V[1][0] + sz * V[2][0]) * k).toFixed(1)},${(P0[1] + (sx * V[0][1] + sy * V[1][1] + sz * V[2][1]) * k).toFixed(1)}`;
            const sg = [0, 1, 2].map((a) => (camL.getComponent(a) >= loc.getComponent(a) ? 1 : -1)); // (the sides that face the camera)
            const face = (a) => { const [b1, b2] = [0, 1, 2].filter((x) => x !== a), c = (s1, s2) => { const q = [0, 0, 0]; q[a] = sg[a]; q[b1] = s1; q[b2] = s2; return pt(...q); }; return `${c(-1, -1)} ${c(1, -1)} ${c(1, 1)} ${c(-1, 1)}`; };
            pl.setAttribute('points', '');
            pl.dataset.cube = '1';
            let cubeEl = pl.nextElementSibling?.classList?.contains('cube-of') ? pl.nextElementSibling : null;
            if (!cubeEl) { cubeEl = document.createElementNS('http://www.w3.org/2000/svg', 'g'); cubeEl.setAttribute('class', 'cube-of'); cubeEl.innerHTML = '<polygon/><polygon/><polygon/>'; pl.after(cubeEl); }
            cubeEl.setAttribute('class', `cube-of${hot ? ' hot' : ''}${away ? ' away' : ''}`);
            const ps = cubeEl.children;
            [1, 0, 2].forEach((a, j) => { ps[j].setAttribute('points', face(a)); ps[j].setAttribute('class', `f${a}`); }); // (top drawn last of the light ones)
          }
          b.classList.add('plate');
        } else if (hs[i].corner || off || !P0 || !u || !v) pl.setAttribute('points', '');
        else {
          const hot = (this.drag && this.drag.i === i) || this.hover === i || this.picked === i; // (tapped: the sizing view's)
          const k = (hot ? big * 1.5 : big) / Math.max(Math.hypot(...u), Math.hypot(...v), 1e-6);
          const pt = (su, sv) => `${(P0[0] + (su * u[0] + sv * v[0]) * k).toFixed(1)},${(P0[1] + (su * u[1] + sv * v[1]) * k).toFixed(1)}`;
          pl.setAttribute('points', `${pt(-1, -1)} ${pt(1, -1)} ${pt(1, 1)} ${pt(-1, 1)}`);
          pl.setAttribute('class', `ax${ax}${hot ? ' hot' : ''}${away ? ' away' : ''}`);
        }
      }
      b.classList.add('plate'); // (every handle is drawn in the SVG: the button only takes the press)
      if (!hs[i].corner || off) { const ce = pl?.nextElementSibling; if (ce?.classList?.contains('cube-of')) ce.remove(); }
      if (!off) b.style.translate = `${Math.round(r.left + (s.x + 1) / 2 * r.width)}px ${Math.round(r.top + (1 - s.y) / 2 * r.height)}px`;
      b.classList.toggle('on', !!this.drag && this.drag.i === i);
      b.dataset.ax = hs[i].corner ? 'c' : ax;
    });
  }

  /** Where the gizmo's pivot sits in the shape's box, per axis: 0 its low side … 1 its high side (clamped). */
  fractions(m, bb) {
    const P = this.app.gizmo.proxy.position.clone().applyMatrix4(_inv.copy(m.matrixWorld).invert());
    return [0, 1, 2].map((ax) => { const lo = bb.min.getComponent(ax), hi = bb.max.getComponent(ax); return hi - lo > 1e-9 ? THREE.MathUtils.clamp((P.getComponent(ax) - lo) / (hi - lo), 0, 1) : 0.5; });
  }

  /** A handle as it is placed for this pivot: a side on the side away from it; null for a corner on the pivot itself. */
  placed(h, f) {
    const at = (x, sg) => (sg > 0 ? x > 1 - 1e-3 : x < 1e-3);
    if (!h.corner) return at(f[h.axes[0]], h.signs[0]) ? null : h; // (a side on the pivot: nothing to drag)
    const keep = h.axes.map((ax, i) => !at(f[ax], h.signs[i])); // a corner: the sizes it can change (not along the pivot's side)
    if (!keep.some(Boolean)) return null;
    if (keep.every(Boolean)) return h;
    const pick = (a) => a.filter((_, i) => keep[i]);
    return { ...h, keys: pick(h.keys), axes: pick(h.axes), from: pick(h.from), signs: pick(h.signs), pos: { axes: h.axes, signs: h.signs } }; // (still drawn at its corner)
  }

  /** The faces of the shape's box that a handle moves, see-through (a width: both sides; a height: the top). */
  drawFaces(h, bb, toScreen, f) {
    const polys = [];
    if (h) h.axes.forEach((ax, i) => {
      const sg0 = h.signs[i], opp = sg0 > 0 ? f[ax] > 1e-3 : f[ax] < 1 - 1e-3; // (the far side moves too unless the pivot is on it)
      const sides = h.corner ? [sg0] : opp ? [sg0, -sg0] : [sg0]; // (a corner: its own two sides)
      const [o1, o2] = [0, 1, 2].filter((a) => a !== ax);
      for (const sg of sides) {
        const v = (a, b) => { const p = new THREE.Vector3(); p.setComponent(ax, (sg > 0 ? bb.max : bb.min).getComponent(ax)); p.setComponent(o1, (a ? bb.max : bb.min).getComponent(o1)); p.setComponent(o2, (b ? bb.max : bb.min).getComponent(o2)); return toScreen(p); };
        const q = [v(0, 0), v(1, 0), v(1, 1), v(0, 1)];
        if (q.every(Boolean)) polys.push(q);
      }
    });
    const key = polys.map((q) => q.map((p) => p.map(Math.round).join(',')).join(' ')).join('|');
    if (key === this.facesKey) return;
    this.facesKey = key;
    this.svg.replaceChildren(...polys.map((q) => { const pg = document.createElementNS('http://www.w3.org/2000/svg', 'polygon'); pg.setAttribute('points', q.map((p) => p.join(',')).join(' ')); return pg; }));
  }

  /** Where a handle sits on the shape, in its own coordinates. */
  handlePos(m, h, bb, c) {
    const v = c.clone();
    const at = h.pos || h;
    at.axes.forEach((ax, i) => v.setComponent(ax, (at.signs[i] > 0 ? bb.max : bb.min).getComponent(ax)));
    if (!at.axes.includes(1)) v.y = h.corner ? bb.max.y : AT_BASE.has(m.userData.prim) ? bb.min.y : c.y; // (a cube's corners: on top)
    return v;
  }

  /** The sizing view: a tap (or drag) on a handle — the gizmo hides, the box and spokes show; a tap away (no drag), Esc or
   *  another selection ends it. A drag on the view (orbit, pan, pinch) keeps it. */
  startSizing(m) {
    if (this.sizing === m) return;
    this.endSizing();
    this.sizing = m;
    this._away = (e) => { if (!e.target.closest?.('.prim-handle')) this._down = { x: e.clientX, y: e.clientY, n: (this._down?.n || 0) + 1, multi: (this._down?.n || 0) > 0 }; };
    this._up = (e) => {
      const d = this._down; if (!d) return;
      if (--d.n > 0) { d.multi = true; return; }
      this._down = null;
      if (!d.multi && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6 && !e.target.closest?.('.prim-handle')) { this.endSizing(); this.endedAt = performance.now(); } // (a tap on the view: it only ends this, it selects nothing)
    };
    this._key = (e) => { if (e.key === 'Escape' && this.sizing && !this.drag) { e.stopPropagation(); e.preventDefault(); this.endSizing(); } };
    window.addEventListener('pointerdown', this._away, true); window.addEventListener('pointerup', this._up, true); window.addEventListener('keydown', this._key, true);
  }

  endSizing() {
    if (!this.sizing) return;
    this.sizing = null; this._down = null; this.picked = null;
    window.removeEventListener('pointerdown', this._away, true); window.removeEventListener('pointerup', this._up, true); window.removeEventListener('keydown', this._key, true);
    this.app.gizmo?.sync();
  }

  down(e, m, h, i) {
    e.preventDefault(); e.stopPropagation();
    this.startSizing(m); this.picked = i;
    const g = m.geometry; g.computeBoundingBox();
    const bb = g.boundingBox.clone(), c = bb.getCenter(new THREE.Vector3()), f = this.fractions(m, bb);
    // grows around the pivot: its point in the box (base), kept where it is
    const A = this.handlePos(m, h, bb, c), base = h.axes.map((ax) => THREE.MathUtils.lerp(bb.min.getComponent(ax), bb.max.getComponent(ax), f[ax]));
    const ext0 = h.axes.map((ax, i) => Math.abs(A.getComponent(ax) - base[i]));
    if (ext0.some((x) => x < 1e-9)) return;
    const b = e.currentTarget;
    try { b.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const p0 = { ...m.userData.primParams };
    this.drag = { m, h, i, f, f0: f, bb0: bb, A, base, ext0, p0, id: e.pointerId, mw0: m.matrixWorld.clone(), /* (the press's frame: the shape moves while it grows) */ keys: h.keys, vals: h.keys.map((k) => p0[k]),
      base3: [0, 1, 2].map((ax) => THREE.MathUtils.lerp(bb.min.getComponent(ax), bb.max.getComponent(ax), f[ax])), pos0: m.position.clone(), t0: { p: m.position.clone(), q: m.quaternion.clone(), s: m.scale.clone() } };
    const move = (ev) => { if (ev.pointerId === e.pointerId) this.move(ev); };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      b.removeEventListener('pointermove', move); b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up);
      this.flush(); this.up(ev.type === 'pointercancel');
    };
    b.addEventListener('pointermove', move); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
    document.body.classList.add('prim-handle-drag');
  }

  move(e) {
    const d = this.drag, { m, h, A, p0 } = d, app = this.app;
    // only the dragged side moves (the opposite one stays), each size on its own; ⌥ (Alt): it grows around the gizmo's
    // point instead; ⌘ (Ctrl): all the shape's sizes in proportion
    const uni = e.metaKey || e.ctrlKey, one = !e.altKey, f = d.f0.slice();
    if (one) h.axes.forEach((ax, i) => { f[ax] = h.signs[i] > 0 ? 0 : 1; });
    const base = h.axes.map((ax) => THREE.MathUtils.lerp(d.bb0.min.getComponent(ax), d.bb0.max.getComponent(ax), f[ax]));
    const ext0 = h.axes.map((ax, i) => Math.abs(A.getComponent(ax) - base[i]));
    if (ext0.some((x) => x < 1e-9)) return;
    d.f = f; d.base = base;
    d.base3 = [0, 1, 2].map((ax) => THREE.MathUtils.lerp(d.bb0.min.getComponent(ax), d.bb0.max.getComponent(ax), f[ax])); // (every axis: a size in proportion moves them all)
    // the pointer's ray, in the shape's own coordinates
    const cam = app.viewer.camera, r = app.viewer.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, cam);
    _inv.copy(d.mw0).invert();
    const o = ray.ray.origin.clone().applyMatrix4(_inv), dir = ray.ray.origin.clone().add(ray.ray.direction).applyMatrix4(_inv).sub(o).normalize();
    let hit;
    if (h.axes.length === 1) { // a side: the point of its axis line nearest the ray
      const u = new THREE.Vector3().setComponent(h.axes[0], 1), w0 = A.clone().sub(o), bdu = u.dot(dir), den = 1 - bdu * bdu;
      if (den < 1e-6) return; // (looking straight along it)
      hit = A.clone().addScaledVector(u, (bdu * w0.dot(dir) - w0.dot(u)) / den);
    } else { // a corner: where the ray meets the plane of its two axes (three: a plane facing the camera through it)
      // three sizes: on the box's side that faces the camera most (picked at the press, so the corner stays under the finger)
      if (h.axes.length === 3 && d.nAx == null) {
        const q = new THREE.Quaternion(); d.mw0.decompose(new THREE.Vector3(), q, new THREE.Vector3());
        const sc = [0, 1, 2].map((ax) => Math.abs(new THREE.Vector3().setComponent(ax, 1).applyQuaternion(q).dot(ray.ray.direction)));
        d.nAx = sc.indexOf(Math.max(...sc));
      }
      const n = new THREE.Vector3().setComponent(h.axes.length === 3 ? d.nAx : 3 - h.axes[0] - h.axes[1], 1), dn = dir.dot(n);
      if (Math.abs(dn) < 1e-6) return; // (seen edge-on)
      const t = A.clone().sub(o).dot(n) / dn;
      if (t <= 0) return;
      hit = o.clone().addScaledVector(dir, t);
    }
    const ratios = h.axes.map((ax, i) => Math.max((hit.getComponent(ax) - base[i]) * Math.sign(A.getComponent(ax) - base[i]), 1e-4) / ext0[i]); // (past the other side: the smallest size, not mirrored)
    const step = e.shiftKey ? 0.01 * (settings.shiftMult || 10) : 0.001; // Shift: whole steps (both sizes of a corner); else millimetres
    d.one = one; d.uni = uni;
    const snap = (v) => +Math.max(Math.round(v / step) * step, step).toFixed(6); // (no float noise kept)
    if (uni) { // in proportion: the dragged size (a corner: its sizes' mean) sets one factor for every size of the shape
      const k0 = ratios.reduce((a, b) => a + b, 0) / ratios.length, v0 = snap(p0[h.keys[0]] * k0), k = v0 / p0[h.keys[0]];
      d.keys = allKeys(m.userData.prim, p0);
      d.vals = d.keys.map((key) => (key === h.keys[0] ? v0 : +(p0[key] * k).toFixed(6)));
    } else {
      d.keys = h.keys;
      d.vals = h.keys.map((k, i) => snap(p0[k] * ratios[i]));
    }
    d.pending = true; d.ev = e;
    if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.flush(); }); // (one rebuild a frame)
  }

  /** The drag's newest sizes onto the shape (live) and the readout. */
  flush() {
    const d = this.drag;
    if (!d?.pending) return;
    d.pending = false;
    const { m, h, p0, vals, ev } = d, app = this.app, next = { ...p0 };
    d.keys.forEach((k, i) => { next[k] = vals[i]; });
    app.primPanel.set(m, next, null, true);
    this.keepPivot(d);
    const names = { w: 'Width', h: 'Height', d: h.axes.length === 2 && h.axes[1] === 1 ? 'Height' : 'Depth' };
    const nm = { w: 'Width', h: 'Height', d: 'Depth', dia: 'Diameter', tube: 'Thickness' };
    const tip = d.keys.map((k, i) => [d.keys.length > 1 ? (h.keys.length > 1 && !d.uni ? names[k] : nm[k] || k) : h.label, formatLen(vals[i] * app.primPanel.k(m, k))]);
    if (d.uni) tip.push(['⌘', 'in proportion']);
    if (!d.one) tip.push(['⌥', 'around the gizmo']);
    if (ev.shiftKey) tip.push(['⇧', `steps of ${formatLen(0.01 * (settings.shiftMult || 10))}`]);
    app.gizmo?.showTip(ev, tip);
    this.update();
  }

  /** After a rebuild: move the shape so its point at the pivot is where it was (the geometry is rebuilt centred). */
  keepPivot(d) {
    const { m, f, base3, pos0 } = d, g = m.geometry;
    g.computeBoundingBox();
    const off = new THREE.Vector3();
    for (const ax of [0, 1, 2]) off.setComponent(ax, base3[ax] - THREE.MathUtils.lerp(g.boundingBox.min.getComponent(ax), g.boundingBox.max.getComponent(ax), f[ax])); // (an unchanged size: 0)
    m.position.copy(pos0).add(off.multiply(m.scale).applyQuaternion(m.quaternion));
    m.updateMatrixWorld(true);
    this.app.gizmo?.sync();
  }

  up(cancel) {
    const d = this.drag; this.drag = null;
    if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
    document.body.classList.remove('prim-handle-drag');
    this.app.gizmo?.hideTip();
    if (!d) return;
    const app = this.app, same = d.keys.every((k, i) => d.vals[i] === d.p0[k]);
    if (cancel || same) {
      if (!same) app.primPanel.set(d.m, d.p0, null, false);
      d.m.position.copy(d.pos0); d.m.updateMatrixWorld(true); app.gizmo?.sync();
      return;
    }
    const next = { ...d.p0 }; d.keys.forEach((k, i) => { next[k] = d.vals[i]; });
    const n0 = app.undoStack?.length || 0;
    app.primPanel.set(d.m, next, `Shape: ${d.h.label.toLowerCase()}`, false);
    this.keepPivot(d);
    app.gizmo.commit([{ o: d.m, before: d.t0, after: { p: d.m.position.clone(), q: d.m.quaternion.clone(), s: d.m.scale.clone() } }], 'Resize');
    // the size and the move: one ⌘Z
    const st = app.undoStack || [];
    if (st.length === n0 + 2) {
      const b = st.pop(), a = st.pop();
      const merge = (ua, ub) => () => { const rb = ub(), ra = ua(); return () => { const na = ra(), nb = rb(); return merge(na, nb); }; }; // (undo: b then a; redo: a then b)
      st.push({ undo: merge(a.undo, b.undo) });
      app.syncUndoButtons?.();
    }
  }
}
