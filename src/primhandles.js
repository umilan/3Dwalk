// Size handles on a shape made with Add (a cube, sphere, …), while it is the one thing selected with Select: a small
// square on the shape for each of its sizes (a cube: width, depth, height; a cylinder: diameter, height; …). Dragging
// one changes that size live (the mesh is rebuilt from its parameters, like the Parametric shape fields) — one ⌘Z for
// the drag. Widths and diameters grow on both sides of the middle; heights grow up from the base. Shift: steps of
// 1 cm × the Shift multiplier.
import * as THREE from 'three';
import { settings } from './settings.js';
import { formatLen } from './scale.js';

/** Each kind's handles: [param, axis (0 x, 1 y up, 2 z), from ('c': the middle, 'min': the base), label]. */
const HANDLES = {
  cube: [['w', 0, 'c', 'Width'], ['d', 2, 'c', 'Depth'], ['h', 1, 'min', 'Height']],
  sphere: [['dia', 0, 'c', 'Diameter']],
  cylinder: [['dia', 0, 'c', 'Diameter'], ['h', 1, 'min', 'Height']],
  cone: [['dia', 0, 'c', 'Diameter'], ['h', 1, 'min', 'Height']],
  pyramid: [['w', 0, 'c', 'Base'], ['h', 1, 'min', 'Height']],
  torus: [['dia', 0, 'c', 'Diameter']],
  capsule: [['dia', 0, 'c', 'Diameter'], ['h', 1, 'min', 'Height']],
  plane: [['w', 0, 'c', 'Width'], ['d', 2, 'c', 'Depth'], ['dia', 0, 'c', 'Diameter']],
};
/** Which of them apply to these parameters (a plane: rectangle or disc, lying or standing). */
const handlesOf = (kind, p) => (HANDLES[kind] || []).filter(([key]) => kind !== 'plane' || (p.shape === 'disc' ? key === 'dia' : key !== 'dia'))
  .map((h) => (kind === 'plane' && h[0] === 'd' && p.orient === 'wall' ? ['d', 1, 'min', 'Height'] : h));
/** Cones and pyramids are widest at the base: their width handle sits there; the others half-way up. */
const AT_BASE = new Set(['cone', 'pyramid']);

const _v = new THREE.Vector3(), _inv = new THREE.Matrix4();

export class PrimHandles {
  constructor(app) {
    this.app = app;
    this.el = document.createElement('div');
    this.el.className = 'prim-handles';
    document.body.appendChild(this.el);
    this.drag = null;
    this.key = '';
  }

  /** The shape the handles are for, or null (one parametric shape selected, the gizmo shown, nothing else going on). */
  target() {
    const app = this.app, gz = app.gizmo;
    if (this.drag) return this.drag.m;
    if (!gz?.root.visible || gz.drag || gz.pickEl || gz.pts || app.meshEdit) return null;
    return app.primPanel?.target(app.tree.selection) || null;
  }

  /** Every frame: the handles follow the shape and the view. */
  update() {
    const m = this.target();
    if (!m) { if (this.el.childElementCount) { this.el.replaceChildren(); this.key = ''; } return; }
    const p = m.userData.primParams, hs = handlesOf(m.userData.prim, p), key = `${m.id}:${hs.map((h) => h.join()).join('|')}`;
    if (key !== this.key) { // (another shape, or another set of handles): build them
      this.key = key;
      this.el.replaceChildren(...hs.map((h) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'prim-handle'; b.dataset.label = h[3];
        b.setAttribute('aria-label', `Drag to change the ${h[3].toLowerCase()}`);
        b.addEventListener('pointerdown', (e) => this.down(e, m, h));
        return b;
      }));
    }
    const g = m.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox, c = bb.getCenter(new THREE.Vector3());
    const cam = this.app.viewer.camera, r = this.app.viewer.renderer.domElement.getBoundingClientRect();
    m.updateWorldMatrix(true, false);
    [...this.el.children].forEach((b, i) => {
      const [, ax, , ] = hs[i], loc = this.handlePos(m, hs[i], bb, c);
      const s = _v.copy(loc).applyMatrix4(m.matrixWorld).project(cam);
      const off = s.z > 1 || s.z < -1;
      b.hidden = off;
      if (!off) b.style.translate = `${Math.round(r.left + (s.x + 1) / 2 * r.width)}px ${Math.round(r.top + (1 - s.y) / 2 * r.height)}px`;
      b.classList.toggle('on', this.drag?.h === hs[i]);
      b.dataset.ax = ax;
    });
  }

  /** Where a handle sits on the shape, in its own coordinates. */
  handlePos(m, [, ax, from], bb, c) {
    const v = c.clone();
    v.setComponent(ax, bb.max.getComponent(ax));
    if (ax !== 1) v.y = AT_BASE.has(m.userData.prim) ? bb.min.y : c.y;
    return v;
  }

  down(e, m, h) {
    e.preventDefault(); e.stopPropagation();
    const g = m.geometry; g.computeBoundingBox();
    const bb = g.boundingBox, c = bb.getCenter(new THREE.Vector3()), [key, ax, from] = h;
    const A = this.handlePos(m, h, bb, c), base = from === 'c' ? c.getComponent(ax) : bb.min.getComponent(ax);
    const ext0 = Math.abs(A.getComponent(ax) - base);
    if (ext0 < 1e-9) return;
    const b = e.currentTarget;
    try { b.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const p0 = { ...m.userData.primParams };
    this.drag = { m, h, A, base, ext0, p0, id: e.pointerId, val: p0[key] };
    const move = (ev) => { if (ev.pointerId === e.pointerId) this.move(ev); };
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      b.removeEventListener('pointermove', move); b.removeEventListener('pointerup', up); b.removeEventListener('pointercancel', up);
      this.up(ev.type === 'pointercancel');
    };
    b.addEventListener('pointermove', move); b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
    document.body.classList.add('prim-handle-drag');
  }

  move(e) {
    const d = this.drag, { m, h, A, base, ext0, p0 } = d, [key, ax, , label] = h, app = this.app;
    // the pointer's ray, in the shape's own coordinates; the point of the handle's axis line nearest to it
    const cam = app.viewer.camera, r = app.viewer.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    const ray = new THREE.Raycaster(); ray.setFromCamera(ndc, cam);
    _inv.copy(m.matrixWorld).invert();
    const o = ray.ray.origin.clone().applyMatrix4(_inv), o2 = ray.ray.origin.clone().add(ray.ray.direction).applyMatrix4(_inv), dir = o2.sub(o).normalize();
    const u = new THREE.Vector3().setComponent(ax, 1), w0 = A.clone().sub(o);
    const bdu = u.dot(dir), den = 1 - bdu * bdu;
    if (den < 1e-6) return; // (looking straight along it)
    const t = (bdu * w0.dot(dir) - w0.dot(u)) / den; // along u from A
    const ext = Math.max(Math.abs(A.getComponent(ax) + t - base), 1e-4);
    let val = p0[key] * (ext / ext0);
    const step = e.shiftKey ? 0.01 * (settings.shiftMult || 10) : 0.001; // Shift: whole steps; else millimetres
    val = Math.max(Math.round(val / step) * step, step);
    d.val = val;
    app.primPanel.set(m, { ...p0, [key]: val }, null, true);
    app.gizmo?.showTip(e, [[label, formatLen(val * app.primPanel.k(m, key))]].concat(e.shiftKey ? [['⇧', 'steps']] : []));
  }

  up(cancel) {
    const d = this.drag; this.drag = null;
    document.body.classList.remove('prim-handle-drag');
    this.app.gizmo?.hideTip();
    if (!d) return;
    const [key, , , label] = d.h;
    if (cancel || d.val === d.p0[key]) { if (d.val !== d.p0[key]) this.app.primPanel.set(d.m, d.p0, null, false); return; }
    this.app.primPanel.set(d.m, { ...d.p0, [key]: d.val }, `Shape: ${label.toLowerCase()}`, false);
  }
}
